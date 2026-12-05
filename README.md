# StudySpace Library Portal

Mobile-first React/Vite app and Express/MongoDB API for study library operations. The coordinator interface is designed around one-screen admission and quick seat lookup; the Express API includes authenticated operations and role checks.

## Current implementation status

- Mobile coordinator dashboard, hall occupancy, responsive searchable seat map, student and payment lists, quick admission form and local browser persistence.
- Express API with JWT login, bcrypt passwords, role checks, MongoDB models, atomic seat allocation, activity logs, membership renewal endpoint and admin collection reports.
- Receipt PDF generation, Brevo transactional email API, Google Drive OAuth, private receipt/report/backup folders and admin-only file access APIs.
- This is an initial implementation, not yet a complete production operations system. Enquiry conversion, seat-change/reservation/refund screens, a complete admin console, user management screens, production-grade audit coverage and end-to-end mobile browser verification remain incomplete. Student and financial records must be operated through the authenticated MongoDB API; the browser does not persist these lists locally.

## Requirements

- Node.js 20 or newer
- MongoDB replica set for admission transactions (`withTransaction` requires transaction support)
- Google Cloud project with Drive API enabled and OAuth 2.0 Web application credentials

## Run locally

1. Copy `.env.example` to `.env` and configure MongoDB, a long JWT secret, and an initial admin password.
2. Install packages with `npm install`.
3. Run the API with `npm run server` and the UI with `npm run dev` in separate terminals.
4. The API initializes the 191 vacant seats and creates the initial admin when `INITIAL_ADMIN_PASSWORD` is set and that username is not already present. If `MASTER_USER_PASSWORD` is set, it also creates the `info@sarvontech.in` master account once; this account has admin access and its actions are omitted from activity history. Keep both passwords in `.env` or your deployment secret manager, never in source control.

The Vite development server proxies `/api` to `http://localhost:4000`.

## Google Drive account setup

Drive access stays on the server. No access or refresh token is returned to the browser. Configure:

- `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` from a Google Cloud OAuth 2.0 Web application client.
- Enable the Google Drive API and configure the exact `GOOGLE_REDIRECT_URI` as an authorized redirect URI in that OAuth client. Locally it is `http://localhost:4000/api/admin/drive/callback`.
- `DRIVE_TOKEN_ENCRYPTION_KEY`: a stable random 32-byte key encoded as 64 hex characters. Keep it in the deployment secret manager. Losing it prevents decrypting the saved refresh token.

After starting the server and logging in as an admin, open **More → Google Drive → Connect account**. The browser is redirected to Google consent. Consent creates or reuses `Study_Library_Management` in the connected account, then creates `payment_receipts`, `refund_receipts`, `monthly_reports`, and `database_backups` under it. The folders are private by default; the app does not create public permissions. The account can be changed by deleting the saved account through `DELETE /api/admin/drive/account`, revoking the old grant, and connecting a new account.

Receipt PDFs upload when `/api/payments/:id/receipt` is generated. Upload errors are recorded and do not erase the payment or block receipt download. Admins can list and stream Drive files using `/api/admin/drive/files` and `/api/admin/drive/files/:id`; retry a failed receipt with `/api/admin/drive/files/:id/retry`. Generate a report using `POST /api/admin/drive/monthly-report` with `{ "month": "YYYY-MM" }`; create a compressed MongoDB snapshot with `POST /api/admin/drive/database-backup`.

## Other integrations

Set `BREVO_API_KEY` and a verified `BREVO_FROM_EMAIL` in `.env`. The backend email route is `POST /api/payments/:id/email`; it sends the generated PDF receipt as a base64 attachment to Brevo's transactional email API. The API key remains server-side. See [Brevo's send transactional email API](https://developers.brevo.com/reference/send-transac-email).

## Mobile validation

The layout uses a 320px minimum viewport, safe-area padding, 44px-class controls, one-column operational cards, a fixed bottom nav and bottom sheets sized to the visible phone viewport. Run `npm run build` for a production bundle. Android Chrome device testing at 360, 375, 390 and 430 CSS pixels, including the admission, payment, receipt sharing, renewal, search and refund scenarios, is still required before production use; those end-to-end scenarios have not been verified in this environment.

## Security / operations notes

- Change the initial admin password after first sign-in and remove its bootstrap secret from the environment.
- Use HTTPS in deployment and store `.env` secrets outside source control.
- Run MongoDB as a replica set, use backups stored in a separate account/location, and monitor Drive upload failures.
- The generated database backup is a compressed JSON snapshot of application collections, not a restorable `mongodump` archive.
- Review package audit findings and update dependencies before production deployment.
