import { acquirePriceImportLock } from './importLock.js';
import { createHash, randomUUID } from 'node:crypto';

// Manual decisions are stored alongside approvals in the existing registry.
export const catalogDecisions = ['APPROVED', 'WITH_NOTES', 'NEEDS_CORRECTION', 'REJECTED', 'UNDECIDED'];
export const referenceDecisions = ['PRIMARY', 'ADDITIONAL', 'DENIED', 'UNDECIDED'];
export const cableReviewHash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

export function blocksCableReuse(status) {
  return status === 'REJECTED' || status === 'NEEDS_CORRECTION';
}

export function cableRegistryReview(registry, sha256) {
  const event = registry.reviewBySha256?.[sha256]?.at(-1);
  if (!event) return null;
  const { hash, ...data } = event;
  if (data.sha256 !== sha256 || hash !== cableReviewHash(data))
    throw Error('Manual cable review integrity mismatch: ' + sha256);
  return event.after;
}

function importedDecisionBlocks(registry, sha256) {
  const imported = archivedReview(registry, sha256)?.decision;
  return Boolean(imported && blocksFromLegacyReview(registry, imported));
}

// Existing display grants are verified against their binding and PNG identity
// by the resolver. Review holds constrain new placement and reference use.
export function cablePermission(registry, entry, operation, approval) {
  if (entry?.status !== 'APPROVED') return null;
  if (operation === 'display') return entry.APPROVED_FOR_CATALOG === true;
  const review = cableRegistryReview(registry, entry.sha256);
  if (importedDecisionBlocks(registry, entry.sha256) || blocksCableReuse(review?.catalog)) return null;
  if (operation === 'assign') {
    const status = review?.catalog;
    return entry.APPROVED_FOR_CATALOG === true && status !== 'UNDECIDED' &&
      (entry.manualGallery !== true || ['APPROVED', 'WITH_NOTES'].includes(status));
  }
  if (operation === 'reference') return referencePermission(registry, entry, approval, review);
  throw Error('Unknown cable image permission: ' + operation);
}

function blocksFromLegacyReview(registry, decision) {
  const denied = decision.status === 'REJECTED' || decision.disposition === 'NEEDS_CORRECTION';
  return denied && cableRegistryReview(registry, decision.sha256)?.supersedes !== cableReviewHash(decision);
}

function referencePermission(registry, entry, approval, review) {
  if (review && review.reference !== null) {
    if (!['PRIMARY', 'ADDITIONAL'].includes(review.reference) ||
        review.referenceScope?.APPROVED_AS_REFERENCE !== true ||
        review.referenceScope.visualKey !== entry.visualKey ||
        review.referenceScope.profileHash !== entry.profileHash) return null;
    const events = registry.reviewBySha256[entry.sha256];
    // Catalog approval used to imply ADDITIONAL. Require evidence of a
    // reference decision even if that old approval populated both flags.
    const reverted = new Set();
    for (let index = events.length - 1; index >= 0; index--) {
      const event = events[index];
      const { hash, ...data } = event;
      if (data.sha256 !== entry.sha256 || hash !== cableReviewHash(data)) return null;
      if (reverted.delete(hash) || event.archivedReview) continue;
      if (event.undoOf) { reverted.add(event.undoOf); continue; }
      if (event.referenceExplicit === true) return review.reference;
      if (event.before.reference === event.after.reference &&
          cableReviewHash(event.before.referenceScope) === cableReviewHash(event.after.referenceScope)) continue;
      const implicit = event.before.reference === null && event.after.reference === 'ADDITIONAL' &&
        event.after.catalog === 'APPROVED' && event.before.catalog !== 'APPROVED' &&
        !event.after.referenceScope?.preferredRole;
      // These older decisions recorded the user's separate consent in the
      // same note in both the hashed journal and the archived approval.
      const explicitLegacyConsent = event.note === approval.note &&
        event.note === 'Пользователь утвердил PNG для каталога и разрешил использование как дополнительного референса.';
      return !implicit || explicitLegacyConsent ? review.reference : null;
    }
    return null;
  }
  return entry.APPROVED_AS_REFERENCE === true && approval?.APPROVED_AS_REFERENCE === true ? 'ADDITIONAL' : null;
}

import fs from 'node:fs/promises';
import path from 'node:path';

const directory = root => path.join(root, 'data/product-image-metadata/review-decisions');
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

const registryPath = root => path.join(root, 'data/cable-approved-results/registry.json');
const readRegistry = root => fs.readFile(registryPath(root), 'utf8').then(JSON.parse).catch(error => {
  if (error.code === 'ENOENT') return null;
  throw error;
});

function archivedReview(registry, sha256) {
  const event = registry.reviewBySha256?.[sha256]?.findLast(row => row.archivedReview);
  if (!event) {
    const legacy = registry.importedReviewBySha256?.[sha256];
    if (legacy && legacy.decision?.sha256 !== sha256) throw Error('Archived cable review identity mismatch: ' + sha256);
    return legacy ?? null;
  }
  const { hash, ...data } = event;
  if (data.sha256 !== sha256 || hash !== cableReviewHash(data))
    throw Error('Archived cable review integrity mismatch: ' + sha256);
  return data.archivedReview;
}

export function appendCableReviewEvent(registry, event) {
  registry.reviewBySha256 ??= {};
  const journal = registry.reviewBySha256[event.sha256] ??= [];
  if ((journal.at(-1)?.hash ?? null) !== event.parent)
    throw Error('Cable review journal changed before append');
  journal.push({ ...event, hash: cableReviewHash(event) });
}

