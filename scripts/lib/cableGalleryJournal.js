import { acquirePriceImportLock } from './importLock.js';
import fs from 'node:fs/promises';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { digest, recordCableStyleReview } from './cableStyleBatch.js';
import { archiveApprovedCableResult } from './cableApprovedResults.js';
import { prepareCableStyleRequest } from './cableImageStyle.js';
import { loadCableReviewDecisions, blocksCableReuse, catalogDecisions, referenceDecisions, appendCableReviewEvent, writeCableReviewRegistry } from './cableReviewPolicy.js';
import { readGalleryPng } from './cableGalleryFiles.js';

const empty = { catalog: null, reference: null, referenceScope: null };
const positive = status => ['PRIMARY', 'ADDITIONAL'].includes(status);
const catalogApproval = status => ['APPROVED', 'WITH_NOTES'].includes(status);
const schema = 'cable-gallery-review-1';
const isSha = value => typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value);

export function exportGalleryReviews(registry) {
  const reviews = registry.reviewBySha256 ?? {};
  return { schema, reviews, checksum: digest(reviews) };
}

export function galleryRevision(item) {
  return digest({ journal: item.journal, durable: item.decision?.decision ?? null,
    scopes: item.scopes, bindings: item.bindings, hold: item.hold });
}

export function validateGalleryHistory(sha, events) {
  if (!isSha(sha) || !Array.isArray(events) || !events.length)
    throw Error('Неверная запись журнала: ' + sha);
  let previous = null;
  for (const event of events) {
    const { hash, ...data } = event;
    const { catalog, reference, referenceScope, visualApproval, manuallyChecked } = event.after ?? {};
    if (hash !== digest(data) || data.sha256 !== sha || data.parent !== (previous?.hash ?? null) ||
        (previous && digest(previous.after) !== digest(data.before)) ||
        ![null, ...catalogDecisions].includes(catalog) || ![null, ...referenceDecisions].includes(reference) ||
        (positive(reference) ? !isSha(referenceScope?.profileHash) ||
          typeof referenceScope?.visualKey !== 'string' || referenceScope.APPROVED_AS_REFERENCE !== true ||
          (referenceScope.preferredRole !== undefined && !['FAMILY_PRIMARY','GEOMETRY_MATCH'].includes(referenceScope.preferredRole)) : referenceScope !== null) ||
        (manuallyChecked !== undefined && typeof manuallyChecked !== 'boolean') ||
        !Number.isFinite(Date.parse(data.at)) || (previous && data.at < previous.at) ||
        (visualApproval !== undefined && (visualApproval?.status !== 'APPROVED' ||
          typeof visualApproval.reason !== 'string' || typeof visualApproval.name !== 'string' ||
          typeof visualApproval.family !== 'string')) ||
        typeof data.note !== 'string' || typeof data.reviewer !== 'string' || !data.reviewer.trim())
      throw Error('Нарушена целостность журнала: ' + sha);
    previous = event;
  }
}

function checkScope(item, state, archiveEntries, { catalog = true, reference = true } = {}) {
  if (catalog && catalogApproval(state.catalog) && !archiveEntries.some(entry => entry.APPROVED_FOR_CATALOG &&
      item.scopes.some(scope => scope.visualKey === entry.visualKey && scope.profileHash === entry.profileHash)))
    throw Error('Допуск в каталог требует утверждённой записи с точным профилем.');
  if (!reference || !positive(state.reference)) return;
  if (item.hold || blocksCableReuse(state.catalog) ||
      (blocksCableReuse(item.durableStatus) && state.supersedes !== digest(item.decision.decision)))
    throw Error('Удержание, отклонение или исправление запрещает положительный референс.');
  const { visualKey, profileHash } = state.referenceScope ?? {};
  const archive = archiveEntries.find(entry => entry.visualKey === visualKey && entry.profileHash === profileHash);
  const scope = item.scopes.find(row => row.visualKey === visualKey && row.profileHash === profileHash);
  if (!archive || !scope)
    throw Error('Для референса нужен утверждённый PNG с подтверждённым visualKey и профилем.');
}

