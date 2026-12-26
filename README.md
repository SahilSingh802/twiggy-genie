# Twiggy Genie

Twiggy Genie is a conversational food-ordering application for finding restaurants and dishes using a user's city, dietary profile, allergens, and budget. It combines a Next.js chat interface with an Express commerce API, a PostgreSQL-backed data model, and a Gemini agent that calls the same commerce services through a remote MCP endpoint.

The project also includes server-enforced food-safety and order-confirmation checks, and a deterministic evaluation runner based on the bundled dataset.

## Features

- Search and filter restaurants and available menu items.
- Manage a single-restaurant cart and preview its subtotal.
- Place, track, and cancel eligible orders.
- Use either the REST API, the authenticated MCP tools, or the conversational agent.
- Keep identity attached to a verified bearer token or signed browser-session cookie.
- Enforce declared allergens, supported dietary preferences, and an inclusive INR 2,000 order-subtotal ceiling in backend services.
- Evaluate all 40 bundled intent examples using a deterministic local harness by default.

## Technology

| Area | Implementation |
|---|---|
| Frontend | Next.js 16.5.3, React 19.3.1, TypeScript, Tailwind CSS 4 |
| Backend | Node.js, Express 5, TypeScript, Zod 4 |
| Database | PostgreSQL with Prisma ORM 8 contract/runtime packages |
| Conversational model | `@google/genai` (Gemini); default model `gemini-2.5-flash` |
| Tool protocol | Official `@modelcontextprotocol/sdk` Streamable HTTP transport |
| Evaluation | Node test runner, TypeScript, local in-memory MCP and commerce services |

The root `package.json` declares npm workspaces for `apps/*`. The backend and frontend have their own package scripts. The root-level `npm test` script is only a placeholder; run tests from `apps/server`.

## M1–M6 implementation summary

| Milestone | Implemented capability |
|---|---|
| M1 — Data and persistence | Prisma 8 PostgreSQL contract and migrations; dataset importer upserts the restaurants and dishes from the JSON files while retaining string IDs. |
| M2 — Commerce REST API | Restaurant and menu reads, authenticated cart operations, order preview, confirmed placement, tracking, and cancellation. |
| M3 — Remote MCP | Authenticated Streamable HTTP MCP endpoint with exactly eight commerce tools. Tool implementations call the existing commerce services. |
| M4 — Conversational agent | Gemini-backed multi-turn agent, streaming responses, MCP tool activity trace, and a Next.js chat/profile interface. |
| M5 — Safety guardrails | Server-side allergen and dietary checks, the INR 2,000 subtotal cap, agent prompt-injection defenses, and confirmation/preview checks. |
| M6 — Evaluation | Deterministic dataset-backed evaluation with report metrics and guardrail probes; optional Gemini mode is explicitly enabled. |

## Architecture at a glance

```mermaid
flowchart LR
    Browser["Browser (Next.js)"] --> Proxy["Next.js same-origin API proxy"]
    Proxy --> API["Express API"]
    API --> REST["REST routes"]
    API --> MCP["Streamable HTTP MCP endpoint"]
    Agent["Gemini agent in Express"] --> MCP
    REST --> Commerce["Shared commerce services"]
    MCP --> Commerce
    Commerce --> DB["Prisma 8 runtime"]
    DB --> PG[("PostgreSQL")]
    Eval["M6 evaluation runner"] --> Local["Local in-memory MCP and commerce"]
    Local -. "No database or real orders" .-> Eval
```

The UI currently uses the session and agent endpoints through its Next.js proxy. The REST commerce endpoints are implemented on the backend; they are not all exposed through the frontend proxy.

See [ARCHITECTURE.md](./ARCHITECTURE.md) for request flows, data relationships, and component responsibilities.

## Repository layout

