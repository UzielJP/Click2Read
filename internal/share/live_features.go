package share

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"time"

	"click2read/internal/explorer"
)

const (
	remoteCookieName      = "__fg_remote_sess"
	defaultLaserTTLMs     = 8000
	maxLaserStrokes       = 64
	maxLaserStrokePoints  = 512
	maxActiveRemoteTokens = 4
	maxPollsPerRoom       = 50
	maxPollOptions        = 10
	maxInboxPendingItems  = 100
)

var (
	// ErrAlreadyVoted indica que el invitado ya emitió su voto en la encuesta.
	ErrAlreadyVoted = errors.New("ya votaste en esta encuesta")
	// ErrPollClosed indica que la encuesta fue cerrada por el dueño.
	ErrPollClosed = errors.New("la encuesta está cerrada")
	// ErrInvalidInboxItem indica que el identificador de buzón es inválido.
	ErrInvalidInboxItem = errors.New("identificador de archivo en buzón inválido")

	hexColorRe  = regexp.MustCompile(`^#[0-9a-fA-F]{3,8}$`)
	inboxItemRe = regexp.MustCompile(`^inb-[0-9a-f]{12}$`)
	winReserved = map[string]bool{
		"con": true, "prn": true, "aux": true, "nul": true,
		"com1": true, "com2": true, "com3": true, "com4": true, "com5": true,
		"com6": true, "com7": true, "com8": true, "com9": true,
		"lpt1": true, "lpt2": true, "lpt3": true, "lpt4": true, "lpt5": true,
		"lpt6": true, "lpt7": true, "lpt8": true, "lpt9": true,
	}
)

// ---- PEC-803: Puntero láser y resaltados efímeros ----

// LaserPoint representa un punto porcentual (0..100) dentro del visor.
type LaserPoint struct {
	X float64 `json:"x"`
	Y float64 `json:"y"`
}

// LaserStroke representa un trazo de resaltado temporal que se desvanece solo.
type LaserStroke struct {
	ID        string       `json:"id,omitempty"`
	Color     string       `json:"color,omitempty"`
	Width     float64      `json:"width,omitempty"`
	Points    []LaserPoint `json:"points"`
	ExpiresAt string       `json:"expiresAt,omitempty"`
	expiresAt time.Time
}

// LaserState describe el puntero láser y trazos efímeros sin tocar ningún archivo.
type LaserState struct {
	X         float64       `json:"x"`
	Y         float64       `json:"y"`
	Active    bool          `json:"active"`
	Color     string        `json:"color,omitempty"`
	Label     string        `json:"label,omitempty"`
	Strokes   []LaserStroke `json:"strokes,omitempty"`
	TTLMs     int           `json:"ttlMs,omitempty"`
	UpdatedAt string        `json:"updatedAt,omitempty"`
}

// LaserUpdate es el pedido del dueño para actualizar láser y/o resaltados.
type LaserUpdate struct {
	X            float64       `json:"x"`
	Y            float64       `json:"y"`
	Active       bool          `json:"active"`
	Color        string        `json:"color,omitempty"`
	Label        string        `json:"label,omitempty"`
	Strokes      []LaserStroke `json:"strokes,omitempty"`
	AppendStroke bool          `json:"appendStroke,omitempty"`
	ClearStrokes bool          `json:"clearStrokes,omitempty"`
	TTLMs        int           `json:"ttlMs,omitempty"`
}

// ---- PEC-804: Teléfono como control remoto vía QR ----

// RemoteLink contiene la URL única y QR para controlar la presentación desde el teléfono.
type RemoteLink struct {
	RoomID    string `json:"roomId"`
	URL       string `json:"url"`
	QRSvg     string `json:"qrSvg"`
	ExpiresAt string `json:"expiresAt"`
}

