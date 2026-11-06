<h1 align="center">SmartFlow</h1>

<p align="center">
  <b>QR-based inter-office document tracking for a local government unit.</b><br>
  Know which physical folder is on whose desk, how long it has been there, and what is overdue.
</p>

<p align="center">
  <a href="https://smartflowurbiztondo.com">Live portal</a> ·
  <a href="docs/PRD.md">Product requirements</a> ·
  <a href="docs/ARCHITECTURE.md">Architecture</a> ·
  <a href="docs/DEVELOPMENT.md">Run it locally</a>
</p>

<p align="center"><img src="web/public/og-v3.png" alt="SmartFlow sign-in page on desktop and the splash screen on a phone" width="820"></p>

## What it is

SmartFlow is a capstone project built for the **Municipality of Urbiztondo**. Disbursement vouchers and other financial documents travel between municipal offices as **physical folders**, and nobody can say where a given folder is. SmartFlow puts a secured QR label on each folder and records every handoff, so the location and the full custody trail are always visible.

It tracks folders; it is not a payment or approval system, and it does not store the documents themselves.

> **Status:** the web portal and API are deployed for a pilot. Acceptance testing with the client is still ahead, so treat this as a working system rather than a finished product.

## How it works

1. **Register**: the office holding a folder registers it and prints its QR label.
2. **Scan OUT / IN**: the sender confirms the handoff, the receiving office confirms receipt. A scan only looks a folder up; recording a movement is always an explicit, confirmed action.
3. **Requests**: an office that needs a folder it does not hold opens a formal ticket. The holder accepts it and later fulfils it with a handoff.
4. **Deadlines and alerts**: each office has time limits; overdue folders surface on dashboards and in alerts.
5. **Reports**: monthly, quarterly and annual custody summaries aligned with COA reporting, plus per-department performance.

The disbursement-voucher route is **Engineering → Budget → Accounting → Treasury → Mayor → Treasury**, with an optional return to Accounting.

## Highlights

- **Tamper-resistant QR labels**: signed payloads, generated and verified server side.
- **Safe handoffs**: expected-movement checks, stale-write and duplicate protection, receipt confirmation with page counts and discrepancy notes.
- **Complete audit trail**: custody history, request evidence and admin actions are kept and paged, never truncated to a dashboard preview.
- **Role-aware**: staff, office heads and administrators each get their own workspace on web and mobile.
- **One design language** across a React web portal and a Flutter Android app.
- **Hardened for production**: the API refuses to start with an unsafe production configuration; sessions use header tokens that are revoked on logout, password change and deactivation.

## Screens

<p align="center">
  <img src="demo-site/img/h01-dashboard.png" alt="Office dashboard on web" width="560">
  <img src="demo-site/img/mobile/home.png" alt="Office dashboard on mobile" width="190">
</p>
<p align="center">
  <img src="demo-site/img/s03-confirm.png" alt="Confirming receipt of a folder" width="380">
  <img src="demo-site/img/a02-reports.png" alt="Administrator custody reports" width="380">
</p>

All screenshots use fictional sample data.

## Tech stack

| Layer | Technology |
|---|---|
| Web portal | React, Vite |
| Mobile | Flutter (Android) |
| API | PHP 8, MariaDB / MySQL |
| Hosting | Apache on shared hosting (web + API) |
| Testing | Node test runner (web), `flutter test` (mobile), isolated-database PHP suites (API) |

## Repository layout

| Path | Contents |
|---|---|
| [`web/`](web/) | React web portal |
| [`mobile/flutter/`](mobile/flutter/) | Flutter app |
| [`backend/backend/api/`](backend/backend/api/) | PHP API and schema |
| [`scripts/`](scripts/) | Launch, build, backup and verification helpers; API test suites |
| [`docs/`](docs/README.md) | Product requirements, architecture, database, security, testing guides |
| [`logo/`](logo/) | Brand assets |

## Getting started

Setup for the API, web portal and mobile app is in **[docs/DEVELOPMENT.md](docs/DEVELOPMENT.md)**. Quick check once dependencies are installed:

```bash
cd web && npm install && npm run dev          # portal on http://localhost:5173
cd mobile/flutter && flutter pub get && flutter test
```

Never commit `.env` files, QR signing secrets or backups; they are git-ignored.

## Documentation

[Product requirements](docs/PRD.md) · [Architecture](docs/ARCHITECTURE.md) · [Database](docs/DATABASE.md) · [Security](docs/SECURITY.md) · [Design system](docs/DESIGN_SYSTEM.md) · [Testing](docs/TESTING.md) · [Code style](docs/CODE_STYLE.md)

## Team

Developed by Neil John A. Pascua with a capstone team.

*SmartFlow: A QR-Based Inter-Department Document Flow Tracking and COA Compliance System for the Municipality of Urbiztondo.*
