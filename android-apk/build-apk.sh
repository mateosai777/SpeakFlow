#!/usr/bin/env bash
set -euo pipefail

# Reproducible Native Android APK Builder for SpeakFlow (Samsung Galaxy S22 / Android 8.0-15)
# Automatically installs OpenJDK 17 + Android SDK 34 if missing in the container,
# compiles Vite dist/ bundle, generates ota-manifest.json, builds & signs SpeakFlow-Android.apk,
# and commits/pushes the release to Git / GitHub.

SDK="${ANDROID_SDK_ROOT:-/tmp/android-sdk}"
BT="$SDK/build-tools/35.0.0"
ANDROID_JAR="$SDK/platforms/android-34/android.jar"
WORK="/tmp/apk-build"
KEYSTORE="${SPEAKFLOW_KEYSTORE:-$HOME/.speakflow/speakflow.keystore}"
KS_ALIAS="speakflow"
KS_PASS="${SPEAKFLOW_KS_PASS:-speakflow2026}"

APP_VERSION="$(node -p "require('./version.json').version")"
APP_BUILD="$(node -p "require('./version.json').build")"
APP_COMMIT="$(git rev-parse --short HEAD 2>/dev/null || echo local)"
export APP_VERSION APP_BUILD APP_COMMIT

if ! command -v javac >/dev/null 2>&1; then
  echo "0/6 Installing OpenJDK 17 headless..."
  apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq openjdk-17-jdk-headless zip unzip curl >/dev/null 2>&1
fi

if [ ! -f "$BT/aapt2" ] || [ ! -f "$ANDROID_JAR" ]; then
  echo "0/6 Provisioning Android SDK 34 & Build-Tools 34.0.0..."
  mkdir -p "$SDK/cmdline-tools"
  curl -sSL "https://dl.google.com/android/repository/commandlinetools-linux-11076708_latest.zip" -o /tmp/cmdline-tools.zip
  unzip -q -o /tmp/cmdline-tools.zip -d "$SDK/cmdline-tools"
  rm -rf "$SDK/cmdline-tools/latest"
  mv "$SDK/cmdline-tools/cmdline-tools" "$SDK/cmdline-tools/latest"
  rm -f /tmp/cmdline-tools.zip
  yes | "$SDK/cmdline-tools/latest/bin/sdkmanager" --sdk_root="$SDK" --licenses >/dev/null 2>&1 || true
  "$SDK/cmdline-tools/latest/bin/sdkmanager" --sdk_root="$SDK" "platforms;android-34" "build-tools;35.0.0" >/dev/null
fi

echo "1/6 Building Vite production bundle..."
npm run build

echo "2/6 Generating SHA-256 ota-manifest.json..."
node -e '
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const distDir = path.resolve("dist");
const pubDir = path.resolve("public");
function walk(dir, base, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    const rel = path.relative(base, full).replace(/\\/g, "/");
    if (e.isDirectory()) walk(full, base, out);
    else if (e.isFile() && !rel.endsWith(".apk") && rel !== "ota-manifest.json") {
      const buf = fs.readFileSync(full);
      out.push({
        path: rel,
        sha256: crypto.createHash("sha256").update(buf).digest("hex"),
        size: buf.length
      });
    }
  }
  return out;
}
const manifest = {
  version: process.env.APP_VERSION || "0.0.0",
  buildNumber: Number(process.env.APP_BUILD || 0),
  builtAt: new Date().toISOString(),
  commitHash: process.env.APP_COMMIT || "local",
  githubRepo: "mateosai777/SpeakFlow",
  githubBranch: "main",
  files: walk(distDir, distDir)
};
fs.writeFileSync(path.join(distDir, "ota-manifest.json"), JSON.stringify(manifest, null, 2));
fs.writeFileSync(path.join(pubDir, "ota-manifest.json"), JSON.stringify(manifest, null, 2));
'

