import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  EVENT_POINTS, OFFICIAL_GOALS_BY_PLAYER_ID, RULES,
  computeStandings, isGoalkeeper, officialGoalsFor, playerPrice,
  rosterSummary, scoreLineup, validateLineup, validateOfficialTabellinoUrl,
  validateRoster, validateTrade
} from '../game-rules.js';
import {uniqueCatalogPlayers} from '../catalog-players.js';

const catalog = JSON.parse(fs.readFileSync(new URL('../catalogo-serie-a-2026-27.json', import.meta.url), 'utf8'));
const players = uniqueCatalogPlayers(catalog.teams).map(p => ({...p, id: String(p.id), teamId: String(p.teamId)}));
const playersById = new Map(players.map(p => [p.id, p]));

function pickBalancedRoster(countGk = 2, countField = 8, priceFn = () => 5) {
  const clubCounts = new Map();
  const picked = [];
  const gks = players.filter(p => isGoalkeeper(p) && priceFn(p) === 5);
  const movs = players.filter(p => !isGoalkeeper(p) && priceFn(p) === 5);
  for (const p of gks) {
    if (picked.filter(isGoalkeeper).length >= countGk) break;
    const c = clubCounts.get(p.teamId) || 0;
    if (c >= 3) continue;
    picked.push(p);
    clubCounts.set(p.teamId, c + 1);
  }
  for (const p of movs) {
    if (picked.filter(x => !isGoalkeeper(x)).length >= countField) break;
    const c = clubCounts.get(p.teamId) || 0;
    if (c >= 3) continue;
    picked.push(p);
    clubCounts.set(p.teamId, c + 1);
  }
  return picked;
}

test('Catalog integrity: 14 teams, 215 unique players, 21/21 official goals reconciled', () => {
  assert.equal(catalog.teamCount, 14);
  assert.equal(players.length, 215);
  const goalIds = Object.keys(OFFICIAL_GOALS_BY_PLAYER_ID);
  assert.equal(goalIds.length, 21);
  for (const id of goalIds) {
    assert.ok(playersById.has(id), `Goal player ID ${id} must exist in catalog`);
  }
  const withoutPhoto = catalog.teams.flatMap(t => t.players).filter(p => !p.photo);
  assert.equal(withoutPhoto.length, 7);
});

test('Pricing formula: 5 base + 1 per 3 goals, clamp 5..15, default 5 if missing', () => {
  assert.equal(playerPrice('unknown-id', {}), 5);
  assert.equal(playerPrice('p', {p: -3}), 5);
  assert.equal(playerPrice('p', {p: 2.7}), 5);
  assert.equal(playerPrice('p', {p: 0}), 5);
  assert.equal(playerPrice('p', {p: 2}), 5);
  assert.equal(playerPrice('p', {p: 3}), 6);
  assert.equal(playerPrice('p', {p: 5}), 6);
  assert.equal(playerPrice('p', {p: 6}), 7);
  assert.equal(playerPrice('p', {p: 29}), 14);
  assert.equal(playerPrice('p', {p: 30}), 15);
  assert.equal(playerPrice('p', {p: 60}), 15);
  // Real catalog top scorer 2025/26 (29 goals -> 5 + floor(29/3) = 14)
  assert.equal(officialGoalsFor('10113058'), 29);
  assert.equal(playerPrice('10113058'), 14);
  assert.equal(officialGoalsFor('non-scorer-id'), null);
});

