import fs from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { loadCableImageCatalog } from './lib/cableSkuImageFacts.js';
import { loadCableImageStyle } from './lib/cableImageStyle.js';
import { cableReusableConstructionKey } from './lib/cableReferenceCompatibility.js';
import { buildCableGallery } from './lib/cableGallery.js';
import { applyApprovedBindingPatches, digest, makeCableAssignment } from './lib/cableStyleBatch.js';
import { commitGalleryReviews } from './lib/cableGalleryJournal.js';
import { getCableApproval } from '../shared/productImages.js';

const { values } = parseArgs({ options: {
  draft: { type: 'string' }, sku: { type: 'string' }, sha: { type: 'string' },
  reviewer: { type: 'string' }, apply: { type: 'boolean' },
} });
if (!values.draft || !values.sku || !/^[a-f0-9]{64}$/u.test(values.sha ?? '') || !values.reviewer)
  throw Error('Usage: --draft DIR --sku SKU --sha SHA256 --reviewer NAME [--apply]');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = await fs.realpath(path.resolve(root, values.draft));
if (!source.startsWith(path.join(root, 'outputs') + path.sep))
  throw Error('Expected an original draft in outputs');
const read = file => fs.readFile(file, 'utf8').then(JSON.parse);
const original = await read(path.join(source, 'group.json'));
const png = await fs.readFile(path.join(source, 'image.png'));
const [style, catalog] = await Promise.all([loadCableImageStyle(root), loadCableImageCatalog(root)]);
const item = catalog.item(values.sku);
const key = cableReusableConstructionKey(original.profile);
if (digest(png) !== values.sha || !original.members.some(member => member.sku === values.sku) ||
    !item?.placementKey || !key || key !== item.constructionKey || original.visualKey !== item.visualKey)
  throw Error('Draft identity or visible construction differs from the current catalog');
const reference = style.references[item.profile.visualizationType];
if (!reference) throw Error('Missing current review reference');

const sourceReview = {
  draft: path.relative(root, source),
  standardVersion: original.standardVersion,
  sha256: values.sha,
};
const group = {
  status: 'NEEDS_REVIEW',
  visualKey: item.visualKey,
  profile: item.profile,
  standardVersion: style.version,
  referenceSha256: reference.sha256,
  draftKey: digest({ sourceReview, profile: item.profile, standardVersion: style.version }),
  catalogSource: item.source,
  members: [{ sku: values.sku, name: item.product.name, productHash: digest(item.product), oldBinding: null }],
  sourceReview,
};
if (!values.apply) {
  console.log(JSON.stringify({ sourceReview, standardVersion: style.version, skus: catalog.plan(item.profile).compatibleSkus }));
} else {
  const existing = getCableApproval(catalog.registry, item.visualKey, values.sha);
  let adoptedFile;
  if (!existing) {
    const parent = path.join(root, 'outputs/cable-sku-drafts');
    await fs.mkdir(parent, { recursive: true });
    const dir = await fs.mkdtemp(path.join(parent, 'reviewed-'));
    await fs.writeFile(path.join(dir, 'image.png'), png);
    await fs.writeFile(path.join(dir, 'group.json'), JSON.stringify(group, null, 2));
    adoptedFile = path.relative(root, path.join(dir, 'image.png'));
  }
  const library = await buildCableGallery(root, { queueEnabled: false, archive: false,
    additionalDraftFiles: adoptedFile ? [adoptedFile] : [] });
  const image = library.files.get(values.sha);
  if (!image) throw Error('Review PNG missing from gallery');
  await commitGalleryReviews(library, {
    catalog: 'APPROVED', reviewer: values.reviewer, resolve: true, manuallyChecked: true,
    note: 'Owner approved the original PNG. The original generation standard is recorded in sourceReview.',
    rows: [{ sha256: values.sha, visualKey: item.visualKey, revision: image.summary.reviewRevision }],
  });
  const registry = await read(path.join(root, 'data/cable-approved-results/registry.json'));
  const entry = getCableApproval(registry, item.visualKey, values.sha);
  if (!entry?.APPROVED_FOR_CATALOG || entry.profileHash !== digest(item.profile))
    throw Error('Catalog approval does not match the reviewed profile');
  const current = library.snapshot;
  const skus = current.plan(item.profile).compatibleSkus;
  const assignment = await makeCableAssignment(path.join(root, entry.draftDir),
    skus.map(sku => current.item(sku).product), { sourceSku: values.sku, profile: item.profile });
  const patches = await applyApprovedBindingPatches({
    root, assignments: [assignment], catalogRevision: library.catalogRevision,
  });
  console.log(JSON.stringify({ sha256: values.sha, placed: patches.flatMap(patch => patch.changes.map(change => change.sku)) }));
}
