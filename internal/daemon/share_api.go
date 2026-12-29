package daemon

import (
	"click2read/internal/roomtunnel"
	"click2read/internal/share"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"net/http"
	"path/filepath"
	"strings"
	"time"
)

func (d *Daemon) handleShareScan(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeAPIError(w, http.StatusMethodNotAllowed, "method_not_allowed", "método no permitido")
		return
	}
	req, err := decodeJSON[struct {
		Root string `json:"root"`
	}](r, 16384)
	if err != nil {
		writeAPIError(w, http.StatusBadRequest, "invalid_json", "JSON inválido")
		return
	}
	scanCtx, cancel := context.WithTimeout(r.Context(), 15*time.Second)
	defer cancel()
	rep, err := share.ScanBeforeShareContext(scanCtx, req.Root)
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	writeJSON(w, http.StatusOK, rep)
}

func (d *Daemon) handleShareCreate(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeAPIError(w, http.StatusMethodNotAllowed, "method_not_allowed", "método no permitido")
		return
	}
	req, err := decodeJSON[struct {
		Root          string `json:"root"`
		AllowDownload bool   `json:"allowDownload"`
		AllowEditLink bool   `json:"allowEditLink"`
		ForceFollow   bool   `json:"forceFollow"`
		Password      string `json:"password"`
		TTLMinutes    int    `json:"ttlMinutes"`
		AllowSecrets  bool   `json:"allowSecrets"`
		MaxUploadMB   int64  `json:"maxUploadMb"`
	}](r, 32768)
	if err != nil {
		writeAPIError(w, http.StatusBadRequest, "invalid_json", "JSON inválido")
		return
	}
	abs, err := filepath.Abs(strings.TrimSpace(req.Root))
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	sum := sha256.Sum256([]byte(abs))
	metaDir := filepath.Join(d.stateDir, "explorer-meta", hex.EncodeToString(sum[:8]))
	ttl := time.Duration(req.TTLMinutes) * time.Minute
	res, err := d.shares.Create(share.CreateOptions{
		Root:           abs,
		MetaDir:        metaDir,
		InboxBaseDir:   filepath.Join(d.stateDir, "share-inbox"),
		YjsLogDir:      filepath.Join(d.stateDir, "share-yjs"),
		AllowDownload:  req.AllowDownload,
		AllowEditLink:  req.AllowEditLink,
		ForceFollow:    req.ForceFollow,
		Password:       req.Password,
		TTL:            ttl,
		AllowSecrets:   req.AllowSecrets,
		MaxUploadBytes: req.MaxUploadMB << 20,
	})
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": err.Error()})
		return
	}
	d.logs.add("", fmt.Sprintf("sala compartida abierta (%s) en 127.0.0.1:%d", res.Summary.ID, res.Summary.GuestPort))
	writeJSON(w, http.StatusOK, res)
}

func (d *Daemon) handleShareList(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeAPIError(w, http.StatusMethodNotAllowed, "method_not_allowed", "método no permitido")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"rooms": d.shares.List()})
}

func (d *Daemon) handleSharePresenter(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeAPIError(w, http.StatusMethodNotAllowed, "method_not_allowed", "método no permitido")
		return
	}
	req, err := decodeJSON[struct {
		RoomID      string             `json:"roomId"`
		RelDir      string             `json:"relDir"`
		RelPath     string             `json:"relPath"`
		Position    string             `json:"position"`
		Pointer     *share.PointerMark `json:"pointer"`
		ForceFollow *bool              `json:"forceFollow"`
	}](r, 16384)
	if err != nil {
		writeAPIError(w, http.StatusBadRequest, "invalid_json", "JSON inválido")
		return
	}
	room, ok := d.shares.Get(req.RoomID)
	if !ok {
		writeJSON(w, http.StatusNotFound, map[string]any{"error": "sala no encontrada"})
		return
	}
	ps, err := room.UpdatePresenter(req.RelDir, req.RelPath, req.Position, req.Pointer, req.ForceFollow)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"presenter": ps})
}

func (d *Daemon) handleShareKick(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeAPIError(w, http.StatusMethodNotAllowed, "method_not_allowed", "método no permitido")
		return
	}
	req, err := decodeJSON[struct {
		RoomID  string `json:"roomId"`
		GuestID string `json:"guestId"`
	}](r, 8192)
	if err != nil {
		writeAPIError(w, http.StatusBadRequest, "invalid_json", "JSON inválido")
		return
	}
	room, ok := d.shares.Get(req.RoomID)
	if !ok {
		writeJSON(w, http.StatusNotFound, map[string]any{"error": "sala no encontrada"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"kicked": room.KickGuest(req.GuestID)})
}

