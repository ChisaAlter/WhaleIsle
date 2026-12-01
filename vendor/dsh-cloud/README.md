# dsh-cloud

Built-in Wisle Cloud desktop plugin (`vendor/dsh-cloud`).

## Responsibilities

- Host plugin (`lib/index.js`): registers `cloudStatus` service without disrupting pure local `dsh web`.
- Browser client (`client-src/` -> `client/client.js`):
  - Takes over `settings.launcher` (declaring `settings.launcher.action`) and `settings.notice` while preserving all `account-settings-entry.md` invariants (`ui-settings-remote`, focus restoration, single settings trigger).
  - Permanently registers `settings.section('account')` (`order: -10`) for Official / Self-Hosted cloud sign-in, Space listing, Capy 6-state device management, `.seal` trust policy, and 30-day standing grants via `window.shell.cloud`.
  - Contributes opt-in (default off) credential sync & 3-tier model routing controls into `settings.models.provider-card.extras`.
  - Contributes sidebar badges (`sidebar.session.row.badge`), new-conversation execution target selection (`conversation.hero.options`), and cloud/local handoff actions (`conversation.session.header.actions`).
  - Wires `client-src/multiplexer-boot.js` onto `window.__DSH_TRANSPORT__` & `window.__DSH_FILE_UPLOAD__` only when signed in with an active `proxyBaseUrl`.
