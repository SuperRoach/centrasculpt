package host

import (
	"encoding/json"
	"testing"
)

func TestSchemaValidation(t *testing.T) {
	if _, err := schema(); err != nil {
		t.Fatal(err)
	}
	c, err := validateCall("capture_scene_preview", json.RawMessage("{}"))
	if err != nil || !c.Image || c.Write || c.Args["width"] != float64(384) {
		t.Fatalf("invalid image defaults: %+v: %v", c, err)
	}
	if !validStatusArgs(json.RawMessage("{}")) || validStatusArgs(json.RawMessage(`{"edit":true}`)) {
		t.Fatal("invalid status validation")
	}
	for name, args := range map[string]string{
		"scene_summary":         `{"id":"a"}`,
		"undo":                  "{}",
		"__proto__":             "{}",
		"capture_scene_preview": `{"width":1}`,
		"create_primitive":      `{"unit":"mm","expectedRevision":"v1","source":{"kind":"capsule","height":2,"diameter":3}}`,
	} {
		if _, err := validateCall(name, json.RawMessage(args)); err == nil {
			t.Errorf("%s accepted invalid arguments", name)
		}
	}
}

// Reference digests generated using scripts/agent-bridge.mjs's JSON.stringify
// of the parsed request (excluding waitForApply). Retries across runtimes must
// address the same transaction even if keys were supplied in a different order.
func TestSchemaFingerprints(t *testing.T) {
	for _, args := range []string{
		`{"expectedRevision":"a","id":"b","name":"  Sample case  ","transactionId":"resize1","waitForApply":false}`,
		`{"name":"Sample case","id":"b","expectedRevision":"a","transactionId":"resize1"}`,
	} {
		c, err := validateCall("object_rename", json.RawMessage(args))
		if err != nil || !c.Write || c.Image || c.Args["name"] != "Sample case" || c.fingerprint() != "3b76971e678db513a6d37c28c539c25419b2c3199739a9c6f2d860db13055acd" {
			t.Fatalf("unexpected normalized rename: %+v: %v", c, err)
		}
	}
	c, err := validateCall("primitive_update", json.RawMessage(`{"expectedRevision":"a","id":"b","unit":"mm","source":{"kind":"box","width":100,"height":40,"depth":20}}`))
	if err != nil || !c.Write || c.fingerprint() != "f2a2ef2aa7ea54c9757574a9a6fd4cf863203ac38dd8feec5d0b691c96fcf682" {
		t.Fatalf("unexpected normalized resize: %+v: %v", c, err)
	}
}
