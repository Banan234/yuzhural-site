import { isProductPending } from '../../shared/productAvailability.js';
import ResponsiveProductImage from '../components/ui/ResponsiveProductImage.jsx';
import {
  clampCartQuantity,
  getCartQuantityLimit,
} from '../lib/cartQuantity.js';
import { cableCutItem, isCutToLength, planCableCut, quoteCutItems } from '../lib/cableCut.js';
import { calculateQuote, formatQuoteMoney } from '../../shared/quoteMoney.js';
import { formatManufacturerTitle } from '../../shared/manufacturerTitle.js';
// Файл рендерит карточку товара, характеристики, похожие позиции, действия корзины и SEO.

import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import Container from '../components/ui/Container';
import Breadcrumbs from '../components/ui/Breadcrumbs';
import ProductCard from '../components/ui/ProductCard';
import Modal from '../components/ui/Modal';
import ProductSupplyPanel from '../components/purchase/ProductSupplyPanel';
import ProductServiceLinks from '../components/services/ProductServiceLinks';
import ProductDesignation from '../components/catalog/ProductDesignation';
import ProductVariantPicker from '../components/catalog/ProductVariantPicker';
import ProductOffersTable from '../components/catalog/ProductOffersTable.jsx';
import { getProductPurchaseItem } from '../../shared/productOffers.js';
import { fetchProductBySlug, fetchRelatedProducts } from '../lib/productsApi';
import { useCartStore } from '../store/useCartStore';
import { useSEO } from '../hooks/useSEO';
import { useJsonLd } from '../hooks/useJsonLd';
import { trackEvent } from '../lib/analytics';
import { captureException } from '../lib/errorTracking';
import { formatProductPrice } from '../lib/productPrice';
import { usePrerenderData } from '../lib/prerenderData';
import { CATALOG_CANONICAL_PATH } from '../lib/canonicalPaths.js';
import {
  buildProductBreadcrumbJsonLd,
  getProductBreadcrumbs,
  buildProductJsonLd,
  buildProductMetaDescription,
  buildProductMetaTitle,
} from '../lib/productSeo';
import {
  getProductImage,
  getProductImageAlt,
} from '../../shared/productImagePresentation.js';
import { messages } from '../../shared/messages.js';
import {
  getBuyerDesignation,
  getProductDescriptionBlocks,
} from '../../shared/productBuyerContent.js';
import { NOT_FOUND_SEO, NotFoundPageContent } from './NotFoundPage.jsx';
import '../styles/sections/catalog.css';
import '../styles/sections/product-detail.css';

const BREADCRUMB_JSON_LD_ID = 'product-breadcrumb-json-ld';
const PRODUCT_JSON_LD_ID = 'product-product-json-ld';
const QUANTITY_INPUT_ID = 'product-quantity-input';

function getProductDisplayTitle(product) {
  return formatManufacturerTitle(
    product?.title || product?.fullName || product?.name || product?.mark || '',
    product
  );
}

function SupplyIcon({ type }) {
  const paths = {
    truck: (
      <>
        <path d="M3 5h11v12H3zM14 9h4l3 4v4h-7" />
        <circle cx="7" cy="18" r="2" />
        <circle cx="18" cy="18" r="2" />
      </>
    ),
    pin: (
      <>
        <path d="M20 10c0 6-8 11-8 11S4 16 4 10a8 8 0 1 1 16 0Z" />
        <circle cx="12" cy="10" r="2.5" />
      </>
    ),
    file: (
      <>
        <path d="M14 3H5v18h14V8zM14 3v5h5M8 13h8M8 17h5" />
      </>
    ),
  };
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths[type]}
    </svg>
  );
}

