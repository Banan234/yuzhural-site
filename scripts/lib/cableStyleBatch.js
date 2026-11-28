import { cableCorrectionConstruction } from './cableCorrectionConstruction.js';
import { isDeepStrictEqual } from 'node:util';
import { cableIllustrationHold, cableReviewCheckAccepted, cableIllustrationDefects } from './cableIllustrationDefects.js';
import { cableReusableConstructionKey, cableVisibleConstructionKey, CABLE_CATALOG_REUSE } from './cableReferenceCompatibility.js';
import { cablePermission, persistCableReviewDecision } from './cableReviewPolicy.js';
import { CATALOG_CABLE_VERSION, cableSectionVariantReader, requireCableCatalogProfile } from './cableCatalogProfile.js';
import { cableGenerationClaimKey } from './cableGenerationClaims.js';
import { assertCableIllustrationPrompt, cableIllustrationRulesHash, selectCableIllustrationRules, vvgCutQuality } from './cableIllustrationRules.js';
import {
  approvedCableVerificationContext,
  archiveApprovedCableResult,
  verifyApprovedCableResult,
} from './cableApprovedResults.js';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { loadCableImageStyle } from './cableImageStyle.js';
import { validateCableImagePng } from './cableImagePng.js';
import { PNG } from 'pngjs';
import { buildCableTechnicalProfile } from './cableTechnicalProfile.js';
import { deriveMulticoreComposition, inspectMulticoreComposition, multicoreCompositionReviewChecks } from './cableMulticoreComposition.js';
import { CABLE_FRAME_REVIEW_CHECKS, CABLE_STYLE_REVIEW_CHECKS } from './cableCoreGeometry.js';
import { approvedCableImagePath, cableDisplaySource, getCableApproval, getGeneratedProductImage } from '../../shared/productImages.js';
import { imageDisposition, loadCableImageCatalog } from './cableSkuImageFacts.js';
import { acquirePriceImportLock } from './importLock.js';
import { commitArtifactBatch } from './artifactTransaction.js';
import { rebuildCatalogImagePages } from './rebuildCatalogImagePages.js';
export const digest = (value) =>
  createHash('sha256')
    .update(
      typeof value === 'string' || Buffer.isBuffer(value)
        ? value
        : JSON.stringify(value)
    )
    .digest('hex');
