import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import * as rules from '../src/proceduralRules.js';

// The tuning constants have ONE source of truth: the Constants block of
// docs/procedural-rules.md. This test reads that block and pins every named
// value to the module, so retuning the doc without the code (or the reverse)
// fails loudly instead of drifting.
function docConstants() {
  const doc = readFileSync(new URL('../docs/procedural-rules.md', import.meta.url), 'utf8');
  const block = doc.split('## Constants')[1].split('## Guarantees')[0];
  const out = {};
  for (const m of block.matchAll(/^\|?\s*([A-Z_]+)\s*=\s*([0-9.]+)/gm)) out[m[1]] = Number(m[2]);
  return out;
}

describe('procedural rules constants', () => {
  it('name every constant in the docs/procedural-rules.md Constants block with the documented value', () => {
    const doc = docConstants();
    expect(Object.keys(doc).length).toBeGreaterThan(0);
    for (const [name, value] of Object.entries(doc)) {
      expect(rules[name], name).toBe(value);
      expect(rules.PROCEDURAL_RULES[name], `PROCEDURAL_RULES.${name}`).toBe(value);
    }
  });

  it('are frozen: tuning happens by editing the module (or the doc), never by mutation', () => {
    expect(Object.isFrozen(rules.PROCEDURAL_RULES)).toBe(true);
  });

  it('list the three requirement types in the Constants order, with the Car archetype each needs', () => {
    expect(rules.REQUIREMENT_TYPES).toEqual(['standing-shot', 'timing', 'drift-precision']);
    // Standing shots need no Car; timing needs the fast Car, drift-precision the drifty one.
    expect(rules.REQUIREMENT_ARCHETYPE).toEqual({
      'standing-shot': null,
      timing: 'fast',
      'drift-precision': 'drifty',
    });
    expect(rules.CAR_ARCHETYPES).toEqual(['fast', 'heavy', 'drifty']);
  });
});
