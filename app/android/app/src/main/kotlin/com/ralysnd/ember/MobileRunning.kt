package com.ralysnd.ember

/**
 * Build 2182 (defense-in-depth, never the fix alone): the
 * `isRunning` channel handler's probe of the Mozilla Go
 * core, isolated so a unit test can drive it without an
 * Activity or the native library.
 *
 * The real failure (2182 cause) was a static-initializer
 * UnsatisfiedLinkError inside mobile.Mobile: the FIRST
 * touch of the class throws, and the old handler let
 * that Error escape the channel call — the app died
 * before the first frame. The actual fix is the
 * plugin-dex move (libbox out of the main dex); this
 * probe only makes sure that IF any core init ever fails
 * again, the Dart side gets a channel error instead of
 * a silent death. Throwable, not Exception (2070
 * pattern): ExceptionInInitializerError is an Error.
 */
object MobileRunning {
    fun probe(running: () -> Boolean): Result<Boolean> {
        return try {
            Result.success(running())
        } catch (e: Throwable) {
            Result.failure(e)
        }
    }
}
