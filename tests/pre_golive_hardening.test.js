import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import request from 'supertest';
import { server, broadcastEvent } from '../server.js';
import { db, STORAGE } from '../src/db.js';
import { hashPassword } from '../src/auth.js';

function ensureUser({ id, nome, email, role, ativo = 1, telefone = '33999990000' }) {
  const existing = db.prepare('SELECT id FROM usuarios WHERE email=?').get(email);
  if (!existing) {
    db.prepare(
      'INSERT INTO usuarios (id, nome, email, senha_hash, role, ativo, telefone) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(id, nome, email, hashPassword('Pass123456!'), role, ativo, telefone);
    return id;
  }
  db.prepare('UPDATE usuarios SET role=?, ativo=? WHERE id=?').run(role, ativo, existing.id);
  return existing.id;
}

async function login(email) {
  const res = await request(server)
    .post('/api/auth/login')
    .send({ email, password: 'Pass123456!' });
  expect(res.status).toBe(200);
  return res.body.token;
}

function connectSse(port, ticket) {
  return new Promise((resolve, reject) => {
    const events = [];
    let buffer = '';
    let connected = false;
    const req = http.get(`http://127.0.0.1:${port}/api/events?ticket=${encodeURIComponent(ticket)}`, (res) => {
      if (res.statusCode !== 200) {
        reject(new Error(`SSE status ${res.statusCode}`));
        return;
      }
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        buffer += chunk;
        if (!connected && buffer.includes(': connected')) {
          connected = true;
          resolve({
            events,
            close: () => {
              try { res.destroy(); } catch { }
              try { req.destroy(); } catch { }
            }
          });
        }
        let idx;
        while ((idx = buffer.indexOf('\n\n')) !== -1) {
          const frame = buffer.slice(0, idx);
          buffer = buffer.slice(idx + 2);
          for (const line of frame.split('\n')) {
            if (line.startsWith('data: ')) {
              try {
                events.push(JSON.parse(line.slice(6)));
              } catch { }
            }
          }
        }
      });
    });
    req.on('error', (err) => {
      if (!connected) reject(err);
    });
  });
}

