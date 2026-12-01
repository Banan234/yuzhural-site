import { pauseReplayOnPrivateRoute } from '../lib/analytics.js';
import { readAdminResponse } from '../lib/adminApi';
import { useEffect, useRef, useState } from 'react';
import { useSEO } from '../hooks/useSEO';
import '../styles/admin.css';
const tabs = [
  ['overview', 'Обзор'],
  ['requests', 'Заявки'],
  ['chats', 'Чаты'],
  ['products', 'Товары'],
  ['imports', 'Импорт прайса'],
  ['analytics', 'Аналитика'],
];
const statuses = {
  new: 'Новая',
  working: 'В работе',
  replied: 'Ответ отправлен',
  done: 'Завершена',
  spam: 'Спам',
};
const deliveryStatuses = {
  accepted: 'Принято почтовым сервером',
  retry_required: 'Требуется повтор отправки',
  uncertain: 'Доставка не подтверждена',
  pending: 'Подтверждение ещё не получено',
  unknown: 'Нет сведений о доставке',
};
const date = (v) =>
  v
    ? new Date(v).toLocaleString('ru-RU', { timeZone: 'Asia/Yekaterinburg' })
    : '—';
const importStatus = (value) =>
  ({
    failed: 'Ошибка импорта',
    success: 'Успешно',
    completed: 'Завершён',
    blocked: 'Заблокирован',
    skipped: 'Без изменений',
    warning: 'Требует проверки',
  })[value] ||
  value ||
  'Завершён';
const money = (v) =>
  Number(v || 0).toLocaleString('ru-RU', {
    style: 'currency',
    currency: 'RUB',
  });
function Field({ label, ...props }) {
  return (
    <label className="admin-field">
      <span>{label}</span>
      {props.multiline ? (
        <textarea
          {...Object.fromEntries(
            Object.entries(props).filter(([k]) => k !== 'multiline')
          )}
        />
      ) : (
        <input {...props} />
      )}
    </label>
  );
}
const chatLabel = (chat) =>
  chat.customerName || chat.customerPhone || 'Посетитель';

function ChatThread({ id, api, list, onReply }) {
  const [thread, setThread] = useState(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    setError('');
    api(`chats/${id}`, { signal: controller.signal })
      .then(setThread)
      .catch((error) => {
        if (!controller.signal.aborted) setError(error.message);
      });
    return () => controller.abort();
  }, [id, list]);

  async function reply(event) {
    event.preventDefault();
    if (sending || !message.trim()) return;
    setSending(true);
    setError('');
    try {
      const result = await api(`chats/${id}/reply`, {
        method: 'POST',
        body: JSON.stringify({ message: message.trim() }),
      });
      setMessage('');
      setThread((current) => ({ ...current, ...result }));
      onReply(id, result);
    } catch (error) {
      setError(error.message);
    } finally {
      setSending(false);
    }
  }

  return (
    <section className="admin-panel" aria-label="История диалога">
      {error && (
        <p className="admin-error" role="alert">
          {error}
        </p>
      )}
      {!thread && !error && <p role="status">Загружаем переписку…</p>}
      {thread && (
        <>
          <h2>{chatLabel(thread)}</h2>
          {thread.customerName && thread.customerPhone && (
            <p>
              <a href={`tel:${thread.customerPhone}`}>{thread.customerPhone}</a>
            </p>
          )}
          <ol className="admin-chat-messages">
            {thread.messages.map((item) => (
              <li key={item.id} data-role={item.role}>
                <strong>
                  {item.role === 'customer'
                    ? 'Клиент'
                    : item.role === 'manager'
                      ? 'Менеджер'
                      : 'Автоответ'}
                </strong>
                <time dateTime={item.createdAt}>{date(item.createdAt)}</time>
                <p>{item.text}</p>
              </li>
            ))}
          </ol>
          <form onSubmit={reply}>
            <Field
              label="Ответ клиенту"
              multiline="true"
              rows={3}
              value={message}
              onChange={(event) => setMessage(event.target.value)}
              maxLength={list.maxMessageLength}
              disabled={sending}
              required
            />
            <button disabled={sending || !message.trim()}>
              {sending ? 'Отправляем…' : 'Отправить ответ'}
            </button>
          </form>
        </>
      )}
    </section>
  );
}

