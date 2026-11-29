# YorLedger

Ledger and billing for saree and silk shops: sales, purchases, job work, returns,
dues, cash / cheque / NEFT payments, GST reports. In plain words, in English,
Telugu, Tamil, Kannada and Hindi.

Ships as a **website**, an **Android APK** and a **desktop app**, with releases on GitHub.

## Architecture (free Firebase Spark plan)

| Part | What |
| --- | --- |
| `web/` | React + Vite + Tailwind app. The same build runs on the web, in the APK (Capacitor) and on desktop (Electron). |
| `shared/` | Pure TypeScript: GST split, rounding, returns, GSTIN / phone / invoice validation, with unit tests. |
| `firestore.rules` | **This is the backend.** Tenant isolation, the admin approval gate, SALE invoice uniqueness, UTR uniqueness, payment ≤ due, immutable tax snapshots, append-only payments / returns / audit log. |
| `scripts/set-admin.mjs` | One-time admin provisioning via a Firebase custom claim. There is no admin signup. |

There is no server and no Postgres. Money is stored as integer paise and GST as basis points.
Every bill keeps its own GST rate and tax mode snapshot, and `grand_total` never changes.
Returns and payments move `returned_total` / `paid_total`, and `amount_due` is always
`grand_total − paid_total − returned_total`. Firestore's offline cache lets the app keep
working on a weak connection.

### Firestore layout

```
users/{uid}                        shop_id, role
users/{uid}/notifications/{id}     in-app inbox
shops/{shopId}                     profile, status PENDING | APPROVED | REJECTED, default_gst_bp
shops/{shopId}/private/document    verification JPEG (owner + admin only)
shops/{shopId}/verifications/{id}  admin review rounds
shops/{shopId}/parties/{id}
shops/{shopId}/bills/{id}          kind, invoice_no, items, tax snapshot, totals
shops/{shopId}/saleInvoices/{no}   SALE invoice number lock
shops/{shopId}/payments/{id}       CASH | CHEQUE | NEFT
shops/{shopId}/utrs/{utr}          UTR lock
shops/{shopId}/returns/{id}
shops/{shopId}/audit/{id}
shops/{shopId}/settings/{doc}
shops/{shopId}/stockMovements/{id}  OPENING | PURCHASE | SALE | SALE_RETURN | PURCHASE_RETURN | POLISH_OUT | POLISH_IN | COUNT_ADJUST
shops/{shopId}/stockCounts/{id}     physical count snapshots per HSN
shops/{shopId}/polishing/{id}       sarees given to / received from polishers
shops/{shopId}/rawMaterials/{id}    yarn / zari masters (rate per kg)
shops/{shopId}/rawMaterialTx/{id}   PURCHASE | ISSUE_WEAVER | RETURN | WASTAGE | SOLD (ACTIVE | VOID, source_id links)
shops/{shopId}/weavers/{id}         outside weavers
shops/{shopId}/weaverTx/{id}        ISSUE | RECEIVE | WAGE_PAYMENT | ADVANCE | YARN_SOLD
shops/{shopId}/staff/{id}           staff register; staffRecords/{id} attendance, advances, salary
shops/{shopId}/ownLooms/current     own-loom counts (kept in step with looms/)
shops/{shopId}/looms/{id}           each own handloom / powerloom: status, worker, wage, rent-out lease
shops/{shopId}/loomLogs/{id}        append-only: STATUS | ATTENDANCE | WORK | YARN_ISSUE | YARN_RETURN | OUTPUT |
                                    WAGE_PAYMENT | RENT_CHARGE | RENT_RECEIPT | EXPENSE (void only, with reason)
```

### Tally & Polishing
- Dashboard shows the latest 5 recent transactions (Firestore `limit(5)` query) followed by the **Tally** section (`TallySection`), which is also reachable in full under **Stock & Production → Tally & HSN**.
- Supports HSN prefix filtering, date presets/custom range, person filter, Sales/Production/Both toggle, CSV & PDF export, HSN-wise stock balance equation (`Opening + Purchased + Produced − Sold`), physical count variance posting (`COUNT_ADJUST`), and polishing tracking (with optional job-work bill creation).
- **Stock & Production**: tabs `Tally & HSN | Finished Stock | Raw Materials | Weavers | Own Looms | Staff & Attendance | Polishing | Stock Analysis` (`?tab=materials|weavers|looms|staff|polishing|analytics`).
- **Own looms** (`shared/src/looms.ts`, unit-tested): every handloom / powerloom with status (Working / Idle / Under repair, with history),
  worker and wage (per day / per saree / per month pro-rated on 26 days, optional GST on job-work wages), and optional
  **rent-out** terms: renter, rent per month / day / saree with GST (inclusive or added; CGST+SGST or IGST by GSTIN state),
  who supplies yarn (shop free / shop charged with GST / renter), who pays wages, and who owns and sells the sarees (renter's
  sarees never enter shop stock). Per loom: daily attendance (bulk screen), work log (hours, metres, sarees, design), yarn given
  and returned (moves raw-material stock), sarees off the loom with total weight and waste, checked against the yarn on the
  loom (e.g. 5 kg yarn → ~5 kg sarees, default 3% allowed), wages paid, rent charged (uncharged months flagged) and received,
  repair / spares / power expenses. Every entry is voidable with a reason; linked yarn and stock rows are voided with it. Movement tables support `ACTIVE`/`VOID` with mandatory void reasons, negative-stock safety checks, non-clamped raw yarn inventory, weaver yarn reconciliation & wages due math, and oldest-first polishing payment allocation (`migrations/013_stock_rework.sql`).
