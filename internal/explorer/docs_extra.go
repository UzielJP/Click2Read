package explorer

import (
	"archive/zip"
	"bytes"
	"compress/zlib"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"path"
	"strconv"
	"strings"
	"unicode/utf16"
)

// ---- Lectores OpenDocument (.odt, .odp), RTF (.rtf) y binarios legados OLE2 (.pub, .doc, .ppt) ----

type RichDocBlock struct {
	Kind  string `json:"kind"` // "h1", "h2", "h3", "h4", "p", "li"
	Text  string `json:"text"`
	Level int    `json:"level,omitempty"`
}

type RichDocument struct {
	RelPath string         `json:"relPath"`
	Format  string         `json:"format"` // "odt", "rtf", "pub", "doc", "ppt", "xps", "oxps"
	Title   string         `json:"title,omitempty"`
	Notice  string         `json:"notice,omitempty"`
	Blocks  []RichDocBlock `json:"blocks"`
	Tables  []DOCXTable    `json:"tables,omitempty"`
	Images  []DOCXImage    `json:"images,omitempty"`
}

// ReadODT lee encabezados, párrafos, listas anidadas, tablas e imágenes incrustadas de LibreOffice Writer (.odt).
func (s *Store) ReadODT(relPath string) (RichDocument, error) {
	abs, cleanRel, err := s.Resolve(relPath)
	if err != nil {
		return RichDocument{}, err
	}
	zr, err := zip.OpenReader(abs)
	if err != nil {
		return RichDocument{}, fmt.Errorf("archivo .odt inválido: %w", err)
	}
	defer zr.Close()

	files := indexZipFiles(zr.File)
	cf := files["content.xml"]
	if cf == nil {
		return RichDocument{}, errors.New("falta content.xml dentro del .odt")
	}
	raw, err := readZipFileBytes(cf, 16<<20)
	if err != nil {
		return RichDocument{}, err
	}

	title := parseODTMetaTitle(files["meta.xml"])
	blocks, tables := parseODTContentXML(raw)
	images := extractEmbeddedMedia(zr.File, "Pictures/", 40)
	return RichDocument{
		RelPath: cleanRel,
		Format:  "odt",
		Title:   title,
		Blocks:  blocks,
		Tables:  tables,
		Images:  images,
	}, nil
}

func parseODTMetaTitle(zf *zip.File) string {
	if zf == nil {
		return ""
	}
	raw, err := readZipFileBytes(zf, 1<<20)
	if err != nil {
		return ""
	}
	dec := xml.NewDecoder(bytes.NewReader(raw))
	inTitle := false
	var buf strings.Builder
	for {
		tok, err := dec.Token()
		if err != nil {
			break
		}
		switch t := tok.(type) {
		case xml.StartElement:
			if t.Name.Local == "title" {
				inTitle = true
				buf.Reset()
			}
		case xml.CharData:
			if inTitle {
				buf.Write(t)
			}
		case xml.EndElement:
			if t.Name.Local == "title" && inTitle {
				return strings.TrimSpace(buf.String())
			}
		}
	}
	return ""
}

func parseODTContentXML(raw []byte) ([]RichDocBlock, []DOCXTable) {
	dec := xml.NewDecoder(bytes.NewReader(raw))
	var blocks []RichDocBlock
	var tables []DOCXTable

	inTable := 0
	var curTable *DOCXTable
	var curRow []string
	var curCell strings.Builder
	inCell := false

	curKind := ""
	curLevel := 0
	var curText strings.Builder
	inList := 0

	for {
		tok, err := dec.Token()
		if err != nil {
			break
		}
		switch t := tok.(type) {
		case xml.StartElement:
			switch t.Name.Local {
			case "table":
				inTable++
				if inTable == 1 {
					curTable = &DOCXTable{}
				}
			case "table-row":
				if inTable == 1 {
					curRow = nil
				}
			case "table-cell":
				if inTable == 1 {
					inCell = true
					curCell.Reset()
				}
			case "list":
				inList++
			case "h":
				if inTable == 0 {
					lvl := 1
					for _, a := range t.Attr {
						if a.Name.Local == "outline-level" {
							if n, err := strconv.Atoi(a.Value); err == nil && n >= 1 && n <= 4 {
								lvl = n
							}
						}
					}
					curKind = fmt.Sprintf("h%d", lvl)
					curLevel = 0
					curText.Reset()
				}
			case "p":
				if inTable == 0 {
					if inList > 0 {
						curKind = "li"
						curLevel = inList - 1
					} else {
						curKind = "p"
						curLevel = 0
					}
					curText.Reset()
				}
			case "tab":
				if curKind != "" {
					curText.WriteByte('\t')
				} else if inCell {
					curCell.WriteByte('\t')
				}
			case "line-break":
				if curKind != "" {
					curText.WriteByte('\n')
				} else if inCell {
					curCell.WriteByte('\n')
				}
			case "s":
				if curKind != "" {
					curText.WriteByte(' ')
				} else if inCell {
					curCell.WriteByte(' ')
				}
			}
		case xml.CharData:
			if inCell {
				curCell.Write(t)
			} else if curKind != "" {
				curText.Write(t)
			}
		case xml.EndElement:
			switch t.Name.Local {
			case "list":
				if inList > 0 {
					inList--
				}
			case "h", "p":
				if inTable == 0 && curKind != "" {
					txt := strings.TrimSpace(curText.String())
					if txt != "" {
						blocks = append(blocks, RichDocBlock{Kind: curKind, Text: txt, Level: curLevel})
					}
					curKind = ""
					curLevel = 0
				} else if inCell && curCell.Len() > 0 {
					curCell.WriteByte('\n')
				}
			case "table-cell":
				if inTable == 1 && inCell {
					curRow = append(curRow, strings.TrimSpace(curCell.String()))
					inCell = false
				}
			case "table-row":
				if inTable == 1 && curTable != nil && len(curRow) > 0 {
					curTable.Rows = append(curTable.Rows, curRow)
				}
			case "table":
				if inTable == 1 && curTable != nil && len(curTable.Rows) > 0 {
					tables = append(tables, *curTable)
					curTable = nil
				}
				if inTable > 0 {
					inTable--
				}
			}
		}
	}
	return blocks, tables
}

