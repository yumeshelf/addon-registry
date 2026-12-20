# addon-registry Guidelines

## Manifest Validator Single Source of Truth

- `scripts/vendor/manifest-validator.mjs` is auto-generated from `yumeshelf/YumeShelf` (`packages/yume-addons`).
- NEVER edit `scripts/vendor/manifest-validator.mjs` by hand, and NEVER duplicate manifest schema validation rules in `scripts/build-registry.mjs`.
- To update validator rules:
  1. Edit `packages/yume-addons/src/manifest-parser.ts` (or `src/items-manifest-parser.ts`) in `yumeshelf/YumeShelf`.
  2. Run `pnpm --filter @yumeshelf/addons build` to regenerate `dist/manifest-validator.mjs`.
  3. Copy `dist/manifest-validator.mjs` verbatim to `scripts/vendor/manifest-validator.mjs`.
  4. Run `node scripts/build-registry.mjs --check && node --test scripts/verify-hashes.test.mjs`.
