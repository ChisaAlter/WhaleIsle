export const WECOM_STYLE_ID = 'xmanrui-dsh-im-wecom-settings';

const CSS = String.raw`
.dwecom-page { --ddt-accent: var(--dsw-alias-state-business-primary); }
.dwecom-avatar, .dwecom-brand { color: var(--dsw-alias-state-business-primary); background: var(--dsw-alias-bg-layer-1); border: 0.5px solid var(--dsw-alias-border-l2); }
.dwecom-avatar svg, .dwecom-brand svg { display: block; }
`;

export function installWecomStyles() {
  if (typeof document === 'undefined') return () => {};
  const existing = document.querySelector(`style[data-plugin-css="${WECOM_STYLE_ID}"]`);
  if (existing) return () => {};
  const style = document.createElement('style');
  style.dataset.plugin = '@xmanrui/dsh-im';
  style.dataset.pluginCss = WECOM_STYLE_ID;
  style.textContent = CSS;
  document.head.appendChild(style);
  return () => style.remove();
}
