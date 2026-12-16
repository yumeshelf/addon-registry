#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ALLOWED_OFFICIAL_HOSTS = new Set(['github.com', 'raw.githubusercontent.com']);
const REPO_SEGMENT_RE = /^[A-Za-z0-9_.-]+$/;
const ADDON_MANIFEST_PATH_RE = /^addons\/[a-z0-9][a-z0-9-]{1,63}\.json$/;
const OPTIONAL_DOC_URL_FIELDS = ['readmeUrl', 'changelogUrl', 'licenseUrl'];

/**
 * Strictly validates that a URL targets an official `yumeshelf/*` repository on
 * `github.com` or `raw.githubusercontent.com` over HTTPS without embedded credentials
 * or empty `<repo>` segments.
 *
 * @param {string} rawUrl
 * @returns {boolean}
 */
export function isOfficialYumeShelfUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || rawUrl.trim().length === 0) {
    return false;
  }

  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }

  if (parsed.protocol !== 'https:') {
    return false;
  }
  if (parsed.username !== '' || parsed.password !== '') {
    return false;
  }
  if (parsed.port !== '') {
    return false;
  }
  if (!ALLOWED_OFFICIAL_HOSTS.has(parsed.hostname.toLowerCase())) {
    return false;
  }

  const segments = parsed.pathname.split('/').filter(Boolean);
  if (segments.length < 2) {
    return false;
  }

  const [org, repo] = segments;
  if (org.toLowerCase() !== 'yumeshelf') {
    return false;
  }
  if (!repo || repo === '.' || repo === '..' || !REPO_SEGMENT_RE.test(repo)) {
    return false;
  }

  return true;
}

/**
 * Evaluates whether a parsed add-on manifest qualifies as an official `yumeshelf/*`
 * manifest eligible for trusted auto-merge.
 *
 * @param {unknown} manifest
 * @returns {boolean}
 */
export function isTrustedOfficialManifest(manifest) {
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    return false;
  }

  if (!isOfficialYumeShelfUrl(manifest.repositoryUrl)) {
    return false;
  }

  for (const field of OPTIONAL_DOC_URL_FIELDS) {
    if (manifest[field] !== undefined && !isOfficialYumeShelfUrl(manifest[field])) {
      return false;
    }
  }

  if (manifest.variants !== undefined && !Array.isArray(manifest.variants)) {
    return false;
  }

  const variants = Array.isArray(manifest.variants) ? manifest.variants : [];
  for (const variant of variants) {
    if (!variant || typeof variant !== 'object' || Array.isArray(variant)) {
      return false;
    }
    if (!isOfficialYumeShelfUrl(variant.downloadUrl)) {
      return false;
    }
  }

  return true;
}

/**
 * Checks that a changed-files list is non-empty and contains exclusively
 * `addons/<id>.json` manifest paths.
 *
 * @param {readonly string[]} filePaths
 * @returns {boolean}
 */
export function isOnlyAddonManifestPaths(filePaths) {
  if (!Array.isArray(filePaths) || filePaths.length === 0) {
    return false;
  }
  return filePaths.every((p) => typeof p === 'string' && ADDON_MANIFEST_PATH_RE.test(p));
}

async function readStdinText() {
  const chunks = [];
  for await (const chunk of process.stdin) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function runCli() {
  const args = process.argv.slice(2);
  if (args.includes('--stdin')) {
    const raw = await readStdinText();
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (err) {
      console.error(`Invalid manifest JSON from stdin: ${err.message}`);
      process.exit(1);
    }
    if (!isTrustedOfficialManifest(parsed)) {
      console.error('Manifest does not meet official yumeshelf/* auto-merge trust criteria.');
      process.exit(1);
    }
    console.log(`Trusted official manifest verified (${parsed.id ?? 'unknown'}).`);
    return;
  }

  const files = args.filter((arg) => arg !== '--files');
  if (files.length === 0) {
    console.error('Usage: node scripts/trusted-automerge-check.mjs --files <path...> | --stdin');
    process.exit(1);
  }

  for (const filePath of files) {
    let parsed;
    try {
      parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    } catch (err) {
      console.error(`${filePath}: invalid JSON (${err.message})`);
      process.exit(1);
    }
    if (!isTrustedOfficialManifest(parsed)) {
      console.error(`${filePath}: does not meet official yumeshelf/* auto-merge trust criteria.`);
      process.exit(1);
    }
  }

  console.log(`Verified ${files.length} official yumeshelf/* manifest(s) for trusted auto-merge.`);
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  await runCli();
}
