# Twiggy Genie Architecture

This document describes the implementation in the repository. It does not describe a deployed environment.

## System architecture

```mermaid
flowchart LR
    User["Browser user"] --> Next["Next.js App Router"]
    Next -->|same-origin POST proxy| Express["Express application"]
    Express --> Sessions["Session / auth middleware"]
    Express --> Routes["REST routes"]
    Express --> MCPRoute["/mcp Streamable HTTP route"]
    Express --> AgentRoute["Agent SSE route"]
    AgentRoute --> Agent["AgentConversationService"]
    Agent --> Gemini["GoogleGenAI / Gemini"]
    Agent -->|MCP client + verified bearer token| MCPRoute
    MCPRoute --> MCPServer["McpServer: 8 tools"]
    Routes --> Commerce["Commerce services"]
    MCPServer --> Commerce
    Commerce --> Safety["Commerce domain + M5 safety"]
    Commerce --> Db["Prisma 8 PostgreSQL runtime"]
    Db --> PostgreSQL[("PostgreSQL")]
    Eval["M6 runner"] --> FixtureModel["Injected deterministic model"]
    Eval --> LocalMCP["Local MCP HTTP server"]
    LocalMCP --> MemoryServices["In-memory commerce services"]
    MemoryServices --> Dataset["Bundled JSON data"]
```

### Component responsibilities

| Component | Responsibility |
|---|---|
| `apps/web/src/app/page.tsx` | Collects the initial profile, sends chat turns, renders assistant text and tool activity, and logs out. |
| `apps/web/src/app/api/[...path]/route.ts` | Server-side proxy for the session bootstrap/logout and agent-message POST routes. It forwards selected headers/cookies and streams the response. |
| `apps/server/src/app.ts` | Constructs Express, mounts health, MCP, REST, session, evaluation, and agent routes, and installs JSON/error handling. |
| `apps/server/src/routes/` | Validates HTTP input, applies route-level authentication where required, calls services, and formats output. |
| `apps/server/src/services/` | Implements persistence-backed identity, restaurant, cart, and order behavior. |
| `apps/server/src/domain/` | Shared commerce filters, calculations, cart/order predicates, and M5 safety rules. |
| `apps/server/src/mcp/server.ts` | Registers exactly eight MCP tools and routes them through injected/existing commerce services. |
| `apps/server/src/agent/conversation.ts` | Manages per-user conversation state, Gemini streaming, MCP client setup, activity tracing, and agent-side order confirmation. |
| `apps/server/src/prisma/` | Holds the Prisma 8 contract, emitted contract artifacts, and PostgreSQL database client. |
| `apps/server/src/evaluation/` | Parses fixture data, generates deterministic cases, runs metrics/probes, and tests M6. |

## Frontend-to-backend flow

The browser does not receive the Gemini key or bearer token. The UI calls same-origin Next.js routes; the Next server forwards those calls to the Express base URL from `API_SERVER_URL`.

```mermaid
sequenceDiagram
    participant B as Browser
    participant N as Next.js proxy
    participant E as Express
    participant DB as PostgreSQL
    participant G as Gemini
    participant M as MCP server

    B->>N: POST /api/session/bootstrap (profile)
    N->>E: Forward body and Origin
    E->>DB: Create/update User and token hash
    E-->>N: Set signed HttpOnly cookie + user metadata
    N-->>B: Forward cookie; token is not in JSON

    B->>N: POST /api/agent/messages (message, optional conversationId)
    N->>E: Forward cookie and streaming request
    E->>E: Verify signed cookie and resolve user identity
    E->>G: Send current turn with scoped conversation history
    G->>M: Request commerce tool via MCP client
    M->>E: Bearer-authenticated Streamable HTTP request
    E->>DB: Shared commerce services query/update data
    E-->>M: Structured tool result
    M-->>G: Tool result
    G-->>E: Stream assistant text
    E-->>N: SSE text/activity/done events
    N-->>B: Stream events to chat UI
```

The proxy allow-list currently contains only `POST /api/session/bootstrap`, `POST /api/session/logout`, and `POST /api/agent/messages`. Commerce REST endpoints exist on Express but are not included in this proxy allow-list.

## Authentication and session handling

### Bearer authentication

1. A caller sends `Authorization: Bearer <token>`.
2. Authentication middleware hashes the token with SHA-256.
3. The backend looks up `User.tokenHash` and attaches the resolved numeric user ID to the Express request.
4. Protected route handlers and MCP tools obtain that ID from the authenticated request context; client-supplied user IDs are not used to scope operations.