// ReadODP lee presentaciones de LibreOffice Impress (.odp) en el mismo formato
// de diapositivas que PowerPoint (tamaño real de página, tablas y notas del presentador).
func (s *Store) ReadODP(relPath string) (PPTXPresentation, error) {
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
		return PPTXPresentation{}, fmt.Errorf("archivo .odp inválido: %w", err)
	}
	defer zr.Close()

	files := indexZipFiles(zr.File)
	cf := files["content.xml"]
	if cf == nil {
		return PPTXPresentation{}, errors.New("falta content.xml dentro del .odp")
	}
	raw, err := readZipFileBytes(cf, 16<<20)
	if err != nil {
		return PPTXPresentation{}, err
	}

	slideW, slideH := parseODPPageSizeCm(files["styles.xml"])
	slides := parseODPContentXMLWithSize(raw, files, slideW, slideH)
	if len(slides) == 0 {
		return PPTXPresentation{}, errors.New("el archivo .odp no contiene diapositivas legibles")
	}
	aspect := slideW / slideH
	if aspect < 0.35 || aspect > 3.5 {
		aspect = 16.0 / 9.0
	}
	orient := "square"
	if slideH > slideW*1.02 {
		orient = "portrait"
	} else if slideW > slideH*1.02 {
		orient = "landscape"
	}
	const cmToEMU = 360000.0
	return PPTXPresentation{
		RelPath:     cleanRel,
		Version:     entry.Version,
		AspectRatio: aspect,
		WidthEMU:    int64(slideW * cmToEMU),
		HeightEMU:   int64(slideH * cmToEMU),
		Orientation: orient,
		Slides:      slides,
	}, nil
}

func parseODPLenCm(v string) float64 {
	v = strings.TrimSpace(v)
	switch {
	case strings.HasSuffix(v, "cm"):
		n, _ := strconv.ParseFloat(strings.TrimSuffix(v, "cm"), 64)
		return n
	case strings.HasSuffix(v, "mm"):
		n, _ := strconv.ParseFloat(strings.TrimSuffix(v, "mm"), 64)
		return n / 10.0
	case strings.HasSuffix(v, "in"):
		n, _ := strconv.ParseFloat(strings.TrimSuffix(v, "in"), 64)
		return n * 2.54
	case strings.HasSuffix(v, "pt"):
		n, _ := strconv.ParseFloat(strings.TrimSuffix(v, "pt"), 64)
		return n * 2.54 / 72.0
	default:
		n, _ := strconv.ParseFloat(v, 64)
		return n
	}
}

func parseODPPageSizeCm(zf *zip.File) (float64, float64) {
	const defW = 28.0
	const defH = 15.75
	if zf == nil {
		return defW, defH
	}
	raw, err := readZipFileBytes(zf, 4<<20)
	if err != nil {
		return defW, defH
	}
	dec := xml.NewDecoder(bytes.NewReader(raw))
	for {
		tok, err := dec.Token()
		if err != nil {
			break
		}
		if se, ok := tok.(xml.StartElement); ok && se.Name.Local == "page-layout-properties" {
			var w, h float64
			for _, a := range se.Attr {
				switch a.Name.Local {
				case "page-width":
					w = parseODPLenCm(a.Value)
				case "page-height":
					h = parseODPLenCm(a.Value)
				}
			}
			if w > 1 && h > 1 {
				return w, h
			}
		}
	}
	return defW, defH
}

func parseODPContentXML(raw []byte, files map[string]*zip.File) []PPTXSlide {
	return parseODPContentXMLWithSize(raw, files, 28.0, 15.75)
}

