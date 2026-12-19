# skillscout

Installs the few agent skills your repo actually needs, picked from its dependencies, and removes them when the dependency goes away. No API key: the coding agent you already use does the choosing.

```
npx skillscout init     # once: installs the /skillscout skill into your agent
/skillscout             # in your agent: scan, pick, show a checklist, install
```

## Why

Every installed skill adds its description to every agent session, and overlapping skills fight over the same task. skillscout keeps the set small:

- **Budget**: at most 5 project skills by default (`--max N`). Enforced by the CLI, not just suggested.
- **One per job**: one framework skill, one database skill, one testing skill, and so on.
- **Reason required**: every install names the dependency behind it, recorded in `skillscout.lock.json`.
- **Auto-cleanup**: if that dependency is removed, `skillscout prune` removes the skill.
- **Safety scan**: before installing, the skill's files are fetched and checked for `curl | sh`, `rm -rf`, prompt injection, secret access, network calls in scripts and similar. Flagged or unverifiable skills are refused unless you pass `--allow-risky`.

## Commands

| Command | What it does |
|---|---|
| `scan [--json] [--all]` | Stack, installed skills, budget, and candidates for dependencies not reviewed yet |
| `inspect owner/repo@skill ...` | Description and safety flags, without installing |
| `install owner/repo@skill=dep[,dep] ...` | Budget and safety checks, then `npx skills add`, then lockfile |
| `prune` | Remove skills whose dependency is gone |
| `check [--quiet]` | Offline check for CI and hooks. Exits 1 if anything is stale or new |
| `hook` | Adds a git `post-merge` hook that prints a hint when a pull changes dependencies |

Installing is delegated to [`skills`](https://github.com/vercel-labs/skills), so teammates restore the same set with `npx skills install`.

## CI

```yaml
- run: npx -y skillscout check
```

## Development

```
npm test
```
