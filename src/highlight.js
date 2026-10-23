// Syntax colouring for diffs, File View and Blame ("Toggle Syntax
// Highlighting", setting `editor.syntaxHighlighting`). Only the core of
// highlight.js and the languages in hljs.js are bundled, in a chunk of their
// own that loads the first time colouring is on.
let hljs = null;
let loading = null;

// Load highlight.js the first time colouring is wanted. Until it resolves,
// highlightLines returns null and lines show uncoloured.
export function loadHighlighter() {
  loading ??= import('./hljs.js').then((m) => {
    hljs = m.default;
  });
  return loading;
}

export const highlighterReady = () => hljs != null;

const BY_EXT = {
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  jsx: 'javascript',
  ts: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  tsx: 'typescript',
  json: 'json',
  jsonc: 'json',
  json5: 'json',
  css: 'css',
  scss: 'scss',
  sass: 'scss',
  less: 'less',
  html: 'xml',
  htm: 'xml',
  xhtml: 'xml',
  xml: 'xml',
  svg: 'xml',
  vue: 'xml',
  svelte: 'xml',
  plist: 'xml',
  csproj: 'xml',
  xaml: 'xml',
  md: 'markdown',
  markdown: 'markdown',
  py: 'python',
  pyw: 'python',
  rb: 'ruby',
  rake: 'ruby',
  gemspec: 'ruby',
  go: 'go',
  rs: 'rust',
  java: 'java',
  kt: 'kotlin',
  kts: 'kotlin',
  scala: 'scala',
  groovy: 'groovy',
  gradle: 'groovy',
  c: 'c',
  h: 'c',
  cc: 'cpp',
  cpp: 'cpp',
  cxx: 'cpp',
  hpp: 'cpp',
  hh: 'cpp',
  hxx: 'cpp',
  m: 'objectivec',
  mm: 'objectivec',
  cs: 'csharp',
  php: 'php',
  sh: 'bash',
  bash: 'bash',
  zsh: 'bash',
  ps1: 'powershell',
  psm1: 'powershell',
  yml: 'yaml',
  yaml: 'yaml',
  toml: 'ini',
  ini: 'ini',
  cfg: 'ini',
  conf: 'ini',
  properties: 'ini',
  sql: 'sql',
  swift: 'swift',
  lua: 'lua',
  pl: 'perl',
  pm: 'perl',
  r: 'r',
  dart: 'dart',
  ex: 'elixir',
  exs: 'elixir',
  hs: 'haskell',
  graphql: 'graphql',
  gql: 'graphql',
  proto: 'protobuf',
  cmake: 'cmake',
  mk: 'makefile',
};
const BY_NAME = {
  dockerfile: 'dockerfile',
  containerfile: 'dockerfile',
  makefile: 'makefile',
  gnumakefile: 'makefile',
  'cmakelists.txt': 'cmake',
  gemfile: 'ruby',
  rakefile: 'ruby',
  '.bashrc': 'bash',
  '.zshrc': 'bash',
  '.profile': 'bash',
  '.gitconfig': 'ini',
  '.editorconfig': 'ini',
};

// Past these sizes colouring would make the view slow, so it is skipped.
const MAX_TEXT = 400_000;
const MAX_LINE = 3_000;

// The language for a file, from its name or extension; null when unknown.
export function langFor(path) {
  const name = path.split('/').pop().toLowerCase();
  if (BY_NAME[name]) return BY_NAME[name];
  if (name.startsWith('dockerfile.')) return 'dockerfile';
  const ext = /\.([^.]+)$/.exec(name)?.[1];
  return (ext && BY_EXT[ext]) || null;
}

// Split highlighted HTML into lines, closing the spans still open at each
// line break and opening them again on the next line.
function splitLines(html) {
  const out = [];
  const open = [];
  let cur = '';
  for (const m of html.matchAll(/(<span[^>]*>)|(<\/span>)|(\n)|([^<\n]+)/g)) {
    if (m[1]) {
      open.push(m[1]);
      cur += m[1];
    } else if (m[2]) {
      open.pop();
      cur += m[2];
    } else if (m[3]) {
      out.push(cur + '</span>'.repeat(open.length));
      cur = open.join('');
    } else cur += m[4];
  }
  out.push(cur + '</span>'.repeat(open.length));
  return out;
}

// Colour consecutive lines of one file as a whole (so comments and strings
// spanning lines come out right) and return one HTML string per line, or null.
export function highlightLines(lines, lang) {
  if (!hljs || !lang || !lines.length) return null;
  const text = lines.join('\n');
  if (text.length > MAX_TEXT || lines.some((l) => l.length > MAX_LINE)) return null;
  try {
    return splitLines(hljs.highlight(text, { language: lang, ignoreIllegals: true }).value);
  } catch {
    return null;
  }
}

// Wrap the characters from..to of a highlighted line in the changed-word
// mark. The mark only wraps text, never a tag, so the spans stay nested.
export function markHtml(html, [from, to]) {
  let pos = 0;
  let out = '';
  for (const m of html.matchAll(/(<[^>]+>)|([^<]+)/g)) {
    if (m[1]) {
      out += m[1];
      continue;
    }
    let inMark = false;
    for (const ch of m[2].match(/&[#\w]+;|[\s\S]/g)) {
      const want = pos >= from && pos < to;
      if (want !== inMark) {
        out += want ? '<span class="word">' : '</span>';
        inMark = want;
      }
      out += ch;
      pos++;
    }
    if (inMark) out += '</span>';
  }
  return out;
}

// Add `html` to each line of a numbered hunk: the old side (context and
// deletions) and the new side (context and additions) are coloured apart.
export function highlightHunk(lines, lang) {
  if (!lang) return lines;
  const oldSide = [];
  const newSide = [];
  lines.forEach((l, i) => {
    if (l.t === 'ctx') {
      oldSide.push(i);
      newSide.push(i);
    } else if (l.t === 'del') oldSide.push(i);
    else if (l.t === 'add') newSide.push(i);
  });
  const oldHtml = highlightLines(
    oldSide.map((i) => lines[i].text),
    lang,
  );
  const newHtml = highlightLines(
    newSide.map((i) => lines[i].text),
    lang,
  );
  if (!oldHtml || !newHtml) return lines;
  oldSide.forEach((i, k) => {
    if (lines[i].t === 'del') lines[i].html = oldHtml[k];
  });
  newSide.forEach((i, k) => {
    lines[i].html = newHtml[k];
  });
  return lines;
}
