import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {expect,test} from 'vitest';
import {cableGroupReferenceChoices,cableReferenceGroupId,readCableGroupReferences,saveCableGroupReferences} from './cableGroupReferences.js';

test('preserves suspended assignments and previously recorded conflicts',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'cable-reference-conflict-'));
  try {
    const dir=path.join(root,'data/cable-approved-results');
    await fs.mkdir(dir,{recursive:true});
    const profile={family:'КВВГ',visualizationType:'SIMPLE',geometry:'round',cores:2,
      hasOuterJacket:true,conductorMaterial:'copper',conductorConstruction:'solid',
      conductorShape:'circular',coreColors:['brown','blue'],armor:false,shield:false,specialElements:[]};
    const id=cableReferenceGroupId(profile);
    const old=['1'.repeat(64),'2'.repeat(64)], refs=['a'.repeat(64),'b'.repeat(64)];
    const suspendedGroups = { [old[0]]: { primary: refs[0], geometry: '', skus: ['UNKNOWN'] } };
    const file = path.join(dir, 'group-references.json');
    await fs.writeFile(file, JSON.stringify({ suspendedGroups, groups: {
      [id]: { primary:'', geometry:'', conflicts: old.map((sourceGroupId, index) =>
        ({ sourceGroupId, primary: refs[index], geometry:'' })) },
    }}));
    const current=(await readCableGroupReferences(root))[id];
    expect(current.conflicts.map(x=>x.primary)).toEqual(refs);
    await expect(cableGroupReferenceChoices(root,profile)).rejects.toThrow(/конфликт ручных/);
    await saveCableGroupReferences(root,id,{primary:refs[1],geometry:''},current,async()=>{});
    const saved=await cableGroupReferenceChoices(root,profile);
    expect(saved.primary).toBe(refs[1]);
    expect(saved.alternatives.map(x=>x.primary)).toEqual(refs);
    expect(JSON.parse(await fs.readFile(file, 'utf8')).suspendedGroups).toEqual(suspendedGroups);
  } finally {await fs.rm(root,{recursive:true,force:true});}
});