func parseODPContentXMLWithSize(raw []byte, files map[string]*zip.File, slideW, slideH float64) []PPTXSlide {
	if slideW <= 0 {
		slideW = 28.0
	}
	if slideH <= 0 {
		slideH = 15.75
	}

	dec := xml.NewDecoder(bytes.NewReader(raw))
	var slides []PPTXSlide
	var curSlide *PPTXSlide
	inFrame := false
	inNotes := false
	inNotesSkipFrame := false
	inTable := 0
	var curTable *DOCXTable
	var curRow []string
	var curCell strings.Builder
	inCell := false
	var noteLines []string
	var fx, fy, fw, fh float64
	var frameLines []string
	var curP strings.Builder
	inP := false

	for {
		tok, err := dec.Token()
		if err != nil {
			break
		}
		switch t := tok.(type) {
		case xml.StartElement:
			switch t.Name.Local {
			case "page":
				curSlide = &PPTXSlide{
					Index:      len(slides),
					TargetPath: fmt.Sprintf("slide-%d", len(slides)+1),
					BgColorHex: "#FFFFFF",
				}
				noteLines = nil
			case "notes":
				if curSlide != nil {
					inNotes = true
				}
			case "frame":
				if curSlide != nil {
					inFrame = true
					inNotesSkipFrame = false
					fx, fy, fw, fh = 0, 0, 0, 0
					frameLines = nil
					for _, a := range t.Attr {
						switch a.Name.Local {
						case "x":
							fx = parseODPLenCm(a.Value)
						case "y":
							fy = parseODPLenCm(a.Value)
						case "width":
							fw = parseODPLenCm(a.Value)
						case "height":
							fh = parseODPLenCm(a.Value)
						case "class":
							if inNotes && (a.Value == "page" || a.Value == "page-number" || a.Value == "header" || a.Value == "footer" || a.Value == "date-time") {
								inNotesSkipFrame = true
							}
						}
					}
				}
			case "table":
				if curSlide != nil && !inNotes {
					inTable++
					if inTable == 1 {
						curTable = &DOCXTable{}
					}
				}
			case "table-row":
				if inTable == 1 {
					curRow = nil
				}
			case "table-cell":
				if inTable == 1 {
					inCell = true
					curCell.Reset()
				}
			case "image":
				if curSlide != nil && inFrame && !inNotes {
					for _, a := range t.Attr {
						if a.Name.Local == "href" {
							cleanHref := strings.TrimPrefix(path.Clean("/"+a.Value), "/")
							if mf := files[cleanHref]; mf != nil {
								if img, ok := zipFileToDataURI(mf); ok {
									curSlide.PlacedImages = append(curSlide.PlacedImages, PPTXPlacedImage{
										Name:     img.Name,
										Mime:     img.Mime,
										DataURI:  img.DataURI,
										XPercent: clampPercent(fx / slideW * 100),
										YPercent: clampPercent(fy / slideH * 100),
										WPercent: clampPercent(fw / slideW * 100),
										HPercent: clampPercent(fh / slideH * 100),
									})
								}
							}
						}
					}
				}
			case "p":
				if inFrame && inTable == 0 {
					inP = true
					curP.Reset()
				}
			case "s":
				if inCell {
					curCell.WriteByte(' ')
				} else if inP {
					curP.WriteByte(' ')
				}
			case "tab":
				if inCell {
					curCell.WriteByte('\t')
				} else if inP {
					curP.WriteByte('\t')
				}
			}
		case xml.CharData:
			if inCell {
				curCell.Write(t)
			} else if inFrame && inP {
				curP.Write(t)
			}
		case xml.EndElement:
			switch t.Name.Local {
			case "p":
				if inFrame && inP && inTable == 0 {
					txt := strings.TrimSpace(curP.String())
					if txt != "" {
						frameLines = append(frameLines, txt)
					}
					inP = false
				} else if inCell && curCell.Len() > 0 {
					curCell.WriteByte(' ')
				}
			case "table-cell":
				if inTable == 1 && inCell {
					curRow = append(curRow, strings.TrimSpace(curCell.String()))
					inCell = false
				}
			case "table-row":
				if inTable == 1 && curTable != nil && len(curRow) > 0 {
					curTable.Rows = append(curTable.Rows, curRow)
				}
			case "table":
				if inTable == 1 && curTable != nil && len(curTable.Rows) > 0 && curSlide != nil {
					curSlide.Tables = append(curSlide.Tables, *curTable)
					curTable = nil
				}
				if inTable > 0 {
					inTable--
				}
			case "frame":
				if curSlide != nil && inFrame {
					if inNotes {
						if !inNotesSkipFrame && len(frameLines) > 0 {
							noteLines = append(noteLines, frameLines...)
						}
					} else if len(frameLines) > 0 {
						curSlide.Boxes = append(curSlide.Boxes, PPTXTextBox{
							Index:    len(curSlide.Boxes),
							Text:     strings.Join(frameLines, "\n"),
							XPercent: clampPercent(fx / slideW * 100),
							YPercent: clampPercent(fy / slideH * 100),
							WPercent: clampPercent(fw / slideW * 100),
							HPercent: clampPercent(fh / slideH * 100),
							FontPt:   18,
						})
					}
					inFrame = false
					inNotesSkipFrame = false
				}
			case "notes":
				inNotes = false
			case "page":
				if curSlide != nil {
					curSlide.Notes = strings.TrimSpace(strings.Join(noteLines, "\n"))
					slides = append(slides, *curSlide)
					curSlide = nil
				}
			}
		}
	}
	return slides
}

// ReadRTF convierte un archivo Rich Text Format (.rtf) a bloques estructurados
// (encabezados, listas, párrafos y tablas simples) con escapes Unicode (\uN) y
// Windows-1252 (\'hh), puro Go stdlib.
func (s *Store) ReadRTF(relPath string) (RichDocument, error) {
	abs, cleanRel, err := s.Resolve(relPath)
	if err != nil {
		return RichDocument{}, err
	}
	f, err := openFileReadOnly(abs)
	if err != nil {
		return RichDocument{}, err
	}
	defer f.Close()
	raw, err := io.ReadAll(io.LimitReader(f, 16<<20))
	if err != nil {
		return RichDocument{}, err
	}
	trimmed := bytes.TrimSpace(raw)
	if !bytes.HasPrefix(trimmed, []byte(`{\rtf`)) {
		return RichDocument{}, errors.New("archivo .rtf inválido: falta encabezado {\\rtf")
	}
	blocks, tables := parseRTFToRichDocument(string(raw))
	return RichDocument{
		RelPath: cleanRel,
		Format:  "rtf",
		Blocks:  blocks,
		Tables:  tables,
	}, nil
}

func parseRTFToPlainText(src string) string {
	blocks, tables := parseRTFToRichDocument(src)
	var lines []string
	for _, b := range blocks {
		lines = append(lines, b.Text)
	}
	for _, tb := range tables {
		for _, r := range tb.Rows {
			lines = append(lines, strings.Join(r, "\t"))
		}
	}
	return strings.Join(lines, "\n")
}

