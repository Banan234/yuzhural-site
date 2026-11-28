import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { createHash } from 'node:crypto';
import { cableReusableConstructionKey } from './lib/cableReferenceCompatibility.js';
import { archiveApprovedCableResult } from './lib/cableApprovedResults.js';
import { CABLE_STYLE_REVIEW_CHECKS } from './lib/cableCoreGeometry.js';
import { galleryPlacement, digest } from './lib/cableStyleBatch.js';
import { galleryReferenceGroups } from './lib/cableGalleryReferenceGroups.js';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { regroupCableQueue, refreshCableQueue, runCableSkuBatch, runCableSkuImage } from './cableSkuImage.js';
import { readCableCatalogProfile } from './lib/cableCatalogProfile.js';
import {
  buildCableGallery,
  describeCableGalleryItem,
} from './lib/cableGallery.js';
import { commitGalleryReviews } from './lib/cableGalleryJournal.js';
import {
  indexCableSkuCards,
  readCableSkuImageFacts,
} from './lib/cableSkuImageFacts.js';
import {
  catalogCableSpecs,
  writeCatalogImageFixture,
} from './lib/fixtures/cableCatalogFixture.js';

const project = fileURLToPath(new URL('..', import.meta.url));
const product = {
  id: 1,
  sku: 'TEST-A',
  slug: 'test-a',
  name: 'ВВГ 2х1.5',
  sourceName: 'ВВГ 2х1.5',
  mark: 'ВВГ',
  markFamily: 'ВВГ',
  catalogSection: 'Кабель и провод',
  catalogSectionSlug: 'kabel-i-provod',
  cores: 2,
  crossSection: 1.5,
  price: 100,
  stock: 10,
  unit: 'м',
  specs: catalogCableSpecs,
};
const other = {
  ...product,
  id: 2,
  sku: 'TEST-B',
  slug: 'test-b',
  name: 'ВВГ 2х2.5',
  sourceName: 'ВВГ 2х2.5',
  crossSection: 2.5,
};
let root;

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'cable-sku-'));
  for (const dir of [
    'data/cable-approved-results',
    'data/product-image-metadata',
    'shared',
    'assets',
    'public/product-images/generated',
  ])
    await fs.mkdir(path.join(root, dir), { recursive: true });
  for (const [file, data] of [
    ['shared/generatedProductImages.json', { bySku: {} }],
    ['data/cable-approved-results/registry.json', { byVisualKey: {} }],
  ])
    await fs.writeFile(path.join(root, file), JSON.stringify(data));
  await fs.cp(
    path.join(project, 'assets/cable-style-reference'),
    path.join(root, 'assets/cable-style-reference'),
    { recursive: true }
  );
  await fs.copyFile(
    path.join(project, 'cable-image-style.json'),
    path.join(root, 'cable-image-style.json')
  );
  await writeCatalogImageFixture(root, [product, other]);
});

afterEach(async () => {
  if (root) await fs.rm(root, { recursive: true, force: true });
});

