#!/usr/bin/env bash
set -euo pipefail

# Repeatable Bubblewrap TWA build script (produces signed .apk and .aab in ../android/dist).
# Prerequisites: JDK 17+, Android SDK (with build-tools), Node 20+, and @bubblewrap/cli.
# Required env vars when using an existing keystore:
#   BUBBLEWRAP_KEYSTORE_PASSWORD
#   BUBBLEWRAP_KEY_PASSWORD

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TWA_DIR="$ROOT_DIR/android-twa"
OUT_DIR="$ROOT_DIR/android/dist"
mkdir -p "$OUT_DIR"

VERSION_NAME="$(node -e "console.log(require('$TWA_DIR/twa-manifest.json').appVersionName)")"
echo "Building YorLedger TWA v${VERSION_NAME}..."

cd "$TWA_DIR"

# Generate/update the Android Gradle project from twa-manifest.json
if [ ! -f "$TWA_DIR/build.gradle" ]; then
  npx --yes @bubblewrap/cli update --skipPwaValidation
fi

# Build signed APK and AAB
npx --yes @bubblewrap/cli build --skipPwaValidation

# Verify APK signature if apksigner is available
APKSIGNER="$(find "${ANDROID_HOME:-${ANDROID_SDK_ROOT:-/usr/local/lib/android/sdk}}/build-tools" -name apksigner 2>/dev/null | sort -V | tail -n 1 || true)"
if [ -n "$APKSIGNER" ] && [ -f "$TWA_DIR/app-release-signed.apk" ]; then
  "$APKSIGNER" verify --verbose --print-certs "$TWA_DIR/app-release-signed.apk"
fi

cp -f "$TWA_DIR/app-release-signed.apk" "$OUT_DIR/YorLedger-${VERSION_NAME}-release.apk"
cp -f "$TWA_DIR/app-release-bundle.aab" "$OUT_DIR/YorLedger-${VERSION_NAME}-release.aab"

echo "Done:"
ls -lh "$OUT_DIR/YorLedger-${VERSION_NAME}-release.apk" "$OUT_DIR/YorLedger-${VERSION_NAME}-release.aab"
