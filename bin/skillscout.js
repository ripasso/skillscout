#!/usr/bin/env node
import { writeFileSync, existsSync, mkdirSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { reasons, stack, installedSkills, globalSkills, readLock, diff, safety, description, LOCK } from '../lib.js';

const REPO = 'ripasso/skillscout';
const SELF = 'skillscout';
const dir = process.cwd();
const [cmd = 'scan', ...rest] = process.argv.slice(2);
const flag = f => rest.includes(f);
const opt = (f, d) => { const i = rest.indexOf(f); return i >= 0 ? rest[i + 1] : d; };
const args = rest.filter((a, i) => !a.startsWith('--') && !(rest[i - 1] || '').match(/^--(max|want)$/));
const MAX = Number(opt('--max', process.env.SKILLSCOUT_MAX || 5));
const PER_TERM = 5;

// --want video,design : topics the user asked for that the repo itself doesn't show
const WANTS = (opt('--want', '') || '').split(',').map(w => w.trim().toLowerCase()).filter(Boolean);

function state() {
  const why = reasons(dir);
  const terms = stack(why, WANTS);
  const lock = readLock(dir);
  const project = installedSkills(dir).filter(s => s !== SELF);
  return { why, terms, lock, project, ...diff(lock, why, terms) };
}

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function search(term, tries = 4) {
  const r = await fetch(`https://skills.sh/api/search?${new URLSearchParams({ q: term })}`);
  if (r.status === 429 && tries > 1) { await sleep((Number(r.headers.get('retry-after')) || 2) * 1000); return search(term, tries - 1); }
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return (await r.json()).skills.map(s => ({ pkg: `${s.source}@${s.skillId}`, installs: s.installs }));
}
// ponytail: 3 at a time to stay under skills.sh rate limits; no backoff tuning beyond Retry-After.
async function searchAll(terms, keep) {
  const out = {}, errors = {}, queue = [...terms];
  await Promise.all(Array.from({ length: 3 }, async () => {
    for (let t; (t = queue.shift()) !== undefined;)
      try { out[t] = (await search(t)).filter(keep).slice(0, PER_TERM); } catch (e) { errors[t] = e.message; }
  }));
  return { out, errors };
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
    const asked = Object.keys(s.terms).filter(t => s.terms[t].some(r => r.startsWith('want:')));
    const want = flag('--all') ? Object.keys(s.terms) : [...new Set([...s.fresh, ...asked])];
    const taken = new Set([...s.project, ...globalSkills()]);
    const { out: candidates, errors } = await searchAll(want, c => !taken.has(c.pkg.split('@')[1]));
    const out = {
      stack: s.terms,
      contextFiles: ['CLAUDE.md', 'AGENTS.md', '.cursorrules', 'README.md'].filter(f => existsSync(join(dir, f))),
      installed: { project: s.project, global: globalSkills(), fromSkillscout: s.lock.skills },
      budget: { max: MAX, used: s.project.length, left: Math.max(0, MAX - s.project.length) },
      stale: s.stale,
      candidates,
      ...(Object.keys(errors).length && { searchErrors: errors }),
    };
    if (flag('--json')) return console.log(JSON.stringify(out, null, 2));
    console.log(`Found: ${[...new Set(Object.values(s.terms).flat())].join(', ') || '(nothing recognized)'}`);
    console.log(`Budget: ${s.project.length}/${MAX} project skills used\n`);
    for (const x of s.stale) console.log(`- stale: ${x.name} (${x.because.join(', ')} no longer in the repo)`);
    // keep scan order stable (searches finish in any order), one line per term
    for (const t of want.filter(t => candidates[t])) {
      const cs = candidates[t], names = cs.slice(0, 2).map(c => c.pkg.split('@')[1]);
      console.log(`  ${t.padEnd(22)} ${names.join(', ') || 'no new skills'}${cs.length > 2 ? `  +${cs.length - 2}` : ''}`);
    }
    for (const [t, e] of Object.entries(errors)) console.log(`${t}: search failed (${e})`);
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
      if (!/@/.test(p.pkg)) fail(`bad package "${p.pkg}", expected owner/repo@skill=reason`);
      if (!/^[\w.-]+\/[\w.-]+@[\w.:-]+$/.test(p.pkg)) fail(`${p.pkg}: refused. Not a GitHub skill, so it can't be safety-checked before install.`);
      const real = p.because.filter(d => s.why.includes(d) || /^want:[\w -]+$/.test(d));
      if (!real.length) fail(`${p.pkg}: needs a reason: a dependency, a repo:* signal, or want:<topic> the user asked for (got "${p.because.join(',')}")`);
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
      sh('add', source, '--skill', skill, '-y', '-q'); // -q still shows skills.sh security assessments
    }
    for (const p of picks) s.lock.skills[p.pkg.split('@')[1]] = { source: p.pkg, because: p.because };
    s.lock.scanned = Object.keys(s.terms).filter(t => !s.terms[t].every(r => r.startsWith('want:')));
    writeLock(s.lock);
    console.log(`Installed ${fresh.length}, recorded in ${LOCK}. Teammates: npx skills install`);
  },

  async prune() {
    const s = state();
    for (const x of s.stale) { sh('remove', x.name, '-y', '-q'); delete s.lock.skills[x.name]; }
    writeLock(s.lock);
    console.log(s.stale.length ? `Removed ${s.stale.map(x => x.name).join(', ')}` : 'Nothing to prune.');
  },

  // No network, no LLM: for git hooks and CI.
  async check() {
    const s = state();
    if (!s.stale.length && !s.fresh.length) return flag('--quiet') || console.log('skillscout: up to date');
    if (flag('--json')) console.log(JSON.stringify({ stale: s.stale, fresh: s.fresh }, null, 2));
    else if (flag('--quiet')) console.log(`skillscout: ${s.stale.length} stale, ${s.fresh.length} new (${s.fresh.join(', ')}). Run /skillscout in your agent.`);
    else {
      for (const x of s.stale) console.log(`stale  ${x.name}  (${x.because.join(', ')} no longer in the repo)`);
      for (const t of s.fresh) console.log(`new    ${t}  (not reviewed yet)`);
      console.log(s.stale.length ? 'Run npx getskillscout prune to remove stale skills.' : 'Run /skillscout in your agent to review new ones.');
    }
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
npx -y getskillscout check --quiet || true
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
