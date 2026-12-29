package app

import (
	"crypto/subtle"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
)

var openExternalBlockedExts = map[string]bool{
	".exe": true, ".bat": true, ".cmd": true, ".com": true, ".msi": true,
	".ps1": true, ".psm1": true, ".vbs": true, ".vbe": true, ".js": true,
	".jse": true, ".wsf": true, ".wsh": true, ".scr": true, ".pif": true,
	".hta": true, ".cpl": true, ".jar": true, ".sh": true, ".bash": true,
	".command": true, ".app": true, ".apk": true, ".appimage": true, ".run": true,
}

func validateOpenExternalTarget(root, relPath string) (string, error) {
	if strings.TrimSpace(root) == "" || strings.TrimSpace(relPath) == "" {
		return "", errors.New("ruta vacía")
	}
	if strings.ContainsRune(relPath, '\x00') || strings.ContainsRune(root, '\x00') {
		return "", errors.New("ruta inválida")
	}
	if filepath.IsAbs(relPath) || strings.HasPrefix(relPath, "/") || strings.HasPrefix(relPath, "\\") {
		return "", errors.New("ruta relativa requerida")
	}
	if len(relPath) >= 2 && relPath[1] == ':' {
		return "", errors.New("ruta relativa requerida")
	}
	cleanRel := filepath.Clean(strings.ReplaceAll(relPath, "\\", string(filepath.Separator)))
	if cleanRel == "." || cleanRel == ".." || strings.HasPrefix(cleanRel, ".."+string(filepath.Separator)) {
		return "", errors.New("ruta fuera de la carpeta abierta")
	}
	ext := strings.ToLower(filepath.Ext(cleanRel))
	if openExternalBlockedExts[ext] {
		return "", errors.New("por seguridad no se abren archivos ejecutables o scripts externamente")
	}
	absRoot, err := filepath.Abs(root)
	if err != nil {
		return "", errors.New("carpeta raíz inválida")
	}
	realRoot, err := filepath.EvalSymlinks(absRoot)
	if err != nil {
		return "", errors.New("no se pudo resolver la carpeta raíz")
	}
	candidate := filepath.Join(realRoot, cleanRel)
	realTarget, err := filepath.EvalSymlinks(candidate)
	if err != nil {
		return "", errors.New("archivo no encontrado")
	}
	relCheck, err := filepath.Rel(realRoot, realTarget)
	if err != nil || relCheck == ".." || strings.HasPrefix(relCheck, ".."+string(filepath.Separator)) {
		return "", errors.New("archivo fuera de la carpeta permitida")
	}
	fi, err := os.Stat(realTarget)
	if err != nil || fi.IsDir() {
		return "", errors.New("el destino no es un archivo regular")
	}
	if openExternalBlockedExts[strings.ToLower(filepath.Ext(realTarget))] {
		return "", errors.New("por seguridad no se abren archivos ejecutables o scripts externamente")
	}
	return realTarget, nil
}

