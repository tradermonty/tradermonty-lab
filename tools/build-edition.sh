#!/bin/sh
# Copy the page into a folder for one language edition of the artifact.
# Usage: tools/build-edition.sh en /path/to/out   (en or ja; the toggle stays in both)
set -eu
lang="$1"; out="$2"
case "$lang" in ja|en) ;; *) echo "language must be ja or en" >&2; exit 1 ;; esac
root=$(cd "$(dirname "$0")/.." && pwd)
mkdir -p "$out"
(cd "$root" && git ls-files | grep -v -e '^tests/' -e '^tools/' -e '^\.gitignore$' -e '^README.md$' | while read -r f; do mkdir -p "$out/$(dirname "$f")"; cp "$f" "$out/$f"; done)
sed -i.bak "s|^<html lang=\"ja\" data-default-lang=\"ja\">|<html lang=\"$lang\" data-default-lang=\"$lang\">|" "$out/index.html" && rm -f "$out/index.html.bak"
grep -q "data-default-lang=\"$lang\"" "$out/index.html" || { echo "index.html not patched" >&2; exit 1; }
echo "$out"
