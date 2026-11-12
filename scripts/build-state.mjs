import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export const requiredFiles = [
  'dist/server/index.js',
  'dist/server/scripts/setup.js',
  'dist/client/index.html',
];
const inputs = [
  'src',
  'server',
  'shared',
  'public',
  'index.html',
  'package.json',
  'package-lock.json',
  'tsconfig.json',
  'vite.config.ts',
  'scripts/ensure-build.mjs',
  'scripts/build-state.mjs',
];
const manifest = 'dist/build-state.json';

export function sourceFingerprint(root) {
  const hash = createHash('sha256');
  function visit(relative) {
    const absolute = path.join(root, relative);
    if (!existsSync(absolute)) {
      hash.update(`missing:${relative}\0`);
      return;
    }
    // Read only project build inputs; never credentials or node_modules.
    if (statSync(absolute).isDirectory()) {
      hash.update(`directory:${relative}\0`);
      for (const child of readdirSync(absolute).sort()) visit(`${relative}/${child}`);
    } else {
      const content = readFileSync(absolute);
      hash.update(`file:${relative}:${content.length}\0`).update(content);
    }
  }
  for (const input of inputs) visit(input);
  return hash.digest('hex');
}

export function needsBuild(root) {
  if (requiredFiles.some((file) => !existsSync(path.join(root, file)))) return true;
  try {
    const saved = JSON.parse(readFileSync(path.join(root, manifest), 'utf8'));
    return saved.version !== 1 || saved.fingerprint !== sourceFingerprint(root);
  } catch {
    return true;
  }
}

export function recordBuild(root) {
  if (requiredFiles.some((file) => !existsSync(path.join(root, file)))) {
    throw new Error('Build is incomplete; cannot record its source version.');
  }
  writeFileSync(
    path.join(root, manifest),
    JSON.stringify({ version: 1, fingerprint: sourceFingerprint(root) }) + '\n',
  );
}
