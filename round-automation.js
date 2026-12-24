import crypto from 'node:crypto';
import {
  SERIE_A_TOTAL_ROUNDS,
  computeOfficialRoundKickoffSummary,
  formatRomeDateTimeLabel,
  parseKickoffTimestampMs
} from './serie-a-parser.js';

export const ADMIN_EMAIL = 'u7280500384@gmail.com';
export const DEFAULT_AUTO_INTERVAL_MS = 15 * 60 * 1000;
const MAX_AUDIT_ENTRIES = 120;
const IGNORED_STATUSES = new Set(['postponed', 'suspended', 'cancelled']);
const STARTED_OR_DONE_STATUSES = new Set(['live', 'final']);

export function normalizeMatchTimestamp(match) {
  return parseKickoffTimestampMs(match?.kickoffIso ?? match?.kickoffAt);
}

/**
 * Analizza le partite ufficiali di una singola giornata e calcola
 * lo stato di sincronizzazione e la scadenza effettiva (Europe/Rome).
 * Gestisce partite in date diverse, anticipi, posticipi, recuperi,
 * giornate rinviate e partite già iniziate o concluse.
 */
export function inspectOfficialRound(roundNumber, matches = [], nowMs = Date.now()) {
  const rNum = Number(roundNumber);
  const list = Array.isArray(matches) ? matches : [];
  const summary = computeOfficialRoundKickoffSummary(list, rNum);
  const activeMatches = [];
  const postponedMatches = [];
  const startedMatches = [];
  const unsyncedMatches = [];

  for (const m of list) {
    const status = String(m?.status || '').toLowerCase();
    const ms = normalizeMatchTimestamp(m);
    if (IGNORED_STATUSES.has(status)) {
      postponedMatches.push(m);
      continue;
    }
    if (STARTED_OR_DONE_STATUSES.has(status)) {
      startedMatches.push(m);
    }
    if (ms == null) {
      unsyncedMatches.push({
        matchId: String(m?.matchId || ''),
        title: `${m?.homeTeamName || m?.homeOfficialName || '?'} – ${m?.awayTeamName || m?.awayOfficialName || '?'}`,
        reason: 'missing_kickoff'
      });
      continue;
    }
    if (status === 'unverified') {
      unsyncedMatches.push({
        matchId: String(m?.matchId || ''),
        title: `${m?.homeTeamName || m?.homeOfficialName || '?'} – ${m?.awayTeamName || m?.awayOfficialName || '?'}`,
        reason: 'unverified_status'
      });
    }
    activeMatches.push({ match: m, ms, status });
  }

  activeMatches.sort((a, b) => a.ms - b.ms);
  const allPostponed = list.length > 0 && postponedMatches.length === list.length;
  const hasStartedMatch = startedMatches.length > 0;
  const earliestMs = summary.firstKickoffMs;
  const hasFutureDeadline = Number.isFinite(earliestMs) && earliestMs > nowMs;
  const expired = Number.isFinite(earliestMs) && earliestMs <= nowMs;

  return {
    roundNumber: rNum,
    roundId: String(rNum),
    leg: rNum <= 13 ? 'Andata' : 'Ritorno',
    totalMatches: list.length,
    validMatchCount: summary.validMatchCount,
    postponedCount: postponedMatches.length,
    startedCount: startedMatches.length,
    unsyncedMatches,
    allPostponed,
    hasStartedMatch,
    firstKickoffMs: earliestMs,
    firstKickoffUtcIso: summary.firstKickoffUtcIso,
    firstKickoffRomeInput: summary.firstKickoffRomeInput,
    firstKickoffRomeLabel: summary.firstKickoffRomeLabel,
    firstMatchId: summary.firstMatchId,
    firstMatchTitle: summary.firstMatchTitle,
    hasFutureDeadline,
    expired,
    matches: list
  };
}

/**
 * Seleziona la prossima giornata ufficiale Serie A idonea all'apertura fantasy.
 * Evita duplicati (giornate già presenti/chiuse/conteggiate), giornate rinviate
 * e giornate con scadenza già trascorsa o partite già iniziate.
 */
