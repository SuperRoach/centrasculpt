package main

import (
	"context"
	"net"
	"regexp"
	"strings"

	"github.com/Microsoft/go-winio"
)

var pipeID = regexp.MustCompile("^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$")

func dialLocal(ctx context.Context, endpoint string) (net.Conn, error) {
	id, local := strings.CutPrefix(endpoint, "\\\\.\\pipe\\pliant-")
	if !local || !pipeID.MatchString(id) {
		return nil, errOffline
	}
	return winio.DialPipeContext(ctx, endpoint)
}
