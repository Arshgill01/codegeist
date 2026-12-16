# Codegeist 2026 — Research, Strategy & Forge Workspace

Atlassian **Codegeist 2026** (*"Build with context. Ship with confidence."*) workspace — verified research dossier, non-slop direction exploration, and bundler-verified Atlassian Forge starter scaffold.

> **Submission Deadline:** December 22, 2026 at 12:00 PM PST (`20:00 UTC` / `1:30 AM IST Dec 23`)

---

## Repository Layout

```text
.
├── docs/
│   ├── 01-codegeist-2026-rules-and-prizes.md           # Timeline, $120k prize math, bonus rules, legal/IP checklist
│   ├── 02-forge-agent-and-platform-capabilities-2026.md # Forge Agent, rovo:*, TWG, storage & Dec 2026 field caveats
│   ├── 03-past-winners-forensics.md                    # Codegeist 2023–2025 winner forensics & anti-slop guardrails
│   ├── 04-direction-exploration.md                     # Pre-lock strategic territories, decision gates & 6-day plan
│   ├── 05-forge-and-atlassian-setup.md                 # Portable setup, demo site, external MCP, prod sharing & Marketplace
│   └── 06-astra-6-3-review.md                          # GPT-6.3 Astra (Devin) research collaboration & full-repo review log
├── app/                                                # Domain-agnostic Forge starter (nodejs24.x, rovo:agent, rovo:skill, rovo:mcp)
├── scripts/
│   ├── forge-env.sh                                    # Resolves Node LTS (.nvmrc / $NVM_DIR) + @forge/cli
│   ├── validate-manifest.mjs                           # Offline @forge/manifest FullValidationProcessor check
│   └── check-bundle.mjs                                # Offline @forge/bundler Webpack + ts-loader bundle check
├── .nvmrc                                              # 24.22.3 (compatible with @forge/cli@16.x)
├── .env.example                                        # Optional env-var auth template (must be exported explicitly)
└── package.json                                        # Root Forge workflow scripts
```

## Canonical Setup & Verification Sequence (Run From Repo Root)

```bash
# 1. Verify Node LTS + @forge/cli toolchain
npm run forge:check

# 2. Install reproducible app dependencies & verify typecheck + manifest + Forge Webpack bundle
npm run app:ci
npm run app:verify

# 3. Authenticate Forge CLI (requires Scoped API Token with App: Forge)
./scripts/forge-env.sh login --email <your-atlassian-email>
npm run forge:whoami

# 4. Provision a free Rovo-enabled enterprise demo site (do NOT use Cloud Developer Bundle — it lacks Rovo)
npm run forge:site:provision

# 5. Register app ONCE (replaces placeholder app.id; re-running creates a brand-new app identity)
npm run app:register

# 6. Lint, deploy to development & install on the demo site
npm run app:lint
npm run app:deploy
npm run app:install:demo

# 7. Mandatory before submission: deploy to production & enable external Sharing link for judges
npm run app:deploy:prod
# Then: Developer Console -> Distribution -> Sharing (NOT "Sharing within organization") -> Jira -> copy & test install link
```

See [docs/05-forge-and-atlassian-setup.md](docs/05-forge-and-atlassian-setup.md) for full auth, external `rovo:mcp` consent/exposure setup, production sharing, and Marketplace considerations.
