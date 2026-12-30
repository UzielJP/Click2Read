package daemon

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"image"
	"image/color"
	"image/jpeg"
	"image/png"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"click2read/internal/packs"
)

// allExplorerShareEndpoints lista los endpoints protegidos del bloque explorador,
// compartir en vivo, puente LibreOffice, herramientas batch/etiquetas, Yjs relay,
// multiusuario/TOTP y gestor de packs firmados Ed25519 (todos bajo d.auth(mux)).
var allExplorerShareEndpoints = []struct {
	method string
	path   string
}{
	{http.MethodGet, "/explorer/list"},
	{http.MethodGet, "/explorer/search"},
	{http.MethodGet, "/explorer/stat"},
	{http.MethodGet, "/explorer/folder-size"},
	{http.MethodGet, "/explorer/file"},
	{http.MethodPost, "/explorer/media-cookie"},
	{http.MethodPost, "/explorer/mkdir"},
	{http.MethodPost, "/explorer/copy"},
	{http.MethodPost, "/explorer/move"},
	{http.MethodPost, "/explorer/rename"},
	{http.MethodPost, "/explorer/trash"},
	{http.MethodPost, "/explorer/trash/restore"},
	{http.MethodPost, "/explorer/trash/purge"},
	{http.MethodPost, "/explorer/trash/purge-all"},
	{http.MethodPost, "/explorer/save"},
	{http.MethodPost, "/explorer/save-binary"},
	{http.MethodGet, "/explorer/history"},
	{http.MethodPost, "/explorer/history/restore"},
	{http.MethodGet, "/explorer/archive/list"},
	{http.MethodPost, "/explorer/archive/extract"},
	{http.MethodPost, "/explorer/archive/create"},
	{http.MethodGet, "/explorer/ooxml/xlsx"},
	{http.MethodPost, "/explorer/ooxml/xlsx/edit"},
	{http.MethodGet, "/explorer/ooxml/docx"},
	{http.MethodPost, "/explorer/ooxml/docx/edit"},
	{http.MethodGet, "/explorer/ooxml/pptx"},
	{http.MethodPost, "/explorer/ooxml/pptx/edit"},
	{http.MethodGet, "/explorer/tools/hash"},
	{http.MethodPost, "/explorer/tools/split"},
	{http.MethodPost, "/explorer/tools/join"},
	{http.MethodGet, "/explorer/tools/eml"},
	{http.MethodPost, "/explorer/tools/eml/save-attachment"},
	{http.MethodGet, "/explorer/tools/image-meta"},
	{http.MethodPost, "/explorer/tools/strip-meta"},
	{http.MethodPost, "/explorer/tools/diff"},
	{http.MethodPost, "/explorer/tools/batch-rename/preview"},
	{http.MethodPost, "/explorer/tools/batch-rename/apply"},
	{http.MethodPost, "/explorer/tools/batch-rename/undo"},
	{http.MethodGet, "/explorer/tools/duplicates"},
	{http.MethodGet, "/explorer/tags"},
	{http.MethodGet, "/explorer/pdf/inspect"},
	{http.MethodPost, "/explorer/pdf/rotate"},
	{http.MethodPost, "/explorer/pdf/split"},
	{http.MethodPost, "/explorer/pdf/merge"},
	{http.MethodGet, "/explorer/audio/meta"},
	{http.MethodGet, "/explorer/ebook/epub"},
	{http.MethodGet, "/explorer/ebook/cbz"},
	{http.MethodGet, "/explorer/ebook/cbz/page"},
	{http.MethodGet, "/explorer/docs/odt"},
	{http.MethodGet, "/explorer/docs/odp"},
	{http.MethodGet, "/explorer/docs/rtf"},
	{http.MethodGet, "/explorer/docs/xps"},
	{http.MethodGet, "/explorer/docs/legacy"},
	{http.MethodGet, "/explorer/docs/office-capabilities"},
	{http.MethodGet, "/explorer/docs/office-pdf"},
	{http.MethodGet, "/share/scan"},
	{http.MethodPost, "/share/create"},
	{http.MethodGet, "/share/list"},
	{http.MethodPost, "/share/presenter"},
	{http.MethodPost, "/share/kick"},
	{http.MethodPost, "/share/close"},
	{http.MethodPost, "/share/close-all"},
	{http.MethodGet, "/share/history"},
	{http.MethodPost, "/share/history/restore"},
	{http.MethodPost, "/share/tunnel/start"},
	{http.MethodPost, "/share/tunnel/stop"},
	{http.MethodGet, "/share/tunnel/status"},
	{http.MethodGet, "/share/live/state"},
	{http.MethodGet, "/share/live/poll"},
	{http.MethodPost, "/share/laser"},
	{http.MethodPost, "/share/remote/token"},
	{http.MethodGet, "/share/remote/qr"},
	{http.MethodPost, "/share/remote/revoke"},
	{http.MethodPost, "/share/watchparty"},
	{http.MethodGet, "/share/inbox/list"},
	{http.MethodPost, "/share/inbox/approve"},
	{http.MethodPost, "/share/inbox/reject"},
	{http.MethodGet, "/share/polls"},
	{http.MethodPost, "/share/polls/create"},
	{http.MethodPost, "/share/polls/close"},
	{http.MethodPost, "/yjs/update"},
	{http.MethodGet, "/yjs/updates"},
	{http.MethodGet, "/yjs/docs"},
	{http.MethodPost, "/share/yjs/update"},
	{http.MethodGet, "/share/yjs/updates"},
	{http.MethodGet, "/share/yjs/docs"},
	{http.MethodGet, "/packs/catalog"},
	{http.MethodPost, "/packs/toggle"},
	{http.MethodPost, "/packs/import-zip"},
	{http.MethodPost, "/packs/install"},
	{http.MethodPost, "/packs/rollback"},
	{http.MethodPost, "/packs/uninstall"},
	{http.MethodGet, "/packs/serve/ocr-studio/tesseract.min.js"},
	{http.MethodGet, "/packs/ffmpeg/status"},
	{http.MethodPost, "/packs/ffmpeg/run"},
	{http.MethodGet, "/qr"},
	{http.MethodPost, "/inspect"},
	{http.MethodGet, "/templates"},
	{http.MethodPost, "/scaffold"},
	{http.MethodPost, "/prepare"},
}

