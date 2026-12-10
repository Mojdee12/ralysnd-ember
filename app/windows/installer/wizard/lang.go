package main

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
)

// LangCodeForPrimary maps a Win32 PRIMARYLANGID (low 10 bits of the
// LANGID from GetUserDefaultUILanguage) to the .iss language code.
// The .iss ships 13 languages (the specs say 14; the script is the
// authority — count [Languages] in firefox-vpn.iss). Unknown
// languages fall back to "en": the wizard UI itself is English-only
// per the approved samples; /LANG only sets the language of Inno's
// own strings (and the uninstaller it registers).
func LangCodeForPrimary(primary uint16) string {
	switch primary {
	case 0x09: // LANG_ENGLISH
		return "en"
	case 0x29: // LANG_PERSIAN
		return "fa"
	case 0x01: // LANG_ARABIC
		return "ar"
	case 0x19: // LANG_RUSSIAN
		return "ru"
	case 0x1F: // LANG_TURKISH
		return "tr"
	case 0x2C: // LANG_AZERI
		return "az"
	case 0x21: // LANG_INDONESIAN
		return "id"
	case 0x0A: // LANG_SPANISH
		return "es"
	case 0x0C: // LANG_FRENCH
		return "fr"
	case 0x0E: // LANG_HUNGARIAN
		return "hu"
	case 0x16: // LANG_PORTUGUESE
		return "pt"
	case 0x2A: // LANG_VIETNAMESE
		return "vi"
	case 0x45: // LANG_BENGALI
		return "bn"
	default:
		return "en"
	}
}

// ValidateDir rejects a folder the installer cannot use, before the
// wizard leaves the Folder page. Minimal on purpose: Inno itself is
// the authority on the rest and fails loudly with its own message.
func ValidateDir(dir string) error {
	if strings.TrimSpace(dir) == "" {
		return fmt.Errorf("choose a folder first")
	}
	if !filepath.IsAbs(dir) {
		return fmt.Errorf("the folder must be a full path, not %q", dir)
	}
	if st, err := os.Stat(dir); err == nil && !st.IsDir() {
		return fmt.Errorf("%q is a file, not a folder", dir)
	}
	return nil
}

// SetupArgs builds the Inno silent command line (wizard spec §3.1):
//   setup.exe /VERYSILENT /SUPPRESSMSGBOXES /LANG=<xx> /DIR=<folder>
//   [/TASKS=desktopicon] /LOG=<temp>\ember-setup.log
// The values carry NO quotes inside the argv element, deliberately:
// Go's exec.Command re-quotes an element containing spaces for
// CreateProcess (wrapping the WHOLE element in quotes), and that
// outer quoting is the only quoting any parser needs — Inno is a
// Delphi program, and Delphi's ParamStr-style parsing treats a
// backslash as a literal character, NOT an escape. Quoting inside
// the element (/DIR="...") would make Go emit
// "/DIR=\"C:\Program Files\...\"" and Inno would read the dir as
// \C:\Program Files\... (leading/trailing backslashes, quotes
// stripped at the wrong places). Without inner quotes Go emits
// "/DIR=C:\Program Files\Ralysnd Ember", which every quote-aware
// parser — Delphi-style and CommandLineToArgvW-style alike —
// yields as the single token /DIR=C:\Program Files\Ralysnd Ember,
// and Inno's /DIR= handler takes the value after '=' verbatim.
// /TASKS is passed ONLY when the shortcut is checked. When it is
// not, the switch is omitted entirely: the .iss task carries
// Flags: unchecked, so the default is really no shortcut — an
// empty /TASKS value would depend on Inno accepting an empty list,
// which this code does not rely on.
func SetupArgs(lang, dir string, shortcut bool, logPath string) []string {
	args := []string{"/VERYSILENT", "/SUPPRESSMSGBOXES", "/LANG=" + lang, "/DIR=" + dir}
	if shortcut {
		args = append(args, "/TASKS=desktopicon")
	}
	args = append(args, "/LOG="+logPath)
	return args
}