// registerExplorerAndShareProxy monta los endpoints /api/explorer/*, /api/share/*,
// /api/packs/*, /api/yjs/*, /api/qr, /explorer-file y /packs-serve/*
// reenviándolos al demonio en 127.0.0.1 vía ui/bridge (respetando BA-3: ui/ no importa internal/).
func (s *Server) registerExplorerAndShareProxy(mux, apiMux *http.ServeMux) {
	proxyStripAPI := func(w http.ResponseWriter, r *http.Request) {
		sub := strings.TrimPrefix(r.URL.Path, "/api")
		if err := s.Client.ProxyDaemon(r.Context(), w, r, sub); err != nil {
			writeJSON(w, http.StatusBadGateway, map[string]any{"error": err.Error()})
		}
	}
	apiMux.HandleFunc("/api/explorer/open-external", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			writeJSON(w, http.StatusMethodNotAllowed, map[string]any{"error": "método no permitido"})
			return
		}
		var req struct {
			Root    string `json:"root"`
			RelPath string `json:"relPath"`
		}
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 16384)).Decode(&req); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]any{"error": "JSON inválido"})
			return
		}
		target, err := validateOpenExternalTarget(req.Root, req.RelPath)
		if err != nil {
			status := http.StatusForbidden
			if strings.Contains(err.Error(), "no encontrado") {
				status = http.StatusNotFound
			}
			writeJSON(w, status, map[string]any{"error": err.Error()})
			return
		}
		if err := launchExternalFileOS(target); err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]any{"error": "no se pudo abrir con la aplicación externa: " + err.Error()})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true})
	})
	apiMux.HandleFunc("/api/explorer/", proxyStripAPI)
	apiMux.HandleFunc("/api/share/", proxyStripAPI)
	apiMux.HandleFunc("/api/packs/", proxyStripAPI)
	apiMux.HandleFunc("/api/yjs/", proxyStripAPI)
	apiMux.HandleFunc("/api/qr", func(w http.ResponseWriter, r *http.Request) {
		if err := s.Client.ProxyDaemon(r.Context(), w, r, "/qr"); err != nil {
			writeJSON(w, http.StatusBadGateway, map[string]any{"error": err.Error()})
		}
	})

	// /explorer-file sirve archivos locales en <img>, <audio>, <video> y <iframe sandbox>
	// exigiendo token de sesión (?t=<uiToken> o cabecera X-UI-Token) para bloquear CSRF/hotlink.
	mux.HandleFunc("/explorer-file", func(w http.ResponseWriter, r *http.Request) {
		tok := r.Header.Get("X-UI-Token")
		if tok == "" {
			tok = r.URL.Query().Get("t")
		}
		if subtle.ConstantTimeCompare([]byte(tok), []byte(s.token)) != 1 {
			http.Error(w, "token inválido", http.StatusUnauthorized)
			return
		}
		// Eliminar el token de la query antes de reenviar al demonio.
		q := r.URL.Query()
		q.Del("t")
		clone := r.Clone(r.Context())
		u := *r.URL
		u.RawQuery = q.Encode()
		clone.URL = &u
		// Permitir <iframe sandbox=""> (origen opaco null) bajo COEP: credentialless de /.
		// Default-deny CSP: sandbox salvo allowlist estricta de medios pasivos.
		w.Header().Set("Cross-Origin-Resource-Policy", "cross-origin")
		if !isPassiveStandaloneExt(clone.URL.Query().Get("path")) {
			w.Header().Set("Content-Security-Policy", "sandbox")
		}
		if err := s.Client.ProxyDaemon(r.Context(), w, clone, "/explorer/file"); err != nil {
			http.Error(w, err.Error(), http.StatusBadGateway)
		}
	})

	// /qr-image permite descargar/mostrar un QR directamente en <img> o <a> con token UI.
	mux.HandleFunc("/qr-image", func(w http.ResponseWriter, r *http.Request) {
		tok := r.Header.Get("X-UI-Token")
		if tok == "" {
			tok = r.URL.Query().Get("t")
		}
		if subtle.ConstantTimeCompare([]byte(tok), []byte(s.token)) != 1 {
			http.Error(w, "token inválido", http.StatusUnauthorized)
			return
		}
		q := url.Values{}
		q.Set("text", r.URL.Query().Get("text"))
		if fmtVal := r.URL.Query().Get("format"); fmtVal != "" {
			q.Set("format", fmtVal)
		}
		clone := r.Clone(r.Context())
		u := *r.URL
		u.RawQuery = q.Encode()
		clone.URL = &u
		if err := s.Client.ProxyDaemon(r.Context(), w, clone, "/qr"); err != nil {
			http.Error(w, err.Error(), http.StatusBadGateway)
		}
	})

	// /explorer-cbz-page sirve imágenes de páginas de cómic .cbz con token UI.
	mux.HandleFunc("/explorer-cbz-page", func(w http.ResponseWriter, r *http.Request) {
		tok := r.Header.Get("X-UI-Token")
		if tok == "" {
			tok = r.URL.Query().Get("t")
		}
		if subtle.ConstantTimeCompare([]byte(tok), []byte(s.token)) != 1 {
			http.Error(w, "token inválido", http.StatusUnauthorized)
			return
		}
		q := r.URL.Query()
		q.Del("t")
		clone := r.Clone(r.Context())
		u := *r.URL
		u.RawQuery = q.Encode()
		clone.URL = &u
		if err := s.Client.ProxyDaemon(r.Context(), w, clone, "/explorer/ebook/cbz/page"); err != nil {
			http.Error(w, err.Error(), http.StatusBadGateway)
		}
	})

	// /explorer-office-pdf sirve el PDF cacheado del puente local LibreOffice con token UI.
	mux.HandleFunc("/explorer-office-pdf", func(w http.ResponseWriter, r *http.Request) {
		tok := r.Header.Get("X-UI-Token")
		if tok == "" {
			tok = r.URL.Query().Get("t")
		}
		if subtle.ConstantTimeCompare([]byte(tok), []byte(s.token)) != 1 {
			http.Error(w, "token inválido", http.StatusUnauthorized)
			return
		}
		q := r.URL.Query()
		q.Del("t")
		clone := r.Clone(r.Context())
		u := *r.URL
		u.RawQuery = q.Encode()
		clone.URL = &u
		if err := s.Client.ProxyDaemon(r.Context(), w, clone, "/explorer/docs/office-pdf"); err != nil {
			http.Error(w, err.Error(), http.StatusBadGateway)
		}
	})

	// /packs-serve/<id>/<file> sirve archivos de packs opcionales verificados con token UI
	// (?t=, X-UI-Token o cookie HttpOnly SameSite=Strict emitida tras autenticar ?t=)
	// preservando CSP cero-CDN, nosniff, Brotli y COOP/COEP para módulos en <iframe>/<script>/Worker.
	mux.HandleFunc("/packs-serve/", func(w http.ResponseWriter, r *http.Request) {
		tok := r.Header.Get("X-UI-Token")
		fromExplicit := tok != ""
		if tok == "" {
			if qTok := r.URL.Query().Get("t"); qTok != "" {
				tok = qTok
				fromExplicit = true
			} else if c, err := r.Cookie("click2read_pack_tok"); err == nil && c.Value != "" {
				sfs := strings.ToLower(strings.TrimSpace(r.Header.Get("Sec-Fetch-Site")))
				if sfs != "" && sfs != "same-origin" && sfs != "none" {
					http.Error(w, "origen no permitido", http.StatusForbidden)
					return
				}
				tok = c.Value
			}
		}
		if subtle.ConstantTimeCompare([]byte(tok), []byte(s.token)) != 1 {
			http.Error(w, "token inválido", http.StatusUnauthorized)
			return
		}
		if fromExplicit {
			http.SetCookie(w, &http.Cookie{
				Name:     "click2read_pack_tok",
				Value:    s.token,
				Path:     "/packs-serve/",
				HttpOnly: true,
				SameSite: http.SameSiteStrictMode,
			})
		}
		q := r.URL.Query()
		q.Del("t")
		clone := r.Clone(r.Context())
		u := *r.URL
		u.RawQuery = q.Encode()
		clone.URL = &u
		daemonPath := "/packs/serve/" + strings.TrimPrefix(r.URL.Path, "/packs-serve/")
		if err := s.Client.ProxyDaemon(r.Context(), w, clone, daemonPath); err != nil {
			http.Error(w, err.Error(), http.StatusBadGateway)
		}
	})
}
