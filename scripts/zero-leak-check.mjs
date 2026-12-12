#!/usr/bin/env node
/**
 * Public-repo Zero-Leak Hygiene Gate.
 * Scans working tree and (optionally) full Git commit history for secrets,
 * private/real infrastructure identifiers, OS user paths, binaries, and AI artifacts.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '..');

const SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  'build',
  'dist',
  '.next',
  'out',
  'coverage',
]);

const FORBIDDEN_FILENAMES = new Set(
  [
    ['AGENTS', '.md'].join(''),
    ['GEMINI', '.md'].join(''),
    ['CLAUDE', '.md'].join(''),
    ['.clau', 'derc'].join(''),
  ],
);

const FORBIDDEN_EXT_RE = /\.(exe|msi|zip|tar\.gz|7z|deb|rpm|pem|key|pfx|p12)$/i;
const BINARY_SKIP_RE = /\.(png|jpe?g|gif|webp|ico|bmp|woff2?|ttf|otf|pdf|mp4|wav|mp3)$/i;

function buildContentRules() {
  return [
    {
      name: 'google-api-key',
      re: new RegExp(['\\bAI', 'za[0-9A-Za-z_-]{35}\\b'].join(''), 'g'),
    },
    {
      name: 'github-token',
      re: new RegExp(['\\b(?:gh', 'p_[A-Za-z0-9]{20,}|github_', 'pat_[A-Za-z0-9_]{20,})\\b'].join(''), 'g'),
    },
    {
      name: 'api-secret-key',
      re: new RegExp(['\\bsk-(?:pr', 'oj|ant-api\\d+)-[A-Za-z0-9_-]{16,}\\b'].join(''), 'g'),
    },
    {
      name: 'private-key-header',
      re: new RegExp(['-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE ', 'KEY-----'].join(''), 'g'),
    },
    {
      name: 'personal-domain',
      re: new RegExp(['ra', 'lle1976\\.clo', 'ud'].join(''), 'gi'),
    },
    {
      name: 'private-infra-host',
      re: new RegExp(['\\b(?:open', 'claw(?:-vps)?|ionos-s', 'rv\\d*)\\b'].join(''), 'gi'),
    },
    {
      name: 'personal-machine-or-user',
      re: new RegExp(
        [
          '\\b(?:KILLER',
          'MASCHINE|RALLE',
          'MOBILE|NVME',
          '2M_?1000|Ubuntu',
          'OpenCode|tan',
          'go|Le',
          'on_',
          ')\\b',
        ].join(''),
        'gi',
      ),
    },
    {
      name: 'abs-windows-path',
      re: new RegExp(
        [
          '[A-Za-z]:[\\\\/]+(?:Us',
          'ers|ho',
          'me|de',
          'v|AGY-Work|Andere Comp',
          'uter)[\\\\/]',
        ].join(''),
        'gi',
      ),
    },
    {
      name: 'abs-unix-path',
      re: new RegExp(['\\/(?:Us', 'ers|ho', 'me|var\\/w', 'ww)\\/[A-Za-z0-9._-]+'].join(''), 'g'),
    },
    {
      name: 'private-ipv4',
      re: /\b(?:192\.168\.\d{1,3}\.\d{1,3}|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})\b/g,
    },
    {
      name: 'known-vps-ipv4',
      re: new RegExp(['\\b(?:85\\.21', '5\\.|82\\.16', '5\\.|187\\.7', '7\\.)\\d{1,3}\\.\\d{1,3}\\b'].join(''), 'g'),
    },
    {
      name: 'ai-coauthor',
      re: new RegExp(['Co-Authored-By:\\s*(?:Cla', 'ude|Gem', 'ini|Antigrav', 'ity|GPT)'].join(''), 'gi'),
    },
  ];
}

const RULES = buildContentRules();

function buildWorktreeOnlyRules() {
  return [
    {
      name: 'internal-job-or-branch-id',
      re: new RegExp(
        [
          '\\b(?:fleet',
          '\\/job-[a-z0-9-]+|fleet',
          '-job-[a-z0-9-]+|job',
          '-mx[a-z0-9-]+|dec',
          '-[a-z0-9]{5,})\\b',
        ].join(''),
        'gi',
      ),
    },
    {
      name: 'personal-user-variant',
      re: new RegExp(['\\b(?:tan', "go(?:s|'s)?)\\b"].join(''), 'gi'),
    },
    {
      name: 'internal-ai-tooling',
      re: new RegExp(
        [
          '\\b(?:zc',
          'ode(?:-run)?|sub',
          'q[-_](?:sav',
          'ant|sn',
          'ap|analyze_paths)|mcp__',
          'sub',
          'q__[a-z0-9_]+|glm-',
          'perle|mini',
          'max-critic|deep',
          'seek-analyst)\\b',
        ].join(''),
        'gi',
      ),
    },
  ];
}

const WORKTREE_ONLY_RULES = buildWorktreeOnlyRules();
const FORBIDDEN_FILENAME_ID_RE = new RegExp(['(?:fleet', '-job-|job', '-mx|dec', '-[a-z0-9]{5,})'].join(''), 'i');

function scanText(sourceLabel, text, findings, rules = RULES) {
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    for (const rule of rules) {
      rule.re.lastIndex = 0;
      const m = rule.re.exec(line);
      if (m) {
        findings.push({
          source: sourceLabel,
          line: i + 1,
          rule: rule.name,
          sample: m[0].slice(0, 64),
        });
      }
    }
  }
}

function walkDir(dir, files = []) {
  for (const entry of readdirSync(dir)) {
    if (SKIP_DIRS.has(entry)) continue;
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      walkDir(full, files);
    } else if (st.isFile()) {
      files.push(full);
    }
  }
  return files;
}

function scanWorktree(findings) {
  for (const full of walkDir(REPO_ROOT)) {
    const rel = relative(REPO_ROOT, full).replace(/\\/g, '/');
    const base = rel.split('/').pop() || rel;

    if (FORBIDDEN_FILENAMES.has(base)) {
      findings.push({ source: rel, line: 0, rule: 'forbidden-ai-file', sample: base });
      continue;
    }
    if (/^\.env(\..+)?$/i.test(base) && base.toLowerCase() !== '.env.example') {
      findings.push({ source: rel, line: 0, rule: 'forbidden-env-file', sample: base });
      continue;
    }
    if (FORBIDDEN_EXT_RE.test(base)) {
      findings.push({ source: rel, line: 0, rule: 'forbidden-binary-artifact', sample: base });
      continue;
    }
    if (FORBIDDEN_FILENAME_ID_RE.test(rel)) {
      findings.push({ source: rel, line: 0, rule: 'forbidden-internal-filename', sample: base });
      continue;
    }
    if (BINARY_SKIP_RE.test(base)) continue;

    const text = readFileSync(full, 'utf8');
    scanText(rel, text, findings, [...RULES, ...WORKTREE_ONLY_RULES]);
  }
}

function scanHistory(findings) {
  if (!existsSync(join(REPO_ROOT, '.git'))) return;
  const logOut = execFileSync('git', ['log', '--all', '-p', '--no-color'], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  scanText('git-history', logOut, findings);
}

const args = new Set(process.argv.slice(2));
const checkWorktree = args.has('--worktree') || !args.has('--history');
const checkHistory = args.has('--history');

const findings = [];
if (checkWorktree) scanWorktree(findings);
if (checkHistory) scanHistory(findings);

if (findings.length > 0) {
  console.error(`ZERO-LEAK GATE FAILED: ${findings.length} finding(s):`);
  for (const f of findings.slice(0, 50)) {
    console.error(` - ${f.source}:${f.line} [${f.rule}] ${f.sample}`);
  }
  process.exit(1);
}

console.log(
  `ZERO-LEAK GATE PASSED (worktree=${checkWorktree}, history=${checkHistory}, findings=0)`,
);
