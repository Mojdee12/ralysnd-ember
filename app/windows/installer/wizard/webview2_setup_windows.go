//go:build windows

package main

import (
	"context"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"time"
	"unsafe"

	webview2 "github.com/jchv/go-webview2"
	"golang.org/x/sys/windows"
)

// WebView2-missing recovery (BUILD 2060, v2059 defect fix).
//
// v2059 silently fell back to the stock Inno wizard when the
// WebView2 runtime was missing — the silent fallback in main(),
// the prime suspect for the owner's "wizard same as before"
// verdict. That fallback is DELETED (see the regression lock
// TestNoStockInnoFallback): the wizard NEVER shows the old Inno
// wizard, silently or otherwise.
//
// Instead, a missing runtime triggers this recovery, in order:
//  1. Download the Microsoft Edge WebView2 Evergreen
//     bootstrapper (the official fwlink) and run it silent
//     (/silent /install) behind a small native progress window
//     (best-effort: if the window cannot be created the install
//     still runs — the window is progress display only, never
//     a gate). The bootstrapper raises its own UAC prompt when
//     it needs elevation for the machine-wide runtime install;
//     a declined UAC fails the install, which lands on step 3.
//  2. Retry creating the WebView2 view once. If the retry
//     succeeds the wizard runs normally — the user never sees
//     anything but the approved wizard pages.
//  3. If the install failed, the download failed (offline),
//     or the retry still finds no runtime, the wizard shows an
//     explicit Ember error (native message box) and exits 1.
//     No install is attempted, nothing is pretended.
//
// The progress window deliberately uses default Windows colours
// (not the Ember dark theme): it is a transient runtime-install
// dialog, not a wizard page, and theming it would need
// WM_CTLCOLORSTATIC handling for readable text. The wizard UI
// itself — the only thing the owner approved — carries the brand.

const (
	// Microsoft's Evergreen bootstrapper fwlink (documented in
	// the WebView2 "distribute" guidance: the bootstrapper
	// downloads the matching Evergreen runtime and installs it).
	webView2BootstrapperURL = "https://go.microsoft.com/fwlink/p/?LinkId=2124703"
	webView2DownloadTimeout = 5 * time.Minute
	webView2InstallTimeout  = 10 * time.Minute
	// The bootstrapper is ~1.5 MB; 32 MB is a generous sanity
	// cap — anything larger is not the bootstrapper.
	webView2DownloadMaxBytes = 32 << 20
)

var (
	comctl32 = windows.NewLazySystemDLL("comctl32.dll")

	procRegisterClassExW     = user32.NewProc("RegisterClassExW")
	procCreateWindowExW      = user32.NewProc("CreateWindowExW")
	procDefWindowProcW       = user32.NewProc("DefWindowProcW")
	procShowWindow           = user32.NewProc("ShowWindow")
	procUpdateWindow         = user32.NewProc("UpdateWindow")
	procGetMessageW          = user32.NewProc("GetMessageW")
	procTranslateMessage     = user32.NewProc("TranslateMessage")
	procDispatchMessageW     = user32.NewProc("DispatchMessageW")
	procDestroyWindow        = user32.NewProc("DestroyWindow")
	procPostQuitMessage      = user32.NewProc("PostQuitMessage")
	procSetWindowTextW       = user32.NewProc("SetWindowTextW")
	procLoadCursorW          = user32.NewProc("LoadCursorW")
	procGetModuleHandleW     = kernel32.NewProc("GetModuleHandleW")
	procInitCommonControlsEx = comctl32.NewProc("InitCommonControlsEx")
)

const (
	wsCaption2       = 0x00C00000
	wsSysMenu2       = 0x00080000
	wsChild          = 0x40000000
	wsVisible        = 0x10000000
	swShow           = 5
	wmDestroy        = 0x0002
	pbsMarquee       = 0x08
	pbmSetMarquee    = 0x040A
	idcArrow         = 32512
	iccProgressClass = 0x20
	colorBtnFace     = 15 // (HBRUSH)(COLOR_BTNFACE+1)
)

// wndClassExW mirrors the Win32 WNDCLASSEXW layout on 64-bit.
type wndClassExW struct {
	cbSize        uint32
	style         uint32
	lpfnWndProc   uintptr
	cbClsExtra    int32
	cbWndExtra    int32
	hInstance     uintptr
	hIcon         uintptr
	hCursor       uintptr
	hbrBackground uintptr
	lpszMenuName  *uint16
	lpszClassName *uint16
	hIconSm       uintptr
}

// msg mirrors the Win32 MSG layout on 64-bit.
type msg struct {
	hwnd    uintptr
	message uint32
	wParam  uintptr
	lParam  uintptr
	time    uint32
	ptX     int32
	ptY     int32
	private uint32
}

type initCommonControlsEx struct {
	dwSize uint32
	dwICC  uint32
}

