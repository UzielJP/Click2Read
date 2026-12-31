package daemon

import (
	"crypto/hmac"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"
)

func (d *Daemon) api() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("/health", d.handleHealth)
	mux.HandleFunc("/version", d.handleVersion)
	mux.HandleFunc("/logs", d.handleLogs)
	mux.HandleFunc("/shutdown", d.handleShutdown)
	mux.HandleFunc("/shared/vendor/", d.handleSharedVendor)
	mux.HandleFunc("/favicon.ico", d.handleFavicon)
	d.registerExplorerRoutes(mux)
	d.registerLibreOfficeRoutes(mux)
	if d.opts.EnableSharing {
		d.registerShareRoutes(mux)
		d.registerShareLiveRoutes(mux)
	}
	d.registerToolsBatchRoutes(mux)
	d.registerPacksManageRoutes(mux)
	return d.auth(mux)
}

func (d *Daemon) handleLogs(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "método no permitido", http.StatusMethodNotAllowed)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"events": d.logs.get(r.URL.Query().Get("name"))})
}

// isLoopbackHost comprueba que el encabezado Host corresponda estrictamente a loopback (anti DNS rebinding).
func isLoopbackHost(host string) bool {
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

// isAllowedOrigin rechaza orígenes ajenos (CSRF desde otra web hacia 127.0.0.1).
func isAllowedOrigin(origin string) bool {
	origin = strings.TrimSpace(origin)
	if origin == "" {
		return true
	}
	u, err := url.Parse(origin)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return false
	}
	return isLoopbackHost(u.Host)
}

func (d *Daemon) scopedToken(purpose string) string {
	mac := hmac.New(sha256.New, []byte(d.token))
	mac.Write([]byte(purpose))
	return hex.EncodeToString(mac.Sum(nil))
}

func isBrowserUserAgent(ua string) bool {
	return strings.Contains(strings.ToLower(ua), "mozilla/")
}

