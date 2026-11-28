import { deriveCableCoreGeometry } from './cableCoreGeometry.js';
import { deriveOuterSheathGeometry } from './cableOuterSheathGeometry.js';
import historicalRules from '../../data/cableTechnicalConstructionRules.json' with { type: 'json' };
import screenVisualStandard from '../../data/cableScreenVisualStandard.json' with { type: 'json' };
/** Construction contract is independent of the style PNG. No inferred filler layers. */
export const TECHNICAL_REQUEST_VERSION = 'construction-contract-4';
export const visibleCableSpecialElements = profile =>
  (profile.specialElements || []).filter(element => element !== 'drain-wire');
export const visibleCableScreenType = type => type === 'overall-foil-with-drain' ? 'overall-foil' : type;

// Older approved Transcab groups stored the catalog assumptions alongside the
// corrected render. Resolve the actual construction without changing archive hashes.
export function resolveTranscabWireProfile(profile) {
  if (profile?.family !== 'нпп' || profile.cores !== 1 ||
      profile.technicalConstruction?.transcabUnscreened !== true) return profile;
  const { markingColors, ...wire } = profile;
  const schematicAssumptions = { ...wire.schematicAssumptions };
  for (const label of ['Наружная оболочка', 'Экранированный', 'Расположение экрана'])
    delete schematicAssumptions[label];
  return { ...wire, conductorConstruction: 'stranded', conductorFinish: 'tinned',
    hasOuterJacket: false, outerJacket: null, shield: false, shieldType: null,
    coreColors: [wire.outerJacket ?? wire.coreColors[0]], visualizationType: 'SIMPLE',
    schematicAssumptions,
    technicalConstruction: { ...wire.technicalConstruction,
      insulationMaterial: 'halogen-free thermoplastic insulation', outerMaterial: null,
      screen: false, screenType: null, screenPlacement: null } };
}