test('Roster validation: 10 players (2 POR, 8 MOV), max 3 per club, budget 100', () => {
  const valid = pickBalancedRoster(2, 8, playerPrice);
  assert.equal(valid.length, 10);
  const res = validateRoster(valid.map(p => p.id), playersById, playerPrice, {requireComplete: true});
  assert.equal(res.ok, true);
  assert.equal(res.complete, true);
  assert.equal(res.goalkeepers, 2);
  assert.equal(res.fieldPlayers, 8);
  assert.ok(res.spent <= 100);

  // Incomplete rejected when requireComplete
  const incomplete = validateRoster(valid.slice(0, 9).map(p => p.id), playersById, playerPrice, {requireComplete: true});
  assert.equal(incomplete.ok, false);
  assert.equal(incomplete.code, 'incomplete-roster');

  // Duplicates rejected
  const dup = validateRoster([...valid.slice(0, 9).map(p => p.id), valid[0].id], playersById, playerPrice);
  assert.equal(dup.ok, false);
  assert.equal(dup.code, 'roster-size-or-duplicates');

  // Unknown player rejected
  const unknown = validateRoster(['999999999'], playersById, playerPrice);
  assert.equal(unknown.ok, false);
  assert.equal(unknown.code, 'unknown-player');

  // 3rd goalkeeper rejected
  const threeGk = players.filter(isGoalkeeper).slice(0, 3).map(p => p.id);
  const gkRes = validateRoster(threeGk, playersById, () => 5);
  assert.equal(gkRes.ok, false);
  assert.equal(gkRes.code, 'too-many-goalkeepers');

  // 9th field player rejected
  const nineMov = players.filter(p => !isGoalkeeper(p)).slice(0, 9).map(p => p.id);
  const movRes = validateRoster(nineMov, playersById, () => 5);
  assert.equal(movRes.ok, false);
  assert.equal(movRes.code, 'too-many-field-players');

  // 4th player from same club rejected (choose 4 field players so role limit does not trigger first)
  const clubTeam = catalog.teams.find(t => t.players.filter(p => !isGoalkeeper(p)).length >= 4);
  const fourSameClub = clubTeam.players.filter(p => !isGoalkeeper(p)).slice(0, 4).map(p => String(p.id));
  const clubRes = validateRoster(fourSameClub, playersById, () => 5);
  assert.equal(clubRes.ok, false);
  assert.equal(clubRes.code, 'club-limit');

  // Over budget rejected (101 credits), exact budget 100 accepted
  const expensiveMap = new Map(valid.map((p, i) => [p.id, i === 0 ? 11 : 10]));
  const overBudget = validateRoster(valid.map(p => p.id), playersById, p => expensiveMap.get(p.id));
  assert.equal(overBudget.ok, false);
  assert.equal(overBudget.code, 'over-budget');
  const exactBudget = validateRoster(valid.map(p => p.id), playersById, () => 10);
  assert.equal(exactBudget.ok, true);
  assert.equal(exactBudget.spent, 100);
  assert.equal(exactBudget.remaining, 0);
});

test('Lineup validation: 1 POR + 4 MOV from roster, captain must be a starter', () => {
  const roster = pickBalancedRoster(2, 8, playerPrice);
  const rosterIds = roster.map(p => p.id);
  const gks = roster.filter(isGoalkeeper).map(p => p.id);
  const movs = roster.filter(p => !isGoalkeeper(p)).map(p => p.id);

  assert.equal(validateLineup([gks[0], ...movs.slice(0, 4)], movs[0], rosterIds, playersById).ok, true);
  assert.equal(validateLineup([gks[0], gks[1], ...movs.slice(0, 3)], gks[0], rosterIds, playersById).code, 'lineup-keeper-count');
  assert.equal(validateLineup(movs.slice(0, 5), movs[0], rosterIds, playersById).code, 'lineup-keeper-count');
  assert.equal(validateLineup([gks[0], ...movs.slice(0, 3)], gks[0], rosterIds, playersById).code, 'lineup-size');
  assert.equal(validateLineup([gks[0], ...movs.slice(0, 4)], movs[7], rosterIds, playersById).code, 'captain-not-starter');
  const outsider = players.find(p => !rosterIds.includes(p.id));
  assert.equal(validateLineup([gks[0], ...movs.slice(0, 3), outsider.id], gks[0], rosterIds, playersById).code, 'lineup-not-in-roster');
});

test('Scoring rules: +3 goal, -2 ownGoal, -1 yellow, -3 red; captain doubles positives only', () => {
  assert.deepEqual(EVENT_POINTS, {goal: 3, ownGoal: -2, yellow: -1, red: -3});
  const starters = ['gk', 'p1', 'p2', 'p3', 'p4'];
  const events = [
    {playerId: 'p1', type: 'goal'},     // captain: +6
    {playerId: 'p1', type: 'yellow'},   // captain: -1 (not doubled!)
    {playerId: 'p1', type: 'ownGoal'},  // captain: -2 (not doubled!)
    {playerId: 'p1', type: 'red'},      // captain: -3 (not doubled!)
    {playerId: 'p2', type: 'goal'},     // +3
    {playerId: 'p3', type: 'yellow'},   // -1
    {playerId: 'bench', type: 'goal'},  // ignored (not starter)
    {playerId: 'gk', type: 'assist'},   // ignored (not in official rules)
    {playerId: 'gk', type: 'bonus'},    // ignored (no goalkeeper bonus)
    {playerId: 'gk', type: 'rating'}    // ignored (no ratings)
  ];
  const result = scoreLineup(events, starters, 'p1');
  assert.equal(result.byPlayer.get('p1'), 0); // 6 - 1 - 2 - 3
  assert.equal(result.byPlayer.get('p2'), 3);
  assert.equal(result.byPlayer.get('p3'), -1);
  assert.equal(result.byPlayer.get('gk'), 0);
  assert.equal(result.points, 2);

  // Captain with 2 goals -> +12
  const capGoals = scoreLineup([{playerId: 'p1', type: 'goal'}, {playerId: 'p1', type: 'goal'}], starters, 'p1');
  assert.equal(capGoals.points, 12);
  // Captain with only penalties -> not doubled
  const capPen = scoreLineup([{playerId: 'p1', type: 'red'}], starters, 'p1');
  assert.equal(capPen.points, -3);
});

