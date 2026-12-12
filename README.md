# Bongkey

Online shop for a Bangladesh eyewear brand. Customers buy frames and sunglasses, add prescription lenses, and pay by cash on delivery or bKash. Staff run the orders from an admin panel.

Status: in development, not live yet.

![Bongkey shop page](.github/shop.jpg)

## Features

**Shop**
- Filter frames by type, shape and price; wishlist; slide-in bag
- Lens packages with private prescription upload
- Guest checkout with a Bangladesh mobile number, delivery fee by district and coupon codes
- Order tracking, PDF invoices, and return and exchange requests

**Admin**
- Products, colour options, stock history and low-stock alerts
- Order steps, courier tracking, failed and returned parcels, courier cash, prescription checks and bKash payment review
- Sales totals, best sellers and an append-only audit log

**Under the hood**
- Stock, coupons and payments are protected by PostgreSQL transactions, so two customers cannot both buy the last frame
- Repeating a checkout request never creates a second order
- Every pull request runs formatting, vet, race-detector tests, a type check and a production build

## Built with

| Part | Tools |
|---|---|
| Frontend | Next.js 15, React 19, TypeScript, Tailwind CSS 4 |
| Backend | Go 1.25, Gin |
| Database | PostgreSQL 16 |
| CI | GitHub Actions |

## Run it locally

You need Go 1.25+, Node.js 20+ and Docker Desktop.

1. Copy the settings file, then set `JWT_SECRET` (at least 32 random characters), `ADMIN_EMAIL` and `ADMIN_PASSWORD` (at least 12 characters) in `.env`. [`.env.example`](.env.example) explains every setting.

   ```bash
   cp .env.example .env
   ```

2. Start the database.

   ```bash
   docker compose up -d
   ```

   If port 5432 is already in use, change `POSTGRES_PORT` and the port in `DATABASE_URL`.

3. Start the backend at `http://localhost:8080`. It creates the tables, the first admin account and sample products.

   ```bash
   cd backend
   go run ./cmd/server
   ```

4. In a second terminal, start the shop at `http://localhost:3000`. The admin panel is at `/admin/login`.

   ```bash
   cd frontend
   npm install
   npm run dev
   ```

On Windows, after `npm install` has run once, `.\start.ps1` does steps 3 and 4 together, with one window for each server.

The `NEXT_PUBLIC_*` settings belong in `frontend/.env.local`, because Next.js does not read the root `.env`.

## Tests

```bash
cd backend
go vet ./...
go test ./...
```

Database tests are skipped by default. Set `RUN_LOCAL_DB_QA=1` to run them against a local PostgreSQL.

```bash
cd frontend
npx tsc --noEmit
npm run build
```

## Project layout

```txt
frontend/            Next.js shop and admin panel
backend/cmd/server   Backend entry point
backend/internal     Business logic, one package per feature
backend/migrations   SQL migrations, applied when the backend starts
```

Customer prescriptions and return photos are stored in `backend/private/`, which Git ignores and the server never exposes as public files.

Coding rules are in [`AGENTS.md`](AGENTS.md).
