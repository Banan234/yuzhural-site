const byId = id => document.getElementById(id);
const token = document.querySelector('[name=write-token]').content;
const escape = value => String(value ?? '').replace(/[&<>"']/gu, char =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const pretty = value => escape(JSON.stringify(value, null, 2));
const catalog = {
  APPROVED: 'Использовать в каталоге',
  NEEDS_CORRECTION: 'Требует исправления', REJECTED: 'Отклонить', UNDECIDED: 'Пока не решил',
};
const reference = {
  PRIMARY: 'Утвердить как основной референс', ADDITIONAL: 'Разрешить как дополнительный референс',
  DENIED: 'Запретить использовать как референс', UNDECIDED: 'Пока не решил',
};
const origins = {
  generated: 'Генерация', style: 'Защищённый эталон', 'catalog-photo': 'Фото из каталога',
  manual: 'Ручное назначение', 'review-artifact': 'Материал проверки', unknown: 'Неизвестно',
};
const statsLabels = {
  uniquePng: 'Уникальных PNG', approved: 'Допуск в каталог', primary: 'Основные референсы',
  additional: 'Дополнительные референсы', catalogOnly: 'Только для каталога',
  correction: 'На исправление', rejected: 'Отклонены', pending: 'Ожидают решения',
  archived: 'Архив без привязок', activeSku: 'SKU с изображениями',
  conflicts: 'Конфликты', unknown: 'Без подтверждённого профиля', duplicates: 'PNG с копиями',
};
const statusText = {
  APPROVED: 'Утверждён', WITH_NOTES: 'Допустим с замечаниями', NEEDS_CORRECTION: 'На исправлении',
  REJECTED: 'Отклонён', UNDECIDED: 'Ожидает решения', PENDING: 'Ожидает решения',
  ARCHIVED: 'Архив', PROTECTED: 'Защищённый эталон',
};
const referenceText = {
  PRIMARY: 'Основной референс', ADDITIONAL: 'Дополнительный референс',
  DENIED: 'Референс запрещён', UNDECIDED: 'Решение по референсу открыто', PROTECTED: 'Стилевой эталон',
};
function permissionLabel(item) {
  if (item.protected) return 'Защищённый эталон';
  if (['REJECTED','NEEDS_CORRECTION'].includes(item.catalogStatus)) return statusText[item.catalogStatus];
  const allowed = ['APPROVED','WITH_NOTES'].includes(item.catalogStatus);
  if (allowed && item.placementError) return 'Утверждён для каталога · ' + item.placementError;
  if (allowed && item.referenceAllowed) return 'Утверждён для каталога и как референс';
  if (allowed) return 'Утверждён для каталога';
  if (item.referenceAllowed) return 'Утверждён как референс';
  return 'Ожидает проверки';
}
const pageSize = 18;
const dialog = byId('detail');
const content = byId('contents');
const selection = new Set();
let state = { items: [], stats: {} };
let found = [];
let shownItems = [];
let page = 0;
let navigation = [];
let detailRequest = 0;
let busy = false;
let focusTarget;
let fileToImport;
let generating = false;
let groupRequest = 0;
const viewControls = ['q', 'status', 'reference', 'family', 'cores', 'origin', 'bindings', 'view', 'background'];
let viewStorageKey;

function restoreView(archive) {
  if (viewStorageKey) return;
  viewStorageKey = 'cable-gallery-view:' + (archive ? 'archive' : 'work');
  try {
    const saved = JSON.parse(sessionStorage.getItem(viewStorageKey));
    if (!saved) return;
    if (Number.isInteger(saved.page) && saved.page >= 0) page = saved.page;
    for (const id of viewControls) {
      const control = byId(id);
      const value = saved.filters?.[id];
      if (typeof value === 'string' && (!control.options ||
          Array.from(control.options).some(option => option.value === value))) control.value = value;
    }
  } catch {}
}

function saveView() {
  if (!viewStorageKey) return;
  try {
    sessionStorage.setItem(viewStorageKey, JSON.stringify({
      page,
      filters: Object.fromEntries(viewControls.map(id => [id, byId(id).value])),
    }));
  } catch {}
}

const options = (labels, blank) => '<option value="">' + blank + '</option>' +
  Object.entries(labels).map(([value, text]) => '<option value="' + escape(value) + '">' + escape(text) + '</option>').join('');
byId('status').innerHTML = options({ ...statusText }, 'Все');
byId('reference').innerHTML = options(referenceText, 'Все');
byId('origin').innerHTML = options(origins, 'Все');

async function request(url, body) {
  const response = await fetch(url, body === undefined ? {} : {
    method: 'POST',
    keepalive: typeof body.manuallyChecked === 'boolean',
    headers: { 'Content-Type': 'application/json', 'X-Gallery-Token': token },
    body: JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok) throw Object.assign(Error(result.error), { code: result.code });
  return result;
}

function load(data) {
  state = data;
  const workLabels = { total: 'SKU в каталоге', approved: 'С утверждённым PNG',
    missing: 'Без изображения', pending: 'PNG на проверке' };
  const totals = data.archive ? { ...data.stats, activeSku: data.stats.coveredSku + data.stats.photoSku } : data.work;
  byId('stats').innerHTML = Object.entries(data.archive ? statsLabels : workLabels).map(([key, label]) =>
    '<li><strong>' + Number(totals[key]).toLocaleString('ru') + '</strong>' + escape(label) + '</li>').join('') +
    (data.archive ? '' : Object.entries(data.work.statuses).map(([status, count]) =>
      '<li><strong>' + count.toLocaleString('ru') + '</strong>' + escape(status) + '</li>').join(''));
  const groupPicker = byId('work-group');
  const selectedGroup = groupPicker.value;
  byId('work').hidden = Boolean(data.archive);
  groupPicker.replaceChildren(new Option('Выберите группу', ''), ...data.work.groups.map(group =>
    new Option(group.name + ' · ' + group.sku + ' · ' + group.count + ' SKU' +
      (group.status ? ' · ' + group.status : ''), group.sku)));
  groupPicker.value = data.work.groups.some(group => group.sku === selectedGroup) ? selectedGroup : '';
  groupPicker.disabled = !data.work.groups.length || generating;
  byId('generate').disabled = true;
  if (!generating) void previewGroup();
  const families = [...new Set(data.items.flatMap(item => item.families))].sort((a, b) => a.localeCompare(b, 'ru'));
  const family = byId('family');
  const previous = family.value;
  family.replaceChildren(new Option('Все', ''), ...families.map(name => new Option(name, name)));
  family.value = families.includes(previous) ? previous : '';
  const cores = byId('cores');
  const selectedCores = cores.value;
  const counts = [...new Set(data.items.map(item => item.cores))]
    .filter(count => Number.isInteger(count) && count > 0).sort((a, b) => a - b);
  cores.replaceChildren(new Option('Все', ''), ...counts.map(count => new Option(count, count)));
  if (counts.includes(Number(selectedCores))) cores.value = selectedCores;
  restoreView(data.archive);
  const ids = new Set(data.items.map(item => item.sha256));
  for (const sha of selection) if (!ids.has(sha)) selection.delete(sha);
  render();
}

const generationStatus = {
  DEFERRED_OPTICAL: 'Оптоволокно отложено для отдельной работы.',
  READY_GENERATE: 'Можно создать PNG.',
  READY_REUSE: 'Есть утверждённый совместимый PNG.',
  NEEDS_TECHNICAL_DATA: 'Нужно уточнить конструкцию.',
  PAID_ATTEMPT_PENDING: 'Сверьте прежнюю попытку.',
  PROTECTED: 'У SKU есть действующее изображение или защищённое назначение.',
  PREPARED_NOT_SENT: 'Можно создать PNG.',
  NEEDS_REVIEW: 'PNG готов к ручной проверке.',
  APPROVED_DRAFT_NOT_PUBLISHED: 'Есть утверждённый совместимый PNG.',
  MULTIPLE_APPROVED_IMAGES: 'Подходит несколько утверждённых PNG. Выберите изображение в галерее.',
  EXISTING_STANDARD_APPROVED: 'У SKU уже есть утверждённое изображение.',
  PENDING_REVIEW: 'Предыдущий PNG ожидает ручной проверки.',
  REQUEST_OUTCOME_UNKNOWN: 'Исход предыдущего запроса неизвестен.',
  HISTORICAL_PROFILE_REVIEW_REQUIRED: 'Нужно сверить предыдущий запрос или решение.',
  HELD_DEFECT: 'Предыдущий PNG отправлен на исправление.',
  REJECTED: 'Предыдущий PNG отклонён.',
  FAILED: 'У предыдущего запроса зафиксирована ошибка.',
};

async function previewGroup() {
  const sku = byId('work-group').value;
  const requestId = ++groupRequest;
  const message = byId('generation-message');
  const products = byId('work-products');
  const images = byId('work-images');
  byId('generate').disabled = true;
  products.hidden = true;
  images.replaceChildren();
  message.textContent = sku ? 'Проверяю группу…' : '';
  if (!sku) return;
  try {
    const group = await request('/api/work-group?sku=' + encodeURIComponent(sku));
    if (requestId !== groupRequest) return;
    products.querySelector('ul').innerHTML = group.products.map(row =>
      '<li>' + escape(row.sku) + ' · ' + escape(row.name) + '</li>').join('');
    products.hidden = false;
    message.textContent = group.reason ?? generationStatus[group.status] ?? group.status ?? '';
    byId('generate').disabled = group.status !== 'READY_GENERATE';
    images.innerHTML = group.choices.map((row,index) => `
      <div><button data-open="${index}">${index === 0 ? 'Рекомендуемый PNG' : 'Другой PNG'} · ${escape(row.name ?? row.sha256.slice(0, 8))}</button>
        <button data-place="${index}" ${row.count ? '' : 'disabled'}>Назначить · ${row.count} SKU</button></div>`).join('');
    images.onclick = async event => {
      const { open, place } = event.target.dataset;
      if (open !== undefined) {
        navigation = group.choices.map(row => row.sha256);
        await openItem(group.choices[Number(open)].sha256);
      }
      if (place === undefined) return;
      const { sha256, visualKey } = group.choices[Number(place)];
      try {
        const preview = await request('/api/placement', { rows:[{ sha256, visualKey }] });
        if (!window.confirm('Назначить выбранный PNG для ' + preview.rows[0].skus.length + ' SKU?')) return;
        const data = await request('/api/place-approved', preview);
        load(data);
        byId('message').textContent = 'Назначено SKU · ' + data.placed;
      } catch (error) {
        message.textContent = error.message;
      }
    };
  } catch (error) {
    if (requestId === groupRequest) message.textContent = error.message;
  }
}
byId('work-group').onchange = previewGroup;
async function generateForSku(sku, retryFrom) {
  const picker = byId('work-group');
  if (generating || !sku || !window.confirm('Проверить готовые PNG для ' + sku +
    ' и отправить один платный запрос, если подходящего изображения нет?')) return;
  generating = true;
  picker.disabled = true;
  byId('generate').disabled = true;
  const message = byId('generation-message');
  message.textContent = 'Проверяю утверждения и запросы…';
  try {
    const result = await request('/api/generate', { sku, retryFrom });
    load(result);
    message.textContent = result.reason ?? generationStatus[result.status] ?? result.status;
    if (result.sha256 && result.items.some(item => item.sha256 === result.sha256))
      await openItem(result.sha256);
  } catch (error) {
    message.textContent = error.message;
  } finally {
    generating = false;
    picker.disabled = !state.work.groups.length;
    byId('generate').disabled = true;
    if (picker.value && !retryFrom) void previewGroup();
  }
}
byId('generate').onclick = () => generateForSku(byId('work-group').value);

function renderSelection() {
  byId('selected').textContent = 'Выбрано ' + selection.size;
  byId('bulk').disabled = !selection.size;
  byId('clear').disabled = !selection.size;
}

function groupByAppearance(items) {
  const groups = [];
  for (const item of items) {
    let closest;
    // Mean squared RGB distance over the sampled PNG. Every pair in a
    // block must pass the threshold, so a chain cannot connect unlike ends.
    let closestDistance = 8 ** 2;
    if (item.appearance) for (const group of groups) {
      const first = group[0];
      if (first.conductorConstruction !== item.conductorConstruction || first.cores !== item.cores ||
          first.geometry !== item.geometry || first.pairedGroupSize !== item.pairedGroupSize ||
          first.shield !== item.shield || first.armor !== item.armor) continue;
      let distance = 0;
      for (const other of group) {
        if (!other.appearance) { distance = Infinity; break; }
        const difference = item.appearance.reduce((sum, value, index) =>
          sum + (value - other.appearance[index]) ** 2, 0) / item.appearance.length;
        distance = Math.max(distance, difference);
        if (distance > closestDistance) break;
      }
      if (distance <= closestDistance) { closest = group; closestDistance = distance; }
    }
    if (closest) closest.push(item);
    else groups.push([item]);
  }
  return groups;
}

function render() {
  const query = byId('q').value.trim().toLowerCase();
  const status = byId('status').value;
  const ref = byId('reference').value;
  const family = byId('family').value;
  const cores = byId('cores').value;
  const origin = byId('origin').value;
  const bindings = byId('bindings').value;
  const view = byId('view').value;
  const matched = state.items.filter(item => (!family || item.families.includes(family)) &&
    (!cores || item.cores === Number(cores)) &&
    (!status || [item.status, item.catalogStatus].includes(status)) &&
    (!ref || item.referenceStatus === ref) && (!origin || item.origins.includes(origin)) &&
    (!bindings || Boolean(item.bindings) === (bindings === 'yes')) &&
    (!view || ({ regenerate: item.needsRegeneration, unknown: item.unknown, conflict: item.conflict, duplicates: item.copies > 1,
      archive: item.status === 'ARCHIVED' && !item.bindings })[view]) &&
    [item.name, item.sha256, ...item.families, ...item.visualKeys, ...item.skus, ...item.boundNames].join(' ').toLowerCase().includes(query));
  const groups = groupByAppearance(matched);
  const last = Math.max(0, Math.ceil(groups.length / pageSize) - 1);
  page = Math.max(0, Math.min(page, last));
  saveView();
  const shown = groups.slice(page * pageSize, (page + 1) * pageSize);
  found = groups.flat();
  shownItems = shown.flat();
  const card = (item, coverage = '') => `
    <article>
      <button type="button" class="thumb" data-sha="${item.sha256}" aria-label="Открыть ${escape(item.name)}">
        <div class="picture ${escape(byId('background').value)}"><img loading="lazy" src="/png/${item.sha256}" alt=""></div>
      </button>
      <div class="meta"><h3>${escape(item.name)}</h3>
        <p>${escape(item.family)} · ${escape(permissionLabel(item))}<br><small>${escape(referenceText[item.referenceStatus])}${item.conflict ? ' · Конфликт' : ''}</small></p>
        ${item.correctionReason ? `<p><strong>Исправить</strong> ${escape(item.correctionReason)}</p>` : ''}
        <small>${escape(item.skus.slice(0, 4).join(', '))}${item.skus.length > 4 ? ' …' : ''}<br>
          ${item.bindings} привязок · ${item.copies} файлов · ${item.origins.map(origin => escape(origins[origin])).join(', ')}${coverage}</small>
      </div>
      <div class="row"><button data-sha="${item.sha256}">Открыть</button>
      ${item.protected ? '' : `<label><input type="checkbox" data-manually-checked="${item.sha256}" ${item.manuallyChecked ? 'checked' : ''}> Проверено вручную</label>
      <label><input type="checkbox" data-select="${item.sha256}" ${selection.has(item.sha256) ? 'checked' : ''}> Выбрать <span class="muted">${item.sha256.slice(0, 8)}</span></label>`}</div>
    </article>`;
  const cardsHtml = view === 'regenerate' && shownItems.length
    ? `<section class="visual-group" aria-label="Нужно перегенерировать">
      <p>Нужно перегенерировать · ${matched.length} PNG</p><div class="grid">${shownItems.map(item => card(item)).join('')}</div>
    </section>` : shown.map(group => {
    const cards = group.map(item => {
      const { total, bound } = item.referenceGroupCounts ?? {};
      return card(item, total ? `<br>В группе назначения привязано ${bound} из ${total} SKU` : '');
    }).join('');
    return group.length === 1 ? cards : `<section class="visual-group" aria-label="Визуально похожие PNG">
      <p>Визуально похожие PNG · ${group.length}</p><div class="grid">${cards}</div>
    </section>`;
  }).join('');
  byId('grid').innerHTML = cardsHtml || '<p>Изображений по этим фильтрам нет.</p>';
  byId('page').textContent = (page + 1) + ' / ' + (last + 1) + ' · PNG ' + matched.length;
  byId('prev').disabled = page === 0;
  byId('next').disabled = page === last;
  byId('select-page').disabled = !found.length;
  renderSelection();
}

function openDialog(title) {
  byId('title').textContent = title;
  byId('dialog-message').textContent = '';
  content.textContent = '';
  if (!dialog.open) {
    focusTarget = document.activeElement;
    dialog.showModal();
  }
  byId('title').focus();
}

function details(title, html) {
  return '<details><summary>' + escape(title) + '</summary>' + html + '</details>';
}

function history(item) {
  const events = item.journal.slice().reverse().map(event => {
    const changed = [
      [(event.effectiveBefore ?? event.before).catalog, (event.effectiveAfter ?? event.after).catalog, statusText],
      [(event.effectiveBefore ?? event.before).reference, (event.effectiveAfter ?? event.after).reference, referenceText],
    ].filter(([before, after]) => before !== after).map(([before, after, labels]) =>
      (labels[before] ?? 'Прежнее решение') + ' → ' + (labels[after] ?? 'Прежнее решение'));
    return '<li><strong>' + escape(new Date(event.at).toLocaleString('ru', { timeZone: 'Asia/Yekaterinburg' })) + '</strong> · ' + escape(event.reviewer) +
      (event.undoOf ? ' · Отмена' : '') + '<br>' + escape(changed.join(' · ')) +
      (event.note ? '<br>' + escape(event.note) : '') + '</li>';
  });
  const old = item.history.filter(event => event.note || event.status || typeof event.enabled === 'boolean');
  return details('История решений · ' + (events.length + old.length),
    (events.length ? '<ol class="history">' + events.join('') + '</ol>' : '') +
    (old.length ? '<h3>Прежние записи</h3><ul class="history">' + old.map(event => '<li>' +
      escape([event.reviewedAt ?? event.at, event.status ?? (event.enabled ? 'Референс разрешён' : 'Референс запрещён'),
        event.reviewer, event.note, event.source].filter(Boolean).join(' · ')) + '</li>').join('') + '</ul>' : ''));
}

function renderEditor(items, container, bulk) {
  container.innerHTML = `
    <label>Проверяющий <input id="reviewer" maxlength="120" autocomplete="name" value="${escape(sessionStorage.getItem('cable-reviewer'))}"></label>
    <label>Решение по каталогу <select id="catalog-decision">${options(catalog, 'Оставить текущее')}</select></label>
    <label>Решение по референсу <select id="reference-decision">${options(reference, 'Оставить текущее')}</select></label>
    <label>Комментарий <textarea id="note" maxlength="2000" rows="3"></textarea></label>
    <div id="review-checks" hidden></div>
    <div class="row"><button class="primary" id="save-review">${bulk ? 'Сохранить для ' + items.length + ' PNG' : 'Сохранить решение'}</button>
    ${!bulk && items[0].journal.length ? '<button id="undo-review">Отменить последнее решение</button>' : ''}</div>`;
  const catalogSelect = byId('catalog-decision');
  const referenceSelect = byId('reference-decision');
  const checksPanel = byId('review-checks');
  const needsChecks = item =>
    (['APPROVED', 'WITH_NOTES'].includes(catalogSelect.value) && !item.catalogArchived) ||
    (['PRIMARY', 'ADDITIONAL'].includes(referenceSelect.value) &&
      !item.referenceArchived.includes(item.visualKey));
  const checks = items.map(item => item.validations.find(row => row.visualKey === item.visualKey));
  checksPanel.innerHTML = items.map((item, index) => {
    const validation = checks[index];
    return `<fieldset data-review-checks="${index}" hidden><legend>${escape(item.name)}</legend>${
      validation ? validation.required.map(key =>
        `<label><input type="checkbox" data-review-check="${escape(key)}"> ${escape(key)}</label>`
      ).join('') + (validation.needsObservations
        ? '<label>Наблюдения по исходному PNG (JSON)<textarea data-observations rows="4"></textarea></label>'
        : '')
        : '<p>Для утверждения нужен черновик с подтверждённой конструкцией.</p>'
    }</fieldset>`;
  }).join('');
  const updateChecks = () => {
    checksPanel.hidden = !items.some(needsChecks);
    checksPanel.querySelectorAll('fieldset').forEach((fieldset, index) => {
      fieldset.hidden = !needsChecks(items[index]);
    });
  };
  catalogSelect.onchange = referenceSelect.onchange = updateChecks;
  const submit = async undo => {
    if (busy) return;
    try {
      const body = {
        reviewer: byId('reviewer').value, note: byId('note').value, resolve: true, undo,
        catalog: undo ? undefined : catalogSelect.value || undefined,
        reference: undo ? undefined : referenceSelect.value || undefined,
        rows:items.map(item=>({sha256:item.sha256,revision:item.reviewRevision,visualKey:item.visualKey})),
      };
      if (!undo) body.rows.forEach((row, index) => {
        const item = items[index];
        if (!needsChecks(item)) return;
        if (!checks[index]) throw Error('Нет подтверждённой конструкции для ' + item.name);
        const fieldset = checksPanel.querySelector('[data-review-checks="' + index + '"]');
        row.checks = Object.fromEntries(Array.from(fieldset.querySelectorAll('[data-review-check]'),
          input => [input.dataset.reviewCheck, input.checked]));
        if (!Object.values(row.checks).every(Boolean))
          throw Error('Подтвердите проверки PNG для ' + item.name);
        const observations = fieldset.querySelector('[data-observations]');
        if (observations) {
          try { row.observations = JSON.parse(observations.value); }
          catch { throw Error('Укажите наблюдения по геометрии в JSON для ' + item.name); }
        }
      });
      let result;
      if (body.catalog === 'APPROVED') {
        body.preview = await request('/api/placement', {rows:body.rows, afterApproval:true});
        const count = body.preview.rows.reduce((sum,row)=>sum+row.skus.length,0);
        const skipped = body.preview.skipped;
        const skippedText = skipped ? ' Пропущено: существующие назначения — ' + skipped.assigned +
          ', ручные фото и защищённые назначения — ' + skipped.protected + '.' : '';
        if (!confirm('Утвердить PNG и сохранить локальные привязки для ' + count +
          ' SKU, включая замену совместимых генераций? Статический сайт обновляется отдельно.' + skippedText)) return;
        result = await save('/api/approve-and-place', { ...body, deferRefresh:true });
      } else {
        result = await save('/api/reviews', body);
      }
      sessionStorage.setItem('cable-reviewer', body.reviewer);
      if (body.catalog === 'APPROVED' && !result.placementError && !result.items) {
        selection.clear();
        dialog.close();
        if (result.placementPending) void retryApprovedPlacement(body.preview);
        else byId('message').textContent = 'Решение сохранено. Назначено SKU: ' + result.placed;
        void refreshInventory();
        return;
      }
      if (bulk) {
        selection.clear();
        render();
        dialog.close();
        if (result.placementError) {
          byId('message').textContent = 'Разрешения сохранены. Назначение не выполнено: ' + result.placementError;
        } else if (result.placed !== undefined) {
          byId('message').textContent = 'Решения сохранены. Назначено SKU: ' + result.placed;
        }
      } else {
        await openItem(items[0].sha256);
        byId('dialog-message').textContent = result.placementError
          ? 'Разрешение сохранено. Назначение не выполнено: ' + result.placementError
          : 'Решение сохранено.' + (result.placed !== undefined ? ' Назначено SKU: ' + result.placed : '');
      }
    } catch (error) {
      byId('dialog-message').textContent = error.message;
    }
  };
  byId('save-review').onclick = () => submit(false);
  if (byId('undo-review')) byId('undo-review').onclick = () => submit(true);
}

async function save(url, body) {
  busy = true;
  for (const button of dialog.querySelectorAll('button')) button.disabled = true;
  byId('dialog-message').textContent = 'Сохраняю…';
  try {
    const data = await request(url, body);
    if (data.items) load(data);
    byId('message').textContent = data.changed ? 'Сохранено решений · ' + data.changed : 'Журнал уже содержит эти решения.';
    return data;
  } finally {
    busy = false;
    for (const button of dialog.querySelectorAll('button')) button.disabled = false;
  }
}

async function retryApprovedPlacement(preview) {
  const message = byId('message');
  const pending = 'Утверждение сохранено. Назначение ждёт завершения импорта.';
  message.textContent = pending;
  const confirmed = preview;
  for (let attempt = 0; attempt < 180; attempt++) {
    await new Promise(resolve => setTimeout(resolve, 5000));
    try {
      const data = await request('/api/place-approved', { ...preview, afterApproval:true });
      message.textContent = 'Назначено SKU: ' + data.placed;
      void refreshInventory();
      return;
    } catch (error) {
      if (error.code === 'CATALOG_BUSY' || error.code === 'GALLERY_BUSY') continue;
      if (error.code === 'PLACEMENT_STALE') {
        await refreshInventory();
        try {
          const current = await request('/api/placement', { rows:confirmed.rows, afterApproval:true });
          if (current.hash !== confirmed.hash) {
            message.textContent = 'Утверждение сохранено. Список SKU изменился. Откройте расчёт назначения заново.';
            return;
          }
          preview = current;
          continue;
        } catch (refreshError) {
          if (refreshError.code === 'GALLERY_BUSY') continue;
          error = refreshError;
        }
      }
      message.textContent = 'Утверждение сохранено. Назначение не выполнено: ' + error.message;
      return;
    }
  }
  message.textContent = 'Утверждение сохранено. Каталог всё ещё занят. Повторите назначение из рабочей группы.';
}

function displayItem(item) {
  const at = navigation.indexOf(item.sha256);
  byId('title').textContent = item.name;
  const background = byId('background').value;
  const legacyRejection = item.history.find(event => /^rejected$/iu.test(event.status ?? '') && event.note);
  content.innerHTML = `
    <div class="row"><button id="item-prev" ${at <= 0 ? 'disabled' : ''}>Предыдущий PNG</button>
    <span>${at < 0 ? '' : (at + 1) + ' из ' + navigation.length}</span>
    <button id="item-next" ${at < 0 || at >= navigation.length - 1 ? 'disabled' : ''}>Следующий PNG</button></div>
    <div class="detail-grid">
      <section aria-label="Просмотр изображения">
        <div class="row">
          <label>Фон <select id="single-background"><option value="">Белый</option><option value="dark">Тёмный</option><option value="checker">Шахматный</option></select></label>
          <label>Увеличение <select id="zoom"><option value="100">По ширине</option><option value="150">150%</option><option value="200">200%</option><option value="300">300%</option></select></label>
          <a href="/png/${item.sha256}" target="_blank" rel="noopener">Исходный PNG</a>
        </div>
        <div id="preview" class="picture ${escape(background)}" tabindex="0" aria-label="Область просмотра PNG с прокруткой"><img id="sample" src="/png/${item.sha256}" alt="${escape(item.name)}"></div>
        <p class="muted">${escape(item.family)} · ${item.origins.map(origin => escape(origins[origin])).join(', ')} ·
          ${item.createdAt ? escape(new Date(item.createdAt).toLocaleString('ru', { timeZone: 'Asia/Yekaterinburg' })) : 'Дата создания неизвестна'}</p>
        <p><code>${item.sha256}</code></p>
        <p>${item.bindings} действующих привязок · ${Math.max(0, item.bindings - 1)} повторных использований</p>
        ${details('Файлы и дубликаты · ' + item.paths.length, '<pre>' + escape(item.paths.join('\n')) + '</pre>')}
        ${details('Референсы при создании', item.referenceSources.length ? '<pre>' + pretty(item.referenceSources) + '</pre>' : '<p>Сведения отсутствуют.</p>')}
        ${details('Совместимость по visualKey · ' + item.scopes.length, item.unknown ? '<p>Совместимость неизвестна.</p>' :
          item.scopes.map(scope => '<p><strong>' + escape(scope.family) + '</strong> · ' + escape(scope.visualizationType) + '<br><code>' +
            escape(scope.visualKey) + '</code><br>' + escape(scope.skus.join(', ')) + '</p>').join(''))}
        ${details('Связанные SKU · ' + item.skus.length, '<p>' + escape(item.skus.join(', ')) + '</p>' +
          '<p>Действующие привязки · ' + escape(item.currentBindings.join(', ')) + '</p>' +
          '<pre>' + pretty(item.catalog) + '</pre>')}
      </section>
      <section aria-label="Решения по изображению">
        <p><strong>${escape(permissionLabel(item))}</strong><br>${escape(referenceText[item.referenceStatus])}
          ${!item.referenceAllowed && ['PRIMARY', 'ADDITIONAL'].includes(item.referenceStatus) ? ' · применение заблокировано' : ''}</p>
        ${item.visualApproval && !['APPROVED','WITH_NOTES'].includes(item.catalogStatus)
          ? '<p class="notice">Прежнее визуальное одобрение. Причина отсутствия допуска — ' + escape(item.visualApproval.reason) + '</p>' : ''}
        ${item.conflict ? '<p class="notice">Конфликт с прежней записью. Сохранение нового решения заменит прежнее решение. Проверьте историю.</p>' : ''}
        ${item.unknown ? '<p class="notice">Связь с техническим профилем текущего каталога не подтверждена.</p>' : ''}
        ${item.hold ? '<p class="notice">Техническое удержание · ' + escape(item.hold) + '</p>' : ''}
        ${legacyRejection ? '<p>Прежнее отклонение · ' + escape(legacyRejection.note) + '</p>' : ''}
        <div id="editor"></div>
        ${!state.archive && item.retrySku ? '<button id="retry">Создать исправленный PNG</button>' : ''}
        ${history(item)}
      </section>
    </div>`;
  byId('single-background').value = background;
  byId('single-background').onchange = event => { byId('preview').className = 'picture ' + event.target.value; };
  byId('zoom').onchange = event => { byId('sample').style.width = event.target.value + '%'; };
  byId('item-prev').onclick = () => openItem(navigation[at - 1]);
  byId('item-next').onclick = () => openItem(navigation[at + 1]);
  if (!item.protected) renderEditor([item], byId('editor'), false);
  const retry = byId('retry');
  if (retry) retry.onclick = async () => {
    retry.disabled = true;
    dialog.close();
    await generateForSku(item.retrySku, item.sha256);
  };
  byId('sample').onclick = event => {
    const ends = content.querySelector('[data-ends]');
    if (!ends) return;
    const image = event.currentTarget;
    const rect = image.getBoundingClientRect();
    const point = Math.floor((event.clientX - rect.left) * image.naturalWidth / rect.width) + ',' +
      Math.floor((event.clientY - rect.top) * image.naturalHeight / rect.height);
    ends.value = [ends.value.trim(), point].filter(Boolean).join('\n');
  };
}

async function openItem(sha) {
  if (!sha || busy) return;
  const pending = ++detailRequest;
  openDialog('Загрузка PNG…');
  try {
    const item = await request('/api/item/' + sha);
    if (dialog.open && pending === detailRequest) displayItem(item);
  } catch (error) {
    byId('dialog-message').textContent = error.message;
  }
}

byId('grid').onclick = event => {
  const key = event.target.closest('[data-sha]')?.dataset.sha;
  if (!key) return;
  navigation = found.map(item => item.sha256);
  openItem(key);
};
byId('grid').onchange = event => {
  const checkbox = event.target;
  if (checkbox.dataset.manuallyChecked) {
    const item = state.items.find(item => item.sha256 === checkbox.dataset.manuallyChecked);
    const checked = checkbox.checked;
    checkbox.disabled = true;
    void (async () => {
      try {
        let reviewer;
        try { reviewer = sessionStorage.getItem('cable-reviewer'); } catch {}
        await save('/api/reviews', { reviewer: reviewer || 'Локальный пользователь',
          manuallyChecked: checked, rows: [{ sha256: item.sha256, revision: item.reviewRevision }] });
      } catch (error) {
        checkbox.checked = !checked;
        byId('message').textContent = error.message;
      } finally { checkbox.disabled = false; }
    })();
    return;
  }
  const key = event.target.dataset.select;
  if (!key) return;
  if (event.target.checked) selection.add(key);
  else selection.delete(key);
  renderSelection();
};
byId('select-page').onclick = () => {
  for (const item of shownItems) if (!item.protected) selection.add(item.sha256);
  render();
};
byId('clear').onclick = () => { selection.clear(); render(); };
byId('bulk').onclick = async () => {
  openDialog('Пакетное решение');
  content.textContent = 'Загрузка выбранных PNG…';
  try {
    const keys = [...selection];
    const items = [];
    for (let offset = 0; offset < keys.length; offset += 24) {
      items.push(...await Promise.all(keys.slice(offset, offset + 24).map(sha => request('/api/item/' + sha))));
      if (!dialog.open) return;
    }
    renderEditor(items, content, true);
  } catch (error) { byId('dialog-message').textContent = error.message; }
};
byId('close').onclick = () => { if (!busy) dialog.close(); };
dialog.oncancel = event => { if (busy) event.preventDefault(); };
dialog.onclose = () => {
  detailRequest++;
  const replacement = focusTarget?.dataset.sha && byId('grid').querySelector('[data-sha="' + focusTarget.dataset.sha + '"]');
  (focusTarget?.isConnected ? focusTarget : replacement || byId('q')).focus();
};
byId('prev').onclick = () => { page--; render(); };
byId('next').onclick = () => { page++; render(); };
for (const id of viewControls) {
  byId(id).oninput = () => { page = 0; render(); };
}
byId('scan').onclick = async () => {
  byId('scan').disabled = true;
  byId('message').textContent = 'Сверяю PNG и решения…';
  try { load(await request('/api/rescan', {})); byId('message').textContent = 'Инвентарь обновлён.'; }
  catch (error) { byId('message').textContent = error.message; }
  finally { byId('scan').disabled = false; }
};
byId('issues').onclick = async () => {
  openDialog('Целостность инвентаря');
  try {
    const issues = await request('/api/issues');
    content.innerHTML = issues.length ? '<pre>' + pretty(issues) + '</pre>' : '<p>Расхождений не обнаружено.</p>';
  } catch (error) { byId('dialog-message').textContent = error.message; }
};
byId('import').onchange = async event => {
  fileToImport = event.target.files[0];
  if (!fileToImport) return;
  event.target.value = '';
  openDialog('Импорт журнала JSON');
  content.innerHTML = '<p>' + escape(fileToImport.name) + '</p><p>Применяются только недостающие записи с совпадающей историей и SHA. При конфликте откройте карточку PNG и выберите решение вручную.</p><button class="primary" id="confirm-import">Применить JSON</button>';
  byId('confirm-import').onclick = async () => {
    try { await save('/api/import', JSON.parse(await fileToImport.text())); dialog.close(); }
    catch (error) { byId('dialog-message').textContent = error.message; }
  };
};
let inventoryRevision = '';
let inventoryRequest = false;
async function refreshInventory() {
  if (document.hidden || dialog.open || busy || generating || byId('scan').disabled || inventoryRequest) return;
  inventoryRequest = true;
  const previous = state;
  try {
    const data = await request('/api/inventory?revision=' + inventoryRevision);
    if (data && state === previous && !dialog.open && !busy && !generating && !byId('scan').disabled) {
      load(data);
      if (!inventoryRevision) byId('message').textContent = '';
      inventoryRevision = data.revision;
    }
  } catch (error) {
    if (!inventoryRevision) byId('message').textContent = error.message;
  } finally { inventoryRequest = false; }
}
void refreshInventory();
const startupPoll = setInterval(() => {
  if (inventoryRevision) clearInterval(startupPoll);
  else void refreshInventory();
}, 2000);
setInterval(refreshInventory, 15000);
document.addEventListener('visibilitychange', refreshInventory);
