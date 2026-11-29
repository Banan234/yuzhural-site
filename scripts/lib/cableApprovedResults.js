import { cableCorrectionConstruction } from './cableCorrectionConstruction.js';
import { acquirePriceImportLock } from './importLock.js';
import { cableIllustrationHold, cableReviewCheckAccepted } from './cableIllustrationDefects.js';
import { cableReusableConstructionKey, CABLE_CATALOG_REUSE } from './cableReferenceCompatibility.js';
import { getCableApproval, getGeneratedProductImage } from '../../shared/productImages.js';
import { buildCableTechnicalProfile, resolveTranscabWireProfile } from './cableTechnicalProfile.js';
import { cablePermission } from './cableReviewPolicy.js';
import { deriveOuterSheathGeometry } from './cableOuterSheathGeometry.js';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { validateCableImagePng } from './cableImagePng.js';
import { CABLE_STYLE_REVIEW_CHECKS } from './cableCoreGeometry.js';
const hash = (v) =>
  createHash('sha256')
    .update(Buffer.isBuffer(v) ? v : JSON.stringify(v))
    .digest('hex');
const read = async (f) => JSON.parse(await fs.readFile(f, 'utf8'));
const optional = async (f) => {
  try {
    return await read(f);
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw e;
  }
};
const atomic = async (f, v) => {
  const t = f + '.' + randomUUID() + '.tmp';
  await fs.writeFile(t, JSON.stringify(v, null, 2) + '\n');
  await fs.rename(t, f);
};
const location = (root) => path.join(root, 'data/cable-approved-results');
/** Durable approval archive: no public files, bindings or production manifest. */
export async function archiveApprovedCableResult({
  root,
  draftDir,
  group,
  approval,
  stagedRegistry,
}) {
  if (approval.status !== 'APPROVED') return;
  const sourcePng = path.join(draftDir, 'image.png');
  const png = await fs.readFile(sourcePng);
  if (
    hash(png) !== approval.sha256 ||
    approval.visualKey !== group.visualKey ||
    !(approval.manualGallery === true && approval.ownerVisualApproval === true && approval.APPROVED_AS_REFERENCE !== true) &&
    !CABLE_STYLE_REVIEW_CHECKS.every(k => cableReviewCheckAccepted(approval, k))
  )
    throw Error('Invalid approval archive');
  const base = location(root);
  await fs.mkdir(base, { recursive: true });
  const lock = stagedRegistry ? null : await acquirePriceImportLock(path.join(base, '.registry.lock'));
  if (!stagedRegistry && !lock) throw Error('Cable approval registry is busy');
  try {
    const registry = stagedRegistry || (await optional(path.join(base, 'registry.json'))) || {
      schemaVersion: 1,
      byVisualKey: {},
    };
    const previous = registry.byVisualKey[group.visualKey];
    if (!approval.archiveOnly && approval.preserveExistingApproval && previous &&
        previous.sha256 !== approval.sha256)
      throw Error('Existing approval is preserved; approve as an archive-only alternative');
    const alternative = previous && previous.sha256 !== approval.sha256;
    if (!approval.archiveOnly && !alternative && previous?.APPROVED_FOR_CATALOG === true &&
      (previous.sha256 !== approval.sha256 || approval.APPROVED_FOR_CATALOG === false)) {
      const mapping = await optional(path.join(root, 'shared/generatedProductImages.json'));
      const published = Object.values(mapping?.bySku || {}).some(binding =>
        binding.visualKey === previous.visualKey && binding.sha256 === previous.sha256
      );
      if (published) throw Error('Published APPROVED requires a separate catalog migration before replacement or revocation');
    }
    const gallerySuffix = stagedRegistry ? '-' + randomUUID() : '';
    const dir = path.join(base, hash(group.visualKey) + '-' + approval.sha256 + gallerySuffix);
    await fs.mkdir(dir, { recursive: true });
    const archivedPng = path.join(dir, 'image.png');
    try {
      const draftRoot = path.join(await fs.realpath(root), 'outputs', 'cable-sku-drafts');
      const resolvedSource = await fs.realpath(sourcePng);
      let linked = false;
      // SKU drafts are created once. Retain their path for paid request history.
      if (resolvedSource.startsWith(draftRoot + path.sep) &&
          (await fs.lstat(sourcePng)).isFile()) {
        try {
          await fs.link(sourcePng, archivedPng);
          linked = true;
        } catch (error) {
          if (!['EXDEV', 'ENOTSUP', 'EPERM', 'EACCES', 'EMLINK'].includes(error.code)) throw error;
        }
      }
      if (linked) {
        if (hash(await fs.readFile(archivedPng)) !== approval.sha256) {
          await fs.unlink(archivedPng);
          throw Error('Approved draft changed during archival');
        }
      } else {
        await fs.writeFile(archivedPng, png, { flag: 'wx' });
      }
    } catch (e) {
      if (
        e.code !== 'EEXIST' ||
        hash(await fs.readFile(path.join(dir, 'image.png'))) !== approval.sha256
      )
        throw e;
    }
    const request = await optional(path.join(draftDir, 'request.json'));
    for (const name of ['request.json', 'review.json']) {
      const v = await optional(path.join(draftDir, name));
      if (v) await atomic(path.join(dir, name), v);
    }
    await atomic(path.join(dir, 'group.json'), {
      ...group,
      status: 'APPROVED',
      manualReview: approval,
      automaticProductionBinding: false,
    });
    await atomic(path.join(dir, 'approval.json'), approval);
    const entry = {
      status: 'APPROVED',
      ...(approval.manualGallery && { manualGallery: true }),
      APPROVED_FOR_CATALOG: approval.APPROVED_FOR_CATALOG !== false,
      APPROVED_AS_REFERENCE: approval.APPROVED_AS_REFERENCE === true,
      visualKey: group.visualKey,
      sha256: approval.sha256,
      standardVersion: group.standardVersion,
      profileHash: hash(group.profile),
      constructionKey: cableReusableConstructionKey(group.profile),
      technicalSourceVersion: group.profile.technicalConstruction?.source === 'catalog-construction-1' ? 'catalog-construction-1' : undefined,
      outerSheathGeometry: deriveOuterSheathGeometry(group.profile),
      referenceSha256: request?.reference?.sha256 || group.referenceSha256,
      screenVisualVersion:
        request?.technicalProfile?.screenVisualStandard?.version || null,
      draftKey: group.draftKey,
      draftDir: path.relative(root, dir),
      reviewedAt: approval.reviewedAt,
      previousApprovedResults:
        previous && previous.sha256 !== approval.sha256
          ? [...(previous.previousApprovedResults || []), previous]
          : previous?.previousApprovedResults || [],
    };
    if (alternative || approval.archiveOnly) {
      registry.alternativesBySha256 ??= {};
      registry.alternativesBySha256[entry.sha256] = {
        ...entry, ...(approval.archiveOnly && { APPROVED_FOR_CATALOG: false, archiveOnly: true }),
      };
    } else registry.byVisualKey[group.visualKey] = entry;
    if (lock) await atomic(path.join(base, 'registry.json'), registry);
    return entry;
  } finally {
    if (lock) {
      await lock();
    }
  }
}
/** An approval depends on the protected standard and anatomy, not today's
 * supplemental-reference availability or ability to prepare a new request. */