export function resolveNextOfficialRoundForFantasy({
  rounds = [],
  existingRoundsById = new Map(),
  startFromRound = 1,
  nowMs = Date.now()
} = {}) {
  const skipped = [];
  const start = Math.max(1, Number(startFromRound) || 1);
  const ordered = [...rounds]
    .filter(r => r && Number.isInteger(Number(r.roundNumber)) && Number(r.roundNumber) >= start && Number(r.roundNumber) <= SERIE_A_TOTAL_ROUNDS)
    .sort((a, b) => Number(a.roundNumber) - Number(b.roundNumber));

  for (const r of ordered) {
    const rId = String(r.roundNumber);
    const inspected = inspectOfficialRound(r.roundNumber, r.matches, nowMs);
    const existing = existingRoundsById instanceof Map
      ? existingRoundsById.get(rId)
      : existingRoundsById?.[rId];

    if (existing) {
      if (existing.status === 'open' || existing.status === 'closed' || existing.scoringComplete === true) {
        skipped.push({ roundId: rId, reason: 'already_exists', status: existing.status || 'unknown' });
        continue;
      }
    }
    if (inspected.totalMatches === 0) {
      skipped.push({ roundId: rId, reason: 'empty_matches' });
      continue;
    }
    if (inspected.allPostponed) {
      skipped.push({ roundId: rId, reason: 'round_postponed' });
      continue;
    }
    if (inspected.hasStartedMatch) {
      skipped.push({ roundId: rId, reason: 'match_already_started' });
      continue;
    }
    if (!Number.isFinite(inspected.firstKickoffMs)) {
      skipped.push({ roundId: rId, reason: 'missing_valid_kickoff' });
      continue;
    }
    if (inspected.expired) {
      skipped.push({ roundId: rId, reason: 'deadline_expired' });
      continue;
    }
    return { candidate: inspected, skipped };
  }

  return { candidate: null, skipped };
}

/**
 * Motore decisionale puro e idempotente per l'apertura automatica delle giornate.
 */
export function evaluateAutoOpenDecision({
  automationEnabled = true,
  currentRound = null,
  existingRoundsById = new Map(),
  officialRounds = [],
  startFromRound = 1,
  nowMs = Date.now()
} = {}) {
  if (!automationEnabled) {
    return { action: 'noop', reason: 'automation_disabled', candidate: null, skipped: [] };
  }

  if (currentRound && currentRound.status === 'open') {
    const existingKickoffMs = parseKickoffTimestampMs(currentRound.kickoffAt);
    if (Number.isFinite(existingKickoffMs) && existingKickoffMs > nowMs) {
      return {
        action: 'noop',
        reason: 'round_already_open',
        roundId: String(currentRound.roundId),
        kickoffMs: existingKickoffMs,
        kickoffUtcIso: new Date(existingKickoffMs).toISOString(),
        kickoffRomeLabel: formatRomeDateTimeLabel(existingKickoffMs),
        candidate: null,
        skipped: []
      };
    }
    return {
      action: 'lock_notice',
      reason: 'kickoff_passed_awaiting_close',
      roundId: String(currentRound.roundId),
      kickoffMs: existingKickoffMs,
      kickoffUtcIso: existingKickoffMs != null ? new Date(existingKickoffMs).toISOString() : null,
      kickoffRomeLabel: existingKickoffMs != null ? formatRomeDateTimeLabel(existingKickoffMs) : '',
      candidate: null,
      skipped: []
    };
  }

  const { candidate, skipped } = resolveNextOfficialRoundForFantasy({
    rounds: officialRounds,
    existingRoundsById,
    startFromRound,
    nowMs
  });

  if (!candidate) {
    const hasPostponed = skipped.some(s => s.reason === 'round_postponed');
    const hasExpired = skipped.some(s => s.reason === 'deadline_expired' || s.reason === 'match_already_started');
    return {
      action: hasPostponed ? 'skip_postponed' : hasExpired ? 'skip_expired' : 'noop',
      reason: hasPostponed
        ? 'only_postponed_rounds_available'
        : hasExpired
          ? 'no_future_round_available'
          : 'no_eligible_round_found',
      candidate: null,
      skipped
    };
  }

  return {
    action: 'open_round',
    reason: 'eligible_official_round_found',
    roundId: candidate.roundId,
    officialRoundNumber: candidate.roundNumber,
    leg: candidate.leg,
    kickoffMs: candidate.firstKickoffMs,
    kickoffUtcIso: candidate.firstKickoffUtcIso,
    kickoffRomeLabel: candidate.firstKickoffRomeLabel,
    firstMatchTitle: candidate.firstMatchTitle,
    unsyncedMatches: candidate.unsyncedMatches,
    precompiledMatches: candidate.matches,
    candidate,
    skipped
  };
}

