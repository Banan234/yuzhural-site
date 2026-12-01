import { trackEvent } from '../lib/analytics.js';
import { SearchableSiteSelect as SiteSelect } from '../components/ui/SiteSelect';
import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import ServiceLayout from '../components/services/ServiceLayout';
import ReportActions from '../components/services/ReportActions';
import MarkSearch from '../components/services/MarkSearch';
import {
  CABLE_KNOWLEDGE,
  decodeCableDesignation,
  getCableComparisons,
  normalizeKnowledgeMark,
} from '../../shared/cableKnowledge';
import { CABLE_MASS_ENTRIES } from '../lib/cableMass';
import {
  catalogSearchUrl,
  serviceUrl,
} from '../lib/cableServices';

const MARKS = [
  ...new Set([
    ...CABLE_KNOWLEDGE.map((item) => item.mark),
    ...CABLE_MASS_ENTRIES.map((row) => row.mark),
  ]),
].sort((a, b) => a.localeCompare(b, 'ru', { numeric: true }));
export default function CableKnowledgePage({
  mode: requestedMode = 'marking',
}) {
  const mode = requestedMode === 'reference' ? 'marking' : requestedMode;
  const [params] = useSearchParams();
  const [input, setInput] = useState(
    params.get('designation') ||
      params.get('mark') ||
      (mode === 'marking' ? '' : mode === 'analogs' ? 'ПВ3' : '')
  );
  const [group, setGroup] = useState('');
  const [limit, setLimit] = useState(24);
  const [cores, setCores] = useState('');
  const [section, setSection] = useState('');
  const [voltage, setVoltage] = useState('');
  const queryKey = params.toString();
  useEffect(() => {
    const query = new URLSearchParams(queryKey);
    const designation = query.get('designation') || query.get('mark');
    if (designation !== null) {
      setInput(designation.slice(0, 250));
      setLimit(24);
    }
  }, [queryKey]);
  const decoded = useMemo(() => decodeCableDesignation(input), [input]);
  const comparisons = getCableComparisons(input);
  const filtered = MARKS.filter(
    (mark) =>
      normalizeKnowledgeMark(mark).includes(normalizeKnowledgeMark(input)) &&
      (!group || decodeCableDesignation(mark).family?.group === group)
  );
  const detail = decoded.family;
  const report = `${input}\n${detail?.description || 'Марка не найдена в проверенном справочнике.'}\n${decoded.tokens.map((token) => `${token.code}: ${token.text}`).join('\n')}\n${decoded.size || ''}${decoded.voltageKv ? `\nУказанное напряжение: ${decoded.voltageKv} кВ` : ''}${decoded.unknown ? `\nНе распознано: ${decoded.unknown}` : ''}`;
  const analogReport = `Нужна проверка замены: ${input}\nЧисло жил: ${cores || 'уточнить'}; сечение: ${section || 'уточнить'} мм²; напряжение: ${voltage || 'уточнить'} кВ\n${comparisons.map((item) => `${item.reason}\nМарки для сравнения: ${item.marks.join(', ')}\nПроверить: ${item.check}`).join('\n\n')}\nИсполнение и условия эксплуатации требуют согласования перед заменой.`;
  return (
    <ServiceLayout serviceKey={mode}>
      <section className="service-panel">
        <MarkSearch
          value={input}
          marks={MARKS}
          fullDesignation={mode === 'marking'}
          label={
            mode === 'marking'
              ? 'Марка или полное обозначение кабеля'
              : 'Исходная марка кабеля'
          }
          onChange={(value) => {
            if (mode === 'analogs') trackEvent('service-action', { operation: 'analog-search' });
            setInput(value);
            setLimit(24);
          }}
        />
        <div className="service-chips">
          {(mode === 'analogs'
            ? ['ПВ1', 'ПВ3', 'H07V-K', 'ВБбШв', 'КВВГ', 'МКЭШ']
            : ['ВВГнг(А)-LS', 'КВВГ', 'КГ', 'ПуГВ', 'ПВС', 'ТППэп']
          ).map((mark) => (
            <button
              type="button"
              key={mark}
              onClick={() => {
                setInput(
                  mode === 'marking' && mark === 'ТППэп'
                    ? 'ТППэп 10х2х0,5'
                    : mark
                );
                setLimit(24);
              }}
            >
              {mark}
            </button>
          ))}
        </div>
        {mode === 'marking' && !input.trim() && (
          <div className="service-fields">
            <label>
              Назначение
              <SiteSelect
                value={group}
                onChange={(event) => {
                  setGroup(event.target.value);
                  setLimit(24);
                }}
              >
                <option value="">Все направления</option>
                {[...new Set(CABLE_KNOWLEDGE.map((item) => item.group))].map(
                  (value) => (
                    <option key={value}>{value}</option>
                  )
                )}
              </SiteSelect>
            </label>
            <p className="service-muted">
              Найдено марок: {filtered.length}. Подробное описание есть для
              проверенных семейств; для остальных доступны исходные технические
              таблицы.
            </p>
          </div>
        )}
      </section>
      {mode === 'marking' && Boolean(input.trim()) && (
        <>
          <section
            className="service-panel"
            style={{ marginTop: 20 }}
            aria-live="polite"
          >
            <h2>
              {!input.trim()
                ? 'Введите обозначение кабеля'
                : detail
                  ? `Что означает ${decoded.mark}`
                  : 'Уточните обозначение'}
            </h2>
            {!input.trim() ? (
              <p>
                Начните вводить марку или выберите пример выше. Расшифровка
                появится автоматически.
              </p>
            ) : detail ? (
              <>
                <p>{detail.description}</p>
                <dl className="service-decode-list">
                  {decoded.tokens.map((token, index) => (
                    <div key={`${token.code}-${index}`}>
                      <dt>{token.code}</dt>
                      <dd>{token.text}</dd>
                    </div>
                  ))}
                  {decoded.size && (
                    <div>
                      <dt>Размер</dt>
                      <dd>{decoded.size}</dd>
                    </div>
                  )}
                  {decoded.voltageKv !== null && (
                    <div>
                      <dt>Напряжение</dt>
                      <dd>{decoded.voltageKv} кВ</dd>
                    </div>
                  )}
                </dl>
              </>
            ) : (
              <p>
                Проверенная расшифровка этой марки пока не добавлена. Передайте
                обозначение менеджеру для уточнения конструкции.
              </p>
            )}
            {decoded.unknown && detail && (
              <aside className="service-note">
                Часть обозначения требует проверки:{' '}
                <strong>{decoded.unknown}</strong>. Показана расшифровка только
                распознанной части.
              </aside>
            )}
            {decoded.specification?.warnings.length > 0 && (
              <aside className="service-note service-note--error">
                Размер записан неоднозначно. Проверьте скобки, число жил и
                сечение; числовые параметры не определены.
              </aside>
            )}
            {detail && (
              <div className="services-actions">
                <Link
                  className="button-secondary"
                  to={catalogSearchUrl(decoded.mark)}
                >
                  Посмотреть в каталоге
                </Link>
              </div>
            )}
          </section>
          <ReportActions
            title="Проверка маркировки кабеля"
            text={report}
            disabled={!input.trim()}
          />
          <aside className="service-note">
            Смысл букв зависит от марки и их положения. Индекс «нг» означает
            нераспространение горения при заданных испытаниях; огнестойкость
            обозначают отдельно. Температуры, область применения и пожарный
            класс зависят от точного исполнения.
          </aside>
        </>
      )}
      {mode === 'marking' && !input.trim() && (
        <>
          <div className="service-reference-grid">
            {filtered.slice(0, limit).map((mark) => {
              const family = decodeCableDesignation(mark).family;
              const hasMass = CABLE_MASS_ENTRIES.some(
                (row) => normalizeKnowledgeMark(row.mark) === normalizeKnowledgeMark(mark)
              );
              return (
                <article className="service-panel" key={mark}>
                  <h2>{mark}</h2>
                  <p>
                    {family?.description ||
                      'Для этой марки доступен расчёт веса и диаметра.'}
                  </p>
                  <div className="service-chips">
                    <Link to={catalogSearchUrl(mark)}>Товары</Link>
                    <button
                      type="button"
                      onClick={() => {
                        setInput(mark);
                        setLimit(24);
                        document.querySelector('.mark-search input')?.focus();
                        document
                          .querySelector('.mark-search')
                          ?.scrollIntoView({ block: 'center' });
                      }}
                    >
                      Описание и расшифровка →
                    </button>
                    {hasMass && (
                      <Link to={serviceUrl('weight', { mark })}>
                        Вес и диаметр
                      </Link>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
          {filtered.length > limit && (
            <div className="services-actions">
              <button
                type="button"
                className="button-secondary"
                onClick={() => setLimit(limit + 24)}
              >
                Показать ещё 24 марки
              </button>
            </div>
          )}
          {!filtered.length && <aside className="service-note">Такой марки в справочнике пока нет.</aside>}
        </>
      )}
      {mode === 'analogs' && (
        <>
          <section className="service-panel" style={{ marginTop: 20 }}>
            <h2>Условия для проверки замены</h2>
            <div className="service-fields">
              <label>
                Количество жил
                <input
                  inputMode="numeric"
                  value={cores}
                  onChange={(event) => setCores(event.target.value)}
                  placeholder="Например, 3"
                />
              </label>
              <label>
                Сечение жилы, мм²
                <input
                  inputMode="decimal"
                  value={section}
                  onChange={(event) => setSection(event.target.value)}
                  placeholder="Например, 2,5"
                />
              </label>
              <label>
                Напряжение, кВ
                <input
                  inputMode="decimal"
                  value={voltage}
                  onChange={(event) => setVoltage(event.target.value)}
                  placeholder="Например, 0,66"
                />
              </label>
            </div>
          </section>
          {comparisons.length ? (
            comparisons.map((comparison, index) => (
              <section className="service-panel" key={index}>
                <h2>Марки для сравнения</h2>
                <p>{comparison.reason}</p>
                <div className="service-table-wrap">
                  <table className="service-table">
                    <thead>
                      <tr>
                        <th>Марка</th>
                        <th>Конструкция и назначение</th>
                        <th>Каталог</th>
                      </tr>
                    </thead>
                    <tbody>
                      {comparison.marks.map((mark) => {
                        const entry = CABLE_KNOWLEDGE.find(
                          (item) => item.mark === mark
                        );
                        return (
                          <tr key={mark}>
                            <td>
                              <strong>{mark}</strong>
                              {decoded.family?.mark === mark && (
                                <small> — исходная</small>
                              )}
                            </td>
                            <td>{entry.description}</td>
                            <td>
                              <Link to={catalogSearchUrl(mark)} onClick={() => trackEvent('service-action', { operation: 'analog-catalog' })}>
                                Найти позиции
                              </Link>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <aside className="service-note">
                  <strong>Что нужно согласовать:</strong> {comparison.check}
                  {decoded.fire &&
                    ` В исходном обозначении есть ${decoded.fire}. Точное пожарное исполнение у сравниваемых марок нужно проверить отдельно.`}
                </aside>
              </section>
            ))
          ) : (
            <aside className="service-note">
              Для этой марки проверенная группа сравнения пока не добавлена.
              Укажите параметры и отправьте запрос на подбор.
            </aside>
          )}
          <ReportActions
            title="Согласование замены кабеля"
            text={analogReport}
            disabled={!input.trim()}
            requestLabel="Запросить проверку замены"
          />
          <aside className="service-note">
            Список показывает родственные конструкции для проверки. Замена
            определяется требованиями проекта, ГОСТ/ТУ и условиями эксплуатации.
            Похожее название и одинаковое сечение сами по себе не подтверждают
            взаимозаменяемость.
          </aside>
        </>
      )}
    </ServiceLayout>
  );
}
