import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import request from 'supertest';
import { server } from '../server.js';
import { db } from '../src/db.js';
import { hashPassword } from '../src/auth.js';

function createMockIndexedDB() {
  const dbs = new Map();
  function getDb(name) {
    if (!dbs.has(name)) dbs.set(name, { kv: new Map(), queue: new Map() });
    const stores = dbs.get(name);
    return {
      objectStoreNames: { contains: (s) => s === 'kv' || s === 'queue' },
      createObjectStore: () => {},
      transaction: (storeName) => {
        const map = stores[storeName];
        const tx = {
          oncomplete: null,
          onerror: null,
          objectStore: () => ({
            put: (value, key) => {
              const k = storeName === 'queue' ? value.id : key;
              map.set(k, structuredClone(value));
              queueMicrotask(() => tx.oncomplete && tx.oncomplete());
              return {};
            },
            get: (key) => {
              const req = { result: undefined, onsuccess: null, onerror: null };
              queueMicrotask(() => {
                req.result = map.has(key) ? structuredClone(map.get(key)) : undefined;
                if (req.onsuccess) req.onsuccess();
              });
              return req;
            },
            getAll: () => {
              const req = { result: [], onsuccess: null, onerror: null };
              queueMicrotask(() => {
                req.result = [...map.values()].map(v => structuredClone(v));
                if (req.onsuccess) req.onsuccess();
              });
              return req;
            },
            delete: (key) => {
              map.delete(key);
              queueMicrotask(() => tx.oncomplete && tx.oncomplete());
              return {};
            }
          })
        };
        return tx;
      }
    };
  }
  return {
    open: (name) => {
      const req = { result: null, onupgradeneeded: null, onsuccess: null, onerror: null };
      queueMicrotask(() => {
        req.result = getDb(name);
        if (req.onupgradeneeded) req.onupgradeneeded();
        if (req.onsuccess) req.onsuccess();
      });
      return req;
    }
  };
}

function createFakeElement(tag = 'div', id = '') {
  return {
    tagName: tag.toUpperCase(),
    id,
    innerHTML: '',
    textContent: '',
    value: '',
    style: {},
    dataset: {},
    classList: { add: () => {}, remove: () => {}, toggle: () => {} },
    onsubmit: null,
    contains: () => false,
    focus: () => {},
    remove: () => {},
    querySelector: () => null,
    querySelectorAll: () => [],
    insertAdjacentHTML: () => {},
    addEventListener: () => {}
  };
}

