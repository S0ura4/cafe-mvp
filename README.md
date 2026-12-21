# Cafe & hotel system

One web app for cafes, restaurants and hotels in Nepal. Built from the plan documents one folder up
(`1 Product spec`, `2 Architecture`, `3 Screen designs`, `4 Build backlog`).

## Run it

```bash
pnpm install
docker compose -f packages/db/docker-compose.yml up -d     # PostgreSQL 16 on :54329
pnpm --filter @app/api seed -- --reset                     # demo business (safe to repeat)
pnpm --filter @app/web build
pnpm --filter @app/api start                               # app + API on http://localhost:3000
```

Open http://localhost:3000, business code **himal**, then pick a person and type their PIN:

| Person | Role | PIN | Try this |
|---|---|---|---|
| Sourav Karki | Owner | 1111 | Dashboard, all outlets, subscription |
| Maya Lama | Manager | 2222 | Reports, void bills, night audit, rates |
| Puja Tamang | Cashier (Thamel) | 3333 | Billing, payments, reprints, day close |
| Rajan Shahi | Cashier (Pokhara) | 3333 | Charge restaurant bills to a room |
| Anish Rai | Waiter (Thamel) | 4444 | Phone ordering (use a 390 px wide window) |
| Kiran Magar | Kitchen | 5555 | Kitchen / bar display |
| Bikash Adhikari | Receptionist (Pokhara) | 6666 | Room board, check-in, folio, check-out |
| Sunita Thapa | Housekeeping | 7777 | Room cleaning list on a phone |

Demo data: **Himal Cafe · Thamel** (cafe) and **Hotel Annapurna View · Pokhara** (hotel + restaurant),
8 days of billing history, 10 rooms with Nepali / SAARC / foreign (USD) rates, live kitchen tickets and bookings
matching the screen designs. A new business can be created from the login page (30-day trial).

Docker for the whole stack: `docker compose up --build` (see `docker-compose.yml`; change the secrets first).

## Tests

```bash
pnpm test         # billing (property tests), calendar, database guarantees, 36 API end-to-end tests, print bridge
pnpm typecheck
```

Browser checks (real mouse and keyboard, needs Edge or Chrome): `node tools/shots.mjs <outDir>` screenshots every screen
as the right role; `node tools/flows.mjs <outDir>` drives ordering, kitchen, payment, reprint, drag-to-book and check-in.
Re-seed before running `flows.mjs` again.

## What is where

| Path | What |
|---|---|
| `packages/billing` | Integer-paisa billing engine (discount, service charge, VAT, tax-inclusive prices, rounding) |
| `packages/calendar` | BS/AD dates and the Shrawan–Ashadh fiscal year |
| `packages/db` | PostgreSQL schema: row-level tenant isolation, append-only invoices, gap-free bill series |
| `packages/shared` | Roles, permissions, UUID v7 |
| `apps/api` | Fastify API, Socket.IO live updates, seed |
| `apps/web` | React + Vite web app (installable PWA): phone layouts for staff, desktop for managers |
| `apps/print-bridge` | Helper for the thermal printers at each site (ESC/POS over the network) |

## Backlog status

Done: F6 F8 · C1–C15 · K1–K10 · H1–H11 · P4 (subscription lock) · C11 print bridge (software) · simple stock · kitchen display
(the plan listed it as Later, the design shows it, so it is built).

Not code, still open for people: F1–F5 hiring, tax consultant and hosting contract · F7 CI pipeline · F9 design-system polish ·
F10 error tracking, uptime alerts and nightly backups · K11 speed test on a real low-cost phone over 3G ·
P1–P3, P5–P8 pilot recruiting, **IRD software listing**, security review, pilot support, final pricing · H12 hotel pilot.

## Decisions worth knowing

- **Fastify instead of NestJS**, and plain CSS instead of Tailwind/shadcn. Same modular layout (core / cafe / hotel route files),
  fewer moving parts to ship quickly. Swapping later is mechanical.
- **Rounding, service charge and VAT rules** are assumptions until the tax consultant signs them off
  (list at the top of `packages/billing/src/index.ts`). No money logic is final before that.
- **A stay is a reservation that has been checked in** (no separate `stays` table).
- **Room charge is a transfer**: the restaurant bill's lines move to the guest's folio and the single tax invoice is issued at
  check-out, so VAT is never counted twice. Deposits are applied as a payment on that invoice.
- **Fonepay / eSewa / Khalti** are static QR with a manual "payment arrived" tick, as the spec says for the MVP.
- **Subscription renewal** is recorded by hand (reference number); there is no payment gateway yet.
- **Guest register** lists every detail police/immigration usually ask for; the exact official format is still to be confirmed.
- Staff PINs, the JWT secret and database passwords are development values. Change them before real use.
- The server is online-only. Client-generated UUID v7 ids and named actions are in place so offline mode can be added later.
