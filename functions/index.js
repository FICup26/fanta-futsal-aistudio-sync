import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { initializeApp, getApps } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp, FieldValue } from 'firebase-admin/firestore';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { onRequest } from 'firebase-functions/v2/https';
import { defineSecret, defineString } from 'firebase-functions/params';

import serieASnapshot from './shared/serie-a-snapshot-data.js';
import { createSerieAService } from './shared/serie-a-service.js';
import { uniqueCatalogPlayers } from './shared/catalog-players.js';
import {
  DEFAULT_AUTO_INTERVAL_MS,
  createRoundAutomationController,
  parseSuperAdminUids,
  resolveSuperAdminStatus,
  verifySchedulerSecret
} from './shared/round-automation.js';
import {
  playerPrice,
  scoreLineup,
  validateLineup,
  validateOfficialTabellinoUrl,
  validateRoster
} from './shared/game-rules.js';
import { createFirestorePersistence } from './firestore-persistence.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Segreto gestito esclusivamente da Google Cloud Secret Manager (mai nel frontend né in Git).
const ROUND_SCHEDULER_SECRET = defineSecret('ROUND_SCHEDULER_SECRET');
// Parametri runtime Cloud Functions v2 (non sensibili): impostare SUPER_ADMIN_UIDS prima del deploy.
const SUPER_ADMIN_UIDS_PARAM = defineString('SUPER_ADMIN_UIDS', { default: '' });
const ALLOWED_ORIGINS_PARAM = defineString('ALLOWED_ORIGINS', { default: '' });

const DEFAULT_ALLOWED_ORIGINS = [
  'https://fantafutsal.web.app',
  'https://fantafutsal.firebaseapp.com',
  'https://fanta-futsal-autonomo.web.app',
  'https://fanta-futsal-autonomo.firebaseapp.com',
  'https://ais-dev-jljx5p47nzvy34xkty6skg-749290266460.europe-west2.run.app',
  'https://ais-pre-jljx5p47nzvy34xkty6skg-749290266460.europe-west2.run.app'
];

const REGION = 'europe-west2';
const TIME_ZONE = 'Europe/Rome';
const SCHEDULE_EXPR = 'every 15 minutes';
const SAFE_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;

if (!getApps().length) {
  initializeApp();
}

const db = getFirestore();
const auth = getAuth();

const catalogData = JSON.parse(
  fs.readFileSync(path.join(__dirname, 'shared', 'catalogo-serie-a-2026-27.json'), 'utf8')
);
const catalogTeams = Array.isArray(catalogData?.teams) ? catalogData.teams : [];
const catalogPlayers = uniqueCatalogPlayers(catalogTeams);
const catalogPlayersById = new Map(catalogPlayers.map(p => [String(p.id), p]));

function getSuperAdminUids() {
  let raw = '';
  try {
    raw = String(SUPER_ADMIN_UIDS_PARAM.value() || '').trim();
  } catch {
    raw = '';
  }
  return parseSuperAdminUids(raw || process.env.SUPER_ADMIN_UIDS || '');
}

