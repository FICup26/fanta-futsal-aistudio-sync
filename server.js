import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import serieASnapshot from './serie-a-snapshot-data.js';
import { createSerieAService } from './serie-a-service.js';
import { uniqueCatalogPlayers } from './catalog-players.js';
import { firebaseConfig } from './firebase-config.js';
import {
  DEFAULT_AUTO_INTERVAL_MS,
  createRoundAutomationController,
  parseSuperAdminUids,
  verifyFirebaseIdToken,
  verifySchedulerSecret
} from './round-automation.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const catalogData = JSON.parse(
  fs.readFileSync(path.join(__dirname, 'catalogo-serie-a-2026-27.json'), 'utf8')
);
const catalogTeams = Array.isArray(catalogData?.teams) ? catalogData.teams : [];
const catalogPlayers = uniqueCatalogPlayers(catalogTeams);

const serieAService = createSerieAService({
  snapshot: serieASnapshot,
  catalogTeams,
  catalogPlayers
});

const autoIntervalMinutes = Math.max(1, Number(process.env.AUTO_ROUND_INTERVAL_MINUTES) || 15);
const autoIntervalMs = autoIntervalMinutes * 60 * 1000;
const automationEnabledByEnv = String(process.env.AUTO_ROUND_ENABLED || 'true').toLowerCase() !== 'false';
const firebaseWebApiKey = String(process.env.FIREBASE_WEB_API_KEY || firebaseConfig?.apiKey || '').trim();
const schedulerSecret = String(process.env.ROUND_SCHEDULER_SECRET || '').trim();
const superAdminUids = parseSuperAdminUids(process.env.SUPER_ADMIN_UIDS || '');

// Nota: finché Firebase Admin SDK non è collegato con service account in produzione,
// il controller opera in modalità sicura 'preview-local' (nessuna scrittura sul DB di produzione).
const roundAutomation = createRoundAutomationController({
  serieAService,
  persistence: null,
  initialEnabled: automationEnabledByEnv,
  intervalMs: autoIntervalMs || DEFAULT_AUTO_INTERVAL_MS
});

// Esecuzione iniziale lazy e scheduler periodico (unref per non bloccare la chiusura del processo)
void roundAutomation.runOnce({ trigger: 'scheduler', actor: 'server-boot' });
const schedulerTimer = setInterval(() => {
  void roundAutomation.runOnce({ trigger: 'scheduler', actor: 'server-interval' });
}, autoIntervalMs);
if (typeof schedulerTimer.unref === 'function') schedulerTimer.unref();

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';

app.use(express.json({ limit: '64kb' }));

// Middleware: verifica lato server del token Firebase Auth SENZA obbligo di emailVerified.
async function requireAuth(req, res, next) {
  const authHeader = String(req.headers.authorization || '');
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  const idToken = match ? match[1].trim() : '';
  const result = await verifyFirebaseIdToken(idToken, {
    apiKey: firebaseWebApiKey,
    superAdminUids
  });
  if (!result.ok) {
    return res.status(result.status || 401).json({
      error: result.error || 'Sessione non valida o mancante.'
    });
  }
  req.authUser = result;
  return next();
}

// Middleware: verifica ruolo Super Admin piattaforma (UID allowlist / custom claim / ponte legacy senza emailVerified).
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

// Middleware: accetta Super Admin oppure Cloud Scheduler con segreto in tempo costante.
async function requireSuperAdminOrScheduler(req, res, next) {
  const providedSecret = String(req.headers['x-scheduler-secret'] || '');
  if (schedulerSecret && verifySchedulerSecret(providedSecret, schedulerSecret)) {
    req.adminUser = { uid: 'cloud-scheduler', email: 'cloud-scheduler', source: 'scheduler', isSuperAdmin: true };
    return next();
  }
  return requireSuperAdmin(req, res, next);
}

