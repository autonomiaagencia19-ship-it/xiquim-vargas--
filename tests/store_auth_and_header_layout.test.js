import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

function createMiniDom() {
  function parseAttrs(raw) {
    const attrs = new Map();
    const re = /([a-zA-Z0-9_-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
    let m;
    while ((m = re.exec(raw)) !== null) {
      const key = m[1].toLowerCase();
      const val = m[2] ?? m[3] ?? m[4] ?? '';
      attrs.set(key, val);
    }
    return attrs;
  }

  function makeNode(tagName, attrs = new Map(), parent = null) {
    const classes = new Set(String(attrs.get('class') || '').split(/\s+/).filter(Boolean));
    const listeners = new Map();
    let _innerHTML = '';
    const node = {
      tagName: tagName.toUpperCase(),
      id: attrs.get('id') || '',
      attrs,
      children: [],
      parentNode: parent,
      style: {},
      dataset: {},
      hidden: false,
      textContent: '',
      value: '',
      get className() {
        return [...classes].join(' ');
      },
      set className(val) {
        classes.clear();
        String(val || '').split(/\s+/).filter(Boolean).forEach(c => classes.add(c));
      },
      classList: {
        add: (...cs) => cs.forEach(c => classes.add(c)),
        remove: (...cs) => cs.forEach(c => classes.delete(c)),
        toggle: (c, force) => {
          if (force === undefined) {
            if (classes.has(c)) classes.delete(c);
            else classes.add(c);
          } else if (force) {
            classes.add(c);
          } else {
            classes.delete(c);
          }
        },
        contains: (c) => classes.has(c)
      },
      getAttribute: (k) => attrs.get(String(k).toLowerCase()) ?? null,
      setAttribute: (k, v) => attrs.set(String(k).toLowerCase(), String(v)),
      addEventListener: (ev, fn) => {
        if (!listeners.has(ev)) listeners.set(ev, []);
        listeners.get(ev).push(fn);
      },
      get innerHTML() {
        return _innerHTML;
      },
      set innerHTML(html) {
        _innerHTML = String(html || '');
        node.children = parseHtmlIntoChildren(_innerHTML, node);
      },
      querySelector: (sel) => queryAll(node, sel)[0] || null,
      querySelectorAll: (sel) => queryAll(node, sel)
    };
    return node;
  }

  const VOID_TAGS = new Set(['img', 'input', 'br', 'hr', 'meta', 'link']);

  function parseHtmlIntoChildren(html, root) {
    const roots = [];
    const stack = [root];
    const tokenRe = /<(\/)?([a-zA-Z0-9-]+)([^>]*)>|([^<]+)/g;
    let match;
    while ((match = tokenRe.exec(html)) !== null) {
      if (match[4] !== undefined) {
        const text = match[4];
        const current = stack[stack.length - 1];
        if (current && current !== root) {
          current.textContent += text;
        }
        continue;
      }
      const isClose = Boolean(match[1]);
      const tag = match[2].toLowerCase();
      const rawAttrs = match[3] || '';
      if (isClose) {
        for (let i = stack.length - 1; i >= 1; i--) {
          if (stack[i].tagName.toLowerCase() === tag) {
            stack.length = i;
            break;
          }
        }
        continue;
      }
      const parent = stack[stack.length - 1];
      const el = makeNode(tag, parseAttrs(rawAttrs), parent);
      if (parent === root) roots.push(el);
      else parent.children.push(el);
      if (!VOID_TAGS.has(tag) && !rawAttrs.trim().endsWith('/')) {
        stack.push(el);
      }
    }
    return roots;
  }

  function matchesSimpleSelector(el, part) {
    const tokens = part.match(/(#[a-zA-Z0-9_-]+|\.[a-zA-Z0-9_-]+|\[[^\]]+\]|[a-zA-Z0-9_-]+)/g) || [];
    if (!tokens.length) return false;
    return tokens.every(tok => {
      if (tok.startsWith('#')) return el.id === tok.slice(1);
      if (tok.startsWith('.')) return el.classList.contains(tok.slice(1));
      if (tok.startsWith('[')) {
        const m = /^\[([^=\]]+)(?:=["']?([^"'\]]*)["']?)?\]$/.exec(tok);
        if (!m) return false;
        const val = el.getAttribute(m[1]);
        if (m[2] === undefined) return val !== null;
        return val === m[2];
      }
      return el.tagName.toLowerCase() === tok.toLowerCase();
    });
  }

  function matchesSelectorChain(el, chain) {
    const parts = chain.trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return false;
    if (!matchesSimpleSelector(el, parts[parts.length - 1])) return false;
    let cur = el.parentNode;
    for (let i = parts.length - 2; i >= 0; i--) {
      while (cur && !matchesSimpleSelector(cur, parts[i])) {
        cur = cur.parentNode;
      }
      if (!cur) return false;
      cur = cur.parentNode;
    }
    return true;
  }

  function walk(node, cb) {
    for (const child of node.children) {
      cb(child);
      walk(child, cb);
    }
  }

  function queryAll(root, selector) {
    const chains = String(selector || '').split(',').map(s => s.trim()).filter(Boolean);
    const out = [];
    walk(root, el => {
      if (chains.some(chain => matchesSelectorChain(el, chain))) {
        out.push(el);
      }
    });
    return out;
  }

  const body = makeNode('body');
  body.dataset.role = '';

  const document = {
    body,
    documentElement: { scrollTop: 0 },
    getElementById: (id) => body.querySelector(`#${id}`),
    querySelector: (sel) => body.querySelector(sel),
    querySelectorAll: (sel) => body.querySelectorAll(sel),
    addEventListener: () => {},
    removeEventListener: () => {}
  };

  return { document, body };
}

function loadStoreRoleSandbox() {
  const { document, body } = createMiniDom();
  const activeTimers = new Set();

  const sandbox = {
    window: null,
    document,
    navigator: { onLine: true },
    location: { origin: 'http://localhost:3000', search: '', pathname: '/loja.html', protocol: 'http:' },
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {}, clear: () => {}, length: 0, key: () => null },
    sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    indexedDB: {
      open: () => {
        const req = { error: new Error('no-idb') };
        queueMicrotask(() => req.onerror && req.onerror());
        return req;
      }
    },
    fetch: async (url) => {
      const headers = { get: (k) => (String(k).toLowerCase() === 'content-type' ? 'application/json' : null) };
      if (String(url).includes('/api/city-bairros')) {
        return { ok: true, headers, json: async () => ({ items: ['Centro', 'Vila Isa'] }) };
      }
      return { ok: true, headers, json: async () => ({}) };
    },
    EventSource: function () {},
    setTimeout: (fn, ms, ...args) => {
      const id = setTimeout(() => {
        activeTimers.delete(id);
        fn(...args);
      }, ms);
      activeTimers.add(id);
      return id;
    },
    clearTimeout: (id) => {
      activeTimers.delete(id);
      clearTimeout(id);
    },
    requestAnimationFrame: (fn) => fn(),
    addEventListener: () => {},
    removeEventListener: () => {},
    console,
    Date,
    Math,
    JSON,
    URLSearchParams,
    TextEncoder,
    TextDecoder,
    btoa: (str) => Buffer.from(str, 'binary').toString('base64'),
    atob: (b64) => Buffer.from(b64, 'base64').toString('binary'),
    alert: () => {},
    confirm: () => true
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;

  const roleCode = fs.readFileSync(path.resolve(process.cwd(), 'public/role.js'), 'utf8');
  vm.runInNewContext(roleCode, sandbox, { filename: 'public/role.js' });
  body.dataset.role = 'Loja Online';

  return {
    sandbox,
    document,
    body,
    cleanup: () => {
      for (const id of activeTimers) clearTimeout(id);
      activeTimers.clear();
    }
  };
}

const flushAsync = () => new Promise(resolve => setTimeout(resolve, 25));

describe('Loja Online: empilhamento de botoes Login/Cadastro e layout responsivo do cabecalho', () => {
  test('openStoreAuthScreen("login") renderiza .actions.store-auth-switch verticalmente com #btnStoreAuthLogin em 1o e #btnStoreAuthRegister em 2o e apenas 1 botao "Fazer Login"', async () => {
    const { sandbox, document, cleanup } = loadStoreRoleSandbox();
    try {
      sandbox.openStoreAuthScreen('login');
      await flushAsync();

      const switchContainer = document.querySelector('.actions.store-auth-switch');
      expect(switchContainer).not.toBeNull();

      const switchButtons = switchContainer.querySelectorAll('button');
      expect(switchButtons.length).toBe(2);
      expect(switchButtons[0].id).toBe('btnStoreAuthLogin');
      expect(switchButtons[0].textContent.trim()).toBe('Fazer Login');
      expect(switchButtons[0].classList.contains('primary')).toBe(true);

      expect(switchButtons[1].id).toBe('btnStoreAuthRegister');
      expect(switchButtons[1].textContent.trim()).toBe('Cadastre-se');
      expect(switchButtons[1].classList.contains('primary')).toBe(false);
      expect(switchButtons[1].getAttribute('style')).toBeNull();

      const loginForm = document.querySelector('#roleLoginForm');
      expect(loginForm).not.toBeNull();
      const submitBtn = loginForm.querySelector('button.primary[type="submit"]');
      expect(submitBtn).not.toBeNull();
      expect(submitBtn.textContent.trim()).toBe('Entrar na Loja');

      const allButtons = document.querySelectorAll('button');
      const fazerLoginButtons = allButtons.filter(b => b.textContent.trim() === 'Fazer Login');
      expect(fazerLoginButtons).toHaveLength(1);
      expect(fazerLoginButtons[0].id).toBe('btnStoreAuthLogin');
    } finally {
      cleanup();
    }
  });

  test('openStoreAuthScreen("register") mantem #btnStoreAuthLogin como 1o botao e #btnStoreAuthRegister ativo como 2o botao com apenas 1 botao "Fazer Login"', async () => {
    const { sandbox, document, cleanup } = loadStoreRoleSandbox();
    try {
      sandbox.openStoreAuthScreen('register');
      await flushAsync();

      const switchContainer = document.querySelector('.actions.store-auth-switch');
      expect(switchContainer).not.toBeNull();

      const switchButtons = switchContainer.querySelectorAll('button');
      expect(switchButtons.length).toBe(2);
      expect(switchButtons[0].id).toBe('btnStoreAuthLogin');
      expect(switchButtons[0].textContent.trim()).toBe('Fazer Login');
      expect(switchButtons[0].classList.contains('primary')).toBe(false);

      expect(switchButtons[1].id).toBe('btnStoreAuthRegister');
      expect(switchButtons[1].textContent.trim()).toBe('Cadastre-se');
      expect(switchButtons[1].classList.contains('primary')).toBe(true);
      expect(switchButtons[1].getAttribute('style')).toBeNull();

      const registerForm = document.querySelector('#storeRegisterForm');
      expect(registerForm).not.toBeNull();
      expect(registerForm.querySelector('button.primary[type="submit"]')).not.toBeNull();

      const allButtons = document.querySelectorAll('button');
      const fazerLoginButtons = allButtons.filter(b => b.textContent.trim() === 'Fazer Login');
      expect(fazerLoginButtons).toHaveLength(1);
      expect(fazerLoginButtons[0].id).toBe('btnStoreAuthLogin');
    } finally {
      cleanup();
    }
  });

  test('public/styles.css define .store-auth-switch em coluna e .store-links com flex-wrap e max-width: 100%', () => {
    const css = fs.readFileSync(path.resolve(process.cwd(), 'public/styles.css'), 'utf8');

    const switchMatch = css.match(/\.loginbox\s+\.actions\.store-auth-switch\s*\{([^}]*)\}/);
    expect(switchMatch).not.toBeNull();
    expect(switchMatch[1]).toMatch(/display:\s*flex\s*!important/);
    expect(switchMatch[1]).toMatch(/flex-direction:\s*column\s*!important/);

    const storeLinksMatch = css.match(/\.store-links\s*\{([^}]*flex-wrap:[^}]*)\}/);
    expect(storeLinksMatch).not.toBeNull();
    expect(storeLinksMatch[1]).toMatch(/flex-wrap:\s*wrap\s*!important/);
    expect(storeLinksMatch[1]).toMatch(/max-width:\s*100%\s*!important/);

    const storeHeaderMatch = css.match(/\.store-header\s*\{([^}]*flex-wrap:\s*wrap[^}]*)\}/);
    expect(storeHeaderMatch).not.toBeNull();
    expect(storeHeaderMatch[1]).toMatch(/max-width:\s*100%\s*!important/);
  });
});
