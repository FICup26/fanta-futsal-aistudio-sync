import officialGoals from './official-goals-data.js';
import {
  SERIE_A_ANDATA_ROUNDS,
  SERIE_A_TOTAL_ROUNDS,
  computeOfficialRoundKickoffSummary,
  parseKickoffTimestampMs
} from './serie-a-parser.js';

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

export const H2H_POINTS = Object.freeze({win: 3, draw: 1, loss: 0});

function toTimestampMs(value) {
  return parseKickoffTimestampMs(value);
}

export function buildOfficialRoundsMetadata(roundsMap = {}, totalRounds = SERIE_A_TOTAL_ROUNDS) {
  const result = [];
  for (let r = 1; r <= totalRounds; r++) {
    const key = String(r);
    const entry = roundsMap instanceof Map
      ? (roundsMap.get(r)?.matches || roundsMap.get(key)?.matches || roundsMap.get(r) || roundsMap.get(key))
      : (roundsMap?.[key]?.matches || roundsMap?.[key] || []);
    const matches = Array.isArray(entry) ? entry : [];
    const summary = computeOfficialRoundKickoffSummary(matches, r);
    result.push({
      roundNumber: r,
      roundId: key,
      leg: r <= SERIE_A_ANDATA_ROUNDS ? 'Andata' : 'Ritorno',
      kickoffIso: summary.firstKickoffUtcIso,
      kickoffMs: summary.firstKickoffMs,
      kickoffRomeLabel: summary.firstKickoffRomeLabel,
      firstMatchTitle: summary.firstMatchTitle,
      sourceUrl: summary.sourceUrl,
      matchCount: matches.length
    });
  }
  return result;
}

export function buildBergerAndataRounds(orderedUids) {
  const clean = orderedUids.map(String);
  if (clean.length < 2) return [];
  const slots = clean.length % 2 === 0 ? [...clean] : [...clean, null];
  const n = slots.length;
  const roundsPerLeg = n - 1;
  const fixed = slots[0];
  const ring = slots.slice(1);
  const legRounds = [];
  for (let roundIdx = 0; roundIdx < roundsPerLeg; roundIdx++) {
    const rotated = ring.map((_, idx) => ring[(idx + roundIdx) % roundsPerLeg]);
    const matches = [];
    let byeUid = null;
    const pair0A = roundIdx % 2 === 1 ? rotated[0] : fixed;
    const pair0B = roundIdx % 2 === 1 ? fixed : rotated[0];
    if (pair0A === null || pair0B === null) {
      byeUid = pair0A ?? pair0B;
    } else {
      matches.push({homeUid: pair0A, awayUid: pair0B});
    }
    for (let i = 1; i < n / 2; i++) {
      const left = rotated[i];
      const right = rotated[n - 1 - i];
      const swap = (roundIdx + i) % 2 === 1;
      const homeUid = swap ? right : left;
      const awayUid = swap ? left : right;
      if (homeUid === null || awayUid === null) {
        byeUid = homeUid ?? awayUid;
      } else {
        matches.push({homeUid, awayUid});
      }
    }
    legRounds.push({matches, byeUid});
  }
  return legRounds;
}

