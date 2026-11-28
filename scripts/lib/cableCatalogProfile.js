import { withCableVisualization } from './cableVisualizationType.js';
import reviewedConstructions from '../../data/cableGenerationReviewedConstructions.json' with { type: 'json' };
import { classifyPracticalCableVisualProduct } from './familyVisualRules.js';
import { buildCableTechnicalProfile, resolveTranscabWireProfile } from './cableTechnicalProfile.js';
import { getVvgProductIllustrationProfile } from './cableVvgIllustration.js';
import rules from '../../data/cableVisualClassificationRules.json' with { type: 'json' };
import familyVisualRules from '../../data/familyVisualRules.json' with { type: 'json' };
import knowledge from '../../shared/designationKnowledgeBase.json' with { type: 'json' };
import colorRules from '../../data/cableImageColors.json' with { type: 'json' };
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { getEnrichmentDecision } from '../../lib/catalogEnrichment.js';
import { prepareProductConstructionDetail } from '../../lib/catalogConstructionDetail.js';
import { makeVisualIdentity, normalizeCoreColor } from './cableVisualClassification.js';

export const CATALOG_CABLE_VERSION = 'catalog-construction-1';
const lookup = (options, value) => {
  const key = typeof value === 'string' ? value.trim() : value;
  return Object.hasOwn(options, key) ? options[key] : null;
};
const bool = value => lookup({ 'Да': true, 'Нет': false }, value);
const text = value => typeof value === 'string' && value.trim() &&
  !/https?:\/\/|www\.|уточняется|неизвестно|не указано|не подтверждено/iu.test(value) ? value.trim() : null;
const density = { 'Однопроволочная': 'solid', 'Многопроволочная': 'stranded' };
const shape = { 'Круглая': 'circular', 'Секторная': 'sector' };
const geometry = { 'Круглый': 'round', 'Круглая': 'round', 'Плоский': 'flat', 'Плоская': 'flat' };
const metals = { 'Медь': 'copper', 'Лужёная медь': 'copper', 'Луженая медь': 'copper', 'Алюминий': 'aluminium', 'Сталь': 'steel' };
const fireExecution = value => /(?:FR(?=LS|HF|[\s-]|$)|^FE)/iu.test(value);
const screenTypes = { 'Медная лента': 'copper-tape', 'Медные ленты': 'copper-tape',
  'Медная фольга': 'copper-foil', 'Алюминиевая фольга': 'aluminium-foil',
  'Алюмофлекс': 'alumoflex', 'Медная оплётка': 'copper-wire-braid' };
const armorTypes = { 'Стальные ленты': 'steel-tapes', 'Стальные оцинкованные ленты': 'steel-tapes',
  'Стальная гофрированная лента': 'corrugated-steel-tape',
  'Оплётка из стальных оцинкованных проволок': 'steel-wires',
  'Условная броня': 'schematic-armor', 'Стальные проволоки': 'steel-wires', 'Стальные оцинкованные проволоки': 'steel-wires' };
const missing = field => 'catalog-missing-or-ambiguous: ' + field;
const conflict = field => 'catalog-conflict: ' + field;

const schematicPolymerFields = new Set([
  'Материал изоляции', 'Материал оболочки', 'Материал внутренней оболочки', 'Материал заполнения',
]);

// Catalog cores counts groups for N×M×S records; image cores always counts metal ends.
function catalogCoreLayout(product) {
  let primary = Number(product.cores);
  const groupSize = Number(product.groupCores || 1);
  let auxiliary = Number(product.groundCores ?? product.neutralCores ?? 0);
  let auxiliarySection = Number(product.groundSection ?? product.neutralSection);
  let section = Number(product.crossSection);
  const configuration = product.conductorConfiguration?.replace(/[xх×]/giu, '×').replace(/,/gu, '.').replace(/\s/gu, '');
  const decoded = product.designationDecoded;
  const tokens = decoded?.tokens ?? [];
  const constructionText = [product.name, product.sourceName, product.description,
    decoded?.description, ...tokens.map(token => token.text)]
    .filter(value => typeof value === 'string').join('\n');
  const unpaired = /\b(?:unpaired|non[- ]twisted)\b|без\s+(?:попарн\p{L}*\s+скрутк\p{L}*|скрутк\p{L}*\s+(?:жил\s+)?в\s+пар\p{L}*)|непарн\p{L}*\s+скрутк\p{L}*|не\s+скручен\p{L}*\s+(?:попарно|в\s+пары)/iu.test(constructionText);
  if (!primary && !configuration && !auxiliary && groupSize === 1) {
    const singleWire = product.catalogCategorySlug === 'provoda' && decoded?.status === 'reviewed' &&
      (decoded.family === 'ПАВ' || /^Одножильный /iu.test(decoded.description ?? '') ||
        tokens.some(token => /^(?:Одна жила;|1 жила;)/iu.test(token.text)));
    if (singleWire) return { count: 1, singleWire: true };
    const description = [decoded?.description, ...tokens.map(token => token.text)].join(' ');
    if (product.catalogCategorySlug === 'kabeli-peredachi-dannykh' &&
        /коаксиальн/iu.test(description) && !/двухкоаксиальн|триаксиальн|жил[аы][^.;]{0,35}(?:сталь|медно-никел)|стальн[^.;]{0,35}жил/iu.test(description))
      return { count: 1, coaxial: true };
  }
  if (product.catalogCategorySlug === 'kabeli-peredachi-dannykh' && !primary && !auxiliary) {
    const counts = new Set(tokens.map(({ text: phrase }) => {
      const match = /^(?:Количество витых пар:\s*(\d+)|(?:(Четыре)|(Две)|([1-9]\d*)\s+)(?:витые )?пар[ыа]?)(?=\s|[.,;:]|$)/iu.exec(phrase);
      return match ? Number(match[1] ?? (match[2] ? 4 : match[3] ? 2 : match[4])) : null;
    }).filter(Boolean));
    const mark = [product.sourceName, product.name].filter(Boolean).join(' ');
    for (const match of mark.matchAll(/(?<![\p{L}\d])(?:пар[ыа]?\s*(\d+)|(\d+)\s*PR)(?![\p{L}\d])/giu))
      counts.add(Number(match[1] ?? match[2]));
    if (/(?:CAT\.?|кат\.?|[UFS]\/[UF]TP)/iu.test(mark))
      for (const match of mark.matchAll(/(?<![\p{L}\d])(\d+)\s*P(?![\p{L}\d])/giu))
        counts.add(Number(match[1]));
    if (counts.size > 1) return { issue: conflict('число витых пар') };
    const [pairs] = counts;
    if (pairs >= 1 && pairs <= 50)
      return { count: pairs * 2, ...(!unpaired && { groupSize: 2, grouped: true, networkPairs: true }) };
  }
  const paired = /^(\d+)×(?:\((\d+)×(\d+(?:\.\d+)?)\)|(\d+)×(\d+(?:\.\d+)?))$/u.exec(configuration ?? '');
  const awgGroup = product.catalogCategorySlug === 'kabeli-peredachi-dannykh' &&
    /^(\d+)×(\d+)×(?:AWG\d+|\d+AWG)$/iu.exec(configuration ?? '');
  const evidence = product.designationDecoded?.constructionEvidence;
  if (groupSize > 1 || paired || awgGroup) {
    const declaredSize = paired ? Number(paired[2] ?? paired[4]) : awgGroup ? +awgGroup[2] : groupSize;
    const declaredCount = paired ? Number(paired[1]) : awgGroup ? +awgGroup[1] : primary;
    const declaredSection = paired ? Number(paired[3] ?? paired[5]) : section;
    const reviewed = evidence?.status === 'confirmed' && evidence.configuration?.cores === primary &&
      evidence.configuration?.group === groupSize;
    if ((paired || awgGroup) && ((primary && primary !== declaredCount) || (product.groupCores && groupSize !== declaredSize) ||
        (section && section !== declaredSection)))
      return { issue: conflict('количество или сечение жил в группе') };
    if ((paired || awgGroup || (reviewed && !configuration)) && declaredCount > 0 && [2, 3, 4].includes(declaredSize) &&
        !auxiliary && !auxiliarySection && !product.hasGroundCore)
      return { count: declaredCount * declaredSize, ...(!(unpaired && declaredSize === 2) &&
        { groupSize: declaredSize, grouped: true }) };
    return { issue: 'catalog-unsupported: неподтверждённый состав групп жил' };
  }
  const pairTwist = /попарн\p{L}*\s+скрутк\p{L}*|скручен\p{L}*\s+(?:попарно|в\s+пары)|вит\p{L}*\s+пар\p{L}*|\btwisted pairs?\b/iu.test(constructionText);
  const namedPairs = [product.sourceName, product.name].map(value =>
    /(?<![\p{L}\d.,])([1-9]\d*)\s*[xх×]\s*2\s*[xх×]\s*(\d+(?:[.,]\d+)?)(?![\d.,])/iu.exec(value ?? '')).find(Boolean);
  if (!unpaired && !configuration && !auxiliary && !auxiliarySection && !product.hasGroundCore) {
    const count = namedPairs && +namedPairs[1];
    const area = namedPairs && Number(namedPairs[2].replace(',', '.'));
    if (count && (!primary || primary === count || primary === count * 2) && (!section || section === area))
      return { count: count * 2, groupSize: 2, grouped: true };
    if (!namedPairs && pairTwist && Number.isInteger(primary) && primary > 0 && primary % 2 === 0)
      return { count: primary, groupSize: 2, grouped: true };
  }
  const compound = /^(\d+)×(\d+(?:\.\d+)?)(?:\(([СсCc])\))?\+(\d+)×(\d+(?:\.\d+)?)$/u.exec(configuration ?? '');
  if (compound) {
    const [, n, area, , extra, extraArea] = compound;
    if ((primary && primary !== +n) || (section && section !== +area) ||
        (auxiliary && auxiliary !== +extra) || (auxiliarySection && auxiliarySection !== +extraArea))
      return { issue: conflict('число или сечение составных жил') };
    [primary, section, auxiliary, auxiliarySection] = [+n, +area, +extra, +extraArea];
  }
  if (auxiliary || auxiliarySection || product.hasGroundCore) {
    if (!Number.isInteger(primary) || primary < 1 || !Number.isInteger(auxiliary) || auxiliary < 1 ||
        !Number.isFinite(section) || !Number.isFinite(auxiliarySection) || Math.min(section, auxiliarySection) <= 0 || (configuration && !compound))
      return { issue: 'catalog-unsupported: неизвестно количество или сечение дополнительных жил' };
    const role = product.hasPE === true && product.hasN !== true ? 'PE' :
      product.hasN === true && product.hasPE !== true ? 'N' : null;
    const maximum = Math.max(section, auxiliarySection);
    return { count: primary + auxiliary, mixed: true, parsedCompound: Boolean(compound), sectionGroups: [
      { count: primary, section: section / maximum, ...(compound?.[3] && { conductorShape: 'sector' }) },
      { count: auxiliary, section: auxiliarySection / maximum, ...(role && auxiliary === 1 && { role }) },
    ] };
  }
  const screenNotation = /^\d+×\d+(?:\.\d+)?(?:[ом][ксж])?\/(\d+(?:\.\d+)?)$/iu.exec(configuration ?? '');
  const screenSection = Number(product.screenCrossSection);
  if (screenNotation && +screenNotation[1] === screenSection && screenSection > 0 &&
      tokens.some(token => /^Сечение (?:металлического |медного )?экрана /u.test(token.text)))
    return {};
  return configuration ? { issue: 'catalog-unsupported: неоднозначная составная маркировка жил' } : {};

}

