import { cableFamilyScope, cableFireExecution } from './cableVisualClassification.js';
import { createHash } from 'node:crypto';
import { buildCableTechnicalProfile, resolveTranscabWireProfile, deriveLayerContactRule, visibleCableSpecialElements } from './cableTechnicalProfile.js';

export const CABLE_CATALOG_REUSE = 'cable-construction-2';
export const CABLE_SCHEMATIC_REUSE = 'cable-schematic-1';
const polymerRoles = new Set(['outer-jacket', 'individual-insulation', 'inner-sheath', 'interstitial-filling']);

export function cableSchematicSignature(profile, options) {
  const { planning = false, visualGroup = false, legacy = false, exactProportions = false, historicalDrain = false } = options ?? {};
  const unknownExecution = profile?.conductorConstruction === 'unknown';
  if ((unknownExecution && !visualGroup) || (!planning && profile?.schematicAssumptions) || !profile?.visualizationType || !profile.conductorShape || profile.unresolvedModifiers?.length ||
      profile.unresolvedFamilySuffix || (profile.coreLayout && !profile.coreLayout.sectionGroups) || (!visualGroup && profile.sectionKey != null))
    return null;
  try {
    const contract = buildCableTechnicalProfile(profile, { visualGrouping: visualGroup });
    if (contract.outerSheathGeometry === 'UNKNOWN') return null;
    const groups = profile.coreLayout?.sectionGroups;
    const comparableSections = !legacy && groups?.length > 1 && !profile.coreLayout.qualitative &&
      groups.every(group => (group.conductorShape ?? profile.conductorShape) === 'circular' &&
        (group.conductorConstruction ?? profile.conductorConstruction) === profile.conductorConstruction);
    const largestSection = comparableSections || (exactProportions && groups?.length > 1 &&
      groups.every(group => Number.isFinite(group.section) && group.section > 0))
      ? Math.max(...groups.map(group => group.section)) : 0;
    return JSON.stringify([
      ...(visualGroup ? [] : [profile.visualizationType]), contract.outerSheathGeometry, profile.geometry, profile.cores,
      ...(profile.coaxial ? ['coaxial'] : []),
      profile.conductorMaterial, ...(visualGroup && legacy ? [] : [profile.conductorConstruction]), profile.conductorShape,
      ...(profile.conductorFinish ? [profile.conductorFinish] : []),
      ...(profile.pairedGroupSize || profile.coreLayout ? [profile.pairedGroupSize ?? null, (visualGroup && profile.coreLayout?.sectionGroups
        ? groups.map(({count,role,section,conductorShape,conductorConstruction}) => ({
          count, role, conductorShape: legacy ? conductorShape : conductorShape ?? profile.conductorShape,
          ...(!legacy && {conductorConstruction: conductorConstruction ?? profile.conductorConstruction}),
          // Preserve visibly reduced conductors without comparing nominal sizes.
          ...(largestSection && exactProportions && (comparableSections
            ? { metalDiameterRatio: Number(Math.sqrt(section / largestSection).toFixed(8)) }
            : { areaRatio: Number((section / largestSection).toFixed(8)) })),
          ...(largestSection && !exactProportions && section / largestSection <= 0.36 && { visiblyReduced: true }),
        }))
        : profile.coreLayout ?? null)] : []),
      exactProportions && contract.outerSheathGeometry === 'NO_COMMON_SHEATH' ? 'none' : profile.outerJacket ?? null,
      profile.coreColors,
      ...(profile.coreInsulationStripe ? [{ coreInsulationStripe: profile.coreInsulationStripe }] : []),
      ...(profile.coreInsulationSecondColor ? [{ coreInsulationSecondColor: profile.coreInsulationSecondColor }] : []),
      ...(profile.markingColors?.length ? [{ markingColors: profile.markingColors }] : []),
      (historicalDrain ? [...profile.specialElements] : visibleCableSpecialElements(profile)).sort(),
      contract.armor.type, contract.screenVisualStandard?.version ?? null,
      // Reserved slot in persisted construction keys.
      historicalDrain && (profile.technicalConstruction ? profile.technicalConstruction.drainWire :
        profile.shield && profile.specialElements.includes('drain-wire'))
        ? [{ role: 'screen-drain', count: 1, insulated: false }] : [],
      contract.fireBarrierMaterial, contract.fireBarrierPlacement,
      contract.layers.map(({ role, scope, type, material, placement, appearance, connectedTo }) => [
        role, scope, polymerRoles.has(role) ? null : material ?? null,
        role === 'screen' || role === 'individual-screen' ? null : type ?? null,
        (planning || visualGroup) && role === 'screen' && scope === 'overall' &&
          ['under-outer-jacket', contract.screenVisualStandard?.placement].includes(placement)
          ? 'under-outer-jacket' : placement ?? null, role === 'separator' ? appearance : null, ...(connectedTo ? [connectedTo] : []),
      ]),
      deriveLayerContactRule(profile, contract).mode,
    ]);
  } catch {
    return null;
  }
}