export async function commitGalleryReviews(library, body, { importing = false } = {}) {
  const base = path.join(library.root, 'data/cable-approved-results');
  const file = path.join(base, 'registry.json');
  const lockPath = path.join(base, '.registry.lock');
  const lock = await acquirePriceImportLock(lockPath);
  if (!lock) throw Error('Реестр занят. Повторите сохранение.');
  try {
    const registry = JSON.parse(await fs.readFile(file, 'utf8'));
    const checkOnly = !importing && typeof body.manuallyChecked === 'boolean' &&
      Object.keys(body).every(key => ['manuallyChecked', 'reviewer', 'rows'].includes(key)) &&
      digest(registry) === digest(library.registry);
    const [products, bindings, overrides] = await Promise.all([
      'data/catalog-current/products.json', 'shared/generatedProductImages.json', 'data/priceOverrides.json',
    ].map(relative => fs.readFile(path.join(library.root, relative), 'utf8').then(JSON.parse).catch(error => {
      if (error.code === 'ENOENT' && relative.endsWith('priceOverrides.json')) return null;
      throw error;
    })));
    if (library.catalogRevision !== digest({products, bindings, overrides}))
      throw Error('Данные каталога изменились. Обновите галерею и проверьте совместимость.');
    const durable = new Map((await loadCableReviewDecisions(library.root, registry)).map(row => [row.decision.sha256, row.decision]));
    registry.reviewBySha256 ??= {};
    const changes = [];
    const prepared = [];
    if (importing && (!body || body.schema !== schema || !body.reviews ||
        Array.isArray(body.reviews) || typeof body.reviews !== 'object' || body.checksum !== digest(body.reviews)))
      throw Error('Неверный формат или контрольная сумма JSON.');
    const rows = importing ? Object.keys(body.reviews).map(sha256 => ({ sha256 })) : body.rows;
    if (!Array.isArray(rows) || (!importing && !rows.length) || new Set(rows.map(row => row?.sha256)).size !== rows.length)
      throw Error('Укажите уникальные PNG для сохранения.');
    const reviewer = typeof body.reviewer === 'string' ? body.reviewer.trim().slice(0, 120) : '';
    if (!importing && !reviewer) throw Error('Укажите имя проверяющего.');
    const note = typeof body.note === 'string' ? body.note.trim().slice(0, 2000) : '';
    const errors = [];
      for (const row of rows) {
      const item = library.files.get(row?.sha256);
      try {
        if (!item || item.protected) throw Error('PNG отсутствует в инвентаре или является защищённым эталоном.');
        const keys = new Set(item.scopes.map(scope => scope.visualKey));
        const relevant = source => ({
          head: source.reviewBySha256?.[item.sha256]?.at(-1)?.hash ?? null,
          approvals: [...keys].map(key => source.byVisualKey?.[key]),
          alternative: source.alternativesBySha256?.[item.sha256],
        });
        if (digest(relevant(registry)) !== digest(relevant(library.registry)))
          throw Error('Решение изменилось. Обновите карточку.');
        if (digest(durable.get(item.sha256) ?? null) !== digest(item.decision?.decision ?? null))
          throw Error('История проверки изменилась. Обновите галерею.');
        const events = registry.reviewBySha256[item.sha256] ?? [];
        if (events.length) validateGalleryHistory(item.sha256, events);
        if (importing) {
          const incoming = body.reviews[item.sha256];
          validateGalleryHistory(item.sha256, incoming);
          if (!events.every((event, index) => event.hash === incoming[index]?.hash))
            throw Error('История расходится с текущей или JSON устарел. Откройте карточку и разрешите конфликт вручную.');
          if (events.length === incoming.length) continue;
          await readGalleryPng(library.root, item);
          const after = incoming.at(-1).after;
          if (after.supersedes && (events.at(-1)?.after.supersedes !== after.supersedes) &&
              !item.archived.some(entry => entry.approval.manualGallery && entry.approval.sha256 === item.sha256))
            throw Error('Для восстановления переутверждения нужна подтверждённая архивная запись.');
          if (!blocksCableReuse(after.catalog)) checkScope(item, after, item.archived);
          changes.push([item.sha256, incoming]);
          continue;
        }
        if (row.revision !== galleryRevision(item)) throw Error('Решение изменилось. Обновите карточку.');
        const last = events.at(-1);
        const before = last?.after ?? empty;
        const undoTarget = body.undo ? events.findLast(event => !event.archivedReview) : null;
        let after;
        if (body.undo) {
          if (!undoTarget) throw Error('В журнале галереи пока нет решения для отмены.');
          if (row.expectedHead !== undefined && row.expectedHead !== last.hash)
            throw Error('После утверждения появились новые решения. Отмена остановлена.');
          after = undoTarget.before;
        } else {
          after = { ...before };
          if (body.manuallyChecked !== undefined) {
            if (typeof body.manuallyChecked !== 'boolean') throw Error('Неверная отметка ручной проверки.');
            after.manuallyChecked = body.manuallyChecked;
          }
          if (body.catalog) delete after.visualApproval;
          if (body.catalog && body.catalog !== 'NEEDS_CORRECTION') delete after.correction;
          if (body.correction) {
            const { reason, references } = body.correction;
            if (!['NEEDS_CORRECTION', 'APPROVED'].includes(body.catalog) || typeof reason !== 'string' || !reason.trim() ||
                Object.values(references ?? {}).some(value => !isSha(value)))
              throw Error('Укажите причину исправления и допустимые референсы.');
            const scope = item.scopes.find(scope => scope.visualKey === (row.visualKey ?? item.visualKey));
            const target = row.sku && item.members.has(row.sku) && library.catalog?.get(row.sku);
            if (references?.primary || references?.geometry) {
              const profile = target?.profile ?? scope?.profile;
              if (!profile) throw Error('Для выбора референса нужен технический профиль.');
              await prepareCableStyleRequest(library.root, profile, { referenceChoices: references });
            }
            const current = scope && [...(item.members ?? [])].map(sku => library.catalog?.get(sku))
              .find(entry => entry?.visualKey === scope.visualKey && isDeepStrictEqual(entry.profile, scope.profile));
            after.correction = { reason: reason.trim().slice(0,120),
              ...(target?.profile ? { sku:row.sku, visualKey:target.visualKey, profileHash:digest(target.profile) }
                : scope && { visualKey:scope.visualKey, profileHash:current ? digest(current.profile) : scope.profileHash }), references: {
              ...(references?.primary && { primary:references.primary }),
              ...(references?.geometry && { geometry:references.geometry }),
            } };
          }
          if (body.catalog !== undefined) {
            if (!catalogDecisions.includes(body.catalog)) throw Error('Неизвестное решение по каталогу.');
            after.catalog = body.catalog;
          }
          if (body.reference !== undefined) {
            if (!referenceDecisions.includes(body.reference)) throw Error('Неизвестное решение по референсу.');
            after.reference = body.reference;
            after.referenceScope = null;
            if (positive(after.reference)) {
              const scope = item.scopes.find(scope => scope.visualKey === row.visualKey) ??
                (item.scopes.length === 1 && !row.visualKey ? item.scopes[0] : null);
              if (!scope) throw Error('Выберите подтверждённый visualKey.');
              after.referenceScope = { visualKey: scope.visualKey, profileHash: scope.profileHash, APPROVED_AS_REFERENCE: true,
                ...(body.preferReferenceRole === true && { preferredRole:after.reference === 'PRIMARY' ? 'FAMILY_PRIMARY' : 'GEOMETRY_MATCH' }) };
            }
          }
          if (!body.catalog && !body.reference && body.manuallyChecked === undefined && !note) throw Error('Выберите решение или добавьте комментарий.');
          if (catalogApproval(body.catalog) && (blocksCableReuse(before.catalog) ||
              blocksCableReuse(item.durableStatus) && before.supersedes !== digest(item.decision.decision)) &&
              body.resolve !== true)
            throw Error('Подтвердите снятие действующего отрицательного решения.');
          if (blocksCableReuse(after.catalog) && positive(after.reference)) {
            if (positive(body.reference)) throw Error('Отклонённый PNG или PNG на исправлении не может быть референсом.');
            // Keep both decisions in history. A negative catalog decision blocks runtime use.
          }
        }
        if (item.bindings.length && after.catalog !== before.catalog &&
            (blocksCableReuse(after.catalog) || (body.undo && item.archived.some(entry =>
              entry.APPROVED_FOR_CATALOG && entry.approval.manualGallery) && !catalogApproval(after.catalog))))
          throw Error('PNG используется в каталоге. Сначала восстановите привязки или выполните штатную миграцию.');
        const referenceExplicit = !body.undo && positive(body.reference);
        if (digest(before) === digest(after) && !note && !referenceExplicit) continue;
        await readGalleryPng(library.root, item);
        let entries = item.archived;
        const catalogKey = row.visualKey ?? item.visualKey;
        const needsCatalog = catalogApproval(body.catalog) &&
          !entries.some(entry => entry.APPROVED_FOR_CATALOG && entry.visualKey === catalogKey);
        const needsReference = (positive(body.reference) || catalogApproval(body.catalog)) && positive(after.reference) && !blocksCableReuse(after.catalog) &&
          !entries.some(entry => entry.visualKey === after.referenceScope.visualKey && entry.profileHash === after.referenceScope.profileHash);
        const recertify = catalogApproval(body.catalog) && blocksCableReuse(item.durableStatus) &&
          after.supersedes !== digest(item.decision.decision);
        let staging, verification;
        const archivedApproval = entries.find(entry=>entry.APPROVED_FOR_CATALOG)?.approval;
        if (recertify && archivedApproval) {
          after.supersedes = digest(item.decision.decision);
          verification = archivedApproval;
        }
        if (needsCatalog || needsReference || (recertify && !archivedApproval)) {
          const scope = item.scopes.find(scope => scope.visualKey === (needsCatalog ? catalogKey : after.referenceScope?.visualKey ?? catalogKey));
          const referenceForScope = positive(after.reference) && after.referenceScope?.visualKey === scope?.visualKey;
          const draft = item.groups.find(group => group.group.visualKey === scope?.visualKey &&
            group.group.standardVersion === library.style.version && digest(group.group.profile) === scope.profileHash &&
            !group.dir.startsWith(base + path.sep));
          if (!draft || item.hold) throw Error('Нужен черновик с подтверждённым профилем текущего каталога.');
          const approval = await recordCableStyleReview({ root: library.root, draftDir: draft.dir, verifyOnly: true,
            decision: { sha256: item.sha256, reviewer, note, status: 'APPROVED', checks: row.checks,
              observations: row.observations, archiveOnly: !needsCatalog,
              ...(row.acceptedCatalogChecks && { acceptedCatalogChecks: row.acceptedCatalogChecks }),
              APPROVED_FOR_CATALOG: needsCatalog, APPROVED_AS_REFERENCE: referenceForScope, manualGallery: true,
              ownerVisualApproval: needsCatalog && !referenceForScope && catalogApproval(body.catalog) &&
                row.checks === undefined && row.observations === undefined } });
          if (recertify) {
            after.supersedes = digest(item.decision.decision);
            verification = approval;
          }
          if (needsCatalog || needsReference) {
            const group = { ...draft.group, draftKey:draft.group.draftKey ??
              digest({ visualKey:scope.visualKey, standard:draft.group.standardVersion, sha256:item.sha256 }) };
            staging = { root: library.root, draftDir: draft.dir, group, approval };
            entries = [...entries, { visualKey: scope.visualKey, profileHash: scope.profileHash,
              APPROVED_FOR_CATALOG: needsCatalog, approval }];
          }
        }
        if (!blocksCableReuse(after.catalog)) checkScope(item, after, entries, {
          catalog: catalogApproval(body.catalog) || Boolean(body.undo),
          reference: positive(after.reference) && (positive(body.reference) || catalogApproval(body.catalog) || Boolean(body.undo)),
        });
        if (staging) {
          prepared.push(staging);
        }
        const event = { sha256: item.sha256, parent: last?.hash ?? null, before, after, reviewer, note,
          at: new Date(Math.max(Date.now(), Date.parse(last?.at) || 0)).toISOString(),
          legacyRevision: item.legacyRevision, ...(body.resolve === true && { resolved: true }),
          effectiveBefore: { catalog: before.catalog ?? item.legacyCatalog,
            reference: before.reference ?? item.legacyReference },
          effectiveAfter: { catalog: after.catalog ?? item.legacyCatalog,
            reference: after.reference ?? item.legacyReference },
          ...(verification && { verification }), ...(referenceExplicit && { referenceExplicit }),
          ...(undoTarget && { undoOf: undoTarget.hash }) };
        changes.push([item.sha256, event]);
      } catch (error) {
        errors.push((item?.name ?? row?.sha256 ?? 'PNG') + ' · ' + error.message);
      }
    }
    if (errors.length) throw Error(errors.join('\n'));
    if (!changes.length) return 0;
    for (const approval of prepared) await archiveApprovedCableResult({ ...approval, stagedRegistry: registry });
    for (const [sha, events] of changes) {
      if (importing) registry.reviewBySha256[sha] = events;
      else appendCableReviewEvent(registry, events);
    }
    await writeCableReviewRegistry(file, registry);
    if (checkOnly) {
      library.registry = registry;
      for (const [sha, event] of changes) {
        const item = library.files.get(sha);
        item.journal = registry.reviewBySha256[sha];
        Object.assign(item.summary, {
          manuallyChecked: event.after.manuallyChecked,
          reviewRevision: galleryRevision(item),
          journalHead: event.hash,
        });
      }
    }
    return changes.length;
  } finally {
    await lock();
  }
}