export function buildCableTechnicalProfile(p, { visualGrouping = false, geometryRequirements, outerSheathGeometry = deriveOuterSheathGeometry(p) } = {}) {
  const fail = (s) => {
    throw Error('NEEDS_REVIEW: ' + s);
  };
  if (
    !p ||
    !Number.isInteger(p.cores) ||
    p.cores < 1 ||
    p.coreColors?.length !== p.cores
  )
    fail('exact cores/colors required');
  if (
    !['copper', 'aluminium', 'steel'].includes(p.conductorMaterial) ||
    (!['solid', 'stranded'].includes(p.conductorConstruction) &&
      !(visualGrouping && p.conductorConstruction === 'unknown'))
  )
    fail('unknown conductor');
  if (
    typeof p.armor !== 'boolean' ||
    typeof p.shield !== 'boolean' ||
    !Array.isArray(p.specialElements)
  )
    fail('unknown construction flags');
  if ((!p.armor && p.armorType) || (!p.shield && p.shieldType))
    fail('conflicting layer flags');
  if (p.armor && !['steel-tapes', 'steel-wires', 'aluminium-wires', 'corrugated-steel-tape'].includes(p.armorType) &&
      !(p.armorType === 'schematic-armor' && p.schematicAssumptions?.['Тип брони']))
    fail('unknown armor');
  if (
    visibleCableSpecialElements(p).some(
      (element) => !['fire-barrier', 'twisted-insulated-cores'].includes(element)
    )
  )
    fail('unknown special layer');
  const groupSize = p.pairedGroupSize ?? 1;
  if (![1, 2, 3, 4].includes(groupSize) || p.cores % groupSize !== 0)
    fail('group size does not divide the exact insulated core count');
  const mixed = p.conductorConstruction !== 'unknown' && p.coreLayout?.sectionGroups
    ? geometryRequirements ?? deriveCableCoreGeometry(p) : null;
  if (mixed?.status === 'NEEDS_REVIEW') fail(mixed.reason);
  const diameters = mixed?.metalDiameterGroups.flatMap(group =>
    Array(group.count).fill(group.relativeDiameter));
  const supplied = p.technicalConstruction;
  const catalogStrict = supplied?.source === 'catalog-construction-1';
  // Legacy rules only interpret archived profiles. A catalog profile supplies every layer.
  const explicit = supplied || historicalRules.families[p.family];
  const fire = p.specialElements.includes('fire-barrier');
  if ((fire || /frls/i.test(p.family || '')) && !explicit)
    fail('manufacturer fire barrier documentation required');
  if (
    explicit &&
    (!explicit.source ||
      typeof explicit.fireBarrier !== 'boolean' ||
      typeof explicit.screen !== 'boolean' ||
      typeof explicit.armor !== 'boolean')
  )
    fail('unconfirmed technical construction');
  if (
    explicit &&
    (explicit.armor !== p.armor ||
      explicit.screen !== p.shield ||
      explicit.fireBarrier !== fire)
  )
    fail('technical construction conflicts with profile flags');
  if (
    explicit?.fireBarrier &&
    (explicit.fireBarrierMaterial !== 'mica-containing-tapes' ||
      explicit.fireBarrierPlacement !==
        'around-each-conductor-under-individual-insulation')
  )
    fail('unsupported or unknown fire barrier material/placement');
  const innerMaterial = explicit?.innerSheath;
  if (
    innerMaterial != null &&
    innerMaterial !== false &&
    (typeof innerMaterial !== 'string' || !innerMaterial.trim())
  )
    fail('inner sheath material requires documentation');
  const innerSheath = {
    status: innerMaterial === false ? 'absent' : innerMaterial || (catalogStrict && explicit.innerSheathPresent === true) ? 'present' : 'unknown',
    material: innerMaterial || null,
  };

  const interstitialFilling = explicit?.interstitialFilling ?? { status: 'unknown' };
  if (
    !['present', 'absent', 'unknown'].includes(interstitialFilling.status) ||
    (interstitialFilling.status === 'present' &&
      (p.cores < 2 ||
        ((!catalogStrict || interstitialFilling.material != null) &&
          (typeof interstitialFilling.material !== 'string' || !interstitialFilling.material.trim())) ||
        typeof interstitialFilling.placement !== 'string' ||
        !interstitialFilling.placement.trim()))
  )
    fail('interstitial filling requires documented material and placement');
  if (
    interstitialFilling.status !== 'present' &&
    (interstitialFilling.material || interstitialFilling.placement)
  )
    fail('conflicting interstitial filling details');

  const outerSheath = {
    status: p.hasOuterJacket === true ? 'present' : p.hasOuterJacket === false ? 'absent' : 'unknown',
    appearance: p.hasOuterJacket === true ? p.outerJacket || 'catalog polymer' : null,
  };

  // Screen presence remains technical. Appearance is a universal symbolic convention.
  // Actual screen type may be unknown; do not fabricate a manufacturer specification.
  const screenType = visibleCableScreenType(explicit?.screenType || p.shieldType || null);
  const screenAppearance = screenVisualStandard.appearance;
  const layers = outerSheath.status === 'present'
    ? [
        {
          role: 'outer-jacket',
          scope: 'overall',
          appearance: outerSheath.appearance,
          ...(explicit?.outerMaterial != null || catalogStrict ? { material: explicit.outerMaterial ?? null } : {}),
        },
      ]
    : [];
  if (p.armor)
    layers.push({
      role: 'armor',
      function: 'mechanical-protection',
      scope: 'overall',
      type: p.armorType,
      appearance:
        p.armorType === 'steel-tapes'
          ? 'overlapping steel armor tapes'
          : p.armorType === 'steel-wires' ? 'a continuous helical lay of distinct round galvanized steel armor wires; show parallel ridges and round wire ends at the cut, never broad overlapping tapes' :
            p.armorType === 'aluminium-wires' ? 'one helical layer of distinct round aluminium wires with visible round ends' :
            p.armorType === 'corrugated-steel-tape' ? 'one corrugated steel tape armor band' :
            'neutral mechanical protection band without wire or tape details',
    });
  if (explicit?.armorBedding) layers.push({ role: 'armor-bedding', scope: 'overall', material: explicit.armorBedding });
  if (explicit?.metalSheath) layers.push({
    role: 'metal-sheath',
    scope: 'overall',
    material: explicit.metalSheath,
    appearance: 'continuous smooth ' + (explicit.metalSheath === 'lead' ? 'muted grey lead' : 'satin silver aluminium') +
      ' sleeve with a moderately thick cut edge, visibly thicker than a foil screen. Show a separate exposed axial step. No braid, spiral overlap, or armour texture on this sleeve.',
  });
  const screenPlacement = catalogStrict ? explicit.screenPlacement : screenVisualStandard.placement;
  const individualScreen = ['each-pair', 'overall-and-each-pair'].includes(screenPlacement);
  if (p.shield && !['each-pair', 'each-core', 'selected-core'].includes(screenPlacement))
    layers.push({
      role: 'screen', scope: 'overall', type: screenType, appearance: screenAppearance,
      visualType: screenVisualStandard.visualType, materialClaim: false,
      placement: screenPlacement, function: 'electromagnetic-screening',
    });
  if (explicit?.paperBelt) layers.push({ role: 'paper-belt-insulation', scope: 'overall-inside-metal-sheath', material: 'impregnated paper' });
  if (explicit?.centralStrengthMember) layers.push({ role: 'support-messenger', scope: 'central', appearance: explicit.centralStrengthMember, function: 'mechanical-support' });
  if (explicit?.supportMessenger) layers.push({ role: 'support-messenger', scope: 'external', appearance: explicit.supportMessenger, function: 'mechanical-support' });
  if (innerSheath.status === 'present')
    layers.push({
      role: 'inner-sheath',
      scope: explicit?.innerSheathOverScreen ? 'overall-over-screen' : 'overall-under-screen-if-present',
      material: innerSheath.material,
      appearance:
        'ordinary non-metallic polymer inner sheath; neither screen nor armor',
    });
  if (explicit?.innerSheathOverScreen && layers.at(-2)?.role === 'screen') {
    const inner = layers.pop();
    layers.splice(layers.length - 1, 0, inner);
  }
  if (interstitialFilling.status === 'present')
    layers.push({
      role: 'interstitial-filling',
      scope: 'between-insulated-cores',
      material: interstitialFilling.material,
      placement: interstitialFilling.placement,
      ...(explicit?.integratedFilling && { connectedTo: 'inner-sheath' }),
    });
  const separator = explicit?.separator || null;
  if (separator)
    layers.push({
      role: 'separator',
      scope: 'documented-interface-only',
      appearance: separator,
    });
  if (p.shield && screenPlacement === 'over-armor') {
    const screen = layers.splice(layers.findIndex(layer => layer.role === 'screen'), 1)[0];
    const separatorIndex = layers.findIndex(layer => layer.role === 'separator');
    const protection = separatorIndex === -1 ? [] : layers.splice(separatorIndex, 1);
    layers.splice(layers.findIndex(layer => layer.role === 'armor'), 0, screen, ...protection);
  }
  if (p.shield && individualScreen)
    layers.push({ role: 'individual-screen', scope: 'each-pair', type: screenType,
      appearance: screenAppearance, visualType: screenVisualStandard.visualType,
      materialClaim: false, placement: 'around-each-insulated-pair', function: 'electromagnetic-screening' });
  if (p.shield && screenPlacement === 'selected-core')
    layers.push({ role: 'screen', scope: 'selected-core', type: screenType, appearance: screenAppearance,
      visualType: screenVisualStandard.visualType, materialClaim: false,
      placement: explicit.selectedScreenPlacement, function: 'electromagnetic-screening' });
  if (explicit?.metallicCoreScreens) layers.push({ role: 'screen', scope: 'each-core', type: screenType,
    appearance: screenAppearance, function: 'electromagnetic-screening' });
  if (explicit?.semiconductingScreens)
    layers.push({ role: 'outer-semiconducting-screen', scope: 'around-individual-insulation',
      appearance: 'thin dark semiconducting polymer, one distinct axial step' });
  if (!explicit?.bareConductor) layers.push({ role: 'individual-insulation', scope: 'each-core',
    ...(explicit?.insulationMaterial != null ? { material: explicit.insulationMaterial } : {}) });
  if (explicit?.insulationUnderlay)
    layers.push({ role: 'inner-insulation', scope: 'directly-over-conductor', material: explicit.insulationUnderlay,
      appearance: 'distinct short axial step between bare conductor and outer insulation' });
  if (explicit?.semiconductingScreens)
    layers.push({ role: 'inner-semiconducting-screen', scope: 'around-conductor-under-individual-insulation',
      appearance: 'thin dark semiconducting polymer, directly on the conductor, one distinct axial step' });
  if (fire)
    layers.push({
      role: 'fire-barrier',
      scope: 'each-core-under-individual-insulation',
      appearance:
        'thin pale non-metallic mica wrapping, NOT silver armor tapes',
    });
  return {
    version: TECHNICAL_REQUEST_VERSION,
    outerSheathGeometry,
    family: p.family,
    ...(p.coaxial && { coaxial: true }),
    ...(p.schematicAssumptions && { unconfirmedRenderingAssumptions: p.schematicAssumptions }),
    ...(explicit?.bareConductor && { bareConductor: true }),
    insulatedCoreCount: explicit?.bareConductor ? 0 : p.cores,
    coreMetalEndCount: p.cores,
    ...(p.markingColors?.length && { markingColorsWithUnspecifiedPlacement: p.markingColors }),
    ...(groupSize > 1 && { groups: { count: p.cores / groupSize, coresPerGroup: groupSize } }),
    conductorMaterial: p.conductorMaterial,
    ...(p.conductorFinish && { conductorFinish: p.conductorFinish }),
    ...(explicit?.screenSubLayers?.length && { screenSubLayers: explicit.screenSubLayers }),
    ...(explicit?.coreMaterials && { coreMaterials: explicit.coreMaterials }),
    ...(explicit?.conductorDetail && { conductorDetail: explicit.conductorDetail }),
    conductorConstruction: p.conductorConstruction,
    conductorShape: p.conductorShape ?? null,
    armor: { present: p.armor, type: p.armorType || null },
    screen: { present: p.shield, type: screenType },
    screenVisualStandard: p.shield ? screenVisualStandard : null,
    screenType,
    ...(individualScreen && { individualScreen: true }),
    screenFunction: p.shield ? 'electromagnetic-screening' : null,
    armorFunction: p.armor ? 'mechanical-protection' : null,
    screenRendering: p.shield ? screenAppearance : null,
    armorType: p.armorType || null,
    fireBarrierMaterial: fire ? explicit.fireBarrierMaterial : null,
    fireBarrierPlacement: fire ? explicit.fireBarrierPlacement : null,
    layerOrder: 'outside-to-conductor; interstitial filler occupies spaces, not a concentric envelope',
    constructionSource: explicit?.source || null,
    constructionEvidence: catalogStrict ? null : p.shield && p.family === 'vvgng-a-ls'
      ? historicalRules.referenceEvidence.screenedVvgLs
      : p.family === 'vvgng-a-frls' && !supplied ? historicalRules.referenceEvidence.frls : null,
    constructionBasis: explicit?.basis || null,
    fireBarrier: fire,
    ...(explicit?.fireBarrierStatus && { fireBarrierStatus: explicit.fireBarrierStatus }),
    ...(explicit?.separatorStatus && { separatorStatus: explicit.separatorStatus }),
    layers,
    layerRoleCount: layers.length,
    layerCountScope:
      'role count; each-core roles repeat on every core; not a count of manufacturing tape wraps',
    cores: p.coreColors.map((color, i) => ({
      id: i + 1,
      color,
      ...(p.cores === 1 && p.coreInsulationStripe && { insulationStripe: p.coreInsulationStripe }),
      ...(p.cores === 1 && p.coreInsulationSecondColor && { secondInsulationColor: p.coreInsulationSecondColor }),
      metalEndId: i + 1,
      metalEndCount: 1,
      ...(p.conductorConstruction !== 'unknown' && !mixed?.qualitative && { relativeDiameter: diameters?.[i] ?? 1 }),
      ...(groupSize > 1 && { group: Math.floor(i / groupSize) + 1 }),
    })),
    innerSheath,
    separator,
    interstitialFilling,
    ...(explicit?.integratedFilling && { integratedFilling: true }),
    outerSheath,
    verification: {
      status: 'NEEDS_REVIEW',
      pixelVerification: 'NOT_AUTOMATED',
      insulatedCoreCount: null,
      coreMetalEndCount: null,
      additionalConductorCount: null,
      layerRoles: null,
    },
  };
}
function sheathAndFillingPrompt(t) {
  const filling = {
    present: 'Show only the documented filling material in its documented placement and extent. Keep the individual insulation outlines readable. Do not turn interstitial material into a continuous sheath or a separate envelope.',
    absent: 'Interstitial filling is confirmed absent. Show individually separated insulated core outlines with no material drawn between them. Do not invent gaps or an annular void at the sheath.',
    unknown: 'Interstitial filling is undocumented. Do not depict filling or assert empty cavities. Keep core outlines readable and leave the undocumented interface visually unexposed. If it must be shown, obtain manufacturer documentation before generation.',
  }[t.interstitialFilling.status];
  const fillingBoundary = t.interstitialFilling.status === 'present' && t.outerSheath.status === 'present'
    ? 'FILLER MASK: reconstruct the projected inner edge of the outer jacket cut, including its hidden left/front arc behind the protruding cores. Render filler only on the jacket cut plane and only inside that closed contour. The protruding cores occlude the filler. Every gap on the tip side of the projected front arc must be transparent, even if it lies between two cores or is completely surrounded by their silhouettes. Treat each small slit independently. No grey bridge, sliver, patch, or filler sleeve may cross the projected arc. If the boundary is ambiguous in a narrow gap, leave that gap transparent. Make the filler readable through shading and contrast inside the contour. Do not draw the guide contour.'
    : '';
  const innerSheath = t.innerSheath.status === 'present'
    ? 'Show the documented inner sheath as its own polymer envelope, without extending it into the core interstices unless the filling contract specifically documents that construction.'
    : 'Do not draw a separate inner sheath, backing sleeve, or extra polymer envelope.';
  const relation = t.integratedFilling
    ? 'The documented inner sheath fills the interstices as one continuous extrusion. Do not depict a separate filler ring.'
    : 'The inner sheath, interstitial filling and outer sheath are independent.';
  const outerSheath = t.outerSheath.status === 'present'
    ? 'Show the documented outer sheath as the exterior envelope. If its material is unknown, use an illustrative polymer surface; preserve the outer sheath colour specified by the contract.'
    : 'Do not add an outer sheath.';
  const innerExposure = t.innerSheath.status === 'present'
    ? (t.armor.present
      ? 'MANDATORY AXIAL EXPOSURE: the existing inner polymer sheath on the core side of the armor must project toward the exposed cores by 50–65% of the exposed armor length (target 60%).'
      : t.screen.present
        ? 'MANDATORY AXIAL EXPOSURE: the existing inner polymer sheath on the core side of the screen must project toward the exposed cores by 90–110% of the exposed screen length (target 100%).'
        : '')
    : '';
  const exposureMeasurement = innerExposure
    ? 'Measure exposed lengths along the cable axis between successive cut planes, not radial thickness or perspective height. The inner sheath must be a clearly visible axial polymer step, never a thin end ring or lip. These ratios override shorter stripping in reference images. With both armor and screen, use the armor ratio for the sheath under armor and the screen ratio for a separately documented sheath under the screen. Keep the specified layer order, colours, core count and complete metal tips. Redistribute the cut planes and reduce overall scale if needed to fit the existing canvas. Apply only to existing contract-listed polymer sheaths; do not invent a layer.'
    : '';
  return [relation, innerSheath, filling, fillingBoundary, outerSheath, innerExposure, exposureMeasurement].filter(Boolean).join(' ');
}

