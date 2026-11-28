import { cableSectionVariantReader } from './cableCatalogProfile.js';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createCatalogStore } from '../../lib/catalog.js';
import { cableReusableConstructionKey } from './cableReferenceCompatibility.js';
import {
  getCatalogPhoto,
  getGeneratedProductImage,
  withCatalogImagePolicy,
} from '../../shared/productImages.js';

export function indexCableSkuCards(cards) {
  return new Map(
    cards.flatMap((card) =>
      (card.offers?.length ? card.offers : [card]).map((offer) => [
        offer.sku,
        card,
      ])
    )
  );
}

const normalized = (s) =>
  String(s || '')
    .replace(/\s+/gu, ' ')
    .trim();
/** A known generated binding is replaceable; unknown/manual provenance is protected. */
export function imageDisposition(product, visible, binding, overrides = {}) {
  const names = [
    product.name,
    product.sourceName,
    product.fullName,
    visible?.title,
    visible?.name,
  ].map(normalized);
  const explicit =
    Object.entries(overrides.overrides || {}).some(
      ([name, value]) =>
        getCatalogPhoto(value?.image) && names.includes(normalized(name))
    ) ||
    (overrides.matchers || []).some(
      (m) =>
        getCatalogPhoto(m.image) &&
        normalized(m.mark).replaceAll(' ', '').toUpperCase() ===
          normalized(product.mark).replaceAll(' ', '').toUpperCase()
    );
  if (explicit || getCatalogPhoto(product.image))
    return true;
  if (binding && binding.kind !== 'generated-illustration')
    return true;
  const image = visible?.image || product.image || '';
  return Boolean(getCatalogPhoto(image) &&
    !(binding?.kind === 'generated-illustration' && binding.image === image));
}

export function readCableSkuImageFacts(product, card, binding, overrides) {
  return {
    hasPhoto: Boolean(
      getCatalogPhoto(product.image) || getCatalogPhoto(card?.image)
    ),
    get protected() {
      return imageDisposition(product, card, binding, overrides);
    },
  };
}

export async function loadCableImageCatalog(root) {
  const productsFile = path.join(root, 'data/catalog-current/products.json');
  const overridesFile = path.join(root, 'data/priceOverrides.json');
  const read = file => fs.readFile(file, 'utf8').then(JSON.parse);
  const [products, bindings, registry, overrides] = await Promise.all([
    read(productsFile), read(path.join(root, 'shared/generatedProductImages.json')),
    read(path.join(root, 'data/cable-approved-results/registry.json')),
    read(overridesFile).catch(error => {
      if (error.code === 'ENOENT') return null;
      throw error;
    }),
  ]);
  const readProfile = cableSectionVariantReader(products, { incremental: true });
  const cards = await withCatalogImagePolicy({ manifest: bindings, registry, readProfile }, () =>
    createCatalogStore({
      productsFile,
      overridesFile,
      catalogOverridesFile: path.join(root, 'data/catalogOverrides.json'),
      adminDataDir: path.join(root, 'data/admin'),
    }).loadCatalogProducts()
  );
  const listed = indexCableSkuCards(cards);
  const snapshot = { products, bindings, registry, overrides, cards, listed, readProfile };
  const rows = Map.groupBy(products, product => product.sku);
  const items = new Map();
  let constructions;
  snapshot.item = sku => {
    const matches = rows.get(sku);
    if (matches?.length !== 1) return null;
    if (!items.has(sku)) {
      const [product] = matches;
      const item = { product, ...readProfile(product) };
      const card = listed.get(sku);
      const binding = bindings.bySku?.[sku];
      const facts = readCableSkuImageFacts(product, card, binding, overrides ?? {});
      item.hasPhoto = facts.hasPhoto;
      item.generatedImage = binding?.kind === 'generated-illustration'
        ? getGeneratedProductImage(product, bindings, registry, readProfile) : '';
      item.constructionKey = item.issues.length ? null : cableReusableConstructionKey(item.profile);
      item.disposition = !card ? 'hidden' : facts.protected
        ? 'protected' : binding ? 'assigned' : 'free';
      item.placementKey = item.disposition === 'free' ? item.constructionKey : null;
      items.set(sku, item);
    }
    return items.get(sku);
  };
  const constructionGroups = () => constructions ??= Map.groupBy(
    [...listed.keys()].map(snapshot.item).filter(item => item?.constructionKey),
    item => item.constructionKey
  );
  snapshot.groups = () => new Map([...constructionGroups()].flatMap(([key, members]) => {
    const free = members.filter(item => item.placementKey);
    return free.length ? [[key, free]] : [];
  }));
  snapshot.plan = profile => {
    const key = typeof profile === 'string' ? profile : cableReusableConstructionKey(profile);
    const members = constructionGroups().get(key) ?? [];
    const skus = disposition => members.filter(item => item.disposition === disposition).map(item => item.product.sku);
    return {
      groupSkus: members.map(item => item.product.sku),
      compatibleSkus: skus('free'),
      protectedSkus: skus('protected'),
      assignedSkus: skus('assigned'),
    };
  };
  return snapshot;
}
