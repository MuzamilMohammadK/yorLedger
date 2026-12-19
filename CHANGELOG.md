# Changelog

## v1.4.0 (2026-12-19)
- **Android Back-Button Navigation**: Added `@capacitor/app` `backButton` listener and `BackNavigationProvider` with layered modal/overlay priority, loop-free search-param handling, and Dashboard exit confirmation.
- **Admin Portal Shop Management & Lifecycle**: Redesigned `ShopDetailModal` with Shop Overview stats, masked phone/GSTIN reveal logging (`SENSITIVE_DATA_REVEALED`), structured Rejection and Suspension confirmation modals, duplicate-decision guards, and private `adminShopMeta` notes.
- **Subscription & Feature Entitlement Toggle System**: Added 4 configurable plans (`FREE`, `PRO`, `PREMIUM`, `ENTERPRISE`), 12-feature catalog with centralized `resolveEffectiveFeatureAccess`, per-feature ON/OFF toggles with Reset to Plan Default and optimistic rollback, `updateShopConfiguration` & `updateShopFeatureEntitlement` Cloud Functions, and test-shop full-access policy.
- **Business App Synchronization & Enforcement**: Enforced `stock_tally` consistently across Dashboard and Stock & Production, gated restricted routes/operations (`ocr_scan`, `stock_management`, `stock_tally`, `whatsapp_share`, `advanced_reports`, `gst_reports`, `customer_outstanding`, `supplier_outstanding`, `advanced_ledger`, `job_work_billing`, `data_export`, `advanced_analytics`), and hardened Firestore `onSnapshot` listeners with QUIC/transient error classification.
- **Security & Testing**: Hardened `firestore.rules` for subscription/entitlement protection, `adminShopMeta` privacy, and `stockCounts` (`stock_tally`) gating; added unit, backend, Firestore rules, and Playwright E2E tests.

## v1.3.0 (2026-12-19)
- Added Feedback & Support submission and threaded reply history in Settings, plus dedicated Feedback Management with internal admin notes in the Admin Portal.
- Added initial payment management (Fully Paid, Partially Paid, Unpaid) to Job Work bill creation with atomic Firestore transaction rules.
- Added centralized Partner Management in Settings, dynamic partner dropdowns in payment forms, and Partner Transactions reporting.
- Redesigned Dashboard, Outstanding/Dues ERP table, Settings Administration Centre, and Notification Centre (with duplicate shop approval fix).
- Upgraded WhatsApp and generic Share to attach the complete generated invoice PDF.
- Fixed App Update detection (`version.json` excluded from SW precache + Hosting no-cache headers), real Admin health probes, and `SUSPENDED` shop screen.

## Unreleased
- Removed Bills received
