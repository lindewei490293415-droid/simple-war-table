package main

import (
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"
)

// P0.5 battle API: lineup -> campaign fight -> replay fetch -> battle3d data.
//
// The BFF is still the browser's only entry; campaign_srv stays authoritative
// for validation/rewards. Transport to campaign is the P1.5 biz gRPC channel
// (campaign.go, docs/08-p15-campaign-api.md).

var requestIDPattern = regexp.MustCompile(`^[A-Za-z0-9_.-]{1,64}$`)

type lineupCell struct {
	UnitID int `json:"unit_id"`
	Row    int `json:"row"`
	Col    int `json:"col"`
}

type battleStartRequest struct {
	Role      int          `json:"role"`
	RequestID string       `json:"request_id"`
	Lineup    []lineupCell `json:"lineup"`
}

type battleStartResponse struct {
	Ok          bool            `json:"ok"`
	BattleID    int             `json:"battleId"`
	Replayed    bool            `json:"replayed"`
	Claimed     bool            `json:"claimed"`
	Chunks      int             `json:"chunks"`
	Skrp        string          `json:"skrp"`
	Report      json.RawMessage `json:"report"`
	Reward      json.RawMessage `json:"reward"`
	Profile     json.RawMessage `json:"profile"`
	Play        *ReplayData     `json:"play,omitempty"`
	ReplayError string          `json:"replay_error,omitempty"`
}

// replaySnapshot returns the currently served replay and its SKRP path.
func (a *app) replaySnapshot() (*ReplayData, string) {
	a.mu.RLock()
	defer a.mu.RUnlock()
	return a.data, a.skrp
}

// applyReplay transcodes skrp into a per-battle temp dir, swaps the served data
// file, and only then publishes the new ReplayData (readers see old or new).
func (a *app) applyReplay(skrp string, battleID int) (*ReplayData, error) {
	tmpDir := filepath.Join(a.cacheDir, fmt.Sprintf("next-%d", battleID))
	// Unique per battle: a stale/locked dir must not block the next battle.
	_ = os.RemoveAll(tmpDir)
	data, err := generateReplay(a.node, a.artRoot, skrp, tmpDir)
	if err != nil {
		return nil, err
	}
	src := filepath.Join(tmpDir, "server_replay_data.js")
	var renameErr error
	for attempt := 0; attempt < 3; attempt++ {
		renameErr = os.Rename(src, a.dataPath)
		if renameErr == nil {
			break
		}
		// Windows may refuse to replace a file the browser still has open.
		_ = os.Remove(a.dataPath)
		time.Sleep(100 * time.Millisecond)
	}
	if renameErr != nil {
		return nil, fmt.Errorf("swap replay data: %w", renameErr)
	}
	_ = os.RemoveAll(tmpDir)
	a.mu.Lock()
	a.data = data
	a.skrp = skrp
	a.mu.Unlock()
	return data, nil
}

func (a *app) handleBattleStart(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSONError(w, http.StatusMethodNotAllowed, "method", "POST only")
		return
	}
	var req battleStartRequest
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&req); err != nil {
		writeJSONError(w, http.StatusBadRequest, "bad_json", err.Error())
		return
	}
	if err := validateStart(&req); err != nil {
		writeJSONError(w, http.StatusBadRequest, "bad_request", err.Error())
		return
	}
	lineup := lineupText(req.Lineup)
	cmd := "CAMPAIGN_FIGHT " + strconv.Itoa(req.Role) + "|" + req.RequestID + "|" + lineup

	a.battleMu.Lock()
	defer a.battleMu.Unlock()

	out, err := a.campaign.Call(cmd, 90*time.Second)
	if err != nil {
		writeJSONError(w, http.StatusBadGateway, "campaign", err.Error())
		return
	}
	if strings.HasPrefix(out, "ERR|") {
		writeCampaignFailure(w, strings.TrimPrefix(out, "ERR|"))
		return
	}
	var resp battleStartResponse
	if err := json.Unmarshal([]byte(strings.ReplaceAll(out, "\n", "")), &resp); err != nil {
		writeJSONError(w, http.StatusBadGateway, "campaign_json", err.Error())
		return
	}
	if resp.BattleID <= 0 || !resp.Ok {
		writeJSONError(w, http.StatusBadGateway, "campaign_result", "missing battle id")
		return
	}

	a.attachReplay(&resp)
	writeJSON(w, resp)
}

// attachReplay pulls the SKRP2 chunks and hot-swaps battle3d data. The caller
// must hold battleMu (handleBattleStart/handleEngage both do).
func (a *app) attachReplay(resp *battleStartResponse) {
	skrpPath := filepath.Join(a.cacheDir, fmt.Sprintf("%d.skrp", resp.BattleID))
	if err := a.pullReplay(resp.BattleID, resp.Chunks, skrpPath); err != nil {
		resp.ReplayError = err.Error()
		log.Printf("battle %d: replay fetch failed: %v", resp.BattleID, err)
	} else if data, err := a.applyReplay(skrpPath, resp.BattleID); err != nil {
		resp.ReplayError = err.Error()
		log.Printf("battle %d: replay transcode failed: %v", resp.BattleID, err)
	} else {
		resp.Play = data
	}
	resp.Skrp = filepath.Base(skrpPath)
}

