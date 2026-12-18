import { jest } from '@jest/globals';
import request from 'supertest';
import { server } from '../server.js';
import { db } from '../src/db.js';
import { hashPassword, sign } from '../src/auth.js';

describe('POST /api/admin/system/restart', () => {
  const tokens = {};
  const adminId = 'sys-restart-admin';

  let savedApiKey;
  let savedServiceId;
  let savedFetch;

  beforeAll(() => {
    const users = [
      { id: adminId, nome: 'Admin Restart', email: 'restart-admin@xiquim.local', role: 'admin' },
      { id: 'sys-restart-seller', nome: 'Seller Restart', email: 'restart-seller@xiquim.local', role: 'seller' },
      { id: 'sys-restart-cashier', nome: 'Cashier Restart', email: 'restart-cashier@xiquim.local', role: 'cashier' },
      { id: 'sys-restart-driver', nome: 'Driver Restart', email: 'restart-driver@xiquim.local', role: 'driver' },
      { id: 'sys-restart-web', nome: 'Web Restart', email: 'restart-web@xiquim.local', role: 'web_client' }
    ];
    const passHash = hashPassword('TestPass123!');
    for (const u of users) {
      db.prepare('INSERT OR IGNORE INTO usuarios (id, nome, email, senha_hash, role, ativo) VALUES (?, ?, ?, ?, ?, 1)')
        .run(u.id, u.nome, u.email, passHash, u.role);
      tokens[u.role] = sign({ sub: u.id, role: u.role, email: u.email });
    }
  });

  beforeEach(() => {
    savedApiKey = process.env.RENDER_API_KEY;
    savedServiceId = process.env.RENDER_SERVICE_ID;
    savedFetch = globalThis.fetch;
  });

  afterEach(() => {
    if (savedApiKey === undefined) delete process.env.RENDER_API_KEY;
    else process.env.RENDER_API_KEY = savedApiKey;

    if (savedServiceId === undefined) delete process.env.RENDER_SERVICE_ID;
    else process.env.RENDER_SERVICE_ID = savedServiceId;

    globalThis.fetch = savedFetch;
  });

  afterAll(() => {
    server.close();
  });

  it('1. returns 401 without token and 403 for seller, cashier, driver, and web_client', async () => {
    const noAuth = await request(server)
      .post('/api/admin/system/restart')
      .send({});
    expect(noAuth.status).toBe(401);

    for (const role of ['seller', 'cashier', 'driver', 'web_client']) {
      const res = await request(server)
        .post('/api/admin/system/restart')
        .set('Authorization', `Bearer ${tokens[role]}`)
        .send({});
      expect(res.status).toBe(403);
    }
  });

  it('2. returns 500 when RENDER_API_KEY or RENDER_SERVICE_ID is missing without calling fetch or activating cooldown', async () => {
    const fetchMock = jest.fn();
    globalThis.fetch = fetchMock;

    delete process.env.RENDER_API_KEY;
    process.env.RENDER_SERVICE_ID = 'srv-test-123';
    const resNoKey = await request(server)
      .post('/api/admin/system/restart')
      .set('Authorization', `Bearer ${tokens.admin}`)
      .send({});
    expect(resNoKey.status).toBe(500);
    expect(resNoKey.body.error).toBeDefined();

    process.env.RENDER_API_KEY = 'rnd_test_key';
    delete process.env.RENDER_SERVICE_ID;
    const resNoService = await request(server)
      .post('/api/admin/system/restart')
      .set('Authorization', `Bearer ${tokens.admin}`)
      .send({});
    expect(resNoService.status).toBe(500);
    expect(resNoService.body.error).toBeDefined();

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('3. returns 502 when mocked Render API responds with { ok: false, status: 503 } without activating cooldown', async () => {
    process.env.RENDER_API_KEY = 'rnd_test_key';
    process.env.RENDER_SERVICE_ID = 'srv-test-123';
    const fetchMock = jest.fn().mockResolvedValue({ ok: false, status: 503 });
    globalThis.fetch = fetchMock;

    const res = await request(server)
      .post('/api/admin/system/restart')
      .set('Authorization', `Bearer ${tokens.admin}`)
      .send({});

    expect(res.status).toBe(502);
    expect(res.body.error).toContain('503');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('4. returns 200 for admin when Render API succeeds, calls expected endpoint/headers, and logs audit_logs', async () => {
    const apiKey = 'rnd_secret_key_abc';
    const serviceId = 'srv-xiquim-999';
    process.env.RENDER_API_KEY = apiKey;
    process.env.RENDER_SERVICE_ID = serviceId;

    const fetchMock = jest.fn().mockResolvedValue({ ok: true, status: 202 });
    globalThis.fetch = fetchMock;

    const res = await request(server)
      .post('/api/admin/system/restart')
      .set('Authorization', `Bearer ${tokens.admin}`)
      .send({});

    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.message).toBeDefined();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [calledUrl, calledInit] = fetchMock.mock.calls[0];
    expect(calledUrl).toBe(`https://api.render.com/v1/services/${serviceId}/restart`);
    expect(calledInit.method).toBe('POST');
    expect(calledInit.headers.Authorization).toBe(`Bearer ${apiKey}`);

    const log = db.prepare(
      "SELECT * FROM audit_logs WHERE action='MANUAL_SERVER_RESTART' AND entity='sistema' AND entity_id=? ORDER BY created_at DESC, rowid DESC LIMIT 1"
    ).get(serviceId);
    expect(log).toBeDefined();
    expect(log.user_id).toBe(adminId);
  });

  it('5. returns 429 on immediate subsequent call due to 2-minute cooldown without calling fetch again', async () => {
    process.env.RENDER_API_KEY = 'rnd_secret_key_abc';
    process.env.RENDER_SERVICE_ID = 'srv-xiquim-999';

    const fetchMock = jest.fn().mockResolvedValue({ ok: true, status: 202 });
    globalThis.fetch = fetchMock;

    const res = await request(server)
      .post('/api/admin/system/restart')
      .set('Authorization', `Bearer ${tokens.admin}`)
      .send({});

    expect(res.status).toBe(429);
    expect(res.body.error).toBeDefined();
    expect(typeof res.body.retry_after_ms).toBe('number');
    expect(res.body.retry_after_ms).toBeGreaterThan(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
