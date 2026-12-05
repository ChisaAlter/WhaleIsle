export const SETTINGS_CSS = `
/* ACP Master-Detail Provider & Account Settings */
.dsh-acp-settings {
  display: flex;
  flex-direction: column;
  width: 100%;
  max-width: 720px;
  padding: 0 0 24px;
  color: var(--dsw-alias-label-primary);
  gap: 20px;
}
.dsh-acp-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  padding-bottom: 14px;
  border-bottom: 0.5px solid var(--dsw-alias-border-l2);
}
.dsh-acp-header-copy {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
  flex: 1;
}
.dsh-acp-title {
  margin: 0;
  font-size: 18px;
  line-height: 26px;
  font-weight: 600;
  letter-spacing: -0.01em;
  color: var(--dsw-alias-label-primary);
}
.dsh-acp-subtitle {
  margin: 0;
  font-size: 13px;
  line-height: 20px;
  color: var(--dsw-alias-label-secondary);
}
.dsh-acp-header-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}
.dsh-acp-modal-error {
  margin: 0;
  padding: 8px 10px;
  border-radius: var(--dsw-radius-sm);
  border: 0.5px solid color-mix(in srgb, var(--dsw-alias-state-error-primary) 35%, transparent);
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 8%, transparent);
  color: var(--dsw-alias-state-error-primary);
  font-size: 12px;
  line-height: 17px;
  overflow-wrap: anywhere;
}
.dsh-acp-store-issue {
  margin: 12px 0;
  padding: 12px;
  border: 0.5px solid color-mix(in srgb, var(--dsw-alias-state-error-primary) 35%, transparent);
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 6%, transparent);
  border-radius: var(--dsw-radius-sm);
  color: var(--dsw-alias-state-error-primary);
  font-size: 14px;
  line-height: 20px;
  overflow-wrap: anywhere;
}

/* Top 2-Column Agent Switcher Grid + Full-Width Selected Agent Detail Stack (fits 564px Settings .options) */
.dsh-acp-workspace {
  display: flex;
  flex-direction: column;
  gap: 14px;
  width: 100%;
  min-width: 0;
}

.dsh-acp-rail {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
  width: 100%;
}
@media (max-width: 520px) {
  .dsh-acp-header { flex-wrap: wrap; }
  .dsh-acp-header-copy { flex-basis: 100%; }
  .dsh-acp-header-actions { flex-wrap: wrap; }
  .dsh-acp-rail {
    grid-template-columns: 1fr;
  }
}
.dsh-acp-rail-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 12px;
  border-radius: var(--dsw-radius-md);
  cursor: pointer;
  border: 0.5px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-settings-card-fill, var(--dsw-alias-bg-layer-2));
  text-align: left;
  min-width: 0;
  transition: background var(--ds-transition-duration-fast) var(--ds-ease-in-out), border-color var(--ds-transition-duration-fast) var(--ds-ease-in-out), box-shadow var(--ds-transition-duration-fast) var(--ds-ease-in-out);
}
.dsh-acp-rail-item:hover {
  background: var(--dsw-alias-interactive-bg-hover);
}
.dsh-acp-rail-item:focus-visible {
  outline: 2px solid var(--dsw-alias-state-business-primary);
  outline-offset: 2px;
}
.dsh-acp-rail-item[data-selected="true"] {
  background: var(--dsw-alias-interactive-bg-active);
  border-color: var(--dsw-alias-border-l4);
  box-shadow: 0 0 0 0.5px var(--dsw-alias-border-l3);
}
.dsh-acp-rail-item-main {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
  flex: 1;
}
.dsh-acp-rail-title-row {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.dsh-acp-rail-name {
  font-size: 13px;
  line-height: 18px;
  font-weight: 600;
  color: var(--dsw-alias-label-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-acp-rail-sub {
  font-size: 11px;
  line-height: 15px;
  color: var(--dsw-alias-label-tertiary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* Full-Width Detail Stack */
.dsh-acp-detail {
  display: flex;
  flex-direction: column;
  gap: 14px;
  width: 100%;
  min-width: 0;
}
.dsh-acp-detail[data-dirty="true"] {
  padding-bottom: 64px;
}
.dsh-acp-card {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 14px 16px;
  border-radius: var(--dsw-radius-md);
  border: 0.5px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-settings-card-fill, var(--dsw-alias-bg-layer-2));
  min-width: 0;
  box-sizing: border-box;
}
.dsh-acp-card-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px;
  min-width: 0;
}
.dsh-acp-card-header-copy {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 220px;
  flex: 1;
}
.dsh-acp-card-title-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}
.dsh-acp-card-title {
  margin: 0;
  font-size: 14px;
  line-height: 20px;
  font-weight: 600;
  color: var(--dsw-alias-label-primary);
  white-space: nowrap;
}
.dsh-acp-card-desc {
  margin: 0;
  font-size: 12px;
  line-height: 17px;
  color: var(--dsw-alias-label-tertiary);
}
.dsh-acp-card-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  flex-shrink: 0;
}
.dsh-acp-actions-slot {
  display: inline-flex;
  align-items: center;
}
.dsh-acp-card-actions-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
  padding-top: 12px;
  border-top: 0.5px solid var(--dsw-alias-border-l1);
}
.dsh-acp-cmd-bar {
  display: block;
  width: 100%;
  box-sizing: border-box;
  padding: 6px 10px;
  border-radius: var(--dsw-radius-sm);
  background: var(--dsw-alias-markdown-code-block, var(--dsw-alias-bg-layer-3));
  border: 0.5px solid var(--dsw-alias-border-l1);
  font-family: var(--ds-font-family-code);
  font-size: 11px;
  line-height: 16px;
  color: var(--dsw-alias-label-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-acp-subagent-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 0 0;
  border-top: 0.5px solid var(--dsw-alias-border-l1);
  background: transparent;
}
.dsh-acp-subagent-row[data-disabled="true"] {
  opacity: 0.65;
}
.dsh-acp-subagent-copy {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  flex: 1;
}
.dsh-acp-subagent-label {
  font-size: 13px;
  line-height: 18px;
  font-weight: 500;
  color: var(--dsw-alias-label-primary);
}
.dsh-acp-subagent-desc {
  font-size: 12px;
  line-height: 18px;
  color: var(--dsw-alias-label-tertiary);
}

.dsh-acp-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 1px 7px;
  border-radius: var(--dsw-radius-button-sm, 14px);
  font-size: 11px;
  line-height: 16px;
  font-weight: 500;
  white-space: nowrap;
  flex-shrink: 0;
  color: var(--dsw-alias-label-secondary);
  background: var(--dsw-alias-interactive-bg-hover);
  border: 0.5px solid var(--dsw-alias-border-l2);
}
.dsh-acp-badge[data-tone="success"] {
  color: var(--dsw-alias-state-success-primary);
  background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 12%, transparent);
  border-color: color-mix(in srgb, var(--dsw-alias-state-success-primary) 30%, transparent);
}
.dsh-acp-badge[data-tone="warning"] {
  color: var(--dsw-alias-state-warn-label);
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 12%, transparent);
  border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 30%, transparent);
}
.dsh-acp-badge[data-tone="plan"] {
  color: var(--dsw-alias-state-business-primary);
  background: color-mix(in srgb, var(--dsw-alias-state-business-primary) 12%, transparent);
  border-color: color-mix(in srgb, var(--dsw-alias-state-business-primary) 30%, transparent);
}

/* Account Info Grid */
.dsh-acp-account-box {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px 0 0;
  border-top: 0.5px solid var(--dsw-alias-border-l1);
  background: transparent;
}
.dsh-acp-account-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}
.dsh-acp-account-user {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.dsh-acp-account-email {
  font-family: inherit;
  font-size: 13px;
  line-height: 18px;
  font-weight: 600;
  color: var(--dsw-alias-label-primary);
  cursor: pointer;
  padding: 2px 8px;
  border-radius: var(--dsw-radius-sm);
  background: transparent;
  border: 0.5px solid var(--dsw-alias-border-l2);
}
.dsh-acp-account-email:hover {
  background: var(--dsw-alias-interactive-bg-hover);
}
.dsh-acp-account-email:focus-visible {
  outline: 2px solid var(--dsw-alias-state-business-primary);
  outline-offset: 2px;
}
.dsh-acp-account-msg {
  font-size: 12px;
  line-height: 17px;
  color: var(--dsw-alias-label-secondary);
}

/* Auth method tabs */
.dsh-acp-auth-methods {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(190px, 1fr));
  gap: 8px;
}
.dsh-acp-auth-method-card {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 9px 11px;
  border-radius: var(--dsw-radius-sm);
  border: 0.5px solid var(--dsw-alias-border-l2);
  background: transparent;
  cursor: pointer;
  text-align: left;
  transition: background var(--ds-transition-duration-fast) var(--ds-ease-in-out), border-color var(--ds-transition-duration-fast) var(--ds-ease-in-out);
}
.dsh-acp-auth-method-card:hover {
  background: var(--dsw-alias-interactive-bg-hover);
}
.dsh-acp-auth-method-card[data-active="true"] {
  border-color: var(--dsw-alias-border-l4);
  background: var(--dsw-alias-interactive-bg-active);
}
.dsh-acp-auth-method-title {
  font-size: 12px;
  line-height: 17px;
  font-weight: 600;
  color: var(--dsw-alias-label-primary);
}
.dsh-acp-auth-method-desc {
  font-size: 11px;
  line-height: 15px;
  color: var(--dsw-alias-label-tertiary);
}

/* Live OAuth Flow Box */
.dsh-acp-flow-box {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px;
  border-radius: var(--dsw-radius-md);
  border: 0.5px solid color-mix(in srgb, var(--dsw-alias-state-business-primary) 35%, transparent);
  background: color-mix(in srgb, var(--dsw-alias-state-business-primary) 6%, transparent);
}
.dsh-acp-flow-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}
.dsh-acp-flow-status {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  font-weight: 500;
  color: var(--dsw-alias-label-primary);
}
.dsh-acp-flow-code {
  display: inline-flex;
  align-items: center;
  padding: 4px 10px;
  border-radius: var(--dsw-radius-sm);
  font-family: var(--ds-font-family-code);
  font-size: 15px;
  font-weight: 700;
  letter-spacing: 1px;
  background: var(--dsw-alias-markdown-code-block, var(--dsw-alias-bg-layer-3));
  border: 0.5px solid var(--dsw-alias-border-l2);
  color: var(--dsw-alias-label-primary);
}
.dsh-acp-flow-url-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.dsh-acp-flow-url {
  flex: 1;
  min-width: 180px;
  padding: 5px 8px;
  border-radius: var(--dsw-radius-sm);
  font-family: var(--ds-font-family-code);
  font-size: 11px;
  background: var(--dsw-alias-markdown-code-block, var(--dsw-alias-bg-layer-3));
  border: 0.5px solid var(--dsw-alias-border-l2);
  color: var(--dsw-alias-label-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-acp-flow-terminal {
  max-height: 160px;
  overflow-y: auto;
  margin: 0;
  padding: 6px 8px;
  border-radius: var(--dsw-radius-sm);
  background: var(--dsw-alias-markdown-code-block, var(--dsw-alias-bg-layer-3));
  border: 0.5px solid var(--dsw-alias-border-l2);
  font-family: var(--ds-font-family-code);
  font-size: 11px;
  line-height: 15px;
  color: var(--dsw-alias-label-secondary);
  white-space: pre-wrap;
}
.dsh-acp-flow-inline {
  display: flex;
  align-items: center;
  gap: 8px;
}
.dsh-acp-flow-inline-input {
  flex: 1;
  min-width: 0;
}
.dsh-acp-flow-callback {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
}
.dsh-acp-flow-callback-field {
  width: 100%;
}

/* Models Manager */
.dsh-acp-models-toolbar {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 8px;
  align-items: center;
}
.dsh-acp-models-toolbar-input {
  min-width: 0;
}
.dsh-acp-models-toolbar-input:first-child {
  grid-column: 1 / -1;
}
.dsh-acp-models-list {
  display: flex;
  flex-direction: column;
  max-height: 290px;
  overflow-y: auto;
  border-top: 0.5px solid var(--dsw-alias-border-l1);
}
.dsh-acp-models-list:empty {
  display: none;
}
.dsh-acp-model-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 0;
  border-bottom: 0.5px solid var(--dsw-alias-border-l1);
}
.dsh-acp-model-row:last-child {
  border-bottom: none;
}
.dsh-acp-model-row[data-hidden="true"] {
  opacity: 0.52;
}
.dsh-acp-model-left {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  flex: 1;
}
.dsh-acp-star-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  padding: 0;
  border: none;
  border-radius: var(--dsw-radius-sm);
  background: transparent;
  cursor: pointer;
  color: var(--dsw-alias-label-tertiary);
  transition: background var(--ds-transition-duration-fast) var(--ds-ease-in-out), color var(--ds-transition-duration-fast) var(--ds-ease-in-out);
}
.dsh-acp-star-btn:hover {
  background: var(--dsw-alias-interactive-bg-hover);
  color: var(--dsw-alias-label-primary);
}
.dsh-acp-star-btn:focus-visible {
  outline: 2px solid var(--dsw-alias-state-business-primary);
  outline-offset: 1px;
}
.dsh-acp-star-btn[data-fav="true"] {
  color: var(--dsw-alias-state-warn-primary);
}
.dsh-acp-model-name {
  font-size: 12.5px;
  font-weight: 500;
  color: var(--dsw-alias-label-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-acp-model-id {
  font-family: var(--ds-font-family-code);
  font-size: 11px;
  color: var(--dsw-alias-label-tertiary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-acp-model-right {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

/* Form fields & Env table */
.dsh-acp-grid-2 {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 10px;
}
.dsh-acp-field {
  display: flex;
  flex-direction: column;
  gap: 5px;
  font-size: 12px;
  color: var(--dsw-alias-label-secondary);
}
.dsh-acp-field-full {
  grid-column: 1 / -1;
}
.dsh-acp-field-label {
  font-size: 12px;
  line-height: 16px;
  font-weight: 500;
  color: var(--dsw-alias-label-secondary);
}
.dsh-acp-settings-select {
  width: 100%;
  min-width: 0;
  min-height: 36px;
  padding: 7px 10px;
  border: 0.5px solid var(--dsw-alias-border-l3);
  border-radius: var(--dsw-radius-sm);
  color: var(--dsw-alias-label-primary);
  background: var(--dsw-alias-bg-layer-1);
  font: inherit;
}
.dsh-acp-settings-select:focus-visible {
  outline: 2px solid var(--dsw-alias-state-business-primary);
  outline-offset: 2px;
}
.dsh-acp-settings-select:disabled {
  cursor: not-allowed;
  opacity: 0.5;
}
.dsh-acp-env-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.dsh-acp-env-row {
  display: grid;
  grid-template-columns: minmax(130px, 1fr) minmax(160px, 1.5fr) auto;
  gap: 8px;
  align-items: center;
  scroll-margin-bottom: 88px;
}
.dsh-acp-meta-line {
  font-family: var(--ds-font-family-code);
  font-size: 11px;
  line-height: 16px;
  color: var(--dsw-alias-label-tertiary);
  word-break: break-all;
}
.dsh-acp-dirty-bar {
  position: sticky;
  bottom: 0;
  z-index: 5;
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
  padding: 10px 14px;
  border: 0;
  border-radius: var(--dsw-radius-md);
  background: color-mix(in srgb, var(--dsw-alias-bg-layer-3) 94%, transparent);
  backdrop-filter: var(--dsw-menu-backdrop-filter);
  --dsw-elevation-stroke-color: var(--dsw-alias-border-l2);
  box-shadow: 0 0 0 0.5px var(--dsw-elevation-stroke-color), var(--dsw-shadow-lv2);
}
html[data-dsh-skin="codex"] .dsh-acp-dirty-bar,
html[data-dsh-skin="claude"] .dsh-acp-dirty-bar {
  backdrop-filter: none;
}
.dsh-acp-dirty-bar-status {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.dsh-acp-dirty-bar-msg {
  font-size: 13px;
  line-height: 20px;
  font-weight: 500;
  color: var(--dsw-alias-label-primary);
}
.dsh-acp-dirty-bar-actions {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  margin-left: auto;
}
.dsh-acp-modal-footer {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  width: 100%;
}

/* ACP runtime Add-provider card picker */
.dsh-acp-provider-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}
.dsh-acp-provider-card {
  position: relative;
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 11px 12px;
  border-radius: var(--dsw-radius-sm);
  border: 0.5px solid var(--dsw-alias-border-l2);
  background: transparent;
  cursor: pointer;
  text-align: left;
  font: inherit;
  color: var(--dsw-alias-label-primary);
  transition: background var(--ds-transition-duration-fast) var(--ds-ease-in-out), border-color var(--ds-transition-duration-fast) var(--ds-ease-in-out);
}
.dsh-acp-provider-card:hover {
  background: var(--dsw-alias-interactive-bg-hover);
}
.dsh-acp-provider-card[data-selected="true"] {
  border-color: var(--dsw-alias-border-l4);
  background: var(--dsw-alias-interactive-bg-active);
}
.dsh-acp-provider-icon {
  position: relative;
  width: 20px;
  height: 20px;
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: var(--dsw-radius-xs, 4px);
  background: var(--dsw-alias-interactive-bg-active);
  overflow: hidden;
}
.dsh-acp-provider-icon-letter {
  font-family: var(--ds-font-family-code);
  font-size: 10px;
  font-weight: 600;
  color: var(--dsw-alias-label-secondary);
}
.dsh-acp-provider-icon img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: contain;
  background: var(--dsw-alias-bg-layer-2, transparent);
  filter: brightness(0);
}
body[data-ds-dark-theme] .dsh-acp-provider-icon img {
  filter: brightness(0) invert(1);
}
.dsh-acp-provider-name {
  font-size: 12.5px;
  line-height: 17px;
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-acp-provider-check {
  margin-left: auto;
  flex-shrink: 0;
  color: var(--dsw-alias-label-primary);
}
.dsh-acp-showmore {
  align-self: flex-start;
}
.dsh-acp-showmore svg {
  transition: transform var(--ds-transition-duration-fast) var(--ds-ease-in-out);
}
.dsh-acp-showmore[data-open="true"] svg {
  transform: rotate(180deg);
}
.dsh-acp-registry {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.dsh-acp-registry-grid {
  max-height: 224px;
  overflow-y: auto;
  padding-right: 2px;
}
.dsh-acp-registry-hint {
  grid-column: 1 / -1;
  font-size: 12px;
  color: var(--dsw-alias-label-tertiary);
  padding: 8px 2px;
}

.dsh-acp-session-options { display: flex; flex-direction: column; gap: 8px; min-width: 0; padding-top: 6px; }
.dsh-acp-session-option { display: flex; align-items: center; justify-content: space-between; gap: 12px; color: var(--dsw-alias-label-primary); font-size: 14px; line-height: 20px; }
.dsh-acp-session-option > select { width: auto; max-width: 60%; }
.dsh-acp-session-option > input { accent-color: var(--dsw-alias-state-business-primary); }
`;
