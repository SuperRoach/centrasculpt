package host

import (
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"maps"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

// A saved preference only recognizes a browser. It never stores an access
// token, edit permission, project or assistant. Compatible with 0.10.12.
type browserPairing struct {
	file, website, digest string
	tabs                  map[string]tabLease
	request               *invitation
}

type invitation struct {
	id, offer    string
	ctx          context.Context
	after, until time.Time
	previous     map[string]tabLease
	target       tabLease
	claimed      bool
}

type tabLease struct {
	id, projectID string
	until         time.Time
}

var hexKey = regexp.MustCompile("^[0-9a-f]{64}$")

func loadPairing(directory, website string) browserPairing {
	p := browserPairing{file: filepath.Join(directory, "codex-browser.json"), website: website, tabs: make(map[string]tabLease)}
	file, err := os.Open(p.file)
	if err != nil {
		return p
	}
	defer file.Close()
	data, err := io.ReadAll(io.LimitReader(file, 4097))
	if err != nil || len(data) > 4096 {
		return p
	}
	var record map[string]string
	if json.Unmarshal(data, &record) == nil && record["website"] == website && hexKey.MatchString(record["digest"]) {
		p.digest = record["digest"]
	}
	return p
}

func (p *browserPairing) enabled() bool { return p.digest != "" }

func (p *browserPairing) hash(key string) string {
	digest := sha256.Sum256([]byte(p.website + "\n" + key))
	return hex.EncodeToString(digest[:])
}

func (p *browserPairing) trusted(auth string) bool {
	key, ok := strings.CutPrefix(auth, "Bearer ")
	return p.enabled() && ok && hexKey.MatchString(key) && subtle.ConstantTimeCompare([]byte(p.hash(key)), []byte(p.digest)) == 1
}

func (p *browserPairing) remember() (string, error) {
	key := sessionKey()
	value := p.hash(key)
	record, err := json.Marshal(map[string]string{"website": p.website, "digest": value})
	if err != nil {
		return "", err
	}
	path, err := stagePrivate(filepath.Dir(p.file), record)
	if err != nil {
		return "", err
	}
	if err = os.Rename(path, p.file); err != nil {
		os.Remove(path)
		return "", err
	}
	p.cancel()
	clear(p.tabs)
	p.digest = value
	return key, nil
}

func (p *browserPairing) forget() error {
	p.cancel()
	clear(p.tabs)
	p.digest = ""
	err := os.Remove(p.file)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	return err
}

func (p *browserPairing) prune() {
	now := time.Now()
	for id, tab := range p.tabs {
		if !now.Before(tab.until) {
			delete(p.tabs, id)
		}
	}
}

func (p *browserPairing) start(ctx context.Context, id string) *invitation {
	p.prune()
	if !p.valid(p.request) {
		p.cancel()
	}
	if !p.enabled() || p.request != nil || ctx.Err() != nil {
		return nil
	}
	now := time.Now()
	p.request = &invitation{
		id: id, ctx: ctx, after: now.Add(1500 * time.Millisecond), until: now.Add(9 * time.Second),
		previous: maps.Clone(p.tabs), offer: sessionKey(),
	}
	return p.request
}

func (p *browserPairing) valid(v *invitation) bool {
	return v != nil && v == p.request && v.ctx.Err() == nil && time.Now().Before(v.until)
}

func (p *browserPairing) cancel() { p.request = nil }

func (p *browserPairing) leave(tabID string) {
	delete(p.tabs, tabID)
	if p.request != nil && p.request.target.id == tabID {
		p.cancel()
	}
}

func (p *browserPairing) ready(tabID, projectID string) map[string]any {
	p.prune()
	result := map[string]any{}
	if _, ok := p.tabs[tabID]; !ok && len(p.tabs) >= 16 {
		p.cancel()
		return result
	}
	tab := tabLease{tabID, projectID, time.Now().Add(4600 * time.Millisecond)}
	p.tabs[tabID] = tab
	v := p.request
	if !p.valid(v) {
		return result
	}
	// A reload can leave a stale tab. Wait for its lease to expire, but
	// cancel on two live responders or a project switch in a responding tab.
	if v.target.id == "" {
		v.target = tab
	}
	old, seen := v.previous[tabID]
	if (seen && old.projectID != projectID) || v.target.id != tabID || v.target.projectID != projectID {
		p.cancel()
	} else if len(p.tabs) == 1 && !time.Now().Before(v.after) && !v.claimed {
		result["offer"] = v.offer
	}
	return result
}

func (p *browserPairing) claim(tabID, projectID, offer string) *invitation {
	p.prune()
	v := p.request
	_, ok := p.tabs[tabID]
	if !p.valid(v) || time.Now().Before(v.after) || len(p.tabs) != 1 || !ok ||
		v.target.id != tabID || v.target.projectID != projectID || v.offer != offer || v.claimed {
		return nil
	}
	v.claimed = true
	return v
}
