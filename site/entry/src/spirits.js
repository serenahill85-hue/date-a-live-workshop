// 工坊与自建角色库（无限容量收藏池）：独立于单局 3 槽上限，供开场建档页「Ⅰ 角色」随时检阅、勾选参战或一键发布。

import { checkSpiritName, INVERSE_FIELDS, INVERSE_TIERS } from '../../shared/parts.js';

const SPIRITS_VAR = 'dal_workshop_spirits';
const SPIRITS_LS = 'dal-workshop-spirits:v1';

export function loadSpiritLibrary(host) {
  const fromVar = host.readGlobalVar(SPIRITS_VAR, null);
  if (Array.isArray(fromVar)) return fromVar;
  try {
    const raw = host.win.localStorage?.getItem(SPIRITS_LS);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {}
  return [];
}

export async function saveSpiritLibrary(host, list) {
  const clean = Array.isArray(list) ? list : [];
  try {
    host.win.localStorage?.setItem(SPIRITS_LS, JSON.stringify(clean));
  } catch {}
  await host.writeGlobalVar(SPIRITS_VAR, clean);
  host.notifyCardChanged({ scope: 'spirits', count: clean.length });
  return clean;
}

export async function upsertLibrarySpirit(host, spirit, meta = {}) {
  checkSpiritName(spirit?.name);
  const list = loadSpiritLibrary(host);
  const libId = meta.libId || (meta.workId ? `ws:${meta.workId}:${spirit.name}` : `local:${spirit.name}`);
  const entry = {
    libId,
    source: meta.workId ? 'workshop' : 'local',
    workId: meta.workId || null,
    workVersion: meta.workVersion || null,
    savedAt: Date.now(),
    spirit: {
      name: spirit.name,
      codename: spirit.codename || '',
      angel: spirit.angel || '',
      dress: spirit.dress || '',
      powerTier: spirit.powerTier || '',
      encounter: spirit.encounter ?? 's1',
      aliases: spirit.aliases || '',
      avatar: spirit.avatar
        ? /^[0-9a-f]{64}$/i.test(spirit.avatar)
          ? `avatar:${spirit.avatar.toLowerCase()}`
          : spirit.avatar
        : '',
      diskAvatar: meta.diskAvatar || '',
      appearance: spirit.appearance || '',
      personality: spirit.personality || '',
      background: spirit.background || '',
      ability: spirit.ability || '',
      limit: spirit.limit || '',
      ...Object.fromEntries(Object.keys(INVERSE_FIELDS)
        .filter(k => typeof spirit[k] === 'string' && spirit[k].trim())
        .map(k => [k, spirit[k]])),
      ...(spirit.startForm === 'inverse' ? { startForm: 'inverse' } : {}),
      ...(spirit.inversePowerTier && INVERSE_TIERS.includes(spirit.inversePowerTier)
        ? { inversePowerTier: spirit.inversePowerTier } : {}),
    },
  };

  const idx = list.findIndex(x => x.libId === libId || (!meta.workId && x.source === 'local' && x.spirit?.name === spirit.name));
  if (idx >= 0) list[idx] = entry;
  else list.unshift(entry);
  return saveSpiritLibrary(host, list);
}

export async function removeLibrarySpiritsByWork(host, workId) {
  const list = loadSpiritLibrary(host);
  const next = list.filter(x => x.workId !== workId);
  if (next.length !== list.length) {
    await saveSpiritLibrary(host, next);
  }
  return next;
}

export async function removeLibrarySpiritById(host, libId) {
  const list = loadSpiritLibrary(host);
  const next = list.filter(x => x.libId !== libId);
  return saveSpiritLibrary(host, next);
}
