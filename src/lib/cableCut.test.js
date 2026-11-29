import { describe, expect, it } from 'vitest';
import { planCableCut, quoteCutItems } from './cableCut.js';
import { isValidOrderQuantity } from '../../shared/orderQuantity.js';

describe('план отмотки кабеля', () => {
  const item = {
    cutToLength: true,
    title: 'Кабель',
    unit: 'м',
    quantity: 200,
    preferredCutOfferId: 1,
    cutOffers: [
      { id: 1, sku: 'A', stock: 138, price: 200 },
      { id: 2, sku: 'B', stock: 406, price: 100 },
    ],
  };

  it('выбирает один подходящий остаток даже при выборе меньшего остатка', () => {
    expect(planCableCut(item).parts).toMatchObject([{ id: 2, quantity: 200 }]);
  });

  it('сохраняет выбранный остаток, если длина в него помещается', () => {
    expect(planCableCut({ ...item, quantity: 120 }).parts).toMatchObject([
      { id: 1, quantity: 120 },
    ]);
  });

  it('берёт дробные остатки полностью, если вместе они составляют нужную длину', () => {
    const cutOffers = [
      { ...item.cutOffers[0], stock: 99.25 },
      { ...item.cutOffers[1], stock: 100.75 },
    ];
    const rows = quoteCutItems({ ...item, cutOffers });
    expect(rows.map((row) => row.quantity)).toEqual([100.75, 99.25]);
    expect(rows.every(isValidOrderQuantity)).toBe(true);
  });

  it('может отмотать дробную часть последнего остатка для точного целого метража', () => {
    const cutOffers = [
      { ...item.cutOffers[0], stock: 99.5 },
      { ...item.cutOffers[1], stock: 100.75 },
    ];
    const rows = quoteCutItems({ ...item, cutOffers });
    expect(rows.map((row) => row.quantity)).toEqual([100.75, 99.25]);
    expect(rows[1]).toMatchObject({ cutFromStock: true });
    expect(rows.every(isValidOrderQuantity)).toBe(true);
    expect(isValidOrderQuantity({ ...rows[1], cutFromStock: false })).toBe(false);
  });

  it('сохраняет исходную длину для запроса при недостаточном общем остатке', () => {
    expect(quoteCutItems({ ...item, quantity: 600 })).toMatchObject([
      { manual: true, quantity: 600, price: 0 },
    ]);
  });
});
