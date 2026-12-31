// Package app implementa el servidor local y la interfaz gráfica de escritorio
// de Fider en 127.0.0.1 (explorador universal, 29 visores offline, salas
// QR y "Abrir con Fider"), sin telemetría, sin IA y comunicándose
// exclusivamente con el motor vía ui/bridge (BA-3).
package app

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net"
	"net/http"
	"net/url"
	"runtime"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"fider-ui/bridge"
)

// Version de la aplicación de escritorio (inyectable vía ldflags en release).
var Version = "dev"

// DefaultReleasesURL es el endpoint público de GitHub usado únicamente cuando
// el usuario presiona manualmente "Buscar actualizaciones" (LA-5).
const DefaultReleasesURL = "https://api.github.com/repos/UzielJP/Fider/releases/latest"

// Server sirve la interfaz gráfica de escritorio exclusivamente en 127.0.0.1.
type Server struct {
	Client      *bridge.Client
	ReleasesURL string
	HTTPClient  *http.Client
	PickFn      func(context.Context) (string, error)
	OpenURLFn   func(string) error
	OnQuit      func()

	token          string
	ln             net.Listener
	srv            *http.Server
	pickMu         sync.Mutex
	pickActive     bool
	lastAct        atomic.Int64
	activeStreams  atomic.Int32
	windowClosedAt atomic.Int64
	uiOrigin       string
	standalone     *standaloneStore
	openSubMu      sync.Mutex
	openSubs       map[chan string]struct{}
}

func (s *Server) TouchActivity() { s.lastAct.Store(time.Now().UnixNano()) }

func (s *Server) LastActivity() time.Time {
	ns := s.lastAct.Load()
	if ns == 0 {
		return time.Time{}
	}
	return time.Unix(0, ns)
}

func (s *Server) ActiveWindows() int { return int(s.activeStreams.Load()) }

func (s *Server) IsBusy() bool {
	s.pickMu.Lock()
	defer s.pickMu.Unlock()
	return s.pickActive
}

func (s *Server) WindowClosedAt() time.Time {
	ns := s.windowClosedAt.Load()
	if ns == 0 {
		return time.Time{}
	}
	return time.Unix(0, ns)
}

func NewServer(client *bridge.Client) (*Server, error) {
	if client == nil {
		client = &bridge.Client{}
	}
	buf := make([]byte, 16)
	if _, err := rand.Read(buf); err != nil {
		return nil, err
	}
	return &Server{
		Client:      client,
		ReleasesURL: DefaultReleasesURL,
		HTTPClient:  &http.Client{Timeout: 10 * time.Second},
		PickFn:      PickFolder,
		OpenURLFn:   OpenURL,
		token:       hex.EncodeToString(buf),
		standalone:  newStandaloneStore(),
	}, nil
}

func (s *Server) Token() string { return s.token }

func (s *Server) Listen() (string, error) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return "", err
	}
	s.ln = ln
	s.uiOrigin = "http://" + ln.Addr().String()
	s.srv = &http.Server{
		Handler:           s.Handler(),
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       120 * time.Second,
	}
	return s.uiOrigin, nil
}

func (s *Server) Serve() error {
	if s.srv == nil || s.ln == nil {
		return errors.New("app: llamá a Listen() antes de Serve()")
	}
	return s.srv.Serve(s.ln)
}

func (s *Server) Shutdown(ctx context.Context) error {
	if s.srv == nil {
		return nil
	}
	return s.srv.Shutdown(ctx)
}