/** Catalogue illustrations distinguish visible anatomy, not manufacturing tolerances. */
function illustrationSignature(profile, { historicalDiameterBuckets = false, historicalMarkingColors = false } = {}) {
  profile = resolveTranscabWireProfile(profile);
  if (!profile?.cores || !profile.conductorShape || !profile.visualizationType) return null;
  try {
    const contract = buildCableTechnicalProfile(profile, { visualGrouping: true });
    const c = profile.technicalConstruction ?? {};
    const family = (profile.family ?? '').toLowerCase();
    const material = String(c.insulationMaterial ?? '').toLowerCase();
    const covering = String(c.outerMaterial ?? '').toLowerCase();
    const surface = profile.illustrationCovering ?? (/эмал/u.test(material) || /^пэтв/u.test(family) ? 'enamel'
      : /лакирован.*опл[её]тк/u.test(covering) || /^бпвл/u.test(family) ? 'lacquered-textile-braid'
      : /стекл|слюд|волок|бумаг|резин.*ткан/u.test(material + ' ' + covering) ? material + '|' + covering
      : /^(?:ркгм|мгтф|мгтфэ|ргкм|пало|псал|пэв|пэл|пэт|бпдо|птл)/u.test(family) ? cableFamilyScope(family)
      : /(?:оптичес|оптовол|^ок|^rg|^рк-|^lmr|греющ|нагрев|^пнсв|^сип|^асб|^ааб|^ааш|^сбл)/u.test(family) ? cableFamilyScope(family)
      : null);
    const hue = value => String(value ?? '').toLowerCase().trim()
      .replace(/^(?:light|dark|neutral)[ -]+/u, '')
      .replace(/^(?:светло|т[её]мно)[ -]+/u, '')
      .replace(/gray/gu, 'grey').replace(/sky-blue|cyan/gu, 'blue');
    const colors = profile.coreColors?.map(hue) ?? [];
    const jacket = profile.hasOuterJacket && surface !== 'enamel' ? hue(profile.outerJacket ?? 'black') : null;
    const marking = profile.markingColors?.map(hue).sort() ?? [];
    const repeatsJacket = !historicalMarkingColors && profile.outerJacket &&
      marking.length === 1 && marking[0] === jacket;
    const sections = profile.coreLayout?.sectionGroups;
    const largest = sections?.length ? Math.max(...sections.map(group => Number(group.section) || 0)) : 0;
    // Keep a single reduced circular core recognizable across nominal sizes.
    const singleReducedCore = !historicalDiameterBuckets &&
      (profile.cores >= 3 || (profile.cores === 2 && profile.coreLayout?.qualitative)) &&
      profile.conductorShape === 'circular' &&
      sections?.length === 2 &&
      sections.every(group => (group.conductorShape ?? profile.conductorShape) === 'circular' &&
        Number.isFinite(group.section) && group.section > 0) &&
      sections.some(group => group.count === profile.cores - 1 && group.section === largest) &&
      sections.some(group => group.count === 1 && group.section < largest);
    return JSON.stringify({
      version: 'catalog-illustration-1', cores: profile.cores,
      geometry: profile.geometry, conductorShape: profile.conductorShape,
      metal: profile.conductorMaterial, strands: profile.conductorConstruction,
      finish: profile.conductorFinish ?? null, surface,
      ...(profile.illustrationScope && { scope: profile.illustrationScope }),
      sheath: surface === 'enamel' ? false : profile.hasOuterJacket,
      jacket,
      colors: profile.pairedGroupSize || (singleReducedCore && profile.cores === 2)
        ? colors : colors.sort(),
      stripe: profile.coreInsulationStripe ? hue(profile.coreInsulationStripe) : null,
      secondColor: profile.coreInsulationSecondColor ? hue(profile.coreInsulationSecondColor) : null,
      marking: repeatsJacket ? [] : marking,
      pairs: profile.pairedGroupSize ?? null, coaxial: Boolean(profile.coaxial),
      sections: sections?.map(group => ({ count: group.count,
        shape: group.conductorShape ?? profile.conductorShape,
        strands: group.conductorConstruction ?? profile.conductorConstruction,
        diameter: singleReducedCore ? (group.section < largest ? 'reduced' : 'equal')
          : largest && group.section ? Math.sqrt(group.section / largest) >= 0.9 ? 'equal'
          : Math.sqrt(group.section / largest) >= 0.65 ? 'reduced' : 'small' : 'equal' })) ?? null,
      fire: contract.fireBarrier || /fr|фр/iu.test(family),
      armor: profile.armor ? profile.armorType : null,
      layers: contract.layers.filter(layer => surface !== 'enamel' || layer.role !== 'outer-jacket')
        .map(layer => [layer.role, layer.scope,
          layer.role === 'screen' && layer.scope === 'overall' ? 'overall' : layer.placement ?? null,
          layer.role === 'fire-barrier' ? contract.fireBarrierPlacement : layer.role === 'metal-sheath' ? layer.material : null]),
      special: visibleCableSpecialElements(profile).filter(element => element !== 'fire-barrier').sort(),
    });
  } catch { return null; }
}

