// Re-pin reviewed source changes in the newest source-transition overlay.
//
//   node tools/pin-changes.mjs           show what would change (writes nothing)
//   node tools/pin-changes.mjs --write   update the overlay and its guard hash, then run every pin check;
//                                        if any check fails, both files are restored and the run fails.
//
// The baseline is HEAD: every changed or deleted file (git diff HEAD) that is pinned gets its new size and
// sha256 in the newest overlay (the last applySourceTransition in verify-backend-targets.mjs); a deleted
// pinned file gets a reviewed removal. Files that are not pinned are left alone. The checks are the authority:
// this tool only writes what a reviewer would otherwise type by hand.
import {readFileSync, writeFileSync, existsSync, readdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {execFileSync, spawnSync} from 'node:child_process';
import assert from 'node:assert/strict';

const guard = 'apps/mini-app/tests/verify-backend-targets.mjs';
const fixtures = 'apps/mini-app/tests/fixtures/';
const write = process.argv.includes('--write');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const git = (...args) => execFileSync('git', args, {encoding: 'utf8'});

const guardSource = readFileSync(guard, 'utf8');
const calls = [...guardSource.matchAll(/^const ([A-Z0-9_]+) = '([0-9a-f]{64})';\napplySourceTransition\('([^']+)', \1, /gm)];
assert(calls.length, 'No source transition found in ' + guard);
const [, constName, pinnedHash, overlayName] = calls.at(-1);
const overlayPath = fixtures + overlayName;
const overlayRaw = readFileSync(overlayPath);
assert.equal(sha(overlayRaw), pinnedHash, 'Newest overlay does not match its guard hash; fix that first: ' + overlayPath);
const overlay = JSON.parse(overlayRaw);

// A path counts as pinned when any fixture names it; a wrong guess fails the checks below, never silently passes.
const fixtureText = readdirSync(fixtures).filter(name => name.endsWith('.json')).map(name => readFileSync(fixtures + name, 'utf8')).join('\n');
const pinned = path => fixtureText.includes(JSON.stringify(path));

const own = new Set([guard, overlayPath]);
const changes = git('diff', '--name-status', '--no-renames', 'HEAD').split('\n').filter(Boolean)
  .map(line => line.split('\t')).filter(([, path]) => !own.has(path) && pinned(path));
const files = new Map(overlay.files.map(file => [file.path, file]));
const report = [];
for (const [status, path] of changes) {
  const entry = files.get(path);
  if (status === 'D') {
    assert(!existsSync(path), 'Deleted in git but present on disk: ' + path);
    if (entry && entry.previous_sha256 === null) { files.delete(path); report.push('drop  ' + path + ' (added and removed in this overlay)'); continue; }
    const previous = entry ? entry.previous_sha256 : sha(execFileSync('git', ['show', 'HEAD:' + path]));
    files.set(path, {path, previous_sha256: previous, removed: true});
    report.push('remove ' + path);
    continue;
  }
  const bytes = readFileSync(path);
  const previous = entry ? entry.previous_sha256 : status === 'A' ? null : sha(execFileSync('git', ['show', 'HEAD:' + path]));
  files.set(path, {path, previous_sha256: previous, bytes: bytes.length, sha256: sha(bytes)});
  report.push((entry ? 'update ' : 'add    ') + path);
}
if (!report.length) { console.log('No pinned file changed since HEAD; nothing to do.'); process.exit(0); }
overlay.files = [...files.values()].sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
const nextOverlay = JSON.stringify(overlay, null, 1) + (overlayRaw.toString().endsWith('\n') ? '\n' : '');
const nextHash = sha(nextOverlay);
if (nextHash === pinnedHash) { console.log('Pins already match the working tree (' + report.length + ' pinned change(s) since HEAD); nothing to do.'); process.exit(0); }
console.log((write ? 'Re-pinning in ' : 'Would re-pin in ') + overlayName + ':\n  ' + report.join('\n  '));
console.log((write ? '' : 'Would set ') + constName + ' = ' + nextHash);
if (!write) { console.log('Dry run only. Re-run with --write to apply and check.'); process.exit(0); }

const guardNext = guardSource.replace(`const ${constName} = '${pinnedHash}';`, `const ${constName} = '${nextHash}';`);
assert.notEqual(guardNext, guardSource);
writeFileSync(overlayPath, nextOverlay);
writeFileSync(guard, guardNext);
const checks = [[guard], ['tools/generate-account-deletion-pins.mjs', '--check'], ['tools/generate-teacher-cabinet-validator.mjs', '--check']];
for (const args of checks) {
  const run = spawnSync(process.execPath, args, {encoding: 'utf8'});
  if (run.status !== 0) {
    writeFileSync(overlayPath, overlayRaw);
    writeFileSync(guard, guardSource);
    console.error('FAILED: node ' + args.join(' ') + '\n' + (run.stderr || run.stdout).split('\n').filter(line => /Error|assert|MISMATCH|STALE/.test(line)).slice(0, 5).join('\n'));
    console.error('Restored ' + overlayPath + ' and ' + guard + '. Nothing was changed.');
    process.exit(1);
  }
  console.log('ok   node ' + args.join(' '));
}
console.log('Pins updated and all pin checks pass. Review the diff, then commit.');
