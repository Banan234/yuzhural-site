import { describe, it, expect } from 'vitest';
import {
  classifyEligibleProducts,
  createProductRecord,
  extractProducts,
} from './priceCatalogPreparation.js';
import {
  finishPartialImport,
  resolveSourcePresence,
} from './partialPriceImport.js';

describe('частичный импорт', () => {
  it('снимает ранее импортированную ТВ-вставку при повторном импорте', () => {
    const sourceName = 'Вставка роз.ТВ оконечн.1м бел.ANAM';
    const previous = { id: 6373, sku: 'YU-0006373', sourceName };
    const { sourceObservations } = extractProducts([
      ['Наименование', 'Ед.изм', 'Цена', 'Остаток'],
      [`${sourceName} шт 210 2`],
    ]);
    const presence = resolveSourcePresence(
      [previous],
      [...sourceObservations, { type: 'invalid', sourceName: '' }],
      new Map()
    );

    const result = finishPartialImport([previous], [], presence);
    expect(result.excludedProducts).toEqual([previous]);
    expect(result.products).toEqual([]);
  });

  it('откладывает неопределённую строку и продолжает импорт кабеля', () => {
    const cable = createProductRecord(
      { name: 'ВВГ 3х2.5', unit: 'м', price: 100, stock: 10 },
      'Без категории',
      null,
      1
    );
    const unknown = createProductRecord(
      { name: 'Неизвестное изделие 123', unit: 'м', price: 100, stock: 10 },
      'Без категории',
      null,
      2
    );
    const reviewRows = [unknown.review];
    const result = classifyEligibleProducts([cable.value, unknown.value], {
      reviewRows,
    });
    expect(result.map((item) => item.sourceRowIndex)).toEqual([1]);
    expect(reviewRows[0].reason).toContain('отложено');
  });
  it('исключает некабельную строку, пропущенную предварительным фильтром', () => {
    const skippedRows = [];
    const result = classifyEligibleProducts(
      [
        {
          name: 'Мет.рук.в ПВХ d=32мм',
          sourceName: 'Мет.рук.в ПВХ d=32мм',
          mark: 'Мет.рук.',
          unit: 'м',
          price: 10,
          stock: 1,
        },
      ],
      { skippedRows }
    );
    expect(result).toEqual([]);
    expect(skippedRows[0]).toMatchObject({ expectedExclusion: true });
  });
});

it('не импортирует кабель-канал как кабель из-за слова «кабель»', () => {
  expect(
    createProductRecord(
      {
        name: 'Кабель-канал 80х40 (DKC 01781)',
        unit: 'м',
        price: 100,
        stock: 10,
      },
      'Без категории'
    )
  ).toEqual({ type: 'excluded' });
});