function getAllowedOrigins() {
  let extra = '';
  try {
    extra = String(ALLOWED_ORIGINS_PARAM.value() || '').trim();
  } catch {
    extra = '';
  }
  const merged = new Set(DEFAULT_ALLOWED_ORIGINS);
  for (const item of String(extra || process.env.ALLOWED_ORIGINS || '').split(/[\s,;]+/)) {
    const clean = item.trim().replace(/\/+$/, '');
    if (clean && /^https:\/\//i.test(clean)) merged.add(clean);
  }
  return merged;
}

const serieAService = createSerieAService({
  snapshot: serieASnapshot,
  catalogTeams,
  catalogPlayers
});

const persistence = createFirestorePersistence({ db, Timestamp, FieldValue });

const roundAutomation = createRoundAutomationController({
  serieAService,
  persistence,
  initialEnabled: true,
  intervalMs: DEFAULT_AUTO_INTERVAL_MS
});

// Verifica lato server del token Firebase Auth tramite Firebase Admin SDK (zero Web API Key, ZERO emailVerified).
async function requireAuth(req, res, next) {
  const authHeader = String(req.headers.authorization || '');
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  const idToken = match ? match[1].trim() : '';
  if (!idToken) {
    return res.status(401).json({ error: 'Token di autenticazione mancante.' });
  }
  try {
    const decoded = await auth.verifyIdToken(idToken, true);
    const uid = String(decoded?.uid || '').trim();
    if (!uid) {
      return res.status(401).json({ error: 'Identità utente non valida.' });
    }
    const email = String(decoded?.email || '').toLowerCase();
    const superStatus = resolveSuperAdminStatus(
      { uid, claims: decoded },
      { superAdminUids: getSuperAdminUids() }
    );
    req.authUser = {
      uid,
      email,
      isSuperAdmin: superStatus.isSuperAdmin,
      superAdminSource: superStatus.source
    };
    return next();
  } catch {
    return res.status(401).json({ error: 'Sessione non valida, revocata o scaduta.' });
  }
}

// Solo Super Admin della piattaforma (custom claim, allowlist UID o ponte legacy senza emailVerified).
function requireSuperAdmin(req, res, next) {
  return requireAuth(req, res, () => {
    if (!req.authUser?.isSuperAdmin) {
      return res.status(403).json({
        error: 'Operazione riservata esclusivamente al Super Admin della piattaforma.'
      });
    }
    req.adminUser = req.authUser;
    return next();
  });
}

// Consente Super Admin oppure chiamata autenticata da Cloud Scheduler tramite Secret Manager.
async function requireSuperAdminOrScheduler(req, res, next) {
  const providedSecret = String(req.headers['x-scheduler-secret'] || '');
  let configuredSecret = '';
  try {
    configuredSecret = String(ROUND_SCHEDULER_SECRET.value() || '').trim();
  } catch {
    configuredSecret = '';
  }
  if (configuredSecret && verifySchedulerSecret(providedSecret, configuredSecret)) {
    req.adminUser = { uid: 'cloud-scheduler', email: 'cloud-scheduler', source: 'scheduler', isSuperAdmin: true };
    return next();
  }
  return requireSuperAdmin(req, res, next);
}

// Verifica lato server appartenenza e ruolo amministratore PROPRIO della lega richiesta.
function requireLeagueAdmin(req, res, next) {
  return requireAuth(req, res, async () => {
    const leagueId = String(req.params.leagueId || '').trim();
    if (!SAFE_ID_RE.test(leagueId)) {
      return res.status(400).json({ error: 'ID lega non valido.' });
    }
    try {
      const ctx = await persistence.getLeagueAccessContext(leagueId, req.authUser.uid, req.authUser.isSuperAdmin);
      if (!ctx.exists) {
        return res.status(404).json({ error: 'Lega non trovata.' });
      }
      if (!ctx.access.canAdministerLeague) {
        return res.status(403).json({ error: 'Non hai i permessi di amministratore per questa lega.' });
      }
      req.leagueCtx = ctx;
      return next();
    } catch {
      return res.status(500).json({ error: 'Impossibile verificare i permessi della lega.' });
    }
  });
}

// Solo Owner della specifica lega oppure Super Admin della piattaforma.
function requireLeagueOwnerOrSuperAdmin(req, res, next) {
  return requireLeagueAdmin(req, res, () => {
    if (!req.leagueCtx?.access?.canManageLeagueAdmins) {
      return res.status(403).json({
        error: 'Operazione riservata al proprietario di questa lega o al Super Admin.'
      });
    }
    return next();
  });
}

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '64kb' }));