func parseRTFToRichDocument(src string) ([]RichDocBlock, []DOCXTable) {
	skipGroups := map[string]bool{
		"fonttbl": true, "colortbl": true, "stylesheet": true, "info": true,
		"pict": true, "object": true, "header": true, "footer": true,
		"headerl": true, "headerr": true, "footerl": true, "footerr": true,
		"listtable": true, "listoverridetable": true, "themedata": true,
		"colorschememapping": true, "datastore": true, "latentstyles": true,
	}
	type frame struct {
		uc       int
		skip     bool
		bold     bool
		fontSize int // en half-points (\fs28 => 14pt)
		inList   bool
		inTable  bool
	}
	stack := []frame{{uc: 1, fontSize: 24}}
	var blocks []RichDocBlock
	var tables []DOCXTable
	var curTable *DOCXTable
	var curRow []string
	var curBuf strings.Builder
	paraBold := false
	paraMaxFS := 0
	paraIsList := false
	inTableRow := false

	flushTable := func() {
		if curTable != nil && len(curTable.Rows) > 0 {
			tables = append(tables, *curTable)
		}
		curTable = nil
		inTableRow = false
		curRow = nil
	}
	flushParagraph := func() {
		txt := strings.TrimSpace(curBuf.String())
		curBuf.Reset()
		if txt != "" {
			kind := "p"
			if paraIsList || strings.HasPrefix(txt, "• ") || strings.HasPrefix(txt, "- ") {
				kind = "li"
				txt = strings.TrimPrefix(txt, "• ")
			} else if paraMaxFS >= 36 && len(txt) <= 120 {
				kind = "h1"
			} else if paraMaxFS >= 28 && len(txt) <= 120 {
				kind = "h2"
			} else if paraBold && len(txt) <= 80 && !strings.HasSuffix(txt, ".") {
				kind = "h3"
			}
			blocks = append(blocks, RichDocBlock{Kind: kind, Text: strings.TrimSpace(txt)})
		}
		paraBold = false
		paraMaxFS = 0
		paraIsList = false
	}

	n := len(src)
	i := 0
	for i < n {
		cur := &stack[len(stack)-1]
		ch := src[i]
		switch ch {
		case '{':
			stack = append(stack, *cur)
			i++
		case '}':
			if len(stack) > 1 {
				stack = stack[:len(stack)-1]
			}
			i++
		case '\r', '\n':
			i++
		case '\\':
			i++
			if i >= n {
				break
			}
			c := src[i]
			if c == '\\' || c == '{' || c == '}' {
				if !cur.skip {
					curBuf.WriteByte(c)
				}
				i++
			} else if c == '~' {
				if !cur.skip {
					curBuf.WriteByte(' ')
				}
				i++
			} else if c == '-' || c == '_' {
				if !cur.skip {
					curBuf.WriteByte('-')
				}
				i++
			} else if c == '*' {
				cur.skip = true
				i++
			} else if c == '\'' && i+2 < n {
				hexStr := src[i+1 : i+3]
				if b, err := strconv.ParseUint(hexStr, 16, 8); err == nil && !cur.skip {
					curBuf.WriteRune(win1252ToRune(byte(b)))
				}
				i += 3
			} else if (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') {
				start := i
				for i < n && ((src[i] >= 'a' && src[i] <= 'z') || (src[i] >= 'A' && src[i] <= 'Z')) {
					i++
				}
				word := src[start:i]
				hasParam := false
				neg := false
				param := 0
				if i < n && src[i] == '-' {
					neg = true
					i++
				}
				pStart := i
				for i < n && src[i] >= '0' && src[i] <= '9' {
					hasParam = true
					i++
				}
				if hasParam {
					param, _ = strconv.Atoi(src[pStart:i])
					if neg {
						param = -param
					}
				}
				if i < n && src[i] == ' ' {
					i++
				}
				if skipGroups[word] {
					cur.skip = true
				} else if !cur.skip {
					switch word {
					case "trowd":
						inTableRow = true
						curRow = nil
						if curTable == nil {
							curTable = &DOCXTable{}
						}
					case "intbl":
						cur.inTable = true
						inTableRow = true
						if curTable == nil {
							curTable = &DOCXTable{}
						}
					case "cell":
						if inTableRow {
							curRow = append(curRow, strings.TrimSpace(curBuf.String()))
							curBuf.Reset()
						}
					case "row":
						if inTableRow {
							if rem := strings.TrimSpace(curBuf.String()); rem != "" {
								curRow = append(curRow, rem)
								curBuf.Reset()
							}
							if len(curRow) > 0 && curTable != nil {
								curTable.Rows = append(curTable.Rows, curRow)
							}
							curRow = nil
						}
					case "pard":
						if !cur.inTable && !inTableRow && curTable != nil {
							flushTable()
						}
						cur.inTable = false
					case "par", "line":
						if inTableRow {
							if curBuf.Len() > 0 {
								curBuf.WriteByte(' ')
							}
						} else {
							flushParagraph()
						}
					case "tab":
						curBuf.WriteByte('\t')
					case "bullet":
						paraIsList = true
						curBuf.WriteString("• ")
					case "pntext":
						paraIsList = true
					case "emdash":
						curBuf.WriteRune('—')
					case "endash":
						curBuf.WriteRune('–')
					case "lquote":
						curBuf.WriteRune('‘')
					case "rquote":
						curBuf.WriteRune('’')
					case "ldblquote":
						curBuf.WriteRune('“')
					case "rdblquote":
						curBuf.WriteRune('”')
					case "b":
						cur.bold = !hasParam || param != 0
						if cur.bold {
							paraBold = true
						}
					case "fs":
						if hasParam && param > 0 {
							cur.fontSize = param
							if param > paraMaxFS {
								paraMaxFS = param
							}
						}
					case "uc":
						if hasParam && param >= 0 {
							cur.uc = param
						}
					case "u":
						if hasParam {
							code := param
							if code < 0 {
								code += 65536
							}
							curBuf.WriteRune(rune(code))
							for k := 0; k < cur.uc && i < n; k++ {
								if src[i] == '\\' && i+3 < n && src[i+1] == '\'' {
									i += 4
								} else if src[i] == '{' || src[i] == '}' {
									break
								} else {
									i++
								}
							}
						}
					}
				}
			} else {
				i++
			}
		default:
			if !cur.skip {
				curBuf.WriteByte(ch)
			}
			i++
		}
	}
	if inTableRow && len(curRow) > 0 && curTable != nil {
		curTable.Rows = append(curTable.Rows, curRow)
	}
	flushTable()
	flushParagraph()
	return blocks, tables
}

func win1252ToRune(b byte) rune {
	table := map[byte]rune{
		0x80: '€', 0x82: '‚', 0x83: 'ƒ', 0x84: '„', 0x85: '…', 0x86: '†', 0x87: '‡',
		0x88: 'ˆ', 0x89: '‰', 0x8A: 'Š', 0x8B: '‹', 0x8C: 'Œ', 0x8E: 'Ž',
		0x91: '‘', 0x92: '’', 0x93: '“', 0x94: '”', 0x95: '•', 0x96: '–', 0x97: '—',
		0x98: '˜', 0x99: '™', 0x9A: 'š', 0x9B: '›', 0x9C: 'œ', 0x9E: 'ž', 0x9F: 'Ÿ',
	}
	if r, ok := table[b]; ok {
		return r
	}
	return rune(b)
}