- Reference SQL schemas are documented in `migrations/012_tally_and_polish.sql` and `migrations/013_stock_rework.sql`.

## GST network (one GSTIN, one shop)
- `gstinRegistry/{GSTIN}` locks a GSTIN to one shop. Registration is refused, live on the form, when the GSTIN is
  already registered; `firestore.rules` only accept a new shop together with its lock.
- Every SALE bill to a party with a valid GSTIN is copied (same transaction) to `gstinInbox/{buyer GSTIN}/bills`.
  The buyer, whenever they join or already use YorLedger, sees them under **Bills received** and adds one as a purchase
  in one tap (the supplier party is created from the GSTIN). A purchase already in the books with the same supplier
  GSTIN and bill number is recognised, so nothing is entered twice. Deleting the sale marks the copy cancelled.
- Shops that existed before this share their past sale bills once (`settings/network.backfill_v1`).

## Smart entry checks
`shared/src/entryChecks.ts` (unit-tested) runs on the shop's own data and shows **Check these entries** on the
dashboard: invalid / duplicate / own party GSTIN, wrong CGST+SGST vs IGST for the party state, unusual GST slab,
totals or amount-due that do not add up, future-dated or backdated (>30 days) bills, duplicate purchase bills,
missing sale invoice numbers per financial year, cash of ₹2 lakh or more on a sale (incl. split, sec. 269ST),
cash over ₹10,000 a day to a supplier (sec. 40A(3)), cheques pending over 3 months, B2C-Large and e-way-bill reminders.

## Admin portal and team
- **Super admin**: `muzamilmohammadk@gmail.com` (verified email; Google sign-in or a verified password account),
  or the legacy custom claim from `scripts/set-admin.mjs`.
- **Admin team** tab: the super admin invites **trustees**; trustees invite **support** and **viewer** members.
  An invite (`adminInvites/{email}`) becomes `adminMembers/{uid}` the first time that verified email signs in to the
  admin portal. Remove a member to take access away. No Cloud Functions needed.
- **Risk & fraud** tab: scans every approved shop (admins have read-only access to shop records) and ranks shops by
  risk: duplicate GSTIN across shops, GSTIN locked to another shop, shared phone / email, shop state vs GSTIN,
  circular sales between two shops, sudden sales jumps, many deleted bills, sales to invalid GSTINs, plus every
  entry check above. Filter, sort by risk / sales / cash, open the shop, export CSV.

## Look and feel
A khata book, not a SaaS dashboard (`web/tailwind.config.js`): paper and ink neutrals, one blue-ink accent,
red for money owed, green for money received, ochre for attention; flat surfaces with hairline borders; no
gradients, glass blur, glows or decorative icon tiles; sentence-case labels. Type is **Hind** with Hind Guntur /
Madurai / Mysuru for Telugu / Tamil / Kannada (one typeface across all five languages) and IBM Plex Mono for
figures, self-hosted via `@fontsource` so the APK and desktop app work offline.

## Tests (§19)

| Suite | What | Where |
| --- | --- | --- |
| `npm test` | Shared domain: tax split, rounding, returns (incl. 200,000 / 100 / 50), invoice / phone / GSTIN, payments, dashboard, reports, scanning parsers | anywhere |
| `npm run test:rules` | Firestore security rules on the emulator: tenant isolation, approval gate, duplicate SALE invoice, payment ≤ due, unique UTR, immutable snapshots, append-only audit | needs Java + firebase-tools |
| `npm run test:e2e` | Playwright, phone + desktop: register → admin approval → parties → sale / purchase / job work → return → cash / cheque / NEFT → dues → reports → notifications → settings; plus GST network (GSTIN refused, sale reaches buyer, one-tap import), own looms (yarn in → sarees out weight check, repair) and admin Risk scan + team invite | after an emulator build (see `.github/workflows/ci.yml`) |

CI runs all three on every push, and uploads screenshots of every screen as the `e2e-screens-and-report` artifact.

> **Release note:** Always test `npm ci`, `npx tsc -p web/tsconfig.json --noEmit`, and `npm run build` from a clean clone before releasing so `.gitignore` or case-sensitivity issues cannot slip into CI.

## Run locally

```bash
npm install
npm test        # shared domain tests
npm run dev     # http://localhost:5173
```

