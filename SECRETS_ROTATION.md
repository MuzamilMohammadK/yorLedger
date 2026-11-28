# YorLedger — Secrets Rotation & Git History Cleanup Plan

## 1. Findings Summary
- **Server Secrets / Private Keys:** **None found** in working tree or Git history (`private_key`, `service_account`, `sk_live`, `ANDROID_KEYSTORE_*`, `FIREBASE_SERVICE_ACCOUNT`). CI/CD workflows properly read secrets from GitHub Actions `secrets.*`.
- **Tracked Env File:** `web/.env.production` was committed in `60ce48cf23a7a85ad44407def3d37b02e811f3c8`. It contains **only public Firebase web config** (`VITE_FIREBASE_API_KEY`: `AIza...`, `VITE_FIREBASE_PROJECT_ID`: `yorledger-fbb71`, etc.).

## 2. Rotation List
| Item | Prefix / Identifier | Risk | Action Required |
|---|---|---|---|
| `VITE_FIREBASE_API_KEY` | `AIza...` | Low (public by Firebase design) | **No rotation required** if you apply HTTP referrer + API restrictions in Google Cloud Console. Rotate only if restrictions cannot be applied. |
| `FIREBASE_SERVICE_ACCOUNT` (GitHub Secret) | — | None leaked | Rotate every 90–180 days as routine hygiene in GCP IAM → Service Accounts. |
| Android Upload Keystore (`ANDROID_KEYSTORE_BASE64`) | — | None leaked | Stored only in GitHub Secrets; keep offline encrypted backup. |

## 3. Git Cleanup Plan (Optional for `web/.env.production`)
`.gitignore` has been updated to ignore `.env*` (except `!.env.example`) and `*.jks` / `*.keystore` / `*.p12` / `*.pem` / `*.key`.

To untrack `web/.env` / `web/.env.production` from future commits without deleting your local file:
```bash
git rm --cached web/.env.production
git commit -m "chore(security): untrack web/.env.production"
```
If a real secret is ever accidentally committed in the future:
1. **Rotate the secret immediately** in Google Cloud / GitHub / provider console.
2. **Purge from Git history** using `git filter-repo`:
   ```bash
   pip install git-filter-repo
   git filter-repo --invert-paths --path path/to/leaked-file
   git push --force --all
   git push --force --tags
   ```
3. Require all collaborators to re-clone or reset to the rewritten history.