// Rendering templates extend the existing rule library. The saved evidence
// scope ties the template to a reviewed marking and size, not to a bare label.
function selectReviewedVisualTemplate(product) {
  const resolved = product.designationDecoded?.constructionEvidence;
  const rule = familyVisualRules.reviewedVisualTemplates?.[resolved?.ruleId];
  const document = knowledge.documents.find(item => item.id === (rule?.documentId ?? 'hka'));
  if (!rule || resolved.status !== 'confirmed' || rule.family !== product.markFamily ||
      !document?.sha256 || resolved.evidence?.documentId !== document.id ||
      resolved.evidence?.sha256 !== document.sha256)
    return null;
  const { cores, group, section } = resolved.configuration ?? {};
  if (!Number.isFinite(section) || section <= 0 || Number(product.crossSection) !== section ||
      Number(product.cores) !== cores || Number(product.groupCores ?? 1) !== group)
    return null;
  const fields = Object.fromEntries(Object.entries(rule.fields).map(([label, value]) =>
    [label, typeof value === 'string' ? value : value[cores + ':' + group] ?? value[cores]]));
  const fire = (product.attributes ?? []).some(value => /FR/iu.test(value));
  if (fire && rule.fireBarrier === 'mica-under-insulation') {
    fields['Огнестойкий барьер'] = 'Да';
    fields['Материал огнестойкого барьера'] = 'Слюдосодержащие ленты';
    fields['Расположение огнестойкого барьера'] = 'Под индивидуальной изоляцией каждой жилы';
  }
  return { fields, source: rule.source, ruleId: resolved.ruleId, integratedFilling: rule.integratedFilling };
}

function readCableCard(product, legacyDisplay, layout = catalogCoreLayout(product)) {
  const decoded = product.designationDecoded;
  let enrichment;
  const detail = decoded ? prepareProductConstructionDetail(product, decoded, decision => { enrichment = decision; }) : product;
  if (legacyDisplay && decoded && !product.specs) enrichment = getEnrichmentDecision(product, decoded);
  const networkMark = product.catalogCategorySlug === 'kabeli-peredachi-dannykh' &&
    /(?:^|[^A-Z])([UFS]|SF)\/([UF])TP(?:[^A-Z]|$)/iu.exec(product.sourceName ?? product.name ?? '');
  const catalogEvidence = collectCableCardEvidence(detail, legacyDisplay);
  if (!legacyDisplay && (layout.count ?? Number(product.cores)) === 1 && !detail.specs?.['Наружная оболочка'] &&
      !catalogEvidence.has('Наружная оболочка')) {
    const source = /^HELUKABEL\s+LiYv\s+1[хx×]/iu.test(product.name ?? '')
      ? 'HELUKABEL LiYv, паспорт M26405'
      : product.markFamily === 'ПНСВ' ? 'Справочник, ПНСВ, стр. 568' : null;
    if (source) catalogEvidence.set('Наружная оболочка', [{ value: 'Нет', source }]);
  }
  if (!legacyDisplay && (layout.count ?? Number(product.cores)) === 1) {
    const pugpHf = /^пугп$/iu.test(product.markFamily ?? '') &&
      /^ПуГПнг\(А\)-HF(?=\s|$)/iu.test(product.name ?? '');
    const insulationOnlySource = pugpHf
      ? 'https://podolskkabel.ru/catalog/provoda-ustanovochnye/pugpng-a-hf/pugpng-a-hf-1-1-5/'
      : ({
        ПВАМ: 'https://www.samaracable.ru/upload/catalog.pdf',
        ПАВ: 'https://alur.ru/pugpng-a-hf',
        АПВ: 'https://alur.ru/pugpng-a-hf',
      })[product.markFamily];
    if (insulationOnlySource) {
      const facts = [['Наружная оболочка', 'Нет']];
      if (pugpHf || product.markFamily === 'ПВАМ')
        facts.push(['Конструкция токопроводящей жилы', 'Многопроволочная']);
      for (const [label, value] of facts) {
        if (!detail.specs?.[label] && !catalogEvidence.has(label) &&
            (label !== 'Наружная оболочка' || !text(detail.specs?.['Материал оболочки'])))
          catalogEvidence.set(label, [{ value, source: insulationOnlySource }]);
      }
    }
  }
  if (layout.groupSize === 2 && networkMark) {
    const [, overall, pairs] = networkMark.map(part => part.toUpperCase());
    const addMarkEvidence = (label, value) => catalogEvidence.set(label, [
      ...(catalogEvidence.get(label) ?? []), { value, source: 'catalog-designation', statement: networkMark[0].trim() },
    ]);
    addMarkEvidence('Экранированный', overall !== 'U' || pairs === 'F' ? 'Да' : 'Нет');
    if (overall !== 'U' || pairs === 'F')
      addMarkEvidence('Расположение экрана', pairs === 'F'
        ? overall === 'U' ? 'Вокруг каждой пары' : 'Общий и вокруг каждой пары'
        : 'Под наружной оболочкой');
  }
  return { specs: detail.specs, template: selectReviewedVisualTemplate(product),
    evidence: catalogEvidence, networkMark,
    conflictingLabels: enrichment?.status === 'conflict' ? enrichment.labels : [], fields: new Map(), colors: new Map() };
}

function readCatalogColors(product, singleInsulation, hasJacket, cores, specs) {
  const phrases = (product.designationDecoded?.tokens ?? []).map(token => token.text);
  const rawColors = phrases.flatMap(phrase =>
    /^Цвет в исходной записи: (.+)$/u.exec(phrase)?.slice(1) ?? []);
  const namedColors = [...new Set([
    ...rawColors,
    ...(product.name ?? '').split(/\s+/u).slice(1),
    ...phrases.flatMap(phrase => /^(.+?) цвет изоляции$/iu.exec(phrase)?.slice(1) ?? []),
  ].map(normalizeCoreColor).filter(Boolean))];
  const stripe = phrases.find(phrase => phrase === 'В исходном названии указан белый цвет с красной полосой') ||
    /(?:^|\s)с\s+красной\s+полосой(?:\s|$)/iu.test(product.sourceName ?? '');
  if (singleInsulation) {
    for (const value of [specs['Цвет изоляции'], specs['Цвет жилы']])
      if (normalizeCoreColor(value)) rawColors.push(value);
    if (phrases.some(phrase => /^Буквенное обозначение белого цвета изоляции|^Белый цвет изоляции по исходной записи$/u.test(phrase)))
      rawColors.push('white');
    if (phrases.some(phrase => /^Буквенное обозначение синего \/ голубого цвета изоляции/u.test(phrase)))
      rawColors.push('blue');
  }
  const explicitJacket = [
    product.outerJacketColor, product.jacketColor, product.visualCharacteristics?.outerJacket,
    specs['Цвет оболочки'], specs['Цвет наружной оболочки'],
  ].filter(value => value != null);
  if (hasJacket) {
    for (const phrase of phrases) {
      const match = /^(Красный|Серый|Синий) цвет (?:наружной )?оболочки$/iu.exec(phrase);
      if (match) explicitJacket.push(match[1]);
    }
  }
  // A colour stated in the SKU name describes its visible exterior unless
  // the catalogue explicitly supplies a separate jacket colour. Do not leave
  // the illustrative black jacket over an explicitly coloured wire/cable.
  if (hasJacket && !explicitJacket.length) {
    if (namedColors.length === 1) explicitJacket.push(namedColors[0]);
  }
  const declaredPair = rawColors.map(value => normalizeCoreColor(value) ? null
    : value.split('/').map(normalizeCoreColor)).find(colors =>
    colors?.length === 2 && colors.every(Boolean) && colors[0] !== colors[1]);
  const insulation = singleInsulation
    ? [...new Set([...rawColors, ...(product.attributes ?? [])].map(normalizeCoreColor).filter(Boolean))] : [];
  if (singleInsulation && !insulation.length && namedColors.length === 1) insulation.push(namedColors[0]);
  if (singleInsulation && declaredPair && !insulation.length) insulation.push(declaredPair[0]);
  const jacketColors = [...new Set(explicitJacket.map(normalizeCoreColor).filter(Boolean))];
  const jacket = hasJacket ? jacketColors[0] ?? null : null;
  const markingColors = !singleInsulation
    ? [...new Set(rawColors.flatMap(value => normalizeCoreColor(value) ?? value.split('/').map(normalizeCoreColor))
        .filter(Boolean))] : [];
  const declared = product.coreColors ?? product.insulationColors ?? product.visualCharacteristics?.coreColors ??
    specs['Цвета изоляции жил'] ?? specs['Цвет изоляции жил'];
  const constructionEvidence = product.designationDecoded?.constructionEvidence;
  const documented = constructionEvidence?.status === 'confirmed'
    ? constructionEvidence.coreColors ?? constructionEvidence.configuration?.coreColors : null;
  const normalizePalette = value => {
    const values = Array.isArray(value) ? value : typeof value === 'string' ? value.split(/[,;]/u) : [];
    return values.map(normalizeCoreColor);
  };
  const explicitPalette = declared != null ? normalizePalette(declared)
    : insulation.length === 1 ? insulation : null;
  const documentedPalette = documented != null ? normalizePalette(documented) : null;
  // Reuse the family palette already used by classification. Polymer gaps must
  // never send an otherwise identical cable to a different colour convention.
  const family = classifyPracticalCableVisualProduct(product, visualContext);
  const familyPalette = family.visualProfile?.coreColors;
  const power = family.visualProfile?.productType === 'power-cable' ||
    product.catalogCategorySlug === 'silovoy-kabel';
  const typical = Array.isArray(familyPalette) && familyPalette.length === cores && familyPalette.every(normalizeCoreColor)
    ? familyPalette : power ? colorRules.profiles[product.hasPE === false ? 'powerNoPE' : 'power']?.[cores] : null;
  const illustrative = power
    ? Array.from({ length: cores }, (_, i) => ['brown', 'black', 'grey', 'blue', 'orange'][i % 5])
    : singleInsulation ? [familyVisualRules.singleWireDefaultColor ?? 'white']
    : Array.from({ length: cores }, (_, i) => ['white', 'blue', 'orange', 'green', 'red', 'brown'][i % 6]);
  const palette = explicitPalette ?? documentedPalette ?? typical ?? illustrative;
  const paletteBasis = explicitPalette ? 'explicit-sku' : documentedPalette
    ? 'confirmed-construction' : typical ? 'family-catalogue-palette' : 'illustrative';
  return { insulation, jacket, palette, paletteBasis,
    jacketConflict: jacketColors.length > 1,
    stripe: singleInsulation && stripe ? 'red' : null,
    secondColor: singleInsulation ? declaredPair?.[1] : null, markingColors };
}