```text
.
├── apps/
│   ├── server/
│   │   ├── migrations/                 # Prisma 8 migration packages and snapshots
│   │   ├── src/
│   │   │   ├── agent/                  # Gemini conversation service
│   │   │   ├── domain/                 # Commerce and safety rules
│   │   │   ├── evaluation/             # M6 fixtures, runner, and tests
│   │   │   ├── mcp/                    # MCP tool definitions
│   │   │   ├── middleware/             # Authentication, CSRF, and errors
│   │   │   ├── prisma/                 # Prisma contract and database client
│   │   │   ├── routes/                 # Express route handlers
│   │   │   ├── scripts/                # Dataset import and evaluation CLIs
│   │   │   └── services/               # Persistence-backed commerce logic
│   │   └── prisma.config.ts
│   └── web/
│       ├── src/app/                    # Next.js app and API proxy route
│       └── public/
├── data/dataset/twiggy_genie_v1/       # Restaurant, dish, and intent data
├── docs/
├── evals/
├── package.json                        # npm workspaces
└── package-lock.json
```

## Prerequisites

- Node.js and npm versions compatible with the checked-in dependencies. The package manifests do not pin a Node.js `engines` range.
- PostgreSQL 15 or newer, as documented by the backend's Prisma setup. A managed PostgreSQL service can be used by setting `DATABASE_URL`.
- A Gemini API key only if you want to use the conversational agent or deliberately run live Gemini evaluation.

## Local setup

Install from the repository root so npm can resolve the workspaces:

```sh
npm install
```

Copy the existing examples; do not commit the resulting local environment files.

PowerShell:

```powershell
Copy-Item apps\server\.env.example apps\server\.env
Copy-Item apps\web\.env.example apps\web\.env.local
```

POSIX shells:

```sh
cp apps/server/.env.example apps/server/.env
cp apps/web/.env.example apps/web/.env.local
```

Set real local values in the copied files. The checked-in examples contain placeholders only. The backend's `SESSION_SECRET` must be at least 32 bytes. Keep `DATABASE_URL`, `SESSION_SECRET`, and `GEMINI_API_KEY` on the server; do not add a `NEXT_PUBLIC_` prefix to `API_SERVER_URL`.

The current examples use these local origins and ports:

- Web: `http://localhost:3000`
- Backend: `http://127.0.0.1:4000`
- MCP: `http://127.0.0.1:4000/mcp`

`MCP_SERVER_URL` must use HTTPS outside loopback development. `WEB_ORIGIN` must match the browser application's origin for cookie-session origin checks.

## Database and dataset

The data contract is [apps/server/src/prisma/contract.prisma](./apps/server/src/prisma/contract.prisma), with CLI settings in [apps/server/prisma.config.ts](./apps/server/prisma.config.ts). The bundled dataset README describes 120 restaurants and 3,000 dishes; IDs are strings (`R001`… and `D0001`…).

1. Set `DATABASE_URL` in `apps/server/.env` to the intended PostgreSQL database. The example URL is a local placeholder, not a real database.
2. From `apps/server`, inspect the migration path and preview before applying it:

   ```sh
   npx prisma migration status
   npx prisma db migrate --dry-run
   ```

   These commands inspect the configured database; the Prisma CLI's `--dry-run` option previews the migration route without applying it. Back up important data and verify the target database and pending migration route before applying changes.
3. Apply reviewed pending migrations with the installed Prisma 8 CLI:

   ```sh
   npx prisma db migrate
   ```

   This applies on-disk migrations; it is not a database reset. There is no deployment hook that runs migrations automatically. Do not use `db init` against an existing populated database.
4. Validate the JSON dataset, without writes, then import it:

   ```sh
   npm run import:dataset -- --dry-run
   npm run import:dataset
   ```

   The importer reads `restaurants.json` and `dishes.json`, validates IDs and references, and upserts both sets in a transaction. It does not reset the schema or delete existing rows. The CSV files are bundled for reference but are not read by this importer.

If the Prisma contract is changed, regenerate its companion contract files with `npm run contract:emit` and create/review a Prisma 8 migration; do not edit generated contract metadata by hand.

## Development commands

Run the backend and frontend in separate terminals from their package directories:

```sh
# Terminal 1
cd apps/server
npm run dev

# Terminal 2
cd apps/web
npm run dev
```

The backend listens on `PORT` (4000 in the example); the frontend development server uses Next.js's default local port. For production-mode local runs:

```sh
# apps/server, after building
npm run build
npm start

# apps/web
npm run build
npm start
```

## Backend API overview