// RemoteCommand registra la última acción enviada desde el teléfono remoto.
type RemoteCommand struct {
	Seq       uint64  `json:"seq"`
	Action    string  `json:"action"` // prev | next | page | laser_toggle | laser_move | clear_laser | play_toggle
	Page      int     `json:"page,omitempty"`
	X         float64 `json:"x,omitempty"`
	Y         float64 `json:"y,omitempty"`
	Active    *bool   `json:"active,omitempty"`
	UpdatedAt string  `json:"updatedAt"`
}

// ---- PEC-806: Sala de cine sincronizada (Watch Party) ----

// WatchPartyState sincroniza la reproducción multimedia entre todos los participantes.
type WatchPartyState struct {
	Active      bool    `json:"active"`
	RelPath     string  `json:"relPath"`
	Playing     bool    `json:"playing"`
	CurrentTime float64 `json:"currentTime"`
	Rate        float64 `json:"rate"`
	UpdatedAt   string  `json:"updatedAt"`
	UpdatedAtMs int64   `json:"updatedAtMs"`
	LiveTime    float64 `json:"liveTime"`
}

// WatchPartyUpdate es el pedido del dueño para actualizar la sala de cine.
type WatchPartyUpdate struct {
	Active      bool    `json:"active"`
	RelPath     string  `json:"relPath"`
	Playing     bool    `json:"playing"`
	CurrentTime float64 `json:"currentTime"`
	Rate        float64 `json:"rate"`
}

// ---- PEC-805: Buzón de entrega aislado (Inbox) ----

// InboxItem describe un archivo pendiente subido por un invitado al buzón aislado.
type InboxItem struct {
	ID          string `json:"id"`
	FileName    string `json:"fileName"`
	RelTarget   string `json:"relTarget"`
	Size        int64  `json:"size"`
	SHA256      string `json:"sha256"`
	Author      string `json:"author"`
	GuestID     string `json:"guestId"`
	Note        string `json:"note,omitempty"`
	SubmittedAt string `json:"submittedAt"`
	Status      string `json:"status"`
}

// InboxApproveResult detalla el resultado de aprobar un elemento del buzón.
type InboxApproveResult struct {
	Item      InboxItem      `json:"item"`
	DestRel   string         `json:"destRelPath"`
	Entry     explorer.Entry `json:"entry"`
	Overwrote bool           `json:"overwrote,omitempty"`
	BackupID  string         `json:"backupVersionId,omitempty"`
}

type inboxUploadSession struct {
	id         string
	guestID    string
	author     string
	relTarget  string
	fileName   string
	note       string
	expectedSz int64
	written    int64
	tempPath   string
	file       *os.File
	hasher     io.Writer
	sumFn      func() []byte
}

// ---- Encuestas en vivo (Live Polls) ----

// PollOption es una opción votable de una encuesta en vivo.
type PollOption struct {
	Index int    `json:"index"`
	Label string `json:"label"`
	Votes int    `json:"votes"`
}

// LivePoll es la vista serializable de una encuesta en vivo.
type LivePoll struct {
	ID         string       `json:"id"`
	Question   string       `json:"question"`
	Options    []PollOption `json:"options"`
	Closed     bool         `json:"closed"`
	TotalVotes int          `json:"totalVotes"`
	CreatedAt  string       `json:"createdAt"`
	MyVote     *int         `json:"myVote,omitempty"`
}

type pollRecord struct {
	id        string
	question  string
	options   []PollOption
	closed    bool
	total     int
	createdAt string
	voters    map[string]int // guestID -> optionIndex
}

// LiveSnapshot agrupa el estado en vivo de una sala para dueño e invitados.
type LiveSnapshot struct {
	Seq           uint64          `json:"seq"`
	ServerNowMs   int64           `json:"serverNowMs"`
	Presenter     PresenterState  `json:"presenter"`
	Laser         LaserState      `json:"laser"`
	WatchParty    WatchPartyState `json:"watchParty"`
	Polls         []LivePoll      `json:"polls"`
	RemoteCommand *RemoteCommand  `json:"remoteCommand,omitempty"`
	InboxCount    int             `json:"inboxCount"`
	HasRemote     bool            `json:"hasRemote"`
}

