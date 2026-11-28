import { prepareCableStyleRequest } from './cableImageStyle.js';
import { withCableStyleSandbox } from './fixtures/cableStyleSandbox.js';
import { expect, test } from 'vitest';
import { cableSectionVariantReader, readCableCatalogProfile } from './cableCatalogProfile.js';
import { buildCableTechnicalProfile, technicalProfilePrompt } from './cableTechnicalProfile.js';
import { catalogCableSpecs } from './fixtures/cableCatalogFixture.js';
import { cableReusableConstructionKey, cableSchematicSignature } from './cableReferenceCompatibility.js';

const ordinary = { sku: 'A', markFamily: 'ВВГ', cores: 3, specs: catalogCableSpecs };
const patch = specs => ({ ...ordinary, specs: { ...ordinary.specs, ...specs } });
const read = specs => readCableCatalogProfile(patch(specs));

test('keeps explicitly unpaired cores out of the paired image group', () => {
  const product = { ...ordinary, markFamily: 'КПСВВ', cores: 4, crossSection: 0.5 };
  const named = readCableCatalogProfile({ ...product, name: 'КПСВВ 2×2×0,5' }).profile;
  const described = readCableCatalogProfile({ ...product, description: 'Жилы скручены попарно.' }).profile;
  const unpaired = readCableCatalogProfile({
    ...product, cores: 2, groupCores: 2, conductorConfiguration: '2×2×0,5',
    description: 'Жилы без попарной скрутки.',
  }).profile;
  expect([named, described, unpaired].map(profile => profile.cores)).toEqual([4, 4, 4]);
  expect([named.pairedGroupSize, described.pairedGroupSize]).toEqual([2, 2]);
  expect(unpaired.pairedGroupSize).toBeUndefined();
  expect(cableReusableConstructionKey(unpaired)).not.toBe(cableReusableConstructionKey(named));
});

test('shares execution and compatible facts only across section variants of the same name', () => {
  const variant = (sku, section, execution, name = 'ВВГ') => ({
    ...patch({ 'Конструкция токопроводящей жилы': execution }), sku, crossSection: section,
    name: name + ' 3×' + section,
  });
  const both = 'Однопроволочная или многопроволочная';
  const first = variant('A', 1.5, both);
  const second = variant('B', 2.5, both);
  expect(readCableCatalogProfile(first).profile.conductorConstruction)
    .toBe(readCableCatalogProfile(second).profile.conductorConstruction);

  const donor = variant('C', 4, 'Многопроволочная');
  const other = variant('D', 6, both, 'ВВГ-П');
  const readGroup = cableSectionVariantReader([first, second, donor, other]);
  expect(readGroup(first).profile.conductorConstruction).toBe('stranded');
  expect(readGroup(second).source.sectionVariantEvidence['Конструкция токопроводящей жилы'].sku).toBe('C');
  expect(readGroup(other).source.sectionVariantEvidence).toBeUndefined();
  const conflict = variant('E', 6, 'Однопроволочная');
  expect(cableSectionVariantReader([first, donor, conflict])(first).source.sectionVariantEvidence).toBeUndefined();
});

test('reuses a section profile across price changes and recomputes it when donor facts change', () => {
  const field = 'Конструкция токопроводящей жилы';
  const first = { ...patch({ [field]: 'Однопроволочная или многопроволочная' }),
    sku: 'incremental-first', name: 'ВВГ 3×1.5', crossSection: 1.5, price: 100 };
  const donor = { ...patch({ [field]: 'Многопроволочная' }),
    sku: 'incremental-donor', name: 'ВВГ 3×4', crossSection: 4, price: 200 };
  const before = cableSectionVariantReader([first, donor], { incremental: true })(first);
  const updated = { ...first, price: 120, stock: 30 };
  const sameGroup = [updated, { ...donor, price: 220 }];
  expect(cableSectionVariantReader(sameGroup, { incremental: true })(updated)).toBe(before);
  const changed = [updated, { ...donor, specs: { ...donor.specs, [field]: 'Однопроволочная' } }];
  const after = cableSectionVariantReader(changed, { incremental: true })(updated);
  expect(after).toEqual(cableSectionVariantReader(changed.map(row => ({ ...row })))(updated));
  expect(after.profile.conductorConstruction).toBe('solid');
  expect(after).not.toBe(before);
});

