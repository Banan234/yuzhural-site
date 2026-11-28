import {
  enrichProductDetail,
  getEnrichmentDecision,
  usesOriginalDesignationForSpecs,
} from './catalogEnrichment.js';
import { applyExplicitSpecs } from './catalogExplicitSpecs.js';
import { applyCatalogAdditionalProfiles } from './catalogFamilyAdditional.js';
import { applyCatalogFamilyProfiles } from './catalogFamilyProfiles.js';
import { applyCatalogFamilyPilot } from './catalogFamilyPilot.js';
import { buildDescription, buildShortDescription, buildSpecs } from './catalogProductSpecs.js';
import { getCatalogDisplayDimensions } from './catalogDisplayDimensions.js';
export function prepareProductConstructionDetail(product, designationDecoded, onEnrichmentDecision) {
  const current = { ...product, designationDecoded };
  if (!current.specs) {
    // Prerender receives raw import records, whose stored decoder may predate
    // the current knowledge base. Derive specs from the same decoder as the API.
    const dimensions = getCatalogDisplayDimensions(current);
    current.specs = buildSpecs(current);
    current.shortDescription ||= buildShortDescription(current);
    if (dimensions) current.displayDimensions = dimensions;
    if (dimensions?.diameter) current.conductorDiameter = dimensions.diameter;
  }
  const decision = getEnrichmentDecision(current, designationDecoded);
  onEnrichmentDecision?.(decision);
  const detail = enrichProductDetail(current, designationDecoded, undefined, decision);
  const familyDetail = applyCatalogAdditionalProfiles(
    applyCatalogFamilyProfiles(
      applyCatalogFamilyPilot(detail, designationDecoded),
      designationDecoded
    ),
    designationDecoded
  );
  return {
    ...applyExplicitSpecs(
      familyDetail,
      usesOriginalDesignationForSpecs(product, designationDecoded)
        ? designationDecoded
        : familyDetail.designationDecoded
    ),
    ...(!familyDetail.catalogContent?.text &&
      familyDetail.description ===
        buildDescription(current, current.category, current.unit, current.stock) && {
        descriptionIsFallback: true,
      }),
  };
}
