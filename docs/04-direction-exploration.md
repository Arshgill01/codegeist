# Codegeist 2026 — Strategic Direction Exploration (Pre-Lock Framework)

> **Status:** Open exploration — intentionally **NOT** locked into a single idea yet.
> **Synthesized From:** Primary Codegeist 2026 research + independent deep research & full-repo adversarial review by **GPT-6.3 Astra (Devin)** (Dec 16, 2026).
> **Deadline:** December 22, 2026, 12:00 PM PST (6 days remaining).

---

## 1. The Winning Strategy: Minimum Focused Core + One Aligned Bonus

### Key Rule & Platform Realities
1. **Max Payout Per Submission:** 1 Main Grand Prize ($15k / $8k / $5k + Team 2027 tickets) + **1 Bonus Prize ($1.5k)** = **$16,500 max cash** per submission.
2. **Dec 15 Devpost Form Reality:** Entrants report the live submission form allows choosing **only ONE Bonus Prize** (organizers may reassign, but automatic cross-consideration across multiple bonuses is not established).
3. **Judging Tiebreaker #1 = Technological Implementation (20%):** Genuine, working, non-trivial implementation with live recomputation — explicitly not a shallow wrapper or single hardcoded demo path.
4. **Scope Discipline (Anti-Sprawl Rule):** Do **not** mandate every Forge surface (UI Kit + Custom UI + Agent + Skill + MCP + TWG + Marketplace) regardless of product need. Commit to:
   - **One Minimum Working Product (MWP):** Real deterministic domain computation + native Jira/Confluence workflow + visible state change + live counterexample.
   - **One Mandatory Primary Bonus Integration:** Deep, undeniable execution of our nominated bonus (`rovo:mcp`, `Teamwork Graph`, `Best Agents`, or `Marketplace`).
   - **Optional Secondary Surfaces:** Add only if they cleanly reuse the exact same Forge `action`s with low friction and strengthen the demo.

---

## 2. Bonus Category Risk vs Leverage Matrix (6-Day Reality)

> *Note: No public submission-count denominators exist for Codegeist 2026 bonus categories or main tracks. Treat any competition-density intuition as a hypothesis — rank choices primarily on differentiated computation, reproducibility on a fresh judge demo site, and 6-day risk.*

| Bonus Category (6 Winners × $1,500) | 6-Day Effort | Execution Risk | Best Fit When... |
| --- | --- | --- | --- |
| **Best App with Atlassian MCP (`rovo:mcp`)** | Low–Medium *(reuses Forge `action`s; zero external server)* | Medium *(admin exposure toggle + native Rovo Chat consent workaround; test real Jira `tools/call`)* | External agents gain a **deterministic domain computation** they cannot get from stock Jira MCP |
| **Best Agents (`rovo:agent` + `action` ± `rovo:skill`)** | Low–Medium *($0 developer LLM token cost on demo site)* | Low once demo site works *(bar for differentiation is high)* | Agent invokes domain tools, handles missing info, and produces a reviewable artifact/operation (not prose narration) |
| **Best Apps with Teamwork Graph Integration** | Medium *(curated read queries are Preview, no EAP)* | Medium–High *(missing edges in seeded data; incomplete-visibility trap → requires explicit bounded inventory + `UNKNOWN/INCOMPLETE` state + practice-workspace seeder)* | Multi-hop graph relationships **materially alter a computed verdict** without falsely equating empty edges with clearance |
| **Best Marketplace Published App** | Medium–High *(review ticket qualifies; approval takes 10–15 business days)* | **High** *(submitting disables judge install-link sharing; dual-app-ID contest eligibility is **unconfirmed**)* | Deprioritize unless actively pursuing public Marketplace publication AND organizers confirm dual-ID judging rules |

---

## 3. Five Collision-Checked Direction Territories (With Hard Decision Gates)