func TestDaemonAll56ExplorerShareEndpointsRejectWithoutToken(t *testing.T) {
	if len(allExplorerShareEndpoints) != 100 {
		t.Fatalf("esperaba 100 endpoints en la tabla, hay %d", len(allExplorerShareEndpoints))
	}
	d := &Daemon{token: "secreto-valido-12345"}
	h := d.api()

	for _, ep := range allExplorerShareEndpoints {
		t.Run("sin_token_"+ep.path, func(t *testing.T) {
			req := httptest.NewRequest(ep.method, "http://127.0.0.1:43210"+ep.path, strings.NewReader("{}"))
			rec := httptest.NewRecorder()
			h.ServeHTTP(rec, req)
			if rec.Code != http.StatusUnauthorized {
				t.Fatalf("%s %s sin token devolvió %d, esperaba 401", ep.method, ep.path, rec.Code)
			}
		})
		t.Run("token_invalido_"+ep.path, func(t *testing.T) {
			req := httptest.NewRequest(ep.method, "http://127.0.0.1:43210"+ep.path, strings.NewReader("{}"))
			req.Header.Set("X-Click2Read-Token", "token-erroneo")
			rec := httptest.NewRecorder()
			h.ServeHTTP(rec, req)
			if rec.Code != http.StatusUnauthorized {
				t.Fatalf("%s %s con token erróneo devolvió %d, esperaba 401", ep.method, ep.path, rec.Code)
			}
		})
	}
}

