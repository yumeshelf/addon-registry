import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { validateManifest } from './build-registry.mjs';
import {
  isOnlyAddonManifestPaths,
  isOfficialYumeShelfUrl,
  isTrustedOfficialManifest,
} from './trusted-automerge-check.mjs';
import { verifyManifestFiles } from './verify-hashes.mjs';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BUILD_REGISTRY_SCRIPT = path.join(ROOT_DIR, 'scripts', 'build-registry.mjs');
const TRUSTED_AUTOMERGE_WORKFLOW = path.join(ROOT_DIR, '.github', 'workflows', 'trusted-automerge.yml');
const REUSABLE_SUBMIT_WORKFLOW = path.join(ROOT_DIR, '.github', 'workflows', 'reusable-submit-addon.yml');

const noopSleep = async () => {};

function sha256Hex(data) {
  return crypto.createHash('sha256').update(data).digest('hex').toLowerCase();
}

function createMockResponse({ status = 200, headers = {}, chunks = [], keepOpen = false, onCancel }) {
  const normalizedHeaders = new Map(
    Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v)])
  );
  let cancelled = false;
  let idx = 0;

  const body = new ReadableStream({
    pull(controller) {
      if (idx < chunks.length) {
        const chunk = chunks[idx];
        idx += 1;
        controller.enqueue(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
      } else if (!keepOpen) {
        controller.close();
      }
    },
    cancel() {
      cancelled = true;
      onCancel?.();
    },
  });

  return {
    status,
    ok: status >= 200 && status < 300,
    headers: {
      get(name) {
        return normalizedHeaders.get(name.toLowerCase()) ?? null;
      },
    },
    body,
    wasCancelled: () => cancelled,
  };
}