func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	sub, _ := fs.Sub(frontendFS, "frontend")
	staticFS := http.FileServer(http.FS(sub))

	mux.HandleFunc("/healthz", func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("hb") == "1" {
			s.TouchActivity()
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"ok":            true,
			"product":       "fider",
			"activeWindows": s.ActiveWindows(),
		})
	})

	mux.HandleFunc("/window-stream", func(w http.ResponseWriter, r *http.Request) {
		tok := r.Header.Get("X-UI-Token")
		if tok == "" {
			tok = r.URL.Query().Get("t")
		}
		if subtle.ConstantTimeCompare([]byte(tok), []byte(s.token)) != 1 {
			http.Error(w, "no autorizado", http.StatusUnauthorized)
			return
		}
		flusher, ok := w.(http.Flusher)
		if !ok {
			http.Error(w, "streaming no soportado", http.StatusInternalServerError)
			return
		}
		w.Header().Set("Content-Type", "text/event-stream")
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("Connection", "keep-alive")
		w.WriteHeader(http.StatusOK)

		s.windowClosedAt.Store(0)
		s.activeStreams.Add(1)
		s.TouchActivity()
		defer func() {
			s.activeStreams.Add(-1)
			s.TouchActivity()
		}()

		openCh := s.subscribeStandaloneOpen()
		defer s.unsubscribeStandaloneOpen(openCh)

		_, _ = io.WriteString(w, ": connected\n\n")
		flusher.Flush()

		ticker := time.NewTicker(15 * time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-r.Context().Done():
				return
			case sessID := <-openCh:
				s.TouchActivity()
				if _, err := fmt.Fprintf(w, "event: standalone-open\ndata: %s\n\n", sessID); err != nil {
					return
				}
				flusher.Flush()
			case <-ticker.C:
				s.TouchActivity()
				if _, err := io.WriteString(w, ": ping\n\n"); err != nil {
					return
				}
				flusher.Flush()
			}
		}
	})

	mux.HandleFunc("/window-closed", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			http.Error(w, "método no permitido", http.StatusMethodNotAllowed)
			return
		}
		tok := r.Header.Get("X-UI-Token")
		if tok == "" {
			tok = r.URL.Query().Get("t")
		}
		if subtle.ConstantTimeCompare([]byte(tok), []byte(s.token)) != 1 {
			http.Error(w, "no autorizado", http.StatusUnauthorized)
			return
		}
		s.windowClosedAt.Store(time.Now().UnixNano())
		writeJSON(w, http.StatusOK, map[string]any{"ok": true})
	})

	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/" || r.URL.Path == "/index.html" {
			raw, err := fs.ReadFile(sub, "index.html")
			if err != nil {
				http.Error(w, "interfaz no disponible", http.StatusInternalServerError)
				return
			}
			inject := fmt.Sprintf("<script>window.__FIDER_UI_TOKEN__=%q;window.__FIDER_LANGUAGE__=%q;</script></head>", s.token, savedLanguage())
			rendered := bytes.Replace(raw, []byte("</head>"), []byte(inject), 1)
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			w.Header().Set("Cache-Control", "no-store")
			w.Header().Set("X-Content-Type-Options", "nosniff")
			_, _ = w.Write(rendered)
			return
		}
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		if strings.HasSuffix(strings.ToLower(r.URL.Path), ".wasm") {
			w.Header().Set("Content-Type", "application/wasm")
		}
		staticFS.ServeHTTP(w, r)
	})

	apiMux := http.NewServeMux()
	apiMux.HandleFunc("/api/language", saveLanguage)
	apiMux.HandleFunc("/api/bootstrap", s.handleBootstrap)
	apiMux.HandleFunc("/api/locations", s.handleLocations)
	apiMux.HandleFunc("/api/daemon/status", s.handleDaemonStatus)
	apiMux.HandleFunc("/api/daemon/start", s.handleDaemonStart)
	apiMux.HandleFunc("/api/daemon/stop", s.handleDaemonStop)
	apiMux.HandleFunc("/api/doctor", s.handleDoctor)
	apiMux.HandleFunc("/api/doctor/fix", s.handleDoctorFix)
	apiMux.HandleFunc("/api/folder/pick", s.handleFolderPick)
	apiMux.HandleFunc("/api/open-url", s.handleOpenURL)
	apiMux.HandleFunc("/api/updates/check", s.handleUpdatesCheck)
	apiMux.HandleFunc("/api/shutdown", s.handleShutdown)
	s.registerStandaloneRoutes(mux, apiMux)
	s.registerExplorerProxy(mux, apiMux)

	mux.Handle("/api/", s.requireToken(apiMux))
	return s.requireLoopbackHost(mux)
}

func isLoopbackHostValue(host string) bool {
	if host == "" {
		return true
	}
	h, _, err := net.SplitHostPort(host)
	if err != nil {
		h = strings.Trim(host, "[]")
	}
	h = strings.ToLower(strings.TrimSpace(h))
	return h == "127.0.0.1" || h == "localhost" || h == "::1"
}

func isAllowedUIOrigin(origin string) bool {
	origin = strings.TrimSpace(origin)
	if origin == "" {
		return true
	}
	u, err := url.Parse(origin)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return false
	}
	return isLoopbackHostValue(u.Host)
}