test('defaults unspecified conductor shape to round and keeps a sector marking', () => {
  const product = patch({ 'Форма токопроводящей жилы': undefined });
  const ordinary = readCableCatalogProfile(product);
  expect(ordinary.profile.conductorShape).toBe('circular');
  expect(ordinary.known.conductorShape).toBeNull();
  expect(ordinary.profile.schematicAssumptions).toBeUndefined();
  expect(readCableCatalogProfile({ ...product, attributes: ['мс'] }).profile.conductorShape).toBe('sector');
});

test('optional unknown interfaces and drain are preserved as unknown and never rendered as extra layers', () => {
  const result = read({ 'Дренажный проводник': undefined, 'Разделительный слой': undefined,
    'Внутренняя оболочка': undefined, 'Огнестойкий барьер': undefined });
  expect(result.issues).toEqual([]);
  expect(result.requirements.optional).toContain('Дренажный проводник');
  const contract = buildCableTechnicalProfile(result.profile);
  expect(contract.innerSheath.status).toBe('unknown');
  expect(result.known.drainWire).toBeNull();
  expect(contract.fireBarrierStatus).toBe('unknown');
  expect(contract.layers.map(layer => layer.role)).toEqual(['outer-jacket', 'individual-insulation']);
  expect(technicalProfilePrompt(contract)).toContain('Never depict internal screen drain or contact wires');
});

test('missing fields produce marked assumptions while contradictory layers remain blocked and FR uses a schematic default', () => {
  const incomplete = patch({ 'Форма кабеля': undefined, 'Заполнение сердечника': undefined });
  const first = readCableCatalogProfile(incomplete);
  expect(first.profile.schematicAssumptions['Форма кабеля'].status).toBe('UNCONFIRMED');
  expect(first.issues).not.toContain('catalog-missing-or-ambiguous: Заполнение сердечника');
  expect(first.visualKey).toBe(readCableCatalogProfile({ ...incomplete, sku: 'B' }).visualKey);
  const marked = readCableCatalogProfile({ ...incomplete, sku: 'B', attributes: ['з'] });
  expect(marked.profile.technicalConstruction.interstitialFilling)
    .toMatchObject({ status: 'present', placement: 'between-insulated-cores' });
  expect(first.profile.schematicAssumptions).not.toHaveProperty('Заполнение сердечника');
  const unrelated = readCableCatalogProfile({ ...incomplete, attributes: ['З'],
    designationDecoded: { tokens: [{ code: 'з', text: 'Защитная фторопластовая оболочка' }] } });
  expect(unrelated.known.filling).toBeNull();
  expect(read({ 'Материал заполнения': 'ПВХ' }).issues).toContain('catalog-conflict: слои и флаги исполнения');
  expect(read({ 'Бронированный': 'Да' }).profile.armorType).toBe('schematic-armor');
  expect(read({ 'Экранированный': 'Да' }).profile.schematicAssumptions['Расположение экрана'].status).toBe('UNCONFIRMED');
  expect(readCableCatalogProfile({ ...ordinary, attributes: ['нг(А)-FRLS'],
    specs: { ...ordinary.specs, 'Огнестойкий барьер': undefined } }).profile.schematicAssumptions['Огнестойкий барьер'].value)
    .toBe('Да');
});