test('refreshes V4 colours deterministically and retains paid drafts and group numbers', async () => {
  const item = p => ({ product: p, ...readCableCatalogProfile(p) });
  const items = new Map([product, other].map(p => [p.sku, item(p)]));
  const profile = items.get(product.sku).profile;
  const group = number => ({ number, sourceSku: product.sku, proposedVisualKey: 'keep-' + number,
    count: 2, status: 'QUEUED', profile: { ...profile, coreColors: ['neutral grey', 'neutral grey'] },
    members: [product, other].map(p => ({ sku: p.sku, known: {}, technicalProfile: { ...profile } })) });
  const directory = path.join(root, 'outputs/cable-generation-queue');
  await fs.mkdir(path.join(directory, 'v4-first-10/group-0009'), { recursive: true });
  const paidFile = path.join(directory, 'v4-first-10/group-0009/request.json');
  const paid = JSON.stringify({ status: 'requesting', profile });
  await fs.writeFile(paidFile, paid);
  const file = path.join(directory, 'queue.json');
  const before = JSON.stringify({ version: 'V4', summary: {}, next: 9, groups: [group(9), group(14)] });
  await fs.writeFile(file, before);
  const prepare = vi.fn(async ({ snapshot, sku }) => ({ status: 'READY_GENERATE', request: {
    prompt: JSON.stringify(snapshot.item(sku).profile.coreColors),
  } }));
  const snapshot = { item: sku => items.get(sku) };
  const report = await refreshCableQueue({ root, snapshot, prepare });
  expect(report).toMatchObject({ updatedPalettes: 2, paid: 1, prepared: 1, next: 14 });
  expect(await fs.readFile(path.join(root, report.backup), 'utf8')).toBe(before);
  expect(await fs.readFile(paidFile, 'utf8')).toBe(paid);
  const after = await fs.readFile(file, 'utf8');
  expect(JSON.parse(after).groups.map(g => [g.number, g.proposedVisualKey, g.count]))
    .toEqual([[9, 'keep-9', 2], [14, 'keep-14', 2]]);
  expect(JSON.parse(after).groups[0].status).toBe('REQUEST_OUTCOME_UNKNOWN');
  expect(JSON.parse(after).groups[1].members[0].known.coreColors).toBeUndefined();
  const repeated = await refreshCableQueue({ root, snapshot, prepare });
  expect(repeated.updatedPalettes).toBe(0);
  expect(await fs.readFile(file, 'utf8')).toBe(after);
  await fs.writeFile(path.join(directory, 'prepared-requests/group-0014.json'),
    JSON.stringify({ request: { prompt: 'STALE GREY PROMPT' } }));
  const providerFactory = vi.fn();
  const fresh = await runCableSkuImage({ root, groupNumber: 14, providerFactory });
  expect(fresh.status).toBe('PREPARED_NOT_SENT');
  expect(fresh.request.profile.coreColors).toEqual(profile.coreColors);
  expect(fresh.request.prompt).not.toContain('STALE GREY PROMPT');
  expect(providerFactory).not.toHaveBeenCalled();
  await fs.mkdir(path.join(directory, 'v4-drafts/14'), { recursive: true });
  await fs.writeFile(path.join(directory, 'v4-drafts/14/request.json'), paid);
  await expect(runCableSkuImage({ root, groupNumber: 14, generate: true, providerFactory }))
    .rejects.toThrow('V4 group already has a saved request: 14');
  expect(providerFactory).not.toHaveBeenCalled();
});

test('holds confirmed incompatible palettes within a V4 group without splitting it', async () => {
  const first = { ...product, coreColors: ['brown', 'blue'] };
  const second = { ...other, coreColors: ['black', 'white'] };
  const items = new Map([first, second].map(p => [p.sku, { product: p, ...readCableCatalogProfile(p) }]));
  const profile = items.get(first.sku).profile;
  const directory = path.join(root, 'outputs/cable-generation-queue');
  await fs.mkdir(directory, { recursive: true });
  await fs.writeFile(path.join(directory, 'queue.json'), JSON.stringify({ version: 'V4', summary: {}, groups: [{
    number: 14, sourceSku: first.sku, profile,
    members: [first, second].map(p => ({ sku: p.sku, known: {}, technicalProfile: profile })),
  }] }));
  const prepare = vi.fn();
  const report = await refreshCableQueue({ root, snapshot: { item: sku => items.get(sku) }, prepare });
  expect(report.conflicts).toHaveLength(1);
  expect(prepare).not.toHaveBeenCalled();
  const queue = JSON.parse(await fs.readFile(path.join(directory, 'queue.json')));
  expect(queue.groups).toHaveLength(1);
  expect(queue.groups[0].preparedStatus).toBe('NEEDS_REVIEW');
});

