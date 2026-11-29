//go:build windows

package main

// secureOvpnPwFile pins the OpenVPN management password
// file's DACL (M-2/H-2): the file lives in the shared temp
// directory, where CreateTemp's 0600 sets no Windows ACL —
// without this, any local process could read the live
// session's management password and drive the session the
// password exists to protect. Same protected DACL as the
// WARP identity store (SYSTEM + Administrators).
func secureOvpnPwFile(path string) error {
	return applyProtectedDACL(path)
}
