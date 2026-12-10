//go:build windows

package main

import (
	"fmt"
	"os"
	"path/filepath"
	"unsafe"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"
)

// This file is the wizard's only Win32 surface: DPI awareness, the
// frameless window, drag, the native folder picker, the OS language,
// the previous-install lookup, setup.exe location, and the
// graceful/forced setup shutdown. It contains no install logic and
// never launches or connects the app.

var (
	user32   = windows.NewLazySystemDLL("user32.dll")
	shell32  = windows.NewLazySystemDLL("shell32.dll")
	ole32    = windows.NewLazySystemDLL("ole32.dll")
	kernel32 = windows.NewLazySystemDLL("kernel32.dll")

	procSetProcessDpiAwarenessContext = user32.NewProc("SetProcessDpiAwarenessContext")
	procSetProcessDPIAware            = user32.NewProc("SetProcessDPIAware")
	procGetWindowLongPtrW             = user32.NewProc("GetWindowLongPtrW")
	procSetWindowLongPtrW             = user32.NewProc("SetWindowLongPtrW")
	procSetWindowPos                  = user32.NewProc("SetWindowPos")
	procGetSystemMetrics              = user32.NewProc("GetSystemMetrics")
	procReleaseCapture                = user32.NewProc("ReleaseCapture")
	procSendMessageW                  = user32.NewProc("SendMessageW")
	procPostMessageW                  = user32.NewProc("PostMessageW")
	procEnumWindows                   = user32.NewProc("EnumWindows")
	procGetClassNameW                 = user32.NewProc("GetClassNameW")
	procGetWindowThreadProcessId      = user32.NewProc("GetWindowThreadProcessId")
	procMessageBoxW                   = user32.NewProc("MessageBoxW")
	procSHBrowseForFolderW            = shell32.NewProc("SHBrowseForFolderW")
	procSHGetPathFromIDListW          = shell32.NewProc("SHGetPathFromIDListW")
	procCoTaskMemFree                 = ole32.NewProc("CoTaskMemFree")
	procGetUserDefaultUILanguage      = kernel32.NewProc("GetUserDefaultUILanguage")
	procGetDiskFreeSpaceExW           = kernel32.NewProc("GetDiskFreeSpaceExW")
)

const (
	wsCaption           = 0x00C00000
	wsSysMenu           = 0x00080000
	wsThickFrame        = 0x00040000
	wsMinimizeBox       = 0x00020000
	wsMaximizeBox       = 0x00010000
	swpNoMove           = 0x0002
	swpNoZOrder         = 0x0004
	swpFrameChanged     = 0x0020
	smCxScreen          = 0
	smCyScreen          = 1
	wmClose             = 0x0010
	wmNCLButtonDown     = 0x00A1
	htCaption           = 2
	mbOK                = 0x00000000
	mbIconError         = 0x00000010
	bifReturnOnlyFSDirs = 0x00000001
	bifNewDialogStyle   = 0x00000040
	bffmInitialized     = 1
	bffmSetSelectionW   = 0x0467
	// DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2
	dpiPerMonitorV2 = uintptr(0xFFFFFFFC)
)

// GWL_STYLE (-16) as a variable, not a constant: converting a
// negative constant to uintptr is a compile error, while converting
// this runtime int wraps to the two's-complement value the API
// expects (0xFFFFFFFFFFFFFFF0 on 64-bit).
var gwlStyle = -16

func ensureDPIAware() {
	// Per-monitor V2 so the fixed 800x560 window is 800x560 CSS px
	// at any scaling (his display class is 125%/150%) and the
	// WebView2 content is not bitmap-scaled blurry. No manifest is
	// embedded in the Go exe, so this call is the DPI declaration.
	r, _, _ := procSetProcessDpiAwarenessContext.Call(dpiPerMonitorV2)
	if r == 0 {
		procSetProcessDPIAware.Call()
	}
}

func makeFrameless(hwnd uintptr, width, height int) {
	// The approved samples carry no OS title bar: the page's own
	// 44px top bar (brand + step + x) IS the title bar. Strip the
	// OS frame the library created, then size the window to exactly
	// the stage (800x560) and re-centre it.
	style, _, _ := procGetWindowLongPtrW.Call(hwnd, uintptr(gwlStyle))
	style &^= uintptr(wsCaption | wsSysMenu | wsThickFrame | wsMinimizeBox | wsMaximizeBox)
	procSetWindowLongPtrW.Call(hwnd, uintptr(gwlStyle), style)
	screenW, _, _ := procGetSystemMetrics.Call(smCxScreen)
	screenH, _, _ := procGetSystemMetrics.Call(smCyScreen)
	x := (int(screenW) - width) / 2
	y := (int(screenH) - height) / 2
	if x < 0 {
		x = 0
	}
	if y < 0 {
		y = 0
	}
	procSetWindowPos.Call(hwnd, 0, uintptr(x), uintptr(y),
		uintptr(width), uintptr(height), uintptr(swpNoZOrder|swpFrameChanged))
}

