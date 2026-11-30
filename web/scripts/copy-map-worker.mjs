// MapLibre 6 loads its worker from a URL next to its own module, which Next's
// bundler doesn't emit. Copy the worker into public/ so MapCanvas can point
// setWorkerUrl at it. Runs before dev and build.
import { copyFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const entry = fileURLToPath(import.meta.resolve('maplibre-gl'));
const worker = join(dirname(entry), 'maplibre-gl-worker.mjs');
const publicDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');
mkdirSync(publicDir, { recursive: true });
copyFileSync(worker, join(publicDir, 'maplibre-gl-worker.mjs'));