/** Exact reuse keeps the persisted visual identity and complete profile. */
export function isExactCableImageReuseCompatible(classification, approval) {
  return classification.visualClassification === 'AUTO_APPROVED' &&
    classification.visualKey === approval.visualKey &&
    createHash('sha256').update(JSON.stringify(classification.visualProfile)).digest('hex') ===
      approval.profileHash;
}

/** Reference eligibility allows different multi-core counts. It grants no SKU binding. */
export function isCableReferenceCompatible(reference, target) {
  return !reference.schematicAssumptions && (reference.cores === 1) === (target.cores === 1) &&
    ['geometry', 'hasOuterJacket', 'conductorMaterial', 'conductorConstruction',
      'shield', 'armor'].every(key => reference[key] === target[key]) &&
    Boolean(reference.specialElements?.includes('fire-barrier')) ===
      Boolean(target.specialElements?.includes('fire-barrier'));
}

export function cableReferenceLayoutId(profile) {
  return cableFamilyScope(profile.family) === 'kvvg' && profile.cores === 5 &&
    profile.shield === false && profile.armor === false && !visibleCableSpecialElements(profile).length &&
    profile.geometry === 'round' && profile.hasOuterJacket === true &&
    profile.conductorShape === 'circular' && !profile.coreLayout && !profile.pairedGroupSize
    ? 'five-perimeter' : 'target-layout';
}

