import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const root = path.resolve(__dirname, '..');

execFileSync(process.execPath, ['--check', path.join(root, 'server.mjs')], {
  stdio: 'inherit',
});

const distStories = path.join(root, 'dist', 'stories.json');
if (fs.existsSync(distStories)) {
  execFileSync('python3', [path.join(root, 'scripts', 'build-worker.py')], {
    stdio: 'inherit',
  });
} else {
  console.log(
    'Verified server.mjs. Local dist/ not present; runtime will fetch exact dist/ directly from GitHub.'
  );
}
