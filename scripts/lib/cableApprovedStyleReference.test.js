import { expect, it } from 'vitest';
import { compareCableGenerationPriority, selectCableGenerationReferences } from './cableApprovedStyleReference.js';
import profiles from './fixtures/cableRequestProfiles.json' with { type: 'json' };
import { prepareCableStyleRequest } from './cableImageStyle.js';
import fs from 'node:fs/promises';
import { readCableCatalogProfile } from './cableCatalogProfile.js';

it('passes the pinned geometry into actual prompts even when one PNG fills both roles', async () => {
  const products = JSON.parse(await fs.readFile('data/catalog-current/products.json'));
  for (const sku of ['YU-0000556', 'YU-0002637']) {
    const { profile } = readCableCatalogProfile({ ...products.find(product => product.sku === sku), conductorConstruction:'solid' });
    const request = await prepareCableStyleRequest(process.cwd(), profile);
    const geometry = request.referenceInputs.find(input => input.role === 'GEOMETRY_MATCH');
    expect(geometry?.sha256).toBe('a05ac4db587347e3ccf94d2e72cacb5e5b94e41796eec659f518eaa7fc8b1c0d');
    expect(request.prompt).toContain('Transfer positions only');
    expect(request.config.additionalReferenceImages.some(input => input.sha256 === geometry.sha256)).toBe(true);
  }
});

it('honours an explicit approved single-pair image to illustrate each twist in a two-pair cable', async () => {
  const products = JSON.parse(await fs.readFile('data/catalog-current/products.json'));
  const { profile } = readCableCatalogProfile(products.find(product => product.sku === 'YU-0001211'));
  const request = await prepareCableStyleRequest(process.cwd(), profile, {
    referenceChoices: { geometry: '85c429a3328cb403ed6118f9f4f31730b7c5a91e26f0abeaaf576318b920f855' },
  });
  const geometry = request.referenceInputs.find(input => input.role === 'GEOMETRY_MATCH');
  expect(geometry?.sha256).toBe('85c429a3328cb403ed6118f9f4f31730b7c5a91e26f0abeaaf576318b920f855');
  expect(request.prompt).toContain('exactly 2 visibly twisted pairs');
  expect(request.prompt).toContain('helical crossover of two insulated cores within one pair');
  expect(request.config.additionalReferenceImages.some(input => input.sha256 === geometry.sha256)).toBe(true);
});

it('pins the approved five-core arrangement across families and manual geometry choices', async () => {
  const sha256 = 'a05ac4db587347e3ccf94d2e72cacb5e5b94e41796eec659f518eaa7fc8b1c0d';
  const base = {
    ...profiles['YU-0000838'], cores: 5,
    coreColors: ['brown', 'black', 'grey', 'blue', 'yellow-green'],
  };
  for (const target of [
    base,
    { ...base, family: 'kvvg', coreColors: Array(5).fill('black') },
    { ...base, family: 'pvs', conductorConstruction: 'stranded', outerJacket: 'white' },
    { ...base, family: 'vbshvng-a-ls', armor: true, armorType: 'steel-tapes' },
  ]) {
    const result = await selectCableGenerationReferences(process.cwd(), target, {
      layout: { id: 'five-perimeter', requiresReviewedLayout: true },
      preferred: { geometry: '4ab76c845a5593d5a386ddc0dfc98de63322aa446c28a174450d52012b374d95' },
    });
    expect(result.selected.find(entry => entry.role === 'GEOMETRY_MATCH')).toMatchObject({
      sha256, allowedUse: expect.stringContaining('Transfer positions only'),
    });
  }
  await expect(selectCableGenerationReferences(process.cwd(), base, { excludeSha256: sha256 }))
    .rejects.toThrow('Закреплённый геометрический референс');
});

