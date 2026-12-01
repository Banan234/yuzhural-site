// Файл хранит состояние корзины, выбранные позиции, количество и persisted-синхронизацию.

import { createItemsStore } from './createItemsStore.js';
import { MAX_QUOTE_ITEMS } from '../../shared/quoteValidation.js';
import { PRODUCT_IMAGE_FALLBACKS } from '../../shared/productImageFallbacks.js';
import { isGeneratedCableImage } from '../../shared/generatedCableImagePath.js';
import { clampCartQuantity } from '../lib/cartQuantity.js';

export const MAX_CART_ITEMS = MAX_QUOTE_ITEMS;

// JSON persistence drops this marker. Restored images still require catalog lookup.
export const LIVE_CART_IMAGE = Symbol('liveCartImage');

// Date.now() даёт коллизию при быстрых кликах (двойной клик «Добавить»
// на одной миллисекунде → одинаковый id, и updateItemQuantity дёргает обе строки).
function createManualId() {
  if (
    typeof crypto !== 'undefined' &&
    typeof crypto.randomUUID === 'function'
  ) {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export const useCartStore = createItemsStore({
  name: 'yuzhural-cart',
  version: 1,
  withQuantity: true,
  maxItems: MAX_CART_ITEMS,
  normalizeQuantity: clampCartQuantity,
  normalizeStoredItem: (item) => {
    const preferred = item.cutToLength
      ? item.cutOffers?.find((offer) => offer.id === item.preferredCutOfferId)
      : undefined;
    return {
      ...item,
      ...(item.cutToLength && item.preferredCutOfferId != null
        ? { id: `cut:${item.preferredCutOfferId}` }
        : {}),
      ...(preferred ? {
        sku: preferred.sku || item.sku,
        slug: preferred.slug || item.slug,
        price: preferred.price ?? item.price,
      } : {}),
      quantity: clampCartQuantity(item, item.quantity),
    };
  },
  prepareItem: (product) => ({
    ...product,
    ...(!product.manual && isGeneratedCableImage(product.image)
      ? { [LIVE_CART_IMAGE]: product.image }
      : {}),
    quantity: clampCartQuantity(product, product.quantity || 1),
  }),
  mergeItem: (existingItem, product) => ({
    ...existingItem,
    ...(product.image
      ? { image: product.image, [LIVE_CART_IMAGE]: product[LIVE_CART_IMAGE] }
      : {}),
    ...(product.cutToLength ? {
      cutToLength: true,
      cutOffers: product.cutOffers,
      preferredCutOfferId: product.preferredCutOfferId,
    } : {}),
    stock: product.stock ?? existingItem.stock,
    quantity: clampCartQuantity(
      {
        ...existingItem,
        cutToLength: product.cutToLength || existingItem.cutToLength,
        stock: product.stock ?? existingItem.stock,
      },
      existingItem.quantity + (product.quantity || 1)
    ),
  }),
  createExtraActions: ({ set, get }) => ({
    addManualItem: (item) =>
      get().addItem({
        id: `manual-${createManualId()}`,
        slug: '',
        sku: '',
        image: PRODUCT_IMAGE_FALLBACKS.nonCable,
        category: 'Ручная позиция',
        price: 0,
        unit: 'м',
        manual: true,
        ...item,
        quantity: item.quantity || 1,
      }),

    clearCart: () => get().clearItems(),

    // Сверяет каталожные позиции в корзине с актуальным состоянием каталога.
    // Принимает результат POST /api/products/lookup. Ручные позиции и
    // позиции без числового id (legacy) пропускаются. Возвращает сводку для UI.
    syncWithCatalog: ({ found, missing, pending }) => {
      const foundById = new Map(
        (Array.isArray(found) ? found : []).map((item) => [item.id, item])
      );
      const missingSet = new Set(
        (Array.isArray(missing) ? missing : []).map((id) => Number(id))
      );

      const pendingSet = new Set((pending || []).map(Number));
      const summary = {
        removed: [],
        pending: [],
        priceChanged: [],
        quantityChanged: [],
        slugChanged: 0,
      };

      set((state) => {
        const nextItems = [];
        for (const cartItem of state.items) {
          if (cartItem.manual) {
            nextItems.push(cartItem);
            continue;
          }
          if (cartItem.cutToLength) {
            const freshGroup = cartItem.cutOffers
              .map((offer) => foundById.get(Number(offer.id))?.cutOffers)
              .find((offers) => offers?.length);
            const cutOffers = (freshGroup || cartItem.cutOffers).map((offer) => {
              const fresh = foundById.get(Number(offer.id));
              if (fresh) {
                const { id, sku, slug, stock, price } = fresh;
                return { id, sku, slug, stock, price };
              }
              if (missingSet.has(Number(offer.id)) || pendingSet.has(Number(offer.id))) {
                return { ...offer, stock: 0 };
              }
              return offer;
            });
            const current = cutOffers.find((offer) => offer.id === cartItem.preferredCutOfferId);
            nextItems.push({
              ...cartItem,
              cutOffers,
              ...(current ? { sku: current.sku || cartItem.sku, slug: current.slug || cartItem.slug } : {}),
            });
            continue;
          }
          const id = Number(cartItem.id);
          if (!Number.isFinite(id) || id <= 0) {
            // Старые корзины без числовых id — оставляем как есть, пусть
            // пользователь увидит и сам решит. Не трогаем — не наш случай.
            nextItems.push(cartItem);
            continue;
          }
          if (pendingSet.has(id)) {
            summary.pending.push({
              id,
              title: cartItem.title || cartItem.name || cartItem.mark || '',
            });
            continue;
          }
          if (missingSet.has(id)) {
            summary.removed.push({
              id,
              title: cartItem.title || cartItem.name || cartItem.mark || '',
            });
            continue;
          }
          const fresh = foundById.get(id);
          if (!fresh) {
            // Не было ни в found, ни в missing → не сверяли (например, обрезано
            // лимитом). Оставляем без изменений.
            nextItems.push(cartItem);
            continue;
          }
          if (
            Number(cartItem.price) !== Number(fresh.price) &&
            Number(fresh.price) > 0
          ) {
            summary.priceChanged.push({
              id,
              title: fresh.title || cartItem.title,
              priceBefore: Number(cartItem.price) || 0,
              priceAfter: Number(fresh.price),
            });
          }
          if (cartItem.slug && fresh.slug && cartItem.slug !== fresh.slug) {
            summary.slugChanged += 1;
          }
          const quantity = clampCartQuantity(
            { ...cartItem, unit: fresh.unit || cartItem.unit, stock: fresh.stock },
            cartItem.quantity
          );
          if (quantity !== cartItem.quantity) {
            summary.quantityChanged.push({
              id,
              title: fresh.title || cartItem.title,
              before: cartItem.quantity,
              after: quantity,
              unit: fresh.unit || cartItem.unit,
            });
          }
          nextItems.push({
            ...cartItem,
            slug: fresh.slug || cartItem.slug,
            sku: fresh.sku || cartItem.sku,
            title: fresh.title || cartItem.title,
            category: fresh.category || cartItem.category,
            price: Number(fresh.price) || 0,
            unit: fresh.unit || cartItem.unit,
            stock: fresh.stock,
            quantity,
            image: fresh.image || cartItem.image,
            ...(isGeneratedCableImage(fresh.image || cartItem.image)
              ? { [LIVE_CART_IMAGE]: fresh.image }
              : {}),
          });
        }
        return { items: nextItems.filter((item) => item.quantity > 0) };
      });

      return summary;
    },
  }),
});
