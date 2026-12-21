// Logica condivisa per creazione, ingresso e caricamento leghe private.
// Pensata per evitare problemi con event.currentTarget dopo await, doppi invii,
// esiti incerti non verificati e duplicati su aggiornamenti concorrenti.

const DEFINITE_REJECT_CODES = new Set([
  'permission-denied',
  'unauthenticated',
  'invalid-argument',
  'failed-precondition',
  'already-exists'
]);

function isDefiniteRejection(error) {
  return Boolean(error && typeof error.code === 'string' && DEFINITE_REJECT_CODES.has(error.code));
}

function getSubmitButton(form) {
  if (!form || typeof form.querySelector !== 'function') return null;
  return form.querySelector('button[type="submit"]');
}

function upsertLeagueById(list, league) {
  const byId = new Map();
  for (const item of Array.isArray(list) ? list : []) {
    if (item && item.id) byId.set(String(item.id), item);
  }
  if (league && league.id) byId.set(String(league.id), league);
  return [...byId.values()];
}

export async function createLeagueFlow({event, state, deps}) {
  if (event && typeof event.preventDefault === 'function') event.preventDefault();
  // Salva subito il riferimento al form: dopo il primo await event.currentTarget diventa null.
  const form = event ? event.currentTarget : null;

  if (state.creatingLeague) {
    return {status: 'ignored-in-flight'};
  }

  const rawName = form && form.elements && form.elements.name ? form.elements.name.value : '';
  const name = String(rawName || '').trim();
  if (!name || name.length > 40) {
    deps.flash('Il nome della lega deve contenere da 1 a 40 caratteri.', true);
    return {status: 'invalid'};
  }

  const submitBtn = getSubmitButton(form);
  state.creatingLeague = true;
  if (submitBtn) submitBtn.disabled = true;

  let leagueId = '';
  let code = '';
  let saved = false;
  let uncertainRecovered = false;

  try {
    code = await deps.generateUniqueInviteCode();
    leagueId = deps.newLeagueId();
    const displayName = deps.safeDisplayName();

    try {
      await deps.commitCreateLeague({leagueId, name, code, ownerUid: state.uid, displayName});
      saved = true;
    } catch (commitError) {
      if (isDefiniteRejection(commitError)) {
        throw new Error(deps.friendlyLeagueError(commitError, 'Creazione della lega'));
      }
      // Esito incerto: non ritentare automaticamente, verifica prima se la lega esiste già.
      let exists = null;
      try {
        exists = await deps.verifyLeagueExists(leagueId);
      } catch {
        exists = null;
      }
      if (exists === true) {
        saved = true;
        uncertainRecovered = true;
      } else if (exists === false) {
        throw new Error(deps.friendlyLeagueError(commitError, 'Creazione della lega'));
      } else {
        throw new Error(
          `Esito della creazione incerto: la richiesta non è stata ritentata automaticamente. ` +
          `Controlla l’elenco leghe o ricarica la pagina prima di riprovare (codice generato: ${code}).`
        );
      }
    }

    if (form && typeof form.reset === 'function') {
      form.reset();
    }

    const createdLeague = {
      id: leagueId,
      name,
      ownerUid: state.uid,
      inviteCode: code
    };
    state.leagues = upsertLeagueById(state.leagues, createdLeague);
    state.selectedLeague = createdLeague;

    if (typeof deps.onLeagueSaved === 'function') {
      deps.onLeagueSaved(createdLeague);
    }

    try {
      await deps.loadLeagues();
      deps.flash(`Lega privata "${name}" creata. Codice invito: ${code}`);
      return {
        status: uncertainRecovered ? 'created-after-uncertain-error' : 'created',
        leagueId,
        name,
        code,
        refreshFailed: false
      };
    } catch (refreshError) {
      const msg = `Lega privata "${name}" creata con successo. Codice invito: ${code}. ` +
        `L’aggiornamento automatico della schermata non è riuscito: ricarica la sezione per vedere la lista aggiornata.`;
      deps.flash(msg, true);
      if (typeof deps.onRefreshFailed === 'function') {
        deps.onRefreshFailed({action: 'create', league: createdLeague, error: refreshError});
      }
      return {
        status: uncertainRecovered ? 'created-after-uncertain-error' : 'created',
        leagueId,
        name,
        code,
        refreshFailed: true,
        refreshError
      };
    }
  } finally {
    state.creatingLeague = false;
    if (submitBtn) submitBtn.disabled = false;
    if (!saved && state.selectedLeague && state.selectedLeague.id === leagueId) {
      state.selectedLeague = null;
    }
  }
}