func (r *Room) initLiveState(inboxBaseDir, yjsLogDir string) error {
	r.remoteCookies = make(map[string]bool)
	r.inboxUploads = make(map[string]*inboxUploadSession)
	r.polls = make(map[string]*pollRecord)
	r.pollOrder = nil

	if inboxBaseDir != "" {
		absInboxBase, err := filepath.Abs(inboxBaseDir)
		if err != nil {
			return fmt.Errorf("share: inbox dir inválido: %w", err)
		}
		// Garantizar que el buzón NUNCA viva dentro de la carpeta compartida,
		// resolviendo symlinks (/var -> /private/var) y rutas cortas 8.3 (RUNNER~1 -> runneradmin).
		resolvedInboxBase := resolvePathThroughSymlinks(absInboxBase)
		resolvedRoot := resolvePathThroughSymlinks(r.store.Root())
		if isPathWithinOrEqual(resolvedRoot, resolvedInboxBase) || isPathWithinOrEqual(r.store.Root(), absInboxBase) {
			return errors.New("share: el directorio de buzón no puede estar dentro de la carpeta compartida")
		}
		r.inboxDir = filepath.Join(absInboxBase, r.id)
	} else if r.store.MetaDir() != "" {
		r.inboxDir = filepath.Join(r.store.MetaDir(), "share-inbox", r.id)
	} else {
		tmp, err := os.MkdirTemp("", "click2read-share-inbox-*")
		if err != nil {
			return err
		}
		r.inboxDir = tmp
		r.inboxOwnedTmp = true
	}

	var docLogDir string
	if yjsLogDir != "" {
		docLogDir = filepath.Join(yjsLogDir, r.id)
	}
	relay, err := NewYjsRelay(YjsRelayOptions{
		LogDir:      docLogDir,
		PollTimeout: r.pollTimeout,
	})
	if err != nil {
		return err
	}
	r.yjs = relay
	return nil
}

func resolvePathThroughSymlinks(p string) string {
	abs, err := filepath.Abs(p)
	if err != nil {
		return filepath.Clean(p)
	}
	if resolved, err := filepath.EvalSymlinks(abs); err == nil {
		return filepath.Clean(resolved)
	}
	cur := abs
	var tail []string
	for {
		parent := filepath.Dir(cur)
		if parent == cur {
			return filepath.Clean(abs)
		}
		tail = append(tail, filepath.Base(cur))
		if resolved, err := filepath.EvalSymlinks(parent); err == nil {
			parts := make([]string, 0, len(tail)+1)
			parts = append(parts, resolved)
			for i := len(tail) - 1; i >= 0; i-- {
				parts = append(parts, tail[i])
			}
			return filepath.Clean(filepath.Join(parts...))
		}
		cur = parent
	}
}

func isPathWithinOrEqual(root, target string) bool {
	normRoot := filepath.Clean(root)
	normTarget := filepath.Clean(target)
	if runtime.GOOS == "windows" || runtime.GOOS == "darwin" {
		normRoot = strings.ToLower(normRoot)
		normTarget = strings.ToLower(normTarget)
	}
	rel, err := filepath.Rel(normRoot, normTarget)
	if err != nil {
		return false
	}
	return rel == "." || (rel != ".." && !strings.HasPrefix(rel, ".."+string(os.PathSeparator)))
}

func (r *Room) closeLiveStateLocked() {
	r.remoteTokenHashes = nil
	r.remoteCookies = make(map[string]bool)
	for id, u := range r.inboxUploads {
		if u.file != nil {
			_ = u.file.Close()
		}
		_ = os.Remove(u.tempPath)
		delete(r.inboxUploads, id)
	}
	if r.yjs != nil {
		r.yjs.Close()
	}
}

// Yjs devuelve el relay CRDT opaco de la sala.
func (r *Room) Yjs() *YjsRelay {
	return r.yjs
}

// InboxDir devuelve la ruta aislada del buzón de la sala.
func (r *Room) InboxDir() string {
	return r.inboxDir
}

// ---- PEC-803: Métodos de láser y resaltados ----

