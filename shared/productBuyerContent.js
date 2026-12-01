const technicalDataForms = {
  документация: 'технические данные',
  документации: 'техническим данным',
  документацию: 'технические данные',
  документацией: 'техническими данными',
};

export function publicTechnicalText(text) {
  return typeof text === 'string'
    ? text.replace(/документаци[яию]|документацией/giu, (word) => {
        const replacement = technicalDataForms[word.toLowerCase()];
        return word[0] === word[0].toUpperCase()
          ? replacement[0].toUpperCase() + replacement.slice(1)
          : replacement;
      }).replace(/в пределах техническим данным/giu, 'в пределах технических данных')
    : text;
}

export function getProductDescriptionBlocks(product) {
  const content = product.catalogContent;
  const description =
    content?.text || (product.descriptionIsFallback ? null : product.description);
  return {
    description: publicTechnicalText(description),
    sections: [
      ['Конструкция', content?.construction],
      ['Где применяется', content?.application],
      ['Как выбрать', content?.selection],
    ].filter(([, text]) => typeof text === 'string' && text.trim())
      .map(([label, text]) => [label, publicTechnicalText(text)]),
  };
}

export function getBuyerDesignation(decoded) {
  if (!decoded?.tokens?.length) return null;
  if (decoded.status === 'reviewed') return decoded;

  const tokens = decoded.tokens.filter(
    ({ code, text }) =>
      /^(?:нг|\d)/iu.test(code) &&
      !/уточня|не подтвержд|единицы и назначение/iu.test(text)
  );
  return tokens.length
    ? {
        ...decoded,
        tokens,
        description: '',
        manufacturerTexts: [],
        unknown: [],
        warnings: [],
      }
    : null;
}
