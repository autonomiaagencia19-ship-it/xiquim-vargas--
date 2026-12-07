import http from 'node:http';
import { jest } from '@jest/globals';
import request from 'supertest';
import { server } from '../server.js';
import { db } from '../src/db.js';
import { hashPassword } from '../src/auth.js';
import { getBrasiliaIsoDate, addDaysIso } from '../src/timezone.js';

const BASE_SCHEDULE_SEG_SEX = [
  {
    dia: 'segunda',
    dia_nome: 'Segunda-feira',
    ativo: true,
    motorista_id: null,
    motorista_nome: null,
    bairros: ['Centro', 'São Geraldo', 'Vila Mariana', 'Vila Isa', 'Belvedere']
  },
  {
    dia: 'terca',
    dia_nome: 'Terça-feira',
    ativo: true,
    motorista_id: null,
    motorista_nome: null,
    bairros: ['Centro', 'São Geraldo', 'Vila Mariana', 'Altinópolis', 'Esplanada']
  },
  {
    dia: 'quarta',
    dia_nome: 'Quarta-feira',
    ativo: true,
    motorista_id: null,
    motorista_nome: null,
    bairros: ['Centro', 'São Geraldo', 'Vila Mariana', 'Jardim do Trevo', 'Santa Paula']
  },
  {
    dia: 'quinta',
    dia_nome: 'Quinta-feira',
    ativo: true,
    motorista_id: null,
    motorista_nome: null,
    bairros: ['Centro', 'São Geraldo', 'Vila Mariana', 'Santa Rita', 'Vila Rica']
  },
  {
    dia: 'sexta',
    dia_nome: 'Sexta-feira',
    ativo: true,
    motorista_id: null,
    motorista_nome: null,
    bairros: ['Centro', 'São Geraldo', 'Vila Mariana', 'Palmeiras', 'Carapina']
  },
  {
    dia: 'sabado',
    dia_nome: 'Sábado',
    ativo: false,
    motorista_id: null,
    motorista_nome: null,
    bairros: []
  }
];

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

function setFakeDateOnly(isoTimestamp) {
  jest.useFakeTimers({
    doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance', 'hrtime']
  });
  jest.setSystemTime(new Date(isoTimestamp));
}