const read = async (file) => JSON.parse(await fs.readFile(file, 'utf8'));
const optional = async (file) => {
  try {
    return await read(file);
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw e;
  }
};
const atomic = async (file, value) => {
  const temp = file + '.tmp';
  await fs.writeFile(temp, JSON.stringify(value, null, 2) + '\n');
  await fs.rename(temp, file);
};
export function cableStyleReviewRequirements(group, request) {
  const historicalTargetedEdit = Boolean(request?.editTarget);
  const correction = request?.galleryCorrection?.note?.startsWith('Уточнённый конструктивный контракт. ') &&
    group.members?.length === 1 && cableCorrectionConstruction(group.profile, group.members[0].sku);
  const renderingProfile = correction && isDeepStrictEqual(request.renderingProfile, correction.profile) &&
    isDeepStrictEqual(request.technicalProfile, group.technicalProfile) ? request.renderingProfile : null;
  const profile = renderingProfile ?? group.profile;
  const composition = deriveMulticoreComposition(profile, { historicalTargetedEdit });
  const technical = (renderingProfile || group.profile.technicalConstruction?.transcabUnscreened === true) &&
    group.technicalProfile && isDeepStrictEqual(request?.technicalProfile, group.technicalProfile)
    ? group.technicalProfile
    : buildCableTechnicalProfile(profile);
  const activeRules = selectCableIllustrationRules(profile, technical, { editTarget: historicalTargetedEdit });
  const required = [...new Set([
    ...CABLE_STYLE_REVIEW_CHECKS, ...CABLE_FRAME_REVIEW_CHECKS,
    ...(vvgCutQuality(profile, technical)?.checks ?? []),
    ...multicoreCompositionReviewChecks(composition),
    ...(request?.cutRevision?.version === 'vvg-review-revision-1' ? ['targetAnatomyPreserved'] : []),
    ...(request?.coreArrangement?.id === 'five-perimeter' ? ['fivePerimeterAllCoresInsideJacket'] : []),
    ...activeRules.flatMap(rule => rule.review ?? []),
  ])];
  return { composition, technical, activeRules, required };
}
/** Explicit review only; no binding. Exact PNG hash, reviewer and checks required. */
export async function recordCableStyleReview({ root, draftDir, decision, verifyOnly = false }) {
  const style = await loadCableImageStyle(root);
  const group = await read(path.join(draftDir, 'group.json')),
    image = await fs.readFile(path.join(draftDir, 'image.png'));
  const actualRoot = await fs.realpath(root);
  const actualDraft = await fs.realpath(draftDir);
  const allowedRoots = ['outputs', 'data/product-image-metadata/review-decisions'];
  if (!allowedRoots.some(folder => actualDraft.startsWith(path.join(actualRoot, folder) + path.sep)))
    throw Error('Review must target a draft or a durable review copy');
  if (group.status === 'APPROVED' && decision.status !== 'APPROVED')
    throw Error('Approved decisions require the separate withdrawal procedure');
  const request = await optional(path.join(draftDir, 'request.json'));
  const ownerApproved = decision.manualGallery === true && decision.ownerVisualApproval === true;
  if (decision.status === 'APPROVED' && (request?.catalogSource?.version === CATALOG_CABLE_VERSION ||
      group.profile.technicalConstruction?.source === CATALOG_CABLE_VERSION)) {
    if (!group.members?.length) throw Error('Catalog draft has no SKU identity');
    for (const { sku } of group.members) {
      const catalog = await requireCableCatalogProfile(root, sku);
      const { illustrationScope: currentScope, illustrationCovering: currentCovering, ...currentProfile } = catalog.profile;
      const { illustrationScope: savedScope, illustrationCovering: savedCovering, ...savedProfile } = group.profile;
      if (catalog.visualKey !== group.visualKey || !isDeepStrictEqual(currentProfile, savedProfile)) {
        const construction = group.visibleConstructionGroup && cableReusableConstructionKey(group.profile);
        if (!construction || cableReusableConstructionKey(catalog.profile) !== construction)
          throw Error('Catalog changed after draft generation: ' + sku);
      }
    }
  }
  const review = decision.status === 'APPROVED' ? cableStyleReviewRequirements(group, request) : {};
  const { composition, technical, activeRules = [], required = [] } = review;
  const validation = validateCableImagePng(image, {
    background: decision.status === 'APPROVED' ? 'transparent' : undefined,
    composition: { rightEdgeCrop: true },
  });
  if (decision.status === 'APPROVED' && cableIllustrationHold(validation.sha256))
    throw Error('VVG source has an open cut-quality correction');
  const compositionChecks = multicoreCompositionReviewChecks(composition);
  if (request?.ruleTrace && decision.status === 'APPROVED') {
    if (digest(request.ruleTrace.ids) !== digest(activeRules.map(rule => rule.id)))
      throw Error('Draft rule trace differs from the rules applicable to this cable');
    assertCableIllustrationPrompt(activeRules, request.prompt);
  }
  if (decision.status === 'APPROVED' &&
      (!validation.bounds || !validation.has_transparency ||
        (request && (digest(request.profile) !== digest(group.profile) ||
          request.standardVersion !== group.standardVersion))))
    throw Error('Draft pixels or request profile do not support approval');
  if (group.standardVersion !== style.version && decision.status === 'APPROVED')
    throw Error(
      'Draft uses an older style standard; cannot approve under current geometry rules'
    );
  if (
    decision.sha256 !== digest(image) ||
    !decision.reviewer ||
    !['APPROVED', 'REJECTED', 'NEEDS_REVIEW'].includes(decision.status)
  )
    throw Error('Review requires exact PNG hash, reviewer and decision');
  if (
    decision.status === 'APPROVED' && !ownerApproved &&
    !required.every(k => cableReviewCheckAccepted(decision, k))
  )
    throw Error('All manual checks must pass before approval');
  let pixelReview;
  if (decision.status === 'APPROVED' && !ownerApproved && compositionChecks.length) {
    pixelReview = inspectMulticoreComposition(
      PNG.sync.read(image), validation, group.profile,
      technical, decision.observations
    );
    const unresolved = pixelReview.findings.filter(check =>
      !cableReviewCheckAccepted({ ...decision, checks: {} }, check));
    if (unresolved.length || pixelReview.missing.length)
      throw Error('Multicore verification incomplete: ' + [...unresolved, ...pixelReview.missing].join(', '));
  }
  const linkedDefects = cableIllustrationDefects.filter(defect =>
    defect.observedSha256?.includes(decision.sha256) ||
    defect.hold?.some(item => item.sha256 === decision.sha256) ||
    defect.catalogAcceptances?.some(item => item.sha256 === decision.sha256));
  const record = {
    reviewSchemaVersion: 'cable-review-2',
    scope: { family: group.profile.family, skus: [...new Set(group.members?.map(member => member.sku) ?? [])] },
    defectRules: linkedDefects.map(defect => ({
      defectId: defect.id, ruleId: defect.ruleId, version: defect.ruleVersion ?? null,
      rulesSha256: defect.rulesSha256 ?? null, requirement: defect.expected ?? defect.description,
    })),

    ...decision,
    ...(pixelReview ? { pixelReview } : {}),
    ...(!ownerApproved && activeRules.length ? { reviewedRules: { sha256: cableIllustrationRulesHash,
      ids: activeRules.map(rule => rule.id), checks: required } } : {}),
    APPROVED_FOR_CATALOG: decision.status === 'APPROVED' && !decision.archiveOnly && decision.APPROVED_FOR_CATALOG !== false,
    APPROVED_AS_REFERENCE: decision.status === 'APPROVED' && !decision.archiveOnly && decision.APPROVED_AS_REFERENCE === true,
    visualKey: group.visualKey,
    standardVersion: group.standardVersion,
    reviewedAt: new Date().toISOString(),
  };
  if (verifyOnly) return record;
  const durableDecision = await persistCableReviewDecision({
    root, draftDir, image, group: { ...group, status: record.status }, request, decision: record,
    claimKey: cableGenerationClaimKey(group.profile, request?.cutRevision ?? group.cutRevision),
    stageApproval: record.status === 'APPROVED' ? stagedRegistry =>
      archiveApprovedCableResult({ root, draftDir,
        group: { ...group, multicoreComposition: composition }, approval: record, stagedRegistry }) : undefined,
  });
  await atomic(path.join(draftDir, 'approval.json'), durableDecision);
  await atomic(path.join(draftDir, 'group.json'), {
    ...group,
    status: decision.status,
    multicoreComposition: composition,
    manualReview: durableDecision,
    automaticProductionBinding: false,
  });
  return durableDecision;
}
/** Prepare a reviewable patch first. Does not write public files, bindings or production manifest. */
export async function prepareApprovedBindingPatch({
  root,
  draftDir,
  products,
  visibleProducts,
  bindings,
  overrides,
  currentGroup,
  onlyUnbound = false,
  style,
  registry,
  reviewedReuse,
  readProfile = cableSectionVariantReader(products),
}) {
  style ??= await loadCableImageStyle(root);
  registry ??= await optional(path.join(root, 'data/cable-approved-results/registry.json'));
  const group = await read(path.join(draftDir, 'group.json'));
  const source = await read(path.join(draftDir, 'approval.json'));
  const request = approvedCableVerificationContext(style, group.profile);
  const archived = await verifyApprovedCableResult(root, registry, group.visualKey, group.profile,
    request, { sha256: source.sha256, forReuse: true });
  if (archived?.APPROVED_FOR_CATALOG !== true || archived.sha256 !== source.sha256 ||
      group.standardVersion !== style.version || group.draftKey !== archived.draftKey)
    throw Error('Image is not approved for the catalog in the permanent registry');
  const { approval } = archived;
  if (!approval.ownerVisualApproval && !multicoreCompositionReviewChecks(group.multicoreComposition).every(key => cableReviewCheckAccepted(approval, key)))
    throw Error('Archived approval is missing recorded visual checks');
  if (approval.reviewedRules &&
      (!Array.isArray(approval.reviewedRules.checks) ||
        !approval.reviewedRules.checks.every(key => cableReviewCheckAccepted(approval, key))))
    throw Error('Archived approval is missing recorded visual checks');
  const live = new Map(products.map((p) => [p.sku, p])),
    visible = new Map(visibleProducts.map((p) => [p.sku, p]));
  if (
    currentGroup &&
    (currentGroup.visualKey !== group.visualKey ||
      digest(currentGroup.profile) !== digest(group.profile))
  )
    throw Error('Current SKU group construction differs from approved image');
  const constructionKey = cableReusableConstructionKey(group.profile);

  const members = currentGroup
    ? currentGroup.members.filter((m) =>
        currentGroup.eligibleSkus.includes(m.sku)
      )
    : group.members;
  const keyFor = (profile, product, catalog) => cableVisibleConstructionKey(profile, {
    planning: true, groupMember: true, product, known: catalog.known,
  });
  const groupSource = currentGroup?.v4SourceSku && live.get(currentGroup.v4SourceSku);
  const groupKey = groupSource && keyFor(currentGroup.v4Profile, groupSource, readProfile(groupSource));
  if (groupSource) {
    const archivedKey = keyFor(group.profile, groupSource, readProfile(groupSource));
    if (!groupKey || groupKey !== archivedKey)
      throw Error('Approved PNG differs from V4 group construction');
  }
  const changes = [];
  for (const member of members) {
    const p = live.get(member.sku);
    if (!p || digest(p) !== member.productHash)
      throw Error('SKU source changed after dry-run');
    const catalog = readProfile(p);
    if (catalog.issues.length) throw Error('NEEDS_TECHNICAL_REVIEW: ' + catalog.issues.join(' | '));
    if (onlyUnbound && (bindings.bySku?.[p.sku] || !visible.has(p.sku)))
      throw Error('SKU is already assigned or hidden: ' + p.sku);
    const compatible = constructionKey && constructionKey === cableReusableConstructionKey(catalog.profile);
    const decision = reviewedReuse?.[p.sku];
    const reviewed = decision?.sha256 === approval.sha256 && decision.basis?.trim() &&
      decision.source === cableDisplaySource(p);
    if (!reviewed && (groupKey ? groupKey !== keyFor(catalog.profile, p, catalog) : !compatible))
      throw Error('Approved PNG differs from current catalog facts: ' + p.sku);
    if (
      imageDisposition(
        p,
        visible.get(p.sku),
        bindings.bySku?.[p.sku],
        overrides
      )
    )
      throw Error('Manual/photo image is protected: ' + p.sku);
    if (
      JSON.stringify(bindings.bySku?.[p.sku] || null) !==
      JSON.stringify(member.oldBinding)
    )
      throw Error('Binding changed since plan: ' + p.sku);
    changes.push({
      sku: p.sku,
      before: member.oldBinding,
      after: {
        image: approvedCableImagePath(group),
        status: 'approved',
        conductorAware: true,
        kind: 'generated-illustration',
        APPROVED_FOR_CATALOG: true,
        APPROVED_AS_REFERENCE: !reviewed && approval.APPROVED_AS_REFERENCE === true,
        productId: p.id,
        sourceName: p.sourceName,
        productName: p.name,
        primaryCores: p.cores,
        cores: group.profile.cores,
        section: p.crossSection,
        visualKey: group.visualKey,
        sha256: approval.sha256,
        styleVersion: style.version,
        ...(reviewed && { display: { sku: p.sku, source: decision.source, basis: decision.basis } }),
        ...(constructionKey && {
          typicalIllustration: { policy: CABLE_CATALOG_REUSE, profile: group.profile,
            ...(groupKey && { v4Key: groupKey }),
            sectionGroup: true },
        }),
        manualReview: {
          status: 'APPROVED',
          sha256: approval.sha256,
          reviewer: approval.reviewer,
          checks: approval.checks,
          ...(approval.manualGallery === true && approval.ownerVisualApproval === true && { ownerVisualApproval: true }),
          ...(approval.acceptedCatalogChecks && { acceptedCatalogChecks: approval.acceptedCatalogChecks }),
          reviewedAt: approval.reviewedAt,
        },
        referenceSha256: archived.referenceSha256,
      },
    });
  }
  return {
    status: 'PREPARED_NOT_APPLIED',
    pngSha256: approval.sha256,
    sourcePng: path.join(archived.absoluteDraftDir, 'image.png'),
    changes,
    productionManifestChanged: false,
  };
}
export async function makeCableAssignment(draftDir, products, v4Group) {
  const group = await read(path.join(draftDir, 'group.json'));
  return {
    draftDir,
    onlyUnbound: true,
    currentGroup: {
      ...group,
      ...(v4Group && { v4SourceSku: v4Group.sourceSku, v4Profile: v4Group.profile }),
      eligibleSkus: products.map(product => product.sku),
      members: products.map(product => ({
        sku: product.sku, productHash: digest(product), oldBinding: null,
      })),
    },
  };
}

