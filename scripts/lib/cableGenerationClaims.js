import { cableSectionVariantKey, readHistoricalCableConductorProfile } from './cableCatalogProfile.js';
import { cableExecutionFamilyName, cableFamilyScope } from './cableVisualClassification.js';
import { cableReusableConstructionKey, cableSharedVisualKey, cableVisibleConstructionKey } from './cableReferenceCompatibility.js';
import { loadCableReviewDecisions } from './cableReviewPolicy.js';
import { cableIllustrationHold } from './cableIllustrationDefects.js';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { validateCableImagePng } from './cableImagePng.js';
import { galleryPngLocations, galleryPngSha } from './cableGalleryFiles.js';
import { getVvgIllustrationSignature } from './cableVvgIllustration.js';

function paymentReviewError(message) {
  return Object.assign(new Error(message), { queueStatus: 'PAID_ATTEMPT_PENDING' });
}

const claimsDirectory = root => path.join(root, 'data/product-image-metadata/generation-claims');
const historyFile = root => path.join(root, 'data/product-image-metadata/historical-generation-claims.json');
const indexedDrafts = new WeakMap();
const paidAliases = new WeakMap();
const claimProfiles = new WeakMap();
const profileFingerprint = profile => createHash('sha256').update(JSON.stringify(profile)).digest('hex');
const read = async file => JSON.parse(await fs.readFile(file, 'utf8'));
const optional = async file => read(file).catch(error => {
  if (error.code === 'ENOENT') return null;
  throw error;
});
const canonical = value => {
  if (Array.isArray(value)) return value.map(canonical);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
};

export function cableGenerationClaimKey(profile, revision = null) {
  const equivalent = getVvgIllustrationSignature(profile);
  return createHash('sha256').update(JSON.stringify(revision ? [equivalent ?? canonical(profile), revision] : equivalent ?? canonical(profile))).digest('hex');
}

function previousReservationKey(profile) {
  const shared = cableSharedVisualKey(profile);
  return shared && createHash('sha256').update(JSON.stringify(['shared', shared])).digest('hex');
}

export function cableGenerationReservationKey(profile, revision, options) {
  const key = cableReusableConstructionKey(profile, options);
  if (!key) return cableGenerationClaimKey(profile, revision);
  return createHash('sha256').update(JSON.stringify(revision
    ? ['construction', key, revision] : ['construction', key])).digest('hex');
}

function authorizedRetryKey(reservationKey, previousKey) {
  return createHash('sha256').update(JSON.stringify([reservationKey, previousKey, 'owner-authorized-retry'])).digest('hex');
}

export function findCableGenerationClaim(claims, profile, revision, sku) {
  const variants = [{}, { historicalMarkingColors: true },
    { historicalDiameterBuckets: true, historicalMarkingColors: true }];
  const reservationFor = (revision, matches = Boolean) => {
    for (const options of variants) {
      const claim = claims.get(cableGenerationReservationKey(profile, revision, options));
      if (matches(claim)) return claim;
    }
  };
  const latestAttempt = (claim, cutRevision) => {
    const key = cableGenerationReservationKey(profile, cutRevision);
    while (claim && claims.has(authorizedRetryKey(key, claim.key)))
      claim = claims.get(authorizedRetryKey(key, claim.key));
    return claim;
  };
  const reservation = latestAttempt(reservationFor(revision), revision);
  // An owner-authorized replacement batch has its own reservation. Keep the original claim intact.
  if (reservation || revision?.version === 'missing-image-replacement-1') return reservation;
  const index = paidAliases.get(claims);
  const unresolved = claim => claim?.status === 'REQUEST_OUTCOME_UNKNOWN' && !claim.confirmedResponse;
  const base = revision && latestAttempt(reservationFor(null), null);
  if (index === undefined)
    return unresolved(base) ? { ...base, historical: true } : undefined;
  const aliases = aliasesFor(index, sku, profile);
  const direct = keys => keys.map(key => claims.get(key)).filter(Boolean);
  if (!revision) {
    const previous = direct(aliases.direct)[0];
    if (previous) return previous;
  } else {
    if (revision.version !== 'gallery-correction-1' ||
        (!index.revisionSources.includes(revision.sourceSha256) &&
          !aliases.checkedCorrectionSources?.includes(revision.sourceSha256)))
      throw paymentReviewError('NEEDS_TECHNICAL_REVIEW: reconcile the paid attempts for this correction');
    const previous = claims.get(aliases.corrections?.[revision.sourceSha256]);
    if (previous) return previous;
    const unknown = [base, ...direct(aliases.direct).map(claim => latestAttempt(claim, null))]
      .find(unresolved);
    if (unknown) return { ...unknown, historical: true };
  }
  const overlap = direct(aliases.overlaps).map(claim => latestAttempt(claim, null))
    .find(claim => !revision || unresolved(claim));
  return overlap ? { ...overlap, historical: true } : undefined;
}

