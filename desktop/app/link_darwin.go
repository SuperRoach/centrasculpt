//go:build !smoketest

package main

// macOS uses UTType in native save dialogs.

// #cgo LDFLAGS: -framework UniformTypeIdentifiers
import "C"
