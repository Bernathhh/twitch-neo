# skills.md — Project Skills Index

Project runbooks live under `.agents/skills/<name>/SKILL.md` so Antigravity loads **only 1-line metadata by default** and reads full instructions strictly when relevant (minimizing token usage).

| Skill | Trigger / When to Use | Location |
| :--- | :--- | :--- |
| `webos-release` | Version bump, `npm test && npm run release`, `apps.json` SHA-256/bytes sync, Desktop copy, `git push` + `gh release` | [webos-release](.agents/skills/webos-release/SKILL.md) |
| `twitch-stream-debug` | Stream stalls, `"Commercial break"`, `1440p HEVC`/`1080p AVC` proxy routing, `adblock_loader` / `codecs` debugging | [twitch-stream-debug](.agents/skills/twitch-stream-debug/SKILL.md) |
| `project-memory-sync` | Updating `progress.md`, `plan.md`, `spec.md`, `AGENTS.md`, `skills.md` cleanly after tasks | [project-memory-sync](.agents/skills/project-memory-sync/SKILL.md) |

## Quick Rules for Adding New Project Skills
1. Put procedural runbooks in `.agents/skills/<kebab-name>/SKILL.md` with clear YAML `name` + `description`.
2. Add one row to the table above in `skills.md` — never duplicate full skill bodies across `AGENTS.md`, `agent.md`, and `skills.md`.
3. Keep each `SKILL.md` under ~50 lines (`<= 1 KB`) with exact commands and verification checks.