it.each([
  ['YU-0000163', { conductorMaterial: 'aluminium' }],
  ['YU-0004915', { conductorConstruction: 'stranded' }],
  ['YU-0002706', { shield: true }],
  ['YU-0000980', { family: 'vvgng-a-ls' }],
  ['YU-0000838', { family: 'vvgng-a-ls' }],
])('selects a compatible approved reference for %s', async (sku, expected) => {
  const reference = await selectCableGenerationReferences(
    process.cwd(),
    profiles[sku]
  );
  expect(reference.librarySize).toBeGreaterThanOrEqual(11);
  const primary = reference.selected.find(entry => entry.role === 'FAMILY_PRIMARY');
  if (sku === 'YU-0002706' && !primary) {
    expect(reference.selected.every(entry => entry.role === 'GEOMETRY_MATCH')).toBe(true);
  } else {
    expect(primary?.profile).toMatchObject(expected);
  }
});

it('keeps exact four-core geometry above a same-family three-core reference', async () => {
  const { compareCableReferenceProfile } = await import('./cableApprovedStyleReference.js');
  const target = {
    ...profiles['YU-0000838'],
    cores: 4,
    coreColors: ['brown', 'black', 'grey', 'yellow-green'],
    visualizationType: 'MULTICORE',
  };
  expect(compareCableReferenceProfile({ ...target, section: 10 }, target).role).toBe('GEOMETRY_MATCH');
  expect(compareCableReferenceProfile({
    ...target, cores: 3, coreColors: target.coreColors.slice(0, 3),
  }, target).role).toBe('LAYOUT_REFERENCE');
  expect(compareCableReferenceProfile({ ...target, visualizationType: 'SIMPLE' }, target).role).toBe('SHEATH_REFERENCE');
  expect(compareCableReferenceProfile({ ...target, conductorShape: 'sector' }, target).role).toBe('STYLE_ONLY');
  expect(compareCableReferenceProfile({
    ...target,
    technicalConstruction: {
      source: 'fixture', armor: false, screen: false, fireBarrier: false, innerSheath: 'PVC',
    },
  }, target)).toBeNull();
});

it('never treats ordinary VVG and confirmed filled VVGz as interchangeable geometry', async () => {
  const { compareCableReferenceProfile } = await import('./cableApprovedStyleReference.js');
  const { getVvgIllustrationSignature } = await import('./cableVvgIllustration.js');
  const { makeVisualIdentity } = await import('./cableVisualClassification.js');
  const { default: rules } = await import('../../data/cableTechnicalConstructionRules.json', { with: { type: 'json' } });
  const ordinary = { ...profiles['YU-0000838'], family: 'vvgng' };
  const filled = { ...ordinary, technicalConstruction: rules.families.vvgz };
  expect(compareCableReferenceProfile(filled, ordinary)).toBeNull();
  expect(compareCableReferenceProfile(ordinary, filled).role).toBe('LAYOUT_REFERENCE');
  expect(compareCableReferenceProfile(filled, filled).role).toBe('GEOMETRY_MATCH');
  expect(getVvgIllustrationSignature(ordinary)).not.toBe(getVvgIllustrationSignature(filled));
  expect(makeVisualIdentity(ordinary).visualKey).not.toBe(makeVisualIdentity(filled).visualKey);
});

it('matches geometry when an omitted inner sheath is undocumented on one side, but rejects a visible extra sheath', async () => {
  const { compareCableReferenceProfile } = await import('./cableApprovedStyleReference.js');
  const target = profiles['YU-0000838'];
  const construction = { source: 'catalog-construction-1', armor: false, screen: false, fireBarrier: false };
  expect(compareCableReferenceProfile({ ...target, technicalConstruction: { ...construction, innerSheath: false } }, target).role)
    .toBe('GEOMETRY_MATCH');
  expect(compareCableReferenceProfile({ ...target, technicalConstruction: { ...construction, innerSheath: 'PVC' } }, target))
    .toBeNull();
});