function loadSellerSandbox({ fetchImpl, online = true } = {}) {
  const roleCode = fs.readFileSync(path.resolve(process.cwd(), 'public/role.js'), 'utf8');
  const storageMap = new Map();
  const elementsById = new Map();
  const toasts = [];
  const alerts = [];

  const body = createFakeElement('body');
  body.dataset.role = 'Vendedor Externo';
  body.appendChild = (el) => {
    if (el?.id) elementsById.set(el.id, el);
    return el;
  };
  body.insertAdjacentHTML = (_pos, html) => {
    const str = String(html || '');
    if (str.includes('id="sellerFloatingCartModal"')) {
      const modalEl = createFakeElement('div', 'sellerFloatingCartModal');
      modalEl.remove = () => elementsById.delete('sellerFloatingCartModal');
      elementsById.set('sellerFloatingCartModal', modalEl);
    }
  };

  let bodyHtml = '';
  Object.defineProperty(body, 'innerHTML', {
    get: () => bodyHtml,
    set: (val) => {
      bodyHtml = String(val || '');
      const ids = [
        'roleLoginForm', 'sellerOrderEditForm', 'sellerOrderItems', 'sellerOrderCatalog', 'sellerOrderSearch',
        'sellerCatalogRoot', 'sellerProducts', 'sellerCartItems', 'sellerCartCount', 'sellerOfflineStatusBadge',
        'sellerFloatingCartCount', 'sellerFloatingCartLabel', 'sellerDiscount', 'sellerDiscountType', 'sellerObs',
        'sellerCartSubtotal', 'sellerCartDiscountRow', 'sellerCartDiscountDisplay', 'sellerCartTotal'
      ];
      for (const id of ids) {
        if (bodyHtml.includes(`id="${id}"`)) {
          if (!elementsById.has(id)) elementsById.set(id, createFakeElement('div', id));
        } else {
          elementsById.delete(id);
        }
      }
      elementsById.delete('sellerFloatingCartModal');
    }
  });

  const document = {
    body,
    documentElement: { scrollTop: 0 },
    activeElement: null,
    hidden: false,
    createElement: (tag) => createFakeElement(tag),
    getElementById: (id) => elementsById.get(id) || null,
    querySelector: (sel) => {
      if (sel.startsWith('#')) return elementsById.get(sel.slice(1)) || null;
      if (sel.includes('.mobile-header')) {
        const m = bodyHtml.match(/<strong style="font-size:21px">([^<]+)<\/strong>/);
        return m ? { textContent: m[1] } : null;
      }
      return null;
    },
    querySelectorAll: () => [],
    addEventListener: () => {}
  };

  const navigator = { onLine: online, geolocation: null };
  const localStorage = {
    getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
    setItem: (k, v) => storageMap.set(k, String(v)),
    removeItem: (k) => storageMap.delete(k),
    clear: () => storageMap.clear(),
    get length() { return storageMap.size; },
    key: (i) => [...storageMap.keys()][i] ?? null
  };

  const timers = [];
  const fakeSetTimeout = (fn, ms) => {
    if (ms === 1200) return 0;
    const t = setTimeout(fn, Math.min(ms || 0, 10));
    timers.push(t);
    return t;
  };

  const sandbox = {
    console, Date, Math, JSON, Map, Set, Array, Object, Number, String, Boolean,
    RegExp, Error, TypeError, Promise, Intl, URL, TextEncoder, TextDecoder, Uint8Array,
    encodeURIComponent, decodeURIComponent,
    btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
    atob: (s) => Buffer.from(s, 'base64').toString('binary'),
    CSS: { escape: (s) => String(s) },
    crypto: { randomUUID: () => crypto.randomUUID() },
    localStorage,
    navigator,
    document,
    indexedDB: createMockIndexedDB(),
    FormData: class MockFormData {
      constructor(form) { this._entries = Object.entries(form?._values || {}); }
      [Symbol.iterator]() { return this._entries[Symbol.iterator](); }
    },
    HTMLFormElement: class {},
    alert: (m) => alerts.push(String(m)),
    confirm: () => true,
    prompt: () => 'Cancelado',
    fetch: fetchImpl || (async () => { throw new TypeError('Failed to fetch'); }),
    setTimeout: fakeSetTimeout,
    clearTimeout: (t) => clearTimeout(t),
    requestAnimationFrame: (fn) => fn(),
    addEventListener: () => {},
    removeEventListener: () => {},
    scrollTo: () => {},
    location: { protocol: 'http:', origin: 'http://localhost:3000' }
  };
  sandbox.window = sandbox;

  vm.createContext(sandbox);
  vm.runInContext(roleCode, sandbox, { filename: 'public/role.js' });

  const origToast = sandbox.toastRole;
  sandbox.toastRole = (msg, isError = false) => {
    toasts.push({ msg: String(msg), isError: Boolean(isError) });
    return origToast(msg, isError);
  };

  vm.runInContext(`
    token = 'test-seller-jwt';
    me = { id: 'seller-soldout-1', nome: 'Vendedor Teste', role: 'seller', email: 'vsold@local' };
    localStorage.setItem('xv_token', token);
    localStorage.setItem('xv_user', JSON.stringify(me));
  `, sandbox);

  return {
    sandbox,
    document,
    navigator,
    toasts,
    alerts,
    setFetch: (fn) => { sandbox.fetch = fn; },
    setOnline: (val) => { navigator.onLine = val; },
    cleanup: () => timers.forEach(t => clearTimeout(t))
  };
}

