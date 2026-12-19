---
name: skillscout
description: Pick and install the few agent skills this repo actually needs, based on its dependencies, and remove ones it no longer needs. Use when the user runs /skillscout, asks which skills to install, or asks to set up or clean up skills for this project.
---

# skillscout

You choose; the `skillscout` CLI does the mechanical work (search, safety scan, install, lockfile). Keep the set small: every installed skill costs context in every session, and overlapping skills fight over the same task.

## Steps

1. Run `npx -y github:ripasso/skillscout scan --json`. It gives the stack (search term → the reasons behind it), installed skills, the budget, stale skills, and up to 5 candidates per term.
   Reasons are dependency names (`next`, `pytest`) or repo signals: `repo:code` (code quality / review / simplify skills), `repo:frontend` (design skills), `repo:video` (video skills; from video files or tools like remotion and ffmpeg).
   If the user has said what else they do here that the repo doesn't show ("I also make videos", "I care about design"), add `--want video,design`. Those picks get the reason `want:<topic>`.
2. If `stale` is non-empty, tell the user which skills no longer match a dependency and, if they agree, run `npx -y github:ripasso/skillscout prune`.
3. If there are candidates, shortlist the plausible ones (judge by name, source and install count; skip ones for a different stack, like `nextjs-on-cloudflare` when there is no Cloudflare dependency) and run `npx -y github:ripasso/skillscout inspect <pkg> <pkg> ...` to read their descriptions and safety flags.
4. Apply these rules:
   - **Budget**: never pick more than `budget.left`.
   - **One per job**: group by what a skill does (framework, database, auth, testing, deploy, code quality, design, video, …). Keep only the best fit in each group, including groups an installed skill already covers. All terms that share one `repo:*` reason are a single group: for example, pick one of the code-quality skills, not one for each of "code review", "simplify" and "ponytail". A skill pack's helper skills (like `ponytail-help` or `ponytail-gain`) are not worth a slot; take the main one.
   - **Covered**: drop a skill whose purpose an installed skill or another pick already covers.
   - **Reason required**: every pick must name the dependency that justifies it (from `stack`). No "might be useful".
   - **Strong vs weak**: strong means the dependency is central (a framework, the database, the test runner). Weak means minor or a thin match. Prefer the official or original source (for example `supabase/…` for Supabase). Search results include copies of popular skills republished under other names or domains: skip those for the original.
   - **Safety**: anything with `flags` or an `error` is never pre-ticked. Show the flags verbatim.
5. Show a checklist and wait for the user's answer:

   ```
   Stack: nextjs, supabase, pytest   (budget 5, 1 used)
    [x] vercel-labs/agent-skills@next-best-practices   because next: <one-line reason>
    [x] supabase/agent-skills@supabase                 because @supabase/supabase-js
    [ ] someone/skills@pytest-helpers  ⚠ makes network calls (scripts/run.py)
    Skipped: clerk-nextjs-patterns (no Clerk dependency), nextjs-turbopack (overlaps next-best-practices)
   Reply "ok" to install the ticked ones, or tell me what to change.
   ```

6. Install exactly what the user accepted, giving each pick its reason dependencies:
   `npx -y github:ripasso/skillscout install owner/repo@skill=dep1,dep2 owner/repo@other=repo:frontend someone/x@y=want:video`
   If they accepted nothing, still run `npx -y github:ripasso/skillscout install` with no picks, so the CLI records that this stack was reviewed and stops suggesting the same things.
   Add `--allow-risky` only for a flagged skill the user explicitly accepted after seeing its flags.
   If the CLI refuses (over budget, missing reason), tell the user why; do not work around it.

7. Finish with one line: what was installed and that teammates get the same set with `npx skills install`.
