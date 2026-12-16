# Codegeist 2026 — Complete Rules, Timeline, Prizes & Submission Mechanics

> **Primary Sources:** [Official Rules](https://codegeist2026.devpost.com/rules) · [Overview](https://codegeist2026.devpost.com/) · [Schedule](https://codegeist2026.devpost.com/details/dates) · [Atlassian Announcement](https://community.developer.atlassian.com/t/heads-up-developers-codegeist-2026-is-officially-open/103506)
> **Theme:** **"Build with context. Ship with confidence."**
> **Reference Date:** December 16, 2026 — **6 days remaining** until submission close.

---

## 1. Exact Timeline & Hard Deadlines

| Milestone | Pacific Time | UTC | IST |
| --- | --- | --- | --- |
| Registration & Build Opens | Oct 27, 2026, 9:00 AM PDT *(schedule page shows 9:15 AM)* | Oct 27, 16:00 UTC | Oct 27, 9:30 PM IST |
| **Submissions Close** | **Dec 22, 2026, 12:00 PM PST** | **Dec 22, 20:00 UTC** | **Dec 23, 1:30 AM IST** |
| Judging Begins | Jan 5, 2027, 1:00 PM PST | Jan 5, 21:00 UTC | Jan 6, 2:30 AM IST |
| Judging Ends | Feb 3, 2027, 5:00 PM PST | Feb 4, 01:00 UTC | Feb 4, 6:30 AM IST |
| Winners Announced (approx.) | Feb 15, 2027, 9:00 AM PST | Feb 15, 17:00 UTC | Feb 15, 10:30 PM IST |

- **No Post-Deadline Edits:** Official rules prohibit altering the competition submission after Dec 22, 12:00 PM PST (outside limited organizer-authorized exceptions). The production Forge app must remain operational through Feb 3, 2027.
- **Jan 5, 2027 Watch-Out:** Judging begins the exact day Atlassian's documented `app.rovo` discovery metadata requirement for new `rovo:mcp` / `rovo:skill` deployments takes effect (see [docs/02](02-forge-agent-and-platform-capabilities-2026.md)).

---

## 2. Prize Pool Breakdown ($120,000 Cash + Perks)

### A. Main Category Grand Prizes ($84,000 cash + Team 2027 tickets + merch)

Every submission must be built on **Atlassian Forge** and integrate with at least one of **Jira, Confluence, Jira Service Management, Bitbucket, Teamwork Graph, or Rovo**.

Three primary categories:
1. **Apps for Software Teams** — Code review, deployment awareness, issue triage, software delivery with context.
2. **Apps for Business Teams** — Marketing, sales, HR, finance, legal, support, and operational decision-making.
3. **Apps for Specialized Industries** — Healthcare, financial services, manufacturing, automotive, and other domain-specific workflows.

| Placement | Cash (per Track) | Winners (3 Tracks) | Additional Perks |
| --- | ---: | ---: | --- |
| **1st Place** | **$15,000** | 3 | 2× Atlassian Team 2027 (AMER) tickets (travel excluded), blog recognition, signed limited-edition Williams Racing swag |
| **2nd Place** | **$8,000** | 3 | Opportunity for Atlassian blog coverage |
| **3rd Place** | **$5,000** | 3 | Opportunity for Atlassian blog coverage |

### B. Bonus Prize Categories ($36,000 cash — **6 Winners per Category**, $1,500 each)

| Bonus Category | Winners | Cash | Exact Qualifying Requirement (Official Rules §§4 & 8) |
| --- | ---: | ---: | --- |
| **Best Agents** (Rovo / Assignable Agents) | **6** | $1,500 | Forge app including `rovo:agent`, `rovo:agentConnector`, or reusable `rovo:skill` and `action` modules usable by other agents *(rules say `rovo:action` in places; actual manifest key is `action`)* |
| **Best App with Atlassian MCP** | **6** | $1,500 | Forge app exposing its own tools through Atlassian MCP using **`rovo:mcp`** *(consuming Atlassian's MCP server in an IDE does **not** qualify)*. May also provide open-source skill files for third-party agents. |
| **Best Apps with Teamwork Graph Integration** | **6** | $1,500 | Connect data **into** Teamwork Graph (`graph:connector`) **and/or consume data from** the Teamwork Graph API (`requestTeamworkGraph`). Atlassian confirmed read-only curated queries qualify. |
| **Best Marketplace Published App** | **6** | $1,500 | Published to Atlassian Marketplace **or formally submitted for listing** (provide the Marketplace listing URL or Marketplace review ticket link). |

- **No other cash bonuses exist in 2026** — no separate cash bonuses for Runs on Atlassian, Rovo Dev, Forge LLMs, regional tracks, community voting, or storytelling.
- **Participation Swag:** Atlassian Developer Swag Pack for the first 300 eligible entrants (max 4 per team submission; max 1 per individual regardless of multiple entries).

---

## 3. Multiple Prize Rules & The Dec 15 Devpost Form Constraint

- **Per-Submission Cap (Official Rules §8):** *"The same Submission can win up to one Grand Prize and one Bonus Prize"* (max **$16,500** cash + Team 2027 tickets + merch per submission).
- **Single-Bonus Form Selector (Dec 15 Field Report):** A Codegeist 2026 entrant reported on Dec 15 ([community thread](https://community.developer.atlassian.com/t/codegeist-2026-bonus-prize-choice-teamwork-graph-on-judges-sites-and-developer-space-billing/104835)) that the live Devpost form's **"Which Bonus Prize"** field accepts **only one choice**. While rules allow organizers to reassign submissions between categories/bonuses, **automatic cross-consideration across all 4 bonuses is not established**.
  - **Strategic Takeaway:** Pick **one primary bonus category** aligned tightly with your Main Track Grand Prize rather than spreading effort across 4 superficial checkboxes.
- **Multiple Unique Submissions:** Allowed only when each submission is *substantially different* (repackaging the same product risks disqualification).

---

## 4. Judging Process & Explicit Anti-Slop Rubric

- **Stage 1 (Pass/Fail):** Theme alignment, viability, and actual non-trivial application of required Forge technologies.
- **Stage 2 (Five Equally Weighted Criteria — 20% Each, Ordered Tiebreaker):**

| Order | Criterion | Weight | What Judges Explicitly Check |
| ---: | --- | ---: | --- |
| **1 (1st tiebreaker)** | **Technological Implementation** | 20% | Genuine, working, nontrivial implementation — explicitly **not** a shallow wrapper or single hardcoded demo path |
| 2 | **Design** | 20% | Complete, coherent product experience — not merely a technical proof of concept |
| 3 | **Potential Impact** | 20% | Credible, specific real-world audience and problem, demonstrably addressed |
| 4 | **Innovation / Idea** | 20% | Creativity, novelty, and differentiation from existing concepts |
| 5 | **Presentation** | 20% | Clear end-to-end demonstration, target audience, problem, and why it matters |

- **Tiebreaker Rule:** Ties are broken in criterion order listed above → **Technological Implementation is the #1 tiebreaker**.

---

## 5. Eligibility & Legal / IP Preflight Checklist (Official Rules §§3–5)

- [ ] **Entrant Status:** Individual of legal age of majority, team of eligible individuals (with designated authorized representative; 4-person cap applies only to swag), or legally established organization.
- [ ] **Jurisdiction:** Not located in excluded jurisdictions (Brazil, Quebec, Russia, Belarus, Crimea, Cuba, Iran, North Korea, Syria, Sudan, Myanmar, or other restricted territories).
- [ ] **Conflict of Interest:** Not an employee, representative, agent, judge, employer of a judge, affiliate, or disqualified household/family member of competition promotion entities.
- [ ] **No Disqualifying Support:** Project has not received disqualifying financial or preferential support from Atlassian or Devpost.
- [ ] **Originality & Ownership:** Submission is original and owned by the entrant; both brand-new apps and existing projects rebuilt/updated on Forge after Oct 27, 2026 are permitted.
- [ ] **Open-Source & Third-Party Compliance:** Any open-source components comply with their licenses and are materially enhanced; all third-party SDKs, APIs, and data sources are used with proper authorization.
- [ ] **Media Rights & Language:** You hold appropriate rights to all music, trademarks, logos, and footage in the video/assets. All submission materials must be in English (or include full English translations).

---

## 6. Mandatory Submission Deliverables

- [ ] **Working, Production-Deployed Forge App** (`forge deploy -e production`) matching the video and written description.
- [ ] **Valid External Judge Installation Link** (Developer Console → Distribution → **Sharing** — *not* "Sharing within organization"). Development deployments cannot be installed by judges.
  - **CRITICAL MARKETPLACE TRAP (Unconfirmed Contest Workaround):** Submitting an app for Marketplace listing or enabling commercial licensing in `manifest.yml` **disables installation-link sharing** for that app ID ([Distribution docs](https://developer.atlassian.com/platform/forge/distribute-your-apps/#start-sharing-your-app); Dec 15 report: [community thread](https://community.developer.atlassian.com/t/codegeist-2026-installation-link-for-a-paid-app-that-is-already-in-marketplace-review/104839)). Atlassian documents using a separate unlicensed app copy for installation-link sharing, but **judges have NOT confirmed whether using two different app IDs (one tested, one Marketplace-submitted) satisfies the Marketplace bonus**. Obtain organizer confirmation before relying on dual-registration, or deprioritize the Marketplace bonus.
- [ ] **Clear Setup & Testing Instructions** (Rovo Studio setup, MCP exposure toggle + consent step, and practice-data creation/cleanup steps).
- [ ] **Public YouTube Demo Video (< 5 minutes):** Judges are not required to watch past 5:00. Must show real working product footage including targeted bonus features ([official video tips](https://codegeist2026.devpost.com/updates/47934-lights-camera-context-tips-for-your-demo-video)).
- [ ] **Written Devpost Submission:** Problem, target audience, Forge architecture, main category, bonus selection, and bonus verification notes. (No mandatory public GitHub repo or open-source license is required by published rules.)
- [ ] **Judge Test Environment (Confirmed by Atlassian Nov 11 & Dec 9):** Judges use **Forge-provisioned enterprise demo sites** (`forge site provision`) with Rovo, Teamwork Graph, Forge LLMs, org-admin installation, optional Confluence connection, and Preview modules enabled — and Atlassian explicitly approved clearly labeled, user-triggered practice data creation on judges' sites.
