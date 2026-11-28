import { expect, it } from 'vitest';
import rules from '../../data/cableTechnicalConstructionRules.json' with { type: 'json' };
import { vvgCutPrompt, vvgCutQuality } from './cableIllustrationRules.js';

const ordinary = {
  family: 'vvg', cores: 4, coreColors: ['brown','black','grey','yellow-green'],
  productType: 'power-cable', conductorMaterial: 'copper', conductorConstruction: 'solid',
  conductorShape: 'circular', geometry: 'round', hasOuterJacket: true, armor: false,
  shield: false, specialElements: [], visualizationType: 'SIMPLE',
};
const filled = { ...ordinary, technicalConstruction: rules.families.vvgz };

it('separates flush filling from compact packing without adding an inner sheath', () => {
  expect(vvgCutQuality(ordinary).checks).toEqual(['compactPack']);
  expect(vvgCutPrompt(vvgCutQuality(ordinary))).toContain('Do not add filler');
  expect(vvgCutQuality(filled).checks).toEqual(['flushFilling', 'compactPack']);
  expect(vvgCutPrompt(vvgCutQuality(filled))).toContain('same oblique cut plane');
  expect(vvgCutQuality({ ...ordinary, shield: true })).toBeNull();
});
