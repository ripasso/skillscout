# skillscout

![skillscout scanning a repo, picking skills, refusing copies, and cleaning up](assets/demo.gif)

Installs the few agent skills your repo actually needs and removes them when they stop fitting. That covers stack skills (Next.js, Supabase, pytest, …) and workflow skills (code quality, design, video). No API key: the coding agent you already use does the choosing.

```
npx -y skill-scout init     # once: installs the /skillscout skill into your agent
/skillscout             # in your agent: scan, pick, show a checklist, install
```

## Why

Every installed skill adds its description to every agent session, and overlapping skills fight over the same task. skillscout keeps the set small:

- **Budget**: at most 5 project skills by default (`--max N`). Enforced by the CLI, not just suggested.
- **One per job**: one framework skill, one database skill, one testing skill, one code-quality skill, one design skill, and so on.
- **Reason required**: every install points at something real in the repo:
  - a dependency (`next`, `pytest`)
  - a repo signal: `repo:code` (any source code → code quality/review), `repo:frontend` (`.tsx/.vue/.css/…` → design), `repo:video` (video files, remotion, ffmpeg → video)
  - or something the user asked for: `scan --want video,design` → `want:video`. These never auto-expire.
- **Auto-cleanup**: reasons are recorded in `skillscout.lock.json`. When a reason disappears from the repo, `skillscout prune` removes the skill.
- **Safety scan**: before installing, the skill's files are fetched and checked for `curl | sh`, `rm -rf`, prompt injection, secret access, network calls in scripts and similar. Flagged or unverifiable skills are refused unless you pass `--allow-risky`.

## Commands

| Command | What it does |
|---|---|
| `scan [--json] [--all] [--want topics]` | Stack, installed skills, budget, and candidates for dependencies not reviewed yet |
| `inspect owner/repo@skill ...` | Description and safety flags, without installing |
| `install owner/repo@skill=reason[,reason] ...` | Budget and safety checks, then `npx skills add`, then lockfile |
| `prune` | Remove skills whose dependency is gone |
| `check [--quiet] [--json]` | Offline check for CI and hooks. Exits 1 if anything is stale or new |
| `hook` | Adds a git `post-merge` hook that prints a hint when a pull changes dependencies |

Installing is delegated to [`skills`](https://github.com/vercel-labs/skills), so teammates restore the same set with `npx skills install`.

## CI

```yaml
- run: npx -y skill-scout check
```

## Development

```
npm test
```
