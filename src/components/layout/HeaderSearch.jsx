// Файл реализует поисковую строку шапки, подсказки товаров и переходы к результатам каталога.

import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { trackEvent } from '../../lib/analytics';
import { captureException } from '../../lib/errorTracking';
import { CATALOG_CANONICAL_PATH } from '../../lib/canonicalPaths.js';
import { fetchProductSuggestions } from '../../lib/productsApi';

const RECENT_SEARCH_KEY = 'yuek.recentCatalogSearches';
const RECENT_SEARCH_LIMIT = 5;
const SEARCH_SUGGESTIONS_LIMIT = 7;
const SEARCH_SUGGESTIONS_DEBOUNCE_MS = 300;
const HEADER_SEARCH_INPUT_ID = 'header-search';
const HEADER_SEARCH_LISTBOX_ID = 'header-search-suggestions';
const HEADER_SEARCH_STATUS_ID = 'site-header-search-status';
// Реальные позиции из текущего каталога; порядок задаёт цикл подсказок.
const SEARCH_PLACEHOLDERS = [
  'ВВГнг(А)-LS 3х1.5',
  'ВВГнг(А)-FRLS 3х2.5',
  'ВВГнг(А)-LS 5х2.5',
  'КГ 4х16',
  'СИП-4 4х16',
  'ПВС 3х1.5',
  'АВБбШв 4х120',
  'АВВГ 4х16',
  'ШВВП 2х0.75',
  'ПУГВ 1х6 белый',
  'КВВГ 4х1.5',
  'ВБШВнг(А)-LS 4х10',
  'NYM 2х1.5',
];

function getHeaderSearchSuggestionId(index) {
  return `${HEADER_SEARCH_LISTBOX_ID}-option-${index}`;
}

function normalizeSearchSuggestionKey(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[^0-9a-zа-я]+/g, '');
}

function formatPositionCount(count) {
  const lastTwo = count % 100;
  const last = count % 10;

  if (lastTwo >= 11 && lastTwo <= 14) {
    return `${count} позиций`;
  }

  if (last === 1) {
    return `${count} позиция`;
  }

  if (last >= 2 && last <= 4) {
    return `${count} позиции`;
  }

  return `${count} позиций`;
}

