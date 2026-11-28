import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import dotenv from 'dotenv';
import { generateCableStyleDraft, loadCableImageStyle } from './lib/cableImageStyle.js';
import { cableCorrectionConstruction } from './lib/cableCorrectionConstruction.js';
import { loadCableApprovalProfiles } from './lib/cableApprovedResults.js';
import { describeCableGenerationClaim, indexCableClaimsBySku, readCableGenerationClaims } from './lib/cableGenerationClaims.js';
import { compareCableGenerationPriority, loadApprovedStyleReferences } from './lib/cableApprovedStyleReference.js';
import { cableReusableConstructionKey, cableVisibleConstructionKey } from './lib/cableReferenceCompatibility.js';
import { buildCableTechnicalProfile } from './lib/cableTechnicalProfile.js';
import { galleryPngSha } from './lib/cableGalleryFiles.js';
import { loadCableImageCatalog } from './lib/cableSkuImageFacts.js';
import { applyApprovedBindingPatches, digest, makeCableAssignment } from './lib/cableStyleBatch.js';
import { isOpticalCable } from '../shared/productImages.js';

const projectRoot = fileURLToPath(new URL('..', import.meta.url));

const paletteFields = ['coreColors', 'outerJacket', 'coreInsulationStripe', 'coreInsulationSecondColor', 'markingColors'];

