// Gestione locale sicura di più squadre indipendenti per account ("Le mie squadre").
// NON migra, NON sovrascrive e NON scrive nuove collezioni Firestore di produzione:
// - La squadra "official" rappresenta sempre la rosa reale dell'account (fantasyRosters/{uid}).
// - Le squadre aggiuntive create dall'utente restano in bozza locale isolata (localStorage)
//   finché non verrà approvato il nuovo schema Firestore multi-squadra.

export const OFFICIAL_TEAM_ID = 'official';
export const MAX_LOCAL_TEAMS = 10;
export const MAX_LOGO_BYTES = 256 * 1024;
export const ALLOWED_LOGO_TYPES = Object.freeze(['image/png', 'image/jpeg', 'image/webp']);
const STORAGE_PREFIX = 'ficup_local_teams_v1:';

function cloneArray(value) {
  return Array.isArray(value) ? value.map(String) : [];
}

function cloneSlots(value) {
  const arr = Array.isArray(value) ? value.slice(0, 4) : [];
  while (arr.length < 4) arr.push(null);
  return arr.map(v => (v == null ? null : String(v)));
}

function cloneTeamRecord(team) {
  return {
    id: String(team.id),
    name: String(team.name || 'Nuova squadra').slice(0, 40),
    storageMode: team.id === OFFICIAL_TEAM_ID ? 'account' : 'local',
    createdAt: String(team.createdAt || new Date().toISOString()),
    updatedAt: String(team.updatedAt || new Date().toISOString()),
    logoDataUrl: sanitizeLogoDataUrl(team.logoDataUrl),
    roster: cloneArray(team.roster),
    rosterComplete: Boolean(team.rosterComplete),
    draftRoster: cloneArray(team.draftRoster),
    lineup: {
      starterIds: cloneArray(team.lineup?.starterIds),
      captainId: team.lineup?.captainId == null ? null : String(team.lineup.captainId)
    },
    slotMovOrder: cloneSlots(team.slotMovOrder),
    leagueIds: [...new Set(cloneArray(team.leagueIds))],
    transferCount: Math.max(0, Number(team.transferCount || 0)),
    scores: Array.isArray(team.scores) ? team.scores.map(s => ({...s})) : [],
    history: Array.isArray(team.history) ? team.history.map(h => ({...h})) : []
  };
}

export function sanitizeLogoDataUrl(raw) {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(trimmed)) return '';
  if (trimmed.length > Math.ceil(MAX_LOGO_BYTES * 1.4) + 64) return '';
  return trimmed;
}

export function validateLogoFile(file) {
  if (!file) return {ok: false, message: 'Nessun file selezionato.'};
  const type = String(file.type || '').toLowerCase();
  if (!ALLOWED_LOGO_TYPES.includes(type)) {
    return {ok: false, message: 'Formato non valido: carica un’immagine PNG, JPG o WebP (SVG non consentito).'};
  }
  const size = Number(file.size || 0);
  if (size <= 0) return {ok: false, message: 'Il file selezionato è vuoto.'};
  if (size > MAX_LOGO_BYTES) {
    return {ok: false, message: `Immagine troppo grande (${Math.round(size / 1024)} KB). Limite massimo: ${Math.round(MAX_LOGO_BYTES / 1024)} KB.`};
  }
  return {ok: true, type, size};
}

export function sanitizeTeamName(raw) {
  const cleaned = String(raw || '').replace(/\s+/g, ' ').trim();
  if (!cleaned) return '';
  return cleaned.slice(0, 40);
}

export function unwrapOfficialTeamName(raw, fallback = 'Squadra principale') {
  const clean = sanitizeTeamName(raw);
  if (!clean) return fallback;
  const wrapped = clean.match(/^Squadra principale\s*\((.+)\)$/i);
  if (wrapped && wrapped[1]) {
    const inner = sanitizeTeamName(wrapped[1]);
    if (inner) return inner;
  }
  return clean;
}

function makeLocalId() {
  const rand = Math.random().toString(36).slice(2, 8);
  return `team_${Date.now().toString(36)}_${rand}`;
}

export function storageKeyForUid(uid) {
  const scope = uid ? String(uid) : 'preview';
  return `${STORAGE_PREFIX}${scope}`;
}

export function createOfficialTeamDescriptor(displayName = '') {
  const label = unwrapOfficialTeamName(displayName, 'Squadra principale');
  return cloneTeamRecord({
    id: OFFICIAL_TEAM_ID,
    name: label.slice(0, 40),
    storageMode: 'account'
  });
}

