import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

test('startup detects changed sources even when an older build and copied timestamps exist', async (t) => {
  const { needsBuild, recordBuild, requiredFiles } = await import(
    pathToFileURL(path.resolve('scripts/build-state.mjs')).href
  );
  const temporaryRoot = path.resolve('.tmp');
  mkdirSync(temporaryRoot, { recursive: true });
  const root = mkdtempSync(path.join(temporaryRoot, 'build-state-'));
  t.after(() => {
    assert.equal(path.dirname(path.resolve(root)), temporaryRoot);
    rmSync(root, { recursive: true, force: true });
  });
  for (const file of [...requiredFiles, 'src/Calendar.tsx', 'package.json']) {
    const target = path.join(root, file);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, 'original');
  }
  assert.equal(needsBuild(root), true, 'Legacy build without metadata needs refreshing');
  recordBuild(root);
  assert.equal(needsBuild(root), false, 'Unchanged builds should start immediately');
  const source = path.join(root, 'src/Calendar.tsx');
  utimesSync(source, new Date(), new Date());
  assert.equal(needsBuild(root), false, 'Timestamp-only changes should not rebuild');
  writeFileSync(source, 'week calendar');
  utimesSync(source, new Date(0), new Date(0));
  assert.equal(needsBuild(root), true, 'Copied files must be checked by content');
  recordBuild(root);
  assert.equal(needsBuild(root), false);
  unlinkSync(source);
  assert.equal(needsBuild(root), true, 'Removing source also invalidates the build');
  recordBuild(root);
  writeFileSync(path.join(root, 'package.json'), 'updated dependencies');
  assert.equal(needsBuild(root), true);
  recordBuild(root);
  unlinkSync(path.join(root, requiredFiles[0]));
  assert.equal(needsBuild(root), true, 'Missing server output must be rebuilt');
  assert.throws(() => recordBuild(root), /incomplete/);
});