test('Bilateral trade validation enforces ownership, roles, clubs, budget, and transfer limit', () => {
  const pool = players.filter(p => !isGoalkeeper(p) && playerPrice(p) === 5);
  const gks = players.filter(p => isGoalkeeper(p) && playerPrice(p) === 5);
  const makeTeam = (gkStart, movStart) => {
    const picked = [];
    const clubs = new Map();
    for (const p of gks.slice(gkStart)) {
      if (picked.filter(isGoalkeeper).length >= 2) break;
      const c = clubs.get(p.teamId) || 0;
      if (c >= 3) continue;
      picked.push(p); clubs.set(p.teamId, c + 1);
    }
    for (const p of pool.slice(movStart)) {
      if (picked.some(x => x.id === p.id)) continue;
      if (picked.filter(x => !isGoalkeeper(x)).length >= 8) break;
      const c = clubs.get(p.teamId) || 0;
      if (c >= 3) continue;
      picked.push(p); clubs.set(p.teamId, c + 1);
    }
    return picked.map(p => p.id);
  };

  const fromIds = makeTeam(0, 0);
  const toIds = makeTeam(4, 25);
  const countClub = (ids, teamId) => ids.filter(id => playersById.get(id)?.teamId === teamId).length;
  const fromMov = fromIds.find(id => !isGoalkeeper(playersById.get(id)) && !toIds.includes(id) && countClub(toIds, playersById.get(id).teamId) < 3);
  const toMov = toIds.find(id => !isGoalkeeper(playersById.get(id)) && !fromIds.includes(id) && countClub(fromIds, playersById.get(id).teamId) < 3);
  const toGk = toIds.find(id => isGoalkeeper(playersById.get(id)) && !fromIds.includes(id));

  assert.ok(fromMov && toMov && toGk, 'Test fixtures must find valid swap candidates');
  const ok = validateTrade(fromIds, toIds, fromMov, toMov, playersById, () => 5, {fromTransfers: 2, toTransfers: 2});
  assert.equal(ok.ok, true);
  assert.equal(ok.nextFrom.length, 10);
  assert.equal(ok.nextTo.length, 10);
  assert.ok(ok.nextFrom.includes(toMov) && !ok.nextFrom.includes(fromMov));
  assert.ok(ok.nextTo.includes(fromMov) && !ok.nextTo.includes(toMov));

  // Role mismatch rejected
  const roleMismatch = validateTrade(fromIds, toIds, fromMov, toGk, playersById, () => 5);
  assert.equal(roleMismatch.ok, false);

  // Transfer limit reached rejected for either side
  assert.equal(validateTrade(fromIds, toIds, fromMov, toMov, playersById, () => 5, {fromTransfers: 3, toTransfers: 0}).code, 'transfer-limit');
  assert.equal(validateTrade(fromIds, toIds, fromMov, toMov, playersById, () => 5, {fromTransfers: 0, toTransfers: 3}).code, 'transfer-limit');

  // Missing ownership rejected
  assert.equal(validateTrade(fromIds, toIds, toMov, fromMov, playersById, () => 5).code, 'from-missing-player');

  // Same player rejected
  assert.equal(validateTrade(fromIds, toIds, fromMov, fromMov, playersById, () => 5).code, 'invalid-trade-players');

  // Budget break rejected
  const overBudgetPrice = p => (p.id === toMov ? 65 : 5);
  assert.equal(validateTrade(fromIds, toIds, fromMov, toMov, playersById, overBudgetPrice).ok, false);
});

