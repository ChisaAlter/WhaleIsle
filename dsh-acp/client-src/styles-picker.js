export const PICKER_CSS = `
/* ACP ProviderModelPicker Composer Selector (Single-Column Inline Effort) */
.dsh-acp-ms-root {
  position: relative;
  display: inline-flex;
  align-items: center;
  min-width: 0;
}
.dsh-acp-ms-trigger {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 28px;
  max-width: 360px;
  padding: 0 8px;
  border-radius: var(--dsw-radius-sm, 8px);
  border: none;
  outline: none;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  line-height: 18px;
  font-weight: 500;
  cursor: pointer;
  user-select: none;
  transition: background-color var(--ds-transition-duration-fast, 100ms) var(--ds-ease-in-out, ease),
              color var(--ds-transition-duration-fast, 100ms) var(--ds-ease-in-out, ease);
}
.dsh-acp-ms-trigger:hover:not(:disabled),
.dsh-acp-ms-trigger[aria-expanded="true"] {
  background: var(--dsw-alias-interactive-bg-hover);
  color: var(--dsw-alias-label-primary);
}
.dsh-acp-ms-trigger:focus-visible:not([data-selection-focus]) {
  box-shadow: 0 0 0 2px var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));
}
.dsh-acp-ms-trigger:disabled {
  color: var(--dsw-alias-label-dimmed);
  opacity: 0.55;
  cursor: not-allowed;
}
.dsh-acp-ms-trigger-agent {
  flex-shrink: 0;
  padding: 1px 7px;
  border-radius: var(--dsw-radius-button-sm, 14px);
  font-size: 11px;
  line-height: 16px;
  font-weight: 600;
  color: var(--dsw-alias-state-business-primary);
  background: color-mix(in srgb, var(--dsw-alias-state-business-primary) 13%, transparent);
  border: 0.5px solid color-mix(in srgb, var(--dsw-alias-state-business-primary) 34%, transparent);
}
.dsh-acp-ms-trigger-label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--dsw-alias-label-primary);
}
.dsh-acp-ms-trigger-effort {
  display: inline-grid;
  flex-shrink: 0;
  color: var(--dsw-alias-label-secondary);
  font-size: 11px;
  line-height: 16px;
  padding: 0 6px;
  border-radius: var(--dsw-radius-compact, 6px);
  background: var(--dsw-alias-interactive-bg-hover);
}
.dsh-acp-ms-effort-reserve,
.dsh-acp-ms-effort-caption {
  grid-area: 1 / 1;
}
.dsh-acp-ms-effort-reserve {
  visibility: hidden;
  height: 0;
  overflow: hidden;
  pointer-events: none;
}
.dsh-acp-ms-trigger-status {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 14px;
  width: 14px;
  height: 14px;
}
.dsh-acp-ms-chevron {
  flex-shrink: 0;
  width: 13px;
  height: 13px;
  color: var(--dsw-alias-label-tertiary);
  transition: transform var(--ds-transition-duration-fast, 100ms) var(--ds-ease-in-out, ease);
}
.dsh-acp-ms-chevron-open {
  transform: rotate(180deg);
}
.dsh-acp-ms-initial-label {
  display: inline-grid;
}
.dsh-acp-ms-initial-reserve {
  grid-area: 1 / 1;
  visibility: hidden;
  pointer-events: none;
  height: 0;
  overflow: hidden;
}
.dsh-acp-ms-initial-caption {
  grid-area: 1 / 1;
}

.dsh-acp-ms-menu {
  position: fixed;
  z-index: 1200;
  -webkit-app-region: no-drag;
  width: 448px;
  max-width: calc(100vw - 24px);
  height: auto;
  max-height: min(480px, calc(100vh - 12px - max(12px, var(--dsh-frame-overlay-top, 12px))));
  max-height: min(480px, calc(100dvh - 12px - max(12px, var(--dsh-frame-overlay-top, 12px))));
  padding: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border-radius: var(--dsw-radius-md, 12px);
  color: var(--dsw-alias-label-primary);
  --dsh-scrollbar-thumb: var(--dsw-alias-scrollbar-bg-l2);
  --dsh-scrollbar-thumb-hover: var(--dsw-alias-scrollbar-hover-l2);
}

/* Horizontal Agent Tabs */
.dsh-acp-ms-tabs {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 8px 10px 6px;
  border-bottom: 0.5px solid var(--dsw-alias-border-l1);
  overflow-x: auto;
  overflow-y: hidden;
  flex-shrink: 0;
}
.dsh-acp-ms-tab {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 26px;
  padding: 0 10px;
  border: 0.5px solid transparent;
  border-radius: var(--dsw-radius-button-sm, 14px);
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  line-height: 16px;
  font-weight: 500;
  white-space: nowrap;
  flex-shrink: 0;
  cursor: pointer;
  outline: none;
  transition: background-color var(--ds-transition-duration-fast, 100ms) var(--ds-ease-in-out, ease),
              color var(--ds-transition-duration-fast, 100ms) var(--ds-ease-in-out, ease),
              border-color var(--ds-transition-duration-fast, 100ms) var(--ds-ease-in-out, ease);
}
.dsh-acp-ms-tab:hover,
.dsh-acp-ms-tab:focus-visible {
  background: var(--dsw-alias-interactive-bg-hover);
  color: var(--dsw-alias-label-primary);
}
.dsh-acp-ms-tab[data-active="true"] {
  background: var(--dsw-alias-interactive-bg-active);
  border-color: var(--dsw-alias-border-l2);
  color: var(--dsw-alias-label-primary);
}
.dsh-acp-ms-tab-dot {
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background: var(--dsw-alias-label-tertiary);
  flex-shrink: 0;
}
.dsh-acp-ms-tab-dot[data-enabled="true"] {
  background: var(--dsw-alias-state-success-primary);
}
.dsh-acp-ms-tab-label {
  overflow: hidden;
  text-overflow: ellipsis;
}

/* Integrated Borderless Search Row */
.dsh-acp-ms-search-row {
  position: relative;
  display: flex;
  align-items: center;
  flex-shrink: 0;
  padding: 4px 10px;
  border-bottom: 0.5px solid var(--dsw-alias-border-l1);
}
.dsh-acp-ms-search {
  width: 100%;
  min-width: 0;
  box-sizing: border-box;
  border: 0 solid transparent !important;
  background: transparent !important;
  box-shadow: none !important;
  padding: 4px 2px;
  height: auto;
}
.dsh-acp-ms-search:focus-within {
  border-color: transparent !important;
  box-shadow: none !important;
}
.dsh-acp-ms-search input {
  padding: 0;
  font-size: 12px;
  line-height: 18px;
}
.dsh-acp-ms-search-with-query {
  padding-right: 26px;
}
.dsh-acp-ms-search-clear {
  position: absolute;
  right: 10px;
  top: 50%;
  transform: translateY(-50%);
  border: none;
  background: transparent;
  padding: 3px;
  border-radius: var(--dsw-radius-sm, 8px);
  color: var(--dsw-alias-label-tertiary);
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.dsh-acp-ms-search-clear:hover,
.dsh-acp-ms-search-clear:focus-visible {
  outline: none;
  background: var(--dsw-alias-interactive-bg-hover);
  color: var(--dsw-alias-label-primary);
}

/* Single-Column Model Groups & Rows */
.dsh-acp-ms-groups {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  min-height: 0;
  overflow-x: hidden;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 4px 6px 6px;
  gap: 2px;
}
.dsh-acp-ms-cat {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.dsh-acp-ms-cat-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 8px 3px;
}
.dsh-acp-ms-cat-left {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  flex: 1;
}
.dsh-acp-ms-cat-kind {
  flex-shrink: 0;
  padding: 1px 6px;
  border-radius: var(--dsw-radius-xs, 4px);
  font-size: 10px;
  line-height: 14px;
  font-weight: 600;
  letter-spacing: 0.2px;
  text-transform: uppercase;
  color: var(--dsw-alias-label-secondary);
  background: var(--dsw-alias-interactive-bg-hover);
}
.dsh-acp-ms-cat-kind[data-acp="true"] {
  color: var(--dsw-alias-state-business-primary);
  background: color-mix(in srgb, var(--dsw-alias-state-business-primary) 13%, transparent);
}
.dsh-acp-ms-cat-title {
  font-size: 12px;
  line-height: 16px;
  font-weight: 600;
  color: var(--dsw-alias-label-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-acp-ms-cat-vendor {
  font-size: 11px;
  line-height: 16px;
  color: var(--dsw-alias-label-tertiary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-acp-ms-cat-right {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}
.dsh-acp-ms-inline-hint {
  font-size: 10.5px;
  line-height: 14px;
  color: var(--dsw-alias-label-caption);
}
.dsh-acp-ms-cat-count {
  font-size: 11px;
  line-height: 16px;
  color: var(--dsw-alias-label-tertiary);
  padding: 0 5px;
  border-radius: var(--dsw-radius-button-sm, 14px);
  background: var(--dsw-alias-interactive-bg-hover);
  font-variant-numeric: tabular-nums;
}

.dsh-acp-ms-option {
  display: flex;
  align-items: center;
  gap: 4px;
  width: 100%;
  min-height: 36px;
  padding: 2px 6px 2px 2px;
  border-radius: var(--dsw-radius-sm, 8px);
  background: transparent;
  transition: background-color var(--ds-transition-duration-fast, 100ms) var(--ds-ease-in-out, ease);
}
.dsh-acp-ms-option:hover,
.dsh-acp-ms-option[data-active="true"],
.dsh-acp-ms-option:focus-within {
  background: var(--dsw-alias-interactive-bg-hover);
}
.dsh-acp-ms-option[data-selected="true"] {
  background: color-mix(in srgb, var(--dsw-alias-state-business-primary) 12%, transparent);
}
.dsh-acp-ms-option-main {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex: 1 1 auto;
  min-width: 0;
  min-height: 32px;
  padding: 4px 6px 4px 8px;
  border: none;
  border-radius: var(--dsw-radius-sm, 8px);
  outline: none;
  background: transparent;
  color: var(--dsw-alias-label-primary);
  font-size: 13px;
  line-height: 18px;
  text-align: left;
  cursor: pointer;
}
.dsh-acp-ms-option-main:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.dsh-acp-ms-option-copy {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  flex: 1;
}
.dsh-acp-ms-fav-star {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  color: var(--dsw-alias-state-warn-primary);
}
.dsh-acp-ms-option-name {
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-acp-ms-route-pill {
  flex-shrink: 0;
  font-family: var(--ds-font-family-code);
  font-size: 10.5px;
  line-height: 15px;
  padding: 1px 6px;
  border-radius: var(--dsw-radius-compact, 6px);
  color: var(--dsw-alias-label-secondary);
  background: var(--dsw-alias-interactive-bg-hover);
  border: 0.5px solid var(--dsw-alias-border-l1);
}
.dsh-acp-ms-option-sub {
  font-family: var(--ds-font-family-code);
  font-size: 10.5px;
  line-height: 14px;
  color: var(--dsw-alias-label-tertiary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  flex-shrink: 0;
  max-width: 110px;
}
.dsh-acp-ms-row-idle {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}
.dsh-acp-ms-row-effort {
  font-size: 11px;
  line-height: 16px;
  padding: 0 6px;
  border-radius: var(--dsw-radius-compact, 6px);
  color: var(--dsw-alias-label-secondary);
  background: var(--dsw-alias-interactive-bg-hover);
}
.dsh-acp-ms-kbd {
  flex-shrink: 0;
  font-family: var(--ds-font-family-code);
  font-size: 10px;
  line-height: 14px;
  color: var(--dsw-alias-label-caption);
  padding: 1px 4px;
  border: none;
  background: transparent;
}
.dsh-acp-ms-check {
  flex-shrink: 0;
  width: 14px;
  height: 14px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--dsw-alias-state-business-primary);
}
.dsh-acp-ms-check svg {
  width: 14px;
  height: 14px;
}

/* Inline Hover Effort Pills */
.dsh-acp-ms-inline-efforts {
  display: none;
  align-items: center;
  gap: 2px;
  flex-shrink: 0;
  padding: 2px;
  border-radius: var(--dsw-radius-compact, 6px);
  background: var(--dsw-alias-interactive-bg-hover);
  border: 0.5px solid var(--dsw-alias-border-l2);
}
.dsh-acp-ms-option:hover .dsh-acp-ms-inline-efforts,
.dsh-acp-ms-option[data-active="true"] .dsh-acp-ms-inline-efforts,
.dsh-acp-ms-option:focus-within .dsh-acp-ms-inline-efforts {
  display: inline-flex;
}
.dsh-acp-ms-option:hover .dsh-acp-ms-row-idle-meta,
.dsh-acp-ms-option[data-active="true"] .dsh-acp-ms-row-idle-meta,
.dsh-acp-ms-option:focus-within .dsh-acp-ms-row-idle-meta {
  display: none;
}
@media (hover: none) {
  .dsh-acp-ms-option[data-selected="true"] .dsh-acp-ms-inline-efforts,
  .dsh-acp-ms-option[data-active="true"] .dsh-acp-ms-inline-efforts {
    display: inline-flex;
  }
  .dsh-acp-ms-option[data-selected="true"] .dsh-acp-ms-row-idle-meta,
  .dsh-acp-ms-option[data-active="true"] .dsh-acp-ms-row-idle-meta {
    display: none;
  }
}
.dsh-acp-ms-ef-pill {
  border: none;
  border-radius: var(--dsw-radius-xs, 4px);
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  font-size: 10.5px;
  line-height: 15px;
  font-weight: 500;
  padding: 2px 5px;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color var(--ds-transition-duration-fast, 100ms) var(--ds-ease-in-out, ease),
              color var(--ds-transition-duration-fast, 100ms) var(--ds-ease-in-out, ease);
}
.dsh-acp-ms-ef-pill:hover:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-active);
  color: var(--dsw-alias-label-primary);
}
.dsh-acp-ms-ef-pill[data-active="true"] {
  background: var(--dsw-alias-state-business-primary);
  color: var(--dsw-alias-label-on-color);
  font-weight: 600;
}
.dsh-acp-ms-ef-pill:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.dsh-acp-ms-empty {
  padding: 16px 12px;
  text-align: center;
  color: var(--dsw-alias-label-tertiary);
  font-size: 12px;
  line-height: 18px;
}

/* Conditional Compact ACP Session Options */
.dsh-acp-ms-model-options {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 6px 10px;
  border-top: 0.5px solid var(--dsw-alias-border-l1);
  flex-shrink: 0;
}
.dsh-acp-ms-option-note {
  font-size: 11px;
  line-height: 15px;
  color: var(--dsw-alias-label-tertiary);
}
.dsh-acp-ms-option-field {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 24px;
}
.dsh-acp-ms-option-label {
  font-size: 12px;
  line-height: 17px;
  color: var(--dsw-alias-label-secondary);
}

/* Unified Compact Footer */
.dsh-acp-ms-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 8px;
  border-top: 0.5px solid var(--dsw-alias-border-l1);
  flex-shrink: 0;
}
.dsh-acp-ms-session-options {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  flex: 1;
}
.dsh-acp-ms-manage-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  border: none;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  font-size: 11.5px;
  line-height: 16px;
  padding: 4px 8px;
  border-radius: var(--dsw-radius-sm, 8px);
  cursor: pointer;
  white-space: nowrap;
  flex-shrink: 0;
}
.dsh-acp-ms-manage-btn:hover:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover);
  color: var(--dsw-alias-label-primary);
}
.dsh-acp-ms-manage-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

/* Embedded Host Detail Pane (e.g. Agent Teams) */
.dsh-acp-ms-detail {
  display: flex;
  flex-direction: column;
  min-height: 0;
  flex: 1 1 auto;
}
.dsh-acp-ms-detail-head {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  border-bottom: 0.5px solid var(--dsw-alias-border-l1);
  flex-shrink: 0;
}
.dsh-acp-ms-back-btn {
  border: none;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  line-height: 18px;
  padding: 3px 8px;
  border-radius: var(--dsw-radius-sm, 8px);
  cursor: pointer;
}
.dsh-acp-ms-back-btn:hover {
  background: var(--dsw-alias-interactive-bg-hover);
  color: var(--dsw-alias-label-primary);
}
.dsh-acp-ms-detail-title {
  font-size: 13px;
  line-height: 18px;
  font-weight: 600;
  color: var(--dsw-alias-label-primary);
}
.dsh-acp-ms-detail-body {
  padding: 10px 12px;
  overflow-y: auto;
  flex: 1 1 auto;
}

@media (max-width: 560px) {
  .dsh-acp-ms-menu {
    width: calc(100vw - 24px);
    height: min(620px, calc(100vh - 12px - max(12px, var(--dsh-frame-overlay-top, 12px))));
    height: min(620px, calc(100dvh - 12px - max(12px, var(--dsh-frame-overlay-top, 12px))));
  }
}
`;

