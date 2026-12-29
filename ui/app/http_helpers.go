package app

import (
	"encoding/json"
	"io"
	"net/http"
	"strings"
)

func cleanUserPath(raw string) string {
	s := strings.TrimSpace(raw)
	for len(s) >= 2 && ((s[0] == '"' && s[len(s)-1] == '"') || (s[0] == '\'' && s[len(s)-1] == '\'')) {
		s = strings.TrimSpace(s[1 : len(s)-1])
	}
	return s
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func writeRawJSON(w http.ResponseWriter, status int, raw []byte) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_, _ = w.Write(raw)
}

// decodeJSON decodifica un cuerpo JSON acotado a maxBytes (por defecto 1 MiB).
func decodeJSON[T any](r *http.Request, maxBytes int64) (T, error) {
	var v T
	if maxBytes <= 0 {
		maxBytes = 1 << 20
	}
	err := json.NewDecoder(io.LimitReader(r.Body, maxBytes)).Decode(&v)
	return v, err
}

// writeAPIError escribe una respuesta de error JSON uniforme {error, code}.
func writeAPIError(w http.ResponseWriter, status int, code, msg string) {
	payload := map[string]any{"error": msg}
	if code != "" {
		payload["code"] = code
	}
	writeJSON(w, status, payload)
}

// extractDaemonError extrae code y mensaje legible desde un cuerpo JSON de error del demonio.
func extractDaemonError(raw []byte, fallback error) (code, msg string) {
	var body struct {
		Code  string          `json:"code"`
		Error json.RawMessage `json:"error"`
	}
	if len(raw) > 0 && json.Unmarshal(raw, &body) == nil {
		code = body.Code
		if len(body.Error) > 0 {
			var errStr string
			if json.Unmarshal(body.Error, &errStr) == nil && errStr != "" {
				return code, errStr
			}
			var errObj struct {
				Code    string `json:"code"`
				Message string `json:"message"`
			}
			if json.Unmarshal(body.Error, &errObj) == nil && errObj.Message != "" {
				if errObj.Code != "" {
					code = errObj.Code
				}
				return code, errObj.Message
			}
		}
	}
	if fallback != nil {
		return code, fallback.Error()
	}
	return code, "error desconocido del demonio"
}
