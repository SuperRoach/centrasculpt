package host

import (
	"crypto/sha256"
	_ "embed"
	"encoding/hex"
	"encoding/json"
	"errors"
	"sync"

	"github.com/dop251/goja"
)

// Generated from the same module as the developer bridge by build-validator.mjs.
// The VM gets no I/O bindings. Arguments always enter via JSON.parse, never eval.
//
//go:embed validator.js
var validatorSource string

type checkedCall struct {
	Args             map[string]any
	Write, Image     bool
	FingerprintInput string
	Error            string
}

func (c checkedCall) fingerprint() string {
	sum := sha256.Sum256([]byte(c.FingerprintInput))
	return hex.EncodeToString(sum[:])
}

// Share the immutable schemas across grants. Runtime calls must be serialized,
// but the editor and IPC never wait under this lock for a job to finish.
var schema = sync.OnceValues(func() (func(string, string) (string, error), error) {
	vm := goja.New()
	vm.SetMaxCallStackSize(1024)
	if _, err := vm.RunString(validatorSource); err != nil {
		return nil, err
	}
	var validate func(string, string) (string, error)
	if err := vm.ExportTo(vm.Get("pliantSchema").ToObject(vm).Get("validate"), &validate); err != nil {
		return nil, err
	}
	var lock sync.Mutex
	return func(name, args string) (string, error) {
		lock.Lock()
		defer lock.Unlock()
		result, err := validate(name, args)
		if err != nil {
			return "", errors.New("Invalid tool arguments.")
		}
		return result, nil
	}, nil
})

func validateCall(name string, args json.RawMessage) (checkedCall, error) {
	var call checkedCall
	// Keep the same 64 KiB limit as the developer bridge, including the
	// envelope. The native helper already supplies the protocol separately.
	request, err := json.Marshal(struct {
		Name     string          `json:"name"`
		Args     json.RawMessage `json:"args"`
		Protocol int             `json:"protocol"`
	}{name, args, 1})
	if err != nil || len(request) > 65536 {
		return call, errors.New("Invalid request or request exceeds 64 KiB.")
	}
	validate, err := schema()
	if err != nil {
		return call, errors.New("Could not load Pliant validation rules.")
	}
	raw, err := validate(name, string(args))
	if err != nil {
		return call, err
	}
	if json.Unmarshal([]byte(raw), &call) != nil {
		return call, errors.New("Invalid tool validation result.")
	}
	if call.Error != "" {
		return call, errors.New(call.Error)
	}
	if call.Args == nil || call.FingerprintInput == "" {
		return call, errors.New("Incomplete tool validation result.")
	}
	return call, nil
}

func validStatusArgs(args json.RawMessage) bool {
	_, err := validateCall("get_connection_status", args)
	return err == nil
}
