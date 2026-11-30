export function decimalParts(value) {
  const [base, exponent = '0'] = String(value).toLowerCase().split('e');
  const [whole, fraction = ''] = base.split('.');
  let digits = BigInt(whole + fraction);
  let scale = fraction.length - Number(exponent);
  if (scale < 0) {
    digits *= 10n ** BigInt(-scale);
    scale = 0;
  }
  return { digits, scale };
}
