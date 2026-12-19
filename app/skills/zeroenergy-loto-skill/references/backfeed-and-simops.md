# Multi-Hop Backfeed Witnesses, Reference Patterns, SIMOPS Matrix & Redaction

Use this reference to explain multi-hop backfeed witnesses, safe counterfactual restoration alternatives, SIMOPS spatial-temporal scheduling rules, and permission-redacted blocking results.

## 1. Interpreting Multi-Hop Backfeed Witnesses

ZeroEnergy evaluates typed **port-level** graphs (`nodeId:portId`) so electrical power and pressurized fluid never falsely cross inside dual-carrier equipment (such as CDU pump `P-201`, which has both 480V electrical ports and pressurized glycol ports).

- **Physical Hop Weighting (0–1 Shortest Path):** Inter-equipment physical conduits have weight `1`; internal equipment transfers have weight `0`. Witnesses minimize `(physicalHops, totalArcs)` deterministically and project onto equipment IDs (e.g., `UPS-B -> TB-1 -> BA -> P-201`, exactly **3 physical hops**).
- **Source-Set Addition Detection:** Counterfactual switching (`simulate-switch-action`) checks not only newly energized ports (`Delta+`), but also new primary source feeds reaching already-energized buses, recharged residual accumulators (`residualsRecharged`), and active `GroupLockbox` padlock conflicts (`conflictingLockIds`).
- **Intermediate-State Safety Guarantee:** When searching for a safe alternative restoration sequence (`restoreTargetNodeId`), ZeroEnergy verifies that **every intermediate switch state** preserves all active personal padlocks, permit isolation proofs (`Gproof`), and SIMOPS constraints.
- **Open-Bleed Blowout / Bolted-Ground Guard:** independent of permits, any switching that drives primary energy into an `OPEN` bleed or engaged earthing switch is `BLOCKED` with `bleedBlowoutHazards` (e.g., `CDU4 -> VR -> P-201 -> A4 -> BV4`, or `BUS-480 -> CB-PV -> PV-INV -> CAP-DC -> GND-DC`).

## 1b. Proof-Carrying Menger Certificates, Double-Block-and-Bleed & Divergence

- **Certificate (`IsolationCertificate`):** node-split Edmonds–Karp max-flow in `Gproof` (each eligible isolator = capacity-1 `in → out`) yields `k` eligible-device-disjoint source→target paths. Verification (`verifyIsolationCertificate`, pure TypeScript runnable in the browser) re-checks (a) **sufficiency** — BFS in `Gproof \ cut` reaches no target, (b) the **lower bound** — every path is valid and no two share an eligible device, and (c) **optimality** — `|cut| === minBarriers · k`; any failed check fails closed. `proofDigest` is the SHA-256 of the canonical certificate (identical in Node and the browser).
- **Hall 4 `P-201`:** `k = 4` → `{QA, TB-1, VR, VS}` is certified globally optimal. **Process 200 `P1`:** `k = 5` → `{D1, V0, VO, VS, VSR}`. **Substation 500 `MV-LINE`:** `k = 2` → `{CB-13K, CB-BESS}`.
- **Exact `k=2` DBB (`minBarriers: 2`):** returns the minimum cut where every primary path crosses two isolators (`doubleBlockProven`). When impossible, `unavoidableSingleBarriers` lists each lone barrier and the defeated/non-isolating devices on its path — Hall 4: `QA, TB-1, VR, VS`; Process 200: `BY=FAILED_OPEN, CV, V0, VO, VS, VSR`; Substation 500 `PV-INV`: `CB-PV, DC-PV, PLC-ESTOP`.
- **Objective:** `(|cut|, critical blackout loss, lost 2N redundancy, proximity, device IDs)` lexicographic.
- **Observed-vs-Proof Divergence:** on Process 200, telemetry credits check valve `CV` as a reverse-flow barrier so `{D1, V0, VS, VSR}` *appears* sufficient; `Gproof` exposes the reverse-leakage witness `H -> VO -> CV -> P1`, forcing `VO`.

## 2. Canonical Reference Facility Patterns

