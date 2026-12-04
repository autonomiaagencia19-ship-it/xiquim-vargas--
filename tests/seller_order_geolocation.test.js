import fs from 'node:fs';
import path from 'node:path';
import request from 'supertest';
import { server } from '../server.js';
import { db } from '../src/db.js';
import { hashPassword } from '../src/auth.js';

describe('Seller Order Geolocation (Backend Fail-Open + Static Frontend Guards)', () => {
  let adminToken;
  let sellerToken;
  let clientId;
  let productId;

  const adminId = 'geo-test-admin';
  const sellerId = 'geo-test-seller';

  beforeAll(async () => {
    const users = [
      { id: adminId, nome: 'Geo Admin', email: 'geoadmin@xiquim.local', role: 'admin' },
      { id: sellerId, nome: 'Geo Seller', email: 'geoseller@xiquim.local', role: 'seller' }
    ];
    for (const u of users) {
      if (!db.prepare('SELECT id FROM usuarios WHERE id=?').get(u.id)) {
        db.prepare('INSERT INTO usuarios (id, nome, email, senha_hash, role, ativo) VALUES (?, ?, ?, ?, ?, ?)').run(
          u.id, u.nome, u.email, hashPassword('TestPass123!'), u.role, 1
        );
      }
    }

    const adminRes = await request(server)
      .post('/api/auth/login')
      .send({ email: 'geoadmin@xiquim.local', password: 'TestPass123!' });
    adminToken = adminRes.body.token;

    const sellerRes = await request(server)
      .post('/api/auth/login')
      .send({ email: 'geoseller@xiquim.local', password: 'TestPass123!' });
    sellerToken = sellerRes.body.token;

    const pRes = await request(server)
      .post('/api/products')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ nome: 'Produto Geo Teste', preco_base: 25 });
    productId = pRes.body.item.id;

    await request(server)
      .post(`/api/stock/${productId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ delta: 500, tipo: 'ENTRADA' });

    const cRes = await request(server)
      .post('/api/clients')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        razao_social: 'Cliente Geo Teste',
        cnpj_cpf: `888${Date.now().toString().slice(-8)}`,
        endereco: 'Rua das Flores, 123',
        vendedor_id: sellerId
      });
    clientId = cRes.body.item.id;
  });

  afterAll(() => {
    server.close();
  });

  async function postSellerOrder(coordPayload) {
    return request(server)
      .post('/api/orders')
      .set('Authorization', `Bearer ${sellerToken}`)
      .send({
        cliente_id: clientId,
        origem: 'VENDEDOR',
        itens: [{ produto_id: productId, quantidade: 1 }],
        ...coordPayload
      });
  }

  it('accepts valid coordinates (-18.8511, -41.9495) and persists them exactly in origem_lat/origem_lng', async () => {
    const res = await postSellerOrder({ origem_lat: -18.8511, origem_lng: -41.9495 });

    expect(res.status).toBe(201);
    expect(res.body.item.origem_lat).toBe(-18.8511);
    expect(res.body.item.origem_lng).toBe(-41.9495);

    const row = db.prepare('SELECT origem_lat, origem_lng FROM pedidos WHERE id=?').get(res.body.item.id);
    expect(row).toEqual({ origem_lat: -18.8511, origem_lng: -41.9495 });
  });

  it.each([
    ['empty strings', { origem_lat: '', origem_lng: '' }],
    ['whitespace strings', { origem_lat: '   ', origem_lng: '-41.9495' }],
    ['zero pair (0, 0)', { origem_lat: 0, origem_lng: 0 }],
    ['out-of-range latitude (95, -41)', { origem_lat: 95, origem_lng: -41 }],
    ['out-of-range longitude (-18.85, 200)', { origem_lat: -18.85, origem_lng: 200 }],
    ['booleans (true, false)', { origem_lat: true, origem_lng: false }],
    ['boolean latitude with valid longitude', { origem_lat: true, origem_lng: -41.9495 }],
    ['explicit nulls', { origem_lat: null, origem_lng: null }],
    ['omitted/undefined coordinates', {}],
    ['partial coordinate (valid lat, null lng)', { origem_lat: -18.8511, origem_lng: null }],
    ['non-numeric string', { origem_lat: 'NaN', origem_lng: '-41.9495' }]
  ])('silently rejects invalid coordinates (%s) with Fail-Open status 201 and NULL/NULL in DB', async (_label, payload) => {
    const res = await postSellerOrder(payload);

    expect(res.status).toBe(201);
    expect(res.body.item.origem_lat).toBeNull();
    expect(res.body.item.origem_lng).toBeNull();

    const row = db.prepare('SELECT origem_lat, origem_lng FROM pedidos WHERE id=?').get(res.body.item.id);
    expect(row).toEqual({ origem_lat: null, origem_lng: null });
  });

  it('verifies static frontend guards in public/role.js (no window._currentSellerGeo and maximumAge: 0)', () => {
    const roleJsPath = path.resolve(process.cwd(), 'public', 'role.js');
    const content = fs.readFileSync(roleJsPath, 'utf8');

    expect(content).not.toContain('_currentSellerGeo');
    expect(content).toMatch(/async function getSellerOrderLocation\([\s\S]*?maximumAge:\s*0/);
    expect(content).toMatch(/async function sellerNewOrder\([\s\S]*?warmUpLocation/);
  });
});