test('previews, generates once, and binds the compatible group after manual review', async () => {
  const png = await fs.readFile(
    path.join(root, 'assets/cable-style-reference/simple.png')
  );
  const draft = PNG.sync.write(PNG.sync.read(png));
  const generate = vi.fn(async () => ({ buffer: draft, httpStatus: 200 }));
  const providerFactory = vi.fn(() => ({ generate }));
  const run = (sku, options = {}) =>
    runCableSkuImage({ root, sku, providerFactory, ...options });

  const preview = await run(product.sku);
  expect(preview).toMatchObject({
    status: 'PREPARED_NOT_SENT',
    sku: product.sku,
    request: { endpoint: 'images/edits' },
  });
  expect(providerFactory).not.toHaveBeenCalled();
  await expect(fs.stat(path.join(root, 'outputs'))).rejects.toMatchObject({
    code: 'ENOENT',
  });

  const result = await run(product.sku, { generate: true });
  const sha = result.validation.sha256;
  expect(result).toMatchObject({ status: 'NEEDS_REVIEW', sku: product.sku });
  expect(
    await fs.readFile(path.join(root, result.draftDir, 'image.png'))
  ).toEqual(draft);
  expect(generate.mock.calls[0][0].prompt).toBe(preview.request.prompt);
  await expect(run(product.sku, { bind: sha })).rejects.toThrow(
    'approve this exact PNG'
  );
  await expect(run(product.sku, { generate: true })).resolves.toMatchObject({
    status: 'PENDING_REVIEW',
  });
  expect(generate).toHaveBeenCalledTimes(1);

  const gallery = await buildCableGallery(root, { queueEnabled: false, archive: false });
  const view = describeCableGalleryItem(gallery, gallery.files.get(sha));
  await commitGalleryReviews(gallery, {
    reviewer: 'Fixture',
    catalog: 'APPROVED',
    rows: [
      {
        sha256: sha,
        revision: view.reviewRevision,
        visualKey: preview.visualKey,
        checks: Object.fromEntries(
          view.requirements.required.map((key) => [key, true])
        ),
      },
    ],
  });
  await expect(run(other.sku)).resolves.toMatchObject({
    status: 'APPROVED_DRAFT_NOT_PUBLISHED',
    sha256: sha,
  });
  const binding = await run(other.sku, { apply: true });
  expect(binding).toMatchObject({
    status: 'APPLIED',
    sku: other.sku,
    sha256: sha,
  });
  const manifest = JSON.parse(
    await fs.readFile(
      path.join(root, 'shared/generatedProductImages.json'),
      'utf8'
    )
  );
  expect(Object.keys(manifest.bySku).sort()).toEqual([product.sku, other.sku].sort());
  await expect(run(other.sku, { generate: true })).resolves.toMatchObject({
    status: 'EXISTING_STANDARD_APPROVED',
  });
  await fs.unlink(path.join(root, 'public', binding.image.slice(1)));
  await expect(run(other.sku, { generate: true })).rejects.toMatchObject({
    code: 'ENOENT',
  });
  expect(generate).toHaveBeenCalledTimes(1);
}, 15000);

test('protects a manual photo and prepares a schematic from incomplete data', async () => {
  const providerFactory = vi.fn();
  await writeCatalogImageFixture(root, [
    { ...product, image: '/manual-photo.png' },
    {
      ...other,
      name: 'НЕИЗВЕСТНЫЙ 2х2.5',
      sourceName: 'НЕИЗВЕСТНЫЙ 2х2.5',
      mark: 'НЕИЗВЕСТНЫЙ',
      markFamily: 'НЕИЗВЕСТНЫЙ',
      specs: {},
    },
  ]);
  const run = (sku) =>
    runCableSkuImage({ root, sku, providerFactory, generate: true });
  await expect(run(product.sku)).rejects.toThrow(
    'manual/photo image is protected'
  );
  await expect(runCableSkuImage({ root, sku: other.sku, providerFactory })).resolves.toMatchObject({
    status: 'PREPARED_NOT_SENT', request: { technicalProfile: { insulatedCoreCount: 2 } },
  });
  await expect(run('SKU-MISSING')).rejects.toThrow(
    'catalog SKU missing or ambiguous'
  );
  expect(providerFactory).not.toHaveBeenCalled();
});

