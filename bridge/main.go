package main

import (
	"encoding/json"
	"flag"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"
)

type app struct {
	root     string
	artRoot  string
	webRoot  string
	cacheDir string
	skrp     string
	dataPath string
	data     *ReplayData
	hub      *worldHub
}

func main() {
	root := flag.String("root", ".", "repository root")
	addr := flag.String("addr", "127.0.0.1:18080", "HTTP listen address")
	gate := flag.String("gate", "127.0.0.1:20031", "gate address for /api/login")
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
		skrp:     resolve(rootAbs, *skrp, "upstream/simple-art/experiments/battle3d/testdata/go_replay_920.skrp"),
	}
	if err := a.validate(); err != nil {
		log.Fatalf("config: %v", err)
	}
	a.hub = newWorldHub(*gate)

	data, err := generateReplay(*node, a.artRoot, a.skrp, a.cacheDir)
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
	mux.HandleFunc("/", a.handleRoot)

	srv := &http.Server{
		Addr:              *addr,
		Handler:           logRequests(mux),
		ReadHeaderTimeout: 5 * time.Second,
	}
	log.Printf("wtbridge: http://%s/ art=%s", *addr, a.artRoot)
	log.Printf("wtbridge: gate=%s", *gate)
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
	writeJSON(w, map[string]any{
		"ok":       true,
		"skrp":     filepath.Base(a.skrp),
		"units":    a.data.Report.Stats.Units,
		"frames":   a.data.Report.Stats.Frames,
		"kills":    a.data.Report.Stats.Kills,
		"sessions": a.hub.count(),
	})
}

func (a *app) handleReplay(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, a.data)
}

func writeJSON(w http.ResponseWriter, value any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	if err := json.NewEncoder(w).Encode(value); err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
	}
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