/** Refresh the existing V4 queue without submitting requests or touching paid drafts. */
export async function refreshCableQueue({ root = projectRoot, snapshot, prepare = previewCableSku, onProgress = () => {} } = {}) {
  const file = path.join(root, 'outputs/cable-generation-queue/queue.json');
  const previous = await fs.readFile(file, 'utf8');
  const queue = JSON.parse(previous);
  if (queue.version !== 'V4') throw Error('Expected the existing V4 queue');
  const backup = path.join(path.dirname(file), 'backup', 'queue-before-palette-' + randomUUID() + '.json');
  await fs.mkdir(path.dirname(backup), { recursive: true });
  await fs.writeFile(backup, previous, { flag: 'wx' });
  snapshot ??= await loadCableImageCatalog(root);
  const requestsDir = path.join(path.dirname(file), 'prepared-requests');
  await fs.mkdir(requestsDir, { recursive: true });
  const report = { backup: path.relative(root, backup), groups: queue.groups.length,
    updatedPalettes: 0, confirmed: 0, typical: 0, illustrative: 0, conflicts: [],
    prepared: 0, held: 0, paid: 0, next: null };
  const readyGroups = [];
  const updateColours = (profile, colours) => {
    const updated = { ...profile };
    for (const field of paletteFields) {
      if (colours[field] !== undefined) updated[field] = colours[field];
      else delete updated[field];
    }
    return updated;
  };
  for (const group of queue.groups) {
    const items = group.members.map(member => snapshot.item(member.sku));
    if (items.every(item => isOpticalCable(item?.product))) {
      group.status = group.preparedStatus = 'DEFERRED_OPTICAL';
      delete group.preparedRequest;
      continue;
    }
    const representative = snapshot.item(group.sourceSku);
    const problems = items.flatMap((item, index) => !item?.profile || item.issues.length
      ? [{ sku: group.members[index].sku, reasons: item?.issues ?? ['SKU отсутствует в каталоге'] }] : []);
    const valid = items.filter(item => item?.profile && !item.issues.length);
    const confirmed = valid.filter(item => ['explicit-sku', 'confirmed-construction']
      .includes(item.source.colorSources?.insulation?.basis));
    const distinct = values => new Set(values.map(value => JSON.stringify(value))).size;
    if (distinct(confirmed.map(item => cableReusableConstructionKey({ ...group.profile, coreColors: item.profile.coreColors }))) > 1)
      problems.push({ field: 'coreColors', reason: 'Подтверждённые цвета SKU внутри группы различаются', skus: confirmed.map(item => item.product.sku) });
    for (const field of ['outerJacket', 'coreInsulationStripe', 'coreInsulationSecondColor', 'markingColors']) {
      const known = valid.filter(item => item.known?.[field] !== undefined);
      if (distinct(known.map(item => cableReusableConstructionKey({ ...group.profile, [field]: item.known[field] }))) > 1)
        problems.push({ field, reason: 'Подтверждённые цвета SKU внутри группы различаются', skus: known.map(item => item.product.sku) });
    }
    for (const item of valid) {
      const member = group.members.find(member => member.sku === item.product.sku);
      if (item.profile.conductorMaterial !== member.technicalProfile.conductorMaterial)
        problems.push({ sku: item.product.sku, field: 'conductorMaterial', reason: 'Материал каталога отличается от сохранённого профиля' });
    }
    const choice = confirmed[0] ?? representative;
    if (choice?.profile) {
      const colours = Object.fromEntries(paletteFields.map(field => [field, choice.profile[field]]));
      // A documented colour wins over a convention. Unknown colours are not a
      // separate construction and must not fragment an existing group.
      for (const field of paletteFields.filter(field => field !== 'coreColors')) {
        const known = valid.find(item => item.known?.[field] !== undefined);
        if (known) colours[field] = known.known[field];
      }
      const before = JSON.stringify(paletteFields.map(field => group.profile[field]));
      group.profile = updateColours(group.profile, colours);
      if (before !== JSON.stringify(paletteFields.map(field => group.profile[field]))) report.updatedPalettes++;
      group.colorSources = choice.source.colorSources;
      const category = confirmed.length === valid.length && valid.length ? 'confirmed'
        : valid.some(item => item.source.colorSources?.insulation?.basis === 'illustrative') ? 'illustrative' : 'typical';
      report[category]++;
      for (const [index, member] of group.members.entries()) {
        const item = items[index];
        if (!item?.profile || item.issues.length) continue;
        member.technicalProfile = updateColours(member.technicalProfile, problems.length ? item.profile : colours);
        member.colorSources = item.source.colorSources && { ...item.source.colorSources,
          insulation: { ...item.source.colorSources.insulation, value: member.technicalProfile.coreColors } };
        for (const field of paletteFields) {
          if (item.known?.[field] !== undefined) member.known[field] = item.known[field];
          else delete member.known[field];
        }
      }
      try { group.visible = buildCableTechnicalProfile(group.profile); }
      catch (error) { problems.push({ reason: error.message }); }
    }
    group.paletteReview = problems;
    if (problems.length) report.conflicts.push({ group: group.number, problems });
    const draftDirs = [
      path.join(root, 'outputs/cable-generation-queue/v4-first-10', 'group-' + String(group.number).padStart(4, '0')),
      path.join(root, 'outputs/cable-generation-queue/v4-drafts', String(group.number)),
    ];
    const paid = [];
    for (const directory of [...new Set([...draftDirs, ...(group.sourceGroupNumbers ?? []).flatMap(number => [
      path.join(root, 'outputs/cable-generation-queue/v4-first-10', 'group-' + String(number).padStart(4, '0')),
      path.join(root, 'outputs/cable-generation-queue/v4-drafts', String(number)),
    ])])]) {
      const request = await fs.readFile(path.join(directory, 'request.json'), 'utf8').then(JSON.parse)
        .catch(error => { if (error.code === 'ENOENT') return null; throw error; });
      if (!request || request.status === 'PREPARED_NOT_SENT') continue;
      const review = await fs.readFile(path.join(directory, 'review.json'), 'utf8').then(JSON.parse)
        .catch(error => { if (error.code === 'ENOENT') return null; throw error; });
      paid.push({ directory: path.relative(root, directory), status: review?.status ?? 'REQUEST_OUTCOME_UNKNOWN' });
    }
    if (paid.length) {
      report.paid++;
      group.status = paid.some(item => item.status === 'REQUEST_OUTCOME_UNKNOWN') ? 'REQUEST_OUTCOME_UNKNOWN' : 'NEEDS_REVIEW';
      group.paidAttempts = paid;
      delete group.preparedRequest;
      delete group.preparedStatus;
      continue;
    }
    if (group.approvedPng) continue;
    const prepared = problems.length ? { status: 'NEEDS_REVIEW', reasons: problems }
      : await prepare({ root, sku: group.sourceSku, snapshot, queueGroup: group, includePlan: false });
    const destination = path.join(requestsDir, 'group-' + String(group.number).padStart(4, '0') + '.json');
    await fs.writeFile(destination, JSON.stringify(prepared, null, 2) + '\n');
    group.preparedRequest = path.relative(root, destination);
    group.preparedStatus = prepared.status;
    if (prepared.status === 'READY_GENERATE') {
      report.prepared++;
      readyGroups.push({ number: group.number, count: group.members.length, references: prepared.request?.referenceInputs });
    } else report.held++;
    onProgress({ group: group.number, prepared: report.prepared, held: report.held });
  }
  queue.generationOrder = readyGroups.sort((a, b) =>
    compareCableGenerationPriority(a, b) || a.number - b.number).map(group => group.number);
  report.next = queue.generationOrder[0] ?? null;
  queue.next = report.next;
  queue.summary.palette = { updatedPalettes: report.updatedPalettes, confirmed: report.confirmed,
    typical: report.typical, illustrative: report.illustrative, conflicts: report.conflicts.length,
    prepared: report.prepared, held: report.held, paid: report.paid };
  // The change count describes this refresh, not a persistent identity.
  delete queue.summary.palette.updatedPalettes;
  if (await fs.readFile(file, 'utf8') !== previous) throw Error('V4 queue changed during refresh; backup retained');
  const temporary = file + '.' + randomUUID() + '.tmp';
  await fs.writeFile(temporary, JSON.stringify(queue, null, 2) + '\n', { flag: 'wx' });
  await fs.rename(temporary, file);
  return report;
}

