# access-graph

[![CI](https://github.com/iwang-1/access-graph/actions/workflows/ci.yml/badge.svg)](https://github.com/iwang-1/access-graph/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)

Three small data-layer abstractions on Postgres, in TypeScript: relationship-based permissions, permission-aware content-graph traversal, and offline-first sync.

## What's inside

- **Permissions (`src/perms.ts`)** - Zanzibar-style relation tuples (`object#relation@subject`, subjects may be usersets like `group:eng#member`). A schema of rewrites (`this`, `computed`, tuple-to-userset via `parent`) gives group membership, folder inheritance and "editor implies viewer". `check()` cuts cycles with a visited set, caps depth, memoizes per call, and throws on an unknown relation instead of silently denying.
- **Content graph (`src/graph.ts`)** - recursive-CTE subtree traversal over `parent` tuples (terminates on cycles) and a permission-filtered variant that composes traversal with `check`.
- **Sync (`src/sync.ts`)** - clients edit offline into an op queue with a Lamport-style clock; the server assigns a total order, is idempotent per `op_id`, and every replica resolves each (page, field) by highest `(hlc, client_id)`, so disjoint edits merge and same-field conflicts converge identically.

API: `init` creates the tables; `write` / `remove` grant and revoke tuples; `check` answers one question and `filterAllowed` filters a list; `descendants` / `visibleSubtree` walk a folder; `Client` offers `edit`, `get` and `sync`. Set `DATABASE_URL` to use a different Postgres.

## Run the tests

```sh
docker compose up -d && npm i && npm test    # 7 vitest tests against Postgres 16 on :55433
```

## Scope and limits
Local Postgres only. Permission checks issue queries per hop (no caching layer, no zookies/consistency tokens, no benchmark numbers). Sync is last-writer-wins per field, not a text CRDT: concurrent edits inside one field lose one side. No auth/transport layer, no deletion tombstones, no production use.