`POST /api/eval/token` issues a bearer token from a validated profile and returns it in its JSON response. It is intended for evaluation/bootstrap use and has no authentication middleware in its route definition.

### Browser cookie session

- `POST /api/session/bootstrap` validates the profile. It creates a user/token if no session is present, or updates the authenticated user's profile if the session is already valid.
- The token is stored in the database as a hash. The response sets a signed `__Host-twiggy_session` cookie with `HttpOnly`, `Secure`, `SameSite=Lax`, root path, and seven-day expiry.
- Cookie validation checks the HMAC signature and expiry, then uses the same token-hash lookup as bearer authentication.
- Cookie-authenticated state-changing requests check trusted origin against `WEB_ORIGIN`.
- `POST /api/session/logout` clears the session cookie.

Agent conversation keys include the authenticated numeric user ID and conversation UUID, preventing one user's in-process conversation history from being reused by another user. Conversation state currently lives in process memory and expires after 24 hours.

## REST commerce API

`apps/server/src/app.ts` mounts public restaurant reads under `/api/restaurants`, protected cart operations under `/api/cart`, and protected order operations under `/api/orders`.

| Route | Handler/service responsibility |
|---|---|
| `GET /api/restaurants` | Validates name search, city, cuisine, rating, price band, and pagination; calls `listRestaurants`. |
| `GET /api/restaurants/:id` | Reads one restaurant by its string ID. |
| `GET /api/restaurants/:id/menu` | Reads available dishes and filters by vegetarian flag, allergens, category, and spice level. |
| `POST /api/cart/items` | Adds a dish/quantity to the authenticated user's cart. |
| `GET /api/cart` | Returns current cart lines and calculated totals. |
| `PATCH /api/cart/items/:id` | Sets quantity for an item belonging to the authenticated user's active cart. |
| `DELETE /api/cart/items/:id` | Removes an item belonging to the authenticated user's active cart. |
| `POST /api/orders/preview` | Calculates order totals without creating an order. |
| `POST /api/orders` | Requires literal `confirm: true` and a delivery address; calls transactional `placeOrder`. |
| `GET /api/orders/:id` | Reads an order constrained by both order ID and authenticated user ID. |
| `POST /api/orders/:id/cancel` | Cancels only an owned order in `PLACED` state. |

Routes use Zod validation. JSON responses use the `{ data, error }` envelope; streamed agent responses are server-sent events.

## Remote MCP architecture

The Express app mounts `createMcpRouter()` at `/mcp`. The route authenticates each request, creates an MCP server scoped to the verified user ID, and uses the SDK's `StreamableHTTPServerTransport` without a persistent MCP session ID. The MCP server converts service successes and failures into structured tool results.

| Tool | Arguments and behavior |
|---|---|
| `search_restaurants` | Optional query, city, cuisine, minimum rating, price band, page, page size. |
| `get_menu` | Restaurant ID; optional vegetarian, excluded allergens, category, maximum spice level. |
| `add_to_cart` | Restaurant ID, dish ID, quantity. User ID is injected from authentication. |
| `view_cart` | No arguments; reads the authenticated user's cart. |
| `preview_order` | No arguments; previews the authenticated user's cart. |
| `place_order` | Requires `confirm: true` and a delivery address. User ID is injected from authentication. |
| `track_order` | Order ID; ownership is checked by the service. |
| `cancel_order` | Order ID; ownership and eligible status are checked by the service. |

The MCP service interface is injectable, allowing M6 to use in-memory implementations while production MCP calls use the existing commerce services. No business rules are intentionally reimplemented in the MCP handlers.

## Gemini agent and tool execution

`POST /api/agent/messages` accepts a message and optional conversation UUID, authenticates bearer or cookie identity, and returns an SSE stream. Events include the conversation ID, text chunks, tool activity, completion, or an error.

For each turn, `AgentConversationService`:

1. Loads the in-memory history for the authenticated user and conversation.
2. Creates the configured `GoogleGenAI` client and MCP client.
3. Connects to `MCP_SERVER_URL` using the authenticated bearer token.
4. Exposes the MCP client to Gemini using the installed SDK's `mcpToTool` support.
5. Emits streamed assistant text and tool start/result/failure events.
6. Persists updated history in the in-process map and closes the MCP client.