export function findHistoricalCableConductorClaim(claims, catalog) {
  if (!catalog.source.sectionVariantEvidence &&
      !(catalog.source.conductorExecution === 'conditional' && cableSectionVariantKey(catalog.product))) return;
  const old = readHistoricalCableConductorProfile(catalog.product).profile;
  const claim = old && (claims.get(cableGenerationReservationKey(old)) || claims.get(cableGenerationClaimKey(old)));
  if (claim) return { ...claim, historical: true };
}

async function* requestFiles(directory) {
  const entries = await fs.readdir(directory, { withFileTypes: true }).catch(error => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  for (const entry of entries) {
    const file = path.join(directory, entry.name);
    if (entry.isFile() && entry.name === 'request.json') yield file;
    if (entry.isDirectory() &&
        !['node_modules', 'dist', '.git', '.catalog-current-releases'].includes(entry.name)) yield* requestFiles(file);
  }
}

export async function readCableGenerationClaims(root, onlyKey) {
  return readClaims(root, onlyKey, false);
}

async function readClaims(root, onlyKey, legacyOnly) {
  const records = new Map();
  const durable = legacyOnly ? [] : await loadCableReviewDecisions(root);
  const decisionsByDraft = new Map();
  for (const { decision, decisionDir, claimKey, originalDraft } of durable) {
    if (!claimKey) continue;
    const status = decision.status === 'NEEDS_REVIEW'
      ? cableIllustrationHold(decision.sha256) || decision.disposition === 'NEEDS_CORRECTION'
        ? 'HELD_DEFECT' : 'PENDING_REVIEW'
      : decision.status;
    const record = { key: claimKey, draftDir: decisionDir, status, authoritative: true, resultSha256: decision.sha256 };
    if (originalDraft) decisionsByDraft.set(path.resolve(root, originalDraft), record);
    if (!onlyKey || claimKey === onlyKey) records.set(claimKey, record);
  }
  const claims = claimsDirectory(root);
  const global = legacyOnly ? [] : (await fs.readdir(claims).catch(error => {
    if (error.code === 'ENOENT') return [];
    throw error;
  })).filter(name => name.endsWith('.json')).map(name => path.join(claims, name));
  const history = legacyOnly ? null : await optional(historyFile(root));
  if (!legacyOnly && history === null &&
      await optional(path.join(root, 'data/product-image-metadata/production-v1/manifest.json')))
    throw Error('Historical cable claims index is missing; restore or index it before continuing');
  if (history !== null && (history.version !== 1 || !Array.isArray(history.claims)))
    throw Error('Invalid historical cable claims index');
  const archiveByDirectory = new Map((history?.claims ?? []).map(claim =>
    [path.resolve(root, claim.outputDir), claim]));
  const historical = legacyOnly ? requestFiles(path.join(root, 'outputs')) : [];
  for (const [files, legacy] of [[global, false], [historical, true]]) {
    for await (const file of files) {
      const request = await read(file).catch(error => {
        if (legacy && error instanceof SyntaxError) return null;
        throw error;
      });
      if (!request) continue;
      if (legacy && (!request.profile || !request.standardVersion?.startsWith('approved-cable-style-') ||
          request.status === 'PREPARED_NOT_SENT')) continue;
      const key = legacy ? cableGenerationClaimKey(request.profile, request.cutRevision) : request.key;
      if (onlyKey && key !== onlyKey) continue;
      const draftDir = legacy ? path.dirname(file) : path.resolve(root, request.outputDir);
      if (records.get(key)?.authoritative) continue;
      const archived = !legacy && archiveByDirectory.get(draftDir);
      if (archived) {
        const reviewed = decisionsByDraft.get(draftDir);
        const claim = { key, draftDir: reviewed?.draftDir ?? draftDir,
          status: reviewed?.status ?? archived.status, authoritative: true };
        indexedDrafts.set(claim, archived.draft);
        records.set(key, claim);
        continue;
      }
      const review = await optional(path.join(draftDir, 'review.json'));
      if (legacy && request.status == null && !review &&
          !(await fs.stat(path.join(draftDir, 'image.png')).catch(error => {
            if (error.code !== 'ENOENT') throw error;
          }))) continue;
      let status = review?.status === 'FAILED' ? 'FAILED' : 'REQUEST_OUTCOME_UNKNOWN';
      if (status !== 'FAILED') {
        try {
          const png = await fs.readFile(path.join(draftDir, 'image.png'));
          const sha256 = createHash('sha256').update(png).digest('hex');
          if (review?.validation?.sha256 !== sha256)
            validateCableImagePng(png, { background: 'transparent' });
          const decision = await optional(path.join(draftDir, 'approval.json'));
          status = cableIllustrationHold(sha256) ? 'HELD_DEFECT'
            : decision?.status === 'REJECTED' && decision.sha256 === sha256
              ? 'REJECTED' : 'PENDING_REVIEW';
        } catch (error) {
          if (error.code !== 'ENOENT') status = 'FAILED';
        }
      }
      // Prefer a recoverable historical PNG over a historical claim with no PNG.
      // The global reservation remains authoritative when it exists.
      const previous = records.get(key);
      if (!previous || status === 'PENDING_REVIEW') {
        const confirmedResponse = review?.httpStatus === 200 &&
          /^[a-f0-9]{64}$/u.test(review?.validation?.sha256 ?? '');
        const claim = { key, draftDir, status, authoritative: !legacy,
          ...(Number.isInteger(review?.httpStatus) && { httpStatus: review.httpStatus }),
          ...(confirmedResponse && { confirmedResponse }) };
        if (request.draft) indexedDrafts.set(claim, request.draft);
        records.set(key, claim);
      }
    }
  }
  for (const { key, outputDir, status, draft } of history?.claims ?? []) {
    const draftDir = path.resolve(root, outputDir);
    if (!/^[a-f0-9]{64}$/u.test(key) || !draftDir.startsWith(path.resolve(root, 'outputs') + path.sep) ||
        !['FAILED', 'REQUEST_OUTCOME_UNKNOWN', 'REJECTED', 'HELD_DEFECT', 'PENDING_REVIEW'].includes(status))
      throw Error('Invalid entry in historical cable claims index');
    if (onlyKey && key !== onlyKey) continue;
    if (records.has(key)) {
      if (draft) indexedDrafts.set(records.get(key), draft);
      continue;
    }
    const review = status === 'REQUEST_OUTCOME_UNKNOWN' && await optional(path.join(draftDir, 'review.json'));
    const confirmedResponse = review?.httpStatus === 200 &&
      /^[a-f0-9]{64}$/u.test(review?.validation?.sha256 ?? '');
    const claim = { key, draftDir, status, authoritative: false, ...(confirmedResponse && { confirmedResponse }) };
    indexedDrafts.set(claim, draft);
    records.set(key, claim);
  }
  if (history?.aliases?.revisionSources) paidAliases.set(records, history.aliases);
  else if (history?.claims.length || history?.aliases) paidAliases.set(records, null);
  return records;
}

// Resolve missing results only for an attempt that actually blocks this request.
export async function describeCableGenerationClaim(root, claim) {
  const requestedRoot = root;
  root = await fs.realpath(root);
  const { draftDir, key, status } = claim;
  if (!draftDir || !['PENDING_REVIEW', 'HELD_DEFECT', 'REJECTED', 'REQUEST_OUTCOME_UNKNOWN', 'FAILED'].includes(status))
    return {};
  const relative = path.relative(root, await fs.realpath(draftDir).catch(error => {
    if (error.code === 'ENOENT') return path.join(root, path.relative(requestedRoot, draftDir));
    throw error;
  }));
  if (relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) return {};
  const [review, group, approval, request] = await Promise.all(
    ['review.json', 'group.json', 'approval.json', 'request.json'].map(name =>
      optional(path.join(draftDir, name)).catch(() => null))
  );
  const known = new Set([claim.resultSha256, review?.validation?.sha256, group?.validation?.sha256, approval?.sha256]
    .filter(sha => /^[a-f0-9]{64}$/u.test(sha ?? '')));
  const evidence = Number.isInteger(review?.httpStatus)
    ? 'HTTP ' + review.httpStatus
    : request?.status === 'requesting' || status === 'REQUEST_OUTCOME_UNKNOWN'
      ? 'исход отправки не подтверждён'
      : 'сведения об оплате неполные';
  const original = path.join(relative, 'image.png');
  const cache = new Map();
  const originalSha = await galleryPngSha(root, original, cache).catch(() => null);
  if (originalSha && (!known.size || (known.size === 1 && known.has(originalSha)))) return {};
  const copies = new Set();
  if (known.size === 1) {
    const [sha] = known;
    for await (const {file, error} of galleryPngLocations(root, [], new Set())) {
      if (!error && await galleryPngSha(root, file, cache).catch(() => null) === sha) copies.add(file);
    }
    for await (const file of fs.glob(['outputs/**/*.[pP][nN][gG]', 'output/**/*.[pP][nN][gG]',
      'work/**/*.[pP][nN][gG]'], { cwd: root, exclude: ['**/node_modules/**', '**/.git/**'] })) {
      if (!copies.has(file) && await galleryPngSha(root, file, cache).catch(() => null) === sha)
        copies.add(file);
    }
    const backups = path.join(root, 'data/backups');
    const names = await fs.readdir(backups).catch(() => []);
    for (const name of names) {
      const manifest = await optional(path.join(backups, name, 'manifest.json')).catch(() => null);
      for (const entry of manifest?.files ?? []) {
        if (entry.sha256 !== sha || !entry.path.endsWith('.png')) continue;
        const file = path.join('data/backups', name, entry.path);
        if (!file.startsWith(path.join('data/backups', name) + path.sep) ||
            path.isAbsolute(entry.path) || path.normalize(entry.path) !== entry.path) continue;
        if (await galleryPngSha(root, file, cache).catch(() => null) === sha) copies.add(file);
      }
    }
  }
  const recoveryCopies = [...copies].sort();
  const action = recoveryCopies.length
    ? 'Восстановите исходный PNG из проверенной копии и откройте его на проверку.'
    : known.size > 1 ? 'Сверьте противоречивые SHA в метаданных попытки.'
    : 'Сверьте платёж или идентификатор запроса у провайдера и восстановите исходный результат.';
  return { recoveryCopies, reason: 'Попытка ' + key + ' (' + evidence + '). PNG отсутствует или повреждён: ' +
    original + '. ' + action + (recoveryCopies.length ? ' Копии: ' + recoveryCopies.join(', ') : '') };
}

async function readClaimDraft(claim) {
  if (indexedDrafts.has(claim)) return indexedDrafts.get(claim);
  return await optional(path.join(claim.draftDir, 'group.json')) ??
    await optional(path.join(claim.draftDir, 'request.json'));
}

export async function indexHistoricalCableClaims(root, { apply = false } = {}) {
  const records = await readClaims(root, undefined, true);
  const claims = await Promise.all([...records.values()].map(async ({ key, draftDir, status }) => {
    const draft = await readClaimDraft({ draftDir });
    return {
      key, outputDir: path.relative(root, draftDir), status,
      draft: draft && {
        profile: draft.profile,
        members: draft.members?.map(({ sku }) => ({ sku })),
        catalogSource: draft.catalogSource && { sku: draft.catalogSource.sku },
      },
    };
  }));
  if (apply) {
    const destination = historyFile(root);
    const temporary = destination + '.' + randomUUID() + '.tmp';
    await fs.writeFile(temporary, JSON.stringify({ version: 1, claims }, null, 2) + '\n', { flag: 'wx' });
    try {
      await fs.link(temporary, destination);
    } finally {
      await fs.unlink(temporary);
    }
  }
  return claims;
}

export function canRetryCableClaim(claim, authorizedKey, revision) {
  return Boolean(authorizedKey && claim?.key === authorizedKey && !claim.confirmedResponse &&
    (revision || claim.authoritative && !claim.historical) &&
    (claim.status === 'REQUEST_OUTCOME_UNKNOWN' ||
      claim.status === 'FAILED' && (claim.httpStatus === 403 || !revision && claim.httpStatus === 400)));
}

export async function reserveCableGeneration({ root, profile, sku, outputDir, visualKey, revision, approvalProfiles, retryUnknownClaim }) {
  const originalKey = cableGenerationReservationKey(profile, revision);
  const records = await readCableGenerationClaims(root);
  await refreshCablePaymentAliases(records, sku, profile, visualKey, revision, approvalProfiles);
  const existing = findCableGenerationClaim(records, profile, revision, sku);
  const retry = canRetryCableClaim(existing, retryUnknownClaim, revision);
  if (existing && !retry) return existing;
  if (retryUnknownClaim && !retry) throw Error('Предыдущая попытка изменилась. Повтор отменён.');
  const key = retry ? authorizedRetryKey(originalKey, retryUnknownClaim) : originalKey;
  if (records.has(key)) return records.get(key);
  const dir = claimsDirectory(root);
  await fs.mkdir(dir, { recursive: true });
  const target = path.join(dir, key + '.json');
  const temp = path.join(dir, randomUUID() + '.pending');
  await fs.writeFile(temp, JSON.stringify({
    key, visualKey, outputDir: path.relative(root, outputDir), reservedAt: new Date().toISOString(),
    ...(retry && { retryOf: retryUnknownClaim }),
    draft: { profile, ...(sku && { catalogSource: { sku } }) },
  }), { flag: 'wx' });
  try {
    await fs.link(temp, target);
    return null;
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    const claim = await read(target);
    return { key, draftDir: path.resolve(root, claim.outputDir), status: 'REQUEST_OUTCOME_UNKNOWN' };
  } finally {
    await fs.unlink(temp);
  }
}

/** Historical anatomy can hold a new request, but cannot supply data or grant reuse. */
function historicalCableOverlap(draft, sku, profile, sameSharedConstruction) {
  if (profile.schematicAssumptions && (draft?.members?.some(member => member.sku === sku) ||
      draft?.catalogSource?.sku === sku)) return true;
  const old = draft?.profile;
  if (!old) return false;
  if (sameSharedConstruction === true) return true;
  if (sameSharedConstruction === undefined && old.cores === profile.cores && old.geometry === profile.geometry) {
    const shared = cableSharedVisualKey(profile);
    if (shared && shared === cableSharedVisualKey(old)) return true;
  }
  if (old.family !== profile.family &&
      (cableExecutionFamilyName(old.family) !== old.family || cableExecutionFamilyName(profile.family) !== profile.family) &&
      cableFamilyScope(old.family) === cableFamilyScope(profile.family) &&
      cableExecutionFamilyName(old.family)?.toLowerCase() === cableExecutionFamilyName(profile.family)?.toLowerCase()) {
    const signature = cableVisibleConstructionKey(profile);
    if (signature && cableVisibleConstructionKey(old) === signature) return true;
  }
  if (old.technicalConstruction?.source === 'catalog-construction-1') {
    // Older catalog keys retained the physical screen type. Reserve their
    // outcome during the transition to the symbolic screen visual identity.
    if (!old.shield || (!old.shieldType && !old.technicalConstruction.screenType)) return false;
    const normalize = candidate => canonical({
      ...candidate, shieldType: null,
      technicalConstruction: { ...candidate.technicalConstruction, screenType: null },
    });
    return JSON.stringify(normalize(old)) === JSON.stringify(normalize(profile));
  }
  if (draft.members?.some(member => member.sku === sku) || draft.catalogSource?.sku === sku) return true;
  return profile.family.startsWith('vvg-') && old.family.startsWith('vvg') &&
    ['cores', 'geometry', 'conductorMaterial', 'conductorConstruction', 'conductorShape', 'shield', 'armor']
      .every(field => profile[field] === old[field]) &&
    Boolean(profile.specialElements?.includes('fire-barrier')) === Boolean(old.specialElements?.includes('fire-barrier')) &&
    (profile.technicalConstruction?.interstitialFilling?.status === 'present') ===
      (old.technicalConstruction?.interstitialFilling?.status === 'present');
}

function aliasesFor(index, sku, profile) {
  if (!index) throw paymentReviewError('NEEDS_TECHNICAL_REVIEW: rebuild paid aliases before preparing generation');
  const fingerprint = profileFingerprint(profile);
  const exact = index.bySku[sku];
  if (exact?.fingerprint === fingerprint) return exact;
  // Unknown or changed evidence must be reconciled by rebuilding the index.
  throw paymentReviewError('NEEDS_TECHNICAL_REVIEW: rebuild paid aliases for changed or new SKU: ' + sku);
}

function paymentClaimProfiles(claims) {
  if (!claimProfiles.has(claims))
    claimProfiles.set(claims, Promise.all([...claims.values()].map(async claim => {
      const draft = await readClaimDraft(claim);
      return { claim, draft, key: cableReusableConstructionKey(draft?.profile), shared: cableSharedVisualKey(draft?.profile) };
    })));
  return claimProfiles.get(claims);
}

export async function indexCableClaimsBySku(claims) {
  const bySku = new Map();
  for (const { claim, draft } of await paymentClaimProfiles(claims)) {
    for (const sku of new Set([draft?.catalogSource?.sku, ...((draft?.members ?? []).map(member => member.sku))])) {
      if (!sku) continue;
      if (!bySku.has(sku)) bySku.set(sku, []);
      bySku.get(sku).push(claim);
    }
  }
  return bySku;
}

function paymentAliases(claims, records, approvalProfiles, revisionSources, sku, profile) {
  const key = cableReusableConstructionKey(profile);
  const shared = cableSharedVisualKey(profile);
  const direct = [cableGenerationClaimKey(profile), previousReservationKey(profile)].filter(id => claims.has(id));
  const overlaps = records.filter(record =>
    (key && key === record.key) ||
    historicalCableOverlap(record.draft, sku, profile, Boolean(shared && shared === record.shared))
  ).map(({ claim }) => claim.key);
  const approvalHold = approvalProfiles.some(({ group, error }) => {
    if (error) throw error;
    return historicalCableOverlap(group, sku, profile);
  });
  const corrections = Object.fromEntries(revisionSources.flatMap(sourceSha256 => {
    const alias = cableGenerationClaimKey(profile, { version: 'gallery-correction-1', sourceSha256 });
    return claims.has(alias) ? [[sourceSha256, alias]] : [];
  }));
  return { fingerprint: profileFingerprint(profile), illustrationKey: key, direct, overlaps, approvalHold,
    ...(Object.keys(corrections).length && { corrections }) };
}

export async function refreshCablePaymentAliases(claims, sku, profile, visualKey, revision, approvalProfiles) {
  const index = paidAliases.get(claims);
  const key = cableReusableConstructionKey(profile);
  if (!index || !approvalProfiles || !key || revision?.version === 'missing-image-replacement-1') return;
  const previous = index.bySku[sku];
  const fingerprint = profileFingerprint(profile);
  const checked = previous?.fingerprint === fingerprint ? previous.checkedCorrectionSources ?? [] : [];
  if (previous?.fingerprint === fingerprint && previous.illustrationKey === key &&
      (!profile.shield || previous.drainIndependent) &&
      (!revision || index.revisionSources.includes(revision.sourceSha256) || checked.includes(revision.sourceSha256))) return;
  const records = await paymentClaimProfiles(claims);
  if (records.some(({draft}) => !draft?.profile))
    throw paymentReviewError('NEEDS_TECHNICAL_REVIEW: incomplete paid attempt provenance; reconcile the payment index for ' + sku);
  const scopedApprovals = approvalProfiles.filter(({entry, error}) => !error ||
    entry.visualKey === visualKey || entry.constructionKey === key || entry.profileHash === fingerprint);
  const checkedCorrectionSources = revision ? [...new Set([...checked, revision.sourceSha256])] : checked;
  const revisions = [...new Set([...index.revisionSources, ...checkedCorrectionSources])];
  const exact = paymentAliases(claims, records, scopedApprovals, revisions, sku, profile);
  paidAliases.set(claims, { ...index, bySku: { ...index.bySku,
    [sku]: { ...exact, checkedCorrectionSources, drainIndependent: true, illustrationKey: key },
  } });
}

export async function migrateCablePaymentAliases(root, products, readProfile, approvalProfiles = [], {
  registry: sourceRegistry, destination = historyFile(root),
} = {}) {
  const claims = await readCableGenerationClaims(root);
  const records = await paymentClaimProfiles(claims);
  const registry = sourceRegistry ?? await read(path.join(root, 'data/cable-approved-results/registry.json'))
    .catch(error => { if (error.code === 'ENOENT') return {}; throw error; });
  const revisionSources = Object.keys(registry.reviewBySha256 ?? {});
  const bySku = Object.create(null);
  for (const { sku, ...fields } of products) {
    const { profile, issues } = readProfile({ ...fields, sku });
    if (!profile || issues.length) continue;
    bySku[sku] = paymentAliases(claims, records, approvalProfiles, revisionSources, sku, profile);
  }
  const file = historyFile(root);
  const history = await read(file);
  const temp = destination + '.' + randomUUID() + '.tmp';
  await fs.writeFile(temp, JSON.stringify({ ...history, aliases: { bySku, revisionSources } }, null, 2) + '\n', { flag: 'wx' });
  await fs.rename(temp, destination);
  return { attempts: claims.size, unknown: [...claims.values()].filter(row => row.status === 'REQUEST_OUTCOME_UNKNOWN').length,
    indexedSkus: Object.keys(bySku).length };
}

export function indexedHistoricalApprovalHold(claims, sku, profile) {
  const index = paidAliases.get(claims);
  return index !== undefined && aliasesFor(index, sku, profile).approvalHold;
}
