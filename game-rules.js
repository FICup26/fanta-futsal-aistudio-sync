import officialGoals from './official-goals-2025-26.json' with { type: 'json' };

export const RULES = Object.freeze({
  rosterSize: 10,
  goalkeepers: 2,
  fieldPlayers: 8,
  starters: 5,
  startingGoalkeepers: 1,
  startingFieldPlayers: 4,
  maxPerClub: 3,
  budget: 100,
  maxTransfers: 3,
  basePrice: 5,
  maxPrice: 15,
  officialGoalsSource: officialGoals.source,
  officialGoalsSeason: officialGoals.season,
});

export const OFFICIAL_GOALS_BY_PLAYER_ID = Object.freeze(officialGoals.goalsByPlayerId);

export function isGoalkeeper(player) {
  return String(player?.role || '').trim().toUpperCase() === 'POR';
}

export function officialGoalsFor(playerOrId, goalsById = OFFICIAL_GOALS_BY_PLAYER_ID) {
  const id = typeof playerOrId === 'object' ? String(playerOrId?.id ?? '') : String(playerOrId ?? '');
  const goals = goalsById[id];
  return Number.isInteger(goals) && goals >= 0 ? goals : null;
}

export function playerPrice(playerOrId, goalsById = OFFICIAL_GOALS_BY_PLAYER_ID) {
  const goals = officialGoalsFor(playerOrId, goalsById);
  if (goals === null) return RULES.basePrice;
  return Math.min(RULES.maxPrice, Math.max(RULES.basePrice, RULES.basePrice + Math.floor(goals / 3)));
}

export function rosterSummary(playerIds, playersById, priceFor = playerPrice) {
  const selected = [...new Set((playerIds || []).map(String))].map(id => playersById.get(id)).filter(Boolean);
  const goalkeepers = selected.filter(player => isGoalkeeper(player)).length;
  const fieldPlayers = selected.length - goalkeepers;
  const clubs = new Map();
  const clubNames = new Map();
  for (const player of selected) {
    const teamId = String(player.teamId);
    clubs.set(teamId, (clubs.get(teamId) || 0) + 1);
    if (player.teamName) clubNames.set(teamId, player.teamName);
  }
  const clubLimitViolations = [...clubs.entries()]
    .filter(([, count]) => count > RULES.maxPerClub)
    .map(([teamId, count]) => ({teamId, teamName: clubNames.get(teamId) || teamId, count}));
  const spent = selected.reduce((sum, player) => sum + priceFor(player), 0);
  return {selected, goalkeepers, fieldPlayers, clubs, clubNames, clubLimitViolations, spent, remaining: RULES.budget - spent};
}

export function validateRoster(playerIds, playersById, priceFor = playerPrice, {requireComplete = false} = {}) {
  if (!Array.isArray(playerIds) || playerIds.length > RULES.rosterSize || new Set(playerIds.map(String)).size !== playerIds.length) {
    return {ok:false, code:'roster-size-or-duplicates', message:'La rosa può contenere al massimo 10 giocatori distinti.'};
  }
  if (playerIds.some(id => !playersById.has(String(id)))) {
    return {ok:false, code:'unknown-player', message:'Un calciatore non è presente nel catalogo ufficiale.'};
  }
  const summary = rosterSummary(playerIds, playersById, priceFor);
  if (summary.goalkeepers > RULES.goalkeepers) return {ok:false, code:'too-many-goalkeepers', message:'La rosa prevede al massimo 2 portieri.'};
  if (summary.fieldPlayers > RULES.fieldPlayers) return {ok:false, code:'too-many-field-players', message:'La rosa prevede al massimo 8 giocatori di movimento.'};
  if (summary.clubLimitViolations.length > 0) {
    const club = summary.clubLimitViolations[0];
    return {ok:false, code:'club-limit', message:`Limite club superato per ${club.teamName}: massimo ${RULES.maxPerClub} giocatori dello stesso club.`};
  }
  if (summary.spent > RULES.budget) return {ok:false, code:'over-budget', message:`Budget superato: servono ${summary.spent} crediti su ${RULES.budget}.`};
  if (requireComplete && (playerIds.length !== RULES.rosterSize || summary.goalkeepers !== RULES.goalkeepers || summary.fieldPlayers !== RULES.fieldPlayers)) {
    return {ok:false, code:'incomplete-roster', message:'La rosa completa richiede esattamente 2 portieri e 8 giocatori di movimento.'};
  }
  return {ok:true, ...summary, complete:playerIds.length === RULES.rosterSize && summary.goalkeepers === RULES.goalkeepers && summary.fieldPlayers === RULES.fieldPlayers};
}

export function validateLineup(starterIds, captainId, playerIds, playersById) {
  if (!Array.isArray(starterIds) || starterIds.length !== RULES.starters || new Set(starterIds.map(String)).size !== starterIds.length) {
    return {ok:false, code:'lineup-size', message:'La formazione deve contenere 5 titolari distinti.'};
  }
  const roster = new Set(playerIds.map(String));
  const starters = starterIds.map(String);
  if (starters.some(id => !roster.has(id) || !playersById.has(id))) return {ok:false, code:'lineup-not-in-roster', message:'I titolari devono appartenere alla tua rosa.'};
  const goalkeeperCount = starters.filter(id => isGoalkeeper(playersById.get(id))).length;
  if (goalkeeperCount !== RULES.startingGoalkeepers) return {ok:false, code:'lineup-keeper-count', message:'Schiera 1 portiere e 4 giocatori di movimento.'};
  if (captainId != null && !starters.includes(String(captainId))) return {ok:false, code:'captain-not-starter', message:'Il capitano deve essere uno dei 5 titolari.'};
  return {ok:true, starters, captainId:captainId == null ? null : String(captainId)};
}

