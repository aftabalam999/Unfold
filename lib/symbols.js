// Finds the named things (functions, classes, types) a file defines at its top level.

const RULES = {
  js: [
    [/^(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*([\w$]+)/, 'function'],
    [/^(?:export\s+)?(?:default\s+)?(?:abstract\s+)?class\s+([\w$]+)/, 'class'],
    [/^(?:export\s+)?(?:const|let|var)\s+([\w$]+)[^=]*=\s*(?:async\s*)?(?:function\b|\([^)]*\)\s*(?::[^=]+)?=>|[\w$]+\s*=>|(?:React\.)?(?:memo|forwardRef)\b)/, 'function'],
    [/^export\s+(?:const|let|var)\s+([\w$]+)/, 'value'],
    [/^(?:export\s+)?(?:interface|type|enum)\s+([\w$]+)/, 'type'],
    [/^(?:module\.)?exports\.([\w$]+)\s*=/, 'function'],
  ],
  py: [[/^(?:async\s+)?def\s+(\w+)/, 'function'], [/^class\s+(\w+)/, 'class']],
  go: [[/^func\s+(?:\([^)]*\)\s*)?(\w+)/, 'function'], [/^type\s+(\w+)/, 'type']],
  rs: [[/^(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?fn\s+(\w+)/, 'function'], [/^(?:pub(?:\([^)]*\))?\s+)?(?:struct|enum|trait)\s+(\w+)/, 'type']],
  rb: [[/^\s*(?:class|module)\s+([\w:]+)/, 'class'], [/^\s*def\s+([\w.?!]+)/, 'function']],
  php: [[/^\s*(?:abstract\s+|final\s+)*(?:class|interface|trait)\s+(\w+)/, 'class'], [/^\s*(?:public\s+|static\s+)*function\s+(\w+)/, 'function']],
  jvm: [[/^\s*(?:@\w+\s+)*(?:(?:public|private|protected|internal|abstract|final|open|data|sealed|static|partial)\s+)*(?:class|interface|enum|record|object|struct|protocol)\s+(\w+)/, 'class'],
    [/^\s*(?:(?:public|private|internal|override|suspend|static)\s+)*(?:fun|func)\s+(\w+)/, 'function']],
  dart: [[/^(?:abstract\s+)?class\s+(\w+)/, 'class'], [/^(?:[\w<>?]+\s+)(\w+)\s*\([^;]*$/, 'function']],
};
const FAMILY = {
  JavaScript: 'js', TypeScript: 'js', Vue: 'js', Svelte: 'js', Astro: 'js', Python: 'py', Go: 'go', Rust: 'rs', Ruby: 'rb', PHP: 'php',
  Java: 'jvm', Kotlin: 'jvm', 'C#': 'jvm', Swift: 'jvm', Scala: 'jvm', Dart: 'dart',
};

export function findSymbols(text, language) {
  const rules = RULES[FAMILY[language]];
  if (!rules) return [];
  const found = [];
  const seen = new Set();
  const lines = text.split('\n');
  for (let i = 0; i < lines.length && found.length < 80; i++) {
    if (lines[i].length > 400) continue;
    for (const [re, kind] of rules) {
      const name = re.exec(lines[i])?.[1];
      if (!name) continue;
      if (!seen.has(name)) {
        seen.add(name);
        found.push({ name, kind, line: i + 1, exported: /^export\b|^(module\.)?exports|^pub\b/.test(lines[i]) });
      }
      break;
    }
  }
  return found;
}