/**
 * Calcola lo stato univoco della schermata Formazione (4 colori principali).
 */
export function computeLineupUiState({
  currentRound = null,
  nextCandidate = null,
  nowMs = Date.now(),
  lineupSaved = false
} = {}) {
  let code = 'waiting';
  let label = 'PROSSIMA GIORNATA IN ATTESA DI APERTURA AUTOMATICA';
  let tone = 'gold';
  let deadlineMs = null;
  let roundId = null;

  if (currentRound && currentRound.roundId) {
    roundId = String(currentRound.roundId);
    const kickoffMs = parseKickoffTimestampMs(currentRound.kickoffAt);
    if (currentRound.status === 'closed') {
      code = 'closed';
      label = 'GIORNATA CHIUSA';
      tone = 'gray';
      deadlineMs = kickoffMs;
    } else if (currentRound.status === 'open' && Number.isFinite(kickoffMs) && kickoffMs > nowMs) {
      code = 'open';
      label = 'INVIO FORMAZIONE DISPONIBILE';
      tone = 'lime';
      deadlineMs = kickoffMs;
    } else if (currentRound.status === 'open' && Number.isFinite(kickoffMs) && kickoffMs <= nowMs) {
      code = 'expired';
      label = 'TERMINE INVIO SCADUTO';
      tone = 'red';
      deadlineMs = kickoffMs;
    }
  } else if (nextCandidate && Number.isFinite(nextCandidate.firstKickoffMs)) {
    roundId = String(nextCandidate.roundId || nextCandidate.roundNumber || '');
    deadlineMs = nextCandidate.firstKickoffMs;
    if (deadlineMs <= nowMs) {
      code = 'expired';
      label = 'TERMINE INVIO SCADUTO';
      tone = 'red';
    } else {
      code = 'waiting';
      label = 'PROSSIMA GIORNATA IN ATTESA DI APERTURA AUTOMATICA';
      tone = 'gold';
    }
  }

  return {
    code,
    tone,
    label,
    roundId,
    deadlineMs,
    deadlineUtcIso: Number.isFinite(deadlineMs) ? new Date(deadlineMs).toISOString() : null,
    deadlineRomeLabel: Number.isFinite(deadlineMs) ? formatRomeDateTimeLabel(deadlineMs) : '',
    lineupSaved: Boolean(lineupSaved)
  };
}

/**
 * Verifica in tempo costante il segreto condiviso per Cloud Scheduler.
 */
