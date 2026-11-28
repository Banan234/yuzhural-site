import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { cableDisplaySource, getGeneratedProductImage, getCableApproval } from '../shared/productImages.js';
import { loadCableImageStyle } from './lib/cableImageStyle.js';
import { acquirePriceImportLock } from './lib/importLock.js';
import { migrateCableReviewRecords } from './lib/cableReviewPolicy.js';
import { migrateCablePaymentAliases } from './lib/cableGenerationClaims.js';
import { loadCableApprovalProfiles } from './lib/cableApprovedResults.js';

const read = file => fs.readFile(file, 'utf8').then(JSON.parse);

import { cableSectionVariantReader, readCableCatalogProfile, readHistoricalCableDisplayProfile, CATALOG_CABLE_VERSION } from './lib/cableCatalogProfile.js';
import { cableReusableConstructionKey, CABLE_CATALOG_REUSE, cableSharedVisualKey, CABLE_SHARED_VISUAL_REUSE, cableSchematicSignature, CABLE_SCHEMATIC_REUSE, isExactCableImageReuseCompatible } from './lib/cableReferenceCompatibility.js';
import { classifyPracticalCableVisualProduct } from './lib/familyVisualRules.js';
import rules from '../data/cableVisualClassificationRules.json' with { type: 'json' };
import familyVisualRules from '../data/familyVisualRules.json' with { type: 'json' };
import knowledge from '../shared/designationKnowledgeBase.json' with { type: 'json' };
import colorRules from '../data/cableImageColors.json' with { type: 'json' };
import {
  getVvgIllustrationSignature,
  getVvgProductIllustrationSignature,
  VVG_TYPICAL_ILLUSTRATION,
} from './lib/cableVvgIllustration.js';

const context = { rules, familyVisualRules, knowledge, colorRules };
const classifications = new WeakMap();

export function matchesApprovedCableConstruction(product, approval, illustration, catalog, { published = false } = {}) {
  if (illustration?.policy === CABLE_CATALOG_REUSE) {
    const profile = (catalog ?? readCableCatalogProfile(product)).profile;
    const approved = illustration.profile;
    const key = cableReusableConstructionKey(profile);
    return Boolean(key && approved &&
      createHash('sha256').update(JSON.stringify(approved)).digest('hex') === approval.profileHash &&
      key === cableReusableConstructionKey(approved));
  }
  if ([CABLE_SCHEMATIC_REUSE, CABLE_SHARED_VISUAL_REUSE].includes(illustration?.policy)) {
    const key = illustration.policy === CABLE_SHARED_VISUAL_REUSE ? cableSharedVisualKey : cableSchematicSignature;
    const profile = (catalog ?? readCableCatalogProfile(product, { published })).profile;
    const options = { legacy: published };
    const signature = key(profile, options);
    return Boolean(signature && illustration.profile &&
      createHash('sha256').update(JSON.stringify(illustration.profile)).digest('hex') === approval.profileHash &&
      signature === key(illustration.profile, options));
  }
  if (approval.technicalSourceVersion === CATALOG_CABLE_VERSION) {
    catalog ??= readCableCatalogProfile(product, { published });
    return Boolean(catalog.profile && catalog.visualKey === approval.visualKey &&
      createHash('sha256').update(JSON.stringify(catalog.profile)).digest('hex') === approval.profileHash);
  }
  let result = classifications.get(product);
  if (!result) {
    result = classifyPracticalCableVisualProduct(product, context);
    classifications.set(product, result);
  }
  const profile = result.visualProfile;
  if (illustration?.policy === VVG_TYPICAL_ILLUSTRATION) {
    const approvedProfile = illustration.profile;
    const signature = getVvgProductIllustrationSignature(product, result);
    return Boolean(
      signature && approvedProfile &&
      createHash('sha256').update(JSON.stringify(approvedProfile)).digest('hex') === approval.profileHash &&
      signature === getVvgIllustrationSignature(approvedProfile)
    );
  }
  if (!isExactCableImageReuseCompatible(result, approval)) return false;

  if (profile.productType !== 'power-cable') return true;
  const section = Number(product.crossSection);
  const voltage = Number(product.voltage);
  if (!profile.shield && (voltage >= 6 || (!profile.armor && voltage >= 3)))
    return false;
  if (
    profile.conductorConstruction === 'solid' &&
    profile.conductorMaterial === 'copper' &&
    section > 50
  )
    return false;
  if (
    profile.conductorMaterial === 'aluminium' &&
    profile.conductorShape === 'circular' &&
    profile.cores > 1 &&
    section >= 25
  )
    return false;
  // The reviewed simple three-core aluminium images have no separate inner sheath.
  return !(
    profile.conductorMaterial === 'aluminium' &&
    profile.cores === 3 &&
    ['avvg', 'avvgng-a-ls'].includes(profile.family) &&
    section > 10
  );
}

