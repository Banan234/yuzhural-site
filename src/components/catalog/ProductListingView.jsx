import { trackEvent } from '../../lib/analytics.js';
import SiteSelect from '../ui/SiteSelect';
import { CATALOG_PAGE_SIZE_OPTIONS } from '../../../shared/catalogPagination.js';
// Файл рендерит список товаров каталога, состояния загрузки, пустые результаты и управление выдачей.

import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import CatalogFacet from './CatalogFacet';
import QuoteAction from '../forms/QuoteAction';
import CatalogSort from './CatalogSort';
import ProductCard from '../ui/ProductCard';
import { formatVoltage } from '../../lib/catalogFilters';
import {
  applyCatalogFiltersAndSort,
  buildCatalogFacetsForQuery,
  filterProductsBySearch,
  normalizeCatalogFilterQuery,
} from '../../../shared/catalogQuery.js';
import { useCatalogFilters } from '../../hooks/useCatalogFilters';

const PRICE_MIN_ID = 'price-min';
const PRICE_MAX_ID = 'price-max';
const VIEW_MODE_STORAGE_KEY = 'yuzhural:catalog-view-mode';

function getPageNumbers(currentPage, totalPages) {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, i) => ({ number: i + 1 }));
  }
  const pages = new Set([1, totalPages]);
  for (
    let i = Math.max(1, currentPage - 2);
    i <= Math.min(totalPages, currentPage + 2);
    i++
  ) {
    pages.add(i);
  }
  const sorted = [...pages].sort((a, b) => a - b);
  const result = [];
  for (let i = 0; i < sorted.length; i++) {
    const number = sorted[i];
    const nextNumber = sorted[i + 1];
    result.push({ number });
    if (nextNumber !== undefined && nextNumber - number > 1) {
      result.push({
        number: Math.floor((number + nextNumber) / 2),
        isGap: true,
      });
    }
  }
  return result;
}

function formatPriceValue(value) {
  return new Intl.NumberFormat('ru-RU', {
    maximumFractionDigits: 0,
  }).format(value);
}

function normalizePriceInput(value) {
  const trimmed = String(value ?? '').trim();
  if (!trimmed) return '';

  const number = Number(trimmed);
  return Number.isFinite(number) ? String(Math.max(0, Math.round(number))) : '';
}

function scrollCatalogGridIntoView() {
  const grid = document.getElementById('catalog-grid');
  if (!grid) return;
  const top = grid.getBoundingClientRect().top + window.scrollY;
  window.scrollTo({ top, behavior: 'smooth' });
}