/** The historical branch reconstructs saved identities without adding limits to the current queue. */
export function cableVisibleConstructionKey(profile, options = {}) {
  const { planning = false, legacy = false, product, known, groupMember = false, historical = false } = options;
  if (!historical) return illustrationSignature(profile, options);
  const family = cableFamilyScope(profile?.family);
  if (!family) return null;
  const signature = cableSchematicSignature(profile, { planning, visualGroup: true, legacy, exactProportions: planning });
  if (!signature) return null;
  const layout = cableReferenceLayoutId(profile);
  if (!planning) return JSON.stringify([family, signature, layout]);

  const tokens = product?.designationDecoded?.tokens ?? [];
  const fire = cableFireExecution(product?.attributes, product?.mark, tokens.map(token => token.code), profile.family);
  if (fire === 'FRLS' && !profile.specialElements.includes('fire-barrier')) return null;
  const category = product?.catalogCategorySlug;
  const subcategory = product?.catalogSubcategorySlug;
  const text = tokens.map(token => token.text).join('\n');
  const unmodelledLayers = /бумажн\p{L}*\s+изоляц|маслопропитан|стекловолокн|стеклоопл|волокнист|металлическ\p{L}*\s+оболочк|герметизац|водоблокир|водонабуха|полупроводящ|поясн\p{L}*\s+изоляц|сталемед|омедн|биметалл|трос|несущ\p{L}*\s+элемент|стальн\p{L}*\s+(?:гофрированн\p{L}*\s+)?лент|опл[её]тк\p{L}*\s+из стальн/iu;
  const special = /optovolok|koaksial|obmotochn|nagrevateln|progrevochn|neizolirovann|termoelektrod|\bsip\b/iu.test(category + '/' + subcategory) ||
    profile.coaxial || product?.opticalFiberCoreDiameter > 0 || unmodelledLayers.test(text);
  const assumed = profile.schematicAssumptions ?? {};
  // A named, modelled topology can support a shared schematic. Generic
  // defaults for both the conductor and the exterior describe no such topology.
  const explicitPairs = profile.pairedGroupSize > 1 && !assumed['Экранированный'];
  const unsupported = (assumed['Материал жилы'] && !known?.conductorConstruction) || (!explicitPairs &&
    assumed['Наружная оболочка'] && assumed['Экранированный'] && assumed['Бронированный']);
  const contradicted = (profile.conductorConstruction === 'solid' && /многопроволочн|класс токопроводящей жилы [2-6]/iu.test(text)) ||
    (profile.conductorConstruction === 'stranded' && /однопроволочн/iu.test(text)) ||
    (!profile.conductorFinish && /(?<!не)луж[её]н\p{L}*\s+(?:токопроводящ\p{L}*\s+)?жил/iu.test(text)) ||
    (!profile.armor && /броня|бронированный/iu.test(text)) ||
    (profile.technicalConstruction?.interstitialFilling?.status !== 'present' && /гидрофобн\p{L}*\s+заполн|заполн\p{L}*\s+гидрофоб/iu.test(text)) ||
    /кольцев\p{L}*\s+маркировк|двойн\p{L}*\s+экран/iu.test(text);
  if (contradicted) return null;
  const documented = /^(?:[^.;\n]{0,26}\s)?(?:изоляци|оболочк|токопроводящ|экранирован|медн|алюминиев)/imu.test(text);
  const evidence = product?.designationDecoded?.constructionEvidence;
  const scope = special || assumed['Количество жил'] ? family : unsupported
    ? (documented && (!assumed['Наружная оболочка'] || /оболочк/iu.test(text)) && subcategory ||
      (evidence?.status === 'confirmed' && evidence.ruleId) || family) : null;
  return JSON.stringify([signature, layout, fire, ...(groupMember ? [] : [scope])]);
}

// The catalogue illustration key is shared across brands. Historical signatures
// remain available to read existing bindings, approvals and paid attempts.
export const CABLE_SHARED_VISUAL_REUSE = 'cable-shared-visible-construction-1';

export function cableSharedVisualKey(profile, { legacy = false, historical = false } = {}) {
  if (!historical) return illustrationSignature(profile);
  if (!['round', 'flat'].includes(profile?.geometry) ||
      profile.coreColors?.some(color => !color || /neutral|unknown|неизвест/iu.test(color))) return null;
  const signature = cableSchematicSignature(profile, { visualGroup: true, legacy });
  return signature ? JSON.stringify([signature, cableReferenceLayoutId(profile)]) : null;
}

export function cableReusableConstructionKey(profile, options = {}) {
  const { historicalDrain = false, historical = false } = options;
  if (!['solid', 'stranded'].includes(profile?.conductorConstruction)) return null;
  if (!historical && !historicalDrain) return illustrationSignature(profile, options);
  if (!['solid', 'stranded'].includes(profile?.conductorConstruction)) return null;
  const signature = cableSchematicSignature(profile, {
    visualGroup: true, exactProportions: true, planning: Boolean(profile.schematicAssumptions), historicalDrain,
  });
  if (!signature) return null;
  const local = profile.schematicAssumptions || profile.coreColors.some(color => !color || /neutral|unknown|неизвест/iu.test(color));
  const layout = cableReferenceLayoutId(profile);
  if (local) return JSON.stringify([cableFamilyScope(profile.family), signature, layout]);
  return JSON.stringify(['shared', JSON.stringify([signature, layout])]);
}
