package explorer

import (
	"archive/zip"
	"bytes"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"path"
	"regexp"
	"sort"
	"strconv"
	"strings"
)

// ---- PowerPoint (.pptx) ----

type PPTXTextBox struct {
	Index    int     `json:"index"`
	Text     string  `json:"text"`
	XPercent float64 `json:"xPercent,omitempty"`
	YPercent float64 `json:"yPercent,omitempty"`
	WPercent float64 `json:"wPercent,omitempty"`
	HPercent float64 `json:"hPercent,omitempty"`
	ColorHex string  `json:"colorHex,omitempty"`
	FillHex  string  `json:"fillHex,omitempty"`
	FontPt   int     `json:"fontPt,omitempty"`
	Bold     bool    `json:"bold,omitempty"`
	Align    string  `json:"align,omitempty"`
}

type PPTXPlacedImage struct {
	Name     string  `json:"name"`
	Mime     string  `json:"mime"`
	DataURI  string  `json:"dataUri"`
	XPercent float64 `json:"xPercent,omitempty"`
	YPercent float64 `json:"yPercent,omitempty"`
	WPercent float64 `json:"wPercent,omitempty"`
	HPercent float64 `json:"hPercent,omitempty"`
}

type PPTXSlide struct {
	Index        int               `json:"index"`
	TargetPath   string            `json:"targetPath"`
	BgColorHex   string            `json:"bgColorHex,omitempty"`
	Boxes        []PPTXTextBox     `json:"boxes"`
	Images       []DOCXImage       `json:"images,omitempty"`
	PlacedImages []PPTXPlacedImage `json:"placedImages,omitempty"`
	Tables       []DOCXTable       `json:"tables,omitempty"`
	Notes        string            `json:"notes,omitempty"`
}

type PPTXPresentation struct {
	RelPath     string      `json:"relPath"`
	Version     string      `json:"version"`
	AspectRatio float64     `json:"aspectRatio,omitempty"`
	WidthEMU    int64       `json:"widthEmu,omitempty"`
	HeightEMU   int64       `json:"heightEmu,omitempty"`
	Orientation string      `json:"orientation,omitempty"`
	Slides      []PPTXSlide `json:"slides"`
}

type PPTXTextEdit struct {
	SlideIndex int    `json:"slideIndex"`
	BoxIndex   int    `json:"boxIndex"`
	Text       string `json:"text"`
}

