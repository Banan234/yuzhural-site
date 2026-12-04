import { prepareProductConstructionDetail } from '../../lib/catalogConstructionDetail.js';
import { buildProductDesignation } from '../../shared/productDesignation.js';
import { groupProductOffers } from '../../shared/productOffers.js';
import { getProductImage } from '../../shared/productImages.js';
import { getProductDescriptionBlocks } from '../../shared/productBuyerContent.js';
import { isProductPending } from '../../shared/productAvailability.js';
// Файл генерирует sitemap, robots.txt и SEO-файлы на основе актуального каталога и настроек сайта.

// Генерация sitemap-индекса + сегментированных карт сайта и robots.txt.
// Запускается из scripts/importPrice.js после того, как products.json
// и categories посчитаны — чтобы карта сайта всегда соответствовала
// текущему ассортименту.
//
// Структура:
//   sitemap.xml             — sitemapindex (точка входа для поисковиков)
//   sitemap-pages.xml       — статические страницы (/, /catalog, /about, ...)
//   sitemap-categories.xml  — разделы и категории каталога
//   sitemap-products.xml    — карточки товара, первый chunk до 50 000 URL
//   sitemap-products-2.xml  — следующие chunks при росте каталога
//
// Зачем сегментация: в Я.Вебмастере и GSC видно охват по каждому сегменту —
// если просел продуктовый блок, это не маскируется здоровьем статики.

import { PURCHASE_PAGES } from '../../shared/purchaseContent.js';
import fs from 'fs/promises';
import path from 'path';
import { toCanonicalSitePath } from '../../src/lib/canonicalPaths.js';
import { CABLE_SERVICES, SERVICES_PATH } from '../../src/lib/cableServices.js';

const DEFAULT_SITE_URL =
  process.env.SITE_URL || process.env.VITE_SITE_URL || 'https://yu-uek.ru';

export const SITEMAP_FILES = {
  index: 'sitemap.xml',
  pages: 'sitemap-pages.xml',
  categories: 'sitemap-categories.xml',
  products: 'sitemap-products.xml',
};

export const MAX_SITEMAP_URLS = 50_000;

const STATIC_ROUTES = [
  ...[PURCHASE_PAGES.order, PURCHASE_PAGES.quality].map((page) => ({
    path: page.path,
    changefreq: 'monthly',
    priority: '0.5',
  })),
  { path: SERVICES_PATH, changefreq: 'monthly', priority: '0.6' },
  ...CABLE_SERVICES.filter((service) => service.key !== 'weight').map(
    (service) => ({
      path: service.path,
      changefreq: 'monthly',
      priority: '0.5',
    })
  ),
  { path: '/', changefreq: 'daily', priority: '1.0' },
  {
    path: toCanonicalSitePath('/catalog'),
    changefreq: 'daily',
    priority: '0.9',
  },
  {
    path: toCanonicalSitePath('/marks'),
    changefreq: 'daily',
    priority: '0.7',
  },
  {
    path: toCanonicalSitePath('/delivery'),
    changefreq: 'monthly',
    priority: '0.5',
  },
  {
    path: toCanonicalSitePath('/calculator/weight'),
    changefreq: 'monthly',
    priority: '0.6',
  },
  {
    path: toCanonicalSitePath('/payment'),
    changefreq: 'monthly',
    priority: '0.4',
  },
  {
    path: toCanonicalSitePath('/about'),
    changefreq: 'monthly',
    priority: '0.4',
  },
  {
    path: toCanonicalSitePath('/contacts'),
    changefreq: 'monthly',
    priority: '0.5',
  },
  {
    path: toCanonicalSitePath('/privacy'),
    changefreq: 'yearly',
    priority: '0.2',
  },
];

const PRODUCT_SITEMAP_FILE_RE = /^sitemap-products(?:-\d+)?\.xml$/;
const LOCALHOST_HOSTNAMES = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

function trimTrailingSlash(value) {
  return String(value || '').replace(/\/+$/, '');
}

function normalizeSitemapSiteUrl(value = DEFAULT_SITE_URL) {
  const fallback = 'https://yu-uek.ru';
  const raw = String(value || fallback).trim();
  if (!raw) return fallback;

  try {
    const parsed = new URL(raw);
    const hostname = parsed.hostname.toLowerCase();
    const isLocalhost = LOCALHOST_HOSTNAMES.has(hostname);
    const protocol = isLocalhost ? parsed.protocol : 'https:';
    const canonicalHostname =
      isLocalhost || !hostname.startsWith('www.')
        ? hostname
        : hostname.slice(4);
    const pathname =
      parsed.pathname && parsed.pathname !== '/'
        ? trimTrailingSlash(parsed.pathname)
        : '';

    return `${protocol}//${canonicalHostname}${parsed.port ? `:${parsed.port}` : ''}${pathname}`;
  } catch {
    return trimTrailingSlash(raw);
  }
}