// CORS ristretto ai soli domini autorizzati (nessun wildcard '*')
app.use((req, res, next) => {
  const origin = String(req.headers.origin || '').trim().replace(/\/+$/, '');
  if (origin) {
    const allowed = getAllowedOrigins();
    if (!allowed.has(origin)) {
      if (req.method === 'OPTIONS') return res.status(403).end();
      return res.status(403).json({ error: 'Origine non autorizzata.' });
    }
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,DELETE,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization,Content-Type,X-Scheduler-Secret');
    res.setHeader('Access-Control-Max-Age', '600');
  }
  if (req.method === 'OPTIONS') return res.status(204).end();
  return next();
});

// --- Proxy pubblico ufficiale Serie A KINTO ---
app.get('/api/serie-a/overview', async (req, res) => {
  try {
    const forceRefresh = req.query.refresh === '1';
    const data = await serieAService.getOverview({ forceRefresh });
    res.setHeader('Cache-Control', 'public, max-age=120');
    return res.json(data);
  } catch (error) {
    return res.status(502).json({
      error: error?.message || 'Impossibile caricare la classifica ufficiale.'
    });
  }
});

app.get('/api/serie-a/round', async (req, res) => {
  try {
    const md = Number(req.query.md || 1);
    const forceRefresh = req.query.refresh === '1';
    const data = await serieAService.getRound(md, { forceRefresh, verify: true });
    res.setHeader('Cache-Control', 'public, max-age=120');
    return res.json(data);
  } catch (error) {
    const message = error?.message || 'Impossibile caricare la giornata.';
    const status = /non valida/i.test(message) ? 400 : 502;
    return res.status(status).json({ error: message });
  }
});

app.get('/api/serie-a/match', async (req, res) => {
  try {
    const matchId = String(req.query.matchId || '').trim();
    const forceRefresh = req.query.refresh === '1';
    const data = await serieAService.getMatchDetail(matchId, { forceRefresh });
    res.setHeader('Cache-Control', 'public, max-age=120');
    return res.json(data);
  } catch (error) {
    const message = error?.message || 'Impossibile caricare il tabellino partita.';
    const status = /non valido/i.test(message) ? 400 : 502;
    return res.status(status).json({ error: message });
  }
});

// Stato pubblico non sensibile letto dal database Firestore reale
app.get('/api/automation/status', async (req, res) => {
  try {
    await roundAutomation.syncFromPersistence();
    res.setHeader('Cache-Control', 'no-store');
    return res.json(roundAutomation.getPublicStatus());
  } catch {
    return res.status(500).json({ error: 'Stato automazione temporaneamente non disponibile.' });
  }
});

// Identità e ruoli effettivi verificati lato server per Firebase Auth UID (zero emailVerified)
app.get('/api/me/access', requireAuth, async (req, res) => {
  try {
    const leagues = await persistence.listUserLeagueAccess({
      uid: req.authUser.uid,
      isSuperAdmin: req.authUser.isSuperAdmin
    });
    res.setHeader('Cache-Control', 'no-store');
    return res.json({
      uid: req.authUser.uid,
      isSuperAdmin: req.authUser.isSuperAdmin,
      superAdminSource: req.authUser.superAdminSource,
      adminLeagueIds: leagues.filter(l => l.canAdministerLeague).map(l => l.leagueId),
      leagues
    });
  } catch {
    return res.status(500).json({ error: 'Impossibile recuperare i permessi utente.' });
  }
});

// --- Endpoint ADMIN DI LEGA (isolati per singola lega, verifica UID server-side) ---
app.get('/api/leagues/:leagueId/admin/overview', requireLeagueAdmin, async (req, res) => {
  try {
    const roundId = req.query.roundId ? String(req.query.roundId).trim() : null;
    if (roundId && !/^[1-9][0-9]?$/.test(roundId)) {
      return res.status(400).json({ error: 'Numero giornata non valido.' });
    }
    const overview = await persistence.getLeagueAdminOverview(req.params.leagueId, {
      roundId,
      includeInviteCode: req.leagueCtx.access.canManageLeagueAdmins
    });
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ ...overview, access: req.leagueCtx.access });
  } catch (error) {
    return res.status(400).json({ error: error?.message || 'Impossibile caricare il pannello lega.' });
  }
});

