import { cableCorrectionConstruction } from './cableCorrectionConstruction.js';
import { makeVisualIdentity } from './cableVisualClassification.js';
import { acquirePriceImportLock } from './importLock.js';
import { cableGroupReferenceChoices } from './cableGroupReferences.js';
import { cableReferenceLayoutId } from './cableReferenceCompatibility.js';
import { cableRegistryReview } from './cableReviewPolicy.js';
import familyVisualRules from '../../data/familyVisualRules.json' with { type: 'json' };
import classificationRules from '../../data/cableVisualClassificationRules.json' with { type: 'json' };
import { resolveFamilyVisualRule } from './familyVisualRules.js';
import { loadCableCatalogItem } from './cableCatalogProfile.js';
import { assertCableIllustrationPrompt, cableIllustrationRules, cableIllustrationRulesHash, selectCableIllustrationRules, vvgCutPrompt, vvgCutQuality, buildCableCompositionContract } from './cableIllustrationRules.js';
import { usesScreenedVvgStripping, deriveMulticoreComposition, multicoreCompositionPrompt, multicoreCompositionReviewChecks, inspectMulticoreComposition, deriveStrippingCompositionPreference, strippingCompositionPrompt, deriveMulticoreStrippingRule, multicoreStrippingPrompt } from './cableMulticoreComposition.js';
import { describeCableGenerationClaim, findCableGenerationClaim, findHistoricalCableConductorClaim, indexedHistoricalApprovalHold, readCableGenerationClaims, refreshCablePaymentAliases, reserveCableGeneration, canRetryCableClaim } from './cableGenerationClaims.js';
import { CABLE_FRAME_REVIEW_CHECKS } from './cableCoreGeometry.js';
import { PNG } from 'pngjs';
import { findApprovedGeometryReference, selectCableGenerationReferences } from './cableApprovedStyleReference.js';
import { deriveLayerContactRule, layerContactPrompt, buildCableTechnicalProfile, technicalProfilePrompt, visibleCableSpecialElements } from './cableTechnicalProfile.js';
import {
  outerSheathGeometryPrompt,
  deriveOuterSheathGeometry,
} from './cableOuterSheathGeometry.js';
import {
  prepareGeometryPilot,
  geometryPilotPrompt,
} from './cableGeometryPilot.js';
import { findExistingCatalogCable, loadCableApprovalProfiles, selectReusableCableResults } from './cableApprovedResults.js';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createImageProvider } from './cableImageProvider.js';
import { validateCableImagePng } from './cableImagePng.js';
import {
  deriveCableCoreGeometry,
  coreGeometryPrompt,
  CABLE_STYLE_REVIEW_CHECKS,
} from './cableCoreGeometry.js';
export const PINNED_STYLE_SHA256 =
  '9efe6f176dd789859814e89c2e41571c3d8c18268fabb662ab5e1893e95dfa60';
const hash = (b) => createHash('sha256').update(b).digest('hex');
function cableReviewError(message) {
  return Object.assign(new Error(message), { queueStatus: 'NEEDS_REVIEW' });
}
export async function loadCableImageStyle(root) {
  const buffer = await fs.readFile(path.join(root, 'cable-image-style.json'));
  if (hash(buffer) !== PINNED_STYLE_SHA256)
    throw Error(
      'Cable style config changed: new version and explicit user approval required'
    );
  const style = JSON.parse(buffer);
  const lock = JSON.parse(
    await fs.readFile(
      path.join(root, 'assets/cable-style-reference/standard.lock.json')
    )
  );
  if (
    lock.configSha256 !== PINNED_STYLE_SHA256 ||
    lock.version !== style.version
  )
    throw Error('Style lock mismatch');
  for (const [type, r] of Object.entries(style.references)) {
    if (
      lock.references[type]?.sha256 !== r.sha256 ||
      hash(await fs.readFile(path.join(root, r.path))) !== r.sha256
    )
      throw Error('Protected reference SHA-256 mismatch: ' + type);
  }
  return style;
}
export async function prepareCableStyleRequest(root, profile, options) {
  if (Object.keys(options ?? {}).some(key => !['geometryInput', 'geometryPilotSku', 'referenceChoices'].includes(key)))
    throw Error('NEEDS_TECHNICAL_REVIEW: legacy generation modes are disabled');
  return buildCableStyleRequest(root, profile, await loadCableImageStyle(root), options);
}

