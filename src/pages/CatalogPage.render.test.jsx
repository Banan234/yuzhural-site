// @vitest-environment jsdom
// Файл проверяет рендер страницы каталога, фильтры, состояния загрузки и SEO-элементы.

import '../test/renderTestSetup.js';
import {
  MemoryRouter,
  Route,
  Routes,
  createMemoryRouter,
  RouterProvider,
} from 'react-router-dom';
import { act, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchProducts } from '../lib/productsApi.js';
import { SITE_URL } from '../lib/siteConfig.js';
import { toCanonicalSitePath } from '../lib/canonicalPaths.js';
import { PrerenderDataProvider } from '../lib/prerenderData.jsx';
import CatalogPage, {
  doesCatalogPrerenderDataMatchQuery,
} from './CatalogPage.jsx';

vi.mock('../lib/productsApi.js', () => ({
  fetchProducts: vi.fn(),
}));

function renderCatalogPage(initialEntry = '/catalog', prerenderData = {}) {
  render(
    <PrerenderDataProvider data={prerenderData}>
      <MemoryRouter
        initialEntries={[initialEntry]}
        future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
      >
        <Routes>
          <Route path="/catalog" element={<CatalogPage />} />
          <Route path="/catalog/:slug" element={<CatalogPage />} />
        </Routes>
      </MemoryRouter>
    </PrerenderDataProvider>
  );
}

it('offers an explicit correction without replacing the query', async () => {
  fetchProducts.mockResolvedValue({
    items: [],
    meta: {
      total: 0,
      search: {
        matchedBeforeFilters: 0,
        corrections: [{ query: 'ВВГ 3х2.5', count: 4 }],
      },
    },
  });
  renderCatalogPage('/catalog/?search=ddu%203х2.5');
  const correction = await screen.findByRole('link', { name: 'ВВГ 3х2.5' });
  expect(correction.getAttribute('href')).toBe(
    `/catalog/?${new URLSearchParams({ search: 'ВВГ 3х2.5' })}`
  );
  expect(screen.getByRole('status')).toHaveTextContent('ddu 3х2.5');
});

it('explains when filters hide existing search matches', async () => {
  fetchProducts.mockResolvedValue({
    items: [],
    meta: { total: 0, search: { matchedBeforeFilters: 4, corrections: [] } },
  });
  renderCatalogPage('/catalog/?search=ВВГ%20185&priceMin=99999');
  expect(
    await screen.findByRole('link', { name: 'Показать без фильтров' })
  ).toHaveAttribute(
    'href',
    `/catalog/?${new URLSearchParams({ search: 'ВВГ 185' })}`
  );
});

it('explains an empty task search and carries the original query into the request', async () => {
  const query = 'кабель для розеток 3×1,5';
  fetchProducts.mockResolvedValue({
    items: [],
    meta: {
      total: 0,
      search: {
        query,
        matchedBeforeFilters: 0,
        task: {
          label: 'Розетки',
          questions: ['Уточните нагрузку.'],
          categories: [{ slug: 'silovoy-kabel', title: 'Силовой кабель' }],
        },
      },
    },
  });
  renderCatalogPage(`/catalog/?${new URLSearchParams({ search: query })}`);
  expect(await screen.findByText('Задача поиска — Розетки')).toBeVisible();
  expect(screen.getByText('Уточните нагрузку.')).toBeVisible();
  expect(screen.getByRole('link', { name: 'Смотреть раздел «Силовой кабель»' }))
    .toHaveAttribute('href', '/catalog/silovoy-kabel/');
  const listener = vi.fn();
  window.addEventListener('open-lead-modal', listener, { once: true });
  try {
    screen.getByRole('button', { name: 'Помогите подобрать кабель' }).click();
    expect(listener.mock.calls[0][0].detail.comment).toContain(query);
  } finally {
    window.removeEventListener('open-lead-modal', listener);
  }
});