function readExplicitCableCatalogProfile(product, layout, schematic = null, illustratedConductor = null,
  legacyDisplay = false, card = readCableCard(product, legacyDisplay, layout)) {
  const decoded = product.designationDecoded;
  const specs = { ...card.specs };
  const { template, conflictingLabels } = card;
  const catalogEvidence = card.evidence;
  const provenance = {};
  const recovered = {};
  const fields = {};
  const requirements = { critical: [], conditional: [], optional: [] };
  const issues = [];
  const assumptions = {};
  const readField = (label, decode) => {
    const fieldIssues = [];
    const visualConflict = !schematicPolymerFields.has(label) && (legacyDisplay || label !== 'Дренажный проводник');
    const cardValue = specs[label];
    const stated = decode(cardValue);
    const explicit = product.specs?.[label];
    const original = explicit === cardValue ? stated : decode(explicit);
    if (visualConflict && (conflictingLabels.includes(label) || (explicit != null && cardValue != null &&
        (original !== stated || (original == null && explicit !== cardValue))))) fieldIssues.push(conflict(label));
    const decodedEvidence = (catalogEvidence.get(label) ?? []).map(row => [row, decode(row.value)])
      .filter(([, value]) => value != null);
    const supporting = decodedEvidence.map(([row]) => row);
    const distinct = new Set(decodedEvidence.map(([, value]) => value));
    if (visualConflict && (distinct.size > 1 || (stated != null && !distinct.has(stated) && distinct.size > 0)))
      fieldIssues.push(conflict(label));
    const recoveredValue = (cardValue == null || !text(cardValue)) && distinct.size === 1 ? supporting[0].value : null;
    let raw = recoveredValue ?? cardValue;
    let value = recoveredValue != null ? decodedEvidence[0][1] : stated;
    const templateValue = template?.fields[label];
    const templateDecoded = templateValue == null ? null : decode(templateValue);
    const inferred = raw == null && templateDecoded != null;
    if (['Бронированный', 'Экранированный', 'Форма кабеля', 'Форма токопроводящей жилы',
         'Конструкция токопроводящей жилы', 'Внутренняя оболочка', 'Расположение экрана',
         'Заполнение сердечника', 'Разделительный слой', ...(legacyDisplay ? ['Дренажный проводник'] : [])].includes(label) &&
        templateValue != null && value != null && value !== templateDecoded)
      fieldIssues.push(conflict(label + ' и подтверждённое исполнение семейства'));
    const inferredSource = inferred ? [{ value: templateValue, source: template.ruleId, statement: template.source }] : null;
    if (inferred) {
      raw = templateValue;
      value = templateDecoded;
    }
    if (!visualConflict && (distinct.size > 1 || (distinct.size === 1 && stated != null && !distinct.has(stated)))) value = null;
    return { raw, value, fieldIssues, recovered: inferredSource ?? (recoveredValue != null ? supporting : null),
      provenance: [...(cardValue != null ? [{ value: cardValue, source: 'specs.' + label }] : []),
        ...supporting, ...(inferredSource ?? [])] };
  };
  const get = (label, decode = text, category = 'critical') => {
    requirements[category].push(label);
    if (label === conductorExecutionField && illustratedConductor) return illustratedConductor;
    if (!card.fields.has(label)) card.fields.set(label, readField(label, decode));
    const fact = card.fields.get(label);
    const { raw, value } = fact;
    if (raw != null) specs[label] = raw;
    if (fact.recovered) recovered[label] = fact.recovered;
    issues.push(...fact.fieldIssues);
    if (value == null) {
      const fallback = schematic?.[label];
      const decodedFallback = fallback == null ? null : decode(fallback);
      if (decodedFallback != null && !text(raw) && !issues.includes(conflict(label))) {
        assumptions[label] = { value: fallback, status: 'UNCONFIRMED', basis: 'schematic-default' };
        return decodedFallback;
      }
      if (category !== 'optional') issues.push(missing(label));
      return null;
    }
    if (raw != null) fields[label] = raw;
    provenance[label] = fact.provenance;
    return value;
  };
  requirements.critical.push('Количество жил');
  if (conflictingLabels.includes('Количество жил')) issues.push(conflict('Количество жил'));
  const statedCores = layout.count ?? product.cores;
  const cores = statedCores ?? schematic?.['Количество жил'];
  if (statedCores == null && cores != null)
    assumptions['Количество жил'] = { value: cores, status: 'UNCONFIRMED', basis: 'schematic-default' };
  if (!Number.isInteger(cores) || cores < 1 || cores > 100) issues.push(missing('Количество жил'));
  // Detail presentation may display the primary count beside a separate group/
  // auxiliary field. A number explicitly supplied as a total is still checked.
  const displayedCount = product.specs?.['Количество жил'] ??
    (layout.count == null ? specs['Количество жил'] : null);
  if (displayedCount != null && Number(displayedCount) !== cores)
    issues.push(conflict('Количество жил'));
  if (layout.issue) issues.push(layout.issue);
  // These published notes address material of the jacket, which already has
  // a neutral rendering when its presence and geometry are known.
  const jacketMaterialNotes = new Set([
    'Описание полиэтиленовой оболочки базового исполнения не подтверждает материал оболочки исполнения HF.',
    'Индекс HF изменяет требования к материалам. Базовое описание марки не подтверждает материал этого исполнения.',
  ]);
  if (product.parsingWarnings?.length || (!schematic && decoded?.unknown?.length) ||
      decoded?.warnings?.some(note => !jacketMaterialNotes.has(note) &&
        !(layout.parsedCompound && note.startsWith('Сложная конфигурация жил разобрана не полностью;'))))
    issues.push('catalog-conflict: неразрешённые параметры расшифровки');
  const conductorMaterial = get('Материал жилы', value => lookup(metals, value));
  const conductorFinish = /^луж[её]ная медь$/iu.test(fields['Материал жилы'] ?? '') ? 'tinned' : null;
  const conductorConstruction = get('Конструкция токопроводящей жилы', value => lookup(density, value));
  const shapeField = 'Форма токопроводящей жилы';
  const knownShape = get(shapeField, value => lookup(shape, value), legacyDisplay ? 'critical' : 'optional');
  if (!legacyDisplay && !knownShape && text(product.specs?.[shapeField])) issues.push(missing(shapeField));
  const conductorShape = knownShape ?? (legacyDisplay ? null : 'circular');
  const cableGeometry = get('Форма кабеля', value => lookup(geometry, value));
  const insulationMaterial = get('Материал изоляции', text, 'optional');
  const outer = get('Наружная оболочка', value => value == null && text(specs['Материал оболочки'])
    ? true : bool(value));
  // An explicitly confirmed jacket can be shown in neutral presentation.
  // Missing material does not say anything about the existence of that layer.
  const outerMaterial = outer === true ? get('Материал оболочки', text, 'optional') : null;
  const shield = get('Экранированный', bool);
  const armor = get('Бронированный', bool);
  const armorType = armor ? get('Тип брони', value => lookup(armorTypes, value), 'conditional') : null;
  if (shield) get('Тип экрана', value => lookup(screenTypes, value), 'optional');
  // Actual screen material stays in catalogSource.fields. All supported screens
  // use the same symbolic rendering, so this field does not split visual keys.
  const shieldType = null;
  const screenPlacement = shield ? get('Расположение экрана', value => ({'Под наружной оболочкой': 'under-outer-jacket', 'Вокруг каждой пары': 'each-pair',
    'Общий и вокруг каждой пары': 'overall-and-each-pair'})[value] ?? null, 'conditional') : null;
  const attrs = Array.isArray(product.attributes) ? product.attributes : [];
  const filled = get('Заполнение сердечника', value => lookup({ 'Предусмотрено': true, 'Не предусмотрено': false, 'Да': true, 'Нет': false }, value), legacyDisplay && attrs.includes('З') ? 'critical' : 'optional');
  const fillingMaterial = filled ? get('Материал заполнения', value => value === 'ПВХ' ? 'ПВХ-пластикат' : text(value), 'optional') : null;
  const fillingPlacement = filled ? get('Расположение заполнения', value => value === 'Между изолированными жилами' ? 'between-insulated-cores' : null, 'conditional') : null;
  const specialFire = specs['Огнестойкое исполнение'] === 'Да' || attrs.some(value => fireExecution(value));
  const directContact = bool(specs['Непосредственный контакт оболочки с изоляцией']);
  const inner = get('Внутренняя оболочка', bool,
    (shield || armor || specialFire) && directContact !== true ? 'conditional' : 'optional');
  const innerMaterial = inner ? get('Материал внутренней оболочки', text, 'optional') : null;
  const fire = get('Огнестойкий барьер', bool, specialFire && !schematic ? 'conditional' : 'optional');
  const barrierMaterial = fire ? get('Материал огнестойкого барьера', value => value === 'Слюдосодержащие ленты' ? 'mica-containing-tapes' : null, schematic ? 'optional' : 'conditional') : null;
  const barrierPlacement = fire ? get('Расположение огнестойкого барьера', value => value === 'Под индивидуальной изоляцией каждой жилы' ? 'around-each-conductor-under-individual-insulation' : null, schematic ? 'optional' : 'conditional') : null;
  const visibleFire = fire === true && Boolean(barrierMaterial && barrierPlacement);
  const omittedFire = Boolean(schematic && !visibleFire && ((specialFire && fire !== false) || fire));
  if (omittedFire)
    assumptions.fireBarrier = { value: 'not-exposed', status: 'UNCONFIRMED', basis: 'unknown-barrier-construction' };
  const drainWire = get('Дренажный проводник', bool, 'optional');
  const separator = get('Разделительный слой', bool, 'optional');
  const separatorDetails = separator ? get('Конструкция разделительного слоя', text, 'conditional') : null;
  if (directContact !== null) fields['Непосредственный контакт оболочки с изоляцией'] =
    specs['Непосредственный контакт оболочки с изоляцией'];
  if (directContact && (!outer || inner || filled || shield || armor || separator))
    issues.push(conflict('Непосредственный контакт оболочки с изоляцией'));
  if ((attrs.includes('Э') || Number(product.screenCrossSection) > 0) && shield === false ||
      (legacyDisplay && attrs.includes('З') && filled === false) ||
      (filled === true && cores === 1) || (inner !== true && Boolean(specs['Материал внутренней оболочки'])) ||
      (filled !== true && Boolean(specs['Материал заполнения'] || specs['Расположение заполнения'])) ||
      (fire === false && Boolean(specs['Материал огнестойкого барьера'] || specs['Расположение огнестойкого барьера'])) ||
      (separator !== true && Boolean(specs['Конструкция разделительного слоя'])) ||
      (shield === false && (specs['Тип экрана'] || (legacyDisplay && drainWire))) ||
      (armor === false && specs['Тип брони']) ||
      (outer === false && (specs['Материал оболочки'] || inner || filled || shield || armor)))
    issues.push(conflict('слои и флаги исполнения'));
  const declaredColors = product.coreColors ?? product.insulationColors ?? product.visualCharacteristics?.coreColors ??
    product.specs?.['Цвета изоляции жил'] ?? product.specs?.['Цвет изоляции жил'];
  const singleInsulation = cores === 1 &&
    (outer === false || product.catalogCategorySlug === 'provoda' || /^МГШВ(?:Э)?$/iu.test(product.markFamily));
  const colorKey = JSON.stringify([cores, singleInsulation, outer === true]);
  if (!legacyDisplay && !card.colors.has(colorKey))
    card.colors.set(colorKey, readCatalogColors(product, singleInsulation, outer === true, cores, specs));
  const { insulation: wireColors, jacket, stripe, secondColor, markingColors } =
    card.colors.get(colorKey) ?? { insulation: [], markingColors: [] };
  const selectedColors = card.colors.get(colorKey);
  const palette = legacyDisplay
    ? Array.isArray(declaredColors) ? declaredColors.map(normalizeCoreColor)
      : wireColors.length === 1 ? wireColors : null
    : selectedColors.palette;
  if (selectedColors?.jacketConflict) issues.push(conflict('Цвет наружной оболочки'));
  if (!legacyDisplay && Number.isInteger(cores) && cores > 0 &&
      (!palette || palette.length !== cores || palette.some(color => !color)))
    issues.push(conflict('Цвета изоляции жил'));
  if (wireColors.length > 1 || (declaredColors != null && wireColors.length && palette?.[0] !== wireColors[0]))
    issues.push(conflict('Цвета изоляции жил'));
  if (declaredColors != null && (!palette || palette.length !== cores || palette.some(color => !color)))
    issues.push(conflict('Цвета изоляции жил'));
  if (!schematic && !text(product.markFamily || product.mark) && !palette)
    issues.push(missing('Цвета изоляции жил для изделия без подтверждённого семейства'));
  const source = { version: CATALOG_CABLE_VERSION, sku: product.sku,
    family: product.markFamily, fields: { cores, ...fields },
    ...(schematic && { renderingAssumptions: assumptions }),
    ...(template && { renderingBasis: template.ruleId }),
    ...(!legacyDisplay && { colorSources: {
      insulation: { value: palette, basis: selectedColors.paletteBasis,
        status: selectedColors.paletteBasis === 'illustrative' ? 'UNCONFIRMED' :
          selectedColors.paletteBasis === 'family-catalogue-palette' ? 'TYPICAL' : 'CONFIRMED' },
      outerJacket: { value: outer ? jacket ?? 'black' : null, basis: jacket ? 'explicit-sku' : 'illustrative' },
      conductor: { value: conductorMaterial, basis: provenance['Материал жилы']?.length ? 'catalog-evidence' : 'schematic-default' },
    } }),
    provenance: { cores: [{value:cores, source: layout.count == null ? 'product.cores' : 'parsed grouping and auxiliary conductors'}], ...provenance }, recovered,
    ...(outer === true && specs['Наружная оболочка'] == null && { derivations: { hasOuterJacket: 'Материал оболочки' } }) };
  const known = { cores: Number.isInteger(cores) ? cores : null, conductorMaterial, conductorConstruction,
    ...(conductorFinish && { conductorFinish }),
    conductorShape: knownShape, geometry: cableGeometry, hasOuterJacket: outer, shield, armor, armorType,
    filling: filled, innerSheath: inner, fireBarrier: fire, drainWire, separator,
    ...(!legacyDisplay && ['explicit-sku', 'confirmed-construction'].includes(selectedColors?.paletteBasis) && palette?.length === cores && palette.every(Boolean) && { coreColors: palette }),
    ...(stripe && { coreInsulationStripe: stripe }),
    ...(secondColor && { coreInsulationSecondColor: secondColor }),
    ...(markingColors.length && { markingColors }),
    ...(jacket && { outerJacket: jacket }) };
  const identity = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
  function buildProfile(execution) {
    // ГОСТ 18410-73, table 1. Match complete marks, not generic АА/АС prefixes.
    const mark = String(product.mark || product.markFamily || '').toUpperCase().replace(/\s+/gu, '');
    const metalSheath = legacyDisplay ? null
      : /^Ц?А(?:АШВ|АШ|АГ|АБ(?:2Л|Н?Л)?(?:Ш[ВП]|Г)?)(?:-(?:1|6|10|35|Т))*$/u.test(mark) ? 'aluminium'
        : /^Ц?А?С(?:ШВ|Г|Б(?:2Л|Л)?(?:ШВ|Г)?)(?:-(?:1|6|10|35|Т))*$/u.test(mark) ? 'lead' : null;
    const family = product.markFamily === 'ВВГ' ? (fire ? 'vvg-catalog-frls' : 'vvg-catalog')
      : (product.markFamily || product.mark || 'unclassified').toLowerCase().normalize('NFC');
    const layered = shield || armor || visibleFire || inner || separator || metalSheath;
    const technicalConstruction = {
      source: CATALOG_CABLE_VERSION, insulationMaterial: insulationMaterial ?? (metalSheath ? 'Пропитанная бумага' : null),
      outerMaterial: metalSheath && /ШВ(?:-|$)/u.test(mark) ? 'ПВХ-пластикат'
        : metalSheath && ['Алюминий', 'Свинец'].includes(outerMaterial) ? null : outerMaterial,
      ...(metalSheath && { metalSheath }),
      screen: shield, screenType: shieldType, screenPlacement,
      armor, armorType, fireBarrier: visibleFire, fireBarrierMaterial: barrierMaterial,
      fireBarrierPlacement: barrierPlacement, innerSheath: inner === false ? false : innerMaterial,
      ...(inner === true && !innerMaterial && { innerSheathPresent: true }),
      interstitialFilling: filled ? { status: 'present', material: fillingMaterial, placement: fillingPlacement }
        : { status: filled === false ? 'absent' : 'unknown' },
      ...(legacyDisplay && { drainWire }), separator: separatorDetails,
      ...(template?.integratedFilling && filled === true && inner === true && { integratedFilling: true }),
      ...(template?.fields['Форма кабеля'] === 'Плоский' && cableGeometry === 'flat' && { reviewedFlatLayout: true }),
      ...(omittedFire ? { fireBarrierStatus: fire ? 'present-not-exposed' : 'unknown' } :
        fire == null ? { fireBarrierStatus: 'unknown' } : {}),
      ...(separator == null && { separatorStatus: 'unknown' }),
      ...(directContact === true && { directJacketInsulationContact: true }),
    };
    const coreColors = palette ? [...palette] : Array.from({ length: cores }, () => 'neutral grey');
    if (layout.mixed && (!palette || !['explicit-sku', 'confirmed-construction'].includes(selectedColors?.paletteBasis))) {
      const role = layout.sectionGroups[1].role;
      coreColors[cores - 1] = role === 'PE' ? 'yellow-green' : role === 'N' ? 'blue' : 'grey';
    }
    const qualitativeSections = layout.mixed && (conductorShape !== 'circular' ||
      layout.sectionGroups.some(group => group.conductorShape && group.conductorShape !== 'circular') ||
      assumptions['Форма токопроводящей жилы'] || assumptions['Конструкция токопроводящей жилы']);
    return {
      family, productType: product.catalogCategorySlug === 'silovoy-kabel' || product.markFamily === 'ВВГ' ? 'power-cable' : 'cable',
      cores, conductorMaterial: metalSheath === 'aluminium' && !provenance['Материал жилы']?.length
        ? 'aluminium' : conductorMaterial,
      conductorConstruction: execution, conductorShape, geometry: cableGeometry,
      hasOuterJacket: outer, armor, armorType, shield, shieldType, coreColors,
      ...(stripe && { coreInsulationStripe: stripe }),
      ...(secondColor && { coreInsulationSecondColor: secondColor }),
      ...(markingColors.length && { markingColors }),
      ...(!legacyDisplay && outer && { outerJacket: known.outerJacket ?? 'black' }),
      ...(legacyDisplay && known.outerJacket && { outerJacket: known.outerJacket }),
      specialElements: [...(visibleFire ? ['fire-barrier'] : []), ...(legacyDisplay && drainWire ? ['drain-wire'] : [])],
      technicalConstruction,
      ...(schematic && { schematicAssumptions: assumptions }),
      ...(conductorFinish && { conductorFinish }),
      ...(layout.coaxial && { coaxial: true }),
      ...(layout.grouped && { pairedGroupSize: layout.groupSize }),
      ...(layout.mixed && { coreLayout: { sectionGroups: layout.sectionGroups, ...(qualitativeSections && { qualitative: true }) } }),
      visualizationType: layered ? (cores > 1 ? 'MULTICORE + LAYERED' : 'LAYERED') : cores > 2 ? 'MULTICORE' : 'SIMPLE',
    };
  }
  if (issues.length) {
    if (!schematic && !legacyDisplay &&
        issues.every(issue => issue === missing(conductorExecutionField) || issue === conflict(conductorExecutionField)))
      card.completeConductorProfile = buildProfile;
    const uniqueIssues = [...new Set(issues)];
    if (schematic) return { profile: null, issues: uniqueIssues };
    const diagnosticKey = 'catalog-review:' + identity([
      source.family, source.fields, [...attrs].sort(),
      product.groupCores, product.conductorConfiguration, product.groundSection, product.neutralSection,
      product.hasGroundCore, [...uniqueIssues].sort(),
    ]);
    return { source, known, requirements, issues: uniqueIssues, profile: null, diagnosticKey };
  }
  const profile = buildProfile(conductorConstruction);
  const { coreColors: _palette, visualizationType: renderingType, ...construction } = profile;
  const technicalProfileId = identity(construction);
  const { visualKey, visualProfileId } = makeVisualIdentity(profile);
  return { source, known, requirements, issues: [], profile, technicalProfileId, visualProfileId, visualKey };
}

