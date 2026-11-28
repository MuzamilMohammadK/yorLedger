/**
 * Fails if any relative import in web/src, shared/src, or functions/src
 * references a tracked file with a different filename case (Linux CI guard).
 */
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const tracked = new Set(
  execSync('git ls-files', { encoding: 'utf8' })
    .split(/\r?\n/)
    .map(s => s.trim())
    .filter(Boolean)
);

const lowerMap = new Map();
for (const f of tracked) {
  lowerMap.set(f.toLowerCase(), f);
}

const sourceFiles = [...tracked].filter(
  f => /^(web|shared|functions)\/src\/.*\.(ts|tsx|js|jsx|mjs)$/.test(f)
);

const importRe = /(?:from\s+['"](\.[^'"]+)['"]|import\s*\(\s*['"](\.[^'"]+)['"]\s*\))/g;
const exts = ['', '.ts', '.tsx', '.js', '.jsx', '/index.ts', '/index.tsx', '/index.js'];
const mismatches = [];

for (const file of sourceFiles) {
  const text = readFileSync(file, 'utf8');
  const dir = path.posix.dirname(file);
  let m;
  while ((m = importRe.exec(text)) !== null) {
    const rel = m[1] || m[2];
    if (!rel) continue;
    const base = path.posix.normalize(path.posix.join(dir, rel));
    // Strip .js extension used in NodeNext/ESM TypeScript imports if .ts exists
    const candidates = [base, base.replace(/\.js$/, '.ts'), base.replace(/\.js$/, '.tsx')];
    for (const cand of candidates) {
      for (const ext of exts) {
        const probe = cand + ext;
        if (tracked.has(probe)) break;
        const real = lowerMap.get(probe.toLowerCase());
        if (real && real !== probe) {
          mismatches.push(`${file}: imports "${rel}" -> resolved "${probe}", tracked file is "${real}"`);
          break;
        }
      }
    }
  }
}

if (mismatches.length > 0) {
  console.error('Case-mismatch imports detected (would fail on Linux CI):');
  for (const msg of mismatches) console.error('  -', msg);
  process.exit(1);
}
console.log(`Checked ${sourceFiles.length} source files: no case-mismatched imports.`);