export async function normalizeCableDisplayBindings({ products, mapping, registry, publicDir, approvalProfiles = [] }) {
  const rows = Map.groupBy(products, product => product.sku);
  if (mapping.displayVersion === 1) {
    const next = { ...mapping, bySku: { ...mapping.bySku } };
    const readProfile = cableSectionVariantReader(products);
    const archiveKeys = new Map(approvalProfiles.filter(({ key }) => key).map(({ entry, key }) => [entry, key]));
    const rejected = {};
    const hashes = new Map();
    let migrated = 0;
    for (const product of products) {
      const { sku } = product;
      const entry = mapping.bySku[sku];
      if (!entry?.display) continue;
      if (rows.get(sku).length !== 1) throw Error('Ambiguous assigned SKU: ' + sku);
      const source = cableDisplaySource(product);
      if (source === entry.display.source) continue;
      const image = getGeneratedProductImage(product, mapping, registry, readProfile);
      if (!image) continue;
      const oldKey = cableReusableConstructionKey(readHistoricalCableDisplayProfile(product).profile);
      const currentKey = cableReusableConstructionKey(readCableCatalogProfile(product).profile);
      const approval = getCableApproval(registry, entry.visualKey, entry.sha256);
      const storedProfile = entry.typicalIllustration?.profile;
      const approvedKey = archiveKeys.get(approval) ??
        (storedProfile && createHash('sha256').update(JSON.stringify(storedProfile)).digest('hex') === approval?.profileHash
          ? cableReusableConstructionKey(storedProfile) : null);
      if (!currentKey || (oldKey !== currentKey && approvedKey !== currentKey)) {
        rejected[sku] = 'construction-key-changed';
        continue;
      }
      if (!hashes.has(image)) hashes.set(image,
        fs.readFile(path.join(publicDir, image.slice(1)))
          .then(bytes => createHash('sha256').update(bytes).digest('hex')));
      if (await hashes.get(image).catch(() => null) !== entry.sha256) {
        rejected[sku] = 'public-png-sha-mismatch';
        continue;
      }
      next.bySku[sku] = { ...entry, display: { ...entry.display, source } };
      if (getGeneratedProductImage(product, next, registry, readProfile) !== image)
        throw Error('Display migration changed assignment: ' + sku);
      migrated++;
    }
    return { mapping: next, migrated, rejected };
  }
  const next = { ...mapping, displayVersion: 1, bySku: { ...mapping.bySku } };
  const rejected = {};
  const hashes = new Map();
  let migrated = 0;
  for (const [sku, entry] of Object.entries(mapping.bySku ?? {})) {
    const [product] = rows.get(sku) ?? [];
    let image = product && getGeneratedProductImage(product, mapping, registry);
    const approval = getCableApproval(registry, entry.visualKey, entry.sha256);
    if (!image && product && approval && entry.typicalIllustration?.policy !== CABLE_CATALOG_REUSE &&
        matchesApprovedCableConstruction(product, approval, entry.typicalIllustration, undefined, { published: entry.conductorAware !== true })) {
      const candidate = { ...entry, display: { sku, source: cableDisplaySource(product) } };
      image = getGeneratedProductImage(product, { bySku: { [sku]: candidate } }, registry);
      if (image) {
        next.bySku[sku] = candidate;
        migrated++;
      }
    }
    if (!image) {
      rejected[sku] = product ? 'assignment-rejected-by-original-policy' : 'sku-absent';
      continue;
    }
    if (rows.get(sku).length !== 1) throw Error('Ambiguous assigned SKU: ' + sku);
    if (!hashes.has(image)) {
      const bytes = await fs.readFile(path.join(publicDir, image.slice(1)));
      hashes.set(image, createHash('sha256').update(bytes).digest('hex'));
    }
    if (hashes.get(image) !== entry.sha256) throw Error('Public PNG SHA mismatch: ' + sku);
  }
  return { mapping: next, migrated, rejected };
}

