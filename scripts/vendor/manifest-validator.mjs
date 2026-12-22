import path from 'node:path';

// AUTO-GENERATED from @yumeshelf/addons. DO NOT EDIT BY HAND.


// src/errors.ts
var ADDON_ERROR_BRAND = /* @__PURE__ */ Symbol.for("@yumeshelf/addons/AddonError");
var INSPECT_CUSTOM = /* @__PURE__ */ Symbol.for("nodejs.util.inspect.custom");
var SENSITIVE_KEY_PATTERN = /^(authorization|token|secret|password|apikey|api_key|cookie)$/i;
var URL_USERINFO_PATTERN = /([a-z][a-z0-9+.-]*:\/\/)([^/@\s]+)@/gi;
var MAX_REDACT_DEPTH = 8;
function redactString(value) {
  return value.replace(URL_USERINFO_PATTERN, "$1[REDACTED]@");
}
function sanitizeValue(value, seen, depth) {
  if (typeof value === "string") {
    return redactString(value);
  }
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (seen.has(value)) {
    return "[Circular]";
  }
  if (depth >= MAX_REDACT_DEPTH) {
    return "[Truncated]";
  }
  seen.add(value);
  try {
    if (Array.isArray(value)) {
      return value.map((item) => sanitizeValue(item, seen, depth + 1));
    }
    const out = {};
    for (const [key, entry] of Object.entries(value)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        out[key] = "[REDACTED]";
      } else {
        out[key] = sanitizeValue(entry, seen, depth + 1);
      }
    }
    return out;
  } finally {
    seen.delete(value);
  }
}
var AddonError = class extends Error {
  constructor(code, message, details, options) {
    super(message, options);
    this.code = code;
    this.details = details;
    this.name = "AddonError";
  }
  code;
  details;
  [ADDON_ERROR_BRAND] = true;
  toJSON() {
    const result = {
      name: this.name,
      code: this.code,
      message: redactString(this.message)
    };
    if (this.details !== void 0) {
      result.details = sanitizeValue(this.details, /* @__PURE__ */ new Set(), 0);
    }
    return result;
  }
  [INSPECT_CUSTOM]() {
    return this.toJSON();
  }
};

// src/path-utils.ts
var SESSION_FILE_BASENAME = ".yumeshelf-session.json";
var SESSION_CORRUPT_PREFIX = ".yumeshelf-session.json.corrupt.";
var DEFAULT_ITEM_DESCRIPTOR_BASENAME = ".yumeshelf-item.json";
var DEFAULT_SHIM_BAK_SUFFIX = ".yumeshelf-bak";
var DEFAULT_SWAP_ORIG_SUFFIX = ".yumeshelf-orig";
function isReservedHostArtifact(relPath, options) {
  const normalized = relPath.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "").normalize("NFC").toLowerCase();
  if (normalized.length === 0) {
    return false;
  }
  if (normalized === SESSION_FILE_BASENAME || normalized.startsWith(SESSION_CORRUPT_PREFIX)) {
    return true;
  }
  if (!options?.allowDefaultDescriptorFile && normalized === DEFAULT_ITEM_DESCRIPTOR_BASENAME) {
    return true;
  }
  const segments = normalized.split("/");
  const baseName = segments[segments.length - 1];
  const normDescriptor = options?.descriptorFile?.normalize("NFC").toLowerCase();
  if (normDescriptor !== void 0 && baseName === normDescriptor) {
    return true;
  }
  const normBackupSuffix = (options?.backupSuffix ?? DEFAULT_SWAP_ORIG_SUFFIX).normalize("NFC").toLowerCase();
  for (const seg of segments) {
    if (seg.endsWith(DEFAULT_SHIM_BAK_SUFFIX) || normBackupSuffix.length > 0 && seg.endsWith(normBackupSuffix)) {
      return true;
    }
  }
  return false;
}