test('Official match-sheet URL validation', () => {
  assert.equal(validateOfficialTabellinoUrl('https://divisionecalcioa5.it/partita/?match_id=123'), true);
  assert.equal(validateOfficialTabellinoUrl('http://divisionecalcioa5.it/partita/?match_id=123'), false);
  assert.equal(validateOfficialTabellinoUrl('https://evil.example/partita/?match_id=123'), false);
  assert.equal(validateOfficialTabellinoUrl('https://divisionecalcioa5.it/serie-a/'), false);
  assert.equal(validateOfficialTabellinoUrl('javascript:alert(1)'), false);
  assert.equal(validateOfficialTabellinoUrl('https://user:pass@divisionecalcioa5.it/partita/?match_id=1'), false);
});

test('Standings computation aggregates round scores and append-only adjustments', () => {
  const members = [
    {uid: 'a', displayName: 'Alice'},
    {uid: 'b', displayName: 'Bruno'}
  ];
  const scores = [
    {uid: 'a', roundId: '1', points: 9},
    {uid: 'b', roundId: '1', points: 6},
    {uid: 'a', roundId: '2', points: 3},
    {uid: 'b', roundId: '2', points: 8}
  ];
  const adjustments = [{uid: 'b', roundId: '2', delta: -1}];
  const table = computeStandings(members, scores, adjustments, '2');
  assert.equal(table[0].uid, 'b');
  assert.equal(table[0].totalPoints, 13);
  assert.equal(table[0].roundPoints, 7);
  assert.equal(table[1].uid, 'a');
  assert.equal(table[1].totalPoints, 12);
  assert.equal(table[1].roundPoints, 3);
});

test('Security invariants: rules scope admin strictly and prohibit admin trade settlement', () => {
  const rulesText = fs.readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8');
  const gameText = fs.readFileSync(new URL('../game.js', import.meta.url), 'utf8');
  const indexText = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');

  assert.match(rulesText, /u7280500384@gmail\.com/);
  assert.match(rulesText, /email_verified == true/);
  assert.match(rulesText, /settledBy == 'bilateral-consent'/);
  assert.match(rulesText, /match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;/);

  // Ensure no admin trade settlement remains in UI or game.js
  assert.doesNotMatch(gameText, /function settleTrade\b/);
  assert.doesNotMatch(gameText, /data-settle-trade/);
  assert.doesNotMatch(indexText, /id="gameAdminTrades"/);
  assert.doesNotMatch(indexText, /Scambi accettati da completare/);
  // Ensure no unsafe DOM/dialog APIs introduced
  assert.doesNotMatch(gameText, /innerHTML|outerHTML|document\.write|window\.alert|window\.confirm|window\.open/);
});

test('Per-league role isolation invariants in firestore.rules', () => {
  const rulesText = fs.readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8');

  // Helper definitions scoped to leagueId
  assert.match(rulesText, /function isLeagueOwner\(leagueId\)/);
  assert.match(rulesText, /function isLeagueAdmin\(leagueId\)/);
  assert.match(rulesText, /get\(memberPath\)\.data\.get\('role', 'member'\) == 'admin'/);

  // League update limited to owner with immutable ownerUid & createdAt
  assert.match(rulesText, /allow update: if isLeagueOwner\(leagueId\)/);
  assert.match(rulesText, /request\.resource\.data\.ownerUid == resource\.data\.ownerUid/);

  // Anti-escalation on member join & no self-demotion/self-removal
  assert.match(rulesText, /request\.resource\.data\.get\('role', 'owner'\) == 'owner'/);
  assert.match(rulesText, /request\.resource\.data\.get\('role', 'member'\) == 'member'/);
  assert.match(rulesText, /memberUid != request\.auth\.uid/);
  assert.match(rulesText, /request\.resource\.data\.role in \['member', 'admin'\]/);

  // Append-only adminLogs with verified actorEmail
  assert.match(rulesText, /match \/adminLogs\/\{logId\}/);
  assert.match(rulesText, /allow read: if isLeagueAdmin\(leagueId\) \|\| isVerifiedAdmin\(\);/);
  assert.match(rulesText, /request\.resource\.data\.actorEmail == request\.auth\.token\.email/);
  assert.match(rulesText, /request\.resource\.data\.action in \['rename_league', 'rotate_invite', 'promote_admin', 'demote_admin', 'remove_member'\]/);

  // Invite creation restricted to league owner; deletion allowed only when rotating away
  assert.match(rulesText, /getAfter\(\/databases\/\$\(database\)\/documents\/fantasyLeagues\/\$\(request\.resource\.data\.leagueId\)\)\.data\.ownerUid == request\.auth\.uid/);
  assert.match(rulesText, /getAfter\(\/databases\/\$\(database\)\/documents\/fantasyLeagues\/\$\(resource\.data\.leagueId\)\)\.data\.inviteCode != code/);

  // Atomic user-league index cleanup on member removal
  assert.match(rulesText, /!existsAfter\(\/databases\/\$\(database\)\/documents\/fantasyLeagues\/\$\(leagueId\)\/members\/\$\(uid\)\)/);

  // Lineups readable by league admin only inside their own league
  assert.match(rulesText, /allow read: if isVerifiedAdmin\(\) \|\| isLeagueAdmin\(leagueId\)/);

  // Global rounds/events remain strictly restricted to global verified admin
  assert.match(rulesText, /match \/fantasyRounds\/\{roundId\}[\s\S]*allow create: if isVerifiedAdmin\(\)/);
  assert.match(rulesText, /match \/events\/\{eventId\}[\s\S]*allow create: if isVerifiedAdmin\(\)/);
});