// ReadLegacyOLE2 realiza una vista previa segura y de mejor esfuerzo de archivos
// binarios legados OLE2 (.pub de Microsoft Publisher, .doc y .ppt clásicos),
// extrayendo texto legible UTF-16LE/ASCII e imágenes JPEG/PNG incrustadas sin
// depender de Office ni LibreOffice.
func (s *Store) ReadLegacyOLE2(relPath string) (RichDocument, error) {
	abs, cleanRel, err := s.Resolve(relPath)
	if err != nil {
		return RichDocument{}, err
	}
	f, err := openFileReadOnly(abs)
	if err != nil {
		return RichDocument{}, err
	}
	defer f.Close()
	raw, err := io.ReadAll(io.LimitReader(f, 24<<20))
	if err != nil {
		return RichDocument{}, err
	}

	oleMagic := []byte{0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1}
	ext := strings.TrimPrefix(strings.ToLower(path.Ext(cleanRel)), ".")
	if ext == "" {
		ext = "ole2"
	}
	if !bytes.HasPrefix(raw, oleMagic) {
		return RichDocument{}, fmt.Errorf("el archivo .%s no tiene firma binaria OLE2 válida", ext)
	}

	// Reconstruir streams contiguos MS-CFB (FAT + MiniFAT) y descomprimir bloques zlib
	// (Publisher Quill/Contents), luego agregar raw como respaldo final.
	streams := extractOLE2Streams(raw)
	buffers := make([][]byte, 0, len(streams)+8)
	buffers = append(buffers, streams...)
	zlibTotal := 0
	for _, st := range streams {
		if zlibTotal >= 16 {
			break
		}
		decs := decompressEmbeddedZlib(st, 16-zlibTotal)
		zlibTotal += len(decs)
		buffers = append(buffers, decs...)
	}
	buffers = append(buffers, raw)

	images := carveEmbeddedImagesFromBuffers(buffers, 24)
	lines := extractReadableOLETextFromBuffers(buffers, 400)
	var blocks []RichDocBlock
	for _, ln := range lines {
		blocks = append(blocks, RichDocBlock{Kind: "p", Text: ln})
	}
	return RichDocument{
		RelPath: cleanRel,
		Format:  ext,
		Notice:  fmt.Sprintf("Vista previa de texto e imágenes extraídas del formato binario legado (.%s). Para maquetación completa abrí el archivo en Microsoft Office o LibreOffice.", ext),
		Blocks:  blocks,
		Images:  images,
	}, nil
}

