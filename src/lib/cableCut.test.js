import { describe, expect, it } from 'vitest';
import { cableCutItem, planCableCut, planCartCableCuts, quoteCutItems } from './cableCut.js';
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

  it('keeps variant rows separate and reserves their selected stock before fallback', () => {
    const [first, second] = item.cutOffers;
    const product = { id: first.id, offers: item.cutOffers };
    const lines = [
      cableCutItem(product, first, 1),
      cableCutItem(product, second, 1),
    ];
    expect(lines[0].id).not.toBe(lines[1].id);
    for (const order of [lines, [...lines].reverse()]) {
      const plans = planCartCableCuts(order);
      expect(plans.map((plan) => plan.parts[0].id)).toEqual(order.map((line) => line.preferredCutOfferId));
      expect(plans.reduce((sum, plan) => sum + plan.parts[0].price, 0)).toBe(300);
    }

    const order = [
      cableCutItem(product, first, 140),
      cableCutItem(product, second, 405),
    ];
    const plans = planCartCableCuts(order);
    expect(plans[0].parts).toEqual([]);
    expect(plans[1].parts).toMatchObject([{ id: second.id, quantity: 405 }]);
  });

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
