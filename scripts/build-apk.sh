#!/usr/bin/env bash
set -euo pipefail

PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ANDROID_DIR="${PROJECT_DIR}/android"
DIST_DIR="${PROJECT_DIR}/dist"
BUILD_DIR="${PROJECT_DIR}/.android-build"

if [[ -z "${ANDROID_SDK_ROOT:-}" ]]; then
  if [[ -n "${ANDROID_HOME:-}" && -d "${ANDROID_HOME}" ]]; then
    ANDROID_SDK_ROOT="${ANDROID_HOME}"
  elif [[ -d "/opt/android-sdk" ]]; then
    ANDROID_SDK_ROOT="/opt/android-sdk"
  elif [[ -d "/usr/local/lib/android/sdk" ]]; then
    ANDROID_SDK_ROOT="/usr/local/lib/android/sdk"
  else
    echo "Error: ANDROID_SDK_ROOT not found" >&2
    exit 1
  fi
fi
BUILD_TOOLS_DIR="$(ls -d "${ANDROID_SDK_ROOT}/build-tools/"* | sort -V | tail -n 1)"
PLATFORM_DIR="$(ls -d "${ANDROID_SDK_ROOT}/platforms/android-"* | sort -V | tail -n 1)"

AAPT2="${BUILD_TOOLS_DIR}/aapt2"
D8="${BUILD_TOOLS_DIR}/d8"
ZIPALIGN="${BUILD_TOOLS_DIR}/zipalign"
APKSIGNER="${BUILD_TOOLS_DIR}/apksigner"
ANDROID_JAR="${PLATFORM_DIR}/android.jar"

echo "==> 1/7 Building standalone offline HTML bundle..."
node "${PROJECT_DIR}/scripts/build-html.mjs"

echo "==> 2/7 Ensuring launcher PNG icons exist..."
python3 "${PROJECT_DIR}/scripts/generate-android-icons.py"

rm -rf "${BUILD_DIR}"
mkdir -p \
  "${BUILD_DIR}/compiled_res" \
  "${BUILD_DIR}/gen" \
  "${BUILD_DIR}/classes" \
  "${BUILD_DIR}/dex" \
  "${BUILD_DIR}/assets/www" \
  "${DIST_DIR}"

cp "${DIST_DIR}/quad-tap.html" "${BUILD_DIR}/assets/www/index.html"

echo "==> 3/7 Compiling & linking Android resources with aapt2..."
"${AAPT2}" compile --dir "${ANDROID_DIR}/res" -o "${BUILD_DIR}/compiled_res/res.zip"
"${AAPT2}" link \
  -I "${ANDROID_JAR}" \
  --manifest "${ANDROID_DIR}/AndroidManifest.xml" \
  -A "${BUILD_DIR}/assets" \
  --java "${BUILD_DIR}/gen" \
  --min-sdk-version 24 \
  --target-sdk-version 34 \
  -o "${BUILD_DIR}/unaligned.apk" \
  "${BUILD_DIR}/compiled_res/res.zip"

echo "==> 4/7 Compiling Java sources..."
mapfile -t JAVA_FILES < <(find "${ANDROID_DIR}/src" "${BUILD_DIR}/gen" -name "*.java")
javac \
  --release 11 \
  -encoding UTF-8 \
  -classpath "${ANDROID_JAR}" \
  -d "${BUILD_DIR}/classes" \
  "${JAVA_FILES[@]}"

echo "==> 5/7 Converting JVM bytecode to Dalvik DEX with d8..."
mapfile -t CLASS_FILES < <(find "${BUILD_DIR}/classes" -name "*.class")
"${D8}" \
  --min-api 24 \
  --lib "${ANDROID_JAR}" \
  --output "${BUILD_DIR}/dex" \
  "${CLASS_FILES[@]}"

(cd "${BUILD_DIR}/dex" && zip -q "${BUILD_DIR}/unaligned.apk" classes.dex)

echo "==> 6/7 Aligning APK with zipalign..."
"${ZIPALIGN}" -f -p 4 "${BUILD_DIR}/unaligned.apk" "${BUILD_DIR}/aligned.apk"

KEYSTORE_PATH="${KEYSTORE_PATH:-${BUILD_DIR}/release-signing.jks}"
KEY_ALIAS="${KEY_ALIAS:-quadtap}"
KEYSTORE_PASS="${KEYSTORE_PASS:-quadtappass}"

if [[ ! -f "${KEYSTORE_PATH}" ]]; then
  keytool -genkeypair \
    -v \
    -keystore "${KEYSTORE_PATH}" \
    -alias "${KEY_ALIAS}" \
    -keyalg RSA \
    -keysize 2048 \
    -validity 10000 \
    -storepass "${KEYSTORE_PASS}" \
    -keypass "${KEYSTORE_PASS}" \
    -dname "CN=QuadTap, OU=PartyGames, O=QuadTap, L=Istanbul, ST=Istanbul, C=TR" >/dev/null 2>&1
fi

OUT_APK="${DIST_DIR}/quad-tap.apk"
echo "==> 7/7 Signing & verifying APK (v1 + v2 + v3 schemes)..."
"${APKSIGNER}" sign \
  --ks "${KEYSTORE_PATH}" \
  --ks-key-alias "${KEY_ALIAS}" \
  --ks-pass "pass:${KEYSTORE_PASS}" \
  --key-pass "pass:${KEYSTORE_PASS}" \
  --v1-signing-enabled true \
  --v2-signing-enabled true \
  --v3-signing-enabled true \
  --out "${OUT_APK}" \
  "${BUILD_DIR}/aligned.apk"

"${APKSIGNER}" verify --verbose "${OUT_APK}" | head -n 6
rm -rf "${BUILD_DIR}"
ls -lh "${OUT_APK}"
echo "✅ APK ready: ${OUT_APK}"
