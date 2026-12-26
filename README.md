# Krikbuzz Live — AI-Powered Real-Time Cricket Match Centre

Full-stack web application foundation built for **India AI Open Round 2**.

## Milestone 1 Scope

This milestone establishes the production foundation without fake authentication, mock match data, simulated deliveries, or synthetic AI responses:

- **Frontend:** React 19 + TypeScript (strict mode) + Tailwind CSS v4 mobile-first responsive shell with all 9 page modules prepared (`Match Centre`, `Signup & Login`, `Live Match Dashboard`, `Ball-by-Ball Commentary`, `Predictions`, `Leaderboard`, `Fan Chat`, `Ask the Match AI`, `Admin Dashboard`).
- **Backend:** Express.js + TypeScript entry point (`server.ts`) with JSON parsing, allowlist CORS, Zod request validation helpers, centralized error handling, `GET /api/health` returning exactly `{"status":"ok"}`, and route scaffolds preserving the full API contract.
- **Database:** Managed PostgreSQL via Google Cloud SQL using **Drizzle ORM** (`drizzle-orm` + `pg`) with relational schema definitions for `users`, `matches`, `balls`, `predictions`, and `chat_messages`. *(AI Studio's managed Cloud SQL environment uses Drizzle ORM rather than Prisma.)*
- **Auth & Security Foundations:** Firebase Auth + Firebase Admin bearer-token verification middleware (`requireAuth`, `requireAdmin`) ready for protected endpoints.

## Project Structure

```text
├── server.ts                       # Express + Vite full-stack server entry point
├── src/
│   ├── App.tsx                     # Root SPA shell and 9-page router
│   ├── main.tsx                    # React entry point
│   ├── index.css                   # Tailwind v4 design tokens
│   ├── db/
│   │   ├── schema.ts               # PostgreSQL Drizzle schema
│   │   ├── drizzle.config.ts       # Drizzle Kit migration config
│   │   ├── index.ts                # Lazy pg.Pool connection helper
│   │   └── users.ts                # Typed user upsert and lookup helpers
│   ├── lib/
│   │   ├── firebase.ts             # Firebase client Auth SDK init
│   │   └── firebase-admin.ts       # Firebase Admin token verifier
│   ├── middleware/
│   │   └── auth.ts                 # requireAuth & requireAdmin middleware
│   ├── server/
│   │   ├── config/env.ts           # Typed server env loader
│   │   ├── middleware/
│   │   │   ├── cors.ts             # Strict origin allowlist CORS
│   │   │   ├── errorHandler.ts     # Centralized error + 404 JSON handlers
│   │   │   └── validate.ts         # Zod body & numeric param validators
│   │   └── routes/
│   │       ├── index.ts            # Combined /api router
│   │       ├── health.ts           # GET /api/health -> {"status":"ok"}
│   │       └── contract.ts         # Preserved API contract route scaffolds
│   ├── shared/
│   │   └── apiContract.ts          # Shared API contract metadata
│   ├── services/
│   │   └── api.ts                  # Typed client API helper
│   ├── types/
│   │   └── navigation.ts           # Navigation types & page metadata
│   ├── components/
│   │   ├── layout/                 # Navbar, MobileNav, Footer, ModuleShell
│   │   └── ui/                     # Button, SurfaceCard, StateViews, ImageWithFallback
│   └── pages/                      # All 9 Krikbuzz Live views
├── .env.example                    # Required environment variables (no secrets)
├── .gitignore
├── index.html
├── metadata.json
├── package.json
├── tsconfig.json
└── vite.config.ts
```

## Preserved API Contract

| Method | Endpoint | Access | Milestone 1 Status |
| --- | --- | --- | --- |
| `GET` | `/api/health` | Public | Active (`{"status":"ok"}`) |
| `POST` | `/api/auth/signup` | Public | Scaffolded (`501`) |
| `POST` | `/api/auth/login` | Public | Scaffolded (`501`) |
| `GET` | `/api/matches` | Public | Scaffolded (`501`) |
| `GET` | `/api/matches/:id/balls?since=:seq` | Public | Scaffolded (`501`) |
| `WS` | `/ws?matchId=:id&since=:seq` | Public | Scheduled |
| `POST` | `/api/matches/:id/predictions` | Authenticated | Protected (`401` / `501`) |
| `GET` | `/api/matches/:id/leaderboard` | Public | Scaffolded (`501`) |
| `POST` | `/api/matches/:id/chat` | Authenticated | Protected (`401` / `501`) |
| `POST` | `/api/matches/:id/ask` | Authenticated | Protected (`401` / `501`) |
| `POST` | `/api/matches/:id/simulate` | Admin Only | Protected (`401` / `403` / `501`) |

## Setup & Startup

1. Copy `.env.example` to `.env` and populate runtime values (managed automatically inside AI Studio once Cloud SQL is enabled).
2. Install dependencies:
   ```bash
   npm install
   ```
3. Push schema to PostgreSQL (requires `SQL_HOST`, `SQL_DB_NAME`, `SQL_ADMIN_USER`, `SQL_ADMIN_PASSWORD`):
   ```bash
   npm run db:push
   ```
4. Start the full-stack server on port `3000`:
   ```bash
   npm run dev
   ```
5. Build for production:
   ```bash
   npm run build
   npm start
   ```
6. Verify health endpoint:
   ```bash
   curl http://localhost:3000/api/health
   # {"status":"ok"}
   ```
