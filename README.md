# Bongkey MVP

Bongkey is an MVP e-commerce foundation for a Bangladesh-focused eyewear brand. This repository is split into a Next.js frontend, a Go/Gin backend, and PostgreSQL via Docker Compose.

- Scope, stories and status: [`PRD.md`](PRD.md)
- Coding rules for contributors and AI agents: [`AGENTS.md`](AGENTS.md)
- Request flows for each implemented story: [`docs/Story_Workflows.md`](docs/Story_Workflows.md)

## Project Structure

```txt
frontend/          Next.js, TypeScript, Tailwind CSS
backend/           Go backend using Gin
backend/migrations SQL migrations applied at backend startup
docs/              Story request flows
docker-compose.yml PostgreSQL service
.env.example       Example environment variables
```

## Prerequisites

- Node.js 20 or newer
- npm
- Go 1.22 or newer
- Docker Desktop

## Environment Setup

Copy `.env.example` to `.env` in the project root (the folder that holds `docker-compose.yml`):

```bash
cp .env.example .env
```

On Windows PowerShell:

```powershell
Copy-Item .env.example .env
```

The Go backend finds the project root by walking up from its working directory, then loads `.env` from there. Values already set in the shell win over `.env`.

Before the first backend start, fill in these values in `.env`:

| Variable | Required | Notes |
|---|---|---|
| `JWT_SECRET` | Yes | Random, at least 32 characters. The backend refuses to start without it. |
| `FRONTEND_ORIGIN` | No | Exact browser origin(s) of the shop frontend, comma-separated. Default `http://localhost:3000`. Other websites get no CORS permission. Set it to the real site address when deploying. |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | First start | Creates the one owner account when the admin table is empty. Password at least 12 characters. Later starts never change it. |
| `GMAIL_FROM`, `GMAIL_APP_PASSWORD` | For checkout | Sends the email OTP. Set both or neither. Without them the backend starts, but checkout cannot send a code, so no order can be placed. Use a dedicated Gmail account with 2-Step Verification and an app password. |
| `MAIL_PROVIDER` | No | `gmail` (default, SMTP, for local work) or `brevo` (HTTPS API, for servers that block mail ports). Checkout codes and order emails use the same provider |
| `BREVO_API_KEY`, `MAIL_FROM`, `MAIL_FROM_NAME` | With `brevo` | Brevo API key and a sender address on a domain verified in Brevo; startup fails if either is missing |
| `OWNER_NOTIFY_EMAIL` | No | Gets the 9 PM daily summary and an email for each bKash payment waiting. Empty turns owner emails off |
| `PUBLIC_SITE_URL` | No | Storefront address used in email links (Track page, admin). Defaults to the first `FRONTEND_ORIGIN` |
| `EMAIL_TEST_CODE` | No | Local testing only. When set (6 digits, and only with `APP_ENV=development`, otherwise startup fails), addresses ending in `@example.test` get this code and no email is sent; every real address still needs a real emailed code. |
| `GOOGLE_CLIENT_ID`, `NEXT_PUBLIC_GOOGLE_CLIENT_ID` | No | The Google OAuth client ID for customer "Sign in with Google" (both the same value; it is public). Empty turns customer sign-in off and hides the button. The session cookie needs the API and the shop on the same site, for example `api.example.com` and `example.com`. |
| `DATABASE_URL`, `SERVER_PORT`, `APP_ENV` | No | Defaults match the Docker database and port `8080`. |
| `NEXT_PUBLIC_API_URL` | No | Frontend's backend URL, default `http://localhost:8080`. |
| `NEXT_PUBLIC_WHATSAPP_NUMBER` | No | Shop WhatsApp number, e.g. `8801XXXXXXXXX` (a local `01XXXXXXXXX` is converted). The product page (custom lens, "Not sure which lens?"), checkout and order success page show WhatsApp chat links. Without it, the page says the shop will call. Next.js reads it from `frontend/.env.local`, not the root `.env`; restart `npm run dev` after setting it. |

Keep `.env` out of source control and out of shared output.

Customer prescriptions are saved in `backend/private/prescriptions/` (ignored by git, never served by the public `/uploads` route). Only the admin order page can open them. Back up this folder with the database, and keep it off shared drives. Files are deleted automatically 180 days after their order is delivered or cancelled (checked at startup and then daily).

## Start PostgreSQL

From the project root:

```bash
docker compose up -d
```