func TestDaemonBlocksForeignOriginAndHostOnWrites(t *testing.T) {
	d := &Daemon{token: "tok-local-seguro"}
	h := d.api()

	writePaths := []string{
		"/explorer/save",
		"/explorer/mkdir",
		"/explorer/trash",
		"/explorer/rename",
		"/explorer/tools/batch-rename/preview",
		"/explorer/tools/batch-rename/apply",
		"/explorer/tools/batch-rename/undo",
		"/explorer/tags",
		"/share/create",
		"/share/tunnel/start",
		"/share/laser",
		"/share/remote/token",
		"/share/watchparty",
		"/share/inbox/approve",
		"/share/polls/create",
		"/yjs/update",
		"/sites/users/add",
		"/sites/users/totp/enable",
		"/packs/toggle",
		"/packs/install",
		"/packs/import-zip",
		"/packs/rollback",
		"/packs/uninstall",
		"/packs/ffmpeg/run",
		"/publish",
	}
	badOrigins := []string{
		"https://evil.example",
		"http://atacante.local:8080",
		"null",
		"javascript://127.0.0.1",
		"file://",
	}
	for _, p := range writePaths {
		for _, orig := range badOrigins {
			req := httptest.NewRequest(http.MethodPost, "http://127.0.0.1:43210"+p, strings.NewReader("{}"))
			req.Header.Set("X-Click2Read-Token", d.token)
			req.Header.Set("Origin", orig)
			rec := httptest.NewRecorder()
			h.ServeHTTP(rec, req)
			if rec.Code != http.StatusForbidden {
				t.Fatalf("POST %s con Origin=%q devolvió %d, esperaba 403", p, orig, rec.Code)
			}
		}
	}

	badHosts := []string{"evil.example:43210", "192.168.1.99:43210", "0.0.0.0:43210", "127.0.0.1.evil.test:80"}
	for _, host := range badHosts {
		req := httptest.NewRequest(http.MethodPost, "http://127.0.0.1:43210/explorer/save", strings.NewReader("{}"))
		req.Host = host
		req.Header.Set("X-Click2Read-Token", d.token)
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusForbidden {
			t.Fatalf("POST /explorer/save con Host=%q devolvió %d, esperaba 403", host, rec.Code)
		}
	}

	// Un Origin loopback válido con token válido sí pasa la barrera de seguridad.
	reqOK := httptest.NewRequest(http.MethodGet, "http://127.0.0.1:43210/health", nil)
	reqOK.Header.Set("X-Click2Read-Token", d.token)
	reqOK.Header.Set("Origin", "http://127.0.0.1:51234")
	recOK := httptest.NewRecorder()
	h.ServeHTTP(recOK, reqOK)
	if recOK.Code != http.StatusOK || recOK.Header().Get("Access-Control-Allow-Origin") != "http://127.0.0.1:51234" {
		t.Fatalf("GET /health con Origin loopback válido devolvió %d (ACAO=%q)", recOK.Code, recOK.Header().Get("Access-Control-Allow-Origin"))
	}

	// Preflight OPTIONS entre puertos loopback (reconexión Android WebView) devuelve 204;
	// desde un origen externo sigue bloqueado con 403.
	reqOptOK := httptest.NewRequest(http.MethodOptions, "http://127.0.0.1:43210/explorer/list", nil)
	reqOptOK.Header.Set("Origin", "http://127.0.0.1:51234")
	recOptOK := httptest.NewRecorder()
	h.ServeHTTP(recOptOK, reqOptOK)
	if recOptOK.Code != http.StatusNoContent {
		t.Fatalf("OPTIONS loopback devolvió %d, esperaba 204", recOptOK.Code)
	}
	reqOptBad := httptest.NewRequest(http.MethodOptions, "http://127.0.0.1:43210/explorer/list", nil)
	reqOptBad.Header.Set("Origin", "https://evil.example")
	recOptBad := httptest.NewRecorder()
	h.ServeHTTP(recOptBad, reqOptBad)
	if recOptBad.Code != http.StatusForbidden {
		t.Fatalf("OPTIONS origen ajeno devolvió %d, esperaba 403", recOptBad.Code)
	}
}

