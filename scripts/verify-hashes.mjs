#!/usr/bin/env node
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ADDONS_DIR = path.join(ROOT_DIR, 'addons');

const SHA256_RE = /^[a-fA-F0-9]{64}$/;
const RETRYABLE_STATUS_CODES = new Set([502, 503, 504]);
const MAX_TRANSIENT_RETRIES = 2;
const DEFAULT_MAX_DOWNLOAD_BYTES = 2 * 1024 ** 3;
const DEFAULT_TIMEOUT_MS = 60_000;
const DEFAULT_MAX_REDIRECTS = 5;

function isPrivateIpv4(ip) {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  return false;
}

function isPrivateIpv6(ip) {
  const normalized = ip.toLowerCase();
  if (normalized === '::1' || normalized === '::' || normalized === '0:0:0:0:0:0:0:1' || normalized === '0:0:0:0:0:0:0:0') {
    return true;
  }
  // IPv4-mapped IPv6 (e.g. ::ffff:127.0.0.1 or ::ffff:7f00:1)
  if (normalized.startsWith('::ffff:')) {
    const tail = normalized.slice('::ffff:'.length);
    if (net.isIP(tail) === 4) {
      return isPrivateIpv4(tail);
    }
    const hexParts = tail.split(':');
    if (hexParts.length === 2) {
      const hi = parseInt(hexParts[0], 16);
      const lo = parseInt(hexParts[1], 16);
      if (!Number.isNaN(hi) && !Number.isNaN(lo)) {
        const ipv4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
        return isPrivateIpv4(ipv4);
      }
    }
  }
  const firstGroup = normalized.split(':')[0] || '';
  // fc00::/7 (ULA) -> fc.. or fd..
  if (firstGroup.length === 4 && (firstGroup.startsWith('fc') || firstGroup.startsWith('fd'))) {
    return true;
  }
  // fe80::/10 (link-local) -> fe80..febf
  if (firstGroup.length === 4 && /^fe[89ab][0-9a-f]$/.test(firstGroup)) {
    return true;
  }
  return false;
}

export function isPrivateOrLoopbackHost(hostname) {
  const stripped = hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
  if (!stripped) return true;
  if (
    stripped === 'localhost' ||
    stripped.endsWith('.localhost') ||
    stripped.endsWith('.local') ||
    stripped.endsWith('.internal')
  ) {
    return true;
  }
  const ipVersion = net.isIP(stripped);
  if (ipVersion === 4) return isPrivateIpv4(stripped);
  if (ipVersion === 6) return isPrivateIpv6(stripped);
  return false;
}

function validateDownloadUrl(rawUrl, contextLabel) {
  if (typeof rawUrl !== 'string' || rawUrl.trim().length === 0) {
    throw new Error(`${contextLabel}: downloadUrl must be a non-empty string`);
  }
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`${contextLabel}: invalid downloadUrl "${rawUrl}"`);
  }
  if (parsed.protocol !== 'https:') {
    throw new Error(`${contextLabel}: downloadUrl must use https: protocol (got ${parsed.protocol})`);
  }
  if (parsed.username !== '' || parsed.password !== '') {
    throw new Error(`${contextLabel}: downloadUrl must not embed credentials`);
  }
  if (isPrivateOrLoopbackHost(parsed.hostname)) {
    throw new Error(`${contextLabel}: downloadUrl host "${parsed.hostname}" is private or loopback`);
  }
  return parsed.href;
}

async function cancelBodySafely(response) {
  try {
    await response?.body?.cancel();
  } catch {
    // Ignore cancellation errors on already-closed or locked streams.
  }
}