PostgreSQL will be available on `localhost:5432`. The database name, user and password are set in `docker-compose.yml` and match the default `DATABASE_URL`. Only `POSTGRES_PORT` is read from `.env`.

If another local PostgreSQL service is already using port `5432`, set these values in `.env` before starting Docker:

```txt
POSTGRES_PORT=5433
DATABASE_URL=postgres://bongkey:bongkey_password@localhost:5433/bongkey?sslmode=disable
```

If an old Docker volume was created with different PostgreSQL credentials, either reset it (this **deletes all local data**):

```powershell
docker compose down -v
docker compose up -d
```

or update the role password inside the running container:

```powershell
docker compose exec postgres psql -U bongkey -d bongkey -c "ALTER USER bongkey WITH PASSWORD 'bongkey_password';"
```

## Database Migrations and Seed Data

There is no separate migration command. Every time the backend starts, `MigrateAndSeed` in `backend/internal/database/database.go`:

1. Creates the base tables (admins, categories, products, product images, orders, order items, invoices) with `CREATE TABLE IF NOT EXISTS`.
2. Applies these files from `backend/migrations/` in order. Each one is idempotent, so running it again is safe:

   | File | Adds |
   |---|---|
   | `001_init.sql` | Placeholder only; the base tables live in `database.go` |
   | `002_guest_order_access.sql` | Guest order access tokens |
   | `003_stock_quantity_nonnegative.sql` | Stock can never go below zero |
   | `004_email_otp.sql` | Email OTP codes and proofs |
   | `005_checkout_idempotency.sql` | Retry-safe checkout keys |
   | `006_order_fulfillment.sql` | Order status changes and stock restore |
   | `007_delivery_settings.sql` | Store delivery settings |
   | `008_product_variants.sql` | Product variants (SKU, color, size, stock) |
   | `009_delivery_zones.sql` | Separate outside-Dhaka delivery fee |
   | `010_admin_login_limits.sql` | Admin login rate limits |
   | `011_lens_packages.sql` | Lens types and the categories they fit |
   | `012_lens_orders.sql` | Lens choice, power, price and prescription on order lines |
   | `013_prescription_review.sql` | The owner's private note on a prescription check |
   | `014_manual_payments.sql` | bKash settings and submitted payments waiting for the owner's check |
   | `015_advance_policies.sql` | The owner's advance rules and each order's saved advance and paid amount |
   | `016_delivery_tracking.sql` | Status step times and the courier name, tracking code and link |
   | `017_frame_line_price_final.sql` | Marks saved frame-only lines as having no lens price to confirm |
   | `018_notifications.sql` | Saved emails waiting to be sent, and the order's "email confirmed" tick |
   | `019_order_risk_flags.sql` | Red-flag reasons saved on each order for staff |
   | `020_customers.sql` | Customer accounts from Google sign-in, their sessions, and `orders.customer_id` |
   | `021_stock_history.sql` | Low-stock alert level per item, and a stock history written by a trigger on every stock change |
   | `022_audit_log.sql` | Append-only audit log written by triggers for prices, charges, bKash settings, advance rules, payments and order money |
   | `023_customer_passwords.sql` | Customer passwords (bcrypt hash), the profile phone, and one account per email |

3. Creates the first owner from `ADMIN_EMAIL` and `ADMIN_PASSWORD` if no admin exists, then seeds local catalog data.

A new migration file must also be added to the list in `MigrateAndSeed`, or it will not run.

If the database connection fails, the backend exits with a generic message. It does not print the connection URL or driver error because those can contain credentials. Check the PostgreSQL service and local `DATABASE_URL` privately when diagnosing a failure.

## Run the Backend

```bash
cd backend
go run ./cmd/server
```

The backend runs at `http://localhost:8080`. Health check: `GET http://localhost:8080/health`.

Admin bearer sessions expire after 24 hours and have no refresh token. The browser keeps the token in tab-scoped `sessionStorage`; Sign out removes it from that tab. The backend checks the current owner role on each admin request. Individual issued tokens cannot yet be revoked; rotate `JWT_SECRET` to invalidate all sessions, and use HTTPS before any real admin use.

Admin login test (replace the placeholders locally):

```powershell
Invoke-RestMethod -Method Post -Uri http://localhost:8080/api/admin/login -ContentType 'application/json' -Body '{"email":"<owner-email>","password":"<owner-password>"}'
```

