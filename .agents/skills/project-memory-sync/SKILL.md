---
name: project-memory-sync
description: >-
  Update AGENTS.md, agent.md, spec.md, plan.md, progress.md, and skills.md after code or release changes.
  Use at task completion or onboarding to keep workspace memory accurate and token-lean.
---

# project-memory-sync

## Rules
- Keep `AGENTS.md` `<= 55` lines (it is always loaded inline). Put bulky details in `spec.md` or `.agents/skills/`.
- Always **prepend** to `progress.md` right below the header comment (`<= 5` bullets per entry: `Changed`, `Why`, `Files`, `Verified`).
- Record only directly observed symbols, commits, byte sizes, and test counts — never guess.
- Never modify `tests/*` without explicit user permission; ask first before altering tests or `spec.md` contracts.

## Sync Checklist
1. `progress.md`: prepend new entry at top with date, version/commit, files touched, test result.
2. `plan.md`: mark completed boxes, update current version line, add follow-ups or real-TV checks discovered.
3. `spec.md`: update only if exported APIs, storage keys, Hls.js bounds, keycodes, or routing rules changed.
4. `skills.md` / `.agents/skills/`: add or refine runbook only if a repeatable multi-step workflow changed.
