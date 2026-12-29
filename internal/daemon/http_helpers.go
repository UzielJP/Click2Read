package daemon

import (
	"encoding/json"
	"io"
	"net/http"
)

// decodeJSON decodifica un cuerpo JSON acotado a maxBytes (por defecto 1 MiB).
func decodeJSON[T any](r *http.Request, maxBytes int64) (T, error) {
	var v T
	if maxBytes <= 0 {
		maxBytes = 1 << 20
	}
	err := json.NewDecoder(io.LimitReader(r.Body, maxBytes)).Decode(&v)
	return v, err
}

// writeJSON serializa v como JSON con Content-Type application/json.
func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

// writeAPIError escribe una respuesta de error JSON uniforme {error, code}.
func writeAPIError(w http.ResponseWriter, status int, code, msg string) {
	payload := map[string]any{"error": msg}
	if code != "" {
		payload["code"] = code
	}
	writeJSON(w, status, payload)
}
