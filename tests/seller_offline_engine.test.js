import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';

function createMockIndexedDB() {
  const dbs = new Map();

  function getDb(name) {
    if (!dbs.has(name)) {
      dbs.set(name, {
        kv: new Map(),
        queue: new Map()
      });
    }
    const stores = dbs.get(name);
    return {
      objectStoreNames: {
        contains: (s) => s === 'kv' || s === 'queue'
      },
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
    },
    _dump: (name) => dbs.get(name)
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
    remove: () => {},
    querySelector: () => null,
    querySelectorAll: () => [],
    insertAdjacentHTML: () => {},
    addEventListener: () => {}
  };
}

function loadRoleSandbox({ fetchImpl, online = true } = {}) {
  const roleCode = fs.readFileSync(path.resolve(process.cwd(), 'public/role.js'), 'utf8');
  const storageMap = new Map();
  const elementsById = new Map();
  const toasts = [];
  const alerts = [];
  let confirmResult = true;
  let promptResult = 'Cancelado no teste';

  const body = createFakeElement('body');
  body.dataset.role = 'Vendedor Externo';
  body.appendChild = (el) => {
    if (el?.id) elementsById.set(el.id, el);
    return el;
  };

  let bodyHtml = '';
  Object.defineProperty(body, 'innerHTML', {
    get: () => bodyHtml,
    set: (val) => {
      bodyHtml = String(val || '');
      // Re-index key elements present in rendered HTML
      const ids = [
        'roleLoginForm',
        'sellerOrderEditForm',
        'sellerOrderItems',
        'sellerOrderCatalog',
        'sellerOrderSearch',
        'sellerOfflineStatusBadge',
        'sellerClientsContent',
        'sellerClientCount',
        'sellerProducts',
        'sellerCatalogRoot'
      ];
      for (const id of ids) {
        if (bodyHtml.includes(`id="${id}"`)) {
          if (!elementsById.has(id)) elementsById.set(id, createFakeElement('div', id));
        } else {
          elementsById.delete(id);
        }
      }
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

  const navigator = {
    onLine: online,
    geolocation: null
  };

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
    // Do not auto-fire the 1200ms startup sync timer in unit tests
    if (ms === 1200) return 0;
    const t = setTimeout(fn, Math.min(ms || 0, 10));
    timers.push(t);
    return t;
  };
  const fakeClearTimeout = (t) => clearTimeout(t);

  const indexedDB = createMockIndexedDB();

  const sandbox = {
    console,
    Date,
    Math,
    JSON,
    Map,
    Set,
    Array,
    Object,
    Number,
    String,
    Boolean,
    RegExp,
    Error,
    TypeError,
    Promise,
    Intl,
    URL,
    TextEncoder,
    TextDecoder,
    Uint8Array,
    encodeURIComponent,
    decodeURIComponent,
    btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
    atob: (s) => Buffer.from(s, 'base64').toString('binary'),
    crypto: { randomUUID: () => crypto.randomUUID() },
    localStorage,
    navigator,
    document,
    indexedDB,
    FormData: class MockFormData {
      constructor(form) { this._entries = Object.entries(form?._values || {}); }
      [Symbol.iterator]() { return this._entries[Symbol.iterator](); }
    },
    HTMLFormElement: class {},
    alert: (m) => alerts.push(String(m)),
    confirm: () => confirmResult,
    prompt: () => promptResult,
    fetch: fetchImpl || (async () => { throw new TypeError('Failed to fetch'); }),
    setTimeout: fakeSetTimeout,
    clearTimeout: fakeClearTimeout,
    requestAnimationFrame: (fn) => fn(),
    addEventListener: () => {},
    removeEventListener: () => {},
    scrollTo: () => {},
    location: { protocol: 'http:', origin: 'http://localhost:3000' }
  };
  sandbox.window = sandbox;

  // Start without token so initRole() renders loginPage cleanly without hitting fetch
  vm.createContext(sandbox);
  vm.runInContext(roleCode, sandbox, { filename: 'public/role.js' });

  // Spy on toastRole
  const origToast = sandbox.toastRole;
  sandbox.toastRole = (msg, isError = false) => {
    toasts.push({ msg: String(msg), isError: Boolean(isError) });
    return origToast(msg, isError);
  };

  // Inject authenticated seller session
  vm.runInContext(`
    token = 'test-seller-jwt';
    me = { id: 'seller-offline-1', nome: 'Vendedor Teste', role: 'seller', email: 'v@local' };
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
    setConfirm: (val) => { confirmResult = val; },
    setPrompt: (val) => { promptResult = val; },
    getBodyHtml: () => bodyHtml,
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

const SAMPLE_BUNDLE = {
  generated_at: '2026-11-28T20:15:00.000Z',
  products: [
    {
      id: 'p1',
      nome: 'Refrigerante Cola 2L',
      sku: 'REF-01',
      codigo_barras: '789111',
      unidade: 'UN',
      foto_url: null,
      categoria_id: 'cat1',
      subcategoria_id: 'sub1',
      categoria_nome: 'Bebidas',
      subcategoria_nome: 'Refrigerantes',
      preco_base: 10,
      promocao_preco: 9,
      promocao_nome: 'Promo Verão',
      esgotado: 0,
      quantidade_disponivel: 50
    },
    {
      id: 'p2',
      nome: 'Água Mineral 500ml',
      sku: 'AGU-02',
      codigo_barras: '789222',
      unidade: 'UN',
      foto_url: null,
      categoria_id: 'cat1',
      subcategoria_id: 'sub1',
      categoria_nome: 'Bebidas',
      subcategoria_nome: 'Águas',
      preco_base: 5,
      promocao_preco: null,
      promocao_nome: null,
      esgotado: 0,
      quantidade_disponivel: 100
    }
  ],
  categories: {
    categorias: [{ id: 'cat1', nome: 'Bebidas' }],
    subcategorias: [{ id: 'sub1', categoria_id: 'cat1', nome: 'Refrigerantes' }]
  },
  mass_price_table_id: 'tab-mass',
  price_tables: {
    'tab-mass': {
      nome: 'Atacado Geral',
      items: {
        p1: { preco: 8, quantidade_minima: 6 },
        p2: { preco: 4, quantidade_minima: 1 }
      }
    },
    'tab-vip': {
      nome: 'Tabela VIP',
      items: {
        p1: { preco: 7.5, quantidade_minima: 1 }
      }
    }
  },
  client_price_tables: {
    'cli-vip': 'tab-vip',
    'cli-mass': 'tab-mass'
  },
  pending_order_details: {
    'ord-sync-1': {
      order: {
        id: 'ord-sync-1',
        numero: 'XV-2026-000100',
        cliente_id: 'cli-vip',
        cliente_nome: 'Mercado VIP',
        status: 'PENDENTE',
        modalidade_entrega: 'ENTREGA',
        desconto_tipo: 'VALOR',
        desconto_valor: 0,
        observacoes: 'Entregar cedo',
        total: 15
      },
      items: [
        { produto_id: 'p1', produto_nome: 'Refrigerante Cola 2L', quantidade: 2, preco_unitario_aplicado: 7.5 }
      ]
    }
  }
};

describe('Motor Offline do Vendedor (public/role.js)', () => {
  let ctx;

  afterEach(() => {
    if (ctx) ctx.cleanup();
    ctx = null;
  });

  test('1. Pré-carga offline (refreshSellerOfflineBundle) e resolução local de preços (getOfflineProductsForClient + fallback)', async () => {
    ctx = loadRoleSandbox({
      online: true,
      fetchImpl: async (url) => {
        if (String(url).includes('/api/seller/offline-bundle')) {
          return makeJsonResponse(200, SAMPLE_BUNDLE);
        }
        return makeJsonResponse(404, { error: 'Not found' });
      }
    });
    const { sandbox } = ctx;

    // Fallback antes de existir bundle: sellerProducts_<id> -> sellerProducts -> sellerCatalogProducts
    await sandbox.offlinePut('kv', 'sellerCatalogProducts', [{ id: 'cat-only', nome: 'Cat', preco_base: 12 }]);
    expect((await sandbox.getOfflineProductsForClient('cli-vip'))[0].id).toBe('cat-only');

    await sandbox.offlinePut('kv', 'sellerProducts', [{ id: 'gen-only', nome: 'Gen', preco_base: 11 }]);
    expect((await sandbox.getOfflineProductsForClient('cli-vip'))[0].id).toBe('gen-only');

    await sandbox.offlinePut('kv', 'sellerProducts_cli-vip', [{ id: 'cli-only', nome: 'Cli', preco_base: 10 }]);
    expect((await sandbox.getOfflineProductsForClient('cli-vip'))[0].id).toBe('cli-only');

    // Carrega o bundle e verifica selo discreto + resolução de tabelas
    ctx.document.body.innerHTML = '<span id="sellerOfflineStatusBadge" style="display:none"></span>';
    const loaded = await sandbox.refreshSellerOfflineBundle(true);
    expect(loaded.generated_at).toBe(SAMPLE_BUNDLE.generated_at);

    const badge = ctx.document.getElementById('sellerOfflineStatusBadge');
    expect(badge.textContent).toMatch(/^📦 Offline pronto · \d{2}:\d{2}$/);
    expect(badge.style.display).toBe('inline-flex');

    // Cliente VIP: p1 tem tabela VIP min 1 -> preco_aplicado = 7.5; p2 sem item VIP -> preco_base = 5
    const vipProds = await sandbox.getOfflineProductsForClient('cli-vip');
    const vipP1 = vipProds.find(p => p.id === 'p1');
    const vipP2 = vipProds.find(p => p.id === 'p2');
    expect(vipP1.preco_tabela).toBe(7.5);
    expect(vipP1.quantidade_minima).toBe(1);
    expect(vipP1.tabela_preco_nome).toBe('Tabela VIP');
    expect(vipP1.preco_aplicado).toBe(7.5);
    expect(vipP2.preco_tabela).toBeUndefined();
    expect(vipP2.preco_aplicado).toBe(5);

    // Cliente sem tabela individual (cai na mass_price_table_id):
    // p1 tem min 6 -> preco_aplicado fica na promocao (9), mas preco_tabela = 8 e quantidade_minima = 6
    // p2 tem min 1 -> preco_aplicado = 4
    const otherProds = await sandbox.getOfflineProductsForClient('cli-novo');
    const otherP1 = otherProds.find(p => p.id === 'p1');
    const otherP2 = otherProds.find(p => p.id === 'p2');
    expect(otherP1.preco_tabela).toBe(8);
    expect(otherP1.quantidade_minima).toBe(6);
    expect(otherP1.preco_aplicado).toBe(9);
    expect(otherP2.preco_tabela).toBe(4);
    expect(otherP2.preco_aplicado).toBe(4);
  });

  test('2. Criação offline visível em sellerOrders() com meta completa, badge pendente, total estimado e sem Ver PDF', async () => {
    ctx = loadRoleSandbox({
      online: false,
      fetchImpl: async () => { throw new TypeError('Failed to fetch'); }
    });
    const { sandbox } = ctx;

    await sandbox.offlinePut('kv', 'sellerOfflineBundle', SAMPLE_BUNDLE);
    await sandbox.offlinePut('kv', 'sellerOrders', { items: [] });

    sandbox.sellerCurrentClientId = 'cli-vip';
    sandbox.sellerCurrentClient = { id: 'cli-vip', nome_fantasia: 'Mercado VIP', razao_social: 'Mercado VIP Ltda' };
    sandbox._sellerCurrentDiscountType = 'VALOR';
    sandbox._sellerCurrentDiscountVal = 5;
    sandbox._sellerCurrentObs = 'Entregar nos fundos';
    sandbox.sellerOrderItems = new Map([
      ['p1', { produto_id: 'p1', nome: 'Refrigerante Cola 2L', quantidade: 2, preco_base: 10, preco_tabela: 7.5, quantidade_minima: 1, preco_aplicado: 7.5 }]
    ]);

    await sandbox.submitSellerOrder('cli-vip');

    const queue = await sandbox.offlineQueueGetAll();
    expect(queue.length).toBe(1);
    const q = queue[0];
    expect(q.path).toBe('/api/orders');
    expect(q.method).toBe('POST');
    expect(q.sync_status).toBe('PENDING');
    expect(q.sync_error).toBeNull();
    expect(q.attempts).toBe(0);
    expect(q.meta).toMatchObject({
      cliente_id: 'cli-vip',
      cliente_nome: 'Mercado VIP',
      desconto_tipo: 'VALOR',
      desconto_valor: 5,
      modalidade_entrega: 'ENTREGA',
      observacoes: 'Entregar nos fundos',
      total_estimado: 10
    });
    expect(q.meta.itens_detalhados).toEqual([
      { produto_id: 'p1', produto_nome: 'Refrigerante Cola 2L', quantidade: 2, preco_unitario: 7.5 }
    ]);

    const html = ctx.getBodyHtml();
    expect(html).toContain('OFF-' + q.id);
    expect(html).toContain('⏳ Pendente · Offline (aguardando envio)');
    expect(html).toContain('(estimado)');
    expect(html).toContain('Editar pedido');
    expect(html).toContain('🗑️ Excluir pedido');
    expect(html).not.toContain('Ver PDF');
  });

  test('3. Edição in-place de OFF-... sem PUT órfão + preservação/renovação condicional de Idempotency-Key + trava _editingOfflineQueueId', async () => {
    const fetchCalls = [];
    ctx = loadRoleSandbox({
      online: false,
      fetchImpl: async (url, init) => {
        fetchCalls.push({ url, init });
        return makeJsonResponse(201, { item: { id: 'srv-' + fetchCalls.length, numero: 'XV-2026-000999' } });
      }
    });
    const { sandbox } = ctx;

    await sandbox.offlinePut('kv', 'sellerOfflineBundle', SAMPLE_BUNDLE);
    await sandbox.offlinePut('kv', 'sellerOrders', { items: [] });

    const q1 = await sandbox.queueOffline('/api/orders', {
      method: 'POST',
      headers: { 'Idempotency-Key': 'SELLER-ORIG-KEY-1' },
      body: JSON.stringify({ cliente_id: 'cli-vip', itens: [{ produto_id: 'p1', quantidade: 2 }], origem: 'VENDEDOR' })
    }, {
      cliente_id: 'cli-vip',
      cliente_nome: 'Mercado VIP',
      numero_provisorio: 'OFF-AAA111',
      itens_detalhados: [{ produto_id: 'p1', produto_nome: 'Refrigerante Cola 2L', quantidade: 2, preco_unitario: 7.5 }],
      desconto_tipo: 'VALOR',
      desconto_valor: 0,
      modalidade_entrega: 'ENTREGA',
      observacoes: 'Obs inicial',
      total_estimado: 15
    });

    const q2 = await sandbox.queueOffline('/api/orders', {
      method: 'POST',
      headers: { 'Idempotency-Key': 'SELLER-ORIG-KEY-2' },
      body: JSON.stringify({ cliente_id: 'cli-mass', itens: [{ produto_id: 'p2', quantidade: 3 }], origem: 'VENDEDOR' })
    }, {
      cliente_id: 'cli-mass',
      cliente_nome: 'Mercado Massa',
      numero_provisorio: 'OFF-BBB222',
      itens_detalhados: [{ produto_id: 'p2', produto_nome: 'Água Mineral 500ml', quantidade: 3, preco_unitario: 4 }],
      desconto_tipo: 'VALOR',
      desconto_valor: 0,
      modalidade_entrega: 'ENTREGA',
      observacoes: '',
      total_estimado: 12
    });

    // Abre edição de q1 -> seta _editingOfflineQueueId
    await sandbox.sellerEditOrder('OFF-' + q1.id);
    expect(sandbox._editingOfflineQueueId).toBe(q1.id);

    // Rede volta durante a edição! syncOfflineQueue() DEVE pular q1 e sincronizar apenas q2
    ctx.setOnline(true);
    await sandbox.syncOfflineQueue();

    expect(fetchCalls.length).toBe(1);
    expect(JSON.parse(fetchCalls[0].init.body).cliente_id).toBe('cli-mass');
    expect(await sandbox.offlineQueueGet(q2.id)).toBeNull();
    expect(await sandbox.offlineQueueGet(q1.id)).not.toBeNull();
    expect(sandbox._syncedOfflineOrderMap.get(q2.id)).toBe('srv-1');

    // Fica offline novamente e salva a edição de q1 -> deve atualizar IN-PLACE sem criar PUT órfão e manter Idempotency-Key (attempts === 0, PENDING)
    ctx.setOnline(false);
    sandbox.sellerOrderItems.get('p1').quantidade = 4;
    const form = ctx.document.getElementById('sellerOrderEditForm');
    form._values = {
      modalidade_entrega: 'RETIRADA',
      desconto_tipo: 'VALOR',
      desconto_valor: '2',
      observacoes: 'Obs editada'
    };
    await form.onsubmit({ preventDefault: () => {}, currentTarget: form });

    expect(sandbox._editingOfflineQueueId).toBeNull();
    const queueAfter = await sandbox.offlineQueueGetAll();
    expect(queueAfter.length).toBe(1);
    expect(queueAfter[0].id).toBe(q1.id);
    expect(queueAfter[0].method).toBe('POST');
    expect(queueAfter[0].path).toBe('/api/orders');
    expect(queueAfter[0].headers['Idempotency-Key']).toBe('SELLER-ORIG-KEY-1');
    expect(queueAfter[0].meta.total_estimado).toBe(28); // 4 * 7.5 - 2
    expect(queueAfter[0].meta.observacoes).toBe('Obs editada');

    // Se item estiver em ERROR (ou attempts > 0), edição in-place DEVE renovar Idempotency-Key
    await sandbox.offlineQueuePut({
      ...queueAfter[0],
      sync_status: 'ERROR',
      sync_error: 'Estoque insuficiente',
      attempts: 1
    });
    await sandbox.sellerEditOrder('OFF-' + q1.id);
    sandbox.sellerOrderItems.get('p1').quantidade = 1;
    const form2 = ctx.document.getElementById('sellerOrderEditForm');
    form2._values = {
      modalidade_entrega: 'ENTREGA',
      desconto_tipo: 'VALOR',
      desconto_valor: '0',
      observacoes: 'Corrigido'
    };
    await form2.onsubmit({ preventDefault: () => {}, currentTarget: form2 });

    const updatedQ1 = await sandbox.offlineQueueGet(q1.id);
    expect(updatedQ1.sync_status).toBe('PENDING');
    expect(updatedQ1.sync_error).toBeNull();
    expect(updatedQ1.headers['Idempotency-Key']).not.toBe('SELLER-ORIG-KEY-1');
    expect(updatedQ1.meta.total_estimado).toBe(7.5);
  });

  test('4. Preservação total da fila em 401/403 sem apagar itens e exibindo toast de sessão expirada', async () => {
    ctx = loadRoleSandbox({
      online: true,
      fetchImpl: async () => makeJsonResponse(401, { error: 'Token expirado' })
    });
    const { sandbox } = ctx;

    const q1 = await sandbox.queueOffline('/api/orders', { method: 'POST', body: '{"cliente_id":"cli-vip"}' });
    const q2 = await sandbox.queueOffline('/api/orders', { method: 'POST', body: '{"cliente_id":"cli-mass"}' });

    await sandbox.syncOfflineQueue();

    const remaining = await sandbox.offlineQueueGetAll();
    expect(remaining.map(x => x.id).sort()).toEqual([q1.id, q2.id].sort());
    expect(remaining.every(x => x.sync_status === 'PENDING')).toBe(true);
    expect(ctx.toasts.some(t => t.isError && t.msg === 'Sessão expirada. Faça login novamente para enviar seus pedidos pendentes.')).toBe(true);
  });

  test('5. Marcação ERROR sem apagar e sem travar os demais em 409/400 + botão Tentar reenviar', async () => {
    let callIdx = 0;
    const seenKeys = [];
    ctx = loadRoleSandbox({
      online: true,
      fetchImpl: async (url, init) => {
        if (String(url).includes('/api/orders') && init?.method === 'POST') {
          callIdx++;
          seenKeys.push(init.headers['Idempotency-Key']);
          if (callIdx === 1) {
            return makeJsonResponse(409, { error: 'Estoque insuficiente: Refrigerante Cola 2L' });
          }
          return makeJsonResponse(201, { item: { id: 'srv-ok-' + callIdx, numero: 'XV-2026-00050' + callIdx, status: 'PENDENTE', total: 12 } });
        }
        return makeJsonResponse(200, { items: [] });
      }
    });
    const { sandbox } = ctx;

    const q1 = await sandbox.queueOffline('/api/orders', {
      method: 'POST',
      headers: { 'Idempotency-Key': 'KEY-FAIL-1' },
      body: JSON.stringify({ cliente_id: 'cli-vip', itens: [{ produto_id: 'p1', quantidade: 999 }] })
    }, {
      cliente_id: 'cli-vip',
      cliente_nome: 'Mercado VIP',
      numero_provisorio: 'OFF-ERR1',
      itens_detalhados: [{ produto_id: 'p1', produto_nome: 'Refrigerante Cola 2L', quantidade: 999, preco_unitario: 7.5 }],
      total_estimado: 7492.5
    });

    const q2 = await sandbox.queueOffline('/api/orders', {
      method: 'POST',
      headers: { 'Idempotency-Key': 'KEY-OK-2' },
      body: JSON.stringify({ cliente_id: 'cli-mass', itens: [{ produto_id: 'p2', quantidade: 3 }] })
    }, {
      cliente_id: 'cli-mass',
      cliente_nome: 'Mercado Massa',
      numero_provisorio: 'OFF-OK2',
      itens_detalhados: [{ produto_id: 'p2', produto_nome: 'Água Mineral 500ml', quantidade: 3, preco_unitario: 4 }],
      total_estimado: 12
    });

    await sandbox.syncOfflineQueue();

    // q1 marcado como ERROR e preservado; q2 sincronizado, mapeado e removido da queue
    const q1After = await sandbox.offlineQueueGet(q1.id);
    expect(q1After).toMatchObject({
      id: q1.id,
      sync_status: 'ERROR',
      sync_error: 'Estoque insuficiente: Refrigerante Cola 2L',
      http_status: 409,
      attempts: 1
    });
    expect(await sandbox.offlineQueueGet(q2.id)).toBeNull();
    expect(sandbox._syncedOfflineOrderMap.get(q2.id)).toBe('srv-ok-2');
    const cachedDetail = await sandbox.offlineGet('kv', 'sellerOrderDetail_srv-ok-2');
    expect(cachedDetail?.order?.id).toBe('srv-ok-2');

    // UI de sellerOrders exibe badge de erro, mensagem e ações de recuperação
    await sandbox.sellerOrders();
    const html = ctx.getBodyHtml();
    expect(html).toContain('⚠️ Erro ao sincronizar');
    expect(html).toContain('Estoque insuficiente: Refrigerante Cola 2L');
    expect(html).toContain('Editar e reenviar');
    expect(html).toContain('Tentar reenviar');

    // Tentar reenviar renova Idempotency-Key, volta para PENDING e envia com sucesso
    await sandbox.retryOfflineOrderSync(q1.id);
    expect(await sandbox.offlineQueueGet(q1.id)).toBeNull();
    expect(seenKeys.length).toBe(3);
    expect(seenKeys[2]).not.toBe('KEY-FAIL-1');
  });

  test('6. Cancelamento local de OFF-... sem enfileirar /cancel e Caso B (consolidação PUT + cancelamento offline)', async () => {
    ctx = loadRoleSandbox({
      online: false,
      fetchImpl: async () => { throw new TypeError('Failed to fetch'); }
    });
    const { sandbox } = ctx;

    await sandbox.offlinePut('kv', 'sellerOfflineBundle', SAMPLE_BUNDLE);
    await sandbox.offlinePut('kv', 'sellerOrders', {
      items: [SAMPLE_BUNDLE.pending_order_details['ord-sync-1'].order]
    });

    // A) Cancelamento local de OFF-...
    const qOff = await sandbox.queueOffline('/api/orders', { method: 'POST', body: '{}' }, { numero_provisorio: 'OFF-DEL1' });
    await sandbox.sellerCancelOrder('OFF-' + qOff.id, 'OFF-DEL1');
    const queueAfterLocalCancel = await sandbox.offlineQueueGetAll();
    expect(queueAfterLocalCancel.length).toBe(0);

    // B) Edição offline de pedido sincronizado (usando bundle.pending_order_details) + consolidação in-place de PUT
    await sandbox.sellerEditOrder('ord-sync-1');
    sandbox.sellerOrderItems.get('p1').quantidade = 3;
    const f1 = ctx.document.getElementById('sellerOrderEditForm');
    f1._values = { modalidade_entrega: 'ENTREGA', desconto_tipo: 'VALOR', desconto_valor: '0', observacoes: 'Edit 1' };
    await f1.onsubmit({ preventDefault: () => {}, currentTarget: f1 });

    // Edita novamente offline -> deve consolidar em 1 único PUT /api/orders/ord-sync-1
    await sandbox.sellerEditOrder('ord-sync-1');
    sandbox.sellerOrderItems.get('p1').quantidade = 5;
    const f2 = ctx.document.getElementById('sellerOrderEditForm');
    f2._values = { modalidade_entrega: 'ENTREGA', desconto_tipo: 'VALOR', desconto_valor: '0', observacoes: 'Edit 2' };
    await f2.onsubmit({ preventDefault: () => {}, currentTarget: f2 });

    const queueAfterEdits = await sandbox.offlineQueueGetAll();
    expect(queueAfterEdits.length).toBe(1);
    expect(queueAfterEdits[0].method).toBe('PUT');
    expect(queueAfterEdits[0].path).toBe('/api/orders/ord-sync-1');
    expect(JSON.parse(queueAfterEdits[0].body).itens).toEqual([{ produto_id: 'p1', quantidade: 5 }]);

    // Cancelar pedido sincronizado offline remove o PUT pendente antes de enfileirar POST .../cancel
    await sandbox.sellerCancelOrder('ord-sync-1', 'XV-2026-000100');
    const queueAfterSyncCancel = await sandbox.offlineQueueGetAll();
    expect(queueAfterSyncCancel.length).toBe(1);
    expect(queueAfterSyncCancel[0].method).toBe('POST');
    expect(queueAfterSyncCancel[0].path).toBe('/api/orders/ord-sync-1/cancel');
    expect(ctx.getBodyHtml()).not.toContain('XV-2026-000100');
  });

  test('7. Trava _isSyncingQueue + _resyncQueued neutraliza disparo duplo concorrente sem duplicar POST', async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    let postCount = 0;
    ctx = loadRoleSandbox({
      online: true,
      fetchImpl: async (url, init) => {
        if (init?.method === 'POST') {
          inFlight++;
          maxInFlight = Math.max(maxInFlight, inFlight);
          postCount++;
          await new Promise(r => setTimeout(r, 25));
          inFlight--;
          return makeJsonResponse(201, { item: { id: 'srv-dedup-' + postCount, numero: 'XV-2026-000777' } });
        }
        return makeJsonResponse(200, { items: [] });
      }
    });
    const { sandbox } = ctx;

    await sandbox.queueOffline('/api/orders', { method: 'POST', body: '{"cliente_id":"cli-vip"}' });

    // Simula disparo duplo (MainActivity.kt + evento online simultâneos)
    await Promise.all([sandbox.syncOfflineQueue(), sandbox.syncOfflineQueue()]);

    expect(maxInFlight).toBe(1);
    expect(postCount).toBe(1);
    expect((await sandbox.offlineQueueGetAll()).length).toBe(0);
  });
});