### Pattern A: Hall 4 AI Data Center (`TB-1` Backfeed vs. Safe `QB` Restoration)
- **Topology:** Dual-bus 480V (`UA/UPS-A/QA -> BA -> PDA -> R4.a` and `UB/UPS-B/QB -> BB -> PDB -> R4.b`) coupled by tie-breaker `TB-1`, plus pressurized glycol loop (`CH4 -> VS -> P-201 -> VR -> CDU4`) with trapped accumulator `A4` (`185.0 PSI`), bleed valve `BV4`, and meters `ME` (electrical) / `MG` (glycol).
- **Minimum Safe Isolation for `P-201`:** Unique 4-device cut-set `QA, TB-1, VS, VR` + bleed valve `BV4` + zero-energy meters `ME, MG`.
- **Dangerous Switch Attempt (`Close TB-1`):**
  - Verdict: **`BLOCKED`** (`blockingPermitCount: 3` across `DC-101`, `DC-102`, `DC-103`).
  - 3-Hop Witness: **`UPS-B -> TB-1 -> BA -> P-201`** (energizing Bus A, PDU-A, and Pump `P-201` from Bus B's live UPS feed while 3 active permits hold personal padlocks on `TB-1`).
- **Verified Safe Alternative to Restore Rack `R4` (`restoreTargetNodeId: "R4"`):**
  - Keep `TB-1` **`LOCKED_OPEN`** and **`Close QB`**.
  - Safe Path: **`UPS-B -> QB -> BB -> PDB -> R4`** (feeds `R4.b` on Bus B without disturbing `QA`, `TB-1`, `BA`, `PDA`, or `P-201`).
- **Fault Injection Check:** Setting `TB-1 = STUCK_CLOSED` eliminates `TB-1` from candidate universe `D` and returns `CANNOT_ISOLATE` for `P-201` unless upstream Bus B sources are also isolated.

### Pattern B: Process Unit 200 (Failed-Open Bypass & Check-Valve Reverse Leakage)
- **Topology:** Steam-jacketed hydrocarbon pump `P1` with electrical supply (`U -> Q1 -> D1 -> P1`), steam jacket (`VS, VSR`, accumulator `AS`, bleed `BS`), and hydrocarbon loop (`V0`, inlet `VI` bypassed by `BY = FAILED_OPEN`, check valve `CV`, outlet `VO`, accumulator `AH`, bleed `BH`).
- **Bypass Defeat:** Because `BY` is `FAILED_OPEN`, closing `VI` cannot isolate `P1`; the exact distance-optimal 5-device Min-Cut selects **`D1, VS, VSR, V0, VO`** (choosing closer `D1` over `Q1` on proximity tie-break).
- **Check-Valve Conservatism:** Omitting `VO` triggers a credible reverse-flow proof witness **`H.r -> VO -> CV -> P1.ho`** in `Gproof` even though `CV` appears forward-only in `Gobs`.

### Pattern C: Substation 500 (`microgrid-500` — BESS + Solar PV `480V → 13.8kV` Step-Up Backfeed)
- **Topology:** 3-zone utility substation (`Z-GRID` 13.8kV bus, `Z-XFMR` step-up transformer `XFMR-1` & 480V AC switchyard, `Z-BESS` 800V DC BESS + Solar PV yard) exercising `TRANSFORMER`, `GENERATOR`, `ELECTRICAL_DC`, explicit `Transfer.kind: 'CONVERT'` on inverter `INV-1`, DC-link capacitor bank residual `CAP-DC` (`800.0 V`, `unit: 'V'`) discharged via `GND-DC` (`BLEED_VALVE` on `ELECTRICAL_DC`), and non-isolating control-circuit trap **`PLC-ESTOP`** (`approvedIsolationDevice: false`, `lockable: false`).
- **Cross-Carrier Step-Up Backfeed:** Opening the utility `13.8kV` breaker alone does NOT make `MV-LINE` safe — closing `CB-BESS` backfeeds **`BESS-DC -> INV-1 -> CB-BESS -> XFMR-1 -> MV-LINE`** across `ELECTRICAL_DC → CONVERT → ELECTRICAL_480V` through bidirectional step-up `XFMR-1`.
- **Control-Circuit Trap (`1910.147(b)`):** `compute-safe-isolation` and `generate-switching-runbook` deterministically reject `PLC-ESTOP` and require lockable physical disconnects/breakers instead.

### N-1 Fault Resilience (`analyze-n1-resilience`) & Ordered Switching Runbooks (`generate-switching-runbook`)
- **`analyze-n1-resilience`:** Sweeps single-device faults (`STUCK_CLOSED` — including currently-`OPEN` cooling/process valves — `FAILED_OPEN`, `REVERSE_LEAK`) plus single-source (`UTILITY_FEED`/`UPS`/`GENERATOR` `SOURCE_OUTAGE`) and conversion (inverter/`TRANSFORMER` `CONVERSION_OUTAGE`) outages to classify single-point safety breaches (`SINGLE_POINT_SAFETY_BREACH`), single-point load blackouts (`SPOF_LOAD_BLACKOUT`, e.g., `BESS-DC` / `INV-1` feeding `CRIT-LOAD` on Substation 500), redundancy drops (`DEGRADED_REDUNDANCY`), and Double-Block-and-Bleed resilience (`DEFENSE_IN_DEPTH_OK`), reporting Tier III/IV **`2N_FULL` / `N_DEGRADED` / `0N_BLACKOUT`** load SLAs and exact worst witness paths.
- **`generate-switching-runbook`:** Compiles ordered `ISOLATE` / `RESTORE` / `BOTH` steps proving intermediate safety at every step (isolators locked before bleed opens; zero active locks verified and bleeds closed before re-energization/re-pressurization; NFPA 70E Live-Dead-Live checks at the rated proving voltage — `13800.0 V` on `M-13K`, `800.0 V` DC on `M-DC`, `480.0 V` AC elsewhere). A non-load-break disconnect step is blocked when it is sequenced before a still-closed **in-series** load-break breaker (on its upstream energized witness or downstream load path), derived from the disconnect's actual ports; breakers that are not in series never trip the guard. Shared isolators read `Verify Shared Lock (...) & Affix Personal Lock`.

## 3. SIMOPS Spatial-Temporal Hazard Compatibility Matrix

Intervals are half-open `[startMinute, startMinute + durationMinutes)` in safe integer UTC minutes relative to the facility turnaround anchor. Touching endpoints (`end_A === start_B`, e.g., `10:00–11:00` followed by `11:00–12:00`) do **not** overlap.

Legend: **`S`** = conflict if permits share the **same zone**; **`A`** = conflict if permits occupy the **same or adjacent zones**.

| Hazard | `HOT_WORK` | `LIVE_ELECTRICAL` | `PRESSURIZED_OPENING` | `CONFINED_SPACE` | `OVERHEAD_LIFT` |
|---|---|---|---|---|---|
| **`HOT_WORK`** | `S` | `A` | `A` | `A` | `A` |
| **`LIVE_ELECTRICAL`** | `A` | `S` | `A` | `A` | `A` |
| **`PRESSURIZED_OPENING`** | `A` | `A` | `S` | `A` | `A` |
| **`CONFINED_SPACE`** | `A` | `A` | `A` | `S` | `A` |
| **`OVERHEAD_LIFT`** | `A` | `A` | `A` | `A` | `A` |

- **Solver Guarantees (`optimize-simops-schedule`):**
  - Never moves already-active (`WORK_ACTIVE`) or `fixedStart` permits.
  - Enforces prerequisite DAG ordering (`start_B >= end_A` when `A` is a prerequisite of `B`) and window bounds (`releaseMinute <= start`, `start + duration <= deadlineMinute`).
  - Minimizes `(makespan, totalDisplacement, sortedStarts)` lexicographically.
  - **Hall 4 Example:** `DC-104` (`HOT_WORK` in `Z-POD`, proposed `09:30–10:30`, prerequisite `DC-103` ending `10:00`, adjacent to `DC-102` `PRESSURIZED_OPENING` in `Z-COOL` `09:00–11:00`) has 2 conflicts and is uniquely repaired to **`11:00–12:00`** (`Collisions: 2 -> 0`).
- **Shared-Lock Holdover Envelopes (`lockHoldoverEnvelopes`):** every isolator required by ≥ 2 scheduled permits must stay locked across `[minStart, maxEnd]` of their windows (e.g., `TB-1` across `DC-101`, `DC-102`, `DC-103`). A permit finishing earlier carries a `restorationConflict` (`restoreAtMinute`, `heldUntilMinute`, `waitMinutes`) — its restoration through that isolator must hold over until the last holder clears (OSHA 1910.147(f)(3)). New bindings default to the site's turnaround envelope (`480..720`).

## 3b. Audit Forensics (`inspect-audit-forensics`) & Self-Healing Outbox

- `inspect-audit-forensics` re-verifies the full SHA-256 hash chain (`chainValid`, `checkedEventCount`, `failureSummary`), lists active `DRIFT_DETECTED` alarms (Jira status moved ahead of zero-energy proof), and reconstructs redacted deltas (device positions, lock counts, permit-state changes) for the most recent events from content-addressed manifests.
- Jira projections run one batched live-issue fetch per sync, skip identical writes, and record failures in `ze-outbox`; `reconcilePendingOutbox` retries all non-`SYNCED` items (`PENDING`, `SYNC_FAILED`, `SYNC_CONFLICT`) against the current authoritative snapshot and re-posts failed evidence receipts.

## 4. Fail-Closed Permission Redaction Rules (`403` / `404`)

All ZeroEnergy actions check Jira issue visibility using the invoking user's permissions (`asUser()`). ZeroEnergy **never** silently escalates to `asApp()` to disclose hidden tickets.

When a safety calculation hits a blocking permit whose Jira issue is inaccessible (`403 Forbidden` or `404 Not Found`) to the calling user:
1. **Safety block is preserved:** `decision` remains **`BLOCKED`**, `canReleaseEquipmentLock` remains **`false`**, and `blockingPermitCount` / `lockCount` remain **exact** (including restricted permits).
2. **Restricted metadata is redacted:** Issue key, summary, and worker display name are replaced with **`[Restricted Permit]`** (and `Authorized Worker (Restricted)` where holder labels appear).
3. **Agent rule:** Explain clearly to the operator that one or more restricted permits hold active protection locks or stand in the backfeed path, cite the exact count and physical witness path, and advise coordinating with the facility LOTO coordinator rather than guessing hidden ticket details.