test('uses the containing card for nested offers and separates photo protection from generated bindings', () => {
  const grouped = {
    sku: product.sku,
    image: '/manual.png',
    offers: [{ sku: product.sku }, { sku: other.sku, image: '/offer.png' }],
  };
  const cards = indexCableSkuCards([grouped]);
  expect(cards.get(other.sku)).toBe(grouped);
  expect(
    readCableSkuImageFacts(other, cards.get(other.sku), null)
  ).toMatchObject({
    hasPhoto: true,
    protected: true,
  });

  const overrides = { matchers: [{ mark: other.mark, image: '/manual.png' }] };
  expect(
    readCableSkuImageFacts(
      other,
      undefined,
      null,
      overrides
    )
  ).toMatchObject({ hasPhoto: false, protected: true });
});

test('allows one new attempt for a gallery correction', async () => {
  const original = PNG.sync.read(await fs.readFile(path.join(root, 'assets/cable-style-reference/simple.png')));
  const firstPng = PNG.sync.write(original);
  original.data[0] ^= 1;
  const correctedPng = PNG.sync.write(original);
  const generate = vi.fn()
    .mockResolvedValueOnce({ buffer: firstPng, httpStatus: 200 })
    .mockResolvedValueOnce({ buffer: correctedPng, httpStatus: 200 });
  const run = correctionSourceSha => runCableSkuImage({
    root, sku: product.sku, generate: true, correctionSourceSha,
    providerFactory: () => ({ generate }),
  });
  const first = await run();
  const sha256 = first.validation.sha256;
  const gallery = await buildCableGallery(root, { queueEnabled: false, archive: false });
  const item = describeCableGalleryItem(gallery, gallery.files.get(sha256));
  await commitGalleryReviews(gallery, {
    reviewer: 'Fixture', catalog: 'NEEDS_CORRECTION', correction: { reason: 'Положение жил' },
    rows: [{ sha256, revision: item.reviewRevision, visualKey: item.visualKey }],
  });
  const updated = await buildCableGallery(root, { queueEnabled: false, archive: false });
  expect(describeCableGalleryItem(updated, updated.files.get(sha256)).retrySku).toBe(product.sku);
  const corrected = await run(sha256);
  expect(corrected.status).toBe('NEEDS_REVIEW');
  expect(corrected.validation.sha256).not.toBe(sha256);
  expect((await run(sha256)).status).toBe('PENDING_REVIEW');
  expect(generate).toHaveBeenCalledTimes(2);
}, 15000);

test('runs distinct visual groups in parallel through the single-SKU workflow', async () => {
  const third = {
    ...other, sku: 'TEST-C', slug: 'test-c', id: 3,
    name: 'ВВГ 1х2.5', sourceName: 'ВВГ 1х2.5', cores: 1,
  };
  await writeCatalogImageFixture(root, [product, other, third]);
  const png = await fs.readFile(path.join(root, 'assets/cable-style-reference/simple.png'));
  let inFlight = 0;
  let peakInFlight = 0;
  const generate = vi.fn(async () => {
    peakInFlight = Math.max(peakInFlight, ++inFlight);
    await new Promise(resolve => setTimeout(resolve, 4500));
    inFlight--;
    return { buffer: png, httpStatus: 200 };
  });
  const options = { root, skus: [product.sku, other.sku, third.sku], providerFactory: () => ({ generate }) };
  const preview = await runCableSkuBatch(options);
  expect(preview.map(({ sku, skus, status }) => ({ sku, skus, status }))).toEqual([
    { sku: product.sku, skus: [product.sku, other.sku], status: 'READY_GENERATE' },
    { sku: third.sku, skus: [third.sku], status: 'READY_GENERATE' },
  ]);
  expect(generate).not.toHaveBeenCalled();
  const generated = await runCableSkuBatch({ ...options, generate: true });
  expect(generated.map(row => row.status)).toEqual(['NEEDS_REVIEW', 'NEEDS_REVIEW']);
  expect(generated.map(row => row.draftDir)).not.toContain(undefined);
  expect(generate).toHaveBeenCalledTimes(2);
  expect(peakInFlight).toBe(2);
  expect((await runCableSkuBatch({ ...options, generate: true })).map(row => row.status))
    .toEqual(['PENDING_REVIEW', 'PENDING_REVIEW']);
  expect(generate).toHaveBeenCalledTimes(2);
}, 15000);

