import { ADMIN_EMAIL, resolveLeagueRole } from './shared/round-automation.js';
import { OFFICIAL_URLS, parseKickoffTimestampMs } from './shared/serie-a-parser.js';

export const AUTOMATION_DOC_PATH = 'system_automation/round_scheduler';
export const AUTOMATION_AUDIT_COLLECTION = 'system_automation/round_scheduler/audit';
export const ROUNDS_COLLECTION = 'fantasyRounds';
export const LEAGUES_COLLECTION = 'fantasyLeagues';
export const USER_LEAGUES_COLLECTION = 'fantasyUserLeagues';
export const INVITES_COLLECTION = 'fantasyInvites';
export const ROSTERS_COLLECTION = 'fantasyRosters';
export const CURRENT_ROUND_DOC = 'current';
const MAX_PERSISTED_AUDIT = 50;
const MAX_LEAGUES_LIST = 200;

function toIso(value) {
  if (!value) return null;
  if (typeof value === 'string') return value;
  if (value instanceof Date) return value.toISOString();
  if (typeof value.toDate === 'function') {
    const d = value.toDate();
    return d instanceof Date && !Number.isNaN(d.getTime()) ? d.toISOString() : null;
  }
  if (typeof value.seconds === 'number') {
    return new Date(value.seconds * 1000).toISOString();
  }
  return null;
}

function normalizeRoundDoc(id, data) {
  if (!data || typeof data !== 'object') return null;
  const roundId = String(data.roundId || id || '').trim();
  if (!roundId) return null;
  return {
    roundId,
    officialRoundNumber: Number(data.officialRoundNumber || roundId),
    leg: data.leg || (Number(roundId) <= 13 ? 'Andata' : 'Ritorno'),
    kickoffAt: toIso(data.kickoffAt),
    status: String(data.status || 'closed'),
    scoringComplete: data.scoringComplete === true,
    adminEmail: data.adminEmail || ADMIN_EMAIL,
    openedBy: data.openedBy || data.adminEmail || '',
    closedBy: data.closedBy || '',
    reopenedBy: data.reopenedBy || '',
    source: data.source || '',
    sourceUrl: data.sourceUrl || '',
    matchCount: Number(data.matchCount || 0),
    updatedAt: toIso(data.updatedAt)
  };
}

function sanitizeMatchForFirestore(roundId, match, nowTimestamp, validOfficialUrl) {
  const matchId = String(match?.matchId || '').trim();
  if (!matchId) return null;
  const homeTeamName = String(match?.homeTeamName || match?.homeOfficialName || '').trim().slice(0, 80);
  const awayTeamName = String(match?.awayTeamName || match?.awayOfficialName || '').trim().slice(0, 80);
  if (!homeTeamName || !awayTeamName) return null;
  const kickoffMs = parseKickoffTimestampMs(match?.kickoffIso || match?.kickoffAt);
  if (!Number.isFinite(kickoffMs)) return null;
  const rawStatus = String(match?.status || 'scheduled').toLowerCase();
  const status = rawStatus === 'live' || rawStatus === 'final' ? rawStatus : 'scheduled';
  const rawUrl = String(match?.sourceUrl || '').trim();
  const sourceUrl = rawUrl.startsWith('https://divisionecalcioa5.it/partita/')
    ? rawUrl.slice(0, 500)
    : (validOfficialUrl || '');
  const toScore = v => (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 50 ? v : null);
  return {
    docId: `official_${matchId.replace(/[^A-Za-z0-9_-]/g, '_')}`,
    payload: {
      roundId: String(roundId),
      homeTeamId: String(match?.homeTeamId || homeTeamName).slice(0, 80),
      homeTeamName,
      awayTeamId: String(match?.awayTeamId || awayTeamName).slice(0, 80),
      awayTeamName,
      kickoffMs,
      status,
      homeScore: toScore(match?.homeScore),
      awayScore: toScore(match?.awayScore),
      sourceUrl,
      manualEntry: false,
      validatedBy: 'auto-scheduler',
      updatedAt: nowTimestamp
    }
  };
}

