export function getQuoteCutParts(items) {
  return items
    .filter((item) => item.cutGroup != null)
    .map(({ cutGroup, id, sku, quantity }) => ({
      group: cutGroup,
      id,
      sku,
      quantity: Number(quantity),
    }));
}

export function getQuoteCutKey(parts) {
  return JSON.stringify(
    parts.map(({ group, id, sku, quantity }) => [group, id, sku, quantity])
  );
}
