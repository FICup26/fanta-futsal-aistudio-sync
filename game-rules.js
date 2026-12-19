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

export function playerPrice(playerOrId, goalsById = OFFICIAL_GOALS_BY_PLAYER_ID) {
  const id = typeof playerOrId === 'object' ? String(playerOrId?.id ?? '') : String(playerOrId ?? '');
  const goals = goalsById[id];
  if (!Number.isInteger(goals) || goals < 0) return RULES.basePrice;
  return Math.min(RULES.maxPrice, Math.max(RULES.basePrice, RULES.basePrice + Math.floor(goals / 3)));
}

export function rosterSummary(playerIds, playersById, priceFor = playerPrice) {
  const selected = [...new Set((playerIds || []).map(String))].map(id => playersById.get(id)).filter(Boolean);
  const goalkeepers = selected.filter(player => player.role === 'POR').length;
  const fieldPlayers = selected.length - goalkeepers;
  const clubs = new Map();
  for (const player of selected) clubs.set(String(player.teamId), (clubs.get(String(player.teamId)) || 0) + 1);
  const spent = selected.reduce((sum, player) => sum + priceFor(player), 0);
  return {selected, goalkeepers, fieldPlayers, clubs, spent, remaining: RULES.budget - spent};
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
  if ([...summary.clubs.values()].some(count => count > RULES.maxPerClub)) return {ok:false, code:'club-limit', message:'Puoi scegliere al massimo 3 giocatori dello stesso club.'};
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
  const goalkeeperCount = starters.filter(id => playersById.get(id).role === 'POR').length;
  if (goalkeeperCount !== RULES.startingGoalkeepers) return {ok:false, code:'lineup-keeper-count', message:'Schiera 1 portiere e 4 giocatori di movimento.'};
  if (captainId != null && !starters.includes(String(captainId))) return {ok:false, code:'captain-not-starter', message:'Il capitano deve essere uno dei 5 titolari.'};
  return {ok:true, starters, captainId:captainId == null ? null : String(captainId)};
}

export const EVENT_POINTS = Object.freeze({goal:3, ownGoal:-2, yellow:-1, red:-3});

export function scoreLineup(events, starterIds, captainId) {
  const starters = new Set((starterIds || []).map(String));
  const totals = new Map([...starters].map(id => [id, 0]));
  for (const event of events || []) {
    const id = String(event.playerId ?? '');
    if (!starters.has(id) || !Object.hasOwn(EVENT_POINTS, event.type)) continue;
    const points = EVENT_POINTS[event.type];
    totals.set(id, totals.get(id) + (id === String(captainId) && points > 0 ? points * 2 : points));
  }
  return {points:[...totals.values()].reduce((sum, value) => sum + value, 0), byPlayer:totals};
}
