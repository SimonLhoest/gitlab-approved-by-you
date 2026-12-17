#!/bin/bash
# Builds the Safari app from safari/ and installs it in ~/Applications.
#
# Optional settings go in scripts/safari.local.env, which git ignores:
#   DEVELOPMENT_TEAM=ABCDE12345                     # your Apple developer team ID
#   APP_BUNDLE_ID=com.yourname.gitlab-approved-by-you
# Without a team, the app is signed to run locally only, and Safari loads it once you turn on
# Develop > Developer Settings > Allow unsigned extensions.
set -euo pipefail
cd "$(dirname "$0")/.."

if [[ -f scripts/safari.local.env ]]; then
  source scripts/safari.local.env
fi
APP_NAME="GitLab Approved by You"
APP_BUNDLE_ID="${APP_BUNDLE_ID:-com.example.gitlab-approved-by-you}"
VERSION="$(plutil -extract version raw -o - extension/manifest.json)"
INSTALLED="$HOME/Applications/$APP_NAME.app"
LSREGISTER=/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister

if [[ -n "${DEVELOPMENT_TEAM:-}" ]]; then
  signing=(DEVELOPMENT_TEAM="$DEVELOPMENT_TEAM" CODE_SIGN_STYLE=Automatic -allowProvisioningUpdates)
else
  signing=(DEVELOPMENT_TEAM= CODE_SIGN_STYLE=Manual CODE_SIGN_IDENTITY=-)
fi

build_dir="$(mktemp -d)"
trap 'rm -rf "$build_dir"' EXIT
xcodebuild -quiet \
  -project "safari/$APP_NAME.xcodeproj" \
  -scheme "$APP_NAME" \
  -configuration Release \
  -destination "generic/platform=macOS" \
  -derivedDataPath "$build_dir" \
  APP_BUNDLE_ID="$APP_BUNDLE_ID" \
  EXTENSION_VERSION="$VERSION" \
  "${signing[@]}" \
  build
built="$build_dir/Build/Products/Release/$APP_NAME.app"

# Forget the build copy, or Safari can end up running two copies of the extension.
pluginkit -r "$built/Contents/PlugIns/$APP_NAME Extension.appex" 2>/dev/null || true
"$LSREGISTER" -u "$built" 2>/dev/null || true

mkdir -p "$HOME/Applications"
rm -rf "$INSTALLED"
ditto "$built" "$INSTALLED"
"$LSREGISTER" -f "$INSTALLED"
pluginkit -a "$INSTALLED/Contents/PlugIns/$APP_NAME Extension.appex"

echo "Installed $APP_NAME $VERSION in $INSTALLED"
echo "First install: open the app once, then turn the extension on in Safari Settings > Extensions."