const visualContext = { rules, familyVisualRules, knowledge, colorRules };

function recoverDocumentedConstruction(product, classified, catalog, classify, card) {
  if (catalog.profile && !catalog.profile.schematicAssumptions &&
      catalog.known.conductorConstruction != null) return catalog;
  if (catalog.issues.some(issue => issue.startsWith('catalog-conflict:') || issue.startsWith('catalog-unsupported:')))
    return catalog;
  const decoded = product.designationDecoded;
  if (decoded?.status !== 'reviewed' || decoded.warnings?.length || decoded.unknown?.length) return catalog;
  const label = 'Конструкция токопроводящей жилы';
  const sourceName = product.sourceName ?? '';
  if (product.markFamily === 'АВВГ' && catalog.known.geometry === 'flat' &&
      catalog.known.conductorConstruction == null && product.specs?.[label] == null &&
      classified.evidence?.conductorConstruction?.basis !== 'structured-or-explicit-designation' &&
      (catalog.known.conductorShape == null || catalog.known.conductorShape === 'circular') &&
      (product.visualCharacteristics?.conductorShape == null || product.visualCharacteristics.conductorShape === 'circular') &&
      !product.conductorConfiguration && [2, 3].includes(product.cores) &&
      [2.5, 4, 6, 10, 16].includes(Number(product.crossSection)) &&
      /^АВВГ\s+\d+\s*[хx×]\s*[\d.,]+\s+(?:п|плоский)$/iu.test(sourceName.trim()) &&
      !classified.issues.some(issue => ['construction_conflict', 'structured_conflict'].includes(issue.code)) &&
      (!product.voltage || [0.66, 1].includes(Number(product.voltage)))) {
    const scoped = { ...product, visualCharacteristics: { ...product.visualCharacteristics,
      conductorConstruction: 'solid', conductorShape: 'circular' } };
    const resolved = resolveConfirmedCableProfile(scoped, classify);
    if (resolved.profile && !resolved.issues.length)
      return { ...resolved, known: { ...resolved.known, conductorConstruction: 'solid', conductorShape: 'circular' },
        source: { ...resolved.source, conductorEvidence: rules.sources['avvg-flat-small'] } };
  }
  if ((catalog.profile && !catalog.profile.schematicAssumptions) ||
      !['ПУГВ', 'ПВ1'].includes(product.markFamily) || Number(product.cores) !== 1 ||
      !/^П(?:УГВ|В1)\s+\d/iu.test(sourceName.trim()) || product.conductorConfiguration ||
      !['solid', 'stranded'].includes(classified.visualProfile.conductorConstruction)) return catalog;
  const expected = { conductorMaterial: 'copper', conductorShape: 'circular', geometry: 'round', hasOuterJacket: false,
    armor: false, shield: false, innerSheath: false, filling: false, fireBarrier: false, separator: false };
  if (Object.entries(expected).some(([field, value]) =>
      (catalog.known[field] != null && catalog.known[field] !== value) ||
      (product.visualCharacteristics?.[field] != null && product.visualCharacteristics[field] !== value))) return catalog;
  const labels = (decoded.tokens ?? []).map(token => /^Цвет в исходной записи: (.+)$/u.exec(token.text)?.[1]).filter(Boolean);
  const color = labels.length === 1 && normalizeCoreColor(labels[0]);
  if (!color || !(product.attributes ?? []).every(value =>
      /^(?:нг\(А\)(?:-LS)?|гол(?:уб)?\.?|кор\.?|розов\.?)$/iu.test(value) || normalizeCoreColor(value))) return catalog;
  const specs = card.specs;
  const defaults = {
    'Материал жилы': 'Медь', [label]: classified.visualProfile.conductorConstruction === 'solid'
      ? 'Однопроволочная' : 'Многопроволочная', 'Форма токопроводящей жилы': 'Круглая',
    'Форма кабеля': 'Круглый', 'Наружная оболочка': 'Нет', 'Экранированный': 'Нет', 'Бронированный': 'Нет',
  };
  const scoped = { ...product, coreColors: [color], specs: { ...defaults, ...specs } };
  const resolved = resolveConfirmedCableProfile(scoped, classify);
  if (!resolved.profile || resolved.profile.hasOuterJacket !== false || resolved.issues.length) return catalog;
  const profile = { ...resolved.profile, outerJacket: 'none' };
  return { ...resolved, ...makeVisualIdentity(profile), profile,
    source: { ...resolved.source, conductorEvidence: rules.sources.installation } };
}