export function verifySchedulerSecret(provided, expected) {
  const a = String(provided || '').trim();
  const b = String(expected || '').trim();
  if (!a || !b) return false;
  const ha = crypto.createHash('sha256').update(a).digest();
  const hb = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

/**
 * Converte una lista separata da virgole/spazi di Firebase Auth UID in un Set.
 */
export function parseSuperAdminUids(rawValue = '') {
  if (rawValue instanceof Set) return new Set([...rawValue].map(v => String(v || '').trim()).filter(Boolean));
  if (Array.isArray(rawValue)) return new Set(rawValue.map(v => String(v || '').trim()).filter(Boolean));
  return new Set(
    String(rawValue || '')
      .split(/[\s,;]+/)
      .map(v => v.trim())
      .filter(Boolean)
  );
}

/**
 * Determina il ruolo Super Admin della piattaforma SENZA alcun obbligo di verifica email
 * e SENZA alcun fallback basato sull'indirizzo email (fail-closed).
 * Priorità:
 *   1. Custom claim Firebase Auth `superAdmin: true`
 *   2. Allowlist esplicita di Firebase Auth UID (`SUPER_ADMIN_UIDS`)
 */
export function resolveSuperAdminStatus(
  { uid = '', claims = {} } = {},
  { superAdminUids = new Set() } = {}
) {
  const cleanUid = String(uid || '').trim();
  const uidSet = parseSuperAdminUids(superAdminUids);

  if (!cleanUid) {
    return { isSuperAdmin: false, source: 'none' };
  }
  if (claims && claims.superAdmin === true) {
    return { isSuperAdmin: true, source: 'custom-claim' };
  }
  if (uidSet.size > 0 && uidSet.has(cleanUid)) {
    return { isSuperAdmin: true, source: 'uid-allowlist' };
  }
  return { isSuperAdmin: false, source: 'none' };
}

/**
 * Valuta i permessi isolati per singola lega esclusivamente tramite Firebase Auth UID.
 * Non usa mai email, emailVerified o ruoli dichiarati dal client.
 */
export function resolveLeagueRole({ uid = '', league = null, memberDoc = null, isSuperAdmin = false } = {}) {
  const cleanUid = String(uid || '').trim();
  if (!cleanUid || !league) {
    return {
      role: 'none',
      isMember: false,
      isLeagueOwner: false,
      isLeagueAdmin: false,
      canAdministerLeague: false,
      canManageLeagueAdmins: false,
      isSuperAdmin: Boolean(isSuperAdmin)
    };
  }
  const isLeagueOwner = String(league.ownerUid || '').trim() === cleanUid;
  const memberRole = memberDoc && typeof memberDoc === 'object' ? String(memberDoc.role || 'member') : '';
  const isMember = isLeagueOwner || Boolean(memberDoc);
  const isCoAdmin = !isLeagueOwner && memberRole === 'admin';
  const role = isLeagueOwner ? 'owner' : isCoAdmin ? 'admin' : isMember ? 'member' : 'none';
  const isLeagueAdmin = isLeagueOwner || isCoAdmin;
  return {
    role,
    isMember,
    isLeagueOwner,
    isLeagueAdmin,
    canAdministerLeague: isLeagueAdmin || Boolean(isSuperAdmin),
    canManageLeagueAdmins: isLeagueOwner || Boolean(isSuperAdmin),
    isSuperAdmin: Boolean(isSuperAdmin)
  };
}

/**
 * Verifica lato server un ID Token Firebase Auth tramite Identity Toolkit REST (solo preview locale).
 * NON richiede emailVerified. Restituisce { ok, uid, email, isSuperAdmin, isAdmin, superAdminSource, status, error }.
 */
export async function verifyFirebaseIdToken(idToken, {
  apiKey = '',
  fetchImpl = globalThis.fetch,
  superAdminUids = new Set()
} = {}) {
  const token = String(idToken || '').trim();
  if (!token) {
    return { ok: false, status: 401, error: 'Token di autenticazione mancante.' };
  }
  if (!apiKey) {
    return { ok: false, status: 500, error: 'Chiave verifica Firebase Auth non configurata sul server.' };
  }
  if (typeof fetchImpl !== 'function') {
    return { ok: false, status: 500, error: 'Verifica token non disponibile in questo runtime.' };
  }
  try {
    const res = await fetchImpl(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: token })
      }
    );
    if (!res.ok) {
      return { ok: false, status: 401, error: 'Sessione non valida o scaduta.' };
    }
    const data = await res.json();
    const user = Array.isArray(data?.users) ? data.users[0] : null;
    if (!user?.localId) {
      return { ok: false, status: 401, error: 'Utente non riconosciuto.' };
    }
    const uid = String(user.localId);
    const email = String(user.email || '').toLowerCase();
    let claims = {};
    if (typeof user.customAttributes === 'string' && user.customAttributes.trim()) {
      try {
        const parsed = JSON.parse(user.customAttributes);
        if (parsed && typeof parsed === 'object') claims = parsed;
      } catch {
        claims = {};
      }
    }
    const superStatus = resolveSuperAdminStatus(
      { uid, claims },
      { superAdminUids }
    );
    return {
      ok: true,
      uid,
      email,
      isSuperAdmin: superStatus.isSuperAdmin,
      isAdmin: superStatus.isSuperAdmin,
      superAdminSource: superStatus.source,
      status: 200,
      error: ''
    };
  } catch {
    return { ok: false, status: 502, error: 'Impossibile verificare la sessione con Firebase Auth.' };
  }
}

/**
 * Controller stateful (preview locale in memoria o con adapter persistence Firestore Admin SDK).
 * Operazioni strettamente idempotenti con lock single-flight e audit log.
 */
