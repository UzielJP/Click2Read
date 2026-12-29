package explorer

import (
	"archive/zip"
	"bytes"
	"math"
	"strings"
	"testing"
)

func buildComplexPPTXFixture(t *testing.T, cx, cy string) []byte {
	t.Helper()
	pngBytes := makeTinyPNG(t)
	return buildZipBytes(t, map[string][]byte{
		"[Content_Types].xml":               []byte(`<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/></Types>`),
		"_rels/.rels":                       []byte(`<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/></Relationships>`),
		"ppt/presentation.xml":              []byte(`<?xml version="1.0" encoding="UTF-8"?><p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst><p:sldId id="256" r:id="rId2"/><p:sldId id="257" r:id="rId3"/></p:sldIdLst><p:sldSz cx="` + cx + `" cy="` + cy + `"/></p:presentation>`),
		"ppt/theme/theme1.xml":              []byte(`<?xml version="1.0" encoding="UTF-8"?><a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Click2ReadTheme"><a:themeElements><a:clrScheme name="Aero"><a:accent1><a:srgbClr val="1688D8"/></a:accent1></a:clrScheme></a:themeElements></a:theme>`),
		"ppt/slideMasters/slideMaster1.xml": []byte(`<?xml version="1.0" encoding="UTF-8"?><p:sldMaster xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree/></p:cSld></p:sldMaster>`),
		"ppt/slideLayouts/slideLayout1.xml": []byte(`<?xml version="1.0" encoding="UTF-8"?><p:sldLayout xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" type="title"><p:cSld><p:spTree/></p:cSld></p:sldLayout>`),
		"ppt/media/diagrama.png":            pngBytes,
		"ppt/slides/_rels/slide1.xml.rels":  []byte(`<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/diagrama.png"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide" Target="../notesSlides/notesSlide1.xml"/></Relationships>`),
		"ppt/slides/slide1.xml":             []byte(`<?xml version="1.0" encoding="UTF-8"?><p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><p:cSld><p:bg><p:bgPr><a:gradFill><a:gsLst><a:gs pos="0"><a:srgbClr val="0E2A47"/></a:gs><a:gs pos="100000"><a:srgbClr val="1D5B8A"/></a:gs></a:gsLst></a:gradFill></p:bgPr></p:bg><p:spTree><p:sp><p:spPr><a:xfrm><a:off x="609600" y="457200"/><a:ext cx="7315200" cy="1143000"/></a:xfrm><a:solidFill><a:srgbClr val="1B4F72"/></a:solidFill><a:effectLst><a:outerShdw blurRad="50800" dist="25400"/></a:effectLst></p:spPr><p:txBody><a:p><a:pPr algn="ctr"/><a:r><a:rPr sz="3600" b="1"><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill></a:rPr><a:t>Informe Trimestral Q4</a:t></a:r></a:p></p:txBody></p:sp><p:grpSp><p:sp><p:spPr><a:xfrm><a:off x="609600" y="1828800"/><a:ext cx="3657600" cy="1371600"/></a:xfrm></p:spPr><p:txBody><a:p><a:r><a:t>Elemento agrupado A</a:t></a:r></a:p></p:txBody></p:sp></p:grpSp><p:pic><p:blipFill><a:blip r:embed="rId1"/></p:blipFill><p:spPr><a:xfrm><a:off x="5486400" y="1828800"/><a:ext cx="3048000" cy="2286000"/></a:xfrm></p:spPr></p:pic><p:graphicFrame><a:graphic><a:graphicData><a:tbl><a:tr><a:tc><a:txBody><a:p><a:r><a:t>Trimestre</a:t></a:r></a:p></a:txBody></a:tc><a:tc><a:txBody><a:p><a:r><a:t>Ingresos</a:t></a:r></a:p></a:txBody></a:tc></a:tr><a:tr><a:tc><a:txBody><a:p><a:r><a:t>Q4</a:t></a:r></a:p></a:txBody></a:tc><a:tc><a:txBody><a:p><a:r><a:t>12500</a:t></a:r></a:p></a:txBody></a:tc></a:tr></a:tbl></a:graphicData></a:graphic></p:graphicFrame><p:sp><p:nvSpPr><p:cNvPr id="9" name="Footer"/><p:cNvSpPr/><p:nvPr><p:ph type="ftr"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="609600" y="6172200"/><a:ext cx="4572000" cy="457200"/></a:xfrm></p:spPr><p:txBody><a:p><a:r><a:t>Pie de diapositiva confidencial</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`),
		"ppt/notesSlides/notesSlide1.xml":   []byte(`<?xml version="1.0" encoding="UTF-8"?><p:notes xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><p:spTree><p:sp><p:nvSpPr><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr><p:txBody><a:p><a:r><a:t>IGNORAR_MINIATURA</a:t></a:r></a:p></p:txBody></p:sp><p:sp><p:nvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:txBody><a:p><a:r><a:t>Explicar crecimiento Q3 &amp; Q4.</a:t></a:r></a:p><a:p><a:r><a:t>Mencionar meta 2027.</a:t></a:r></a:p></p:txBody></p:sp><p:sp><p:nvSpPr><p:nvPr><p:ph type="sldNum" idx="10"/></p:nvPr></p:nvSpPr><p:txBody><a:p><a:r><a:t>1</a:t></a:r></a:p></p:txBody></p:sp><p:sp><p:nvSpPr><p:nvPr><p:ph type="ftr"/></p:nvPr></p:nvSpPr><p:txBody><a:p><a:r><a:t>Pie de notas</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:notes>`),
		"ppt/slides/slide2.xml":             []byte(`<?xml version="1.0" encoding="UTF-8"?><p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><p:spTree><p:sp><p:spPr><a:xfrm><a:off x="609600" y="609600"/><a:ext cx="6096000" cy="1219200"/></a:xfrm></p:spPr><p:txBody><a:p><a:r><a:t>Conclusiones finales</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`),
	})
}

