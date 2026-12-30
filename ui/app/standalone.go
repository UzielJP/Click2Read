package app

import (
	"bytes"
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
	"unicode/utf8"
)

// StandaloneSession representa una sesión acotada para abrir un archivo suelto
// recibido por "Abrir con" (Paso 4B-A). La raíz permitida es estrictamente la
// carpeta contenedora y comienza en modo solo lectura (sin acceso al resto del disco).
type StandaloneSession struct {
	ID            string `json:"id"`
	FileName      string `json:"fileName"`
	RelPath       string `json:"relPath"`
	ContainingDir string `json:"containingDir"`
	Size          int64  `json:"size"`
	ModTime       string `json:"modTime"`
	Ext           string `json:"ext"`
	ViewerID      string `json:"viewerId"`
	Executable    bool   `json:"executable,omitempty"`
	ReadOnly      bool   `json:"readOnly"`
	EditConfirmed bool   `json:"editConfirmed,omitempty"`
}

var executableExts = map[string]bool{
	".exe": true, ".bat": true, ".cmd": true, ".com": true, ".msi": true,
	".ps1": true, ".vbs": true, ".vbe": true, ".js.exe": true, ".scr": true,
	".dll": true, ".sh": true, ".appimage": true, ".run": true, ".deb": true,
	".rpm": true, ".dmg": true, ".pkg": true, ".apk.exe": true,
}

