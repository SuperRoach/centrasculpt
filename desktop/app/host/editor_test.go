package host

import (
	"bytes"
	"fmt"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"runtime"
	"strconv"
	"testing"

	"github.com/andybalholm/brotli"
)

func TestServeEditor(t *testing.T) {
	root := t.TempDir()
	packed := filepath.Join(root, ".br")
	if err := os.MkdirAll(filepath.Join(packed, "assets"), 0700); err != nil {
		t.Fatal(err)
	}
	plain := bytes.Repeat([]byte("camera assets\x00"), 4096)
	var compressed bytes.Buffer
	writer := brotli.NewWriter(&compressed)
	if _, err := writer.Write(plain); err != nil {
		t.Fatal(err)
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	index := fmt.Sprintf("{\"assets/camera.wasm\":%d,\"worker.js\":%d}", len(plain), len(plain))
	for name, body := range map[string][]byte{
		".br/.lengths.json": []byte(index), ".br/assets/camera.wasm": compressed.Bytes(),
		".br/worker.js": compressed.Bytes(), "index.html": plain, "small.task": plain,
	} {
		if err := os.WriteFile(filepath.Join(root, name), body, 0600); err != nil {
			t.Fatal(err)
		}
	}
	if runtime.GOOS != "windows" {
		outside := filepath.Join(t.TempDir(), "secret")
		if err := os.WriteFile(outside, plain, 0600); err != nil {
			t.Fatal(err)
		}
		if err := os.Symlink(outside, filepath.Join(root, "escape")); err != nil {
			t.Fatal(err)
		}
	}
	request := func(method, url, accept string) *httptest.ResponseRecorder {
		r := httptest.NewRequest(method, url, nil)
		if accept != "" {
			r.Header.Set("Accept-Encoding", accept)
		}
		w := httptest.NewRecorder()
		ServeEditor(w, r, root)
		return w
	}
	for _, c := range []struct{ url, accept, mime, encoding string }{
		{"/assets/camera.wasm?q=1", "gzip, BR", "application/wasm", "br"},
		{"/worker.js", "*", "text/javascript", "br"},
		{"/worker.js", "*;q=1, br;q=0", "text/javascript", ""},
		{"/worker.js", "br;q=0.1, identity;q=1", "text/javascript", ""},
		{"/worker.js", "", "text/javascript", ""},
		{"/small.task", "br", "application/octet-stream", ""},
		{"/", "br", "text/html; charset=utf-8", ""},
	} {
		get, head := request("GET", c.url, c.accept), request("HEAD", c.url, c.accept)
		want := plain
		if c.encoding == "br" {
			want = compressed.Bytes()
		}
		if get.Code != 200 || head.Code != 200 || !bytes.Equal(get.Body.Bytes(), want) || head.Body.Len() != 0 ||
			!reflect.DeepEqual(get.Header(), head.Header()) {
			t.Errorf("GET and HEAD diverged for %+v", c)
		}
		for k, v := range map[string]string{
			"Content-Type": c.mime, "Content-Encoding": c.encoding, "Content-Length": strconv.Itoa(len(want)),
			"Vary": "Accept-Encoding", "Cache-Control": "no-cache", "X-Content-Type-Options": "nosniff",
			"Referrer-Policy": "origin", "X-Frame-Options": "DENY",
		} {
			if got := get.Header().Get(k); got != v {
				t.Errorf("%+v: %s = %q, expected %q", c, k, got, v)
			}
		}
	}
	for _, bad := range []string{"/.br/worker.js", "/%2ebr/.lengths.json", "/worker.js.br", "/missing", "/../index.html", "/%2e%2e/a", "/a%5cb", "/a:b", "/escape", "/index.html%00"} {
		if w := request("GET", bad, ""); w.Code != 404 {
			t.Errorf("%s returned %d", bad, w.Code)
		}
	}
	if w := request("GET", "/", "br, identity;q=0"); w.Code != 406 {
		t.Error(w.Code)
	}
	if w := request("GET", "/worker.js", "br;q=0, identity;q=0"); w.Code != 406 {
		t.Error(w.Code)
	}
	if w := request("POST", "/worker.js", "br"); w.Code != 405 {
		t.Error(w.Code)
	}
	if w := request("GET", "/read-the-docs?q=case", ""); w.Code != 302 || w.Header().Get("Location") != "/read-the-docs/?q=case" {
		t.Error(w.Code)
	}
}
