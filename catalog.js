import { firebaseConfig } from './firebase-config.js';
import { isGoalkeeper, officialGoalsFor, playerPrice } from './game-rules.js';
import {
  collection, deleteDoc, doc, getDocs, setDoc
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';

const CATALOG_COLLECTION = 'catalog_futsal_2026_27_snapshots';
const CATALOG_DOCUMENT = 'serie-a-2026-27';
const search = document.getElementById('catalogSearch');
const teamSelect = document.getElementById('catalogTeam');
const teamsBox = document.getElementById('catalogTeams');
const playersBox = document.getElementById('catalogPlayers');
const count = document.getElementById('catalogCount');
const more = document.getElementById('catalogMore');
const selectionStatus = document.getElementById('catalogSelectionStatus');
const showSelectedButton = document.getElementById('catalogShowSelected');
const pageSize = 24;
let data;
let shown = pageSize;
let onlySelected = false;
let knownPlayerIds = new Set();
const selection = {uid: null, db: null, selected: new Map(), saving: new Set(), loading: false, ready: false, generation: 0, message: ''};

const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};
const normalize = text => String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const photoPlaceholder = () => el('span', 'catalog-placeholder', 'Foto non disponibile');

function updateSelectionStatus() {
  if (selection.message) {
    selectionStatus.textContent = selection.message;
  } else if (selection.loading) {
    selectionStatus.textContent = 'Caricamento dei tuoi preferiti salvati nel catalogo…';
  } else if (!selection.uid) {
    selectionStatus.textContent = 'Accedi nella sezione Account per salvare i tuoi preferiti nel catalogo (elenco separato dalla rosa ufficiale Fanta Futsal).';
  } else {
    const n = selection.selected.size;
    const highlighted = [...selection.selected.values()].filter(Boolean).length;
    selectionStatus.textContent = `${n} ${n === 1 ? 'preferito nel catalogo' : 'preferiti nel catalogo'} · ${highlighted} in evidenza · elenco separato (non sono acquisti e non entrano automaticamente nella rosa ufficiale da 10 giocatori).`;
  }
  showSelectedButton.disabled = !selection.uid || !selection.ready || selection.loading || selection.selected.size === 0;
  showSelectedButton.textContent = onlySelected ? 'Mostra tutto il catalogo' : 'Mostra i miei preferiti';
  showSelectedButton.setAttribute('aria-pressed', String(onlySelected));
}

