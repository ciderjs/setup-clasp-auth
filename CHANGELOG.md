# Changelog

All notable changes to `@ciderjs/clasp-auth` / `ciderjs/setup-clasp-auth` will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.2] - 2027-01-02

### Added

- **Library entry point (`src/index.ts`)**: Separated side-effect-free library exports (`exports["."]`, `main`, `module`, `types` with `.d.mts` / `.d.cts`) from the CLI entry point (`bin/clasp-auth.js` -> `dist/cli.cjs`).
- **Action defense-in-depth (`src/action/lib.ts`)**:
  - Automatically mask decoded JSON payloads and sensitive credential fields (`access_token`, `refresh_token`, `client_secret`, `clientSecret`, `id_token`) via `core.setSecret()`.
  - Verify real parent directory paths with `realpathSync` (before and after `mkdirSync`) and reject symbolic links or directories via `lstatSync`.
  - Write secret files directly with `{ encoding: 'utf8', mode: 0o600 }` and register `core.saveState()` before writing so post cleanup runs even on partial failures.
  - Warn via `core.warning()` when overwriting an existing regular file and document self-hosted runner behavior.
- **Upload input & schema validation (`src/uploadSecrets.ts`, `src/utils.ts`)**: Validate `owner/repo` format via `validateRepoFormat()` before invoking `gh`, and enforce `validateClaspConfig()` / `validateClaspProjectConfig()` before uploading Secrets.
- **`CHANGELOG.md`**: Added release history starting from `v0.1.0`.

### Changed

- **`deleteSecrets` exit code contract**: Treat only missing Secrets (`404` / not found) as skipped warnings (exit code `0`); exit with code `1` on permission, authentication, or other `gh` errors, and document the CLI exit code contract in `README.md`.
- **Publish workflow hardening (`.github/workflows/publish.yml`)**: Default `workflow_dispatch` `dry_run` to `true`, verify `dist/action` freshness and npm tarball hygiene during publish, and skip `npm publish` if the target version is already published so `update-major-tag` can be safely re-run.
- **Smaller npm package**: Moved `@actions/core` to `devDependencies`, excluded `dist/action` from npm `files`, removed legacy `.npmignore`, and enforced `dist/action/` exclusion in CI tarball checks.
- **Documentation sync**: Updated `README.md` and `.docs/USAGE_GUIDE.md` to `v1` specifications (`@v1`, Node 24, clasp v2/v3, multi-env options, library exports, `delete` scope, and security behavior).

### Fixed

- Fixed misleading "Repository not found" message when GitHub CLI (`gh`) is not installed.
- Added `os.homedir()` fallback in `getClasprcPath()` when `HOME` / `USERPROFILE` is unset.

## [1.0.1] - 2026-12-29

### Fixed

- Relaxed CLI `engines.node` to `^22.13.0 || >=24.0.0` (#23).

## [1.0.0] - 2026-12-29

### Added

- Stable `v1.0.0` release with automatic floating major tag (`v1`) update on release (#21).
- Multi-environment real-runner Action smoke test workflow job (#20).

## [0.6.0] - 2026-12-29

### Added

- Base64 / JSON input validation and workspace path traversal guard in the GitHub Action, clasp v3 `.clasprc.json` validation support, and CI `dist/action` freshness check (#19).

## [0.5.0] - 2026-12-25

### Added

- Multi-environment CLI options (`--file`, `--secret-name`, `--env`) and Action `clasp_json_path` input (#16).

## [0.4.1] - 2026-12-23

### Changed

- Migrated bundler to `tsdown` and standardized toolchain (TypeScript, Biome, Vitest, pnpm, Node 24 CI, OIDC Trusted Publishing) (#13).

## [0.4.0] - 2026-12-19

### Changed

- Renamed GitHub repository to `ciderjs/setup-clasp-auth` (#12).

## [0.3.0] - 2026-09-29

### Added

- Added `.clasp.json` support (`CLASP_JSON` secret), `clasprc_json` Action input, `0600` file permissions, and automatic post-action cleanup (#11).

## [0.2.1] - 2026-09-29

### Added

- Added GitHub Actions CI and release workflows (#10).

## [0.2.0] - 2025-11-25

### Added

- Introduced CLI commands (`upload`, `delete`, `list`, `verify`) (#9).

## [0.1.0] - 2025-11-04

### Added

- Initial release of `@ciderjs/clasp-auth` (#2).
