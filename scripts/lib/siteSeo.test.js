// Файл проверяет генерацию sitemap, robots.txt, canonical URL и сегментацию SEO-карт.

import { describe, expect, it } from 'vitest';
import { mkdtemp, readFile, rm, writeFile } from 'fs/promises';
import os from 'os';
import path from 'path';
import { CABLE_SERVICES, SERVICES_PATH } from '../../src/lib/cableServices.js';
import {
  SITEMAP_FILES,
  buildRobotsTxt,
  buildSitemapCategoriesXml,
  buildSitemapIndexXml,
  buildSitemapPagesXml,
  buildSitemapProductXmlFiles,
  buildSitemapProductsXml,
  buildYandexProductFeed,
  writeSeoArtifacts,
} from './siteSeo.js';

const SITE = 'https://example.test';

it('exports only distinct sellable products with an eligible picture', () => {
  const product = {
    id: 1, slug: 'test-cable', title: 'Кабель & провод', price: 12.35,
    stock: 5, unit: 'м', category: 'Кабели', image: '/product-images/cable.jpg',
  };
  const xml = buildYandexProductFeed({
    siteUrl: SITE,
    now: new Date('2026-12-01T10:00:00Z'),
    products: [
      product,
      { ...product, slug: 'duplicate-id' },
      { ...product, id: 2 },
      { ...product, id: 3, slug: 'pending', dataStatus: 'pending' },
      { ...product, id: 4, slug: 'out-of-stock', stock: 0 },
      { ...product, id: 5, slug: 'no-price', price: null },
      { ...product, id: 6, slug: 'placeholder', image: '/product-placeholder.svg' },
    ],
  });
  expect(xml.match(/<offer id=/g)).toHaveLength(1);
  expect(xml).toContain('<name>Кабель &amp; провод</name>');
  expect(xml).toContain('<price>12.35</price>');
  expect(xml).not.toContain('<vendor>');
  expect(xml).toContain(`<picture>${SITE}/product-images/cable.jpg</picture>`);
  expect(xml).toContain(`<url>${SITE}/product/test-cable</url>`);
});

it('exports the visible description and its sections', () => {
  const xml = buildYandexProductFeed({
    siteUrl: SITE,
    products: [{
      id: 1, slug: 'test-cable', title: 'Кабель', price: 12.35,
      stock: 5, unit: 'м', image: '/product-images/cable.jpg',
      catalogContent: {
        text: 'Описание товара',
        construction: 'Жилы & оболочка',
        application: 'Стационарная прокладка',
        selection: 'Проверить сечение',
      },
    }],
  });
  expect(xml).toContain([
    '<description>Описание товара',
    'Конструкция: Жилы &amp; оболочка',
    'Где применяется: Стационарная прокладка',
    'Как выбрать: Проверить сечение</description>',
  ].join('\n\n'));
});

it('uses the stable product URL and the cheapest purchasable stock offer', () => {
  const product = {
    id: 838, slug: 'canonical-cable', title: 'ВВГнг(А)-LS 3х2.5',
    price: 127.1, stock: 138, unit: 'м', image: '/product-images/cable.jpg',
    manufacturer: ' Завод & партнёры ',
  };
  const xml = buildYandexProductFeed({
    siteUrl: SITE,
    products: [
      { ...product, id: 8020, slug: 'second-offer', price: 113.8, stock: 406 },
      product,
      { ...product, id: 8021, slug: 'sold-out', price: 100, stock: 0 },
    ],
  });
  expect(xml.match(/<offer id=/g)).toHaveLength(1);
  expect(xml).toContain('<offer id="838"');
  expect(xml).toContain('<price>113.80</price>');
  expect(xml).toContain('<vendor>Завод &amp; партнёры</vendor>');
  expect(xml).toContain(`<url>${SITE}/product/canonical-cable</url>`);
});

it.each([[113.475, '113.47'], [9999.999, '10000.00'], [125.757, '125.76']])(
  'formats %s like the card JSON-LD',
  (price, expected) => {
    const xml = buildYandexProductFeed({
      siteUrl: SITE,
      products: [{
        id: 1, slug: 'test-cable', title: 'Кабель', price,
        stock: 5, unit: 'м', image: '/product-images/cable.jpg',
      }],
    });
    expect(xml).toContain(`<price>${expected}</price>`);
  }
);

