# agent.md — Workspace Memory & Token-Saving Playbook

> **Canonical auto-loaded rules live in [AGENTS.md](./AGENTS.md)** (loaded automatically by Antigravity without extra token bloat). Keep this file concise and non-duplicative.

## File Map
| File | Role | How to Read Cheaply |
| :--- | :--- | :--- |
| [AGENTS.md](./AGENTS.md) | Always-on rules, invariants, toolchain | Auto-injected (~40 lines) |
| [spec.md](./spec.md) | Full technical spec: modules, exports, HLS/adblock, keycodes | `grep -n "^##"` -> read needed section |
| [plan.md](./plan.md) | Milestones, open backlog, real-TV QA checklist | Read full (~65 lines) |
| [progress.md](./progress.md) | Reverse-chronological change log (newest at top) | Read `StartLine=1, EndLine=45` |
| [skills.md](./skills.md) | Quick index of project runbooks (`.agents/skills/*`) | Loaded on demand by Antigravity |

## Working Protocol
1. **Before coding:** Read `progress.md` top + relevant section of `spec.md` + `plan.md`. Inspect only target functions via `grep` + bounded `read_file`.
2. **During edits:** Preserve `chrome: '53'` syntax compatibility (`hls.js` + vanilla JS), avoid duplicating helpers, and **never alter `tests/*` without explicit user permission**. Run `npm test` (`spec-check.mjs` + `run-tests.mjs`) before every commit/push (enforced automatically by `.githooks/pre-push`).
3. **Ask-First Rule:** Before changing tests, altering `spec.md` contracts, or making non-trivial architecture/UX decisions, stop and ask the user explicitly.
4. **After task / release:** Prepend new entry at top of `progress.md`; update `plan.md` checkboxes and `spec.md` contracts only when behavior/exports change.