var progressWndProc = windows.NewCallback(func(hwnd, msg, wParam, lParam uintptr) uintptr {
	if msg == wmDestroy {
		procPostQuitMessage.Call(0)
		return 0
	}
	r, _, _ := procDefWindowProcW.Call(hwnd, msg, wParam, lParam)
	return r
})

// progressWindow is the small native "installing the WebView2
// runtime" dialog: a centred window with a status line and a
// marquee progress bar. Best-effort by construction: show
// returns nil on any failure and the caller proceeds without it.
type progressWindow struct {
	hwnd  uintptr
	label uintptr
	done  chan struct{}
}

func showProgressWindow(title, status string) *progressWindow {
	className, _ := windows.UTF16PtrFromString("EmberWizardWebView2Progress")
	hInstance, _, _ := procGetModuleHandleW.Call(0)
	cursor, _, _ := procLoadCursorW.Call(0, uintptr(idcArrow))
	wc := &wndClassExW{
		cbSize:        uint32(unsafe.Sizeof(wndClassExW{})),
		lpfnWndProc:   progressWndProc,
		hInstance:     hInstance,
		hCursor:       cursor,
		hbrBackground: uintptr(colorBtnFace + 1),
		lpszClassName: className,
	}
	// RegisterClassExW returning 0 is not a failure here: the
	// class may already be registered (a previous wizard run in
	// this session, ERROR_CLASS_ALREADY_EXISTS) — CreateWindowExW
	// below is the real test, and it fails cleanly (hwnd == 0)
	// for any registration problem.
	procRegisterClassExW.Call(uintptr(unsafe.Pointer(wc)))
	icc := &initCommonControlsEx{dwSize: uint32(unsafe.Sizeof(initCommonControlsEx{})), dwICC: iccProgressClass}
	procInitCommonControlsEx.Call(uintptr(unsafe.Pointer(icc)))

	const winW, winH = 440, 150
	screenW, _, _ := procGetSystemMetrics.Call(smCxScreen)
	screenH, _, _ := procGetSystemMetrics.Call(smCyScreen)
	x := (int(screenW) - winW) / 2
	y := (int(screenH) - winH) / 2
	if x < 0 {
		x = 0
	}
	if y < 0 {
		y = 0
	}
	titlePtr, _ := windows.UTF16PtrFromString(title)
	hwnd, _, _ := procCreateWindowExW.Call(0,
		uintptr(unsafe.Pointer(className)),
		uintptr(unsafe.Pointer(titlePtr)),
		uintptr(wsCaption2|wsSysMenu2),
		uintptr(x), uintptr(y), uintptr(winW), uintptr(winH),
		0, 0, hInstance, 0)
	if hwnd == 0 {
		return nil
	}
	statusPtr, _ := windows.UTF16PtrFromString(status)
	label, _, _ := procCreateWindowExW.Call(0,
		uintptr(unsafe.Pointer(windows.StringToUTF16Ptr("STATIC"))),
		uintptr(unsafe.Pointer(statusPtr)),
		uintptr(wsChild|wsVisible),
		20, 18, 400, 44, hwnd, 0, hInstance, 0)
	barClass, _ := windows.UTF16PtrFromString("msctls_progress32")
	bar, _, _ := procCreateWindowExW.Call(0,
		uintptr(unsafe.Pointer(barClass)),
		uintptr(unsafe.Pointer(windows.StringToUTF16Ptr(""))),
		uintptr(wsChild|wsVisible|pbsMarquee),
		20, 72, 400, 24, hwnd, 0, hInstance, 0)
	if bar != 0 {
		// Marquee on, 30 ms step: honest indeterminate motion —
		// the bootstrapper reports no percent to us.
		procSendMessageW.Call(bar, uintptr(pbmSetMarquee), 1, 30)
	}
	procShowWindow.Call(hwnd, uintptr(swShow))
	procUpdateWindow.Call(hwnd)
	pw := &progressWindow{hwnd: hwnd, label: label, done: make(chan struct{})}
	go func() {
		defer close(pw.done)
		var m msg
		for {
			r, _, _ := procGetMessageW.Call(uintptr(unsafe.Pointer(&m)), 0, 0, 0)
			if r == 0 {
				return
			}
			procTranslateMessage.Call(uintptr(unsafe.Pointer(&m)))
			procDispatchMessageW.Call(uintptr(unsafe.Pointer(&m)))
		}
	}()
	return pw
}

func (pw *progressWindow) setStatus(status string) {
	if pw == nil || pw.label == 0 {
		return
	}
	text, _ := windows.UTF16PtrFromString(status)
	procSetWindowTextW.Call(pw.label, uintptr(unsafe.Pointer(text)))
}

func (pw *progressWindow) close() {
	if pw == nil {
		return
	}
	procDestroyWindow.Call(pw.hwnd)
	<-pw.done
}

