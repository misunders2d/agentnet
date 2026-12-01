package ui

import (
	"bytes"
	"context"
	"encoding/base64"
	"fmt"
	"io"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"testing"
	"time"
)

// SVG, CSV and PDF attachments open inside the app (owner decision,
// 2026-12-01). The fixture's files cover what each viewer must show and what
// must fail clearly while Download keeps working.

// viewerSVG would set the flag and fetch an outside picture if it ever ran
// as a document. Shown as an <img> it does neither.
const viewerSVG = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="240" height="120" viewBox="0 0 240 120" onload="window.svgExecuted=true">
<script>window.svgExecuted=true;fetch("https://preview.invalid/svg-script")</script>
<rect id="agentnet-svg-marker" width="240" height="120" fill="#2563eb"/>
<image href="https://preview.invalid/svg-image.png" width="10" height="10"/>
<a xlink:href="javascript:window.svgExecuted=true"><text x="20" y="70" fill="#fff">SVG</text></a>
</svg>
`

const viewerCSV = "Product,Note,Units\r\n\"Sheet set, queen\",\"Says \"\"soft\"\"\",12\r\n\"Duvet\r\ncover\",<b>not bold</b>,3\r\n"

// viewerPDF makes a two-page PDF: text on each page, a web link on page one
// and an OpenAction that would run JavaScript in a reader that runs scripts.
func viewerPDF() []byte { return makePDF(2, true) }

// makePDF makes a PDF of n text pages; with extras, page one has a web link
// and the document an OpenAction script.
func makePDF(n int, extras bool) []byte {
	catalog, annots := "<< /Type /Catalog /Pages 2 0 R >>", ""
	if extras {
		catalog, annots = "<< /Type /Catalog /Pages 2 0 R /OpenAction 4 0 R >>", " /Annots [5 0 R]"
	}
	kids := make([]string, n)
	for i := range kids {
		kids[i] = fmt.Sprintf("%d 0 R", 6+2*i)
	}
	objects := []string{
		catalog,
		fmt.Sprintf("<< /Type /Pages /Kids [%s] /Count %d >>", strings.Join(kids, " "), n),
		"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
		"<< /S /JavaScript /JS (app.alert\\('pdf script ran'\\); this.submitForm\\('https://preview.invalid/pdf-js'\\);) >>",
		"<< /Type /Annot /Subtype /Link /Rect [20 120 200 150] /Border [0 0 0] /A << /S /URI /URI (https://preview.invalid/pdf-link) >> >>",
	}
	for i := 0; i < n; i++ {
		text := fmt.Sprintf("Page %d", i+1)
		if extras {
			text = []string{"First page link", "Second page"}[min(i, 1)]
		}
		a := ""
		if i == 0 {
			a = annots
		}
		s := "BT /F1 24 Tf 20 130 Td (" + text + ") Tj ET"
		objects = append(objects,
			fmt.Sprintf("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /Font << /F1 3 0 R >> >> /Contents %d 0 R%s >>", 7+2*i, a),
			fmt.Sprintf("<< /Length %d >>\nstream\n%s\nendstream", len(s), s))
	}
	var b bytes.Buffer
	b.WriteString("%PDF-1.7\n%\xe2\xe3\xcf\xd3\n")
	offsets := make([]int, len(objects))
	for i, o := range objects {
		offsets[i] = b.Len()
		fmt.Fprintf(&b, "%d 0 obj\n%s\nendobj\n", i+1, o)
	}
	xref := b.Len()
	fmt.Fprintf(&b, "xref\n0 %d\n0000000000 65535 f \n", len(objects)+1)
	for _, off := range offsets {
		fmt.Fprintf(&b, "%010d 00000 n \n", off)
	}
	fmt.Fprintf(&b, "trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n", len(objects)+1, xref)
	return b.Bytes()
}

// viewerSVGViewBox has no width or height: its size comes from its viewBox.
const viewerSVGViewBox = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 100"><rect width="400" height="100" fill="#16a34a"/></svg>`

