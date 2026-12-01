package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"time"
)

// ReplayStats mirrors the summary emitted by simple-art/tools/server_replay.mjs --json.
type ReplayStats struct {
	Inputs int `json:"inputs"`
	Units  int `json:"units"`
	Frames int `json:"frames"`
	Kills  int `json:"kills"`
}

type ReplaySource struct {
	File         string `json:"file"`
	Bytes        int64  `json:"bytes"`
	SHA256       string `json:"sha256"`
	BattleID     int    `json:"battleId"`
	ServerFrames int    `json:"serverFrames"`
	Stop         string `json:"stop"`
	BadRecords   int    `json:"badRecords"`
}

type ReplayReport struct {
	Stats   ReplayStats    `json:"stats"`
	Hash    string         `json:"hash"`
	Sources []ReplaySource `json:"sources"`
}

type ReplayData struct {
	SKRP      string       `json:"skrp"`
	Output    string       `json:"output"`
	Generated string       `json:"generated"`
	Report    ReplayReport `json:"report"`
}

// generateReplay transcodes one SKRP2 recording into battle3d's
// server_replay_data.js and returns the summary for the HTTP API.
func generateReplay(node, artRoot, skrp, cacheDir string) (*ReplayData, error) {
	script := filepath.Join(artRoot, "tools", "server_replay.mjs")
	if _, err := os.Stat(script); err != nil {
		return nil, fmt.Errorf("transcoder script: %w", err)
	}
	if _, err := os.Stat(skrp); err != nil {
		return nil, fmt.Errorf("skrp input: %w", err)
	}
	if err := os.MkdirAll(cacheDir, 0o755); err != nil {
		return nil, fmt.Errorf("cache dir: %w", err)
	}
	out := filepath.Join(cacheDir, "server_replay_data.js")
	if err := runNode(node, script, "--in", skrp, "--out", out); err != nil {
		return nil, err
	}

	cmd := exec.Command(node, script, "--in", skrp, "--json")
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	raw, err := cmd.Output()
	if err != nil {
		return nil, fmt.Errorf("node --json: %w: %s", err, truncate(stderr.String(), 400))
	}
	var report ReplayReport
	if err := json.Unmarshal(bytes.TrimSpace(raw), &report); err != nil {
		return nil, fmt.Errorf("parse replay report: %w (output=%s)", err, truncate(string(raw), 300))
	}
	if report.Stats.Units <= 0 || report.Stats.Frames <= 0 {
		return nil, fmt.Errorf("empty replay: units=%d frames=%d", report.Stats.Units, report.Stats.Frames)
	}
	return &ReplayData{
		SKRP:      skrp,
		Output:    out,
		Generated: time.Now().Format(time.RFC3339),
		Report:    report,
	}, nil
}

func runNode(node, script string, args ...string) error {
	cmd := exec.Command(node, append([]string{script}, args...)...)
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	if err := cmd.Run(); err != nil {
		return fmt.Errorf("node %s: %w: %s", filepath.Base(script), err, truncate(stderr.String(), 500))
	}
	return nil
}

func truncate(s string, n int) string {
	if len(s) <= n {
		return s
	}
	return s[:n] + "..."
}