test('lists compatible approvals from another family and binds a manually chosen alternative', async () => {
  const variant = (sku, name, markFamily, crossSection, attributes) => ({
    ...product, sku, slug: sku.toLowerCase(), id: Number(sku.slice(-1)),
    name, sourceName: name, mark: markFamily, markFamily, cores: 1,
    catalogCategorySlug: 'silovoy-kabel', crossSection, attributes, specs: {}, conductorConstruction: 'solid',
  });
  const standard = variant('TEST-1', 'ВВГ 1х4', 'ВВГ', 4, []);
  const otherMark = variant('TEST-2', 'ВВГнг(А) 1х4', 'ВВГ', 4, ['нг(А)']);
  const target = variant('TEST-3', 'ППГнг(А)-HF 1х10', 'ППГ', 10, ['нг(А)-HF']);
  const stranded = { ...variant('TEST-4', 'ППГнг(А)-HF 1х10 МЖ', 'ППГ', 10, ['нг(А)-HF', 'МЖ']),
    conductorConstruction: 'stranded' };
  const unknown = { ...variant('TEST-5', 'ППГнг(А)-HF 1х16', 'ППГ', 16, ['нг(А)-HF']),
    conductorConstruction: undefined };
  await writeCatalogImageFixture(root, [standard, otherMark, target, stranded, unknown]);
  const source = PNG.sync.read(await fs.readFile(path.join(root, 'assets/cable-style-reference/simple.png')));
  const run = (sku, options = {}) => runCableSkuImage({ root, sku, ...options });
  // Simulate two intact approvals already in the registry, written in reverse priority.
  const previews = await Promise.all([run(otherMark.sku), run(standard.sku)]);
  const approvals = [];
  for (const preview of previews) {
    const draftDir = path.join(root, 'outputs', preview.sku);
    await fs.mkdir(draftDir, { recursive: true });
    source.data[0] ^= 1;
    const png = PNG.sync.write(source);
    const sha256 = digest(png);
    const { visualKey, request } = preview;
    await fs.writeFile(path.join(draftDir, 'image.png'), png);
    const group = { visualKey, profile: request.profile, standardVersion: request.standardVersion,
      referenceSha256: request.reference.sha256, draftKey: sha256, members: [{ sku: preview.sku }] };
    await archiveApprovedCableResult({
      root, draftDir, group,
      approval: { visualKey, sha256, standardVersion: group.standardVersion, status:'APPROVED',
        reviewer:'Fixture', APPROVED_FOR_CATALOG:true, reviewedAt:new Date().toISOString(),
        checks:Object.fromEntries(CABLE_STYLE_REVIEW_CHECKS.map(check => [check, true])) },
    });
    approvals.push({ visualKey, sha256 });
  }
  const preview = await run(target.sku);
  const [alternative, preferred] = approvals;
  expect(preview.status).toBe('MULTIPLE_APPROVED_IMAGES');
  expect(preview.alternatives).toEqual(expect.arrayContaining([alternative, preferred]));
  await expect(run(target.sku, { apply: true })).resolves.toMatchObject({
    status:'MULTIPLE_APPROVED_IMAGES',
  });
  const providerFactory = vi.fn();
  await expect(run(otherMark.sku, { generate: true, providerFactory }))
    .resolves.toMatchObject({ status: 'MULTIPLE_APPROVED_IMAGES' });
  expect(providerFactory).not.toHaveBeenCalled();
  const gallery = await buildCableGallery(root, { queueEnabled:true, archive:false });
  expect(galleryPlacement(gallery, [alternative])[0].skus).toContain(target.sku);
  expect(new Set(galleryPlacement(gallery, [alternative])[0].skus))
    .toEqual(new Set(preview.compatibleSkus));
  expect(gallery.stats.reuseSku).toBe(preview.compatibleSkus.length);
  const registry = JSON.parse(await fs.readFile(path.join(root, 'data/cable-approved-results/registry.json')));
  const damaged = path.join(root, registry.byVisualKey[preferred.visualKey].draftDir, 'group.json');
  const savedGroup = await fs.readFile(damaged);
  await fs.writeFile(damaged, 'broken JSON');
  try {
    await expect(run(stranded.sku)).resolves.toMatchObject({status:'PREPARED_NOT_SENT'});
    await expect(run(target.sku)).resolves.toMatchObject({
      status:'APPROVED_DRAFT_NOT_PUBLISHED', sha256:alternative.sha256,
    });
    await expect(run(target.sku, {bind:preferred.sha256})).rejects.toThrow('archive is unavailable');
    const partial = await buildCableGallery(root, { queueEnabled:true, archive:false });
    expect(partial.issues.some(issue => issue.file.endsWith('/group.json'))).toBe(true);
    expect(galleryPlacement(partial, [alternative])[0].skus)
      .toEqual(galleryPlacement(gallery, [alternative])[0].skus);
  } finally {
    await fs.writeFile(damaged, savedGroup);
  }
  expect(galleryPlacement(gallery, [alternative])[0].skus).not.toContain(stranded.sku);
  expect(galleryPlacement(gallery, [alternative])[0].skus).toContain(unknown.sku);
  expect([...galleryReferenceGroups(gallery).values()].some(group =>
    group.skus.some(({ sku }) => sku === unknown.sku))).toBe(true);
  await expect(run(unknown.sku)).resolves.toMatchObject({ status: 'MULTIPLE_APPROVED_IMAGES' });
  await expect(run(stranded.sku)).resolves.toMatchObject({ status:'PREPARED_NOT_SENT' });
  await expect(run(target.sku, { bind: alternative.sha256 })).resolves.toMatchObject({
    status:'APPLIED', sha256:alternative.sha256, sku:target.sku,
  });
  await expect(run(unknown.sku)).resolves.toMatchObject({
    status:'EXISTING_STANDARD_APPROVED', sha256:alternative.sha256,
  });
  await expect(run(target.sku)).resolves.toMatchObject({
    status:'EXISTING_STANDARD_APPROVED', sha256:alternative.sha256,
  });
});