// Serve static assets from the project root while blocking internal/helper files.
app.use((req, res, next) => {
  const reqPath = req.path;
  if (
    reqPath.startsWith('/.') ||
    reqPath.startsWith('/node_modules') ||
    reqPath.endsWith('.py') ||
    reqPath === '/package.json' ||
    reqPath === '/package-lock.json' ||
    reqPath === '/server.js' ||
    reqPath === '/serie-a-service.js' ||
    reqPath === '/round-automation.js' ||
    reqPath === '/metadata.json' ||
    reqPath === '/firestore.rules' ||
    reqPath === '/Firestore.rules' ||
    reqPath.startsWith('/tests') ||
    reqPath.startsWith('/android') ||
    reqPath.startsWith('/backups')
  ) {
    return res.status(404).end();
  }
  next();
});

app.get('/api/serie-a/overview', async (req, res) => {
  try {
    const forceRefresh = req.query.refresh === '1';
    const data = await serieAService.getOverview({forceRefresh});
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
    const data = await serieAService.getRound(md, {forceRefresh, verify: true});
    res.setHeader('Cache-Control', 'public, max-age=120');
    return res.json(data);
  } catch (error) {
    const message = error?.message || 'Impossibile caricare la giornata.';
    const status = /non valida/i.test(message) ? 400 : 502;
    return res.status(status).json({error: message});
  }
});

app.get('/api/serie-a/match', async (req, res) => {
  try {
    const matchId = String(req.query.matchId || '').trim();
    const forceRefresh = req.query.refresh === '1';
    const data = await serieAService.getMatchDetail(matchId, {forceRefresh});
    res.setHeader('Cache-Control', 'public, max-age=120');
    return res.json(data);
  } catch (error) {
    const message = error?.message || 'Impossibile caricare il tabellino partita.';
    const status = /non valido/i.test(message) ? 400 : 502;
    return res.status(status).json({error: message});
  }
});

// Stato pubblico non sensibile per l'indicatore della schermata Formazione
app.get('/api/automation/status', async (req, res) => {
  try {
    res.setHeader('Cache-Control', 'no-store');
    return res.json(roundAutomation.getPublicStatus());
  } catch (error) {
    return res.status(500).json({ error: error?.message || 'Stato automazione non disponibile.' });
  }
});

// Identità e ruoli base in modalità preview locale (zero scritture su Firestore di produzione)
app.get('/api/me/access', requireAuth, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  return res.json({
    uid: req.authUser.uid,
    isSuperAdmin: req.authUser.isSuperAdmin,
    superAdminSource: req.authUser.superAdminSource,
    mode: 'preview-local',
    adminLeagueIds: [],
    leagues: []
  });
});

// Endpoint admin di lega: in locale senza Firebase Admin SDK rispondono 503 dopo verifica auth
app.all('/api/leagues/:leagueId/*splat', requireAuth, (req, res) => {
  return res.status(503).json({
    error: 'Operazione server-side di lega disponibile solo con Cloud Functions v2 collegate a Firebase Admin SDK.'
  });
});

// --- Endpoint SUPER ADMIN protetti lato server ---
app.get('/api/admin/overview', requireSuperAdmin, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  return res.json({
    ...roundAutomation.getOverview(),
    superAdminSource: req.adminUser.superAdminSource || 'uid-allowlist'
  });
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
  const overview = await roundAutomation.runOnce({
    trigger,
    actor: req.adminUser.uid || req.adminUser.email,
    forceEvaluate
  });
  return res.json(overview);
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

app.use('/assets/aistudio', express.static(path.join(__dirname, 'public', 'assets', 'aistudio'), {
  dotfiles: 'ignore',
  maxAge: '7d'
}));

app.use(express.static(__dirname, {
  dotfiles: 'ignore',
  setHeaders(res, filePath) {
    if (filePath.endsWith('.webmanifest')) {
      res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache');
    } else if (path.basename(filePath) === 'sw.js') {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    }
  }
}));

app.use((req, res) => {
  if (req.method === 'GET' && !path.extname(req.path)) {
    return res.sendFile(path.join(__dirname, 'index.html'));
  }
  return res.status(404).end();
});

app.listen(PORT, HOST, () => {
  console.log(`FICUP Fanta Futsal server running at http://${HOST}:${PORT}`);
});
