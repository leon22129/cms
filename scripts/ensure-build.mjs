import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const required = ['dist/server/index.js', 'dist/server/scripts/setup.js', 'dist/client/index.html'];
const missing = () => required.filter((file) => !existsSync(path.join(root, file)));

if (missing().length) {
  console.log('Compiled files are missing. Building CMS before continuing...');
  const result = spawnSync('npm run build', {
    cwd: root,
    shell: true,
    stdio: 'inherit',
    windowsHide: true,
  });
  if (result.error) {
    console.error(`Could not start the build: ${result.error.message}`);
    process.exit(1);
  }
  if (result.status !== 0) process.exit(result.status || 1);
  const incomplete = missing();
  if (incomplete.length) {
    console.error(`Build did not create: ${incomplete.join(', ')}`);
    process.exit(1);
  }
}