// ReadPPTX lee diapositivas, textos, posiciones/colores/fuentes e imágenes de .pptx (H5-06, H5-07).
func (s *Store) ReadPPTX(relPath string) (PPTXPresentation, error) {
	abs, cleanRel, err := s.Resolve(relPath)
	if err != nil {
		return PPTXPresentation{}, err
	}
	entry, err := s.Stat(cleanRel)
	if err != nil {
		return PPTXPresentation{}, err
	}
	zr, err := zip.OpenReader(abs)
	if err != nil {
		return PPTXPresentation{}, fmt.Errorf("archivo .pptx inválido: %w", err)
	}
	defer zr.Close()

	files := indexZipFiles(zr.File)
	slidePaths := listPPTXSlidePaths(files)
	if len(slidePaths) == 0 {
		return PPTXPresentation{}, errors.New("el archivo .pptx no contiene diapositivas")
	}

	slideW, slideH := parsePPTXSlideSize(files["ppt/presentation.xml"])
	aspect := slideW / slideH
	if aspect < 0.35 || aspect > 3.5 {
		aspect = 16.0 / 9.0
	}
	orientation := "square"
	if slideH > slideW*1.02 {
		orientation = "portrait"
	} else if slideW > slideH*1.02 {
		orientation = "landscape"
	}

	pres := PPTXPresentation{
		RelPath:     cleanRel,
		Version:     entry.Version,
		AspectRatio: aspect,
		WidthEMU:    int64(slideW),
		HeightEMU:   int64(slideH),
		Orientation: orientation,
		Slides:      make([]PPTXSlide, 0, len(slidePaths)),
	}
	for idx, sp := range slidePaths {
		zf := files[sp]
		if zf == nil {
			continue
		}
		raw, err := readZipFileBytes(zf, 8<<20)
		if err != nil {
			return PPTXPresentation{}, err
		}
		relsPath := path.Dir(sp) + "/_rels/" + path.Base(sp) + ".rels"
		rels := parseOOXMLRels(files[relsPath], path.Dir(sp))
		boxes, bgHex, placedImgs, tables := parsePPTXSlideRichXML(raw, slideW, slideH, rels, files)
		var imgs []DOCXImage
		seenImg := map[string]bool{}
		for _, pi := range placedImgs {
			seenImg[pi.Name] = true
		}
		for _, target := range rels {
			if strings.Contains(target, "/media/") {
				if mf := files[target]; mf != nil {
					if img, ok := zipFileToDataURI(mf); ok {
						imgs = append(imgs, img)
					}
				}
			}
		}
		notes := ""
		for _, target := range rels {
			if strings.Contains(strings.ToLower(target), "/notesslides/") {
				if nf := files[target]; nf != nil {
					if nRaw, nErr := readZipFileBytes(nf, 4<<20); nErr == nil {
						if parsed := parsePPTXNotesXML(nRaw); parsed != "" {
							notes = parsed
							break
						}
					}
				}
			}
		}
		pres.Slides = append(pres.Slides, PPTXSlide{
			Index:        idx,
			TargetPath:   sp,
			BgColorHex:   bgHex,
			Boxes:        boxes,
			Images:       imgs,
			PlacedImages: placedImgs,
			Tables:       tables,
			Notes:        notes,
		})
	}
	return pres, nil
}

// EditPPTXTexts actualiza textos de cuadros de texto en diapositivas preservando
// el resto del archivo .pptx intacto (H5-08, Guía G).
func (s *Store) EditPPTXTexts(relPath string, edits []PPTXTextEdit, expectedVersion, author string) (SaveResult, error) {
	if len(edits) == 0 {
		return SaveResult{}, errors.New("no hay cambios de texto para guardar")
	}
	abs, cleanRel, err := s.Resolve(relPath)
	if err != nil {
		return SaveResult{}, err
	}
	origBytes, err := readFileAll(abs)
	if err != nil {
		return SaveResult{}, err
	}
	zr, err := zip.NewReader(bytes.NewReader(origBytes), int64(len(origBytes)))
	if err != nil {
		return SaveResult{}, fmt.Errorf(".pptx inválido: %w", err)
	}
	files := indexZipFiles(zr.File)
	slidePaths := listPPTXSlidePaths(files)

	bySlide := map[string]map[int]string{}
	for _, ed := range edits {
		if ed.SlideIndex < 0 || ed.SlideIndex >= len(slidePaths) {
			return SaveResult{}, fmt.Errorf("diapositiva fuera de rango: %d", ed.SlideIndex)
		}
		sp := slidePaths[ed.SlideIndex]
		if bySlide[sp] == nil {
			bySlide[sp] = map[int]string{}
		}
		bySlide[sp][ed.BoxIndex] = ed.Text
	}

	replacements := map[string][]byte{}
	for sp, boxEdits := range bySlide {
		raw, err := readZipFileBytes(files[sp], 8<<20)
		if err != nil {
			return SaveResult{}, err
		}
		patched, err := patchPPTXSlideXML(raw, boxEdits)
		if err != nil {
			return SaveResult{}, err
		}
		replacements[sp] = patched
	}

	outBytes, err := rebuildZipWithReplacements(zr.File, replacements)
	if err != nil {
		return SaveResult{}, err
	}
	return s.SaveFile(cleanRel, outBytes, SaveOptions{
		ExpectedVersion: expectedVersion,
		Author:          author,
		Note:            fmt.Sprintf("edición de %d texto(s) en .pptx", len(edits)),
		Validator:       validateOOXMLZip,
	})
}

