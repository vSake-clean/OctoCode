#!/usr/bin/env bash
# Buduje OctoCode na Androida bez Gradle: javac, d8, aapt2 i apksigner z Android SDK. Działa bez sieci.
# Wynik: android/build/octocode-telefon.apk. Instalacja: adb install -r android/build/octocode-telefon.apk
# Podpis: ANDROID_KEYSTORE (domyślnie ~/.android/debug.keystore, tworzony, gdy go nie ma), ANDROID_KEY_ALIAS, ANDROID_KEY_PASS.
set -euo pipefail
cd "$(dirname "$0")"
SDK=${ANDROID_HOME:-${ANDROID_SDK_ROOT:-$HOME/Android/Sdk}}
[[ -d $SDK/build-tools ]] || { echo "Brak Android SDK w $SDK. Ustaw ANDROID_HOME." >&2; exit 1; }
TOOLS=$(ls -d "$SDK"/build-tools/*/ | sort -V | tail -1)
PLATFORM=$(ls -d "$SDK"/platforms/android-*/ | sort -V | tail -1)
JAR=$PLATFORM/android.jar
# javac z JDK 17 albo 21 kompiluje pod android.jar; nowsze nie przyjmują już -bootclasspath z -source 8
JAVAC=javac
for jdk in "${JAVA_HOME:-}" /usr/lib/jvm/java-21-openjdk-amd64 /usr/lib/jvm/java-17-openjdk-amd64; do
  if [[ -n $jdk && -x $jdk/bin/javac ]]; then JAVAC=$jdk/bin/javac; break; fi
done
VERSION=$(node -p "require('../package.json').version" 2>/dev/null || echo 4.0.0)
CODE=$(echo "$VERSION" | awk -F. '{ printf "%d", $1 * 10000 + $2 * 100 + $3 }')
KEYSTORE=${ANDROID_KEYSTORE:-$HOME/.android/debug.keystore}
ALIAS=${ANDROID_KEY_ALIAS:-androiddebugkey}
PASS=${ANDROID_KEY_PASS:-android}

rm -rf build && mkdir -p build/classes build/assets build/dex
cp ../desktop/phone/pair.html ../desktop/phone/pair.js ../desktop/phone/pair.css ../desktop/phone/octo.svg build/assets/
"$TOOLS"/aapt2 compile --dir res -o build/res.zip
"$TOOLS"/aapt2 link -o build/base.apk -I "$JAR" --manifest AndroidManifest.xml -A build/assets build/res.zip \
  --min-sdk-version 26 --target-sdk-version 35 --version-code "$CODE" --version-name "$VERSION" --auto-add-overlay
"$JAVAC" -nowarn -Xlint:-options -source 8 -target 8 -encoding UTF-8 -bootclasspath "$JAR:$TOOLS/core-lambda-stubs.jar" -d build/classes $(find src -name '*.java')
"$TOOLS"/d8 --release --min-api 26 --lib "$JAR" --output build/dex $(find build/classes -name '*.class')
cp build/base.apk build/unsigned.apk
(cd build/dex && zip -qj ../unsigned.apk classes.dex)
"$TOOLS"/zipalign -f -p 4 build/unsigned.apk build/aligned.apk
if [[ ! -f $KEYSTORE ]]; then
  mkdir -p "$(dirname "$KEYSTORE")"
  keytool -genkeypair -keystore "$KEYSTORE" -storepass "$PASS" -keypass "$PASS" -alias "$ALIAS" -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=Android Debug,O=Android,C=US" >/dev/null
fi
"$TOOLS"/apksigner sign --ks "$KEYSTORE" --ks-key-alias "$ALIAS" --ks-pass pass:"$PASS" --key-pass pass:"$PASS" --out build/octocode-telefon.apk build/aligned.apk
"$TOOLS"/apksigner verify build/octocode-telefon.apk
rm -f build/base.apk build/unsigned.apk build/aligned.apk build/octocode-telefon.apk.idsig
echo "Gotowe: $(pwd)/build/octocode-telefon.apk ($(du -h build/octocode-telefon.apk | cut -f1))"
