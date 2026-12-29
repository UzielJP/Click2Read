package explorer

import (
	"math"
	"strings"
	"testing"
)

func TestLibreOfficeExpandedAllowlist(t *testing.T) {
	want := []string{".pub", ".doc", ".ppt", ".odt", ".odp", ".pptx", ".docx", ".xlsx", ".ods", ".rtf", ".xls"}
	for _, ext := range want {
		if !IsLibreOfficeConvertible(ext) {
			t.Errorf("esperaba %s habilitado en puente LibreOffice", ext)
		}
	}
	for _, denied := range []string{".exe", ".ps1", ".pdf", ".mp4", ".zip"} {
		if IsLibreOfficeConvertible(denied) {
			t.Errorf("no debía permitir %s en puente LibreOffice", denied)
		}
	}
}

func TestODTMetaNestedListsAndODPNotesTablesPageSize(t *testing.T) {
	st, root := newTestStore(t)
	pngBytes := makeTinyPNG(t)

	// ODT con meta.xml title, encabezado h4 y listas anidadas
	odtRaw := buildZipBytes(t, map[string][]byte{
		"meta.xml":    []byte(`<?xml version="1.0"?><office:document-meta xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:dc="http://purl.org/dc/elements/1.1/"><office:meta><dc:title>Manual Técnico ODT</dc:title></office:meta></office:document-meta>`),
		"content.xml": []byte(`<?xml version="1.0"?><office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"><office:body><office:text><text:h text:outline-level="4">Subsección 4</text:h><text:list><text:list-item><text:p>Nivel 0</text:p><text:list><text:list-item><text:p>Nivel 1</text:p></text:list-item></text:list></text:list-item></text:list></office:text></office:body></office:document-content>`),
	})
	writeTestFile(t, root, "manual.odt", odtRaw)
	odt, err := st.ReadODT("manual.odt")
	if err != nil {
		t.Fatalf("ReadODT: %v", err)
	}
	if odt.Title != "Manual Técnico ODT" {
		t.Fatalf("Title ODT inesperado: %q", odt.Title)
	}
	if len(odt.Blocks) != 3 || odt.Blocks[0].Kind != "h4" || odt.Blocks[1].Level != 0 || odt.Blocks[2].Level != 1 {
		t.Fatalf("bloques ODT inesperados: %+v", odt.Blocks)
	}

	// ODP con tamaño personalizado (4:3), tabla y notas del presentador
	odpRaw := buildZipBytes(t, map[string][]byte{
		"styles.xml":     []byte(`<?xml version="1.0"?><office:document-styles xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0"><office:automatic-styles><style:page-layout style:name="PM1"><style:page-layout-properties fo:page-width="25.4cm" fo:page-height="19.05cm"/></style:page-layout></office:automatic-styles></office:document-styles>`),
		"content.xml":    []byte(`<?xml version="1.0"?><office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:presentation="urn:oasis:names:tc:opendocument:xmlns:presentation:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"><office:body><office:presentation><draw:page><draw:frame svg:x="1cm" svg:y="1cm" svg:width="20cm" svg:height="3cm"><draw:text-box><text:p>Título 4:3</text:p></draw:text-box></draw:frame><draw:frame svg:x="1cm" svg:y="5cm" svg:width="20cm" svg:height="8cm"><table:table><table:table-row><table:table-cell><text:p>KPI</text:p></table:table-cell><table:table-cell><text:p>98%</text:p></table:table-cell></table:table-row></table:table></draw:frame><presentation:notes><draw:frame presentation:class="page"><draw:text-box><text:p>MINIATURA_IGNORAR</text:p></draw:text-box></draw:frame><draw:frame presentation:class="notes"><draw:text-box><text:p>Explicar KPI principal</text:p></draw:text-box></draw:frame></presentation:notes></draw:page></office:presentation></office:body></office:document-content>`),
		"Pictures/p.png": pngBytes,
	})
	writeTestFile(t, root, "deck43.odp", odpRaw)
	odp, err := st.ReadODP("deck43.odp")
	if err != nil {
		t.Fatalf("ReadODP: %v", err)
	}
	if math.Abs(odp.AspectRatio-(4.0/3.0)) > 0.02 || odp.Orientation != "landscape" {
		t.Fatalf("tamaño ODP inesperado: ar=%v orient=%q", odp.AspectRatio, odp.Orientation)
	}
	if len(odp.Slides[0].Tables) != 1 || odp.Slides[0].Tables[0].Rows[0][1] != "98%" {
		t.Fatalf("tabla ODP inesperada: %+v", odp.Slides[0].Tables)
	}
	if odp.Slides[0].Notes != "Explicar KPI principal" {
		t.Fatalf("notas ODP inesperadas: %q", odp.Slides[0].Notes)
	}
}