func beginDrag(hwnd uintptr) {
	// A frameless window has no caption to grab: synthesize the
	// caption drag the OS performs for a titled window.
	procReleaseCapture.Call()
	procSendMessageW.Call(hwnd, uintptr(wmNCLButtonDown), uintptr(htCaption), 0)
}

func msgBox(text, title string) {
	t, _ := windows.UTF16PtrFromString(text)
	c, _ := windows.UTF16PtrFromString(title)
	procMessageBoxW.Call(0, uintptr(unsafe.Pointer(t)), uintptr(unsafe.Pointer(c)),
		uintptr(mbOK|mbIconError))
}

// osUILanguage returns the .iss language code for the OS UI language.
func osUILanguage() string {
	langID, _, _ := procGetUserDefaultUILanguage.Call()
	return LangCodeForPrimary(uint16(langID & 0x3FF))
}

const emberUninstallKey = `SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\{6F3A2C1E-9B4D-4E7A-8C21-5D0F7B9E4A63}_is1`

// previousInstallDir returns the folder a previous install lives in
// (its HKLM uninstall registration), or "" when there is none. The
// wizard defaults the Folder page to it on upgrade, so an upgrade
// installs over the existing tree instead of stranding it.
func previousInstallDir() string {
	k, err := registry.OpenKey(registry.LOCAL_MACHINE, emberUninstallKey,
		registry.QUERY_VALUE|registry.WOW64_64KEY)
	if err != nil {
		return ""
	}
	defer k.Close()
	loc, _, err := k.GetStringValue("InstallLocation")
	if err != nil || loc == "" {
		return ""
	}
	if st, err := os.Stat(loc); err != nil || !st.IsDir() {
		return ""
	}
	return loc
}

func defaultInstallDir() string {
	// 64-bit process: %ProgramFiles% is C:\Program Files, matching
	// the .iss DefaultDirName {autopf}\Ralysnd Ember.
	if pf := os.Getenv("ProgramFiles"); pf != "" {
		return filepath.Join(pf, "Ralysnd Ember")
	}
	return `C:\Program Files\Ralysnd Ember`
}

// findSetupExe locates the Inno setup.exe the wizard drives. The
// bundle ships it beside the wizard exe as
// Ralysnd-Ember-<version>-Windows-Setup-x64.exe, or — since BUILD
// 2060, when the primary Setup exe IS the wizard with the payload
// embedded — as Ralysnd-Ember-<version>-Windows-Setup-x64-inner.exe
// (the zip bundle's copy). --setup overrides. A missing setup.exe
// is a startup failure, never a wizard that pretends to install.
func findSetupExe(exeDir, version, override string) (string, error) {
	if override != "" {
		if st, err := os.Stat(override); err == nil && !st.IsDir() {
			abs, err := filepath.Abs(override)
			if err == nil {
				return abs, nil
			}
			return override, nil
		}
		return "", fmt.Errorf("setup file not found: %s", override)
	}
	// BUILD 2060: two beside-exe names — the plain setup exe
	// (pre-2060 bundles) and the -inner exe (the 2060 bundle,
	// whose primary Setup exe is the wizard itself).
	for _, name := range []string{
		fmt.Sprintf("Ralysnd-Ember-%s-Windows-Setup-x64.exe", version),
		fmt.Sprintf("Ralysnd-Ember-%s-Windows-Setup-x64-inner.exe", version),
	} {
		p := filepath.Join(exeDir, name)
		if st, err := os.Stat(p); err == nil && !st.IsDir() {
			return p, nil
		}
	}
	matches, _ := filepath.Glob(filepath.Join(exeDir, "Ralysnd-Ember-*-Windows-Setup-x64*.exe"))
	if len(matches) == 1 {
		// G6-2 (BUILD 2059 Phase 6 scan): the glob fallback used
		// to accept ANY single match, so a stale different-version
		// setup beside the wizard would install while the pages
		// showed the manifest version. Require the version to
		// match; anything else is an error, never a silent swap.
		if ver := setupVersionFromName(matches[0]); ver == version {
			return matches[0], nil
		}
		return "", fmt.Errorf("setup file beside the wizard is version %s, not %s — run with --setup <file>",
			setupVersionFromName(matches[0]), version)
	}
	if len(matches) > 1 {
		return "", fmt.Errorf("several setup files beside the wizard (%d) — run with --setup <file>", len(matches))
	}
	return "", fmt.Errorf("no Ralysnd-Ember-*-Windows-Setup-x64*.exe beside the wizard in %s", exeDir)
}

