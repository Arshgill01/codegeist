# Forge App Starter (`app/`)

Domain-agnostic Codegeist 2026 Forge starter scaffold wired for:
- `nodejs24.x` runtime
- `rovo:agent` (`Context Inspector`) + `rovo:skill` (`context-workflow`) + `rovo:mcp` (`Context Inspector MCP`) sharing a typed `action` module (`inspect-context`)
- Zero external egress (**Runs on Atlassian** ready)

## Canonical Workflow (Run From Repository Root)

Run all scripts from the repository root (`../`) — they manage Node LTS resolution and working directory automatically:

```bash
npm run app:ci                 # clean dependency install from app/package-lock.json
npm run app:verify             # tsc --noEmit + @forge/manifest validation + @forge/bundler Webpack check
npm run app:register           # run ONCE after `forge login` to bind your Forge App ARI in manifest.yml
npm run app:lint               # authenticated Forge lint (includes server-side predeployment checks)
npm run app:deploy             # deploy to development
npm run app:install:demo       # install onto your provisioned Rovo-enabled demo site
npm run app:deploy:prod        # mandatory production deploy before enabling judge Sharing link
```

> **Important:** Do not re-run `npm run app:register` after initial registration — it creates a new app identity instead of rebinding an existing app.