// UpdateLaser actualiza la posición del puntero láser y trazos efímeros sin tocar archivos.
func (r *Room) LiveState() LiveSnapshot {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.liveSnapshotLocked("")
}

// WaitLiveChange espera hasta que la secuencia de la sala supere since o venza el timeout.
func (r *Room) WaitLiveChange(ctx <-chan struct{}, since uint64, timeout time.Duration) (LiveSnapshot, bool) {
	if timeout <= 0 || timeout > 30*time.Second {
		timeout = r.pollTimeout
	}
	r.mu.Lock()
	if r.presenter.Seq > since || r.closed {
		snap := r.liveSnapshotLocked("")
		closed := r.closed
		r.mu.Unlock()
		return snap, !closed
	}
	ch := r.notifyCh
	r.mu.Unlock()

	timer := time.NewTimer(timeout)
	defer timer.Stop()
	select {
	case <-ch:
	case <-timer.C:
	case <-ctx:
		return LiveSnapshot{}, false
	}

	r.mu.Lock()
	defer r.mu.Unlock()
	return r.liveSnapshotLocked(""), !r.closed
}

func (r *Room) liveSnapshotLocked(guestID string) LiveSnapshot {
	now := time.Now().UTC()
	var rcCopy *RemoteCommand
	if r.lastRemoteCmd != nil {
		c := *r.lastRemoteCmd
		rcCopy = &c
	}
	return LiveSnapshot{
		Seq:           r.presenter.Seq,
		ServerNowMs:   now.UnixMilli(),
		Presenter:     r.presenter,
		Laser:         r.laserSnapshotLocked(now),
		WatchParty:    computeWatchPartyLive(r.watchParty, now),
		Polls:         r.pollsSnapshotLocked(guestID),
		RemoteCommand: rcCopy,
		InboxCount:    r.inboxCountLocked(),
		HasRemote:     len(r.remoteTokenHashes) > 0,
	}
}

// ---- Handlers HTTP en el servidor de invitados ----

func (r *Room) registerLiveGuestRoutes(mux *http.ServeMux) {
	// Control remoto desde teléfono (PEC-804)
	mux.HandleFunc("/remote", r.handleRemotePage)
	mux.HandleFunc("/__share/remote/auth", r.handleRemoteAuth)
	mux.HandleFunc("/__share/remote/state", r.handleRemoteState)
	mux.HandleFunc("/__share/remote/command", r.handleRemoteCommand)

	// Buzón de entrega aislado (PEC-805) — disponible para cualquier invitado autenticado
	mux.HandleFunc("/__share/api/inbox/init", r.requireGuestPost(r.handleInboxInit))
	mux.HandleFunc("/__share/api/inbox/chunk", r.requireGuestPost(r.handleInboxChunk))
	mux.HandleFunc("/__share/api/inbox/finish", r.requireGuestPost(r.handleInboxFinish))

	// Encuestas en vivo
	mux.HandleFunc("/__share/api/polls", r.requireGuest(r.handleGuestPolls))
	mux.HandleFunc("/__share/api/polls/vote", r.requireGuestPost(r.handleGuestPollVote))

	// Yjs CRDT Opaque Binary Relay (POST solo editores; GET invitados)
	mux.HandleFunc("/yjs/update", r.requireEditor(r.handleYjsUpdate))
	mux.HandleFunc("/yjs/updates", r.requireGuest(r.handleYjsUpdates))
	mux.HandleFunc("/__share/api/yjs/update", r.requireEditor(r.handleYjsUpdate))
	mux.HandleFunc("/__share/api/yjs/updates", r.requireGuest(r.handleYjsUpdates))
}

func (r *Room) requireGuestPost(next guestHandlerFunc) http.HandlerFunc {
	return r.requireGuest(func(w http.ResponseWriter, req *http.Request, gs *guestSession) {
		if req.Method != http.MethodPost && req.Method != http.MethodPut {
			http.Error(w, "método no permitido", http.StatusMethodNotAllowed)
			return
		}
		if !r.checkSameOrigin(req) {
			http.Error(w, "origen o Host inválido", http.StatusForbidden)
			return
		}
		next(w, req, gs)
	})
}