export function matchesBindingSnapshot(binding, previous) {
  if (!binding?.display || previous?.display) return digest(binding ?? null) === digest(previous);
  const { display, ...original } = binding;
  return digest(original) === digest(previous);
}

export async function readBindingTransactions(draftDir, { includeCli = false } = {}) {
  const dir = path.join(draftDir, 'binding-transactions');
  const names = await fs.readdir(dir).catch(error => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  const files = names.filter(name => /^[a-f0-9-]+\.json$/u.test(name)).sort().reverse()
    .map(name => path.join(dir, name));
  files.push(path.join(draftDir, 'binding-transaction.json'));
  const records = await Promise.all(files.map(async file => ({ file, transaction: await optional(file) })));
  return records.filter(({ transaction }) => transaction && (includeCli || transaction.galleryPlacement) &&
    ['APPLIED', 'PREPARED'].includes(transaction.status) && transaction.patch?.changes.length)
    .sort((left, right) => Number(right.transaction.status === 'APPLIED') - Number(left.transaction.status === 'APPLIED'));
}

async function recoverCablePublication(root, catalogDir, bindings, registry) {
  const current = await fs.readlink(catalogDir).catch(error => {
    if (error.code === 'EINVAL') return null;
    throw error;
  });
  if (!/^\.catalog-current-releases\/release-\d+-cable-[\da-f-]+$/u.test(current ?? '')) return;
  const archives = [...Object.values(registry.byVisualKey ?? {}),
    ...Object.values(registry.alternativesBySha256 ?? {})];
  for (const entry of archives) {
    const draftDir = path.resolve(root, entry.draftDir);
    if (!draftDir.startsWith(path.join(root, 'data/cable-approved-results') + path.sep)) continue;
    const records = await readBindingTransactions(draftDir, { includeCli: true }).catch(error => {
      if (error instanceof SyntaxError) return [];
      throw error;
    });
    const pending = records.find(({transaction}) => transaction.publication?.after === current &&
      transaction.publication.mappingBefore === digest(bindings));
    if (!pending) continue;
    const before = pending.transaction.publication.before;
    if (!/^\.catalog-current-releases\/release-[\w-]+$/u.test(before))
      throw Error('Invalid previous cable publication release');
    await fs.stat(path.join(path.dirname(catalogDir), before));
    const pointer = catalogDir + '.rollback-' + randomUUID();
    await fs.symlink(before, pointer);
    try { await fs.rename(pointer, catalogDir); }
    finally { await fs.unlink(pointer).catch(error => { if (error.code !== 'ENOENT') throw error; }); }
    return true;
  }
}

/** Explicit final application. Whole binding file atomically replaced, unrelated entries preserved. */
export async function applyApprovedBindingPatches({
  root, assignments = [], catalogRevision, restore = [], rebuildRelease = true,
}) {
  const lockFile = path.join(
    root,
    'data/product-image-metadata/.pipeline.lock'
  );
  const release = await acquirePriceImportLock(path.join(root, 'data/.price-import.lock'));
  if (!release) throw Object.assign(Error('Идёт импорт, восстановление или публикация каталога.'), { code: 'CATALOG_BUSY' });
  let lock, registryLock, stage, stagedMapping;
  try {
    lock = await acquirePriceImportLock(lockFile);
    if (!lock) throw Error('Cable image publication is already running');
    const bindingFile = path.join(root, 'shared/generatedProductImages.json');
    const catalogDir = path.join(root, 'data/catalog-current');
    const registryDir = path.join(root, 'data/cable-approved-results');
    registryLock = await acquirePriceImportLock(path.join(registryDir, '.registry.lock'));
    if (!registryLock) throw Error('Cable approval registry is busy');
    let snapshot = await loadCableImageCatalog(root);
    if (await recoverCablePublication(root, catalogDir, snapshot.bindings, snapshot.registry))
      snapshot = await loadCableImageCatalog(root);
    const { products, bindings, registry, overrides, cards } = snapshot;
    if (catalogRevision && catalogRevision !== digest({ products, bindings, overrides }))
      throw Object.assign(Error('Каталог изменился. Пересчитайте охват.'), { code: 'PLACEMENT_STALE' });
    const visibleProducts = cards.flatMap(card => card.offers?.length ?
      card.offers.map(offer => ({ ...card, ...offer, image:offer.image || card.image })) : [card]);
    const next = structuredClone(bindings);
    const productsBySku = new Map(products.map(product => [product.sku, product]));
    const patches = [];
    const transactions = [];
    const changedSkus = new Set();
    for (const { draftDir, transactionId, placementHash, expectedHead } of restore) {
      const candidates = await readBindingTransactions(draftDir);
      const selected = candidates.find(({ transaction }) =>
        (!transactionId || transactionId === transaction.patch.transactionId) &&
        (!placementHash || placementHash === digest(transaction.patch.changes)) &&
        transaction.patch.changes.every(({ sku, after }) => matchesBindingSnapshot(bindings.bySku?.[sku], after)));
      if (!selected) throw Error('Нет применённой операции для восстановления или появились новые привязки.');
      const { file, transaction } = selected;
      const approval = await read(path.join(draftDir, 'approval.json'));
      if (!transaction.galleryPlacement || !['APPLIED', 'PREPARED'].includes(transaction.status) ||
          transaction.patch.pngSha256 !== approval.sha256 || !transaction.patch.changes.length)
        throw Error('Нет применённой операции для восстановления.');
      if (placementHash && placementHash !== digest(transaction.patch.changes))
        throw Error('После утверждения появились новые привязки. Отмена остановлена.');
      if (expectedHead !== undefined && expectedHead !== (registry.reviewBySha256?.[approval.sha256]?.at(-1)?.hash ?? null))
        throw Error('После утверждения появились новые решения. Отмена остановлена.');
      for (const { sku, before, after } of transaction.patch.changes) {
        if (changedSkus.has(sku) || after.sha256 !== approval.sha256 ||
            !matchesBindingSnapshot(bindings.bySku?.[sku], after))
          throw Error('Привязка изменилась после утверждения: ' + sku);
        changedSkus.add(sku);
        if (before) next.bySku[sku] = before;
        else delete next.bySku[sku];
      }
      transactions.push({ file, patch:transaction.patch, restoring:true, galleryPlacement:true });
      patches.push(transaction.patch);
    }
    const style = assignments.length ? await loadCableImageStyle(root) : null;
    for (const assignment of assignments) {
      const { draftDir, currentGroup, onlyUnbound } = assignment;
      if (onlyUnbound && currentGroup?.members.length && !currentGroup.v4SourceSku) {
        const key = cableReusableConstructionKey(currentGroup.profile);
        const planned = currentGroup.members.map(member => member.sku).sort();
        const current = snapshot.plan(key).compatibleSkus.sort();
        if (digest(planned) !== digest(current)) throw Error('Состав группы изменился. Пересчитайте охват.');
      }
      const patch = await prepareApprovedBindingPatch({
        ...assignment, root, products, visibleProducts, overrides: overrides ?? {}, bindings, style, registry,
        readProfile: snapshot.readProfile,
      });
      patches.push(patch);
      if (!patch.changes.length) continue;

      for (const { sku, after } of patch.changes) {
        if (changedSkus.has(sku)) throw Error('SKU occurs in multiple assignments: ' + sku);
        changedSkus.add(sku);
        next.bySku[sku] = after;
        if (getGeneratedProductImage(productsBySku.get(sku), next, registry, snapshot.readProfile) !== after.image)
          throw Error('Catalog image approval or construction mismatch: ' + sku);
      }
      const destination = path.join(root, 'public', patch.changes[0].after.image.slice(1));
      const buffer = await fs.readFile(patch.sourcePng);
      if (digest(buffer) !== patch.pngSha256) throw Error('Approved PNG changed before publication');
      const temp = destination + '.' + randomUUID() + '.tmp';
      await fs.writeFile(temp, buffer, { flag: 'wx' });
      try {
        await fs.link(temp, destination);
      } catch (error) {
        if (error.code !== 'EEXIST' || digest(await fs.readFile(destination)) !== patch.pngSha256)
          throw error;
      } finally {
        await fs.unlink(temp);
      }
      const transactionId = randomUUID();
      const transactionDir = path.join(draftDir, 'binding-transactions');
      await fs.mkdir(transactionDir, { recursive: true });
      patch.transactionId = transactionId;
      transactions.push({ file: path.join(transactionDir, transactionId + '.json'), patch,
        galleryPlacement:assignment.galleryPlacement === true || assignment.onlyUnbound === true });
    }
    if (!transactions.length) return patches;
    if (rebuildRelease && (await fs.lstat(catalogDir)).isSymbolicLink()) {
      stage = await fs.mkdtemp(path.join(root, 'data/.image-publication-'));
      await fs.cp(await fs.realpath(catalogDir), stage, { recursive: true, preserveTimestamps: true });
      await rebuildCatalogImagePages({
        projectRoot: root,
        productsPath: path.join(stage, 'products.json'),
        publicDir: path.join(stage, 'public'),
        policy: { manifest: next, registry, readProfile: snapshot.readProfile },
      });
      stagedMapping = bindingFile + '.staged';
      await atomic(stagedMapping, next);
      const releaseName = 'release-' + Date.now() + '-cable-' + randomUUID();
      const publication = { before: await fs.readlink(catalogDir),
        after: '.catalog-current-releases/' + releaseName, mappingBefore: digest(bindings) };
      for (const { file, patch, restoring, galleryPlacement } of transactions)
        await atomic(file, { status: restoring ? 'APPLIED' : 'PREPARED', patch, galleryPlacement, publication });
      await commitArtifactBatch([
        { stagedPath: stage, targetPath: catalogDir, atomicDirectory: true, releaseName },
        { stagedPath: stagedMapping, targetPath: bindingFile, atomicFile: true },
      ]);
    } else {
      for (const { file, patch, restoring, galleryPlacement } of transactions)
        if (!restoring) await atomic(file, { status: 'PREPARED', patch, galleryPlacement });
      await atomic(bindingFile, next);
    }
    for (const { file, patch, restoring, galleryPlacement } of transactions)
      await atomic(file, { status: restoring ? 'RESTORED' : 'APPLIED', patch, ...(galleryPlacement && { galleryPlacement }) });
    return patches;
  } finally {
    try {
      if (stage) await fs.rm(stage, { recursive: true, force: true });
      if (stagedMapping) await fs.rm(stagedMapping, { force: true });
      if (registryLock) await registryLock();
      if (lock) await lock();
    } finally {
      await release();
    }
  }
}

export function galleryPlacement(library, rows, { afterApproval = false } = {}) {
  const claimed = new Set();
  return rows.map(({ sha256, visualKey }) => {
    const item = library.files.get(sha256);
    if (!item || item.protected) throw Error('Изображение недоступно для размещения.');
    const matches = item.placement.filter(row => row.visualKey === (visualKey ?? item.visualKey));
    if (matches.length > 1) throw Error('Выберите однозначный технический профиль.');
    const scope = matches.length === 1 ? matches[0] : null;
    if (scope?.blocked && !afterApproval)
      throw Error('Действующее решение запрещает назначение этого PNG.');
    const profile = scope && item.scopes?.find(candidate => candidate.visualKey === scope.visualKey &&
      candidate.profileHash === scope.profileHash)?.profile;
    const replacedSkus = profile ? library.snapshot.plan(profile).assignedSkus.filter(sku => {
      const binding = library.bindings.bySku?.[sku];
      return binding?.kind === 'generated-illustration' && binding.sha256 !== sha256 &&
        library.snapshot.item(sku)?.generatedImage === binding.image;
    }) : [];
    const skus = [...new Set([...(scope?.skus ?? []), ...replacedSkus])].sort();
    if (skus.some(sku => claimed.has(sku)))
      throw Error('Для группы выбрано несколько PNG. Укажите один SHA.');
    skus.forEach(sku => claimed.add(sku));
    return { sha256, visualKey:visualKey ?? item.visualKey, profileHash:scope?.profileHash, skus };
  });
}

function archiveDir(library, row) {
  const item = library.files.get(row.sha256);
  const entry = item?.archived.find(entry => entry.APPROVED_FOR_CATALOG &&
    entry.visualKey === (row.visualKey ?? item.visualKey) && (!row.profileHash || entry.profileHash === row.profileHash));
  if (!entry) throw Error('Сначала утвердите PNG для каталога.');
  return path.join(library.root, entry.draftDir);
}

async function approvedAssignment(library, entry, skus) {
  const archive = path.join(library.root,'data/cable-approved-results');
  const draftDir = await fs.realpath(path.resolve(library.root,entry.draftDir));
  if (!draftDir.startsWith(archive + path.sep)) throw Error('Неверный путь архива PNG.');
  const group = await read(path.join(draftDir, 'group.json'));
  const assignment = await makeCableAssignment(draftDir,
    skus.map(sku => (library.catalog.get(sku) ?? library.snapshot.item(sku)).product),
    { sourceSku: group.members[0].sku, profile: group.profile });
  for (const member of assignment.currentGroup.members)
    member.oldBinding = library.bindings.bySku?.[member.sku] ?? null;
  return { ...assignment, onlyUnbound: false, galleryPlacement: true };
}

export async function placeGalleryImages(library, preview, { afterApproval = false } = {}) {
  // The combined request has just saved its decisions. Use its existing coverage
  // preview and verify the new approvals against the live registry below.
  const rows = galleryPlacement(library, preview.rows, { afterApproval });
  if (preview.catalogRevision !== library.catalogRevision || digest(rows) !== preview.hash)
    throw Object.assign(Error('Охват изменился. Откройте предварительный расчёт заново.'), { code: 'PLACEMENT_STALE' });
  const registry = JSON.parse(await fs.readFile(path.join(library.root,'data/cable-approved-results/registry.json'), 'utf8'));
  const assignments = await Promise.all(rows.filter(row => row.skus.length).map(async row => {
    const entry = getCableApproval(registry, row.visualKey, row.sha256);
    if (!cablePermission(registry, entry, 'assign') || entry.sha256 !== row.sha256 || entry.profileHash !== row.profileHash)
      throw Error('Утверждение PNG изменилось. Обновите галерею.');
    return approvedAssignment(library, entry, row.skus);
  }));
  return applyApprovedBindingPatches({
    root:library.root, assignments, catalogRevision:preview.catalogRevision, rebuildRelease:false,
  });
}

export async function restoreGalleryImages(library, rows) {
  return applyApprovedBindingPatches({ root:library.root, rebuildRelease:false,
    restore:rows.map(row => ({ draftDir:archiveDir(library,row),
      transactionId:row.transactionId, placementHash:row.placementHash, expectedHead:row.head })), catalogRevision:library.catalogRevision });
}