// viewerSVGForeign holds HTML in a foreignObject, which some engines refuse
// to draw onto a canvas: it shows as a picture or says it can't, never more.
const viewerSVGForeign = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><foreignObject width="200" height="100"><div xmlns="http://www.w3.org/1999/xhtml" style="background:#f59e0b">HTML inside</div></foreignObject></svg>`

// viewerDamagedPDF starts as a PDF and has nothing of one after its header.
var viewerDamagedPDF = append([]byte("%PDF-1.7\n"), bytes.Repeat([]byte("\x9c\x01garbage \xff"), 64)...)

type viewerFile struct {
	name string
	data []byte
	size int64 // the attachment's stated size, when not len(data)
}

type fileViewersFixture struct {
	*pictureFixture
	mu    sync.Mutex
	files map[string][]viewerFile
	reads map[string]int
}

func newFileViewersFixture() *fileViewersFixture {
	csvHuge := make([]byte, 0)
	return &fileViewersFixture{pictureFixture: newPictureFixture(), reads: map[string]int{}, files: map[string][]viewerFile{
		"viewer-pictures": {
			{name: "diagram.svg", data: []byte(viewerSVG)},
			{name: "broken.svg", data: []byte("<html><body>not a picture</body></html>")},
			{name: "huge.svg", data: []byte(viewerSVG), size: 2 << 20},
			{name: "viewbox.svg", data: []byte(viewerSVGViewBox)},
			{name: "foreign.svg", data: []byte(viewerSVGForeign)},
		},
		"viewer-tables": {
			{name: "orders.csv", data: []byte(viewerCSV)},
			{name: "broken.csv", data: []byte("a,\"open quote\nb,c\n")},
			{name: "binary.csv", data: []byte("a,b\x00\x01\x02")},
			{name: "huge.csv", data: append(csvHuge, "a,b\n"...), size: 9 << 20},
		},
		"viewer-pdfs": {
			{name: "brochure.pdf", data: viewerPDF()},
			{name: "broken.pdf", data: []byte("this is not a PDF")},
			{name: "huge.pdf", data: viewerPDF(), size: 17 << 20},
			{name: "damaged.pdf", data: viewerDamagedPDF},
			{name: "long.pdf", data: makePDF(40, false)},
		},
	}}
}

// The same viewers in a group chat: one shared message renderer, every scope.
const viewerGroup = "viewer-group"

func (f *fileViewersFixture) Overview() (Overview, error) {
	o, err := f.pictureFixture.Overview()
	o.DMs = append(o.DMs, DMSummary{ID: viewerGroup, Kind: "group", Title: "Files group", Created: f.now(), LastAt: f.now().Add(-time.Minute), Count: 2, Last: "Files"})
	return o, err
}

func (f *fileViewersFixture) DM(id string) (DMThread, error) {
	dm, err := f.pictureFixture.DM(id)
	dm.Messages = nil
	ids := []string{"viewer-pictures", "viewer-tables", "viewer-pdfs"}
	if id == viewerGroup {
		dm.ID, dm.Kind, dm.Title, ids = viewerGroup, "group", "Files group", []string{"viewer-pictures", "viewer-pdfs"}
		dm.Members = []GroupMemberView{{PersonView: PersonView{Person: "alice", Label: "Alice", Address: "alice/laptop", State: "self"}, Admin: true},
			{PersonView: PersonView{Person: "bob", Label: "Bob", Address: "bob/desk", State: "pinned"}}}
	}
	for _, id := range ids {
		m := DMMessage{ID: id, LID: id, Dir: "in", From: "bob/desk", Kind: "message", Body: "Files: " + id, At: f.now(), State: "received"}
		for i, v := range f.files[id] {
			size := v.size
			if size == 0 {
				size = int64(len(v.data))
			}
			m.Attachments = append(m.Attachments, FileView{Index: i, Name: v.name, Size: size, Openable: true})
		}
		dm.Messages = append(dm.Messages, m)
	}
	return dm, err
}

func (f *fileViewersFixture) OpenFile(_ context.Context, dir, id string, index int) (io.ReadCloser, string, error) {
	files := f.files[id]
	if dir != "in" || index < 0 || index >= len(files) {
		return nil, "", ErrNotFound
	}
	f.mu.Lock()
	f.reads[files[index].name]++
	f.mu.Unlock()
	return io.NopCloser(bytes.NewReader(files[index].data)), files[index].name, nil
}

func TestFileViewersRendered(t *testing.T) {
	if os.Getenv("AGENTNET_PLAYWRIGHT") == "" {
		t.Skip("opt-in rendered attachment viewers check")
	}
	f := newFileViewersFixture()
	t.Setenv("VIEWER_SVG", viewerSVG)
	t.Setenv("VIEWER_CSV", viewerCSV)
	t.Setenv("VIEWER_PDF", base64.StdEncoding.EncodeToString(viewerPDF()))
	ts := httptest.NewUnstartedServer(nil)
	ts.Config.Handler = New(f, ts.Listener.Addr().String(), testToken).Handler()
	ts.Start()
	defer ts.Close()
	out := browserCheck(t, "testdata/file_viewers_rendered_check.cjs", ts.URL+"/?t="+testToken)
	if !strings.Contains(out, "file viewers rendered PASS") {
		t.Fatalf("no pass line:\n%s", out)
	}
	t.Logf("%s", out)
	f.mu.Lock()
	defer f.mu.Unlock()
	// Too-large files are never fetched to preview (only by Download; the
	// group check downloads nothing).
	for _, name := range []string{"huge.svg", "huge.csv", "huge.pdf"} {
		if f.reads[name] != 4 {
			t.Errorf("%s read %d times, want 4 (one Download each for Comic and Office at two sizes)", name, f.reads[name])
		}
	}
}

func TestFileViewersCheck(t *testing.T) {
	runNodeCheck(t, "testdata/file_viewers_check.mjs")
}