function escapeXml(value) {
  return String(value || '').replace(/[<>&'"]/g, (ch) => {
    switch (ch) {
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '&':
        return '&amp;';
      case "'":
        return '&apos;';
      case '"':
        return '&quot;';
      default:
        return ch;
    }
  });
}

function buildUrlEntry({ loc, lastmod, changefreq, priority }) {
  const lines = [`    <loc>${escapeXml(loc)}</loc>`];
  if (lastmod) lines.push(`    <lastmod>${escapeXml(lastmod)}</lastmod>`);
  if (changefreq) lines.push(`    <changefreq>${changefreq}</changefreq>`);
  if (priority) lines.push(`    <priority>${priority}</priority>`);
  return `  <url>\n${lines.join('\n')}\n  </url>`;
}

function buildUrlSet(routes, base, lastmod) {
  const entries = routes.map((route) =>
    buildUrlEntry({
      loc: `${base}${toCanonicalSitePath(route.path)}`,
      lastmod,
      changefreq: route.changefreq,
      priority: route.priority,
    })
  );

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    entries.join('\n'),
    '</urlset>',
    '',
  ].join('\n');
}

function normalizeMaxUrlsPerSitemap(value) {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 1) {
    throw new Error('maxUrlsPerSitemap должен быть положительным целым числом');
  }
  return Math.min(number, MAX_SITEMAP_URLS);
}

function chunkRoutes(routes, chunkSize) {
  if (routes.length === 0) return [[]];

  const chunks = [];
  for (let index = 0; index < routes.length; index += chunkSize) {
    chunks.push(routes.slice(index, index + chunkSize));
  }
  return chunks;
}

function buildProductSitemapFilename(index) {
  return index === 0
    ? SITEMAP_FILES.products
    : `sitemap-products-${index + 1}.xml`;
}

function collectCategoryRoutes(categoriesData) {
  const routes = [];
  const sections = Array.isArray(categoriesData?.sections)
    ? categoriesData.sections
    : [];

  for (const section of sections) {
    if (section.slug) {
      routes.push({
        path: `/catalog/${section.slug}`,
        changefreq: 'weekly',
        priority: '0.7',
      });
    }
    const categories = Array.isArray(section.categories)
      ? section.categories
      : [];
    for (const category of categories) {
      if (!category.slug) continue;
      // Подкатегории живут на том же роуте /catalog/:slug — он умеет искать
      // и section.slug, и category.slug в catalogCategories.json.
      routes.push({
        path: `/catalog/${category.slug}`,
        changefreq: 'weekly',
        priority: '0.7',
      });
      for (const subcategory of category.subcategories || []) {
        if (!subcategory.slug) continue;
        routes.push({
          path: `/catalog/${subcategory.slug}`,
          changefreq: 'weekly',
          priority: '0.7',
        });
      }
    }
  }

  // Дедупликация по path — на случай если какая-то подкатегория совпадёт.
  const seen = new Set();
  return routes.filter((route) => {
    if (seen.has(route.path)) return false;
    seen.add(route.path);
    return true;
  });
}

function collectProductRoutes(products) {
  if (!Array.isArray(products)) return [];
  const seen = new Set();
  const routes = [];
  for (const product of products) {
    if (isProductPending(product)) continue;
    const slug = product?.slug;
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);
    routes.push({
      path: `/product/${slug}`,
      changefreq: 'weekly',
      priority: '0.6',
    });
  }
  return routes;
}

// ── Per-segment urlsets ────────────────────────────────────────────────────

export function buildSitemapPagesXml({
  siteUrl = DEFAULT_SITE_URL,
  lastmod = null,
} = {}) {
  return buildUrlSet(STATIC_ROUTES, normalizeSitemapSiteUrl(siteUrl), lastmod);
}

export function buildSitemapCategoriesXml({
  siteUrl = DEFAULT_SITE_URL,
  categoriesData = null,
  lastmod = null,
} = {}) {
  return buildUrlSet(
    collectCategoryRoutes(categoriesData),
    normalizeSitemapSiteUrl(siteUrl),
    lastmod
  );
}