func (r *Room) handleRemotePage(w http.ResponseWriter, req *http.Request) {
	if req.Method != http.MethodGet && req.Method != http.MethodHead {
		http.Error(w, "método no permitido", http.StatusMethodNotAllowed)
		return
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Security-Policy", "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'")
	_, _ = w.Write([]byte(remotePageHTML))
}

func (r *Room) handleRemoteAuth(w http.ResponseWriter, req *http.Request) {
	if req.Method != http.MethodPost {
		http.Error(w, "método no permitido", http.StatusMethodNotAllowed)
		return
	}
	if !r.checkSameOrigin(req) {
		http.Error(w, "origen inválido", http.StatusForbidden)
		return
	}
	ip := "remote:" + shareClientIP(req)
	if r.isJoinRateLimited(ip) {
		http.Error(w, "demasiados intentos fallidos", http.StatusTooManyRequests)
		return
	}
	req.Body = http.MaxBytesReader(w, req.Body, 4096)
	var body struct {
		Token string `json:"token"`
	}
	if err := json.NewDecoder(req.Body).Decode(&body); err != nil {
		http.Error(w, "solicitud inválida", http.StatusBadRequest)
		return
	}
	if !r.matchRemoteToken(strings.TrimSpace(body.Token)) {
		r.recordJoinFail(ip)
		http.Error(w, "token remoto inválido o revocado", http.StatusUnauthorized)
		return
	}
	r.clearJoinFails(ip)

	cookieTok, cookieHash, err := newToken32()
	if err != nil {
		http.Error(w, "error interno", http.StatusInternalServerError)
		return
	}
	key := hex.EncodeToString(cookieHash[:])
	r.mu.Lock()
	if len(r.remoteCookies) >= 32 {
		for k := range r.remoteCookies {
			delete(r.remoteCookies, k)
			break
		}
	}
	r.remoteCookies[key] = true
	snap := r.liveSnapshotLocked("")
	r.mu.Unlock()

	secure := req.TLS != nil || strings.EqualFold(req.Header.Get("X-Forwarded-Proto"), "https")
	http.SetCookie(w, &http.Cookie{
		Name:     remoteCookieName,
		Value:    cookieTok,
		Path:     "/",
		HttpOnly: true,
		Secure:   secure,
		SameSite: http.SameSiteLaxMode,
		Expires:  r.expiresAt,
	})
	writeShareJSON(w, http.StatusOK, map[string]any{
		"ok":       true,
		"roomId":   r.id,
		"rootName": filepath.Base(r.store.Root()),
		"state":    snap,
	})
}

func (r *Room) handleRemoteState(w http.ResponseWriter, req *http.Request) {
	if req.Method != http.MethodGet {
		http.Error(w, "método no permitido", http.StatusMethodNotAllowed)
		return
	}
	if !r.isRemoteAuthorized(req) {
		http.Error(w, "control remoto no autorizado", http.StatusUnauthorized)
		return
	}
	writeShareJSON(w, http.StatusOK, map[string]any{
		"roomId":   r.id,
		"rootName": filepath.Base(r.store.Root()),
		"state":    r.LiveState(),
	})
}

func (r *Room) handleRemoteCommand(w http.ResponseWriter, req *http.Request) {
	if req.Method != http.MethodPost {
		http.Error(w, "método no permitido", http.StatusMethodNotAllowed)
		return
	}
	if !r.checkSameOrigin(req) {
		http.Error(w, "origen inválido", http.StatusForbidden)
		return
	}
	if !r.isRemoteAuthorized(req) {
		http.Error(w, "control remoto no autorizado", http.StatusUnauthorized)
		return
	}
	req.Body = http.MaxBytesReader(w, req.Body, 4096)
	var body struct {
		Action string  `json:"action"`
		Page   int     `json:"page"`
		X      float64 `json:"x"`
		Y      float64 `json:"y"`
		Active *bool   `json:"active"`
	}
	if err := json.NewDecoder(req.Body).Decode(&body); err != nil {
		http.Error(w, "solicitud inválida", http.StatusBadRequest)
		return
	}
	cmd, err := r.ApplyRemoteCommand(body.Action, body.Page, body.X, body.Y, body.Active)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	writeShareJSON(w, http.StatusOK, map[string]any{
		"ok":      true,
		"command": cmd,
		"state":   r.LiveState(),
	})
}

func (r *Room) handleInboxInit(w http.ResponseWriter, req *http.Request, gs *guestSession) {
	if req.Method != http.MethodPost {
		http.Error(w, "método no permitido", http.StatusMethodNotAllowed)
		return
	}
	req.Body = http.MaxBytesReader(w, req.Body, 8192)
	var body struct {
		FileName  string `json:"fileName"`
		RelTarget string `json:"relTarget"`
		Size      int64  `json:"size"`
		Note      string `json:"note"`
	}
	if err := json.NewDecoder(req.Body).Decode(&body); err != nil {
		http.Error(w, "solicitud inválida", http.StatusBadRequest)
		return
	}
	rawTarget := strings.TrimSpace(body.RelTarget)
	if rawTarget == "" {
		rawTarget = strings.TrimSpace(body.FileName)
	}
	cleanTarget, err := sanitizeInboxRelTarget(rawTarget)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	if body.Size < 0 || body.Size > r.maxUploadBytes {
		http.Error(w, fmt.Sprintf("el archivo supera el tope de %d MiB", r.maxUploadBytes>>20), http.StatusRequestEntityTooLarge)
		return
	}
	note := strings.TrimSpace(body.Note)
	if len([]rune(note)) > 200 {
		note = string([]rune(note)[:200])
	}

	r.mu.Lock()
	if r.inboxCountLocked()+len(r.inboxUploads) >= maxInboxPendingItems {
		r.mu.Unlock()
		http.Error(w, "el buzón alcanzó el límite de entregas pendientes", http.StatusTooManyRequests)
		return
	}
	guestInb := 0
	for _, u := range r.inboxUploads {
		if u.guestID == gs.id {
			guestInb++
		}
	}
	if guestInb >= 10 {
		r.mu.Unlock()
		http.Error(w, "demasiadas subidas simultáneas al buzón para este invitado", http.StatusTooManyRequests)
		return
	}
	if r.uploadedBytes+r.inboxPendingBytes+body.Size > r.maxRoomQuota {
		r.mu.Unlock()
		http.Error(w, "cupo total del buzón/sala alcanzado", http.StatusRequestEntityTooLarge)
		return
	}
	r.mu.Unlock()

	if err := r.ensureInboxDir(); err != nil {
		http.Error(w, "no se pudo preparar el buzón", http.StatusInternalServerError)
		return
	}
	tmp, err := os.CreateTemp(r.inboxDir, "inb-tmp-*")
	if err != nil {
		http.Error(w, "no se pudo crear archivo temporal de buzón", http.StatusInternalServerError)
		return
	}
	_ = tmp.Chmod(0o600)
	h := sha256.New()
	id := newShortID("inbup")
	r.mu.Lock()
	r.inboxUploads[id] = &inboxUploadSession{
		id:         id,
		guestID:    gs.id,
		author:     gs.nickname,
		relTarget:  cleanTarget,
		fileName:   path.Base(cleanTarget),
		note:       note,
		expectedSz: body.Size,
		tempPath:   tmp.Name(),
		file:       tmp,
		hasher:     h,
		sumFn:      func() []byte { return h.Sum(nil) },
	}
	r.mu.Unlock()
	writeShareJSON(w, http.StatusOK, map[string]any{
		"uploadId":      id,
		"chunkMaxBytes": maxChunkSizeBytes,
		"relTarget":     cleanTarget,
	})
}

func (r *Room) handleInboxChunk(w http.ResponseWriter, req *http.Request, gs *guestSession) {
	if req.Method != http.MethodPut && req.Method != http.MethodPost {
		http.Error(w, "método no permitido", http.StatusMethodNotAllowed)
		return
	}
	id := req.URL.Query().Get("id")
	r.mu.Lock()
	up, ok := r.inboxUploads[id]
	if ok && up.guestID != gs.id {
		r.mu.Unlock()
		http.Error(w, "entrega pertenece a otro invitado", http.StatusForbidden)
		return
	}
	r.mu.Unlock()
	if !ok {
		http.Error(w, "entrega en buzón inexistente", http.StatusNotFound)
		return
	}
	req.Body = http.MaxBytesReader(w, req.Body, maxChunkSizeBytes)
	chunk, err := io.ReadAll(req.Body)
	if err != nil {
		http.Error(w, "bloque demasiado grande o inválido", http.StatusRequestEntityTooLarge)
		return
	}

	r.mu.Lock()
	defer r.mu.Unlock()
	up, ok = r.inboxUploads[id]
	if !ok {
		http.Error(w, "entrega finalizada o cancelada", http.StatusNotFound)
		return
	}
	nextWritten := up.written + int64(len(chunk))
	if nextWritten > r.maxUploadBytes || (up.expectedSz > 0 && nextWritten > up.expectedSz) || r.uploadedBytes+r.inboxPendingBytes+int64(len(chunk)) > r.maxRoomQuota {
		http.Error(w, "supera el límite de tamaño o cupo del buzón", http.StatusRequestEntityTooLarge)
		return
	}
	n, werr := up.file.Write(chunk)
	if werr != nil {
		http.Error(w, "error escribiendo bloque en buzón", http.StatusInternalServerError)
		return
	}
	_, _ = up.hasher.Write(chunk[:n])
	up.written += int64(n)
	r.inboxPendingBytes += int64(n)
	writeShareJSON(w, http.StatusOK, map[string]any{"received": up.written})
}

func (r *Room) handleInboxFinish(w http.ResponseWriter, req *http.Request, gs *guestSession) {
	if req.Method != http.MethodPost {
		http.Error(w, "método no permitido", http.StatusMethodNotAllowed)
		return
	}
	id := req.URL.Query().Get("id")
	r.mu.Lock()
	up, ok := r.inboxUploads[id]
	if ok && up.guestID != gs.id {
		r.mu.Unlock()
		http.Error(w, "entrega pertenece a otro invitado", http.StatusForbidden)
		return
	}
	if ok {
		delete(r.inboxUploads, id)
	}
	r.mu.Unlock()
	if !ok {
		http.Error(w, "entrega en buzón inexistente", http.StatusNotFound)
		return
	}
	_ = up.file.Sync()
	_ = up.file.Close()

	if up.expectedSz > 0 && up.written != up.expectedSz {
		_ = os.Remove(up.tempPath)
		r.mu.Lock()
		r.inboxPendingBytes -= up.written
		if r.inboxPendingBytes < 0 {
			r.inboxPendingBytes = 0
		}
		r.mu.Unlock()
		http.Error(w, "tamaño subido no coincide con lo anunciado", http.StatusBadRequest)
		return
	}

	itemID := newInboxID()
	blobPath := filepath.Join(r.inboxDir, itemID+".blob")
	metaPath := filepath.Join(r.inboxDir, itemID+".json")
	if err := os.Rename(up.tempPath, blobPath); err != nil {
		_ = os.Remove(up.tempPath)
		http.Error(w, "no se pudo guardar archivo en buzón", http.StatusInternalServerError)
		return
	}
	_ = os.Chmod(blobPath, 0o600)

	item := InboxItem{
		ID:          itemID,
		FileName:    up.fileName,
		RelTarget:   up.relTarget,
		Size:        up.written,
		SHA256:      hex.EncodeToString(up.sumFn()),
		Author:      up.author,
		GuestID:     up.guestID,
		Note:        up.note,
		SubmittedAt: time.Now().UTC().Format(time.RFC3339),
		Status:      "pending",
	}
	rawMeta, _ := json.MarshalIndent(item, "", "  ")
	if err := writeFileAtomic0600(metaPath, rawMeta); err != nil {
		_ = os.Remove(blobPath)
		http.Error(w, "no se pudo registrar metadatos del buzón", http.StatusInternalServerError)
		return
	}

	r.mu.Lock()
	r.presenter.Seq++
	r.presenter.UpdatedAt = time.Now().UTC().Format(time.RFC3339Nano)
	r.broadcastLocked()
	r.mu.Unlock()

	writeShareJSON(w, http.StatusOK, map[string]any{"ok": true, "item": item})
}

func (r *Room) handleGuestPolls(w http.ResponseWriter, req *http.Request, gs *guestSession) {
	if req.Method != http.MethodGet {
		http.Error(w, "método no permitido", http.StatusMethodNotAllowed)
		return
	}
	writeShareJSON(w, http.StatusOK, map[string]any{"polls": r.ListPolls(gs.id)})
}

func (r *Room) handleGuestPollVote(w http.ResponseWriter, req *http.Request, gs *guestSession) {
	if req.Method != http.MethodPost {
		http.Error(w, "método no permitido", http.StatusMethodNotAllowed)
		return
	}
	req.Body = http.MaxBytesReader(w, req.Body, 4096)
	var body struct {
		PollID      string `json:"pollId"`
		OptionIndex int    `json:"optionIndex"`
	}
	if err := json.NewDecoder(req.Body).Decode(&body); err != nil {
		http.Error(w, "solicitud inválida", http.StatusBadRequest)
		return
	}
	poll, err := r.VotePoll(strings.TrimSpace(body.PollID), gs.id, body.OptionIndex)
	if err != nil {
		switch {
		case errors.Is(err, ErrAlreadyVoted):
			writeShareJSON(w, http.StatusConflict, map[string]any{"error": err.Error(), "poll": poll})
		case errors.Is(err, explorer.ErrNotFound):
			http.Error(w, "encuesta no encontrada", http.StatusNotFound)
		default:
			http.Error(w, err.Error(), http.StatusBadRequest)
		}
		return
	}
	writeShareJSON(w, http.StatusOK, map[string]any{"ok": true, "poll": poll})
}

func (r *Room) handleYjsUpdate(w http.ResponseWriter, req *http.Request, gs *guestSession) {
	if doc := req.URL.Query().Get("doc"); doc != "" {
		r.mu.Lock()
		ff := r.forceFollow && gs.role == "view"
		r.mu.Unlock()
		if ff && !r.canAccessPath(gs, doc) {
			http.Error(w, "el dueño está presentando otro archivo", http.StatusForbidden)
			return
		}
	}
	r.yjs.HandleUpdate(w, req, gs.nickname)
}

func (r *Room) handleYjsUpdates(w http.ResponseWriter, req *http.Request, gs *guestSession) {
	if doc := req.URL.Query().Get("doc"); doc != "" {
		r.mu.Lock()
		ff := r.forceFollow && gs.role == "view"
		r.mu.Unlock()
		if ff && !r.canAccessPath(gs, doc) {
			http.Error(w, "el dueño está presentando otro archivo", http.StatusForbidden)
			return
		}
	}
	r.yjs.HandleUpdates(w, req)
}

func newInboxID() string {
	buf := make([]byte, 6)
	_, _ = rand.Read(buf)
	return "inb-" + hex.EncodeToString(buf)
}

func writeFileAtomic0600(target string, data []byte) error {
	tmp, err := os.CreateTemp(filepath.Dir(target), ".click2read-meta-*")
	if err != nil {
		return err
	}
	tmpName := tmp.Name()
	cleanup := true
	defer func() {
		if cleanup {
			_ = os.Remove(tmpName)
		}
	}()
	_ = tmp.Chmod(0o600)
	if _, err := tmp.Write(data); err != nil {
		_ = tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	if err := os.Rename(tmpName, target); err != nil {
		return err
	}
	cleanup = false
	return nil
}