function render() {
  if (!data) return;
  updateSelectionStatus();
  const q = normalize(search.value.trim());
  const team = teamSelect.value;
  const players = data.teams.flatMap(t => t.players).filter(p =>
    (!team || p.teamId === team) &&
    (!q || normalize(`${p.name} ${p.teamName}`).includes(q)) &&
    (!onlySelected || selection.selected.has(p.id))
  );
  const viewLabel = onlySelected ? ' · solo i tuoi preferiti' : '';
  count.textContent = `${players.length} schede${viewLabel} · ${selection.selected.size} preferiti salvati · ${data.teamCount} squadre · ${data.uniquePlayerIds} giocatori distinti`;
  playersBox.replaceChildren();
  if (!players.length) playersBox.append(el('p', 'catalog-empty', onlySelected ? 'Non hai ancora salvato preferiti nel catalogo, oppure nessuno corrisponde ai filtri.' : 'Nessun giocatore trovato.'));
  for (const p of players.slice(0, shown)) {
    const card = el('article', 'catalog-player');
    if (p.photo) {
      const image = el('img', 'catalog-photo');
      image.src = p.photo;
      image.alt = '';
      image.loading = 'lazy';
      image.addEventListener('error', () => image.replaceWith(photoPlaceholder()), {once:true});
      card.append(image);
    } else card.append(photoPlaceholder());
    const detail = el('div', 'catalog-player-text');
    detail.append(el('div', 'catalog-player-name', p.name), el('div', 'catalog-player-team', p.teamName));
    const roleLabel = isGoalkeeper(p) ? 'POR' : (p.role && p.role !== '-' ? p.role : 'MOV');
    const info = [roleLabel, p.number ? `#${p.number}` : ''].filter(Boolean).join(' · ');
    const goals = officialGoalsFor(p.id);
    const price = playerPrice(p.id);
    const metaParts = [info, `Valore Fanta: ${price} cr`];
    if (goals !== null) metaParts.push(`${goals} gol 25/26`);
    detail.append(el('div', 'catalog-player-detail', metaParts.filter(Boolean).join(' · ')));
    card.append(detail);
    const selected = selection.selected.has(p.id);
    const saving = selection.saving.has(p.id);
    const toggle = el('button', 'catalog-select', saving ? 'Salvo…' : selected ? 'Rimuovi' : 'Preferito');
    toggle.type = 'button';
    toggle.dataset.catalogPlayerId = p.id;
    toggle.setAttribute('aria-pressed', String(selected));
    toggle.setAttribute('aria-label', `${selected ? 'Rimuovi' : 'Salva'} ${p.name} ${selected ? 'dai' : 'tra i'} preferiti del catalogo`);
    toggle.dataset.saving = String(saving);
    toggle.disabled = !selection.uid || !selection.ready || selection.loading || saving || !knownPlayerIds.has(p.id);
    const actions = el('div', 'catalog-actions');
    actions.append(toggle);
    if (selected) {
      const highlighted = selection.selected.get(p.id);
      const lineup = el('button', 'catalog-select catalog-lineup', highlighted ? 'In evidenza ✓' : 'Evidenzia');
      lineup.type = 'button';
      lineup.dataset.catalogLineupId = p.id;
      lineup.disabled = !selection.uid || !selection.ready || selection.loading || saving;
      lineup.setAttribute('aria-pressed', String(highlighted));
      lineup.setAttribute('aria-label', `${highlighted ? 'Togli' : 'Metti'} ${p.name} ${highlighted ? 'dalla' : 'in'} evidenza nei preferiti del catalogo`);
      actions.append(lineup);
    }
    card.append(actions);
    playersBox.append(card);
  }
  more.hidden = shown >= players.length;
  more.textContent = `Mostra altri (${Math.min(pageSize, Math.max(players.length - shown, 0))})`;
  teamsBox.querySelectorAll('button').forEach(button => {
    const active = button.dataset.teamId === team;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
  });
}

function validateCatalog(catalog) {
  if (!catalog || !Array.isArray(catalog.teams) || !catalog.teams.every(team =>
    team && typeof team.id === 'string' && typeof team.name === 'string' && Array.isArray(team.players) && team.players.every(player =>
      player && typeof player.id === 'string' && typeof player.name === 'string' && typeof player.teamName === 'string' && typeof player.teamId === 'string'
    )
  )) {
    throw new Error('Il campo payload non contiene il formato previsto per il catalogo Serie A 2026/27.');
  }
}

function showCatalogError(error) {
  console.error('Errore caricamento catalogo Firestore:', error);
  const code = error?.code || '';
  let message = 'Impossibile caricare il catalogo da Firestore. Verifica connessione e configurazione e riprova.';
  if (code === 'permission-denied') message = 'Firestore ha negato la lettura pubblica del documento catalogo. Verifica le regole di lettura.';
  else if (code === 'unavailable' || code === 'network-request-failed') message = 'Firestore non è raggiungibile. Verifica la connessione e riprova.';
  else if (error?.message) message = `Errore Firestore/catalogo: ${error.message}`;
  count.setAttribute('role', 'alert');
  count.setAttribute('aria-live', 'assertive');
  count.textContent = message;
  playersBox.replaceChildren();
  teamsBox.replaceChildren();
  more.hidden = true;
}

const LOCAL_CATALOG_URL = './catalogo-serie-a-2026-27.json';

async function fetchJsonWithTimeout(url, timeoutMs = 15000) {
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      method: 'GET',
      headers: {Accept: 'application/json'},
      signal: controller.signal
    });
  } catch (error) {
    if (error?.name === 'AbortError') {
      const err = new Error('Timeout durante il caricamento del catalogo da Firestore.');
      err.code = 'unavailable';
      throw err;
    }
    throw error;
  } finally {
    window.clearTimeout(timeoutId);
  }
}