function resolveConfirmedCableProfile(product, classify, legacyDisplay, card, layout) {
  const statedCount = Number(product.specs?.['Количество жил']);
  if (product.cores == null && Number.isInteger(statedCount) && statedCount >= 1 && statedCount <= 100) {
    product = { ...product, cores: statedCount };
    card = undefined;
    layout = undefined;
  }
  layout ??= catalogCoreLayout(product);
  const catalog = readExplicitCableCatalogProfile(product, layout, null, null, legacyDisplay, card);
  if (catalog.issues.some(reason => !reason.startsWith('catalog-missing-or-ambiguous:'))) return catalog;

  const knownVisual = Object.fromEntries(Object.entries(catalog.known)
    .filter(([field,value]) => value != null && ['conductorMaterial','conductorConstruction',
      'conductorShape','geometry','hasOuterJacket','shield','armor','armorType'].includes(field)));
  const disagreement = Object.entries(knownVisual).find(([field,value]) =>
    product.visualCharacteristics?.[field] != null && product.visualCharacteristics[field] !== value);
  if (disagreement) return { ...catalog, profile: null, visualKey: undefined, issues: [conflict(disagreement[0])] };
  if (catalog.profile) return catalog;
  // Preserve the established normalized key where the existing profile already
  // fits. Pass known card facts to the same classifier only to resolve gaps.
  let classified = classify(product, layout);
  const needsCardFacts = classified.issues.some(issue => issue.code.startsWith('unknown_')) ||
    Object.entries(knownVisual).some(([field,value]) => classified.visualProfile[field] !== value);
  if (classified.appliedFamilyVisualRule && needsCardFacts) {
    const supplemented = classifyPracticalCableVisualProduct({
      ...product, visualCharacteristics: { ...product.visualCharacteristics, ...knownVisual },
    }, { ...visualContext, catalogCoreLayout: layout });
    if (supplemented.visualClassification === 'AUTO_APPROVED' ||
        supplemented.issues.length < classified.issues.length) classified = supplemented;
  }
  // The flat modifier has already been proved by the card. Its duplicate
  // unresolved token is not a conflicting execution.
  const flat = classified.visualProfile;
  if (catalog.known.geometry === 'flat' && flat.geometry === 'flat' &&
      flat.unresolvedModifiers?.length === 1 && flat.unresolvedModifiers[0].toLowerCase() === 'плоский' &&
      classified.issues.length && classified.issues.every(issue => issue.code === 'unverified_modifier')) {
    classified = withCableVisualization({ ...classified, issues: [], visualClassification: 'AUTO_APPROVED',
      visualProfile: { ...flat, unresolvedModifiers: [] } }, visualContext);
  }
  const familyProfile = classified.visualProfile;
  const knownThermoplastic = classified.baseFamily === 'КГ' && product.cores >= 1 && familyProfile.hasOuterJacket === true &&
    familyProfile.shield === false && familyProfile.armor === false && !familyProfile.specialElements.length &&
    familyProfile.unresolvedModifiers?.length === 1 && familyProfile.unresolvedModifiers[0] === 'ТП' &&
    product.designationDecoded?.tokens?.some(token => token.code?.toLowerCase() === 'тп' &&
      token.text === 'Изоляция и оболочка из термоэластопласта') &&
    classified.issues.length && classified.issues.every(issue => issue.code === 'unverified_modifier');
  if (knownThermoplastic) {
    // The resolved modifier changes the polymer, not the arrangement or layer roles.
    classified = withCableVisualization({
      ...classified, issues: [], visualClassification: 'AUTO_APPROVED',
      visualProfile: { ...familyProfile, unresolvedModifiers: [], technicalConstruction: {
        source: 'catalog-designation', insulationMaterial: 'термоэластопласт',
        outerMaterial: 'термоэластопласт', screen: false, armor: false, fireBarrier: false,
      } },
    }, visualContext);
  }
  const section = Number(product.crossSection);
  const voltage = Number(product.voltage);
  const typicalVvg = getVvgProductIllustrationProfile(product, classified);
  const review = reviewedConstructions[classified.visualKey];
  const member = review?.members[product.sku];
  const exactReview = member && member.id === product.id && member.sourceName === product.sourceName &&
    member.section === section && classified.visualClassification === 'AUTO_APPROVED';
  let profile = (exactReview ? review.profile : null) ?? typicalVvg ??
    (classified.visualClassification === 'AUTO_APPROVED' && classified.visualProfile);
  if (profile && !legacyDisplay) {
    const { coreColors, coreInsulationStripe, coreInsulationSecondColor, markingColors, outerJacket } = catalog.known;
    const unresolvedMarkingColors = markingColors && !(profile.cores === 1 && profile.hasOuterJacket === false &&
      markingColors.length === 1 && markingColors[0] === (coreColors ?? profile.coreColors)?.[0]);
    profile = { ...profile, ...(coreColors && { coreColors }),
      ...(coreInsulationStripe && { coreInsulationStripe }),
      ...(coreInsulationSecondColor && { coreInsulationSecondColor }),
      ...(unresolvedMarkingColors && { markingColors }),
      ...(outerJacket && { outerJacket }) };
  }
  if (!profile && classified.issues.length && classified.familyRecognized && classified.appliedFamilyVisualRule)
    return { ...catalog, issues: [...new Set(classified.issues.map(issue => issue.message))] };
  if (!profile?.visualizationType || profile.cores !== catalog.known.cores || (profile.coreLayout && !profile.coreLayout.sectionGroups) ||
      !['round', 'flat'].includes(profile.geometry) ||
      (classified.baseFamily === 'ВВГ' && !typicalVvg) ||
      (profile.productType === 'power-cable' && !profile.shield && (voltage >= 6 || (!profile.armor && voltage >= 3))) ||
      (profile.productType === 'power-cable' && profile.conductorConstruction === 'solid' && section > 50 &&
        catalog.known.conductorConstruction !== 'solid') ||
      (profile.productType === 'power-cable' && profile.conductorMaterial === 'aluminium' &&
        profile.conductorShape === 'circular' && profile.cores > 1 && section >= 25 &&
        catalog.known.conductorShape !== 'circular')) return catalog;
  let technical;
  try {
    technical = buildCableTechnicalProfile(profile);
  } catch {
    return catalog;
  }
  const present = status => status === 'unknown' ? null : status === 'present';
  const visible = { ...profile, filling: present(technical.interstitialFilling.status),
    innerSheath: present(technical.innerSheath.status), fireBarrier: technical.fireBarrier,
    separator: Boolean(technical.separator) };
  const conflicts = Object.entries(catalog.known)
    .filter(([field, known]) => known != null && visible[field] != null &&
      (Array.isArray(known) ? JSON.stringify(known) !== JSON.stringify(visible[field]) : known !== visible[field]));
  if (conflicts.length) return { ...catalog, issues: conflicts.map(([field, value]) =>
    `catalog-conflict: ${field} (${value} в карточке; ${visible[field]} в профиле)`) };
  const lostLayers = ['filling', 'innerSheath'].filter(field =>
    catalog.known[field] === true && visible[field] == null);
  if (lostLayers.length) return { ...catalog, issues: lostLayers.map(field =>
    'catalog-unsupported: известный слой не описан в семейном профиле: ' + field) };
  const attributes = product.attributes ?? [];
  const requiredByMarking = [
    [legacyDisplay && attributes.includes('З'), visible.filling === true, 'заполнение сердечника'],
    [attributes.includes('Э') || Number(product.screenCrossSection) > 0, profile.shield, 'экран'],
    [attributes.some(value => fireExecution(value)), technical.fireBarrier, 'огнестойкий барьер'],
  ].filter(([required, shown]) => required && !shown);
  if (requiredByMarking.length) return { ...catalog, issues: requiredByMarking.map(([, , field]) =>
    'catalog-conflict: маркировка требует слой, которого нет в профиле: ' + field) };

  // This is a rendering profile, not an enrichment of the source card.
  const { visualKey, visualProfileId } = makeVisualIdentity(profile);
  return { ...catalog, profile, visualKey, visualProfileId, issues: [],
    source: { ...catalog.source, renderingBasis: knownThermoplastic ? 'designationDecoded:тп + ' + classified.appliedFamilyVisualRule : exactReview ? 'reviewed-construction:' + classified.visualKey :
        classified.appliedFamilyVisualRule ?? classified.familyId,
      unspecifiedCardFields: catalog.issues } };
}

function resolveCableRenderingProfile(product, classify, legacyDisplay,
  card, layout = catalogCoreLayout(product)) {
  card ??= readCableCard(product, legacyDisplay, layout);
  const confirmed = resolveConfirmedCableProfile(product, classify, legacyDisplay, card, layout);
  if (confirmed.profile) return confirmed;

  // Explicit contradictions, unresolved grouping and the documented FR contract
  // remain authoritative. A schematic only fills gaps in the rendering.
  if (layout.issue || confirmed.issues.some(reason =>
      reason.startsWith('catalog-conflict:') && reason !== 'catalog-conflict: неразрешённые параметры расшифровки'))
    return confirmed;

  const classified = classify(product, layout);
  if (classified.issues.some(({ code }) => ['structured_conflict', 'construction_conflict', 'family_structure_conflict'].includes(code)))
    return confirmed;
  const variant = classified.visualProfile;
  const attrs = (product.attributes ?? []).map(value => value.toUpperCase());
  const known = confirmed.known;
  const networkScreen = layout.networkPairs && card.networkMark;
  const networkPlacement = networkScreen?.[2].toUpperCase() === 'F'
    ? networkScreen[1].toUpperCase() === 'U' ? 'Вокруг каждой пары' : 'Общий и вокруг каждой пары'
    : 'Под наружной оболочкой';
  const networkShield = Boolean(networkScreen &&
    (networkScreen[1].toUpperCase() !== 'U' || networkScreen[2].toUpperCase() !== 'U'));
  if (networkScreen && known.shield != null && known.shield !== networkShield)
    return { ...confirmed, issues: [conflict('экран и обозначение витой пары')] };
  if (layout.coaxial && known.shield === false)
    return { ...confirmed, issues: [conflict('коаксиальная конструкция без внешнего проводника')] };
  const insulatedInstallationWire = !legacyDisplay && Number(product.cores) === 1 &&
    product.catalogCategorySlug === 'provoda' && product.designationDecoded?.status === 'reviewed' &&
    /(?:^|\s)установочный провод с изоляцией/iu.test(product.designationDecoded.description ?? '') &&
    !known.shield && !known.armor && !variant.shield && !variant.armor;
  const jacket = known.hasOuterJacket ??
    (layout.singleWire || (insulatedInstallationWire && variant.hasOuterJacket == null)
      ? false : variant.hasOuterJacket ?? true);
  const shield = known.shield ?? (layout.coaxial || (networkScreen ? networkShield : (variant.shield === true || attrs.includes('Э') || Number(product.screenCrossSection) > 0)));
  const armor = known.armor ?? (variant.armor === true);
  const armorType = known.armorType ?? variant.armorType;
  const shape = known.conductorShape ?? variant.conductorShape ?? 'circular';
  const construction = known.conductorConstruction ?? variant.conductorConstruction ?? 'solid';
  const material = known.conductorMaterial ?? variant.conductorMaterial ?? 'copper';
  const geometry = known.geometry ?? variant.geometry ?? 'round';
  if (!['round', 'flat'].includes(geometry))
    return { ...confirmed, issues: ['catalog-unsupported: схема оболочки ' + geometry] };
  const yesNo = value => value ? 'Да' : 'Нет';
  const fire = known.fireBarrier === true || attrs.some(value => fireExecution(value)) ||
    product.specs?.['Огнестойкое исполнение'] === 'Да';
  const fallback = {
    'Материал жилы': material === 'aluminium' ? 'Алюминий' : 'Медь',
    'Конструкция токопроводящей жилы': construction === 'stranded' ? 'Многопроволочная' : 'Однопроволочная',
    ...(legacyDisplay && { 'Форма токопроводящей жилы': shape === 'sector' ? 'Секторная' : 'Круглая' }),
    'Форма кабеля': geometry === 'flat' ? 'Плоский' : 'Круглый',
    'Наружная оболочка': yesNo(jacket),
    'Экранированный': yesNo(shield),
    'Бронированный': yesNo(armor),
    'Тип брони': armorType === 'steel-wires' ? 'Стальные проволоки' :
      armorType === 'steel-tapes' ? 'Стальные ленты' : 'Условная броня',
    'Расположение экрана': networkPlacement,
    'Внутренняя оболочка': 'Нет',
    ...(!legacyDisplay && {
      'Количество жил': Number.isInteger(variant.cores) && variant.cores > 0 ? variant.cores : 1,
      'Расположение заполнения': 'Между изолированными жилами',
      'Конструкция разделительного слоя': 'Тонкая неметаллическая лента',
      ...(fire && {
        'Огнестойкий барьер': 'Да',
        'Материал огнестойкого барьера': 'Слюдосодержащие ленты',
        'Расположение огнестойкого барьера': 'Под индивидуальной изоляцией каждой жилы',
      }),
    }),
    ...(legacyDisplay && { 'Заполнение сердечника': attrs.includes('З') ? 'Предусмотрено' : 'Не предусмотрено',
      'Расположение заполнения': 'Между изолированными жилами' }),
  };
  const resolved = readExplicitCableCatalogProfile(product, layout, fallback, null, legacyDisplay, card);
  return resolved.profile ? { ...resolved, known: confirmed.known } : { ...confirmed, issues: resolved.issues };
}

const conductorExecutionField = 'Конструкция токопроводящей жилы';

export function cableSectionVariantKey(product) {
  const area = Number(product.crossSection);
  const cores = Number(product.cores);
  if (!product.name || !(area > 0) || !Number.isInteger(cores) || cores < 1 ||
      product.conductorConfiguration || Number(product.groupCores) > 1 ||
      product.hasGroundCore || product.groundCores || product.neutralCores) return null;
  const name = product.name.normalize('NFC').toLowerCase().replace(/\s+/gu, ' ').trim();
  const sizes = [...name.matchAll(/(?<![\d.,+])(\d+)\s*[xх×]\s*(\d+(?:[.,]\d+)?)(?![\d.,xх×/+])/gu)];
  if (sizes.length !== 1 || Number(sizes[0][1]) !== cores ||
      Number(sizes[0][2].replace(',', '.')) !== area) return null;
  const { index, 0: size } = sizes[0];
  return JSON.stringify([product.catalogCategorySlug, product.markFamily, product.voltage, product.manufacturer, product.standard,
    name.slice(0, index) + cores + '×{section}' + name.slice(index + size.length),
    [...(product.attributes ?? [])].sort()]);
}