// extractOLE2Streams parsea un contenedor MS-CFB (OLE2) con stdlib y protecciones
// estrictas contra ciclos/overflows para extraer los streams contiguos reales.
func extractOLE2Streams(raw []byte) [][]byte {
	const (
		freeSect   uint32 = 0xFFFFFFFF
		endOfChain uint32 = 0xFFFFFFFE
		maxTotal          = 32 << 20
		maxStream         = 16 << 20
	)
	if len(raw) < 512 {
		return nil
	}
	sectorShift := int(binary.LittleEndian.Uint16(raw[30:32]))
	if sectorShift != 9 && sectorShift != 12 {
		return nil
	}
	sectorSize := 1 << sectorShift
	if len(raw) < sectorSize+sectorSize {
		return nil
	}
	miniShift := int(binary.LittleEndian.Uint16(raw[32:34]))
	miniSectorSize := 64
	if miniShift >= 4 && miniShift <= 10 {
		miniSectorSize = 1 << miniShift
	}
	miniCutoff := uint64(binary.LittleEndian.Uint32(raw[56:60]))
	if miniCutoff == 0 || miniCutoff > 65536 {
		miniCutoff = 4096
	}
	totalSectors := (len(raw) - sectorSize) / sectorSize
	if totalSectors <= 0 {
		return nil
	}

	readSector := func(idx uint32) []byte {
		if int(idx) < 0 || int(idx) >= totalSectors {
			return nil
		}
		off := sectorSize + int(idx)*sectorSize
		if off+sectorSize > len(raw) {
			return nil
		}
		return raw[off : off+sectorSize]
	}

	// 1. Reunir entradas DIFAT (109 en cabecera + cadena opcional).
	entriesPerSect := sectorSize / 4
	difat := make([]uint32, 0, 128)
	for i := 0; i < 109 && 76+(i+1)*4 <= len(raw); i++ {
		s := binary.LittleEndian.Uint32(raw[76+i*4 : 76+(i+1)*4])
		if s == freeSect || s == endOfChain || int(s) >= totalSectors {
			continue
		}
		difat = append(difat, s)
	}
	difatSect := binary.LittleEndian.Uint32(raw[68:72])
	numDifat := int(binary.LittleEndian.Uint32(raw[72:76]))
	if numDifat > totalSectors {
		numDifat = totalSectors
	}
	for i := 0; i < numDifat && difatSect != freeSect && difatSect != endOfChain && int(difatSect) < totalSectors; i++ {
		sec := readSector(difatSect)
		if sec == nil || entriesPerSect < 2 {
			break
		}
		for j := 0; j < entriesPerSect-1; j++ {
			s := binary.LittleEndian.Uint32(sec[j*4 : (j+1)*4])
			if s != freeSect && s != endOfChain && int(s) < totalSectors {
				difat = append(difat, s)
			}
		}
		difatSect = binary.LittleEndian.Uint32(sec[(entriesPerSect-1)*4 : entriesPerSect*4])
		if len(difat) > totalSectors {
			difat = difat[:totalSectors]
			break
		}
	}
	if len(difat) == 0 {
		return nil
	}

	// 2. Construir tabla FAT.
	fat := make([]uint32, 0, len(difat)*entriesPerSect)
	for _, s := range difat {
		sec := readSector(s)
		if sec == nil {
			continue
		}
		for j := 0; j < entriesPerSect; j++ {
			fat = append(fat, binary.LittleEndian.Uint32(sec[j*4:(j+1)*4]))
			if len(fat) > totalSectors+entriesPerSect {
				break
			}
		}
	}
	if len(fat) == 0 {
		return nil
	}

	readChain := func(start uint32, maxBytes int) []byte {
		if start == freeSect || start == endOfChain || maxBytes <= 0 {
			return nil
		}
		var out bytes.Buffer
		cur := start
		steps := 0
		maxSteps := totalSectors + 1
		for cur != freeSect && cur != endOfChain && int(cur) < totalSectors && steps < maxSteps {
			sec := readSector(cur)
			if sec == nil {
				break
			}
			rem := maxBytes - out.Len()
			if rem <= 0 {
				break
			}
			if rem < len(sec) {
				out.Write(sec[:rem])
				break
			}
			out.Write(sec)
			if int(cur) >= len(fat) {
				break
			}
			next := fat[cur]
			if next == cur {
				break
			}
			cur = next
			steps++
		}
		return out.Bytes()
	}

	// 3. Leer directorio de entradas (128 B por entrada).
	firstDir := binary.LittleEndian.Uint32(raw[48:52])
	dirBytes := readChain(firstDir, 4<<20)
	if len(dirBytes) < 128 {
		return nil
	}

	type dirEntry struct {
		name  string
		kind  byte
		start uint32
		size  uint64
	}
	var entries []dirEntry
	var rootEntry *dirEntry
	for off := 0; off+128 <= len(dirBytes); off += 128 {
		de := dirBytes[off : off+128]
		kind := de[66]
		if kind != 2 && kind != 5 {
			continue
		}
		nameLen := int(binary.LittleEndian.Uint16(de[64:66]))
		if nameLen < 2 || nameLen > 64 {
			nameLen = 0
		}
		var name string
		if nameLen >= 2 {
			u := make([]uint16, 0, nameLen/2)
			for k := 0; k+1 < nameLen-2; k += 2 {
				u = append(u, uint16(de[k])|(uint16(de[k+1])<<8))
			}
			name = string(utf16.Decode(u))
		}
		start := binary.LittleEndian.Uint32(de[116:120])
		sz := binary.LittleEndian.Uint64(de[120:128])
		if sectorShift == 9 {
			sz = uint64(uint32(sz))
		}
		ent := dirEntry{name: name, kind: kind, start: start, size: sz}
		entries = append(entries, ent)
		if kind == 5 && rootEntry == nil {
			cp := ent
			rootEntry = &cp
		}
	}

	// 4. MiniFAT y contenedor mini-stream (si existen).
	var miniStream []byte
	var miniFat []uint32
	if rootEntry != nil && rootEntry.size > 0 && rootEntry.size <= maxStream {
		miniStream = readChain(rootEntry.start, int(rootEntry.size))
		firstMiniFat := binary.LittleEndian.Uint32(raw[60:64])
		miniFatBytes := readChain(firstMiniFat, 1<<20)
		for i := 0; i+4 <= len(miniFatBytes); i += 4 {
			miniFat = append(miniFat, binary.LittleEndian.Uint32(miniFatBytes[i:i+4]))
		}
	}
	readMiniChain := func(start uint32, size int) []byte {
		if len(miniStream) == 0 || len(miniFat) == 0 || size <= 0 {
			return nil
		}
		maxMini := len(miniStream) / miniSectorSize
		var out bytes.Buffer
		cur := start
		steps := 0
		for cur != freeSect && cur != endOfChain && int(cur) < maxMini && steps <= maxMini {
			off := int(cur) * miniSectorSize
			end := off + miniSectorSize
			if end > len(miniStream) {
				break
			}
			rem := size - out.Len()
			if rem <= 0 {
				break
			}
			if rem < miniSectorSize {
				out.Write(miniStream[off : off+rem])
				break
			}
			out.Write(miniStream[off:end])
			if int(cur) >= len(miniFat) {
				break
			}
			next := miniFat[cur]
			if next == cur {
				break
			}
			cur = next
			steps++
		}
		return out.Bytes()
	}

	// 5. Extraer streams útiles (priorizando los flujos de contenido/imágenes).
	var streams [][]byte
	totalOut := 0
	for _, ent := range entries {
		if ent.kind != 2 || ent.size == 0 || ent.size > maxStream {
			continue
		}
		if totalOut >= maxTotal {
			break
		}
		sz := int(ent.size)
		if totalOut+sz > maxTotal {
			sz = maxTotal - totalOut
		}
		var data []byte
		if ent.size < miniCutoff && len(miniStream) > 0 && len(miniFat) > 0 {
			data = readMiniChain(ent.start, sz)
		} else {
			data = readChain(ent.start, sz)
		}
		if len(data) > 0 {
			streams = append(streams, data)
			totalOut += len(data)
		}
	}
	return streams
}

func decompressEmbeddedZlib(buf []byte, maxBlocks int) [][]byte {
	if len(buf) < 8 || maxBlocks <= 0 {
		return nil
	}
	var out [][]byte
	for i := 0; i+2 < len(buf) && len(out) < maxBlocks; i++ {
		if buf[i] != 0x78 {
			continue
		}
		b1 := buf[i+1]
		if b1 != 0x01 && b1 != 0x5E && b1 != 0x9C && b1 != 0xDA {
			continue
		}
		if ((uint16(buf[i])<<8)|uint16(b1))%31 != 0 {
			continue
		}
		zr, err := zlib.NewReader(bytes.NewReader(buf[i:]))
		if err != nil {
			continue
		}
		dec, err := io.ReadAll(io.LimitReader(zr, 4<<20))
		_ = zr.Close()
		if err == nil && len(dec) >= 16 {
			out = append(out, dec)
			i += 8
		}
	}
	return out
}