export function buildSitemapProductsXml({
  siteUrl = DEFAULT_SITE_URL,
  products = [],
  lastmod = null,
} = {}) {
  const routes = collectProductRoutes(
    products.filter((p) => !isProductPending(p))
  );
  if (routes.length > MAX_SITEMAP_URLS) {
    throw new Error(
      `sitemap-products.xml получил ${routes.length} URL при лимите ${MAX_SITEMAP_URLS}. Используйте buildSitemapProductXmlFiles().`
    );
  }
  return buildUrlSet(routes, normalizeSitemapSiteUrl(siteUrl), lastmod);
}

export function buildSitemapProductXmlFiles({
  siteUrl = DEFAULT_SITE_URL,
  products = [],
  lastmod = null,
  maxUrlsPerSitemap = MAX_SITEMAP_URLS,
} = {}) {
  const base = normalizeSitemapSiteUrl(siteUrl);
  const chunkSize = normalizeMaxUrlsPerSitemap(maxUrlsPerSitemap);
  const routes = collectProductRoutes(
    products.filter((p) => !isProductPending(p))
  );
  const routeChunks = chunkRoutes(routes, chunkSize);

  return routeChunks.map((chunk, index) => ({
    filename: buildProductSitemapFilename(index),
    xml: buildUrlSet(chunk, base, lastmod),
    count: chunk.length,
  }));
}

// ── Sitemap index ─────────────────────────────────────────────────────────

export function buildSitemapIndexXml({
  siteUrl = DEFAULT_SITE_URL,
  sitemaps = [
    SITEMAP_FILES.pages,
    SITEMAP_FILES.categories,
    SITEMAP_FILES.products,
  ],
  lastmod = null,
} = {}) {
  const base = normalizeSitemapSiteUrl(siteUrl);
  const entries = sitemaps.map((file) => {
    const lines = [
      '  <sitemap>',
      `    <loc>${escapeXml(`${base}/${file}`)}</loc>`,
    ];
    if (lastmod) lines.push(`    <lastmod>${escapeXml(lastmod)}</lastmod>`);
    lines.push('  </sitemap>');
    return lines.join('\n');
  });

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    entries.join('\n'),
    '</sitemapindex>',
    '',
  ].join('\n');
}

// ── robots.txt ─────────────────────────────────────────────────────────────

export function buildRobotsTxt({ siteUrl = DEFAULT_SITE_URL } = {}) {
  const base = normalizeSitemapSiteUrl(siteUrl);
  return [
    'User-agent: *',
    'Allow: /',
    // SPA-служебные каталоги — на всякий случай прячем от ботов.
    'Disallow: /api/',
    'Disallow: /cart',
    '',
    // Один Sitemap-указатель — на индекс. Поисковик сам разберёт ссылки
    // на sitemap-pages/categories/products.
    `Sitemap: ${base}/${SITEMAP_FILES.index}`,
    '',
  ].join('\n');
}

// ── Orchestrator ───────────────────────────────────────────────────────────

async function removeStaleProductSitemaps(outputDir) {
  let entries;
  try {
    entries = await fs.readdir(outputDir);
  } catch (error) {
    if (error.code === 'ENOENT') return;
    throw error;
  }

  await Promise.all(
    entries
      .filter((filename) => PRODUCT_SITEMAP_FILE_RE.test(filename))
      .map((filename) => fs.rm(path.join(outputDir, filename), { force: true }))
  );
}

const YANDEX_FEED_FILENAME = 'yandex-products.xml';