function appendArchivedReview(registry, record) {
  const { decision } = record;
  const last = registry.reviewBySha256?.[decision.sha256]?.at(-1);
  const state = cableRegistryReview(registry, decision.sha256) ??
    { catalog: null, reference: null, referenceScope: null };
  appendCableReviewEvent(registry, {
    sha256: decision.sha256, parent: last?.hash ?? null, before: state, after: state,
    reviewer: decision.reviewer || 'Historical review', note: decision.note ?? '',
    at: new Date(Math.max(Date.parse(decision.reviewedAt) || 0, Date.parse(last?.at) || 0)).toISOString(),
    archivedReview: record,
  });
}

export async function writeCableReviewRegistry(file, registry) {
  const temp = file + '.' + randomUUID() + '.tmp';
  try {
    await fs.writeFile(temp, JSON.stringify(registry, null, 2) + '\n', { flag: 'wx' });
    await fs.rename(temp, file);
  } finally {
    await fs.unlink(temp).catch(error => { if (error.code !== 'ENOENT') throw error; });
  }
}

export async function loadCableReviewDecisions(root, registry) {
  registry ??= await readRegistry(root);
  if (!registry) return [];
  const shas = new Set([...Object.keys(registry.reviewBySha256 ?? {}),
    ...Object.keys(registry.importedReviewBySha256 ?? {})]);
  return [...shas].flatMap(sha256 => {
    const record = archivedReview(registry, sha256);
    return record ? [{ ...record, decisionDir: path.join(directory(root), sha256) }] : [];
  });
}

async function readLegacyReviewDecisions(root) {
  const base = directory(root);
  const names = await fs.readdir(base).catch(error => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  const records = [];
  for (const name of names.filter(value => /^[a-f0-9]{64}$/u.test(value))) {
    try {
      const decisionDir = path.join(base, name);
      const record = JSON.parse(await fs.readFile(path.join(decisionDir, 'decision.json'), 'utf8'));
      if (record.decision.sha256 !== name) throw Error('Durable decision identity mismatch');
      records.push({ ...record, decisionDir });
    } catch (error) {
      // A crash before the decision commit leaves files but no active decision.
      if (error.code !== 'ENOENT') throw error;
    }
  }
  return records;
}

export async function normalizeCableReviewRegistry(root, registry) {
  if (registry.reviewJournalVersion === 2) return 0;
  const records = registry.importedReviewBySha256
    ? Object.values(registry.importedReviewBySha256)
    : (await readLegacyReviewDecisions(root)).map(({ decisionDir, ...record }) => record);
  for (const record of records) appendArchivedReview(registry, record);
  delete registry.importedReviewBySha256;
  registry.reviewJournalVersion = 2;
  return records.length;
}

export async function migrateCableReviewRecords(root) {
  const file = registryPath(root);
  const lockPath = path.join(path.dirname(file), '.registry.lock');
  const lock = await acquirePriceImportLock(lockPath);
  if (!lock) throw Error('Cable approval registry is busy');
  try {
    const registry = await readRegistry(root);
    if (registry.reviewJournalVersion === 2) return 0;
    const count = await normalizeCableReviewRegistry(root, registry);
    await writeCableReviewRegistry(file, registry);
    return count;
  } finally {
    await lock();
  }
}

export async function persistCableReviewDecision({ root, draftDir, image, group, request, decision, claimKey, stageApproval }) {
  if (sha256(image) !== decision.sha256) throw Error('Durable decision SHA mismatch');
  const base = path.join(directory(root), decision.sha256);
  await fs.mkdir(base, { recursive: true });
  const file = registryPath(root);
  await fs.mkdir(path.dirname(file), { recursive: true });
  const lockPath = path.join(path.dirname(file), '.registry.lock');
  const lock = await acquirePriceImportLock(lockPath);
  if (!lock) throw Error('Cable approval registry is busy');
  const write = async (name, value) => {
    const temp = path.join(base, randomUUID() + '.tmp');
    await fs.writeFile(temp, JSON.stringify(value, null, 2) + '\n');
    await fs.rename(temp, path.join(base, name));
  };
  try {
    const registry = (await readRegistry(root)) ?? { schemaVersion: 1, byVisualKey: {} };
    await normalizeCableReviewRegistry(root, registry);
    const previous = archivedReview(registry, decision.sha256);
    if (previous?.decision.status === 'APPROVED' && decision.status !== 'APPROVED')
      throw Error('Approved decisions require the separate withdrawal procedure');
    if (previous) {
      const { reviewedAt: previousAt, ...previousDecision } = previous.decision;
      const { reviewedAt, ...currentDecision } = decision;
      if (cableReviewHash(previousDecision) === cableReviewHash(currentDecision)) return previous.decision;
    }
    try {
      await fs.writeFile(path.join(base, 'image.png'), image, { flag: 'wx' });
    } catch (error) {
      if (error.code !== 'EEXIST' ||
          sha256(await fs.readFile(path.join(base, 'image.png'))) !== decision.sha256) throw error;
    }
    if (request) await write('request.json', request);
    await write('group.json', group);
    const record = {
      decision, claimKey, originalDraft: path.relative(root, draftDir),
      previous: previous ? [...previous.previous, previous.decision] : [],
    };
    await stageApproval?.(registry);
    appendArchivedReview(registry, record);
    await writeCableReviewRegistry(file, registry);
    return decision;
  } finally {
    await lock();
  }
}
