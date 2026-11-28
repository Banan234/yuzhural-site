import { cablePermission } from '../scripts/lib/cableReviewPolicy.js';
import { cableReviewCheckAccepted } from '../scripts/lib/cableIllustrationDefects.js';
import { cableSectionVariantReader, readCableCatalogProfile, readHistoricalCableConductorProfile, readHistoricalCableDisplayProfile } from '../scripts/lib/cableCatalogProfile.js';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { CABLE_STYLE_REVIEW_CHECKS } from '../scripts/lib/cableCoreGeometry.js';
import { cableReusableConstructionKey, cableVisibleConstructionKey, CABLE_CATALOG_REUSE } from '../scripts/lib/cableReferenceCompatibility.js';
import imageStyle from '../cable-image-style.json' with { type: 'json' };
import responsiveImages from './responsiveImageManifest.json' with { type: 'json' };
import { matchesProductImageBinding } from './productImageIdentity.js';
import { isGeneratedCableImage } from './generatedCableImagePath.js';
import {
  isGenericProductImage,
  getProductImageFallback,
} from './productImageFallbacks.js';

export { PRODUCT_IMAGE_FALLBACKS } from './productImageFallbacks.js';

const clean = (value) => String(value || '').trim();
const mappingFile = new URL('./generatedProductImages.json', import.meta.url);
const registryFile = new URL(
  '../data/cable-approved-results/registry.json',
  import.meta.url
);
const productsFile = new URL('../data/catalog-current/products.json', import.meta.url);
let snapshot;
let sectionVariants;
const stagedPolicy = new AsyncLocalStorage();
const sourcePhotos = new Map(
  Object.entries(responsiveImages.images)
    .filter(([image]) => !isGeneratedCableImage(image))
    .flatMap(([image, data]) => data.variants.map(variant => [variant.src, image]))
);

function readImageFile(file) {
  try {
    const { ino, size, mtimeMs, ctimeMs } = statSync(file);
    const revision = [ino, size, mtimeMs, ctimeMs].join(':');
    return { revision, file };
  } catch {
    return { revision: 'missing', file };
  }
}

export function withCatalogImagePolicy(policy, callback) {
  return stagedPolicy.run(policy ?? readImageSnapshot(), callback);
}

function readImageSnapshot() {
  const staged = stagedPolicy.getStore();
  if (staged) return staged;
  const mapping = readImageFile(mappingFile);
  const registry = readImageFile(registryFile);
  const revision = mapping.revision + '/' + registry.revision;
  if (snapshot?.revision === revision) return snapshot;
  try {
    snapshot = {
      revision,
      manifest: JSON.parse(readFileSync(mapping.file, 'utf8')),
      registry: JSON.parse(readFileSync(registry.file, 'utf8')),
    };
  } catch {
    // A missing or unreadable policy must not fall back to an older approval.
    snapshot = { revision, manifest: {}, registry: {} };
  }
  return snapshot;
}

export function getCatalogImageRevision() {
  return readImageSnapshot().revision;
}

export function getCatalogPhoto(value) {
  const image = clean(value);
  if (isGenericProductImage(image)) return '';
  if (isGeneratedCableImage(image)) return sourcePhotos.get(image) || '';
  return image;
}

export function getCableApproval(registry, visualKey, sha256) {
  const entry = registry?.byVisualKey?.[visualKey];
  if (!sha256 || entry?.sha256 === sha256) return entry;
  const alternative = registry?.alternativesBySha256?.[sha256];
  return alternative?.visualKey === visualKey ? alternative : undefined;
}

export function approvedCableImagePath(approval) {
  return /^[a-f0-9]{64}$/u.test(approval?.draftKey || '')
    ? '/product-images/generated/style1_' + approval.draftKey + '.png'
    : '';
}

function readActiveSectionVariant(product) {
  const { revision } = readImageFile(productsFile);
  try {
    if (sectionVariants?.revision !== revision) {
      const products = JSON.parse(readFileSync(productsFile, 'utf8'));
      sectionVariants = { revision, bySku: new Map(products.map(row => [row.sku, row])),
        read: cableSectionVariantReader(products, { incremental: true }) };
    }
    const raw = sectionVariants.bySku.get(product.sku);
    if (raw?.sourceName === product.sourceName && raw?.id === product.id) return sectionVariants.read(raw);
  } catch {
    return null;
  }
  return null;
}

