//go:build !smoketest

package main

import (
	"context"
	"embed"
	"fmt"
	"io/fs"
	"net/http"
	"os"
	"runtime"
	"sync/atomic"

	"github.com/wailsapp/wails/v2"
	"github.com/wailsapp/wails/v2/pkg/options"
	"github.com/wailsapp/wails/v2/pkg/options/assetserver"
	"github.com/wailsapp/wails/v2/pkg/options/linux"
	ui "github.com/wailsapp/wails/v2/pkg/runtime"
)

// Only these bundled setup assets can run inside the privileged webview.
// The offline project editor and website always run in the external browser.
//
//go:embed ui
var assets embed.FS

func protect(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		if r.Method != "GET" && r.Method != "HEAD" {
			http.NotFound(w, r)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func main() {
	root, err := fs.Sub(assets, "ui")
	if err != nil {
		panic(err)
	}
	icon, _ := fs.ReadFile(root, "pliant-512.png")
	var window atomic.Pointer[context.Context]
	app := &Connector{}
	change := func() {
		if ctx := window.Load(); ctx != nil {
			ui.EventsEmit(*ctx, "changed")
		}
	}
	startupErr := app.start(change)
	if startupErr == nil {
		defer app.host.Close()
	}
	err = wails.Run(&options.App{
		Title: "Pliant Connector", Width: 700, Height: 806, MinWidth: 480, MinHeight: 520,
		BackgroundColour: options.NewRGB(251, 252, 248),
		Linux:            &linux.Options{Icon: icon, ProgramName: "pliant-connector", WebviewGpuPolicy: linux.WebviewGpuPolicyNever},
		AssetServer:      &assetserver.Options{Assets: root, Middleware: protect},
		Bind:             []interface{}{app},
		SingleInstanceLock: &options.SingleInstanceLock{UniqueId: "com.pliantsculpt.connector",
			OnSecondInstanceLaunch: func(options.SecondInstanceData) {
				if ctx := window.Load(); ctx != nil {
					ui.WindowUnminimise(*ctx)
					ui.WindowShow(*ctx)
				}
			}},
		OnStartup: func(ctx context.Context) {
			app.open = func(url string) { ui.BrowserOpenURL(ctx, url) }
			app.copy = func(value string) error { return ui.ClipboardSetText(ctx, value) }
			app.save = func() (string, error) {
				return ui.SaveFileDialog(ctx, ui.SaveDialogOptions{Title: "Save Claude Desktop extension", DefaultFilename: "Pliant.mcpb", Filters: []ui.FileFilter{{DisplayName: "Claude Desktop extension", Pattern: "*.mcpb"}}})
			}
			close(app.ready)
		},
		OnDomReady: func(ctx context.Context) {
			if startupErr != nil {
				_, _ = ui.MessageDialog(ctx, ui.MessageDialogOptions{Type: ui.ErrorDialog, Title: "Pliant Connector could not start", Message: startupErr.Error()})
				ui.Quit(ctx)
				return
			}
			window.Store(&ctx)
			change()
		},
		OnBeforeClose: func(ctx context.Context) bool {
			if app.host != nil && app.host.Busy() {
				options := ui.MessageDialogOptions{Type: ui.QuestionDialog, Title: "An assistant is working in Pliant", Message: "Disconnect and stop pending work before quitting?", Buttons: []string{"No", "Yes"}, DefaultButton: "No", CancelButton: "No"}
				if runtime.GOOS == "windows" {
					options.Buttons = nil
				}
				answer, err := ui.MessageDialog(ctx, options)
				if err != nil || answer != "Yes" {
					return true
				}
			}
			window.Store(nil)
			return false
		},
		OnShutdown: func(context.Context) { window.Store(nil) },
	})
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
	}
}
