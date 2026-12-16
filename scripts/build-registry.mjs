#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ADDONS_DIR = path.join(ROOT_DIR, 'addons');
const REGISTRY_PATH = path.join(ROOT_DIR, 'registry.json');

const ADDON_ID_RE = /^[a-z0-9][a-z0-9-]{1,63}$/;
const SHA256_RE = /^[a-fA-F0-9]{64}$/;
const SEMVER_RE =
  /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
const BLOCKED_TASK_SCRIPT_RE = /\.(?:bat|cmd)$/i;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

const VALID_CATEGORIES = new Set([
  'translation',
  'utility',
  'performance',
  'visual',
  'audio',
  'other',
]);
const VALID_STRATEGIES = new Set(['launch-args', 'shim', 'companion', 'composite', 'task']);
const VALID_OS = new Set(['win32', 'linux', 'darwin']);
const VALID_ARCH = new Set(['x64', 'arm64', 'x86']);
const VALID_ENGINES = new Set([
  'Unity',
  'RPGM',
  "Ren'Py",
  'Wolf RPG',
  'Unreal Engine',
  'Godot',
  'Flash',
  'HTML',
  'Java',
  'QSP',
  'RAGS',
  'ADRIFT',
  'Tads',
  'Others',
]);

function checkNoForbiddenKeys(value, fileLabel, errors, seen = new Set()) {
  if (value === null || typeof value !== 'object') return;
  if (seen.has(value)) return;
  seen.add(value);
  if (Array.isArray(value)) {
    for (const item of value) checkNoForbiddenKeys(item, fileLabel, errors, seen);
    return;
  }
  for (const key of Object.keys(value)) {
    if (FORBIDDEN_KEYS.has(key)) {
      errors.push(`${fileLabel}: forbidden key "${key}"`);
    }
    checkNoForbiddenKeys(value[key], fileLabel, errors, seen);
  }
}

function isNonEmptyString(val) {
  return typeof val === 'string' && val.trim().length > 0;
}

function validateHttpsUrl(val, field, fileLabel, errors) {
  if (!isNonEmptyString(val)) {
    errors.push(`${fileLabel}: "${field}" must be a non-empty https: URL`);
    return;
  }
  try {
    const parsed = new URL(val);
    if (parsed.protocol !== 'https:') {
      errors.push(`${fileLabel}: "${field}" must use https: protocol (got ${parsed.protocol})`);
    }
  } catch {
    errors.push(`${fileLabel}: "${field}" is not a valid URL`);
  }
}

function validateRelativePath(val, field, fileLabel, errors) {
  if (!isNonEmptyString(val)) {
    errors.push(`${fileLabel}: "${field}" must be a non-empty relative path`);
    return;
  }
  if (val.includes('\0') || val.startsWith('/') || val.startsWith('\\') || /^[a-zA-Z]:/.test(val)) {
    errors.push(`${fileLabel}: "${field}" must be a relative path without drive/UNC prefix`);
    return;
  }
  if (val.split(/[\\/]/).includes('..')) {
    errors.push(`${fileLabel}: "${field}" must not contain ".." segments`);
  }
}

function validateExternalExecutable(ext, fileLabel, errors) {
  if (!ext || typeof ext !== 'object' || Array.isArray(ext)) {
    errors.push(`${fileLabel}: "externalExecutable" must be an object`);
    return;
  }
  if (!isNonEmptyString(ext.label)) {
    errors.push(`${fileLabel}: "externalExecutable.label" must be a non-empty string`);
  }
  if (ext.description !== undefined && !isNonEmptyString(ext.description)) {
    errors.push(`${fileLabel}: "externalExecutable.description" must be a non-empty string`);
  }
  if (ext.allowedFileNames !== undefined) {
    if (!Array.isArray(ext.allowedFileNames) || ext.allowedFileNames.length === 0) {
      errors.push(`${fileLabel}: "externalExecutable.allowedFileNames" must be a non-empty string array`);
    } else {
      ext.allowedFileNames.forEach((name, idx) => {
        const field = `externalExecutable.allowedFileNames[${idx}]`;
        if (!isNonEmptyString(name)) {
          errors.push(`${fileLabel}: "${field}" must be a non-empty string`);
          return;
        }
        if (
          name.includes('\0') ||
          name.includes('/') ||
          name.includes('\\') ||
          name.includes(':') ||
          name === '.' ||
          name === '..' ||
          name.includes('..')
        ) {
          errors.push(`${fileLabel}: "${field}" must be a plain filename without separators or traversal`);
          return;
        }
        if (BLOCKED_TASK_SCRIPT_RE.test(name)) {
          errors.push(`${fileLabel}: "${field}" forbids .bat/.cmd scripts`);
        }
      });
    }
  }
  if (ext.required !== undefined && typeof ext.required !== 'boolean') {
    errors.push(`${fileLabel}: "externalExecutable.required" must be a boolean`);
  }
}

