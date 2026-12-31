package daemon

import (
	"click2read/internal/explorer"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"
)

func (d *Daemon) handleExplorerList(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeAPIError(w, http.StatusMethodNotAllowed, "method_not_allowed", "método no permitido")
		return
	}
	st, err := d.openExplorer(r.URL.Query().Get("root"))
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	offset, _ := strconv.Atoi(r.URL.Query().Get("offset"))
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	list := st.List
	if r.URL.Query().Get("pages") == "1" {
		d.mobileIndex.Warm(st)
		list = func(dir string, o explorer.ListOptions) (explorer.ListResult, error) {
			return d.mobilePages.List(st, dir, o)
		}
	}
	res, err := list(r.URL.Query().Get("dir"), explorer.ListOptions{
		SkipFolderCounts: r.URL.Query().Get("counts") == "0",
		SortBy:           r.URL.Query().Get("sort"),
		Desc:             r.URL.Query().Get("desc") == "1",
		Offset:           offset,
		Limit:            limit,
	})
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (d *Daemon) handleExplorerSearch(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeAPIError(w, http.StatusMethodNotAllowed, "method_not_allowed", "método no permitido")
		return
	}
	st, err := d.openExplorer(r.URL.Query().Get("root"))
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	offset, _ := strconv.Atoi(r.URL.Query().Get("offset"))
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	minSize, _ := strconv.ParseInt(r.URL.Query().Get("minSize"), 10, 64)
	opts := explorer.SearchOptions{
		Query:     r.URL.Query().Get("q"),
		Ext:       r.URL.Query().Get("ext"),
		Category:  r.URL.Query().Get("category"),
		MinSize:   minSize,
		FilesOnly: r.URL.Query().Get("filesOnly") == "1",
		RelDir:    r.URL.Query().Get("dir"),
		SortBy:    r.URL.Query().Get("sort"),
		Desc:      r.URL.Query().Get("desc") == "1",
		Offset:    offset,
		Limit:     limit,
	}
	var res explorer.SearchResult
	if r.URL.Query().Get("pages") == "1" {
		opts.Format = r.URL.Query().Get("format")
		opts.HideNoise = r.URL.Query().Get("hideNoise") == "1"
		opts.HideDots = r.URL.Query().Get("hideDots") == "1"
		opts.Reuse = r.URL.Query().Get("reuse") == "1"
		if indexed, ok := d.mobileIndex.SearchPage(r.Context(), st, opts, r.URL.Query().Get("preview") == "1"); ok {
			writeJSON(w, http.StatusOK, indexed)
			return
		}
		res, err = d.mobilePages.Search(r.Context(), st, opts)
	} else {
		res, err = st.Search(r.Context(), opts)
	}
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (d *Daemon) handleExplorerStat(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeAPIError(w, http.StatusMethodNotAllowed, "method_not_allowed", "método no permitido")
		return
	}
	st, err := d.openExplorer(r.URL.Query().Get("root"))
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	e, err := st.Stat(r.URL.Query().Get("path"))
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	writeJSON(w, http.StatusOK, e)
}

func (d *Daemon) handleExplorerFolderSize(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeAPIError(w, http.StatusMethodNotAllowed, "method_not_allowed", "método no permitido")
		return
	}
	st, err := d.openExplorer(r.URL.Query().Get("root"))
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	res, err := st.FolderSize(r.Context(), r.URL.Query().Get("path"), 150000)
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (d *Daemon) handleExplorerMediaCookie(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeAPIError(w, http.StatusMethodNotAllowed, "method_not_allowed", "método no permitido")
		return
	}
	http.SetCookie(w, &http.Cookie{
		Name:     "click2read_media_tok",
		Value:    d.scopedToken("click2read-media-v1"),
		Path:     "/explorer/",
		HttpOnly: true,
		SameSite: http.SameSiteStrictMode,
	})
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (d *Daemon) handleExplorerFile(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		writeAPIError(w, http.StatusMethodNotAllowed, "method_not_allowed", "método no permitido")
		return
	}
	st, err := d.openExplorer(r.URL.Query().Get("root"))
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	f, entry, err := st.OpenRead(r.URL.Query().Get("path"))
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	defer f.Close()
	fi, err := f.Stat()
	if err != nil {
		http.Error(w, "error leyendo archivo", http.StatusInternalServerError)
		return
	}
	if r.URL.Query().Get("thumb") == "1" && entry.Category == "image" {
		serveImageThumbnail(w, r, f, fi.Size())
		return
	}
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Referrer-Policy", "no-referrer")
	// Permitir MediaCache y revalidación condicional con ETag para arranque rápido de video y seeks.
	w.Header().Set("Cache-Control", "private, max-age=0, must-revalidate")
	w.Header().Set("ETag", fmt.Sprintf(`"%x-%x"`, fi.ModTime().Unix(), fi.Size()))
	w.Header().Set("Accept-Ranges", "bytes")
	w.Header().Set("Cross-Origin-Resource-Policy", "cross-origin")
	if entry.Isolated || !explorer.IsPassiveInlineExt(entry.Name) {
		w.Header().Set("Content-Security-Policy", "sandbox")
	}
	if r.URL.Query().Get("download") == "1" {
		w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=%q", entry.Name))
	} else {
		mimeType := entry.Mime
		if entry.Category == "image" {
			var head [512]byte
			n, _ := io.ReadFull(f, head[:])
			_, _ = f.Seek(0, io.SeekStart)
			mimeType = detectRealImageMIME(head[:n], mimeType)
		}
		if mimeType != "" {
			w.Header().Set("Content-Type", mimeType)
		}
	}
	rc := http.NewResponseController(w)
	_ = rc.SetWriteDeadline(time.Time{})
	http.ServeContent(w, r, entry.Name, fi.ModTime(), f)
}

