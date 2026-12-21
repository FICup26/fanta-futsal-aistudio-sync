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

export function isLeagueArchived(league) {
  return Boolean(league && league.archived === true);
}

export function buildArchiveWarning({league, hasLineups = false, hasScores = false} = {}) {
  const memberCount = Array.isArray(league?.members) ? league.members.length : 0;
  const hasOtherMembers = memberCount > 1;
  const needsStrongWarning = hasOtherMembers || Boolean(hasLineups) || Boolean(hasScores);
  const reasons = [];
  if (hasOtherMembers) reasons.push(`${memberCount} partecipanti iscritti`);
  if (hasLineups) reasons.push('formazioni già inviate');
  if (hasScores) reasons.push('punteggi già registrati');
  const detail = reasons.length ? ` (${reasons.join(', ')})` : '';
  const message = needsStrongWarning
    ? `Attenzione: questa lega ha ${detail.replace(/^\s*\(|\)\s*$/g, '')}. L’archiviazione è reversibile ma mette la lega in sola lettura per tutti (nessun nuovo ingresso, formazione, scambio o modifica) finché non la ripristini.`
    : 'L’archiviazione è reversibile: la lega sarà nascosta dalle leghe attive e messa in sola lettura finché non la ripristini.';
  return {
    needsStrongWarning,
    memberCount,
    hasOtherMembers,
    hasLineups: Boolean(hasLineups),
    hasScores: Boolean(hasScores),
    message
  };
}

export async function archiveLeagueFlow({league, archived, reason = '', confirmed = false, state, deps}) {
  if (state.archivingLeague) {
    return {status: 'ignored-in-flight'};
  }
  if (!league || !league.id) {
    throw new Error('Seleziona una lega valida.');
  }
  if (league.ownerUid !== state.uid) {
    throw new Error('Solo l’owner della lega può archiviarla o ripristinarla.');
  }
  const targetArchived = Boolean(archived);
  if (isLeagueArchived(league) === targetArchived) {
    return {status: 'no-op', leagueId: league.id, archived: targetArchived};
  }
  if (!confirmed) {
    throw new Error('Conferma esplicita richiesta prima di modificare lo stato di archiviazione.');
  }

  const trimmedReason = String(reason || '').trim();
  if (trimmedReason && trimmedReason.length < 3) {
    throw new Error('Se inserisci una motivazione, scrivi almeno 3 caratteri.');
  }
  const finalReason = (trimmedReason || (
    targetArchived
      ? 'Archiviazione lega in sola lettura da parte dell’owner'
      : 'Ripristino lega archiviata da parte dell’owner'
  )).slice(0, 500);

  state.archivingLeague = true;
  let uncertainRecovered = false;
  try {
    try {
      await deps.commitArchiveLeague({
        leagueId: league.id,
        leagueName: league.name || 'Lega privata',
        archived: targetArchived,
        ownerUid: state.uid,
        reason: finalReason
      });
    } catch (commitError) {
      if (isDefiniteRejection(commitError)) {
        throw new Error(deps.friendlyLeagueError(
          commitError,
          targetArchived ? 'Archiviazione della lega' : 'Ripristino della lega'
        ));
      }
      let latest = null;
      try {
        latest = typeof deps.getLeagueById === 'function' ? await deps.getLeagueById(league.id) : null;
      } catch {
        latest = null;
      }
      if (latest && isLeagueArchived(latest) === targetArchived) {
        uncertainRecovered = true;
      } else {
        throw new Error(deps.friendlyLeagueError(
          commitError,
          targetArchived ? 'Archiviazione della lega' : 'Ripristino della lega'
        ));
      }
    }

    const updatedLeague = {
      ...league,
      archived: targetArchived,
      archivedBy: targetArchived ? state.uid : null
    };
    state.leagues = upsertLeagueById(state.leagues, updatedLeague);
    if (state.selectedLeague && state.selectedLeague.id === league.id) {
      state.selectedLeague = updatedLeague;
    }

    if (typeof deps.onArchiveComplete === 'function') {
      deps.onArchiveComplete(updatedLeague);
    }
    if (typeof deps.loadLeagues === 'function') {
      await deps.loadLeagues();
    }
    if (typeof deps.flash === 'function') {
      deps.flash(targetArchived
        ? `Lega "${league.name || 'privata'}" archiviata in sola lettura.`
        : `Lega "${league.name || 'privata'}" ripristinata tra le leghe attive.`);
    }
    return {
      status: targetArchived
        ? (uncertainRecovered ? 'archived-after-uncertain-error' : 'archived')
        : (uncertainRecovered ? 'unarchived-after-uncertain-error' : 'unarchived'),
      leagueId: league.id,
      archived: targetArchived
    };
  } finally {
    state.archivingLeague = false;
  }
}

