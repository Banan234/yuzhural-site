import enrichment from '../data/catalogEnrichment.json' with { type: 'json' };
import { describe, expect, it } from 'vitest';
import { searchCatalogByTask } from './catalogTaskSearch.js';
import {
  buildProductSuggestions,
  getSearchFilteredProducts,
} from './catalogQuery.js';

function position(sku) {
  const assignment = enrichment.contentAssignments[sku];
  const identity = assignment.identity;
  const sourceName =
    sku === 'YU-0000838' ? 'ВВГ 3х2.5 нг(А)LS' : identity.sourceName;
  return {
    ...identity,
    sourceName,
    title: sourceName,
    sku,
    stock: 100,
    catalogCategorySlug: sku === 'YU-0000838' ? 'silovoy-kabel' : undefined,
    designationDecoded: {
      status: 'reviewed',
      familyRecordId: assignment.family,
    },
  };
}

describe('поиск кабеля по задаче', () => {
  it.each([
    ['кабель для розеток', 'YU-0000838', 'YU-0004565'],
    ['кабель для освещения', 'YU-0000838', 'YU-0004565'],
    ['кабель в грунт', 'YU-0000330', 'YU-0007869'],
    ['кабель для интернета', 'YU-0003147', 'YU-0007880'],
    ['кабель для видеонаблюдения', 'YU-0003709', 'YU-0001241'],
    ['кабель для пожарной сигнализации', 'YU-0002012', 'YU-0001894'],
    ['кабель для охранной сигнализации', 'YU-0001894', 'YU-0003486'],
    ['кабель для RS‑485', 'YU-0007608', 'YU-0003709'],
    ['кабель для промышленной автоматики', 'YU-0001104', 'YU-0001983'],
    ['кабель для подвижного механизма', 'YU-0003893', 'YU-0000838'],
    ['греющий кабель на трубу', 'YU-0001862', 'YU-0001866'],
    ['обогрев кровли', 'YU-0001866', 'YU-0001864'],
    ['греющий кабель для водостока', 'YU-0001864', 'YU-0001862'],
    ['кабель для тёплого пола', 'YU-0007869', 'YU-0001862'],
    ['кабель для скважинного насоса', 'YU-0003242', 'YU-0002451'],
    ['провод для термопары', 'YU-0005613', 'YU-0007608'],
    ['провод для ЛЭП', 'YU-0005495', 'YU-0003375'],
    ['кабель для телефонной линии', 'YU-0004428', 'YU-0003375'],
    ['лифтовой кабель', 'YU-0002451', 'YU-0003893'],
    ['кабель для ВОЛС', 'YU-0003375', 'YU-0004428'],
    ['оптоволокно в грунт', 'YU-0003470', 'YU-0003375'],
    ['кабель для судна', 'YU-0004155', 'YU-0004090'],
    ['кабель для шахты', 'YU-0004090', 'YU-0004155'],
    ['кабель для микрофона', 'YU-0003221', 'YU-0004428'],
    ['кабель для подвижного состава', 'YU-0007072', 'YU-0004243'],
    ['кабель для железнодорожной автоматики', 'YU-0004243', 'YU-0007072'],
    ['кабель для домофона', 'YU-0007256', 'YU-0004428'],
    ['кабель для PROFIBUS', 'YU-0003102', 'YU-0007608'],
    ['кабель для PROFIBUS-PA', 'YU-0007518', 'YU-0003102'],
    ['кабель для Foundation Fieldbus H1', 'YU-0007518', 'YU-0006862'],
  ])('сопоставляет «%s» только с применимым профилем', (query, yes, no) => {
    const items = [position(yes), position(no)];
    expect(
      searchCatalogByTask(items, query).items.map(({ sku }) => sku)
    ).toEqual([yes]);
  });

  it('сохраняет уточнения при отсутствии подтверждения для версии интерфейса', () => {
    const items = [position('YU-0007518'), position('YU-0003102')];
    const query = 'кабель для PROFIBUS DP';
    expect(searchCatalogByTask(items, query)).toMatchObject({
      items: [],
      task: {
        label: 'Шина PROFIBUS DP',
        questions: [expect.stringContaining('тип шины')],
      },
    });
    expect(buildProductSuggestions(items, query)).toEqual([
      expect.objectContaining({ query, count: 0, type: 'task' }),
    ]);
  });

  it('проверяет оба применения, если покупателю нужен обогрев кровли и водостоков', () => {
    const items = ['YU-0001866', 'YU-0001864', 'YU-0001862'].map(position);
    const result = searchCatalogByTask(
      items,
      'кабель для обогрева кровли и водостоков'
    );
    expect(result.items).toEqual([items[0]]);
    expect(result.task.categories).toEqual([
      { slug: 'kabeli-nagrevatelnye', title: 'Нагревательные кабели' },
    ]);
  });

  it('учитывает параметры, сохраняет точную маркировку и связывает подсказку с выдачей', () => {
    const items = [position('YU-0000838'), position('YU-0000812')];
    for (const size of ['3×2,5', '3*2.5']) {
      const query = `кабель для розеток ${size}`;
      expect(getSearchFilteredProducts(items, query)).toEqual([items[0]]);
      expect(buildProductSuggestions(items, query)).toEqual([
        expect.objectContaining({ query, count: 1, type: 'task' }),
      ]);
    }
    expect(
      searchCatalogByTask(items, 'кабель для розеток 3×1,5').items
    ).toEqual([]);
    expect(searchCatalogByTask(items, 'кабель не для розеток').items).toEqual(
      []
    );
    expect(getSearchFilteredProducts(items, items[0].sku)).toEqual([items[0]]);
    expect(getSearchFilteredProducts(items, items[0].sourceName)).toEqual([
      items[0],
    ]);
  });

  it('при смене снимка проверяет актуальность профиля и наличие', () => {
    const row = position('YU-0000838');
    const query = 'кабель для розеток';
    expect(searchCatalogByTask([row], query).items).toEqual([row]);
    const changed = {
      ...row,
      sourceName: 'ВВГ 3х2.5 нг(А)LS другое исполнение',
    };
    expect(searchCatalogByTask([changed], query).items).toEqual([]);
    const pending = { ...row, dataStatus: 'pending' };
    expect(searchCatalogByTask([pending], query).items).toEqual([]);
  });
});