export function readCableCatalogProfile(product, { published = false } = {}) {
  let catalog = resolveCatalogProfile(product, published, false, false);
  if (!catalog.profile || published) return catalog;
  const { profile } = catalog;
  if (profile.cores === 1 && profile.family === 'нпп' &&
      /^Транскаб-НППнг\(А\)-HF(?=\s|$)/iu.test(product.name ?? '')) {
    const corrected = resolveTranscabWireProfile({ ...profile, technicalConstruction: {
      ...profile.technicalConstruction, transcabUnscreened: true,
    } });
    const { markingColors, ...known } = catalog.known;
    catalog = { ...catalog, profile: corrected, ...makeVisualIdentity(corrected),
      known: { ...known, hasOuterJacket: false, shield: false, coreColors: corrected.coreColors } };
  }
  if (product.sku === 'YU-0005434' && profile.cores === 1 && profile.conductorFinish === 'tinned' &&
      profile.schematicAssumptions?.['Наружная оболочка']?.basis === 'schematic-default') {
    const assumptions = { ...profile.schematicAssumptions };
    delete assumptions['Наружная оболочка'];
    const corrected = { ...profile, hasOuterJacket: false, outerJacket: null, schematicAssumptions: assumptions };
    catalog = { ...catalog, profile: corrected, ...makeVisualIdentity(corrected) };
  }
  const insulation = catalog.source.colorSources?.insulation;
  const sections = profile.coreLayout?.sectionGroups;
  // Use the approved illustration palette for the round AVVG 3+1 group.
  // An explicit N/PE role still takes precedence.
  if (profile.family === 'аввг' && profile.geometry === 'round' &&
      profile.conductorShape === 'circular' && profile.conductorConstruction === 'solid' &&
      sections?.length === 2 && sections[0].count === 3 && sections[1].count === 1 &&
      sections[1].section < sections[0].section && !sections[1].role &&
      insulation?.basis === 'family-catalogue-palette' &&
      insulation.value?.join(',') === 'brown,black,grey,yellow-green') {
    const corrected = { ...profile, coreColors: [...insulation.value], coreColorScheme: null };
    const { visualKey, visualProfileId } = makeVisualIdentity(corrected);
    catalog = { ...catalog, profile: corrected, visualKey, visualProfileId };
  }
  let illustrationCorrection;
  if (profile.family === 'апвпу' && profile.cores === 1 && profile.conductorMaterial === 'aluminium' &&
      profile.conductorShape === 'circular' && profile.shield && !profile.armor &&
      profile.technicalConstruction?.insulationMaterial === 'Сшитый полиэтилен' &&
      profile.technicalConstruction?.outerMaterial === 'Полиэтилен') {
    illustrationCorrection = {
      conductorConstruction: 'stranded',
      shieldType: 'copper-wires-with-copper-tape',
      technicalConstruction: { ...profile.technicalConstruction, screenType: 'copper-wires-with-copper-tape',
        semiconductingScreens: true },
    };
  } else if (product.sku === 'YU-0000304' && profile.family === 'пбшв') {
    illustrationCorrection = {
      armor: true, armorType: 'schematic-armor', visualizationType: 'MULTICORE + LAYERED',
      technicalConstruction: { ...profile.technicalConstruction, armor: true, armorType: 'schematic-armor' },
      schematicAssumptions: { ...profile.schematicAssumptions,
        'Тип брони': { value: 'Условная броня', status: 'UNCONFIRMED', basis: 'schematic-default' } },
    };
  } else if (product.sku === 'YU-0001211' && profile.family === 'вэфву' && profile.cores === 4) {
    illustrationCorrection = {
      shield: true, pairedGroupSize: 2, visualizationType: 'MULTICORE + LAYERED',
      technicalConstruction: { ...profile.technicalConstruction, screen: true, screenPlacement: 'under-outer-jacket' },
    };
  }
  if (product.sku === 'YU-0004891' && profile.family === 'пвам' && profile.cores === 1) {
    const assumptions = { ...profile.schematicAssumptions };
    delete assumptions['Наружная оболочка'];
    illustrationCorrection = {
      conductorConstruction: 'stranded', hasOuterJacket: false, outerJacket: null,
      schematicAssumptions: assumptions,
      technicalConstruction: { ...profile.technicalConstruction, outerMaterial: null,
        basis: 'Single-core ПВАМ: one thin PVC insulation layer over stranded copper. https://www.holdcable.com/products/pvam/' },
    };
  }
  if (product.sku === 'YU-0001508' && profile.family === 'куин-пугвв' && profile.cores === 1) {
    illustrationCorrection = {
      hasOuterJacket: false, outerJacket: null,
      technicalConstruction: { ...profile.technicalConstruction, outerMaterial: null,
        basis: 'Owner-directed illustration: one continuous red insulation layer.' },
    };
  }
  const construction = profile.technicalConstruction;
  if (product.sku === 'YU-0005473' && profile.family === 'а' && profile.cores === 1) {
    const assumptions = { ...profile.schematicAssumptions };
    delete assumptions['Наружная оболочка'];
    illustrationCorrection = {
      conductorConstruction: 'stranded', hasOuterJacket: false, outerJacket: null,
      schematicAssumptions: assumptions,
      technicalConstruction: { ...construction, bareConductor: true, outerMaterial: null,
        conductorDetail: 'exactly seven aluminium strands in one bundle, one straight central strand and six helically wound outer strands',
        basis: 'https://energoprom.net.ua/ru/production/catalog/neizolirovannie/a/a_16/' },
    };
  } else if (['YU-0004246', 'YU-0004250'].includes(product.sku) && profile.family === 'сбвбпу') {
    illustrationCorrection = {
      technicalConstruction: { ...construction, insulationMaterial: 'Полиэтилен', outerMaterial: 'Утолщённый полиэтилен',
        screen: false, armor: false, innerSheath: false,
        separator: 'thin nonmetallic water-blocking tape around the paired assembly beneath the polyethylene jacket',
        basis: 'ТУ 16.К71-353-2005, exact unscreened mark СБВБПу' },
      visualizationType: 'MULTICORE + LAYERED',
    };
  } else if (product.sku === 'YU-0007595' && profile.family === 'мквэалв') {
    const assumptions = { ...profile.schematicAssumptions };
    delete assumptions['Экранированный'];
    illustrationCorrection = {
      conductorConstruction: 'stranded', shield: true, shieldType: 'alumoflex',
      visualizationType: 'MULTICORE + LAYERED', schematicAssumptions: assumptions,
      technicalConstruction: { ...construction, screen: true, screenType: 'alumoflex',
        screenPlacement: 'under-outer-jacket', insulationMaterial: 'ПВХ-пластикат', outerMaterial: 'ПВХ-пластикат',
        basis: 'ККЗ МК ВЭалВнг(А)-FRLS(г), documented family construction' },
    };
  } else if (product.sku === 'YU-0001630' && profile.family === 'мкэкшв') {
    const assumptions = { ...profile.schematicAssumptions };
    delete assumptions['Расположение экрана'];
    delete assumptions['Внутренняя оболочка'];
    illustrationCorrection = {
      conductorConstruction: 'stranded', shieldType: 'alumoflex', schematicAssumptions: assumptions,
      technicalConstruction: { ...construction, screenType: 'alumoflex', screenPlacement: 'under-outer-jacket',
        innerSheath: 'ПВХ-пластикат',
        innerSheathOverScreen: true,
        separator: 'thin PET belt tape around the paired assembly inside the overall screen',
        basis: 'ТУ 3581-006-76960731-2006, overall Эа screen; pair screens require a separate marking' },
    };
  }
  if (['YU-0006892', 'YU-0004667', 'YU-0004669'].includes(product.sku) && profile.cores === 1) {
    illustrationCorrection = { hasOuterJacket: false, outerJacket: null, visualizationType: 'SIMPLE' };
  }
  if (['YU-0005187', 'YU-0000127'].includes(product.sku) && profile.geometry === 'flat' && profile.cores === 3) {
    illustrationCorrection = { technicalConstruction: { ...construction,
      source: CATALOG_CABLE_VERSION, insulationMaterial: 'ПВХ-пластикат',
      outerMaterial: 'ПВХ-пластикат', screen: false, armor: false, fireBarrier: false,
      reviewedFlatLayout: true } };
  }
  if (product.sku === 'YU-0007078' && profile.family === 'апвбв') {
    illustrationCorrection = { conductorConstruction: 'stranded', shieldType: 'copper-wires-with-copper-tape',
      technicalConstruction: { ...construction, semiconductingScreens: true, metallicCoreScreens: true,
        screenType: 'copper-wires-with-copper-tape', screenPlacement: 'each-core',
        innerSheath: 'ПВХ-пластикат пониженной пожарной опасности',
        interstitialFilling: { status: 'present', material: 'ПВХ-пластикат', placement: 'between insulated phases' },
        basis: 'Электротехпром, АПвБВнг(А)-LS-10, заводская конструкция' } };
  }
  if (product.sku === 'YU-0001426' && profile.family === 'квэв') {
    const assumptions = { ...profile.schematicAssumptions };
    delete assumptions['Тип брони'];
    delete assumptions['Бронированный'];
    illustrationCorrection = { armor: false, armorType: null, shieldType: 'alumoflex', schematicAssumptions: assumptions,
      technicalConstruction: { ...construction, armor: false, armorType: null, screenType: 'alumoflex',
        screenPlacement: 'overall-and-each-pair', basis: 'КВЭВЭ: общий и парные экраны; бронированная марка КВЭВЭБ' } };
  }
  if (['YU-0001700', 'YU-0001717'].includes(product.sku) && profile.family === 'мкэкшв') {
    illustrationCorrection = { conductorConstruction: 'stranded', shield: true, armor: true, armorType: 'steel-wires',
      technicalConstruction: { ...construction, screen: true, screenPlacement: 'overall-and-each-pair',
        armor: true, armorType: 'steel-wires', innerSheath: 'ПВХ-пластикат', innerSheathOverScreen: true,
        separator: 'thin PET belt tape around the paired assembly inside the overall screen' } };
  }
  if (product.sku === 'YU-0003865' && profile.family === 'асб-1') {
    illustrationCorrection = { coreColors: Array(4).fill('beige'), coreColorScheme: null,
      technicalConstruction: { ...construction, outerMaterial: 'black fibrous protective yarn covering',
        armorBedding: 'thin bitumen-treated paper and fibrous bedding directly between the steel tapes and lead sheath',
        paperBelt: true,
        interstitialFilling: { status: 'present', material: 'paper fillers', placement: 'between the four paper-insulated cores' } } };
  }
  if (product.sku === 'YU-0001208' && profile.family === 'вэовкв-вп') {
    illustrationCorrection = { conductorConstruction: 'stranded', shield: true, shieldType: 'alumoflex',
      armor: true, armorType: 'steel-wires', visualizationType: 'MULTICORE + LAYERED',
      technicalConstruction: { ...construction, screen: true, screenType: 'alumoflex',
        screenPlacement: 'under-outer-jacket', armor: true, armorType: 'steel-wires',
        insulationMaterial: 'ПВХ-пластикат', outerMaterial: 'ПВХ-пластикат',
        innerSheath: 'ПВХ-пластикат', innerSheathOverScreen: true,
        basis: 'СПКБ Техно, ТехноКИМ: Эо — общий экран, КВ — проволочная броня под оболочкой, ВП — пары' } };
  }
  if (product.sku === 'YU-0004724' && profile.family === 'сип-2') {
    illustrationCorrection = { geometry: 'twisted-bundle', productType: 'sip', hasOuterJacket: false,
      outerJacket: null, conductorConstruction: 'stranded', coreColors: Array(4).fill('black'),
      specialElements: ['twisted-insulated-cores'],
      coreLayout: { sectionGroups: [{ count: 3, section: 70 }, { count: 1, section: 54.6, role: 'N' }] },
      technicalConstruction: { ...construction, insulationMaterial: 'Светостабилизированный сшитый полиэтилен',
        conductorDetail: 'three aluminium phase cores and one smaller aluminium-alloy neutral messenger; four individually black-insulated cores helically stranded together without a common jacket' } };
  }
  if (['YU-0001851', 'YU-0006849'].includes(product.sku) && /^kvkbshv(?:ng-a-ls)?$/u.test(profile.family)) {
    const material = profile.family.endsWith('-ls') ? 'ПВХ-пластикат пониженной пожароопасности' : 'ПВХ-пластикат';
    illustrationCorrection = { technicalConstruction: { ...construction, source: CATALOG_CABLE_VERSION,
      screen: false, fireBarrier: false, armor: true, armorType: 'steel-wires', insulationMaterial: material,
      outerMaterial: material, innerSheath: material, basis: 'ТУ 16.К13-021-95, Подольскабель, раздел «Конструкция»' } };
  }
  if (product.sku === 'YU-0001096' && profile.family === 'вэквкв-вп') {
    const assumptions = { ...profile.schematicAssumptions };
    for (const field of ['Экранированный', 'Бронированный', 'Внутренняя оболочка']) delete assumptions[field];
    illustrationCorrection = { shield: true, shieldType: 'combined-foil-and-braid', armor: true,
      armorType: 'steel-wires', schematicAssumptions: assumptions,
      technicalConstruction: { ...construction, screen: true, screenType: 'combined-foil-and-braid',
        screenPlacement: 'under-outer-jacket', armor: true, armorType: 'steel-wires',
        insulationMaterial: 'ПВХ-пластикат пониженной пожароопасности',
        outerMaterial: 'ПВХ-пластикат пониженной пожароопасности', innerSheath: 'ПВХ-пластикат',
        innerSheathOverScreen: true,
        basis: 'СПКБ Техно, руководство ТехноКИМ: Эк — общий комбинированный экран, КВ — проволочная броня со шлангом, ВП — пары без индивидуальных экранов' } };
  }
  if (product.sku === 'YU-0004206' && profile.family === 'зкп') {
    const assumptions = { ...profile.schematicAssumptions };
    delete assumptions['Экранированный'];
    illustrationCorrection = { shield: true, shieldType: 'aluminium-tape',
      visualizationType: 'MULTICORE + LAYERED', schematicAssumptions: assumptions,
      technicalConstruction: { ...construction, screen: true, screenType: 'aluminium-tape',
        screenPlacement: 'under-outer-jacket', insulationMaterial: 'Полиэтилен',
        outerMaterial: 'Светостабилизированный полиэтилен',
        separator: 'thin nonmetallic polyethylene-based belt insulation around the star quad, inside the overall screen',
        basis: 'ЗКП, заводские каталоги Самарской кабельной компании и Uzkabel; индекс эа в исходной позиции' } };
  }
  if (illustrationCorrection) {
    const corrected = { ...catalog.profile, ...illustrationCorrection };
    catalog = { ...catalog, profile: corrected, ...makeVisualIdentity(corrected) };
  }
  const description = [product.designationDecoded?.description,
    ...(product.designationDecoded?.tokens ?? []).map(token => token.text)].join(' ');
  const category = product.catalogCategorySlug + '/' + product.catalogSubcategorySlug;
  // Retain distinctive silhouettes and coverings that the generic layer contract cannot express.
  const specialized = /optovolok|koaksial|nagrevateln|progrevochn|neizolirovann|termoelektrod/iu.test(category) ||
    /оптическ\p{L}* кабел|коаксиальн|саморегулирующ|нагревательн|несущ\p{L}* трос/iu.test(description);
  const covering = /стекловолоконн\p{L}* опл[её]тк/iu.test(description) ? 'glass-fibre-braid'
    : /лакированн\p{L}* (?:волокнист\p{L}* )?опл[её]тк|лакированной опл[её]тк/iu.test(description) ? 'lacquered-textile-braid'
    : null;
  if (!specialized && !covering) return catalog;
  return { ...catalog, profile: { ...catalog.profile,
    ...(specialized && { illustrationScope: product.markFamily || catalog.profile.family }),
    ...(covering && { illustrationCovering: covering }),
  } };
}

