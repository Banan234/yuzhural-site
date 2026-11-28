import multicoreStrippingRule from '../../data/cableMulticoreVisualRules.json' with { type: 'json' };
import rules from '../../data/cableMulticoreCompositionRules.json' with { type: 'json' };

export function hasFourEqualRoundCores(profile) {
  return profile.cores === 4 && profile.geometry === 'round' &&
    profile.conductorShape === 'circular' && !profile.coreLayout && !profile.pairedGroupSize;
}

export function hasRoundThreePlusOneCores(profile) {
  const groups = profile.coreLayout?.sectionGroups;
  return profile.cores === 4 && profile.geometry === 'round' && profile.hasOuterJacket === true &&
    profile.conductorShape === 'circular' && !profile.pairedGroupSize && groups?.length === 2 &&
    groups.every(group => (group.conductorShape ?? profile.conductorShape) === 'circular') &&
    groups.some(group => group.count === 3) && groups.some(group => group.count === 1);
}

export function hasFourRoundCablePairs(profile) {
  return profile.cores === 8 && profile.pairedGroupSize === 2 &&
    profile.geometry === 'round' && profile.conductorShape === 'circular' && profile.hasOuterJacket === true;
}

export function deriveMulticoreComposition(profile, { historicalTargetedEdit = false } = {}) {
  if (historicalTargetedEdit || (!rules.types.includes(profile.visualizationType) && !usesScreenedVvgStripping(profile)))
    return null;
  return {
    version: rules.version,
    frame: rules.frame,
    bundle: hasFourEqualRoundCores(profile) ? rules.bundle :
      rules.bundle.split(' For four equal round cores')[0] + (hasRoundThreePlusOneCores(profile)
        ? ' Pack the four cores in a compact two-by-two cross-section, two in front and two offset in depth; never place the four tips in a single row or diagonal staircase. Put the reduced core in one of the four positions, preserving its target diameter.'
        : '') + (hasFourRoundCablePairs(profile)
        ? ' Arrange the four pair axes in a staggered two-by-two cross-section like four individual cores of a round cable. Each position holds one distinct twisted pair. Show eight separate tips. Each unmarked core keeps one continuous target color across the entire visible length, including both sides of its crossover. The front core has a crisp edge and occludes the back core without any blending or color swaps.'
        : ''),
    stripping: rules.stripping,
    review: rules.review,
  };
}

export function multicoreCompositionPrompt(contract) {
  if (!contract) return '';
  return ` MULTICORE GEOMETRY ${contract.version}: ${contract.frame} ${contract.bundle} ${contract.stripping} Verify manually: ${contract.review.join(', ')}.`;
}

export function multicoreCompositionReviewChecks(contract) {
  return contract?.version === rules.version ? rules.review : [];
}

