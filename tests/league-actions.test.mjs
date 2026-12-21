import test from 'node:test';
import assert from 'node:assert/strict';
import {
  archiveLeagueFlow,
  buildArchiveWarning,
  createLeagueFlow,
  isLeagueArchived,
  joinLeagueFlow,
  loadLeaguesFlow
} from '../league-actions.js';

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return {promise, resolve, reject};
}

function makeForm(fields = {}) {
  const submitBtn = {disabled: false};
  let resetCalls = 0;
  const elements = {};
  for (const [key, value] of Object.entries(fields)) {
    elements[key] = {value};
  }
  const form = {
    elements,
    querySelector(selector) {
      return selector === 'button[type="submit"]' ? submitBtn : null;
    },
    reset() {
      resetCalls += 1;
      for (const field of Object.values(elements)) {
        field.value = '';
      }
    }
  };
  return {
    form,
    submitBtn,
    getResetCalls: () => resetCalls
  };
}

function makeEvent(form) {
  let prevented = false;
  return {
    currentTarget: form,
    preventDefault() {
      prevented = true;
    },
    wasPrevented: () => prevented
  };
}

function makeBaseState(overrides = {}) {
  return {
    uid: 'user-1',
    leagues: [],
    selectedLeague: null,
    pendingInviteCode: '',
    leaguesLoadSeq: 0,
    creatingLeague: false,
    joiningLeague: false,
    ...overrides
  };
}

