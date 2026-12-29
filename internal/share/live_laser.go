package share

import (
	"errors"
	"strings"
	"time"
)

func (r *Room) UpdateLaser(upd LaserUpdate) (LaserState, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.isExpiredOrClosedLocked() {
		return LaserState{}, errors.New("la sala está cerrada o vencida")
	}
	now := time.Now().UTC()
	r.pruneExpiredLaserLocked(now)

	ttlMs := upd.TTLMs
	if ttlMs <= 0 {
		ttlMs = defaultLaserTTLMs
	}
	if ttlMs < 500 {
		ttlMs = 500
	}
	if ttlMs > 60000 {
		ttlMs = 60000
	}
	color := sanitizeHexColor(upd.Color, "#ef4444")
	label := strings.TrimSpace(upd.Label)
	if len([]rune(label)) > 48 {
		label = string([]rune(label)[:48])
	}

	r.laser.X = clampPercent(upd.X)
	r.laser.Y = clampPercent(upd.Y)
	r.laser.Active = upd.Active
	r.laser.Color = color
	r.laser.Label = label
	r.laser.TTLMs = ttlMs
	r.laser.UpdatedAt = now.Format(time.RFC3339Nano)

	if upd.ClearStrokes {
		r.laser.Strokes = nil
	} else if len(upd.Strokes) > 0 {
		sanitized := sanitizeLaserStrokes(upd.Strokes, now, time.Duration(ttlMs)*time.Millisecond, color)
		if upd.AppendStroke {
			r.laser.Strokes = append(r.laser.Strokes, sanitized...)
			if len(r.laser.Strokes) > maxLaserStrokes {
				r.laser.Strokes = append([]LaserStroke(nil), r.laser.Strokes[len(r.laser.Strokes)-maxLaserStrokes:]...)
			}
		} else {
			r.laser.Strokes = sanitized
		}
	}

	if r.laser.Active {
		r.presenter.Pointer = &PointerMark{X: r.laser.X, Y: r.laser.Y, Label: r.laser.Label}
	} else {
		r.presenter.Pointer = nil
	}
	r.presenter.Seq++
	r.presenter.UpdatedAt = now.Format(time.RFC3339Nano)
	r.broadcastLocked()
	return r.laserSnapshotLocked(now), nil
}

func (r *Room) pruneExpiredLaserLocked(now time.Time) {
	if len(r.laser.Strokes) == 0 {
		return
	}
	kept := r.laser.Strokes[:0]
	for _, s := range r.laser.Strokes {
		if !s.expiresAt.IsZero() && now.After(s.expiresAt) {
			continue
		}
		kept = append(kept, s)
	}
	if len(kept) == 0 {
		r.laser.Strokes = nil
	} else {
		r.laser.Strokes = kept
	}
}

func (r *Room) laserSnapshotLocked(now time.Time) LaserState {
	r.pruneExpiredLaserLocked(now)
	cp := r.laser
	if len(r.laser.Strokes) > 0 {
		cp.Strokes = make([]LaserStroke, len(r.laser.Strokes))
		for i, s := range r.laser.Strokes {
			pts := make([]LaserPoint, len(s.Points))
			copy(pts, s.Points)
			s.Points = pts
			cp.Strokes[i] = s
		}
	}
	return cp
}

func sanitizeLaserStrokes(in []LaserStroke, now time.Time, defaultTTL time.Duration, fallbackColor string) []LaserStroke {
	limit := len(in)
	if limit > maxLaserStrokes {
		limit = maxLaserStrokes
	}
	out := make([]LaserStroke, 0, limit)
	for i := 0; i < limit; i++ {
		st := in[i]
		if len(st.Points) == 0 {
			continue
		}
		pLimit := len(st.Points)
		if pLimit > maxLaserStrokePoints {
			pLimit = maxLaserStrokePoints
		}
		pts := make([]LaserPoint, pLimit)
		for j := 0; j < pLimit; j++ {
			pts[j] = LaserPoint{
				X: clampPercent(st.Points[j].X),
				Y: clampPercent(st.Points[j].Y),
			}
		}
		width := st.Width
		if width <= 0 {
			width = 4
		}
		if width > 20 {
			width = 20
		}
		id := strings.TrimSpace(st.ID)
		if id == "" {
			id = newShortID("str")
		}
		exp := now.Add(defaultTTL)
		if st.ExpiresAt != "" {
			if parsed, err := time.Parse(time.RFC3339Nano, st.ExpiresAt); err == nil && parsed.After(now) && parsed.Before(now.Add(65*time.Second)) {
				exp = parsed
			}
		}
		out = append(out, LaserStroke{
			ID:        id,
			Color:     sanitizeHexColor(st.Color, fallbackColor),
			Width:     width,
			Points:    pts,
			ExpiresAt: exp.Format(time.RFC3339Nano),
			expiresAt: exp,
		})
	}
	return out
}

func clampPercent(v float64) float64 {
	if v < 0 {
		return 0
	}
	if v > 100 {
		return 100
	}
	return v
}

func sanitizeHexColor(raw, fallback string) string {
	s := strings.TrimSpace(raw)
	if hexColorRe.MatchString(s) {
		return s
	}
	return fallback
}

// ---- PEC-804: Control remoto desde teléfono vía QR ----

// IssueRemoteToken emite un token de control remoto con alcance limitado a la sala.
// Nunca guarda el token en texto plano (solo su hash SHA-256).
