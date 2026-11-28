import { applyApprovedBindingPatches, galleryPlacement, placeGalleryImages, restoreGalleryImages, digest } from './cableStyleBatch.js';
import { galleryPngLocations } from './cableGalleryFiles.js';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, vi } from 'vitest';
import { createImageProvider } from './cableImageProvider.js';
import { buildCableGallery, describeCableGalleryItem } from './cableGallery.js';
import { catalogCableSpecs, writeCatalogImageFixture } from './fixtures/cableCatalogFixture.js';
import { readCableCatalogProfile } from './cableCatalogProfile.js';
import { prepareCableStyleRequest } from './cableImageStyle.js';
import { commitGalleryReviews, exportGalleryReviews, galleryRevision } from './cableGalleryJournal.js';
import { loadApprovedStyleReferences } from './cableApprovedStyleReference.js';

const project=fileURLToPath(new URL('../..',import.meta.url));
test('gallery review persists by SHA, changes reuse without binding, and records reference permissions independently',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'cable-gallery-'));
  try {
    for (const dir of ['assets','shared','data/cable-approved-results','outputs/cable-draft','public/product-images/generated','data/product-image-metadata'])
      await fs.mkdir(path.join(root,dir),{recursive:true});
    await fs.cp(path.join(project,'assets/cable-style-reference'),path.join(root,'assets/cable-style-reference'),{recursive:true});
    await fs.copyFile(path.join(project,'cable-image-style.json'),path.join(root,'cable-image-style.json'));
    const bindings=JSON.stringify({bySku:{}},null,2)+'\n';
    await fs.writeFile(path.join(root,'shared/generatedProductImages.json'),bindings);
    await fs.writeFile(path.join(root,'data/cable-approved-results/registry.json'),JSON.stringify({byVisualKey:{}}));
    const product={id:1,sku:'TEST-A',slug:'test-a',name:'ВВГ 2х1.5',mark:'ВВГ',markFamily:'ВВГ',
      catalogSection:'Кабель и провод',catalogSectionSlug:'kabel-i-provod',cores:2,crossSection:1.5,price:100,stock:10,unit:'м',specs:catalogCableSpecs};
    const other={...product,id:2,sku:'TEST-B',slug:'test-b',name:'ВВГ 2х2.5',crossSection:2.5};
    await writeCatalogImageFixture(root,[product,other]);
    const catalog=readCableCatalogProfile(product);
    const png=await fs.readFile(path.join(project,'assets/cable-style-reference/simple.png'));
    // JPEG-free PNG test fixture derived from a protected source but distinct by SHA.
    const { PNG }=await import('pngjs');
    const decoded=PNG.sync.read(png);
    const draft=PNG.sync.write(decoded);
    const sha=digest(draft);
    const request=await prepareCableStyleRequest(root,catalog.profile);
    await fs.writeFile(path.join(root,'outputs/cable-draft/image.png'),draft);
    await fs.writeFile(path.join(root,'outputs/cable-draft/group.json'),JSON.stringify({
      profile:catalog.profile,visualKey:catalog.visualKey,standardVersion:request.standardVersion,status:'NEEDS_REVIEW',
      members:[{sku:product.sku,name:product.name,productHash:digest(product),oldBinding:null}],
    }));
    await fs.writeFile(path.join(root,'outputs/cable-draft/request.json'),JSON.stringify(request));
    let library=await buildCableGallery(root);
    let item=library.files.get(sha);
    let view=describeCableGalleryItem(library,item);
    expect(view.canApprove).toBe(true);
    expect(view.compatibleCandidates).toEqual(['TEST-A','TEST-B']);
    const registryFile = path.join(root,'data/cable-approved-results/registry.json');
    const originalRegistry = await fs.readFile(registryFile);
    const row = { sha256: sha, revision: view.reviewRevision, visualKey: catalog.visualKey,
      checks: Object.fromEntries(view.requirements.required.map(key => [key, true])) };
    await expect(commitGalleryReviews(library, { reviewer:'Fixture', catalog:'APPROVED',
      rows:[{ ...row, checks:{} }] })).rejects.toThrow(/manual checks/);
    const scopes = item.scopes;
    item.scopes = [];
    await expect(commitGalleryReviews(library,{reviewer:'Fixture',catalog:'APPROVED',
      rows:[{...row,revision:galleryRevision(item),checks:undefined}]})).rejects.toThrow(/подтверждённым профилем/);
    expect(await fs.readFile(registryFile)).toEqual(originalRegistry);
    item.scopes = scopes;
    await commitGalleryReviews(library,{reviewer:'Fixture',reference:'ADDITIONAL',
      rows:[row]});
    const referenceOnly = await buildCableGallery(root,{queueEnabled:false});
    expect(referenceOnly.files.get(sha).summary).toMatchObject({
      catalogStatus:'UNDECIDED',referenceStatus:'ADDITIONAL',referenceAllowed:true,status:'PENDING'});
    expect((await loadApprovedStyleReferences(root))[0]).toMatchObject({sha256:sha,permission:'ADDITIONAL'});
    expect(await fs.readFile(path.join(root,'shared/generatedProductImages.json'),'utf8')).toBe(bindings);
    await fs.writeFile(registryFile,originalRegistry);
    expect(await commitGalleryReviews(library, { reviewer:'Fixture', catalog:'APPROVED',
      rows:[{ ...row, checks: undefined }] })).toBe(1);
    let journal = await buildCableGallery(root, {queueEnabled:false});
    expect(journal.files.get(sha).summary.catalogStatus).toBe('APPROVED');
    expect(journal.registry.byVisualKey[catalog.visualKey].APPROVED_FOR_CATALOG).toBe(true);
    expect(journal.registry.byVisualKey[catalog.visualKey].APPROVED_AS_REFERENCE).toBe(false);
    const olderDraft = path.join(root, 'outputs/cable-draft-older');
    await fs.cp(path.join(root, 'outputs/cable-draft'), olderDraft, { recursive: true });
    decoded.data[0] ^= 1;
    const olderPng = PNG.sync.write(decoded);
    const olderSha = digest(olderPng);
    await fs.writeFile(path.join(olderDraft, 'image.png'), olderPng);
    const active = await buildCableGallery(root, { queueEnabled: false, archive: false,
      additionalDraftFiles: ['outputs/cable-draft-older/image.png'] });
    expect(active.files.get(olderSha).summary.status).toBe('PENDING');
    expect(active.items.map(item => item.sha256)).toContain(sha);
    expect(active.items.map(item => item.sha256)).not.toContain(olderSha);
    expect((await buildCableGallery(root, { queueEnabled: false })).items.map(item => item.sha256)).toContain(olderSha);
    await fs.rm(olderDraft, { recursive: true });
    expect(await loadApprovedStyleReferences(root)).toEqual([]);
    expect((await prepareCableStyleRequest(root,catalog.profile)).referenceInputs).toHaveLength(1);
    await commitGalleryReviews(journal, { reviewer:'Fixture', reference:'PRIMARY', preferReferenceRole:true,
      rows:[{...row,revision:journal.files.get(sha).summary.reviewRevision}] });
    journal = await buildCableGallery(root, {queueEnabled:false});
    const backup = exportGalleryReviews(journal.registry);
    expect((await loadApprovedStyleReferences(root))[0]).toMatchObject({permission:'PRIMARY',preferredRole:'FAMILY_PRIMARY'});
    const planned = await prepareCableStyleRequest(root, catalog.profile);
    expect(planned.config.additionalReferenceImages.map(ref => ref.sha256)).toContain(sha);
    const fetchImpl = vi.fn();
    const provider = createImageProvider(planned.config, { env:{ IMAGE_API_KEY:'fixture' }, fetchImpl });
    await expect(commitGalleryReviews(journal, { reviewer:'Fixture', reference:'DENIED', rows:[row] }))
      .rejects.toThrow('Решение изменилось');
    const correctionItem = journal.files.get(sha);
    const reordered = Object.fromEntries(Object.entries(catalog.profile).reverse());
    expect(digest(reordered)).not.toBe(digest(catalog.profile));
    correctionItem.scopes = [{ ...correctionItem.scopes[0],
      profile: reordered, profileHash: digest(reordered), skus: [] }];
    await commitGalleryReviews(journal, { reviewer:'Fixture',catalog:'NEEDS_CORRECTION',resolve:true, correction:{reason:'Расположение жил'},
      rows:[{...row,revision:galleryRevision(correctionItem)}] });
    expect(await loadApprovedStyleReferences(root)).toEqual([]);
    await expect(provider.generate({ prompt:'fixture' })).rejects.toThrow(/permission changed/);
    expect(fetchImpl).not.toHaveBeenCalled();
    journal = await buildCableGallery(root, {queueEnabled:false});
    expect(journal.files.get(sha).journal.at(-1).after.correction).toMatchObject({
      reason:'Расположение жил', profileHash:digest(catalog.profile),
    });
    expect(describeCableGalleryItem(journal, {
      ...journal.files.get(sha), scopes:correctionItem.scopes,
    }).retrySku).toBe(product.sku);
    await expect(commitGalleryReviews(journal, backup, {importing:true})).rejects.toThrow(/устарел/);
    await commitGalleryReviews(journal, { reviewer:'Fixture', undo:true,
      rows:[{...row,revision:journal.files.get(sha).summary.reviewRevision}] });
    expect((await loadApprovedStyleReferences(root))[0]).toMatchObject({permission:'PRIMARY',preferredRole:'FAMILY_PRIMARY'});
    journal = await buildCableGallery(root, {queueEnabled:false});
    const placementRows = galleryPlacement(journal, [row]);
    expect(placementRows[0].skus).toEqual(['TEST-A','TEST-B']);
    expect(journal.families).toContainEqual(expect.objectContaining({id:'vvg',total:2,covered:0,expected:2}));
    const preview = {rows:placementRows,hash:digest(placementRows),catalogRevision:journal.catalogRevision};
    const catalogDir = path.join(root, 'data/catalog-current');
    const releaseBefore = '.catalog-current-releases/release-before';
    const releaseAfter = '.catalog-current-releases/release-1-cable-aabb';
    const beforePath = path.join(root, 'data', releaseBefore);
    const afterPath = path.join(root, 'data', releaseAfter);
    await fs.mkdir(path.dirname(beforePath), { recursive: true });
    await fs.rename(catalogDir, beforePath);
    await fs.cp(beforePath, afterPath, { recursive: true });
    await fs.symlink(releaseAfter, catalogDir);
    const entry = journal.registry.byVisualKey[catalog.visualKey];
    const transactions = path.join(root, entry.draftDir, 'binding-transactions');
    await fs.mkdir(transactions);
    await fs.writeFile(path.join(transactions, '0000.json'), JSON.stringify({
      status:'PREPARED',
      patch:{changes:[{sku:product.sku,before:null}]},
      publication:{before:releaseBefore,after:releaseAfter,mappingBefore:digest(JSON.parse(bindings))},
    }));
    await applyApprovedBindingPatches({ root: await fs.realpath(root) });
    expect(await fs.readlink(catalogDir)).toBe(releaseBefore);
    expect(await fs.readFile(path.join(root,'shared/generatedProductImages.json'),'utf8')).toBe(bindings);
    const rename = fs.rename.bind(fs);
    const failedWrite = vi.spyOn(fs,'rename').mockImplementation(async (from,to)=>{
      if (to.endsWith('/shared/generatedProductImages.json')) throw Error('Fixture write failure');
      return rename(from,to);
    });
    try {
      await expect(placeGalleryImages(journal,preview)).rejects.toThrow('Fixture write failure');
      expect(await fs.readFile(path.join(root,'shared/generatedProductImages.json'),'utf8')).toBe(bindings);
    } finally { failedWrite.mockRestore(); }
    const [patch] = await placeGalleryImages(journal, preview);
    expect(patch.changes.map(change=>change.sku)).toEqual(['TEST-A','TEST-B']);
    expect(await fs.readlink(catalogDir)).toBe(releaseBefore);
    const published = await buildCableGallery(root, {queueEnabled:false});
    expect(published.families[0].covered).toBe(2);
    expect(published.files.get(sha).summary.canRestore).toBe(true);
    await expect(placeGalleryImages(published, preview)).rejects.toThrow(/Охват изменился/);
    await expect(commitGalleryReviews(published, {reviewer:'Fixture',undo:true,
      rows:[{...row,revision:published.files.get(sha).summary.reviewRevision}]})).rejects.toThrow(/используется в каталоге/);
    const undoRow = { ...row, transactionId:patch.transactionId, placementHash:digest(patch.changes), head:published.files.get(sha).summary.journalHead };
    await expect(restoreGalleryImages(published,[{...undoRow,placementHash:'superseded'}])).rejects.toThrow(/новые привязки/);
    await expect(restoreGalleryImages(published,[{...undoRow,head:'superseded'}])).rejects.toThrow(/новые решения/);
    const [restored] = await restoreGalleryImages(published,[undoRow]);
    expect(restored.changes).toHaveLength(2);
    expect(await fs.readlink(catalogDir)).toBe(releaseBefore);
    journal = await buildCableGallery(root, {queueEnabled:false});
    expect(journal.families[0].covered).toBe(0);
    expect(journal.files.get(sha).summary.canRestore).toBe(false);
    expect(journal.files.get(sha).summary.catalogStatus).toBe('APPROVED');
    const secondRows = galleryPlacement(journal, [row]);
    const completed = await placeGalleryImages(journal, {
      rows: secondRows, hash: digest(secondRows), catalogRevision: journal.catalogRevision,
    });
    expect(completed[0].transactionId).not.toBe(patch.transactionId);
    const firstTransaction = path.join(path.dirname(patch.sourcePng), 'binding-transactions', patch.transactionId + '.json');
    expect(JSON.parse(await fs.readFile(firstTransaction, 'utf8')).status).toBe('RESTORED');
    expect(completed[0].changes.map(change=>change.sku)).toEqual(['TEST-A','TEST-B']);
    const filled = await buildCableGallery(root,{queueEnabled:false});
    expect(filled.files.get(sha).summary.referenceGroupCounts).toEqual({total:2,bound:2});
    const alternateDir = path.join(root, 'outputs/cable-replacement');
    await fs.cp(path.join(root, 'outputs/cable-draft'), alternateDir, { recursive:true });
    const alternate = PNG.sync.write(decoded, { filterType:0 });
    const alternateSha = digest(alternate);
    await fs.writeFile(path.join(alternateDir, 'image.png'), alternate);
    const available = await buildCableGallery(root, {queueEnabled:false});
    const alternateRow = { sha256:alternateSha, visualKey:catalog.visualKey,
      revision:available.files.get(alternateSha).summary.reviewRevision };
    const replacementRows = galleryPlacement(available, [alternateRow], { afterApproval:true });
    expect(replacementRows[0].skus).toEqual(['TEST-A','TEST-B']);
    await commitGalleryReviews(available, { reviewer:'Fixture', catalog:'APPROVED', rows:[alternateRow] });
    const [replacement] = await placeGalleryImages(available, {
      rows:replacementRows, hash:digest(replacementRows), catalogRevision:available.catalogRevision,
    }, { afterApproval:true });
    expect(replacement.changes.map(change => change.before.sha256)).toEqual([sha, sha]);
    const replaced = await buildCableGallery(root, {queueEnabled:false, archive:false});
    expect(replaced.files.get(alternateSha).bindings).toEqual(['TEST-A','TEST-B']);
    await restoreGalleryImages(replaced, [{ ...alternateRow, transactionId:replacement.transactionId }]);
    expect(JSON.parse(await fs.readFile(path.join(root,'shared/generatedProductImages.json'),'utf8'))
      .bySku['TEST-A'].sha256).toBe(sha);
    const restoredGallery = await buildCableGallery(root, {queueEnabled:false, archive:false});
    expect(restoredGallery.files.has(alternateSha)).toBe(true);
    expect(restoredGallery.items.some(item => item.sha256 === alternateSha)).toBe(false);
    await restoreGalleryImages(filled,[{...row, transactionId:completed[0].transactionId,
      placementHash:digest(completed[0].changes),head:filled.files.get(sha).summary.journalHead}]);
    await fs.writeFile(registryFile, originalRegistry);

    await commitGalleryReviews(library,{reviewer:'Fixture',catalog:'APPROVED',reference:'ADDITIONAL',rows:[row]});
    expect((await loadApprovedStyleReferences(root))[0]).toMatchObject({sha256:sha,permission:'ADDITIONAL'});
    const fullyApproved = await buildCableGallery(root,{queueEnabled:false});
    expect(fullyApproved.files.get(sha).summary.catalogStatus).toBe('APPROVED');
    await commitGalleryReviews(fullyApproved,{reviewer:'Fixture',reference:'DENIED',
      rows:[{...row,revision:fullyApproved.files.get(sha).summary.reviewRevision}]});
    expect(await loadApprovedStyleReferences(root)).toEqual([]);
    expect(await fs.readFile(path.join(root,'shared/generatedProductImages.json'),'utf8')).toBe(bindings);
    const legacyEvent = {
      sha256:sha,parent:null,before:{catalog:null,reference:null,referenceScope:null},
      after:{catalog:null,reference:null,referenceScope:null,visualApproval:{
        status:'APPROVED',reason:'Прежнее визуальное решение',name:product.name,family:'vvg',visualKey:catalog.visualKey,
      }},
      reviewer:'Fixture',note:'Прежнее визуальное решение',at:new Date().toISOString(),
      legacyRevision:item.legacyRevision,
    };
    await fs.writeFile(registryFile,JSON.stringify({
      ...JSON.parse(originalRegistry),reviewBySha256:{[sha]:[{...legacyEvent,hash:digest(legacyEvent)}]},
    }));
    const historical = await buildCableGallery(root,{queueEnabled:false});
    expect(historical.files.get(sha).summary).toMatchObject({
      status:'PENDING',catalogStatus:'UNDECIDED',referenceAllowed:false,
      visualApproval:{status:'APPROVED'},
    });
    await commitGalleryReviews(historical, { reviewer:'Fixture', manuallyChecked:true,
      rows:[{...row, revision:historical.files.get(sha).summary.reviewRevision}] });
    expect(historical.files.get(sha).summary.manuallyChecked).toBe(true);
    const checked = await buildCableGallery(root,{queueEnabled:false});
    expect(checked.files.get(sha).summary).toMatchObject({
      manuallyChecked:true, catalogStatus:'UNDECIDED', referenceAllowed:false,
    });
    await commitGalleryReviews(checked, { reviewer:'Fixture', manuallyChecked:false,
      rows:[{...row, revision:checked.files.get(sha).summary.reviewRevision}] });
    const unchecked = await buildCableGallery(root,{queueEnabled:false});
    expect(unchecked.files.get(sha).summary.manuallyChecked).toBe(false);

  } finally {await fs.rm(root,{recursive:true,force:true});}
},25000);

test('gallery skips report screenshots while retaining draft and catalog PNG paths', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cable-gallery-paths-'));
  const paths = [
    'outputs/cable-review/catalog-1.png',
    'outputs/cable-review/gallery-dark.png',
    'outputs/cable-review/qa-screen-3.png',
    'outputs/cable-review/image.png',
    'outputs/cable-review/variant-A.png',
    'outputs/cable-review/white.png',
    'public/product-images/generated/catalog-1.png',
  ];
  try {
    for (const file of paths) {
      await fs.mkdir(path.dirname(path.join(root, file)), { recursive: true });
      await fs.writeFile(path.join(root, file), '');
    }
    const found = [];
    for await (const location of galleryPngLocations(root, [], new Set())) found.push(location.file);
    expect(found.sort()).toEqual(paths.slice(3).sort());
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
