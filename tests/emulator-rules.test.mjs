import test from 'node:test';
import assert from 'node:assert/strict';

const PROJECT_ID = process.env.GCLOUD_PROJECT || 'fanta-futsal-autonomo';
const AUTH_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST;
const FIRESTORE_HOST = process.env.FIRESTORE_EMULATOR_HOST;

const HAS_EMULATORS = Boolean(AUTH_HOST && FIRESTORE_HOST);

const AUTH_BASE = AUTH_HOST ? `http://${AUTH_HOST}/identitytoolkit.googleapis.com/v1` : '';
const EMU_AUTH_BASE = AUTH_HOST ? `http://${AUTH_HOST}/emulator/v1/projects/${PROJECT_ID}` : '';
const FS_DOC_ROOT = `projects/${PROJECT_ID}/databases/(default)/documents`;
const FS_BASE = FIRESTORE_HOST ? `http://${FIRESTORE_HOST}/v1/${FS_DOC_ROOT}` : '';

function decodeJwtPayload(token) {
  const parts = String(token || '').split('.');
  if (parts.length < 2) return {};
  return JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
}

async function createAuthUser(email, password = 'TestPassword123!', {verifyEmail = false} = {}) {
  const signUpRes = await fetch(`${AUTH_BASE}/accounts:signUp?key=fake-api-key`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({email, password, returnSecureToken: true})
  });
  const signUpData = await signUpRes.json();
  assert.equal(signUpRes.ok, true, `Auth signUp failed for ${email}: ${JSON.stringify(signUpData)}`);

  let idToken = signUpData.idToken;
  const uid = signUpData.localId;

  if (verifyEmail) {
    const oobSendRes = await fetch(`${AUTH_BASE}/accounts:sendOobCode?key=fake-api-key`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({requestType: 'VERIFY_EMAIL', idToken})
    });
    const oobSendData = await oobSendRes.json();
    assert.equal(oobSendRes.ok, true, `sendOobCode failed: ${JSON.stringify(oobSendData)}`);

    const listOobRes = await fetch(`${EMU_AUTH_BASE}/oobCodes`);
    const listOobData = await listOobRes.json();
    const matchCode = (listOobData.oobCodes || []).find(c => c.email === email && c.requestType === 'VERIFY_EMAIL');
    assert.ok(matchCode?.oobCode, `OOB verify code not found for ${email}`);

    const verifyRes = await fetch(`${AUTH_BASE}/accounts:update?key=fake-api-key`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({oobCode: matchCode.oobCode})
    });
    const verifyData = await verifyRes.json();
    assert.equal(verifyRes.ok, true, `accounts:update verify failed: ${JSON.stringify(verifyData)}`);

    const signInRes = await fetch(`${AUTH_BASE}/accounts:signInWithPassword?key=fake-api-key`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({email, password, returnSecureToken: true})
    });
    const signInData = await signInRes.json();
    assert.equal(signInRes.ok, true, `signInWithPassword failed: ${JSON.stringify(signInData)}`);
    idToken = signInData.idToken;
    const claims = decodeJwtPayload(idToken);
    assert.equal(claims.email_verified, true, 'Admin token must carry email_verified: true');
  }

  return {uid, email, idToken};
}

function fsVal(v) {
  if (v === null) return {nullValue: null};
  if (typeof v === 'boolean') return {booleanValue: v};
  if (typeof v === 'number') {
    return Number.isInteger(v) ? {integerValue: String(v)} : {doubleValue: v};
  }
  if (typeof v === 'string') return {stringValue: v};
  if (v instanceof Date) return {timestampValue: v.toISOString()};
  if (v && typeof v === 'object' && typeof v.timestampValue === 'string') return {timestampValue: v.timestampValue};
  if (Array.isArray(v)) return {arrayValue: {values: v.map(fsVal)}};
  if (v && typeof v === 'object') {
    const fields = {};
    for (const [k, val] of Object.entries(v)) {
      if (val !== undefined) fields[k] = fsVal(val);
    }
    return {mapValue: {fields}};
  }
  return {stringValue: String(v)};
}

function docFields(obj) {
  const fields = {};
  for (const [k, v] of Object.entries(obj || {})) {
    if (v !== undefined) fields[k] = fsVal(v);
  }
  return fields;
}

