import officialGoals from './official-goals-2025-26.json' with {type: 'json'};
import {
  Timestamp, addDoc, collection, doc, getDoc, getDocs, query, runTransaction,
  serverTimestamp, setDoc, where, writeBatch
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';
import {
  RULES, computeStandings, isGoalkeeper, officialGoalsFor, playerPrice,
  rosterSummary, scoreLineup, validateLineup, validateOfficialTabellinoUrl,
  validateRoster, validateTrade
} from './game-rules.js';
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
const normalize = text => String(text || '').trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

const state = {
  uid: null, email: '', displayName: '', emailVerified: false, db: null, isAdmin: false,
  players: [], playersById: new Map(), teams: [],
  roster: [], rosterComplete: false, draftRoster: [], confirmClearDraft: false,
  lineup: {starterIds: [], captainId: null},
  leagues: [], selectedLeague: null, activeRound: null, transferCount: 0, trades: [],
  adminCorrectionRoster: [], adminMembersByLeague: new Map(),
  loading: false, catalogLoaded: false
};

const gameStatus = $('gameAccountStatus');
const gameLoginLink = $('gameLoginLink');
const verifyEmailButton = $('verifyEmailButton');
const userPanel = $('gameUserPanel');
const rosterStateBadge = $('gameRosterStateBadge');
const budgetLabel = $('gameBudget');
const rosterSummaryBox = $('gameRosterSummary');
const rosterChecklist = $('gameRosterChecklist');
const rosterList = $('gameRosterList');
const draftReviewPanel = $('gameDraftReview');
const draftReviewList = $('gameDraftReviewList');
const draftClubBreakdown = $('gameDraftClubBreakdown');
const draftReviewStatus = $('gameDraftReviewStatus');
const commitRosterButton = $('gameCommitOfficialRoster');
const clearDraftButton = $('gameClearDraft');
const clearDraftConfirm = $('gameClearDraftConfirm');
const confirmClearDraftYes = $('gameConfirmClearDraftYes');
const confirmClearDraftNo = $('gameConfirmClearDraftNo');
const playerGrid = $('gamePlayerGrid');
const searchBox = $('gameSearch');
const teamFilter = $('gameTeamFilter');
const roleFilter = $('gameRoleFilter');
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
const swapPreview = $('gameSwapPreview');
const swapStatus = $('gameSwapStatus');
let renderLimit = 30;

function activeDraftIds() {
  return state.rosterComplete ? state.roster : state.draftRoster;
}
function setStatus(message, error = false) {
  gameStatus.textContent = message;
  gameStatus.dataset.error = String(error);
}
function currentRoundId() {
  return state.activeRound?.roundId ? String(state.activeRound.roundId) : null;
}
function roundKickoff() {
  const value = state.activeRound?.kickoffAt;
  return value?.toDate ? value.toDate() : value ? new Date(value) : null;
}
function marketOpen() {
  return state.activeRound?.status === 'open' && roundKickoff() instanceof Date && roundKickoff().getTime() > Date.now();
}
function roleLabel(player) {
  return isGoalkeeper(player) ? 'POR' : 'MOV';
}
function roleLongLabel(player) {
  return isGoalkeeper(player) ? 'Portiere' : 'Movimento';
}
function playerGoalsText(player) {
  const goals = officialGoalsFor(player.id);
  return goals === null ? 'gol 25/26 n.d. (5 cr)' : `${goals} gol 25/26`;
}
function playerLabel(player) {
  return `${player.name} · ${player.teamName} (${roleLabel(player)}, ${playerPrice(player)} cr)`;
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
  flash.timer = window.setTimeout(() => toast.classList.remove('show'), 3600);
}
function makeCheckPill(label, value, ok, warn = false) {
  const item = el('div', `game-check-pill${ok ? ' is-ok' : warn ? ' is-warn' : ''}`);
  item.append(el('small', '', label), el('strong', '', value));
  return item;
}
function describeRoster(ids = activeDraftIds()) {
  const validation = validateRoster(ids, state.playersById, playerPrice, {requireComplete: false});
  const completeValidation = validateRoster(ids, state.playersById, playerPrice, {requireComplete: true});
  const summary = rosterSummary(ids, state.playersById, playerPrice);
  const progress = `${ids.length} / ${RULES.rosterSize}`;
  budgetLabel.textContent = `${summary.spent} / ${RULES.budget} cr`;
  $('gameRosterProgress').textContent = progress;

  if (rosterStateBadge) {
    rosterStateBadge.textContent = state.rosterComplete ? 'Rosa ufficiale salvata' : 'Bozza non ancora salvata';
    rosterStateBadge.classList.toggle('is-official', state.rosterComplete);
  }

  if (rosterChecklist) {
    rosterChecklist.replaceChildren(
      makeCheckPill('Giocatori', `${ids.length}/${RULES.rosterSize}`, ids.length === RULES.rosterSize),
      makeCheckPill('Portieri', `${summary.goalkeepers}/${RULES.goalkeepers}`, summary.goalkeepers === RULES.goalkeepers, summary.goalkeepers > RULES.goalkeepers),
      makeCheckPill('Movimento', `${summary.fieldPlayers}/${RULES.fieldPlayers}`, summary.fieldPlayers === RULES.fieldPlayers, summary.fieldPlayers > RULES.fieldPlayers),
      makeCheckPill('Budget', `${summary.spent}/${RULES.budget} cr`, summary.spent <= RULES.budget && summary.remaining >= 0, summary.spent > RULES.budget),
      makeCheckPill('Club max 3', summary.clubLimitViolations.length ? `${summary.clubLimitViolations[0].count}/3` : 'OK', summary.clubLimitViolations.length === 0, summary.clubLimitViolations.length > 0)
    );
  }

  if (state.rosterComplete) {
    rosterSummaryBox.textContent = completeValidation.ok
      ? `Rosa ufficiale salvata · ${summary.goalkeepers} POR, ${summary.fieldPlayers} MOV · ${summary.spent} cr spesi (${summary.remaining} residui). Per modifiche usa Mercato o Scambi bilaterali prima del primo calcio d’inizio.`
      : `Rosa ufficiale da verificare: ${completeValidation.message}`;
  } else {
    rosterSummaryBox.textContent = completeValidation.ok
      ? `Bozza completa e valida (${summary.spent}/${RULES.budget} cr). Controlla il riepilogo qui sotto e conferma per salvarla in modo atomico come rosa ufficiale.`
      : `${ids.length}/${RULES.rosterSize} in bozza · ${summary.remaining >= 0 ? `${summary.remaining} cr residui` : `${Math.abs(summary.remaining)} cr oltre il budget`} · ${validation.ok ? completeValidation.message : validation.message}`;
  }

  return {summary, validation, completeValidation, valid: validation.ok, complete: completeValidation.ok};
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
function renderDraftReview(summary, completeValidation) {
  if (!draftReviewPanel) return;
  draftReviewPanel.hidden = state.rosterComplete;
  if (state.rosterComplete) return;

  const selected = state.draftRoster.map(id => state.playersById.get(id)).filter(Boolean);
  const sorted = [...selected].sort((a, b) => {
    const roleDiff = Number(isGoalkeeper(b)) - Number(isGoalkeeper(a));
    if (roleDiff !== 0) return roleDiff;
    return a.teamName.localeCompare(b.teamName, 'it') || a.name.localeCompare(b.name, 'it');
  });

  draftReviewList.replaceChildren();
  if (!sorted.length) {
    draftReviewList.append(el('p', 'catalog-empty', 'Aggiungi 2 portieri e 8 giocatori di movimento dal catalogo qui sopra per preparare il riepilogo.'));
  } else {
    for (const player of sorted) {
      const row = el('div', 'game-review-row');
      const left = el('div', 'game-review-info');
      left.append(
        el('b', '', player.name),
        el('small', '', `${roleLongLabel(player)} · ${player.teamName} · ${playerGoalsText(player)}`)
      );
      row.append(left, el('span', 'price', `${playerPrice(player)} cr`));
      draftReviewList.append(row);
    }
  }

  draftClubBreakdown.replaceChildren();
  const clubs = [...summary.clubs.entries()]
    .map(([teamId, count]) => ({teamId, teamName: summary.clubNames.get(teamId) || teamId, count}))
    .sort((a, b) => b.count - a.count || a.teamName.localeCompare(b.teamName, 'it'));
  for (const club of clubs) {
    const badge = el('span', `game-club-chip${club.count > RULES.maxPerClub ? ' is-warn' : ''}`, `${club.teamName}: ${club.count}/${RULES.maxPerClub}`);
    draftClubBreakdown.append(badge);
  }

  commitRosterButton.disabled = state.loading || !completeValidation.ok;
  clearDraftButton.disabled = state.loading || state.draftRoster.length === 0;
  clearDraftConfirm.hidden = !state.confirmClearDraft;
  draftReviewStatus.textContent = completeValidation.ok
    ? `Tutto pronto: ${RULES.rosterSize} giocatori, ${RULES.goalkeepers} POR, ${RULES.fieldPlayers} MOV, max ${RULES.maxPerClub} per club e ${summary.spent}/${RULES.budget} crediti. Il salvataggio è atomico.`
    : completeValidation.message;
}
function renderRoster() {
  const ids = activeDraftIds();
  const {summary, completeValidation} = describeRoster(ids);
  rosterList.replaceChildren();
  const players = ids.map(id => state.playersById.get(id)).filter(Boolean);
  players.sort((a, b) => Number(isGoalkeeper(b)) - Number(isGoalkeeper(a)) || a.name.localeCompare(b.name, 'it'));

  for (const player of players) {
    const row = el('div', 'game-roster-row');
    const info = el('span');
    info.append(
      el('b', '', player.name),
      el('small', '', `${player.teamName} · ${roleLongLabel(player)} · ${playerPrice(player)} cr · ${playerGoalsText(player)}`)
    );
    const button = el('button', '', state.rosterComplete ? 'Ufficiale' : 'Togli');
    button.type = 'button';
    button.dataset.removeRosterPlayer = player.id;
    button.disabled = state.loading || state.rosterComplete;
    row.append(info, button);
    rosterList.append(row);
  }
  if (!players.length) {
    rosterList.append(el('p', 'catalog-empty', state.rosterComplete
      ? 'Rosa ufficiale non disponibile.'
      : 'La bozza è vuota. Scegli 2 portieri e 8 giocatori di movimento dal catalogo giocatori qui sotto. I preferiti del catalogo non vengono importati automaticamente.'));
  }

  renderDraftReview(summary, completeValidation);
  renderPlayerPicker();
  renderFormationControls();
  renderSwapControls();
  renderTradeChoices();
}
function renderPlayerPicker() {
  const queryText = normalize(searchBox.value);
  const club = teamFilter.value;
  const role = roleFilter ? roleFilter.value : '';
  const ids = activeDraftIds();
  const visible = state.players.filter(player => {
    if (club && player.teamId !== club) return false;
    if (role === 'POR' && !isGoalkeeper(player)) return false;
    if (role === 'MOV' && isGoalkeeper(player)) return false;
    if (queryText && !normalize(`${player.name} ${player.teamName}`).includes(queryText)) return false;
    return true;
  });

  playerGrid.replaceChildren();
  if (!visible.length) {
    playerGrid.append(el('p', 'catalog-empty', 'Nessun calciatore corrisponde ai filtri selezionati.'));
  }
  for (const player of visible.slice(0, renderLimit)) {
    const inSelected = ids.includes(player.id);
    const card = el('article', `game-player${inSelected ? ' is-selected' : ''}`);
    card.append(displayPlayerPhoto(player));
    const info = el('div');
    info.append(
      el('b', '', player.name),
      el('small', '', `${player.teamName} · ${roleLabel(player)} · ${playerPrice(player)} cr`),
      el('small', 'game-player-goals', playerGoalsText(player))
    );
    const button = el('button', '', inSelected ? (state.rosterComplete ? 'In rosa' : 'In bozza') : (state.rosterComplete ? 'Proponi cambio' : 'Aggiungi'));
    button.type = 'button';
    button.dataset.addRosterPlayer = player.id;

    if (state.rosterComplete) {
      button.disabled = state.loading || inSelected || !marketOpen() || state.transferCount >= RULES.maxTransfers;
      if (!inSelected && !marketOpen()) button.title = 'Il mercato è chiuso o non è stata aperta una giornata.';
      if (!inSelected && state.transferCount >= RULES.maxTransfers) button.title = 'Hai già usato i 3 cambi di giornata.';
    } else {
      const candidate = validateRoster([...state.draftRoster, player.id], state.playersById, playerPrice);
      button.disabled = state.loading || inSelected || !candidate.ok;
      if (!inSelected && !candidate.ok) {
        button.title = candidate.message;
        button.textContent = candidate.code === 'over-budget' ? 'Budget'
          : candidate.code === 'club-limit' ? 'Max 3 club'
          : candidate.code === 'too-many-goalkeepers' ? 'Max 2 POR'
          : candidate.code === 'too-many-field-players' ? 'Max 8 MOV'
          : 'Bloccato';
      }
    }
    card.append(info, button);
    playerGrid.append(card);
  }
  moreButton.hidden = renderLimit >= visible.length;
  moreButton.textContent = `Mostra altri (${Math.min(30, Math.max(visible.length - renderLimit, 0))})`;
}
function renderFormationControls() {
  startersBox.replaceChildren();
  const ready = state.rosterComplete && validateRoster(state.roster, state.playersById, playerPrice, {requireComplete: true}).ok;
  if (!ready) {
    startersBox.append(el('p', 'game-small-inline', 'Completa e salva la rosa ufficiale (10 giocatori) prima di impostare i 5 titolari e il capitano.'));
    fillCaptainSelect(captainSelect, [], null);
    saveFormationButton.disabled = true;
    return;
  }
  for (const id of state.roster) {
    const player = state.playersById.get(id);
    if (!player) continue;
    const label = el('label', 'game-start-row');
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.value = id;
    checkbox.checked = state.lineup.starterIds.includes(id);
    checkbox.disabled = state.loading;
    checkbox.addEventListener('change', () => {
      const selected = [...startersBox.querySelectorAll('input:checked')].map(item => item.value);
      const gkCount = selected.filter(pid => isGoalkeeper(state.playersById.get(pid))).length;
      const movCount = selected.length - gkCount;
      if (selected.length > RULES.starters || gkCount > RULES.startingGoalkeepers || movCount > RULES.startingFieldPlayers) {
        checkbox.checked = false;
        formationStatus.textContent = 'La formazione richiede esattamente 1 portiere e 4 giocatori di movimento.';
        return;
      }
      state.lineup.starterIds = selected;
      if (!selected.includes(state.lineup.captainId)) state.lineup.captainId = selected[0] || null;
      fillCaptainSelect(captainSelect, state.lineup.starterIds, state.lineup.captainId);
      const check = validateLineup(state.lineup.starterIds, state.lineup.captainId, state.roster, state.playersById);
      saveFormationButton.disabled = !check.ok || state.loading;
      formationStatus.textContent = check.ok ? 'Formazione valida: premi Salva formazione.' : `In composizione: ${selected.length}/5 titolari (${gkCount}/1 POR, ${movCount}/4 MOV).`;
    });
    label.append(checkbox, document.createTextNode(`${player.name} · ${roleLongLabel(player)}`));
    startersBox.append(label);
  }
  fillCaptainSelect(captainSelect, state.lineup.starterIds, state.lineup.captainId);
  const lineupCheck = validateLineup(state.lineup.starterIds, state.lineup.captainId, state.roster, state.playersById);
  saveFormationButton.disabled = !lineupCheck.ok || state.loading;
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
    option.textContent = `${player.name} (${roleLabel(player)})`;
    option.selected = id === selectedId;
    select.append(option);
  }
  select.disabled = ids.length !== RULES.starters;
}
function renderSwapPreview() {
  if (!swapPreview) return;
  const outgoing = swapOut.value;
  const incoming = swapIn.value;
  const remaining = Math.max(0, RULES.maxTransfers - state.transferCount);
  if (!outgoing || !incoming) {
    swapPreview.textContent = '';
    $('gameConfirmSwap').disabled = true;
    return;
  }
  const next = state.roster.filter(id => id !== outgoing).concat(incoming);
  const result = validateRoster(next, state.playersById, playerPrice, {requireComplete: true});
  if (!result.ok) {
    swapPreview.textContent = `Non consentito: ${result.message}`;
    swapPreview.dataset.valid = 'false';
    $('gameConfirmSwap').disabled = true;
    return;
  }
  swapPreview.textContent = `Anteprima valida: ${result.spent}/${RULES.budget} cr (${result.remaining} residui) · ${result.goalkeepers} POR, ${result.fieldPlayers} MOV · club OK.`;
  swapPreview.dataset.valid = 'true';
  $('gameConfirmSwap').disabled = state.loading || !marketOpen() || remaining === 0;
}
function renderSwapControls() {
  swapBox.hidden = !state.rosterComplete;
  if (!state.rosterComplete) return;
  const prevOut = swapOut.value;
  const prevIn = swapIn.value;
  swapOut.replaceChildren();
  swapIn.replaceChildren();
  for (const id of state.roster) {
    const player = state.playersById.get(id);
    const option = document.createElement('option');
    option.value = id;
    option.textContent = player ? playerLabel(player) : id;
    swapOut.append(option);
  }
  if (state.roster.includes(prevOut)) swapOut.value = prevOut;
  const placeholder = document.createElement('option');
  placeholder.value = '';
  placeholder.textContent = 'Scegli un sostituto';
  swapIn.append(placeholder);
  for (const player of state.players) {
    if (state.roster.includes(player.id)) continue;
    const option = document.createElement('option');
    option.value = player.id;
    option.textContent = playerLabel(player);
    swapIn.append(option);
  }
  if ([...swapIn.options].some(opt => opt.value === prevIn)) swapIn.value = prevIn;
  const remaining = Math.max(0, RULES.maxTransfers - state.transferCount);
  swapStatus.textContent = marketOpen()
    ? `Giornata ${currentRoundId()} · cambi usati ${state.transferCount}/${RULES.maxTransfers} · disponibili ${remaining}.`
    : 'Per sostituire giocatori serve una giornata aperta con il primo calcio d’inizio ancora futuro.';
  renderSwapPreview();
}
function renderTradeChoices() {
  if (!tradeForm) return;
  const prevRec = tradeRecipient.value;
  const prevGive = tradeGive.value;
  const prevRecv = tradeReceive.value;
  tradeRecipient.replaceChildren(new Option('Scegli un membro della lega', ''));
  tradeGive.replaceChildren(new Option('Giocatore che offri (dalla tua rosa)', ''));
  tradeReceive.replaceChildren(new Option('Giocatore che richiedi (dal catalogo)', ''));
  for (const member of state.selectedLeague?.members || []) {
    if (member.uid === state.uid) continue;
    tradeRecipient.add(new Option(member.displayName || member.uid, member.uid));
  }
  if (state.rosterComplete) {
    for (const id of state.roster) {
      const player = state.playersById.get(id);
      if (player) tradeGive.add(new Option(playerLabel(player), id));
    }
  }
  for (const player of state.players) {
    if (state.roster.includes(player.id)) continue;
    tradeReceive.add(new Option(playerLabel(player), player.id));
  }
  if ([...tradeRecipient.options].some(o => o.value === prevRec)) tradeRecipient.value = prevRec;
  if ([...tradeGive.options].some(o => o.value === prevGive)) tradeGive.value = prevGive;
  if ([...tradeReceive.options].some(o => o.value === prevRecv)) tradeReceive.value = prevRecv;
  updateTradeButtonState();
}
function updateTradeButtonState() {
  const canPropose = Boolean(
    state.selectedLeague &&
    state.rosterComplete &&
    marketOpen() &&
    state.transferCount < RULES.maxTransfers &&
    tradeRecipient.value &&
    tradeGive.value &&
    tradeReceive.value &&
    tradeGive.value !== tradeReceive.value
  );
  $('gameCreateTrade').disabled = !canPropose || state.loading;
}
function personName(uid) {
  return state.selectedLeague?.members?.find(member => member.uid === uid)?.displayName || uid;
}
function renderTradeList() {
  tradeList.replaceChildren();
  const ownTrades = state.trades.filter(trade => trade.fromUid === state.uid || trade.toUid === state.uid);
  if (!ownTrades.length) {
    tradeList.append(el('p', 'game-small-inline', 'Non ci sono proposte di scambio in questa lega.'));
    return;
  }
  for (const trade of ownTrades) {
    const row = el('div', 'game-event-row game-trade-item');
    const fromPlayer = state.playersById.get(String(trade.fromPlayerId));
    const toPlayer = state.playersById.get(String(trade.toPlayerId));
    const statusMap = {
      pending: 'in attesa di consenso del destinatario',
      accepted: 'accettato (record storico)',
      settled: 'completato con doppio consenso',
      rejected: 'rifiutato',
      cancelled: 'annullato dal proponente'
    };
    const title = `${personName(trade.fromUid)} offre ${fromPlayer ? playerLabel(fromPlayer) : trade.fromPlayerId} per ${toPlayer ? playerLabel(toPlayer) : trade.toPlayerId} a ${personName(trade.toUid)}`;
    row.append(
      el('strong', '', title),
      el('small', '', `Stato: ${statusMap[trade.status] || trade.status} · Giornata ${trade.roundId || '—'}`)
    );
    const actions = el('div', 'game-trade-actions');
    if (trade.status === 'pending' && trade.toUid === state.uid) {
      const accept = el('button', 'catalog-select game-btn-accept', 'Accetta e applica scambio');
      accept.type = 'button';
      accept.dataset.acceptTrade = trade.id;
      accept.disabled = !marketOpen() || !state.rosterComplete || state.loading;
      const reject = el('button', 'catalog-select game-btn-reject', 'Rifiuta');
      reject.type = 'button';
      reject.dataset.rejectTrade = trade.id;
      reject.disabled = state.loading;
      actions.append(accept, reject);
    } else if (trade.status === 'pending' && trade.fromUid === state.uid) {
      const cancel = el('button', 'catalog-select game-btn-reject', 'Annulla proposta');
      cancel.type = 'button';
      cancel.dataset.cancelTrade = trade.id;
      cancel.disabled = state.loading;
      actions.append(cancel);
    }
    if (actions.childNodes.length) row.append(actions);
    tradeList.append(row);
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
  eventPlayer.replaceChildren(new Option('Scegli un calciatore', ''));
  for (const player of state.players) {
    eventPlayer.add(new Option(playerLabel(player), player.id));
  }
}
async function loadActiveRound() {
  state.activeRound = null;
  state.transferCount = 0;
  const snap = await getDoc(doc(state.db, 'fantasyRounds', 'current'));
  if (!snap.exists()) {
    roundStatus.textContent = 'Nessuna giornata fantasy aperta. L’amministratore verificato deve indicare il primo calcio d’inizio.';
    updateRoundForms();
    return;
  }
  state.activeRound = snap.data();
  const kickoff = roundKickoff();
  roundStatus.textContent = `Giornata ${currentRoundId()} · ${state.activeRound.status === 'open' ? 'aperta' : 'chiusa'} · primo calcio d’inizio ${kickoff?.toLocaleString('it-IT') || 'non indicato'}.`;
  if (state.rosterComplete && currentRoundId()) {
    const transferDoc = await getDoc(doc(state.db, 'fantasyTransfers', state.uid, 'rounds', currentRoundId()));
    state.transferCount = transferDoc.exists() ? Number(transferDoc.data().count || 0) : 0;
  }
  updateRoundForms();
}
function updateRoundForms() {
  const open = marketOpen();
  lineupForm.hidden = !state.selectedLeague || !open;
  eventForm.hidden = !state.isAdmin || !currentRoundId() || state.activeRound?.status !== 'open';
  $('gameSubmitLineup').disabled = !open || !state.rosterComplete;
  renderSwapControls();
  renderTradeChoices();
  renderTradeList();
}
async function loadRosterAndLineup() {
  const [rosterSnap, lineupSnap] = await Promise.all([
    getDoc(doc(state.db, 'fantasyRosters', state.uid)),
    getDoc(doc(state.db, 'fantasyLineups', state.uid))
  ]);
  const storedIds = rosterSnap.exists() ? (rosterSnap.data().playerIds || []).map(String) : [];
  const storedComplete = Boolean(rosterSnap.exists() && rosterSnap.data().complete === true && storedIds.length === RULES.rosterSize);
  state.rosterComplete = storedComplete;
  if (storedComplete) {
    state.roster = storedIds;
    state.draftRoster = [];
  } else {
    state.roster = [];
    // Mantieni eventuale bozza locale in corso o ripristina una rosa incompleta preesistente senza segnarla come ufficiale.
    if (!state.draftRoster.length && storedIds.length) {
      state.draftRoster = [...new Set(storedIds)].filter(id => state.playersById.has(id));
    }
  }
  state.confirmClearDraft = false;
  state.lineup = lineupSnap.exists() ? {
    starterIds: (lineupSnap.data().starterIds || []).map(String),
    captainId: lineupSnap.data().captainId == null ? null : String(lineupSnap.data().captainId)
  } : {starterIds: [], captainId: null};
  if (state.lineup.starterIds.some(id => !state.roster.includes(id))) {
    state.lineup = {starterIds: [], captainId: null};
  }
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
  if (!state.leagues.length) leagueList.append(el('p', 'game-small-inline', 'Non partecipi ancora a leghe private.'));
  state.leagues.forEach(league => {
    const button = el('button', 'game-league-button', `${league.name}${league.id === state.selectedLeague?.id ? ' · selezionata' : ''}`);
    button.type = 'button';
    button.dataset.openLeague = league.id;
    leagueList.append(button);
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
  const roundId = currentRoundId();
  const sorted = computeStandings(members, scores, adjustments, roundId);
  if (!sorted.length) {
    standingsBox.append(el('p', 'game-small-inline', 'La lega non ha ancora membri.'));
    return;
  }
  sorted.forEach((member, index) => {
    const row = el('div', 'game-standing');
    const roundPoints = roundId
      ? ` · G${roundId}: ${member.roundPoints !== null ? `${member.roundPoints} pt` : 'non calcolata'}`
      : '';
    row.append(
      el('span', '', String(index + 1)),
      el('strong', '', member.displayName || member.uid),
      el('b', '', `${member.totalPoints} pt${roundPoints}`)
    );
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
    box.append(el('p', 'game-small-inline', 'Nessuna rettifica storica registrata.'));
    return;
  }
  for (const item of entries) {
    const row = el('div', 'game-event-row');
    const member = state.selectedLeague?.members?.find(person => person.uid === item.uid);
    const title = item.kind === 'punti'
      ? `${member?.displayName || item.uid} · ${item.delta > 0 ? '+' : ''}${item.delta} pt · giornata ${item.roundId}`
      : `${member?.displayName || item.uid} · formazione corretta · giornata ${item.roundId}`;
    row.append(el('strong', '', title), el('p', '', item.reason || 'Motivazione non disponibile'));
    row.append(el('small', '', `Registrata da ${item.createdBy || 'admin'} · ${auditTime(item.createdAt)} · ID ${item.id}`));
    if (validateOfficialTabellinoUrl(item.sourceUrl)) {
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
    const player = state.playersById.get(playerId);
    if (!player) continue;
    const option = document.createElement('option');
    option.value = playerId;
    option.textContent = `${player.name} · ${roleLongLabel(player)}`;
    weekStarters.append(option);
  }
  const savedStarters = snap.exists() ? (snap.data().starterIds || []).map(String) : state.lineup.starterIds;
  const savedCaptain = snap.exists() && snap.data().captainId != null ? String(snap.data().captainId) : null;
  const savedValidation = snap.exists() ? validateLineup(savedStarters, savedCaptain, state.roster, state.playersById) : {ok: false};
  const displayedStarters = savedValidation.ok ? savedStarters : state.lineup.starterIds;
  const displayedCaptain = savedValidation.ok ? savedCaptain : state.lineup.captainId;
  for (const option of weekStarters.options) option.selected = displayedStarters.includes(option.value);
  fillCaptainSelect(weekCaptain, displayedStarters, displayedCaptain);
  weekCaptain.disabled = displayedStarters.length !== RULES.starters;
  lineupFeedback.textContent = !state.rosterComplete
    ? 'Completa e salva prima la rosa ufficiale da 10 giocatori per inviare la formazione.'
    : snap.exists() && !savedValidation.ok
    ? 'La formazione salvata contiene un titolare non più in rosa o non è valida. Schiera di nuovo 1 portiere e 4 giocatori di movimento prima del calcio d’inizio.'
    : snap.exists() ? 'La formazione per questa lega e giornata è già salvata; puoi aggiornarla prima del calcio d’inizio.' : 'Seleziona 5 titolari: 1 portiere e 4 giocatori di movimento.';
  lineupForm.hidden = !marketOpen();
  $('gameSubmitLineup').disabled = !marketOpen() || !state.rosterComplete;
}
async function loadTrades() {
  state.trades = [];
  if (!state.selectedLeague) return;
  const snapshots = await Promise.all([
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
  state.trades = [...records.values()].sort((a, b) => {
    const ms = t => t.createdAt?.toMillis?.() ?? new Date(t.createdAt?.toDate?.() || t.createdAt || 0).getTime();
    return ms(b) - ms(a);
  });
  renderTradeList();
}
async function loadAdminEvents() {
  eventList.replaceChildren();
  if (!state.isAdmin || !currentRoundId()) return;
  const events = await getDocs(collection(state.db, 'fantasyRounds', currentRoundId(), 'events'));
  if (!events.docs.length) {
    eventList.append(el('p', '', 'Nessun evento registrato per la giornata corrente.'));
  }
  events.docs.forEach(snapshot => {
    const event = snapshot.data();
    const player = state.playersById.get(String(event.playerId));
    const typeLabel = {goal: 'Gol (+3)', ownGoal: 'Autogol (−2)', yellow: 'Ammonizione (−1)', red: 'Espulsione (−3)'}[event.type] || event.type;
    const row = el('div', 'game-event-row', `${player?.name || event.playerId} · ${typeLabel} · ${event.sourceUrl}`);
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
  let members = state.adminMembersByLeague.get(leagueId);
  if (!members) {
    const snap = await getDocs(collection(state.db, 'fantasyLeagues', leagueId, 'members'));
    members = snap.docs.map(item => ({uid: item.id, ...item.data()}));
    state.adminMembersByLeague.set(leagueId, members);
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
  if (reason.length < 10 || reason.length > 500 || !validateOfficialTabellinoUrl(sourceUrl)) throw new Error('Motivo (10–500 caratteri) e URL del tabellino ufficiale obbligatori.');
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
  if (reason.length < 10 || reason.length > 500 || !validateOfficialTabellinoUrl(sourceUrl)) throw new Error('Motivo (10–500 caratteri) e URL del tabellino ufficiale obbligatori.');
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
    setStatus(`Accesso effettuato come ${state.displayName || state.email || state.uid}${state.isAdmin ? ' · amministratore verificato (solo giornate, eventi e punteggi)' : ''}.`);
  } catch (error) {
    setStatus(`Caricamento non riuscito: ${error.message || 'verifica Firebase e riprova.'}`, true);
  } finally {
    state.loading = false;
    renderRoster();
    updateRoundForms();
  }
}
async function saveOfficialRoster() {
  const ids = [...new Set(state.draftRoster.map(String))];
  const validation = validateRoster(ids, state.playersById, playerPrice, {requireComplete: true});
  if (!validation.ok) throw new Error(validation.message);

  const ref = doc(state.db, 'fantasyRosters', state.uid);
  await runTransaction(state.db, async transaction => {
    const current = await transaction.get(ref);
    if (current.exists() && current.data().complete === true) {
      throw new Error('Hai già salvato una rosa ufficiale. Usa Mercato o Scambi bilaterali per eventuali cambi prima del calcio d’inizio.');
    }
    transaction.set(ref, {
      playerIds: ids,
      complete: true,
      updatedAt: serverTimestamp()
    });
  });

  state.roster = [...ids];
  state.rosterComplete = true;
  state.draftRoster = [];
  state.confirmClearDraft = false;
  await loadActiveRound();
  renderRoster();
  flash('Rosa ufficiale da 10 giocatori salvata in modo atomico.');
}
async function performMarketSwap(outgoingId, incomingId) {
  if (!state.rosterComplete) throw new Error('Devi prima completare e salvare la rosa ufficiale.');
  if (!outgoingId || !incomingId || outgoingId === incomingId) throw new Error('Seleziona un giocatore da togliere e uno da inserire.');
  const nextIds = state.roster.filter(id => id !== outgoingId).concat(incomingId);
  const validation = validateRoster(nextIds, state.playersById, playerPrice, {requireComplete: true});
  if (!validation.ok) throw new Error(validation.message);

  const ref = doc(state.db, 'fantasyRosters', state.uid);
  await runTransaction(state.db, async transaction => {
    const current = await transaction.get(ref);
    if (!current.exists() || current.data().complete !== true) {
      throw new Error('La rosa ufficiale non è ancora salvata.');
    }
    const roundRef = doc(state.db, 'fantasyRounds', 'current');
    const roundSnap = await transaction.get(roundRef);
    if (!roundSnap.exists()) throw new Error('Non c’è una giornata aperta: il mercato è chiuso.');
    const round = roundSnap.data();
    const kickoff = round.kickoffAt?.toDate?.();
    if (round.status !== 'open' || !kickoff || kickoff.getTime() <= Date.now()) {
      throw new Error('Il mercato chiude al primo calcio d’inizio della giornata.');
    }
    const roundId = String(round.roundId);
    const transferRef = doc(state.db, 'fantasyTransfers', state.uid, 'rounds', roundId);
    const transferSnap = await transaction.get(transferRef);
    const snapshotRef = doc(state.db, 'fantasyRosters', state.uid, 'roundSnapshots', roundId);
    const rosterSnapshot = await transaction.get(snapshotRef);
    const currentIds = (current.data().playerIds || []).map(String);
    if (!currentIds.includes(outgoingId)) throw new Error('Il giocatore da togliere non è più nella tua rosa.');
    if (rosterSnapshot.exists() && JSON.stringify(rosterSnapshot.data().playerIds) !== JSON.stringify(currentIds)) {
      throw new Error('Lo snapshot kickoff non coincide con la rosa corrente: aggiorna la formazione prima del cambio.');
    }
    const count = transferSnap.exists() ? Number(transferSnap.data().count || 0) : 0;
    if (count >= RULES.maxTransfers) throw new Error('Hai già usato i 3 cambi concessi per questa giornata.');
    const updatedIds = currentIds.filter(id => id !== outgoingId).concat(incomingId);
    const txValidation = validateRoster(updatedIds, state.playersById, playerPrice, {requireComplete: true});
    if (!txValidation.ok) throw new Error(txValidation.message);
    transaction.set(ref, {playerIds: updatedIds, complete: true, updatedAt: serverTimestamp()});
    transaction.set(transferRef, {count: count + 1, updatedAt: serverTimestamp()});
    transaction.set(snapshotRef, {uid: state.uid, roundId, playerIds: [...updatedIds], updatedAt: serverTimestamp()});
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
  if (!state.rosterComplete) throw new Error('Completa e salva prima la rosa ufficiale da 10 giocatori.');
  const fromPlayerId = tradeGive.value;
  const toPlayerId = tradeReceive.value;
  const toUid = tradeRecipient.value;
  if (!state.selectedLeague || !marketOpen()) throw new Error('Gli scambi si possono proporre solo prima del primo calcio d’inizio.');
  if (!toUid || toUid === state.uid || !fromPlayerId || !toPlayerId || fromPlayerId === toPlayerId) {
    throw new Error('Completa tutti i campi con un destinatario e due calciatori distinti.');
  }
  if (!state.roster.includes(fromPlayerId)) throw new Error('Il giocatore offerto non è nella tua rosa ufficiale.');
  if (!state.playersById.has(toPlayerId)) throw new Error('Il giocatore richiesto non è nel catalogo.');
  if (state.transferCount >= RULES.maxTransfers) throw new Error('Hai già usato i 3 cambi concessi per questa giornata.');

  const roundId = currentRoundId();
  const pairRef = doc(state.db, 'fantasyActiveTradePairs', `${state.uid}_${toUid}`);
  const existingPair = await getDoc(pairRef);
  if (existingPair.exists()) {
    throw new Error('Hai già una proposta di scambio in attesa con questo allenatore. Attendine l’esito o annullala prima di inviarne un’altra.');
  }
  const tradeRef = doc(collection(state.db, 'fantasyTrades'));
  const batch = writeBatch(state.db);
  batch.set(tradeRef, {
    leagueId: state.selectedLeague.id,
    fromUid: state.uid,
    toUid,
    fromPlayerId,
    toPlayerId,
    status: 'pending',
    roundId,
    createdAt: serverTimestamp()
  });
  batch.set(pairRef, {
    tradeId: tradeRef.id,
    fromUid: state.uid,
    toUid,
    leagueId: state.selectedLeague.id,
    roundId,
    createdAt: serverTimestamp()
  });
  await batch.commit();
  tradeForm.reset();
  updateTradeButtonState();
  await loadTrades();
  flash('Proposta bilaterale inviata. Lo scambio verrà applicato in modo atomico solo se il destinatario accetta prima del calcio d’inizio.');
}
async function cancelTrade(tradeId) {
  const tradeRef = doc(state.db, 'fantasyTrades', tradeId);
  await runTransaction(state.db, async transaction => {
    const tradeSnap = await transaction.get(tradeRef);
    if (!tradeSnap.exists()) throw new Error('La proposta non esiste più.');
    const trade = tradeSnap.data();
    if (trade.status !== 'pending' || trade.fromUid !== state.uid) {
      throw new Error('Solo chi ha proposto può annullare una proposta in attesa.');
    }
    const pairRef = doc(state.db, 'fantasyActiveTradePairs', `${trade.fromUid}_${trade.toUid}`);
    transaction.update(tradeRef, {status: 'cancelled', cancelledAt: serverTimestamp()});
    transaction.delete(pairRef);
  });
  await loadTrades();
  flash('Proposta di scambio annullata.');
}
async function rejectTrade(tradeId) {
  const tradeRef = doc(state.db, 'fantasyTrades', tradeId);
  await runTransaction(state.db, async transaction => {
    const tradeSnap = await transaction.get(tradeRef);
    if (!tradeSnap.exists()) throw new Error('La proposta non esiste più.');
    const trade = tradeSnap.data();
    if (trade.status !== 'pending' || trade.toUid !== state.uid) {
      throw new Error('Solo il destinatario può rifiutare una proposta in attesa.');
    }
    const pairRef = doc(state.db, 'fantasyActiveTradePairs', `${trade.fromUid}_${trade.toUid}`);
    transaction.update(tradeRef, {status: 'rejected', rejectedBy: state.uid, rejectedAt: serverTimestamp()});
    transaction.delete(pairRef);
  });
  await loadTrades();
  flash('Proposta di scambio rifiutata.');
}
async function acceptAndSettleTrade(tradeId) {
  if (!state.rosterComplete) throw new Error('Devi prima salvare la tua rosa ufficiale da 10 giocatori.');
  if (!marketOpen()) throw new Error('La proposta è scaduta: il mercato è chiuso.');
  const tradeRef = doc(state.db, 'fantasyTrades', tradeId);
  await runTransaction(state.db, async transaction => {
    const tradeSnap = await transaction.get(tradeRef);
    if (!tradeSnap.exists()) throw new Error('La proposta non esiste più.');
    const trade = tradeSnap.data();
    if (trade.status !== 'pending' || trade.toUid !== state.uid) {
      throw new Error('Solo il destinatario può accettare e applicare questa proposta.');
    }
    const roundRef = doc(state.db, 'fantasyRounds', 'current');
    const roundSnap = await transaction.get(roundRef);
    if (!roundSnap.exists()) throw new Error('Nessuna giornata attiva.');
    const round = roundSnap.data();
    const kickoff = round.kickoffAt?.toDate?.();
    if (round.status !== 'open' || !kickoff || kickoff.getTime() <= Date.now()) {
      throw new Error('Il mercato chiude al primo calcio d’inizio della giornata.');
    }
    const roundId = String(round.roundId);
    if (String(trade.roundId) !== roundId) {
      throw new Error('La proposta appartiene a una giornata precedente.');
    }
    const fromRef = doc(state.db, 'fantasyRosters', trade.fromUid);
    const toRef = doc(state.db, 'fantasyRosters', trade.toUid);
    const fromTransferRef = doc(state.db, 'fantasyTransfers', trade.fromUid, 'rounds', roundId);
    const toTransferRef = doc(state.db, 'fantasyTransfers', trade.toUid, 'rounds', roundId);
    const fromSnapshotRef = doc(state.db, 'fantasyRosters', trade.fromUid, 'roundSnapshots', roundId);
    const toSnapshotRef = doc(state.db, 'fantasyRosters', trade.toUid, 'roundSnapshots', roundId);
    const pairRef = doc(state.db, 'fantasyActiveTradePairs', `${trade.fromUid}_${trade.toUid}`);

    const [fromSnap, toSnap, fromCountSnap, toCountSnap, fromRosterSnapshot, toRosterSnapshot] = await Promise.all([
      transaction.get(fromRef),
      transaction.get(toRef),
      transaction.get(fromTransferRef),
      transaction.get(toTransferRef),
      transaction.get(fromSnapshotRef),
      transaction.get(toSnapshotRef)
    ]);
    if (!fromSnap.exists() || !toSnap.exists() || fromSnap.data().complete !== true || toSnap.data().complete !== true) {
      throw new Error('Entrambe le rose ufficiali devono essere complete e salvate.');
    }
    const fromIds = (fromSnap.data().playerIds || []).map(String);
    const toIds = (toSnap.data().playerIds || []).map(String);
    if ((fromRosterSnapshot.exists() && JSON.stringify(fromRosterSnapshot.data().playerIds) !== JSON.stringify(fromIds))
      || (toRosterSnapshot.exists() && JSON.stringify(toRosterSnapshot.data().playerIds) !== JSON.stringify(toIds))) {
      throw new Error('Snapshot kickoff non coerente con una delle due rose.');
    }
    const fromCount = fromCountSnap.exists() ? Number(fromCountSnap.data().count || 0) : 0;
    const toCount = toCountSnap.exists() ? Number(toCountSnap.data().count || 0) : 0;
    const check = validateTrade(fromIds, toIds, trade.fromPlayerId, trade.toPlayerId, state.playersById, playerPrice, {
      fromTransfers: fromCount,
      toTransfers: toCount,
      maxTransfers: RULES.maxTransfers
    });
    if (!check.ok) throw new Error(check.message);

    transaction.set(fromRef, {playerIds: check.nextFrom, complete: true, lastTradeId: tradeId, updatedAt: serverTimestamp()});
    transaction.set(toRef, {playerIds: check.nextTo, complete: true, lastTradeId: tradeId, updatedAt: serverTimestamp()});
    transaction.set(fromTransferRef, {count: fromCount + 1, lastTradeId: tradeId, updatedAt: serverTimestamp()});
    transaction.set(toTransferRef, {count: toCount + 1, lastTradeId: tradeId, updatedAt: serverTimestamp()});
    transaction.set(fromSnapshotRef, {uid: trade.fromUid, roundId, playerIds: check.nextFrom, updatedAt: serverTimestamp()});
    transaction.set(toSnapshotRef, {uid: trade.toUid, roundId, playerIds: check.nextTo, updatedAt: serverTimestamp()});
    transaction.update(tradeRef, {
      status: 'settled',
      acceptedBy: state.uid,
      acceptedAt: serverTimestamp(),
      settledBy: 'bilateral-consent',
      settledAt: serverTimestamp()
    });
    transaction.delete(pairRef);
  });

  await loadRosterAndLineup();
  await loadActiveRound();
  await loadTrades();
  flash('Scambio completato in modo atomico con doppio consenso. Verifica eventuale formazione salvata.');
}
async function openRound(event) {
  event.preventDefault();
  if (!state.isAdmin) throw new Error('Accesso amministratore non verificato.');
  const form = event.currentTarget;
  const roundId = String(form.elements.round.value).trim();
  const kickoff = new Date(form.elements.kickoff.value);
  if (!/^[1-9]\d?$/.test(roundId) || !Number.isFinite(kickoff.getTime()) || kickoff.getTime() <= Date.now()) {
    throw new Error('Inserisci una giornata valida (1–40) e un primo calcio d’inizio futuro.');
  }
  const kickoffAt = Timestamp.fromDate(kickoff);
  const roundRef = doc(state.db, 'fantasyRounds', roundId);
  const currentRef = doc(state.db, 'fantasyRounds', 'current');
  await runTransaction(state.db, async transaction => {
    const currentSnap = await transaction.get(currentRef);
    const roundSnap = await transaction.get(roundRef);
    if (currentSnap.exists() && currentSnap.data().status !== 'closed') {
      throw new Error('Prima di aprire una nuova giornata, chiudi quella precedente.');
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
  if (!validateOfficialTabellinoUrl(sourceUrl)) throw new Error('La fonte deve essere un tabellino https://divisionecalcioa5.it/partita/.');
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
  if (!/^[1-9]\d?$/.test(roundId)) throw new Error('Indica il numero della giornata da conteggiare.');
  const selectedRound = await getDoc(doc(state.db, 'fantasyRounds', roundId));
  if (!selectedRound.exists() || selectedRound.data().status !== 'closed') {
    throw new Error('La giornata selezionata deve essere già convalidata e chiusa.');
  }
  const eventsSnap = await getDocs(collection(state.db, 'fantasyRounds', roundId, 'events'));
  const events = eventsSnap.docs.map(item => item.data()).filter(event => validateOfficialTabellinoUrl(event.sourceUrl));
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
      if (!snapshotSnap.exists()) { invalidLineups++; continue; }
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
function sendVerification() {
  window.dispatchEvent(new CustomEvent('futsal-request-email-verification'));
}
function runAction(promise) {
  promise.catch(error => {
    const message = error?.message || 'Operazione non riuscita. Verifica la connessione e riprova.';
    setStatus(message, true);
    flash(message, true);
  });
}

// --- Event listeners ---
searchBox.addEventListener('input', () => { renderLimit = 30; renderPlayerPicker(); });
teamFilter.addEventListener('change', () => { renderLimit = 30; renderPlayerPicker(); });
if (roleFilter) roleFilter.addEventListener('change', () => { renderLimit = 30; renderPlayerPicker(); });
moreButton.addEventListener('click', () => { renderLimit += 30; renderPlayerPicker(); });

playerGrid.addEventListener('click', event => {
  const button = event.target.closest('[data-add-roster-player]');
  if (!button || state.loading) return;
  const id = button.dataset.addRosterPlayer;
  if (state.rosterComplete) {
    swapIn.value = id;
    renderSwapPreview();
    swapBox.scrollIntoView({behavior: 'smooth', block: 'center'});
    return;
  }
  if (state.draftRoster.includes(id)) return;
  const result = validateRoster([...state.draftRoster, id], state.playersById, playerPrice);
  if (!result.ok) return flash(result.message, true);
  state.draftRoster = [...state.draftRoster, id];
  state.confirmClearDraft = false;
  renderRoster();
});

rosterList.addEventListener('click', event => {
  const button = event.target.closest('[data-remove-roster-player]');
  if (!button || state.loading || state.rosterComplete) return;
  state.draftRoster = state.draftRoster.filter(id => id !== button.dataset.removeRosterPlayer);
  state.confirmClearDraft = false;
  renderRoster();
});

if (commitRosterButton) {
  commitRosterButton.addEventListener('click', () => {
    if (state.loading) return;
    state.loading = true;
    renderRoster();
    runAction(saveOfficialRoster().finally(() => { state.loading = false; renderRoster(); }));
  });
}
if (clearDraftButton) {
  clearDraftButton.addEventListener('click', () => {
    state.confirmClearDraft = true;
    renderDraftReview(rosterSummary(state.draftRoster, state.playersById, playerPrice), validateRoster(state.draftRoster, state.playersById, playerPrice, {requireComplete: true}));
  });
}
if (confirmClearDraftYes) {
  confirmClearDraftYes.addEventListener('click', () => {
    state.draftRoster = [];
    state.confirmClearDraft = false;
    renderRoster();
    flash('Bozza svuotata.');
  });
}
if (confirmClearDraftNo) {
  confirmClearDraftNo.addEventListener('click', () => {
    state.confirmClearDraft = false;
    renderRoster();
  });
}

captainSelect.addEventListener('change', () => {
  state.lineup.captainId = captainSelect.value || null;
  const check = validateLineup(state.lineup.starterIds, state.lineup.captainId, state.roster, state.playersById);
  saveFormationButton.disabled = !check.ok || state.loading;
});
saveFormationButton.addEventListener('click', () => {
  const checked = [...startersBox.querySelectorAll('input:checked')].map(item => item.value);
  const result = validateLineup(checked, captainSelect.value, state.roster, state.playersById);
  if (!result.ok) return flash(result.message, true);
  state.loading = true;
  runAction(
    setDoc(doc(state.db, 'fantasyLineups', state.uid), {starterIds: result.starters, captainId: result.captainId, updatedAt: serverTimestamp()})
      .then(() => {
        state.lineup = {starterIds: result.starters, captainId: result.captainId};
        formationStatus.textContent = 'Formazione personale salvata.';
        flash('Formazione personale salvata.');
      })
      .finally(() => { state.loading = false; renderRoster(); })
  );
});

swapOut.addEventListener('change', renderSwapPreview);
swapIn.addEventListener('change', renderSwapPreview);
$('gameConfirmSwap').addEventListener('click', () => {
  const outgoing = swapOut.value;
  const incoming = swapIn.value;
  if (!incoming || !outgoing) return;
  state.loading = true;
  runAction(
    performMarketSwap(outgoing, incoming)
      .then(() => {
        swapStatus.textContent = 'Sostituzione salvata.';
        flash('Sostituzione completata.');
        swapIn.value = '';
      })
      .finally(() => { state.loading = false; renderRoster(); })
  );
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
  if (selected.length > RULES.starters) {
    weekStarters.options[weekStarters.selectedIndex].selected = false;
    return flash('Puoi selezionare esattamente 5 titolari.', true);
  }
  const result = validateLineup(selected, null, state.roster, state.playersById);
  fillCaptainSelect(weekCaptain, selected, weekCaptain.value);
  weekCaptain.disabled = !result.ok;
});
lineupForm.addEventListener('submit', event => runAction(saveWeekLineup(event)));
tradeForm.addEventListener('submit', event => runAction(makeTrade(event)));
[tradeRecipient, tradeGive, tradeReceive].forEach(select => select.addEventListener('change', updateTradeButtonState));

tradeList.addEventListener('click', event => {
  const acceptBtn = event.target.closest('[data-accept-trade]');
  if (acceptBtn) {
    state.loading = true;
    runAction(acceptAndSettleTrade(acceptBtn.dataset.acceptTrade).finally(() => { state.loading = false; renderTradeList(); }));
    return;
  }
  const rejectBtn = event.target.closest('[data-reject-trade]');
  if (rejectBtn) {
    state.loading = true;
    runAction(rejectTrade(rejectBtn.dataset.rejectTrade).finally(() => { state.loading = false; renderTradeList(); }));
    return;
  }
  const cancelBtn = event.target.closest('[data-cancel-trade]');
  if (cancelBtn) {
    state.loading = true;
    runAction(cancelTrade(cancelBtn.dataset.cancelTrade).finally(() => { state.loading = false; renderTradeList(); }));
  }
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

moreButton.hidden = true;
userPanel.hidden = true;
adminPanel.hidden = true;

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
    state.roster = [];
    state.rosterComplete = false;
    state.draftRoster = [];
    state.confirmClearDraft = false;
    state.leagues = [];
    state.selectedLeague = null;
    state.activeRound = null;
    leagueDetail.hidden = true;
    setStatus('Accedi per creare la rosa ufficiale Fanta Futsal e partecipare alle leghe private.');
    return;
  }
  setStatus('Caricamento della rosa ufficiale e delle leghe…');
  if (changed) {
    state.catalogLoaded = false;
    state.selectedLeague = null;
    state.draftRoster = [];
    state.roster = [];
    state.rosterComplete = false;
  }
  runAction(refresh());
});