function sanitizeInviteCode(raw) {
  const cleaned = String(raw || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  return cleaned.length >= 6 && cleaned.length <= 16 ? cleaned : '';
}

function makeCreateDeps(overrides = {}) {
  let nextId = 1;
  let nextCode = 1;
  const flashes = [];
  const saved = [];
  const refreshFailures = [];
  const deps = {
    generateUniqueInviteCode: async () => `CODE${String(nextCode++).padStart(4, '0')}`,
    newLeagueId: () => `league-${nextId++}`,
    safeDisplayName: () => 'Allenatore Test',
    commitCreateLeague: async () => {},
    verifyLeagueExists: async () => false,
    friendlyLeagueError: (err, action) => `${action} non riuscita (${err && err.code ? err.code : 'errore'}).`,
    loadLeagues: async () => {},
    flash: (message, isError = false) => flashes.push({message, isError}),
    onLeagueSaved: league => saved.push(league),
    onRefreshFailed: info => refreshFailures.push(info),
    ...overrides
  };
  return {deps, flashes, saved, refreshFailures};
}

function makeJoinDeps(overrides = {}) {
  const flashes = [];
  const refreshFailures = [];
  const consumedInvites = [];
  const deps = {
    sanitizeInviteCode,
    safeDisplayName: () => 'Allenatore Test',
    getInvite: async () => ({leagueId: 'league-9', leagueName: 'Amici Futsal'}),
    isUserLeagueMember: async () => false,
    commitJoinLeague: async () => {},
    getLeagueById: async () => ({id: 'league-9', name: 'Amici Futsal'}),
    friendlyLeagueError: (err, action) => `${action} non riuscita (${err && err.code ? err.code : 'errore'}).`,
    loadLeagues: async () => {},
    flash: (message, isError = false) => flashes.push({message, isError}),
    onInviteConsumed: code => consumedInvites.push(code),
    onRefreshFailed: info => refreshFailures.push(info),
    ...overrides
  };
  return {deps, flashes, refreshFailures, consumedInvites};
}

test('createLeagueFlow salva il riferimento al form prima di await e resetta anche con event.currentTarget = null', async () => {
  const state = makeBaseState();
  const {form, submitBtn, getResetCalls} = makeForm({name: 'Lega Serie A'});
  const event = makeEvent(form);
  let commitCalls = 0;

  const {deps, flashes, saved} = makeCreateDeps({
    generateUniqueInviteCode: async () => {
      event.currentTarget = null;
      return 'ABCD1234';
    },
    commitCreateLeague: async payload => {
      commitCalls += 1;
      assert.equal(event.currentTarget, null);
      assert.equal(submitBtn.disabled, true);
      assert.equal(payload.name, 'Lega Serie A');
      assert.equal(payload.code, 'ABCD1234');
      assert.equal(payload.ownerUid, 'user-1');
    }
  });

  const result = await createLeagueFlow({event, state, deps});

  assert.equal(event.wasPrevented(), true);
  assert.equal(result.status, 'created');
  assert.equal(result.code, 'ABCD1234');
  assert.equal(result.refreshFailed, false);
  assert.equal(commitCalls, 1);
  assert.equal(getResetCalls(), 1);
  assert.equal(form.elements.name.value, '');
  assert.equal(submitBtn.disabled, false);
  assert.equal(state.creatingLeague, false);
  assert.equal(saved.length, 1);
  assert.equal(state.leagues.length, 1);
  assert.equal(state.selectedLeague.inviteCode, 'ABCD1234');
  assert.match(flashes[0].message, /creata/i);
  assert.match(flashes[0].message, /ABCD1234/);
  assert.equal(flashes[0].isError, false);
});

test('joinLeagueFlow salva il riferimento al form prima di await, resetta e consuma invito in sospeso', async () => {
  const state = makeBaseState({pendingInviteCode: 'INV999AA'});
  const {form, submitBtn, getResetCalls} = makeForm({code: 'inv999aa'});
  const event = makeEvent(form);
  let commitCalls = 0;

  const {deps, flashes, consumedInvites} = makeJoinDeps({
    getInvite: async code => {
      event.currentTarget = null;
      assert.equal(submitBtn.disabled, true);
      assert.equal(code, 'INV999AA');
      return {leagueId: 'league-42', leagueName: 'Coppa Quartiere'};
    },
    commitJoinLeague: async payload => {
      commitCalls += 1;
      assert.equal(payload.leagueId, 'league-42');
      assert.equal(payload.code, 'INV999AA');
    }
  });

  const result = await joinLeagueFlow({event, state, deps});

  assert.equal(result.status, 'joined');
  assert.equal(result.refreshFailed, false);
  assert.equal(commitCalls, 1);
  assert.equal(getResetCalls(), 1);
  assert.equal(submitBtn.disabled, false);
  assert.equal(state.joiningLeague, false);
  assert.deepEqual(consumedInvites, ['INV999AA']);
  assert.match(flashes[0].message, /Coppa Quartiere/);
  assert.equal(flashes[0].isError, false);
});

test('joinLeagueFlow gestisce utente già membro e codice non valido', async () => {
  const state = makeBaseState();
  const memberForm = makeForm({code: 'ALREADY1'});
  let commitCalls = 0;
  const memberCtx = makeJoinDeps({
    isUserLeagueMember: async () => true,
    commitJoinLeague: async () => {
      commitCalls += 1;
    }
  });

  const memberResult = await joinLeagueFlow({
    event: makeEvent(memberForm.form),
    state,
    deps: memberCtx.deps
  });
  assert.equal(memberResult.status, 'already-member');
  assert.equal(commitCalls, 0);
  assert.equal(memberForm.getResetCalls(), 1);
  assert.equal(memberForm.submitBtn.disabled, false);

  const invalidForm = makeForm({code: 'NOPE1234'});
  const invalidCtx = makeJoinDeps({
    getInvite: async () => null
  });
  await assert.rejects(
    () => joinLeagueFlow({event: makeEvent(invalidForm.form), state, deps: invalidCtx.deps}),
    /non valido o scaduto/i
  );
  assert.equal(invalidForm.submitBtn.disabled, false);
  assert.equal(state.joiningLeague, false);
});

test('doppio clic: blocca invii concorrenti ma consente di creare più leghe intenzionalmente con lo stesso nome', async () => {
  const state = makeBaseState();
  const gate = createDeferred();
  let commitCalls = 0;
  const {deps} = makeCreateDeps({
    commitCreateLeague: async () => {
      commitCalls += 1;
      if (commitCalls === 1) await gate.promise;
    }
  });

  const firstForm = makeForm({name: 'Stesso Nome'});
  const p1 = createLeagueFlow({event: makeEvent(firstForm.form), state, deps});
  const p2 = createLeagueFlow({event: makeEvent(firstForm.form), state, deps});

  const secondResult = await p2;
  assert.equal(secondResult.status, 'ignored-in-flight');
  assert.equal(firstForm.submitBtn.disabled, true);

  gate.resolve();
  const firstResult = await p1;
  assert.equal(firstResult.status, 'created');
  assert.equal(commitCalls, 1);
  assert.equal(firstForm.submitBtn.disabled, false);

  // Secondo invio intenzionale dopo il completamento, con lo stesso nome.
  const secondForm = makeForm({name: 'Stesso Nome'});
  const intentionalSecond = await createLeagueFlow({
    event: makeEvent(secondForm.form),
    state,
    deps
  });
  assert.equal(intentionalSecond.status, 'created');
  assert.equal(commitCalls, 2);
  assert.notEqual(intentionalSecond.leagueId, firstResult.leagueId);
  assert.notEqual(intentionalSecond.code, firstResult.code);
  assert.equal(state.leagues.length, 2);
});

test('doppio clic su joinLeagueFlow: blocca invii concorrenti dello stesso modulo', async () => {
  const state = makeBaseState();
  const gate = createDeferred();
  let commitCalls = 0;
  const {deps} = makeJoinDeps({
    commitJoinLeague: async () => {
      commitCalls += 1;
      await gate.promise;
    }
  });

  const formObj = makeForm({code: 'JOIN1234'});
  const p1 = joinLeagueFlow({event: makeEvent(formObj.form), state, deps});
  const p2 = joinLeagueFlow({event: makeEvent(formObj.form), state, deps});

  const second = await p2;
  assert.equal(second.status, 'ignored-in-flight');
  gate.resolve();
  const first = await p1;

  assert.equal(first.status, 'joined');
  assert.equal(commitCalls, 1);
  assert.equal(formObj.submitBtn.disabled, false);
});

test('salvataggio riuscito seguito da errore di aggiornamento non presenta la lega come non creata', async () => {
  const state = makeBaseState();
  const formObj = makeForm({name: 'Lega Persistita'});
  const {deps, flashes, saved, refreshFailures} = makeCreateDeps({
    generateUniqueInviteCode: async () => 'SAVE7777',
    loadLeagues: async () => {
      throw new Error('offline durante il refresh');
    }
  });

  const result = await createLeagueFlow({event: makeEvent(formObj.form), state, deps});

  assert.equal(result.status, 'created');
  assert.equal(result.refreshFailed, true);
  assert.equal(result.code, 'SAVE7777');
  assert.equal(formObj.getResetCalls(), 1);
  assert.equal(saved.length, 1);
  assert.equal(refreshFailures.length, 1);
  assert.equal(state.leagues.length, 1);
  assert.match(flashes[0].message, /creata con successo/i);
  assert.match(flashes[0].message, /SAVE7777/);
  assert.doesNotMatch(flashes[0].message, /non creata|non è stato possibile creare/i);
});

test('ingresso riuscito seguito da errore di aggiornamento conferma l’ingresso invece del fallimento', async () => {
  const state = makeBaseState();
  const formObj = makeForm({code: 'JOIN8888'});
  const {deps, flashes, refreshFailures} = makeJoinDeps({
    loadLeagues: async () => {
      throw new Error('timeout refresh');
    }
  });

  const result = await joinLeagueFlow({event: makeEvent(formObj.form), state, deps});

  assert.equal(result.status, 'joined');
  assert.equal(result.refreshFailed, true);
  assert.equal(formObj.getResetCalls(), 1);
  assert.equal(refreshFailures.length, 1);
  assert.match(flashes[0].message, /Sei entrato/i);
  assert.match(flashes[0].message, /JOIN8888/);
});

test('errore incerto in creazione: verifica esistenza senza ritentare automaticamente', async () => {
  // Caso 1: la verifica trova la lega già salvata -> recupera come creata senza ritentare.
  const state1 = makeBaseState();
  const form1 = makeForm({name: 'Incerto Salvato'});
  let commits1 = 0;
  let verifies1 = 0;
  const ctx1 = makeCreateDeps({
    generateUniqueInviteCode: async () => 'UNCR1111',
    commitCreateLeague: async () => {
      commits1 += 1;
      const err = new Error('network lost');
      err.code = 'unavailable';
      throw err;
    },
    verifyLeagueExists: async () => {
      verifies1 += 1;
      return true;
    }
  });
  const res1 = await createLeagueFlow({event: makeEvent(form1.form), state: state1, deps: ctx1.deps});
  assert.equal(res1.status, 'created-after-uncertain-error');
  assert.equal(commits1, 1);
  assert.equal(verifies1, 1);
  assert.equal(form1.getResetCalls(), 1);
  assert.match(ctx1.flashes[0].message, /UNCR1111/);

  // Caso 2: anche la verifica fallisce -> segnala esito incerto senza ritentare.
  const state2 = makeBaseState();
  const form2 = makeForm({name: 'Incerto Ignoto'});
  let commits2 = 0;
  const ctx2 = makeCreateDeps({
    generateUniqueInviteCode: async () => 'UNCR2222',
    commitCreateLeague: async () => {
      commits2 += 1;
      const err = new Error('timeout');
      err.code = 'deadline-exceeded';
      throw err;
    },
    verifyLeagueExists: async () => {
      throw new Error('still offline');
    }
  });
  await assert.rejects(
    () => createLeagueFlow({event: makeEvent(form2.form), state: state2, deps: ctx2.deps}),
    /Esito della creazione incerto.*non è stata ritentata automaticamente.*UNCR2222/i
  );
  assert.equal(commits2, 1);
  assert.equal(form2.submitBtn.disabled, false);

  // Caso 3: rifiuto definitivo (permission-denied) -> non verifica e non ritenta.
  const state3 = makeBaseState();
  const form3 = makeForm({name: 'Negata'});
  let commits3 = 0;
  let verifies3 = 0;
  const ctx3 = makeCreateDeps({
    commitCreateLeague: async () => {
      commits3 += 1;
      const err = new Error('denied');
      err.code = 'permission-denied';
      throw err;
    },
    verifyLeagueExists: async () => {
      verifies3 += 1;
      return true;
    }
  });
  await assert.rejects(
    () => createLeagueFlow({event: makeEvent(form3.form), state: state3, deps: ctx3.deps}),
    /permission-denied/
  );
  assert.equal(commits3, 1);
  assert.equal(verifies3, 0);
});

test('errore incerto in ingresso: verifica iscrizione senza ritentare automaticamente', async () => {
  const state = makeBaseState();
  const formObj = makeForm({code: 'JOINUNCR'});
  let commits = 0;
  let memberChecks = 0;
  const {deps} = makeJoinDeps({
    isUserLeagueMember: async () => {
      memberChecks += 1;
      return memberChecks >= 2;
    },
    commitJoinLeague: async () => {
      commits += 1;
      const err = new Error('unavailable');
      err.code = 'unavailable';
      throw err;
    }
  });

  const result = await joinLeagueFlow({event: makeEvent(formObj.form), state, deps});
  assert.equal(result.status, 'joined-after-uncertain-error');
  assert.equal(commits, 1);
  assert.equal(memberChecks, 2);
  assert.equal(formObj.getResetCalls(), 1);
});

test('loadLeaguesFlow deduplica ID e impedisce righe duplicate o stale con aggiornamenti concorrenti', async () => {
  const state = makeBaseState();
  const renderedSnapshots = [];
  const slowGate = createDeferred();
  let listCalls = 0;

  const docs = {
    L1: {id: 'L1', name: 'Prima'},
    L2: {id: 'L2', name: 'Seconda'}
  };

  const deps = {
    listUserLeagueIds: async () => {
      listCalls += 1;
      if (listCalls === 1) {
        await slowGate.promise;
        return ['L1', 'L1'];
      }
      return ['L1', 'L1', 'L2', 'BROKEN'];
    },
    getLeagueById: async id => {
      if (id === 'BROKEN') throw new Error('inaccessible');
      return docs[id];
    },
    renderLeagueList: leagues => {
      renderedSnapshots.push(leagues.map(l => l.id));
    },
    openLeague: async () => {}
  };

  const callA = loadLeaguesFlow({state, deps});
  const callB = loadLeaguesFlow({state, deps});

  const resultB = await callB;
  slowGate.resolve();
  const resultA = await callA;

  assert.equal(resultA.status, 'stale');
  assert.equal(resultB.status, 'loaded');
  assert.deepEqual(state.leagues.map(l => l.id), ['L1', 'L2']);
  assert.deepEqual(renderedSnapshots, [['L1', 'L2']]);
});

test('isLeagueArchived e buildArchiveWarning valutano correttamente membri, formazioni e punteggi', () => {
  assert.equal(isLeagueArchived(null), false);
  assert.equal(isLeagueArchived({id: 'L1'}), false);
  assert.equal(isLeagueArchived({id: 'L1', archived: false}), false);
  assert.equal(isLeagueArchived({id: 'L1', archived: true}), true);

  const solo = buildArchiveWarning({
    league: {id: 'L1', members: [{uid: 'u1'}]},
    hasLineups: false,
    hasScores: false
  });
  assert.equal(solo.needsStrongWarning, false);
  assert.equal(solo.hasOtherMembers, false);
  assert.match(solo.message, /sola lettura/i);

  const active = buildArchiveWarning({
    league: {id: 'L2', members: [{uid: 'u1'}, {uid: 'u2'}, {uid: 'u3'}]},
    hasLineups: true,
    hasScores: true
  });
  assert.equal(active.needsStrongWarning, true);
  assert.equal(active.memberCount, 3);
  assert.match(active.message, /3 partecipanti iscritti/);
  assert.match(active.message, /formazioni già inviate/);
  assert.match(active.message, /punteggi già registrati/);
});

test('archiveLeagueFlow gestisce conferma esplicita, solo-owner, doppio invio, recupero incerto e ripristino', async () => {
  const league = {id: 'L10', name: 'Coppa FutSal', ownerUid: 'user-1', archived: false};
  const state = makeBaseState({leagues: [league], selectedLeague: league, archivingLeague: false});
  const flashes = [];
  const commits = [];
  let loadCalls = 0;
  const gate = createDeferred();

  const baseDeps = {
    commitArchiveLeague: async payload => {
      commits.push(payload);
    },
    getLeagueById: async () => state.selectedLeague,
    loadLeagues: async () => {
      loadCalls += 1;
    },
    friendlyLeagueError: (err, action) => `${action} non riuscita (${err?.code || 'errore'}).`,
    flash: (message, isError = false) => flashes.push({message, isError})
  };

  // Non-owner rifiutato
  await assert.rejects(
    () => archiveLeagueFlow({
      league: {...league, ownerUid: 'other-user'},
      archived: true,
      confirmed: true,
      state,
      deps: baseDeps
    }),
    /Solo l’owner della lega/i
  );

  // Mancata conferma esplicita rifiutata
  await assert.rejects(
    () => archiveLeagueFlow({league, archived: true, confirmed: false, state, deps: baseDeps}),
    /Conferma esplicita richiesta/i
  );

  // Motivazione troppo corta (<3 caratteri) rifiutata
  await assert.rejects(
    () => archiveLeagueFlow({league, archived: true, reason: 'ok', confirmed: true, state, deps: baseDeps}),
    /almeno 3 caratteri/i
  );

  // Doppio invio bloccato in volo + motivazione vuota usa fallback sicuro
  const p1 = archiveLeagueFlow({
    league,
    archived: true,
    reason: '',
    confirmed: true,
    state,
    deps: {
      ...baseDeps,
      commitArchiveLeague: async payload => {
        commits.push(payload);
        await gate.promise;
      }
    }
  });
  const p2 = archiveLeagueFlow({league, archived: true, confirmed: true, state, deps: baseDeps});
  assert.equal((await p2).status, 'ignored-in-flight');

  gate.resolve();
  const resArchive = await p1;
  assert.equal(resArchive.status, 'archived');
  assert.equal(resArchive.archived, true);
  assert.equal(state.archivingLeague, false);
  assert.equal(state.selectedLeague.archived, true);
  assert.equal(commits[0].reason.length >= 3, true);
  assert.equal(loadCalls, 1);
  assert.match(flashes[0].message, /archiviata in sola lettura/i);

  // Ripristino con recupero da errore incerto di rete
  const resRestore = await archiveLeagueFlow({
    league: state.selectedLeague,
    archived: false,
    reason: 'Ripresa stagione regolare',
    confirmed: true,
    state,
    deps: {
      ...baseDeps,
      commitArchiveLeague: async () => {
        const err = new Error('unavailable');
        err.code = 'unavailable';
        throw err;
      },
      getLeagueById: async () => ({...league, archived: false})
    }
  });
  assert.equal(resRestore.status, 'unarchived-after-uncertain-error');
  assert.equal(resRestore.archived, false);
  assert.equal(state.selectedLeague.archived, false);
  assert.equal(state.selectedLeague.archivedBy, null);
});
