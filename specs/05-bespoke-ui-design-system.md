# ZeroEnergy — From-Scratch Bespoke UI & One-Line Drawing Design System Spec

**The One-Line Electrical Drawing Is The Interface**

Start with an open contact. Follow the conductor across the tie to a pump. See which permits depend on that gap. The drawing must explain the consequence of closing the tie before anyone reaches for a form.

This is the build contract for Studio and its Jira surfaces. It supersedes the presentation, motion, navigation and demo instructions in [03](03-scada-ui-and-native-surfaces.md). Keep the [domain rules](01-domain-and-physics-engine.md), [Forge boundaries](02-forge-platform-and-actions.md) and existing Jira workflows. Baseline source is `7ef9dba`. Round 1 mean was **5.60 / 10**. Round 2 requires **≥9.5 / 10 on each of ten criteria**, with evidence from the running product. This document defines the target.

## 1. Design decisions and execution plan

| Round 1 review | Decision carried into the build |
|---|---|
| GPT-6.3 Astra · 4.60 | Give the drawing the first screen. Separate what was recorded, what could happen and what was verified. Make the incident visible before seeding. |
| Claude Opus 5.5 · 4.05 | Put past and planned work on one axis. Show the cut on the paths, the time remaining before a test, and the permit sequence on one sheet. |
| Gemini Carbon · 6.40 | Resolve Forge auto mode, keep the split at 760px, refit to the actual stage, surface Rovo drafts promptly and preview the actual print artifact. |
| Gemini Neon · 7.36 | Draw the DC earth contact correctly. Surface open discharge routes, continuing lock dependencies, equipment release, and evidence gaps through the same guarded workflow. |

**Anti-template rules.** Remove the regulatory masthead, feature subtitle, five KPI tiles, numbered tab strip, persistent drills, banner stack, duplicate simulation buttons, badge legend, gauge donut and floating heatmap panel. One operation has one home. Use ruled rows, mechanical positions, line weights and whitespace. No card grid, ornamental shadows, gradients, luminous outlines, emoji, scene-setting illustrations, loading shimmer or perpetual motion. Retain the safety boundary in the rail and title block, the active hold in the sheet, and the full limitations on printed evidence. Opening an analysis never shifts the drawing below the fold.

**Build in order.** Each pass ends with a check before expanding scope.

1. Resolve the theme and replace the shell. Prove late theme changes, 760px split and independent scrolling with one Hall 4 frame.
2. Build the port renderer, fixture layouts and evidence layers. Trace the three incidents in section 5 in both themes. Check viewport stability across a single mutation.
3. Connect the five lenses, timeline, staged drafts and shared verdict and permit components. Exercise denied, stale, incomplete, restricted and historical cases before enabling any recording path.
4. Reuse those components on secondary surfaces, remove superseded chrome, migrate smoke assertions and collect the section 9 audit packet. Keep the work within the specified workflows, existing dependencies, host permissions and network boundary.

**Data boundary.** [ResolverMethodMap and SiteViewPayload](../app/src/handlers/resolverContract.ts) and [domain types](../app/src/domain/zeroenergy/types.ts) govern every example. Use the merged, typed backend for the new cut certificate and its browser verifier, discharge deadline, divergence evidence, equipment-lock release and executable staged actions. Those capabilities are absent or incomplete at the baseline. Treat each missing input as unavailable, keep the recorded facts visible and withhold its proof or action. These are integration gates for completion. Never synthesize a successful result, a duration, a person or a field observation. Use the server's current authorization and redaction on every surface.

## 2. P0 — resolve one theme before first paint