function normalizeLeagueSummary(leagueId, data, access) {
  return {
    leagueId: String(leagueId),
    name: String(data?.name || 'Lega privata'),
    ownerUid: String(data?.ownerUid || ''),
    archived: data?.archived === true,
    role: access.role,
    isLeagueOwner: access.isLeagueOwner,
    isLeagueAdmin: access.isLeagueAdmin,
    canAdministerLeague: access.canAdministerLeague,
    canManageLeagueAdmins: access.canManageLeagueAdmins
  };
}

/**
 * Adapter di persistenza server-side basato su Firebase Admin SDK.
 * Gestisce giornate, automazione e controlli RBAC per singola lega basati solo su Firebase Auth UID.
 */
export function createFirestorePersistence({ db, Timestamp, FieldValue }) {
  if (!db || !Timestamp || !FieldValue) {
    throw new Error('Firebase Admin db, Timestamp e FieldValue sono obbligatori.');
  }

  const metaRef = db.doc(AUTOMATION_DOC_PATH);
  const currentRef = db.collection(ROUNDS_COLLECTION).doc(CURRENT_ROUND_DOC);

  async function loadState() {
    const [metaSnap, currentSnap, roundsSnap] = await Promise.all([
      metaRef.get(),
      currentRef.get(),
      db.collection(ROUNDS_COLLECTION).get()
    ]);

    const roundsById = {};
    for (const snap of roundsSnap.docs) {
      if (snap.id === CURRENT_ROUND_DOC) continue;
      if (!/^[1-9][0-9]?$/.test(snap.id)) continue;
      const normalized = normalizeRoundDoc(snap.id, snap.data());
      if (normalized) roundsById[normalized.roundId] = normalized;
    }

    const currentRound = currentSnap.exists
      ? normalizeRoundDoc(currentSnap.data()?.roundId || '', currentSnap.data())
      : null;

    const meta = metaSnap.exists ? metaSnap.data() : {};
    return {
      automationEnabled: typeof meta.automationEnabled === 'boolean' ? meta.automationEnabled : undefined,
      lastRunAt: toIso(meta.lastRunAt),
      nextRunAt: toIso(meta.nextRunAt),
      lastError: typeof meta.lastError === 'string' ? meta.lastError : '',
      lastDecision: meta.lastDecision && typeof meta.lastDecision === 'object' ? meta.lastDecision : null,
      unsyncedMatches: Array.isArray(meta.unsyncedMatches) ? meta.unsyncedMatches : [],
      skippedRounds: Array.isArray(meta.skippedRounds) ? meta.skippedRounds : [],
      precompiledRound: meta.precompiledRound && typeof meta.precompiledRound === 'object' ? meta.precompiledRound : null,
      auditLog: Array.isArray(meta.auditLog) ? meta.auditLog.slice(0, MAX_PERSISTED_AUDIT) : [],
      currentRound,
      roundsById
    };
  }

  async function precompileMatches(roundId, matches = []) {
    if (!Array.isArray(matches) || !matches.length) return;
    const matchesCol = db.collection(ROUNDS_COLLECTION).doc(String(roundId)).collection('matches');
    const existingSnap = await matchesCol.get();
    const manualLockedIds = new Set();
    for (const docSnap of existingSnap.docs) {
      if (docSnap.data()?.manualEntry === true) {
        manualLockedIds.add(docSnap.id);
      }
    }

    const batch = db.batch();
    const nowTs = FieldValue.serverTimestamp();
    const fallbackUrl = '';
    let writes = 0;

    for (const match of matches) {
      const sanitized = sanitizeMatchForFirestore(roundId, match, nowTs, fallbackUrl);
      if (!sanitized) continue;
      if (manualLockedIds.has(sanitized.docId)) continue;
      const { kickoffMs, ...fields } = sanitized.payload;
      batch.set(
        matchesCol.doc(sanitized.docId),
        {
          ...fields,
          kickoffAt: Timestamp.fromDate(new Date(kickoffMs)),
          validatedAt: nowTs
        },
        { merge: true }
      );
      writes += 1;
    }

    if (writes > 0) {
      await batch.commit();
    }
  }

  async function openRoundIdempotent(roundDoc) {
    const rId = String(roundDoc.roundId);
    const kickoffMs = parseKickoffTimestampMs(roundDoc.kickoffAt);
    if (!Number.isFinite(kickoffMs) || kickoffMs <= Date.now()) {
      throw new Error('Impossibile aprire la giornata: scadenza non valida o già superata.');
    }

    const roundRef = db.collection(ROUNDS_COLLECTION).doc(rId);
    const kickoffTs = Timestamp.fromDate(new Date(kickoffMs));
    const sourceUrl = OFFICIAL_URLS.roundUrl(Number(roundDoc.officialRoundNumber || rId));

    const outcome = await db.runTransaction(async tx => {
      const [existingRoundSnap, currentSnap] = await Promise.all([
        tx.get(roundRef),
        tx.get(currentRef)
      ]);

      if (existingRoundSnap.exists) {
        const existingData = existingRoundSnap.data();
        if (existingData?.status === 'open' || existingData?.status === 'closed' || existingData?.scoringComplete === true) {
          return { created: false, reason: 'round_already_exists' };
        }
      }

      if (currentSnap.exists) {
        const curData = currentSnap.data();
        if (curData?.status === 'open' && String(curData?.roundId || '') !== rId) {
          return { created: false, reason: 'another_round_open' };
        }
      }

      const nowTs = FieldValue.serverTimestamp();
      const sharedFields = {
        roundId: rId,
        kickoffAt: kickoffTs,
        status: 'open',
        scoringComplete: false,
        adminEmail: ADMIN_EMAIL,
        sourceUrl,
        kickoffSyncedAt: nowTs,
        createdAt: nowTs,
        updatedAt: nowTs
      };

      tx.set(roundRef, {
        ...sharedFields,
        officialRoundNumber: Number(roundDoc.officialRoundNumber || rId),
        leg: roundDoc.leg || (Number(rId) <= 13 ? 'Andata' : 'Ritorno'),
        openedBy: roundDoc.openedBy || 'auto-scheduler',
        source: roundDoc.source || 'scheduler',
        matchCount: Array.isArray(roundDoc.matches) ? roundDoc.matches.length : Number(roundDoc.matchCount || 0)
      });

      tx.set(currentRef, sharedFields);
      return { created: true };
    });

    if (outcome.created && Array.isArray(roundDoc.matches) && roundDoc.matches.length > 0) {
      await precompileMatches(rId, roundDoc.matches);
    }

    return outcome;
  }

  async function updateRound(roundDoc) {
    const rId = String(roundDoc.roundId);
    const roundRef = db.collection(ROUNDS_COLLECTION).doc(rId);
    const kickoffMs = parseKickoffTimestampMs(roundDoc.kickoffAt);
    const kickoffTs = Number.isFinite(kickoffMs) ? Timestamp.fromDate(new Date(kickoffMs)) : null;

    await db.runTransaction(async tx => {
      const [roundSnap, currentSnap] = await Promise.all([
        tx.get(roundRef),
        tx.get(currentRef)
      ]);
      if (!roundSnap.exists) {
        throw new Error(`Giornata G${rId} non trovata su Firestore.`);
      }
      const existing = roundSnap.data();
      if (roundDoc.status === 'open' && existing?.scoringComplete === true) {
        throw new Error(`La giornata G${rId} è già conteggiata e non può essere riaperta.`);
      }
      if (roundDoc.status === 'open' && (!Number.isFinite(kickoffMs) || kickoffMs <= Date.now())) {
        throw new Error(`Impossibile riaprire G${rId}: termine di invio già scaduto.`);
      }

      const nowTs = FieldValue.serverTimestamp();
      const patch = {
        status: roundDoc.status,
        updatedAt: nowTs
      };
      if (kickoffTs) patch.kickoffAt = kickoffTs;
      if (roundDoc.status === 'closed') {
        patch.closedBy = roundDoc.closedBy || ADMIN_EMAIL;
        patch.closedAt = nowTs;
      } else if (roundDoc.status === 'open') {
        patch.reopenedBy = roundDoc.reopenedBy || ADMIN_EMAIL;
        patch.reopenedAt = nowTs;
      }

      tx.set(roundRef, patch, { merge: true });

      if (!currentSnap.exists || String(currentSnap.data()?.roundId || '') === rId) {
        const curPatch = {
          roundId: rId,
          status: roundDoc.status,
          updatedAt: nowTs
        };
        if (kickoffTs) curPatch.kickoffAt = kickoffTs;
        if (roundDoc.status === 'closed') {
          curPatch.closedBy = roundDoc.closedBy || ADMIN_EMAIL;
          curPatch.closedAt = nowTs;
        }
        tx.set(currentRef, curPatch, { merge: true });
      }
    });
  }

  async function saveMeta(metaSnapshot, latestAuditEntry = null) {
    const cleanAudit = Array.isArray(metaSnapshot?.auditLog)
      ? metaSnapshot.auditLog.slice(0, MAX_PERSISTED_AUDIT)
      : [];
    const safePrecompiled = metaSnapshot?.precompiledRound
      ? {
          roundNumber: metaSnapshot.precompiledRound.roundNumber,
          roundId: metaSnapshot.precompiledRound.roundId,
          leg: metaSnapshot.precompiledRound.leg,
          firstKickoffMs: metaSnapshot.precompiledRound.firstKickoffMs ?? null,
          firstKickoffUtcIso: metaSnapshot.precompiledRound.firstKickoffUtcIso ?? null,
          firstKickoffRomeLabel: metaSnapshot.precompiledRound.firstKickoffRomeLabel || '',
          firstMatchTitle: metaSnapshot.precompiledRound.firstMatchTitle || '',
          totalMatches: Number(metaSnapshot.precompiledRound.totalMatches || 0),
          validMatchCount: Number(metaSnapshot.precompiledRound.validMatchCount || 0),
          postponedCount: Number(metaSnapshot.precompiledRound.postponedCount || 0),
          matches: Array.isArray(metaSnapshot.precompiledRound.matches)
            ? metaSnapshot.precompiledRound.matches.slice(0, 20)
            : []
        }
      : null;

    await metaRef.set(
      {
        automationEnabled: Boolean(metaSnapshot?.automationEnabled),
        lastRunAt: metaSnapshot?.lastRunAt || null,
        nextRunAt: metaSnapshot?.nextRunAt || null,
        lastError: String(metaSnapshot?.lastError || '').slice(0, 500),
        lastDecision: metaSnapshot?.lastDecision || null,
        unsyncedMatches: Array.isArray(metaSnapshot?.unsyncedMatches)
          ? metaSnapshot.unsyncedMatches.slice(0, 40)
          : [],
        skippedRounds: Array.isArray(metaSnapshot?.skippedRounds)
          ? metaSnapshot.skippedRounds.slice(0, 26)
          : [],
        precompiledRound: safePrecompiled,
        auditLog: cleanAudit,
        updatedAt: FieldValue.serverTimestamp()
      },
      { merge: true }
    );

    if (latestAuditEntry && latestAuditEntry.id) {
      await db
        .collection(AUTOMATION_AUDIT_COLLECTION)
        .doc(String(latestAuditEntry.id).replace(/[^A-Za-z0-9_-]/g, '_'))
        .set({
          ...latestAuditEntry,
          createdAt: FieldValue.serverTimestamp()
        });
    }
  }

  // --- RBAC e amministrazione isolata per singola lega (solo Firebase Auth UID) ---
  async function getLeagueAccessContext(leagueId, uid, isSuperAdmin = false) {
    const cleanLeagueId = String(leagueId || '').trim();
    const cleanUid = String(uid || '').trim();
    const leagueRef = db.collection(LEAGUES_COLLECTION).doc(cleanLeagueId);
    const memberRef = leagueRef.collection('members').doc(cleanUid);
    const [leagueSnap, memberSnap] = await Promise.all([leagueRef.get(), memberRef.get()]);
    if (!leagueSnap.exists) {
      return {
        exists: false,
        league: null,
        member: null,
        access: resolveLeagueRole({ uid: cleanUid, league: null, memberDoc: null, isSuperAdmin })
      };
    }
    const league = { id: cleanLeagueId, ...leagueSnap.data() };
    const member = memberSnap.exists ? { uid: cleanUid, ...memberSnap.data() } : null;
    const access = resolveLeagueRole({ uid: cleanUid, league, memberDoc: member, isSuperAdmin });
    return { exists: true, league, member, access };
  }

  async function listUserLeagueAccess({ uid, isSuperAdmin = false }) {
    const cleanUid = String(uid || '').trim();
    if (!cleanUid) return [];

    if (isSuperAdmin) {
      const leaguesCol = db.collection(LEAGUES_COLLECTION);
      const leaguesSnap = typeof leaguesCol.limit === 'function'
        ? await leaguesCol.limit(MAX_LEAGUES_LIST).get()
        : await leaguesCol.get();
      const items = [];
      for (const snap of leaguesSnap.docs) {
        const data = snap.data() || {};
        const memberSnap = await db.collection(LEAGUES_COLLECTION).doc(snap.id).collection('members').doc(cleanUid).get();
        const access = resolveLeagueRole({
          uid: cleanUid,
          league: { id: snap.id, ...data },
          memberDoc: memberSnap.exists ? memberSnap.data() : null,
          isSuperAdmin: true
        });
        items.push(normalizeLeagueSummary(snap.id, data, access));
      }
      return items.sort((a, b) => a.name.localeCompare(b.name, 'it'));
    }

    const userLeaguesSnap = await db.collection(USER_LEAGUES_COLLECTION).doc(cleanUid).collection('leagues').get();
    const items = [];
    for (const refSnap of userLeaguesSnap.docs) {
      const leagueId = String(refSnap.id || refSnap.data()?.leagueId || '').trim();
      if (!leagueId) continue;
      const ctx = await getLeagueAccessContext(leagueId, cleanUid, false);
      if (ctx.exists && ctx.access.isMember) {
        items.push(normalizeLeagueSummary(leagueId, ctx.league, ctx.access));
      }
    }
    return items.sort((a, b) => a.name.localeCompare(b.name, 'it'));
  }

  async function getLeagueAdminOverview(leagueId, { roundId = null, includeInviteCode = false } = {}) {
    const cleanLeagueId = String(leagueId || '').trim();
    const leagueRef = db.collection(LEAGUES_COLLECTION).doc(cleanLeagueId);
    const [leagueSnap, membersSnap, lineupsSnap, scoresSnap, logsSnap] = await Promise.all([
      leagueRef.get(),
      leagueRef.collection('members').get(),
      leagueRef.collection('lineups').get(),
      leagueRef.collection('scores').get(),
      leagueRef.collection('adminLogs').get()
    ]);
    if (!leagueSnap.exists) {
      throw new Error('Lega non trovata.');
    }
    const league = leagueSnap.data() || {};
    const members = membersSnap.docs
      .map(snap => {
        const d = snap.data() || {};
        const role = snap.id === league.ownerUid ? 'owner' : (d.role === 'admin' ? 'admin' : 'member');
        return {
          uid: snap.id,
          displayName: String(d.displayName || snap.id),
          role,
          joinedAt: toIso(d.joinedAt)
        };
      })
      .sort((a, b) => {
        const rank = { owner: 0, admin: 1, member: 2 };
        return (rank[a.role] - rank[b.role]) || a.displayName.localeCompare(b.displayName, 'it');
      });
    const filterRound = roundId ? String(roundId).trim() : '';
    const lineups = lineupsSnap.docs
      .map(snap => ({ id: snap.id, ...snap.data(), updatedAt: toIso(snap.data()?.updatedAt) }))
      .filter(item => !filterRound || String(item.roundId) === filterRound);
    const adminLogs = logsSnap.docs
      .map(snap => ({ id: snap.id, ...snap.data(), createdAt: toIso(snap.data()?.createdAt) }))
      .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
      .slice(0, MAX_PERSISTED_AUDIT);

    return {
      league: {
        id: cleanLeagueId,
        name: String(league.name || 'Lega privata'),
        ownerUid: String(league.ownerUid || ''),
        archived: league.archived === true,
        ...(includeInviteCode ? { inviteCode: String(league.inviteCode || '') } : {})
      },
      members,
      lineups,
      scoresCount: scoresSnap.docs.length,
      adminLogs
    };
  }

  async function setLeagueMemberRole({ leagueId, targetUid, nextRole, actorUid, actorEmail = '', reason = '' }) {
    const cleanLeagueId = String(leagueId || '').trim();
    const cleanTargetUid = String(targetUid || '').trim();
    const cleanActorUid = String(actorUid || '').trim();
    if (nextRole !== 'admin' && nextRole !== 'member') {
      throw new Error('Ruolo non valido: sono ammessi solo "admin" o "member".');
    }
    if (!cleanTargetUid || cleanTargetUid === cleanActorUid) {
      throw new Error('Non puoi modificare il tuo stesso ruolo.');
    }

    const leagueRef = db.collection(LEAGUES_COLLECTION).doc(cleanLeagueId);
    const memberRef = leagueRef.collection('members').doc(cleanTargetUid);
    const logRef = leagueRef.collection('adminLogs').doc(`role_${Date.now()}_${cleanTargetUid.slice(0, 8)}`);

    return db.runTransaction(async tx => {
      const [leagueSnap, memberSnap] = await Promise.all([tx.get(leagueRef), tx.get(memberRef)]);
      if (!leagueSnap.exists) throw new Error('Lega non trovata.');
      const league = leagueSnap.data() || {};
      if (league.archived === true) {
        throw new Error('La lega è archiviata in sola lettura.');
      }
      if (cleanTargetUid === league.ownerUid) {
        throw new Error('Non puoi modificare il ruolo dell’owner della lega.');
      }
      if (!memberSnap.exists) {
        throw new Error('Partecipante non trovato in questa lega.');
      }
      const member = memberSnap.data() || {};
      const prevRole = member.role === 'admin' ? 'admin' : 'member';
      if (prevRole === nextRole) {
        return { changed: false, leagueId: cleanLeagueId, targetUid: cleanTargetUid, role: nextRole };
      }
      const nowTs = FieldValue.serverTimestamp();
      const action = nextRole === 'admin' ? 'promote_admin' : 'demote_admin';
      const safeReason = String(reason || (nextRole === 'admin' ? 'Nomina admin di lega' : 'Revoca ruolo admin di lega'))
        .trim()
        .slice(0, 500);
      tx.set(memberRef, { role: nextRole, updatedAt: nowTs }, { merge: true });
      tx.set(logRef, {
        action,
        actorUid: cleanActorUid,
        actorEmail: String(actorEmail || '').slice(0, 254),
        targetUid: cleanTargetUid,
        reason: safeReason.length >= 3 ? safeReason : 'Aggiornamento ruolo admin di lega',
        before: prevRole,
        after: nextRole,
        createdAt: nowTs
      });
      return {
        changed: true,
        leagueId: cleanLeagueId,
        targetUid: cleanTargetUid,
        displayName: String(member.displayName || cleanTargetUid),
        role: nextRole
      };
    });
  }

  async function removeLeagueMember({ leagueId, targetUid, actorUid, actorEmail = '', reason = '' }) {
    const cleanLeagueId = String(leagueId || '').trim();
    const cleanTargetUid = String(targetUid || '').trim();
    const cleanActorUid = String(actorUid || '').trim();
    if (!cleanTargetUid || cleanTargetUid === cleanActorUid) {
      throw new Error('Non puoi rimuovere te stesso dalla lega.');
    }

    const leagueRef = db.collection(LEAGUES_COLLECTION).doc(cleanLeagueId);
    const memberRef = leagueRef.collection('members').doc(cleanTargetUid);
    const userLeagueRef = db.collection(USER_LEAGUES_COLLECTION).doc(cleanTargetUid).collection('leagues').doc(cleanLeagueId);
    const logRef = leagueRef.collection('adminLogs').doc(`rm_${Date.now()}_${cleanTargetUid.slice(0, 8)}`);

    return db.runTransaction(async tx => {
      const [leagueSnap, memberSnap] = await Promise.all([tx.get(leagueRef), tx.get(memberRef)]);
      if (!leagueSnap.exists) throw new Error('Lega non trovata.');
      const league = leagueSnap.data() || {};
      if (league.archived === true) throw new Error('La lega è archiviata in sola lettura.');
      if (cleanTargetUid === league.ownerUid) throw new Error('Impossibile rimuovere l’owner della lega.');
      if (!memberSnap.exists) throw new Error('Partecipante non trovato in questa lega.');

      const member = memberSnap.data() || {};
      const safeReason = String(reason || 'Rimozione partecipante dalla lega').trim().slice(0, 500);
      tx.delete(memberRef);
      tx.delete(userLeagueRef);
      tx.set(logRef, {
        action: 'remove_member',
        actorUid: cleanActorUid,
        actorEmail: String(actorEmail || '').slice(0, 254),
        targetUid: cleanTargetUid,
        reason: safeReason.length >= 3 ? safeReason : 'Rimozione partecipante',
        before: String(member.displayName || cleanTargetUid),
        after: 'Rimosso',
        createdAt: FieldValue.serverTimestamp()
      });
      return { removed: true, leagueId: cleanLeagueId, targetUid: cleanTargetUid };
    });
  }

  async function updateLeagueSettings({ leagueId, name, actorUid, actorEmail = '', reason = '' }) {
    const cleanLeagueId = String(leagueId || '').trim();
    const cleanName = String(name || '').trim();
    if (cleanName.length < 1 || cleanName.length > 40) {
      throw new Error('Il nome della lega deve contenere da 1 a 40 caratteri.');
    }

    const leagueRef = db.collection(LEAGUES_COLLECTION).doc(cleanLeagueId);
    const logRef = leagueRef.collection('adminLogs').doc(`ren_${Date.now()}`);

    return db.runTransaction(async tx => {
      const leagueSnap = await tx.get(leagueRef);
      if (!leagueSnap.exists) throw new Error('Lega non trovata.');
      const league = leagueSnap.data() || {};
      if (league.archived === true) throw new Error('La lega è archiviata in sola lettura.');
      const prevName = String(league.name || '');
      if (prevName === cleanName) return { changed: false, leagueId: cleanLeagueId, name: cleanName };

      const inviteCode = String(league.inviteCode || '').trim();
      const nowTs = FieldValue.serverTimestamp();
      tx.set(leagueRef, { name: cleanName, updatedAt: nowTs }, { merge: true });
      if (inviteCode) {
        tx.set(db.collection(INVITES_COLLECTION).doc(inviteCode), { leagueName: cleanName }, { merge: true });
      }
      const safeReason = String(reason || 'Aggiornamento nome lega').trim().slice(0, 500);
      tx.set(logRef, {
        action: 'rename_league',
        actorUid: String(actorUid || ''),
        actorEmail: String(actorEmail || '').slice(0, 254),
        targetUid: null,
        reason: safeReason.length >= 3 ? safeReason : 'Aggiornamento nome lega',
        before: prevName,
        after: cleanName,
        createdAt: nowTs
      });
      return { changed: true, leagueId: cleanLeagueId, name: cleanName };
    });
  }

  /**
   * Calcola e salva in modo append-only i punteggi di UNA SOLA lega per una giornata già chiusa.
   * Non modifica altre leghe e non chiude globalmente la giornata.
   */
  async function calculateLeagueScores({
    leagueId,
    roundId,
    actorUid,
    playersById,
    validateRoster,
    validateLineup,
    scoreLineup,
    validateOfficialTabellinoUrl,
    playerPrice
  }) {
    const cleanLeagueId = String(leagueId || '').trim();
    const cleanRoundId = String(roundId || '').trim();
    if (!/^[1-9][0-9]?$/.test(cleanRoundId)) {
      throw new Error('Numero giornata non valido.');
    }

    const leagueRef = db.collection(LEAGUES_COLLECTION).doc(cleanLeagueId);
    const [leagueSnap, roundSnap] = await Promise.all([
      leagueRef.get(),
      db.collection(ROUNDS_COLLECTION).doc(cleanRoundId).get()
    ]);
    if (!leagueSnap.exists) {
      throw new Error('Lega non trovata.');
    }
    if (leagueSnap.data()?.archived === true) {
      throw new Error('La lega è archiviata in sola lettura: impossibile calcolare i punteggi.');
    }
    if (!roundSnap.exists || roundSnap.data()?.status !== 'closed') {
      throw new Error('La giornata selezionata deve essere regolarmente chiusa prima del calcolo punteggi.');
    }

    const [eventsSnap, membersSnap, correctionsSnap] = await Promise.all([
      db.collection(ROUNDS_COLLECTION).doc(cleanRoundId).collection('events').get(),
      leagueRef.collection('members').get(),
      leagueRef.collection('lineupCorrections').get()
    ]);

    const events = eventsSnap.docs
      .map(docSnap => docSnap.data())
      .filter(ev => validateOfficialTabellinoUrl(ev?.sourceUrl));

    const correctionsByUid = new Map();
    for (const corrDoc of correctionsSnap.docs) {
      const corr = corrDoc.data();
      if (String(corr?.roundId) !== cleanRoundId) continue;
      const ms = Date.parse(toIso(corr?.createdAt) || '') || 0;
      const prior = correctionsByUid.get(corr.uid);
      if (!prior || ms > prior.ms || (ms === prior.ms && corrDoc.id > prior.id)) {
        correctionsByUid.set(corr.uid, { id: corrDoc.id, ms, data: corr });
      }
    }

    let batch = db.batch();
    let inBatch = 0;
    let written = 0;
    let preservedScores = 0;
    let invalidLineups = 0;

    for (const memberDoc of membersSnap.docs) {
      const memberUid = memberDoc.id;
      const lineupId = `${cleanRoundId}_${memberUid}`;
      const scoreRef = leagueRef.collection('scores').doc(lineupId);
      const [lineupSnap, existingScoreSnap, snapshotSnap] = await Promise.all([
        leagueRef.collection('lineups').doc(lineupId).get(),
        scoreRef.get(),
        db.collection(ROSTERS_COLLECTION).doc(memberUid).collection('roundSnapshots').doc(cleanRoundId).get()
      ]);

      const correction = correctionsByUid.get(memberUid)?.data;
      if (!lineupSnap.exists && !correction) continue;
      if (existingScoreSnap.exists) {
        preservedScores += 1;
        continue;
      }
      if (!snapshotSnap.exists) {
        invalidLineups += 1;
        continue;
      }

      const kickoffSnapshot = snapshotSnap.data() || {};
      const lineup = correction || lineupSnap.data() || {};
      const exactSnapshotKeys = ['playerIds', 'roundId', 'uid', 'updatedAt'];
      const actualSnapshotKeys = Object.keys(kickoffSnapshot).sort();
      const hasValidUpdatedAt = Boolean(
        kickoffSnapshot.updatedAt && (
          typeof kickoffSnapshot.updatedAt.toDate === 'function'
          || kickoffSnapshot.updatedAt instanceof Date
          || typeof kickoffSnapshot.updatedAt.seconds === 'number'
        )
      );
      const snapshotRoster = validateRoster(kickoffSnapshot.playerIds, playersById, playerPrice, { requireComplete: true });
      const validLineup = validateLineup(lineup.starterIds, lineup.captainId, kickoffSnapshot.playerIds, playersById);

      if (
        kickoffSnapshot.uid !== memberUid ||
        String(kickoffSnapshot.roundId) !== cleanRoundId ||
        actualSnapshotKeys.length !== exactSnapshotKeys.length ||
        actualSnapshotKeys.some((key, index) => key !== exactSnapshotKeys[index]) ||
        !hasValidUpdatedAt ||
        !snapshotRoster.ok ||
        lineup.uid !== memberUid ||
        String(lineup.roundId) !== cleanRoundId ||
        !validLineup.ok
      ) {
        invalidLineups += 1;
        continue;
      }

      const scored = scoreLineup(events, lineup.starterIds, lineup.captainId);
      const byPlayer = Object.fromEntries(scored.byPlayer);
      batch.set(scoreRef, {
        uid: memberUid,
        roundId: cleanRoundId,
        points: scored.points,
        byPlayer,
        eventCount: events.length,
        calculatedBy: String(actorUid || 'league-admin'),
        updatedAt: FieldValue.serverTimestamp()
      });
      written += 1;
      inBatch += 1;
      if (inBatch === 400) {
        await batch.commit();
        batch = db.batch();
        inBatch = 0;
      }
    }

    if (inBatch > 0) {
      await batch.commit();
    }

    return {
      leagueId: cleanLeagueId,
      roundId: cleanRoundId,
      written,
      preservedScores,
      invalidLineups,
      eventCount: events.length
    };
  }

  return {
    loadState,
    openRoundIdempotent,
    updateRound,
    saveMeta,
    getLeagueAccessContext,
    listUserLeagueAccess,
    getLeagueAdminOverview,
    setLeagueMemberRole,
    removeLeagueMember,
    updateLeagueSettings,
    calculateLeagueScores
  };
}
