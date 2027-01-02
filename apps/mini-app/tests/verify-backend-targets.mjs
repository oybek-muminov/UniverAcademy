import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, realpathSync, statSync, lstatSync } from 'node:fs';
import { posix, resolve } from 'node:path';
import { isStrictlyWithin } from './path-containment.mjs';
import { fileURLToPath } from 'node:url';

// Fixed synchronous selected-file authority; no network, override or fallback.
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const expectedPaths = [
  "api/index.mjs",
  "contracts/clerk-auth.proposal.patch.json",
  "contracts/clerk-review.openapi.json",
  "contracts/review-only.openapi.json",
  "contracts/telegram-return.openapi.json",
  "package-lock.json",
  "package.json",
  "packages/api-client/staff-openapi.json",
  "packages/api-client/staff-types.d.ts",
  "packages/api-client/student-client.ts",
  "packages/api-client/student-openapi.json",
  "packages/api-client/student-types.d.ts",
  "runtime/clerk-review-server.mjs",
  "runtime/clerk-sdk-bindings.mjs",
  "runtime/clerk-sdk-worker.mjs",
  "runtime/clerk-worker-bindings.mjs",
  "runtime/cloudflare-api.mjs",
  "runtime/cloudflare-entry.mjs",
  "runtime/cloudflare-postgres.mjs",
  "runtime/cloudflare-telegram-directory.mjs",
  "runtime/cloudflare-worker.mjs",
  "runtime/configured-server.mjs",
  "runtime/content-pilot-driver.mjs",
  "runtime/content-pilot-lab.mjs",
  "runtime/content-pilot-server.mjs",
  "runtime/local-cors.mjs",
  "runtime/local-lab.mjs",
  "runtime/local-server.mjs",
  "runtime/node-request-abort.mjs",
  "runtime/production-options.mjs",
  "runtime/ungrouped-driver.mjs",
  "runtime/ungrouped-fixture.mjs",
  "runtime/ungrouped-lab.mjs",
  "runtime/ungrouped-server.mjs",
  "runtime/vercel-node.mjs",
  "supabase/functions/univeracademy-api/attempts.ts",
  "supabase/functions/univeracademy-api/clerk-auth.ts",
  "supabase/functions/univeracademy-api/clerk-http.ts",
  "supabase/functions/univeracademy-api/clerk-provider.ts",
  "supabase/functions/univeracademy-api/configured-http.ts",
  "supabase/functions/univeracademy-api/fault.ts",
  "supabase/functions/univeracademy-api/individual-points.ts",
  "supabase/functions/univeracademy-api/membership-activity.ts",
  "supabase/functions/univeracademy-api/membership-effects.ts",
  "supabase/functions/univeracademy-api/membership-preflight.ts",
  "supabase/functions/univeracademy-api/membership-removal-http.ts",
  "supabase/functions/univeracademy-api/membership-removal.ts",
  "supabase/functions/univeracademy-api/ordinary.ts",
  "supabase/functions/univeracademy-api/pilot-provisioning.ts",
  "supabase/functions/univeracademy-api/removal-authority.ts",
  "supabase/functions/univeracademy-api/staff-content.ts",
  "supabase/functions/univeracademy-api/staff-http.ts",
  "supabase/functions/univeracademy-api/staff-json.ts",
  "supabase/functions/univeracademy-api/staff-jwt.ts",
  "supabase/functions/univeracademy-api/staff-state.ts",
  "supabase/functions/univeracademy-api/storage/attempt-rows.ts",
  "supabase/functions/univeracademy-api/storage/clerk-auth-rows.ts",
  "supabase/functions/univeracademy-api/storage/clerk-domain.ts",
  "supabase/functions/univeracademy-api/storage/membership-preflight-port.ts",
  "supabase/functions/univeracademy-api/storage/membership-protection-contract.ts",
  "supabase/functions/univeracademy-api/storage/postgres-transaction.ts",
  "supabase/functions/univeracademy-api/storage/prepared-student.ts",
  "supabase/functions/univeracademy-api/storage/session-rows.ts",
  "supabase/functions/univeracademy-api/storage/staff-access-rows.ts",
  "supabase/functions/univeracademy-api/storage/staff-first-test-rows.ts",
  "supabase/functions/univeracademy-api/storage/student-http-rows.ts",
  "supabase/functions/univeracademy-api/storage/student-identity-rows.ts",
  "supabase/functions/univeracademy-api/storage/student-scope.ts",
  "supabase/functions/univeracademy-api/storage/telegram-return-rows.ts",
  "supabase/functions/univeracademy-api/storage/transaction-pool-port.ts",
  "supabase/functions/univeracademy-api/storage/trusted-server-context.ts",
  "supabase/functions/univeracademy-api/student-http.ts",
  "supabase/functions/univeracademy-api/student-state.ts",
  "supabase/functions/univeracademy-api/student-wire.ts",
  "supabase/functions/univeracademy-api/telegram-return.ts",
  "supabase/functions/univeracademy-api/telegram.ts",
  "supabase/proposals/telegram-identity-permissions.review.sql",
  "tests/backend/http-fixture.ts",
  "tests/backend/staff-fixture.ts",
  "tests/backend/student-prepared/memory-pool.mjs",
  "tests/backend/student-prepared/profile-context.test.mjs",
  "tests/backend/student-prepared/telegram-return.test.mjs",
  "tests/backend/student-prepared/telegram-rows.test.mjs",
  "tests/backend/validator/ajv-config.cjs",
  "tests/backend/validator/base-ajv-config.cjs",
  "tests/backend/validator/tooling/package-lock.json",
  "tests/backend/validator/tooling/package.json",
  "tests/backend/validator/view-builder.cjs",
  "tests/clerk-auth/contract.test.mjs",
  "tests/clerk-auth/domain-executor-shapes.test.mjs",
  "tests/clerk-auth/domain-executor.mjs",
  "tests/clerk-auth/domain-http.test.mjs",
  "tests/clerk-auth/domain-session-rows.test.mjs",
  "tests/clerk-auth/family-context.test.mjs",
  "tests/clerk-auth/fixture.mjs",
  "tests/clerk-auth/http.test.mjs",
  "tests/clerk-auth/provider-adapter.test.mjs",
  "tests/clerk-auth/review-listener.test.mjs",
  "tests/clerk-auth/review-types.test.ts",
  "tests/clerk-auth/scoped-store.test.mjs",
  "tests/clerk-auth/sdk-binding.test.mjs",
  "tests/clerk-auth/sdk-cancel.test.mjs",
  "tests/clerk-auth/staff-parallel.test.mjs",
  "tests/clerk-auth/tcp-cancel.test.mjs",
  "tests/clerk-auth/verifier.test.mjs",
  "tests/cloudflare/api-postgres.test.mjs",
  "tests/cloudflare/clerk-worker-bindings.test.mjs",
  "tests/cloudflare/entry.test.mjs",
  "tests/cloudflare/telegram-wiring.test.mjs",
  "tests/enrollment/identity-staff.test.mjs",
  "tests/enrollment/production-client.test.mjs",
  "tests/enrollment/telegram-client.test.mjs",
  "tests/first-test/cors.test.mjs",
  "tests/first-test/executor.mjs",
  "tests/first-test/fixture.mjs",
  "tests/first-test/http.test.mjs",
  "tests/local-content-pilot.test.mjs",
  "tests/membership/preflight-adapter.test.mjs",
  "tests/membership/protection-contract.test.mjs",
  "tests/membership/protection-postgres-transaction.test.mjs",
  "tests/membership/removal-active.test.mjs",
  "tests/membership/removal-command.test.mjs",
  "tests/membership/removal-http.test.mjs",
  "tests/membership/shared-expiry-invariant.test.mjs",
  "tests/persistent-http/executor.mjs",
  "tests/persistent-http/http.test.mjs",
  "tests/storage-auth/context-protocol.test.mjs",
  "tests/storage-auth/disk-executor.mjs",
  "tests/storage-auth/staff-jwt.test.mjs",
  "tests/storage-auth/storage.test.mjs",
  "tests/vercel-node/adapter.test.mjs",
  "tests/vercel-node/pool-port.test.mjs",
  "tests/vercel-node/production-options.test.mjs",
  "tools/generate-staff-contract.py",
  "vercel.json",
  "wrangler.api.jsonc"
];
const ACTIVE_MANIFEST_SHA256 = '3fa06b7fdd5dcd8b129776a2679ccea98c3aa84807c73902eecb3e1356dc2ce8';
const expectedAssembly = {
  "format_version": 4,
  "source_repository": "oybek-muminov/UniverAcademy",
  "source_commit": "14f0b07441a80aea42d2af7877ad898cd452f50e",
  "source_tree": "1429493eceb35c0448376bb797eba768d8f8a10c",
  "application_base": {
    "repository": "oybek-muminov/UniverAcademy",
    "commit": "2443889cca3d0c496ccd4e85008bbaaacec6fe6a",
    "tree": "4d334618ff06ddd6ff89655767563c819e46d3ad",
    "parent": "3271106b24f9d61568ba1c4ea8ad53740e008411"
  },
  "backend_overlays": [
    {
      "repository": "oybek-muminov/UniverAcademy",
      "commit": "32fd4559e54f0dcbe950ad2a2f56bf5140a45798",
      "tree": "d719c1ab08bafd748113d6648da9c077c8c292b2",
      "parent": "fadf18fc9485f866d4d6cf6cdbd4440870582a68",
      "prefix": "",
      "files": [
        {
          "source_path": "supabase/functions/univeracademy-api/storage/telegram-return-rows.ts",
          "application_path": "supabase/functions/univeracademy-api/storage/telegram-return-rows.ts",
          "mode": "100644",
          "bytes": 16821,
          "sha256": "ca9e1d5c8e418cda1ff4938f969f200a66eac9fb6c1eba4188bee0e33601d5b4",
          "preimage": {
            "mode": "100644",
            "bytes": 16822,
            "sha256": "ea4ea2b69307bb9ad516aefa1cc79fda6a29ccd5afab61fef1155b5f41399897"
          }
        },
        {
          "source_path": "supabase/functions/univeracademy-api/telegram-return.ts",
          "application_path": "supabase/functions/univeracademy-api/telegram-return.ts",
          "mode": "100644",
          "bytes": 4237,
          "sha256": "91ccc1a4b1ab92ea2e116670a4b3849958f4d40994ec654efd91f47c5da492d9",
          "preimage": {
            "mode": "100644",
            "bytes": 4228,
            "sha256": "1da320be30e11ab48bc126660e76213233dfcc2adcfbe28c82eee2533fcaaa94"
          }
        }
      ]
    },
    {
      "repository": "oybek-muminov/UniverAcademy",
      "commit": "e6a930625b92c219bb38e6f9b99440474de577bd",
      "tree": "f73b108dde661ea0114a7a58c6745263e20dbe3c",
      "parent": "e960f1b2dbcb46147898c429bda17e28776dddc4",
      "prefix": "",
      "files": [
        {
          "source_path": "tests/clerk-auth/domain-executor-shapes.test.mjs",
          "application_path": "tests/clerk-auth/domain-executor-shapes.test.mjs",
          "mode": "100644",
          "bytes": 7785,
          "sha256": "26f0b443e7f32a93592477adff667614f5cf79b03d2a98252531425fbfcf7d5f",
          "preimage": null
        },
        {
          "source_path": "tests/clerk-auth/domain-executor.mjs",
          "application_path": "tests/clerk-auth/domain-executor.mjs",
          "mode": "100644",
          "bytes": 10215,
          "sha256": "770b520d4492bd947abb1a526de8658f558f9a2b072c8f1c7dd15edd6eece280",
          "preimage": {
            "mode": "100644",
            "bytes": 4815,
            "sha256": "78bf1357f8876a1d8dc59caca9ca235761d552f9f9ddacc9794bba9d5a55a757"
          }
        },
        {
          "source_path": "tests/clerk-auth/domain-session-rows.test.mjs",
          "application_path": "tests/clerk-auth/domain-session-rows.test.mjs",
          "mode": "100644",
          "bytes": 8632,
          "sha256": "b11ec668cf4fbce9407c4de77fce806a9ba93d68ce873cb780f12d4a78b8fc6f",
          "preimage": null
        },
        {
          "source_path": "tests/storage-auth/context-protocol.test.mjs",
          "application_path": "tests/storage-auth/context-protocol.test.mjs",
          "mode": "100644",
          "bytes": 12262,
          "sha256": "153ca400372cb3b8998c843ac2c2818d1700305593247a18c80d06fee6149308",
          "preimage": null
        },
        {
          "source_path": "tests/storage-auth/disk-executor.mjs",
          "application_path": "tests/storage-auth/disk-executor.mjs",
          "mode": "100644",
          "bytes": 13769,
          "sha256": "41819bd47eb04b68d4a141f7c1d07f01b190b9aab02114bf26dadb7053120c56",
          "preimage": {
            "mode": "100644",
            "bytes": 7084,
            "sha256": "4103509484ffcbd1f04b4924e9e99380ce60e206ae60de6c955f49657e8f8690"
          }
        }
      ]
    },
    {
      "repository": "oybek-muminov/UniverAcademy",
      "commit": "14f0b07441a80aea42d2af7877ad898cd452f50e",
      "tree": "1429493eceb35c0448376bb797eba768d8f8a10c",
      "parent": "e6a930625b92c219bb38e6f9b99440474de577bd",
      "prefix": "",
      "files": [
        {
          "source_path": "tests/storage-auth/context-protocol.test.mjs",
          "application_path": "tests/storage-auth/context-protocol.test.mjs",
          "mode": "100644",
          "bytes": 21954,
          "sha256": "aa8dddf8459f5b15a7f15bac4f94e03449692e58365811ef59c0f79b38550c31",
          "preimage": {
            "mode": "100644",
            "bytes": 12262,
            "sha256": "153ca400372cb3b8998c843ac2c2818d1700305593247a18c80d06fee6149308"
          }
        },
        {
          "source_path": "tests/storage-auth/disk-executor.mjs",
          "application_path": "tests/storage-auth/disk-executor.mjs",
          "mode": "100644",
          "bytes": 14861,
          "sha256": "d875277371372ac7e7de39f1857bbe44c9822cabdc3a5f063011c2ff9663d519",
          "preimage": {
            "mode": "100644",
            "bytes": 13769,
            "sha256": "41819bd47eb04b68d4a141f7c1d07f01b190b9aab02114bf26dadb7053120c56"
          }
        }
      ]
    }
  ],
  "content_overlays": [
    {
      "path": "tests/membership/protection-postgres-transaction.test.mjs",
      "base_commit": "9bca9654134b37004b5b4693176c7d3df86ec10d",
      "preimage": {
        "mode": "100644",
        "bytes": 33274,
        "sha256": "49db7421e71cd71966bbf1bd24e952539b8f5062f0621fd349db38f22eca6beb"
      },
      "result": {
        "mode": "100644",
        "bytes": 34385,
        "sha256": "1d7205d9f0ce90e7f75030a7fa8049b314e3c951cec970f27dafcaffb60ac4a8"
      },
      "patch_sha256": "ca7307938648e18064802b416bf014f2c65a2991ff6567b03540cd9c2bed06ca"
    },
    {
      "path": "tests/clerk-auth/review-listener.test.mjs",
      "base_commit": "9bca9654134b37004b5b4693176c7d3df86ec10d",
      "preimage": {
        "mode": "100644",
        "bytes": 11200,
        "sha256": "f78c5b7f2994369043757366cb3a0218174ed7fa52f632dc0c89e7e8a53a6cdb"
      },
      "result": {
        "mode": "100644",
        "bytes": 11661,
        "sha256": "095432668b0a0cac2b6e31df574e9da0ddb490a79f9ebbc3dc1bbff8e2a44c78"
      },
      "patch_sha256": "fb391668230d4f32f57806ee6f7d6273e4cb0d5864a1d7eb6da6223347a9d6de"
    }
  ],
  "layout": "main-root",
  "selection_policy": "Selected Backend/client inputs only: clean111 retained plus exact Backend37 and canonical client inputs; owner copies checked by parity. Inactive review SQL is provenance only. Mini source/guard integrity is proved by a separate exact whole-tree delta, not an invented assembled Git identity. Older manifests remain opaque historical fixtures, never fallback authorities. Ordered accepted fixture-only publications e6a930 then14f0b074 replace two executors and add three strict tests; final two replacements are explicit, never runtime-policy changes. Reviewed content delta over9bca965: one test-only patch; preimage/patch replay is proven independently, while this guard checks exact metadata and final bytes. No result commit/tree is claimed. Second reviewed test-only delta: listener asserts the canonical contract while preserving the historical exchange snapshot checks.",
  "target_count": 136,
  "target_bytes": 2857629
};
const runtimeRaw = readFileSync(new URL('./fixtures/backend-final-content-9bca9654-manifest.json', import.meta.url));
assert.equal(sha256(runtimeRaw), ACTIVE_MANIFEST_SHA256, 'RUNTIME_MANIFEST_MISMATCH');
const runtime = JSON.parse(runtimeRaw);
assert(runtime && typeof runtime === 'object' && !Array.isArray(runtime), 'RUNTIME_MANIFEST_SHAPE_MISMATCH');
assert.deepEqual(Object.keys(runtime), [...Object.keys(expectedAssembly), 'files'], 'RUNTIME_MANIFEST_SHAPE_MISMATCH');
for (const key of Object.keys(expectedAssembly).filter(key => !['backend_overlays', 'content_overlays'].includes(key)))
  assert.deepEqual(runtime[key], expectedAssembly[key], 'ASSEMBLY_METADATA_MISMATCH: ' + key);