The captured dark nameplate measured about **1.6:1**. The current light `:root` supplies white node paint while the host can supply pale text under `data-color-mode="auto"`. Replace the mixed cascade. [Forge theming](https://developer.atlassian.com/platform/forge/design-tokens-and-theming/) owns `data-color-mode` in Jira. Inspect that attribute only. A value of `auto`, an unknown value or absence follows the system. Never parse `data-theme` or infer the active mode from a token name.

### Bootstrap contract

Replace the body of `enableForgeThemeWithFallback` in `bridge.ts` and add a module-level observer disposer as below. `main.tsx` still awaits this function with 150ms before resolving context and rendering. Race the whole bridge load and theme request against one timeout. A late response remains effective. Use the disposer on reinitialization and HMR teardown. It lives for the document lifetime outside React Strict Mode.

```ts
let disposeTheme: (() => void) | undefined

export async function enableForgeThemeWithFallback(timeoutMs = 150): Promise<void> {
  if (typeof document === 'undefined') return
  disposeTheme?.()
  const root = document.documentElement
  const system = window.matchMedia('(prefers-color-scheme: dark)')
  if (!inForgeIframe) {
    const query = new URLSearchParams(window.location.search).get('theme')
    if (query === 'light' || query === 'dark' || query === 'auto')
      root.setAttribute('data-color-mode', query)
  }
  const sync = () => {
    const mode = root.getAttribute('data-color-mode')
    const resolved = mode === 'light' || mode === 'dark'
      ? mode : system.matches ? 'dark' : 'light'
    if (root.getAttribute('data-ze-theme') !== resolved)
      root.setAttribute('data-ze-theme', resolved)
  }
  const observer = new MutationObserver(sync)
  observer.observe(root, { attributes: true, attributeFilter: ['data-color-mode'] })
  system.addEventListener('change', sync)
  disposeTheme = () => {
    observer.disconnect()
    system.removeEventListener('change', sync)
  }
  sync()
  if (!inForgeIframe) return
  let timer: number | undefined
  try {
    await Promise.race([
      loadForgeBridge().then(bridge => bridge.view.theme.enable()),
      new Promise<void>(resolve => { timer = window.setTimeout(resolve, timeoutMs) }),
    ])
  } catch {
    // Keep the local theme and continue observing the host.
  } finally {
    window.clearTimeout(timer)
    sync()
  }
}
```

Assign `color-scheme` on `html[data-ze-theme]` per mode. Set the root background immediately in CSS, with a system-media fallback before bootstrap. Place the table below on `html[data-ze-theme="dark"] .ze-surface` and its light counterpart. Mount exactly one `.ze-surface` per surface root, including any portal root. The drawing, rail, sheet, controls and status marks inherit the same set. Keep host token pairs together where Jira-native forms use them. Remove `--ze-node-fill`, hardcoded white nameplates, and all `--ds-*` indirection from instrument paint. Explicitly set SVG text `fill`, path `stroke`, label knockout `fill` and any closed-symbol interior through classes. Transparent open paths use `fill="none"`.

### Instrument palette

**Night Control Room.** Drafting slate absorbs the full field. Pale steel outlines, brighter terminal faces and thin pale rules define the apparatus. Use light-on-slate unboxed IDs. **Architectural Construction Drawing.** A cool paper sheet carries near-black ink, black contact blades, white instrument faces, ruled margins and a black-line title block. Retain the exact coordinates and state geometry across modes. Use stronger corner ticks on paper (1.5px versus 1px). Only the selected incident earns the strongest color.

| CSS property | Dark | Light | Minimum dark / light | Use |
|---|---|---|---|---|
| `--ze-sheet` | `#12191F` | `#F3F5F3` | surface | Canvas, contact gaps, label knockouts |
| `--ze-panel` | `#192229` | `#FCFDFB` | surface | Rail, sheet, meter faces |
| `--ze-raised` | `#222D35` | `#E8EDEB` | surface | Hover, selected control, dialog |
| `--ze-rule` | `#97A9B2` | `#4D6067` | 5.78 / 5.57 | Meaningful boundaries, control edges |
| `--ze-ink` | `#EDF2F4` | `#10171A` | 12.45 / 15.30 | Text, hardware, terminals |
| `--ze-muted` | `#ACBBC4` | `#485A64` | 7.13 / 6.07 | Notes, time ticks, coordinates |
| `--ze-idle` | `#96A7B3` | `#4E5C66` | 5.67 / 5.82 | Inactive paths and inactive steps |
| `--ze-elec` | `#E4B773` | `#804600` | 7.57 / 6.35 | Energized electrical AC and DC |
| `--ze-fluid` | `#74C6D4` | `#005E69` | 7.21 / 6.33 | Pressurized fluid |
| `--ze-verified` | `#65D5A6` | `#006044` | 7.77 / 6.44 | Current, evidenced checks |
| `--ze-hazard` | `#FF8892` | `#A41835` | 6.15 / 6.43 | Hazards, failed checks, conflicts |
| `--ze-lock` | `#BDABFF` | `#62449B` | 6.98 / 6.29 | Lock and protection claim |
| `--ze-focus` | `#8BB9FF` | `#1759A7` | 7.01 / 5.87 | Keyboard focus, selection, modeled comparison |

Ratios use each solid foreground against **all three** same-theme surfaces, worst pair shown to two decimals. Verify 60 pairs at unrounded ≥5.4:1 with sRGB relative luminance. Linearize each channel `c=byte/255` as `c/12.92` for `c≤0.04045`, otherwise `((c+0.055)/1.055)^2.4`. Compute `L=.2126R+.7152G+.0722B` and `(max(L1,L2)+.05)/(min(L1,L2)+.05)`. Surfaces serve as backgrounds. Keep all meaning-bearing paint opaque. Only decorative dots, registration marks and empty row dividers may fade. Put `sheet` text on solid `ink` primary buttons. Avoid signal-on-signal combinations. Provide a 2px sheet-colored gap around focus outlines and under numbers crossing colored lines.

### Typography and controls

Use the existing local system sans and `ui-monospace, SFMono-Regular, Menlo, Consolas, monospace` stacks. Numeric columns use `font-variant-numeric: tabular-nums slashed-zero`, align right, preserve unit and decimal precision. IDs and hashes align left. Spacing scale 4, 8, 12, 16, 24px. Use one 1px rule between sections, zero sheet radius and 3px control corners. Inputs and buttons are at least 32px high, with 8px horizontal inset. A 2px `focus-visible` outline must survive selected, error and high-contrast states. Use system colors in forced-colors mode and retain shapes and text.

| Role | Size / leading (px) | Weight / tracking |
|---|---|---|
| Verdict | 20 / 24 | 650 / −0.025em |
| Facility, selected equipment | 16 / 20 | 650 / −0.015em |
| Body, action | 13 / 18 | 400, 600 / 0 |
| ID, time, digest | 12 / 16 mono | 600 / 0.015em |
| Meter value | 15 / 20 mono | 600 / 0 |
| Annotation, coordinate, rail caption | 11 / 15 | 500 / 0.02em |

Use sentence case except IDs, physical legends, `NOW` and short verdicts. Format headings through one helper. Trim the label, remove a leading whole ID plus separator, compare case-insensitively, then emit `ID · descriptive label` or just `ID` with a humanized kind on the second line. Example with a supplied name is `P-201 · Coolant circulation pump`. Never show `P-201 — P-201` or guess the name from an issue summary.

## 3. Studio geometry and interaction ownership

Measure the **Custom UI iframe** at 100% browser zoom. The same structure serves global and project pages. No page-level vertical scroll in Studio. Keep natural document flow for embedded panels, configuration forms and print.

```text
┌──────────────────────────────────────────────────────────────────────────────────────────┐
│ mark  Hall 4 ▾         Live   What-if   Barriers   Topology   Permits   2/4   Ask Rovo  ⋯│ 48
│       Digital twin · No physical actuation                                               │
├──────────────────────────────────────────────────────────────┬───────────────────────────┤
│ A          B          C          D          E          F     │ Turnaround  ·  4 permits  │
│ 1                                                            │                           │
│                    One-line drawing                          │ Verdict and next action   │ flex
│                                                              │ Evidence follows          │
│ 6   Fit   −   +                  Facility / rev / hash       │                           │
├──────────────────────────────────────────────────────────────┴───────────────────────────┤
│ Ledger  #1 ──○──○──○──○── #N               NOW        08:00 ├──────┤ 16:00  Finish 12:00 │ 56
└──────────────────────────────────────────────────────────────────────────────────────────┘
```

The two facility lines occupy one rail cell. Captions, proof counts and the brand mark are passive. At rest only 48px precede the drawing. The combined 104px of fixed rails represents about 84% less height than the reported 642px baseline stack, a design estimate because the old capture used a different browser zoom. Re-measure at equal scale.

```css
.ze-studio {
  height: 100vh;
  height: 100dvh;
  display: grid;
  grid-template-rows: 48px minmax(0, 1fr) 56px;
  overflow: hidden;
}
.ze-studio-workspace {
  display: grid;
  grid-template-columns: minmax(0, 1fr) clamp(300px, 25vw, 360px);
  position: relative;
}
.ze-studio > *, .ze-studio-workspace > * {
  min-width: 0;
  min-height: 0;
}
.ze-canvas-stage { position: relative; overflow: hidden; }
.ze-schematic-svg { display: block; width: 100%; height: 100%; }
.ze-evidence { overflow: auto; overscroll-behavior: contain; }
@media (width < 760px) {
  .ze-studio-workspace { grid-template-columns: minmax(0, 1fr); }
}
```

Remove the 1024px collapse, 380px fixed inspector, 580/540px minimum heights, viewport subtraction on the drawer and canvas padding for old banners. Include borders in the dimensions. When the rail expands, replace the last row with `clamp(144px, 30dvh, 280px)` and scroll rows inside it. For heights below 480px use an expanded time sheet over the middle row with its own close control. No second scrollbar on the host.

| Iframe | Evidence | Canvas rectangle at rest | Share of iframe area |
|---|---:|---:|---:|
| 1680 × 1000 | 360 | 1320 × 896 | 70.4% |
| 1440 × 900 | 360 | 1080 × 796 | 66.3% |
| 1280 × 800 | 320 | 960 × 696 | 65.3% |
| 1200 × 720 | 300 | 900 × 616 | 64.2% |
| 1024 × 720 | 300 | 724 × 616 | 60.5% |
| 760 × 720 | 300 | 460 × 616 | 51.8% |

Use `(W − clamp(300, W/4, 360)) × (H − 104) / (W × H)` for the stage area. The ~70% goal applies at the large reference size. At 760px protect the 300px sheet and legible labels. Report the fitted diagram bounds separately so an expanse of vacant grid cannot pass the area check.

### Command rail

Use 12px side padding, 8px gaps, one horizontal track and no wrap. The left group has a 24px interrupted-conductor mark and a 240px facility selector showing the short facility name over `Digital twin · No physical actuation`. Show project key in the list and respect project scope. Center one radio group of five lenses, then a text readout `2/4 proven · 1 hold`, contextual `Ask Rovo` and a 32px `More` button. Count the lens group as one composite control with one tab stop, so the rail has four tab stops and at most seven control groups. Derive proven from `zeroEnergyVerified`, holds from either effective hold state, denominator from non-restored permits, with an empty-state label. Drift gets a visible `Drift N` link to the affected sheet rows. In replay replace the readout with `Replay #n · read-only`.

- At 760–1099px use 8px side padding, 4px gaps, a 20px mark, 222px facility stack, 314px lens group, 96px proof cell and two 32px icon buttons. Shorten proof to `2/4 · 1 hold`. Keep the full safety caption, all five labels and accessible names. Ellipsize only the facility name. At narrower sizes or when enlarged text would overflow, replace the radio group with one labeled native lens select, put the full proof readout at the top of the sheet and use the title block for the caption if it cannot fit. At 320px use a 100px facility cell, 96px lens select and two 32px buttons, with the mark inside the facility cell.
- Below 760px the canvas fills the middle row. A bottom sheet starts at a 44px summary handle, opens to 55% of that row on selection and can expand to its full height. A keyboard-operable handle toggles collapsed/open. Escape restores drawing focus. At 760px and above the entire drawing remains beside the sheet, including with Jira Rovo open.
- `1 Live` shows recorded observations, `2 What-if` explores switches, `3 Barriers` inspects N-1, `4 Topology` edits layout and netlist, `5 Permits` manages binding and scope. One active lens. Left/Right cycle the radio group. Keys `1–5` select, `F` fits, `+`/`−` zoom, `R` opens Rovo. Ignore typing, IME composition, modified shortcuts, modal dialogs and other widgets consuming the key. Do not intercept Jira's command shortcut. Escape closes the foremost dialog/menu, then time inspection, then comparison, then detail. Return focus to the opener. Preserve selection across compatible lenses, discard incompatible overlays and confirm before discarding unsaved edits.
- `More` contains exactly `Scenarios / Seed`, `Reset Demo Site`, `MCP Connect` and `Motion / Preferences`. Hide reset for real sites. For examples, name the facility and ticket count, explain deletion versus unbinding, require a second explicit confirmation, run `cleanupExampleSite` once and disclose deleted, unbound and skipped keys. Offer seed again only by user choice. Move the existing MCP instructions here. Preferences contain system/reduced motion and standalone-only theme testing. No permanent tour, duplicate command menu or extra settings page.
- Keep a single cluster of three 32px controls at bottom left within the drawing margin for Fit, zoom out and zoom in. Put Arrange, import/export, verify, re-baseline and fault editing solely in Topology. Put issue search, bind/unbind and permit management solely in Permits. Their forms occupy the sheet with the selected geometry visible. A full text import or destructive confirmation may use a focused dialog. Keep the issue-panel quick bind for an unbound issue.

### Time, review and concurrent updates

Treat time as `now | replay(sequence) | schedule(minute, conflict?)`. Replay and schedule temporarily own the sheet and annotation layer. Return to `NOW` before changing lens or entering a write flow. Disable incompatible actions at the dispatch boundary, including shortcuts, menu items, old dialogs and callbacks. Replay suppresses all writes, live polling and draft review. What-if and Barriers allow only read operations. Schedule inspection is read-only, with a deliberate return to Live for recording a repair. No draft can bypass these rules.

**Top staged Rovo bar.** `Ask Rovo` calls `openRovoSafetyOfficer` with current facility, revision, lens, selected permitted context and the relevant question. Never include restricted identifiers. Honor the bridge's inline fallback brief on `opened:false`. On `opened:true`, launch one 2,500ms head check loop with a 60s wall-clock deadline and at most 24 attempts. Replace an earlier loop. Share the in-flight mutex with the existing 5s focus/visibility check, bypass only its cooldown for these ticks. Skip hidden tabs and in-flight ticks, never catch up. Compare `getSiteHeadStatus` stamp and head hash. Fetch `getSiteState` only on change. Stop on first new pending draft, deadline, site change, replay, unmount, auth failure or rate limit. Respect `retryAfterSeconds`. Retain ordinary focus refresh after timeout. If draft creation does not advance the head, require that backend contract fix before trusting polling.

Filter `stagedDrafts` by site and `PENDING`. Render only when present, a single 36px strip just inside the top of the workspace, newest first with remaining count, type, `Review` and dismiss via Live confirmation. Reserve that space while present, never grow the outer shell. Review takes the user to Live, shows the exact proposed steps, provenance, current stamp and affected work. Revalidate against the current site. Use `dismissOrApplyDraft` only for valid typed payloads and supported intents, never on arrival. Apply switching through the same explicit field-recording review as section 6, schedule through the same feasibility gate, checklist as advice. Do not issue both a draft apply and its equivalent manual mutation. A missing action list yields `Draft incomplete · request a new plan`.

**Verdict HUD.** During What-if or a selected N-1 impact place a non-interactive 32px high readout 12px inside the top-left frame, maximum width `min(360px, 100% − 24px)`. Example `What-if · BLOCKED · TB-1 · 3 permits`. Keep HUD and sheet on one result. The sheet owns the live announcement. Reserve a clear strip in the fitted drawing, hide secondary HUD detail first. On a pending result show `Checking…`, clear obsolete traces, and render errors in the sheet. No animation on ordinary UI changes.

**Freshness.** Key read results by site, captured stamp, topology hash, revision and monotonically increasing request ID per operation. Include device queue/goal or replay sequence where applicable. Drop superseded responses even if a previous request finishes last. A changed snapshot cancels prior plans, confirmations, proofs and stale form submissions. Preserve unsaved text for review if safe. Freeze writes during submission, use `expectedStamp` and `makeCommandId` where contracted, reuse the command ID only for an identical retry and render the returned site. On `STALE_SNAPSHOT` refresh, explain the change and require review. On guard, auth or network errors show the specific reason and recovery. No optimistic verifier badge, phase progression or automatic repeat of a mutation.

## 4. One-line construction standard

### Sheet, viewport and title block

Use one responsive inline SVG in `SchematicCanvas.tsx`. Work in CSS pixels at zoom 1. Keep the fixed frame, title block, HUD and controls in viewport space. Inside a clipped drawing aperture use `translate(panX panY) scale(z)` for routed geometry and screen-sized overlays for text and counts. Use a unique React `useId` prefix per SVG for pattern and clip IDs. Paint from back to front in this order.

1. Solid sheet, 0.8px radius dots on a 20px pitch at 14% rule opacity, 8px registration crosses every 100px at 28%. Anchor patterns to the drawing origin, scale pitch with zoom, double the pitch when the minor step falls below 10 screen pixels. Add a neutral 1px zone perimeter with 8px corner ticks and one short label at the upper left. Apply only the selected collision hatch from section 7.
2. Recorded physical routes with gaps at crossings, terminal dots, symbol hardware, separate observed contact state and lock marks. Retain this layer unchanged in every simulation.
3. The current inspection only, using proof paths, hazard witness or comparison. Draw traces up to contacts and carry hypothetical continuity around a gap on the offset trace. Never close an observed open contact visually. Draw a selected hazard over any verified target outline, retain the recorded check beside the target.
4. IDs, hop numbers, port annotations, status shapes, CAD selection corners and keyboard focus. Place opaque sheet-colored knockouts behind text without cutting a conductor. Fit labels by moving them, never by clipping the witness.
5. Fixed 16px coordinate margin, one inner rule, 6 equal columns `A–F` left to right and rows `1–6` top to bottom. Center the reference in each interval, mirror on opposing edges. Coordinates refer to the fitted world bounds, so a grid reference stays stable under pan. Project the six intervals onto the rulers and clip offscreen ones. At Fit show every label. Put a 48px technical margin above the bottom ruler. At stage widths under 560px use 60px. Keep controls at left and the title block flush right within that margin.

**Engineering title block.** Use a 300 × 48px 1px ruled three-line block at normal size, 216 × 60px four-line block below 560px. Include short facility name and `Rev {snapshot.revision}`, `Topology {topologyHash[0..11]}`, `Ledger #{N} · SHA-256 {status}` and `Decision support · No physical actuation`. At full width combine revision and topology on one line beside the facility if they fit, otherwise use the four-line version. Below 380px stage width move zoom controls to a vertical strip on the left edge with a reserved 32px inset. Full digests are selectable in ledger details. Keep the full decision-support line visible. Use 11/15px text. At four lines allow 60px for the block and margin together. A historical block says `Replay #n` and uses that frame's revision and digest. A blueprint says `Preview · example data` and omits proof.

Fetch `getAuditLedger` once per site/head when visible, deduplicate pending reads and reuse `verifyAuditChainWithWebCrypto` with `expectedHeadHash`, `expectedEventCount` and `backendVerification`. Check the requested site, contiguous order from genesis, links, canonical event body digests and terminal head. Show `Checking`, `Verified in browser`, `Partial · N restricted`, `Mismatch · #n` or `Unavailable`. Only a complete, nonempty, matching, unredacted chain with successful browser and server checks earns the full check. For mixed chains count exactly which bodies were rehashed. A redacted body cannot be independently verified. A mismatch overrides partial status. Expire the result immediately on head change. A frame-level digest or `manifestVerified` is distinct from full ledger verification. The ledger check makes no claim about physical safety or cut optimality.

**Fit.** Observe the full stage with `ResizeObserver` from mount, coalesce to one animation frame, ignore zero-size or identical bounds and disconnect on unmount. Fit on first measurable paint, actual aperture resize (including Rovo), explicit Fit and a change of `[siteId, topologyHash]` only. Read the latest geometry from a ref. Remove the 20ms timer, the mini-only observer and dependence on new arrays, callbacks, `snapshot.stamp` or component keys tied to revision. Use one mounted canvas across lenses. Reserve the same top annotation gutter in all lenses so a verdict alone never reframes the site.

- Form aperture `A` from the stage minus rulers, bottom margin, 44px top gutter and any occupied transient strip. Union zone bounds, routed extrema, glyph bounds and visible labels into world bounds `B`. Include 8px screen padding. Set `z = min((A.w−16)/B.w, (A.h−16)/B.h)` and `pan = center(A) − z × center(B)`. Recompute once for measured label extents, rounding scale down to 0.001 if necessary. Never clamp Fit to the old 0.4 floor. Empty topology shows `Add equipment` in Topology. At least one axis of the fitted union must occupy ≥90% of the padded aperture.
- Drag background to pan. Wheel or zoom buttons scale about pointer or center by 1.15 per step within `[min(zFit,0.25), max(zFit,3)]`. Use pointer capture, cancel on lost capture, suppress clicks after 4px movement. Drag nodes only in Arrange, 10-unit snap, preview locally and commit through `saveNodeLayout`. Retain pan, zoom and selection on locks, meter readings, response refreshes and layout saves. Explicit Fit uses the saved positions.
- At `z<0.9` show essential IDs, status, count, selected measurement and witness only. Set SVG ID `fontSize={11 / zoom}` with numeric user units, or equivalent screen-space text. At `0.9≤z<1.25` show 12px IDs, ratings and readings. At `z≥1.25` add port labels and procedures on selection. Maintain 11px minimum for all visible lettering. Measure text after layout, try below, above, right, left with a 4px gap and use a leader to the closest free lane when needed. Place selected, witness and held equipment first, then lexical ID. Drop supplemental ratings before moving an ID. In dense custom drawings expose unresolved labels on focus and in the keyboard list. All preset IDs must remain locatable at Fit.
- Make the interactive canvas a labeled group, with roving focus among named equipment buttons, including position, accessible lock count and status. Arrow keys select the nearest neighbor in the requested half-plane, Enter or Space activates, Fit recenters. Provide 32px minimum transparent hit targets with nearest-center resolution for overlap and an equivalent focusable equipment list in the sheet. Prevent selection of an overlapping neighbor on keyboard activation. Keep native text alternatives for route order and status. A static preview may use `role="img"`.

### Port routing and symbol grammar

In `scadaSymbols.tsx` remove the universal 58 × 50 rounded chassis, nameplate slab, large rings and halo badges in both glyph and preview. Retain accurate symbol interiors. Each glyph supplies terminal offsets for its real `PortRef {nodeId, portId}` and rotation. Use local units with origin at equipment center. Orient the glyph to its ports and keep all text upright. Use non-scaling strokes for engineering line weights and a 1.75px hardware stroke.

| Equipment | Required geometry |
|---|---|
| `BUS` | One continuous 5px bar between extreme taps, at least 64 units long. Use 4.5px below zoom 0.9. A single logical port may have multiple visible taps. Put a 3px radius solid dot on every branch. De-energized bus hardware stays thick in idle ink with a broken center trace. |
| `BREAKER`, `TIE_BREAKER`, `DISCONNECT` | Local `i=(−24,0)`, `o=(24,0)`. Stubs to radius-2 contacts at ±10. Blade from (−10,0) to (7,−11) open, to (10,0) closed. Add a small trip arc over a breaker and paired arc for a tie. Disconnect uses plain blade. Unknown shows separated terminals and a question mark. Annotate actual fault separately. |
| `VALVE`, `BYPASS_VALVE`, `CHECK_VALVE`, fluid `BLEED_VALVE` | Same inline stubs, opposed 12 × 16 triangles, hollow when passing, transverse bar when shut. Bypass adds an offset stem. Check uses a single forward triangle and seat toward `o`. Mark `Failed open` on BY. Give only fluid bleeds the vent terminal. Follow actual transfer direction. |
| DC `BLEED_VALVE` including `GND-DC` | Draw an [IEEE 315 switch and earth ground](https://www.ee.iitb.ac.in/~spilab/Tips/ansii_graphic_symbols_for_electrical_and_electronics_daigrams_1993.pdf) combination (§§3.9.1, 4.6). Lead from (0,−24) to contact (0,−10), blade toward (0,7), earth stem to y=14, horizontal bars of widths 24, 16, 8 at y=14,19,24. Open blade ends at (11,3). No cup or drain. At baseline the bleed command `OPEN` means the route **conducts**, so draw a made ground contact labeled `Ground engaged` and expose `Discharge route open` in details. `CLOSED` means a broken contact labeled `Ground disengaged`. Derive this from the merged route semantics. Show `Unknown` for uncertainty and never infer discharge completion. |
| `METER_POINT`, `ACCUMULATOR` | Radius-15 instrument with V or pressure gauge needle, reading below. Vessel is 26 × 38 with sectional hatching, no fabricated level. For DC use capacitor plates and a V label. Show `185.0 PSI nominal · trapped` until actual measurement exists. |
| `UTILITY_FEED`, `GENERATOR`, `UPS`, `TRANSFORMER` | Source circle with AC sine or DC plates, generator winding, UPS diagonal converter with correct AC/DC sides, transformer paired windings. Match `CONVERT` transfers to actual ports. Use supplied rating labels for voltage, since MV and LV share a carrier enum. |
| `PDU`, `RACK_LOAD`, `PUMP`, `CHILLER`, `CDU`, `EQUIPMENT` | Distribution comb, rack rails with separate A/B terminals, impeller with separate motor and fluid connections, coil, heat exchanger and labeled process terminal respectively. Keep outlines within ±24 units. Independent carriers never share a junction. |

Draw a 14px lock shackle and a tabular `deviceLocks[id].lockCount` beside a protected contact. Separate equipment-lock presence from personal-lock count, including zero personal locks. Draw selection as four 7px CAD corners 5px beyond the glyph with 2px focus stroke. Keep visual selection separate from keyboard focus. Scale marks, gaps and offsets specified in screen pixels by `1/z` inside a transformed group.

**Replace `buildCadPath(fromNode,toNode)`.** Resolve each edge by ID and both port IDs. Explicit preset taps and bends below win. For all others, choose an allowed terminal facing its neighbor along the larger delta, horizontal on ties. For multiple ports on one face sort by opposite coordinate then port ID and space anchors 8 units apart unless a preset specifies a wider separation. Repeated use of the same port shares one electrical or fluid tap. Lead out along each normal by 12 units. Try straight, single elbow, then two-elbow lanes at the snapped midpoint and successive 10-unit offsets on either side. Reject unrelated glyph bounds padded by 8 units and unrelated collinear overlaps. If blocked, route on the rectilinear grid of obstacle sides and terminals, including a perimeter lane outside all obstacles. Prefer fewest crossings, then bends, length and lexical waypoint order. Cache by endpoints and layout, route edges in ID order and recompute affected lanes on drag.

Use dots only at actual branches of the same logical port. For unrelated crossings break the lower path by 8 screen pixels centered on the crossing. Horizontal passes over vertical, a selected witness passes over either. No dot, inferred connection or new graph edge. Preserve breaks in overlays. A meter's `covers` list describes observation scope. It creates no conductor. Missing port, impossible route or invalid witness yields an explicit sheet diagnostic and no invented segment.

**Direction.** For hop `i` find `physicalEdgeIds[i]`, match `nodeIds[i] → nodeIds[i+1]` to the edge's real endpoints and reverse its point list for permitted reverse traversal. Retain transfer IDs at the device and number physical edges only. Use a triangle on the longest unobstructed segment near its midpoint, rotated by `atan2(dy,dx)`. Derive comparison direction from its own ordered path and edges. Never print a fixed right-facing chevron or invent flow direction for an unordered energized set.

### ISA-101 calm state grammar

| State and source | Static reading | Motion |
|---|---|---|
| Observed energized edge | 2.5px solid muted carrier stroke. Distinguish fluid with paired short pipe cuffs and electrical with contact taps. Show AC/DC or medium in details. | None |
| Observed de-energized | 1px neutral dash `5 5` plus actual contact gap. Unknown uses `2 4` and `?`. Neither implies safe work. | None |
| Stored energy | Section hatch, carrier mark, `Trapped` or `Discharging`, remaining time when supported. | Only while discharging, move the time indicator toward its deadline. Never simulate a meter value. |
| Active hazard | 3.5px solid crimson, directional arrows and 18px numbered circles ①②③ built from circle + digits. Continue beyond nine. | One 950ms sweep for a new witness, then static. |
| Modeled alternative | 2.5px focus-colored dash `10 6` with 6px transverse ticks each 32px, 5px parallel offset, `Preview` label. | None |
| Verified record | Check shape plus `Verified` beside the specific evidence. One protected target can still be exposed in a scenario. | None |

Keep the full witness visible throughout. Overlay a single short highlight traveling from source to target, apportioning the **total** 950ms by cumulative routed length. Drive SVG attributes via one cancellable animation frame loop or a normalized CSS path animation. Key by simulation request and selected witness. Re-renders, zoom, theme and hover never replay it. No ordinary marching ants, breathing residuals, pulsing zones or motion on comparison. The only entry exception is the one-time seed reveal in section 8. OS reduced motion **or** `html[data-motion="reduced"]` cancels all sweeps, animation frames and transitions immediately. Retain arrows, numbers and textual countdown. No sound, flashing or color-only meaning.

### Proof on the conductors

Replace the green min-cut bounding rectangle with an explicit `Show isolation proof` disclosure for a selected target. Show the solver's isolators, affected loads, lost redundancy, bleeds, meters and plan status. For `CANNOT_ISOLATE` trace the blocking witness. For `UNKNOWN_UNVERIFIED` or `SEARCH_INCOMPLETE` show the unresolved reason. `optimalityProven` alone cannot establish a browser-checked certificate.

For a current certificate, run the backend's browser-safe verifier against the same topology hash, target ports, revision and proof assumptions. Validate each ordered source-to-target path, independence with respect to **eligible isolating devices**, the cut intercepts and the absence of a surviving source path after the cut. Shared non-isolating buswork may carry several paths. A repeated eligible device cannot count twice. Render `P1…Pk` in distinct numbered lanes, with 6px separation on shared trunks. Place a perpendicular 14px bar with 5px foot (`⟂`) at each certified cut device. Hollow bars denote required locks, filled bars denote matching recorded equipment locks. Selecting a lane lists its ports and cut in order.

Only when the lower bound and matching feasible cut both verify for the current inputs show **“k independent paths → ≥k locks · verified in browser”**, substituting the number. Specify `equipment locks` in the accessible explanation. A lower bound smaller than the proposed cut earns only a lower-bound label. Keep double-block requirements separate from path count. Two barriers in series do not establish two independent paths. For missing, stale, unsupported or failed verification show `Solver result only`, `Recheck required` or `Certificate mismatch` as applicable. Never derive k from the length of `isolators`, a personal-lock count or the ledger hash.

## 5. Preset drawing sheets and original icon artwork

Use **1200 × 640 world units**, origin top left, +y down. Each block lists zone ID, left, right, then `nodeId(x,y)` centers. Zone top is 0 and bottom 640. These are initial layout values for the blueprint preview, new seeded fixtures and their standalone equivalents. Set `node.layout` and `zone.bounds` at construction, preserving all ports, edge IDs, semantic zone membership and adjacency. Use persisted layout for existing sites, imports and replay. Never overwrite operator edits on render. Use bends only while their endpoints remain at the preset coordinates. [computeTopologyHash](../app/src/domain/zeroenergy/topology.ts) excludes layout and zone bounds. Verify the logical hash stays identical on a layout-only change.

### `hall-4` · 24 nodes, 23 edges

```text
Z-SWGR 0 560
UA(60,70) UPS-A(160,70) QA(270,70) BA(380,170) PDA(510,70)
UB(60,590) UPS-B(160,590) QB(270,590) BB(380,590) PDB(510,590)
TB-1(270,270) MA(450,170) MD(510,170)
Z-COOL 580 1020
CH4(650,150) ME(800,150) CDU4(950,150)
VS(650,330) P-201(800,330) VR(950,330)
MG(650,480) A4(800,480) BV4(890,480) DRAIN4(980,480)
Z-POD 1040 1200
R4(1120,330)
```

Keep the A and B feeders horizontal at y=70 and 590 to `R4.a` north and `R4.b` south. BA is vertical x=380 from y=70 to 270. BB is horizontal x=340…420. Tap MA at (380,170) and MD directly below PDA. From UPS-B branch north to (160,270), then east through TB-1 to BA. Continue east at y=270 to (800,270), the common tap for ME north and `P-201.e` south. Run CH4 and CDU4 vertically through VS and VR to y=400. Join at (800,400) to `P-201.g` and A4. Take the bleed east through BV4 to DRAIN4. MG reads through coverage metadata. Preserve the gap to A4.

**Reference incident.** Closing TB-1 in the model gives `UPS-B → TB-1 → BA → P-201`, with branches to BA and PDA reflected in three blocking permits. Select the P-201 witness first for the preset. Compare `UPS-B → QB → BB → PDB → R4`. Show `Recorded 0N · Preview N` and `TB-1 remains locked open`.

### `process-200` · 20 nodes, 21 edges

```text
Z-MCC 0 200
U(100,80) Q1(100,200) D1(100,320) ME(100,480)
Z-PROC 220 1020
BS(290,90) AS(420,90) S(600,90) VS(510,180) VSR(700,180) MS(290,220)
P1(600,320) CV(790,320) VO(950,320)
MH(420,430) VI(790,460) V0(950,460)
BH(290,550) AH(420,550) BY(790,550)
Z-FAB 1040 1200
H(1120,320)
```

U, Q1 and D1 descend in order. Turn east out of D1 to `P1.e`, dropping a meter branch at x=170 to ME. Split `S.s` west and `S.r` east to their own vertical valves. Turn at y=240 to separate north terminals `P1.si` (x=590) and `P1.so` (x=610). Route AS south then east into the VS outlet at (510,240), and west to BS. MS is coverage only. Return `P1.ho → CV → VO → H.r` straight east. `H.s` descends to y=460 and turns west through V0. V0 feeds VI and the **parallel** BY loop via x=870 and y=550. Rejoin at x=680 and reach `P1.hi` from the south via (600,460). Connect AH east to the same terminal trunk at x=600, north to MH and west to BH. Draw dots at shared taps only.

**Reference incident.** BY shows `Failed open`. Opening V0 exposes the inlet. Highlight the witness actually returned, which may go through VI. In the separate proof case omitting VO, trace `H.r → VO → CV → P1.ho` in reverse only when that path is returned. The single-isolation plan for the baseline pump cuts D1, VS, VSR, V0 and VO. Expose both residuals, AS (120.0 PSI nominal) and AH (80.0 PSI nominal).

### `microgrid-500` · 22 nodes, 21 edges

```text
Z-GRID 0 350
GRID-13K(80,100) DS-13K(200,100) CB-13K(310,100)
M-13K(170,250) MV-LINE(310,250)
Z-XFMR 370 760
XFMR-1(470,250) CB-BESS(620,250) BUS-480(720,390) M-480(560,360)
CB-LOAD(620,480) CB-AUX(410,550) CRIT-LOAD(530,550)
Z-BESS 780 1200
BESS-DC(1120,250) INV-1(960,250)
CB-PV(840,390) PV-INV(960,390) PLC-ESTOP(1120,390)
M-DC(840,510) CAP-DC(960,480) DC-PV(1120,480)
GND-DC(960,570) GEN-PV(1120,580)
```

Run utility east through DS-13K and CB-13K, then south to MV-LINE, a vertical bar at x=310 from y=210 to 290 with M-13K west. Keep the backfeed spine on y=250. Face `INV-1.dc` east and `INV-1.ac` west, `XFMR-1.lv` east and `XFMR-1.mv` west. Tap INV-1.ac at (720,250) down to BUS-480, x=720 from y=340 to 480. This tap belongs to the inverter port. The four-hop witness bypasses the bus node. Take M-480 west at y=360 and CB-PV east at y=390. Run CB-LOAD west at y=480 then down to `CRIT-LOAD.a`. Route the separate grid feed around the left edge at x=30 to CB-AUX and `CRIT-LOAD.b` from the west. GEN-PV rises through DC-PV and PLC-ESTOP, then turns west into `PV-INV.dc`. Connect the same port south to CAP-DC and down to GND-DC. M-DC has coverage only.

**Reference incident.** Closing CB-BESS produces four right-to-left hops `BESS-DC → INV-1 → CB-BESS → XFMR-1 → MV-LINE`. Show 800 V DC, 480 V AC and 13.8 kV per equipment ratings. With a two-feed goal for CRIT-LOAD the baseline comparison uses CB-AUX. Mark PLC-ESTOP `Control only` and exclude it from credited isolation.

### `components/icons.tsx` · exactly ten engineering controls

Draw in `viewBox="0 0 16 16"` at 16px with `fill="none"`, `stroke="currentColor"`, 1.5px stroke, round cap and join. Use the following path data. Circle notation is `cx cy r`. Give the button its text alternative, hide the decorative SVG from assistive technology. Keep lens names as text. Native select indicators, state shapes and equipment symbols require no icon package.

| Name | Path `d` and additional geometry |
|---|---|
| `fit` | `M2 6V2H6 M10 2H14V6 M14 10V14H10 M6 14H2V10` |
| `zoomIn` | `M3 8H13 M8 3V13` |
| `zoomOut` | `M3 8H13` |
| `lock` | `M3 7H13V14H3Z M5 7V5a3 3 0 0 1 6 0V7 M8 10V11` |
| `verified` | `M5 8l2 2 4-4` and circle `8 8 6` |
| `hazard` | `M8 2L15 14H1Z M8 6V9 M8 11.5v.1` |
| `rovo` | `M2 2H14V11H8L4 14V11H2Z M5 6H7L9 4 M9 6H11` |
| `more` | Three filled, stroke-free circles `3 8 1.25`, `8 8 1.25`, `13 8 1.25` |
| `back` | `M14 8H2 M7 3L2 8L7 13` |
| `close` | `M3 3L13 13 M13 3L3 13` |

**Brand mark, separate from the ten.** Use a 24 × 24 viewBox with 2px round-cap ink stroke. Draw `M1 15H6 M18 15H23 M8 14L16 6`, hollow r=2 contacts centered at (7,15) and (17,15) and a short focus-colored registration tick `M17 2V4`. Paint contacts over stubs, keeping the blade gap visible. Use the mark once per Studio rail. No app tile or surrounding badge.

## 6. Verdict-first evidence sheet

`InspectorDrawer.tsx` owns one column of `clamp(300px, 25vw, 360px)` including its 1px left rule. Use 16px padding, 12px at widths under 320px. At y=12 show context and Back, y=36 the verdict, y=64 the reason or next action. Keep the verdict inside the first 100px for every selection. Let long reasons wrap below. Put one main action after the supporting facts, secondary details in native disclosures. In a 720px-high iframe the Hall 4 comparison button must be visible without scrolling. Sticky context holds the current block or drift text while the body scrolls. Reset scroll for a new object, preserve it during a refresh of the same object. Announce a changed verdict once with `role="status"`. Keep errors associated with inputs and focus the first invalid field.

### Live · level 0 and level 1

**Turnaround permit backbone.** Initial sheet is `Turnaround · N permits`. Use 52px minimum ruled rows. Line one contains a 12px status lamp, real Jira key, target ID and distinct personal-lock count. Line two contains the next missing fact or step. Examples `FAC-286 · P-201` and `Stored energy at A4` use illustrative Jira keys only. Bind to `permit.issueKey`. Row activation selects its target and opens level 1. Use a separate authorized Jira link via `openJiraIssue`. Selection from equipment with multiple permits opens the filtered rows first. A device without a permit shows position, rating, proof role, dependencies and `Explore in What-if`. Never silently choose one of multiple workers or scopes.

Sort by the following first match, then scheduled start and issue key. A solid triangle means backfeed, an outlined diamond with a slash means hold, missing evaluation or unverified topology, a half-filled circle means stored energy or missing evidence, a checked circle means proven, an open square means isolating or draft, a short horizontal line means restored. Use a text status beside every lamp. For restored permits with no active hold, skip missing-evidence classification. Retain the actual phase and a separate drift note. For restricted rows show `[Restricted Permit]`, allowed counts and physical path only. Suppress identities, hidden IDs, links, titles, aria labels, prompts, export fields and mutation affordances that could reveal restricted data.

**Permit detail.** Use the same `PermitStepper` in Studio and Issue Panel. Numbered 20px markers sit on a 1px vertical line, 36px minimum collapsed row height, 12px to content. Only the current step opens by default. Completed rows summarize evidence, future rows state the prerequisite. A hold pins the reason and blocks the affected progression while retaining authorized recovery and clearance. No free navigation to mark steps done.

The seven labels are the product's grouping of work around [29 CFR 1910.147(d)–(e)](https://www.osha.gov/laws-regs/regulations/standardnumber/1910/1910.147). The regulation covers preparation and shutdown as well as isolation, verification and release. Include site procedures, affected-employee notifications, authorized personnel and continuing checks where applicable. The UI provides decision support and records evidence. Qualified personnel and the applicable procedure govern work in the field.

| Step | Selection rule and contents | Only permitted progression |
|---|---|---|
| **1 Isolate** | New scope, unknown topology, invalid plan or missing safe positions. Show preparation, orderly shutdown, approved device list, required vs recorded positions, runbook order and proof. Exclude controls such as PLC-ESTOP. | `computeMinCut` and `generateSwitchingRunbook` are reads. Review the correct isolation positions before field recording. A candidate cut never updates permit scope by itself. |
| **2 Lock** | Approved scope with missing equipment/personal protection. Show device, secured position, lockbox, current worker and remaining claims. | `affixPersonalLock` for the authorized worker and scoped devices. Where the backend records isolation and affixing together, review both facts once here. Honor returned `ISOLATION_LOCKED` or an explicitly allowed transition. |
| **3 Release stored energy** | For each scoped residual list source exclusion, discharge device, actual route, epoch and earliest test. Skip with `No stored energy in scope` only when scope confirms it. | Record the field discharge through `toggleBleedValve` only under the server guard. Primary reachability or unknown evidence blocks it. Advance to meter entry once every required route and time gate permits testing. A residual may remain unresolved until that test. |
| **4 Verify 0.0** | Show each required meter, measured value, unit, instrument ID, time, procedure, freshness checks and remaining holds. Use the configured exact precision. | Submit `recordMeterEvidence`. Re-read the evaluation after each result. Respect automatic advancement to `ZERO_ENERGY_VERIFIED`. Otherwise show the permitted transition once, with reasons when barred. |
| **5 Work** | `ZERO_ENERGY_VERIFIED` offers a guarded start. `WORK_ACTIVE` shows protected scope, worker coverage, handover and any new exposure. | Record `WORK_ACTIVE` only when authorized and allowed. Never jump from `ISOLATION_LOCKED`. Request `CLEARANCE_REQUESTED` when the operator records completion. |
| **6 Clear** | `CLEARANCE_REQUESTED` lists inspection, personnel clearance, personal claims and remaining protected scopes. Surface the authorized exception procedure separately. | `releasePersonalLock` acts on the current worker's permitted claims. Retain protected workers and shared equipment locks. Check the server's next allowed transition after every response. |
| **7 Restore** | Clearance complete. Show the restoration runbook, remaining route and lock guards, field confirmations, notifications and restored record. | Show **Release Equipment Lock** for an active equipment lock only. Gate `releaseEquipmentLock` by authorization, `canReleaseEquipmentLock`, return-to-work holds and server reasons. Require closure of discharge routes or removal of ground before any re-energization. Follow the server's ordered steps and `RESTORED` transition. |

Use `permit.phase` for workflow position, `effectiveState` for holds and `canTransitionTo[target].allowed/reasons` for every phase request via `transitionPermitPhase`. Never assume that restoration of a permit releases all associated devices. If the service requires permit closure before releasing a shared device, keep the outstanding device review reachable through Live even after the permit closes. Keep `performShiftHandover` atomic. `emergencyRemoveLock` requires its existing off-site, contact, witness and return-notification checks. Block self-removal through the exception and active-work removal. An unresolved return hold stays visible. No UI path may emulate release by editing topology, directly changing observations or reducing a counter.

**Decay and test evidence.** Show trapped, discharging, eligible to test, recorded and invalidated as distinct states. Use the server's earliest eligible instant and server time for the current residual, discharge epoch and route. Display `Test eligible in 00:37` with `ceil(max(0, deadline − now)/1000)`, updating once a second from elapsed monotonic time, and `Earliest test · UTC` in detail. Recheck on visibility return and expiry. Never invent a decay constant or show modeled pressure as measured. A clock reaching zero means `Awaiting field test`. Missing required timing evidence, recharge or a changed epoch cancels the countdown and requests fresh state. Present `EVIDENCE_IMPLAUSIBLE` with the new earliest time. Preserve a path to record a real nonzero hazard when the backend permits it.

For every meter show the actual checklist behind [freshZero](../app/src/domain/zeroenergy/reachability.ts) and [evaluatePermit](../app/src/domain/zeroenergy/permit.ts). Use returned per-meter reasons or a shared browser-safe pure evaluation at the same snapshot and evaluation instant. Never pull Node crypto or backend services into the frontend bundle.

- Correct meter and permit, same isolation epoch, topology hash, procedure and unit. Include required meters and the scoped residual meters. For residual clearance, also require its discharge epoch, actual open route and evidence since the latest relevant bleed or route observation.
- Latest scoped measurement by timestamp, no future reading, within `maximumAgeSeconds` and strictly before `validUntil`. Every tied latest entry must pass. A simultaneous or newer nonzero reading on the meter supersedes zero across permits.
- Exact decimal string, including precision (`0.0` on the supplied meters), instrument ID and any applicable Live–Dead–Live result. No float rounding or generic `isExactZeroReading` as proof. Never prefill instrument evidence, zero, live values or attestations. Remove “Set 0.0” and “Test Live 12.4” everywhere.
- `missingMeterIds`, `unresolvedResidualIds`, scoped coverage, `blockingReasons` and `zeroEnergyVerified` remain authoritative. Distinguish an accepted reading from a proven permit. On `METER_LIVE_DETECTED` refresh even after a guarded response because an event may have committed. Re-evaluate ageing evidence with the backend, including the 60-minute boundary. Do not expire active work by local timer or freeze an old success on screen. Use the historical evaluation instant in replay.

Apply the same result to the meter, lamp, title readout, issue surfaces, certificate and printout. With no applicable permit, show the reading and time without a verified check. Where detailed inputs are unavailable label the check `Unavailable`.

**Observed vs Proven.** When the same target port differs under the same scenario, show two labeled rows from `observedReachability` and `proofReachability` or the returned divergence result. The example without VO shows `Observed · CV admits forward flow only` and `Proven · reverse leakage cannot be excluded` with the reverse path. Explain why the conservative graph withholds isolation credit. Do not report a physical leak unless observed. Incomplete reachability is `Unknown`. Keep the comparison inside the selected scope.

**Who Remains Protected.** Show one row per affected device with personal lock count, active permit keys, lock serial and holder where allowed, then release blockers. Join `activePersonalLocks[].permitIds` to claims, deduplicate by lock ID, and retain permits requiring protection even without a visible personal lock. For a proposed release, subtract just the selected claims and show the remaining unique holders and dependent permits as a forecast. Show `3 → 2 on TB-1` only when one distinct lock actually leaves. The returned `deviceLocks` determines eligibility after recording.

### What-if · one read-only sandbox

Opening this lens presents the current selection or a single preset suggestion, with requested position and service goal explicit. Select a device to add a proposed action, retain queue order, and rerun `simulateSwitch` on each edit. Offer undo and clear in the queue. Use the same service goal builder across Studio, issue simulator and command modal. For a selected rack, target `min(total feed ports, currently observed energized feed ports + 1)` unless the caller supplied a specific goal. Omit the goal for a site without a relevant load. Use observed ports exclusively for recorded feed state and SLA. Remove the `altNodeIds.has(node.id)` shortcut from both Feed B and verification styling.

Use one `<SimulationVerdictCard />` everywhere. First show `BLOCKED`, `No modeled conflict` or `Unknown · evidence incomplete` from `decision`, then the requested consequence, ordered witness, affected permits and counts, followed by the comparison. Prefer a returned witness for the selected protected target, then the longest physical route, then lexical edge order. For a lock-only block, show the reason without drawing a path. Use `allBlockingPermits` for the total, distinguish `newlyExposedPermits` and list any recharged residuals. Keep the original verdict when switching comparisons.

| `safeAlternative` | Render |
|---|---|
| Absent | Omit comparison. Keep the actual decision. |
| `OPTIMAL` or `FEASIBLE_UNPROVEN` with actions | Show ordered changes, path and held locks. Label the latter `Feasible · optimality unproven`. `Compare QB route` toggles the dashed trace and modeled outcome. Use the actual device name. |
| Either feasible status, zero actions | `Service already available · No change required`. No warning, action or execution path. |
| `INFEASIBLE` | `No feasible restoration found` with the returned reason. |
| `SEARCH_INCOMPLETE` or missing required evidence | `Search incomplete` or `Unavailable`. No claim of impossibility or proof. |

**Record boundary.** No live mutation buttons, forms, callbacks or implicit writes in What-if, including the issue and command simulators. `Review in Recorded State` exits the lens and transfers only the candidate actions and their input stamp. In Live, refresh the head, reject changed inputs, re-simulate the next allowed step and display recorded position, intended position, protected permits, operator and revision. Only `NO_MODELED_CONFLICT` on an eligible unlocked device can proceed. Require an initially empty attestation, “I confirm this field operation was performed and the displayed position matches my observation.” Then enable **Record Field Operation**. Call `operateUnlockedDevice` once for that step. Require fresh review after every result. A browser checkbox alone never implies persisted attestation. Never auto-loop a sequence, execute the original blocked request, expose “Execute Safe Switch” or imply remote actuation.

### Barriers · N-1

Run `analyzeN1Resilience` once per selected site revision on entry. Put the list inside the sheet with no extra canvas panel. Sort `deviceImpacts` by `SINGLE_POINT_SAFETY_BREACH`, `SPOF_LOAD_BLACKOUT`, `DEGRADED_REDUNDANCY`, `DEFENSE_IN_DEPTH_OK`, then active work first, most affected permits first, device ID and fault mode. Each row shows shape, device, fault, consequence and affected count. Collapse unaffected rows as a final disclosure. Row activation highlights the actual returned breach witness and target on the still-visible drawing, updates the HUD, and reveals scoped mitigation and load tier. A blackout without a witness highlights the affected load only. `INCOMPLETE` remains visible even if the list is empty. Never call fault injection or change recorded redundancy from a modeled impact.

## 7. Unified bottom time rail

One 56px rail spans the entire iframe. Use `minmax(0,1fr) 64px minmax(0,1fr)` with `NOW` centered within 1px. Use a 16px caption line, 32px interaction band and 4px vertical padding. Each half has one expansion trigger with `aria-expanded`. Expanding one closes the other, keeps the 56px axis visible and reveals only that half's detailed rows across the available width. Below 520px keep the two labels, counts and NOW, moving detail into expansion. NOW separates event order from planned clock time. Its position carries no invented timestamp.

**Left · SHA-256 Ledger.** Map `#1…#N` to evenly spaced beads in sequence order. Show endpoints, selected number and event type on focus. Use 6px circles, 10px selected diamond, a continuous 32px high range hit area and snap to the nearest event. When pitch falls below 10px, group adjacent beads visually while keeping every integer reachable through the native range control, detailed list and keyboard. Arrow keys step one event, Home/End select first/last. For N=1 center one selectable genesis bead. For N=0 show `No events` and disable scrubbing. Clicking #N still inspects history. Only NOW resumes recorded state.

- Update the thumb locally while dragging. Request the last selected `getReplayFrame({siteId,sequence})` after 100ms quiet or immediately at release, deduplicating identical requests. Keep the last frame labeled with its actual sequence until the next arrives. A mismatch, unavailable frame or stale response cannot display as the requested sequence.
- Render snapshot, observations, proof, locks, evaluation, schedule and deltas from that frame alone. Show `#1 · Facility seeded · 4 permits · 3 zones` for a matching example, with baseline details collapsed. For later blocks show actor if visible, UTC time, event and at most three changed facts before `All changes`. Keep raw hashes, verification and existing ledger export in expanded details. Honor live Jira redaction on historical data. Discard sensitive frame caches on exit or access change. On NOW fetch current state before restoring controls.

**Right · SIMOPS.** Default horizon `08:00–16:00 UTC`, extend outward to whole hours covering all before/after windows. Use `turnaroundAnchorIso` plus minute offsets, show day offsets across midnight. Use half-open intervals `[startMinute,endMinute)`. Render fixed work with square caps and a lock, proposed changes as an outline beside the solid recorded bar. Expanded view uses one 32px row per permit grouped by zone, an outside key column and aligned hour ticks. Place time labels outside bars too narrow for the text. Preserve all rows through local scrolling. Calculate finish from the maximum displayed end minute. `720` minutes from midnight reads **Finish 12:00**. Show `No windows` for an empty schedule. Report conflict count separately from spatial collisions.

- Mark a spatial overlap by a notch on the compact axis and a short hatched interval clipped to the two involved rows in detail. Use a dependency connector for `PREREQUISITE` and an end tick for `WINDOW_BOUND`. No full-height conflict bands.
- A selected `SPATIAL_HAZARD` alone may hatch the drawing. Require its own `zonePair` and `overlapStartMinute ≤ minute < overlapEndMinute`. Selecting the conflict moves the cursor to overlap start. Use only the unique members of that pair (one for a same-zone conflict), never the union of all conflicts or a permit-scope fallback. Draw 1px 45° strokes 12px apart inside those zone boundaries, behind hardware. Clear on deselection, leaving that interval, NOW, repaired view without that conflict, site change or lens exit. At rest, **zero hatched zones** even with unresolved conflicts.
- For the selected shared device show a 4px lock-colored **Lock Holdover** bar beneath its dependent windows. Use `deviceLocks[id].activePermitIds` and the displayed allocations. From the selected permit's finish to the latest later finish among the other still-dependent permits, draw a capped segment labeled `Planned coverage through HH:MM`. For Hall 4's shared TB-1 this can span 10:00–11:00. No later finish means no extension. Missing dependent allocations yield `Release time unknown`. The bar never schedules automatic removal or overrides live release blockers.
- `Preview repair` calls `optimizeSimops({siteId,commit:false})`. A feasible preview requires `status ∈ {OPTIMAL, FEASIBLE_UNPROVEN}` **and** zero `repairedConflicts`, every input permit allocated exactly once, valid durations, unchanged fixed and active starts, and the same captured site stamp. Label the second status `Feasible · optimality unproven`. `UNKNOWN`, `INFEASIBLE`, partial data or changed inputs never earn a success message, even with an empty conflict array. Show the reason and keep the recorded windows. For the initial Hall 4 plan explain `2 conflicts → 0` as one prerequisite and one spatial overlap. The hot-work window moves from 09:30–10:30 to 11:00–12:00.
- Show changes and affected Jira keys before `Review in Live`. Enable `Record schedule` only for a current, changed, authorized, feasible plan. Confirm once and use `commit:true` with current stamp and command ID. Replace the preview only with the returned site or a successful refresh. Surface `syncWarnings` separately from ledger success. Use this same rule in the command modal and Rovo draft review.

## 8. Secondary surfaces

### First run · `OnboardingCard`

Open directly on the drafting stage with a 360px **left** scenario column and the full remaining width for a live read-only SVG preview. At widths under 760px put the selected incident and 260px-high drawing above the remaining controls in a scrollable first-run view. Keep the project picker scoped, use three 72px minimum radio rows with an incident and a small ticket count. Default to Hall 4. Changing the selection immediately redraws the real preset geometry through the same renderer. Use browser-safe blueprint data extracted from fixture construction, with no mock Jira identities, private data, fake verification, resolver write or Node-only import.

| Scenario | One sentence | Example issues |
|---|---|---:|
| Hall 4 | Rack R4 is dark, but closing TB-1 would expose three protected permits. | 4 |
| Process Unit 200 | A failed-open bypass leaves the pump exposed even when the inlet is shut. | 3 |
| Substation 500 | Closing the battery tie could backfeed a line crew through the step-up transformer. | 3 |

One primary action `Seed example facility`, adjacent copy `Creates 4 example issues in FAC · removable from More` with real values. Keep `Start blank` as a secondary text choice using the existing custom flow. Keep filtered project reasons collapsed when compatible projects exist. With none, show the specific recovery and project link. On submit prevent duplicates and display actual work in progress. On failure keep selection and offer retry after checking for partial creation. On success bind the returned site, show the real Jira keys and reveal observed energized routes outward from sources **once over 1.1s**. No reveal on selection, page refresh or reduced motion.

### Jira and command surfaces

| Surface | Contract |
|---|---|
| `IssuePanelView` | Replace the 185px mini-map with one 36px mono energy strip, e.g. `UPS-B ─ TB-1 [lock 3] ─ BA ─ P-201` using the SVG lock and real count. Label `Recorded`, `Proof` or `What-if` from the path source. Use a returned witness, or show the isolation devices as a list if no ordered path exists. A narrow strip scrolls horizontally with a complete text alternative. Reuse the seven-step component, read-only simulation card, drift, runbook and unbound quick bind. Hide the stepper's live controls during simulation. |
| `IssueContextView` | Keep the dynamic Jira lozenge in sync with the resolver. Precedence is backfeed hazard, verified shared lock (N), verified zero, unverified, isolating. Below it use two lines only, e.g. `Blocked · stored energy A4` and `Next: vent BV4, then 0.0 at ME, MG` when the route is permitted. Derive both from the selected permit. A guard or drift replaces the lower-priority explanation. Link to the panel or Studio for detail. Unbound gets `No permit linked` and a bind entry. |
| `GadgetView` | Replace the donut and KPI cards with a semantic table. Columns are `Facility / Permit`, `Hazard or readiness`, `Next action`. Prioritize backfeed, drift or missing evidence, trapped residual, schedule conflict, then ready. One most urgent row per permit with remaining count and one summary per site for All Facilities. Use the same lamps, real Jira links, verified/total and lock counts. Show incomplete loads explicitly. Retain site selection, edit submission and scoped `JIRA_DASHBOARD_GADGET_REFRESH`. Under 420px fold next action into the second cell. |
| `CommandModalView` | Open to the requested command. Backfeed reuses `SimulationVerdictCard`, goal builder and path strip, with service-already-available handled before the failure branch. SIMOPS reuses the schedule preview and gate. Hand off to Studio for Live recording with explicit site and step review. No inline execution. Close through `closeForgeView` and restore host focus. |
| `AutomationConfig` | Apply typography, form spacing, error and theme rules only. Preserve validation, smart values, bridge submit handling and host event contracts. |

### Runbook, certificate and printed danger tag

Use the same server-generated runbook order, intermediate proof, unmet steps, visible holders and scoped evidence for review and export. Read-only modes may inspect historical evidence only if clearly labeled and sourced from their frame. Never combine a live runbook and a historical snapshot. Keep the document white with black ink in both themes.

- Replace the dark mock card and `buildSha256MatrixCells` with one **360 × 600 SVG** tag using the existing `buildLockoutTagSvg` geometry. Render one trusted SVG tree in preview and serialize that very tree for the client-side download. Escape all dynamic text. No raw untrusted markup or remote renderer. On desktop use a 360px print column beside the ordered text. Stack under 760px.
- White stock, 5px black perimeter inset 6px, grommet center (180,30) outer radius 14 and inner radius 8. Black field (20,52,320,96), red `#A41835` oval with 4px white keyline, centered white 38px bold **DANGER**. Red band (20,156,320,36), 18px white **DO NOT OPERATE**. This is the `[ DANGER ] DO NOT OPERATE` warning. The [1910.147(c)(5) reference](https://www.osha.gov/laws-regs/regulations/standardnumber/1910/1910.147) informs warning and identifying content. The artwork cannot establish material durability, attachment strength or site compliance.
- From y=208 to 420 show equipment ID and rating, facility/revision, permit, identity of the person applying the device, device/serial, applied UTC, stored-energy and verification status. Use one identified lock per tag. If essential identity or data is missing, restricted or too long to fit, label `Preview only · incomplete` and withhold the field tag. Never truncate a safety identifier. Keep the complete permitted roster on the certificate.
- Choose a **SHA-256 verification strip** at y=432–540. Print `Ledger head · #N` and all 64 hexadecimal characters as two lines of 32 mono digits plus the actual browser status. Explain `Compare with Ledger #N`. Remove QR-like grids, shortened seals and scan instructions. Use the bottom 48px for decision-support and applicable site removal-procedure notes. Do not issue a verified certificate while checks are missing. Mark examples and incomplete evidence explicitly.
- Retain local SVG and printable HTML downloads. Use semantic HTML tables, headings and escaped text for the standalone certificate. For in-app printing put rules only in `styles.css` under `@media print`. Keep the repeated title block, full digest, captured UTC, applicable references and row groups intact across page breaks. Revoke temporary Blob URLs after download. No new QR dependency, inline style attributes, runtime style elements or print service.

## 9. Component file map and Round 2 gates

Paths in the first column are relative to `app/static/zeroenergy-ui/` unless prefixed by `app/`. These are implementation instructions. This specification itself changes no runtime file.

| File | Responsibility and retirement |
|---|---|
| `src/bridge.ts`, `src/main.tsx` | Install section 2 before rendering, retain standalone query isolation, bridge fallback and cleanup. |
| `src/App.tsx`, `src/styles.css` | Mount resolved surface scopes, constrain Studio only, replace mixed paint, global card styling, all infinite keyframes and old breakpoints. Keep auth/retry alerts reachable within the active surface. |
| `src/surfaces/CommandStudio.tsx` | Own lens, time, selection, request versions, Live handoff, rail, expanded row and exclusive overlays. Replace mode/drill flags and KPI stack. Share head checking with Rovo. |
| `src/components/GuidedJudgeTour.tsx` | Move the existing MCP content to More. Remove the drill strip, duplicate shortcuts and unused dispatch code after migration. |
| `src/components/SchematicCanvas.tsx` | One viewport, fit, keyboard navigation, recorded and scenario layers, title block, Menger lanes and focused collision. Remove universal hull, mini-only fit and alternative feed mutation. |
| `src/components/scadaSymbols.tsx` | Glyphs and terminal offsets for all 20 kinds, shared mark geometry, discharge contact, brackets and shape states. |
| `src/components/icons.tsx` (new), `public/icons/zeroenergy-logo.svg`, `public/icons/gadget-thumb.svg` | Ten controls, interrupted conductor, matching packaged Jira mark and one-line thumbnail. |
| `app/src/domain/zeroenergy/fixtures.ts`, `app/src/domain/zeroenergy/microgridFixture.ts` | Apply section 5 at construction. Extract the three shared drawing blueprints into a browser-safe module at `app/src/domain/zeroenergy/drawingBlueprints.ts`. Keep hashing and private seed data outside it. |
| `src/components/OnboardingCard.tsx`, `src/mockData.ts` | Render shared blueprints, project recovery, custom entry and seed reveal. Match real port IDs in the lazy standalone fixtures. Never import mock data into the production entry. |
| `src/components/InspectorDrawer.tsx`, `src/components/PermitStepper.tsx` (new) | Live equipment and permit sheet, evidence checklist, decay, protection breakdown, attestation and guarded step dispatch. Use the stepper on the issue panel too. |
| `src/components/SimulationVerdictCard.tsx` (new) | One pure verdict renderer and shared goal/alternative selection for Studio, issue panel and command modal. Accept only read, compare and review navigation callbacks. |
| `src/components/ResilienceOverlayPanel.tsx` | Render ranked rows inside the evidence sheet, removing the overlay shell. |
| `src/components/PermitsTab.tsx`, `src/components/TopologyEditor.tsx` | Adapt existing management forms to their lens sheets. Retain import, export, layout, scope, binding, verification and guard behavior. |
| `src/components/ReplayScrubberBar.tsx`, `src/components/AuditLedgerTab.tsx` | Left time range, genesis summary and expanded event detail. Reuse the chain verifier and export. Eliminate independent replay and audit navigation. |
| `src/components/SimopsTimeline.tsx` | Right time range, collision inspection, holdover, strict repair checks shared with commands, and reviewed commit. |
| `src/components/HandoverAndE3Modal.tsx`, `src/components/RunbookAndCertificateModal.tsx` | Retain guarded dialogs, focus management and evidence. Replace matrix and mock preview with the actual SVG tree and digest strip. |
| `src/utils/cryptoAndFormat.ts` | Reuse canonical JSON, Web Crypto, short hashes and UTC formatter. Add the shared deduplicated equipment heading. Never use numeric-zero formatting for proof. |
| `src/surfaces/IssuePanelView.tsx`, `src/surfaces/IssueContextView.tsx` | Shared stepper, path strip, compact lozenge and two evidence lines. Remove duplicate meter and verdict logic. |
| `src/surfaces/GadgetView.tsx`, `src/surfaces/CommandModalView.tsx`, `src/surfaces/AutomationConfig.tsx` | Replace gauge, unify verdicts and schedule gates, preserve edit, submit, refresh and close behavior. |
| `app/tests/ui-smoke.spec.mjs` | Replace obsolete selector, hero, drill, hull, standalone overlay and matrix assertions with functional equivalents. Retain nine routes, 20 node kinds, lazy mocks, authorization, redaction, tamper and layout tests. |

**CSS and CSP gate.** Keep the existing [Forge permissions](https://developer.atlassian.com/platform/forge/manifest-reference/permissions/) and resource boundary. Use Vite's packaged stylesheet, class names, data attributes, local SVG fragments and numeric SVG geometry/presentation attributes such as `d`, `x`, `transform` and `fontSize`. Zero `style={{`, other style props, string style attributes, imperative style mutations, injected stylesheets, remote fonts, analytics, external image fetches or CDN scripts. Use local system fonts and packaged paths. No `unsafe-inline` relaxation, Node built-ins in client bundles, remote QR generation or direct Jira REST calls from components. Route host navigation, Rovo and data through the existing bridge. Scan the production build and inspect runtime DOM, console and network in the Forge iframe, excluding host-injected theme resources from app-owned style counts. Fail on any app CSP violation.

### Round 2 acceptance checklist

Reviewers score independently at 100% zoom. Record route, fixture, state, iframe dimensions, theme, measured result, capture and score for each row. A missing demonstration is unverified. Every row must clear 9.5 for every reviewer. A mean cannot mask a failed gate. Any false proof, leaked identity, unintended write or hidden hazard blocks release regardless of score.

| # | Council parameter | Evidence required for acceptance |
|---|---|---|
| 1 | First-Impression Bespoke Identity | Cold start immediately shows a recognizable live one-line, three incident choices and one seed CTA. Remove the wordmark in a capture and identify the product by contacts, grid, title block and permit sheet. Zero decorative cards or emoji. |
| 2 | Spatial Hierarchy & Viewport Budget | Measure all six section 3 sizes within 1px, plus 759px and 390px widths. Verify 48/56 rails, no host scroll or wrapping, active sheet at 760px with Rovo, ≥90% fitted extent on one axis and unchanged stage bounds entering Barriers. |
| 3 | Typography & Density | At Fit inspect all 66 preset IDs at ≥11 CSS px, no overlaps or duplicate headings, aligned times and decimals, unclipped units, long Jira keys and localized operator names. At 200% zoom retain every action and readable text. |
| 4 | Color Discipline & ISA-101 Restraint | Verify 60 contrast pairs and rendered SVG fills. Record 10 seconds of still idle drawing. Test grayscale, forced colors, single 950ms witness, no repeated sweeps on refresh and zero motion with either reduction setting. |
| 5 | SCADA Schematic Visual Craft | Trace Hall 4, reverse CV proof and the four-hop microgrid path in both modes. Inspect every junction, gap, real earthing contact, independent-port separation, comparison ticks and cut bars. Tamper with one certificate path and require proof withdrawal. Save a layout, mutate a meter, resize and change site. Verify camera behavior at each step. |
| 6 | Inspector Ergonomics | Verdict within 100px and comparison above the fold at 720px. Test missing, expired, tied, superseded, wrong-epoch and premature evidence, active work after 60 minutes, both Process residuals, reaccumulation, blocked ground, remaining shared claims, release refusal and eventual authorized equipment release. |
| 7 | Navigation & Mode Anti-Bloat | Keyboard-only pass through five lenses, Back, Escape, time range and dialogs with restored focus. Spy on resolver calls during What-if, Barriers and replay. Require zero writes. Exercise wrong-order responses, changed stamps, Rovo success, failure, timeout and cleanup. |
| 8 | Light/Dark Parity | Capture explicit dark/light, auto under both OS choices, missing mode, late bridge (>150ms), host change without reload and OS change under explicit light. Assert resolved theme, ink and background from computed styles. No white-box flash or layout movement. |
| 9 | Multi-Surface Cohesion | Compare the same permit across global/project, panel, context, gadget, command and print. Exercise restricted identities and empty states, already-available service, incomplete solver with zero conflicts, same-zone and adjacent overlaps, genesis and redacted replay, invalid ledger, and print preview/download equality. |
| 10 | 60-Second Judge Narrative Flow | Complete the timed Hall 4 walkthrough below at normal scale without manual zoom, a tour strip, synthesized meter evidence or any field mutation. The observer can explain who is protected and what changes in the comparison. |

**Timed walkthrough.** 0–10s select Hall 4 and seed the example in an authorized test project. 10–20s point to R4 at 0N and the three locks on TB-1. 20–32s choose What-if and model closing TB-1. Follow the three arrows to P-201 and read the affected permits. 32–42s compare QB, keeping recorded R4 at 0N. 42–52s return to Live and inspect A4 and the required meters. 52–60s select the collision notch, identify the two zones, then return to NOW and read the ledger status. Do not manufacture a successful verification to finish the demo.

**Implementation verification.** Run `npm run ui:build`, `npm run ui:smoke`, then `npm run app:verify` from the repository root. Confirm whether the smoke script actually ran browser assertions or its SSR/HTTP fallback. Capture real Jira Firefox light and dark evidence, including Rovo beside Studio, at 100% zoom. Use `?surface=global`, `project`, `issuePanel`, `issueContext`, `gadgetView`, `gadgetEdit`, `cmdBackfeed`, `cmdSimops` and `automationConfig` with `&theme=light`, `dark` and `auto` for standalone regression checks. Record any skipped run and its reason. Type checking, SSR and static contrast arithmetic alone cannot establish this audit score.

## Appendix — reproducible design-data check

From the repository root on Node 24.22+ run the following command against this document. It reads the tables, runs the existing TypeScript fixtures in memory, applies the proposed layout to the snapshots and checks the hashes and incident results. It writes no files. It does not test rendered pixels or future backend contracts.

```sh
sed -n '/^```js$/,/^```$/p' specs/05-bespoke-ui-design-system.md | sed '1d;$d' | node --input-type=module
```

```js
import { registerHooks } from 'node:module'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
registerHooks({ resolve(id, ctx, next) {
  return next(/^\.\/\w+$/.test(id) ? id + '.ts' : id, ctx)
} })
const base = './app/src/domain/zeroenergy/'
const { buildHall4Fixture, buildProcess200Fixture } = await import(base + 'fixtures.ts')
const { buildMicrogrid500Fixture } = await import(base + 'microgridFixture.ts')
const { evaluateAndRepairSimops } = await import(base + 'simops.ts')
const fixtures = [buildHall4Fixture, buildProcess200Fixture, buildMicrogrid500Fixture]
const options = {siteId:'demo',projectKey:'FAC',currentUser:{accountId:'test',displayName:'Test'},nowIso:'2026-01-01T00:00:00Z'}
const { computeTopologyHash } = await import(base + 'topology.ts')
const { simulateSwitchAction } = await import(base + 'switching.ts')
const { computeMinimumIsolation } = await import(base + 'isolation.ts')
const md = readFileSync('specs/05-bespoke-ui-design-system.md', 'utf8')
assert.equal(md.match(/^\| \d+ × /gm).length, 6)
assert.equal(md.match(/^\| \d+ \| /gm).length, 10)
for (const [,link] of md.matchAll(/\]\(([^)]+)\)/g)) {
  if (!link.startsWith('https://')) readFileSync('specs/'+link)
}
for (const [_, w, h, sheet, x, y, percent] of md.matchAll(/^\| (\d+) × (\d+) \| (\d+) \| (\d+) × (\d+) \| ([\d.]+)%/gm)) {
  assert.equal(+sheet, Math.max(300, Math.min(360, w/4)))
  assert.equal(+x, w-sheet)
  assert.equal(+y, h-104)
  assert.equal(+percent, Math.round(1000*x*y/(w*h))/10)
}
const rows = md.split('\n').filter(line => line.startsWith('| `--ze-'))
assert.equal(rows.length, 13)
const luminance = hex => hex.match(/../g).reduce((sum, pair, i) => {
  const c = parseInt(pair, 16) / 255
  return sum + [.2126,.7152,.0722][i] * (c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4)
}, 0)
for (const mode of [0, 1]) {
  const L = rows.map(row => luminance(row.match(/#[0-9A-F]{6}/g)[mode].slice(1)))
  for (const [i, fg] of L.slice(3).entries()) {
    const min = Math.min(...L.slice(0,3).map(bg => (Math.max(fg,bg)+.05)/(Math.min(fg,bg)+.05)))
    assert(min >= 5.4)
    assert.equal(min.toFixed(2), rows[i+3].split('|')[4].trim().split(' / ')[mode])
  }
}
const fence = String.fromCharCode(96).repeat(3)
const blocks = md.split(fence+'text\n').slice(2).map(s => s.split(fence)[0])
assert.equal(blocks.length, 3)
for (const [i, build] of fixtures.entries()) {
  const snapshot = build(options)
  const t = snapshot.topology
  const positions = [...blocks[i].matchAll(/([\w-]+)\((\d+),(\d+)\)/g)]
  assert.deepEqual(positions.map(m => m[1]).sort(), t.nodes.map(n => n.id).sort())
  assert.equal(t.edges.length, [23,21,21][i])
  const zones = [...blocks[i].matchAll(/^(Z-[\w-]+) (\d+) (\d+)$/gm)]
  assert.deepEqual(zones.map(m => m[1]), t.zones.map(z => z.id))
  for (const [j, [, , x, right]] of zones.entries())
    t.zones[j].bounds = {x:+x, y:0, width:+right-x, height:640}
  for (const [, id, x, y] of positions) {
    const n = t.nodes.find(n => n.id === id)
    const b = t.zones.find(z => z.id === n.zoneIds[0]).bounds
    assert(+x >= b.x+24 && +x <= b.x+b.width-24 && +y >= 24 && +y <= 616, id)
    n.layout = { x:+x, y:+y }
  }
  assert.equal(computeTopologyHash(t), snapshot.topologyHash)
  const plan = evaluateAndRepairSimops(snapshot)
  assert.equal(plan.status, 'OPTIMAL')
  assert.equal(plan.optimalMakespanMinutes, 720)
  assert.equal(plan.repairedConflicts.length, 0)
  const serviceGoal = [{targetNodeId:'R4',minEnergizedPorts:1}, undefined,
    {targetNodeId:'CRIT-LOAD',minEnergizedPorts:2}][i]
  const deviceId = ['TB-1','V0','CB-BESS'][i]
  const result = simulateSwitchAction(snapshot, [{deviceId, desiredPosition:i===1?'OPEN':'CLOSED'}],
    {nowIso:options.nowIso, serviceGoal})
  assert.equal(result.decision, 'BLOCKED')
  assert.equal(result.safeAlternative?.actions[0]?.deviceId, ['QB',undefined,'CB-AUX'][i])
  if (i === 0) {
    assert.equal(result.allBlockingPermits.length, 3)
    assert.equal(plan.initialConflicts.length, 2)
    assert.equal(plan.after.find(a => a.permitId==='DC-104').startMinute, 660)
    assert.deepEqual(result.safeAlternative.energizedPathNodeIds, ['UPS-B','QB','BB','PDB','R4'])
    assert.deepEqual(plan.initialConflicts.find(c => c.kind==='SPATIAL_HAZARD').zonePair.sort(),
      ['Z-COOL','Z-POD'])
  }
  if (i !== 1) {
    const path = i === 0 ? 'UPS-B TB-1 BA P-201' : 'BESS-DC INV-1 CB-BESS XFMR-1 MV-LINE'
    assert(result.allBlockingPermits.some(p => p.witnesses.some(w => w.nodeIds.join(' ') === path)))
  }
  if (i === 1) assert.deepEqual(computeMinimumIsolation(snapshot,'P1').isolators
    .map(r => r.deviceId).sort(), ['D1','V0','VO','VS','VSR'])
  console.log(t.id, positions.length, 'positions checked')
}
console.log('60 contrast pairs and three fixture scenarios passed')
```