export default function ProductListingView({
  products,
  isLoading,
  error,
  onRetry,
  extraFilters = {},
  scopeKey,
  pagination = null,
  pageSizeOptions = CATALOG_PAGE_SIZE_OPTIONS,
  filterOptions: serverFilterOptions = null,
}) {
  const {
    showAppType = false,
    showSPE = false,
    showPowerGroups = false,
  } = extraFilters;
  const {
    filters,
    filtersKey: catalogFiltersKey,
    productQueryOptions,
    searchParams,
    updateParam,
    updateParams,
    toggleCsvParam,
    resetFilters,
  } = useCatalogFilters({
    includeAdvancedFilters: showAppType || showSPE || showPowerGroups,
  });
  const {
    search,
    priceMin,
    priceMax,
    priceMinNumber,
    priceMaxNumber,
    sortBy,
    selectedMaterials,
    selectedFlat,
    selectedConstructions,
    selectedCores,
    selectedSections,
    selectedVoltages,
    selectedPowerGroups,
    selectedAppTypes,
    onlySPE,
  } = filters;

  const [priceMinInput, setPriceMinInput] = useState(() =>
    normalizePriceInput(priceMin)
  );
  const [priceMaxInput, setPriceMaxInput] = useState(() =>
    normalizePriceInput(priceMax)
  );
  const [localPage, setLocalPage] = useState(1);
  const [filtersExpanded, setFiltersExpanded] = useState(false);
  const [viewMode, setViewMode] = useState('tiles');
  const filtersSidebarRef = useRef(null);
  const resultsRef = useRef(null);

  useEffect(() => {
    const sidebar = filtersSidebarRef.current;
    const header = document.querySelector('.site-header');
    if (!sidebar || !header) return;
    const measureSpace = () => {
      const headerHeight = header.getBoundingClientRect().height;
      const top = Math.max(
        headerHeight + 16,
        sidebar.getBoundingClientRect().top
      );
      sidebar.style.setProperty('--catalog-header-height', `${headerHeight}px`);
      sidebar.style.setProperty(
        '--catalog-filters-available-height',
        `${Math.max(0, window.innerHeight - top - 16)}px`
      );
    };
    let frame = 0;
    const scheduleMeasure = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        measureSpace();
      });
    };
    measureSpace();
    const observer =
      typeof ResizeObserver === 'undefined'
        ? null
        : new ResizeObserver(scheduleMeasure);
    observer?.observe(header);
    window.addEventListener('scroll', scheduleMeasure, { passive: true });
    window.addEventListener('resize', scheduleMeasure);
    return () => {
      observer?.disconnect();
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', scheduleMeasure);
      window.removeEventListener('resize', scheduleMeasure);
    };
  }, [isLoading, scopeKey]);

  // Читаем после гидратации, чтобы первый рендер совпадал с SSR.
  useEffect(() => {
    try {
      const savedMode = window.localStorage.getItem(VIEW_MODE_STORAGE_KEY);
      if (savedMode === 'tiles' || savedMode === 'list') setViewMode(savedMode);
    } catch {
      // Переключатель работает и при недоступном хранилище браузера.
    }
  }, []);

  function selectViewMode(mode) {
    if (mode !== viewMode) trackEvent('catalog-view', { operation: mode });
    setViewMode(mode);
    try {
      window.localStorage.setItem(VIEW_MODE_STORAGE_KEY, mode);
    } catch {
      // Сохраняем выбранный вид в текущей выдаче, даже если запись запрещена.
    }
  }

  const isServerPaged = Boolean(pagination);
  const pageSize =
    pagination?.limit ?? productQueryOptions.limit ?? pageSizeOptions[0];
  // Keep explicit page sizes in shared links selectable after resizing.
  const visiblePageSizes = pageSizeOptions.includes(pageSize)
    ? pageSizeOptions
    : [pageSize, ...pageSizeOptions];

  useEffect(() => {
    setPriceMinInput(normalizePriceInput(priceMin));
  }, [priceMin]);

  useEffect(() => {
    setPriceMaxInput(normalizePriceInput(priceMax));
  }, [priceMax]);

  // Сбрасываем страницу при любой смене фильтров. Ключ строим один раз
  // из релевантных параметров — без этого зависимости пересоздавались бы
  // на каждый ререндер, провоцируя лишние прогоны эффекта.
  const filtersKey = useMemo(
    () => [scopeKey, catalogFiltersKey, pageSize].join('|'),
    [scopeKey, catalogFiltersKey, pageSize]
  );

  useEffect(() => {
    if (!isServerPaged) {
      setLocalPage(1);
    }
  }, [filtersKey, isServerPaged]);

  function commitPriceRange() {
    const minVal = normalizePriceInput(priceMinInput);
    const maxVal = normalizePriceInput(priceMaxInput);
    if (minVal !== priceMin || maxVal !== priceMax) {
      trackEvent('catalog-filter', { operation: 'price', outcome: minVal || maxVal ? 'apply' : 'remove' });
    }
    setPriceMinInput(minVal);
    setPriceMaxInput(maxVal);
    updateParams({
      priceMin: minVal,
      priceMax: maxVal,
    });
  }

  const searchedProducts = useMemo(() => {
    return isServerPaged ? products : filterProductsBySearch(products, search);
  }, [isServerPaged, products, search]);

  const clientFilterQuery = useMemo(() => {
    return normalizeCatalogFilterQuery({
      selectedMaterials,
      selectedFlat,
      selectedConstructions,
      selectedCores,
      selectedSections,
      selectedVoltages,
      selectedPowerGroups: showPowerGroups ? selectedPowerGroups : [],
      selectedAppTypes: showAppType ? selectedAppTypes : [],
      onlySPE: showSPE && onlySPE,
      priceMinNumber,
      priceMaxNumber,
      sortBy,
    });
  }, [
    selectedMaterials,
    selectedFlat,
    selectedConstructions,
    selectedCores,
    selectedSections,
    selectedVoltages,
    selectedPowerGroups,
    showPowerGroups,
    selectedAppTypes,
    showAppType,
    showSPE,
    onlySPE,
    priceMinNumber,
    priceMaxNumber,
    sortBy,
  ]);

  const localFilterOptions = useMemo(
    () => buildCatalogFacetsForQuery(searchedProducts, clientFilterQuery),
    [searchedProducts, clientFilterQuery]
  );

  const filteredProducts = useMemo(() => {
    if (isServerPaged) return products;

    return applyCatalogFiltersAndSort(searchedProducts, clientFilterQuery);
  }, [searchedProducts, clientFilterQuery, isServerPaged, products]);

  const filterOptions = useMemo(() => {
    const source = serverFilterOptions || localFilterOptions;
    return {
      ...source,
      materials: source.materials || [],
      constructions: source.constructions || [],
      cores: source.cores || [],
      sections: source.sections || [],
      voltages: source.voltages || [],
      appTypes: source.appTypes || [],
      powerGroups:
        source.powerGroups?.length > 0
          ? source.powerGroups
          : localFilterOptions.powerGroups || [],
    };
  }, [localFilterOptions, serverFilterOptions]);
  const priceSliderMax = Math.max(
    1,
    Math.ceil(
      Math.max(
        Number(filterOptions.maxPrice) || 0,
        Math.max(0, ...products.map((product) => Number(product.price) || 0))
      )
    )
  );
  const priceRangeMin = Math.min(
    priceSliderMax,
    Math.max(0, Math.round(Number(priceMinInput) || 0))
  );
  const priceRangeMax = Math.max(
    priceRangeMin,
    Math.min(
      priceSliderMax,
      priceMaxInput.trim()
        ? Math.round(Number(priceMaxInput) || 0)
        : priceSliderMax
    )
  );
  const priceMinPercent = (priceRangeMin / priceSliderMax) * 100;
  const priceMaxPercent = (priceRangeMax / priceSliderMax) * 100;
  const priceScaleValues = [0, priceSliderMax];
  const page = pagination?.page || localPage;
  const resultCount = pagination?.total ?? filteredProducts.length;
  const totalPages =
    pagination?.totalPages || Math.ceil(filteredProducts.length / pageSize);
  const visibleProducts = isServerPaged
    ? products
    : filteredProducts.slice((localPage - 1) * pageSize, localPage * pageSize);

  const resultsKey = visibleProducts.map((product) => product.id).join(',');
  useEffect(() => {
    const results = resultsRef.current;
    if (
      isLoading ||
      error ||
      !results?.animate ||
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    )
      return;
    const animation = results.animate(
      [
        { opacity: 0.35, transform: 'translateY(6px)' },
        { opacity: 1, transform: 'translateY(0)' },
      ],
      { duration: 240, easing: 'ease-out' }
    );
    return () => animation.cancel();
  }, [resultsKey, isLoading, error, viewMode]);

  const facets = [
    {
      key: 'materials',
      param: 'material',
      label: 'Материал жилы',
      selected: selectedMaterials,
    },
    {
      key: 'constructions',
      param: 'construction',
      label: 'Исполнение жилы',
      selected: selectedConstructions,
    },
    {
      key: 'flat',
      param: 'flat',
      label: 'Плоский',
      selected: selectedFlat,
      format: (value) => (value === 'yes' ? 'Да' : 'Нет'),
    },
    {
      key: 'cores',
      param: 'cores',
      label: 'Кол-во жил',
      selected: selectedCores,
    },
    {
      key: 'sections',
      param: 'section',
      label: 'Сечение, мм²',
      selected: selectedSections,
      format: (value) => Number(value).toLocaleString('ru-RU'),
    },
    {
      key: 'voltages',
      param: 'voltage',
      label: 'Напряжение, кВ',
      selected: selectedVoltages,
      format: formatVoltage,
    },
  ];
  const activeFilters = [
    ...[
      ...facets,
      { param: 'appType', selected: showAppType ? selectedAppTypes : [] },
      { param: 'powerGroup', selected: showPowerGroups ? selectedPowerGroups : [] },
    ].flatMap(({ param, label, selected, format }) =>
      selected.map((value) => {
        const formatted = format ? format(value) : value;
        let text = label ? `${label}: ${formatted}` : formatted;
        if (param === 'cores') text = `Жил: ${value}`;
        if (param === 'flat' && value === 'yes') text = 'Плоский';
        return {
          param,
          value,
          text,
          remaining: selected.filter((item) => item !== value).join(','),
        };
      })
    ),
    ...(showSPE && onlySPE ? [{ param: 'spe', text: 'Только СПЭ' }] : []),
    ...(priceMin ? [{ param: 'priceMin', text: `Цена от ${priceMin} ₽` }] : []),
    ...(priceMax ? [{ param: 'priceMax', text: `Цена до ${priceMax} ₽` }] : []),
    ...(search ? [{ param: 'search', text: `Поиск: ${search}` }] : []),
  ];
  const hasActiveFilters = activeFilters.length > 0;
  const location = useLocation();
  function toggleTrackedFilter(param, value, selected) {
    trackEvent('catalog-filter', { operation: param, outcome: selected ? 'remove' : 'apply' });
    toggleCsvParam(param, value);
  }
  function pageHref(nextPage) {
    const params = new URLSearchParams(searchParams);
    if (nextPage > 1) params.set('page', String(nextPage));
    else params.delete('page');
    const query = params.toString();
    return location.pathname + (query ? `?${query}` : '');
  }
  function handlePageNavigation(event, nextPage, source = 'number') {
    trackEvent('catalog-page', { source, count: nextPage });
    // Native modified clicks must retain their browser behavior.
    if (
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    )
      return;
    if (nextPage === page) {
      event.preventDefault();
      return;
    }
    if (!isServerPaged) setLocalPage(nextPage);
    requestAnimationFrame(scrollCatalogGridIntoView);
  }

  return (
    <div className="catalog-listing-layout">
      <aside
        ref={filtersSidebarRef}
        className="catalog-filters-sidebar"
        aria-label="Фильтры товаров"
      >
        <div className="catalog-filter-panel catalog-filter-panel--sidebar">
          <div className="catalog-filter-panel__head">
            <span className="catalog-filter-panel__title">Фильтры</span>
            <button
              type="button"
              className="catalog-filters-toggle"
              aria-expanded={filtersExpanded}
              aria-controls="catalog-filters-body"
              onClick={() => setFiltersExpanded(!filtersExpanded)}
            >
              {filtersExpanded
                ? 'Свернуть'
                : hasActiveFilters
                  ? 'Изменить фильтры'
                  : 'Открыть фильтры'}
            </button>
            <button
              type="button"
              className="catalog-filter-panel__reset"
              onClick={() => {
                trackEvent('catalog-filter', { operation: 'all', outcome: 'reset' });
                resetFilters();
              }}
              disabled={!hasActiveFilters}
              aria-label="Сбросить фильтры"
            >
              Сбросить
            </button>
          </div>

          <div
            className={`catalog-filter-panel__body${filtersExpanded ? ' catalog-filter-panel__body--expanded' : ''}`}
            id="catalog-filters-body"
            role="region"
            aria-label="Параметры фильтрации товаров"
            tabIndex={0}
          >
            <form
              className="catalog-price-range"
              onSubmit={(e) => {
                e.preventDefault();
                commitPriceRange();
              }}
            >
              <span className="catalog-price-range__label">Цена, ₽</span>
              <div className="catalog-price-range__inputs">
                <label className="visually-hidden" htmlFor={PRICE_MIN_ID}>
                  Цена от, ₽
                </label>
                <input
                  id={PRICE_MIN_ID}
                  type="number"
                  inputMode="numeric"
                  min="0"
                  max={priceSliderMax}
                  step="1"
                  className="catalog-price-range__input"
                  placeholder={formatPriceValue(0)}
                  value={priceMinInput}
                  onChange={(e) => setPriceMinInput(e.target.value)}
                  onBlur={commitPriceRange}
                />
                <label className="visually-hidden" htmlFor={PRICE_MAX_ID}>
                  Цена до, ₽
                </label>
                <input
                  id={PRICE_MAX_ID}
                  type="number"
                  inputMode="numeric"
                  min="0"
                  max={priceSliderMax}
                  step="1"
                  className="catalog-price-range__input"
                  placeholder={formatPriceValue(priceSliderMax)}
                  value={priceMaxInput}
                  onChange={(e) => setPriceMaxInput(e.target.value)}
                  onBlur={commitPriceRange}
                />
              </div>
              <div className="catalog-price-range__slider">
                <div className="catalog-price-range__track" />
                <div
                  className="catalog-price-range__track-fill"
                  style={{
                    left: `${priceMinPercent}%`,
                    width: `${priceMaxPercent - priceMinPercent}%`,
                  }}
                />
                <input
                  type="range"
                  aria-label="Минимальная цена"
                  min="0"
                  max={priceSliderMax}
                  step="1"
                  value={priceRangeMin}
                  onChange={(event) =>
                    setPriceMinInput(
                      String(
                        Math.min(Number(event.target.value), priceRangeMax)
                      )
                    )
                  }
                  onPointerUp={commitPriceRange}
                  onKeyUp={commitPriceRange}
                  className="catalog-price-range__range catalog-price-range__range--min"
                  style={{
                    zIndex: priceRangeMin > priceSliderMax * 0.9 ? 4 : 3,
                  }}
                />
                <input
                  type="range"
                  aria-label="Максимальная цена"
                  min="0"
                  max={priceSliderMax}
                  step="1"
                  value={priceRangeMax}
                  onChange={(event) =>
                    setPriceMaxInput(
                      String(
                        Math.max(Number(event.target.value), priceRangeMin)
                      )
                    )
                  }
                  onPointerUp={commitPriceRange}
                  onKeyUp={commitPriceRange}
                  className="catalog-price-range__range catalog-price-range__range--max"
                />
              </div>
              <div className="catalog-price-range__scale" aria-hidden="true">
                {priceScaleValues.map((value, index) => (
                  <span
                    key={index}
                    className={
                      index > 0 && index < priceScaleValues.length - 1
                        ? 'catalog-price-range__tick catalog-price-range__tick--marked'
                        : 'catalog-price-range__tick'
                    }
                  >
                    {formatPriceValue(value)}
                  </span>
                ))}
              </div>
            </form>

            {facets.map((facet) => (
              <CatalogFacet
                key={facet.key}
                label={facet.label}
                values={filterOptions[facet.key]}
                selected={facet.selected}
                counts={filterOptions.facetCounts?.[facet.key]}
                format={facet.format}
                onToggle={(value) => toggleTrackedFilter(facet.param, value, facet.selected.includes(value))}
              />
            ))}

            {showAppType && filterOptions.appTypes.length > 0 && (
              <div className="catalog-filter-row">
                <span className="catalog-filter-row__label">Применение</span>
                <div className="catalog-filter-row__tags">
                  {filterOptions.appTypes.map((t) => (
                    <button
                      key={t}
                      type="button"
                      aria-pressed={selectedAppTypes.includes(t)}
                      className={`catalog-filter-tag${
                        selectedAppTypes.includes(t)
                          ? ' catalog-filter-tag--active'
                          : ''
                      }`}
                      onClick={() => toggleTrackedFilter('appType', t, selectedAppTypes.includes(t))}
                    >
                      {t}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {showPowerGroups && filterOptions.powerGroups.length > 0 && (
              <div className="catalog-filter-row">
                <span className="catalog-filter-row__label">
                  Группа силового кабеля
                </span>
                <div className="catalog-filter-row__tags">
                  {filterOptions.powerGroups.map((group) => (
                    <button
                      key={group}
                      type="button"
                      aria-pressed={selectedPowerGroups.includes(group)}
                      className={`catalog-filter-tag${
                        selectedPowerGroups.includes(group)
                          ? ' catalog-filter-tag--active'
                          : ''
                      }`}
                      onClick={() => toggleTrackedFilter('powerGroup', group, selectedPowerGroups.includes(group))}
                    >
                      {group}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {showSPE && filterOptions.hasSPE && (
              <div className="catalog-filter-row">
                <span className="catalog-filter-row__label">Тип изоляции</span>
                <div className="catalog-filter-row__tags">
                  <button
                    type="button"
                    aria-pressed={onlySPE}
                    className={`catalog-filter-tag${
                      onlySPE ? ' catalog-filter-tag--active' : ''
                    }`}
                    onClick={() => {
                      trackEvent('catalog-filter', { operation: 'spe', outcome: onlySPE ? 'remove' : 'apply' });
                      updateParam('spe', onlySPE ? '' : '1');
                    }}
                  >
                    Только СПЭ
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </aside>

      <div className="catalog-results-main">
        {!error && (
          <div className="catalog-filter-summary">
            <div className="catalog-sort-row" aria-label="Сортировать товары">
              <CatalogSort
                value={sortBy}
                onChange={(value) => {
                  trackEvent('catalog-sort', { operation: value });
                  updateParam('sort', value);
                }}
              />
              <label className="catalog-page-size">
                <span>Выводить по:</span>
                <SiteSelect
                  className="catalog-page-size__select"
                  aria-label="Количество товаров на странице"
                  value={pageSize}
                  onChange={(event) => updateParam('limit', event.target.value)}
                >
                  {visiblePageSizes.map((size) => (
                    <option key={size} value={size}>
                      {size}
                    </option>
                  ))}
                </SiteSelect>
              </label>
              <div
                className="catalog-view-switch"
                aria-label="Вид списка товаров"
              >
                <button
                  type="button"
                  className={`catalog-view-switch__button${
                    viewMode === 'tiles'
                      ? ' catalog-view-switch__button--active'
                      : ''
                  }`}
                  aria-label="Плиточное отображение"
                  aria-pressed={viewMode === 'tiles'}
                  title="Плиточное отображение"
                  onClick={() => selectViewMode('tiles')}
                >
                  <svg viewBox="0 0 20 20" aria-hidden="true">
                    <rect x="2.5" y="2.5" width="5.5" height="5.5" rx="1" />
                    <rect x="12" y="2.5" width="5.5" height="5.5" rx="1" />
                    <rect x="2.5" y="12" width="5.5" height="5.5" rx="1" />
                    <rect x="12" y="12" width="5.5" height="5.5" rx="1" />
                  </svg>
                </button>
                <button
                  type="button"
                  className={`catalog-view-switch__button${
                    viewMode === 'list'
                      ? ' catalog-view-switch__button--active'
                      : ''
                  }`}
                  aria-label="Прайс-лист"
                  aria-pressed={viewMode === 'list'}
                  title="Прайс-лист"
                  onClick={() => selectViewMode('list')}
                >
                  <svg viewBox="0 0 20 20" aria-hidden="true">
                    <path d="M7.5 4h10M7.5 10h10M7.5 16h10" />
                    <circle cx="3.5" cy="4" r=".8" />
                    <circle cx="3.5" cy="10" r=".8" />
                    <circle cx="3.5" cy="16" r=".8" />
                  </svg>
                </button>
              </div>
            </div>
          </div>
        )}

        {hasActiveFilters && (
          <ul className="catalog-active-filters ym-hide-content" aria-label="Выбранные фильтры">
            {activeFilters.map(({ param, value, text, remaining = '' }) => (
              <li key={`${param}:${value ?? ''}`}>
                <button
                  type="button"
                  className="catalog-filter-tag catalog-active-filters__remove"
                  aria-label={`Снять фильтр «${text}»`}
                  onClick={() => {
                    trackEvent('catalog-filter', { operation: param, outcome: 'remove' });
                    updateParam(param, remaining);
                  }}
                >
                  <span>{text}</span>
                  <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                    <path
                      d="m4 4 8 8m0-8-8 8"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.5"
                      strokeLinecap="round"
                    />
                  </svg>
                </button>
              </li>
            ))}
          </ul>
        )}

        <div ref={resultsRef}>
          {error ? (
            <div className="catalog-empty">
              <p role="status">
                {isLoading
                  ? 'Загружаем актуальные позиции из прайса...'
                  : error}
              </p>
              {onRetry && (
                <button
                  type="button"
                  className="button button--secondary"
                  onClick={() => {
                    if (!isLoading) onRetry();
                  }}
                  aria-disabled={isLoading}
                >
                  Повторить
                </button>
              )}
            </div>
          ) : isLoading ? (
            <div className="catalog-empty">
              Подготавливаем товары из прайса...
            </div>
          ) : resultCount > 0 ? (
            <>
              <div
                id="catalog-grid"
                className="catalog-grid-anchor"
                aria-hidden="true"
              />
              <h2 className="visually-hidden">Товары каталога</h2>
              <div
                className={`products-grid products-grid--catalog products-grid--catalog-${viewMode}`}
              >
                {visibleProducts.map((product) => (
                  <ProductCard
                    key={product.id}
                    product={product}
                    variant={
                      viewMode === 'list' ? 'catalog-list' : 'catalog-tile'
                    }
                  />
                ))}
              </div>

              {totalPages > 1 && (
                <div className="catalog-pagination">
                  {page === 1 ? (
                    <button
                      type="button"
                      className="catalog-pagination__btn"
                      disabled
                    >
                      ← Назад
                    </button>
                  ) : (
                    <Link
                      className="catalog-pagination__btn"
                      to={pageHref(page - 1)}
                      onClick={(event) => handlePageNavigation(event, page - 1)}
                    >
                      ← Назад
                    </Link>
                  )}
                  {getPageNumbers(page, totalPages).map(
                    ({ number: p, isGap }) => (
                      <Link
                        key={p}
                        to={pageHref(p)}
                        aria-label={
                          isGap ? `Перейти на страницу ${p}` : undefined
                        }
                        aria-current={p === page ? 'page' : undefined}
                        className={`catalog-pagination__page${p === page ? ' catalog-pagination__page--active' : ''}${isGap ? ' catalog-pagination__page--gap' : ''}`}
                        onClick={(event) => handlePageNavigation(event, p, isGap ? 'gap' : 'number')}
                      >
                        {isGap ? '…' : p}
                      </Link>
                    )
                  )}
                  {page === totalPages ? (
                    <button
                      type="button"
                      className="catalog-pagination__btn"
                      disabled
                    >
                      Вперёд →
                    </button>
                  ) : (
                    <Link
                      className="catalog-pagination__btn"
                      to={pageHref(page + 1)}
                      onClick={(event) => handlePageNavigation(event, page + 1)}
                    >
                      Вперёд →
                    </Link>
                  )}
                </div>
              )}
            </>
          ) : (
            <div className="catalog-empty">
              <p>По вашему запросу товары не найдены.</p>
              {search && (
                <QuoteAction
                  className="button-secondary"
                  to={`/specification/?${new URLSearchParams({ request: `Помогите подобрать: ${search}` })}`}
                >
                  Нужен подбор
                </QuoteAction>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