func listPPTXSlidePaths(files map[string]*zip.File) []string {
	var paths []string
	slideNumRe := regexp.MustCompile(`^ppt/slides/slide(\d+)\.xml$`)
	for name := range files {
		if slideNumRe.MatchString(name) {
			paths = append(paths, name)
		}
	}
	sort.Slice(paths, func(i, j int) bool {
		mi := slideNumRe.FindStringSubmatch(paths[i])
		mj := slideNumRe.FindStringSubmatch(paths[j])
		ni, _ := strconv.Atoi(mi[1])
		nj, _ := strconv.Atoi(mj[1])
		return ni < nj
	})
	return paths
}

func parsePPTXSlideSize(zf *zip.File) (float64, float64) {
	// Estándar moderno 16:9 (12192000 x 6858000 EMU); 4:3 clásico es 9144000 x 6858000.
	const defW = 12192000.0
	const defH = 6858000.0
	if zf == nil {
		return defW, defH
	}
	raw, err := readZipFileBytes(zf, 2<<20)
	if err != nil {
		return defW, defH
	}
	re := regexp.MustCompile(`<p:sldSz\b[^>]*cx="(\d+)"[^>]*cy="(\d+)"`)
	if m := re.FindSubmatch(raw); len(m) == 3 {
		w, _ := strconv.ParseFloat(string(m[1]), 64)
		h, _ := strconv.ParseFloat(string(m[2]), 64)
		if w > 0 && h > 0 {
			return w, h
		}
	}
	return defW, defH
}

func parsePPTXSlideXML(raw []byte) []PPTXTextBox {
	boxes, _, _, _ := parsePPTXSlideRichXML(raw, 12192000.0, 6858000.0, nil, nil)
	return boxes
}