func (a *app) pullReplay(battleID, chunks int, dst string) error {
	raw, err := a.campaign.fetchReplay(battleID, chunks)
	if err != nil {
		return err
	}
	if len(raw) == 0 {
		return fmt.Errorf("empty replay")
	}
	return os.WriteFile(dst, raw, 0o644)
}

func (a *app) handleClaim(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSONError(w, http.StatusMethodNotAllowed, "method", "POST only")
		return
	}
	var req struct {
		Role     int `json:"role"`
		BattleID int `json:"battle_id"`
	}
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<16))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&req); err != nil {
		writeJSONError(w, http.StatusBadRequest, "bad_json", err.Error())
		return
	}
	if req.Role <= 0 || req.BattleID <= 0 {
		writeJSONError(w, http.StatusBadRequest, "bad_request", "role and battle_id must be positive")
		return
	}
	out, err := a.campaign.Call("CAMPAIGN_CLAIM "+strconv.Itoa(req.Role)+"|"+strconv.Itoa(req.BattleID), 15*time.Second)
	if err != nil {
		writeJSONError(w, http.StatusBadGateway, "campaign", err.Error())
		return
	}
	writeCampaignJSON(w, out)
}

func (a *app) handleProfile(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeJSONError(w, http.StatusMethodNotAllowed, "method", "GET only")
		return
	}
	role, err := strconv.Atoi(r.URL.Query().Get("role"))
	if err != nil || role <= 0 {
		writeJSONError(w, http.StatusBadRequest, "bad_request", "role must be positive")
		return
	}
	out, err := a.campaign.Call("CAMPAIGN_PROFILE "+strconv.Itoa(role), 10*time.Second)
	if err != nil {
		writeJSONError(w, http.StatusBadGateway, "campaign", err.Error())
		return
	}
	writeCampaignJSON(w, out)
}

// writeCampaignJSON spreads campaign's `ERR|code` responses into HTTP errors.
func writeCampaignJSON(w http.ResponseWriter, out string) {
	if strings.HasPrefix(out, "ERR|") {
		writeCampaignFailure(w, strings.TrimPrefix(out, "ERR|"))
		return
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	if _, err := w.Write([]byte(out)); err != nil {
		log.Printf("write campaign json: %v", err)
	}
}

// pendingError matches "report_timeout:<bid>" / "duplicate_request_pending:<bid>".
var pendingError = regexp.MustCompile(`^(report_timeout|duplicate_request_pending):(\d+)$`)

// writeCampaignFailure turns campaign error codes into structured JSON. Pending
// battles return 504 + battle_id so the client can retry the same request_id.
func writeCampaignFailure(w http.ResponseWriter, code string) {
	status := http.StatusConflict
	body := map[string]any{
		"ok":    false,
		"code":  "campaign",
		"error": code,
	}
	if m := pendingError.FindStringSubmatch(code); m != nil {
		id, _ := strconv.Atoi(m[2])
		status = http.StatusGatewayTimeout
		body["code"] = "pending"
		body["battle_id"] = id
	} else if strings.Contains(code, "pair_busy") || strings.Contains(code, "world_unit_busy") {
		body["code"] = "busy"
	}
	writeJSONStatus(w, status, body)
}

func writeJSONError(w http.ResponseWriter, status int, code, message string) {
	writeJSONStatus(w, status, map[string]any{
		"ok":    false,
		"code":  code,
		"error": message,
	})
}

func validateStart(req *battleStartRequest) error {
	if req.Role <= 0 {
		return fmt.Errorf("role must be positive")
	}
	if !requestIDPattern.MatchString(req.RequestID) {
		return fmt.Errorf("request_id must match %s", requestIDPattern.String())
	}
	if len(req.Lineup) != 3 {
		return fmt.Errorf("lineup must have 3 units")
	}
	seen := map[int]bool{}
	for _, cell := range req.Lineup {
		if cell.UnitID < 1 || cell.UnitID > 3 {
			return fmt.Errorf("unit_id out of range: %d", cell.UnitID)
		}
		if seen[cell.UnitID] {
			return fmt.Errorf("duplicate unit_id %d", cell.UnitID)
		}
		seen[cell.UnitID] = true
		if cell.Row < 0 || cell.Row > 8 || cell.Col < 0 || cell.Col > 8 {
			return fmt.Errorf("cell out of range: %d,%d", cell.Row, cell.Col)
		}
		if cell.Col > 3 {
			return fmt.Errorf("cell %d,%d is in the enemy half", cell.Row, cell.Col)
		}
	}
	return nil
}

func lineupText(cells []lineupCell) string {
	parts := make([]string, 0, len(cells))
	for _, cell := range cells {
		parts = append(parts, strconv.Itoa(cell.UnitID)+","+strconv.Itoa(cell.Row)+","+strconv.Itoa(cell.Col))
	}
	return strings.Join(parts, ";")
}