function withTempDir(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'addon-registry-test-'));
  try {
    return fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

async function withTempDirAsync(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'addon-registry-test-'));
  try {
    return await fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function makeBaseManifest(overrides = {}) {
  return {
    manifestVersion: 1,
    id: 'sample-addon',
    name: 'Sample Add-on',
    version: '1.0.0',
    author: 'loerei',
    repositoryUrl: 'https://github.com/yumeshelf/addon-sample',
    description: 'Sample add-on manifest for automated tests.',
    category: 'utility',
    engineCompatibility: ['Unity'],
    strategy: 'companion',
    ...overrides,
  };
}

test('verifyManifestFiles passes when streamed downloadUrl matches sha256 (including HTTPS redirect and 503 retry)', async () => {
  await withTempDirAsync(async (dir) => {
    const payload = Buffer.from('deterministic-release-archive-bytes');
    const digest = sha256Hex(payload);
    const manifestPath = path.join(dir, 'sample-addon.json');
    fs.writeFileSync(
      manifestPath,
      JSON.stringify(
        makeBaseManifest({
          variants: [
            {
              id: 'win32-x64',
              downloadUrl: 'https://github.com/yumeshelf/addon-sample/releases/download/v1.0.0/sample.zip',
              sha256: digest,
              entryPoint: 'sample.exe',
            },
          ],
        })
      )
    );

    const calls = [];
    const cancelledUrls = [];
    const sleepDurations = [];

    const fetchImpl = async (url, init) => {
      assert.equal(init.redirect, 'manual');
      calls.push(url);
      if (calls.length === 1) {
        return createMockResponse({
          status: 503,
          keepOpen: true,
          onCancel: () => cancelledUrls.push(`503:${url}`),
        });
      }
      if (url.startsWith('https://github.com/')) {
        return createMockResponse({
          status: 302,
          keepOpen: true,
          headers: { location: 'https://objects.githubusercontent.com/yumeshelf/sample.zip' },
          onCancel: () => cancelledUrls.push(`302:${url}`),
        });
      }
      return createMockResponse({
        status: 200,
        chunks: [payload.subarray(0, 10), payload.subarray(10)],
      });
    };

    const summary = await verifyManifestFiles([manifestPath], {
      fetchImpl,
      sleepFn: async (ms) => {
        sleepDurations.push(ms);
      },
    });

    assert.equal(summary.checkedFiles, 1);
    assert.equal(summary.checkedVariants, 1);
    assert.equal(summary.results[0].sha256, digest);
    assert.equal(summary.results[0].bytes, payload.byteLength);
    assert.equal(sleepDurations.length, 1);
    assert.equal(cancelledUrls.length, 2);
  });
});

test('verifyManifestFiles fails deterministically on sha256 mismatch', async () => {
  await withTempDirAsync(async (dir) => {
    const manifestPath = path.join(dir, 'sample-addon.json');
    fs.writeFileSync(
      manifestPath,
      JSON.stringify(
        makeBaseManifest({
          variants: [
            {
              id: 'win32-x64',
              downloadUrl: 'https://github.com/yumeshelf/addon-sample/releases/download/v1.0.0/sample.zip',
              sha256: 'a'.repeat(64),
              entryPoint: 'sample.exe',
            },
          ],
        })
      )
    );

    await assert.rejects(
      () =>
        verifyManifestFiles([manifestPath], {
          fetchImpl: async () => createMockResponse({ status: 200, chunks: ['wrong-content'] }),
          sleepFn: noopSleep,
        }),
      /sha256 mismatch/i
    );
  });
});

test('verifyManifestFiles fails on HTTP 404 and cancels response body', async () => {
  await withTempDirAsync(async (dir) => {
    const manifestPath = path.join(dir, 'sample-addon.json');
    fs.writeFileSync(
      manifestPath,
      JSON.stringify(
        makeBaseManifest({
          variants: [
            {
              id: 'win32-x64',
              downloadUrl: 'https://github.com/yumeshelf/addon-sample/releases/download/v1.0.0/missing.zip',
              sha256: 'b'.repeat(64),
              entryPoint: 'sample.exe',
            },
          ],
        })
      )
    );

    let bodyCancelled = false;
    await assert.rejects(
      () =>
        verifyManifestFiles([manifestPath], {
          fetchImpl: async () =>
            createMockResponse({
              status: 404,
              keepOpen: true,
              onCancel: () => {
                bodyCancelled = true;
              },
            }),
          sleepFn: noopSleep,
        }),
      /HTTP 404/
    );
    assert.equal(bodyCancelled, true);
  });
});

test('verifyManifestFiles rejects non-HTTPS URLs, private/loopback hosts, and non-HTTPS redirects', async () => {
  await withTempDirAsync(async (dir) => {
    const cases = [
      {
        name: 'plain http downloadUrl',
        url: 'http://github.com/yumeshelf/addon-sample/releases/download/v1.0.0/sample.zip',
        pattern: /https:/i,
      },
      {
        name: 'loopback host',
        url: 'https://127.0.0.1/sample.zip',
        pattern: /private or loopback/i,
      },
      {
        name: 'localhost host',
        url: 'https://localhost/sample.zip',
        pattern: /private or loopback/i,
      },
    ];

    for (const c of cases) {
      const manifestPath = path.join(dir, 'sample-addon.json');
      fs.writeFileSync(
        manifestPath,
        JSON.stringify(
          makeBaseManifest({
            variants: [
              {
                id: 'win32-x64',
                downloadUrl: c.url,
                sha256: 'c'.repeat(64),
                entryPoint: 'sample.exe',
              },
            ],
          })
        )
      );

      let fetchCalls = 0;
      await assert.rejects(
        () =>
          verifyManifestFiles([manifestPath], {
            fetchImpl: async () => {
              fetchCalls += 1;
              return createMockResponse({ status: 200 });
            },
            sleepFn: noopSleep,
          }),
        c.pattern,
        `Expected rejection for ${c.name}`
      );
      assert.equal(fetchCalls, 0, `Should not fetch for ${c.name}`);
    }

    // Non-HTTPS redirect rejection
    const redirectManifest = path.join(dir, 'redirect-http.json');
    fs.writeFileSync(
      redirectManifest,
      JSON.stringify(
        makeBaseManifest({
          variants: [
            {
              id: 'win32-x64',
              downloadUrl: 'https://github.com/yumeshelf/addon-sample/releases/download/v1.0.0/sample.zip',
              sha256: 'c'.repeat(64),
              entryPoint: 'sample.exe',
            },
          ],
        })
      )
    );

    await assert.rejects(
      () =>
        verifyManifestFiles([redirectManifest], {
          fetchImpl: async () =>
            createMockResponse({
              status: 302,
              headers: { location: 'http://objects.githubusercontent.com/insecure.zip' },
            }),
          sleepFn: noopSleep,
        }),
      /https:/i
    );
  });
});

test('verifyManifestFiles enforces maxDownloadBytes cap and cancels oversized streams', async () => {
  await withTempDirAsync(async (dir) => {
    const manifestPath = path.join(dir, 'sample-addon.json');
    fs.writeFileSync(
      manifestPath,
      JSON.stringify(
        makeBaseManifest({
          variants: [
            {
              id: 'win32-x64',
              downloadUrl: 'https://github.com/yumeshelf/addon-sample/releases/download/v1.0.0/big.zip',
              sha256: 'd'.repeat(64),
              entryPoint: 'sample.exe',
            },
          ],
        })
      )
    );

    let cancelled = false;
    await assert.rejects(
      () =>
        verifyManifestFiles([manifestPath], {
          maxDownloadBytes: 16,
          fetchImpl: async () =>
            createMockResponse({
              status: 200,
              keepOpen: true,
              chunks: [Buffer.alloc(10, 1), Buffer.alloc(10, 2), Buffer.alloc(10, 3)],
              onCancel: () => {
                cancelled = true;
              },
            }),
          sleepFn: noopSleep,
        }),
      /exceeds maxDownloadBytes/i
    );
    assert.equal(cancelled, true);
  });
});

test('verifyManifestFiles rejects exceeding maxRedirects and circular redirects', async () => {
  await withTempDirAsync(async (dir) => {
    const manifestPath = path.join(dir, 'sample-addon.json');
    fs.writeFileSync(
      manifestPath,
      JSON.stringify(
        makeBaseManifest({
          variants: [
            {
              id: 'win32-x64',
              downloadUrl: 'https://github.com/yumeshelf/addon-sample/releases/download/v1.0.0/hop0.zip',
              sha256: 'e'.repeat(64),
              entryPoint: 'sample.exe',
            },
          ],
        })
      )
    );

    let hop = 0;
    await assert.rejects(
      () =>
        verifyManifestFiles([manifestPath], {
          maxRedirects: 5,
          fetchImpl: async () => {
            hop += 1;
            return createMockResponse({
              status: 302,
              headers: {
                location: `https://github.com/yumeshelf/addon-sample/releases/download/v1.0.0/hop${hop}.zip`,
              },
            });
          },
          sleepFn: noopSleep,
        }),
      /exceeded maximum redirects/i
    );

    // Circular redirect A -> B -> A
    await assert.rejects(
      () =>
        verifyManifestFiles([manifestPath], {
          maxRedirects: 5,
          fetchImpl: async (url) => {
            const next = url.endsWith('hop0.zip')
              ? 'https://github.com/yumeshelf/addon-sample/releases/download/v1.0.0/hop1.zip'
              : 'https://github.com/yumeshelf/addon-sample/releases/download/v1.0.0/hop0.zip';
            return createMockResponse({
              status: 302,
              headers: { location: next },
            });
          },
          sleepFn: noopSleep,
        }),
      /circular redirect/i
    );
  });
});

test('isOfficialYumeShelfUrl accepts official yumeshelf URLs and rejects spoofed hosts, credentials, and empty repo segments', () => {
  assert.equal(
    isOfficialYumeShelfUrl(
      'https://github.com/yumeshelf/addon-xunity-autotranslator/releases/download/v1.0.2/asset.zip'
    ),
    true
  );
  assert.equal(
    isOfficialYumeShelfUrl(
      'https://raw.githubusercontent.com/yumeshelf/addon-xunity-autotranslator/main/README.md'
    ),
    true
  );
  assert.equal(
    isOfficialYumeShelfUrl('https://github.com/yumeshelf/addon-background-win32'),
    true
  );

  // Reject spoofed hosts, embedded URLs, embedded credentials, and empty <repo> segments
  assert.equal(
    isOfficialYumeShelfUrl('https://github.com.evil.example/yumeshelf/addon-xunity-autotranslator'),
    false
  );
  assert.equal(
    isOfficialYumeShelfUrl('https://evil.example/https://github.com/yumeshelf/addon-xunity-autotranslator'),
    false
  );
  assert.equal(
    isOfficialYumeShelfUrl('https://user@github.com/yumeshelf/addon-xunity-autotranslator'),
    false
  );
  assert.equal(
    isOfficialYumeShelfUrl('https://user:pass@github.com/yumeshelf/addon-xunity-autotranslator'),
    false
  );
  assert.equal(isOfficialYumeShelfUrl('https://user@github.com/yumeshelf/'), false);
  assert.equal(isOfficialYumeShelfUrl('https://github.com/yumeshelf/'), false);
  assert.equal(isOfficialYumeShelfUrl('https://github.com/yumeshelf'), false);
  assert.equal(isOfficialYumeShelfUrl('https://raw.githubusercontent.com/yumeshelf/'), false);
  assert.equal(isOfficialYumeShelfUrl('http://github.com/yumeshelf/addon-xunity-autotranslator'), false);
  assert.equal(isOfficialYumeShelfUrl('https://github.com/otherorg/addon-xunity-autotranslator'), false);
  assert.equal(isOfficialYumeShelfUrl('https://github.com:8443/yumeshelf/addon-xunity-autotranslator'), false);
});

test('manifest-only externalExecutable companion/task manifests pass build-registry --check, verify-hashes (0 fetches), and trust checks', async () => {
  await withTempDirAsync(async (dir) => {
    const companionManifest = makeBaseManifest({
      id: 'luna-companion',
      strategy: 'companion',
      externalExecutable: {
        label: 'LunaTranslator Executable',
        description: 'Select LunaTranslator_main.exe',
        allowedFileNames: ['LunaTranslator_main.exe'],
        required: true,
      },
    });
    const taskManifest = makeBaseManifest({
      id: 'heavy-task',
      strategy: 'task',
      externalExecutable: {
        label: 'External CLI Tool',
        required: true,
      },
      actions: [
        {
          id: 'extract',
          label: 'Extract Scripts',
          argsTemplate: ['--dir', '{{gameDir}}'],
        },
      ],
    });

    const companionPath = path.join(dir, 'luna-companion.json');
    const taskPath = path.join(dir, 'heavy-task.json');
    fs.writeFileSync(companionPath, JSON.stringify(companionManifest, null, 2));
    fs.writeFileSync(taskPath, JSON.stringify(taskManifest, null, 2));

    // 1. build-registry.mjs --check passes on manifest-only externalExecutable manifests
    const passResult = spawnSync(
      process.execPath,
      [BUILD_REGISTRY_SCRIPT, '--check', '--addons-dir', dir],
      { encoding: 'utf8' }
    );
    assert.equal(passResult.status, 0, passResult.stderr);

    // 2. verify-hashes.mjs succeeds with 0 fetch invocations
    let fetchCalls = 0;
    const hashResult = await verifyManifestFiles([companionPath, taskPath], {
      fetchImpl: async () => {
        fetchCalls += 1;
        return createMockResponse({ status: 200 });
      },
      sleepFn: noopSleep,
    });
    assert.equal(hashResult.checkedFiles, 2);
    assert.equal(hashResult.checkedVariants, 0);
    assert.equal(fetchCalls, 0);

    // 3. isTrustedOfficialManifest handles omitted variants without throwing and still enforces repositoryUrl
    assert.equal(isTrustedOfficialManifest(companionManifest), true);
    assert.equal(isTrustedOfficialManifest(taskManifest), true);
    assert.equal(
      isTrustedOfficialManifest({
        ...companionManifest,
        repositoryUrl: 'https://github.com/third-party/luna-companion',
      }),
      false
    );

    // 4. build-registry.mjs --check rejects companion/task with omitted variants when externalExecutable is absent
    withTempDir((invalidDir) => {
      const invalidCompanion = makeBaseManifest({
        id: 'missing-variants-companion',
        strategy: 'companion',
      });
      fs.writeFileSync(
        path.join(invalidDir, 'missing-variants-companion.json'),
        JSON.stringify(invalidCompanion, null, 2)
      );
      const failCompanion = spawnSync(
        process.execPath,
        [BUILD_REGISTRY_SCRIPT, '--check', '--addons-dir', invalidDir],
        { encoding: 'utf8' }
      );
      assert.notEqual(failCompanion.status, 0);
      assert.match(failCompanion.stderr, /Strategy "companion" requires at least one variant asset/);
    });

    withTempDir((invalidTaskDir) => {
      const invalidTask = makeBaseManifest({
        id: 'missing-variants-task',
        strategy: 'task',
        actions: [{ id: 'run', label: 'Run', argsTemplate: [] }],
      });
      fs.writeFileSync(
        path.join(invalidTaskDir, 'missing-variants-task.json'),
        JSON.stringify(invalidTask, null, 2)
      );
      const failTask = spawnSync(
        process.execPath,
        [BUILD_REGISTRY_SCRIPT, '--check', '--addons-dir', invalidTaskDir],
        { encoding: 'utf8' }
      );
      assert.notEqual(failTask.status, 0);
      assert.match(failTask.stderr, /Strategy "task" requires at least one variant asset/);
    });

    // 5. validateManifest rejects invalid externalExecutable.allowedFileNames (path traversal and .bat/.cmd)
    const traversalErrors = [];
    validateManifest(
      makeBaseManifest({
        id: 'bad-ext-traversal',
        strategy: 'companion',
        externalExecutable: {
          label: 'Bad Tool',
          allowedFileNames: ['../evil.exe'],
        },
      }),
      'bad-ext-traversal.json',
      traversalErrors
    );
    assert.equal(traversalErrors.length, 1);

    const scriptErrors = [];
    validateManifest(
      makeBaseManifest({
        id: 'bad-ext-script',
        strategy: 'companion',
        externalExecutable: {
          label: 'Bad Tool',
          allowedFileNames: ['run.bat'],
        },
      }),
      'bad-ext-script.json',
      scriptErrors
    );
    assert.equal(scriptErrors.length, 1);
  });
});

test('isOnlyAddonManifestPaths allows only addons/<id>.json paths', () => {
  assert.equal(isOnlyAddonManifestPaths(['addons/xunity-autotranslator.json']), true);
  assert.equal(isOnlyAddonManifestPaths([]), false);
  assert.equal(isOnlyAddonManifestPaths(['addons/xunity-autotranslator.json', 'registry.json']), false);
  assert.equal(isOnlyAddonManifestPaths(['.github/workflows/trusted-automerge.yml']), false);
  assert.equal(isOnlyAddonManifestPaths(['scripts/verify-hashes.mjs']), false);
});

test('trusted-automerge.yml enforces strict GitHub Actions workflow-isolation invariants', () => {
  const workflowText = fs.readFileSync(TRUSTED_AUTOMERGE_WORKFLOW, 'utf8');
  const usesPullRequestTarget = /^\s*pull_request_target\s*:/m.test(workflowText);
  const usesPullRequest = /^\s*pull_request\s*:/m.test(workflowText);

  if (usesPullRequestTarget) {
    assert.doesNotMatch(
      workflowText,
      /actions\/checkout[\s\S]*?(head\.sha|head\.ref)/,
      'pull_request_target workflow must never check out PR head.sha or head.ref'
    );
    assert.match(
      workflowText,
      /github\.event\.pull_request\.head\.repo\.full_name\s*==\s*github\.repository/,
      'pull_request_target workflow must enforce head.repo.full_name == github.repository'
    );
  } else {
    assert.equal(usesPullRequest, true, 'trusted-automerge.yml must trigger on pull_request');
  }

  // Also ensure trusted-automerge.yml invokes the shared trusted-automerge-check.mjs script
  assert.match(workflowText, /scripts\/trusted-automerge-check\.mjs/);
});

test('reusable-submit-addon.yml binds workflow_call inputs via env: instead of shell interpolation', () => {
  const workflowText = fs.readFileSync(REUSABLE_SUBMIT_WORKFLOW, 'utf8');
  assert.match(workflowText, /^\s*workflow_call\s*:/m);

  // Extract run: blocks and confirm no ${{ inputs.* }} appears inside any run: block
  const lines = workflowText.split(/\r?\n/);
  let inRunBlock = false;
  let runIndent = 0;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const runMatch = line.match(/^(\s*)run:\s*(.*)$/);
    if (runMatch) {
      const inlineCmd = runMatch[2].trim();
      if (inlineCmd && !inlineCmd.startsWith('|') && !inlineCmd.startsWith('>')) {
        assert.doesNotMatch(
          inlineCmd,
          /\$\{\{\s*inputs\./,
          `Direct inputs interpolation in single-line run: at line ${i + 1}`
        );
        inRunBlock = false;
      } else {
        inRunBlock = true;
        runIndent = runMatch[1].length;
      }
      continue;
    }
    if (inRunBlock) {
      if (line.trim() !== '') {
        const indent = line.match(/^(\s*)/)[1].length;
        if (indent <= runIndent) {
          inRunBlock = false;
          continue;
        }
        assert.doesNotMatch(
          line,
          /\$\{\{\s*inputs\./,
          `Direct inputs interpolation inside run: block at line ${i + 1}`
        );
      }
    }
  }
});

const VALID_TEST_SHA256 = 'a'.repeat(64);

function makeStrategyFreeManifest(overrides = {}) {
  const base = makeBaseManifest();
  delete base.strategy;
  return {
    ...base,
    ...overrides,
  };
}

function assertValidateManifestFails(manifest, fileName, expectedPattern) {
  const errors = [];
  validateManifest(manifest, fileName, errors);
  assert.equal(errors.length, 1, `Expected 1 error for ${fileName}, got: ${JSON.stringify(errors)}`);
  if (expectedPattern) {
    assert.match(errors[0], expectedPattern);
  }
}

test('validateManifest accepts valid strategy-free capability and shim manifests', () => {
  const capabilityErrors = [];
  validateManifest(
    makeStrategyFreeManifest({
      id: 'v2-capability-addon',
      cleanOnExitDefault: false,
      pinnedActions: ['actions_tab'],
      configSchema: [
        {
          key: 'activeLanguage',
          type: 'select',
          label: 'Active Language',
          defaultValue: 'orig',
          options: ['orig'],
        },
      ],
      variants: [
        {
          downloadUrl: 'https://github.com/yumeshelf/addon-sample/releases/download/v1.0.0/pkg.zip',
          sha256: VALID_TEST_SHA256,
          entryPoint: 'index.mjs',
        },
      ],
      actions: [
        {
          id: 'translate',
          label: 'Translate',
          runtime: 'node',
          argsTemplate: ['--input', '{{gameDir}}'],
        },
      ],
      itemsSchema: [
        {
          id: 'translations',
          label: 'Translations',
          kind: 'directory-pattern',
          root: 'gameDir',
          patterns: ['www-*'],
          selectableAs: 'activeLanguage',
        },
      ],
      directorySwap: {
        itemCategoryId: 'translations',
        selectionSettingKey: 'activeLanguage',
        targetCandidates: ['www'],
        backupSuffix: '.yumeshelf-orig',
      },
    }),
    'v2-capability-addon.json',
    capabilityErrors
  );
  assert.deepEqual(capabilityErrors, []);

  const shimErrors = [];
  validateManifest(
    makeStrategyFreeManifest({
      id: 'v2-shim-addon',
      cleanOnExitDefault: true,
      variants: [
        {
          downloadUrl: 'https://github.com/yumeshelf/addon-sample/releases/download/v1.0.0/shim.zip',
          sha256: VALID_TEST_SHA256,
          shimFiles: ['winhttp.dll'],
        },
      ],
      itemsSchema: [
        {
          id: 'config',
          label: 'Config',
          kind: 'path',
          root: 'gameDir',
          paths: ['AutoTranslator/Config.ini'],
        },
        {
          id: 'shims',
          label: 'Deployed Shims',
          kind: 'deployed-shims',
          root: 'gameDir',
        },
      ],
    }),
    'v2-shim-addon.json',
    shimErrors
  );
  assert.deepEqual(shimErrors, []);
});

test('validateManifest enforces @yumeshelf/addons schema parity on previously unvalidated bugs', () => {
  const validVariant = {
    downloadUrl: 'https://github.com/yumeshelf/addon-sample/releases/download/v1.0.0/pkg.zip',
    sha256: VALID_TEST_SHA256,
    entryPoint: 'index.mjs',
  };

  // invalid configSchema
  assertValidateManifestFails(
    makeStrategyFreeManifest({
      id: 'bad-config',
      variants: [validVariant],
      configSchema: [{ key: 'mode', type: 'invalid-type', label: 'Mode' }],
    }),
    'bad-config.json'
  );

  // invalid credentialsSchema blocked env vars
  assertValidateManifestFails(
    makeStrategyFreeManifest({
      id: 'bad-cred',
      variants: [validVariant],
      credentialsSchema: [{ key: 'apiKey', label: 'API Key', envVar: 'PATH' }],
    }),
    'bad-cred.json'
  );

  // invalid actions[] progressRegex backtracking
  assertValidateManifestFails(
    makeStrategyFreeManifest({
      id: 'bad-regex',
      variants: [validVariant],
      actions: [
        {
          id: 'run',
          label: 'Run',
          runtime: 'node',
          argsTemplate: [],
          progressFormat: 'regex',
          progressRegex: '(a+)+$',
        },
      ],
    }),
    'bad-regex.json'
  );

  // reserved action.id === 'actions_tab'
  assertValidateManifestFails(
    makeStrategyFreeManifest({
      id: 'reserved-action',
      variants: [validVariant],
      actions: [{ id: 'actions_tab', label: 'Tab', runtime: 'node', argsTemplate: [] }],
    }),
    'reserved-action.json'
  );

  // invalid / duplicate / dangling pinnedActions
  assertValidateManifestFails(
    makeStrategyFreeManifest({
      id: 'dup-pinned',
      variants: [validVariant],
      actions: [{ id: 'run', label: 'Run', runtime: 'node', argsTemplate: [] }],
      pinnedActions: ['run', 'run'],
    }),
    'dup-pinned.json'
  );
  assertValidateManifestFails(
    makeStrategyFreeManifest({
      id: 'dangling-pinned',
      variants: [validVariant],
      actions: [{ id: 'run', label: 'Run', runtime: 'node', argsTemplate: [] }],
      pinnedActions: ['nonexistent'],
    }),
    'dangling-pinned.json'
  );

  // cross-kind itemsSchema fields
  assertValidateManifestFails(
    makeStrategyFreeManifest({
      id: 'cross-kind-item',
      variants: [validVariant],
      itemsSchema: [{ id: 'shims', label: 'Shims', kind: 'deployed-shims', paths: ['foo.dll'] }],
    }),
    'cross-kind-item.json'
  );

  // path overlapping shimFiles
  assertValidateManifestFails(
    makeStrategyFreeManifest({
      id: 'overlap-shim',
      variants: [{ ...validVariant, shimFiles: ['winhttp.dll'] }],
      itemsSchema: [{ id: 'cfg', label: 'Cfg', kind: 'path', root: 'gameDir', paths: ['winhttp.dll'] }],
    }),
    'overlap-shim.json'
  );

  // bare * patterns
  assertValidateManifestFails(
    makeStrategyFreeManifest({
      id: 'bare-glob',
      variants: [validVariant],
      itemsSchema: [
        { id: 'all', label: 'All', kind: 'directory-pattern', root: 'gameDir', directory: 'mods', patterns: ['*'] },
      ],
    }),
    'bare-glob.json'
  );

  // traversal paths
  assertValidateManifestFails(
    makeStrategyFreeManifest({
      id: 'traversal-item',
      variants: [validVariant],
      itemsSchema: [{ id: 'esc', label: 'Esc', kind: 'path', root: 'gameDir', paths: ['../secret'] }],
    }),
    'traversal-item.json'
  );

  // dangling directorySwap refs
  assertValidateManifestFails(
    makeStrategyFreeManifest({
      id: 'dangling-swap',
      variants: [validVariant],
      directorySwap: { sourcePath: 'output/www', targetPath: 'www' },
    }),
    'dangling-swap.json'
  );

  // zero execution capabilities
  assertValidateManifestFails(
    makeStrategyFreeManifest({
      id: 'zero-caps',
    }),
    'zero-caps.json'
  );

  // valid visibleWhen (equals + oneOf) and optionLabels preserved on configSchema and actions[0].inputSchema
  const condErrors = [];
  const condResult = validateManifest(
    makeStrategyFreeManifest({
      id: 'valid-conditional',
      variants: [validVariant],
      configSchema: [
        {
          key: 'mode',
          type: 'select',
          label: 'Mode',
          options: ['a', 'b', 'c'],
          optionLabels: { a: 'Alpha', b: 'Beta' },
          default: 'a',
        },
        {
          key: 'eqField',
          type: 'string',
          label: 'Eq',
          visibleWhen: { field: 'mode', equals: 'a' },
        },
        {
          key: 'oneOfField',
          type: 'string',
          label: 'OneOf',
          visibleWhen: { field: 'mode', oneOf: ['b', 'c'] },
        },
      ],
      actions: [
        {
          id: 'run',
          label: 'Run',
          runtime: 'node',
          argsTemplate: [],
          inputSchema: [
            {
              key: 'provider',
              type: 'select',
              label: 'Provider',
              options: ['gtx', 'ollama'],
              optionLabels: { ollama: 'Ollama (Local LLM)' },
              default: 'gtx',
            },
            {
              key: 'host',
              type: 'string',
              label: 'Host',
              visibleWhen: { field: 'provider', equals: 'ollama' },
            },
            {
              key: 'note',
              type: 'string',
              label: 'Note',
              visibleWhen: { field: 'provider', oneOf: ['gtx', 'ollama'] },
            },
          ],
        },
      ],
    }),
    'valid-conditional.json',
    condErrors
  );
  assert.deepEqual(condErrors, []);

  // invalid visibleWhen / optionLabels / FORBIDDEN_KEYS parity rejections
  const badConditionalCases = [
    [
      'unknown visibleWhen.field',
      { configSchema: [{ key: 'x', type: 'string', label: 'X', visibleWhen: { field: 'missing', equals: 'a' } }] },
    ],
    [
      'self-reference',
      { configSchema: [{ key: 'x', type: 'string', label: 'X', visibleWhen: { field: 'x', equals: 'a' } }] },
    ],
    [
      'dependency cycle',
      {
        configSchema: [
          { key: 'a', type: 'string', label: 'A', visibleWhen: { field: 'b', equals: '1' } },
          { key: 'b', type: 'string', label: 'B', visibleWhen: { field: 'a', equals: '1' } },
        ],
      },
    ],
    [
      'both equals and oneOf',
      {
        configSchema: [
          { key: 'p', type: 'string', label: 'P' },
          { key: 'x', type: 'string', label: 'X', visibleWhen: { field: 'p', equals: 'a', oneOf: ['a'] } },
        ],
      },
    ],
    [
      'neither equals nor oneOf',
      {
        configSchema: [
          { key: 'p', type: 'string', label: 'P' },
          { key: 'x', type: 'string', label: 'X', visibleWhen: { field: 'p' } },
        ],
      },
    ],
    [
      'empty oneOf',
      {
        configSchema: [
          { key: 'p', type: 'string', label: 'P' },
          { key: 'x', type: 'string', label: 'X', visibleWhen: { field: 'p', oneOf: [] } },
        ],
      },
    ],
    [
      'forbidden __proto__ key',
      { configSchema: [{ key: 'x', type: 'string', label: 'X', visibleWhen: { field: '__proto__', equals: 'a' } }] },
    ],
    [
      'forbidden constructor key',
      { configSchema: [{ key: 'x', type: 'string', label: 'X', visibleWhen: { field: 'constructor', equals: 'a' } }] },
    ],
    [
      'forbidden prototype key',
      { configSchema: [{ key: 'x', type: 'string', label: 'X', visibleWhen: { field: 'prototype', equals: 'a' } }] },
    ],
    [
      'empty optionLabels value',
      { configSchema: [{ key: 'p', type: 'select', label: 'P', options: ['a'], optionLabels: { a: '' } }] },
    ],
    [
      'whitespace optionLabels value',
      { configSchema: [{ key: 'p', type: 'select', label: 'P', options: ['a'], optionLabels: { a: '   ' } }] },
    ],
    [
      'null byte optionLabels value',
      { configSchema: [{ key: 'p', type: 'select', label: 'P', options: ['a'], optionLabels: { a: 'a\0b' } }] },
    ],
    [
      'optionLabels key missing from static options',
      { configSchema: [{ key: 'p', type: 'select', label: 'P', options: ['a'], optionLabels: { missing: 'M' } }] },
    ],
  ];

  for (const [label, patch] of badConditionalCases) {
    assertValidateManifestFails(
      makeStrategyFreeManifest({
        id: 'bad-cond',
        variants: [validVariant],
        ...patch,
      }),
      `bad-cond-${label}.json`
    );
  }
});

test('all existing manifests in addons/ pass build-registry.mjs --check', () => {
  const result = spawnSync(process.execPath, [BUILD_REGISTRY_SCRIPT, '--check'], {
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
});
