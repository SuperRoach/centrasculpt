package host

import (
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"strconv"
	"strings"
	"sync"

	"github.com/andybalholm/brotli"
)

var editorMedia = map[string]string{
	".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript",
	".json": "application/json", ".webmanifest": "application/manifest+json", ".css": "text/css",
	".wasm": "application/wasm", ".woff2": "font/woff2", ".svg": "image/svg+xml",
	".png": "image/png", ".ico": "image/x-icon", ".jpg": "image/jpeg", ".webp": "image/webp",
	".mp3": "audio/mpeg", ".wav": "audio/wav", ".ogg": "audio/ogg",
}

// An installed editor is immutable for the lifetime of the app. Keep a
// single index even when the browser requests multiple worker files at once.
var editorIndexes sync.Map

func editorLengths(root string, dir *os.Root) (map[string]int64, error) {
	if index, ok := editorIndexes.Load(root); ok {
		return index.(map[string]int64), nil
	}
	sizes := map[string]int64{}
	raw, err := dir.ReadFile(filepath.Join(".br", ".lengths.json"))
	if err == nil {
		err = json.Unmarshal(raw, &sizes)
	}
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return nil, err
	}
	editorIndexes.Store(root, sizes)
	return sizes, nil
}

func editorEncoding(header string, packed bool) string {
	weights := map[string]float64{}
	for _, entry := range strings.Split(strings.ToLower(header), ",") {
		name, params, hasQ := strings.Cut(entry, ";")
		q := 1.0
		if hasQ {
			parameter, value, _ := strings.Cut(params, "=")
			parsed, err := strconv.ParseFloat(strings.TrimSpace(value), 64)
			q = 0
			if strings.TrimSpace(parameter) == "q" && err == nil && parsed >= 0 && parsed <= 1 {
				q = parsed
			}
		}
		weights[strings.TrimSpace(name)] = q
	}
	wildcard, hasWildcard := weights["*"]
	br, hasBr := weights["br"]
	if !hasBr {
		br = wildcard
	}
	identity, hasIdentity := weights["identity"]
	if packed && br > 0 && br >= identity {
		return "br"
	}
	if (hasIdentity && identity == 0) || (!hasIdentity && hasWildcard && wildcard == 0) {
		return ""
	}
	return "identity"
}

// Restrict all reads (including links) to the staged editor. Original URLs
// refer to one representation on disk, decoded on the fly for older clients.
func ServeEditor(w http.ResponseWriter, r *http.Request, root string) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	name, ok := strings.CutPrefix(r.URL.Path, "/")
	if !ok || !filepath.IsAbs(root) || strings.ContainsAny(name, "\\:\x00") {
		w.WriteHeader(http.StatusNotFound)
		return
	}
	switch name {
	case "about", "connect", "read-the-docs":
		dest := "/" + name + "/"
		if r.URL.RawQuery != "" {
			dest += "?" + r.URL.RawQuery
		}
		w.Header().Set("Location", dest)
		w.WriteHeader(http.StatusFound)
		return
	}
	if name == "" || strings.HasSuffix(name, "/") {
		name += "index.html"
	}
	if !fs.ValidPath(name) || strings.HasPrefix(name, ".") || strings.Contains(name, "/.") {
		w.WriteHeader(http.StatusNotFound)
		return
	}
	dir, err := os.OpenRoot(root)
	if err != nil {
		w.WriteHeader(http.StatusNotFound)
		return
	}
	defer dir.Close()
	sizes, err := editorLengths(root, dir)
	if err != nil {
		w.WriteHeader(http.StatusInternalServerError)
		return
	}
	size, packed := sizes[name]
	filename := filepath.FromSlash(name)
	if packed {
		filename = filepath.Join(".br", filename)
	}
	file, err := dir.Open(filename)
	if err != nil {
		w.WriteHeader(http.StatusNotFound)
		return
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil || !info.Mode().IsRegular() {
		w.WriteHeader(http.StatusNotFound)
		return
	}

	h := w.Header()
	h.Add("Vary", "Accept-Encoding")
	selected := editorEncoding(strings.Join(r.Header.Values("Accept-Encoding"), ","), packed)
	if selected == "" {
		w.WriteHeader(http.StatusNotAcceptable)
		return
	}
	if selected == "br" {
		h.Set("Content-Encoding", "br")
	}
	decode := packed && selected == "identity"
	if !decode {
		size = info.Size()
	}
	mime := editorMedia[path.Ext(name)]
	if mime == "" {
		mime = "application/octet-stream"
	}
	h.Set("Content-Type", mime)
	h.Set("Content-Length", strconv.FormatInt(size, 10))
	h.Set("Cache-Control", "no-cache")
	h.Set("X-Frame-Options", "DENY")
	h.Set("X-Content-Type-Options", "nosniff")
	h.Set("Referrer-Policy", "origin")
	w.WriteHeader(http.StatusOK)
	if r.Method == http.MethodHead {
		return
	}
	var body io.Reader = file
	if decode {
		body = brotli.NewReader(file)
	}
	io.Copy(w, body)
}
