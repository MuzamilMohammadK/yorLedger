// `npm run dev` needs the Firebase web config, but Vite reads .env.production only for builds.
// On a fresh clone, create web/.env.development.local from web/.env.production (gitignored,
// not a secret: access is controlled by firestore.rules). Existing files are never overwritten.
import { copyFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const prod = fileURLToPath(new URL('../.env.production', import.meta.url));
const dev = fileURLToPath(new URL('../.env.development.local', import.meta.url));
if (!existsSync(dev) && existsSync(prod)) {
  copyFileSync(prod, dev);
  console.log('Created web/.env.development.local from web/.env.production (live Firebase project).');
}
