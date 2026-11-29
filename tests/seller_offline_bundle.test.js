import request from 'supertest';
import { server } from '../server.js';
import { db } from '../src/db.js';
import { hashPassword } from '../src/auth.js';

describe('GET /api/seller/offline-bundle', () => {
  const adminId = 'ob-admin-1';
  const seller1Id = 'ob-seller-1';
  const seller2Id = 'ob-seller-2';
  const driverId = 'ob-driver-1';
  const cashierId = 'ob-cashier-1';
  const webUserId = 'ob-web-1';

  let adminToken;
  let seller1Token;
  let seller2Token;
  let driverToken;
  let cashierToken;
  let webToken;

  let catId;
  let subId;
  let prodActiveId;
  let prodInactiveId;
  let massTableId;
  let vipTableId;
  let inactiveTableId;

  let clientSeller1MassId;
  let clientSeller1VipId;
  let clientSeller2Id;

  let orderSeller1PendingId;
  let orderSeller1SeparacaoId;
  let orderSeller1ConcluidoId;
  let orderSeller1CancelledId;
  let orderSeller2PendingId;

  beforeAll(async () => {
    const users = [
      { id: adminId, nome: 'OB Admin', email: 'obadmin@xiquim.local', role: 'admin' },
      { id: seller1Id, nome: 'OB Seller 1', email: 'obseller1@xiquim.local', role: 'seller' },
      { id: seller2Id, nome: 'OB Seller 2', email: 'obseller2@xiquim.local', role: 'seller' },
      { id: driverId, nome: 'OB Driver', email: 'obdriver@xiquim.local', role: 'driver' },
      { id: cashierId, nome: 'OB Cashier', email: 'obcashier@xiquim.local', role: 'cashier' },
      { id: webUserId, nome: 'OB Web Client', email: 'obweb@xiquim.local', role: 'web_client' }
    ];
    for (const u of users) {
      if (!db.prepare('SELECT id FROM usuarios WHERE id=?').get(u.id)) {
        db.prepare('INSERT INTO usuarios (id, nome, email, senha_hash, role, ativo) VALUES (?, ?, ?, ?, ?, ?)').run(
          u.id, u.nome, u.email, hashPassword('TestPass123!'), u.role, 1
        );
      }
    }

    adminToken = (await request(server).post('/api/auth/login').send({ email: 'obadmin@xiquim.local', password: 'TestPass123!' })).body.token;
    seller1Token = (await request(server).post('/api/auth/login').send({ email: 'obseller1@xiquim.local', password: 'TestPass123!' })).body.token;
    seller2Token = (await request(server).post('/api/auth/login').send({ email: 'obseller2@xiquim.local', password: 'TestPass123!' })).body.token;
    driverToken = (await request(server).post('/api/auth/login').send({ email: 'obdriver@xiquim.local', password: 'TestPass123!' })).body.token;
    cashierToken = (await request(server).post('/api/auth/login').send({ email: 'obcashier@xiquim.local', password: 'TestPass123!' })).body.token;
    webToken = (await request(server).post('/api/auth/login').send({ email: 'obweb@xiquim.local', password: 'TestPass123!' })).body.token;

    // Categoria e Subcategoria
    const catRes = await request(server)
      .post('/api/categories')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ nome: 'Bebidas OB' });
    expect(catRes.status).toBe(201);
    catId = catRes.body.item.id;

    const subRes = await request(server)
      .post('/api/subcategories')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ categoria_id: catId, nome: 'Sucos OB' });
    expect(subRes.status).toBe(201);
    subId = subRes.body.item.id;

    // Produtos: 1 ativo (com estoque e promoção) e 1 inativo
    const p1 = await request(server)
      .post('/api/products')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        nome: 'Suco Natural 1L OB',
        sku: 'SKU-OB-001',
        codigo_barras: '7890000011111',
        unidade: 'UN',
        categoria_id: catId,
        subcategoria_id: subId,
        preco_base: 25
      });
    expect(p1.status).toBe(201);
    prodActiveId = p1.body.item.id;

    await request(server)
      .post(`/api/stock/${prodActiveId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ tipo: 'ENTRADA', delta: 100 });

    await request(server)
      .post(`/api/products/${prodActiveId}/promotions`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ nome: 'Promo OB', preco_promocional: 22 });

    const p2 = await request(server)
      .post('/api/products')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ nome: 'Produto Inativo OB', preco_base: 10 });
    expect(p2.status).toBe(201);
    prodInactiveId = p2.body.item.id;
    await request(server)
      .delete(`/api/products/${prodInactiveId}`)
      .set('Authorization', `Bearer ${adminToken}`);

    // Tabelas de preço: massa global, individual VIP, e inativa
    const massRes = await request(server)
      .post('/api/price-tables')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        nome: 'Tabela Massa OB',
        itens: [{ produto_id: prodActiveId, preco: 20, quantidade_minima: 6 }]
      });
    expect(massRes.status).toBe(201);
    massTableId = massRes.body.item.id;

    const vipRes = await request(server)
      .post('/api/price-tables')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        nome: 'Tabela VIP OB',
        itens: [{ produto_id: prodActiveId, preco: 18, quantidade_minima: 1 }]
      });
    expect(vipRes.status).toBe(201);
    vipTableId = vipRes.body.item.id;

    const inactRes = await request(server)
      .post('/api/price-tables')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        nome: 'Tabela Inativa OB',
        itens: [{ produto_id: prodActiveId, preco: 15, quantidade_minima: 1 }]
      });
    expect(inactRes.status).toBe(201);
    inactiveTableId = inactRes.body.item.id;
    await request(server)
      .put(`/api/price-tables/${inactiveTableId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ ativo: 0 });

    // Aplica tabela de massa global (ALL)
    await request(server)
      .post('/api/price-tables/apply')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ tabela_id: massTableId, target: 'ALL' });

    // Clientes
    const c1 = await request(server)
      .post('/api/clients')
      .set('Authorization', `Bearer ${seller1Token}`)
      .send({
        razao_social: 'Cliente OB Massa S1',
        cnpj_cpf: '91111111000101',
        endereco: 'Rua A, 10',
        bairro: 'Centro'
      });
    expect(c1.status).toBe(201);
    clientSeller1MassId = c1.body.item.id;

    const c2 = await request(server)
      .post('/api/clients')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        razao_social: 'Cliente OB VIP S1',
        cnpj_cpf: '92222222000102',
        endereco: 'Rua B, 20',
        bairro: 'Centro',
        vendedor_id: seller1Id,
        tabela_preco_id: vipTableId
      });
    expect(c2.status).toBe(201);
    clientSeller1VipId = c2.body.item.id;

    const c3 = await request(server)
      .post('/api/clients')
      .set('Authorization', `Bearer ${seller2Token}`)
      .send({
        razao_social: 'Cliente OB S2',
        cnpj_cpf: '93333333000103',
        endereco: 'Rua C, 30',
        bairro: 'Centro'
      });
    expect(c3.status).toBe(201);
    clientSeller2Id = c3.body.item.id;

    // Pedidos
    const o1 = await request(server)
      .post('/api/orders')
      .set('Authorization', `Bearer ${seller1Token}`)
      .send({
        cliente_id: clientSeller1VipId,
        itens: [{ produto_id: prodActiveId, quantidade: 2 }],
        observacoes: 'Pedido pendente S1'
      });
    expect(o1.status).toBe(201);
    orderSeller1PendingId = o1.body.item.id;

    const o2 = await request(server)
      .post('/api/orders')
      .set('Authorization', `Bearer ${seller1Token}`)
      .send({
        cliente_id: clientSeller1MassId,
        itens: [{ produto_id: prodActiveId, quantidade: 2 }]
      });
    expect(o2.status).toBe(201);
    orderSeller1SeparacaoId = o2.body.item.id;
    await request(server)
      .post(`/api/orders/${orderSeller1SeparacaoId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'SEPARACAO' });

    const o3 = await request(server)
      .post('/api/orders')
      .set('Authorization', `Bearer ${seller1Token}`)
      .send({
        cliente_id: clientSeller1MassId,
        itens: [{ produto_id: prodActiveId, quantidade: 1 }]
      });
    expect(o3.status).toBe(201);
    orderSeller1ConcluidoId = o3.body.item.id;
    await request(server)
      .post('/api/logistics/orders/complete-direct')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ pedido_ids: [orderSeller1ConcluidoId] });

    const o4 = await request(server)
      .post('/api/orders')
      .set('Authorization', `Bearer ${seller1Token}`)
      .send({
        cliente_id: clientSeller1MassId,
        itens: [{ produto_id: prodActiveId, quantidade: 1 }]
      });
    expect(o4.status).toBe(201);
    orderSeller1CancelledId = o4.body.item.id;
    await request(server)
      .post(`/api/orders/${orderSeller1CancelledId}/cancel`)
      .set('Authorization', `Bearer ${seller1Token}`)
      .send({ motivo: 'Cancelado teste' });

    const o5 = await request(server)
      .post('/api/orders')
      .set('Authorization', `Bearer ${seller2Token}`)
      .send({
        cliente_id: clientSeller2Id,
        itens: [{ produto_id: prodActiveId, quantidade: 3 }],
        observacoes: 'Pedido pendente S2'
      });
    expect(o5.status).toBe(201);
    orderSeller2PendingId = o5.body.item.id;
  });

  afterAll(async () => {
    db.prepare("DELETE FROM configuracoes WHERE chave='mass_price_table_all'").run();
    if (server.listening) {
      await new Promise(resolve => server.close(resolve));
    }
  });

  test('Permissões: sem token retorna 401; driver/cashier/web_client retornam 403; seller e admin retornam 200', async () => {
    const noAuth = await request(server).get('/api/seller/offline-bundle');
    expect(noAuth.status).toBe(401);

    const drv = await request(server).get('/api/seller/offline-bundle').set('Authorization', `Bearer ${driverToken}`);
    expect(drv.status).toBe(403);

    const csh = await request(server).get('/api/seller/offline-bundle').set('Authorization', `Bearer ${cashierToken}`);
    expect(csh.status).toBe(403);

    const web = await request(server).get('/api/seller/offline-bundle').set('Authorization', `Bearer ${webToken}`);
    expect(web.status).toBe(403);

    const slr = await request(server).get('/api/seller/offline-bundle').set('Authorization', `Bearer ${seller1Token}`);
    expect(slr.status).toBe(200);

    const adm = await request(server).get('/api/seller/offline-bundle').set('Authorization', `Bearer ${adminToken}`);
    expect(adm.status).toBe(200);
  });

  test('Estrutura completa do bundle para seller: produtos ativos com estoque, categorias, tabelas de preço, precedência individual > massa e pending_order_details isolado', async () => {
    const res = await request(server)
      .get('/api/seller/offline-bundle')
      .set('Authorization', `Bearer ${seller1Token}`);

    expect(res.status).toBe(200);
    expect(Object.keys(res.body).sort()).toEqual([
      'categories',
      'client_price_tables',
      'generated_at',
      'mass_price_table_id',
      'pending_order_details',
      'price_tables',
      'products'
    ]);

    // generated_at ISO válido
    expect(typeof res.body.generated_at).toBe('string');
    expect(Number.isNaN(Date.parse(res.body.generated_at))).toBe(false);

    // products: contém produto ativo com campos esperados e quantidade_disponivel, sem produto inativo
    const prod = res.body.products.find(p => p.id === prodActiveId);
    expect(prod).toBeDefined();
    expect(prod).toMatchObject({
      id: prodActiveId,
      nome: 'Suco Natural 1L OB',
      sku: 'SKU-OB-001',
      codigo_barras: '7890000011111',
      unidade: 'UN',
      categoria_id: catId,
      subcategoria_id: subId,
      categoria_nome: 'Bebidas OB',
      subcategoria_nome: 'Sucos OB',
      preco_base: 25,
      promocao_preco: 22,
      promocao_nome: 'Promo OB',
      esgotado: 0
    });
    // 100 inicial - 2 (o1) - 2 (o2) - 1 (o3) - 1 (o4) + 1 (cancel o4) - 3 (o5) = 92
    expect(prod.quantidade_disponivel).toBe(92);
    expect(res.body.products.some(p => p.id === prodInactiveId)).toBe(false);

    // categories
    expect(Array.isArray(res.body.categories.categorias)).toBe(true);
    expect(Array.isArray(res.body.categories.subcategorias)).toBe(true);
    expect(res.body.categories.categorias.some(c => c.id === catId)).toBe(true);
    expect(res.body.categories.subcategorias.some(s => s.id === subId)).toBe(true);

    // mass_price_table_id
    expect(res.body.mass_price_table_id).toBe(massTableId);

    // price_tables: somente tabelas ativas
    expect(res.body.price_tables[massTableId]).toEqual({
      nome: 'Tabela Massa OB',
      items: {
        [prodActiveId]: { preco: 20, quantidade_minima: 6 }
      }
    });
    expect(res.body.price_tables[vipTableId]).toEqual({
      nome: 'Tabela VIP OB',
      items: {
        [prodActiveId]: { preco: 18, quantidade_minima: 1 }
      }
    });
    expect(res.body.price_tables[inactiveTableId]).toBeUndefined();

    // client_price_tables: apenas clientes da carteira do seller1, com precedência individual > massa
    expect(res.body.client_price_tables[clientSeller1MassId]).toBe(massTableId);
    expect(res.body.client_price_tables[clientSeller1VipId]).toBe(vipTableId);
    expect(res.body.client_price_tables[clientSeller2Id]).toBeUndefined();

    // pending_order_details: apenas PENDENTE do seller1 (sem SEPARACAO, CONCLUIDO, CANCELADO, nem pedidos de seller2)
    expect(Object.keys(res.body.pending_order_details)).toEqual([orderSeller1PendingId]);
    const detail = res.body.pending_order_details[orderSeller1PendingId];
    expect(detail.order.id).toBe(orderSeller1PendingId);
    expect(detail.order.status).toBe('PENDENTE');
    expect(detail.order.cliente_id).toBe(clientSeller1VipId);
    expect(detail.items.length).toBe(1);
    expect(detail.items[0]).toMatchObject({
      produto_id: prodActiveId,
      quantidade: 2,
      produto_nome: 'Suco Natural 1L OB'
    });
    expect(res.body.pending_order_details[orderSeller1SeparacaoId]).toBeUndefined();
    expect(res.body.pending_order_details[orderSeller1ConcluidoId]).toBeUndefined();
    expect(res.body.pending_order_details[orderSeller1CancelledId]).toBeUndefined();
    expect(res.body.pending_order_details[orderSeller2PendingId]).toBeUndefined();
  });

  test('Admin recebe clientes ativos de todos os vendedores em client_price_tables e pedidos PENDENTE gerais', async () => {
    const res = await request(server)
      .get('/api/seller/offline-bundle')
      .set('Authorization', `Bearer ${adminToken}`);

    expect(res.status).toBe(200);
    expect(res.body.client_price_tables[clientSeller1VipId]).toBe(vipTableId);
    expect(res.body.client_price_tables[clientSeller2Id]).toBe(massTableId);
    expect(res.body.pending_order_details[orderSeller1PendingId]).toBeDefined();
    expect(res.body.pending_order_details[orderSeller2PendingId]).toBeDefined();
    expect(res.body.pending_order_details[orderSeller1SeparacaoId]).toBeUndefined();
    expect(res.body.pending_order_details[orderSeller1ConcluidoId]).toBeUndefined();
  });
});
