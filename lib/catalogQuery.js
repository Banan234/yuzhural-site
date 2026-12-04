// Файл реализует серверные фильтры, сортировку, пагинацию и подсказки для API каталога.

import {
  buildCatalogSearchIndex,
  getCatalogSizeAlternative,
  getCatalogSearchCorrections,
  resolveCatalogSearch,
  normalizeCatalogSearchText,
} from '../shared/catalogSearch.js';
export { buildCatalogSearchIndex, getCatalogSearchCorrections };

import { searchCatalogByTask } from './catalogTaskSearch.js';
import { createRequire } from 'module';
import {
  DEFAULT_CATALOG_PAGE_SIZE,
  MAX_CATALOG_PAGE_SIZE,
} from '../shared/catalogPagination.js';
import { getCatalogProductsByCategory as getDefaultCatalogProductsByCategory } from './catalog.js';
import {
  getConductorMaterial,
  getCoreVariantLabel,
  getWireConstruction,
} from './catalogClassifiers.js';
import {
  applyProductFilters,
  buildCatalogFacetsForQuery,
  normalizeSearchKey,
  normalizeCatalogFilterQuery,
  parseCsvNumbers,
  parseCsvParam,
} from '../shared/catalogQuery.js';
import { normalizeMarkKey } from '../shared/markIndex.js';

const require = createRequire(import.meta.url);
const catalogCategoriesData = require('../shared/catalogCategories.json');

export const DEFAULT_PRODUCTS_LIMIT = DEFAULT_CATALOG_PAGE_SIZE;
export const MAX_PRODUCTS_LIMIT = MAX_CATALOG_PAGE_SIZE;
export const DEFAULT_FACET_CACHE_TTL_MS = 60_000;

// Реэкспорт для обратной совместимости — у потребителей catalogQuery
// исторически работал доступ к классификаторам через этот модуль.
export { getConductorMaterial, getCoreVariantLabel, getWireConstruction };
export { normalizeSearchKey, parseCsvNumbers, parseCsvParam };

const DEFAULT_CATALOG_ORDER = 9999;
export const CANONICAL_CATEGORY_ORDER = new Map(
  catalogCategoriesData.sections.flatMap((section) =>
    section.categories.map((category, index) => [category.slug, index])
  )
);

export function getCanonicalCategoryOrder(categorySlug) {
  return CANONICAL_CATEGORY_ORDER.get(categorySlug) ?? DEFAULT_CATALOG_ORDER;
}

const LENGTH_IN_SEARCH = /(?:^|\s)(\d+(?:[.,]\d+)?)\s*(?:м|m|метр(?:а|ов)?)(?=$|[\s,;])/giu;
const GOST_IN_SEARCH = /(?:^|\s)гост(?:\s+(р)(?=\s*\d))?(?:\s*(\d+(?:[.-]\d+)*))?(?=$|[\s,;])/giu;

export function resolveBuyerSearch(items, search) {
  if (typeof search !== 'string' || search.length > 256) {
    return resolveCatalogSearch(items, search);
  }
  let length;
  let gost;
  const query = search.replace(LENGTH_IN_SEARCH, (_, value) => {
    length = Number(value.replace(',', '.'));
    return ' ';
  }).replace(/[‐‑‒–—−]/g, '-').replace(GOST_IN_SEARCH, (_, national, number) => {
    gost = { national: Boolean(national), number };
    return ' ';
  }).replace(/\s+/g, ' ').trim();

  const taskResult = searchCatalogByTask(items, query);
  const result = taskResult ?? resolveCatalogSearch(items, query);
  if (!query && (length !== undefined || gost)) return { ...result, items: [] };
  if (length > 0) length = Math.ceil(length);
  else length = undefined;
  if (!gost) return { ...result, length };

  const confirmed = result.items.filter((product) =>
    Object.entries(product.specs ?? {}).some(([label, value]) => {
      if (!/^(?:гост(?:\s*[/,]\s*ту)?|стандарт|нормативный документ)$/iu.test(label.trim())) return false;
      const text = normalizeCatalogSearchText(value);
      const standards = [...text.matchAll(/(?:^|\s)гост\s*(р\s*)?(\d+(?:[.-]\d+)*)/giu)];
      if (/^гост$/iu.test(label.trim()) && /^\d+(?:[.-]\d+)*$/.test(text)) {
        return !gost.national && (!gost.number || text === gost.number);
      }
      return standards.some(([, national, number]) =>
        !gost.number || (Boolean(national) === gost.national &&
          (number === gost.number || number.startsWith(gost.number + '-')))
      );
    })
  );
  return {
    ...result,
    items: confirmed.length ? confirmed : result.items,
    gostUnconfirmed: !confirmed.length && result.items.length > 0,
    length,
  };
}

export function getSearchFilteredProducts(items, search) {
  return resolveBuyerSearch(items, search).items;
}

