package daemon

import (
	"encoding/json"
	"errors"
	"net/http"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"click2read/internal/explorer"
	"click2read/internal/share"
)

// registerShareLiveRoutes monta los endpoints del dueño para:
// - PEC-803..806: láser, control remoto QR, sala de cine, buzón aislado, encuestas
// - Relay binario opaco Yjs CRDT (/yjs/update, /yjs/updates y alias /share/yjs/*)
// - PEC-404: multiusuario local por sitio + TOTP 2FA + audit.jsonl (/sites/users/* y alias /share/sites/users/*)
// Todos heredan d.auth(mux) con validación estricta de Host loopback, Origin y token.
func (d *Daemon) registerShareLiveRoutes(mux *http.ServeMux) {
	// Estado en vivo y long-poll del dueño
	mux.HandleFunc("/share/live/state", d.handleShareLiveState)
	mux.HandleFunc("/share/live/poll", d.handleShareLivePoll)

	// PEC-803: Puntero láser y resaltados efímeros
	mux.HandleFunc("/share/laser", d.handleShareLaser)

	// PEC-804: Teléfono como control remoto vía QR
	mux.HandleFunc("/share/remote/token", d.handleShareRemoteToken)
	mux.HandleFunc("/share/remote/qr", d.handleShareRemoteQR)
	mux.HandleFunc("/share/remote/revoke", d.handleShareRemoteRevoke)

	// PEC-806: Sala de cine sincronizada (Watch Party)
	mux.HandleFunc("/share/watchparty", d.handleShareWatchParty)

	// PEC-805: Buzón de entrega aislado (listar / aprobar / rechazar)
	mux.HandleFunc("/share/inbox/list", d.handleShareInboxList)
	mux.HandleFunc("/share/inbox/approve", d.handleShareInboxApprove)
	mux.HandleFunc("/share/inbox/reject", d.handleShareInboxReject)

	// Encuestas en vivo
	mux.HandleFunc("/share/polls", d.handleSharePollsList)
	mux.HandleFunc("/share/polls/create", d.handleSharePollsCreate)
	mux.HandleFunc("/share/polls/close", d.handleSharePollsClose)

	// Relay CRDT opaco Yjs (rutas canónicas + alias bajo /share/ para proxy UI)
	mux.HandleFunc("/yjs/update", d.handleDaemonYjsUpdate)
	mux.HandleFunc("/yjs/updates", d.handleDaemonYjsUpdates)
	mux.HandleFunc("/yjs/docs", d.handleDaemonYjsDocs)
	mux.HandleFunc("/share/yjs/update", d.handleDaemonYjsUpdate)
	mux.HandleFunc("/share/yjs/updates", d.handleDaemonYjsUpdates)
	mux.HandleFunc("/share/yjs/docs", d.handleDaemonYjsDocs)

}

// ---- Estado en vivo y long-poll ----

func (d *Daemon) handleShareLiveState(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "método no permitido", http.StatusMethodNotAllowed)
		return
	}
	room, ok := d.shares.Get(r.URL.Query().Get("roomId"))
	if !ok {
		writeJSON(w, http.StatusNotFound, map[string]any{"error": "sala no encontrada"})
		return
	}
	inbox, _ := room.ListInbox()
	writeJSON(w, http.StatusOK, map[string]any{
		"summary": room.Summary(),
		"live":    room.LiveState(),
		"inbox":   inbox,
	})
}

func (d *Daemon) handleShareLivePoll(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "método no permitido", http.StatusMethodNotAllowed)
		return
	}
	room, ok := d.shares.Get(r.URL.Query().Get("roomId"))
	if !ok {
		writeJSON(w, http.StatusNotFound, map[string]any{"error": "sala no encontrada"})
		return
	}
	since, _ := strconv.ParseUint(r.URL.Query().Get("since"), 10, 64)
	timeout := 20 * time.Second
	if tms, err := strconv.Atoi(r.URL.Query().Get("timeoutMs")); err == nil && tms > 0 {
		if tms < 50 {
			tms = 50
		}
		if tms > 30000 {
			tms = 30000
		}
		timeout = time.Duration(tms) * time.Millisecond
	}
	snap, alive := room.WaitLiveChange(r.Context().Done(), since, timeout)
	if !alive {
		writeJSON(w, http.StatusGone, map[string]any{"error": "la sala fue cerrada"})
		return
	}
	writeJSON(w, http.StatusOK, snap)
}

// ---- PEC-803: Láser y resaltados ----