describe('Bloco 2: Backend APIs, Previsão Pública, Configurações, Zero-DDL e Expedição Web + Alertas', () => {
  let adminToken;
  let sellerToken;
  let driverToken;
  let webAToken;
  let webBToken;
  let driverId;
  let webAUserId;
  let webBUserId;
  let clientCentroId;
  let clientNoAddrId;
  let clientBId;
  let productId;

  async function resetScheduleAndSettings(schedule = BASE_SCHEDULE_SEG_SEX, settings = {}) {
    const res = await request(server)
      .post('/api/logistics/delivery-routes-config')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        schedule,
        settings: {
          'delivery.same_day_enabled': '1',
          'delivery.same_day_cutoff_weekday': '11:00',
          'delivery.same_day_cutoff_saturday': '10:00',
          'delivery.fixed_route_prev_day_cutoff': '14:00',
          'delivery.holidays_enabled': '1',
          'delivery.holidays': [],
          'delivery.review_alert_enabled': '1',
          'delivery.review_alert_interval_min': 15,
          'delivery.review_alert_time_weekday': '11:30',
          'delivery.review_alert_time_saturday': '10:30',
          'store.pickup_enabled': '1',
          'store.pickup_hours_text': 'Segunda a Sexta: 07:30 às 17:30 | Sábado: 07:30 às 12:00',
          'store.pickup_address_note': 'Retirada no balcão da loja física após confirmação da separação.',
          ...settings
        }
      });
    expect(res.status).toBe(200);
    return res.body;
  }

  beforeAll(async () => {
    ensureUser({ id: 'b2-admin-1', nome: 'Admin Bloco 2', email: 'b2-admin@xiquim.local', role: 'admin' });
    ensureUser({ id: 'b2-seller-1', nome: 'Vendedor Bloco 2', email: 'b2-seller@xiquim.local', role: 'seller' });
    driverId = ensureUser({ id: 'b2-driver-1', nome: 'Motorista Bloco 2', email: 'b2-driver@xiquim.local', role: 'driver' });
    webAUserId = ensureUser({ id: 'b2-web-a', nome: 'Cliente Web A', email: 'b2-weba@xiquim.local', role: 'web_client' });
    webBUserId = ensureUser({ id: 'b2-web-b', nome: 'Cliente Web B', email: 'b2-webb@xiquim.local', role: 'web_client' });

    clientCentroId = 'b2-client-centro';
    clientNoAddrId = 'b2-client-noaddr';
    clientBId = 'b2-client-b';

    db.prepare(`
      INSERT OR IGNORE INTO clientes (id, razao_social, nome_fantasia, cnpj_cpf, email, telefone, endereco, bairro, cidade, estado, latitude, longitude, ativo)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, 1)
    `).run(clientCentroId, 'Mercado Centro Ltda', 'Mercado Centro', 'WEB-B2-CENTRO', 'b2-weba@xiquim.local', '33988880001', 'Rua Israel Pinheiro, 1200', 'Centro', 'Governador Valadares', 'MG');

    db.prepare(`
      INSERT OR IGNORE INTO clientes (id, razao_social, nome_fantasia, cnpj_cpf, email, telefone, endereco, bairro, cidade, estado, latitude, longitude, ativo)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, 1)
    `).run(clientNoAddrId, 'Cliente Sem Endereco', 'Sem Endereco', 'WEB-B2-NOADDR', 'b2-noaddr@xiquim.local', '33988880002', '', 'Centro', 'Governador Valadares', 'MG');

    db.prepare(`
      INSERT OR IGNORE INTO clientes (id, razao_social, nome_fantasia, cnpj_cpf, email, telefone, endereco, bairro, cidade, estado, latitude, longitude, ativo)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, 1)
    `).run(clientBId, 'Padaria Altinopolis Ltda', 'Padaria Altinopolis', 'WEB-B2-B', 'b2-webb@xiquim.local', '33988880003', 'Rua Principal, 45', 'Altinópolis', 'Governador Valadares', 'MG');

    db.prepare('INSERT OR REPLACE INTO usuario_clientes (usuario_id, cliente_id) VALUES (?, ?)').run(webAUserId, clientCentroId);
    db.prepare('INSERT OR REPLACE INTO usuario_clientes (usuario_id, cliente_id) VALUES (?, ?)').run(webBUserId, clientBId);

    adminToken = await login('b2-admin@xiquim.local');
    sellerToken = await login('b2-seller@xiquim.local');
    driverToken = await login('b2-driver@xiquim.local');
    webAToken = await login('b2-weba@xiquim.local');
    webBToken = await login('b2-webb@xiquim.local');

    const prodRes = await request(server)
      .post('/api/products')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ nome: 'Refrigerante Guaraná 2L Bloco2', preco_base: 40 });
    expect(prodRes.status).toBe(201);
    productId = prodRes.body.item.id;

    const stockRes = await request(server)
      .post(`/api/stock/${productId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ tipo: 'ENTRADA', delta: 500 });
    expect(stockRes.status).toBe(200);

    await resetScheduleAndSettings();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  afterAll(() => {
    server.close();
  });

  it('1. GET /api/delivery/forecast público atende Centro, São Geraldo, Vila Mariana (corte 11:00), rota fixa (corte 14:00 dia anterior) e sábado inativo/ativo', async () => {
    await resetScheduleAndSettings();

    // Quarta-feira 10:59 Brasília (antes do corte das 11:00)
    setFakeDateOnly('2026-12-09T13:59:00.000Z');
    for (const bairro of ['Centro', 'São Geraldo', 'Vila Mariana']) {
      const res = await request(server).get(`/api/delivery/forecast?bairro=${encodeURIComponent(bairro)}`);
      expect(res.status).toBe(200);
      expect(res.body.covered).toBe(true);
      expect(res.body.is_daily).toBe(true);
      expect(res.body.is_today).toBe(true);
      expect(res.body.after_cutoff).toBe(false);
      expect(res.body.cutoff_time).toBe('11:00');
      expect(res.body.data_prevista).toBe('2026-12-09');
      expect(res.body.dia).toBe('quarta');
    }

    // Quarta-feira 11:00 Brasília (exatamente no corte das 11:00 -> próximo dia)
    setFakeDateOnly('2026-12-09T14:00:00.000Z');
    const centroAfter = await request(server).get('/api/delivery/forecast?bairro=Centro');
    expect(centroAfter.status).toBe(200);
    expect(centroAfter.body.is_daily).toBe(true);
    expect(centroAfter.body.is_today).toBe(false);
    expect(centroAfter.body.after_cutoff).toBe(true);
    expect(centroAfter.body.cutoff_time).toBe('11:00');
    expect(centroAfter.body.data_prevista).toBe('2026-12-10');

    // Bairro de rota fixa (Santa Rita -> quinta-feira): quarta 13:59 entra em quinta 10/12; quarta 14:00 vai para quinta 17/12
    setFakeDateOnly('2026-12-09T16:59:00.000Z');
    const fixedBefore = await request(server).get(`/api/delivery/forecast?bairro=${encodeURIComponent('Santa Rita')}`);
    expect(fixedBefore.status).toBe(200);
    expect(fixedBefore.body.is_daily).toBe(false);
    expect(fixedBefore.body.cutoff_time).toBe('14:00');
    expect(fixedBefore.body.after_cutoff).toBe(false);
    expect(fixedBefore.body.data_prevista).toBe('2026-12-10');

    setFakeDateOnly('2026-12-09T17:00:00.000Z');
    const fixedAfter = await request(server).get(`/api/delivery/forecast?bairro=${encodeURIComponent('Santa Rita')}`);
    expect(fixedAfter.status).toBe(200);
    expect(fixedAfter.body.is_daily).toBe(false);
    expect(fixedAfter.body.after_cutoff).toBe(true);
    expect(fixedAfter.body.data_prevista).toBe('2026-12-17');

    // Sexta 11:30 com sábado INATIVO -> pula para segunda 14/12
    setFakeDateOnly('2026-12-11T14:30:00.000Z');
    const satInactive = await request(server).get('/api/delivery/forecast?bairro=Centro');
    expect(satInactive.status).toBe(200);
    expect(satInactive.body.data_prevista).toBe('2026-12-14');
    expect(satInactive.body.dia).toBe('segunda');

    // Ativando sábado no cronograma -> sexta 11:30 vai para sábado 12/12
    jest.useRealTimers();
    const scheduleWithSat = BASE_SCHEDULE_SEG_SEX.map(d =>
      d.dia === 'sabado' ? { ...d, ativo: true, bairros: ['Centro', 'São Geraldo', 'Vila Mariana'] } : d
    );
    await resetScheduleAndSettings(scheduleWithSat);

    setFakeDateOnly('2026-12-11T14:30:00.000Z');
    const satActive = await request(server).get('/api/delivery/forecast?bairro=Centro');
    expect(satActive.status).toBe(200);
    expect(satActive.body.data_prevista).toBe('2026-12-12');
    expect(satActive.body.dia).toBe('sabado');

    // Sábado 09:59 (antes do corte de sábado 10:00) -> hoje sábado
    setFakeDateOnly('2026-12-12T12:59:00.000Z');
    const satMorning = await request(server).get('/api/delivery/forecast?bairro=Centro');
    expect(satMorning.status).toBe(200);
    expect(satMorning.body.is_today).toBe(true);
    expect(satMorning.body.cutoff_time).toBe('10:00');
    expect(satMorning.body.data_prevista).toBe('2026-12-12');

    jest.useRealTimers();
    await resetScheduleAndSettings();
  });

  it('2. POST /api/orders WEB + ENTREGA carimba Zero-DDL em observacoes (ignorando fraude do body) e GET /api/orders + detail expõem previsão', async () => {
    await resetScheduleAndSettings();
    setFakeDateOnly('2026-12-09T13:30:00.000Z'); // Quarta 10:30 Brasília -> entrega hoje 2026-12-09

    const createRes = await request(server)
      .post('/api/orders')
      .set('Authorization', `Bearer ${webAToken}`)
      .send({
        cliente_id: clientCentroId,
        origem: 'WEB',
        modalidade_entrega: 'ENTREGA',
        forma_pagamento: 'PIX',
        observacoes: 'Tocar campainha\nPrevisão de entrega: 01/01/2020 — Fraude do cliente',
        previsao_entrega_data: '2020-01-01',
        data_prevista: '2020-01-01',
        itens: [{ produto_id: productId, quantidade: 2 }]
      });

    expect(createRes.status).toBe(201);
    const created = createRes.body.item;
    expect(created.previsao_entrega_data).toBe('2026-12-09');
    expect(created.previsao_entrega_label).toBe('Hoje (Quarta-feira, 09/12)');
    expect(createRes.body.previsao_entrega_data).toBe('2026-12-09');
    expect(createRes.body.previsao_entrega_label).toBe('Hoje (Quarta-feira, 09/12)');
    expect(created.observacoes).toContain('Tocar campainha');
    expect(created.observacoes).toContain('Previsão de entrega: 09/12/2026 — Hoje (Quarta-feira, 09/12)');
    expect(created.observacoes).not.toContain('01/01/2020');

    const listRes = await request(server)
      .get('/api/orders')
      .set('Authorization', `Bearer ${webAToken}`);
    expect(listRes.status).toBe(200);
    const listed = listRes.body.items.find(o => o.id === created.id);
    expect(listed).toBeDefined();
    expect(listed.previsao_entrega_data).toBe('2026-12-09');
    expect(listed.previsao_entrega_label).toBe('Hoje (Quarta-feira, 09/12)');

    const detailRes = await request(server)
      .get(`/api/orders/${created.id}/detail`)
      .set('Authorization', `Bearer ${webAToken}`);
    expect(detailRes.status).toBe(200);
    expect(detailRes.body.order.previsao_entrega_data).toBe('2026-12-09');
    expect(detailRes.body.order.previsao_entrega_label).toBe('Hoje (Quarta-feira, 09/12)');
  });

  it('3. POST /api/orders WEB + RETIRADA grava Zero-DDL, respeita store.pickup_enabled=0 (400 PICKUP_DISABLED), não exige endereço e fica fora de grouped-orders', async () => {
    await resetScheduleAndSettings();

    // Verifica GET /api/store-config com delivery_rules, pickup e holidays_upcoming
    const futureHoliday = addDaysIso(getBrasiliaIsoDate(), 5);
    await resetScheduleAndSettings(BASE_SCHEDULE_SEG_SEX, {
      'delivery.holidays': [{ data: futureHoliday, descricao: 'Feriado Municipal Teste', ativo: true }]
    });

    const cfgRes = await request(server).get('/api/store-config');
    expect(cfgRes.status).toBe(200);
    expect(cfgRes.body.config).toBeDefined();
    expect(cfgRes.body.delivery_rules).toMatchObject({
      same_day_enabled: true,
      same_day_cutoff_weekday: '11:00',
      same_day_cutoff_saturday: '10:00',
      fixed_route_prev_day_cutoff: '14:00',
      active_days: ['segunda', 'terca', 'quarta', 'quinta', 'sexta']
    });
    expect(cfgRes.body.pickup).toMatchObject({
      enabled: true,
      hours_text: 'Segunda a Sexta: 07:30 às 17:30 | Sábado: 07:30 às 12:00'
    });
    expect(cfgRes.body.holidays_upcoming).toEqual([
      { data: futureHoliday, descricao: 'Feriado Municipal Teste' }
    ]);

    // Cria pedido WEB + RETIRADA para cliente SEM endereço (admin operando origem WEB)
    const pickupOrderRes = await request(server)
      .post('/api/orders')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        cliente_id: clientNoAddrId,
        origem: 'WEB',
        modalidade_entrega: 'RETIRADA',
        forma_pagamento: 'PIX',
        observacoes: 'Retiro após o almoço',
        itens: [{ produto_id: productId, quantidade: 1 }]
      });
    expect(pickupOrderRes.status).toBe(201);
    const pickupOrder = pickupOrderRes.body.item;
    expect(pickupOrder.modalidade_entrega).toBe('RETIRADA');
    expect(pickupOrder.previsao_entrega_data).toBeNull();
    expect(pickupOrder.previsao_entrega_label).toBe('Retirada na loja física');
    expect(pickupOrder.observacoes).toContain('Previsão de entrega: Retirada na loja física');
    expect(pickupOrder.observacoes).toContain('Segunda a Sexta: 07:30 às 17:30 | Sábado: 07:30 às 12:00');

    // Aprova para SEPARACAO e confirma que NÃO vaza em GET /api/logistics/grouped-orders
    const sepRes = await request(server)
      .post(`/api/orders/${pickupOrder.id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'SEPARACAO' });
    expect(sepRes.status).toBe(200);

    const groupedRes = await request(server)
      .get('/api/logistics/grouped-orders')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(groupedRes.status).toBe(200);
    const allGroupedIds = [
      ...groupedRes.body.grupos.flatMap(g => g.subgrupos.flatMap(sg => sg.pedidos.map(p => p.id))),
      ...groupedRes.body.em_rota.map(p => p.id)
    ];
    expect(allGroupedIds).not.toContain(pickupOrder.id);

    // Desabilita retirada -> deve retornar HTTP 400 com code PICKUP_DISABLED
    await resetScheduleAndSettings(BASE_SCHEDULE_SEG_SEX, { 'store.pickup_enabled': '0' });
    const blockedRes = await request(server)
      .post('/api/orders')
      .set('Authorization', `Bearer ${webAToken}`)
      .send({
        cliente_id: clientCentroId,
        origem: 'WEB',
        modalidade_entrega: 'RETIRADA',
        forma_pagamento: 'PIX',
        itens: [{ produto_id: productId, quantidade: 1 }]
      });
    expect(blockedRes.status).toBe(400);
    expect(blockedRes.body.code).toBe('PICKUP_DISABLED');

    // Reabilita retirada
    await resetScheduleAndSettings();
  });

  it('4. RBAC: seller e web_client recebem HTTP 403 em todos os novos endpoints administrativos', async () => {
    for (const token of [sellerToken, webAToken]) {
      const r1 = await request(server).get('/api/logistics/web-expedition').set('Authorization', `Bearer ${token}`);
      expect(r1.status).toBe(403);

      const r2 = await request(server).get('/api/logistics/web-review-alerts').set('Authorization', `Bearer ${token}`);
      expect(r2.status).toBe(403);

      const r3 = await request(server)
        .post('/api/logistics/orders/batch-approve-separation')
        .set('Authorization', `Bearer ${token}`)
        .send({ pedido_ids: ['fake-id'] });
      expect(r3.status).toBe(403);

      const r4 = await request(server)
        .post('/api/logistics/orders/fake-id/reschedule-forecast')
        .set('Authorization', `Bearer ${token}`)
        .send({ nova_data: getBrasiliaIsoDate(), motivo: 'Motivo de teste válido' });
      expect(r4.status).toBe(403);
    }
  });

  it('5. PUT /api/orders/:id preserva a linha canônica de previsão em observacoes após edição de texto livre', async () => {
    await resetScheduleAndSettings();
    setFakeDateOnly('2026-12-09T13:30:00.000Z');

    const createRes = await request(server)
      .post('/api/orders')
      .set('Authorization', `Bearer ${webAToken}`)
      .send({
        cliente_id: clientCentroId,
        origem: 'WEB',
        modalidade_entrega: 'ENTREGA',
        observacoes: 'Nota inicial',
        itens: [{ produto_id: productId, quantidade: 1 }]
      });
    expect(createRes.status).toBe(201);
    const orderId = createRes.body.item.id;
    jest.useRealTimers();

    const editRes = await request(server)
      .put(`/api/orders/${orderId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        itens: [{ produto_id: productId, quantidade: 2 }],
        observacoes: 'Entregar na portaria lateral'
      });
    expect(editRes.status).toBe(200);
    expect(editRes.body.item.observacoes).toContain('Entregar na portaria lateral');
    expect(editRes.body.item.observacoes).toContain('Previsão de entrega: 09/12/2026 — Hoje (Quarta-feira, 09/12)');
    expect(editRes.body.item.previsao_entrega_data).toBe('2026-12-09');
  });

  it('6. POST /api/logistics/orders/:id/reschedule-forecast valida motivo/status, grava audit_logs RESCHEDULE_WEB_FORECAST e não dispara routes_changed para motorista', async () => {
    await resetScheduleAndSettings();
    const hojeIso = getBrasiliaIsoDate();
    const novaData = addDaysIso(hojeIso, 2);

    const createRes = await request(server)
      .post('/api/orders')
      .set('Authorization', `Bearer ${webAToken}`)
      .send({
        cliente_id: clientCentroId,
        origem: 'WEB',
        modalidade_entrega: 'ENTREGA',
        itens: [{ produto_id: productId, quantidade: 1 }]
      });
    expect(createRes.status).toBe(201);
    const orderId = createRes.body.item.id;

    // Motivo curto -> 400
    const badReasonRes = await request(server)
      .post(`/api/logistics/orders/${orderId}/reschedule-forecast`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ nova_data: novaData, motivo: 'abc' });
    expect(badReasonRes.status).toBe(400);

    // Motivo vazio -> 400
    const emptyReasonRes = await request(server)
      .post(`/api/logistics/orders/${orderId}/reschedule-forecast`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ nova_data: novaData, motivo: '   ' });
    expect(emptyReasonRes.status).toBe(400);

    // Abre SSE como motorista e verifica que reschedule-forecast NÃO envia routes_changed
    const listenServer = server.listening ? server : server.listen(0);
    const port = listenServer.address().port;
    const drvTicketRes = await request(server).post('/api/events/ticket').set('Authorization', `Bearer ${driverToken}`);
    expect(drvTicketRes.status).toBe(201);
    const drvStream = await connectSse(port, drvTicketRes.body.ticket);

    try {
      const okRes = await request(server)
        .post(`/api/logistics/orders/${orderId}/reschedule-forecast`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ nova_data: novaData, motivo: 'Cliente solicitou entrega em outra data' });
      expect(okRes.status).toBe(200);
      expect(okRes.body.ok).toBe(true);
      expect(okRes.body.item.previsao_entrega_data).toBe(novaData);

      await new Promise(r => setTimeout(r, 120));
      expect(drvStream.events.some(ev => ev.type === 'routes_changed')).toBe(false);
    } finally {
      drvStream.close();
    }

    const auditRow = db.prepare("SELECT * FROM audit_logs WHERE action='RESCHEDULE_WEB_FORECAST' AND entity_id=? ORDER BY created_at DESC LIMIT 1").get(orderId);
    expect(auditRow).toBeDefined();
    const afterJson = JSON.parse(auditRow.after_json);
    expect(afterJson.nova_data).toBe(novaData);
    expect(afterJson.motivo).toBe('Cliente solicitou entrega em outra data');

    // Move pedido para ROTA -> tentativa de reprogramação deve retornar HTTP 409
    const routeRes = await request(server)
      .post('/api/logistics/routes')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ pedido_ids: [orderId], motorista_id: driverId });
    expect(routeRes.status).toBe(201);

    const inRouteRes = await request(server)
      .post(`/api/logistics/orders/${orderId}/reschedule-forecast`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ nova_data: addDaysIso(hojeIso, 3), motivo: 'Tentativa com pedido já em rota' });
    expect(inRouteRes.status).toBe(409);
  });

  it('7. POST /api/logistics/orders/batch-approve-separation aprova lote PENDENTE -> SEPARACAO e retorna skipped para já aprovado sem falhar lote', async () => {
    await resetScheduleAndSettings();

    const o1 = await request(server)
      .post('/api/orders')
      .set('Authorization', `Bearer ${webAToken}`)
      .send({ cliente_id: clientCentroId, origem: 'WEB', modalidade_entrega: 'ENTREGA', itens: [{ produto_id: productId, quantidade: 1 }] });
    const o2 = await request(server)
      .post('/api/orders')
      .set('Authorization', `Bearer ${webBToken}`)
      .send({ cliente_id: clientBId, origem: 'WEB', modalidade_entrega: 'ENTREGA', itens: [{ produto_id: productId, quantidade: 1 }] });
    expect(o1.status).toBe(201);
    expect(o2.status).toBe(201);

    // Aprova o2 antes para testar skipped no lote
    const preSep = await request(server)
      .post(`/api/orders/${o2.body.item.id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'SEPARACAO' });
    expect(preSep.status).toBe(200);

    const batchRes = await request(server)
      .post('/api/logistics/orders/batch-approve-separation')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ pedido_ids: [o1.body.item.id, o2.body.item.id, o1.body.item.id] });
    expect(batchRes.status).toBe(200);
    expect(batchRes.body.ok).toBe(true);
    expect(batchRes.body.approved_ids).toEqual([o1.body.item.id]);
    expect(batchRes.body.skipped).toHaveLength(1);
    expect(batchRes.body.skipped[0]).toMatchObject({
      id: o2.body.item.id,
      current_status: 'SEPARACAO'
    });

    const row1 = db.prepare('SELECT status FROM pedidos WHERE id=?').get(o1.body.item.id);
    expect(row1.status).toBe('SEPARACAO');

    const auditRow = db.prepare("SELECT action FROM audit_logs WHERE action='BATCH_APPROVE_WEB_SEPARATION' ORDER BY created_at DESC LIMIT 1").get();
    expect(auditRow).toBeDefined();
  });

  it('8. GET /api/logistics/web-expedition separa entrega_por_dia e retirada, calcula location_complete sem GPS e agrupa legado sem data', async () => {
    await resetScheduleAndSettings();

    // Cria pedido WEB + ENTREGA (cliente sem GPS mas endereço e bairro oficial -> location_complete: true)
    const entregaRes = await request(server)
      .post('/api/orders')
      .set('Authorization', `Bearer ${webAToken}`)
      .send({
        cliente_id: clientCentroId,
        origem: 'WEB',
        modalidade_entrega: 'ENTREGA',
        itens: [{ produto_id: productId, quantidade: 2 }]
      });
    expect(entregaRes.status).toBe(201);
    const entregaOrder = entregaRes.body.item;

    // Cria pedido WEB + RETIRADA
    const retRes = await request(server)
      .post('/api/orders')
      .set('Authorization', `Bearer ${webAToken}`)
      .send({
        cliente_id: clientCentroId,
        origem: 'WEB',
        modalidade_entrega: 'RETIRADA',
        itens: [{ produto_id: productId, quantidade: 1 }]
      });
    expect(retRes.status).toBe(201);
    const retOrder = retRes.body.item;

    // Cria pedido legado WEB sem marcador de data em observacoes
    const legacyId = 'b2-legacy-web-order-1';
    db.prepare(`
      INSERT INTO pedidos (id, numero, cliente_id, operador_id, origem, status, subtotal_bruto, total, observacoes, modalidade_entrega)
      VALUES (?, ?, ?, ?, 'WEB', 'PENDENTE', 40, 40, 'Pedido legado sem linha de previsao', 'ENTREGA')
    `).run(legacyId, 'XV-2026-990001', clientCentroId, webAUserId);

    const expRes = await request(server)
      .get('/api/logistics/web-expedition')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(expRes.status).toBe(200);
    expect(expRes.body.hoje_brasilia).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(expRes.body.hora_brasilia).toMatch(/^\d{2}:\d{2}$/);
    expect(expRes.body.summary).toBeDefined();

    // Verifica entrega com UUID + numero + location_complete sem GPS + maps_query fallback
    const allDeliveryOrders = expRes.body.entrega_por_dia.flatMap(g => g.pedidos);
    const foundEntrega = allDeliveryOrders.find(o => o.id === entregaOrder.id);
    expect(foundEntrega).toBeDefined();
    expect(foundEntrega.numero).toBe(entregaOrder.numero);
    expect(foundEntrega.origem_lat).toBeNull();
    expect(foundEntrega.cliente_lat).toBeNull();
    expect(foundEntrega.location_complete).toBe(true);
    expect(foundEntrega.maps_query).toBe('Rua Israel Pinheiro, 1200, Centro, Governador Valadares, MG');

    // Verifica retirada separada
    expect(expRes.body.retirada.pendentes.some(o => o.id === retOrder.id)).toBe(true);
    expect(allDeliveryOrders.some(o => o.id === retOrder.id)).toBe(false);

    // Verifica grupo seguro ao final para pedido legado sem data
    const lastGroup = expRes.body.entrega_por_dia[expRes.body.entrega_por_dia.length - 1];
    expect(lastGroup.data).toBeNull();
    expect(lastGroup.pedidos.some(o => o.id === legacyId)).toBe(true);
  });

  it('9. GET /api/logistics/web-review-alerts retorna fingerprint determinístico e suprime em feriado ativo hoje', async () => {
    await resetScheduleAndSettings();
    const hojeIso = getBrasiliaIsoDate();

    // Insere um pedido WEB + ENTREGA com previsão para hoje em PENDENTE
    const alertOrderId = 'b2-review-alert-order-1';
    const [yyyy, mm, dd] = hojeIso.split('-');
    db.prepare(`
      INSERT OR REPLACE INTO pedidos (id, numero, cliente_id, operador_id, origem, status, subtotal_bruto, total, observacoes, modalidade_entrega)
      VALUES (?, ?, ?, ?, 'WEB', 'PENDENTE', 80, 80, ?, 'ENTREGA')
    `).run(alertOrderId, 'XV-2026-990002', clientCentroId, webAUserId, `Previsão de entrega: ${dd}/${mm}/${yyyy} — Hoje`);

    const a1 = await request(server)
      .get('/api/logistics/web-review-alerts')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(a1.status).toBe(200);
    expect(a1.body.count).toBeGreaterThanOrEqual(1);
    expect(a1.body.is_holiday_today).toBe(false);
    expect(a1.body.suppressed_by_holiday).toBe(false);
    expect(a1.body.fingerprint).toContain(`${alertOrderId}:PENDENTE:${hojeIso}`);

    // Segunda chamada idêntica produz o mesmo fingerprint determinístico
    const a2 = await request(server)
      .get('/api/logistics/web-review-alerts')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(a2.body.fingerprint).toBe(a1.body.fingerprint);

    // Cadastra hoje como feriado ativo -> suppressed_by_holiday: true
    await resetScheduleAndSettings(BASE_SCHEDULE_SEG_SEX, {
      'delivery.holidays_enabled': '1',
      'delivery.holidays': [{ data: hojeIso, descricao: 'Feriado de Teste Hoje', ativo: true }]
    });

    const aHol = await request(server)
      .get('/api/logistics/web-review-alerts')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(aHol.status).toBe(200);
    expect(aHol.body.is_holiday_today).toBe(true);
    expect(aHol.body.holiday_today_label).toBe('Feriado de Teste Hoje');
    expect(aHol.body.suppressed_by_holiday).toBe(true);

    // Limpa feriado
    await resetScheduleAndSettings();
  });

  it('10. Resiliência e concorrência: fail-open, forecast_changed, delivery-routes-config SSE + uncovered_bairros, routes 409 conflict_ids + Brasília date e teto 50 PDFs', async () => {
    // 10a. Fail-open com JSON corrompido em delivery.routes_schedule
    db.prepare(
      "INSERT INTO configuracoes(chave, valor) VALUES('delivery.routes_schedule', '{corrupted-json') ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor"
    ).run();

    const failOpenRes = await request(server)
      .post('/api/orders')
      .set('Authorization', `Bearer ${webAToken}`)
      .send({
        cliente_id: clientCentroId,
        origem: 'WEB',
        modalidade_entrega: 'ENTREGA',
        itens: [{ produto_id: productId, quantidade: 1 }]
      });
    expect(failOpenRes.status).toBe(201);
    expect(failOpenRes.body.item.previsao_entrega_data).toBeNull();
    expect(failOpenRes.body.item.previsao_entrega_label).toBe('A confirmar com a equipe');
    expect(failOpenRes.body.item.observacoes).toContain('Previsão de entrega: A confirmar com a equipe');

    // 10b. POST /api/logistics/delivery-routes-config valida HH:MM (400), normaliza bairros, retorna uncovered_bairros e emite settings_changed
    const invalidTimeRes = await request(server)
      .post('/api/logistics/delivery-routes-config')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        schedule: BASE_SCHEDULE_SEG_SEX,
        settings: { 'delivery.same_day_cutoff_weekday': '25:99' }
      });
    expect(invalidTimeRes.status).toBe(400);

    const listenServer = server.listening ? server : server.listen(0);
    const port = listenServer.address().port;
    const webTicketRes = await request(server).post('/api/events/ticket').set('Authorization', `Bearer ${webAToken}`);
    expect(webTicketRes.status).toBe(201);
    const webStream = await connectSse(port, webTicketRes.body.ticket);

    try {
      const schedWithUncleanBairros = BASE_SCHEDULE_SEG_SEX.map(d =>
        d.dia === 'segunda'
          ? { ...d, bairros: ['  centro ', 'sao geraldo', 'Vila Mariana'] }
          : d
      );
      const saveCfgRes = await request(server)
        .post('/api/logistics/delivery-routes-config')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          schedule: schedWithUncleanBairros,
          settings: { 'delivery.same_day_cutoff_weekday': '11:00' }
        });
      expect(saveCfgRes.status).toBe(200);
      expect(saveCfgRes.body.items[0].bairros).toContain('Centro');
      expect(saveCfgRes.body.items[0].bairros).toContain('São Geraldo');
      expect(Array.isArray(saveCfgRes.body.uncovered_bairros)).toBe(true);
      expect(saveCfgRes.body.uncovered_bairros.length).toBeGreaterThan(0);
      expect(saveCfgRes.body.unique_active_bairros_count).toBeGreaterThan(0);

      await new Promise(r => setTimeout(r, 120));
      expect(webStream.events.some(ev => ev.type === 'settings_changed' && ev.payload?.scope === 'delivery_rules')).toBe(true);
    } finally {
      webStream.close();
    }

    // 10c. forecast_changed: true quando expected_previsao_data diverge da previsão calculada no servidor
    setFakeDateOnly('2026-12-09T13:30:00.000Z'); // Quarta 10:30 -> servidor calcula 2026-12-09
    const changedRes = await request(server)
      .post('/api/orders')
      .set('Authorization', `Bearer ${webAToken}`)
      .send({
        cliente_id: clientCentroId,
        origem: 'WEB',
        modalidade_entrega: 'ENTREGA',
        expected_previsao_data: '2026-12-10',
        itens: [{ produto_id: productId, quantidade: 1 }]
      });
    expect(changedRes.status).toBe(201);
    expect(changedRes.body.forecast_changed).toBe(true);
    expect(changedRes.body.item.forecast_changed).toBe(true);
    jest.useRealTimers();

    // 10d. POST /api/logistics/routes concorrente/duplicado retorna 409 com conflict_ids e grava data em Brasília
    const routeOrderRes = await request(server)
      .post('/api/orders')
      .set('Authorization', `Bearer ${webAToken}`)
      .send({
        cliente_id: clientCentroId,
        origem: 'WEB',
        modalidade_entrega: 'ENTREGA',
        itens: [{ produto_id: productId, quantidade: 1 }]
      });
    expect(routeOrderRes.status).toBe(201);
    const routeOrderId = routeOrderRes.body.item.id;

    // 23:30 Brasília de 09/12/2026 = 02:30 UTC de 10/12/2026 -> rota DEVE gravar 2026-12-09 (Brasília), não UTC
    setFakeDateOnly('2026-12-10T02:30:00.000Z');
    const [rA, rB] = await Promise.all([
      request(server)
        .post('/api/logistics/routes')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ pedido_ids: [routeOrderId], motorista_id: driverId }),
      request(server)
        .post('/api/logistics/routes')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ pedido_ids: [routeOrderId], motorista_id: driverId })
    ]);
    jest.useRealTimers();

    const statuses = [rA.status, rB.status].sort((a, b) => a - b);
    expect(statuses).toEqual([201, 409]);
    const okRoute = rA.status === 201 ? rA : rB;
    const conflictRoute = rA.status === 409 ? rA : rB;
    expect(okRoute.body.item.data).toBe('2026-12-09');
    expect(conflictRoute.body.conflict_ids).toEqual([routeOrderId]);

    // 10e. Teto de 50 pedidos (HTTP 400 com max_batch: 50) nos PDFs em lote
    const fiftyOneIds = Array.from({ length: 51 }, (_, i) => `fake-order-${i + 1}`);
    const pdf1 = await request(server)
      .post('/api/logistics/loading-list/pdf')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ pedido_ids: fiftyOneIds });
    expect(pdf1.status).toBe(400);
    expect(pdf1.body.max_batch).toBe(50);

    const pdf2 = await request(server)
      .post('/api/logistics/loading-list/orders-pdf')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ pedido_ids: fiftyOneIds });
    expect(pdf2.status).toBe(400);
    expect(pdf2.body.max_batch).toBe(50);
  });
});