export default function ProductPage() {
  const { slug } = useParams();
  const prerenderData = usePrerenderData();
  const serverNotFound = prerenderData.httpStatus === 404;
  const initialProduct =
    prerenderData.product && prerenderData.product.slug === slug
      ? prerenderData.product
      : null;
  const addItem = useCartStore((state) => state.addItem);
  const [quantity, setQuantity] = useState(1);
  const [cartFeedback, setCartFeedback] = useState('');
  const [selectedTab, setSelectedTab] = useState(null);
  const [product, setProduct] = useState(() => initialProduct);
  const trackedProduct = useRef(null);
  const [selectedOfferId, setSelectedOfferId] = useState(null);
  const [isImageOpen, setIsImageOpen] = useState(false);
  useEffect(() => {
    setIsImageOpen(false);
  }, [slug]);
  const preferredProduct = getProductPurchaseItem(
    product,
    selectedOfferId ?? product?.selectedOfferId
  );
  const cutToLength = isCutToLength(product);
  const enteredLength = Number(quantity);
  const requestedLength =
    Number.isFinite(enteredLength) && enteredLength > 0
      ? Math.ceil(enteredLength)
      : 1;
  const cutItem = cutToLength
    ? cableCutItem(product, preferredProduct, requestedLength)
    : null;
  const cutPlan = cutItem ? planCableCut(cutItem) : null;
  const purchaseProduct = cutPlan?.parts.length === 1
    ? getProductPurchaseItem(product, cutPlan.parts[0].id)
    : preferredProduct;
  useEffect(() => {
    if (preferredProduct && !cutToLength)
      setQuantity((value) => clampCartQuantity(preferredProduct, value));
  }, [product, selectedOfferId, cutToLength]);
  useEffect(() => {
    setSelectedOfferId(null);
  }, [slug]);
  useEffect(() => {
    if (product?.offers?.length && window.location.hash === '#product-offers') {
      document
        .getElementById('product-offers')
        ?.scrollIntoView?.({ block: 'start' });
    }
  }, [product]);
  const [relatedProducts, setRelatedProducts] = useState([]);
  const [isLoading, setIsLoading] = useState(
    () => !initialProduct && !serverNotFound
  );
  const [isNotFound, setIsNotFound] = useState(() => serverNotFound);
  const [error, setError] = useState('');

  useEffect(() => {
    const readTabFromHash = () => setSelectedTab(window.location.hash.slice(1));
    readTabFromHash();
    window.addEventListener('hashchange', readTabFromHash);
    return () => window.removeEventListener('hashchange', readTabFromHash);
  }, [slug]);

  useSEO(
    isNotFound
      ? NOT_FOUND_SEO
      : {
          title: product ? buildProductMetaTitle(product) : undefined,
          description: product ? buildProductMetaDescription(product) : '',
          ogType: 'product',
          image: product ? getProductImage(product) : undefined,
          canonical:
            product?.slug || slug ? `/product/${product?.slug || slug}` : false,
        }
  );

  useEffect(() => {
    const controller = new AbortController();

    if (serverNotFound) {
      setProduct(null);
      setIsLoading(false);
      setIsNotFound(true);
      setError('');
      return () => controller.abort();
    }

    if (initialProduct) {
      setQuantity(1);
      setCartFeedback('');
      setRelatedProducts([]);
      setProduct(initialProduct);
      setIsLoading(false);
      setIsNotFound(false);
      setError('');
      return () => controller.abort();
    }

    setQuantity(1);
    setCartFeedback('');
    setRelatedProducts([]);
    setProduct(null);
    setIsNotFound(false);

    async function load() {
      let item = null;

      try {
        setIsLoading(true);
        setError('');

        item = await fetchProductBySlug(slug, controller.signal);

        setIsNotFound(!item);
        setProduct(item);
      } catch (requestError) {
        if (requestError.name === 'AbortError') {
          return;
        }

        if (requestError.status === 404) {
          setIsNotFound(true);
          setProduct(null);
          setRelatedProducts([]);
          setIsLoading(false);
          return;
        }

        captureException(requestError, {
          source: 'ProductPage.loadProduct',
          slug: typeof slug === 'string' ? slug : undefined,
        });
        setError(
          requestError.message || messages.errors.productApi.productLoadFailed
        );
        setIsLoading(false);
        return;
      }

      setIsLoading(false);
      if (!item) {
        return;
      }

      try {
        const related = await fetchRelatedProducts(slug, 8, controller.signal);
        setRelatedProducts(related);
      } catch (requestError) {
        if (requestError.name === 'AbortError') {
          return;
        }

        captureException(requestError, {
          source: 'ProductPage.loadRelatedProducts',
          slug: typeof slug === 'string' ? slug : undefined,
        });
        setRelatedProducts([]);
      }
    }

    load();

    return () => controller.abort();
  }, [initialProduct, slug, serverNotFound]);

  useEffect(() => {
    if (trackedProduct.current !== slug) trackedProduct.current = null;
    if (!product || isLoading || product.slug !== slug || trackedProduct.current === slug) {
      return;
    }
    trackedProduct.current = slug;
    trackEvent('product-view', {
      sku: product.sku || product.id,
      category: product.catalogCategorySlug || product.catalogSectionSlug,
    });
  }, [isLoading, product, slug]);

  const breadcrumbJsonLd = buildProductBreadcrumbJsonLd(product);
  const productJsonLd = buildProductJsonLd(product);

  useJsonLd(BREADCRUMB_JSON_LD_ID, breadcrumbJsonLd);
  useJsonLd(PRODUCT_JSON_LD_ID, productJsonLd);

  if (isLoading) {
    return (
      <section className="section">
        <Container>
          <Breadcrumbs
            items={[
              { label: 'Главная', to: '/' },
              { label: 'Каталог', to: CATALOG_CANONICAL_PATH },
              { label: 'Товар' },
            ]}
          />
        </Container>
        <Container>
          <h1 className="page-title">Загружаем товар</h1>
          <p className="page-subtitle">
            Проверяем актуальные данные из прайса.
          </p>
        </Container>
      </section>
    );
  }

  if (isNotFound) {
    return <NotFoundPageContent />;
  }

  if (!product) {
    return (
      <section className="section">
        <Container>
          <Breadcrumbs
            items={[
              { label: 'Главная', to: '/' },
              { label: 'Каталог', to: CATALOG_CANONICAL_PATH },
              { label: 'Товар' },
            ]}
          />
        </Container>
        <Container>
          <h1 className="page-title">
            {error
              ? messages.errors.productApi.productLoadFailed
              : messages.errors.productApi.productNotFound}
          </h1>
          <p className="page-subtitle">
            {error || messages.errors.productApi.productNotFoundDescription}
          </p>
          <Link to={CATALOG_CANONICAL_PATH} className="button-primary">
            {messages.text.backToCatalog}
          </Link>
        </Container>
      </section>
    );
  }

  function openProductQuoteModal() {
    if (isProductPending(product)) return;
    if (!isProductInStock && !cutItem) {
      window.dispatchEvent(
        new CustomEvent('open-quote-modal', {
          detail: {
            title: 'Запрос КП по этой позиции',
            subtitle: 'Укажите нужное количество в комментарии и оставьте телефон.',
            comment: `Поставка под заказ: ${productTitle} (${purchaseProduct.sku || 'без артикула'}). Нужное количество: `,
            source: 'Карточка товара под заказ',
            items: null,
          },
        })
      );
      return;
    }
    window.dispatchEvent(
      new CustomEvent('open-cart-quote-modal', {
        detail: {
          title: 'Запрос КП по этой позиции',
          description:
            'Заполните форму, и мы подготовим коммерческое предложение по выбранной позиции.',
          items: [cutItem || { ...purchaseProduct, quantity }],
        },
      })
    );
  }

  const manufacturerName = String(product.manufacturer || '').trim();
  const dataPending = isProductPending(product);
  const productTitle = getProductDisplayTitle(product);
  const { description: productDescription, sections: descriptionSections } =
    getProductDescriptionBlocks(product);
  const hasDescription = Boolean(productDescription || descriptionSections.length);
  const designation = getBuyerDesignation(product.designationDecoded);
  const productImage = getProductImage(product);
  const productImageAlt = getProductImageAlt(product);
  const isProductInStock =
    typeof purchaseProduct.inStock === 'boolean'
      ? purchaseProduct.inStock
      : Number(purchaseProduct.stock) > 0;
  const leadTime = product.leadTime || 'уточняем';
  const productPrice = formatProductPrice(
    purchaseProduct.price,
    purchaseProduct.unit,
    {
      context: 'request',
    }
  );

  const specs = Object.entries(product.specs || {})
    .filter(
      ([, value]) =>
        value !== null && value !== undefined && String(value).trim()
    )
    .map(([key, value]) => [
      key,
      key === 'Марка' ? product.catalogContent?.familyMark || value : value,
    ]);
  const summarySpecs = specs
    .filter(([key]) => !/остаток|ед\.\s*изм|марка/i.test(key))
    .slice(0, 5);
  const tabs = [
    ...(specs.length
      ? [{ id: 'product-specifications', label: 'Характеристики' }]
      : []),
    ...(hasDescription ? [{ id: 'product-description', label: 'Описание' }] : []),
    ...(designation ? [{ id: 'product-marking', label: 'Расшифровка марки' }] : []),
    ...(!dataPending
      ? [{ id: 'product-documents', label: 'Партия и документы' }]
      : []),
    { id: 'product-delivery', label: 'Получение и оплата' },
  ];
  const activeTab = tabs.some(({ id }) => id === selectedTab)
    ? selectedTab
    : tabs[0].id;

  function selectTab(event, id) {
    event.preventDefault();
    setSelectedTab(id);
    window.history.replaceState(window.history.state, '', `#${id}`);
  }

  function handleTabKeyDown(event, index) {
    let nextIndex;
    if (event.key === 'ArrowRight') nextIndex = (index + 1) % tabs.length;
    else if (event.key === 'ArrowLeft')
      nextIndex = (index - 1 + tabs.length) % tabs.length;
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = tabs.length - 1;
    else if (event.key === ' ') nextIndex = index;
    else return;
    selectTab(event, tabs[nextIndex].id);
    document.getElementById(`${tabs[nextIndex].id}-tab`)?.focus();
  }

  function panelProps(id) {
    return {
      id,
      role: 'tabpanel',
      'aria-labelledby': `${id}-tab`,
      hidden: activeTab !== id,
      tabIndex: 0,
    };
  }
  const unit = product.unit || 'шт';
  const totalPrice = formatProductPrice(
    Number(purchaseProduct.price) * quantity
  );
  const cutTotal = cutItem ? calculateQuote(quoteCutItems(cutItem, cutPlan)).totalKopecks : null;
  const formatNumber = (value) =>
    Number(value).toLocaleString('ru-RU', { maximumFractionDigits: 2 });

  function addProductToCart() {
    if (isProductPending(product)) return;
    const added = addItem(cutItem || { ...purchaseProduct, quantity });
    if (added) trackEvent('cart-add', { sku: purchaseProduct.sku });
    setCartFeedback(
      added === false
        ? 'В корзине достигнут лимит позиций. Отправьте текущий список на расчёт.'
        : `Добавлено в корзину: ${formatNumber(cutItem?.quantity ?? quantity)} ${unit}`
    );
  }

  return (
    <section className="section product-detail-page">
      <Container>
        <Breadcrumbs items={getProductBreadcrumbs(product)} />
      </Container>
      <Container>
        <header className="product-page__heading">
          <h1 className="page-title">{productTitle}</h1>
          <div className="product-page__meta">
            <span>{product.catalogCategory || product.category}</span>
            {product.offers?.length ? (
              <span>Остатков: {product.offers.length}</span>
            ) : purchaseProduct.sku ? (
              <span>Артикул: {purchaseProduct.sku}</span>
            ) : null}
            {!dataPending && Number(product.stock) > 0 ? (
              <span>
                Всего в наличии: {formatNumber(product.stock)} {unit}
              </span>
            ) : null}
            {manufacturerName ? (
              <span>Производитель: {manufacturerName}</span>
            ) : null}
          </div>
        </header>

        <div
          className={`product-page${product.offers?.length ? '' : ' product-page--single'}`}
        >
          <div className="product-page__gallery">
            <button
              type="button"
              className="product-page__media"
              aria-label={`Открыть изображение ${productTitle}`}
              aria-haspopup="dialog"
              onClick={() => setIsImageOpen(true)}
            >
              <ResponsiveProductImage
                key={productImage}
                variants={product.imageVariants}
                sizes="(max-width: 900px) calc(100vw - 48px), (max-width: 1100px) 50vw, 700px"
                src={productImage}
                alt={productImageAlt}
                className="product-page__image"
                width="560"
                height="360"
                loading="eager"
                decoding="async"
                onLoad={(event) => {
                  if (
                    window.matchMedia?.('(prefers-reduced-motion: reduce)')
                      .matches
                  )
                    return;
                  event.currentTarget.animate?.(
                    [{ opacity: 0 }, { opacity: 1 }],
                    { duration: 280, easing: 'ease-out' }
                  );
                }}
              />
              <span className="product-page__zoom" aria-hidden="true">
                <i />
                <i />
                <i />
                <i />
              </span>
            </button>
            {!dataPending && <ProductVariantPicker product={product} />}
          </div>

          {dataPending ? (
            <aside className="product-page__purchase">
              <div className="product-page__order">
                <p role="status">Данные уточняются</p>
              </div>
            </aside>
          ) : (
            <aside className="product-page__purchase" aria-label="Заказ товара">
              <div className="product-page__order">
                <div className="product-page__pricing">
                  <div
                    className={`product-page__availability${(cutPlan ? cutPlan.parts.length > 0 : isProductInStock) ? ' product-page__availability--in-stock' : ''}`}
                  >
                    {(cutPlan ? cutPlan.parts.length > 0 : isProductInStock) && (
                      <svg
                        className="product-page__availability-check"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="3"
                        strokeLinecap="square"
                        strokeLinejoin="miter"
                        aria-hidden="true"
                      >
                        <path d="m5 12 4 4L19 6" />
                      </svg>
                    )}
                    {cutPlan?.parts.length > 1
                      ? 'В наличии отдельными отрезками'
                      : cutPlan && !cutPlan.parts.length
                        ? 'Под заказ'
                        : isProductInStock
                          ? `В наличии: ${formatNumber(purchaseProduct.stock || 0)} ${unit}`
                          : 'Под заказ'}
                  </div>
                  <div className="product-page__price-label">
                    {productPrice.hasPrice && !cutPlan?.message
                      ? 'Ориентировочная цена'
                      : 'Стоимость поставки'}
                  </div>
                  <div
                    className={`product-page__price${productPrice.hasPrice ? '' : ' product-page__price--request'}`}
                  >
                    {cutPlan?.message ? (cutPlan.parts.length ? 'По ценам отрезков' : 'Цена по запросу') : productPrice.value}
                    {productPrice.unitLabel && !cutPlan?.message ? (
                      <span className="product-page__unit">
                        {productPrice.unitLabel}
                      </span>
                    ) : null}
                  </div>

                  {product.offers?.length ? (
                    <a
                      className="product-page__offer-link"
                      href="#product-offers"
                    >
                      {cutPlan?.message ? 'Смотреть остатки и цены ↓' : `Остаток ${purchaseProduct.sku} · Все цены ↓`}
                    </a>
                  ) : null}
                </div>
                {(cutItem || isProductInStock) ? (
                  <div className="product-page__quantity">
                    <label
                      className="product-page__quantity-label"
                      htmlFor={QUANTITY_INPUT_ID}
                    >
                      {unit === 'м' ? 'Нужная длина, м' : `Количество, ${unit}`}
                    </label>
                    <div className="product-qty">
                      <button
                        type="button"
                        aria-label="Уменьшить количество товара"
                        aria-controls={QUANTITY_INPUT_ID}
                        onClick={() =>
                          setQuantity((q) =>
                            cutItem
                              ? Math.max(1, Math.ceil(q) - 1)
                              : clampCartQuantity(purchaseProduct, Math.max(1, Math.ceil(q) - 1))
                          )
                        }
                      >
                        −
                      </button>
                      <input
                        id={QUANTITY_INPUT_ID}
                        type="number"
                        aria-label="Количество товара"
                        value={quantity}
                        min={cutItem ? 1 : Math.min(1, getCartQuantityLimit(purchaseProduct))}
                        max={cutItem ? undefined : getCartQuantityLimit(purchaseProduct)}
                        step="any"
                        inputMode="numeric"
                        onBlur={() => {
                          if (cutItem) setQuantity(requestedLength);
                        }}
                        onChange={(event) =>
                          setQuantity(
                            cutItem
                              ? event.target.value
                              : clampCartQuantity(purchaseProduct, Math.max(1, Number(event.target.value) || 1))
                          )
                        }
                      />
                      <button
                        type="button"
                        aria-label="Увеличить количество товара"
                        disabled={
                          !cutItem && quantity >= getCartQuantityLimit(purchaseProduct)
                        }
                        aria-controls={QUANTITY_INPUT_ID}
                        onClick={() =>
                          setQuantity((q) =>
                            cutItem ? requestedLength + 1 : clampCartQuantity(purchaseProduct, q + 1)
                          )
                        }
                      >
                        +
                      </button>
                    </div>
                    {cutPlan ? (
                      <p className="product-page__order-note" role="status">
                        {cutPlan.message || 'Можно отмотать одним отрезком.'}
                      </p>
                    ) : null}
                    {(cutItem ? cutTotal !== null : productPrice.hasPrice) ? (
                      <div className="product-page__total" aria-live="polite">
                        <span>Общая стоимость:</span>
                        <strong>{cutItem ? formatQuoteMoney(cutTotal) : totalPrice.value}</strong>
                      </div>
                    ) : null}
                  </div>
                ) : null}
                <div className="product-page__buttons">
                  {(cutItem || isProductInStock) ? (
                    <button
                      type="button"
                      className="button-primary"
                      onClick={addProductToCart}
                    >
                      <svg
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.7"
                        aria-hidden="true"
                      >
                        <path
                          d="M3 3h2l3 12h10l3-9H6M9 20h.01M18 20h.01"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                      Добавить в корзину
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="button-secondary"
                    aria-label="Запросить КП по этой позиции"
                    onClick={openProductQuoteModal}
                  >
                    Запросить КП
                  </button>
                </div>
                <p className="product-page__order-note">
                  Подтвердим наличие, сроки поставки и итоговую стоимость в
                  коммерческом предложении.
                </p>
                {cartFeedback ? (
                  <div className="product-page__cart-feedback" role="status">
                    {cartFeedback} <Link to="/cart">Перейти в корзину →</Link>
                  </div>
                ) : null}
              </div>
              <section className="product-page__services">
                <h2 className="visually-hidden">Сервисы для этого кабеля</h2>
                <ProductServiceLinks product={product} quantity={quantity} />
              </section>
            </aside>
          )}
          {!dataPending && (
            <ProductOffersTable
              product={product}
              selectedId={purchaseProduct.id}
              onSelect={(id) => {
                setSelectedOfferId(id);
                if (!cutItem) setQuantity(1);
                setCartFeedback('');
              }}
            />
          )}
          <div className="product-page__parameters">
            {!dataPending && (
              <div className="product-page__conditions">
                <Link to="/contacts/">
                  <SupplyIcon type="pin" />
                  <div>
                    <strong>Самовывоз в Челябинске</strong>
                    <small>После согласования заказа</small>
                  </div>
                </Link>
                <a
                  href="#product-documents"
                  onClick={() => setSelectedTab('product-documents')}
                >
                  <SupplyIcon type="file" />
                  <div>
                    <strong>Документы к поставке</strong>
                    <small>Счёт и договор</small>
                  </div>
                </a>
              </div>
            )}
            <h2 className="visually-hidden">Основные характеристики</h2>
            <dl className="product-page__summary">
              {summarySpecs.length ? (
                summarySpecs.map(([key, value]) => (
                  <div key={key}>
                    <dt>{key}</dt>
                    <dd>{value}</dd>
                  </div>
                ))
              ) : (
                <div>
                  <dt>Марка</dt>
                  <dd>
                    {product.catalogContent?.familyMark ||
                      product.mark ||
                      product.category}
                  </dd>
                </div>
              )}
              {manufacturerName ? (
                <div>
                  <dt>Производитель</dt>
                  <dd>{manufacturerName}</dd>
                </div>
              ) : null}
            </dl>
            {(specs.length > 0 || hasDescription) && (
              <a
                className="product-page__details-link"
                onClick={() =>
                  setSelectedTab(
                    specs.length ? 'product-specifications' : 'product-description'
                  )
                }
                href={specs.length ? '#product-specifications' : '#product-description'}
              >
                Все характеристики →
              </a>
            )}
          </div>
        </div>

        <nav
          className="product-page__tabs"
          role="tablist"
          aria-label="Информация о товаре"
        >
          {tabs.map(({ id, label }, index) => (
            <a
              key={id}
              id={`${id}-tab`}
              href={`#${id}`}
              role="tab"
              aria-selected={activeTab === id}
              aria-controls={id}
              tabIndex={activeTab === id ? 0 : -1}
              onClick={(event) => selectTab(event, id)}
              onKeyDown={(event) => handleTabKeyDown(event, index)}
            >
              {label}
            </a>
          ))}
        </nav>

        {specs.length > 0 ? (
          <section
            {...panelProps('product-specifications')}
            className="product-details"
          >
            <h2>Технические характеристики</h2>
            <table className="product-specs-table">
              <tbody>
                {specs.map(([key, value]) => (
                  <tr key={key} className="product-specs-table__row">
                    <td className="product-specs-table__label">{key}</td>
                    <td className="product-specs-table__value">{value}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        ) : null}
        {hasDescription && (
          <section
            {...panelProps('product-description')}
            className="product-details product-page__description"
          >
            <h2>Описание</h2>
            {productDescription && <p>{productDescription}</p>}
            {descriptionSections.map(([label, text]) => (
              <div key={label}>
                <h3>{label}</h3>
                <p>{text}</p>
              </div>
            ))}
          </section>
        )}
        {designation && (
          <div {...panelProps('product-marking')}>
            <ProductDesignation decoded={designation} />
          </div>
        )}
        {!dataPending && (
          <div {...panelProps('product-documents')}>
            <ProductSupplyPanel product={product} quantity={quantity} />
          </div>
        )}
        <section
          {...panelProps('product-delivery')}
          className="product-details product-page__delivery"
        >
          <h2>Получение и оплата</h2>
          <p>
            Самовывоз со склада в Челябинске: приезжайте самостоятельно или
            закажите забор своей транспортной компанией. Заказ готовим 1–3
            рабочих дня после оплаты. Приезжайте после подтверждения готовности.
          </p>
          <p className="product-page__delivery-time">
            Срок поставки по каталогу: {leadTime}. Подтверждается при заказе.
          </p>
          <div>
            <Link to="/delivery/">Получение заказа →</Link>
            <Link to="/payment/">Способы оплаты →</Link>
          </div>
        </section>

        {relatedProducts.length > 0 ? (
          <div className="related-products">
            <div className="section-head">
              <h2 className="section-title section-title--left">
                Похожие товары
              </h2>
            </div>

            <div className="products-grid products-grid--catalog products-grid--catalog-tiles">
              {relatedProducts.map((item) => (
                <ProductCard
                  key={item.id}
                  product={item}
                  variant="catalog-tile"
                />
              ))}
            </div>
          </div>
        ) : null}
      </Container>
      <Modal
        isOpen={isImageOpen}
        onClose={() => setIsImageOpen(false)}
        windowClassName="product-image-modal"
        ariaLabel={`Изображение ${productTitle}`}
      >
        <h2 className="product-image-modal__title">{productTitle}</h2>
        <img
          src={productImage}
          alt={productImageAlt}
          className="product-image-modal__image"
          width="1200"
          height="900"
          loading="eager"
          decoding="async"
        />
      </Modal>
    </section>
  );
}
