import { prepareProductDetail } from '../../lib/productPresentation.js';
// @vitest-environment jsdom
import '../test/renderTestSetup.js';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  fetchProductBySlug,
  fetchProducts,
  fetchRelatedProducts,
} from '../lib/productsApi';
import { useCartStore } from '../store/useCartStore';
import ProductPage from './ProductPage';
import { quoteCutItems } from '../lib/cableCut.js';

vi.mock('../lib/productsApi', () => ({
  fetchProductBySlug: vi.fn(),
  fetchProducts: vi.fn(),
  fetchRelatedProducts: vi.fn(),
}));
const product = {
  id: 1,
  slug: 'vvg-4x95',
  sku: 'YU-1',
  title: 'ВВГ 4х95',
  mark: 'ВВГ',
  cores: 4,
  crossSection: 95,
  price: 120.5,
  unit: 'м',
  stock: 50,
  category: 'Силовой кабель',
  specs: { Сечение: '95 мм²' },
};
function setup() {
  return render(
    <MemoryRouter initialEntries={['/product/vvg-4x95']}>
      <Routes>
        <Route path="/product/:slug" element={<ProductPage />} />
      </Routes>
    </MemoryRouter>
  );
}
// API fixtures include the presentation metadata now supplied by the handler.
function mockProductResponse(item) {
  fetchProductBySlug.mockResolvedValue(prepareProductDetail(item));
}

beforeEach(() => {
  vi.clearAllMocks();
  useCartStore.setState({ items: [] });
  mockProductResponse(product);
  fetchRelatedProducts.mockResolvedValue([]);
  fetchProducts.mockResolvedValue({
    items: [],
    meta: { pagination: { totalPages: 1 } },
  });
});