describe('buildSitemapPagesXml', () => {
  it('содержит только статические маршруты и обёрнут <urlset>', () => {
    const xml = buildSitemapPagesXml({ siteUrl: SITE, lastmod: '2026-01-01' });

    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
    expect(xml).toContain(
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'
    );
    expect(xml).toContain(`<loc>${SITE}/</loc>`);
    expect(xml).toContain(`<loc>${SITE}/catalog/</loc>`);
    expect(xml).toContain(`<loc>${SITE}/calculator/weight/</loc>`);
    expect(xml).toContain(`<loc>${SITE}${SERVICES_PATH}</loc>`);
    for (const service of CABLE_SERVICES)
      expect(xml).toContain(`<loc>${SITE}${service.path}</loc>`);
    expect(xml).toContain(`<loc>${SITE}/contacts/</loc>`);
    expect(xml).toContain(`<loc>${SITE}/privacy</loc>`);
    expect(xml).not.toContain(`<loc>${SITE}/privacy/</loc>`);
    expect(xml).toContain('<lastmod>2026-01-01</lastmod>');
    // Не должно быть карточек, категорий-уровня-2 или внутренних страниц.
    expect(xml).not.toContain('/product/');
    expect(xml).not.toContain('/catalog/silovoy-kabel');
    expect(xml).not.toContain('/cart');
    expect(xml).not.toContain('/specification/');
    expect(xml).not.toContain('/internal/runtime');
  });

  it('не ставит сегодняшнюю дату, если фактическая дата изменения неизвестна', () => {
    const xml = buildSitemapPagesXml({ siteUrl: SITE });
    expect(xml).not.toContain('<lastmod>');
  });

  it('убирает завершающий слэш у siteUrl', () => {
    const xml = buildSitemapPagesXml({ siteUrl: `${SITE}//` });
    expect(xml).toContain(`<loc>${SITE}/</loc>`);
    expect(xml).not.toContain(`${SITE}///`);
  });

  it('нормализует siteUrl к https non-www для sitemap', () => {
    const xml = buildSitemapPagesXml({
      siteUrl: 'http://www.example.test//',
    });

    expect(xml).toContain('<loc>https://example.test/catalog/</loc>');
    expect(xml).toContain('<loc>https://example.test/contacts/</loc>');
    expect(xml).not.toContain('http://www.example.test');
  });
});

describe('buildSitemapCategoriesXml', () => {
  it('включает страницы подкатегорий и убирает их дубли', () => {
    const xml = buildSitemapCategoriesXml({
      siteUrl: SITE,
      categoriesData: {
        sections: [
          {
            slug: 'kabel-i-provod',
            categories: [
              {
                slug: 'silovoy-kabel',
                subcategories: [
                  { slug: 'silovoy-kabel-spe' },
                  { slug: 'silovoy-kabel-spe' },
                  { slug: '' },
                ],
              },
            ],
          },
        ],
      },
    });
    expect(xml.match(/\/catalog\/silovoy-kabel-spe<\/loc>/g)).toHaveLength(1);
  });
  it('собирает разделы и категории, дедуплицирует совпадения', () => {
    const xml = buildSitemapCategoriesXml({
      siteUrl: SITE,
      categoriesData: {
        sections: [
          {
            slug: 'kabel-i-provod',
            categories: [
              { slug: 'silovoy-kabel' },
              { slug: 'silovoy-kabel' }, // дубль
              { slug: '' }, // пропустить
            ],
          },
        ],
      },
      lastmod: '2026-01-01',
    });

    expect(xml).toContain(`<loc>${SITE}/catalog/kabel-i-provod</loc>`);
    expect(xml).toContain(`<loc>${SITE}/catalog/silovoy-kabel</loc>`);
    expect(xml).not.toContain('/catalog/nekabelnaya-produkciya</loc>');
    const matches = xml.match(/\/catalog\/silovoy-kabel</g) || [];
    expect(matches.length).toBe(1);
  });

  it('не содержит статики или карточек товара', () => {
    const xml = buildSitemapCategoriesXml({
      siteUrl: SITE,
      categoriesData: { sections: [] },
    });
    expect(xml).not.toContain('<loc>https://example.test/</loc>');
    expect(xml).not.toContain('/product/');
  });
});