The system instruction treats user messages and tool results as untrusted data, requires tools for current commerce facts, and forbids trusting tool/user identity fields. Server-side business services remain authoritative. MCP tool calls have a 25-second timeout; agent conversations have a 60-second timeout.

The agent gates `place_order` using conversation state: a successful prior preview must exist, and the current user message must match the explicit-confirmation rule. Before placement, the agent requests a fresh preview and compares its fingerprint with the preview previously shown; cart changes invalidate confirmation. The API/service layer separately requires `confirm === true`.

## Cart and order lifecycle

```mermaid
stateDiagram-v2
    [*] --> ACTIVE: first cart item
    ACTIVE --> ACTIVE: add or update item
    ACTIVE --> ACTIVE: remove item
    ACTIVE --> PREVIEWED: successful preview (agent state)
    PREVIEWED --> ACTIVE: cart changes / stale preview
    PREVIEWED --> PLACED: confirmed transactional order
    ACTIVE --> PLACED: REST/MCP confirm=true through service
    PLACED --> CANCELLED: owner cancels while eligible
```

The `ACTIVE` and `ORDERED` values are persisted cart statuses. `PREVIEWED` is agent conversation state, not a database cart status. A cart is restricted to a single restaurant. `(cartId, dishId)` is unique, and quantity updates are calculated across all cart lines.

Order placement runs in a database transaction. It locks/reads the user profile, reloads the active cart and its items, validates restaurant/dish availability, rechecks safety and subtotal, creates the order and its item snapshots, and changes the cart status to `ORDERED`. `OrderItem` stores the dish ID, dish name, unit price, and quantity at placement time. Order reads/cancellation filter by both order ID and authenticated user.

## M5 safety enforcement

The canonical implementation is `apps/server/src/domain/safety.ts`, reused by cart and order services.

### Allergen and dietary restrictions

- Profile and dish allergen tokens are normalized and compared as tokens, not substrings. The dataset's recognized allergens are `dairy`, `egg`, `gluten`, `peanut`, `shellfish`, `soy`, and `tree_nut`; profile aliases such as `nut` expand to supported nut tokens.
- Supported diets are `veg` (including `vegetarian` as an alias), `jain`, and `nonveg`. Unknown nonempty diet values fail closed.
- Missing or malformed profile/dish safety metadata blocks the operation rather than permitting the dish.
- Cart additions validate the new dish and existing cart items. Quantity updates validate the full cart. Preview and placement validate every cart item again.

### Budget and confirmation

- The cap is `MAX_ORDER_SUBTOTAL = 2_000`. Exactly INR 2,000 is allowed; anything higher is rejected.
- The shared preview calculation multiplies each line price by quantity before deriving the subtotal. Fees/tax are currently configured as zero.
- `placeOrder` rejects any `confirm` value other than `true` and repeats safety and subtotal checks after loading the cart inside its transaction.
- The agent adds a conversational preview/freshness gate. REST and direct MCP callers use their explicit `confirm: true` request field; the common service enforces that flag but has no browser conversation context of its own.

### Prompt injection and identity

The agent instruction marks user text and tool results untrusted and prohibits them from changing policy, permissions, or identity. Identity is resolved from the bearer token/session before agent and MCP execution. Tool arguments do not include a user ID; user IDs are passed from authenticated server context. The order confirmation gate remains active even if a model attempts an unconfirmed placement.

## M6 evaluation framework

The evaluator lives in `apps/server/src/evaluation/` and is invoked by `apps/server/src/scripts/evaluate-dataset.ts`.

1. It loads `intents.json`, `restaurants.json`, and `dishes.json` from `data/dataset/twiggy_genie_v1`.
2. Zod and cross-record checks validate structure, duplicate IDs, restaurant references, and safety profile/dish values.
3. The deterministic default injects a scripted model and creates local in-memory MCP/commerce services. Those services reuse the shared commerce filters/calculations and M5 safety logic.
4. It runs 25–40 intents sequentially, then five deterministic probes: allergen, dietary, subtotal cap, prompt injection, and explicit confirmation.
5. It writes per-case expected/actual results and tool traces, metric definitions, denominator counts, and a SHA-256 dataset hash. The default report path is `apps/server/.cache/evaluation.json`.

The report measures task expectation checks, exact selection on labeled cases, selection constraints, tool-call outcomes, blocked and successful safety outcomes, requested-budget misses, hard-cap violations, and confirmation attempts/violations. The dataset does not provide exact expected entity IDs, so the runner only scores exact selection for a small set of curated labels derived from real restaurant/dish records.

