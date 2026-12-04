export const QQ_STYLE_ID = 'xmanrui-dsh-im-qq-settings';

const CSS = String.raw`
.dqq-page { --ddt-accent: #1677ff; }
.dqq-avatar, .dqq-brand { color: var(--dsw-alias-label-on-color); background: #1677ff; }
.dqq-avatar svg, .dqq-brand svg { display: block; }
`;

export function installQqStyles() {
  if (typeof document === 'undefined') return () => {};
  const existing = document.querySelector(`style[data-plugin-css="${QQ_STYLE_ID}"]`);
  if (existing) return () => {};
  const style = document.createElement('style');
  style.dataset.plugin = '@xmanrui/dsh-im';
  style.dataset.pluginCss = QQ_STYLE_ID;
  style.textContent = CSS;
  document.head.appendChild(style);
  return () => style.remove();
}