test('visibly distinct constructions remain distinct and matching SKU identities share a visual key', () => {
  const variants = [
    {}, { 'Конструкция токопроводящей жилы': 'Многопроволочная' }, { 'Форма токопроводящей жилы': 'Секторная' },
    { 'Бронированный': 'Да', 'Тип брони': 'Стальные ленты' },
    { 'Экранированный': 'Да', 'Расположение экрана': 'Под наружной оболочкой', 'Дренажный проводник': undefined },
    { 'Заполнение сердечника': 'Предусмотрено', 'Материал заполнения': 'ПВХ', 'Расположение заполнения': 'Между изолированными жилами' },
    { 'Огнестойкий барьер': 'Да', 'Материал огнестойкого барьера': 'Слюдосодержащие ленты',
      'Расположение огнестойкого барьера': 'Под индивидуальной изоляцией каждой жилы' },
  ].map(read);
  expect(variants.flatMap(result => result.issues)).toEqual([]);
  expect(new Set(variants.map(result => result.visualKey)).size).toBe(variants.length);
  const otherSku = readCableCatalogProfile({ ...ordinary, sku: 'B' });
  expect(otherSku.visualKey).toBe(variants[0].visualKey);
  expect(otherSku.technicalProfileId).toBe(variants[0].technicalProfileId);
});

test('confirmed outer jacket with unknown material remains a neutral layer; unknown jacket presence is marked', () => {
  const confirmed = read({ 'Материал оболочки': undefined });
  expect(confirmed.issues).toEqual([]);
  const contract = buildCableTechnicalProfile(confirmed.profile);
  expect(contract.layers.find(layer => layer.role === 'outer-jacket').material).toBeNull();
  expect(technicalProfilePrompt(contract)).toContain('illustrative polymer surface');
  expect(read({ 'Наружная оболочка': undefined, 'Материал оболочки': undefined }).profile.schematicAssumptions['Наружная оболочка'].status)
    .toBe('UNCONFIRMED');
});

test('an explicitly present polymer layer needs a location but no chemical name', () => {
  const neutral = read({
    'Материал изоляции': undefined,
    'Внутренняя оболочка': 'Да',
    'Материал внутренней оболочки': undefined,
    'Заполнение сердечника': 'Предусмотрено',
    'Материал заполнения': undefined,
    'Расположение заполнения': 'Между изолированными жилами',
  });
  expect(neutral.issues).toEqual([]);
  const contract = buildCableTechnicalProfile(neutral.profile);
  expect(contract.layers.map(layer => layer.role)).toEqual([
    'outer-jacket', 'inner-sheath', 'interstitial-filling', 'individual-insulation',
  ]);
});

test('schematic reuse ignores invisible polymer chemistry and protects visible anatomy', () => {
  const base = read({}).profile;
  const variant = {
    ...base,
    family: 'other-marking',
    technicalConstruction: { ...base.technicalConstruction, insulationMaterial: 'иной полимер', outerMaterial: null },
  };
  const signature = cableSchematicSignature(base);
  expect(signature).toBeTruthy();
  expect(cableSchematicSignature(variant)).toBe(signature);
  expect(cableSchematicSignature(read({
    'Заполнение сердечника': 'Предусмотрено',
    'Расположение заполнения': 'Между изолированными жилами',
  }).profile)).not.toBe(signature);
  expect(cableSchematicSignature(read({ 'Форма токопроводящей жилы': 'Секторная' }).profile)).not.toBe(signature);
});

test('uses the confirmed card count when its normalized copy is missing and rejects inconsistent counts', () => {
  const product = { ...ordinary, cores: undefined, specs: { ...ordinary.specs, 'Количество жил': '3' } };
  expect(readCableCatalogProfile(product).profile.cores).toBe(3);
  expect(readCableCatalogProfile({ ...product, cores: 2 }).issues)
    .toContain('catalog-conflict: Количество жил');
});

test('rejects a visible contradiction even when the structured specs form a complete profile', () => {
  const conflicting = { ...ordinary, visualCharacteristics: { shield: true } };
  expect(readCableCatalogProfile(conflicting)).toMatchObject({
    profile: null, issues: ['catalog-conflict: shield'],
  });
});