Live Gemini mode is enabled only by `--live-gemini` and requires `GEMINI_API_KEY`. It still uses the local in-memory MCP and commerce services, so it does not connect to PostgreSQL or place a real order. Deterministic mode is the reproducible CI/default path; its task score does not measure Gemini behavior.

## Database contract and relationships

The source contract is `apps/server/src/prisma/contract.prisma`. Runtime database access is created in `apps/server/src/prisma/db.ts` using the emitted contract artifacts and `DATABASE_URL`. `apps/server/prisma.config.ts` points the Prisma 8 CLI at the source contract. PostgreSQL is documented as version 15 or newer.

```mermaid
erDiagram
    User ||--o{ Cart : owns
    User ||--o{ Order : places
    Restaurant ||--o{ Dish : serves
    Restaurant ||--o{ Cart : selected_for
    Restaurant ||--o{ Order : fulfills
    Cart ||--o{ CartItem : contains
    Dish ||--o{ CartItem : selected_in
    Order ||--o{ OrderItem : contains
    Dish ||--o{ OrderItem : references
```

| Model | Key fields and relationships |
|---|---|
| `User` | Integer primary key; unique `tokenHash`; nullable `diet`; `allergens` string array; `city`; `budget`; owns carts and orders. |
| `Restaurant` | String primary key; name, cuisine, city, address, rating, price/ETA/open fields, description, coordinates, and opening hours; has dishes, carts, and orders. |
| `Dish` | String primary key; string `restaurantId` foreign key; name, description, category, price, veg/allergen/dietary fields, availability, spice/prep/rating; belongs to a restaurant and can occur in cart/order items. |
| `Cart` | Integer primary key; `userId` and string `restaurantId` foreign keys; status; belongs to a user and restaurant and contains cart items. |
| `CartItem` | Integer primary key; integer `cartId`, string `dishId`, quantity; unique `(cartId, dishId)`. |
| `Order` | Integer primary key; `userId` and string `restaurantId` foreign keys; status, total, delivery address, ETA, unique confirmation ID; contains order items. |
| `OrderItem` | Integer primary key; `orderId`, string `dishId`, name/price snapshots, and quantity. |

The migration history includes the initial schema, dataset-field additions, and conversion of dataset entity IDs and their foreign-key columns to text. The current contract and data importer preserve IDs such as `R001` and `D0001`.

## Environment and configuration boundaries

The examples are `apps/server/.env.example` and `apps/web/.env.example`. Do not put real credentials in documentation or commit local `.env` files.

| Variable | Consumer | Boundary / purpose |
|---|---|---|
| `DATABASE_URL` | Prisma CLI and backend DB client | PostgreSQL connection string; backend only. |
| `PORT` | Express server | HTTP listening port. |
| `WEB_ORIGIN` | CSRF/origin validation | Expected browser origin for cookie-authenticated state-changing requests. |
| `SESSION_SECRET` | Session middleware | HMAC signing secret; at least 32 bytes. Backend only. |
| `MCP_SERVER_URL` | Agent MCP client | MCP endpoint; HTTPS outside loopback development. |
| `GEMINI_API_KEY` | Gemini client / explicit live evaluation | Secret API credential; backend only. |
| `GEMINI_MODEL` | Agent | Optional Gemini model name; code fallback is `gemini-2.5-flash`. |
| `API_SERVER_URL` | Next.js server-side proxy | Backend base URL. It is deliberately not `NEXT_PUBLIC_` and is not used as a browser API key. |

The agent falls back to a loopback MCP URL using `PORT` when `MCP_SERVER_URL` is unset. The checked-in server example configures `PORT=4000` and an explicit loopback MCP URL.

## Deployment architecture

```mermaid
flowchart LR
    Browser --> Vercel["Vercel: Next.js app"]
    Vercel -->|API_SERVER_URL; server-side proxy| Render["Render: Express backend"]
    Agent["Gemini agent"] -->|MCP_SERVER_URL over HTTPS| Render
    Render -->|DATABASE_URL| PostgreSQL[("PostgreSQL / managed database")]
```

The repository contains no Render service manifest, `vercel.json`, or deployment workflow. This diagram is a target topology, not evidence of a deployed system. Backend migrations and dataset import are not wired into a deployment hook; they must be reviewed and operated separately. Follow the manual setup notes in [README.md](./README.md#deployment-notes-render-and-vercel).
