# Atlassian Forge Agent & 2026 Context Stack — Ground-Truth Technical Reference

> **Verification Sources:** Locally inspected `@forge/cli@16.1.0` (bundling `@forge/manifest@13.10.0` & `@forge/bundler`), official Atlassian Developer Docs, `github.com/atlassian/forge-skills`, and cited Dec 2026 Atlassian Developer Community field reports. *(Note: npm registry already publishes `@forge/cli@16.2.0`; keep local CLI current before final deployment.)*

---

## 1. Clearing Up Terminology ("Forge Agent" vs Developer Tooling)

| Term | What It Actually Is in Dec 2026 | Counts for Bonus? |
| --- | --- | --- |
| **Forge Rovo Agent / "Forge Agent"** | Runtime native AI teammate defined in `manifest.yml` (`rovo:agent` + `action`, optionally with `rovo:skill`) | ✅ **Best Agents** |
| **Forge Remote Agent** | Externally hosted A2A 1.0 agent bridged into Jira via `rovo:agentConnector` | ✅ **Best Agents** |
| **`rovo:mcp` Module** | Exposes your Forge `action` modules as hosted MCP tools (`https://mcp.atlassian.com/forge/<app-uuid>`) | ✅ **Best App with Atlassian MCP** |
| **Teamwork Graph API / `graph:connector`** | Read curated/persisted graph relationships (`requestTeamworkGraph`) or ingest external/app records (`@forge/teamwork-graph`) | ✅ **Best Teamwork Graph Integration** |
| **Forge MCP Server** (`https://mcp.atlassian.com/v1/forge/mcp`) | Public Atlassian developer-docs MCP for coding agents (**wired into this T3 project**) | ❌ Dev tooling only |
| **ADS MCP Server** (`https://mcp.atlassian.com/v1/ads/public/mcp`) | Public Atlassian Design System MCP for UI components (**wired into this T3 project**) | ❌ Dev tooling only |
| **Atlassian Rovo MCP Server** (`https://mcp.atlassian.com/v2/mcp`) | Atlassian's hosted MCP for external AI clients to read/write Atlassian sites | ❌ Consuming it alone does not qualify |
| **Forge AI Plugin / `forge skills`** | 7 official Atlassian skills (`github.com/atlassian/forge-skills`) installed via `forge skills install` | ❌ Dev tooling only |

---

## 2. Capability Status & 6-Day Verdict Matrix (Dec 2026)

| Capability | Published Platform Status | Package / Reference | 6-Day Verdict |
| --- | --- | --- | --- |
| `rovo:agent` + `action` | **GA** | `@forge/api` | **Core** — $0 developer LLM token cost (uses site Rovo) |
| `rovo:skill` | **Preview** *(production-deployable)* | Manifest + `skills/<name>/SKILL.md` | **Strong** when encoding a genuine reusable procedure |
| `rovo:mcp` | **Preview** *(prod-deployable, external OAuth 2.1 live)* | Manifest module (no external server needed) | **Strong** — zero-infra MCP server exposing existing actions |
| Teamwork Graph **Consumption API** | **Preview** *(since Oct 15, 2026 — no EAP gate)* | `api.asUser().requestTeamworkGraph` / `@forge/bridge` | **Strong if bounded** — test immediately; never treat empty graph as absence |
| Teamwork Graph **Ingestion (`graph:connector`)** | **GA** | `@forge/teamwork-graph` | Use only if proprietary/external record ingestion is central |
| `rovo:agentConnector` (A2A 1.0) | **Production-supported** *(push notifications Dec 9)* | External remote service + JSON-RPC 2.0 | **Avoid unless async Jira assignment IS the product** — breaks Runs on Atlassian; rejects Forge Containers |
| Forge KVS | **GA** | `@forge/kvs` *(requires `storage:app` scope)* | **Default storage** when persistence is needed (`kvs.get` strongly consistent; `kvs.query` eventually consistent; 240 KiB/value) |
| Forge SQL (TiDB MySQL) | **GA** | `@forge/sql` (`sql` module) | Use only when relational joins/temporal queries genuinely help (1 module/app; no FKs; major version bump) |
| Forge LLMs (`@forge/llm`) | **GA** *(paid — **0 free tokens**)* | `@forge/llm` (`llm` module) | **Caution** — billed to developer with no Codegeist credits; prefer deterministic compute + Rovo |
| Forge Containers (`services`) | **Preview** *(paid reserved capacity, 0 free tier)* | Docker container + sidecar proxy | **Avoid for 6-day build** — paid idle capacity; rejected for `rovo:agentConnector` |
| UI Kit / Custom UI | **GA** | `@forge/react` / `@forge/bridge` | Native UI Kit entry point + targeted Custom UI (`Frame`) only where visual differentiation matters |
| Programmatic Rovo Agent API (RFC-159) | **Proposed RFC** | N/A | **Do not depend on it** (`rovo.open()` opens chat UI only; does not return inference to backend) |

