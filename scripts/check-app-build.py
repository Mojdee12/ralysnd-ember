#!/usr/bin/env python3
"""Build-number guard: pubspec is the single source of truth.

Build 2186 (H-1, build2185-strict-analysis.md): CI dispatched
app_build=2184 for build 2185 because android.yml defaulted the
workflow input and nothing validated it against pubspec. The
delta was named v2182-to-v2184 (picker-inert under a v2185 tag)
and the installed app displayed "build 2184" while its
versionCode was genuinely 2185.

The workflow no longer takes app_version/app_build inputs at
all: it runs this script right after checkout, which parses
`version: X.Y.Z+N` from app/pubspec.yaml and emits app_version
and app_build as step outputs. APP_VERSION/APP_BUILD
dart-defines and the delta filename all consume those outputs,
so a mistyped dispatch cannot mislabel a release again.

Modes:
  (default)            derive from --pubspec, print, and append
                       app_version=/app_build= to --github-output
                       when given.
  --expect-build N     additionally fail (exit 1) when N does
                       not match pubspec — the negative-control
                       / belt-and-braces check.
  --apk PATH           additionally verify the packaged APK's
                       libapp.so carries the displayed-build
                       string "App X.Y.Z (build N)" (the full
                       appLine, so copy mentioning "(build N)"
                       alone cannot false-positive);
                       fail (exit 1) when absent.
"""

import argparse
import re
import sys
import zipfile

VERSION_RE = re.compile(r"^version:\s*(\d+\.\d+\.\d+)\+(\d+)\s*$", re.M)


def parse_pubspec(path):
    text = open(path, encoding="utf-8").read()
    m = VERSION_RE.search(text)
    if not m:
        print(f"error: no 'version: X.Y.Z+N' line in {path}", file=sys.stderr)
        return None
    return m.group(1), int(m.group(2))


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--pubspec", default="app/pubspec.yaml")
    ap.add_argument("--expect-build", type=int, default=None)
    ap.add_argument("--github-output", default=None)
    ap.add_argument("--apk", default=None)
    args = ap.parse_args()

    parsed = parse_pubspec(args.pubspec)
    if parsed is None:
        return 1
    version, build = parsed

    if args.expect_build is not None and args.expect_build != build:
        print(
            f"error: expected build {args.expect_build} does not match pubspec "
            f"versionCode {build} ({args.pubspec}) — refusing "
            f"to build a mislabelled release",
            file=sys.stderr,
        )
        return 1

    if args.apk:
        needle = f"App {version} (build {build})".encode()
        try:
            with zipfile.ZipFile(args.apk) as z:
                libapp = z.read("lib/arm64-v8a/libapp.so")
        except (OSError, KeyError) as e:
            print(f"error: cannot read libapp.so from {args.apk}: {e}",
                  file=sys.stderr)
            return 1
        if needle not in libapp:
            print(
                f"error: {args.apk} does not display build {build} "
                f"({needle.decode()!r} absent from libapp.so) — the "
                f"APP_BUILD dart-define did not come from pubspec",
                file=sys.stderr,
            )
            return 1
        print(f"displayed build verified: {args.apk} shows "
              f"App {version} (build {build})")

    print(f"derived from {args.pubspec}: app_version={version} "
          f"app_build={build}")
    if args.github_output:
        with open(args.github_output, "a", encoding="utf-8") as fh:
            fh.write(f"app_version={version}\n")
            fh.write(f"app_build={build}\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
