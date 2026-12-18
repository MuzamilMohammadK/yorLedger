# Changelog

## v1.3.0 (2026-12-19)
- Added Feedback & Support submission and threaded reply history in Settings, plus dedicated Feedback Management with internal admin notes in the Admin Portal.
- Added initial payment management (Fully Paid, Partially Paid, Unpaid) to Job Work bill creation with atomic Firestore transaction rules.
- Added centralized Partner Management in Settings, dynamic partner dropdowns in payment forms, and Partner Transactions reporting.
- Redesigned Dashboard, Outstanding/Dues ERP table, Settings Administration Centre, and Notification Centre (with duplicate shop approval fix).
- Upgraded WhatsApp and generic Share to attach the complete generated invoice PDF.
- Fixed App Update detection (`version.json` excluded from SW precache + Hosting no-cache headers), real Admin health probes, and `SUSPENDED` shop screen.

## Unreleased
- Removed Bills received
