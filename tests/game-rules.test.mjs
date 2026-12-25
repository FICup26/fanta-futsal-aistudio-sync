import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  EVENT_POINTS, H2H_POINTS, OFFICIAL_GOALS_BY_PLAYER_ID, RULES,
  computeStandings, generateCustomBergerSchedule, generateLeagueH2HSchedule,
  isGoalkeeper, officialGoalsFor, playerPrice, rosterSummary, scoreLineup,
  validateLineup, validateOfficialTabellinoUrl, validateRoster, validateTrade
} from '../game-rules.js';
import {uniqueCatalogPlayers} from '../catalog-players.js';

const catalog = JSON.parse(fs.readFileSync(new URL('../catalogo-serie-a-2026-27.json', import.meta.url), 'utf8'));
const players = uniqueCatalogPlayers(catalog.teams).map(p => ({...p, id: String(p.id), teamId: String(p.teamId)}));
const playersById = new Map(players.map(p => [p.id, p]));
function readRulesFile() {
  const upper = new URL('../Firestore.rules', import.meta.url);
  if (fs.existsSync(upper)) return fs.readFileSync(upper, 'utf8');
  return fs.readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8');
}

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
  const rulesText = readRulesFile();
  const gameText = fs.readFileSync(new URL('../game.js', import.meta.url), 'utf8');
  const indexText = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');

  assert.match(rulesText, /function isSuperAdmin\(\)/);
  assert.match(rulesText, /superAdmin/);
  assert.doesNotMatch(rulesText, /email_verified == true/);
  assert.doesNotMatch(rulesText, /u7280500384@gmail\.com/);
  assert.match(rulesText, /function isCurrentActorLabel\(/);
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
  const rulesText = readRulesFile();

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
  assert.match(rulesText, /allow read: if isLeagueAdmin\(leagueId\) \|\| isSuperAdmin\(\);/);
  assert.match(rulesText, /request\.resource\.data\.actorEmail == request\.auth\.token\.get\('email', ''\)/);
  assert.match(rulesText, /request\.resource\.data\.action in \['rename_league', 'rotate_invite', 'promote_admin', 'demote_admin', 'remove_member', 'archive_league', 'unarchive_league'\]/);

  // Invite creation restricted to league owner; deletion allowed only when rotating away
  assert.match(rulesText, /getAfter\(\/databases\/\$\(database\)\/documents\/fantasyLeagues\/\$\(request\.resource\.data\.leagueId\)\)\.data\.ownerUid == request\.auth\.uid/);
  assert.match(rulesText, /getAfter\(\/databases\/\$\(database\)\/documents\/fantasyLeagues\/\$\(resource\.data\.leagueId\)\)\.data\.inviteCode != code/);

  // Atomic user-league index cleanup on member removal
  assert.match(rulesText, /!existsAfter\(\/databases\/\$\(database\)\/documents\/fantasyLeagues\/\$\(leagueId\)\/members\/\$\(uid\)\)/);

  // Lineups readable by league admin only inside their own league
  assert.match(rulesText, /allow read: if isSuperAdmin\(\) \|\| isLeagueAdmin\(leagueId\)/);

  // Global rounds/events remain strictly restricted to global Super Admin (UID/claim)
  assert.match(rulesText, /match \/fantasyRounds\/\{roundId\}[\s\S]*allow create: if isSuperAdmin\(\)/);
  assert.match(rulesText, /match \/events\/\{eventId\}[\s\S]*allow create: if isSuperAdmin\(\)/);
});

test('Brand crest, 5-tab navigation, and accessible mobile hamburger menu invariants', () => {
  const indexText = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const appText = fs.readFileSync(new URL('../app.js', import.meta.url), 'utf8');

  assert.ok(indexText.includes('/ficup-logo.jpg'), 'FICUP brand crest must be present');
  assert.doesNotMatch(indexText, /class="hero-emblem"/, 'Old tilted white hero box must be replaced');
  assert.ok(fs.existsSync(new URL('../ficup-logo.jpg', import.meta.url)));

  assert.match(indexText, /id="mobileNavToggle"/);
  assert.match(indexText, /aria-controls="mobileNavMenu"/);
  assert.match(indexText, /aria-expanded="false"/);
  assert.match(indexText, /id="mobileNavMenu"[^>]*hidden/);
  assert.match(appText, /key === 'Escape'/);
  assert.match(appText, /mobileNavToggle\.focus\(\)/);
  assert.doesNotMatch(appText, /innerHTML|outerHTML|document\.write|window\.alert|window\.confirm|window\.open/);
});