// findJPEGEnd recorre segmentos JPEG reales (APP0..APP15 incluyendo EXIF con
// miniatura interna, ICC 0xE2 y Photoshop 0xED) hasta el verdadero marcador EOI (0xFFD9).
func findJPEGEnd(data []byte, start int, maxLen int) int {
	limit := start + maxLen
	if limit > len(data) {
		limit = len(data)
	}
	i := start + 2
	inScan := false
	for i+1 < limit {
		if !inScan {
			if data[i] != 0xFF {
				return -1
			}
			for i < limit && data[i] == 0xFF {
				i++
			}
			if i >= limit {
				return -1
			}
			marker := data[i]
			i++
			if marker == 0xD9 { // EOI
				return i
			}
			if marker == 0xD8 || marker == 0x01 || (marker >= 0xD0 && marker <= 0xD7) {
				continue
			}
			if i+1 >= limit {
				return -1
			}
			segLen := int(binary.BigEndian.Uint16(data[i : i+2]))
			if segLen < 2 || i+segLen > limit {
				return -1
			}
			i += segLen
			if marker == 0xDA { // SOS: comienza el flujo comprimido de escaneo
				inScan = true
			}
		} else {
			if data[i] != 0xFF {
				i++
				continue
			}
			if i+1 >= limit {
				return -1
			}
			next := data[i+1]
			if next == 0x00 || (next >= 0xD0 && next <= 0xD7) {
				i += 2
				continue
			}
			if next == 0xFF {
				i++
				continue
			}
			if next == 0xD9 { // Verdadero EOI al final del scan
				return i + 2
			}
			// Otros marcadores (p. ej. DNL/nuevo SOS en JPEG progresivo): salir de scan y parsear.
			inScan = false
		}
	}
	return -1
}

func carveEmbeddedImages(raw []byte, maxCount int) []DOCXImage {
	return carveEmbeddedImagesFromBuffers([][]byte{raw}, maxCount)
}

func carveEmbeddedImagesFromBuffers(buffers [][]byte, maxCount int) []DOCXImage {
	var out []DOCXImage
	seen := map[[32]byte]bool{}
	pngHead := []byte{0x89, 'P', 'N', 'G', '\r', '\n', 0x1A, '\n'}
	pngEnd := []byte{0x00, 0x00, 0x00, 0x00, 'I', 'E', 'N', 'D', 0xAE, 0x42, 0x60, 0x82}
	jpgHead := []byte{0xFF, 0xD8, 0xFF}

	addImage := func(imgBytes []byte, ext, mime string) {
		if len(out) >= maxCount {
			return
		}
		sum := sha256.Sum256(imgBytes)
		if seen[sum] {
			return
		}
		seen[sum] = true
		out = append(out, DOCXImage{
			Name:    fmt.Sprintf("imagen-%d.%s", len(out)+1, ext),
			Mime:    mime,
			DataURI: "data:" + mime + ";base64," + base64.StdEncoding.EncodeToString(imgBytes),
		})
	}

	for _, raw := range buffers {
		if len(out) >= maxCount {
			break
		}
		// Extraer PNGs embebidos.
		pos := 0
		for len(out) < maxCount && pos < len(raw) {
			idx := bytes.Index(raw[pos:], pngHead)
			if idx < 0 {
				break
			}
			start := pos + idx
			endIdx := bytes.Index(raw[start+8:], pngEnd)
			if endIdx < 0 {
				break
			}
			end := start + 8 + endIdx + len(pngEnd)
			if sz := end - start; sz >= 128 && sz <= 4<<20 {
				addImage(raw[start:end], "png", "image/png")
			}
			pos = end
		}

		// Extraer JPEGs embebidos (aceptando APP0..APP15 incl. EXIF 0xE1, ICC 0xE2, Photoshop 0xED).
		pos = 0
		for len(out) < maxCount && pos < len(raw) {
			idx := bytes.Index(raw[pos:], jpgHead)
			if idx < 0 {
				break
			}
			start := pos + idx
			if start+4 >= len(raw) {
				break
			}
			m := raw[start+3]
			validMarker := (m >= 0xE0 && m <= 0xEF) || m == 0xDB || m == 0xC0 || m == 0xC2 || m == 0xC4 || m == 0xFE
			if !validMarker {
				pos = start + 3
				continue
			}
			end := findJPEGEnd(raw, start, 4<<20)
			if end <= start {
				pos = start + 3
				continue
			}
			if sz := end - start; sz >= 128 && sz <= 4<<20 {
				addImage(raw[start:end], "jpg", "image/jpeg")
				pos = end
			} else {
				pos = start + 3
			}
		}
	}
	return out
}

func extractReadableOLEText(raw []byte, maxLines int) []string {
	return extractReadableOLETextFromBuffers([][]byte{raw}, maxLines)
}

func extractReadableOLETextFromBuffers(buffers [][]byte, maxLines int) []string {
	var lines []string
	seen := map[string]bool{}
	noisePrefix := []string{
		"Root Entry", "WordDocument", "CompObj", "SummaryInformation", "DocumentSummaryInformation",
		"1Table", "0Table", "Quill", "Escher", "CONTENTS", "PowerPoint Document", "Current User",
		"Microsoft ", "Times New Roman", "Calibri", "Arial", "Cambria", "Normal", "Default Paragraph",
	}
	isNoise := func(s string) bool {
		for _, np := range noisePrefix {
			if strings.EqualFold(s, np) || strings.HasPrefix(s, np+"\x00") {
				return true
			}
		}
		letters := 0
		for _, r := range s {
			if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= 0xC0 && r <= 0x024F) {
				letters++
			}
		}
		return letters < 4 || float64(letters)/float64(len([]rune(s))) < 0.45
	}
	addLine := func(s string) {
		if len(lines) >= maxLines {
			return
		}
		t := strings.Join(strings.Fields(s), " ")
		if len([]rune(t)) < 6 || isNoise(t) || seen[t] {
			return
		}
		seen[t] = true
		lines = append(lines, t)
	}

	// 1. Escaneo UTF-16LE en AMBAS paridades (offset 0 par y offset 1 impar)
	// para cubrir registros Quill/Contents de Microsoft Publisher sin alinear a 2 bytes.
	scanUTF16 := func(buf []byte, offset int) {
		var u16 []uint16
		flushU16 := func() {
			if len(u16) >= 6 {
				s := string(utf16.Decode(u16))
				for _, part := range strings.FieldsFunc(s, func(r rune) bool { return r == '\r' || r == '\n' || r == '\v' }) {
					addLine(part)
				}
			}
			u16 = u16[:0]
		}
		for i := offset; i+1 < len(buf) && len(lines) < maxLines; i += 2 {
			v := uint16(buf[i]) | (uint16(buf[i+1]) << 8)
			if (v >= 0x20 && v <= 0x7E) || (v >= 0xA0 && v <= 0x024F) || v == '\r' || v == '\n' || v == '\t' {
				u16 = append(u16, v)
			} else {
				flushU16()
			}
		}
		flushU16()
	}

	for _, buf := range buffers {
		if len(lines) >= maxLines {
			break
		}
		scanUTF16(buf, 0)
		if len(lines) < maxLines {
			scanUTF16(buf, 1)
		}
	}

	// 2. Fallback Latin/Windows-1252 si UTF-16LE no devolvió suficiente texto.
	if len(lines) < 5 {
		for _, buf := range buffers {
			if len(lines) >= maxLines {
				break
			}
			var run []rune
			flushRun := func() {
				if len(run) >= 8 {
					for _, part := range strings.FieldsFunc(string(run), func(r rune) bool { return r == '\r' || r == '\n' }) {
						addLine(part)
					}
				}
				run = run[:0]
			}
			for _, b := range buf {
				if len(lines) >= maxLines {
					break
				}
				if (b >= 0x20 && b <= 0x7E) || b == '\r' || b == '\n' || b == '\t' {
					run = append(run, rune(b))
				} else if b >= 0xA0 {
					run = append(run, win1252ToRune(b))
				} else {
					flushRun()
				}
			}
			flushRun()
		}
	}
	return lines
}

