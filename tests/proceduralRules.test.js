import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import * as rules from '../src/proceduralRules.js';
import {
  areaDifficultyScore,
  spineTotalScore,
  requiredScoreForLevel,
  ceilingForOwned,
  tierForOwned,
} from '../src/proceduralRules.js';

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

// Worked examples use the doc's numbers as literals (standing shot 1, timing
// 2, drift-precision 3, +0.5 per extra target; ceilings 3 / 6 / 9), so the
// math is checked against the rule text, not against itself.
describe('Difficulty Score', () => {
  it('scores an Area by its requirement type plus a fraction per extra target', () => {
    expect(areaDifficultyScore({ requirementType: 'standing-shot', targetCount: 1 })).toBe(1);
    expect(areaDifficultyScore({ requirementType: 'timing', targetCount: 1 })).toBe(2);
    expect(areaDifficultyScore({ requirementType: 'drift-precision', targetCount: 1 })).toBe(3);
    expect(areaDifficultyScore({ requirementType: 'standing-shot', targetCount: 3 })).toBe(2);
    expect(areaDifficultyScore({ requirementType: 'timing', targetCount: 5 })).toBe(4);
    expect(areaDifficultyScore({ requirementType: 'drift-precision', targetCount: 2 })).toBe(3.5);
  });

  it('treats an Area that declares neither field as the standing shot it has always been', () => {
    expect(areaDifficultyScore({ puzzleTarget: { x: 0, z: 14, hitsNeeded: 3 } })).toBe(1);
  });

  it('sums the Spine total over the Spine only - a Side Area contributes nothing', () => {
    const standing = { requirementType: 'standing-shot' };
    const timing = { requirementType: 'timing', targetCount: 3 };
    expect(spineTotalScore({ spine: [standing, timing] })).toBe(4);
    expect(spineTotalScore({ spine: [standing, timing], sideArea: { requirementType: 'drift-precision', targetCount: 5 } })).toBe(4);
  });

  it('ramps the required total per Level index from START_DIFFICULTY by LEVEL_RAMP, with nothing demanded of the hand-authored Level 1', () => {
    expect(requiredScoreForLevel(2)).toBe(2);
    expect(requiredScoreForLevel(3)).toBe(3);
    expect(requiredScoreForLevel(4)).toBe(4.5);
    expect(requiredScoreForLevel(5)).toBe(6.75);
    expect(requiredScoreForLevel(1)).toBeNull();
  });
});

describe('owned-Car sets', () => {
  it('raise the Ceiling by archetype count: on foot 3, one Car 6, two Cars 9, all three no ceiling', () => {
    expect(ceilingForOwned([])).toBe(3);
    expect(ceilingForOwned(['fast'])).toBe(6);
    expect(ceilingForOwned(['drifty'])).toBe(6);
    expect(ceilingForOwned(['fast', 'heavy'])).toBe(9);
    expect(ceilingForOwned(['fast', 'heavy', 'drifty'])).toBe(Infinity);
    // Owning a stat variant of an archetype you already have is still one archetype.
    expect(ceilingForOwned(['fast', 'fast'])).toBe(6);
  });

  it('make the tier of usable requirement types: standing shots always, timing with the fast Car, drift-precision with the drifty one', () => {
    expect(tierForOwned([])).toEqual(['standing-shot']);
    expect(tierForOwned(['fast'])).toEqual(['standing-shot', 'timing']);
    expect(tierForOwned(['drifty'])).toEqual(['standing-shot', 'drift-precision']);
    expect(tierForOwned(['drifty', 'heavy'])).toEqual(['standing-shot', 'drift-precision']);
    expect(tierForOwned(['drifty', 'fast', 'heavy'])).toEqual(['standing-shot', 'timing', 'drift-precision']);
  });
});
