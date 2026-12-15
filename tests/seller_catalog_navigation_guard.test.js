import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

function createFakeElement(tag = 'div', id = '') {
  const classes = new Set();
  const attrs = new Map();
  const childrenBySelector = new Map();
  return {
    tagName: tag.toUpperCase(),
    id,
    innerHTML: '',
    textContent: '',
    value: '',
    style: {},
    dataset: {},
    classList: {
      add: (c) => classes.add(c),
      remove: (c) => classes.delete(c),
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
    setAttribute: (k, v) => attrs.set(k, String(v)),
    getAttribute: (k) => attrs.get(k) ?? null,
    contains: () => false,
    focus: () => {},
    querySelector: (sel) => childrenBySelector.get(sel) || null,
    querySelectorAll: () => [],
    addEventListener: () => {},
    _setChild: (sel, el) => childrenBySelector.set(sel, el)
  };
}

function loadSellerNavSandbox({ fetchImpl } = {}) {
  const elements = new Map([
    ['sellerCatalogRoot', createFakeElement('div', 'sellerCatalogRoot')],
    ['sellerProducts', createFakeElement('div', 'sellerProducts')],
    ['roleLoginForm', createFakeElement('form', 'roleLoginForm')]
  ]);

  const scrollBackBtn = createFakeElement('button', 'sellerScrollBackBtn');
  const scrollBackLabel = createFakeElement('span');
  scrollBackBtn._setChild('.seller-scroll-back-label', scrollBackLabel);

  const windowListeners = new Map();
  const documentListeners = new Map();
  const scrollCalls = [];

  const body = createFakeElement('body');
  body.dataset.role = 'Vendedor Externo';
  body.insertAdjacentHTML = (_pos, html) => {
    if (String(html || '').includes('id="sellerScrollBackBtn"')) {
      elements.set('sellerScrollBackBtn', scrollBackBtn);
    }
  };

  const document = {
    body,
    activeElement: body,
    documentElement: { scrollTop: 0 },
    getElementById: (id) => elements.get(id) || null,
    querySelector: (sel) => {
      if (sel.startsWith('#')) return elements.get(sel.slice(1)) || null;
      if (sel.includes('sellerFilterAll')) return elements.get('sellerCatSearchAll') || null;
      return null;
    },
    querySelectorAll: () => [],
    addEventListener: (ev, fn) => {
      if (!documentListeners.has(ev)) documentListeners.set(ev, []);
      documentListeners.get(ev).push(fn);
    },
    removeEventListener: (ev, fn) => {
      const list = documentListeners.get(ev);
      if (list) documentListeners.set(ev, list.filter(f => f !== fn));
    }
  };

  const sandbox = {
    window: null,
    document,
    navigator: { onLine: true },
    location: { origin: 'http://localhost:3000', search: '', pathname: '/vendedor.html' },
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    indexedDB: { open: () => ({}) },
    fetch: fetchImpl || (async () => ({ ok: true, json: async () => ({ items: [] }) })),
    EventSource: function () {},
    setTimeout,
    clearTimeout,
    requestAnimationFrame: (fn) => fn(),
    scrollY: 0,
    scrollTo: (opts) => scrollCalls.push(opts),
    addEventListener: (ev, fn) => {
      if (!windowListeners.has(ev)) windowListeners.set(ev, []);
      windowListeners.get(ev).push(fn);
    },
    removeEventListener: (ev, fn) => {
      const list = windowListeners.get(ev);
      if (list) windowListeners.set(ev, list.filter(f => f !== fn));
    },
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
    confirm: () => true,
    me: { id: 'vend-1', nome: 'Vendedor Teste', role: 'seller' }
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;

  const roleCode = fs.readFileSync(path.resolve(process.cwd(), 'public/role.js'), 'utf8');
  vm.runInNewContext(roleCode, sandbox, { filename: 'public/role.js' });

  return { sandbox, elements, scrollBackBtn, scrollBackLabel, scrollCalls, windowListeners, documentListeners };
}

describe('Blindagem de navegacao, rolagem e busca do catalogo do vendedor', () => {
  test('handleSellerScrollFloatingBack no nivel CATEGORIES rola para o topo sem chamar seller() e exibe rotulo Topo', () => {
    const { sandbox, scrollBackBtn, scrollBackLabel, scrollCalls } = loadSellerNavSandbox();
    let sellerCalled = 0;
    sandbox.seller = () => { sellerCalled += 1; };
    sandbox._sellerBackNavLevel = 'CATEGORIES';

    sandbox.initSellerScrollFloatingBack();
    expect(scrollBackLabel.textContent).toBe('↑ Topo');
    expect(scrollBackBtn.getAttribute('aria-label')).toBe('Voltar ao topo');

    sandbox.handleSellerScrollFloatingBack();

    expect(sellerCalled).toBe(0);
    expect(scrollCalls).toEqual([{ top: 0, behavior: 'smooth' }]);
  });

  test('handleSellerScrollFloatingBack nos niveis SUBCATEGORIES e PRODUCTS_SUB retorna ao nivel pai sem chamar seller()', () => {
    const { sandbox, scrollBackLabel } = loadSellerNavSandbox();
    let sellerCalled = 0;
    const navCalls = [];
    sandbox.seller = () => { sellerCalled += 1; };
    sandbox.sellerShowCategories = () => {
      navCalls.push('CATEGORIES');
      sandbox._sellerBackNavLevel = 'CATEGORIES';
    };
    sandbox.sellerShowSubcategories = (catId) => {
      navCalls.push(`SUBCATEGORIES:${catId}`);
      sandbox._sellerBackNavLevel = 'SUBCATEGORIES';
    };

    sandbox._sellerBackNavLevel = 'PRODUCTS_SUB';
    sandbox.sellerCurrentCatId = 'cat-bebidas';
    sandbox.initSellerScrollFloatingBack();
    expect(scrollBackLabel.textContent).toBe('← Voltar às Subcategorias');
    sandbox.handleSellerScrollFloatingBack();
    expect(navCalls).toEqual(['SUBCATEGORIES:cat-bebidas']);

    sandbox.initSellerScrollFloatingBack();
    expect(scrollBackLabel.textContent).toBe('← Voltar às Categorias');
    sandbox.handleSellerScrollFloatingBack();
    expect(navCalls).toEqual(['SUBCATEGORIES:cat-bebidas', 'CATEGORIES']);
    expect(sellerCalled).toBe(0);
  });

  test('initSellerScrollFloatingBack oculta o botao quando INPUT, TEXTAREA ou SELECT estao focados', () => {
    const { sandbox, scrollBackBtn, windowListeners, documentListeners } = loadSellerNavSandbox();
    sandbox._sellerBackNavLevel = 'CATEGORIES';
    sandbox.scrollY = 320;
    sandbox.initSellerScrollFloatingBack();
    expect(scrollBackBtn.classList.contains('visible')).toBe(true);

    for (const tag of ['INPUT', 'TEXTAREA', 'SELECT']) {
      sandbox.document.activeElement = createFakeElement(tag);
      for (const fn of (documentListeners.get('focusin') || [])) fn();
      expect(scrollBackBtn.classList.contains('visible')).toBe(false);

      for (const fn of (windowListeners.get('scroll') || [])) fn();
      expect(scrollBackBtn.classList.contains('visible')).toBe(false);
    }

    sandbox.document.activeElement = sandbox.document.body;
    for (const fn of (documentListeners.get('focusout') || [])) fn();
    expect(scrollBackBtn.classList.contains('visible')).toBe(true);
  });

  test('sellerFilterAll e sellerFilterSub aplicam debounce ao digitar e executam imediato ao limpar', async () => {
    const { sandbox, elements } = loadSellerNavSandbox();
    const productsEl = elements.get('sellerProducts');
    sandbox.sellerCatalogMode = 'DEMO';
    sandbox.sellerCatalogItems = [
      { id: 'p1', nome: 'Coca Cola 2L', categoria_id: 'c1', subcategoria_id: 's1', preco_base: 10 },
      { id: 'p2', nome: 'Guarana 2L', categoria_id: 'c1', subcategoria_id: 's1', preco_base: 8 }
    ];

    const searchAll = createFakeElement('input', 'sellerCatSearchAll');
    elements.set('sellerCatSearchAll', searchAll);
    searchAll.value = 'coca';
    sandbox.sellerFilterAll(searchAll);

    // Ainda nao renderizou antes dos 140ms do debounce
    expect(productsEl.innerHTML).toBe('');

    await new Promise(r => setTimeout(r, 170));
    expect(productsEl.innerHTML).toContain('Coca Cola 2L');
    expect(productsEl.innerHTML).not.toContain('Guarana 2L');

    // Ao limpar o campo (q === ''), executa imediatamente sem debounce
    searchAll.value = '';
    sandbox.sellerFilterAll(searchAll);
    expect(productsEl.innerHTML).toContain('Coca Cola 2L');
    expect(productsEl.innerHTML).toContain('Guarana 2L');

    // Debounce tambem em sellerFilterSub
    const subSearch = createFakeElement('input', 'sellerSubSearch');
    elements.set('sellerSubSearch', subSearch);
    sandbox.sellerCurrentCatId = 'c1';
    sandbox.sellerCurrentSubId = 's1';
    subSearch.value = 'guarana';
    sandbox.sellerFilterSub();
    expect(productsEl.innerHTML).toContain('Coca Cola 2L');

    await new Promise(r => setTimeout(r, 170));
    expect(productsEl.innerHTML).toContain('Guarana 2L');
    expect(productsEl.innerHTML).not.toContain('Coca Cola 2L');
  });

  test('roleRealtimeRefresh em modo DEMO preserva filtro ativo em #sellerCatSearchAll e #sellerSubSearch', async () => {
    const freshProducts = [
      { id: 'p1', nome: 'Cerveja Pilsen', categoria_id: 'c1', subcategoria_id: 's1', preco_base: 5 },
      { id: 'p2', nome: 'Suco Laranja', categoria_id: 'c1', subcategoria_id: 's1', preco_base: 7 }
    ];
    const { sandbox, elements } = loadSellerNavSandbox({
      fetchImpl: async (url) => {
        if (String(url).startsWith('/api/products')) return { ok: true, json: async () => ({ items: freshProducts }) };
        if (String(url).startsWith('/api/seller/stock')) return { ok: true, json: async () => ({ items: [] }) };
        return { ok: true, json: async () => ({}) };
      }
    });
    sandbox.api = async (url) => {
      if (String(url).startsWith('/api/products')) return { items: freshProducts };
      if (String(url).startsWith('/api/seller/stock')) return { items: [] };
      return {};
    };
    sandbox.sellerCatalogMode = 'DEMO';
    sandbox.sellerCurrentCatId = '';
    sandbox.sellerCurrentSubId = '';

    const searchAll = createFakeElement('input', 'sellerCatSearchAll');
    searchAll.value = 'suco';
    elements.set('sellerCatSearchAll', searchAll);

    await sandbox.roleRealtimeRefresh('products_changed');
    await new Promise(r => setTimeout(r, 170));
    const htmlAll = elements.get('sellerProducts').innerHTML;
    expect(htmlAll).toContain('Suco Laranja');
    expect(htmlAll).not.toContain('Cerveja Pilsen');

    // Agora no subnivel com #sellerSubSearch preenchido
    const subSearch = createFakeElement('input', 'sellerSubSearch');
    subSearch.value = 'cerveja';
    elements.set('sellerSubSearch', subSearch);
    sandbox.sellerCurrentCatId = 'c1';
    sandbox.sellerCurrentSubId = 's1';

    await sandbox.roleRealtimeRefresh('stock_changed');
    await new Promise(r => setTimeout(r, 170));
    const htmlSub = elements.get('sellerProducts').innerHTML;
    expect(htmlSub).toContain('Cerveja Pilsen');
    expect(htmlSub).not.toContain('Suco Laranja');
  });

  test('productThumbHtml inclui decoding="async" na tag img', () => {
    const { sandbox } = loadSellerNavSandbox();
    const html = sandbox.productThumbHtml({ nome: 'Agua 500ml', foto_url: '/media/agua.png' }, 'MARCA');
    expect(html).toContain('loading="lazy"');
    expect(html).toContain('decoding="async"');
  });
});
