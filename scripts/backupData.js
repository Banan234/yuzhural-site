// Файл создаёт и проверяет резервные копии runtime-данных каталога и чата.

import { createHash } from 'crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { constants, promises as fs } from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

import { commitArtifactBatch } from './lib/artifactTransaction.js';
import { acquirePriceImportLock } from './lib/importLock.js';
import { rebuildCatalogImagePages } from './lib/rebuildCatalogImagePages.js';

const copyOnWrite = promisify(execFile);
const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(scriptDir, '..');
const DEFAULT_BACKUP_RELATIVE_DIR = path.join('data', 'backups');
const DEFAULT_RETENTION = 14;

export const BACKUP_FILES = Object.freeze([
  'price.xls',
  'products.json',
  'productRegistry.json',
  'import-history.json',
  'import-report.json',
  'import-report.html',
  'chat-store.json',
  'forms-outbox',
  'form-receipts',
  'admin',
  '.price-source-state.json',
  '.import-notification-state.json',
  'import-mail-outbox',
  'priceOverrides.json',
  'public',
]);

export const BACKUP_PUBLIC_ARTIFACTS = 'public';

const CABLE_HISTORY = path.join('product-image-metadata', 'historical-generation-claims.json');
const CABLE_RESERVATIONS = path.join('product-image-metadata', 'generation-claims');
const CABLE_REGISTRY_LOCK = path.join('cable-system', 'data', 'cable-approved-results', '.registry.lock');
const isReservation = name => /^[a-f0-9]{64}\.json$/u.test(name);
const isCableClaim = relative => relative === CABLE_HISTORY ||
  (path.dirname(relative) === CABLE_RESERVATIONS && isReservation(path.basename(relative)));

const cableProjectPaths = [
  'data/cable-approved-results',
  'data/product-image-metadata/review-decisions',
  'data/product-image-metadata/production-v1',
  'public/product-images/generated',
  'shared/generatedProductImages.json',
  'shared/responsiveImageManifest.json',
  'shared/designationKnowledgeBase.json',
  'assets/cable-style-reference',
  'cable-image-style.json',
  'data/familyVisualRules.json',
  'data/catalogOverrides.json',
  'shared/rejectedProductImages.json',
  'outputs/cable-sku-drafts',
];
const isCableProjectFile = relative => cableProjectPaths.some(name =>
  relative === name || relative.startsWith(name + path.sep)) ||
  /^data\/cable[\w-]*\.json$/u.test(relative) ||
  /^outputs\/[^/]+(?:\/[^/]+)*\/(?:image\.png|(?:approval|group|request|review|binding-transaction)\.json)$/u.test(relative);

function parseRetention(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0
    ? Math.min(Math.floor(parsed), 365)
    : DEFAULT_RETENTION;
}

function resolvePath(projectPath, value, fallback) {
  const candidate = value || fallback;
  return path.isAbsolute(candidate)
    ? candidate
    : path.join(projectPath, candidate);
}

function isSafeRelativePath(value) {
  const normalized = path.normalize(String(value || ''));
  return Boolean(
    normalized &&
    !path.isAbsolute(normalized) &&
    normalized !== '..' &&
    !normalized.startsWith(`..${path.sep}`)
  );
}