func (d *Daemon) handleShareLaser(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "método no permitido", http.StatusMethodNotAllowed)
		return
	}
	var req struct {
		RoomID string `json:"roomId"`
		share.LaserUpdate
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 256*1024)).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "JSON inválido"})
		return
	}
	room, ok := d.shares.Get(req.RoomID)
	if !ok {
		writeJSON(w, http.StatusNotFound, map[string]any{"error": "sala no encontrada"})
		return
	}
	st, err := room.UpdateLaser(req.LaserUpdate)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"laser": st})
}

// ---- PEC-804: Teléfono como control remoto vía QR ----

func (d *Daemon) effectiveRoomBaseURL(roomID string, room *share.Room, explicit string) string {
	if b := strings.TrimSpace(explicit); b != "" {
		return b
	}
	tun, ok := d.shareMgr.get(roomID)
	if ok && tun != nil {
		tun.mu.Lock()
		pub := strings.TrimSpace(tun.publicURL)
		tun.mu.Unlock()
		if pub != "" {
			return pub
		}
	}
	return room.GuestBaseURL()
}

func (d *Daemon) handleShareRemoteToken(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "método no permitido", http.StatusMethodNotAllowed)
		return
	}
	var req struct {
		RoomID  string `json:"roomId"`
		BaseURL string `json:"baseUrl"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 8192)).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "JSON inválido"})
		return
	}
	room, ok := d.shares.Get(req.RoomID)
	if !ok {
		writeJSON(w, http.StatusNotFound, map[string]any{"error": "sala no encontrada"})
		return
	}
	base := d.effectiveRoomBaseURL(req.RoomID, room, req.BaseURL)
	link, err := room.IssueRemoteToken(base)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, link)
}

func (d *Daemon) handleShareRemoteQR(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "método no permitido", http.StatusMethodNotAllowed)
		return
	}
	roomID := strings.TrimSpace(r.URL.Query().Get("roomId"))
	room, ok := d.shares.Get(roomID)
	if !ok {
		writeJSON(w, http.StatusNotFound, map[string]any{"error": "sala no encontrada"})
		return
	}
	base := d.effectiveRoomBaseURL(roomID, room, r.URL.Query().Get("baseUrl"))
	link, err := room.IssueRemoteToken(base)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": err.Error()})
		return
	}
	format := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("format")))
	if format == "png" {
		qr, qerr := share.EncodeQR(link.URL)
		if qerr != nil {
			writeJSON(w, http.StatusBadRequest, map[string]any{"error": qerr.Error()})
			return
		}
		pngBytes, perr := qr.PNG(8)
		if perr != nil {
			http.Error(w, "error generando PNG", http.StatusInternalServerError)
			return
		}
		w.Header().Set("Content-Type", "image/png")
		w.Header().Set("Content-Disposition", `attachment; filename="remote-qr.png"`)
		w.Header().Set("Cache-Control", "no-store")
		_, _ = w.Write(pngBytes)
		return
	}
	w.Header().Set("Content-Type", "image/svg+xml; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	_, _ = w.Write([]byte(link.QRSvg))
}

func (d *Daemon) handleShareRemoteRevoke(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "método no permitido", http.StatusMethodNotAllowed)
		return
	}
	var req struct {
		RoomID string `json:"roomId"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 8192)).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "JSON inválido"})
		return
	}
	room, ok := d.shares.Get(req.RoomID)
	if !ok {
		writeJSON(w, http.StatusNotFound, map[string]any{"error": "sala no encontrada"})
		return
	}
	room.RevokeRemoteTokens()
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

// ---- PEC-806: Sala de cine sincronizada ----

func (d *Daemon) handleShareWatchParty(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		room, ok := d.shares.Get(r.URL.Query().Get("roomId"))
		if !ok {
			writeJSON(w, http.StatusNotFound, map[string]any{"error": "sala no encontrada"})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"watchParty":  room.WatchParty(),
			"serverNowMs": time.Now().UTC().UnixMilli(),
		})
	case http.MethodPost:
		var req struct {
			RoomID string `json:"roomId"`
			share.WatchPartyUpdate
		}
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 16384)).Decode(&req); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]any{"error": "JSON inválido"})
			return
		}
		room, ok := d.shares.Get(req.RoomID)
		if !ok {
			writeJSON(w, http.StatusNotFound, map[string]any{"error": "sala no encontrada"})
			return
		}
		wp, err := room.UpdateWatchParty(req.WatchPartyUpdate)
		if err != nil {
			writeExplorerStatus(w, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"watchParty":  wp,
			"serverNowMs": time.Now().UTC().UnixMilli(),
		})
	default:
		http.Error(w, "método no permitido", http.StatusMethodNotAllowed)
	}
}

// ---- PEC-805: Buzón de entrega aislado ----