function normalizeFacetCachePart(value) {
  return String(value || '')
    .trim()
    .toLowerCase();
}

export function parsePage(value) {
  const page = Number(value);
  if (!Number.isFinite(page) || page <= 0) return 1;
  return Math.floor(page);
}

export function parseLimit(value, fallback, max) {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return fallback;
  return Math.min(Math.floor(num), max);
}

function resolveCatalogQueryItems(
  allItems,
  category,
  getCatalogProductsByCategory
) {
  const categoryValue = typeof category === 'string' ? category.trim() : '';
  if (!categoryValue || categoryValue === 'Все') return allItems;

  const bySlug = getCatalogProductsByCategory(categoryValue, allItems);
  if (bySlug.length > 0 || CANONICAL_CATEGORY_ORDER.has(categoryValue)) {
    return bySlug;
  }

  return allItems.filter(
    (item) =>
      item.catalogCategory === categoryValue || item.category === categoryValue
  );
}

export function hasProductFilters(query) {
  return (
    [
      'search',
      'mark',
      'priceMin',
      'priceMax',
      'material',
      'construction',
      'flat',
      'cores',
      'section',
      'voltage',
      'appType',
      'powerGroup',
      'spe',
    ].some((key) => typeof query[key] === 'string' && query[key].trim()) ||
    (typeof query.sort === 'string' &&
      query.sort.trim() &&
      query.sort !== 'default')
  );
}

export function buildProductSuggestions(items, search, limit = 7) {
  if (typeof search !== 'string' || !search.trim()) return [];
  const result = resolveBuyerSearch(items, search);
  const taskResult = result.task;
  if (taskResult) {
    return [{
      key: `task:${taskResult.label}`,
      mark: taskResult.label,
      query: search.trim(),
      count: result.items.length,
      type: 'task',
    }];
  }
  const query = search.trim();
  if (/^[а-яa-z]{1,2}$/iu.test(query)) {
    const prefix = normalizeCatalogSearchText(query);
    const marks = new Map();
    for (const product of result.items) {
      const mark = product.mark;
      if (!mark || !normalizeCatalogSearchText(mark).startsWith(prefix)) continue;
      marks.set(mark, (marks.get(mark) || 0) + 1);
    }
    const suggestions = [...marks].sort(([a, aCount], [b, bCount]) =>
      Number(normalizeCatalogSearchText(b) === prefix) -
      Number(normalizeCatalogSearchText(a) === prefix) || bCount - aCount
    ).slice(0, Math.min(5, limit - 1)).map(([mark, count]) => ({
      key: `mark:${mark}`, mark, count, query: mark, filterMark: mark,
    }));
    return result.items.length
      ? [...suggestions, { key: 'all', type: 'all', query, count: result.items.length }]
      : [];
  }
  if (!result.items.length) {
    return result.corrections.slice(0, limit).map(({ query, count }) => ({
      key: `correction:${query}`,
      mark: query,
      query,
      count,
      type: 'correction',
    }));
  }

  const products = result.items
    .filter((product) => product.slug)
    .slice(0, Math.max(0, Math.min(5, limit - 1)))
    .map(({ slug, sku, title, stock }) => ({
      key: `product:${slug}`,
      type: 'product',
      query,
      slug,
      sku,
      title,
      inStock: Number(stock) > 0,
      ...(result.length && { length: result.length }),
      ...(result.gostUnconfirmed && { gostUnconfirmed: true }),
    }));
  return [...products, {
    key: 'all',
    type: 'all',
    query,
    count: result.items.length,
    correctedQuery: result.correctedQuery,
    ...(result.gostUnconfirmed && { gostUnconfirmed: true }),
  }];
}

export function buildEmptySearchActions({ baseItems, searchResult, searchedItems, query, taskResult }) {
  const removeFilters = [];
  for (const key of ['priceMin', 'priceMax', 'flat', 'material', 'construction',
    'cores', 'section', 'voltage', 'appType', 'powerGroup', 'spe', 'mark']) {
    if (!query[key]) continue;
    const remaining = { ...query };
    delete remaining[key];
    const candidates = key === 'mark' ? searchResult.items : searchedItems;
    const count = applyProductFilters(candidates, remaining).length;
    if (count) removeFilters.push({ key, count });
    if (removeFilters.length === 3) break;
  }

  if (searchResult.items.length || taskResult || searchResult.corrections?.length) {
    return { removeFilters };
  }
  const alternative = getCatalogSizeAlternative(baseItems, query.search);
  if (!alternative) return { removeFilters };

  const markKey = normalizeMarkKey(alternative.mark);
  if (query.mark && normalizeMarkKey(query.mark) !== markKey) return { removeFilters };
  const count = applyProductFilters(alternative.matches, query).length;
  return count
    ? { removeFilters, otherSizes: { query: alternative.query, mark: alternative.matches[0].mark, count } }
    : { removeFilters };
}