function validateVariant(variant, idx, strategy, hasExternalExecutable, fileLabel, errors) {
  const prefix = `variants[${idx}]`;
  if (!variant || typeof variant !== 'object' || Array.isArray(variant)) {
    errors.push(`${fileLabel}: ${prefix} must be an object`);
    return;
  }
  validateHttpsUrl(variant.downloadUrl, `${prefix}.downloadUrl`, fileLabel, errors);
  if (typeof variant.sha256 !== 'string' || !SHA256_RE.test(variant.sha256)) {
    errors.push(`${fileLabel}: ${prefix}.sha256 must be a 64-char hex string`);
  }
  if (variant.os !== undefined) {
    if (!Array.isArray(variant.os) || variant.os.length === 0 || !variant.os.every((o) => VALID_OS.has(o))) {
      errors.push(`${fileLabel}: ${prefix}.os must be a non-empty array of win32|linux|darwin`);
    }
  }
  if (variant.arch !== undefined) {
    if (
      !Array.isArray(variant.arch) ||
      variant.arch.length === 0 ||
      !variant.arch.every((a) => VALID_ARCH.has(a))
    ) {
      errors.push(`${fileLabel}: ${prefix}.arch must be a non-empty array of x64|arm64|x86`);
    }
  }
  if (variant.shimFiles !== undefined) {
    if (!Array.isArray(variant.shimFiles) || variant.shimFiles.length === 0) {
      errors.push(`${fileLabel}: ${prefix}.shimFiles must be a non-empty string array`);
    } else {
      variant.shimFiles.forEach((f, i) =>
        validateRelativePath(f, `${prefix}.shimFiles[${i}]`, fileLabel, errors)
      );
    }
  }
  if (variant.entryPoint !== undefined) {
    validateRelativePath(variant.entryPoint, `${prefix}.entryPoint`, fileLabel, errors);
  }

  if (strategy === 'shim' && (!Array.isArray(variant.shimFiles) || variant.shimFiles.length === 0)) {
    errors.push(`${fileLabel}: strategy "shim" requires ${prefix}.shimFiles`);
  }
  if (
    (strategy === 'companion' || strategy === 'task') &&
    !hasExternalExecutable &&
    !isNonEmptyString(variant.entryPoint)
  ) {
    errors.push(`${fileLabel}: strategy "${strategy}" requires ${prefix}.entryPoint`);
  }
  if (strategy === 'task' && typeof variant.entryPoint === 'string' && BLOCKED_TASK_SCRIPT_RE.test(variant.entryPoint)) {
    errors.push(`${fileLabel}: strategy "task" forbids .bat/.cmd entryPoint on ${prefix}`);
  }
}

