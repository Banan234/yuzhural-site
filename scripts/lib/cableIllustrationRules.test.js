import { expect, it } from 'vitest';
import { cableIllustrationRules } from './cableIllustrationRules.js';
import { cableIllustrationDefects, cableIllustrationHold } from './cableIllustrationDefects.js';

it('keeps unique permanent rule and defect IDs and refuses duplicate blocked PNGs', () => {
  const ruleIds = new Set(cableIllustrationRules.rules.map(rule => rule.id));
  expect(ruleIds.size).toBe(cableIllustrationRules.rules.length);
  const defectIds = new Set();
  const shas = new Set();
  for (const defect of cableIllustrationDefects) {
    expect(defectIds.has(defect.id)).toBe(false);
    defectIds.add(defect.id);
    if (defect.ruleId) expect(ruleIds.has(defect.ruleId)).toBe(true);
    else {
      expect(defect.status).toBe('CATALOG_ACCEPTED');
      expect(defect.catalogAcceptances?.length).toBeGreaterThan(0);
      for (const acceptance of defect.catalogAcceptances) {
        expect(acceptance.sha256).toMatch(/^[0-9a-f]{64}$/u);
        expect(acceptance.checks.length).toBeGreaterThan(0);
        expect(acceptance.reason).toBeTruthy();
      }
    }
    expect(Boolean(defect.fixedAt)).toBe(defect.status === 'FIXED_CODE');
    for (const entry of defect.hold ?? []) {
      expect(entry.sha256).toMatch(/^[0-9a-f]{64}$/u);
      expect(shas.has(entry.sha256)).toBe(false);
      shas.add(entry.sha256);
      expect(cableIllustrationHold(entry.sha256)?.defectId).toBe(defect.id);
    }
  }
});