beforeEach(() => {
  fetchProducts.mockReset();
  fetchProducts.mockResolvedValue({
    items: [],
    meta: {
      total: 0,
      catalogCount: 0,
      catalogSections: [
        {
          slug: 'kabel-i-provod',
          name: 'Кабель и провод',
          categories: [],
        },
      ],
    },
  });
});

describe('CatalogPage', () => {
  it.each([
    ['kabeli-peredachi-dannykh', 'Кабели передачи данных'],
    ['lan-kabeli', 'LAN-кабели — витая пара'],
    ['kabeli-svyazi', 'Кабели связи'],
  ])('открывает товары и правильного родителя для %s', async (slug, title) => {
    renderCatalogPage(`/catalog/${slug}`);
    await waitFor(() =>
      expect(fetchProducts).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ category: slug })
      )
    );
    expect(
      screen.getByRole('heading', { level: 1, name: title })
    ).toBeInTheDocument();
    expect(document.querySelectorAll('.subcategory-card')).toHaveLength(0);
    if (slug !== 'kabeli-peredachi-dannykh')
      expect(
        screen.getByRole('link', { name: 'Кабели передачи данных' })
      ).toHaveAttribute('href', '/catalog/kabeli-peredachi-dannykh');
  });
  it('открывает все нагревательные товары сразу и сохраняет родителя подкатегории', async () => {
    renderCatalogPage('/catalog/kabeli-nagrevatelnye');
    await waitFor(() =>
      expect(fetchProducts).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ category: 'kabeli-nagrevatelnye' })
      )
    );
    expect(
      screen.getByRole('heading', { level: 1, name: 'Кабели нагревательные' })
    ).toBeInTheDocument();
    expect(document.querySelectorAll('.subcategory-card')).toHaveLength(0);
  });

  it('показывает родителя саморегулирующихся кабелей', async () => {
    renderCatalogPage('/catalog/samoreguliruyushchiesya-kabeli');
    await waitFor(() =>
      expect(fetchProducts).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ category: 'samoreguliruyushchiesya-kabeli' })
      )
    );
    expect(
      screen.getByRole('link', { name: 'Кабели нагревательные' })
    ).toHaveAttribute('href', '/catalog/kabeli-nagrevatelnye');
  });
  it('открывает товары общего раздела управления и контроля сразу', async () => {
    fetchProducts.mockResolvedValue({
      items: [
        {
          id: 3,
          slug: 'kvvg-7x1',
          title: 'КВВГ 7х1',
          mark: 'КВВГ',
          price: 100,
          stock: 10,
        },
      ],
      meta: {
        total: 1,
        pagination: { page: 1, limit: 30, total: 1, totalPages: 1 },
        catalogSections: [],
      },
    });
    renderCatalogPage('/catalog/kontrolnyy-kabel');
    expect(
      await screen.findByRole('link', { name: 'КВВГ 7х1' })
    ).toHaveAttribute('href', '/product/kvvg-7x1');
    expect(
      screen.getByRole('heading', {
        level: 1,
        name: 'Кабель управления и контроля',
      })
    ).toBeInTheDocument();
    expect(document.querySelectorAll('.subcategory-card')).toHaveLength(0);
  });

  it('показывает общий раздел родителем объединённой сигнализации', async () => {
    renderCatalogPage('/catalog/signalno-blokirovochnye');
    await waitFor(() =>
      expect(fetchProducts).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ category: 'signalno-blokirovochnye' })
      )
    );
    expect(
      screen.getByRole('heading', {
        level: 1,
        name: 'Кабель для сигнализации и блокировки',
      })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'Кабель управления и контроля' })
    ).toHaveAttribute('href', '/catalog/kontrolnyy-kabel');
  });

  it('сразу показывает товары проводов, а подкатегории доступны по отдельным ссылкам', async () => {
    fetchProducts.mockResolvedValue({
      items: [
        {
          id: 2,
          slug: 'pugv-1x2-5',
          title: 'ПуГВ 1х2,5',
          mark: 'ПуГВ',
          price: 50,
          stock: 10,
        },
      ],
      meta: {
        total: 1,
        pagination: { page: 1, limit: 30, total: 1, totalPages: 1 },
        catalogSections: [
          {
            slug: 'kabel-i-provod',
            name: 'Кабель и провод',
            categories: [
              {
                slug: 'provoda',
                name: 'Провода',
                subcategories: [{ slug: 'provoda-ustanovochnye', count: 1 }],
              },
            ],
          },
        ],
      },
    });
    renderCatalogPage('/catalog/provoda');
    expect(
      await screen.findByRole('link', { name: 'ПуГВ 1х2,5' })
    ).toHaveAttribute('href', '/product/pugv-1x2-5');
    expect(document.querySelectorAll('.subcategory-card')).toHaveLength(0);
  });

  it('сразу показывает товары силового кабеля вместо подкатегорий', async () => {
    fetchProducts.mockResolvedValue({
      items: [
        {
          id: 1,
          slug: 'vvg-3x2-5',
          title: 'ВВГ 3х2,5',
          mark: 'ВВГ',
          price: 100,
          stock: 10,
        },
      ],
      meta: {
        total: 1,
        pagination: { page: 1, limit: 30, total: 1, totalPages: 1 },
        catalogSections: [
          {
            slug: 'kabel-i-provod',
            name: 'Кабель и провод',
            categories: [
              {
                slug: 'silovoy-kabel',
                name: 'Силовой кабель',
                subcategories: [{ slug: 'silovoy-kabel-spe', count: 1 }],
              },
            ],
          },
        ],
      },
    });
    renderCatalogPage('/catalog/silovoy-kabel');
    expect(
      await screen.findByRole('link', { name: 'ВВГ 3х2,5' })
    ).toHaveAttribute('href', '/product/vvg-3x2-5');
    expect(fetchProducts).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ category: 'silovoy-kabel' })
    );
    expect(document.querySelectorAll('.subcategory-card')).toHaveLength(0);
    expect(screen.queryByText(/Найдено:/)).not.toBeInTheDocument();
  });

  it('открывает выдачу подкатегории с родителем в хлебных крошках', async () => {
    renderCatalogPage('/catalog/silovoy-kabel-bronirovannyy');
    await waitFor(() =>
      expect(fetchProducts).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ category: 'silovoy-kabel-bronirovannyy' })
      )
    );
    expect(
      screen.getByRole('heading', {
        level: 1,
        name: 'Кабель бронированный силовой',
      })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'Силовой кабель' })
    ).toHaveAttribute('href', '/catalog/silovoy-kabel');
    expect(document.querySelectorAll('.subcategory-card')).toHaveLength(0);
  });
  it('оставляет общий h1 на /catalog, даже если API вернул одну секцию', async () => {
    renderCatalogPage();

    await waitFor(() => expect(fetchProducts).toHaveBeenCalled());

    expect(
      screen.getByRole('heading', { level: 1, name: 'Каталог продукции' })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { level: 1, name: 'Кабель и провод' })
    ).not.toBeInTheDocument();
    expect(document.querySelector('link[rel="canonical"]')).toHaveAttribute(
      'href',
      `${SITE_URL}${toCanonicalSitePath('/catalog')}`
    );
  });

  it('не делает fetch, если prerender data совпадает с /catalog', () => {
    const prerenderData = {
      catalog: {
        path: '/catalog',
        items: [
          {
            id: 1,
            slug: 'vvg-3x2-5',
            title: 'ВВГ 3х2,5',
            mark: 'ВВГ',
            price: 100,
            stock: 10,
          },
        ],
        catalogSections: [],
        meta: {
          total: 1,
          catalogCount: 1,
          pagination: { page: 1, limit: 30, total: 1, totalPages: 1 },
        },
      },
    };

    renderCatalogPage('/catalog', prerenderData);

    expect(fetchProducts).not.toHaveBeenCalled();
    expect(screen.getByText('ВВГ 3х2,5')).toBeInTheDocument();
  });

  it('не показывает prerender-товары, если query не совпадает с /catalog', () => {
    fetchProducts.mockReturnValue(new Promise(() => {}));
    const prerenderData = {
      catalog: {
        path: '/catalog',
        items: [
          {
            id: 1,
            slug: 'vvg-3x2-5',
            title: 'ВВГ 3х2,5',
            mark: 'ВВГ',
            price: 100,
            stock: 10,
          },
        ],
        catalogSections: [],
        meta: {
          total: 1,
          catalogCount: 1,
          pagination: { page: 1, limit: 30, total: 1, totalPages: 1 },
        },
      },
    };

    renderCatalogPage('/catalog?search=кг', prerenderData);

    expect(screen.queryByText('ВВГ 3х2,5')).not.toBeInTheDocument();
    expect(
      screen.getByText('Подготавливаем товары из прайса...')
    ).toBeInTheDocument();
    expect(fetchProducts).toHaveBeenCalledTimes(1);
  });

  it('считает prerender data неподходящими при фильтрах или другой странице', () => {
    const prerenderData = {
      path: '/catalog',
      meta: {
        pagination: { page: 1, limit: 30 },
      },
    };

    expect(
      doesCatalogPrerenderDataMatchQuery({
        activeCategoryParam: '',
        prerenderData,
        productQueryOptions: { limit: 30 },
      })
    ).toBe(true);
    expect(
      doesCatalogPrerenderDataMatchQuery({
        activeCategoryParam: '',
        prerenderData,
        productQueryOptions: { limit: 30, page: 2 },
      })
    ).toBe(false);
    expect(
      doesCatalogPrerenderDataMatchQuery({
        activeCategoryParam: '',
        prerenderData,
        productQueryOptions: { limit: 30, search: 'ввг' },
      })
    ).toBe(false);
    expect(
      doesCatalogPrerenderDataMatchQuery({
        activeCategoryParam: '',
        prerenderData,
        productQueryOptions: { limit: 30, mark: 'ВВГ' },
      })
    ).toBe(false);
  });

  it('передаёт точную марку из перечня в API и показывает её в выдаче', async () => {
    renderCatalogPage('/catalog?search=ЗКП&mark=ЗКП');

    await waitFor(() =>
      expect(fetchProducts).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ search: 'ЗКП', mark: 'ЗКП' })
      )
    );
    expect(screen.getByText(/Марка «ЗКП»/)).toBeInTheDocument();
  });

  it('передает расширенные фильтры для категории силового кабеля из общего каталога', async () => {
    renderCatalogPage(
      '/catalog?category=silovoy-kabel&powerGroup=Сшитый+полиэтилен+%28XLPE%29&appType=силовой&spe=1'
    );

    await waitFor(() => expect(fetchProducts).toHaveBeenCalled());

    expect(fetchProducts.mock.calls[0][1]).toMatchObject({
      category: 'silovoy-kabel',
      powerGroup: 'Сшитый полиэтилен (XLPE)',
      appType: 'силовой',
      spe: '1',
    });
  });

  it('показывает 404 для несуществующего category slug и не делает fetch', () => {
    renderCatalogPage('/catalog/__missing__');

    expect(
      screen.getByRole('heading', { level: 1, name: 'Страница не найдена' })
    ).toBeInTheDocument();
    expect(fetchProducts).not.toHaveBeenCalled();
  });

  it('рендерит section slug из sitemap как валидный route', async () => {
    renderCatalogPage('/catalog/kabel-i-provod');

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Кабель и провод' })
    ).toBeInTheDocument();
    expect(fetchProducts).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ category: 'kabel-i-provod' })
    );
  });
});

