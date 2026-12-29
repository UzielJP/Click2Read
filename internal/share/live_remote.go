package share

import (
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"click2read/internal/explorer"
)

func (r *Room) IssueRemoteToken(baseURL string) (RemoteLink, error) {
	r.mu.Lock()
	if r.isExpiredOrClosedLocked() {
		r.mu.Unlock()
		return RemoteLink{}, errors.New("la sala está cerrada o vencida")
	}
	r.mu.Unlock()

	tok, hash, err := newToken32()
	if err != nil {
		return RemoteLink{}, err
	}
	base := strings.TrimRight(strings.TrimSpace(baseURL), "/")
	if base == "" {
		base = r.GuestBaseURL()
	}
	remoteURL := base + "/remote#" + tok
	qr, err := EncodeQR(remoteURL)
	if err != nil {
		return RemoteLink{}, err
	}

	r.mu.Lock()
	defer r.mu.Unlock()
	if r.isExpiredOrClosedLocked() {
		return RemoteLink{}, errors.New("la sala está cerrada o vencida")
	}
	r.remoteTokenHashes = append(r.remoteTokenHashes, hash)
	if len(r.remoteTokenHashes) > maxActiveRemoteTokens {
		r.remoteTokenHashes = append([][32]byte(nil), r.remoteTokenHashes[len(r.remoteTokenHashes)-maxActiveRemoteTokens:]...)
	}
	return RemoteLink{
		RoomID:    r.id,
		URL:       remoteURL,
		QRSvg:     qr.SVG(5),
		ExpiresAt: r.expiresAt.Format(time.RFC3339),
	}, nil
}

// RevokeRemoteTokens invalida de inmediato todos los tokens y sesiones remotas de la sala.
func (r *Room) RevokeRemoteTokens() {
	r.mu.Lock()
	r.remoteTokenHashes = nil
	r.remoteCookies = make(map[string]bool)
	r.mu.Unlock()
}

func (r *Room) matchRemoteToken(raw string) bool {
	if len(raw) < 32 {
		return false
	}
	sum := sha256.Sum256([]byte(raw))
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.isExpiredOrClosedLocked() {
		return false
	}
	for _, h := range r.remoteTokenHashes {
		if subtle.ConstantTimeCompare(sum[:], h[:]) == 1 {
			return true
		}
	}
	return false
}

func (r *Room) isRemoteAuthorized(req *http.Request) bool {
	if tok := strings.TrimSpace(req.Header.Get("X-Share-Remote-Token")); tok != "" {
		return r.matchRemoteToken(tok)
	}
	c, err := req.Cookie(remoteCookieName)
	if err != nil || c.Value == "" {
		return false
	}
	sum := sha256.Sum256([]byte(c.Value))
	key := hex.EncodeToString(sum[:])
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.isExpiredOrClosedLocked() {
		return false
	}
	return r.remoteCookies[key]
}

// ApplyRemoteCommand ejecuta una acción del control remoto (prev/next/page/laser/play).
func (r *Room) ApplyRemoteCommand(action string, page int, x, y float64, active *bool) (RemoteCommand, error) {
	act := strings.ToLower(strings.TrimSpace(action))
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.isExpiredOrClosedLocked() {
		return RemoteCommand{}, errors.New("la sala está cerrada o vencida")
	}
	now := time.Now().UTC()
	curPage := parsePageFromPosition(r.presenter.Position)

	switch act {
	case "prev":
		if curPage > 1 {
			curPage--
		} else {
			curPage = 1
		}
		r.presenter.Position = fmt.Sprintf("page=%d", curPage)
		page = curPage
	case "next":
		if curPage < 1 {
			curPage = 1
		}
		curPage++
		r.presenter.Position = fmt.Sprintf("page=%d", curPage)
		page = curPage
	case "page":
		if page < 1 || page > 100000 {
			return RemoteCommand{}, errors.New("número de página inválido (1..100000)")
		}
		r.presenter.Position = fmt.Sprintf("page=%d", page)
	case "laser_toggle":
		nextActive := !r.laser.Active
		if active != nil {
			nextActive = *active
		}
		r.laser.Active = nextActive
		if r.laser.X == 0 && r.laser.Y == 0 {
			r.laser.X = 50
			r.laser.Y = 50
		}
		if r.laser.Color == "" {
			r.laser.Color = "#ef4444"
		}
		r.laser.UpdatedAt = now.Format(time.RFC3339Nano)
		if r.laser.Active {
			r.presenter.Pointer = &PointerMark{X: r.laser.X, Y: r.laser.Y, Label: r.laser.Label}
		} else {
			r.presenter.Pointer = nil
		}
		val := r.laser.Active
		active = &val
	case "laser_move":
		r.laser.X = clampPercent(x)
		r.laser.Y = clampPercent(y)
		r.laser.Active = true
		if r.laser.Color == "" {
			r.laser.Color = "#ef4444"
		}
		r.laser.UpdatedAt = now.Format(time.RFC3339Nano)
		r.presenter.Pointer = &PointerMark{X: r.laser.X, Y: r.laser.Y, Label: r.laser.Label}
		x, y = r.laser.X, r.laser.Y
		val := true
		active = &val
	case "clear_laser":
		r.laser.Active = false
		r.laser.Strokes = nil
		r.laser.UpdatedAt = now.Format(time.RFC3339Nano)
		r.presenter.Pointer = nil
		val := false
		active = &val
	case "play_toggle":
		if r.watchParty.Active {
			snap := computeWatchPartyLive(r.watchParty, now)
			r.watchParty.CurrentTime = snap.LiveTime
			r.watchParty.Playing = !r.watchParty.Playing
			r.watchParty.UpdatedAt = now.Format(time.RFC3339Nano)
			r.watchParty.UpdatedAtMs = now.UnixMilli()
			val := r.watchParty.Playing
			active = &val
		}
	default:
		return RemoteCommand{}, fmt.Errorf("acción remota inválida: %q", action)
	}

	r.presenter.Seq++
	r.presenter.UpdatedAt = now.Format(time.RFC3339Nano)
	cmd := RemoteCommand{
		Seq:       r.presenter.Seq,
		Action:    act,
		Page:      page,
		X:         x,
		Y:         y,
		Active:    active,
		UpdatedAt: now.Format(time.RFC3339Nano),
	}
	r.lastRemoteCmd = &cmd
	r.broadcastLocked()
	return cmd, nil
}

