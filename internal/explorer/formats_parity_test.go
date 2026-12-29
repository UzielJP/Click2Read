package explorer

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

type formatsCatalog struct {
	Version int `json:"version"`
	Viewers []struct {
		ID          string   `json:"id"`
		Extensions  []string `json:"extensions"`
		AndroidMime string   `json:"androidMime"`
	} `json:"viewers"`
}

func TestFormatsCatalogParity(t *testing.T) {
	raw, err := os.ReadFile(filepath.Join("..", "..", "formats", "catalog.json"))
	if err != nil {
		t.Fatalf("no se pudo leer formats/catalog.json: %v", err)
	}
	var cat formatsCatalog
	if err := json.Unmarshal(raw, &cat); err != nil {
		t.Fatalf("catalog.json inválido: %v", err)
	}
	if len(cat.Viewers) < 21 {
		t.Fatalf("se esperaban al menos 21 visores en catalog.json, hay %d", len(cat.Viewers))
	}

	coreJS, err := os.ReadFile(filepath.Join("..", "..", "ui", "app", "frontend", "explorer-core.js"))
	if err != nil {
		t.Fatal(err)
	}
	coreStr := string(coreJS)

	standaloneGo, err := os.ReadFile(filepath.Join("..", "..", "ui", "app", "standalone.go"))
	if err != nil {
		t.Fatal(err)
	}
	soloStr := string(standaloneGo)

	intentsXML, err := os.ReadFile(filepath.Join("..", "..", "mobile", "android", "AndroidManifest.intents.xml"))
	if err != nil {
		t.Fatal(err)
	}
	intentsStr := string(intentsXML)

	for _, v := range cat.Viewers {
		if v.AndroidMime != "" && !strings.Contains(intentsStr, `android:mimeType="`+v.AndroidMime+`"`) {
			t.Errorf("visor %s: falta android:mimeType=%q en AndroidManifest.intents.xml", v.ID, v.AndroidMime)
		}
		for _, ext := range v.Extensions {
			_, gotID, viewable, _, _, _ := classifyFile(ext, "test"+ext)
			if gotID != v.ID || !viewable {
				t.Errorf("explorer.go classifyFile(%s) => (%s, viewable=%v), esperaba (%s, true)", ext, gotID, viewable, v.ID)
			}
			wantCore := `'` + ext + `': '` + v.ID + `'`
			if !strings.Contains(coreStr, wantCore) {
				t.Errorf("explorer-core.js no declara %s", wantCore)
			}
			wantSolo := `"` + ext + `": "` + v.ID + `"`
			wantSoloSpaced := `"` + ext + `":`
			if !strings.Contains(soloStr, wantSolo) && !strings.Contains(soloStr, wantSoloSpaced) {
				t.Errorf("ui/app/standalone.go no declara extensión %s para visor %s", ext, v.ID)
			}
		}
	}
}