async function buildCableStyleRequest(
  root,
  profile,
  style,
  {
    geometryInput = {},
    geometryPilotSku = null,
    referenceChoices = null,
    galleryCorrection = null,
    referenceLibrary,
    registry,
    compactPrompt = false,
    correctionConstruction = null,
    visibleTwistedPairs = profile.pairedGroupSize === 2 ? profile.cores / 2 : 0,
  } = {}
) {
  const transport = await fs.readFile(path.join(root, 'data/cableImageConfig.json'), 'utf8').then(JSON.parse).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return { provider: style.provider, apiBaseUrl: style.baseUrl, apiKeyEnv: 'IMAGE_API_KEY', model: style.model };
  });
  const catalogProfile = profile;
  if (correctionConstruction) {
    profile = correctionConstruction.profile;
    visibleTwistedPairs = profile.pairedGroupSize === 2 ? profile.cores / 2 : 0;
  }
  if (profile?.schematicAssumptions?.fireBarrier?.basis === 'unknown-barrier-construction' ||
      profile?.technicalConstruction?.fireBarrierStatus === 'present-not-exposed') {
    throw Error('NEEDS_TECHNICAL_REVIEW: для огнестойкого исполнения не подтверждены материал или расположение барьера');
  }
  if (profile?.cores === 1 && profile.technicalConstruction) {
    const wire = ({
      бин: { finish: 'silver-plated', insulation: 'glass-fibre overwrap of combined glass-PTFE insulation', underlay: 'PTFE tape insulation' },
      пал: { insulation: 'lacquer-impregnated heat-resistant fibrous insulation', underlay: 'thin PTFE-4 tape wrapping' },
      мгшв: { finish: 'tinned', insulation: 'PVC insulation', underlay: 'thin fibrous yarn winding' },
      'сип-3': { insulation: 'black light-stabilised cross-linked polyethylene', compactedAluminium: true },
      нпп: profile.technicalConstruction.transcabUnscreened &&
        { finish: 'tinned', insulation: 'halogen-free thermoplastic insulation', unshielded: true },
      habiacablee2419: { finish: 'silver-plated', insulation: 'blue extruded PTFE insulation', strands: 19 },
      бпдо: profile.shield && { finish: 'tinned', insulation: 'PTFE outer insulation', underlay: 'radiation-crosslinked polyethylene inner insulation' },
      бпвл: profile.shield && { finish: 'tinned', insulation: 'PVC insulation', separator: 'lacquered textile braid over PVC and below the overall screen' },
      ркгм: { insulation: 'silicone rubber', covering: 'woven glass-fibre braid impregnated with heat-resistant varnish' },
    })[profile.family];
    if (wire) {
      const { finish, insulation, underlay, compactedAluminium, strands, unshielded, separator, covering } = wire;
      profile = {
        ...profile, conductorConstruction: 'stranded',
        ...(finish && { conductorFinish: finish }),
        ...(compactedAluminium && { conductorMaterial: 'aluminium' }),
        ...(unshielded && { shield: false, shieldType: null }),
        hasOuterJacket: Boolean(covering), outerJacket: covering ? 'natural glass fibre' : null,
        coreColors: [compactedAluminium ? 'black' : ['мгшв', 'нпп', 'habiacablee2419'].includes(profile.family)
          ? profile.outerJacket ?? profile.coreColors[0] : profile.coreColors[0]],
        visualizationType: unshielded ? 'SIMPLE' : profile.visualizationType,
        technicalConstruction: {
          ...profile.technicalConstruction, insulationMaterial: insulation, outerMaterial: covering ?? null,
          ...(underlay && { insulationUnderlay: underlay }),
          ...(compactedAluminium && { conductorDetail: 'compact multiwire aluminium-alloy core with distinct wire faces' }),
          ...(strands && { conductorDetail: 'exactly ' + strands + ' strands in one conductor' }),
          ...(separator && { separator }),
          ...(unshielded && { screen: false, screenType: null, screenPlacement: null }),
        },
      };
    }
  }
  const construction = profile?.technicalConstruction;
  const assumedJacket = profile?.schematicAssumptions?.['Наружная оболочка']?.basis === 'schematic-default';
  const enamelOnly = profile?.cores === 1 && construction?.insulationMaterial === 'Эмаль' &&
    (profile.hasOuterJacket === false || (assumedJacket && !construction.outerMaterial));
  const lacqueredBraid = profile?.hasOuterJacket === true &&
    (construction?.outerMaterial === 'Лакированная волокнистая оплётка' ||
      (profile.family === 'бпвл' && assumedJacket && !construction?.outerMaterial));
  const insulationOnlyWire = profile.cores === 1 && !construction?.outerMaterial &&
    !profile.shield && !profile.armor && ['прка', 'нв4', 'sif'].includes(profile.family);
  if ((enamelOnly || insulationOnlyWire) && assumedJacket) {
    const assumptions = { ...profile.schematicAssumptions };
    delete assumptions['Наружная оболочка'];
    profile = { ...profile, hasOuterJacket: false, outerJacket: null, schematicAssumptions: assumptions,
      ...(insulationOnlyWire && profile.outerJacket && {
        coreColors: [profile.outerJacket], markingColors: [],
      }) };
  }
  if (lacqueredBraid && !construction?.outerMaterial)
    profile = { ...profile, technicalConstruction: { ...construction,
      outerMaterial: 'Лакированная волокнистая оплётка' } };
  const geometryPilot = geometryPilotSku
    ? await prepareGeometryPilot(root, profile, geometryPilotSku)
    : null;
  const geometryReference = await findApprovedGeometryReference(root, profile, registry);
  const outerSheathGeometry = deriveOuterSheathGeometry(profile);
  if (outerSheathGeometry === 'UNKNOWN')
    throw Error('NEEDS_TECHNICAL_REVIEW: outer sheath geometry unknown');
  if (profile?.coreLayout && !profile.coreLayout.sectionGroups)
    throw Error(
      'NEEDS_REVIEW: mixed-size core layout needs explicit reviewed construction/colour mapping'
    );
  const geometryRequirements = deriveCableCoreGeometry(profile, geometryInput);
  if (geometryRequirements.status === 'NEEDS_REVIEW')
    throw Error('NEEDS_REVIEW: ' + geometryRequirements.reason);
  if (geometryRequirements.mode === 'MIXED' && !profile.coreLayout?.sectionGroups)
    throw Error(
      'NEEDS_REVIEW: mixed sections require reviewed core layout and colour/material mapping before generation'
    );
  const type = profile?.visualizationType,
    reference = style.references[type];
  if (!reference)
    throw Error('NEEDS_REVIEW: missing/unsupported visualizationType');
  if (
    !Number.isInteger(profile.cores) ||
    profile.cores < 1 ||
    !Array.isArray(profile.coreColors) ||
    profile.coreColors.length !== profile.cores
  )
    throw Error('NEEDS_REVIEW: exact core count/colours required');
  if (
    !['copper', 'aluminium', 'steel'].includes(profile.conductorMaterial) ||
    !['solid', 'stranded'].includes(profile.conductorConstruction)
  )
    throw Error('NEEDS_REVIEW: conductor material/construction required');
  const familyId = profile.family?.replace(/-catalog(?:-frls)?$/u, '');
  const context = { rules: classificationRules, familyVisualRules };
  const flatFamily = familyId?.replace(/-png(?:-|$).*/u, '-p');
  const familyIds = [familyId, ...(profile.geometry === 'flat'
    ? [flatFamily === familyId ? familyId + '-p' : flatFamily] : [])];
  const familyTemplate = familyIds.some(id => {
    const rule = resolveFamilyVisualRule({ familyId: id, baseFamily: id?.toUpperCase() }, context);
    return rule?.approvedStyleFrom &&
      profile.cores >= (rule.minCores ?? 1) && profile.cores <= (rule.maxCores ?? Infinity) &&
      ['round', 'flat'].includes(profile.geometry) &&
      ['geometry', 'hasOuterJacket', 'conductorMaterial'].every(field =>
        rule.structure[field] == null || rule.structure[field] === profile[field]);
  });
  const documentedSip2Bundle = profile.family === 'сип-2' && profile.geometry === 'twisted-bundle' &&
    profile.cores === 4 && profile.hasOuterJacket === false && profile.conductorConstruction === 'stranded' &&
    profile.coreLayout?.sectionGroups?.some(group => group.role === 'N' && group.count === 1);
  const protectedGeometry = (outerSheathGeometry === 'NO_COMMON_SHEATH' && (profile.cores === 2 || profile.family === 'сип-2' || (profile.cores === 3 && profile.armor) || (profile.cores <= 3 && profile.shield)) &&
    Boolean(correctionConstruction?.anatomy)) || documentedSip2Bundle || Boolean(profile.schematicAssumptions) ||
    (outerSheathGeometry === 'NO_COMMON_SHEATH' && type === 'SIMPLE' && profile.cores === 1 && profile.geometry === 'round') || (outerSheathGeometry === 'ROUND' && profile.geometry === 'round') ||
    (outerSheathGeometry === 'FLAT' && profile.geometry === 'flat' && profile.family === 'shvvp' && profile.cores === 3) ||
    (outerSheathGeometry === 'FLAT' && profile.technicalConstruction?.reviewedFlatLayout === true &&
      (profile.cores === 2 || profile.cores === 3 || (profile.cores === 4 && profile.pairedGroupSize === 2)));
  if (
    typeof profile.armor !== 'boolean' ||
    typeof profile.shield !== 'boolean' ||
    (profile.armor && !profile.armorType)
  )
    throw Error('NEEDS_REVIEW: layer construction unknown');
  if (
    profile.armor &&
    !['steel-tapes', 'steel-wires', 'aluminium-wires', 'corrugated-steel-tape'].includes(profile.armorType) &&
    !(profile.armorType === 'schematic-armor' && profile.schematicAssumptions?.['Тип брони'])
  )
    throw Error('NEEDS_REVIEW: unsupported armour');
  if (
    visibleCableSpecialElements(profile).some(
      (x) =>
        ![
          'fire-barrier',
          ...(geometryPilot || geometryReference || documentedSip2Bundle ? ['twisted-insulated-cores'] : []),
        ].includes(x)
    )
  )
    throw Error('NEEDS_REVIEW: undocumented special element');
  const layered =
    profile.armor ||
    profile.shield ||
    profile.specialElements?.includes('fire-barrier');
  if (layered && !type.includes('LAYERED'))
    throw Error('NEEDS_REVIEW: type/layer conflict');
  const technicalProfile = buildCableTechnicalProfile(profile, { geometryRequirements, outerSheathGeometry });
  if (correctionConstruction?.anatomy)
    technicalProfile.targetAssembly = correctionConstruction.anatomy;
  if (correctionConstruction?.opticalAssembly) technicalProfile.opticalAssembly = correctionConstruction.opticalAssembly;
  if (correctionConstruction?.heatingAssembly) technicalProfile.heatingAssembly = correctionConstruction.heatingAssembly;
  const technicalPrompt = technicalProfilePrompt(technicalProfile, { compact: compactPrompt });
  const assemblyPrompt = correctionConstruction?.coaxialSubassembly
    ? technicalPrompt.replace('NO SCREEN.', 'No overall screen. The coaxial subassembly has its own nested metallic screen.')
    : technicalPrompt;
  const screenedCompact = usesScreenedVvgStripping(profile);
  const multicoreStripping = screenedCompact ? null : deriveMulticoreStrippingRule(profile);
  const cutQuality = vvgCutQuality(profile, technicalProfile);
  const cutRevision = galleryCorrection && { version:'gallery-correction-1', sourceSha256:galleryCorrection.sha256 };
  const perimeterFive = cableReferenceLayoutId(profile) === 'five-perimeter';
  const layout = perimeterFive ? {
    id: 'five-perimeter', requiresReviewedLayout: true,
    instruction: 'Looking down the cable axis, arrange five equal cores compactly in a ring inside the jacket opening. Leave the centre of the ring free of any core. Every insulated core, including the black one, must visibly emerge from inside the same inner jacket rim. No core may emerge from the outer wall, pass through the rim or run outside the jacket. Show all five distinct copper tips without fanning.',
  } : {
    id: 'target-layout',
    instruction: profile.pairedGroupSize
      ? `Arrange ${profile.cores / profile.pairedGroupSize} compact groups of ${profile.pairedGroupSize} individually visible cores.`
      : profile.geometry === 'flat' ? 'Keep the target cores side by side within the flat cross-section.'
      : 'Arrange the exact target core count as one compact bundle about the cable axis, matching any group sizes in the contract. Each tip remains separately visible.',
  };
  const preferred = referenceChoices ?? await cableGroupReferenceChoices(root, profile);
  const selection = await selectCableGenerationReferences(root, profile, {
    layout, preferred, excludeSha256: reference.sha256, referenceLibrary, registry,
  });
  const approvedReferences = selection.selected;
  const referenceSelection = { librarySize: selection.librarySize, compatible: selection.compatibleReferenceCount,
    ranking: selection.ranking, choices: selection.choices, groupChoices: selection.groupChoices };
  const approvedStyleReference = approvedReferences[0] ?? null;
  if (!geometryPilot && !geometryReference && !familyTemplate && !protectedGeometry &&
      !approvedReferences.some(entry => entry.role === 'GEOMETRY_MATCH'))
    throw cableReviewError('NEEDS_REVIEW: unsupported layout for protected style: ' + outerSheathGeometry +
      ', ' + profile.cores + ' cores, ' + type);
  const referenceStatus = approvedStyleReference?.role || 'PROTECTED_STYLE_ONLY';
  const uniqueReferences = [...new Set(approvedReferences.map(entry => entry.sha256))];
  const positionOf = sha256 => uniqueReferences.indexOf(sha256) + 2;
  const additionalReferences = uniqueReferences.map(sha256 =>
    approvedReferences.find(entry => entry.sha256 === sha256)).map(entry => ({
    ...entry,
    permission: {
      visualKey: entry.visualKey,
      archiveOnly: entry.archiveOnly,
      profileHash: hash(JSON.stringify(entry.profile)),
      registry: path.join(root, 'data/cable-approved-results/registry.json'),
      approval: path.join(path.dirname(entry.path), 'approval.json'),
      group: path.join(path.dirname(entry.path), 'group.json'),
    },
  }));
  const referenceInputs = [
    { position: 1, role: 'protected-style', sha256: reference.sha256,
      evidence: {
        approvalStatus: 'PROTECTED_STYLE', technicalFamily: null,
        prohibitedTransfer: ['all construction anatomy', ...(screenedCompact ? ['axial insulation exposure lengths'] : [])],
      },
    },
    ...approvedReferences.map(({ sha256, visualKey, role, allowedUse, evidence, rank }) => ({
      position: positionOf(sha256),
      role,
      sha256,
      ...(visualKey && { visualKey }),
      ...(allowedUse && { allowedUse }),
      ...(evidence && { evidence, rank }),
    })),
  ];
  const geometricInput = referenceInputs.find(input => input.role === 'GEOMETRY_MATCH');
  const sharedReference = uniqueReferences.length < approvedReferences.length;
  const supplementalInstructions = approvedReferences.length
    ? ' ' + approvedReferences.map(({ sha256, role, allowedUse, evidence }) =>
      `INPUT ${positionOf(sha256)} (${role}): use only ${allowedUse}. ${sharedReference ? 'For this role, do' : 'Do'} not transfer ${evidence.prohibitedTransfer.join(', ')}.`).join(' ') +
      (sharedReference ? ' The same uploaded image has both roles. Apply each permission and restriction within its stated role.' : '') +
      ' The target contract governs all core counts, colours, conductor properties and layers. Input 1 controls the protected camera and scale. No reference transfers its background, glow, shadow, haze or surrounding light spill.'
    : '';
  const strippingComposition = screenedCompact ? null : deriveStrippingCompositionPreference(profile);
  const layerContact = deriveLayerContactRule(profile, technicalProfile);
  const multicoreComposition = deriveMulticoreComposition(profile);
  const activeRules = selectCableIllustrationRules(profile, technicalProfile);
  const ruleTrace = { version: cableIllustrationRules.version, sha256: cableIllustrationRulesHash,
    ids: activeRules.map(rule => rule.id) };
  const visualCompositionContract = buildCableCompositionContract(profile, {
    multicoreComposition, strippingComposition, multicoreStripping,
  });
  const transparentCutout = 'TRANSPARENT CUTOUT: render the cable as an isolated opaque object in an empty RGBA canvas. Every pixel outside the physical cable silhouette must have alpha 0, including the top, bottom and left margins and the space between exposed cores. Intermediate alpha is confined to a narrow antialiased object edge. Lighting, reflections and highlights exist only on the actual cable surfaces. Do not render a floor, backdrop, gradient, vignette, fog, bloom, glow, light spill, cast shadow or ambient shadow outside the object. Discard any background or atmospheric effects visible in reference images; transfer surface lighting only.';
  const prompt = transparentCutout + ' ' +
    (!profile.schematicAssumptions && profile.technicalConstruction?.source === 'catalog-construction-1'
      ? 'Use only the provided catalog facts. Do not research or consult outside technical documentation or infer missing construction. ' : '') +
    (profile.schematicAssumptions
      ? 'SCHEMATIC ILLUSTRATION. The unconfirmedRenderingAssumptions in the contract are rendering conventions only. Use them for the illustration and do not claim them as product specifications. Do not research or add external information. Do not expose any other undocumented layer. ' : '') +
    'TECHNICAL_CONTRACT (immutable anatomy). ' + assemblyPrompt +
    (technicalProfile.targetAssembly ? ' TARGET ASSEMBLY: ' + technicalProfile.targetAssembly + ' ' : '') +
    (visibleTwistedPairs
      ? ` Show exactly ${visibleTwistedPairs} visibly twisted pairs. The two insulated cores of each pair helically wind around one another along the exposed insulated length, with a clearly visible crossover. Keep pairs separate and every metal tip distinct and visible. `
      : '') +
    (outerSheathGeometry === 'NO_COMMON_SHEATH' && technicalProfile.insulatedCoreCount === 1 &&
      technicalProfile.layers.length === 1 && technicalProfile.layers[0].role === 'individual-insulation'
      ? ' Single insulated wire: show one continuous insulation layer from the sole stripped edge to the right frame edge. Show exactly one diameter transition from bare conductor to insulation. Preserve this one-layer cross-section across the whole image. '
      : '') +
    (technicalProfile.layers.some(layer => layer.scope === 'overall-over-screen')
      ? ' STEP ORDER, moving from RIGHT to LEFT toward the exposed cores: outer black jacket, helical round steel wire armor, black polymer bedding sleeve, thin silver mesh screen, any belt tape listed in the contract, then twisted pairs with their own screens only if listed. The black bedding sleeve must sit between the round armor wires and the common screen. The steel wires and screen must never touch. '
      : '') +
    (technicalProfile.layers.some(layer => layer.role === 'screen' && layer.scope === 'each-core')
      ? ' HIGH-VOLTAGE PHASE CONSTRUCTION: expose a separate thin silver mesh screen on EACH of the three phase cores. There is no overall metallic screen band around the bundle. Moving from each metal tip toward its own insulated phase, show a short black conductor screen, XLPE, a second thin black semiconductive screen, then its individual silver mesh screen. Keep three complete visible phase stacks. '
      : '') +
    (profile.family === 'сбвбпу' && profile.cores === 48
      ? ' COUNT LAYOUT: four compact depth groups, each containing exactly six twisted pairs, twelve distinct copper cut faces. Stagger the four groups along the axis enough to see all 48 cut faces. The water-blocking tape is matte fibrous polymer, not reflective metal. '
      : '') +
    (['вэовкв-вп', 'мкэкшв'].includes(profile.family) && profile.pairedGroupSize === 2 && profile.cores === 16 && profile.technicalConstruction?.innerSheathOverScreen
      ? ' COUNT LAYOUT: four compact depth positions with two distinct twisted pairs at each position. Show all eight pairs, with two independently visible copper cut faces in every pair. Avoid a single vertical column hiding the back pairs. '
      : '') +
    (profile.family === 'зкп' && profile.pairedGroupSize === 4
      ? ' STAR QUAD: four individually insulated conductors at the corners of a square around a thin nonmetallic centering cord. Along the exposed length show one clear helical crossover as the entire quad rotates together around its axis. Do not align the four cores as parallel straight rods. Show exactly four metal tips and no independently twisted pairs. The centering cord must never have a metal tip. '
      : '') +
    (profile.family === 'вэквкв-вп' && profile.cores === 12
      ? ' Keep six visible twisted pairs in a compact 2-by-3 depth arrangement, exactly two tips in each pair for twelve separate metal tips. Stagger front and back pairs axially so no tip is hidden. Keep the short mica step on each of the twelve conductors. '
      : '') +
    (documentedSip2Bundle
      ? ' Show an open helically twisted bundle all the way to the right frame edge, with four individually black-insulated conductors still distinguishable on the right. No continuous common jacket or cut jacket lip. Show exactly three equal larger phase tips and one slightly smaller neutral messenger tip. ALL FOUR exposed tips and cut faces must be cool silver-grey ALUMINIUM, never copper-colored. Each tip is a compact bundle of distinct metal strands with individually visible silver strand ends. The protected reference supplies lighting only, never the metal hue or a solid rod. '
      : '') +
    (technicalProfile.conductorDetail ? ' Show ' + technicalProfile.conductorDetail + '. ' : '') +
    (enamelOnly ? ' Render the enamel as an extremely thin lacquer film directly on the single conductor, with only a subtle step at the short stripped metal tip. ' : '') +
    (lacqueredBraid ? ' The outer-jacket role is fulfilled solely by thin lacquered textile braid. Show fine visible textile weave over the PVC insulation. Do not add a smooth polymer tube, metal mesh or any extra covering. ' : '') +
    (compactPrompt
      ? ` Composition: ${visualCompositionContract.framing}; ${visualCompositionContract.layout}; ${visualCompositionContract.cutPlane}. `
      : ' VISUAL_COMPOSITION_CONTRACT ' + JSON.stringify(visualCompositionContract)) +
    (familyTemplate || protectedGeometry ? ' Use the target construction and composition contracts for target layout; images define style and only their permitted reference features. ' : '') +
    ' ' + layerContactPrompt(layerContact) +
    multicoreCompositionPrompt(multicoreComposition) +
    supplementalInstructions +
    (galleryCorrection ? ' REVIEW CORRECTION (subordinate to the technical contract): ' +
      JSON.stringify({ reason:galleryCorrection.reason, note:galleryCorrection.note }) + '. ' : '') +
    (' CORE ARRANGEMENT: ' + layout.instruction +
      (geometricInput ? ' Use the geometry image for positions only.' : ' Use this explicit layout diagram in words; no geometric PNG is supplied.')) +
    vvgCutPrompt(cutQuality) +
    ' ' + activeRules.flatMap(rule => rule.prompt ?? []).join(' ') +
    ` Use the attached USER-APPROVED ${type} reference as the mandatory visual standard, version ${style.version}. This reference defines style, scale, composition, tilt, camera, surface rendering quality, lighting on cable surfaces only, detail, left margin, proportions and exposed metal/insulation lengths${screenedCompact ? ', except insulation exposure which must follow SCREENED VVG COMPACT STRIPPING' : multicoreStripping || strippingComposition ? ', except the applicable insulated-core exposure amendment below' : ''}. Preserve these parameters; no artistic experiments. ${outerSheathGeometry === 'FLAT' ? 'Maintain the documented flat cross-section with side-by-side cores within the sheath; do not turn it into a round bundle or spread the exposed ends into a fan.' : 'Keep the documented arrangement compact; do not fan out the exposed ends.'} Intact body on RIGHT continues beyond right canvas edge; stripped end and bare conductor extensions on LEFT fully visible. Match reference bare-metal length with clear insulation boundary; no ferrules/lugs. True transparent PNG, no dark halos, haze, baked shadows, background residue, text or logos. Nominal section does not change overall reference scale. ${coreGeometryPrompt(geometryRequirements)} Mandatory constraints: ${JSON.stringify(style.constraints)}. ${strippingComposition ? strippingCompositionPrompt(strippingComposition, referenceInputs.find(input => input.role === 'FAMILY_PRIMARY')?.position ?? 1) : multicoreStrippingPrompt(multicoreStripping)} ${geometryPilot ? geometryPilotPrompt(geometryPilot, profile) : ''} ${outerSheathGeometryPrompt(profile)} ${geometryReference ? 'Supplemental user-approved construction reference exists for this exact profile; preserve its image through APPROVED reuse.' : ''} ${compactPrompt ? '' : transparentCutout}`;
  const finalPrompt = correctionConstruction?.heatingAssembly
    ? transparentCutout + ' Protected input 1 is the mandatory visual standard for camera, scale and rendering quality only. True transparent PNG. ' +
      'Intact body on RIGHT continues beyond right canvas edge. Keep the smallest practical clear left margin and every applicable stripping step separately legible. ' +
      'One-to-one numbered core/end mapping applies to the exposed bus conductors or heating element described below. ' +
      'MANDATORY CORE GEOMETRY: preserve the documented heating element arrangement and cross-section. ' +
      `OUTER_SHEATH_GEOMETRY=${technicalProfile.heatingAssembly.geometry.toUpperCase()}. ` +
      'Visible layers are an exhaustive allowlist: ' + technicalProfile.targetAssembly +
      ' Heating assembly: ' + JSON.stringify(technicalProfile.heatingAssembly) + ' ' +
      (technicalProfile.heatingAssembly.screen === null ? '' :
        'UNIVERSAL SYMBOLIC SCREEN: show the screening assembly as one thin, flexible silver layer with fine crossing lines. The documented screen material does not set the rendered color or texture. ') +
      activeRules.flatMap(rule => rule.prompt ?? []).join(' ')
    : correctionConstruction?.optical
    ? transparentCutout + ' Protected input 1 is the mandatory visual standard for camera, lighting and surface quality only. True transparent PNG. ' +
      'Intact body on RIGHT continues beyond right canvas edge. Keep the smallest practical clear left margin. ' +
      'One-to-one numbered core/end mapping applies to the optical fibres only. MANDATORY CORE GEOMETRY: glass fibres inside their protective optical module or modules as specified below. No electrically conductive cores. ' +
      'OUTER_SHEATH_GEOMETRY=ROUND. Render every applicable stripping step separately legible. Visible layers are an exhaustive allowlist: ' +
      technicalProfile.targetAssembly + ' FUTURE COMMON-SHEATH COMPOSITION PREFERENCE: keep enough of the exposed optical module visible for its layers to be read. ' +
      activeRules.flatMap(rule => rule.prompt ?? []).join(' ')
    : technicalProfile.bareConductor
    ? transparentCutout + ' ' + technicalProfilePrompt(technicalProfile) +
      ' Use input 1 as the mandatory visual standard for camera, scale and lighting only. True transparent PNG. ' +
      'Intact body on RIGHT continues beyond right canvas edge as the same bare metal. Keep the smallest practical clear left margin. ' +
      'One-to-one numbered core/end mapping: the single end is the cut face of the entire strand bundle. ' +
      'MANDATORY CORE GEOMETRY: one round strand bundle of constant diameter. OUTER_SHEATH_GEOMETRY=NO_COMMON_SHEATH. ' +
      'Visible layers are an exhaustive allowlist: none. Without insulation, every applicable stripping step separately legible means the cut face alone.'
    : prompt;
  assertCableIllustrationPrompt(activeRules, finalPrompt);
  return {
    ruleTrace,
    manualChecksRequired: [...new Set([
      ...CABLE_STYLE_REVIEW_CHECKS, ...CABLE_FRAME_REVIEW_CHECKS, ...(cutQuality?.checks ?? []),
      ...multicoreCompositionReviewChecks(multicoreComposition),
      ...(perimeterFive ? ['fivePerimeterAllCoresInsideJacket'] : []),
      ...activeRules.flatMap(rule => rule.review ?? []),
    ])],
    standardVersion: style.version,
    standardSha256: PINNED_STYLE_SHA256,
    reference: { ...reference },
    endpoint: style.endpoint,
    model: style.model,
    prompt: finalPrompt,
    profile: catalogProfile,
    ...(correctionConstruction && { renderingProfile: profile }),
    geometryRequirements,
    technicalProfile,
    visualCompositionContract,
    referenceSelection,
    coreArrangement: { ...layout, mode: geometricInput ? 'GEOMETRIC_REFERENCE' : 'EXPLICIT_SCHEME' },
    multicoreStripping,
    multicoreComposition,
    strippingComposition,
    layerContact,
    geometryPilot,
    cutQuality,
    cutRevision,
    ...(galleryCorrection && { galleryCorrection }),
    geometryReference,
    outerSheathGeometry,
    config: {
      provider: transport.provider,
      apiBaseUrl: transport.apiBaseUrl,
      apiKeyEnv: transport.apiKeyEnv,
      model: transport.model,
      imageEndpoint: 'edits',
      referenceImage: path.join(root, reference.path),
      requiredReferenceSha256: reference.sha256,
      additionalReferenceImages: additionalReferences,
      size: '1536x1024',
      quality: 'high',
      format: 'png',
      background: 'transparent',
      timeoutMs: 300000,
      retries: 0,
      composition: { rightEdgeCrop: true },
    },
    approvedStyleReference,
    referenceStatus,
    referenceInputs,
    qualityStatus: 'NEEDS_REVIEW',
    automaticProductionBinding: false,
  };
}
/** New generations are draft-only. No catalogue or production-manifest code is imported. */
export async function generateCableStyleDraft({
  root,
  profile,
  outputDir,
  visualKey,
  requestOptions,
  env = process.env,
  providerFactory = createImageProvider,
  sku,
  dryRun = false,
  approvedSha,
  catalog,
  queueGroup,
  previewSnapshot,
  visibleTwistedPairs = 0,
  retryUnknownClaim,
}) {
  const replacementBatch = requestOptions?.replacementBatch;
  if (Object.keys(requestOptions ?? {}).some(key => !['correctionSourceSha', 'replacementBatch'].includes(key)) ||
      (replacementBatch !== undefined && (!/^[a-z0-9-]+$/u.test(replacementBatch) ||
        requestOptions.correctionSourceSha)))
    throw Error('NEEDS_TECHNICAL_REVIEW: legacy generation modes are disabled');
  catalog ??= await loadCableCatalogItem(root, sku);
  if (previewSnapshot && !dryRun) throw Error('Preview snapshots cannot submit paid requests');
  const { style = await loadCableImageStyle(root), bindings, registry: snapshotRegistry, approvals: cachedApprovals } =
    previewSnapshot ?? {};
  if (!Object.values(requestOptions ?? {}).some(Boolean) && !profile && !visualKey) {
    const existing = await findExistingCatalogCable({ root, catalog, style, bindings, registry: cachedApprovals?.registry ?? snapshotRegistry });
    if (existing) {
      if (approvedSha && approvedSha !== existing.sha256)
        throw cableReviewError('NEEDS_REVIEW: existing binding requires reconciliation: ' + sku);
      return {
        status: 'EXISTING_STANDARD_APPROVED', sku, image: existing.image,
        approvedDraftDir: existing.absoluteDraftDir, sha256: existing.sha256,
        visualKey: existing.visualKey, automaticProductionBinding: false,
      };
    }
  }
  if (catalog.issues.length)
    throw Error('NEEDS_TECHNICAL_REVIEW: ' + catalog.issues.join(' | '));
  if ((profile && hash(JSON.stringify(profile)) !== hash(JSON.stringify(catalog.profile))) ||
      (visualKey && visualKey !== catalog.visualKey))
    throw Error('NEEDS_TECHNICAL_REVIEW: requested construction differs from the catalog');
  profile = queueGroup?.profile ?? catalog.profile;
  if (queueGroup && catalog.source?.colorSources?.outerJacket?.basis === 'explicit-sku')
    profile = { ...profile, outerJacket: catalog.profile.outerJacket };
  visualKey = queueGroup ? makeVisualIdentity(profile).visualKey : catalog.visualKey;
  const approvals = cachedApprovals ?? await loadCableApprovalProfiles(root, snapshotRegistry);
  const plans = previewSnapshot?.profiles;
  const profileKey = plans && JSON.stringify([visualKey, profile]);
  if (plans && !plans.has(profileKey)) plans.set(profileKey, {});
  const plan = plans?.get(profileKey);
  const findReusable = () => selectReusableCableResults({
    root, visualKey, profile, style, approvedSha, approvals, allowIncompatibleApproval: Boolean(replacementBatch),
  });
  const reusable = !requestOptions?.correctionSourceSha && await (
    plan && !approvedSha ? (plan.reuse ??= findReusable()) : findReusable()
  );
  const { selected: approved, alternatives = [] } = reusable || {};
  if (approvedSha && !approved?.APPROVED_FOR_CATALOG)
    throw cableReviewError('NEEDS_REVIEW: approve this exact PNG for the SKU in the gallery first: ' + sku);
  if (!approved && alternatives.length)
    return { status: 'MULTIPLE_APPROVED_IMAGES', sku,
      alternatives: alternatives.map(({ sha256, visualKey }) => ({ sha256, visualKey })) };
  if (approved)
    return {
      status: 'APPROVED_DRAFT_NOT_PUBLISHED',
      approvedDraftDir: approved.absoluteDraftDir,
      validation: approved.validation,
      automaticProductionBinding: false,
      ...(dryRun && {
        sha256: approved.sha256,
        visualKey: approved.visualKey,
        catalogAllowed: approved.APPROVED_FOR_CATALOG === true,
        equivalent: approved.equivalent,
        reusePolicy: approved.reusePolicy,
        alternatives: alternatives.map(({ sha256, visualKey }) => ({ sha256, visualKey })),
      }),
    };
  const correctionSha = requestOptions?.correctionSourceSha;
  const registry = correctionSha && JSON.parse(await fs.readFile(path.join(root,'data/cable-approved-results/registry.json'), 'utf8'));
  const correction = registry && cableRegistryReview(registry, correctionSha);
  const savedCorrection = ['NEEDS_CORRECTION', 'APPROVED'].includes(correction?.catalog) ? correction.correction : null;
  let galleryCorrection = null;
  if (requestOptions?.correctionSourceSha) {
    if (!/^[a-f0-9]{64}$/u.test(correctionSha) ||
        savedCorrection?.visualKey !== visualKey || savedCorrection?.profileHash !== hash(JSON.stringify(profile)))
      throw Error('The gallery correction does not match this catalog profile');
    const event = registry.reviewBySha256[correctionSha].at(-1);
    galleryCorrection = { sha256:correctionSha, decisionHash:event.hash,
      reason:savedCorrection.reason, note:event.note };
    const palette = catalog.source?.colorSources?.insulation;
    if (event.note?.startsWith('Для этого черновика применить типовую палитру семейства.\n') &&
        palette?.basis === 'family-catalogue-palette' &&
        palette.value?.length === profile.cores && palette.value.every(Boolean)) {
      // Keep the original correction identity check above. The new draft
      // records its own visible construction with the requested colours.
      profile = { ...profile, coreColors: [...palette.value], coreColorScheme: null };
      visualKey = makeVisualIdentity(profile).visualKey;
    }
  }
  const preferred = savedCorrection?.references;
  let referenceChoices = null;
  if (preferred?.primary || preferred?.geometry) {
    const assigned = await cableGroupReferenceChoices(root, profile);
    referenceChoices = {
      primary: preferred.primary || (assigned?.primary === preferred.geometry ? '' : assigned?.primary),
      geometry: preferred.geometry || (assigned?.geometry === preferred.primary ? '' : assigned?.geometry),
    };
  }
  const currentBindings = bindings ?? await fs.readFile(path.join(root, 'shared/generatedProductImages.json'), 'utf8')
    .then(JSON.parse).catch(error => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
  if (!galleryCorrection && currentBindings?.bySku?.[sku]?.status === 'approved')
    throw Error('NEEDS_TECHNICAL_REVIEW: existing catalog image requires explicit reconciliation: ' + sku);
  const claims = previewSnapshot?.claims ?? await readCableGenerationClaims(root);
  const revision = replacementBatch ? { version: 'missing-image-replacement-1', batch: replacementBatch }
    : galleryCorrection && { version: 'gallery-correction-1', sourceSha256: galleryCorrection.sha256 };
  await refreshCablePaymentAliases(claims, sku, profile, visualKey, revision, approvals.profiles);
  const previous = findCableGenerationClaim(claims, profile, revision, sku) ??
    (!revision && findHistoricalCableConductorClaim(claims, catalog));
  if (previous && !canRetryCableClaim(previous, retryUnknownClaim, revision)) {
    const { historical, ...attempt } = previous;
    const cache = previewSnapshot?.claimDetails;
    if (cache && !cache.has(previous.key)) cache.set(previous.key, describeCableGenerationClaim(root, previous));
    return {
      ...attempt, ...await (cache?.get(previous.key) ?? describeCableGenerationClaim(root, previous)), cached: true, automaticProductionBinding: false,
      ...(historical && { originalStatus: attempt.status, status: 'HISTORICAL_PROFILE_REVIEW_REQUIRED' }),
    };
  }
  if (!revision && indexedHistoricalApprovalHold(claims, sku, profile))
    return { status: 'HISTORICAL_PROFILE_REVIEW_REQUIRED', cached: true, automaticProductionBinding: false,
      reason: 'У конструкции есть историческое утверждение. Сверьте его профиль и допуск перед новым запросом.' };
  const profileOptions = {
    correctionConstruction: galleryCorrection?.note.startsWith('Уточнённый конструктивный контракт. ')
      ? cableCorrectionConstruction(profile, sku) : null,
    referenceChoices, galleryCorrection, referenceLibrary: previewSnapshot?.references, registry: approvals.registry,
    compactPrompt: env.CABLE_IMAGE_COMPACT_PROMPT === '1',
    visibleTwistedPairs: visibleTwistedPairs || undefined,
  };
  const prepare = () => buildCableStyleRequest(root, profile, style, profileOptions);
  const requestSlot = visibleTwistedPairs ? 'twistedPairRequest' : 'request';
  const request = { ...await (plan && !galleryCorrection ? (plan[requestSlot] ??= prepare()) : prepare()),
    catalogSource: catalog.source,
    ...(replacementBatch && { cutRevision: revision }),
    ...(retryUnknownClaim && { retryOf: retryUnknownClaim }),
    ...(queueGroup && { queueGroup: queueGroup.number, skus: queueGroup.members.map(member => member.sku) }) };
  if (dryRun) {
    const { config, ...preview } = request;
    return { status: 'PREPARED_NOT_SENT', sku, visualKey, request: preview };
  }
  const output = path.resolve(outputDir);
  if (!output.startsWith(path.join(root, 'outputs') + path.sep))
    throw Error('Draft output must be inside outputs/');
  await fs.mkdir(output, { recursive: true });
  const registryDir = path.join(root, 'data/cable-approved-results');
  await fs.mkdir(registryDir, { recursive: true });
  const lockPath = path.join(registryDir, '.registry.lock');
  const lock = await acquirePriceImportLock(lockPath);
  if (!lock) throw Error('Cable approval registry is busy');
  let occupied;
  try {
    const liveRegistry = await fs.readFile(path.join(registryDir, 'registry.json'), 'utf8')
      .then(JSON.parse).catch(error => {
        if (error.code === 'ENOENT') return null;
        throw error;
      });
    let currentApprovals = approvals;
    if (JSON.stringify(liveRegistry) !== JSON.stringify(approvals.registry)) {
      currentApprovals = await loadCableApprovalProfiles(root, liveRegistry);
      if (galleryCorrection) {
        const head = liveRegistry?.reviewBySha256?.[correctionSha]?.at(-1);
        if (head?.hash !== galleryCorrection.decisionHash)
          throw Error('NEEDS_REVIEW: correction changed before reservation; refresh the plan');
      } else {
        const live = await selectReusableCableResults({
          root, visualKey, profile, style, approvals: currentApprovals, allowIncompatibleApproval: Boolean(replacementBatch),
        });
        if (live.selected || live.alternatives.length)
          throw Error('NEEDS_REVIEW: a compatible approved PNG became available; refresh the plan');
      }
    }
    const liveBindings = await fs.readFile(path.join(root, 'shared/generatedProductImages.json'), 'utf8')
      .then(JSON.parse).catch(error => {
        if (error.code === 'ENOENT') return null;
        throw error;
      });
    if (!galleryCorrection && liveBindings?.bySku?.[sku]?.status === 'approved')
      throw Error('NEEDS_REVIEW: the SKU received a binding before reservation; refresh the plan');
    occupied = await reserveCableGeneration({ root, profile, sku, outputDir: output, visualKey,
      revision: request.cutRevision, approvalProfiles: currentApprovals.profiles, retryUnknownClaim });
  } finally {
    await lock();
  }
  if (occupied) {
    const { historical, ...attempt } = occupied;
    return {
      ...attempt, ...await describeCableGenerationClaim(root, occupied), cached: true, cache: true, automaticProductionBinding: false,
      ...(historical && { originalStatus: attempt.status, status: 'HISTORICAL_PROFILE_REVIEW_REQUIRED' }),
    };
  }
  const claim = path.join(output, 'request.json');
  await fs.writeFile(
    claim,
    JSON.stringify(
      { ...request, visualKey, config: undefined, status: 'requesting' },
      null,
      2
    ),
    { flag: 'wx' }
  );
  let responseReceived = false;
  try {
    const result = await providerFactory({ ...request.config, providerJobFile: path.join(output, 'provider-job.json') }, { env }).generate({
      prompt: request.prompt,
    });
    responseReceived = true;
    await fs.writeFile(path.join(output, 'image.png'), result.buffer, {
      flag: 'wx',
    });
    const validation = validateCableImagePng(result.buffer, {
      background: 'transparent',
      composition: request.config.composition,
    });
    const metadata = {
      ruleTrace: request.ruleTrace,
      standardVersion: request.standardVersion,
      referenceSha256: request.reference.sha256,
      model: request.model,
      httpStatus: result.httpStatus,
      requestId: result.requestId ?? null,
      usage: result.usage ?? null,
      ...(queueGroup && { queueGroup: queueGroup.number, skus: request.skus }),
      validation,
      compositionCheck: validation.compositionCheck,
      multicorePixelReview: request.multicoreComposition
        ? inspectMulticoreComposition(PNG.sync.read(result.buffer), validation, profile, request.technicalProfile)
        : null,
      geometryRequirements: request.geometryRequirements,
      technicalProfile: request.technicalProfile,
      visualCompositionContract: request.visualCompositionContract,
      multicoreStripping: request.multicoreStripping,
      multicoreComposition: request.multicoreComposition,
      strippingComposition: request.strippingComposition,
      layerContact: request.layerContact,
      geometryPilot: request.geometryPilot,
      outerSheathGeometry: request.outerSheathGeometry,
      constructionCheck: request.technicalProfile.verification,
      geometryCheck: {
        status: 'NEEDS_REVIEW',
        pixelVerification: 'NOT_AUTOMATED',
        checks: CABLE_STYLE_REVIEW_CHECKS,
      },
      status: 'NEEDS_REVIEW',
      automaticProductionBinding: false,
      manualChecksRequired: request.manualChecksRequired,
    };
    await fs.writeFile(
      path.join(output, 'review.json'),
      JSON.stringify(metadata, null, 2)
    );
    const { product, source } = catalog;
    await fs.writeFile(path.join(output, 'group.json'), JSON.stringify({
      ...metadata, visualKey, profile, catalogSource: source,
      members: [{ sku, name: product.name, productHash: hash(JSON.stringify(product)), oldBinding: null }],
    }, null, 2), { flag: 'wx' });
    return metadata;
  } catch (error) {
    await fs.writeFile(
      path.join(output, 'review.json'),
      JSON.stringify(
        {
          status: error.httpStatus == null && !responseReceived
            ? 'REQUEST_OUTCOME_UNKNOWN' : 'FAILED',
          httpStatus: error.httpStatus ?? null,
          reason: error.message,
          automaticProductionBinding: false,
        },
        null,
        2
      )
    );
    throw error;
  }
}
