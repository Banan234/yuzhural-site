import { trackEvent } from '../lib/analytics.js';
// Файл рендерит страницу каталога с фильтрами, поиском, категориями и списком товаров.

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import {
  Link,
  useLocation,
  useParams,
  useSearchParams,
} from 'react-router-dom';
import Container from '../components/ui/Container';
import Breadcrumbs from '../components/ui/Breadcrumbs';
import ProductListingView from '../components/catalog/ProductListingView';
import categoryCardImages from '../components/catalog/categoryCardImages.json';
import { CATALOG_MENU } from '../components/layout/catalogMenuData.js';
import { fetchProducts } from '../lib/productsApi';
import { captureException } from '../lib/errorTracking';
import { useSEO } from '../hooks/useSEO';
import { useCatalogFilters } from '../hooks/useCatalogFilters';
import { usePrerenderData } from '../lib/prerenderData';
import { catalogSeoPolicy } from '../../shared/catalogSeoPolicy.js';
import {
  CATALOG_PAGE_SIZE_OPTIONS,
  DEFAULT_CATALOG_PAGE_SIZE as CATALOG_PAGE_SIZE,
  FOUR_COLUMN_CATALOG_PAGE_SIZES,
  SIX_COLUMN_CATALOG_PAGE_SIZES,
} from '../../shared/catalogPagination.js';
import { requestServiceHelp } from '../lib/cableServices.js';
import { russianCountNoun } from '../lib/russianCount.js';
import { messages } from '../../shared/messages.js';
import { NOT_FOUND_SEO, NotFoundPageContent } from './NotFoundPage.jsx';
import catalogCategoriesData from '../../shared/catalogCategories.json';
import { HEATING_CABLE_CATEGORY_SLUG } from '../../shared/heatingCableClassification.js';
import { DATA_CABLE_CATEGORY_SLUG } from '../../shared/dataCableClassification.js';
import {
  CONTROL_CABLE_CATEGORY_SLUG,
  CONTROL_CATEGORY_ALIASES,
} from '../../shared/controlCableClassification.js';
import '../styles/sections/catalog.css';

const CATEGORY_ROUTE_FILTERS = { showAppType: true, showSPE: true };
const POWER_CABLE_CATEGORY_SLUG = 'silovoy-kabel';
const CATALOG_PRERENDER_FILTER_KEYS = [
  'search',
  'mark',
  'priceMin',
  'priceMax',
  'material',
  'construction',
  'cores',
  'section',
  'voltage',
  'powerGroup',
  'appType',
  'spe',
];

const routeEntryBySlug = {};
const parentByChildSlug = {};
const sectionByRouteSlug = {};
for (const section of catalogCategoriesData.sections) {
  routeEntryBySlug[section.slug] = {
    ...section,
    routeType: 'section',
  };
  sectionByRouteSlug[section.slug] = section;
  for (const cat of section.categories) {
    routeEntryBySlug[cat.slug] = {
      ...cat,
      routeType: 'category',
    };
    sectionByRouteSlug[cat.slug] = section;

    for (const sub of cat.subcategories || []) {
      routeEntryBySlug[sub.slug] = {
        ...sub,
        routeType: 'subcategory',
        parentName: cat.name,
        parentSlug: cat.slug,
      };
      parentByChildSlug[sub.slug] = routeEntryBySlug[cat.slug];
      sectionByRouteSlug[sub.slug] = section;
    }
  }
}

function getPositiveQueryNumber(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : fallback;
}

export function doesCatalogPrerenderDataMatchQuery({
  activeCategoryParam,
  prerenderData,
  productQueryOptions = {},
  expectedPath = '/catalog',
}) {
  if (!prerenderData || prerenderData.path !== expectedPath) return false;
  if (
    activeCategoryParam &&
    expectedPath !== `/catalog/${activeCategoryParam}`
  ) {
    return false;
  }

  const prerenderPagination = prerenderData.meta?.pagination || {};
  const currentPage = getPositiveQueryNumber(productQueryOptions.page, 1);
  const prerenderPage = getPositiveQueryNumber(prerenderPagination.page, 1);
  if (currentPage !== prerenderPage) return false;

  const currentLimit = getPositiveQueryNumber(
    productQueryOptions.limit,
    CATALOG_PAGE_SIZE
  );
  const prerenderLimit = getPositiveQueryNumber(
    prerenderPagination.limit,
    CATALOG_PAGE_SIZE
  );
  if (currentLimit !== prerenderLimit) return false;

  if (productQueryOptions.sort && productQueryOptions.sort !== 'default') {
    return false;
  }

  return CATALOG_PRERENDER_FILTER_KEYS.every(
    (key) => !productQueryOptions[key]
  );
}

