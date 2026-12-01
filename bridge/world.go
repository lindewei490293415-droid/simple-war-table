package main

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"sync"
	"time"

	"github.com/gorilla/websocket"
	"github.com/lindewei490293415-droid/simple-client/pkg/gateclient"
	"github.com/lindewei490293415-droid/simple-client/pkg/streamclient"
)

const worldStreamID = "world"

var worldUpgrader = websocket.Upgrader{
	ReadBufferSize:  1024,
	WriteBufferSize: 16 * 1024,
	// Dev BFF is same-origin; allow any origin so local tooling can connect too.
	CheckOrigin: func(r *http.Request) bool { return true },
}

type worldHub struct {
	gateAddr string

	mu       sync.Mutex
	sessions map[string]*worldSession
}

func newWorldHub(gateAddr string) *worldHub {
	return &worldHub{gateAddr: gateAddr, sessions: make(map[string]*worldSession)}
}

func (h *worldHub) count() int {
	h.mu.Lock()
	defer h.mu.Unlock()
	return len(h.sessions)
}

func (h *worldHub) get(id string) *worldSession {
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.sessions[id]
}

func (h *worldHub) login(account, token string) (*worldSession, error) {
	gate, err := gateclient.Dial(h.gateAddr)
	if err != nil {
		return nil, fmt.Errorf("gate dial: %w", err)
	}
	res, err := gate.Login(account, token, 3*time.Second)
	if err != nil {
		gate.Close()
		return nil, err
	}
	if res.GateAddr == "" || res.StreamToken == "" {
		gate.Close()
		return nil, fmt.Errorf("gate returned empty gate_addr/stream_token")
	}
	s := &worldSession{
		id:       newSessionID(),
		roleID:   res.RoleId,
		name:     res.Name,
		gateAddr: res.GateAddr,
		token:    res.StreamToken,
		gate:     gate,
		subs:     make(map[chan []byte]struct{}),
	}
	if err := s.connect(); err != nil {
		gate.Close()
		return nil, err
	}
	h.mu.Lock()
	h.sessions[s.id] = s
	h.mu.Unlock()
	log.Printf("world session %s role=%d gate=%s stream=%s", s.id, s.roleID, s.gateAddr, worldStreamID)
	return s, nil
}

type worldStats struct {
	Frames       int64  `json:"frames"`
	KeyFrames    int64  `json:"keyFrames"`
	Notices      int64  `json:"notices"`
	Entities     int    `json:"entities"`
	LastPack     int64  `json:"lastPack"`
	LastFrame    int64  `json:"lastFrame"`
	LastNotice   string `json:"lastNotice,omitempty"`
	StreamClosed bool   `json:"streamClosed"`
}

type worldEntity struct {
	Index       int64  `json:"i"`
	Generation  int32  `json:"g,omitempty"`
	Op          int32  `json:"op,omitempty"`
	X           int32  `json:"x"`
	Y           int32  `json:"y"`
	Level       int32  `json:"lv,omitempty"`
	Color       int32  `json:"c,omitempty"`
	State       int32  `json:"st,omitempty"`
	BattleID    int64  `json:"bid,omitempty"`
	HP          int32  `json:"hp,omitempty"`
	ChangedMask uint64 `json:"mask,omitempty"`
}

type worldNotice struct {
	Stream string `json:"stream,omitempty"`
	Reason int32  `json:"reason"`
	Detail string `json:"detail,omitempty"`
}

type worldMessage struct {
	Type     string        `json:"type"`
	Session  string        `json:"session,omitempty"`
	Stream   string        `json:"stream,omitempty"`
	Pack     int64         `json:"pack,omitempty"`
	Frame    int64         `json:"frame,omitempty"`
	KeyFrame bool          `json:"key,omitempty"`
	Entities int           `json:"entities,omitempty"`
	Deltas   []worldEntity `json:"deltas,omitempty"`
	Notice   *worldNotice  `json:"notice,omitempty"`
	Stats    *worldStats   `json:"stats,omitempty"`
	Detail   string        `json:"detail,omitempty"`
	At       int64         `json:"at,omitempty"`
}

