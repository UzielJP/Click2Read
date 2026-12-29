package explorer

import (
	"archive/zip"
	"bytes"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"regexp"
	"strings"
)

// ---- Word (.docx) ----

type DOCXParagraph struct {
	Index int    `json:"index"`
	Text  string `json:"text"`
	Style string `json:"style,omitempty"`
}

type DOCXTable struct {
	Rows [][]string `json:"rows"`
}

type DOCXImage struct {
	Name    string `json:"name"`
	Mime    string `json:"mime"`
	DataURI string `json:"dataUri"`
}

type DOCXDocument struct {
	RelPath    string          `json:"relPath"`
	Version    string          `json:"version"`
	Paragraphs []DOCXParagraph `json:"paragraphs"`
	Tables     []DOCXTable     `json:"tables,omitempty"`
	Images     []DOCXImage     `json:"images,omitempty"`
}

type DOCXParagraphEdit struct {
	Index int    `json:"index"`
	Text  string `json:"text"`
}

// ReadDOCX lee párrafos, tablas e imágenes incrustadas de un .docx con stdlib (H5-03).
func (s *Store) ReadDOCX(relPath string) (DOCXDocument, error) {
	abs, cleanRel, err := s.Resolve(relPath)
	if err != nil {
		return DOCXDocument{}, err
	}
	entry, err := s.Stat(cleanRel)
	if err != nil {
		return DOCXDocument{}, err
	}
	zr, err := zip.OpenReader(abs)
	if err != nil {
		return DOCXDocument{}, fmt.Errorf("archivo .docx inválido: %w", err)
	}
	defer zr.Close()

	files := indexZipFiles(zr.File)
	docFile := files["word/document.xml"]
	if docFile == nil {
		return DOCXDocument{}, errors.New("falta word/document.xml")
	}
	raw, err := readZipFileBytes(docFile, 16<<20)
	if err != nil {
		return DOCXDocument{}, err
	}

	paragraphs, tables, err := parseDOCXDocumentXML(raw)
	if err != nil {
		return DOCXDocument{}, err
	}
	images := extractEmbeddedMedia(zr.File, "word/media/", 24)
	return DOCXDocument{
		RelPath:    cleanRel,
		Version:    entry.Version,
		Paragraphs: paragraphs,
		Tables:     tables,
		Images:     images,
	}, nil
}

// EditDOCXParagraphs actualiza solo el texto de los párrafos editados en
// word/document.xml preservando estilos, tablas e imágenes intactos (H5-04, Guía G).
func (s *Store) EditDOCXParagraphs(relPath string, edits []DOCXParagraphEdit, expectedVersion, author string) (SaveResult, error) {
	if len(edits) == 0 {
		return SaveResult{}, errors.New("no hay cambios de párrafos para guardar")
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
		return SaveResult{}, fmt.Errorf(".docx inválido: %w", err)
	}
	files := indexZipFiles(zr.File)
	docFile := files["word/document.xml"]
	if docFile == nil {
		return SaveResult{}, errors.New("falta word/document.xml")
	}
	raw, err := readZipFileBytes(docFile, 16<<20)
	if err != nil {
		return SaveResult{}, err
	}

	editMap := map[int]string{}
	for _, ed := range edits {
		editMap[ed.Index] = ed.Text
	}
	patched, err := patchDOCXParagraphsXML(raw, editMap)
	if err != nil {
		return SaveResult{}, err
	}
	outBytes, err := rebuildZipWithReplacements(zr.File, map[string][]byte{"word/document.xml": patched})
	if err != nil {
		return SaveResult{}, err
	}
	return s.SaveFile(cleanRel, outBytes, SaveOptions{
		ExpectedVersion: expectedVersion,
		Author:          author,
		Note:            fmt.Sprintf("edición de %d párrafo(s) en .docx", len(edits)),
		Validator:       validateOOXMLZip,
	})
}