> **Already Eliminated:**
> - Generic ADR / decision-drift checker — live Codegeist 2026 competitor **[Precedent](https://community.developer.atlassian.com/t/precedent-check-jira-issues-rovo-chats-and-coding-agents-against-your-teams-adrs-codegeist-2026/104238)** already covers Confluence ADR vs Jira conflicts with `rovo:agent`, `rovo:skill`, and 4 `rovo:mcp` tools.

### How We Will Rank & Pick Among Territories
Rank on six concrete dimensions — not unverified category-crowding guesses:
1. **Demonstrated real-world pain** (clear buyer & consequence within 20 seconds).
2. **Differentiated computation** (something a native Rovo Studio prompt cannot reliably compute).
3. **Credible data availability** on a fresh judge demo site (including practice-workspace seed + cleanup).
4. **6-day implementation effort** for an end-to-end working loop.
5. **Judge reproducibility** (zero brittle setup; clean error/missing-scope UX).
6. **Sharpness of the counterexample** (changing one live input flips or qualifies the verdict).

---

### Territory 1 — API / Contract Retirement & Consumer Migration Proof *(Software Teams)*
- **Primary Bonus Fit:** Best App with Atlassian MCP *(optional TWG enrichment)*
- **Core Mechanism:** Bounded consumer inventory + versioned migration evidence state machine (grounded in **RFC 9745 `Deprecation`** & **RFC 8594 `Sunset`** signaling semantics).
- **What Makes It Distinct:** Goes beyond deprecation announcements (*What's New for Jira*) and retirement date tracking — tracks whether each registered consumer has independently verifiable migration proof, flipping sunset readiness back to `BLOCKED` or `UNKNOWN / INCOMPLETE EVIDENCE` when a consumer rolls back or evidence expires.
- **Mandatory Decision Gate (Must Pass Before Selecting):**
  - ⚠️ **Live Competitor Check:** Live Codegeist 2026 entrant **[Modelpin](https://community.developer.atlassian.com/t/feedback-wanted-modelpin-codegeist-2026-turns-ai-model-shutdown-dates-into-jira-work-items/104697)** already turns retirement/shutdown dates into Jira migration tasks. To pick Territory 1, we must clearly demonstrate **independently verifiable consumer migration evidence + rollback invalidation** that Modelpin does not do — and **never** treat empty TWG edges as proof that zero consumers remain (always enforce explicit bounded consumer inventory + `UNKNOWN / INCOMPLETE EVIDENCE` when graph visibility is incomplete).

---

### Territory 2 — Selective Approval Invalidation on Procurement / Bid Amendments *(Business Teams — Top Risk-Adjusted Business Candidate)*
- **Primary Bonus Fit:** Best Agents *(or Best App with Atlassian MCP)*
- **Core Mechanism:** Versioned clause identity graph linking structured bid/solicitation requirements → response sections → evidence → internal sign-offs. Comparing v1 vs v2 computes **selective invalidation**: preserves untouched approvals, invalidates *only* impacted internal sign-offs, and proposes reopened Jira review tasks + acknowledgment items.
- **Why It's Strongest Risk-Adjusted:**
  - Completely distinct from RFP answer generators (*Questionnaire Drafter*, *SwiftServ*).
  - **100% deterministic and self-contained** on Jira + Confluence (no dependency on flaky seeded TWG dev-artifact edges!).
  - Crystal-clear live counterexample: an editorial typo keeps all 12 approvals green; a substantive clause revision invalidates 3 exact approvals and proposes targeted Jira reopen operations; external drafting agents query `get_active_clause_constraints` via `rovo:mcp` so they stop drafting against superseded requirements.
- **Mandatory Decision Gate (Must Pass Before Selecting):**
  - Restrict to **one concrete procurement workflow** (e.g., structured Confluence bid/solicitation spec or invitation-for-bids amendment table; note **FAR 52.214-3** specifically governs Invitations for Bids, not every RFP/commercial contract).
  - Do **not** build arbitrary PDF parsing in 6 days, and explicitly distinguish **amendment acknowledgment** from **human-approved materiality & internal sign-off invalidation** (never claim legal certification).

---

### Territory 3 — Retrospective Out-of-Tolerance (OOT) Calibration Impact & Lot Traceability *(Specialized Industries — High Upside, Conditional)*
- **Primary Bonus Fit:** Best Apps with Teamwork Graph Integration *(or Best Agents)*
- **Core Mechanism:** Temporal interval join (`last_known_good_cal` → `oot_discovery`) × bounded instrument-usage ledger × linked downstream Jira work/lots — outputting the exact inclusion reason for every suspect lot and distinguishing verified, suspect, and `UNKNOWN / INCOMPLETE EVIDENCE` records (grounded in **NASA KNPR 8730.1 §§2.4.5 & 2.7** and **NIST Handbook 145**).
- **Distinct From Existing Apps:** *Quality Events for Jira* handles broad CAPA/nonconformity workflows; this targets the specific retrospective equipment-use interval and evidence-lineage calculation.
- **Mandatory Decision Gate (Must Pass Before Selecting):**
  - **Do NOT auto-clear suspect lots from a second gauge reading** — NASA/metrology standards require documented engineering impact evaluation and authorized human disposition. Keep affected records preserved until an authorized reviewer records a disposition decision, and demonstrate `UNKNOWN / INCOMPLETE EVIDENCE` when calibration/usage records or graph edges are missing.
  - Prove TWG completeness/pagination behavior on a provisioned demo site before committing to TWG as the primary bonus.

---

### Territory 4 — Cumulative Light-Exposure Budgeting & Counterfactual Exhibition Planner *(Specialized Industries — Top Visually Differentiated Candidate)*
- **Primary Bonus Fit:** Best App with Atlassian MCP *(or Best Agents)*
- **Core Mechanism:** Exact cumulative illuminance × illuminated-hours ledger (grounded in [Canadian Conservation Institute](https://www.canada.ca/en/conservation-institute/services/agents-deterioration/light.html) exposure dose guidance) + interactive counterfactual schedule simulator (compare dimming lux, shortening illuminated gallery hours, or rotating an alternate collection object) synced to Jira exhibition tasks & Confluence conservation policies.
- **Why It's Visually Unforgettable:**
  - Zero overlap with generic enterprise chat slop; immediately legible in 20 seconds; Custom UI exposure timeline + counterfactual comparison shines on **Design (20%)** and **Innovation (20%)**.
  - `rovo:mcp` gives agents deterministic dose/rotation simulation instead of unreliable prompt arithmetic.
  - Self-contained data model (zero dependency on unpredictable TWG seeded data).
- **Mandatory Decision Gate (Must Pass Before Selecting):**
  - Explicitly model **institution-configured exposure budgets**, **actual illuminated gallery schedules** (not raw calendar days), **prior historical dose**, and **independently verified rotation feasibility** (e.g., object availability/conservation hold) — never claim lux-hours alone universally predict photochemical damage or invent universal conservation thresholds.

---

### Territory 5 — Bounded Agent Context Contracts & Advisory Scope Coordination *(Software Teams)*
- **Primary Bonus Fit:** Best App with Atlassian MCP
- **Core Mechanism:** Generates bounded Context Contracts on Jira issues with declared scope claims, TTL expiry, and structured handoff receipts over `rovo:mcp`.
- **Mandatory Decision Gate (Must Pass Before Selecting):**
  - MCP participation is voluntary — a cooperating agent's lease cannot physically block a non-participating agent from editing files, and eventually consistent `kvs.query()` cannot safely arbitrate simultaneous lock claims. To select Territory 5, either implement atomic conflict detection (e.g., strongly consistent key-level `kvs.transact()` / Forge SQL unique constraint + a real enforcement point like a CI/merge check) or explicitly position it as **advisory coordination & provenance auditing**.

---

## 4. Six-Day Execution Cadence (Dec 16 → Dec 22, 12:00 PM PST)

| Day | Objective | Hard Exit Gate |
| --- | --- | --- |
| **Dec 16 (Today)** | Auth Forge CLI, provision enterprise demo site (`forge site provision`), deploy & verify starter app (`rovo:agent` + `rovo:skill` + `rovo:mcp` real Jira `tools/call`). Time-box a 45-min minimal TWG probe (separate branch/spike) **only if** considering a TWG-dependent territory. | Live verified Rovo Chat action + external MCP Jira `tools/call` (+ TWG probe verdict if needed) |
| **Dec 17** | Lock ONE direction, ONE Main Track, and ONE Primary Bonus (passing its decision gate above). Build pure TypeScript deterministic engine + unit tests (including counterexample & `UNKNOWN/INCOMPLETE` cases). | Pure TS domain engine + tests passing |
| **Dec 18–19** | Build complete operational loop: Native UI + shared Forge actions + primary bonus integration + user-triggered "Create Example Workspace" & "Cleanup" flow. Add optional secondary surfaces only if low-friction. | Full live end-to-end loop on demo site (no mocks, real recomputation) |
| **Dec 20** | **Production Release & Clean-Install Gate:** `npm run app:deploy:prod` → Developer Console → Distribution → **Sharing** (external, NOT org-only) → test fresh installation on an independent site/account covering empty state, missing permissions, changed inputs, cleanup, `forge eligibility`, and real MCP `tools/call`. | Verified working production Sharing link on fresh install |
| **Dec 21** | Code freeze; test `app.rovo` metadata via authenticated lint/deploy; record tight **< 4:45 public YouTube demo video**; write Devpost submission; **submit on Devpost 24h early**. | Complete submission live |
| **Dec 22 (before 12:00 PM PST)** | Contingency buffer ONLY — verify install link, video playback, and app stability. Zero last-minute refactors. | Ready for Jan 5–Feb 3 judging |

---

## 5. Decisions to Align On Next

1. **Direction Pick:** Between Astra 6.3's two highest-conviction risk-adjusted options — **Territory 2 (Selective Bid/Solicitation Amendment Approval Invalidation — Business Teams)** and **Territory 4 (Light-Exposure Budgeting & Counterfactual Exhibition Planner — Specialized Industries)** — or conditional **Territory 3 (OOT Calibration Impact)** / **Territory 1 (API Consumer Migration Proof)** / another domain you know deeply: which direction feels sharpest and most authentic to build?
2. **Primary Bonus Nomination:** Which ONE bonus category should we optimize as our primary Devpost nomination (`Best App with Atlassian MCP`, `Best Agents`, or `Best Apps with Teamwork Graph Integration`)?
3. **Marketplace Bonus:** Confirm whether to **deprioritize** Marketplace bonus (recommended given 6-day timeline + unconfirmed dual-app-ID contest eligibility) unless you specifically want public Marketplace distribution.
4. **Forge Auth:** Ready to run `forge login` + `forge site provision` so we can execute Day 1's live platform verification today?
