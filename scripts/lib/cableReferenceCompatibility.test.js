import {it,expect} from 'vitest';
import {cableReusableConstructionKey,cableVisibleConstructionKey,isCableReferenceCompatible} from './cableReferenceCompatibility.js';
import {cableFireExecution} from './cableVisualClassification.js';
const p={cores:3,geometry:'round',hasOuterJacket:true,conductorMaterial:'copper',conductorConstruction:'solid',shield:false,armor:false,specialElements:[]};
it('restricts single-core anatomy and critical technical construction',()=>{
 expect(isCableReferenceCompatible(p,{...p,cores:5})).toBe(true);
 for(const change of [{cores:1},{armor:true},{shield:true},{geometry:'flat'},{conductorMaterial:'aluminium'},{conductorConstruction:'stranded'},{hasOuterJacket:false},{specialElements:['fire-barrier']}])expect(isCableReferenceCompatible(p,{...p,...change})).toBe(false);
});

it('groups catalogue schematics across brands and evidence levels while preserving fire barriers', () => {
  const base = { ...p, family:'first', visualizationType:'MULTICORE', conductorShape:'circular',
    coreColors:['neutral grey','neutral grey','neutral grey'],
    schematicAssumptions:{ 'Форма кабеля':{} } };
  const plan = (profile, product) => cableVisibleConstructionKey(profile, { planning:true, product });
  const alternate = { ...base, family:'second' };
  expect(plan(base)).toBe(plan(alternate));
  expect(cableReusableConstructionKey(base)).toBe(cableReusableConstructionKey(alternate));
  const fire = { ...base, specialElements:['fire-barrier'], technicalConstruction:{
    source:'catalog-construction-1', fireBarrier:true, armor:false, screen:false,
    fireBarrierMaterial:'mica-containing-tapes', fireBarrierPlacement:'around-each-conductor-under-individual-insulation',
  } };
  const frls = plan(fire, { attributes:['нг(А)-FRLS-LTx'] });
  expect(frls).toBe(plan({ ...fire, family:'second' }, { attributes:['нг(А)-FRLS-ХЛ'] }));
  expect(frls).toBe(plan(fire, { attributes:['нг(А)-FRHF'] }));
  expect(plan({...base,family:'first-frls'})).not.toBe(plan(base));
  expect(plan(base, { catalogSubcategorySlug:'optovolokonnye-kabeli' })).toBe(plan(alternate));
  const unsupported = { 'Количество жил':{} };
  expect(plan({ ...base, schematicAssumptions:unsupported }))
    .toBe(plan({ ...alternate, schematicAssumptions:unsupported }));
  const defaultMetal = { 'Материал жилы':{} };
  const source = status => ({ designationDecoded:{ constructionEvidence:{ status, ruleId:'reviewed-wire' } } });
  expect(plan({ ...base, schematicAssumptions:defaultMetal }, source('confirmed')))
    .toBe(plan({ ...alternate, schematicAssumptions:defaultMetal }, source('confirmed')));
  expect(plan({ ...base, schematicAssumptions:defaultMetal }, source('confirmed')))
    .toBe(plan({ ...alternate, schematicAssumptions:defaultMetal }, source('unconfirmed')));
  expect(cableFireExecution('нг(А)-LS-FRHF')).toBe('FRHF');
  expect(cableFireExecution('описаниеFRLS')).toBeNull();
});

it('separates conductor executions and ignores sizes while preserving visible layout and colours',()=>{
 const profile={...p,family:'kvvg',visualizationType:'MULTICORE',conductorShape:'circular',
  coreColors:['black','black','black'],coreLayout:{sectionGroups:[{count:2,section:1},{count:1,section:0.5,role:'PE'}]}};
 const key=cableReusableConstructionKey(profile);
 expect(key).toBeTruthy();
 expect(cableReusableConstructionKey({...profile,conductorConstruction:'stranded'})).not.toBe(key);
 const unknown = cableReusableConstructionKey({...profile,conductorConstruction:'unknown'});
 expect(unknown).toBeNull();
 expect(unknown).not.toBe(key);
 expect(unknown).not.toBe(cableReusableConstructionKey({...profile,conductorConstruction:'stranded'}));
 expect(cableReusableConstructionKey({...profile,
  coreLayout:{sectionGroups:[{count:2,section:4},{count:1,section:2,role:'PE'}]}})).toBe(key);
 expect(cableReusableConstructionKey({...profile,coreLayout:{sectionGroups:[{count:2,section:1},{count:1,section:0.25,role:'PE'}]}})).not.toBe(key);
 expect(cableReusableConstructionKey({...profile,coreColors:['black','black','yellow-green']})).not.toBe(key);
 expect(cableReusableConstructionKey({...profile,coreLayout:{sectionGroups:[{count:2,section:1},{count:1,section:0.5,role:'N'}]}})).toBe(key);
});

it('shares the image with and without a historical drain but keeps the screen', () => {
 const screened = { ...p, family:'kvvg', shield:true, visualizationType:'MULTICORE + LAYERED',
   conductorShape:'circular', coreColors:['black','black','black'] };
 const withDrain = { ...screened, specialElements:['drain-wire'] };
 expect(cableReusableConstructionKey(withDrain)).toBe(cableReusableConstructionKey(screened));
 expect(cableReusableConstructionKey(withDrain, { historicalDrain:true }))
   .not.toBe(cableReusableConstructionKey(screened));
 expect(cableReusableConstructionKey(screened)).not.toBe(cableReusableConstructionKey({ ...screened, shield:false }));
});
