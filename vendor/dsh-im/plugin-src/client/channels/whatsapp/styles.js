export const WHATSAPP_STYLE_ID = 'xmanrui-dsh-im-whatsapp-settings';

const CSS = String.raw`
.dwa-page { --ddt-accent: #25d366; }
.dwa-avatar { color: var(--dsw-alias-label-on-color); background: #25d366; }
.dwa-avatar svg { display: block; }
.dwa-access { display: grid; gap: 10px; margin-top: 12px; padding-top: 12px; border-top: 0.5px solid var(--dsw-alias-border-l1); }
.dwa-accessHeading { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.dwa-accessHeading > strong { font-size: 13px; line-height: 20px; font-weight: 500; color: var(--dsw-alias-label-primary); }
.dwa-accessStatus { min-width: 0; display: inline-flex; align-items: center; justify-content: flex-end; gap: 6px; }
.dwa-accessBadge { flex: none; padding: 2px 8px; border-radius: 999px; color: var(--dsw-alias-state-success-primary); background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 12%, transparent); font-size: 11px; line-height: 16px; font-weight: 600; }
.dwa-accessBadge[data-mode="private-allowlist"] { color: var(--dsw-alias-state-business-primary); background: color-mix(in srgb, var(--dsw-alias-state-business-primary) 12%, transparent); }
.dwa-accessBadge[data-mode="open"] { color: var(--dsw-alias-state-warn-primary); background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 12%, transparent); }
.dwa-accessHelp { position: relative; display: inline-flex; flex: none; }
.dwa-accessHelpButton { width: 18px; height: 18px; display: grid; place-items: center; padding: 0; border: 0.5px solid var(--dsw-alias-border-l2); border-radius: 50%; color: var(--dsw-alias-label-secondary); background: transparent; font: inherit; font-size: 11px; line-height: 1; font-weight: 600; cursor: help; }
.dwa-accessHelpButton:hover { color: var(--dsw-alias-label-primary); background: var(--dsw-alias-interactive-bg-hover); }
.dwa-accessHelpButton:focus-visible { outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset: 2px; }
.dwa-accessTooltip { position: absolute; top: calc(100% + 8px); right: 0; z-index: 30; width: 270px; max-width: min(290px, calc(100vw - 48px)); display: grid; gap: 8px; padding: 10px 12px; border: 0.5px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-md); color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-layer-3); box-shadow: var(--dsw-shadow-lv2); opacity: 0; visibility: hidden; transform: translateY(-3px); pointer-events: none; transition: opacity .15s ease, transform .15s ease, visibility .15s ease; }
.dwa-accessTooltipItem { display: grid; gap: 2px; }
.dwa-accessTooltipItem + .dwa-accessTooltipItem { padding-top: 8px; border-top: 0.5px solid var(--dsw-alias-border-l1); }
.dwa-accessTooltipItem strong { font-size: 12px; line-height: 18px; font-weight: 600; }
.dwa-accessTooltipItem > span { color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 18px; }
.dwa-accessHelp:hover .dwa-accessTooltip, .dwa-accessHelp:focus-within .dwa-accessTooltip { opacity: 1; visibility: visible; transform: translateY(0); }
.dwa-accessField { display: grid; gap: 6px; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 18px; font-weight: 500; }
.dwa-accessField textarea { width: 100%; box-sizing: border-box; min-height: 76px; padding: 8px 12px; border: 0.5px solid var(--dsw-alias-border-l3); border-radius: var(--dsw-radius-sm); color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-base); font: 13px/20px var(--ds-font-family-code, ui-monospace, SFMono-Regular, Menlo, monospace); resize: vertical; outline: none; }
.dwa-accessField textarea::placeholder { color: var(--dsw-alias-label-tertiary); }
.dwa-accessField textarea:focus-visible { border-color: var(--dsw-alias-state-business-primary); outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset: 1px; }
.dwa-accessField textarea:disabled { color: var(--dsw-alias-label-tertiary); background: var(--dsw-alias-bg-module-platform); cursor: not-allowed; resize: none; opacity: 0.6; }
.dwa-accessField small { color: var(--dsw-alias-label-tertiary); font-weight: 400; }
.dwa-accessWarning, .dwa-accessError { margin: 0; font-size: 12px; line-height: 18px; }
.dwa-accessWarning { color: var(--dsw-alias-state-warn-primary); }
.dwa-accessError { color: var(--dsw-alias-state-error-primary); }
.dwa-accessActions { display: flex; justify-content: flex-end; align-items: center; flex-wrap: wrap; gap: 8px; padding-top: 4px; }
`;

export function installWhatsappStyles() {
  if (typeof document === 'undefined') return () => {};
  const existing = document.querySelector(`style[data-plugin-css="${WHATSAPP_STYLE_ID}"]`);
  if (existing) return () => {};
  const style = document.createElement('style');
  style.dataset.plugin = '@xmanrui/dsh-im';
  style.dataset.pluginCss = WHATSAPP_STYLE_ID;
  style.textContent = CSS;
  document.head.appendChild(style);
  return () => style.remove();
}