async function fetchAndHashUrl(
  initialUrl,
  contextLabel,
  { fetchImpl, maxDownloadBytes, timeoutMs, maxRedirects, sleepFn }
) {
  validateDownloadUrl(initialUrl, contextLabel);

  let lastError;
  for (let attempt = 0; attempt <= MAX_TRANSIENT_RETRIES; attempt += 1) {
    let currentUrl = initialUrl;
    const visited = new Set([currentUrl]);
    let redirectCount = 0;
    let shouldRetry = false;

    while (true) {
      const controller = new AbortController();
      let timeoutId;
      const armTimeout = () => {
        if (timeoutId !== undefined) clearTimeout(timeoutId);
        timeoutId = setTimeout(() => {
          controller.abort(new Error(`${contextLabel}: request timed out after ${timeoutMs}ms`));
        }, timeoutMs);
      };

      let response;
      try {
        armTimeout();
        response = await fetchImpl(currentUrl, {
          method: 'GET',
          redirect: 'manual',
          signal: controller.signal,
        });

        const status = response.status;

        if (status >= 300 && status < 400) {
          await cancelBodySafely(response);
          const location = response.headers?.get?.('location');
          if (!location) {
            throw new Error(`${contextLabel}: HTTP ${status} redirect missing Location header`);
          }
          if (redirectCount >= maxRedirects) {
            throw new Error(`${contextLabel}: exceeded maximum redirects (${maxRedirects})`);
          }
          let nextUrl;
          try {
            nextUrl = new URL(location, currentUrl).href;
          } catch {
            throw new Error(`${contextLabel}: invalid redirect Location "${location}"`);
          }
          if (visited.has(nextUrl)) {
            throw new Error(`${contextLabel}: circular redirect detected to "${nextUrl}"`);
          }
          validateDownloadUrl(nextUrl, `${contextLabel} (redirect)`);
          visited.add(nextUrl);
          currentUrl = nextUrl;
          redirectCount += 1;
          continue;
        }

        if (RETRYABLE_STATUS_CODES.has(status)) {
          await cancelBodySafely(response);
          lastError = new Error(`${contextLabel}: HTTP ${status} from ${currentUrl}`);
          if (attempt < MAX_TRANSIENT_RETRIES) {
            shouldRetry = true;
            break;
          }
          throw lastError;
        }

        if (status < 200 || status >= 300) {
          await cancelBodySafely(response);
          throw new Error(`${contextLabel}: HTTP ${status} from ${currentUrl}`);
        }

        const contentLengthHeader = response.headers?.get?.('content-length');
        if (contentLengthHeader !== null && contentLengthHeader !== undefined && contentLengthHeader !== '') {
          const declaredBytes = Number(contentLengthHeader);
          if (Number.isFinite(declaredBytes) && declaredBytes > maxDownloadBytes) {
            await cancelBodySafely(response);
            throw new Error(
              `${contextLabel}: Content-Length ${declaredBytes} exceeds maxDownloadBytes (${maxDownloadBytes})`
            );
          }
        }

        const hash = crypto.createHash('sha256');
        let totalBytes = 0;

        if (response.body) {
          const reader = response.body.getReader();
          try {
            while (true) {
              armTimeout();
              const { done, value } = await reader.read();
              if (done) break;
              const chunk = value instanceof Uint8Array ? value : Buffer.from(value);
              totalBytes += chunk.byteLength;
              if (totalBytes > maxDownloadBytes) {
                await reader.cancel().catch(() => {});
                throw new Error(
                  `${contextLabel}: download size ${totalBytes} exceeds maxDownloadBytes (${maxDownloadBytes})`
                );
              }
              hash.update(chunk);
            }
          } finally {
            try {
              reader.releaseLock();
            } catch {
              // Ignore if already released.
            }
          }
        }

        return {
          sha256: hash.digest('hex').toLowerCase(),
          bytes: totalBytes,
        };
      } finally {
        if (timeoutId !== undefined) clearTimeout(timeoutId);
      }
    }

    if (shouldRetry) {
      const baseDelayMs = 500 * 2 ** attempt;
      const jitterMs = Math.floor(Math.random() * 250);
      await sleepFn(baseDelayMs + jitterMs);
    }
  }

  throw lastError ?? new Error(`${contextLabel}: failed to verify ${initialUrl}`);
}