function canonicalPath(path) {
  return typeof path === 'string' && /^[A-Za-z0-9_./-]+$/.test(path) && !posix.isAbsolute(path)
    && posix.normalize(path) === path && path !== '.'
    && !path.split('/').some(part => part === '.' || part === '..' || part === '');
}
const mapped = new Map();
// Only these two accepted final-layer replacements may overlap prior layers.
const expectedReplacements = new Set(['backend_overlays[2]:tests/storage-auth/context-protocol.test.mjs', 'backend_overlays[2]:tests/storage-auth/disk-executor.mjs']);
const replacements = new Set();
assert(Array.isArray(runtime.backend_overlays) && runtime.backend_overlays.length === expectedAssembly.backend_overlays.length,
  'ASSEMBLY_METADATA_MISMATCH: backend_overlays');
for (const [index, layer] of runtime.backend_overlays.entries()) {
  const expected = expectedAssembly.backend_overlays[index], label = 'backend_overlays[' + index + ']';
  assert(layer && typeof layer === 'object' && !Array.isArray(layer), 'ASSEMBLY_LAYER_SHAPE_MISMATCH: ' + label);
  assert.deepEqual(Object.keys(layer), Object.keys(expected), 'ASSEMBLY_LAYER_SHAPE_MISMATCH: ' + label);
  for (const key of ['repository', 'commit', 'tree', 'parent', 'prefix'])
    assert.equal(layer[key], expected[key], 'ASSEMBLY_METADATA_MISMATCH: ' + label + '.' + key);
  assert(Array.isArray(layer.files) && layer.files.length === expected.files.length, 'ASSEMBLY_MAPPING_COUNT_MISMATCH: ' + label);
  const sources = new Set(), destinations = new Set();
  for (const file of layer.files) {
    assert(file && typeof file === 'object' && !Array.isArray(file), 'ASSEMBLY_MAPPING_SHAPE_MISMATCH: ' + label);
    assert.deepEqual(Object.keys(file), ['source_path', 'application_path', 'mode', 'bytes', 'sha256', 'preimage'],
      'ASSEMBLY_MAPPING_SHAPE_MISMATCH: ' + label);
    assert(canonicalPath(file.source_path) && canonicalPath(file.application_path)
      && file.source_path === layer.prefix + file.application_path, 'ASSEMBLY_MAPPING_PATH_MISMATCH: ' + label);
    assert(!sources.has(file.source_path) && !destinations.has(file.application_path), 'ASSEMBLY_MAPPING_DUPLICATE: ' + label);
    sources.add(file.source_path); destinations.add(file.application_path);
    assert.equal(file.mode, '100644', 'ASSEMBLY_MAPPING_MODE_MISMATCH: ' + label);
    assert(Number.isSafeInteger(file.bytes) && file.bytes >= 0 && typeof file.sha256 === 'string'
      && /^[a-f0-9]{64}$/.test(file.sha256), 'ASSEMBLY_MAPPING_DIGEST_SHAPE_MISMATCH: ' + label);
    const approved = expected.files.find(row => row.application_path === file.application_path);
    assert(approved, 'ASSEMBLY_UNEXPECTED_COLLISION: ' + label);
    assert.deepEqual(file.preimage, approved.preimage, 'ASSEMBLY_PREIMAGE_MISMATCH: ' + label);
    const previous = mapped.get(file.application_path);
    if (previous) {
      const key = label + ':' + file.application_path;
      assert(expectedReplacements.has(key), 'ASSEMBLY_UNEXPECTED_COLLISION: ' + label);
      assert.deepEqual(file.preimage, { mode: previous.mode, bytes: previous.bytes, sha256: previous.sha256 }, 'ASSEMBLY_PREIMAGE_MISMATCH: ' + label);
      replacements.add(key);
    }
    mapped.set(file.application_path, file);
  }
  assert.deepEqual(layer.files, expected.files, 'ASSEMBLY_MAPPING_MISMATCH: ' + label);
}
assert.deepEqual([...replacements].sort(), [...expectedReplacements].sort(), 'ASSEMBLY_REPLACEMENT_SET_MISMATCH');
assert(Array.isArray(runtime.files) && runtime.files.length === expectedPaths.length, 'RUNTIME_TARGET_COUNT_MISMATCH');
for (const file of runtime.files) {
  assert(file && typeof file === 'object' && !Array.isArray(file), 'RUNTIME_TARGET_SHAPE_MISMATCH');
  assert.deepEqual(Object.keys(file), ['path', 'bytes', 'sha256'], 'RUNTIME_TARGET_SHAPE_MISMATCH');
  assert(canonicalPath(file.path), 'RUNTIME_TARGET_PATH_MISMATCH');
  assert(Number.isSafeInteger(file.bytes) && file.bytes >= 0, 'RUNTIME_TARGET_SIZE_SHAPE_MISMATCH');
  assert(typeof file.sha256 === 'string' && /^[a-f0-9]{64}$/.test(file.sha256), 'RUNTIME_TARGET_HASH_SHAPE_MISMATCH');
}
const paths = runtime.files.map(file => file.path);
assert.equal(new Set(paths).size, expectedPaths.length, 'RUNTIME_TARGET_DUPLICATE');
assert.deepEqual(paths, [...paths].sort(), 'RUNTIME_TARGET_ORDER_MISMATCH');
assert.deepEqual(paths, expectedPaths, 'RUNTIME_TARGET_SET_MISMATCH');
assert.equal(runtime.files.reduce((sum, file) => sum + file.bytes, 0), expectedAssembly.target_bytes, 'RUNTIME_TARGET_BYTES_MISMATCH');
for (const [path, mapping] of mapped) {
  const target = runtime.files.find(file => file.path === path);
  assert(target && target.bytes === mapping.bytes && target.sha256 === mapping.sha256, 'ASSEMBLY_FINAL_TARGET_MISMATCH: ' + path);
}
// This validates fixed content metadata/final bytes, never fetches or applies a patch.
// Preimage and zero-fuzz patch replay are independent reconstruction evidence.
assert(Array.isArray(runtime.content_overlays) && runtime.content_overlays.length === 2, 'CONTENT_OVERLAY_COUNT_MISMATCH');
for (let index = 0; index < 2; index++) {
const content = runtime.content_overlays[index], expectedContent = expectedAssembly.content_overlays[index];
assert(content && typeof content === 'object' && !Array.isArray(content), 'CONTENT_OVERLAY_SHAPE_MISMATCH');
assert.deepEqual(Object.keys(content), Object.keys(expectedContent), 'CONTENT_OVERLAY_SHAPE_MISMATCH');
assert(canonicalPath(content.path) && content.path === expectedContent.path, 'CONTENT_OVERLAY_PATH_MISMATCH');
assert.equal(content.base_commit, expectedContent.base_commit, 'CONTENT_OVERLAY_BASE_MISMATCH');
for (const part of ['preimage', 'result']) {
  const item = content[part], pin = expectedContent[part];
  assert(item && typeof item === 'object' && !Array.isArray(item), 'CONTENT_OVERLAY_SHAPE_MISMATCH');
  assert.deepEqual(Object.keys(item), ['mode', 'bytes', 'sha256'], 'CONTENT_OVERLAY_SHAPE_MISMATCH');
  assert.equal(item.mode, pin.mode, 'CONTENT_OVERLAY_MODE_MISMATCH');
  assert.deepEqual(item, pin, 'CONTENT_OVERLAY_' + part.toUpperCase() + '_MISMATCH');
}
assert.equal(content.patch_sha256, expectedContent.patch_sha256, 'CONTENT_OVERLAY_PATCH_MISMATCH');
const contentTarget = runtime.files.find(file => file.path === content.path);
assert(contentTarget && contentTarget.bytes === content.result.bytes && contentTarget.sha256 === content.result.sha256,
  'CONTENT_OVERLAY_TARGET_MISMATCH');
}
// Exact Backend correction provenance, not a claim about an assembled Git tree.
export const BACKEND_SOURCE_COMMIT = runtime.source_commit;
const repo = realpathSync(fileURLToPath(new URL('../../../', import.meta.url)));
function readTarget(path) {
  const target = resolve(repo, path);
  assert(isStrictlyWithin(repo, realpathSync(target)),
    `BACKEND_TARGET_PATH_ESCAPE: ${path}`);
  assert(statSync(target).isFile(), `BACKEND_TARGET_NOT_FILE: ${path}`);
  return readFileSync(target);
}
const historicalAttemptsRaw = readTarget('apps/mini-app/tests/fixtures/attempts-8a750ee.ts.txt');
assert.equal(historicalAttemptsRaw.length, 9616, 'HISTORICAL_ATTEMPTS_FIXTURE_MISMATCH');
assert.equal(sha256(historicalAttemptsRaw), 'b4bc54e39fef6799b6ff83a4be3c474471afd2e4c76e888767e999064a4d9e20',
  'HISTORICAL_ATTEMPTS_FIXTURE_MISMATCH');