func (d *Daemon) handleShareInboxList(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "método no permitido", http.StatusMethodNotAllowed)
		return
	}
	room, ok := d.shares.Get(r.URL.Query().Get("roomId"))
	if !ok {
		writeJSON(w, http.StatusNotFound, map[string]any{"error": "sala no encontrada"})
		return
	}
	items, err := room.ListInbox()
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]any{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items, "inboxDir": room.InboxDir()})
}

func (d *Daemon) handleShareInboxApprove(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "método no permitido", http.StatusMethodNotAllowed)
		return
	}
	var req struct {
		RoomID      string `json:"roomId"`
		ItemID      string `json:"itemId"`
		DestRelPath string `json:"destRelPath"`
		Overwrite   bool   `json:"overwrite"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 16384)).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "JSON inválido"})
		return
	}
	room, ok := d.shares.Get(req.RoomID)
	if !ok {
		writeJSON(w, http.StatusNotFound, map[string]any{"error": "sala no encontrada"})
		return
	}
	res, ci, err := room.ApproveInboxItem(req.ItemID, req.DestRelPath, req.Overwrite)
	if errors.Is(err, explorer.ErrConflict) {
		writeJSON(w, http.StatusConflict, map[string]any{"error": err.Error(), "code": "conflict", "conflict": ci})
		return
	}
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (d *Daemon) handleShareInboxReject(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "método no permitido", http.StatusMethodNotAllowed)
		return
	}
	var req struct {
		RoomID string `json:"roomId"`
		ItemID string `json:"itemId"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 8192)).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "JSON inválido"})
		return
	}
	room, ok := d.shares.Get(req.RoomID)
	if !ok {
		writeJSON(w, http.StatusNotFound, map[string]any{"error": "sala no encontrada"})
		return
	}
	if err := room.RejectInboxItem(req.ItemID); err != nil {
		writeExplorerStatus(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

// ---- Encuestas en vivo ----

func (d *Daemon) handleSharePollsList(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "método no permitido", http.StatusMethodNotAllowed)
		return
	}
	room, ok := d.shares.Get(r.URL.Query().Get("roomId"))
	if !ok {
		writeJSON(w, http.StatusNotFound, map[string]any{"error": "sala no encontrada"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"polls": room.ListPolls("")})
}

func (d *Daemon) handleSharePollsCreate(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "método no permitido", http.StatusMethodNotAllowed)
		return
	}
	var req struct {
		RoomID   string   `json:"roomId"`
		Question string   `json:"question"`
		Options  []string `json:"options"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 16384)).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "JSON inválido"})
		return
	}
	room, ok := d.shares.Get(req.RoomID)
	if !ok {
		writeJSON(w, http.StatusNotFound, map[string]any{"error": "sala no encontrada"})
		return
	}
	poll, err := room.CreatePoll(req.Question, req.Options)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"poll": poll})
}

func (d *Daemon) handleSharePollsClose(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "método no permitido", http.StatusMethodNotAllowed)
		return
	}
	var req struct {
		RoomID string `json:"roomId"`
		PollID string `json:"pollId"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 8192)).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "JSON inválido"})
		return
	}
	room, ok := d.shares.Get(req.RoomID)
	if !ok {
		writeJSON(w, http.StatusNotFound, map[string]any{"error": "sala no encontrada"})
		return
	}
	poll, err := room.ClosePoll(req.PollID)
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"poll": poll})
}

// ---- Yjs CRDT Opaque Binary Relay (dueño / colaborativo local o sala) ----

func (d *Daemon) resolveYjsRelay(roomID string) (*share.YjsRelay, error) {
	rid := strings.TrimSpace(roomID)
	if rid != "" {
		room, ok := d.shares.Get(rid)
		if !ok {
			return nil, explorer.ErrNotFound
		}
		return room.Yjs(), nil
	}
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.yjs == nil {
		relay, err := share.NewYjsRelay(share.YjsRelayOptions{
			LogDir: filepath.Join(d.stateDir, "yjs-local"),
		})
		if err != nil {
			return nil, err
		}
		d.yjs = relay
	}
	return d.yjs, nil
}

func (d *Daemon) handleDaemonYjsUpdate(w http.ResponseWriter, r *http.Request) {
	relay, err := d.resolveYjsRelay(r.URL.Query().Get("roomId"))
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	relay.HandleUpdate(w, r, "dueño")
}

func (d *Daemon) handleDaemonYjsUpdates(w http.ResponseWriter, r *http.Request) {
	relay, err := d.resolveYjsRelay(r.URL.Query().Get("roomId"))
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	relay.HandleUpdates(w, r)
}

func (d *Daemon) handleDaemonYjsDocs(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "método no permitido", http.StatusMethodNotAllowed)
		return
	}
	relay, err := d.resolveYjsRelay(r.URL.Query().Get("roomId"))
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"docs": relay.ListDocs()})
}