func (s *Server) requireLoopbackHost(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !isLoopbackHostValue(r.Host) {
			http.Error(w, "host no permitido", http.StatusForbidden)
			return
		}
		if !isAllowedUIOrigin(r.Header.Get("Origin")) {
			http.Error(w, "origen no permitido", http.StatusForbidden)
			return
		}
		w.Header().Set("Cross-Origin-Opener-Policy", "same-origin")
		w.Header().Set("Cross-Origin-Embedder-Policy", "credentialless")
		w.Header().Set("Cross-Origin-Resource-Policy", "same-origin")
		next.ServeHTTP(w, r)
	})
}

func (s *Server) requireToken(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if subtle.ConstantTimeCompare([]byte(r.Header.Get("X-UI-Token")), []byte(s.token)) != 1 {
			writeJSON(w, http.StatusUnauthorized, map[string]any{"error": "no autorizado"})
			return
		}
		s.TouchActivity()
		next.ServeHTTP(w, r)
	})
}

func (s *Server) handleBootstrap(w http.ResponseWriter, r *http.Request) {
	eng := s.Client.CheckAndEnsureDaemon(r.Context())
	writeJSON(w, http.StatusOK, map[string]any{
		"product":   "fider",
		"uiVersion": Version,
		"platform":  runtime.GOOS + "/" + runtime.GOARCH,
		"engine":    eng,
	})
}

func (s *Server) handleDoctor(w http.ResponseWriter, r *http.Request) {
	out, _, err := s.Client.RunCLI(r.Context(), "doctor")
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]any{"error": err.Error()})
		return
	}
	writeRawJSON(w, http.StatusOK, out)
}

func (s *Server) handleDoctorFix(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "método no permitido", http.StatusMethodNotAllowed)
		return
	}
	var req struct {
		Confirm bool `json:"confirm"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 1<<16)).Decode(&req); err != nil || !req.Confirm {
		writeJSON(w, http.StatusConflict, map[string]any{
			"requiresConfirmation": true,
			"error":                "confirmá la descarga oficial de cloudflared antes de reparar",
		})
		return
	}
	var events []json.RawMessage
	code, err := s.Client.RunCLIStream(r.Context(), func(ev json.RawMessage) {
		events = append(events, ev)
	}, "doctor", "--fix", "--json-stream")
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]any{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"exitCode": code, "events": events})
}

func (s *Server) handleFolderPick(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "método no permitido", http.StatusMethodNotAllowed)
		return
	}
	s.pickMu.Lock()
	if s.pickActive {
		s.pickMu.Unlock()
		writeJSON(w, http.StatusOK, map[string]any{
			"busy":      true,
			"cancelled": true,
			"message":   "El selector de carpetas ya está abierto.",
		})
		return
	}
	s.pickActive = true
	s.pickMu.Unlock()
	defer func() {
		s.pickMu.Lock()
		s.pickActive = false
		s.pickMu.Unlock()
	}()

	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Minute)
	defer cancel()
	folder, err := s.PickFn(ctx)
	if err != nil {
		writeJSON(w, http.StatusOK, map[string]any{"cancelled": true, "message": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"folder": folder})
}

func (s *Server) handleOpenURL(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "método no permitido", http.StatusMethodNotAllowed)
		return
	}
	var req struct {
		URL string `json:"url"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 1<<16)).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "URL inválida"})
		return
	}
	u := strings.TrimSpace(req.URL)
	if !strings.HasPrefix(u, "http://127.0.0.1:") && !strings.HasPrefix(u, "https://") && !strings.HasPrefix(u, "mailto:") {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "solo se abren enlaces https://, mailto: o locales 127.0.0.1"})
		return
	}
	if err := s.OpenURLFn(u); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]any{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"opened": u})
}

func (s *Server) handleDaemonStatus(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 3*time.Second)
	defer cancel()
	var ver struct {
		Version       string `json:"version"`
		APIVersion    int    `json:"apiVersion"`
		SchemaVersion int    `json:"schemaVersion"`
	}
	if _, err := s.Client.CallDaemon(ctx, http.MethodGet, "/version", nil, &ver); err != nil {
		writeJSON(w, http.StatusOK, map[string]any{"running": false, "error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"running":       true,
		"version":       ver.Version,
		"apiVersion":    ver.APIVersion,
		"schemaVersion": ver.SchemaVersion,
	})
}