export function createEmptyLocalTeam(name, nowIso = new Date().toISOString()) {
  const cleanName = sanitizeTeamName(name);
  if (!cleanName) {
    throw new Error('Inserisci un nome valido per la squadra (da 1 a 40 caratteri).');
  }
  return cloneTeamRecord({
    id: makeLocalId(),
    name: cleanName,
    storageMode: 'local',
    createdAt: nowIso,
    updatedAt: nowIso,
    roster: [],
    rosterComplete: false,
    draftRoster: [],
    lineup: {starterIds: [], captainId: null},
    slotMovOrder: [null, null, null, null],
    leagueIds: [],
    transferCount: 0,
    scores: [],
    history: [{at: nowIso, action: 'Squadra creata in bozza locale indipendente.'}]
  });
}

export function createTeamsState({uid = null, displayName = '', storage = null, officialName = ''} = {}) {
  const key = storageKeyForUid(uid);
  let loaded = null;
  if (storage && typeof storage.getItem === 'function') {
    try {
      const raw = storage.getItem(key);
      if (raw) loaded = JSON.parse(raw);
    } catch {
      loaded = null;
    }
  }
  const candidateOfficial = sanitizeTeamName(loaded?.officialName || officialName || '');
  const officialLabel = candidateOfficial
    ? unwrapOfficialTeamName(candidateOfficial, 'Squadra principale')
    : createOfficialTeamDescriptor(displayName).name;
  const officialLogoDataUrl = sanitizeLogoDataUrl(loaded?.officialLogoDataUrl || '');
  const localTeams = Array.isArray(loaded?.localTeams)
    ? loaded.localTeams.filter(t => t && t.id && t.id !== OFFICIAL_TEAM_ID).map(cloneTeamRecord)
    : [];
  const activeTeamId = loaded?.activeTeamId && (
    loaded.activeTeamId === OFFICIAL_TEAM_ID || localTeams.some(t => t.id === loaded.activeTeamId)
  )
    ? String(loaded.activeTeamId)
    : OFFICIAL_TEAM_ID;

  return {
    key,
    officialName: officialLabel,
    officialLogoDataUrl,
    activeTeamId,
    localTeams
  };
}

export function persistTeamsState(teamsState, storage = null) {
  if (!storage || typeof storage.setItem !== 'function' || !teamsState?.key) return false;
  try {
    const payload = {
      version: 1,
      officialName: unwrapOfficialTeamName(teamsState.officialName, 'Squadra principale'),
      officialLogoDataUrl: sanitizeLogoDataUrl(teamsState.officialLogoDataUrl || ''),
      activeTeamId: teamsState.activeTeamId || OFFICIAL_TEAM_ID,
      localTeams: (teamsState.localTeams || []).map(cloneTeamRecord)
    };
    storage.setItem(teamsState.key, JSON.stringify(payload));
    return true;
  } catch {
    return false;
  }
}

export function listAllTeams(teamsState, officialSnapshot = null) {
  const official = cloneTeamRecord({
    id: OFFICIAL_TEAM_ID,
    name: teamsState?.officialName || 'Squadra principale',
    logoDataUrl: teamsState?.officialLogoDataUrl || '',
    storageMode: 'account',
    roster: officialSnapshot?.roster || [],
    rosterComplete: Boolean(officialSnapshot?.rosterComplete),
    draftRoster: officialSnapshot?.draftRoster || [],
    lineup: officialSnapshot?.lineup || {starterIds: [], captainId: null},
    slotMovOrder: officialSnapshot?.slotMovOrder || [null, null, null, null],
    leagueIds: officialSnapshot?.leagueIds || [],
    transferCount: officialSnapshot?.transferCount || 0,
    scores: officialSnapshot?.scores || [],
    history: officialSnapshot?.history || []
  });
  const locals = (teamsState?.localTeams || []).map(cloneTeamRecord);
  return [official, ...locals];
}

export function getActiveLocalTeam(teamsState) {
  if (!teamsState || !teamsState.activeTeamId || teamsState.activeTeamId === OFFICIAL_TEAM_ID) {
    return null;
  }
  const found = (teamsState.localTeams || []).find(t => t.id === teamsState.activeTeamId);
  return found ? cloneTeamRecord(found) : null;
}

export function addLocalTeam(teamsState, name, {storage = null, nowIso = new Date().toISOString()} = {}) {
  const current = Array.isArray(teamsState?.localTeams) ? teamsState.localTeams : [];
  if (current.length >= MAX_LOCAL_TEAMS) {
    throw new Error(`Puoi creare al massimo ${MAX_LOCAL_TEAMS} squadre locali aggiuntive.`);
  }
  const team = createEmptyLocalTeam(name, nowIso);
  const next = {
    ...teamsState,
    activeTeamId: team.id,
    localTeams: [...current.map(cloneTeamRecord), team]
  };
  persistTeamsState(next, storage);
  return {state: next, team};
}

