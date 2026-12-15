# Building YumeShelf Add-ons

A YumeShelf add-on is a JSON manifest paired with an optional release zip hosted on any HTTPS URL (such as a GitHub Release on your own repository). You do not need to host add-on source code inside the `yumeshelf` GitHub organization.

Reference [`manifest.example.jsonc`](./manifest.example.jsonc) for every `manifestVersion: 1` field.

## Choosing a Strategy

Every add-on declares one `strategy` in its manifest. Pick the simplest one that fits what your tool does.

### `launch-args`
Appends CLI arguments (`launchArgs`) or environment variables (`launchEnv`) when YumeShelf launches a game. No release zip or `variants` entry is needed.

### `shim`
Copies files listed in `variants[].shimFiles` from the extracted add-on directory into the game directory before launch, then removes them after the game exits.

- Existing files in the game directory are backed up with a `.yumeshelf-bak` suffix and restored on exit.
- Paths must be relative to the add-on directory and stay inside the game directory (`..` traversal and symlinks are rejected).
- If two enabled add-ons target the same file path in a game directory, launch is aborted with a collision error.

### `companion`
Spawns `variants[].entryPoint` alongside the game process and stops it when the game exits.

- Runs with `shell: false`, `windowsHide: true`, `stdio: 'ignore'`, and `cwd` set to the installed add-on directory.
- Raw `.bat` and `.cmd` entry points are blocked. Ship a compiled executable or a wrapper binary instead.
- YumeShelf injects four environment variables into the companion process:
  - `YUMESHELF_GAME_EXE`: absolute path to the launched game executable.
  - `YUMESHELF_GAME_DIR`: directory containing the game executable.
  - `YUMESHELF_GAME_KEY`: internal YumeShelf identifier for the game.
  - `YUMESHELF_HOST_PID`: PID of the YumeShelf main process.
- Extra static arguments can be passed via `variants[].companionArgs`.
- When the game exits, YumeShelf requests graceful shutdown and kills the process tree after 5 seconds if it is still running.

### `composite`
Combines `launchArgs`/`launchEnv` with `shimFiles` and/or a `companion` `entryPoint` in one add-on.

### `task`
Runs on-demand background jobs declared under `actions[]` using `variants[].entryPoint`.

Each action defines an `argsTemplate` array that supports `{{key}}` placeholders:
- Built-in keys: `{{gameDir}}`, `{{gameExe}}`, `{{gameKey}}`, `{{addonDir}}`.
- Custom keys from the action's `inputs[]` schema or the add-on's `configSchema`.
- If an optional placeholder resolves to empty or undefined, YumeShelf omits that token and also drops the preceding flag token (for example, `["--lang", "{{targetLang}}"]`).

To report progress in the YumeShelf task UI, write to `stdout` and set `progressFormat` on the action:
- `json-stream`: one JSON object per line with numeric `percent` (`0`-`100`) and optional `step` (or `message`) string, for example `{"percent": 40, "step": "Extracting scripts"}`.
- `percent`: any line containing a percentage token such as `42%` or `42.5%`.
- `regex`: set `progressRegex` where capture group 1 is the numeric percent and optional capture group 2 is the step label.

## Settings and Credentials

- `configSchema` renders per-game settings in the add-on Settings tab (`string`, `number`, `boolean`, `select`).
- `credentialsSchema` stores secrets in the OS keychain and injects them as environment variables at runtime (up to 16 keys). If `envVar` is omitted, YumeShelf uses `YUMESHELF_CREDENTIAL_<KEY>`. System and loader variables (`PATH`, `LD_*`, `DYLD_*`, `NODE_OPTIONS`, etc.) are blocked. Secret values are automatically redacted from task output logs.

## Packaging a Release Zip

For `shim`, `companion`, `composite`, and `task` add-ons, package your files into a `.zip` archive with `manifest.json` at the root alongside the relative paths referenced by `entryPoint` or `shimFiles`:

```text
example-addon-v1.0.0-win32-x64.zip
├── manifest.json
└── example-helper.exe
```

Compute the 64-character lowercase hex SHA-256 checksum for the manifest `variants[].sha256` field:

```powershell
# Windows (PowerShell)
(Get-FileHash -Algorithm SHA256 .\example-addon-v1.0.0-win32-x64.zip).Hash.ToLower()
```

```bash
# Linux / macOS
sha256sum example-addon-v1.0.0-linux-x64.zip
```

## Testing Locally Before Publishing

You can install and test an unpublished build directly inside YumeShelf without hosting a zip or computing a checksum first:

1. Create a `.zip` containing a `manifest.json` at the root and your payload files. You can omit `downloadUrl` and `sha256` during local import (they are only required when submitting `addons/<id>.json` to this registry).
2. Open **Manage Add-ons -> Marketplace -> Import Local Archive** in YumeShelf and select the `.zip`.
3. Enable the add-on on a test game and verify launch, settings, cleanup, or task execution.

## Publishing to the Registry

1. Upload the `.zip` archive to an HTTPS release URL (for example, a GitHub Release on your repository).
2. Fork this repository and copy [`manifest.example.jsonc`](./manifest.example.jsonc) to `addons/<id>.json`, removing all `//` comments.
3. Fill in `downloadUrl`, `sha256`, `authorUrl`, `repositoryUrl`, `readmeUrl`, `changelogUrl`, and `licenseUrl` (all `https:`).
4. Validate locally without touching `registry.json`:
   ```bash
   node scripts/build-registry.mjs --check
   ```
5. Open a pull request against `main`. CI validates the manifest and rebuilds `registry.json` automatically on merge.

## Working Examples

- `companion` (Windows native hook): [yumeshelf/addon-background-win32](https://github.com/yumeshelf/addon-background-win32)
- `launch-args` (zero-binary Chromium flag): [yumeshelf/addon-background-chromium](https://github.com/yumeshelf/addon-background-chromium)
