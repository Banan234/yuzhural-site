import { migrateCableReviewRecords } from './cableReviewPolicy.js';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import {
  cableGenerationClaimKey,
  describeCableGenerationClaim,
  cableGenerationReservationKey,
  findCableGenerationClaim,
  indexHistoricalCableClaims,
  migrateCablePaymentAliases,
  readCableGenerationClaims,
  reserveCableGeneration,
} from './cableGenerationClaims.js';

it('prevents parallel reservations across batch folders and preserves unknown and confirmed failures', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cable-claims-'));
  try {
    const profile = { family: 'test', cores: 3 };
    const requests = ['a', 'b'].map(batch => ({
      root, profile, outputDir: path.join(root, 'outputs', batch, 'nested'),
    }));
    const reservations = await Promise.all(requests.map(reserveCableGeneration));
    expect(reservations.filter(result => result === null)).toHaveLength(1);
    expect(reservations.find(Boolean).status).toBe('REQUEST_OUTCOME_UNKNOWN');
    const winner = requests[reservations.indexOf(null)];
    await expect(reserveCableGeneration({
      ...winner, outputDir: path.join(root, 'outputs', 'correction'),
      revision: { version: 'gallery-correction-1', sourceSha256: 'a'.repeat(64) },
    })).resolves.toMatchObject({ status: 'REQUEST_OUTCOME_UNKNOWN', historical: true });
    await fs.mkdir(winner.outputDir, { recursive: true });
    await fs.writeFile(path.join(winner.outputDir, 'review.json'), JSON.stringify({ status: 'FAILED' }));
    expect(await reserveCableGeneration({ ...winner, outputDir: requests[1].outputDir }))
      .toMatchObject({ status: 'FAILED', draftDir: winner.outputDir });

    const historical = path.join(root, 'outputs', 'archived', 'deep', 'nested', 'draft');
    await fs.mkdir(historical, { recursive: true });
    const previous = { cores: 4, family: 'test' };
    await fs.writeFile(path.join(historical, 'request.json'), JSON.stringify({
      profile: previous, standardVersion: 'approved-cable-style-1.1.0', status: 'requesting',
    }));
    expect((await readCableGenerationClaims(root)).size).toBe(1);
    await indexHistoricalCableClaims(root, { apply: true });
    expect(await reserveCableGeneration({ ...winner, profile: { family: 'test', cores: 4 } }))
      .toMatchObject({ status: 'REQUEST_OUTCOME_UNKNOWN', draftDir: historical });
    expect((await readCableGenerationClaims(root)).size).toBe(2);
    const revision = { version: 'missing-image-replacement-1', batch: 'authorized-batch' };
    const replacement = { ...winner, revision, outputDir: path.join(root, 'outputs', 'replacement') };
    await expect(reserveCableGeneration(replacement)).resolves.toBeNull();
    await expect(reserveCableGeneration({ ...replacement, outputDir: requests[1].outputDir }))
      .resolves.toMatchObject({ status: 'REQUEST_OUTCOME_UNKNOWN', draftDir: replacement.outputDir });
    await expect(reserveCableGeneration(winner))
      .resolves.toMatchObject({ status: 'FAILED', draftDir: winner.outputDir });

  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

it('keeps old payment holds and SKU evidence after the archived files leave outputs', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cable-history-'));
  try {
    const draftDir = path.join(root, 'outputs', 'old-release', 'draft');
    await fs.mkdir(draftDir, { recursive: true });
    await fs.mkdir(path.join(root, 'data/product-image-metadata'), { recursive: true });
    const profile = { family: 'test', cores: 2 };
    await fs.writeFile(path.join(draftDir, 'request.json'), JSON.stringify({
      profile, standardVersion: 'approved-cable-style-1.1.0',
      status: 'requesting', catalogSource: { sku: 'TEST-1' },
    }));
    expect((await readCableGenerationClaims(root)).size).toBe(0);
    await indexHistoricalCableClaims(root, { apply: true });
    const updated = { ...profile, cores: 3 };
    await migrateCablePaymentAliases(root, [{ sku: 'TEST-1' }], () => ({ profile:updated, issues:[] }));
    const before = await readCableGenerationClaims(root);
    expect(before.size).toBe(1);
    await fs.rename(path.join(root, 'outputs', 'old-release'), path.join(root, 'offline-archive'));

    const after = await readCableGenerationClaims(root);
    expect([...after]).toEqual([...before]);
    expect(findCableGenerationClaim(after, updated, undefined, 'TEST-1'))
      .toMatchObject({ draftDir, status: 'REQUEST_OUTCOME_UNKNOWN' });
    await expect(reserveCableGeneration({ root, profile, outputDir: path.join(root, 'outputs', 'new') }))
      .resolves.toMatchObject({ draftDir, status: 'REQUEST_OUTCOME_UNKNOWN' });
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

it('retains an archived payment hold across brands with the same confirmed construction', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cable-shared-claim-'));
  try {
    const draftDir = path.join(root, 'outputs', 'archive');
    await fs.mkdir(draftDir, { recursive: true });
    const profile = {
      family: 'vvg', visualizationType: 'SIMPLE', geometry: 'round', cores: 2,
      conductorMaterial: 'copper', conductorConstruction: 'solid', conductorShape: 'circular',
      hasOuterJacket: true, coreColors: ['brown', 'blue'], shield: false, armor: false,
      specialElements: [],
    };
    await fs.writeFile(path.join(draftDir, 'request.json'), JSON.stringify({
      profile, standardVersion: 'approved-cable-style-1.1.0', status: 'requesting',
    }));
    await fs.mkdir(path.join(root, 'data/product-image-metadata'), { recursive: true });
    await indexHistoricalCableClaims(root, { apply: true });
    const branded = { ...profile, family: 'nyy' };
    const different = { ...branded, coreColors: ['black', 'blue'] };
    await migrateCablePaymentAliases(root, [{sku:'OTHER-SKU'},{sku:'DIFFERENT'}],
      ({sku}) => ({ profile:sku === 'OTHER-SKU' ? branded : different, issues:[] }));
    const claims = await readCableGenerationClaims(root);
    expect(findCableGenerationClaim(claims, branded, undefined, 'OTHER-SKU'))
      .toMatchObject({ draftDir, status: 'REQUEST_OUTCOME_UNKNOWN' });
    expect(findCableGenerationClaim(claims, different, undefined, 'DIFFERENT')).toBeUndefined();
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

it('holds requests when an existing installation loses the historical payment index', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cable-missing-index-'));
  try {
    const folder = path.join(root, 'data/product-image-metadata/production-v1');
    await fs.mkdir(folder, { recursive: true });
    await fs.writeFile(path.join(folder, 'manifest.json'), '{}');
    await expect(reserveCableGeneration({
      root, profile: { family: 'test', cores: 2 }, outputDir: path.join(root, 'outputs/new'),
    })).rejects.toThrow('Historical cable claims index is missing');
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

it('uses a permanent decision for an indexed draft without reading the archived output', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cable-archived-decision-'));
  try {
    const profile = {
      family: 'vvg', visualizationType: 'SIMPLE', geometry: 'round', cores: 2,
      conductorMaterial: 'copper', conductorConstruction: 'solid', conductorShape: 'circular',
      hasOuterJacket: true, coreColors: ['brown', 'blue'], shield: false, armor: false,
      specialElements: [],
    };
    const oldKey = cableGenerationClaimKey(profile);
    const reservedKey = cableGenerationReservationKey(profile);
    expect(reservedKey).not.toBe(oldKey);
    const outputDir = 'outputs/offline';
    const metadata = path.join(root, 'data/product-image-metadata');
    const sha256 = 'f'.repeat(64);
    const decisionDir = path.join(metadata, 'review-decisions', sha256);
    await reserveCableGeneration({ root, profile, outputDir: path.join(root, outputDir) });
    await fs.writeFile(path.join(metadata, 'historical-generation-claims.json'), JSON.stringify({
      version: 1, claims: [{ key: oldKey, outputDir, status: 'PENDING_REVIEW', draft: { profile } }],
    }));
    await fs.mkdir(decisionDir, { recursive: true });
    await fs.writeFile(path.join(decisionDir, 'decision.json'), JSON.stringify({
      decision: { sha256, status: 'REJECTED' }, claimKey: oldKey, originalDraft: outputDir,
    }));
    const registry = path.join(root, 'data/cable-approved-results');
    await fs.mkdir(registry, { recursive:true });
    await fs.writeFile(path.join(registry, 'registry.json'), '{"byVisualKey":{}}');
    await migrateCableReviewRecords(root);
    expect((await readCableGenerationClaims(root)).get(reservedKey))
      .toMatchObject({ status: 'REJECTED', draftDir: decisionDir });
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});


it('keeps an indexed unknown attempt addressable after removing the historical request file', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cable-alias-'));
  const dir = path.join(root, 'outputs', 'previous');
  const profile = { family: 'test', cores: 2 };
  try {
    await fs.mkdir(dir, { recursive: true });
    await fs.mkdir(path.join(root, 'data/product-image-metadata'), { recursive: true });
    await fs.writeFile(path.join(dir, 'request.json'), JSON.stringify({
      profile, standardVersion: 'approved-cable-style-1.1.0', status: 'requesting',
      catalogSource: { sku: 'TEST-1' },
    }));
    await indexHistoricalCableClaims(root, { apply: true });
    expect(await migrateCablePaymentAliases(root, [{ sku: 'TEST-1' }], () => ({ profile, issues: [] })))
      .toEqual({ attempts: 1, unknown: 1, indexedSkus: 1 });
    await fs.unlink(path.join(dir, 'request.json'));
    const request = { root, profile, sku: 'TEST-1', outputDir: path.join(root, 'outputs', 'next') };
    await expect(reserveCableGeneration(request)).resolves.toMatchObject({
      status: 'REQUEST_OUTCOME_UNKNOWN', draftDir: dir,
    });
    await expect(reserveCableGeneration({ ...request, sku: 'NEW-SKU', profile: { ...profile, cores: 3 } })).rejects.toThrow(/rebuild paid aliases/);
    expect((await readCableGenerationClaims(root)).size).toBe(1);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

it('looks up an old correction by its indexed source SHA', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cable-correction-alias-'));
  const dir = path.join(root, 'outputs', 'correction');
  const registry = path.join(root, 'data/cable-approved-results');
  const profile = {
    family: 'vvg', visualizationType: 'SIMPLE', geometry: 'round', cores: 2,
    conductorMaterial: 'copper', conductorConstruction: 'solid', conductorShape: 'circular',
    hasOuterJacket: true, coreColors: ['brown', 'blue'], shield: false, armor: false,
    specialElements: [],
  };
  const revision = { version: 'gallery-correction-1', sourceSha256: 'a'.repeat(64) };
  try {
    await fs.mkdir(dir, { recursive: true });
    await fs.mkdir(path.join(root, 'data/product-image-metadata'), { recursive: true });
    await fs.mkdir(registry, { recursive: true });
    await fs.writeFile(path.join(registry, 'registry.json'), JSON.stringify({
      reviewBySha256: { [revision.sourceSha256]: [] },
    }));
    await fs.writeFile(path.join(dir, 'request.json'), JSON.stringify({
      profile, cutRevision: revision, standardVersion: 'approved-cable-style-1.1.0', status: 'requesting',
    }));
    await indexHistoricalCableClaims(root, { apply: true });
    expect(cableGenerationReservationKey(profile, revision)).not.toBe(cableGenerationClaimKey(profile, revision));
    await migrateCablePaymentAliases(root, [{ sku: 'TEST-1' }], () => ({ profile, issues: [] }));
    const claims = await readCableGenerationClaims(root);
    expect(findCableGenerationClaim(claims, profile, revision, 'TEST-1'))
      .toMatchObject({ status: 'REQUEST_OUTCOME_UNKNOWN', draftDir: dir });
    expect(() => findCableGenerationClaim(claims, profile, { ...revision, sourceSha256: 'b'.repeat(64) }, 'TEST-1'))
      .toThrow(/reconcile the paid attempts/);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

it('finds exact backup copies of a missing response and keeps the paid claim', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cable-claim-recovery-'));
  try {
    const profile = { family: 'test', cores: 3 };
    const draftDir = path.join(root, 'outputs/cable-test/draft');
    const reservation = { root, profile, outputDir: draftDir };
    expect(await reserveCableGeneration(reservation)).toBeNull();
    await fs.mkdir(draftDir, { recursive: true });
    const png = await fs.readFile('assets/cable-style-reference/simple.png');
    const { createHash } = await import('node:crypto');
    const sha256 = createHash('sha256').update(png).digest('hex');
    await fs.writeFile(path.join(draftDir, 'review.json'), JSON.stringify({httpStatus: 200, validation:{sha256}}));
    const backupRelative = 'cable-system/outputs/cable-test/draft/image.png';
    const backup = path.join(root, 'data/backups/archive');
    const copy = path.join(backup, backupRelative);
    await fs.mkdir(path.dirname(copy), { recursive: true });
    await fs.writeFile(copy, png);
    await fs.writeFile(path.join(backup, 'manifest.json'), JSON.stringify({files:[{path: backupRelative, sha256}]}));
    const existing = await reserveCableGeneration(reservation);
    expect(existing.status).toBe('REQUEST_OUTCOME_UNKNOWN');
    const result = await describeCableGenerationClaim(root, existing);
    expect(result.reason).toContain('HTTP 200');
    expect(result.recoveryCopies).toEqual([path.relative(root, copy)]);
    await fs.writeFile(copy, 'wrong bytes');
    expect((await describeCableGenerationClaim(root, existing)).recoveryCopies).toEqual([]);
    expect(await reserveCableGeneration(reservation)).toMatchObject({ key: existing.key });
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

it('keeps an explicitly authorized retry of a refused original request in the same claim chain', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cable-claims-restart-'));
  try {
    const profile = { family: 'test', cores: 3 };
    const outputDir = path.join(root, 'outputs', 'original');
    await reserveCableGeneration({ root, profile, outputDir });
    await fs.mkdir(outputDir, { recursive: true });
    await fs.writeFile(path.join(outputDir, 'review.json'), JSON.stringify({ status: 'FAILED', httpStatus: 403 }));
    const first = findCableGenerationClaim(await readCableGenerationClaims(root), profile);
    const retry = { root, profile, outputDir: path.join(root, 'outputs', 'retry'), retryUnknownClaim: first.key };

    await expect(reserveCableGeneration(retry)).resolves.toBeNull();
    const latest = findCableGenerationClaim(await readCableGenerationClaims(root), profile);
    expect(latest).toMatchObject({ draftDir: retry.outputDir, status: 'REQUEST_OUTCOME_UNKNOWN' });
    expect(latest.key).not.toBe(first.key);
    await expect(reserveCableGeneration(retry)).resolves.toMatchObject({ key: latest.key });
    const revision = { version: 'gallery-correction-1', sourceSha256: 'a'.repeat(64) };
    expect(findCableGenerationClaim(await readCableGenerationClaims(root), profile, revision))
      .toMatchObject({ key: latest.key, historical: true });

    await fs.mkdir(retry.outputDir, { recursive: true });
    await fs.writeFile(path.join(retry.outputDir, 'review.json'), JSON.stringify({
      httpStatus: 200, validation: { sha256: revision.sourceSha256 },
    }));
    expect(findCableGenerationClaim(await readCableGenerationClaims(root), profile, revision)).toBeUndefined();
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