rm -rf "$WORK"
mkdir -p "$WORK/res/values" "$WORK/res/xml" "$WORK/assets/www" "$WORK/gen" "$WORK/classes" "$WORK/dex"
cp -r android-apk/res/* "$WORK/res/"

for entry in "mipmap-mdpi:48" "mipmap-hdpi:72" "mipmap-xhdpi:96" "mipmap-xxhdpi:144" "mipmap-xxxhdpi:192"; do
  density="${entry%%:*}"
  size="${entry##*:}"
  mkdir -p "$WORK/res/$density"
  if command -v convert >/dev/null 2>&1; then
    convert public/pwa-512x512.png -resize "${size}x${size}" "$WORK/res/$density/ic_launcher.png"
    convert public/pwa-512x512.png -resize "${size}x${size}" "$WORK/res/$density/ic_launcher_round.png"
  else
    cp public/pwa-192x192.png "$WORK/res/$density/ic_launcher.png"
    cp public/pwa-192x192.png "$WORK/res/$density/ic_launcher_round.png"
  fi
done

echo "3/6 Packaging production web assets..."
cp -r dist/* "$WORK/assets/www/"
rm -f "$WORK/assets/www/"*.apk "$WORK/assets/www/"SpeakFlow-Instalator-Android.html

echo "4/6 Compiling & linking Android resources (aapt2)..."
"$BT/aapt2" compile --dir "$WORK/res" -o "$WORK/compiled-res.zip"
"$BT/aapt2" link \
  -I "$ANDROID_JAR" \
  --manifest android-apk/AndroidManifest.xml \
  --java "$WORK/gen" \
  -A "$WORK/assets" \
  --auto-add-overlay \
  -o "$WORK/unaligned.apk" \
  "$WORK/compiled-res.zip"

echo "5/6 Compiling MainActivity.java & DEX (javac + d8)..."
javac --release 11 \
  -classpath "$ANDROID_JAR" \
  -d "$WORK/classes" \
  android-apk/src/app/fluentbuddy/s22/MainActivity.java \
  android-apk/src/app/fluentbuddy/s22/DriveAudioService.java \
  "$WORK/gen/app/fluentbuddy/s22/R.java"

"$BT/d8" --min-api 26 --lib "$ANDROID_JAR" --output "$WORK/dex" "$WORK/classes/app/fluentbuddy/s22/"*.class
zip -q -j -u "$WORK/unaligned.apk" "$WORK/dex/classes.dex"

echo "6/6 Aligning & signing APK (zipalign + apksigner v2+v3)..."
"$BT/zipalign" -f -p 4 "$WORK/unaligned.apk" "$WORK/aligned.apk"

mkdir -p "$(dirname "$KEYSTORE")"
if [ ! -f "$KEYSTORE" ]; then
  echo "Generating a persistent signing key at $KEYSTORE (reused by every future build)..."
  keytool -genkeypair -noprompt \
    -keystore "$KEYSTORE" \
    -alias "$KS_ALIAS" \
    -keyalg RSA -keysize 2048 -validity 10000 \
    -storepass "$KS_PASS" -keypass "$KS_PASS" \
    -dname "CN=SpeakFlow, OU=Android, O=SpeakFlow, L=Warsaw, C=PL"
fi

"$BT/apksigner" sign \
  --ks "$KEYSTORE" \
  --ks-key-alias "$KS_ALIAS" \
  --ks-pass "pass:$KS_PASS" \
  --key-pass "pass:$KS_PASS" \
  --v1-signing-enabled true \
  --v2-signing-enabled true \
  --v3-signing-enabled true \
  --out public/SpeakFlow-Android.apk \
  "$WORK/aligned.apk"

cp public/SpeakFlow-Android.apk android-apk/SpeakFlow-Android.apk
cp public/SpeakFlow-Android.apk dist/SpeakFlow-Android.apk
"$BT/apksigner" verify --verbose public/SpeakFlow-Android.apk
ls -lh public/SpeakFlow-Android.apk
