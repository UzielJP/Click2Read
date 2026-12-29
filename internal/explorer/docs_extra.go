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
	Kind string `json:"kind"` // "h1", "h2", "h3", "p", "li"
	Text string `json:"text"`
}

type RichDocument struct {
	RelPath string         `json:"relPath"`
	Format  string         `json:"format"` // "odt", "rtf", "pub", "doc", "ppt"
	Notice  string         `json:"notice,omitempty"`
	Blocks  []RichDocBlock `json:"blocks"`
	Tables  []DOCXTable    `json:"tables,omitempty"`
	Images  []DOCXImage    `json:"images,omitempty"`
}

// ReadODT lee encabezados, párrafos, tablas e imágenes incrustadas de LibreOffice Writer (.odt).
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

	blocks, tables := parseODTContentXML(raw)
	images := extractEmbeddedMedia(zr.File, "Pictures/", 40)
	return RichDocument{
		RelPath: cleanRel,
		Format:  "odt",
		Blocks:  blocks,
		Tables:  tables,
		Images:  images,
	}, nil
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
							if n, err := strconv.Atoi(a.Value); err == nil && n >= 1 && n <= 3 {
								lvl = n
							}
						}
					}
					curKind = fmt.Sprintf("h%d", lvl)
					curText.Reset()
				}
			case "p":
				if inTable == 0 {
					if inList > 0 {
						curKind = "li"
					} else {
						curKind = "p"
					}
					curText.Reset()
				}
			case "tab":
				if curKind != "" {
					curText.WriteByte('\t')
				}
			case "line-break":
				if curKind != "" {
					curText.WriteByte('\n')
				}
			case "s":
				if curKind != "" {
					curText.WriteByte(' ')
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
						blocks = append(blocks, RichDocBlock{Kind: curKind, Text: txt})
					}
					curKind = ""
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
// de diapositivas que PowerPoint para reutilizar el visor de presentaciones.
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

	slides := parseODPContentXML(raw, files)
	if len(slides) == 0 {
		return PPTXPresentation{}, errors.New("el archivo .odp no contiene diapositivas legibles")
	}
	return PPTXPresentation{
		RelPath:     cleanRel,
		Version:     entry.Version,
		AspectRatio: 16.0 / 9.0,
		Slides:      slides,
	}, nil
}

func parseODPContentXML(raw []byte, files map[string]*zip.File) []PPTXSlide {
	// Medidas estándar en cm para Impress 16:9 (28 cm x 15.75 cm)
	const slideW = 28.0
	const slideH = 15.75

	dec := xml.NewDecoder(bytes.NewReader(raw))
	var slides []PPTXSlide
	var curSlide *PPTXSlide
	inFrame := false
	var fx, fy, fw, fh float64
	var frameLines []string
	var curP strings.Builder
	inP := false

	parseLenCm := func(v string) float64 {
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
			case "frame":
				if curSlide != nil {
					inFrame = true
					fx, fy, fw, fh = 0, 0, 0, 0
					frameLines = nil
					for _, a := range t.Attr {
						switch a.Name.Local {
						case "x":
							fx = parseLenCm(a.Value)
						case "y":
							fy = parseLenCm(a.Value)
						case "width":
							fw = parseLenCm(a.Value)
						case "height":
							fh = parseLenCm(a.Value)
						}
					}
				}
			case "image":
				if curSlide != nil && inFrame {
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
				if inFrame {
					inP = true
					curP.Reset()
				}
			}
		case xml.CharData:
			if inFrame && inP {
				curP.Write(t)
			}
		case xml.EndElement:
			switch t.Name.Local {
			case "p":
				if inFrame && inP {
					txt := strings.TrimSpace(curP.String())
					if txt != "" {
						frameLines = append(frameLines, txt)
					}
					inP = false
				}
			case "frame":
				if curSlide != nil && inFrame {
					if len(frameLines) > 0 {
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
				}
			case "page":
				if curSlide != nil {
					slides = append(slides, *curSlide)
					curSlide = nil
				}
			}
		}
	}
	return slides
}

// ReadRTF convierte un archivo Rich Text Format (.rtf) a párrafos legibles con
// decodificación de escapes Unicode (\uN) y Windows-1252 (\'hh), puro Go stdlib.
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
	text := parseRTFToPlainText(string(raw))
	var blocks []RichDocBlock
	for _, para := range strings.Split(text, "\n") {
		p := strings.TrimSpace(para)
		if p != "" {
			blocks = append(blocks, RichDocBlock{Kind: "p", Text: p})
		}
	}
	return RichDocument{
		RelPath: cleanRel,
		Format:  "rtf",
		Blocks:  blocks,
	}, nil
}

func parseRTFToPlainText(src string) string {
	skipGroups := map[string]bool{
		"fonttbl": true, "colortbl": true, "stylesheet": true, "info": true,
		"pict": true, "object": true, "header": true, "footer": true,
		"headerl": true, "headerr": true, "footerl": true, "footerr": true,
		"listtable": true, "listoverridetable": true, "themedata": true,
		"colorschememapping": true, "datastore": true, "latentstyles": true,
	}
	type frame struct {
		uc   int
		skip bool
	}
	stack := []frame{{uc: 1, skip: false}}
	var out strings.Builder
	n := len(src)
	i := 0
	for i < n {
		cur := &stack[len(stack)-1]
		ch := src[i]
		switch ch {
		case '{':
			stack = append(stack, frame{uc: cur.uc, skip: cur.skip})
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
					out.WriteByte(c)
				}
				i++
			} else if c == '~' {
				if !cur.skip {
					out.WriteByte(' ')
				}
				i++
			} else if c == '-' || c == '_' {
				if !cur.skip {
					out.WriteByte('-')
				}
				i++
			} else if c == '*' {
				cur.skip = true
				i++
			} else if c == '\'' && i+2 < n {
				hexStr := src[i+1 : i+3]
				if b, err := strconv.ParseUint(hexStr, 16, 8); err == nil && !cur.skip {
					out.WriteRune(win1252ToRune(byte(b)))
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
					case "par", "line":
						out.WriteByte('\n')
					case "tab":
						out.WriteByte('\t')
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
							out.WriteRune(rune(code))
							// Saltar uc caracteres de respaldo tras \uN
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
				out.WriteByte(ch)
			}
			i++
		}
	}
	return out.String()
}

func win1252ToRune(b byte) rune {
	// Tabla parcial para caracteres frecuentes de Windows-1252 (0x80..0x9F).
	table := map[byte]rune{
		0x80: '€', 0x85: '…', 0x91: '‘', 0x92: '’', 0x93: '“', 0x94: '”', 0x95: '•', 0x96: '–', 0x97: '—',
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