/** Reorganize the existing queue by catalogue appearance while retaining paid history. */
export async function regroupCableQueue({ root = projectRoot } = {}) {
  const directory = path.join(root, 'outputs/cable-generation-queue');
  const queueFile = path.join(directory, 'queue.json');
  const referenceFile = path.join(root, 'data/cable-approved-results/group-references.json');
  const previous = await fs.readFile(queueFile, 'utf8');
  const queue = JSON.parse(previous);
  const previousReferences = await fs.readFile(referenceFile, 'utf8');
  const references = JSON.parse(previousReferences);
  const snapshot = await loadCableImageCatalog(root);
  const groups = new Map();
  const oldIds = new Map();
  let nextNumber = Math.max(...queue.groups.map(group => group.number));
  const usedNumbers = new Set();
  for (const group of queue.groups) {
    const numbers = [...new Set([group.number, ...(group.sourceGroupNumbers ?? [])])];
    const paid = [];
    for (const number of numbers) {
      for (const dir of [path.join(directory, 'v4-drafts', String(number)),
        path.join(directory, 'v4-first-10', 'group-' + String(number).padStart(4, '0'))]) {
        const request = await fs.readFile(path.join(dir, 'request.json'), 'utf8').then(JSON.parse)
          .catch(error => { if (error.code === 'ENOENT') return null; throw error; });
        if (!request || request.status === 'PREPARED_NOT_SENT') continue;
        const review = await fs.readFile(path.join(dir, 'review.json'), 'utf8').then(JSON.parse)
          .catch(error => { if (error.code === 'ENOENT') return null; throw error; });
        paid.push({ number, directory: path.relative(root, dir),
          status: review?.status ?? 'REQUEST_OUTCOME_UNKNOWN', sha256: review?.validation?.sha256 });
      }
    }
    for (const member of group.members) {
      const current = snapshot.item(member.sku);
      const profile = current?.profile ?? member.technicalProfile ?? group.profile;
      const key = isOpticalCable(current?.product) ? 'deferred-optical:' + group.number
        : cableReusableConstructionKey(profile) ?? 'unresolved:' + group.number;
      const id = createHash('sha256').update(key).digest('hex');
      for (const oldProfile of [group.profile, member.technicalProfile, current?.profile].filter(Boolean)) {
        const oldKey = cableReusableConstructionKey(oldProfile, { historical: true });
        if (oldKey) {
          const oldId = createHash('sha256').update(oldKey).digest('hex');
          if (!oldIds.has(oldId)) oldIds.set(oldId, new Set());
          oldIds.get(oldId).add(id);
        }
      }
      if (!groups.has(key)) {
        const number = usedNumbers.has(group.number) ? ++nextNumber : group.number;
        usedNumbers.add(number);
        groups.set(key, { number, sourceSku: member.sku, profile, visualKey: current?.visualKey ?? group.visualKey,
          illustrationKey: key, sourceGroupNumbers: [], members: [], paidAttempts: [],
          approvedResults: [], standardVersion: group.standardVersion });
      }
      const target = groups.get(key);
      target.sourceGroupNumbers.push(member.originalGroupNumber ?? group.number);
      if (!target.members.some(row => row.sku === member.sku)) target.members.push({ ...member,
        originalGroupNumber: member.originalGroupNumber ?? group.number,
        technicalProfile: profile, ...(current && { known: current.known, colorSources: current.source?.colorSources }) });
      target.approvedResults.push(...(group.approvedResults ?? []), ...(group.approvedPng ? [group.approvedPng] : []));
      target.paidAttempts.push(...paid.filter(attempt =>
        attempt.number === group.number || attempt.number === (member.originalGroupNumber ?? group.number)));
    }
  }
  for (const product of snapshot.products) {
    const profile = snapshot.item(product.sku)?.profile;
    if (!profile) continue;
    const oldKey = cableReusableConstructionKey(profile, { historical: true });
    const key = cableReusableConstructionKey(profile);
    if (!oldKey || !key) continue;
    const oldId = createHash('sha256').update(oldKey).digest('hex');
    if (!references.groups[oldId]) continue;
    if (!oldIds.has(oldId)) oldIds.set(oldId, new Set());
    oldIds.get(oldId).add(createHash('sha256').update(key).digest('hex'));
  }
  const migrated = {};
  const conflicts = [];
  for (const [id, assignment] of Object.entries(references.groups)) {
    const destinations = oldIds.get(id) ?? new Set([id]);
    for (const destination of destinations) {
      const existing = migrated[destination];
      if (!existing) { migrated[destination] = assignment; continue; }
      const alternatives = [...(existing.conflicts ?? [existing]), ...(assignment.conflicts ?? [assignment])];
      const unique = [...new Map(alternatives.map(value => [JSON.stringify([value.primary, value.geometry]), value])).values()];
      if (unique.length > 1) {
        migrated[destination] = { primary: '', geometry: '', conflicts: unique };
        if (!conflicts.includes(destination)) conflicts.push(destination);
      }
    }
  }
  const previousSkus = [...new Set(queue.groups.flatMap(group => group.members.map(member => member.sku)))].sort();
  const nextGroups = [...groups.values()];
  for (const group of nextGroups) {
    group.sourceGroupNumbers = [...new Set(group.sourceGroupNumbers)].sort((a, b) => a - b);
    group.paidAttempts = [...new Map(group.paidAttempts.map(attempt => [attempt.directory, attempt])).values()];
    group.approvedResults = [...new Map(group.approvedResults.map(result => [result.sha256, result])).values()];
    const members = group.members.map(member => snapshot.item(member.sku));
    group.coveredSku = members.filter(item => item?.generatedImage || item?.hasPhoto).length;
    group.remainingSku = members.filter(item => item?.disposition === 'free').length;
    group.status = members.every(item => isOpticalCable(item?.product)) ? 'DEFERRED_OPTICAL'
      : group.paidAttempts.some(attempt => attempt.status === 'REQUEST_OUTCOME_UNKNOWN')
      ? 'REQUEST_OUTCOME_UNKNOWN' : group.paidAttempts.length ? 'NEEDS_REVIEW'
      : group.remainingSku ? 'PLANNED' : 'COVERED';
    group.colorSources = members.find(item => item?.product.sku === group.sourceSku)?.source?.colorSources;
  }
  const nextSkus = [...new Set(nextGroups.flatMap(group => group.members.map(member => member.sku)))].sort();
  if (JSON.stringify(previousSkus) !== JSON.stringify(nextSkus)) throw Error('Queue SKU preservation failed');
  nextGroups.sort((a, b) => Number(a.status === 'DEFERRED_OPTICAL') - Number(b.status === 'DEFERRED_OPTICAL') ||
    b.members.length - a.members.length || a.number - b.number);
  const backup = path.join(directory, 'backup', 'before-regroup-' + randomUUID());
  await fs.mkdir(backup, { recursive: true });
  await fs.writeFile(path.join(backup, 'queue.json'), previous);
  await fs.writeFile(path.join(backup, 'group-references.json'), previousReferences);
  const initialGroups = queue.summary.grouping?.initialGroups ?? queue.summary.grouping?.before ?? queue.groups.length;
  const report = { before: queue.groups.length, after: nextGroups.length, initialGroups, sku: nextSkus.length,
    groupsSaved: initialGroups - nextGroups.length, conflicts, backup: path.relative(root, backup),
    paidResults: new Set(nextGroups.flatMap(group => group.paidAttempts.map(attempt => attempt.directory))).size };
  const next = { ...queue, groupingVersion: 'catalog-illustration-1', groups: nextGroups,
    summary: { ...queue.summary, groups: nextGroups.length, sku: nextSkus.length, grouping: report,
      newPng: nextGroups.filter(group => group.status === 'PLANNED').length,
      singletonV4: nextGroups.filter(group => group.members.length === 1).length,
      pngSaved: report.paidResults,
    },
    generationOrder: nextGroups.filter(group => group.status === 'PLANNED').map(group => group.number),
    next: nextGroups.find(group => group.status === 'PLANNED')?.number ?? null };
  const nextReferences = { ...references, groups: migrated,
    legacyGroups: { ...references.legacyGroups, ...references.groups } };
  if (await fs.readFile(queueFile, 'utf8') !== previous || await fs.readFile(referenceFile, 'utf8') !== previousReferences)
    throw Error('Queue or reference assignments changed during regrouping');
  for (const [file, value] of [[referenceFile, nextReferences], [queueFile, next]]) {
    const temporary = file + '.' + randomUUID() + '.tmp';
    await fs.writeFile(temporary, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
    await fs.rename(temporary, file);
  }
  return report;
}

const previewResources = new WeakMap();
const claimsBySnapshot = new WeakMap();
const publicPngHashes = new WeakMap();

function queueStatus(result) {
  switch (result.status) {
    case 'EXISTING_STANDARD_APPROVED': return 'PROTECTED';
    case 'PREPARED_NOT_SENT': return 'READY_GENERATE';
    case 'APPROVED_DRAFT_NOT_PUBLISHED':
    case 'MULTIPLE_APPROVED_IMAGES': return 'READY_REUSE';
    case 'HISTORICAL_PROFILE_REVIEW_REQUIRED':
      return !result.originalStatus || (result.originalStatus === 'PENDING_REVIEW' && !result.reason)
        ? 'NEEDS_REVIEW' : 'PAID_ATTEMPT_PENDING';
    case 'REQUEST_OUTCOME_UNKNOWN':
    case 'FAILED': return 'PAID_ATTEMPT_PENDING';
    default: return result.recoveryCopies ? 'PAID_ATTEMPT_PENDING' : 'NEEDS_REVIEW';
  }
}

function sharedPairCount(snapshot, item, queueGroup) {
  const profile = queueGroup?.profile ?? item.profile;
  if (profile?.pairedGroupSize !== 2 || profile.cores % 2 !== 0) return 0;
  const skus = queueGroup?.members.map(member => member.sku) ??
    snapshot.plan(item.constructionKey).groupSkus;
  return skus.length && skus.every(sku => {
    const member = snapshot.item(sku)?.profile;
    return member?.pairedGroupSize === 2 && member.cores === profile.cores;
  }) ? profile.cores / 2 : 0;
}

export async function previewCableSku({ root, sku, snapshot, resources, queueGroup, includePlan = true }) {
  const item = snapshot.item(sku);
  const summary = { sku, name: item?.product.name, family: item?.product.markFamily,
    visualKey: item?.visualKey, constructionKey: item?.placementKey };
  const unavailable = (status, reasons) => ({
    ...summary, status, reasons, reason: reasons.join(' | '),
  });
  if (!item) return unavailable('NEEDS_TECHNICAL_DATA', ['SKU отсутствует или неоднозначен']);
  if (isOpticalCable(item.product))
    return { ...unavailable('DEFERRED_OPTICAL', ['Оптоволокно отложено для отдельной работы']), constructionKey: null };
  if (item.disposition === 'hidden')
    return unavailable('NEEDS_TECHNICAL_DATA', ['Уточните причину исключения SKU из видимой выдачи']);
  if (item.disposition === 'protected')
    return unavailable('PROTECTED', ['У SKU есть действующее изображение или защищённое назначение']);
  if (item.generatedImage) {
    if (!publicPngHashes.has(snapshot)) publicPngHashes.set(snapshot, resources?.fileCache ?? new Map());
    const sha = await galleryPngSha(root, 'public' + item.generatedImage, publicPngHashes.get(snapshot)).catch(() => null);
    return sha === snapshot.bindings.bySku[sku].sha256
      ? unavailable('PROTECTED', ['У SKU есть действующий PNG с подтверждённым SHA-256'])
      : unavailable('NEEDS_REVIEW', ['Сверьте исходный PNG. Опубликованный файл отсутствует или его SHA-256 не совпадает']);
  }
  if (item.disposition === 'assigned')
    return unavailable('NEEDS_REVIEW', ['Сверьте запись назначения и её допуск к показу']);
  if (!claimsBySnapshot.has(snapshot)) {
    const claims = Promise.resolve(resources?.claims ?? readCableGenerationClaims(root));
    claimsBySnapshot.set(snapshot, { claims, bySku: claims.then(indexCableClaimsBySku),
      details: new Map() });
  }
  const history = claimsBySnapshot.get(snapshot);
  const technicalHold = async reasons => {
    const attempts = (await history.bySku).get(sku) ?? [];
    const previous = attempts.find(row => row.status === 'REQUEST_OUTCOME_UNKNOWN') ??
      attempts.find(row => ['PENDING_REVIEW', 'HELD_DEFECT', 'FAILED'].includes(row.status));
    if (!previous) return unavailable('NEEDS_TECHNICAL_DATA', reasons);
    if (!history.details.has(previous.key))
      history.details.set(previous.key, describeCableGenerationClaim(root, previous));
    const details = await history.details.get(previous.key);
    const messages = [details.reason ?? 'Сверьте прежний PNG с текущей конструкцией', ...reasons];
    return { ...unavailable(queueStatus({ ...previous, ...details }), messages),
      engineStatus: previous.status, key: previous.key, recoveryCopies: details.recoveryCopies };
  };
  const reasons = item.issues;
  if (reasons.length) return technicalHold([...new Set(reasons)]);
  if (!summary.constructionKey) {
    try {
      buildCableTechnicalProfile(item.profile);
    } catch (error) {
      return technicalHold([error.message]);
    }
    return technicalHold(['Для подтверждённой конструкции отсутствует совместимый визуальный ключ']);
  }
  if (!previewResources.has(snapshot)) {
    previewResources.set(snapshot, Promise.all([
      resources?.style ?? loadCableImageStyle(root),
      loadCableApprovalProfiles(root, snapshot.registry),
      history.claims,
      resources?.references ?? loadApprovedStyleReferences(root, { registry: snapshot.registry }),
    ]).then(([style, approvals, claims, references]) => ({
      style, approvals, claims, references, bindings: snapshot.bindings, claimDetails: history.details, profiles: new Map(),
    })));
  }
  const previewSnapshot = await previewResources.get(snapshot);
  try {
    const result = await generateCableStyleDraft({
      root, sku, catalog: item, queueGroup, dryRun: true, previewSnapshot,
      visibleTwistedPairs: sharedPairCount(snapshot, item, queueGroup),
    });
    return { ...summary, ...(includePlan && snapshot.plan(summary.constructionKey)), ...result,
      status: queueStatus(result), engineStatus: result.status };
  } catch (error) {
    return unavailable(error.queueStatus ?? 'NEEDS_TECHNICAL_DATA', [error.message]);
  }
}

async function resolveQueueGroup(root, snapshot, number) {
  const read = file => fs.readFile(path.join(root, file), 'utf8').then(JSON.parse);
  const queue = await read('outputs/cable-generation-queue/queue.json');
  const group = queue.version === 'V4' && (queue.groups.find(entry => entry.number === number) ??
    queue.groups.find(entry => entry.sourceGroupNumbers?.includes(number)));
  if (!group) throw Error('Unknown V4 group: ' + number);
  if (group.paletteReview?.length) throw Error('NEEDS_REVIEW: V4 group has conflicting catalogue facts: ' + number);
  const key = item => cableVisibleConstructionKey({ ...item.profile,
    ...Object.fromEntries(paletteFields.filter(field => item.known?.[field] === undefined)
      .map(field => [field, group.profile[field]])),
  }, {
    planning: true, groupMember: true, product: item.product, known: item.known,
  });
  const items = group.members.map(member => snapshot.item(member.sku));
  const representative = snapshot.item(group.sourceSku);
  const commonKey = representative && key({ ...representative, profile: group.profile });
  if (!commonKey || !items.length || items.some(item => !item || item.issues.length || key(item) !== commonKey))
    throw Error('NEEDS_TECHNICAL_REVIEW: V4 profile differs from current group facts: ' + number);
  return { group, compatibleSkus: items.filter(item => item.placementKey).map(item => item.product.sku) };
}

export async function runCableSkuImage({
  root = projectRoot,
  sku,
  groupNumber,
  generate = false,
  bind,
  apply = false,
  correctionSourceSha,
  retryUnknownClaim,
  env,
  providerFactory,
  snapshot,
}) {
  if (
    Boolean(sku) === Boolean(groupNumber) ||
    (groupNumber && correctionSourceSha) ||
    (retryUnknownClaim !== undefined &&
      (!sku || !generate || !/^[a-f0-9]{64}$/u.test(retryUnknownClaim))) ||
    (generate && (bind || apply)) ||
    (bind !== undefined && !/^[a-f0-9]{64}$/u.test(bind)) ||
    (correctionSourceSha !== undefined && (bind || apply || !/^[a-f0-9]{64}$/u.test(correctionSourceSha)))
  )
    throw Error('Use --sku SKU or --group NUMBER with optional --generate, --apply or --bind SHA256');

  root = await fs.realpath(root);
  snapshot ??= await loadCableImageCatalog(root);
  const selection = groupNumber ? await resolveQueueGroup(root, snapshot, groupNumber) : null;
  if (selection) {
    sku = selection.group.sourceSku;
    if (generate) {
      for (const previous of [
        path.join(root, 'outputs/cable-generation-queue/v4-first-10', 'group-' + String(groupNumber).padStart(4, '0'), 'request.json'),
        path.join(root, 'outputs/cable-generation-queue/v4-drafts', String(groupNumber), 'request.json'),
      ]) {
        const exists = await fs.stat(previous).then(() => true, error => {
          if (error.code === 'ENOENT') return false;
          throw error;
        });
        if (exists) throw Error('V4 group already has a saved request: ' + groupNumber);
      }
    }
    if (selection.group.approvedPng)
      return { status: 'APPROVED_DRAFT_NOT_PUBLISHED', ...selection.group.approvedPng };
  }
  const { products, bindings, overrides } = snapshot;
  const item = snapshot.item(sku);
  if (!item)
    throw Error('NEEDS_TECHNICAL_REVIEW: catalog SKU missing or ambiguous: ' + sku);
  if (isOpticalCable(item.product) &&
      !(correctionSourceSha && cableCorrectionConstruction(item.profile, sku)?.optical))
    return { status: 'DEFERRED_OPTICAL', reason: 'Оптоволокно отложено для отдельной работы' };
  if (item.disposition === 'hidden') throw Error('NEEDS_REVIEW: SKU is outside the visible catalog: ' + sku);
  if (item.disposition === 'protected')
    throw Error('NEEDS_REVIEW: manual/photo image is protected: ' + sku);
  const outputDir = generate
    ? selection ? path.join(root, 'outputs/cable-generation-queue/v4-drafts', String(groupNumber))
      : path.join(root, 'outputs/cable-sku-drafts', randomUUID())
    : undefined;
  const result = await generateCableStyleDraft({
    root,
    sku,
    catalog: item,
    queueGroup: selection?.group,
    visibleTwistedPairs: sharedPairCount(snapshot, item, selection?.group),
    ...(generate ? {} : { previewSnapshot: { bindings, registry: snapshot.registry } }),
    outputDir,
    dryRun: !generate,
    approvedSha: bind,
    requestOptions: correctionSourceSha ? { correctionSourceSha } : undefined,
    retryUnknownClaim,
    env,
    providerFactory,
  });
  if (result.status === 'EXISTING_STANDARD_APPROVED') return result;
  const plan = { ...result, ...snapshot.plan(item.constructionKey),
    ...(selection && { group: groupNumber, compatibleSkus: selection.compatibleSkus }) };
  if (!bind && !apply)
    return result.status === 'NEEDS_REVIEW' && outputDir
      ? { ...plan, sku, draftDir: path.relative(root, outputDir) }
      : plan;
  if (apply && result.status !== 'APPROVED_DRAFT_NOT_PUBLISHED') return plan;
  if (!result.catalogAllowed || (bind && result.sha256 !== bind))
    throw Error(
      'NEEDS_REVIEW: approve this exact PNG for the SKU in the gallery first: ' +
        sku
    );

  const members = plan.compatibleSkus.map(sku => snapshot.item(sku).product);
  if (!members.includes(item.product))
    throw Error('NEEDS_REVIEW: SKU is no longer eligible for this PNG: ' + sku);
  const assignment = await makeCableAssignment(result.approvedDraftDir, members, selection?.group);
  const [patch] = await applyApprovedBindingPatches({
    root, assignments: [assignment], catalogRevision: digest({ products, bindings, overrides }),
  });
  return {
    status: 'APPLIED',
    sku,
    skus: patch.changes.map(change => change.sku),
    sha256: patch.pngSha256,
    image: patch.changes.find(change => change.sku === sku).after.image,
  };
}

export async function runCableSkuBatch({ root = projectRoot, skus, generate, apply, env, providerFactory }) {
  root = await fs.realpath(root);
  if (!generate && !apply) return previewCableSkuBatch({ root, skus });
  const snapshot = await loadCableImageCatalog(root);
  const results = [];
  const groups = [...Map.groupBy(new Set(skus), sku => snapshot.item(sku)?.placementKey ?? sku).values()];
  const concurrency = generate && !apply ? 5 : 1;
  const runGroup = async skus => {
    const [sku] = skus;
    const options = { root, sku, generate, apply, env, providerFactory,
      ...(generate && !apply && { snapshot }) };
    for (let attempt = 0; ; attempt++) {
      try {
        return { ...await runCableSkuImage(options), sku, skus };
      } catch (error) {
        // Reservation lock contention occurs before calling the provider.
        if (!generate || error.message !== 'Cable approval registry is busy' || attempt === 39)
          return { error: error.message, sku, skus };
        await delay(1200 + Math.random() * 2400);
      }
    }
  };
  for (let start = 0; start < groups.length; start += concurrency)
    results.push(...await Promise.all(groups.slice(start, start + concurrency).map(runGroup)));
  return results;
}

export async function previewCableSkuBatch({ root = projectRoot, skus, snapshot, resources }) {
  snapshot ??= await loadCableImageCatalog(root);
  const order = new Map([...new Set(skus)].map((sku, index) => [sku, index]));
  const constructions = Map.groupBy(order.keys(), sku => snapshot.item(sku)?.placementKey ?? sku);
  const results = [];
  const evidenceScore = sku => {
    const { known, source, profile } = snapshot.item(sku);
    const knownFields = Object.values(known ?? {}).filter(value =>
      value != null && value !== '' && (!Array.isArray(value) || value.length)).length;
    const documentedPalette = ['explicit-sku', 'confirmed-construction']
      .includes(source.colorSources?.insulation?.basis);
    const assumptions = Object.keys(profile.schematicAssumptions ?? {}).length;
    const documentedFields = Object.values(source.provenance ?? {}).filter(entries => entries?.length).length;
    return knownFields + documentedFields + Number(documentedPalette) - assumptions;
  };
  for (const members of constructions.values()) {
    const groups = new Map();
    const ready = [];
    for (const sku of members) {
      const result = await previewCableSku({ root, sku, snapshot, resources, includePlan: false });
      const key = JSON.stringify([result.status, result.engineStatus, result.reason, result.key,
        result.sha256, result.alternatives]);
      if (result.status === 'READY_GENERATE') ready.push({ key, result, score: evidenceScore(sku) });
      if (groups.has(key)) groups.get(key).skus.push(sku);
      else groups.set(key, { ...result, skus: [sku] });
    }
    if (ready.length === members.length && ready.length > 1) {
      for (const { key, result, score } of ready) {
        const group = groups.get(key);
        if (score > evidenceScore(group.sku)) groups.set(key, { ...result, skus: group.skus });
      }
    }
    for (const group of groups.values())
      results.push(group.constructionKey && group.engineStatus && !group.reasons
        ? { ...group, ...snapshot.plan(group.constructionKey) } : group);
  }
  return results.sort((a, b) => order.get(a.sku) - order.get(b.sku));
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    const { values } = parseArgs({
      options: {
        sku: { type: 'string', multiple: true },
        group: { type: 'string' },
        generate: { type: 'boolean' },
        bind: { type: 'string' },
        apply: { type: 'boolean' },
        'retry-from': { type: 'string' },
        'retry-unknown-claim': { type: 'string' },
        'refresh-queue': { type: 'boolean' },
        regroup: { type: 'boolean' },
      },
    });
    if (values.regroup) {
      console.log(JSON.stringify(await regroupCableQueue(), null, 2));
      process.exit(0);
    }
    if (values['refresh-queue']) {
      if (Object.entries(values).some(([key, value]) => key !== 'refresh-queue' && value))
        throw Error('--refresh-queue cannot generate or bind images');
      const report = await refreshCableQueue({ onProgress: ({ group, prepared, held }) => {
        if (group % 100 === 0) console.error('V4 ' + group + ': prepared ' + prepared + ', held ' + held);
      } });
      console.log(JSON.stringify(report, null, 2));
      process.exit(0);
    }
    if ((values.sku || values.group) && values.generate && values.bind === undefined)
      dotenv.config({ path: path.join(projectRoot, '.env'), quiet: true });
    const skus = values.sku ?? [];
    if (values['retry-unknown-claim'] !== undefined &&
        (skus.length !== 1 || !values.generate || values.bind || values.apply))
      throw Error('--retry-unknown-claim requires --sku SKU --generate');
    if (skus.length > 1 && (values.bind !== undefined || values['retry-from'] !== undefined))
      throw Error('--bind and --retry-from require one SKU');
    const groupNumber = values.group && Number(values.group);
    if (values.group && (!Number.isSafeInteger(groupNumber) || groupNumber < 1 || skus.length))
      throw Error('Use --group NUMBER without --sku');
    const preview = skus.length && !values.generate && !values.apply && !values.bind && !values['retry-from'];
    const result = preview
      ? await previewCableSkuBatch({ skus }).then(rows => skus.length === 1 ? rows[0] : rows)
      : skus.length > 1
      ? await runCableSkuBatch({ skus, generate: values.generate, apply: values.apply })
      : await runCableSkuImage({ ...values, sku: skus[0], groupNumber, correctionSourceSha: values['retry-from'],
        retryUnknownClaim: values['retry-unknown-claim'] });
    console.log(JSON.stringify(result, null, 2));
    if (Array.isArray(result) && result.some(row => row.error)) process.exitCode = 1;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
