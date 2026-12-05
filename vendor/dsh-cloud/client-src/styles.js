/**
 * Stylesheet installer for `dsh-cloud` using Wisle `--dsw-*` semantic design tokens.
 */

const STYLE_ID = 'dsh-cloud';

const CSS = `
.dshc-launcherLayer { position: relative; flex: none; display: flex; align-items: center; width: 100%; min-width: 0; }
.dshc-launcherLayer[data-inset='true'] { padding-inline: 2px; box-sizing: border-box; }
.dshc-launcherTrigger {
  display: flex; align-items: center; gap: 8px; box-sizing: border-box;
  width: 100%; height: 44px; padding: 6px 8px;
  border: 0; border-radius: var(--dsw-radius-md);
  background: transparent; color: var(--dsw-alias-label-primary); font: inherit;
  font-size: 14px; line-height: 22px; cursor: pointer; overflow: hidden; text-align: left; user-select: none;
}
.dshc-launcherTrigger[data-signed-out='true'] { height: 36px; padding-top: 7px; padding-bottom: 7px; color: var(--dsw-alias-label-secondary); }
.dshc-launcherTrigger:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
.dshc-launcherTrigger:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));
  outline-offset: -2px;
}
.dshc-launcherRail { width: 36px; }
.dshc-launcherRail .dshc-launcherTrigger,
.dshc-launcherRail .dshc-launcherTrigger[data-signed-out='true'] {
  width: 36px; height: 36px; justify-content: center; padding: 0; gap: 0;
}
.dshc-avatar {
  flex: none; width: 24px; height: 24px; border-radius: 50%; corner-shape: round; overflow: hidden;
  display: inline-flex; align-items: center; justify-content: center;
  font-size: 11px; font-weight: 600;
  background: var(--dsw-alias-state-business-primary); color: var(--dsw-alias-label-primary-foreground);
}
.dshc-avatarDeepSeek {
  background: var(--dsw-alias-bg-skeleton); color: var(--dsw-alias-label-secondary);
}
.dshc-avatarImg { width: 100%; height: 100%; object-fit: cover; display: block; }
.dshc-launcherLabel { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dshc-noticeCard {
  display: flex; align-items: center; gap: 8px; width: 100%; padding: 8px 10px; margin-bottom: 4px;
  box-sizing: border-box; border-radius: var(--dsw-radius-md);
  border: 0.5px solid var(--dsw-alias-state-warn-primary);
  background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary);
  font-size: 12px; line-height: 18px; text-align: left; cursor: pointer; box-shadow: var(--dsw-shadow-lv2);
}

.dshc-page {
  display: flex; flex-direction: column; gap: 16px; max-width: 640px; padding: 4px 0 16px;
  color: var(--dsw-alias-label-primary); font-size: 14px; line-height: 22px;
}
.dshc-pageHeader { display: flex; flex-direction: column; gap: 4px; }
.dshc-pageTitle { margin: 0; font-size: 16px; line-height: 24px; font-weight: 600; }
.dshc-pageSub { color: var(--dsw-alias-label-tertiary); font-size: 12px; line-height: 18px; }

.dshc-card {
  display: flex; flex-direction: column; gap: 16px; padding: 16px 20px;
  border: 0.5px solid var(--dsw-alias-settings-card-stroke);
  border-radius: var(--dsw-radius-md);
  background: var(--dsw-alias-settings-card-fill);
}
.dshc-cardWarn { border-color: var(--dsw-alias-state-warn-primary); }
.dshc-cardHead { display: flex; align-items: center; justify-content: space-between; gap: 16px; flex-wrap: wrap; }
.dshc-cardIdentity { display: flex; align-items: center; gap: 12px; min-width: 0; flex: 1 1 240px; }
.dshc-cardAvatar {
  flex: none; width: 36px; height: 36px; border-radius: 50%; corner-shape: round; overflow: hidden;
  display: inline-flex; align-items: center; justify-content: center;
  font-size: 14px; font-weight: 600;
  background: var(--dsw-alias-bg-skeleton); color: var(--dsw-alias-label-secondary);
}
.dshc-cardAvatarBrand {
  background: var(--dsw-alias-state-business-primary); color: var(--dsw-alias-label-primary-foreground);
}
.dshc-cardIdentityCopy { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.dshc-cardTitle { font-size: 14px; line-height: 22px; font-weight: 600; display: flex; align-items: center; gap: 8px; }
.dshc-cardSub { color: var(--dsw-alias-label-tertiary); font-size: 12px; line-height: 18px; overflow-wrap: anywhere; }
.dshc-divider { border-top: 0.5px solid var(--dsw-alias-border-l2); }

.dshc-form { display: flex; flex-direction: column; gap: 12px; min-width: 0; }
.dshc-field { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.dshc-fieldLabel { font-size: 12px; line-height: 18px; font-weight: 500; color: var(--dsw-alias-label-secondary); }
.dshc-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; min-width: 0; }
.dshc-rowBetween { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; min-height: 32px; }
.dshc-col { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
.dshc-grow { flex: 1; min-width: 0; }
.dshc-fullInput { width: 100%; box-sizing: border-box; }
.dshc-serverOriginRow { display: flex; align-items: center; gap: 8px; width: 100%; min-width: 0; flex-wrap: nowrap; }
.dshc-serverOriginRow > .dshc-grow { flex: 1 1 0%; width: auto; min-width: 0; }
.dshc-caption { color: var(--dsw-alias-label-tertiary); font-size: 12px; line-height: 18px; }
.dshc-secondary { color: var(--dsw-alias-label-secondary); font-size: 13px; line-height: 20px; }
.dshc-error { color: var(--dsw-alias-state-error-primary); font-size: 12px; line-height: 18px; }
.dshc-ok { color: var(--dsw-alias-state-success-primary); font-size: 12px; line-height: 18px; }
.dshc-mono { font-family: var(--ds-font-family-code, ui-monospace, SFMono-Regular, Menlo, monospace); font-size: 12px; }
.dshc-amount { font-size: 16px; line-height: 24px; font-weight: 500; font-variant-numeric: tabular-nums; }
.dshc-list { display: flex; flex-direction: column; gap: 8px; }
.dshc-listItem {
  display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap;
  padding: 10px 12px; border: 0.5px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-md);
}
.dshc-statusPill {
  display: inline-flex; align-items: center; gap: 6px; font-size: 12px; line-height: 18px;
  color: var(--dsw-alias-label-secondary);
}
.dshc-link {
  color: var(--dsw-alias-label-primary); font-size: 13px; line-height: 20px;
  text-decoration: none; padding: 4px 10px; border-radius: var(--dsw-radius-md);
  border: 0.5px solid var(--dsw-alias-border-l3);
}
.dshc-link:hover { background: var(--dsw-alias-interactive-bg-hover); }
.dshc-advancedBody { display: flex; flex-direction: column; gap: 14px; padding-top: 12px; }

.dshc-extras {
  margin-top: 8px;
  padding-top: 8px;
  border-top: 0.5px solid var(--dsw-alias-border-l2);
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.dshc-extrasRow {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  min-height: 28px;
}
.dshc-extrasLead {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  font-size: 12px;
  line-height: 18px;
  color: var(--dsw-alias-label-secondary);
}
.dshc-extrasControls {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex: none;
}
.dshc-extrasTip {
  display: inline-flex;
  align-items: center;
  color: var(--dsw-alias-label-tertiary);
  cursor: help;
}
.dshc-routingCard {
  margin-top: 4px;
}
.dshc-grantForm {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.dshc-grantRow1 {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) 96px;
  gap: 8px;
  align-items: center;
}
.dshc-grantRow2 {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) auto;
  gap: 8px;
  align-items: center;
}
.dshc-badge {
  display: inline-flex; align-items: center; height: 20px; padding: 0 8px; border-radius: 14px;
  font-size: 11px; line-height: 20px; font-weight: 500; white-space: nowrap;
  border: 0.5px solid var(--dsw-alias-border-l2); color: var(--dsw-alias-label-secondary);
  background: var(--dsw-alias-bg-layer-1);
}
.dshc-badgeCloud {
  border-color: var(--dsw-alias-state-business-primary); color: var(--dsw-alias-state-business-primary);
}
.dshc-badgeHybrid {
  border-color: var(--dsw-alias-state-success-primary); color: var(--dsw-alias-state-success-primary);
}
.dshc-heroTarget { display: inline-flex; align-items: center; min-width: 0; }
.dshc-machineTrigger {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 28px;
  max-width: 240px;
  padding: 0 8px;
  border: none;
  border-radius: var(--dsw-radius-sm, 6px);
  background: transparent;
  font: inherit;
  font-size: 13px;
  line-height: 20px;
  font-weight: 500;
  color: var(--dsw-alias-label-primary);
  cursor: pointer;
  transition: background-color 140ms ease, color 140ms ease;
}
.dshc-machineTrigger:hover,
.dshc-machineTrigger[aria-expanded='true'] {
  background: var(--dsw-alias-interactive-bg-hover);
}
.dshc-machineName {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dshc-machineDot {
  width: 6px;
  height: 6px;
  border-radius: 999px;
  flex: none;
  background: var(--dsw-alias-label-tertiary);
}
.dshc-machineDotOnline { background: var(--dsw-alias-state-success-primary); }
.dshc-machineDotCloud { background: var(--dsw-alias-state-business-primary); }
.dshc-machineChevron { color: var(--dsw-alias-label-caption); flex: none; }
.dshc-machineMenu[role='menu'] {
  min-width: min(284px, calc(100vw - 24px));
  max-width: min(400px, calc(100vw - 24px));
}
.dshc-menuRow {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  width: 100%;
  min-width: 0;
}
.dshc-menuRowMain {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
}
.dshc-menuRowTitle {
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dshc-menuMeta {
  flex: none;
  color: var(--dsw-alias-label-tertiary);
  font-size: 12px;
  line-height: 16px;
  font-weight: 400;
  white-space: nowrap;
}
.dshc-menuInlineAction {
  flex: none;
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  line-height: 18px;
  padding: 1px 6px;
  border-radius: var(--dsw-radius-xs, 4px);
  white-space: nowrap;
  cursor: pointer;
}
.dshc-menuInlineAction:hover {
  color: var(--dsw-alias-label-primary);
  background: var(--dsw-alias-interactive-bg-hover);
}
.dshc-menuSubItem {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  width: 100%;
  min-width: 180px;
}
.dshc-menuSubText {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}
.dshc-headerActions { display: inline-flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.dshc-statGrid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.dshc-statBox {
  display: flex; flex-direction: column; gap: 4px; padding: 10px 12px;
  border-radius: var(--dsw-radius-md); background: var(--dsw-alias-bg-module-platform);
}
.dshc-bundleFeedbackOk { font-size: 12px; color: var(--dsw-alias-state-success-primary); }
.dshc-bundleFeedbackErr { font-size: 12px; color: var(--dsw-alias-state-error-primary); }
.dshc-serverFooter { display: flex; justify-content: flex-end; padding: 2px 4px 0; }
.dshc-serverLink {
  border: 0; background: transparent; padding: 4px 8px; border-radius: var(--dsw-radius-sm, 6px);
  font: inherit; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-tertiary);
  cursor: pointer; transition: color 0.15s ease, background 0.15s ease;
}
.dshc-serverLink:hover { color: var(--dsw-alias-label-secondary); background: var(--dsw-alias-interactive-bg-hover); }
.dshc-modalDesc { margin: 0 0 12px; font-size: 13px; line-height: 20px; color: var(--dsw-alias-label-secondary); }
.dshc-btnPrimary[aria-busy='true']:disabled {
  opacity: 1;
  background: var(--dsw-alias-button-primary-hover);
  color: var(--dsw-alias-label-primary-foreground);
}
.dshc-btnPrimary[aria-busy='true']:disabled svg[data-state='ongoing'] {
  color: currentColor;
}
.dshc-btnPrimary:disabled:not([aria-busy='true']) {
  opacity: 1;
  background: color-mix(in srgb, var(--dsw-alias-button-primary-fill) 18%, var(--dsw-alias-bg-base));
  color: color-mix(in srgb, var(--dsw-alias-label-primary) 72%, var(--dsw-alias-bg-base));
  box-shadow: inset 0 0 0 var(--dsh-hairline-width, 0.5px) var(--dsw-alias-border-l3);
}
.dshc-serverModal[role='dialog'] { width: min(440px, 100%); max-height: 100%; }
.dshc-serverModalContent { overflow-y: auto; min-height: 0; }
.dshc-serverModal [data-dsh-modal-footer],
.dshc-modalFooter { display: flex; align-items: center; justify-content: flex-end; gap: 8px; flex-wrap: wrap; }
.dshc-modalFieldRow { padding: 6px 0; }
.dshc-serverModalBody { padding: 0; box-sizing: border-box; }
.dshc-subBox {
  display: flex; flex-direction: column; gap: 10px; padding: 12px;
  border: 0.5px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-md);
  background: var(--dsw-alias-bg-layer-1);
}
.dshc-progressTrack {
  width: 100%; height: 6px; border-radius: 999px; overflow: hidden;
  background: var(--dsw-alias-bg-skeleton);
}
.dshc-progressFill {
  height: 100%; border-radius: 999px;
  background: var(--dsw-alias-state-business-primary);
  transition: width 0.2s ease;
}
.dshc-infoBanner {
  padding: 8px 10px; border-radius: var(--dsw-radius-md);
  border: 0.5px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-bg-module-platform);
  color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 18px;
}
.dshc-snippetBox {
  margin: 0; padding: 10px 12px; border-radius: var(--dsw-radius-md);
  border: 0.5px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-bg-module-platform);
  color: var(--dsw-alias-label-primary);
  font-family: var(--ds-font-family-code, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: 12px; line-height: 18px; white-space: pre-wrap; overflow-wrap: anywhere;
}
`;

/**
 * Inject the `dsh-cloud` stylesheet once into `document.head` and return a disposer.
 * @returns {() => void}
 */
export function installCloudStyles() {
  if (typeof document === 'undefined' || !document.head) return () => {};
  const existing = document.querySelector(`style[data-plugin-css="${STYLE_ID}"]`);
  if (existing) return () => {};
  const style = document.createElement('style');
  style.dataset.plugin = 'dsh-cloud';
  style.dataset.pluginCss = STYLE_ID;
  style.textContent = CSS;
  document.head.appendChild(style);
  return () => style.remove();
}
