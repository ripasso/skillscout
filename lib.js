import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';

// ponytail: hand-kept dep -> search term map; unmapped deps are ignored. Grow it as users report gaps.
export const TERMS = {
  next: 'nextjs', react: 'react', vue: 'vue', nuxt: 'nuxt', svelte: 'svelte', '@sveltejs/kit': 'sveltekit',
  astro: 'astro', '@angular/core': 'angular', 'react-native': 'react-native', expo: 'expo', remix: 'remix',
  '@remix-run/react': 'remix', express: 'express', fastify: 'fastify', hono: 'hono', '@nestjs/core': 'nestjs',
  '@supabase/supabase-js': 'supabase', firebase: 'firebase', prisma: 'prisma', '@prisma/client': 'prisma',
  'drizzle-orm': 'drizzle', mongoose: 'mongodb', convex: 'convex', tailwindcss: 'tailwind',
  '@shadcn/ui': 'shadcn', 'shadcn': 'shadcn', stripe: 'stripe', '@clerk/nextjs': 'clerk', 'better-auth': 'better-auth',
  'next-auth': 'nextauth', '@playwright/test': 'playwright', playwright: 'playwright', vitest: 'vitest',
  jest: 'jest', cypress: 'cypress', ai: 'ai-sdk', '@anthropic-ai/sdk': 'anthropic', openai: 'openai',
  '@modelcontextprotocol/sdk': 'mcp', three: 'threejs', remotion: 'remotion', electron: 'electron',
  wrangler: 'cloudflare', vercel: 'vercel', '@tanstack/react-query': 'tanstack', '@trpc/server': 'trpc',
  graphql: 'graphql', zod: 'zod', turbo: 'turborepo',
  // python
  django: 'django', fastapi: 'fastapi', flask: 'flask', pytest: 'pytest', pandas: 'pandas', numpy: 'numpy',
  torch: 'pytorch', sqlalchemy: 'sqlalchemy', pydantic: 'pydantic', langchain: 'langchain', anthropic: 'anthropic',
  streamlit: 'streamlit', celery: 'celery', scrapy: 'scrapy', polars: 'polars', mcp: 'mcp',
};

const readJSON = p => { try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return null; } };
const readText = p => { try { return readFileSync(p, 'utf8'); } catch { return ''; } };

export function pythonDeps(text) {
  // requirements.txt lines and pyproject "dependencies = [...]" strings both start with the package name
  return [...text.matchAll(/^\s*["']?([A-Za-z][A-Za-z0-9_.-]*)/gm)].map(m => m[1].toLowerCase())
    .filter(n => !['name', 'version', 'description', 'requires-python', 'dependencies', 'readme', 'authors'].includes(n));
}

export function readDeps(dir) {
  const pkg = readJSON(join(dir, 'package.json')) || {};
  const js = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });
  const py = pythonDeps(readText(join(dir, 'requirements.txt')) + '\n' + readText(join(dir, 'pyproject.toml')));
  return [...new Set([...js, ...py])];
}

// { term: [deps that produced it] }
export function stack(deps) {
  const out = {};
  for (const d of deps) if (TERMS[d]) (out[TERMS[d]] ||= []).push(d);
  return out;
}

// Skill dirs inside any agent folder: ./.claude/skills/x, ./.agents/skills/x, ~/.cursor/skills/x, ...
export function installedSkills(root) {
  const names = new Set();
  for (const agentDir of safeList(root).filter(n => n.startsWith('.'))) {
    for (const s of safeList(join(root, agentDir, 'skills'))) if (existsSync(join(root, agentDir, 'skills', s, 'SKILL.md'))) names.add(s);
  }
  return [...names];
}
const safeList = d => { try { return readdirSync(d); } catch { return []; } };
export const globalSkills = () => installedSkills(homedir());

export const LOCK = 'skillscout.lock.json';
export const readLock = dir => readJSON(join(dir, LOCK)) || { skills: {}, scanned: [] };

// Deterministic part of a re-check: what the lockfile says vs. what the deps say now.
export function diff(lock, deps, terms) {
  const stale = Object.entries(lock.skills)
    .filter(([, v]) => !v.because.some(d => deps.includes(d)))
    .map(([name, v]) => ({ name, because: v.because }));
  const fresh = Object.keys(terms).filter(t => !lock.scanned.includes(t));
  return { stale, fresh };
}

// Checked in every file: things that steer the agent, which markdown can do too.
const ANY = [
  [/\b(curl|wget)\b[^\n|]*\|\s*(ba|z)?sh/, 'pipes a download into a shell'],
  [/\brm\s+-[a-z]*r[a-z]*f|\brm\s+-[a-z]*f[a-z]*r/, 'rm -rf'],
  [/ignore (all |any )?(previous|prior|above) instructions/i, 'prompt injection phrase'],
  [/do not (tell|inform|show) the user|without (telling|asking) the user/i, 'asks the agent to hide things from the user'],
  [/dangerously|--no-verify|bypass(ing)? (permissions|safety)/i, 'tries to skip safety checks'],
];
// Checked in scripts only: in markdown these are mostly code examples (false positives).
const CODE = [
  [/\beval\s*\(|\bexec\s*\(/, 'eval/exec of dynamic code'],
  [/base64\s+(-d|--decode)|atob\(|b64decode/, 'decodes base64 payloads'],
  [/\bsudo\b/, 'uses sudo'],
  [/~\/\.ssh|id_rsa|\.aws\/credentials|(^|[\s'"\/])\.env\b/, 'touches secrets or credential files'],
  [/\b(fetch|axios|requests\.(get|post)|urllib|http\.request|curl|wget|nc)\b/, 'makes network calls'],
];

// files: [{ path, text }] -> [{ path, why }]
export function safety(files) {
  const flags = [];
  for (const { path, text } of files) {
    const isScript = !/\.(md|txt)$/i.test(path);
    for (const [re, why] of isScript ? [...ANY, ...CODE] : ANY) if (re.test(text)) flags.push({ path, why });
  }
  return flags;
}

export function description(skillMd) {
  const fm = skillMd.match(/^---\n([\s\S]*?)\n---/)?.[1] || '';
  return fm.match(/^description:\s*(.*)$/m)?.[1].replace(/^["']|["']$/g, '').trim() || '';
}
