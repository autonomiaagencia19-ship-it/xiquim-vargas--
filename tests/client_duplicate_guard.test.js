import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import request from 'supertest';
import {
  server,
  normalizeClientName,
  normalizeClientBairro,
  normalizeClientAddress
} from '../server.js';
import { db } from '../src/db.js';
import { hashPassword } from '../src/auth.js';

const EXPECTED_ERROR = 'Este cliente já existe no banco de dados (mesmo nome, bairro e endereço completo).';

describe('Client Duplicate Guard (Nome + Bairro + Endereço Completo)', () => {
  let adminToken;
  let sellerAToken;
  let sellerBToken;

  beforeAll(async () => {
    const users = [
      { id: 'dup-admin', nome: 'Admin Dup', email: 'dupadmin@xiquim.local', role: 'admin' },
      { id: 'dup-seller-a', nome: 'Vendedor A', email: 'dupsellera@xiquim.local', role: 'seller' },
      { id: 'dup-seller-b', nome: 'Vendedor B', email: 'dupsellerb@xiquim.local', role: 'seller' }
    ];
    for (const u of users) {
      const existing = db.prepare('SELECT id FROM usuarios WHERE email=?').get(u.email);
      if (!existing) {
        db.prepare('INSERT INTO usuarios (id, nome, email, senha_hash, role, ativo) VALUES (?, ?, ?, ?, ?, 1)').run(
          u.id, u.nome, u.email, hashPassword('TestPass123!'), u.role
        );
      }
    }

    adminToken = (await request(server).post('/api/auth/login').send({ email: 'dupadmin@xiquim.local', password: 'TestPass123!' })).body.token;
    sellerAToken = (await request(server).post('/api/auth/login').send({ email: 'dupsellera@xiquim.local', password: 'TestPass123!' })).body.token;
    sellerBToken = (await request(server).post('/api/auth/login').send({ email: 'dupsellerb@xiquim.local', password: 'TestPass123!' })).body.token;
  });

  afterAll(() => {
    server.close();
  });

  it('normalizes names, bairros and addresses accurately while keeping complement identifiers distinct', () => {
    expect(normalizeClientName('  Mercado São José - Ltda.  ')).toBe('mercado sao jose ltda');
    expect(normalizeClientBairro('São Pedro')).toBe('sao pedro');
    expect(normalizeClientBairro('sao pedro')).toBe('sao pedro');
    expect(normalizeClientBairro('')).toBe('');

    expect(normalizeClientAddress('Rua das Palmeiras, nº 50 - Casa A')).toBe('rua das palmeiras 50 casa a');
    expect(normalizeClientAddress('R. das Palmeiras 50 casa a')).toBe('rua das palmeiras 50 casa a');
    expect(normalizeClientAddress('Rua das Palmeiras, nº 50 - Casa B')).toBe('rua das palmeiras 50 casa b');
    expect(normalizeClientAddress('Av. Brasil, nro 100, Ap. 1')).toBe('avenida brasil 100 apto 1');
    expect(normalizeClientAddress('Avenida Brasil 100 Apartamento 2')).toBe('avenida brasil 100 apto 2');
  });

  it('blocks HTTP 409 on equivalent name + bairro + address (R. vs Rua, nº, case, accents)', async () => {
    const create1 = await request(server)
      .post('/api/clients')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        razao_social: 'João da Silva Mercearia',
        nome_fantasia: 'Mercearia São José',
        bairro: 'São Pedro',
        endereco: 'Rua das Palmeiras, nº 50 - Casa A'
      });
    expect(create1.status).toBe(201);

    const dup1 = await request(server)
      .post('/api/clients')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        razao_social: 'JOAO DA SILVA MERCEARIA!',
        bairro: 'sao pedro',
        endereco: 'R. das Palmeiras 50 casa a'
      });
    expect(dup1.status).toBe(409);
    expect(dup1.body.code).toBe('DUPLICATE_CLIENT');
    expect(dup1.body.error).toBe(EXPECTED_ERROR);

    const dupByFantasia = await request(server)
      .post('/api/clients')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        razao_social: 'Outro Nome Razao',
        nome_fantasia: 'mercearia sao jose',
        bairro: 'SÃO PEDRO',
        endereco: 'r. das palmeiras, num 50, cs a'
      });
    expect(dupByFantasia.status).toBe(409);
    expect(dupByFantasia.body.error).toBe(EXPECTED_ERROR);
  });

  it('allows HTTP 201 with same name, bairro, street and number when complement differs (Casa A vs Casa B, Apto 1 vs Apto 2)', async () => {
    const baseCasa = await request(server)
      .post('/api/clients')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        razao_social: 'Maria Oliveira',
        bairro: 'Centro',
        endereco: 'Rua Bahia, nº 120 - Casa A'
      });
    expect(baseCasa.status).toBe(201);

    const diffCasa = await request(server)
      .post('/api/clients')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        razao_social: 'Maria Oliveira',
        bairro: 'Centro',
        endereco: 'Rua Bahia, 120 - Casa B'
      });
    expect(diffCasa.status).toBe(201);

    const baseApto = await request(server)
      .post('/api/clients')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        razao_social: 'Carlos Mendes',
        bairro: 'Esplanada',
        endereco: 'Av. Minas Gerais, 300, Apto 1'
      });
    expect(baseApto.status).toBe(201);

    const diffApto = await request(server)
      .post('/api/clients')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        razao_social: 'Carlos Mendes',
        bairro: 'Esplanada',
        endereco: 'Avenida Minas Gerais, nº 300 - Ap 2'
      });
    expect(diffApto.status).toBe(201);
  });

  it('allows HTTP 201 with same name and bairro when street or number differs', async () => {
    const c1 = await request(server)
      .post('/api/clients')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        razao_social: 'Pedro Henrique',
        bairro: 'Lourdes',
        endereco: 'Rua Israel Pinheiro, 100'
      });
    expect(c1.status).toBe(201);

    const diffNumber = await request(server)
      .post('/api/clients')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        razao_social: 'Pedro Henrique',
        bairro: 'Lourdes',
        endereco: 'Rua Israel Pinheiro, 102'
      });
    expect(diffNumber.status).toBe(201);

    const diffStreet = await request(server)
      .post('/api/clients')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        razao_social: 'Pedro Henrique',
        bairro: 'Lourdes',
        endereco: 'Rua Marechal Floriano, 100'
      });
    expect(diffStreet.status).toBe(201);
  });

  it('allows HTTP 201 with same name and address when bairro differs', async () => {
    const c1 = await request(server)
      .post('/api/clients')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        razao_social: 'Ana Paula Costa',
        bairro: 'Vila Bretas',
        endereco: 'Rua Principal, 45'
      });
    expect(c1.status).toBe(201);

    const diffBairro = await request(server)
      .post('/api/clients')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        razao_social: 'Ana Paula Costa',
        bairro: 'Grã-Duquesa',
        endereco: 'Rua Principal, 45'
      });
    expect(diffBairro.status).toBe(201);
  });

  it('blocks HTTP 409 across different portfolios (Seller A -> Seller B, Admin, and Store Register without orphan user)', async () => {
    const sellerAClient = await request(server)
      .post('/api/clients')
      .set('Authorization', `Bearer ${sellerAToken}`)
      .send({
        razao_social: 'Padaria Horizonte',
        nome_fantasia: 'Padaria Horizonte',
        bairro: 'Vila Isa',
        endereco: 'Rua Sete de Setembro, nº 88'
      });
    expect(sellerAClient.status).toBe(201);

    const sellerBAttempt = await request(server)
      .post('/api/clients')
      .set('Authorization', `Bearer ${sellerBToken}`)
      .send({
        razao_social: 'Padaria Horizonte',
        bairro: 'Vila Isa',
        endereco: 'R. Sete de Setembro, 88'
      });
    expect(sellerBAttempt.status).toBe(409);
    expect(sellerBAttempt.body.error).toBe(EXPECTED_ERROR);

    const adminAttempt = await request(server)
      .post('/api/clients')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        razao_social: 'Padaria Horizonte',
        bairro: 'Vila Isa',
        endereco: 'Rua Sete de Setembro 88'
      });
    expect(adminAttempt.status).toBe(409);
    expect(adminAttempt.body.error).toBe(EXPECTED_ERROR);

    const orphanEmail = 'orphan-dup-check@xiquim.local';
    const storeAttempt = await request(server)
      .post('/api/store/register')
      .send({
        nome: 'Padaria Horizonte',
        email: orphanEmail,
        password: 'Password123!',
        telefone: '33999998888',
        bairro: 'vila isa',
        endereco: 'R. Sete de Setembro, nº 88'
      });
    expect(storeAttempt.status).toBe(409);
    expect(storeAttempt.body.error).toBe(EXPECTED_ERROR);

    const orphanUser = db.prepare('SELECT id FROM usuarios WHERE email=?').get(orphanEmail);
    expect(orphanUser).toBeUndefined();
  });

  it('allows HTTP 201 when previous matching client was logically deleted (ativo = 0)', async () => {
    const created = await request(server)
      .post('/api/clients')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        razao_social: 'Mercado Excluido',
        bairro: 'Santa Rita',
        endereco: 'Rua Afonso Pena, 210'
      });
    expect(created.status).toBe(201);
    const cid = created.body.item.id;

    // Force logical delete (ativo = 0) via completed order + DELETE
    db.prepare(`
      INSERT INTO pedidos (id, numero, cliente_id, operador_id, origem, status, total, modalidade_entrega)
      VALUES (?, ?, ?, 'dup-admin', 'BALCAO', 'CONCLUIDO', 50, 'RETIRADA')
    `).run(`ped-del-${Date.now()}`, `P-DEL-${Date.now().toString().slice(-5)}`, cid);

    const delRes = await request(server)
      .delete(`/api/clients/${cid}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(delRes.status).toBe(200);
    expect(delRes.body.logical_delete).toBe(true);

    const recreated = await request(server)
      .post('/api/clients')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        razao_social: 'Mercado Excluido',
        bairro: 'Santa Rita',
        endereco: 'R. Afonso Pena, nº 210'
      });
    expect(recreated.status).toBe(201);
  });

  it('blocks HTTP 409 on PUT /api/clients/:id when colliding with another active client, while allowing self-edit without false positive', async () => {
    const c1 = await request(server)
      .post('/api/clients')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        razao_social: 'Lanchonete Alfa',
        bairro: 'Ilha dos Araújos',
        endereco: 'Rua Rio de Janeiro, 10'
      });
    expect(c1.status).toBe(201);

    const c2 = await request(server)
      .post('/api/clients')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        razao_social: 'Lanchonete Alfa',
        bairro: 'Ilha dos Araújos',
        endereco: 'Rua Rio de Janeiro, 20'
      });
    expect(c2.status).toBe(201);
    const c2Id = c2.body.item.id;

    // Self-edit keeping equivalent address/name must succeed (200)
    const selfUpdate = await request(server)
      .put(`/api/clients/${c2Id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        telefone: '33988776655',
        endereco: 'R. Rio de Janeiro, nº 20'
      });
    expect(selfUpdate.status).toBe(200);

    // Editing c2 to match c1 must fail with 409
    const collideUpdate = await request(server)
      .put(`/api/clients/${c2Id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        endereco: 'R. Rio de Janeiro, nº 10'
      });
    expect(collideUpdate.status).toBe(409);
    expect(collideUpdate.body.error).toBe(EXPECTED_ERROR);
  });

  it('blocks HTTP 409 on PUT /api/store/profile when changing address to collide with another active client', async () => {
    const existing = await request(server)
      .post('/api/clients')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        razao_social: 'Cliente Loja Colisao',
        nome_fantasia: 'Cliente Loja Colisao',
        bairro: 'Centro',
        endereco: 'Rua Marechal Deodoro, 500'
      });
    expect(existing.status).toBe(201);

    const reg = await request(server)
      .post('/api/store/register')
      .send({
        nome: 'Cliente Loja Colisao',
        email: 'lojacolisao@xiquim.local',
        password: 'Password123!',
        telefone: '33999112233',
        bairro: 'Centro',
        endereco: 'Rua Marechal Deodoro, 501'
      });
    expect(reg.status).toBe(201);
    const webToken = reg.body.token;

    // Self-profile update without collision must succeed
    const selfOk = await request(server)
      .put('/api/store/profile')
      .set('Authorization', `Bearer ${webToken}`)
      .send({
        telefone: '33999112244',
        bairro: 'Centro',
        endereco: 'R. Marechal Deodoro, nº 501'
      });
    expect(selfOk.status).toBe(200);

    // Profile update colliding with existing client must fail with 409
    const collideProfile = await request(server)
      .put('/api/store/profile')
      .set('Authorization', `Bearer ${webToken}`)
      .send({
        telefone: '33999112244',
        bairro: 'centro',
        endereco: 'R. Marechal Deodoro, nº 500'
      });
    expect(collideProfile.status).toBe(409);
    expect(collideProfile.body.error).toBe(EXPECTED_ERROR);
  });
});

describe('Frontend Offline Rejection Feedback for /api/clients (public/role.js)', () => {
  function createMockIndexedDB() {
    const dbs = new Map();
    const getDb = (name) => {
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
                map.set(storeName === 'queue' ? value.id : key, structuredClone(value));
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
    };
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

  function createEl(tag = 'div', id = '') {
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
      addEventListener: () => {}
    };
  }

  it('marks 409 /api/clients sync error, renders alert card, allows fix/discard, and re-renders on syncOfflineQueue', async () => {
    const roleCode = fs.readFileSync(path.resolve(process.cwd(), 'public/role.js'), 'utf8');
    const storageMap = new Map();
    const elementsById = new Map();
    const alerts = [];
    const body = createEl('body');
    body.dataset.role = 'Vendedor Externo';
    body.appendChild = (el) => { if (el?.id) elementsById.set(el.id, el); return el; };

    let bodyHtml = '';
    Object.defineProperty(body, 'innerHTML', {
      get: () => bodyHtml,
      set: (val) => {
        bodyHtml = String(val || '');
        for (const id of ['roleLoginForm', 'sellerClientsContent', 'sellerOfflineClientErrors', 'sellerClientForm', 'sellerClientCount']) {
          if (bodyHtml.includes(`id="${id}"`)) {
            if (!elementsById.has(id)) elementsById.set(id, createEl('div', id));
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
      createElement: (tag) => createEl(tag),
      getElementById: (id) => elementsById.get(id) || null,
      querySelector: (sel) => (sel.startsWith('#') ? elementsById.get(sel.slice(1)) || null : null),
      querySelectorAll: () => [],
      addEventListener: () => {}
    };

    const indexedDB = createMockIndexedDB();
    const navigator = { onLine: true, geolocation: null };
    let fetchHandler = async (url, opts) => {
      if (String(url).endsWith('/api/clients') && String(opts?.method || 'GET').toUpperCase() === 'POST') {
        return {
          ok: false,
          status: 409,
          headers: { get: () => 'application/json' },
          json: async () => ({ error: EXPECTED_ERROR, code: 'DUPLICATE_CLIENT' })
        };
      }
      return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => ({ items: [] }) };
    };

    const sandbox = {
      console, Date, Math, JSON, Map, Set, Array, Object, Number, String, Boolean, RegExp, Error, TypeError, Promise, Intl, URL, TextEncoder, TextDecoder, Uint8Array,
      encodeURIComponent, decodeURIComponent,
      btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
      atob: (s) => Buffer.from(s, 'base64').toString('binary'),
      crypto: { randomUUID: () => crypto.randomUUID() },
      localStorage: {
        getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
        setItem: (k, v) => storageMap.set(k, String(v)),
        removeItem: (k) => storageMap.delete(k),
        clear: () => storageMap.clear(),
        get length() { return storageMap.size; },
        key: (i) => [...storageMap.keys()][i] ?? null
      },
      navigator,
      document,
      indexedDB,
      FormData: class MockFormData {
        constructor(form) { this._entries = Object.entries(form?._values || {}); }
        [Symbol.iterator]() { return this._entries[Symbol.iterator](); }
      },
      HTMLFormElement: class {},
      alert: (m) => alerts.push(String(m)),
      confirm: () => true,
      fetch: (...args) => fetchHandler(...args),
      setTimeout: (fn, ms) => (ms === 1200 ? 0 : setTimeout(fn, Math.min(ms || 0, 10))),
      clearTimeout,
      requestAnimationFrame: (fn) => fn(),
      addEventListener: () => {},
      removeEventListener: () => {},
      scrollTo: () => {},
      location: { protocol: 'http:', origin: 'http://localhost:3000' }
    };
    sandbox.window = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(roleCode, sandbox, { filename: 'public/role.js' });
    vm.runInContext(`
      token = 'test-seller-jwt';
      me = { id: 'vend-off-1', nome: 'Vendedor Offline', role: 'seller', email: 'v@local' };
      localStorage.setItem('xv_token', token);
      localStorage.setItem('xv_user', JSON.stringify(me));
    `, sandbox);

    // Queue a duplicate client while offline
    navigator.onLine = false;
    const queued = await sandbox.api('/api/clients', {
      method: 'POST',
      body: JSON.stringify({
        nome_fantasia: 'Mercado Duplicado',
        razao_social: 'Mercado Duplicado Ltda',
        endereco: 'Rua das Palmeiras, nº 50 - Casa A',
        bairro: 'Centro'
      })
    });
    expect(queued.offline).toBe(true);

    // Render seller screen and sync online with 409 response
    navigator.onLine = true;
    await sandbox.seller();
    await sandbox.syncOfflineQueue();

    const contentHtml = elementsById.get('sellerClientsContent').innerHTML;
    expect(contentHtml).toContain('Cadastro de cliente rejeitado na sincronização');
    expect(contentHtml).toContain('Mercado Duplicado');
    expect(contentHtml).toContain(EXPECTED_ERROR);
    expect(contentHtml).toContain('Corrigir dados');
    expect(contentHtml).toContain('Descartar');

    // Clicking "Corrigir dados" opens sellerNewClient prefilled
    await sandbox.fixOfflineClientError(queued.queued_id);
    expect(bodyHtml).toContain('Corrigir cliente');
    expect(bodyHtml).toContain('Mercado Duplicado');
    expect(bodyHtml).toContain('Rua, número e complemento (ex.: casa A, apto 2)');

    // Submitting corrected data removes error item from queue
    fetchHandler = async () => ({
      ok: true,
      status: 201,
      headers: { get: () => 'application/json' },
      json: async () => ({ item: { id: 'cli-new-1' } })
    });
    const formEl = elementsById.get('sellerClientForm');
    formEl._values = {
      nome_fantasia: 'Mercado Duplicado',
      razao_social: 'Mercado Duplicado Ltda',
      endereco: 'Rua das Palmeiras, nº 50 - Casa B',
      bairro: 'Centro',
      cidade: 'Governador Valadares',
      estado: 'MG'
    };
    await formEl.onsubmit({ preventDefault: () => {}, currentTarget: formEl });
    const remaining = await sandbox.offlineQueueGetAll();
    expect(remaining).toHaveLength(0);

    // Also verify discardOfflineClientError removes an error item
    navigator.onLine = false;
    const q2 = await sandbox.api('/api/clients', {
      method: 'POST',
      body: JSON.stringify({ nome_fantasia: 'Para Descartar', endereco: 'Rua X, 1', bairro: 'Centro' })
    });
    await sandbox.discardOfflineClientError(q2.queued_id);
    expect(await sandbox.offlineQueueGetAll()).toHaveLength(0);
  });
});