async function fetchPublicCatalogPayload() {
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(firebaseConfig.projectId)}/databases/(default)/documents/${encodeURIComponent(CATALOG_COLLECTION)}/${encodeURIComponent(CATALOG_DOCUMENT)}`;
  let lastError = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await fetchJsonWithTimeout(url, 15000);
      if (response.status === 403) {
        const err = new Error('Firestore ha negato la lettura pubblica del documento catalogo.');
        err.code = 'permission-denied';
        throw err;
      }
      if (response.status === 404) {
        const err = new Error(`Documento Firestore mancante: ${CATALOG_COLLECTION}/${CATALOG_DOCUMENT}.`);
        err.code = 'not-found';
        throw err;
      }
      if (!response.ok) {
        const err = new Error(`Risposta Firestore non valida (HTTP ${response.status}).`);
        err.code = response.status >= 500 ? 'unavailable' : '';
        throw err;
      }
      const json = await response.json();
      const payload = json?.fields?.payload?.stringValue;
      if (typeof payload !== 'string') {
        throw new Error('Il documento Firestore non contiene un campo stringa payload.');
      }
      return payload;
    } catch (error) {
      lastError = error;
      const code = error?.code || '';
      const retryable = code === 'unavailable' || error?.name === 'TypeError';
      if (!retryable || attempt >= 1) throw error;
      await new Promise(resolve => window.setTimeout(resolve, 400));
    }
  }
  throw lastError || new Error('Timeout durante il caricamento del catalogo da Firestore.');
}

async function fetchLocalCatalogFallback() {
  const response = await fetchJsonWithTimeout(LOCAL_CATALOG_URL, 10000);
  if (!response.ok) {
    throw new Error(`Snapshot locale catalogo non disponibile (HTTP ${response.status}).`);
  }
  const catalog = await response.json();
  validateCatalog(catalog);
  return catalog;
}

function populateCatalog(catalog) {
  data = catalog;
  knownPlayerIds = new Set(data.teams.flatMap(t => t.players.map(p => p.id)));

  // Evita opzioni o pulsanti duplicati in caso di ricaricamento
  while (teamSelect.options.length > 1) teamSelect.remove(1);
  teamsBox.replaceChildren();

  for (const team of data.teams) {
    const option = document.createElement('option');
    option.value = team.id;
    option.textContent = team.name;
    teamSelect.append(option);

    const button = el('button', 'catalog-team');
    button.type = 'button';
    button.dataset.teamId = team.id;
    button.setAttribute('aria-label', `Filtra ${team.name}`);
    if (team.logo) {
      const logo = document.createElement('img');
      logo.src = team.logo;
      logo.alt = '';
      logo.loading = 'lazy';
      button.append(logo);
    }
    button.append(el('span', '', team.name));
    button.addEventListener('click', () => {
      teamSelect.value = teamSelect.value === team.id ? '' : team.id;
      shown = pageSize;
      render();
    });
    teamsBox.append(button);
  }
  count.removeAttribute('role');
  count.removeAttribute('aria-live');
  render();
}

let catalogLoadPromise = null;

async function loadCatalog() {
  if (data) return;
  if (catalogLoadPromise) return catalogLoadPromise;
  catalogLoadPromise = (async () => {
    try {
      const configReady = firebaseConfig.projectId === 'fanta-futsal-autonomo' &&
        Object.values(firebaseConfig).every(value => typeof value === 'string' && value.trim() && !value.startsWith('INSERIRE_'));
      if (!configReady) throw new Error('Configurazione Firebase non valida: controlla firebase-config.js.');

      // Lettura REST del solo documento pubblico catalogo: evita una seconda connessione WebChannel dedicata.
      let catalog;
      try {
        const payload = await fetchPublicCatalogPayload();
        catalog = JSON.parse(payload);
        validateCatalog(catalog);
      } catch (error) {
        const code = error?.code || '';
        const canFallback = code === 'unavailable' || code === 'not-found' || error?.name === 'TypeError';
        if (!canFallback) throw error;
        console.warn('Catalogo Firestore lento o non raggiungibile, uso snapshot locale:', error?.message || error);
        catalog = await fetchLocalCatalogFallback();
      }
      populateCatalog(catalog);
    } catch (error) {
      showCatalogError(error);
    } finally {
      catalogLoadPromise = null;
    }
  })();
  return catalogLoadPromise;
}

async function loadPersonalRoster(detail) {
  const generation = ++selection.generation;
  selection.uid = detail?.uid || null;
  selection.db = detail?.db || null;
  selection.selected = new Map();
  selection.saving = new Set();
  selection.message = '';
  selection.ready = false;
  selection.loading = Boolean(selection.uid && selection.db);
  if (!selection.uid) {
    selection.loading = false;
    if (onlySelected) onlySelected = false;
    render();
    return;
  }
  render();
  try {
    const ref = collection(selection.db, 'catalogRosters', selection.uid, 'players');
    const snapshots = await getDocs(ref);
    if (generation !== selection.generation) return;
    selection.selected = new Map(snapshots.docs.map(snapshot => [snapshot.id, snapshot.data().starter === true]));
    selection.loading = false;
    selection.ready = true;
    selection.message = '';
    render();
  } catch (error) {
    if (generation !== selection.generation) return;
    selection.loading = false;
    selection.message = error?.code === 'permission-denied'
      ? 'Firestore ha negato l’accesso ai preferiti del catalogo; verifica le regole del progetto.'
      : `Impossibile caricare i preferiti del catalogo: ${error?.message || 'verifica la connessione.'} Ricarica la pagina per riprovare.`;
    render();
  }
}

async function togglePersonalPlayer(id) {
  if (!selection.uid || !selection.db) {
    selection.message = 'Accedi nella sezione Account per salvare i preferiti nel catalogo.';
    render();
    return;
  }
  if (!selection.ready || !knownPlayerIds.has(id) || selection.saving.has(id)) return;
  const generation = selection.generation;
  const uid = selection.uid;
  const db = selection.db;
  const wasSelected = selection.selected.has(id);
  selection.saving.add(id);
  selection.message = '';
  render();
  try {
    const ref = doc(db, 'catalogRosters', uid, 'players', id);
    if (wasSelected) await deleteDoc(ref);
    else await setDoc(ref, {playerId: id, starter: false});
    if (generation !== selection.generation) return;
    if (wasSelected) {
      selection.selected.delete(id);
      if (!selection.selected.size) onlySelected = false;
    }
    else selection.selected.set(id, false);
    selection.message = '';
  } catch (error) {
    if (generation !== selection.generation) return;
    selection.message = error?.code === 'permission-denied'
      ? 'Firestore ha negato questa modifica ai preferiti del catalogo; controlla le regole del progetto.'
      : `Modifica non salvata: ${error?.message || 'verifica la connessione e riprova.'}`;
  } finally {
    if (generation === selection.generation) {
      selection.saving.delete(id);
      render();
    }
  }
}


async function togglePersonalLineup(id) {
  if (!selection.uid || !selection.db || !selection.ready || !selection.selected.has(id) || selection.saving.has(id)) return;
  const generation = selection.generation;
  const uid = selection.uid;
  const db = selection.db;
  const starter = !selection.selected.get(id);
  selection.saving.add(id);
  selection.message = '';
  render();
  try {
    await setDoc(doc(db, 'catalogRosters', uid, 'players', id), {playerId: id, starter});
    if (generation === selection.generation) selection.selected.set(id, starter);
  } catch (error) {
    if (generation === selection.generation) selection.message = `Evidenziazione non salvata: ${error?.message || 'verifica la connessione e riprova.'}`;
  } finally {
    if (generation === selection.generation) {
      selection.saving.delete(id);
      render();
    }
  }
}

search.addEventListener('input', () => { shown = pageSize; render(); });
teamSelect.addEventListener('change', () => { shown = pageSize; render(); });
more.addEventListener('click', () => { shown += pageSize; render(); });
showSelectedButton.addEventListener('click', () => {
  onlySelected = !onlySelected;
  shown = pageSize;
  render();
});
playersBox.addEventListener('click', event => {
  const target = event?.target instanceof Element ? event.target : event?.target?.parentElement;
  if (!target) return;
  const button = target.closest('button[data-catalog-player-id]');
  if (button) void togglePersonalPlayer(button.dataset.catalogPlayerId);
  const lineup = target.closest('button[data-catalog-lineup-id]');
  if (lineup) void togglePersonalLineup(lineup.dataset.catalogLineupId);
});
window.addEventListener('futsal-auth-state', event => void loadPersonalRoster(event.detail));
void loadCatalog();