describe('buildSitemapProductsXml', () => {
  it('содержит только карточки товара, дедуплицирует по slug', () => {
    const xml = buildSitemapProductsXml({
      siteUrl: SITE,
      products: [
        { slug: 'vvg-3h2-5' },
        { slug: 'vvg-3h2-5' }, // дубль — должен схлопнуться
        { slug: 'sip-4-16' },
        { slug: '' }, // пропускаем
      ],
      lastmod: '2026-01-01',
    });

    expect(xml).toContain(`<loc>${SITE}/product/vvg-3h2-5</loc>`);
    expect(xml).toContain(`<loc>${SITE}/product/sip-4-16</loc>`);
    const matches = xml.match(/\/product\/vvg-3h2-5</g) || [];
    expect(matches.length).toBe(1);
    expect(xml).not.toContain('/catalog/');
  });

  it('экранирует XML-спецсимволы в slug', () => {
    const xml = buildSitemapProductsXml({
      siteUrl: SITE,
      products: [{ slug: 'a&b' }],
    });
    expect(xml).toContain('/product/a&amp;b');
    expect(xml).not.toContain('/product/a&b<');
  });
});

describe('buildSitemapProductXmlFiles', () => {
  it('дробит карточки товара на несколько sitemap-файлов по лимиту URL', () => {
    const files = buildSitemapProductXmlFiles({
      siteUrl: SITE,
      products: [
        { slug: 'p-1' },
        { slug: 'p-2' },
        { slug: 'p-2' }, // дубль — не должен занимать место в chunk
        { slug: 'p-3' },
        { slug: 'p-4' },
        { slug: 'p-5' },
      ],
      lastmod: '2026-01-01',
      maxUrlsPerSitemap: 2,
    });

    expect(files.map((file) => file.filename)).toEqual([
      SITEMAP_FILES.products,
      'sitemap-products-2.xml',
      'sitemap-products-3.xml',
    ]);
    expect(files.map((file) => file.count)).toEqual([2, 2, 1]);
    expect(files[0].xml).toContain(`<loc>${SITE}/product/p-1</loc>`);
    expect(files[0].xml).toContain(`<loc>${SITE}/product/p-2</loc>`);
    expect(files[1].xml).toContain(`<loc>${SITE}/product/p-3</loc>`);
    expect(files[2].xml).toContain(`<loc>${SITE}/product/p-5</loc>`);
  });

  it('не даёт собрать один oversized sitemap-products.xml', () => {
    const products = Array.from({ length: 50_001 }, (_, index) => ({
      slug: `p-${index}`,
    }));

    expect(() => buildSitemapProductsXml({ siteUrl: SITE, products })).toThrow(
      'sitemap-products.xml получил 50001 URL при лимите 50000'
    );
  });
});

describe('buildSitemapIndexXml', () => {
  it('генерирует <sitemapindex> со ссылками на сегменты', () => {
    const xml = buildSitemapIndexXml({
      siteUrl: SITE,
      lastmod: '2026-01-01',
    });

    expect(xml).toContain(
      '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'
    );
    expect(xml).toContain(`<loc>${SITE}/${SITEMAP_FILES.pages}</loc>`);
    expect(xml).toContain(`<loc>${SITE}/${SITEMAP_FILES.categories}</loc>`);
    expect(xml).toContain(`<loc>${SITE}/${SITEMAP_FILES.products}</loc>`);
    // Когда lastmod задан, он указывается на каждой записи sitemap-index.
    const lastmods = xml.match(/<lastmod>2026-01-01<\/lastmod>/g) || [];
    expect(lastmods.length).toBe(3);
  });

  it('принимает кастомный список сегментов', () => {
    const xml = buildSitemapIndexXml({
      siteUrl: SITE,
      sitemaps: ['sitemap-products.xml'],
    });
    expect(xml).toContain(`<loc>${SITE}/sitemap-products.xml</loc>`);
    expect(xml).not.toContain('sitemap-pages.xml');
  });
});