func parsePPTXSlideRichXML(raw []byte, slideW, slideH float64, rels map[string]string, files map[string]*zip.File) ([]PPTXTextBox, string, []PPTXPlacedImage, []DOCXTable) {
	if slideW <= 0 {
		slideW = 12192000.0
	}
	if slideH <= 0 {
		slideH = 6858000.0
	}
	src := string(raw)

	// Fondo de diapositiva (<p:bg>...<a:srgbClr val="..."/>...</p:bg>)
	bgHex := ""
	bgRe := regexp.MustCompile(`(?s)<p:bg\b[^>]*>.*?</p:bg>`)
	colorRe := regexp.MustCompile(`<a:srgbClr\b[^>]*val="([0-9A-Fa-f]{6})"`)
	if bgBlock := bgRe.FindString(src); bgBlock != "" {
		if m := colorRe.FindStringSubmatch(bgBlock); len(m) == 2 {
			bgHex = "#" + strings.ToUpper(m[1])
		}
	}

	spRe := regexp.MustCompile(`(?s)<p:sp\b[^>]*>.*?</p:sp>`)
	spPrRe := regexp.MustCompile(`(?s)<p:spPr\b[^>]*>.*?</p:spPr>`)
	txBodyRe := regexp.MustCompile(`(?s)<p:txBody\b[^>]*>.*?</p:txBody>`)
	paraRe := regexp.MustCompile(`(?s)<a:p\b[^>]*>.*?</a:p>`)
	tRe := regexp.MustCompile(`(?s)<a:t\b[^>]*>(.*?)</a:t>`)
	offRe := regexp.MustCompile(`<a:off\b[^>]*x="(-?\d+)"[^>]*y="(-?\d+)"`)
	extRe := regexp.MustCompile(`<a:ext\b[^>]*cx="(\d+)"[^>]*cy="(\d+)"`)
	szRe := regexp.MustCompile(`<a:rPr\b[^>]*sz="(\d+)"`)
	boldRe := regexp.MustCompile(`<a:rPr\b[^>]*\bb="1"`)
	algnRe := regexp.MustCompile(`<a:pPr\b[^>]*\balgn="([a-z]+)"`)

	shapes := spRe.FindAllString(src, -1)
	var boxes []PPTXTextBox
	for _, sh := range shapes {
		if !tRe.MatchString(sh) {
			continue
		}
		txBody := txBodyRe.FindString(sh)
		if txBody == "" {
			txBody = sh
		}
		var paraLines []string
		for _, pBlock := range paraRe.FindAllString(txBody, -1) {
			tm := tRe.FindAllStringSubmatch(pBlock, -1)
			if len(tm) == 0 {
				continue
			}
			var line strings.Builder
			for _, m := range tm {
				line.WriteString(unescapeXMLText(m[1]))
			}
			paraLines = append(paraLines, line.String())
		}
		if len(paraLines) == 0 {
			for _, m := range tRe.FindAllStringSubmatch(sh, -1) {
				paraLines = append(paraLines, unescapeXMLText(m[1]))
			}
		}
		box := PPTXTextBox{
			Index: len(boxes),
			Text:  strings.Join(paraLines, "\n"),
		}
		spPr := spPrRe.FindString(sh)
		geomSrc := spPr
		if geomSrc == "" {
			geomSrc = sh
		}
		if m := offRe.FindStringSubmatch(geomSrc); len(m) == 3 {
			x, _ := strconv.ParseFloat(m[1], 64)
			y, _ := strconv.ParseFloat(m[2], 64)
			box.XPercent = clampPercent(x / slideW * 100)
			box.YPercent = clampPercent(y / slideH * 100)
		}
		if m := extRe.FindStringSubmatch(geomSrc); len(m) == 3 {
			w, _ := strconv.ParseFloat(m[1], 64)
			h, _ := strconv.ParseFloat(m[2], 64)
			box.WPercent = clampPercent(w / slideW * 100)
			box.HPercent = clampPercent(h / slideH * 100)
		}
		if spPr != "" {
			if m := colorRe.FindStringSubmatch(spPr); len(m) == 2 {
				box.FillHex = "#" + strings.ToUpper(m[1])
			}
		}
		if m := colorRe.FindStringSubmatch(txBody); len(m) == 2 {
			box.ColorHex = "#" + strings.ToUpper(m[1])
		}
		if m := szRe.FindStringSubmatch(txBody); len(m) == 2 {
			sz, _ := strconv.Atoi(m[1])
			if sz > 0 {
				box.FontPt = sz / 100
			}
		}
		box.Bold = boldRe.MatchString(txBody)
		if m := algnRe.FindStringSubmatch(txBody); len(m) == 2 {
			switch m[1] {
			case "ctr":
				box.Align = "center"
			case "r":
				box.Align = "right"
			case "just":
				box.Align = "justify"
			default:
				box.Align = "left"
			}
		}
		boxes = append(boxes, box)
	}

	// Imágenes posicionadas (<p:pic> con r:embed + <a:off>/<a:ext>).
	picRe := regexp.MustCompile(`(?s)<p:pic\b[^>]*>.*?</p:pic>`)
	embedRe := regexp.MustCompile(`\br:embed="([^"]+)"`)
	var placedImgs []PPTXPlacedImage
	for _, pic := range picRe.FindAllString(src, -1) {
		em := embedRe.FindStringSubmatch(pic)
		if len(em) != 2 {
			continue
		}
		target := rels[em[1]]
		mf := files[target]
		if mf == nil {
			continue
		}
		img, ok := zipFileToDataURI(mf)
		if !ok {
			continue
		}
		pi := PPTXPlacedImage{
			Name:    img.Name,
			Mime:    img.Mime,
			DataURI: img.DataURI,
		}
		if m := offRe.FindStringSubmatch(pic); len(m) == 3 {
			x, _ := strconv.ParseFloat(m[1], 64)
			y, _ := strconv.ParseFloat(m[2], 64)
			pi.XPercent = clampPercent(x / slideW * 100)
			pi.YPercent = clampPercent(y / slideH * 100)
		}
		if m := extRe.FindStringSubmatch(pic); len(m) == 3 {
			w, _ := strconv.ParseFloat(m[1], 64)
			h, _ := strconv.ParseFloat(m[2], 64)
			pi.WPercent = clampPercent(w / slideW * 100)
			pi.HPercent = clampPercent(h / slideH * 100)
		}
		placedImgs = append(placedImgs, pi)
	}

	// Tablas dentro de la diapositiva (<a:tbl>).
	tblRe := regexp.MustCompile(`(?s)<a:tbl\b[^>]*>.*?</a:tbl>`)
	trRe := regexp.MustCompile(`(?s)<a:tr\b[^>]*>.*?</a:tr>`)
	tcRe := regexp.MustCompile(`(?s)<a:tc\b[^>]*>.*?</a:tc>`)
	var tables []DOCXTable
	for _, tbBlock := range tblRe.FindAllString(src, -1) {
		var tbl DOCXTable
		for _, rowBlock := range trRe.FindAllString(tbBlock, -1) {
			var cells []string
			for _, cellBlock := range tcRe.FindAllString(rowBlock, -1) {
				var parts []string
				for _, tm := range tRe.FindAllStringSubmatch(cellBlock, -1) {
					parts = append(parts, unescapeXMLText(tm[1]))
				}
				cells = append(cells, strings.TrimSpace(strings.Join(parts, " ")))
			}
			if len(cells) > 0 {
				tbl.Rows = append(tbl.Rows, cells)
			}
		}
		if len(tbl.Rows) > 0 {
			tables = append(tables, tbl)
		}
	}

	return boxes, bgHex, placedImgs, tables
}