// auth exige Host/Origin loopback y el token (X-Click2Read-Token, alias heredados o
// Authorization: Bearer). Las cookies click2read_media_tok y click2read_pack_tok usan
// sub-tokens HMAC acotados y nunca sirven para endpoints de escritura o administración.
func (d *Daemon) auth(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !isLoopbackHost(r.Host) {
			writeJSON(w, http.StatusForbidden, map[string]any{"error": "host no permitido"})
			return
		}
		origin := strings.TrimSpace(r.Header.Get("Origin"))
		if !isAllowedOrigin(origin) {
			writeJSON(w, http.StatusForbidden, map[string]any{"error": "origen no permitido"})
			return
		}
		if origin != "" {
			w.Header().Set("Access-Control-Allow-Origin", origin)
			w.Header().Set("Vary", "Origin")
			w.Header().Set("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
			w.Header().Set("Access-Control-Allow-Headers", "X-Click2Read-Token, Authorization, Content-Type")
			if r.Method == http.MethodOptions {
				w.WriteHeader(http.StatusNoContent)
				return
			}
		}
		if (r.Method == http.MethodGet || r.Method == http.MethodHead) &&
			(strings.HasPrefix(r.URL.Path, "/shared/vendor/") || r.URL.Path == "/favicon.ico") {
			next.ServeHTTP(w, r)
			return
		}
		tok := r.Header.Get("X-Click2Read-Token")
		if tok == "" {
			if ah := r.Header.Get("Authorization"); strings.HasPrefix(ah, "Bearer ") {
				tok = strings.TrimPrefix(ah, "Bearer ")
			}
		}

		isReadMethod := r.Method == http.MethodGet || r.Method == http.MethodHead
		isPackServePath := strings.HasPrefix(r.URL.Path, "/packs/serve/")
		isMediaPath := r.URL.Path == "/explorer/file" || r.URL.Path == "/explorer/ebook/cbz/page" || r.URL.Path == "/explorer/ebook/epub/resource"
		packSubTok := d.scopedToken("click2read-pack-v1")
		mediaSubTok := d.scopedToken("click2read-media-v1")

		if tok == "" && isReadMethod && isPackServePath {
			if qTok := r.URL.Query().Get("t"); qTok != "" {
				validMaster := subtle.ConstantTimeCompare([]byte(qTok), []byte(d.token)) == 1
				validPack := subtle.ConstantTimeCompare([]byte(qTok), []byte(packSubTok)) == 1
				if !validMaster && !validPack {
					writeJSON(w, http.StatusUnauthorized, map[string]any{"error": "no autorizado"})
					return
				}
				http.SetCookie(w, &http.Cookie{
					Name:     "click2read_pack_tok",
					Value:    packSubTok,
					Path:     "/packs/serve/",
					HttpOnly: true,
					SameSite: http.SameSiteStrictMode,
				})
				accept := strings.ToLower(r.Header.Get("Accept"))
				if strings.Contains(accept, "text/html") {
					cleanURL := *r.URL
					q := cleanURL.Query()
					q.Del("t")
					cleanURL.RawQuery = q.Encode()
					w.Header().Set("Referrer-Policy", "no-referrer")
					http.Redirect(w, r, cleanURL.RequestURI(), http.StatusSeeOther)
					return
				}
				next.ServeHTTP(w, r)
				return
			}
			if c, err := r.Cookie("click2read_pack_tok"); err == nil && c.Value != "" {
				if origin != "" && !isAllowedOrigin(origin) {
					writeJSON(w, http.StatusForbidden, map[string]any{"error": "origen no permitido"})
					return
				}
				sfs := strings.ToLower(strings.TrimSpace(r.Header.Get("Sec-Fetch-Site")))
				if (sfs != "" && sfs != "same-origin" && sfs != "none") || (sfs == "" && isBrowserUserAgent(r.UserAgent())) {
					writeJSON(w, http.StatusForbidden, map[string]any{"error": "origen no permitido"})
					return
				}
				if subtle.ConstantTimeCompare([]byte(c.Value), []byte(packSubTok)) != 1 {
					writeJSON(w, http.StatusUnauthorized, map[string]any{"error": "no autorizado"})
					return
				}
				next.ServeHTTP(w, r)
				return
			}
		}
		if tok == "" && isReadMethod && isMediaPath {
			if c, err := r.Cookie("click2read_media_tok"); err == nil && c.Value != "" {
				if origin != "" && !isAllowedOrigin(origin) {
					writeJSON(w, http.StatusForbidden, map[string]any{"error": "origen no permitido"})
					return
				}
				sfs := strings.ToLower(strings.TrimSpace(r.Header.Get("Sec-Fetch-Site")))
				if (sfs != "" && sfs != "same-origin" && sfs != "none") || (sfs == "" && isBrowserUserAgent(r.UserAgent())) {
					writeJSON(w, http.StatusForbidden, map[string]any{"error": "origen no permitido"})
					return
				}
				if subtle.ConstantTimeCompare([]byte(c.Value), []byte(mediaSubTok)) != 1 {
					writeJSON(w, http.StatusUnauthorized, map[string]any{"error": "no autorizado"})
					return
				}
				next.ServeHTTP(w, r)
				return
			}
		}
		if subtle.ConstantTimeCompare([]byte(tok), []byte(d.token)) != 1 {
			writeJSON(w, http.StatusUnauthorized, map[string]any{"error": "no autorizado"})
			return
		}
		if r.Method != http.MethodGet && r.Method != http.MethodHead && strings.HasPrefix(r.URL.Path, "/explorer/") && r.URL.Path != "/explorer/media-cookie" {
			defer d.mobilePages.Invalidate()
			defer d.mobileIndex.Invalidate()
		}
		next.ServeHTTP(w, r)
	})
}

func (d *Daemon) handleHealth(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "método no permitido", http.StatusMethodNotAllowed)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (d *Daemon) handleFavicon(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		http.Error(w, "método no permitido", http.StatusMethodNotAllowed)
		return
	}
	w.Header().Set("Access-Control-Allow-Origin", "*")
	w.WriteHeader(http.StatusNoContent)
}