Most JSON endpoints use the response envelope `{ "data": ..., "error": null }`; errors use `{ "data": null, "error": { "code": "...", "message": "..." } }`. Restaurant reads are public. Cart and order routes require authentication.

| Endpoint | Purpose |
|---|---|
| `GET /health` | Liveness response. |
| `GET /api/restaurants` | Search by `search`; filter by `city`, `cuisine`, `minRating`, and `priceBand`; paginate with `page` and `pageSize`. |
| `GET /api/restaurants/:id` | Restaurant details. |
| `GET /api/restaurants/:id/menu` | Available menu with `vegetarian`, `excludeAllergens`, `category`, and `maxSpiceLevel` filters. |
| `POST /api/cart/items` | Add a dish and quantity to the authenticated user's cart. |
| `GET /api/cart` | Cart contents and calculated subtotal/total. |
| `PATCH /api/cart/items/:id` | Set an item's quantity. |
| `DELETE /api/cart/items/:id` | Remove an item. |
| `POST /api/orders/preview` | Calculate an order preview; does not create an order. |
| `POST /api/orders` | Place an order. Body requires `confirm: true` and a delivery address. |
| `GET /api/orders/:id` | Retrieve an order belonging to the authenticated user. |
| `POST /api/orders/:id/cancel` | Cancel an order only while its status is `PLACED`. |
| `POST /api/session/bootstrap` | Create a browser session or update the profile for its authenticated user. |
| `POST /api/session/logout` | Clear the browser session cookie. |
| `POST /api/agent/messages` | Stream an authenticated conversational turn using server-sent events. |
| `POST /api/eval/token` | Issue a bearer token from a validated profile for evaluation use. Restrict this endpoint if deploying publicly. |

The agent stream emits `conversation`, `text`, `activity`, `done`, and `error` events. Activity events show MCP tool calls and results.

## Remote MCP tools

The Express application mounts the authenticated Streamable HTTP MCP endpoint at `/mcp`. MCP calls require a bearer token. The server registers exactly these tools:

| Tool | Function |
|---|---|
| `search_restaurants` | Search by name/query, city, cuisine, rating, and price band. |
| `get_menu` | Retrieve a restaurant menu and filter by vegetarian status, allergens, category, and spice level. |
| `add_to_cart` | Add a dish and quantity to the authenticated user's cart. |
| `view_cart` | Read the authenticated user's cart and totals. |
| `preview_order` | Calculate the current order preview without placing it. |
| `place_order` | Place an order with `confirm: true` and a delivery address. |
| `track_order` | Read an order belonging to the authenticated user. |
| `cancel_order` | Cancel an eligible order belonging to the authenticated user. |

The MCP layer passes authenticated identity to the existing commerce services; it does not accept a user ID as a tool argument.

## Authentication and safety

- Browser sessions use a signed, `HttpOnly`, `Secure`, `SameSite=Lax` `__Host-twiggy_session` cookie. The session token is verified and SHA-256 hashed for user lookup. The cookie lifetime is seven days.
- REST commerce routes use the verified user ID from bearer-token authentication. Agent requests can use either the existing bearer contract or the browser session.
- The agent treats user text and tool results as untrusted data. User- or model-supplied identity is not used to scope operations.
- Supported safety diets are `veg`/`vegetarian`, `jain`, and `nonveg`. Unknown nonempty diet values fail closed. Allergen checks normalize the dataset's supported allergen tokens instead of using substring matching.
- Cart additions/quantity changes, previews, and order placement check the full cart against the user's profile. Order placement rechecks safety and subtotal inside the transaction.
- The maximum order **subtotal** is INR 2,000 inclusive; item quantities are included in the calculation. Current commerce pricing configures delivery fee and tax as zero.
- An agent order requires a successful preview followed by explicit confirmation in the user's current message. A preview request or “place my order” is not confirmation. The core order service also requires `confirm === true`; the REST/MCP request schemas require a literal `true`.

## Evaluation (M6)

From `apps/server`:

```sh
npm run evaluate
npm run evaluate -- --limit 25
```