export function technicalProfilePrompt(t, { compact = false } = {}) {
  if (t.bareConductor) return 'One completely bare ' + t.conductorMaterial + ' conductor from cut face to right frame edge. Show ' +
    t.conductorDetail + '. Zero insulation, jacket, screen, armor or coatings. Transfer only the protected camera and surface lighting.';
  const { cores, verification: _verification, ...construction } = t;
  const first = cores[0];
  const uniform = first && cores.every(core => core.color === first.color &&
    core.relativeDiameter === first.relativeDiameter &&
    !core.insulationStripe && !core.secondInsulationColor);
  const coreSpecification = uniform
    ? { count: cores.length, insulationColor: first.color, relativeDiameter: first.relativeDiameter }
    : cores.map(({ color, relativeDiameter, insulationStripe, secondInsulationColor }) => ({
      color, relativeDiameter, insulationStripe, secondInsulationColor,
    }));
  const palette = compact
    ? 'use the listed core colours in order, or the common colour for every core'
    : `each core insulation colour by index is ${JSON.stringify(cores.map(core => ({ id: core.id, colour: core.color })))}`;
  const colourInstructions = `TARGET COLOURS ARE MANDATORY: ${palette}. Outer sheath colour: ${t.outerSheath.appearance ?? 'not present'}. Bare conductor metal: ${t.coreMaterials ? t.coreMaterials.map((material, index) => 'core ' + (index + 1) + ': ' + material).join(', ') : t.conductorMaterial === 'copper' ? t.conductorFinish === 'tinned' ? 'documented tinned copper, with copper visible in its cut face' : t.conductorFinish === 'silver-plated' ? 'silver-plated copper, with a silver surface on every exposed strand' : 'warm reddish copper, never silver or aluminium' : t.conductorMaterial === 'steel' ? 'cool grey steel, never copper or aluminium' : 'silvery aluminium, never copper'}. Reference colours never override these target colours. Do not turn a coloured core palette into uniform grey insulation.`;
  return `PROTECTED STYLE INPUT 1 ONLY: the first PNG supplies camera, scale, outer framing, lighting and render quality. Do not transfer its internal geometry. Rebuild the target core assembly from the construction contract. If a compatible geometry input is explicitly identified below, use it for the spatial arrangement only. Do not mechanically add or remove a reference wire. Technical contract overrides reference anatomy and colours. ${colourInstructions} EXACTLY ${t.insulatedCoreCount} insulated cores and EXACTLY ${t.coreMetalEndCount} corresponding exposed core ends. ${t.groups ? `Arrange exactly ${t.groups.count} separate bundles of ${t.groups.coresPerGroup} insulated cores each. Keep groups legible and every individual core end visible. Do not add group wraps or individual screens unless listed in the contract.` : ''} ${t.coaxial ? 'The single centre conductor and its dielectric are concentric with the outer screen. Never depict the screen as an extra core.' : ''} One-to-one numbered core/end mapping; every end must be individually visible and centered in its own insulation. No extra core, hidden stub, duplicate end, cap or dummy cylinder. ${t.conductorFinish === 'tinned' ? 'Render a thin silver-grey tin coating along the exposed copper surfaces. On the flat cut face, show warm reddish copper, with individually visible copper strand cross-sections when stranded. Keep the coating on the lateral surfaces.' : ''} ${t.armor.present ? 'Use ONLY the specified armor.' : 'ABSOLUTELY NO ARMOR: no overlapping steel tapes, no steel wires, even if visible in reference.'} ${t.screen.present ? 'SCREEN serves electromagnetic shielding; ARMOR serves mechanical protection. UNIVERSAL SYMBOLIC SCREEN: render each explicitly listed screen as a single thin flexible SILVER metallic foil-like layer with a fine clearly legible CROSSHATCH MESH texture of crossing lines. Combine delicate continuous foil with fine woven-wire-like texture. The mesh must be visible, never coarse. Silver like aluminium or tinned copper is a VISUAL CONVENTION, not the actual manufacturer material. Technical screen type/material in metadata MUST NOT override this visual convention. No copper-coloured screen, no thick spiral tape, broad strips, raised armor seams or rigid cylinder. Follow the layer scopes in the contract. Keep any documented armor physically separate from shielding. Keep core metal materials, colors, mica barriers, count, scale and composition unchanged. Never infer screen or armor from the style PNG.' : 'NO SCREEN.'} ${t.fireBarrier ? 'MANDATORY VISIBLE MICA STRIPPING STEP on EVERY core: bare metal tip -> short exposed thin pale mica-containing tape winding directly around metal -> colored insulation. Render a short axially exposed segment of actual fine tape texture between bare metal and insulation, not merely a flat pale end ring. Keep overall stripping length and scale; distribute this short step within that length. Mica is under insulation, never a common outer silver sleeve, armor or screen.' : ['unknown', 'present-not-exposed'].includes(t.fireBarrierStatus) ? 'Fire barrier construction is unresolved; keep the interface covered and do not expose or invent a barrier layer.' : 'NO fire barrier.'} Never depict internal screen drain or contact wires. Do not add a loose metallic wire beside the screen. Preserve the screen itself, all main conductors, armor and any specified independent structural elements. Expose the documented layers in their listed order, with a distinct axial exposure for every documented internal layer. Keep each step visible before the next cut toward the bare ends. ${t.screenSubLayers ? 'The overall screening assembly has two separately exposed sublayers: ' + t.screenSubLayers.join(' then ') + '.' : 'A screen is one thin flexible layer per declared scope, with no overlapping armor-like flaps.'} Visible layers are an exhaustive allowlist with no extra steps: ${t.layers.map(layer => layer.role).join(', ')}. ${t.separator ? 'Show only the documented separator at its specified interface.' : 'Do not draw a visible separator.'} Unknown entries are metadata only; do not expose an unknown interface as a separate layer. ${sheathAndFillingPrompt(t)} ${t.family === 'vvg' && t.outerSheath.status === 'present' && t.innerSheath.status !== 'present' && t.interstitialFilling.status !== 'present' ? 'Ordinary VVG: individual PVC insulation and one continuous common PVC jacket. At the cut edge show only one common polymer ring. Do not render a second envelope, free tube or conspicuous annular cavity.' : ''} Preserve overall reference envelope and scale while rebuilding internal geometry. Construction contract: ${JSON.stringify(compact ? { ...construction, cores: coreSpecification } : t)}. ${compact
    ? 'Array order identifies the cores. For grouped cores, consecutive entries form each group. Each core has one matching end.'
    : 'Before rendering verify a bijection of all insulated cores and their metal ends; after rendering the result still requires independent pixel/manual verification.'}`;
}