---

## 3. Exact Manifest Contracts & Hard Gotchas (Schema vs Docs vs Production)

### A. Runtime & Local CLI Version
- **Published Forge Execution Runtimes:** `nodejs22.x`, `nodejs24.x`, `nodejs26.x` ([Node.js runtime docs](https://developer.atlassian.com/platform/forge/function-reference/nodejs-runtime/)). *(Note: `nodejs20.x` still appears in bundled `@forge/manifest@13.10.0` schema enum but is end-of-life — use `nodejs24.x`.)*
- **Local CLI Engine Constraint:** `@forge/cli@16.1.0` requires local Node `^22.23.4 || ^24.22.1 || >=26.12.1`. Pin via `.nvmrc` (`24.22.3`) and run through `./scripts/forge-env.sh`.
- **Bundler TypeScript Requirement:** Forge's Webpack `ts-loader` requires `noEmit` to **NOT** be enabled in `app/tsconfig.json` (setting `noEmit: true` causes `Error: TypeScript emitted no output for .../app/src/index.ts`). Keep `--noEmit` solely in `npm run app:typecheck` (`tsc --noEmit`) and verify with `npm run app:check:bundle`.

### B. `rovo:agent` & `action`
- `rovo:agent`: required `key`, `name` (**≤ 30 chars**), `prompt`; optional `description`, `icon`, `followUpPrompt`, `conversationStarters` (**≤ 85 chars** each), `actions`, `skills`.
- `action`: required `key`, `function` (or `endpoint`), `description`, `actionVerb` (`GET | CREATE | UPDATE | DELETE | TRIGGER`) or `actionType`; `inputs` supports primitives (`string | integer | number | boolean`, max 10 properties).
- **Critical Gotchas:**
  - Rovo agents invoked via **Jira Automation rules will NOT invoke non-GET actions**.
  - Action payload limit is **5 MB**.
  - Never silently elevate failed `asUser()` calls to `asApp()`.
- **Multi-Product Compatibility:** To span Jira + Confluence on one site, declare `app.compatibility` (`jira: { required: true }`, `confluence: { required: false }`).
- **UI → Rovo Bridge:** `@forge/bridge` provides `rovo.isEnabled()` and `rovo.open({ type: 'forge', agentName, agentKey, prompt })`.

### C. `rovo:skill` *(Preview — Production Deployable)*
- Directory contract: `skills/<dir>/SKILL.md` (plus optional `references/*.md`), max 100 MB uncompressed.
- **Manifest Field Hygiene:** Do **not** set `name:` at the `manifest.yml` `rovo:skill` level — bundled `@forge/manifest@13.10.0` marks it as an internal field populated from `SKILL.md` frontmatter.
- **Frontmatter Rules:**
  - `name` must match the parent directory name (lowercase letters, digits, single hyphens). Installed `@forge/manifest@13.10.0` permits up to 64 chars, while published Atlassian docs mandate **≤ 55 chars** for forward-compatible app-tag prefixing — always stay ≤ 55 chars.
  - `allowed-tools` (when present) must include all declared `dependencies.tools`.
- Preview limits: no skill-to-skill dependencies; no executable script sources; `dependencies.tools` must reference `action` modules in the same app.
- Always attach skills explicitly to your `rovo:agent` AND expose actions via `rovo:mcp` for custom Rovo Studio agents (global Rovo Chat auto-discovery is not guaranteed).

### D. `rovo:mcp` *(Preview — Production & External Client Live)*
- Max **1** `rovo:mcp` module per app; `name` ≤ 30 chars; `tools` 1–50 unique `action` keys (≤ 64 chars each).
- **External MCP Endpoint:** `https://mcp.atlassian.com/forge/<app-uuid>` (OAuth 2.1 consent flow, field-confirmed Dec 14 in MCP Inspector).
- **Mandatory Admin Setup + Consent Workaround:**
  1. Enable per-app exposure: `Atlassian Administration → Apps → Sites → <site> → Connected apps → <app> → Details → Tools → Expose tools to MCP-compatible apps`.
  2. **Known `asUser()` Consent Hazard:** `tools/list` can succeed while `tools/call` fails with unauthenticated consent errors (especially with multi-product scopes). **Atlassian-confirmed workaround ([community thread](https://community.developer.atlassian.com/t/forge-rovo-asuser-tools-always-return-mcp-unauthenticated-user-consent-required-consent-does-not-persist/104088)):** invoke the shared action once from native Rovo Chat as the same user to establish persisted user consent, then retry external MCP `tools/call`.
- **Jan 5, 2027 `app.rovo` Metadata Requirement (CRITICAL Nuance):**
  - Published docs ([rovo:skill](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-skill/), [manifest metadata](https://developer.atlassian.com/platform/forge/manifest-reference/#rovo)) mandate `app.rovo` (`tag` ≤ 8 chars, `description` ≤ 100 chars, `keywords` ≤ 50 chars combined) starting **January 5, 2027**.
  - **Observed CLI Schema Mismatch:** Bundled `@forge/manifest@13.10.0` (in CLI 16.1.0) rejects `app.rovo` during standalone local JSON schema validation, **HOWEVER** Forge's authenticated CLI linter runs `.withoutSchemaValidation()` alongside server-side predeployment validation, and a [Dec 15 field report](https://community.developer.atlassian.com/t/forge-manifest-schema-has-no-app-rovo-but-the-cli-now-asks-for-it/104841) confirms CLI 16.1.0 successfully deploys a manifest containing `app.rovo`!
  - **Action:** Do **not** treat our offline schema validator as deployment authority for `app.rovo`. Test `app.rovo` directly via authenticated `npm run app:lint` and `npm run app:deploy` once logged in (our offline `scripts/validate-manifest.mjs` explicitly surfaces this known schema lag as a warning without hiding unrelated errors).

### E. `rovo:agentConnector` *(Remote A2A 1.0)*
- Jira-only; requires external remote service (`remotes:` + `endpoint:`) speaking A2A 1.0 over JSON-RPC 2.0 (55s sync / 900s SSE / 60m async push notification added Dec 9).
- **Dec 3 Field Report:** Forge Container endpoints are rejected (`Agent2Agent protocol requires remote endpoints`), and external remotes disqualify **Runs on Atlassian**. Skip unless async Jira work-item assignment is the defining product interaction.

### F. Teamwork Graph Consumption API *(Preview — Live Since Oct 15, 2026)*
- **Access:** `api.asUser().requestTeamworkGraph(query, variables)` (`@forge/api`) or `requestTeamworkGraph(query, variables)` (`@forge/bridge`). (`api.asApp()` is not supported.)
- **Granular Read-Only Scopes:** `read:graph:<object>:<product>` (e.g., `read:graph:user:atlassian`, `read:graph:team:atlassian`, `read:graph:issue:jira`, `read:graph:page:confluence`). Request scopes for **all intermediate traversal objects**. Legacy `read:graph:jira` is deprecated.
- **Confirmed Curated Queries (no registration needed):**
  `jiraWorkItemHierarchy`, `jiraWorkItemDevelopmentArtifacts`, `jiraWorkItemGoals`, `jiraWorkItemComments`, `jiraSpaceWorkItems`, `atlassianUserInTeams`, `atlassianTeamMembers`, `spacesByAtlassianTeam`, `atlassianTeamsBySpace`, `confluencePageContributors`, `confluencePageOwners`, `confluencePageLinkedConfluencePages`, `atlassianUserWorkItems`, `atlassianUserContent`, `atlassianUserLinkedLoomVideos`.
- **CRITICAL Completeness & Visibility Constraint:**
  - **Teamwork Graph CANNOT distinguish true absence from incomplete visibility.** Atlassian documents that missing intermediate scopes can silently produce empty traversals, and user permissions, indexing delays, and permission-filtered pagination can independently yield incomplete results ([TWG API docs](https://developer.atlassian.com/platform/teamwork-graph/call-the-teamwork-graph-api/)).
  - **Mandatory Engineering Rule:** Never infer "ready / cleared / zero consumers / unaffected" solely from empty graph edges! Anchor calculations on an **explicit bounded inventory**, exhaust pagination cursors, and model **`UNKNOWN / INCOMPLETE EVIDENCE`** as a first-class output state.
- **Additional Dec 2026 Field Failure Modes:**
  1. **Seeded Demo Data Missing Graph Edges (Nov 16 & Dec 15 field reports):** Pre-seeded demo Jira issues often lack TWG edges while newly created Jira/Confluence items index within minutes; `atlassianUserInTeams` also returned edges whose nodes 403'd. → Ship an explicit user-triggered **"Create Example Workspace" + "Cleanup"** flow (Atlassian-approved Dec 9).
  2. **Company-Prefixed Operation Names:** Always name GraphQL queries with a prefix (e.g., `query myapp_issueHierarchy(...)`) and inspect `errors` in JSON, not merely HTTP 200.
  3. **TWG Over External MCP Caution:** Atlassian's TWG limitations discourage leaking TWG data outside Atlassian. Keep TWG graph enrichment inside native Atlassian UI / Rovo flows, and expose independently authorized, app-owned domain computations over `rovo:mcp`.

### G. Teamwork Graph Ingestion (`graph:connector` — GA)
- Requires installation on a **Jira site**; supports 28 object types (`atlassian:document`, `atlassian:work-item`, `atlassian:deployment`, `atlassian:test-run`, etc.).
- **Critical Rules (from official `atlassian/forge-skills` `forge-connector`):**
  - Import `{ graph }` from `@forge/teamwork-graph`, call `graph.setObjects({ objects, connectionId })`, and inspect `results.rejected`.
  - Handler arguments arrive directly (`request.configProperties`, NOT `event.payload.config`).
  - Use `@forge/kvs` (requires `storage:app` scope; do NOT use deprecated `@forge/storage`).
  - Use orchestration (`scheduleOrUpdateTask` / `scheduleChildTask` + `taskRunner`) with UUID `taskId`; persist `TaskInfo` in KVS before scheduling and set `completed: true` (never delete); check `if (response.error)` (success returns `{ status: 'ACCEPTED' }`).
  - **Domain Prohibition:** Never ingest email, calendar, meeting recordings, HRIS, regulated financial/health data, or GDPR special-category PII via `graph:connector`.

### H. Storage Scopes Hygiene
- Only add `storage:app` to `permissions.scopes` once `@forge/kvs` is actually imported and called. Keep scopes minimal until needed to avoid unnecessary consent prompts and major version bumps.

---

## 4. Shared "One Engine, Multiple Surfaces" Pattern

```text
Jira / Confluence / App-Owned Bounded Inventory (@forge/kvs or @forge/sql)
                               │
         Context & Permission Adapters (+ optional Teamwork Graph)
                               │
          Deterministic Domain Computation Engine (pure TS)
                               │
       Typed Evidence + Explicit UNKNOWN/INCOMPLETE Handling + Proposed Action
                               │
                      Shared Forge Actions
                   ╱           │            ╲
            Native UI     Rovo Agent      rovo:mcp
          (UI Kit/Frame) (+ rovo:skill)  (External & Studio)
```
Build the core deterministic engine and **one** primary bonus surface first; add secondary surfaces only when they share the exact same domain actions cleanly.