// src/items-manifest-parser.ts
var DEFAULT_SWAP_BACKUP_SUFFIX = ".yumeshelf-orig";
var MAX_ITEM_CATEGORIES = 16;
var MAX_ITEM_PATTERNS = 16;
var MAX_ITEM_PATHS = 16;
var RESERVED_ACTIONS_TAB_TOKEN = "actions_tab";
var ITEM_CATEGORY_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;
var BACKUP_SUFFIX_PATTERN = /^\.[A-Za-z0-9][A-Za-z0-9._-]{1,31}$/;
var CONTROL_CHAR_PATTERN = /[\u0000-\u001f\u007f]/;
var WINDOWS_RESERVED_DEVICE_RE = /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\..*)?$/i;
var FORBIDDEN_KEYS = /* @__PURE__ */ new Set(["__proto__", "constructor", "prototype"]);
var SESSION_CORRUPT_PREFIX2 = ".yumeshelf-session.json.corrupt.";
function assertStrictPlainObj(value, field) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new AddonError("MANIFEST_INVALID", `Field "${field}" must be a plain object`);
  }
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) {
    throw new AddonError("MANIFEST_INVALID", `Field "${field}" must be a plain object`);
  }
  return value;
}
function assertNonEmptyTrimmedString(value, field) {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new AddonError("MANIFEST_INVALID", `Field "${field}" must be a non-empty string`);
  }
  return value;
}
function assertSafeSegment(segment, field) {
  if (segment.length === 0) {
    throw new AddonError("MANIFEST_INVALID", `Field "${field}" must not contain empty path segments`);
  }
  if (segment === "." || segment === "..") {
    throw new AddonError("MANIFEST_INVALID", `Field "${field}" must not contain "." or ".." segments`);
  }
  if (CONTROL_CHAR_PATTERN.test(segment)) {
    throw new AddonError("MANIFEST_INVALID", `Field "${field}" must not contain control characters`);
  }
  if (segment.endsWith(".") || segment.endsWith(" ")) {
    throw new AddonError(
      "MANIFEST_INVALID",
      `Field "${field}" segment "${segment}" must not end with a dot or space`
    );
  }
  if (WINDOWS_RESERVED_DEVICE_RE.test(segment)) {
    throw new AddonError(
      "MANIFEST_INVALID",
      `Field "${field}" segment "${segment}" uses a reserved Windows device name`
    );
  }
}
function assertSafeRelativePosixPath(value, field) {
  if (typeof value !== "string" || value.length === 0) {
    throw new AddonError("MANIFEST_INVALID", `Field "${field}" must be a non-empty relative POSIX path`);
  }
  if (CONTROL_CHAR_PATTERN.test(value)) {
    throw new AddonError("MANIFEST_INVALID", `Field "${field}" must not contain control characters`);
  }
  if (value.includes("\\") || value.includes(":")) {
    throw new AddonError(
      "MANIFEST_INVALID",
      `Field "${field}" must be a relative POSIX path without backslashes or colons`
    );
  }
  if (value.startsWith("/") || value.endsWith("/")) {
    throw new AddonError(
      "MANIFEST_INVALID",
      `Field "${field}" must not have a leading or trailing "/"`
    );
  }
  const segments = value.split("/");
  for (const seg of segments) {
    assertSafeSegment(seg, field);
  }
  return value;
}
function assertSafeDescriptorFile(value, field, backupSuffix) {
  if (typeof value !== "string" || value.length === 0) {
    throw new AddonError("MANIFEST_INVALID", `Field "${field}" must be a non-empty filename`);
  }
  if (value.includes("/") || value.includes("\\") || value.includes(":")) {
    throw new AddonError(
      "MANIFEST_INVALID",
      `Field "${field}" must be a single safe filename without path separators or colons`
    );
  }
  assertSafeSegment(value, field);
  if (isReservedHostArtifact(value, {
    backupSuffix,
    allowDefaultDescriptorFile: true
  })) {
    throw new AddonError(
      "MANIFEST_INVALID",
      `Field "${field}" conflicts with a reserved host artifact filename ("${value}")`
    );
  }
  return value;
}
function foldPosixKey(rawPath) {
  const parts = rawPath.replace(/\\/g, "/").split("/");
  const normalized = [];
  for (const part of parts) {
    if (part === "" || part === ".") {
      continue;
    }
    normalized.push(part);
  }
  return normalized.join("/").normalize("NFC").toLowerCase();
}
function hasPathOverlap(a, b) {
  const ka = foldPosixKey(a);
  const kb = foldPosixKey(b);
  if (ka.length === 0 || kb.length === 0) {
    return false;
  }
  return ka === kb || ka.startsWith(`${kb}/`) || kb.startsWith(`${ka}/`);
}
function splitPatternParts(pattern) {
  const slashIdx = pattern.lastIndexOf("/");
  const parentDir = slashIdx === -1 ? "" : pattern.slice(0, slashIdx);
  const lastSeg = slashIdx === -1 ? pattern : pattern.slice(slashIdx + 1);
  if (lastSeg.endsWith("*")) {
    return {
      parentDir,
      prefix: lastSeg.slice(0, -1),
      hasWildcard: true
    };
  }
  return {
    parentDir,
    prefix: lastSeg,
    hasWildcard: false
  };
}
function assertSafeDirectoryPattern(value, field, root, backupSuffix, descriptorFile) {
  if (typeof value !== "string" || value.length === 0) {
    throw new AddonError("MANIFEST_INVALID", `Field "${field}" must be a non-empty pattern`);
  }
  if (CONTROL_CHAR_PATTERN.test(value)) {
    throw new AddonError("MANIFEST_INVALID", `Field "${field}" must not contain control characters`);
  }
  if (value.includes("\\") || value.includes(":")) {
    throw new AddonError(
      "MANIFEST_INVALID",
      `Field "${field}" must be a relative POSIX pattern without backslashes or colons`
    );
  }
  if (value.startsWith("/") || value.endsWith("/")) {
    throw new AddonError(
      "MANIFEST_INVALID",
      `Field "${field}" must not have a leading or trailing "/"`
    );
  }
  const starCount = (value.match(/\*/g) ?? []).length;
  if (starCount > 1) {
    throw new AddonError(
      "MANIFEST_INVALID",
      `Field "${field}" may contain at most one trailing "*" wildcard`
    );
  }
  const segments = value.split("/");
  for (let i = 0; i < segments.length - 1; i++) {
    if (segments[i].includes("*")) {
      throw new AddonError(
        "MANIFEST_INVALID",
        `Field "${field}" wildcard "*" is only permitted in the final path segment`
      );
    }
    assertSafeSegment(segments[i], field);
  }
  const lastSeg = segments[segments.length - 1];
  if (starCount === 1) {
    if (!lastSeg.endsWith("*") || lastSeg === "*") {
      throw new AddonError(
        "MANIFEST_INVALID",
        `Field "${field}" wildcard "*" must follow a non-empty prefix at the end of the final segment`
      );
    }
    const prefix = lastSeg.slice(0, -1);
    if (prefix === "." || prefix === "..") {
      throw new AddonError(
        "MANIFEST_INVALID",
        `Field "${field}" must not use "." or ".." as a wildcard prefix`
      );
    }
    if (prefix.endsWith(" ")) {
      throw new AddonError(
        "MANIFEST_INVALID",
        `Field "${field}" wildcard prefix must not end with a space`
      );
    }
  } else {
    assertSafeSegment(lastSeg, field);
  }
  if (root === "gameDir") {
    const { parentDir, prefix } = splitPatternParts(value);
    const prefixRelPath = parentDir === "" ? prefix : `${parentDir}/${prefix}`;
    if (isReservedHostArtifact(prefixRelPath, {
      backupSuffix,
      descriptorFile
    })) {
      throw new AddonError(
        "MANIFEST_INVALID",
        `Field "${field}" overlaps a reserved host artifact ("${value}")`
      );
    }
    if (parentDir === "") {
      const normP = prefix.normalize("NFC").toLowerCase();
      if (normP.startsWith(SESSION_CORRUPT_PREFIX2) || SESSION_CORRUPT_PREFIX2.startsWith(normP)) {
        throw new AddonError(
          "MANIFEST_INVALID",
          `Field "${field}" overlaps the session quarantine prefix ("${value}")`
        );
      }
    }
  }
  return value;
}
function parseCleanOnExitDefault(value) {
  if (typeof value !== "boolean") {
    throw new AddonError("MANIFEST_INVALID", 'Field "cleanOnExitDefault" must be a boolean');
  }
  return value;
}
function preExtractSwapBackupSuffix(rawDirectorySwap) {
  if (rawDirectorySwap === void 0) {
    return DEFAULT_SWAP_BACKUP_SUFFIX;
  }
  const obj = assertStrictPlainObj(rawDirectorySwap, "directorySwap");
  if (obj.backupSuffix === void 0) {
    return DEFAULT_SWAP_BACKUP_SUFFIX;
  }
  if (typeof obj.backupSuffix !== "string" || !BACKUP_SUFFIX_PATTERN.test(obj.backupSuffix)) {
    throw new AddonError(
      "MANIFEST_INVALID",
      `Field "directorySwap.backupSuffix" must match ${BACKUP_SUFFIX_PATTERN.toString()}`
    );
  }
  return obj.backupSuffix;
}
function parseItemsSchema(value, options) {
  const backupSuffix = options?.backupSuffix ?? DEFAULT_SWAP_BACKUP_SUFFIX;
  if (!Array.isArray(value) || value.length === 0) {
    throw new AddonError("MANIFEST_INVALID", 'Field "itemsSchema" must be a non-empty array');
  }
  if (value.length > MAX_ITEM_CATEGORIES) {
    throw new AddonError(
      "MANIFEST_INVALID",
      `Field "itemsSchema" exceeds maximum of ${MAX_ITEM_CATEGORIES} categories`
    );
  }
  const seenIds = /* @__PURE__ */ new Set();
  const selectableAsKeys = /* @__PURE__ */ new Set();
  const categories = [];
  for (let i = 0; i < value.length; i++) {
    const field = `itemsSchema[${i}]`;
    const obj = assertStrictPlainObj(value[i], field);
    const id = assertNonEmptyTrimmedString(obj.id, `${field}.id`);
    if (!ITEM_CATEGORY_ID_PATTERN.test(id)) {
      throw new AddonError(
        "MANIFEST_INVALID",
        `Invalid item category id "${id}" at ${field}.id (must match ${ITEM_CATEGORY_ID_PATTERN.toString()})`
      );
    }
    if (seenIds.has(id)) {
      throw new AddonError("MANIFEST_INVALID", `Duplicate item category id "${id}" at ${field}.id`);
    }
    seenIds.add(id);
    const label = assertNonEmptyTrimmedString(obj.label, `${field}.label`);
    const description = obj.description !== void 0 ? assertNonEmptyTrimmedString(obj.description, `${field}.description`) : void 0;
    if (obj.root !== "gameDir" && obj.root !== "addonDataDir") {
      throw new AddonError(
        "MANIFEST_INVALID",
        `Invalid root "${String(obj.root)}" at ${field}.root (expected "gameDir" or "addonDataDir")`
      );
    }
    const root = obj.root;
    const base = {
      id,
      label,
      ...description !== void 0 ? { description } : {}
    };
    if (obj.kind === "directory-pattern") {
      if (obj.paths !== void 0) {
        throw new AddonError(
          "MANIFEST_INVALID",
          `Field "${field}.paths" is forbidden for kind "directory-pattern"`
        );
      }
      const descriptorFile = obj.descriptorFile !== void 0 ? assertSafeDescriptorFile(obj.descriptorFile, `${field}.descriptorFile`, backupSuffix) : void 0;
      if (!Array.isArray(obj.patterns) || obj.patterns.length === 0) {
        throw new AddonError(
          "MANIFEST_INVALID",
          `Field "${field}.patterns" must be a non-empty array for kind "directory-pattern"`
        );
      }
      if (obj.patterns.length > MAX_ITEM_PATTERNS) {
        throw new AddonError(
          "MANIFEST_INVALID",
          `Field "${field}.patterns" exceeds maximum of ${MAX_ITEM_PATTERNS} entries`
        );
      }
      const patterns = obj.patterns.map(
        (p, j) => assertSafeDirectoryPattern(p, `${field}.patterns[${j}]`, root, backupSuffix, descriptorFile)
      );
      let selectableAs;
      if (obj.selectableAs !== void 0) {
        selectableAs = assertNonEmptyTrimmedString(obj.selectableAs, `${field}.selectableAs`);
        if (FORBIDDEN_KEYS.has(selectableAs)) {
          throw new AddonError(
            "MANIFEST_INVALID",
            `Forbidden key "${selectableAs}" at ${field}.selectableAs`
          );
        }
        if (selectableAsKeys.has(selectableAs)) {
          throw new AddonError(
            "MANIFEST_INVALID",
            `Duplicate selectableAs binding "${selectableAs}" at ${field}.selectableAs`
          );
        }
        selectableAsKeys.add(selectableAs);
      }
      categories.push({
        ...base,
        kind: "directory-pattern",
        root,
        patterns,
        ...descriptorFile !== void 0 ? { descriptorFile } : {},
        ...selectableAs !== void 0 ? { selectableAs } : {}
      });
      continue;
    }
    if (obj.kind === "path") {
      if (obj.patterns !== void 0) {
        throw new AddonError("MANIFEST_INVALID", `Field "${field}.patterns" is forbidden for kind "path"`);
      }
      if (obj.descriptorFile !== void 0) {
        throw new AddonError(
          "MANIFEST_INVALID",
          `Field "${field}.descriptorFile" is forbidden for kind "path"`
        );
      }
      if (obj.selectableAs !== void 0) {
        throw new AddonError(
          "MANIFEST_INVALID",
          `Field "${field}.selectableAs" is forbidden for kind "path"`
        );
      }
      if (!Array.isArray(obj.paths) || obj.paths.length === 0) {
        throw new AddonError(
          "MANIFEST_INVALID",
          `Field "${field}.paths" must be a non-empty array for kind "path"`
        );
      }
      if (obj.paths.length > MAX_ITEM_PATHS) {
        throw new AddonError(
          "MANIFEST_INVALID",
          `Field "${field}.paths" exceeds maximum of ${MAX_ITEM_PATHS} entries`
        );
      }
      const paths = obj.paths.map((p, j) => {
        const safe = assertSafeRelativePosixPath(p, `${field}.paths[${j}]`);
        if (root === "gameDir" && isReservedHostArtifact(safe, { backupSuffix })) {
          throw new AddonError(
            "MANIFEST_INVALID",
            `Field "${field}.paths[${j}]" overlaps a reserved host artifact ("${safe}")`
          );
        }
        return safe;
      });
      categories.push({
        ...base,
        kind: "path",
        root,
        paths
      });
      continue;
    }
    if (obj.kind === "deployed-shims") {
      if (root !== "gameDir") {
        throw new AddonError(
          "MANIFEST_INVALID",
          `Field "${field}.root" must be "gameDir" for kind "deployed-shims"`
        );
      }
      if (obj.patterns !== void 0) {
        throw new AddonError(
          "MANIFEST_INVALID",
          `Field "${field}.patterns" is forbidden for kind "deployed-shims"`
        );
      }
      if (obj.paths !== void 0) {
        throw new AddonError(
          "MANIFEST_INVALID",
          `Field "${field}.paths" is forbidden for kind "deployed-shims"`
        );
      }
      if (obj.descriptorFile !== void 0) {
        throw new AddonError(
          "MANIFEST_INVALID",
          `Field "${field}.descriptorFile" is forbidden for kind "deployed-shims"`
        );
      }
      if (obj.selectableAs !== void 0) {
        throw new AddonError(
          "MANIFEST_INVALID",
          `Field "${field}.selectableAs" is forbidden for kind "deployed-shims"`
        );
      }
      categories.push({
        ...base,
        kind: "deployed-shims",
        root: "gameDir"
      });
      continue;
    }
    throw new AddonError(
      "MANIFEST_INVALID",
      `Invalid kind "${String(obj.kind)}" at ${field}.kind (expected "directory-pattern", "path", or "deployed-shims")`
    );
  }
  return {
    itemsSchema: categories,
    selectableAsKeys
  };
}
function collectDeclaredShimPaths(variants) {
  const out = [];
  if (!variants) {
    return out;
  }
  for (const v of variants) {
    for (const file of v.shimFiles ?? []) {
      const folded = foldPosixKey(file);
      if (folded.length > 0) {
        out.push(folded);
        out.push(`${folded}.yumeshelf-bak`);
      }
    }
    for (const tpl of v.shimTemplates ?? []) {
      const folded = foldPosixKey(tpl.target);
      if (folded.length > 0) {
        out.push(folded);
        out.push(`${folded}.yumeshelf-bak`);
      }
    }
  }
  return out;
}
function parseDirectorySwap(raw, itemsSchema, configSchema, variants, backupSuffix) {
  const obj = assertStrictPlainObj(raw, "directorySwap");
  const itemCategoryId = assertNonEmptyTrimmedString(obj.itemCategoryId, "directorySwap.itemCategoryId");
  const selectionSettingKey = assertNonEmptyTrimmedString(
    obj.selectionSettingKey,
    "directorySwap.selectionSettingKey"
  );
  const category = itemsSchema?.find((c) => c.id === itemCategoryId);
  if (!category || category.kind !== "directory-pattern" || category.root !== "gameDir") {
    throw new AddonError(
      "MANIFEST_INVALID",
      `Field "directorySwap.itemCategoryId" ("${itemCategoryId}") must reference a "directory-pattern" category with root "gameDir" in itemsSchema`
    );
  }
  const dirCategory = category;
  if (dirCategory.selectableAs !== selectionSettingKey) {
    throw new AddonError(
      "MANIFEST_INVALID",
      `Field "directorySwap.selectionSettingKey" ("${selectionSettingKey}") must match itemsSchema["${itemCategoryId}"].selectableAs`
    );
  }
  const configField = configSchema?.find((f) => f.key === selectionSettingKey);
  if (!configField || configField.type !== "select") {
    throw new AddonError(
      "MANIFEST_INVALID",
      `Field "directorySwap.selectionSettingKey" ("${selectionSettingKey}") must reference a "select" field in configSchema`
    );
  }
  if (!Array.isArray(obj.targetCandidates) || obj.targetCandidates.length === 0) {
    throw new AddonError(
      "MANIFEST_INVALID",
      'Field "directorySwap.targetCandidates" must be a non-empty array'
    );
  }
  const shimPaths = collectDeclaredShimPaths(variants);
  const targetCandidates = [];
  for (let i = 0; i < obj.targetCandidates.length; i++) {
    const field = `directorySwap.targetCandidates[${i}]`;
    const candidate = assertSafeRelativePosixPath(obj.targetCandidates[i], field);
    if (candidate.includes("*")) {
      throw new AddonError(
        "MANIFEST_INVALID",
        `Field "${field}" must not contain wildcard characters`
      );
    }
    if (isReservedHostArtifact(candidate, { backupSuffix })) {
      throw new AddonError(
        "MANIFEST_INVALID",
        `Field "${field}" overlaps a reserved host artifact ("${candidate}")`
      );
    }
    for (const prev of targetCandidates) {
      if (hasPathOverlap(candidate, prev)) {
        throw new AddonError(
          "MANIFEST_INVALID",
          `Field "${field}" ("${candidate}") duplicates or overlaps target candidate "${prev}"`
        );
      }
    }
    for (const shimPath of shimPaths) {
      if (hasPathOverlap(candidate, shimPath)) {
        throw new AddonError(
          "MANIFEST_INVALID",
          `Field "${field}" ("${candidate}") overlaps declared shim target "${shimPath}"`
        );
      }
    }
    targetCandidates.push(candidate);
  }
  const hasExplicitBackupSuffix = obj.backupSuffix !== void 0;
  return {
    itemCategoryId,
    selectionSettingKey,
    targetCandidates,
    ...hasExplicitBackupSuffix ? { backupSuffix } : {}
  };
}
function assertNoItemPathOverlaps(itemsSchema, variants, directorySwap, backupSuffix) {
  if (!itemsSchema || itemsSchema.length === 0) {
    return;
  }
  const shimPaths = collectDeclaredShimPaths(variants);
  const swapPaths = [];
  if (directorySwap) {
    for (const candidate of directorySwap.targetCandidates) {
      const folded = foldPosixKey(candidate);
      if (folded.length > 0) {
        swapPaths.push(folded);
        swapPaths.push(`${folded}${backupSuffix.normalize("NFC").toLowerCase()}`);
      }
    }
  }
  const staticTargets = /* @__PURE__ */ new Set([
    ".yumeshelf-session.json",
    ".yumeshelf-item.json",
    ...shimPaths,
    ...swapPaths
  ]);
  for (const cat of itemsSchema) {
    if (cat.kind === "directory-pattern" && cat.descriptorFile) {
      staticTargets.add(cat.descriptorFile.normalize("NFC").toLowerCase());
    }
  }
  const protectedPathTargets = [...shimPaths, ...swapPaths];
  const allStaticTargets = [...staticTargets];
  for (const cat of itemsSchema) {
    if (cat.root !== "gameDir") {
      continue;
    }
    if (cat.kind === "directory-pattern") {
      for (let j = 0; j < cat.patterns.length; j++) {
        const pattern = cat.patterns[j];
        const { parentDir, prefix, hasWildcard } = splitPatternParts(pattern);
        const normParent = foldPosixKey(parentDir);
        const normPrefix = prefix.normalize("NFC").toLowerCase();
        const parentSegs = normParent === "" ? [] : normParent.split("/");
        for (const target of allStaticTargets) {
          const tSegs = target.split("/");
          if (tSegs.length <= parentSegs.length) {
            continue;
          }
          const sameParent = parentSegs.every((seg, idx) => tSegs[idx] === seg);
          if (!sameParent) {
            continue;
          }
          const childSeg = tSegs[parentSegs.length];
          const matches = hasWildcard ? childSeg.startsWith(normPrefix) : childSeg === normPrefix;
          if (matches) {
            throw new AddonError(
              "MANIFEST_INVALID",
              `Item pattern "${pattern}" in category "${cat.id}" overlaps protected path "${target}"`
            );
          }
        }
      }
      continue;
    }
    if (cat.kind === "path") {
      for (const relPath of cat.paths) {
        for (const target of protectedPathTargets) {
          if (hasPathOverlap(relPath, target)) {
            throw new AddonError(
              "MANIFEST_INVALID",
              `Item path "${relPath}" in category "${cat.id}" overlaps protected path "${target}"`
            );
          }
        }
      }
    }
  }
}
function parsePinnedActions(value, actions) {
  if (!actions || actions.length === 0) {
    throw new AddonError(
      "MANIFEST_INVALID",
      'Field "pinnedActions" requires a non-empty "actions" array'
    );
  }
  if (!Array.isArray(value)) {
    throw new AddonError("MANIFEST_INVALID", 'Field "pinnedActions" must be an array of strings');
  }
  const declaredIds = new Set(actions.map((a) => a.id));
  const seen = /* @__PURE__ */ new Set();
  const out = [];
  for (let i = 0; i < value.length; i++) {
    const token = assertNonEmptyTrimmedString(value[i], `pinnedActions[${i}]`);
    if (seen.has(token)) {
      throw new AddonError(
        "MANIFEST_INVALID",
        `Duplicate token "${token}" at pinnedActions[${i}]`
      );
    }
    if (token !== RESERVED_ACTIONS_TAB_TOKEN && !declaredIds.has(token)) {
      throw new AddonError(
        "MANIFEST_INVALID",
        `Unknown pinnedActions token "${token}" at pinnedActions[${i}] (expected "${RESERVED_ACTIONS_TAB_TOKEN}" or a declared action id)`
      );
    }
    seen.add(token);
    out.push(token);
  }
  return out;
}

