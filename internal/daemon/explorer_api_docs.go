package daemon

import (
	"click2read/internal/explorer"
	"click2read/internal/packs"
	"encoding/json"
	"net/http"
	"strconv"
)

func (d *Daemon) handleExplorerArchiveList(w http.ResponseWriter, r *http.Request) {
	st, err := d.openExplorer(r.URL.Query().Get("root"))
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	res, err := st.ListArchive(r.URL.Query().Get("path"))
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (d *Daemon) handleExplorerArchiveExtract(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeAPIError(w, http.StatusMethodNotAllowed, "method_not_allowed", "método no permitido")
		return
	}
	req, err := decodeJSON[struct {
		Root      string `json:"root"`
		ZipPath   string `json:"zipPath"`
		DestDir   string `json:"destDir"`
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
	res, err := st.ExtractZip(req.ZipPath, req.DestDir, explorer.ExtractOptions{Overwrite: req.Overwrite})
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (d *Daemon) handleExplorerArchiveCreate(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeAPIError(w, http.StatusMethodNotAllowed, "method_not_allowed", "método no permitido")
		return
	}
	req, err := decodeJSON[struct {
		Root      string   `json:"root"`
		Paths     []string `json:"paths"`
		DestZip   string   `json:"destZip"`
		Overwrite bool     `json:"overwrite"`
	}](r, 65536)
	if err != nil {
		writeAPIError(w, http.StatusBadRequest, "invalid_json", "JSON inválido")
		return
	}
	st, err := d.openExplorer(req.Root)
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	e, err := st.CreateZip(req.Paths, req.DestZip, req.Overwrite)
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	writeJSON(w, http.StatusOK, e)
}

func (d *Daemon) handleExplorerReadXLSX(w http.ResponseWriter, r *http.Request) {
	st, err := d.openExplorer(r.URL.Query().Get("root"))
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	wb, err := st.ReadXLSX(r.URL.Query().Get("path"))
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	writeJSON(w, http.StatusOK, wb)
}

func (d *Daemon) handleExplorerEditXLSX(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeAPIError(w, http.StatusMethodNotAllowed, "method_not_allowed", "método no permitido")
		return
	}
	req, err := decodeJSON[struct {
		Root            string                  `json:"root"`
		RelPath         string                  `json:"relPath"`
		ExpectedVersion string                  `json:"expectedVersion"`
		Edits           []explorer.XLSXCellEdit `json:"edits"`
	}](r, 1<<20)
	if err != nil {
		writeAPIError(w, http.StatusBadRequest, "invalid_json", "JSON inválido")
		return
	}
	st, err := d.openExplorer(req.Root)
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	res, err := st.EditXLSXCells(req.RelPath, req.Edits, req.ExpectedVersion, "dueño")
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (d *Daemon) handleExplorerReadDOCX(w http.ResponseWriter, r *http.Request) {
	st, err := d.openExplorer(r.URL.Query().Get("root"))
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	doc, err := st.ReadDOCX(r.URL.Query().Get("path"))
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	writeJSON(w, http.StatusOK, doc)
}

func (d *Daemon) handleExplorerEditDOCX(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeAPIError(w, http.StatusMethodNotAllowed, "method_not_allowed", "método no permitido")
		return
	}
	req, err := decodeJSON[struct {
		Root            string                       `json:"root"`
		RelPath         string                       `json:"relPath"`
		ExpectedVersion string                       `json:"expectedVersion"`
		Edits           []explorer.DOCXParagraphEdit `json:"edits"`
	}](r, 1<<20)
	if err != nil {
		writeAPIError(w, http.StatusBadRequest, "invalid_json", "JSON inválido")
		return
	}
	st, err := d.openExplorer(req.Root)
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	res, err := st.EditDOCXParagraphs(req.RelPath, req.Edits, req.ExpectedVersion, "dueño")
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (d *Daemon) handleExplorerReadPPTX(w http.ResponseWriter, r *http.Request) {
	st, err := d.openExplorer(r.URL.Query().Get("root"))
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	pres, err := st.ReadPPTX(r.URL.Query().Get("path"))
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	writeJSON(w, http.StatusOK, pres)
}

func (d *Daemon) handleExplorerEditPPTX(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeAPIError(w, http.StatusMethodNotAllowed, "method_not_allowed", "método no permitido")
		return
	}
	req, err := decodeJSON[struct {
		Root            string                  `json:"root"`
		RelPath         string                  `json:"relPath"`
		ExpectedVersion string                  `json:"expectedVersion"`
		Edits           []explorer.PPTXTextEdit `json:"edits"`
	}](r, 1<<20)
	if err != nil {
		writeAPIError(w, http.StatusBadRequest, "invalid_json", "JSON inválido")
		return
	}
	st, err := d.openExplorer(req.Root)
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	res, err := st.EditPPTXTexts(req.RelPath, req.Edits, req.ExpectedVersion, "dueño")
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (d *Daemon) handleExplorerHash(w http.ResponseWriter, r *http.Request) {
	st, err := d.openExplorer(r.URL.Query().Get("root"))
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	res, err := st.HashFile(r.URL.Query().Get("path"))
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (d *Daemon) handleExplorerSplit(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeAPIError(w, http.StatusMethodNotAllowed, "method_not_allowed", "método no permitido")
		return
	}
	req, err := decodeJSON[struct {
		Root     string `json:"root"`
		RelPath  string `json:"relPath"`
		PartSize int64  `json:"partSize"`
		DestDir  string `json:"destDir"`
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
	res, err := st.SplitFile(req.RelPath, req.PartSize, req.DestDir)
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (d *Daemon) handleExplorerJoin(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeAPIError(w, http.StatusMethodNotAllowed, "method_not_allowed", "método no permitido")
		return
	}
	req, err := decodeJSON[struct {
		Root           string   `json:"root"`
		Parts          []string `json:"parts"`
		DestPath       string   `json:"destPath"`
		ExpectedSHA256 string   `json:"expectedSha256"`
		Overwrite      bool     `json:"overwrite"`
	}](r, 65536)
	if err != nil {
		writeAPIError(w, http.StatusBadRequest, "invalid_json", "JSON inválido")
		return
	}
	st, err := d.openExplorer(req.Root)
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	entry, sha, err := st.JoinFiles(req.Parts, req.DestPath, req.ExpectedSHA256, req.Overwrite)
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"entry": entry, "sha256": sha})
}

func (d *Daemon) handleExplorerEML(w http.ResponseWriter, r *http.Request) {
	st, err := d.openExplorer(r.URL.Query().Get("root"))
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	msg, _, err := st.ParseEML(r.URL.Query().Get("path"))
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	writeJSON(w, http.StatusOK, msg)
}

func (d *Daemon) handleExplorerEMLSaveAtt(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeAPIError(w, http.StatusMethodNotAllowed, "method_not_allowed", "método no permitido")
		return
	}
	req, err := decodeJSON[struct {
		Root    string `json:"root"`
		RelPath string `json:"relPath"`
		Index   int    `json:"index"`
		DestDir string `json:"destDir"`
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
	res, err := st.SaveEMLAttachment(req.RelPath, req.Index, req.DestDir)
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (d *Daemon) handleExplorerImageMeta(w http.ResponseWriter, r *http.Request) {
	st, err := d.openExplorer(r.URL.Query().Get("root"))
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	rep, err := st.InspectImageMetadata(r.URL.Query().Get("path"))
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	writeJSON(w, http.StatusOK, rep)
}

func (d *Daemon) handleExplorerStripMeta(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeAPIError(w, http.StatusMethodNotAllowed, "method_not_allowed", "método no permitido")
		return
	}
	req, err := decodeJSON[struct {
		Root     string `json:"root"`
		RelPath  string `json:"relPath"`
		DestPath string `json:"destPath"`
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
	rep, err := st.StripImageMetadata(req.RelPath, req.DestPath)
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	writeJSON(w, http.StatusOK, rep)
}

func (d *Daemon) handleExplorerDiff(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeAPIError(w, http.StatusMethodNotAllowed, "method_not_allowed", "método no permitido")
		return
	}
	var req struct {
		Root  string `json:"root"`
		PathA string `json:"pathA"`
		PathB string `json:"pathB"`
		TextA string `json:"textA"`
		TextB string `json:"textB"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4<<20)).Decode(&req); err != nil {
		writeAPIError(w, http.StatusBadRequest, "invalid_json", "JSON inválido")
		return
	}
	a, b := req.TextA, req.TextB
	if req.Root != "" && req.PathA != "" && req.PathB != "" {
		st, err := d.openExplorer(req.Root)
		if err != nil {
			writeExplorerStatus(w, err)
			return
		}
		da, _, err := st.ReadBytes(req.PathA, 2<<20)
		if err != nil {
			writeExplorerStatus(w, err)
			return
		}
		db, _, err := st.ReadBytes(req.PathB, 2<<20)
		if err != nil {
			writeExplorerStatus(w, err)
			return
		}
		a, b = string(da), string(db)
	}
	writeJSON(w, http.StatusOK, map[string]any{"lines": explorer.DiffTexts(a, b)})
}

// ---- Salas compartidas (H3 y H4) + QR ----

func (d *Daemon) handleExplorerPDFInspect(w http.ResponseWriter, r *http.Request) {
	st, err := d.openExplorer(r.URL.Query().Get("root"))
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	info, err := st.InspectPDF(r.URL.Query().Get("path"))
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	writeJSON(w, http.StatusOK, info)
}

func (d *Daemon) handleExplorerPDFRotate(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeAPIError(w, http.StatusMethodNotAllowed, "method_not_allowed", "método no permitido")
		return
	}
	req, err := decodeJSON[struct {
		Root     string `json:"root"`
		RelPath  string `json:"relPath"`
		DestPath string `json:"destPath"`
		Degrees  int    `json:"degrees"`
		Pages    []int  `json:"pages"`
	}](r, 32768)
	if err != nil {
		writeAPIError(w, http.StatusBadRequest, "invalid_json", "JSON inválido")
		return
	}
	st, err := d.openExplorer(req.Root)
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	res, err := st.RotatePDF(req.RelPath, req.DestPath, req.Degrees, req.Pages)
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (d *Daemon) handleExplorerPDFSplit(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeAPIError(w, http.StatusMethodNotAllowed, "method_not_allowed", "método no permitido")
		return
	}
	req, err := decodeJSON[struct {
		Root     string `json:"root"`
		RelPath  string `json:"relPath"`
		DestPath string `json:"destPath"`
		Pages    []int  `json:"pages"`
	}](r, 32768)
	if err != nil {
		writeAPIError(w, http.StatusBadRequest, "invalid_json", "JSON inválido")
		return
	}
	st, err := d.openExplorer(req.Root)
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	res, err := st.SplitPDF(req.RelPath, req.Pages, req.DestPath)
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (d *Daemon) handleExplorerPDFMerge(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeAPIError(w, http.StatusMethodNotAllowed, "method_not_allowed", "método no permitido")
		return
	}
	req, err := decodeJSON[struct {
		Root     string   `json:"root"`
		Paths    []string `json:"paths"`
		DestPath string   `json:"destPath"`
	}](r, 65536)
	if err != nil {
		writeAPIError(w, http.StatusBadRequest, "invalid_json", "JSON inválido")
		return
	}
	st, err := d.openExplorer(req.Root)
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	res, err := st.MergePDFs(req.Paths, req.DestPath)
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (d *Daemon) handleExplorerAudioMeta(w http.ResponseWriter, r *http.Request) {
	st, err := d.openExplorer(r.URL.Query().Get("root"))
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	meta, err := st.ReadAudioMeta(r.URL.Query().Get("path"))
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	writeJSON(w, http.StatusOK, meta)
}

func (d *Daemon) handleExplorerReadEPUB(w http.ResponseWriter, r *http.Request) {
	st, err := d.openExplorer(r.URL.Query().Get("root"))
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	book, err := st.ReadEPUB(r.URL.Query().Get("path"))
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	writeJSON(w, http.StatusOK, book)
}

func (d *Daemon) handleExplorerReadODT(w http.ResponseWriter, r *http.Request) {
	st, err := d.openExplorer(r.URL.Query().Get("root"))
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	doc, err := st.ReadODT(r.URL.Query().Get("path"))
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	writeJSON(w, http.StatusOK, doc)
}

func (d *Daemon) handleExplorerReadODP(w http.ResponseWriter, r *http.Request) {
	st, err := d.openExplorer(r.URL.Query().Get("root"))
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	pres, err := st.ReadODP(r.URL.Query().Get("path"))
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	writeJSON(w, http.StatusOK, pres)
}

func (d *Daemon) handleExplorerReadRTF(w http.ResponseWriter, r *http.Request) {
	st, err := d.openExplorer(r.URL.Query().Get("root"))
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	doc, err := st.ReadRTF(r.URL.Query().Get("path"))
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	writeJSON(w, http.StatusOK, doc)
}

func (d *Daemon) handleExplorerReadXPS(w http.ResponseWriter, r *http.Request) {
	st, err := d.openExplorer(r.URL.Query().Get("root"))
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	doc, err := st.ReadXPS(r.URL.Query().Get("path"))
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	writeJSON(w, http.StatusOK, doc)
}

func (d *Daemon) handleExplorerReadLegacyDoc(w http.ResponseWriter, r *http.Request) {
	st, err := d.openExplorer(r.URL.Query().Get("root"))
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	doc, err := st.ReadLegacyOLE2(r.URL.Query().Get("path"))
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	writeJSON(w, http.StatusOK, doc)
}

func (d *Daemon) handleExplorerListCBZ(w http.ResponseWriter, r *http.Request) {
	st, err := d.openExplorer(r.URL.Query().Get("root"))
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	cb, err := st.ListComic(r.URL.Query().Get("path"))
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	writeJSON(w, http.StatusOK, cb)
}

func (d *Daemon) handleExplorerCBZPage(w http.ResponseWriter, r *http.Request) {
	st, err := d.openExplorer(r.URL.Query().Get("root"))
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	pageIdx, _ := strconv.Atoi(r.URL.Query().Get("page"))
	data, mimeType, err := st.ReadComicPage(r.URL.Query().Get("path"), pageIdx)
	if err != nil {
		writeExplorerStatus(w, err)
		return
	}
	w.Header().Set("Content-Type", mimeType)
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	_, _ = w.Write(data)
}

// ---- Paquetes opcionales verificados ----

func (d *Daemon) handleExplorerPacksList(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeAPIError(w, http.StatusMethodNotAllowed, "method_not_allowed", "método no permitido")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"packs": packs.InspectInstalledPacks(d.stateDir),
	})
}

// handleExplorerPacksFile delega en packsManager().ServePackFile para exigir
// firma Ed25519, estado habilitado, lista de revocación y CSP estricta (H-1).
func (d *Daemon) handleExplorerPacksFile(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		writeAPIError(w, http.StatusMethodNotAllowed, "method_not_allowed", "método no permitido")
		return
	}
	packID := r.URL.Query().Get("id")
	relFile := r.URL.Query().Get("path")
	d.packsManager().ServePackFile(w, r, packID, relFile)
}