func TestRTFRichHeadingsListsTables(t *testing.T) {
	st, root := newTestStore(t)
	rtfRaw := []byte(`{\rtf1\ansi\pard\fs40\b Informe\b0\fs24\par\bullet Primer punto\par\trowd Col1\cell Col2\row\pard Final \emdash ok}`)
	writeTestFile(t, root, "rico.rtf", rtfRaw)
	doc, err := st.ReadRTF("rico.rtf")
	if err != nil {
		t.Fatalf("ReadRTF: %v", err)
	}
	if len(doc.Blocks) < 3 {
		t.Fatalf("esperaba >=3 bloques RTF, got %+v", doc.Blocks)
	}
	if doc.Blocks[0].Kind != "h1" || doc.Blocks[0].Text != "Informe" {
		t.Fatalf("encabezado RTF inesperado: %+v", doc.Blocks[0])
	}
	if doc.Blocks[1].Kind != "li" || !strings.Contains(doc.Blocks[1].Text, "Primer punto") {
		t.Fatalf("lista RTF inesperada: %+v", doc.Blocks[1])
	}
	if len(doc.Tables) != 1 || doc.Tables[0].Rows[0][0] != "Col1" || doc.Tables[0].Rows[0][1] != "Col2" {
		t.Fatalf("tabla RTF inesperada: %+v", doc.Tables)
	}
	if !strings.Contains(doc.Blocks[len(doc.Blocks)-1].Text, "—") {
		t.Fatalf("emdash RTF no decodificado: %+v", doc.Blocks[len(doc.Blocks)-1])
	}
}

func TestXPSReadMultiPageImageAndCorrupt(t *testing.T) {
	st, root := newTestStore(t)
	pngBytes := makeTinyPNG(t)

	xpsRaw := buildZipBytes(t, map[string][]byte{
		"Documents/1/Pages/1.fpage":     []byte(`<?xml version="1.0"?><FixedPage><Glyphs OriginX="40" OriginY="50" UnicodeString="Hola"/><Glyphs OriginX="90" OriginY="51" UnicodeString="XPS"/><Glyphs OriginX="40" OriginY="80" UnicodeString="Segunda línea"/></FixedPage>`),
		"Documents/1/Pages/2.fpage":     []byte(`<?xml version="1.0"?><FixedPage><Glyphs OriginX="40" OriginY="50" UnicodeString="Página dos final"/></FixedPage>`),
		"Documents/1/Resources/fig.png": pngBytes,
	})
	writeTestFile(t, root, "doc.xps", xpsRaw)
	doc, err := st.ReadXPS("doc.xps")
	if err != nil {
		t.Fatalf("ReadXPS: %v", err)
	}
	if doc.Format != "xps" || len(doc.Blocks) < 4 || len(doc.Images) != 1 {
		t.Fatalf("ReadXPS inesperado: %+v", doc)
	}
	var joined []string
	for _, b := range doc.Blocks {
		joined = append(joined, b.Text)
	}
	all := strings.Join(joined, "\n")
	if !strings.Contains(all, "Hola XPS") || !strings.Contains(all, "Segunda línea") || !strings.Contains(all, "Página dos final") {
		t.Fatalf("texto XPS incompleto: %q", all)
	}

	writeTestFile(t, root, "roto.xps", []byte("no es zip"))
	if _, err := st.ReadXPS("roto.xps"); err == nil {
		t.Fatal("esperaba error para XPS corrupto")
	}
	writeTestFile(t, root, "vacio.oxps", buildZipBytes(t, map[string][]byte{"a.txt": []byte("x")}))
	if _, err := st.ReadXPS("vacio.oxps"); err == nil {
		t.Fatal("esperaba error para OXPS sin .fpage")
	}
}