func TestDaemonExplorerFileThumbnailDownscalesImage(t *testing.T) {
	dir := t.TempDir()
	img := image.NewRGBA(image.Rect(0, 0, 800, 600))
	for y := 0; y < 600; y++ {
		for x := 0; x < 800; x++ {
			img.Set(x, y, color.RGBA{R: 30, G: 140, B: 220, A: 255})
		}
	}
	var pngBuf bytes.Buffer
	if err := png.Encode(&pngBuf, img); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "foto.png"), pngBuf.Bytes(), 0o644); err != nil {
		t.Fatal(err)
	}

	d := &Daemon{token: "tok-thumb", stateDir: t.TempDir()}
	h := d.api()

	u := "http://127.0.0.1:43210/explorer/file?root=" + url.QueryEscape(dir) + "&path=foto.png&thumb=1"
	req := httptest.NewRequest(http.MethodGet, u, nil)
	req.Header.Set("X-Click2Read-Token", d.token)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK || rec.Header().Get("Content-Type") != "image/jpeg" {
		t.Fatalf("GET thumb=1 code=%d ct=%q", rec.Code, rec.Header().Get("Content-Type"))
	}
	decoded, err := jpeg.Decode(bytes.NewReader(rec.Body.Bytes()))
	if err != nil {
		t.Fatalf("miniatura JPEG inválida: %v", err)
	}
	b := decoded.Bounds()
	if b.Dx() > thumbMaxEdge || b.Dy() > thumbMaxEdge || b.Dx() != 160 || b.Dy() != 120 {
		t.Fatalf("dimensiones inesperadas de miniatura: %dx%d (esperaba 160x120)", b.Dx(), b.Dy())
	}
}

func TestDaemonOptionalPacksEndpointsRequireTokenAndServeVerifiedOnly(t *testing.T) {
	stateDir := t.TempDir()
	d := &Daemon{token: "tok-packs-click2read", stateDir: stateDir}
	h := d.api()

	// 1. Sin token ambos endpoints rechazan con 401.
	for _, p := range []string{"/explorer/packs", "/explorer/packs/file?id=ocr-studio&path=tesseract.min.js"} {
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "http://127.0.0.1:43210"+p, nil))
		if rec.Code != http.StatusUnauthorized {
			t.Fatalf("GET %s sin token dio %d, esperaba 401", p, rec.Code)
		}
	}

	// 2. Con X-Click2Read-Token devuelve los 8 paquetes pesados oficiales en orden.
	reqList := httptest.NewRequest(http.MethodGet, "http://127.0.0.1:43210/explorer/packs", nil)
	reqList.Header.Set("X-Click2Read-Token", d.token)
	recList := httptest.NewRecorder()
	h.ServeHTTP(recList, reqList)
	if recList.Code != http.StatusOK {
		t.Fatalf("GET /explorer/packs dio %d (%s)", recList.Code, recList.Body.String())
	}
	var listed struct {
		Packs []packs.PackStatus `json:"packs"`
	}
	if err := json.Unmarshal(recList.Body.Bytes(), &listed); err != nil || len(listed.Packs) != 7 {
		t.Fatalf("respuesta /explorer/packs inesperada: err=%v len=%d", err, len(listed.Packs))
	}

	// 3. Instalar un paquete ocr-studio firmado con Ed25519 en bundledDir (H-1) y verificar gating deshabilitado -> habilitado -> alterado.
	pub, priv, err := packs.GenerateSigningKeyPair()
	if err != nil {
		t.Fatal(err)
	}
	bundledDir := filepath.Join(t.TempDir(), "packs")
	spec := listed.Packs[0].OfficialPackSpec
	packDir := filepath.Join(bundledDir, spec.ID+"@"+spec.PinnedVersion)
	if err := os.MkdirAll(packDir, 0o755); err != nil {
		t.Fatal(err)
	}
	d.opts.PacksPublicKey = pub
	d.opts.PacksBundledDir = bundledDir
	d.packsMgr = nil
	jsBody := []byte("export const ocrSmoke = '5.1.1';\n")
	if err := os.WriteFile(filepath.Join(packDir, spec.EntryFile), jsBody, 0o644); err != nil {
		t.Fatal(err)
	}
	sum := sha256.Sum256(jsBody)
	_, manifestRaw, err := packs.SignManifest(packs.Manifest{
		ID:          spec.ID,
		Version:     spec.PinnedVersion,
		License:     spec.License,
		Attribution: spec.Attribution,
		Optional:    true,
		MinEngine:   "1.0.0",
		EntryFile:   spec.EntryFile,
		Files:       []packs.FileDigest{{Path: spec.EntryFile, SHA256: hex.EncodeToString(sum[:]), Size: int64(len(jsBody))}},
	}, priv)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(packDir, "manifest.json"), manifestRaw, 0o644); err != nil {
		t.Fatal(err)
	}

	reqFile := httptest.NewRequest(http.MethodGet, "http://127.0.0.1:43210/explorer/packs/file?id=ocr-studio&path=tesseract.min.js", nil)
	reqFile.Header.Set("X-Click2Read-Token", d.token)

	// Deshabilitado -> 403 pack_disabled (H-1).
	recDisabled := httptest.NewRecorder()
	h.ServeHTTP(recDisabled, reqFile)
	if recDisabled.Code != http.StatusForbidden {
		t.Fatalf("GET /explorer/packs/file deshabilitado debía devolver 403, obtuve %d: %s", recDisabled.Code, recDisabled.Body.String())
	}

	// Habilitar vía POST /packs/toggle -> 200 + nosniff + CSP estricta.
	togBody, _ := json.Marshal(map[string]any{"id": spec.ID, "enabled": true})
	reqTog := httptest.NewRequest(http.MethodPost, "http://127.0.0.1:43210/packs/toggle", bytes.NewReader(togBody))
	reqTog.Header.Set("X-Click2Read-Token", d.token)
	recTog := httptest.NewRecorder()
	h.ServeHTTP(recTog, reqTog)
	if recTog.Code != http.StatusOK {
		t.Fatalf("POST /packs/toggle dio %d: %s", recTog.Code, recTog.Body.String())
	}

	recFile := httptest.NewRecorder()
	h.ServeHTTP(recFile, reqFile)
	if recFile.Code != http.StatusOK || recFile.Header().Get("X-Content-Type-Options") != "nosniff" || recFile.Header().Get("Content-Security-Policy") == "" || !strings.Contains(recFile.Body.String(), "ocrSmoke") {
		t.Fatalf("GET /explorer/packs/file verificado falló: code=%d hdr=%q body=%q", recFile.Code, recFile.Header().Get("X-Content-Type-Options"), recFile.Body.String())
	}

	// 4. Si se altera el archivo en disco, el demonio bloquea inmediatamente con 403.
	_ = os.WriteFile(filepath.Join(packDir, spec.EntryFile), []byte("alterado"), 0o644)
	recTamper := httptest.NewRecorder()
	h.ServeHTTP(recTamper, reqFile)
	if recTamper.Code != http.StatusForbidden {
		t.Fatalf("GET /explorer/packs/file alterado debía devolver 403, obtuve %d", recTamper.Code)
	}
}