type worldSession struct {
	id       string
	roleID   int64
	name     string
	gateAddr string
	token    string
	gate     *gateclient.Client

	mu      sync.Mutex
	stream  *streamclient.Client
	subs    map[chan []byte]struct{}
	history [][]byte
	stats   worldStats
	closed  bool
}

func newSessionID() string {
	var b [8]byte
	if _, err := rand.Read(b[:]); err != nil {
		return fmt.Sprintf("s%d", time.Now().UnixNano())
	}
	return hex.EncodeToString(b[:])
}

func (s *worldSession) connect() error {
	sc, err := streamclient.Dial(s.gateAddr, s.roleID, s.token, 0, 5*time.Second)
	if err != nil {
		return fmt.Errorf("stream dial: %w", err)
	}
	sc.SetNoticeHandler(s.onNotice)
	sc.SetFrameHandler(worldStreamID, s.onFrame)
	if err := sc.Subscribe(worldStreamID, 5*time.Second); err != nil {
		sc.Close()
		return fmt.Errorf("stream subscribe %s: %w", worldStreamID, err)
	}
	s.mu.Lock()
	s.stream = sc
	s.mu.Unlock()
	go s.watch(sc)
	return nil
}

func (s *worldSession) watch(sc *streamclient.Client) {
	<-sc.Done()
	s.mu.Lock()
	if s.closed {
		s.mu.Unlock()
		return
	}
	s.stats.StreamClosed = true
	s.mu.Unlock()
	log.Printf("world session %s stream closed", s.id)
	s.broadcast(worldMessage{
		Type:    "stream_closed",
		Session: s.id,
		Stream:  worldStreamID,
		Detail:  "gateway connection ended",
		At:      time.Now().UnixMilli(),
	})
}

func (s *worldSession) onFrame(f *streamclient.Frame) {
	if f == nil {
		return
	}
	msg := worldMessage{
		Type:     "frame",
		Session:  s.id,
		Stream:   f.StreamId,
		Pack:     f.PackId,
		Frame:    f.FrameId,
		KeyFrame: f.KeyFrame,
		Entities: int(f.EntityCount),
		At:       time.Now().UnixMilli(),
	}
	if len(f.Deltas) > 0 {
		msg.Deltas = make([]worldEntity, 0, len(f.Deltas))
		for _, d := range f.Deltas {
			msg.Deltas = append(msg.Deltas, worldEntity{
				Index: d.EntityIndex, Generation: d.Generation, Op: d.Op,
				X: d.X, Y: d.Y, Level: d.Level, Color: d.Color, State: d.State,
				BattleID: d.BattleId, HP: d.Hp, ChangedMask: d.ChangedMask,
			})
		}
	}
	data, err := json.Marshal(msg)
	if err != nil {
		log.Printf("world session %s marshal frame: %v", s.id, err)
		return
	}

	s.mu.Lock()
	s.stats.Frames++
	s.stats.LastPack = f.PackId
	s.stats.LastFrame = f.FrameId
	if f.KeyFrame {
		s.stats.KeyFrames++
		s.stats.Entities = int(f.EntityCount)
		s.history = [][]byte{data}
	} else if len(s.history) < 256 {
		s.history = append(s.history, data)
	}
	s.mu.Unlock()
	s.broadcastBytes(data)
}

func (s *worldSession) onNotice(n *streamclient.Notice) {
	if n == nil {
		return
	}
	msg := worldMessage{
		Type:    "notice",
		Session: s.id,
		Stream:  n.StreamId,
		Notice:  &worldNotice{Stream: n.StreamId, Reason: n.Reason, Detail: n.Detail},
		At:      time.Now().UnixMilli(),
	}
	data, err := json.Marshal(msg)
	if err != nil {
		return
	}

	s.mu.Lock()
	s.stats.Notices++
	s.stats.LastNotice = fmt.Sprintf("reason=%d %s", n.Reason, n.Detail)
	if n.Reason == 8 && s.stream != nil {
		s.token = s.stream.Token()
	}
	s.mu.Unlock()
	s.broadcastBytes(data)
}

