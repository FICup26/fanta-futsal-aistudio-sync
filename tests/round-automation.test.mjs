import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import {
  ADMIN_EMAIL,
  computeLineupUiState,
  createRoundAutomationController,
  evaluateAutoOpenDecision,
  inspectOfficialRound,
  resolveLeagueRole,
  resolveNextOfficialRoundForFantasy,
  resolveSuperAdminStatus,
  verifyFirebaseIdToken,
  verifySchedulerSecret
} from '../round-automation.js';

const NOW_ISO = '2026-12-24T12:00:00.000Z';
const NOW_MS = Date.parse(NOW_ISO);

function makeMatch({
  matchId,
  home = 'Napoli',
  away = 'Feldi Eboli',
  kickoffIso,
  status = 'scheduled'
}) {
  return {
    matchId,
    homeTeamName: home,
    awayTeamName: away,
    kickoffIso,
    status
  };
}

function makeFakeSerieAService(roundsMap, currentRound = 14) {
  return {
    async getOverview() {
      return { currentRound };
    },
    async getRound(roundNumber) {
      return {
        roundNumber,
        sourceStatus: 'mock',
        matches: roundsMap[roundNumber] || []
      };
    }
  };
}

test('apertura automatica: seleziona la prossima giornata ufficiale valida e precompila le partite', async () => {
  const rounds = {
    14: [
      makeMatch({ matchId: 'm1', kickoffIso: '2026-12-27T18:30:00.000Z' }),
      makeMatch({ matchId: 'm2', kickoffIso: '2026-12-26T19:00:00.000Z', home: 'Meta Catania', away: 'L84' })
    ]
  };
  const controller = createRoundAutomationController({
    serieAService: makeFakeSerieAService(rounds, 14),
    initialEnabled: true,
    nowFn: () => NOW_MS
  });

  const overview = await controller.runOnce({ trigger: 'scheduler' });
  assert.equal(overview.mode, 'preview-local');
  assert.equal(overview.currentRound.roundId, '14');
  assert.equal(overview.currentRound.officialRoundNumber, 14);
  assert.equal(overview.currentRound.status, 'open');
  assert.equal(overview.currentRound.leg, 'Ritorno');
  assert.equal(overview.currentRound.matchCount, 2);
  // Scadenza determinata dall'anticipo del 26 dicembre (19:00 UTC = 20:00 CET)
  assert.equal(overview.currentRound.kickoffAt, '2026-12-26T19:00:00.000Z');
  assert.match(overview.nextKickoffRomeLabel, /26.*20:00/);
  assert.equal(overview.lineupState.tone, 'lime');
  assert.equal(overview.lineupState.label, 'INVIO FORMAZIONE DISPONIBILE');
});

test('mappatura ufficiale <-> fantasy: gestisce partite in date diverse, anticipi e posticipi', () => {
  const matches = [
    makeMatch({ matchId: 'posticipo', kickoffIso: '2026-12-29T20:00:00.000Z' }),
    makeMatch({ matchId: 'anticipo', kickoffIso: '2026-12-26T16:00:00.000Z' }),
    makeMatch({ matchId: 'regolare', kickoffIso: '2026-12-27T17:00:00.000Z' }),
    makeMatch({ matchId: 'rinviata', kickoffIso: '2026-12-25T15:00:00.000Z', status: 'postponed' })
  ];
  const inspected = inspectOfficialRound(10, matches, NOW_MS);
  assert.equal(inspected.roundId, '10');
  assert.equal(inspected.leg, 'Andata');
  assert.equal(inspected.postponedCount, 1);
  // Ignora la partita rinviata e sceglie l'anticipo valido più vicino
  assert.equal(inspected.firstMatchId, 'anticipo');
  assert.equal(inspected.firstKickoffUtcIso, '2026-12-26T16:00:00.000Z');
  assert.equal(inspected.hasFutureDeadline, true);
  assert.equal(inspected.allPostponed, false);
});

test('salta giornate completamente rinviate, scadute o già iniziate', () => {
  const rounds = [
    {
      roundNumber: 14,
      matches: [makeMatch({ matchId: 'r1', kickoffIso: '2026-12-28T18:00:00.000Z', status: 'postponed' })]
    },
    {
      roundNumber: 15,
      matches: [makeMatch({ matchId: 's1', kickoffIso: '2026-12-24T10:00:00.000Z', status: 'live' })]
    },
    {
      roundNumber: 16,
      matches: [makeMatch({ matchId: 'ok1', kickoffIso: '2026-12-30T19:00:00.000Z', status: 'scheduled' })]
    }
  ];
  const { candidate, skipped } = resolveNextOfficialRoundForFantasy({
    rounds,
    existingRoundsById: new Map(),
    startFromRound: 14,
    nowMs: NOW_MS
  });
  assert.equal(candidate.roundNumber, 16);
  assert.deepEqual(
    skipped.map(s => [s.roundId, s.reason]),
    [
      ['14', 'round_postponed'],
      ['15', 'match_already_started']
    ]
  );
});

test('blocco dopo scadenza e nessuna apertura di giornate scadute', () => {
  const decision = evaluateAutoOpenDecision({
    automationEnabled: true,
    currentRound: { roundId: '14', status: 'open', kickoffAt: '2026-12-24T11:30:00.000Z' },
    officialRounds: [],
    nowMs: NOW_MS
  });
  assert.equal(decision.action, 'lock_notice');
  assert.equal(decision.reason, 'kickoff_passed_awaiting_close');

  const uiExpired = computeLineupUiState({
    currentRound: { roundId: '14', status: 'open', kickoffAt: '2026-12-24T11:30:00.000Z' },
    nowMs: NOW_MS,
    lineupSaved: true
  });
  assert.equal(uiExpired.tone, 'red');
  assert.equal(uiExpired.label, 'TERMINE INVIO SCADUTO');
  assert.equal(uiExpired.lineupSaved, true);
});