var standaloneViewerMap = map[string]string{
	".png": "image", ".jpg": "image", ".jpeg": "image", ".jfif": "image", ".jpe": "image", ".pjpeg": "image", ".webp": "image", ".gif": "image", ".bmp": "image", ".ico": "image", ".avif": "image",
	".heic": "image", ".heif": "image", ".tif": "image", ".tiff": "image", ".psd": "image",
	".txt": "text", ".log": "text", ".js": "text", ".mjs": "text", ".cjs": "text", ".ts": "text", ".tsx": "text", ".jsx": "text",
	".go": "text", ".py": "text", ".css": "text", ".scss": "text", ".less": "text", ".sass": "text", ".styl": "text", ".pcss": "text",
	".xml": "text", ".yml": "text", ".yaml": "text", ".ini": "text", ".cfg": "text", ".conf": "text", ".toml": "text", ".env": "text",
	".sql": "text", ".c": "text", ".h": "text", ".cpp": "text", ".hpp": "text", ".cc": "text", ".cs": "text", ".java": "text",
	".kt": "text", ".kts": "text", ".rs": "text", ".rb": "text", ".php": "text", ".swift": "text", ".dart": "text", ".lua": "text",
	".vue": "text", ".svelte": "text", ".astro": "text", ".prisma": "text", ".gradle": "text", ".properties": "text",
	".graphql": "text", ".gql": "text", ".proto": "text", ".srt": "text", ".vtt": "text", ".ass": "text", ".ssa": "text", ".lrc": "text",
	".m3u": "text", ".m3u8": "text", ".nfo": "text", ".rst": "text", ".adoc": "text", ".asciidoc": "text", ".tex": "text", ".bib": "text",
	".org": "text", ".jsonc": "text", ".json5": "text", ".ndjson": "text", ".tf": "text", ".tfvars": "text", ".hcl": "text",
	".nix": "text", ".zig": "text", ".nim": "text", ".ex": "text", ".exs": "text", ".erl": "text", ".hrl": "text",
	".hs": "text", ".lhs": "text", ".ml": "text", ".mli": "text", ".fs": "text", ".fsx": "text", ".fsi": "text",
	".clj": "text", ".cljs": "text", ".cljc": "text", ".edn": "text", ".scala": "text", ".sc": "text", ".groovy": "text",
	".r": "text", ".jl": "text", ".m": "text", ".mm": "text", ".pl": "text", ".pm": "text",
	".pas": "text", ".pp": "text", ".f90": "text", ".f95": "text", ".f03": "text", ".asm": "text", ".s": "text", ".nasm": "text",
	".wat": "text", ".v": "text", ".sv": "text", ".vhd": "text", ".vhdl": "text", ".sol": "text",
	".wgsl": "text", ".glsl": "text", ".vert": "text", ".frag": "text", ".hlsl": "text", ".metal": "text",
	".cu": "text", ".cuh": "text", ".ino": "text", ".vb": "text", ".vbs": "text", ".ps1": "text", ".psm1": "text", ".psd1": "text",
	".sh": "text", ".bash": "text", ".zsh": "text", ".fish": "text", ".awk": "text", ".sed": "text",
	".cmake": "text", ".mk": "text", ".make": "text", ".ninja": "text", ".bazel": "text", ".bzl": "text",
	".csproj": "text", ".vbproj": "text", ".fsproj": "text", ".sln": "text", ".xaml": "text", ".plist": "text",
	".editorconfig": "text", ".gitignore": "text", ".gitattributes": "text", ".dockerignore": "text", ".npmrc": "text",
	".htaccess": "text", ".lock": "text", ".mod": "text", ".sum": "text", ".inf": "text", ".reg": "text",
	".bat": "text", ".cmd": "text",
	".mmd": "diagram", ".mermaid": "diagram", ".excalidraw": "diagram",
	".diff": "diff", ".patch": "diff",
	".ipynb": "notebook",
	".md":    "markdown", ".markdown": "markdown", ".mdx": "markdown", ".mdown": "markdown", ".mkd": "markdown", ".rmd": "markdown", ".qmd": "markdown",
	".xps": "xps", ".oxps": "xps",
	".json": "json", ".jsonl": "json",
	".csv": "csv", ".tsv": "csv",
	".pdf": "pdf",
	".mp3": "audio", ".wav": "audio", ".ogg": "audio", ".oga": "audio", ".m4a": "audio", ".m4b": "audio", ".flac": "audio", ".aac": "audio", ".opus": "audio", ".amr": "audio", ".wma": "audio", ".aiff": "audio",
	".mp4": "video", ".m4v": "video", ".webm": "video", ".ogv": "video", ".mov": "video", ".mkv": "video", ".3gp": "video", ".avi": "video", ".wmv": "video",
	".html": "isolated-web", ".htm": "isolated-web", ".svg": "isolated-web",
	".zip": "archive", ".tar": "archive", ".gz": "archive", ".tgz": "archive", ".rar": "archive", ".7z": "archive", ".xz": "archive",
	".apk":  "apk",
	".epub": "epub",
	".cbz":  "cbz", ".cbr": "cbz", ".cb7": "cbz",
	".xlsx": "xlsx", ".xls": "xlsx", ".ods": "xlsx", ".xlsm": "xlsx", ".xlsb": "xlsx", ".fods": "xlsx",
	".docx": "docx", ".docm": "docx", ".dotx": "docx",
	".pptx": "pptx", ".pptm": "pptx", ".ppsx": "pptx", ".potx": "pptx", ".ppt": "pptx", ".pps": "pptx", ".pot": "pptx",
	".odt": "odt",
	".odp": "odp",
	".rtf": "rtf",
	".pub": "legacy-office", ".doc": "legacy-office",
	".glb": "model3d", ".gltf": "model3d", ".stl": "model3d", ".obj": "model3d",
	".sqlite": "sqlite", ".sqlite3": "sqlite", ".db": "sqlite",
	".vcf": "contact-cal", ".ics": "contact-cal",
	".eml": "eml",
	".ttf": "font", ".otf": "font", ".woff": "font", ".woff2": "font",
	".gpx": "gpx",
}

var standaloneExactTextNames = map[string]bool{
	"readme": true, "license": true, "notice": true, "makefile": true,
	"dockerfile": true, "containerfile": true, "jenkinsfile": true,
	"vagrantfile": true, "procfile": true, "gemfile": true, "rakefile": true,
	"brewfile": true, "justfile": true, "taskfile": true, "changelog": true,
	"contributing": true, "authors": true, "codeowners": true,
	".prettierrc": true, ".eslintrc": true, ".babelrc": true,
	".editorconfig": true, ".gitignore": true, ".gitattributes": true,
	".dockerignore": true, ".npmrc": true, ".htaccess": true,
}

