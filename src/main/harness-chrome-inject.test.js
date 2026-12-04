const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('path');
const vm = require('node:vm');

const injectSource = fs.readFileSync(path.join(__dirname, 'harness-chrome-inject.js'), 'utf8');
// chrome.js concatenates src/shared/dom.js ahead of the inject source; the
// sandbox evaluations below mirror that (it publishes window.whaleDom).
const domSource = fs.readFileSync(path.join(__dirname, '../shared/dom.js'), 'utf8');

test('injected chrome script is a re-runnable IIFE with no Node exports', () => {
  assert.match(injectSource.trimStart(), /^\(\(\)\s*=>/);
  assert.doesNotMatch(injectSource, /module\.exports/);
  assert.doesNotMatch(injectSource, /^const /m);
  assert.doesNotMatch(injectSource, /^function /m);
});

test('injected window controls follow official label and hover tokens', () => {
  assert.match(injectSource, /color:\s*var\(--dsw-alias-label-primary\)/);
  assert.match(injectSource, /background:\s*var\(--dsw-alias-interactive-bg-hover\)/);
  assert.doesNotMatch(injectSource, /--dsh-ctrl-fg/);
  assert.doesNotMatch(injectSource, /--dsh-ctrl-hover/);
});

test('injected chrome script omits the marketplace window-control', () => {
  assert.doesNotMatch(injectSource, /插件市场/);
  assert.doesNotMatch(injectSource, /data-act="marketplace"/);
});

test('injected chrome owns only the window-control plate', () => {
  assert.match(injectSource, /const CAPTION_HEIGHT = 48/);
  assert.match(injectSource, /addEventListener\('pointerdown'/);
  assert.match(injectSource, /pointer-events:\s*none/);
  assert.match(injectSource, /--dshd-wco-controls/);
  assert.match(injectSource, /--dshd-wco-caption/);
  assert.doesNotMatch(injectSource, /--dshd-wco-pad/);
  assert.doesNotMatch(injectSource, /dshd-shell-drag-strip/);
  assert.doesNotMatch(injectSource, /data-dshd-shell-drag/);
  assert.doesNotMatch(injectSource, /data-dshd-shell-hit/);
  assert.doesNotMatch(injectSource, /findSessionLog/);
  assert.doesNotMatch(injectSource, /findTopBar/);
  assert.doesNotMatch(injectSource, /findCenterCol/);
  assert.doesNotMatch(injectSource, /findTitlebarRow/);
  assert.doesNotMatch(injectSource, /placeDragGutter/);
  assert.doesNotMatch(injectSource, /reservedRight/);
  assert.doesNotMatch(injectSource, /\[data-surfaces-collapsed\]/);
});

test('injected silhouette keeps a hairline ring element that maximization removes', () => {
  // The transparent window's bare alpha-AA edge reads as blur; an inset
  // hairline inside the rounded clip anchors the edge visually. The ring is
  // a real element (not body::after) so the self-heal observer can watch it
  // and no client stylesheet can collide with body's pseudo-elements.
  assert.match(injectSource, /FRAME_RING_ID = 'dshd-frame-ring'/);
  assert.match(injectSource, /box-shadow: inset 0 0 0 var\(--dsh-window-hairline, 1px\) var\(--dsw-alias-border-l2/);
  assert.match(injectSource, /html\[data-window-maximized\] #\$\{FRAME_RING_ID\} \{\s*display: none;/);
  // The ring must live inside body: --dsw-alias-* tokens are declared on
  // body, so a sibling element would only ever resolve the fallback color.
  assert.match(injectSource, /document\.body\.appendChild\(el\)/);
  for (const id of ['FRAME_CANVAS_ID', 'FRAME_RING_ID']) {
    assert.match(injectSource, new RegExp(`el.id = ${id};\\s*el.setAttribute\\('aria-hidden', 'true'\\);\\s*el.setAttribute\\('data-window-decoration', ''\\);`));
  }
});

test('injected chrome seeds the maximized flag from getWindowState on first run', () => {
  // State pushes only arrive on transitions; a document injected while the
  // window is already maximized must query the current state once or it
  // draws the rounded silhouette at the screen edge indefinitely.
  assert.match(injectSource, /window\.shell\.getWindowState\(\)/);
  assert.match(injectSource, /window\.shell\.onWindowState\(/);
});

test('injected chrome regrows dropped nodes through a scoped self-heal observer', () => {
  // The observer is self-healing only: it watches direct children of the
  // document containers for removal of the injected ids without subtree or
  // attribute observation.
  assert.match(injectSource, /typeof MutationObserver === 'function'/);
  assert.match(injectSource, /healer\.observe\([^,]+,\s*\{\s*childList:\s*true\s*\}\)/);
  assert.match(injectSource, /getElementById\(STYLE_ID\)/);
  assert.match(injectSource, /getElementById\(CONTROLS_ID\)/);
  assert.match(injectSource, /getElementById\(FRAME_CANVAS_ID\)/);
  assert.match(injectSource, /getElementById\(FRAME_RING_ID\)/);
  assert.doesNotMatch(injectSource, /healer\.observe\([^)]*subtree/);
  assert.doesNotMatch(injectSource, /healer\.observe\([^)]*attributes/);
});

test('injected chrome script can be evaluated twice in one realm', () => {
  const context = vm.createContext(createInjectSandbox());
  assert.doesNotThrow(() => vm.runInContext(domSource, context));
  assert.doesNotThrow(() => vm.runInContext(injectSource, context));
  assert.doesNotThrow(() => vm.runInContext(injectSource, context));
  const hosts = context.document.querySelectorAll('#dshd-shell-controls');
  assert.equal(hosts.length, 1);
});

test('injected measure publishes window-control insets with an 8px plate margin', () => {
  const cssVars = {};
  const context = vm.createContext(createInjectSandbox({ cssVars }));
  vm.runInContext(domSource, context);
  vm.runInContext(injectSource, context);
  assert.equal(cssVars['--dshd-wco-controls'], '112px');
  assert.equal(cssVars['--dshd-wco-caption'], '48px');
  assert.equal(cssVars['--dshd-wco-pad'], undefined);
  const style = context.document.getElementById('dshd-shell-integrated-chrome');
  assert.ok(style);
  assert.match(style.textContent, /--dsh-frame-top-clearance:\s*48px;/);
  assert.match(style.textContent, /--dsh-frame-overlay-top:\s*calc\(var\(--dsh-frame-top-clearance\) \+ 20px\);/);
  assert.match(style.textContent, /html\[data-fullscreen\]\s*\{\s*--dsh-frame-overlay-top:\s*20px;/);
  const host = context.document.getElementById('dshd-shell-controls');
  assert.ok(host);
  assert.equal(host.style.top, '0px');
  assert.equal(host.style.right, '0px');
  assert.equal(host.style.width, '112px');
  assert.equal(host.style.height, '48px');
  assert.equal(host.style.padding, '8px');
  assert.equal(context.document.getElementById('dshd-shell-drag-strip'), null);
  assert.equal(context.document.querySelector('[data-dshd-shell-drag]'), null);
  assert.equal(context.document.querySelector('[data-dshd-shell-hit]'), null);
});

test('Mac chrome leaves system controls native and returns the right inset to the client', () => {
  const cssVars = {};
  const context = vm.createContext(createInjectSandbox({ cssVars, platform: 'darwin' }));
  vm.runInContext(domSource, context);
  vm.runInContext(injectSource, context);
  vm.runInContext(injectSource, context);
  const host = context.document.getElementById('dshd-shell-controls');
  assert.equal(host.querySelectorAll('button').length, 0);
  assert.equal(cssVars['--dshd-wco-controls'], '8px');
  assert.equal(context.document.querySelectorAll('#dshd-shell-controls').length, 1);
  assert.ok(context.document.getElementById('dshd-frame-ring'));
});

test('injected window controls dispatch windowAction on pointerdown', () => {
  const actions = [];
  const context = vm.createContext(createInjectSandbox({
    shell: {
      windowAction(act) {
        actions.push(act);
      },
    },
  }));
  vm.runInContext(domSource, context);
  vm.runInContext(injectSource, context);
  const host = context.document.getElementById('dshd-shell-controls');
  assert.ok(host);
  const close = host.querySelector('[data-act="close"]');
  assert.ok(close);
  host.emit('pointerdown', {
    type: 'pointerdown',
    button: 0,
    target: close,
    preventDefault() {},
    stopPropagation() {},
  });
  assert.deepEqual(actions, ['close']);
});

test('healer observes shallow container childList, heals all 4 nodes, ignores deep mutations, and rebinds on body replacement', () => {
  const sandbox = createInjectSandbox();
  const context = vm.createContext(sandbox);
  vm.runInContext(domSource, context);
  vm.runInContext(injectSource, context);

  const { observers, flushMutations, runTimers } = sandbox.__test;
  assert.equal(observers.length, 1);
  const observer = observers[0];
  assert.deepEqual(
    observer.observed.map((entry) => entry.target),
    [context.document.documentElement, context.document.head, context.document.body],
  );
  for (const entry of observer.observed) {
    assert.deepEqual({ ...entry.opts }, { childList: true });
    assert.equal('subtree' in entry.opts, false);
    assert.equal('attributes' in entry.opts, false);
  }

  flushMutations();
  const appRoot = context.document.createElement('div');
  appRoot.id = 'app-root';
  context.document.body.appendChild(appRoot);
  flushMutations();
  const callsBeforeDeepMutations = observer.callbackCalls;
  for (let i = 0; i < 20; i += 1) {
    const chunk = context.document.createElement('span');
    appRoot.appendChild(chunk);
    chunk.appendChild(context.document.createElement('em'));
  }
  flushMutations();
  assert.equal(observer.callbackCalls, callsBeforeDeepMutations, 'deep app mutations must not wake the healer');

  const injectedIds = [
    'dshd-shell-integrated-chrome',
    'dshd-shell-controls',
    'dshd-frame-canvas',
    'dshd-frame-ring',
  ];
  for (const id of injectedIds) {
    const existing = context.document.getElementById(id);
    assert.ok(existing, `expected ${id} before removal`);
    const callsBeforeRemoval = observer.callbackCalls;
    existing.remove();
    assert.equal(context.document.getElementById(id), null);
    flushMutations();
    assert.equal(observer.callbackCalls, callsBeforeRemoval + 1, `removing ${id} must wake the healer`);
    runTimers();
    assert.ok(context.document.getElementById(id), `expected ${id} to regrow`);
    flushMutations();
  }

  const oldBody = context.document.body;
  const newBody = context.document.createElement('body');
  const disconnectsBeforeSwap = observer.disconnectCalls;
  oldBody.remove();
  context.document.documentElement.appendChild(newBody);
  context.document.body = newBody;
  flushMutations();

  assert.equal(observer.disconnectCalls, disconnectsBeforeSwap + 1, 'body swap must disconnect and rebind');
  assert.deepEqual(
    observer.observed.map((entry) => entry.target),
    [context.document.documentElement, context.document.head, newBody],
  );
  for (const entry of observer.observed) {
    assert.deepEqual({ ...entry.opts }, { childList: true });
    assert.equal('subtree' in entry.opts, false);
    assert.equal('attributes' in entry.opts, false);
  }

  runTimers();
  flushMutations();
  for (const id of ['dshd-shell-controls', 'dshd-frame-canvas', 'dshd-frame-ring']) {
    const regrown = context.document.getElementById(id);
    assert.ok(regrown, `expected ${id} after body swap`);
    assert.equal(regrown.parentElement, newBody);
  }

  const callsBeforePostSwapRemoval = observer.callbackCalls;
  context.document.getElementById('dshd-frame-ring').remove();
  flushMutations();
  assert.equal(observer.callbackCalls, callsBeforePostSwapRemoval + 1, 'new body must be actively observed');
  runTimers();
  assert.equal(context.document.getElementById('dshd-frame-ring')?.parentElement, newBody);
  flushMutations();

  const newAppRoot = context.document.createElement('div');
  newBody.appendChild(newAppRoot);
  flushMutations();
  const callsBeforePostSwapDeep = observer.callbackCalls;
  newAppRoot.appendChild(context.document.createElement('span'));
  flushMutations();
  assert.equal(observer.callbackCalls, callsBeforePostSwapDeep, 'deep mutations in swapped body must stay silent');
});

function createInjectSandbox(options = {}) {
  const cssVars = options.cssVars ?? {};
  class HTMLElement {}
  const observers = [];
  const timers = new Map();
  let nextTimerId = 1;

  function matches(node, selector) {
    const trimmed = String(selector || '').trim();
    if (trimmed.includes(',')) {
      return trimmed.split(',').some((part) => matches(node, part.trim()));
    }
    if (!trimmed) {
      return false;
    }
    if (trimmed.startsWith('#')) {
      return node.id === trimmed.slice(1);
    }
    if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
      const inner = trimmed.slice(1, -1);
      const equals = inner.match(/^(.*?)=['"]?(.*?)['"]?$/);
      if (equals) {
        return node.getAttribute(equals[1]) === equals[2];
      }
      return node.hasAttribute(inner);
    }
    return node.tagName === trimmed.toUpperCase();
  }

  function descendants(root) {
    const out = [];
    const walk = (node) => {
      for (const child of node.children) {
        out.push(child);
        walk(child);
      }
    };
    walk(root);
    return out;
  }

  function containsNode(ancestor, target) {
    let cursor = target;
    while (cursor) {
      if (cursor === ancestor) {
        return true;
      }
      cursor = cursor.parentElement;
    }
    return false;
  }

  function notifyChildList(parent) {
    for (const observer of observers) {
      for (const entry of observer.observed) {
        if (!entry.opts?.childList) {
          continue;
        }
        if (entry.target === parent || (entry.opts.subtree && containsNode(entry.target, parent))) {
          observer.pending = true;
          break;
        }
      }
    }
  }

  class FakeMutationObserver {
    constructor(callback) {
      this.callback = callback;
      this.observed = [];
      this.disconnectCalls = 0;
      this.callbackCalls = 0;
      this.pending = false;
      observers.push(this);
    }
    observe(target, opts) {
      this.observed.push({ target, opts });
    }
    disconnect() {
      this.observed = [];
      this.pending = false;
      this.disconnectCalls += 1;
    }
  }

  function flushMutations() {
    for (const observer of observers) {
      if (observer.pending) {
        observer.pending = false;
        observer.callbackCalls += 1;
        observer.callback([], observer);
      }
    }
  }

  function runTimers() {
    for (const [id, fn] of [...timers.entries()]) {
      timers.delete(id);
      fn();
    }
  }

  function makeElement(tag) {
    const attrs = new Map();
    const listeners = new Map();
    const node = Object.assign(Object.create(HTMLElement.prototype), {
      tagName: String(tag || 'DIV').toUpperCase(),
      _id: '',
      className: '',
      textContent: '',
      innerHTML: '',
      parentElement: null,
      children: [],
      dataset: {},
      style: {
        setProperty(name, value) {
          cssVars[name] = value;
        },
        right: '',
        gap: '',
        height: '',
        padding: '',
        top: '',
        left: '',
        width: '',
      },
      appendChild(child) {
        if (child.parentElement && child.parentElement !== node && typeof child.parentElement.removeChild === 'function') {
          child.parentElement.removeChild(child);
        }
        child.parentElement = node;
        if (!node.children.includes(child)) {
          node.children.push(child);
        }
        notifyChildList(node);
        return child;
      },
      removeChild(child) {
        const idx = node.children.indexOf(child);
        if (idx !== -1) {
          node.children.splice(idx, 1);
          child.parentElement = null;
          notifyChildList(node);
        }
        return child;
      },
      remove() {
        if (node.parentElement && typeof node.parentElement.removeChild === 'function') {
          node.parentElement.removeChild(node);
        }
      },
      replaceChildren(...kids) {
        for (const child of node.children) {
          child.parentElement = null;
        }
        node.children = [];
        for (const child of kids) {
          node.appendChild(child);
        }
      },
      addEventListener(type, handler) {
        const list = listeners.get(type) || [];
        list.push(handler);
        listeners.set(type, list);
      },
      emit(type, event) {
        for (const handler of listeners.get(type) || []) {
          handler(event);
        }
      },
      setAttribute(name, value) {
        const next = value == null ? '' : String(value);
        attrs.set(name, next);
        if (name === 'id') {
          node.id = next;
        }
        if (name.startsWith('data-')) {
          node.dataset[name.slice(5).replace(/-([a-z])/g, (_m, c) => c.toUpperCase())] = next;
        }
      },
      removeAttribute(name) {
        attrs.delete(name);
      },
      getAttribute(name) {
        if (name === 'id') {
          return node.id || null;
        }
        return attrs.has(name) ? attrs.get(name) : null;
      },
      hasAttribute(name) {
        if (name === 'id') {
          return Boolean(node.id);
        }
        return attrs.has(name);
      },
      querySelector(selector) {
        return descendants(node).find((child) => matches(child, selector)) || null;
      },
      querySelectorAll(selector) {
        return descendants(node).filter((child) => matches(child, selector));
      },
      closest(selector) {
        let cursor = node;
        while (cursor) {
          if (matches(cursor, selector)) {
            return cursor;
          }
          cursor = cursor.parentElement;
        }
        return null;
      },
      getContext() {
        return { fillStyle: '#ffffff' };
      },
    });
    Object.defineProperty(node, 'id', {
      get() {
        return node._id;
      },
      set(value) {
        node._id = String(value || '');
      },
    });
    Object.defineProperty(node, 'innerHTML', {
      get() {
        return node._innerHTML || '';
      },
      set(value) {
        node._innerHTML = String(value || '');
        node.children = [];
        for (const match of node._innerHTML.matchAll(/<button\b([^>]*)>/gi)) {
          const button = makeElement('button');
          const act = /data-act="([^"]+)"/.exec(match[1] || '');
          if (act) {
            button.setAttribute('data-act', act[1]);
            button.dataset.act = act[1];
          }
          node.appendChild(button);
        }
      },
    });
    return node;
  }

  const html = makeElement('html');
  html.dataset.platform = options.platform || 'win32';
  const head = options.head === null ? null : makeElement('head');
  if (head) {
    html.appendChild(head);
  }
  const body = options.body === null ? null : makeElement('body');
  if (body) {
    html.appendChild(body);
  }

  const document = {
    documentElement: html,
    head,
    body,
    getElementById(id) {
      return [html, ...descendants(html)].find((node) => node.id === id) || null;
    },
    createElement(tag) {
      return makeElement(tag);
    },
    createElementNS(_ns, tag) {
      return makeElement(tag);
    },
    createTextNode(text) {
      return {
        tagName: '#text',
        textContent: String(text),
        children: [],
        parentElement: null,
        getAttribute: () => null,
        hasAttribute: () => false,
      };
    },
    querySelector(selector) {
      return [html, ...descendants(html)].find((node) => matches(node, selector)) || null;
    },
    querySelectorAll(selector) {
      return [html, ...descendants(html)].filter((node) => matches(node, selector));
    },
  };

  const window = {
    __dshShellChromeBound: false,
    __dshShellMaximized: false,
    innerWidth: 1280,
    shell: options.shell || null,
    addEventListener() {},
    clearTimeout(id) {
      timers.delete(id);
    },
    setTimeout(fn) {
      const id = nextTimerId++;
      timers.set(id, fn);
      return id;
    },
  };

  return {
    document,
    window,
    HTMLElement,
    MutationObserver: FakeMutationObserver,
    getComputedStyle() {
      return { backgroundColor: 'rgb(255, 255, 255)' };
    },
    __test: {
      observers,
      flushMutations,
      runTimers,
    },
  };
}
