import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..');
const KEBAB_ASSET_KEY_RE = /^[a-z0-9]+(?:-[a-z0-9]+)+$/;

function listJsFiles(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) listJsFiles(full, out);
    else if (entry.isFile() && entry.name.endsWith('.js')) out.push(full);
  }
  return out;
}

function stripJsComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

describe('Mechanical coding-standards guardrails', () => {
  it('keeps src/main.js thin (<= 400 lines)', () => {
    const lines = readFileSync(join(ROOT, 'src', 'main.js'), 'utf8').split(/\r?\n/).length;
    expect(lines, `src/main.js has ${lines} lines (cap 400)`).toBeLessThanOrEqual(400);
  });

  it('bans unsupported Web Audio APIs in src/audio/', () => {
    for (const file of listJsFiles(join(ROOT, 'src', 'audio'))) {
      const code = stripJsComments(readFileSync(file, 'utf8'));
      expect(code, `${file} uses cancelAndHoldAtTime`).not.toMatch(/\bcancelAndHoldAtTime\b/);
      expect(code, `${file} sets audioSession to playback`).not.toMatch(/audioSession\s*=\s*['"]playback['"]/);
    }
  });

  it('hides every gameplay #-hud element outside playing in index.html', () => {
    const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
    const bodyStart = html.indexOf('<body');
    const bodyHtml = bodyStart >= 0 ? html.slice(bodyStart) : html;
    const hideBlockMatch = html.match(/body:not\(\[data-screen="playing"\]\)[\s\S]*?\{[^}]*display:\s*none/);
    expect(hideBlockMatch, 'missing body:not([data-screen="playing"]) hide block').not.toBeNull();
    const hideBlock = hideBlockMatch[0];

    // Gameplay HUD panels (exclude opt-in #perf-hud and modal setting toggles).
    const exemptIds = new Set(['perf-hud']);
    const hudIds = [...bodyHtml.matchAll(/id="([a-z0-9-]+-hud)"/g)]
      .map((m) => m[1])
      .filter((id) => !exemptIds.has(id) && !id.startsWith('setting-'));

    expect(hudIds.length).toBeGreaterThanOrEqual(8);
    for (const id of hudIds) {
      expect(
        hideBlock,
        `#${id} missing from body:not([data-screen="playing"]) hide rule`,
      ).toContain(`#${id}`);
    }
  });

  it('keeps banned glossary terms (coins, HP) out of player-facing copy', () => {
    const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
    const bodyStart = html.indexOf('<body');
    const visibleBodyText = html
      .slice(bodyStart >= 0 ? bodyStart : 0)
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<[^>]+>/g, ' ');
    expect(visibleBodyText).not.toMatch(/\bHP\b/);
    expect(visibleBodyText).not.toMatch(/\bcoins?\b/i);

    const copyFiles = [
      join(ROOT, 'src', 'game', 'progression.js'),
      ...listJsFiles(join(ROOT, 'src', 'ui')),
    ];
    for (const file of copyFiles) {
      const code = stripJsComments(readFileSync(file, 'utf8'));
      const literals = [...code.matchAll(/(['"`])((?:\\.|(?!\1)[^\\])*)\1/g)].map((m) => m[2]);
      for (const literal of literals) {
        if (KEBAB_ASSET_KEY_RE.test(literal)) continue;
        expect(literal, `${file} literal contains HP: ${literal}`).not.toMatch(/\bHP\b/);
        expect(literal, `${file} literal contains coins: ${literal}`).not.toMatch(/\bcoins?\b/i);
      }
    }
  });

  it('keeps retired dev.html workflow instructions out of AGENTS.md', () => {
    const agentsMd = readFileSync(join(ROOT, 'AGENTS.md'), 'utf8');
    expect(agentsMd, 'AGENTS.md still references retired dev.html').not.toMatch(/\bdev\.html\b/);
  });
});