app.post('/api/leagues/:leagueId/members/:targetUid/role', requireLeagueOwnerOrSuperAdmin, async (req, res) => {
  const targetUid = String(req.params.targetUid || '').trim();
  if (!SAFE_ID_RE.test(targetUid)) {
    return res.status(400).json({ error: 'UID partecipante non valido.' });
  }
  const nextRole = String(req.body?.role || '').trim();
  const reason = String(req.body?.reason || '').trim();
  try {
    const result = await persistence.setLeagueMemberRole({
      leagueId: req.params.leagueId,
      targetUid,
      nextRole,
      actorUid: req.authUser.uid,
      actorEmail: req.authUser.email,
      reason
    });
    return res.json(result);
  } catch (error) {
    return res.status(400).json({ error: error?.message || 'Impossibile aggiornare il ruolo del partecipante.' });
  }
});

app.delete('/api/leagues/:leagueId/members/:targetUid', requireLeagueOwnerOrSuperAdmin, async (req, res) => {
  const targetUid = String(req.params.targetUid || '').trim();
  if (!SAFE_ID_RE.test(targetUid)) {
    return res.status(400).json({ error: 'UID partecipante non valido.' });
  }
  const reason = String(req.body?.reason || '').trim();
  try {
    const result = await persistence.removeLeagueMember({
      leagueId: req.params.leagueId,
      targetUid,
      actorUid: req.authUser.uid,
      actorEmail: req.authUser.email,
      reason
    });
    return res.json(result);
  } catch (error) {
    return res.status(400).json({ error: error?.message || 'Impossibile rimuovere il partecipante.' });
  }
});

app.patch('/api/leagues/:leagueId/settings', requireLeagueOwnerOrSuperAdmin, async (req, res) => {
  const name = String(req.body?.name || '').trim();
  const reason = String(req.body?.reason || '').trim();
  try {
    const result = await persistence.updateLeagueSettings({
      leagueId: req.params.leagueId,
      name,
      actorUid: req.authUser.uid,
      actorEmail: req.authUser.email,
      reason
    });
    return res.json(result);
  } catch (error) {
    return res.status(400).json({ error: error?.message || 'Impossibile aggiornare le impostazioni della lega.' });
  }
});

app.post('/api/leagues/:leagueId/scores/calculate', requireLeagueAdmin, async (req, res) => {
  const roundId = String(req.body?.roundId || '').trim();
  if (!/^[1-9][0-9]?$/.test(roundId)) {
    return res.status(400).json({ error: 'Indica un numero di giornata valido (1–26).' });
  }
  try {
    const result = await persistence.calculateLeagueScores({
      leagueId: req.params.leagueId,
      roundId,
      actorUid: req.authUser.uid,
      playersById: catalogPlayersById,
      validateRoster,
      validateLineup,
      scoreLineup,
      validateOfficialTabellinoUrl,
      playerPrice
    });
    return res.json(result);
  } catch (error) {
    return res.status(400).json({ error: error?.message || 'Impossibile calcolare i punteggi di questa lega.' });
  }
});

// --- Endpoint SUPER ADMIN protetti lato server tramite Firebase Admin SDK ---
app.get('/api/admin/overview', requireSuperAdmin, async (req, res) => {
  try {
    await roundAutomation.syncFromPersistence();
    res.setHeader('Cache-Control', 'no-store');
    return res.json({
      ...roundAutomation.getOverview(),
      superAdminSource: req.adminUser.superAdminSource || 'uid-allowlist'
    });
  } catch {
    return res.status(500).json({ error: 'Impossibile caricare lo stato del Centro Controllo Generale.' });
  }
});

