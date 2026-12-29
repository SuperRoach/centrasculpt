package main

import (
	"archive/zip"
	"encoding/json"
	"io"
	"os"
	"path/filepath"
)

// Include the signed helper, never the local registration or browser pairing.
func writeExtension(dest io.Writer, helper, platform, version string) error {
	source, err := os.Open(helper)
	if err != nil {
		return err
	}
	defer source.Close()
	entry := "server/" + filepath.Base(helper)
	manifest := map[string]any{
		"manifest_version": "0.3", "name": "pliant-connector", "display_name": "Pliant Connector",
		"description": "Work with the Pliant project you approve on this computer.",
		"version":     version, "author": map[string]string{"name": "Pliant"}, "homepage": web + "connect/",
		"server":        map[string]any{"type": "binary", "entry_point": entry, "mcp_config": map[string]any{"command": "${__dirname}/" + entry, "args": []string{"Claude Desktop"}}},
		"compatibility": map[string]any{"platforms": []string{platform}},
	}
	archive := zip.NewWriter(dest)
	m, err := archive.Create("manifest.json")
	if err != nil {
		return err
	}
	if err = json.NewEncoder(m).Encode(manifest); err != nil {
		return err
	}
	header := &zip.FileHeader{Name: entry, Method: zip.Store}
	header.SetMode(0755)
	binary, err := archive.CreateHeader(header)
	if err != nil {
		return err
	}
	if _, err = io.Copy(binary, source); err != nil {
		return err
	}
	return archive.Close()
}

func saveExtension(path, helper, platform, version string) (bool, error) {
	file, err := os.CreateTemp(filepath.Dir(path), ".pliant-*.mcpb")
	if err != nil {
		return false, err
	}
	defer os.Remove(file.Name())
	err = writeExtension(file, helper, platform, version)
	if closeErr := file.Close(); err == nil {
		err = closeErr
	}
	if err == nil {
		err = os.Rename(file.Name(), path)
	}
	return err == nil, err
}
