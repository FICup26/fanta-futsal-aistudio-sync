import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const SHARED_DIR = path.join(__dirname, 'shared');

// Singola sorgente di verità: questi file vengono copiati identici prima di ogni deploy/check
// così Cloud Functions v2 importa direttamente round-automation.js e serie-a-service.js
// senza riscrivere né duplicare manualmente la logica.
export const SHARED_FILES = [
  'round-automation.js',
  'serie-a-service.js',
  'serie-a-parser.js',
  'serie-a-snapshot-data.js',
  'catalog-players.js',
  'catalogo-serie-a-2026-27.json',
  'game-rules.js',
  'official-goals-data.js'
];

export function syncSharedModules() {
  fs.mkdirSync(SHARED_DIR, { recursive: true });
  for (const filename of SHARED_FILES) {
    const src = path.join(ROOT_DIR, filename);
    const dst = path.join(SHARED_DIR, filename);
    if (!fs.existsSync(src)) {
      throw new Error(`File condiviso mancante nella root: ${filename}`);
    }
    fs.copyFileSync(src, dst);
  }
  return SHARED_FILES.length;
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const count = syncSharedModules();
  console.log(`Sincronizzati ${count} moduli condivisi in functions/shared/`);
}
