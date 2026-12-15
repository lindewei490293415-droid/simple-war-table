package main

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"
)

// D1 params API:
//   GET  /api/params         -> campaign CampaignParams (current file-backed params)
//   POST /api/params/reload  -> campaign CampaignParamsReload (hot reload, no restart)
//
// campaign_srv owns loading/validation; the BFF only proxies so the browser and
// the server always see the same parameter set.

func (a *app) handleParams(w http.ResponseWriter, r *http.Request) {
	switch r.URL.Path {
	case "/api/params":
		if r.Method != http.MethodGet {
			writeJSONError(w, http.StatusMethodNotAllowed, "method", "GET only")
			return
		}
		out, err := a.campaign.Call("CAMPAIGN_PARAMS", 10*time.Second)
		if err != nil {
			writeJSONError(w, http.StatusBadGateway, "campaign", err.Error())
			return
		}
		writeCampaignJSON(w, out)
	case "/api/params/reload":
		if r.Method != http.MethodPost {
			writeJSONError(w, http.StatusMethodNotAllowed, "method", "POST only")
			return
		}
		out, err := a.campaign.Call("CAMPAIGN_PARAMS_RELOAD", 10*time.Second)
		if err != nil {
			writeJSONError(w, http.StatusBadGateway, "campaign", err.Error())
			return
		}
		writeCampaignJSON(w, out)
	default:
		writeJSONError(w, http.StatusNotFound, "not_found", "unknown params path")
	}
}

// handleProfileReset is the debug-mode F6 endpoint: POST {role} -> CAMPAIGN_RESET.
func (a *app) handleProfileReset(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSONError(w, http.StatusMethodNotAllowed, "method", "POST only")
		return
	}
	var req struct {
		Role int `json:"role"`
	}
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<16))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&req); err != nil {
		writeJSONError(w, http.StatusBadRequest, "bad_json", err.Error())
		return
	}
	if req.Role <= 0 {
		writeJSONError(w, http.StatusBadRequest, "bad_request", "role must be positive")
		return
	}
	out, err := a.campaign.Call("CAMPAIGN_RESET "+strconv.Itoa(req.Role), 10*time.Second)
	if err != nil {
		writeJSONError(w, http.StatusBadGateway, "campaign", err.Error())
		return
	}
	if strings.HasPrefix(out, "ERR|") {
		writeCampaignFailure(w, strings.TrimPrefix(out, "ERR|"))
		return
	}
	if !strings.HasPrefix(out, "OK|") {
		writeJSONError(w, http.StatusBadGateway, "campaign_result", fmt.Sprintf("unexpected reset response: %s", truncate(out, 120)))
		return
	}
	writeJSON(w, map[string]any{"ok": true, "role": req.Role})
}
