import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { needsBuild, recordBuild } from './build-state.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
if (process.argv.includes('--record')) {
  recordBuild(root);
} else if (needsBuild(root)) {
  console.log('Compiled files are missing or out of date. Building Workspace before continuing...');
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
  if (needsBuild(root)) {
    console.error(
      'Build did not produce current compiled files. Run npm run build successfully before starting Workspace.',
    );
    process.exit(1);
  }
}