function writeSet(path, data, {exists = null, updateMask = null, serverTimes = []} = {}) {
  const write = {
    update: {
      name: `${FS_DOC_ROOT}/${path}`,
      fields: docFields(data)
    }
  };
  if (exists !== null) {
    write.currentDocument = {exists};
  }
  if (Array.isArray(updateMask) && updateMask.length) {
    write.updateMask = {fieldPaths: updateMask};
  }
  if (Array.isArray(serverTimes) && serverTimes.length) {
    write.updateTransforms = serverTimes.map(fieldPath => ({
      fieldPath,
      setToServerValue: 'REQUEST_TIME'
    }));
  }
  return write;
}

function writeDelete(path) {
  return {delete: `${FS_DOC_ROOT}/${path}`};
}

async function fsCommit(idToken, writes) {
  const res = await fetch(`${FS_BASE}:commit`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${idToken}`
    },
    body: JSON.stringify({writes})
  });
  const body = await res.json().catch(() => ({}));
  return {ok: res.ok, status: res.status, body};
}

async function fsGet(idToken, path) {
  const res = await fetch(`${FS_BASE}/${path}`, {
    headers: {'Authorization': `Bearer ${idToken}`}
  });
  const body = await res.json().catch(() => ({}));
  return {ok: res.ok, status: res.status, body};
}

async function fsList(idToken, colPath) {
  const res = await fetch(`${FS_BASE}/${colPath}`, {
    headers: {'Authorization': `Bearer ${idToken}`}
  });
  const body = await res.json().catch(() => ({}));
  return {ok: res.ok, status: res.status, body};
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

test('Firestore + Auth Emulator: archiviazione sicura leghe, blocco automatico post-kickoff e flusso eventi/punteggi', {
  skip: !HAS_EMULATORS ? 'Richiede FIREBASE_AUTH_EMULATOR_HOST e FIRESTORE_EMULATOR_HOST' : false
}, async () => {
  const admin = await createAuthUser('u7280500384@gmail.com', 'AdminPass123!', {verifyEmail: true});
  const owner = await createAuthUser('owner@fantafutsal.test');
  const member = await createAuthUser('member@fantafutsal.test');
  const joiner = await createAuthUser('joiner@fantafutsal.test');

  const leagueId = 'L_EMU_1';
  const inviteCode = 'EMU2627A';
  const initialOwnerRoster = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8', 'p9', 'p10'];
  const initialMemberRoster = ['q1', 'q2', 'q3', 'q4', 'q5', 'q6', 'q7', 'q8', 'q9', 'q10'];

  // 1. Setup rose complete per owner e member
  let res = await fsCommit(owner.idToken, [
    writeSet(`fantasyRosters/${owner.uid}`, {playerIds: initialOwnerRoster, complete: true}, {exists: false, serverTimes: ['updatedAt']})
  ]);
  assert.equal(res.ok, true, `Owner roster create failed: ${JSON.stringify(res.body)}`);

  res = await fsCommit(member.idToken, [
    writeSet(`fantasyRosters/${member.uid}`, {playerIds: initialMemberRoster, complete: true}, {exists: false, serverTimes: ['updatedAt']})
  ]);
  assert.equal(res.ok, true, `Member roster create failed: ${JSON.stringify(res.body)}`);

  // 2. Owner crea lega attiva; member si unisce con ruolo member (escalation a owner respinta)
  res = await fsCommit(owner.idToken, [
    writeSet(`fantasyLeagues/${leagueId}`, {name: 'Lega Emulator', ownerUid: owner.uid, inviteCode}, {exists: false, serverTimes: ['createdAt']}),
    writeSet(`fantasyInvites/${inviteCode}`, {leagueId, leagueName: 'Lega Emulator', createdBy: owner.uid}, {exists: false, serverTimes: ['createdAt']}),
    writeSet(`fantasyLeagues/${leagueId}/members/${owner.uid}`, {uid: owner.uid, displayName: 'Owner', inviteCode, role: 'owner'}, {exists: false, serverTimes: ['joinedAt']}),
    writeSet(`fantasyUserLeagues/${owner.uid}/leagues/${leagueId}`, {leagueId}, {exists: false, serverTimes: ['joinedAt']})
  ]);
  assert.equal(res.ok, true, `Create league failed: ${JSON.stringify(res.body)}`);

  res = await fsCommit(member.idToken, [
    writeSet(`fantasyLeagues/${leagueId}/members/${member.uid}`, {uid: member.uid, displayName: 'Member', inviteCode, role: 'owner'}, {exists: false, serverTimes: ['joinedAt']}),
    writeSet(`fantasyUserLeagues/${member.uid}/leagues/${leagueId}`, {leagueId}, {exists: false, serverTimes: ['joinedAt']})
  ]);
  assert.equal(res.status, 403, 'Privilege escalation joining as owner must be denied');

  res = await fsCommit(member.idToken, [
    writeSet(`fantasyLeagues/${leagueId}/members/${member.uid}`, {uid: member.uid, displayName: 'Member', inviteCode, role: 'member'}, {exists: false, serverTimes: ['joinedAt']}),
    writeSet(`fantasyUserLeagues/${member.uid}/leagues/${leagueId}`, {leagueId}, {exists: false, serverTimes: ['joinedAt']})
  ]);
  assert.equal(res.ok, true, `Member join failed: ${JSON.stringify(res.body)}`);

  // 3. Admin verificato apre la giornata 14 con kickoff iniziale tra 120 secondi
  const farKickoff = new Date(Date.now() + 120_000);
  res = await fsCommit(admin.idToken, [
    writeSet('fantasyRounds/current', {roundId: '14', status: 'open', scoringComplete: false, kickoffAt: farKickoff, adminEmail: admin.email}, {serverTimes: ['createdAt', 'updatedAt']}),
    writeSet('fantasyRounds/14', {roundId: '14', status: 'open', scoringComplete: false, kickoffAt: farKickoff, adminEmail: admin.email}, {serverTimes: ['createdAt', 'updatedAt']})
  ]);
  assert.equal(res.ok, true, `Admin open round 14 failed: ${JSON.stringify(res.body)}`);

  // Non-owner non può archiviare la lega
  res = await fsCommit(member.idToken, [
    writeSet(`fantasyLeagues/${leagueId}`, {archived: true, archivedBy: member.uid}, {exists: true, updateMask: ['archived', 'archivedBy'], serverTimes: ['archivedAt', 'updatedAt']}),
    writeSet(`fantasyLeagues/${leagueId}/adminLogs/log_unauth`, {
      action: 'archive_league', actorUid: member.uid, actorEmail: member.email, targetUid: null,
      reason: 'Tentativo non autorizzato', before: {archived: false}, after: {archived: true}
    }, {exists: false, serverTimes: ['createdAt']})
  ]);
  assert.equal(res.status, 403, 'Non-owner archive must be denied');

  // 4. Owner archivia la lega (sola lettura reversibile)
  res = await fsCommit(owner.idToken, [
    writeSet(`fantasyLeagues/${leagueId}`, {archived: true, archivedBy: owner.uid}, {exists: true, updateMask: ['archived', 'archivedBy'], serverTimes: ['archivedAt', 'updatedAt']}),
    writeSet(`fantasyLeagues/${leagueId}/adminLogs/log_archive_1`, {
      action: 'archive_league', actorUid: owner.uid, actorEmail: owner.email, targetUid: null,
      reason: 'Fine torneo di prova', before: {archived: false}, after: {archived: true}
    }, {exists: false, serverTimes: ['createdAt']})
  ]);
  assert.equal(res.ok, true, `Owner archive failed: ${JSON.stringify(res.body)}`);

  // Verifica sola lettura su lega archiviata: tutte le mutazioni devono fallire (403)
  res = await fsCommit(joiner.idToken, [
    writeSet(`fantasyLeagues/${leagueId}/members/${joiner.uid}`, {uid: joiner.uid, displayName: 'Joiner', inviteCode, role: 'member'}, {exists: false, serverTimes: ['joinedAt']}),
    writeSet(`fantasyUserLeagues/${joiner.uid}/leagues/${leagueId}`, {leagueId}, {exists: false, serverTimes: ['joinedAt']})
  ]);
  assert.equal(res.status, 403, 'Join on archived league must be denied');

  res = await fsCommit(member.idToken, [
    writeSet(`fantasyLeagues/${leagueId}/lineups/14_${member.uid}`, {
      uid: member.uid, roundId: '14', starterIds: ['q1', 'q2', 'q3', 'q4', 'q5'], captainId: 'q2'
    }, {serverTimes: ['updatedAt']})
  ]);
  assert.equal(res.status, 403, 'Lineup write on archived league must be denied');

  res = await fsCommit(member.idToken, [
    writeSet('fantasyTrades/trade_archived', {
      leagueId, fromUid: member.uid, toUid: owner.uid, fromPlayerId: 'q2', toPlayerId: 'p2', status: 'pending', roundId: '14'
    }, {exists: false, serverTimes: ['createdAt']}),
    writeSet(`fantasyActiveTradePairs/${member.uid}_${owner.uid}`, {
      tradeId: 'trade_archived', fromUid: member.uid, toUid: owner.uid, leagueId, roundId: '14'
    }, {exists: false, serverTimes: ['createdAt']})
  ]);
  assert.equal(res.status, 403, 'Trade creation on archived league must be denied');

  res = await fsCommit(owner.idToken, [
    writeSet(`fantasyLeagues/${leagueId}`, {name: 'Nome Bloccato', archived: false, archivedAt: null, archivedBy: null}, {exists: true, updateMask: ['name', 'archived', 'archivedAt', 'archivedBy'], serverTimes: ['updatedAt']})
  ]);
  assert.equal(res.status, 403, 'Rename during restore/archived must be denied');

  res = await fsCommit(owner.idToken, [
    writeSet(`fantasyLeagues/${leagueId}/members/${member.uid}`, {role: 'admin'}, {exists: true, updateMask: ['role'], serverTimes: ['updatedAt']})
  ]);
  assert.equal(res.status, 403, 'Member promotion on archived league must be denied');

  res = await fsCommit(owner.idToken, [
    writeDelete(`fantasyLeagues/${leagueId}/members/${member.uid}`),
    writeDelete(`fantasyUserLeagues/${member.uid}/leagues/${leagueId}`)
  ]);
  assert.equal(res.status, 403, 'Member removal on archived league must be denied');

  // Letture storiche restano accessibili anche a lega archiviata
  assert.equal((await fsGet(member.idToken, `fantasyLeagues/${leagueId}`)).ok, true);
  assert.equal((await fsList(member.idToken, `fantasyLeagues/${leagueId}/members`)).ok, true);
  assert.equal((await fsList(member.idToken, `fantasyLeagues/${leagueId}/scores`)).ok, true);
  assert.equal((await fsList(owner.idToken, `fantasyLeagues/${leagueId}/adminLogs`)).ok, true);

  // 5. Owner ripristina la lega attiva -> mutazioni tornano consentite
  res = await fsCommit(owner.idToken, [
    writeSet(`fantasyLeagues/${leagueId}`, {archived: false, archivedAt: null, archivedBy: null}, {exists: true, updateMask: ['archived', 'archivedAt', 'archivedBy'], serverTimes: ['updatedAt']}),
    writeSet(`fantasyLeagues/${leagueId}/adminLogs/log_unarchive_1`, {
      action: 'unarchive_league', actorUid: owner.uid, actorEmail: owner.email, targetUid: null,
      reason: 'Ripristino dopo verifica', before: {archived: true}, after: {archived: false}
    }, {exists: false, serverTimes: ['createdAt']})
  ]);
  assert.equal(res.ok, true, `Owner restore failed: ${JSON.stringify(res.body)}`);

  res = await fsCommit(member.idToken, [
    writeSet(`fantasyLeagues/${leagueId}/lineups/14_${member.uid}`, {
      uid: member.uid, roundId: '14', starterIds: ['q1', 'q2', 'q3', 'q4', 'q5'], captainId: 'q2'
    }, {serverTimes: ['updatedAt']})
  ]);
  assert.equal(res.ok, true, `Lineup write after restore failed: ${JSON.stringify(res.body)}`);

  res = await fsCommit(joiner.idToken, [
    writeSet(`fantasyLeagues/${leagueId}/members/${joiner.uid}`, {uid: joiner.uid, displayName: 'Joiner', inviteCode, role: 'member'}, {exists: false, serverTimes: ['joinedAt']}),
    writeSet(`fantasyUserLeagues/${joiner.uid}/leagues/${leagueId}`, {leagueId}, {exists: false, serverTimes: ['joinedAt']})
  ]);
  assert.equal(res.ok, true, `Join after restore failed: ${JSON.stringify(res.body)}`);

  // Proposta e accettazione bilaterale scambio su lega ripristinata prima del kickoff
  res = await fsCommit(member.idToken, [
    writeSet('fantasyTrades/trade_ok_1', {
      leagueId, fromUid: member.uid, toUid: owner.uid, fromPlayerId: 'q2', toPlayerId: 'p2', status: 'pending', roundId: '14'
    }, {exists: false, serverTimes: ['createdAt']}),
    writeSet(`fantasyActiveTradePairs/${member.uid}_${owner.uid}`, {
      tradeId: 'trade_ok_1', fromUid: member.uid, toUid: owner.uid, leagueId, roundId: '14'
    }, {exists: false, serverTimes: ['createdAt']})
  ]);
  assert.equal(res.ok, true, `Trade propose failed: ${JSON.stringify(res.body)}`);

  const tradedMemberRoster = initialMemberRoster.filter(id => id !== 'q2').concat('p2');
  const tradedOwnerRoster = initialOwnerRoster.filter(id => id !== 'p2').concat('q2');
  res = await fsCommit(owner.idToken, [
    writeSet(`fantasyTransfers/${member.uid}/rounds/14`, {count: 1, lastTradeId: 'trade_ok_1'}, {exists: false, serverTimes: ['updatedAt']}),
    writeSet(`fantasyTransfers/${owner.uid}/rounds/14`, {count: 1, lastTradeId: 'trade_ok_1'}, {exists: false, serverTimes: ['updatedAt']}),
    writeSet(`fantasyRosters/${member.uid}`, {playerIds: tradedMemberRoster, complete: true, lastTradeId: 'trade_ok_1'}, {exists: true, serverTimes: ['updatedAt']}),
    writeSet(`fantasyRosters/${owner.uid}`, {playerIds: tradedOwnerRoster, complete: true, lastTradeId: 'trade_ok_1'}, {exists: true, serverTimes: ['updatedAt']}),
    writeSet(`fantasyRosters/${member.uid}/roundSnapshots/14`, {uid: member.uid, roundId: '14', playerIds: tradedMemberRoster}, {serverTimes: ['updatedAt']}),
    writeSet(`fantasyRosters/${owner.uid}/roundSnapshots/14`, {uid: owner.uid, roundId: '14', playerIds: tradedOwnerRoster}, {serverTimes: ['updatedAt']}),
    writeSet('fantasyTrades/trade_ok_1', {
      status: 'settled', acceptedBy: owner.uid, settledBy: 'bilateral-consent'
    }, {exists: true, updateMask: ['status', 'acceptedBy', 'settledBy'], serverTimes: ['acceptedAt', 'settledAt']}),
    writeDelete(`fantasyActiveTradePairs/${member.uid}_${owner.uid}`)
  ]);
  assert.equal(res.ok, true, `Bilateral trade settle failed: ${JSON.stringify(res.body)}`);

  // 6. Admin sincronizza il kickoff ufficiale (tra 1.8s) prima che il vecchio kickoff scada -> cambio 1-per-1 ok, poi scatta blocco automatico
  const soonKickoff = new Date(Date.now() + 1800);
  res = await fsCommit(admin.idToken, [
    writeSet('fantasyRounds/current', {kickoffAt: soonKickoff, sourceUrl: 'https://divisionecalcioa5.it/serie-a/?md=14'}, {exists: true, updateMask: ['kickoffAt', 'sourceUrl'], serverTimes: ['updatedAt', 'kickoffSyncedAt']}),
    writeSet('fantasyRounds/14', {kickoffAt: soonKickoff, sourceUrl: 'https://divisionecalcioa5.it/serie-a/?md=14'}, {exists: true, updateMask: ['kickoffAt', 'sourceUrl'], serverTimes: ['updatedAt', 'kickoffSyncedAt']})
  ]);
  assert.equal(res.ok, true, `Admin kickoff sync failed: ${JSON.stringify(res.body)}`);

  // Cambio 1-per-1 prima del kickoff (count da 1 -> 2)
  const swappedOwnerRoster = tradedOwnerRoster.filter(id => id !== 'p10').concat('p99');
  res = await fsCommit(owner.idToken, [
    writeSet(`fantasyTransfers/${owner.uid}/rounds/14`, {count: 2}, {exists: true, updateMask: ['count'], serverTimes: ['updatedAt']}),
    writeSet(`fantasyRosters/${owner.uid}`, {playerIds: swappedOwnerRoster, complete: true}, {exists: true, serverTimes: ['updatedAt']}),
    writeSet(`fantasyRosters/${owner.uid}/roundSnapshots/14`, {uid: owner.uid, roundId: '14', playerIds: swappedOwnerRoster}, {serverTimes: ['updatedAt']})
  ]);
  assert.equal(res.ok, true, `Pre-kickoff market swap failed: ${JSON.stringify(res.body)}`);

  // Attesa superamento kickoff reale sul server dell'emulatore
  await sleep(2300);

  // Post-kickoff con giornata ancora 'open': formazioni, mercato, scambi e spostamento kickoff bloccati lato Firestore Rules!
  res = await fsCommit(member.idToken, [
    writeSet(`fantasyLeagues/${leagueId}/lineups/14_${member.uid}`, {
      uid: member.uid, roundId: '14', starterIds: ['q1', 'q3', 'q4', 'q5', 'q6'], captainId: 'q3'
    }, {serverTimes: ['updatedAt']})
  ]);
  assert.equal(res.status, 403, 'Post-kickoff lineup write must fail even while round status is open');

  const lateSwapRoster = swappedOwnerRoster.filter(id => id !== 'p9').concat('p98');
  res = await fsCommit(owner.idToken, [
    writeSet(`fantasyTransfers/${owner.uid}/rounds/14`, {count: 3}, {exists: true, updateMask: ['count'], serverTimes: ['updatedAt']}),
    writeSet(`fantasyRosters/${owner.uid}`, {playerIds: lateSwapRoster, complete: true}, {exists: true, serverTimes: ['updatedAt']}),
    writeSet(`fantasyRosters/${owner.uid}/roundSnapshots/14`, {uid: owner.uid, roundId: '14', playerIds: lateSwapRoster}, {serverTimes: ['updatedAt']})
  ]);
  assert.equal(res.status, 403, 'Post-kickoff market swap must fail even while round status is open');

  res = await fsCommit(member.idToken, [
    writeSet('fantasyTrades/trade_post_kickoff', {
      leagueId, fromUid: member.uid, toUid: owner.uid, fromPlayerId: 'q3', toPlayerId: 'p3', status: 'pending', roundId: '14'
    }, {exists: false, serverTimes: ['createdAt']}),
    writeSet(`fantasyActiveTradePairs/${member.uid}_${owner.uid}`, {
      tradeId: 'trade_post_kickoff', fromUid: member.uid, toUid: owner.uid, leagueId, roundId: '14'
    }, {exists: false, serverTimes: ['createdAt']})
  ]);
  assert.equal(res.status, 403, 'Post-kickoff trade propose must fail');

  res = await fsCommit(admin.idToken, [
    writeSet('fantasyRounds/current', {kickoffAt: new Date(Date.now() + 60_000)}, {exists: true, updateMask: ['kickoffAt'], serverTimes: ['updatedAt', 'kickoffSyncedAt']}),
    writeSet('fantasyRounds/14', {kickoffAt: new Date(Date.now() + 60_000)}, {exists: true, updateMask: ['kickoffAt'], serverTimes: ['updatedAt', 'kickoffSyncedAt']})
  ]);
  assert.equal(res.status, 403, 'Admin cannot push kickoff forward once previous kickoff has passed');

  // 7. Flusso admin post-kickoff: inserimento evento su giornata open, chiusura, punteggi append-only e rettifica
  res = await fsCommit(admin.idToken, [
    writeSet('fantasyRounds/14/events/ev_1', {
      playerId: 'q2', type: 'goal', matchId: '14.1_IT.K.A.SA',
      sourceUrl: 'https://divisionecalcioa5.it/partita/?match_id=14.1_IT.K.A.SA&season=2026-27&pid=28909',
      createdBy: admin.email
    }, {exists: false, serverTimes: ['createdAt']})
  ]);
  assert.equal(res.ok, true, `Admin event insert while round open failed: ${JSON.stringify(res.body)}`);

  // Punteggi negati prima della chiusura
  res = await fsCommit(admin.idToken, [
    writeSet(`fantasyLeagues/${leagueId}/scores/14_${member.uid}`, {
      uid: member.uid, roundId: '14', points: 6, byPlayer: {q1: 0}, eventCount: 1, calculatedBy: admin.email
    }, {exists: false, serverTimes: ['updatedAt']})
  ]);
  assert.equal(res.status, 403, 'Scores creation before round close must fail');

  // Chiusura giornata 14
  res = await fsCommit(admin.idToken, [
    writeSet('fantasyRounds/current', {status: 'closed', closedBy: admin.email}, {exists: true, updateMask: ['status', 'closedBy'], serverTimes: ['closedAt']}),
    writeSet('fantasyRounds/14', {status: 'closed', closedBy: admin.email}, {exists: true, updateMask: ['status', 'closedBy'], serverTimes: ['closedAt']})
  ]);
  assert.equal(res.ok, true, `Admin round close failed: ${JSON.stringify(res.body)}`);

  // Inserimento evento consentito anche su giornata chiusa prima di scoringComplete == true
  res = await fsCommit(admin.idToken, [
    writeSet('fantasyRounds/14/events/ev_2', {
      playerId: 'q3', type: 'yellow', matchId: '14.1_IT.K.A.SA',
      sourceUrl: 'https://divisionecalcioa5.it/partita/?match_id=14.1_IT.K.A.SA&season=2026-27&pid=28909',
      createdBy: admin.email
    }, {exists: false, serverTimes: ['createdAt']})
  ]);
  assert.equal(res.ok, true, `Admin event insert before scoringComplete failed: ${JSON.stringify(res.body)}`);

  // Calcolo punteggio iniziale + divieto di sovrascrittura + rettifica append-only
  res = await fsCommit(admin.idToken, [
    writeSet(`fantasyLeagues/${leagueId}/scores/14_${member.uid}`, {
      uid: member.uid, roundId: '14', points: 5, byPlayer: {q1: 0, q3: -1}, eventCount: 2, calculatedBy: admin.email
    }, {exists: false, serverTimes: ['updatedAt']})
  ]);
  assert.equal(res.ok, true, `Admin initial score create failed: ${JSON.stringify(res.body)}`);

  res = await fsCommit(admin.idToken, [
    writeSet(`fantasyLeagues/${leagueId}/scores/14_${member.uid}`, {
      uid: member.uid, roundId: '14', points: 99, byPlayer: {q1: 99}, eventCount: 2, calculatedBy: admin.email
    }, {exists: true, serverTimes: ['updatedAt']})
  ]);
  assert.equal(res.status, 403, 'Score overwrite must be denied');

  res = await fsCommit(admin.idToken, [
    writeSet(`fantasyLeagues/${leagueId}/scoreAdjustments/adj_1`, {
      uid: member.uid, roundId: '14', delta: 3,
      reason: 'Gol convalidato da referto ufficiale post-gara',
      sourceUrl: 'https://divisionecalcioa5.it/partita/?match_id=14.1_IT.K.A.SA&season=2026-27&pid=28909',
      createdBy: admin.email
    }, {exists: false, serverTimes: ['createdAt']})
  ]);
  assert.equal(res.ok, true, `Admin append-only adjustment failed: ${JSON.stringify(res.body)}`);

  // Segnalazione scoringComplete == true blocca ulteriori eventi sulla giornata
  res = await fsCommit(admin.idToken, [
    writeSet('fantasyRounds/current', {scoringComplete: true}, {exists: true, updateMask: ['scoringComplete'], serverTimes: ['updatedAt']}),
    writeSet('fantasyRounds/14', {scoringComplete: true}, {exists: true, updateMask: ['scoringComplete'], serverTimes: ['updatedAt']})
  ]);
  assert.equal(res.ok, true, `Admin scoringComplete update failed: ${JSON.stringify(res.body)}`);

  res = await fsCommit(admin.idToken, [
    writeSet('fantasyRounds/14/events/ev_3', {
      playerId: 'q4', type: 'goal', matchId: '14.1_IT.K.A.SA',
      sourceUrl: 'https://divisionecalcioa5.it/partita/?match_id=14.1_IT.K.A.SA&season=2026-27&pid=28909',
      createdBy: admin.email
    }, {exists: false, serverTimes: ['createdAt']})
  ]);
  assert.equal(res.status, 403, 'Events after scoringComplete == true must be denied');
});
