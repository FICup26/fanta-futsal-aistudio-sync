import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import serieASnapshot from './serie-a-snapshot-data.js';
import { createSerieAService } from './serie-a-service.js';
import { uniqueCatalogPlayers } from './catalog-players.js';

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

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';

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
    reqPath === '/metadata.json' ||
    reqPath === '/firestore.rules' ||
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