app.post('/api/admin/automation/toggle', requireSuperAdmin, async (req, res) => {
  const nextEnabled = req.body?.enabled;
  if (typeof nextEnabled !== 'boolean') {
    return res.status(400).json({ error: 'Parametro "enabled" booleano obbligatorio.' });
  }
  try {
    const overview = await roundAutomation.toggleAutomation({
      nextEnabled,
      actor: req.adminUser.uid
    });
    return res.json(overview);
  } catch (error) {
    return res.status(500).json({ error: error?.message || 'Impossibile aggiornare lo stato automazione.' });
  }
});

app.post('/api/admin/automation/run', requireSuperAdminOrScheduler, async (req, res) => {
  const trigger = req.adminUser?.source === 'scheduler' ? 'scheduler' : 'manual';
  const forceEvaluate = req.body?.forceEvaluate === true && trigger === 'manual';
  try {
    const overview = await roundAutomation.runOnce({
      trigger,
      actor: req.adminUser.uid || req.adminUser.email,
      forceEvaluate
    });
    return res.json(overview);
  } catch (error) {
    return res.status(500).json({ error: error?.message || 'Controllo automatico non riuscito.' });
  }
});

app.post('/api/admin/rounds/open', requireSuperAdmin, async (req, res) => {
  try {
    const roundNumber = Number(req.body?.roundNumber);
    const kickoffIso = req.body?.kickoffIso ? String(req.body.kickoffIso).trim() : null;
    const overview = await roundAutomation.manualOpenRound({
      roundNumber,
      kickoffIso,
      actor: req.adminUser.uid
    });
    return res.json(overview);
  } catch (error) {
    return res.status(400).json({ error: error?.message || 'Impossibile aprire la giornata.' });
  }
});

app.post('/api/admin/rounds/close', requireSuperAdmin, async (req, res) => {
  try {
    const roundId = req.body?.roundId ? String(req.body.roundId).trim() : null;
    const overview = await roundAutomation.manualCloseRound({
      roundId,
      actor: req.adminUser.uid
    });
    return res.json(overview);
  } catch (error) {
    return res.status(400).json({ error: error?.message || 'Impossibile chiudere la giornata.' });
  }
});

app.post('/api/admin/rounds/reopen', requireSuperAdmin, async (req, res) => {
  try {
    const roundId = req.body?.roundId ? String(req.body.roundId).trim() : null;
    const overview = await roundAutomation.manualReopenRound({
      roundId,
      actor: req.adminUser.uid
    });
    return res.json(overview);
  } catch (error) {
    return res.status(400).json({ error: error?.message || 'Impossibile riaprire la giornata.' });
  }
});

// 1. Trigger automatico Cloud Scheduler ogni 15 minuti (fuso Europe/Rome, regione europe-west2)
export const autoOpenFantasyRounds = onSchedule(
  {
    schedule: SCHEDULE_EXPR,
    timeZone: TIME_ZONE,
    region: REGION,
    memory: '256MiB',
    timeoutSeconds: 120,
    retryCount: 1
  },
  async () => {
    const overview = await roundAutomation.runOnce({
      trigger: 'scheduler',
      actor: 'cloud-scheduler'
    });
    console.log('autoOpenFantasyRounds', JSON.stringify({
      action: overview.lastDecision?.action || 'noop',
      reason: overview.lastDecision?.reason || '',
      roundId: overview.lastDecision?.roundId || '',
      enabled: overview.enabled
    }));
  }
);

// 2. API HTTP collegata a Firebase Hosting tramite rewrite /api/** (CORS gestito dalla allowlist interna)
export const api = onRequest(
  {
    region: REGION,
    memory: '256MiB',
    timeoutSeconds: 120,
    cors: false,
    secrets: [ROUND_SCHEDULER_SECRET]
  },
  app
);
