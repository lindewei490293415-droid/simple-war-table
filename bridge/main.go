package main

import (
	"flag"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

type app struct {
	root     string
	artRoot  string
	webRoot  string
	cacheDir string
	node     string
	dataPath string
	hub      *worldHub
	campaign *campaignClient

	// mu guards the currently served replay (P0.5 swaps it after each battle).
	mu   sync.RWMutex
	skrp string
	data *ReplayData
	// battleMu serializes start → fetch replay → swap (one battle at a time).
	battleMu sync.Mutex
}

func main() {
	root := flag.String("root", ".", "repository root")
	addr := flag.String("addr", "127.0.0.1:18080", "HTTP listen address")
	gate := flag.String("gate", "127.0.0.1:20031", "gate address for /api/login")
	campaign := flag.String("campaign", "127.0.0.1:21039", "campaign biz gRPC address (sngo /sngo.bridge.Business/Call)")
	campaignToken := flag.String("campaign-token", os.Getenv("CAMPAIGN_TOKEN"), "campaign biz token (sent in every payload)")
	node := flag.String("node", "node", "node executable")
	skrp := flag.String("skrp", "", "SKRP2 file (default: battle3d testdata/go_replay_920.skrp)")
	art := flag.String("art", "", "simple-art root (default: <root>/upstream/simple-art)")
	web := flag.String("web", "", "web root (default: <root>/web)")
	cache := flag.String("cache", "", "generated data dir (default: <root>/build/replay)")
	flag.Parse()

	rootAbs, err := filepath.Abs(*root)
	if err != nil {
		log.Fatalf("root: %v", err)
	}
	a := &app{
		root:     rootAbs,
		artRoot:  resolve(rootAbs, *art, "upstream/simple-art"),
		webRoot:  resolve(rootAbs, *web, "web"),
		cacheDir: resolve(rootAbs, *cache, "build/replay"),
		node:     *node,
		skrp:     resolve(rootAbs, *skrp, "upstream/simple-art/experiments/battle3d/testdata/go_replay_920.skrp"),
	}
	if err := a.validate(); err != nil {
		log.Fatalf("config: %v", err)
	}
	a.hub = newWorldHub(*gate)
	campaignClient, err := newCampaignClient(*campaign, *campaignToken)
	if err != nil {
		log.Fatalf("campaign client: %v", err)
	}
	a.campaign = campaignClient

	data, err := generateReplay(a.node, a.artRoot, a.skrp, a.cacheDir)
	if err != nil {
		log.Fatalf("generate replay: %v", err)
	}
	a.data = data
	a.dataPath = filepath.Join(a.cacheDir, "server_replay_data.js")

	mux := http.NewServeMux()
	mux.HandleFunc("/api/health", a.handleHealth)
	mux.HandleFunc("/api/replay", a.handleReplay)
	mux.HandleFunc("/api/login", a.hub.handleLogin)
	mux.HandleFunc("/api/world/stream", a.hub.handleWorldStream)
	mux.HandleFunc("/api/world/state", a.hub.handleWorldState)
	mux.HandleFunc("/api/battle/start", a.handleBattleStart)
	mux.HandleFunc("/api/claim", a.handleClaim)
	mux.HandleFunc("/api/profile", a.handleProfile)
	mux.HandleFunc("/api/army", a.handleArmy)
	mux.HandleFunc("/api/march", a.handleMarch)
	mux.HandleFunc("/api/army/events", a.handleArmyEvents)
	mux.HandleFunc("/api/engage", a.handleEngage)
	mux.HandleFunc("/api/params", a.handleParams)
	mux.HandleFunc("/api/params/reload", a.handleParams)
	mux.HandleFunc("/api/profile/reset", a.handleProfileReset)
	mux.HandleFunc("/", a.handleRoot)

	srv := &http.Server{
		Addr:              *addr,
		Handler:           logRequests(mux),
		ReadHeaderTimeout: 5 * time.Second,
	}
	log.Printf("wtbridge: http://%s/ art=%s", *addr, a.artRoot)
	log.Printf("wtbridge: gate=%s campaign=%s", *gate, *campaign)
	log.Printf("wtbridge: skrp=%s units=%d frames=%d kills=%d",
		filepath.Base(a.skrp), data.Report.Stats.Units, data.Report.Stats.Frames, data.Report.Stats.Kills)
	if err := srv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
		log.Fatalf("listen: %v", err)
	}
}

func (a *app) validate() error {
	for _, path := range []string{a.artRoot, a.webRoot} {
		info, err := os.Stat(path)
		if err != nil {
			return err
		}
		if !info.IsDir() {
			return &os.PathError{Op: "stat", Path: path, Err: os.ErrInvalid}
		}
	}
	if _, err := os.Stat(filepath.Join(a.artRoot, "tools", "server_replay.mjs")); err != nil {
		return err
	}
	if _, err := os.Stat(filepath.Join(a.webRoot, "index.html")); err != nil {
		return err
	}
	if _, err := os.Stat(a.skrp); err != nil {
		return err
	}
	return nil
}

func resolve(root, value, fallback string) string {
	if value == "" {
		value = fallback
	}
	if filepath.IsAbs(value) {
		return filepath.Clean(value)
	}
	return filepath.Join(root, value)
}

func (a *app) handleRoot(w http.ResponseWriter, r *http.Request) {
	switch r.URL.Path {
	case "/art/experiments/battle3d/replay_data.js":
		// P0.3 shows exactly one SKRP2 recording; do not load the 8 MB demo bundle.
		w.Header().Set("Content-Type", "application/javascript; charset=utf-8")
		w.Header().Set("Cache-Control", "no-store")
		_, _ = w.Write([]byte("window.__BATTLES__ = [];\n"))
		return
	case "/art/experiments/battle3d/server_replay_data.js":
		w.Header().Set("Cache-Control", "no-store")
		http.ServeFile(w, r, a.dataPath)
		return
	}
	if strings.HasPrefix(r.URL.Path, "/art/") {
		http.StripPrefix("/art/", http.FileServer(http.Dir(a.artRoot))).ServeHTTP(w, r)
		return
	}
	http.FileServer(http.Dir(a.webRoot)).ServeHTTP(w, r)
}

func (a *app) handleHealth(w http.ResponseWriter, r *http.Request) {
	data, skrp := a.replaySnapshot()
	writeJSON(w, map[string]any{
		"ok":       true,
		"skrp":     filepath.Base(skrp),
		"units":    data.Report.Stats.Units,
		"frames":   data.Report.Stats.Frames,
		"kills":    data.Report.Stats.Kills,
		"sessions": a.hub.count(),
	})
}

func (a *app) handleReplay(w http.ResponseWriter, r *http.Request) {
	data, _ := a.replaySnapshot()
	writeJSON(w, data)
}

func writeJSON(w http.ResponseWriter, value any) {
	writeJSONStatus(w, http.StatusOK, value)
}

func logRequests(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		next.ServeHTTP(w, r)
		if strings.HasPrefix(r.URL.Path, "/api/") || r.URL.Path == "/" || strings.HasSuffix(r.URL.Path, "replay_data.js") {
			log.Printf("%s %s %s", r.Method, r.URL.RequestURI(), time.Since(start).Round(time.Millisecond))
		}
	})
}
