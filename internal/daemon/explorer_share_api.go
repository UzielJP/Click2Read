package daemon

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"net/http"
	"path/filepath"
	"strings"
	"sync"

	"click2read/internal/explorer"
)

type shareTunnel struct {
	mu        sync.Mutex
	roomID    string
	mode      string
	publicURL string
	lastErr   string
	cancel    context.CancelFunc
	done      chan struct{}
}

func (d *Daemon) registerExplorerAndShareRoutes(mux *http.ServeMux) {
	// Explorador local (H1, H2, H5, H7)
	mux.HandleFunc("/explorer/list", d.handleExplorerList)
	mux.HandleFunc("/explorer/search", d.handleExplorerSearch)
	mux.HandleFunc("/explorer/stat", d.handleExplorerStat)
	mux.HandleFunc("/explorer/folder-size", d.handleExplorerFolderSize)
	mux.HandleFunc("/explorer/file", d.handleExplorerFile)
	mux.HandleFunc("/explorer/media-cookie", d.handleExplorerMediaCookie)
	mux.HandleFunc("/explorer/mkdir", d.handleExplorerMkdir)
	mux.HandleFunc("/explorer/copy", d.handleExplorerCopy)
	mux.HandleFunc("/explorer/move", d.handleExplorerMove)
	mux.HandleFunc("/explorer/rename", d.handleExplorerRename)
	mux.HandleFunc("/explorer/trash", d.handleExplorerTrash)
	mux.HandleFunc("/explorer/trash/restore", d.handleExplorerTrashRestore)
	mux.HandleFunc("/explorer/trash/purge", d.handleExplorerTrashPurge)
	mux.HandleFunc("/explorer/trash/purge-all", d.handleExplorerTrashPurgeAll)
	mux.HandleFunc("/explorer/save", d.handleExplorerSave)
	mux.HandleFunc("/explorer/save-binary", d.handleExplorerSaveBinary)
	mux.HandleFunc("/explorer/history", d.handleExplorerHistory)
	mux.HandleFunc("/explorer/history/restore", d.handleExplorerHistoryRestore)
	mux.HandleFunc("/explorer/archive/list", d.handleExplorerArchiveList)
	mux.HandleFunc("/explorer/archive/extract", d.handleExplorerArchiveExtract)
	mux.HandleFunc("/explorer/archive/create", d.handleExplorerArchiveCreate)
	mux.HandleFunc("/explorer/ooxml/xlsx", d.handleExplorerReadXLSX)
	mux.HandleFunc("/explorer/ooxml/xlsx/edit", d.handleExplorerEditXLSX)
	mux.HandleFunc("/explorer/ooxml/docx", d.handleExplorerReadDOCX)
	mux.HandleFunc("/explorer/ooxml/docx/edit", d.handleExplorerEditDOCX)
	mux.HandleFunc("/explorer/ooxml/pptx", d.handleExplorerReadPPTX)
	mux.HandleFunc("/explorer/ooxml/pptx/edit", d.handleExplorerEditPPTX)
	mux.HandleFunc("/explorer/tools/hash", d.handleExplorerHash)
	mux.HandleFunc("/explorer/tools/split", d.handleExplorerSplit)
	mux.HandleFunc("/explorer/tools/join", d.handleExplorerJoin)
	mux.HandleFunc("/explorer/tools/eml", d.handleExplorerEML)
	mux.HandleFunc("/explorer/tools/eml/save-attachment", d.handleExplorerEMLSaveAtt)
	mux.HandleFunc("/explorer/tools/image-meta", d.handleExplorerImageMeta)
	mux.HandleFunc("/explorer/tools/strip-meta", d.handleExplorerStripMeta)
	mux.HandleFunc("/explorer/tools/diff", d.handleExplorerDiff)
	mux.HandleFunc("/explorer/pdf/inspect", d.handleExplorerPDFInspect)
	mux.HandleFunc("/explorer/pdf/rotate", d.handleExplorerPDFRotate)
	mux.HandleFunc("/explorer/pdf/split", d.handleExplorerPDFSplit)
	mux.HandleFunc("/explorer/pdf/merge", d.handleExplorerPDFMerge)
	mux.HandleFunc("/explorer/audio/meta", d.handleExplorerAudioMeta)
	mux.HandleFunc("/explorer/ebook/epub", d.handleExplorerReadEPUB)
	mux.HandleFunc("/explorer/ebook/cbz", d.handleExplorerListCBZ)
	mux.HandleFunc("/explorer/ebook/cbz/page", d.handleExplorerCBZPage)
	mux.HandleFunc("/explorer/docs/odt", d.handleExplorerReadODT)
	mux.HandleFunc("/explorer/docs/odp", d.handleExplorerReadODP)
	mux.HandleFunc("/explorer/docs/rtf", d.handleExplorerReadRTF)
	mux.HandleFunc("/explorer/docs/xps", d.handleExplorerReadXPS)
	mux.HandleFunc("/explorer/docs/legacy", d.handleExplorerReadLegacyDoc)
	mux.HandleFunc("/explorer/packs", d.handleExplorerPacksList)
	mux.HandleFunc("/explorer/packs/file", d.handleExplorerPacksFile)

	// Compartir carpetas (H3 y H4) + generador QR (H3-02, H8-02)
	mux.HandleFunc("/share/scan", d.handleShareScan)
	mux.HandleFunc("/share/create", d.handleShareCreate)
	mux.HandleFunc("/share/list", d.handleShareList)
	mux.HandleFunc("/share/presenter", d.handleSharePresenter)
	mux.HandleFunc("/share/kick", d.handleShareKick)
	mux.HandleFunc("/share/close", d.handleShareClose)
	mux.HandleFunc("/share/close-all", d.handleShareCloseAll)
	mux.HandleFunc("/share/history", d.handleShareHistory)
	mux.HandleFunc("/share/history/restore", d.handleShareHistoryRestore)
	mux.HandleFunc("/share/tunnel/start", d.handleShareTunnelStart)
	mux.HandleFunc("/share/tunnel/stop", d.handleShareTunnelStop)
	mux.HandleFunc("/share/tunnel/status", d.handleShareTunnelStatus)
	mux.HandleFunc("/qr", d.handleQR)
}

func (d *Daemon) openExplorer(root string) (*explorer.Store, error) {
	abs, err := filepath.Abs(strings.TrimSpace(root))
	if err != nil {
		return nil, err
	}
	sum := sha256.Sum256([]byte(abs))
	metaDir := filepath.Join(d.stateDir, "explorer-meta", hex.EncodeToString(sum[:8]))
	return explorer.Open(explorer.Options{Root: abs, MetaDir: metaDir})
}

func writeExplorerStatus(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, explorer.ErrOutsideRoot):
		writeJSON(w, http.StatusForbidden, map[string]any{"error": err.Error()})
	case errors.Is(err, explorer.ErrNotFound):
		writeJSON(w, http.StatusNotFound, map[string]any{"error": err.Error()})
	case errors.Is(err, explorer.ErrConflict), errors.Is(err, explorer.ErrVersionConflict):
		writeJSON(w, http.StatusConflict, map[string]any{"error": err.Error(), "code": "conflict"})
	case errors.Is(err, explorer.ErrUnsupportedPDF):
		writeJSON(w, http.StatusUnprocessableEntity, map[string]any{"error": err.Error(), "code": "unsupported_pdf"})
	case errors.Is(err, explorer.ErrFormulaProtected):
		writeJSON(w, http.StatusUnprocessableEntity, map[string]any{"error": err.Error(), "code": "formula_protected"})
	default:
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": err.Error(), "code": "bad_request"})
	}
}
