export const OFFICE_STYLE_ID = 'xmanrui-dsh-im-office-settings';

const CSS = `
.dof-page { --dof-accent: var(--dsw-alias-state-business-primary); min-width: 0; width: 100%; max-width: 100%; box-sizing: border-box; }
.dof-hero { position: relative; overflow: hidden; min-width: 0; display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 16px; align-items: center; margin-bottom: 12px; padding: 18px; border: 0.5px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-md); background: linear-gradient(135deg, color-mix(in srgb, var(--dof-accent) 7%, var(--dsw-alias-bg-layer-1)), var(--dsw-alias-bg-layer-1) 62%); }
.dof-heroCopy { min-width: 0; }
.dof-heroCopy h3 { margin: 0; color: var(--dsw-alias-label-primary); font-size: 16px; line-height: 24px; font-weight: 600; }
.dof-heroCopy p { margin: 6px 0 0; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 18px; }
.dof-status { position: relative; z-index: 1; display: inline-flex; align-items: center; gap: 7px; padding: 6px 10px; border: 0.5px solid var(--dsw-alias-border-l2); border-radius: 999px; background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 18px; white-space: nowrap; }
.dof-dot { width: 8px; height: 8px; border-radius: 50%; background: var(--dsw-alias-state-warn-primary); }
.dof-status[data-connected="true"] .dof-dot { background: var(--dsw-alias-state-success-primary); box-shadow: 0 0 0 3px color-mix(in srgb, var(--dsw-alias-state-success-primary) 14%, transparent); }
.dof-card { min-width: 0; overflow: hidden; margin-top: 10px; padding: 16px; border: 0.5px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-md); background: var(--dsw-alias-settings-card-fill, var(--dsw-alias-bg-layer-1)); }
.dof-cardTitle { display: flex; justify-content: space-between; flex-wrap: wrap; gap: 4px 12px; align-items: baseline; margin-bottom: 12px; min-width: 0; }
.dof-cardTitle h4 { margin: 0; color: var(--dsw-alias-label-primary); font-size: 14px; line-height: 22px; font-weight: 600; }
.dof-cardTitle span { color: var(--dsw-alias-label-tertiary); font-size: 12px; line-height: 18px; }
.dof-grid { min-width: 0; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
.dof-field { min-width: 0; display: flex; flex-direction: column; gap: 6px; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 18px; font-weight: 500; }
.dof-field[data-wide="true"] { grid-column: 1 / -1; }
.dof-field input, .dof-field textarea { box-sizing: border-box; width: 100%; min-width: 0; border: 0.5px solid var(--dsw-alias-border-l3); border-radius: var(--dsw-radius-sm); background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); font: inherit; font-size: 13px; line-height: 20px; outline: none; }
.dof-field input { height: 36px; padding: 0 12px; }
.dof-field textarea { min-height: 76px; resize: vertical; padding: 8px 12px; font-family: var(--ds-font-family-code, ui-monospace, SFMono-Regular, Menlo, monospace); }
.dof-field input::placeholder, .dof-field textarea::placeholder { color: var(--dsw-alias-label-tertiary); }
.dof-field input:focus-visible, .dof-field textarea:focus-visible { border-color: var(--dsw-alias-state-business-primary); outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset: 1px; }
.dof-field small { color: var(--dsw-alias-label-tertiary); font-weight: 400; line-height: 18px; }
.dof-hooks { min-width: 0; display: grid; gap: 8px; }
.dof-hook { min-width: 0; display: grid; grid-template-columns: 82px minmax(0, 1fr); gap: 10px; align-items: center; padding: 8px 10px; border-radius: var(--dsw-radius-sm); background: var(--dsw-alias-interactive-bg-hover); }
.dof-hook strong { color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 18px; }
.dof-hook code { min-width: 0; overflow: hidden; color: var(--dsw-alias-label-primary); font-size: 12px; line-height: 18px; text-overflow: ellipsis; white-space: nowrap; }
.dof-actions { min-width: 0; display: flex; flex-wrap: wrap; gap: 8px; margin-top: 14px; }
.dof-actions .ddt-button[data-kind="danger"] { color: var(--dsw-alias-state-error-primary); }
.dof-actions .ddt-button:disabled { opacity: 0.62; color: var(--dsw-alias-label-secondary); box-shadow: inset 0 0 0 0.5px var(--dsw-alias-border-l3); }
.dof-actions .ddt-button[data-kind="primary"]:disabled { opacity: 0.4; cursor: not-allowed; color: var(--dsw-alias-label-primary-foreground); box-shadow: none; }
.dof-actions .ddt-button[data-kind="danger"]:disabled { opacity: 0.65; color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 72%, var(--dsw-alias-label-secondary)); }
.dof-error, .dof-notice { margin: 10px 0 0; padding: 10px 12px; border-radius: var(--dsw-radius-sm); font-size: 12px; line-height: 18px; }
.dof-error { color: var(--dsw-alias-state-error-primary); background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 10%, transparent); }
.dof-notice { color: var(--dsw-alias-label-secondary); background: var(--dsw-alias-interactive-bg-hover); }
.dof-metrics { min-width: 0; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; margin-top: 12px; }
.dof-metric { min-width: 0; padding: 10px; border-radius: var(--dsw-radius-sm); background: var(--dsw-alias-interactive-bg-hover); }
.dof-metric span { display: block; color: var(--dsw-alias-label-tertiary); font-size: 11px; line-height: 16px; }
.dof-metric strong { display: block; overflow: hidden; margin-top: 4px; color: var(--dsw-alias-label-primary); font-size: 12px; line-height: 18px; text-overflow: ellipsis; white-space: nowrap; }
@container (max-width: 680px) { .dof-grid { grid-template-columns: minmax(0, 1fr); } .dof-field[data-wide="true"] { grid-column: auto; } .dof-metrics { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@media (prefers-reduced-motion: reduce) { .dof-page * { transition: none !important; } }
`;

export function installOfficeStyles() {
  if (typeof document === 'undefined') return () => {};
  if (document.querySelector(`style[data-plugin-css="${OFFICE_STYLE_ID}"]`)) return () => {};
  const style = document.createElement('style');
  style.dataset.pluginCss = OFFICE_STYLE_ID;
  style.textContent = CSS;
  document.head.append(style);
  return () => style.remove();
}