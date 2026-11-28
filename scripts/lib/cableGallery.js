import { cableFamilyScope } from './cableVisualClassification.js';
import { blocksCableReuse, cablePermission, cableRegistryReview, loadCableReviewDecisions } from './cableReviewPolicy.js';
import { cableReusableConstructionKey } from './cableReferenceCompatibility.js';
import { cableReferenceGroupId } from './cableGroupReferences.js';
import { galleryPngLocations, galleryPngSha, galleryPngAppearance } from './cableGalleryFiles.js';
import { galleryRevision, validateGalleryHistory } from './cableGalleryJournal.js';
import fs from 'node:fs/promises';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { digest, cableStyleReviewRequirements, matchesBindingSnapshot, readBindingTransactions } from './cableStyleBatch.js';
import { loadCableImageCatalog } from './cableSkuImageFacts.js';
import { getCatalogPhoto, isOpticalCable } from '../../shared/productImages.js';
import { readApprovedCableArchive } from './cableApprovedResults.js';
import { compareCableGenerationPriority, loadApprovedStyleReferences } from './cableApprovedStyleReference.js';
import { loadCableImageStyle } from './cableImageStyle.js';
import { readCableGenerationClaims } from './cableGenerationClaims.js';
import { cableIllustrationHold } from './cableIllustrationDefects.js';
import { previewCableSkuBatch } from '../cableSkuImage.js';

