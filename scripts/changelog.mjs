#!/usr/bin/env node
// CHANGELOG.md is the one place release notes are written, for end users.
//
//   node scripts/changelog.mjs check            refuse entries that read like code or a vulnerability
//   node scripts/changelog.mjs ready            `check`, and Unreleased has something to release
//   node scripts/changelog.mjs release          Unreleased becomes package.json's version, then `website`
//   node scripts/changelog.mjs notes <version>  that version's notes, as Markdown (the GitHub release)
//   node scripts/changelog.mjs website [dir]    write the website's src/data/changelog.json
//
// `ready` and `release` are package.json's `preversion` and `version`
// scripts, so `npm version` refuses to bump without notes, then moves them.
// The website repository is GITOCTA_WEBSITE, or ../git-octa-website next to
// this one; when it isn't there, `release` skips it with a warning.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const FILE = path.join(ROOT, 'CHANGELOG.md');
const SECTIONS = ['New', 'Improved', 'Fixed', 'Security'];
const SECURITY_ENTRY = 'Security improvements.';

// What an entry must not contain. The changelog and the website are public,
// so entries describe what users see, never the code or a weakness.
const FORBIDDEN = [
  [/\b[0-9a-f]{7,40}\b/, 'a commit hash'],
  [/\b[\w-]+\.(?:c?js|mjs|jsx|tsx?|json|ya?ml|css|html|sh)\b/i, 'a source file name'],
  [/\b(?:electron|src|scripts|tests|vendor|node_modules)\//, 'a path in the source'],
  [/\w\(\)/, 'a function call'],
  [/\b(?:ipc|preload|renderer|main process|stack trace|null|undefined)\b/i, 'internals'],
  [
    /\b(?:CVE-|vulnerab|exploit|inject|XSS|RCE|bypass|privilege|arbitrary|leak|attacker|malicious)/i,
    'vulnerability details',
  ],
];

/** Parses CHANGELOG.md into [{ version, date, sections: [{ title, items }] }], Unreleased first with a null date. */
export function parse(text) {
  const releases = [];
  let release = null;
  let section = null;
  // CRLF too: a Windows checkout with core.autocrlf has it, and `.` stops at \r.
  text.split(/\r?\n/).forEach((line, i) => {
    const at = `CHANGELOG.md:${i + 1}`;
    let m;
    if ((m = line.match(/^## (.+?)\s*$/))) {
      const head = m[1].match(/^(\d+\.\d+\.\d+(?:-[\w.]+)?) - (\d{4}-\d{2}-\d{2})$/);
      if (m[1] !== 'Unreleased' && !head) throw new Error(`${at}: expected "## Unreleased" or "## 1.2.3 - YYYY-MM-DD"`);
      release = { version: head ? head[1] : 'Unreleased', date: head ? head[2] : null, sections: [] };
      releases.push(release);
      section = null;
    } else if ((m = line.match(/^### (.+?)\s*$/))) {
      if (!release) throw new Error(`${at}: a heading before the first version`);
      if (!SECTIONS.includes(m[1])) throw new Error(`${at}: "${m[1]}" isn't one of ${SECTIONS.join(', ')}`);
      section = { title: m[1], items: [] };
      release.sections.push(section);
    } else if ((m = line.match(/^- (.+)$/))) {
      if (!section) {
        if (release) throw new Error(`${at}: an entry outside New, Improved, Fixed or Security`);
        return; // the introduction
      }
      section.items.push(m[1].trim());
    } else if (/^\s+\S/.test(line) && section?.items.length) {
      section.items[section.items.length - 1] += ` ${line.trim()}`;
    }
  });
  return releases;
}

/** The problems with these releases' entries, as messages. */
export function lint(releases) {
  const problems = [];
  const seen = new Set();
  for (const r of releases) {
    if (seen.has(r.version)) problems.push(`${r.version} is listed twice`);
    seen.add(r.version);
    for (const s of r.sections) {
      if (!s.items.length) problems.push(`${r.version} ▸ ${s.title} has no entries`);
      for (const item of s.items) {
        if (s.title === 'Security' && item !== SECURITY_ENTRY)
          problems.push(`${r.version} ▸ Security: write "${SECURITY_ENTRY}" and nothing more, not "${item}"`);
        for (const [re, what] of FORBIDDEN) {
          if (re.test(item)) problems.push(`${r.version} ▸ ${s.title}: "${item}" mentions ${what}`);
        }
      }
    }
  }
  return problems;
}

/** CHANGELOG.md with its Unreleased entries moved under `version`, dated `date`, and a new empty Unreleased. */
export function release(text, version, date) {
  const releases = parse(text);
  if (releases.some((r) => r.version === version)) return text;
  const unreleased = releases.find((r) => r.version === 'Unreleased');
  if (!unreleased) throw new Error('CHANGELOG.md has no "## Unreleased" section');
  if (!unreleased.sections.some((s) => s.items.length))
    throw new Error(`Nothing under Unreleased in CHANGELOG.md. Describe what's new in ${version} for users first.`);
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  return text.replace(/^## Unreleased[ \t]*(?=\r?$)/m, `## Unreleased${eol}${eol}## ${version} - ${date}`);
}

/** One release's notes as Markdown. */
export function notes(releases, version) {
  const r = releases.find((x) => x.version === version);
  if (!r) throw new Error(`CHANGELOG.md has no section for ${version}`);
  return r.sections.map((s) => `### ${s.title}\n\n${s.items.map((i) => `- ${i}`).join('\n')}\n`).join('\n');
}

/** What the website reads: released versions only, newest first. */
export function forWebsite(releases) {
  return {
    releases: releases
      .filter((r) => r.date)
      .map(({ version, date, sections }) => ({ version, date, sections: sections.filter((s) => s.items.length) })),
  };
}

function read() {
  const releases = parse(fs.readFileSync(FILE, 'utf8'));
  const problems = lint(releases);
  if (problems.length) throw new Error(`CHANGELOG.md:\n${problems.map((p) => `  ${p}`).join('\n')}`);
  return releases;
}

function writeWebsite(dir, { optional = false } = {}) {
  const site = path.resolve(dir ?? process.env.GITOCTA_WEBSITE ?? path.join(ROOT, '..', 'git-octa-website'));
  if (!fs.existsSync(path.join(site, 'package.json'))) {
    if (optional) return console.warn(`changelog: no website repository at ${site}, so its changelog wasn't updated`);
    throw new Error(`No website repository at ${site}`);
  }
  const out = path.join(site, 'src', 'data', 'changelog.json');
  const json = `${JSON.stringify(forWebsite(read()), null, 2)}\n`;
  fs.mkdirSync(path.dirname(out), { recursive: true });
  if (fs.existsSync(out) && fs.readFileSync(out, 'utf8') === json)
    return console.log(`changelog: ${out} is up to date`);
  fs.writeFileSync(out, json);
  console.log(`changelog: wrote ${out}. Commit it in the website repository.`);
}

function main([cmd, arg]) {
  if (cmd === 'check') {
    read();
    console.log('changelog: OK');
  } else if (cmd === 'ready') {
    const unreleased = read().find((r) => r.version === 'Unreleased');
    if (!unreleased?.sections.some((s) => s.items.length))
      throw new Error("Nothing under Unreleased in CHANGELOG.md. Describe what's new for users first.");
    console.log('changelog: ready');
  } else if (cmd === 'release') {
    const { version } = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    read();
    const date = new Date().toISOString().slice(0, 10);
    fs.writeFileSync(FILE, release(fs.readFileSync(FILE, 'utf8'), version, date));
    read();
    console.log(`changelog: Unreleased is now ${version}`);
    writeWebsite(undefined, { optional: true });
  } else if (cmd === 'notes') {
    if (!arg) throw new Error('Usage: changelog.mjs notes <version>');
    process.stdout.write(notes(read(), arg.replace(/^v/, '')));
  } else if (cmd === 'website') {
    writeWebsite(arg);
  } else {
    throw new Error('Usage: changelog.mjs check | ready | release | notes <version> | website [dir]');
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
