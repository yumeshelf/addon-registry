# YumeShelf Add-on Registry

Central index of add-ons for [YumeShelf](https://github.com/yumeshelf/YumeShelf).

## How YumeShelf Uses This Repository

YumeShelf reads the compiled [`registry.json`](./registry.json) from `main` to populate the in-app Marketplace. Do not edit `registry.json` by hand; GitHub Actions automatically rebuilds it from `addons/*.json` on merge to `main`.

## Submitting or Updating an Add-on

For a full walkthrough of add-on strategies, runtime contracts, local testing, and packaging, see [DEVELOPER_GUIDE.md](./DEVELOPER_GUIDE.md).

1. Start from [`manifest.example.jsonc`](./manifest.example.jsonc), which documents every `manifestVersion: 1` field inline. Strip all `//` comments so the file is valid JSON.
2. Add or update `addons/<id>.json` (filename must match the manifest `id`).
3. Open a pull request against `main` without modifying `registry.json`. CI runs `node scripts/build-registry.mjs --check` to validate the manifest.

Supported strategies:
- `launch-args`: passes extra CLI arguments (`launchArgs`) or environment variables (`launchEnv`) when launching a game; no downloadable zip required.
- `shim`: copies `shimFiles` from a release archive into the game directory before launch and cleans them up after exit.
- `companion`: runs a helper binary (`entryPoint`) alongside the game process.
- `composite`: combines `launch-args` with `shim` and/or `companion`.
- `task`: runs on-demand actions (`actions[]`) with structured inputs and progress reporting.

Validation rules checked on every PR:
- Filename matches `addons/<id>.json`, with lowercase kebab-case `id` (`2-64` chars) and SemVer 2.0.0 `version`.
- `downloadUrl`, `authorUrl`, `repositoryUrl`, `readmeUrl`, `changelogUrl`, and `licenseUrl` use `https:`.
- Every downloadable variant includes its exact 64-character hex `sha256` checksum.

## Requesting an Add-on

Use **Manage Add-ons -> Request Add-on** inside YumeShelf, or [open an issue](https://github.com/yumeshelf/addon-registry/issues/new?labels=addon-request) with the tool name, link, target engine, and a short description.
