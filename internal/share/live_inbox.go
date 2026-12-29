package share

import (
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"click2read/internal/explorer"
)

func sanitizeInboxRelTarget(raw string) (string, error) {
	clean, err := explorer.CleanRelPath(strings.TrimSpace(raw))
	if err != nil || clean == "" {
		return "", explorer.ErrOutsideRoot
	}
	segs := strings.Split(clean, "/")
	for _, seg := range segs {
		if seg == "" || seg == "." || seg == ".." {
			return "", explorer.ErrOutsideRoot
		}
		if strings.HasPrefix(seg, ".") {
			return "", errors.New("el buzón no permite archivos o carpetas ocultos (dotfiles)")
		}
		lower := strings.ToLower(seg)
		if lower == "node_modules" {
			return "", errors.New("ruta no permitida en buzón")
		}
		base := lower
		if dot := strings.IndexByte(base, '.'); dot >= 0 {
			base = base[:dot]
		}
		if winReserved[base] {
			return "", explorer.ErrInvalidName
		}
	}
	return clean, nil
}

func (r *Room) ensureInboxDir() error {
	if err := os.MkdirAll(r.inboxDir, 0o700); err != nil {
		return err
	}
	return nil
}

// ListInbox devuelve los archivos pendientes en el buzón aislado de la sala.
func (r *Room) ListInbox() ([]InboxItem, error) {
	r.mu.Lock()
	dir := r.inboxDir
	r.mu.Unlock()
	entries, err := os.ReadDir(dir)
	if errors.Is(err, os.ErrNotExist) {
		return []InboxItem{}, nil
	}
	if err != nil {
		return nil, err
	}
	items := make([]InboxItem, 0)
	for _, e := range entries {
		if e.IsDir() || !strings.HasSuffix(e.Name(), ".json") {
			continue
		}
		id := strings.TrimSuffix(e.Name(), ".json")
		if !inboxItemRe.MatchString(id) {
			continue
		}
		raw, rerr := os.ReadFile(filepath.Join(dir, e.Name()))
		if rerr != nil {
			continue
		}
		var item InboxItem
		if json.Unmarshal(raw, &item) != nil || item.ID != id {
			continue
		}
		if _, serr := os.Stat(filepath.Join(dir, id+".blob")); serr != nil {
			continue
		}
		items = append(items, item)
	}
	sort.Slice(items, func(i, j int) bool { return items[i].SubmittedAt > items[j].SubmittedAt })
	return items, nil
}

func (r *Room) inboxCountLocked() int {
	entries, err := os.ReadDir(r.inboxDir)
	if err != nil {
		return 0
	}
	n := 0
	for _, e := range entries {
		if !e.IsDir() && strings.HasSuffix(e.Name(), ".json") && inboxItemRe.MatchString(strings.TrimSuffix(e.Name(), ".json")) {
			n++
		}
	}
	return n
}