/** Silhouette is measured from pixels; conductor and layer findings are observed separately. */
export function inspectMulticoreComposition(png, validation, profile, technical, observations) {
  const { width, height, data } = png;
  const { bounds, sha256 } = validation;
  const limits = rules.reviewLimits;
  const findings = [];
  const missing = [];
  const observed = observations?.sha256 === sha256 ? observations : null;
  const report = (code, condition) => { if (condition) findings.push(code); };
  if (!bounds) return { status: 'NEEDS_REVIEW', findings: ['empty-silhouette'], missing };
  const silhouetteCenter = (bounds.minY + bounds.maxY) / 2 / height;
  report('off-center-silhouette', Math.abs(silhouetteCenter - 0.5) > limits.centerOffsetCanvasHeight);
  report('possible-clipped-tips', bounds.minX < width * limits.minTipMarginCanvasWidth ||
    bounds.minY <= 0 || bounds.maxY >= height - 1);
  report('right-sheath-edge-missing', validation.compositionCheck.rightEdge.status !== 'EDGE_EVIDENCE_PRESENT');

  const tips = observed?.ends;
  if (!Array.isArray(tips) || !tips.every(tip =>
    Number.isFinite(tip.x) && Number.isFinite(tip.y) &&
    tip.x >= 0 && tip.x < width && tip.y >= 0 && tip.y < height)) {
    missing.push('annotated-metal-end-centers');
  } else {
    report('wrong-metal-end-count', tips.length !== technical.coreMetalEndCount);
    report('duplicate-metal-end-centers', new Set(tips.map(tip => tip.x + ':' + tip.y)).size !== tips.length);
    if (!tips.every(tip => typeof tip.complete === 'boolean')) missing.push('metal-end-visibility');
    report('incomplete-metal-end', tips.some(tip => tip.complete === false));
  }

  for (const [field, expected] of Object.entries({
    insulatedCoreCount: technical.insulatedCoreCount,
    conductorMaterial: profile.conductorMaterial,
    conductorConstruction: profile.conductorConstruction,
    conductorShape: profile.conductorShape,
    additionalConductorCount: 0,
  })) {
    if (observed?.[field] == null) missing.push(field);
    else report('profile-mismatch-' + field, observed[field] !== expected);
  }
  const colors = observed?.coreColors;
  if (!Array.isArray(colors)) missing.push('coreColors');
  else report('profile-mismatch-coreColors',
    JSON.stringify([...colors].sort()) !== JSON.stringify([...profile.coreColors].sort()));
  const roles = observed?.layerRoles;
  if (!Array.isArray(roles)) missing.push('layerRoles');
  else {
    const expected = new Set(technical.layers.map(layer => layer.role));
    for (const role of roles) if (!expected.has(role)) findings.push('unexpected-layer-' + role);
    for (const role of expected) if (!roles.includes(role)) findings.push('layer-not-visible-' + role);
  }

  let measurements;
  if (Array.isArray(tips) && tips.length === 4 && !missing.includes('annotated-metal-end-centers') &&
      hasFourEqualRoundCores(profile)) {
    const axis = measureMulticoreSheathAxis(png);
    if (!axis) missing.push('sheath-axis');
    else {
      const offsets = tips.map(({ x, y }) => (y - axis.slope * x - axis.intercept) / Math.hypot(1, axis.slope));
      const along = tips.map(({ x, y }) => (x + axis.slope * y) / Math.hypot(1, axis.slope));
      const spread = (Math.max(...offsets) - Math.min(...offsets)) / axis.diameter;
      const center = Math.abs(mean(offsets)) / axis.diameter;
      const staircaseOrder = orderedPairAgreement(along, offsets);
      const depthSpread = (Math.max(...along) - Math.min(...along)) / axis.diameter;
      measurements = {
        tipSpreadPerSheathDiameter: spread, tipCenterOffsetPerSheathDiameter: center,
        tipDepthSpreadPerSheathDiameter: depthSpread, staircaseOrder,
      };
      const threshold = limits.fourEqualRound;
      report('excessive-tip-spread', spread > threshold.maxTipSpreadSheathDiameter);
      report('core-group-off-axis', center > threshold.maxTipCenterOffsetSheathDiameter);
      report('diagonal-tip-staircase', staircaseOrder >= threshold.staircaseOrder &&
        depthSpread >= threshold.minStaircaseDepthPerSheathDiameter &&
        spread > threshold.maxTipSpreadSheathDiameter);
    }
  }
  return { status: 'NEEDS_REVIEW', findings, missing, measurements };
}

const mean = values => values.reduce((total, value) => total + value, 0) / values.length;
function orderedPairAgreement(a, b) {
  let concordant = 0, discordant = 0, pairs = 0;
  for (let i = 0; i < a.length; i++)
    for (let j = i + 1; j < a.length; j++) {
      pairs++;
      const direction = (a[i] - a[j]) * (b[i] - b[j]);
      if (direction > 0) concordant++;
      if (direction < 0) discordant++;
    }
  return Math.max(concordant, discordant) / pairs;
}