export function approvedCableVerificationContext(style, profile) {
  profile = resolveTranscabWireProfile(profile);
  return {
    standardVersion: style.version,
    reference: style.references[profile.visualizationType],
    protectedReferences: style.references,
    technicalProfile: buildCableTechnicalProfile(profile),
  };
}

export async function findExistingCatalogCable({ root, catalog, style, bindings, registry }) {
  bindings ??= await optional(path.join(root, 'shared/generatedProductImages.json'));
  registry ??= await optional(path.join(location(root), 'registry.json'));
  const binding = bindings?.bySku?.[catalog.product.sku];
  if (!binding) return null;
  const image = registry && getGeneratedProductImage(catalog.product, bindings, registry, () => catalog);
  if (!image) throw Error('NEEDS_REVIEW: existing binding requires reconciliation: ' + catalog.product.sku);
  const { visualKey, sha256 } = binding;
  if (hash(await fs.readFile(path.join(root, 'public', image.slice(1)))) !== sha256)
    throw Error('NEEDS_REVIEW: existing catalog PNG SHA mismatch: ' + catalog.product.sku);
  if (cableIllustrationHold(sha256)) throw Error('NEEDS_REVIEW: current catalog PNG is held for a correction');
  if (catalog.issues.some(reason => reason.startsWith('catalog-conflict:') || reason.startsWith('catalog-unsupported:')))
    throw Error('NEEDS_REVIEW: current catalog evidence requires reconciliation');
  const entry = getCableApproval(registry, visualKey, sha256);
  const dir = path.resolve(root, entry.draftDir);
  if (!dir.startsWith(location(root) + path.sep)) throw Error('Invalid approved result path');
  const { profile } = await read(path.join(dir, 'group.json'));
  const request = approvedCableVerificationContext(style, profile);
  const technical = request.technicalProfile;
  const present = status => status === 'unknown' ? null : status === 'present';
  const archived = {
    ...resolveTranscabWireProfile(profile), filling: present(technical.interstitialFilling.status),
    innerSheath: present(technical.innerSheath.status), fireBarrier: technical.fireBarrier,
    separator: technical.separator == null ? null : Boolean(technical.separator),
  };
  for (const [field, current] of Object.entries(catalog.known)) {
    const previous = archived[field];
    const differs = Array.isArray(current) ? hash(current) !== hash(previous ?? null) : current !== previous;
    if (current != null && differs && (previous != null ||
        ['coreInsulationStripe', 'coreInsulationSecondColor', 'outerJacket'].includes(field)))
      throw Object.assign(new Error('NEEDS_REVIEW: current catalog construction conflicts with approved PNG: ' + field), { queueStatus: 'NEEDS_REVIEW' });
  }
  const approved = await verifyApprovedCableResult(root, registry, visualKey, profile, request, { sha256 });
  return { ...approved, image };
}