func TestPPTXComplexFixtureNotesOrientationAndEditPreservation(t *testing.T) {
	st, root := newTestStore(t)

	// 1. Presentación 16:9 compleja con theme/master/layout, grpSp, gradFill, outerShdw, tabla, imagen, footer y notas.
	raw169 := buildComplexPPTXFixture(t, "12192000", "6858000")
	writeTestFile(t, root, "informe_16_9.pptx", raw169)

	pres, err := st.ReadPPTX("informe_16_9.pptx")
	if err != nil {
		t.Fatalf("ReadPPTX(16:9): %v", err)
	}
	if pres.WidthEMU != 12192000 || pres.HeightEMU != 6858000 {
		t.Fatalf("EMU inesperados: %dx%d", pres.WidthEMU, pres.HeightEMU)
	}
	if pres.Orientation != "landscape" {
		t.Fatalf("Orientation esperada landscape, got %q", pres.Orientation)
	}
	if len(pres.Slides) != 2 {
		t.Fatalf("esperaba 2 diapositivas, got %d", len(pres.Slides))
	}
	s1 := pres.Slides[0]
	if !strings.Contains(s1.Notes, "Explicar crecimiento Q3 & Q4.") || !strings.Contains(s1.Notes, "Mencionar meta 2027.") {
		t.Fatalf("notas incompletas o mal decodificadas: %q", s1.Notes)
	}
	if strings.Contains(s1.Notes, "IGNORAR_MINIATURA") || strings.Contains(s1.Notes, "Pie de notas") || s1.Notes == "1" {
		t.Fatalf("notas incluyeron placeholders excluidos: %q", s1.Notes)
	}
	if len(s1.Tables) != 1 || len(s1.Tables[0].Rows) != 2 || s1.Tables[0].Rows[1][1] != "12500" {
		t.Fatalf("tabla PPTX inesperada: %+v", s1.Tables)
	}
	if len(s1.PlacedImages) != 1 {
		t.Fatalf("esperaba 1 imagen posicionada, got %d", len(s1.PlacedImages))
	}
	if pres.Slides[1].Notes != "" {
		t.Fatalf("slide2 no debería tener notas, got %q", pres.Slides[1].Notes)
	}

	// 2. Edición quirúrgica: actualiza texto sin perder notesSlide1.xml, imagen ni tabla.
	origNotesBytes := readZipEntryForTest(t, raw169, "ppt/notesSlides/notesSlide1.xml")
	res, err := st.EditPPTXTexts("informe_16_9.pptx", []PPTXTextEdit{
		{SlideIndex: 0, BoxIndex: 0, Text: "Informe Trimestral Q4 Actualizado"},
	}, pres.Version, "tester")
	if err != nil {
		t.Fatalf("EditPPTXTexts: %v", err)
	}
	if res.Conflict {
		t.Fatalf("conflicto inesperado al editar pptx")
	}

	afterBytes, err := readFileAll(mustResolve(t, st, "informe_16_9.pptx"))
	if err != nil {
		t.Fatalf("readFileAll post-edit: %v", err)
	}
	afterNotesBytes := readZipEntryForTest(t, afterBytes, "ppt/notesSlides/notesSlide1.xml")
	if !bytes.Equal(origNotesBytes, afterNotesBytes) {
		t.Fatalf("notesSlide1.xml fue alterado durante EditPPTXTexts")
	}

	presAfter, err := st.ReadPPTX("informe_16_9.pptx")
	if err != nil {
		t.Fatalf("ReadPPTX post-edit: %v", err)
	}
	if presAfter.Slides[0].Boxes[0].Text != "Informe Trimestral Q4 Actualizado" {
		t.Fatalf("texto editado no persistió: %q", presAfter.Slides[0].Boxes[0].Text)
	}
	if len(presAfter.Slides[0].Tables) != 1 || len(presAfter.Slides[0].PlacedImages) != 1 {
		t.Fatalf("se perdieron tablas o imágenes tras EditPPTXTexts")
	}
	if !strings.Contains(presAfter.Slides[0].Notes, "Explicar crecimiento Q3 & Q4.") {
		t.Fatalf("se perdieron notas tras EditPPTXTexts: %q", presAfter.Slides[0].Notes)
	}
}