describe('ProductPage purchase and variants', () => {
  it('сохраняет метраж и выбирает цельный остаток, а при необходимости показывает отрезки', async () => {
    mockProductResponse({
      ...product,
      stock: 544,
      selectedOfferId: 2,
      offers: [
        { id: 1, slug: product.slug, sku: 'YU-1', price: 113.8, stock: 406, unit: 'м' },
        { id: 2, slug: 'second-balance', sku: 'YU-2', price: 127.1, stock: 138, unit: 'м' },
      ],
    });
    setup();
    const quantity = await screen.findByRole('spinbutton', { name: 'Количество товара' });
    const add = screen.getByRole('button', { name: 'Добавить в корзину' });
    fireEvent.change(quantity, { target: { value: '200' } });
    expect(quantity).toHaveValue(200);
    expect(screen.getByRole('radio', { name: 'Выбрать остаток YU-1' })).toBeChecked();
    fireEvent.click(add);
    expect(quoteCutItems(useCartStore.getState().items[0])).toMatchObject([
      { id: 1, sku: 'YU-1', quantity: 200, price: 113.8 },
    ]);

    useCartStore.getState().clearCart();
    fireEvent.change(quantity, { target: { value: '500' } });
    expect(screen.getByText(/доступно отдельными отрезками: 406 м \+ 94 м/i))
      .toHaveTextContent('Самый длинный остаток — 406 м.');
    fireEvent.click(add);
    expect(quoteCutItems(useCartStore.getState().items[0])).toMatchObject([
      { id: 1, quantity: 406, comment: expect.stringContaining('Отрезок 1 из 2') },
      { id: 2, quantity: 94, comment: expect.stringContaining('Отрезок 2 из 2') },
    ]);
  });

  it('preselects the source balance when an existing product URL is opened', async () => {
    mockProductResponse({
      ...product,
      selectedOfferId: 2,
      offers: [
        { id: 1, sku: 'YU-1', stock: 50, price: 100, unit: 'м' },
        { id: 2, sku: 'YU-2', stock: 5, price: 120, unit: 'м' },
      ],
    });
    setup();
    expect(
      await screen.findByRole('radio', { name: 'Выбрать остаток YU-2' })
    ).toBeChecked();
    expect(
      screen.getByRole('spinbutton', { name: 'Количество товара' })
    ).not.toHaveAttribute('max');
  });

  it('пересчитывает сумму и передаёт округлённый вверх метраж в корзину и КП', async () => {
    setup();
    const quantity = await screen.findByRole('spinbutton', {
      name: 'Количество товара',
    });
    fireEvent.change(quantity, { target: { value: '12.5' } });
    expect(
      document
        .querySelector('.product-page__total strong')
        .textContent.replace(/\s/g, '')
    ).toBe('1566,50₽');
    fireEvent.click(screen.getByRole('button', { name: 'Добавить в корзину' }));
    expect(useCartStore.getState().items[0]).toMatchObject({
      id: 'cut:1',
      preferredCutOfferId: 1,
      quantity: 13,
      price: 120.5,
    });
    const onQuote = vi.fn();
    window.addEventListener('open-cart-quote-modal', onQuote);
    fireEvent.click(
      screen.getByRole('button', { name: 'Запросить КП по этой позиции' })
    );
    expect(onQuote.mock.calls[0][0].detail.items[0]).toMatchObject({
      quantity: 13,
      sku: 'YU-1',
    });
    window.removeEventListener('open-cart-quote-modal', onQuote);
  });
  it('отправляет необходимый метраж на расчёт, когда товар отсутствует', async () => {
    mockProductResponse({ ...product, stock: 0 });
    const onQuote = vi.fn();
    window.addEventListener('open-cart-quote-modal', onQuote);
    try {
      setup();
      const length = await screen.findByRole('spinbutton', { name: 'Количество товара' });
      fireEvent.change(length, { target: { value: '200' } });
      expect(screen.getByText(/200 м сейчас нет в наличии/i)).toBeVisible();
      fireEvent.click(screen.getByRole('button', { name: 'Запросить КП по этой позиции' }));
      expect(quoteCutItems(onQuote.mock.calls[0][0].detail.items[0])).toMatchObject([
        { sku: 'YU-1', manual: true, quantity: 200, price: 0 },
      ]);
    } finally {
      window.removeEventListener('open-cart-quote-modal', onQuote);
    }
  });

  it('не показывает нулевую сумму у товара без цены', async () => {
    mockProductResponse({ ...product, price: 0 });
    setup();
    expect(await screen.findByText('Цена по запросу')).toBeVisible();
    expect(document.querySelector('.product-page__total')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Добавить в корзину' }));
    expect(useCartStore.getState().items[0].price).toBe(0);
  });
  it('загружает следующие страницы марки и обновляет товар при выборе варианта', async () => {
    const other = {
      ...product,
      id: 2,
      slug: 'vvg-4x70',
      title: 'ВВГ 4х70',
      crossSection: 70,
      price: 80,
    };
    fetchProducts
      .mockResolvedValueOnce({
        items: [product],
        meta: { pagination: { totalPages: 2 } },
      })
      .mockResolvedValueOnce({ items: [other] });
    fetchProductBySlug.mockImplementation(async (slug) =>
      prepareProductDetail(slug === other.slug ? other : product)
    );
    setup();
    const link = await screen.findByRole('link', {
      name: 'Сечение жилы, мм²: 70',
    });
    expect(fetchProducts).toHaveBeenCalledWith(
      expect.any(AbortSignal),
      expect.objectContaining({ page: 2, mark: 'ВВГ' })
    );
    fireEvent.change(
      screen.getByRole('spinbutton', { name: 'Количество товара' }),
      { target: { value: '20' } }
    );
    fireEvent.click(link);
    expect(
      await screen.findByRole('heading', { level: 1, name: other.title })
    ).toBeVisible();
    await waitFor(() =>
      expect(
        screen.getByRole('spinbutton', { name: 'Количество товара' })
      ).toHaveValue(1)
    );
  });
  it('оставляет заказ доступным, когда список вариантов не загрузился', async () => {
    fetchProducts.mockRejectedValue(new Error('network error'));
    setup();
    expect(
      await screen.findByRole('button', { name: 'Добавить в корзину' })
    ).toBeVisible();
    expect(
      await screen.findByRole('link', { name: 'Сечение жилы, мм²: 95' })
    ).toHaveAttribute('aria-current', 'page');
  });
});
