#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
sdk="${ANDROID_HOME:?Android SDK required}"
jar="$sdk/platforms/android-35/android.jar"
bt="$sdk/build-tools/35.0.0"
out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT
mkdir "$out/classes"
javac --release 8 -encoding UTF-8 -d "$out/test" Parser.java Test.java
java -cp "$out/test" kr.ledger.notice.Test
javac --release 8 -encoding UTF-8 -classpath "$jar" -d "$out/classes" Main.java Listener.java Parser.java
"$bt/aapt2" link -I "$jar" --manifest AndroidManifest.xml -o "$out/app.apk"
"$bt/d8" --lib "$jar" --min-api 28 --output "$out" "$out"/classes/kr/ledger/notice/*.class
(cd "$out" && zip -q app.apk classes.dex)
"$bt/zipalign" -f 4 "$out/app.apk" "$out/aligned.apk"
keytool -genkeypair -keystore "$out/test.p12" -alias ledger -keyalg RSA -keysize 3072 -validity 3650 -storepass android -dname "CN=Ledger Test"
"$bt/apksigner" sign --ks "$out/test.p12" --ks-pass pass:android --out Ledger.apk "$out/aligned.apk"
"$bt/apksigner" verify --verbose Ledger.apk
sha256sum Ledger.apk
