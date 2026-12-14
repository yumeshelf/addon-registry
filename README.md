# YumeShelf Add-on Registry

Central index of add-ons for [YumeShelf](https://github.com/yumeshelf/YumeShelf).

## How YumeShelf Uses This Repository

YumeShelf reads [`registry.json`](./registry.json) from `main` to populate the in-app Marketplace.

## Submitting an Add-on

Start from [`manifest.example.jsonc`](./manifest.example.jsonc), which documents every `manifestVersion: 1` field inline. Strip all `//` comments before saving as `manifest.json` in your add-on repository and adding the entry to `addons[]` in [`registry.json`](./registry.json).

Supported strategies:
- `launch-args`: passes extra CLI arguments (`launchArgs`) or environment variables (`launchEnv`) when launching a game; no downloadable zip required.
- `shim`: copies `shimFiles` from a release archive into the game directory before launch and cleans them up after exit.
- `companion`: runs a helper binary (`entryPoint`) alongside the game process.
- `composite`: combines `launch-args` with `shim` and/or `companion`.
- `task`: runs on-demand actions (`actions[]`) with structured inputs and progress reporting.

Before opening a pull request to update `registry.json`:
- Use `https:` URLs for `downloadUrl`, `authorUrl`, `repositoryUrl`, `readmeUrl`, and `changelogUrl`.
- Match each downloadable archive's exact 64-character hex `sha256` checksum.
- Keep `id` in lowercase kebab-case (`2-64` chars) and `version` in SemVer 2.0.0 format.

## Requesting an Add-on

Use **Manage Add-ons -> Request Add-on** inside YumeShelf, or [open an issue](https://github.com/yumeshelf/addon-registry/issues/new?labels=addon-request) with the tool name, link, target engine, and a short description.