`npm run dev` creates `web/.env.development.local` from `web/.env.production` on first run, so the local app talks to
the **live** Firebase project (real data). To work against the emulators instead, set `VITE_USE_EMULATORS=true`.

### Run every check locally (same as CI)

Needs Java 17+ for the Firebase emulators (macOS: `brew install openjdk@21`, then
`export JAVA_HOME=/opt/homebrew/opt/openjdk@21 PATH=$JAVA_HOME/bin:$PATH`).

```bash
node scripts/check-import-casing.mjs
npm test                                            # shared unit tests
npx tsc -p web/tsconfig.json --noEmit               # type-check
npm run build                                       # production build
npx playwright install chromium                     # once

# start the emulators in a second terminal and leave them running
npx firebase-tools@15.34.1 emulators:start --only auth,firestore --project demo-yorledger

node --test tests/rules/rules.test.mjs              # Firestore rules
VITE_USE_EMULATORS=true VITE_FIREBASE_API_KEY=demo-key VITE_FIREBASE_AUTH_DOMAIN=demo-yorledger.firebaseapp.com \
  VITE_FIREBASE_PROJECT_ID=demo-yorledger VITE_FIREBASE_APP_ID=1:1:web:1 npm run build
npx playwright test -c tests/e2e/playwright.party.config.ts
npx playwright test -c tests/e2e/playwright.mobile.config.ts
npx playwright test -c tests/e2e/playwright.config.ts   # full journey + GST network / looms / admin
```

Screenshots of every screen land in `test-results/screens/`. Rebuild with `npm run build` (without the emulator
variables) before deploying, so `web/dist` points at the live project again.

`web/.env.production` holds the Firebase web config. It identifies the project and is not a secret;
access is controlled by `firestore.rules`.

## One-time setup (project owner)

1. Firebase console → **Firestore Database** → create a database (production mode).
2. Authentication → enable **Email/Password** (and Google for the website).
3. Deploy the rules and indexes: `npx firebase-tools deploy --only firestore`
4. Make the first admin. The account must exist in Firebase Auth:
   ```bash
   GOOGLE_APPLICATION_CREDENTIALS=./service-account.json node scripts/set-admin.mjs you@example.com
   ```
   Keep `service-account.json` out of git. It is ignored.

## Apps and releases

| Platform | How it is built | Where |
| --- | --- | --- |
| Website | `npm run build` → Firebase Hosting | `deploy-web.yml` on every push to `main` (needs secret `FIREBASE_SERVICE_ACCOUNT`) |
| Android APK | Capacitor (`web/android`) | `release.yml` |
| Windows / macOS / Linux | Electron (`desktop/`) | `release.yml` |

**Make a release:** `git tag v1.0.0 && git push origin v1.0.0`. GitHub Actions builds the APK, installers and a web zip,
then publishes them as a GitHub Release. Tags starting with `v0.` are marked as pre-releases.

- APK signing: add secrets `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`.
  Without them the APK is signed with a debug key: it installs fine, but you cannot later switch to a real key
  without users reinstalling. Create the real key before sharing the APK widely.
- Desktop builds are not code-signed yet, so Windows SmartScreen and macOS Gatekeeper show a warning on first launch.

Local runs: `npm run dev` (website) · `cd desktop && npm start` (desktop, after `npm run build`) ·
`cd web && npx cap sync android && npx cap open android` (Android Studio).

### Reminders
Bills with a reminder date notify at **08:00 IST** on *remind date − lead days* while money is due, once per bill and date.
On Android they are scheduled on the phone and fire even when the app is closed. On desktop and the website they appear while the app is open.

## Translations

The Telugu, Tamil, Kannada and Hindi strings in `web/src/i18n/strings.ts` were drafted
by machine and **must be checked by a native speaker** before release. A missing key falls back to English.

### Invoice PDFs, Watermark & App Updates
- **Return dates & overpaid refund/credit**: Invoice PDFs, `BillDetailsSheet`, and CSV exports show each return's own `DD/MM/YYYY` date (listing multiple returns separately). When `paid > net bill value`, PDFs and Dues display `Refund / credit due` instead of `Rs. 0.00`.
- **Centered invoice title**: `TAX INVOICE` / `BILL OF SUPPLY` / `PURCHASE BILL` / `JOB WORK BILL` is centered at the top of A4 PDFs with shop name & address wrapping cleanly on the left and Bill No. / Date on the right.
- **Invoice watermark (`Settings → Invoice watermark`)**: Upload a PNG/JPG/SVG logo (<= 2 MB, scoped per shop in `storage.rules` + `shops/{shopId}/settings/invoice`), configure opacity (5%–30%), size, position, and live preview. Rendered behind text on every PDF page with graceful fallback.
- **App update (`Settings → App update`)**: Configured via `vite-plugin-pwa` (`registerType: 'prompt'`) with `web/public/version.json`, hourly background checks, an update banner with unsaved-work warning, and safe cache reload.

## GST disclaimer

Reports are accounting summaries, not a filed GST return. Have an accountant check them before filing.