it('keeps automatic cross-family references limited to geometry', async () => {
  const target = profiles['YU-0000838'];
  const local = await selectCableGenerationReferences(process.cwd(), target);
  expect(local.selected.length).toBeGreaterThan(0);
  const foreign = await selectCableGenerationReferences(process.cwd(), { ...target, family: 'other-technical-family' });
  expect(foreign.selected.every(reference => reference.role === 'GEOMETRY_MATCH')).toBe(true);
});


it('prioritizes close approved references ahead of wider SKU coverage', () => {
  const style = { role: 'protected-style' };
  const exact = { role: 'FAMILY_PRIMARY', rank: [1, 1, 1, 1] };
  const approximate = { role: 'FAMILY_PRIMARY', rank: [1, 0, 1, 1] };
  const groups = [
    { id: 'style', count: 100, references: [style] },
    { id: 'exact-small', count: 2, references: [style, exact] },
    { id: 'approximate', count: 80, references: [style, approximate] },
    { id: 'exact-large', count: 4, references: [style, exact] },
  ];
  expect(groups.sort(compareCableGenerationPriority).map(group => group.id))
    .toEqual(['exact-large', 'exact-small', 'approximate', 'style']);
});

it('uses the approved APvPu reference for matching semiconducting layer steps', async () => {
  const products = JSON.parse(await fs.readFile('data/catalog-current/products.json'));
  const { profile } = readCableCatalogProfile(products.find(product => product.sku === 'YU-0000254'));
  const sha256 = '990a992e25a48bc5a3dc8dc273b3ab0e3e3bb0c312a80d3bd6a09766c1ce49a1';
  const referenceLibrary = [{ sha256, profile, visualKey: 'apvpu', permission: 'PRIMARY' }];
  const matching = await selectCableGenerationReferences(process.cwd(), { ...profile, family: 'another-xlpe-family' }, { referenceLibrary });
  expect(matching.selected).toEqual([expect.objectContaining({
    sha256, role: 'FAMILY_PRIMARY', allowedUse: expect.stringContaining('two semiconducting steps'),
  })]);
  const different = { ...profile, technicalConstruction: { ...profile.technicalConstruction, semiconductingScreens: false } };
  expect((await selectCableGenerationReferences(process.cwd(), different, { referenceLibrary })).selected).toEqual([]);
});

it('passes the wire winding reference only when the target includes that layer', async () => {
  const products = JSON.parse(await fs.readFile('data/catalog-current/products.json'));
  const { profile } = readCableCatalogProfile(products.find(product => product.sku === 'YU-0005228'));
  const request = await prepareCableStyleRequest(process.cwd(), profile);
  const layer = request.referenceInputs.find(input => input.role === 'LAYER_DETAIL');
  expect(layer?.sha256).toBe('f8418a63f9686c72edfb9ab86d90420b63d952fe9dfa7d95d210385d73a203bc');
  expect(layer.allowedUse).toContain('thin fibrous yarn winding');
  expect(request.config.additionalReferenceImages.some(input => input.sha256 === layer.sha256)).toBe(true);

  const ordinaryWire = readCableCatalogProfile(products.find(product => product.sku === 'YU-0004650')).profile;
  const ordinaryRequest = await prepareCableStyleRequest(process.cwd(), ordinaryWire);
  expect(ordinaryRequest.referenceInputs.some(input => input.role === 'LAYER_DETAIL')).toBe(false);
});

it('keeps both layout references within the edit limit for a filled four-pair cable', async () => {
  const products = JSON.parse(await fs.readFile('data/catalog-current/products.json'));
  const { profile } = readCableCatalogProfile(products.find(product => product.sku === 'YU-0001909'));
  const request = await prepareCableStyleRequest(process.cwd(), profile);

  expect(request.referenceInputs.map(input => input.role)).toEqual([
    'protected-style', 'LAYOUT_REFERENCE', 'GEOMETRY_MATCH',
  ]);
  expect(request.config.additionalReferenceImages).toHaveLength(2);
});
