const formatLength = (quantity) =>
  Number(quantity).toLocaleString('ru-RU', { maximumFractionDigits: 6 });

export function isCutToLength(product) {
  return !product?.manual && product?.unit?.trim().toLowerCase() === 'м';
}

export function cableCutItem(product, preferred, quantity) {
  return {
    ...preferred,
    id: `cut:${preferred.id}`,
    quantity,
    cutToLength: true,
    preferredCutOfferId: preferred.id,
    cutOffers: (product.offers?.length ? product.offers : [preferred]).map(
      ({ id, sku, slug, stock, price }) => ({ id, sku, slug, stock, price })
    ),
  };
}

export function planCableCut(item, remainingStock = new Map()) {
  const quantity = Number(item.quantity);
  const offers = item.cutOffers
    .map((offer) => ({ ...offer, stock: remainingStock.get(offer.id) ?? Number(offer.stock) }))
    .filter((offer) => offer.stock > 0);
  const fits = offers.filter((offer) => offer.stock >= quantity);
  const whole =
    fits.find((offer) => offer.id === item.preferredCutOfferId) ??
    fits.sort((a, b) => a.stock - b.stock)[0];
  if (whole) return { parts: [{ ...whole, quantity }], message: '' };

  const parts = [];
  let remaining = quantity;
  for (const offer of offers.sort((a, b) => b.stock - a.stock)) {
    const length = Math.min(offer.stock, remaining);
    parts.push({ ...offer, quantity: length });
    remaining = Number((remaining - length).toPrecision(15));
    if (remaining <= Number.EPSILON * quantity) {
      remaining = 0;
      break;
    }
  }
  if (remaining > 0) {
    return {
      parts: [],
      message: `${formatLength(quantity)} м сейчас нет в наличии. Отправьте заявку, чтобы уточнить возможность поставки.`,
    };
  }
  const lengths = parts.map((part) => `${formatLength(part.quantity)} м`).join(' + ');
  const reason = `Цельного отрезка на ${formatLength(quantity)} м нет. Самый длинный остаток — ${formatLength(parts[0].stock)} м.`;
  return {
    parts,
    message: `${reason} Доступно отдельными отрезками: ${lengths}.`,
  };
}

export function planCartCableCuts(items) {
  const remainingStock = new Map();
  for (const item of items) {
    for (const offer of item.cutOffers || []) {
      remainingStock.set(offer.id, Math.min(
        remainingStock.get(offer.id) ?? Infinity,
        Number(offer.stock) || 0
      ));
    }
  }
  for (const item of items) {
    if (!item.cutToLength && !item.manual && remainingStock.has(item.id)) {
      remainingStock.set(item.id, remainingStock.get(item.id) - Number(item.quantity));
    }
  }
  const plans = items.map(() => null);
  const allocate = (item, index) => {
    const plan = planCableCut(item, remainingStock);
    plans[index] = plan;
    for (const { id, quantity } of plan.parts) {
      remainingStock.set(id, Number((remainingStock.get(id) - quantity).toPrecision(15)));
    }
  };
  items.forEach((item, index) => {
    if (item.cutToLength && remainingStock.get(item.preferredCutOfferId) >= item.quantity) {
      allocate(item, index);
    }
  });
  items.forEach((item, index) => {
    if (item.cutToLength && !plans[index]) allocate(item, index);
  });
  return plans;
}

export function quoteCutItems(item, plan = item.cutToLength ? planCableCut(item) : null) {
  if (!plan) return [item];
  const base = { title: item.title, category: item.category, unit: item.unit };
  if (!plan.parts.length) {
    return [{
      ...base,
      sku: item.sku,
      manual: true,
      quantity: item.quantity,
      price: 0,
      comment: plan.message,
    }];
  }
  return plan.parts.map((part, index) => {
    const stock = Number(item.cutOffers.find((offer) => offer.id === part.id)?.stock ?? part.stock);
    return {
      ...base,
      ...part,
      stock,
      ...(!Number.isInteger(part.quantity) && part.quantity !== stock
        ? { cutFromStock: true }
        : {}),
      ...(plan.parts.length > 1
        ? { cutGroup: item.preferredCutOfferId ?? item.id, comment: `Отрезок ${index + 1} из ${plan.parts.length}` }
        : {}),
    };
  });
}
