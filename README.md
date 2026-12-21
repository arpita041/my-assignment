# Work Order API

Small single-tenant REST API using Express 5, strict TypeScript, Zod, PostgreSQL (`pg`), SQL migrations, and Vitest. Each feature follows **Routes → Controllers → Services → Repositories**. SQL lives in repositories; business rules and transaction boundaries live in services. `src/app.ts` composes dependencies without starting a listener.

## Setup

Requires Node.js 22.12+ and PostgreSQL (verified with Node 25.4 and PostgreSQL 18.7).

```sh
npm ci
cp .env.example .env
createdb work_orders
createdb work_orders_test
```

Set `DATABASE_URL` and `TEST_DATABASE_URL` in `.env` to match your local PostgreSQL role and authentication settings; the example uses the `postgres` role without a password. Add your local password in `.env` if required. Set `PORT` if needed (default `3000`). Exported environment variables take precedence over `.env`. No Docker or ORM is required.

```sh
npm run migrate
npm run dev
```

Or compile and start:

```sh
npm run build
npm start
```

Run commands from the repository root. `npm run migrate` applies ordered SQL files under `src/db/migrations`, records applied filenames in `schema_migrations`, and uses a transaction-scoped advisory lock to serialize runners. The whole migration batch commits or rolls back together. Re-running is safe; applied files must not be edited. Add a new numbered migration for future changes. There are no down migrations, and migrations do not run automatically at server startup. The CLI uses `tsx` from dev dependencies; run it in the build/development environment before starting a production installation.

## API

Responses use camelCase fields and UTC timestamps. Create returns `201` and `Location`; reads and updates return `200`. Lists return `{ "data": [...], "nextCursor": "..." | null }`.

| Method | Path | Purpose |
| --- | --- | --- |
| POST | `/owners` | Create owner with required name/email |
| GET | `/owners` | List owners with cursor pagination |
| GET | `/owners/:id` | Owner detail |
| POST | `/work-orders` | Create order with title, description, priority, optional ownerId |
| GET | `/work-orders` | List/filter orders with cursor pagination |
| GET | `/work-orders/:id` | Order detail |
| PATCH | `/work-orders/:id/status` | Change status |
| PATCH | `/work-orders/:id/owner` | Assign, reassign, or unassign |
| GET | `/work-orders/:id/history` | Status history ordered by ascending version |

```sh
# Email is trimmed, lowercased, and unique regardless of input case.
curl -i -X POST http://localhost:3000/owners \
  -H 'Content-Type: application/json' \
  -d '{"name":"Alex","email":"Alex@example.com"}'

# Omit ownerId or use null to create an unassigned order.
curl -i -X POST http://localhost:3000/work-orders \
  -H 'Content-Type: application/json' \
  -d '{"title":"Repair pump","description":"Replace the leaking seal","priority":"high"}'

# Replace ORDER_ID and OWNER_ID with UUIDs from create responses.
curl http://localhost:3000/work-orders/ORDER_ID
curl -X PATCH http://localhost:3000/work-orders/ORDER_ID/status \
  -H 'Content-Type: application/json' -d '{"status":"in_progress"}'
curl -X PATCH http://localhost:3000/work-orders/ORDER_ID/owner \
  -H 'Content-Type: application/json' -d '{"ownerId":"OWNER_ID"}'
curl -X PATCH http://localhost:3000/work-orders/ORDER_ID/owner \
  -H 'Content-Type: application/json' -d '{"ownerId":null}'
curl 'http://localhost:3000/work-orders?status=open&priority=high&ownerId=unassigned&limit=20'
curl 'http://localhost:3000/work-orders?status=open&priority=high&ownerId=unassigned&limit=20&cursor=NEXT_CURSOR'
curl 'http://localhost:3000/work-orders/ORDER_ID/history?limit=20'
```

Request rules:

- `title`: trimmed, 1–200 characters; `description`: trimmed, 1–5000 characters. Both are required.
- `priority`: required, one of `low`, `medium`, `high`. These values are the phase 2 implementation assumption; there is no implicit default.
- Owner `name`: trimmed, 1–120 characters; `email`: required, validated, at most 254 characters, stored lowercase. A unique database index protects concurrent creates.
- `ownerId`: UUID or null. Create may omit it; assignment PATCH must explicitly supply it. Assignments are permitted in terminal states; assigning the existing value succeeds. Assignment changes do not create status-history entries.
- Status starts at `open`. Allowed transitions: `open → in_progress | cancelled`; `in_progress → completed | cancelled`. `completed` and `cancelled` are terminal. All repeated status assignments return `409`.
- Unknown body/query fields, unsupported enum values, invalid UUIDs, invalid JSON, and invalid cursors return `400` with field-level `VALIDATION_ERROR` details for schema and cursor errors. Malformed JSON and oversized bodies return `400 INVALID_BODY` with a readable message. JSON body size is limited to 32 KB.

