/**
 * Stylesheet installer for `dsh-cloud` using Wisle `--dsw-*` semantic design tokens.
 */

const STYLE_ID = 'dsh-cloud';

const CSS = `
.dshc-launcherLayer { position: relative; flex: none; display: flex; align-items: center; width: 100%; }
.dshc-launcherTrigger {
  display: flex; align-items: center; gap: 8px;
  width: calc(100% + 8px); height: 34px; margin: 4px -4px; padding: 6px 2px 6px 10px;
  box-sizing: border-box; border: none; border-radius: var(--dsw-radius-md);
  background: transparent; color: var(--dsw-alias-label-secondary); font: inherit;
  font-size: 13.5px; line-height: 20px; cursor: pointer; overflow: hidden; text-align: left;
}
.dshc-launcherTrigger:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
.dshc-launcherTrigger:focus-visible { outline: 2px solid var(--dsw-alias-label-primary); outline-offset: -2px; }
.dshc-launcherRail { width: 36px; }
.dshc-launcherRail .dshc-launcherTrigger {
  width: 36px; height: 36px; margin: 8px 0; justify-content: center;
  padding: 0; border-radius: 50%; corner-shape: round;
}
.dshc-avatar {
  flex: none; width: 22px; height: 22px; border-radius: 50%; corner-shape: round;
  display: inline-flex; align-items: center; justify-content: center;
  font-size: 11px; font-weight: 600;
  background: var(--dsw-alias-brand-primary); color: var(--dsw-static-neutral-00, #fff);
}
.dshc-avatarOff {
  background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-secondary);
  border: 1px solid var(--dsw-alias-border-l2);
}
.dshc-launcherLabel { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dshc-noticeCard {
  display: flex; align-items: center; gap: 8px; width: 100%; padding: 8px 10px; margin-bottom: 4px;
  box-sizing: border-box; border-radius: var(--dsw-radius-md);
  border: 1px solid var(--dsw-alias-state-warn-primary);
  background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary);
  font-size: 12px; line-height: 1.4; text-align: left; cursor: pointer; box-shadow: var(--dsw-shadow-lv2);
}

.dshc-page { display: flex; flex-direction: column; gap: 12px; color: var(--dsw-alias-label-primary); font-size: 13px; }
.dshc-pageTitle { margin: 0; font-size: 18px; line-height: 24px; font-weight: 600; }
.dshc-card {
  border: 1px solid var(--dsw-alias-border-l2); border-radius: 10px;
  background: var(--dsw-alias-bg-layer-1); padding: 12px; display: flex; flex-direction: column; gap: 10px;
}
.dshc-cardWarn { border-color: var(--dsw-alias-state-warn-primary); }
.dshc-cardTitle { font-size: 13px; font-weight: 600; display: flex; align-items: center; gap: 8px; }
.dshc-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; min-width: 0; }
.dshc-rowBetween { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.dshc-col { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.dshc-grow { flex: 1; min-width: 0; }
.dshc-caption { color: var(--dsw-alias-label-tertiary); font-size: 12px; line-height: 1.5; }
.dshc-error { color: var(--dsw-alias-state-error-primary); font-size: 12px; line-height: 1.5; }
.dshc-ok { color: var(--dsw-alias-state-success-primary); font-size: 12px; line-height: 1.5; }
.dshc-mono { font-family: var(--ds-font-family-code, ui-monospace, SFMono-Regular, Menlo, monospace); font-size: 12px; }
.dshc-list { display: flex; flex-direction: column; gap: 6px; }
.dshc-listItem {
  display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap;
  padding: 8px 10px; border: 1px solid var(--dsw-alias-border-l2); border-radius: 8px;
}

.dshc-extras {
  margin-top: 8px; padding-top: 8px; border-top: 1px dashed var(--dsw-alias-border-l2);
  display: flex; flex-direction: column; gap: 8px;
}
.dshc-badge {
  display: inline-flex; align-items: center; height: 18px; padding: 0 6px; border-radius: 999px;
  font-size: 11px; line-height: 18px; font-weight: 500; white-space: nowrap;
  border: 1px solid var(--dsw-alias-border-l2); color: var(--dsw-alias-label-secondary);
  background: var(--dsw-alias-bg-layer-1);
}
.dshc-badgeCloud {
  border-color: var(--dsw-alias-brand-primary); color: var(--dsw-alias-brand-primary);
}
.dshc-badgeHybrid {
  border-color: var(--dsw-alias-state-success-primary); color: var(--dsw-alias-state-success-primary);
}
.dshc-heroTarget { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; }
.dshc-headerActions { display: inline-flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.dshc-statGrid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.dshc-statBox {
  display: flex; flex-direction: column; gap: 3px; padding: 8px 10px;
  border-radius: 6px; background: var(--dsw-alias-bg-surface-secondary);
}
.dshc-bundleFeedbackOk { font-size: 11px; color: var(--dsw-alias-state-success-primary); }
.dshc-bundleFeedbackErr { font-size: 11px; color: var(--dsw-alias-state-error-primary); }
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