export async function migrateCableDisplayBindings(root) {
  const release = await acquirePriceImportLock(path.join(root, 'data/.price-import.lock'));
  if (!release) throw Error('Catalog is being updated');
  try {
    await loadCableImageStyle(root);
    const mappingFile = path.join(root, 'shared/generatedProductImages.json');
    const [products, mapping, registry] = await Promise.all([
      read(path.join(root, 'data/catalog-current/products.json')),
      read(mappingFile),
      read(path.join(root, 'data/cable-approved-results/registry.json')),
    ]);
    const { mapping: next, migrated, rejected } = await normalizeCableDisplayBindings({
      products, mapping, registry, publicDir: path.join(root, 'public'),
      approvalProfiles: (await loadCableApprovalProfiles(root, registry)).profiles,
    });
    if (!migrated && mapping.displayVersion === next.displayVersion) return { migrated, rejected };
    const stage = mappingFile + '.migration';
    await fs.writeFile(stage, JSON.stringify(next, null, 2) + '\n', { flag: 'wx' });
    await fs.rename(stage, mappingFile);
    return { migrated, rejected };
  } finally {
    await release();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = process.cwd();
  const mode = process.argv[2];
  if (!['--isolated-copy', '--historical-indexes', '--display-preview', '--apply-display'].includes(mode))
    throw Error('Expected --isolated-copy, --historical-indexes, --display-preview or --apply-display');
  if (mode === '--display-preview') {
    await loadCableImageStyle(root);
    const [products, mapping, registry] = await Promise.all([
      read(path.join(root, 'data/catalog-current/products.json')),
      read(path.join(root, 'shared/generatedProductImages.json')),
      read(path.join(root, 'data/cable-approved-results/registry.json')),
    ]);
    const { migrated, rejected } = await normalizeCableDisplayBindings({
      products, mapping, registry, publicDir: path.join(root, 'public'),
      approvalProfiles: (await loadCableApprovalProfiles(root, registry)).profiles,
    });
    console.log(JSON.stringify({ migrated, rejected }));
  } else if (mode === '--isolated-copy' || mode === '--apply-display') {
    console.log(JSON.stringify(await migrateCableDisplayBindings(root), null, 2));
  } else {
    const release = await acquirePriceImportLock(path.join(root, 'data/.price-import.lock'));
    if (!release) throw Error('Catalog is being updated');
    try {
      await loadCableImageStyle(root);
      const products = await read(path.join(root, 'data/catalog-current/products.json'));
      const decisions = await migrateCableReviewRecords(root);
      const { profiles } = await loadCableApprovalProfiles(root);
      const payments = await migrateCablePaymentAliases(root, products, readCableCatalogProfile, profiles);
      console.log(JSON.stringify({ decisions, payments }, null, 2));
    } finally {
      await release();
    }
  }
}
