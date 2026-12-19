import officialGoals from './official-goals-2025-26.json' with {type: 'json'};
import {
  Timestamp, addDoc, collection, doc, getDoc, getDocs, query, runTransaction,
  serverTimestamp, setDoc, updateDoc, where, writeBatch
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';
import {playerPrice, rosterSummary, scoreLineup, validateLineup, validateRoster} from './game-rules.js';
import {uniqueCatalogPlayers} from './catalog-players.js';

const CATALOG_COLLECTION = 'catalog_futsal_2026_27_snapshots';
const CATALOG_DOCUMENT = 'serie-a-2026-27';
const ADMIN_EMAIL = 'u7280500384@gmail.com';
const $ = id => document.getElementById(id);
const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};
const state = {
  uid: null, email: '', displayName: '', emailVerified: false, db: null, isAdmin: false,
  players: [], playersById: new Map(), teams: [], roster: [], lineup: {starterIds: [], captainId: null},
  leagues: [], selectedLeague: null, activeRound: null, transferCount: 0, trades: [],
  adminCorrectionRoster: [], adminMembersByLeague: new Map(),
  loading: false, catalogLoaded: false
};

const gameStatus = $('gameAccountStatus');
const gameLoginLink = $('gameLoginLink');
const verifyEmailButton = $('verifyEmailButton');
const userPanel = $('gameUserPanel');
const budgetLabel = $('gameBudget');
const rosterSummaryBox = $('gameRosterSummary');
const rosterList = $('gameRosterList');
const playerGrid = $('gamePlayerGrid');
const searchBox = $('gameSearch');
const teamFilter = $('gameTeamFilter');
const moreButton = $('gameMore');
const startersBox = $('gameStarters');
const captainSelect = $('gameCaptain');
const saveFormationButton = $('saveGameFormation');
const formationStatus = $('gameFormationStatus');
const leagueList = $('gameLeagueList');
const leagueDetail = $('gameLeagueDetail');
const leagueTitle = $('gameLeagueTitle');
const leagueInvite = $('gameLeagueInvite');
const roundStatus = $('gameRoundStatus');
const lineupForm = $('gameLineupForm');
const weekStarters = $('gameWeekStarters');
const weekCaptain = $('gameWeekCaptain');
const lineupFeedback = $('gameLineupFeedback');
const standingsBox = $('gameStandings');
const adminPanel = $('gameAdminPanel');
const adminStatus = $('gameAdminStatus');
const eventForm = $('gameEventForm');
const eventPlayer = eventForm.elements.playerId;
const eventList = $('gameAdminEvents');
const adminTrades = $('gameAdminTrades');
const tradeCard = $('gameTradeCard');
const lineupCorrectionForm = $('lineupCorrectionForm');
const scoreAdjustmentForm = $('scoreAdjustmentForm');
const tradeForm = $('gameTradeForm');
const tradeList = $('gameTradeList');
const tradeRecipient = $('gameTradeRecipient');
const tradeGive = $('gameTradeGive');
const tradeReceive = $('gameTradeReceive');
const swapBox = $('gameSwap');
const swapOut = $('gameSwapOut');
const swapIn = $('gameSwapIn');
const swapStatus = $('gameSwapStatus');
let renderLimit = 30;