function matchesCurrentConstruction(product, approval, illustration, readProfile) {
  if (illustration?.policy !== CABLE_CATALOG_REUSE) return false;
  const approved = illustration.profile;
  if (!approved || createHash('sha256').update(JSON.stringify(approved)).digest('hex') !== approval.profileHash) return false;
  if (illustration.v4Key) {
    const catalog = (readProfile ?? readActiveSectionVariant)(product);
    if (!catalog?.profile || catalog.issues.length) return false;
    const options = { planning: true, groupMember: true, product, known: catalog.known };
    return [{}, { historicalMarkingColors: true },
      { historicalMarkingColors: true, historicalDiameterBuckets: true }, { historical: true }]
      .some(version => {
        const keyOptions = { ...options, ...version };
        return illustration.v4Key === cableVisibleConstructionKey(catalog.profile, keyOptions) &&
          illustration.v4Key === cableVisibleConstructionKey(approved, keyOptions);
      });
  }
  const key = cableReusableConstructionKey(approved);
  if (!key) return false;
  const catalog = illustration.sectionGroup
    ? (readProfile ?? readActiveSectionVariant)(product)
    : readHistoricalCableConductorProfile(product);
  return (!illustration.sectionGroup || !catalog?.issues.length) && key === cableReusableConstructionKey(catalog?.profile);
}

// Pin the visible facts at migration time. Price and stock changes are irrelevant.
function displayFingerprint({ profile, known, issues }) {
  return createHash('sha256').update(JSON.stringify({ profile, known, issues })).digest('hex');
}

export function cableDisplaySource(product) {
  return displayFingerprint(readCableCatalogProfile(product));
}

export function isOpticalCable(product) {
  return product?.catalogSubcategorySlug === 'optovolokonnye-kabeli';
}

export function getGeneratedProductImage(product, manifest, registry, readProfile) {
  if (isOpticalCable(product)) return '';
  const current = readImageSnapshot();
  const entry = (manifest ?? current.manifest).bySku?.[clean(product?.sku)];
  registry ??= current.registry;
  const approval = getCableApproval(registry, entry?.visualKey, entry?.sha256);
  if (
    entry?.status !== 'approved' ||
    entry.kind !== 'generated-illustration' ||
    entry.APPROVED_FOR_CATALOG === false ||
    !cablePermission(registry, approval, 'display') ||
    approval.standardVersion !== imageStyle.version ||
    approval.standardVersion !== entry.styleVersion ||
    approval.sha256 !== entry.sha256 ||
    !/^[a-f0-9]{64}$/u.test(approval.sha256 || '') ||
    approval.referenceSha256 !== entry.referenceSha256 ||
    !entry.image ||
    entry.image !== approvedCableImagePath(approval) ||
    entry.manualReview?.status !== 'APPROVED' ||
    entry.manualReview.sha256 !== approval.sha256 ||
    !(approval.manualGallery === true && entry.manualReview.ownerVisualApproval === true) &&
    !CABLE_STYLE_REVIEW_CHECKS.every(
      check => cableReviewCheckAccepted({ ...entry.manualReview,
        APPROVED_FOR_CATALOG: approval.APPROVED_FOR_CATALOG,
        APPROVED_AS_REFERENCE: entry.APPROVED_AS_REFERENCE }, check)
    ) ||
    !matchesProductImageBinding(product, entry) ||
    !(entry.display
      ? entry.display.sku === clean(product.sku) && (entry.display.source === cableDisplaySource(product) ||
        (!entry.display.basis && entry.display.source === displayFingerprint(readHistoricalCableDisplayProfile(product))))
      : matchesCurrentConstruction(product, approval, entry.typicalIllustration, readProfile ?? current.readProfile))
  )
    return '';
  return entry.image;
}

export function getProductImage(product, manifest, registry) {
  return (
    getCatalogPhoto(product?.image) ||
    getGeneratedProductImage(product, manifest, registry) ||
    getProductImageFallback(product)
  );
}

export function getProductImageAlt(product, image = getProductImage(product)) {
  const title = clean(
    product?.title || product?.fullName || product?.name || product?.mark
  );
  const category =
    clean(
      product?.catalogCategory || product?.category || product?.catalogSection
    ) || 'категория товара';
  if (!title) return `Изображение товара: ${category}`;
  return isGeneratedCableImage(image)
    ? `${title} — иллюстрация конструкции кабеля`
    : `${title} — ${category}`;
}
