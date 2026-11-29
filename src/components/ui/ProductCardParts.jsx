// Файл содержит мелкие части товарной карточки: бейджи, цена, действия и подписи характеристик.

import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';

export function ProductBadges({ badges }) {
  if (badges.length === 0) return null;

  return (
    <div className="product-card__badges">
      {badges.map((badge) => (
        <span key={badge} className="product-card__badge">
          {badge}
        </span>
      ))}
    </div>
  );
}

export function ProductMeta({ brand, product, isInStock, statusLabel }) {
  return (
    <>
      <div className="product-card__meta">
        <div
          className={`product-card__status ${
            isInStock
              ? 'product-card__status--in-stock'
              : 'product-card__status--out'
          }`}
        >
          {statusLabel}
        </div>
      </div>
      <div className="product-card__category">{product.category}</div>
    </>
  );
}

export function ProductTitle({ productUrl, title }) {
  return (
    <h3 className="product-card__title">
      <Link to={productUrl} className="product-card__title-link">
        {title}
      </Link>
    </h3>
  );
}

export function ProductSummary({
  isStockVariant,
  stockSubtitle,
  catalogStockLabel,
  shippingLabel,
  description,
}) {
  if (isStockVariant) {
    return <p className="product-card__subtitle">{stockSubtitle}</p>;
  }

  return (
    <>
      <div className="product-card__supply">
        <p className="product-card__stock-note">{catalogStockLabel}</p>
        <p className="product-card__lead-time-note">{shippingLabel}</p>
      </div>
      <p className="product-card__description">{description}</p>
    </>
  );
}

function PriceRow({ priceValue, priceUnitLabel }) {
  return (
    <div className="product-card__price-row">
      <div className="product-card__price">{priceValue}</div>
      {priceUnitLabel && (
        <div className="product-card__unit">{priceUnitLabel}</div>
      )}
    </div>
  );
}

export function CardPrice({ isStockVariant, priceValue, priceUnitLabel }) {
  if (isStockVariant) {
    return <PriceRow priceValue={priceValue} priceUnitLabel={priceUnitLabel} />;
  }

  return (
    <div className="product-card__price-block">
      <div className="product-card__price-label">Цена</div>
      <PriceRow priceValue={priceValue} priceUnitLabel={priceUnitLabel} />
    </div>
  );
}

export function CartIcon({ status } = {}) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <g transform={status ? 'translate(1 5) scale(.8)' : undefined}>
        <circle cx="9" cy="21" r="1" />
        <circle cx="20" cy="21" r="1" />
        <path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6" />
      </g>
      {status === 'add' && <path d="M18 1v6m-3-3h6" />}
      {status === 'added' && <path d="m14.5 4 2.5 2.5 4.5-5" />}
      {status === 'unavailable' && <path d="M15 4h6" />}
    </svg>
  );
}

function CartIconButton({ addedToCart, onClick }) {
  const label = addedToCart ? 'Добавлено в корзину' : 'Добавить в корзину';

  return (
    <button
      className={`product-card__icon-button${
        addedToCart ? ' product-card__icon-button--added' : ''
      }`}
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
    >
      <CartIcon />
    </button>
  );
}

export function CartQuantityControl({
  quantity,
  maxQuantity = Infinity,
  title,
  onIncrease,
  onDecrease,
  onQuantityChange,
}) {
  const [draft, setDraft] = useState(String(quantity).replace('.', ','));
  useEffect(() => setDraft(String(quantity).replace('.', ',')), [quantity]);
  function commitQuantity() {
    const parsed = Number(draft.trim().replace(',', '.'));
    if (!draft.trim() || !Number.isFinite(parsed) || parsed <= 0) {
      setDraft(String(quantity).replace('.', ','));
      return;
    }
    const next = Math.min(maxQuantity, Math.ceil(parsed));
    setDraft(String(next).replace('.', ','));
    onQuantityChange?.(next);
  }
  return (
    <div
      className="product-card__quantity"
      role="group"
      aria-label={`Количество ${title} в корзине`}
    >
      <button
        type="button"
        onClick={onDecrease}
        aria-label={`Уменьшить количество ${title}`}
      >
        −
      </button>
      <input
        type="text"
        inputMode="numeric"
        aria-label={`Количество ${title}`}
        value={draft}
        maxLength={16}
        onFocus={(event) => event.currentTarget.select()}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commitQuantity}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            event.currentTarget.blur();
          }
        }}
      />
      <button
        type="button"
        onClick={onIncrease}
        disabled={quantity >= maxQuantity}
        title={
          quantity >= maxQuantity ? 'Достигнут доступный остаток' : undefined
        }
        aria-label={`Увеличить количество ${title}`}
      >
        +
      </button>
    </div>
  );
}

export function CardActions({
  isStockVariant,
  quantity = 0,
  maxQuantity = Infinity,
  title,
  onDecrease,
  onAddToCart,
  onQuantityChange,
  onOpenQuote,
}) {
  const cartAction =
    quantity > 0 ? (
      <CartQuantityControl
        quantity={quantity}
        maxQuantity={maxQuantity}
        title={title}
        onIncrease={onAddToCart}
        onDecrease={onDecrease}
        onQuantityChange={onQuantityChange}
      />
    ) : (
      <button
        className={
          isStockVariant ? 'product-card__cta' : 'product-card__secondary'
        }
        type="button"
        onClick={onAddToCart}
      >
        В корзину
      </button>
    );

  if (isStockVariant) {
    return <div className="product-card__actions">{cartAction}</div>;
  }

  return (
    <div className="product-card__buttons">
      <button
        className="product-card__primary-cta"
        type="button"
        onClick={onOpenQuote}
      >
        Получить КП
      </button>
      <div className="product-card__utility-row">{cartAction}</div>
    </div>
  );
}