func (s *Server) handleDaemonStart(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "método no permitido", http.StatusMethodNotAllowed)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 20*time.Second)
	defer cancel()
	eng := s.Client.CheckAndEnsureDaemon(ctx)
	status := http.StatusOK
	if !eng.OK {
		status = http.StatusInternalServerError
	}
	writeJSON(w, status, map[string]any{
		"running":       eng.DaemonRunning,
		"ok":            eng.OK,
		"version":       eng.Version,
		"apiVersion":    eng.APIVersion,
		"schemaVersion": eng.SchemaVersion,
		"error":         eng.Error,
	})
}

func (s *Server) handleDaemonStop(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "método no permitido", http.StatusMethodNotAllowed)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 8*time.Second)
	defer cancel()
	var resp map[string]any
	if _, err := s.Client.CallDaemon(ctx, http.MethodPost, "/shutdown", nil, &resp); err != nil {
		writeJSON(w, http.StatusOK, map[string]any{"running": false, "stopped": true, "message": "El demonio local ya estaba apagado."})
		return
	}
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		pctx, pcancel := context.WithTimeout(ctx, 250*time.Millisecond)
		_, err := s.Client.CallDaemon(pctx, http.MethodGet, "/health", nil, nil)
		pcancel()
		if err != nil {
			break
		}
		time.Sleep(120 * time.Millisecond)
	}
	writeJSON(w, http.StatusOK, map[string]any{"running": false, "stopped": true, "message": "Demonio local detenido."})
}

func (s *Server) handleUpdatesCheck(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "método no permitido", http.StatusMethodNotAllowed)
		return
	}
	var req struct {
		ConfirmExternal bool `json:"confirmExternal"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 1<<16)).Decode(&req); err != nil || !req.ConfirmExternal {
		writeJSON(w, http.StatusConflict, map[string]any{
			"requiresConfirmation": true,
			"message":              "Esta acción realiza una consulta externa a GitHub Releases. Confirmá para continuar.",
		})
		return
	}
	endpoint := s.ReleasesURL
	if endpoint == "" {
		endpoint = DefaultReleasesURL
	}
	httpReq, err := http.NewRequestWithContext(r.Context(), http.MethodGet, endpoint, nil)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]any{"error": err.Error()})
		return
	}
	httpReq.Header.Set("Accept", "application/vnd.github+json")
	httpReq.Header.Set("User-Agent", "Fider-ui")
	hc := s.HTTPClient
	if hc == nil {
		hc = &http.Client{Timeout: 10 * time.Second}
	}
	resp, err := hc.Do(httpReq)
	if err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]any{"error": "no se pudo consultar GitHub Releases: " + err.Error()})
		return
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusNotFound {
		writeJSON(w, http.StatusOK, map[string]any{
			"currentVersion": Version,
			"latestVersion":  Version,
			"message":        fmt.Sprintf("Todavía no hay una versión publicada en GitHub Releases (versión instalada: %s).", Version),
		})
		return
	}
	if resp.StatusCode >= 400 {
		writeJSON(w, http.StatusBadGateway, map[string]any{"error": fmt.Sprintf("GitHub respondió HTTP %d", resp.StatusCode)})
		return
	}
	var rel struct {
		TagName string `json:"tag_name"`
		HTMLURL string `json:"html_url"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 512*1024)).Decode(&rel); err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]any{"error": "respuesta inválida de GitHub"})
		return
	}
	msg := fmt.Sprintf("Última versión publicada: %s (instalada: %s).", rel.TagName, Version)
	if rel.TagName == Version || "v"+Version == rel.TagName {
		msg = fmt.Sprintf("Ya tenés la última versión (%s).", rel.TagName)
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"currentVersion": Version,
		"latestVersion":  rel.TagName,
		"releaseUrl":     rel.HTMLURL,
		"message":        msg,
	})
}

func (s *Server) handleShutdown(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "método no permitido", http.StatusMethodNotAllowed)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"closing": true,
		"message": "Interfaz cerrada. El motor local de Fider sigue disponible si lo necesitás.",
	})
	if s.OnQuit != nil {
		go func() {
			time.Sleep(150 * time.Millisecond)
			s.OnQuit()
		}()
	}
}
