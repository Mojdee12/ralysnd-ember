// Portable page-file helpers for the wizard (BUILD 2061).
//
// The wizard used to deliver pages with WebView2 NavigateToString
// (wv.SetHtml). That API refuses HTML over 2 MB — Microsoft Learn:
// "The htmlContent parameter may not be larger than 2 MB" — and the
// pinned go-webview2 discards the E_INVALIDARG HRESULT, so the
// failure was silent and the window stayed white forever (v2060
// owner verdict). Every rendered wizard page is ~2.87 MB (the
// 2,103,607 B map PNG alone is 2,804,812 B as base64), so the old
// path could never show any page.
//
// The fix: write each rendered page to a file in a per-process temp
// dir and navigate to it with a file:// URL (ICoreWebView2::Navigate,
// which has no such size limit). No recompression, no visual change.
// The temp dir is removed in main() after the message loop ends.
//
// This file is portable (no build tag) so the URL builder and the
// file writer — and the regression locks in wizard_test.go — run
// under `go test` on any OS, not only on Windows.

package main

import (
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"strings"
)

// navigateToStringLimit is the WebView2 NavigateToString ceiling in
// bytes (2 MiB), pinned here so the regression lock can assert
// against it instead of a magic number. Source: Microsoft Learn,
// ICoreWebView2::NavigateToString — "The htmlContent parameter may
// not be larger than 2 MB."
const navigateToStringLimit = 2 << 20 // 2,097,152

// pageFileURL turns a page-file path into the file:// URL the
// WebView2 view navigates to. Backslashes become slashes (Windows
// paths), a leading slash is ensured so the URL is
// file:///C:/... on Windows and file:///tmp/... elsewhere, and
// url.URL escapes spaces and other unsafe characters (Temp paths
// commonly contain them, e.g. "C:\Users\John Doe\...").
func pageFileURL(path string) string {
	p := strings.ReplaceAll(path, "\\", "/")
	if !strings.HasPrefix(p, "/") {
		p = "/" + p
	}
	return (&url.URL{Scheme: "file", Path: p}).String()
}

// writePageFile writes one rendered page into dir (created if
// needed) as name+".html" and returns its full path. The file is
// 0600: it is a per-process temp file holding only the wizard's own
// public page markup (no user data, no secrets).
func writePageFile(dir, name, html string) (string, error) {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return "", fmt.Errorf("cannot create wizard page dir %s: %w", dir, err)
	}
	path := filepath.Join(dir, name+".html")
	if err := os.WriteFile(path, []byte(html), 0o600); err != nil {
		return "", fmt.Errorf("cannot write wizard page %s: %w", path, err)
	}
	return path, nil
}