function setStatus(message, error = false) {
  gameStatus.textContent = message;
  gameStatus.dataset.error = String(error);
}
function currentRoundId() { return state.activeRound?.roundId ? String(state.activeRound.roundId) : null; }
function roundKickoff() {
  const value = state.activeRound?.kickoffAt;
  return value?.toDate ? value.toDate() : value ? new Date(value) : null;
}
function marketOpen() {
  return state.activeRound?.status === 'open' && roundKickoff() instanceof Date && roundKickoff().getTime() > Date.now();
}
function playerLabel(player) {
  return `${player.name} · ${player.teamName}`;
}
function displayPlayerPhoto(player) {
  if (!player.photo) {
    const placeholder = el('span', 'game-player-placeholder', 'Foto non disponibile');
    placeholder.setAttribute('aria-label', 'Foto non disponibile nella fonte');
    return placeholder;
  }
  const image = el('img', '', '');
  image.src = player.photo;
  image.alt = '';
  image.loading = 'lazy';
  image.addEventListener('error', () => image.replaceWith(el('span', 'game-player-placeholder', 'Foto non disponibile')), {once: true});
  return image;
}
function flash(message, error = false) {
  const toast = $('toast');
  toast.textContent = message;
  toast.classList.toggle('toast-error', error);
  toast.classList.add('show');
  window.clearTimeout(flash.timer);
  flash.timer = window.setTimeout(() => toast.classList.remove('show'), 3200);
}
function describeRoster() {
  const result = validateRoster(state.roster, state.playersById);
  const summary = rosterSummary(state.roster, state.playersById);
  budgetLabel.textContent = `${summary.spent} / 100 cr`;
  rosterSummaryBox.textContent = `${state.roster.length}/10 giocatori · ${summary.goalkeepers}/2 portieri · ${summary.fieldPlayers}/8 di movimento · ${summary.remaining} crediti residui · ${result.ok ? 'rosa valida' : result.message}`;
  $('gameRosterProgress').textContent = `${state.roster.length} / 10`;
  return {summary, validation: result, valid: result.ok, complete: result.complete};
}
function fillTeamFilter() {
  const current = teamFilter.value;
  const option = teamFilter.options[0];
  teamFilter.replaceChildren(option);
  for (const team of state.teams) {
    const item = document.createElement('option');
    item.value = team.id;
    item.textContent = team.name;
    teamFilter.append(item);
  }
  if (state.teams.some(team => team.id === current)) teamFilter.value = current;
}
function renderRoster() {
  const {summary, validation, valid, complete} = describeRoster();
  rosterList.replaceChildren();
  state.roster.map(id => state.playersById.get(id)).filter(Boolean).forEach(player => {
    const row = el('div', 'game-roster-row');
    const info = el('span');
    info.append(el('b', '', player.name), el('small', '', `${player.teamName} · ${player.role === 'POR' ? 'Portiere' : 'Movimento'} · ${playerPrice(player)} cr`));
    const button = el('button', '', complete ? 'In rosa' : 'Rimuovi');
    button.type = 'button';
    button.dataset.removeRosterPlayer = player.id;
    button.disabled = state.loading || complete;
    row.append(info, button);
    rosterList.append(row);
  });
  if (!state.roster.length) rosterList.append(el('p', 'catalog-empty', 'La tua rosa è vuota. Aggiungi i giocatori dal catalogo qui sotto.'));
  if (state.roster.length === 10 && !valid) rosterSummaryBox.textContent = `Rosa da correggere: ${validation.message}`;
  renderPlayerPicker();
  renderFormationControls();
  renderSwapControls();
  renderTradeChoices();
}
function renderPlayerPicker() {
  const queryText = String(searchBox.value || '').trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const club = teamFilter.value;
  const visible = state.players.filter(player => (!club || player.teamId === club) && (!queryText || `${player.name} ${player.teamName}`.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().includes(queryText)));
  playerGrid.replaceChildren();
  for (const player of visible.slice(0, renderLimit)) {
    const card = el('article', 'game-player');
    card.append(displayPlayerPhoto(player));
    const info = el('div');
    info.append(el('b', '', player.name), el('small', '', `${player.teamName} · ${player.role === 'POR' ? 'POR' : 'Movimento'} · ${playerPrice(player)} cr`));
    const button = el('button', '', state.roster.includes(player.id) ? 'In rosa' : 'Aggiungi');
    button.type = 'button';
    button.dataset.addRosterPlayer = player.id;
    button.disabled = state.loading || state.roster.includes(player.id) || (state.roster.length > 10) || (state.roster.length === 10 && (!marketOpen() || state.transferCount >= 3));
    if (state.roster.length === 10 && !state.roster.includes(player.id) && marketOpen()) button.textContent = 'Scegli scambio';
    if (state.roster.length === 10 && !state.roster.includes(player.id) && !marketOpen()) button.title = 'Il mercato è chiuso o non è stata aperta una giornata.';
    card.append(info, button);
    playerGrid.append(card);
  }
  $('gameMore').hidden = renderLimit >= visible.length;
}
function renderFormationControls() {
  startersBox.replaceChildren();
  const {complete, valid} = describeRoster();
  for (const id of state.roster) {
    const player = state.playersById.get(id);
    if (!player) continue;
    const label = el('label', 'game-start-row');
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.value = id;
    checkbox.checked = state.lineup.starterIds.includes(id);
    checkbox.disabled = !complete || !valid || state.loading;
    checkbox.addEventListener('change', () => {
      const selected = [...startersBox.querySelectorAll('input:checked')].map(item => item.value);
      const checkedPlayer = state.playersById.get(checkbox.value);
      if (selected.length > 5 || selected.filter(pid => state.playersById.get(pid)?.role === 'POR').length > 1 || (checkbox.checked && checkedPlayer?.role === 'POR' && selected.filter(pid => state.playersById.get(pid)?.role === 'POR').length > 1)) {
        checkbox.checked = false;
        formationStatus.textContent = 'La formazione richiede esattamente 1 portiere e 4 giocatori di movimento.';
        return;
      }
      state.lineup.starterIds = [...startersBox.querySelectorAll('input:checked')].map(item => item.value);
      if (!state.lineup.starterIds.includes(state.lineup.captainId)) state.lineup.captainId = state.lineup.starterIds[0] || null;
      fillCaptainSelect(captainSelect, state.lineup.starterIds, state.lineup.captainId);
      saveFormationButton.disabled = state.lineup.starterIds.length !== 5 || !state.lineup.captainId;
    });
    label.append(checkbox, document.createTextNode(`${player.name} · ${player.role === 'POR' ? 'Portiere' : 'Movimento'}`));
    startersBox.append(label);
  }
  fillCaptainSelect(captainSelect, state.lineup.starterIds, state.lineup.captainId);
  saveFormationButton.disabled = !complete || !valid || state.lineup.starterIds.length !== 5 || !state.lineup.captainId || state.loading;
}
function fillCaptainSelect(select, ids, selectedId) {
  select.replaceChildren();
  const empty = document.createElement('option');
  empty.value = '';
  empty.textContent = 'Scegli il capitano';
  select.append(empty);
  for (const id of ids) {
    const player = state.playersById.get(id);
    if (!player) continue;
    const option = document.createElement('option');
    option.value = id;
    option.textContent = player.name;
    option.selected = id === selectedId;
    select.append(option);
  }
  select.disabled = ids.length !== 5;
}
function renderSwapControls() {
  const full = state.roster.length === 10;
  swapBox.hidden = !full;
  if (!full) return;
  swapOut.replaceChildren();
  swapIn.replaceChildren();
  for (const id of state.roster) {
    const player = state.playersById.get(id);
    const option = document.createElement('option'); option.value = id; option.textContent = player ? playerLabel(player) : id; swapOut.append(option);
  }
  const placeholder = document.createElement('option'); placeholder.value = ''; placeholder.textContent = 'Scegli un sostituto'; swapIn.append(placeholder);
  for (const player of state.players) {
    if (state.roster.includes(player.id)) continue;
    const option = document.createElement('option'); option.value = player.id; option.textContent = playerLabel(player); swapIn.append(option);
  }
  const remaining = Math.max(0, 3 - state.transferCount);
  swapStatus.textContent = marketOpen() ? `Giornata ${currentRoundId()} · cambi usati ${state.transferCount}/3 · disponibili ${remaining}. Il cambio sarà salvato solo se rosa, budget e limiti restano validi.` : 'Per sostituire giocatori serve una giornata aperta e il primo calcio d’inizio ancora futuro.';
  $('gameConfirmSwap').disabled = state.loading || !marketOpen() || remaining === 0 || !swapIn.value;
}
function renderTradeChoices() {
  if (!tradeForm) return;
  tradeRecipient.replaceChildren();
  tradeGive.replaceChildren();
  tradeReceive.replaceChildren();
  const memberPlaceholder = document.createElement('option'); memberPlaceholder.value = ''; memberPlaceholder.textContent = 'Scegli un membro'; tradeRecipient.append(memberPlaceholder);
  const givePlaceholder = document.createElement('option'); givePlaceholder.value = ''; givePlaceholder.textContent = 'Giocatore che offri'; tradeGive.append(givePlaceholder);
  const receivePlaceholder = document.createElement('option'); receivePlaceholder.value = ''; receivePlaceholder.textContent = 'Giocatore che chiedi'; tradeReceive.append(receivePlaceholder);
  for (const member of state.selectedLeague?.members || []) {
    if (member.uid === state.uid) continue;
    const option = document.createElement('option'); option.value = member.uid; option.textContent = member.displayName || member.uid; tradeRecipient.append(option);
  }
  for (const id of state.roster) {
    const player = state.playersById.get(id); if (!player) continue;
    const option = document.createElement('option'); option.value = id; option.textContent = playerLabel(player); tradeGive.append(option);
  }
  for (const player of state.players) {
    const option = document.createElement('option'); option.value = player.id; option.textContent = playerLabel(player); tradeReceive.append(option);
  }
  $('gameCreateTrade').disabled = !state.selectedLeague || !marketOpen() || !tradeRecipient.value || !tradeGive.value || !tradeReceive.value;
}
function personName(uid) {
  return state.selectedLeague?.members?.find(member => member.uid === uid)?.displayName || uid;
}
function renderTradeList() {
  tradeList.replaceChildren();
  const ownTrades = state.trades.filter(trade => trade.fromUid === state.uid || trade.toUid === state.uid);
  if (!ownTrades.length) tradeList.append(el('p', 'game-small', 'Non ci sono proposte di scambio in questa lega.'));
  for (const trade of ownTrades) {
    const row = el('div', 'game-event-row');
    const from = state.playersById.get(trade.fromPlayerId)?.name || trade.fromPlayerId;
    const to = state.playersById.get(trade.toPlayerId)?.name || trade.toPlayerId;
    row.append(el('strong', '', `${personName(trade.fromUid)} offre ${from} per ${to} a ${personName(trade.toUid)} · ${trade.status === 'pending' ? 'in attesa' : trade.status === 'accepted' ? 'accettato da entrambi, in attesa di convalida' : trade.status === 'settled' ? 'completato' : 'rifiutato'}`));
    if (trade.status === 'pending' && trade.toUid === state.uid) {
      const button = el('button', 'catalog-select', 'Accetta scambio');
      button.type = 'button'; button.dataset.acceptTrade = trade.id; button.disabled = !marketOpen(); row.append(button);
    }
    tradeList.append(row);
  }
}
function renderAdminTrades() {
  if (!adminTrades || !state.isAdmin) return;
  adminTrades.replaceChildren();
  const accepted = state.trades.filter(trade => trade.status === 'accepted');
  if (!accepted.length) { adminTrades.append(el('p', '', 'Nessuno scambio attende la convalida amministrativa.')); return; }
  for (const trade of accepted) {
    const row = el('div', 'game-event-row');
    const offer = state.playersById.get(trade.fromPlayerId)?.name || trade.fromPlayerId;
    const receive = state.playersById.get(trade.toPlayerId)?.name || trade.toPlayerId;
    row.append(el('span', '', `${personName(trade.fromUid)} ↔ ${personName(trade.toUid)} · ${offer} / ${receive}`));
    const button = el('button', 'catalog-select', 'Completa scambio'); button.type = 'button'; button.dataset.settleTrade = trade.id; button.disabled = !marketOpen(); row.append(button);
    adminTrades.append(row);
  }
}
async function loadCatalog() {
  if (!state.db || state.catalogLoaded) return;
  const snapshot = await getDoc(doc(state.db, CATALOG_COLLECTION, CATALOG_DOCUMENT));
  if (!snapshot.exists()) throw new Error('Il catalogo Serie A 2026/27 manca in Firestore.');
  const data = JSON.parse(snapshot.data().payload);
  state.teams = data.teams.map(team => ({id: String(team.id), name: team.name}));
  state.players = uniqueCatalogPlayers(data.teams).map(player => ({
    ...player,
    id: String(player.id),
    teamId: String(player.teamId),
    teamName: player.teamName,
    role: player.role || 'MOV',
    goals: officialGoals.goalsByPlayerId[String(player.id)],
    price: playerPrice(String(player.id))
  }));
  state.playersById = new Map(state.players.map(player => [player.id, player]));
  state.catalogLoaded = true;
  fillTeamFilter();
  renderEventPlayerOptions();
}
function renderEventPlayerOptions() {
  if (!eventPlayer) return;
  eventPlayer.replaceChildren();
  const placeholder = document.createElement('option'); placeholder.value = ''; placeholder.textContent = 'Scegli un calciatore'; eventPlayer.append(placeholder);
  for (const player of state.players) {
    const option = document.createElement('option'); option.value = player.id; option.textContent = playerLabel(player); eventPlayer.append(option);
  }
}
async function loadActiveRound() {
  state.activeRound = null;
  state.transferCount = 0;
  const snap = await getDoc(doc(state.db, 'fantasyRounds', 'current'));
  if (!snap.exists()) {
    roundStatus.textContent = 'Nessuna giornata fantasy aperta. L’amministratore deve indicare il primo calcio d’inizio.';
    updateRoundForms();
    return;
  }
  state.activeRound = snap.data();
  const kickoff = roundKickoff();
  roundStatus.textContent = `Giornata ${currentRoundId()} · ${state.activeRound.status === 'open' ? 'aperta' : 'chiusa'} · primo calcio d’inizio ${kickoff?.toLocaleString('it-IT') || 'non indicato'}.`;
  if (state.roster.length === 10 && currentRoundId()) {
    const transferDoc = await getDoc(doc(state.db, 'fantasyTransfers', state.uid, 'rounds', currentRoundId()));
    state.transferCount = transferDoc.exists() ? Number(transferDoc.data().count || 0) : 0;
  }
  updateRoundForms();
}
function updateRoundForms() {
  const open = marketOpen();
  lineupForm.hidden = !state.selectedLeague || !open;
  eventForm.hidden = !state.isAdmin || !currentRoundId() || state.activeRound?.status !== 'open';
  $('gameSubmitLineup').disabled = !open || state.roster.length !== 10;
  renderSwapControls();
  renderTradeChoices();
  renderTradeList();
  renderAdminTrades();
}
async function loadRosterAndLineup() {
  const [rosterSnap, lineupSnap] = await Promise.all([
    getDoc(doc(state.db, 'fantasyRosters', state.uid)),
    getDoc(doc(state.db, 'fantasyLineups', state.uid))
  ]);
  state.roster = rosterSnap.exists() ? (rosterSnap.data().playerIds || []).map(String) : [];
  state.lineup = lineupSnap.exists() ? {
    starterIds: (lineupSnap.data().starterIds || []).map(String),
    captainId: lineupSnap.data().captainId == null ? null : String(lineupSnap.data().captainId)
  } : {starterIds: [], captainId: null};
  if (state.lineup.starterIds.some(id => !state.roster.includes(id))) state.lineup = {starterIds: [], captainId: null};
  renderRoster();
}
async function loadLeagues() {
  state.leagues = [];
  leagueList.replaceChildren();
  const index = await getDocs(collection(state.db, 'fantasyUserLeagues', state.uid, 'leagues'));
  for (const item of index.docs) {
    const leagueSnap = await getDoc(doc(state.db, 'fantasyLeagues', item.id));
    if (leagueSnap.exists()) state.leagues.push({id: item.id, ...leagueSnap.data()});
  }
  if (!state.leagues.length) leagueList.append(el('p', 'game-small', 'Non partecipi ancora a leghe private.'));
  state.leagues.forEach(league => {
    const button = el('button', 'game-league-button', `${league.name}${league.id === state.selectedLeague?.id ? ' · selezionata' : ''}`);
    button.type = 'button'; button.dataset.openLeague = league.id; leagueList.append(button);
  });
  if (state.selectedLeague && !state.leagues.some(league => league.id === state.selectedLeague.id)) state.selectedLeague = null;
  leagueDetail.hidden = !state.selectedLeague;
  if (state.selectedLeague) await openLeague(state.selectedLeague.id);
}
async function openLeague(leagueId) {
  const league = state.leagues.find(item => item.id === leagueId);
  if (!league) return;
  state.selectedLeague = league;
  leagueDetail.hidden = false;
  leagueTitle.textContent = league.name;
  leagueInvite.textContent = `Codice invito: ${league.inviteCode} · condividilo solo con gli amici che vuoi invitare.`;
  const [membersSnap, scoreSnap, lineupCorrectionsSnap, adjustmentsSnap] = await Promise.all([
    getDocs(collection(state.db, 'fantasyLeagues', leagueId, 'members')),
    getDocs(collection(state.db, 'fantasyLeagues', leagueId, 'scores')),
    getDocs(collection(state.db, 'fantasyLeagues', leagueId, 'lineupCorrections')),
    getDocs(collection(state.db, 'fantasyLeagues', leagueId, 'scoreAdjustments'))
  ]);
  state.selectedLeague.members = membersSnap.docs.map(item => ({uid: item.id, ...item.data()}));
  const scores = scoreSnap.docs.map(item => item.data());
  const adjustments = adjustmentsSnap.docs.map(item => ({id: item.id, ...item.data()}));
  renderStandings(state.selectedLeague.members, scores, adjustments);
  renderCorrectionAudit(lineupCorrectionsSnap.docs, adjustmentsSnap.docs);
  await loadLeagueLineup(leagueId);
  await loadTrades();
  updateRoundForms();
}
function renderStandings(members, scores, adjustments = []) {
  standingsBox.replaceChildren();
  const totalByUid = new Map(members.map(member => [member.uid, 0]));
  const roundId = currentRoundId();
  const currentByUid = new Map();
  scores.forEach(score => totalByUid.set(score.uid, (totalByUid.get(score.uid) || 0) + Number(score.points || 0)));
  scores.filter(score => String(score.roundId) === roundId).forEach(score => currentByUid.set(score.uid, Number(score.points || 0)));
  adjustments.forEach(item => {
    const delta = Number(item.delta || 0);
    totalByUid.set(item.uid, (totalByUid.get(item.uid) || 0) + delta);
    if (String(item.roundId) === roundId) currentByUid.set(item.uid, (currentByUid.get(item.uid) || 0) + delta);
  });
  const sorted = [...members].sort((a, b) => (totalByUid.get(b.uid) || 0) - (totalByUid.get(a.uid) || 0));
  if (!sorted.length) standingsBox.append(el('p', 'game-small', 'La lega non ha ancora membri.'));
  sorted.forEach((member, index) => {
    const row = el('div', 'game-standing');
    const roundPoints = roundId ? ` · G${roundId}: ${currentByUid.has(member.uid) ? `${currentByUid.get(member.uid)} pt` : 'non calcolata'}` : '';
    row.append(el('span', '', String(index + 1)), el('strong', '', member.displayName || member.uid), el('b', '', `${totalByUid.get(member.uid) || 0} pt${roundPoints}`));
    standingsBox.append(row);
  });
}
function auditTime(value) {
  const date = value?.toDate ? value.toDate() : value ? new Date(value) : null;
  return date && Number.isFinite(date.getTime()) ? date.toLocaleString('it-IT') : 'data non disponibile';
}
function renderCorrectionAudit(lineupDocs, adjustmentDocs) {
  const box = $('gameCorrectionAudit');
  if (!box) return;
  box.replaceChildren();
  const entries = [
    ...lineupDocs.map(item => ({kind: 'formazione', id: item.id, ...item.data()})),
    ...adjustmentDocs.map(item => ({kind: 'punti', id: item.id, ...item.data()}))
  ].sort((a, b) => {
    const date = item => item.createdAt?.toMillis?.() ?? new Date(item.createdAt?.toDate?.() || item.createdAt || 0).getTime();
    return date(b) - date(a);
  });
  if (!entries.length) {
    box.append(el('p', 'game-small', 'Nessuna rettifica storica registrata.'));
    return;
  }
  for (const item of entries) {
    const row = el('div', 'game-event-row');
    const member = state.selectedLeague?.members?.find(person => person.uid === item.uid);
    const title = item.kind === 'punti'
      ? `${member?.displayName || item.uid} · ${item.delta > 0 ? '+' : ''}${item.delta} pt · giornata ${item.roundId}`
      : `${member?.displayName || item.uid} · formazione corretta · giornata ${item.roundId}`;
    row.append(el('strong', '', title), el('p', '', item.reason || 'Motivazione non disponibile'));
    const meta = el('small', '', `Registrata da ${item.createdBy || 'admin'} · ${auditTime(item.createdAt)} · ID ${item.id}`);
    row.append(meta);
    if (officialTabellino(item.sourceUrl)) {
      const link = el('a', '', 'Tabellino ufficiale');
      link.href = item.sourceUrl;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      row.append(link);
    }
    box.append(row);
  }
}
async function loadLeagueLineup(leagueId) {
  const roundId = currentRoundId();
  if (!roundId) {
    $('gameRoundStatus').textContent = 'Nessuna giornata aperta per la formazione.';
    lineupForm.hidden = true;
    return;
  }
  const id = `${roundId}_${state.uid}`;
  const snap = await getDoc(doc(state.db, 'fantasyLeagues', leagueId, 'lineups', id));
  weekStarters.replaceChildren();
  weekCaptain.replaceChildren();
  for (const playerId of state.roster) {
    const player = state.playersById.get(playerId); if (!player) continue;
    const option = document.createElement('option'); option.value = playerId; option.textContent = `${player.name} · ${player.role === 'POR' ? 'Portiere' : 'Movimento'}`;
    option.selected = snap.exists() && snap.data().starterIds.includes(playerId);
    weekStarters.append(option);
  }
  const savedStarters = snap.exists() ? snap.data().starterIds.map(String) : state.lineup.starterIds;
  const savedCaptain = snap.exists() && snap.data().captainId != null ? String(snap.data().captainId) : null;
  const savedValidation = snap.exists() ? validateLineup(savedStarters, savedCaptain, state.roster, state.playersById) : {ok:false};
  const displayedStarters = savedValidation.ok ? savedStarters : state.lineup.starterIds;
  const displayedCaptain = savedValidation.ok ? savedCaptain : state.lineup.captainId;
  for (const option of weekStarters.options) option.selected = displayedStarters.includes(option.value);
  fillCaptainSelect(weekCaptain, displayedStarters, displayedCaptain);
  weekCaptain.disabled = displayedStarters.length !== 5;
  lineupFeedback.textContent = snap.exists() && !savedValidation.ok
    ? 'La formazione salvata contiene un titolare non più in rosa o non è valida. Schiera di nuovo 1 portiere e 4 giocatori di movimento prima del calcio d’inizio.'
    : snap.exists() ? 'La formazione per questa lega e giornata è già salvata; puoi aggiornarla prima del calcio d’inizio.' : 'Seleziona 5 titolari: 1 portiere e 4 giocatori di movimento.';
  lineupForm.hidden = !marketOpen();
  $('gameSubmitLineup').disabled = !marketOpen() || state.roster.length !== 10;
}
async function loadTrades() {
  state.trades = [];
  if (!state.selectedLeague) return;
  const snapshots = state.isAdmin
    ? [await getDocs(collection(state.db, 'fantasyTrades'))]
    : await Promise.all([
      getDocs(query(collection(state.db, 'fantasyTrades'), where('fromUid', '==', state.uid))),
      getDocs(query(collection(state.db, 'fantasyTrades'), where('toUid', '==', state.uid)))
    ]);
  const records = new Map();
  for (const snapshot of snapshots) {
    for (const item of snapshot.docs) {
      const trade = {id: item.id, ...item.data()};
      if (trade.leagueId === state.selectedLeague.id) records.set(item.id, trade);
    }
  }
  state.trades = [...records.values()];
  renderTradeList();
  renderAdminTrades();
}
async function loadAdminEvents() {
  eventList.replaceChildren();
  if (!state.isAdmin || !currentRoundId()) return;
  const events = await getDocs(collection(state.db, 'fantasyRounds', currentRoundId(), 'events'));
  events.docs.forEach(snapshot => {
    const event = snapshot.data();
    const player = state.playersById.get(String(event.playerId));
    const row = el('div', 'game-event-row', `${player?.name || event.playerId} · ${event.type} · ${event.sourceUrl}`);
    eventList.append(row);
  });
  $('finalizeMatchday').hidden = state.activeRound?.status !== 'open';
}
async function loadAdminCorrectionOptions() {
  if (!state.isAdmin) return;
  const leaguesSnap = await getDocs(collection(state.db, 'fantasyLeagues'));
  const options = leaguesSnap.docs.map(item => ({id: item.id, name: item.data().name || item.id}));
  for (const id of ['lineupCorrectionLeague', 'scoreAdjustmentLeague']) {
    const select = $(id);
    const selected = select.value;
    select.replaceChildren(new Option('Scegli una lega', ''));
    for (const league of options) select.add(new Option(league.name, league.id));
    if (options.some(league => league.id === selected)) select.value = selected;
  }
  if (options.length === 1) {
    $('lineupCorrectionLeague').value = options[0].id;
    $('scoreAdjustmentLeague').value = options[0].id;
    await Promise.all([loadCorrectionMembers(), loadAdjustmentMembers()]);
  }
}
async function loadMembersFor(leagueId, select) {
  select.replaceChildren(new Option('Scegli un membro', ''));
  if (!leagueId) return [];
  const cacheKey = leagueId;
  let members = state.adminMembersByLeague.get(cacheKey);
  if (!members) {
    const snap = await getDocs(collection(state.db, 'fantasyLeagues', leagueId, 'members'));
    members = snap.docs.map(item => ({uid: item.id, ...item.data()}));
    state.adminMembersByLeague.set(cacheKey, members);
  }
  for (const member of members) select.add(new Option(member.displayName || member.uid, member.uid));
  return members;
}
async function loadCorrectionMembers() {
  await loadMembersFor($('lineupCorrectionLeague').value, $('lineupCorrectionUid'));
  state.adminCorrectionRoster = [];
  $('lineupCorrectionStarters').replaceChildren();
  $('lineupCorrectionCaptain').replaceChildren(new Option('Scegli prima i titolari', ''));
}
async function loadAdjustmentMembers() {
  await loadMembersFor($('scoreAdjustmentLeague').value, $('scoreAdjustmentUid'));
}
async function loadCorrectionSnapshotOptions() {
  const uid = $('lineupCorrectionUid').value;
  const roundId = String($('lineupCorrectionRound').value || '').trim();
  const starters = $('lineupCorrectionStarters');
  starters.replaceChildren();
  $('lineupCorrectionCaptain').replaceChildren(new Option('Scegli prima i titolari', ''));
  state.adminCorrectionRoster = [];
  if (!uid || !/^\d{1,2}$/.test(roundId)) return;
  const snapshot = await getDoc(doc(state.db, 'fantasyRosters', uid, 'roundSnapshots', roundId));
  if (!snapshot.exists()) {
    $('lineupCorrectionFeedback').textContent = 'Snapshot storico assente: non si può ricostruire la formazione in sicurezza.';
    return;
  }
  const roster = (snapshot.data().playerIds || []).map(String);
  const validRosterSnapshot = validateRoster(roster, state.playersById, playerPrice, {requireComplete: true});
  if (!validRosterSnapshot.ok || snapshot.data().uid !== uid || String(snapshot.data().roundId) !== roundId) {
    $('lineupCorrectionFeedback').textContent = 'Snapshot storico non valido o non coerente con il membro; rettifica bloccata.';
    return;
  }
  state.adminCorrectionRoster = roster;
  for (const playerId of roster) {
    const player = state.playersById.get(playerId);
    if (player) starters.add(new Option(playerLabel(player), playerId));
  }
  $('lineupCorrectionFeedback').textContent = 'Seleziona 5 titolari dallo snapshot storico, poi indica capitano, motivo e tabellino.';
  updateCorrectionCaptainOptions();
}
function updateCorrectionCaptainOptions() {
  const selected = [...$('lineupCorrectionStarters').selectedOptions].map(option => option.value);
  const captain = $('lineupCorrectionCaptain');
  const prior = captain.value;
  captain.replaceChildren(new Option('Scegli il capitano', ''));
  for (const id of selected) {
    const player = state.playersById.get(id);
    if (player) captain.add(new Option(player.name, id));
  }
  if (selected.includes(prior)) captain.value = prior;
}
async function recordLineupCorrection(event) {
  event.preventDefault();
  if (!state.isAdmin) throw new Error('Accesso amministratore non verificato.');
  const leagueId = $('lineupCorrectionLeague').value;
  const uid = $('lineupCorrectionUid').value;
  const roundId = String($('lineupCorrectionRound').value || '').trim();
  const starterIds = [...$('lineupCorrectionStarters').selectedOptions].map(option => option.value);
  const captainId = $('lineupCorrectionCaptain').value;
  const reason = $('lineupCorrectionReason').value.trim();
  const sourceUrl = $('lineupCorrectionSource').value.trim();
  if (!leagueId || !uid || !/^\d{1,2}$/.test(roundId)) throw new Error('Seleziona lega, membro e giornata.');
  const validation = validateLineup(starterIds, captainId, state.adminCorrectionRoster, state.playersById);
  if (!validation.ok) throw new Error(validation.message || 'Formazione corretta non valida rispetto allo snapshot storico.');
  if (reason.length < 10 || reason.length > 500 || !officialTabellino(sourceUrl)) throw new Error('Motivo (10–500 caratteri) e URL del tabellino ufficiale obbligatori.');
  const round = await getDoc(doc(state.db, 'fantasyRounds', roundId));
  if (!round.exists() || round.data().status !== 'closed') throw new Error('La rettifica è consentita solo per una giornata già chiusa.');
  await addDoc(collection(state.db, 'fantasyLeagues', leagueId, 'lineupCorrections'), {
    uid, roundId, starterIds: validation.starters, captainId: validation.captainId,
    reason, sourceUrl, createdBy: state.email, createdAt: serverTimestamp()
  });
  $('lineupCorrectionFeedback').textContent = 'Rettifica formazione registrata in modo append-only; la formazione e i punteggi originali restano invariati.';
  flash('Rettifica storica registrata.');
  if (state.selectedLeague?.id === leagueId) await openLeague(leagueId);
}
async function recordScoreAdjustment(event) {
  event.preventDefault();
  if (!state.isAdmin) throw new Error('Accesso amministratore non verificato.');
  const leagueId = $('scoreAdjustmentLeague').value;
  const uid = $('scoreAdjustmentUid').value;
  const roundId = String($('scoreAdjustmentRound').value || '').trim();
  const delta = Number($('scoreAdjustmentDelta').value);
  const reason = $('scoreAdjustmentReason').value.trim();
  const sourceUrl = $('scoreAdjustmentSource').value.trim();
  if (!leagueId || !uid || !/^\d{1,2}$/.test(roundId)) throw new Error('Seleziona lega, membro e giornata.');
  if (!Number.isInteger(delta) || delta === 0 || Math.abs(delta) > 100) throw new Error('La rettifica deve essere un intero tra −100 e +100, diverso da zero.');
  if (reason.length < 10 || reason.length > 500 || !officialTabellino(sourceUrl)) throw new Error('Motivo (10–500 caratteri) e URL del tabellino ufficiale obbligatori.');
  const round = await getDoc(doc(state.db, 'fantasyRounds', roundId));
  const score = await getDoc(doc(state.db, 'fantasyLeagues', leagueId, 'scores', `${roundId}_${uid}`));
  if (!round.exists() || round.data().status !== 'closed' || !score.exists()) throw new Error('Serve una giornata chiusa e un punteggio originale già esistente.');
  await addDoc(collection(state.db, 'fantasyLeagues', leagueId, 'scoreAdjustments'), {
    uid, roundId, delta, reason, sourceUrl, createdBy: state.email, createdAt: serverTimestamp()
  });
  flash('Rettifica punti registrata separatamente dal punteggio originale.');
  if (state.selectedLeague?.id === leagueId) await openLeague(leagueId);
}
async function refresh() {
  if (!state.uid || !state.db || state.loading) return;
  state.loading = true;
  try {
    await loadCatalog();
    await loadRosterAndLineup();
    await loadActiveRound();
    await loadLeagues();
    await loadAdminEvents();
    if (state.isAdmin) await loadAdminCorrectionOptions();
    adminPanel.hidden = !state.isAdmin;
    verifyEmailButton.hidden = state.isAdmin || state.email.toLowerCase() !== ADMIN_EMAIL;
    setStatus(`Accedi come ${state.displayName || state.email || state.uid}${state.isAdmin ? ' · amministratore verificato' : ''}. Regole ufficiali attive; catalogo consultativo, non aggiornato automaticamente.`);
  } catch (error) {
    setStatus(`Caricamento non riuscito: ${error.message || 'verifica Firebase e riprova.'}`, true);
  } finally {
    state.loading = false;
    renderRoster();
    updateRoundForms();
  }
}
async function saveRoster(nextIds, {initial = false} = {}) {
  const validation = validateRoster(nextIds, state.playersById);
  if (!validation.ok) throw new Error(validation.message);
  const ref = doc(state.db, 'fantasyRosters', state.uid);
  await runTransaction(state.db, async transaction => {
    const current = await transaction.get(ref);
    const nextComplete = nextIds.length === 10;
    if (!current.exists() || !current.data().complete || initial) {
      transaction.set(ref, {playerIds: nextIds, complete: nextComplete, updatedAt: serverTimestamp()});
      return;
    }
    const roundRef = doc(state.db, 'fantasyRounds', 'current');
    const roundSnap = await transaction.get(roundRef);
    if (!roundSnap.exists()) throw new Error('Non c’è una giornata aperta: il mercato è chiuso.');
    const round = roundSnap.data();
    const kickoff = round.kickoffAt?.toDate?.();
    if (round.status !== 'open' || !kickoff || kickoff.getTime() <= Date.now()) throw new Error('Il mercato chiude al primo calcio d’inizio della giornata.');
    const transferRef = doc(state.db, 'fantasyTransfers', state.uid, 'rounds', String(round.roundId));
    const transferSnap = await transaction.get(transferRef);
    const snapshotRef = doc(state.db, 'fantasyRosters', state.uid, 'roundSnapshots', String(round.roundId));
    const rosterSnapshot = await transaction.get(snapshotRef);
    if (rosterSnapshot.exists() && JSON.stringify(rosterSnapshot.data().playerIds) !== JSON.stringify(current.data().playerIds)) {
      throw new Error('Lo snapshot kickoff non coincide con la rosa corrente: aggiorna la formazione prima del cambio.');
    }
    const count = transferSnap.exists() ? Number(transferSnap.data().count || 0) : 0;
    if (count >= 3) throw new Error('Hai già usato i 3 cambi concessi per questa giornata.');
    transaction.set(ref, {playerIds: nextIds, complete: true, updatedAt: serverTimestamp()});
    transaction.set(transferRef, {count: count + 1, updatedAt: serverTimestamp()});
    transaction.set(snapshotRef, {uid: state.uid, roundId: String(round.roundId), playerIds: [...nextIds], updatedAt: serverTimestamp()});
  });
  state.roster = [...nextIds];
  if (state.lineup.starterIds.some(id => !state.roster.includes(id))) {
    state.lineup = {starterIds: [], captainId: null};
    await setDoc(doc(state.db, 'fantasyLineups', state.uid), {starterIds: [], captainId: null, updatedAt: serverTimestamp()});
  }
  await loadActiveRound();
  renderRoster();
}
async function createLeague(event) {
  event.preventDefault();
  const name = String(event.currentTarget.elements.name.value || '').trim();
  if (!name || name.length > 40) return flash('Il nome della lega deve contenere da 1 a 40 caratteri.', true);
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  const code = [...bytes].map(byte => alphabet[byte % alphabet.length]).join('');
  const leagueRef = doc(collection(state.db, 'fantasyLeagues'));
  const inviteRef = doc(state.db, 'fantasyInvites', code);
  const memberRef = doc(state.db, 'fantasyLeagues', leagueRef.id, 'members', state.uid);
  const userLeagueRef = doc(state.db, 'fantasyUserLeagues', state.uid, 'leagues', leagueRef.id);
  const batch = writeBatch(state.db);
  batch.set(leagueRef, {name, ownerUid: state.uid, inviteCode: code, createdAt: serverTimestamp()});
  batch.set(inviteRef, {leagueId: leagueRef.id, createdBy: state.uid, createdAt: serverTimestamp()});
  batch.set(memberRef, {uid: state.uid, displayName: state.displayName || state.email.split('@')[0] || 'Allenatore', inviteCode: code, joinedAt: serverTimestamp()});
  batch.set(userLeagueRef, {leagueId: leagueRef.id, joinedAt: serverTimestamp()});
  await batch.commit();
  event.currentTarget.reset();
  state.selectedLeague = {id: leagueRef.id};
  await loadLeagues();
  await openLeague(leagueRef.id);
  flash(`Lega privata creata. Codice invito: ${code}`);
}
async function joinLeague(event) {
  event.preventDefault();
  const code = String(event.currentTarget.elements.code.value || '').trim().toUpperCase();
  if (!/^[A-HJ-NP-Z2-9]{6,12}$/.test(code)) return flash('Inserisci un codice invito valido.', true);
  const inviteSnap = await getDoc(doc(state.db, 'fantasyInvites', code));
  if (!inviteSnap.exists()) throw new Error('Codice invito non valido.');
  const leagueId = inviteSnap.data().leagueId;
  const existing = await getDoc(doc(state.db, 'fantasyLeagues', leagueId, 'members', state.uid));
  if (!existing.exists()) {
    const batch = writeBatch(state.db);
    batch.set(doc(state.db, 'fantasyLeagues', leagueId, 'members', state.uid), {uid: state.uid, displayName: state.displayName || state.email.split('@')[0] || 'Allenatore', inviteCode: code, joinedAt: serverTimestamp()});
    batch.set(doc(state.db, 'fantasyUserLeagues', state.uid, 'leagues', leagueId), {leagueId, joinedAt: serverTimestamp()});
    await batch.commit();
  }
  const leagueSnap = await getDoc(doc(state.db, 'fantasyLeagues', leagueId));
  if (!leagueSnap.exists()) throw new Error('La lega dell’invito non esiste più.');
  event.currentTarget.reset();
  state.selectedLeague = {id: leagueId};
  await loadLeagues();
  await openLeague(leagueId);
  flash(existing.exists() ? 'Sei già membro di questa lega.' : `Sei entrato in ${leagueSnap.data().name}.`);
}
async function saveWeekLineup(event) {
  event.preventDefault();
  const starterIds = [...weekStarters.selectedOptions].map(option => option.value);
  const captainId = weekCaptain.value;
  const valid = validateLineup(starterIds, captainId, state.roster, state.playersById);
  if (!valid.ok) throw new Error(valid.message);
  if (!marketOpen()) throw new Error('La formazione può essere inviata solo prima del primo calcio d’inizio.');
  const roundId = currentRoundId();
  const id = `${roundId}_${state.uid}`;
  const batch = writeBatch(state.db);
  batch.set(doc(state.db, 'fantasyRosters', state.uid, 'roundSnapshots', roundId), {
    uid: state.uid, roundId, playerIds: [...state.roster], updatedAt: serverTimestamp()
  });
  batch.set(doc(state.db, 'fantasyLeagues', state.selectedLeague.id, 'lineups', id), {
    uid: state.uid, roundId, starterIds: valid.starters, captainId: valid.captainId, updatedAt: serverTimestamp()
  });
  await batch.commit();
  state.lineup = {starterIds: valid.starters, captainId: valid.captainId};
  lineupFeedback.textContent = 'Formazione inviata per questa lega e giornata.';
  flash('Formazione di giornata salvata.');
}
async function makeTrade(event) {
  event.preventDefault();
  const fromPlayerId = tradeGive.value;
  const toPlayerId = tradeReceive.value;
  const toUid = tradeRecipient.value;
  if (!state.selectedLeague || !marketOpen()) throw new Error('Gli scambi si possono proporre prima del primo calcio d’inizio.');
  if (!toUid || !fromPlayerId || !toPlayerId || fromPlayerId === toPlayerId) throw new Error('Completa tutti i campi dello scambio.');
  if (!state.roster.includes(fromPlayerId)) throw new Error('Il giocatore offerto non è nella tua rosa.');
  const player = state.playersById.get(toPlayerId);
  if (!player) throw new Error('Il giocatore richiesto non è nel catalogo.');
  await addDoc(collection(state.db, 'fantasyTrades'), {
    leagueId: state.selectedLeague.id, fromUid: state.uid, toUid, fromPlayerId, toPlayerId,
    status: 'pending', createdAt: serverTimestamp(), roundId: currentRoundId()
  });
  tradeForm.reset();
  await loadTrades();
  flash('Proposta inviata. È valida solo se il destinatario accetta prima del calcio d’inizio.');
}
async function acceptTrade(tradeId) {
  const ref = doc(state.db, 'fantasyTrades', tradeId);
  await runTransaction(state.db, async transaction => {
    const tradeSnap = await transaction.get(ref);
    if (!tradeSnap.exists()) throw new Error('La proposta non esiste più.');
    const trade = tradeSnap.data();
    if (trade.status !== 'pending' || trade.toUid !== state.uid) throw new Error('Solo il destinatario può accettare una proposta in attesa.');
    if (!marketOpen()) throw new Error('La proposta è scaduta: il mercato è chiuso.');
    const rosterSnap = await transaction.get(doc(state.db, 'fantasyRosters', state.uid));
    if (!rosterSnap.exists() || !rosterSnap.data().playerIds.includes(trade.toPlayerId)) throw new Error('Il giocatore richiesto non è nella tua rosa.');
    transaction.update(ref, {status: 'accepted', acceptedBy: state.uid, acceptedAt: serverTimestamp()});
  });
  await loadTrades();
  flash('Entrambi hanno accettato la proposta; ora l’amministratore può completare il trasferimento atomico.');
}
async function settleTrade(tradeId) {
  if (!state.isAdmin || !marketOpen()) throw new Error('La convalida amministrativa è disponibile solo prima del calcio d’inizio.');
  const tradeRef = doc(state.db, 'fantasyTrades', tradeId);
  await runTransaction(state.db, async transaction => {
    const tradeSnap = await transaction.get(tradeRef);
    if (!tradeSnap.exists() || tradeSnap.data().status !== 'accepted') throw new Error('Lo scambio non è stato accettato da entrambe le parti.');
    const trade = tradeSnap.data();
    if (!marketOpen() || String(trade.roundId) !== currentRoundId()) throw new Error('Il mercato o la giornata non corrispondono più.');
    const fromRef = doc(state.db, 'fantasyRosters', trade.fromUid);
    const toRef = doc(state.db, 'fantasyRosters', trade.toUid);
    const roundRef = doc(state.db, 'fantasyRounds', 'current');
    const fromTransferRef = doc(state.db, 'fantasyTransfers', trade.fromUid, 'rounds', currentRoundId());
    const toTransferRef = doc(state.db, 'fantasyTransfers', trade.toUid, 'rounds', currentRoundId());
    const fromSnapshotRef = doc(state.db, 'fantasyRosters', trade.fromUid, 'roundSnapshots', currentRoundId());
    const toSnapshotRef = doc(state.db, 'fantasyRosters', trade.toUid, 'roundSnapshots', currentRoundId());
    const [fromSnap, toSnap, roundSnap, fromCountSnap, toCountSnap, fromRosterSnapshot, toRosterSnapshot] = await Promise.all([
      transaction.get(fromRef), transaction.get(toRef), transaction.get(roundRef), transaction.get(fromTransferRef), transaction.get(toTransferRef),
      transaction.get(fromSnapshotRef), transaction.get(toSnapshotRef)
    ]);
    if (!fromSnap.exists() || !toSnap.exists() || !roundSnap.exists()) throw new Error('Manca una rosa o la giornata attiva.');
    const fromIds = fromSnap.data().playerIds.map(String);
    const toIds = toSnap.data().playerIds.map(String);
    if ((fromRosterSnapshot.exists() && JSON.stringify(fromRosterSnapshot.data().playerIds) !== JSON.stringify(fromIds))
      || (toRosterSnapshot.exists() && JSON.stringify(toRosterSnapshot.data().playerIds) !== JSON.stringify(toIds))) {
      throw new Error('Snapshot kickoff incoerente con una delle rose: aggiorna la formazione prima dello scambio.');
    }
    if (!fromIds.includes(trade.fromPlayerId) || !toIds.includes(trade.toPlayerId)) throw new Error('Le rose sono cambiate: non posso completare lo scambio.');
    const nextFrom = fromIds.filter(id => id !== trade.fromPlayerId).concat(trade.toPlayerId);
    const nextTo = toIds.filter(id => id !== trade.toPlayerId).concat(trade.fromPlayerId);
    const fromValidation = validateRoster(nextFrom, state.playersById, playerPrice, {requireComplete: true});
    const toValidation = validateRoster(nextTo, state.playersById, playerPrice, {requireComplete: true});
    if (!fromValidation.ok || !toValidation.ok) throw new Error(`Scambio non valido: ${!fromValidation.ok ? fromValidation.message : toValidation.message}`);
    const fromCount = fromCountSnap.exists() ? Number(fromCountSnap.data().count || 0) : 0;
    const toCount = toCountSnap.exists() ? Number(toCountSnap.data().count || 0) : 0;
    if (fromCount >= 3 || toCount >= 3) throw new Error('Uno dei due allenatori ha già usato i 3 cambi della giornata.');
    transaction.update(fromRef, {playerIds: nextFrom, complete: true, lastTradeId: tradeId, updatedAt: serverTimestamp()});
    transaction.update(toRef, {playerIds: nextTo, complete: true, lastTradeId: tradeId, updatedAt: serverTimestamp()});
    transaction.set(fromTransferRef, {count: fromCount + 1, updatedAt: serverTimestamp()});
    transaction.set(toTransferRef, {count: toCount + 1, updatedAt: serverTimestamp()});
    transaction.set(fromSnapshotRef, {uid: trade.fromUid, roundId: currentRoundId(), playerIds: nextFrom, updatedAt: serverTimestamp()});
    transaction.set(toSnapshotRef, {uid: trade.toUid, roundId: currentRoundId(), playerIds: nextTo, updatedAt: serverTimestamp()});
    transaction.update(tradeRef, {status: 'settled', settledBy: state.email, settledAt: serverTimestamp()});
  });
  await loadRosterAndLineup();
  await loadActiveRound();
  await loadTrades();
  flash('Scambio completato in modo atomico per entrambe le rose.');
}
function officialTabellino(url) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && parsed.hostname === 'divisionecalcioa5.it' && parsed.pathname.startsWith('/partita/');
  } catch { return false; }
}
async function openRound(event) {
  event.preventDefault();
  if (!state.isAdmin) throw new Error('Accesso amministratore non verificato.');
  const form = event.currentTarget;
  const roundId = String(form.elements.round.value).trim();
  const kickoff = new Date(form.elements.kickoff.value);
  if (!/^\d{1,2}$/.test(roundId) || Number(roundId) < 1 || !Number.isFinite(kickoff.getTime()) || kickoff.getTime() <= Date.now()) throw new Error('Inserisci una giornata valida e un primo calcio d’inizio futuro.');
  const kickoffAt = Timestamp.fromDate(kickoff);
  const roundRef = doc(state.db, 'fantasyRounds', roundId);
  const currentRef = doc(state.db, 'fantasyRounds', 'current');
  await runTransaction(state.db, async transaction => {
    const currentSnap = await transaction.get(currentRef);
    const roundSnap = await transaction.get(roundRef);
    if (currentSnap.exists()) {
      const previous = currentSnap.data();
      if (previous.status !== 'closed') {
        throw new Error('Prima di aprire una nuova giornata, chiudi quella precedente.');
      }
    }
    if (roundSnap.exists()) throw new Error(`La giornata ${roundId} esiste già e non può essere sovrascritta.`);
    const data = {roundId, kickoffAt, status: 'open', adminEmail: state.email, scoringComplete: false, updatedAt: serverTimestamp()};
    transaction.set(roundRef, {...data, createdAt: serverTimestamp()});
    transaction.set(currentRef, data);
  });
  state.activeRound = {roundId, kickoffAt, status: 'open', adminEmail: state.email, scoringComplete: false};
  adminStatus.textContent = `Giornata ${roundId} aperta fino al primo calcio d’inizio: ${kickoff.toLocaleString('it-IT')}.`;
  form.reset();
  await loadActiveRound();
  await loadAdminEvents();
  if (state.selectedLeague) await openLeague(state.selectedLeague.id);
}
async function addOfficialEvent(event) {
  event.preventDefault();
  if (!state.isAdmin || !currentRoundId() || state.activeRound?.status !== 'open') throw new Error('Apri una giornata prima di inserire eventi.');
  const form = event.currentTarget;
  const playerId = form.elements.playerId.value;
  const type = form.elements.type.value;
  const sourceUrl = form.elements.sourceUrl.value.trim();
  if (!state.playersById.has(playerId)) throw new Error('Scegli un calciatore presente nel catalogo.');
  if (!['goal', 'ownGoal', 'yellow', 'red'].includes(type)) throw new Error('Evento non previsto dal regolamento.');
  if (!officialTabellino(sourceUrl)) throw new Error('La fonte deve essere un tabellino https://divisionecalcioa5.it/partita/.');
  await addDoc(collection(state.db, 'fantasyRounds', currentRoundId(), 'events'), {
    playerId, type, sourceUrl, createdBy: state.email, createdAt: serverTimestamp()
  });
  form.elements.type.value = 'goal';
  form.elements.sourceUrl.value = '';
  adminStatus.textContent = 'Evento aggiunto: la convalida richiede il controllo manuale del tabellino ufficiale.';
  await loadAdminEvents();
}
async function closeRound() {
  if (!state.isAdmin || !currentRoundId()) throw new Error('Non c’è una giornata da convalidare.');
  const kickoff = roundKickoff();
  if (!kickoff || !Number.isFinite(kickoff.getTime()) || kickoff.getTime() > Date.now()) {
    throw new Error('La giornata può essere chiusa solo dopo il primo calcio d’inizio.');
  }
  const roundRef = doc(state.db, 'fantasyRounds', currentRoundId());
  const currentRef = doc(state.db, 'fantasyRounds', 'current');
  const batch = writeBatch(state.db);
  batch.update(roundRef, {status: 'closed', closedBy: state.email, closedAt: serverTimestamp()});
  batch.update(currentRef, {status: 'closed', closedBy: state.email, closedAt: serverTimestamp()});
  await batch.commit();
  state.activeRound.status = 'closed';
  adminStatus.textContent = `Giornata ${currentRoundId()} convalidata e chiusa.`;
  await loadActiveRound();
  await loadAdminEvents();
  if (state.selectedLeague) await openLeague(state.selectedLeague.id);
}
async function calculateAllScores() {
  if (!state.isAdmin) throw new Error('Accesso amministratore non verificato.');
  const roundId = String($('scoreRoundId').value || currentRoundId() || '').trim();
  if (!/^\d{1,2}$/.test(roundId) || Number(roundId) < 1) throw new Error('Indica il numero della giornata da conteggiare.');
  const selectedRound = await getDoc(doc(state.db, 'fantasyRounds', roundId));
  if (!selectedRound.exists() || selectedRound.data().status !== 'closed') throw new Error('La giornata selezionata deve essere già convalidata e chiusa.');
  const eventsSnap = await getDocs(collection(state.db, 'fantasyRounds', roundId, 'events'));
  const events = eventsSnap.docs.map(item => item.data()).filter(event => officialTabellino(event.sourceUrl));
  const leaguesSnap = await getDocs(collection(state.db, 'fantasyLeagues'));
  let written = 0, invalidLineups = 0, preservedScores = 0;
  for (const leagueDoc of leaguesSnap.docs) {
    const members = await getDocs(collection(state.db, 'fantasyLeagues', leagueDoc.id, 'members'));
    const correctionDocs = await getDocs(collection(state.db, 'fantasyLeagues', leagueDoc.id, 'lineupCorrections'));
    const correctionsByUid = new Map();
    for (const correctionDoc of correctionDocs.docs) {
      const correction = correctionDoc.data();
      if (String(correction.roundId) !== roundId) continue;
      const millis = correction.createdAt?.toMillis?.() ?? new Date(correction.createdAt?.toDate?.() || correction.createdAt || 0).getTime();
      const prior = correctionsByUid.get(correction.uid);
      if (!prior || millis > prior.millis || (millis === prior.millis && correctionDoc.id > prior.id)) {
        correctionsByUid.set(correction.uid, {id: correctionDoc.id, millis, data: correction});
      }
    }
    let batch = writeBatch(state.db);
    let inBatch = 0;
    for (const member of members.docs) {
      const lineupId = `${roundId}_${member.id}`;
      const lineupSnap = await getDoc(doc(state.db, 'fantasyLeagues', leagueDoc.id, 'lineups', lineupId));
      const correction = correctionsByUid.get(member.id)?.data;
      if (!lineupSnap.exists() && !correction) continue;
      const lineup = correction || lineupSnap.data();
      const scoreRef = doc(state.db, 'fantasyLeagues', leagueDoc.id, 'scores', `${roundId}_${member.id}`);
      const existingScore = await getDoc(scoreRef);
      if (existingScore.exists()) { preservedScores++; continue; }
      const snapshotSnap = await getDoc(doc(state.db, 'fantasyRosters', member.id, 'roundSnapshots', roundId));
      if (!snapshotSnap.exists()) {
        invalidLineups++;
        continue;
      }
      const kickoffSnapshot = snapshotSnap.data();
      const exactSnapshotKeys = ['playerIds', 'roundId', 'uid', 'updatedAt'];
      const actualSnapshotKeys = Object.keys(kickoffSnapshot).sort();
      const snapshotRoster = validateRoster(kickoffSnapshot.playerIds, state.playersById, playerPrice, {requireComplete: true});
      if (kickoffSnapshot.uid !== member.id
        || String(kickoffSnapshot.roundId) !== roundId
        || actualSnapshotKeys.length !== exactSnapshotKeys.length
        || actualSnapshotKeys.some((key, index) => key !== exactSnapshotKeys[index])
        || !kickoffSnapshot.updatedAt?.toDate
        || !snapshotRoster.ok
        || lineup.uid !== member.id
        || String(lineup.roundId) !== roundId
        || !validateLineup(lineup.starterIds, lineup.captainId, kickoffSnapshot.playerIds, state.playersById).ok) {
        invalidLineups++;
        continue;
      }
      const scored = scoreLineup(events, lineup.starterIds, lineup.captainId);
      const byPlayer = Object.fromEntries(scored.byPlayer);
      batch.set(scoreRef, {
        uid: member.id, roundId, points: scored.points, byPlayer, eventCount: events.length,
        calculatedBy: state.email, updatedAt: serverTimestamp()
      });
      written++;
      inBatch++;
      if (inBatch === 400) { await batch.commit(); batch = writeBatch(state.db); inBatch = 0; }
    }
    if (inBatch) await batch.commit();
  }
  if (invalidLineups === 0) {
    const roundRef = doc(state.db, 'fantasyRounds', roundId);
    const currentRef = doc(state.db, 'fantasyRounds', 'current');
    await runTransaction(state.db, async transaction => {
      const [roundSnap, currentSnap] = await Promise.all([transaction.get(roundRef), transaction.get(currentRef)]);
      if (!roundSnap.exists() || roundSnap.data().status !== 'closed') {
        throw new Error('La giornata selezionata non è più chiusa; il completamento non è stato registrato.');
      }
      transaction.update(roundRef, {scoringComplete: true, updatedAt: serverTimestamp()});
      if (currentSnap.exists() && currentSnap.data().status === 'closed' && String(currentSnap.data().roundId) === roundId) {
        transaction.update(currentRef, {scoringComplete: true, updatedAt: serverTimestamp()});
      }
    });
  }
  adminStatus.textContent = `Giornata ${roundId}. Nuovi punteggi: ${written}. Formazioni non valide saltate: ${invalidLineups}. Punteggi già presenti conservati senza modifiche: ${preservedScores}. Eventi ufficiali convalidati: ${events.length}.${invalidLineups === 0 ? ' Conteggio completato.' : ' Conteggio incompleto: le formazioni non valide richiedono una verifica amministrativa.'}`;
  if (state.selectedLeague) await openLeague(state.selectedLeague.id);
}
async function sendVerification() {
  window.dispatchEvent(new CustomEvent('futsal-request-email-verification'));
}
function runAction(promise) {
  promise.catch(error => {
    const message = error?.message || 'Operazione non riuscita. Verifica la connessione e riprova.';
    setStatus(message, true);
    flash(message, true);
  });
}

