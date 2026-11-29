// Файл проверяет конфигурацию сайта, URL, контакты и обязательные поля company metadata.

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  SITE_EMAIL,
  SITE_OFFICE_ADDRESS,
  SITE_LEGAL_FULL_NAME,
  SITE_PHONE,
  SITE_REGISTRATION_NUMBER,
  SITE_TAX_ID,
  buildOrganizationJsonLd,
} from './siteConfig.js';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

it('uses the same configured number for visible text, dialing and organization metadata', async () => {
  vi.stubEnv('SITE_PHONE', '+79991234567');
  vi.stubEnv('SITE_PHONE_DISPLAY', '+7 (904) 306-94-94');
  vi.resetModules();
  const {
    SITE_PHONE_DISPLAY,
    SITE_PHONE_HREF,
    buildOrganizationJsonLd: organization,
  } = await import('./siteConfig.js');

  expect(SITE_PHONE_DISPLAY).toBe('+7\u00a0(999)\u00a0123‑45‑67');
  expect(SITE_PHONE_HREF).toBe('tel:+79991234567');
  expect(organization().telephone).toBe('+79991234567');
});

describe('buildOrganizationJsonLd', () => {
  it('содержит реальные централизованные реквизиты компании', () => {
    const jsonLd = buildOrganizationJsonLd();

    expect(jsonLd.legalName).toBe(SITE_LEGAL_FULL_NAME);
    expect(jsonLd.telephone).toBe(SITE_PHONE);
    expect(jsonLd.email).toBe(SITE_EMAIL);
    expect(jsonLd.taxID).toBe(SITE_TAX_ID);
    expect(jsonLd.address.streetAddress).toBe(
      SITE_OFFICE_ADDRESS.streetAddress
    );
    expect(jsonLd.identifier).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          propertyID: 'ИНН',
          value: SITE_TAX_ID,
        }),
        expect.objectContaining({
          propertyID: 'ОГРН',
          value: SITE_REGISTRATION_NUMBER,
        }),
      ])
    );
  });
});