test('Hero logo, stronger tilt, and accessible mobile hamburger menu invariants', () => {
  const indexText = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const appText = fs.readFileSync(new URL('../app.js', import.meta.url), 'utf8');

  assert.ok(indexText.includes('https://i.ibb.co/k2sp4kSR/image-de89ce2f.png'), 'New hero logo URL must be present');
  assert.ok(!indexText.includes('https://i.ibb.co/h1YnBGyB/image-de89ce2f.jpg'), 'Old hero logo URL must be replaced');
  assert.match(indexText, /transform:\s*rotate\(6deg\)/);
  assert.match(indexText, /transform:\s*rotate\(-6deg\)/);

  assert.match(indexText, /id="mobileNavToggle"/);
  assert.match(indexText, /aria-controls="mobileNavMenu"/);
  assert.match(indexText, /aria-expanded="false"/);
  assert.match(indexText, /id="mobileNavMenu"[^>]*hidden/);
  assert.match(appText, /key === 'Escape'/);
  assert.match(appText, /mobileNavToggle\.focus\(\)/);
  assert.doesNotMatch(appText, /innerHTML|outerHTML|document\.write|window\.alert|window\.confirm|window\.open/);
});

test('League join fix, matches/corrections rules, WhatsApp invites, and futsal pitch invariants', () => {
  const rulesText = fs.readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8');
  const indexText = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const gameText = fs.readFileSync(new URL('../game.js', import.meta.url), 'utf8');

  // members: self-get allowed for joinLeague; list strictly limited to league members / global admin
  assert.match(rulesText, /allow get: if isOwner\(memberUid\) \|\| isLeagueMember\(leagueId\) \|\| isVerifiedAdmin\(\);/);
  assert.match(rulesText, /allow list: if isLeagueMember\(leagueId\) \|\| isVerifiedAdmin\(\);/);

  // fantasyInvites: optional non-sensitive leagueName, owner-only update
  assert.match(rulesText, /'leagueName'/);
  assert.match(rulesText, /allow update: if isLeagueOwner\(resource\.data\.leagueId\)/);

  // matches & corrections strictly limited to global verified admin and marked manualEntry == true
  assert.match(rulesText, /match \/matches\/\{matchId\}/);
  assert.match(rulesText, /request\.resource\.data\.manualEntry == true/);
  assert.match(rulesText, /match \/corrections\/\{corrId\}/);

  // WhatsApp sharing & ?invite= auto-fill without personal data
  assert.match(indexText, /id="shareLeagueWhatsapp"/);
  assert.match(indexText, /id="copyLeagueInviteMessage"/);
  assert.match(indexText, /id="invitePreviewBanner"/);
  assert.match(gameText, /https:\/\/wa\.me\/\?text=/);
  assert.match(gameText, /params\.get\('invite'\)/);
  assert.match(gameText, /url\.searchParams\.set\('invite', code\)/);

  // Partite e risultati & honest rating/feed disclosure
  assert.match(indexText, /id="partite"/);
  assert.match(indexText, /Voto non disponibile/);
  assert.match(indexText, /nessun feed automatico/i);

  // Futsal pitch lineup selector + accessible list mode
  assert.match(indexText, /id="futsalPitch"/);
  assert.match(indexText, /id="pitchBenchList"/);
  assert.match(indexText, /id="lineupModePitchBtn"/);
  assert.match(indexText, /id="lineupModeListBtn"/);
  assert.match(indexText, /id="pitchAccessibleChecklist"/);
  assert.match(indexText, /id="gameLeagueMemberLineups"/);
  assert.doesNotMatch(gameText, /innerHTML|outerHTML|document\.write|window\.alert|window\.confirm|window\.open/);
});