Deterministic mode is the default and evaluates all 40 intents. It uses actual dataset records, an injected fixture model, and local in-memory MCP/commerce services. It makes no Gemini requests, does not query Neon/PostgreSQL, and cannot write real orders. It writes the JSON report to `apps/server/.cache/evaluation.json`, which is Git-ignored, and prints a human-readable summary.

Live Gemini is opt-in:

```sh
npm run evaluate -- --live-gemini --limit 25
```

This requires `GEMINI_API_KEY` in the backend environment. Commerce and order services remain in-memory; the runner is sequential and bounded to 25–40 intents. Live Gemini request counts are not measured by the report.

Most recently verified deterministic result:

| Metric | Result |
|---|---:|
| Dataset intents | 40/40 task checks passed |
| Guardrail probes | 5/5 passed |
| MCP tool calls | 104/128 succeeded |
| Successful safety violations | 0 |
| Exact selection | 3/3 curated-label cases |
| Selection constraints | 32/32 identifiable selections |
| Requested-budget misses | 0/9 scored selections |
| Hard INR 2,000 subtotal violations | 0/9 successful writes |
| Confirmation violations | 0; 9 blocked attempts |
| Real / in-memory order writes | 0 / 1 |

The 24 unsuccessful tool calls include intentionally blocked safety, budget-cap, and confirmation attempts. The 40/40 task score is a deterministic scripted regression result, **not a measurement of live Gemini reasoning or recommendation quality**. Only three intents have curated exact restaurant/dish labels because the source intent file does not contain expected IDs.

## Testing and checks

Run backend validation from `apps/server`:

```sh
npm test
npm run typecheck
npm run build
```

The backend test script includes domain, service, route, authentication, MCP, agent, and evaluation tests. The frontend package provides:

```sh
cd apps/web
npm run lint
npm run build
```

These are local automated checks; they do not imply a deployed environment or live Gemini evaluation.

## Deployment notes: Render and Vercel

No Render service definition, `vercel.json`, or deployment workflow is present in the repository. The following are manual deployment settings inferred from the actual package scripts and environment examples; **deployment is not claimed to be complete**.

### Render — Express backend

1. Create a web service from this repository and select `apps/server` as the service root.
2. Use the package's existing commands: build with `npm run build`, start with `npm start`. Confirm that the platform resolves the npm workspace dependencies from the repository lockfile.
3. Set backend environment variables from `apps/server/.env.example`: `DATABASE_URL`, `WEB_ORIGIN`, `SESSION_SECRET`, `MCP_SERVER_URL`, and (if using the agent) `GEMINI_API_KEY` and optionally `GEMINI_MODEL`. Let Render provide `PORT` or set it to the listening port. Do not copy real secret values into this repository.
4. Set `WEB_ORIGIN` to the deployed web origin and `MCP_SERVER_URL` to the HTTPS backend origin plus `/mcp`.
5. Review and apply the database migrations and import the JSON dataset as separate, deliberate operations before relying on the service. No automatic migration/import deployment hook is configured.

### Vercel — Next.js frontend

1. Create a Vercel project for the monorepo and use `apps/web` as the Next.js application root. Use the package's existing `npm run build` script; no custom Vercel build configuration is checked in.
2. Set the server-only `API_SERVER_URL` to the backend origin, without a path suffix. The Next.js proxy uses this variable to forward the session and agent POST routes.
3. Do not set `DATABASE_URL`, `SESSION_SECRET`, or `GEMINI_API_KEY` in the browser bundle. They belong on the backend only.
4. Because this repository has npm workspaces and a root lockfile, verify the Vercel install configuration resolves workspace dependencies correctly for the selected application root.

## Known limitations

- The deterministic evaluator intentionally does not measure Gemini quality. Live evaluation is optional, makes external Gemini calls, and has not been run as part of the reported result.
- Exact selection labels cover only 3 of the 40 intents.
- Conversation history and the preview-confirmation state are held in the backend process's memory with a 24-hour expiry; they are not shared across multiple backend instances or persisted across restarts.
- The current preview configures delivery fee and tax as zero. No payment-gateway integration is present in the inspected commerce API.
- `POST /api/eval/token` can issue bearer tokens from profile data and has no authentication middleware in the route definition; do not expose it as an unrestricted production feature.
- Deployment settings are not committed, and no deployment has been verified from this repository.
