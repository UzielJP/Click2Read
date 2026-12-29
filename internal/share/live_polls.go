package share

import (
	"errors"
	"fmt"
	"strings"
	"time"

	"click2read/internal/explorer"
)

func (r *Room) CreatePoll(question string, options []string) (LivePoll, error) {
	q := strings.TrimSpace(question)
	if q == "" {
		return LivePoll{}, errors.New("la pregunta de la encuesta no puede estar vacía")
	}
	if len([]rune(q)) > 240 {
		return LivePoll{}, errors.New("la pregunta supera 240 caracteres")
	}
	cleanOpts := make([]PollOption, 0, len(options))
	for _, raw := range options {
		lbl := strings.TrimSpace(raw)
		if lbl == "" {
			continue
		}
		if len([]rune(lbl)) > 120 {
			lbl = string([]rune(lbl)[:120])
		}
		cleanOpts = append(cleanOpts, PollOption{Index: len(cleanOpts), Label: lbl})
	}
	if len(cleanOpts) < 2 {
		return LivePoll{}, errors.New("la encuesta requiere al menos 2 opciones")
	}
	if len(cleanOpts) > maxPollOptions {
		return LivePoll{}, fmt.Errorf("la encuesta admite hasta %d opciones", maxPollOptions)
	}

	r.mu.Lock()
	defer r.mu.Unlock()
	if r.isExpiredOrClosedLocked() {
		return LivePoll{}, errors.New("la sala está cerrada o vencida")
	}
	if len(r.polls) >= maxPollsPerRoom {
		return LivePoll{}, errors.New("se alcanzó el máximo de encuestas en esta sala")
	}
	now := time.Now().UTC()
	rec := &pollRecord{
		id:        newShortID("poll"),
		question:  q,
		options:   cleanOpts,
		createdAt: now.Format(time.RFC3339),
		voters:    make(map[string]int),
	}
	r.polls[rec.id] = rec
	r.pollOrder = append(r.pollOrder, rec.id)
	r.presenter.Seq++
	r.presenter.UpdatedAt = now.Format(time.RFC3339Nano)
	r.broadcastLocked()
	return rec.snapshot(""), nil
}

// VotePoll registra el voto único de un invitado (controlado en el servidor).
func (r *Room) VotePoll(pollID, guestID string, optionIndex int) (LivePoll, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.isExpiredOrClosedLocked() {
		return LivePoll{}, errors.New("la sala está cerrada o vencida")
	}
	rec, ok := r.polls[pollID]
	if !ok {
		return LivePoll{}, explorer.ErrNotFound
	}
	if rec.closed {
		return LivePoll{}, ErrPollClosed
	}
	if optionIndex < 0 || optionIndex >= len(rec.options) {
		return LivePoll{}, errors.New("opción de encuesta inválida")
	}
	if _, already := rec.voters[guestID]; already {
		return rec.snapshot(guestID), ErrAlreadyVoted
	}
	rec.voters[guestID] = optionIndex
	rec.options[optionIndex].Votes++
	rec.total++
	r.presenter.Seq++
	r.presenter.UpdatedAt = time.Now().UTC().Format(time.RFC3339Nano)
	r.broadcastLocked()
	return rec.snapshot(guestID), nil
}

// ClosePoll cierra una encuesta impidiendo nuevos votos.
func (r *Room) ClosePoll(pollID string) (LivePoll, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.isExpiredOrClosedLocked() {
		return LivePoll{}, errors.New("la sala está cerrada o vencida")
	}
	rec, ok := r.polls[pollID]
	if !ok {
		return LivePoll{}, explorer.ErrNotFound
	}
	rec.closed = true
	r.presenter.Seq++
	r.presenter.UpdatedAt = time.Now().UTC().Format(time.RFC3339Nano)
	r.broadcastLocked()
	return rec.snapshot(""), nil
}

// ListPolls devuelve todas las encuestas de la sala (más recientes primero).
func (r *Room) ListPolls(guestID string) []LivePoll {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.pollsSnapshotLocked(guestID)
}

func (r *Room) pollsSnapshotLocked(guestID string) []LivePoll {
	out := make([]LivePoll, 0, len(r.pollOrder))
	for i := len(r.pollOrder) - 1; i >= 0; i-- {
		if rec, ok := r.polls[r.pollOrder[i]]; ok {
			out = append(out, rec.snapshot(guestID))
		}
	}
	return out
}

func (p *pollRecord) snapshot(guestID string) LivePoll {
	opts := make([]PollOption, len(p.options))
	copy(opts, p.options)
	lp := LivePoll{
		ID:         p.id,
		Question:   p.question,
		Options:    opts,
		Closed:     p.closed,
		TotalVotes: p.total,
		CreatedAt:  p.createdAt,
	}
	if guestID != "" {
		if choice, ok := p.voters[guestID]; ok {
			c := choice
			lp.MyVote = &c
		}
	}
	return lp
}

// LiveState devuelve la foto completa del estado en vivo de la sala.