func TestPPTXAspectRatios43PortraitSquareAndCorruptFiles(t *testing.T) {
	st, root := newTestStore(t)

	// 4:3 clásico
	writeTestFile(t, root, "clasica_4_3.pptx", buildComplexPPTXFixture(t, "9144000", "6858000"))
	p43, err := st.ReadPPTX("clasica_4_3.pptx")
	if err != nil {
		t.Fatalf("ReadPPTX(4:3): %v", err)
	}
	if p43.Orientation != "landscape" || math.Abs(p43.AspectRatio-(4.0/3.0)) > 0.01 {
		t.Fatalf("4:3 inesperado: orient=%q ar=%v", p43.Orientation, p43.AspectRatio)
	}

	// Vertical / Portrait (9:16)
	writeTestFile(t, root, "vertical_9_16.pptx", buildComplexPPTXFixture(t, "6858000", "12192000"))
	pPort, err := st.ReadPPTX("vertical_9_16.pptx")
	if err != nil {
		t.Fatalf("ReadPPTX(portrait): %v", err)
	}
	if pPort.Orientation != "portrait" || math.Abs(pPort.AspectRatio-(9.0/16.0)) > 0.01 {
		t.Fatalf("portrait inesperado: orient=%q ar=%v", pPort.Orientation, pPort.AspectRatio)
	}

	// Cuadrada (1:1)
	writeTestFile(t, root, "cuadrada.pptx", buildComplexPPTXFixture(t, "9144000", "9144000"))
	pSq, err := st.ReadPPTX("cuadrada.pptx")
	if err != nil {
		t.Fatalf("ReadPPTX(square): %v", err)
	}
	if pSq.Orientation != "square" || math.Abs(pSq.AspectRatio-1.0) > 0.01 {
		t.Fatalf("square inesperado: orient=%q ar=%v", pSq.Orientation, pSq.AspectRatio)
	}

	// Archivos corruptos / truncados / sin diapositivas deben fallar limpiamente sin panic.
	writeTestFile(t, root, "corrupto.pptx", []byte("no es un archivo zip"))
	if _, err := st.ReadPPTX("corrupto.pptx"); err == nil {
		t.Fatal("esperaba error para .pptx corrupto")
	}
	writeTestFile(t, root, "truncado.pptx", buildComplexPPTXFixture(t, "12192000", "6858000")[:128])
	if _, err := st.ReadPPTX("truncado.pptx"); err == nil {
		t.Fatal("esperaba error para .pptx truncado")
	}
	emptyZip := buildZipBytes(t, map[string][]byte{
		"ppt/presentation.xml": []byte(`<p:presentation/>`),
	})
	writeTestFile(t, root, "vacio.pptx", emptyZip)
	if _, err := st.ReadPPTX("vacio.pptx"); err == nil {
		t.Fatal("esperaba error para .pptx sin diapositivas")
	}
}

func readZipEntryForTest(t *testing.T, zipRaw []byte, name string) []byte {
	t.Helper()
	zr, err := zip.NewReader(bytes.NewReader(zipRaw), int64(len(zipRaw)))
	if err != nil {
		t.Fatalf("zip.NewReader: %v", err)
	}
	for _, f := range zr.File {
		if f.Name == name {
			data, err := readZipFileBytes(f, 4<<20)
			if err != nil {
				t.Fatalf("readZipFileBytes(%s): %v", name, err)
			}
			return data
		}
	}
	t.Fatalf("entrada ZIP %s no encontrada", name)
	return nil
}

func mustResolve(t *testing.T, st *Store, rel string) string {
	t.Helper()
	abs, _, err := st.Resolve(rel)
	if err != nil {
		t.Fatalf("Resolve(%s): %v", rel, err)
	}
	return abs
}