func TestDaemonSharedVendorServesLoopbackWorkersAndBlocksTraversalAndForeignOrigin(t *testing.T) {
	vendorDir := t.TempDir()
	wasmBody := []byte{0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00}
	if err := os.WriteFile(filepath.Join(vendorDir, "libarchive.wasm"), wasmBody, 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(vendorDir, "worker-bundle.js"), []byte("export const ok = true;\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	fontsDir := filepath.Join(vendorDir, "fonts")
	if err := os.MkdirAll(filepath.Join(fontsDir, "nested"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(fontsDir, "test-metric.woff2"), []byte("wOF2test"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(fontsDir, "evil.js"), []byte("alert(1)"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(fontsDir, "nested", "a.woff2"), []byte("wOF2nested"), 0o644); err != nil {
		t.Fatal(err)
	}
	t.Setenv("CLICK2READ_TEMPLATE_VENDOR_DIR", vendorDir)

	d := &Daemon{token: "tok-vendor-loopback", stateDir: t.TempDir()}
	h := d.api()

	// GET sin token desde loopback sirve WASM/JS/woff2 con MIME correcto y CORP/CORS.
	reqWasm := httptest.NewRequest(http.MethodGet, "http://127.0.0.1:43210/shared/vendor/libarchive.wasm", nil)
	recWasm := httptest.NewRecorder()
	h.ServeHTTP(recWasm, reqWasm)
	if recWasm.Code != http.StatusOK || recWasm.Header().Get("Content-Type") != "application/wasm" {
		t.Fatalf("GET /shared/vendor/libarchive.wasm dio %d ct=%q", recWasm.Code, recWasm.Header().Get("Content-Type"))
	}
	if recWasm.Header().Get("X-Content-Type-Options") != "nosniff" || recWasm.Header().Get("Cross-Origin-Resource-Policy") != "cross-origin" {
		t.Fatalf("faltan cabeceras de seguridad en /shared/vendor/: %+v", recWasm.Header())
	}

	reqJS := httptest.NewRequest(http.MethodGet, "http://127.0.0.1:43210/shared/vendor/worker-bundle.js", nil)
	recJS := httptest.NewRecorder()
	h.ServeHTTP(recJS, reqJS)
	if recJS.Code != http.StatusOK || !strings.Contains(recJS.Header().Get("Content-Type"), "application/javascript") {
		t.Fatalf("GET /shared/vendor/worker-bundle.js dio %d ct=%q", recJS.Code, recJS.Header().Get("Content-Type"))
	}

	reqFont := httptest.NewRequest(http.MethodGet, "http://127.0.0.1:43210/shared/vendor/fonts/test-metric.woff2", nil)
	recFont := httptest.NewRecorder()
	h.ServeHTTP(recFont, reqFont)
	if recFont.Code != http.StatusOK || recFont.Header().Get("Content-Type") != "font/woff2" {
		t.Fatalf("GET /shared/vendor/fonts/test-metric.woff2 dio %d ct=%q", recFont.Code, recFont.Header().Get("Content-Type"))
	}
	if recFont.Header().Get("X-Content-Type-Options") != "nosniff" || recFont.Header().Get("Cross-Origin-Resource-Policy") != "cross-origin" {
		t.Fatalf("faltan cabeceras de seguridad en /shared/vendor/fonts/: %+v", recFont.Header())
	}

	// GET con Origin ajeno o Host ajeno se bloquea con 403.
	reqBadOrigin := httptest.NewRequest(http.MethodGet, "http://127.0.0.1:43210/shared/vendor/worker-bundle.js", nil)
	reqBadOrigin.Header.Set("Origin", "https://evil.example")
	recBadOrigin := httptest.NewRecorder()
	h.ServeHTTP(recBadOrigin, reqBadOrigin)
	if recBadOrigin.Code != http.StatusForbidden {
		t.Fatalf("Origin ajeno en /shared/vendor/ debía dar 403, dio %d", recBadOrigin.Code)
	}

	reqBadHost := httptest.NewRequest(http.MethodGet, "http://evil.example:43210/shared/vendor/worker-bundle.js", nil)
	recBadHost := httptest.NewRecorder()
	h.ServeHTTP(recBadHost, reqBadHost)
	if recBadHost.Code != http.StatusForbidden {
		t.Fatalf("Host ajeno en /shared/vendor/ debía dar 403, dio %d", recBadHost.Code)
	}

	// Traversal, subdirectorios arbitrarios y extensiones no permitidas bajo fonts/ se rechazan.
	for _, bad := range []string{
		"/shared/vendor/../secret.txt",
		"/shared/vendor/%2e%2e/secret.txt",
		"/shared/vendor/fonts/../secret.txt",
		"/shared/vendor/fonts/evil.js",
		"/shared/vendor/fonts/nested/a.woff2",
		"/shared/vendor/sub/a.js",
		"/shared/vendor/a%5cb.js",
	} {
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "http://127.0.0.1:43210"+bad, nil))
		if rec.Code == http.StatusOK {
			t.Fatalf("traversal %q no debía devolver 200", bad)
		}
	}

	// Favicon devuelve 204 sin token.
	recFav := httptest.NewRecorder()
	h.ServeHTTP(recFav, httptest.NewRequest(http.MethodGet, "http://127.0.0.1:43210/favicon.ico", nil))
	if recFav.Code != http.StatusNoContent {
		t.Fatalf("GET /favicon.ico dio %d, esperaba 204", recFav.Code)
	}
}

func TestDaemonMediaCookieAllowsSameOriginVideoRangeAndBlocksCrossSite(t *testing.T) {
	dir := t.TempDir()
	data := []byte("0123456789ABCDEF0123456789ABCDEF")
	if err := os.WriteFile(filepath.Join(dir, "clip.mp4"), data, 0o644); err != nil {
		t.Fatal(err)
	}
	d := &Daemon{token: "tok-media-range", stateDir: t.TempDir()}
	h := d.api()

	fileURL := "http://127.0.0.1:43210/explorer/file?root=" + url.QueryEscape(dir) + "&path=clip.mp4"

	// Sin token ni cookie -> 401.
	recNoAuth := httptest.NewRecorder()
	h.ServeHTTP(recNoAuth, httptest.NewRequest(http.MethodGet, fileURL, nil))
	if recNoAuth.Code != http.StatusUnauthorized {
		t.Fatalf("GET sin cookie debía dar 401, dio %d", recNoAuth.Code)
	}

	// Emitir cookie HttpOnly SameSite=Strict mediante POST autenticado.
	reqCookie := httptest.NewRequest(http.MethodPost, "http://127.0.0.1:43210/explorer/media-cookie", nil)
	reqCookie.Header.Set("X-Click2Read-Token", d.token)
	recCookie := httptest.NewRecorder()
	h.ServeHTTP(recCookie, reqCookie)
	if recCookie.Code != http.StatusOK {
		t.Fatalf("POST /explorer/media-cookie dio %d", recCookie.Code)
	}
	cookies := recCookie.Result().Cookies()
	if len(cookies) == 0 || cookies[0].Name != "click2read_media_tok" || !cookies[0].HttpOnly {
		t.Fatalf("cookie click2read_media_tok ausente o sin HttpOnly: %+v", cookies)
	}

	// GET Range con cookie same-origin -> 206 Partial Content + ETag + CORP cross-origin.
	reqRange := httptest.NewRequest(http.MethodGet, fileURL, nil)
	reqRange.AddCookie(cookies[0])
	reqRange.Header.Set("Range", "bytes=10-15")
	reqRange.Header.Set("Sec-Fetch-Site", "same-origin")
	recRange := httptest.NewRecorder()
	h.ServeHTTP(recRange, reqRange)
	if recRange.Code != http.StatusPartialContent || recRange.Body.String() != "ABCDEF" {
		t.Fatalf("Range con cookie falló: code=%d body=%q", recRange.Code, recRange.Body.String())
	}
	if recRange.Header().Get("ETag") == "" || recRange.Header().Get("Cross-Origin-Resource-Policy") != "cross-origin" {
		t.Fatalf("faltan cabeceras de media/preview: %+v", recRange.Header())
	}
	if strings.Contains(recRange.Header().Get("Cache-Control"), "no-store") {
		t.Fatalf("Cache-Control no debe usar no-store para video: %q", recRange.Header().Get("Cache-Control"))
	}

	// Sec-Fetch-Site: cross-site con cookie -> 403 bloqueado.
	reqCross := httptest.NewRequest(http.MethodGet, fileURL, nil)
	reqCross.AddCookie(cookies[0])
	reqCross.Header.Set("Sec-Fetch-Site", "cross-site")
	recCross := httptest.NewRecorder()
	h.ServeHTTP(recCross, reqCross)
	if recCross.Code != http.StatusForbidden {
		t.Fatalf("cross-site con cookie debía dar 403, dio %d", recCross.Code)
	}

	// H-2: el sub-token click2read_media_tok NO sirve para /status ni /explorer/save (401).
	if cookies[0].Value == d.token {
		t.Fatal("click2read_media_tok no debe contener el token maestro")
	}
	for _, privReq := range []*http.Request{
		httptest.NewRequest(http.MethodGet, "http://127.0.0.1:43210/status", nil),
		httptest.NewRequest(http.MethodPost, "http://127.0.0.1:43210/explorer/save", strings.NewReader(`{}`)),
	} {
		privReq.AddCookie(cookies[0])
		privReq.Header.Set("X-Click2Read-Token", cookies[0].Value)
		recPriv := httptest.NewRecorder()
		h.ServeHTTP(recPriv, privReq)
		if recPriv.Code != http.StatusUnauthorized {
			t.Fatalf("%s %s con click2read_media_tok debía dar 401, dio %d", privReq.Method, privReq.URL.Path, recPriv.Code)
		}
	}
}