export async function readApprovedCableArchive(root, entry, loadedGroup) {
  const dir = await fs.realpath(path.resolve(root, entry.draftDir));
  if (!dir.startsWith(await fs.realpath(location(root)) + path.sep))
    throw Error('Invalid approved result path');
  const [png, approval, group] = await Promise.all([
    fs.readFile(path.join(dir, 'image.png')),
    read(path.join(dir, 'approval.json')),
    loadedGroup ?? read(path.join(dir, 'group.json')),
  ]);
  if (
    hash(png) !== entry.sha256 || approval.sha256 !== entry.sha256 ||
    approval.visualKey !== entry.visualKey || group.visualKey !== entry.visualKey ||
    hash(group.profile) !== entry.profileHash || approval.status !== 'APPROVED'
  ) throw Error('Approved result integrity mismatch; no regeneration');
  return { dir, png, approval, group };
}

export async function verifyApprovedCableResult(root, registry, visualKey, profile, request, {
  group: loadedGroup, sha256, forReuse = false,
} = {}) {
  if (!registry) return null;
  const e = getCableApproval(registry, visualKey, sha256);
  if (!e || e.status !== 'APPROVED') return null;
  if (cableIllustrationHold(e.sha256) || !cablePermission(registry, e, 'assign'))
    throw Error('NEEDS_REVIEW: manual catalog review blocks reuse and automatic regeneration');
  const archive = await readApprovedCableArchive(root, e, loadedGroup);
  let referenceSha256 = request.reference.sha256;
  let technicalProfile = request.technicalProfile;
  if (archive.group.members?.length === 1) {
    const saved = await optional(path.join(archive.dir, 'request.json'));
    const correction = saved?.galleryCorrection?.note?.startsWith('Уточнённый конструктивный контракт. ') &&
      cableCorrectionConstruction(archive.group.profile, archive.group.members[0].sku);
    if (correction && hash(saved.renderingProfile) === hash(correction.profile)) {
      const expected = request.protectedReferences?.[correction.profile.visualizationType]?.sha256;
      if (expected && saved.reference?.sha256 === expected &&
          saved.technicalProfile && hash(saved.technicalProfile) === hash(archive.group.technicalProfile)) {
        referenceSha256 = expected;
        technicalProfile = saved.technicalProfile;
      }
    }
  }
  if (
    e.profileHash !== hash(profile) ||
    e.standardVersion !== request.standardVersion ||
    e.referenceSha256 !== referenceSha256 ||
    (technicalProfile.screen.present &&
      e.screenVisualVersion !== technicalProfile.screenVisualStandard?.version)
  )
    throw Error(
      'NEEDS_REVIEW: approved result exists but construction/standard changed; no automatic regeneration'
    );
  const { dir, png, approval, group } = archive;
  if (forReuse && (group.technicalProfile?.additionalConductors?.some(item => item.role === 'screen-drain') ||
      group.profile.technicalConstruction?.drainWire || group.profile.specialElements?.includes('drain-wire')) &&
      !(approval.acceptedCatalogChecks?.includes('profile-mismatch-additionalConductorCount') &&
        cableReviewCheckAccepted(approval, 'profile-mismatch-additionalConductorCount')))
    throw Error('NEEDS_REVIEW: archived PNG needs inspection for an exposed screen drain before reuse');
  if (approval.standardVersion !== e.standardVersion || !approval.reviewer ||
      !(approval.manualGallery === true && approval.ownerVisualApproval === true && approval.APPROVED_AS_REFERENCE !== true) &&
    !CABLE_STYLE_REVIEW_CHECKS.every(k => cableReviewCheckAccepted(approval, k)))
    throw Error('Approved result integrity failed; no regeneration');
  if (
    deriveOuterSheathGeometry(profile) === 'UNKNOWN' ||
    deriveOuterSheathGeometry(profile) !==
      deriveOuterSheathGeometry(group.profile)
  )
    throw Error('NEEDS_TECHNICAL_REVIEW: approved sheath geometry mismatch');
  const validation = validateCableImagePng(png, {
    background: 'transparent',
    composition: { rightEdgeCrop: false },
  });
  return { ...e, absoluteDraftDir: dir, validation, approval };
}


