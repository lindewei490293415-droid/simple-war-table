package main

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"
)

// P1.1 army API: role army + march + worldsim arrival facts.
//
// campaign_srv stays authoritative: it maps role -> sources, calls
// BattleOrchSpawn/WorldSimMove, and persists campaign_profiles.army.

func (a *app) handleArmy(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeJSONError(w, http.StatusMethodNotAllowed, "method", "GET only")
		return
	}
	role, err := strconv.Atoi(r.URL.Query().Get("role"))
	if err != nil || role <= 0 {
		writeJSONError(w, http.StatusBadRequest, "bad_request", "role must be positive")
		return
	}
	stage := 1
	if raw := r.URL.Query().Get("stage"); raw != "" {
		n, err := strconv.Atoi(raw)
		if err != nil || n < 1 || n > 3 {
			writeJSONError(w, http.StatusBadRequest, "bad_request", "stage must be 1..3")
			return
		}
		stage = n
	}
	cmd := "ARMY_STATE " + strconv.Itoa(role)
	if r.URL.Query().Get("state") == "" {
		// Default keeps the P1.1 contract: first call projects army + garrison.
		// `state=1` is the read-only poll used by the war table page.
		if r.URL.Query().Get("ensure") != "" {
			cmd = "ARMY_ENSURE " + strconv.Itoa(role) + "|" + strconv.Itoa(stage)
		}
	}
	out, err := a.campaign.Call(cmd, 20*time.Second)
	if err != nil {
		writeJSONError(w, http.StatusBadGateway, "campaign", err.Error())
		return
	}
	writeCampaignJSON(w, out)
}

type marchRequest struct {
	Role      int    `json:"role"`
	RequestID string `json:"request_id"`
	To        struct {
		X int `json:"x"`
		Y int `json:"y"`
	} `json:"to"`
}

func (a *app) handleMarch(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSONError(w, http.StatusMethodNotAllowed, "method", "POST only")
		return
	}
	var req marchRequest
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<16))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&req); err != nil {
		writeJSONError(w, http.StatusBadRequest, "bad_json", err.Error())
		return
	}
	if err := validateMarch(&req); err != nil {
		writeJSONError(w, http.StatusBadRequest, "bad_request", err.Error())
		return
	}
	cmd := "ARMY_MARCH " + strconv.Itoa(req.Role) + "|" + req.RequestID + "|" +
		strconv.Itoa(req.To.X) + "|" + strconv.Itoa(req.To.Y)
	out, err := a.campaign.Call(cmd, 30*time.Second)
	if err != nil {
		writeJSONError(w, http.StatusBadGateway, "campaign", err.Error())
		return
	}
	writeCampaignJSON(w, out)
}

func (a *app) handleArmyEvents(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeJSONError(w, http.StatusMethodNotAllowed, "method", "GET only")
		return
	}
	role, err := strconv.Atoi(r.URL.Query().Get("role"))
	if err != nil || role <= 0 {
		writeJSONError(w, http.StatusBadRequest, "bad_request", "role must be positive")
		return
	}
	cmd := "ARMY_EVENTS " + strconv.Itoa(role)
	if raw := r.URL.Query().Get("since"); raw != "" {
		since, err := strconv.Atoi(raw)
		if err != nil || since < 0 {
			writeJSONError(w, http.StatusBadRequest, "bad_request", "since must be >= 0")
			return
		}
		cmd += "|" + strconv.Itoa(since)
	}
	out, err := a.campaign.Call(cmd, 15*time.Second)
	if err != nil {
		writeJSONError(w, http.StatusBadGateway, "campaign", err.Error())
		return
	}
	writeCampaignJSON(w, out)
}

func validateMarch(req *marchRequest) error {
	if req.Role <= 0 {
		return fmt.Errorf("role must be positive")
	}
	if !requestIDPattern.MatchString(req.RequestID) {
		return fmt.Errorf("request_id must match %s", requestIDPattern.String())
	}
	if req.To.X < 0 || req.To.X > 4000 || req.To.Y < 0 || req.To.Y > 4000 {
		return fmt.Errorf("destination must be inside 0..4000")
	}
	return nil
}

type engageRequest struct {
	Role      int          `json:"role"`
	RequestID string       `json:"request_id"`
	Stage     int          `json:"stage"`
	Lineup    []lineupCell `json:"lineup"`
}

// handleEngage is the P1.2 entry: 9x9 lineup -> BattleOrchDeploy -> 6v6.
func (a *app) handleEngage(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSONError(w, http.StatusMethodNotAllowed, "method", "POST only")
		return
	}
	var req engageRequest
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<16))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&req); err != nil {
		writeJSONError(w, http.StatusBadRequest, "bad_json", err.Error())
		return
	}
	if req.Stage < 1 || req.Stage > 3 {
		writeJSONError(w, http.StatusBadRequest, "bad_request", "stage must be 1..3")
		return
	}
	startReq := battleStartRequest{Role: req.Role, RequestID: req.RequestID, Lineup: req.Lineup}
	if err := validateStart(&startReq); err != nil {
		writeJSONError(w, http.StatusBadRequest, "bad_request", err.Error())
		return
	}
	cmd := "ARMY_ENGAGE " + strconv.Itoa(req.Role) + "|" + req.RequestID + "|" +
		strconv.Itoa(req.Stage) + "|" + lineupText(req.Lineup)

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
