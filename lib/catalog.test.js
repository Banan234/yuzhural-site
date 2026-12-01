// Файл покрывает серверную сборку каталога, нормализацию данных и стабильность выходной структуры.

import { describe, expect, it } from 'vitest';
import { createCatalogStore } from './catalog.js';

const PRODUCTS_FILE = 'products.json';
const PRICE_OVERRIDES_FILE = 'priceOverrides.json';
const CATALOG_OVERRIDES_FILE = 'catalogOverrides.json';

function createMemoryFs(initialFiles) {
  const files = new Map(Object.entries(initialFiles));
  let nextIno = 1;

  function normalizeFile(file) {
    const body = String(file.body ?? '');
    return {
      body,
      mtimeMs: file.mtimeMs ?? 1,
      ctimeMs: file.ctimeMs ?? file.mtimeMs ?? 1,
      size: file.size ?? Buffer.byteLength(body),
      ino: file.ino ?? nextIno++,
    };
  }

  for (const [filePath, file] of files) {
    files.set(filePath, normalizeFile(file));
  }

  return {
    setFile(filePath, body, mtimeMs, extraStat = {}) {
      files.set(filePath, normalizeFile({ body, mtimeMs, ...extraStat }));
    },
    async stat(filePath) {
      const file = files.get(filePath);
      if (!file) {
        const error = new Error(`ENOENT: ${filePath}`);
        error.code = 'ENOENT';
        throw error;
      }
      return {
        mtimeMs: file.mtimeMs,
        ctimeMs: file.ctimeMs,
        size: file.size,
        ino: file.ino,
      };
    },
    async readFile(filePath) {
      const file = files.get(filePath);
      if (!file) {
        const error = new Error(`ENOENT: ${filePath}`);
        error.code = 'ENOENT';
        throw error;
      }
      return file.body;
    },
  };
}

function createProduct(overrides = {}) {
  return {
    id: 1,
    slug: 'alpha-cable',
    sku: 'SKU-1',
    fullName: 'Alpha Cable',
    name: 'Alpha Cable',
    mark: 'ALPHA',
    category: 'Power',
    unit: 'm',
    stock: 10,
    price: 100,
    catalogSection: 'Кабель и провод',
    catalogSectionSlug: 'kabel-i-provod',
    catalogCategory: 'Power cable',
    catalogCategorySlug: 'power-cable',
    ...overrides,
  };
}

function createStoreFixture({
  products = [createProduct()],
  image = '/alpha-a.svg',
  catalogOverrides = {},
  priceMatchers = [],
} = {}) {
  const fs = createMemoryFs({
    [PRODUCTS_FILE]: { body: JSON.stringify(products), mtimeMs: 1 },
    [PRICE_OVERRIDES_FILE]: {
      body: JSON.stringify({
        matchers: priceMatchers,
        overrides: {
          'Alpha Cable': { image },
        },
      }),
      mtimeMs: 1,
    },
    [CATALOG_OVERRIDES_FILE]: {
      body: JSON.stringify(catalogOverrides),
      mtimeMs: 1,
    },
  });
  const store = createCatalogStore({
    fs,
    productsFile: PRODUCTS_FILE,
    overridesFile: PRICE_OVERRIDES_FILE,
    catalogOverridesFile: CATALOG_OVERRIDES_FILE,
  });

  return { fs, store };
}

