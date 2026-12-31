# Fider for F-Droid

Application ID `app.fider.android`, ARM64, minimum API 26, target API 36. The former beta `app.click2read.android` remains a separate app. Its private preferences, history, trash and bookmarks do not transfer automatically. Restore files you need from the old trash before uninstalling. Builds with the same ID but different signing keys cannot update each other in place.

## Build

From the repository root on Linux x86-64, with Go 1.27.5, JDK 17, Node.js 22+, Gradle 8.13, SDK 36 and NDK 28.2.13676358:

```sh
bash scripts/build-android-apk.sh --fdroid
```

The output is `dist/Fider-fdroid-unsigned.apk`. It is intended for inspection, not installation. Do not sign it with the debug key for submission. The separate `--unsigned-apk` target builds the full edition.

The proposed [fdroiddata recipe](app.fider.android.yml) uses the source tag `android-1.0.0`. Copy it to `metadata/app.fider.android.yml` in fdroiddata. Run `fdroid lint app.fider.android` and `fdroid build -v app.fider.android:1` there. Use the [packaging guide](https://f-droid.org/en/docs/Submitting_to_F-Droid_Quick_Start_Guide/) and review the upstream source and included third-party JavaScript before submission. The app is not endorsed by F-Droid.

## Dependency review

- The engine builds from Go source with the standard library only. The recipe pins the official Go archive digest, disables module downloads and invokes the NDK compiler. Gradle compiles Android code using AndroidX, Kotlin and the transitive JetBrains and Guava listenablefuture dependencies. No Play Services or Firebase artifacts were observed in the release runtime graph.
- [Vendor manifest](../mobile/www/shared/vendor/MANIFEST.json) lists source projects, versions, declared licenses and SHA-256 digests. [Third-party notices](../mobile/www/THIRD-PARTY-NOTICES.txt) are included as APK assets. License files were collected from pinned npm packages, SheetJS CE 0.20.3 and libarchive 3.7.2. JSZip uses its MIT option. Local font families use OFL-1.1. Hashes verify the checked-in bytes, not independent source reproducibility.
- The F-Droid build excludes both precompiled WASM modules, their loaders and the HEIC fallback decoder. SQLite, RAR/7z, CBR/CB7 and HEIC fallback previews are affected. The normal build retains these files. Remaining minified JavaScript and transitive license notices require upstream review. No scan exclusions are requested.
- INTERNET is needed for the on-device loopback engine. MANAGE_EXTERNAL_STORAGE enables optional shared-storage browsing. The system picker supports individual files without that grant.
- Fastlane metadata and screenshots are in [fastlane](../fastlane/metadata/android). To review the Gradle dependency graph run `gradle :app:dependencies --configuration releaseRuntimeClasspath` in mobile/android-app.
