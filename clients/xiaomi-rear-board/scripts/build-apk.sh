#!/usr/bin/env bash
set -euo pipefail
out=
if (($#)); then
  [[ $# == 2 && $1 == --out ]] || exit 2
  out=$(realpath -m "$2")
fi
cd "$(dirname "$0")/../android"
sdk=${ANDROID_HOME:-${ANDROID_SDK_ROOT:-$HOME/Android/Sdk}}
bt=$sdk/build-tools/36.0.0
lib=$sdk/platforms/android-36/android.jar
mkdir -p build
work=$(mktemp -d "$PWD/build/apk.XXXXXXXX")
trap 'rm -rf "$work"' EXIT
mkdir "$work"/{classes,dex,test}
javac --release 11 -encoding UTF-8 -d "$work/test" src/com/rcodex/rearboard/BoardSnapshot.java test/BoardTest.java
java -ea -cp "$work/test" com.rcodex.rearboard.BoardTest
"$bt/aapt2" compile --dir res -o "$work/res.zip"
"$bt/aapt2" link -o "$work/raw.apk" -I "$lib" --manifest AndroidManifest.xml "$work/res.zip"
javac --release 11 -encoding UTF-8 -cp "$lib" -d "$work/classes" src/com/rcodex/rearboard/*.java
"$bt/d8" --lib "$lib" --min-api 30 --output "$work/dex" "$work"/classes/com/rcodex/rearboard/*.class
jar uf "$work/raw.apk" -C "$work/dex" classes.dex
"$bt/zipalign" -f 4 "$work/raw.apk" "$work/aligned.apk"
key=${ANDROID_USER_HOME:-$HOME/.android}/debug.keystore
if [[ ! -f "$key" ]]; then
  key=debug.keystore
  if [[ ! -f "$key" ]]; then
    keytool -genkeypair -keystore "$key" -storepass android -keypass android -alias androiddebugkey -keyalg RSA -keysize 2048 -validity 10000 -dname 'CN=Android Debug,O=Android,C=US'
  fi
fi
apk=build/rcodex-rearboard-v2.0.apk
"$bt/apksigner" sign --ks "$key" --ks-key-alias androiddebugkey --ks-pass pass:android --key-pass pass:android --out "$work/final.apk" "$work/aligned.apk"
"$bt/apksigner" verify --verbose "$work/final.apk"
unzip -Z1 "$work/final.apk" > "$work/files"
unzip -p "$work/final.apk" 'classes*.dex' > "$work/code"
if grep -Ei 'assets/|\.html$' "$work/files" || grep -aEq 'WebView|JavascriptInterface' "$work/code" || grep -RE 'WebView|JavascriptInterface' src; then exit 1; fi
cp "$work/final.apk" "$apk"
sha256sum "$apk"
if [[ -n "$out" ]]; then cp "$apk" "$out"; fi