export function measureMulticoreSheathAxis({ width, height, data }) {
  const xs = [], ys = [], diameters = [];
  for (let x = Math.ceil(width * 0.76); x < width * 0.98; x += Math.max(1, Math.floor(width / 400))) {
    let top = height, bottom = -1;
    for (let y = 0; y < height; y++) {
      if (data[(y * width + x) * 4 + 3] < 128) continue;
      top = Math.min(top, y);
      bottom = y;
    }
    if (bottom <= top) continue;
    xs.push(x);
    ys.push((top + bottom) / 2);
    diameters.push(bottom - top + 1);
  }
  if (xs.length < 2) return null;
  const x = mean(xs), y = mean(ys);
  const slope = xs.reduce((sum, value, i) => sum + (value - x) * (ys[i] - y), 0) /
    xs.reduce((sum, value) => sum + (value - x) ** 2, 0);
  return { slope, intercept: y - slope * x, diameter: mean(diameters) / Math.hypot(1, slope) };
}

import strippingCompositionRule from '../../data/cableStrippingCompositionRules.json' with { type: 'json' };
export const usesScreenedVvgStripping = profile =>
  /^vvg(?:ng|e|[-]|$)/u.test(profile.family) && profile.shield === true &&
  profile.hasOuterJacket === true && profile.cores > 1;

export function deriveStrippingCompositionPreference(profile){
 if(usesScreenedVvgStripping(profile) || profile.hasOuterJacket!==true || !Number.isInteger(profile.cores) || profile.cores<2 || profile.constructionAllowsExtendedStripping===false)return null;
 return {...strippingCompositionRule,status:'CONDITIONAL_PREFERENCE_NOT_PIXEL_VERIFIED',pixelVerification:'MANUAL_REQUIRED'};
}
export function strippingCompositionPrompt(r, referencePosition = 1){
 if(!r)return '';
 return `FUTURE COMMON-SHEATH COMPOSITION PREFERENCE ${r.version}: where technically and visually appropriate, expose approximately 20-30% more INDIVIDUALLY INSULATED core length between the common jacket cut and metal ends than in the CURRENT selected APPROVED reference (INPUT ${referencePosition}). This is a conditional preference, not a mechanical transformation for every construction. Remove more common sheath, not more individual insulation. Keep bare metal length unchanged; no proportional metal extension. Keep global scale, pose, tilt, direction and tidy composition. No crowded cores, intersections, extra bends or stretched geometry. Preserve every documented layer and its readable step length. If this cannot be achieved naturally, retain safe construction and flag manual review rather than forcing extension. This is ONE 1.2-1.3 adjustment, replacing the older 1.2-1.25 multicore composition target for this request, NEVER multiplying the two. Do not modify or regenerate existing APPROVED. Rule: ${JSON.stringify(r)}.`;
}

export function deriveMulticoreStrippingRule(profile) {
  if (!multicoreStrippingRule.appliesTo.includes(profile.visualizationType)) return null;
  if (profile.constructionAllowsExtendedStripping === false)
    throw Error(
      'NEEDS_REVIEW: multicore stripping extension conflicts with confirmed construction'
    );
  return {
    ...multicoreStrippingRule,
    status: 'REQUIREMENTS_DEFINED_NOT_PIXEL_VERIFIED',
    pixelVerification: 'MANUAL_REQUIRED',
  };
}
export function multicoreStrippingPrompt(r) {
  if (!r) return '';
  return `PERMANENT MULTICORE STRIPPING AMENDMENT ${r.version}: this is the ONLY authorized exception to the original reference insulated-core stripping length. Increase ONLY the visible insulated-core length between the jacket cut and the bare metal by approximately ${Math.round((r.insulatedCoreExposedLengthRatio.min - 1) * 100)}-${Math.round((r.insulatedCoreExposedLengthRatio.max - 1) * 100)}% (ratio ${r.insulatedCoreExposedLengthRatio.min}-${r.insulatedCoreExposedLengthRatio.max}) compared with the current baseline. Remove a little more common outer jacket to expose more natural insulated-core length. Keep bare metallic conductor extensions EXACTLY the same length; do NOT lengthen bare copper. Keep core count, core diameters, colors, jacket wall thickness, global cable scale, camera, tilt, right-to-left direction, position and overall composition unchanged. Compact three-dimensional bundle, no long flat fan or unnatural stretching. ${r.constructionSafety} Do not change SIMPLE or LAYERED without MULTICORE. Previous APPROVED results are grandfathered without modification. Rule metadata: ${JSON.stringify(r)}.`;
}