func parsePPTXNotesXML(raw []byte) string {
	src := string(raw)
	spRe := regexp.MustCompile(`(?s)<p:sp\b[^>]*>.*?</p:sp>`)
	skipPhRe := regexp.MustCompile(`<p:ph\b[^>]*\btype=["'](?:sldNum|sldImg|hdr|ftr|dt)["']`)
	paraRe := regexp.MustCompile(`(?s)<a:p\b[^>]*>.*?</a:p>`)
	tRe := regexp.MustCompile(`(?s)<a:t\b[^>]*>(.*?)</a:t>`)

	var lines []string
	for _, sh := range spRe.FindAllString(src, -1) {
		if skipPhRe.MatchString(sh) {
			continue
		}
		for _, pBlock := range paraRe.FindAllString(sh, -1) {
			tm := tRe.FindAllStringSubmatch(pBlock, -1)
			if len(tm) == 0 {
				continue
			}
			var line strings.Builder
			for _, m := range tm {
				line.WriteString(unescapeXMLText(m[1]))
			}
			trimmed := strings.TrimSpace(line.String())
			if trimmed != "" {
				lines = append(lines, trimmed)
			}
		}
	}
	return strings.TrimSpace(strings.Join(lines, "\n"))
}

func patchPPTXSlideXML(raw []byte, boxEdits map[int]string) ([]byte, error) {
	spRe := regexp.MustCompile(`(?s)<p:sp\b[^>]*>.*?</p:sp>`)
	tRe := regexp.MustCompile(`(?s)<a:t\b[^>]*>.*?</a:t>`)
	boxIdx := 0
	patched := spRe.ReplaceAllStringFunc(string(raw), func(sh string) string {
		if !tRe.MatchString(sh) {
			return sh
		}
		curIdx := boxIdx
		boxIdx++
		newText, ok := boxEdits[curIdx]
		if !ok {
			return sh
		}
		first := true
		return tRe.ReplaceAllStringFunc(sh, func(tok string) string {
			if first {
				first = false
				return "<a:t>" + escapeXMLText(newText) + "</a:t>"
			}
			return "<a:t></a:t>"
		})
	})
	dec := xml.NewDecoder(strings.NewReader(patched))
	for {
		if _, err := dec.Token(); err != nil {
			if err == io.EOF {
				break
			}
			return nil, fmt.Errorf("XML resultante inválido en pptx: %w", err)
		}
	}
	return []byte(patched), nil
}