func isStandaloneLikelyUTF8Text(sample []byte) bool {
	if len(sample) == 0 {
		return false
	}
	ctrl := 0
	for _, b := range sample {
		if b == 0 {
			return false
		}
		if b < 32 && b != '\t' && b != '\n' && b != '\r' && b != '\f' {
			ctrl++
		}
	}
	if ctrl*10 >= len(sample) {
		return false
	}
	// Tolerar secuencia UTF-8 truncada al final del búfer de 4 KB.
	for trim := 0; trim < 4 && len(sample)-trim > 0; trim++ {
		if utf8.Valid(sample[:len(sample)-trim]) {
			return true
		}
	}
	return false
}

func sniffStandaloneTextViewer(absPath string, size int64) string {
	if size <= 0 || size > 2<<20 {
		return ""
	}
	f, err := os.Open(absPath)
	if err != nil {
		return ""
	}
	defer f.Close()
	buf := make([]byte, 4096)
	n, err := io.ReadFull(f, buf)
	if err != nil && !errors.Is(err, io.EOF) && !errors.Is(err, io.ErrUnexpectedEOF) {
		return ""
	}
	sample := buf[:n]
	if !isStandaloneLikelyUTF8Text(sample) {
		return ""
	}
	head := strings.TrimSpace(string(sample))
	if strings.HasPrefix(head, "---\n") || strings.HasPrefix(head, "# ") || strings.HasPrefix(head, "## ") {
		return "markdown"
	}
	return "text"
}

// IsExecutableExt devuelve true si la extensión corresponde a un archivo ejecutable
// que solo puede inspeccionarse como metadatos (nunca ejecutarse).
func IsExecutableExt(name string) bool {
	ext := strings.ToLower(filepath.Ext(strings.TrimSpace(name)))
	return executableExts[ext]
}

