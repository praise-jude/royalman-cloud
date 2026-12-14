#!/bin/sh
# Builds a test APK. Ubuntu: apt-get install aapt apksigner zipalign dalvik-exchange android-sdk-platform-23 default-jdk-headless
# Usage: ./build.sh <output.apk>   (the test key is kept in ~/.royal-office-test.jks, never in git)
set -e
HERE=$(cd "$(dirname "$0")" && pwd); OUT=$(realpath -m "$1"); T=$(mktemp -d)
JAR=/usr/lib/android-sdk/platforms/android-23/android.jar; KEY="$HOME/.royal-office-test.jks"
mkdir -p "$T/assets/office" "$T/classes"
cp -r "$HERE/../../portal/web/public/office/." "$T/assets/office/"
cp "$HERE/../../portal/web/public/logo-icon.png" "$T/assets/logo-icon.png"
cp "$HERE/android-shim.js" "$T/assets/office/"
# the PDF reader runs on the page itself here, so it also works without internet
sed -i 's#<script src="/office/pdftools.js">#<script src="/office/lib/pdf.worker.min.js"></script><script src="/office/pdftools.js">#' "$T/assets/office/index.html"
sed -i 's#</body></html>#<script src="/office/android-shim.js"></script></body></html>#' "$T/assets/office/index.html"
grep -q android-shim "$T/assets/office/index.html"
javac --release 8 -cp "$JAR" -d "$T/classes" "$HERE"/src/com/royalman/office/*.java
dalvik-exchange --dex --min-sdk-version=24 --output="$T/classes.dex" "$T/classes"
aapt package -f -M "$HERE/AndroidManifest.xml" -S "$HERE/res" -A "$T/assets" -I "$JAR" -F "$T/app.apk"
(cd "$T" && aapt add app.apk classes.dex >/dev/null)
zipalign -f 4 "$T/app.apk" "$T/aligned.apk"
[ -f "$KEY" ] || keytool -genkeypair -keystore "$KEY" -storepass android -keypass android -alias test -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=Royal Office Test"
apksigner sign --ks "$KEY" --ks-pass pass:android --out "$OUT" "$T/aligned.apk"
rm -rf "$T"