## Run the Frontend

```bash
cd frontend
npm install
npm run dev
```

The frontend runs at `http://localhost:3000`. The admin pages start at `http://localhost:3000/admin/login`.

## Tests and Checks

Backend, from `backend/`:

```bash
gofmt -l .
go vet ./...
go test ./...
```

`go test -race ./...` also works where the Go race detector is supported (it needs cgo and a C compiler on Windows).

Database integration tests are skipped unless you opt in. They need PostgreSQL running and a valid local `.env`, and they only accept a database on `localhost`:

```powershell
$env:RUN_LOCAL_DB_QA = "1"; go test ./...
```

The live order access test also needs the backend running in another terminal:

```powershell
$env:RUN_LOCAL_ORDER_HTTP_QA = "1"; go test ./cmd/server -run TestLiveOrderAccessQA
```

Frontend, from `frontend/`:

```bash
npx tsc --noEmit
npm run build
```

On Windows with Git's `core.autocrlf`, `gofmt -l .` lists every Go file because of the CRLF line endings in the working copy. CI on Linux checks the committed LF files and is the source of truth for formatting.

## Guest order access

`POST /api/orders` needs the customer's name, a Bangladesh mobile number (normalized and checked), the delivery address and district, plus an opaque `Idempotency-Key` header of 16–128 safe characters. The email is optional because staff confirm every order by phone; a valid email proof still marks the email as verified. Checkouts are rate limited per phone and per client. Retrying the same payload with the same key returns the original order receipt without decrementing stock again; reusing that key for different order data returns `409 Conflict`. The frontend generates and reuses this key for a pending checkout.

The endpoint returns a `guest_access_token` with the order. The frontend keeps it in browser `sessionStorage` under that order's ID and sends it in `Authorization: Bearer <token>` to `GET /api/orders/:id`. Do not put access tokens, OTPs, or idempotency keys in URLs or logs. A missing or wrong token returns `404` without customer details; a fresh proof for the verified order email can also authorize access. The PDF invoice is available only after staff confirm the order; before that the customer gets the order slip. `POST /api/track` with an order number and the checkout phone returns the public status only (masked name, city). Signed-in customers see their orders under the account page. Admin access uses `GET /api/admin/orders/:id` behind admin authentication.

## Current State

The status of each story, and whether the owner has checked it in the browser, lives in `PRD.md` section 16. "Built" there means the code and its automated checks are in; "Done" means the owner has also verified it.

Built:

- Catalog: categories, colour options (SKU, colour, size, stock), up to 6 extra photos per colour, 8 frame shapes with a shop filter, low-stock alerts and stock history
- Shop: animated home page, price, shape and sort filters, wishlist, slide-in bag
- Checkout: guest checkout by Bangladesh mobile (email optional), bot and rate limits with red flags for staff, retry-safe `Idempotency-Key`, atomic stock reservation, district delivery charge (Dhaka and outside-Dhaka fees set by the admin), coupon codes
- Lenses: admin lens packages, private prescription upload and staff review, call-back requests for customized lenses and staff lens codes
- Payments: cash on delivery or bKash Send Money with TrxID review; a fixed advance rule (orders with lenses pay the full total first, frame-only cash on delivery pays the delivery charge first)
- Orders: status steps with saved times, courier tracking, public Track page, cancellation that restores stock once, staff notes, order slip and PDF invoice
- Returns and exchanges as tickets with private photos and refund recording
- Customer accounts: email and password, optional Google sign-in, "My orders" and linking earlier guest orders
- Emails queued in the database and sent in the background with retries (Brevo or Gmail), including owner alerts
- Admin: to-do dashboard, sales totals, best sellers, append-only audit log, call-backs, coupons
- Security and operations: admin JWT with current-role checks and a login rate limit, request IDs, panic recovery, HTTP timeouts, graceful shutdown and a bounded database pool
- CI (`.github/workflows/ci.yml`): every pull request runs `gofmt`, `go vet`, `go test -race`, `npx tsc --noEmit` and `npm run build`

Not done yet (before the pilot, `PRD.md` section 18):

- Owner browser checks of most built stories
- Docker images for the backend and frontend, staging and production deployment, HTTPS and a domain (the owner's guided learning path)
- Database backups and a tested restore
- Monitoring and error alerts
- Later releases, not the pilot: Nagad, an online card gateway (SSLCOMMERZ) and automatic offers
