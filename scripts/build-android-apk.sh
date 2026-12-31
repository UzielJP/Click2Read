#!/usr/bin/env bash
# Compila Android (arm64-v8a) para pruebas locales o para Google Play.
# Requisitos: Go 1.27+, Node.js, JDK 17+, Android SDK 36, NDK 28.2 y Gradle 8.13.
set -euo pipefail

cd "$(dirname "$0")/.."

mode="${1:---debug}"
version_name="${FIDER_VERSION_NAME:-1.0.0}"
version_code="${FIDER_VERSION_CODE:-1}"
if [[ ! "$version_name" =~ ^[A-Za-z0-9][A-Za-z0-9.+-]*$ ]]; then
  echo "FIDER_VERSION_NAME tiene un formato inválido." >&2
  exit 2
fi
gradle_args=("--no-daemon" "-PfiderVersionName=$version_name" "-PfiderVersionCode=$version_code")
case "$mode" in
  --fdroid) gradle_task=assembleRelease; gradle_args+=("-PfiderFdroid=true") ;;
  --engine-only) gradle_task="" ;;
  --unsigned-apk) gradle_task=assembleRelease ;;
  --debug) gradle_task=assembleDebug ;;
  --bundle) gradle_task=bundleRelease ;;
  --signed-bundle)
    gradle_task=bundleRelease
    gradle_args+=("-PfiderSignRelease=true")
    : "${FIDER_KEYSTORE:?Falta la ruta absoluta al keystore de carga}"
    : "${FIDER_STORE_PASSWORD:?Falta la contraseña del keystore}"
    : "${FIDER_KEY_ALIAS:?Falta el alias de la clave de carga}"
    : "${FIDER_KEY_PASSWORD:?Falta la contraseña de la clave}"
    ;;
  *) echo "Uso: $0 [--debug | --unsigned-apk | --fdroid | --engine-only | --bundle | --signed-bundle]" >&2; exit 2 ;;
esac

if [[ "$mode" != "--engine-only" ]]; then
  node mobile/scripts/sync-shared-web.js --check
fi

SDK_DIR="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
NDK_DIR="${ANDROID_NDK_HOME:-$SDK_DIR/ndk/28.2.13676358}"
case "$(uname -s)" in
  Darwin) HOST_TAG="darwin-x86_64" ;;
  *)      HOST_TAG="linux-x86_64" ;;
esac
CC_BIN="$NDK_DIR/toolchains/llvm/prebuilt/$HOST_TAG/bin/aarch64-linux-android24-clang"
if [ ! -x "$CC_BIN" ]; then
  echo "ERROR: Android NDK clang no encontrado ($CC_BIN). Ver docs/ANDROID.md." >&2
  exit 1
fi

engine="mobile/android-app/app/src/main/jniLibs/arm64-v8a/libfider.so"
mkdir -p "$(dirname "$engine")"
GOOS=android GOARCH=arm64 CGO_ENABLED=1 CC="$CC_BIN" \
  go build -buildvcs=false -trimpath -ldflags="-s -w -X fider/internal/cli.Version=$version_name -X fider/internal/daemon.Version=$version_name -extldflags=-Wl,-z,max-page-size=16384" \
  -o "$engine" ./cmd/fider
segments="$("$(dirname "$CC_BIN")/llvm-readelf" --program-headers --wide "$engine" | awk '$1 == "LOAD" {print $NF}')"
if [ -z "$segments" ]; then
  echo "No se encontraron segmentos LOAD en libfider.so." >&2
  exit 1
fi
for alignment in $segments; do
  if (( alignment < 16384 )); then
    echo "Segmento LOAD de libfider.so alineado a menos de 16 KB ($alignment)." >&2
    exit 1
  fi
done

if [[ "$mode" == "--engine-only" ]]; then exit 0; fi

(cd mobile/android-app && gradle "$gradle_task" "${gradle_args[@]}")
mkdir -p dist
outputs="mobile/android-app/app/build/outputs"
if [[ "$mode" == "--unsigned-apk" || "$mode" == "--fdroid" ]]; then
  source_file="$outputs/apk/release/app-release-unsigned.apk"
  output_name="Fider-android-arm64-release-unsigned.apk"
  if [[ "$mode" == "--fdroid" ]]; then output_name="Fider-fdroid-unsigned.apk"; fi
  prefix=""
elif [ "$mode" = "--debug" ]; then
  source_file="$outputs/apk/debug/app-debug.apk"
  output_name="Fider-android-arm64-debug.apk"
  prefix=""
else
  source_file="$outputs/bundle/release/app-release.aab"
  output_name="Fider-android-arm64-release-unsigned.aab"
  prefix="base/"
fi
contents="$(jar tf "$source_file")"
for entry in "lib/arm64-v8a/libfider.so" "assets/index.html" "assets/viewer.html" "assets/aero-laguna.jpg"; do
  if ! grep -Fxq "${prefix}$entry" <<< "$contents"; then
    echo "Falta $entry en $source_file." >&2
    exit 1
  fi
done
if [[ "$mode" == "--fdroid" ]]; then
  if grep -Eq '^assets/shared/vendor/.*(\.wasm|heic2any\.min\.js|libarchive\.js|worker-bundle\.js|sql-wasm\.js)$' <<< "$contents"; then
    echo "Se empaquetaron módulos excluidos de F-Droid." >&2
    exit 1
  fi
  unzip -p "$source_file" assets/index.html | grep 'data-fdroid="true"' >/dev/null
fi
if [ "$mode" = "--signed-bundle" ]; then
  output_name="Fider-android-arm64-release.aab"
  grep -Eq '^META-INF/[^/]+\.(RSA|DSA|EC)$' <<< "$contents"
  jarsigner -verify "$source_file"
fi
cp "$source_file" "dist/$output_name"
if [ "$mode" = "--debug" ]; then
  checksum_file=android-checksums.txt
else
  checksum_file="${output_name}.sha256"
fi
if command -v sha256sum >/dev/null 2>&1; then
  (cd dist && sha256sum "$output_name" > "$checksum_file")
else
  (cd dist && shasum -a 256 "$output_name" > "$checksum_file")
fi
ls -lh "dist/$output_name"
cat "dist/$checksum_file"