test('idempotenza: chiamate ripetute o concorrenti non creano giornate duplicate', async () => {
  const rounds = {
    14: [makeMatch({ matchId: 'm1', kickoffIso: '2026-12-27T18:00:00.000Z' })]
  };
  let persistCalls = 0;
  const fakePersistence = {
    async loadState() { return null; },
    async openRoundIdempotent() { persistCalls += 1; },
    async updateRound() {}
  };
  const controller = createRoundAutomationController({
    serieAService: makeFakeSerieAService(rounds, 14),
    persistence: fakePersistence,
    nowFn: () => NOW_MS
  });

  await Promise.all([
    controller.runOnce({ trigger: 'scheduler' }),
    controller.runOnce({ trigger: 'scheduler' })
  ]);
  await controller.runOnce({ trigger: 'scheduler' });

  const overview = controller.getOverview();
  assert.equal(persistCalls, 1);
  assert.equal(overview.mode, 'firebase-admin');
  assert.equal(overview.auditLog.filter(a => a.action === 'auto_open_round').length, 1);
});

test('stati univoci Formazione: lime, gold, red, gray + badge secondario', () => {
  const openState = computeLineupUiState({
    currentRound: { roundId: '14', status: 'open', kickoffAt: '2026-12-27T18:00:00.000Z' },
    nowMs: NOW_MS,
    lineupSaved: true
  });
  assert.equal(openState.tone, 'lime');
  assert.equal(openState.label, 'INVIO FORMAZIONE DISPONIBILE');
  assert.equal(openState.lineupSaved, true);

  const waitingState = computeLineupUiState({
    currentRound: null,
    nextCandidate: { roundNumber: 15, firstKickoffMs: Date.parse('2026-12-29T18:00:00.000Z') },
    nowMs: NOW_MS,
    lineupSaved: false
  });
  assert.equal(waitingState.tone, 'gold');
  assert.equal(waitingState.label, 'PROSSIMA GIORNATA IN ATTESA DI APERTURA AUTOMATICA');
  assert.equal(waitingState.lineupSaved, false);

  const expiredState = computeLineupUiState({
    currentRound: { roundId: '14', status: 'open', kickoffAt: '2026-12-24T10:00:00.000Z' },
    nowMs: NOW_MS
  });
  assert.equal(expiredState.tone, 'red');
  assert.equal(expiredState.label, 'TERMINE INVIO SCADUTO');

  const closedState = computeLineupUiState({
    currentRound: { roundId: '14', status: 'closed', kickoffAt: '2026-12-27T18:00:00.000Z' },
    nowMs: NOW_MS
  });
  assert.equal(closedState.tone, 'gray');
  assert.equal(closedState.label, 'GIORNATA CHIUSA');
});

