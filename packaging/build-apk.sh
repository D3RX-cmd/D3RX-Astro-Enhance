#!/usr/bin/env bash
set -euo pipefail

# Builds and cryptographically signs a release .apk from the Vite web bundle.
# Requirements: Node.js 20+, Java JDK 21, and Android SDK ($ANDROID_HOME / $ANDROID_SDK_ROOT).

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

SDK_ROOT="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
if [ -z "$SDK_ROOT" ] || [ ! -d "$SDK_ROOT" ]; then
  echo "Error: ANDROID_HOME or ANDROID_SDK_ROOT is not set. Install Android SDK Command-line Tools first." >&2
  exit 1
fi

for cmd in node npm java keytool; do
  if ! command -v "$cmd" >/dev/null 2>&1; then
    echo "Error: '$cmd' is required but not installed in PATH." >&2
    exit 1
  fi
done

echo "1. Building production web bundle..."
npm run build

echo "2. Initializing Capacitor Android project..."
cp packaging/capacitor.config.json capacitor.config.json
npm install --no-save --legacy-peer-deps @capacitor/core @capacitor/cli @capacitor/android

if [ ! -d "android" ]; then
  npx cap add android
fi

# Detect highest installed integer Android platform directory (e.g. android-36)
LATEST_API=$(ls -1 "$SDK_ROOT/platforms" 2>/dev/null | sed -n 's/^android-\([0-9][0-9]*\)$/\1/p' | sort -n | tail -n 1)
if [ -n "$LATEST_API" ] && [ -f "android/variables.gradle" ]; then
  echo "Using installed Android SDK platform API $LATEST_API"
  sed -i.bak "s/compileSdkVersion.*/compileSdkVersion = $LATEST_API/g" android/variables.gradle || true
  sed -i.bak "s/targetSdkVersion.*/targetSdkVersion = $LATEST_API/g" android/variables.gradle || true
  rm -f android/variables.gradle.bak
fi

# Copy launcher icon into mipmap resources if available
for density in mdpi hdpi xhdpi xxhdpi xxxhdpi; do
  MIPMAP_DIR="android/app/src/main/res/mipmap-$density"
  if [ -d "$MIPMAP_DIR" ] && [ -f "public/pwa-512x512.png" ]; then
    cp public/pwa-512x512.png "$MIPMAP_DIR/ic_launcher.png"
    cp public/pwa-512x512.png "$MIPMAP_DIR/ic_launcher_round.png"
    cp public/pwa-maskable-512x512.png "$MIPMAP_DIR/ic_launcher_foreground.png" || true
  fi
done

npx cap sync android

echo "3. Compiling release APK..."
pushd android >/dev/null
./gradlew assembleRelease

ZIPALIGN="$(find "$SDK_ROOT/build-tools" -name zipalign | sort -V | tail -n 1)"
APKSIGNER="$(find "$SDK_ROOT/build-tools" -name apksigner | sort -V | tail -n 1)"
UNSIGNED_APK="app/build/outputs/apk/release/app-release-unsigned.apk"

if [ ! -f "$UNSIGNED_APK" ]; then
  echo "Error: Expected unsigned APK at android/$UNSIGNED_APK" >&2
  exit 1
fi

KEYSTORE_FILE="release.keystore"
if [ -n "${KEYSTORE_B64:-}" ] && [ -n "${KEYSTORE_PASSWORD:-}" ]; then
  echo "$KEYSTORE_B64" | base64 -d > "$KEYSTORE_FILE"
  ALIAS="${KEY_ALIAS:-d3rx}"
  PASS="$KEYSTORE_PASSWORD"
  KPASS="${KEY_PASSWORD:-$KEYSTORE_PASSWORD}"
else
  ALIAS="${KEY_ALIAS:-d3rx}"
  PASS="${KEYSTORE_PASSWORD:-d3rx-astro-keystore}"
  KPASS="${KEY_PASSWORD:-$PASS}"
  if [ ! -f "$KEYSTORE_FILE" ]; then
    keytool -genkeypair -v -keystore "$KEYSTORE_FILE" -alias "$ALIAS" \
      -keyalg RSA -keysize 2048 -validity 10000 \
      -storepass "$PASS" -keypass "$KPASS" \
      -dname "CN=D3RX Astro Enhance,O=D3RX,C=US"
  fi
fi

mkdir -p ../release-android
ALIGNED_APK="../release-android/D3RX-Astro-Enhance-aligned.apk"
SIGNED_APK="../release-android/D3RX-Astro-Enhance-signed.apk"

"$ZIPALIGN" -f -p 4 "$UNSIGNED_APK" "$ALIGNED_APK"
"$APKSIGNER" sign --ks "$KEYSTORE_FILE" --ks-key-alias "$ALIAS" \
  --ks-pass "pass:$PASS" --key-pass "pass:$KPASS" \
  --out "$SIGNED_APK" "$ALIGNED_APK"
"$APKSIGNER" verify --verbose "$SIGNED_APK"
rm -f "$ALIGNED_APK"
popd >/dev/null

echo "Signed APK created: release-android/D3RX-Astro-Enhance-signed.apk"
