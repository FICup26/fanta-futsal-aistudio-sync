import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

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
