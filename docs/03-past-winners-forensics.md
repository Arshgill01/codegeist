# Past Atlassian Codegeist Winners Forensics (2023–2025)

> **Primary Sources:** [Codegeist 2025 Winners](https://www.atlassian.com/blog/development/meet-the-winners-of-codegeist-2025-atlassian-williams-racing-edition) · [Codegeist 2024 Winners](https://www.atlassian.com/blog/development/codegeist-2024-winners) · [Codegeist Unleashed 2023 Winners](https://www.atlassian.com/blog/development/codegeist-unleashed-2023-winners) · [7 Tips for Award-Winning Apps](https://www.atlassian.com/blog/development/7-tips-for-creating-award-winning-apps)

---

## 1. Codegeist 2025: Atlassian Williams Racing Edition (Announced Feb 2026)

### Main Podiums

| Placement | Apps for Software Teams | Apps for Business Teams | Apps for Specialized Industries |
| --- | --- | --- | --- |
| **1st ($15k)** | **Secure Notes for Jira** *(3-person team at Tempo — built as personal project, not a Tempo product)* | **Frank.** *(Avisi Apps)* — **also won Best Rovo Apps** | **FleetOps** *(Deiser / Devoteam)* — **also won Best Rovo Apps** |
| **2nd ($8k)** | **Sherlock Sync** | **Sidekick4All** — **also won Best Rovo Apps** | **YardMaster** *(2-person indie team)* — **also won Best Rovo Apps** |
| **3rd ($5k)** | **AI Backlog for Jira** *(solo creator)* — **also won Best Rovo Apps** | **File Field Cloud** — **also won Best Runs on Atlassian** | **Compliant Workflows for Jira** *(solo creator)* |

### All Bonus Track Winners (6 Winners Each)
- **Best Rovo Apps (6):** *AI Backlog for Jira, FleetOps, Frank., Sidekick4All, Smart Data Generator for Jira, YardMaster* — **5 of 6 also placed on a Main Category Podium (2 won 1st Place).**
- **Best Runs on Atlassian (6):** *Graph Goose, Asset QR Manager, Immutable Ledger for Jira, Manufacturing 3D Visualizer, PitStop – Comment Manager, File Field Cloud*
- **Best Apps Built Using Rovo Dev (6):** *Sync for Confluence, Risk Manager, EpicStory, PitstopX, Rovo Autonomous Team Orchestrator, DevOps Commander* — *(0 of 6 placed on main podium)*

### Deep-Dive Lessons From 2025 Standouts
- **Secure Notes for Jira (1st Software):** Narrow, genuinely hard engineering (client-side zero-trust encryption + burn-after-reading + auditability inside Jira) beat generic AI chatbots without needing AI at all.
- **Frank. (1st Business + Best Rovo):** Avisi interviewed HR pros first. The Rovo agent wasn't the product — it was the permission-safe employee access layer over a real Jira+Confluence HR operational model.
- **FleetOps (1st Specialized + Best Rovo):** Photo → structured classification → Jira Assets vehicle match → ticket + explicit *missing-information clarification branch* (proved it wasn't a brittle happy-path demo).
- **Solo & 2-Person Podium Winners Prove Lean Teams Can Place High:**
  - *AI Backlog for Jira* (1 creator, 3rd Software + Best Rovo): Strategic allocation + capacity + dependency constraints generating editable draft sprints.
  - *Compliant Workflows for Jira* (1 creator, 3rd Specialized): Regulated workflow configuration, not a generic compliance chatbot.
  - *YardMaster* (2 creators, 2nd Specialized + Best Rovo): Physical dock/parking allocation + QR + Jira transitions + Confluence manifests.
  - *Sherlock Sync* (2nd Software): Bitbucket merge → Forge queue → updated Confluence docs & diagrams → Slack notification.

---

## 2. Codegeist 2024 ("System of Work")

| Category | 1st Place | 2nd Place | 3rd Place |
| --- | --- | --- | --- |
| Teamwork Foundations | **Capable Images for Confluence** | File Approvals for Jira | JiraDoc AI |
| World-Class Software Dev | **Compass Whiteboard** | Integrate with AWS for Jira | Flowsense |
| High-Velocity Service Mgmt | **Runbook Rabbit** *(+ Best Rovo)* | Apwide Booking | SLA Insights & Bottlenecks |
| Executive Strategy & Planning | **Campaign Analyser** *(+ Best Rovo)* | Budgety *(+ Best Rovo)* | Team Stress Analytics |

- **All 3 Best Rovo Integration winners** (*Runbook Rabbit, Campaign Analyser, Budgety*) also placed on a Main Podium.
- **Runbook Rabbit (Solo-Friendly Blueprint):** Dynamically selected relevant runbook sections as ticket context changed and pointed humans to exact supporting text — precision citation beats generic retrieval.
- **Compass Whiteboard:** Visual graph that *mutates* relationships and evaluates scorecards — not a read-only visualization toy.

---

## 3. Codegeist Unleashed 2023 (Generative AI Wave)

- **1st Place Winners:** *Ada AI* (Bitbucket PR review w/ Jira context), *Tably* (solo dev turning unstructured Confluence pages into editable typed tables/databases), *Gomood* (persisted customer sentiment into Jira fields & reports, also Live Stage winner).
- **2026 Takeaway:** Capabilities that won 1st place in 2023 (PR summaries, ticket TLDRs, sentiment tags) are now commodity baseline inside native Rovo Studio.

---

## 4. Six Grounded Takeaways From 3 Years of Winners

1. **Podium + Bonus Overlap Is Strong Correlation, Not Magic Points:** 5/6 Best Rovo winners in 2025 and 3/3 in 2024 also placed on a main podium. That reflects strong product-level coherence (the agent was inseparable from the operational system) — not hidden points for bolting on extra modules.
2. **Rovo Studio Killed Wrapper Apps (Nov 2026 Release):** Native Rovo Studio now builds no-code agents, automations, and lightweight apps via natural language. Every Forge app must justify why real code is required (deterministic traversal, temporal joins, constraint math, state mutations, provenance calculation).
3. **Show a Real Counterexample / Missing-Info Branch:** Judges explicitly filter out "single hardcoded demo paths." Show live recomputation when an input changes, a constraint breaks, or evidence is missing/invalidated.
4. **Sharp Domain Bounds Beat Sprawling Suites:** Solo/2-person podium winners (*Tably, Runbook Rabbit, AI Backlog, YardMaster, Compliant Workflows*) all mastered **one undeniable operational transformation** with a real changed artifact.
5. **Avoid Live 2026 & Marketplace Competitor Collisions:**
   - ⚠️ **Live Codegeist 2026 Entrant:** **[Precedent](https://community.developer.atlassian.com/t/precedent-check-jira-issues-rovo-chats-and-coding-agents-against-your-teams-adrs-codegeist-2026/104238)** already checks Jira issues against Confluence ADRs with `rovo:agent`, `rovo:skill`, and 4 `rovo:mcp` tools + eval metrics.
   - ⚠️ **Live Codegeist 2026 Entrant:** **[Modelpin](https://community.developer.atlassian.com/t/feedback-wanted-modelpin-codegeist-2026-turns-ai-model-shutdown-dates-into-jira-work-items/104697)** already turns retirement/shutdown dates into Jira migration work items.
   - ⚠️ **Existing Marketplace Collisions:** *What's New for Jira* (release announcements), *Questionnaire Drafter / SwiftServ* (RFP answer drafting), *Quality Events for Jira* (generic CAPA / root-cause AI).
6. **Strictly Banned "AI Slop" Tropes:**
   - ❌ Ticket / Confluence / meeting summarizer or standup writer
   - ❌ AI sprint planner / story point estimator / backlog priority list
   - ❌ Generic Confluence Q&A chatbot or ticket creator from natural language
   - ❌ Release-risk dashboard with arbitrary LLM-invented "confidence scores"
   - ❌ Read-only node-link graph visualization with no decision or action
   - ❌ MCP server that merely wraps stock Jira CRUD calls (already covered by Atlassian's own Rovo MCP Server)
