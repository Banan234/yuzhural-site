import XLSX from '@e965/xlsx';
import { SITE_EMAIL, SITE_PHONE_DISPLAY } from '../../src/lib/siteConfig.js';

// Preserve the supplier source for import hashes; update only the public copy.
export function publicPriceContacts(buffer) {
  const replacements = [
    ['kabelhome@mail.ru', SITE_EMAIL],
    ['kabelh@bk.ru', SITE_EMAIL],
    ['8(351) 261-10-39, 271-84-76', SITE_PHONE_DISPLAY],
  ];
  const updateContactText = (text) =>
    replacements.reduce(
      (value, [previous, replacement]) =>
        value.replaceAll(previous, replacement),
      text
    );
  if (
    !replacements.some(
      ([previous]) =>
        buffer.includes(Buffer.from(previous)) ||
        buffer.includes(Buffer.from(previous, 'utf16le'))
    )
  )
    return buffer;
  const workbook = XLSX.read(Buffer.from(buffer), {
    type: 'buffer',
    cellStyles: true,
  });
  for (const sheet of Object.values(workbook.Sheets)) {
    for (const [address, cell] of Object.entries(sheet)) {
      if (address.startsWith('!') || typeof cell.v !== 'string') continue;
      const value = updateContactText(cell.v);
      if (value !== cell.v) {
        cell.v = value;
        delete cell.w;
        if (cell.l?.Target) cell.l.Target = updateContactText(cell.l.Target);
      }
    }
  }
  return XLSX.write(workbook, {
    type: 'buffer',
    bookType: 'biff8',
    cellStyles: true,
  });
}
