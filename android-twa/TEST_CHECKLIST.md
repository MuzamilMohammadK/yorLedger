# Android TWA Release & Verification Checklist

## Verified Locally
- [x] Web manifest in `web/vite.config.ts`: `name: "YorLedger"`, `short_name: "YorLedger"`, `start_url: "/"`, `scope: "/"`, `display: "standalone"`, `theme_color: "#4338ca"`, `background_color: "#f8fafc"`.
- [x] PWA icons generated & verified: `icon-192.png` (192x192, `any`), `icon-512.png` (512x512, `any`), `icon-512-maskable.png` (512x512, `maskable`).
- [x] Service worker (`vite-plugin-pwa` + `registerSW`) configured with `navigateFallbackDenylist: [/^\/__/, /^\/\.well-known\//]`.
- [x] Digital Asset Links file created at `web/public/.well-known/assetlinks.json` and `firebase.json` configured with `Content-Type: application/json`.
- [x] Bubblewrap configuration (`android-twa/twa-manifest.json`), build script (`android-twa/build-twa.sh`), and GitHub Actions workflow (`.github/workflows/android-twa.yml`) created.

## Requires Local JDK/Android SDK or CI + Physical Device
- [ ] Generate upload keystore (`keytool`) and configure GitHub Secrets (`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_PASSWORD`).
- [ ] Populate `sha256_cert_fingerprints` in `web/public/.well-known/assetlinks.json` and deploy `firebase deploy --only hosting`.
- [ ] Run `./android-twa/build-twa.sh` (or trigger `.github/workflows/android-twa.yml`) to produce `android/dist/YorLedger-1.0.0-release.apk` and `YorLedger-1.0.0-release.aab`.
- [ ] Verify APK signature with `apksigner verify --verbose --print-certs`.
- [ ] Install on device/emulator via `adb install -r` and confirm no Chrome URL bar appears.
- [ ] Verify Firebase Auth session persistence across app restarts.
- [ ] Verify logo/signature upload (camera & gallery), PDF open/download/share via Android share sheet.
- [ ] Verify QR `/i/<token>` handling, hardware back button, offline banner, and in-app "Update available" prompt.
- [ ] Upload `.aab` to Google Play Internal Testing -> Closed Testing -> Production.