func (d *Daemon) handleShareClose(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeAPIError(w, http.StatusMethodNotAllowed, "method_not_allowed", "método no permitido")
		return
	}
	req, err := decodeJSON[struct {
		RoomID string `json:"roomId"`
	}](r, 8192)
	if err != nil {
		writeAPIError(w, http.StatusBadRequest, "invalid_json", "JSON inválido")
		return
	}
	d.stopShareTunnel(req.RoomID)
	if err := d.shares.Close(req.RoomID); err != nil {
		writeExplorerStatus(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (d *Daemon) handleShareCloseAll(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeAPIError(w, http.StatusMethodNotAllowed, "method_not_allowed", "método no permitido")
		return
	}
	d.stopAllShareTunnels()
	n := d.shares.CloseAll()
	writeJSON(w, http.StatusOK, map[string]any{"closed": n})
}

func (d *Daemon) handleShareHistory(w http.ResponseWriter, r *http.Request) {
	room, ok := d.shares.Get(r.URL.Query().Get("roomId"))
	if !ok {
		writeJSON(w, http.StatusNotFound, map[string]any{"error": "sala no encontrada"})
		return
	}
	hist, err := room.History(r.URL.Query().Get("path"))
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"history": hist})
}

func (d *Daemon) handleShareHistoryRestore(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeAPIError(w, http.StatusMethodNotAllowed, "method_not_allowed", "método no permitido")
		return
	}
	req, err := decodeJSON[struct {
		RoomID    string `json:"roomId"`
		RelPath   string `json:"relPath"`
		VersionID string `json:"versionId"`
	}](r, 16384)
	if err != nil {
		writeAPIError(w, http.StatusBadRequest, "invalid_json", "JSON inválido")
		return
	}
	room, ok := d.shares.Get(req.RoomID)
	if !ok {
		writeJSON(w, http.StatusNotFound, map[string]any{"error": "sala no encontrada"})
		return
	}
	res, err := room.RestoreHistory(req.RelPath, req.VersionID)
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (d *Daemon) handleQR(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeAPIError(w, http.StatusMethodNotAllowed, "method_not_allowed", "método no permitido")
		return
	}
	text := strings.TrimSpace(r.URL.Query().Get("text"))
	format := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("format")))
	if format == "" {
		format = "svg"
	}
	qr, err := share.EncodeQR(text)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": err.Error()})
		return
	}
	if format == "png" {
		data, err := qr.PNG(8)
		if err != nil {
			http.Error(w, "error generando PNG", http.StatusInternalServerError)
			return
		}
		w.Header().Set("Content-Type", "image/png")
		w.Header().Set("Content-Disposition", `attachment; filename="qr.png"`)
		w.Header().Set("Cache-Control", "no-store")
		_, _ = w.Write(data)
		return
	}
	w.Header().Set("Content-Type", "image/svg+xml; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	_, _ = w.Write([]byte(qr.SVG(6)))
}

// ---- PDF (H5-05), Audio ID3 (H9-02), EPUB/CBZ (H9-05) y Constructor Modular (H10-04) ----