describe('buildRobotsTxt', () => {
  it('разрешает всё, прячет служебные пути и указывает sitemap-индекс', () => {
    const txt = buildRobotsTxt({ siteUrl: SITE });

    expect(txt).toContain('User-agent: *');
    expect(txt).toContain('Allow: /');
    expect(txt).toContain('Disallow: /api/');
    expect(txt).toContain('Disallow: /cart');
    expect(txt).toContain(`Sitemap: ${SITE}/${SITEMAP_FILES.index}`);
  });

  it('нормализует siteUrl к https non-www для robots', () => {
    const txt = buildRobotsTxt({ siteUrl: 'http://www.example.test//' });
    expect(txt).toContain('Sitemap: https://example.test/sitemap.xml');
    expect(txt).not.toContain('http://www.example.test');
  });
});

describe('writeSeoArtifacts', () => {
  it('не приписывает дату обновления, когда она не передана', async () => {
    const outputDir = await mkdtemp(path.join(os.tmpdir(), 'yuzhural-seo-'));
    try {
      await writeSeoArtifacts({
        outputDir,
        siteUrl: SITE,
        products: [{ slug: 'p-1' }],
        categoriesData: { sections: [] },
      });

      for (const filename of [
        SITEMAP_FILES.index,
        SITEMAP_FILES.pages,
        SITEMAP_FILES.categories,
        SITEMAP_FILES.products,
      ]) {
        const xml = await readFile(path.join(outputDir, filename), 'utf-8');
        expect(xml).not.toContain('<lastmod>');
      }
    } finally {
      await rm(outputDir, { recursive: true, force: true });
    }
  });

  it('пишет sitemap-index со всеми product chunks и удаляет старые chunks', async () => {
    const outputDir = await mkdtemp(path.join(os.tmpdir(), 'yuzhural-seo-'));
    try {
      await writeFile(
        path.join(outputDir, 'sitemap-products-99.xml'),
        'stale',
        'utf-8'
      );

      const result = await writeSeoArtifacts({
        outputDir,
        siteUrl: SITE,
        products: Array.from({ length: 5 }, (_, index) => ({
          slug: `p-${index + 1}`,
        })),
        categoriesData: { sections: [] },
        lastmod: '2026-01-01',
        maxUrlsPerSitemap: 2,
      });

      const indexXml = await readFile(
        path.join(outputDir, SITEMAP_FILES.index),
        'utf-8'
      );
      const firstProductsXml = await readFile(
        path.join(outputDir, SITEMAP_FILES.products),
        'utf-8'
      );
      const thirdProductsXml = await readFile(
        path.join(outputDir, 'sitemap-products-3.xml'),
        'utf-8'
      );

      expect(indexXml).toContain(`${SITE}/${SITEMAP_FILES.products}`);
      expect(indexXml).toContain(`${SITE}/sitemap-products-2.xml`);
      expect(indexXml).toContain(`${SITE}/sitemap-products-3.xml`);
      expect(indexXml).not.toContain('sitemap-products-99.xml');
      expect(firstProductsXml.match(/<url>/g)).toHaveLength(2);
      expect(thirdProductsXml.match(/<url>/g)).toHaveLength(1);
      await expect(
        readFile(path.join(outputDir, 'sitemap-products-99.xml'), 'utf-8')
      ).rejects.toMatchObject({ code: 'ENOENT' });
      expect(
        result.productSitemapPaths.map((filePath) => path.basename(filePath))
      ).toEqual([
        SITEMAP_FILES.products,
        'sitemap-products-2.xml',
        'sitemap-products-3.xml',
      ]);
      expect(result.counts).toMatchObject({
        products: 5,
        productSitemaps: 3,
      });
    } finally {
      await rm(outputDir, { recursive: true, force: true });
    }
  });
});