function buildCatalogSections(items) {
  const sectionOrder = [];
  const sectionMap = new Map();

  for (const item of items) {
    const sectionSlug = item.catalogSectionSlug;
    const categorySlug = item.catalogCategorySlug;

    if (!sectionSlug || !categorySlug) {
      continue;
    }

    if (!sectionMap.has(sectionSlug)) {
      sectionOrder.push(sectionSlug);
      sectionMap.set(sectionSlug, {
        name: item.catalogSection,
        slug: sectionSlug,
        categoryOrder: [],
        categoryMap: new Map(),
      });
    }

    const section = sectionMap.get(sectionSlug);

    if (!section.categoryMap.has(categorySlug)) {
      const definition = catalogCategoriesData.sections
        .flatMap((entry) => entry.categories)
        .find((entry) => entry.slug === categorySlug);
      section.categoryOrder.push(categorySlug);
      section.categoryMap.set(categorySlug, {
        name: item.catalogCategory,
        slug: categorySlug,
        count: 0,
        ...(definition?.subcategories?.length
          ? {
              subcategories: definition.subcategories.map((subcategory) => ({
                name: subcategory.name,
                slug: subcategory.slug,
                count: 0,
              })),
            }
          : {}),
      });
    }

    const category = section.categoryMap.get(categorySlug);
    category.count++;
    const subcategory = category.subcategories?.find(
      (entry) => entry.slug === item.catalogSubcategorySlug
    );
    if (subcategory) subcategory.count++;
  }

  return sectionOrder.map((sectionSlug) => {
    const section = sectionMap.get(sectionSlug);
    const categories = section.categoryOrder
      .map((categorySlug) => section.categoryMap.get(categorySlug))
      .sort(
        (a, b) =>
          getCanonicalCategoryOrder(a.slug) - getCanonicalCategoryOrder(b.slug)
      );

    return {
      name: section.name,
      slug: section.slug,
      categories,
    };
  });
}

export function createCatalogQueryStore({
  getCatalogProductsByCategory = getDefaultCatalogProductsByCategory,
  facetCacheTtlMs = DEFAULT_FACET_CACHE_TTL_MS,
  now = () => Date.now(),
} = {}) {
  let catalogSectionsCacheItems = null;
  let catalogSectionsCache = null;
  const facetCache = new Map();

  function reset() {
    catalogSectionsCacheItems = null;
    catalogSectionsCache = null;
    facetCache.clear();
  }

  function getCatalogQueryItems(allItems, category) {
    return resolveCatalogQueryItems(
      allItems,
      category,
      getCatalogProductsByCategory
    );
  }

  function getSearchFilteredProducts(items, search) {
    return resolveBuyerSearch(items, search).items;
  }

  function getCatalogFacets(
    items,
    { categorySlug = '', search = '', catalogItems = null, filters = {} } = {}
  ) {
    if (!Number.isFinite(facetCacheTtlMs) || facetCacheTtlMs <= 0) {
      return buildCatalogFacetsForQuery(items, filters);
    }

    const timestamp = now();
    const normalizedFilters = normalizeCatalogFilterQuery(filters);
    normalizedFilters.sortBy = 'default';
    normalizedFilters.search = '';
    const key = `${normalizeFacetCachePart(categorySlug)}\u0000${normalizeFacetCachePart(search)}\u0000${normalizeFacetCachePart(filters.mark)}\u0000${JSON.stringify(normalizedFilters)}`;
    const entry = facetCache.get(key);

    if (
      entry &&
      entry.expiresAt > timestamp &&
      entry.catalogItems === catalogItems
    ) {
      return entry.facets;
    }

    const facets = buildCatalogFacetsForQuery(items, filters);
    facetCache.set(key, {
      catalogItems,
      expiresAt: timestamp + facetCacheTtlMs,
      facets,
    });

    return facets;
  }

  function getCatalogSections(items) {
    if (catalogSectionsCacheItems === items && catalogSectionsCache) {
      return catalogSectionsCache;
    }

    catalogSectionsCacheItems = items;
    catalogSectionsCache = buildCatalogSections(items);
    return catalogSectionsCache;
  }

  return {
    reset,
    getCatalogQueryItems,
    getSearchFilteredProducts,
    getCatalogFacets,
    getCatalogSections,
  };
}

export const defaultCatalogQueryStore = createCatalogQueryStore();

export function getCatalogQueryItems(allItems, category) {
  return defaultCatalogQueryStore.getCatalogQueryItems(allItems, category);
}

export function getCatalogSearchFilteredProducts(items, search) {
  return defaultCatalogQueryStore.getSearchFilteredProducts(items, search);
}

export function getCatalogFacets(items, options) {
  return defaultCatalogQueryStore.getCatalogFacets(items, options);
}

export function getCatalogSections(items) {
  return defaultCatalogQueryStore.getCatalogSections(items);
}