func (s *worldSession) subscribe() (chan []byte, [][]byte) {
	ch := make(chan []byte, 64)
	s.mu.Lock()
	s.subs[ch] = struct{}{}
	stats := s.stats
	history := make([][]byte, len(s.history))
	copy(history, s.history)
	s.mu.Unlock()

	hello := worldMessage{
		Type:    "hello",
		Session: s.id,
		Stream:  worldStreamID,
		Stats:   &stats,
		At:      time.Now().UnixMilli(),
	}
	head := make([][]byte, 0, len(history)+1)
	if data, err := json.Marshal(hello); err == nil {
		head = append(head, data)
	}
	head = append(head, history...)
	return ch, head
}

func (s *worldSession) unsubscribe(ch chan []byte) {
	s.mu.Lock()
	if _, ok := s.subs[ch]; ok {
		delete(s.subs, ch)
		close(ch)
	}
	s.mu.Unlock()
}

func (s *worldSession) broadcastBytes(data []byte) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for ch := range s.subs {
		select {
		case ch <- data:
		default:
		}
	}
}

func (s *worldSession) broadcast(msg worldMessage) {
	data, err := json.Marshal(msg)
	if err != nil {
		return
	}
	s.broadcastBytes(data)
}

func (s *worldSession) snapshot() worldStats {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.stats
}

func (h *worldHub) handleLogin(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSONStatus(w, http.StatusMethodNotAllowed, map[string]any{"error": "POST required"})
		return
	}
	var req struct {
		Account string `json:"account"`
		Token   string `json:"token"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSONStatus(w, http.StatusBadRequest, map[string]any{"error": "bad json"})
		return
	}
	if req.Account == "" || req.Token == "" {
		writeJSONStatus(w, http.StatusBadRequest, map[string]any{"error": "account and token required"})
		return
	}
	s, err := h.login(req.Account, req.Token)
	if err != nil {
		writeJSONStatus(w, http.StatusBadGateway, map[string]any{"error": err.Error()})
		return
	}
	writeJSON(w, map[string]any{
		"session":  s.id,
		"roleId":   s.roleID,
		"name":     s.name,
		"gateAddr": s.gateAddr,
		"stream":   worldStreamID,
	})
}

func (h *worldHub) handleWorldStream(w http.ResponseWriter, r *http.Request) {
	s := h.get(r.URL.Query().Get("session"))
	if s == nil {
		writeJSONStatus(w, http.StatusNotFound, map[string]any{"error": "unknown session"})
		return
	}
	conn, err := worldUpgrader.Upgrade(w, r, nil)
	if err != nil {
		log.Printf("world ws upgrade: %v", err)
		return
	}
	defer conn.Close()

	ch, history := s.subscribe()
	defer s.unsubscribe(ch)

	for _, data := range history {
		_ = conn.SetWriteDeadline(time.Now().Add(5 * time.Second))
		if err := conn.WriteMessage(websocket.TextMessage, data); err != nil {
			return
		}
	}

	done := make(chan struct{})
	go func() {
		defer close(done)
		for {
			if _, _, err := conn.ReadMessage(); err != nil {
				return
			}
		}
	}()

	for {
		select {
		case <-done:
			return
		case data, ok := <-ch:
			if !ok {
				return
			}
			_ = conn.SetWriteDeadline(time.Now().Add(5 * time.Second))
			if err := conn.WriteMessage(websocket.TextMessage, data); err != nil {
				return
			}
		}
	}
}

func (h *worldHub) handleWorldState(w http.ResponseWriter, r *http.Request) {
	s := h.get(r.URL.Query().Get("session"))
	if s == nil {
		writeJSONStatus(w, http.StatusNotFound, map[string]any{"error": "unknown session"})
		return
	}
	writeJSON(w, map[string]any{
		"session": s.id,
		"roleId":  s.roleID,
		"name":    s.name,
		"stats":   s.snapshot(),
	})
}

func writeJSONStatus(w http.ResponseWriter, code int, value any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(value)
}