const optional = async promise => promise.catch(error => {
  if (error.code === 'ENOENT') return null;
  throw error;
});
const read = file => optional(fs.readFile(file, 'utf8').then(JSON.parse));
export async function buildCableGallery(root, {
  queueEnabled = true, fileCache = new Map(), archive = true, previewBatch = previewCableSkuBatch,
  additionalDraftFiles = [],
} = {}) {
  root = await fs.realpath(root);
  const at = file => path.join(root,file);
  const style = await loadCableImageStyle(root);
  const [snapshot, decisions, legacy, claims] = await Promise.all([
    loadCableImageCatalog(root),
    loadCableReviewDecisions(root),
    archive && read(at('outputs/cable-first-mass-archive-review/inventory.json')),
    (queueEnabled || !archive) && readCableGenerationClaims(root),
  ]);
  const { products, bindings, registry, overrides, cards: visible, listed } = snapshot;
  const issues = [];
  const references = await loadApprovedStyleReferences(root, { registry,
    onError: (entry, error) => issues.push({ file: entry.draftDir, reason: error.message }),
  });
  const relative = file => path.relative(root,file);
  const assets = new Map(Object.values(style.references).map(ref=>[ref.sha256,ref.path]));
  const cableProducts = products.filter(p=>p.catalogSectionSlug === 'kabel-i-provod' || listed.has(p.sku) && registry &&
    bindings.bySku?.[p.sku]?.kind === 'generated-illustration');
  const catalog = new Map(cableProducts.flatMap(({ sku }) => {
    const item = snapshot.item(sku);
    return item ? [[sku, item]] : [];
  }));
  const registryEntries = [...Object.values(registry.byVisualKey), ...Object.values(registry.alternativesBySha256 ?? {})];
  const files = new Map();
  const catalogImages = new Map();
  for (const { product } of catalog.values()) {
    const card = listed.get(product.sku);
    for (const value of [product.image, card?.image, overrides?.overrides?.[product.sku]?.image]) {
      const image = getCatalogPhoto(value);
      if (typeof image !== 'string' || !/^\/(?!\/)[^?#]+\.png$/iu.test(image) || image.split('/').includes('..')) continue;
      const file = 'public' + image;
      const manual = Object.values(overrides?.overrides ?? {}).some(row => row.image === image) ||
        (overrides?.matchers ?? []).some(row => row.image === image);
      const source = catalogImages.get(file) ?? {file, origin: manual ? 'manual' : 'catalog-photo', skus: new Set()};
      if (card) source.skus.add(product.sku);
      catalogImages.set(file, source);
    }
  }
  const historicalFiles = new Set();
  const activeFiles = archive ? [] : [
    ...additionalDraftFiles,
    ...Object.values(bindings.bySku ?? {}).map(({ image }) => image)
      .filter(image => /^\/product-images\/generated\/[a-z0-9_.-]+\.png$/iu.test(image))
      .map(image => 'public' + image),
    ...[...claims.values()].filter(claim => ['PENDING_REVIEW', 'HELD_DEFECT'].includes(claim.status) &&
      (claim.authoritative || !relative(claim.draftDir).startsWith('outputs/catalog-')))
      .map(claim => relative(path.join(claim.draftDir, 'image.png'))),
  ];
  for await (const {file: location, origin, error} of galleryPngLocations(root, catalogImages.values(), historicalFiles, { archive, activeFiles })) {
    if (error) { issues.push({file: location, reason: error}); continue; }
    let sha256;
    try { sha256 = await galleryPngSha(root, location, fileCache); }
    catch (error) { issues.push({file: location, reason: error.message}); continue; }
    let item = files.get(sha256);
    if (!item) {
      item = {sha256, locations:[], origins:new Set(), groups:[], archived:[], bindings:[], photoBindings:[],
        candidates:[], members:new Set(), history:[], metadata:[]};
      files.set(sha256,item);
    }
    if (item.locations.includes(location)) continue;
    const file = at(location);
    item.locations.push(location);
    item.origins.add(origin);
    if (catalogImages.has(location)) {
      item.photoBindings.push(...catalogImages.get(location).skus);
      for (const sku of catalogImages.get(location).skus) item.members.add(sku);
    }
    if (location.includes('!/')) continue;
    if (path.basename(file) === 'image.png') {
      const dir = path.dirname(file);
      const [group, request, approval, report] = await Promise.all(
        ['group.json', 'request.json', 'approval.json', 'review.json'].map(async name => {
          const file = path.join(dir, name);
          try { return await read(file); }
          catch (error) { issues.push({ file: relative(file), reason: error.message }); return null; }
        }));
      if (request || group?.profile) item.origins.add('generated');
      if (approval?.sha256 === sha256) item.history.push(approval);
      if (report?.validation?.sha256 === sha256)
        item.metadata.push({ date: report.createdAt ?? request?.createdAt, references: request?.referenceInputs ?? request?.reference,
          visualKey: group?.visualKey });
      if (group?.profile && group.visualKey) {
        const recorded = group.validation?.sha256 ?? group.manualReview?.sha256;
        if (recorded && recorded !== sha256) issues.push({file:relative(file),reason:'draft SHA mismatch'});
        else {
          item.groups.push({dir,group,request,modified:(await fs.stat(path.join(dir,'group.json'))).mtimeMs});
          for (const row of group.members ?? []) item.members.add(row.sku);
        }
      }
    }
  }
  for (const location of historicalFiles) {
    try {
      const data = await read(at(location));
      for (const row of Array.isArray(data) ? data : [data]) {
        const image = files.get(row?.sha256);
        if (!image || !(row.status || row.disposition)) continue;
        if (row.sku) image.members.add(row.sku);
        image.legacyName ??= row.name;
        const event = { ...row, source: row.source ?? location, note: row.note ?? row.reason };
        if (!image.history.some(existing => digest(existing) === digest(row))) image.history.push(event);
      }
    } catch (error) { issues.push({file: location, reason: error.message}); }
  }
  const metadataDir = at('data/product-image-metadata');
  for (const name of (archive ? await optional(fs.readdir(metadataDir)) ?? [] : []).filter(name => /^YU-.*\.json$/u.test(name))) {
    const metadata = await read(path.join(metadataDir, name));
    const image = files.get(metadata?.validation?.sha256);
    if (!image) continue;
    if (metadata.sku) image.members.add(metadata.sku);
    image.origins.add('generated');
    image.legacyName ??= metadata.product_name;
    image.metadata.push({ date: metadata.created_at ?? metadata.createdAt, visualKey: metadata.visualKey,
      family: metadata.family, references: { path: metadata.style_reference, sha256: metadata.style_reference_hash } });
    if (metadata.visual_review || metadata.status)
      image.history.push({ source: 'data/product-image-metadata/' + name, status: metadata.status,
        note: metadata.visual_review?.notes ?? metadata.reason, reviewedAt: metadata.updated_at,
        reviewer: metadata.visual_review?.reviewer });
  }
  for (const row of legacy?.rows ?? []) {
    const image = files.get(row.sha256);
    if (!image?.locations.includes(row.path)) continue;
    if (row.sku) image.members.add(row.sku);
    image.legacyName ??= row.name;
    image.origins.add('generated');
    image.metadata.push({ visualKey: row.archiveKey });
    if (row.historyStatus) image.history.push({status: row.historyStatus, source: 'Архив первой партии'});
  }
  for (const entry of registryEntries) {
    const image = files.get(entry.sha256);
    if (image) for (const sku of entry.skus ?? []) image.members.add(sku);
    const source = image?.groups.find(candidate=>relative(candidate.dir)===entry.draftDir && candidate.group.visualKey===entry.visualKey);
    let approval;
    try {
      if (!source) throw Error('Approved PNG or profile is missing from the inventory');
      ({ approval } = await readApprovedCableArchive(root, entry, source.group));
    } catch (error) {
      issues.push({file:entry.draftDir,reason:error.message});
      continue;
    }
    const canRestore = (await readBindingTransactions(source.dir)).some(({ transaction }) =>
      transaction.patch.pngSha256 === entry.sha256 &&
      transaction.patch.changes.every(({ sku, after }) => matchesBindingSnapshot(bindings.bySku?.[sku], after)));
    image.archived.push({ ...entry, approval, canRestore });
    image.history.push(approval, ...(approval.referencePermissionHistory ?? []));
  }
  for (const record of decisions) {
    const image = files.get(record.decision.sha256);
    const decisionImage = path.join(record.decisionDir, 'image.png');
    if (!image?.locations.includes(relative(decisionImage))) {
      if (!image && record.decision.status === 'REJECTED' && record.imageRemovedAt &&
          !await optional(fs.stat(decisionImage))) continue;
      issues.push({file:relative(record.decisionDir),reason:'review PNG SHA mismatch'});
      continue;
    }
    image.decision = record;
    image.history.push(...record.previous, record.decision);
  }
  let photoCount = 0;
  const familyRows = new Map(), eligible = snapshot.groups();
  const familyFor = ({ product, profile }) => cableFamilyScope(profile?.family ?? product.markFamily) || 'unknown';
  const unresolved = [];
  for (const value of catalog.values()) {
    const { product } = value;
    if (!listed.has(product.sku)) continue;
    const family = familyFor(value);
    if (!familyRows.has(family)) familyRows.set(family, { id:family, name: family === 'unknown' ? 'Без семейства' :
      String(product.markFamily ?? family).replace(/нг(?:\(А\))?(?:[-–][A-ZА-Я]+)*/iu, ''),
      total:0, covered:0, approved:0, pending:0, potential:new Set() });
    const progress = familyRows.get(family);
    progress.total++;
    if (value.hasPhoto) {photoCount++;progress.covered++;continue;}
    const published = value.generatedImage;
    if (published) {
      progress.covered++;
      const item = files.get(bindings.bySku[product.sku].sha256);
      if (item?.locations.includes('public'+published)) item.bindings.push(product.sku);
      else issues.push({file:'public'+published,reason:'published binding SHA mismatch'});
    }
  }
  const queue = [], held = [];
  const statusCounts = Object.fromEntries([
    'READY_REUSE', 'READY_GENERATE', 'NEEDS_TECHNICAL_DATA', 'NEEDS_REVIEW', 'PAID_ATTEMPT_PENDING', 'PROTECTED',
  ].map(status => [status, 0]));
  const opticalSkus = new Set(products.filter(isOpticalCable).map(product => product.sku));
  const plans = queueEnabled ? await previewBatch({
    root, snapshot, skus: [...catalog.keys()].filter(sku => !opticalSkus.has(sku)), resources: { style, claims, references, fileCache },
  }) : [];
  for (const { sku, skus, name, family, visualKey, constructionKey, status, request, reason, reasons, engineStatus } of plans) {
    statusCounts[status] += skus.length;
    if (status === 'READY_GENERATE') {
      queue.push({ visualKey, skus, family, name, status,
        technical: request.technicalProfile, composition: request.visualCompositionContract,
        references: request.referenceInputs });
    } else if (status === 'NEEDS_TECHNICAL_DATA' && !constructionKey) {
      unresolved.push({ sku, name, family, status,
        diagnosticKey: catalog.get(sku).diagnosticKey ?? JSON.stringify([family, reasons]),
        reasons });
    } else if (status !== 'PROTECTED' && status !== 'READY_REUSE') {
      held.push({ visualKey, skus, status, reason: reason ?? engineStatus });
    }
  }
  const referenceShas = new Map((Array.isArray(references) ? references : []).map(ref => [ref.sha256, ref.permission]));
  const catalogScopes = new Map();
  for (const [sku, value] of catalog) {
    if (!value.visualKey || !value.profile) continue;
    const key = value.visualKey + ':' + digest(value.profile);
    if (!catalogScopes.has(key)) catalogScopes.set(key, []);
    catalogScopes.get(key).push(sku);
  }
  for (const item of files.values()) {
    const selected = item.groups.find(row=>row.dir===item.decision?.decisionDir) ??
      item.groups.find(row=>row.dir.startsWith(at('outputs')+path.sep)) ?? item.groups[0];
    item.selected = selected;
    const group = selected?.group;
    const archived = item.archived[0];
    const hold = cableIllustrationHold(item.sha256);
    const decision = item.decision?.decision;
    item.approved = Boolean(archived);
    item.protected = assets.has(item.sha256);
    item.hold = hold?.defectId ?? (hold ? 'VVG_CUT_REVIEW' : null);
    item.durableStatus = decision?.status === 'REJECTED' ? 'REJECTED' : decision?.disposition === 'NEEDS_CORRECTION' ? 'NEEDS_CORRECTION' : null;
    item.journal = registry.reviewBySha256?.[item.sha256] ?? [];
    let review;
    try {
      if (item.journal.length) validateGalleryHistory(item.sha256, item.journal);
      review = item.journal.at(-1)?.after;
    } catch (error) { issues.push({file:item.sha256, reason:error.message}); }
    const observed = item.history.filter(row => !row.manualGallery);
    const historicalNegatives = observed.filter(row => /^REJECTED$|^NEEDS_(?:CORRECTION|REVISION)$/iu.test(row.disposition ?? row.status ?? ''));
    const negative = historicalNegatives.find(row => /^REJECTED$/iu.test(row.disposition ?? row.status)) ??
      historicalNegatives[0];
    item.legacyCatalog = item.durableStatus ?? (item.hold ? 'NEEDS_CORRECTION' :
      item.archived.some(entry => entry.APPROVED_FOR_CATALOG && !entry.approval.manualGallery) ? 'APPROVED' :
      negative ? (/^REJECTED$/iu.test(negative.disposition ?? negative.status) ? 'REJECTED' : 'NEEDS_CORRECTION') : 'UNDECIDED');
    item.legacyRevision = digest({ durable: decision ?? null,
      approvals: item.archived.filter(entry => !entry.approval.manualGallery).map(entry => entry.approval),
      historicalNegative: [...new Set(historicalNegatives.map(row => row.sha256 + ':' + (row.disposition ?? row.status) + ':' + (row.note ?? '')))].sort() });
    const catalogStatus = review?.catalog ?? item.legacyCatalog;
    item.referenceAllowed = referenceShas.has(item.sha256) || item.protected;
    item.referenceConfigured = item.archived.some(entry=>entry.APPROVED_AS_REFERENCE === true);
    item.legacyReference = item.protected ? 'PROTECTED' : item.referenceConfigured ? 'ADDITIONAL' :
      (item.history.some(event => event.enabled === false) ? 'DENIED' : 'UNDECIDED');
    const referenceStatus = review?.reference ?? item.legacyReference;
    item.status = item.protected ? 'PROTECTED' : catalogStatus === 'UNDECIDED' ?
      (group || decision ? 'PENDING' : 'ARCHIVED') : catalogStatus;
    const approvedScopes = item.approvedScopes = new Set(item.archived.filter(entry => {
      try { return !item.hold && cablePermission(registry, entry, 'assign'); }
      catch (error) { issues.push({file:entry.draftDir, reason:error.message}); return false; }
    }).map(entry => entry.visualKey + ':' + entry.profileHash));
    item.conflict = item.archived.some(entry => entry.APPROVED_FOR_CATALOG) &&
      !approvedScopes.size && (Boolean(item.durableStatus) || blocksCableReuse(review?.catalog));
    item.scopes = [...new Map(item.groups.map(({group}) => {
      const profileHash = digest(group.profile);
      const key = group.visualKey + ':' + profileHash;
      const current = new Set(catalogScopes.get(key) ?? []);
      for (const sku of item.bindings)
        if (bindings.bySku[sku]?.visualKey === group.visualKey) current.add(sku);
      return [key, { visualKey: group.visualKey, profileHash, profile: group.profile, skus: [...current] }];
    })).values()].filter(scope => scope.skus.length ||
      eligible.has(cableReusableConstructionKey(scope.profile)));
    item.family = group?.profile.family ?? [...item.members].map(sku=>catalog.get(sku)?.product.markFamily).find(Boolean) ??
      item.metadata.find(row => row.family)?.family ?? review?.visualApproval?.family ?? 'Без подтверждённого профиля';
    item.visualKey = group?.visualKey ?? archived?.visualKey ?? item.metadata.find(row => row.visualKey)?.visualKey ?? review?.visualApproval?.visualKey ?? null;
    item.name = [...item.members].map(sku=>catalog.get(sku)?.product.name).find(Boolean) ?? item.legacyName ?? review?.visualApproval?.name ?? path.basename(item.locations[0]);
    item.history = [...new Map(item.history.map(event => [digest(event), event])).values()];
    const familyId = cableFamilyScope(item.family);
    const profile = group?.profile;
    item.placement = item.scopes.flatMap(scope => {
      const archivedForCatalog = item.archived.some(entry => entry.APPROVED_FOR_CATALOG &&
        entry.visualKey === scope.visualKey && entry.profileHash === scope.profileHash);
      if (item.hold) return [];
      const blocked = (archivedForCatalog && !approvedScopes.has(scope.visualKey + ':' + scope.profileHash)) ||
        blocksCableReuse(review?.catalog) || blocksCableReuse(item.durableStatus) &&
        review?.supersedes !== digest(decision);
      const members = [...snapshot.plan(scope.profile).compatibleSkus].sort();
      return [{ visualKey:scope.visualKey, profileHash:scope.profileHash, skus:members, blocked }];
    });
    item.candidates = [...new Set(item.placement.filter(row => !row.blocked).flatMap(row => row.skus))];
    const primaryPlacement = item.placement.find(row => row.visualKey === item.visualKey);
    const progress = familyRows.get(familyId);
    if (progress && !item.protected) {
      if (['APPROVED','WITH_NOTES'].includes(item.status)) progress.approved++;
      if (['APPROVED','WITH_NOTES','PENDING'].includes(item.status) && !item.hold && !review?.visualApproval)
        for (const sku of primaryPlacement?.skus ?? []) progress.potential.add(sku);
    }
    const origins = [...item.origins].filter(origin => origin !== 'unknown' || item.origins.size === 1);
    const activeBindings = new Set([...item.bindings, ...item.photoBindings]);
    const placementError = primaryPlacement?.skus.length &&
      item.journal.at(-1)?.note?.startsWith('Назначение не выполнено:')
      ? item.journal.at(-1).note : null;
    item.summary = {sha256:item.sha256, family:item.family, visualKey:item.visualKey,name:item.name,status:item.status,
      placementError,
      manuallyChecked: review?.manuallyChecked === true,
      catalogStatus, referenceStatus, visualApproval:review?.visualApproval ?? null, origins, conflict:Boolean(item.conflict), unknown: !item.scopes.length,
      approved:item.approved, referenceAllowed:item.referenceAllowed, referenceConfigured:item.referenceConfigured,
      protected:item.protected, count:item.candidates.length, familyId, coverage:primaryPlacement?.blocked ? 0 : primaryPlacement?.skus.length ?? 0,
      referenceGroupId:cableReferenceGroupId(item.groups.find(row =>
        item.archived.some(entry => path.resolve(root,entry.draftDir) === row.dir &&
          entry.visualKey === row.group.visualKey && entry.APPROVED_FOR_CATALOG))?.group.profile ?? profile),
      modified:item.selected?.modified ?? 0, cores:profile?.cores ?? null, pairedGroupSize:profile?.pairedGroupSize ?? null,
      shield:profile?.shield ?? false, armor:profile?.armor ?? false,
      conductorConstruction: ['solid', 'stranded'].includes(profile?.conductorConstruction)
        ? profile.conductorConstruction : null,
      appearance: await galleryPngAppearance(root, item, fileCache),
      geometry:profile?.geometry ?? null, canRestore:item.archived.some(entry=>entry.canRestore), bindings:activeBindings.size,
      copies:item.locations.length, reviewRevision:galleryRevision(item), journalHead:item.journal.at(-1)?.hash ?? null,
      families:[...new Set([item.family, ...item.scopes.map(scope => scope.profile.family),
        ...[...item.members].map(sku => catalog.get(sku)?.product.markFamily)].filter(Boolean))],
      visualKeys:[...new Set([item.visualKey, ...item.scopes.map(scope => scope.visualKey), ...item.metadata.map(row => row.visualKey)].filter(Boolean))],
      skus:[...new Set([...item.members,...activeBindings,...item.candidates])],
      boundNames:[...new Set([...activeBindings].map(sku=>catalog.get(sku)?.product.name).filter(Boolean))]};
  }
  for (const [sha, events] of Object.entries(registry.reviewBySha256 ?? {}))
    if (!files.has(sha) && events.some(event => !event.archivedReview))
      issues.push({file:sha, reason:'Для записи журнала отсутствует PNG.'});
  const appliedSkus = new Set([...files.values()].filter(({ summary }) =>
    ['APPROVED', 'WITH_NOTES'].includes(summary.catalogStatus)).flatMap(item => item.bindings));
  const groupKey = scope => cableReusableConstructionKey(scope.profile) ?? scope.visualKey + ':' + scope.profileHash;
  const approvedGroups = new Set([...files.values()].flatMap(item => item.scopes
    .filter(scope => item.approvedScopes.has(scope.visualKey + ':' + scope.profileHash))
    .map(groupKey)));
  const approvedCorrections = new Set();
  for (const item of files.values()) {
    if (!item.approvedScopes.size) continue;
    for (const { group, request } of item.groups) {
      const correction = request?.galleryCorrection;
      if (correction?.decisionHash && item.approvedScopes.has(group.visualKey + ':' + digest(group.profile)) &&
          files.get(correction.sha256)?.summary.journalHead === correction.decisionHash)
        approvedCorrections.add(correction.sha256);
    }
  }
  const retryItems = new Map();
  const items = [...files.values()].filter(item => {
    const summary = item.summary;
    if (!archive && !summary.protected && summary.skus.length &&
        summary.skus.every(sku => opticalSkus.has(sku))) return false;
    const supersededDraft = ['PENDING', 'NEEDS_CORRECTION', 'REJECTED'].includes(summary.status) &&
      !item.approvedScopes.size && !summary.protected && !summary.bindings &&
      !summary.referenceAllowed && !summary.referenceConfigured;
    if (!archive && supersededDraft &&
        (approvedCorrections.has(item.sha256) ||
          (item.scopes.length && item.scopes.every(scope => approvedGroups.has(groupKey(scope))))))
      return false;
    const members = new Set([...summary.skus, ...item.placement.flatMap(row => row.skus)]);
    const replaced = !summary.protected && !summary.bindings && !summary.referenceAllowed &&
      !summary.referenceConfigured && members.size && [...members].every(sku => appliedSkus.has(sku));
    if (!archive && replaced && item.scopes.length && item.scopes.every(scope => {
      const key = cableReusableConstructionKey(scope.profile);
      const skus = key && snapshot.plan(key).groupSkus;
      return skus?.length && skus.every(sku => {
        const replacement = files.get(bindings.bySku?.[sku]?.sha256);
        return replacement !== item && replacement?.scopes.some(candidate =>
          cableReusableConstructionKey(candidate.profile) === key) && appliedSkus.has(sku);
      });
    })) return false;
    const correction = cableRegistryReview(registry, item.sha256)?.correction;
    if (summary.catalogStatus === 'NEEDS_CORRECTION' && correction?.reason) {
      summary.correctionReason = correction.reason;
      const sku = findGalleryRetrySku({ catalog, listed, bindings }, item, correction);
      if (!archive && sku && !appliedSkus.has(sku)) retryItems.set(summary, sku);
    }
    return true;
  }).map(item=>item.summary).sort((a,b)=>a.family.localeCompare(b.family)||String(a.visualKey).localeCompare(String(b.visualKey))||a.name.localeCompare(b.name));
  for (const item of items) {
    const family = familyRows.get(item.familyId);
    if (family && item.status === 'PENDING') family.pending++;
  }
  const retryPlans = queueEnabled || !retryItems.size ? plans : await previewCableSkuBatch({
    root, snapshot, skus: [...new Set(retryItems.values())], resources: { style, claims, references, fileCache },
  });
  const reusableSkus = new Set(retryPlans.filter(plan => plan.status === 'READY_REUSE').flatMap(plan => plan.skus));
  for (const [summary, sku] of retryItems) summary.needsRegeneration = !reusableSkus.has(sku);
  const referenceGroupCounts = new Map(items.filter(item => item.referenceGroupId)
    .map(item => [item.referenceGroupId, new Set()]));
  const boundSkus = new Set([...files.values()].flatMap(item => item.bindings));
  for (const { product, profile, visualKey, issues:profileIssues } of catalog.values()) {
    if (!visualKey || profileIssues.length || !listed.has(product.sku)) continue;
    const counts = referenceGroupCounts.get(cableReferenceGroupId(profile));
    if (!counts) continue;
    counts.add(product.sku);
  }
  for (const item of files.values()) {
    const members = referenceGroupCounts.get(item.summary.referenceGroupId);
    if (members) for (const sku of item.bindings) members.add(sku);
  }
  for (const item of items) {
    const members = referenceGroupCounts.get(item.referenceGroupId);
    item.referenceGroupCounts = members && {
      total:members.size, bound:[...members].filter(sku => boundSkus.has(sku)).length,
    };
  }
  const families = [...familyRows.values()].map(({ potential, ...row }) => ({
    ...row, missing:row.total-row.covered, expected:row.covered+potential.size,
  })).sort((a,b) => b.missing-a.missing || a.name.localeCompare(b.name,'ru'));
  const workGroups = (queueEnabled ? [...Map.groupBy(
    plans.filter(plan => plan.constructionKey && plan.status !== 'PROTECTED'),
    plan => plan.constructionKey
  ).values()].map(group => ({
    ...(group.find(plan => plan.status === 'READY_REUSE') ??
      group.find(plan => plan.status === 'READY_GENERATE') ?? group[0]),
    skus: [...new Set(group.flatMap(plan => plan.skus))],
  }))
    : [...eligible.values()].flatMap(rows => {
      const members = rows.filter(({ product }) => catalog.has(product.sku) && !opticalSkus.has(product.sku));
      const first = members[0]?.product;
      return first ? [{ sku: first.sku, name: first.name, skus: members.map(({ product }) => product.sku) }] : [];
    }))
    .map(({ sku, name, skus, status, request }) => ({ sku, name, count: skus.length, skus, status,
      references: request?.referenceInputs }));
  const total = families.reduce((sum, family) => sum + family.total, 0);
  const attached = new Set([...files.values()].flatMap(item=>item.bindings)).size;
  const work = {
    total: catalog.size, listed: total, approved: attached, photo: photoCount, statuses: queueEnabled ? statusCounts : {},
    missing: catalog.size - attached - photoCount,
    pending: items.filter(item => item.status === 'PENDING').length,
    groups: workGroups.sort((a, b) =>
      Number(b.status === 'READY_GENERATE') - Number(a.status === 'READY_GENERATE') ||
      compareCableGenerationPriority(a, b) || a.name.localeCompare(b.name, 'ru')).concat(queueEnabled
      ? [...Map.groupBy(products.filter(product => opticalSkus.has(product.sku) && listed.has(product.sku)),
        product => product.markFamily ?? product.mark).values()].map(group => ({
        sku: group[0].sku, name: group[0].name, count: group.length,
        skus: group.map(product => product.sku), status: 'DEFERRED_OPTICAL',
      }))
      : []),
  };
  return {root, snapshot, files, items, families, catalog, visibleProducts:visible, listed, bindings, overrides, queue, held, unresolved, plans, issues, style, registry, work, references,
    referenceCatalogHash:digest(products), catalogRevision:digest({products,bindings,overrides}),
    stats:{uniquePng:items.length,approved:items.filter(i=>['APPROVED','WITH_NOTES'].includes(i.catalogStatus)).length,
      primary:items.filter(i=>i.referenceAllowed && i.referenceStatus==='PRIMARY').length,
      additional:items.filter(i=>i.referenceAllowed && i.referenceStatus==='ADDITIONAL').length,
      catalogOnly:items.filter(i=>['APPROVED','WITH_NOTES'].includes(i.catalogStatus) && !i.referenceAllowed).length,
      pending:items.filter(i=>i.catalogStatus==='UNDECIDED' && !i.protected).length,
      archived:items.filter(i=>i.status==='ARCHIVED' && !i.bindings).length,
      duplicates:items.filter(i=>i.copies>1).length, conflicts:items.filter(i=>i.conflict).length, unknown:items.filter(i=>i.unknown).length,
      locations:items.reduce((sum,i)=>sum+i.copies,0),
      correction:items.filter(i=>i.status==='NEEDS_CORRECTION').length,
      rejected:items.filter(i=>i.status==='REJECTED').length,coveredSku:attached,photoSku:photoCount,
      reuseSku:queueEnabled ? statusCounts.READY_REUSE : null,
      readyProfiles:queueEnabled ? queue.length : null,
      unresolvedSku:unresolved.length,unresolvedGroups:new Set(unresolved.map(row=>row.diagnosticKey).filter(Boolean)).size,heldProfiles:queueEnabled ? held.length : null,
      integrityIssues:issues.length}};
}

function findGalleryRetrySku(library, item, correction) {
  if (correction?.sku) {
    const sku = correction.sku;
    const current = library.catalog.get(sku);
    return item.members.has(sku) && library.listed.has(sku) && !library.bindings.bySku?.[sku] &&
      current?.visualKey === correction.visualKey && digest(current.profile) === correction.profileHash ? sku : undefined;
  }
  return (correction && item.scopes
    .find(scope => scope.visualKey === correction.visualKey && scope.profileHash === correction.profileHash)?.skus
    .find(sku => library.listed.has(sku) && !library.bindings.bySku?.[sku] &&
      library.catalog.get(sku)?.visualKey === correction.visualKey)) ?? (correction && [...item.members].find(sku => {
    if (!library.listed.has(sku) || library.bindings.bySku?.[sku]) return false;
    const current = library.catalog.get(sku);
    return current?.visualKey === correction.visualKey && digest(current.profile) === correction.profileHash &&
      item.scopes.some(scope => scope.visualKey === correction.visualKey && isDeepStrictEqual(scope.profile, current.profile));
  }));
}

export function describeCableGalleryItem(library, item) {
  const group = item.selected?.group;
  const correction = cableRegistryReview(library.registry, item.sha256)?.correction;
  const retrySku = findGalleryRetrySku(library, item, correction);
  const validations = item.groups.filter(({ dir }) => !dir.startsWith(path.join(library.root,'data/cable-approved-results')+path.sep))
    .flatMap(({ group, request }) => {
      if (group.standardVersion !== library.style.version ||
          !item.scopes.some(scope => scope.visualKey === group.visualKey && scope.profileHash === digest(group.profile))) return [];
      try {
        const { required, technical, composition } = cableStyleReviewRequirements(group, request);
        return [{ visualKey: group.visualKey, required, technical, needsObservations: Boolean(composition) }];
      } catch { return []; }
    });
  let requirements = null, reviewBlocker = null;
  if (!group || group.standardVersion !== library.style.version)
    reviewBlocker = 'Для утверждения нужен сохранённый технический профиль текущего стандарта.';
  else try {
    const { required, technical, composition } = cableStyleReviewRequirements(group,item.selected.request);
    requirements = {required, technical, needsObservations:Boolean(composition)};
  } catch(error) { reviewBlocker = error.message; }
  return {...item.summary, placement:item.placement, paths:item.locations, history:item.history, hold:item.hold, retrySku,
    needsRecertification:Boolean(item.durableStatus && !item.journal.at(-1)?.after.supersedes),
    journal:item.journal, legacyCatalog:item.legacyCatalog, validations,
    createdAt:item.metadata.map(row => row.date).filter(Boolean).sort()[0] ?? null,
    referenceSources:[...new Map([...item.metadata.map(row => row.references),
      ...item.groups.map(row => row.request?.referenceInputs ?? row.request?.reference)].filter(Boolean).map(ref => [digest(ref),ref])).values()],
    scopes:item.scopes.map(({ profile, ...scope }) => ({ ...scope, family: profile.family, visualizationType: profile.visualizationType })),
    catalogArchived:item.archived.some(entry=>entry.APPROVED_FOR_CATALOG),
    referenceArchived:item.archived.map(entry=>entry.visualKey),
    revision:digest({decision:item.decision?.decision??null, history:item.history}),
    profile:group?.profile??null, requirements, reviewBlocker,
    canApprove:!reviewBlocker && !item.protected && !item.approved && !item.hold,
    currentBindings:[...new Set([...item.bindings,...item.photoBindings])], compatibleCandidates:item.candidates,
    catalog:item.summary.skus.map(sku=>{
      const value=library.catalog.get(sku);
      return {sku,name:value?.product.name,fields:value?.source.fields,issues:value?.issues};
    })};
}