// ParseOpenArgs normaliza los argumentos de archivo pasados por CLI / "Abrir con"
// (espacios, Unicode, rutas UNC, rutas largas \\?\, comillas) descartando entradas
// vacías, flags o con bytes NUL y eliminando duplicados.
func ParseOpenArgs(args []string) []string {
	seen := map[string]bool{}
	out := make([]string, 0, len(args))
	for _, raw := range args {
		if strings.ContainsRune(raw, 0) {
			continue
		}
		s := cleanUserPath(raw)
		if s == "" || strings.HasPrefix(s, "-") {
			continue
		}
		// Soportar prefijo de ruta larga Windows \\?\ manteniendo UNC \\?\UNC\...
		if strings.HasPrefix(s, `\\?\UNC\`) {
			s = `\\` + strings.TrimPrefix(s, `\\?\UNC\`)
		} else if strings.HasPrefix(s, `\\?\`) {
			s = strings.TrimPrefix(s, `\\?\`)
		}
		if !seen[s] {
			seen[s] = true
			out = append(out, s)
		}
	}
	return out
}

type standaloneStore struct {
	mu       sync.Mutex
	sessions map[string]*StandaloneSession
	order    []string
}

func newStandaloneStore() *standaloneStore {
	return &standaloneStore{sessions: map[string]*StandaloneSession{}}
}

// OpenStandaloneFile abre una sesión de archivo suelto restringida a su carpeta
// contenedora en modo solo lectura (Paso 4B-A). Nunca ejecuta el archivo.
func (s *Server) OpenStandaloneFile(rawPath string) (StandaloneSession, error) {
	parsed := ParseOpenArgs([]string{rawPath})
	if len(parsed) == 0 {
		return StandaloneSession{}, errors.New("ruta de archivo inválida")
	}
	abs, err := filepath.Abs(parsed[0])
	if err != nil {
		return StandaloneSession{}, fmt.Errorf("ruta inválida: %w", err)
	}
	resolved, err := filepath.EvalSymlinks(abs)
	if err != nil {
		return StandaloneSession{}, fmt.Errorf("no se puede acceder al archivo: %w", err)
	}
	fi, err := os.Stat(resolved)
	if err != nil {
		return StandaloneSession{}, err
	}
	if fi.IsDir() {
		return StandaloneSession{}, errors.New("la ruta indicada es una carpeta, no un archivo suelto")
	}

	dir := filepath.Dir(resolved)
	name := filepath.Base(resolved)
	ext := strings.ToLower(filepath.Ext(name))
	execFlag := IsExecutableExt(name)
	viewerID := standaloneViewerMap[ext]
	if !execFlag && viewerID == "" {
		lowerName := strings.ToLower(name)
		if standaloneExactTextNames[lowerName] || strings.HasPrefix(lowerName, ".env") {
			viewerID = "text"
		} else if guessed := sniffStandaloneTextViewer(resolved, fi.Size()); guessed != "" {
			viewerID = guessed
		}
	}
	if execFlag || viewerID == "" {
		viewerID = "unsupported"
	}

	idBytes := make([]byte, 8)
	_, _ = rand.Read(idBytes)
	sess := &StandaloneSession{
		ID:            "solo-" + hex.EncodeToString(idBytes),
		FileName:      name,
		RelPath:       name,
		ContainingDir: dir,
		Size:          fi.Size(),
		ModTime:       fi.ModTime().UTC().Format(time.RFC3339),
		Ext:           ext,
		ViewerID:      viewerID,
		Executable:    execFlag,
		ReadOnly:      true,
		EditConfirmed: false,
	}
	s.standalone.mu.Lock()
	s.standalone.sessions[sess.ID] = sess
	s.standalone.order = append(s.standalone.order, sess.ID)
	s.standalone.mu.Unlock()
	return *sess, nil
}

// ResolveStandalonePath valida que relPath permanezca estrictamente dentro de la
// carpeta contenedora de la sesión de archivo suelto (cárcel de rutas).
func (s *Server) ResolveStandalonePath(sessionID, relPath string) (string, StandaloneSession, error) {
	s.standalone.mu.Lock()
	sess, ok := s.standalone.sessions[sessionID]
	var copySess StandaloneSession
	if ok {
		copySess = *sess
	}
	s.standalone.mu.Unlock()
	if !ok {
		return "", StandaloneSession{}, errors.New("sesión de archivo suelto no encontrada")
	}
	if strings.ContainsRune(relPath, 0) || strings.HasPrefix(relPath, "/") || strings.HasPrefix(relPath, `\`) {
		return "", copySess, errors.New("ruta fuera de la carpeta contenedora")
	}
	norm := strings.ReplaceAll(strings.TrimSpace(relPath), `\`, "/")
	if norm == "" {
		norm = copySess.RelPath
	}
	if len(norm) >= 2 && norm[1] == ':' {
		return "", copySess, errors.New("ruta fuera de la carpeta contenedora")
	}
	for _, seg := range strings.Split(norm, "/") {
		if seg == ".." || strings.ContainsRune(seg, ':') {
			return "", copySess, errors.New("ruta fuera de la carpeta contenedora")
		}
	}
	candidate := filepath.Join(copySess.ContainingDir, filepath.FromSlash(norm))
	resolved, err := filepath.EvalSymlinks(candidate)
	if err != nil {
		return "", copySess, err
	}
	rel, err := filepath.Rel(copySess.ContainingDir, resolved)
	if err != nil || rel == ".." || strings.HasPrefix(rel, ".."+string(os.PathSeparator)) || filepath.IsAbs(rel) {
		return "", copySess, errors.New("ruta fuera de la carpeta contenedora")
	}
	return resolved, copySess, nil
}

func (s *Server) registerStandaloneRoutes(mux, apiMux *http.ServeMux) {
	apiMux.HandleFunc("/api/standalone/open", s.handleStandaloneOpen)
	apiMux.HandleFunc("/api/standalone/list", s.handleStandaloneList)
	apiMux.HandleFunc("/api/standalone/file", s.handleStandaloneFile)
	apiMux.HandleFunc("/api/standalone/confirm-edit", s.handleStandaloneConfirmEdit)
	// Ruta de lectura multimedia con token por cabecera o query (?t=), análoga a /explorer-file,
	// para que <img>, <video>, <audio>, <iframe> y <object> funcionen al usar "Abrir con Click2Read" en PC.
	mux.HandleFunc("/standalone-file", func(w http.ResponseWriter, r *http.Request) {
		tok := r.Header.Get("X-UI-Token")
		if tok == "" {
			tok = r.URL.Query().Get("t")
		}
		if subtle.ConstantTimeCompare([]byte(tok), []byte(s.token)) != 1 {
			writeJSON(w, http.StatusUnauthorized, map[string]any{"error": "no autorizado"})
			return
		}
		s.TouchActivity()
		s.handleStandaloneFile(w, r)
	})
}

func (s *Server) handleStandaloneOpen(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "método no permitido", http.StatusMethodNotAllowed)
		return
	}
	var req struct {
		Path  string   `json:"path"`
		Paths []string `json:"paths"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 64*1024)).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "JSON inválido"})
		return
	}
	rawList := req.Paths
	if strings.TrimSpace(req.Path) != "" {
		rawList = append([]string{req.Path}, rawList...)
	}
	parsed := ParseOpenArgs(rawList)
	if len(parsed) == 0 {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "indicá al menos un archivo"})
		return
	}
	opened := make([]StandaloneSession, 0, len(parsed))
	for _, p := range parsed {
		sess, err := s.OpenStandaloneFile(p)
		if err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]any{"error": err.Error()})
			return
		}
		opened = append(opened, sess)
	}
	s.notifyStandaloneOpen(opened[0].ID)
	writeJSON(w, http.StatusOK, map[string]any{
		"sessions":      opened,
		"session":       opened[0],
		"activeWindows": s.ActiveWindows(),
	})
}