export const DELEGATION_CSS = `
.dsh-acp-child { margin: 4px 0; min-width: 0; color: var(--dsw-alias-label-primary); container-type: inline-size; }
.dsh-acp-child-open { display: flex; align-items: center; gap: 10px; width: 100%; min-width: 0; height: 40px; padding: 4px 6px; border: 0; border-radius: var(--dsw-radius-sm, 8px); background: transparent; color: inherit; text-align: left; cursor: pointer; font-family: inherit; font-size: 13px; font-weight: 400; line-height: 20px; white-space: nowrap; }
.dsh-acp-child-open:hover { background: var(--dsw-alias-interactive-bg-hover); }
.dsh-acp-child-open:focus-visible { outline: 2px solid var(--dsw-alias-label-primary); outline-offset: 2px; }
.dsh-acp-child-icon { display: inline-flex; align-items: center; justify-content: center; width: 16px; height: 16px; flex-shrink: 0; }
.dsh-acp-child-icon img { display: block; width: 16px; height: 16px; object-fit: contain; filter: brightness(0); }
body[data-ds-dark-theme] .dsh-acp-child-icon img { filter: brightness(0) invert(1); }
.dsh-acp-child-identity { display: flex; flex-direction: column; justify-content: center; flex: 0 1 176px; min-width: 0; }
.dsh-acp-child-agent { overflow: hidden; text-overflow: ellipsis; font-weight: 500; line-height: 17px; }
.dsh-acp-child-model { min-width: 0; overflow: hidden; text-overflow: ellipsis; color: var(--dsw-alias-label-secondary); font-size: 11px; line-height: 14px; }
.dsh-acp-child-task { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; color: var(--dsw-alias-label-secondary); }
.dsh-acp-child-status { display: inline-flex; align-items: center; flex-shrink: 0; gap: 5px; color: var(--dsw-alias-label-secondary); font-size: 12px; }
.dsh-acp-child-elapsed { flex-shrink: 0; color: var(--dsw-alias-label-secondary); font-size: 12px; font-variant-numeric: tabular-nums; }
.dsh-acp-child[data-status="failed"] .dsh-acp-child-status, .dsh-acp-child[data-status="failed"] .dsh-acp-child-task { color: var(--dsw-alias-state-error-primary); }
.dsh-acp-child-open > svg { flex-shrink: 0; color: var(--dsw-alias-label-secondary); }
@container (max-width: 480px) {
  .dsh-acp-child-identity { flex: 1; }
  .dsh-acp-child-task, .dsh-acp-child-elapsed, .dsh-acp-child-open > svg { display: none; }
}
`;
