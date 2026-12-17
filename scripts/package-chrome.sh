#!/bin/bash
# Packages extension/ as a zip for the Chrome Web Store, in dist/.
set -euo pipefail
cd "$(dirname "$0")/.."

VERSION="$(plutil -extract version raw -o - extension/manifest.json 2>/dev/null ||
  python3 -c 'import json; print(json.load(open("extension/manifest.json"))["version"])')"
mkdir -p dist
archive="dist/gitlab-approved-by-you-chrome-$VERSION.zip"
rm -f "$archive"
(cd extension && zip -qr -X "../$archive" . -x '.*')
echo "Created $archive"