func parsePageFromPosition(pos string) int {
	pos = strings.TrimSpace(pos)
	if pos == "" {
		return 1
	}
	for _, part := range strings.Split(pos, "&") {
		kv := strings.SplitN(strings.TrimSpace(part), "=", 2)
		if len(kv) == 2 && strings.EqualFold(kv[0], "page") {
			if n, err := strconv.Atoi(strings.TrimSpace(kv[1])); err == nil && n >= 1 {
				return n
			}
		}
	}
	if n, err := strconv.Atoi(pos); err == nil && n >= 1 {
		return n
	}
	return 1
}

// ---- PEC-806: Sala de cine sincronizada (Watch Party) ----

// UpdateWatchParty actualiza el estado multimedia sincronizado y notifica vía long-poll.
func (r *Room) UpdateWatchParty(upd WatchPartyUpdate) (WatchPartyState, error) {
	var cleanRel string
	if upd.Active {
		if strings.TrimSpace(upd.RelPath) == "" {
			return WatchPartyState{}, errors.New("se requiere relPath para iniciar la sala de cine")
		}
		var err error
		cleanRel, err = explorer.CleanRelPath(upd.RelPath)
		if err != nil || cleanRel == "" {
			return WatchPartyState{}, explorer.ErrOutsideRoot
		}
		entry, err := r.store.Stat(cleanRel)
		if err != nil {
			return WatchPartyState{}, err
		}
		if entry.IsDir {
			return WatchPartyState{}, explorer.ErrIsDir
		}
	}

	curTime := upd.CurrentTime
	if curTime < 0 {
		curTime = 0
	}
	rate := upd.Rate
	if rate <= 0 {
		rate = 1.0
	}
	if rate < 0.25 {
		rate = 0.25
	}
	if rate > 4.0 {
		rate = 4.0
	}

	r.mu.Lock()
	defer r.mu.Unlock()
	if r.isExpiredOrClosedLocked() {
		return WatchPartyState{}, errors.New("la sala está cerrada o vencida")
	}
	now := time.Now().UTC()
	r.watchParty = WatchPartyState{
		Active:      upd.Active,
		RelPath:     cleanRel,
		Playing:     upd.Active && upd.Playing,
		CurrentTime: curTime,
		Rate:        rate,
		UpdatedAt:   now.Format(time.RFC3339Nano),
		UpdatedAtMs: now.UnixMilli(),
		LiveTime:    curTime,
	}
	r.presenter.Seq++
	r.presenter.UpdatedAt = now.Format(time.RFC3339Nano)
	r.broadcastLocked()
	return computeWatchPartyLive(r.watchParty, now), nil
}

// WatchParty devuelve el estado actual con el timestamp en vivo calculado para recién llegados.
func (r *Room) WatchParty() WatchPartyState {
	r.mu.Lock()
	defer r.mu.Unlock()
	return computeWatchPartyLive(r.watchParty, time.Now().UTC())
}

func computeWatchPartyLive(wp WatchPartyState, now time.Time) WatchPartyState {
	out := wp
	if out.Rate <= 0 {
		out.Rate = 1.0
	}
	if out.Active && out.Playing && out.UpdatedAtMs > 0 {
		elapsedSec := float64(now.UnixMilli()-out.UpdatedAtMs) / 1000.0
		if elapsedSec > 0 {
			out.LiveTime = out.CurrentTime + elapsedSec*out.Rate
		} else {
			out.LiveTime = out.CurrentTime
		}
	} else {
		out.LiveTime = out.CurrentTime
	}
	return out
}

// ---- PEC-805: Buzón de entrega aislado (Inbox) ----