test('League join fix, matches/corrections rules, WhatsApp invites, and futsal pitch invariants', () => {
  const rulesText = readRulesFile();
  const indexText = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const gameText = fs.readFileSync(new URL('../game.js', import.meta.url), 'utf8');

  // members: self-get allowed for joinLeague; list strictly limited to league members / global admin
  assert.match(rulesText, /allow get: if isOwner\(memberUid\) \|\| isLeagueMember\(leagueId\) \|\| isSuperAdmin\(\);/);
  assert.match(rulesText, /allow list: if isLeagueMember\(leagueId\) \|\| isSuperAdmin\(\);/);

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

test('Mobile 5-tab navigation bar and hamburger drawer invariants', () => {
  const indexText = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const appText = fs.readFileSync(new URL('../app.js', import.meta.url), 'utf8');

  // Bottom nav must ONLY be displayed in APK/standalone mode (never solely by viewport width)
  assert.match(indexText, /id="bottomAppNav"/);
  assert.match(indexText, /html\[data-standalone="true"\] \.app-bottom-nav\{display:grid!important\}/);
  assert.doesNotMatch(indexText, /@media\s*\(max-width:860px\)\{\s*\.app-bottom-nav\{display:grid!important\}/);
  assert.match(appText, /display-mode:\s*standalone/);
  assert.match(appText, /navigator\.standalone === true/);
  assert.match(appText, /document\.documentElement\.dataset\.standalone/);

  // Opaque hamburger drawer above backdrop and header
  assert.match(indexText, /\.mobile-nav\{[\s\S]*?z-index:1050!important;[\s\S]*?background:#131410!important;[\s\S]*?backdrop-filter:none!important;[\s\S]*?opacity:1!important;/);
  assert.match(indexText, /\.mobile-nav-backdrop\{[\s\S]*?z-index:1000!important;[\s\S]*?backdrop-filter:none!important;/);
  assert.match(indexText, /body\.nav-scroll-locked \.topbar\{z-index:1020!important\}/);
  assert.match(appText, /addEventListener\('orientationchange'/);

  // Desktop nav stays visible single-line without hamburger; mobile browser hides desktop nav & shows hamburger
  assert.match(indexText, /@media\s*\(min-width:861px\)\{[\s\S]*?\.navlinks\{display:flex!important;[\s\S]*?\.nav-toggle\{display:none!important\}/);
  assert.match(indexText, /@media\s*\(max-width:860px\)\{[\s\S]*?\.navlinks\{display:none!important\}[\s\S]*?\.nav-toggle\{display:inline-flex!important\}/);

  // Bottom bar and mobile drawer must expose all 5 primary sections
  const bottomMatch = indexText.match(/<nav class="app-bottom-nav" id="bottomAppNav"[\s\S]*?<\/nav>/);
  assert.ok(bottomMatch, 'bottomAppNav must exist');
  const menuMatch = indexText.match(/<nav class="mobile-nav" id="mobileNavMenu"[\s\S]*?<\/nav>/);
  assert.ok(menuMatch, 'mobileNavMenu must exist');
  for (const tab of ['home', 'formazione', 'classifica', 'classifiche', 'calendario']) {
    assert.ok(bottomMatch[0].includes(`data-app-tab="${tab}"`), `bottomAppNav missing primary tab ${tab}`);
    assert.ok(menuMatch[0].includes(`data-app-tab="${tab}"`), `mobileNavMenu missing primary link ${tab}`);
  }
  assert.ok(menuMatch[0].includes('id="pwaMenuInstallBtn"'), 'mobileNavMenu must include Installa app button');
  assert.match(appText, /function startAndroidApkDownload\(/);
});

test('Formation pitch real player photos, ID alignment, and fallback invariants', () => {
  const indexText = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const gameText = fs.readFileSync(new URL('../game.js', import.meta.url), 'utf8');

  // Real catalog photo verification (208 local files matching ID, 7 without photo for fallback)
  let withPhoto = 0;
  let withoutPhoto = 0;
  for (const p of players) {
    if (!p.photo) { withoutPhoto++; continue; }
    const fileUrl = new URL(`../${p.photo}`, import.meta.url);
    assert.ok(fs.existsSync(fileUrl), `Missing local photo asset for player ${p.id}: ${p.photo}`);
    const idMatch = p.photo.match(/player-(\d+)\./);
    assert.ok(!idMatch || idMatch[1] === p.id, `Photo ID mismatch for player ${p.id}: ${p.photo}`);
    withPhoto++;
  }
  assert.ok(withPhoto > 0, 'Catalog must contain players with real photos');
  assert.ok(withoutPhoto > 0, 'Catalog must include players without photo to exercise fallback');

  // Pitch, bench, and accessible list must all use createPlayerAvatarElement with error fallback
  assert.match(gameText, /function createPlayerAvatarElement\(player/);
  assert.match(gameText, /safeCatalogPhotoUrl\(player\.photo\)/);
  assert.match(gameText, /img\.addEventListener\('error'/);
  assert.match(gameText, /createPlayerFallbackIcon\(\)/);
  assert.match(gameText, /playerInitials\(player\.name\)/);
  assert.match(gameText, /createPlayerAvatarElement\(player,\s*'pitch'\)/);
  assert.match(gameText, /createPlayerAvatarElement\(player,\s*'bench'\)/);
  assert.match(gameText, /createPlayerAvatarElement\(player,\s*'list'\)/);
  assert.match(gameText, /new Set\(state\.roster\.map\(String\)\)/);
  assert.match(gameText, /new Set\(state\.weekStarters\.map\(String\)\)/);
  assert.match(indexText, /\.player-avatar img\{[^}]*object-fit:cover;object-position:top center/);
  assert.match(indexText, /\.pitch-cap-badge/);
  assert.doesNotMatch(gameText, /innerHTML|outerHTML|document\.write/);
});

test('Android WebView wrapper project and conditional APK download invariants', () => {
  const indexText = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const appText = fs.readFileSync(new URL('../app.js', import.meta.url), 'utf8');
  const serverText = fs.readFileSync(new URL('../server.js', import.meta.url), 'utf8');
  const manifestText = fs.readFileSync(new URL('../android/app/src/main/AndroidManifest.xml', import.meta.url), 'utf8');
  const gradleText = fs.readFileSync(new URL('../android/app/build.gradle.kts', import.meta.url), 'utf8');
  const ktText = fs.readFileSync(new URL('../android/app/src/main/java/studio/ai/fantafutsal/MainActivity.kt', import.meta.url), 'utf8');

  // Wrapper points strictly to https://fanta-futsal-autonomo.ai.studio/ and locks WebView navigation
  assert.match(gradleText, /https:\/\/fanta-futsal-autonomo\.ai\.studio\//);
  assert.match(manifestText, /android:usesCleartextTraffic="false"/);
  assert.match(ktText, /allowFileAccess = false/);
  assert.match(ktText, /allowContentAccess = false/);
  assert.match(ktText, /MIXED_CONTENT_NEVER_ALLOW/);
  assert.match(ktText, /isAllowedAppUri/);
  assert.match(ktText, /openExternally/);
  assert.match(ktText, /Intent\.ACTION_VIEW/);

  // No permanent signing key or fake APK file created
  assert.ok(!fs.existsSync(new URL('../android/app/build/outputs/apk/debug/app-debug.apk', import.meta.url)));
  assert.match(serverText, /startsWith\('\/android'\)/);

  // Direct APK download via header button & validated HTTPS .apk URL
  assert.match(indexText, /id="pwaInstallBtn"/);
  assert.ok(appText.includes('ANDROID_APK_URL'));
  assert.match(appText, /https:\/\/github\.com\/FICup26\/fanta-futsal-aistudio-sync\/releases\/download\/v[0-9.]+\/[^']+\.apk/);
  assert.match(appText, /parsed\.protocol !== 'https:'/);
  assert.match(appText, /\.endsWith\('\.apk'\)/);
});

test('Diamond 1-1-2-1 futsal pitch layout keeps exact 1+4 starter rules and slot assignment', () => {
  const indexText = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const gameText = fs.readFileSync(new URL('../game.js', import.meta.url), 'utf8');

  assert.match(indexText, /class="pitch-lines"/);
  assert.match(indexText, /id="pitchRowFront"/);
  assert.match(indexText, /id="pitchRowBack"/);
  assert.match(indexText, /id="pitchRowFixo"/);
  assert.match(indexText, /id="pitchRowGk"/);
  assert.match(indexText, /1–1–2–1/);
  assert.match(indexText, /slot grafici/i);

  assert.match(gameText, /function syncDiamondMovOrder\(/);
  assert.match(gameText, /'Pivot'/);
  assert.match(gameText, /'Laterale sx'/);
  assert.match(gameText, /'Laterale dx'/);
  assert.match(gameText, /'Difensore'/);
  assert.match(gameText, /'Portiere'/);
  assert.match(gameText, /if \(gks > 1 \|\| next\.length - gks > 4\)/);
  assert.doesNotMatch(gameText, /innerHTML|outerHTML|document\.write/);
});

test('Script compatibility and safe DOM event target guards prevent Script error', async () => {
  const jsonGoals = JSON.parse(fs.readFileSync(new URL('../official-goals-2025-26.json', import.meta.url), 'utf8'));
  const {default: moduleGoals} = await import('../official-goals-data.js');
  assert.equal(moduleGoals.season, jsonGoals.season);
  assert.equal(moduleGoals.source, jsonGoals.source);
  assert.deepEqual(moduleGoals.goalsByPlayerId, jsonGoals.goalsByPlayerId);

  const indexText = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const rulesText = fs.readFileSync(new URL('../game-rules.js', import.meta.url), 'utf8');
  const appText = fs.readFileSync(new URL('../app.js', import.meta.url), 'utf8');
  const catalogText = fs.readFileSync(new URL('../catalog.js', import.meta.url), 'utf8');
  const gameText = fs.readFileSync(new URL('../game.js', import.meta.url), 'utf8');

  assert.doesNotMatch(rulesText, /with\s*\{\s*type:\s*['"]json['"]\s*\}/);
  assert.doesNotMatch(gameText, /with\s*\{\s*type:\s*['"]json['"]\s*\}/);
  for (const scriptName of ['catalog.js', 'game.js', 'app.js']) {
    assert.match(indexText, new RegExp(`<script\\s+type="module"\\s+src="${scriptName}"\\s+crossorigin="anonymous">`));
  }
  for (const text of [appText, catalogText, gameText]) {
    assert.doesNotMatch(text, /\bevent\.target\.closest\(/);
    assert.doesNotMatch(text, /innerHTML|outerHTML|document\.write|window\.alert|window\.confirm|window\.open/);
  }
});

test('Fase 2: 3-area navigation, always-consultable 3D tactical pitch, and backup route protection', () => {
  const indexText = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const appText = fs.readFileSync(new URL('../app.js', import.meta.url), 'utf8');
  const gameText = fs.readFileSync(new URL('../game.js', import.meta.url), 'utf8');
  const serverText = fs.readFileSync(new URL('../server.js', import.meta.url), 'utf8');
  const swText = fs.readFileSync(new URL('../sw.js', import.meta.url), 'utf8');

  // 3 contextual subnavs for secondary views + VIEW_TO_AREA mapping
  for (const area of ['lega', 'campionato', 'fantasy']) {
    assert.match(indexText, new RegExp(`data-area-nav="${area}"`));
  }
  assert.match(appText, /VIEW_TO_AREA/);
  assert.match(appText, /dataset\.activeArea/);
  assert.match(appText, /function resolvePrimaryNavKey\(/);

  // Tactical pitch always visible (never hidden when round is closed) and read-only banner present
  assert.match(indexText, /id="pitchReadonlyBanner"/);
  assert.match(indexText, /<form id="gameLineupForm">/);
  assert.match(gameText, /function canEditPitchLineup\(/);
  assert.match(gameText, /function updatePitchReadonlyBanner\(/);
  assert.doesNotMatch(gameText, /lineupForm\.hidden\s*=\s*true/);
  assert.doesNotMatch(gameText, /lineupForm\.hidden\s*=\s*!marketOpen\(\)/);
  assert.match(gameText, /function slotShortToken\(/);

  // Backups blocked and aistudio static assets served + cached
  assert.match(serverText, /startsWith\('\/backups'\)/);
  assert.match(serverText, /\/assets\/aistudio/);
  assert.match(swText, /\/assets\/aistudio\/1797760533503_4d40e506\.jpg/);
  assert.match(swText, /\/assets\/aistudio\/1797690580483_bf52ca7a\.jpg/);
});

test('Fase 3: Calendario H2H andata e ritorno (numero pari) con casa/trasferta simmetrici', () => {
  const t0 = Date.UTC(2026, 8, 1, 10, 0, 0);
  const league = {id: 'L1', name: 'Amici Futsal', createdAt: t0};
  const members = [
    {uid: 'u1', displayName: 'Alice', joinedAt: t0 + 1000},
    {uid: 'u2', displayName: 'Bruno', joinedAt: t0 + 2000},
    {uid: 'u3', displayName: 'Carlo', joinedAt: t0 + 3000},
    {uid: 'u4', displayName: 'Dario', joinedAt: t0 + 4000}
  ];
  const schedule = generateLeagueH2HSchedule({league, members, rounds: [], scores: [], nowMs: t0 + 5000});
  assert.equal(schedule.cycleLength, 6);
  assert.equal(schedule.rounds.length, 6);
  assert.deepEqual(schedule.rounds.slice(0, 3).map(r => r.leg), ['Andata', 'Andata', 'Andata']);
  assert.deepEqual(schedule.rounds.slice(3, 6).map(r => r.leg), ['Ritorno', 'Ritorno', 'Ritorno']);

  // Every directed ordered pair (home -> away) appears exactly once over the 6-round cycle
  const directedPairs = new Set();
  for (const r of schedule.rounds) {
    assert.equal(r.byeUid, null);
    assert.equal(r.matches.length, 2);
    for (const m of r.matches) {
      assert.notEqual(m.homeUid, m.awayUid);
      directedPairs.add(`${m.homeUid}->${m.awayUid}`);
    }
  }
  assert.equal(directedPairs.size, 12);

  // Ritorno swaps home and away of Andata
  for (let i = 0; i < 3; i++) {
    const andataMatches = schedule.rounds[i].matches;
    const ritornoMatches = schedule.rounds[i + 3].matches;
    assert.deepEqual(
      ritornoMatches.map(m => `${m.homeUid}->${m.awayUid}`),
      andataMatches.map(m => `${m.awayUid}->${m.homeUid}`)
    );
  }
});

test('Fase 3: Partecipanti dispari gestiscono riposi automatici equi in Andata e Ritorno', () => {
  const t0 = Date.UTC(2026, 8, 1, 10, 0, 0);
  const league = {id: 'L_ODD', createdAt: t0};
  const members = [
    {uid: 'a', displayName: 'Anna', joinedAt: t0 + 1000},
    {uid: 'b', displayName: 'Beppe', joinedAt: t0 + 2000},
    {uid: 'c', displayName: 'Chiara', joinedAt: t0 + 3000}
  ];
  const schedule = generateLeagueH2HSchedule({league, members, rounds: [], scores: [], nowMs: t0 + 5000});
  assert.equal(schedule.cycleLength, 6);
  assert.equal(schedule.rounds.length, 6);
  const byeCountsAndata = new Map();
  const byeCountsRitorno = new Map();
  for (const r of schedule.rounds) {
    assert.equal(r.matches.length, 1);
    assert.ok(r.byeUid);
    assert.notEqual(r.matches[0].homeUid, r.byeUid);
    assert.notEqual(r.matches[0].awayUid, r.byeUid);
    const map = r.leg === 'Andata' ? byeCountsAndata : byeCountsRitorno;
    map.set(r.byeUid, (map.get(r.byeUid) || 0) + 1);
  }
  assert.equal(byeCountsAndata.size, 3);
  assert.equal(byeCountsRitorno.size, 3);
  for (const u of ['a', 'b', 'c']) {
    assert.equal(byeCountsAndata.get(u), 1);
    assert.equal(byeCountsRitorno.get(u), 1);
  }
});

test('Fase 3: Classifica H2H (3-1-0) separata da Classifica generale fantasy e rettifiche incluse', () => {
  assert.deepEqual(H2H_POINTS, {win: 3, draw: 1, loss: 0});
  const t0 = Date.UTC(2026, 8, 1, 10, 0, 0);
  const league = {id: 'L_SCORE', createdAt: t0};
  const members = [
    {uid: 'u1', displayName: 'Bomber', joinedAt: t0 + 1000},
    {uid: 'u2', displayName: 'Regolare', joinedAt: t0 + 2000}
  ];
  const rounds = [
    {id: '1', status: 'closed', scoringComplete: true, kickoffAt: t0 + 10000},
    {id: '2', status: 'closed', scoringComplete: true, kickoffAt: t0 + 20000},
    {id: '3', status: 'closed', scoringComplete: true, kickoffAt: t0 + 30000}
  ];
  // u1 scores 66 cumulative points (0, 0, 66) -> 1 win (3 H2H pts) + 2 losses
  // u2 scores 10 cumulative points (3, 3, 4) -> 2 wins (6 H2H pts) + 1 loss
  const scores = [
    {uid: 'u1', roundId: '1', points: 0},
    {uid: 'u2', roundId: '1', points: 3},
    {uid: 'u1', roundId: '2', points: 0},
    {uid: 'u2', roundId: '2', points: 3},
    {uid: 'u1', roundId: '3', points: 63},
    {uid: 'u2', roundId: '3', points: 4}
  ];
  const adjustments = [
    {uid: 'u1', roundId: '3', delta: 3}
  ];
  const schedule = generateLeagueH2HSchedule({league, members, rounds, scores, adjustments, nowMs: t0 + 50000});
  const general = computeStandings(members, scores, adjustments, '3');

  // General fantasy standings led by u1 (66 > 10)
  assert.equal(general[0].uid, 'u1');
  assert.equal(general[0].totalPoints, 66);
  assert.equal(general[1].uid, 'u2');
  assert.equal(general[1].totalPoints, 10);

  // H2H standings led by u2 (6 H2H pts > 3 H2H pts)
  assert.equal(schedule.standings[0].uid, 'u2');
  assert.equal(schedule.standings[0].h2hPoints, 6);
  assert.equal(schedule.standings[0].wins, 2);
  assert.equal(schedule.standings[0].losses, 1);
  assert.equal(schedule.standings[1].uid, 'u1');
  assert.equal(schedule.standings[1].h2hPoints, 3);
  assert.equal(schedule.standings[1].fantasyFor, 66);
  assert.equal(schedule.standings[1].fantasyAgainst, 10);

  // Draw scenario check (0 vs 0 in round 1 yields 1 pt each)
  const drawSchedule = generateLeagueH2HSchedule({
    league,
    members,
    rounds: [{id: '1', status: 'closed', scoringComplete: true, kickoffAt: t0 + 10000}],
    scores: [{uid: 'u1', roundId: '1', points: 6}, {uid: 'u2', roundId: '1', points: 6}],
    nowMs: t0 + 50000
  });
  assert.equal(drawSchedule.standings[0].h2hPoints, 1);
  assert.equal(drawSchedule.standings[0].draws, 1);
  assert.equal(drawSchedule.standings[1].h2hPoints, 1);
  assert.equal(drawSchedule.standings[1].draws, 1);
});

test('Fase 3: Stabilità stagione - nuovi ingressi NON modificano retroattivamente le giornate precedenti', () => {
  const t0 = Date.UTC(2026, 8, 1, 10, 0, 0);
  const k1 = Date.UTC(2026, 8, 5, 18, 0, 0);
  const k2 = Date.UTC(2026, 8, 12, 18, 0, 0);
  const league = {id: 'L_STABLE', createdAt: t0};
  const mA = {uid: 'a', displayName: 'Alice', joinedAt: t0 + 1000};
  const mB = {uid: 'b', displayName: 'Bruno', joinedAt: t0 + 2000};
  const mC = {uid: 'c', displayName: 'Carlo', joinedAt: k1 + 3600000}; // joined AFTER Round 1 kickoff
  const mD = {uid: 'd', displayName: 'Dario', joinedAt: k2 + 3600000}; // joined AFTER Round 2 kickoff

  const roundsBeforeC = [{id: '1', status: 'closed', scoringComplete: true, kickoffAt: k1}];
  const scoresBeforeC = [{uid: 'a', roundId: '1', points: 9}, {uid: 'b', roundId: '1', points: 3}];
  const beforeC = generateLeagueH2HSchedule({
    league,
    members: [mA, mB],
    rounds: roundsBeforeC,
    scores: scoresBeforeC,
    nowMs: k1 + 7200000
  });

  // Later: C joins before Round 2, plays Round 2, then D joins before Round 3
  const roundsWithD = [
    {id: '1', status: 'closed', scoringComplete: true, kickoffAt: k1},
    {id: '2', status: 'closed', scoringComplete: true, kickoffAt: k2},
    {id: '3', status: 'open', scoringComplete: false, kickoffAt: k2 + 7 * 86400000}
  ];
  const scoresWithD = [
    ...scoresBeforeC,
    {uid: 'a', roundId: '2', points: 6},
    {uid: 'b', roundId: '2', points: 6},
    {uid: 'c', roundId: '2', points: 12}
  ];
  const afterD = generateLeagueH2HSchedule({
    league,
    members: [mA, mB, mC, mD],
    rounds: roundsWithD,
    scores: scoresWithD,
    nowMs: k2 + 7200000
  });

  // Round 1 must be strictly identical even after C and D join later
  assert.deepEqual(afterD.rounds[0].matches, beforeC.rounds[0].matches);
  assert.equal(afterD.rounds[0].cohortSize, 2);
  // Round 2 cohort was frozen at [a, b, c] and MUST NOT contain D
  assert.equal(afterD.rounds[1].cohortSize, 3);
  assert.ok(!afterD.rounds[1].matches.some(m => m.homeUid === 'd' || m.awayUid === 'd'));
  assert.notEqual(afterD.rounds[1].byeUid, 'c'); // new joiner plays immediately
  // Round 3 onward includes all 4 participants in a full balanced A/R cycle
  const round3 = afterD.rounds.find(r => r.roundId === '3');
  assert.equal(round3.cohortSize, 4);
  assert.equal(round3.matches.length, 2);
  assert.equal(round3.isNewJoinEpoch, true);
  assert.equal(afterD.cohortsChanged, true);

  // Also test mid-season league creation doesn't fabricate prior closed championship rounds
  const lateLeague = {id: 'L_LATE', createdAt: k2 + 1000};
  const lateSchedule = generateLeagueH2HSchedule({
    league: lateLeague,
    members: [{uid: 'c', displayName: 'Carlo', joinedAt: k2 + 2000}, {uid: 'd', displayName: 'Dario', joinedAt: k2 + 3000}],
    rounds: roundsWithD,
    scores: [],
    nowMs: k2 + 7200000
  });
  assert.equal(lateSchedule.startRound, 3);
  assert.equal(lateSchedule.rounds[0].roundId, '3');
});

test('Fase 3: UI separata senza scritture Firestore e configurazione intatta', () => {
  const indexText = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const gameText = fs.readFileSync(new URL('../game.js', import.meta.url), 'utf8');

  assert.match(indexText, /id="gameStandings"/);
  assert.match(indexText, /id="gameH2HStandings"/);
  assert.match(indexText, /id="leagueCalendarGrid"/);
  assert.match(indexText, /id="leagueCalendarH2HStandings"/);
  assert.match(indexText, /Classifica generale fantasy/);
  assert.match(indexText, /Classifica H2H \(scontri diretti\)/);
  assert.match(gameText, /generateLeagueH2HSchedule\(/);
  assert.match(gameText, /function renderH2HStandings\(/);
  assert.match(gameText, /function renderLeagueH2HCalendar\(/);
  assert.doesNotMatch(gameText, /innerHTML|outerHTML|document\.write/);
});

test('Fase 4: Snapshot ufficiale 26 giornate (Andata/Ritorno), 14 club catalogo e riconciliazione classifica reale', async () => {
  const {default: snapshot} = await import('../serie-a-snapshot-data.js');
  const {
    SERIE_A_ANDATA_ROUNDS, SERIE_A_TOTAL_ROUNDS, computeOfficialStandingsFromMatches
  } = await import('../serie-a-parser.js');

  assert.equal(snapshot.totalRounds, SERIE_A_TOTAL_ROUNDS);
  assert.equal(SERIE_A_TOTAL_ROUNDS, 26);
  assert.equal(SERIE_A_ANDATA_ROUNDS, 13);
  assert.equal(Object.keys(snapshot.rounds).length, 26);

  let totalMatches = 0;
  for (let r = 1; r <= 26; r++) {
    const matches = snapshot.rounds[String(r)];
    assert.ok(Array.isArray(matches) && matches.length === 7, `Giornata ${r} deve avere 7 gare`);
    const expectedLeg = r <= 13 ? 'Andata' : 'Ritorno';
    for (const m of matches) {
      assert.equal(m.leg, expectedLeg);
      assert.ok(m.homeMatchedCatalog && m.awayMatchedCatalog, `Squadre G${r} non mappate: ${m.homeOfficialName} - ${m.awayOfficialName}`);
      assert.ok(m.sourceUrl.includes('https://divisionecalcioa5.it/partita/'));
      if (r >= 14) {
        // Nessuno 0-0 futuro trattato come punteggio finale
        assert.equal(m.status, 'scheduled');
        assert.equal(m.homeScore, null);
        assert.equal(m.awayScore, null);
      } else {
        assert.equal(m.status, 'final');
        assert.equal(typeof m.homeScore, 'number');
        assert.equal(typeof m.awayScore, 'number');
      }
      totalMatches += 1;
    }
  }
  assert.equal(totalMatches, 182);

  // Riconciliazione classifica ufficiale (14 club) dai risultati finali
  assert.equal(snapshot.standings.length, 14);
  const allMatches = Object.values(snapshot.rounds).flat();
  const computed = computeOfficialStandingsFromMatches(allMatches, catalog.teams);
  assert.equal(computed.length, 14);
  for (const off of snapshot.standings) {
    const calc = computed.find(c => c.teamId === off.teamId);
    assert.ok(calc, `Club ${off.teamName} presente nella classifica ricalcolata`);
    assert.equal(calc.points, off.points, `Punti riconciliati per ${off.teamName}`);
    assert.equal(calc.played, off.played);
    assert.equal(calc.wins, off.wins);
    assert.equal(calc.draws, off.draws);
    assert.equal(calc.losses, off.losses);
    assert.equal(calc.goalsFor, off.goalsFor);
    assert.equal(calc.goalsAgainst, off.goalsAgainst);
    assert.equal(calc.goalDiff, off.goalDiff);
  }
});

test('Fase 4: Guardie parser HTML - partita futura 0-0, stato sconosciuto/rinviato, A TAVOLINO e tabellino completo', async () => {
  const {
    mapOfficialStatusBadge, parseSerieAMatchDetailHtml, parseSerieARoundHtml, parseSerieAStandingsHtml
  } = await import('../serie-a-parser.js');

  assert.equal(mapOfficialStatusBadge('TERMINATA'), 'final');
  assert.equal(mapOfficialStatusBadge('A TAVOLINO'), 'final');
  assert.equal(mapOfficialStatusBadge('IN CORSO'), 'live');
  assert.equal(mapOfficialStatusBadge('DA GIOCARE'), 'scheduled');
  assert.equal(mapOfficialStatusBadge('RINVIATA'), 'postponed');
  assert.equal(mapOfficialStatusBadge('SOSPESA'), 'suspended');
  assert.equal(mapOfficialStatusBadge('BOZZA SCONOSCIUTA'), 'unverified');

  // Lista G14 con placeholder "0 - 0" e bg-secondary non deve MAI diventare finale
  const futureListHtml = `
    <div id="tcmd-14" class="tc-wrap">
      <div class="sectionTitle bg-white">VEN. 08 GENNAIO</div>
      <div class="rowg">
        <span class="time">20:30</span>
        <div class="team"><img src="https://content-s3.tuttocampo.it/Teams/120/914950.png?v=3"><a class="name">Covei Meta Catania Bricocity</a></div>
        <span class="score text-white bg-secondary">0 - 0</span>
        <div class="team"><img src="https://content-s3.tuttocampo.it/Teams/120/1022061.png?v=3"><a class="name">L84 Torino</a></div>
        <div class="text-end"><a class="btnmatch" href="https://divisionecalcioa5.it/partita/?match_id=14.1_IT.K.A.SA&#038;season=2026-27&#038;pid=28909">INFO</a></div>
      </div>
    </div>`;
  const parsedRound = parseSerieARoundHtml(futureListHtml, 14, catalog.teams);
  assert.equal(parsedRound.leg, 'Ritorno');
  assert.equal(parsedRound.matches.length, 1);
  assert.equal(parsedRound.matches[0].status, 'scheduled');
  assert.equal(parsedRound.matches[0].homeScore, null);
  assert.equal(parsedRound.matches[0].awayScore, null);
  assert.equal(parsedRound.matches[0].homeTeamId, '914950');
  assert.equal(parsedRound.matches[0].awayTeamId, '1022061');

  // Dettaglio partita futura con 0-0 nel DOM ma badge DA GIOCARE
  const futureDetailHtml = `
    <div class="tc-card"><div class="tc-header">
      <div class="tc-team"><span class="name">Covei Meta Catania Bricocity</span><img src="https://content-s3.tuttocampo.it/Teams/40/914950.png?v=3"></div>
      <div class="tc-score">0 - 0</div>
      <div class="tc-team"><img src="https://content-s3.tuttocampo.it/Teams/40/1022061.png?v=3"><span class="name">L84 Torino</span></div>
    </div>
    <div class="tc-meta"><span class="badge event-status">DA GIOCARE</span><br>Serie A · Giornata 14 · 08/01/2027 20:30 · PalaCatania</div></div>`;
  const futureDet = parseSerieAMatchDetailHtml(futureDetailHtml, '14.1_IT.K.A.SA', '', catalog.teams, players);
  assert.equal(futureDet.status, 'scheduled');
  assert.equal(futureDet.homeScore, null);
  assert.equal(futureDet.awayScore, null);
  assert.equal(futureDet.events.length, 0);

  // Dettaglio partita terminata con gol, autogol, giallo, rosso e giocatore assente dal catalogo (nessuna invenzione)
  const finishedDetailHtml = `
    <div class="tc-card"><div class="tc-header">
      <div class="tc-team"><span class="name">Covei Meta Catania Bricocity</span><img src="https://content-s3.tuttocampo.it/Teams/40/914950.png?v=3"></div>
      <div class="tc-score">5 - 2</div>
      <div class="tc-team"><img src="https://content-s3.tuttocampo.it/Teams/40/1022061.png?v=3"><span class="name">L84 Torino</span></div>
    </div>
    <div class="tc-meta"><div class="tc-tv-row"></div><span class="badge event-status">TERMINATA</span><br>Serie A · Giornata 13 · 19/12/2026 20:30 · PalaCatania</div></div>
    <div class="tc-card"><ul class="tc-timeline">
      <li class="tc-tl-item home"><div class="tc-tl-body"><div class="tc-tl-title"><img src="Pallone_Maschile.png"> — <strong><a href="https://divisionecalcioa5.it/giocatore/?player_id=10113058&team_id=914950">Turmena</a></strong></div></div><div class="tc-tl-time"><span class="tc-tl-period">1°T</span><span class="tc-tl-minute">4'10''</span></div><div class="tc-tl-body"></div></li>
      <li class="tc-tl-item away"><div class="tc-tl-body"></div><div class="tc-tl-time"><span class="tc-tl-period">1°T</span><span class="tc-tl-minute">9'00''</span></div><div class="tc-tl-body"><div class="tc-tl-title">Autogol — <strong>Autogol</strong></div></div></li>
      <li class="tc-tl-item home"><div class="tc-tl-body"><div class="tc-tl-title">🟨 — <strong><a href="https://divisionecalcioa5.it/giocatore/?player_id=99999991&team_id=914950">Nuovo Acquisto</a></strong></div></div><div class="tc-tl-time"><span class="tc-tl-period">2°T</span><span class="tc-tl-minute">12'</span></div><div class="tc-tl-body"></div></li>
      <li class="tc-tl-item away"><div class="tc-tl-body"></div><div class="tc-tl-time"><span class="tc-tl-period">2°T</span><span class="tc-tl-minute">18'</span></div><div class="tc-tl-body"><div class="tc-tl-title">🟥 — <strong><a href="https://divisionecalcioa5.it/giocatore/?player_id=88888881&team_id=1022061">Espulso Test</a></strong></div></div></li>
    </ul></div>`;
  const finDet = parseSerieAMatchDetailHtml(finishedDetailHtml, '13.1_IT.K.A.SA', '', catalog.teams, players);
  assert.equal(finDet.status, 'final');
  assert.equal(finDet.homeScore, 5);
  assert.equal(finDet.awayScore, 2);
  assert.equal(finDet.arena, 'PalaCatania');
  assert.equal(finDet.events.length, 4);
  assert.equal(finDet.events[0].type, 'goal');
  assert.equal(finDet.events[0].catalogPlayerId, '10113058');
  assert.equal(finDet.events[1].type, 'ownGoal');
  assert.equal(finDet.events[1].catalogPlayerId, null);
  assert.equal(finDet.events[2].type, 'yellow');
  assert.equal(finDet.events[2].officialPlayerName, 'Nuovo Acquisto');
  assert.equal(finDet.events[2].catalogPlayerId, null);
  assert.equal(finDet.events[3].type, 'red');

  // Classifica con badge pos_rnkg
  const standingsHtml = `
    <table class="table table-light">
      <tbody>
        <tr><td class="tcsa-marker rk--playoff"><span></span></td><td><div class="tcsa-team"><span class="pos_rnkg">1</span><img src="https://content-s3.tuttocampo.it/Teams/120/914950.png?v=3"><a>Covei Meta Catania Bricocity</a></div></td><td>37</td><td>13</td><td>12</td><td>1</td><td>0</td><td>65</td><td>24</td><td>41</td></tr>
      </tbody>
    </table>`;
  const st = parseSerieAStandingsHtml(standingsHtml, catalog.teams);
  assert.equal(st.length, 1);
  assert.equal(st[0].rank, 1);
  assert.equal(st[0].zone, 'playoff');
  assert.equal(st[0].teamId, '914950');
  assert.equal(st[0].points, 37);
});

test('Fase 4: Cache server TTL hit e fallback su dati precedenti/snapshot se la fonte non è disponibile', async () => {
  const {default: snapshot} = await import('../serie-a-snapshot-data.js');
  const {createSerieAService} = await import('../serie-a-service.js');

  let fetchCalls = 0;
  let now = 1_700_000_000_000;
  let shouldFail = false;

  const sampleStandingsHtml = `
    <select><option selected>Giornata 13</option></select>
    <table class="table table-light"><tbody>
      <tr><td class="tcsa-marker rk--playoff"><span></span></td><td><div class="tcsa-team"><span class="pos_rnkg">1</span><img src="https://content-s3.tuttocampo.it/Teams/120/914950.png?v=3"><a>Covei Meta Catania Bricocity</a></div></td><td>37</td><td>13</td><td>12</td><td>1</td><td>0</td><td>65</td><td>24</td><td>41</td></tr>
    </tbody></table>`;

  const service = createSerieAService({
    snapshot,
    catalogTeams: catalog.teams,
    catalogPlayers: players,
    ttlMs: 60_000,
    nowFn: () => now,
    fetchImpl: async () => {
      fetchCalls += 1;
      if (shouldFail) throw new Error('Network timeout simulato');
      return {ok: true, status: 200, text: async () => sampleStandingsHtml};
    }
  });

  // 1a chiamata: fetch live
  const first = await service.getOverview();
  assert.equal(first.sourceStatus, 'live');
  assert.equal(first.cacheHit, false);
  assert.equal(fetchCalls, 1);

  // 2a chiamata entro TTL: cache hit (0 nuove fetch)
  now += 20_000;
  const second = await service.getOverview();
  assert.equal(second.sourceStatus, 'live-cache');
  assert.equal(second.cacheHit, true);
  assert.equal(fetchCalls, 1);

  // 3a chiamata dopo TTL con sorgente offline: conserva ultimo risultato valido in stale-cache
  now += 100_000;
  shouldFail = true;
  const stale = await service.getOverview();
  assert.equal(stale.sourceStatus, 'stale-cache');
  assert.equal(stale.standings[0].teamId, '914950');
  assert.ok(stale.sourceWarning.includes('Network timeout simulato'));

  // Chiamata su round mai cachato mentre la sorgente è offline: fallback sicuro su snapshot
  const roundFallback = await service.getRound(14);
  assert.equal(roundFallback.sourceStatus, 'snapshot-fallback');
  assert.equal(roundFallback.matches.length, 7);
  assert.equal(roundFallback.matches[0].status, 'scheduled');
  assert.equal(roundFallback.matches[0].homeScore, null);
});

test('Fase 4: Priorità assoluta convalida manuale ADMIN su dati ufficiali', async () => {
  const {default: snapshot} = await import('../serie-a-snapshot-data.js');
  const {
    computeOfficialStandingsFromMatches, mergeOfficialAndAdminMatches
  } = await import('../serie-a-parser.js');

  const g14Official = snapshot.rounds['14'];
  const firstOfficial = g14Official[0];
  const adminOverride = [{
    id: 'adm-14-1',
    roundId: '14',
    homeTeamId: firstOfficial.homeTeamId,
    homeTeamName: firstOfficial.homeTeamName,
    awayTeamId: firstOfficial.awayTeamId,
    awayTeamName: firstOfficial.awayTeamName,
    kickoffAt: '2027-01-08T21:00:00Z',
    status: 'final',
    homeScore: 4,
    awayScore: 1,
    sourceUrl: 'https://divisionecalcioa5.it/partita/?match_id=' + firstOfficial.matchId,
    validatedBy: 'u7280500384@gmail.com'
  }];

  const merged = mergeOfficialAndAdminMatches(g14Official, adminOverride, catalog.teams);
  const overridden = merged.find(m => m.homeTeamId === firstOfficial.homeTeamId && m.awayTeamId === firstOfficial.awayTeamId);
  assert.ok(overridden);
  assert.equal(overridden.isAdminOverride, true);
  assert.equal(overridden.status, 'final');
  assert.equal(overridden.homeScore, 4);
  assert.equal(overridden.awayScore, 1);
  assert.match(overridden.officialStatusText, /Convalida ADMIN/);

  // Le altre 6 partite della G14 restano programmate senza risultati fittizi
  const others = merged.filter(m => !m.isAdminOverride);
  assert.equal(others.length, 6);
  for (const m of others) {
    assert.equal(m.status, 'scheduled');
    assert.equal(m.homeScore, null);
  }

  // Classifica ricalcolata recepisce immediatamente il risultato convalidato dall'ADMIN (+3 pt al club di casa)
  const baseAll = Object.values(snapshot.rounds).flat();
  const baseStandings = computeOfficialStandingsFromMatches(baseAll, catalog.teams);
  const allWithAdmin = [
    ...Object.entries(snapshot.rounds).filter(([r]) => r !== '14').flatMap(([, list]) => list),
    ...merged
  ];
  const updatedStandings = computeOfficialStandingsFromMatches(allWithAdmin, catalog.teams);
  const beforeHome = baseStandings.find(t => t.teamId === firstOfficial.homeTeamId);
  const afterHome = updatedStandings.find(t => t.teamId === firstOfficial.homeTeamId);
  assert.equal(afterHome.points, beforeHome.points + 3);
  assert.equal(afterHome.played, beforeHome.played + 1);
});

test('Fase 4: Invarianti UI, endpoint server read-only, sicurezza DOM e nessuna modifica a regole/Firebase', () => {
  const indexText = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const gameText = fs.readFileSync(new URL('../game.js', import.meta.url), 'utf8');
  const appText = fs.readFileSync(new URL('../app.js', import.meta.url), 'utf8');
  const serverText = fs.readFileSync(new URL('../server.js', import.meta.url), 'utf8');
  const parserText = fs.readFileSync(new URL('../serie-a-parser.js', import.meta.url), 'utf8');
  const serviceText = fs.readFileSync(new URL('../serie-a-service.js', import.meta.url), 'utf8');

  assert.match(indexText, /id="matchesPhaseFilter"/);
  assert.match(indexText, /id="matchesStatusFilter"/);
  assert.match(indexText, /id="matchesRoundSelect"/);
  assert.match(indexText, /id="matchDetailModal"/);
  assert.match(indexText, /id="officialStandingsContainer"/);
  assert.match(indexText, /id="matchOfficialPrefillSelect"/);

  assert.match(serverText, /\/api\/serie-a\/overview/);
  assert.match(serverText, /\/api\/serie-a\/round/);
  assert.match(serverText, /\/api\/serie-a\/match/);
  assert.match(serverText, /reqPath === '\/serie-a-service\.js'/);

  for (const text of [gameText, appText, parserText, serviceText]) {
    assert.doesNotMatch(text, /innerHTML|outerHTML|document\.write|window\.alert|window\.confirm|window\.open/);
  }
});

test('Fase 5: Conversioni fuso orario Europe/Rome (CET/CEST) e parsing datetime-local', async () => {
  const {
    ROME_TIME_ZONE,
    computeOfficialRoundKickoffSummary,
    formatRomeDateTimeLabel,
    parseKickoffTimestampMs,
    romeDateTimeInputToDate,
    romeWallClockToUtcMs,
    toRomeDateTimeInputValue
  } = await import('../serie-a-parser.js');

  assert.equal(ROME_TIME_ZONE, 'Europe/Rome');
  // CET (+01:00): 08/01/2027 20:30 Europe/Rome == 19:30 UTC
  const winterUtcMs = romeWallClockToUtcMs(2027, 1, 8, 20, 30, 0);
  assert.equal(winterUtcMs, Date.UTC(2027, 0, 8, 19, 30, 0));
  assert.equal(toRomeDateTimeInputValue('2027-01-08T19:30:00.000Z'), '2027-01-08T20:30');
  assert.equal(romeDateTimeInputToDate('2027-01-08T20:30')?.toISOString(), '2027-01-08T19:30:00.000Z');
  assert.equal(parseKickoffTimestampMs('2027-01-08T20:30'), winterUtcMs);

  // CEST (+02:00): 12/09/2026 20:30 Europe/Rome == 18:30 UTC
  const summerUtcMs = romeWallClockToUtcMs(2026, 9, 12, 20, 30, 0);
  assert.equal(summerUtcMs, Date.UTC(2026, 8, 12, 18, 30, 0));
  assert.equal(toRomeDateTimeInputValue('2026-09-12T18:30:00.000Z'), '2026-09-12T20:30');
  assert.equal(romeDateTimeInputToDate('2026-09-12T20:30')?.toISOString(), '2026-09-12T18:30:00.000Z');

  // Firestore Timestamp-like objects and Italian formatted label
  assert.equal(parseKickoffTimestampMs({seconds: 1799436600, nanoseconds: 0}), 1799436600 * 1000);
  const label = formatRomeDateTimeLabel('2027-01-08T19:30:00.000Z');
  assert.match(label, /08\/01\/2027/);
  assert.match(label, /20:30/);
  assert.match(label, /\(Europe\/Rome\)/);

  // computeOfficialRoundKickoffSummary esclude gare rinviate o sospese e sceglie la prima valida
  const summary = computeOfficialRoundKickoffSummary([
    {
      matchId: '14.post',
      status: 'postponed',
      kickoffIso: '2027-01-07T18:00:00.000Z',
      homeTeamName: 'Rinviata A',
      awayTeamName: 'Rinviata B',
      sourceUrl: 'https://divisionecalcioa5.it/partita/?match_id=14.post'
    },
    {
      matchId: '14.susp',
      status: 'suspended',
      kickoffIso: '2027-01-07T19:00:00.000Z',
      homeTeamName: 'Sospesa A',
      awayTeamName: 'Sospesa B',
      sourceUrl: 'https://divisionecalcioa5.it/partita/?match_id=14.susp'
    },
    {
      matchId: '14.late',
      status: 'scheduled',
      kickoffIso: '2027-01-09T19:30:00.000Z',
      homeTeamName: 'Late A',
      awayTeamName: 'Late B',
      sourceUrl: 'https://divisionecalcioa5.it/partita/?match_id=14.late'
    },
    {
      matchId: '14.first',
      status: 'scheduled',
      kickoffIso: '2027-01-08T19:30:00.000Z',
      homeTeamName: 'Prima A',
      awayTeamName: 'Prima B',
      sourceUrl: 'https://divisionecalcioa5.it/partita/?match_id=14.first'
    }
  ], 14);
  assert.equal(summary.roundNumber, 14);
  assert.equal(summary.ignoredCount, 2);
  assert.equal(summary.validMatchCount, 2);
  assert.equal(summary.totalMatches, 4);
  assert.equal(summary.firstMatchId, '14.first');
  assert.equal(summary.firstKickoffUtcIso, '2027-01-08T19:30:00.000Z');
  assert.equal(summary.firstKickoffRomeInput, '2027-01-08T20:30');
  assert.equal(summary.firstMatchTitle, 'Prima A – Prima B');
});

test('Fase 5: Allineamento calendario H2H alle giornate ufficiali Serie A 2026/27, partenza in corso e cap a G26', async () => {
  const {default: snapshot} = await import('../serie-a-snapshot-data.js');
  const {buildOfficialRoundsMetadata} = await import('../game-rules.js');

  const officialRounds = buildOfficialRoundsMetadata(snapshot.rounds);
  assert.equal(officialRounds.length, 26);
  assert.equal(officialRounds[13].roundNumber, 14);
  assert.equal(officialRounds[13].leg, 'Ritorno');
  assert.ok(Number.isFinite(officialRounds[13].kickoffMs));

  // Caso 1: lega creata prima della G14 -> ancorata a G14 (nessuna G1..G13 inventata)
  const g14KickoffMs = officialRounds[13].kickoffMs;
  const midCreatedMs = g14KickoffMs - 3_600_000;
  const members4 = [
    {uid: 'm1', displayName: 'Alpha', joinedAt: midCreatedMs + 1000},
    {uid: 'm2', displayName: 'Beta', joinedAt: midCreatedMs + 2000},
    {uid: 'm3', displayName: 'Gamma', joinedAt: midCreatedMs + 3000},
    {uid: 'm4', displayName: 'Delta', joinedAt: midCreatedMs + 4000}
  ];
  const midSchedule = generateLeagueH2HSchedule({
    league: {id: 'L_MID', createdAt: midCreatedMs},
    members: members4,
    rounds: [],
    scores: [],
    officialRounds,
    nowMs: midCreatedMs + 10_000
  });
  assert.equal(midSchedule.alignedToSerieA, true);
  assert.equal(midSchedule.startRound, 14);
  assert.equal(midSchedule.rounds[0].roundNumber, 14);
  assert.equal(midSchedule.rounds[0].officialRoundNumber, 14);
  assert.equal(midSchedule.rounds[0].officialLeg, 'Ritorno');
  assert.equal(midSchedule.rounds[0].kickoffSource, 'official');
  assert.equal(midSchedule.rounds[0].officialKickoffAt, officialRounds[13].kickoffIso);
  assert.ok(midSchedule.rounds.every(r => r.roundNumber >= 14 && r.roundNumber <= 26));
  assert.equal(midSchedule.truncatedAtOfficialEnd, false);

  // Nuovo ingresso dopo kickoff G14 non altera retroattivamente gli accoppiamenti della G14
  const lateMember = {uid: 'm5', displayName: 'Epsilon', joinedAt: g14KickoffMs + 600_000};
  const afterJoinSchedule = generateLeagueH2HSchedule({
    league: {id: 'L_MID', createdAt: midCreatedMs},
    members: [...members4, lateMember],
    rounds: [{id: '14', status: 'closed', scoringComplete: true, kickoffAt: g14KickoffMs}],
    scores: [{uid: 'm1', roundId: '14', points: 6}],
    officialRounds,
    nowMs: g14KickoffMs + 1_200_000
  });
  assert.deepEqual(
    afterJoinSchedule.rounds[0].matches.map(m => ({homeUid: m.homeUid, awayUid: m.awayUid})),
    midSchedule.rounds[0].matches.map(m => ({homeUid: m.homeUid, awayUid: m.awayUid}))
  );
  assert.equal(afterJoinSchedule.rounds[0].cohortSize, 4);
  assert.equal(afterJoinSchedule.rounds[1].roundNumber, 15);
  assert.equal(afterJoinSchedule.rounds[1].cohortSize, 5);
  assert.equal(afterJoinSchedule.rounds[1].isNewJoinEpoch, true);

  // Caso 2: lega creata a ridosso della G24 (ciclo 6 turni -> troncato alla G26 ufficiale)
  const g24CreatedMs = officialRounds[23].kickoffMs - 3_600_000;
  const lateCapSchedule = generateLeagueH2HSchedule({
    league: {id: 'L_CAP26', createdAt: g24CreatedMs},
    members: [
      {uid: 'x1', displayName: 'Uno', joinedAt: g24CreatedMs + 1000},
      {uid: 'x2', displayName: 'Due', joinedAt: g24CreatedMs + 2000},
      {uid: 'x3', displayName: 'Tre', joinedAt: g24CreatedMs + 3000},
      {uid: 'x4', displayName: 'Quattro', joinedAt: g24CreatedMs + 4000}
    ],
    rounds: [],
    scores: [],
    officialRounds,
    nowMs: g24CreatedMs + 10_000
  });
  assert.equal(lateCapSchedule.startRound, 24);
  assert.deepEqual(lateCapSchedule.rounds.map(r => r.roundNumber), [24, 25, 26]);
  assert.equal(lateCapSchedule.truncatedAtOfficialEnd, true);
  assert.equal(lateCapSchedule.unscheduledCycleRounds, 3);
});

test('Fase 5: Invarianti archiviazione sicura, blocco kickoff su regole e sicurezza DOM/UI', () => {
  const rulesText = readRulesFile();
  const indexText = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const gameText = fs.readFileSync(new URL('../game.js', import.meta.url), 'utf8');
  const leagueActionsText = fs.readFileSync(new URL('../league-actions.js', import.meta.url), 'utf8');

  assert.match(rulesText, /function isLeagueArchived\(leagueId\)/);
  assert.match(rulesText, /function isLeagueActive\(leagueId\)/);
  assert.match(rulesText, /'archive_league', 'unarchive_league'/);
  assert.match(rulesText, /request\.time < resource\.data\.kickoffAt/);
  assert.match(rulesText, /get\([^\n]+\)\.data\.get\('scoringComplete', false\) == false/);
  assert.match(rulesText, /match \/fantasyLeagues\/\{leagueId\}[\s\S]*allow delete: if false;/);

  for (const id of [
    'archivedLeaguesDetails',
    'gameArchivedLeagueList',
    'leagueArchivedBanner',
    'archiveLeagueBtn',
    'restoreLeagueBtn',
    'adminOfficialRoundCard',
    'prefillOfficialRoundBtn',
    'syncActiveRoundKickoffBtn'
  ]) {
    assert.match(indexText, new RegExp(`id="${id}"`), `Missing UI element #${id}`);
  }

  for (const text of [gameText, leagueActionsText]) {
    assert.doesNotMatch(text, /\bevent\.target\.closest\(/);
    assert.doesNotMatch(text, /innerHTML|outerHTML|document\.write|window\.alert|window\.confirm|window\.open/);
  }
});

test('Calendario personalizzato Berger A/R: pari, dispari (BYE), <2 squadre, e punteggi/rettifiche', () => {
  const t0 = Date.UTC(2026, 8, 1, 10, 0, 0);
  const league = {id: 'L_CUST', name: 'Lega Custom', createdAt: t0};
  const fourMembers = [
    {uid: 'u1', displayName: 'Samantha', joinedAt: t0 + 1000},
    {uid: 'u2', displayName: 'Marco', joinedAt: t0 + 2000},
    {uid: 'u3', displayName: 'Luca', joinedAt: t0 + 3000},
    {uid: 'u4', displayName: 'Giulia', joinedAt: t0 + 4000}
  ];

  // 1) Numero pari (4 squadre) da G14 -> 6 giornate (3 Andata + 3 Ritorno), inversione casa/trasferta
  const evenSched = generateCustomBergerSchedule({
    league,
    selectedMembers: fourMembers,
    startRound: 14,
    nowMs: t0 + 5000
  });
  assert.equal(evenSched.isCustomSchedule, true);
  assert.equal(evenSched.startRound, 14);
  assert.equal(evenSched.cycleLength, 6);
  assert.equal(evenSched.rounds.length, 6);
  assert.deepEqual(evenSched.rounds.map(r => r.roundNumber), [14, 15, 16, 17, 18, 19]);
  assert.deepEqual(evenSched.rounds.slice(0, 3).map(r => r.leg), ['Andata', 'Andata', 'Andata']);
  assert.deepEqual(evenSched.rounds.slice(3, 6).map(r => r.leg), ['Ritorno', 'Ritorno', 'Ritorno']);

  const pairs = new Set();
  for (const r of evenSched.rounds) {
    assert.equal(r.byeUid, null);
    assert.equal(r.matches.length, 2);
    for (const m of r.matches) {
      assert.notEqual(m.homeUid, m.awayUid);
      pairs.add(`${m.homeUid}->${m.awayUid}`);
    }
  }
  assert.equal(pairs.size, 12);
  for (let i = 0; i < 3; i++) {
    assert.deepEqual(
      evenSched.rounds[i + 3].matches.map(m => `${m.homeUid}->${m.awayUid}`),
      evenSched.rounds[i].matches.map(m => `${m.awayUid}->${m.homeUid}`)
    );
  }

  // 2) Numero dispari (3 squadre selezionate, la 4ª esclusa non compare mai)
  const oddSched = generateCustomBergerSchedule({
    league,
    selectedMembers: fourMembers.slice(0, 3),
    startRound: 5,
    nowMs: t0 + 5000
  });
  assert.equal(oddSched.cycleLength, 6);
  assert.equal(oddSched.rounds.length, 6);
  const byeAndata = new Map();
  const byeRitorno = new Map();
  for (const r of oddSched.rounds) {
    assert.equal(r.matches.length, 1);
    assert.ok(r.byeUid);
    assert.notEqual(r.matches[0].homeUid, 'u4');
    assert.notEqual(r.matches[0].awayUid, 'u4');
    const targetMap = r.leg === 'Andata' ? byeAndata : byeRitorno;
    targetMap.set(r.byeUid, (targetMap.get(r.byeUid) || 0) + 1);
  }
  for (const uid of ['u1', 'u2', 'u3']) {
    assert.equal(byeAndata.get(uid), 1);
    assert.equal(byeRitorno.get(uid), 1);
  }

  // 3) Meno di 2 squadre -> vuoto sicuro
  const singleSched = generateCustomBergerSchedule({
    league,
    selectedMembers: [fourMembers[0]],
    startRound: 1,
    nowMs: t0
  });
  assert.equal(singleSched.cycleLength, 0);
  assert.equal(singleSched.rounds.length, 0);
  assert.equal(singleSched.standings.length, 1);

  // 4) Calcolo H2H 3-1-0 con punteggi reali e rettifiche sulla prima giornata generata
  const g14Match = evenSched.rounds[0].matches[0];
  const g14Other = evenSched.rounds[0].matches[1];
  const scoredSched = generateCustomBergerSchedule({
    league,
    selectedMembers: fourMembers,
    rounds: [{id: '14', status: 'closed', scoringComplete: true, kickoffAt: t0 + 1000}],
    scores: [
      {uid: g14Match.homeUid, roundId: '14', points: 6},
      {uid: g14Match.awayUid, roundId: '14', points: 3},
      {uid: g14Other.homeUid, roundId: '14', points: 4},
      {uid: g14Other.awayUid, roundId: '14', points: 4}
    ],
    adjustments: [
      {uid: g14Other.awayUid, roundId: '14', delta: 2}
    ],
    startRound: 14,
    nowMs: t0 + 5000
  });
  assert.equal(scoredSched.rounds[0].status, 'scored');
  assert.equal(scoredSched.rounds[0].matches[0].winner, 'home');
  assert.equal(scoredSched.rounds[0].matches[0].homeH2H, 3);
  assert.equal(scoredSched.rounds[0].matches[0].awayH2H, 0);
  assert.equal(scoredSched.rounds[0].matches[1].winner, 'away');
  assert.equal(scoredSched.rounds[0].matches[1].awayPoints, 6);
});

test('Audit & Restyling: logo root, fix safeLocalStorage, sync live iscritti, splash boot, card avversario e sicurezza DOM', () => {
  const indexText = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const gameText = fs.readFileSync(new URL('../game.js', import.meta.url), 'utf8');
  const appText = fs.readFileSync(new URL('../app.js', import.meta.url), 'utf8');
  const swText = fs.readFileSync(new URL('../sw.js', import.meta.url), 'utf8');

  // Logo asset exists and is referenced with root-relative /ficup-logo.jpg path
  assert.ok(fs.existsSync(new URL('../ficup-logo.jpg', import.meta.url)));
  assert.ok(indexText.includes('src="/ficup-logo.jpg"'));
  assert.doesNotMatch(indexText, /src="ficup-logo\.jpg"/);
  assert.ok(gameText.includes("'/ficup-logo.jpg'"));
  assert.doesNotMatch(gameText, /'ficup-logo\.jpg'/);
  assert.ok(swText.includes("'/ficup-logo.jpg'"));

  // safeStorage ReferenceError permanently eliminated in getSavedLeagueId / setSavedLeagueId
  assert.match(gameText, /function getSavedLeagueId\(\)\s*\{[\s\S]*?const storage = safeLocalStorage\(\);/);
  assert.match(gameText, /function setSavedLeagueId\(leagueId\)\s*\{[\s\S]*?const storage = safeLocalStorage\(\);/);
  assert.match(gameText, /const safeStorage = safeLocalStorage;/);
  assert.doesNotMatch(gameText, /safeStorage\(/);

  // Live member subscription & manual refresh wired
  assert.match(gameText, /function subscribeLeagueMembers\(leagueId\)/);
  assert.match(gameText, /onSnapshot\(/);
  assert.match(indexText, /id="refreshLeagueParticipantsBtn"/);

  // Boot splash, opponent card delta, concise archived banner, and custom calendar modal present
  assert.match(indexText, /id="appBootSplash"/);
  assert.match(appText, /futsal-boot-ready/);
  assert.match(indexText, /id="dashOpponentStats"/);
  assert.match(indexText, /id="dashOpponentDelta"/);
  assert.match(gameText, /function computeMemberRankTrend\(/);
  assert.match(indexText, /class="league-archived-pill"/);
  assert.match(indexText, /id="openCustomCalendarBtn"/);
  assert.match(indexText, /id="customCalendarModal"/);
  assert.doesNotMatch(indexText, /id="journeyBreadcrumb"/);

  for (const text of [gameText, appText]) {
    assert.doesNotMatch(text, /\bevent\.target\.closest\(/);
    assert.doesNotMatch(text, /innerHTML|outerHTML|document\.write|window\.alert|window\.confirm|window\.open/);
  }
});

test('Sport Editorial Restyling (FICUP NEWS): identità grafica avorio & dorato scuro, 5 tab principali, Hub Classifica autonomo, frecce 3D SVG e calendario unificato', () => {
  const indexText = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const gameText = fs.readFileSync(new URL('../game.js', import.meta.url), 'utf8');
  const appText = fs.readFileSync(new URL('../app.js', import.meta.url), 'utf8');

  // Palette ufficiale FICUP: beige caldo, avorio caldo (mai bianco puro), scuro #131410, verde #143A24, oro #B58D2E, rosso #A32626
  for (const token of [
    '--ed-bg:#e8decf', '--ed-surface:#f0e8da', '--ed-dark:#131410',
    '--ed-green:#143a24', '--ed-gold:#b58d2e', '--ed-red:#a32626',
    '--ed-ink:#1b211c', '--ed-muted:#55584f',
    'Barlow Condensed', 'Plus Jakarta Sans'
  ]) {
    assert.ok(indexText.includes(token), `Missing editorial token/font: ${token}`);
  }
  // Nessun blu notte, verde chiaro o bianco puro residuo nel tema globale FICUP
  const globalTheme = indexText.slice(indexText.indexOf('<style id="ficup-global-theme">'), indexText.indexOf('</style>', indexText.indexOf('<style id="ficup-global-theme">')));
  assert.doesNotMatch(globalTheme, /#0b1528|#132342|#176b45|#27865a|#e7f1e9|#f0f6f0|#ffffff|#fff\b|#faf7ef|#ef233c/i);
  assert.doesNotMatch(indexText, /#18c945|#22e61d|#0fa936|#0a7d28|#e6fce9|#248a38|#1d752e|#165d24|#16a34a|#22c55e|#4ade80/);
  assert.doesNotMatch(gameText, /#22e61d|#0ea832|#087421|#16a34a/);
  assert.match(indexText, /\.tiny-link,\.match-meta-row a,\.serie-a-source-links a[^}]*color:var\(--ed-gold-dark\)!important/);
  assert.match(indexText, /id="headerAdminCalcBtn"/);
  assert.match(indexText, /id="dashOpponentAnalysis"/);
  assert.match(indexText, /body:not\(\[data-authenticated="false"\]\) #dashAuthGate\{display:none!important\}/);
  assert.match(indexText, /\.ed-skew-tag/);
  assert.match(indexText, /\.dash-skew-kicker/);
  assert.match(indexText, /\.trend-pill/);
  assert.match(indexText, /\.outcome-badge/);
  assert.match(indexText, /\.round-swap-anim/);

  // Banner home 16:9 solo su sito browser (nascosto in data-standalone="true") con immagine ufficiale invariata
  assert.match(indexText, /id="browserHomeBanner"/);
  assert.match(indexText, /html\[data-standalone="true"\] #browserHomeBanner\{display:none!important\}/);
  assert.match(indexText, /src="\/assets\/ficup-home-banner\.jpg"/);
  assert.match(indexText, /aspect-ratio:16 \/ 9/);
  assert.match(indexText, /object-fit:contain/);
  assert.ok(indexText.includes('Vivi la Serie A KINTO da protagonista'), 'Missing banner heading');
  assert.ok(indexText.includes('Crea la tua lega, schiera la formazione, sfida i tuoi amici'), 'Missing banner copy');
  assert.match(indexText, /id="browserHomeBannerCta"[^>]*>Entra in campo<\/button>/);
  assert.ok(fs.existsSync(new URL('../assets/ficup-home-banner.jpg', import.meta.url)), 'Missing assets/ficup-home-banner.jpg');

  // Dashboard Home: nessuna cornice esterna su .dash-shell, box Prossimo avversario & Ultima partita avorio caldo #F0E8DA
  assert.match(indexText, /\.dash-shell\{[\s\S]*background:transparent!important;border:0!important;box-shadow:none!important/);
  assert.match(indexText, /\.dash-team-card\{[\s\S]*margin-top:0!important;position:relative!important;z-index:2!important/);
  assert.match(indexText, /#dashOpponentBtn,#dashLastMatchBtn,\.dash-row-card\.is-skew-featured\{[\s\S]*background:#f0e8da!important;[\s\S]*border:1px solid var\(--ed-border\)!important/);
  assert.match(indexText, /#dashOpponentBtn,\.dash-opponent-card\{[\s\S]*min-height:132px!important;[\s\S]*transform:rotate\(-1\.3deg\)!important/);
  assert.match(indexText, /#dashLastMatchBtn,#dashLastMatchBtn\.is-skew-featured\{transform:none!important\}/);

  // Schieramento formazione mostra data/ora ufficiale calendario Serie A quando nessuna giornata è aperta
  assert.match(gameText, /async function loadLeagueLineup\([\s\S]*?resolveCountdownTarget\(\)/);
  assert.doesNotMatch(gameText, /Nessuna giornata aperta: campo consultabile in sola lettura\./);

  // Campo formazione: nessuna velatura/sfocatura sotto i calciatori e alternanza settimanale con parquet elegante
  assert.match(indexText, /\.lineup-shell \.pitch-slot[\s\S]*backdrop-filter:none!important/);
  assert.match(indexText, /\.lineup-shell \.futsal-pitch\.is-parquet\{/);
  assert.match(gameText, /function resolveWeeklyPitchSurface\(/);
  assert.match(gameText, /classList\.toggle\('is-parquet'/);

  // Calendario lega H2H con grafica match-card identica alla Serie A e navigazione giornate Prec./Succ.
  assert.match(indexText, /id="leagueCalendarPrevRoundBtn"/);
  assert.match(indexText, /id="leagueCalendarNextRoundBtn"/);
  assert.match(gameText, /function stepLeagueCalendarRound\(/);
  assert.match(gameText, /el\('div',\s*'matches-grid'\)/);
  assert.match(gameText, /el\('article',\s*`match-card/);
  assert.match(gameText, /el\('div',\s*'match-scoreboard'\)/);
  assert.match(gameText, /el\('div',\s*'match-team-crest'\)/);

  // Navigazione a 5 sezioni principali (Home, Formazione, Classifica, Leghe, Calendario)
  assert.ok(appText.includes("'classifica'"), 'APP_VIEWS must include classifica');
  assert.match(appText, /function resolvePrimaryNavKey\(/);
  for (const tab of ['home', 'formazione', 'classifica', 'classifiche', 'calendario']) {
    assert.match(indexText, new RegExp(`data-app-tab="${tab}"`), `Missing topbar/nav link for ${tab}`);
  }

  // Dashboard Home con metriche personali, box inclinati e badge esito ultima partita
  for (const id of ['dashMyRank', 'dashMyPoints', 'dashMyTrend', 'dashLastMatchOutcome', 'dashOpponentBtn', 'dashLastMatchBtn']) {
    assert.match(indexText, new RegExp(`id="${id}"`), `Missing dashboard element #${id}`);
  }

  // Hub Classifica autonomo (Generale, H2H, Per giornata, Serie A)
  for (const id of [
    'classificaView', 'classificaLeagueSelect', 'classificaModeTabs',
    'classificaRoundWrap', 'classificaRoundSelect',
    'classificaListBox', 'classificaH2HBox', 'classificaSerieABox', 'classificaStatusNote'
  ]) {
    assert.match(indexText, new RegExp(`id="${id}"`), `Missing classifica hub element #${id}`);
  }
  for (const mode of ['generale', 'h2h', 'giornata', 'serie-a']) {
    assert.match(indexText, new RegExp(`data-classifica-mode="${mode}"`), `Missing classifica tab mode ${mode}`);
  }
  assert.match(gameText, /function renderClassificaHub\(/);
  assert.match(gameText, /function resolveScoredRoundIds\(/);
  assert.match(gameText, /function createTrend3DSvg\(/);
  assert.match(gameText, /function createTrendPill\(/);
  assert.match(gameText, /function triggerSwapAnim\(/);
  assert.match(gameText, /document\.createElementNS\(ns,\s*'svg'\)/);

  // Switch unificato tra calendario H2H privato e Serie A reale
  const switchOccurrences = (indexText.match(/class="cal-unified-switch"/g) || []).length;
  assert.equal(switchOccurrences, 2, 'cal-unified-switch must appear on both Calendario views');
});

test('Calendario subito dopo il filtro in alto e Mercato unboxed Svincola + Acquista senza Proponi cambio', () => {
  const indexText = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const gameText = fs.readFileSync(new URL('../game.js', import.meta.url), 'utf8');

  // Calendario Serie A: filtro in alto e #matchesGrid subito dopo il filtro (prima dei banner informativi)
  const calSection = indexText.slice(indexText.indexOf('id="partite"'), indexText.indexOf('id="campionato-classifica"'));
  const serieAFilterIdx = calSection.indexOf('class="matches-filter-card"');
  const serieAGridIdx = calSection.indexOf('id="matchesGrid"');
  const serieASourceIdx = calSection.indexOf('class="serie-a-source-banner"');
  const serieANoticeIdx = calSection.indexOf('class="matches-notice"');
  assert.ok(serieAFilterIdx > 0 && serieAGridIdx > serieAFilterIdx, '#matchesGrid deve seguire subito .matches-filter-card');
  assert.ok(serieASourceIdx > serieAGridIdx && serieANoticeIdx > serieAGridIdx, 'Banner/note Serie A devono restare sotto al calendario');

  // Calendario Lega H2H: filtro in alto e #leagueCalendarGrid subito dopo il filtro
  const h2hStart = indexText.indexOf('<div data-app-panel="lega-calendario">');
  const h2hEnd = indexText.indexOf('<!-- 4C. PUNTEGGI FANTASY -->');
  const h2hSection = indexText.slice(h2hStart, h2hEnd);
  const h2hFilterIdx = h2hSection.indexOf('league-cal-filter-card');
  const h2hGridIdx = h2hSection.indexOf('id="leagueCalendarGrid"');
  const h2hBannerIdx = h2hSection.indexOf('id="leagueCalendarBanner"');
  assert.ok(h2hFilterIdx > 0 && h2hGridIdx > h2hFilterIdx, '#leagueCalendarGrid deve seguire subito il filtro H2H');
  assert.ok(h2hBannerIdx > h2hGridIdx, '#leagueCalendarBanner deve trovarsi sotto al calendario H2H');

  // Mercato: zero "Mercato · sostituzione (1 per 1)" e zero "Proponi cambio", flusso Svincola -> Acquista
  assert.doesNotMatch(indexText, /Mercato\s*·\s*sostituzione\s*\(1\s*per\s*1\)/i);
  assert.doesNotMatch(gameText, /Proponi cambio/i);
  for (const id of ['marketWorkspace', 'marketSquadSection', 'marketSquadList', 'marketReleaseBanner', 'marketSlotTicks', 'marketRoleTabs']) {
    assert.match(indexText, new RegExp(`id="${id}"`), `Missing market element #${id}`);
  }
  assert.match(gameText, /function renderMarketSquad\(/);
  assert.match(gameText, /function handleMarketReleaseAction\(/);
  assert.match(gameText, /function handleMarketBuyAction\(/);
  assert.match(gameText, /'Svincola'/);
  assert.match(gameText, /'Acquista'/);
});

test('Modale di conferma svincolo mercato, protezione doppio click e toast sopra bottom nav mobile', () => {
  const indexText = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const gameText = fs.readFileSync(new URL('../game.js', import.meta.url), 'utf8');

  // Toast visibile sopra la bottom nav SOLO in modalità standalone/APK
  assert.match(indexText, /\.toast\{[\s\S]*z-index:1200!important;/);
  assert.match(indexText, /html\[data-standalone="true"\] \.toast\{\s*bottom:calc\(84px \+ env\(safe-area-inset-bottom\)\)!important;/);

  // Modale conferma svincolo reale e sopra la navigazione
  assert.match(indexText, /\.release-modal\{[\s\S]*z-index:1300!important;/);
  assert.match(indexText, /\.release-modal-card\{[\s\S]*max-height:calc\(100dvh - 32px\);overflow-y:auto;/);
  for (const id of [
    'marketReleaseModal', 'marketReleaseModalTitle', 'marketReleaseModalAvatar',
    'marketReleaseModalName', 'marketReleaseModalMeta',
    'marketReleaseModalRecovered', 'marketReleaseModalAfter',
    'marketReleaseModalNote', 'marketReleaseModalError',
    'marketReleaseConfirmBtn', 'marketReleaseCancelBtn', 'marketReleaseCloseBtn'
  ]) {
    assert.match(indexText, new RegExp(`id="${id}"`), `Missing release modal element #${id}`);
  }
  assert.match(indexText, />Conferma svincolo<\/button>/);
  assert.match(indexText, />Annulla<\/button>/);
  assert.match(indexText, /<meta name="theme-color" content="#131410">/);

  // Logica di conferma e guardia doppio click senza window.confirm/window.alert
  assert.match(gameText, /function openMarketReleaseModal\(/);
  assert.match(gameText, /function closeMarketReleaseModal\(/);
  assert.match(gameText, /function confirmMarketRelease\(/);
  assert.match(gameText, /releasingPlayer:\s*false/);
  assert.match(gameText, /if \(state\.releasingPlayer \|\| state\.loading\) return;/);
  assert.match(gameText, /Vuoi davvero svincolare \$\{player\.name\}\?/);
  assert.match(gameText, /summary\.remaining \+ priceOut/);
});







