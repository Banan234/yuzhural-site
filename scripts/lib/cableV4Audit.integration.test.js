import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { expect, test, vi } from 'vitest';
import { generateCableStyleDraft, prepareCableStyleRequest } from './cableImageStyle.js';
import { readCableCatalogProfile } from './cableCatalogProfile.js';
import { createImageProvider } from './cableImageProvider.js';
import { validateCableImagePng } from './cableImagePng.js';
import { catalogCableSpecs, writeCatalogImageFixture } from './fixtures/cableCatalogFixture.js';
import { withCableStyleSandbox } from './fixtures/cableStyleSandbox.js';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');

test.each([
  ['CONTROL', 19, null, 19],
  ['PAIRS', 4, 2, 8],
])('sends target anatomy for %s through the native multipart adapter', (sku, cores, groupCores, ends) =>
  withCableStyleSandbox(async ({ root, editTarget }) => {
    const registryDir = path.join(root, 'data/cable-approved-results');
    await fs.unlink(registryDir);
    await fs.mkdir(registryDir);
    await fs.writeFile(path.join(registryDir, 'registry.json'), JSON.stringify({ byVisualKey: {} }));
    const product = { sku, markFamily: 'КВВГ', cores, groupCores,
      ...(groupCores && { conductorConfiguration: '4х2х1.5', crossSection: 1.5 }),
      coreColors: Array(ends).fill('black'), specs: { ...catalogCableSpecs,
        'Внутренняя оболочка': 'Да', 'Материал внутренней оболочки': 'ПВХ',
        ...(groupCores && { 'Экранированный': 'Да', 'Расположение экрана': 'Под наружной оболочкой',
          'Дренажный проводник': 'Да' }) } };
    await writeCatalogImageFixture(root, [product]);
    const bytes = await fs.readFile(path.join(root, editTarget));
    const fetchImpl = vi.fn(async (url, { body }) => {
      expect(url.pathname).toBe('/v1/images/edits');
      expect(body.get('background')).toBe('transparent');
      const files = body.getAll('image[]');
      expect(digest(Buffer.from(await files[0].arrayBuffer()))).toBe(digest(await fs.readFile(
        path.join(root, 'assets/cable-style-reference/multicore-layered.png'))));
      const prompt = body.get('prompt');
      expect(prompt).toContain('Every pixel outside the physical cable silhouette must have alpha 0');
      expect(prompt).toContain('transfer surface lighting only');
      expect(prompt).toContain('Intermediate alpha is confined to a narrow antialiased object edge');
      expect(prompt).toContain('EXACTLY ' + ends + ' corresponding exposed core ends');
      expect(prompt).toContain('distinct axial exposure');
      expect(prompt).toContain('Never depict internal screen drain');
      expect(prompt).toContain(groupCores ? 'Arrange exactly 4 separate bundles of 2' : 'NO SCREEN');
      return new Response(JSON.stringify({ data: [{ b64_json: bytes.toString('base64') }] }), { status: 200 });
    });
    const result = await generateCableStyleDraft({ root, sku, outputDir: path.join(root, 'outputs/audit-test'),
      env: { IMAGE_API_KEY: 'fixture' }, providerFactory: (config, options) =>
        createImageProvider(config, { ...options, fetchImpl }) });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(result.status).toBe('NEEDS_REVIEW');
  }));

test('reports broad translucent haze even when ample transparent pixels remain', () => {
  const png = new PNG({ width: 100, height: 100 });
  for (let y = 0; y < 100; y++) for (let x = 0; x < 100; x++)
    png.data[(y * 100 + x) * 4 + 3] = x < 3 ? 80 : (x > 15 && y > 30 && y < 70) ? 255 : 0;
  const result = validateCableImagePng(PNG.sync.write(png), { background: 'transparent' });
  expect(result.transparent_ratio).toBeGreaterThan(0.15);
  expect(result.warnings).toContainEqual(expect.stringContaining('Broad translucent residue'));
});


test('renders lacquered braid and enamel from the current catalogue without changing group identity', async () => {
  const root = fileURLToPath(new URL('../..', import.meta.url));
  const products = JSON.parse(await fs.readFile(path.join(root, 'data/catalog-current/products.json')));
  const profileFor = sku => readCableCatalogProfile(products.find(product => product.sku === sku)).profile;
  const braid = profileFor('YU-0000376');
  const bpvl = await prepareCableStyleRequest(root, braid);
  expect(bpvl.profile).toEqual(braid);
  expect(bpvl.technicalProfile.layers[0]).toMatchObject({
    role: 'outer-jacket', material: 'Лакированная волокнистая оплётка',
  });
  expect(bpvl.prompt).toContain('solely by thin lacquered textile braid');

  const enamel = profileFor('YU-0005627');
  const petv = await prepareCableStyleRequest(root, enamel);
  expect(petv.profile).toEqual(enamel);
  expect(petv.outerSheathGeometry).toBe('NO_COMMON_SHEATH');
  expect(petv.technicalProfile.layers).toEqual([
    expect.objectContaining({ role: 'individual-insulation', material: 'Эмаль' }),
  ]);
  expect(petv.prompt).toContain('extremely thin lacquer film');
});
