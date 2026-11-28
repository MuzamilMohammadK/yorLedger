# Invoice PDF, QR Links & Invoice Designer

## Overview
- **Invoice No wording**: All user-facing UI labels, PDFs, WhatsApp messages, CSV/Excel exports, and translations (`en`, `te`, `ta`, `kn`, `hi`) use **Invoice No** (database field names remain unchanged; `"New bill"` remains the action label).
- **Upgraded A4 PDF**: Centered title, left shop details, top-right QR code (`Scan to view invoice`) with Invoice No & Date underneath, repeating table headers across pages, sequential FY-scoped Returns table (`SR/2026-27/0001`, `PR/...`, `JW/...`), `MONEY RECEIVED` / `MONEY PAID` table, Summary box with `PAID` / `PART PAID` / `UNPAID` / `REFUND DUE` stamp, bottom-right authorised signature block, and `Page x of y` footer.
- **QR Code & Public View (`/i/:token`)**: 128-bit URL-safe tokens stored as SHA-256 hashes in `invoice_links`. Public route is unauthenticated, rate-limited, `noindex`, logs open counts, and supports owner **Copy link**, **Regenerate link**, and **Disable link**.
- **Signature & Invoice Designer (`/settings/invoice-designer`)**: Owner-only customizer with Watermark, Signature (with auto-crop & white-background transparency), QR code expiry, Returns/Payments toggles, live A4 PDF preview, Save / Reset / Download sample PDF, and unsaved-changes guard.

## Cloud Functions (`functions/src/invoiceLinks.ts`)
- `settingsInvoiceDesign` (`GET`/`PUT`)
- `settingsSignature` (`POST`/`DELETE`)
- `billLinkManage` (`GET` pdf-data, `POST` `ensure` / `regenerate` / `disable`)
- `publicInvoiceView` (`GET /i/:token`, no auth, rate-limited)
- `backfillShopReturns` (`POST` back-fills sequential `return_no` in date order)