// Preserve the historical authority. This reviewed extension records both its
// old pin and the actual main preimage; it never applies a historical patch.
const CURRENT_RUNTIME_OVERLAY_SHA256 = 'b74bc8cd91daf50660d41b748e605a3e538c746662986bf747072e1151026f92';
const currentRuntimeRaw = readTarget('apps/mini-app/tests/fixtures/backend-clerk-runtime-overlay-20261116.json');
assert.equal(sha256(currentRuntimeRaw), CURRENT_RUNTIME_OVERLAY_SHA256, 'CURRENT_RUNTIME_OVERLAY_MISMATCH');
const currentRuntime = JSON.parse(currentRuntimeRaw);
assert.deepEqual(Object.keys(currentRuntime), ['format_version', 'base_manifest_sha256', 'application_base_commit', 'source_commit', 'files'], 'CURRENT_RUNTIME_OVERLAY_SHAPE_MISMATCH');
assert.equal(currentRuntime.format_version, 1, 'CURRENT_RUNTIME_OVERLAY_VERSION_MISMATCH');
assert.equal(currentRuntime.base_manifest_sha256, ACTIVE_MANIFEST_SHA256, 'CURRENT_RUNTIME_OVERLAY_BASE_MISMATCH');
assert.equal(currentRuntime.application_base_commit, 'e2d310b6a640c858f6f3432c8fad7db8fee3a719', 'CURRENT_RUNTIME_OVERLAY_MAIN_MISMATCH');
assert.equal(currentRuntime.source_commit, 'b1a0481b73864ee6fca5f28cb82cb08d39d0f628', 'CURRENT_RUNTIME_OVERLAY_SOURCE_MISMATCH');
const currentRuntimePaths = [
  'runtime/clerk-worker-bindings.mjs',
  'runtime/cloudflare-api.mjs',
  'runtime/cloudflare-entry.mjs',
  'runtime/cloudflare-postgres.mjs',
  'runtime/cloudflare-telegram-directory.mjs',
  'runtime/hyperdrive-connection-string.mjs',
  'tests/cloudflare/api-postgres.test.mjs',
  'tests/cloudflare/clerk-worker-bindings.test.mjs',
  'tests/cloudflare/entry.test.mjs',
  'tests/cloudflare/telegram-wiring.test.mjs'
];
assert(Array.isArray(currentRuntime.files), 'CURRENT_RUNTIME_OVERLAY_SHAPE_MISMATCH');
assert.deepEqual(currentRuntime.files.map(file => file.path), currentRuntimePaths, 'CURRENT_RUNTIME_OVERLAY_PATH_SET_MISMATCH');
const selected = new Map(runtime.files.map(file => [file.path, file]));
for (const file of currentRuntime.files) {
  assert.deepEqual(Object.keys(file), ['path', 'mode', 'historical_preimage', 'preimage', 'result'], 'CURRENT_RUNTIME_OVERLAY_SHAPE_MISMATCH');
  assert(canonicalPath(file.path), 'CURRENT_RUNTIME_OVERLAY_PATH_MISMATCH');
  assert.equal(file.mode, '100644', 'CURRENT_RUNTIME_OVERLAY_MODE_MISMATCH');
  assert.deepEqual(file.historical_preimage, selected.get(file.path) ?? null, 'CURRENT_RUNTIME_OVERLAY_HISTORY_MISMATCH: ' + file.path);
  const mainPreimage = file.path === 'runtime/cloudflare-telegram-directory.mjs'
    ? { path: file.path, bytes: 5689, sha256: '4541bf6ab3b185defd8042c4cac620b52ae83172f8f64710fac7bc08ddd6df5e' }
    : file.historical_preimage;
  assert.deepEqual(file.preimage, mainPreimage, 'CURRENT_RUNTIME_OVERLAY_PREIMAGE_MISMATCH: ' + file.path);
  assert.deepEqual(Object.keys(file.result), ['path', 'bytes', 'sha256'], 'CURRENT_RUNTIME_OVERLAY_RESULT_SHAPE_MISMATCH');
  assert.equal(file.result.path, file.path, 'CURRENT_RUNTIME_OVERLAY_RESULT_PATH_MISMATCH');
  assert(Number.isSafeInteger(file.result.bytes) && file.result.bytes >= 0, 'CURRENT_RUNTIME_OVERLAY_RESULT_SIZE_MISMATCH');
  assert(typeof file.result.sha256 === 'string' && /^[a-f0-9]{64}$/.test(file.result.sha256), 'CURRENT_RUNTIME_OVERLAY_RESULT_HASH_MISMATCH');
  selected.set(file.path, file.result);
}
assert.equal(selected.size, runtime.files.length + 1, 'CURRENT_RUNTIME_TARGET_COUNT_MISMATCH');
// Reviewed production Workers compatibility correction, source commit
// 47ffc1f34c5c965be3c23d188f900a2c78a2ba8c. Historical manifests stay immutable.
const requestCompatibility = [
  {
    "path": "runtime/vercel-node.mjs",
    "preimage": {
      "path": "runtime/vercel-node.mjs",
      "bytes": 4161,
      "sha256": "eb95ef50e999b44403f20fa2bdd51923443f1ef6038f60c7588bda1820537171"
    },
    "result": {
      "path": "runtime/vercel-node.mjs",
      "bytes": 4325,
      "sha256": "102eee2fa25f2e8ae76b3c106325bbbcfb2a17c9132aae56cad3eb8c8e8f09e5"
    }
  },
  {
    "path": "supabase/functions/univeracademy-api/clerk-provider.ts",
    "preimage": {
      "path": "supabase/functions/univeracademy-api/clerk-provider.ts",
      "bytes": 10205,
      "sha256": "e14fd79fa83a5a874ef2d6c338cb210bbd44e9ca1b5bc8024f40933c4a8ee20a"
    },
    "result": {
      "path": "supabase/functions/univeracademy-api/clerk-provider.ts",
      "bytes": 10364,
      "sha256": "3fdf646c74429f75f40c20c66805055227860643ba09d5501f9825b8eb769bd4"
    }
  },
  {
    "path": "tests/clerk-auth/provider-adapter.test.mjs",
    "preimage": {
      "path": "tests/clerk-auth/provider-adapter.test.mjs",
      "bytes": 22068,
      "sha256": "4d65fc4d972aa82ed85f86dcf6392eba3e67243399e792e538a53f54cf4a30ea"
    },
    "result": {
      "path": "tests/clerk-auth/provider-adapter.test.mjs",
      "bytes": 22379,
      "sha256": "3877fa15c70e5288c22477f443492e3c099ecfc840e1fbfa5222650e0138a11b"
    }
  }
];
for (const file of requestCompatibility) {
  assert.deepEqual(selected.get(file.path), file.preimage, 'REQUEST_COMPATIBILITY_PREIMAGE_MISMATCH');
  selected.set(file.path, file.result);
}
// Static verifier diagnostics only; base adfd4ab, public authorization results unchanged.
const verifierDiagnostic = {"path": "supabase/functions/univeracademy-api/clerk-auth.ts", "preimage": {"path": "supabase/functions/univeracademy-api/clerk-auth.ts", "bytes": 6833, "sha256": "092ba3179c74b6c96d96d28bc215dc44bca2f5e11026b22598bd82819b4bc527"}, "result": {"path": "supabase/functions/univeracademy-api/clerk-auth.ts", "bytes": 9223, "sha256": "32d302c953ea183b7327c10c2d172ca04c775f33179def1f8917e13741db3469"}};
assert.deepEqual(selected.get(verifierDiagnostic.path), verifierDiagnostic.preimage, "VERIFIER_DIAGNOSTIC_PREIMAGE_MISMATCH");
selected.set(verifierDiagnostic.path, verifierDiagnostic.result);
// Missing-jti v2 replay compatibility; exact preimages from d769d89.
const signedInputReplayCompatibility = [
  {
    "path": "supabase/functions/univeracademy-api/clerk-auth.ts",
    "preimage": {
      "path": "supabase/functions/univeracademy-api/clerk-auth.ts",
      "bytes": 9223,
      "sha256": "32d302c953ea183b7327c10c2d172ca04c775f33179def1f8917e13741db3469"
    },
    "result": {
      "path": "supabase/functions/univeracademy-api/clerk-auth.ts",
      "bytes": 10429,
      "sha256": "d4094c6ac1081ee6054a630419b412ebc8c042946a56bf816ad5b8fb34df7815"
    }
  },
  {
    "path": "supabase/functions/univeracademy-api/clerk-http.ts",
    "preimage": {
      "path": "supabase/functions/univeracademy-api/clerk-http.ts",
      "bytes": 17702,
      "sha256": "bb8aff00ce0b6967351c3f6c41245add4db7215d970699d4c983db1dc0185024"
    },
    "result": {
      "path": "supabase/functions/univeracademy-api/clerk-http.ts",
      "bytes": 17675,
      "sha256": "51b9949081969232ece555fbdf225ad51e83673aa0e658e0af708965954b2238"
    }
  },
  {
    "path": "supabase/functions/univeracademy-api/storage/clerk-auth-rows.ts",
    "preimage": {
      "path": "supabase/functions/univeracademy-api/storage/clerk-auth-rows.ts",
      "bytes": 27800,
      "sha256": "3c7e160bf776791d294e2aa7a639cff6817d2f9a094d401b8f66679fddbf4a98"
    },
    "result": {
      "path": "supabase/functions/univeracademy-api/storage/clerk-auth-rows.ts",
      "bytes": 27773,
      "sha256": "1ac8f769434f35b792f84c674c7635f551b660aa427b79152d6a8f733261b95e"
    }
  },
  {
    "path": "tests/backend/student-prepared/telegram-rows.test.mjs",
    "preimage": {
      "path": "tests/backend/student-prepared/telegram-rows.test.mjs",
      "bytes": 40057,
      "sha256": "7e026a22434fa559dcd6801bb4507f844f99cfb4658c6c7f89e4513b7bdfe09a"
    },
    "result": {
      "path": "tests/backend/student-prepared/telegram-rows.test.mjs",
      "bytes": 41749,
      "sha256": "1f1fe2a04ef2607a571537237ed887247bc35af0194222ddc86058c5a0723848"
    }
  },
  {
    "path": "tests/clerk-auth/domain-http.test.mjs",
    "preimage": {
      "path": "tests/clerk-auth/domain-http.test.mjs",
      "bytes": 13849,
      "sha256": "24b8aef28ab138f65fecde222945ad8769635555c64925aeac16bf8886a18678"
    },
    "result": {
      "path": "tests/clerk-auth/domain-http.test.mjs",
      "bytes": 14391,
      "sha256": "039d06bebc6642148bf83cc699a9e832fbbe6b613c20a6ead8832afbee870411"
    }
  }
];
for (const file of signedInputReplayCompatibility) {
  assert.deepEqual(selected.get(file.path), file.preimage, "SIGNED_INPUT_REPLAY_PREIMAGE_MISMATCH");
  selected.set(file.path, file.result);
}
// Bounded database failure diagnostics; historical source metadata remains immutable.
const databaseDiagnostic = {
  "path": "runtime/cloudflare-postgres.mjs",
  "preimage": {
    "path": "runtime/cloudflare-postgres.mjs",
    "bytes": 4215,
    "sha256": "da9626dd8ee00270b7861205b0f2dc15e9656b7c2b2aafe44491f5f6991506be"
  },
  "result": {
    "path": "runtime/cloudflare-postgres.mjs",
    "bytes": 5149,
    "sha256": "2fb78b3e9640b8be40db99b8a27ec5f4c06f14962dc52c99feb19529b71ee75c"
  }
};
assert.deepEqual(selected.get(databaseDiagnostic.path), databaseDiagnostic.preimage, "DATABASE_DIAGNOSTIC_PREIMAGE_MISMATCH");
selected.set(databaseDiagnostic.path, databaseDiagnostic.result);
// Reviewed unknown-route classification; no known operation is activated.
const routeClassification = [
  {
    "path": "tests/cloudflare/telegram-wiring.test.mjs",
    "preimage": {
      "path": "tests/cloudflare/telegram-wiring.test.mjs",
      "bytes": 20847,
      "sha256": "cefd57f5fc61bf1ae07cc3db8c956caa45c2aad01dc15752d6f3a8d043ec32a8"
    },
    "result": {
      "path": "tests/cloudflare/telegram-wiring.test.mjs",
      "bytes": 20875,
      "sha256": "7b7a6c100d71a0b0ecf73134945e9678483fe9249a581d99b61f0f430b22d63f"
    }
  },
  {
    "path": "runtime/cloudflare-entry.mjs",
    "preimage": {
      "path": "runtime/cloudflare-entry.mjs",
      "bytes": 6961,
      "sha256": "67fc2e604657951880224bac6a93f412fd2d4bec56c69ba7055c2dacf7be873d"
    },
    "result": {
      "path": "runtime/cloudflare-entry.mjs",
      "bytes": 7092,
      "sha256": "ad26bb5441020ff2ee599d56bf10d687f63538c5ee4171174f650c8c608f3ea7"
    }
  },
  {
    "path": "tests/cloudflare/entry.test.mjs",
    "preimage": {
      "path": "tests/cloudflare/entry.test.mjs",
      "bytes": 21068,
      "sha256": "211c5757f0ec2c9e1d7ea5f31b91061e93ca4573518cec9bdf687ddb6889ca85"
    },
    "result": {
      "path": "tests/cloudflare/entry.test.mjs",
      "bytes": 21187,
      "sha256": "438bf18423705e206886249b9d3190ba085c4c0456e1452ef2ab73666d8818d7"
    }
  }
];
for (const file of routeClassification) {
  assert.deepEqual(selected.get(file.path),file.preimage,"ROUTE_CLASSIFICATION_PREIMAGE_MISMATCH");
  selected.set(file.path,file.result);
}
const routeInventory = {"path": "runtime/contract-paths.mjs", "bytes": 951, "sha256": "d962f6460b39529e2ff2b8b4a630e51d5e747a43811284fa581e6038ddfb0582"};
assert(!selected.has(routeInventory.path),"ROUTE_INVENTORY_COLLISION");
selected.set(routeInventory.path,routeInventory);
// Liveness-only health; no private dependency readiness claim.
const livenessOnly = [
  {
    "path": "runtime/cloudflare-entry.mjs",
    "preimage": {
      "path": "runtime/cloudflare-entry.mjs",
      "bytes": 7092,
      "sha256": "ad26bb5441020ff2ee599d56bf10d687f63538c5ee4171174f650c8c608f3ea7"
    },
    "result": {
      "path": "runtime/cloudflare-entry.mjs",
      "bytes": 7403,
      "sha256": "86fc848067651db8a0ef2aa73a63202b6e61692aad44b3e78efa73681d720a1d"
    }
  },
  {
    "path": "tests/cloudflare/entry.test.mjs",
    "preimage": {
      "path": "tests/cloudflare/entry.test.mjs",
      "bytes": 21187,
      "sha256": "438bf18423705e206886249b9d3190ba085c4c0456e1452ef2ab73666d8818d7"
    },
    "result": {
      "path": "tests/cloudflare/entry.test.mjs",
      "bytes": 22092,
      "sha256": "4d1f2b21c48b83e1aa66ff17b5ce63229a058026618348a13f87c2799cc4d499"
    }
  }
];
for (const file of livenessOnly) {
  assert.deepEqual(selected.get(file.path),file.preimage,"LIVENESS_PREIMAGE_MISMATCH");
  selected.set(file.path,file.result);
}
// New local deletion review overlay; historic manifests stay byte-identical.
const ACCOUNT_DELETION_OVERLAY_SHA256 = 'fd76eb95530eecf37568c804cd37614e7bf08cafd9de8578b6b7bd1d614a0c8a';
const deletionRaw=readTarget('apps/mini-app/tests/fixtures/backend-account-deletion-review-manifest.json');
assert.equal(sha256(deletionRaw),ACCOUNT_DELETION_OVERLAY_SHA256,'ACCOUNT_DELETION_OVERLAY_MISMATCH');
const deletion=JSON.parse(deletionRaw);
assert.deepEqual(Object.keys(deletion),['format_version','base_commit','status','files'],'ACCOUNT_DELETION_OVERLAY_SHAPE');
assert.equal(deletion.format_version,1);assert.equal(deletion.base_commit,'3d4afd1a55918775eb3cbd2da7a004e19d37a6b8');
assert.equal(deletion.status,'local-review-only-not-deployed');
// UI/package files were outside historical backend selection. Explicit main-base
// preimages prevent mislabelling existing source as new files.
const deletionUnselectedBase=new Map([["apps/mini-app/src/main.tsx",{"path":"apps/mini-app/src/main.tsx","bytes":1389,"sha256":"89ac1460094946e542b3180d284de0171897b88736df452fabae44d06169ecd7"}],["apps/mini-app/package.json",{"path":"apps/mini-app/package.json","bytes":2157,"sha256":"f0b7bcb55d77cf18e7c4dfbc8ba0a21e5fe3d730ec22e6aa8fdcbcaf78c459d4"}],["apps/mini-app/package-lock.json",{"path":"apps/mini-app/package-lock.json","bytes":42432,"sha256":"e0d11ceeccc2325066fa02d61e7b6ecffde79f7e675b0080facc4675f87bf059"}],["apps/mini-app/src/clerk-prebuilt-entry.tsx",{"path":"apps/mini-app/src/clerk-prebuilt-entry.tsx","bytes":4585,"sha256":"ceefb5b9cb50510c59e412c845d3d41cc9e075a74d411df9b8e248353937747b"}],["apps/mini-app/src/common-production-runtime.ts",{"path":"apps/mini-app/src/common-production-runtime.ts","bytes":4845,"sha256":"18c63a91f65eda34f7ac0542af5b852a1fb4c1f80dd69f7fb55fdb3c0b97c48b"}],["apps/mini-app/src/owner-port.ts",{"path":"apps/mini-app/src/owner-port.ts","bytes":9765,"sha256":"886b331e0a4602d2a4fb1589556e879cc6a0d7e3f87a6650fb7e321e080f5d1a"}],["apps/mini-app/src/production-connection.ts",{"path":"apps/mini-app/src/production-connection.ts","bytes":2459,"sha256":"fae2470b79995be98e4ed96ac5457a2dd141466127d559bf8a96e0780f378265"}],["apps/mini-app/src/student-app.tsx",{"path":"apps/mini-app/src/student-app.tsx","bytes":16118,"sha256":"25b833df7e1ac277ff5a712e20dc61b731d0e4c21f637da403daf7c534dbdd08"}],["apps/mini-app/src/clerk-app-session.ts",{"path":"apps/mini-app/src/clerk-app-session.ts","bytes":3375,"sha256":"60cd7c19c8f78730d42554d1bb1ac13259e6a1b73abb54d7a509b56ddb92fcce"}]]);
const deletionSeen=new Set();
for(const file of deletion.files){
 assert.deepEqual(Object.keys(file),['path','preimage','result']);
 assert(canonicalPath(file.path)&&!deletionSeen.has(file.path),'ACCOUNT_DELETION_PATH_INVALID');deletionSeen.add(file.path);
 assert.deepEqual(file.preimage,selected.get(file.path)??deletionUnselectedBase.get(file.path)??null,'ACCOUNT_DELETION_PREIMAGE_MISMATCH: '+file.path);
 assert.deepEqual(Object.keys(file.result),['path','bytes','sha256']);assert.equal(file.result.path,file.path);
 assert(Number.isSafeInteger(file.result.bytes)&&file.result.bytes>=0&&/^[a-f0-9]{64}$/.test(file.result.sha256));
 selected.set(file.path,file.result);
}
// Pin the renamed profile contract without rewriting any earlier release manifest.
// A null previous hash means this path was outside the earlier guard's scope.
const BRAND_OVERLAY_SHA256 = '7e0a77d9b17aa9effcda013bd1692d99b251669bde82c0231eda91dd208a7944';
const brandRaw = readTarget('apps/mini-app/tests/fixtures/univeracademy-id-overlay.json');
assert.equal(sha256(brandRaw), BRAND_OVERLAY_SHA256, 'BRAND_OVERLAY_MISMATCH');
const brand = JSON.parse(brandRaw);
assert.equal(brand.base_commit, 'd62adb0f090b3e964450163d6607387c248d56bc');
for (const file of brand.files) {
  assert(canonicalPath(file.path), 'BRAND_TARGET_PATH_INVALID');
  assert.equal(selected.get(file.path)?.sha256 ?? null, file.previous_sha256,
    'BRAND_PREIMAGE_MISMATCH: ' + file.path);
  selected.set(file.path, { path: file.path, bytes: file.bytes, sha256: file.sha256 });
}
// Preserve each historical selected digest, then verify the staging candidate bytes.
const STAGING_OVERLAY_SHA256 = '68b0bd4a828aeede2f211ed45fb2fafeb645197ae2ba9278280b583b4cdbf7a6';
const REGISTRATION_OVERLAY_SHA256 = '4a71790fcf1f584065ccadcee06452edc2ca67ad3179f02f6a541ac93d34ef09';
const PROFILE_RELEASE_OVERLAY_SHA256 = '8b875d66e42c0705192d6836c9e52570bf27143f941e7a7aa01d3efd0de9a249';
const LIVE_OVERLAY_SHA256 = '876c8c64421b09ad35f0ffefbc79bbca24184029fd499a922836997e5783e514';
const WORKER_CABINET_OVERLAY_SHA256 = '93a1026783863c936bbead931882058c0bf38bce6eead570169e777c38fa3721';
const TEACHER_ENTRY_OVERLAY_SHA256 = '0b09b9dd830c42e2e367565c9b4056b726719af54c879e1ccb91917c61fb36bc';
const TEACHER_GROUP_CREATION_SHA256 = '0bf8010354596c2a3dd9417c5c467ee00dd028f8fee8dcf1f12e178dcb6ff736';
const TEACHER_DRAFT_EDIT_SHA256 = '269c2c358d1fed1736bd479635e7c6693c7fd2b0c18b29325bee91216479f27b';
const TEACHER_TEST_SCHEDULE_SHA256 = 'd40126f2dd01e308b85080e9b14fb03d88bc6d43d6dc18f5dccde8c1dd3d29d8';
const PLATFORM_PERFORMANCE_SHA256 = '1621fe2f014a76c57d014f64c1ddfbc2393491ea3a33ddc2ff18ad9b1f378f55';
const STAFF_BROWSER_ENTRY_SHA256 = '45e17d9796bab5e88bcc42aa417ed01a51ead9129049694f78d8e1875afe619f';
const STAFF_DIRECT_LINKS_SHA256 = '02cf437a821fb81485ce96a6a1425e3d3e3fae08431cc7a85d097d19379ade82';
const STAFF_BROWSER_AUTO_OPEN_SHA256 = '172d8f61bb86e74a8f60371dbd160157840b67d4fe614b0ca11f9fdb3fae4d80';
const TEACHER_CABINET_MENU_SHA256 = '4d02fe0367298d11b88a112c59192c287910e6977627622e8d7e6e2a8ba7c191';
const TEACHER_CABINET_COMFORT_SHA256 = 'ead074b678b6d2c796902ebe647c05a373e060659bc843afba502a8179ec0ec4';
const TEACHER_CABINET_MEMBERS_SHA256 = '86630bf8820412054a2b2e9f4d25b3a79400a9a67518073c637e49c0071bc4ea';
const TEACHER_CABINET_PROFILE_SHA256 = '8faa75909fb1ff86a42f5050b631d1a7b1085aa5e4e4fb3135907bf28c8c6f25';
const ENTRY_ERRORS_SHA256 = 'd3a743516efa0a7aa7da882d3c628fa42bcbebf0262e614f10da8303f284e919';
const QUICK_REGISTER_SHA256 = '1dcc1ee389a2ea9aadb1cf0248e93ebe9e31376245688ee9349093d916d616ec';
const LOCAL_WORK_MERGE_SHA256 = '4b0c606fadf0c9720fa50d2285219e898a01f35e187841d538579bcd548abfbe';
const EGA_ACCEPTANCE_SHA256 = 'da2030c6e027cc59a2feed40bd0f78fe544cb7560134f577ee9692e940091520';
const OWNER_ASSIGN_SHA256 = '5e69199405d3ce4329819e07dc9fe3dbef6204502161cde6b5d04e3cd37a295d';
const EGA_CABINET_SHA256 = '33e595aff2853b5c65eee4c97440a0c0e4b82f8965d5d578c9fc16f78711ddaf';
const TEACHER_BROWSER_LINK_SHA256 = '9d316d88db40610a3faaad30449a3e7b51a0a6a67721c13ad3c43ad8bb389733';
const TEACHER_TELEGRAM_SIGN_IN_SHA256 = '3195b733cc0b94f5ed733ab9e1a8384870b6dcdfc1b81d83ab0da27967a6966c';
const TEACHER_SINGLE_ROLE_SHA256 = 'f6cb99a5452b433ea78b289c330ae5e9b9417275839f36a181538f073ab44586';
const TEACHER_CABINET_FIXES_SHA256 = '1abc2c3daf493237231d7bb978379904f4ea6d1021fa55fc498e4bcf46fc2888';
const TEACHER_CHANNEL_GATE_SHA256 = '0f155ef3ce4b2e85008099fa0a1aba49b223c749faf4d7ec661f7bbe341d8b05';
const TEACHER_ARCHIVE_HIDDEN_SHA256 = 'a3c5d3e8da69a8d0e1380ebe09e1cfbfdcb7e3f4cf934a1c82cb5629d0bf65ea';
const TEACHER_DELETE_ARCHIVE_SHA256 = 'efffa95463c9099119ca73ab45240ff3383cb17c9e25b73a6a155a2a6c652f68';
function applySourceTransition(filename, expectedHash, baseCommit, diagnostic) {
  const raw = readTarget('apps/mini-app/tests/fixtures/' + filename);
  assert.equal(sha256(raw), expectedHash, diagnostic + '_OVERLAY_MISMATCH');
  const transition = JSON.parse(raw);
  assert.equal(transition.format_version, 1);
  assert.equal(transition.base_commit, baseCommit);
  const paths = new Set();
  for (const file of transition.files) {
    assert(canonicalPath(file.path) && !paths.has(file.path), diagnostic + '_TARGET_PATH_INVALID');
    paths.add(file.path);
    assert.equal(selected.get(file.path)?.sha256 ?? null, file.previous_sha256, diagnostic + '_PREIMAGE_MISMATCH: ' + file.path);
    // A reviewed removal names its exact preimage and leaves no replacement; the file must really be gone.
    if (file.removed === true) {
      assert(file.previous_sha256 && !('bytes' in file) && !('sha256' in file), diagnostic + '_REMOVAL_SHAPE: ' + file.path);
      assert.throws(() => lstatSync(resolve(repo, file.path)), diagnostic + '_REMOVED_FILE_PRESENT: ' + file.path);
      selected.delete(file.path); continue;
    }
    assert(Number.isSafeInteger(file.bytes) && file.bytes >= 0 && /^[0-9a-f]{64}$/.test(file.sha256));
    selected.set(file.path, {path:file.path, bytes:file.bytes, sha256:file.sha256});
  }
}
applySourceTransition('teacher-staging-overlay.json', STAGING_OVERLAY_SHA256, 'ce9bade40533020117cdc111b20b7763ef6d0e59', 'STAGING');
applySourceTransition('registration-storage-overlay.json', REGISTRATION_OVERLAY_SHA256, 'deb3636755c2f5b222dc3460e8e410aaa37c1fc5', 'REGISTRATION');
applySourceTransition('profile-release-order-overlay.json', PROFILE_RELEASE_OVERLAY_SHA256, 'd19fe4f9483586fe29f1ab54b34a9377f743ce7a', 'PROFILE_RELEASE');
applySourceTransition('teacher-live-overlay.json', LIVE_OVERLAY_SHA256, 'aecead4fda3c4e518a5e3eb47b0536d8f4619a52', 'LIVE');
applySourceTransition('teacher-worker-overlay.json', WORKER_CABINET_OVERLAY_SHA256, '210033f666e19ef20d7bd7a174777e3427ce765f', 'WORKER_CABINET');
applySourceTransition('teacher-default-cabinet-overlay.json', TEACHER_ENTRY_OVERLAY_SHA256, 'b65335ed34f6db1ad4b302323e167d2b2c081544', 'TEACHER_ENTRY');
applySourceTransition('teacher-group-creation-overlay.json', TEACHER_GROUP_CREATION_SHA256, 'fe424a68a222fc27a30053087813a38af309d218', 'TEACHER_GROUP_CREATION');
applySourceTransition('teacher-draft-edit-overlay.json', TEACHER_DRAFT_EDIT_SHA256, 'c3bda2b5f9de82276820d17e2e02b389468d2410', 'TEACHER_DRAFT_EDIT');
applySourceTransition('teacher-test-schedule-overlay.json', TEACHER_TEST_SCHEDULE_SHA256, 'a2a10e6c8786d1b74d5ac80560d504d2039e73a0', 'TEACHER_TEST_SCHEDULE');
applySourceTransition('platform-performance-overlay.json', PLATFORM_PERFORMANCE_SHA256, '1f2eeeaaca8a718991f2151538cc0773e9122609', 'PLATFORM_PERFORMANCE');
applySourceTransition('staff-browser-entry-overlay.json', STAFF_BROWSER_ENTRY_SHA256, 'ff76a3e641bba28f6cf773239ea1850b38d5c87a', 'STAFF_BROWSER_ENTRY');
applySourceTransition('staff-browser-auto-open-overlay.json', STAFF_BROWSER_AUTO_OPEN_SHA256, 'e52c54b20139fe857c8a5ead4e2ad7e699683dad', 'STAFF_BROWSER_AUTO_OPEN');
applySourceTransition('staff-direct-links-overlay.json', STAFF_DIRECT_LINKS_SHA256, 'b47dda25d54e902601c779de124dfd829099ab43', 'STAFF_DIRECT_LINKS');
applySourceTransition('teacher-cabinet-menu-overlay.json', TEACHER_CABINET_MENU_SHA256, 'd693ee1dc8609360fab47b09e142cf9977d8ccdd', 'TEACHER_CABINET_MENU');
applySourceTransition('teacher-cabinet-comfort-overlay.json', TEACHER_CABINET_COMFORT_SHA256, '42013c8ef7c17f0bcf6499196166d79f7106b072', 'TEACHER_CABINET_COMFORT');
applySourceTransition('teacher-cabinet-members-overlay.json', TEACHER_CABINET_MEMBERS_SHA256, 'b70773313d38121823c32a594a10605573a55bde', 'TEACHER_CABINET_MEMBERS');
applySourceTransition('teacher-cabinet-profile-overlay.json', TEACHER_CABINET_PROFILE_SHA256, '29c531b0e23afd1062c981469bb19eba7e1c58a6', 'TEACHER_CABINET_PROFILE');
applySourceTransition('teacher-delete-archive-overlay.json', TEACHER_DELETE_ARCHIVE_SHA256, 'b921d99d38bd1f422e115486552f466bd9181d16', 'TEACHER_DELETE_ARCHIVE');
applySourceTransition('teacher-archive-hidden-overlay.json', TEACHER_ARCHIVE_HIDDEN_SHA256, 'cd813f54e0aa75751f9afb867cd66ddf45f4736d', 'TEACHER_ARCHIVE_HIDDEN');
applySourceTransition('teacher-channel-gate-overlay.json', TEACHER_CHANNEL_GATE_SHA256, 'd93fd02f5e10a172708966f32d507f2a3903f7ae', 'TEACHER_CHANNEL_GATE');
applySourceTransition('student-cabinet-fixes-overlay.json', TEACHER_CABINET_FIXES_SHA256, '4678b90da62eb22baf451466cc13b34c3552acf2', 'TEACHER_CABINET_FIXES');
applySourceTransition('single-role-overlay.json', TEACHER_SINGLE_ROLE_SHA256, 'f2e2bd64d33af47c5fb0e339e6f82d3df4e5da28', 'TEACHER_SINGLE_ROLE');
applySourceTransition('telegram-sign-in-overlay.json', TEACHER_TELEGRAM_SIGN_IN_SHA256, 'd6a476036fea2de41ca4437f8db842e398aae076', 'TEACHER_TELEGRAM_SIGN_IN');
applySourceTransition('telegram-browser-link-overlay.json', TEACHER_BROWSER_LINK_SHA256, '0e06fbd3c2138240b430204cc146ab20c7a2ab58', 'TEACHER_BROWSER_LINK');
applySourceTransition('ega-cabinet-overlay.json', EGA_CABINET_SHA256, 'fe30adccdf2e775ebee46e63e28c71f634f4fc87', 'EGA_CABINET');
applySourceTransition('ega-acceptance-overlay.json', EGA_ACCEPTANCE_SHA256, '1a5107b57b3342d69a202fb903193751974ec97f', 'EGA_ACCEPTANCE');
applySourceTransition('owner-assign-overlay.json', OWNER_ASSIGN_SHA256, 'dde90c3e4521e6c6b1be420547609cc82904d007', 'OWNER_ASSIGN');
applySourceTransition('telegram-quick-register-overlay.json', QUICK_REGISTER_SHA256, 'dde90c3e4521e6c6b1be420547609cc82904d007', 'QUICK_REGISTER');
applySourceTransition('telegram-entry-errors-overlay.json', ENTRY_ERRORS_SHA256, '31c4950862225c4b4698922677a02b303e08e85d', 'ENTRY_ERRORS');
applySourceTransition('telegram-session-recovery-overlay.json', '6ab0d9baa8afaac720135d8ef5cec6d85d3e32e3cbe45e879455d60959fcef9d', '5ac68aaf91032fc9c4c1872608f17c618277097e', 'SESSION_RECOVERY');
const USTOZ_FORMULA_SCROLL_SHA256 = 'db62680de5520a4766c27a0a07e1be39e6537fe9468c748d2af57f577e779757';
applySourceTransition('ustoz-formula-scroll-overlay.json', USTOZ_FORMULA_SCROLL_SHA256, '65391aaf5c9797f784a44f5a507d597c3296345a', 'USTOZ_FORMULA_SCROLL');
const MATCHING_AF_SHA256 = '08668e1993a835dd72b7bc855f644471176e10949f4428f27df93dd30f538b1f';
applySourceTransition('matching-af-overlay.json', MATCHING_AF_SHA256, 'b3171b10ca290fb25bd093b5499df485d210cf3c', 'MATCHING_AF');
const MATCHING_AF_LEGACY_REPLAY_SHA256 = 'c2d2cfe029d2cfab89d03d974113b5627ba071b6874bbd8f3b57d4fc1844d560';
applySourceTransition('matching-af-legacy-replay-overlay.json', MATCHING_AF_LEGACY_REPLAY_SHA256, '1dff64cfb445f5b2b1a00114ed842eea94280b03', 'MATCHING_AF_LEGACY_REPLAY');
const MATCHING_AF_AUTHORING_SHA256 = 'a8cf3ad8c1ee214cd0fff467cbbcc0ac0509eaf97d64080dc63a264afd2b92c4';
applySourceTransition('matching-af-authoring-overlay.json', MATCHING_AF_AUTHORING_SHA256, '8c7821081d1869d176ad45893248a86401e0e8e4', 'MATCHING_AF_AUTHORING');
const MATCHING_DRAFT_PREVIEW_SHA256 = '122842bc762782124b22ea17f750bed07bf0913e52febd1fbcdfccb23b9977b1';
applySourceTransition('teacher-matching-preview-overlay.json', MATCHING_DRAFT_PREVIEW_SHA256, '1eac7db12731dd71fa6add48493fff6e1e945344', 'MATCHING_DRAFT_PREVIEW');
const UNIFIED_ASSESSMENT_SHA256 = '342aad0ec43dc0f32832725baba6be8d97088a9e2398983688a1af93922d21fb';
applySourceTransition('teacher-unified-assessment-overlay.json', UNIFIED_ASSESSMENT_SHA256, '2d773cdc5676e7e8931a24d2f92957b3133969d3', 'UNIFIED_ASSESSMENT');
applySourceTransition('local-work-merge-20261208-overlay.json', LOCAL_WORK_MERGE_SHA256, '21b432f7d37383c6f8e030ee4dc273c93d53e6a6', 'LOCAL_WORK_MERGE');
const SILENT_RENEW_SHA256 = 'afe91ae9d3e082b6827e6a73aee29831f66797512ed7be2410559a5af83234ac';
applySourceTransition('telegram-silent-renew-overlay.json', SILENT_RENEW_SHA256, '59f63cfbb9d5f1e1418c1ca98cbb76028bbcd4b6', 'SILENT_RENEW');
const STUDENT_ENV_ALLOWLIST_SHA256 = '993a01f07c6c4de6d711bc9852ee524adedc8cde30882c145622656b5b1a91e0';
applySourceTransition('student-env-allowlist-overlay.json', STUDENT_ENV_ALLOWLIST_SHA256, '97b922f752ad26f736b46a0c22df619ef7186f88', 'STUDENT_ENV_ALLOWLIST');
const STUDENT_MIXED_SKIP_SHA256 = 'fa66cc592b6121652dd8664482d89eea77dfd1923cef16a4d0b4d58c4d62713a';
applySourceTransition('student-mixed-skip-overlay.json', STUDENT_MIXED_SKIP_SHA256, '0ae98da9a278f4120b23ac9853317cacd31af8c1', 'STUDENT_MIXED_SKIP');
const STUDENT_PILOT_CLOCK_SHA256 = '3f6a89b9b8a26e3bf0ddced1dfaf46f35c4efd17755781fe58bf72c347a70eaf';
applySourceTransition('student-pilot-clock-overlay.json', STUDENT_PILOT_CLOCK_SHA256, 'e21bb20fd83d720f4d5009e3940c9594cb590c9c', 'STUDENT_PILOT_CLOCK');
const TEACHER_GLASS_DESIGN_SHA256 = '1650e2b5015d713bca0c5853fd891b5eab4a1f29c4894447a385e67d358c718c';
applySourceTransition('teacher-glass-design-overlay.json', TEACHER_GLASS_DESIGN_SHA256, '632da43c3993454290944804dac44a6cc249b465', 'TEACHER_GLASS_DESIGN');
const STUDENT_TEST_WINDOW_SHA256 = 'a094a4da79e77aea4bc5826c7f92996df2c38dad28845d739485cba095a7c551';
applySourceTransition('student-test-window-overlay.json', STUDENT_TEST_WINDOW_SHA256, '60368c43632dfda083d0404d830549ef0e3b2403', 'STUDENT_TEST_WINDOW');
const STUDENT_CABINET_B_SHA256 = '5858037aceb404d32bdd5dd3737414ff299594ac09ef10f4d9a35920df766d03';
applySourceTransition('student-cabinet-b-overlay.json', STUDENT_CABINET_B_SHA256, '6855cefb9f2799289e0d18e72a9d9be4e5ec9e49', 'STUDENT_CABINET_B');
const AUDIT_ANSWERS_SHA256 = 'd5c130da9e74101cfaa12ee0be8546f11095bbb9e94f8c7ae9a3361526e4266e';
applySourceTransition('audit-answers-overlay.json', AUDIT_ANSWERS_SHA256, 'cddbd4ce67c81927511a7bb7b6c9c04a083257fd', 'AUDIT_ANSWERS');
const OWNER_CABINET_V2_SHA256 = '4724792f273fb34016790cb64946eabfacdc4294fee1ad4f472786450353de46';
applySourceTransition('owner-cabinet-v2-overlay.json', OWNER_CABINET_V2_SHA256, '16464f9ed59431d4d7c9197995371892b43e8164', 'OWNER_CABINET_V2');
const OWNER_QUESTIONS_SHA256 = 'b9efafe0ecef09cd48fc546870ff57ba938b55d64e9d239ae09dc69d0999270e';
applySourceTransition('owner-questions-overlay.json', OWNER_QUESTIONS_SHA256, '3bf5d39d3f6ccdd510a838a52b121dd47719ea99', 'OWNER_QUESTIONS');
const OWNER_ACTIONS_SHA256 = 'b89ed611f0a1ac09463e5ec21df7398369753f40597221197b56a85548423f06';
applySourceTransition('owner-actions-overlay.json', OWNER_ACTIONS_SHA256, 'bacf89af3f643254eb836bbcb7b42282ba9b3514', 'OWNER_ACTIONS');
const OWNER_SUBJECTS_SHA256 = 'ae3439c66b4269b0f7c9697880fde41170e7084a53e0945b0b3d6f214ac79e9e';
applySourceTransition('owner-subjects-overlay.json', OWNER_SUBJECTS_SHA256, '546755012174152ae86869c0a2e8103978d5494b', 'OWNER_SUBJECTS');
const OWNER_CONFIRM_SHA256 = '77d262579a0f0d515314d0bfecca4822cebfd9b629fa5253e8e4c79b8b9669d2';
applySourceTransition('owner-confirm-overlay.json', OWNER_CONFIRM_SHA256, '2fa2c04863c06922f3824fb11a19b03b726ad596', 'OWNER_CONFIRM');
const OWNER_STAFF_SHA256 = '3d07e54f3810f0f300bd905eb2f2ad7b9729afd9caaacaea90ad2630bf066769';
applySourceTransition('owner-staff-overlay.json', OWNER_STAFF_SHA256, 'f5f68f8b2a630946da2e4712cd36fedf2844c3ac', 'OWNER_STAFF');
const OWNER_SUBJECT_TESTS_SHA256 = '15e8fe58ae0f60a2f26bfbf38f5d159cd0e17db6b97a65431bbdd8d00eb85f1e';
applySourceTransition('owner-subject-tests-overlay.json', OWNER_SUBJECT_TESTS_SHA256, '465bc6b6d59210025fa77b0cd6a201379d85bea5', 'OWNER_SUBJECT_TESTS');
const OWNER_PROFILE_INFO_SHA256 = 'e2965d1e6e5daf39ef9a46821151c3ae853445a5ce8a8a828eeb9c423ec89669';
applySourceTransition('owner-profile-info-overlay.json', OWNER_PROFILE_INFO_SHA256, 'ed972600841ac64f7e7c2d25c6490a8284ce9922', 'OWNER_PROFILE_INFO');
const OWNER_GROUP_SUPERVISOR_SHA256 = '0dc43569232cf468b3ac89482aa5890eb1f4f42c3907fa79727a8f779fb0ea52';
applySourceTransition('owner-group-supervisor-overlay.json', OWNER_GROUP_SUPERVISOR_SHA256, '1f76734e5a756ab260a1e3adcb263fb0b69b719d', 'OWNER_GROUP_SUPERVISOR');
const GROUP_TEACHERS_SHA256 = '02702719b964f7d844329e9956466a0f5971fe01f5cc672d164454ff2f921458';
applySourceTransition('group-teachers-overlay.json', GROUP_TEACHERS_SHA256, '5caae62e3611a4a0d4eadf85133fd73ea313c67b', 'GROUP_TEACHERS');
const TELEGRAM_REENTRY_SHA256 = '2149ab0e3bdbdd354ee1eb1c9e78236301ad41094ee0b48fce73d955e09c8898';
applySourceTransition('telegram-reentry-overlay.json', TELEGRAM_REENTRY_SHA256, 'bc850ea4a578191dc8c9e3826e10c14207b8ac2e', 'TELEGRAM_REENTRY');
const TELEGRAM_BOT_CONFIRMATION_SHA256 = '90416cc5130004a54528eb0c0e6e0866c53103b03f9b5623a9cc824fcd124d09';
applySourceTransition('telegram-bot-confirmation-overlay.json', TELEGRAM_BOT_CONFIRMATION_SHA256, '5520bd223b92d632aba95cf45383f315ea533a46', 'TELEGRAM_BOT_CONFIRMATION');
const OPEN_GROUPS_EARLY_CLOSE_SHA256 = '344f662d5f704f07a0ab90b60457ecf65f9f3a6a2733a11c3e564343e17e6f81';
applySourceTransition('open-groups-early-close-overlay.json', OPEN_GROUPS_EARLY_CLOSE_SHA256, 'df7e0f29af4df17bf91bab2713c632eb0be41ec7', 'OPEN_GROUPS_EARLY_CLOSE');
const OPEN_GROUP_DESCRIPTION_SHA256 = '7e3f78393ab8d6cea51c9e339ca1b240c8d8dc83fffaeaa3906e50ed88837d5c';
applySourceTransition('open-group-description-overlay.json', OPEN_GROUP_DESCRIPTION_SHA256, 'ddcf49c29f7e968b495ae3423efaac5a26be6c10', 'OPEN_GROUP_DESCRIPTION');
const OWNER_MIXED_ASSIGNMENT_SHA256 = '67595171631b3d9e01c87b269089ceb3ee8cdd3c99973d12eaa23dd02d0afa62';
applySourceTransition('owner-mixed-assignment-overlay.json', OWNER_MIXED_ASSIGNMENT_SHA256, '36cd91a7ca342c98ad7f15163b2a47cbeae84350', 'OWNER_MIXED_ASSIGNMENT');
const GROUP_VISIBILITY_LABELS_SHA256 = '01039b00628413a8bd753d4ddb88c215dc923abc1cebe5f53f28261910a545a7';
applySourceTransition('group-visibility-labels-overlay.json', GROUP_VISIBILITY_LABELS_SHA256, '7590f4eb5165493f30694c1043e0729bf07811b4', 'GROUP_VISIBILITY_LABELS');
const OWNER_GROUP_SUPERVISOR_LIST_SHA256 = '29d8e34646b26cce86ed4a139321932e5ab3078bd924d3ef3391c771e9236dfe';
applySourceTransition('owner-group-supervisor-list-overlay.json', OWNER_GROUP_SUPERVISOR_LIST_SHA256, '270339e28ac4ba5613ea1fd07795a03146d1c514', 'OWNER_GROUP_SUPERVISOR_LIST');
const OWNER_GROUP_DETAIL_LAYOUT_SHA256 = '479f6119c201fd11c22f288f3dd63b70ccdf14f4437e1900a01f68bc076906cc';
applySourceTransition('owner-group-detail-layout-overlay.json', OWNER_GROUP_DETAIL_LAYOUT_SHA256, 'c8441f90d5d1e22cbac1d193362fa86de713fdc8', 'OWNER_GROUP_DETAIL_LAYOUT');
const OWNER_GROUP_DETAIL_ACTION_COVERAGE_SHA256 = 'faa218453c086129bb15ab1b9d11223c3cf7853a34deb61c031ace2f99a3658e';
applySourceTransition('owner-group-detail-action-coverage-overlay.json', OWNER_GROUP_DETAIL_ACTION_COVERAGE_SHA256, '3496b0541caee2a9a46697c4826c6caf527a7ede', 'OWNER_GROUP_DETAIL_ACTION_COVERAGE');
const OWNER_GROUP_DETAIL_POLISH_SHA256 = 'ad5780db3411672583fd91c78a55b364ede03c3de0896d1d7c747e3d873f385e';
applySourceTransition('owner-group-detail-polish-overlay.json', OWNER_GROUP_DETAIL_POLISH_SHA256, '736e55e38348bc2ffae42b401fb5f76a7e671836', 'OWNER_GROUP_DETAIL_POLISH');
const OWNER_LIST_ALIGNMENT_SHA256 = '37aec47d3daa76454c54b03c84409b29d268210433b1366daf80c84cce7b3286';
applySourceTransition('owner-list-alignment-overlay.json', OWNER_LIST_ALIGNMENT_SHA256, '0dacf3f3bf0ecaef2d2a478b2ee73b431dfb0835', 'OWNER_LIST_ALIGNMENT');
const FEEDBACK_TEXT_INBOX_SHA256 = '13e75e0a7fbee5f7ee1a999c79d1c248e5ab2ebd035d314800a7ced83e0dfa59';
applySourceTransition('feedback-text-inbox-overlay.json', FEEDBACK_TEXT_INBOX_SHA256, '6121351e4633eb5b539e8cdc9cf47d93d6904f33', 'FEEDBACK_TEXT_INBOX');
const FEEDBACK_GUARD_SYNC_SHA256 = '42e7b456765a1fd72c3e412f83fdb217a01c201df9902066308f6c23f25b63ba';
applySourceTransition('feedback-guard-sync-overlay.json', FEEDBACK_GUARD_SYNC_SHA256, '1d572678c62862bdf707db608d38ced098da8eb8', 'FEEDBACK_GUARD_SYNC');
const STUDENT_RESULT_SHEET_SHA256 = '4de6bbbf35807338859f593a771bd75d27a37fab82d5d49ff2c18832d35f4e78';
applySourceTransition('student-result-sheet-overlay.json', STUDENT_RESULT_SHEET_SHA256, '531e02bdd67b0caf7e18e9b7627388c53b4b1eab', 'STUDENT_RESULT_SHEET');
const STUDENT_ANALYSIS_UNLOCK_SHA256 = '51ebf3bfe930302d267a8bfc69bccdbd514131d3a910edd845a1a057b7c119d3';
applySourceTransition('student-analysis-unlock-overlay.json', STUDENT_ANALYSIS_UNLOCK_SHA256, 'cb2923e0160f6df14b2d7ce471584d5697f00ce5', 'STUDENT_ANALYSIS_UNLOCK');
const STUDENT_ANALYSIS_DATE_LABEL_SHA256 = '19a3ee4badd7315914417057c9a6123c36d196495832eab57807ef375126d227';
applySourceTransition('student-analysis-date-label-overlay.json', STUDENT_ANALYSIS_DATE_LABEL_SHA256, '9db3bb80c2fb2bc8a06660dcefda95d49a5af02d', 'STUDENT_ANALYSIS_DATE_LABEL');
const STUDENT_RESULT_SCROLL_COMPAT_SHA256 = '601eb050e114dc205ede4854ad02f8e6b972ea3b62815fa9952ed86172c925b7';
applySourceTransition('student-result-scroll-compat-overlay.json', STUDENT_RESULT_SCROLL_COMPAT_SHA256, '7318e9d5080ec79f0b3d84abfb0abeb9f9bf2180', 'STUDENT_RESULT_SCROLL_COMPAT');
const STUDENT_RESULT_FULLSCREEN_SHA256 = '349969a572cf81e6e1727722a269e571352a0aa95313b397863f3082f77b8705';
applySourceTransition('student-result-fullscreen-overlay.json', STUDENT_RESULT_FULLSCREEN_SHA256, '98924faa84ae8c288237865e9731af26ba10548d', 'STUDENT_RESULT_FULLSCREEN');
const FEEDBACK_MODAL_SHA256 = '4d2d23b2fdc6f2cf8edea4aa04d699109e986440ccf9c2e25260e8b0bc53c8ab';
applySourceTransition('feedback-modal-overlay.json', FEEDBACK_MODAL_SHA256, '5ebacea3f05e253e3b78b5724788fca78aa6ed8d', 'FEEDBACK_MODAL');
const STUDENT_RESULT_SMOOTH_GESTURE_SHA256 = 'e1eb9a03362d7f7411326d5d3591198aca40986d00a2490557c8eeb2462bcfc1';
applySourceTransition('student-result-smooth-gesture-overlay.json', STUDENT_RESULT_SMOOTH_GESTURE_SHA256, '3deef6f5642b1aba4934b45eb98f05674607536a', 'STUDENT_RESULT_SMOOTH_GESTURE');
const STUDENT_RESULT_CLEAN_HEADER_SHA256 = '3b19bd0e7fc85eabb7684fe3cdeebfd21fb27bcbbd3029be7b7e9bd58cec17e2';
applySourceTransition('student-result-clean-header-overlay.json', STUDENT_RESULT_CLEAN_HEADER_SHA256, '53b70ca16ddf808a81008dd5890dc8454a59fc74', 'STUDENT_RESULT_CLEAN_HEADER');
const CABINET_CLEAN_PALETTE_SHA256 = '2b8d02231c83450e3368596055de9c3ec034615f180e46bfc1c21320821c69f8';
applySourceTransition('cabinet-clean-palette-overlay.json', CABINET_CLEAN_PALETTE_SHA256, '5948765fc6309baaf0ee63efe7c157492f585d06', 'CABINET_CLEAN_PALETTE');
const TEACHER_NAV_FULLSCREEN_SHA256 = '2899f622f4e9dd5cccf824ad146a0949aa5727f6f27cd0c921bf705b82e1d701';
applySourceTransition('teacher-nav-fullscreen-overlay.json', TEACHER_NAV_FULLSCREEN_SHA256, 'af104535aa466ffe7ca7f59ccda895d2cf528f8d', 'TEACHER_NAV_FULLSCREEN');
const TEACHER_CABINET_LISTS_ANSWER_PREVIEW_SHA256 = '2eb1e0531bb2ab4de0fef6b82b674d8f796a9a192b7f5e23ccc57ebcc68460c4';
const STUDENT_WINTER_SHA256 = 'b05c5d4ad5fd5794e3c1db9f3c56e03d2468cf67e0c83e91e884b80e258fcf89';
const STUDENT_SNOWFALL_SHA256 = '402ae2f473171129983025e8e6a5b7a9336f82c1286c0f507b92aeb917b0a537';
const STUDENT_SNOWFALL_SCOPE_SHA256 = '0a8602dc164bfaf415461999f95e423c4dff959dfa2c8d575f43e4f302b9d296';
const STUDENT_SNOW_BANKS_SHA256 = '14699f1ce7f9957693a126bfc5486eb2932c52a0b01b02c2c85469ad9ea8ccb0';
const STUDENT_WINTER_CARDS_SHA256 = 'dcb8e54a7b1666f54e5ba3136d8a86a62f932852baea5c4979133f300ad0a12e';
applySourceTransition('teacher-cabinet-lists-answer-preview-overlay.json', TEACHER_CABINET_LISTS_ANSWER_PREVIEW_SHA256, '25a97d2ab15a23e269d2b8406aef24e499dcad0b', 'TEACHER_CABINET_LISTS_ANSWER_PREVIEW');
applySourceTransition('student-winter-overlay.json', STUDENT_WINTER_SHA256, 'c61926c9888d58c6562de573bf9d19e51ac2b9cd', 'STUDENT_WINTER');
applySourceTransition('student-snowfall-overlay.json', STUDENT_SNOWFALL_SHA256, '302657e757b9cdd3091d0faa60bf70b242d57ec8', 'STUDENT_SNOWFALL');
applySourceTransition('student-snowfall-scope-overlay.json', STUDENT_SNOWFALL_SCOPE_SHA256, 'fe2f1b020d1a54191bda047131333f092e3e0a4d', 'STUDENT_SNOWFALL_SCOPE');
applySourceTransition('student-snow-banks-overlay.json', STUDENT_SNOW_BANKS_SHA256, '4c607feb5ee63263cfb690429a6a0e3442d17bc7', 'STUDENT_SNOW_BANKS');
applySourceTransition('student-winter-cards-overlay.json', STUDENT_WINTER_CARDS_SHA256, '932f67d9d0c4ffbf6dc6984fbf369bc55345fc2a', 'STUDENT_WINTER_CARDS');
const QUESTION_ORDER_SHA256 = 'e1df6711276aae80f132b3d9a5be1816ae161b46795731e987d161f4dee91b67';
applySourceTransition('question-order-overlay.json', QUESTION_ORDER_SHA256, 'a543b9509a679facffcd209336dcebf08a15ef88', 'QUESTION_ORDER');
const CABINET_QUERY_BUDGET_SHA256 = 'b3937040fbb5cd9a524578c0524473bd36085c203b9aafeec27297a75dc9086e';
applySourceTransition('cabinet-query-budget-overlay.json', CABINET_QUERY_BUDGET_SHA256, 'a38f8458846b5284a0986dde033c13f2be7f626c', 'CABINET_QUERY_BUDGET');
for (const file of selected.values()) {
  const bytes = readTarget(file.path);
  if (currentRuntimePaths.includes(file.path)) {
    const info = lstatSync(resolve(repo, file.path));
    assert(info.isFile() && (info.mode & 0o111) === 0, 'CURRENT_RUNTIME_MODE_MISMATCH: ' + file.path);
  }
  assert.equal(bytes.length, file.bytes, `BACKEND_TARGET_SIZE_MISMATCH: ${file.path}`);
  assert.equal(sha256(bytes), file.sha256, `BACKEND_TARGET_HASH_MISMATCH: ${file.path}`);
}
for (const name of ['student-client.ts', 'student-types.d.ts']) {
  const target = selected.get('packages/api-client/' + name);
  assert(target, 'OWNER_CLIENT_TARGET_MISSING');
  const bytes = readTarget('apps/mini-app/src/owner-client/' + name);
  assert.equal(bytes.length, target.bytes, `OWNER_CLIENT_SIZE_MISMATCH: ${name}`);
  assert.equal(sha256(bytes), target.sha256, `OWNER_CLIENT_HASH_MISMATCH: ${name}`);
}