async function exists(target) {
  try {
    await fs.lstat(target);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

async function hashFile(filePath) {
  const contents = await fs.readFile(filePath);
  return createHash('sha256').update(contents).digest('hex');
}

async function collectFiles(source, relative = '') {
  const stat = await fs.lstat(source);
  if (stat.isSymbolicLink() || (!stat.isFile() && !stat.isDirectory())) {
    throw new Error(`Недопустимый тип файла backup: ${source}`);
  }
  if (stat.isFile()) {
    return [{ source, relative }];
  }

  const entries = await fs.readdir(source, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const childRelative = relative
      ? path.join(relative, entry.name)
      : entry.name;
    if (childRelative === CABLE_REGISTRY_LOCK) continue;
    files.push(
      ...(await collectFiles(path.join(source, entry.name), childRelative))
    );
  }
  return files;
}

async function copyEntry(source, target) {
  const stat = await fs.lstat(source);
  if (stat.isSymbolicLink() || (!stat.isFile() && !stat.isDirectory())) {
    throw new Error(`Недопустимый тип файла backup: ${source}`);
  }
  if (stat.isDirectory()) {
    await fs.mkdir(target, { recursive: true });
    const entries = await fs.readdir(source, { withFileTypes: true });
    for (const entry of entries) {
      await copyEntry(
        path.join(source, entry.name),
        path.join(target, entry.name)
      );
    }
    return;
  }

  await fs.mkdir(path.dirname(target), { recursive: true });
  // Node's COPYFILE_FICLONE is unavailable on macOS. Native cp can clone
  // on APFS and falls back to copying on volumes without clone support.
  if (process.platform === 'darwin') await copyOnWrite('/bin/cp', ['-c', source, target]);
  else await fs.copyFile(source, target, constants.COPYFILE_FICLONE);
}

async function writeJson(filePath, value) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

export function getBackupConfig({
  env = process.env,
  projectPath = projectRoot,
} = {}) {
  return {
    projectPath,
    backupDir: resolvePath(
      projectPath,
      String(env.BACKUP_DIR || '').trim(),
      DEFAULT_BACKUP_RELATIVE_DIR
    ),
    retention: parseRetention(env.BACKUP_RETENTION),
    includePublicArtifacts:
      String(env.BACKUP_INCLUDE_PUBLIC || '')
        .trim()
        .toLowerCase() === 'true',
  };
}

export async function createBackup(options = {}) {
  const projectPath = options.projectPath || projectRoot;
  const release = options.lockAlreadyHeld
    ? null
    : await acquirePriceImportLock(
        path.join(projectPath, 'data', '.price-import.lock')
      );
  if (!options.lockAlreadyHeld && !release)
    throw new Error('Импорт/backup/restore уже выполняется.');
  try {
    return await createBackupUnlocked(options);
  } finally {
    if (release) await release();
  }
}

async function createBackupUnlocked({
  env = process.env,
  projectPath = projectRoot,
  now = new Date(),
  backupId,
} = {}) {
  const config = getBackupConfig({ env, projectPath });
  const id =
    backupId ||
    `${now
      .toISOString()
      .replace(/[-:]/g, '')
      .replace(/\.\d{3}Z$/, '')}-${process.pid}`;
  if (!/^[a-zA-Z0-9_-]+$/.test(id)) throw new Error('Некорректный id backup.');
  const backupPath = path.join(config.backupDir, id);
  if (await exists(backupPath)) {
    throw new Error(`Резервная копия уже существует: ${backupPath}`);
  }

  const manifest = {
    version: 2,
    id,
    createdAt: now.toISOString(),
    files: [],
    missing: [],
  };

  await fs.mkdir(backupPath, { recursive: true, mode: 0o700 });
  try {
    const backupPngs = new Map();
    for (const backup of (await listBackups({ env, projectPath })).reverse()) {
      for (const file of backup.files) {
        if (file.path.startsWith('cable-system/') && /[.]png$/i.test(file.path))
          backupPngs.set(file.sha256, path.join(backup.backupPath, file.path));
      }
    }
    const filesToBackup = config.includePublicArtifacts
      ? BACKUP_FILES
      : BACKUP_FILES.filter((relative) => relative !== BACKUP_PUBLIC_ARTIFACTS);

    const sources = filesToBackup.map((relative) => ({
      relative,
      source: path.join(projectPath, 'data', relative),
    }));
    const data = path.join(projectPath, 'data');
    const reservations = await fs.readdir(path.join(data, CABLE_RESERVATIONS)).catch(error => {
      if (error.code === 'ENOENT') return [];
      throw error;
    });
    for (const relative of [CABLE_HISTORY, ...reservations.filter(isReservation)
      .map(name => path.join(CABLE_RESERVATIONS, name))])
      sources.push({ relative, source: path.join(data, relative) });
    const configFiles = (await fs.readdir(data)).filter(name => /^cable[\w-]*\.json$/u.test(name));
    for (const relative of [...cableProjectPaths, ...configFiles.map(name => path.join('data', name))])
      sources.push({ relative: path.join('cable-system', relative), source: path.join(projectPath, relative) });
    const indexed = await fs.readFile(path.join(data, CABLE_HISTORY), 'utf8').then(JSON.parse).catch(error => {
      if (error.code === 'ENOENT') return { claims: [] };
      throw error;
    });
    const claims = await Promise.all(reservations.filter(isReservation).map(name =>
      fs.readFile(path.join(data, CABLE_RESERVATIONS, name), 'utf8').then(JSON.parse)));
    for (const dir of new Set([...claims, ...indexed.claims].map(claim => claim.outputDir))) {
      if (typeof dir !== 'string' || !isSafeRelativePath(dir) || path.normalize(dir) !== dir ||
          !dir.startsWith('outputs/') || (dir === 'outputs/cable-sku-drafts' || dir.startsWith('outputs/cable-sku-drafts/'))) continue;
      for (const name of ['image.png', 'request.json', 'group.json', 'approval.json', 'review.json', 'binding-transaction.json']) {
        const relative = path.join(dir, name);
        sources.push({ relative: path.join('cable-system', relative), source: path.join(projectPath, relative) });
      }
    }
    const active = path.join(projectPath, 'data', 'catalog-current');
    const activeStat = await fs.lstat(active).catch((error) => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
    if (activeStat) {
      // Resolve once: the release is immutable and protected against importer pruning by the shared lock.
      sources.push({
        relative: 'catalog-release',
        source: await fs.realpath(active),
      });
      manifest.catalogRelease = 'catalog-release';
    }
    for (const { relative, source } of sources) {
      if (!(await exists(source))) {
        manifest.missing.push(relative);
        continue;
      }

      if (relative.startsWith('cable-system/') &&
          await fs.realpath(source) !== path.join(await fs.realpath(projectPath), relative.slice('cable-system/'.length)))
        throw Error('Недопустимый путь источника кабельного backup: ' + source);
      const entries = await collectFiles(source, relative);
      for (const entry of entries) {
        const target = path.join(backupPath, entry.relative);
        // Backup PNGs are immutable. Restore copies them to independent files.
        let linked = false;
        if (entry.relative.startsWith('cable-system/') && /[.]png$/i.test(entry.relative)) {
          const sha = await hashFile(entry.source);
          const previous = backupPngs.get(sha);
          if (previous && await fs.lstat(previous).then(stat => stat.isFile(), () => false)
              && await hashFile(previous).catch(() => null) === sha) {
            await fs.mkdir(path.dirname(target), { recursive: true });
            linked = await fs.link(previous, target).then(() => true, () => false);
          }
          if (!linked) await copyEntry(entry.source, target);
          backupPngs.set(sha, target);
        } else {
          await copyEntry(entry.source, target);
        }
        manifest.files.push({
          path: entry.relative,
          bytes: (await fs.stat(target)).size,
          sha256: await hashFile(target),
        });
      }
    }

    manifest.files.sort((left, right) => left.path.localeCompare(right.path));
    manifest.missing.sort();
    await writeJson(path.join(backupPath, 'manifest.json'), manifest);
    const verification = await verifyBackup(backupPath);
    if (!verification.ok) throw new Error(verification.errors.join('\n'));
    await pruneBackups(config.backupDir, config.retention, { keep: id });
    return { ...manifest, backupPath };
  } catch (error) {
    await fs.rm(backupPath, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
}

export async function readBackupManifest(backupPath) {
  const raw = await fs.readFile(path.join(backupPath, 'manifest.json'), 'utf8');
  const manifest = JSON.parse(raw);
  if (
    !manifest ||
    ![1, 2].includes(manifest.version) ||
    !Array.isArray(manifest.files)
  ) {
    throw new Error(`Некорректный manifest резервной копии: ${backupPath}`);
  }
  const seen = new Set();
  if (
    manifest.catalogRelease != null &&
    (manifest.version !== 2 || manifest.catalogRelease !== 'catalog-release')
  )
    throw new Error('Некорректный catalogRelease.');
  for (const entry of manifest.files) {
    const root = String(entry?.path || '').split(path.sep)[0];
    if (
      !entry ||
      !isSafeRelativePath(entry.path) ||
      path.normalize(entry.path) !== entry.path ||
      entry.path.split(path.sep).includes('..') ||
      seen.has(entry.path) ||
      !(
        BACKUP_FILES.includes(root) || isCableClaim(entry.path) ||
        (root === 'cable-system' && isCableProjectFile(entry.path.slice('cable-system/'.length))) ||
        (root === 'catalog-release' && manifest.catalogRelease)
      )
    ) {
      throw new Error(`Опасный путь в manifest резервной копии: ${backupPath}`);
    }
    seen.add(entry.path);
  }
  if (manifest.catalogRelease && !seen.has('catalog-release/products.json'))
    throw new Error('В backup отсутствует products.json активного выпуска.');
  return manifest;
}

export async function verifyBackup(backupPath) {
  const manifest = await readBackupManifest(backupPath);
  const errors = [];
  for (const entry of manifest.files) {
    const filePath = path.join(backupPath, entry.path);
    try {
      const real = await fs.realpath(filePath);
      const root = await fs.realpath(backupPath);
      if (!real.startsWith(root + path.sep)) throw new Error('Путь вне backup');
      const stat = await fs.lstat(filePath);
      if (!stat.isFile()) throw new Error('Необычный файл');
      if (stat.size !== entry.bytes) {
        errors.push(`${entry.path}: размер изменился`);
        continue;
      }
      const actualHash = await hashFile(filePath);
      if (actualHash !== entry.sha256) {
        errors.push(`${entry.path}: SHA-256 не совпадает`);
      }
    } catch {
      errors.push(`${entry.path}: файл отсутствует`);
    }
  }

  if (manifest.catalogRelease && errors.length === 0) {
    try {
      if (
        !Array.isArray(
          JSON.parse(
            await fs.readFile(
              path.join(backupPath, 'catalog-release/products.json'),
              'utf8'
            )
          )
        )
      )
        throw new Error();
    } catch {
      errors.push('catalog-release/products.json: требуется JSON-массив');
    }
  }
  return {
    ok: errors.length === 0,
    backupPath,
    id: manifest.id,
    files: manifest.files.length,
    errors,
  };
}

export async function restoreBackup(
  backupPath,
  { projectPath = projectRoot, apply = false } = {}
) {
  const data = path.join(projectPath, 'data');
  const release = apply
    ? await acquirePriceImportLock(path.join(data, '.price-import.lock'))
    : null;
  if (apply && !release)
    throw new Error('Импорт/backup/restore уже выполняется.');
  let stage;
  try {
    const verification = await verifyBackup(backupPath);
    if (!verification.ok)
      throw new Error(
        `Резервная копия повреждена:\n${verification.errors.join('\n')}`
      );
    const manifest = await readBackupManifest(backupPath);
    const active = path.join(data, 'catalog-current');
    const current = await fs.lstat(active).catch((error) => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
    if (current && !manifest.catalogRelease)
      throw new Error(
        'Legacy backup не содержит активный выпуск: restore запрещён.'
      );
    if (manifest.catalogRelease && current && !current.isSymbolicLink())
      throw new Error(
        'catalog-current должен отсутствовать или быть symlink; остановите сервис и перенесите прежний каталог вручную.'
      );
    if (!apply) return { ...verification, applied: false };
    stage = await fs.mkdtemp(path.join(data, '.restore-'));
    // Only listed, verified files are copied; no unlisted payload is installed.
    for (const entry of manifest.files) {
      const target = path.join(stage, entry.path);
      await copyEntry(path.join(backupPath, entry.path), target);
      if (
        (await fs.stat(target)).size !== entry.bytes ||
        (await hashFile(target)) !== entry.sha256
      )
        throw new Error(`Backup изменился: ${entry.path}`);
    }
    if (manifest.catalogRelease) {
      for (const [source, target] of [
        ['products.json', 'products.json'],
        ['productRegistry.json', 'productRegistry.json'],
        ['public/price.xls', 'price.xls'],
      ]) {
        const from = path.join(stage, 'catalog-release', source);
        if (await exists(from)) {
          await fs.rm(path.join(stage, target), { force: true });
          await copyEntry(from, path.join(stage, target));
        }
      }
    }
    const cableArtifacts = [];
    const project = await fs.realpath(projectPath);
    const cablePrefix = 'cable-system' + path.sep;
    const policyFiles = ['shared/generatedProductImages.json', 'data/cable-approved-results/registry.json'];
    const policy = policyFiles.every(name => manifest.files.some(entry => entry.path === cablePrefix + name))
      ? Object.fromEntries(await Promise.all(policyFiles.map(async (name, i) => [
        ['manifest', 'registry'][i], JSON.parse(await fs.readFile(path.join(stage, cablePrefix, name), 'utf8')),
      ]))) : undefined;
    const stagedRelease = manifest.catalogRelease ? path.join(stage, 'catalog-release') : stage;
    const normalized = new Set();
    if (policy?.registry && policy.registry.reviewJournalVersion !== 2) {
      const { normalizeCableReviewRegistry } = await import('./lib/cableReviewPolicy.js');
      if (await normalizeCableReviewRegistry(path.join(stage, cablePrefix), policy.registry)) {
        const file = path.join(stage, cablePrefix, policyFiles[1]);
        await fs.writeFile(file, JSON.stringify(policy.registry, null, 2) + '\n');
        normalized.add(file);
      }
    }
    if (policy?.manifest && policy.manifest.displayVersion !== 1 && manifest.catalogRelease) {
      const { normalizeCableDisplayBindings } = await import('./migrateCableDisplayBindings.js');
      const result = await normalizeCableDisplayBindings({
        products: JSON.parse(await fs.readFile(path.join(stagedRelease, 'products.json'), 'utf8')),
        mapping: policy.manifest, registry: policy.registry,
        publicDir: path.join(stage, cablePrefix, 'public'),
      });
      if (result.migrated) {
        policy.manifest = result.mapping;
        const file = path.join(stage, cablePrefix, policyFiles[0]);
        await fs.writeFile(file, JSON.stringify(result.mapping, null, 2) + '\n');
        normalized.add(file);
      }
    }
    for (const entry of manifest.files.filter(entry => entry.path.startsWith(cablePrefix))) {
      if (entry.path === CABLE_REGISTRY_LOCK) continue;
      const targetPath = path.join(project, entry.path.slice(cablePrefix.length));
      let parent = path.dirname(targetPath);
      while (!(await exists(parent))) parent = path.dirname(parent);
      if (await fs.realpath(parent) !== parent)
        throw Error('Недопустимый путь восстановления кабелей: ' + parent);
      if (await exists(targetPath)) {
        if (!(await fs.lstat(targetPath)).isFile() || await hashFile(targetPath) !== (normalized.has(path.join(stage, entry.path)) ? await hashFile(path.join(stage, entry.path)) : entry.sha256))
          throw Error('Действующий файл кабельной системы отличается от backup: ' + targetPath);
        continue;
      }
      cableArtifacts.push({ stagedPath: path.join(stage, entry.path), targetPath, exclusive: true });
    }
    await rebuildCatalogImagePages({
      projectRoot: projectPath,
      policy,
      productsPath: path.join(stagedRelease, 'products.json'),
      publicDir: path.join(stagedRelease, 'public'),
      overridesPath: path.join(await exists(path.join(stage, 'priceOverrides.json')) ? stage : data, 'priceOverrides.json'),
    });
    // Reservations are write-once. Keep attempts made after this backup and
    // install missing keys exclusively, just as the generator reserves a key.
    const dataRoot = await fs.realpath(data);
    const stagedHistory = path.join(stage, CABLE_HISTORY);
    let restoredHistoryHash;
    if (policy?.registry && manifest.catalogRelease && await exists(stagedHistory)) {
      const history = JSON.parse(await fs.readFile(stagedHistory, 'utf8'));
      if (!history.aliases?.revisionSources && (history.claims?.length || history.aliases)) {
        const [{ migrateCablePaymentAliases }, { loadCableApprovalProfiles }, { readCableCatalogProfile }] =
          await Promise.all([
            import('./lib/cableGenerationClaims.js'),
            import('./lib/cableApprovedResults.js'),
            import('./lib/cableCatalogProfile.js'),
          ]);
        const cableRoot = path.join(stage, cablePrefix);
        for (const { path: relative } of manifest.files.filter(entry => isCableClaim(entry.path)))
          await copyEntry(path.join(stage, relative), path.join(cableRoot, 'data', relative));
        const products = JSON.parse(await fs.readFile(path.join(stagedRelease, 'products.json'), 'utf8'));
        const { profiles } = await loadCableApprovalProfiles(cableRoot, policy.registry);
        await migrateCablePaymentAliases(cableRoot, products, readCableCatalogProfile, profiles,
          { registry: policy.registry, destination: stagedHistory });
        restoredHistoryHash = await hashFile(stagedHistory);
      }
    }
    for (const { path: relative, sha256 } of manifest.files.filter(entry => isCableClaim(entry.path))) {
      const destination = path.join(dataRoot, relative);
      const parent = path.dirname(destination);
      await fs.mkdir(parent, { recursive: true });
      if (await fs.realpath(parent) !== parent)
        throw new Error(`Недопустимый путь журнала запросов: ${parent}`);
      await fs.link(path.join(stage, relative), destination).catch(async error => {
        if (error.code !== 'EEXIST') throw error;
        if (!(await fs.lstat(destination)).isFile())
          throw new Error(`Недопустимый файл журнала запросов: ${destination}`);
        if (relative === CABLE_HISTORY && await hashFile(destination) !== (restoredHistoryHash ?? sha256))
          throw new Error('История запросов кабелей в backup отличается от действующего индекса.');
      });
    }
    const roots = (await fs.readdir(stage)).filter(
      (name) => name !== 'catalog-release' && name !== 'product-image-metadata' && name !== 'cable-system'
    );
    const artifacts = roots.map((name) => ({
      stagedPath: path.join(stage, name),
      targetPath: path.join(data, name),
    }));
    if (manifest.catalogRelease)
      artifacts.push({
        stagedPath: path.join(stage, 'catalog-release'),
        targetPath: active,
        atomicDirectory: true,
      });
    await commitArtifactBatch([...cableArtifacts, ...artifacts]);
    return {
      ...verification,
      applied: true,
      catalogRestored: Boolean(manifest.catalogRelease),
      restored: manifest.files.map((entry) => entry.path),
    };
  } finally {
    try {
      if (stage) await fs.rm(stage, { recursive: true, force: true });
    } finally {
      if (release) await release();
    }
  }
}

export async function listBackups({
  env = process.env,
  projectPath = projectRoot,
} = {}) {
  const { backupDir } = getBackupConfig({ env, projectPath });
  if (!(await exists(backupDir))) return [];
  const entries = await fs.readdir(backupDir, { withFileTypes: true });
  const result = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const backupPath = path.join(backupDir, entry.name);
    try {
      const manifest = await readBackupManifest(backupPath);
      result.push({ ...manifest, backupPath });
    } catch {
      // Игнорируем незавершённые/чужие директории — verify явно покажет проблему.
    }
  }
  return result.sort((left, right) =>
    right.createdAt.localeCompare(left.createdAt)
  );
}

async function pruneBackups(backupDir, retention, { keep } = {}) {
  if (!(await exists(backupDir))) return;
  const backups = await listBackups({ env: { BACKUP_DIR: backupDir } });
  if (backups.length <= retention) return;
  const newest = backups.find(backup => backup.id === keep) ?? backups[0];
  const recent = [newest, ...backups.filter(backup => backup !== newest)];
  const retained = new Set(recent.slice(0, retention === 3 ? 2 : retention));
  if (retention === 3) {
    const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Yekaterinburg", year: "numeric", month: "2-digit", day: "2-digit" });
    const currentDay = day.format(new Date(newest.createdAt));
    const older = recent.slice(2);
    retained.add(older.find(backup => day.format(new Date(backup.createdAt)) !== currentDay) ?? older.at(-1));
  }
  for (const backup of backups) {
    if (retained.has(backup)) continue;
    await fs.rm(backup.backupPath, { recursive: true, force: true });
  }
}

function usage() {
  return [
    'Usage: node scripts/backupData.js <create|list|verify|restore> [backup-id] [--apply]',
    '',
    'Environment: BACKUP_DIR, BACKUP_RETENTION (default 14)',
  ].join('\n');
}

async function main(argv = process.argv.slice(2)) {
  const [command, id] = argv.filter((arg) => !arg.startsWith('--'));
  const apply = argv.includes('--apply');
  const config = getBackupConfig();

  if (command === 'create') {
    const result = await createBackup();
    console.log(`Резервная копия создана: ${result.backupPath}`);
    console.log(
      `Файлов: ${result.files.length}, отсутствуют: ${result.missing.length}`
    );
    return;
  }

  if (command === 'list') {
    for (const backup of await listBackups()) {
      console.log(
        `${backup.id}\t${backup.files.length} файлов\t${backup.backupPath}`
      );
    }
    return;
  }

  if (command === 'verify' || command === 'restore') {
    if (!id) throw new Error('Укажи id резервной копии.');
    const backupPath = path.join(config.backupDir, id);
    const result =
      command === 'verify'
        ? await verifyBackup(backupPath)
        : await restoreBackup(backupPath, { apply });
    console.log(JSON.stringify(result, null, 2));
    if (!result.ok) process.exitCode = 1;
    return;
  }

  console.log(usage());
  process.exitCode = 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  main().catch((error) => {
    console.error(`Ошибка резервного копирования: ${error.message}`);
    process.exitCode = 1;
  });
}