// downloadWebView2Bootstrapper fetches the Evergreen bootstrapper
// to a temp file. It returns the path, or "" with the reason logged.
func downloadWebView2Bootstrapper() string {
	client := &http.Client{Timeout: webView2DownloadTimeout}
	resp, err := client.Get(webView2BootstrapperURL)
	if err != nil {
		log.Printf("WebView2 recovery: bootstrapper download failed: %v", err)
		return ""
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		log.Printf("WebView2 recovery: bootstrapper download HTTP %s", resp.Status)
		return ""
	}
	path := filepath.Join(os.TempDir(), fmt.Sprintf("ember-webview2-bootstrapper-%d.exe", os.Getpid()))
	f, err := os.OpenFile(path, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o600)
	if err != nil {
		log.Printf("WebView2 recovery: cannot write bootstrapper: %v", err)
		return ""
	}
	n, err := io.CopyN(f, io.LimitReader(resp.Body, webView2DownloadMaxBytes+1), webView2DownloadMaxBytes+1)
	_ = f.Close()
	if err != nil && err != io.EOF {
		log.Printf("WebView2 recovery: bootstrapper download interrupted: %v", err)
		_ = os.Remove(path)
		return ""
	}
	if n > webView2DownloadMaxBytes {
		log.Printf("WebView2 recovery: bootstrapper larger than the %d-byte cap — refusing it", webView2DownloadMaxBytes)
		_ = os.Remove(path)
		return ""
	}
	// Sanity: a Windows executable starts with MZ. Anything else
	// is not the bootstrapper (captive portal, error page).
	head := make([]byte, 2)
	rf, err := os.Open(path)
	if err != nil {
		_ = os.Remove(path)
		return ""
	}
	if _, err := io.ReadFull(rf, head); err != nil || head[0] != 'M' || head[1] != 'Z' {
		log.Printf("WebView2 recovery: downloaded file is not a Windows executable — refusing it")
		_ = rf.Close()
		_ = os.Remove(path)
		return ""
	}
	_ = rf.Close()
	log.Printf("WebView2 recovery: bootstrapper downloaded (%d bytes)", n)
	return path
}

// installWebView2Runtime downloads the Evergreen bootstrapper and
// runs it silent behind the progress window. It returns (true, "")
// only when the installer itself exits 0 — the caller still
// retries the view creation, which is the real proof the runtime
// is present. On failure it returns (false, stage), where stage
// names the step that failed ("download" or "install") so the
// caller can show the right error: a download failure means the
// machine is offline (the bootstrapper is a web stub — it fetches
// the ~150 MB runtime at install time), an install failure most
// often means the user declined the bootstrapper's own UAC prompt
// (the bootstrapper carries requireAdministrator for the
// machine-wide runtime install; the wizard itself stays
// unelevated and must NOT elevate for this).
func installWebView2Runtime() (bool, string) {
	pw := showProgressWindow("Ralysnd Ember Setup", "Downloading the WebView2 runtime…")
	if pw != nil {
		defer pw.close()
	}
	bootstrapper := downloadWebView2Bootstrapper()
	if bootstrapper == "" {
		return false, "download"
	}
	defer os.Remove(bootstrapper)
	if pw != nil {
		pw.setStatus("Installing the WebView2 runtime…")
	}
	ctx, cancel := context.WithTimeout(context.Background(), webView2InstallTimeout)
	defer cancel()
	// The bootstrapper raises its own UAC prompt when it needs
	// elevation for the machine-wide runtime install; a declined
	// prompt fails here and the caller shows the error screen.
	cmd := exec.CommandContext(ctx, bootstrapper, "/silent", "/install")
	if err := cmd.Run(); err != nil {
		log.Printf("WebView2 recovery: bootstrapper install failed: %v", err)
		return false, "install"
	}
	log.Printf("WebView2 recovery: bootstrapper install exited 0")
	return true, ""
}

// newWebView creates the wizard's WebView2 view, recovering from a
// missing runtime through the Evergreen bootstrapper (above) and
// retrying once. It returns (view, "") on success and (nil, stage)
// on failure, where stage is the installWebView2Runtime failure
// stage ("download"/"install") or "missing" when the installer
// exited 0 but the runtime is still not usable. The stock Inno
// wizard is never launched.
func newWebView(opts webview2.WebViewOptions) (webview2.WebView, string) {
	if wv := webview2.NewWithOptions(opts); wv != nil {
		return wv, ""
	}
	log.Printf("WebView2 runtime missing — attempting the Evergreen bootstrapper install")
	ok, stage := installWebView2Runtime()
	if !ok {
		return nil, stage
	}
	if wv := webview2.NewWithOptions(opts); wv != nil {
		log.Printf("WebView2 recovery: runtime present after the bootstrapper install")
		return wv, ""
	}
	log.Printf("WebView2 recovery: runtime still missing after the bootstrapper install")
	return nil, "missing"
}
