import { getCatalogDisplayDimensions } from './catalogDisplayDimensions.js';
import { isProductPending } from '../shared/productAvailability.js';
import { formatCableProductAttributes } from '../shared/productTitle.js';

export function buildShortDescription(rawProduct) {
  const parts = [];

  if (rawProduct.mark) {
    parts.push(normalizeText(rawProduct.mark));
  }

  const dimensions = getCatalogDisplayDimensions(rawProduct);
  const configuration = normalizeText(rawProduct.conductorConfiguration);
  if (dimensions?.kind === 'optical') {
    if (dimensions.fibers)
      parts.push(`Оптических волокон: ${dimensions.fibers}`);
  } else if (dimensions?.kind === 'awg') {
    if (dimensions.pairs) parts.push(`Пар: ${dimensions.pairs}`);
    parts.push(`${dimensions.gauge} AWG`);
  } else if (configuration) {
    parts.push(configuration);
  } else if (dimensions?.kind === 'pairs') {
    parts.push(`Пар: ${dimensions.pairs}`);
  } else if (rawProduct.cores && rawProduct.crossSection) {
    const main = rawProduct.groupCores
      ? `${rawProduct.cores}х(${rawProduct.groupCores}х${formatNumber(rawProduct.crossSection)})`
      : `${rawProduct.cores}х${formatNumber(rawProduct.crossSection)}`;
    const additional =
      rawProduct.groundCores && rawProduct.groundSection
        ? `+${rawProduct.groundCores}х${formatNumber(rawProduct.groundSection)}`
        : '';
    parts.push(`${main}${additional} ${dimensions?.diameter ? 'мм' : 'мм²'}`);
  } else if (rawProduct.crossSection) {
    parts.push(
      `${formatNumber(rawProduct.crossSection)} ${dimensions?.diameter ? 'мм' : 'мм²'}`
    );
  }

  const attributes = formatCableProductAttributes(rawProduct);
  if (attributes.length > 0) {
    parts.push(attributes.join(', '));
  }

  return parts.join(' · ') || 'Позиция из актуального прайс-листа.';
}

export function buildDescription(rawProduct, category, unit, stock) {
  const fragments = [`${buildShortDescription(rawProduct)}.`];

  if (rawProduct.voltage) {
    fragments.push(
      `Номинальное напряжение: ${formatNumber(rawProduct.voltage)} кВ.`
    );
  }

  fragments.push(
    'Позиция загружена из актуального прайс-листа поставщика.',
    `Категория: ${category}.`
  );

  if (unit) {
    fragments.push(`Единица измерения: ${unit}.`);
  }

  if (stock > 0) {
    fragments.push(
      `Текущий остаток: ${formatNumber(stock)} ${unit || ''}`.trim() + '.'
    );
  } else {
    fragments.push('Текущий остаток отсутствует, возможна поставка под заказ.');
  }

  return fragments.join(' ');
}

export function buildSpecs(
  rawProduct,
  unit = rawProduct.unit,
  stock = rawProduct.stock
) {
  const specs = {};

  if (rawProduct.mark) {
    specs['Марка'] = normalizeText(rawProduct.mark);
  }

  const dimensions = getCatalogDisplayDimensions(rawProduct);
  const configuration = normalizeText(rawProduct.conductorConfiguration);
  if (dimensions?.kind === 'optical') {
    if (dimensions.fibers)
      specs['Количество оптических волокон'] = String(dimensions.fibers);
    if (dimensions.modules)
      specs['Оптические модули'] =
        `${dimensions.modules} × ${dimensions.fibersPerModule} волокон`;
  } else {
    if (dimensions?.pairs) specs['Количество пар'] = String(dimensions.pairs);
    if (dimensions?.gauge)
      specs['Калибр проводника'] = `${dimensions.gauge} AWG`;
    if (configuration) {
      specs['Конфигурация жил'] = configuration;
    } else if (rawProduct.cores && !dimensions?.pairs) {
      specs['Количество жил'] = rawProduct.groupCores
        ? `${rawProduct.cores}х${rawProduct.groupCores}`
        : String(rawProduct.cores);
    }
    if (dimensions?.diameter) {
      specs['Диаметр жилы'] = `${formatNumber(dimensions.diameter)} мм`;
    } else if (
      !configuration &&
      !dimensions?.gauge &&
      dimensions?.kind !== 'pairs' &&
      rawProduct.crossSection
    ) {
      specs['Сечение жилы'] = `${formatNumber(rawProduct.crossSection)} мм²`;
    }
  }

  if (rawProduct.screenCrossSection) {
    specs['Сечение экрана'] =
      `${formatNumber(rawProduct.screenCrossSection)} мм²`;
  }
  if (rawProduct.concentricConductorCrossSection) {
    specs['Сечение концентрического проводника'] =
      `${formatNumber(rawProduct.concentricConductorCrossSection)} мм²`;
  }
  if (rawProduct.doubleInsulationThickness) {
    specs['Удвоенная толщина изоляции'] =
      `${formatNumber(rawProduct.doubleInsulationThickness)} мм`;
  }
  if (rawProduct.opticalFiberCoreDiameter) {
    specs['Диаметр сердцевины волокна'] =
      `${formatNumber(rawProduct.opticalFiberCoreDiameter)} мкм`;
  }
  if (rawProduct.opticalFiberCladdingDiameter) {
    specs['Диаметр оболочки волокна'] =
      `${formatNumber(rawProduct.opticalFiberCladdingDiameter)} мкм`;
  }
  if (rawProduct.conductorStrandCount) {
    specs['Проволок в жиле'] = formatNumber(rawProduct.conductorStrandCount);
  }

  if (!configuration && rawProduct.groundCores && rawProduct.groundSection) {
    specs['Доп. жила'] =
      `${rawProduct.groundCores}х${formatNumber(rawProduct.groundSection)} мм²`;
  }

  if (rawProduct.voltage) {
    specs['Напряжение'] = `${formatNumber(rawProduct.voltage)} кВ`;
  }

  if (unit) {
    specs['Ед. изм.'] = unit;
  }

  if (!isProductPending(rawProduct))
    specs['Остаток'] = `${formatNumber(stock)}${unit ? ` ${unit}` : ''}`;

  const attributes = formatCableProductAttributes(rawProduct);

  if (attributes.length > 0) {
    specs['Особенности'] = attributes.join(', ');
  }

  return specs;
}

function normalizeText(value) {
  return String(value || '')
    .replace(/\s+/g, ' ')
    .trim();
}

function formatNumber(value) {
  return Number(String(value ?? '').replace(',', '.')).toLocaleString('ru-RU', {
    maximumFractionDigits: 3,
  });
}