Pagination uses `limit` (default 20, range 1–100) and `cursor`. Orders and owners sort by `created_at DESC, id DESC`; exact microseconds are preserved. Order filters are optional `status`, `priority`, and `ownerId` (UUID or `unassigned`). Omitting `ownerId` includes all orders. All filters combine with AND. Cursors are versioned and bound to normalized filters, endpoint, and sort order; keep filters unchanged on subsequent pages. `limit` may change. History cursors are bound to their work order and use ascending status version.

Errors have the form:

```json
{"error":{"code":"INVALID_TRANSITION","message":"Cannot transition from open to completed"}}
```

`400` means invalid request; `404` means missing directly addressed record; `409` means invalid status transition, duplicate email, or a nonexistent owner referenced by a write. Unexpected database/internal errors return a generic `500`. A generated `X-Request-Id` header supports correlation with internal error logs; SQL and stack traces are not sent to clients.

## Integrity and concurrency

Foreign keys protect references; checks protect required text, allowed statuses/priorities, history transition pairs and versions. Creating an order and its initial history is atomic. Status changes lock the current row with `SELECT ... FOR UPDATE`, validate against the locked status, then update status/version and insert history using the same transaction client. Failures roll back; clients are always released (or discarded on rollback failure).

Assignment updates write only assignment/timestamp columns, so simultaneous status and assignment writes preserve both changes. Concurrent assignments use last-write-wins. Ordinary row constraints cannot ensure cross-table history continuity: application transactions enforce that invariant. Other database writers must follow the same protocol.

## Verification

```sh
npm run typecheck
npm run build
npm run test:unit
npm run test:integration
npm test
```

Tests read `TEST_DATABASE_URL` from the environment or `.env`. Full/integration tests intentionally fail if it is missing; unit tests need no database. Use a dedicated test database whose role can create/drop schemas. Each integration run creates a random isolated schema, applies migrations, exercises HTTP through a temporary localhost listener, truncates its own tables between tests, and drops its schema afterward. Existing application tables are not touched.

Coverage includes all 16 status-transition pairs; HTTP successes and validation failures; missing records; assignment; email normalization and concurrent uniqueness; database checks/FKs; rollback after history failure; client release/commit/rollback handling; concurrent status and assignment updates; deterministic cursor traversal with tied/microsecond timestamps; all active filters; cursor mismatches; and idempotent/failed migrations. Validation tests assert readable field messages, exact paths for unexpected fields and cursor errors, and the exact 32 KB body boundary.

Verified commands in this workspace (temporary PostgreSQL server on localhost port 55432):

| Exact command | Result |
| --- | --- |
| `DATABASE_URL=postgresql://postgres@127.0.0.1:55432/work_orders npm run migrate` | Passed; initial migration applied |
| `npm run typecheck` | Passed |
| `npm run build` | Passed |
| `npm run test:unit` | Passed: 77 tests |
| `TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:55432/work_orders_test npm run test:integration` | Passed: 27 integration tests as part of the full suite |
| `TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:55432/work_orders_test npm test` | Passed: 104 tests across 5 files |

Initial sandbox-only installation/network and database attempts were blocked by the environment; rerunning with approved network/local database access succeeded. The first restricted-delete test expected only `23503`; it now accepts PostgreSQL's `23503` or `23001`, since both indicate the expected restriction.

## Assumptions and limitations

- Single tenant; no authentication, authorization, deletion, reopening, search, general editing, email updates, or actor attribution.
- Owners are simple named contacts. Names/titles are not unique. No due dates, attachments, external work-order numbers, or assignment audit log.
- Pagination is deterministic but is not a cross-request snapshot: concurrent changes can alter filtered membership. No total counts or arbitrary sorting. Cursors encode navigation context and are not authorization tokens.
- SQL migrations and business rules must remain aligned; direct database writes can bypass service-enforced history continuity. History is append-only through the API.
- Indexes cover global/owner listing and history; status/priority-leading indexes are deferred until query plans justify them. Migration rollback means transactional failure recovery; reversing an applied migration requires a new migration.