test.each([3, 4])('keeps %i confirmed pairs distinct from an ungrouped multicore cable', count => {
  const grouped = readCableCatalogProfile({
    ...ordinary, cores: count, groupCores: 2, crossSection: 0.75,
    conductorConfiguration: count + '×2×0,75',
  });
  expect(grouped.issues).toEqual([]);
  const contract = buildCableTechnicalProfile(grouped.profile);
  expect(contract.groups).toEqual({ count, coresPerGroup: 2 });
  expect(contract.coreMetalEndCount).toBe(count * 2);
  expect(technicalProfilePrompt(contract)).toContain('separate bundles of 2 insulated cores each');
  const ungrouped = readCableCatalogProfile({ ...ordinary, cores: count * 2 });
  expect(cableSchematicSignature(grouped.profile)).not.toBe(cableSchematicSignature(ungrouped.profile));
});

test('uses the area ratio for an explicitly declared reduced neutral and uses a neutral colour for unknown roles', () => {
  const product = { ...ordinary, crossSection: 2, groundCores: 1, groundSection: 1 };
  expect(readCableCatalogProfile(product).profile.coreColors.at(-1)).toBe('grey');
  const resolved = readCableCatalogProfile({ ...product, hasN: true });
  expect(resolved.issues).toEqual([]);
  const technical = buildCableTechnicalProfile(resolved.profile);
  expect(technical.cores).toHaveLength(4);
  expect(technical.cores.at(-1)).toMatchObject({ color: 'blue', relativeDiameter: Math.sqrt(0.5) });
});


test('prepares grouped and reduced-core requests through the protected style path', () =>
  withCableStyleSandbox(async ({ root }) => {
    const grouped = readCableCatalogProfile({ ...ordinary, groupCores: 2, crossSection: 0.75,
      conductorConfiguration: '3×2×0,75' });
    const pairs = await prepareCableStyleRequest(root, grouped.profile);
    expect(pairs.prompt).toContain('exactly 3 separate bundles of 2 insulated cores each');
    expect(pairs.geometryRequirements.expectedMetalEndCount).toBe(6);

    const mixed = readCableCatalogProfile({ ...ordinary, crossSection: 2,
      groundCores: 1, groundSection: 1, hasN: true });
    const request = await prepareCableStyleRequest(root, mixed.profile);
    expect(request.geometryRequirements.mode).toBe('MIXED');
    expect(request.technicalProfile.cores.at(-1).relativeDiameter).toBe(Math.sqrt(0.5));
    expect(request.geometryRequirements.expectedMetalEndCount).toBe(4);
  }));

test('universal schematic preserves the exact known count and omits unsupported layers', () =>
  withCableStyleSandbox(async ({ root }) => {
    const product = { sku: 'UNKNOWN', markFamily: 'UNKNOWN', cores: 3, conductorConstruction: 'solid' };
    const resolved = readCableCatalogProfile(product);
    expect(resolved.issues).toEqual([]);
    expect(resolved.profile.cores).toBe(3);
    expect(resolved.source.fields).toEqual({ cores: 3 });
    expect(cableSchematicSignature(resolved.profile)).toBeNull();
    const request = await prepareCableStyleRequest(root, resolved.profile);
    expect(request.technicalProfile.layers.map(layer => layer.role)).toEqual(['outer-jacket', 'individual-insulation']);
    expect(request.technicalProfile.unconfirmedRenderingAssumptions['Экранированный'].status).toBe('UNCONFIRMED');
    expect(request.prompt).toContain('SCHEMATIC ILLUSTRATION');
    expect(readCableCatalogProfile({ ...product, cores: null }).profile).toMatchObject({ cores: 1,
      schematicAssumptions: { 'Количество жил': { value: 1 } } });
  }));

test('parses compound and parenthesized group counts without treating an auxiliary core as PE', () => {
  const mixed = readCableCatalogProfile({ ...ordinary, cores: null, conductorConfiguration: '3×120+1×70' });
  expect(mixed.profile.cores).toBe(4);
  expect(buildCableTechnicalProfile(mixed.profile).cores.at(-1).relativeDiameter).toBeCloseTo(Math.sqrt(70 / 120));
  expect(mixed.profile.coreColors.at(-1)).toBe('grey');
  const paired = readCableCatalogProfile({ ...ordinary, cores: 5, groupCores: 2,
    crossSection: 0.75, conductorConfiguration: '5х(2х0,75)' });
  expect(buildCableTechnicalProfile(paired.profile)).toMatchObject({
    coreMetalEndCount: 10, groups: { count: 5, coresPerGroup: 2 },
  });
});

