#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# Build the portable Sakso Windows XP SP3 32-bit package.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
XP_DIR="$ROOT/desktop-xp"
CACHE="$XP_DIR/cache"
OUT="$XP_DIR/out"
VERSION="$(python3 -c "import json; print(json.load(open('$ROOT/package.json'))['version'])")"
STAGE="$OUT/Sakso-${VERSION}-windows-xp-x86"
ZIP_NAME="Sakso-${VERSION}-windows-xp-x86.zip"
STORE_DIR="${SAKSO_XP_STORE:-/cursor/stores/bot/sakso-1.1.0}"

CXX="${CXX:-i686-w64-mingw32-g++}"
WINDRES="${WINDRES:-i686-w64-mingw32-windres}"

need() {
  command -v "$1" >/dev/null 2>&1 || {
    echo "Missing tool: $1" >&2
    exit 1
  }
}

need "$CXX"
need "$WINDRES"
need python3
need curl
need unzip
need zip
need sha256sum

if ! command -v 7z >/dev/null 2>&1 && ! command -v 7za >/dev/null 2>&1; then
  echo "Missing tool: 7z" >&2
  exit 1
fi
SEVENZ="$(command -v 7z || command -v 7za)"

mkdir -p "$CACHE" "$OUT"
rm -rf "$STAGE"
mkdir -p "$STAGE/bin"

echo "== Compiling SaksoXP.exe =="
"$WINDRES" -I "$XP_DIR" "$XP_DIR/sakso_xp.rc" -O coff -o "$OUT/sakso_xp_res.o"
"$CXX" \
  -D_WIN32_WINNT=0x0501 -DWINVER=0x0501 -DUNICODE -D_UNICODE \
  -m32 -O2 -Wall -municode \
  "$XP_DIR/sakso_xp.cpp" "$OUT/sakso_xp_res.o" \
  -o "$STAGE/SaksoXP.exe" \
  -Wl,--subsystem,windows:5.01 \
  -static -static-libgcc -static-libstdc++ \
  -lcomctl32 -lshell32 -lole32 -luuid -lgdi32 -luser32 -lcomdlg32 -lshlwapi

echo "== Resolving yt-dlp Windows XP zip =="
YTDLP_JSON="$CACHE/ytdlp-latest.json"
curl -fsSL "https://api.github.com/repos/nicolaasjan/yt-dlp/releases/latest" -o "$YTDLP_JSON"
YTDLP_URL="$(python3 - "$YTDLP_JSON" <<'PY'
import json, sys
data = json.load(open(sys.argv[1], encoding="utf-8"))
for asset in data.get("assets", []):
    if asset.get("name") == "yt-dlp_x86_winXP.zip":
        print(asset["browser_download_url"])
        break
else:
    raise SystemExit("yt-dlp_x86_winXP.zip not found in latest nicolaasjan/yt-dlp release")
PY
)"
YTDLP_TAG="$(python3 - "$YTDLP_JSON" <<'PY'
import json, sys
print(json.load(open(sys.argv[1], encoding="utf-8")).get("tag_name", "unknown"))
PY
)"
YTDLP_ZIP="$CACHE/yt-dlp_x86_winXP.zip"
if [[ ! -f "$YTDLP_ZIP" ]]; then
  curl -fL --retry 3 -o "$YTDLP_ZIP" "$YTDLP_URL"
fi
YTDLP_EXTRACT="$CACHE/ytdlp"
rm -rf "$YTDLP_EXTRACT"
mkdir -p "$YTDLP_EXTRACT"
unzip -q "$YTDLP_ZIP" -d "$YTDLP_EXTRACT"
if [[ ! -f "$YTDLP_EXTRACT/yt-dlp.exe" ]]; then
  echo "yt-dlp.exe missing from yt-dlp_x86_winXP.zip" >&2
  exit 1
fi
cp -a "$YTDLP_EXTRACT/." "$STAGE/bin/"
# The zip already ships yt-dlp.exe; keep that name in bin/.

echo "== Fetching QuickJS 32-bit =="
QJS_INDEX="$CACHE/quickjs-index.html"
curl -fsSL "https://bellard.org/quickjs/binary_releases/" -o "$QJS_INDEX"
QJS_ZIP_NAME="$(python3 - "$QJS_INDEX" <<'PY'
import re, sys
html = open(sys.argv[1], encoding="utf-8", errors="replace").read()
names = re.findall(r"quickjs-win-i686-\d{4}-\d{2}-\d{2}\.zip", html)
if not names:
    raise SystemExit("no quickjs-win-i686 zip found")
print(sorted(set(names))[-1])
PY
)"
QJS_ZIP="$CACHE/$QJS_ZIP_NAME"
if [[ ! -f "$QJS_ZIP" ]]; then
  curl -fL --retry 3 -o "$QJS_ZIP" "https://bellard.org/quickjs/binary_releases/$QJS_ZIP_NAME"