func (s *Server) handleStandaloneList(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "método no permitido", http.StatusMethodNotAllowed)
		return
	}
	s.standalone.mu.Lock()
	out := make([]StandaloneSession, 0, len(s.standalone.order))
	for _, id := range s.standalone.order {
		if sess, ok := s.standalone.sessions[id]; ok {
			out = append(out, *sess)
		}
	}
	s.standalone.mu.Unlock()
	writeJSON(w, http.StatusOK, map[string]any{"sessions": out})
}

func (s *Server) handleStandaloneFile(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		http.Error(w, "método no permitido", http.StatusMethodNotAllowed)
		return
	}
	id := r.URL.Query().Get("id")
	rel := r.URL.Query().Get("path")
	abs, _, err := s.ResolveStandalonePath(id, rel)
	if err != nil {
		status := http.StatusForbidden
		if os.IsNotExist(err) {
			status = http.StatusNotFound
		}
		writeJSON(w, status, map[string]any{"error": err.Error()})
		return
	}
	f, err := os.Open(abs)
	if err != nil {
		writeJSON(w, http.StatusNotFound, map[string]any{"error": err.Error()})
		return
	}
	defer f.Close()
	fi, err := f.Stat()
	if err != nil || fi.IsDir() {
		writeJSON(w, http.StatusForbidden, map[string]any{"error": "recurso no legible"})
		return
	}
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Cache-Control", "private, max-age=0, must-revalidate")
	w.Header().Set("ETag", fmt.Sprintf(`"%x-%x"`, fi.ModTime().Unix(), fi.Size()))
	w.Header().Set("Accept-Ranges", "bytes")
	w.Header().Set("Cross-Origin-Resource-Policy", "cross-origin")
	// Clasificar SIEMPRE el archivo final resuelto (abs/fi.Name()), no sess.ViewerID,
	// para impedir bypass de sandbox al pedir ?path=hermano.html o .xhtml/.svg/.gpx.
	if !isPassiveStandaloneExt(fi.Name()) {
		w.Header().Set("Content-Security-Policy", "sandbox")
	}
	rc := http.NewResponseController(w)
	_ = rc.SetWriteDeadline(time.Time{})
	http.ServeContent(w, r, fi.Name(), fi.ModTime(), f)
}

