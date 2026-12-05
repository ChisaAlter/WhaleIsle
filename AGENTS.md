# Wisle

Electron desktop shell wrapping `vendor/deepseek-harness`.

- Treat `vendor/` as provenance-pinned packages (`check:vendor`); implement host changes under `src/`, `mobile/`, and `scripts/`.
- Preserve existing user data, permissions, and `userData/dsh-home` isolation.
- Reuse shared user caches; keep temp artifacts in task-owned dirs and reclaim in `finally` (retain >= 50 GiB free on C:, unlink junctions safely).
- Verify changes with `npm run lint`, `npm run typecheck`, `npm run check:guards`, and relevant `node --test` specs.
