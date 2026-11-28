import { hasFourRoundCablePairs, hasRoundThreePlusOneCores } from './cableMulticoreComposition.js';
import { getCableApproval } from '../../shared/productImages.js';
import { blocksCableReuse } from './cableReviewPolicy.js';
import { deriveOuterSheathGeometry } from './cableOuterSheathGeometry.js';
import { CABLE_STYLE_REVIEW_CHECKS } from './cableCoreGeometry.js';
import { cableReusableConstructionKey } from './cableReferenceCompatibility.js';
import compositionRules from '../../data/cableMulticoreCompositionRules.json' with { type: 'json' };
import { cableFamilyScope } from './cableVisualClassification.js';
import { cablePermission, cableRegistryReview } from './cableReviewPolicy.js';
import { cableIllustrationHold } from './cableIllustrationDefects.js';
import fs from 'node:fs/promises';
import path from 'node:path';
import { readApprovedCableArchive } from './cableApprovedResults.js';
import { isCableReferenceCompatible } from './cableReferenceCompatibility.js';
import { buildCableTechnicalProfile, visibleCableSpecialElements } from './cableTechnicalProfile.js';

const equal = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const tinnedCopperFinishSha = '44db8722df56940e5df2dadced00e3ad8b439e21604852e1da9059205a0b17f7';
const wireLayerReferences = [
  ['inner-insulation', 'thin fibrous yarn winding', 'f8418a63f9686c72edfb9ab86d90420b63d952fe9dfa7d95d210385d73a203bc'],
  ['inner-insulation', 'radiation-crosslinked polyethylene inner insulation', 'a53f20310a53f6a3f52b75c1bb5bd17e19bf07f9bab7e5a4dd4a1fc6e3da4e05'],
  ['separator', 'lacquered textile braid over PVC and below the overall screen', 'c855863002810d76cf6c2abe6d9aab007e65f47b45a20fe6d829171076c9427c'],
  ['outer-jacket', 'woven glass-fibre braid impregnated with heat-resistant varnish', '98d3c2bae649eff7930bef7b59e18e149228a5b87f223b90514a15e62a0c140b'],
  ['individual-insulation', 'glass-fibre overwrap of combined glass-PTFE insulation', '67c9ff6c124802a864c393267814046a11605a3d99bc9ee3198c99af2e476740'],
  ['individual-insulation', 'lacquer-impregnated heat-resistant fibrous insulation', '7e5fa7683d3b6b226c6d77d4c4851ea4a7e22c29c482500c11e0da398a78aa84'],
];
const semiconductingScreenReferenceSha = '990a992e25a48bc5a3dc8dc273b3ab0e3e3bb0c312a80d3bd6a09766c1ce49a1';
const twoTwistedPairsReferenceSha = 'a6de461d9e7d056dcc6439116b8d731ae56310c017e97dd9a91843a1e2f9ccb5';
const twistedPairReferenceShas = [
  twoTwistedPairsReferenceSha,
  '85c429a3328cb403ed6118f9f4f31730b7c5a91e26f0abeaaf576318b920f855',
  '706cd4edacdeb2987e8b268e8aa21d4712bda5418651949ef8604ea2a35edbd1',
];
const match = (a, b, fields) => fields.every(field => equal(a[field], b[field]));

const referenceUses = {
  GEOMETRY_MATCH: 'compatible spatial arrangement, axial stripping and spacing of the contract-listed layer steps',
  LAYOUT_REFERENCE: 'packing in depth, separation of visible tips and alignment with the sheath axis',
  SHEATH_REFERENCE: 'outer sheath silhouette and cut-edge appearance',
  STYLE_ONLY: 'local material rendering and texture only; the protected first input governs style',
};