func (d *Daemon) handleExplorerMkdir(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeAPIError(w, http.StatusMethodNotAllowed, "method_not_allowed", "método no permitido")
		return
	}
	req, err := decodeJSON[struct {
		Root    string `json:"root"`
		RelPath string `json:"relPath"`
	}](r, 16384)
	if err != nil {
		writeAPIError(w, http.StatusBadRequest, "invalid_json", "JSON inválido")
		return
	}
	st, err := d.openExplorer(req.Root)
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	e, err := st.Mkdir(req.RelPath)
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	writeJSON(w, http.StatusOK, e)
}

func (d *Daemon) handleExplorerCopy(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeAPIError(w, http.StatusMethodNotAllowed, "method_not_allowed", "método no permitido")
		return
	}
	req, err := decodeJSON[struct {
		Root      string `json:"root"`
		DstRoot   string `json:"dstRoot"`
		Src       string `json:"src"`
		Dst       string `json:"dst"`
		Overwrite bool   `json:"overwrite"`
	}](r, 16384)
	if err != nil {
		writeAPIError(w, http.StatusBadRequest, "invalid_json", "JSON inválido")
		return
	}
	st, err := d.openExplorer(req.Root)
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	dstSt := st
	if trimmedDst := strings.TrimSpace(req.DstRoot); trimmedDst != "" && trimmedDst != req.Root {
		dstSt, err = d.openExplorer(trimmedDst)
		if err != nil {
			writeExplorerStatus(w, err)
			return
		}
	}
	ci, err := st.CopyTo(dstSt, req.Src, req.Dst, req.Overwrite)
	if errors.Is(err, explorer.ErrConflict) {
		writeJSON(w, http.StatusConflict, map[string]any{"error": err.Error(), "conflict": ci})
		return
	}
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (d *Daemon) handleExplorerMove(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeAPIError(w, http.StatusMethodNotAllowed, "method_not_allowed", "método no permitido")
		return
	}
	req, err := decodeJSON[struct {
		Root      string `json:"root"`
		DstRoot   string `json:"dstRoot"`
		Src       string `json:"src"`
		Dst       string `json:"dst"`
		Overwrite bool   `json:"overwrite"`
	}](r, 16384)
	if err != nil {
		writeAPIError(w, http.StatusBadRequest, "invalid_json", "JSON inválido")
		return
	}
	st, err := d.openExplorer(req.Root)
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	dstSt := st
	if trimmedDst := strings.TrimSpace(req.DstRoot); trimmedDst != "" && trimmedDst != req.Root {
		dstSt, err = d.openExplorer(trimmedDst)
		if err != nil {
			writeExplorerStatus(w, err)
			return
		}
	}
	ci, err := st.MoveTo(dstSt, req.Src, req.Dst, req.Overwrite)
	if errors.Is(err, explorer.ErrConflict) {
		writeJSON(w, http.StatusConflict, map[string]any{"error": err.Error(), "conflict": ci})
		return
	}
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (d *Daemon) handleExplorerRename(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeAPIError(w, http.StatusMethodNotAllowed, "method_not_allowed", "método no permitido")
		return
	}
	req, err := decodeJSON[struct {
		Root      string `json:"root"`
		Src       string `json:"src"`
		NewName   string `json:"newName"`
		Overwrite bool   `json:"overwrite"`
	}](r, 16384)
	if err != nil {
		writeAPIError(w, http.StatusBadRequest, "invalid_json", "JSON inválido")
		return
	}
	st, err := d.openExplorer(req.Root)
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	ci, err := st.Rename(req.Src, req.NewName, req.Overwrite)
	if errors.Is(err, explorer.ErrConflict) {
		writeJSON(w, http.StatusConflict, map[string]any{"error": err.Error(), "conflict": ci})
		return
	}
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (d *Daemon) handleExplorerTrash(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		st, err := d.openExplorer(r.URL.Query().Get("root"))
		if err != nil {
			writeExplorerStatus(w, err)
			return
		}
		items, err := st.ListTrash()
		if err != nil {
			writeExplorerStatus(w, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"items": items})
	case http.MethodPost:
		req, err := decodeJSON[struct {
			Root    string `json:"root"`
			RelPath string `json:"relPath"`
		}](r, 16384)
		if err != nil {
			writeAPIError(w, http.StatusBadRequest, "invalid_json", "JSON inválido")
			return
		}
		st, err := d.openExplorer(req.Root)
		if err != nil {
			writeExplorerStatus(w, err)
			return
		}
		item, err := st.Trash(req.RelPath)
		if err != nil {
			writeExplorerStatus(w, err)
			return
		}
		writeJSON(w, http.StatusOK, item)
	default:
		writeAPIError(w, http.StatusMethodNotAllowed, "method_not_allowed", "método no permitido")
	}
}

