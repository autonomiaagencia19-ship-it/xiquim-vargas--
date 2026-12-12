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

describe('Order PDF Header Origin & Responsible Actor', () => {
  let adminToken;
  let sellerToken;
  let cashierToken;
  let webToken;
  let productId;
  let sellerClientId;
  let webClientId;

  beforeAll(async () => {
    const passHash = hashPassword('TestPass123!');
    db.prepare('INSERT OR IGNORE INTO usuarios (id, nome, email, senha_hash, role, ativo) VALUES (?, ?, ?, ?, ?, ?)').run(
      'pdf-origin-admin', 'Admin Torre', 'pdforigin-admin@xiquim.local', passHash, 'admin', 1
    );
    db.prepare('INSERT OR IGNORE INTO usuarios (id, nome, email, senha_hash, role, ativo) VALUES (?, ?, ?, ?, ?, ?)').run(
      'pdf-origin-seller', 'Joao Vendedor Silva', 'pdforigin-seller@xiquim.local', passHash, 'seller', 1
    );
    db.prepare('INSERT OR IGNORE INTO usuarios (id, nome, email, senha_hash, role, ativo) VALUES (?, ?, ?, ?, ?, ?)').run(
      'pdf-origin-cashier', 'Maria Operadora Caixa', 'pdforigin-cashier@xiquim.local', passHash, 'cashier', 1
    );

    const loginAdmin = await request(server).post('/api/auth/login').send({ email: 'pdforigin-admin@xiquim.local', password: 'TestPass123!' });
    expect(loginAdmin.status).toBe(200);
    adminToken = loginAdmin.body.token;

    const loginSeller = await request(server).post('/api/auth/login').send({ email: 'pdforigin-seller@xiquim.local', password: 'TestPass123!' });
    expect(loginSeller.status).toBe(200);
    sellerToken = loginSeller.body.token;

    const loginCashier = await request(server).post('/api/auth/login').send({ email: 'pdforigin-cashier@xiquim.local', password: 'TestPass123!' });
    expect(loginCashier.status).toBe(200);
    cashierToken = loginCashier.body.token;

    const regWeb = await request(server).post('/api/store/register').send({
      nome: 'Carlos Cliente Web',
      email: 'pdforigin-web@xiquim.local',
      password: 'TestPass123!',
      telefone: '(33) 98888-1122',
      endereco: 'Rua Web, 50',
      bairro: 'Centro'
    });
    expect(regWeb.status).toBe(201);
    webToken = regWeb.body.token;

    const webRow = db.prepare('SELECT cliente_id FROM usuario_clientes uc JOIN usuarios u ON u.id=uc.usuario_id WHERE u.email=?').get('pdforigin-web@xiquim.local');
    webClientId = webRow.cliente_id;

    const prodRes = await request(server)
      .post('/api/products')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ nome: 'Cerveja Origem Teste 600ml', unidade: 'CX', preco_base: 80 });
    expect(prodRes.status).toBe(201);
    productId = prodRes.body.item.id;

    const stockRes = await request(server)
      .post(`/api/stock/${productId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ delta: 200, tipo: 'ENTRADA' });
    expect(stockRes.status).toBe(200);

    const cSeller = await request(server)
      .post('/api/clients')
      .set('Authorization', `Bearer ${sellerToken}`)
      .send({
        razao_social: 'Bar do Vendedor Ltda',
        cnpj_cpf: '22333444000155',
        telefone: '(33) 97777-3344',
        endereco: 'Av. Minas Gerais, 300',
        bairro: 'Centro',
        cidade: 'Governador Valadares',
        estado: 'MG'
      });
    expect(cSeller.status).toBe(201);
    sellerClientId = cSeller.body.item.id;
  });

  afterAll(() => {
    server.close();
  });

  it('shows origin and seller/operator/user name in individual PDFs and loading-list bulk PDFs', async () => {
    // 1. VENDEDOR order created by seller
    const sellerOrderRes = await request(server)
      .post('/api/orders')
      .set('Authorization', `Bearer ${sellerToken}`)
      .send({
        cliente_id: sellerClientId,
        origem: 'VENDEDOR',
        modalidade_entrega: 'ENTREGA',
        forma_pagamento: 'PIX',
        itens: [{ produto_id: productId, quantidade: 2 }]
      });
    expect(sellerOrderRes.status).toBe(201);
    const sellerOrderId = sellerOrderRes.body.item.id;

    // 2. BALCAO order (ENTREGA, so it can also go in loading list) created by cashier
    const cashierOrderRes = await request(server)
      .post('/api/orders')
      .set('Authorization', `Bearer ${cashierToken}`)
      .send({
        cliente_id: sellerClientId,
        origem: 'BALCAO',
        modalidade_entrega: 'ENTREGA',
        forma_pagamento: 'DINHEIRO',
        valor_recebido: 100,
        itens: [{ produto_id: productId, quantidade: 1 }]
      });
    expect(cashierOrderRes.status).toBe(201);
    const cashierOrderId = cashierOrderRes.body.item.id;

    // 3. WEB order created by web_client
    const webOrderRes = await request(server)
      .post('/api/orders')
      .set('Authorization', `Bearer ${webToken}`)
      .send({
        cliente_id: webClientId,
        origem: 'WEB',
        modalidade_entrega: 'ENTREGA',
        forma_pagamento: 'PIX',
        itens: [{ produto_id: productId, quantidade: 1 }]
      });
    expect(webOrderRes.status).toBe(201);
    const webOrderId = webOrderRes.body.item.id;

    // 4. VENDEDOR order created by admin on behalf of seller's portfolio client
    const adminOnBehalfRes = await request(server)
      .post('/api/orders')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        cliente_id: sellerClientId,
        origem: 'VENDEDOR',
        modalidade_entrega: 'ENTREGA',
        forma_pagamento: 'PIX',
        itens: [{ produto_id: productId, quantidade: 1 }]
      });
    expect(adminOnBehalfRes.status).toBe(201);
    const adminOnBehalfId = adminOnBehalfRes.body.item.id;

    // Verify individual VENDEDOR PDF
    const sellerPdfRes = await request(server)
      .get(`/api/orders/${sellerOrderId}/pdf`)
      .set('Authorization', `Bearer ${adminToken}`)
      .buffer(true)
      .parse(binaryResponseParser);
    expect(sellerPdfRes.status).toBe(200);
    const sellerLines = extractPdfLines(sellerPdfRes.body);
    expect(sellerLines).toContain('Origem: Vendedor Externo');
    expect(sellerLines).toContain('Vendedor: Joao Vendedor Silva');

    // Verify individual VENDEDOR PDF created by admin still shows portfolio seller name
    const adminBehalfPdfRes = await request(server)
      .get(`/api/orders/${adminOnBehalfId}/pdf`)
      .set('Authorization', `Bearer ${adminToken}`)
      .buffer(true)
      .parse(binaryResponseParser);
    expect(adminBehalfPdfRes.status).toBe(200);
    const adminBehalfLines = extractPdfLines(adminBehalfPdfRes.body);
    expect(adminBehalfLines).toContain('Origem: Vendedor Externo');
    expect(adminBehalfLines).toContain('Vendedor: Joao Vendedor Silva');

    // Verify individual BALCAO thermal PDF
    const cashierPdfRes = await request(server)
      .get(`/api/orders/${cashierOrderId}/pdf`)
      .set('Authorization', `Bearer ${adminToken}`)
      .buffer(true)
      .parse(binaryResponseParser);
    expect(cashierPdfRes.status).toBe(200);
    const cashierLines = extractPdfLines(cashierPdfRes.body);
    expect(cashierLines.some(l => l.includes('ORIGEM: Frente de Loja / Caixa'))).toBe(true);
    expect(cashierLines.some(l => l.includes('OPERADOR: Maria Operadora Caixa'))).toBe(true);

    // Verify individual WEB PDF
    const webPdfRes = await request(server)
      .get(`/api/orders/${webOrderId}/pdf`)
      .set('Authorization', `Bearer ${adminToken}`)
      .buffer(true)
      .parse(binaryResponseParser);
    expect(webPdfRes.status).toBe(200);
    const webLines = extractPdfLines(webPdfRes.body);
    expect(webLines).toContain('Origem: Loja Online');
    expect(webLines).toContain('Usuário: Carlos Cliente Web');

    // Verify loading-list bulk orders PDF with all three origins together
    const bulkRes = await request(server)
      .post('/api/logistics/loading-list/orders-pdf')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ pedido_ids: [sellerOrderId, cashierOrderId, webOrderId] })
      .buffer(true)
      .parse(binaryResponseParser);
    expect(bulkRes.status).toBe(200);
    expect(bulkRes.headers['content-type']).toMatch(/application\/pdf/);

    const bulkLines = extractPdfLines(bulkRes.body);
    expect(bulkLines).toContain('Origem: Vendedor Externo');
    expect(bulkLines).toContain('Vendedor: Joao Vendedor Silva');
    expect(bulkLines).toContain('Origem: Frente de Loja / Caixa');
    expect(bulkLines).toContain('Operador: Maria Operadora Caixa');
    expect(bulkLines).toContain('Origem: Loja Online');
    expect(bulkLines).toContain('Usuário: Carlos Cliente Web');
  });
});
