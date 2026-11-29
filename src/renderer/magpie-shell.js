'use strict';

(function () {
  /** @type {any} */
  const shell = /** @type {any} */ (window).shell;
  if (!shell) return;

  if (shell.platform) {
    document.documentElement.dataset.platform = shell.platform;
  }

  const OWNERSHIP_LABELS = {
    external: '本机实例',
    'external-ui-companion': '本机实例',
    'managed-shared-config': '托管 · 共享配置',
    managed: '启动器托管',
  };

  /** @param {any} meta */
  function renderMeta(meta) {
    if (!meta || typeof meta !== 'object') return;
    const dark = meta.theme?.scheme === 'dark';
    document.documentElement.toggleAttribute('data-ds-dark-theme', dark);
    document.documentElement.style.colorScheme = dark ? 'dark' : 'light';

    const ownership = document.getElementById('magpie-ownership');
    const label = OWNERSHIP_LABELS[/** @type {keyof typeof OWNERSHIP_LABELS} */ (meta.ownership)] || '';
    if (ownership) {
      ownership.textContent = label;
      ownership.hidden = !label;
    }
    const ver = document.getElementById('magpie-version');
    if (ver) {
      ver.textContent = meta.version ? `v${meta.version}` : '';
      ver.hidden = !meta.version;
    }
  }

  document.getElementById('magpie-reload-btn')?.addEventListener('click', () => {
    shell.reloadPage?.();
  });

  if (typeof shell.onMeta === 'function') {
    shell.onMeta(renderMeta);
  }
  if (typeof shell.getMeta === 'function') {
    Promise.resolve(shell.getMeta()).then(renderMeta).catch(() => {
      // Meta updates continue arriving via onMeta if the initial pull races close.
    });
  }
})();