test('RBAC e rimozione emailVerified: ruoli Super Admin e Admin di lega isolati tramite UID', async () => {
  const missing = await verifyFirebaseIdToken('', { apiKey: 'test-key' });
  assert.equal(missing.ok, false);
  assert.equal(missing.status, 401);

  // Utente standard: autenticato (ok=true) anche senza email verificata, ma NON Super Admin
  const normalUser = await verifyFirebaseIdToken('tok-user', {
    apiKey: 'test-key',
    fetchImpl: async () => ({
      ok: true,
      async json() {
        return { users: [{ localId: 'u1', email: 'player@example.com', emailVerified: false }] };
      }
    })
  });
  assert.equal(normalUser.ok, true);
  assert.equal(normalUser.status, 200);
  assert.equal(normalUser.isSuperAdmin, false);
  assert.equal(normalUser.isAdmin, false);
  assert.equal(normalUser.superAdminSource, 'none');

  // Nessun fallback email: anche ADMIN_EMAIL viene RIFIUTATO come Super Admin se SUPER_ADMIN_UIDS è vuoto e manca il claim
  const noEmailFallback = await verifyFirebaseIdToken('tok-legacy', {
    apiKey: 'test-key',
    fetchImpl: async () => ({
      ok: true,
      async json() {
        return { users: [{ localId: 'sa1', email: ADMIN_EMAIL, emailVerified: false }] };
      }
    })
  });
  assert.equal(noEmailFallback.ok, true);
  assert.equal(noEmailFallback.isSuperAdmin, false);
  assert.equal(noEmailFallback.isAdmin, false);
  assert.equal(noEmailFallback.superAdminSource, 'none');

  // Allowlist UID esplicita: ha precedenza assoluta sull'email (niente confronto email)
  const allowlisted = await verifyFirebaseIdToken('tok-uid', {
    apiKey: 'test-key',
    superAdminUids: 'uid-super-99, uid-other',
    fetchImpl: async () => ({
      ok: true,
      async json() {
        return { users: [{ localId: 'uid-super-99', email: 'qualunque@esempio.it', emailVerified: false }] };
      }
    })
  });
  assert.equal(allowlisted.isSuperAdmin, true);
  assert.equal(allowlisted.superAdminSource, 'uid-allowlist');

  // Con allowlist configurata, la sola email legacy NON concede più Super Admin
  const deniedLegacyWhenAllowlistSet = resolveSuperAdminStatus(
    { uid: 'uid-diverso', email: ADMIN_EMAIL, claims: {} },
    { superAdminUids: 'uid-super-99' }
  );
  assert.equal(deniedLegacyWhenAllowlistSet.isSuperAdmin, false);
  assert.equal(deniedLegacyWhenAllowlistSet.source, 'none');

  // Custom claim superAdmin=true funziona anche senza emailVerified
  const claimed = await verifyFirebaseIdToken('tok-claim', {
    apiKey: 'test-key',
    superAdminUids: 'uid-super-99',
    fetchImpl: async () => ({
      ok: true,
      async json() {
        return {
          users: [{
            localId: 'uid-claim-1',
            email: 'admin@esempio.it',
            emailVerified: false,
            customAttributes: JSON.stringify({ superAdmin: true })
          }]
        };
      }
    })
  });
  assert.equal(claimed.isSuperAdmin, true);
  assert.equal(claimed.superAdminSource, 'custom-claim');

  // Ruoli isolati per singola lega basati solo su UID
  const league = { id: 'lega-a', ownerUid: 'uid-owner' };
  assert.deepEqual(
    resolveLeagueRole({ uid: 'uid-owner', league, memberDoc: { role: 'member' } }),
    { role: 'owner', isMember: true, isLeagueOwner: true, isLeagueAdmin: true, canAdministerLeague: true, canManageLeagueAdmins: true, isSuperAdmin: false }
  );
  assert.deepEqual(
    resolveLeagueRole({ uid: 'uid-coadmin', league, memberDoc: { role: 'admin' } }),
    { role: 'admin', isMember: true, isLeagueOwner: false, isLeagueAdmin: true, canAdministerLeague: true, canManageLeagueAdmins: false, isSuperAdmin: false }
  );
  assert.deepEqual(
    resolveLeagueRole({ uid: 'uid-member', league, memberDoc: { role: 'member' } }),
    { role: 'member', isMember: true, isLeagueOwner: false, isLeagueAdmin: false, canAdministerLeague: false, canManageLeagueAdmins: false, isSuperAdmin: false }
  );
  assert.deepEqual(
    resolveLeagueRole({ uid: 'uid-outsider', league, memberDoc: null }),
    { role: 'none', isMember: false, isLeagueOwner: false, isLeagueAdmin: false, canAdministerLeague: false, canManageLeagueAdmins: false, isSuperAdmin: false }
  );
  const superOnOtherLeague = resolveLeagueRole({ uid: 'uid-sa', league, memberDoc: null, isSuperAdmin: true });
  assert.equal(superOnOtherLeague.canAdministerLeague, true);
  assert.equal(superOnOtherLeague.canManageLeagueAdmins, true);
});

test('verifica segreto scheduler in tempo costante', () => {
  assert.equal(verifySchedulerSecret('my-secret-value', 'my-secret-value'), true);
  assert.equal(verifySchedulerSecret('wrong-secret', 'my-secret-value'), false);
  assert.equal(verifySchedulerSecret('', 'my-secret-value'), false);
  assert.equal(verifySchedulerSecret('abc', ''), false);
});

test('gestione manuale: chiusura e riapertura consentita solo se futura e non conteggiata', async () => {
  let currentNow = NOW_MS;
  const rounds = {
    14: [makeMatch({ matchId: 'm1', kickoffIso: '2026-12-27T18:00:00.000Z' })]
  };
  const controller = createRoundAutomationController({
    serieAService: makeFakeSerieAService(rounds, 14),
    initialEnabled: false,
    nowFn: () => currentNow
  });

  await controller.manualOpenRound({ roundNumber: 14, actor: ADMIN_EMAIL });
  await assert.rejects(
    () => controller.manualOpenRound({ roundNumber: 14, actor: ADMIN_EMAIL }),
    /duplicata/i
  );

  const closed = await controller.manualCloseRound({ roundId: '14', actor: ADMIN_EMAIL });
  assert.equal(closed.currentRound.status, 'closed');

  const reopened = await controller.manualReopenRound({ roundId: '14', actor: ADMIN_EMAIL });
  assert.equal(reopened.currentRound.status, 'open');

  await controller.manualCloseRound({ roundId: '14', actor: ADMIN_EMAIL });
  // Avanziamo oltre la scadenza: la riapertura deve essere bloccata
  currentNow = Date.parse('2026-12-27T19:00:00.000Z');
  await assert.rejects(
    () => controller.manualReopenRound({ roundId: '14', actor: ADMIN_EMAIL }),
    /scaduto/i
  );
});