describe('createCatalogStore', () => {
  it('automatically groups incoming balances, preserves old URLs, and refreshes every source row', async () => {
    const a = createProduct({ stock: 5, price: 100 });
    const b = createProduct({
      id: 2,
      slug: 'second-balance',
      sku: 'SKU-2',
      stock: 9,
      price: 120,
    });
    const { fs, store } = createStoreFixture({ products: [a, b] });
    const products = await store.loadCatalogProducts();
    expect(products).toHaveLength(1);
    expect(products[0]).toMatchObject({
      stock: 14,
      price: 100,
      priceVaries: true,
    });
    expect(store.getCatalogProductListItems(products)[0].offers).toHaveLength(
      2
    );
    expect(await store.findProductBySlug('second-balance')).toMatchObject({
      selectedOfferId: 2,
      slug: 'second-balance',
    });
    const c = createProduct({
      id: 3,
      slug: 'new-balance',
      sku: 'SKU-3',
      stock: 11,
      price: 130,
    });
    fs.setFile(PRODUCTS_FILE, JSON.stringify([{ ...b, price: 125 }, c]), 2);
    const next = await store.loadCatalogProducts();
    expect(next).toHaveLength(1);
    expect(next[0]).toMatchObject({ id: 2, price: 125, stock: 20 });
    expect(next[0].offers.map((offer) => offer.id)).toEqual([2, 3]);
    expect(await store.findProductBySlug('alpha-cable')).toBeNull();
    expect(await store.findProductBySlug('new-balance')).toMatchObject({
      selectedOfferId: 3,
    });
  });

  it('selects the cheapest available row on the canonical URL only', async () => {
    const { store } = createStoreFixture({
      products: [
        createProduct({ price: 127.1, stock: 138 }),
        createProduct({ id: 2, slug: 'cheapest', sku: 'SKU-2', price: 113.8, stock: 406 }),
        createProduct({ id: 3, slug: 'sold-out', sku: 'SKU-3', price: 99, stock: 0 }),
      ],
    });
    expect(await store.findProductBySlug('alpha-cable')).toMatchObject({ selectedOfferId: 2 });
    expect(await store.findProductBySlug('sold-out')).toBeNull();
  });

  it('показывает полный цвет ПУГВ, сохраняя исходное имя, SKU и URL', async () => {
    const { store } = createStoreFixture({
      products: [
        createProduct({
          id: 5050,
          sku: 'YU-0005050',
          slug: 'pugv-1h6-krasn-3wa',
          sourceName: 'ПУГВ 6 красн.',
          name: 'ПУГВ 1х6 красн.',
          fullName: 'ПУГВ 1х6 красн.',
          mark: 'ПУГВ',
          cores: 1,
          crossSection: 6,
          attributes: ['красн.'],
        }),
      ],
    });
    expect(await store.findProductBySlug('pugv-1h6-krasn-3wa')).toMatchObject({
      id: 5050,
      sku: 'YU-0005050',
      slug: 'pugv-1h6-krasn-3wa',
      sourceName: 'ПУГВ 6 красн.',
      name: 'ПУГВ 1х6 красный',
      fullName: 'ПУГВ 1х6 красный',
      title: 'ПУГВ 1х6 красный',
      shortDescription: 'ПУГВ · 1х6 мм² · красный',
      specs: { Особенности: 'красный' },
    });
  });

  it('распределяет старый каталог по силовым подкатегориям без изменения SKU и URL', async () => {
    const { store } = createStoreFixture({
      products: [
        createProduct({ mark: 'АПвБШв', catalogCategorySlug: 'silovoy-kabel' }),
        createProduct({
          id: 2,
          sku: 'SKU-2',
          slug: 'rubber',
          mark: 'КГ',
          catalogCategorySlug: 'gibkiy-kabel',
        }),
      ],
    });
    const products = await store.loadCatalogProducts();
    expect(products).toHaveLength(2);
    expect(products[0]).toMatchObject({
      sku: 'SKU-1',
      slug: 'alpha-cable',
      catalogSubcategorySlug: 'silovoy-kabel-bronirovannyy',
    });
    expect(products[1]).toMatchObject({
      sku: 'SKU-2',
      slug: 'rubber',
      catalogCategorySlug: 'silovoy-kabel',
      catalogSubcategorySlug: 'silovoy-kabel-rezinovaya-izolyaciya',
    });
    expect(store.getCatalogProductsByCategory('silovoy-kabel')).toHaveLength(2);
    expect(
      store
        .getCatalogProductsByCategory('silovoy-kabel-rezinovaya-izolyaciya')
        .map((item) => item.sku)
    ).toEqual(['SKU-2']);
    expect(store.getCatalogProductsByCategory('gibkiy-kabel')).toEqual([]);
  });
  it('groups existing products into the current special section without a new import', async () => {
    const { store } = createStoreFixture({
      products: [
        createProduct({
          id: 1,
          catalogCategorySlug: 'signalno-blokirovochnye',
          catalogSection: 'Специальные кабели',
          catalogSectionSlug: 'specialnye-kabeli',
        }),
        createProduct({ id: 2, catalogCategorySlug: 'kabeli-termoparny' }),
        createProduct({
          id: 3,
          catalogCategorySlug: 'lan-kabeli',
          catalogSection: 'Специальные кабели',
          catalogSectionSlug: 'specialnye-kabeli',
        }),
        createProduct({
          id: 4,
          catalogCategorySlug: 'kabeli-nagrevatelnye',
          catalogSection: 'Специальные кабели',
          catalogSectionSlug: 'specialnye-kabeli',
        }),
        createProduct({
          id: 5,
          catalogCategorySlug: 'kabeli-sudovye',
          catalogSection: 'Специальные кабели',
          catalogSectionSlug: 'specialnye-kabeli',
        }),
      ],
    });
    const products = await store.loadCatalogProducts();
    expect(
      store
        .getCatalogProductsByCategory('specialnye-kabeli', products)
        .map((product) => product.id)
    ).toEqual([2]);
    expect(
      products
        .filter((product) => product.id !== 2)
        .map((product) => product.catalogSectionSlug)
    ).toEqual([
      'kabel-i-provod',
      'kabel-i-provod',
      'kabel-i-provod',
      'kabel-i-provod',
    ]);
  });

  it('places the fire suffix in the cable mark without changing the product URL or source', async () => {
    const sourceName = 'ВВГ  1х2.5 нг(А)LSLtx';
    const slug = 'vvg-1h2-5-ng-a-lsltx-l6';
    const { store } = createStoreFixture({
      products: [
        createProduct({
          id: 762,
          slug,
          sourceName,
          name: 'ВВГ 1х2.5 нг(А)-LS-LTx',
          fullName: 'ВВГ 1х2.5 нг(А)-LS-LTx',
          mark: 'ВВГ',
          attributes: ['нг(А)-LS-LTx'],
          cores: 1,
          crossSection: 2.5,
        }),
      ],
    });

    const [product] = await store.loadCatalogProducts();
    expect(product).toMatchObject({
      slug,
      name: 'ВВГнг(А)-LS-LTx 1х2.5',
      fullName: 'ВВГнг(А)-LS-LTx 1х2.5',
      title: 'ВВГнг(А)-LS-LTx 1х2.5',
      sourceName,
    });
    expect(store.getCatalogProductListItems()[0].title).toBe(product.title);
  });

  it('places the screen before the fire suffix on an existing product card', async () => {
    const sourceName = 'ВВГ  3х1.5 энг(А)LS';
    const slug = 'vvg-3h1-5-eng-a-ls-5nx';
    const { store } = createStoreFixture({
      products: [
        createProduct({
          id: 7329,
          slug,
          sourceName,
          name: 'ВВГ 3х1.5 энг(А)-LS',
          fullName: 'ВВГ 3х1.5 энг(А)-LS',
          mark: 'ВВГ',
          attributes: ['Э', 'нг(А)-LS'],
          cores: 3,
          crossSection: 1.5,
        }),
      ],
    });

    const [product] = await store.loadCatalogProducts();
    expect(product).toMatchObject({
      slug,
      title: 'ВВГэнг(А)-LS 3х1.5',
      fullName: 'ВВГэнг(А)-LS 3х1.5',
      sourceName,
    });
    expect(store.getCatalogProductListItems()[0].title).toBe(product.title);
  });

  it('uses the legacy catalog until the active release is available', async () => {
    const legacyProduct = createProduct();
    const activeProduct = createProduct({
      id: 2,
      slug: 'beta-cable',
      sku: 'SKU-2',
      fullName: 'Beta Cable',
      name: 'Beta Cable',
      mark: 'BETA',
    });
    const fs = createMemoryFs({
      'legacy/products.json': { body: JSON.stringify([legacyProduct]) },
    });
    const store = createCatalogStore({
      fs,
      productsFile: 'catalog-current/products.json',
      fallbackProductsFile: 'legacy/products.json',
      overridesFile: 'legacy/priceOverrides.json',
      catalogOverridesFile: 'legacy/catalogOverrides.json',
    });

    expect((await store.loadCatalogProducts())[0].sku).toBe('SKU-1');

    fs.setFile(
      'catalog-current/products.json',
      JSON.stringify([activeProduct]),
      2
    );
    expect((await store.loadCatalogProducts())[0].sku).toBe('SKU-2');
  });

  it('keeps image overrides isolated between store instances', async () => {
    const first = createStoreFixture({ image: '/alpha-a.svg' });
    const second = createStoreFixture({ image: '/alpha-b.svg' });

    expect((await first.store.loadCatalogProducts())[0].image).toBe(
      '/alpha-a.svg'
    );
    expect((await second.store.loadCatalogProducts())[0].image).toBe(
      '/alpha-b.svg'
    );
    expect(first.store.getCatalogProductListItems()[0].image).toBe(
      '/alpha-a.svg'
    );
  });

  it('reloads products when image override mtime changes', async () => {
    const { fs, store } = createStoreFixture({ image: '/alpha-a.svg' });

    expect((await store.loadCatalogProducts())[0].image).toBe('/alpha-a.svg');

    fs.setFile(
      PRICE_OVERRIDES_FILE,
      JSON.stringify({
        overrides: {
          'Alpha Cable': { image: '/alpha-next.svg' },
        },
      }),
      2
    );

    expect((await store.loadCatalogProducts())[0].image).toBe(
      '/alpha-next.svg'
    );
  });

  it('applies catalog overrides and scoped category indexes', async () => {
    const hiddenProduct = createProduct({
      id: 2,
      slug: 'hidden-cable',
      sku: 'SKU-HIDDEN',
      fullName: 'Hidden Cable',
      name: 'Hidden Cable',
      catalogCategorySlug: 'hidden-cable',
    });
    const { store } = createStoreFixture({
      products: [createProduct(), hiddenProduct],
      catalogOverrides: {
        hide: [{ sku: 'SKU-HIDDEN' }],
        promote: [{ sku: 'SKU-1' }],
      },
    });

    const items = await store.loadCatalogProducts();

    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ sku: 'SKU-1', promoted: true });
    expect(store.getCatalogProductsByCategory('power-cable')).toEqual(items);
    expect(store.getCatalogProductListItemsByCategory('power-cable')).toEqual([
      expect.objectContaining({ sku: 'SKU-1', image: '/alpha-a.svg' }),
    ]);
  });

  it('never exposes non-cable products from a legacy import', async () => {
    const { store } = createStoreFixture({
      products: [
        createProduct(),
        createProduct({
          id: 2,
          slug: 'automatic-switch',
          sku: 'SKU-2',
          fullName: 'Автомат ВА47-29',
          name: 'Автомат ВА47-29',
          catalogSection: 'Некабельная продукция',
          catalogSectionSlug: 'nekabelnaya-produkciya',
          catalogCategory: 'Некабельная продукция',
          catalogCategorySlug: 'nekabelnaya-produkciya',
        }),
      ],
    });

    expect(await store.loadCatalogProducts()).toEqual([
      expect.objectContaining({ sku: 'SKU-1' }),
    ]);
    expect(
      await store.loadCatalogProductsByCategory('nekabelnaya-produkciya')
    ).toEqual([]);
  });

  it('reloads category index when products.json is replaced with same mtime', async () => {
    const { fs, store } = createStoreFixture();

    expect(await store.loadCatalogProductsByCategory('power-cable')).toEqual([
      expect.objectContaining({ sku: 'SKU-1' }),
    ]);

    fs.setFile(
      PRODUCTS_FILE,
      JSON.stringify([
        createProduct({
          id: 2,
          slug: 'beta-control',
          sku: 'SKU-2',
          fullName: 'Beta Control',
          name: 'Beta Control',
          mark: 'BETA',
          catalogCategory: 'Control cable',
          catalogCategorySlug: 'control-cable',
        }),
      ]),
      1,
      { ctimeMs: 2 }
    );

    expect(await store.loadCatalogProductsByCategory('power-cable')).toEqual(
      []
    );
    expect(await store.loadCatalogProductsByCategory('control-cable')).toEqual([
      expect.objectContaining({ sku: 'SKU-2' }),
    ]);
    expect(store.getCatalogProductListItemsByCategory('control-cable')).toEqual(
      [expect.objectContaining({ sku: 'SKU-2' })]
    );
  });

  it('reset clears loaded state for tests', async () => {
    const { store } = createStoreFixture();

    await store.loadCatalogProducts();
    expect(store.getCatalogProductListItems()).toHaveLength(1);

    store.reset();

    expect(store.getCatalogProductListItems()).toEqual([]);
  });

  it('preserves grouped conductor configuration in product cards', async () => {
    const { store } = createStoreFixture({
      products: [
        createProduct({
          fullName: 'РУТЕКзнг(А)LSxh(KH)14х(2х1)э ВВБ-80',
          name: 'РУТЕКзнг(А)LSxh(KH)14х(2х1)э ВВБ-80',
          mark: 'РУТЕКз',
          cores: 14,
          groupCores: 2,
          crossSection: 1,
          conductorConfiguration: '14х(2х1)',
          attributes: ['нг(А)', 'LSxh(KH)', 'Э', 'ВВБ-80'],
        }),
      ],
    });

    const [product] = await store.loadCatalogProducts();
    const [listProduct] = store.getCatalogProductListItems();

    expect(product.specs).toMatchObject({
      'Конфигурация жил': '14х(2х1)',
      Особенности: 'нг(А), LSxh(KH), Э, ВВБ-80',
    });
    expect(product.shortDescription).toContain('14х(2х1)');
    expect(product.shortDescription).not.toContain('мм²');
    expect(listProduct.conductorConfiguration).toBe('14х(2х1)');
    expect(listProduct.groupCores).toBe(2);
    expect(listProduct.attributes).toEqual(product.attributes);
  });

  it.each([
    '2х2х0,52',
    '1,8х4,0/1,92',
    '3х2,5+1х1,5',
    '2х(2х0,5)+1х(2х1)',
    '4х24 AWG',
    '3х2,5+',
  ])(
    'preserves configuration %s without inventing units',
    async (configuration) => {
      const fullName = `Кабель ${configuration} нг(А)-LS`;
      const { store } = createStoreFixture({
        products: [
          createProduct({
            fullName,
            conductorConfiguration: configuration,
            cores: 3,
            crossSection: 2.5,
            groundCores: 1,
            groundSection: 1.5,
            attributes: ['нг(А)-LS'],
            sourceName: `Исходное ${fullName}`,
            parsingWarnings: ['incomplete-specification'],
          }),
        ],
      });
      const [product] = await store.loadCatalogProducts();
      expect(product.fullName).toBe(fullName);
      expect(product.sourceName).toBe(`Исходное ${fullName}`);
      expect(product.parsingWarnings).toEqual(['incomplete-specification']);
      expect(product.specs['Конфигурация жил']).toBe(configuration);
      expect(product.shortDescription).toBe(
        `ALPHA · ${configuration} · нг(А)-LS`
      );
      expect(product.description).toContain(configuration);
      expect(product.description).not.toContain('incomplete-specification');
      expect(product.specs).not.toHaveProperty('Доп. жила');
      expect(product.specs).not.toHaveProperty('Количество жил');
    }
  );

  it('includes additional conductor sections in legacy descriptions and list data', async () => {
    const { store } = createStoreFixture({
      products: [
        createProduct({
          cores: 3,
          crossSection: 2.5,
          groundCores: 1,
          groundSection: 1.5,
          voltage: 0.66,
        }),
      ],
    });
    const [product] = await store.loadCatalogProducts();
    expect(product.shortDescription).toContain('3х2,5+1х1,5 мм²');
    expect(product.description).toContain('3х2,5+1х1,5 мм²');
    expect(product.description).toContain('0,66 кВ');
    expect(store.getCatalogProductListItems()[0]).toMatchObject({
      groundCores: 1,
      groundSection: 1.5,
      voltage: 0.66,
    });
  });

  it('restricts image and catalog overrides to matching attributes and configuration', async () => {
    const matcher = {
      mark: 'ВВГ',
      attributes: ['нг(А)-LS'],
      conductorConfiguration: '3х2,5+1х1,5',
      groundSection: 1.5,
    };
    const target = createProduct({
      id: 1,
      name: 'target',
      fullName: 'target',
      mark: 'ВВГ',
      attributes: ['нг(А)-LS'],
      conductorConfiguration: '3х2,5+1х1,5',
      groundSection: 1.5,
    });
    const products = [
      target,
      { ...target, id: 2, attributes: [] },
      { ...target, id: 3, conductorConfiguration: '3х2,5' },
      { ...target, id: 4, groundSection: 2.5 },
    ];
    const { store } = createStoreFixture({
      products,
      priceMatchers: [{ ...matcher, image: '/specific.svg' }],
    });
    const items = await store.loadCatalogProducts();
    expect(
      items.filter((p) => p.image === '/specific.svg').map((p) => p.id)
    ).toEqual([1]);
    const hidden = createStoreFixture({
      products,
      catalogOverrides: { hide: [matcher] },
    });
    expect((await hidden.store.loadCatalogProducts()).map((p) => p.id)).toEqual(
      [2, 3, 4]
    );
  });
});