// findSetupWindow returns the top-level TMainForm window owned by
// pid, or 0 when there is none. It ENUMERATES: a first-match lookup
// returns the first TMainForm system-wide, so a concurrently-running
// Inno installer could make the PID check fail closed and skip the
// graceful cancel even though OUR setup has its own TMainForm —
// the cancel path would then go straight to a forced kill and skip
// Inno's rollback. Enumerating and matching the PID finds our
// window regardless of what else is installing (G6-1, BUILD 2059
// Phase 6 scan).
func findSetupWindow(pid int) uintptr {
	var found uintptr
	classBuf := make([]uint16, 64)
	cb := windows.NewCallback(func(hwnd, _ uintptr) uintptr {
		var wpid uint32
		procGetWindowThreadProcessId.Call(hwnd, uintptr(unsafe.Pointer(&wpid)))
		if int(wpid) != pid {
			return 1 // not our setup — keep looking
		}
		n, _, _ := procGetClassNameW.Call(hwnd,
			uintptr(unsafe.Pointer(&classBuf[0])), uintptr(len(classBuf)))
		if n == 0 {
			return 1
		}
		if windows.UTF16ToString(classBuf[:n]) == "TMainForm" {
			found = hwnd
			return 0 // stop enumerating
		}
		return 1
	})
	procEnumWindows.Call(cb, 0)
	return found
}

// closeSetupGracefully asks Inno to cancel itself: WM_CLOSE to its
// main window (class TMainForm, verified to belong to our setup PID)
// runs Inno's own cancel path — rollback of the partial install,
// exit code 5 (user cancelled during installation). It returns true
// when the process exited on its own after the close. A forced
// TerminateProcess never runs Inno's cleanup, so it is only the
// last resort after this returns false.
func closeSetupGracefully(ph *procHandle) bool {
	if ph == nil || ph.cmd == nil || ph.cmd.Process == nil {
		return false
	}
	// Enumerated by PID (findSetupWindow), never a first-match
	// lookup: a foreign Inno window must not make the graceful
	// path fail closed while our own TMainForm exists.
	hwnd := findSetupWindow(ph.cmd.Process.Pid)
	if hwnd == 0 {
		return false
	}
	procPostMessageW.Call(hwnd, uintptr(wmClose), 0, 0)
	_, ok := ph.result(gracefulCloseTimeout)
	return ok
}

type browseInfo struct {
	owner       uintptr
	root        uintptr
	displayName *uint16
	title       *uint16
	flags       uint32
	callback    uintptr
	lParam      uintptr
	image       int32
}

func browseCallback(hwnd, msg, lp, data uintptr) uintptr {
	if msg == bffmInitialized {
		procSendMessageW.Call(hwnd, uintptr(bffmSetSelectionW), 1, data)
	}
	return 0
}

// pickFolder opens the real Windows folder picker (native dialog,
// follows Windows, not the Ember theme — spec §5.5) at initialDir.
// It returns "" when the user cancels.
func pickFolder(owner uintptr, initialDir string) (string, error) {
	title, _ := windows.UTF16PtrFromString("Select the folder to install Ralysnd Ember in")
	display := make([]uint16, windows.MAX_PATH)
	init, _ := windows.UTF16PtrFromString(initialDir)
	bi := &browseInfo{
		owner:       owner,
		displayName: &display[0],
		title:       title,
		flags:       bifReturnOnlyFSDirs | bifNewDialogStyle,
		callback:    windows.NewCallback(browseCallback),
		lParam:      uintptr(unsafe.Pointer(init)),
	}
	pidl, _, _ := procSHBrowseForFolderW.Call(uintptr(unsafe.Pointer(bi)))
	if pidl == 0 {
		return "", nil
	}
	defer procCoTaskMemFree.Call(pidl)
	buf := make([]uint16, windows.MAX_PATH)
	r, _, _ := procSHGetPathFromIDListW.Call(pidl, uintptr(unsafe.Pointer(&buf[0])))
	if r == 0 {
		return "", fmt.Errorf("the folder picker returned a folder Windows cannot name")
	}
	return windows.UTF16ToString(buf), nil
}

func exeDir() string {
	exe, err := os.Executable()
	if err != nil {
		return "."
	}
	return filepath.Dir(exe)
}

// freeDiskBytes returns the bytes available to the caller on the
// volume holding dir (GetDiskFreeSpaceExW, lpFreeBytesAvailable).
// BUILD 2060 (GLM second opinion): the embedded setup payload is
// ~180 MB — the wizard checks room BEFORE extracting it, so a
// full disk fails with an explicit error instead of a half-written
// setup file. A query failure is an error, never a silent zero:
// the caller then lets the write fail loudly instead.
func freeDiskBytes(dir string) (uint64, error) {
	path, err := windows.UTF16PtrFromString(dir)
	if err != nil {
		return 0, err
	}
	var free uint64
	r, _, _ := procGetDiskFreeSpaceExW.Call(
		uintptr(unsafe.Pointer(path)), uintptr(unsafe.Pointer(&free)), 0, 0)
	if r == 0 {
		return 0, fmt.Errorf("could not read free disk space for %s", dir)
	}
	return free, nil
}
