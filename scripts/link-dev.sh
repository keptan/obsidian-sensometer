#!/usr/bin/env bash
# Install only the built plugin files. Keep the existing install outside plugins.
set -euo pipefail
cd "$(dirname "$0")/.."
vault=${1:?Pass the vault directory}
plugins="$vault/.obsidian/plugins"
dest="$plugins/sensometer"
build="$PWD/dist/sensometer"
for file in main.js styles.css manifest.json; do
  test -s "$build/$file" || { echo "Run npm run build first." >&2; exit 1; }
done
test -d "$plugins"
if [[ -L $dest && $(readlink "$dest") == "$build" ]]; then
  echo "Already linked to $build"
  exit 0
fi
if [[ -L $dest || ! -f $dest/manifest.json ]] || ! grep -Eq '"id"[[:space:]]*:[[:space:]]*"sensometer"' "$dest/manifest.json"; then
  echo "Expected an installed Sensometer directory at $dest." >&2
  exit 1
fi
backup="$vault/.obsidian/sensometer-backup-$(date +%Y%m%d-%H%M%S)"
test ! -e "$backup"
stage="$plugins/.sensometer-link-$$"
ln -sT "$build" "$stage"
trap 'rm -f -- "$stage"' EXIT
if [[ -f $dest/data.json && ! -e $build/data.json ]]; then
  cp "$dest/data.json" "$build/data.json"
fi
mv -T "$dest" "$backup"
if ! mv -T "$stage" "$dest"; then
  mv -T "$backup" "$dest"
  exit 1
fi
printf 'Linked %s to %s\nPrevious install saved in %s\n' "$dest" "$build" "$backup"