function AdminChats({ data, api }) {
  const [chatId, setChatId] = useState(null);
  const [recentReplies, setRecentReplies] = useState({});
  function markReplied(id, result) {
    const latest = result.messages.at(-1);
    setRecentReplies((replies) => ({ ...replies, [id]: latest }));
  }
  return (
    <div className="admin-split">
      <section className="admin-panel" aria-label="Список диалогов">
        {data.items.length === 0 && <p>Обращений пока нет.</p>}
        {data.items.map((chat) => {
          const reply = recentReplies[chat.id];
          const recentlyAnswered = reply && reply.createdAt >= chat.updatedAt;
          return (
            <button
              type="button"
              key={chat.id}
              className="admin-list-row"
              aria-expanded={chatId === chat.id}
              onClick={() => setChatId(chat.id)}
            >
              <span>
                <strong>{chatLabel(chat)}</strong>
                {recentlyAnswered ? reply.text.slice(0, 160) : chat.lastMessage}
              </span>
              <span>
                {chat.awaitingReply && !recentlyAnswered && (
                  <span className="admin-badge">Ждёт ответа</span>
                )}
                <time dateTime={chat.updatedAt}>{date(chat.updatedAt)}</time>
              </span>
            </button>
          );
        })}
      </section>
      {chatId && (
        <ChatThread
          key={chatId}
          id={chatId}
          api={api}
          list={data}
          onReply={markReplied}
        />
      )}
    </div>
  );
}

