#!/usr/bin/env node
import { writeFileSync, existsSync, mkdirSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { readDeps, stack, installedSkills, globalSkills, readLock, diff, safety, description, LOCK } from '../lib.js';

const REPO = 'ripasso/skillscout';
const SELF = 'skillscout';
const dir = process.cwd();
const [cmd = 'scan', ...rest] = process.argv.slice(2);
const flag = f => rest.includes(f);
const opt = (f, d) => { const i = rest.indexOf(f); return i >= 0 ? rest[i + 1] : d; };
const args = rest.filter((a, i) => !a.startsWith('--') && !(rest[i - 1] || '').match(/^--(max)$/));
const MAX = Number(opt('--max', process.env.SKILLSCOUT_MAX || 5));
const PER_TERM = 5;

function state() {
  const deps = readDeps(dir);
  const terms = stack(deps);
  const lock = readLock(dir);
  const project = installedSkills(dir).filter(s => s !== SELF);
  return { deps, terms, lock, project, ...diff(lock, deps, terms) };
}

async function search(term) {
  const r = await fetch(`https://skills.sh/api/search?${new URLSearchParams({ q: term })}`);
  if (!r.ok) throw new Error(`skills.sh search failed for "${term}": HTTP ${r.status}`);
  return (await r.json()).skills.map(s => ({ pkg: `${s.source}@${s.skillId}`, installs: s.installs }));
}

const gh = url => fetch(url, { headers: process.env.GITHUB_TOKEN ? { authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {} });

// Fetch a skill's files from GitHub so we can read its description and scan it *before* installing.
async function inspect(pkg) {
  const [source, skill] = pkg.split('@');
  if (!/^[\w.-]+\/[\w.-]+$/.test(source)) return { pkg, error: 'not a GitHub source, cannot inspect' };
  const t = await gh(`https://api.github.com/repos/${source}/git/trees/HEAD?recursive=1`);
  if (!t.ok) return { pkg, error: `GitHub tree fetch failed: HTTP ${t.status}${t.status === 403 ? ' (rate limit, set GITHUB_TOKEN)' : ''}` };
  const tree = (await t.json()).tree;
  const mds = tree.filter(f => f.path === 'SKILL.md' || f.path.endsWith('/SKILL.md'));
  const md = mds.find(f => f.path.split('/').at(-2) === skill) || mds.find(f => f.path === 'SKILL.md');
  if (!md) return { pkg, error: 'SKILL.md not found in repo' };
  const base = md.path.slice(0, -'SKILL.md'.length);
  // ponytail: first 30 files under 200KB; a huge skill could hide something past that, raise if it matters.
  const blobs = tree.filter(f => f.type === 'blob' && f.path.startsWith(base) && f.size < 200_000).slice(0, 30);
  const files = await Promise.all(blobs.map(async f => ({
    path: f.path.slice(base.length),
    text: await (await gh(`https://raw.githubusercontent.com/${source}/HEAD/${f.path}`)).text(),
  })));
  const main = files.find(f => f.path === 'SKILL.md')?.text || '';
  return { pkg, description: description(main), files: files.map(f => f.path), flags: safety(files) };
}

const sh = (...a) => execFileSync('npx', ['-y', 'skills', ...a], { stdio: 'inherit' });
const writeLock = lock => writeFileSync(join(dir, LOCK), JSON.stringify(lock, null, 2) + '\n');
const fail = msg => { console.error(msg); process.exit(1); };

const commands = {
  async scan() {
    const s = state();
    const want = flag('--all') ? Object.keys(s.terms) : s.fresh;
    const taken = new Set([...s.project, ...globalSkills()]);
    const candidates = Object.fromEntries(await Promise.all(want.map(async t =>
      [t, (await search(t)).filter(c => !taken.has(c.pkg.split('@')[1])).slice(0, PER_TERM)])));
    const out = {
      stack: s.terms,
      contextFiles: ['CLAUDE.md', 'AGENTS.md', '.cursorrules', 'README.md'].filter(f => existsSync(join(dir, f))),
      installed: { project: s.project, global: globalSkills(), fromSkillscout: s.lock.skills },
      budget: { max: MAX, used: s.project.length, left: Math.max(0, MAX - s.project.length) },
      stale: s.stale,
      candidates,
    };
    if (flag('--json')) return console.log(JSON.stringify(out, null, 2));
    console.log(`Stack: ${Object.keys(s.terms).join(', ') || '(nothing recognized)'}`);
    console.log(`Project skills: ${s.project.length}/${MAX} budget`);
    for (const x of s.stale) console.log(`- stale: ${x.name} (${x.because.join(', ')} no longer a dependency)`);
    for (const [t, cs] of Object.entries(candidates)) console.log(`${t}: ${cs.map(c => c.pkg).join(', ') || 'no new skills'}`);
    if (!want.length) console.log('Nothing new since the last pick.');
    console.log('\nType /skillscout in your coding agent to pick and install.');
  },

  async inspect() {
    if (!args.length) fail('usage: skillscout inspect owner/repo@skill ...');
    console.log(JSON.stringify(await Promise.all(args.map(inspect)), null, 2));
  },

  // install owner/repo@skill=dep1,dep2 ...   (no picks = just record that the stack was reviewed)
  async install() {
    const s = state();
    const picks = args.map(a => { const [pkg, why = ''] = a.split('='); return { pkg, because: why.split(',').filter(Boolean) }; });
    for (const p of picks) {
      if (!/^[\w.-]+\/[\w.-]+@[\w.:-]+$/.test(p.pkg)) fail(`bad package "${p.pkg}", expected owner/repo@skill=dep`);
      const real = p.because.filter(d => s.deps.includes(d));
      if (!real.length) fail(`${p.pkg}: needs a reason, a dependency from this repo (got "${p.because.join(',')}")`);
      p.because = real;
    }
    const fresh = picks.filter(p => !s.project.includes(p.pkg.split('@')[1]));
    if (s.project.length + fresh.length > MAX)
      fail(`Over budget: ${s.project.length} installed + ${fresh.length} new > ${MAX}. Drop some picks or pass --max.`);
    if (!flag('--allow-risky')) {
      const reports = await Promise.all(fresh.map(p => inspect(p.pkg)));
      const bad = reports.filter(r => r.error || r.flags.length);
      if (bad.length) fail('Refusing (pass --allow-risky after the user has read these):\n' + JSON.stringify(bad.map(({ pkg, error, flags }) => ({ pkg, error, flags })), null, 2));
    }
    for (const p of fresh) {
      const [source, skill] = p.pkg.split('@');
      sh('add', source, '--skill', skill, '-y');
    }
    for (const p of picks) s.lock.skills[p.pkg.split('@')[1]] = { source: p.pkg, because: p.because };
    s.lock.scanned = Object.keys(s.terms);
    writeLock(s.lock);
    console.log(`Installed ${fresh.length}, recorded in ${LOCK}. Teammates: npx skills install`);
  },

  async prune() {
    const s = state();
    for (const x of s.stale) { sh('remove', x.name, '-y'); delete s.lock.skills[x.name]; }
    writeLock(s.lock);
    console.log(s.stale.length ? `Removed ${s.stale.map(x => x.name).join(', ')}` : 'Nothing to prune.');
  },

  // No network, no LLM: for git hooks and CI.
  async check() {
    const s = state();
    if (!s.stale.length && !s.fresh.length) return flag('--quiet') || console.log('skillscout: up to date');
    if (flag('--quiet')) console.log(`skillscout: ${s.stale.length} stale, ${s.fresh.length} new (${s.fresh.join(', ')}). Run /skillscout in your agent.`);
    else console.log(JSON.stringify({ stale: s.stale, fresh: s.fresh }, null, 2));
    process.exit(1);
  },

  async hook() {
    const hooks = join(dir, '.git', 'hooks');
    if (!existsSync(join(dir, '.git'))) fail('not a git repository');
    mkdirSync(hooks, { recursive: true });
    const f = join(hooks, 'post-merge');
    if (existsSync(f) && !flag('--force')) fail(`${f} exists; pass --force to overwrite`);
    writeFileSync(f, `#!/bin/sh
git diff --name-only ORIG_HEAD HEAD | grep -qE '(^|/)(package\\.json|requirements\\.txt|pyproject\\.toml)$' || exit 0
npx -y skillscout check --quiet || true
`);
    chmodSync(f, 0o755);
    console.log('Added post-merge hook: hints after a pull that changes dependencies. Never installs anything.');
  },

  async init() {
    sh('add', REPO, '--skill', SELF, '-y');
    console.log('\nDone. Now type /skillscout in your coding agent.');
  },
};

if (!commands[cmd]) fail(`commands: ${Object.keys(commands).join(', ')}`);
await commands[cmd]().catch(e => fail(e.message));
