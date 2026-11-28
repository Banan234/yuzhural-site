import { expect, test } from 'vitest';
import { cableCorrectionConstruction } from './cableCorrectionConstruction.js';

test('a single-layer wire correction removes the jacket and insulation underlay from the request profile', () => {
  const { profile } = cableCorrectionConstruction({
    cores: 1,
    hasOuterJacket: true,
    outerJacket: 'grey',
    technicalConstruction: { insulationUnderlay: 'white sleeve' },
  }, 'YU-0002104');

  expect(profile).toMatchObject({
    hasOuterJacket: false,
    outerJacket: null,
    coreColors: ['grey'],
    technicalConstruction: { insulationMaterial: 'PVC', insulationUnderlay: null },
  });
});

test('the S/FTP correction records both pair and overall screens', () => {
  const { profile } = cableCorrectionConstruction({
    cores: 8,
    shield: false,
    technicalConstruction: { screen: false },
  }, 'YU-0002303');

  expect(profile).toMatchObject({
    shield: true,
    pairedGroupSize: 2,
    visualizationType: 'MULTICORE + LAYERED',
    technicalConstruction: { screen: true, screenPlacement: 'overall-and-each-pair' },
  });
});

test('ОКТЦ uses one central tube and has no armour', () => {
  const correction = cableCorrectionConstruction({ cores: 1 }, 'YU-0003462');

  expect(correction.opticalAssembly).toMatchObject({
    conductiveCoreCount: 0,
    moduleCount: 1,
    modulePlacement: 'central',
    armour: 'none',
  });
  expect(correction.anatomy).toContain('one central polymer loose tube');
});

test('ОКБ uses wire armour and ОКА uses one common strength wrap', () => {
  for (const sku of ['YU-0003435', 'YU-0003434']) {
    expect(cableCorrectionConstruction({ cores: 1 }, sku).opticalAssembly).toMatchObject({
      modulePlacement: 'around-central-strength-member',
      armour: 'round-galvanized-steel-wires',
    });
  }
  expect(cableCorrectionConstruction({ cores: 1 }, 'YU-0006153').opticalAssembly).toMatchObject({
    moduleCount: 4,
    armour: 'none',
    strengthWrap: 'common',
  });
});

test('КУМВЭаКВнг(А)-LS correction uses ten solid conductors and covers the screen with the inner sheath', () => {
  const { profile } = cableCorrectionConstruction({
    cores: 8,
    specialElements: ['fire-barrier'],
    technicalConstruction: { fireBarrier: true, screenPlacement: 'over-armor' },
  }, 'YU-0004132');

  expect(profile).toMatchObject({
    cores: 10,
    pairedGroupSize: 2,
    conductorMaterial: 'copper',
    conductorConstruction: 'solid',
    specialElements: [],
    technicalConstruction: {
      screenPlacement: 'over-insulated-cores',
      innerSheathOverScreen: true,
      armorType: 'steel-wires',
      fireBarrier: false,
    },
  });
});