export default function AdminPage() {
  useSEO({ title: 'Панель управления — ЮУЭК', noindex: true });
  useEffect(pauseReplayOnPrivateRoute, []);
  const [session, setSession] = useState(null);
  const [checking, setChecking] = useState(true);
  const [password, setPassword] = useState('');
  const [tab, setTab] = useState('overview');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState('');
  const [requestSearch, setRequestSearch] = useState('');
  const [requestStatus, setRequestStatus] = useState('');
  const [requestDelivery, setRequestDelivery] = useState('');
  const [page, setPage] = useState(1);
  const [analyticsDays, setAnalyticsDays] = useState(7);
  const [selected, setSelected] = useState(null);
  const generation = useRef(0);
  async function api(endpoint, options = {}) {
    const response = await fetch('/api/admin/' + endpoint, {
      credentials: 'same-origin',
      ...options,
      headers: {
        'Content-Type': 'application/json',
        ...(session ? { 'X-CSRF-Token': session.csrf } : {}),
        ...options.headers,
      },
    });
    if (response.status === 401) setSession(null);
    return readAdminResponse(response);
  }
  useEffect(() => {
    api('session')
      .then(setSession)
      .catch((e) => {
        if (e.status !== 401) setError(e.message);
      })
      .finally(() => setChecking(false));
  }, []);
  async function load() {
    const id = ++generation.current;
    setLoading(true);
    setError('');
    try {
      const result = await api(
        tab === 'products'
          ? `products?search=${encodeURIComponent(search)}&page=${page}`
          : tab === 'analytics' ? `analytics?days=${analyticsDays}` : tab
      );
      if (generation.current !== id) return;
      setData(result);
    } catch (e) {
      if (generation.current === id) setError(e.message);
    } finally {
      if (generation.current === id) setLoading(false);
    }
  }
  useEffect(() => {
    if (session) load();
    return () => {
      generation.current++;
    };
  }, [session, tab, search, page, analyticsDays]);
  async function perform(action) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await action();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  function changeTab(next) {
    if (
      selected &&
      !window.confirm(
        'Перейти в другой раздел? Несохранённые изменения будут потеряны.'
      )
    )
      return;
    setTab(next);
    setData(null);
    setSelected(null);
    setNotice('');
    setSearch('');
    setRequestSearch('');
    setRequestStatus('');
    setPage(1);
  }
  const updateSelected = (key, value) =>
    setSelected((s) => ({ ...s, [key]: value }));
  async function saveProduct(e) {
    e.preventDefault();
    await perform(async () => {
      await api(selected.isNew ? 'products' : `products/${selected.id}`, {
        method: selected.isNew ? 'POST' : 'PUT',
        body: JSON.stringify({ ...selected, revision: data.revision }),
      });
      setSelected(null);
      await load();
      setNotice('Товар сохранён. Изменения доступны в каталоге.');
    });
  }
  const requests = tab === 'requests' ? data?.items ?? [] : [];
  const requestQuery = requestSearch.trim().toLocaleLowerCase('ru');
  const phoneQuery = /^[+0-9 ()-]+$/.test(requestQuery)
    ? requestQuery.replace(/[^0-9]/g, '')
    : '';
  const visibleRequests = requests.filter((request) => {
    if (requestStatus && request.status !== requestStatus) return false;
    if (requestDelivery && (request.deliveryStatus || 'unknown') !== requestDelivery) return false;
    const fields = [
      request.name, request.phone, request.email, request.requestId,
    ];
    return (
      fields.some((value) =>
        String(value ?? '').toLocaleLowerCase('ru').includes(requestQuery)
      ) ||
      (phoneQuery.length >= 3 &&
        String(request.phone ?? '').replace(/[^0-9]/g, '').includes(phoneQuery))
    );
  });
  if (checking)
    return (
      <main className="admin-login ym-hide-content">
        <p role="status">Проверяем доступ…</p>
      </main>
    );
  if (!session)
    return (
      <main className="admin-login ym-hide-content">
        <form
          className="admin-login-form"
          onSubmit={(e) => {
            e.preventDefault();
            perform(async () => {
              const result = await api('login', {
                method: 'POST',
                body: JSON.stringify({ password }),
              });
              setPassword('');
              setSession(result);
            });
          }}
        >
          <a href="/" className="admin-brand admin-brand--login">
            <picture>
              <source srcSet="/logo.webp" type="image/webp" />
              <img
                src="/logo.png"
                alt="ЮжУралЭлектроКабель"
                width="600"
                height="160"
                decoding="async"
              />
            </picture>
          </a>
          <h1>Панель управления</h1>
          <p>Вход для владельца сайта</p>
          <Field
            label="Пароль"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
            required
            autoFocus
          />
          {error && (
            <p role="alert" className="admin-error">
              {error}
            </p>
          )}
          <button className="admin-primary" disabled={busy}>
            {busy ? 'Входим…' : 'Войти'}
          </button>
        </form>
      </main>
    );
  return (
    <div className="admin-shell ym-hide-content">
      <aside className="admin-sidebar">
        <a className="admin-brand" href="/">
          <img src="/logo.webp" width="600" height="160" alt="ЮУЭК" />
          <span>Управление сайтом</span>
        </a>
        <nav aria-label="Разделы управления">
          {tabs.map(([key, label], i) => (
            <button
              key={key}
              aria-current={tab === key ? 'page' : undefined}
              onClick={() => changeTab(key)}
            >
              <span aria-hidden="true">{['◫', '☷', '◌', '▦', '↻', '▤'][i]}</span>
              {label}
            </button>
          ))}
        </nav>
        <div className="admin-sidebar-bottom">
          <a href="/" target="_blank" rel="noreferrer">
            Открыть сайт ↗
          </a>
          <button
            disabled={busy}
            onClick={() =>
              perform(async () => {
                await api('logout', { method: 'POST' });
                setSession(null);
                setData(null);
                setSelected(null);
              })
            }
          >
            Выйти из аккаунта
          </button>
        </div>
      </aside>
      <main className="admin-main">
        <header className="admin-header">
          <div>
            <h1>{tabs.find(([key]) => key === tab)[1]}</h1>
          </div>
          <button
            disabled={busy || loading}
            onClick={() => {
              if (
                !selected ||
                window.confirm(
                  'Обновить данные и сбросить несохранённые изменения?'
                )
              ) {
                setSelected(null);
                load();
              }
            }}
          >
            Обновить
          </button>
        </header>
        {error && (
          <p className="admin-error" role="alert">
            {error}
          </p>
        )}
        {notice && (
          <p className="admin-notice" role="status">
            {notice}
          </p>
        )}
        {loading && <p role="status">Загружаем данные…</p>}
        {data && tab === 'overview' && (
          <>
            <div className="admin-stats">
              <div>
                <span>Новые заявки</span>
                <strong>{data.newRequests}</strong>
                <button onClick={() => changeTab('requests')}>
                  Открыть заявки →
                </button>
              </div>
              <div>
                <span>Товаров в базе</span>
                <strong>{data.products.toLocaleString('ru-RU')}</strong>
                <small>С ручными правками: {data.editedProducts}</small>
              </div>
              <div>
                <span>Всего заявок</span>
                <strong>{data.requests}</strong>
                <small>С момента подключения админки</small>
              </div>
            </div>
            <section className="admin-panel">
              <h2>Последний импорт прайса</h2>
              <p>
                {data.report
                  ? `${date(data.report.generatedAt)} · ${importStatus(data.report.status)}`
                  : 'Отчётов пока нет'}
              </p>
              {data.report?.message && (
                <>
                  <p>
                    {data.report.status === 'failed' || data.report.blocked
                      ? 'Новый прайс не опубликован. На сайте остаётся предыдущий каталог.'
                      : 'Результат последней обработки прайса.'}
                  </p>
                  <details>
                    <summary>Подробности отчёта</summary>
                    <p className="admin-technical">{data.report.message}</p>
                  </details>
                </>
              )}
              <button onClick={() => changeTab('imports')}>
                Посмотреть отчёты
              </button>
            </section>
            <section className="admin-panel">
              <h2>Рабочие разделы</h2>
              <div className="admin-shortcuts">
                {tabs.slice(1).map(([key, label]) => (
                  <button key={key} onClick={() => changeTab(key)}>
                    {label} →
                  </button>
                ))}
              </div>
            </section>
          </>
        )}
        {data && tab === 'chats' && <AdminChats data={data} api={api} />}
        {data && tab === 'requests' && (
          <div className={selected ? 'admin-split' : ''}>
            <section className="admin-panel">
              <h2>
                Входящие обращения <small>{visibleRequests.length} из {requests.length}</small>
              </h2>
              <div className="admin-request-controls">
                <Field
                  label="Поиск по имени, телефону, почте или номеру"
                  type="search"
                  value={requestSearch}
                  onChange={(event) => setRequestSearch(event.target.value)}
                />
                <label className="admin-field">
                  <span>Статус</span>
                  <select
                    value={requestStatus}
                    onChange={(event) => setRequestStatus(event.target.value)}
                  >
                    <option value="">Все статусы</option>
                    {Object.entries(statuses).map(([value, label]) => (
                      <option key={value} value={value}>{label}</option>
                    ))}
                  </select>
                </label>
                <label className="admin-field">
                  <span>Доставка менеджеру</span>
                  <select value={requestDelivery} onChange={(event) => setRequestDelivery(event.target.value)}>
                    <option value="">Любой статус доставки</option>
                    {Object.entries(deliveryStatuses).map(([key, label]) => (
                      <option key={key} value={key}>{label}</option>
                    ))}
                  </select>
                </label>
              </div>
              {!requests.length && (
                <p className="admin-empty">
                  Новых обращений пока нет. Здесь появятся заявки, полученные
                  после подключения панели.
                </p>
              )}
              {requests.length > 0 && visibleRequests.length === 0 && (
                <p className="admin-empty" role="status">
                  Заявки не найдены. Измените запрос или выберите другой статус.
                </p>
              )}
              <div className="admin-list">
                {visibleRequests.map((r) => (
                  <button
                    className="admin-list-row"
                    key={r.requestId}
                    aria-expanded={selected?.requestId === r.requestId}
                    disabled={busy}
                    onClick={() =>
                      perform(async () =>
                        setSelected(await api(`requests/${r.requestId}`))
                      )
                    }
                  >
                    <span>
                      <strong>
                        {r.name || r.phone || r.email || r.requestId}
                      </strong>
                      <small>
                        {[r.phone || r.email, date(r.createdAt)].filter(Boolean).join(' · ')}
                        <br />{deliveryStatuses[r.deliveryStatus || 'unknown']}
                      </small>
                    </span>
                    <span className={`admin-badge admin-badge--${r.status}`}>
                      {statuses[r.status]}
                    </span>
                  </button>
                ))}
              </div>
            </section>
            {selected && (
              <form
                className="admin-panel admin-editor"
                onSubmit={(e) => {
                  e.preventDefault();
                  perform(async () => {
                    const result = await api(`requests/${selected.requestId}`, {
                      method: 'PUT',
                      body: JSON.stringify({
                        revision: selected.revision,
                        status: selected.status,
                        note: selected.note,
                      }),
                    });
                    setSelected({ ...selected, revision: result.revision });
                    await load();
                    setNotice('Статус и заметка сохранены.');
                  });
                }}
              >
                <div className="admin-toolbar">
                  <h2>{selected.name || 'Заявка'}</h2>
                  <button type="button" onClick={() => setSelected(null)}>
                    Закрыть
                  </button>
                </div>
                <p>
                  {selected.requestId} · {date(selected.createdAt)} ·{' '}
                  {selected.kind === 'quote' ? 'Запрос КП' : 'Обращение'}
                </p>
                <p>Доставка менеджеру · {deliveryStatuses[selected.deliveryStatus || 'unknown']}</p>
                <dl className="admin-details">
                  {Object.entries(
                    selected.payload?.customer || selected.payload || {}
                  )
                    .filter(
                      ([key, v]) =>
                        typeof v !== 'object' &&
                        !['consentVersion'].includes(key)
                    )
                    .map(([key, value]) => (
                      <div key={key}>
                        <dt>
                          {{
                            name: 'Имя',
                            phone: 'Телефон',
                            email: 'Email',
                            comment: 'Комментарий',
                            source: 'Источник',
                            page: 'Страница',
                            contactChannel: 'Связаться через',
                            requestType: 'Тип обращения',
                            previousPhone: 'Прежний номер',
                          }[key] || key}
                        </dt>
                        <dd>{String(value || '—')}</dd>
                      </div>
                    ))}
                </dl>
                {selected.payload?.items?.length > 0 && (
                  <>
                    <h3>Состав заявки</h3>
                    <div className="admin-table-wrap">
                      <table>
                        <thead>
                          <tr>
                            <th>Товар</th>
                            <th>Количество</th>
                            <th>Цена из заявки</th>
                          </tr>
                        </thead>
                        <tbody>
                          {selected.payload.items.map((item, index) => (
                            <tr key={index}>
                              <td>
                                {item.title ||
                                  item.name ||
                                  item.sku ||
                                  `Позиция ${item.id || index + 1}`}
                              </td>
                              <td>
                                {item.quantity} {item.unit || 'м'}
                              </td>
                              <td>
                                {item.price == null
                                  ? 'По запросу'
                                  : money(item.price)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </>
                )}
                {selected.cutConfirmation && (
                  <p className="admin-muted">
                    Длины отдельных отрезков подтверждены{' '}
                    {date(selected.cutConfirmation.confirmedAt)}. Укажите их в
                    счёте или спецификации. Если длины изменились, согласуйте их
                    с покупателем до оплаты.
                  </p>
                )}
                {selected.consent && (
                  <p className="admin-muted">
                    Согласие получено {date(selected.consent.receivedAt)}.
                    Редакция: {selected.consent.version}.
                  </p>
                )}
                {selected.attachments.map((file) => (
                  <p key={file.index}>
                    <a
                      href={`/api/admin/requests/${selected.requestId}/files/${file.index}`}
                    >
                      Скачать {file.filename}
                    </a>
                  </p>
                ))}
                <label className="admin-field">
                  <span>Статус</span>
                  <select
                    value={selected.status}
                    onChange={(e) => updateSelected('status', e.target.value)}
                  >
                    {Object.entries(statuses).map(([key, label]) => (
                      <option key={key} value={key}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
                <Field
                  label="Заметка владельца"
                  multiline
                  rows={4}
                  maxLength={5000}
                  value={selected.note}
                  onChange={(e) => updateSelected('note', e.target.value)}
                />
                <button className="admin-primary" disabled={busy}>
                  Сохранить
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    if (
                      window.confirm(
                        'Удалить заявку и все её вложения без возможности восстановления?'
                      )
                    )
                      perform(async () => {
                        await api(`requests/${selected.requestId}`, {
                          method: 'DELETE',
                          body: JSON.stringify({ revision: selected.revision }),
                        });
                        setSelected(null);
                        await load();
                        setNotice('Заявка и вложения удалены.');
                      });
                  }}
                >
                  Удалить заявку
                </button>
              </form>
            )}
          </div>
        )}
        {data && tab === 'products' && (
          <>
            <div className="admin-toolbar">
              <Field
                label="Поиск по названию или артикулу"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                  setSelected(null);
                }}
                type="search"
              />
              <button
                className="admin-primary"
                disabled={busy}
                onClick={() =>
                  setSelected({
                    isNew: true,
                    name: '',
                    sku: '',
                    price: '',
                    stock: '',
                    category: data.categories[0] || '',
                    description: '',
                    hidden: false,
                  })
                }
              >
                Добавить товар
              </button>
            </div>
            <div className={selected ? 'admin-split' : ''}>
              <section className="admin-panel">
                <p>Найдено товаров: {data.total.toLocaleString('ru-RU')}</p>
                <div className="admin-table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Товар</th>
                        <th>Цена</th>
                        <th>Остаток</th>
                        <th>Публикация</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.items.map((p) => (
                        <tr key={p.id}>
                          <td>
                            <button
                              className="admin-text-button"
                              disabled={loading || busy}
                              onClick={() =>
                                setSelected({
                                  ...p,
                                  description: p.description || '',
                                })
                              }
                            >
                              {p.name}
                            </button>
                            <small>
                              {p.sku}
                              {p.edited ? ' · Изменён' : ''}
                              {p.custom ? ' · Добавлен вручную' : ''}
                            </small>
                          </td>
                          <td>{money(p.price)}</td>
                          <td>
                            {p.stock} {p.unit}
                          </td>
                          <td>
                            {p.hidden
                              ? 'Скрыт'
                              : p.stock > 0
                                ? 'В каталоге'
                                : 'Нет остатка'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {!data.items.length && (
                  <p className="admin-empty">
                    По вашему запросу ничего не найдено.
                  </p>
                )}
                <div className="admin-pagination">
                  <button
                    disabled={page <= 1 || loading}
                    onClick={() => setPage(page - 1)}
                  >
                    ← Назад
                  </button>
                  <span>
                    {page} / {data.pages}
                  </span>
                  <button
                    disabled={page >= data.pages || loading}
                    onClick={() => setPage(page + 1)}
                  >
                    Далее →
                  </button>
                </div>
              </section>
              {selected && (
                <form
                  className="admin-panel admin-editor"
                  onSubmit={saveProduct}
                >
                  <div className="admin-toolbar">
                    <h2>{selected.isNew ? 'Новый товар' : 'Редактирование'}</h2>
                    <button type="button" onClick={() => setSelected(null)}>
                      Закрыть
                    </button>
                  </div>
                  <Field
                    label="Название"
                    value={selected.name}
                    maxLength={240}
                    required
                    onChange={(e) => updateSelected('name', e.target.value)}
                  />
                  {selected.isNew ? (
                    <>
                      <Field
                        label="Артикул"
                        required
                        maxLength={80}
                        value={selected.sku}
                        onChange={(e) => updateSelected('sku', e.target.value)}
                      />
                      <label className="admin-field">
                        <span>Категория</span>
                        <select
                          value={selected.category}
                          onChange={(e) =>
                            updateSelected('category', e.target.value)
                          }
                        >
                          {data.categories.map((c) => (
                            <option key={c}>{c}</option>
                          ))}
                        </select>
                      </label>
                    </>
                  ) : (
                    <p>
                      {selected.sku} · {selected.category}
                    </p>
                  )}
                  <div className="admin-two-fields">
                    <Field
                      label="Цена, ₽"
                      type="number"
                      min="0"
                      step="0.01"
                      required
                      value={selected.price}
                      onChange={(e) => updateSelected('price', e.target.value)}
                    />
                    <Field
                      label={`Остаток, ${selected.unit || 'м'}`}
                      type="number"
                      min="0"
                      step="any"
                      required
                      value={selected.stock}
                      onChange={(e) => updateSelected('stock', e.target.value)}
                    />
                  </div>
                  <Field
                    label="Описание товара"
                    multiline
                    rows={5}
                    maxLength={5000}
                    value={selected.description}
                    onChange={(e) =>
                      updateSelected('description', e.target.value)
                    }
                  />
                  <label className="admin-checkbox">
                    <input
                      type="checkbox"
                      checked={selected.hidden}
                      onChange={(e) =>
                        updateSelected('hidden', e.target.checked)
                      }
                    />
                    Скрыть с сайта
                  </label>
                  <p className="admin-muted">
                    Ручные правки сохраняются при следующем импорте прайса.
                    Товар без остатка не показывается в каталоге.
                  </p>
                  <button className="admin-primary" disabled={busy}>
                    Сохранить товар
                  </button>
                  {selected.edited && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        if (
                          window.confirm(
                            'Удалить ручные правки и вернуть данные из прайса?'
                          )
                        )
                          perform(async () => {
                            await api(`products/${selected.id}/override`, {
                              method: 'DELETE',
                              body: JSON.stringify({ revision: data.revision }),
                            });
                            setSelected(null);
                            await load();
                            setNotice('Данные прайса восстановлены.');
                          });
                      }}
                    >
                      Вернуть данные прайса
                    </button>
                  )}
                </form>
              )}
            </div>
          </>
        )}
        {tab === 'analytics' && (
          <>
            <section className="admin-panel">
              <div className="admin-toolbar">
                <h2>Посещения и заявки</h2>
                <label className="admin-field">
                  <span>Период</span>
                  <select value={analyticsDays} onChange={(event) => {
                    setData(null);
                    setAnalyticsDays(Number(event.target.value));
                  }}>
                    <option value={7}>7 дней</option>
                    <option value={30}>30 дней</option>
                  </select>
                </label>
              </div>
              {data?.status === 'unconfigured' && <p>Отчёты Метрики ещё не настроены.</p>}
              {data?.status === 'unavailable' && <p>Метрика временно недоступна. Попробуйте обновить отчёт позже.</p>}
              {data?.status === 'empty' && <p>За этот период Метрика не зарегистрировала визитов.</p>}
              {['ready', 'empty'].includes(data?.status) && (
                <>
                  <dl className="admin-details">
                    {[
                      ['Визиты', data.visits],
                      ['Просмотры карточек', data.counts['product-view']],
                      ['Добавления в корзину', data.counts['cart-add']],
                      ['Попытки отправки', data.counts['form-attempt']],
                      ['Успешные отправки', data.counts['form-success']],
                      ['Поиск без результатов', data.emptySearchShare == null ? '—' :
                        data.emptySearchShare.toLocaleString('ru-RU', { style: 'percent', maximumFractionDigits: 1 })],
                    ].map(([label, value]) => (
                      <div key={label}><dt>{label}</dt><dd>{value ?? 'Цель не настроена'}</dd></div>
                    ))}
                  </dl>
                  <p className="admin-muted">Обновлено {date(data.updatedAt)}</p>
                </>
              )}
              {data?.metrikaUrl && <a href={data.metrikaUrl} target="_blank" rel="noreferrer">Открыть Яндекс Метрику ↗</a>}
            </section>
            {data && (
              <section className="admin-panel">
                <h2>Ошибки API</h2>
                {!data.failures && <p>Данные мониторинга недоступны.</p>}
                {data.failures && (
                  <>
                    <p className="admin-muted">Сбор ошибок доступен с {date(data.failures.observedSince)}. Учтены ответы 5xx.</p>
                    {Object.keys(data.failures.counts).length ? (
                      <dl className="admin-details">
                        {Object.entries(data.failures.counts).map(([operation, count]) => (
                          <div key={operation}><dt>{operation}</dt><dd>{count}</dd></div>
                        ))}
                      </dl>
                    ) : <p>За доступный период ошибок API не зарегистрировано.</p>}
                  </>
                )}
                {data.sentryUrl && <a href={data.sentryUrl} target="_blank" rel="noreferrer">Ошибки браузера в Sentry ↗</a>}
              </section>
            )}
            {data && (
              <section className="admin-panel">
                <h2>Последние действия в админке</h2>
                {data.audit == null ? <p>Журнал временно недоступен.</p> : data.audit.length === 0 ? (
                  <p>Записей пока нет.</p>
                ) : (
                  <div className="admin-table-wrap">
                    <table>
                      <thead><tr><th>Время</th><th>Действие</th><th>Запись</th><th>Ответ</th><th>ID запроса</th></tr></thead>
                      <tbody>
                        {data.audit.map((entry, index) => (
                          <tr key={entry.request_id ?? index}>
                            <td>{date(entry.at)}</td>
                            <td>{({
                              login: 'Вход', logout: 'Выход',
                              'request.update': 'Обновление заявки',
                              'request.delete': 'Удаление заявки',
                              'product.create': 'Создание товара',
                              'product.update': 'Обновление товара',
                              'product.reset': 'Сброс правок товара',
                            })[entry.action] || entry.action}</td>
                            <td>{entry.entity || '—'}</td><td>{entry.status}</td><td>{entry.request_id || '—'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            )}
          </>
        )}
        {data && tab === 'imports' && (
          <>
            <section className="admin-panel">
              <h2>Последний запуск</h2>
              {data.report ? (
                <>
                  <p>
                    {date(data.report.generatedAt)} ·{' '}
                    {importStatus(data.report.status)}
                  </p>
                  <>
                    <p>
                      {data.report.status === 'failed' || data.report.blocked
                        ? 'Новый прайс не опубликован. На сайте остаётся предыдущий каталог.'
                        : 'Результат последней обработки прайса.'}
                    </p>
                    <details>
                      <summary>Подробности отчёта</summary>
                      <p className="admin-technical">{data.report.message}</p>
                    </details>
                  </>
                  {data.report.blocked && (
                    <p className="admin-error">
                      Публикация импорта заблокирована
                    </p>
                  )}
                </>
              ) : (
                <p>Отчёта ещё нет.</p>
              )}
              <p className="admin-muted">
                Прайс обновляется действующим планировщиком. Здесь отображаются
                результаты его работы.
              </p>
            </section>
            {data.reviewRows.length > 0 && (
              <section className="admin-panel">
                <h2>Требуют проверки</h2>
                <div className="admin-table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Товар</th>
                        <th>Причина</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.reviewRows.map((r, i) => (
                        <tr key={i}>
                          <td>{r.product}</td>
                          <td>{r.reason}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            )}
            <section className="admin-panel">
              <h2>История запусков</h2>
              {!data.history.length ? (
                <p>Истории пока нет.</p>
              ) : (
                <div className="admin-table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Дата</th>
                        <th>Статус</th>
                        <th>Результат</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.history.map((r, i) => (
                        <tr key={i}>
                          <td>{date(r.generatedAt)}</td>
                          <td>{importStatus(r.status)}</td>
                          <td>{r.message || r.total || '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </>
        )}
      </main>
    </div>
  );
}
