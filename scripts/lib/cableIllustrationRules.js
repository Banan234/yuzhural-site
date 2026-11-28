import { createHash } from 'node:crypto';
import registry from '../../data/cableIllustrationRules.json' with { type: 'json' };
import cutQualityPolicy from '../../data/cableVvgCutQuality.json' with { type: 'json' };
import { buildCableTechnicalProfile, deriveLayerContactRule } from './cableTechnicalProfile.js';
import { deriveMulticoreComposition, deriveStrippingCompositionPreference, usesScreenedVvgStripping, hasFourEqualRoundCores } from './cableMulticoreComposition.js';

export const cableIllustrationRules = registry;
export const cableIllustrationRulesHash = createHash('sha256')
  .update(JSON.stringify(registry)).digest('hex');

const scopes = {
  all: () => true,
  pipeline: () => true,
  screen: context => context.technical.screen.present,
  fire: context => context.technical.fireBarrier,
  contact: context => context.contact.mode === 'CONFIRMED_DIRECT_CONTACT',
  multicore: context => Boolean(context.multicore),
  screenedVvg: context => context.screenedVvg,
  extended: context => Boolean(context.extended) && !context.screenedVvg,
  vvg: context => Boolean(context.cutQuality),
  vvgz: context => context.cutQuality?.mode === 'flush-filling',
};

export function selectCableIllustrationRules(profile, technical, { editTarget = false } = {}) {
  const context = {
    technical,
    screenedVvg: usesScreenedVvgStripping(profile),
    contact: deriveLayerContactRule(profile, technical),
    multicore: deriveMulticoreComposition(profile, { historicalTargetedEdit: editTarget }),
    extended: !editTarget && deriveStrippingCompositionPreference(profile),
    cutQuality: vvgCutQuality(profile, technical),
  };
  return registry.rules.filter(rule => scopes[rule.scope](context));
}

export function assertCableIllustrationPrompt(rules, prompt) {
  for (const rule of rules)
    if (rule.marker && !prompt.includes(rule.marker))
      throw Error('Mandatory cable rule missing from request: ' + rule.id);
}

export function buildCableCompositionContract(profile, { editTarget, multicoreComposition, strippingComposition, multicoreStripping } = {}) {
  const screened = usesScreenedVvgStripping(profile);
  const roundedControlBundle = profile.family === 'akvvg' && profile.geometry === 'round' &&
    profile.hasOuterJacket === true && profile.cores >= 19 && !profile.pairedGroupSize && !profile.coreLayout;
  const holdCabBundle = profile.family === 'pvclvsls(a)' && profile.cores === 10 &&
    profile.geometry === 'round' && profile.hasOuterJacket === true && !profile.pairedGroupSize;
  return {
    version: cableIllustrationRules.version,
    rulesSha256: cableIllustrationRulesHash,
    framing: 'horizontal with protected slight tilt, all tips intact, roughly 80–90% width where practical, intact cable continuing right',
    layout: hasFourEqualRoundCores(profile) ? 'compact in depth; four equal circular cores in two staggered pairs'
      : roundedControlBundle || holdCabBundle
        ? 'compact rounded bundle following the round jacket opening, filled centre, softly staggered tip positions without straight rows, diamond or hexagonal corners; straight core axes parallel to the jacket; one fully visible end per core'
        : 'preserve target cross-section and core arrangement; keep the visible ends compact',
    cutPlane: 'match documented interfaces; interstitial fill must stay within the jacket cut plane',
    insulationExposure: screened ? 'SCREENED_COMPACT' :
      editTarget ? 'EXPLICIT_EDIT_ONLY' : strippingComposition || multicoreStripping || 'PROTECTED_BASELINE',
    multicoreComposition,
    prohibitedChanges: ['core count', 'core geometry', 'materials', 'layer inventory', 'layer order'],
  };
}

export const VVG_CUT_REVIEW_LABELS = {
  flushFilling: 'Заполнение видно только между жилами у плоскости среза; выступающего рукава нет',
  compactPack: 'Компактная укладка без чрезмерных пустот по периметру, с целыми и раздельными жилами',
};

export function vvgCutQuality(profile, contract) {
  if (!profile || !/^vvg(?:ng|-|$)/u.test(profile.family) ||
      profile.geometry !== 'round' || profile.cores < 2 || profile.hasOuterJacket !== true ||
      profile.shield || profile.armor || profile.specialElements?.length) return null;
  const { interstitialFilling, innerSheath } = contract ?? buildCableTechnicalProfile(profile);
  if (innerSheath.status === 'present') return null;
  return {
    version: cutQualityPolicy.revision,
    mode: interstitialFilling.status === 'present' ? 'flush-filling' : 'compact-pack',
    checks: interstitialFilling.status === 'present' ? ['flushFilling', 'compactPack'] : ['compactPack'],
  };
}

export function vvgCutPrompt(quality) {
  if (!quality) return '';
  const filling = quality.mode === 'flush-filling'
    ? 'The PVC fill must end flush in the same oblique cut plane as the common jacket lip. It is visible only in the pockets BETWEEN insulated cores inside the lip. No fill may extend left of that plane along the cable axis, form a continuous exposed rim, or become a protruding sleeve. Keep the fill; no separate inner sheath. Preserve the number, spatial arrangement and axes of the insulated cores, their wall thickness and stripping length, and the geometry of the outer jacket.'
    : 'Close excess perimeter space by compactly packing the separate insulated cores inside the jacket opening. Keep realistic jacket wall thickness and distinct core boundaries. Do not add filler or a separate sleeve, intersect, merge or deform cores.';
  return ` ${quality.version}: ${filling} Preserve all exposed copper ends, the natural cable shape and the protected scale.`;
}
