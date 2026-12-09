---
name: webos-release
description: >-
  Build, package, verify, copy to Desktop, and publish a new Twitch Neo webOS IPK release.
  Use when bumping app version, running npm run release, updating apps.json, or creating a GitHub release.
---

# webos-release

## Rules
- Never run `ares-install` (user installs manually).
- Never add per-version changelogs to `README.md` (only bump badge & `.ipk` filename).
- Quote `gh release create --notes '...'` with single quotes in zsh so backticks never execute.

## Steps
1. Bump version to `X.Y.Z`:
   - `package.json` (`version`)
   - `assets/appinfo.json` (`version`)
   - `src/index.html` (`vX.Y.Z` settings badge)
   - `README.md` (version badge + install filename only)
2. Build & test (prepend nvm Node 22 if system `/opt/homebrew` node hits `libsimdjson` error):
   ```sh
   export PATH="$HOME/.nvm/versions/node/v22.23.1/bin:$PATH"
   npm test && npm run release
   ```
3. Inspect size & SHA-256 of generated `.ipk`:
   ```sh
   stat -f%z tv.twitch.neo_X.Y.Z_all.ipk
   shasum -a 256 tv.twitch.neo_X.Y.Z_all.ipk
   ```
4. Update `apps.json` (`manifestUrl`, `version`, `ipkUrl`, `ipkHash.sha256`, exact byte `ipkSize`).
5. Copy release artifacts to `/Users/bernat/Desktop/` and remove the previous `.ipk` on Desktop:
   ```sh
   rm -f /Users/bernat/Desktop/tv.twitch.neo_<PREV>_all.ipk
   cp tv.twitch.neo_X.Y.Z_all.ipk twitch.neo.manifest.json /Users/bernat/Desktop/
   ```
6. Prepend release summary to `progress.md`, update `plan.md`, run `npm test`, commit, `git push origin main` (`.githooks/pre-push` auto-verifies `spec-check` + `run-tests`), and run `gh release create vX.Y.Z tv.twitch.neo_X.Y.Z_all.ipk twitch.neo.manifest.json --title "Twitch Neo vX.Y.Z" --notes '...'`.