export function createRoundAutomationController({
  serieAService,
  persistence = null,
  initialEnabled = true,
  intervalMs = DEFAULT_AUTO_INTERVAL_MS,
  nowFn = () => Date.now()
} = {}) {
  let enabled = Boolean(initialEnabled);
  let lastRunAt = null;
  let nextRunAt = enabled ? new Date(nowFn() + intervalMs).toISOString() : null;
  let lastError = '';
  let lastDecision = null;
  let currentRound = null;
  let unsyncedMatches = [];
  let cachedOfficialCandidate = null;
  let cachedSkipped = [];
  let inFlight = null;
  const roundsById = new Map();
  const auditLog = [];

  const mode = persistence ? 'firebase-admin' : 'preview-local';

  function recordAudit(entry) {
    const item = {
      id: `${nowFn()}_${auditLog.length + 1}`,
      timestamp: new Date(nowFn()).toISOString(),
      timestampRome: formatRomeDateTimeLabel(nowFn()),
      source: entry.source || 'scheduler',
      action: entry.action || 'info',
      roundId: entry.roundId || '',
      actor: entry.actor || 'system-scheduler',
      ok: entry.ok !== false,
      detail: String(entry.detail || '').slice(0, 280)
    };
    auditLog.unshift(item);
    if (auditLog.length > MAX_AUDIT_ENTRIES) auditLog.length = MAX_AUDIT_ENTRIES;
    return item;
  }

  async function fetchOfficialRoundsWindow() {
    const overview = await serieAService.getOverview({ forceRefresh: false });
    const startRound = Math.max(1, Number(overview?.currentRound || 1));
    const maxScan = Math.min(SERIE_A_TOTAL_ROUNDS, startRound + 3);
    const officialRounds = [];
    for (let r = startRound; r <= maxScan; r++) {
      try {
        const data = await serieAService.getRound(r, { forceRefresh: false, verify: false });
        if (data?.matches?.length) {
          officialRounds.push({ roundNumber: r, matches: data.matches, sourceStatus: data.sourceStatus });
        }
      } catch {
        // Ignora errori singoli di rete; il motore segnala eventuale mancanza
      }
    }
    return { overview, startRound, officialRounds };
  }

  async function syncFromPersistence() {
    if (!persistence?.loadState) return;
    const saved = await persistence.loadState();
    if (!saved) return;
    if (typeof saved.automationEnabled === 'boolean') enabled = saved.automationEnabled;
    if (typeof saved.lastRunAt === 'string' || saved.lastRunAt === null) lastRunAt = saved.lastRunAt;
    if (typeof saved.nextRunAt === 'string' || saved.nextRunAt === null) nextRunAt = saved.nextRunAt;
    if (typeof saved.lastError === 'string') lastError = saved.lastError;
    if (saved.lastDecision && typeof saved.lastDecision === 'object') lastDecision = saved.lastDecision;
    if (Array.isArray(saved.unsyncedMatches)) unsyncedMatches = saved.unsyncedMatches;
    if (saved.precompiledRound && typeof saved.precompiledRound === 'object') {
      cachedOfficialCandidate = saved.precompiledRound;
    }
    if (Array.isArray(saved.skippedRounds)) cachedSkipped = saved.skippedRounds;
    if (Array.isArray(saved.auditLog)) {
      auditLog.length = 0;
      for (const entry of saved.auditLog.slice(0, MAX_AUDIT_ENTRIES)) auditLog.push(entry);
    }
    if (saved.currentRound !== undefined) currentRound = saved.currentRound;
    if (saved.roundsById && typeof saved.roundsById === 'object') {
      roundsById.clear();
      for (const [k, v] of Object.entries(saved.roundsById)) roundsById.set(String(k), v);
    }
  }

  function buildMetaSnapshot() {
    return {
      automationEnabled: enabled,
      lastRunAt,
      nextRunAt,
      lastError,
      lastDecision,
      unsyncedMatches,
      skippedRounds: cachedSkipped,
      precompiledRound: cachedOfficialCandidate
        ? {
            roundNumber: cachedOfficialCandidate.roundNumber,
            roundId: cachedOfficialCandidate.roundId,
            leg: cachedOfficialCandidate.leg,
            firstKickoffMs: cachedOfficialCandidate.firstKickoffMs,
            firstKickoffUtcIso: cachedOfficialCandidate.firstKickoffUtcIso,
            firstKickoffRomeLabel: cachedOfficialCandidate.firstKickoffRomeLabel,
            firstMatchTitle: cachedOfficialCandidate.firstMatchTitle,
            totalMatches: cachedOfficialCandidate.totalMatches,
            validMatchCount: cachedOfficialCandidate.validMatchCount,
            postponedCount: cachedOfficialCandidate.postponedCount,
            matches: cachedOfficialCandidate.matches
          }
        : null,
      auditLog: auditLog.slice(0, 50)
    };
  }

  async function persistMeta(latestAuditEntry = null) {
    if (!persistence?.saveMeta) return;
    await persistence.saveMeta(buildMetaSnapshot(), latestAuditEntry);
  }

  async function runOnce({ trigger = 'scheduler', actor = 'system-scheduler', forceEvaluate = false } = {}) {
    if (inFlight) return inFlight;
    inFlight = (async () => {
      const nowMs = nowFn();
      lastRunAt = new Date(nowMs).toISOString();
      nextRunAt = enabled ? new Date(nowMs + intervalMs).toISOString() : null;
      lastError = '';
      try {
        await syncFromPersistence();
        const { startRound, officialRounds } = await fetchOfficialRoundsWindow();
        const decision = evaluateAutoOpenDecision({
          automationEnabled: forceEvaluate ? true : enabled,
          currentRound,
          existingRoundsById: roundsById,
          officialRounds,
          startFromRound: startRound,
          nowMs
        });
        lastDecision = {
          action: decision.action,
          reason: decision.reason,
          roundId: decision.roundId || '',
          kickoffUtcIso: decision.kickoffUtcIso || null,
          kickoffRomeLabel: decision.kickoffRomeLabel || ''
        };
        unsyncedMatches = Array.isArray(decision.unsyncedMatches) ? decision.unsyncedMatches : [];
        cachedOfficialCandidate = decision.candidate || resolveNextOfficialRoundForFantasy({
          rounds: officialRounds,
          existingRoundsById: roundsById,
          startFromRound: startRound,
          nowMs
        }).candidate;
        cachedSkipped = decision.skipped || [];

        if (decision.action === 'open_round') {
          const roundDoc = {
            roundId: decision.roundId,
            officialRoundNumber: decision.officialRoundNumber,
            leg: decision.leg,
            kickoffAt: decision.kickoffUtcIso,
            status: 'open',
            scoringComplete: false,
            openedBy: trigger === 'manual' ? actor : 'auto-scheduler',
            source: trigger,
            matchCount: decision.precompiledMatches.length,
            matches: decision.precompiledMatches,
            updatedAt: new Date(nowMs).toISOString()
          };
          let created = !roundsById.has(roundDoc.roundId);
          if (persistence?.openRoundIdempotent) {
            const persistResult = await persistence.openRoundIdempotent(roundDoc);
            if (persistResult && typeof persistResult.created === 'boolean') {
              created = persistResult.created;
            }
          }
          let latestAudit = null;
          if (created) {
            roundsById.set(roundDoc.roundId, roundDoc);
            currentRound = roundDoc;
            latestAudit = recordAudit({
              source: trigger,
              action: 'auto_open_round',
              roundId: roundDoc.roundId,
              actor,
              ok: true,
              detail: `Giornata ${roundDoc.roundId} (${roundDoc.leg}) aperta automaticamente · scadenza ${decision.kickoffRomeLabel}`
            });
          } else {
            latestAudit = recordAudit({
              source: trigger,
              action: 'idempotent_skip',
              roundId: roundDoc.roundId,
              actor,
              ok: true,
              detail: `Giornata ${roundDoc.roundId} già presente: nessuna duplicazione creata.`
            });
          }
          await persistMeta(latestAudit);
        } else if (decision.action === 'lock_notice') {
          const latestAudit = recordAudit({
            source: trigger,
            action: 'deadline_passed',
            roundId: decision.roundId,
            actor,
            ok: true,
            detail: `Scadenza G${decision.roundId} superata (${decision.kickoffRomeLabel}): in attesa di chiusura/calcolo.`
          });
          await persistMeta(latestAudit);
        } else if (decision.action === 'skip_postponed' || decision.action === 'skip_expired') {
          const latestAudit = recordAudit({
            source: trigger,
            action: decision.action,
            roundId: '',
            actor,
            ok: true,
            detail: `Nessuna giornata aperta (${decision.reason}).`
          });
          await persistMeta(latestAudit);
        } else {
          await persistMeta(null);
        }
        return getOverview();
      } catch (err) {
        lastError = String(err?.message || 'Errore sconosciuto nel ciclo automatico.');
        const latestAudit = recordAudit({
          source: trigger,
          action: 'automation_error',
          actor,
          ok: false,
          detail: lastError
        });
        try { await persistMeta(latestAudit); } catch { /* non mascherare l'errore originale */ }
        return getOverview();
      } finally {
        inFlight = null;
      }
    })();
    return inFlight;
  }

  async function toggleAutomation({ nextEnabled, actor = 'admin' }) {
    await syncFromPersistence();
    enabled = Boolean(nextEnabled);
    nextRunAt = enabled ? new Date(nowFn() + intervalMs).toISOString() : null;
    const latestAudit = recordAudit({
      source: 'manual',
      action: enabled ? 'automation_enabled' : 'automation_disabled',
      actor,
      ok: true,
      detail: enabled ? 'Apertura automatica giornate attivata.' : 'Apertura automatica giornate disattivata.'
    });
    await persistMeta(latestAudit);
    return getOverview();
  }

  async function manualOpenRound({ roundNumber, kickoffIso = null, actor = 'admin' }) {
    await syncFromPersistence();
    const nowMs = nowFn();
    const rNum = Number(roundNumber);
    if (!Number.isInteger(rNum) || rNum < 1 || rNum > SERIE_A_TOTAL_ROUNDS) {
      throw new Error(`Numero giornata non valido (1–${SERIE_A_TOTAL_ROUNDS}).`);
    }
    const rId = String(rNum);
    if (currentRound && currentRound.status === 'open' && currentRound.roundId !== rId) {
      throw new Error(`Prima di aprire G${rId}, chiudi la giornata attiva G${currentRound.roundId}.`);
    }
    const existing = roundsById.get(rId);
    if (existing && (existing.status === 'open' || existing.status === 'closed')) {
      throw new Error(`La giornata G${rId} esiste già (${existing.status}) e non può essere duplicata.`);
    }

    const roundData = await serieAService.getRound(rNum, { forceRefresh: false, verify: false });
    const inspected = inspectOfficialRound(rNum, roundData?.matches || [], nowMs);
    const chosenMs = kickoffIso ? parseKickoffTimestampMs(kickoffIso) : inspected.firstKickoffMs;
    if (!Number.isFinite(chosenMs) || chosenMs <= nowMs) {
      throw new Error('Impossibile aprire la giornata: la scadenza deve essere futura (Europe/Rome).');
    }

    const roundDoc = {
      roundId: rId,
      officialRoundNumber: rNum,
      leg: inspected.leg,
      kickoffAt: new Date(chosenMs).toISOString(),
      status: 'open',
      scoringComplete: false,
      openedBy: actor,
      source: 'manual',
      matchCount: inspected.totalMatches,
      matches: inspected.matches,
      updatedAt: new Date(nowMs).toISOString()
    };
    if (persistence?.openRoundIdempotent) {
      const result = await persistence.openRoundIdempotent(roundDoc);
      if (result && result.created === false) {
        throw new Error(`La giornata G${rId} esiste già e non può essere duplicata.`);
      }
    }
    roundsById.set(rId, roundDoc);
    currentRound = roundDoc;
    cachedOfficialCandidate = inspected;
    const latestAudit = recordAudit({
      source: 'manual',
      action: 'manual_open_round',
      roundId: rId,
      actor,
      ok: true,
      detail: `Giornata G${rId} aperta manualmente fino a ${formatRomeDateTimeLabel(chosenMs)}.`
    });
    await persistMeta(latestAudit);
    return getOverview();
  }

  async function manualCloseRound({ roundId = null, actor = 'admin' }) {
    await syncFromPersistence();
    const nowMs = nowFn();
    const targetId = String(roundId || currentRound?.roundId || '').trim();
    const target = targetId ? roundsById.get(targetId) : null;
    if (!target) throw new Error('Nessuna giornata trovata da chiudere.');
    if (target.status === 'closed') {
      throw new Error(`La giornata G${targetId} è già chiusa.`);
    }
    const updated = { ...target, status: 'closed', closedBy: actor, closedAt: new Date(nowMs).toISOString(), updatedAt: new Date(nowMs).toISOString() };
    if (persistence?.updateRound) {
      await persistence.updateRound(updated);
    }
    roundsById.set(targetId, updated);
    if (currentRound?.roundId === targetId) currentRound = updated;
    const latestAudit = recordAudit({
      source: 'manual',
      action: 'manual_close_round',
      roundId: targetId,
      actor,
      ok: true,
      detail: `Giornata G${targetId} chiusa manualmente.`
    });
    await persistMeta(latestAudit);
    return getOverview();
  }

  async function manualReopenRound({ roundId = null, actor = 'admin' }) {
    await syncFromPersistence();
    const nowMs = nowFn();
    const targetId = String(roundId || currentRound?.roundId || '').trim();
    const target = targetId ? roundsById.get(targetId) : null;
    if (!target) throw new Error('Nessuna giornata trovata da riaprire.');
    if (target.status !== 'closed') {
      throw new Error(`La giornata G${targetId} non è in stato chiusa.`);
    }
    if (target.scoringComplete === true) {
      throw new Error(`La giornata G${targetId} è già stata conteggiata e non può essere riaperta.`);
    }
    const kickoffMs = parseKickoffTimestampMs(target.kickoffAt);
    if (!Number.isFinite(kickoffMs) || kickoffMs <= nowMs) {
      throw new Error(`Impossibile riaprire G${targetId}: il termine di invio è già scaduto.`);
    }
    const updated = { ...target, status: 'open', reopenedBy: actor, reopenedAt: new Date(nowMs).toISOString(), updatedAt: new Date(nowMs).toISOString() };
    if (persistence?.updateRound) {
      await persistence.updateRound(updated);
    }
    roundsById.set(targetId, updated);
    currentRound = updated;
    const latestAudit = recordAudit({
      source: 'manual',
      action: 'manual_reopen_round',
      roundId: targetId,
      actor,
      ok: true,
      detail: `Giornata G${targetId} riaperta (termine futuro: ${formatRomeDateTimeLabel(kickoffMs)}).`
    });
    await persistMeta(latestAudit);
    return getOverview();
  }

  function getPublicStatus() {
    const nowMs = nowFn();
    const uiState = computeLineupUiState({
      currentRound,
      nextCandidate: cachedOfficialCandidate,
      nowMs
    });
    return {
      mode,
      enabled,
      lastRunAt,
      nextRunAt,
      unsyncedCount: unsyncedMatches.length,
      currentRoundId: currentRound?.roundId || null,
      currentRoundStatus: currentRound?.status || null,
      currentKickoffUtcIso: currentRound?.kickoffAt || null,
      nextOfficialRound: cachedOfficialCandidate?.roundNumber || null,
      nextKickoffUtcIso: cachedOfficialCandidate?.firstKickoffUtcIso || null,
      nextKickoffRomeLabel: cachedOfficialCandidate?.firstKickoffRomeLabel || '',
      lineupState: uiState
    };
  }

  function getOverview() {
    const nowMs = nowFn();
    const publicStatus = getPublicStatus();
    return {
      ...publicStatus,
      lastError,
      lastDecision,
      skippedRounds: cachedSkipped,
      unsyncedMatches,
      currentRound: currentRound ? { ...currentRound, matches: undefined } : null,
      precompiledRound: cachedOfficialCandidate
        ? {
            roundNumber: cachedOfficialCandidate.roundNumber,
            roundId: cachedOfficialCandidate.roundId,
            leg: cachedOfficialCandidate.leg,
            firstKickoffUtcIso: cachedOfficialCandidate.firstKickoffUtcIso,
            firstKickoffRomeLabel: cachedOfficialCandidate.firstKickoffRomeLabel,
            firstMatchTitle: cachedOfficialCandidate.firstMatchTitle,
            totalMatches: cachedOfficialCandidate.totalMatches,
            validMatchCount: cachedOfficialCandidate.validMatchCount,
            postponedCount: cachedOfficialCandidate.postponedCount,
            matches: cachedOfficialCandidate.matches
          }
        : null,
      auditLog: auditLog.slice(0, 50)
    };
  }

  return {
    runOnce,
    toggleAutomation,
    manualOpenRound,
    manualCloseRound,
    manualReopenRound,
    syncFromPersistence,
    getPublicStatus,
    getOverview,
    getAuditLog: () => [...auditLog]
  };
}
