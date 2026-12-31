package app

import (
	"net/http"
	"os"
	"path/filepath"
)

func languagePath() (string, error) {
	dir, err := os.UserConfigDir()
	return filepath.Join(dir, "Fider", "language"), err
}

func savedLanguage() string {
	path, err := languagePath()
	if err == nil {
		b, err := os.ReadFile(path)
		if err == nil && (string(b) == "es" || string(b) == "en") {
			return string(b)
		}
	}
	return ""
}

func saveLanguage(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	lang := r.URL.Query().Get("lang")
	if lang != "es" && lang != "en" {
		w.WriteHeader(http.StatusBadRequest)
		return
	}
	path, err := languagePath()
	if err != nil || os.MkdirAll(filepath.Dir(path), 0700) != nil || os.WriteFile(path, []byte(lang), 0600) != nil {
		w.WriteHeader(http.StatusInternalServerError)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