export async function joinLeagueFlow({event, state, deps}) {
  if (event && typeof event.preventDefault === 'function') event.preventDefault();
  // Salva subito il riferimento al form: dopo il primo await event.currentTarget diventa null.
  const form = event ? event.currentTarget : null;

  if (state.joiningLeague) {
    return {status: 'ignored-in-flight'};
  }

  const rawCode = form && form.elements && form.elements.code ? form.elements.code.value : '';
  const code = deps.sanitizeInviteCode(rawCode);
  if (!code) {
    deps.flash('Inserisci un codice invito valido.', true);
    return {status: 'invalid'};
  }

  const submitBtn = getSubmitButton(form);
  state.joiningLeague = true;
  if (submitBtn) submitBtn.disabled = true;

  try {
    let invite;
    try {
      invite = await deps.getInvite(code);
    } catch (error) {
      throw new Error(deps.friendlyLeagueError(error, 'Verifica del codice invito'));
    }
    if (!invite || !invite.leagueId) {
      throw new Error('Codice invito non valido o scaduto.');
    }

    const leagueId = String(invite.leagueId);
    let alreadyMember = false;
    try {
      alreadyMember = await deps.isUserLeagueMember(leagueId);
    } catch {
      alreadyMember = false;
    }

    let uncertainRecovered = false;
    if (!alreadyMember) {
      const displayName = deps.safeDisplayName();
      try {
        await deps.commitJoinLeague({leagueId, code, uid: state.uid, displayName});
      } catch (commitError) {
        if (isDefiniteRejection(commitError)) {
          throw new Error(deps.friendlyLeagueError(commitError, 'Ingresso nella lega'));
        }
        // Esito incerto: non ritentare automaticamente, verifica se l'iscrizione è già presente.
        let joined = null;
        try {
          joined = await deps.isUserLeagueMember(leagueId);
        } catch {
          joined = null;
        }
        if (joined === true) {
          uncertainRecovered = true;
        } else if (joined === false) {
          throw new Error(deps.friendlyLeagueError(commitError, 'Ingresso nella lega'));
        } else {
          throw new Error(
            'Esito dell’ingresso incerto: la richiesta non è stata ritentata automaticamente. ' +
            'Controlla l’elenco leghe o ricarica la pagina prima di riprovare.'
          );
        }
      }
    }

    if (form && typeof form.reset === 'function') {
      form.reset();
    }

    let leagueName = typeof invite.leagueName === 'string' && invite.leagueName.trim()
      ? invite.leagueName.trim()
      : '';
    if (!leagueName) {
      try {
        const fetched = await deps.getLeagueById(leagueId);
        if (fetched && fetched.name) leagueName = fetched.name;
      } catch {
        // Best effort: non annullare un ingresso già riuscito.
      }
    }
    const labelName = leagueName || 'lega privata';

    if (state.pendingInviteCode === code && typeof deps.onInviteConsumed === 'function') {
      deps.onInviteConsumed(code);
    }

    state.selectedLeague = {
      ...(state.selectedLeague && state.selectedLeague.id === leagueId ? state.selectedLeague : {}),
      id: leagueId,
      ...(leagueName ? {name: leagueName} : {}),
      inviteCode: code
    };
    if (leagueName) {
      state.leagues = upsertLeagueById(state.leagues, state.selectedLeague);
    }

    try {
      await deps.loadLeagues();
      deps.flash(alreadyMember
        ? `Sei già membro di "${labelName}".`
        : `Sei entrato in "${labelName}".`);
      return {
        status: alreadyMember
          ? 'already-member'
          : (uncertainRecovered ? 'joined-after-uncertain-error' : 'joined'),
        leagueId,
        code,
        leagueName: labelName,
        refreshFailed: false
      };
    } catch (refreshError) {
      const msg = alreadyMember
        ? `Sei già membro di "${labelName}", ma l’aggiornamento automatico della schermata non è riuscito.`
        : `Sei entrato in "${labelName}" (codice ${code}), ma l’aggiornamento automatico della schermata non è riuscito: ricarica la sezione per vedere la lista aggiornata.`;
      deps.flash(msg, true);
      if (typeof deps.onRefreshFailed === 'function') {
        deps.onRefreshFailed({action: 'join', league: state.selectedLeague, error: refreshError});
      }
      return {
        status: alreadyMember
          ? 'already-member'
          : (uncertainRecovered ? 'joined-after-uncertain-error' : 'joined'),
        leagueId,
        code,
        leagueName: labelName,
        refreshFailed: true,
        refreshError
      };
    }
  } finally {
    state.joiningLeague = false;
    if (submitBtn) submitBtn.disabled = false;
  }
}

export async function loadLeaguesFlow({state, deps}) {
  const seq = (state.leaguesLoadSeq = (state.leaguesLoadSeq || 0) + 1);
  const rawIds = await deps.listUserLeagueIds();
  if (seq !== state.leaguesLoadSeq) {
    return {status: 'stale'};
  }

  const uniqueIds = [...new Set((Array.isArray(rawIds) ? rawIds : []).filter(Boolean).map(String))];
  const byId = new Map();
  for (const id of uniqueIds) {
    try {
      const league = await deps.getLeagueById(id);
      if (seq !== state.leaguesLoadSeq) {
        return {status: 'stale'};
      }
      if (league && league.id && !byId.has(String(league.id))) {
        byId.set(String(league.id), {...league, id: String(league.id)});
      }
    } catch {
      // Ignora eventuali riferimenti non più accessibili dopo una rimozione.
    }
  }

  if (seq !== state.leaguesLoadSeq) {
    return {status: 'stale'};
  }

  const deduped = [...byId.values()];
  state.leagues = deduped;

  if (state.selectedLeague && !deduped.some(league => league.id === state.selectedLeague.id)) {
    state.selectedLeague = null;
    if (typeof deps.onSelectionCleared === 'function') deps.onSelectionCleared();
  }

  deps.renderLeagueList(deduped, state.selectedLeague ? state.selectedLeague.id : null);

  if (state.selectedLeague && typeof deps.openLeague === 'function') {
    await deps.openLeague(state.selectedLeague.id);
  }

  return {status: 'loaded', count: deduped.length, leagues: deduped};
}
