import request from 'supertest';
import { server } from '../server.js';
import { db } from '../src/db.js';
import { hashPassword } from '../src/auth.js';

const EXPECTED_PUBLIC_KEYS = [
  'id',
  'nome',
  'sku',
  'codigo_barras',
  'marca',
  'sabor',
  'tamanho',
  'unidade',
  'descricao',
  'foto_url',
  'categoria_id',
  'subcategoria_id',
  'categoria_nome',
  'subcategoria_nome',
  'preco_base',
  'promocao_preco',
  'promocao_nome',
  'promocao_inicio',
  'promocao_termino',
  'preco_tabela',
  'quantidade_minima',
  'tabela_preco_nome',
  'preco_aplicado',
  'esgotado'
].sort();

describe('Public Sanitized Store Catalog (GET /api/store/catalog)', () => {
  let adminToken;
  let catActiveId;
  let catSecondId;
  let catInactiveId;
  let subActiveId;
  let subInactiveId;
  let prodMainId;
  let prodPromoId;
  let prodWholesaleId;
  let prodInactiveId;
  const createdTableIds = [];

  beforeAll(async () => {
    if (!db.prepare('SELECT id FROM usuarios WHERE email=?').get('storecatadmin@xiquim.local')) {
      db.prepare('INSERT INTO usuarios (id, nome, email, senha_hash, role, ativo) VALUES (?, ?, ?, ?, ?, ?)').run(
        'store-cat-admin-1', 'Store Catalog Admin', 'storecatadmin@xiquim.local', hashPassword('TestPass123!'), 'admin', 1
      );
    }

    const loginRes = await request(server)
      .post('/api/auth/login')
      .send({ email: 'storecatadmin@xiquim.local', password: 'TestPass123!' });
    expect(loginRes.status).toBe(200);
    adminToken = loginRes.body.token;

    // Clear any leftover mass price table keys so tests start cleanly
    db.prepare("DELETE FROM configuracoes WHERE chave IN ('mass_price_table_all', 'mass_price_table_web')").run();

    // Create categories (with explicit ordem) and an inactive category
    const cat1 = await request(server)
      .post('/api/categories')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ nome: 'Mercearia Pública', ordem: 2 });
    expect(cat1.status).toBe(201);
    catActiveId = cat1.body.item.id;

    const cat2 = await request(server)
      .post('/api/categories')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ nome: 'Bebidas Públicas', ordem: 1 });
    expect(cat2.status).toBe(201);
    catSecondId = cat2.body.item.id;

    const cat3 = await request(server)
      .post('/api/categories')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ nome: 'Categoria Oculta', ordem: 3 });
    expect(cat3.status).toBe(201);
    catInactiveId = cat3.body.item.id;
    await request(server)
      .put(`/api/categories/${catInactiveId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ ativo: 0 });

    const sub1 = await request(server)
      .post('/api/subcategories')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ categoria_id: catActiveId, nome: 'Açúcares e Cafés', ordem: 1 });
    expect(sub1.status).toBe(201);
    subActiveId = sub1.body.item.id;

    const sub2 = await request(server)
      .post('/api/subcategories')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ categoria_id: catActiveId, nome: 'Subcategoria Oculta', ordem: 2 });
    expect(sub2.status).toBe(201);
    subInactiveId = sub2.body.item.id;
    await request(server)
      .put(`/api/subcategories/${subInactiveId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ ativo: 0 });

    // Create products including sensitive preco_custo and stock quantities
    const pMain = await request(server)
      .post('/api/products')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        nome: 'Açúcar Refinado Vitrine',
        sku: 'VIT-ACU-01',
        codigo_barras: '7890001000011',
        marca: 'Doce Norte',
        sabor: 'Tradicional',
        tamanho: '1kg',
        unidade: 'PCT',
        descricao: 'Açúcar especial sem impurezas',
        categoria_id: catActiveId,
        subcategoria_id: subActiveId,
        preco_base: 10.0,
        preco_custo: 6.25
      });
    expect(pMain.status).toBe(201);
    prodMainId = pMain.body.item.id;

    // Populate stock values so we verify they never leak in public payload
    db.prepare('UPDATE estoque SET quantidade_disponivel=42, quantidade_reservada=7, estoque_minimo=5 WHERE produto_id=?').run(prodMainId);

    const pPromo = await request(server)
      .post('/api/products')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        nome: 'Café Especial Torrado',
        sku: 'VIT-CAF-02',
        marca: 'Serra Alta',
        unidade: 'PCT',
        descricao: 'Café aromático moído na hora',
        categoria_id: catActiveId,
        subcategoria_id: subActiveId,
        preco_base: 30.0,
        preco_custo: 18.5
      });
    expect(pPromo.status).toBe(201);
    prodPromoId = pPromo.body.item.id;

    const promoRes = await request(server)
      .post(`/api/products/${prodPromoId}/promotions`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ nome: 'Oferta Relâmpago Café', preco_promocional: 22.5 });
    expect(promoRes.status).toBe(201);

    const pWholesale = await request(server)
      .post('/api/products')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        nome: 'Água Mineral Galão',
        sku: 'VIT-AGU-03',
        marca: 'Fonte Clara',
        unidade: 'UN',
        categoria_id: catSecondId,
        preco_base: 20.0,
        preco_custo: 9.0
      });
    expect(pWholesale.status).toBe(201);
    prodWholesaleId = pWholesale.body.item.id;

    const pInactive = await request(server)
      .post('/api/products')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        nome: 'Produto Desativado Vitrine',
        sku: 'VIT-INA-04',
        preco_base: 50.0,
        preco_custo: 25.0
      });
    expect(pInactive.status).toBe(201);
    prodInactiveId = pInactive.body.item.id;
    await request(server)
      .delete(`/api/products/${prodInactiveId}`)
      .set('Authorization', `Bearer ${adminToken}`);
  });

  afterAll(() => {
    db.prepare("DELETE FROM configuracoes WHERE chave IN ('mass_price_table_all', 'mass_price_table_web')").run();
    for (const tid of createdTableIds) {
      try {
        db.prepare('DELETE FROM tabela_preco_itens WHERE tabela_id=?').run(tid);
        db.prepare('DELETE FROM tabelas_preco WHERE id=?').run(tid);
      } catch {}
    }
    server.close();
  });

  it('1. allows anonymous access (no Authorization header) and returns active items, categorias, subcategorias', async () => {
    const res = await request(server).get('/api/store/catalog');

    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.items)).toBe(true);
    expect(Array.isArray(res.body.categorias)).toBe(true);
    expect(Array.isArray(res.body.subcategorias)).toBe(true);
    expect(res.body.total).toBe(res.body.items.length);
    expect(res.body.table_id).toBeNull();
    expect(res.body.table_name).toBeNull();

    const itemIds = res.body.items.map(i => i.id);
    expect(itemIds).toContain(prodMainId);
    expect(itemIds).toContain(prodPromoId);
    expect(itemIds).toContain(prodWholesaleId);
    expect(itemIds).not.toContain(prodInactiveId);

    const catIds = res.body.categorias.map(c => c.id);
    expect(catIds).toContain(catActiveId);
    expect(catIds).toContain(catSecondId);
    expect(catIds).not.toContain(catInactiveId);
    expect(catIds.indexOf(catSecondId)).toBeLessThan(catIds.indexOf(catActiveId));

    const subIds = res.body.subcategorias.map(s => s.id);
    expect(subIds).toContain(subActiveId);
    expect(subIds).not.toContain(subInactiveId);
  });

  it('2. strictly sanitizes sensitive fields and normalizes esgotado (0/1)', async () => {
    const markRes = await request(server)
      .post(`/api/products/${prodMainId}/sold-out`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ esgotado: true });
    expect(markRes.status).toBe(200);

    const res = await request(server).get('/api/store/catalog');
    expect(res.status).toBe(200);

    for (const item of res.body.items) {
      expect(item).not.toHaveProperty('preco_custo');
      expect(item).not.toHaveProperty('quantidade_disponivel');
      expect(item).not.toHaveProperty('quantidade_reservada');
      expect(item).not.toHaveProperty('estoque_minimo');
      expect(Object.keys(item).sort()).toEqual(EXPECTED_PUBLIC_KEYS);
      expect([0, 1]).toContain(item.esgotado);
    }

    const soldOutItem = res.body.items.find(i => i.id === prodMainId);
    expect(soldOutItem.esgotado).toBe(1);

    const unmarkRes = await request(server)
      .post(`/api/products/${prodMainId}/sold-out`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ esgotado: false });
    expect(unmarkRes.status).toBe(200);

    const resAfter = await request(server).get('/api/store/catalog');
    const availableItem = resAfter.body.items.find(i => i.id === prodMainId);
    expect(availableItem.esgotado).toBe(0);
  });

  it('3. applies active promotion and accent-insensitive text search (?q=...)', async () => {
    const promoCatalogRes = await request(server).get('/api/store/catalog?q=cafe');
    expect(promoCatalogRes.status).toBe(200);
    const promoItem = promoCatalogRes.body.items.find(i => i.id === prodPromoId);
    expect(promoItem).toBeDefined();
    expect(promoItem.preco_base).toBe(30);
    expect(promoItem.promocao_preco).toBe(22.5);
    expect(promoItem.promocao_nome).toBe('Oferta Relâmpago Café');
    expect(promoItem.preco_aplicado).toBe(22.5);

    const sugarRes = await request(server).get('/api/store/catalog?q=acucar');
    expect(sugarRes.status).toBe(200);
    expect(sugarRes.body.items.map(i => i.id)).toContain(prodMainId);

    const waterRes = await request(server).get('/api/store/catalog?q=agua');
    expect(waterRes.status).toBe(200);
    expect(waterRes.body.items.map(i => i.id)).toContain(prodWholesaleId);
  });

  it('4. reflects target ALL and target WEB price tables and clears on deactivation, web group removal, or deletion', async () => {
    // Create table for ALL
    const tblAllRes = await request(server)
      .post('/api/price-tables')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        nome: 'Tabela Global Vitrine',
        itens: [
          { produto_id: prodMainId, preco: 8.5, quantidade_minima: 1 },
          { produto_id: prodWholesaleId, preco: 14.0, quantidade_minima: 5 }
        ]
      });
    expect(tblAllRes.status).toBe(201);
    const tblAllId = tblAllRes.body.item.id;
    createdTableIds.push(tblAllId);

    const applyAllRes = await request(server)
      .post('/api/price-tables/apply')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ tabela_id: tblAllId, target: 'ALL' });
    expect(applyAllRes.status).toBe(200);

    const catAllRes = await request(server).get('/api/store/catalog');
    expect(catAllRes.status).toBe(200);
    expect(catAllRes.body.table_id).toBe(tblAllId);
    expect(catAllRes.body.table_name).toBe('Tabela Global Vitrine');

    const mainInAll = catAllRes.body.items.find(i => i.id === prodMainId);
    expect(mainInAll.preco_tabela).toBe(8.5);
    expect(mainInAll.quantidade_minima).toBe(1);
    expect(mainInAll.tabela_preco_nome).toBe('Tabela Global Vitrine');
    expect(mainInAll.preco_aplicado).toBe(8.5);

    const wholesaleInAll = catAllRes.body.items.find(i => i.id === prodWholesaleId);
    expect(wholesaleInAll.preco_tabela).toBe(14);
    expect(wholesaleInAll.quantidade_minima).toBe(5);
    expect(wholesaleInAll.preco_aplicado).toBe(20);

    // Create table for WEB and verify it overrides ALL
    const tblWebRes = await request(server)
      .post('/api/price-tables')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        nome: 'Tabela Exclusiva Loja Web',
        itens: [
          { produto_id: prodMainId, preco: 7.9, quantidade_minima: 1 },
          { produto_id: prodWholesaleId, preco: 12.5, quantidade_minima: 3 }
        ]
      });
    expect(tblWebRes.status).toBe(201);
    const tblWebId = tblWebRes.body.item.id;
    createdTableIds.push(tblWebId);

    const applyWebRes = await request(server)
      .post('/api/price-tables/apply')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ tabela_id: tblWebId, target: 'WEB' });
    expect(applyWebRes.status).toBe(200);

    const catWebRes = await request(server).get('/api/store/catalog');
    expect(catWebRes.status).toBe(200);
    expect(catWebRes.body.table_id).toBe(tblWebId);
    expect(catWebRes.body.table_name).toBe('Tabela Exclusiva Loja Web');

    const mainInWeb = catWebRes.body.items.find(i => i.id === prodMainId);
    expect(mainInWeb.preco_tabela).toBe(7.9);
    expect(mainInWeb.quantidade_minima).toBe(1);
    expect(mainInWeb.preco_aplicado).toBe(7.9);

    const wholesaleInWeb = catWebRes.body.items.find(i => i.id === prodWholesaleId);
    expect(wholesaleInWeb.preco_tabela).toBe(12.5);
    expect(wholesaleInWeb.quantidade_minima).toBe(3);
    expect(wholesaleInWeb.preco_aplicado).toBe(20);

    // Clear ALL before testing lifecycle clear of WEB
    await request(server)
      .post('/api/price-tables/apply')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ tabela_id: null, target: 'ALL' });

    // Re-apply WEB table and test deactivation (ativo = 0)
    await request(server)
      .post('/api/price-tables/apply')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ tabela_id: tblWebId, target: 'WEB' });

    const deactivateRes = await request(server)
      .put(`/api/price-tables/${tblWebId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ ativo: 0 });
    expect(deactivateRes.status).toBe(200);

    const afterDeactivate = await request(server).get('/api/store/catalog');
    expect(afterDeactivate.status).toBe(200);
    expect(afterDeactivate.body.table_id).toBeNull();
    expect(afterDeactivate.body.table_name).toBeNull();
    expect(afterDeactivate.body.items.find(i => i.id === prodMainId).preco_aplicado).toBe(10);

    // Reactivate, re-apply WEB, and test group 'web' removal
    await request(server)
      .put(`/api/price-tables/${tblWebId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ ativo: 1 });
    await request(server)
      .post('/api/price-tables/apply')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ tabela_id: tblWebId, target: 'WEB' });

    const catBeforeGroupDelete = await request(server).get('/api/store/catalog');
    expect(catBeforeGroupDelete.body.table_id).toBe(tblWebId);

    const removeGroupRes = await request(server)
      .delete(`/api/price-tables/${tblWebId}/groups/web`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(removeGroupRes.status).toBe(200);

    const afterGroupDelete = await request(server).get('/api/store/catalog');
    expect(afterGroupDelete.status).toBe(200);
    expect(afterGroupDelete.body.table_id).toBeNull();
    expect(afterGroupDelete.body.items.find(i => i.id === prodMainId).preco_tabela).toBeNull();

    // Re-apply WEB and test full table deletion
    await request(server)
      .post('/api/price-tables/apply')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ tabela_id: tblWebId, target: 'WEB' });
    expect((await request(server).get('/api/store/catalog')).body.table_id).toBe(tblWebId);

    const deleteTableRes = await request(server)
      .delete(`/api/price-tables/${tblWebId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(deleteTableRes.status).toBe(200);

    const afterTableDelete = await request(server).get('/api/store/catalog');
    expect(afterTableDelete.status).toBe(200);
    expect(afterTableDelete.body.table_id).toBeNull();
    expect(afterTableDelete.body.table_name).toBeNull();
    expect(afterTableDelete.body.items.find(i => i.id === prodMainId).preco_aplicado).toBe(10);
  });

  it('5. supports legacy fallback via usuario_clientes when config keys are absent and respects latest ALL override', async () => {
    // Register a web client so usuario_clientes has a linked client
    const regRes = await request(server)
      .post('/api/store/register')
      .send({
        nome: 'Visitante Legado Web',
        email: 'legadoweb@xiquim.local',
        password: 'TestPass123!',
        endereco: 'Rua Central, 50',
        bairro: 'Centro',
        telefone: '(33) 99999-0000'
      });
    expect(regRes.status).toBe(201);

    const legacyTblRes = await request(server)
      .post('/api/price-tables')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        nome: 'Tabela Legado Web',
        itens: [{ produto_id: prodMainId, preco: 6.5, quantidade_minima: 1 }]
      });
    expect(legacyTblRes.status).toBe(201);
    const legacyTblId = legacyTblRes.body.item.id;
    createdTableIds.push(legacyTblId);

    // Apply via WEB then remove config key to simulate legacy state
    await request(server)
      .post('/api/price-tables/apply')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ tabela_id: legacyTblId, target: 'WEB' });
    db.prepare("DELETE FROM configuracoes WHERE chave IN ('mass_price_table_all', 'mass_price_table_web')").run();

    const legacyCatRes = await request(server).get('/api/store/catalog');
    expect(legacyCatRes.status).toBe(200);
    expect(legacyCatRes.body.table_id).toBe(legacyTblId);
    expect(legacyCatRes.body.table_name).toBe('Tabela Legado Web');
    expect(legacyCatRes.body.items.find(i => i.id === prodMainId).preco_aplicado).toBe(6.5);

    // Applying ALL after WEB clears mass_price_table_web and makes ALL prevail
    const globalTblRes = await request(server)
      .post('/api/price-tables')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        nome: 'Tabela Global Mais Recente',
        itens: [{ produto_id: prodMainId, preco: 9.25, quantidade_minima: 1 }]
      });
    expect(globalTblRes.status).toBe(201);
    const globalTblId = globalTblRes.body.item.id;
    createdTableIds.push(globalTblId);

    await request(server)
      .post('/api/price-tables/apply')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ tabela_id: legacyTblId, target: 'WEB' });
    await request(server)
      .post('/api/price-tables/apply')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ tabela_id: globalTblId, target: 'ALL' });

    const finalRes = await request(server).get('/api/store/catalog');
    expect(finalRes.status).toBe(200);
    expect(finalRes.body.table_id).toBe(globalTblId);
    expect(finalRes.body.table_name).toBe('Tabela Global Mais Recente');
    expect(finalRes.body.items.find(i => i.id === prodMainId).preco_aplicado).toBe(9.25);
  });
});