function pairKey(a, b) {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

function pickTransitionStartIndex(baseRounds, newlyAddedUids, prevRoundMatchKeys) {
  if (!baseRounds.length) return 0;
  const addedSet = new Set((newlyAddedUids || []).map(String));
  const prevKeys = new Set(prevRoundMatchKeys || []);
  let bestIdx = 0;
  let bestScore = Infinity;
  for (let j = 0; j < baseRounds.length; j++) {
    const candidate = baseRounds[j];
    let penalty = 0;
    if (candidate.byeUid && addedSet.has(candidate.byeUid)) penalty += 1000;
    for (const match of candidate.matches) {
      if (prevKeys.has(pairKey(match.homeUid, match.awayUid))) penalty += 10;
    }
    if (penalty < bestScore) {
      bestScore = penalty;
      bestIdx = j;
    }
  }
  return bestIdx;
}

function buildRoundCycleFromStart(baseRounds, startIndex) {
  const len = baseRounds.length;
  const andata = [];
  for (let t = 0; t < len; t++) {
    const item = baseRounds[(startIndex + t) % len];
    andata.push({
      leg: 'Andata',
      matches: item.matches.map(m => ({...m})),
      byeUid: item.byeUid
    });
  }
  const ritorno = andata.map(item => ({
    leg: 'Ritorno',
    matches: item.matches.map(m => ({homeUid: m.awayUid, awayUid: m.homeUid})),
    byeUid: item.byeUid
  }));
  return [...andata, ...ritorno];
}

export function generateLeagueH2HSchedule({
  league = null,
  members = [],
  rounds = [],
  scores = [],
  adjustments = [],
  officialRounds = [],
  nowMs = Date.now()
} = {}) {
  const leagueCreatedMs = toTimestampMs(league?.createdAt);
  const memberByUid = new Map();
  for (const raw of members || []) {
    const uid = String(raw?.uid ?? '');
    if (!uid || memberByUid.has(uid)) continue;
    const joinedAtMs = toTimestampMs(raw?.joinedAt) ?? leagueCreatedMs ?? 0;
    memberByUid.set(uid, {
      ...raw,
      uid,
      displayName: String(raw?.displayName || uid),
      joinedAtMs
    });
  }
  const sortedMembers = [...memberByUid.values()].sort(
    (a, b) => a.joinedAtMs - b.joinedAtMs || a.uid.localeCompare(b.uid)
  );

  const roundsByNum = new Map();
  for (const r of rounds || []) {
    const id = String(r?.id ?? r?.roundId ?? '').trim();
    if (!/^[1-9]\d?$/.test(id)) continue;
    roundsByNum.set(Number(id), {...r, roundNum: Number(id)});
  }

  const officialByNum = new Map();
  for (const off of officialRounds || []) {
    const num = Number(off?.roundNumber ?? off?.roundId ?? off?.id);
    if (!Number.isInteger(num) || num < 1) continue;
    const officialKickoffMs = toTimestampMs(off?.kickoffMs ?? off?.kickoffAt ?? off?.kickoffIso ?? off?.firstKickoffUtcIso);
    officialByNum.set(num, {
      roundNumber: num,
      leg: off?.leg || (num <= SERIE_A_ANDATA_ROUNDS ? 'Andata' : 'Ritorno'),
      officialKickoffMs,
      officialKickoffAt: off?.kickoffIso || off?.firstKickoffUtcIso || off?.kickoffAt || null,
      officialKickoffRomeLabel: off?.kickoffRomeLabel || '',
      firstMatchTitle: off?.firstMatchTitle || '',
      matchCount: Number(off?.matchCount || 0)
    });
  }
  const hasOfficialTimeline = officialByNum.size > 0;
  const maxOfficialRound = hasOfficialTimeline ? Math.max(...officialByNum.keys()) : null;

  const roundScoreUsers = new Map();
  const pointsByRoundUid = new Map();
  for (const score of scores || []) {
    const roundStr = String(score?.roundId ?? '').trim();
    const uid = String(score?.uid ?? '');
    const pts = Number(score?.points ?? 0);
    if (!/^[1-9]\d?$/.test(roundStr) || !uid || !Number.isFinite(pts)) continue;
    const roundNum = Number(roundStr);
    const key = `${roundNum}_${uid}`;
    pointsByRoundUid.set(key, (pointsByRoundUid.get(key) || 0) + pts);
    if (!roundScoreUsers.has(roundNum)) roundScoreUsers.set(roundNum, new Set());
    roundScoreUsers.get(roundNum).add(uid);
  }
  for (const adj of adjustments || []) {
    const roundStr = String(adj?.roundId ?? '').trim();
    const uid = String(adj?.uid ?? '');
    const delta = Number(adj?.delta ?? 0);
    if (!/^[1-9]\d?$/.test(roundStr) || !uid || !Number.isFinite(delta)) continue;
    const roundNum = Number(roundStr);
    const key = `${roundNum}_${uid}`;
    pointsByRoundUid.set(key, (pointsByRoundUid.get(key) || 0) + delta);
    if (!roundScoreUsers.has(roundNum)) roundScoreUsers.set(roundNum, new Set());
    roundScoreUsers.get(roundNum).add(uid);
  }

  const timelineNums = [...new Set([...roundsByNum.keys(), ...officialByNum.keys(), ...roundScoreUsers.keys()])].sort((a, b) => a - b);
  const minScoreRound = roundScoreUsers.size ? Math.min(...roundScoreUsers.keys()) : null;
  let startRound = timelineNums.length ? timelineNums[0] : 1;
  if (leagueCreatedMs != null && timelineNums.length > 0) {
    const eligibleStart = timelineNums.find(num => {
      if (roundScoreUsers.has(num)) return true;
      const doc = roundsByNum.get(num);
      if (doc?.status === 'open') return true;
      const kMs = toTimestampMs(doc?.kickoffAt);
      const cMs = toTimestampMs(doc?.closedAt);
      if ((kMs != null && kMs >= leagueCreatedMs) || (cMs != null && cMs >= leagueCreatedMs)) return true;
      const offDoc = officialByNum.get(num);
      return Boolean(offDoc?.officialKickoffMs != null && offDoc.officialKickoffMs >= leagueCreatedMs);
    });
    startRound = eligibleStart != null ? eligibleStart : Math.max(...timelineNums) + 1;
    if (minScoreRound != null) startRound = Math.min(startRound, minScoreRound);
  }

  const statsByUid = new Map(sortedMembers.map(member => [member.uid, {
    uid: member.uid,
    displayName: member.displayName,
    played: 0,
    wins: 0,
    draws: 0,
    losses: 0,
    byes: 0,
    fantasyFor: 0,
    fantasyAgainst: 0,
    fantasyDiff: 0,
    h2hPoints: 0
  }]));

  if (sortedMembers.length < 2) {
    const standings = [...statsByUid.values()].sort((a, b) =>
      a.displayName.localeCompare(b.displayName, 'it')
    );
    return {
      startRound,
      cycleLength: 0,
      cohortsChanged: false,
      alignedToSerieA: hasOfficialTimeline,
      truncatedAtOfficialEnd: false,
      unscheduledCycleRounds: 0,
      rounds: [],
      standings,
      totalMembers: sortedMembers.length
    };
  }

  const maxKnownRound = Math.max(
    startRound,
    ...(roundsByNum.size ? roundsByNum.keys() : [startRound]),
    ...(roundScoreUsers.size ? roundScoreUsers.keys() : [startRound])
  );

  const activeUids = new Set();
  let prevCohortKey = '';
  let prevCohortUids = new Set();
  let prevRoundMatchKeys = [];
  let epoch = null;
  let cohortsChanged = false;
  let truncatedAtOfficialEnd = false;
  let unscheduledCycleRounds = 0;
  const scheduledRounds = [];
  const safetyLimit = hasOfficialTimeline
    ? Math.max(maxOfficialRound || SERIE_A_TOTAL_ROUNDS, maxKnownRound)
    : startRound + 80;

  if (hasOfficialTimeline && startRound > maxOfficialRound && !roundsByNum.has(startRound) && !roundScoreUsers.has(startRound)) {
    const baseLen = buildBergerAndataRounds(sortedMembers.map(m => m.uid)).length * 2;
    return {
      startRound,
      cycleLength: baseLen,
      cohortsChanged: false,
      alignedToSerieA: true,
      truncatedAtOfficialEnd: true,
      unscheduledCycleRounds: baseLen,
      rounds: [],
      standings: [...statsByUid.values()].sort((a, b) => a.displayName.localeCompare(b.displayName, 'it')),
      totalMembers: sortedMembers.length
    };
  }

  for (let r = startRound; r <= safetyLimit; r++) {
    const rDoc = roundsByNum.get(r) || null;
    const offDoc = officialByNum.get(r) || null;
    const kickoffMs = toTimestampMs(rDoc?.kickoffAt);
    const closedMs = toTimestampMs(rDoc?.closedAt);
    const scoredUsersForRound = roundScoreUsers.get(r);
    const hasScoredDocs = Boolean(scoredUsersForRound && scoredUsersForRound.size > 0);
    const isLocked = Boolean(
      (rDoc && (rDoc.status === 'closed' || (kickoffMs != null && kickoffMs <= nowMs)))
      || hasScoredDocs
    );
    const lockMs = kickoffMs ?? closedMs ?? offDoc?.officialKickoffMs ?? leagueCreatedMs ?? nowMs;

    for (const member of sortedMembers) {
      if (activeUids.has(member.uid)) continue;
      if (!isLocked) {
        activeUids.add(member.uid);
      } else if (member.joinedAtMs <= lockMs || scoredUsersForRound?.has(member.uid)) {
        activeUids.add(member.uid);
      }
    }

    const cohort = sortedMembers.filter(m => activeUids.has(m.uid));
    if (cohort.length < 2) {
      if (isLocked || r <= maxKnownRound) {
        scheduledRounds.push({
          roundNumber: r,
          roundId: String(r),
          leg: 'Attesa',
          officialRoundNumber: offDoc?.roundNumber || (r <= SERIE_A_TOTAL_ROUNDS ? r : null),
          officialLeg: offDoc?.leg || (r <= SERIE_A_ANDATA_ROUNDS ? 'Andata' : r <= SERIE_A_TOTAL_ROUNDS ? 'Ritorno' : null),
          officialKickoffAt: offDoc?.officialKickoffAt || null,
          officialKickoffRomeLabel: offDoc?.officialKickoffRomeLabel || '',
          officialMatchTitle: offDoc?.firstMatchTitle || '',
          cycleNumber: 1,
          cohortSize: cohort.length,
          status: 'waiting',
          kickoffAt: rDoc?.kickoffAt || offDoc?.officialKickoffAt || null,
          matches: [],
          byeUid: cohort[0]?.uid || null,
          byeName: cohort[0]?.displayName || null
        });
        continue;
      }
      break;
    }

    const cohortUids = cohort.map(m => m.uid);
    const cohortKey = cohortUids.join('|');
    if (cohortKey !== prevCohortKey) {
      if (prevCohortKey) cohortsChanged = true;
      const newlyAddedUids = prevCohortKey ? cohortUids.filter(u => !prevCohortUids.has(u)) : [];
      const baseRounds = buildBergerAndataRounds(cohortUids);
      const startIndex = prevCohortKey
        ? pickTransitionStartIndex(baseRounds, newlyAddedUids, prevRoundMatchKeys)
        : 0;
      const cycle = buildRoundCycleFromStart(baseRounds, startIndex);
      epoch = {
        startRound: r,
        cohortUids,
        roundsPerLeg: baseRounds.length,
        cycleLength: cycle.length,
        cycle,
        isNewJoinEpoch: Boolean(prevCohortKey)
      };
      prevCohortKey = cohortKey;
      prevCohortUids = new Set(cohortUids);
    }

    const offset = r - epoch.startRound;
    const posInCycle = offset % epoch.cycleLength;
    const cycleNumber = Math.floor(offset / epoch.cycleLength) + 1;
    const slotSpec = epoch.cycle[posInCycle];
    prevRoundMatchKeys = slotSpec.matches.map(m => pairKey(m.homeUid, m.awayUid));

    const roundScored = Boolean(
      (rDoc?.status === 'closed' && (rDoc?.scoringComplete === true || hasScoredDocs))
      || hasScoredDocs
    );
    const roundState = roundScored
      ? 'scored'
      : rDoc?.status === 'closed'
        ? 'pending_score'
        : (rDoc && kickoffMs != null && kickoffMs <= nowMs)
          ? 'live'
          : rDoc
            ? 'open'
            : 'scheduled';

    const matches = slotSpec.matches.map(m => {
      const homeMember = memberByUid.get(m.homeUid);
      const awayMember = memberByUid.get(m.awayUid);
      if (!roundScored) {
        return {
          homeUid: m.homeUid,
          awayUid: m.awayUid,
          homeName: homeMember?.displayName || m.homeUid,
          awayName: awayMember?.displayName || m.awayUid,
          homePoints: null,
          awayPoints: null,
          homeH2H: null,
          awayH2H: null,
          winner: null
        };
      }
      const homePoints = pointsByRoundUid.get(`${r}_${m.homeUid}`) ?? 0;
      const awayPoints = pointsByRoundUid.get(`${r}_${m.awayUid}`) ?? 0;
      let homeH2H = H2H_POINTS.draw;
      let awayH2H = H2H_POINTS.draw;
      let winner = 'draw';
      if (homePoints > awayPoints) {
        homeH2H = H2H_POINTS.win;
        awayH2H = H2H_POINTS.loss;
        winner = 'home';
      } else if (awayPoints > homePoints) {
        homeH2H = H2H_POINTS.loss;
        awayH2H = H2H_POINTS.win;
        winner = 'away';
      }
      const homeStat = statsByUid.get(m.homeUid);
      const awayStat = statsByUid.get(m.awayUid);
      if (homeStat) {
        homeStat.played += 1;
        if (winner === 'home') homeStat.wins += 1;
        else if (winner === 'draw') homeStat.draws += 1;
        else homeStat.losses += 1;
        homeStat.fantasyFor += homePoints;
        homeStat.fantasyAgainst += awayPoints;
        homeStat.fantasyDiff = homeStat.fantasyFor - homeStat.fantasyAgainst;
        homeStat.h2hPoints += homeH2H;
      }
      if (awayStat) {
        awayStat.played += 1;
        if (winner === 'away') awayStat.wins += 1;
        else if (winner === 'draw') awayStat.draws += 1;
        else awayStat.losses += 1;
        awayStat.fantasyFor += awayPoints;
        awayStat.fantasyAgainst += homePoints;
        awayStat.fantasyDiff = awayStat.fantasyFor - awayStat.fantasyAgainst;
        awayStat.h2hPoints += awayH2H;
      }
      return {
        homeUid: m.homeUid,
        awayUid: m.awayUid,
        homeName: homeMember?.displayName || m.homeUid,
        awayName: awayMember?.displayName || m.awayUid,
        homePoints,
        awayPoints,
        homeH2H,
        awayH2H,
        winner
      };
    });

    if (slotSpec.byeUid && roundScored) {
      const byeStat = statsByUid.get(slotSpec.byeUid);
      if (byeStat) byeStat.byes += 1;
    }

    scheduledRounds.push({
      roundNumber: r,
      roundId: String(r),
      leg: slotSpec.leg,
      officialRoundNumber: offDoc?.roundNumber || (r <= SERIE_A_TOTAL_ROUNDS ? r : null),
      officialLeg: offDoc?.leg || (r <= SERIE_A_ANDATA_ROUNDS ? 'Andata' : r <= SERIE_A_TOTAL_ROUNDS ? 'Ritorno' : null),
      officialKickoffAt: offDoc?.officialKickoffAt || null,
      officialKickoffRomeLabel: offDoc?.officialKickoffRomeLabel || '',
      officialMatchTitle: offDoc?.firstMatchTitle || '',
      cycleNumber,
      cohortSize: cohort.length,
      isNewJoinEpoch: epoch.isNewJoinEpoch && offset === 0,
      status: roundState,
      kickoffAt: rDoc?.kickoffAt || offDoc?.officialKickoffAt || null,
      kickoffSource: rDoc?.kickoffAt ? 'fantasy' : (offDoc?.officialKickoffAt ? 'official' : 'none'),
      matches,
      byeUid: slotSpec.byeUid,
      byeName: slotSpec.byeUid ? (memberByUid.get(slotSpec.byeUid)?.displayName || slotSpec.byeUid) : null
    });

    const cycleTargetEnd = epoch.startRound + epoch.cycleLength - 1;
    if (cohort.length === sortedMembers.length && r >= Math.max(maxKnownRound, cycleTargetEnd)) {
      break;
    }
    if (hasOfficialTimeline && r === safetyLimit && cycleTargetEnd > safetyLimit) {
      truncatedAtOfficialEnd = true;
      unscheduledCycleRounds = cycleTargetEnd - safetyLimit;
    }
  }

  const standings = [...statsByUid.values()].sort((a, b) =>
    b.h2hPoints - a.h2hPoints
    || b.fantasyDiff - a.fantasyDiff
    || b.fantasyFor - a.fantasyFor
    || b.wins - a.wins
    || a.displayName.localeCompare(b.displayName, 'it')
  );

  return {
    startRound,
    cycleLength: epoch?.cycleLength || 0,
    cohortsChanged,
    alignedToSerieA: hasOfficialTimeline,
    truncatedAtOfficialEnd,
    unscheduledCycleRounds,
    rounds: scheduledRounds,
    standings,
    totalMembers: sortedMembers.length
  };
}

export function generateCustomBergerSchedule({
  league = null,
  selectedMembers = [],
  rounds = [],
  scores = [],
  adjustments = [],
  officialRounds = [],
  startRound = 1,
  nowMs = Date.now()
} = {}) {
  const leagueCreatedMs = toTimestampMs(league?.createdAt);
  const memberByUid = new Map();
  for (const raw of selectedMembers || []) {
    const uid = String(raw?.uid ?? '');
    if (!uid || memberByUid.has(uid)) continue;
    const joinedAtMs = toTimestampMs(raw?.joinedAt) ?? leagueCreatedMs ?? 0;
    memberByUid.set(uid, {
      ...raw,
      uid,
      displayName: String(raw?.displayName || uid),
      joinedAtMs
    });
  }
  const orderedMembers = [...memberByUid.values()];
  const statsByUid = new Map(orderedMembers.map(member => [member.uid, {
    uid: member.uid,
    displayName: member.displayName,
    played: 0,
    wins: 0,
    draws: 0,
    losses: 0,
    byes: 0,
    fantasyFor: 0,
    fantasyAgainst: 0,
    fantasyDiff: 0,
    h2hPoints: 0
  }]));

  const cleanStart = Number.isInteger(Number(startRound)) && Number(startRound) >= 1
    ? Number(startRound)
    : 1;

  if (orderedMembers.length < 2) {
    return {
      isCustomSchedule: true,
      selectedUids: orderedMembers.map(m => m.uid),
      startRound: cleanStart,
      cycleLength: 0,
      cohortsChanged: false,
      alignedToSerieA: (officialRounds || []).length > 0,
      truncatedAtOfficialEnd: false,
      unscheduledCycleRounds: 0,
      rounds: [],
      standings: [...statsByUid.values()].sort((a, b) => a.displayName.localeCompare(b.displayName, 'it')),
      totalMembers: orderedMembers.length
    };
  }

  const roundsByNum = new Map();
  for (const r of rounds || []) {
    const id = String(r?.id ?? r?.roundId ?? '').trim();
    if (!/^[1-9]\d?$/.test(id)) continue;
    roundsByNum.set(Number(id), {...r, roundNum: Number(id)});
  }

  const officialByNum = new Map();
  for (const off of officialRounds || []) {
    const num = Number(off?.roundNumber ?? off?.roundId ?? off?.id);
    if (!Number.isInteger(num) || num < 1) continue;
    const officialKickoffMs = toTimestampMs(off?.kickoffMs ?? off?.kickoffAt ?? off?.kickoffIso ?? off?.firstKickoffUtcIso);
    officialByNum.set(num, {
      roundNumber: num,
      leg: off?.leg || (num <= SERIE_A_ANDATA_ROUNDS ? 'Andata' : 'Ritorno'),
      officialKickoffMs,
      officialKickoffAt: off?.kickoffIso || off?.firstKickoffUtcIso || off?.kickoffAt || null,
      officialKickoffRomeLabel: off?.kickoffRomeLabel || '',
      firstMatchTitle: off?.firstMatchTitle || ''
    });
  }

  const roundScoreUsers = new Map();
  const pointsByRoundUid = new Map();
  for (const score of scores || []) {
    const roundStr = String(score?.roundId ?? '').trim();
    const uid = String(score?.uid ?? '');
    const pts = Number(score?.points ?? 0);
    if (!/^[1-9]\d?$/.test(roundStr) || !uid || !Number.isFinite(pts)) continue;
    const roundNum = Number(roundStr);
    const key = `${roundNum}_${uid}`;
    pointsByRoundUid.set(key, (pointsByRoundUid.get(key) || 0) + pts);
    if (!roundScoreUsers.has(roundNum)) roundScoreUsers.set(roundNum, new Set());
    roundScoreUsers.get(roundNum).add(uid);
  }
  for (const adj of adjustments || []) {
    const roundStr = String(adj?.roundId ?? '').trim();
    const uid = String(adj?.uid ?? '');
    const delta = Number(adj?.delta ?? 0);
    if (!/^[1-9]\d?$/.test(roundStr) || !uid || !Number.isFinite(delta)) continue;
    const roundNum = Number(roundStr);
    const key = `${roundNum}_${uid}`;
    pointsByRoundUid.set(key, (pointsByRoundUid.get(key) || 0) + delta);
    if (!roundScoreUsers.has(roundNum)) roundScoreUsers.set(roundNum, new Set());
    roundScoreUsers.get(roundNum).add(uid);
  }

  const baseRounds = buildBergerAndataRounds(orderedMembers.map(m => m.uid));
  const cycle = buildRoundCycleFromStart(baseRounds, 0);
  const scheduledRounds = [];

  for (let idx = 0; idx < cycle.length; idx++) {
    const r = cleanStart + idx;
    const slotSpec = cycle[idx];
    const rDoc = roundsByNum.get(r) || null;
    const offDoc = officialByNum.get(r) || null;
    const kickoffMs = toTimestampMs(rDoc?.kickoffAt);
    const scoredUsersForRound = roundScoreUsers.get(r);
    const hasScoredDocs = Boolean(scoredUsersForRound && scoredUsersForRound.size > 0);
    const roundScored = Boolean(
      (rDoc?.status === 'closed' && (rDoc?.scoringComplete === true || hasScoredDocs))
      || hasScoredDocs
    );
    const roundState = roundScored
      ? 'scored'
      : rDoc?.status === 'closed'
        ? 'pending_score'
        : (rDoc && kickoffMs != null && kickoffMs <= nowMs)
          ? 'live'
          : rDoc
            ? 'open'
            : 'scheduled';

    const matches = slotSpec.matches.map(m => {
      const homeMember = memberByUid.get(m.homeUid);
      const awayMember = memberByUid.get(m.awayUid);
      if (!roundScored) {
        return {
          homeUid: m.homeUid,
          awayUid: m.awayUid,
          homeName: homeMember?.displayName || m.homeUid,
          awayName: awayMember?.displayName || m.awayUid,
          homePoints: null,
          awayPoints: null,
          homeH2H: null,
          awayH2H: null,
          winner: null
        };
      }
      const homePoints = pointsByRoundUid.get(`${r}_${m.homeUid}`) ?? 0;
      const awayPoints = pointsByRoundUid.get(`${r}_${m.awayUid}`) ?? 0;
      let homeH2H = H2H_POINTS.draw;
      let awayH2H = H2H_POINTS.draw;
      let winner = 'draw';
      if (homePoints > awayPoints) {
        homeH2H = H2H_POINTS.win;
        awayH2H = H2H_POINTS.loss;
        winner = 'home';
      } else if (awayPoints > homePoints) {
        homeH2H = H2H_POINTS.loss;
        awayH2H = H2H_POINTS.win;
        winner = 'away';
      }
      const homeStat = statsByUid.get(m.homeUid);
      const awayStat = statsByUid.get(m.awayUid);
      if (homeStat) {
        homeStat.played += 1;
        if (winner === 'home') homeStat.wins += 1;
        else if (winner === 'draw') homeStat.draws += 1;
        else homeStat.losses += 1;
        homeStat.fantasyFor += homePoints;
        homeStat.fantasyAgainst += awayPoints;
        homeStat.fantasyDiff = homeStat.fantasyFor - homeStat.fantasyAgainst;
        homeStat.h2hPoints += homeH2H;
      }
      if (awayStat) {
        awayStat.played += 1;
        if (winner === 'away') awayStat.wins += 1;
        else if (winner === 'draw') awayStat.draws += 1;
        else awayStat.losses += 1;
        awayStat.fantasyFor += awayPoints;
        awayStat.fantasyAgainst += homePoints;
        awayStat.fantasyDiff = awayStat.fantasyFor - awayStat.fantasyAgainst;
        awayStat.h2hPoints += awayH2H;
      }
      return {
        homeUid: m.homeUid,
        awayUid: m.awayUid,
        homeName: homeMember?.displayName || m.homeUid,
        awayName: awayMember?.displayName || m.awayUid,
        homePoints,
        awayPoints,
        homeH2H,
        awayH2H,
        winner
      };
    });

    if (slotSpec.byeUid && roundScored) {
      const byeStat = statsByUid.get(slotSpec.byeUid);
      if (byeStat) byeStat.byes += 1;
    }

    scheduledRounds.push({
      roundNumber: r,
      roundId: String(r),
      leg: slotSpec.leg,
      officialRoundNumber: offDoc?.roundNumber || (r <= SERIE_A_TOTAL_ROUNDS ? r : null),
      officialLeg: offDoc?.leg || (r <= SERIE_A_ANDATA_ROUNDS ? 'Andata' : r <= SERIE_A_TOTAL_ROUNDS ? 'Ritorno' : null),
      officialKickoffAt: offDoc?.officialKickoffAt || null,
      officialKickoffRomeLabel: offDoc?.officialKickoffRomeLabel || '',
      officialMatchTitle: offDoc?.firstMatchTitle || '',
      cycleNumber: 1,
      cohortSize: orderedMembers.length,
      isNewJoinEpoch: false,
      status: roundState,
      kickoffAt: rDoc?.kickoffAt || offDoc?.officialKickoffAt || null,
      kickoffSource: rDoc?.kickoffAt ? 'fantasy' : (offDoc?.officialKickoffAt ? 'official' : 'none'),
      matches,
      byeUid: slotSpec.byeUid,
      byeName: slotSpec.byeUid ? (memberByUid.get(slotSpec.byeUid)?.displayName || slotSpec.byeUid) : null
    });
  }

  const standings = [...statsByUid.values()].sort((a, b) =>
    b.h2hPoints - a.h2hPoints
    || b.fantasyDiff - a.fantasyDiff
    || b.fantasyFor - a.fantasyFor
    || b.wins - a.wins
    || a.displayName.localeCompare(b.displayName, 'it')
  );

  return {
    isCustomSchedule: true,
    selectedUids: orderedMembers.map(m => m.uid),
    startRound: cleanStart,
    cycleLength: cycle.length,
    cohortsChanged: false,
    alignedToSerieA: officialByNum.size > 0,
    truncatedAtOfficialEnd: false,
    unscheduledCycleRounds: 0,
    rounds: scheduledRounds,
    standings,
    totalMembers: orderedMembers.length
  };
}