function layers(profile) {
  const contract = buildCableTechnicalProfile(profile);
  return {
    innerSheath: contract.innerSheath,
    outerSheath: contract.outerSheath.status,
    filling: contract.interstitialFilling,
    separator: contract.separator ?? profile.technicalConstruction?.separator ?? null,
    roles: contract.layers.map(layer => layer.role),
    materials: contract.layers.map(layer => [layer.role,
      layer.material ?? (layer.role === 'outer-jacket'
        ? profile.technicalConstruction?.outerSheathMaterial ?? profile.outerJacketMaterial ?? null : null),
      layer.placement ?? null]),
    armorType: contract.armor.type,
    screenVisualVersion: contract.screenVisualStandard?.version ?? null,
  };
}

/** Lexicographic priorities keep family preference from outweighing real geometry. */
export function compareCableReferenceProfile(reference, target) {
  if (!isCableReferenceCompatible(reference, target)) return null;
  let referenceLayers;
  try {
    referenceLayers = layers(reference);
  } catch {
    // An older permission is preserved, but incomplete anatomy cannot guide a new request.
    return null;
  }
  const targetLayers = layers(target);
  // Geometry permissions depend on visible layers and their placement.
  const conflicts = referenceLayers.materials.some(([role, material, placement]) =>
    targetLayers.materials.some(([targetRole, targetMaterial, targetPlacement]) => targetRole === role &&
      ((!['outer-jacket', 'inner-sheath', 'interstitial-filling', 'individual-insulation'].includes(role) &&
          material != null && targetMaterial != null && material !== targetMaterial) ||
        (placement != null && targetPlacement != null && placement !== targetPlacement &&
          !(role === 'screen' && referenceLayers.screenVisualVersion &&
            referenceLayers.screenVisualVersion === targetLayers.screenVisualVersion)))));
  if (conflicts) return null;
  const sameConstruction = match(reference, target, [
    'productType', 'conductorShape', 'geometry', 'conductorMaterial', 'conductorConstruction', 'conductorFinish',
  ]);
  const sameLayout = match(reference, target, ['cores', 'coreLayout', 'pairedGroupSize']);
  const absentFromImage = layer => layer.status !== 'present';
  const sameVisibleLayer = (a, b) => (absentFromImage(a) && absentFromImage(b)) ||
    (a.status === b.status && equal(a.placement, b.placement));
  const sameSheaths = referenceLayers.outerSheath === targetLayers.outerSheath &&
    sameVisibleLayer(referenceLayers.innerSheath, targetLayers.innerSheath) &&
    sameVisibleLayer(referenceLayers.filling, targetLayers.filling) &&
    equal(referenceLayers.separator, targetLayers.separator);
  const sameLayers = match(referenceLayers, targetLayers, ['roles', 'armorType', 'screenVisualVersion']) &&
    equal(visibleCableSpecialElements(reference).sort(), visibleCableSpecialElements(target).sort());
  if (referenceLayers.roles.some(role => !targetLayers.roles.includes(role))) return null;
  const sameComposition = reference.visualizationType === target.visualizationType;
  const role = sameConstruction && sameLayout && sameSheaths && sameLayers && sameComposition
    ? 'GEOMETRY_MATCH'
    : sameConstruction && sameComposition &&
        referenceLayers.innerSheath.status !== 'present' &&
        reference.cores > 1 && target.cores > 1 &&
        !reference.coreLayout && !target.coreLayout &&
        equal(reference.pairedGroupSize, target.pairedGroupSize)
      ? 'LAYOUT_REFERENCE'
      : sameSheaths && sameLayers && reference.hasOuterJacket && sameConstruction
        ? 'SHEATH_REFERENCE'
        : 'STYLE_ONLY';
  return {
    role,
    allowedUse: referenceUses[role],
    usefulStyle: sameLayers && sameComposition &&
      Boolean(target.outerJacket) && reference.outerJacket === target.outerJacket &&
      equal(reference.coreColors, target.coreColors),
    rank: [
      Number(sameConstruction), Number(sameLayout), Number(sameSheaths), Number(sameLayers),
      Number(sameComposition), -Math.abs(reference.cores - target.cores),
      Number(reference.family === target.family),
      Number(equal(reference.coreColors, target.coreColors)),
    ],
  };
}

function compareReferenceRanks(a = [], b = []) {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const difference = (b[i] ?? 0) - (a[i] ?? 0);
    if (difference) return difference;
  }
  return 0;
}

