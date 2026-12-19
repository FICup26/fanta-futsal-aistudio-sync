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
    reqPath.startsWith('/tests')
  ) {
    return res.status(404).end();
  }
  next();
});

app.use(express.static(__dirname, { dotfiles: 'ignore' }));

app.use((req, res) => {
  if (req.method === 'GET' && !path.extname(req.path)) {
    return res.sendFile(path.join(__dirname, 'index.html'));
  }
  return res.status(404).end();
});

app.listen(PORT, HOST, () => {
  console.log(`FICUP Fanta Futsal server running at http://${HOST}:${PORT}`);
});
