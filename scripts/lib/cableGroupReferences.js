import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { cableReusableConstructionKey } from './cableReferenceCompatibility.js';

const fileFor = root => path.join(root, 'data/cable-approved-results/group-references.json');
const sha = /^[a-f0-9]{64}$/u;
const empty = { primary:'', geometry:'' };

export function cableReferenceGroupId(profile) {
  const key = cableReusableConstructionKey(profile);
  return key && createHash('sha256').update(key).digest('hex');
}

async function readReferenceAssignments(root) {
  const data = await fs.readFile(fileFor(root), 'utf8').then(JSON.parse).catch(error => {
    if (error.code === 'ENOENT') return { groups: {} };
    throw error;
  });
  if (!data.groups || typeof data.groups !== 'object' || Array.isArray(data.groups))
    throw Object.assign(new Error('Неверный формат назначений референсов.'), { queueStatus: 'NEEDS_REVIEW' });
  return data;
}

export async function readCableGroupReferences(root) {
  return (await readReferenceAssignments(root)).groups;
}

export async function cableGroupReferenceChoices(root, profile) {
  const id = cableReferenceGroupId(profile);
  const groups = id ? await readCableGroupReferences(root) : {};
  const assignment = groups[id];
  if (assignment?.conflicts?.length)
    throw Object.assign(new Error('NEEDS_REVIEW: конфликт ручных референсов. Выберите вариант в галерее группы.'), { queueStatus: 'NEEDS_REVIEW' });
  return assignment ?? null;
}

export async function saveCableGroupReferences(root, id, choices, previous, validate) {
  if (!sha.test(id) || !choices || ['primary','geometry'].some(role =>
      typeof choices[role] !== 'string' || (choices[role] && !sha.test(choices[role]))))
    throw Error('Выберите утверждённый PNG для каждой назначаемой роли.');
  const file = fileFor(root);
  const lockPath = file+'.lock';
  const lock = await fs.open(lockPath,'wx').catch(error => {
    if (error.code === 'EEXIST') throw Error('Назначения обновляются. Повторите сохранение.');
    throw error;
  });
  const temp = file+'.'+randomUUID()+'.tmp';
  try {
    const data = await readReferenceAssignments(root);
    const { groups } = data;
    const current = groups[id] ?? empty;
    if (!previous || previous.primary !== current.primary || previous.geometry !== current.geometry ||
        JSON.stringify(previous.conflicts ?? []) !== JSON.stringify(current.conflicts ?? []))
      throw Error('Назначение изменилось. Откройте группу заново.');
    const {primary,geometry} = choices;
    if (current.conflicts?.length && !primary && !geometry)
      throw Error('Выберите референсы для разрешения конфликта.');
    if (primary || geometry) {
      await validate({primary,geometry});
      if (current.primary === primary && current.geometry === geometry) return;
      groups[id] = { primary,geometry, updatedAt:new Date().toISOString(),
        ...((current.conflicts || current.alternatives) && { alternatives:current.conflicts ?? current.alternatives }) };
    } else delete groups[id];
    await fs.writeFile(temp,JSON.stringify(data,null,2)+'\n',{flag:'wx'});
    await fs.rename(temp,file);
  } finally {
    await fs.rm(temp,{force:true});
    await lock.close();
    await fs.unlink(lockPath);
  }
}