it.each(['appType', 'spe'])(
  'does not reuse unfiltered category data for %s',
  async (key) => {
    fetchProducts.mockReturnValue(new Promise(() => {}));
    renderCatalogPage(`/catalog/silovoy-kabel?${key}=1`, {
      catalog: {
        path: '/catalog/silovoy-kabel',
        items: [
          {
            id: 1,
            slug: 'wrong',
            title: 'Wrong old row',
            price: 100,
            stock: 1,
          },
        ],
        meta: { pagination: { page: 1, limit: 30 } },
      },
    });
    expect(screen.queryByText('Wrong old row')).not.toBeInTheDocument();
    expect(
      screen.getByText('Подготавливаем товары из прайса...')
    ).toBeInTheDocument();
    await waitFor(() => expect(fetchProducts).toHaveBeenCalled());
    expect(fetchProducts.mock.calls[0][1][key]).toBe('1');
  }
);

it('binds each result to its URL and ignores a late response even if transport ignores abort', async () => {
  const pending = new Map();
  fetchProducts.mockImplementation(
    (_signal, options) =>
      new Promise((resolve) => pending.set(options.search, resolve))
  );
  const router = createMemoryRouter(
    [{ path: '/catalog', element: <CatalogPage /> }],
    { initialEntries: ['/catalog?search=seed'] }
  );
  render(<RouterProvider router={router} />);
  const result = (title) => ({
    items: [{ id: 1, slug: title, title, mark: title, price: 100, stock: 3 }],
    meta: { pagination: { page: 1, limit: 30, total: 1, totalPages: 1 } },
  });
  try {
    await waitFor(() => expect(pending.has('seed')).toBe(true));
    await act(async () => pending.get('seed')(result('Seed')));
    expect(screen.getByText('Seed')).toBeInTheDocument();
    await act(async () => {
      await router.navigate('/catalog?search=slow');
    });
    expect(screen.queryByText('Seed')).not.toBeInTheDocument();
    expect(
      screen.getByText('Подготавливаем товары из прайса...')
    ).toBeInTheDocument();
    await act(async () => {
      await router.navigate('/catalog?search=latest');
    });
    await act(async () => pending.get('latest')(result('Latest')));
    expect(screen.getByText('Latest')).toBeInTheDocument();
    await act(async () => pending.get('slow')(result('WrongLate')));
    expect(screen.queryByText('WrongLate')).not.toBeInTheDocument();
    expect(screen.getByText('Latest')).toBeInTheDocument();
  } finally {
    router.dispose();
  }
});