test('regroups catalogue illustrations without losing unknown attempts or conflicting manual references', async () => {
  const profile = readCableCatalogProfile(product).profile;
  const groups = [product, other].map((p, index) => ({ number: index + 9, sourceSku: p.sku,
    profile: { ...profile, family: 'legacy-' + index, schematicAssumptions: { geometry: 'typical' } },
    members: [{ sku: p.sku, technicalProfile: profile, known: {} }], standardVersion:'approved-cable-style-1.1.0' }));
  const hash = key => createHash('sha256').update(key).digest('hex');
  const assignments = Object.fromEntries(groups.map((g, i) => [hash(cableReusableConstructionKey(g.profile, { historical: true })),
    { primary: String(i + 1).repeat(64), geometry:'', updatedAt:'2026-11-20' }]));
  const directory = path.join(root, 'outputs/cable-generation-queue');
  await fs.mkdir(path.join(directory, 'v4-first-10/group-0009'), { recursive:true });
  const request = JSON.stringify({status:'requesting',profile});
  const paidFile = path.join(directory, 'v4-first-10/group-0009/request.json');
  await fs.writeFile(paidFile, request);
  await fs.writeFile(path.join(directory,'queue.json'), JSON.stringify({version:'V4',groups,summary:{}}));
  const referencesFile = path.join(root, 'data/cable-approved-results/group-references.json');
  await fs.writeFile(referencesFile, JSON.stringify({groups:assignments}));
  const report = await regroupCableQueue({root});
  expect(report).toMatchObject({before:2,after:1,sku:2,groupsSaved:1,paidResults:1});
  const queue = JSON.parse(await fs.readFile(path.join(directory,'queue.json')));
  expect(queue.groups[0]).toMatchObject({number:9,status:'REQUEST_OUTCOME_UNKNOWN',sourceGroupNumbers:[9,10]});
  expect(queue.groups[0].members.map(m=>m.sku)).toEqual(['TEST-A','TEST-B']);
  expect(await fs.readFile(paidFile,'utf8')).toBe(request);
  const references = JSON.parse(await fs.readFile(referencesFile));
  expect(Object.values(references.groups)[0].conflicts).toHaveLength(2);
  expect(references.legacyGroups).toEqual(assignments);
  expect((await regroupCableQueue({root})).after).toBe(1);
});
