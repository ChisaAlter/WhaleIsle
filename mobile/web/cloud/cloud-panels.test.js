import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCloudSummaryLabels,
  formatBillingCents,
  formatBillingSummaryLine,
  openSafeExternalBrowserUrl,
  renderBillingSummarySection,
  renderBundleMigrationSection,
  renderCloudSpaceSwitcherGroup,
  renderExternalAuthProvidersBlock,
} from './cloud-panels.js';
import { CloudGatewayError } from './cloud-api.js';

function createFakeDom() {
  class FakeNode {
    constructor(tagName) {
      this.tagName = String(tagName || '').toUpperCase();
      this.className = '';
      this.textContent = '';
      this.children = [];
      this.attributes = new Map();
      this.listeners = new Map();
      this.disabled = false;
      this.value = '';
      this.type = '';
      this.href = '';
      this.target = '';
      this.rel = '';
      this.rows = 0;
      this.accept = '';
      this.placeholder = '';
    }

    append(...nodes) {
      for (const n of nodes) {
        if (n !== null && n !== undefined) this.children.push(n);
      }
    }

    setAttribute(k, v) {
      this.attributes.set(k, String(v));
    }

    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    }

    click() {
      for (const fn of this.listeners.get('click') || []) fn();
    }
  }

  return {
    createElement(tag) {
      return new FakeNode(tag);
    },
    createTextNode(text) {
      return { textContent: String(text), children: [] };
    },
  };
}

function findNodes(root, predicate, out = []) {
  if (!root || typeof root !== 'object') return out;
  if (predicate(root)) out.push(root);
  if (Array.isArray(root.children)) {
    for (const child of root.children) findNodes(child, predicate, out);
  }
  return out;
}

function makeFakeUi() {
  return {
    sectionNode(title, desc, ...children) {
      const n = globalThis.document.createElement('section');
      if (title) {
        const h = globalThis.document.createElement('h3');
        h.textContent = title;
        n.append(h);
      }
      if (desc) {
        const d = globalThis.document.createElement('p');
        d.textContent = desc;
        n.append(d);
      }
      n.append(...children);
      return n;
    },
    groupNode(...rows) {
      const g = globalThis.document.createElement('div');
      g.className = 'group';
      g.append(...rows);
      return g;
    },
    hairRow(label, _hint, control) {
      const r = globalThis.document.createElement('div');
      r.className = 'row';
      const l = globalThis.document.createElement('span');
      l.textContent = label;
      r.append(l, control);
      return r;
    },
    valueNode(text) {
      const v = globalThis.document.createElement('span');
      v.textContent = text;
      return v;
    },
    descNode(text, cls = 'row-desc') {
      const p = globalThis.document.createElement('p');
      p.className = cls;
      p.textContent = text;
      return p;
    },
    ghostButton(label, onClick) {
      const b = globalThis.document.createElement('button');
      b.textContent = label;
      b.addEventListener('click', onClick);
      return b;
    },
    primaryButton(label, onClick) {
      const b = globalThis.document.createElement('button');
      b.textContent = label;
      b.addEventListener('click', onClick);
      return b;
    },
  };
}

test('formatBillingCents and formatBillingSummaryLine format currency and quota status', () => {
  assert.equal(formatBillingCents(1250, 'USD'), '$12.50');
  assert.equal(formatBillingCents(990, 'CNY'), '¥9.90');
  const line = formatBillingSummaryLine({
    accountId: 'acct',
    ownerUserId: 'usr',
    balanceCents: 200,
    currency: 'USD',
    quotaLimitCents: 5000,
    usedThisPeriodCents: 5000,
    status: 'quota_exceeded',
    periodStartMs: null,
    updatedAtMs: null,
    account: /** @type {any} */ ({}),
    items: [],
    total: 0,
    limit: 10,
    offset: 0,
  });
  assert.equal(line, '余额 $2.00 · 本期已用 $50.00 / 配额 $50.00 · 配额已超限');
});

