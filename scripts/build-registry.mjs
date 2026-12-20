#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { parseAddonManifest } from './vendor/manifest-validator.mjs';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ADDONS_DIR = path.join(ROOT_DIR, 'addons');
const REGISTRY_PATH = path.join(ROOT_DIR, 'registry.json');

export function validateManifest(manifest, fileName, errors) {
  const fileLabel = `addons/${fileName}`;
  let parsed;
  try {
    parsed = parseAddonManifest(manifest, { source: 'registry' });
  } catch (err) {
    errors.push(`${fileLabel}: ${err instanceof Error ? err.message : String(err)}`);
    return;
  }

  if (`${parsed.id}.json` !== fileName) {
    errors.push(`${fileLabel}: filename must match id ("${parsed.id}.json")`);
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