export async function verifyManifestFiles(
  filePaths,
  {
    fetchImpl = globalThis.fetch,
    maxDownloadBytes = DEFAULT_MAX_DOWNLOAD_BYTES,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    maxRedirects = DEFAULT_MAX_REDIRECTS,
    sleepFn = (ms) => new Promise((r) => setTimeout(r, ms)),
  } = {}
) {
  if (!Array.isArray(filePaths)) {
    throw new Error('filePaths must be an array of manifest paths');
  }

  const urlCache = new Map();
  const results = [];
  let checkedFiles = 0;
  let checkedVariants = 0;

  for (const filePath of filePaths) {
    let manifest;
    try {
      manifest = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    } catch (err) {
      throw new Error(`${filePath}: failed to read/parse manifest JSON (${err.message})`);
    }

    checkedFiles += 1;
    const variants = Array.isArray(manifest?.variants) ? manifest.variants : [];
    if (variants.length === 0) {
      continue;
    }

    for (let idx = 0; idx < variants.length; idx += 1) {
      const variant = variants[idx];
      const variantLabel = variant?.id ? `${filePath}#${variant.id}` : `${filePath}#variants[${idx}]`;
      const expectedSha256 = typeof variant?.sha256 === 'string' ? variant.sha256.toLowerCase() : '';
      if (!SHA256_RE.test(expectedSha256)) {
        throw new Error(`${variantLabel}: invalid sha256 "${String(variant?.sha256)}"`);
      }

      const normalizedUrl = validateDownloadUrl(variant?.downloadUrl, variantLabel);
      let fetched = urlCache.get(normalizedUrl);
      if (!fetched) {
        fetched = await fetchAndHashUrl(normalizedUrl, variantLabel, {
          fetchImpl,
          maxDownloadBytes,
          timeoutMs,
          maxRedirects,
          sleepFn,
        });
        urlCache.set(normalizedUrl, fetched);
      }

      if (fetched.sha256 !== expectedSha256) {
        throw new Error(
          `${variantLabel}: sha256 mismatch (expected ${expectedSha256}, got ${fetched.sha256})`
        );
      }

      checkedVariants += 1;
      results.push({
        filePath,
        variantId: variant?.id ?? `variants[${idx}]`,
        downloadUrl: normalizedUrl,
        sha256: fetched.sha256,
        bytes: fetched.bytes,
      });
    }
  }

  return {
    checkedFiles,
    checkedVariants,
    results,
  };
}

function parseCliArgs(argv) {
  const files = [];
  let all = false;
  let collectingFiles = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--all') {
      all = true;
      collectingFiles = false;
    } else if (arg === '--files') {
      collectingFiles = true;
    } else if (arg.startsWith('--')) {
      throw new Error(`Unknown flag: ${arg}`);
    } else if (collectingFiles) {
      files.push(arg);
    } else {
      files.push(arg);
    }
  }

  if (all) {
    if (!fs.existsSync(ADDONS_DIR)) {
      throw new Error(`Missing addons directory: ${ADDONS_DIR}`);
    }
    return fs
      .readdirSync(ADDONS_DIR, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
      .map((entry) => path.join(ADDONS_DIR, entry.name))
      .sort();
  }

  return files;
}

async function runCli() {
  try {
    const filePaths = parseCliArgs(process.argv.slice(2));
    if (filePaths.length === 0) {
      console.log('No manifest files specified; nothing to verify.');
      return;
    }
    const summary = await verifyManifestFiles(filePaths);
    console.log(
      `Verified ${summary.checkedVariants} variant(s) across ${summary.checkedFiles} manifest file(s).`
    );
  } catch (err) {
    console.error(`Hash verification failed: ${err.message}`);
    process.exit(1);
  }
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  await runCli();
}