// Keep in sync with the tile grid in catalog.css.
const CATALOG_PAGE_SIZES_BY_WIDTH = [
  ['(1200px < width < 1800px)', FOUR_COLUMN_CATALOG_PAGE_SIZES],
  ['(min-width: 3200px)', SIX_COLUMN_CATALOG_PAGE_SIZES],
];

function subscribeToCatalogWidth(onChange) {
  const queries = CATALOG_PAGE_SIZES_BY_WIDTH.map(([query]) =>
    window.matchMedia?.(query)
  );
  queries.forEach((media) => media?.addEventListener?.('change', onChange));
  return () =>
    queries.forEach((media) => media?.removeEventListener?.('change', onChange));
}

function getCatalogPageSizeOptions() {
  return (
    CATALOG_PAGE_SIZES_BY_WIDTH.find(([query]) => window.matchMedia?.(query).matches)?.[1] ??
    CATALOG_PAGE_SIZE_OPTIONS
  );
}

function getServerCatalogPageSizeOptions() {
  return CATALOG_PAGE_SIZE_OPTIONS;
}

const SEARCH_FILTER_REMOVAL_LABELS = {
  priceMin: 'Убрать минимальную цену',
  priceMax: 'Убрать максимальную цену',
  flat: 'Снять фильтр по форме',
  material: 'Снять фильтр по материалу',
  construction: 'Снять фильтр по конструкции',
  cores: 'Снять фильтр по числу жил',
  section: 'Снять фильтр по сечению',
  voltage: 'Снять фильтр по напряжению',
  appType: 'Снять фильтр по применению',
  powerGroup: 'Снять фильтр по группе кабеля',
  spe: 'Показать кабели с любой изоляцией',
  mark: 'Снять фильтр по марке',
};

function searchActionCount(count) {
  return `${count} ${russianCountNoun(count, { one: 'позиция', few: 'позиции', many: 'позиций' })}`;
}