export function buildYandexProductFeed({ siteUrl, products = [], now = new Date() } = {}) {
  const base = normalizeSitemapSiteUrl(siteUrl);
  const categories = new Map();
  const offers = [];
  const seenIds = new Set();
  const seenSlugs = new Set();
  const tag = (name, value) => `<${name}>${escapeXml(value)}</${name}>`;
  const sourceIds = new Set();
  const uniqueProducts = products.filter((product) => {
    if (product.id == null) return true;
    const id = String(product.id);
    if (sourceIds.has(id)) return false;
    sourceIds.add(id);
    return true;
  });
  for (const product of groupProductOffers(uniqueProducts)) {
    if (isProductPending(product)) continue;
    const availablePrices = (product.offers || [product])
      .filter((offer) => Number(offer.stock) > 0)
      .map((offer) => Number(offer.price))
      .filter((price) => Number.isFinite(price) && price > 0);
    if (!availablePrices.length) continue;
    // Match the two-decimal price in the card's Product JSON-LD.
    const price = Math.min(...availablePrices).toFixed(2);
    if (price === '0.00') continue;
    const id = String(product.id ?? '');
    const { slug } = product;
    const title = String(product.title || product.fullName || product.name || '').trim();
    if (!/^[a-zA-Z0-9_-]{1,80}$/.test(id) || !/^[a-z0-9-]+$/.test(slug || '') ||
        !title || title.length > 150 || seenIds.has(id) || seenSlugs.has(slug)) continue;

    const image = getProductImage(product);
    if (!/^\/(?!\/)[^?#]+\.(?:png|jpe?g|webp)$/i.test(image)) continue;
    const category = product.catalogSubcategory || product.catalogCategory || product.category || 'Кабельно-проводниковая продукция';
    if (!categories.has(category)) categories.set(category, categories.size + 1);
    const unit = String(product.unit || '').trim();
    const manufacturer = String(product.manufacturer || '').trim();
    const detail = prepareProductConstructionDetail(product, buildProductDesignation(product));
    const { description: intro, sections } = getProductDescriptionBlocks(detail);
    const description = [
      intro?.trim(),
      ...sections.map(([label, content]) => `${label}: ${content.trim()}`),
    ].filter(Boolean).join('\n\n') ||
      [title, unit && `Цена указана за ${unit}.`].filter(Boolean).join(' ');
    seenIds.add(id);
    seenSlugs.add(slug);
    offers.push([
      `    <offer id="${id}" available="true">`,
      tag('name', title),
      manufacturer ? tag('vendor', manufacturer) : '',
      tag('url', `${base}/product/${slug}`),
      tag('price', price),
      tag('currencyId', 'RUR'),
      tag('categoryId', categories.get(category)),
      tag('picture', new URL(image, base).href),
      tag('description', description.slice(0, 3000)),
      unit ? `<param name="Единица продажи">${escapeXml(unit)}</param>` : '',
      '    </offer>',
    ].filter(Boolean).join('\n'));
  }
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<yml_catalog date="${now.toISOString()}">`,
    '<shop>',
    tag('name', 'ЮУЭК'),
    tag('company', 'ЮжУралЭлектроКабель'),
    tag('url', base),
    '<categories>',
    ...Array.from(categories, ([name, id]) => `<category id="${id}">${escapeXml(name)}</category>`),
    '</categories>',
    '<offers>',
    ...offers,
    '</offers>',
    '</shop>',
    '</yml_catalog>',
    '',
  ].join('\n');
}

export async function writeSeoArtifacts({
  outputDir,
  siteUrl,
  products,
  categoriesData,
  lastmod = null,
  maxUrlsPerSitemap = MAX_SITEMAP_URLS,
}) {
  await fs.mkdir(outputDir, { recursive: true });
  await removeStaleProductSitemaps(outputDir);

  const pagesXml = buildSitemapPagesXml({ siteUrl, lastmod });
  const categoriesXml = buildSitemapCategoriesXml({
    siteUrl,
    categoriesData,
    lastmod,
  });
  const productXmlFiles = buildSitemapProductXmlFiles({
    siteUrl,
    products,
    lastmod,
    maxUrlsPerSitemap,
  });
  const indexXml = buildSitemapIndexXml({
    siteUrl,
    lastmod,
    sitemaps: [
      SITEMAP_FILES.pages,
      SITEMAP_FILES.categories,
      ...productXmlFiles.map(({ filename }) => filename),
    ],
  });
  const robotsTxt = buildRobotsTxt({ siteUrl });

  const writes = [
    [SITEMAP_FILES.index, indexXml],
    [SITEMAP_FILES.pages, pagesXml],
    [SITEMAP_FILES.categories, categoriesXml],
    ...productXmlFiles.map(({ filename, xml }) => [filename, xml]),
    ['robots.txt', robotsTxt],
    [YANDEX_FEED_FILENAME, buildYandexProductFeed({ siteUrl, products })],
  ];

  for (const [filename, contents] of writes) {
    await fs.writeFile(path.join(outputDir, filename), contents, 'utf-8');
  }

  const countUrls = (xml) => xml.match(/<url>/g)?.length || 0;

  return {
    indexPath: path.join(outputDir, SITEMAP_FILES.index),
    pagesPath: path.join(outputDir, SITEMAP_FILES.pages),
    categoriesPath: path.join(outputDir, SITEMAP_FILES.categories),
    productsPath: path.join(outputDir, SITEMAP_FILES.products),
    productSitemapPaths: productXmlFiles.map(({ filename }) =>
      path.join(outputDir, filename)
    ),
    robotsPath: path.join(outputDir, 'robots.txt'),
    counts: {
      pages: countUrls(pagesXml),
      categories: countUrls(categoriesXml),
      products: productXmlFiles.reduce((sum, file) => sum + file.count, 0),
      productSitemaps: productXmlFiles.length,
      total:
        countUrls(pagesXml) +
        countUrls(categoriesXml) +
        productXmlFiles.reduce((sum, file) => sum + file.count, 0),
    },
  };
}