export function readHistoricalCableDisplayProfile(product) {
  return resolveCatalogProfile(product, false, true, true);
}

export function readHistoricalCableConductorProfile(product) {
  return resolveCatalogProfile(product, false, false, true);
}

function resolveCatalogProfile(product, published, legacyDisplay, legacyConductor) {
  const classifications = new WeakMap();
  const classify = (input, layout) => {
    if (!classifications.has(input))
      classifications.set(input, classifyPracticalCableVisualProduct(input, { ...visualContext,
        historicalDrain: legacyDisplay, catalogCoreLayout: layout ?? catalogCoreLayout(input) }));
    return classifications.get(input);
  };
  const layout = catalogCoreLayout(product);
  const card = readCableCard(product, legacyDisplay, layout);
  if (published) return resolveCableRenderingProfile(product, classify, legacyDisplay, card, layout);

  const classified = classify(product, layout);
  const field = conductorExecutionField;
  const stated = product.specs?.[field];
  const twoExecutions = /^(?:однопроволочн\p{L}*\s*(?:или|[\/,])\s*многопроволочн\p{L}*|ож\s*(?:или|[\/,])\s*мж)$/iu;
  const decoded = product.designationDecoded;
  const alternative = !decoded?.warnings?.length && !decoded?.unknown?.length && decoded?.tokens?.find(({ text }) =>
    /однопроволочн\p{L}* или многопроволочн\p{L}*/iu.test(text ?? ''));
  const bothStated = twoExecutions.test(String(stated ?? '').trim());
  const both = bothStated || (stated == null && Boolean(alternative));
  const evidence = classified.evidence?.conductorConstruction;
  const rule = classified.illustrationDefaults?.find(item => item.field === 'conductorConstruction');
  const familyRule = { ...rules.families[classified.baseFamily], ...rules.familyOverrides?.[classified.familyId] };
  const supported = evidence?.basis === 'structured-or-explicit-designation' ||
    (['family-rule', 'family-section-band'].includes(evidence?.basis) && Boolean(rules.sources[familyRule.source])) ||
    rule?.basis === 'documented-conductor-code';
  const contradicts = classified.issues.some(issue =>
    issue.code === 'construction_conflict' || (issue.code === 'structured_conflict' &&
      issue.message.includes('conductorConstruction')));
  const existing = !bothStated && resolveCableRenderingProfile(product, classify, legacyDisplay, card, layout);
  let illustrated = null;
  if (both && !existing?.known?.conductorConstruction && !supported && !contradicts && product.sku) {
    const executionKey = legacyDisplay || legacyConductor ? product.sku : cableSectionVariantKey(product) ??
      JSON.stringify([product.name ?? product.sourceName ?? product.markFamily, product.cores, product.conductorConfiguration]);
    illustrated = createHash('sha256').update('cable-conductor-v1:' + executionKey).digest().readUInt32BE() <
      0.6 * 2 ** 32 ? 'solid' : 'stranded';
  }
  const choice = supported ? classified.visualProfile.conductorConstruction : illustrated;
  const resolveWithConductor = () => {
    const specs = decoded ? card.specs : prepareProductConstructionDetail(product, {}).specs;
    const input = { ...product, specs: { ...specs, ...product.specs,
      [field]: choice === 'solid' ? 'Однопроволочная' : 'Многопроволочная' } };
    return resolveCableRenderingProfile(input, classify, legacyDisplay);
  };
  const directChoice = bothStated && choice;
  let catalog = existing || (directChoice ? resolveWithConductor() :
    resolveCableRenderingProfile(product, classify, legacyDisplay, card, layout));
  if (!directChoice && choice && (both || (supported && (!catalog.profile || catalog.profile.schematicAssumptions) &&
      catalog.known.conductorConstruction == null && (stated == null || !text(stated))))) {
    const recovered = resolveWithConductor();
    if (both || (recovered.profile && !recovered.profile.schematicAssumptions)) catalog = recovered;
  }
  if (!contradicts && !illustrated)
    catalog = recoverDocumentedConstruction(product, classified, catalog, classify, card);
  const confirmed = !illustrated && (catalog.known.conductorConstruction || (supported && choice));
  const executionConflict = contradicts ||
    (supported && choice && catalog.known.conductorConstruction && catalog.known.conductorConstruction !== choice) ||
    (confirmed && catalog.profile && catalog.profile.conductorConstruction !== confirmed) ||
    catalog.issues.some(issue => issue.startsWith('catalog-conflict:') && issue.includes(field));
  const execution = executionConflict ? 'conflict' : illustrated ? 'conditional' : confirmed ? 'confirmed' : 'unknown';
  const source = { ...catalog.source, conductorExecution: execution,
    ...(confirmed && !executionConflict && { confirmedConductorConstruction: confirmed,
      conductorExecutionEvidence: catalog.known.conductorConstruction ? 'catalog' : evidence?.basis ?? rule?.basis }) };
  if (illustrated) {
    source.illustrationConductorConstruction = illustrated;
    source.fields = { ...source.fields, [field]: stated ?? alternative.text };
    source.provenance = { ...source.provenance, [field]: [{ value:source.fields[field],
      source:bothStated ? 'specs.' + field : 'designationDecoded.tokens' }] };
    catalog.known = { ...catalog.known, conductorConstruction: null };
  }
  if (legacyDisplay) {
    if (execution !== 'unknown' && execution !== 'conflict') return { ...catalog, source };
    const profile = !executionConflict && catalog.profile
      ? { ...catalog.profile, conductorConstruction: 'unknown' } : null;
    return { ...catalog, source, profile,
      ...(profile ? makeVisualIdentity(profile) : { visualKey: undefined, visualProfileId: undefined }),
      issues: [...new Set([...catalog.issues, executionConflict ? 'catalog-conflict: ' + field : missing(field)])] };
  }

  const otherIssues = issues => issues.filter(issue => issue !== missing(field) && issue !== conflict(field));
  const issues = otherIssues(catalog.issues);
  let profile = catalog.profile;
  if (!profile && !issues.length) {
    const execution = lookup(density, stated) ?? catalog.known.conductorConstruction ?? 'solid';
    if (card.completeConductorProfile) profile = card.completeConductorProfile(execution);
    else {
      const rendering = readExplicitCableCatalogProfile(product, layout, null, execution, false, card);
      profile = rendering.profile;
      issues.push(...otherIssues(rendering.issues));
    }
  }
  if (!profile) return { ...catalog, source, issues: issues.length ? issues : ['catalog-unsupported: состав конструкции не определён'] };
  if (!executionConflict && !profile.schematicAssumptions?.[field] && profile === catalog.profile)
    return { ...catalog, source: confirmed ? source : { ...source, illustrationConductorConstruction: profile.conductorConstruction }, issues };
  const { [field]: omitted, ...assumptions } = profile.schematicAssumptions ?? {};
  const { schematicAssumptions, ...construction } = profile;
  profile = { ...construction, conductorConstruction: source.confirmedConductorConstruction ?? profile.conductorConstruction,
    ...(Object.keys(assumptions).length && { schematicAssumptions: assumptions }) };
  return { ...catalog, ...makeVisualIdentity(profile), profile, issues,
    source: { ...source, illustrationConductorConstruction: profile.conductorConstruction } };
}

const sectionVariantFields = [
  conductorExecutionField, 'Материал жилы', 'Форма кабеля', 'Наружная оболочка',
  'Бронированный', 'Тип брони', 'Экранированный', 'Расположение экрана',
  'Внутренняя оболочка', 'Заполнение сердечника', 'Расположение заполнения',
  'Огнестойкий барьер', 'Материал огнестойкого барьера', 'Расположение огнестойкого барьера',
  'Разделительный слой', 'Конструкция разделительного слоя',
];
const sectionVariantReaders = new WeakMap();
const sectionVariantBaseProfiles = new WeakMap();
const sectionVariantResults = new WeakMap();
let previousReleaseRows = new Map();
let previousReleaseGroups = new Map();