func parseDOCXDocumentXML(raw []byte) ([]DOCXParagraph, []DOCXTable, error) {
	dec := xml.NewDecoder(bytes.NewReader(raw))
	var paragraphs []DOCXParagraph
	var tables []DOCXTable

	inTable := 0
	var curTable *DOCXTable
	var curRow []string
	var curCell strings.Builder
	inCell := false

	inP := false
	inT := false
	var curP strings.Builder
	var curStyle string

	for {
		tok, err := dec.Token()
		if err == io.EOF {
			break
		}
		if err != nil {
			return nil, nil, err
		}
		switch t := tok.(type) {
		case xml.StartElement:
			switch t.Name.Local {
			case "tbl":
				inTable++
				if inTable == 1 {
					curTable = &DOCXTable{}
				}
			case "tr":
				if inTable == 1 {
					curRow = nil
				}
			case "tc":
				if inTable == 1 {
					inCell = true
					curCell.Reset()
				}
			case "p":
				if inTable == 0 {
					inP = true
					curP.Reset()
					curStyle = ""
				}
			case "pStyle":
				if inP {
					for _, a := range t.Attr {
						if a.Name.Local == "val" {
							curStyle = a.Value
						}
					}
				}
			case "t":
				if inP || inCell {
					inT = true
				}
			}
		case xml.CharData:
			if inT {
				if inCell {
					curCell.Write(t)
				} else if inP {
					curP.Write(t)
				}
			}
		case xml.EndElement:
			switch t.Name.Local {
			case "t":
				inT = false
			case "p":
				if inTable == 0 && inP {
					paragraphs = append(paragraphs, DOCXParagraph{
						Index: len(paragraphs),
						Text:  curP.String(),
						Style: curStyle,
					})
					inP = false
				} else if inCell && curCell.Len() > 0 {
					curCell.WriteString("\n")
				}
			case "tc":
				if inTable == 1 && inCell {
					curRow = append(curRow, strings.TrimSpace(curCell.String()))
					inCell = false
				}
			case "tr":
				if inTable == 1 && curTable != nil {
					curTable.Rows = append(curTable.Rows, curRow)
				}
			case "tbl":
				if inTable == 1 && curTable != nil {
					tables = append(tables, *curTable)
					curTable = nil
				}
				if inTable > 0 {
					inTable--
				}
			}
		}
	}
	return paragraphs, tables, nil
}

// patchDOCXParagraphsXML edita el texto de párrafos fuera de tablas manteniendo
// intacto <w:pPr> y el formato del documento.
func patchDOCXParagraphsXML(raw []byte, edits map[int]string) ([]byte, error) {
	xmlStr := string(raw)
	// Recorremos <w:p ...>...</w:p> de nivel superior (fuera de <w:tbl>).
	var out strings.Builder
	pos := 0
	pIdx := 0
	tableDepth := 0
	tagRe := regexp.MustCompile(`<(/?)w:(tbl|p)(\b[^>]*?)>`)

	for pos < len(xmlStr) {
		loc := tagRe.FindStringSubmatchIndex(xmlStr[pos:])
		if loc == nil {
			out.WriteString(xmlStr[pos:])
			break
		}
		absEnd := pos + loc[1]
		closing := xmlStr[pos+loc[2]:pos+loc[3]] == "/"
		name := xmlStr[pos+loc[4] : pos+loc[5]]
		attrs := xmlStr[pos+loc[6] : pos+loc[7]]
		selfClosing := strings.HasSuffix(attrs, "/")

		if name == "tbl" {
			out.WriteString(xmlStr[pos:absEnd])
			if !selfClosing {
				if closing {
					if tableDepth > 0 {
						tableDepth--
					}
				} else {
					tableDepth++
				}
			}
			pos = absEnd
			continue
		}

		if name == "p" && !closing && tableDepth == 0 {
			if selfClosing {
				out.WriteString(xmlStr[pos:absEnd])
				pIdx++
				pos = absEnd
				continue
			}
			endIdx := strings.Index(xmlStr[absEnd:], "</w:p>")
			if endIdx < 0 {
				out.WriteString(xmlStr[pos:])
				break
			}
			inner := xmlStr[absEnd : absEnd+endIdx]
			fullEnd := absEnd + endIdx + len("</w:p>")

			out.WriteString(xmlStr[pos:absEnd])
			if newText, ok := edits[pIdx]; ok {
				// Conservar <w:pPr>...</w:pPr> si existe.
				pPrRe := regexp.MustCompile(`(?s)<w:pPr\b[^>]*>.*?</w:pPr>`)
				pPr := pPrRe.FindString(inner)
				// Conservar <w:rPr> del primer run si existe.
				rPrRe := regexp.MustCompile(`(?s)<w:rPr\b[^>]*>.*?</w:rPr>`)
				rPr := rPrRe.FindString(inner)
				out.WriteString(pPr)
				out.WriteString(`<w:r>`)
				out.WriteString(rPr)
				out.WriteString(`<w:t xml:space="preserve">`)
				out.WriteString(escapeXMLText(newText))
				out.WriteString(`</w:t></w:r>`)
			} else {
				out.WriteString(inner)
			}
			out.WriteString("</w:p>")
			pIdx++
			pos = fullEnd
			continue
		}

		out.WriteString(xmlStr[pos:absEnd])
		pos = absEnd
	}

	res := []byte(out.String())
	dec := xml.NewDecoder(bytes.NewReader(res))
	for {
		if _, err := dec.Token(); err != nil {
			if err == io.EOF {
				break
			}
			return nil, fmt.Errorf("XML resultante inválido en docx: %w", err)
		}
	}
	return res, nil
}