it.each([true, false])(
  'reuses the next-page request when it finishes before navigation: %s',
  async (readyBeforeNavigation) => {
    const result = (page) => ({
      items: [{
        id: page,
        slug: `product-${page}`,
        title: `Товар ${page}`,
        mark: 'ВВГ',
        price: 100,
        stock: 3,
      }],
      meta: { pagination: { page, limit: 32, total: 33, totalPages: 2 } },
    });
    let finishPrefetch;
    fetchProducts.mockResolvedValueOnce(result(1)).mockImplementationOnce(
      () => new Promise((resolve) => { finishPrefetch = resolve; })
    );
    const router = createMemoryRouter(
      [{ path: '/catalog/:slug', element: <CatalogPage /> }],
      { initialEntries: ['/catalog/kabel-i-provod?search=ВВГ&limit=32'] }
    );
    render(<RouterProvider router={router} />);
    try {
      await waitFor(() => expect(fetchProducts).toHaveBeenCalledTimes(2));
      expect(fetchProducts.mock.calls[1][1]).toMatchObject({
        category: 'kabel-i-provod',
        page: '2',
        search: 'ВВГ',
        limit: 32,
      });
      if (readyBeforeNavigation) await act(async () => finishPrefetch(result(2)));
      await act(async () => {
        await router.navigate('/catalog/kabel-i-provod?search=ВВГ&limit=32&page=2');
      });
      if (!readyBeforeNavigation) await act(async () => finishPrefetch(result(2)));
      expect(screen.getByText('Товар 2')).toBeInTheDocument();
      expect(screen.queryByText('Товар 1')).not.toBeInTheDocument();
      expect(fetchProducts).toHaveBeenCalledTimes(2);
    } finally {
      router.dispose();
    }
  }
);