test('uses a marked schematic FR barrier when its details are absent', () => {
  const fr = readCableCatalogProfile({ ...ordinary, attributes: ['нг(А)-FRHF'],
    specs: { ...ordinary.specs, 'Огнестойкий барьер': 'Да' } });
  const contract = buildCableTechnicalProfile(fr.profile);
  expect(contract.fireBarrierMaterial).toBe('mica-containing-tapes');
  expect(contract.layers.map(layer => layer.role)).toContain('fire-barrier');
  expect(contract.unconfirmedRenderingAssumptions['Материал огнестойкого барьера'].status).toBe('UNCONFIRMED');
});

test('prepares a schematic FR request when barrier details are missing', () =>
  withCableStyleSandbox(async ({ root }) => {
    for (const barrier of [undefined, 'Да']) {
      const fr = readCableCatalogProfile({ ...ordinary, attributes: ['нг(А)-FRLS'],
        specs: { ...ordinary.specs, 'Огнестойкий барьер': barrier } });
      await expect(prepareCableStyleRequest(root, fr.profile)).resolves.toMatchObject({
        technicalProfile: { fireBarrier: true, fireBarrierMaterial: 'mica-containing-tapes' } });
    }
  }));

test('uses decoded pair count and keeps overall and individual screens separate', () => {
  const profile = readCableCatalogProfile({
    sku: 'LAN', name: 'S/FTP кат. 6 4PR', sourceName: 'S/FTP кат. 6 4PR',
    markFamily: 'S/FTP', conductorConstruction:'solid', catalogCategorySlug: 'kabeli-peredachi-dannykh',
    designationDecoded: { tokens: [{ code: '4PR', text: 'Количество витых пар: 4' }] },
  }).profile;
  const technical = buildCableTechnicalProfile(profile);
  expect(technical.coreMetalEndCount).toBe(8);
  expect(technical.groups).toEqual({ count: 4, coresPerGroup: 2 });
  expect(technical.layers.filter(layer => layer.function === 'electromagnetic-screening')
    .map(layer => layer.scope)).toEqual(['overall', 'each-pair']);
});

test('uses the F/UTP marking as screen evidence for explicit paired configurations', () => {
  const product = {
    sku: 'LAN', name: 'F/UTP cat 5e 2х2х0.52', markFamily: 'F/UTP', conductorConstruction:'solid',
    catalogCategorySlug: 'kabeli-peredachi-dannykh', cores: 2, groupCores: 2,
    crossSection: 0.52, conductorConfiguration: '2х2х0.52',
  };
  const result = readCableCatalogProfile(product);
  expect(result.known.shield).toBe(true);
  expect(result.profile.shield).toBe(true);
  expect(result.profile.schematicAssumptions?.['Экранированный']).toBeUndefined();
  expect(readCableCatalogProfile({ ...product, specs: { 'Экранированный': 'Нет' } }).issues)
    .toContain('catalog-conflict: Экранированный');
});