func (d *Daemon) handleShareTunnelStart(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeAPIError(w, http.StatusMethodNotAllowed, "method_not_allowed", "método no permitido")
		return
	}
	req, err := decodeJSON[struct {
		RoomID  string `json:"roomId"`
		Mode    string `json:"mode"` // quick | pinggy | tunnl | ssh
		Confirm bool   `json:"confirm"`
	}](r, 8192)
	if err != nil {
		writeAPIError(w, http.StatusBadRequest, "invalid_json", "JSON inválido")
		return
	}
	if !req.Confirm {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "se requiere confirmación humana explícita (confirm: true) antes de abrir un túnel a internet"})
		return
	}
	room, ok := d.shares.Get(req.RoomID)
	if !ok {
		writeJSON(w, http.StatusNotFound, map[string]any{"error": "sala no encontrada"})
		return
	}
	mode := strings.TrimSpace(req.Mode)
	if mode == "" {
		mode = "quick"
	}
	switch mode {
	case "quick", "pinggy", "tunnl", "ssh":
	default:
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "modo inválido para túnel de sala (quick, pinggy, tunnl o ssh)"})
		return
	}

	buildShareTunnel := func(m string) (roomtunnel.Tunnel, error) {
		if d.opts.TunnelFactory != nil {
			return d.opts.TunnelFactory(m)
		}
		switch m {
		case "pinggy":
			return &roomtunnel.Pinggy{}, nil
		case "tunnl":
			return &roomtunnel.Tunnl{}, nil
		case "ssh":
			return &roomtunnel.SSH{}, nil
		default:
			return &roomtunnel.Quick{}, nil
		}
	}

	modes := []string{mode}
	if mode == "quick" && d.opts.TunnelFactory == nil {
		modes = []string{"quick", "pinggy", "tunnl", "ssh"}
	}

	// Validar que el modo principal pueda construirse antes de lanzar goroutines.
	firstTun, err := buildShareTunnel(modes[0])
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]any{"error": err.Error()})
		return
	}

	d.stopShareTunnel(req.RoomID)
	sum := room.Summary()
	parentCtx := d.ctx
	if parentCtx == nil {
		parentCtx = context.Background()
	}
	tCtx, tCancel := context.WithCancel(parentCtx)
	st := &shareTunnel{roomID: req.RoomID, mode: modes[0], cancel: tCancel, done: make(chan struct{})}
	readyCh := make(chan string, 1)

	d.shareMgr.set(req.RoomID, st)

	go func() {
		defer close(st.done)
		sent := false
		for i, m := range modes {
			if tCtx.Err() != nil {
				return
			}
			var tun roomtunnel.Tunnel
			var bErr error
			if i == 0 {
				tun = firstTun
			} else {
				tun, bErr = buildShareTunnel(m)
				if bErr != nil {
					st.mu.Lock()
					st.lastErr = bErr.Error()
					st.mu.Unlock()
					continue
				}
			}
			st.mu.Lock()
			st.mode = m
			st.mu.Unlock()

			events := make(chan roomtunnel.Event, 16)
			gotURL := false
			evDone := make(chan struct{})
			go func() {
				defer close(evDone)
				for ev := range events {
					if ev.URL != "" {
						gotURL = true
						st.mu.Lock()
						st.publicURL = ev.URL
						st.lastErr = ""
						st.mu.Unlock()
						if !sent {
							sent = true
							readyCh <- ev.URL
						}
					}
					if ev.Err != nil {
						st.mu.Lock()
						st.lastErr = ev.Err.Error()
						st.mu.Unlock()
					}
				}
			}()
			runErr := tun.Run(tCtx, sum.GuestPort, events)
			close(events)
			<-evDone
			if runErr != nil && tCtx.Err() == nil {
				st.mu.Lock()
				st.lastErr = runErr.Error()
				st.mu.Unlock()
			}
			if gotURL || tCtx.Err() != nil {
				return
			}
		}
	}()

	var pubURL string
	select {
	case pubURL = <-readyCh:
	case <-time.After(25 * time.Second):
	case <-r.Context().Done():
	}

	st.mu.Lock()
	if pubURL == "" {
		pubURL = st.publicURL
	}
	activeMode := st.mode
	lastErr := st.lastErr
	st.mu.Unlock()

	writeJSON(w, http.StatusOK, map[string]any{
		"roomId":    req.RoomID,
		"mode":      activeMode,
		"guestPort": sum.GuestPort,
		"publicUrl": pubURL,
		"error":     lastErr,
	})
}

func (d *Daemon) handleShareTunnelStop(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeAPIError(w, http.StatusMethodNotAllowed, "method_not_allowed", "método no permitido")
		return
	}
	req, err := decodeJSON[struct {
		RoomID string `json:"roomId"`
	}](r, 8192)
	if err != nil {
		writeAPIError(w, http.StatusBadRequest, "invalid_json", "JSON inválido")
		return
	}
	d.stopShareTunnel(req.RoomID)
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (d *Daemon) handleShareTunnelStatus(w http.ResponseWriter, r *http.Request) {
	id := r.URL.Query().Get("roomId")
	st, ok := d.shareMgr.get(id)
	if !ok {
		writeJSON(w, http.StatusOK, map[string]any{"active": false})
		return
	}
	st.mu.Lock()
	defer st.mu.Unlock()
	writeJSON(w, http.StatusOK, map[string]any{
		"active":    true,
		"roomId":    st.roomID,
		"mode":      st.mode,
		"publicUrl": st.publicURL,
		"error":     st.lastErr,
	})
}

func (d *Daemon) stopShareTunnel(roomID string) {
	st, ok := d.shareMgr.delete(roomID)
	if ok {
		st.cancel()
		select {
		case <-st.done:
		case <-time.After(2 * time.Second):
		}
	}
}

func (d *Daemon) stopAllShareTunnels() {
	d.shareMgr.stopAll()
}