searchBox.addEventListener('input', () => {renderLimit = 30; renderPlayerPicker();});
teamFilter.addEventListener('change', () => {renderLimit = 30; renderPlayerPicker();});
moreButton.addEventListener('click', () => {renderLimit += 30; renderPlayerPicker();});
playerGrid.addEventListener('click', event => {
  const button = event.target.closest('[data-add-roster-player]');
  if (!button || state.loading) return;
  const id = button.dataset.addRosterPlayer;
  if (state.roster.length === 10) {
    swapIn.value = id;
    $('gameConfirmSwap').disabled = !marketOpen() || state.transferCount >= 3;
    return;
  }
  const result = validateRoster([...state.roster, id], state.playersById);
  if (!result.ok) return flash(result.message, true);
  state.loading = true;
  runAction(saveRoster([...state.roster, id]).then(() => flash('Calciatore aggiunto alla rosa.')).finally(() => {state.loading = false; renderRoster();}));
});
rosterList.addEventListener('click', event => {
  const button = event.target.closest('[data-remove-roster-player]');
  if (!button || state.loading || state.roster.length === 10) return;
  const next = state.roster.filter(id => id !== button.dataset.removeRosterPlayer);
  state.loading = true;
  runAction(saveRoster(next).then(() => flash('Calciatore rimosso dalla rosa.')).finally(() => {state.loading = false; renderRoster();}));
});
captainSelect.addEventListener('change', () => { state.lineup.captainId = captainSelect.value || null; saveFormationButton.disabled = state.lineup.starterIds.length !== 5 || !state.lineup.captainId; });
saveFormationButton.addEventListener('click', () => {
  const checked = [...startersBox.querySelectorAll('input:checked')].map(item => item.value);
  const result = validateLineup(checked, captainSelect.value, state.roster, state.playersById);
  if (!result.ok) return flash(result.message, true);
  state.loading = true;
  runAction(setDoc(doc(state.db, 'fantasyLineups', state.uid), {starterIds: result.starters, captainId: result.captainId, updatedAt: serverTimestamp()})
    .then(() => {state.lineup = {starterIds: result.starters, captainId: result.captainId}; formationStatus.textContent = 'Formazione personale salvata.'; flash('Formazione personale salvata.');})
    .finally(() => {state.loading = false; renderRoster();}));
});
swapIn.addEventListener('change', () => { $('gameConfirmSwap').disabled = !marketOpen() || state.transferCount >= 3 || !swapIn.value || state.loading; });
$('gameConfirmSwap').addEventListener('click', () => {
  const outgoing = swapOut.value; const incoming = swapIn.value;
  if (!incoming || !outgoing) return;
  const next = state.roster.filter(id => id !== outgoing).concat(incoming);
  const result = validateRoster(next, state.playersById, playerPrice, {requireComplete: true});
  if (!result.ok) return flash(result.message, true);
  state.loading = true;
  runAction(saveRoster(next).then(() => {
    swapStatus.textContent = 'Sostituzione salvata.';
    flash('Sostituzione completata.');
    swapIn.value = '';
  }).finally(() => {state.loading = false; renderRoster();}));
});
$('createLeagueForm').addEventListener('submit', event => runAction(createLeague(event)));
$('joinLeagueForm').addEventListener('submit', event => runAction(joinLeague(event)));
leagueList.addEventListener('click', event => {
  const button = event.target.closest('[data-open-league]');
  if (button) runAction(openLeague(button.dataset.openLeague));
});
$('copyLeagueInvite').addEventListener('click', async () => {
  if (!state.selectedLeague) return;
  try { await navigator.clipboard.writeText(state.selectedLeague.inviteCode); flash('Codice invito copiato.'); }
  catch { flash(`Codice invito: ${state.selectedLeague.inviteCode}`); }
});
weekStarters.addEventListener('change', () => {
  const selected = [...weekStarters.selectedOptions].map(option => option.value);
  if (selected.length > 5) {weekStarters.options[weekStarters.selectedIndex].selected = false; return flash('Puoi selezionare esattamente 5 titolari.', true);}
  const result = validateLineup(selected, null, state.roster, state.playersById);
  fillCaptainSelect(weekCaptain, selected, weekCaptain.value);
  weekCaptain.disabled = !result.ok;
});
lineupForm.addEventListener('submit', event => runAction(saveWeekLineup(event)));
tradeForm.addEventListener('submit', event => runAction(makeTrade(event)));
[tradeRecipient, tradeGive, tradeReceive].forEach(select => select.addEventListener('change', () => {
  $('gameCreateTrade').disabled = !state.selectedLeague || !marketOpen() || !tradeRecipient.value || !tradeGive.value || !tradeReceive.value;
}));
tradeList.addEventListener('click', event => {
  const button = event.target.closest('[data-accept-trade]');
  if (button) runAction(acceptTrade(button.dataset.acceptTrade));
});
adminTrades.addEventListener('click', event => {
  const button = event.target.closest('[data-settle-trade]');
  if (button) runAction(settleTrade(button.dataset.settleTrade));
});
$('gameRoundAdminForm').addEventListener('submit', event => runAction(openRound(event)));
eventForm.addEventListener('submit', event => runAction(addOfficialEvent(event)));
$('finalizeMatchday').addEventListener('click', () => runAction(closeRound()));
$('calculateScores').addEventListener('click', () => runAction(calculateAllScores()));
lineupCorrectionForm.addEventListener('submit', event => runAction(recordLineupCorrection(event)));
scoreAdjustmentForm.addEventListener('submit', event => runAction(recordScoreAdjustment(event)));
$('lineupCorrectionLeague').addEventListener('change', () => runAction(loadCorrectionMembers()));
$('lineupCorrectionUid').addEventListener('change', () => runAction(loadCorrectionSnapshotOptions()));
$('lineupCorrectionRound').addEventListener('change', () => runAction(loadCorrectionSnapshotOptions()));
$('lineupCorrectionStarters').addEventListener('change', updateCorrectionCaptainOptions);
$('scoreAdjustmentLeague').addEventListener('change', () => runAction(loadAdjustmentMembers()));
verifyEmailButton.addEventListener('click', sendVerification);
$('gameLoginLink').addEventListener('click', () => $('loginForm').scrollIntoView({behavior: 'smooth', block: 'center'}));
$('gameMore').hidden = true;
$('gameUserPanel').hidden = true;
$('gameAdminPanel').hidden = true;
window.addEventListener('futsal-auth-state', event => {
  const detail = event.detail || {};
  const changed = state.uid !== detail.uid;
  state.uid = detail.uid || null;
  state.db = detail.db || null;
  state.email = detail.email || '';
  state.displayName = detail.displayName || '';
  state.emailVerified = detail.emailVerified === true;
  state.isAdmin = state.email.toLowerCase() === ADMIN_EMAIL && state.emailVerified;
  userPanel.hidden = !state.uid;
  gameLoginLink.hidden = Boolean(state.uid);
  verifyEmailButton.hidden = state.email.toLowerCase() !== ADMIN_EMAIL || state.emailVerified;
  adminPanel.hidden = !state.isAdmin;
  if (!state.uid) {
    state.roster = []; state.leagues = []; state.selectedLeague = null; state.activeRound = null;
    leagueDetail.hidden = true;
    setStatus('Accedi per creare una squadra fantasy e partecipare alle leghe private.');
    return;
  }
  setStatus('Caricamento della squadra fantasy e delle leghe…');
  if (changed) {
    state.catalogLoaded = false;
    state.selectedLeague = null;
  }
  runAction(refresh());
});