test('vincoli UI e sicurezza: pannelli admin/formazione presenti, zero emailVerified gating e zero innerHTML', () => {
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const js = fs.readFileSync(new URL('../game.js', import.meta.url), 'utf8');
  const appJs = fs.readFileSync(new URL('../app.js', import.meta.url), 'utf8');

  for (const id of [
    'lineupMainStatus',
    'lineupSentBadge',
    'adminControlCenter',
    'adminAccessDeniedPanel',
    'openLeagueAdminBtn',
    'leagueScoreCalcFeedback',
    'leagueCalculateScoresBtn',
    'admPrecompiledBody',
    'admAuditBody'
  ]) {
    assert.match(html, new RegExp(`id="${id}"`), `Manca #${id} in index.html`);
  }

  for (const removedId of [
    'verifyEmailButton',
    'adminDeniedVerifyBtn',
    'accountAdminVerifyBanner',
    'accountEmailStatusBox',
    'accountEmailVerifyBadge',
    'accountSendVerifyBtn',
    'accountRefreshVerifyBtn'
  ]) {
    assert.doesNotMatch(html, new RegExp(`id="${removedId}"`), `L'elemento rimosso #${removedId} è ancora presente in index.html`);
  }

  const stripComments = src => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  assert.doesNotMatch(stripComments(js), /\bemailVerified\b/);
  assert.doesNotMatch(stripComments(js), /\bADMIN_EMAIL\b/);
  assert.doesNotMatch(stripComments(js), /isLegacySuperAdmin/);
  assert.doesNotMatch(stripComments(appJs), /\bemailVerified\b/);
  assert.doesNotMatch(stripComments(appJs), /sendEmailVerification/);
  assert.doesNotMatch(js, /\.innerHTML\s*=/);
  assert.doesNotMatch(js, /\.outerHTML\s*=/);
  assert.doesNotMatch(js, /document\.write\s*\(/);
});

test('Cloud Functions v2: adapter Firestore idempotente, preserva match manuali e salva telemetria/audit', async () => {
  const { createFirestorePersistence } = await import('../functions/firestore-persistence.js');

  const store = new Map();
  const makeSnap = (id, data) => ({
    id,
    exists: data !== undefined,
    data: () => data
  });
  const makeRef = docPath => ({
    path: docPath,
    id: docPath.split('/').pop(),
    async get() {
      return makeSnap(this.id, store.get(docPath));
    },
    async set(data, opts) {
      const prev = opts?.merge ? (store.get(docPath) || {}) : {};
      store.set(docPath, { ...prev, ...data });
    },
    collection(name) {
      return makeCol(`${docPath}/${name}`);
    }
  });
  const makeCol = colPath => ({
    doc(id) {
      return makeRef(`${colPath}/${id}`);
    },
    async get() {
      const prefix = `${colPath}/`;
      const docs = [];
      for (const [k, v] of store.entries()) {
        if (k.startsWith(prefix) && !k.slice(prefix.length).includes('/')) {
          docs.push(makeSnap(k.slice(prefix.length), v));
        }
      }
      return { docs };
    }
  });
  const fakeDb = {
    doc: makeRef,
    collection: makeCol,
    async runTransaction(fn) {
      const pending = [];
      const tx = {
        async get(ref) { return ref.get(); },
        set(ref, data, opts) { pending.push({ ref, data, opts }); }
      };
      const result = await fn(tx);
      for (const p of pending) {
        const prev = p.opts?.merge ? (store.get(p.ref.path) || {}) : {};
        store.set(p.ref.path, { ...prev, ...p.data });
      }
      return result;
    },
    batch() {
      const ops = [];
      return {
        set(ref, data, opts) { ops.push({ ref, data, opts }); },
        async commit() {
          for (const op of ops) {
            const prev = op.opts?.merge ? (store.get(op.ref.path) || {}) : {};
            store.set(op.ref.path, { ...prev, ...op.data });
          }
        }
      };
    }
  };
  const FakeTimestamp = {
    fromDate(date) {
      return { toDate: () => date, seconds: Math.floor(date.getTime() / 1000) };
    }
  };
  const FakeFieldValue = {
    serverTimestamp() {
      return new Date(NOW_MS);
    }
  };

  // Pre-seed una partita convalidata manualmente dall'admin: NON va sovrascritta
  store.set('fantasyRounds/14/matches/official_m1', {
    manualEntry: true,
    homeScore: 3,
    awayScore: 1,
    status: 'final'
  });

  const persistence = createFirestorePersistence({
    db: fakeDb,
    Timestamp: FakeTimestamp,
    FieldValue: FakeFieldValue
  });

  const futureKickoff = new Date(Date.now() + 72 * 60 * 60 * 1000).toISOString();
  const roundDoc = {
    roundId: '14',
    officialRoundNumber: 14,
    leg: 'Ritorno',
    kickoffAt: futureKickoff,
    status: 'open',
    scoringComplete: false,
    openedBy: 'auto-scheduler',
    source: 'scheduler',
    matches: [
      makeMatch({ matchId: 'm1', kickoffIso: futureKickoff }),
      makeMatch({ matchId: 'm2', kickoffIso: futureKickoff, home: 'Meta Catania', away: 'L84' })
    ]
  };

  const first = await persistence.openRoundIdempotent(roundDoc);
  assert.equal(first.created, true);

  // Seconda chiamata: idempotente, nessuna duplicazione
  const second = await persistence.openRoundIdempotent(roundDoc);
  assert.equal(second.created, false);

  // Verifica fantasyRounds/current con Timestamp reale e adminEmail
  const current = store.get('fantasyRounds/current');
  assert.equal(current.roundId, '14');
  assert.equal(current.status, 'open');
  assert.equal(typeof current.kickoffAt.toDate, 'function');
  assert.equal(current.adminEmail, ADMIN_EMAIL);

  // Partita manuale preservata, nuova partita precompilata
  assert.equal(store.get('fantasyRounds/14/matches/official_m1').manualEntry, true);
  assert.equal(store.get('fantasyRounds/14/matches/official_m1').homeScore, 3);
  assert.equal(store.get('fantasyRounds/14/matches/official_m2').homeTeamName, 'Meta Catania');

  // Telemetria e audit persistiti e ricaricati dopo un "cold start"
  await persistence.saveMeta(
    {
      automationEnabled: false,
      lastRunAt: NOW_ISO,
      nextRunAt: null,
      lastError: '',
      lastDecision: { action: 'noop', reason: 'automation_disabled', roundId: '14' },
      unsyncedMatches: [],
      skippedRounds: [],
      precompiledRound: null,
      auditLog: [{ id: 'a1', action: 'automation_disabled', ok: true, detail: 'Pausa test' }]
    },
    { id: 'a1', action: 'automation_disabled', ok: true, detail: 'Pausa test' }
  );

  const reloaded = await persistence.loadState();
  assert.equal(reloaded.automationEnabled, false);
  assert.equal(reloaded.lastRunAt, NOW_ISO);
  assert.equal(reloaded.currentRound.roundId, '14');
  assert.equal(reloaded.auditLog.length, 1);
  assert.equal(store.get('system_automation/round_scheduler/audit/a1').action, 'automation_disabled');
});

test('Cloud Functions v2: parità moduli shared, segreti in Secret Manager, niente Web API Key, config firebase.json corretta', async () => {
  const { SHARED_FILES } = await import('../functions/sync-shared.mjs');
  for (const filename of SHARED_FILES) {
    const rootBytes = fs.readFileSync(new URL(`../${filename}`, import.meta.url));
    const sharedBytes = fs.readFileSync(new URL(`../functions/shared/${filename}`, import.meta.url));
    assert.deepEqual(sharedBytes, rootBytes, `functions/shared/${filename} non è sincronizzato con la root`);
  }

  const fnIndex = fs.readFileSync(new URL('../functions/index.js', import.meta.url), 'utf8');
  assert.match(fnIndex, /defineSecret\(['"]ROUND_SCHEDULER_SECRET['"]\)/);
  assert.match(fnIndex, /defineString\(['"]SUPER_ADMIN_UIDS['"]/);
  assert.match(fnIndex, /defineString\(['"]ALLOWED_ORIGINS['"]/);
  assert.match(fnIndex, /cors:\s*false/);
  assert.doesNotMatch(fnIndex, /cors:\s*true/);
  assert.doesNotMatch(fnIndex, /\bADMIN_EMAIL\b/);
  assert.match(fnIndex, /verifyIdToken\(idToken,\s*true\)/);
  assert.match(fnIndex, /REGION\s*=\s*['"]europe-west2['"]/);
  assert.match(fnIndex, /TIME_ZONE\s*=\s*['"]Europe\/Rome['"]/);
  assert.match(fnIndex, /every 15 minutes/);
  assert.match(fnIndex, /\/api\/me\/access/);
  assert.match(fnIndex, /\/api\/leagues\/:leagueId\/admin\/overview/);
  assert.match(fnIndex, /\/api\/leagues\/:leagueId\/members\/:targetUid\/role/);
  assert.match(fnIndex, /\/api\/leagues\/:leagueId\/scores\/calculate/);
  assert.match(fnIndex, /requireLeagueAdmin/);
  assert.match(fnIndex, /requireSuperAdmin/);
  assert.doesNotMatch(fnIndex, /\bemail_verified\b/i);
  assert.doesNotMatch(fnIndex, /identitytoolkit/i);
  assert.doesNotMatch(fnIndex, /firebase-config/i);
  assert.doesNotMatch(fnIndex, /apiKey/i);

  const fbConfig = JSON.parse(fs.readFileSync(new URL('../firebase.json', import.meta.url), 'utf8'));
  assert.equal(fbConfig.functions[0].source, 'functions');
  assert.equal(fbConfig.functions[0].runtime, 'nodejs22');
  assert.ok(fbConfig.functions[0].predeploy.some(cmd => cmd.includes('sync-shared.mjs')));
  const hasApiFunctionRewrite = (fbConfig.hosting.rewrites || []).some(
    r => r?.source === '/api/**' || r?.function?.functionId === 'api'
  );
  assert.equal(hasApiFunctionRewrite, false);
  for (const ignored of ['functions/**', 'round-automation.js', 'serie-a-service.js', 'Firestore.rules']) {
    assert.ok(fbConfig.hosting.ignore.includes(ignored), `Hosting ignore deve includere ${ignored}`);
  }

  const gameJs = fs.readFileSync(new URL('../game.js', import.meta.url), 'utf8');
  assert.match(gameJs, /function attachActiveRoundListener/);
  assert.match(gameJs, /onSnapshot\(ref,/);
});

test('RBAC Firestore persistence: isolamento per lega, nomina/revoca admin e calcolo punteggi solo su lega autorizzata', async () => {
  const { createFirestorePersistence } = await import('../functions/firestore-persistence.js');

  const store = new Map();
  const makeSnap = (id, data) => ({
    id,
    exists: data !== undefined,
    data: () => data
  });
  const makeRef = docPath => ({
    path: docPath,
    id: docPath.split('/').pop(),
    async get() { return makeSnap(this.id, store.get(docPath)); },
    async set(data, opts) {
      const prev = opts?.merge ? (store.get(docPath) || {}) : {};
      store.set(docPath, { ...prev, ...data });
    },
    async delete() { store.delete(docPath); },
    collection(name) { return makeCol(`${docPath}/${name}`); }
  });
  const makeCol = colPath => ({
    doc(id) { return makeRef(`${colPath}/${id}`); },
    async get() {
      const prefix = `${colPath}/`;
      const docs = [];
      for (const [k, v] of store.entries()) {
        if (k.startsWith(prefix) && !k.slice(prefix.length).includes('/')) {
          docs.push(makeSnap(k.slice(prefix.length), v));
        }
      }
      return { docs };
    }
  });
  const fakeDb = {
    doc: makeRef,
    collection: makeCol,
    async runTransaction(fn) {
      const pending = [];
      const tx = {
        async get(ref) { return ref.get(); },
        set(ref, data, opts) { pending.push({ type: 'set', ref, data, opts }); },
        delete(ref) { pending.push({ type: 'delete', ref }); }
      };
      const result = await fn(tx);
      for (const p of pending) {
        if (p.type === 'delete') {
          store.delete(p.ref.path);
        } else {
          const prev = p.opts?.merge ? (store.get(p.ref.path) || {}) : {};
          store.set(p.ref.path, { ...prev, ...p.data });
        }
      }
      return result;
    },
    batch() {
      const ops = [];
      return {
        set(ref, data, opts) { ops.push({ ref, data, opts }); },
        async commit() {
          for (const op of ops) {
            const prev = op.opts?.merge ? (store.get(op.ref.path) || {}) : {};
            store.set(op.ref.path, { ...prev, ...op.data });
          }
        }
      };
    }
  };
  const FakeTimestamp = { fromDate: date => ({ toDate: () => date, seconds: Math.floor(date.getTime() / 1000) }) };
  const FakeFieldValue = { serverTimestamp: () => new Date(NOW_MS) };

  // Seed due leghe separate
  store.set('fantasyLeagues/lega-a', { name: 'Lega A', ownerUid: 'owner-a', inviteCode: 'INV_A', archived: false });
  store.set('fantasyLeagues/lega-a/members/owner-a', { displayName: 'Owner A', role: 'admin' });
  store.set('fantasyLeagues/lega-a/members/user-1', { displayName: 'CoAdmin A', role: 'member' });
  store.set('fantasyLeagues/lega-b', { name: 'Lega B', ownerUid: 'owner-b', inviteCode: 'INV_B', archived: false });
  store.set('fantasyLeagues/lega-b/members/owner-b', { displayName: 'Owner B', role: 'admin' });
  store.set('fantasyUserLeagues/user-1/leagues/lega-a', { leagueId: 'lega-a', name: 'Lega A' });
  store.set('fantasyUserLeagues/user-1/leagues/lega-b', { leagueId: 'lega-b', name: 'Lega B' });

  const persistence = createFirestorePersistence({ db: fakeDb, Timestamp: FakeTimestamp, FieldValue: FakeFieldValue });

  // Promozione a admin di lega-a: consentita e loggata
  const promoted = await persistence.setLeagueMemberRole({
    leagueId: 'lega-a',
    targetUid: 'user-1',
    nextRole: 'admin',
    actorUid: 'owner-a',
    actorEmail: 'owner-a@esempio.it'
  });
  assert.equal(promoted.changed, true);
  assert.equal(store.get('fantasyLeagues/lega-a/members/user-1').role, 'admin');

  // user-1 è admin in lega-a ma NON in lega-b
  const ctxA = await persistence.getLeagueAccessContext('lega-a', 'user-1', false);
  const ctxB = await persistence.getLeagueAccessContext('lega-b', 'user-1', false);
  assert.equal(ctxA.access.canAdministerLeague, true);
  assert.equal(ctxB.access.canAdministerLeague, false);

  const listAccess = await persistence.listUserLeagueAccess({ uid: 'user-1', isSuperAdmin: false });
  assert.deepEqual(listAccess.filter(l => l.canAdministerLeague).map(l => l.leagueId), ['lega-a']);

  // Blocca auto-modifica e modifica del ruolo dell'owner
  await assert.rejects(
    () => persistence.setLeagueMemberRole({ leagueId: 'lega-a', targetUid: 'owner-a', nextRole: 'member', actorUid: 'sa-1' }),
    /owner/i
  );
  await assert.rejects(
    () => persistence.setLeagueMemberRole({ leagueId: 'lega-a', targetUid: 'user-1', nextRole: 'member', actorUid: 'user-1' }),
    /te stesso|tuo stesso/i
  );

  // Calcolo punteggi: rifiuta giornata non chiusa
  store.set('fantasyRounds/14', { roundId: '14', status: 'open', scoringComplete: false });
  await assert.rejects(
    () => persistence.calculateLeagueScores({
      leagueId: 'lega-a',
      roundId: '14',
      actorUid: 'user-1',
      playersById: new Map(),
      validateRoster: () => ({ ok: true }),
      validateLineup: () => ({ ok: true }),
      scoreLineup: () => ({ points: 10, byPlayer: new Map() }),
      validateOfficialTabellinoUrl: () => true,
      playerPrice: () => 10
    }),
    /chiusa/i
  );

  // Con giornata chiusa calcola SOLO lega-a, preserva punteggi esistenti, verifica integrità snapshot e NON chiude scoringComplete globale
  store.set('fantasyRounds/14', { roundId: '14', status: 'closed', scoringComplete: false });
  store.set('fantasyRounds/14/events/ev1', { sourceUrl: 'https://divisionecalcioa5.it/match/1', playerId: 'p1', type: 'goal' });
  store.set('fantasyLeagues/lega-a/lineups/14_owner-a', { uid: 'owner-a', roundId: '14', starterIds: ['p1'], captainId: 'p1' });
  store.set('fantasyRosters/owner-a/roundSnapshots/14', { uid: 'owner-a', roundId: '14', playerIds: ['p1'], updatedAt: new Date(NOW_MS) });
  store.set('fantasyLeagues/lega-a/lineups/14_user-1', { uid: 'user-1', roundId: '14', starterIds: ['p1'], captainId: 'p1' });
  store.set('fantasyRosters/user-1/roundSnapshots/14', { uid: 'user-1', roundId: '14', playerIds: ['p1'], updatedAt: new Date(NOW_MS) });
  store.set('fantasyLeagues/lega-a/scores/14_user-1', { uid: 'user-1', roundId: '14', points: 99 });

  const calc = await persistence.calculateLeagueScores({
    leagueId: 'lega-a',
    roundId: '14',
    actorUid: 'user-1',
    playersById: new Map([['p1', { id: 'p1' }]]),
    validateRoster: () => ({ ok: true }),
    validateLineup: () => ({ ok: true }),
    scoreLineup: () => ({ points: 12, byPlayer: new Map([['p1', 12]]) }),
    validateOfficialTabellinoUrl: () => true,
    playerPrice: () => 10
  });
  assert.equal(calc.written, 1);
  assert.equal(calc.preservedScores, 1);
  assert.equal(store.get('fantasyLeagues/lega-a/scores/14_owner-a').points, 12);
  assert.equal(store.get('fantasyLeagues/lega-a/scores/14_owner-a').calculatedBy, 'user-1');
  assert.equal(store.get('fantasyLeagues/lega-a/scores/14_user-1').points, 99);
  assert.equal(store.get('fantasyLeagues/lega-b/scores/14_owner-b'), undefined);
  assert.equal(store.get('fantasyRounds/14').scoringComplete, false);

  // Snapshot privo di updatedAt o con chiavi extra viene scartato come invalido
  store.set('fantasyLeagues/lega-a/members/user-bad', { displayName: 'Bad Snap', role: 'member' });
  store.set('fantasyLeagues/lega-a/lineups/14_user-bad', { uid: 'user-bad', roundId: '14', starterIds: ['p1'], captainId: 'p1' });
  store.set('fantasyRosters/user-bad/roundSnapshots/14', { uid: 'user-bad', roundId: '14', playerIds: ['p1'], extra: true });
  const calcBad = await persistence.calculateLeagueScores({
    leagueId: 'lega-a',
    roundId: '14',
    actorUid: 'owner-a',
    playersById: new Map([['p1', { id: 'p1' }]]),
    validateRoster: () => ({ ok: true }),
    validateLineup: () => ({ ok: true }),
    scoreLineup: () => ({ points: 12, byPlayer: new Map([['p1', 12]]) }),
    validateOfficialTabellinoUrl: () => true,
    playerPrice: () => 10
  });
  assert.equal(calcBad.invalidLineups, 1);
  assert.equal(store.get('fantasyLeagues/lega-a/scores/14_user-bad'), undefined);

  // Lega archiviata: calcolo punteggi rigorosamente bloccato
  store.set('fantasyLeagues/lega-a', { ...store.get('fantasyLeagues/lega-a'), archived: true });
  await assert.rejects(
    () => persistence.calculateLeagueScores({
      leagueId: 'lega-a',
      roundId: '14',
      actorUid: 'owner-a',
      playersById: new Map(),
      validateRoster: () => ({ ok: true }),
      validateLineup: () => ({ ok: true }),
      scoreLineup: () => ({ points: 1, byPlayer: new Map() }),
      validateOfficialTabellinoUrl: () => true,
      playerPrice: () => 10
    }),
    /archiviata/i
  );

  // Ripristina lega-a e verifica revoca immediata dei privilegi di Admin
  store.set('fantasyLeagues/lega-a', { ...store.get('fantasyLeagues/lega-a'), archived: false });
  const demoted = await persistence.setLeagueMemberRole({
    leagueId: 'lega-a',
    targetUid: 'user-1',
    nextRole: 'member',
    actorUid: 'owner-a',
    actorEmail: 'owner-a@esempio.it'
  });
  assert.equal(demoted.changed, true);
  const ctxRevoked = await persistence.getLeagueAccessContext('lega-a', 'user-1', false);
  assert.equal(ctxRevoked.access.canAdministerLeague, false);
  assert.equal(ctxRevoked.access.role, 'member');
  const overviewNoCode = await persistence.getLeagueAdminOverview('lega-a', { includeInviteCode: false });
  assert.equal(overviewNoCode.league.inviteCode, undefined);
  const overviewWithCode = await persistence.getLeagueAdminOverview('lega-a', { includeInviteCode: true });
  assert.equal(overviewWithCode.league.inviteCode, 'INV_A');
});

test('Coerenza Formazione, barra sopra il campo, Centro Controllo Generale e accesso Admin di lega', () => {
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const gameJs = fs.readFileSync(new URL('../game.js', import.meta.url), 'utf8');
  const appJs = fs.readFileSync(new URL('../app.js', import.meta.url), 'utf8');

  // 1. Una sola barra di stato, posizionata PRIMA del campo tattico
  assert.equal((html.match(/id="lineupMainStatusRow"/g) || []).length, 1);
  assert.ok(
    html.indexOf('id="lineupMainStatusRow"') > html.indexOf('class="lineup-subbar"'),
    'lineupMainStatusRow deve trovarsi sotto la subbar/intestazione'
  );
  assert.ok(
    html.indexOf('id="lineupMainStatusRow"') < html.indexOf('id="futsalPitch"'),
    'lineupMainStatusRow deve trovarsi sopra il campo tattico'
  );

  // 2. Barra e pulsante Salva condividono evaluateLineupSaveState() e NON si fidano mai della preview locale
  assert.match(gameJs, /function evaluateLineupSaveState\(/);
  assert.match(gameJs, /function canEditPitchLineup\(\)\s*\{\s*return evaluateLineupSaveState\(\)\.canEdit;/);
  assert.match(gameJs, /submitBtn\.disabled = !s\.canSave;/);
  assert.match(gameJs, /submitBtn\.disabled = !saveState\.canSave;/);
  // computePrimaryLineupIndicator non deve più leggere automationStatus.lineupState
  const indicatorBody = gameJs.slice(
    gameJs.indexOf('function computePrimaryLineupIndicator'),
    gameJs.indexOf('function syncLineupMainStatus')
  );
  assert.doesNotMatch(indicatorBody, /automationStatus\?\.lineupState/);

  // 3. Centro Controllo Generale (Super Admin) e pulsante AMMINISTRA LEGA (Admin di lega)
  assert.match(html, /<h4>CENTRO CONTROLLO GENERALE<\/h4>/);
  assert.match(html, /⚡ CALCOLA GIORNATA/);
  assert.match(html, /id="admPrefillOfficialBtn"/);
  assert.match(html, /id="openLeagueAdminBtn"/);
  assert.match(html, /AMMINISTRA LEGA/);
  assert.match(html, /body:not\(\[data-is-admin="true"\]\) \[data-admin-nav\]\{display:none!important\}/);
  assert.match(html, /body:not\(\[data-is-admin="true"\]\) \[data-admin-only\]\{display:none!important\}/);
  assert.match(gameJs, /function openAdminControlCenter\(/);
  assert.match(gameJs, /function openLeagueAdminPanel\(/);
  assert.match(gameJs, /function calculateSelectedLeagueScores\(/);
  assert.match(gameJs, /headerAdminCalcBtn\.addEventListener\('click', openAdminControlCenter\)/);

  // 4. Auth listener non reindirizza fuori dalla pagina corrente
  assert.doesNotMatch(
    appJs.slice(appJs.indexOf('onAuthStateChanged(auth'), appJs.indexOf('const mobileNavToggle')),
    /setActiveView\('home'\)/
  );
});

test('Spark calendario automatico Serie A: G14 aperta fino alle 20:29:59 e bloccata alle 20:30:00 (2027-01-08T19:30:00Z), rollover automatico G15..G26', async () => {
  const rulesText = fs.readFileSync(new URL('../Firestore.rules', import.meta.url), 'utf8');
  const gameJs = fs.readFileSync(new URL('../game.js', import.meta.url), 'utf8');
  const { default: SERIE_A_SNAPSHOT } = await import('../serie-a-snapshot-data.js');
  const { computeOfficialRoundKickoffSummary } = await import('../serie-a-parser.js');

  // 1. Verifica che Firestore.rules usi request.time e le soglie esatte del calendario Serie A per G14..G26
  const officialSection = rulesText.slice(
    rulesText.indexOf('function officialNextRoundId()'),
    rulesText.indexOf('function roundIsOpenBeforeKickoff()')
  );
  assert.match(rulesText, /function hasManualOpenCurrentRound\(\)/);
  assert.match(rulesText, /function autoRoundNotClosed\(rId\)/);
  assert.match(officialSection, /request\.time < timestamp\.value\(1799436600000\) \? '14'/);

  // Controllo puntuale: 1799436600000 ms === 2027-01-08T19:30:00.000Z === 08/01/2027 20:30:00 Europe/Rome
  assert.equal(new Date(1799436600000).toISOString(), '2027-01-08T19:30:00.000Z');

  for (let r = 14; r <= 26; r++) {
    const matches = SERIE_A_SNAPSHOT.rounds[String(r)] || [];
    const summary = computeOfficialRoundKickoffSummary(matches, r);
    assert.ok(summary?.firstKickoffMs, `Kickoff mancante per giornata ${r}`);
    const expectedLine = `request.time < timestamp.value(${summary.firstKickoffMs}) ? '${r}'`;
    assert.ok(
      officialSection.includes(expectedLine),
      `Firestore.rules deve contenere la soglia ufficiale per G${r}: ${expectedLine}`
    );
  }

  // Sicurezza invariata: nessuna scrittura diretta su fantasyRounds per utenti non Super Admin
  const roundsRuleBlock = rulesText.slice(
    rulesText.indexOf('match /fantasyRounds/{roundId}'),
    rulesText.indexOf('// --- 7. Leghe private')
  );
  assert.match(roundsRuleBlock, /allow create: if isSuperAdmin\(\)/);
  assert.match(roundsRuleBlock, /allow update: if isSuperAdmin\(\)/);
  assert.match(roundsRuleBlock, /allow delete: if false;/);

  // 2. Verifica la logica client-side di resolveSparkCalendarRound in game.js sui bordi esatti
  assert.match(gameJs, /function resolveSparkCalendarRound\(/);
  assert.match(gameJs, /if \(ms != null && ms > nowMs\)/);

  function resolveRoundFromSnapshot(nowMs, closedIds = []) {
    const closedSet = new Set(closedIds.map(String));
    for (let r = 14; r <= 26; r++) {
      const rStr = String(r);
      if (closedSet.has(rStr)) continue;
      const summary = computeOfficialRoundKickoffSummary(SERIE_A_SNAPSHOT.rounds[rStr] || [], r);
      const ms = summary?.firstKickoffMs;
      if (ms != null && ms > nowMs) return { roundId: rStr, kickoffMs: ms };
    }
    return null;
  }

  const g14BeforeOneSec = Date.parse('2027-01-08T19:29:59.000Z');
  const g14ExactCutoff = Date.parse('2027-01-08T19:30:00.000Z');
  const g15ExactCutoff = Date.parse('2027-01-12T14:00:00.000Z');

  assert.deepEqual(resolveRoundFromSnapshot(g14BeforeOneSec), { roundId: '14', kickoffMs: 1799436600000 });
  assert.deepEqual(resolveRoundFromSnapshot(g14ExactCutoff), { roundId: '15', kickoffMs: 1799762400000 });
  assert.deepEqual(resolveRoundFromSnapshot(g15ExactCutoff), { roundId: '16', kickoffMs: 1800039600000 });
});

