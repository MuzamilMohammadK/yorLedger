# YorLedger Android TWA (Bubblewrap)

This folder packages the YorLedger PWA (`https://yorledger-fbb71.web.app`) as a Trusted Web Activity (TWA) Android app producing both a signed `.apk` (for direct install/testing) and a signed `.aab` (for Google Play).

## 1. Prerequisites
- **JDK 17+** (`java`, `keytool`)
- **Android SDK** (`platform-tools`, `platforms;android-35`, `build-tools;35.0.0`)
- **Node.js 20+** and `@bubblewrap/cli` (`npm i -g @bubblewrap/cli`)

## 2. Create & Back Up the Upload Keystore (one-time)
Keep the keystore and passwords **outside** the repository (password manager + GitHub Secrets):

```bash
mkdir -p android-twa/keystore
keytool -genkeypair -v \
  -keystore android-twa/keystore/yorledger-upload.jks \
  -alias yorledger-upload \
  -keyalg RSA -keysize 2048 -validity 10000
```

Print the SHA-256 fingerprint for Digital Asset Links:

```bash
keytool -list -v \
  -keystore android-twa/keystore/yorledger-upload.jks \
  -alias yorledger-upload | grep SHA256
```

**Backup locations**: Store `yorledger-upload.jks`, store password, key alias (`yorledger-upload`), and key password in your team password manager + encrypted offline backup. Encode for GitHub Actions with `base64 -w 0 android-twa/keystore/yorledger-upload.jks` into `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, and `ANDROID_KEY_PASSWORD`.

## 3. Digital Asset Links (`/.well-known/assetlinks.json`)
1. Paste both the **upload key SHA-256** and the **Play App Signing SHA-256** (found in Play Console → Setup → App integrity) into [assetlinks.json](../web/public/.well-known/assetlinks.json).
2. Deploy web hosting:
   ```bash
   npm run build && firebase deploy --only hosting
   ```
3. Verify it serves `Content-Type: application/json` with no redirects:
   ```bash
   curl -i https://yorledger-fbb71.web.app/.well-known/assetlinks.json
   ```
4. Verify with Google Digital Asset Links API:
   ```
   https://digitalassetlinks.googleapis.com/v1/statements:list?source.web.site=https://yorledger-fbb71.web.app&relation=delegate_permission/common.handle_all_urls
   ```

## 4. Bump Version, Build, Sign & Verify
1. Increment `appVersionCode` (integer) and `appVersionName` (e.g. `"1.0.1"`) in [twa-manifest.json](./twa-manifest.json).
2. Run:
   ```bash
   export BUBBLEWRAP_KEYSTORE_PASSWORD="..."
   export BUBBLEWRAP_KEY_PASSWORD="..."
   ./android-twa/build-twa.sh
   ```
3. Outputs are written to `android/dist/`:
   - `YorLedger-<version>-release.apk`
   - `YorLedger-<version>-release.aab`
4. Install on a connected device/emulator:
   ```bash
   adb install -r android/dist/YorLedger-1.0.0-release.apk
   ```

## 5. Google Play Console Checklist
- **Store listing**: Name `YorLedger`, short description (<=80 chars), full description, 512x512 icon (`web/public/icon-512.png`), feature graphic `1024x500`, 2+ phone screenshots, category **Business**, contact email.
- **Compliance**: Privacy policy URL, Content rating questionnaire, Target audience, Ads declaration (No ads).
- **Data safety**:
  - Account info: email, name, phone (Firebase Authentication & Firestore).
  - Financial & business records: shop GSTIN, parties, invoices, payments, returns, stock movements (Firestore).
  - User-uploaded files/photos: GST verification docs, watermark logo, signature image (Firebase Storage).
  - Encrypted in transit (HTTPS); no third-party ad sharing.
- **Testing & Rollout**: Upload `.aab` to **Internal testing** first, verify on devices, then promote to **Closed testing** (note: new personal Play Developer accounts require a closed test with >=12 opted-in testers for 14 continuous days before Production access is unlocked), then **Production**.
- **Web updates**: Web UI/PDF/ledger updates reach TWA users automatically on next open; a new `.apk`/`.aab` is only required when changing the native shell (icon, name, `twa-manifest.json`, SDK/version).
