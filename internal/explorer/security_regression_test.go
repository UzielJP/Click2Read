package explorer

import (
	"os"
	"path/filepath"
	"testing"
)

func TestSecurityRegressionsCBRAndActiveContentAndBuilder(t *testing.T) {
	// C-2: entrada de archivo comprimido peligrosa y verificación de magia RAR.
	for _, bad := range []string{"../evil.jpg", "/abs.jpg", `a\b.jpg`, "-flag.jpg", "@listfile", "ok\x00.jpg", "ctl\n.jpg"} {
		if isSafeArchiveEntryName(bad) {
			t.Errorf("isSafeArchiveEntryName(%q) debió devolver false", bad)
		}
	}
	if !isSafeArchiveEntryName("pages/01.jpg") {
		t.Error("isSafeArchiveEntryName debió permitir pages/01.jpg")
	}

	tmp := t.TempDir()
	fakeRAR := filepath.Join(tmp, "fake.cbr")
	_ = os.WriteFile(fakeRAR, []byte("NOT_A_RAR_HEADER"), 0o644)
	if isRARFileMagic(fakeRAR) {
		t.Error("isRARFileMagic aceptó cabecera falsa")
	}
	rar5 := filepath.Join(tmp, "ok.cbr")
	_ = os.WriteFile(rar5, []byte("Rar!\x1a\x07\x01\x00payload"), 0o644)
	if !isRARFileMagic(rar5) {
		t.Error("isRARFileMagic rechazó cabecera RAR5 válida")
	}

	// C-4: extensiones activas aisladas y XML editable pero aislado.
	for _, active := range []string{"a.html", "a.svg", "a.xml", "a.xhtml", "a.xht", "a.xsl", "a.xslt", "a.mhtml", "a.swf", "a.gpx"} {
		if IsPassiveInlineExt(active) {
			t.Errorf("IsPassiveInlineExt(%q) debió devolver false", active)
		}
		_, _, _, _, isolated, _ := classifyFile(filepath.Ext(active), active)
		if !isolated {
			t.Errorf("classifyFile(%q) debió marcar Isolated=true", active)
		}
	}
	_, viewer, _, editable, xmlIsolated, _ := classifyFile(".xml", "config.xml")
	if viewer != "text" || !editable || !xmlIsolated {
		t.Errorf("config.xml esperaba text/editable/isolated, obtuve viewer=%q editable=%v isolated=%v", viewer, editable, xmlIsolated)
	}

}