// ReadXPS extrae texto ordenado por coordenadas y medios incrustados de archivos
// XPS / OXPS (.xps, .oxps) usando únicamente Go stdlib (ZIP + XML FixedPage).
func (s *Store) ReadXPS(relPath string) (RichDocument, error) {
	abs, cleanRel, err := s.Resolve(relPath)
	if err != nil {
		return RichDocument{}, err
	}
	zr, err := zip.OpenReader(abs)
	if err != nil {
		return RichDocument{}, fmt.Errorf("archivo XPS/OXPS inválido: %w", err)
	}
	defer zr.Close()

	files := indexZipFiles(zr.File)
	var pagePaths []string
	for name := range files {
		lower := strings.ToLower(name)
		if strings.HasSuffix(lower, ".fpage") {
			pagePaths = append(pagePaths, name)
		}
	}
	if len(pagePaths) == 0 {
		return RichDocument{}, errors.New("el archivo XPS/OXPS no contiene páginas (.fpage)")
	}
	sortNaturalStrings(pagePaths)

	ext := strings.TrimPrefix(strings.ToLower(path.Ext(cleanRel)), ".")
	if ext == "" {
		ext = "xps"
	}

	var blocks []RichDocBlock
	for idx, pp := range pagePaths {
		if idx >= 200 {
			blocks = append(blocks, RichDocBlock{Kind: "p", Text: fmt.Sprintf("… Mostrando primeras 200 de %d páginas.", len(pagePaths))})
			break
		}
		zf := files[pp]
		if zf == nil {
			continue
		}
		raw, err := readZipFileBytes(zf, 8<<20)
		if err != nil {
			return RichDocument{}, err
		}
		pageLines := parseXPSFixedPageXML(raw)
		if len(pagePaths) > 1 {
			blocks = append(blocks, RichDocBlock{Kind: "h2", Text: fmt.Sprintf("Página %d", idx+1)})
		}
		for _, ln := range pageLines {
			blocks = append(blocks, RichDocBlock{Kind: "p", Text: ln})
		}
	}

	images := extractEmbeddedMedia(zr.File, "Documents/", 24)
	if len(images) == 0 {
		images = extractEmbeddedMedia(zr.File, "Resources/", 24)
	}
	return RichDocument{
		RelPath: cleanRel,
		Format:  ext,
		Notice:  "Vista previa de texto e imágenes extraídas de XPS/OXPS (stdlib puro). Para maquetación vectorial exacta usá «Abrir externamente».",
		Blocks:  blocks,
		Images:  images,
	}, nil
}

func sortNaturalStrings(list []string) {
	for i := 1; i < len(list); i++ {
		cur := list[i]
		j := i - 1
		for j >= 0 && naturalLess(cur, list[j]) {
			list[j+1] = list[j]
			j--
		}
		list[j+1] = cur
	}
}

func parseXPSFixedPageXML(raw []byte) []string {
	type glyphItem struct {
		x, y float64
		text string
	}
	dec := xml.NewDecoder(bytes.NewReader(raw))
	var items []glyphItem
	for {
		tok, err := dec.Token()
		if err != nil {
			break
		}
		se, ok := tok.(xml.StartElement)
		if !ok || se.Name.Local != "Glyphs" {
			continue
		}
		var g glyphItem
		for _, a := range se.Attr {
			switch a.Name.Local {
			case "UnicodeString":
				g.text = a.Value
			case "OriginX":
				g.x, _ = strconv.ParseFloat(strings.TrimSpace(a.Value), 64)
			case "OriginY":
				g.y, _ = strconv.ParseFloat(strings.TrimSpace(a.Value), 64)
			}
		}
		if g.text != "" {
			items = append(items, g)
		}
	}
	if len(items) == 0 {
		return nil
	}
	// Ordenar por renglón (Y con tolerancia de 4 unidades) y luego X.
	for i := 1; i < len(items); i++ {
		cur := items[i]
		j := i - 1
		for j >= 0 && (items[j].y > cur.y+4 || (items[j].y >= cur.y-4 && items[j].x > cur.x)) {
			items[j+1] = items[j]
			j--
		}
		items[j+1] = cur
	}
	var lines []string
	var curLine strings.Builder
	curY := items[0].y
	for _, it := range items {
		if it.y-curY > 6 || curY-it.y > 6 {
			if txt := strings.TrimSpace(curLine.String()); txt != "" {
				lines = append(lines, txt)
			}
			curLine.Reset()
			curY = it.y
		} else if curLine.Len() > 0 && !strings.HasSuffix(curLine.String(), " ") && !strings.HasPrefix(it.text, " ") {
			curLine.WriteByte(' ')
		}
		curLine.WriteString(it.text)
	}
	if txt := strings.TrimSpace(curLine.String()); txt != "" {
		lines = append(lines, txt)
	}
	return lines
}
