// Stylesheet for the remote-workspace UI. Tags are claimed by the module
// loader's HMR bookkeeping through data-plugin, and data-plugin-css dedupes
// repeat installs.
const STYLE_ID = 'dsh-remote'

const CSS = `
.dshr-row { display: flex; align-items: center; gap: 8px; min-width: 0; }
.dshr-rowBetween { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.dshr-col { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.dshr-grow { flex: 1; min-width: 0; }
.dshr-muted { color: var(--dsw-alias-label-tertiary); }
.dshr-secondary { color: var(--dsw-alias-label-secondary); }
.dshr-caption { color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 18px; }
.dshr-error { color: var(--dsw-alias-state-error-primary); font-size: 12px; line-height: 1.5; }
.dshr-ok { color: var(--dsw-alias-state-success-primary); font-size: 12px; }
.dshr-warn { color: var(--dsw-alias-state-warn-primary); }
.dshr-ellipsis { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dshr-mono { font-family: var(--ds-font-family-code, var(--dsw-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace)); }
.dshr-mono input { font-family: var(--ds-font-family-code, var(--dsw-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace)); }
.dshr-iconBtn, button.dshr-iconBtn { display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px; padding: 0; border: none; border-radius: var(--dsw-radius-sm); background: transparent; color: var(--dsw-alias-label-secondary); cursor: pointer; }
.dshr-iconBtn:hover:not(:disabled), button.dshr-iconBtn:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
.dshr-iconBtn:disabled, button.dshr-iconBtn:disabled { opacity: 0.4; cursor: not-allowed; }
.dshr-miniSpinner { display: inline-block; width: 10px; height: 10px; box-sizing: border-box; border: 1.5px solid currentColor; border-right-color: transparent; border-radius: 50%; animation: dshr-feedback-spin .8s linear infinite; }
@keyframes dshr-feedback-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .dshr-miniSpinner { animation: none; } }

.dshr-statusRow { display: flex; align-items: center; gap: 8px; padding: 14px 16px; border-radius: var(--dsw-radius-md); background: var(--dsw-alias-settings-card-fill, var(--dsw-alias-bg-layer-1)); border: 0.5px solid var(--dsw-alias-border-l2); font-size: 13px; line-height: 20px; color: var(--dsw-alias-label-secondary); }
.dshr-errorCard { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 12px; padding: 14px 16px; border-radius: var(--dsw-radius-md); background: var(--dsw-alias-settings-card-fill, var(--dsw-alias-bg-layer-1)); border: 0.5px solid color-mix(in srgb, var(--dsw-alias-state-error-primary) 35%, transparent); color: var(--dsw-alias-state-error-primary); font-size: 13px; line-height: 20px; }
.dshr-errorText { flex: 1; min-width: 200px; }

.dshr-activeHead { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 12px; padding: 14px 16px; min-height: 52px; box-sizing: border-box; }
.dshr-activeIdentity { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; min-width: 0; flex: 1; }
.dshr-activeName { font-size: 14px; line-height: 22px; font-weight: 600; color: var(--dsw-alias-label-primary); min-width: 0; }
.dshr-rowActions { display: inline-flex; align-items: center; flex-wrap: wrap; gap: 6px; flex-shrink: 0; }
.dshr-kvGrid { display: grid; grid-template-columns: 92px minmax(0, 1fr); gap: 8px 12px; padding: 14px 16px; align-items: center; }
@media (max-width: 520px) { .dshr-kvGrid { grid-template-columns: minmax(0, 1fr); gap: 4px; } }
.dshr-kvLabel { font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-tertiary); }
.dshr-kvValueRow { display: flex; align-items: center; gap: 6px; min-width: 0; }
.dshr-kvValue { font-size: 12.5px; line-height: 18px; color: var(--dsw-alias-label-primary); min-width: 0; flex: 1; }
.dshr-copyBtn, button.dshr-copyBtn { width: 28px; height: 28px; padding: 0; flex: none; color: var(--dsw-alias-label-tertiary); }

.dshr-machineRowCurrent { background: var(--dsw-alias-interactive-bg-hover); }
.dshr-badgeGroup { display: inline-flex; align-items: center; flex-wrap: wrap; gap: 6px; }
.dshr-machineSubLine { display: block; max-width: 100%; }
.dshr-dangerBtn:hover:not(:disabled), button.dshr-dangerBtn:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover-danger); color: var(--dsw-alias-state-error-primary); }
button.dshr-dangerConfirm { background: var(--dsw-alias-state-error-primary); color: var(--dsw-alias-label-on-color); }
button.dshr-dangerConfirm:hover:not(:disabled) { background: var(--dsw-alias-state-error-primary); opacity: 0.9; }

.dshr-forwardAddRow { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; padding: 12px 16px; }
.dshr-forwardPort { width: 92px; }
.dshr-forwardHost { width: 140px; }
.dshr-auditRow { padding: 12px 16px; }
.dshr-audit { margin: 0; max-height: 220px; overflow-y: auto; border: 0.5px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-sm); background: var(--dsw-alias-markdown-code-block, var(--dsw-alias-bg-base)); padding: 10px 12px; font-family: var(--ds-font-family-code, var(--dsw-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace)); font-size: 11.5px; line-height: 1.6; color: var(--dsw-alias-label-secondary); white-space: pre-wrap; word-break: break-word; }
.dshr-emptyState { display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 28px 16px; text-align: center; color: var(--dsw-alias-label-primary); font-size: 13px; line-height: 20px; font-weight: 500; }
.dshr-emptyState .dshr-caption { font-weight: 400; color: var(--dsw-alias-label-secondary); }
.dshr-emptyActions { display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 8px; margin-top: 6px; }

[role='dialog'].dshr-formModal { width: min(560px, calc(100vw - 48px)); max-width: calc(100vw - 48px); max-height: 100%; }
.dshr-formModalContent { max-height: calc(100vh - 180px); overflow-y: auto; }
.dshr-modalForm { display: flex; flex-direction: column; gap: 16px; }
.dshr-formSection { display: flex; flex-direction: column; gap: 10px; }
.dshr-formSectionTitle { font-size: 12px; line-height: 18px; font-weight: 500; color: var(--dsw-alias-label-secondary); }
.dshr-formGrid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px 12px; scroll-margin-bottom: 16px; }
.dshr-formSpan2 { grid-column: 1 / -1; }
@media (max-width: 520px) { .dshr-formGrid { grid-template-columns: minmax(0, 1fr); } }
.dshr-field { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.dshr-fieldLabel { font-size: 12px; line-height: 18px; font-weight: 500; color: var(--dsw-alias-label-secondary); }
.dshr-switchGroup { display: flex; flex-direction: column; border-radius: var(--dsw-radius-md); border: 0.5px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-settings-card-fill, var(--dsw-alias-bg-layer-1)); overflow: hidden; }
.dshr-switchRow { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: 44px; box-sizing: border-box; padding: 8px 14px; border-bottom: 0.5px solid var(--dsw-alias-border-l1); cursor: pointer; }
.dshr-switchRow:last-child { border-bottom: none; }
@media (hover: hover) { .dshr-switchRow:hover { background: var(--dsw-alias-interactive-bg-hover); } }
.dshr-switchLabelText { font-size: 13px; line-height: 20px; color: var(--dsw-alias-label-primary); user-select: none; }
.dshr-proxyToggle { display: flex; align-items: center; justify-content: space-between; gap: 8px; width: 100%; padding: 8px 12px; border: 0.5px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-sm); background: transparent; color: var(--dsw-alias-label-primary); font: inherit; font-size: 13px; line-height: 20px; font-weight: 500; cursor: pointer; text-align: left; }
.dshr-proxyToggle:hover { background: var(--dsw-alias-interactive-bg-hover); }
.dshr-proxyToggleLeft { display: inline-flex; align-items: center; gap: 6px; min-width: 0; }
.dshr-modalFooter { display: flex; align-items: center; justify-content: space-between; gap: 8px; width: 100%; }
.dshr-modalFooterEnd { display: inline-flex; align-items: center; gap: 8px; margin-left: auto; }

.dshr-formLabel { font-size: 12px; color: var(--dsw-alias-label-secondary); text-align: right; }
.dshr-flow { display: flex; flex-direction: column; min-height: 0; min-width: 0; flex: 1; color: var(--dsw-alias-label-primary); }
.dshr-flowContent { display: flex; flex-direction: column; gap: 12px; flex: 1 1 0; min-height: 0; overflow: auto; padding: 16px 24px; }
.dshr-flowContent > .dshr-row { flex: none; }
.dshr-flowContent .dshr-formLabel { flex: none; }
.dshr-flowContent .dshr-iconBtn { flex: none; }
.dshr-flowContent .dshr-list { min-height: 80px; max-height: none; }
.dshr-flowContent .dshr-emptyState { flex: 1; justify-content: center; }
.dshr-flowStatus { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12px; flex: 1; padding: 16px; text-align: center; overflow-wrap: anywhere; }
.dshr-flowFooter { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; flex: none; padding: 16px 24px; border-top: 0.5px solid var(--dsw-alias-border-l3); }
.dshr-flowActions { display: flex; gap: 8px; margin-left: auto; }
.dshr-flowActions > button { min-width: 72px; }
.dshr-crumbs { display: flex; align-items: center; gap: 4px; font-size: 12px; color: var(--dsw-alias-label-secondary); overflow-x: auto; scrollbar-width: none; white-space: nowrap; }
.dshr-crumb { cursor: pointer; padding: 1px 4px; border: none; background: transparent; color: inherit; font: inherit; border-radius: var(--dsw-radius-xs); }
.dshr-crumb:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
.dshr-crumbLast { color: var(--dsw-alias-label-primary); font-weight: 600; }
.dshr-crumbChevron { flex: none; color: var(--dsw-alias-label-tertiary); }
.dshr-list { flex: 1; min-height: 140px; max-height: 280px; overflow-y: auto; border: 0.5px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-sm); padding: 4px; }
.dshr-listItem { display: flex; align-items: center; gap: 8px; width: 100%; padding: 5px 8px; border: none; border-radius: var(--dsw-radius-sm); background: transparent; color: var(--dsw-alias-label-primary); font-size: 13px; text-align: left; cursor: pointer; }
.dshr-listItem:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); }
.dshr-listItem:disabled { cursor: default; }
.dshr-listItem[data-kind="file"] { color: var(--dsw-alias-label-tertiary); }
.dshr-listEmpty { padding: 18px 12px; text-align: center; color: var(--dsw-alias-label-tertiary); font-size: 12px; }

.dshr-tree { height: 100%; overflow-y: auto; padding: 4px 6px; display: flex; flex-direction: column; }
.dshr-treeRow { display: flex; align-items: center; gap: 4px; width: 100%; padding: 3px 4px; border: none; border-radius: var(--dsw-radius-xs); background: transparent; color: var(--dsw-alias-label-primary); font-size: 12.5px; text-align: left; cursor: pointer; }
.dshr-treeRow:hover { background: var(--dsw-alias-interactive-bg-hover); }
.dshr-treeRow[data-kind="file"] { color: var(--dsw-alias-label-secondary); }
.dshr-treeToggle { width: 14px; flex-shrink: 0; display: inline-flex; align-items: center; justify-content: center; color: var(--dsw-alias-label-tertiary); }
.dshr-treeName { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dshr-treeBadge { margin-left: auto; font-size: 11px; color: var(--dsw-alias-label-tertiary); flex-shrink: 0; }

.dshr-editor { display: flex; flex-direction: column; height: 100%; min-height: 0; color: var(--dsw-alias-label-primary); }
.dshr-editorHead { display: flex; align-items: center; gap: 8px; padding: 6px 10px; border-bottom: 0.5px solid var(--dsw-alias-border-l2); font-size: 12px; }
.dshr-editorBody { flex: 1; overflow: auto; min-height: 0; display: flex; flex-direction: column; }
.dshr-editorText { flex: 1; width: 100%; box-sizing: border-box; border: none; outline: none; resize: none; background: transparent; color: var(--dsw-alias-label-primary); font-size: 13px; line-height: 1.55; font-family: var(--ds-font-family-code, var(--dsw-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace)); padding: 10px 12px; white-space: pre-wrap; word-break: break-word; }
.dshr-editorView { font-size: 13px; line-height: 1.55; font-family: var(--ds-font-family-code, var(--dsw-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace)); padding: 10px 12px; white-space: pre-wrap; word-break: break-word; }
`

export function installRemoteStyles() {
  if (typeof document === 'undefined') return () => {}
  const existing = document.querySelector(`style[data-plugin-css="${STYLE_ID}"]`)
  if (existing) return () => {}
  const style = document.createElement('style')
  style.dataset.plugin = 'dsh-remote'
  style.dataset.pluginCss = STYLE_ID
  style.textContent = CSS
  document.head.appendChild(style)
  return () => style.remove()
}