// src/manifest-parser.ts
var ADDON_ID_PATTERN = /^[a-z0-9][a-z0-9-]{1,63}$/;
var ACTION_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;
var CREDENTIAL_KEY_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/;
var CREDENTIAL_ENV_VAR_PATTERN = /^[A-Z][A-Z0-9_]{1,63}$/;
var MAX_CREDENTIAL_FIELDS = 16;
var SHA256_PATTERN = /^[a-fA-F0-9]{64}$/;
var BLOCKED_TASK_SCRIPT_EXT = /\.(?:bat|cmd)$/i;
var ALLOWED_NODE_TASK_SCRIPT_EXT = /\.(?:mjs|cjs|js)$/i;
var MAX_ARGS_TEMPLATE_LENGTH = 64;
var MAX_ARG_TEMPLATE_ITEM_CHARS = 1024;
var MAX_PROGRESS_REGEX_CHARS = 255;
var SEMVER_MAX_LENGTH = 256;
var SEMVER_NUMERIC_ID = /^(?:0|[1-9][0-9]*)$/;
var SEMVER_PRERELEASE_ID = /^[0-9A-Za-z-]+$/;
var SEMVER_BUILD_ID = /^[0-9A-Za-z-]+$/;
var FORBIDDEN_KEYS2 = /* @__PURE__ */ new Set(["__proto__", "constructor", "prototype"]);
var BLOCKED_CREDENTIAL_ENV_EXACT = /* @__PURE__ */ new Set([
  "PATH",
  "PATHEXT",
  "NODE_OPTIONS",
  "NODE_EXTRA_CA_CERTS",
  "ELECTRON_RUN_AS_NODE",
  "COMSPEC",
  "SYSTEMROOT",
  "WINDIR",
  "HOME",
  "USERPROFILE",
  "APPDATA",
  "LOCALAPPDATA",
  "PYTHONPATH",
  "PYTHONSTARTUP",
  "BASH_ENV",
  "ENV",
  "IFS",
  "OPENSSL_CONF",
  "YUMESHELF_GAME_EXE",
  "YUMESHELF_GAME_DIR",
  "YUMESHELF_GAME_KEY",
  "YUMESHELF_HOST_PID",
  "YUMESHELF_ADDON_DATA_DIR",
  "YUMESHELF_EXTERNAL_EXE"
]);
function isBlockedCredentialEnvVar(name) {
  const normalized = name.trim().toUpperCase();
  if (normalized.length === 0) {
    return true;
  }
  if (normalized.startsWith("DYLD_") || normalized.startsWith("LD_")) {
    return true;
  }
  return BLOCKED_CREDENTIAL_ENV_EXACT.has(normalized);
}
function resolveCredentialEnvVarName(field) {
  if (field.envVar !== void 0) {
    return field.envVar;
  }
  return `YUMESHELF_CREDENTIAL_${field.key.replace(/-/g, "_").toUpperCase()}`;
}
var VALID_STRATEGIES = /* @__PURE__ */ new Set(["launch-args", "shim", "companion", "composite", "task"]);
var VALID_PROGRESS_FORMATS = /* @__PURE__ */ new Set(["json-stream", "percent", "regex"]);
var VALID_CATEGORIES = /* @__PURE__ */ new Set([
  "translation",
  "utility",
  "performance",
  "visual",
  "audio",
  "other"
]);
var VALID_OS = /* @__PURE__ */ new Set(["win32", "linux", "darwin"]);
var VALID_ARCH = /* @__PURE__ */ new Set(["x64", "arm64", "x86"]);
var VALID_ENGINE_TAGS = /* @__PURE__ */ new Set([
  "Unity",
  "RPGM",
  "Ren'Py",
  "Wolf RPG",
  "Unreal Engine",
  "Godot",
  "Flash",
  "HTML",
  "Java",
  "QSP",
  "RAGS",
  "ADRIFT",
  "Tads",
  "Others"
]);
function parseSemver(input) {
  if (typeof input !== "string" || input.length === 0 || input.length > SEMVER_MAX_LENGTH) {
    return null;
  }
  let rest = input;
  let build = [];
  const plusIdx = rest.indexOf("+");
  if (plusIdx !== -1) {
    const buildStr = rest.slice(plusIdx + 1);
    rest = rest.slice(0, plusIdx);
    if (buildStr.length === 0) return null;
    build = buildStr.split(".");
    for (const part of build) {
      if (part.length === 0 || !SEMVER_BUILD_ID.test(part)) return null;
    }
  }
  let prerelease = [];
  const dashIdx = rest.indexOf("-");
  if (dashIdx !== -1) {
    const preStr = rest.slice(dashIdx + 1);
    rest = rest.slice(0, dashIdx);
    if (preStr.length === 0) return null;
    const preParts = preStr.split(".");
    for (const part of preParts) {
      if (part.length === 0 || !SEMVER_PRERELEASE_ID.test(part)) return null;
      if (/^[0-9]+$/.test(part)) {
        if (!SEMVER_NUMERIC_ID.test(part)) return null;
        const num = Number(part);
        if (!Number.isSafeInteger(num)) return null;
        prerelease.push(num);
      } else {
        prerelease.push(part);
      }
    }
  }
  const coreParts = rest.split(".");
  if (coreParts.length !== 3) return null;
  const nums = [];
  for (const part of coreParts) {
    if (!SEMVER_NUMERIC_ID.test(part)) return null;
    const num = Number(part);
    if (!Number.isSafeInteger(num)) return null;
    nums.push(num);
  }
  return {
    major: nums[0],
    minor: nums[1],
    patch: nums[2],
    prerelease,
    build
  };
}
function isValidSemver(input) {
  return parseSemver(input) !== null;
}
function assertNoPrototypePollution(value, seen = /* @__PURE__ */ new Set()) {
  if (value === null || typeof value !== "object") return;
  if (seen.has(value)) return;
  seen.add(value);
  if (Object.getOwnPropertySymbols(value).length > 0) {
    throw new AddonError("MANIFEST_INVALID", "Symbol keys are forbidden in manifest");
  }
  for (const key of Object.getOwnPropertyNames(value)) {
    if (FORBIDDEN_KEYS2.has(key)) {
      throw new AddonError("MANIFEST_INVALID", `Forbidden prototype-pollution key "${key}" in manifest`);
    }
    if (Array.isArray(value) && key === "length") {
      continue;
    }
    assertNoPrototypePollution(value[key], seen);
  }
}
function assertPlainObject(value, field) {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new AddonError("MANIFEST_INVALID", `Field "${field}" must be a plain object`);
  }
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) {
    throw new AddonError("MANIFEST_INVALID", `Field "${field}" must be a plain object`);
  }
  return value;
}
function assertNonEmptyString(value, field) {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new AddonError("MANIFEST_INVALID", `Field "${field}" must be a non-empty string`);
  }
  return value;
}
function assertHttpsUrl(value, field) {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new AddonError("MANIFEST_INVALID", `Field "${field}" must be a valid https URL`);
  }
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new AddonError("MANIFEST_INVALID", `Field "${field}" is not a valid URL`);
  }
  if (parsed.protocol !== "https:") {
    throw new AddonError(
      "MANIFEST_INVALID",
      `Field "${field}" must use https: protocol (got ${parsed.protocol})`
    );
  }
  return value;
}
function assertSafeRelativePath(value, field) {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new AddonError("MANIFEST_INVALID", `Field "${field}" must be a non-empty relative path`);
  }
  if (value.includes("\0")) {
    throw new AddonError("MANIFEST_INVALID", `Field "${field}" contains a null byte`);
  }
  if (value.startsWith("/") || value.startsWith("\\") || /^[a-zA-Z]:/.test(value)) {
    throw new AddonError("MANIFEST_INVALID", `Field "${field}" must be a relative path without drive or UNC prefix`);
  }
  const segments = value.split(/[\\/]/);
  for (const seg of segments) {
    if (seg === "..") {
      throw new AddonError("MANIFEST_INVALID", `Field "${field}" must not contain ".." traversal segments`);
    }
  }
  return value;
}
function parseStringArray(value, field) {
  if (!Array.isArray(value)) {
    throw new AddonError("MANIFEST_INVALID", `Field "${field}" must be an array of strings`);
  }
  return value.map((item, idx) => {
    if (typeof item !== "string") {
      throw new AddonError("MANIFEST_INVALID", `Field "${field}[${idx}]" must be a string`);
    }
    return item;
  });
}
function parseSafeRelativePathArray(value, field) {
  if (!Array.isArray(value)) {
    throw new AddonError("MANIFEST_INVALID", `Field "${field}" must be an array of relative paths`);
  }
  return value.map((item, idx) => assertSafeRelativePath(item, `${field}[${idx}]`));
}
function assertSafeShimRoot(value, field) {
  const safe = assertSafeRelativePath(value, field);
  if (safe.includes("\\")) {
    throw new AddonError("MANIFEST_INVALID", `Field "${field}" must be a relative POSIX path without backslashes`);
  }
  if (safe.includes(":")) {
    throw new AddonError("MANIFEST_INVALID", `Field "${field}" must not contain ":"`);
  }
  return safe;
}
function normalizeRelativeTarget(target) {
  return path.posix.normalize(target.replace(/\\/g, "/"));
}
function parseShimTemplates(value, field, shimFiles) {
  if (!Array.isArray(value)) {
    throw new AddonError("MANIFEST_INVALID", `Field "${field}" must be an array`);
  }
  const seenTargets = /* @__PURE__ */ new Set();
  if (shimFiles) {
    for (const file of shimFiles) {
      seenTargets.add(normalizeRelativeTarget(file));
    }
  }
  return value.map((item, idx) => {
    const itemField = `${field}[${idx}]`;
    const obj = assertPlainObject(item, itemField);
    const source = assertSafeRelativePath(obj.source, `${itemField}.source`);
    const target = assertSafeRelativePath(obj.target, `${itemField}.target`);
    const normalizedTarget = normalizeRelativeTarget(target);
    if (seenTargets.has(normalizedTarget)) {
      throw new AddonError(
        "MANIFEST_INVALID",
        `Duplicate or overlapping shim target "${target}" at ${itemField}.target`
      );
    }
    seenTargets.add(normalizedTarget);
    return { source, target };
  });
}
function parseEngineCompatibility(value) {
  if (value === "*") return "*";
  if (!Array.isArray(value) || value.length === 0) {
    throw new AddonError("MANIFEST_INVALID", 'Field "engineCompatibility" must be "*" or a non-empty array');
  }
  const rules = [];
  for (let i = 0; i < value.length; i++) {
    const item = value[i];
    if (typeof item === "string") {
      if (!VALID_ENGINE_TAGS.has(item)) {
        throw new AddonError("MANIFEST_INVALID", `Unknown engine tag "${item}" at engineCompatibility[${i}]`);
      }
      rules.push(item);
      continue;
    }
    const obj = assertPlainObject(item, `engineCompatibility[${i}]`);
    if (typeof obj.tag !== "string" || !VALID_ENGINE_TAGS.has(obj.tag)) {
      throw new AddonError("MANIFEST_INVALID", `Invalid engine tag at engineCompatibility[${i}].tag`);
    }
    const rule = { tag: obj.tag };
    if (obj.variants !== void 0) {
      const variants = parseStringArray(obj.variants, `engineCompatibility[${i}].variants`);
      if (variants.length === 0) {
        throw new AddonError("MANIFEST_INVALID", `engineCompatibility[${i}].variants must not be empty`);
      }
      rule.variants = variants;
    }
    if (obj.arch !== void 0) {
      const archArr = parseStringArray(obj.arch, `engineCompatibility[${i}].arch`);
      if (archArr.length === 0) {
        throw new AddonError("MANIFEST_INVALID", `engineCompatibility[${i}].arch must not be empty`);
      }
      for (const a of archArr) {
        if (a !== "x64" && a !== "arm64" && a !== "x86" && a !== "fat") {
          throw new AddonError("MANIFEST_INVALID", `Invalid arch "${a}" in engineCompatibility[${i}].arch`);
        }
      }
      rule.arch = archArr;
    }
    rules.push(rule);
  }
  return rules;
}
function parseVariantAsset(raw, field, isLocal) {
  const obj = assertPlainObject(raw, field);
  const downloadUrl = isLocal && obj.downloadUrl === void 0 ? "" : assertHttpsUrl(obj.downloadUrl, `${field}.downloadUrl`);
  let sha256;
  if (isLocal && obj.sha256 === void 0) {
    sha256 = "";
  } else {
    if (typeof obj.sha256 !== "string" || !SHA256_PATTERN.test(obj.sha256)) {
      throw new AddonError("MANIFEST_INVALID", `Field "${field}.sha256" must be a 64-character hex SHA-256 digest`);
    }
    sha256 = obj.sha256.toLowerCase();
  }
  const asset = {
    downloadUrl,
    sha256
  };
  if (obj.id !== void 0) {
    asset.id = assertNonEmptyString(obj.id, `${field}.id`);
  }
  if (obj.os !== void 0) {
    const osList = parseStringArray(obj.os, `${field}.os`);
    for (const o of osList) {
      if (!VALID_OS.has(o)) {
        throw new AddonError("MANIFEST_INVALID", `Invalid os "${o}" in ${field}.os`);
      }
    }
    asset.os = osList;
  }
  if (obj.arch !== void 0) {
    const archList = parseStringArray(obj.arch, `${field}.arch`);
    for (const a of archList) {
      if (!VALID_ARCH.has(a)) {
        throw new AddonError("MANIFEST_INVALID", `Invalid arch "${a}" in ${field}.arch`);
      }
    }
    asset.arch = archList;
  }
  if (obj.engineVariant !== void 0) {
    asset.engineVariant = assertNonEmptyString(obj.engineVariant, `${field}.engineVariant`);
  }
  if (obj.shimRoot !== void 0) {
    asset.shimRoot = assertSafeShimRoot(obj.shimRoot, `${field}.shimRoot`);
  }
  if (obj.shimFiles !== void 0) {
    asset.shimFiles = parseSafeRelativePathArray(obj.shimFiles, `${field}.shimFiles`);
  }
  if (obj.shimTemplates !== void 0) {
    asset.shimTemplates = parseShimTemplates(obj.shimTemplates, `${field}.shimTemplates`, asset.shimFiles);
  }
  if (obj.entryPoint !== void 0) {
    asset.entryPoint = assertSafeRelativePath(obj.entryPoint, `${field}.entryPoint`);
  }
  if (obj.companionArgs !== void 0) {
    asset.companionArgs = parseStringArray(obj.companionArgs, `${field}.companionArgs`);
  }
  if (obj.runtime !== void 0) {
    if (obj.runtime !== "native" && obj.runtime !== "node") {
      throw new AddonError(
        "MANIFEST_INVALID",
        `Invalid runtime "${String(obj.runtime)}" at ${field}.runtime (expected "native" or "node")`
      );
    }
    asset.runtime = obj.runtime;
  }
  return asset;
}
function parseLaunchEnv(value) {
  const obj = assertPlainObject(value, "launchEnv");
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (typeof v !== "string") {
      throw new AddonError("MANIFEST_INVALID", `Field "launchEnv.${k}" must be a string`);
    }
    out[k] = v;
  }
  return out;
}
function assertValidPrimitive(value, field) {
  const isValid = typeof value === "string" || typeof value === "boolean" || typeof value === "number" && Number.isFinite(value);
  if (!isValid) {
    throw new AddonError(
      "MANIFEST_INVALID",
      `Field "${field}" must be a string, finite number, or boolean`
    );
  }
  if (typeof value === "string" && value.includes("\0")) {
    throw new AddonError(
      "MANIFEST_INVALID",
      `Field "${field}" must not contain null bytes`
    );
  }
  return value;
}
function parseVisibleWhen(value, itemField, ownerKey) {
  const ruleField = `${itemField}.visibleWhen`;
  const ruleObj = assertPlainObject(value, ruleField);
  const targetField = assertNonEmptyString(ruleObj.field, `${ruleField}.field`);
  if (targetField.includes("\0")) {
    throw new AddonError(
      "MANIFEST_INVALID",
      `Field "${ruleField}.field" must not contain null bytes`
    );
  }
  if (FORBIDDEN_KEYS2.has(targetField)) {
    throw new AddonError(
      "MANIFEST_INVALID",
      `Forbidden key "${targetField}" at ${ruleField}.field`
    );
  }
  if (targetField === ownerKey) {
    throw new AddonError(
      "MANIFEST_INVALID",
      `Field "${ruleField}.field" cannot reference itself ("${ownerKey}")`
    );
  }
  const hasEquals = Object.hasOwn(ruleObj, "equals") && ruleObj.equals !== void 0;
  const hasOneOf = Object.hasOwn(ruleObj, "oneOf") && ruleObj.oneOf !== void 0;
  if (hasEquals === hasOneOf) {
    throw new AddonError(
      "MANIFEST_INVALID",
      `Field "${ruleField}" must specify exactly one of "equals" or "oneOf"`
    );
  }
  if (hasEquals) {
    return {
      field: targetField,
      equals: assertValidPrimitive(ruleObj.equals, `${ruleField}.equals`)
    };
  }
  if (!Array.isArray(ruleObj.oneOf) || ruleObj.oneOf.length === 0) {
    throw new AddonError(
      "MANIFEST_INVALID",
      `Field "${ruleField}.oneOf" must be a non-empty array of primitives`
    );
  }
  const oneOf = ruleObj.oneOf.map(
    (entry, idx) => assertValidPrimitive(entry, `${ruleField}.oneOf[${idx}]`)
  );
  return {
    field: targetField,
    oneOf
  };
}
function parseOptionLabels(value, itemField, parsedOptions) {
  const labelsField = `${itemField}.optionLabels`;
  const labelsObj = assertPlainObject(value, labelsField);
  const out = {};
  for (const [optKey, optLabel] of Object.entries(labelsObj)) {
    if (FORBIDDEN_KEYS2.has(optKey)) {
      throw new AddonError(
        "MANIFEST_INVALID",
        `Forbidden key "${optKey}" at ${labelsField}`
      );
    }
    const labelStr = assertNonEmptyString(optLabel, `${labelsField}.${optKey}`);
    if (labelStr.includes("\0")) {
      throw new AddonError(
        "MANIFEST_INVALID",
        `Field "${labelsField}.${optKey}" must not contain null bytes`
      );
    }
    if (parsedOptions !== void 0 && !parsedOptions.includes(optKey)) {
      throw new AddonError(
        "MANIFEST_INVALID",
        `Field "${labelsField}.${optKey}" does not match any declared option`
      );
    }
    out[optKey] = labelStr;
  }
  return out;
}
function validateVisibilityGraph(fields, schemaField) {
  const byKey = /* @__PURE__ */ new Map();
  for (const f of fields) {
    byKey.set(f.key, f);
  }
  for (const f of fields) {
    if (f.visibleWhen && !byKey.has(f.visibleWhen.field)) {
      throw new AddonError(
        "MANIFEST_INVALID",
        `Field "${schemaField}[${f.key}].visibleWhen.field" references unknown key "${f.visibleWhen.field}"`
      );
    }
  }
  const visited = /* @__PURE__ */ new Set();
  const visiting = /* @__PURE__ */ new Set();
  const visit = (key) => {
    if (visited.has(key)) {
      return;
    }
    if (visiting.has(key)) {
      throw new AddonError(
        "MANIFEST_INVALID",
        `Cyclic visibleWhen dependency involving field "${key}" in ${schemaField}`
      );
    }
    const field = byKey.get(key);
    if (!field?.visibleWhen) {
      visited.add(key);
      return;
    }
    visiting.add(key);
    visit(field.visibleWhen.field);
    visiting.delete(key);
    visited.add(key);
  };
  for (const f of fields) {
    visit(f.key);
  }
}
function parseFieldSchemaBase(item, itemField, seenKeys, options) {
  const obj = assertPlainObject(item, itemField);
  const key = assertNonEmptyString(obj.key, `${itemField}.key`);
  if (FORBIDDEN_KEYS2.has(key)) {
    throw new AddonError("MANIFEST_INVALID", `Forbidden key "${key}" at ${itemField}.key`);
  }
  if (seenKeys.has(key)) {
    throw new AddonError(
      "MANIFEST_INVALID",
      `Duplicate ${options.duplicateKind} key "${key}" at ${itemField}.key`
    );
  }
  seenKeys.add(key);
  const label = assertNonEmptyString(obj.label, `${itemField}.label`);
  if (obj.type !== "string" && obj.type !== "number" && obj.type !== "boolean" && obj.type !== "select") {
    throw new AddonError("MANIFEST_INVALID", `Invalid type at ${itemField}.type`);
  }
  let parsedOptions;
  if (obj.options !== void 0) {
    parsedOptions = parseStringArray(obj.options, `${itemField}.options`);
  }
  if (obj.type === "select" && !options.allowDynamicSelect && (!parsedOptions || parsedOptions.length === 0)) {
    throw new AddonError(
      "MANIFEST_INVALID",
      `Field "${itemField}.options" must be a non-empty array for select ${options.selectMissingOptionsSuffix}`
    );
  }
  if (obj.default !== void 0) {
    assertValidPrimitive(obj.default, `${itemField}.default`);
  }
  if (obj.required !== void 0 && typeof obj.required !== "boolean") {
    throw new AddonError("MANIFEST_INVALID", `Field "${itemField}.required" must be a boolean`);
  }
  const visibleWhen = obj.visibleWhen !== void 0 ? parseVisibleWhen(obj.visibleWhen, itemField, key) : void 0;
  const optionLabels = obj.optionLabels !== void 0 ? parseOptionLabels(obj.optionLabels, itemField, parsedOptions) : void 0;
  return {
    key,
    type: obj.type,
    label,
    ...obj.description !== void 0 ? { description: assertNonEmptyString(obj.description, `${itemField}.description`) } : {},
    ...obj.default !== void 0 ? { default: obj.default } : {},
    ...obj.required !== void 0 ? { required: obj.required } : {},
    ...parsedOptions !== void 0 ? { options: parsedOptions } : {},
    ...visibleWhen !== void 0 ? { visibleWhen } : {},
    ...optionLabels !== void 0 ? { optionLabels } : {}
  };
}
function parseConfigSchema(value, selectableAsKeys) {
  if (!Array.isArray(value)) {
    throw new AddonError("MANIFEST_INVALID", 'Field "configSchema" must be an array');
  }
  const seenKeys = /* @__PURE__ */ new Set();
  const fields = value.map((item, idx) => {
    const itemField = `configSchema[${idx}]`;
    const keyCandidate = typeof item === "object" && item !== null && !Array.isArray(item) ? item.key : void 0;
    const isDynamicallyBound = typeof keyCandidate === "string" && selectableAsKeys?.has(keyCandidate) === true;
    return parseFieldSchemaBase(item, itemField, seenKeys, {
      duplicateKind: "config",
      selectMissingOptionsSuffix: "config fields",
      allowDynamicSelect: isDynamicallyBound
    });
  });
  validateVisibilityGraph(fields, "configSchema");
  return fields;
}
function parseActionInputSchema(value, field) {
  if (!Array.isArray(value)) {
    throw new AddonError("MANIFEST_INVALID", `Field "${field}" must be an array`);
  }
  const seenKeys = /* @__PURE__ */ new Set();
  const fields = value.map(
    (item, idx) => parseFieldSchemaBase(item, `${field}[${idx}]`, seenKeys, {
      duplicateKind: "input",
      selectMissingOptionsSuffix: "inputs",
      allowDynamicSelect: false
    })
  );
  validateVisibilityGraph(fields, field);
  return fields;
}
function readRepeatingQuantifierLength(pattern, start) {
  const ch = pattern[start];
  if (ch === "+" || ch === "*") {
    return pattern[start + 1] === "?" ? 2 : 1;
  }
  if (ch === "{") {
    const close = pattern.indexOf("}", start + 1);
    if (close === -1) return 0;
    const body = pattern.slice(start + 1, close);
    const m = /^(\d+)(?:,(\d*))?$/.exec(body);
    if (!m) return 0;
    const min = Number(m[1]);
    const hasComma = body.includes(",");
    const max = hasComma ? m[2] === "" ? Infinity : Number(m[2]) : min;
    if (max > 1) {
      const len = close - start + 1;
      return pattern[close + 1] === "?" ? len + 1 : len;
    }
  }
  return 0;
}
function hasUnsafeBacktracking(pattern) {
  const stack = [];
  let inCharClass = false;
  let i = 0;
  while (i < pattern.length) {
    const ch = pattern[i];
    if (ch === "\\") {
      const next = pattern[i + 1];
      if (!inCharClass && next !== void 0 && next >= "1" && next <= "9") {
        return true;
      }
      i += 2;
      continue;
    }
    if (inCharClass) {
      if (ch === "]") {
        inCharClass = false;
      }
      i += 1;
      continue;
    }
    if (ch === "[") {
      inCharClass = true;
      i += 1;
      continue;
    }
    if (ch === "(") {
      stack.push({ hasRepeatingQuantifier: false, hasAlternation: false });
      i += 1;
      continue;
    }
    if (ch === "|") {
      if (stack.length > 0) {
        stack[stack.length - 1].hasAlternation = true;
      }
      i += 1;
      continue;
    }
    if (ch === ")") {
      const closed = stack.pop();
      i += 1;
      const quantLen2 = readRepeatingQuantifierLength(pattern, i);
      if (quantLen2 > 0) {
        if (closed && (closed.hasRepeatingQuantifier || closed.hasAlternation)) {
          return true;
        }
        if (stack.length > 0) {
          stack[stack.length - 1].hasRepeatingQuantifier = true;
        }
        i += quantLen2;
      } else if (closed && closed.hasRepeatingQuantifier && stack.length > 0) {
        stack[stack.length - 1].hasRepeatingQuantifier = true;
      }
      continue;
    }
    const quantLen = readRepeatingQuantifierLength(pattern, i);
    if (quantLen > 0) {
      if (stack.length > 0) {
        stack[stack.length - 1].hasRepeatingQuantifier = true;
      }
      i += quantLen;
      continue;
    }
    i += 1;
  }
  return false;
}
function validateProgressRegex(value, field) {
  const pattern = assertNonEmptyString(value, field);
  if (pattern.length > MAX_PROGRESS_REGEX_CHARS) {
    throw new AddonError(
      "MANIFEST_INVALID",
      `Field "${field}" exceeds maximum length of ${MAX_PROGRESS_REGEX_CHARS} characters`
    );
  }
  if (hasUnsafeBacktracking(pattern)) {
    throw new AddonError(
      "MANIFEST_INVALID",
      `Field "${field}" contains nested quantifiers or unsafe backtracking pattern`
    );
  }
  try {
    new RegExp(pattern);
  } catch (err) {
    throw new AddonError(
      "MANIFEST_INVALID",
      `Field "${field}" is not a valid regular expression`,
      void 0,
      { cause: err }
    );
  }
  return pattern;
}
function parseTaskActions(value) {
  if (!Array.isArray(value) || value.length === 0) {
    throw new AddonError("MANIFEST_INVALID", 'Strategy "task" requires a non-empty "actions" array');
  }
  const seenIds = /* @__PURE__ */ new Set();
  return value.map((item, idx) => {
    const field = `actions[${idx}]`;
    const obj = assertPlainObject(item, field);
    const id = assertNonEmptyString(obj.id, `${field}.id`);
    if (id === RESERVED_ACTIONS_TAB_TOKEN) {
      throw new AddonError(
        "MANIFEST_INVALID",
        `Action id "${RESERVED_ACTIONS_TAB_TOKEN}" is reserved at ${field}.id`
      );
    }
    if (!ACTION_ID_PATTERN.test(id)) {
      throw new AddonError(
        "MANIFEST_INVALID",
        `Invalid action id "${id}" at ${field}.id (must match /^[a-z0-9][a-z0-9-]{0,63}$/)`
      );
    }
    if (seenIds.has(id)) {
      throw new AddonError("MANIFEST_INVALID", `Duplicate action id "${id}" at ${field}.id`);
    }
    seenIds.add(id);
    const label = assertNonEmptyString(obj.label, `${field}.label`);
    const description = obj.description !== void 0 ? assertNonEmptyString(obj.description, `${field}.description`) : void 0;
    const argsTemplate = parseStringArray(obj.argsTemplate, `${field}.argsTemplate`);
    if (argsTemplate.length > MAX_ARGS_TEMPLATE_LENGTH) {
      throw new AddonError(
        "MANIFEST_INVALID",
        `Field "${field}.argsTemplate" exceeds maximum length of ${MAX_ARGS_TEMPLATE_LENGTH} entries`
      );
    }
    for (let j = 0; j < argsTemplate.length; j++) {
      if (argsTemplate[j].length > MAX_ARG_TEMPLATE_ITEM_CHARS) {
        throw new AddonError(
          "MANIFEST_INVALID",
          `Field "${field}.argsTemplate[${j}]" exceeds maximum length of ${MAX_ARG_TEMPLATE_ITEM_CHARS} characters`
        );
      }
    }
    const inputSchema = obj.inputSchema !== void 0 ? parseActionInputSchema(obj.inputSchema, `${field}.inputSchema`) : void 0;
    let progressFormat;
    if (obj.progressFormat !== void 0) {
      if (typeof obj.progressFormat !== "string" || !VALID_PROGRESS_FORMATS.has(obj.progressFormat)) {
        throw new AddonError("MANIFEST_INVALID", `Invalid progressFormat "${String(obj.progressFormat)}" at ${field}.progressFormat`);
      }
      progressFormat = obj.progressFormat;
    }
    let progressRegex;
    if (progressFormat === "regex") {
      progressRegex = validateProgressRegex(obj.progressRegex, `${field}.progressRegex`);
    } else if (obj.progressRegex !== void 0) {
      progressRegex = validateProgressRegex(obj.progressRegex, `${field}.progressRegex`);
    }
    if (obj.mutatesGameFiles !== void 0 && typeof obj.mutatesGameFiles !== "boolean") {
      throw new AddonError("MANIFEST_INVALID", `Field "${field}.mutatesGameFiles" must be a boolean`);
    }
    if (obj.cancellable !== void 0 && typeof obj.cancellable !== "boolean") {
      throw new AddonError("MANIFEST_INVALID", `Field "${field}.cancellable" must be a boolean`);
    }
    return {
      id,
      label,
      ...description !== void 0 ? { description } : {},
      argsTemplate,
      ...inputSchema !== void 0 ? { inputSchema } : {},
      ...progressFormat !== void 0 ? { progressFormat } : {},
      ...progressRegex !== void 0 ? { progressRegex } : {},
      ...obj.mutatesGameFiles !== void 0 ? { mutatesGameFiles: obj.mutatesGameFiles } : {},
      ...obj.cancellable !== void 0 ? { cancellable: obj.cancellable } : {}
    };
  });
}
function parseCredentialsSchema(value) {
  if (!Array.isArray(value)) {
    throw new AddonError("MANIFEST_INVALID", 'Field "credentialsSchema" must be an array');
  }
  if (value.length > MAX_CREDENTIAL_FIELDS) {
    throw new AddonError(
      "MANIFEST_INVALID",
      `Field "credentialsSchema" exceeds maximum of ${MAX_CREDENTIAL_FIELDS} fields`
    );
  }
  const seenKeys = /* @__PURE__ */ new Set();
  const seenEnvVars = /* @__PURE__ */ new Set();
  return value.map((item, idx) => {
    const field = `credentialsSchema[${idx}]`;
    const obj = assertPlainObject(item, field);
    const key = assertNonEmptyString(obj.key, `${field}.key`);
    if (FORBIDDEN_KEYS2.has(key) || !CREDENTIAL_KEY_PATTERN.test(key)) {
      throw new AddonError(
        "MANIFEST_INVALID",
        `Invalid credential key "${key}" at ${field}.key (must match /^[a-zA-Z0-9_-]{1,64}$/)`
      );
    }
    if (seenKeys.has(key)) {
      throw new AddonError("MANIFEST_INVALID", `Duplicate credential key "${key}" at ${field}.key`);
    }
    seenKeys.add(key);
    const label = assertNonEmptyString(obj.label, `${field}.label`);
    const description = obj.description !== void 0 ? assertNonEmptyString(obj.description, `${field}.description`) : void 0;
    let envVar;
    if (obj.envVar !== void 0) {
      envVar = assertNonEmptyString(obj.envVar, `${field}.envVar`);
      if (!CREDENTIAL_ENV_VAR_PATTERN.test(envVar)) {
        throw new AddonError(
          "MANIFEST_INVALID",
          `Invalid credential envVar "${envVar}" at ${field}.envVar (must match /^[A-Z][A-Z0-9_]{1,63}$/)`
        );
      }
      if (isBlockedCredentialEnvVar(envVar)) {
        throw new AddonError(
          "MANIFEST_INVALID",
          `Blocked credential envVar "${envVar}" at ${field}.envVar`
        );
      }
    }
    const effectiveEnvVar = resolveCredentialEnvVarName({ key, envVar }).toUpperCase();
    if (isBlockedCredentialEnvVar(effectiveEnvVar)) {
      throw new AddonError(
        "MANIFEST_INVALID",
        `Blocked effective credential envVar "${effectiveEnvVar}" at ${field}`
      );
    }
    if (seenEnvVars.has(effectiveEnvVar)) {
      throw new AddonError(
        "MANIFEST_INVALID",
        `Duplicate effective credential envVar "${effectiveEnvVar}" at ${field}`
      );
    }
    seenEnvVars.add(effectiveEnvVar);
    if (obj.required !== void 0 && typeof obj.required !== "boolean") {
      throw new AddonError("MANIFEST_INVALID", `Field "${field}.required" must be a boolean`);
    }
    return {
      key,
      label,
      ...description !== void 0 ? { description } : {},
      ...envVar !== void 0 ? { envVar } : {},
      ...obj.required !== void 0 ? { required: obj.required } : {}
    };
  });
}
function parseExternalExecutable(value) {
  const obj = assertPlainObject(value, "externalExecutable");
  const label = assertNonEmptyString(obj.label, "externalExecutable.label");
  const description = obj.description !== void 0 ? assertNonEmptyString(obj.description, "externalExecutable.description") : void 0;
  let allowedFileNames;
  if (obj.allowedFileNames !== void 0) {
    const names = parseStringArray(obj.allowedFileNames, "externalExecutable.allowedFileNames");
    if (names.length === 0) {
      throw new AddonError(
        "MANIFEST_INVALID",
        'Field "externalExecutable.allowedFileNames" must be a non-empty array'
      );
    }
    for (let i = 0; i < names.length; i++) {
      const name = assertNonEmptyString(names[i], `externalExecutable.allowedFileNames[${i}]`);
      if (name.includes("\0") || name.includes("/") || name.includes("\\") || name.includes(":") || name === "." || name === ".." || name.includes("..")) {
        throw new AddonError(
          "MANIFEST_INVALID",
          `Field "externalExecutable.allowedFileNames[${i}]" must be a plain filename without separators or traversal`
        );
      }
      if (BLOCKED_TASK_SCRIPT_EXT.test(name)) {
        throw new AddonError(
          "MANIFEST_INVALID",
          `Field "externalExecutable.allowedFileNames[${i}]" forbids .bat/.cmd scripts`
        );
      }
    }
    allowedFileNames = names;
  }
  if (obj.required !== void 0 && typeof obj.required !== "boolean") {
    throw new AddonError("MANIFEST_INVALID", 'Field "externalExecutable.required" must be a boolean');
  }
  return {
    label,
    ...description !== void 0 ? { description } : {},
    ...allowedFileNames !== void 0 ? { allowedFileNames } : {},
    ...obj.required !== void 0 ? { required: obj.required } : {}
  };
}
function parseAddonManifest(raw, options) {
  const isLocal = options?.source === "local";
  const obj = assertPlainObject(raw, "manifest");
  assertNoPrototypePollution(obj);
  if (obj.manifestVersion !== 1) {
    throw new AddonError(
      "MANIFEST_VERSION_UNSUPPORTED",
      `Unsupported manifestVersion: ${String(obj.manifestVersion)} (expected 1)`,
      { manifestVersion: obj.manifestVersion }
    );
  }
  const id = assertNonEmptyString(obj.id, "id");
  if (!ADDON_ID_PATTERN.test(id)) {
    throw new AddonError("MANIFEST_INVALID", `Invalid add-on id "${id}" (must match /^[a-z0-9][a-z0-9-]{1,63}$/)`);
  }
  const name = assertNonEmptyString(obj.name, "name");
  const author = assertNonEmptyString(obj.author, "author");
  const description = assertNonEmptyString(obj.description, "description");
  const version = assertNonEmptyString(obj.version, "version");
  if (!isValidSemver(version)) {
    throw new AddonError("MANIFEST_INVALID", `Invalid SemVer version "${version}"`);
  }
  let minAppVersion;
  if (obj.minAppVersion !== void 0) {
    minAppVersion = assertNonEmptyString(obj.minAppVersion, "minAppVersion");
    if (!isValidSemver(minAppVersion)) {
      throw new AddonError("MANIFEST_INVALID", `Invalid SemVer minAppVersion "${minAppVersion}"`);
    }
  }
  const authorUrl = obj.authorUrl !== void 0 ? assertHttpsUrl(obj.authorUrl, "authorUrl") : void 0;
  const repositoryUrl = obj.repositoryUrl !== void 0 ? assertHttpsUrl(obj.repositoryUrl, "repositoryUrl") : void 0;
  const readmeUrl = obj.readmeUrl !== void 0 ? assertHttpsUrl(obj.readmeUrl, "readmeUrl") : void 0;
  const changelogUrl = obj.changelogUrl !== void 0 ? assertHttpsUrl(obj.changelogUrl, "changelogUrl") : void 0;
  const licenseUrl = obj.licenseUrl !== void 0 ? assertHttpsUrl(obj.licenseUrl, "licenseUrl") : void 0;
  const engineCompatibility = parseEngineCompatibility(obj.engineCompatibility);
  if (typeof obj.category !== "string" || !VALID_CATEGORIES.has(obj.category)) {
    throw new AddonError("MANIFEST_INVALID", `Invalid category "${String(obj.category)}"`);
  }
  const category = obj.category;
  let strategy;
  if (obj.strategy !== void 0) {
    if (typeof obj.strategy !== "string" || !VALID_STRATEGIES.has(obj.strategy)) {
      throw new AddonError("MANIFEST_INVALID", `Invalid strategy "${String(obj.strategy)}"`);
    }
    strategy = obj.strategy;
  }
  const cleanOnExitDefault = obj.cleanOnExitDefault !== void 0 ? parseCleanOnExitDefault(obj.cleanOnExitDefault) : void 0;
  const parsedBackupSuffix = preExtractSwapBackupSuffix(obj.directorySwap);
  const parsedItems = obj.itemsSchema !== void 0 ? parseItemsSchema(obj.itemsSchema, { backupSuffix: parsedBackupSuffix }) : void 0;
  const itemsSchema = parsedItems?.itemsSchema;
  const selectableAsKeys = parsedItems?.selectableAsKeys;
  const configSchema = obj.configSchema !== void 0 ? parseConfigSchema(obj.configSchema, selectableAsKeys) : void 0;
  if (selectableAsKeys && selectableAsKeys.size > 0) {
    for (const key of selectableAsKeys) {
      const targetField = configSchema?.find((f) => f.key === key);
      if (!targetField || targetField.type !== "select") {
        throw new AddonError(
          "MANIFEST_INVALID",
          `Item category selectableAs key "${key}" must reference a "select" field in configSchema`
        );
      }
    }
  }
  const credentialsSchema = obj.credentialsSchema !== void 0 ? parseCredentialsSchema(obj.credentialsSchema) : void 0;
  const externalExecutable = obj.externalExecutable !== void 0 ? parseExternalExecutable(obj.externalExecutable) : void 0;
  const base = {
    manifestVersion: 1,
    id,
    name,
    version,
    author,
    ...authorUrl !== void 0 ? { authorUrl } : {},
    ...repositoryUrl !== void 0 ? { repositoryUrl } : {},
    description,
    engineCompatibility,
    category,
    ...minAppVersion !== void 0 ? { minAppVersion } : {},
    ...readmeUrl !== void 0 ? { readmeUrl } : {},
    ...changelogUrl !== void 0 ? { changelogUrl } : {},
    ...licenseUrl !== void 0 ? { licenseUrl } : {},
    ...configSchema !== void 0 ? { configSchema } : {},
    ...credentialsSchema !== void 0 ? { credentialsSchema } : {},
    ...externalExecutable !== void 0 ? { externalExecutable } : {},
    ...cleanOnExitDefault !== void 0 ? { cleanOnExitDefault } : {}
  };
  const actions = strategy === "task" || obj.actions !== void 0 ? parseTaskActions(obj.actions) : void 0;
  const hasActions = actions !== void 0 && actions.length > 0;
  const hasVariants = obj.variants !== void 0;
  const hasExplicitTopLevelAsset = obj.downloadUrl !== void 0 || obj.sha256 !== void 0;
  const hasTopLevelAsset = hasExplicitTopLevelAsset || isLocal && !hasVariants && (obj.shimFiles !== void 0 || obj.shimTemplates !== void 0 || obj.entryPoint !== void 0);
  if (hasExplicitTopLevelAsset && hasVariants) {
    throw new AddonError(
      "MANIFEST_INVALID",
      "Manifest cannot specify both top-level downloadUrl/sha256 and variants[] simultaneously"
    );
  }
  if (obj.runtime !== void 0 && hasVariants) {
    throw new AddonError(
      "MANIFEST_INVALID",
      'Manifest cannot specify top-level "runtime" alongside "variants[]"; declare "runtime" on individual variants'
    );
  }
  if (obj.runtime !== void 0 && !hasTopLevelAsset) {
    if (!hasActions) {
      throw new AddonError(
        "MANIFEST_INVALID",
        'Field "runtime" is only supported when "actions" are declared'
      );
    }
    if (obj.runtime !== "native" && obj.runtime !== "node") {
      throw new AddonError(
        "MANIFEST_INVALID",
        `Invalid runtime "${String(obj.runtime)}" at manifest.runtime (expected "native" or "node")`
      );
    }
    throw new AddonError(
      "MANIFEST_INVALID",
      'Field "runtime" requires a variant asset or entryPoint'
    );
  }
  let normalizedVariants;
  if (hasTopLevelAsset) {
    normalizedVariants = [
      parseVariantAsset(
        {
          downloadUrl: obj.downloadUrl,
          sha256: obj.sha256,
          shimRoot: obj.shimRoot,
          shimFiles: obj.shimFiles,
          shimTemplates: obj.shimTemplates,
          entryPoint: obj.entryPoint,
          companionArgs: obj.companionArgs,
          runtime: obj.runtime
        },
        "manifest",
        isLocal
      )
    ];
  } else if (hasVariants) {
    if (!Array.isArray(obj.variants) || obj.variants.length === 0) {
      throw new AddonError("MANIFEST_INVALID", 'Field "variants" must be a non-empty array');
    }
    normalizedVariants = obj.variants.map((v, i) => parseVariantAsset(v, `variants[${i}]`, isLocal));
  }
  if (normalizedVariants !== void 0) {
    for (let i = 0; i < normalizedVariants.length; i++) {
      const v = normalizedVariants[i];
      if (!hasActions && v.runtime !== void 0) {
        throw new AddonError(
          "MANIFEST_INVALID",
          `Field "runtime" is only supported when "actions" are declared (variants[${i}])`
        );
      }
      if (hasActions) {
        if (v.runtime === "node") {
          if (!v.entryPoint) {
            throw new AddonError(
              "MANIFEST_INVALID",
              `Actions with runtime "node" require non-empty entryPoint on variants[${i}]`
            );
          }
          if (!ALLOWED_NODE_TASK_SCRIPT_EXT.test(v.entryPoint)) {
            throw new AddonError(
              "MANIFEST_INVALID",
              `Actions with runtime "node" require a .mjs, .cjs, or .js entryPoint (got "${v.entryPoint}") on variants[${i}]`
            );
          }
        } else if (v.entryPoint && BLOCKED_TASK_SCRIPT_EXT.test(v.entryPoint)) {
          throw new AddonError(
            "MANIFEST_INVALID",
            `Actions forbid .bat/.cmd script entryPoint "${v.entryPoint}" on variants[${i}]`
          );
        }
      }
    }
  }
  const launchArgs = obj.launchArgs !== void 0 ? parseStringArray(obj.launchArgs, "launchArgs") : void 0;
  const launchEnv = obj.launchEnv !== void 0 ? parseLaunchEnv(obj.launchEnv) : void 0;
  const directorySwap = obj.directorySwap !== void 0 ? parseDirectorySwap(
    obj.directorySwap,
    itemsSchema,
    configSchema,
    normalizedVariants,
    parsedBackupSuffix
  ) : void 0;
  assertNoItemPathOverlaps(itemsSchema, normalizedVariants, directorySwap, parsedBackupSuffix);
  const pinnedActions = obj.pinnedActions !== void 0 ? parsePinnedActions(obj.pinnedActions, actions) : void 0;
  if (strategy === "shim") {
    if (!normalizedVariants || normalizedVariants.length === 0) {
      throw new AddonError("MANIFEST_INVALID", 'Strategy "shim" requires at least one variant asset');
    }
    for (let i = 0; i < normalizedVariants.length; i++) {
      const v = normalizedVariants[i];
      if (!v.shimFiles || v.shimFiles.length === 0) {
        throw new AddonError("MANIFEST_INVALID", `Strategy "shim" requires non-empty shimFiles on variants[${i}]`);
      }
    }
  } else if (strategy === "companion") {
    if (!normalizedVariants || normalizedVariants.length === 0) {
      if (externalExecutable === void 0) {
        throw new AddonError("MANIFEST_INVALID", 'Strategy "companion" requires at least one variant asset');
      }
    } else {
      for (let i = 0; i < normalizedVariants.length; i++) {
        const v = normalizedVariants[i];
        if (!v.entryPoint && externalExecutable === void 0) {
          throw new AddonError("MANIFEST_INVALID", `Strategy "companion" requires non-empty entryPoint on variants[${i}]`);
        }
      }
    }
  } else if (strategy === "task") {
    if (!normalizedVariants || normalizedVariants.length === 0) {
      if (externalExecutable === void 0) {
        throw new AddonError("MANIFEST_INVALID", 'Strategy "task" requires at least one variant asset');
      }
    } else {
      for (let i = 0; i < normalizedVariants.length; i++) {
        const v = normalizedVariants[i];
        if (!v.entryPoint && externalExecutable === void 0) {
          throw new AddonError("MANIFEST_INVALID", `Strategy "task" requires non-empty entryPoint on variants[${i}]`);
        }
      }
    }
  } else if (strategy === "composite") {
    if (!normalizedVariants || normalizedVariants.length === 0) {
      throw new AddonError("MANIFEST_INVALID", 'Strategy "composite" requires at least one variant asset');
    }
  }
  const hasLaunchPayload = launchArgs !== void 0 && launchArgs.length > 0 || launchEnv !== void 0 && Object.keys(launchEnv).length > 0;
  const hasVariantCapability = normalizedVariants?.some(
    (v) => v.shimFiles !== void 0 && v.shimFiles.length > 0 || v.shimTemplates !== void 0 && v.shimTemplates.length > 0 || Boolean(v.entryPoint)
  ) ?? false;
  const hasExecutionCapability = hasLaunchPayload || hasVariantCapability || externalExecutable !== void 0 || hasActions || directorySwap !== void 0;
  if (!hasExecutionCapability) {
    throw new AddonError(
      "MANIFEST_INVALID",
      "Manifest must declare at least one execution capability (launchArgs, launchEnv, shimFiles, shimTemplates, entryPoint, externalExecutable, actions, or directorySwap)"
    );
  }
  return {
    ...base,
    ...strategy !== void 0 ? { strategy } : {},
    ...itemsSchema !== void 0 ? { itemsSchema } : {},
    ...directorySwap !== void 0 ? { directorySwap } : {},
    ...pinnedActions !== void 0 ? { pinnedActions } : {},
    ...launchArgs !== void 0 ? { launchArgs } : {},
    ...launchEnv !== void 0 ? { launchEnv } : {},
    ...actions !== void 0 ? { actions } : {},
    ...normalizedVariants !== void 0 ? { variants: normalizedVariants } : {}
  };
}

export { AddonError, parseAddonManifest };