import layerContactRule from '../../data/cableLayerContactRules.json' with { type: 'json' };
export function deriveLayerContactRule(p, technicalProfile){
 const c=p.technicalConstruction||{};
 const innerSheath = technicalProfile?.innerSheath.status === 'present' || c.innerSheath;
 const filling = (technicalProfile?.interstitialFilling ?? c.interstitialFilling)?.status === 'present';
 const special=innerSheath||filling||p.filler||c.filler||c.separator||c.metalSheath||c.intentionalVoid||p.shield||p.armor||p.specialElements?.length;
 const confirmed=(c.source!=='catalog-construction-1'&&p.cores===1&&layerContactRule.confirmedSingleCoreFamilies.includes(p.family))||c.directJacketInsulationContact===true;
 return {...layerContactRule,mode:p.hasOuterJacket===true&&!special&&confirmed?'CONFIRMED_DIRECT_CONTACT':'PRESERVE_DOCUMENTED_INTERFACES_NO_ASSUMPTION',status:'MANUAL_REVIEW_REQUIRED'};
}
export function layerContactPrompt(r){return `LAYER CONTACT RULE ${r.version}: ${r.mode==='CONFIRMED_DIRECT_CONTACT'?r.directContact:'Preserve actual documented layer interfaces. Do not assume adjacent contact or invent an air gap for unspecified constructions.'} ${r.exceptions} ${r.verification}`;}
