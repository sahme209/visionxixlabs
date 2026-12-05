import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { it, expect } from 'vitest';

// The self-hosted website image does not install desktop-only packages (Tauri plugins),
// so cockpit code may import only pure desktop files that themselves import no desktop client.
const roots = ['components/cockpit', 'app/control', 'app/api/control'];
const files = (dir: string): string[] => readdirSync(dir).flatMap((n) => {
  const p = join(dir, n);
  if (statSync(p).isDirectory()) return n === '__tests__' ? [] : files(p);
  return /\.tsx?$/.test(n) ? [p] : [];
});

it('cockpit never pulls the desktop client or Tauri into the website build', () => {
  const offenders: string[] = [];
  const seen = new Set<string>();
  const visit = (file: string, from: string) => {
    if (seen.has(file)) return; seen.add(file);
    const src = readFileSync(file, 'utf8');
    if (/@tauri-apps\//.test(src)) offenders.push(`${from} -> ${file}`);
    for (const m of src.matchAll(/from\s+["'](\.[^"']+)["']/g)) {
      if (!file.includes('desktop/src')) continue;
      const base = join(file, '..', m[1]);
      const target = [base + '.ts', base + '.tsx'].find((c) => { try { return statSync(c).isFile(); } catch { return false; } });
      if (target) visit(target, from);
    }
  };
  for (const root of roots) for (const f of files(root)) {
    for (const m of readFileSync(f, 'utf8').matchAll(/from\s+["']([^"']*desktop\/src\/[^"']+)["']/g)) {
      const base = join(f, '..', m[1]);
      const target = [base + '.ts', base + '.tsx'].find((c) => { try { return statSync(c).isFile(); } catch { return false; } });
      if (/desktopClient/.test(m[1])) offenders.push(`${f} -> ${m[1]}`);
      if (target) visit(target, f);
    }
  }
  expect(offenders).toEqual([]);
});