describe('Bloco 0: Pre-Go-Live Hardening', () => {
  let adminToken;
  let sellerToken;
  let cashierToken;
  let driverToken;
  let webAToken;
  let webBToken;
  let webAUserId;
  let webBUserId;
  let clientAId;
  let clientBId;
  let productId;

  beforeAll(async () => {
    ensureUser({ id: 'pgl-admin-1', nome: 'PGL Admin', email: 'pgl-admin@xiquim.local', role: 'admin' });
    ensureUser({ id: 'pgl-seller-1', nome: 'PGL Seller', email: 'pgl-seller@xiquim.local', role: 'seller' });
    ensureUser({ id: 'pgl-cashier-1', nome: 'PGL Cashier', email: 'pgl-cashier@xiquim.local', role: 'cashier' });
    ensureUser({ id: 'pgl-driver-1', nome: 'PGL Driver', email: 'pgl-driver@xiquim.local', role: 'driver' });
    webAUserId = ensureUser({ id: 'pgl-web-a', nome: 'Web Cliente A', email: 'pgl-weba@xiquim.local', role: 'web_client' });
    webBUserId = ensureUser({ id: 'pgl-web-b', nome: 'Web Cliente B', email: 'pgl-webb@xiquim.local', role: 'web_client' });

    clientAId = 'pgl-client-a';
    clientBId = 'pgl-client-b';

    db.prepare(`
      INSERT OR IGNORE INTO clientes (id, razao_social, nome_fantasia, cnpj_cpf, email, telefone, endereco, bairro, cidade, estado, ativo)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
    `).run(clientAId, 'Cliente Web A', 'Cliente Web A', 'WEB-PGL-A', 'pgl-weba@xiquim.local', '33999990001', 'Rua A, 100', 'Centro', 'Governador Valadares', 'MG');

    db.prepare(`
      INSERT OR IGNORE INTO clientes (id, razao_social, nome_fantasia, cnpj_cpf, email, telefone, endereco, bairro, cidade, estado, ativo)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
    `).run(clientBId, 'Cliente Web B', 'Cliente Web B', 'WEB-PGL-B', 'pgl-webb@xiquim.local', '33999990002', 'Rua B, 200', 'Centro', 'Governador Valadares', 'MG');

    db.prepare('INSERT OR REPLACE INTO usuario_clientes (usuario_id, cliente_id) VALUES (?, ?)').run(webAUserId, clientAId);
    db.prepare('INSERT OR REPLACE INTO usuario_clientes (usuario_id, cliente_id) VALUES (?, ?)').run(webBUserId, clientBId);

    adminToken = await login('pgl-admin@xiquim.local');
    sellerToken = await login('pgl-seller@xiquim.local');
    cashierToken = await login('pgl-cashier@xiquim.local');
    driverToken = await login('pgl-driver@xiquim.local');
    webAToken = await login('pgl-weba@xiquim.local');
    webBToken = await login('pgl-webb@xiquim.local');

    const prodRes = await request(server)
      .post('/api/products')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ nome: 'Produto Hardening PGL', preco_base: 25 });
    expect(prodRes.status).toBe(201);
    productId = prodRes.body.item.id;

    const stockRes = await request(server)
      .post(`/api/stock/${productId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ tipo: 'ENTRADA', delta: 200 });
    expect(stockRes.status).toBe(200);
  });

  afterAll(() => {
    server.close();
  });

  it('1. Boot does not reset WEB order pagamento_status=RECEBIDO and new WEB orders still default to NAO_RECEBIDO', async () => {
    const createRes = await request(server)
      .post('/api/orders')
      .set('Authorization', `Bearer ${webAToken}`)
      .send({
        cliente_id: clientAId,
        itens: [{ produto_id: productId, quantidade: 1 }],
        origem: 'WEB',
        forma_pagamento: 'PIX',
        pagamento_status: 'RECEBIDO',
        modalidade_entrega: 'ENTREGA'
      });
    expect(createRes.status).toBe(201);
    const orderId = createRes.body.item.id;
    expect(createRes.body.item.pagamento_status).toBe('NAO_RECEBIDO');

    const toggleRes = await request(server)
      .post(`/api/orders/${orderId}/toggle-payment`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ pagamento_status: 'RECEBIDO' });
    expect(toggleRes.status).toBe(200);
    expect(toggleRes.body.item.pagamento_status).toBe('RECEBIDO');

    await import(`../server.js?bootCheck=${Date.now()}`);

    const afterBoot = db.prepare('SELECT pagamento_status FROM pedidos WHERE id=?').get(orderId);
    expect(afterBoot.pagamento_status).toBe('RECEBIDO');
  });

  it('2. Restricts GET /api/price-tables/:id/details to admin only (403 for web_client and other non-admin roles)', async () => {
    const ptRes = await request(server)
      .post('/api/price-tables')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ nome: 'Tabela PGL Privada', itens: [{ produto_id: productId, preco: 20 }] });
    expect(ptRes.status).toBe(201);
    const tableId = ptRes.body.item.id;

    await request(server)
      .post('/api/price-tables/apply')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ tabela_id: tableId, target: 'INDIVIDUAL', cliente_id: clientAId });

    for (const token of [webAToken, sellerToken, cashierToken, driverToken]) {
      const forbiddenRes = await request(server)
        .get(`/api/price-tables/${tableId}/details`)
        .set('Authorization', `Bearer ${token}`);
      expect(forbiddenRes.status).toBe(403);
      expect(forbiddenRes.body.clients).toBeUndefined();
      expect(forbiddenRes.body.kpis).toBeUndefined();
    }

    const adminRes = await request(server)
      .get(`/api/price-tables/${tableId}/details`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(adminRes.status).toBe(200);
    expect(adminRes.body.table.id).toBe(tableId);
    expect(Array.isArray(adminRes.body.clients)).toBe(true);
  });

  it('3. Immediately rejects deactivated user (ativo=0) with 401/403 on /api/me, /api/products, /api/promotions, /api/categories and /storage/*', async () => {
    const userId = ensureUser({
      id: 'pgl-deact-user',
      nome: 'Usuario Desativado Teste',
      email: 'pgl-deact@xiquim.local',
      role: 'web_client',
      ativo: 1
    });
    const deactClientId = 'pgl-client-deact';
    db.prepare(`
      INSERT OR IGNORE INTO clientes (id, razao_social, nome_fantasia, cnpj_cpf, email, telefone, endereco, bairro, cidade, estado, ativo)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
    `).run(deactClientId, 'Cliente Deact', 'Cliente Deact', 'WEB-PGL-DEACT', 'pgl-deact@xiquim.local', '33999990009', 'Rua C, 300', 'Centro', 'Governador Valadares', 'MG');
    db.prepare('INSERT OR REPLACE INTO usuario_clientes (usuario_id, cliente_id) VALUES (?, ?)').run(userId, deactClientId);

    const token = await login('pgl-deact@xiquim.local');
    const orderRes = await request(server)
      .post('/api/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({
        cliente_id: deactClientId,
        itens: [{ produto_id: productId, quantidade: 1 }],
        origem: 'WEB',
        modalidade_entrega: 'ENTREGA'
      });
    expect(orderRes.status).toBe(201);
    const pdfPath = orderRes.body.item.pdf_path;
    expect(pdfPath).toBeTruthy();

    for (const routePath of ['/api/me', '/api/products', '/api/promotions', '/api/categories', `/storage/${pdfPath}`]) {
      const okRes = await request(server).get(routePath).set('Authorization', `Bearer ${token}`);
      expect(okRes.status).toBe(200);
    }

    db.prepare('UPDATE usuarios SET ativo=0 WHERE id=?').run(userId);

    for (const routePath of ['/api/me', '/api/products', '/api/promotions', '/api/categories', `/storage/${pdfPath}`]) {
      const blockedRes = await request(server).get(routePath).set('Authorization', `Bearer ${token}`);
      expect([401, 403]).toContain(blockedRes.status);
    }
  });

  it('4. Enforces dedicated rate limit of 15 req/min per IP on POST /api/store/register returning 429 on 16th request', async () => {
    for (let i = 1; i <= 15; i++) {
      const res = await request(server)
        .post('/api/store/register')
        .send({
          nome: `Cliente Rate ${i}`,
          email: `pgl-rate-${i}-${Date.now()}@xiquim.local`,
          password: 'Password123!',
          endereco: `Rua Teste, ${i}`,
          bairro: 'Centro',
          telefone: '33999991111'
        });
      expect(res.status).toBe(201);
    }

    const limitedRes = await request(server)
      .post('/api/store/register')
      .send({
        nome: 'Cliente Rate 16',
        email: `pgl-rate-16-${Date.now()}@xiquim.local`,
        password: 'Password123!',
        endereco: 'Rua Teste, 16',
        bairro: 'Centro',
        telefone: '33999991111'
      });
    expect(limitedRes.status).toBe(429);
    expect(limitedRes.body.error).toBeDefined();
  });

  it('5. Handles concurrent POST /api/logistics/loading-list/orders-pdf without overwriting or leaving orphan temp files', async () => {
    const order1Res = await request(server)
      .post('/api/orders')
      .set('Authorization', `Bearer ${webAToken}`)
      .send({
        cliente_id: clientAId,
        itens: [{ produto_id: productId, quantidade: 2 }],
        origem: 'WEB',
        modalidade_entrega: 'ENTREGA'
      });
    expect(order1Res.status).toBe(201);

    const order2Res = await request(server)
      .post('/api/orders')
      .set('Authorization', `Bearer ${webBToken}`)
      .send({
        cliente_id: clientBId,
        itens: [{ produto_id: productId, quantidade: 1 }],
        origem: 'WEB',
        modalidade_entrega: 'ENTREGA'
      });
    expect(order2Res.status).toBe(201);

    const binaryParser = (res, callback) => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => callback(null, Buffer.concat(chunks)));
    };

    const [pdfRes1, pdfRes2] = await Promise.all([
      request(server)
        .post('/api/logistics/loading-list/orders-pdf')
        .set('Authorization', `Bearer ${adminToken}`)
        .buffer(true)
        .parse(binaryParser)
        .send({ pedido_ids: [order1Res.body.item.id] }),
      request(server)
        .post('/api/logistics/loading-list/orders-pdf')
        .set('Authorization', `Bearer ${adminToken}`)
        .buffer(true)
        .parse(binaryParser)
        .send({ pedido_ids: [order2Res.body.item.id] })
    ]);

    for (const res of [pdfRes1, pdfRes2]) {
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toContain('application/pdf');
      expect(Buffer.isBuffer(res.body)).toBe(true);
      expect(res.body.subarray(0, 5).toString('utf8')).toBe('%PDF-');
    }

    const pdfFiles = fs.readdirSync(path.join(STORAGE, 'pdfs'));
    expect(pdfFiles.some(name => name.startsWith('bulk-orders-') || name === 'bulk_orders.pdf')).toBe(false);
  });

  it('6. Isolates SSE orders_changed events so web_client B never receives events for Client A orders', async () => {
    if (!server.listening) {
      await new Promise(resolve => server.listen(0, resolve));
    }
    const port = server.address().port;

    const getTicket = async (token) => {
      const res = await request(server).post('/api/events/ticket').set('Authorization', `Bearer ${token}`);
      expect(res.status).toBe(201);
      return res.body.ticket;
    };

    const [ticketAdmin, ticketA, ticketB] = await Promise.all([
      getTicket(adminToken),
      getTicket(webAToken),
      getTicket(webBToken)
    ]);

    const [streamAdmin, streamA, streamB] = await Promise.all([
      connectSse(port, ticketAdmin),
      connectSse(port, ticketA),
      connectSse(port, ticketB)
    ]);

    try {
      const orderARes = await request(server)
        .post('/api/orders')
        .set('Authorization', `Bearer ${webAToken}`)
        .send({
          cliente_id: clientAId,
          itens: [{ produto_id: productId, quantidade: 1 }],
          origem: 'WEB',
          modalidade_entrega: 'ENTREGA'
        });
      expect(orderARes.status).toBe(201);
      const orderAId = orderARes.body.item.id;

      const statusRes = await request(server)
        .post(`/api/orders/${orderAId}/status`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ status: 'SEPARACAO' });
      expect(statusRes.status).toBe(200);

      // Also verify batch ids filtering via broadcastEvent
      const orderBRes = await request(server)
        .post('/api/orders')
        .set('Authorization', `Bearer ${webBToken}`)
        .send({
          cliente_id: clientBId,
          itens: [{ produto_id: productId, quantidade: 1 }],
          origem: 'WEB',
          modalidade_entrega: 'ENTREGA'
        });
      expect(orderBRes.status).toBe(201);
      const orderBId = orderBRes.body.item.id;

      // Clear prior arrays before testing isolation specifically for a fresh event on A and batch on [A, B]
      await new Promise(resolve => setTimeout(resolve, 150));

      const adminOrderAEvents = streamAdmin.events.filter(e => e.type === 'orders_changed' && e.payload?.id === orderAId);
      const webAOrderAEvents = streamA.events.filter(e => e.type === 'orders_changed' && e.payload?.id === orderAId);
      const webBOrderAEvents = streamB.events.filter(e => e.type === 'orders_changed' && (e.payload?.id === orderAId || (Array.isArray(e.payload?.ids) && e.payload.ids.includes(orderAId))));
      const webBOrderBEvents = streamB.events.filter(e => e.type === 'orders_changed' && e.payload?.id === orderBId);

      expect(adminOrderAEvents.length).toBeGreaterThanOrEqual(1);
      expect(webAOrderAEvents.length).toBeGreaterThanOrEqual(1);
      expect(webBOrderAEvents.length).toBe(0);
      expect(webBOrderBEvents.length).toBeGreaterThanOrEqual(1);

      // Verify internal routing fields are never leaked in SSE payloads
      for (const evt of [...streamAdmin.events, ...streamA.events, ...streamB.events]) {
        expect(evt.payload?._targetWebUserIds).toBeUndefined();
        expect(evt.payload?._clientSub).toBeUndefined();
      }

      // Also test broadcastEvent with ids array directly
      const bCountBefore = streamB.events.length;
      broadcastEvent('orders_changed', { ids: [orderAId, orderBId], status: 'CONCLUIDO', _targetWebUserIds: [webAUserId] });
      await new Promise(resolve => setTimeout(resolve, 100));
      const newBEvents = streamB.events.slice(bCountBefore).filter(e => e.type === 'orders_changed');
      expect(newBEvents.length).toBe(1);
      expect(newBEvents[0].payload.ids).toEqual([orderBId]);
    } finally {
      streamAdmin.close();
      streamA.close();
      streamB.close();
    }
  });
});