fi
QJS_EXTRACT="$CACHE/qjs"
rm -rf "$QJS_EXTRACT"
mkdir -p "$QJS_EXTRACT"
unzip -q "$QJS_ZIP" -d "$QJS_EXTRACT"
cp -f "$QJS_EXTRACT/qjs.exe" "$STAGE/bin/qjs.exe"
if [[ -f "$QJS_EXTRACT/libwinpthread-1.dll" ]]; then
  cp -f "$QJS_EXTRACT/libwinpthread-1.dll" "$STAGE/bin/libwinpthread-1.dll"
fi

echo "== Fetching Windows XP 32-bit ffmpeg =="
FFMPEG_ARCHIVE="$CACHE/ffmpeg-win32-XP-static-latest.7z"
FFMPEG_URL="https://files.videohelp.com/u/69760/ffmpeg-win32-XP-static-latest.7z"
if [[ ! -f "$FFMPEG_ARCHIVE" ]]; then
  if ! curl -fL --retry 3 -A "Mozilla/5.0" -o "$FFMPEG_ARCHIVE" "$FFMPEG_URL"; then
    echo "Primary ffmpeg XP build unavailable, falling back to tumagonx XPitory" >&2
    FFMPEG_ARCHIVE="$CACHE/ffmpeg-3.3.5-xp.7z"
    curl -fL --retry 3 -o "$FFMPEG_ARCHIVE" \
      "https://github.com/tumagonx/XPitory/raw/master/static_port/ffmpeg/ffmpeg-3.3.5-xp.7z"
  fi
fi
FFMPEG_EXTRACT="$CACHE/ffmpeg"
rm -rf "$FFMPEG_EXTRACT"
mkdir -p "$FFMPEG_EXTRACT"
"$SEVENZ" x -y "-o$FFMPEG_EXTRACT" "$FFMPEG_ARCHIVE" >/dev/null
FFMPEG_EXE="$(find "$FFMPEG_EXTRACT" -iname 'ffmpeg.exe' | head -n 1)"
if [[ -z "$FFMPEG_EXE" ]]; then
  echo "ffmpeg.exe not found in XP archive" >&2
  exit 1
fi
cp -f "$FFMPEG_EXE" "$STAGE/bin/ffmpeg.exe"

cp -f "$XP_DIR/LEGGIMI-XP.txt" "$STAGE/LEGGIMI-XP.txt"
cp -f "$ROOT/LICENSE" "$STAGE/LICENSE"
cp -f "$ROOT/COPYRIGHT" "$STAGE/COPYRIGHT"
cp -f "$ROOT/THIRD_PARTY_NOTICES.md" "$STAGE/THIRD_PARTY_NOTICES.md"

echo "== Patching PE versions above 5.01 =="
python3 "$XP_DIR/patch-xp-pe.py" "$STAGE"

echo "== Verifying Windows XP PE compatibility =="
VERIFY_ARGS=("$STAGE")
if command -v wine >/dev/null 2>&1; then
  VERIFY_ARGS+=(--wine)
fi
python3 "$XP_DIR/verify-xp-pe.py" "${VERIFY_ARGS[@]}"

echo "== Packaging =="
rm -f "$OUT/$ZIP_NAME" "$ROOT/$ZIP_NAME" "$OUT/SHA256SUMS-xp" "$ROOT/SHA256SUMS-xp"
(
  cd "$OUT"
  zip -qr "$ZIP_NAME" "Sakso-${VERSION}-windows-xp-x86"
  sha256sum "$ZIP_NAME" > SHA256SUMS-xp
)
cp -f "$OUT/$ZIP_NAME" "$ROOT/$ZIP_NAME"
cp -f "$OUT/SHA256SUMS-xp" "$ROOT/SHA256SUMS-xp"

mkdir -p "$STORE_DIR"
cp -f "$OUT/$ZIP_NAME" "$STORE_DIR/$ZIP_NAME"
cp -f "$OUT/SHA256SUMS-xp" "$STORE_DIR/SHA256SUMS-xp"

{
  echo "yt-dlp: $YTDLP_TAG (nicolaasjan/yt-dlp yt-dlp_x86_winXP.zip)"
  echo "qjs: $QJS_ZIP_NAME"
  if command -v wine >/dev/null 2>&1; then
    wine "$STAGE/bin/ffmpeg.exe" -hide_banner -version 2>/dev/null | head -n 1 || true
    wine "$STAGE/bin/qjs.exe" -e "console.log('QuickJS ' + (typeof scriptArgs !== 'undefined'))" 2>/dev/null | head -n 1 || true
    wine "$STAGE/bin/yt-dlp.exe" --version 2>/dev/null | tail -n 1 || true
  fi
} | tee "$OUT/VERSIONS-xp.txt"
cp -f "$OUT/VERSIONS-xp.txt" "$STORE_DIR/VERSIONS-xp.txt"

echo
echo "Built $ROOT/$ZIP_NAME"
ls -l "$ROOT/$ZIP_NAME"
cat "$ROOT/SHA256SUMS-xp"
echo "Copied package to $STORE_DIR"