func resolveSharedVendorDir() string {
	for _, envName := range []string{"CLICK2READ_VENDOR_DIR", "CLICK2READ_TEMPLATE_VENDOR_DIR"} {
		if env := strings.TrimSpace(os.Getenv(envName)); env != "" {
			if fi, err := os.Stat(env); err == nil && fi.IsDir() {
				return env
			}
		}
	}
	if exe, err := os.Executable(); err == nil {
		exeDir := filepath.Dir(exe)
		for _, sub := range []string{"vendor"} {
			cand := filepath.Join(exeDir, sub)
			if fi, err := os.Stat(cand); err == nil && fi.IsDir() {
				return cand
			}
		}
	}
	if cwd, err := os.Getwd(); err == nil {
		dir := filepath.Clean(cwd)
		for {
			if _, err := os.Stat(filepath.Join(dir, "go.mod")); err == nil {
				devVendor := filepath.Join(dir, "ui", "app", "frontend", "vendor")
				if fi, verr := os.Stat(devVendor); verr == nil && fi.IsDir() {
					return devVendor
				}
			}
			parent := filepath.Dir(dir)
			if parent == dir {
				break
			}
			dir = parent
		}
	}
	return ""
}

func (d *Daemon) handleSharedVendor(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		http.Error(w, "método no permitido", http.StatusMethodNotAllowed)
		return
	}
	vendorDir := resolveSharedVendorDir()
	if vendorDir == "" {
		http.NotFound(w, r)
		return
	}
	rel := strings.TrimPrefix(r.URL.Path, "/shared/vendor/")
	if rel == "" || strings.Contains(rel, "\x00") || strings.Contains(rel, "\\") || strings.Contains(rel, "..") {
		http.Error(w, "ruta no permitida", http.StatusBadRequest)
		return
	}
	isFontSubpath := false
	if strings.Contains(rel, "/") {
		if !strings.HasPrefix(rel, "fonts/") {
			http.Error(w, "ruta no permitida", http.StatusBadRequest)
			return
		}
		rest := strings.TrimPrefix(rel, "fonts/")
		if rest == "" || strings.Contains(rest, "/") || !strings.HasSuffix(strings.ToLower(rest), ".woff2") {
			http.Error(w, "ruta no permitida", http.StatusBadRequest)
			return
		}
		isFontSubpath = true
	}
	absBase, err := filepath.Abs(vendorDir)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	if isFontSubpath {
		fontsDir := filepath.Join(absBase, "fonts")
		if dfi, derr := os.Lstat(fontsDir); derr != nil || dfi.Mode()&os.ModeSymlink != 0 || !dfi.IsDir() {
			http.NotFound(w, r)
			return
		}
	}
	absTarget := filepath.Clean(filepath.Join(absBase, filepath.FromSlash(rel)))
	if absTarget != absBase && !strings.HasPrefix(absTarget, absBase+string(os.PathSeparator)) {
		http.Error(w, "ruta no permitida", http.StatusForbidden)
		return
	}
	fi, err := os.Lstat(absTarget)
	if err != nil || fi.Mode()&os.ModeSymlink != 0 || !fi.Mode().IsRegular() {
		http.NotFound(w, r)
		return
	}
	f, err := os.Open(absTarget)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	defer f.Close()

	lower := strings.ToLower(rel)
	switch {
	case strings.HasSuffix(lower, ".wasm"):
		w.Header().Set("Content-Type", "application/wasm")
	case strings.HasSuffix(lower, ".woff2"):
		w.Header().Set("Content-Type", "font/woff2")
	case strings.HasSuffix(lower, ".js"), strings.HasSuffix(lower, ".mjs"):
		w.Header().Set("Content-Type", "application/javascript; charset=utf-8")
	case strings.HasSuffix(lower, ".css"):
		w.Header().Set("Content-Type", "text/css; charset=utf-8")
	case strings.HasSuffix(lower, ".json"):
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
	}
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Access-Control-Allow-Origin", "*")
	w.Header().Set("Cross-Origin-Resource-Policy", "cross-origin")
	w.Header().Set("Cache-Control", "no-cache")
	http.ServeContent(w, r, fi.Name(), fi.ModTime(), f)
}

func (d *Daemon) handleVersion(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "método no permitido", http.StatusMethodNotAllowed)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"product":       "click2read",
		"version":       Version,
		"apiVersion":    APIVersion,
		"schemaVersion": 1,
	})
}

func (d *Daemon) handleShutdown(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "método no permitido", http.StatusMethodNotAllowed)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"shuttingDown": true})
	if d.cancel != nil {
		go func() {
			time.Sleep(50 * time.Millisecond)
			d.cancel()
		}()
	}
}