test('openSafeExternalBrowserUrl validates http/https and opens with noopener', () => {
  const prevOpen = globalThis.open;
  const calls = [];
  globalThis.open = (url, target, features) => {
    calls.push({ url, target, features });
    return {};
  };
  try {
    const res = openSafeExternalBrowserUrl('https://accounts.example.com/oauth?state=1');
    assert.equal(res.ok, true);
    assert.equal(res.opened, true);
    assert.deepEqual(calls, [{ url: 'https://accounts.example.com/oauth?state=1', target: '_blank', features: 'noopener,noreferrer' }]);
    assert.throws(() => openSafeExternalBrowserUrl('file:///etc/passwd'), CloudGatewayError);
  } finally {
    globalThis.open = prevOpen;
  }
});

test('cloud-panels renders OAuth providers, billing ledger, and bundle migration actions safely', () => {
  const prevDoc = globalThis.document;
  globalThis.document = /** @type {any} */ (createFakeDom());
  try {
    let picked = null;
    const oauthEl = renderExternalAuthProvidersBlock({
      providers: [{ id: 'github', name: 'GitHub', kind: 'oauth2', startUrl: '/api/v1/auth/external/github/start' }],
      pendingUrl: 'https://github.com/login/oauth/authorize?state=1',
      onStartProvider: (p) => { picked = p.id; },
    });
    const buttons = findNodes(oauthEl, (n) => n.tagName === 'BUTTON');
    assert.equal(buttons.length, 1);
    buttons[0].click();
    assert.equal(picked, 'github');
    const links = findNodes(oauthEl, (n) => n.tagName === 'A');
    assert.equal(links[0].rel, 'noopener noreferrer');

    const ui = makeFakeUi();
    const options = globalThis.document.createElement('div');
    let refreshed = 0;
    renderBillingSummarySection({
      options,
      ui,
      billing: {
        accountId: 'a1',
        ownerUserId: 'u1',
        balanceCents: 1500,
        currency: 'USD',
        quotaLimitCents: 3000,
        usedThisPeriodCents: 500,
        status: 'active',
        periodStartMs: null,
        updatedAtMs: null,
        account: /** @type {any} */ ({}),
        items: [{ id: 'l1', kind: 'usage', amountCents: -250, balanceAfterCents: 1500, currency: 'USD', description: '推理消耗', spaceId: 'spc_1', createdAtMs: 1 }],
        total: 1,
        limit: 10,
        offset: 0,
      },
      onRefresh: () => { refreshed += 1; },
    });
    assert.equal(options.children.length, 1);
    const allBtns = findNodes(options, (n) => n.tagName === 'BUTTON');
    allBtns[0].click();
    assert.equal(refreshed, 1);

    let exportedClicks = 0;
    let importedClicks = 0;
    renderBundleMigrationSection({
      options,
      ui,
      sessionId: 'sess_1',
      spaceId: 'spc_1',
      importText: '{"manifest":{},"eventsGzipBase64":"abc"}',
      onExport: () => { exportedClicks += 1; },
      onDownloadBundle: () => {},
      onImportTextChange: () => {},
      onImportSubmit: () => { importedClicks += 1; },
    });
    const bundleBtns = findNodes(options.children[1], (n) => n.tagName === 'BUTTON');
    bundleBtns[0].click();
    bundleBtns[1].click();
    assert.equal(exportedClicks, 1);
    assert.equal(importedClicks, 1);

    const labels = buildCloudSummaryLabels(
      { spaceId: 'spc_2', role: 'admin', spaces: [{ id: 'spc_1', name: 'Personal', kind: 'personal', role: 'owner', ownerUserId: '', blockServerFallback: false }, { id: 'spc_2', name: 'Team', kind: 'team', role: 'admin', ownerUserId: '', blockServerFallback: false }] },
      { serverOrigin: 'https://cloud.wisle.ai', serverMode: 'official', serverDisplayName: 'Wisle Cloud', serverId: 's', accessToken: 't', refreshToken: '', expiresAtMs: null, activeSpaceId: 'spc_2', user: { id: 'u', username: 'alice', email: '', displayName: 'Alice', authProvider: '' }, spaces: [] },
    );
    assert.equal(labels.userLabel, 'Alice');
    let switched = '';
    const switcher = renderCloudSpaceSwitcherGroup({ spaces: labels.spaces, activeSpaceId: 'spc_2', onSwitchSpace: (id) => { switched = id; } });
    assert.ok(switcher);
    findNodes(switcher, (n) => n.tagName === 'BUTTON')[0].click();
    assert.equal(switched, 'spc_1');
  } finally {
    globalThis.document = prevDoc;
  }
});
