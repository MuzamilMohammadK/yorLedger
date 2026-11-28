# YorLedger — Owner Security Checklist & Remaining Risks

## One-Page Owner Checklist (Google Cloud & Firebase Console)

### 1. Restrict Firebase Web API Key (`AIza...`)
Firebase web API keys are public by design, so lock down where they can be used in **Google Cloud Console → APIs & Services → Credentials**:
- [ ] **Application restrictions → HTTP referrers:** Allow only:
  - `https://yorledger-fbb71.web.app/*`
  - `https://yorledger-fbb71.firebaseapp.com/*`
  - (Add your custom domain if configured)
- [ ] **API restrictions:** Restrict the key to only the Firebase APIs used by the web app (Identity Toolkit API, Token Service API, Cloud Firestore API, Firebase Storage API, Firebase Installations API).
- [ ] **Firebase Auth → Settings → Authorized domains:** Keep only `yorledger-fbb71.web.app`, `yorledger-fbb71.firebaseapp.com`, and `localhost` (remove unused domains).

### 2. Enable Firebase App Check
- [ ] In **Firebase Console → App Check**, register the web app with **reCAPTCHA Enterprise** and the Android TWA app with **Play Integrity**.
- [ ] Enforce App Check on **Cloud Firestore**, **Cloud Storage**, and **Cloud Functions** after verifying traffic in Monitor mode.

### 3. Admin Account Hygiene
- [ ] Enable **2-Step Verification (MFA)** on every Google/Firebase account with `admin: true` custom claims.
- [ ] Keep `super_admin` claims limited to 1–2 trusted owners; assign `support` or `viewer` for operational staff using `scripts/set-admin.mjs`.
- [ ] Never commit `service-account*.json` or `*.jks` / `*.p12` files.

### 4. Deploy Updated Rules, Hosting Headers & Functions
- [ ] Deploy Firestore & Storage rules + Hosting headers:
  ```bash
  firebase deploy --only firestore:rules,storage,hosting
  ```
- [ ] Deploy hardened Cloud Functions:
  ```bash
  firebase deploy --only functions
  ```
- [ ] Verify HTTP response headers at `https://yorledger-fbb71.web.app` include `Strict-Transport-Security`, `Content-Security-Policy` (`frame-ancestors 'none'`), `X-Frame-Options: DENY`, and `X-Content-Type-Options: nosniff`.

### 5. Automated Security & Backups
- [ ] Confirm `.github/workflows/security.yml` (Gitleaks, `npm audit`, CodeQL) is enabled on GitHub.
- [ ] Enable scheduled Firestore exports (`gcloud firestore export`) to a versioned Cloud Storage bucket.

---

## Remaining Risks (Medium / Low / Operational)

1. **In-Memory Rate Limiting per Function Instance (`publicInvoiceView`):**
   `BoundedRateLimiter` protects each Cloud Function instance (60 req/min/IP, capped at 5,000 tracked IPs). Under a distributed attack across many auto-scaled instances, add **Cloud Armor** or Firebase App Check if traffic spikes.
2. **Client-Side Firestore Writes on Spark-Compatible Collections:**
   Stock & production subcollections (`stockMovements`, `weavers`, `polishing`, etc.) are scoped to `approvedOwner(shopId)` in `firestore.rules`, but rely on client-side validation for field schemas. Moving critical mutations to Cloud Functions or adding per-collection field rules further hardens integrity.
3. **Transitive `npm audit` Advisories:**
   Root `npm audit` reports 4 high advisories in hoisted `@firebase/rules-unit-testing` / `firebase` packages (used for local rules testing / SDK internals). Review Dependabot PRs weekly and upgrade major versions when tested.
4. **CSP `style-src 'unsafe-inline'`:**
   Required by Tailwind/inline chart styles; mitigated by strict `script-src 'self'`, `object-src 'self' blob:`, and `frame-ancestors 'none'`.