export function validateManifest(manifest, fileName, errors) {
  const fileLabel = `addons/${fileName}`;
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    errors.push(`${fileLabel}: root must be a JSON object`);
    return;
  }
  checkNoForbiddenKeys(manifest, fileLabel, errors);

  if (manifest.manifestVersion !== 1) {
    errors.push(`${fileLabel}: "manifestVersion" must be 1`);
  }
  if (!isNonEmptyString(manifest.id) || !ADDON_ID_RE.test(manifest.id)) {
    errors.push(`${fileLabel}: invalid "id" (expected /^[a-z0-9][a-z0-9-]{1,63}$/)`);
  } else if (`${manifest.id}.json` !== fileName) {
    errors.push(`${fileLabel}: filename must match id ("${manifest.id}.json")`);
  }

  for (const reqStr of ['name', 'author', 'description']) {
    if (!isNonEmptyString(manifest[reqStr])) {
      errors.push(`${fileLabel}: "${reqStr}" must be a non-empty string`);
    }
  }
  if (!isNonEmptyString(manifest.version) || !SEMVER_RE.test(manifest.version)) {
    errors.push(`${fileLabel}: "version" must be valid SemVer 2.0.0`);
  }
  if (manifest.minAppVersion !== undefined) {
    if (!isNonEmptyString(manifest.minAppVersion) || !SEMVER_RE.test(manifest.minAppVersion)) {
      errors.push(`${fileLabel}: "minAppVersion" must be valid SemVer 2.0.0`);
    }
  }

  for (const urlField of ['authorUrl', 'repositoryUrl', 'readmeUrl', 'changelogUrl', 'licenseUrl']) {
    if (manifest[urlField] !== undefined) {
      validateHttpsUrl(manifest[urlField], urlField, fileLabel, errors);
    }
  }

  if (!VALID_CATEGORIES.has(manifest.category)) {
    errors.push(`${fileLabel}: invalid "category" "${String(manifest.category)}"`);
  }
  if (!VALID_STRATEGIES.has(manifest.strategy)) {
    errors.push(`${fileLabel}: invalid "strategy" "${String(manifest.strategy)}"`);
  }

  if (!Array.isArray(manifest.engineCompatibility) || manifest.engineCompatibility.length === 0) {
    errors.push(`${fileLabel}: "engineCompatibility" must be a non-empty array`);
  } else {
    manifest.engineCompatibility.forEach((rule, idx) => {
      if (typeof rule === 'string') {
        if (!VALID_ENGINES.has(rule)) {
          errors.push(`${fileLabel}: unknown engine tag "${rule}" at engineCompatibility[${idx}]`);
        }
      } else if (rule && typeof rule === 'object' && !Array.isArray(rule)) {
        if (!VALID_ENGINES.has(rule.tag)) {
          errors.push(`${fileLabel}: unknown engine tag "${String(rule.tag)}" at engineCompatibility[${idx}].tag`);
        }
        if (
          rule.variants !== undefined &&
          (!Array.isArray(rule.variants) || rule.variants.length === 0 || !rule.variants.every(isNonEmptyString))
        ) {
          errors.push(`${fileLabel}: engineCompatibility[${idx}].variants must be a non-empty string array`);
        }
      } else {
        errors.push(`${fileLabel}: invalid rule at engineCompatibility[${idx}]`);
      }
    });
  }

  const hasExternalExecutable = manifest.externalExecutable !== undefined;
  if (hasExternalExecutable) {
    validateExternalExecutable(manifest.externalExecutable, fileLabel, errors);
  }

  const allowEmptyOrOmittedVariants =
    (manifest.strategy === 'companion' || manifest.strategy === 'task') && hasExternalExecutable;
  const requiresVariants =
    ['shim', 'companion', 'composite', 'task'].includes(manifest.strategy) && !allowEmptyOrOmittedVariants;
  if (requiresVariants) {
    if (!Array.isArray(manifest.variants) || manifest.variants.length === 0) {
      errors.push(`${fileLabel}: strategy "${manifest.strategy}" requires non-empty "variants" array`);
    }
  }
  if (manifest.variants !== undefined) {
    if (!Array.isArray(manifest.variants)) {
      errors.push(`${fileLabel}: "variants" must be an array`);
    } else if (manifest.variants.length === 0) {
      if (!allowEmptyOrOmittedVariants) {
        errors.push(`${fileLabel}: "variants" must be a non-empty array`);
      }
    } else {
      manifest.variants.forEach((v, i) =>
        validateVariant(v, i, manifest.strategy, hasExternalExecutable, fileLabel, errors)
      );
    }
  }
  if (manifest.strategy === 'task') {
    if (!Array.isArray(manifest.actions) || manifest.actions.length === 0) {
      errors.push(`${fileLabel}: strategy "task" requires non-empty "actions" array`);
    }
  }
}

function main() {
  const checkOnly = process.argv.includes('--check');
  const addonsDirFlagIdx = process.argv.indexOf('--addons-dir');
  const addonsDir =
    addonsDirFlagIdx !== -1 && process.argv[addonsDirFlagIdx + 1]
      ? path.resolve(process.argv[addonsDirFlagIdx + 1])
      : ADDONS_DIR;

  if (!fs.existsSync(addonsDir)) {
    console.error(`Missing addons directory: ${addonsDir}`);
    process.exit(1);
  }

  const entries = fs.readdirSync(addonsDir, { withFileTypes: true });
  const errors = [];
  const manifests = [];
  const seenIds = new Set();

  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.json')) {
      errors.push(`addons/${entry.name}: only "<id>.json" manifest files are allowed in addons/`);
      continue;
    }
    const filePath = path.join(addonsDir, entry.name);
    let parsed;
    try {
      parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    } catch (err) {
      errors.push(`addons/${entry.name}: invalid JSON (${err.message})`);
      continue;
    }
    validateManifest(parsed, entry.name, errors);
    if (typeof parsed?.id === 'string') {
      if (seenIds.has(parsed.id)) {
        errors.push(`addons/${entry.name}: duplicate add-on id "${parsed.id}"`);
      }
      seenIds.add(parsed.id);
    }
    manifests.push(parsed);
  }

  if (errors.length > 0) {
    console.error('Registry validation failed:');
    for (const err of errors) console.error(`  - ${err}`);
    process.exit(1);
  }

  manifests.sort((a, b) => a.id.localeCompare(b.id));
  const compiled = `${JSON.stringify({ schemaVersion: 1, addons: manifests }, null, 2)}\n`;

  if (checkOnly) {
    console.log(`Validated ${manifests.length} add-on manifest(s) in addons/.`);
    return;
  }

  fs.writeFileSync(REGISTRY_PATH, compiled, 'utf8');
  console.log(`Built registry.json with ${manifests.length} add-on(s).`);
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  main();
}