export function validateTrade(fromIds, toIds, fromPlayerId, toPlayerId, playersById, priceFor = playerPrice, {fromTransfers = 0, toTransfers = 0, maxTransfers = RULES.maxTransfers} = {}) {
  const fromPid = String(fromPlayerId ?? '');
  const toPid = String(toPlayerId ?? '');
  if (!fromPid || !toPid || fromPid === toPid) {
    return {ok:false, code:'invalid-trade-players', message:'Seleziona due calciatori distinti per lo scambio.'};
  }
  if (!playersById.has(fromPid) || !playersById.has(toPid)) {
    return {ok:false, code:'unknown-player', message:'Uno dei calciatori dello scambio non è nel catalogo.'};
  }
  const normalizedFrom = (Array.isArray(fromIds) ? fromIds : []).map(String);
  const normalizedTo = (Array.isArray(toIds) ? toIds : []).map(String);
  if (!normalizedFrom.includes(fromPid)) {
    return {ok:false, code:'from-missing-player', message:'Chi propone lo scambio non possiede più il calciatore offerto.'};
  }
  if (!normalizedTo.includes(toPid)) {
    return {ok:false, code:'to-missing-player', message:'Chi riceve la proposta non possiede il calciatore richiesto.'};
  }
  if (normalizedFrom.includes(toPid)) {
    return {ok:false, code:'from-already-owns', message:'Chi propone possiede già il calciatore richiesto.'};
  }
  if (normalizedTo.includes(fromPid)) {
    return {ok:false, code:'to-already-owns', message:'Chi riceve possiede già il calciatore offerto.'};
  }
  if (fromTransfers >= maxTransfers || toTransfers >= maxTransfers) {
    return {ok:false, code:'transfer-limit', message:`Uno dei due allenatori ha già usato i ${maxTransfers} cambi della giornata.`};
  }
  const nextFrom = normalizedFrom.filter(id => id !== fromPid).concat(toPid);
  const nextTo = normalizedTo.filter(id => id !== toPid).concat(fromPid);
  const fromValidation = validateRoster(nextFrom, playersById, priceFor, {requireComplete:true});
  if (!fromValidation.ok) {
    return {ok:false, code:`from-${fromValidation.code}`, message:`Scambio non valido per chi propone: ${fromValidation.message}`};
  }
  const toValidation = validateRoster(nextTo, playersById, priceFor, {requireComplete:true});
  if (!toValidation.ok) {
    return {ok:false, code:`to-${toValidation.code}`, message:`Scambio non valido per la tua rosa: ${toValidation.message}`};
  }
  return {ok:true, nextFrom, nextTo, fromValidation, toValidation};
}

export function validateOfficialTabellinoUrl(url) {
  try {
    const parsed = new URL(String(url || '').trim());
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    if (parsed.hostname !== 'divisionecalcioa5.it') return false;
    return parsed.pathname.startsWith('/partita/');
  } catch {
    return false;
  }
}

export const EVENT_POINTS = Object.freeze({goal:3, ownGoal:-2, yellow:-1, red:-3});

export function scoreLineup(events, starterIds, captainId) {
  const starters = new Set((starterIds || []).map(String));
  const totals = new Map([...starters].map(id => [id, 0]));
  for (const event of events || []) {
    const id = String(event?.playerId ?? '');
    if (!starters.has(id) || !Object.hasOwn(EVENT_POINTS, event?.type)) continue;
    const points = EVENT_POINTS[event.type];
    totals.set(id, totals.get(id) + (id === String(captainId) && points > 0 ? points * 2 : points));
  }
  return {points:[...totals.values()].reduce((sum, value) => sum + value, 0), byPlayer:totals};
}

export function computeStandings(members, scores = [], adjustments = [], roundId = null) {
  const normalizedRound = roundId == null ? null : String(roundId);
  const totalByUid = new Map((members || []).map(member => [String(member.uid), 0]));
  const currentByUid = new Map();
  for (const score of scores || []) {
    const uid = String(score?.uid ?? '');
    const pts = Number(score?.points || 0);
    if (!Number.isFinite(pts)) continue;
    totalByUid.set(uid, (totalByUid.get(uid) || 0) + pts);
    if (normalizedRound && String(score?.roundId) === normalizedRound) {
      currentByUid.set(uid, (currentByUid.get(uid) || 0) + pts);
    }
  }
  for (const item of adjustments || []) {
    const uid = String(item?.uid ?? '');
    const delta = Number(item?.delta || 0);
    if (!Number.isFinite(delta)) continue;
    totalByUid.set(uid, (totalByUid.get(uid) || 0) + delta);
    if (normalizedRound && String(item?.roundId) === normalizedRound) {
      currentByUid.set(uid, (currentByUid.get(uid) || 0) + delta);
    }
  }
  return [...(members || [])]
    .map(member => ({
      ...member,
      totalPoints: totalByUid.get(String(member.uid)) || 0,
      roundPoints: currentByUid.has(String(member.uid)) ? currentByUid.get(String(member.uid)) : null
    }))
    .sort((a, b) => b.totalPoints - a.totalPoints || String(a.displayName || a.uid).localeCompare(String(b.displayName || b.uid), 'it'));
}