function makeJsonResponse(status, data) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (h) => (String(h).toLowerCase() === 'content-type' ? 'application/json' : null) },
    json: async () => data
  };
}

describe('Bloqueio definitivo de produtos esgotados e sem estoque no Vendedor', () => {
  let adminToken;
  let sellerToken;
  let productId;
  let ctx;

  beforeAll(async () => {
    const passHash = hashPassword('TestPass123!');
    db.prepare('INSERT OR IGNORE INTO usuarios (id, nome, email, senha_hash, role, ativo) VALUES (?, ?, ?, ?, ?, ?)').run(
      'soldout-admin-1', 'Admin SoldOut', 'soldout-admin@xiquim.local', passHash, 'admin', 1
    );
    db.prepare('INSERT OR IGNORE INTO usuarios (id, nome, email, senha_hash, role, ativo) VALUES (?, ?, ?, ?, ?, ?)').run(
      'soldout-seller-1', 'Seller SoldOut', 'soldout-seller@xiquim.local', passHash, 'seller', 1
    );

    adminToken = (await request(server).post('/api/auth/login').send({ email: 'soldout-admin@xiquim.local', password: 'TestPass123!' })).body.token;
    sellerToken = (await request(server).post('/api/auth/login').send({ email: 'soldout-seller@xiquim.local', password: 'TestPass123!' })).body.token;

    const prodRes = await request(server)
      .post('/api/products')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ nome: 'Produto Esgotado API Teste', preco_base: 30, unidade: 'UN' });
    expect(prodRes.status).toBe(201);
    productId = prodRes.body.item.id;

    await request(server)
      .post(`/api/stock/${productId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ delta: 50, tipo: 'ENTRADA' });
  });

  afterEach(() => {
    if (ctx) ctx.cleanup();
    ctx = null;
  });

  afterAll(() => {
    server.close();
  });

  test('GET /api/seller/stock retorna esgotado=1 quando marcado via POST /api/products/:id/sold-out', async () => {
    const markRes = await request(server)
      .post(`/api/products/${productId}/sold-out`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ esgotado: true });
    expect(markRes.status).toBe(200);
    expect(Number(markRes.body.item.esgotado)).toBe(1);

    const stockRes = await request(server)
      .get('/api/seller/stock')
      .set('Authorization', `Bearer ${sellerToken}`);
    expect(stockRes.status).toBe(200);
    const found = (stockRes.body.items || []).find(x => x.id === productId);
    expect(found).toBeDefined();
    expect(found.esgotado).toBe(1);

    const unmarkRes = await request(server)
      .post(`/api/products/${productId}/sold-out`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ esgotado: false });
    expect(unmarkRes.status).toBe(200);

    const stockRes2 = await request(server)
      .get('/api/seller/stock')
      .set('Authorization', `Bearer ${sellerToken}`);
    const found2 = (stockRes2.body.items || []).find(x => x.id === productId);
    expect(found2.esgotado).toBe(0);
  });

  test('helpers + sellerRender + addSellerNewOrderItem + changeSellerNewOrderQty bloqueiam esgotado=1 e estoque=0 sem fallback 99999', () => {
    ctx = loadSellerSandbox();
    const { sandbox } = ctx;

    const pSoldOut = { id: 'p-sold', nome: 'Cerveja Esgotada', preco_base: 10, esgotado: 1, quantidade_disponivel: 40 };
    const pZeroStock = { id: 'p-zero', nome: 'Suco Zerado', preco_base: 8, esgotado: 0, quantidade_disponivel: 0 };
    const pOk = { id: 'p-ok', nome: 'Água OK', preco_base: 4, esgotado: 0, quantidade_disponivel: 10 };

    expect(sandbox.getSellerAvailableStock(pZeroStock)).toBe(0);
    expect(sandbox.getSellerAvailableStock({ id: 'p-null', preco_base: 5 })).toBeNull();
    expect(sandbox.isSellerProductUnavailable(pSoldOut)).toBe(true);
    expect(sandbox.isSellerProductUnavailable(pZeroStock)).toBe(true);
    expect(sandbox.isSellerProductUnavailable(pOk)).toBe(false);

    sandbox.sellerProducts = [pSoldOut, pZeroStock, pOk];
    sandbox.sellerOrderItems = new Map();

    const prodContainer = { innerHTML: '' };
    ctx.document.body.innerHTML = '<div id="sellerProducts"></div>';
    ctx.document.getElementById('sellerProducts').innerHTML = '';
    const el = ctx.document.getElementById('sellerProducts');
    sandbox.sellerRender([pSoldOut, pZeroStock, pOk]);
    expect(el.innerHTML).toContain('ESGOTADO');
    expect(el.innerHTML).toContain('SEM ESTOQUE');
    expect(el.innerHTML).not.toContain('addSellerNewOrderItemWithQty(\'p-sold\')');
    expect(el.innerHTML).not.toContain('addSellerNewOrderItemWithQty(\'p-zero\')');
    expect(el.innerHTML).toContain('addSellerNewOrderItemWithQty(\'p-ok\')');
    expect(prodContainer.innerHTML).toBe('');

    sandbox.addSellerNewOrderItem('p-sold', 2);
    sandbox.addSellerNewOrderItem('p-zero', 2);
    expect(sandbox.sellerOrderItems.size).toBe(0);

    // Mesmo se um item com estoque 0 estiver no Map, changeSellerNewOrderQty não pode liberar até 99999
    sandbox.sellerOrderItems.set('p-zero', { ...pZeroStock, produto_id: 'p-zero', quantidade: 1, preco: 8, estoque: 0 });
    sandbox.changeSellerNewOrderQty('p-zero', 1);
    expect(sandbox.sellerOrderItems.has('p-zero')).toBe(false);
  });

  test('sellerEditOrder (OFF-*), filterSellerOrderCatalog e addSellerOrderItem bloqueiam esgotado/estoque 0', async () => {
    ctx = loadSellerSandbox({ online: false });
    const { sandbox } = ctx;

    const bundle = {
      generated_at: '2026-12-14T12:00:00.000Z',
      products: [
        { id: 'p-ok', nome: 'Água OK', sku: 'A1', preco_base: 5, esgotado: 0, quantidade_disponivel: 20 },
        { id: 'p-sold', nome: 'Cerveja Esgotada', sku: 'C1', preco_base: 12, esgotado: 1, quantidade_disponivel: 30 },
        { id: 'p-zero', nome: 'Suco Zerado', sku: 'S1', preco_base: 7, esgotado: 0, quantidade_disponivel: 0 }
      ],
      categories: { categorias: [], subcategorias: [] },
      price_tables: {},
      client_price_tables: {}
    };
    await sandbox.offlinePut('kv', 'sellerOfflineBundle', bundle);

    const q = await sandbox.queueOffline('/api/orders', {
      method: 'POST',
      body: JSON.stringify({ cliente_id: 'cli-1', itens: [{ produto_id: 'p-ok', quantidade: 1 }], origem: 'VENDEDOR' })
    }, {
      cliente_id: 'cli-1',
      cliente_nome: 'Cliente Teste',
      numero_provisorio: 'OFF-TST1',
      itens_detalhados: [{ produto_id: 'p-ok', produto_nome: 'Água OK', quantidade: 1, preco_unitario: 5 }]
    });

    await sandbox.sellerEditOrder('OFF-' + q.id);
    const catalogHtml = ctx.document.getElementById('sellerOrderCatalog').innerHTML;
    expect(catalogHtml).toContain('ESGOTADO');
    expect(catalogHtml).toContain('SEM ESTOQUE');
    expect(catalogHtml).not.toContain("addSellerOrderItem('p-sold'");
    expect(catalogHtml).not.toContain("addSellerOrderItem('p-zero'");

    sandbox.addSellerOrderItem('p-sold', 1);
    sandbox.addSellerOrderItem('p-zero', 1);
    expect(sandbox.sellerOrderItems.has('p-sold')).toBe(false);
    expect(sandbox.sellerOrderItems.has('p-zero')).toBe(false);

    // Se o item já estava no pedido OFF-* e depois ficou esgotado, onsubmit deve barrar
    sandbox.sellerOrderItems.set('p-sold', { produto_id: 'p-sold', nome: 'Cerveja Esgotada', quantidade: 1 });
    const form = ctx.document.getElementById('sellerOrderEditForm');
    form._values = { modalidade_entrega: 'ENTREGA', desconto_tipo: 'VALOR', desconto_valor: '0', observacoes: '' };
    await form.onsubmit({ preventDefault: () => {}, currentTarget: form });
    expect(ctx.toasts.some(t => t.isError && t.msg.includes('Remova os produtos esgotados'))).toBe(true);
    const savedQ = await sandbox.offlineQueueGet(q.id);
    expect(JSON.parse(savedQ.body).itens.some(i => i.produto_id === 'p-sold')).toBe(false);
  });

  test('sellerRepeatClient ignora itens esgotados/sem estoque e avisa o vendedor', async () => {
    ctx = loadSellerSandbox({
      online: true,
      fetchImpl: async (url) => {
        const u = String(url);
        if (u.includes('/repeat-last')) {
          return makeJsonResponse(200, {
            itens: [
              { produto_id: 'p-sold', produto_nome: 'Cerveja Esgotada', quantidade: 5 },
              { produto_id: 'p-zero', produto_nome: 'Suco Zerado', quantidade: 3 },
              { produto_id: 'p-ok', produto_nome: 'Água OK', quantidade: 10 }
            ]
          });
        }
        if (u.includes('/api/products')) {
          return makeJsonResponse(200, {
            items: [
              { id: 'p-sold', nome: 'Cerveja Esgotada', preco_base: 10, esgotado: 1 },
              { id: 'p-zero', nome: 'Suco Zerado', preco_base: 8, esgotado: 0 },
              { id: 'p-ok', nome: 'Água OK', preco_base: 4, esgotado: 0 }
            ]
          });
        }
        if (u.includes('/api/seller/stock')) {
          return makeJsonResponse(200, {
            items: [
              { id: 'p-sold', quantidade_disponivel: 20, esgotado: 1 },
              { id: 'p-zero', quantidade_disponivel: 0, esgotado: 0 },
              { id: 'p-ok', quantidade_disponivel: 6, esgotado: 0 }
            ]
          });
        }
        if (u.includes('/api/categories')) return makeJsonResponse(200, { categorias: [], subcategorias: [] });
        return makeJsonResponse(404, { error: 'Not found' });
      }
    });
    const { sandbox } = ctx;
    sandbox.sellerClients = [{ id: 'cli-1', razao_social: 'Cliente Repeat' }];

    await sandbox.sellerRepeatClient('cli-1');

    expect(sandbox.sellerOrderItems.has('p-sold')).toBe(false);
    expect(sandbox.sellerOrderItems.has('p-zero')).toBe(false);
    expect(sandbox.sellerOrderItems.get('p-ok')?.quantidade).toBe(6);
    expect(ctx.toasts.some(t => t.isError && t.msg.includes('Cerveja Esgotada') && t.msg.includes('Suco Zerado'))).toBe(true);
  });

  test('submitSellerOrder bloqueia envio offline quando carrinho contém produto esgotado e sellerNewOrder limpa rascunho', async () => {
    ctx = loadSellerSandbox({ online: false });
    const { sandbox } = ctx;

    // 1. Guarda final no submitSellerOrder offline
    sandbox.sellerCurrentClientId = 'cli-1';
    sandbox.sellerProducts = [{ id: 'p-sold', nome: 'Cerveja Esgotada', preco_base: 10, esgotado: 1, quantidade_disponivel: 10 }];
    sandbox.sellerOrderItems = new Map([
      ['p-sold', { produto_id: 'p-sold', nome: 'Cerveja Esgotada', quantidade: 2, preco: 10, estoque: 10 }]
    ]);
    await sandbox.submitSellerOrder('cli-1');
    expect((await sandbox.offlineQueueGetAll()).length).toBe(0);
    expect(ctx.toasts.some(t => t.isError && t.msg.includes('Remova os produtos esgotados'))).toBe(true);

    // 2. Restauração de rascunho em sellerNewOrder descarta esgotados
    await sandbox.offlinePut('kv', 'sellerOfflineBundle', {
      generated_at: '2026-12-14T12:00:00.000Z',
      products: [
        { id: 'p-sold', nome: 'Cerveja Esgotada', preco_base: 10, esgotado: 1, quantidade_disponivel: 10 },
        { id: 'p-ok', nome: 'Água OK', preco_base: 4, esgotado: 0, quantidade_disponivel: 10 }
      ],
      categories: { categorias: [], subcategorias: [] },
      price_tables: {},
      client_price_tables: {}
    });
    const draftKey = 'xv_seller_cart_seller-soldout-1_cli-1';
    sandbox.localStorage.setItem(draftKey, JSON.stringify({
      clientId: 'cli-1',
      items: [{ produto_id: 'p-sold', quantidade: 2 }, { produto_id: 'p-ok', quantidade: 3 }],
      discountVal: 0,
      discountType: 'VALOR',
      obs: ''
    }));
    await sandbox.sellerNewOrder({ id: 'cli-1', razao_social: 'Cliente Rascunho' });
    expect(sandbox.sellerOrderItems.has('p-sold')).toBe(false);
    expect(sandbox.sellerOrderItems.get('p-ok')?.quantidade).toBe(3);
    expect(ctx.toasts.some(t => t.isError && t.msg.includes('removidos do rascunho'))).toBe(true);
  });

  test('SSE products_changed remove item esgotado do carrinho mesmo com modal flutuante aberto e sellerStockRow exibe ESGOTADO', async () => {
    let soldOutFlag = 0;
    ctx = loadSellerSandbox({
      online: true,
      fetchImpl: async (url) => {
        const u = String(url);
        if (u.includes('/api/products')) {
          return makeJsonResponse(200, {
            items: [{ id: 'p1', nome: 'Cerveja Dinâmica', preco_base: 10, esgotado: soldOutFlag }]
          });
        }
        if (u.includes('/api/seller/stock')) {
          return makeJsonResponse(200, {
            items: [{ id: 'p1', nome: 'Cerveja Dinâmica', quantidade_disponivel: 15, esgotado: soldOutFlag }]
          });
        }
        if (u.includes('/api/categories')) return makeJsonResponse(200, { categorias: [], subcategorias: [] });
        if (u.includes('/api/seller/offline-bundle')) return makeJsonResponse(200, { products: [], categories: { categorias: [], subcategorias: [] } });
        return makeJsonResponse(404, { error: 'Not found' });
      }
    });
    const { sandbox } = ctx;

    await sandbox.sellerNewOrder({ id: 'cli-1', razao_social: 'Cliente SSE' });
    sandbox.addSellerNewOrderItem('p1', 2);
    expect(sandbox.sellerOrderItems.has('p1')).toBe(true);

    // Abre o modal flutuante do carrinho e marca o produto como esgotado no servidor
    sandbox.openSellerFloatingCart();
    expect(ctx.document.getElementById('sellerFloatingCartModal')).not.toBeNull();
    soldOutFlag = 1;

    await sandbox.roleRealtimeRefresh('products_changed', { id: 'p1', esgotado: true });
    await new Promise(r => setTimeout(r, 40));

    expect(sandbox.sellerOrderItems.has('p1')).toBe(false);
    expect(ctx.toasts.some(t => t.isError && t.msg.includes('Removido do carrinho (marcado como esgotado): Cerveja Dinâmica'))).toBe(true);

    const rowHtml = sandbox.sellerStockRow({ id: 'p1', nome: 'Cerveja Dinâmica', sku: 'CD-1', quantidade_disponivel: 15, esgotado: 1 });
    expect(rowHtml).toContain('ESGOTADO');
  });
});