export default function CatalogPage() {
  const pageSizeOptions = useSyncExternalStore(
    subscribeToCatalogWidth,
    getCatalogPageSizeOptions,
    getServerCatalogPageSizeOptions
  );
  const { slug } = useParams();
  const location = useLocation();
  const [catalogSearchParams] = useSearchParams();
  const isCategoryRoute = Boolean(slug);
  const categoryParam = catalogSearchParams.get('category') || '';
  const shouldIncludeAdvancedFilters =
    isCategoryRoute || categoryParam === POWER_CABLE_CATEGORY_SLUG;
  const prerenderData = usePrerenderData();
  const expectedPrerenderPath = isCategoryRoute
    ? `/catalog/${slug}`
    : '/catalog';
  const catalogPrerenderData =
    prerenderData.catalog?.path === expectedPrerenderPath
      ? prerenderData.catalog
      : null;
  const { filters, productQueryOptions, updateParam } = useCatalogFilters({
    limit: pageSizeOptions[0],
    includeAdvancedFilters: shouldIncludeAdvancedFilters,
  });
  const routeCategory = isCategoryRoute ? routeEntryBySlug[slug] : null;
  const parentCategory = isCategoryRoute
    ? parentByChildSlug[slug] || null
    : null;
  const seoPolicy = catalogSeoPolicy(
    expectedPrerenderPath,
    catalogSearchParams,
    location.search
  );
  const isMissingCategoryRoute =
    (isCategoryRoute && !routeCategory) || seoPolicy.invalidPage;
  const hasSubcategories =
    Boolean(routeCategory) &&
    routeCategory.routeType === 'category' &&
    Array.isArray(routeCategory.subcategories) &&
    routeCategory.subcategories.length > 0;
  const selectedCategory = isCategoryRoute ? slug : filters.category;
  const activeCategoryParam =
    CONTROL_CATEGORY_ALIASES[selectedCategory] || selectedCategory;
  const hasMatchingPrerenderData = doesCatalogPrerenderDataMatchQuery({
    activeCategoryParam,
    prerenderData: catalogPrerenderData,
    productQueryOptions,
    expectedPath: expectedPrerenderPath,
  });
  const initialCatalogPrerenderData = hasMatchingPrerenderData
    ? catalogPrerenderData
    : null;

  const queryKey = JSON.stringify([
    expectedPrerenderPath,
    activeCategoryParam,
    productQueryOptions,
  ]);
  const trackedSearch = useRef(null);
  const [retryAttempt, setRetryAttempt] = useState(0);
  const [catalogResult, setCatalogResult] = useState(() => ({
    queryKey,
    products: initialCatalogPrerenderData?.items || [],
    catalogSections: initialCatalogPrerenderData?.catalogSections || [],
    productsMeta: initialCatalogPrerenderData?.meta || {},
    isLoading: !initialCatalogPrerenderData,
    error: '',
    fromPrerender: Boolean(initialCatalogPrerenderData),
  }));
  // URL changes render before effects run. A result belongs only to its own URL,
  // including the first frame of back/forward and an in-flight request race.
  const { products, catalogSections, productsMeta, isLoading, error } =
    catalogResult.queryKey === queryKey
      ? catalogResult
      : {
          products: [],
          catalogSections: [],
          productsMeta: {},
          isLoading: true,
          error: '',
        };

  useEffect(() => {
    if (isMissingCategoryRoute) return undefined;
    const controller = new AbortController();
    if (hasMatchingPrerenderData) {
      setCatalogResult((previous) =>
        previous.queryKey === queryKey && previous.fromPrerender
          ? previous
          : {
              queryKey,
              products: catalogPrerenderData.items || [],
              catalogSections: catalogPrerenderData.catalogSections || [],
              productsMeta: catalogPrerenderData.meta || {},
              isLoading: false,
              error: '',
              fromPrerender: true,
            }
      );
      return () => controller.abort();
    }
    setCatalogResult((previous) => ({
      queryKey,
      products: [],
      catalogSections: [],
      productsMeta: {},
      isLoading: true,
      error: previous.queryKey === queryKey ? previous.error : '',
      fromPrerender: false,
    }));
    async function loadProducts() {
      try {
        const result = await fetchProducts(controller.signal, {
          ...productQueryOptions,
          category: activeCategoryParam,
        });
        if (controller.signal.aborted) return;
        if (productQueryOptions.search && trackedSearch.current !== productQueryOptions.search) {
          const count = result.meta?.pagination?.total ?? result.meta?.total ?? result.items.length;
          trackEvent('search-results', { count, outcome: count ? 'found' : 'empty' });
          if (!count) trackEvent('search-empty');
        }
        trackedSearch.current = productQueryOptions.search || null;
        setCatalogResult({
          queryKey,
          products: result.items,
          catalogSections: result.meta?.catalogSections || [],
          productsMeta: result.meta || {},
          isLoading: false,
          error: '',
          fromPrerender: false,
        });
      } catch (requestError) {
        if (controller.signal.aborted || requestError.name === 'AbortError')
          return;
        trackEvent('catalog-load', { outcome: 'failure' });
        captureException(requestError, { source: 'CatalogPage.loadProducts' });
        setCatalogResult({
          queryKey,
          products: [],
          catalogSections: [],
          productsMeta: {},
          isLoading: false,
          error: messages.errors.productApi.catalogLoadFailed,
          fromPrerender: false,
        });
      }
    }
    void loadProducts();
    return () => controller.abort();
  }, [
    activeCategoryParam,
    catalogPrerenderData,
    hasMatchingPrerenderData,
    isMissingCategoryRoute,
    productQueryOptions,
    queryKey,
    retryAttempt,
  ]);

  const activeCategory = useMemo(() => {
    if (routeCategory) return routeCategory;
    if (!activeCategoryParam) return null;
    for (const section of catalogSections) {
      const match = section.categories.find(
        (cat) =>
          cat.slug === activeCategoryParam || cat.name === activeCategoryParam
      );
      if (match) return match;
    }
    return null;
  }, [activeCategoryParam, catalogSections, routeCategory]);

  const routeSection = activeCategoryParam
    ? sectionByRouteSlug[activeCategoryParam]
    : null;
  const breadcrumbItems = [
    { label: 'Главная', to: '/' },
    {
      label: 'Каталог',
      ...(isCategoryRoute || activeCategoryParam ? { to: '/catalog/' } : {}),
    },
  ];
  if (routeCategory?.routeType === 'section') {
    breadcrumbItems.push({ label: routeCategory.name });
  } else if (routeCategory) {
    if (routeSection) {
      breadcrumbItems.push({
        label: routeSection.name,
        to: `/catalog/${routeSection.slug}`,
      });
    }
    if (parentCategory) {
      breadcrumbItems.push({
        label: parentCategory.name,
        to: `/catalog/${parentCategory.slug}`,
      });
    }
    breadcrumbItems.push({ label: routeCategory.name });
  } else if (activeCategory) {
    if (routeSection) {
      breadcrumbItems.push({
        label: routeSection.name,
        to: `/catalog/${routeSection.slug}`,
      });
    }
    breadcrumbItems.push({ label: activeCategory.name });
  }

  const pageTitle = activeCategory ? activeCategory.name : 'Каталог продукции';
  const subcategoryCounts = new Map(
    catalogSections
      .flatMap((section) => section.categories)
      .find((category) => category.slug === activeCategoryParam)
      ?.subcategories?.map((subcategory) => [
        subcategory.slug,
        subcategory.count,
      ]) || []
  );
  const visibleCount =
    productsMeta.pagination?.total ?? productsMeta.total ?? products.length;
  const { removeFilters = [], otherSizes } = productsMeta.search ?? {};

  function searchActionLocation(changes) {
    const params = new URLSearchParams(location.search);
    for (const [key, value] of Object.entries(changes)) {
      if (value == null) params.delete(key);
      else params.set(key, value);
    }
    params.delete('page');
    return { pathname: location.pathname, search: `?${params}` };
  }

  const isPowerCableCategory =
    activeCategoryParam === POWER_CABLE_CATEGORY_SLUG ||
    activeCategory?.slug === POWER_CABLE_CATEGORY_SLUG;
  const categoryCards = filters.search || filters.mark
    ? []
    : routeCategory?.slug === 'specialnye-kabeli'
      ? CATALOG_MENU.find((group) => group.slug === routeCategory.slug).subcategories
      : !selectedCategory
        ? CATALOG_MENU.map(({ title, to }) => ({ label: title, to }))
        : [];
  const listingExtraFilters =
    isCategoryRoute || isPowerCableCategory
      ? {
          ...CATEGORY_ROUTE_FILTERS,
          showPowerGroups: isPowerCableCategory,
        }
      : undefined;
  useSEO(
    isMissingCategoryRoute
      ? NOT_FOUND_SEO
      : {
          title: isCategoryRoute
            ? activeCategory
              ? `${activeCategory.name} — купить оптом в Челябинске`
              : 'Каталог'
            : activeCategory
              ? `Каталог: ${activeCategory.name}`
              : 'Каталог продукции',
          description: activeCategory
            ? `Купить ${activeCategory.name.toLowerCase()} оптом. Актуальный прайс и наличие на складе в Челябинске. ЮжУралЭлектроКабель.`
            : 'Каталог кабельной и некабельной продукции. Кабель, провод, арматура и электрооборудование в наличии и под заказ.',
          canonical: seoPolicy.canonical,
          noindex: seoPolicy.noindex,
        }
  );

  if (isMissingCategoryRoute) {
    return <NotFoundPageContent />;
  }

  return (
    <section
      className={
        isCategoryRoute
          ? 'section'
          : 'section section--dark-soft catalog-section'
      }
    >
      <div className="catalog-page">
        <Container>
          <Breadcrumbs items={breadcrumbItems} />
        </Container>
        <div className="container catalog-page__content">
          <div className="catalog-page__header">
            <h1 className="page-title catalog-page__title">{pageTitle}</h1>
            {!error && (
              <p className="catalog-page__subtitle">
                {isLoading ? (
                  'Загружаем актуальные позиции из прайса...'
                ) : (
                  <>
                    <span className="catalog-page__stock-line">
                      <span className="catalog-page__availability">
                        В наличии
                      </span>{' '}
                      <strong>{visibleCount.toLocaleString('ru-RU')}</strong>{' '}
                      {russianCountNoun(visibleCount, {
                        one: 'позиция',
                        few: 'позиции',
                        many: 'позиций',
                      })}
                      {filters.mark && <> · Марка «{filters.mark}»</>}
                    </span>
                    <span className="catalog-page__shipping-line">
                      Отгрузка со склада в Челябинске
                    </span>
                  </>
                )}
              </p>
            )}
          </div>

          {!isLoading && !error && filters.search && (
            <div className="catalog-search-feedback ym-hide-content" role="status">
              <p>Поиск: «{filters.search}»</p>
              {productsMeta.search?.correctedQuery && (
                <p>Показаны результаты по запросу «{productsMeta.search.correctedQuery}».</p>
              )}
              {visibleCount === 0 && (removeFilters.length > 0 || otherSizes) && (
                <div className="catalog-search-feedback__actions">
                  {removeFilters.map(({ key, count }) => (
                    <Link key={key} className="button-secondary" to={searchActionLocation({ [key]: null })}>
                      {SEARCH_FILTER_REMOVAL_LABELS[key]} · {searchActionCount(count)}
                    </Link>
                  ))}
                  {otherSizes && (
                    <Link
                      className="button-secondary"
                      to={searchActionLocation({ search: otherSizes.query, mark: filters.mark || otherSizes.mark })}
                    >
                      Посмотреть другие размеры · {searchActionCount(otherSizes.count)}
                    </Link>
                  )}
                </div>
              )}
              {visibleCount === 0 &&
                removeFilters.length === 0 &&
                productsMeta.search?.matchedBeforeFilters > 0 && (
                  <p>
                    Товары найдены, но не подходят под выбранные фильтры.{' '}
                    <Link
                      to={`/catalog/?${new URLSearchParams({ search: filters.search })}`}
                    >
                      Показать без фильтров
                    </Link>
                  </p>
                )}
              {productsMeta.search?.task && (
                <>
                  <p><strong>Задача поиска — {productsMeta.search.task.label}</strong></p>
                  {visibleCount > 0 && <p>Перед заказом проверьте, подходит ли кабель для вашей линии.</p>}
                  {productsMeta.search.task.questions.map((question) => (
                    <p key={question}>{question}</p>
                  ))}
                </>
              )}
              {(productsMeta.search?.task || visibleCount === 0) && (
                <div className="catalog-search-feedback__actions">
                  {visibleCount === 0 && productsMeta.search?.task?.categories.map(({ slug, title }) => (
                    <Link key={slug} className="button-secondary" to={`/catalog/${slug}/`}>
                      Смотреть раздел «{title}»
                    </Link>
                  ))}
                  <button
                    type="button"
                    className="button-secondary"
                    aria-haspopup="dialog"
                    onClick={() => requestServiceHelp(
                      'Подбор кабеля по задаче',
                      `Поисковый запрос: ${filters.search.slice(0, 256)}`
                    )}
                  >
                    Помогите подобрать кабель
                  </button>
                </div>
              )}
              {productsMeta.search?.corrections?.length > 0 && (
                <p>
                  Возможно, вы искали:{' '}
                  {productsMeta.search.corrections.map(({ query }, index) => {
                    return (
                      <span key={query}>
                        {index > 0 && ' · '}
                        <Link to={searchActionLocation({ search: query })}>
                          {query}
                        </Link>
                      </span>
                    );
                  })}
                </p>
              )}
            </div>
          )}

          {categoryCards.length > 0 && (
            <nav className="subcategories-grid catalog-category-grid" aria-label="Категории каталога">
              {categoryCards.map(({ label, to }) => (
                <Link key={to} to={to} className="subcategory-card">
                  <img
                    className="catalog-category-grid__image"
                    src={categoryCardImages[to.split('/').pop()]}
                    alt=""
                    decoding="async"
                    loading="lazy"
                  />
                  <span className="subcategory-card__name">{label}</span>
                  <span className="subcategory-card__arrow" aria-hidden="true">›</span>
                </Link>
              ))}
            </nav>
          )}

          <div className="catalog-layout">
            <div className="catalog-main">
              {isCategoryRoute &&
              !filters.search &&
              !filters.mark &&
              hasSubcategories &&
              !isPowerCableCategory &&
              activeCategoryParam !== 'provoda' &&
              activeCategoryParam !== HEATING_CABLE_CATEGORY_SLUG &&
              activeCategoryParam !== DATA_CABLE_CATEGORY_SLUG &&
              activeCategoryParam !== CONTROL_CABLE_CATEGORY_SLUG ? (
                <div
                  className={`subcategories-grid${isPowerCableCategory ? ' subcategories-grid--power' : ''}`}
                >
                  {activeCategory.subcategories.map((sub) => (
                    <Link
                      key={sub.slug}
                      to={`/catalog/${sub.slug}`}
                      className="subcategory-card"
                      style={{ textDecoration: 'none' }}
                    >
                      <span className="subcategory-card__content">
                        <span className="subcategory-card__name">
                          {sub.name}
                        </span>
                        {sub.description && (
                          <span className="subcategory-card__description">
                            {sub.description}
                          </span>
                        )}
                        {subcategoryCounts.has(sub.slug) && (
                          <span className="subcategory-card__count">
                            Позиций:{' '}
                            {subcategoryCounts
                              .get(sub.slug)
                              .toLocaleString('ru-RU')}
                          </span>
                        )}
                      </span>
                      <span className="subcategory-card__arrow">›</span>
                    </Link>
                  ))}
                </div>
              ) : (
                <ProductListingView
                  products={products}
                  isLoading={isLoading}
                  error={error}
                  onRetry={() => {
                    trackEvent('catalog-load', { outcome: 'retry' });
                    setRetryAttempt((attempt) => attempt + 1);
                  }}
                  scopeKey={activeCategoryParam || 'all'}
                  extraFilters={listingExtraFilters}
                  pagination={productsMeta.pagination}
                  pageSizeOptions={pageSizeOptions}
                  filterOptions={productsMeta.facets}
                />
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