export function renameTeamInState(teamsState, teamId, newName, {storage = null, nowIso = new Date().toISOString()} = {}) {
  const cleanName = sanitizeTeamName(newName);
  if (!cleanName) {
    throw new Error('Inserisci un nome valido (da 1 a 40 caratteri).');
  }
  if (teamId === OFFICIAL_TEAM_ID) {
    const next = {
      ...teamsState,
      officialName: cleanName,
      localTeams: (teamsState.localTeams || []).map(cloneTeamRecord)
    };
    persistTeamsState(next, storage);
    return next;
  }
  let found = false;
  const localTeams = (teamsState.localTeams || []).map(item => {
    if (item.id !== teamId) return cloneTeamRecord(item);
    found = true;
    const copy = cloneTeamRecord(item);
    const oldName = copy.name;
    copy.name = cleanName;
    copy.updatedAt = nowIso;
    copy.history = [{at: nowIso, action: `Squadra rinominata da "${oldName}" a "${cleanName}".`}, ...copy.history].slice(0, 40);
    return copy;
  });
  if (!found) throw new Error('Squadra non trovata.');
  const next = {...teamsState, localTeams};
  persistTeamsState(next, storage);
  return next;
}

export function selectActiveTeam(teamsState, teamId, {storage = null} = {}) {
  const valid = teamId === OFFICIAL_TEAM_ID || (teamsState.localTeams || []).some(t => t.id === teamId);
  if (!valid) throw new Error('Squadra non valida.');
  const next = {
    ...teamsState,
    activeTeamId: String(teamId),
    localTeams: (teamsState.localTeams || []).map(cloneTeamRecord)
  };
  persistTeamsState(next, storage);
  return next;
}

export function deleteLocalTeam(teamsState, teamId, {storage = null} = {}) {
  if (teamId === OFFICIAL_TEAM_ID) {
    throw new Error('La squadra principale collegata all’account non può essere eliminata da qui.');
  }
  const localTeams = (teamsState.localTeams || [])
    .filter(t => t.id !== teamId)
    .map(cloneTeamRecord);
  const activeTeamId = teamsState.activeTeamId === teamId ? OFFICIAL_TEAM_ID : teamsState.activeTeamId;
  const next = {...teamsState, activeTeamId, localTeams};
  persistTeamsState(next, storage);
  return next;
}

export function updateLocalTeam(teamsState, teamId, updater, {storage = null, nowIso = new Date().toISOString()} = {}) {
  if (teamId === OFFICIAL_TEAM_ID) {
    throw new Error('Usa le funzioni Firestore dell’account per la squadra principale.');
  }
  let updated = null;
  const localTeams = (teamsState.localTeams || []).map(item => {
    if (item.id !== teamId) return cloneTeamRecord(item);
    const draft = cloneTeamRecord(item);
    const result = updater(draft) || draft;
    updated = cloneTeamRecord({...result, id: item.id, storageMode: 'local', updatedAt: nowIso});
    return updated;
  });
  if (!updated) throw new Error('Squadra locale non trovata.');
  const next = {...teamsState, localTeams};
  persistTeamsState(next, storage);
  return {state: next, team: updated};
}

export function setTeamLogoInState(teamsState, teamId, logoDataUrl, {storage = null, nowIso = new Date().toISOString()} = {}) {
  const cleanUrl = sanitizeLogoDataUrl(logoDataUrl);
  if (logoDataUrl && !cleanUrl) {
    throw new Error('Formato logo non valido o immagine oltre 256 KB. Usa PNG, JPG o WebP.');
  }
  if (teamId === OFFICIAL_TEAM_ID) {
    const next = {
      ...teamsState,
      officialLogoDataUrl: cleanUrl,
      localTeams: (teamsState.localTeams || []).map(cloneTeamRecord)
    };
    persistTeamsState(next, storage);
    return next;
  }
  let found = false;
  const localTeams = (teamsState.localTeams || []).map(item => {
    if (item.id !== teamId) return cloneTeamRecord(item);
    found = true;
    const copy = cloneTeamRecord(item);
    copy.logoDataUrl = cleanUrl;
    copy.updatedAt = nowIso;
    copy.history = appendLocalHistory(copy, cleanUrl ? 'Logo squadra aggiornato (anteprima locale).' : 'Logo squadra rimosso.', nowIso);
    return copy;
  });
  if (!found) throw new Error('Squadra non trovata.');
  const next = {...teamsState, localTeams};
  persistTeamsState(next, storage);
  return next;
}

export function getTeamLogoUrl(teamsState, teamId) {
  if (!teamsState) return '';
  if (!teamId || teamId === OFFICIAL_TEAM_ID) return sanitizeLogoDataUrl(teamsState.officialLogoDataUrl || '');
  const found = (teamsState.localTeams || []).find(t => t.id === teamId);
  return found ? sanitizeLogoDataUrl(found.logoDataUrl || '') : '';
}

export function appendLocalHistory(team, action, nowIso = new Date().toISOString()) {
  const history = Array.isArray(team?.history) ? team.history.map(h => ({...h})) : [];
  history.unshift({at: nowIso, action: String(action || '').slice(0, 220)});
  return history.slice(0, 40);
}
