package main

import (
	"io/fs"
	"path/filepath"
	"strings"
	"time"
)

// InspectDir counts the files under root (recursively, files only) and
// returns the newest file's full path and modification time. It is the
// wizard's progress source: the arc percent is files-present /
// manifest-total, and the status line is the newest file — both real,
// read from the destination while Inno extracts. Symlinks are not
// followed. An unreadable root is an error, never a silent zero:
// a zero count would fake 0% forever.
//
// The count covers exactly the manifest's population: the top-level
// user-data and portable dirs are skipped (the [Files] wildcard
// excludes them and the build manifest does not count them), as are
// Inno's own uninstaller files (unins000.exe / unins000.dat, written
// by Inno into {app} but never in the staged tree). Without this the
// ratio would be apples-to-oranges — a migrated user-data folder or
// the uninstaller would inflate the count and the arc would hit 100%
// before the files were actually in.
func InspectDir(root string) (count int, newestPath string, newestMod time.Time, err error) {
	err = filepath.WalkDir(root, func(path string, d fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if d.IsDir() {
			if rel, relErr := filepath.Rel(root, path); relErr == nil &&
				(rel == "user-data" || rel == "portable") {
				return filepath.SkipDir
			}
			return nil
		}
		if lower := strings.ToLower(d.Name()); lower == "unins000.exe" || lower == "unins000.dat" {
			return nil
		}
		count++
		if info, infoErr := d.Info(); infoErr == nil {
			if info.ModTime().After(newestMod) {
				newestMod = info.ModTime()
				newestPath = path
			}
		}
		return nil
	})
	if err != nil {
		return 0, "", time.Time{}, err
	}
	return count, newestPath, newestMod, nil
}

// ProgressDisplay decides what the Installing page shows for one
// poll. When the destination already held files at install start
// (baseline > 0: an in-place upgrade over the same folder, or a
// retry after a failed/cancelled install left a partial tree) the
// file count starts near the manifest total, so a percent would read
// ~100% from the first poll while Inno is still replacing files —
// that path shows an indeterminate "Replacing files…" state with
// no percent instead. baseline == 0 (fresh install, or a
// per-user→per-machine migration into a fresh folder) shows the
// real percent. Returns (percent, indeterminate); percent is -1
// when indeterminate. The Part B rationale for declining this
// ("the old tree is removed before copy") does not hold for this
// path: the .iss only DelTrees the old per-user tree (a different
// folder), staging trees, and uninstall data — nothing empties
// {app}, and [InstallDelete] removes one legacy file only.
func ProgressDisplay(baseline, count, total int) (int, bool) {
	if baseline > 0 {
		return -1, true
	}
	return ProgressPercent(count, total), false
}

// ProgressPercent maps a real file count onto 0..100 against the
// build-time manifest total. total <= 0 means the manifest was never
// stamped; -1 signals that (the caller refuses to install, it never
// shows a fake percent). The result is clamped; a count past the
// total (Inno wrote a file the manifest did not list) reads 100.
func ProgressPercent(count, total int) int {
	if total <= 0 {
		return -1
	}
	if count <= 0 {
		return 0
	}
	pct := count * 100 / total
	if pct > 100 {
		return 100
	}
	return pct
}