func isPassiveStandaloneExt(name string) bool {
	switch strings.ToLower(filepath.Ext(name)) {
	case ".png", ".jpg", ".jpeg", ".jfif", ".jpe", ".pjpeg", ".webp", ".gif", ".bmp", ".ico", ".avif",
		".mp3", ".wav", ".ogg", ".oga", ".m4a", ".m4b", ".flac", ".aac", ".opus", ".amr", ".wma", ".aiff",
		".mp4", ".m4v", ".webm", ".ogv", ".mov", ".mkv", ".3gp", ".avi", ".wmv",
		".pdf", ".ttf", ".otf", ".woff", ".woff2",
		".txt", ".log", ".md", ".markdown", ".json", ".jsonl", ".csv", ".tsv":
		return true
	}
	return false
}

func (s *Server) handleStandaloneConfirmEdit(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "método no permitido", http.StatusMethodNotAllowed)
		return
	}
	var req struct {
		ID      string `json:"id"`
		Confirm bool   `json:"confirm"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "JSON inválido"})
		return
	}
	if !req.Confirm {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "confirmación explícita requerida para habilitar edición"})
		return
	}
	s.standalone.mu.Lock()
	sess, ok := s.standalone.sessions[req.ID]
	if ok {
		sess.ReadOnly = false
		sess.EditConfirmed = true
	}
	var updated StandaloneSession
	if ok {
		updated = *sess
	}
	s.standalone.mu.Unlock()
	if !ok {
		writeJSON(w, http.StatusNotFound, map[string]any{"error": "sesión no encontrada"})
		return
	}
	writeJSON(w, http.StatusOK, updated)
}

// ForwardStandaloneToInstance reenvía archivos a una instancia activa de click2read-ui
// en 127.0.0.1 autenticada por token para mantener instancia única (Paso 4B-A).
func ForwardStandaloneToInstance(baseURL, token string, files []string) error {
	_, _, err := ForwardStandaloneToInstanceDetail(baseURL, token, files)
	return err
}

// ForwardStandaloneToInstanceDetail reenvía archivos a la instancia activa y devuelve
// el ID de sesión recién abierto junto con la cantidad de ventanas ya conectadas.
func ForwardStandaloneToInstanceDetail(baseURL, token string, files []string) (sessionID string, activeWindows int, err error) {
	clean := ParseOpenArgs(files)
	if len(clean) == 0 {
		return "", 0, nil
	}
	body, _ := json.Marshal(map[string]any{"paths": clean})
	req, err := http.NewRequest(http.MethodPost, strings.TrimRight(baseURL, "/")+"/api/standalone/open", bytes.NewReader(body))
	if err != nil {
		return "", 0, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-UI-Token", token)
	hc := &http.Client{Timeout: 3 * time.Second}
	resp, err := hc.Do(req)
	if err != nil {
		return "", 0, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return "", 0, fmt.Errorf("instancia activa rechazó los archivos (HTTP %d)", resp.StatusCode)
	}
	var out struct {
		Session       StandaloneSession `json:"session"`
		ActiveWindows int               `json:"activeWindows"`
	}
	_ = json.NewDecoder(resp.Body).Decode(&out)
	return out.Session.ID, out.ActiveWindows, nil
}

func (s *Server) subscribeStandaloneOpen() chan string {
	ch := make(chan string, 8)
	s.openSubMu.Lock()
	if s.openSubs == nil {
		s.openSubs = map[chan string]struct{}{}
	}
	s.openSubs[ch] = struct{}{}
	s.openSubMu.Unlock()
	return ch
}

func (s *Server) unsubscribeStandaloneOpen(ch chan string) {
	s.openSubMu.Lock()
	delete(s.openSubs, ch)
	s.openSubMu.Unlock()
}

func (s *Server) notifyStandaloneOpen(sessionID string) {
	if strings.TrimSpace(sessionID) == "" {
		return
	}
	s.openSubMu.Lock()
	for ch := range s.openSubs {
		select {
		case ch <- sessionID:
		default:
		}
	}
	s.openSubMu.Unlock()
}