export async function loadCableApprovalProfiles(root, registry) {
  registry ??= await optional(path.join(location(root), 'registry.json'));
  const entries = [...Object.values(registry?.byVisualKey ?? {}),
    ...Object.values(registry?.alternativesBySha256 ?? {})];
  const profiles = await Promise.all(entries.filter(entry => entry.status === 'APPROVED').map(async entry => {
    try {
      const archive = await fs.realpath(location(root));
      const dir = await fs.realpath(path.resolve(root, entry.draftDir));
      if (!dir.startsWith(archive + path.sep)) throw Error('Invalid approved result path');
      const group = await read(path.join(dir, 'group.json'));
      const key = cableReusableConstructionKey(group.profile);
      if (hash(group.profile) !== entry.profileHash || group.visualKey !== entry.visualKey ||
          (entry.constructionKey != null && entry.constructionKey !== key &&
            entry.constructionKey !== cableReusableConstructionKey(group.profile, { historicalMarkingColors: true }) &&
            entry.constructionKey !== cableReusableConstructionKey(group.profile, { historicalDiameterBuckets: true, historicalMarkingColors: true }) &&
            entry.constructionKey !== cableReusableConstructionKey(group.profile, { historicalDrain: true }) &&
            entry.constructionKey !== cableReusableConstructionKey(group.profile, { historical: true })))
        throw Error('Approved result profile integrity mismatch');
      return { entry, group, key };
    } catch (error) {
      return { entry, error };
    }
  }));
  return { registry, profiles };
}

export async function selectReusableCableResults({
  root, visualKey, profile, style, approvedSha, approvals, allowIncompatibleApproval = false,
}) {
  const key = cableReusableConstructionKey(profile);
  if (!key) return { selected: undefined, alternatives: [] };
  const { registry, profiles } = approvals ?? await loadCableApprovalProfiles(root);
  let blocked;
  const profileHash = hash(profile);
  const options = new Map();
  for (const { entry, group, key: approvedKey, error } of profiles) {
    if (entry.APPROVED_FOR_CATALOG !== true || options.has(entry.sha256)) continue;
    if (error) {
      if (entry.visualKey === visualKey || entry.profileHash === profileHash ||
          entry.constructionKey === key || entry.sha256 === approvedSha)
        blocked ??= Error('Approved PNG archive is unavailable: ' + entry.sha256, { cause: error });
      continue;
    }
    if (key !== approvedKey) {
      if (entry.visualKey === visualKey && !allowIncompatibleApproval)
        blocked ??= Error('NEEDS_REVIEW: existing approval is incompatible with the current SKU');
      continue;
    }
    try {
      const context = approvedCableVerificationContext(style, group.profile);
      const approved = await verifyApprovedCableResult(root, registry, entry.visualKey, group.profile,
        context, { group, sha256: entry.sha256, forReuse: true });
      if (!approved) continue;
      const equivalent = entry.visualKey !== visualKey || entry.profileHash !== profileHash;
      options.set(entry.sha256, { ...approved, equivalent,
        reusePolicy: equivalent ? CABLE_CATALOG_REUSE : undefined });
    } catch (error) {
      blocked ??= error;
    }
  }
  if (blocked && (!options.size || (approvedSha && !options.has(approvedSha)))) throw blocked;
  const selected = approvedSha ? options.get(approvedSha) :
    options.size === 1 ? options.values().next().value : undefined;
  return { selected, alternatives: [...options.values()].filter(option => option !== selected) };
}