test('only documented dual execution gets a stable conditional 60/40 rendering choice', () => {
  const field = 'Конструкция токопроводящей жилы';
  const both = patch({ [field]: 'Однопроволочная или многопроволочная' });
  const variant = n => ({ ...both, sku: 'DUAL-' + n, name: 'ВВГ исполнения ' + n + ' 3×1.5', crossSection: 1.5 });
  const choices = Array.from({ length: 250 }, (_, n) =>
    readCableCatalogProfile(variant(n)));
  expect(choices.every(result => result.source.conductorExecution === 'conditional' &&
    result.known.conductorConstruction === null && result.issues.length === 0)).toBe(true);
  expect(choices.filter(result => result.profile.conductorConstruction === 'solid').length / choices.length)
    .toBeCloseTo(0.6, 1);
  const sku = 'DUAL-10';
  expect(readCableCatalogProfile({ ...variant(10), sku:'ANOTHER-SKU', id:123 }).source.illustrationConductorConstruction)
    .toBe(choices[10].profile.conductorConstruction);
  expect(readCableCatalogProfile({ ...both, sku, conductorStrandCount:7 }).source.conductorExecution)
    .toBe('confirmed');
  const unknown = readCableCatalogProfile({ sku, markFamily:'UNKNOWN', cores:3, crossSection:1.5 });
  expect(unknown.profile.conductorConstruction).toBe('solid');
  expect(unknown.visualKey).toBeTruthy();
  expect(unknown.profile.schematicAssumptions).not.toHaveProperty(field);
  expect(unknown.source.conductorExecution).toBe('unknown');
  expect(buildCableTechnicalProfile(unknown.profile).conductorConstruction).toBe('solid');
  const inferred = readCableCatalogProfile({ sku:'ASSUMED', markFamily:'ВВГ', name:'ВВГ 3х1,5',
    cores:3, crossSection:1.5 });
  expect(inferred.source.conductorExecution).toBe('unknown');
  const conflict = readCableCatalogProfile({ ...both, sku, conductorConstruction:'solid', conductorStrandCount:7 });
  expect(conflict.profile?.conductorConstruction).toBe('stranded');
  expect(conflict.source.conductorExecution).toBe('conflict');
});

test('uses the existing power palette when optional construction fields need a schematic fallback', () => {
  const product = patch({ 'Форма кабеля': undefined });
  const result = readCableCatalogProfile(product);
  expect(result.profile.coreColors).toEqual(['brown', 'blue', 'yellow-green']);
  expect(result.profile.outerJacket).toBe('black');
  expect(result.source.colorSources.insulation.basis).toBe('family-catalogue-palette');
  const contract = buildCableTechnicalProfile(result.profile);
  expect(technicalProfilePrompt(contract)).toContain('warm reddish copper, never silver or aluminium');
  expect(technicalProfilePrompt(contract)).toContain('Reference colours never override');
});

test('keeps explicit grey colours, confirmed palettes and conflicting SKU colours distinct', () => {
  const explicit = readCableCatalogProfile({ ...ordinary, coreColors: ['grey', 'grey', 'grey'] });
  expect(explicit.profile.coreColors).toEqual(['grey', 'grey', 'grey']);
  expect(explicit.source.colorSources.insulation.basis).toBe('explicit-sku');
  const other = readCableCatalogProfile({ ...ordinary, coreColors: ['brown', 'black', 'blue'] });
  expect(other.visualKey).not.toBe(explicit.visualKey);
  const documented = readCableCatalogProfile({ ...ordinary, designationDecoded: {
    constructionEvidence: { status: 'confirmed', coreColors: ['red', 'white', 'blue'] },
  } });
  expect(documented.profile.coreColors).toEqual(['red', 'white', 'blue']);
  expect(documented.source.colorSources.insulation.basis).toBe('confirmed-construction');
  const skuOverride = readCableCatalogProfile({ ...ordinary, coreColors: ['grey', 'grey', 'grey'],
    designationDecoded: { constructionEvidence: { status: 'confirmed', coreColors: ['red', 'white', 'blue'] } } });
  expect(skuOverride.issues).toEqual([]);
  expect(skuOverride.profile.coreColors).toEqual(['grey', 'grey', 'grey']);
});

test('uses an illustrative signal palette without power PE colours or grey fallback', () => {
  const product = { sku: 'SIGNAL', markFamily: 'UNKNOWN', cores: 4, specs: {
    ...catalogCableSpecs, 'Количество жил': '4',
  } };
  const result = readCableCatalogProfile(product);
  expect(result.profile.coreColors).toEqual(['white', 'blue', 'orange', 'green']);
  expect(result.source.colorSources.insulation.basis).toBe('illustrative');
  expect(result.profile.coreColors).not.toContain('yellow-green');
});