export function compareCableGenerationPriority(a, b) {
  const best = references => (references ?? [])
    .filter(reference => reference.role === 'FAMILY_PRIMARY' || reference.role === 'GEOMETRY_MATCH')
    .map(reference => [1, ...(reference.rank ?? [0, Number(reference.role === 'GEOMETRY_MATCH')])])
    .sort(compareReferenceRanks)[0];
  return compareReferenceRanks(best(a.references), best(b.references)) || b.count - a.count;
}

const referenceErrors = new WeakMap();

export async function loadApprovedStyleReferences(root, { registry, onError } = {}) {
  const archive = path.join(root, 'data/cable-approved-results');
  registry ??= await fs.readFile(path.join(archive, 'registry.json')).then(JSON.parse).catch(error => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (!registry) return [];
  const library = [];
  const errors = new Map();
  referenceErrors.set(library, errors);
  for (const entry of [...Object.values(registry.byVisualKey), ...Object.values(registry.alternativesBySha256 ?? {})]) {
    if (cableIllustrationHold(entry.sha256) || entry.status !== 'APPROVED') continue;
    try {
      const pending = cableRegistryReview(registry, entry.sha256);
      if (!pending?.reference && entry.APPROVED_AS_REFERENCE !== true) continue;
      const { dir, approval, group } = await readApprovedCableArchive(root, entry);
      const permission = cablePermission(registry, entry, 'reference', approval);
      if (!permission) continue;
      library.push({ path: path.join(dir, 'image.png'), sha256: entry.sha256, visualKey: entry.visualKey, profile: group.profile, technicalLayers: group.technicalProfile?.layers, familyAnchor: group.familyAnchor === true, reviewedCoreLayout: group.manualReview?.observations?.coreLayout ?? compositionRules.reviewedGeometryBySha256?.[entry.sha256] ?? null, archiveOnly: entry.archiveOnly === true, approvalStatus: approval.status, permission,
        preferredRole:pending?.referenceScope?.preferredRole, preferenceAt:registry.reviewBySha256?.[entry.sha256]?.at(-1)?.at });
    } catch (error) {
      errors.set(entry.sha256, error);
      onError?.(entry, error);
    }
  }
  return library;
}

/** Select the two independent image roles for a new cable illustration. */
export async function selectCableGenerationReferences(root, target, { excludeSha256, layout, preferred, referenceLibrary, registry } = {}) {
  const library = referenceLibrary ?? await loadApprovedStyleReferences(root, { registry });
  const scope = cableFamilyScope(target.family);
  const pairTwistExample = entry => (preferred?.geometry === entry.sha256 || twistedPairReferenceShas.includes(entry.sha256)) &&
    target.pairedGroupSize === 2 &&
    entry.profile.pairedGroupSize === 2 &&
    (entry.sha256 === twoTwistedPairsReferenceSha ? (target.cores === 4 || hasFourRoundCablePairs(target)) && entry.profile.cores === 4 : entry.profile.cores === 2) &&
    [entry.profile, target].every(profile => profile.geometry === 'round');
  const semiconductingScreenExample = entry => entry.sha256 === semiconductingScreenReferenceSha &&
    entry.profile.technicalConstruction?.semiconductingScreens === true &&
    target.technicalConstruction?.semiconductingScreens === true &&
    match(entry.profile, target, ['cores', 'conductorMaterial', 'conductorConstruction',
      'conductorShape', 'geometry', 'shield', 'armor', 'hasOuterJacket']) &&
    equal(layers(entry.profile).roles, layers(target).roles);
  const available = library.filter(entry => entry.sha256 !== excludeSha256 &&
    (!entry.profile.schematicAssumptions || semiconductingScreenExample(entry)));
  const semiconductingScreenReference = available.find(semiconductingScreenExample);
  const pin = compositionRules.pinnedFiveCoreGeometry;
  const pinnedGeometry = target.cores === 5 && target.geometry === 'round' &&
    target.hasOuterJacket === true && target.conductorShape === 'circular' &&
    !target.pairedGroupSize && !target.coreLayout && !target.sectionKey
    ? pin : null;
  for (const sha of [preferred?.primary, pinnedGeometry?.sha256 ?? preferred?.geometry]) {
    const error = referenceErrors.get(library)?.get(sha);
    if (error && !available.some(entry => entry.sha256 === sha)) throw error;
  }
  if (pinnedGeometry && !available.some(entry => entry.sha256 === pinnedGeometry.sha256))
    throw Object.assign(new Error('Закреплённый геометрический референс пяти жил недоступен или лишён разрешения.'), { queueStatus: 'NEEDS_REVIEW' });
  const preference = (role, a, b) => {
    const first = a.preferredRole === role, second = b.preferredRole === role;
    return Number(second)-Number(first) || (first && second ?
      String(b.preferenceAt).localeCompare(String(a.preferenceAt)) : 0);
  };
  const local = available.filter(entry => scope && cableFamilyScope(entry.profile.family) === scope)
    .flatMap(entry => {
      const comparison = compareCableReferenceProfile(entry.profile, target);
      return comparison ? [{ ...entry, ...comparison }] : [];
    })
    .sort((a, b) => preference('FAMILY_PRIMARY',a,b) || Number(b.familyAnchor) - Number(a.familyAnchor) ||
      Number(b.permission === 'PRIMARY') - Number(a.permission === 'PRIMARY') ||
      Number(b.role === 'GEOMETRY_MATCH') - Number(a.role === 'GEOMETRY_MATCH') ||
      Math.abs(a.profile.cores - target.cores) -
      Math.abs(b.profile.cores - target.cores) || a.visualKey.localeCompare(b.visualKey));
  const shared = cableReusableConstructionKey(target);
  const outside = available.filter(entry => cableFamilyScope(entry.profile.family) !== scope &&
    (compareCableReferenceProfile(entry.profile, target)?.role === 'GEOMETRY_MATCH' ||
      (shared && shared === cableReusableConstructionKey(entry.profile))));
  const chosenPrimary = preferred?.primary && [...local,...outside].find(row => row.sha256 === preferred.primary);
  const primary = chosenPrimary ||
    (semiconductingScreenReference?.sha256 !== preferred?.geometry && semiconductingScreenReference) ||
    local.find(row => row.sha256 !== preferred?.geometry);
  if (preferred?.primary && !chosenPrimary) throw Object.assign(new Error('Основной референс недоступен или конструктивно несовместим.'), { queueStatus: 'NEEDS_REVIEW' });
  const fourCorePackingSha = 'd8e8faf614b7ca0369b29546e9fed97972902bc0a713120acb1cde80c0b04692';
  const fourCorePackingExample = entry => hasRoundThreePlusOneCores(target) && entry.sha256 === fourCorePackingSha;
  const pairPackingExample = hasFourRoundCablePairs(target) && !preferred?.primary &&
    available.find(entry => entry.sha256 === fourCorePackingSha);
  const geometryOptions = library.filter(entry => entry.sha256 !== excludeSha256 &&
      (!entry.profile.schematicAssumptions || pairTwistExample(entry)) &&
      (pairTwistExample(entry) || fourCorePackingExample(entry) || match(entry.profile, target, ['cores', 'geometry', 'hasOuterJacket', 'pairedGroupSize', 'coreLayout', 'conductorShape'])) &&
      (pinnedGeometry?.sha256 === entry.sha256 ||
        (!(layout?.requiresReviewedLayout || entry.reviewedCoreLayout) || entry.reviewedCoreLayout === layout?.id)))
    .sort((a, b) => preference('GEOMETRY_MATCH',a,b) || Number(cableFamilyScope(b.profile.family) === scope) -
      Number(cableFamilyScope(a.profile.family) === scope) ||
      Number(b.permission === 'ADDITIONAL') - Number(a.permission === 'ADDITIONAL') ||
      a.visualKey.localeCompare(b.visualKey));
  const automaticPairGeometry = twistedPairReferenceShas
    .map(sha => geometryOptions.find(entry => entry.sha256 === sha && pairTwistExample(entry)))
    .find(Boolean);
  const flatVvgGeometry = target.family === 'avvg-p' && target.geometry === 'flat' &&
    target.cores === 3 && target.hasOuterJacket === true && !target.pairedGroupSize
    ? geometryOptions.find(entry => entry.permission === 'PRIMARY' &&
      entry.sha256 === '1f6b21ba5c8bc827bb065f4f2a41d105cad8e5ce8db3f48cbb4cdc769b8c5a43')
    : undefined;
  const geometryCandidates = geometryOptions.filter(row =>
    row.sha256 !== primary?.sha256 || row.sha256 === pinnedGeometry?.sha256);
  const chosenGeometry = preferred?.geometry && geometryOptions.find(row => row.sha256 === preferred.geometry);
  const geometric = pinnedGeometry
    ? geometryOptions.find(row => row.sha256 === pinnedGeometry.sha256)
    : chosenGeometry || flatVvgGeometry || automaticPairGeometry || geometryOptions.find(fourCorePackingExample) || geometryCandidates[0];
  if (pinnedGeometry && !geometric)
    throw Object.assign(new Error('Закреплённый референс пяти жил несовместим с компоновкой целевого кабеля.'), { queueStatus: 'NEEDS_REVIEW' });
  if (preferred?.geometry && !pinnedGeometry && !chosenGeometry) throw Object.assign(new Error('Геометрический референс недоступен или имеет другую компоновку.'), { queueStatus: 'NEEDS_REVIEW' });
  const role = (entry, name, allowedUse, prohibitedTransfer) => ({
    ...entry, role: name, allowedUse,
    rank: entry.rank ?? compareCableReferenceProfile(entry.profile, target)?.rank,
    evidence: {
      technicalFamily: entry.profile.family, approvalStatus: entry.approvalStatus, prohibitedTransfer,
    },
  });
  const fillingReference = !preferred?.primary &&
    buildCableTechnicalProfile(target).interstitialFilling.status === 'present' &&
    available.find(entry => entry.sha256 === '3df8ee1f6e752d2d8c9567951daa957440c3e138fa749143bfbc206ac6a155c8');
  const selected = [
    ...(primary && !pairPackingExample && !fillingReference && !(geometric?.sha256 === primary.sha256 && pairTwistExample(geometric)) ? [role(primary, 'FAMILY_PRIMARY',
      semiconductingScreenExample(primary)
        ? 'the axial spacing and relative thickness of the two semiconducting steps and the separate metallic screen, where consistent with the target contract'
        : 'family appearance, surface texture, lighting on cable surfaces only and stripping proportions where consistent with the target contract; use target colours and conductor metal only',
      ['core count or arrangement', 'any layer, colour or material that differs from the target contract', 'background, atmospheric lighting, haze, glow and cast shadows'])] : []),
    ...(pairPackingExample ? [role(pairPackingExample, 'LAYOUT_REFERENCE',
      'the staggered two-by-two positions only, with one twisted pair replacing each reference core',
      ['conductor count or diameter', 'colours', 'metals', 'layers', 'stripping lengths', 'style'])] : []),
    ...(geometric ? [role(geometric, 'GEOMETRY_MATCH',
      pinnedGeometry ? pinnedGeometry.instruction : pairTwistExample(geometric)
        ? geometric.sha256 === twoTwistedPairsReferenceSha
          ? 'the helical crossover inside each pair, with crisp occlusion and continuous insulation colour on each core'
          : 'the visible helical crossover of two insulated cores within one pair, repeated independently for every pair in the target'
        : fourCorePackingExample(geometric)
          ? 'the compact two-by-two packing in depth only; the target contract sets each diameter'
          : 'positions of the insulated cores only',
      ['colours', 'metal', 'stripping lengths', 'materials', 'screens', 'armor', 'fillers and other layers', 'style'])] : []),
  ];
  if (fillingReference) {
    const selectedShas = new Set(selected.map(entry => entry.sha256));
    if (selectedShas.has(fillingReference.sha256) || selectedShas.size < 2)
      selected.push(role(fillingReference, 'FILLING_DETAIL',
        'the clearly visible filler cross-section in the gaps between insulated cores, confined to the outer jacket cut plane',
        ['core count, arrangement, colours or metal', 'filler extending past the outer jacket cut', 'other layers or background']));
  }
  if (target.technicalConstruction) {
    const technical = buildCableTechnicalProfile(target);
    for (const [layerRole, material, sha256] of wireLayerReferences) {
      const matchesLayer = layer => layer.role === layerRole &&
        (layer.material ?? layer.appearance) === material;
      const targetLayer = technical.layers.find(matchesLayer);
      if (!targetLayer) continue;
      const entry = library.find(candidate => candidate.sha256 === sha256 &&
        candidate.sha256 !== excludeSha256 && candidate.technicalLayers?.some(layer =>
          matchesLayer(layer) && layer.scope === targetLayer.scope));
      if (!entry) continue;
      const uses = new Set(selected.map(candidate => candidate.sha256));
      if (uses.size === 2 && !uses.has(entry.sha256) && !preferred?.primary) {
        const index = selected.findIndex(candidate => candidate.role === 'FAMILY_PRIMARY');
        if (index !== -1) selected.splice(index, 1);
      }
      if (uses.has(entry.sha256) || new Set(selected.map(candidate => candidate.sha256)).size < 2) {
        selected.push(role(entry, 'LAYER_DETAIL', 'the texture and exposed axial step of ' + material,
          ['all other layers', 'conductor finish or strand count', 'colour, layout, scale or background']));
        break;
      }
    }
  }
  const finishReference = target.conductorMaterial === 'copper' && target.conductorFinish === 'tinned' &&
    library.find(entry => entry.sha256 === tinnedCopperFinishSha && entry.sha256 !== excludeSha256 &&
      entry.profile.conductorMaterial === 'copper' && entry.profile.conductorFinish === 'tinned');
  if (finishReference && new Set(selected.map(entry => entry.sha256)).size < 2)
    selected.push(role(finishReference, 'CONDUCTOR_FINISH',
      'the silver-grey lateral tin coating and the warm copper cut face only',
      ['jacket or insulation layers and colours', 'strand count, core count, geometry, composition or background']));
  return { selected, librarySize: library.length, compatibleReferenceCount: selected.length,
    choices: { primary:local.map(row => row.sha256), geometry:geometryCandidates.map(row => row.sha256) },
    groupChoices: { primary:[...local,...outside].map(row => row.sha256), geometry:geometryOptions.map(row => row.sha256) },
    ranking: selected.map(({ visualKey, role }) => ({ visualKey, role })) };
}

export async function findApprovedGeometryReference(root, profile, registry) {
  if (!profile) return null;
  let data;
  try {
    data = JSON.parse(
      await fs.readFile(path.join(root, 'data/cable-geometry-references.json'))
    );
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw e;
  }
  const r = data.references.find(
    (r) =>
      r.status === 'APPROVED' &&
      Object.entries(r.scope).every(
        ([k, v]) => JSON.stringify(profile[k]) === JSON.stringify(v)
      )
  );
  if (!r) return null;
  registry ??= JSON.parse(await fs.readFile(path.join(root, 'data/cable-approved-results/registry.json')));
  const master = getCableApproval(registry, r.visualKey, r.sha256);
  if (master?.status !== 'APPROVED' || master.draftDir !== r.draftDir ||
      blocksCableReuse(cableRegistryReview(registry, r.sha256)?.catalog))
    throw Object.assign(new Error('Approved geometry reference registry mismatch'), { queueStatus: 'NEEDS_REVIEW' });
  const { dir, approval } = await readApprovedCableArchive(root, master);
  if (deriveOuterSheathGeometry(profile) !== r.outerSheathGeometry ||
      !CABLE_STYLE_REVIEW_CHECKS.every(key => approval.checks?.[key] === true))
    throw Object.assign(new Error('Approved geometry reference integrity mismatch'), { queueStatus: 'NEEDS_REVIEW' });
  return { ...r, imagePath: path.join(dir, 'image.png') };
}