export function cableSectionVariantReader(products, { incremental = false } = {}) {
  if (sectionVariantReaders.has(products)) return sectionVariantReaders.get(products);
  const release = products;
  if (incremental) {
    const rows = new Map();
    const bySku = Map.groupBy(products, product => product.sku);
    products = products.map(product => {
      if (bySku.get(product.sku).length !== 1) return product;
      const { price, stock, ...construction } = product;
      const fingerprint = JSON.stringify(product.description ? { ...construction, stock } : construction);
      const previous = previousReleaseRows.get(product.sku);
      const raw = previous?.fingerprint === fingerprint ? previous.product : product;
      rows.set(product.sku, { fingerprint, product: raw });
      return raw;
    });
    previousReleaseRows = rows;
  }
  const groups = Map.groupBy(products, cableSectionVariantKey);
  if (incremental) {
    for (const [key, members] of groups) {
      const previous = key && previousReleaseGroups.get(key);
      if (previous?.length === members.length && members.every((member, index) => member === previous[index]))
        groups.set(key, previous);
    }
    previousReleaseGroups = groups;
  }
  const bySku = Map.groupBy(products, product => product.sku);
  const profiles = incremental ? sectionVariantBaseProfiles : new WeakMap();
  const base = product => {
    if (!profiles.has(product)) profiles.set(product, readCableCatalogProfile(product));
    return profiles.get(product);
  };
  const evidence = new Map();
  const read = product => {
    const matches = bySku.get(product.sku);
    const raw = matches?.length === 1 && matches[0];
    if (raw && raw.id === product.id && raw.sourceName === product.sourceName) product = raw;
    const key = cableSectionVariantKey(product);
    const group = key && groups.get(key);
    const catalog = base(product);
    if (!group?.includes(product) || group.length < 2) return catalog;
    if (!sectionVariantResults.has(group)) sectionVariantResults.set(group, new WeakMap());
    const inheritedProfiles = sectionVariantResults.get(group);
    if (inheritedProfiles.has(product)) return inheritedProfiles.get(product);
    if (!evidence.has(key)) {
      const available = group.map(member => [member, base(member)]);
      evidence.set(key, new Map(sectionVariantFields.map(field => [field, available.flatMap(([member, item]) => {
        if (item.issues.some(issue => issue.startsWith('catalog-conflict:'))) return [];
        if (field === conductorExecutionField && item.source.conductorExecutionEvidence === 'family-section-band') return [];
        const value = field === conductorExecutionField
          ? Object.keys(density).find(label => density[label] === item.source.confirmedConductorConstruction)
          : item.source.fields[field];
        return value == null ? [] : [{ sku: member.sku, section: Number(member.crossSection), value }];
      })])));
    }
    const inherited = {};
    for (const [field, sources] of evidence.get(key)) {
      if (catalog.source.fields[field] != null && field !== conductorExecutionField) continue;
      if (field === conductorExecutionField && ['confirmed', 'conflict'].includes(catalog.source.conductorExecution)) continue;
      if (product.specs?.[field] != null && !(field === conductorExecutionField && catalog.source.conductorExecution === 'conditional')) continue;
      if (new Set(sources.map(row => row.value)).size !== 1) continue;
      const donor = sources.find(row => row.section !== Number(product.crossSection) &&
        (field !== conductorExecutionField || row.value !== 'Однопроволочная' ||
          Number(product.crossSection) <= 50 || row.section > 50));
      if (donor) inherited[field] = donor;
    }
    if (!inherited[conductorExecutionField] && catalog.source.conductorExecution === 'unknown' &&
        !product.specs?.[conductorExecutionField] && !evidence.get(key).get(conductorExecutionField).length) {
      const variant = group.find(member => Number(member.crossSection) !== Number(product.crossSection) &&
        base(member).source.conductorExecution === 'conditional');
      if (variant) inherited[conductorExecutionField] = {
        sku: variant.sku, section: Number(variant.crossSection), value: 'Однопроволочная или многопроволочная',
      };
    }
    if (!Object.keys(inherited).length) {
      inheritedProfiles.set(product, catalog);
      return catalog;
    }
    const specs = Object.fromEntries(Object.entries(inherited).map(([field, { value }]) => [field, value]));
    const resolved = readCableCatalogProfile({ ...product, specs: { ...product.specs, ...specs } });
    const result = resolved.profile && (!resolved.issues.length || catalog.issues.length > resolved.issues.length)
      ? { ...resolved, source: { ...resolved.source, sectionVariantEvidence: inherited } } : catalog;
    inheritedProfiles.set(product, result);
    return result;
  };
  sectionVariantReaders.set(release, read);
  return read;
}

export async function loadCableCatalogItem(root, sku) {
  if (!sku) throw Error('NEEDS_TECHNICAL_REVIEW: catalog SKU is required');
  const products = JSON.parse(await fs.readFile(path.join(root, 'data/catalog-current/products.json')));
  const matches = products.filter(product => product.sku === sku);
  if (matches.length !== 1) throw Error('NEEDS_TECHNICAL_REVIEW: catalog SKU missing or ambiguous: ' + sku);
  return { ...cableSectionVariantReader(products)(matches[0]), product: matches[0] };
}

export async function requireCableCatalogProfile(root, sku) {
  const result = await loadCableCatalogItem(root, sku);
  if (result.issues.length) throw Error('NEEDS_TECHNICAL_REVIEW: ' + result.issues.join(' | '));
  return result;
}

// Exact statements from the published card. No interpretation of unqualified
// family defaults, alternative constructions or supplier metadata.
const facts = new Map([
  ['Плоское исполнение', {'Форма кабеля':'Плоский'}],
  ['Круглое исполнение', {'Форма кабеля':'Круглый'}],
  ['Без защитного покрова; без брони', {'Бронированный':'Нет'}],
  ['Без экрана и брони', {'Экранированный':'Нет','Бронированный':'Нет'}],
  ['Без экрана', {'Экранированный':'Нет'}],
  ['Без брони', {'Бронированный':'Нет'}],
  ['Общий экран из медных лент', {'Экранированный':'Да','Тип экрана':'Медные ленты'}],
  ['Общий экран из алюминиевой фольги', {'Экранированный':'Да','Тип экрана':'Алюминиевая фольга'}],
  ['Заполнение междужильного пространства из ПВХ-пластиката', {
    'Заполнение сердечника':'Предусмотрено','Материал заполнения':'ПВХ-пластикат',
    'Расположение заполнения':'Между изолированными жилами',
  }],
  ['Обмотка стеклослюдяными лентами поверх жилы, под основной изоляцией', {
    'Огнестойкий барьер':'Да','Материал огнестойкого барьера':'Слюдосодержащие ленты',
    'Расположение огнестойкого барьера':'Под индивидуальной изоляцией каждой жилы',
  }],
  ['Огнестойкий барьер из слюдосодержащих лент', {
    'Огнестойкий барьер':'Да','Материал огнестойкого барьера':'Слюдосодержащие ленты',
  }],
  ['Заполнение между изолированными жилами', {'Заполнение сердечника':'Предусмотрено','Расположение заполнения':'Между изолированными жилами'}],
  ['Экструдированное заполнение между жилами', {'Заполнение сердечника':'Предусмотрено','Расположение заполнения':'Между изолированными жилами'}],
  ['Изолированные жилы расположены рядом под общей ПВХ-оболочкой', {'Наружная оболочка':'Да'}],
  ['Общий экран находится под наружной безгалогенной оболочкой', {'Экранированный':'Да','Расположение экрана':'Под наружной оболочкой','Наружная оболочка':'Да'}],
  ['Под полиэтиленовой оболочкой расположен экран из алюмополимерной ленты', {'Экранированный':'Да','Расположение экрана':'Под наружной оболочкой','Наружная оболочка':'Да'}],
  ['Броня в виде оплётки из стальных оцинкованных проволок', {
    'Бронированный':'Да','Тип брони':'Оплётка из стальных оцинкованных проволок',
  }],
  ['Броня из ламинированной гофрированной стальной ленты', {
    'Бронированный':'Да','Тип брони':'Стальная гофрированная лента',
  }],
  ['Броня из стальных лент', {'Бронированный':'Да','Тип брони':'Стальные ленты'}],
  ['Броня из стальных оцинкованных проволок', {'Бронированный':'Да','Тип брони':'Стальные оцинкованные проволоки'}],
  ['Гибкий кабель с медными многопроволочными жилами', { 'Материал жилы':'Медь', 'Конструкция токопроводящей жилы':'Многопроволочная' }],
  ['Многопроволочная круглая токопроводящая жила', {'Конструкция токопроводящей жилы':'Многопроволочная','Форма токопроводящей жилы':'Круглая'}],
]);
for (const [phrases, value] of [
  [['Медные однопроволочные жилы','Однопроволочные медные жилы','Однопроволочная медная жила','Медные однопроволочные','Однопроволочные медные','Медная однопроволочная'], 'Однопроволочная'],
  [['Медные многопроволочные жилы','Медная многопроволочная жила','Медные многопроволочные','Медные многопроволочные жилы повышенной гибкости','Гибкие медные многопроволочные жилы','Медная многопроволочная класса 5','Многопроволочные медные жилы класса 2','Гибкие многопроволочные медные жилы класса 5'], 'Многопроволочная'],
]) for (const phrase of phrases)
  facts.set(phrase, {'Материал жилы':'Медь','Конструкция токопроводящей жилы':value});
for (const [phrases, value] of [
  [['Многопроволочные жилы','Многопроволочные токопроводящие жилы','Гибкая многопроволочная жила'], 'Многопроволочная'],
  [['Однопроволочная жила','Однопроволочные жилы'], 'Однопроволочная'],
]) for (const phrase of phrases) facts.set(phrase, {'Конструкция токопроводящей жилы':value});

function collectCableCardEvidence(detail, legacyDisplay) {
  const found = new Map();
  const add = (statement, source, markingFacts) => {
    const phrase = typeof statement === 'string' && statement.trim().replace(/[.!]$/u,'');
    for (const [label,value] of Object.entries({ ...facts.get(phrase), ...markingFacts })) {
      if (!found.has(label)) found.set(label,[]);
      found.get(label).push({ value, source, statement });
    }
  };
  const decoded = detail.designationDecoded;
  if (!legacyDisplay) {
    const declared = { circular: 'Круглая', sector: 'Секторная' };
    const structured = declared[detail.visualCharacteristics?.conductorShape ?? detail.conductorShape];
    if (structured) add(structured, 'catalog-structured', { 'Форма токопроводящей жилы': structured });
    for (const [field, label] of [
      ['shield', 'Экранированный'], ['armor', 'Бронированный'], ['hasOuterJacket', 'Наружная оболочка'],
    ]) {
      const value = detail.visualCharacteristics?.[field];
      if (typeof value === 'boolean' && detail.specs?.[label] == null)
        add(field, 'catalog-structured', { [label]: value ? 'Да' : 'Нет' });
    }
    const sourceName = (detail.sourceName ?? detail.name ?? '').trim();
    // Bare КПС is only scoped here to a complete, reviewed FR marking.
    if (detail.markFamily === 'КПС' && decoded?.status === 'reviewed' &&
        /^КПС\s+\d/iu.test(sourceName) &&
        (detail.attributes ?? []).every(value => /^нг\(А\)-FR(?:LS|HF)(?:-LTx)?$/iu.test(value)) &&
        (detail.attributes ?? []).some(fireExecution))
      add(sourceName, 'https://spetskabel.ru/products/kpsng/', { 'Экранированный': 'Нет' });
    for (const token of decoded?.tokens ?? []) {
      if (/^(?:Э|ЭФ|ЭМ)$/iu.test(token.code) && /^Экран(?:\s|$)/u.test(token.text))
        add(token.text, 'catalog-designation', { 'Экранированный': 'Да' });
    }
    for (const code of new Set([...(detail.attributes ?? []), ...(decoded?.tokens ?? []).map(token => token.code)])) {
      const marked = /^[ом]к$/iu.test(code) ? 'Круглая' : /^[ом]с$/iu.test(code) ? 'Секторная' : null;
      if (marked) add(code, 'catalog-designation', { 'Форма токопроводящей жилы': marked });
    }
  }
  if (!decoded?.warnings?.length && !decoded?.unknown?.length) {
    for (const [index,token] of (decoded?.tokens ?? []).entries())
      add(token.text, 'designationDecoded.tokens['+index+']');
  }
  const fillingTokens = (decoded?.tokens ?? []).filter(({ code }) => /^з$/iu.test(code));
  const fillingMark = fillingTokens.find(({ text }) => /заполн/iu.test(text));
  if (!legacyDisplay && (fillingMark || (!fillingTokens.length && detail.attributes?.some(value => /^з$/iu.test(value)))))
    add(fillingMark?.text ?? 'з', 'catalog-designation', {
      'Заполнение сердечника': 'Предусмотрено',
      'Расположение заполнения': 'Между изолированными жилами',
    });
  const construction = detail.catalogContent?.construction;
  if (typeof construction === 'string')
    for (const statement of construction.split(/(?<=\.)\s+(?=[А-ЯЁ])/u)) add(statement, 'catalogContent.construction');
  return found;
}