// ApproveInboxItem mueve de forma atómica un archivo pendiente del buzón hacia la carpeta
// compartida tras validar la cárcel de rutas y comprobar conflictos.
func (r *Room) ApproveInboxItem(itemID, destRelPath string, overwrite bool) (InboxApproveResult, explorer.ConflictInfo, error) {
	if !inboxItemRe.MatchString(itemID) {
		return InboxApproveResult{}, explorer.ConflictInfo{}, ErrInvalidInboxItem
	}

	r.mu.Lock()
	if r.closed {
		r.mu.Unlock()
		return InboxApproveResult{}, explorer.ConflictInfo{}, errors.New("la sala está cerrada")
	}
	dir := r.inboxDir
	r.mu.Unlock()

	metaPath := filepath.Join(dir, itemID+".json")
	blobPath := filepath.Join(dir, itemID+".blob")
	rawMeta, err := os.ReadFile(metaPath)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return InboxApproveResult{}, explorer.ConflictInfo{}, explorer.ErrNotFound
		}
		return InboxApproveResult{}, explorer.ConflictInfo{}, err
	}
	var item InboxItem
	if err := json.Unmarshal(rawMeta, &item); err != nil || item.ID != itemID {
		return InboxApproveResult{}, explorer.ConflictInfo{}, ErrInvalidInboxItem
	}
	if _, err := os.Stat(blobPath); err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return InboxApproveResult{}, explorer.ConflictInfo{}, explorer.ErrNotFound
		}
		return InboxApproveResult{}, explorer.ConflictInfo{}, err
	}

	target := strings.TrimSpace(destRelPath)
	if target == "" {
		target = item.RelTarget
	}
	cleanTarget, err := sanitizeInboxRelTarget(target)
	if err != nil {
		return InboxApproveResult{}, explorer.ConflictInfo{}, err
	}
	dstAbs, cleanRel, err := r.store.ResolveNew(cleanTarget)
	if err != nil {
		return InboxApproveResult{}, explorer.ConflictInfo{}, err
	}

	var existed bool
	if fi, serr := os.Lstat(dstAbs); serr == nil {
		existed = true
		ci := explorer.ConflictInfo{
			TargetRelPath: cleanRel,
			Exists:        true,
			IsDir:         fi.IsDir(),
			Size:          fi.Size(),
			ModTime:       fi.ModTime().UTC().Format(time.RFC3339),
		}
		if fi.IsDir() || !overwrite {
			return InboxApproveResult{}, ci, explorer.ErrConflict
		}
	} else if !errors.Is(serr, os.ErrNotExist) {
		return InboxApproveResult{}, explorer.ConflictInfo{}, serr
	}

	var backupID string
	var entry explorer.Entry
	if existed && overwrite {
		// Usar SaveFile del explorador para conservar respaldo automático en historial.
		data, rerr := os.ReadFile(blobPath)
		if rerr != nil {
			return InboxApproveResult{}, explorer.ConflictInfo{}, rerr
		}
		saveRes, serr := r.store.SaveFile(cleanRel, data, explorer.SaveOptions{
			Author: "dueño (buzón: " + item.Author + ")",
			Note:   "aprobado desde buzón",
		})
		if serr != nil {
			return InboxApproveResult{}, explorer.ConflictInfo{}, serr
		}
		backupID = saveRes.BackupVersionID
		entry = saveRes.Entry
		_ = os.Remove(blobPath)
	} else {
		if err := os.MkdirAll(filepath.Dir(dstAbs), 0o755); err != nil {
			return InboxApproveResult{}, explorer.ConflictInfo{}, err
		}
		// Verificar nuevamente la cárcel tras crear subdirectorios.
		dstAbs, cleanRel, err = r.store.ResolveNew(cleanTarget)
		if err != nil {
			return InboxApproveResult{}, explorer.ConflictInfo{}, err
		}
		if err := atomicMoveFileNonExec(blobPath, dstAbs); err != nil {
			return InboxApproveResult{}, explorer.ConflictInfo{}, err
		}
		entry, err = r.store.Stat(cleanRel)
		if err != nil {
			return InboxApproveResult{}, explorer.ConflictInfo{}, err
		}
	}
	_ = os.Remove(metaPath)

	r.mu.Lock()
	r.inboxPendingBytes -= item.Size
	if r.inboxPendingBytes < 0 {
		r.inboxPendingBytes = 0
	}
	r.presenter.Seq++
	r.presenter.UpdatedAt = time.Now().UTC().Format(time.RFC3339Nano)
	r.broadcastLocked()
	r.mu.Unlock()

	item.Status = "approved"
	return InboxApproveResult{
		Item:      item,
		DestRel:   cleanRel,
		Entry:     entry,
		Overwrote: existed && overwrite,
		BackupID:  backupID,
	}, explorer.ConflictInfo{}, nil
}

// RejectInboxItem elimina un archivo pendiente del buzón sin tocar la carpeta compartida.
func (r *Room) RejectInboxItem(itemID string) error {
	if !inboxItemRe.MatchString(itemID) {
		return ErrInvalidInboxItem
	}
	r.mu.Lock()
	dir := r.inboxDir
	r.mu.Unlock()

	metaPath := filepath.Join(dir, itemID+".json")
	blobPath := filepath.Join(dir, itemID+".blob")
	var sz int64
	if raw, err := os.ReadFile(metaPath); err == nil {
		var item InboxItem
		if json.Unmarshal(raw, &item) == nil {
			sz = item.Size
		}
	} else if errors.Is(err, os.ErrNotExist) {
		if _, serr := os.Stat(blobPath); errors.Is(serr, os.ErrNotExist) {
			return explorer.ErrNotFound
		}
	}
	_ = os.Remove(blobPath)
	_ = os.Remove(metaPath)

	r.mu.Lock()
	r.inboxPendingBytes -= sz
	if r.inboxPendingBytes < 0 {
		r.inboxPendingBytes = 0
	}
	r.presenter.Seq++
	r.presenter.UpdatedAt = time.Now().UTC().Format(time.RFC3339Nano)
	r.broadcastLocked()
	r.mu.Unlock()
	return nil
}

func atomicMoveFileNonExec(srcPath, dstPath string) error {
	// Preparar archivo temporal en el mismo directorio destino (mismo filesystem)
	// con permisos 0644 (nunca ejecutable), copiar, sincronizar y renombrar atómicamente.
	src, err := os.Open(srcPath)
	if err != nil {
		return err
	}
	tmp, err := os.CreateTemp(filepath.Dir(dstPath), ".click2read-inb-*")
	if err != nil {
		_ = src.Close()
		return err
	}
	tmpName := tmp.Name()
	cleanup := true
	defer func() {
		if cleanup {
			_ = os.Remove(tmpName)
		}
	}()
	_ = tmp.Chmod(0o644)
	if _, err := io.Copy(tmp, src); err != nil {
		_ = tmp.Close()
		_ = src.Close()
		return err
	}
	if err := tmp.Sync(); err != nil {
		_ = tmp.Close()
		_ = src.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		_ = src.Close()
		return err
	}
	_ = src.Close()
	if err := os.Rename(tmpName, dstPath); err != nil {
		return err
	}
	cleanup = false
	_ = os.Remove(srcPath)
	return nil
}

// ---- Encuestas en vivo (Live Polls) ----

// CreatePoll crea una encuesta nueva en la sala y la difunde por long-poll.
