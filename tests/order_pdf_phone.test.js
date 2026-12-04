import request from 'supertest';
import { server } from '../server.js';
import { db } from '../src/db.js';
import { hashPassword } from '../src/auth.js';

const CP1252_REV = {
  0x80: '€', 0x82: '‚', 0x83: 'ƒ', 0x84: '„', 0x85: '…', 0x86: '†', 0x87: '‡',
  0x88: 'ˆ', 0x89: '‰', 0x8a: 'Š', 0x8b: '‹', 0x8c: 'Œ', 0x8e: 'Ž', 0x91: '‘',
  0x92: '’', 0x93: '“', 0x94: '”', 0x95: '•', 0x96: '–', 0x97: '—', 0x98: '˜',
  0x99: '™', 0x9a: 'š', 0x9b: '›', 0x9c: 'œ', 0x9e: 'ž', 0x9f: 'Ÿ'
};

function decodeWin1252(raw) {
  let out = '';
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i);
    if (code >= 0x80 && code <= 0x9f && CP1252_REV[code]) {
      out += CP1252_REV[code];
    } else {
      out += raw[i];
    }
  }
  return out;
}

function extractPdfLines(buffer) {
  const text = Buffer.from(buffer).toString('latin1');
  const lines = [];
  const streamRegex = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let streamMatch;
  while ((streamMatch = streamRegex.exec(text)) !== null) {
    const streamBody = streamMatch[1];
    const tjRegex = /\(((?:\\.|[^\\)])*)\)\s*Tj/g;
    let tjMatch;
    while ((tjMatch = tjRegex.exec(streamBody)) !== null) {
      const unescaped = tjMatch[1]
        .replace(/\\\(/g, '(')
        .replace(/\\\)/g, ')')
        .replace(/\\\\/g, '\\');
      lines.push(decodeWin1252(unescaped));
    }
  }
  return lines;
}

function binaryResponseParser(res, callback) {
  const chunks = [];
  res.on('data', chunk => chunks.push(chunk));
  res.on('end', () => callback(null, Buffer.concat(chunks)));
}

describe('Order PDF Customer Phone Field', () => {
  let adminToken;
  let productId;
  let clientWithPhoneId;
  let clientWithoutPhoneId;

  beforeAll(async () => {
    db.prepare('INSERT OR IGNORE INTO usuarios (id, nome, email, senha_hash, role, ativo) VALUES (?, ?, ?, ?, ?, ?)').run(
      'order-pdf-admin-1', 'Order PDF Admin', 'orderpdfadmin@xiquim.local', hashPassword('TestPass123!'), 'admin', 1
    );

    const loginRes = await request(server)
      .post('/api/auth/login')
      .send({ email: 'orderpdfadmin@xiquim.local', password: 'TestPass123!' });
    expect(loginRes.status).toBe(200);
    adminToken = loginRes.body.token;

    const prodRes = await request(server)
      .post('/api/products')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ nome: 'Refrigerante Teste 2L', unidade: 'FD', preco_base: 50 });
    expect(prodRes.status).toBe(201);
    productId = prodRes.body.item.id;

    const stockRes = await request(server)
      .post(`/api/stock/${productId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ delta: 100, tipo: 'ENTRADA' });
    expect(stockRes.status).toBe(200);

    const cWithPhone = await request(server)
      .post('/api/clients')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        razao_social: 'Mercado Telefone Certo Ltda',
        cnpj_cpf: '11222333000181',
        telefone: '(33) 99988-7766',
        endereco: 'Rua das Flores, 100',
        bairro: 'Centro',
        cidade: 'Governador Valadares',
        estado: 'MG'
      });
    expect(cWithPhone.status).toBe(201);
    clientWithPhoneId = cWithPhone.body.item.id;

    const cNoPhone = await request(server)
      .post('/api/clients')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        razao_social: 'Mercado Sem Telefone Ltda',
        cnpj_cpf: '44555666000199',
        endereco: 'Av. Brasil, 200',
        bairro: 'Centro',
        cidade: 'Governador Valadares',
        estado: 'MG'
      });
    expect(cNoPhone.status).toBe(201);
    clientWithoutPhoneId = cNoPhone.body.item.id;
  });

  afterAll(() => {
    server.close();
  });

  it('includes customer phone in standard A4 order PDF and bulk loading-list PDF', async () => {
    const orderRes = await request(server)
      .post('/api/orders')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        cliente_id: clientWithPhoneId,
        origem: 'VENDEDOR',
        modalidade_entrega: 'ENTREGA',
        forma_pagamento: 'PIX',
        itens: [{ produto_id: productId, quantidade: 2 }]
      });
    expect(orderRes.status).toBe(201);
    const orderId = orderRes.body.item.id;

    const pdfRes = await request(server)
      .get(`/api/orders/${orderId}/pdf`)
      .set('Authorization', `Bearer ${adminToken}`)
      .buffer(true)
      .parse(binaryResponseParser);
    expect(pdfRes.status).toBe(200);
    expect(pdfRes.headers['content-type']).toMatch(/application\/pdf/);

    const lines = extractPdfLines(pdfRes.body);
    expect(lines).toContain('Cliente: Mercado Telefone Certo Ltda');
    expect(lines).toContain('Telefone: (33) 99988-7766');

    const bulkRes = await request(server)
      .post('/api/logistics/loading-list/orders-pdf')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ pedido_ids: [orderId] })
      .buffer(true)
      .parse(binaryResponseParser);
    expect(bulkRes.status).toBe(200);
    expect(bulkRes.headers['content-type']).toMatch(/application\/pdf/);

    const bulkLines = extractPdfLines(bulkRes.body);
    expect(bulkLines).toContain('Cliente: Mercado Telefone Certo Ltda');
    expect(bulkLines).toContain('Telefone: (33) 99988-7766');
  });

  it('includes customer phone in thermal (BALCAO) order PDF', async () => {
    const orderRes = await request(server)
      .post('/api/orders')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        cliente_id: clientWithPhoneId,
        origem: 'BALCAO',
        modalidade_entrega: 'RETIRADA',
        forma_pagamento: 'DINHEIRO',
        valor_recebido: 100,
        itens: [{ produto_id: productId, quantidade: 1 }]
      });
    expect(orderRes.status).toBe(201);
    const orderId = orderRes.body.item.id;

    const pdfRes = await request(server)
      .get(`/api/orders/${orderId}/pdf`)
      .set('Authorization', `Bearer ${adminToken}`)
      .buffer(true)
      .parse(binaryResponseParser);
    expect(pdfRes.status).toBe(200);

    const lines = extractPdfLines(pdfRes.body);
    expect(lines.some(l => l.includes('TELEFONE: (33) 99988-7766'))).toBe(true);
  });

  it('falls back to "Não informado" when customer has no registered phone', async () => {
    const orderRes = await request(server)
      .post('/api/orders')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        cliente_id: clientWithoutPhoneId,
        origem: 'VENDEDOR',
        modalidade_entrega: 'ENTREGA',
        forma_pagamento: 'PIX',
        itens: [{ produto_id: productId, quantidade: 1 }]
      });
    expect(orderRes.status).toBe(201);
    const orderId = orderRes.body.item.id;

    const pdfRes = await request(server)
      .get(`/api/orders/${orderId}/pdf`)
      .set('Authorization', `Bearer ${adminToken}`)
      .buffer(true)
      .parse(binaryResponseParser);
    expect(pdfRes.status).toBe(200);

    const lines = extractPdfLines(pdfRes.body);
    expect(lines).toContain('Telefone: Não informado');
  });
});