export default function HeaderSearch() {
  const navigate = useNavigate();
  const location = useLocation();
  const [headerSearch, setHeaderSearch] = useState('');
  const [recentSearches, setRecentSearches] = useState([]);
  const [searchPlaceholder, setSearchPlaceholder] = useState(
    SEARCH_PLACEHOLDERS[0]
  );
  const [isSearchFocused, setIsSearchFocused] = useState(false);
  const placeholderIndexRef = useRef(0);
  const advancePlaceholderRef = useRef(false);
  const [searchSuggestions, setSearchSuggestions] = useState([]);
  const [isSearchCatalogLoading, setIsSearchCatalogLoading] = useState(false);
  const [isSearchSuggestionsOpen, setIsSearchSuggestionsOpen] = useState(false);
  const [activeSearchSuggestionIndex, setActiveSearchSuggestionIndex] =
    useState(-1);
  const searchLoadControllerRef = useRef(null);
  const searchSuggestionsDebounceTimerRef = useRef(null);
  const suggestionListRef = useRef(null);
  const normalizedHeaderSearch = normalizeSearchSuggestionKey(headerSearch);
  const showRecentSearches = !headerSearch.trim();
  const options = showRecentSearches
    ? recentSearches.map((query) => ({ key: `recent:${query}`, query, mark: query, type: 'recent' }))
    : searchSuggestions;
  if (showRecentSearches && options.length) {
    options.push({ key: 'clear-history', type: 'clear-history', mark: 'Очистить историю' });
  }
  const shouldShowSearchSuggestions = isSearchSuggestionsOpen &&
    (options.length > 0 || Boolean(normalizedHeaderSearch && isSearchCatalogLoading));
  const shouldShowSearchLoadingStatus =
    shouldShowSearchSuggestions &&
    isSearchCatalogLoading &&
    searchSuggestions.length === 0;
  const activeSearchSuggestion =
    activeSearchSuggestionIndex >= 0
      ? options[activeSearchSuggestionIndex]
      : null;
  const activeSearchSuggestionId = activeSearchSuggestion
    ? getHeaderSearchSuggestionId(activeSearchSuggestionIndex)
    : undefined;

  useEffect(() => {
    try {
      const stored = JSON.parse(window.localStorage.getItem(RECENT_SEARCH_KEY));
      if (Array.isArray(stored)) {
        setRecentSearches(stored.filter((value) =>
          typeof value === 'string' && value.trim() && value.length <= 256
        ).slice(0, RECENT_SEARCH_LIMIT));
      }
    } catch {
      // The search remains available without browser storage.
    }
  }, []);

  function updateRecentSearches(searches) {
    setRecentSearches(searches);
    try {
      if (searches.length) window.localStorage.setItem(RECENT_SEARCH_KEY, JSON.stringify(searches));
      else window.localStorage.removeItem(RECENT_SEARCH_KEY);
    } catch {
      // Keep history in memory if the browser blocks storage.
    }
  }

  function rememberSearch(query) {
    if (!query || query.length > 256) return;
    const remaining = recentSearches.filter((previous) =>
      previous.toLowerCase() !== query.toLowerCase()
    );
    updateRecentSearches([query, ...remaining].slice(0, RECENT_SEARCH_LIMIT));
  }

  useEffect(() => {
    const list = suggestionListRef.current;
    const option = activeSearchSuggestionId
      ? document.getElementById(activeSearchSuggestionId)
      : null;
    if (!list || !option || !shouldShowSearchSuggestions) return;

    const { top, bottom } = option.getBoundingClientRect();
    const visibleTop = list.getBoundingClientRect().top + list.clientTop;
    const visibleBottom = visibleTop + list.clientHeight;
    if (top < visibleTop) list.scrollTop += top - visibleTop;
    else if (bottom > visibleBottom) list.scrollTop += bottom - visibleBottom;
  }, [activeSearchSuggestionId, shouldShowSearchSuggestions]);

  useEffect(() => {
    if (window.matchMedia?.('(max-width: 640px)').matches) {
      setSearchPlaceholder('Поиск по каталогу');
      return;
    }

    if (isSearchFocused) {
      setSearchPlaceholder(SEARCH_PLACEHOLDERS[placeholderIndexRef.current]);
      advancePlaceholderRef.current = true;
      return;
    }
    if (
      headerSearch ||
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    ) {
      return;
    }

    if (advancePlaceholderRef.current) {
      placeholderIndexRef.current =
        (placeholderIndexRef.current + 1) % SEARCH_PLACEHOLDERS.length;
      advancePlaceholderRef.current = false;
    }
    let length = 0;
    let phase = 'typing';
    let timer;

    function tick() {
      const current = SEARCH_PLACEHOLDERS[placeholderIndexRef.current];

      if (phase === 'typing') {
        length += 1;
        setSearchPlaceholder(current.slice(0, length));
        if (length === current.length) phase = 'pause';
        timer = window.setTimeout(tick, phase === 'pause' ? 1800 : 90);
      } else if (phase === 'pause') {
        phase = 'deleting';
        timer = window.setTimeout(tick, 50);
      } else {
        length -= 1;
        setSearchPlaceholder(current.slice(0, length));
        if (length === 0) {
          placeholderIndexRef.current =
            (placeholderIndexRef.current + 1) % SEARCH_PLACEHOLDERS.length;
          phase = 'typing';
        }
        timer = window.setTimeout(tick, length === 0 ? 350 : 45);
      }
    }

    setSearchPlaceholder('');
    timer = window.setTimeout(tick, 250);
    return () => window.clearTimeout(timer);
  }, [headerSearch, isSearchFocused]);

  useEffect(() => {
    return () => {
      clearSearchSuggestionsDebounce();
      searchLoadControllerRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    setActiveSearchSuggestionIndex((index) =>
      index >= searchSuggestions.length ? -1 : index
    );
  }, [searchSuggestions.length]);

  useEffect(() => {
    const currentSearch =
      new URLSearchParams(location.search).get('search') || '';

    if (
      location.pathname === '/catalog' ||
      location.pathname === CATALOG_CANONICAL_PATH
    ) {
      setHeaderSearch(currentSearch);
    } else {
      setHeaderSearch('');
    }
  }, [location.pathname, location.search]);

  function handleSearchSubmit(event) {
    event.preventDefault();

    const value = headerSearch.trim();
    setIsSearchSuggestionsOpen(false);
    setActiveSearchSuggestionIndex(-1);
    // A header search starts across the whole catalog. Old category, mark,
    // price and pagination constraints must not hide the new results.
    const params = new URLSearchParams();
    const currentParams = new URLSearchParams(location.search);
    for (const key of ['limit', 'sort']) {
      if (currentParams.has(key)) params.set(key, currentParams.get(key));
    }

    if (value) {
      rememberSearch(value);
      trackEvent('search-submit', { length: Math.min(value.length, 128), source: 'header' });
    }

    if (!value) {
      params.delete('search');

      const nextUrl = params.toString()
        ? `${CATALOG_CANONICAL_PATH}?${params.toString()}`
        : CATALOG_CANONICAL_PATH;

      navigate(nextUrl);
      return;
    }

    params.set('search', value);
    navigate(`${CATALOG_CANONICAL_PATH}?${params.toString()}`);
  }

  function loadSearchSuggestions(value) {
    clearSearchSuggestionsDebounce();
    const search = value.trim();

    if (!search) {
      searchLoadControllerRef.current?.abort();
      searchLoadControllerRef.current = null;
      setSearchSuggestions([]);
      setIsSearchCatalogLoading(false);
      setActiveSearchSuggestionIndex(-1);
      return;
    }

    searchLoadControllerRef.current?.abort();
    const controller = new AbortController();
    searchLoadControllerRef.current = controller;
    setIsSearchCatalogLoading(true);

    fetchProductSuggestions(search, SEARCH_SUGGESTIONS_LIMIT, controller.signal)
      .then((items) => {
        if (
          controller.signal.aborted ||
          searchLoadControllerRef.current !== controller
        )
          return;
        setSearchSuggestions(Array.isArray(items) ? items : []);
      })
      .catch((error) => {
        if (
          controller.signal.aborted ||
          searchLoadControllerRef.current !== controller
        )
          return;
        if (error.name !== 'AbortError') {
          captureException(error, { source: 'HeaderSearch.suggestions' });
          setSearchSuggestions([]);
        }
      })
      .finally(() => {
        if (searchLoadControllerRef.current === controller) {
          searchLoadControllerRef.current = null;
          setIsSearchCatalogLoading(false);
        }
      });
  }

  function clearSearchSuggestionsDebounce() {
    if (!searchSuggestionsDebounceTimerRef.current) {
      return;
    }

    window.clearTimeout(searchSuggestionsDebounceTimerRef.current);
    searchSuggestionsDebounceTimerRef.current = null;
  }

  function scheduleSearchSuggestionsLoad(value) {
    const search = value.trim();

    clearSearchSuggestionsDebounce();
    searchLoadControllerRef.current?.abort();
    searchLoadControllerRef.current = null;
    setSearchSuggestions([]);

    if (!search) {
      setSearchSuggestions([]);
      setIsSearchCatalogLoading(false);
      setActiveSearchSuggestionIndex(-1);
      return;
    }

    setIsSearchCatalogLoading(true);
    searchSuggestionsDebounceTimerRef.current = window.setTimeout(() => {
      searchSuggestionsDebounceTimerRef.current = null;
      loadSearchSuggestions(search);
    }, SEARCH_SUGGESTIONS_DEBOUNCE_MS);
  }

  function handleSearchInputChange(event) {
    const value = event.target.value;
    setHeaderSearch(value);
    setIsSearchSuggestionsOpen(true);
    setActiveSearchSuggestionIndex(-1);
    scheduleSearchSuggestionsLoad(value);
  }

  function handleSearchSuggestionSelect(suggestion) {
    if (suggestion.type === 'clear-history') {
      updateRecentSearches([]);
      setActiveSearchSuggestionIndex(-1);
      return;
    }

    const query = suggestion.query || suggestion.mark;
    rememberSearch(query);
    setHeaderSearch(query);
    setIsSearchSuggestionsOpen(false);
    setActiveSearchSuggestionIndex(-1);
    trackEvent('search-submit', { length: Math.min(query.length, 128), source: 'header-suggestion' });
    if (suggestion.type === 'product') {
      navigate(`/product/${encodeURIComponent(suggestion.slug)}`);
      return;
    }
    const params = new URLSearchParams({ search: query });
    if (suggestion.filterMark) params.set('mark', suggestion.filterMark);
    navigate(`${CATALOG_CANONICAL_PATH}?${params}`);
  }

  function handleSearchInputKeyDown(event) {
    if (event.key === 'Escape') {
      setIsSearchSuggestionsOpen(false);
      setActiveSearchSuggestionIndex(-1);
      return;
    }

    if (
      event.key === 'Enter' &&
      shouldShowSearchSuggestions &&
      activeSearchSuggestion
    ) {
      event.preventDefault();
      handleSearchSuggestionSelect(activeSearchSuggestion);
      return;
    }

    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') {
      return;
    }

    if (options.length === 0) {
      return;
    }

    event.preventDefault();
    setIsSearchSuggestionsOpen(true);
    setActiveSearchSuggestionIndex((index) => {
      if (event.key === 'ArrowDown') {
        return index < options.length - 1 ? index + 1 : 0;
      }

      return index > 0 ? index - 1 : options.length - 1;
    });
  }

  return (
    <form className="site-header__search-inline ym-hide-content" onSubmit={handleSearchSubmit}>
      <div className="site-header__search-field">
        <input
          id={HEADER_SEARCH_INPUT_ID}
          type="search"
          className="site-header__search-input"
          placeholder={searchPlaceholder}
          value={headerSearch}
          onChange={handleSearchInputChange}
          onFocus={() => {
            setIsSearchFocused(true);
            setIsSearchSuggestionsOpen(true);
            if (headerSearch.trim()) {
              loadSearchSuggestions(headerSearch);
            }
          }}
          onBlur={(event) => {
            const input = event.currentTarget;
            setIsSearchFocused(false);
            window.setTimeout(() => {
              if (document.activeElement === input) return;
              setIsSearchSuggestionsOpen(false);
              setActiveSearchSuggestionIndex(-1);
            }, 120);
          }}
          onKeyDown={handleSearchInputKeyDown}
          role="combobox"
          aria-label="Поиск по каталогу"
          aria-autocomplete="list"
          aria-controls={HEADER_SEARCH_LISTBOX_ID}
          aria-haspopup="listbox"
          aria-expanded={Boolean(shouldShowSearchSuggestions)}
          aria-activedescendant={activeSearchSuggestionId}
          aria-describedby={
            shouldShowSearchLoadingStatus ? HEADER_SEARCH_STATUS_ID : undefined
          }
        />

        <button
          type="submit"
          className="site-header__search-button"
          aria-label="Найти"
        >
          <svg
            width="19"
            height="19"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-4-4" />
          </svg>
        </button>
      </div>

      <div
        id={HEADER_SEARCH_LISTBOX_ID}
        ref={suggestionListRef}
        className="site-header__search-suggestions"
        role="listbox"
        aria-label={showRecentSearches ? 'Недавние запросы' : 'Подсказки поиска по каталогу'}
        hidden={!shouldShowSearchSuggestions}
      >
        {showRecentSearches && recentSearches.length > 0 && (
          <div className="site-header__search-suggestion-status" role="presentation">
            Недавние запросы
          </div>
        )}
        {shouldShowSearchLoadingStatus ? (
          <div
            id={HEADER_SEARCH_STATUS_ID}
            className="site-header__search-suggestion-status"
            role="status"
            aria-live="polite"
          >
            Ищем товары...
          </div>
        ) : (
          options.map((suggestion, index) => {
            const isActive = activeSearchSuggestionIndex === index;

            return (
              <button
                id={getHeaderSearchSuggestionId(index)}
                key={suggestion.key}
                type="button"
                role="option"
                aria-selected={isActive}
                tabIndex={-1}
                className={`site-header__search-suggestion${
                  suggestion.type === 'product' ? ' site-header__search-suggestion--product' : ''
                }${
                  isActive ? ' site-header__search-suggestion--active' : ''
                }`}
                onMouseDown={(event) => event.preventDefault()}
                onMouseMove={() => setActiveSearchSuggestionIndex(index)}
                onClick={() => handleSearchSuggestionSelect(suggestion)}
              >
                <span className="site-header__search-suggestion-mark">
                  {suggestion.type === 'product'
                    ? suggestion.title
                    : suggestion.type === 'all'
                    ? suggestion.correctedQuery
                      ? `Показать результаты по «${suggestion.correctedQuery}»`
                      : 'Показать все результаты'
                    : suggestion.type === 'correction'
                    ? `Возможно: ${suggestion.mark}`
                    : suggestion.mark}
                </span>
                <span className="site-header__search-suggestion-count">
                  {suggestion.type === 'product'
                    ? `${suggestion.sku} · ${suggestion.inStock ? 'В наличии' : 'Нет в наличии'}`
                    : suggestion.type === 'task' && !suggestion.count
                    ? 'Уточнить подбор'
                    : suggestion.count != null ? formatPositionCount(suggestion.count) : null}
                </span>
              </button>
            );
          })
        )}
      </div>
    </form>
  );
}