func (d *Daemon) handleExplorerTrashRestore(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeAPIError(w, http.StatusMethodNotAllowed, "method_not_allowed", "método no permitido")
		return
	}
	req, err := decodeJSON[struct {
		Root      string `json:"root"`
		ID        string `json:"id"`
		Overwrite bool   `json:"overwrite"`
	}](r, 16384)
	if err != nil {
		writeAPIError(w, http.StatusBadRequest, "invalid_json", "JSON inválido")
		return
	}
	st, err := d.openExplorer(req.Root)
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	item, ci, err := st.RestoreTrash(req.ID, req.Overwrite)
	if errors.Is(err, explorer.ErrConflict) {
		writeJSON(w, http.StatusConflict, map[string]any{"error": err.Error(), "conflict": ci, "item": item})
		return
	}
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	writeJSON(w, http.StatusOK, item)
}

func (d *Daemon) handleExplorerTrashPurge(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeAPIError(w, http.StatusMethodNotAllowed, "method_not_allowed", "método no permitido")
		return
	}
	req, err := decodeJSON[struct {
		Root string `json:"root"`
		ID   string `json:"id"`
	}](r, 16384)
	if err != nil {
		writeAPIError(w, http.StatusBadRequest, "invalid_json", "JSON inválido")
		return
	}
	st, err := d.openExplorer(req.Root)
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	if err := st.PurgeTrash(req.ID); err != nil {
		writeExplorerStatus(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (d *Daemon) handleExplorerTrashPurgeAll(w http.ResponseWriter, r *http.Request) {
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
	st, err := d.openExplorer(req.Root)
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	n, err := st.PurgeAllTrash()
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "purged": n})
}

func (d *Daemon) handleExplorerSave(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeAPIError(w, http.StatusMethodNotAllowed, "method_not_allowed", "método no permitido")
		return
	}
	var req struct {
		Root             string `json:"root"`
		RelPath          string `json:"relPath"`
		Content          string `json:"content"`
		ExpectedVersion  string `json:"expectedVersion"`
		KeepConflictCopy bool   `json:"keepConflictCopy"`
		Note             string `json:"note"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 32<<20)).Decode(&req); err != nil {
		writeAPIError(w, http.StatusBadRequest, "invalid_json", "JSON inválido")
		return
	}
	st, err := d.openExplorer(req.Root)
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	res, err := st.SaveFile(req.RelPath, []byte(req.Content), explorer.SaveOptions{
		ExpectedVersion:  req.ExpectedVersion,
		KeepConflictCopy: req.KeepConflictCopy,
		Author:           "dueño",
		Note:             req.Note,
	})
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (d *Daemon) handleExplorerSaveBinary(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeAPIError(w, http.StatusMethodNotAllowed, "method_not_allowed", "método no permitido")
		return
	}
	var req struct {
		Root            string `json:"root"`
		RelPath         string `json:"relPath"`
		DataBase64      string `json:"dataBase64"`
		ExpectedVersion string `json:"expectedVersion"`
		Note            string `json:"note"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 48<<20)).Decode(&req); err != nil {
		writeAPIError(w, http.StatusBadRequest, "invalid_json", "JSON inválido")
		return
	}
	rawStr := req.DataBase64
	if idx := strings.Index(rawStr, ","); idx > 0 && strings.HasPrefix(rawStr, "data:") {
		rawStr = rawStr[idx+1:]
	}
	data, err := base64.StdEncoding.DecodeString(rawStr)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "base64 inválido"})
		return
	}
	st, err := d.openExplorer(req.Root)
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	res, err := st.SaveFile(req.RelPath, data, explorer.SaveOptions{
		ExpectedVersion: req.ExpectedVersion,
		Author:          "dueño",
		Note:            req.Note,
	})
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (d *Daemon) handleExplorerHistory(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeAPIError(w, http.StatusMethodNotAllowed, "method_not_allowed", "método no permitido")
		return
	}
	st, err := d.openExplorer(r.URL.Query().Get("root"))
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	items, err := st.ListHistory(r.URL.Query().Get("path"))
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"history": items})
}

func (d *Daemon) handleExplorerHistoryRestore(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeAPIError(w, http.StatusMethodNotAllowed, "method_not_allowed", "método no permitido")
		return
	}
	req, err := decodeJSON[struct {
		Root      string `json:"root"`
		RelPath   string `json:"relPath"`
		VersionID string `json:"versionId"`
	}](r, 16384)
	if err != nil {
		writeAPIError(w, http.StatusBadRequest, "invalid_json", "JSON inválido")
		return
	}
	st, err := d.openExplorer(req.Root)
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	res, err := st.RestoreHistory(req.RelPath, req.VersionID, "dueño")
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	writeJSON(w, http.StatusOK, res)
}
