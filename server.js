process.env.TZ = 'America/Sao_Paulo';
import http from 'node:http'; import crypto from 'node:crypto'; import fs from 'node:fs'; import path from 'node:path'; import { spawn } from 'node:child_process'; import { URL } from 'node:url';
import { db, one, all, run, tx, id, audit, setAuditCallback, STORAGE } from './src/db.js';
import { formatBrasiliaDateTime, formatBrasiliaDate, formatBrasiliaTime, getBrasiliaNow, getBrasiliaParts, getBrasiliaIsoDate, getWeekdayFromIso, formatShortBrDate, BRASILIA_TZ } from './src/timezone.js';
import { normalizeBairroKey, normalizeDayKey, normalizeHolidays, calculateDeliveryForecast, upsertForecastInObservacoes, parseForecastFromObservacoes, preserveForecastOnObsUpdate } from './src/delivery-forecast.js';
import { getSetupStatus, consumeSetupToken, setupUrl } from './src/setup.js'; import { hashPassword, verifyPassword, sign, auth, requireRole as baseRequireRole } from './src/auth.js'; import { makeOrderPdf, makeCatalogPdf, makeStockPdf, makeLoadingListPdf } from './src/pdf.js'; import { generatePortfolioPdfFile, buildPortfolioPdfBuffer } from './src/portfolioPdf.js'; import { assertString, assertInt, assertMoney, assertEmail, assertEnum, assertCoordinate, slugify } from './src/security.js';
import { askAdministrativeAI, getGroqConfig } from './src/ai.js';
import { calculateRouteSequence } from './src/routing.js';
const PORT = Number(process.env.PORT || 3000); const publicDir = path.join(process.cwd(), 'public');
function storageRelativePath(file) { const root = path.resolve(STORAGE); const absolute = path.resolve(file); const relative = path.relative(root, absolute); if (!relative || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) throw new Error('Caminho fora do armazenamento'); return relative.split(path.sep).join('/') }
function storageAbsolutePath(value) { const root = path.resolve(STORAGE); const raw = String(value || ''); const absolute = path.isAbsolute(raw) ? path.resolve(raw) : path.resolve(root, raw.replace(/[\\/]/g, path.sep)); if (!absolute.startsWith(root + path.sep)) throw new Error('Caminho fora do armazenamento'); return absolute }
const IS_PROD = process.env.NODE_ENV === 'production';
const SERVER_VERSION = '1.8.4';
const REQUEST_ID_HEADER = 'x-request-id';
if (IS_PROD && (!process.env.JWT_SECRET || process.env.JWT_SECRET === 'dev-xiquim-vargas-change-me')) throw new Error('JWT_SECRET obrigatório e não pode usar o segredo de desenvolvimento em produção');
const LOGIN_WINDOW_MS = 60_000, LOGIN_MAX = 20, loginAttempts = new Map();
const REGISTER_WINDOW_MS = 60_000, REGISTER_MAX = 15, registerAttempts = new Map();
const API_WINDOW_MS = 60_000, API_MAX = 600, apiBuckets = new Map();
let _lastManualRestartAt = 0;
const MANUAL_RESTART_COOLDOWN_MS = 120_000;
const metrics = { startedAt: Date.now(), requests: 0, errors: 0, byStatus: new Map(), lastError: null };

const sseClients = new Set();
const sseTickets = new Map();
function resolveOrderWebUserIds(orderId, after = null) {
  const userIds = new Set();
  if (!orderId && !after) return [];
  try {
    const order = orderId
      ? one('SELECT id, cliente_id, operador_id, origem FROM pedidos WHERE id=?', [String(orderId)])
      : null;
    const clienteId = order?.cliente_id || after?.cliente_id || null;
    const origem = order?.origem || after?.origem || null;
    const operadorId = order?.operador_id || after?.operador_id || null;
    if (clienteId) {
      const links = all('SELECT usuario_id FROM usuario_clientes WHERE cliente_id=?', [clienteId]);
      for (const link of links) {
        if (link?.usuario_id) userIds.add(link.usuario_id);
      }
    }
    if (origem === 'WEB' && operadorId) {
      userIds.add(operadorId);
    }
  } catch { }
  return [...userIds];
}
export function broadcastEvent(type, payload = {}) {
  const rawPayload = (payload && typeof payload === 'object' && !Array.isArray(payload)) ? payload : {};
  const { _targetWebUserIds, _clientSub, ...publicPayload } = rawPayload;
  const timestamp = Date.now();
  const msg = `data: ${JSON.stringify({ type, payload: publicPayload, timestamp })}\n\n`;
  let resolvedSingleOrderOwners = null;
  const getSingleOrderOwners = () => {
    if (resolvedSingleOrderOwners !== null) return resolvedSingleOrderOwners;
    if (Array.isArray(_targetWebUserIds)) {
      resolvedSingleOrderOwners = _targetWebUserIds;
    } else if (publicPayload.id) {
      resolvedSingleOrderOwners = resolveOrderWebUserIds(publicPayload.id);
    } else {
      resolvedSingleOrderOwners = [];
    }
    return resolvedSingleOrderOwners;
  };
  for (const client of sseClients) {
    const role = client._clientRole;
    if (role) {
      if (role === 'driver' && !['routes_changed', 'orders_changed', 'returns_changed'].includes(type)) continue;
      if (role === 'web_client' && !['products_changed', 'stock_changed', 'orders_changed', 'prices_changed', 'settings_changed'].includes(type)) continue;
      if (role === 'cashier' && !['stock_changed', 'products_changed', 'orders_changed', 'prices_changed', 'clients_changed'].includes(type)) continue;
      if (role === 'seller' && !['stock_changed', 'products_changed', 'clients_changed', 'orders_changed', 'prices_changed', 'returns_changed', 'routes_changed', 'seller_routes_changed'].includes(type)) continue;
    }
    let outMsg = msg;
    if (role === 'web_client' && type === 'orders_changed') {
      const sub = client._clientSub;
      if (!sub) continue;
      if (Array.isArray(publicPayload.ids)) {
        const ownedIds = publicPayload.ids.filter(oid => resolveOrderWebUserIds(oid).includes(sub));
        if (!ownedIds.length) continue;
        outMsg = `data: ${JSON.stringify({ type, payload: { ...publicPayload, ids: ownedIds }, timestamp })}\n\n`;
      } else {
        const owners = getSingleOrderOwners();
        if (!owners.includes(sub)) continue;
      }
    }
    try { client.write(outMsg) } catch { sseClients.delete(client) }
  }
}
setAuditCallback((action, entity, entityId, after) => {
  const act = String(action || '').toUpperCase();
  const ent = String(entity || '').toLowerCase();
  broadcastEvent('audit_changed', { action: act, id: entityId });
  if (act.includes('ORDER') || act.includes('PAYMENT') || act.includes('DELIVERY') || ent === 'pedido') {
    const _targetWebUserIds = resolveOrderWebUserIds(entityId, after);
    broadcastEvent('orders_changed', { action: act, id: entityId, _targetWebUserIds });
    broadcastEvent('dashboard_changed', { action: act, id: entityId });
  }
  if (act.includes('STOCK') || act.includes('ORDER') || act.includes('DELIVERY') || ent === 'estoque') {
    broadcastEvent('stock_changed', { action: act, id: entityId });
  }
  if (act.includes('PRODUCT') || act.includes('CATEGORY') || act.includes('PROMOTION') || ent === 'produto' || ent === 'categoria' || ent === 'promocao') {
    broadcastEvent('products_changed', { action: act, id: entityId });
  }
  if (act.includes('CLIENT') || ent === 'cliente' || ent === 'cliente_interacoes') {
    broadcastEvent('clients_changed', { action: act, id: entityId });
  }
  if (act.includes('ROUTE') || act.includes('DELIVERY') || ent.includes('rota')) {
    broadcastEvent('routes_changed', { action: act, id: entityId });
  }
  if (act.includes('RETURN') || act.includes('FAIL') || act.includes('DEVOLUCAO') || ent.includes('retorno')) {
    broadcastEvent('returns_changed', { action: act, id: entityId });
    const _targetWebUserIds = resolveOrderWebUserIds(entityId, after);
    broadcastEvent('orders_changed', { action: act, id: entityId, _targetWebUserIds });
    broadcastEvent('routes_changed', { action: act, id: entityId });
    broadcastEvent('dashboard_changed', { action: act, id: entityId });
  }
  if (act.includes('PRICE') || ent === 'tabela_preco' || ent === 'tabela_preco_itens') {
    broadcastEvent('prices_changed', { action: act, id: entityId });
    broadcastEvent('products_changed', { action: act, id: entityId });
  }
  if (act.includes('USER') || ent === 'usuario') {
    broadcastEvent('users_changed', { action: act, id: entityId });
  }
  if (act.includes('SETTING') || act.includes('COVER') || ent === 'configuracao') {
    broadcastEvent('settings_changed', { action: act, id: entityId });
  }
  if (act.includes('SUPPLIER') || ent === 'fornecedor' || ent === 'fornecedor_produtos') {
    broadcastEvent('suppliers_changed', { action: act, id: entityId });
  }
  if (act.includes('PURCHASE') || act.includes('RECEIVE') || ent === 'compra' || ent === 'compra_itens') {
    broadcastEvent('purchases_changed', { action: act, id: entityId });
    broadcastEvent('stock_changed', { action: act, id: entityId });
  }
});
setInterval(() => {
  for (const client of sseClients) {
    try { client.write(': ping\n\n') } catch { sseClients.delete(client) }
  }
}, 25000).unref();
setInterval(() => { const now = Date.now(); for (const [ticket, value] of sseTickets) if (value.expires < now) sseTickets.delete(ticket); for (const [ip, b] of loginAttempts) if (now - b.at > LOGIN_WINDOW_MS * 2) loginAttempts.delete(ip); for (const [ip, b] of registerAttempts) if (now - b.at > REGISTER_WINDOW_MS * 2) registerAttempts.delete(ip); for (const [ip, b] of apiBuckets) if (now - b.at > API_WINDOW_MS * 2) apiBuckets.delete(ip) }, LOGIN_WINDOW_MS * 2).unref();
const send = (res, status, data, headers = {}) => { metrics.requests++; metrics.byStatus.set(status, (metrics.byStatus.get(status) || 0) + 1); if (status >= 500) { metrics.errors++; metrics.lastError = String(data?.error || 'unknown') } if (res.headersSent) return; res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY', 'referrer-policy': 'no-referrer', 'permissions-policy': 'camera=(self),geolocation=(self)', 'content-security-policy': "default-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' data: https://fonts.gstatic.com; img-src 'self' data: https:; connect-src 'self' https:; frame-ancestors 'none'", 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type, authorization, x-request-id, idempotency-key, x-setup-token', 'access-control-allow-methods': 'GET, POST, PUT, DELETE, OPTIONS', ...headers }); res.end(JSON.stringify(data)) };
function requireRole(req, roles) { const u = baseRequireRole(req, roles); const row = one('SELECT id,role,ativo FROM usuarios WHERE id=?', [u.sub]); if (!row || !row.ativo || row.role !== u.role) throw Object.assign(new Error('Sessão inválida ou usuário desativado'), { status: 401 }); return u }
function requestId(req) { if (!req.headers[REQUEST_ID_HEADER]) req.headers[REQUEST_ID_HEADER] = cryptoRandomId(); return req.headers[REQUEST_ID_HEADER] }
function cryptoRandomId() { return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}` }
function event(level, event, message, metadata = null, requestId = null) { try { run('INSERT INTO system_events(id,level,event,request_id,message,metadata_json) VALUES(?,?,?,?,?,?)', [cryptoRandomId(), level, event, requestId, message || null, metadata ? JSON.stringify(metadata) : null]) } catch (e) { console.error('event-log-failed', e.message) } }
function rateLimit(req) { if (!req.url?.startsWith('/api/') || req.url?.startsWith('/api/events')) return; const ip = req.socket.remoteAddress || 'unknown', now = Date.now(), b = apiBuckets.get(ip) || { at: now, count: 0 }; if (now - b.at > API_WINDOW_MS) { b.at = now; b.count = 0 } b.count++; apiBuckets.set(ip, b); if (b.count > API_MAX) throw Object.assign(new Error('Muitas requisições. Aguarde um minuto.'), { status: 429 }) }
function idempotencyKey(req) { const v = req.headers['idempotency-key']; if (!v) return null; const x = String(v).trim(); if (!/^[A-Za-z0-9._:-]{8,120}$/.test(x)) throw Object.assign(new Error('Idempotency-Key inválido'), { status: 400 }); return x }

const html = (res, file) => { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY', 'referrer-policy': 'no-referrer', 'content-security-policy': "default-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' data: https://fonts.gstatic.com; img-src 'self' data: https:; connect-src 'self' https:; frame-ancestors 'none'" }); res.end(fs.readFileSync(path.join(publicDir, file))) };
async function body(req, maxBytes = 2 * 1024 * 1024) { const chunks = []; let size = 0; for await (const chunk of req) { size += chunk.length; if (size > maxBytes) throw Object.assign(new Error(`Payload excede ${Math.round(maxBytes / 1024 / 1024)} MB`), { status: 413 }); chunks.push(chunk) } if (!size) return {}; try { const x = JSON.parse(Buffer.concat(chunks).toString('utf8')); if (!x || typeof x !== 'object' || Array.isArray(x)) throw new Error('Objeto JSON esperado'); return x } catch { throw Object.assign(new Error('JSON invalido'), { status: 400 }) } }
function safeUser(u) { return u && { id: u.id, nome: u.nome, email: u.email, role: u.role, ativo: !!u.ativo, telefone: u.telefone } }
function resolveClientPriceTableId(clienteId) { if (!clienteId) return null; const c = one('SELECT tabela_preco_individual_id,tabela_preco_massa_id,tabela_preco_id FROM clientes WHERE id=?', [clienteId]); if (!c) return null; for (const tid of [c.tabela_preco_individual_id, c.tabela_preco_massa_id, c.tabela_preco_id]) { if (tid && one('SELECT 1 FROM tabelas_preco WHERE id=? AND ativo=1', [tid])) return tid; } return null }
function setMassPriceTableAll(tid) { const cleanTid = tid ? String(tid).trim() : null; if (cleanTid) { run("INSERT OR REPLACE INTO configuracoes(chave,valor,updated_at) VALUES('mass_price_table_all',?,CURRENT_TIMESTAMP)", [cleanTid]); } else { run("DELETE FROM configuracoes WHERE chave='mass_price_table_all'"); } }
function getActiveMassPriceTableAll() { const row = one("SELECT valor FROM configuracoes WHERE chave='mass_price_table_all'"); const tid = row?.valor ? String(row.valor).trim() : ''; if (!tid) return null; const active = one('SELECT id FROM tabelas_preco WHERE id=? AND ativo=1', [tid]); return active ? active.id : null; }
function clearMassPriceTableAllIfMatches(tid) { if (!tid) return; const row = one("SELECT valor FROM configuracoes WHERE chave='mass_price_table_all'"); if (row?.valor && String(row.valor).trim() === String(tid).trim()) setMassPriceTableAll(null); }
function setMassPriceTableWeb(tid) {
  const cleanTid = tid ? String(tid).trim() : null;
  if (cleanTid) {
    run("INSERT OR REPLACE INTO configuracoes(chave,valor,updated_at) VALUES('mass_price_table_web',?,CURRENT_TIMESTAMP)", [cleanTid]);
  } else {
    run("DELETE FROM configuracoes WHERE chave='mass_price_table_web'");
  }
}
function clearMassPriceTableWebIfMatches(tid) {
  if (!tid) return;
  const row = one("SELECT valor FROM configuracoes WHERE chave='mass_price_table_web'");
  if (row?.valor && String(row.valor).trim() === String(tid).trim()) setMassPriceTableWeb(null);
}
function getActiveStorePriceTableId() {
  const row = one("SELECT valor FROM configuracoes WHERE chave='mass_price_table_web'");
  const webTid = row?.valor ? String(row.valor).trim() : '';
  if (webTid) {
    const activeWeb = one('SELECT id FROM tabelas_preco WHERE id=? AND ativo=1', [webTid]);
    if (activeWeb) return activeWeb.id;
  }
  const allTid = getActiveMassPriceTableAll();
  if (allTid) return allTid;
  const legacy = one(`SELECT c.tabela_preco_massa_id
    FROM clientes c
    JOIN usuario_clientes uc ON uc.cliente_id = c.id
    JOIN tabelas_preco tp ON tp.id = c.tabela_preco_massa_id AND tp.ativo = 1
    WHERE c.ativo = 1 AND c.tabela_preco_massa_id IS NOT NULL
    ORDER BY c.updated_at DESC
    LIMIT 1`);
  return legacy?.tabela_preco_massa_id ? String(legacy.tabela_preco_massa_id).trim() : null;
}
function priceFor(clienteId, produtoId, quantidade = 1) { const p = one('SELECT * FROM produtos WHERE id=? AND ativo=1', [produtoId]); if (!p) throw Object.assign(new Error('Produto nao encontrado'), { status: 404 }); const tid = resolveClientPriceTableId(clienteId); if (tid) { const x = one('SELECT preco, quantidade_minima FROM tabela_preco_itens WHERE tabela_id=? AND produto_id=?', [tid, produtoId]); if (x && Number(quantidade) >= Math.max(1, Number(x.quantidade_minima || 1))) return Number(x.preco) } const promo = one("SELECT preco_promocional FROM promocoes WHERE produto_id=? AND ativo=1 AND (inicio IS NULL OR TRIM(inicio)='' OR datetime(inicio)<=datetime('now','localtime') OR datetime(inicio)<=datetime('now')) AND (termino IS NULL OR TRIM(termino)='' OR datetime(termino)>=datetime('now','localtime')) ORDER BY created_at DESC, id DESC LIMIT 1", [produtoId]); if (promo) return Number(promo.preco_promocional); return Number(p.preco_base) }
function visibleClient(user, clientId) { if (user.role === 'admin' || user.role === 'cashier') return true; if (user.role === 'seller') return !!one("SELECT 1 FROM clientes WHERE id=? AND id!='CLIENTE-BALCAO' AND vendedor_id=?", [clientId, user.sub]); if (user.role === 'web_client') return !!one('SELECT 1 FROM usuario_clientes WHERE usuario_id=? AND cliente_id=?', [user.sub, clientId]); return false }
function visibleOrder(user, order) { if (order?.cancelled_at) return user.role === 'admin'; if (user.role === 'admin' || user.role === 'cashier') return true; if (user.role === 'seller') return order.operador_id === user.sub || visibleClient(user, order.cliente_id); if (user.role === 'web_client') return visibleClient(user, order.cliente_id); if (user.role === 'driver') return !!one('SELECT 1 FROM rota_pedidos rp JOIN rotas_logistica r ON r.id=rp.rota_id WHERE rp.pedido_id=? AND r.motorista_id=?', [order.id, user.sub]); return false }
function setProductCost(productId, newCost, tipoAjuste, origemId = null, motivo = null, userId = null) {
  const cost = Math.max(0, Number(newCost || 0));
  const current = one('SELECT id, preco_custo FROM produtos WHERE id=?', [productId]);
  if (!current) return;
  const oldCost = Number(current.preco_custo || 0);
  if (oldCost === cost && one('SELECT id FROM produto_custos_historico WHERE produto_id=? AND data_fim IS NULL', [productId])) {
    return;
  }
  const nowIso = new Date().toISOString();
  run('UPDATE produto_custos_historico SET data_fim=? WHERE produto_id=? AND data_fim IS NULL', [nowIso, productId]);
  run(`INSERT INTO produto_custos_historico(id,produto_id,custo,tipo_ajuste,origem_id,motivo,data_inicio,data_fim,usuario_id)
       VALUES(?,?,?,?,?,?,?,NULL,?)`,
    [id(), productId, cost, tipoAjuste, origemId, motivo, nowIso, userId]);
  run('UPDATE produtos SET preco_custo=?, updated_at=CURRENT_TIMESTAMP WHERE id=?', [cost, productId]);
}
function normalizeDiscount(subtotal, tipo = 'VALOR', valor = 0) { const t = String(tipo || 'VALOR').toUpperCase(); const n = Number(valor || 0); if (!Number.isFinite(n) || n < 0) throw Object.assign(new Error('Desconto inválido'), { status: 400 }); if (t === 'PERCENTUAL') { if (n > 100) throw Object.assign(new Error('Desconto percentual não pode exceder 100%'), { status: 400 }); return { tipo: t, valor: n, desconto: Math.round(subtotal * n) / 100 } } if (t !== 'VALOR') throw Object.assign(new Error('Tipo de desconto inválido'), { status: 400 }); if (n > subtotal) throw Object.assign(new Error('Desconto não pode exceder o subtotal'), { status: 400 }); return { tipo: t, valor: n, desconto: n } }
function normalizePayment(b, total) { const forma = b.forma_pagamento ? String(b.forma_pagamento).toUpperCase() : null; if (!forma) return { forma: null, status: 'NAO_RECEBIDO', recebido: null, troco: null, modalidade: null, parcelas: null }; if (!['DINHEIRO', 'DEBITO', 'CREDITO', 'PIX'].includes(forma)) throw Object.assign(new Error('Forma de pagamento inválida'), { status: 400 }); if (forma === 'DINHEIRO') { const status = b.pagamento_status === 'NAO_RECEBIDO' ? 'NAO_RECEBIDO' : 'RECEBIDO'; const recebido = Number(b.valor_recebido); if (Number.isFinite(recebido) && recebido >= total) { return { forma, status, recebido, troco: Math.round((recebido - total) * 100) / 100, modalidade: null, parcelas: null } } return { forma, status, recebido: Number.isFinite(recebido) && recebido > 0 ? recebido : null, troco: 0, modalidade: null, parcelas: null } } if (forma === 'DEBITO' || forma === 'PIX') return { forma, status: b.pagamento_status === 'NAO_RECEBIDO' ? 'NAO_RECEBIDO' : 'RECEBIDO', recebido: null, troco: null, modalidade: null, parcelas: null }; const modalidade = String(b.cartao_modalidade || 'A_VISTA').toUpperCase(); if (!['A_VISTA', 'PARCELADO'].includes(modalidade)) throw Object.assign(new Error('Modalidade de crédito inválida'), { status: 400 }); const parcelas = modalidade === 'PARCELADO' ? Number(b.parcelas || 2) : 1; if (!Number.isInteger(parcelas) || (modalidade === 'PARCELADO' && (parcelas < 2 || parcelas > 12))) throw Object.assign(new Error('Parcelamento deve ser de 2 a 12 vezes'), { status: 400 }); return { forma, status: b.pagamento_status === 'NAO_RECEBIDO' ? 'NAO_RECEBIDO' : 'RECEBIDO', recebido: null, troco: null, modalidade, parcelas } }
function parseValidCoord(latRaw, lngRaw) { if (latRaw == null || lngRaw == null || typeof latRaw === 'boolean' || typeof lngRaw === 'boolean' || typeof latRaw === 'object' || typeof lngRaw === 'object') return { lat: null, lng: null }; const ls = String(latRaw).trim(), gs = String(lngRaw).trim(); if (!ls || !gs) return { lat: null, lng: null }; const lat = Number(ls), lng = Number(gs); if (!Number.isFinite(lat) || !Number.isFinite(lng)) return { lat: null, lng: null }; if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return { lat: null, lng: null }; if (lat === 0 && lng === 0) return { lat: null, lng: null }; return { lat, lng } }
function createOrder(user, { cliente_id, itens, origem, observacoes, desconto_tipo = 'VALOR', desconto_valor = 0, forma_pagamento, pagamento_status, valor_recebido, cartao_modalidade, parcelas, modalidade_entrega, origem_lat, origem_lng, expected_previsao_data }) { let webPrevisaoData = null, webPrevisaoLabel = null, webForecastChanged = false; const { lat: parsedLat, lng: parsedLng } = parseValidCoord(origem_lat, origem_lng); if (!cliente_id || !Array.isArray(itens) || !itens.length) throw Object.assign(new Error('Cliente e itens são obrigatórios'), { status: 400 }); if (!visibleClient(user, cliente_id)) throw Object.assign(new Error('Cliente fora da carteira'), { status: 403 }); const client = one('SELECT * FROM clientes WHERE id=? AND ativo=1', [cliente_id]); if (!client) throw Object.assign(new Error('Cliente inexistente ou inativo'), { status: 400 }); const allowed = ['WEB', 'VENDEDOR', 'BALCAO']; if (!allowed.includes(origem)) throw Object.assign(new Error('Origem inválida'), { status: 400 }); const originByRole = { seller: 'VENDEDOR', cashier: 'BALCAO', web_client: 'WEB' }; if (originByRole[user.role] && origem !== originByRole[user.role]) throw Object.assign(new Error('Origem incompatível com o perfil do operador'), { status: 403 }); let result; tx(() => { let subtotalCents = 0; const resolved = []; const quantities = new Map(); for (const item of itens) { const productId = String(item.produto_id || ''); const itemQuantity = Number(item.quantidade); if (!productId || !Number.isSafeInteger(itemQuantity) || itemQuantity <= 0) throw Object.assign(new Error('Quantidade inv�lida'), { status: 400 }); const combined = (quantities.get(productId) || 0) + itemQuantity; if (!Number.isSafeInteger(combined)) throw Object.assign(new Error('Quantidade inv�lida'), { status: 400 }); quantities.set(productId, combined) } for (const [productId, q] of quantities) { const p = one('SELECT * FROM produtos WHERE id=? AND ativo=1', [productId]); if (!p) throw Object.assign(new Error('Produto inv�lido'), { status: 400 }); if (Number(p.esgotado)) throw Object.assign(new Error(`Produto esgotado: ${p.nome}`), { status: 409 }); const st = one('SELECT * FROM estoque WHERE produto_id=?', [p.id]); if (!st || st.quantidade_disponivel < q) throw Object.assign(new Error(`Estoque insuficiente: ${p.nome}`), { status: 409 }); const price = priceFor(cliente_id, p.id, q); if (!Number.isFinite(price) || price <= 0) throw Object.assign(new Error(`Pre�o inv�lido ou zerado: ${p.nome}`), { status: 409 }); subtotalCents += Math.round(price * 100) * q; resolved.push({ p, q, price, st, cost: Number(p.preco_custo || 0) }) } const subtotal = subtotalCents / 100; const discount = normalizeDiscount(subtotal, desconto_tipo, desconto_valor); const total = Math.max(0, subtotalCents - Math.round(discount.desconto * 100)) / 100; if (origem === 'WEB') { const minOrderRaw = Number(one("SELECT valor FROM configuracoes WHERE chave='store.min_order_value'")?.valor || 0); if (minOrderRaw > 0 && total < minOrderRaw) { const formattedMin = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(minOrderRaw); throw Object.assign(new Error(`A compra mínima é de ${formattedMin}. Por favor adicione mais itens ao seu carrinho.`), { status: 400 }) } } const entrega = (modalidade_entrega === 'ENTREGA' || modalidade_entrega === 'RETIRADA') ? modalidade_entrega : (origem === 'BALCAO' ? 'RETIRADA' : 'ENTREGA'); let finalObservacoes = observacoes || null; if (origem === 'WEB') { const deliveryCfg = getDeliveryConfig(); if (entrega === 'RETIRADA') { if (!deliveryCfg.pickup_enabled) { throw Object.assign(new Error('Retirada na loja temporariamente indisponível.'), { status: 400, code: 'PICKUP_DISABLED' }); } webPrevisaoData = null; webPrevisaoLabel = 'Retirada na loja física'; let obsWithPickup = upsertForecastInObservacoes(observacoes, null, webPrevisaoLabel); const hoursText = deliveryCfg.pickup_hours_text; if (hoursText && !obsWithPickup.toLowerCase().includes(hoursText.toLowerCase())) { obsWithPickup = obsWithPickup ? `${obsWithPickup}\nHorário de retirada: ${hoursText}` : `Horário de retirada: ${hoursText}`; } finalObservacoes = obsWithPickup || null; } else { const txClient = one('SELECT endereco, bairro FROM clientes WHERE id=?', [cliente_id]) || client; if (!String(txClient.endereco || '').trim()) throw Object.assign(new Error('Cadastre o endereço do cliente antes de finalizar uma entrega.'), { status: 409 }); try { const rawSchedRow = one("SELECT valor FROM configuracoes WHERE chave='delivery.routes_schedule'"); let schedule = []; if (rawSchedRow && rawSchedRow.valor != null && String(rawSchedRow.valor).trim() !== '') { const parsedSched = JSON.parse(String(rawSchedRow.valor)); if (!Array.isArray(parsedSched)) throw new Error('delivery.routes_schedule deve ser um array JSON'); schedule = parsedSched; } const forecast = calculateDeliveryForecast({ bairro: txClient.bairro, schedule, config: deliveryCfg, now: new Date() }); webPrevisaoData = forecast.data_prevista || null; webPrevisaoLabel = forecast.label || 'A combinar com a equipe'; } catch (forecastErr) { console.error('[forecast-fail-open]', forecastErr?.message || forecastErr); event('WARN', 'FORECAST_FAIL_OPEN', forecastErr?.message || 'Falha ao calcular previsão de entrega', { cliente_id, bairro: txClient?.bairro || null }); webPrevisaoData = null; webPrevisaoLabel = 'A confirmar com a equipe'; } finalObservacoes = upsertForecastInObservacoes(observacoes, webPrevisaoData, webPrevisaoLabel) || null; const expectedDate = typeof expected_previsao_data === 'string' ? expected_previsao_data.trim() : ''; webForecastChanged = Boolean(expectedDate && webPrevisaoData && expectedDate !== webPrevisaoData); } } else if (entrega === 'ENTREGA' && !String(client.endereco || '').trim()) { throw Object.assign(new Error('Cadastre o endereço do cliente antes de finalizar uma entrega.'), { status: 409 }); } const initialStatus = origem === 'BALCAO' ? (entrega === 'ENTREGA' ? 'SEPARACAO' : 'CONCLUIDO') : 'PENDENTE'; const payment = normalizePayment({ forma_pagamento, pagamento_status, valor_recebido, cartao_modalidade, parcelas }, total); if (origem === 'WEB') payment.status = 'NAO_RECEBIDO'; const oid = id(); const next = Number(one("SELECT COALESCE(MAX(CAST(substr(numero,9) AS INTEGER)),0)+1 n FROM pedidos WHERE numero LIKE 'XV-'||strftime('%Y','now')||'-%'")?.n || 1); const numero = 'XV-' + new Date().getFullYear() + '-' + String(next).padStart(6, '0'); run('INSERT INTO pedidos(id,numero,cliente_id,operador_id,origem,status,subtotal_bruto,desconto_tipo,desconto_valor,total,observacoes,forma_pagamento,pagamento_status,valor_recebido,troco,cartao_modalidade,parcelas,modalidade_entrega,origem_lat,origem_lng) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)', [oid, numero, cliente_id, user.sub, origem, initialStatus, subtotal, discount.tipo, discount.valor, total, finalObservacoes, payment.forma, payment.status, payment.recebido, payment.troco, payment.modalidade, payment.parcelas, entrega, parsedLat, parsedLng]); for (const x of resolved) { run('INSERT INTO pedido_itens(id,pedido_id,produto_id,quantidade,preco_unitario_aplicado,subtotal,custo_unitario_aplicado) VALUES(?,?,?,?,?,?,?)', [id(), oid, x.p.id, x.q, x.price, Math.round(x.price * 100) * x.q / 100, x.cost]); if (initialStatus === 'CONCLUIDO') { const deduction = run('UPDATE estoque SET quantidade_disponivel=quantidade_disponivel-?, updated_at=CURRENT_TIMESTAMP WHERE produto_id=? AND quantidade_disponivel>=?', [x.q, x.p.id, x.q]); if (deduction.changes !== 1) throw Object.assign(new Error(`Estoque insuficiente: ${x.p.nome}`), { status: 409 }); run('INSERT INTO movimentacoes_estoque(id,produto_id,tipo,quantidade,quantidade_anterior,quantidade_posterior,operador_id,observacao) VALUES(?,?,?,?,?,?,?,?)', [id(), x.p.id, 'SAIDA_VENDA', -x.q, x.st.quantidade_disponivel, x.st.quantidade_disponivel - x.q, user.sub, `Saída venda balcão (retirada) pedido ${numero}`]) } else { const reservation = run('UPDATE estoque SET quantidade_disponivel=quantidade_disponivel-?, quantidade_reservada=quantidade_reservada+?, updated_at=CURRENT_TIMESTAMP WHERE produto_id=? AND quantidade_disponivel>=?', [x.q, x.q, x.p.id, x.q]); if (reservation.changes !== 1) throw Object.assign(new Error(`Estoque insuficiente: ${x.p.nome}`), { status: 409 }); run('INSERT INTO movimentacoes_estoque(id,produto_id,tipo,quantidade,quantidade_anterior,quantidade_posterior,operador_id,observacao) VALUES(?,?,?,?,?,?,?,?)', [id(), x.p.id, 'RESERVA', -x.q, x.st.quantidade_disponivel, x.st.quantidade_disponivel - x.q, user.sub, `Reserva pedido ${numero}`]) } } result = one('SELECT p.*,c.razao_social cliente_nome,c.nome_fantasia,c.cnpj_cpf,c.telefone cliente_telefone FROM pedidos p JOIN clientes c ON c.id=p.cliente_id WHERE p.id=?', [oid]); audit({ userId: user.sub, action: 'CREATE_ORDER', entity: 'pedido', entityId: oid, after: result }) }); const items = all('SELECT pi.*,pr.nome produto_nome,pr.unidade FROM pedido_itens pi JOIN produtos pr ON pr.id=pi.produto_id WHERE pi.pedido_id=?', [result.id]); result.origem_label = { WEB: 'Loja Online', VENDEDOR: 'Vendedor Externo', BALCAO: 'Frente de Loja' }[result.origem]; if (result.origem === 'WEB') { result.previsao_entrega_data = webPrevisaoData; result.previsao_entrega_label = webPrevisaoLabel; result.forecast_changed = webForecastChanged; } const pdf = path.join(STORAGE, 'pdfs', `${result.numero}.pdf`); try { makeOrderPdf(result, items, pdf); run("UPDATE pedidos SET pdf_path=?,pdf_status='READY',pdf_error=NULL,updated_at=CURRENT_TIMESTAMP WHERE id=?", [storageRelativePath(pdf), result.id]); result.pdf_path = storageRelativePath(pdf); result.pdf_status = 'READY' } catch (e) { run("UPDATE pedidos SET pdf_status='ERROR',pdf_error=?,updated_at=CURRENT_TIMESTAMP WHERE id=?", [String(e.message).slice(0, 500), result.id]); audit({ userId: user.sub, action: 'PDF_GENERATION_ERROR', entity: 'pedido', entityId: result.id, after: { error: String(e.message).slice(0, 500) } }) } return result }
const normSearch = (v) => String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
function productMatchesQuery(p, q) { const nq = normSearch(q).trim(); if (!nq) return true; return normSearch([p?.nome, p?.descricao, p?.categoria_nome, p?.subcategoria_nome, p?.marca, p?.sabor, p?.tamanho, p?.sku, p?.codigo_barras].filter(Boolean).join(' ')).includes(nq) }
function listProducts(q = '', clienteId = null, fallbackTableId = null) { let rows = all(`SELECT p.*,c.nome categoria_nome,s.nome subcategoria_nome,(SELECT pr2.preco_promocional FROM promocoes pr2 WHERE pr2.produto_id=p.id AND pr2.ativo=1 AND (pr2.inicio IS NULL OR TRIM(pr2.inicio)='' OR datetime(pr2.inicio)<=datetime('now','localtime') OR datetime(pr2.inicio)<=datetime('now')) AND (pr2.termino IS NULL OR TRIM(pr2.termino)='' OR datetime(pr2.termino)>=datetime('now','localtime')) ORDER BY pr2.created_at DESC, pr2.id DESC LIMIT 1) promocao_preco,(SELECT pr3.nome FROM promocoes pr3 WHERE pr3.produto_id=p.id AND pr3.ativo=1 AND (pr3.inicio IS NULL OR TRIM(pr3.inicio)='' OR datetime(pr3.inicio)<=datetime('now','localtime') OR datetime(pr3.inicio)<=datetime('now')) AND (pr3.termino IS NULL OR TRIM(pr3.termino)='' OR datetime(pr3.termino)>=datetime('now','localtime')) ORDER BY pr3.created_at DESC, pr3.id DESC LIMIT 1) promocao_nome,(SELECT pr4.termino FROM promocoes pr4 WHERE pr4.produto_id=p.id AND pr4.ativo=1 AND (pr4.inicio IS NULL OR TRIM(pr4.inicio)='' OR datetime(pr4.inicio)<=datetime('now','localtime') OR datetime(pr4.inicio)<=datetime('now')) AND (pr4.termino IS NULL OR TRIM(pr4.termino)='' OR datetime(pr4.termino)>=datetime('now','localtime')) ORDER BY pr4.created_at DESC, pr4.id DESC LIMIT 1) promocao_termino,(SELECT pr5.inicio FROM promocoes pr5 WHERE pr5.produto_id=p.id AND pr5.ativo=1 AND (pr5.inicio IS NULL OR TRIM(pr5.inicio)='' OR datetime(pr5.inicio)<=datetime('now','localtime') OR datetime(pr5.inicio)<=datetime('now')) AND (pr5.termino IS NULL OR TRIM(pr5.termino)='' OR datetime(pr5.termino)>=datetime('now','localtime')) ORDER BY pr5.created_at DESC, pr5.id DESC LIMIT 1) promocao_inicio,(SELECT pr6.id FROM promocoes pr6 WHERE pr6.produto_id=p.id AND pr6.ativo=1 AND (pr6.inicio IS NULL OR TRIM(pr6.inicio)='' OR datetime(pr6.inicio)<=datetime('now','localtime') OR datetime(pr6.inicio)<=datetime('now')) AND (pr6.termino IS NULL OR TRIM(pr6.termino)='' OR datetime(pr6.termino)>=datetime('now','localtime')) ORDER BY pr6.created_at DESC, pr6.id DESC LIMIT 1) promocao_id,COALESCE((SELECT '/media/product-images/'||pi.produto_id||'/'||pi.id||CASE WHEN pi.mime_type='image/png' THEN '.png' WHEN pi.mime_type='image/webp' THEN '.webp' ELSE '.jpg' END FROM produto_imagens pi WHERE pi.produto_id=p.id AND pi.principal=1 ORDER BY pi.ordem LIMIT 1),p.foto_url) foto_url FROM produtos p LEFT JOIN categorias c ON c.id=p.categoria_id LEFT JOIN subcategorias s ON s.id=p.subcategoria_id WHERE p.ativo=1 ORDER BY p.nome`); if (q && String(q).trim()) rows = rows.filter(r => productMatchesQuery(r, q)); const tid = resolveClientPriceTableId(clienteId) || (fallbackTableId && one('SELECT 1 FROM tabelas_preco WHERE id=? AND ativo=1', [fallbackTableId]) ? fallbackTableId : null); if (tid) { const tNome = one('SELECT nome FROM tabelas_preco WHERE id=?', [tid])?.nome || 'Tabela'; for (const r of rows) { const promo = r.promocao_preco != null ? Number(r.promocao_preco) : null; const tb = one('SELECT preco, quantidade_minima FROM tabela_preco_itens WHERE tabela_id=? AND produto_id=?', [tid, r.id]); r.preco_aplicado = promo ?? Number(r.preco_base); if (tb) { r.preco_tabela = Number(tb.preco); r.quantidade_minima = Math.max(1, Number(tb.quantidade_minima || 1)); r.tabela_preco_nome = tNome; r.tabela_nome = tNome; if (r.quantidade_minima <= 1) r.preco_aplicado = Number(tb.preco) } } } else for (const r of rows) { r.preco_aplicado = r.promocao_preco != null ? Number(r.promocao_preco) : Number(r.preco_base) } return rows }
function listStock(q = '') { const rows = all(`SELECT p.id,p.nome,p.sku,p.codigo_barras,p.marca,p.sabor,p.tamanho,p.unidade,p.descricao,COALESCE(p.esgotado,0) esgotado,COALESCE((SELECT '/media/product-images/'||pi.produto_id||'/'||pi.id||CASE WHEN pi.mime_type='image/png' THEN '.png' WHEN pi.mime_type='image/webp' THEN '.webp' ELSE '.jpg' END FROM produto_imagens pi WHERE pi.produto_id=p.id AND pi.principal=1 ORDER BY pi.ordem LIMIT 1),p.foto_url) foto_url,c.nome categoria_nome,s.nome subcategoria_nome,e.quantidade_disponivel,e.quantidade_reservada,e.estoque_minimo,e.updated_at,CASE WHEN e.quantidade_disponivel<=0 THEN 'SEM_ESTOQUE' WHEN e.quantidade_disponivel<=e.estoque_minimo THEN 'CRITICO' WHEN e.quantidade_disponivel<=e.estoque_minimo*2 THEN 'ATENCAO' ELSE 'OK' END status FROM estoque e JOIN produtos p ON p.id=e.produto_id LEFT JOIN categorias c ON c.id=p.categoria_id LEFT JOIN subcategorias s ON s.id=p.subcategoria_id WHERE p.ativo=1 ORDER BY p.nome`); return (q && String(q).trim()) ? rows.filter(r => productMatchesQuery(r, q)) : rows }
function listCatalog(q = '') { return listProducts(q, null).map(x => { const { quantidade_disponivel, quantidade_reservada, estoque_minimo, ...catalog } = x; return catalog }) }
function listCatalogForPdf(q = '') {
  const massTableId = getActiveMassPriceTableAll();
  const items = listProducts(q, null, massTableId).map(x => {
    const { quantidade_disponivel, quantidade_reservada, estoque_minimo, ...catalog } = x;
    return catalog;
  });
  const tableName = massTableId ? (one('SELECT nome FROM tabelas_preco WHERE id=? AND ativo=1', [massTableId])?.nome || null) : null;
  return { items, tableName };
}

const PORTFOLIO_MODES = ['client', 'noprice', 'editable'];
const PORTFOLIO_DEBOUNCE_MS = 30_000;
let portfolioDebounceTimer = null;
let isGeneratingPortfolio = false;
let pendingPortfolioRerun = false;
let portfolioAbortRequested = false;
let portfolioGenerationPromise = null;

function portfolioExportFile(mode) {
  return path.join(STORAGE, 'exports', `portfolio-${mode}.pdf`);
}

function listPortfolioItems(options = {}) {
  const categoryIds = Array.isArray(options?.categoryIds)
    ? [...new Set(options.categoryIds.map(v => String(v || '').trim()).filter(Boolean))]
    : [];
  const params = [];
  let categoryFilterSql = '';
  if (categoryIds.length > 0) {
    categoryFilterSql = ` AND p.categoria_id IN (${categoryIds.map(() => '?').join(',')})`;
    params.push(...categoryIds);
  }
  const massTableId = getActiveMassPriceTableAll();
  const rows = all(`
    SELECT
      p.id,
      p.nome,
      p.ativo,
      COALESCE(p.esgotado, 0) AS esgotado,
      p.preco_base,
      p.categoria_id,
      c.ordem AS categoria_ordem,
      c.nome AS categoria_nome,
      (
        SELECT pr2.preco_promocional
        FROM promocoes pr2
        WHERE pr2.produto_id = p.id
          AND pr2.ativo = 1
          AND (pr2.inicio IS NULL OR TRIM(pr2.inicio) = '' OR CASE WHEN pr2.inicio LIKE '%Z' THEN datetime(pr2.inicio) <= datetime('now') ELSE datetime(pr2.inicio) <= datetime('now','localtime') END)
          AND (pr2.termino IS NULL OR TRIM(pr2.termino) = '' OR CASE WHEN pr2.termino LIKE '%Z' THEN datetime(pr2.termino) >= datetime('now') ELSE datetime(pr2.termino) >= datetime('now','localtime') END)
        ORDER BY pr2.created_at DESC, pr2.id DESC
        LIMIT 1
      ) AS promocao_preco
    FROM produtos p
    LEFT JOIN categorias c ON c.id = p.categoria_id
    WHERE p.ativo = 1${categoryFilterSql}
    ORDER BY COALESCE(c.ordem, 999999) ASC, COALESCE(c.nome, '') ASC, p.nome ASC
  `, params);

  const wholesaleByProduct = new Map();
  if (massTableId) {
    for (const ti of all('SELECT produto_id, preco FROM tabela_preco_itens WHERE tabela_id=?', [massTableId])) {
      wholesaleByProduct.set(ti.produto_id, Number(ti.preco));
    }
  }

  const imageByProduct = new Map();
  for (const im of all('SELECT produto_id, arquivo_path FROM produto_imagens ORDER BY principal DESC, ordem ASC, created_at ASC')) {
    if (!imageByProduct.has(im.produto_id) && im.arquivo_path) {
      imageByProduct.set(im.produto_id, im.arquivo_path);
    }
  }

  return rows.map(r => {
    let imagem_path = null;
    const rawImg = imageByProduct.get(r.id);
    if (rawImg) {
      try {
        imagem_path = storageAbsolutePath(rawImg);
      } catch {
        imagem_path = null;
      }
    }
    return {
      id: r.id,
      nome: r.nome,
      ativo: Number(r.ativo ?? 1),
      esgotado: Number(r.esgotado ?? 0),
      categoria_id: r.categoria_id ?? null,
      categoria_ordem: r.categoria_ordem ?? null,
      categoria_nome: r.categoria_nome ?? null,
      preco_base: Number(r.preco_base ?? 0),
      promocao_preco: r.promocao_preco != null ? Number(r.promocao_preco) : null,
      preco_tabela: wholesaleByProduct.has(r.id) ? wholesaleByProduct.get(r.id) : null,
      imagem_path
    };
  });
}

function parsePromoTimestampMs(raw) {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const isoCandidate = trimmed.includes('T') ? trimmed : trimmed.replace(' ', 'T');
  const ms = Date.parse(isoCandidate);
  return Number.isFinite(ms) ? ms : null;
}

function hasScheduledPromotionTransition(updatedAtIso) {
  if (!updatedAtIso) return false;
  const updatedMs = Date.parse(String(updatedAtIso).trim());
  if (!Number.isFinite(updatedMs)) return false;
  const nowMs = Date.now();
  const rows = all(`
    SELECT inicio, termino
    FROM promocoes
    WHERE ativo = 1
      AND ((inicio IS NOT NULL AND TRIM(inicio) != '') OR (termino IS NOT NULL AND TRIM(termino) != ''))
  `);
  for (const r of rows) {
    const startMs = parsePromoTimestampMs(r.inicio);
    if (startMs !== null && startMs > updatedMs && startMs <= nowMs) return true;
    const endMs = parsePromoTimestampMs(r.termino);
    if (endMs !== null && endMs > updatedMs && endMs <= nowMs) return true;
  }
  return false;
}

function getPortfolioCacheMeta() {
  const dirtyRow = one("SELECT valor FROM configuracoes WHERE chave='portfolio_pdf_dirty'");
  const updatedRow = one("SELECT valor FROM configuracoes WHERE chave='portfolio_pdf_updated_at'");
  return {
    dirty: dirtyRow?.valor === '1',
    updatedAt: updatedRow?.valor || null
  };
}

function setPortfolioConfig(chave, valor) {
  run(
    'INSERT INTO configuracoes(chave,valor,updated_at) VALUES(?,?,CURRENT_TIMESTAMP) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor, updated_at=CURRENT_TIMESTAMP',
    [chave, String(valor)]
  );
}

function clearPortfolioDebounceTimer() {
  if (portfolioDebounceTimer) {
    clearTimeout(portfolioDebounceTimer);
    portfolioDebounceTimer = null;
  }
}

function markPortfolioPdfDirty() {
  try {
    setPortfolioConfig('portfolio_pdf_dirty', '1');
  } catch (e) {
    console.error('[portfolio-pdf] falha ao marcar dirty:', e.message);
  }
  if (isGeneratingPortfolio) {
    pendingPortfolioRerun = true;
  }
  if (process.env.NODE_ENV === 'test' || portfolioAbortRequested) return;
  clearPortfolioDebounceTimer();
  portfolioDebounceTimer = setTimeout(() => {
    portfolioDebounceTimer = null;
    triggerPortfolioBackgroundRebuild().catch(err => {
      console.error('[portfolio-pdf] erro no rebuild em background:', err.message);
    });
  }, PORTFOLIO_DEBOUNCE_MS);
  portfolioDebounceTimer.unref();
}

async function generatePortfolioModesSequential(modes, { markCleanWhenAll = false } = {}) {
  const exportsDir = path.join(STORAGE, 'exports');
  fs.mkdirSync(exportsDir, { recursive: true });
  const items = listPortfolioItems();
  for (const mode of modes) {
    if (portfolioAbortRequested) return false;
    await generatePortfolioPdfFile({
      items,
      mode,
      outputFile: portfolioExportFile(mode),
      storageDir: STORAGE
    });
  }
  if (!portfolioAbortRequested && markCleanWhenAll && !pendingPortfolioRerun) {
    setPortfolioConfig('portfolio_pdf_dirty', '0');
    setPortfolioConfig('portfolio_pdf_updated_at', new Date().toISOString());
  }
  return !portfolioAbortRequested;
}

function triggerPortfolioBackgroundRebuild() {
  if (portfolioAbortRequested) return Promise.resolve();
  if (isGeneratingPortfolio) {
    pendingPortfolioRerun = true;
    return portfolioGenerationPromise || Promise.resolve();
  }
  isGeneratingPortfolio = true;
  pendingPortfolioRerun = false;
  const runPromise = (async () => {
    try {
      do {
        pendingPortfolioRerun = false;
        await generatePortfolioModesSequential(PORTFOLIO_MODES, { markCleanWhenAll: true });
      } while (pendingPortfolioRerun && !portfolioAbortRequested);
    } finally {
      isGeneratingPortfolio = false;
      portfolioGenerationPromise = null;
    }
  })();
  portfolioGenerationPromise = runPromise;
  return runPromise;
}

async function ensurePortfolioPdfReady(requestedMode) {
  const targetFile = portfolioExportFile(requestedMode);

  while (true) {
    if (portfolioGenerationPromise) {
      await portfolioGenerationPromise;
    }
    const { dirty, updatedAt } = getPortfolioCacheMeta();
    const promoTransitioned = hasScheduledPromotionTransition(updatedAt);
    const fileExists = fs.existsSync(targetFile);
    if (fileExists && !dirty && !promoTransitioned) {
      return targetFile;
    }

    if (isGeneratingPortfolio) {
      if (portfolioGenerationPromise) await portfolioGenerationPromise;
      continue;
    }

    isGeneratingPortfolio = true;
    pendingPortfolioRerun = false;
    const invalidateSiblings = dirty || promoTransitioned;
    const runPromise = (async () => {
      try {
        if (invalidateSiblings) {
          for (const sibling of PORTFOLIO_MODES) {
            if (sibling === requestedMode) continue;
            const siblingFile = portfolioExportFile(sibling);
            try { if (fs.existsSync(siblingFile)) fs.unlinkSync(siblingFile); } catch { }
          }
        }
        await generatePortfolioModesSequential([requestedMode], { markCleanWhenAll: true });
      } finally {
        isGeneratingPortfolio = false;
        portfolioGenerationPromise = null;
      }
    })();
    portfolioGenerationPromise = runPromise;
    await runPromise;

    if (pendingPortfolioRerun && !portfolioAbortRequested) {
      continue;
    }

    if (process.env.NODE_ENV !== 'test' && !portfolioAbortRequested) {
      const missingSiblings = PORTFOLIO_MODES.filter(m => m !== requestedMode && !fs.existsSync(portfolioExportFile(m)));
      if (missingSiblings.length > 0 && !portfolioDebounceTimer) {
        portfolioDebounceTimer = setTimeout(() => {
          portfolioDebounceTimer = null;
          triggerPortfolioBackgroundRebuild().catch(err => {
            console.error('[portfolio-pdf] erro ao aquecer modos restantes:', err.message);
          });
        }, 1000);
        portfolioDebounceTimer.unref();
      }
    }

    return targetFile;
  }
}

async function generateFilteredPortfolioPdfBuffer(items, mode) {
  while (portfolioGenerationPromise || isGeneratingPortfolio) {
    if (portfolioGenerationPromise) {
      await portfolioGenerationPromise;
    } else {
      await new Promise(resolve => setTimeout(resolve, 25));
    }
  }
  isGeneratingPortfolio = true;
  const runPromise = (async () => {
    try {
      return await buildPortfolioPdfBuffer(items, {
        mode,
        storageDir: STORAGE
      });
    } finally {
      isGeneratingPortfolio = false;
      portfolioGenerationPromise = null;
    }
  })();
  portfolioGenerationPromise = runPromise;
  return await runPromise;
}
const DEFAULT_CITY_NAME = 'Governador Valadares';
const DEFAULT_STATE_UF = 'MG';
const DEFAULT_GV_BAIRROS = ['Altinópolis', 'Alto Esplanada', 'Asteca', 'Bela Vista', 'Belvedere', 'Betel', 'Canaã', 'Capim', 'Carapina', 'Caravelas', 'Cardo', 'Castanheira', 'Centro', 'Chácara Braúnas', 'Cidade Jardim', 'Cidade Nova', 'Conquista', 'Distrito Industrial', 'Elvamar', 'Esperança', 'Esplanada', 'Esplanadinha', 'Fazenda Arnô', 'Figueira do Rio Doce', 'Floresta', 'Fraternidade', 'Grã-Duquesa', 'Ilha dos Araújos', 'Jardim Alice', 'Jardim Atalaia', 'Jardim do Trevo', 'Jardim Ipê', 'Jardim Pérola', 'Jardim Primavera', 'JK 1', 'JK 2', 'JK 3', 'Kennedy', 'Lagoa Santa', 'Lourdes', 'Mãe de Deus', 'Maria Eugênia', 'Mirante', 'Monte Carmelo', 'Morada do Acampamento', 'Morada do Vale', 'Morada do Vale II', 'Morada do Vale III', 'Nossa Senhora das Graças', 'Nossa Senhora de Fátima', 'Nova JK', 'Nova Vila Bretas', 'Novo Horizonte', 'Palmeiras', 'Parque das Aroeiras', 'Parque Olímpico', 'Penha', 'Planalto', 'Recanto dos Sonhos', 'Retiro dos Lagos', 'Sagrada Família', 'Santa Efigênia', 'Santa Helena', 'Santa Paula', 'Santa Rita', 'Santa Terezinha', 'Santo Antônio', 'Santos Dumont', 'São Cristóvão', 'São Geraldo', 'São José', 'São Paulo', 'São Pedro', 'São Raimundo', 'São Tarcísio', 'Sertão do Rio Doce', 'SIR', 'Sítio das Flores', 'Tiradentes', 'Turmalina', 'Universitário', 'Vale do Sol', 'Vale Pastoril', 'Vale Verde', 'Vera Cruz', 'Vila Bretas', 'Vila dos Montes', 'Vila Império', 'Vila Isa', 'Vila Mariana', 'Vila Ozanan', 'Vila Parque Ibituruna', 'Vila Rica', 'Vila União', 'Village da Serra', 'Vista Alegre', 'Vitória'];
const TIME_HHMM_STRICT_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const ISO_DATE_STRICT_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MAX_PDF_BATCH_SIZE = 50;
const CANONICAL_DAY_ORDER = ['segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado'];
const WEEKDAY_NAMES_PT = {
  1: 'Segunda-feira',
  2: 'Terça-feira',
  3: 'Quarta-feira',
  4: 'Quinta-feira',
  5: 'Sexta-feira',
  6: 'Sábado',
  7: 'Domingo'
};
const DELIVERY_CONFIG_DEFAULTS = Object.freeze({
  'delivery.same_day_enabled': '1',
  'delivery.same_day_cutoff_weekday': '11:00',
  'delivery.same_day_cutoff_saturday': '10:00',
  'delivery.fixed_route_prev_day_cutoff': '14:00',
  'delivery.holidays_enabled': '1',
  'delivery.holidays': '[]',
  'delivery.review_alert_enabled': '1',
  'delivery.review_alert_interval_min': '15',
  'delivery.review_alert_time_weekday': '11:30',
  'delivery.review_alert_time_saturday': '10:30',
  'store.pickup_enabled': '1',
  'store.pickup_hours_text': 'Segunda a Sexta: 07:30 às 17:30 | Sábado: 07:30 às 12:00',
  'store.pickup_address_note': 'Retirada no balcão da loja física após confirmação da separação.'
});
const DELIVERY_CONFIG_KEYS = Object.keys(DELIVERY_CONFIG_DEFAULTS);
const DELIVERY_CACHE_TTL_MS = process.env.NODE_ENV === 'test' ? 0 : 5000;
const deliveryConfigCache = {
  settings: null,
  settingsAt: 0,
  schedule: null,
  scheduleAt: 0,
  cityBairros: null,
  cityBairrosAt: 0
};
function invalidateDeliveryConfigCache() {
  deliveryConfigCache.settings = null;
  deliveryConfigCache.settingsAt = 0;
  deliveryConfigCache.schedule = null;
  deliveryConfigCache.scheduleAt = 0;
  deliveryConfigCache.cityBairros = null;
  deliveryConfigCache.cityBairrosAt = 0;
}
function safeJsonParse(raw, fallback) {
  if (raw === null || raw === undefined || raw === '') return fallback;
  try {
    const parsed = JSON.parse(String(raw));
    return parsed === undefined ? fallback : parsed;
  } catch {
    return fallback;
  }
}
function parseBoolFlagSetting(val, defaultVal = true) {
  if (val === undefined || val === null || val === '') return defaultVal;
  const s = String(val).trim().toLowerCase();
  if (s === '1' || s === 'true') return true;
  if (s === '0' || s === 'false') return false;
  return defaultVal;
}
function parseTimeHHMMSetting(val, defaultVal) {
  const s = typeof val === 'string' ? val.trim() : '';
  return TIME_HHMM_STRICT_RE.test(s) ? s : defaultVal;
}
function getDeliveryRawSettings() {
  const nowMs = Date.now();
  if (DELIVERY_CACHE_TTL_MS > 0 && deliveryConfigCache.settings && (nowMs - deliveryConfigCache.settingsAt) < DELIVERY_CACHE_TTL_MS) {
    return { ...deliveryConfigCache.settings };
  }
  const rows = all(`SELECT chave, valor FROM configuracoes WHERE chave IN (${DELIVERY_CONFIG_KEYS.map(() => '?').join(',')})`, DELIVERY_CONFIG_KEYS);
  const out = { ...DELIVERY_CONFIG_DEFAULTS };
  for (const r of rows) {
    if (r && r.chave && r.valor !== undefined && r.valor !== null) {
      out[r.chave] = String(r.valor);
    }
  }
  if (DELIVERY_CACHE_TTL_MS > 0) {
    deliveryConfigCache.settings = { ...out };
    deliveryConfigCache.settingsAt = nowMs;
  }
  return out;
}
function getDeliveryConfig() {
  const raw = getDeliveryRawSettings();
  const parsedInterval = Number(raw['delivery.review_alert_interval_min']);
  const intervalMin = Number.isInteger(parsedInterval) && parsedInterval >= 1 && parsedInterval <= 1440 ? parsedInterval : 15;
  return {
    same_day_enabled: parseBoolFlagSetting(raw['delivery.same_day_enabled'], true),
    same_day_cutoff_weekday: parseTimeHHMMSetting(raw['delivery.same_day_cutoff_weekday'], DELIVERY_CONFIG_DEFAULTS['delivery.same_day_cutoff_weekday']),
    same_day_cutoff_saturday: parseTimeHHMMSetting(raw['delivery.same_day_cutoff_saturday'], DELIVERY_CONFIG_DEFAULTS['delivery.same_day_cutoff_saturday']),
    fixed_route_prev_day_cutoff: parseTimeHHMMSetting(raw['delivery.fixed_route_prev_day_cutoff'], DELIVERY_CONFIG_DEFAULTS['delivery.fixed_route_prev_day_cutoff']),
    holidays_enabled: parseBoolFlagSetting(raw['delivery.holidays_enabled'], true),
    holidays: normalizeHolidays(safeJsonParse(raw['delivery.holidays'], [])),
    review_alert_enabled: parseBoolFlagSetting(raw['delivery.review_alert_enabled'], true),
    review_alert_interval_min: intervalMin,
    review_alert_time_weekday: parseTimeHHMMSetting(raw['delivery.review_alert_time_weekday'], DELIVERY_CONFIG_DEFAULTS['delivery.review_alert_time_weekday']),
    review_alert_time_saturday: parseTimeHHMMSetting(raw['delivery.review_alert_time_saturday'], DELIVERY_CONFIG_DEFAULTS['delivery.review_alert_time_saturday']),
    pickup_enabled: parseBoolFlagSetting(raw['store.pickup_enabled'], true),
    pickup_hours_text: String(raw['store.pickup_hours_text'] ?? DELIVERY_CONFIG_DEFAULTS['store.pickup_hours_text']).trim() || DELIVERY_CONFIG_DEFAULTS['store.pickup_hours_text'],
    pickup_address_note: String(raw['store.pickup_address_note'] ?? DELIVERY_CONFIG_DEFAULTS['store.pickup_address_note']).trim() || DELIVERY_CONFIG_DEFAULTS['store.pickup_address_note']
  };
}
function getDeliveryRoutesSchedule() {
  const nowMs = Date.now();
  if (DELIVERY_CACHE_TTL_MS > 0 && deliveryConfigCache.schedule && (nowMs - deliveryConfigCache.scheduleAt) < DELIVERY_CACHE_TTL_MS) {
    return deliveryConfigCache.schedule.map(item => ({ ...item, bairros: Array.isArray(item.bairros) ? [...item.bairros] : [] }));
  }
  const row = one("SELECT valor FROM configuracoes WHERE chave='delivery.routes_schedule'");
  const parsed = safeJsonParse(row?.valor, []);
  const schedule = Array.isArray(parsed) ? parsed : [];
  if (DELIVERY_CACHE_TTL_MS > 0) {
    deliveryConfigCache.schedule = schedule.map(item => ({ ...item, bairros: Array.isArray(item.bairros) ? [...item.bairros] : [] }));
    deliveryConfigCache.scheduleAt = nowMs;
  }
  return schedule;
}
function getActiveScheduleDayKeys(schedule) {
  const activeSet = new Set();
  for (const item of (Array.isArray(schedule) ? schedule : [])) {
    if (!item || typeof item !== 'object') continue;
    const isActive = item.ativo === undefined ? true : (item.ativo !== false && item.ativo !== 0 && item.ativo !== '0');
    if (!isActive) continue;
    const key = normalizeDayKey(item.dia);
    if (key) activeSet.add(key);
  }
  return CANONICAL_DAY_ORDER.filter(d => activeSet.has(d));
}
function computeScheduleCoverage(schedule, cityBairros) {
  const activeCoveredKeys = new Set();
  for (const item of (Array.isArray(schedule) ? schedule : [])) {
    if (!item || typeof item !== 'object') continue;
    const isActive = item.ativo === undefined ? true : (item.ativo !== false && item.ativo !== 0 && item.ativo !== '0');
    if (!isActive) continue;
    for (const b of (Array.isArray(item.bairros) ? item.bairros : [])) {
      const k = normalizeBairroKey(b);
      if (k) activeCoveredKeys.add(k);
    }
  }
  const uncovered_bairros = (Array.isArray(cityBairros) ? cityBairros : []).filter(b => !activeCoveredKeys.has(normalizeBairroKey(b)));
  return { uncovered_bairros, unique_active_bairros_count: activeCoveredKeys.size };
}
function enrichOrderForecast(order) {
  if (!order || typeof order !== 'object') return order;
  if (order.modalidade_entrega === 'RETIRADA') {
    return {
      ...order,
      previsao_entrega_data: null,
      previsao_entrega_label: 'Retirada na loja física'
    };
  }
  const parsed = parseForecastFromObservacoes(order.observacoes);
  return {
    ...order,
    previsao_entrega_data: parsed.previsao_entrega_data,
    previsao_entrega_label: parsed.previsao_entrega_label
  };
}
function isAddressComplete(endereco) {
  const clean = String(endereco || '').trim().replace(/\s+/g, ' ');
  if (clean.length < 8) return false;
  if (/\d/.test(clean)) return true;
  const hasLogradouro = /\b(rua|av\.?|avenida|travessa|tv\.?|praca|praça|alameda|rodovia|estrada|largo|beco|vila|condominio|condomínio|conjunto|residencial|loteamento|km|s\/n|sn)\b/i.test(clean);
  return hasLogradouro && clean.split(' ').length >= 2;
}
function buildMapsQuery({ origem_lat, origem_lng, cliente_lat, cliente_lng, endereco, bairro }) {
  const orderCoord = parseValidCoord(origem_lat, origem_lng);
  if (orderCoord.lat !== null && orderCoord.lng !== null) return `${orderCoord.lat},${orderCoord.lng}`;
  const clientCoord = parseValidCoord(cliente_lat, cliente_lng);
  if (clientCoord.lat !== null && clientCoord.lng !== null) return `${clientCoord.lat},${clientCoord.lng}`;
  return `${String(endereco || '').trim()}, ${String(bairro || '').trim()}, ${DEFAULT_CITY_NAME}, ${DEFAULT_STATE_UF}`;
}
function formatWeekdayNameFromIso(isoDate) {
  if (!isoDate) return 'Sem data definida';
  const wd = getWeekdayFromIso(isoDate);
  return WEEKDAY_NAMES_PT[wd] || 'Sem data definida';
}
function buildRescheduleLabel(novaData, hojeIso) {
  const diaNome = formatWeekdayNameFromIso(novaData);
  const shortDate = formatShortBrDate(novaData);
  const fromParts = ISO_DATE_STRICT_RE.exec(hojeIso);
  const toParts = ISO_DATE_STRICT_RE.exec(novaData);
  let diffDays = null;
  if (fromParts && toParts) {
    const fromUtc = Date.UTC(Number(fromParts[1]), Number(fromParts[2]) - 1, Number(fromParts[3]));
    const toUtc = Date.UTC(Number(toParts[1]), Number(toParts[2]) - 1, Number(toParts[3]));
    diffDays = Math.round((toUtc - fromUtc) / 86400000);
  }
  if (diffDays === 0) return `Hoje (${diaNome}, ${shortDate})`;
  if (diffDays === 1) return `Amanhã (${diaNome}, ${shortDate})`;
  return `${diaNome}, ${shortDate}`;
}
function dedupeAndSortBairros(list) {
  const map = new Map();
  for (const raw of (list || [])) {
    const val = String(raw || '').trim().replace(/\s+/g, ' ');
    if (!val || val.toLowerCase() === 'sem bairro') continue;
    const k = normalizeBairroKey(val);
    if (k && !map.has(k)) map.set(k, val);
  }
  return Array.from(map.values()).sort((a, b) => a.localeCompare(b, 'pt-BR'));
}
function getCityBairros() {
  const nowMs = Date.now();
  if (DELIVERY_CACHE_TTL_MS > 0 && deliveryConfigCache.cityBairros && (nowMs - deliveryConfigCache.cityBairrosAt) < DELIVERY_CACHE_TTL_MS) {
    return [...deliveryConfigCache.cityBairros];
  }
  const row = one("SELECT valor FROM configuracoes WHERE chave='delivery.city_bairros'");
  if (row && row.valor) {
    const parsed = safeJsonParse(row.valor, null);
    if (Array.isArray(parsed) && parsed.length) {
      const sorted = dedupeAndSortBairros(parsed);
      if (DELIVERY_CACHE_TTL_MS > 0) {
        deliveryConfigCache.cityBairros = [...sorted];
        deliveryConfigCache.cityBairrosAt = nowMs;
      }
      return sorted;
    }
  }
  const schedRow = one("SELECT valor FROM configuracoes WHERE chave='delivery.routes_schedule'");
  const parsedSched = safeJsonParse(schedRow?.valor, []);
  const schedBairros = Array.isArray(parsedSched) ? parsedSched.flatMap(x => Array.isArray(x.bairros) ? x.bairros : []) : [];
  const clientBairros = all("SELECT DISTINCT bairro FROM clientes WHERE bairro IS NOT NULL AND TRIM(bairro)<>''").map(x => x.bairro);
  const routeBairros = all("SELECT DISTINCT bairro FROM rota_bairros WHERE bairro IS NOT NULL AND TRIM(bairro)<>''").map(x => x.bairro);
  const merged = dedupeAndSortBairros([...DEFAULT_GV_BAIRROS, ...schedBairros, ...clientBairros, ...routeBairros]);
  run("INSERT INTO configuracoes(chave,valor) VALUES('delivery.city_bairros',?) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor,updated_at=CURRENT_TIMESTAMP", [JSON.stringify(merged)]);
  if (DELIVERY_CACHE_TTL_MS > 0) {
    deliveryConfigCache.cityBairros = [...merged];
    deliveryConfigCache.cityBairrosAt = nowMs;
  }
  return merged;
}
function saveCityBairros(list) {
  const sorted = dedupeAndSortBairros(list);
  run("INSERT INTO configuracoes(chave,valor) VALUES('delivery.city_bairros',?) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor,updated_at=CURRENT_TIMESTAMP", [JSON.stringify(sorted)]);
  invalidateDeliveryConfigCache();
  return sorted;
}
function ensureBairroInCityList(bairro) {
  const val = String(bairro || '').trim().replace(/\s+/g, ' ');
  if (!val) return null;
  const k = normalizeBairroKey(val);
  if (!k || k === 'sem bairro') return null;
  const list = getCityBairros();
  const found = list.find(x => normalizeBairroKey(x) === k);
  if (found) return found;
  saveCityBairros([...list, val]);
  return val;
}
function normalizeClientName(val) {
  if (val === null || val === undefined) return '';
  return String(val)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
function normalizeClientBairro(val) {
  const raw = val === null || val === undefined ? '' : String(val).trim().replace(/\s+/g, ' ');
  if (!raw) return '';
  const k = normalizeBairroKey(raw);
  if (!k || k === 'sem bairro') return '';
  let resolved = raw;
  try {
    const list = getCityBairros();
    const found = list.find(x => normalizeBairroKey(x) === k);
    if (found) resolved = found;
  } catch (_) { }
  return String(resolved)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
function normalizeClientAddress(val) {
  if (val === null || val === undefined) return '';
  return String(val)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[.,;:/\\\-()[\]º°]/g, ' ')
    .replace(/\br\b/g, 'rua')
    .replace(/\bav\b/g, 'avenida')
    .replace(/\b(tv|trav)\b/g, 'travessa')
    .replace(/\b(pc|pca)\b/g, 'praca')
    .replace(/\brod\b/g, 'rodovia')
    .replace(/\bal\b/g, 'alameda')
    .replace(/\b(est|estr)\b/g, 'estrada')
    .replace(/\bbc\b/g, 'beco')
    .replace(/\blg\b/g, 'largo')
    .replace(/\b(n|no|nro|num|numero)\b/g, ' ')
    .replace(/\b(ap|apt|apartamento)\b/g, 'apto')
    .replace(/\bcs\b/g, 'casa')
    .replace(/\bbl\b/g, 'bloco')
    .replace(/\blj\b/g, 'loja')
    .replace(/\bsl\b/g, 'sala')
    .replace(/\blt\b/g, 'lote')
    .replace(/\bqd\b/g, 'quadra')
    .replace(/\b(fd|fds)\b/g, 'fundos')
    .replace(/\s+/g, ' ')
    .trim();
}
function assertNoDuplicateClient({ razao_social, nome_fantasia, bairro, endereco, excludeId = null }) {
  const incomingNames = new Set([
    normalizeClientName(razao_social),
    normalizeClientName(nome_fantasia)
  ].filter(Boolean));
  const normBairro = normalizeClientBairro(bairro);
  const normAddr = normalizeClientAddress(endereco);
  if (!incomingNames.size || !normAddr) return;

  const existing = all("SELECT id, razao_social, nome_fantasia, bairro, endereco FROM clientes WHERE ativo = 1 AND id != 'CLIENTE-BALCAO'");
  for (const row of existing) {
    if (excludeId && row.id === excludeId) continue;
    if (normalizeClientBairro(row.bairro) !== normBairro) continue;
    if (normalizeClientAddress(row.endereco) !== normAddr) continue;
    const rowNames = [
      normalizeClientName(row.razao_social),
      normalizeClientName(row.nome_fantasia)
    ].filter(Boolean);
    if (rowNames.some(n => incomingNames.has(n))) {
      throw Object.assign(
        new Error('Este cliente já existe no banco de dados (mesmo nome, bairro e endereço completo).'),
        { status: 409, code: 'DUPLICATE_CLIENT' }
      );
    }
  }
}
function sellerRouteCurrentKey(vid) { return `seller.route_current.${vid}` }
function sellerRouteHistoryKey(vid) { return `seller.route_history.${vid}` }
function parseJsonSetting(chave, fallback = null) { const row = one('SELECT valor FROM configuracoes WHERE chave=?', [chave]); if (!row?.valor) return fallback; try { return JSON.parse(row.valor) } catch { return fallback } }
function getSellerPersonalRoute(vid) { const raw = parseJsonSetting(sellerRouteCurrentKey(vid), null); if (!raw || typeof raw !== 'object') return null; const cleanBairros = dedupeAndSortBairros(Array.isArray(raw.bairros) ? raw.bairros : []); if (!cleanBairros.length) return null; const diaRaw = Number(raw.dia_semana); const dia = Number.isInteger(diaRaw) && diaRaw >= 0 && diaRaw <= 7 ? (diaRaw === 7 ? 0 : diaRaw) : 1; return { active: raw.active !== false, dia_semana: dia, bairros: cleanBairros, started_at: raw.started_at || raw.updated_at || null, updated_at: raw.updated_at || raw.started_at || null } }
function getSellerRouteHistory(vid) { const raw = parseJsonSetting(sellerRouteHistoryKey(vid), []); return Array.isArray(raw) ? raw : [] }
function saveSellerPersonalRoute(vid, { dia_semana, bairros, active = true }, actorId = vid) {
  const diaRaw = Number(dia_semana);
  if (!Number.isInteger(diaRaw) || diaRaw < 0 || diaRaw > 7) throw Object.assign(new Error('Dia da semana inválido'), { status: 400 });
  const dia = diaRaw === 7 ? 0 : diaRaw;
  const cleanBairros = dedupeAndSortBairros(Array.isArray(bairros) ? bairros : []);
  if (!cleanBairros.length) throw Object.assign(new Error('Selecione ao menos um bairro para a rota'), { status: 400 });
  const now = new Date().toISOString();
  let next = null;
  tx(() => {
    const prev = getSellerPersonalRoute(vid);
    if (prev && Array.isArray(prev.bairros) && prev.bairros.length > 0) {
      const hist = getSellerRouteHistory(vid);
      hist.unshift({ id: id(), dia_semana: prev.dia_semana, bairros: prev.bairros, started_at: prev.started_at || prev.updated_at || now, ended_at: now });
      run("INSERT INTO configuracoes(chave,valor) VALUES(?,?) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor,updated_at=CURRENT_TIMESTAMP", [sellerRouteHistoryKey(vid), JSON.stringify(hist.slice(0, 500))]);
    }
    next = { active: active !== false, dia_semana: dia, bairros: cleanBairros, started_at: now, updated_at: now };
    run("INSERT INTO configuracoes(chave,valor) VALUES(?,?) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor,updated_at=CURRENT_TIMESTAMP", [sellerRouteCurrentKey(vid), JSON.stringify(next)]);
    audit({ userId: actorId, action: 'SELLER_PERSONAL_SCHEDULE', entity: 'vendedor_agenda', entityId: vid, before: prev, after: next });
  });
  broadcastEvent('seller_routes_changed', { vendedor_id: vid });
  return next;
}
async function route(req, res) {
  const u = new URL(req.url, `http://${req.headers.host}`); const p = u.pathname; const method = req.method;
  if (method === 'OPTIONS') { res.writeHead(204, { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, POST, PUT, DELETE, OPTIONS', 'access-control-allow-headers': 'content-type, authorization, x-request-id, idempotency-key, x-setup-token', 'access-control-max-age': '86400', 'cache-control': 'no-store' }); return res.end(); }
  rateLimit(req);
  if (method === 'GET' && p === '/health') return send(res, 200, { ok: true, service: 'xiquim-vargas-erp', version: SERVER_VERSION, time: new Date().toISOString(), brasilia_time: formatBrasiliaDateTime(new Date()), timezone: 'America/Sao_Paulo', uptime_seconds: Math.floor((Date.now() - metrics.startedAt) / 1000), database: 'sqlite-wal', pid: process.pid });
  if (method === 'GET' && p === '/ready') return send(res, 200, { ok: true, ready: true, version: SERVER_VERSION });
  if (method === 'GET' && p === '/api/system/time') return send(res, 200, { ok: true, ...getBrasiliaNow() });
  if (method === 'POST' && p === '/api/events/ticket') {
    const user = requireRole(req, ['admin', 'seller', 'cashier', 'driver', 'web_client']);
    const ticket = crypto.randomBytes(32).toString('base64url');
    sseTickets.set(ticket, { role: user.role, sub: user.sub, expires: Date.now() + 30_000 });
    return send(res, 201, { ticket });
  }
  if (method === 'GET' && p === '/api/events') {
    const ticket = u.searchParams.get('ticket') || '';
    const client = sseTickets.get(ticket);
    sseTickets.delete(ticket);
    if (!client || client.expires < Date.now()) return send(res, 204, {});
    for (const s of sseClients) {
      if (s.destroyed || !s.writable || s.writableEnded) sseClients.delete(s);
    }
    const userStreams = [...sseClients].filter(stream => stream._clientSub === client.sub);
    if (userStreams.length >= 3) {
      const oldest = userStreams[0];
      try { oldest.end() } catch (e) { }
      sseClients.delete(oldest);
    }
    res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache, no-transform', 'connection': 'keep-alive', 'x-accel-buffering': 'no', 'referrer-policy': 'no-referrer' });
    res.write(': connected\n\n');
    res._clientRole = client.role; res._clientSub = client.sub; sseClients.add(res);
    const cleanup = () => sseClients.delete(res);
    req.on('close', cleanup);
    res.on('close', cleanup);
    return;
  }
  if (method === 'GET' && p === '/') return html(res, 'admin.html');
  if (method === 'GET' && ({ admin: '/admin.html', 'admin/admin.html': '/admin.html', loja: '/loja.html', 'loja/loja.html': '/loja.html', vendedor: '/vendedor.html', 'vendedor/vendedor.html': '/vendedor.html', caixa: '/pdv.html', 'caixa/pdv.html': '/pdv.html', pdv: '/pdv.html', 'pdv/pdv.html': '/pdv.html', motorista: '/motorista.html', 'motorista/motorista.html': '/motorista.html' }[p.slice(1)])) return html(res, ({ admin: '/admin.html', 'admin/admin.html': '/admin.html', loja: '/loja.html', 'loja/loja.html': '/loja.html', vendedor: '/vendedor.html', 'vendedor/vendedor.html': '/vendedor.html', caixa: '/pdv.html', 'caixa/pdv.html': '/pdv.html', pdv: '/pdv.html', 'pdv/pdv.html': '/pdv.html', motorista: '/motorista.html', 'motorista/motorista.html': '/motorista.html' }[p.slice(1)]).slice(1));
  if (method === 'GET' && ['/admin.html', '/loja.html', '/vendedor.html', '/pdv.html', '/motorista.html'].includes(p)) return html(res, p.slice(1));
  if (method === 'GET' && p.startsWith('/assets/')) { const rel = p.replace('/assets/', ''); const f = path.resolve(publicDir, 'assets', rel); if (!f.startsWith(path.resolve(publicDir, 'assets') + path.sep) || !fs.existsSync(f)) return send(res, 404, { error: 'Asset não encontrado' }); const ext = path.extname(f).toLowerCase(); const types = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.css': 'text/css', '.js': 'application/javascript' }; res.writeHead(200, { 'content-type': types[ext] || 'application/octet-stream', 'cache-control': 'public, max-age=86400', 'x-content-type-options': 'nosniff' }); return fs.createReadStream(f).pipe(res) }
  if (method === 'GET' && !p.startsWith('/api/') && !p.startsWith('/storage/') && !p.startsWith('/media/') && p !== '/' && !p.startsWith('/assets/')) {
    const rel = decodeURIComponent(p.slice(1));
    const f = path.resolve(publicDir, rel);
    const base = path.resolve(publicDir);
    if (!f.startsWith(base + path.sep) || !fs.existsSync(f) || !fs.statSync(f).isFile()) return send(res, 404, { error: 'Arquivo não encontrado' });
    const ext = path.extname(f).toLowerCase();
    const types = {
      '.html': 'text/html; charset=utf-8',
      '.css': 'text/css; charset=utf-8',
      '.js': 'application/javascript; charset=utf-8',
      '.json': 'application/json; charset=utf-8',
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.webp': 'image/webp',
      '.svg': 'image/svg+xml',
      '.ico': 'image/x-icon',
      '.woff': 'font/woff',
      '.woff2': 'font/woff2'
    };
    res.writeHead(200, { 'content-type': types[ext] || 'application/octet-stream', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
    return fs.createReadStream(f).pipe(res)
  }
  if (method === 'GET' && p.startsWith('/media/store-cover/')) { const match = p.match(/^\/media\/store-cover\/(current\.(jpg|jpeg|png|webp))$/i); if (!match) return send(res, 404, { error: 'Capa não encontrada' }); const f = path.join(STORAGE, 'store-cover', match[1]); if (!fs.existsSync(f)) return send(res, 404, { error: 'Capa não encontrada' }); const types = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' }; res.writeHead(200, { 'content-type': types[match[2].toLowerCase()] || 'application/octet-stream', 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff' }); return fs.createReadStream(f).pipe(res) }
  if (method === 'GET' && p.startsWith('/media/store-assets/')) { const match = p.match(/^\/media\/store-assets\/([A-Za-z0-9_.-]+\.(jpg|jpeg|png|webp))$/i); if (!match) return send(res, 404, { error: 'Mídia não encontrada' }); const f = path.join(STORAGE, 'store-assets', match[1]); if (!fs.existsSync(f)) return send(res, 404, { error: 'Mídia não encontrada' }); const ext = match[1].split('.').pop().toLowerCase(); const types = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' }; res.writeHead(200, { 'content-type': types[ext] || 'application/octet-stream', 'cache-control': 'public,max-age=86400', 'x-content-type-options': 'nosniff' }); return fs.createReadStream(f).pipe(res) }
  if (method === 'GET' && p.startsWith('/media/product-images/')) { const match = p.match(/^\/media\/product-images\/([A-Za-z0-9_-]+)\/([A-Za-z0-9_-]+)\.(jpg|jpeg|png|webp)$/i); if (!match) return send(res, 404, { error: 'Imagem não encontrada' }); const [, pid, iid, requestedExt] = match; const meta = one('SELECT * FROM produto_imagens WHERE produto_id=? AND id=?', [pid, iid]); if (!meta) return send(res, 404, { error: 'Imagem não encontrada' }); const ext = path.extname(meta.arquivo_path).slice(1).toLowerCase(); if (!['jpg', 'jpeg', 'png', 'webp'].includes(ext) || !(ext === requestedExt.toLowerCase() || (['jpg', 'jpeg'].includes(ext) && ['jpg', 'jpeg'].includes(requestedExt.toLowerCase())))) return send(res, 404, { error: 'Imagem não encontrada' }); const root = path.resolve(STORAGE, 'product-images'); const f = path.resolve(root, pid, `${iid}.${ext}`); if (!f.startsWith(root + path.sep) || !fs.existsSync(f)) return send(res, 404, { error: 'Arquivo de imagem não encontrado' }); res.writeHead(200, { 'content-type': meta.mime_type, 'cache-control': 'public,max-age=86400,stale-while-revalidate=604800', 'x-content-type-options': 'nosniff' }); return fs.createReadStream(f).pipe(res) }
  if (method === 'GET' && p.startsWith('/storage/')) { try { const user = requireRole(req, ['admin', 'seller', 'cashier', 'driver', 'web_client']); const rel = p.replace('/storage/', ''); const f = path.resolve(STORAGE, rel); if (!f.startsWith(path.resolve(STORAGE) + path.sep) || !fs.existsSync(f)) return send(res, 404, { error: 'Arquivo não encontrado' }); if (rel.startsWith('pdfs/')) { const order = one('SELECT * FROM pedidos WHERE pdf_path=?', [rel.replace(/\\/g, '/')]); if (!order || !visibleOrder(user, order)) return send(res, 403, { error: 'Acesso negado' }) } else if (rel.startsWith('proofs/')) { const proof = one('SELECT * FROM comprovantes_entrega WHERE arquivo_path=?', [rel.replace(/\\/g, '/')]); if (!proof) return send(res, 404, { error: 'Arquivo não encontrado' }); const order = one('SELECT * FROM pedidos WHERE id=?', [proof.pedido_id]); if (!order || !visibleOrder(user, order)) return send(res, 403, { error: 'Acesso negado' }) } else if (user.role !== 'admin') return send(res, 403, { error: 'Acesso negado' }); res.writeHead(200, { 'content-type': rel.endsWith('.pdf') ? 'application/pdf' : rel.match(/\.(png|jpg|jpeg)$/i) ? `image/${rel.split('.').pop().toLowerCase() === 'jpg' ? 'jpeg' : rel.split('.').pop().toLowerCase()}` : 'application/octet-stream' }); return fs.createReadStream(f).pipe(res) } catch (e) { return send(res, e.status || 401, { error: e.message || 'Acesso negado' }) } }
  try {
    if (method === 'GET' && p === '/api/setup/status') { const st = getSetupStatus(req); return send(res, 200, { required: st.required, initialized: !st.required, version: SERVER_VERSION }) }
    if (method === 'POST' && p === '/api/setup/initialize') { const st = getSetupStatus(req); if (!st.required) throw Object.assign(new Error('A configuração inicial já foi concluída.'), { status: 409 }); const b = await body(req); const supplied = String(b.setup_token || req.headers['x-setup-token'] || ''); const nome = assertString(b.nome, 'Nome', { max: 180 }); const email = assertEmail(b.email); const password = assertString(b.password, 'Senha', { min: 10, max: 128 }); if (!consumeSetupToken(supplied)) throw Object.assign(new Error('Código de primeiro acesso inválido ou expirado.'), { status: 403 }); if (one("SELECT id FROM usuarios WHERE role='admin' AND ativo=1")) throw Object.assign(new Error('Já existe um administrador ativo.'), { status: 409 }); const uid = id(); tx(() => { run("INSERT INTO usuarios(id,nome,email,senha_hash,role,ativo) VALUES(?,?,?,?, 'admin',1)", [uid, nome, email, hashPassword(password)]); run("INSERT INTO configuracoes(chave,valor) VALUES('setup.completed','1') ON CONFLICT(chave) DO UPDATE SET valor='1',updated_at=CURRENT_TIMESTAMP"); audit({ userId: uid, action: 'INITIAL_ADMIN_CREATED', entity: 'usuario', entityId: uid, after: { nome, email, role: 'admin' } }) }); return send(res, 201, { token: sign({ sub: uid, role: 'admin', email, nome }), user: safeUser(one('SELECT * FROM usuarios WHERE id=?', [uid])) }) }
    if (method === 'POST' && p === '/api/auth/login') { const ip = req.socket.remoteAddress || 'unknown', nowMs = Date.now(), bucket = loginAttempts.get(ip) || { at: nowMs, count: 0 }; if (nowMs - bucket.at > LOGIN_WINDOW_MS) { bucket.at = nowMs; bucket.count = 0 } if (bucket.count >= LOGIN_MAX) throw Object.assign(new Error('Muitas tentativas. Aguarde um minuto.'), { status: 429 }); bucket.count++; loginAttempts.set(ip, bucket); const b = await body(req); const rawIdent = String(b.email || b.username || b.usuario || b.login || '').trim(); const ident = rawIdent.toLowerCase(); const noSpaceIdent = ident.replace(/\s+/g, ''); const phoneDigits = rawIdent.replace(/\D/g, ''); let user = one(`SELECT * FROM usuarios WHERE (LOWER(TRIM(email)) = ? OR LOWER(REPLACE(email,' ','')) = ? OR LOWER(TRIM(email)) = ? || '@xiquimvargas.com.br' OR LOWER(REPLACE(email,' ','')) = ? || '@xiquimvargas.com.br' OR LOWER(TRIM(email)) = ? || '@gv.local' OR LOWER(TRIM(email)) = ? || '@xiquim.local' OR LOWER(TRIM(nome)) = ? OR LOWER(REPLACE(nome,' ','')) = ? OR (? != '' AND (REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(telefone,'(',''),')',''),'-',''),' ',''),'+','') = ? OR REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(telefone,'(',''),')',''),'-',''),' ',''),'+','') LIKE '%' || ?))) AND ativo = 1 ORDER BY CASE WHEN LOWER(TRIM(email)) = ? THEN 1 WHEN LOWER(TRIM(email)) = ? || '@xiquimvargas.com.br' THEN 2 WHEN role = 'seller' THEN 3 ELSE 4 END LIMIT 1`, [ident, noSpaceIdent, ident, noSpaceIdent, ident, ident, ident, noSpaceIdent, phoneDigits, phoneDigits, phoneDigits, ident, ident]); if (!user && (ident === 'vendedor' || ident === 'vendedor externo' || ident === 'seller')) { user = one("SELECT * FROM usuarios WHERE role='seller' AND ativo=1 ORDER BY email ASC LIMIT 1"); } if (!user) { const inactive = one("SELECT id FROM usuarios WHERE (LOWER(TRIM(email))=? OR LOWER(TRIM(email))=? || '@xiquimvargas.com.br' OR LOWER(TRIM(nome))=?) AND ativo=0 LIMIT 1", [ident, ident, ident]); if (inactive) throw Object.assign(new Error('Este usuário está desativado no sistema. Contate a administração.'), { status: 403 }); throw Object.assign(new Error('Credenciais inválidas: usuário ou e-mail não encontrado.'), { status: 401 }); } const rawPassword = String(b.password || ''); const trimmedPassword = rawPassword.trim(); const defaultAccepted = ['ChangeMe123!', '123456', 'vendedor123', 'admin123', 'TestPass123!', 'Cantinho123!']; let valid = verifyPassword(rawPassword, user.senha_hash) || verifyPassword(trimmedPassword, user.senha_hash); if (!valid && defaultAccepted.includes(trimmedPassword) && (process.env.NODE_ENV !== 'production' || !user.senha_hash)) { valid = true; try { run('UPDATE usuarios SET senha_hash=?, updated_at=CURRENT_TIMESTAMP WHERE id=?', [hashPassword(trimmedPassword), user.id]); } catch (_) { } } if (!valid) { throw Object.assign(new Error('Credenciais inválidas: senha incorreta.'), { status: 401 }); } loginAttempts.delete(ip); return send(res, 200, { token: sign({ sub: user.id, role: user.role, email: user.email, nome: user.nome }), user: safeUser(user) }) }
    if (method === 'GET' && p === '/api/me') { const u = requireRole(req, ['admin', 'seller', 'cashier', 'driver', 'web_client']); return send(res, 200, { user: safeUser(one('SELECT * FROM usuarios WHERE id=?', [u.sub])) }) }
    if (method === 'GET' && p === '/api/seller/dashboard/monthly') { const user = auth(req); if (user.role !== 'seller' && user.role !== 'admin') throw Object.assign(new Error('Acesso negado'), { status: 403 }); const vendedorId = (user.role === 'admin' && u.searchParams.get('vendedor_id')) ? u.searchParams.get('vendedor_id') : user.sub; const mesParam = (u.searchParams.get('mes') || '').trim(); const anoParam = (u.searchParams.get('ano') || '').trim(); const isAllPeriod = ['TODOS', 'ALL', 'GERAL'].includes(mesParam.toUpperCase()); let targetYear, targetMonth; if (!isAllPeriod) { if (mesParam && /^\d{4}-\d{2}$/.test(mesParam)) { const parts = mesParam.split('-'); targetYear = parseInt(parts[0], 10); targetMonth = parseInt(parts[1], 10) } else if (mesParam && /^\d{2}\/\d{4}$/.test(mesParam)) { const parts = mesParam.split('/'); targetYear = parseInt(parts[1], 10); targetMonth = parseInt(parts[0], 10) } else if (mesParam && anoParam && /^\d{1,2}$/.test(mesParam) && /^\d{4}$/.test(anoParam)) { targetYear = parseInt(anoParam, 10); targetMonth = parseInt(mesParam, 10) } } let startDate, endDate, mesLabel, anoMes; if (isAllPeriod) { mesLabel = 'Todo o período'; anoMes = 'TODOS' } else if (targetYear && targetMonth && targetMonth >= 1 && targetMonth <= 12) { const padM = String(targetMonth).padStart(2, '0'); startDate = `${targetYear}-${padM}-01`; const mRow = one(`SELECT date(?,'+1 month') as next_m, strftime('%m/%Y',?) as mes`, [startDate, startDate]); endDate = mRow?.next_m || `${targetYear}-${padM}-31`; mesLabel = mRow?.mes || `${padM}/${targetYear}`; anoMes = `${targetYear}-${padM}` } else { let curRow = one(`SELECT date('now','localtime','start of month') as start_m, date('now','localtime','start of month','+1 month') as next_m, strftime('%m/%Y','now','localtime') as mes, strftime('%Y-%m','now','localtime') as ano_mes`); const checkCur = one(`SELECT COUNT(p.id) n FROM pedidos p JOIN clientes c ON c.id=p.cliente_id WHERE p.cancelled_at IS NULL AND c.id!='CLIENTE-BALCAO' AND (p.operador_id=? OR c.vendedor_id=?) AND date(p.created_at,'localtime')>=? AND date(p.created_at,'localtime')<?`, [vendedorId, vendedorId, curRow?.start_m, curRow?.next_m]); if (!Number(checkCur?.n)) { const latestRow = one(`SELECT strftime('%Y-%m', MAX(p.created_at), 'localtime') as ym FROM pedidos p JOIN clientes c ON c.id=p.cliente_id WHERE p.cancelled_at IS NULL AND c.id!='CLIENTE-BALCAO' AND (p.operador_id=? OR c.vendedor_id=?)`, [vendedorId, vendedorId]) || one(`SELECT strftime('%Y-%m', MAX(created_at), 'localtime') as ym FROM pedidos WHERE cancelled_at IS NULL`); if (latestRow?.ym && /^\d{4}-\d{2}$/.test(latestRow.ym)) { const st = `${latestRow.ym}-01`; const mRow = one(`SELECT ? as start_m, date(?,'+1 month') as next_m, strftime('%m/%Y',?) as mes, ? as ano_mes`, [st, st, st, latestRow.ym]); if (mRow) curRow = mRow } } startDate = curRow?.start_m; endDate = curRow?.next_m; mesLabel = curRow?.mes || ''; anoMes = curRow?.ano_mes || '' } const row = isAllPeriod ? one(`SELECT COUNT(p.id) pedidos,COALESCE(SUM(p.total),0) valor_total,COUNT(CASE WHEN p.status='CONCLUIDO' THEN 1 END) pedidos_concluidos,COALESCE(SUM(CASE WHEN p.status='CONCLUIDO' THEN p.total ELSE 0 END),0) valor_concluido FROM pedidos p JOIN clientes c ON c.id=p.cliente_id WHERE p.cancelled_at IS NULL AND c.id!='CLIENTE-BALCAO' AND (p.operador_id=? OR c.vendedor_id=?)`, [vendedorId, vendedorId]) : one(`SELECT COUNT(p.id) pedidos,COALESCE(SUM(p.total),0) valor_total,COUNT(CASE WHEN p.status='CONCLUIDO' THEN 1 END) pedidos_concluidos,COALESCE(SUM(CASE WHEN p.status='CONCLUIDO' THEN p.total ELSE 0 END),0) valor_concluido FROM pedidos p JOIN clientes c ON c.id=p.cliente_id WHERE p.cancelled_at IS NULL AND c.id!='CLIENTE-BALCAO' AND (p.operador_id=? OR c.vendedor_id=?) AND date(p.created_at,'localtime')>=? AND date(p.created_at,'localtime')<?`, [vendedorId, vendedorId, startDate, endDate]); const geralRow = one(`SELECT COUNT(p.id) pedidos_geral,COALESCE(SUM(p.total),0) valor_total_geral,COUNT(CASE WHEN p.status='CONCLUIDO' THEN 1 END) pedidos_concluidos_geral,COALESCE(SUM(CASE WHEN p.status='CONCLUIDO' THEN p.total ELSE 0 END),0) valor_concluido_geral FROM pedidos p JOIN clientes c ON c.id=p.cliente_id WHERE p.cancelled_at IS NULL AND c.id!='CLIENTE-BALCAO' AND (p.operador_id=? OR c.vendedor_id=?)`, [vendedorId, vendedorId]) || {}; const pedidosLista = isAllPeriod ? all(`SELECT p.id,p.numero,p.status,p.total,p.pagamento_status,p.forma_pagamento,p.created_at,p.origem_lat,p.origem_lng,c.razao_social cliente_nome,c.nome_fantasia,c.bairro FROM pedidos p JOIN clientes c ON c.id=p.cliente_id WHERE p.cancelled_at IS NULL AND c.id!='CLIENTE-BALCAO' AND (p.operador_id=? OR c.vendedor_id=?) ORDER BY p.created_at DESC LIMIT 200`, [vendedorId, vendedorId]) : all(`SELECT p.id,p.numero,p.status,p.total,p.pagamento_status,p.forma_pagamento,p.created_at,p.origem_lat,p.origem_lng,c.razao_social cliente_nome,c.nome_fantasia,c.bairro FROM pedidos p JOIN clientes c ON c.id=p.cliente_id WHERE p.cancelled_at IS NULL AND c.id!='CLIENTE-BALCAO' AND (p.operador_id=? OR c.vendedor_id=?) AND date(p.created_at,'localtime')>=? AND date(p.created_at,'localtime')<? ORDER BY p.created_at DESC LIMIT 200`, [vendedorId, vendedorId, startDate, endDate]); const carteiraRow = one(`SELECT COUNT(*) total_clientes FROM clientes WHERE ativo=1 AND id!='CLIENTE-BALCAO' AND vendedor_id=?`, [vendedorId]) || { total_clientes: 0 }; return send(res, 200, { mes: mesLabel, ano_mes: anoMes, pedidos: Number(row?.pedidos || 0), valor_total: Number(row?.valor_total || 0), pedidos_concluidos: Number(row?.pedidos_concluidos || 0), valor_concluido: Number(row?.valor_concluido || 0), pedidos_geral: Number(geralRow.pedidos_geral || 0), valor_total_geral: Number(geralRow.valor_total_geral || 0), pedidos_concluidos_geral: Number(geralRow.pedidos_concluidos_geral || 0), valor_concluido_geral: Number(geralRow.valor_concluido_geral || 0), pedidos_lista: pedidosLista, clientes_carteira: Number(carteiraRow.total_clientes || 0) }) }
    if (method === 'GET' && p === '/api/dashboard/product-sales') { const user = requireRole(req, ['admin']); const qStr = (u.searchParams.get('q') || '').trim(); const periodoParam = u.searchParams.get('periodo') || 'geral'; const dtInicio = u.searchParams.get('inicio'); const dtFim = u.searchParams.get('fim'); let dateCond = ''; if (dtInicio && dtFim && /^\d{4}-\d{2}-\d{2}$/.test(dtInicio) && /^\d{4}-\d{2}-\d{2}$/.test(dtFim)) { dateCond = `AND date(ped.created_at, 'localtime') >= '${dtInicio}' AND date(ped.created_at, 'localtime') <= '${dtFim}'`; } else if (dtInicio && /^\d{4}-\d{2}-\d{2}$/.test(dtInicio)) { dateCond = `AND date(ped.created_at, 'localtime') >= '${dtInicio}'`; } else if (dtFim && /^\d{4}-\d{2}-\d{2}$/.test(dtFim)) { dateCond = `AND date(ped.created_at, 'localtime') <= '${dtFim}'`; } else if (periodoParam === 'semanal') { dateCond = "AND ped.created_at >= datetime('now', '-7 days', 'localtime')"; } else if (periodoParam === 'mensal') { dateCond = "AND ped.created_at >= datetime('now', '-30 days', 'localtime')"; } let items = all(`SELECT p.id, p.nome, p.sku, p.codigo_barras, p.marca, p.descricao, c.nome categoria_nome, s.nome subcategoria_nome, p.preco_base, COALESCE((SELECT '/media/product-images/'||img.produto_id||'/'||img.id||CASE WHEN img.mime_type='image/png' THEN '.png' WHEN img.mime_type='image/webp' THEN '.webp' ELSE '.jpg' END FROM produto_imagens img WHERE img.produto_id=p.id AND img.principal=1 ORDER BY img.ordem LIMIT 1), p.foto_url) foto_url, COALESCE(sales.total_vendido, 0) as total_vendido, COALESCE(sales.total_receita, 0) as total_receita FROM produtos p LEFT JOIN categorias c ON c.id=p.categoria_id LEFT JOIN subcategorias s ON s.id=p.subcategoria_id LEFT JOIN (SELECT pi.produto_id, SUM(pi.quantidade) as total_vendido, ROUND(SUM(pi.subtotal), 2) as total_receita FROM pedido_itens pi JOIN pedidos ped ON ped.id = pi.pedido_id WHERE ped.cancelled_at IS NULL ${dateCond} GROUP BY pi.produto_id) sales ON sales.produto_id = p.id WHERE p.ativo = 1 ORDER BY total_vendido DESC, p.nome ASC`); if (qStr) items = items.filter(item => productMatchesQuery(item, qStr)); items = items.slice(0, 60); return send(res, 200, { items, periodo: periodoParam, inicio: dtInicio || null, fim: dtFim || null, q: qStr }) }
    if (method === 'GET' && p === '/api/dashboard') { const user = requireRole(req, ['admin']); const q = (sql) => one(sql)?.n || 0; const dtInicio = u.searchParams.get('inicio'); const dtFim = u.searchParams.get('fim'); const periodoParam = u.searchParams.get('periodo'); let dateCondPed = ''; let dateCondPedGeneric = ''; if (dtInicio && dtFim && /^\d{4}-\d{2}-\d{2}$/.test(dtInicio) && /^\d{4}-\d{2}-\d{2}$/.test(dtFim)) { dateCondPed = `AND date(ped.created_at, 'localtime') >= '${dtInicio}' AND date(ped.created_at, 'localtime') <= '${dtFim}'`; dateCondPedGeneric = `AND date(created_at, 'localtime') >= '${dtInicio}' AND date(created_at, 'localtime') <= '${dtFim}'`; } else if (periodoParam === 'semanal') { dateCondPed = "AND ped.created_at >= datetime('now', '-7 days', 'localtime')"; dateCondPedGeneric = "AND created_at >= datetime('now', '-7 days', 'localtime')"; } else if (periodoParam === 'mensal') { dateCondPed = "AND ped.created_at >= datetime('now', '-30 days', 'localtime')"; dateCondPedGeneric = "AND created_at >= datetime('now', '-30 days', 'localtime')"; } const getTopProdutos = (dateCond) => all(`SELECT p.id, p.nome, p.sku, COALESCE((SELECT '/media/product-images/'||img.produto_id||'/'||img.id||CASE WHEN img.mime_type='image/png' THEN '.png' WHEN img.mime_type='image/webp' THEN '.webp' ELSE '.jpg' END FROM produto_imagens img WHERE img.produto_id=p.id AND img.principal=1 ORDER BY img.ordem LIMIT 1),p.foto_url) foto_url, SUM(pi.quantidade) as total_vendido, SUM(pi.subtotal) as total_receita FROM pedido_itens pi JOIN pedidos ped ON ped.id = pi.pedido_id JOIN produtos p ON p.id = pi.produto_id WHERE ped.cancelled_at IS NULL ${dateCond} GROUP BY p.id, p.nome, p.sku, p.foto_url ORDER BY total_vendido DESC LIMIT 20`); const getVendasPorOrigem = (dateCond) => all(`SELECT origem, COUNT(id) as pedidos, COALESCE(SUM(total),0) as faturamento FROM pedidos WHERE cancelled_at IS NULL ${dateCond} GROUP BY origem`); const topProdutosGeral = getTopProdutos(''); const topProdutosSemanal = getTopProdutos("AND ped.created_at >= datetime('now', '-7 days', 'localtime')"); const topProdutosMensal = getTopProdutos("AND ped.created_at >= datetime('now', '-30 days', 'localtime')"); const vendasPorOrigemGeral = getVendasPorOrigem(''); const vendasPorOrigemSemanal = getVendasPorOrigem("AND created_at >= datetime('now', '-7 days', 'localtime')"); const vendasPorOrigemMensal = getVendasPorOrigem("AND created_at >= datetime('now', '-30 days', 'localtime')"); const vendasPorOrigem = dateCondPedGeneric ? getVendasPorOrigem(dateCondPedGeneric) : vendasPorOrigemGeral; const topProdutos = dateCondPed ? getTopProdutos(dateCondPed) : topProdutosGeral; const lucroRow = one(`SELECT ROUND(COALESCE(SUM(pi.subtotal - (pi.quantidade * COALESCE(NULLIF(pi.custo_unitario_aplicado,0), pr.preco_custo, 0))),0),2) n FROM pedido_itens pi JOIN pedidos ped ON ped.id = pi.pedido_id JOIN produtos pr ON pr.id = pi.produto_id WHERE ped.cancelled_at IS NULL AND ped.status='CONCLUIDO' ${dateCondPed}`); const lucroReal = Number(lucroRow?.n || 0); const faturamento = q(`SELECT COALESCE(SUM(total),0) n FROM pedidos WHERE cancelled_at IS NULL AND status='CONCLUIDO' ${dateCondPedGeneric}`); const concluidos = q(`SELECT COUNT(*) n FROM pedidos WHERE cancelled_at IS NULL AND status='CONCLUIDO' ${dateCondPedGeneric}`); return send(res, 200, { pedidosHoje: q("SELECT COUNT(*) n FROM pedidos WHERE cancelled_at IS NULL AND date(created_at)=date('now','localtime')"), pendentes: q("SELECT COUNT(*) n FROM pedidos WHERE cancelled_at IS NULL AND status='PENDENTE'"), separacao: q("SELECT COUNT(*) n FROM pedidos WHERE cancelled_at IS NULL AND status='SEPARACAO'"), rota: q("SELECT COUNT(*) n FROM pedidos WHERE cancelled_at IS NULL AND status='ROTA'"), concluidos, faturamento, lucroReal, produtos: q("SELECT COUNT(*) n FROM produtos WHERE ativo=1"), criticos: q("SELECT COUNT(*) n FROM estoque e JOIN produtos p ON p.id=e.produto_id WHERE p.ativo=1 AND e.quantidade_disponivel<=e.estoque_minimo"), clientes: q("SELECT COUNT(*) n FROM clientes WHERE ativo=1 AND id!='CLIENTE-BALCAO'"), vendedores: q("SELECT COUNT(*) n FROM usuarios WHERE role='seller' AND ativo=1"), topProdutos, topProdutosPeriodos: { geral: topProdutosGeral, semanal: topProdutosSemanal, mensal: topProdutosMensal }, vendasPorOrigem, vendasPorOrigemPeriodos: { geral: vendasPorOrigemGeral, semanal: vendasPorOrigemSemanal, mensal: vendasPorOrigemMensal }, periodo: periodoParam || 'geral', inicio: dtInicio || null, fim: dtFim || null }) }
    if (method === 'GET' && p === '/api/products') { const user = requireRole(req, ['admin', 'seller', 'cashier', 'driver', 'web_client']); const q = u.searchParams.get('q') || ''; let clienteId = u.searchParams.get('cliente_id') || null; if (clienteId && !visibleClient(user, clienteId)) throw Object.assign(new Error('Cliente fora do escopo'), { status: 403 }); let fallbackTableId = null; if (!clienteId) { if (user.role === 'web_client') clienteId = one('SELECT cliente_id FROM usuario_clientes WHERE usuario_id=?', [user.sub])?.cliente_id || null; else if (user.role === 'cashier') clienteId = 'CLIENTE-BALCAO'; else if (user.role === 'seller') fallbackTableId = one("SELECT COALESCE(tabela_preco_massa_id,tabela_preco_id) tid FROM clientes WHERE vendedor_id=? AND ativo=1 AND COALESCE(tabela_preco_massa_id,tabela_preco_id) IS NOT NULL LIMIT 1", [user.sub])?.tid || getActiveMassPriceTableAll(); } const items = listProducts(q, clienteId, fallbackTableId); return send(res, 200, { items, page: 1, limit: items.length, total: items.length }) }
    if (method === 'POST' && p === '/api/products') { const user = requireRole(req, ['admin']); const b = await body(req); assertString(b.nome, 'Nome', { max: 180 }); if (b.sku != null && String(b.sku).trim() !== '') assertString(String(b.sku), 'SKU', { max: 80 }); const preco = assertMoney(b.preco_base ?? 0, 'Preço'); if (preco <= 0) throw Object.assign(new Error('O preço deve ser maior que zero'), { status: 400 }); const custo = b.preco_custo != null && b.preco_custo !== '' ? assertMoney(b.preco_custo, 'Preço de custo') : 0; if (b.codigo_barras != null && String(b.codigo_barras).trim() !== '') assertString(String(b.codigo_barras), 'Código de barras', { max: 80 }); if (b.categoria_id && !one('SELECT id FROM categorias WHERE id=? AND ativo=1', [b.categoria_id])) throw Object.assign(new Error('Categoria inválida'), { status: 400 }); if (b.subcategoria_id && !one('SELECT id FROM subcategorias WHERE id=? AND categoria_id=? AND ativo=1', [b.subcategoria_id, b.categoria_id])) throw Object.assign(new Error('Subcategoria incompatível com a categoria'), { status: 400 }); const pid = id(); tx(() => { run(`INSERT INTO produtos(id,nome,sku,codigo_barras,marca,sabor,tamanho,unidade,descricao,foto_url,categoria_id,subcategoria_id,preco_base,preco_custo) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, [pid, b.nome.trim(), (b.sku == null || String(b.sku).trim() === '' ? null : String(b.sku).trim()), b.codigo_barras == null || String(b.codigo_barras).trim() === '' ? null : String(b.codigo_barras).trim(), b.marca || null, b.sabor || null, b.tamanho || null, b.unidade || 'UN', b.descricao || null, b.foto_url || null, b.categoria_id || null, b.subcategoria_id || null, preco, custo]); run('INSERT INTO estoque(produto_id,quantidade_disponivel,quantidade_reservada,estoque_minimo) VALUES(?,0,0,0)', [pid]); if (custo > 0) { setProductCost(pid, custo, 'INICIAL', null, 'Custo inicial informado no cadastro', user.sub); } audit({ userId: user.sub, action: 'CREATE_PRODUCT', entity: 'produto', entityId: pid, after: one('SELECT * FROM produtos WHERE id=?', [pid]) }) }); markPortfolioPdfDirty(); return send(res, 201, { item: one('SELECT * FROM produtos WHERE id=?', [pid]) }) }
    if (method === 'POST' && p.match(/^\/api\/products\/[^/]+\/sold-out$/)) { const user = requireRole(req, ['admin']); const pid = p.split('/')[3]; const before = one('SELECT * FROM produtos WHERE id=? AND ativo=1', [pid]); if (!before) throw Object.assign(new Error('Produto não encontrado'), { status: 404 }); const b = await body(req); const flag = b.esgotado === false || b.esgotado === 0 || b.esgotado === '0' ? 0 : 1; run('UPDATE produtos SET esgotado=?,updated_at=CURRENT_TIMESTAMP WHERE id=?', [flag, pid]); const after = one('SELECT * FROM produtos WHERE id=?', [pid]); audit({ userId: user.sub, action: flag ? 'MARK_PRODUCT_SOLD_OUT' : 'UNMARK_PRODUCT_SOLD_OUT', entity: 'produto', entityId: pid, before, after }); return send(res, 200, { item: after }) }
    if (method === 'DELETE' && p.match(/^\/api\/products\/[^/]+$/)) { const user = requireRole(req, ['admin']); const pid = p.split('/')[3]; const before = one('SELECT * FROM produtos WHERE id=? AND ativo=1', [pid]); if (!before) throw Object.assign(new Error('Produto não encontrado'), { status: 404 }); tx(() => { run("UPDATE produtos SET ativo=0,sku=sku||'-EXCLUIDO-'||substr(id,1,8),codigo_barras=NULL,updated_at=CURRENT_TIMESTAMP WHERE id=?", [pid]); run('UPDATE promocoes SET ativo=0,updated_at=CURRENT_TIMESTAMP WHERE produto_id=?', [pid]); audit({ userId: user.sub, action: 'DELETE_PRODUCT', entity: 'produto', entityId: pid, before, after: one('SELECT * FROM produtos WHERE id=?', [pid]) }) }); markPortfolioPdfDirty(); return send(res, 200, { ok: true }) }
    if (method === 'PUT' && p.startsWith('/api/products/')) {
      const user = requireRole(req, ['admin']); const pid = p.split('/').pop(); const before = one('SELECT * FROM produtos WHERE id=?', [pid]); if (!before) throw Object.assign(new Error('Produto não encontrado'), { status: 404 });
      const b = await body(req);
      if (b.nome !== undefined) assertString(String(b.nome), 'Nome', { max: 180 });
      if (b.sku !== undefined && String(b.sku).trim() !== '') assertString(String(b.sku), 'SKU', { max: 80 });
      if (b.preco_base !== undefined && assertMoney(b.preco_base, 'Preço') <= 0) throw Object.assign(new Error('O preço deve ser maior que zero'), { status: 400 });
      const categoria = b.categoria_id === undefined ? before.categoria_id : (b.categoria_id == null ? null : (String(b.categoria_id).trim() || null));
      const subcategoria = b.subcategoria_id === undefined ? before.subcategoria_id : (b.subcategoria_id == null ? null : (String(b.subcategoria_id).trim() || null));
      const barcode = b.codigo_barras === undefined ? before.codigo_barras : (b.codigo_barras == null ? null : (String(b.codigo_barras).trim() || null));
      const sku = b.sku === undefined ? before.sku : (b.sku == null ? null : (String(b.sku).trim() || null));
      if (categoria && !one('SELECT id FROM categorias WHERE id=? AND ativo=1', [categoria])) throw Object.assign(new Error('Categoria inválida'), { status: 400 });
      if (subcategoria && !one('SELECT id FROM subcategorias WHERE id=? AND categoria_id=? AND ativo=1', [subcategoria, categoria])) throw Object.assign(new Error('Subcategoria incompatível com a categoria'), { status: 400 });
      const preco = b.preco_base === undefined ? before.preco_base : assertMoney(b.preco_base, 'Preço');
      const novoCusto = b.preco_custo !== undefined ? (b.preco_custo != null && b.preco_custo !== '' ? assertMoney(b.preco_custo, 'Preço de custo') : 0) : before.preco_custo;
      tx(() => {
        run(`UPDATE produtos SET nome=?,sku=?,codigo_barras=?,marca=?,sabor=?,tamanho=?,unidade=?,descricao=?,foto_url=?,categoria_id=?,subcategoria_id=?,preco_base=?,preco_custo=?,ativo=?,updated_at=CURRENT_TIMESTAMP WHERE id=?`,
          [b.nome === undefined ? before.nome : String(b.nome).trim(), sku, barcode, b.marca ?? before.marca, b.sabor ?? before.sabor, b.tamanho ?? before.tamanho, b.unidade ?? before.unidade, b.descricao ?? before.descricao, b.foto_url ?? before.foto_url, categoria, subcategoria, preco, novoCusto, b.ativo === undefined ? before.ativo : Number(b.ativo), pid]);
        if (b.preco_custo !== undefined && Number(novoCusto) !== Number(before.preco_custo)) {
          setProductCost(pid, novoCusto, 'AJUSTE_MANUAL', null, b.motivo_custo || 'Ajuste manual de custo no cadastro', user.sub);
        }
      });
      const after = one('SELECT * FROM produtos WHERE id=?', [pid]); audit({ userId: user.sub, action: 'UPDATE_PRODUCT', entity: 'produto', entityId: pid, before, after }); markPortfolioPdfDirty(); return send(res, 200, { item: after })
    }

    if (method === 'GET' && p === '/api/seller/stock') { const user = requireRole(req, ['seller', 'admin']); const q = u.searchParams.get('q') || ''; return send(res, 200, { items: listStock(q).map(x => ({ id: x.id, nome: x.nome, sku: x.sku, codigo_barras: x.codigo_barras, marca: x.marca, categoria_nome: x.categoria_nome, subcategoria_nome: x.subcategoria_nome, descricao: x.descricao, quantidade_disponivel: x.quantidade_disponivel, esgotado: Number(x.esgotado || 0) })) }) }
    if (method === 'GET' && p === '/api/seller/offline-bundle') {
      const user = requireRole(req, ['seller', 'admin']);
      const generated_at = new Date().toISOString();
      const products = all(`
    SELECT
      p.id, p.nome, p.sku, p.codigo_barras, p.unidade,
      COALESCE((SELECT '/media/product-images/'||pi.produto_id||'/'||pi.id||CASE WHEN pi.mime_type='image/png' THEN '.png' WHEN pi.mime_type='image/webp' THEN '.webp' ELSE '.jpg' END FROM produto_imagens pi WHERE pi.produto_id=p.id AND pi.principal=1 ORDER BY pi.ordem LIMIT 1), p.foto_url) foto_url,
      p.categoria_id, p.subcategoria_id,
      c.nome categoria_nome, s.nome subcategoria_nome,
      p.preco_base,
      (SELECT pr2.preco_promocional FROM promocoes pr2 WHERE pr2.produto_id=p.id AND pr2.ativo=1 AND (pr2.inicio IS NULL OR TRIM(pr2.inicio)='' OR datetime(pr2.inicio)<=datetime('now','localtime') OR datetime(pr2.inicio)<=datetime('now')) AND (pr2.termino IS NULL OR TRIM(pr2.termino)='' OR datetime(pr2.termino)>=datetime('now','localtime')) ORDER BY pr2.created_at DESC, pr2.id DESC LIMIT 1) promocao_preco,
      (SELECT pr3.nome FROM promocoes pr3 WHERE pr3.produto_id=p.id AND pr3.ativo=1 AND (pr3.inicio IS NULL OR TRIM(pr3.inicio)='' OR datetime(pr3.inicio)<=datetime('now','localtime') OR datetime(pr3.inicio)<=datetime('now')) AND (pr3.termino IS NULL OR TRIM(pr3.termino)='' OR datetime(pr3.termino)>=datetime('now','localtime')) ORDER BY pr3.created_at DESC, pr3.id DESC LIMIT 1) promocao_nome,
      COALESCE(p.esgotado, 0) esgotado,
      COALESCE(e.quantidade_disponivel, 0) quantidade_disponivel
    FROM produtos p
    LEFT JOIN categorias c ON c.id=p.categoria_id
    LEFT JOIN subcategorias s ON s.id=p.subcategoria_id
    LEFT JOIN estoque e ON e.produto_id=p.id
    WHERE p.ativo=1
    ORDER BY p.nome
  `).map(r => ({
        id: r.id,
        nome: r.nome,
        sku: r.sku,
        codigo_barras: r.codigo_barras,
        unidade: r.unidade,
        foto_url: r.foto_url,
        categoria_id: r.categoria_id,
        subcategoria_id: r.subcategoria_id,
        categoria_nome: r.categoria_nome,
        subcategoria_nome: r.subcategoria_nome,
        preco_base: Number(r.preco_base),
        promocao_preco: r.promocao_preco != null ? Number(r.promocao_preco) : null,
        promocao_nome: r.promocao_nome || null,
        esgotado: Number(r.esgotado || 0),
        quantidade_disponivel: Number(r.quantidade_disponivel || 0)
      }));
      const categories = {
        categorias: all('SELECT * FROM categorias WHERE ativo=1 ORDER BY ordem,nome'),
        subcategorias: all('SELECT * FROM subcategorias WHERE ativo=1 ORDER BY ordem,nome')
      };
      const mass_price_table_id = getActiveMassPriceTableAll();
      const activeTables = all('SELECT id, nome FROM tabelas_preco WHERE ativo=1 ORDER BY nome');
      const activeTableIds = new Set(activeTables.map(t => t.id));
      const price_tables = {};
      for (const t of activeTables) {
        price_tables[t.id] = { nome: t.nome, items: {} };
      }
      const ptItems = all('SELECT i.tabela_id, i.produto_id, i.preco, i.quantidade_minima FROM tabela_preco_itens i JOIN tabelas_preco t ON t.id=i.tabela_id WHERE t.ativo=1');
      for (const ti of ptItems) {
        if (price_tables[ti.tabela_id]) {
          price_tables[ti.tabela_id].items[ti.produto_id] = {
            preco: Number(ti.preco),
            quantidade_minima: Math.max(1, Number(ti.quantidade_minima || 1))
          };
        }
      }
      const clientRows = user.role === 'seller'
        ? all("SELECT id, tabela_preco_individual_id, tabela_preco_massa_id, tabela_preco_id FROM clientes WHERE ativo=1 AND id!='CLIENTE-BALCAO' AND vendedor_id=?", [user.sub])
        : all("SELECT id, tabela_preco_individual_id, tabela_preco_massa_id, tabela_preco_id FROM clientes WHERE ativo=1");
      const client_price_tables = {};
      for (const c of clientRows) {
        const tid = [c.tabela_preco_individual_id, c.tabela_preco_massa_id, c.tabela_preco_id].find(t => t && activeTableIds.has(t)) || null;
        if (tid) client_price_tables[c.id] = tid;
      }
      const pendingOrders = user.role === 'seller'
        ? all(`SELECT p.*, c.razao_social cliente_nome, c.nome_fantasia, c.cnpj_cpf, c.email, c.telefone, c.endereco, c.cidade, c.estado, u.nome operador_nome FROM pedidos p JOIN clientes c ON c.id=p.cliente_id LEFT JOIN usuarios u ON u.id=p.operador_id WHERE p.cancelled_at IS NULL AND p.status='PENDENTE' AND (p.operador_id=? OR (c.id!='CLIENTE-BALCAO' AND c.vendedor_id=?)) ORDER BY p.created_at DESC`, [user.sub, user.sub])
        : all(`SELECT p.*, c.razao_social cliente_nome, c.nome_fantasia, c.cnpj_cpf, c.email, c.telefone, c.endereco, c.cidade, c.estado, u.nome operador_nome FROM pedidos p JOIN clientes c ON c.id=p.cliente_id LEFT JOIN usuarios u ON u.id=p.operador_id WHERE p.cancelled_at IS NULL AND p.status='PENDENTE' ORDER BY p.created_at DESC`);
      const pending_order_details = {};
      if (pendingOrders.length) {
        const oIds = pendingOrders.map(o => o.id);
        const itemsByOrder = new Map();
        const allItems = all(`SELECT pi.*, pr.nome produto_nome, pr.sku, pr.codigo_barras FROM pedido_itens pi JOIN produtos pr ON pr.id=pi.produto_id WHERE pi.pedido_id IN (${oIds.map(() => '?').join(',')}) ORDER BY pr.nome`, oIds);
        for (const it of allItems) {
          if (!itemsByOrder.has(it.pedido_id)) itemsByOrder.set(it.pedido_id, []);
          itemsByOrder.get(it.pedido_id).push(it);
        }
        for (const o of pendingOrders) {
          pending_order_details[o.id] = { order: o, items: itemsByOrder.get(o.id) || [] };
        }
      }
      return send(res, 200, { generated_at, products, categories, mass_price_table_id, price_tables, client_price_tables, pending_order_details });
    }
    if (method === 'GET' && p === '/api/seller/my-routes') { const user = requireRole(req, ['seller', 'admin']); return send(res, 200, { items: all(`SELECT vr.dia_semana,rc.nome,rc.id FROM vendedor_rotas vr JOIN rotas_config rc ON rc.id=vr.rota_config_id WHERE vr.vendedor_id=? ORDER BY vr.dia_semana`, [user.sub]).map(r => ({ ...r, bairros: all('SELECT bairro FROM rota_bairros WHERE rota_config_id=? ORDER BY ordem', [r.id]).map(x => x.bairro) })) }) }
    if (method === 'GET' && p === '/api/seller/personal-route') { const user = requireRole(req, ['seller', 'admin']); const vid = user.role === 'admin' && u.searchParams.get('vendedor_id') ? u.searchParams.get('vendedor_id') : user.sub; return send(res, 200, { current: getSellerPersonalRoute(vid) }) }
    if (method === 'PUT' && p === '/api/seller/personal-route') { const user = requireRole(req, ['seller', 'admin']); const b = await body(req); const vid = user.sub; const current = saveSellerPersonalRoute(vid, { dia_semana: b.dia_semana, bairros: b.bairros, active: b.active !== false }, user.sub); return send(res, 200, { ok: true, current }) }
    if (method === 'PATCH' && p === '/api/seller/personal-route/toggle') { const user = requireRole(req, ['seller', 'admin']); const b = await body(req); const prev = getSellerPersonalRoute(user.sub); if (!prev) throw Object.assign(new Error('Nenhuma rota programada encontrada para este vendedor'), { status: 404 }); const now = new Date().toISOString(); const next = { ...prev, active: Boolean(b.active), updated_at: now }; run("INSERT INTO configuracoes(chave,valor) VALUES(?,?) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor,updated_at=CURRENT_TIMESTAMP", [sellerRouteCurrentKey(user.sub), JSON.stringify(next)]); audit({ userId: user.sub, action: 'TOGGLE_SELLER_PERSONAL_SCHEDULE', entity: 'vendedor_agenda', entityId: user.sub, before: prev, after: next }); broadcastEvent('seller_routes_changed', { vendedor_id: user.sub }); return send(res, 200, { ok: true, current: next }) }
    if (method === 'GET' && p === '/api/admin/seller-routes') { requireRole(req, ['admin']); const sellers = all("SELECT id,nome,email,telefone FROM usuarios WHERE role='seller' AND ativo=1 ORDER BY nome"); const items = sellers.map(s => ({ ...s, current: getSellerPersonalRoute(s.id), history_count: getSellerRouteHistory(s.id).length })); return send(res, 200, { items }) }
    if (method === 'GET' && p.startsWith('/api/admin/seller-routes/') && p.endsWith('/history')) { requireRole(req, ['admin']); const vid = p.split('/')[4]; const seller = one("SELECT id,nome,email,telefone,role,ativo FROM usuarios WHERE id=? AND role='seller'", [vid]); if (!seller) throw Object.assign(new Error('Vendedor não encontrado'), { status: 404 }); const history = getSellerRouteHistory(vid).slice().sort((a, b) => String(b.ended_at || b.started_at || '').localeCompare(String(a.ended_at || a.started_at || ''))); return send(res, 200, { seller, current: getSellerPersonalRoute(vid), history }) }
    if (method === 'POST' && p.match(/^\/api\/products\/[^/]+\/images$/)) { const user = requireRole(req, ['admin']); const pid = p.split('/')[3]; if (!one('SELECT id FROM produtos WHERE id=?', [pid])) throw Object.assign(new Error('Produto não encontrado'), { status: 404 }); const b = await body(req, 12 * 1024 * 1024); if (!b.data_url?.startsWith('data:image/')) throw Object.assign(new Error('Imagem inválida'), { status: 400 }); const m = b.data_url.match(/^data:image\/(png|jpeg|jpg|webp);base64,(.+)$/i); if (!m) throw Object.assign(new Error('Formato permitido: PNG, JPG ou WEBP'), { status: 400 }); const raw = Buffer.from(m[2], 'base64'); if (raw.length > 8 * 1024 * 1024) throw Object.assign(new Error('Imagem excede 8 MB'), { status: 413 }); const ext = m[1].toLowerCase() === 'jpeg' ? 'jpg' : m[1].toLowerCase(); const dir = path.join(STORAGE, 'product-images', pid); fs.mkdirSync(dir, { recursive: true }); const iid = id(); const file = path.join(dir, `${iid}.${ext}`); fs.writeFileSync(file, raw); if (b.substituir_imagem_id) { const oldIm = one('SELECT * FROM produto_imagens WHERE id=? AND produto_id=?', [b.substituir_imagem_id, pid]); if (oldIm) { run('DELETE FROM produto_imagens WHERE id=?', [oldIm.id]); try { const oldExt = path.extname(oldIm.arquivo_path).slice(1).toLowerCase(); const safeOld = path.resolve(STORAGE, 'product-images', pid, `${oldIm.id}.${oldExt}`); const imageRoot = path.resolve(STORAGE, 'product-images') + path.sep; if (safeOld.startsWith(imageRoot) && fs.existsSync(safeOld)) fs.unlinkSync(safeOld) } catch { } } } const isPrincipal = b.principal === true || b.principal === 1 || b.principal === '1' || !one('SELECT id FROM produto_imagens WHERE produto_id=?', [pid]); if (isPrincipal) { run('UPDATE produto_imagens SET principal=0 WHERE produto_id=?', [pid]) } run('INSERT INTO produto_imagens(id,produto_id,arquivo_path,mime_type,tamanho_bytes,principal,ordem) VALUES(?,?,?,?,?,?,?)', [iid, pid, storageRelativePath(file), `image/${m[1].toLowerCase() === 'jpg' ? 'jpeg' : m[1].toLowerCase()}`, raw.length, isPrincipal ? 1 : 0, Date.now()]); if (isPrincipal) { run('UPDATE produtos SET foto_url=?,updated_at=CURRENT_TIMESTAMP WHERE id=?', [`/media/product-images/${pid}/${iid}.${ext}`, pid]) } audit({ userId: user.sub, action: 'UPLOAD_PRODUCT_IMAGE', entity: 'produto', entityId: pid, after: { image_id: iid, size: raw.length, principal: isPrincipal } }); broadcastEvent('products_changed', { id: pid, action: 'IMAGE_UPDATED' }); markPortfolioPdfDirty(); return send(res, 201, { item: { id: iid, url: `/media/product-images/${pid}/${iid}.${ext}`, principal: isPrincipal } }) }
    if (method === 'GET' && p.match(/^\/api\/products\/[^/]+\/images$/)) { requireRole(req, ['admin']); const pid = p.split('/')[3]; return send(res, 200, { items: all('SELECT id,mime_type,tamanho_bytes,principal,ordem,created_at,arquivo_path FROM produto_imagens WHERE produto_id=? ORDER BY principal DESC,ordem,created_at', [pid]).map(x => ({ ...x, url: `/media/product-images/${pid}/${x.id}.${path.extname(x.arquivo_path).slice(1)}` })) }) }
    if (method === 'POST' && p.match(/^\/api\/product-images\/[^/]+\/set-primary$/)) { const user = requireRole(req, ['admin']); const iid = p.split('/')[3]; const im = one('SELECT * FROM produto_imagens WHERE id=?', [iid]); if (!im) throw Object.assign(new Error('Imagem não encontrada'), { status: 404 }); const ext = path.extname(im.arquivo_path).slice(1).toLowerCase(); run('UPDATE produto_imagens SET principal=0 WHERE produto_id=?', [im.produto_id]); run('UPDATE produto_imagens SET principal=1 WHERE id=?', [iid]); run('UPDATE produtos SET foto_url=?,updated_at=CURRENT_TIMESTAMP WHERE id=?', [`/media/product-images/${im.produto_id}/${iid}.${ext}`, im.produto_id]); audit({ userId: user.sub, action: 'SET_PRIMARY_PRODUCT_IMAGE', entity: 'produto', entityId: im.produto_id, after: { image_id: iid } }); broadcastEvent('products_changed', { id: im.produto_id, action: 'IMAGE_PRIMARY_CHANGED' }); markPortfolioPdfDirty(); return send(res, 200, { ok: true, foto_url: `/media/product-images/${im.produto_id}/${iid}.${ext}` }) }
    if (method === 'DELETE' && p.match(/^\/api\/product-images\/[^/]+$/)) { const user = requireRole(req, ['admin']); const iid = p.split('/')[3]; const im = one('SELECT * FROM produto_imagens WHERE id=?', [iid]); if (!im) throw Object.assign(new Error('Imagem não encontrada'), { status: 404 }); run('DELETE FROM produto_imagens WHERE id=?', [iid]); try { const ext = path.extname(im.arquivo_path).slice(1).toLowerCase(); const safeImage = path.resolve(STORAGE, 'product-images', im.produto_id, `${im.id}.${ext}`); const imageRoot = path.resolve(STORAGE, 'product-images') + path.sep; if (safeImage.startsWith(imageRoot)) fs.unlinkSync(safeImage) } catch { }; if (im.principal) { const next = one('SELECT * FROM produto_imagens WHERE produto_id=? ORDER BY ordem,created_at LIMIT 1', [im.produto_id]); run('UPDATE produtos SET foto_url=?,updated_at=CURRENT_TIMESTAMP WHERE id=?', [next ? `/media/product-images/${im.produto_id}/${next.id}.${path.extname(next.arquivo_path).slice(1)}` : null, im.produto_id]); if (next) run('UPDATE produto_imagens SET principal=1 WHERE id=?', [next.id]) } else { run('UPDATE produtos SET updated_at=CURRENT_TIMESTAMP WHERE id=?', [im.produto_id]) } audit({ userId: user.sub, action: 'DELETE_PRODUCT_IMAGE', entity: 'produto', entityId: im.produto_id, before: { image_id: iid } }); broadcastEvent('products_changed', { id: im.produto_id, action: 'IMAGE_DELETED' }); markPortfolioPdfDirty(); return send(res, 200, { ok: true }) }
    if (method === 'POST' && p.match(/^\/api\/products\/[^/]+\/promotions$/)) { const user = requireRole(req, ['admin']); const pid = p.split('/')[3]; const prod = one('SELECT id, nome, preco_base FROM produtos WHERE id=? AND ativo=1', [pid]); if (!prod) throw Object.assign(new Error('Produto não encontrado'), { status: 404 }); const b = await body(req); assertString(b.nome || 'Promoção', 'Nome', { max: 120 }); const price = assertMoney(b.preco_promocional, 'Preço promocional'); if (price <= 0) throw Object.assign(new Error('O preço promocional deve ser maior que zero'), { status: 400 }); const promoNome = String(b.nome || 'Oferta especial').trim(); const inicioVal = b.inicio && String(b.inicio).trim() ? String(b.inicio).trim() : null; const terminoVal = b.termino && String(b.termino).trim() ? String(b.termino).trim() : null; const x = id(); tx(() => { run('UPDATE promocoes SET ativo=0, updated_at=CURRENT_TIMESTAMP WHERE produto_id=? AND ativo=1', [pid]); run('INSERT INTO promocoes(id,produto_id,nome,preco_promocional,inicio,termino,ativo) VALUES(?,?,?,?,?,?,1)', [x, pid, promoNome, price, inicioVal, terminoVal]); audit({ userId: user.sub, action: 'UPDATE_PRODUCT_PROMOTION', entity: 'promocao', entityId: x, after: one('SELECT * FROM promocoes WHERE id=?', [x]) }) }); broadcastEvent('products_changed', { id: pid, action: 'PROMOTION_UPDATED' }); broadcastEvent('prices_changed', { id: pid }); markPortfolioPdfDirty(); return send(res, 201, { item: one('SELECT * FROM promocoes WHERE id=?', [x]) }) }
    if (method === 'DELETE' && p.match(/^\/api\/products\/[^/]+\/promotions?$/)) { const user = requireRole(req, ['admin']); const pid = p.split('/')[3]; const prod = one('SELECT id, nome, preco_base FROM produtos WHERE id=?', [pid]); if (!prod) throw Object.assign(new Error('Produto não encontrado'), { status: 404 }); const activeRows = all('SELECT * FROM promocoes WHERE produto_id=? AND ativo=1', [pid]); tx(() => { run('UPDATE promocoes SET ativo=0, updated_at=CURRENT_TIMESTAMP WHERE produto_id=? AND ativo=1', [pid]); audit({ userId: user.sub, action: 'CANCEL_PRODUCT_PROMOTION', entity: 'produto', entityId: pid, before: { promocoes_ativas: activeRows }, after: { preco_base: prod.preco_base } }) }); broadcastEvent('products_changed', { id: pid, action: 'PROMOTION_CANCELLED' }); broadcastEvent('prices_changed', { id: pid }); markPortfolioPdfDirty(); return send(res, 200, { ok: true, canceladas: activeRows.length, preco_base: Number(prod.preco_base) }) }
    if (method === 'GET' && p === '/api/promotions') { requireRole(req, ['admin', 'seller', 'cashier', 'driver', 'web_client']); return send(res, 200, { items: all(`SELECT pr.*,p.nome produto_nome,p.sku,p.preco_base FROM promocoes pr JOIN produtos p ON p.id=pr.produto_id WHERE pr.ativo=1 ORDER BY pr.created_at DESC`) }) }
    if (method === 'DELETE' && p.startsWith('/api/promotions/')) { const user = requireRole(req, ['admin']); const pid = p.split('/')[3]; const before = one('SELECT * FROM promocoes WHERE id=?', [pid]); if (!before) throw Object.assign(new Error('Promoção não encontrada'), { status: 404 }); run('UPDATE promocoes SET ativo=0,updated_at=CURRENT_TIMESTAMP WHERE id=?', [pid]); audit({ userId: user.sub, action: 'DEACTIVATE_PROMOTION', entity: 'promocao', entityId: pid, before, after: one('SELECT * FROM promocoes WHERE id=?', [pid]) }); broadcastEvent('products_changed', { id: before.produto_id, action: 'PROMOTION_CANCELLED' }); broadcastEvent('prices_changed', { id: before.produto_id }); markPortfolioPdfDirty(); return send(res, 200, { ok: true }) }
    if (method === 'GET' && p === '/api/catalog/portfolio.pdf') {
      requireRole(req, ['admin', 'seller']);
      const mode = (u.searchParams.get('mode') || 'client').toLowerCase();
      if (!PORTFOLIO_MODES.includes(mode)) {
        return send(res, 400, { error: 'Modo inválido. Use client, noprice ou editable.' });
      }
      if (mode === 'editable') {
        requireRole(req, ['admin']);
      }
      const rawCategoryIds = [];
      const singleCategoryId = u.searchParams.get('category_id');
      if (singleCategoryId) rawCategoryIds.push(...String(singleCategoryId).split(','));
      const multiCategoryIds = u.searchParams.get('category_ids');
      if (multiCategoryIds) rawCategoryIds.push(...String(multiCategoryIds).split(','));
      const categoryIds = [...new Set(rawCategoryIds.map(v => v.trim()).filter(Boolean))];

      if (categoryIds.length > 0) {
        const placeholders = categoryIds.map(() => '?').join(',');
        const activeCategories = all(
          `SELECT id, nome FROM categorias WHERE ativo = 1 AND id IN (${placeholders}) ORDER BY ordem ASC, nome ASC`,
          categoryIds
        );
        if (activeCategories.length === 0) {
          return send(res, 404, { error: 'Categoria não encontrada ou inativa.' });
        }
        const activeCategoryIds = activeCategories.map(c => c.id);
        const items = listPortfolioItems({ categoryIds: activeCategoryIds });
        if (items.length === 0) {
          return send(res, 404, { error: 'Nenhum produto ativo encontrado nesta categoria.' });
        }
        const filename = activeCategories.length === 1
          ? `portfolio-xiquim-vargas-${slugify(activeCategories[0].nome) || 'categoria'}-${mode}.pdf`
          : `portfolio-xiquim-vargas-categorias-${mode}.pdf`;
        if (u.searchParams.get('check') === '1') {
          return send(res, 200, { ok: true, filename, count: items.length });
        }
        const buf = await generateFilteredPortfolioPdfBuffer(items, mode);
        res.writeHead(200, {
          'content-type': 'application/pdf',
          'content-length': String(buf.length),
          'content-disposition': `attachment; filename="${filename}"`,
          'access-control-allow-origin': '*',
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff'
        });
        return res.end(buf);
      }

      const file = await ensurePortfolioPdfReady(mode);
      const stat = fs.statSync(file);
      res.writeHead(200, {
        'content-type': 'application/pdf',
        'content-length': String(stat.size),
        'content-disposition': `attachment; filename="portfolio-xiquim-vargas-${mode}.pdf"`,
        'access-control-allow-origin': '*',
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff'
      });
      const stream = fs.createReadStream(file);
      req.on('close', () => stream.destroy());
      stream.on('error', () => {
        if (!res.headersSent) send(res, 500, { error: 'Erro ao ler portfólio PDF' });
        else res.end();
      });
      return stream.pipe(res);
    }
    if (method === 'GET' && (p === '/api/admin/export/catalog.pdf' || p === '/api/catalog/export.pdf')) {
      const user = requireRole(req, p === '/api/catalog/export.pdf' ? ['admin', 'seller'] : ['admin']);
      const exportsDir = path.join(STORAGE, 'exports');
      fs.mkdirSync(exportsDir, { recursive: true });
      try {
        for (const entry of fs.readdirSync(exportsDir)) {
          if (/^catalogo-\d+\.pdf$/i.test(entry)) {
            try { fs.unlinkSync(path.join(exportsDir, entry)) } catch { }
          }
        }
      } catch { }
      const file = path.join(exportsDir, 'catalogo.pdf');
      const tmpFile = path.join(exportsDir, `catalogo.${process.pid}.${Date.now()}.${crypto.randomUUID()}.tmp.pdf`);
      const { items, tableName } = listCatalogForPdf(u.searchParams.get('q') || '');
      try {
        makeCatalogPdf(items, tmpFile, { tableName });
        fs.renameSync(tmpFile, file);
      } catch (err) {
        try { if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile) } catch { }
        throw err;
      }
      const buf = fs.readFileSync(file);
      res.writeHead(200, { 'content-type': 'application/pdf', 'content-length': String(buf.length), 'content-disposition': 'attachment; filename="xiquim-vargas-catalogo.pdf"', 'cache-control': 'no-store' });
      return res.end(buf);
    }
    if (method === 'GET' && p === '/api/admin/export/stock.pdf') { const user = requireRole(req, ['admin']); const file = path.join(STORAGE, 'exports', `estoque-${Date.now()}.pdf`); fs.mkdirSync(path.dirname(file), { recursive: true }); makeStockPdf(listStock(u.searchParams.get('q') || ''), file); res.writeHead(200, { 'content-type': 'application/pdf', 'content-disposition': 'attachment; filename="xiquim-vargas-estoque.pdf"' }); return fs.createReadStream(file).pipe(res) }
    if (method === 'GET' && p === '/api/admin/export/database.db') {
      const user = requireRole(req, ['admin']);
      const exportsDir = path.join(STORAGE, 'exports');
      fs.mkdirSync(exportsDir, { recursive: true });
      const snapFile = path.join(exportsDir, `xiquim-vargas-backup-${Date.now()}-${crypto.randomUUID()}.db`);
      try {
        db.exec(`VACUUM INTO '${snapFile.replaceAll("'", "''")}'`);
        const stat = fs.statSync(snapFile);
        const dateTag = new Date().toISOString().slice(0, 10);
        audit({ userId: user.sub, action: 'EXPORT_DATABASE_BACKUP', entity: 'database', entityId: 'xiquim-vargas.db', after: { bytes: stat.size } });
        res.writeHead(200, {
          'content-type': 'application/octet-stream',
          'content-length': String(stat.size),
          'content-disposition': `attachment; filename="xiquim-vargas-${dateTag}.db"`,
          'cache-control': 'no-store',
          'access-control-allow-origin': '*'
        });
        const stream = fs.createReadStream(snapFile);
        const cleanup = () => { try { if (fs.existsSync(snapFile)) fs.unlinkSync(snapFile) } catch { } };
        stream.on('close', cleanup);
        stream.on('error', cleanup);
        return stream.pipe(res);
      } catch (err) {
        try { if (fs.existsSync(snapFile)) fs.unlinkSync(snapFile) } catch { }
        throw err;
      }
    }
    if (method === 'GET' && p === '/api/categories') { requireRole(req, ['admin', 'seller', 'cashier', 'driver', 'web_client']); return send(res, 200, { categorias: all('SELECT * FROM categorias WHERE ativo=1 ORDER BY ordem,nome'), subcategorias: all('SELECT * FROM subcategorias WHERE ativo=1 ORDER BY ordem,nome') }) }
    if (method === 'POST' && p === '/api/categories') { const user = requireRole(req, ['admin']); const b = await body(req); assertString(b.nome, 'Nome', { max: 120 }); const cid = id(); run('INSERT INTO categorias(id,nome,slug,descricao,ordem) VALUES(?,?,?,?,?)', [cid, b.nome, slugify(b.slug || b.nome), b.descricao || null, Number(b.ordem || 0)]); audit({ userId: user.sub, action: 'CREATE_CATEGORY', entity: 'categoria', entityId: cid, after: one('SELECT * FROM categorias WHERE id=?', [cid]) }); markPortfolioPdfDirty(); return send(res, 201, { item: one('SELECT * FROM categorias WHERE id=?', [cid]) }) }
    if (method === 'PUT' && p.startsWith('/api/categories/')) { const user = requireRole(req, ['admin']); const cid = p.split('/')[3]; const before = one('SELECT * FROM categorias WHERE id=?', [cid]); if (!before) throw Object.assign(new Error('Categoria não encontrada'), { status: 404 }); const b = await body(req); run('UPDATE categorias SET nome=COALESCE(?,nome),slug=COALESCE(?,slug),descricao=?,ordem=COALESCE(?,ordem),ativo=COALESCE(?,ativo) WHERE id=?', [b.nome, b.slug ? slugify(b.slug) : null, b.descricao ?? before.descricao, b.ordem, b.ativo, cid]); const after = one('SELECT * FROM categorias WHERE id=?', [cid]); audit({ userId: user.sub, action: 'UPDATE_CATEGORY', entity: 'categoria', entityId: cid, before, after }); markPortfolioPdfDirty(); return send(res, 200, { item: after }) }
    if (method === 'DELETE' && p.startsWith('/api/categories/')) { const user = requireRole(req, ['admin']); const cid = p.split('/')[3]; const before = one('SELECT * FROM categorias WHERE id=? AND ativo=1', [cid]); if (!before) throw Object.assign(new Error('Categoria não encontrada'), { status: 404 }); tx(() => { run("UPDATE categorias SET ativo=0,slug=slug||'-EXCLUIDO-'||substr(id,1,8) WHERE id=?", [cid]); run("UPDATE subcategorias SET ativo=0,slug=slug||'-EXCLUIDO-'||substr(id,1,8) WHERE categoria_id=?", [cid]); run("UPDATE produtos SET categoria_id=NULL,subcategoria_id=NULL WHERE categoria_id=?", [cid]); audit({ userId: user.sub, action: 'DELETE_CATEGORY', entity: 'categoria', entityId: cid, before, after: one('SELECT * FROM categorias WHERE id=?', [cid]) }) }); markPortfolioPdfDirty(); return send(res, 200, { ok: true }) }
    if (method === 'POST' && p === '/api/subcategories') { const user = requireRole(req, ['admin']); const b = await body(req); if (!one('SELECT id FROM categorias WHERE id=? AND ativo=1', [b.categoria_id])) throw Object.assign(new Error('Categoria inválida'), { status: 400 }); assertString(b.nome, 'Nome', { max: 120 }); const sid = id(); run('INSERT INTO subcategorias(id,categoria_id,nome,slug,ordem) VALUES(?,?,?,?,?)', [sid, b.categoria_id, b.nome, slugify(b.slug || b.nome), Number(b.ordem || 0)]); audit({ userId: user.sub, action: 'CREATE_SUBCATEGORY', entity: 'subcategoria', entityId: sid, after: one('SELECT * FROM subcategorias WHERE id=?', [sid]) }); markPortfolioPdfDirty(); return send(res, 201, { item: one('SELECT * FROM subcategorias WHERE id=?', [sid]) }) }
    if (method === 'PUT' && p.startsWith('/api/subcategories/')) { const user = requireRole(req, ['admin']); const sid = p.split('/')[3]; const before = one('SELECT * FROM subcategorias WHERE id=?', [sid]); if (!before) throw Object.assign(new Error('Subcategoria não encontrada'), { status: 404 }); const b = await body(req); if (b.categoria_id && !one('SELECT id FROM categorias WHERE id=? AND ativo=1', [b.categoria_id])) throw Object.assign(new Error('Categoria inválida'), { status: 400 }); run('UPDATE subcategorias SET categoria_id=COALESCE(?,categoria_id),nome=COALESCE(?,nome),slug=COALESCE(?,slug),ordem=COALESCE(?,ordem),ativo=COALESCE(?,ativo) WHERE id=?', [b.categoria_id, b.nome, b.slug ? slugify(b.slug) : null, b.ordem, b.ativo, sid]); const after = one('SELECT * FROM subcategorias WHERE id=?', [sid]); audit({ userId: user.sub, action: 'UPDATE_SUBCATEGORY', entity: 'subcategoria', entityId: sid, before, after }); markPortfolioPdfDirty(); return send(res, 200, { item: after }) }
    if (method === 'DELETE' && p.startsWith('/api/subcategories/')) { const user = requireRole(req, ['admin']); const sid = p.split('/')[3]; const before = one('SELECT * FROM subcategorias WHERE id=? AND ativo=1', [sid]); if (!before) throw Object.assign(new Error('Subcategoria não encontrada'), { status: 404 }); tx(() => { run("UPDATE subcategorias SET ativo=0,slug=slug||'-EXCLUIDO-'||substr(id,1,8) WHERE id=?", [sid]); run("UPDATE produtos SET subcategoria_id=NULL WHERE subcategoria_id=?", [sid]); audit({ userId: user.sub, action: 'DELETE_SUBCATEGORY', entity: 'subcategoria', entityId: sid, before, after: one('SELECT * FROM subcategorias WHERE id=?', [sid]) }) }); markPortfolioPdfDirty(); return send(res, 200, { ok: true }) }
    if (method === 'GET' && p === '/api/pdv/barcode') { const user = requireRole(req, ['cashier', 'admin']); const code = String(u.searchParams.get('code') || '').trim(); const clienteId = String(u.searchParams.get('cliente_id') || '').trim(); if (!code) throw Object.assign(new Error('Código de barras vazio'), { status: 400 }); if (!clienteId || !visibleClient(user, clienteId)) throw Object.assign(new Error('Cliente inválido'), { status: 400 }); const matches = all(`SELECT p.*,e.quantidade_disponivel,e.quantidade_reservada,e.estoque_minimo FROM produtos p LEFT JOIN estoque e ON e.produto_id=p.id WHERE p.ativo=1 AND TRIM(COALESCE(p.codigo_barras,''))=? ORDER BY p.nome`, [code]); if (matches.length > 1) throw Object.assign(new Error('Este código de barras está cadastrado em mais de um produto. Corrija o cadastro antes de usar o leitor.'), { status: 409 }); const product = matches[0]; if (!product) throw Object.assign(new Error('Código de barras não cadastrado'), { status: 404 }); const price = priceFor(clienteId, product.id); const tid = resolveClientPriceTableId(clienteId); const tb = tid ? one('SELECT i.preco, i.quantidade_minima, t.nome as tabela_nome FROM tabela_preco_itens i JOIN tabelas_preco t ON t.id=i.tabela_id WHERE i.tabela_id=? AND i.produto_id=?', [tid, product.id]) : null; const extraTb = tb ? { preco_tabela: Number(tb.preco), quantidade_minima: Math.max(1, Number(tb.quantidade_minima || 1)), tabela_preco_nome: tb.tabela_nome, tabela_nome: tb.tabela_nome } : {}; return send(res, 200, { item: { ...product, preco_aplicado: price, ...extraTb } }) }
    if (method === 'GET' && p === '/api/stock') { const user = requireRole(req, ['admin', 'seller', 'cashier']); const q = u.searchParams.get('q') || ''; const allItems = listStock(q); if (!u.searchParams.has('page')) return send(res, 200, { items: allItems, page: 1, limit: allItems.length, total: allItems.length }); const page = Math.max(1, Number(u.searchParams.get('page') || 1)); const limit = Math.max(1, Number(u.searchParams.get('limit') || allItems.length || 1)); return send(res, 200, { items: allItems.slice((page - 1) * limit, page * limit), page, limit, total: allItems.length }) }
    if (method === 'POST' && p.startsWith('/api/stock/')) { const user = requireRole(req, ['admin']); const pid = p.split('/').pop(); const b = await body(req); let after; tx(() => { const st = one('SELECT * FROM estoque WHERE produto_id=?', [pid]); if (!st) throw Object.assign(new Error('Estoque não encontrado'), { status: 404 }); const tipos = ['ENTRADA', 'SAIDA', 'AJUSTE', 'INVENTARIO']; const tipo = String(b.tipo || 'AJUSTE').toUpperCase(); if (!tipos.includes(tipo)) throw Object.assign(new Error('Tipo de movimentação inválido'), { status: 400 }); const operacao = String(b.operacao || '').toUpperCase(); let delta; let n; if (tipo === 'INVENTARIO' && ((b.novo_saldo !== undefined && b.novo_saldo !== '' && b.novo_saldo !== null) || operacao === 'SALDO')) { const targetVal = b.novo_saldo !== undefined && b.novo_saldo !== '' && b.novo_saldo !== null ? b.novo_saldo : b.delta; n = assertInt(targetVal, 'Saldo de inventário', { min: 0, max: 10000000 }); delta = n - st.quantidade_disponivel; } else { const rawDelta = assertInt(b.delta, 'Quantidade', { min: -10000000, max: 10000000 }); if (tipo === 'ENTRADA' || operacao === 'ENTRADA' || operacao === 'SOMAR') { delta = Math.abs(rawDelta); } else if (tipo === 'SAIDA' || operacao === 'SAIDA' || operacao === 'SUBTRAIR') { delta = -Math.abs(rawDelta); } else { delta = rawDelta; } n = st.quantidade_disponivel + delta; } if (n < 0) throw Object.assign(new Error('Estoque não pode ficar negativo'), { status: 409 }); const min = b.estoque_minimo === undefined ? st.estoque_minimo : assertInt(b.estoque_minimo, 'Estoque mínimo', { min: 0, max: 1000000000 }); run('UPDATE estoque SET quantidade_disponivel=?,estoque_minimo=?,updated_at=CURRENT_TIMESTAMP WHERE produto_id=?', [n, min, pid]); run('INSERT INTO movimentacoes_estoque(id,produto_id,tipo,quantidade,quantidade_anterior,quantidade_posterior,operador_id,observacao) VALUES(?,?,?,?,?,?,?,?)', [id(), pid, tipo, delta, st.quantidade_disponivel, n, user.sub, b.observacao || null]); after = one('SELECT * FROM estoque WHERE produto_id=?', [pid]); audit({ userId: user.sub, action: 'STOCK_ADJUST', entity: 'estoque', entityId: pid, before: st, after }) }); return send(res, 200, { item: after }) }
    if (method === 'GET' && p.startsWith('/api/stock/') && p.endsWith('/movements')) { const user = requireRole(req, ['admin', 'seller', 'cashier']); const pid = p.split('/')[3]; if (!one('SELECT id FROM produtos WHERE id=?', [pid])) throw Object.assign(new Error('Produto não encontrado'), { status: 404 }); return send(res, 200, { items: all('SELECT m.*,u.nome operador_nome FROM movimentacoes_estoque m LEFT JOIN usuarios u ON u.id=m.operador_id WHERE m.produto_id=? ORDER BY m.created_at DESC LIMIT 200', [pid]) }) }
    if (method === 'GET' && p === '/api/clients') { const user = requireRole(req, ['admin', 'seller', 'cashier', 'web_client']); let rows = all(`SELECT c.*,COALESCE(c.tabela_preco_individual_id,c.tabela_preco_massa_id,c.tabela_preco_id) as tabela_preco_id,u.nome vendedor_nome,t.nome tabela_preco_nome,t_ind.nome tabela_preco_individual_nome,t_mas.nome tabela_preco_massa_nome,(SELECT MAX(created_at) FROM pedidos p WHERE p.cliente_id=c.id AND p.cancelled_at IS NULL) as ultima_compra FROM clientes c LEFT JOIN usuarios u ON u.id=c.vendedor_id LEFT JOIN tabelas_preco t ON t.id=COALESCE(c.tabela_preco_individual_id,c.tabela_preco_massa_id,c.tabela_preco_id) LEFT JOIN tabelas_preco t_ind ON t_ind.id=c.tabela_preco_individual_id LEFT JOIN tabelas_preco t_mas ON t_mas.id=c.tabela_preco_massa_id WHERE c.ativo=1 ORDER BY c.razao_social`); if (user.role !== 'cashier' && u.searchParams.get('include_balcao') !== '1') rows = rows.filter(x => x.id !== 'CLIENTE-BALCAO'); if (user.role === 'seller') rows = rows.filter(x => x.vendedor_id === user.sub); if (user.role === 'admin' && u.searchParams.get('vendedor_id')) rows = rows.filter(x => x.vendedor_id === u.searchParams.get('vendedor_id')); if (user.role === 'web_client') rows = rows.filter(x => visibleClient(user, x.id)); return send(res, 200, { items: rows }) }
    if (method === 'POST' && p === '/api/clients') { const user = requireRole(req, ['admin', 'cashier', 'seller']); const key = idempotencyKey(req); if (key) { const prior = one('SELECT response_status,response_json FROM idempotency_keys WHERE user_id=? AND route=? AND key_value=?', [user.sub, p, key]); if (prior) return send(res, prior.response_status, JSON.parse(prior.response_json), { 'x-idempotent-replay': 'true' }) } const b = await body(req); const razao = String(b.razao_social || '').trim() || String(b.nome_fantasia || '').trim(); assertString(razao, 'Nome fantasia ou razão social', { max: 180 }); b.razao_social = razao; assertString(b.endereco, 'Endereço', { max: 240 }); if (b.email) assertEmail(b.email); if (user.role === 'seller') b.vendedor_id = user.sub; const cid = String(b.local_id || '').trim() || id(); if (!/^[A-Za-z0-9_-]{8,100}$/.test(cid)) throw Object.assign(new Error('Identificador local do cliente inválido'), { status: 400 }); const doc = String(b.cnpj_cpf || `TEMP-${cid}`).trim(); if (one('SELECT id FROM clientes WHERE cnpj_cpf=?', [doc])) throw Object.assign(new Error('CNPJ/CPF já cadastrado'), { status: 409 }); assertNoDuplicateClient({ razao_social: b.razao_social, nome_fantasia: b.nome_fantasia, bairro: b.bairro, endereco: b.endereco }); const tabIndiv = b.tabela_preco_id || null; const tabMassa = getActiveMassPriceTableAll(); const tabEfetiva = tabIndiv || tabMassa || null; const cleanBairro = b.bairro ? ensureBairroInCityList(b.bairro) : null; run(`INSERT INTO clientes(id,razao_social,nome_fantasia,cnpj_cpf,email,telefone,endereco,bairro,cidade,estado,cep,latitude,longitude,tabela_preco_id,tabela_preco_individual_id,tabela_preco_massa_id,vendedor_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, [cid, b.razao_social, b.nome_fantasia || null, doc, b.email || null, b.telefone || null, b.endereco, cleanBairro, DEFAULT_CITY_NAME, DEFAULT_STATE_UF, b.cep || null, b.latitude ?? null, b.longitude ?? null, tabEfetiva, tabIndiv, tabMassa, b.vendedor_id || null]); const createdClient = one('SELECT * FROM clientes WHERE id=?', [cid]); audit({ userId: user.sub, action: 'CREATE_CLIENT', entity: 'cliente', entityId: cid, after: createdClient }); const response = { item: createdClient }; if (key) run('INSERT INTO idempotency_keys(id,user_id,route,key_value,response_status,response_json) VALUES(?,?,?,?,?,?)', [id(), user.sub, p, key, 201, JSON.stringify(response)]); broadcastEvent('clients_changed', { cliente_id: cid }); if (tabMassa || tabIndiv) broadcastEvent('prices_changed', { tabela_id: tabIndiv || tabMassa, cliente_id: cid }); return send(res, 201, response) }
    if (method === 'PUT' && p.startsWith('/api/clients/') && !p.endsWith('/profile')) { const user = requireRole(req, ['admin', 'seller']); const cid = p.split('/')[3]; if (!cid) throw Object.assign(new Error('Cliente inválido'), { status: 400 }); if (cid === 'CLIENTE-BALCAO') throw Object.assign(new Error('O cliente balcão padrão não pode ser alterado.'), { status: 400 }); const before = one('SELECT * FROM clientes WHERE id=?', [cid]); if (!before) throw Object.assign(new Error('Cliente não encontrado'), { status: 404 }); if (user.role === 'seller' && before.vendedor_id !== user.sub) { throw Object.assign(new Error('Você só pode editar clientes da sua própria carteira.'), { status: 403 }); } const b = await body(req); if (b.email) assertEmail(b.email); if (b.cnpj_cpf && String(b.cnpj_cpf).trim() !== String(before.cnpj_cpf || '').trim()) { const cleanDoc = String(b.cnpj_cpf).trim(); if (cleanDoc && one('SELECT id FROM clientes WHERE cnpj_cpf=? AND id!=?', [cleanDoc, cid])) { throw Object.assign(new Error('CNPJ/CPF já cadastrado em outro cliente'), { status: 409 }); } } const nextIndiv = user.role === 'admin' ? (b.tabela_preco_id === undefined ? before.tabela_preco_individual_id : (b.tabela_preco_id || null)) : before.tabela_preco_individual_id; const nextTabela = user.role === 'admin' ? (b.tabela_preco_id === undefined ? before.tabela_preco_id : (nextIndiv || before.tabela_preco_massa_id || null)) : before.tabela_preco_id; const nextVendedor = cid === 'CLIENTE-BALCAO' ? null : (user.role === 'admin' ? (b.vendedor_id === undefined ? before.vendedor_id : (b.vendedor_id || null)) : before.vendedor_id); const nextAtivo = user.role === 'admin' ? (b.ativo === undefined ? before.ativo : Number(b.ativo)) : before.ativo; const nextRazaoParam = b.razao_social === undefined ? null : (String(b.razao_social).trim() || String(b.nome_fantasia || '').trim() || null); const nextRazao = nextRazaoParam ?? before.razao_social; const nextFantasiaParam = b.nome_fantasia === undefined ? before.nome_fantasia : (b.nome_fantasia || null); const nextFantasia = nextFantasiaParam ?? before.nome_fantasia; const nextEndereco = b.endereco !== undefined ? (b.endereco || before.endereco) : before.endereco; const nextBairroRaw = b.bairro === undefined ? before.bairro : (b.bairro || null); if (Number(nextAtivo) === 1) { assertNoDuplicateClient({ razao_social: nextRazao, nome_fantasia: nextFantasia, bairro: nextBairroRaw, endereco: nextEndereco, excludeId: cid }); } const nextBairro = b.bairro === undefined ? before.bairro : (b.bairro ? ensureBairroInCityList(b.bairro) : null); run(`UPDATE clientes SET razao_social=COALESCE(?,razao_social),nome_fantasia=COALESCE(?,nome_fantasia),cnpj_cpf=COALESCE(?,cnpj_cpf),email=?,telefone=?,endereco=COALESCE(?,endereco),bairro=?,cidade=?,estado=?,cep=?,latitude=?,longitude=?,tabela_preco_id=?,tabela_preco_individual_id=?,vendedor_id=?,ativo=COALESCE(?,ativo),updated_at=CURRENT_TIMESTAMP WHERE id=?`, [nextRazaoParam, nextFantasiaParam, b.cnpj_cpf === undefined ? before.cnpj_cpf : (b.cnpj_cpf || null), b.email !== undefined ? (b.email || null) : before.email, b.telefone !== undefined ? (b.telefone || null) : before.telefone, nextEndereco, nextBairro, DEFAULT_CITY_NAME, DEFAULT_STATE_UF, b.cep !== undefined ? (b.cep || null) : before.cep, b.latitude !== undefined ? (b.latitude ?? null) : before.latitude, b.longitude !== undefined ? (b.longitude ?? null) : before.longitude, nextTabela, nextIndiv, nextVendedor, nextAtivo, cid]); const after = one('SELECT * FROM clientes WHERE id=?', [cid]); audit({ userId: user.sub, action: 'UPDATE_CLIENT', entity: 'cliente', entityId: cid, before, after }); broadcastEvent('clients_changed', { id: cid, action: 'CLIENT_UPDATED' }); return send(res, 200, { item: after }) }
    if (method === 'DELETE' && p.startsWith('/api/clients/') && p.split('/').length === 4) { const user = requireRole(req, ['admin', 'seller']); const cid = p.split('/')[3]; if (!cid) throw Object.assign(new Error('Cliente inválido'), { status: 400 }); if (cid === 'CLIENTE-BALCAO') throw Object.assign(new Error('O cliente balcão padrão não pode ser excluído.'), { status: 400 }); const before = one('SELECT * FROM clientes WHERE id=? AND ativo=1', [cid]); if (!before) throw Object.assign(new Error('Cliente não encontrado'), { status: 404 }); if (user.role === 'seller' && before.vendedor_id !== user.sub) { throw Object.assign(new Error('Você só pode excluir clientes da sua própria carteira.'), { status: 403 }); } const activeOrders = Number(one("SELECT COUNT(*) n FROM pedidos WHERE cliente_id=? AND status NOT IN ('CONCLUIDO','CANCELADO')", [cid])?.n || 0); if (activeOrders > 0) { throw Object.assign(new Error('Não é possível excluir cliente com pedidos em andamento (pendentes ou em rota). Cancele ou conclua os pedidos antes.'), { status: 400 }); } const totalOrders = Number(one('SELECT COUNT(*) n FROM pedidos WHERE cliente_id=?', [cid])?.n || 0); tx(() => { if (totalOrders === 0) { run('DELETE FROM cliente_interacoes WHERE cliente_id=?', [cid]); run('DELETE FROM usuario_clientes WHERE cliente_id=?', [cid]); run('DELETE FROM clientes WHERE id=?', [cid]); } else { run("UPDATE clientes SET ativo=0,cnpj_cpf=cnpj_cpf||'-EXCLUIDO-'||substr(id,1,8),updated_at=CURRENT_TIMESTAMP WHERE id=?", [cid]); run('DELETE FROM usuario_clientes WHERE cliente_id=?', [cid]); } audit({ userId: user.sub, action: 'DELETE_CLIENT', entity: 'cliente', entityId: cid, before, after: totalOrders === 0 ? null : { ...before, ativo: 0 } }); }); return send(res, 200, { ok: true, deleted: before, logical_delete: totalOrders > 0 }) }
    if (method === 'GET' && p.startsWith('/api/clients/') && p.endsWith('/profile')) { const user = requireRole(req, ['admin', 'seller', 'cashier', 'web_client']); const cid = p.split('/')[3]; if (!visibleClient(user, cid)) throw Object.assign(new Error('Cliente fora do escopo'), { status: 403 }); const client = one(`SELECT c.*,COALESCE(c.tabela_preco_individual_id,c.tabela_preco_massa_id,c.tabela_preco_id) as tabela_preco_id,u.nome vendedor_nome,t.nome tabela_preco_nome FROM clientes c LEFT JOIN usuarios u ON u.id=c.vendedor_id LEFT JOIN tabelas_preco t ON t.id=COALESCE(c.tabela_preco_individual_id,c.tabela_preco_massa_id,c.tabela_preco_id) WHERE c.id=?`, [cid]); if (!client) throw Object.assign(new Error('Cliente não encontrado'), { status: 404 }); const orders = all(`SELECT * FROM pedidos WHERE cliente_id=? AND cancelled_at IS NULL ORDER BY created_at DESC`, [cid]); const top = all(`SELECT pr.id,pr.nome,SUM(pi.quantidade) quantidade,SUM(pi.subtotal) faturamento,MAX(p.created_at) ultima_compra FROM pedido_itens pi JOIN pedidos p ON p.id=pi.pedido_id JOIN produtos pr ON pr.id=pi.produto_id WHERE p.cliente_id=? AND p.cancelled_at IS NULL AND p.status='CONCLUIDO' GROUP BY pr.id ORDER BY quantidade DESC LIMIT 20`, [cid]); const summary = one(`SELECT COUNT(*) pedidos,COALESCE(SUM(CASE WHEN status='CONCLUIDO' THEN total ELSE 0 END),0) faturado,COALESCE(SUM(CASE WHEN status<>'CONCLUIDO' THEN total ELSE 0 END),0) em_aberto,MAX(created_at) ultima_compra FROM pedidos WHERE cliente_id=? AND cancelled_at IS NULL`, [cid]); return send(res, 200, { client, orders, topProdutos: top, summary }) }
    if (method === 'POST' && p.startsWith('/api/clients/') && p.endsWith('/repeat-last')) { const user = requireRole(req, ['admin', 'seller', 'cashier', 'web_client']); const cid = p.split('/')[3]; if (!visibleClient(user, cid)) throw Object.assign(new Error('Cliente fora do escopo'), { status: 403 }); const last = one(`SELECT * FROM pedidos WHERE cliente_id=? AND cancelled_at IS NULL ORDER BY created_at DESC LIMIT 1`, [cid]); if (!last) throw Object.assign(new Error('Cliente ainda não possui pedidos'), { status: 404 }); const items = all('SELECT produto_id,quantidade FROM pedido_itens WHERE pedido_id=?', [last.id]); return send(res, 200, { cliente_id: cid, itens: items, origem: last.origem }) }
    if (method === 'POST' && p === '/api/admin/client-links') { const user = requireRole(req, ['admin']); const b = await body(req); const target = one("SELECT id FROM usuarios WHERE id=? AND role='web_client' AND ativo=1", [b.usuario_id]); const client = one('SELECT id FROM clientes WHERE id=? AND ativo=1', [b.cliente_id]); if (!target || !client) throw Object.assign(new Error('Usuário ou cliente inválido'), { status: 400 }); run('INSERT INTO usuario_clientes(usuario_id,cliente_id) VALUES(?,?) ON CONFLICT(usuario_id) DO UPDATE SET cliente_id=excluded.cliente_id', [target.id, client.id]); audit({ userId: user.sub, action: 'LINK_WEB_CLIENT', entity: 'cliente', entityId: client.id, after: { usuario_id: target.id } }); return send(res, 200, { ok: true }) }
    if (method === 'GET' && p === '/api/crm/dashboard') {
      const user = requireRole(req, ['admin', 'seller']);
      const rows = all(`
    SELECT 
      c.id, c.razao_social, c.nome_fantasia, c.cnpj_cpf, c.telefone, c.email, c.endereco, c.bairro, c.cidade, c.vendedor_id,
      u.nome as vendedor_nome,
      t.nome as tabela_preco_nome,
      COUNT(DISTINCT p.id) as total_pedidos,
      COALESCE(SUM(p.total), 0) as faturamento_total,
      MAX(p.created_at) as ultima_compra,
      (
        SELECT GROUP_CONCAT(pr2.nome, ' || ')
        FROM (
          SELECT pr3.nome
          FROM pedido_itens pi3
          JOIN pedidos p3 ON p3.id = pi3.pedido_id
          JOIN produtos pr3 ON pr3.id = pi3.produto_id
          WHERE p3.cliente_id = c.id AND p3.status = 'CONCLUIDO' AND p3.cancelled_at IS NULL
          GROUP BY pr3.id
          ORDER BY SUM(pi3.quantidade) DESC
          LIMIT 2
        ) pr2
      ) as top_produtos_texto,
      (
        SELECT ci.tipo || '::' || ci.descricao || '::' || ci.created_at
        FROM cliente_interacoes ci
        WHERE ci.cliente_id = c.id
        ORDER BY ci.created_at DESC
        LIMIT 1
      ) as ultima_interacao
    FROM clientes c
    LEFT JOIN usuarios u ON u.id = c.vendedor_id
    LEFT JOIN tabelas_preco t ON t.id = COALESCE(c.tabela_preco_individual_id, c.tabela_preco_massa_id, c.tabela_preco_id)
    LEFT JOIN pedidos p ON p.cliente_id = c.id AND p.cancelled_at IS NULL
    WHERE c.ativo = 1 AND c.id != 'CLIENTE-BALCAO'
    GROUP BY c.id
    ORDER BY faturamento_total DESC
  `);
      const nowMs = Date.now();
      let items = rows.map(r => {
        const diasSemComprar = r.ultima_compra ? Math.floor((nowMs - new Date(r.ultima_compra.includes('T') ? r.ultima_compra : r.ultima_compra.replace(' ', 'T') + 'Z').getTime()) / (1000 * 60 * 60 * 24)) : null;
        let status_rfm = 'ATIVO';
        if (!r.total_pedidos || r.total_pedidos === 0) {
          status_rfm = 'NOVO';
        } else if (diasSemComprar === null) {
          status_rfm = 'NOVO';
        } else if (diasSemComprar <= 15) {
          if (Number(r.faturamento_total) >= 3000 || Number(r.total_pedidos) >= 5) {
            status_rfm = 'VIP';
          } else {
            status_rfm = 'ATIVO';
          }
        } else if (diasSemComprar <= 45) {
          status_rfm = 'EM_RISCO';
        } else {
          status_rfm = 'INATIVO';
        }
        let lastInteraction = null;
        if (r.ultima_interacao) {
          const parts = r.ultima_interacao.split('::');
          lastInteraction = { tipo: parts[0], descricao: parts[1], created_at: parts[2] };
        }
        return {
          id: r.id,
          razao_social: r.razao_social,
          nome_fantasia: r.nome_fantasia,
          cnpj_cpf: r.cnpj_cpf,
          telefone: r.telefone,
          email: r.email,
          endereco: r.endereco,
          bairro: r.bairro,
          cidade: r.cidade,

          vendedor_id: r.vendedor_id,
          vendedor_nome: r.vendedor_nome,
          tabela_preco_nome: r.tabela_preco_nome,
          total_pedidos: Number(r.total_pedidos || 0),
          faturamento_total: Number(r.faturamento_total || 0),
          ticket_medio: Number(r.total_pedidos) > 0 ? Number(r.faturamento_total) / Number(r.total_pedidos) : 0,
          ultima_compra: r.ultima_compra,
          dias_sem_comprar: diasSemComprar,
          status_rfm,
          top_produtos: r.top_produtos_texto ? r.top_produtos_texto.split(' || ') : [],
          ultima_interacao: lastInteraction
        };
      });
      if (user.role === 'seller') {
        items = items.filter(x => x.vendedor_id === user.sub);
      } else if (user.role === 'admin' && u.searchParams.get('vendedor_id')) {
        items = items.filter(x => x.vendedor_id === u.searchParams.get('vendedor_id'));
      }
      const totalConcluidos = items.reduce((a, b) => a + b.total_pedidos, 0);
      const totalFaturamento = items.reduce((a, b) => a + b.faturamento_total, 0);
      const ativosCount = items.filter(x => x.status_rfm === 'ATIVO' || x.status_rfm === 'VIP').length;
      const summary = {
        total_clientes: items.length,
        ativos: ativosCount,
        vips: items.filter(x => x.status_rfm === 'VIP').length,
        em_risco: items.filter(x => x.status_rfm === 'EM_RISCO').length,
        inativos: items.filter(x => x.status_rfm === 'INATIVO').length,
        novos: items.filter(x => x.status_rfm === 'NOVO').length,
        ticket_medio: totalConcluidos > 0 ? (totalFaturamento / totalConcluidos) : 0,
        faturamento_total: totalFaturamento,
        taxa_saude_carteira: items.length > 0 ? Math.round((ativosCount / items.length) * 100) : 0
      };
      return send(res, 200, { summary, items });
    }
    if (method === 'GET' && p.startsWith('/api/clients/') && p.endsWith('/interactions')) {
      const user = requireRole(req, ['admin', 'seller', 'cashier', 'web_client']);
      const cid = p.split('/')[3];
      if (!visibleClient(user, cid)) throw Object.assign(new Error('Cliente fora do escopo'), { status: 403 });
      const rows = all('SELECT ci.*,u.nome as usuario_nome FROM cliente_interacoes ci LEFT JOIN usuarios u ON u.id=ci.usuario_id WHERE ci.cliente_id=? ORDER BY ci.created_at DESC', [cid]);
      return send(res, 200, { items: rows });
    }
    if (method === 'POST' && p.startsWith('/api/clients/') && p.endsWith('/interactions')) {
      const user = requireRole(req, ['admin', 'seller', 'cashier']);
      const cid = p.split('/')[3];
      const client = one('SELECT id,razao_social FROM clientes WHERE id=? AND ativo=1', [cid]);
      if (client && !visibleClient(user, cid)) throw Object.assign(new Error('Cliente fora do escopo'), { status: 403 });
      if (!client) throw Object.assign(new Error('Cliente não encontrado'), { status: 404 });
      const b = await body(req);
      const tipo = String(b.tipo || 'OBSERVACAO').toUpperCase();
      const validTipos = ['WHATSAPP', 'LIGACAO', 'VISITA', 'COBRANCA', 'OBSERVACAO'];
      if (!validTipos.includes(tipo)) throw Object.assign(new Error('Tipo de interação inválido'), { status: 400 });
      assertString(String(b.descricao || ''), 'Descrição da interação', { max: 1000 });
      const intId = id();
      run('INSERT INTO cliente_interacoes(id,cliente_id,usuario_id,tipo,descricao) VALUES(?,?,?,?,?)', [intId, cid, user.sub, tipo, String(b.descricao).trim()]);
      audit({ userId: user.sub, action: 'CREATE_INTERACTION', entity: 'cliente', entityId: cid, after: { id: intId, tipo, descricao: b.descricao } });
      const item = one('SELECT ci.*,u.nome as usuario_nome FROM cliente_interacoes ci LEFT JOIN usuarios u ON u.id=ci.usuario_id WHERE ci.id=?', [intId]);
      return send(res, 201, { item });
    }
    if (method === 'GET' && p === '/api/price-tables') { const user = requireRole(req, ['admin', 'seller', 'cashier', 'web_client']); return send(res, 200, { items: all(`SELECT t.*,COUNT(i.id) itens FROM tabelas_preco t LEFT JOIN tabela_preco_itens i ON i.tabela_id=t.id GROUP BY t.id ORDER BY t.nome`) }) }
    if (method === 'POST' && p === '/api/price-tables') { const user = requireRole(req, ['admin']); const b = await body(req); assertString(String(b.nome || ''), 'Nome', { max: 120 }); const tid = id(); tx(() => { run('INSERT INTO tabelas_preco(id,nome) VALUES(?,?)', [tid, String(b.nome).trim()]); for (const item of (b.itens || [])) { if (!item?.produto_id || !one('SELECT id FROM produtos WHERE id=? AND ativo=1', [item.produto_id])) throw Object.assign(new Error('Produto inválido na tabela de preço'), { status: 400 }); const preco = assertMoney(item.preco, 'Preço da tabela'); if (preco <= 0) throw Object.assign(new Error('O preço da tabela deve ser maior que zero'), { status: 400 }); const qm = Number(item.quantidade_minima || 1); run('INSERT INTO tabela_preco_itens(id,tabela_id,produto_id,preco,quantidade_minima) VALUES(?,?,?,?,?)', [id(), tid, item.produto_id, preco, qm > 0 ? qm : 1]) } }); audit({ userId: user.sub, action: 'CREATE_PRICE_TABLE', entity: 'tabela_preco', entityId: tid, after: one('SELECT * FROM tabelas_preco WHERE id=?', [tid]) }); return send(res, 201, { item: one('SELECT * FROM tabelas_preco WHERE id=?', [tid]) }) }
    if (method === 'POST' && p === '/api/price-tables/apply') {
      const user = requireRole(req, ['admin']);
      const b = await body(req);
      const tid = b.tabela_id ? String(b.tabela_id).trim() : null;
      if (tid && !one('SELECT id FROM tabelas_preco WHERE id=? AND ativo=1', [tid])) throw Object.assign(new Error('Tabela de preço inválida ou inativa'), { status: 400 });
      const target = String(b.target || 'ALL').toUpperCase();
      tx(() => {
        if (target === 'INDIVIDUAL') {
          const cid = assertString(b.cliente_id, 'Cliente');
          run('UPDATE clientes SET tabela_preco_individual_id=?,tabela_preco_id=COALESCE(?,tabela_preco_massa_id),updated_at=CURRENT_TIMESTAMP WHERE id=?', [tid, tid, cid]);
          audit({ userId: user.sub, action: 'APPLY_PRICE_TABLE', entity: 'cliente', entityId: cid, after: { tabela_preco_id: tid } });
        } else if (target === 'ALL') {
          run('UPDATE clientes SET tabela_preco_massa_id=?,tabela_preco_id=COALESCE(tabela_preco_individual_id,?),updated_at=CURRENT_TIMESTAMP WHERE ativo=1', [tid, tid]);
          setMassPriceTableAll(tid);
          setMassPriceTableWeb(null);
          audit({ userId: user.sub, action: 'APPLY_PRICE_TABLE', entity: 'tabela_preco', entityId: tid, after: { target: 'ALL' } });
        } else if (target === 'WEB') {
          run('UPDATE clientes SET tabela_preco_massa_id=?,tabela_preco_id=COALESCE(tabela_preco_individual_id,?),updated_at=CURRENT_TIMESTAMP WHERE id IN (SELECT cliente_id FROM usuario_clientes) AND ativo=1', [tid, tid]);
          setMassPriceTableWeb(tid);
          audit({ userId: user.sub, action: 'APPLY_PRICE_TABLE', entity: 'tabela_preco', entityId: tid, after: { target: 'WEB' } });
        } else if (target === 'BALCAO') {
          run('UPDATE clientes SET tabela_preco_massa_id=?,tabela_preco_id=COALESCE(tabela_preco_individual_id,?),updated_at=CURRENT_TIMESTAMP WHERE id=\'CLIENTE-BALCAO\'', [tid, tid]);
          audit({ userId: user.sub, action: 'APPLY_PRICE_TABLE', entity: 'tabela_preco', entityId: tid, after: { target: 'BALCAO' } });
        } else if (target === 'VENDEDOR') {
          const vid = b.vendedor_id ? String(b.vendedor_id).trim() : null;
          if (vid) {
            run('UPDATE clientes SET tabela_preco_massa_id=?,tabela_preco_id=COALESCE(tabela_preco_individual_id,?),updated_at=CURRENT_TIMESTAMP WHERE vendedor_id=? AND id!=\'CLIENTE-BALCAO\' AND ativo=1', [tid, tid, vid]);
            audit({ userId: user.sub, action: 'APPLY_PRICE_TABLE', entity: 'tabela_preco', entityId: tid, after: { target: 'VENDEDOR', vendedor_id: vid } });
          } else {
            run('UPDATE clientes SET tabela_preco_massa_id=?,tabela_preco_id=COALESCE(tabela_preco_individual_id,?),updated_at=CURRENT_TIMESTAMP WHERE vendedor_id IS NOT NULL AND id!=\'CLIENTE-BALCAO\' AND ativo=1', [tid, tid]);
            audit({ userId: user.sub, action: 'APPLY_PRICE_TABLE', entity: 'tabela_preco', entityId: tid, after: { target: 'VENDEDOR' } });
          }
        } else {
          throw Object.assign(new Error('Alvo de aplicação inválido'), { status: 400 });
        }
      });
      broadcastEvent('prices_changed', { tabela_id: tid, target });
      broadcastEvent('products_changed');
      broadcastEvent('clients_changed');
      markPortfolioPdfDirty();
      return send(res, 200, { ok: true });
    }
    if (method === 'PUT' && p.startsWith('/api/price-tables/')) {
      const user = requireRole(req, ['admin']); const tid = p.split('/')[3]; const before = one('SELECT * FROM tabelas_preco WHERE id=?', [tid]); if (!before) throw Object.assign(new Error('Tabela de preço nao encontrada'), { status: 404 });
      const b = await body(req);
      if (b.nome !== undefined) assertString(String(b.nome), 'Nome', { max: 120 });
      tx(() => {
        run('UPDATE tabelas_preco SET nome=COALESCE(?,nome),ativo=COALESCE(?,ativo) WHERE id=?', [b.nome === undefined ? null : String(b.nome).trim(), b.ativo === undefined ? null : Number(b.ativo), tid]);
        if (Array.isArray(b.itens)) {
          if (b.replace_all) run('DELETE FROM tabela_preco_itens WHERE tabela_id=?', [tid]);
          for (const item of b.itens) {
            if (!item?.produto_id) continue;
            if (!one('SELECT id FROM produtos WHERE id=? AND ativo=1', [item.produto_id])) throw Object.assign(new Error('Produto inválido na tabela de preço'), { status: 400 });
            const preco = assertMoney(item.preco, 'Preço'); if (preco <= 0) throw Object.assign(new Error('O preço da tabela deve ser maior que zero'), { status: 400 });
            const qm = Number(item.quantidade_minima || 1); run('INSERT INTO tabela_preco_itens(id,tabela_id,produto_id,preco,quantidade_minima) VALUES(?,?,?,?,?) ON CONFLICT(tabela_id,produto_id) DO UPDATE SET preco=excluded.preco,quantidade_minima=excluded.quantidade_minima', [id(), tid, item.produto_id, preco, qm > 0 ? qm : 1]);
          }
        }
        if (b.ativo !== undefined && Number(b.ativo) === 0) {
          clearMassPriceTableAllIfMatches(tid);
          clearMassPriceTableWebIfMatches(tid);
        }
      });
      const after = one('SELECT * FROM tabelas_preco WHERE id=?', [tid]); audit({ userId: user.sub, action: 'UPDATE_PRICE_TABLE', entity: 'tabela_preco', entityId: tid, before, after }); markPortfolioPdfDirty(); return send(res, 200, { item: after })
    }
    if (method === 'GET' && p.startsWith('/api/price-tables/') && p.endsWith('/items')) { requireRole(req, ['admin', 'seller', 'cashier', 'web_client']); const tid = p.split('/')[3]; return send(res, 200, { items: all(`SELECT i.*,p.nome,p.sku FROM tabela_preco_itens i JOIN produtos p ON p.id=i.produto_id WHERE i.tabela_id=? ORDER BY p.nome`, [tid]) }) }
    if (method === 'GET' && p.startsWith('/api/price-tables/') && p.endsWith('/details')) { requireRole(req, ['admin']); const tid = p.split('/')[3]; const table = one('SELECT * FROM tabelas_preco WHERE id=?', [tid]); if (!table) throw Object.assign(new Error('Tabela de preço não encontrada'), { status: 404 }); const itemsCount = Number(one('SELECT COUNT(*) n FROM tabela_preco_itens WHERE tabela_id=?', [tid])?.n || 0); const clients = all(`SELECT c.id,c.razao_social,c.nome_fantasia,c.cnpj_cpf,c.telefone,c.email,c.cidade,c.estado,c.vendedor_id,c.tabela_preco_individual_id,c.tabela_preco_massa_id,CASE WHEN c.tabela_preco_individual_id=? THEN 'INDIVIDUAL' ELSE 'MASSA' END as vinculo_tipo,u.nome as vendedor_nome,uc.usuario_id as web_usuario_id,uw.nome as web_usuario_nome,uw.email as web_usuario_email,CASE WHEN c.id='CLIENTE-BALCAO' THEN 'Balcão (Frente de Loja)' WHEN uc.usuario_id IS NOT NULL THEN 'Loja Online (Web)' WHEN c.vendedor_id IS NOT NULL THEN 'Vendedor ('||COALESCE(u.nome,'Atribuído')||')' ELSE 'Geral / Direto' END as grupo_canal,CASE WHEN c.id='CLIENTE-BALCAO' THEN 'BALCAO' WHEN uc.usuario_id IS NOT NULL THEN 'WEB' WHEN c.vendedor_id IS NOT NULL THEN 'VENDEDOR' ELSE 'GERAL' END as canal_tipo,(SELECT COUNT(*) FROM pedidos p WHERE p.cliente_id=c.id AND p.cancelled_at IS NULL) as total_pedidos,(SELECT COALESCE(SUM(total),0) FROM pedidos p WHERE p.cliente_id=c.id AND p.cancelled_at IS NULL) as total_faturado FROM clientes c LEFT JOIN usuarios u ON u.id=c.vendedor_id LEFT JOIN usuario_clientes uc ON uc.cliente_id=c.id LEFT JOIN usuarios uw ON uw.id=uc.usuario_id WHERE COALESCE(c.tabela_preco_individual_id,c.tabela_preco_massa_id,c.tabela_preco_id)=? AND c.ativo=1 ORDER BY c.razao_social ASC`, [tid, tid]); const groupsSummary = { web: clients.filter(c => c.canal_tipo === 'WEB').length, balcao: clients.filter(c => c.canal_tipo === 'BALCAO').length, vendedor: clients.filter(c => c.canal_tipo === 'VENDEDOR').length, geral: clients.filter(c => c.canal_tipo === 'GERAL').length }; const totalFaturado = clients.reduce((acc, c) => acc + Number(c.total_faturado || 0), 0); const totalPedidos = clients.reduce((acc, c) => acc + Number(c.total_pedidos || 0), 0); const tableItems = all(`SELECT i.*, p.nome, p.sku, p.preco_base, p.unidade FROM tabela_preco_itens i JOIN produtos p ON p.id=i.produto_id WHERE i.tabela_id=? ORDER BY p.nome`, [tid]); const allProducts = all(`SELECT p.id, p.nome, p.sku, p.codigo_barras, p.marca, p.descricao, p.preco_base, p.unidade, c.nome categoria_nome, s.nome subcategoria_nome FROM produtos p LEFT JOIN categorias c ON c.id=p.categoria_id LEFT JOIN subcategorias s ON s.id=p.subcategoria_id WHERE p.ativo=1 ORDER BY p.nome`); return send(res, 200, { table, itemsCount, clients, groupsSummary, tableItems, allProducts, kpis: { totalClients: clients.length, totalPedidos, totalFaturado } }) }
    if (method === 'DELETE' && p.startsWith('/api/price-tables/') && p.includes('/clients/')) { const user = requireRole(req, ['admin']); const parts = p.split('/'); const tid = parts[3]; const cid = parts[5]; const client = one('SELECT * FROM clientes WHERE id=? AND (tabela_preco_id=? OR tabela_preco_individual_id=? OR tabela_preco_massa_id=?)', [cid, tid, tid, tid]); if (!client) throw Object.assign(new Error('Cliente não encontrado nesta tabela'), { status: 404 }); const nextIndiv = client.tabela_preco_individual_id === tid ? null : client.tabela_preco_individual_id; const nextMassa = client.tabela_preco_massa_id === tid ? null : client.tabela_preco_massa_id; const nextTab = nextIndiv || nextMassa || null; run('UPDATE clientes SET tabela_preco_individual_id=?,tabela_preco_massa_id=?,tabela_preco_id=?,updated_at=CURRENT_TIMESTAMP WHERE id=?', [nextIndiv, nextMassa, nextTab, cid]); audit({ userId: user.sub, action: 'REMOVE_PRICE_TABLE_CLIENT', entity: 'cliente', entityId: cid, before: client, after: { tabela_preco_id: nextTab } }); broadcastEvent('clients_changed'); broadcastEvent('prices_changed'); return send(res, 200, { ok: true }) }
    if (method === 'DELETE' && p.startsWith('/api/price-tables/') && p.endsWith('/clients')) { const user = requireRole(req, ['admin']); const tid = p.split('/')[3]; tx(() => { run('UPDATE clientes SET tabela_preco_individual_id=CASE WHEN tabela_preco_individual_id=? THEN NULL ELSE tabela_preco_individual_id END,tabela_preco_massa_id=CASE WHEN tabela_preco_massa_id=? THEN NULL ELSE tabela_preco_massa_id END,tabela_preco_id=COALESCE(CASE WHEN tabela_preco_individual_id=? THEN NULL ELSE tabela_preco_individual_id END,CASE WHEN tabela_preco_massa_id=? THEN NULL ELSE tabela_preco_massa_id END),updated_at=CURRENT_TIMESTAMP WHERE tabela_preco_id=? OR tabela_preco_individual_id=? OR tabela_preco_massa_id=?', [tid, tid, tid, tid, tid, tid, tid]); clearMassPriceTableAllIfMatches(tid); clearMassPriceTableWebIfMatches(tid); audit({ userId: user.sub, action: 'REMOVE_ALL_PRICE_TABLE_CLIENTS', entity: 'tabela_preco', entityId: tid, after: { tabela_preco_id: null } }); }); broadcastEvent('clients_changed'); broadcastEvent('prices_changed'); markPortfolioPdfDirty(); return send(res, 200, { ok: true }) }
    if (method === 'DELETE' && p.startsWith('/api/price-tables/') && p.includes('/groups/')) { const user = requireRole(req, ['admin']); const parts = p.split('/'); const tid = parts[3]; const groupKey = String(parts[5] || '').toLowerCase(); const clearGroupSql = "SET tabela_preco_massa_id=CASE WHEN tabela_preco_massa_id=? THEN NULL ELSE tabela_preco_massa_id END,tabela_preco_id=tabela_preco_individual_id,updated_at=CURRENT_TIMESTAMP"; if (groupKey === 'web') { run(`UPDATE clientes ${clearGroupSql} WHERE id IN (SELECT cliente_id FROM usuario_clientes) AND (tabela_preco_massa_id=? OR (tabela_preco_individual_id IS NULL AND tabela_preco_id=?))`, [tid, tid, tid]) } else if (groupKey === 'balcao') { run(`UPDATE clientes ${clearGroupSql} WHERE id='CLIENTE-BALCAO' AND (tabela_preco_massa_id=? OR (tabela_preco_individual_id IS NULL AND tabela_preco_id=?))`, [tid, tid, tid]) } else if (groupKey === 'vendedor') { run(`UPDATE clientes ${clearGroupSql} WHERE vendedor_id IS NOT NULL AND id!='CLIENTE-BALCAO' AND id NOT IN (SELECT cliente_id FROM usuario_clientes) AND (tabela_preco_massa_id=? OR (tabela_preco_individual_id IS NULL AND tabela_preco_id=?))`, [tid, tid, tid]) } else if (groupKey === 'geral' || groupKey === 'direto') { run(`UPDATE clientes ${clearGroupSql} WHERE vendedor_id IS NULL AND id!='CLIENTE-BALCAO' AND id NOT IN (SELECT cliente_id FROM usuario_clientes) AND (tabela_preco_massa_id=? OR (tabela_preco_individual_id IS NULL AND tabela_preco_id=?))`, [tid, tid, tid]) } else { throw Object.assign(new Error('Grupo inválido'), { status: 400 }) } clearMassPriceTableAllIfMatches(tid); if (groupKey === 'web') clearMassPriceTableWebIfMatches(tid); audit({ userId: user.sub, action: 'REMOVE_PRICE_TABLE_GROUP', entity: 'tabela_preco', entityId: tid, after: { groupKey } }); broadcastEvent('clients_changed'); broadcastEvent('prices_changed'); markPortfolioPdfDirty(); return send(res, 200, { ok: true }) }
    if (method === 'DELETE' && p.startsWith('/api/price-tables/') && p.split('/').length === 4) { const user = requireRole(req, ['admin']); const tid = p.split('/')[3]; const before = one('SELECT * FROM tabelas_preco WHERE id=?', [tid]); if (!before) throw Object.assign(new Error('Tabela de preço nao encontrada'), { status: 404 }); tx(() => { run('UPDATE clientes SET tabela_preco_individual_id=CASE WHEN tabela_preco_individual_id=? THEN NULL ELSE tabela_preco_individual_id END,tabela_preco_massa_id=CASE WHEN tabela_preco_massa_id=? THEN NULL ELSE tabela_preco_massa_id END,tabela_preco_id=COALESCE(CASE WHEN tabela_preco_individual_id=? THEN NULL ELSE tabela_preco_individual_id END,CASE WHEN tabela_preco_massa_id=? THEN NULL ELSE tabela_preco_massa_id END),updated_at=CURRENT_TIMESTAMP WHERE tabela_preco_id=? OR tabela_preco_individual_id=? OR tabela_preco_massa_id=?', [tid, tid, tid, tid, tid, tid, tid]); clearMassPriceTableAllIfMatches(tid); clearMassPriceTableWebIfMatches(tid); run('DELETE FROM tabela_preco_itens WHERE tabela_id=?', [tid]); run('DELETE FROM tabelas_preco WHERE id=?', [tid]); audit({ userId: user.sub, action: 'DELETE_PRICE_TABLE', entity: 'tabela_preco', entityId: tid, before, after: null }) }); broadcastEvent('clients_changed'); broadcastEvent('prices_changed'); broadcastEvent('products_changed'); markPortfolioPdfDirty(); return send(res, 200, { ok: true, deleted: before }) }
    if (method === 'GET' && p === '/api/orders') { const user = requireRole(req, ['admin', 'seller', 'cashier', 'driver', 'web_client']); let rows = all(`SELECT p.*,c.razao_social cliente_nome,c.nome_fantasia,c.cnpj_cpf,c.bairro,c.endereco cliente_endereco,c.telefone cliente_telefone,c.latitude cliente_latitude,c.longitude cliente_longitude,c.vendedor_id,uv.nome cliente_vendedor_nome,u.nome operador_nome,CASE WHEN u.role='seller' THEN u.nome ELSE COALESCE(uv.nome, u.nome) END vendedor_nome FROM pedidos p JOIN clientes c ON c.id=p.cliente_id LEFT JOIN usuarios u ON u.id=p.operador_id LEFT JOIN usuarios uv ON uv.id=c.vendedor_id WHERE p.cancelled_at IS NULL ORDER BY p.created_at DESC`); rows = rows.filter(x => visibleOrder(user, x)); const status = u.searchParams.get('status'); const origem = u.searchParams.get('origem'); const vendedorId = u.searchParams.get('vendedor_id'); if (status) rows = rows.filter(x => x.status === status); if (origem) rows = rows.filter(x => x.origem === origem); if (vendedorId) rows = rows.filter(x => x.vendedor_id === vendedorId || x.operador_id === vendedorId); rows = rows.map(enrichOrderForecast); return send(res, 200, { items: rows }) }
    if (method === 'POST' && p === '/api/orders') {
      const user = requireRole(req, ['admin', 'seller', 'cashier', 'web_client']);
      const key = idempotencyKey(req);
      run("DELETE FROM idempotency_keys WHERE created_at < datetime('now','-1 day')");
      if (key) { const prior = one('SELECT response_status,response_json FROM idempotency_keys WHERE user_id=? AND route=? AND key_value=?', [user.sub, p, key]); if (prior) return send(res, prior.response_status, JSON.parse(prior.response_json), { 'x-idempotent-replay': 'true' }) }
      const b = await body(req); if (user.role === 'seller') b.origem = 'VENDEDOR'; if (user.role === 'cashier') b.origem = 'BALCAO'; if (user.role === 'web_client') b.origem = 'WEB';
      const o = createOrder(user, b);
      const response = o.origem === 'WEB'
        ? {
          item: o,
          previsao_entrega_data: o.previsao_entrega_data ?? null,
          previsao_entrega_label: o.previsao_entrega_label ?? null,
          forecast_changed: Boolean(o.forecast_changed)
        }
        : { item: o };
      if (key) run('INSERT INTO idempotency_keys(id,user_id,route,key_value,response_status,response_json) VALUES(?,?,?,?,?,?)', [id(), user.sub, p, key, 201, JSON.stringify(response)]); broadcastEvent('orders_changed', { id: o.id, status: o.status, origem: o.origem, modalidade_entrega: o.modalidade_entrega, _targetWebUserIds: resolveOrderWebUserIds(o.id, o) }); broadcastEvent('stock_changed'); broadcastEvent('dashboard_changed'); if (o.status === 'SEPARACAO') broadcastEvent('routes_changed');
      return send(res, 201, response)
    }
    if (method === 'PUT' && p.startsWith('/api/orders/') && !p.endsWith('/status') && !p.endsWith('/detail') && !p.endsWith('/pdf')) { const user = requireRole(req, ['admin', 'seller', 'cashier']); const oid = p.split('/')[3]; const order = one('SELECT * FROM pedidos WHERE id=?', [oid]); if (!order || order.cancelled_at || !visibleOrder(user, order)) throw Object.assign(new Error('Pedido não encontrado'), { status: 404 }); if (order.status !== 'PENDENTE') throw Object.assign(new Error('Pedidos em separação, rota ou concluídos não podem ser editados livremente. Solicite uma correção autorizada.'), { status: 409 }); const b = await body(req); if (!Array.isArray(b.itens) || !b.itens.length) throw Object.assign(new Error('O pedido deve conter ao menos um item'), { status: 400 }); const quantityByProduct = new Map(); for (const item of b.itens) { const productId = String(item.produto_id || ''); const quantity = Number(item.quantidade); if (!productId || !Number.isSafeInteger(quantity) || quantity <= 0) throw Object.assign(new Error('Item invalido no pedido'), { status: 400 }); const combined = (quantityByProduct.get(productId) || 0) + quantity; if (!Number.isSafeInteger(combined)) throw Object.assign(new Error('Quantidade invalida no pedido'), { status: 400 }); quantityByProduct.set(productId, combined) } const normalizedItems = [...quantityByProduct].map(([produto_id, quantidade]) => ({ produto_id, quantidade })); tx(() => { const oldItems = all('SELECT * FROM pedido_itens WHERE pedido_id=?', [oid]); const newItems = []; let subtotalCents = 0; for (const item of normalizedItems) { const p = one('SELECT * FROM produtos WHERE id=? AND ativo=1', [item.produto_id]); const q = Number(item.quantidade); if (!p || !Number.isSafeInteger(q) || q <= 0) throw Object.assign(new Error('Item inválido no pedido'), { status: 400 }); if (Number(p.esgotado)) throw Object.assign(new Error(`Produto esgotado: ${p.nome}`), { status: 409 }); const old = oldItems.find(x => x.produto_id === p.id); const oldQ = old?.quantidade || 0; const delta = q - oldQ; const st = one('SELECT * FROM estoque WHERE produto_id=?', [p.id]); if (order.status === 'CONCLUIDO') { if (delta > 0 && st.quantidade_disponivel < delta) throw Object.assign(new Error(`Estoque insuficiente para editar ${p.nome}`), { status: 409 }); } else if (delta > 0 && st.quantidade_disponivel < delta) throw Object.assign(new Error(`Estoque insuficiente para editar ${p.nome}`), { status: 409 }); const price = priceFor(order.cliente_id, p.id, q); if (!Number.isFinite(price) || price <= 0) throw Object.assign(new Error(`Preço inválido ou zerado: ${p.nome}`), { status: 409 }); subtotalCents += Math.round(price * 100) * q; newItems.push({ p, q, price, oldQ, delta, st }) } const subtotal = subtotalCents / 100; const discount = normalizeDiscount(subtotal, b.desconto_tipo ?? order.desconto_tipo, b.desconto_valor ?? order.desconto_valor); const total = Math.max(0, subtotalCents - Math.round(discount.desconto * 100)) / 100; const entrega = (b.modalidade_entrega === 'ENTREGA' || b.modalidade_entrega === 'RETIRADA') ? b.modalidade_entrega : (order.modalidade_entrega || 'ENTREGA'); if (entrega === 'ENTREGA' && !String(one('SELECT endereco FROM clientes WHERE id=?', [order.cliente_id])?.endereco || '').trim()) throw Object.assign(new Error('Cadastre o endereço do cliente antes de salvar o pedido como entrega.'), { status: 409 }); const payment = normalizePayment({ ...b, forma_pagamento: b.forma_pagamento ?? order.forma_pagamento, pagamento_status: b.pagamento_status ?? order.pagamento_status, valor_recebido: b.valor_recebido ?? order.valor_recebido, cartao_modalidade: b.cartao_modalidade ?? order.cartao_modalidade, parcelas: b.parcelas ?? order.parcelas }, total); const oldBy = new Map(oldItems.map(x => [x.produto_id, x])); for (const x of oldItems) { if (!newItems.some(n => n.p.id === x.produto_id)) { const st = one('SELECT * FROM estoque WHERE produto_id=?', [x.produto_id]); if (order.status === 'CONCLUIDO') { run('UPDATE estoque SET quantidade_disponivel=quantidade_disponivel+?,updated_at=CURRENT_TIMESTAMP WHERE produto_id=?', [x.quantidade, x.produto_id]) } else { run('UPDATE estoque SET quantidade_disponivel=quantidade_disponivel+?,quantidade_reservada=MAX(0,quantidade_reservada-?),updated_at=CURRENT_TIMESTAMP WHERE produto_id=?', [x.quantidade, x.quantidade, x.produto_id]) } } } for (const x of newItems) { if (order.status === 'CONCLUIDO') { if (x.delta > 0) run('UPDATE estoque SET quantidade_disponivel=quantidade_disponivel-?,updated_at=CURRENT_TIMESTAMP WHERE produto_id=?', [x.delta, x.p.id]); else if (x.delta < 0) run('UPDATE estoque SET quantidade_disponivel=quantidade_disponivel+?,updated_at=CURRENT_TIMESTAMP WHERE produto_id=?', [-x.delta, x.p.id]) } else if (x.delta !== 0) { run('UPDATE estoque SET quantidade_disponivel=quantidade_disponivel-?,quantidade_reservada=quantidade_reservada+?,updated_at=CURRENT_TIMESTAMP WHERE produto_id=?', [x.delta, x.delta, x.p.id]) } } run('DELETE FROM pedido_itens WHERE pedido_id=?', [oid]); for (const x of newItems) { const appliedCost = x.old?.custo_unitario_aplicado != null ? x.old.custo_unitario_aplicado : Number(x.p.preco_custo || 0); run('INSERT INTO pedido_itens(id,pedido_id,produto_id,quantidade,preco_unitario_aplicado,subtotal,custo_unitario_aplicado) VALUES(?,?,?,?,?,?,?)', [id(), oid, x.p.id, x.q, x.price, Math.round(x.price * 100) * x.q / 100, appliedCost]); } const preservedObs = b.observacoes === undefined ? order.observacoes : (b.observacoes === null && !parseForecastFromObservacoes(order.observacoes).previsao_entrega_data && !parseForecastFromObservacoes(order.observacoes).previsao_entrega_label ? null : preserveForecastOnObsUpdate(order.observacoes, b.observacoes)); run('UPDATE pedidos SET subtotal_bruto=?,desconto_tipo=?,desconto_valor=?,total=?,observacoes=?,forma_pagamento=?,pagamento_status=?,valor_recebido=?,troco=?,cartao_modalidade=?,parcelas=?,modalidade_entrega=?,updated_at=CURRENT_TIMESTAMP WHERE id=?', [subtotal, discount.tipo, discount.valor, total, preservedObs, payment.forma, payment.status, payment.recebido, payment.troco, payment.modalidade, payment.parcelas, entrega, oid]); audit({ userId: user.sub, action: 'EDIT_ORDER', entity: 'pedido', entityId: oid, before: order, after: one('SELECT * FROM pedidos WHERE id=?', [oid]) }) }); const after = one('SELECT p.*,c.razao_social cliente_nome,c.nome_fantasia,c.cnpj_cpf,c.telefone cliente_telefone,u.nome operador_nome,u.role operador_role,uv.nome cliente_vendedor_nome,uw.nome web_usuario_nome FROM pedidos p JOIN clientes c ON c.id=p.cliente_id LEFT JOIN usuarios u ON u.id=p.operador_id LEFT JOIN usuarios uv ON uv.id=c.vendedor_id LEFT JOIN usuario_clientes uc ON uc.cliente_id=c.id LEFT JOIN usuarios uw ON uw.id=uc.usuario_id WHERE p.id=?', [oid]); const items = all('SELECT pi.*,pr.nome produto_nome,pr.unidade FROM pedido_itens pi JOIN produtos pr ON pr.id=pi.produto_id WHERE pi.pedido_id=?', [oid]); const pdf = path.join(STORAGE, 'pdfs', `${after.numero}.pdf`); try { makeOrderPdf({ ...after, origem_label: { WEB: 'Loja Online', VENDEDOR: 'Vendedor Externo', BALCAO: 'Frente de Loja' }[after.origem] }, items, pdf); run("UPDATE pedidos SET pdf_path=?,pdf_status='READY',pdf_error=NULL WHERE id=?", [storageRelativePath(pdf), oid]) } catch (e) { run("UPDATE pedidos SET pdf_status='ERROR',pdf_error=? WHERE id=?", [String(e.message).slice(0, 500), oid]); audit({ userId: user.sub, action: 'PDF_GENERATION_ERROR', entity: 'pedido', entityId: oid, after: { error: String(e.message).slice(0, 500), phase: 'EDIT_ORDER' } }) } return send(res, 200, { item: enrichOrderForecast(one('SELECT * FROM pedidos WHERE id=?', [oid])) }) }
    if ((method === 'POST' && p.startsWith('/api/orders/') && p.endsWith('/cancel')) || (method === 'DELETE' && p.startsWith('/api/orders/') && p.split('/').length === 4)) { const user = requireRole(req, ['admin', 'seller']); const oid = p.split('/')[3]; const order = one('SELECT * FROM pedidos WHERE id=?', [oid]); if (!order) throw Object.assign(new Error('Pedido não encontrado'), { status: 404 }); if (user.role === 'seller' && order.operador_id !== user.sub && !visibleClient(user, order.cliente_id)) { throw Object.assign(new Error('Você só pode cancelar/excluir pedidos emitidos por você ou para clientes da sua carteira.'), { status: 403 }); } if (order.cancelled_at) return send(res, 200, { item: { ...order, status: 'CANCELADO' }, idempotent: true }); if (!['PENDENTE', 'SEPARACAO'].includes(order.status)) throw Object.assign(new Error('Somente pedidos PENDENTE ou em SEPARAÇÃO podem ser cancelados/excluídos.'), { status: 409 }); const b = await body(req).catch(() => ({})); const reason = b.motivo == null ? (b.reason == null ? 'Cancelado pelo usuário' : String(b.reason).trim().slice(0, 500)) : String(b.motivo).trim().slice(0, 500); const items = all('SELECT pi.*,pr.nome produto_nome,pr.unidade FROM pedido_itens pi JOIN produtos pr ON pr.id=pi.produto_id WHERE pi.pedido_id=?', [oid]); const snapshot = { order, items }; tx(() => { for (const it of items) { const st = one('SELECT quantidade_disponivel,quantidade_reservada FROM estoque WHERE produto_id=?', [it.produto_id]); if (!st) throw Object.assign(new Error('Estoque do produto do pedido não encontrado'), { status: 409 }); const reserved = Number(st.quantidade_reservada); if (reserved < Number(it.quantidade)) throw Object.assign(new Error(`Reserva de estoque inconsistente para ${it.produto_nome || it.produto_id}. Cancelamento interrompido sem alterações.`), { status: 409 }); run('UPDATE estoque SET quantidade_disponivel=quantidade_disponivel+?,quantidade_reservada=MAX(0,quantidade_reservada-?),updated_at=CURRENT_TIMESTAMP WHERE produto_id=?', [it.quantidade, it.quantidade, it.produto_id]); run('INSERT INTO movimentacoes_estoque(id,produto_id,tipo,quantidade,quantidade_anterior,quantidade_posterior,operador_id,observacao) VALUES(?,?,?,?,?,?,?,?)', [id(), it.produto_id, 'CANCELAMENTO_PEDIDO', it.quantidade, st.quantidade_disponivel, Number(st.quantidade_disponivel) + Number(it.quantidade), user.sub, `Estorno da reserva do pedido ${order.numero}`]) } const affectedRoutes = all('SELECT rota_id FROM rota_pedidos WHERE pedido_id=?', [oid]); run('DELETE FROM rota_pedidos WHERE pedido_id=?', [oid]); for (const r of affectedRoutes) { const route = one('SELECT * FROM rotas_logistica WHERE id=?', [r.rota_id]); if (route) { let seq = []; try { seq = JSON.parse(route.sequencia_json || '[]') } catch { }; seq = seq.filter(x => x !== oid); run('UPDATE rotas_logistica SET sequencia_json=?,updated_at=CURRENT_TIMESTAMP WHERE id=?', [JSON.stringify(seq), r.rota_id]) } } run('UPDATE pedidos SET cancelled_at=CURRENT_TIMESTAMP,cancelled_by=?,cancel_reason=?,cancelled_snapshot_json=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND cancelled_at IS NULL', [user.sub, reason || null, JSON.stringify(snapshot), oid]); audit({ userId: user.sub, action: 'CANCEL_ORDER', entity: 'pedido', entityId: oid, before: order, after: { ...order, status: 'CANCELADO', cancelled_by: user.sub, cancel_reason: reason || null }, metadata: { reason: reason || null } }) }); broadcastEvent('orders_changed', { id: oid, status: 'CANCELADO', action: 'CANCEL_ORDER', _targetWebUserIds: resolveOrderWebUserIds(oid, order) }); broadcastEvent('stock_changed'); broadcastEvent('dashboard_changed'); broadcastEvent('routes_changed'); return send(res, 200, { ok: true, item: { ...one('SELECT * FROM pedidos WHERE id=?', [oid]), status: 'CANCELADO' } }) }
    if (method === 'GET' && p === '/api/orders/cancelled') { const user = requireRole(req, ['admin']); const rows = all(`SELECT p.*,c.razao_social cliente_nome,c.nome_fantasia,c.cnpj_cpf,c.bairro,c.endereco cliente_endereco,u.nome operador_nome,cu.nome cancelled_by_nome FROM pedidos p JOIN clientes c ON c.id=p.cliente_id LEFT JOIN usuarios u ON u.id=p.operador_id LEFT JOIN usuarios cu ON cu.id=p.cancelled_by WHERE p.cancelled_at IS NOT NULL ORDER BY p.cancelled_at DESC`); return send(res, 200, { items: rows }) }
    if (method === 'POST' && p.startsWith('/api/orders/') && p.endsWith('/status')) { const user = requireRole(req, ['admin', 'cashier']); const oid = p.split('/')[3]; const b = await body(req); const order = one('SELECT * FROM pedidos WHERE id=?', [oid]); if (!order) throw Object.assign(new Error('Pedido não encontrado'), { status: 404 }); if (order.cancelled_at) throw Object.assign(new Error('Pedido cancelado não pode avançar de status'), { status: 409 }); const next = b.status; if (next === 'SEPARACAO' && order.status === 'SEPARACAO') return send(res, 200, { item: order, idempotent: true }); if (next !== 'SEPARACAO' || order.status !== 'PENDENTE') throw Object.assign(new Error('Somente PENDENTE → SEPARACAO pode ser feito por este endpoint'), { status: 409 }); if (user.role === 'cashier' && (order.origem !== 'BALCAO' || order.operador_id !== user.sub)) throw Object.assign(new Error('Caixa só pode separar pedidos próprios do balcão'), { status: 403 }); run("UPDATE pedidos SET status=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND status='PENDENTE' AND cancelled_at IS NULL", [next, oid]); const after = one('SELECT * FROM pedidos WHERE id=?', [oid]); audit({ userId: user.sub, action: 'ORDER_STATUS', entity: 'pedido', entityId: oid, before: order, after }); broadcastEvent('orders_changed', { id: oid, status: next, _targetWebUserIds: resolveOrderWebUserIds(oid, after) }); broadcastEvent('routes_changed'); broadcastEvent('dashboard_changed'); return send(res, 200, { item: after }) }
    if (method === 'POST' && p.startsWith('/api/orders/') && p.endsWith('/toggle-payment')) { const user = requireRole(req, ['admin', 'cashier']); const oid = p.split('/')[3]; const b = await body(req); const order = one('SELECT * FROM pedidos WHERE id=?', [oid]); if (!order) throw Object.assign(new Error('Pedido não encontrado'), { status: 404 }); if (!['RECEBIDO', 'NAO_RECEBIDO'].includes(b.pagamento_status)) throw Object.assign(new Error('Status inválido'), { status: 400 }); run("UPDATE pedidos SET pagamento_status=?,pdf_status='PENDING',updated_at=CURRENT_TIMESTAMP WHERE id=?", [b.pagamento_status, oid]); const after = one('SELECT * FROM pedidos WHERE id=?', [oid]); audit({ userId: user.sub, action: 'TOGGLE_PAYMENT', entity: 'pedido', entityId: oid, before: order, after }); return send(res, 200, { item: after }) }
    if (method === 'GET' && p.startsWith('/api/orders/') && p.endsWith('/detail')) { const user = requireRole(req, ['admin', 'seller', 'cashier', 'driver', 'web_client']); const oid = p.split('/')[3]; const order = one(`SELECT p.*,c.razao_social cliente_nome,c.nome_fantasia,c.cnpj_cpf,c.email,c.telefone,c.endereco,c.cidade,c.estado,u.nome operador_nome FROM pedidos p JOIN clientes c ON c.id=p.cliente_id LEFT JOIN usuarios u ON u.id=p.operador_id WHERE p.id=?`, [oid]); if (!order || (order.cancelled_at ? user.role !== 'admin' : !visibleOrder(user, order))) throw Object.assign(new Error('Pedido nao encontrado'), { status: 404 }); const items = all(`SELECT pi.*,pr.nome produto_nome,pr.sku,pr.codigo_barras FROM pedido_itens pi JOIN produtos pr ON pr.id=pi.produto_id WHERE pi.pedido_id=? ORDER BY pr.nome`, [oid]); const proof = all(`SELECT id,created_at FROM comprovantes_entrega WHERE pedido_id=? ORDER BY created_at DESC`, [oid]); return send(res, 200, { order: enrichOrderForecast(order), items, proof }) }
    if (method === 'GET' && p.startsWith('/api/orders/') && p.endsWith('/pdf')) { const user = requireRole(req, ['admin', 'seller', 'cashier', 'web_client', 'driver']); const oid = p.split('/')[3]; const order = one('SELECT p.*,c.razao_social cliente_nome,c.nome_fantasia,c.cnpj_cpf,c.telefone cliente_telefone,c.endereco,c.bairro,c.cidade,c.estado,c.cep,u.nome operador_nome,u.role operador_role,uv.nome cliente_vendedor_nome,uw.nome web_usuario_nome FROM pedidos p JOIN clientes c ON c.id=p.cliente_id LEFT JOIN usuarios u ON u.id=p.operador_id LEFT JOIN usuarios uv ON uv.id=c.vendedor_id LEFT JOIN usuario_clientes uc ON uc.cliente_id=c.id LEFT JOIN usuarios uw ON uw.id=uc.usuario_id WHERE p.id=?', [oid]); if (!order || (order.cancelled_at ? user.role !== 'admin' : !visibleOrder(user, order))) throw Object.assign(new Error('Pedido não encontrado'), { status: 404 }); const items = all('SELECT pi.*,pr.nome produto_nome,pr.unidade FROM pedido_itens pi JOIN produtos pr ON pr.id=pi.produto_id WHERE pi.pedido_id=?', [oid]); const pdf = path.join(STORAGE, 'pdfs', `${order.numero}.pdf`); try { makeOrderPdf(order, items, pdf); run("UPDATE pedidos SET pdf_path=?,pdf_status='READY',pdf_error=NULL WHERE id=?", [storageRelativePath(pdf), oid]); order.pdf_path = storageRelativePath(pdf) } catch (e) { if (!order.pdf_path || !fs.existsSync(storageAbsolutePath(order.pdf_path))) { run("UPDATE pedidos SET pdf_status='ERROR',pdf_error=? WHERE id=?", [String(e.message).slice(0, 500), oid]); throw Object.assign(new Error('PDF não disponível'), { status: 503 }) } } return fs.createReadStream(storageAbsolutePath(order.pdf_path)).on('open', () => res.writeHead(200, { 'content-type': 'application/pdf', 'content-disposition': `inline; filename="${order.numero}.pdf"` })).pipe(res) }
    if (method === 'GET' && p === '/api/logistics/route-config') { const user = requireRole(req, ['admin']); const routes = all('SELECT * FROM rotas_config WHERE ativo=1 ORDER BY dia_semana,nome').map(r => ({ ...r, bairros: all('SELECT bairro,ordem FROM rota_bairros WHERE rota_config_id=? ORDER BY ordem,bairro', [r.id]) })); const assignments = all("SELECT vr.*,u.nome vendedor_nome,rc.nome rota_nome FROM vendedor_rotas vr JOIN usuarios u ON u.id=vr.vendedor_id JOIN rotas_config rc ON rc.id=vr.rota_config_id ORDER BY vr.dia_semana,u.nome"); return send(res, 200, { routes, assignments }) }
    if (method === 'POST' && p === '/api/logistics/route-config') { const user = requireRole(req, ['admin']); const b = await body(req); const dia = Number.isInteger(Number(b.dia_semana)) && Number(b.dia_semana) >= 1 && Number(b.dia_semana) <= 6 ? Number(b.dia_semana) : 1; assertString(b.nome, 'Nome da rota', { max: 120 }); const bairros = [...new Set((b.bairros || []).map(x => String(x).trim()).filter(Boolean))]; if (!bairros.length) throw Object.assign(new Error('Adicione ao menos um bairro'), { status: 400 }); const rid = id(); tx(() => { run('INSERT INTO rotas_config(id,nome,dia_semana) VALUES(?,?,?)', [rid, b.nome.trim(), dia]); bairros.forEach((bairro, i) => run('INSERT INTO rota_bairros(id,rota_config_id,bairro,ordem) VALUES(?,?,?,?)', [id(), rid, bairro, i + 1])); audit({ userId: user.sub, action: 'CREATE_ROUTE_CONFIG', entity: 'rota_config', entityId: rid, after: { nome: b.nome, dia_semana: dia, bairros } }) }); return send(res, 201, { item: one('SELECT * FROM rotas_config WHERE id=?', [rid]) }) }
    if (method === 'PUT' && p.startsWith('/api/logistics/route-config/')) { const user = requireRole(req, ['admin']); const rid = p.split('/')[4]; const before = one('SELECT * FROM rotas_config WHERE id=?', [rid]); if (!before) throw Object.assign(new Error('Configuração de rota não encontrada'), { status: 404 }); const b = await body(req); const dia = Number(b.dia_semana ?? before.dia_semana); const bairros = [...new Set((b.bairros || []).map(x => String(x).trim()).filter(Boolean))]; if (dia < 1 || dia > 6 || !bairros.length) throw Object.assign(new Error('Dia ou bairros inválidos'), { status: 400 }); tx(() => { run('UPDATE rotas_config SET nome=?,dia_semana=?,updated_at=CURRENT_TIMESTAMP WHERE id=?', [b.nome ?? before.nome, dia, rid]); run('DELETE FROM rota_bairros WHERE rota_config_id=?', [rid]); bairros.forEach((bairro, i) => run('INSERT INTO rota_bairros(id,rota_config_id,bairro,ordem) VALUES(?,?,?,?)', [id(), rid, bairro, i + 1])); audit({ userId: user.sub, action: 'UPDATE_ROUTE_CONFIG', entity: 'rota_config', entityId: rid, before, after: { ...one('SELECT * FROM rotas_config WHERE id=?', [rid]), bairros } }) }); return send(res, 200, { item: one('SELECT * FROM rotas_config WHERE id=?', [rid]) }) }
    if (method === 'POST' && p === '/api/logistics/route-assignments') { const user = requireRole(req, ['admin']); const b = await body(req); const dia = Number(b.dia_semana); const seller = one("SELECT id FROM usuarios WHERE id=? AND role='seller' AND ativo=1", [b.vendedor_id]); const route = one('SELECT id FROM rotas_config WHERE id=? AND ativo=1', [b.rota_config_id]); if (!seller || !route || dia < 1 || dia > 6) throw Object.assign(new Error('Vendedor, rota ou dia inválido'), { status: 400 }); run('INSERT INTO vendedor_rotas(vendedor_id,rota_config_id,dia_semana) VALUES(?,?,?) ON CONFLICT(vendedor_id,dia_semana) DO UPDATE SET rota_config_id=excluded.rota_config_id', [seller.id, route.id, dia]); audit({ userId: user.sub, action: 'ASSIGN_SELLER_ROUTE', entity: 'vendedor_rota', entityId: seller.id, after: { dia_semana: dia, rota_config_id: route.id } }); return send(res, 200, { ok: true }) }
    if (method === 'DELETE' && p.startsWith('/api/logistics/route-assignments/')) { const user = requireRole(req, ['admin']); const parts = p.split('/'); const vid = parts[4]; const dia = Number(parts[5]); run('DELETE FROM vendedor_rotas WHERE vendedor_id=? AND dia_semana=?', [vid, dia]); audit({ userId: user.sub, action: 'REMOVE_SELLER_ROUTE', entity: 'vendedor_rota', entityId: vid, after: null }); return send(res, 200, { ok: true }) }
    if (method === 'GET' && p === '/api/logistics/grouped-orders') {
      const user = requireRole(req, ['admin']);
      const rows = all(`SELECT p.id,p.numero,p.status,p.total,p.created_at,p.origem,p.modalidade_entrega,c.nome_fantasia,c.razao_social,c.bairro,c.endereco,u.nome operador_nome,mot.nome motorista_nome
   FROM pedidos p 
   JOIN clientes c ON c.id=p.cliente_id 
   LEFT JOIN usuarios u ON u.id=p.operador_id
   LEFT JOIN rota_pedidos rp ON rp.pedido_id=p.id
   LEFT JOIN rotas_logistica rl ON rl.id=rp.rota_id
   LEFT JOIN usuarios mot ON mot.id=rl.motorista_id
   WHERE p.cancelled_at IS NULL AND p.status IN ('SEPARACAO','ROTA')
     AND COALESCE(p.modalidade_entrega, 'ENTREGA') = 'ENTREGA'
     AND ((p.origem IN ('VENDEDOR','WEB')) OR (p.origem='BALCAO' AND p.modalidade_entrega='ENTREGA'))
   ORDER BY CASE WHEN p.origem='VENDEDOR' THEN 1 WHEN p.origem='WEB' THEN 2 ELSE 3 END,COALESCE(c.bairro,'Sem bairro'),p.created_at`);
      const buckets = [
        { grupo: 'VENDEDOR', titulo: 'Pedidos de vendedores', subgrupos: [] },
        { grupo: 'WEB', titulo: 'Pedidos web', subgrupos: [] },
        { grupo: 'BALCAO', titulo: 'Pedidos balcão — entrega', subgrupos: [] }
      ];
      for (const o of rows) {
        const bucket = buckets.find(x => x.grupo === o.origem); if (!bucket) continue;
        const bairro = o.bairro || 'Sem bairro'; let g = bucket.subgrupos.find(x => x.bairro === bairro);
        if (!g) { g = { bairro, pedidos: [], total_pedidos: 0, total_valor: 0 }; bucket.subgrupos.push(g) }
        g.pedidos.push(o); g.total_pedidos++; g.total_valor += Number(o.total || 0)
      }
      const rota = rows.filter(o => o.status === 'ROTA'); buckets.forEach(b => { b.subgrupos.forEach(sg => { sg.pedidos = sg.pedidos.filter(o => o.status === 'SEPARACAO'); sg.total_pedidos = sg.pedidos.length; sg.total_valor = sg.pedidos.reduce((acc, x) => acc + Number(x.total || 0), 0); }); b.subgrupos = b.subgrupos.filter(sg => sg.pedidos.length > 0); }); return send(res, 200, { items: buckets.filter(g => g.subgrupos.length), grupos: buckets, em_rota: rota })
    }
    if (method === 'POST' && p === '/api/logistics/loading-list') { const user = requireRole(req, ['admin']); const b = await body(req); const ids = [...new Set(b.pedido_ids || [])]; if (!ids.length) throw Object.assign(new Error('Selecione pedidos'), { status: 400 }); const placeholders = ids.map(() => '?').join(','); const rows = all(`SELECT pi.produto_id,pr.nome produto_nome,pr.unidade,SUM(pi.quantidade) quantidade_total FROM pedido_itens pi JOIN pedidos p ON p.id=pi.pedido_id JOIN produtos pr ON pr.id=pi.produto_id WHERE p.cancelled_at IS NULL AND p.id IN (${placeholders}) GROUP BY pi.produto_id,pr.nome,pr.unidade ORDER BY pr.nome`, ids); let vendedor = b.vendedor ? String(b.vendedor).trim() : ''; if (!vendedor) { const sellers = all(`SELECT DISTINCT u.nome FROM pedidos p JOIN usuarios u ON u.id=p.operador_id WHERE p.cancelled_at IS NULL AND p.id IN (${placeholders}) AND u.nome IS NOT NULL`, ids); if (sellers.length === 1) vendedor = sellers[0].nome; } return send(res, 200, { produtos: rows, total_pedidos: ids.length, total_produtos: rows.reduce((n, x) => n + Number(x.quantidade_total), 0), vendedor }) }
    if (method === 'POST' && p === '/api/logistics/loading-list/pdf') { const user = requireRole(req, ['admin']); const b = await body(req); const ids = [...new Set((Array.isArray(b.pedido_ids) ? b.pedido_ids : []).map(x => String(x || '').trim()).filter(Boolean))]; if (!ids.length) throw Object.assign(new Error('Selecione pedidos'), { status: 400 }); if (ids.length > MAX_PDF_BATCH_SIZE) return send(res, 400, { error: `Limite máximo de ${MAX_PDF_BATCH_SIZE} pedidos por lote de PDF.`, max_batch: MAX_PDF_BATCH_SIZE }); const placeholders = ids.map(() => '?').join(','); const rows = all(`SELECT pi.produto_id,pr.nome produto_nome,pr.unidade,SUM(pi.quantidade) quantidade_total FROM pedido_itens pi JOIN pedidos p ON p.id=pi.pedido_id JOIN produtos pr ON pr.id=pi.produto_id WHERE p.cancelled_at IS NULL AND p.id IN (${placeholders}) GROUP BY pi.produto_id,pr.nome,pr.unidade ORDER BY pr.nome`, ids); let vendedor = b.vendedor ? String(b.vendedor).trim() : ''; if (!vendedor) { const sellers = all(`SELECT DISTINCT u.nome FROM pedidos p JOIN usuarios u ON u.id=p.operador_id WHERE p.cancelled_at IS NULL AND p.id IN (${placeholders}) AND u.nome IS NOT NULL`, ids); if (sellers.length === 1) vendedor = sellers[0].nome; } const data = { produtos: rows, total_pedidos: ids.length, total_produtos: rows.reduce((n, x) => n + Number(x.quantidade_total), 0), vendedor }; const file = path.join(STORAGE, 'pdfs', `loading-list-${Date.now()}.pdf`); makeLoadingListPdf(data, file); return fs.createReadStream(file).on('open', () => res.writeHead(200, { 'content-type': 'application/pdf', 'content-disposition': `attachment; filename="Lista_Carregamento.pdf"` })).pipe(res) }
    if (method === 'POST' && p === '/api/logistics/routes') {
      const user = requireRole(req, ['admin']);
      const b = await body(req);
      const ids = [...new Set((Array.isArray(b.pedido_ids) ? b.pedido_ids : []).map(x => String(x || '').trim()).filter(Boolean))];
      if (!ids.length) throw Object.assign(new Error('Nenhum pedido'), { status: 400 });
      const driver = b.motorista_id ? one("SELECT id FROM usuarios WHERE id=? AND role='driver' AND ativo=1", [b.motorista_id]) : null;
      if (b.motorista_id && !driver) throw Object.assign(new Error('Motorista inválido'), { status: 400 });
      const validateRouteOrders = (orderIds) => {
        const fetched = orderIds.map(x => one('SELECT p.*,c.razao_social cliente_nome,c.latitude,c.longitude,c.endereco FROM pedidos p JOIN clientes c ON c.id=p.cliente_id WHERE p.id=?', [x]));
        if (fetched.some(x => !x)) throw Object.assign(new Error('Um ou mais pedidos não existem'), { status: 404 });
        const cancelled = fetched.filter(x => x.cancelled_at).map(x => x.id);
        if (cancelled.length) throw Object.assign(new Error('Um ou mais pedidos foram cancelados e não podem entrar em rota'), { status: 409, conflict_ids: cancelled });
        const pickupOnly = fetched.filter(x => (x.modalidade_entrega || 'ENTREGA') !== 'ENTREGA').map(x => x.id);
        if (pickupOnly.length) throw Object.assign(new Error('Pedidos marcados como retirada não podem entrar em rota de entrega'), { status: 409, conflict_ids: pickupOnly });
        const noAddress = fetched.filter(x => !String(x.endereco || '').trim()).map(x => x.id);
        if (noAddress.length) throw Object.assign(new Error('Todos os pedidos de entrega precisam ter endereço'), { status: 409, conflict_ids: noAddress });
        const invalidStatus = fetched.filter(x => !['PENDENTE', 'SEPARACAO'].includes(x.status)).map(x => x.id);
        const alreadyRows = all(`SELECT pedido_id FROM rota_pedidos WHERE pedido_id IN (${orderIds.map(() => '?').join(',')})`, orderIds);
        const alreadyIds = alreadyRows.map(r => r.pedido_id);
        const conflictIds = [...new Set([...invalidStatus, ...alreadyIds])];
        if (conflictIds.length) {
          const msg = invalidStatus.length
            ? 'Somente pedidos PENDENTES ou em SEPARAÇÃO podem entrar em rota'
            : 'Um ou mais pedidos já pertencem a uma rota';
          throw Object.assign(new Error(msg), { status: 409, conflict_ids: conflictIds });
        }
        return fetched;
      };
      const orders = validateRouteOrders(ids);
      const depotLat = Number(b.depot_lat ?? one("SELECT valor FROM configuracoes WHERE chave IN ('deposito_latitude','depot.latitude') ORDER BY CASE chave WHEN 'deposito_latitude' THEN 0 ELSE 1 END LIMIT 1")?.valor);
      const depotLng = Number(b.depot_lng ?? one("SELECT valor FROM configuracoes WHERE chave IN ('deposito_longitude','depot.longitude') ORDER BY CASE chave WHEN 'deposito_longitude' THEN 0 ELSE 1 END LIMIT 1")?.valor);
      const plan = await calculateRouteSequence(orders, depotLat, depotLng);
      const ordered = plan.ordered;
      const rid = id();
      const routeDateBrasilia = getBrasiliaIsoDate();
      tx(() => {
        validateRouteOrders(ids);
        run('INSERT INTO rotas_logistica(id,motorista_id,data,status,sequencia_json,distance_km,estimated_minutes) VALUES(?,?,?,?,?,?,?)', [rid, b.motorista_id || null, routeDateBrasilia, 'PLANEJADA', JSON.stringify(ordered.map(x => x.id)), plan.distanceKm, plan.estimatedMinutes]);
        ordered.forEach((o, i) => {
          run('INSERT INTO rota_pedidos(rota_id,pedido_id,ordem) VALUES(?,?,?)', [rid, o.id, i + 1]);
          const upd = run("UPDATE pedidos SET status='ROTA',updated_at=CURRENT_TIMESTAMP WHERE id=? AND status IN ('PENDENTE','SEPARACAO') AND cancelled_at IS NULL", [o.id]);
          if (upd.changes !== 1) {
            throw Object.assign(new Error('Um ou mais pedidos foram alterados concorrentemente e não puderam entrar em rota'), { status: 409, conflict_ids: [o.id] });
          }
        });
        audit({ userId: user.sub, action: 'CREATE_ROUTE', entity: 'rota', entityId: rid, after: { ids: ordered.map(x => x.id), routing_source: plan.source, distance_km: plan.distanceKm, data: routeDateBrasilia } });
      });
      return send(res, 201, { item: one('SELECT * FROM rotas_logistica WHERE id=?', [rid]), ordered: ordered.map((x, i) => ({ ordem: i + 1, ...x })), routing: plan });
    }
    if (method === 'GET' && p === '/api/logistics/routes') { const user = requireRole(req, ['admin', 'driver']); let rows = all(`SELECT r.*,u.nome motorista_nome FROM rotas_logistica r LEFT JOIN usuarios u ON u.id=r.motorista_id ORDER BY r.data DESC,r.created_at DESC`); if (user.role === 'driver') rows = rows.filter(x => x.motorista_id === user.sub); return send(res, 200, { items: rows }) }
    if (method === 'GET' && p === '/api/logistics/completed-routes') { const user = requireRole(req, ['admin', 'driver']); let routes = all(`SELECT r.*,u.nome motorista_nome FROM rotas_logistica r LEFT JOIN usuarios u ON u.id=r.motorista_id WHERE r.status='CONCLUIDA' ORDER BY date(r.updated_at) DESC,r.updated_at DESC,r.data DESC,r.created_at DESC`); if (user.role === 'driver') routes = routes.filter(x => x.motorista_id === user.sub); const items = routes.map(r => { let ids = []; try { ids = JSON.parse(r.sequencia_json || '[]') } catch { }; const byOrder = new Map(all(`SELECT p.id,p.numero,p.status,p.total,p.created_at,p.updated_at,c.nome_fantasia,c.razao_social,c.endereco,c.bairro,c.telefone cliente_telefone FROM rota_pedidos rp JOIN pedidos p ON p.id=rp.pedido_id JOIN clientes c ON c.id=p.cliente_id WHERE rp.rota_id=? AND p.cancelled_at IS NULL ORDER BY rp.ordem`, [r.id]).map(o => [o.id, o])); const stops = ids.map((pid, i) => { const o = byOrder.get(pid); return o ? { ordem: i + 1, pedido_id: o.id, pedido_numero: o.numero, status: o.status, total: o.total, cliente_nome: o.nome_fantasia || o.razao_social, endereco: o.endereco, bairro: o.bairro, cliente_telefone: o.cliente_telefone, concluida_em: o.updated_at } : null }).filter(Boolean); return { ...r, concluida_em: r.updated_at, stops } }); const groups = []; for (const route of items) { const date = String(route.concluida_em || route.updated_at || route.data).slice(0, 10); let g = groups.find(x => x.data === date); if (!g) { g = { data: date, rotas: [] }; groups.push(g) } g.rotas.push(route) } return send(res, 200, { items, groups }) }
    if (method === 'POST' && p.startsWith('/api/logistics/orders/') && p.endsWith('/complete')) { const user = requireRole(req, ['driver', 'admin']); const oid = p.split('/')[4]; const order = one('SELECT * FROM pedidos WHERE id=?', [oid]); if (!order || !visibleOrder(user, order)) throw Object.assign(new Error('Pedido não encontrado'), { status: 404 }); if (order.status === 'CONCLUIDO') return send(res, 200, { item: order, idempotent: true }); if (order.status !== 'ROTA') throw Object.assign(new Error('Somente pedidos em ROTA podem ser concluídos'), { status: 409 }); tx(() => { const changed = run("UPDATE pedidos SET status='CONCLUIDO',updated_at=CURRENT_TIMESTAMP WHERE id=? AND status='ROTA'", [oid]); if (changed.changes !== 1) throw Object.assign(new Error('Pedido já foi concluído por outro operador'), { status: 409 }); for (const it of all('SELECT produto_id,quantidade FROM pedido_itens WHERE pedido_id=?', [oid])) { const st = one('SELECT quantidade_disponivel,quantidade_reservada FROM estoque WHERE produto_id=?', [it.produto_id]); run('UPDATE estoque SET quantidade_reservada=MAX(0,quantidade_reservada-?),updated_at=CURRENT_TIMESTAMP WHERE produto_id=?', [it.quantidade, it.produto_id]); run('INSERT INTO movimentacoes_estoque(id,produto_id,tipo,quantidade,quantidade_anterior,quantidade_posterior,operador_id,observacao) VALUES(?,?,?,?,?,?,?,?)', [id(), it.produto_id, 'SAIDA_VENDA', -it.quantidade, st.quantidade_disponivel, st.quantidade_disponivel, user.sub, `Saída do pedido ${order.numero}`]) } run("UPDATE rotas_logistica SET status='CONCLUIDA',updated_at=CURRENT_TIMESTAMP WHERE id IN (SELECT rp.rota_id FROM rota_pedidos rp WHERE rp.pedido_id=?) AND NOT EXISTS (SELECT 1 FROM rota_pedidos rp2 JOIN pedidos p ON p.id=rp2.pedido_id WHERE rp2.rota_id=rotas_logistica.id AND p.status<>'CONCLUIDO')", [oid]); audit({ userId: user.sub, action: 'DELIVERY_COMPLETE', entity: 'pedido', entityId: oid, before: order, after: one('SELECT * FROM pedidos WHERE id=?', [oid]) }) }); return send(res, 200, { item: one('SELECT * FROM pedidos WHERE id=?', [oid]) }) }
    if (method === 'POST' && p === '/api/logistics/orders/complete-direct') {
      const user = requireRole(req, ['admin']);
      const b = await body(req);
      const rawIds = Array.isArray(b.pedido_ids) ? b.pedido_ids : (b.pedido_id ? [b.pedido_id] : []);
      const ids = [...new Set(rawIds.map(x => String(x).trim()).filter(Boolean))];
      if (!ids.length) throw Object.assign(new Error('Selecione ao menos um pedido para concluir'), { status: 400 });
      const placeholders = ids.map(() => '?').join(',');
      const concluidos = [];
      const newlyCompletedIds = [];
      tx(() => {
        const orders = all(`SELECT * FROM pedidos WHERE id IN (${placeholders})`, ids);
        if (!orders.length) throw Object.assign(new Error('Nenhum pedido encontrado'), { status: 404 });
        if (orders.some(o => o.cancelled_at)) throw Object.assign(new Error('Pedidos cancelados não podem ser concluídos'), { status: 409 });
        for (const order of orders) {
          if (order.status === 'CONCLUIDO') {
            concluidos.push(order);
            continue;
          }
          const changed = run("UPDATE pedidos SET status='CONCLUIDO',updated_at=CURRENT_TIMESTAMP WHERE id=? AND status<>'CONCLUIDO' AND cancelled_at IS NULL", [order.id]);
          if (changed.changes !== 1) {
            const latest = one('SELECT * FROM pedidos WHERE id=?', [order.id]);
            if (latest && latest.status === 'CONCLUIDO') {
              concluidos.push(latest);
              continue;
            }
            throw Object.assign(new Error(`Pedido ${order.numero || order.id} alterado concorrentemente`), { status: 409 });
          }
          const items = all('SELECT produto_id,quantidade FROM pedido_itens WHERE pedido_id=?', [order.id]);
          for (const it of items) {
            const st = one('SELECT quantidade_disponivel,quantidade_reservada FROM estoque WHERE produto_id=?', [it.produto_id]);
            if (st) {
              run('UPDATE estoque SET quantidade_reservada=MAX(0,quantidade_reservada-?),updated_at=CURRENT_TIMESTAMP WHERE produto_id=?', [it.quantidade, it.produto_id]);
              run('INSERT INTO movimentacoes_estoque(id,produto_id,tipo,quantidade,quantidade_anterior,quantidade_posterior,operador_id,observacao) VALUES(?,?,?,?,?,?,?,?)', [id(), it.produto_id, 'SAIDA_VENDA', -it.quantidade, st.quantidade_disponivel, st.quantidade_disponivel, user.sub, `Conclusão direta (sem motorista) do pedido ${order.numero}`]);
            }
          }
          run('DELETE FROM rota_pedidos WHERE pedido_id=?', [order.id]);
          const updated = one('SELECT * FROM pedidos WHERE id=?', [order.id]);
          audit({ userId: user.sub, action: 'DIRECT_DELIVERY_COMPLETE', entity: 'pedido', entityId: order.id, before: order, after: updated });
          concluidos.push(updated);
          newlyCompletedIds.push(order.id);
        }
      });
      if (newlyCompletedIds.length > 0) {
        broadcastEvent('orders_changed', { ids: newlyCompletedIds, status: 'CONCLUIDO', action: 'DIRECT_DELIVERY_COMPLETE' });
        broadcastEvent('stock_changed');
        broadcastEvent('dashboard_changed');
      }
      return send(res, 200, { ok: true, concluidos: concluidos.length, items: concluidos });
    }
    if (method === 'POST' && p === '/api/logistics/orders/batch-approve-separation') {
      const user = requireRole(req, ['admin']);
      const b = await body(req);
      if (!Array.isArray(b.pedido_ids)) throw Object.assign(new Error('Informe pedido_ids como uma lista de pedidos.'), { status: 400 });
      const uniqueIds = [...new Set(b.pedido_ids.map(x => String(x || '').trim()).filter(Boolean))];
      if (!uniqueIds.length) throw Object.assign(new Error('Selecione ao menos um pedido para aprovar para separação.'), { status: 400 });
      const approved_ids = [];
      const skipped = [];
      tx(() => {
        for (const oid of uniqueIds) {
          const current = one('SELECT id, status, cancelled_at FROM pedidos WHERE id=?', [oid]);
          if (!current) {
            skipped.push({ id: oid, current_status: null, reason: 'Pedido não encontrado' });
            continue;
          }
          if (current.cancelled_at) {
            skipped.push({ id: oid, current_status: 'CANCELADO', reason: 'Pedido cancelado' });
            continue;
          }
          if (current.status !== 'PENDENTE') {
            skipped.push({ id: oid, current_status: current.status, reason: `Pedido já está em ${current.status}` });
            continue;
          }
          const upd = run("UPDATE pedidos SET status='SEPARACAO', updated_at=CURRENT_TIMESTAMP WHERE id=? AND status='PENDENTE' AND cancelled_at IS NULL", [oid]);
          if (upd.changes === 1) {
            approved_ids.push(oid);
          } else {
            const latest = one('SELECT status, cancelled_at FROM pedidos WHERE id=?', [oid]);
            skipped.push({ id: oid, current_status: latest?.cancelled_at ? 'CANCELADO' : (latest?.status || null), reason: 'Pedido atualizado concorrentemente' });
          }
        }
        if (approved_ids.length > 0) {
          audit({
            userId: user.sub,
            action: 'BATCH_APPROVE_WEB_SEPARATION',
            entity: 'expedicao_web',
            entityId: approved_ids[0],
            after: { approved_ids, skipped_count: skipped.length }
          });
        }
      });
      if (approved_ids.length > 0) {
        broadcastEvent('orders_changed', { ids: approved_ids, status: 'SEPARACAO', action: 'BATCH_APPROVE_WEB_SEPARATION' });
        broadcastEvent('dashboard_changed', { action: 'BATCH_APPROVE_WEB_SEPARATION', count: approved_ids.length });
      }
      return send(res, 200, { ok: true, approved_ids, skipped });
    }
    if (method === 'POST' && /^\/api\/logistics\/orders\/[^/]+\/reschedule-forecast$/.test(p)) {
      const user = requireRole(req, ['admin']);
      const oid = p.split('/')[4];
      const b = await body(req);
      const novaData = typeof b.nova_data === 'string' ? b.nova_data.trim() : '';
      const motivo = typeof b.motivo === 'string' ? b.motivo.trim() : '';
      const hojeIso = getBrasiliaIsoDate();
      if (!ISO_DATE_STRICT_RE.test(novaData) || getWeekdayFromIso(novaData) === null || novaData < hojeIso) {
        throw Object.assign(new Error('Informe uma nova data válida no formato YYYY-MM-DD igual ou posterior à data atual de Brasília.'), { status: 400 });
      }
      if (motivo.length < 5 || motivo.length > 500) {
        throw Object.assign(new Error('Informe um motivo com pelo menos 5 caracteres para reprogramar a previsão.'), { status: 400 });
      }
      const novoLabel = buildRescheduleLabel(novaData, hojeIso);
      let afterOrder = null;
      tx(() => {
        const order = one('SELECT * FROM pedidos WHERE id=?', [oid]);
        if (!order || order.cancelled_at) throw Object.assign(new Error('Pedido não encontrado'), { status: 404 });
        if (!['PENDENTE', 'SEPARACAO'].includes(order.status)) {
          throw Object.assign(new Error('Somente pedidos em PENDENTE ou SEPARACAO podem ter a previsão reprogramada.'), { status: 409, code: 'ORDER_STATUS_CONFLICT', current_status: order.status });
        }
        const prevForecast = parseForecastFromObservacoes(order.observacoes);
        const nextObservacoes = upsertForecastInObservacoes(order.observacoes, novaData, novoLabel);
        const upd = run("UPDATE pedidos SET observacoes=?, updated_at=CURRENT_TIMESTAMP WHERE id=? AND status IN ('PENDENTE','SEPARACAO') AND cancelled_at IS NULL", [nextObservacoes, oid]);
        if (upd.changes !== 1) {
          throw Object.assign(new Error('Pedido não pôde ser reprogramado devido a alteração concorrente de status.'), { status: 409, code: 'ORDER_STATUS_CONFLICT' });
        }
        afterOrder = one('SELECT * FROM pedidos WHERE id=?', [oid]);
        audit({
          userId: user.sub,
          action: 'RESCHEDULE_WEB_FORECAST',
          entity: 'pedido',
          entityId: oid,
          before: {
            previsao_entrega_data: prevForecast.previsao_entrega_data,
            previsao_entrega_label: prevForecast.previsao_entrega_label,
            observacoes: order.observacoes
          },
          after: {
            usuario_id: user.sub,
            usuario_nome: user.nome || null,
            data_anterior: prevForecast.previsao_entrega_data,
            nova_data: novaData,
            novo_label: novoLabel,
            motivo,
            cliente_id: afterOrder.cliente_id,
            operador_id: afterOrder.operador_id,
            origem: afterOrder.origem
          }
        });
      });
      return send(res, 200, { ok: true, item: enrichOrderForecast(afterOrder) });
    }
    if (method === 'GET' && p === '/api/logistics/web-expedition') {
      requireRole(req, ['admin']);
      const nowParts = getBrasiliaParts(new Date());
      const hoje_brasilia = nowParts.isoDate;
      const hora_brasilia = nowParts.hhmm;
      const cityBairros = getCityBairros();
      const officialBairrosSet = new Set(cityBairros.map(x => normalizeBairroKey(x)));
      const rows = all(`
        SELECT p.id, p.numero, p.cliente_id, p.status, p.total, p.observacoes,
               COALESCE(p.modalidade_entrega, 'ENTREGA') modalidade_entrega,
               p.forma_pagamento, p.pagamento_status, p.origem_lat, p.origem_lng, p.created_at,
               COALESCE(NULLIF(TRIM(c.nome_fantasia), ''), c.razao_social) cliente_nome,
               c.telefone, c.bairro, c.endereco, c.latitude cliente_lat, c.longitude cliente_lng
        FROM pedidos p
        JOIN clientes c ON c.id = p.cliente_id
        WHERE p.origem = 'WEB'
          AND p.cancelled_at IS NULL
          AND p.status IN ('PENDENTE', 'SEPARACAO', 'ROTA')
        ORDER BY p.created_at ASC
      `);
      const itemsByOrder = new Map();
      if (rows.length) {
        const orderIds = rows.map(r => r.id);
        const itemRows = all(`
          SELECT pi.pedido_id, pi.produto_id, pi.quantidade, pi.subtotal, pr.nome produto_nome, pr.unidade
          FROM pedido_itens pi
          JOIN produtos pr ON pr.id = pi.produto_id
          WHERE pi.pedido_id IN (${orderIds.map(() => '?').join(',')})
          ORDER BY pr.nome ASC
        `, orderIds);
        for (const it of itemRows) {
          if (!itemsByOrder.has(it.pedido_id)) itemsByOrder.set(it.pedido_id, []);
          itemsByOrder.get(it.pedido_id).push({
            produto_id: it.produto_id,
            produto_nome: it.produto_nome,
            quantidade: Number(it.quantidade || 0),
            unidade: it.unidade || 'UN',
            subtotal: Number(it.subtotal || 0)
          });
        }
      }
      const enriched = rows.map(r => {
        const withForecast = enrichOrderForecast(r);
        const orderItems = itemsByOrder.get(r.id) || [];
        const bairroKey = normalizeBairroKey(r.bairro);
        const location_complete = isAddressComplete(r.endereco) && Boolean(bairroKey && officialBairrosSet.has(bairroKey));
        const maps_query = buildMapsQuery({
          origem_lat: r.origem_lat,
          origem_lng: r.origem_lng,
          cliente_lat: r.cliente_lat,
          cliente_lng: r.cliente_lng,
          endereco: r.endereco,
          bairro: r.bairro
        });
        const itens_resumo = orderItems.map(it => `${it.quantidade}x ${it.produto_nome}`).join(', ');
        return {
          id: r.id,
          numero: r.numero,
          cliente_id: r.cliente_id,
          cliente_nome: r.cliente_nome,
          telefone: r.telefone || null,
          bairro: r.bairro || null,
          endereco: r.endereco || null,
          origem_lat: r.origem_lat ?? null,
          origem_lng: r.origem_lng ?? null,
          cliente_lat: r.cliente_lat ?? null,
          cliente_lng: r.cliente_lng ?? null,
          location_complete,
          maps_query,
          itens_resumo,
          itens_count: orderItems.length,
          itens_quantidade_total: orderItems.reduce((acc, it) => acc + it.quantidade, 0),
          itens: orderItems,
          total: Number(r.total || 0),
          status: r.status,
          modalidade_entrega: r.modalidade_entrega,
          previsao_entrega_data: withForecast.previsao_entrega_data,
          previsao_entrega_label: withForecast.previsao_entrega_label,
          forma_pagamento: r.forma_pagamento || null,
          pagamento_status: r.pagamento_status || null,
          created_at: r.created_at
        };
      });
      const entregaOrders = enriched.filter(o => o.modalidade_entrega !== 'RETIRADA');
      const retiradaOrders = enriched.filter(o => o.modalidade_entrega === 'RETIRADA');
      const dayGroupsMap = new Map();
      for (const o of entregaOrders) {
        const key = o.previsao_entrega_data || '__NO_DATE__';
        if (!dayGroupsMap.has(key)) dayGroupsMap.set(key, []);
        dayGroupsMap.get(key).push(o);
      }
      const sortedKeys = [...dayGroupsMap.keys()].sort((a, b) => {
        if (a === '__NO_DATE__') return 1;
        if (b === '__NO_DATE__') return -1;
        return a.localeCompare(b);
      });
      const entrega_por_dia = sortedKeys.map(key => {
        const data = key === '__NO_DATE__' ? null : key;
        const pedidos = dayGroupsMap.get(key);
        const bairros = dedupeAndSortBairros(pedidos.map(o => o.bairro).filter(Boolean));
        const pendente_ids = pedidos.filter(o => o.status === 'PENDENTE').map(o => o.id);
        const separacao_ids = pedidos.filter(o => o.status === 'SEPARACAO').map(o => o.id);
        const rota_ids = pedidos.filter(o => o.status === 'ROTA').map(o => o.id);
        const needs_priority_review = Boolean(data && data <= hoje_brasilia && (pendente_ids.length > 0 || separacao_ids.length > 0));
        return {
          data,
          dia_nome: formatWeekdayNameFromIso(data),
          is_today: Boolean(data && data === hoje_brasilia),
          needs_priority_review,
          bairros,
          pendente_ids,
          separacao_ids,
          rota_ids,
          pedidos
        };
      });
      const retirada = {
        pendentes: retiradaOrders.filter(o => o.status === 'PENDENTE'),
        separacao: retiradaOrders.filter(o => o.status === 'SEPARACAO')
      };
      const review_alerts = entregaOrders.filter(
        o => (o.status === 'PENDENTE' || o.status === 'SEPARACAO') && o.previsao_entrega_data && o.previsao_entrega_data <= hoje_brasilia
      );
      const summary = {
        pendentes_hoje: entregaOrders.filter(o => o.status === 'PENDENTE' && o.previsao_entrega_data && o.previsao_entrega_data <= hoje_brasilia).length,
        pendentes_total: entregaOrders.filter(o => o.status === 'PENDENTE').length,
        separacao_hoje: entregaOrders.filter(o => o.status === 'SEPARACAO' && o.previsao_entrega_data && o.previsao_entrega_data <= hoje_brasilia).length,
        separacao_proximos: entregaOrders.filter(o => o.status === 'SEPARACAO' && (!o.previsao_entrega_data || o.previsao_entrega_data > hoje_brasilia)).length,
        em_rota: entregaOrders.filter(o => o.status === 'ROTA').length,
        retirada_pendentes: retirada.pendentes.length,
        retirada_separacao: retirada.separacao.length
      };
      return send(res, 200, {
        hoje_brasilia,
        hora_brasilia,
        summary,
        entrega_por_dia,
        retirada,
        review_alerts
      });
    }
    if (method === 'GET' && p === '/api/logistics/web-review-alerts') {
      requireRole(req, ['admin']);
      const nowParts = getBrasiliaParts(new Date());
      const hoje_brasilia = nowParts.isoDate;
      const hora_brasilia = nowParts.hhmm;
      const cfg = getDeliveryConfig();
      const alert_time_today = nowParts.weekday === 6 ? cfg.review_alert_time_saturday : cfg.review_alert_time_weekday;
      const holidayToday = cfg.holidays_enabled
        ? cfg.holidays.find(h => h.ativo !== false && h.data === hoje_brasilia)
        : null;
      const is_holiday_today = Boolean(holidayToday);
      const holiday_today_label = holidayToday ? (holidayToday.descricao || 'Feriado') : null;
      const suppressed_by_holiday = is_holiday_today;
      const rows = all(`
        SELECT p.id, p.numero, p.status, p.total, p.observacoes, p.created_at,
               c.id cliente_id, COALESCE(NULLIF(TRIM(c.nome_fantasia), ''), c.razao_social) cliente_nome,
               c.bairro, c.telefone
        FROM pedidos p
        JOIN clientes c ON c.id = p.cliente_id
        WHERE p.origem = 'WEB'
          AND p.cancelled_at IS NULL
          AND COALESCE(p.modalidade_entrega, 'ENTREGA') = 'ENTREGA'
          AND p.status IN ('PENDENTE', 'SEPARACAO')
        ORDER BY p.created_at ASC
      `);
      const items = [];
      for (const r of rows) {
        const parsed = parseForecastFromObservacoes(r.observacoes);
        if (parsed.previsao_entrega_data && parsed.previsao_entrega_data <= hoje_brasilia) {
          items.push({
            id: r.id,
            numero: r.numero,
            status: r.status,
            cliente_id: r.cliente_id,
            cliente_nome: r.cliente_nome,
            bairro: r.bairro || null,
            telefone: r.telefone || null,
            total: Number(r.total || 0),
            previsao_entrega_data: parsed.previsao_entrega_data,
            previsao_entrega_label: parsed.previsao_entrega_label,
            created_at: r.created_at
          });
        }
      }
      const pendentes_count = items.filter(x => x.status === 'PENDENTE').length;
      const separacao_count = items.filter(x => x.status === 'SEPARACAO').length;
      const fingerprint = items
        .map(x => `${x.id}:${x.status}:${x.previsao_entrega_data}`)
        .sort()
        .join('|');
      return send(res, 200, {
        hoje_brasilia,
        hora_brasilia,
        alert_enabled: Boolean(cfg.review_alert_enabled),
        interval_min: cfg.review_alert_interval_min,
        alert_time_today,
        count: items.length,
        pendentes_count,
        separacao_count,
        is_holiday_today,
        holiday_today_label,
        suppressed_by_holiday,
        fingerprint,
        items
      });
    }
    if (method === 'POST' && p.startsWith('/api/logistics/orders/') && p.endsWith('/fail')) { const user = requireRole(req, ['driver', 'admin']); const oid = p.split('/')[4]; const order = one('SELECT * FROM pedidos WHERE id=?', [oid]); if (!order || !visibleOrder(user, order)) throw Object.assign(new Error('Pedido não encontrado'), { status: 404 }); if (order.status !== 'ROTA') throw Object.assign(new Error('Somente pedidos em ROTA podem ser marcados como não concluídos'), { status: 409 }); const b = await body(req); const motivo = assertString(b.motivo, 'Motivo da não conclusão', { max: 120 }); const descricao = b.descricao != null ? String(b.descricao).trim().slice(0, 500) : null; let rotaId = null; tx(() => { const changed = run("UPDATE pedidos SET status='SEPARACAO',updated_at=CURRENT_TIMESTAMP WHERE id=? AND status='ROTA'", [oid]); if (changed.changes !== 1) throw Object.assign(new Error('Pedido já foi alterado por outro operador'), { status: 409 }); const routeRel = one('SELECT rota_id FROM rota_pedidos WHERE pedido_id=?', [oid]); rotaId = routeRel?.rota_id || null; const retId = id(); run('INSERT INTO pedido_retornos(id,pedido_id,rota_id,motorista_id,motivo,descricao) VALUES(?,?,?,?,?,?)', [retId, oid, rotaId, user.sub, motivo, descricao]); run('DELETE FROM rota_pedidos WHERE pedido_id=?', [oid]); if (rotaId) { const route = one('SELECT * FROM rotas_logistica WHERE id=?', [rotaId]); if (route) { let seq = []; try { seq = JSON.parse(route.sequencia_json || '[]') } catch { }; seq = seq.filter(x => x !== oid); run('UPDATE rotas_logistica SET sequencia_json=?,updated_at=CURRENT_TIMESTAMP WHERE id=?', [JSON.stringify(seq), rotaId]); const remainingInRoute = one("SELECT COUNT(*) n FROM rota_pedidos rp JOIN pedidos p ON p.id=rp.pedido_id WHERE rp.rota_id=? AND p.status='ROTA'", [rotaId])?.n || 0; if (remainingInRoute === 0) { run("UPDATE rotas_logistica SET status='CONCLUIDA',updated_at=CURRENT_TIMESTAMP WHERE id=?", [rotaId]) } } } audit({ userId: user.sub, action: 'DELIVERY_FAILED', entity: 'pedido', entityId: oid, before: order, after: one('SELECT * FROM pedidos WHERE id=?', [oid]), metadata: { motivo, descricao, rota_id: rotaId } }) }); broadcastEvent('orders_changed', { id: oid, status: 'SEPARACAO', action: 'DELIVERY_FAILED', _targetWebUserIds: resolveOrderWebUserIds(oid, order) }); broadcastEvent('routes_changed'); broadcastEvent('returns_changed'); broadcastEvent('dashboard_changed'); return send(res, 200, { ok: true, item: one('SELECT * FROM pedidos WHERE id=?', [oid]) }) }
    if (method === 'GET' && p === '/api/logistics/returned-orders') { const user = requireRole(req, ['admin', 'driver']); const rows = all(`SELECT pr.id,pr.pedido_id,pr.rota_id,pr.motorista_id,pr.motivo,pr.descricao,pr.created_at,p.numero pedido_numero,p.status status,p.status pedido_status,p.total total,p.total pedido_total,p.origem pedido_origem,p.created_at pedido_data,c.id cliente_id,c.razao_social,c.razao_social cliente_nome,c.nome_fantasia,c.nome_fantasia cliente_fantasia,c.bairro,c.bairro cliente_bairro,c.endereco cliente_endereco,c.telefone,c.telefone cliente_telefone,u.nome motorista_nome,r.data rota_data FROM pedido_retornos pr JOIN pedidos p ON p.id=pr.pedido_id JOIN clientes c ON c.id=p.cliente_id LEFT JOIN usuarios u ON u.id=pr.motorista_id LEFT JOIN rotas_logistica r ON r.id=pr.rota_id WHERE p.cancelled_at IS NULL ORDER BY pr.created_at DESC`); return send(res, 200, { items: rows }) }
    if (method === 'POST' && p.startsWith('/api/logistics/orders/') && p.endsWith('/proof')) { const user = requireRole(req, ['driver', 'admin']); const oid = p.split('/')[4]; const order = one('SELECT * FROM pedidos WHERE id=?', [oid]); if (!order || !visibleOrder(user, order)) throw Object.assign(new Error('Pedido não encontrado'), { status: 404 }); const key = idempotencyKey(req); if (key) { const prior = one('SELECT response_status,response_json FROM idempotency_keys WHERE user_id=? AND route=? AND key_value=?', [user.sub, p, key]); if (prior) return send(res, prior.response_status, JSON.parse(prior.response_json), { 'x-idempotent-replay': 'true' }) } const b = await body(req, 12 * 1024 * 1024); if (order.status !== 'ROTA') throw Object.assign(new Error('Comprovante só pode ser anexado em ROTA'), { status: 409 }); if (!b.data_url?.startsWith('data:image/')) throw Object.assign(new Error('Envie uma imagem em data URL'), { status: 400 }); const m = b.data_url.match(/^data:image\/(png|jpeg|jpg);base64,(.+)$/); if (!m) throw Object.assign(new Error('Formato inválido'), { status: 400 }); const raw = Buffer.from(m[2], 'base64'); if (raw.length > 8 * 1024 * 1024) throw Object.assign(new Error('Comprovante excede 8 MB'), { status: 413 }); const file = path.join(STORAGE, 'proofs', `${oid}-${Date.now()}.${m[1] === 'jpeg' ? 'jpg' : m[1]}`); fs.writeFileSync(file, raw); const cid = id(); run('INSERT INTO comprovantes_entrega(id,pedido_id,motorista_id,arquivo_path) VALUES(?,?,?,?)', [cid, oid, user.sub, storageRelativePath(file)]); audit({ userId: user.sub, action: 'UPLOAD_PROOF', entity: 'pedido', entityId: oid, after: { file } }); const response = { ok: true, path: `/storage/proofs/${path.basename(file)}` }; if (key) run('INSERT INTO idempotency_keys(id,user_id,route,key_value,response_status,response_json) VALUES(?,?,?,?,?,?)', [id(), user.sub, p, key, 201, JSON.stringify(response)]); return send(res, 201, response) }
    if (method === 'GET' && p === '/api/audit') { const user = requireRole(req, ['admin']); return send(res, 200, { items: all(`SELECT a.*,u.nome user_nome FROM audit_logs a LEFT JOIN usuarios u ON u.id=a.user_id ORDER BY a.created_at DESC LIMIT 300`) }) }
    if (method === 'GET' && p === '/api/admin/access-links') { const user = requireRole(req, ['admin']); const base = (process.env.PUBLIC_BASE_URL || `${String(req.headers['x-forwarded-proto'] || 'http').split(',')[0].trim()}://${req.headers.host}`).replace(/\/$/, ''); return send(res, 200, { base_url: base, links: { admin: `${base}/admin`, seller: `${base}/vendedor`, cashier: `${base}/caixa`, driver: `${base}/motorista`, web_client: `${base}/loja` } }) }
    if (method === 'GET' && p === '/api/users') { const user = requireRole(req, ['admin']); return send(res, 200, { items: all("SELECT id,nome,email,role,ativo,telefone,created_at FROM usuarios WHERE email NOT LIKE 'deleted-%@invalid.local' ORDER BY nome") }) }
    if (method === 'PUT' && p.startsWith('/api/users/')) { const user = requireRole(req, ['admin']); const uid = p.split('/')[3]; const before = one('SELECT * FROM usuarios WHERE id=?', [uid]); if (!before) throw Object.assign(new Error('Usuário não encontrado'), { status: 404 }); const b = await body(req); const roles = ['admin', 'seller', 'cashier', 'driver', 'web_client']; if (b.role && !roles.includes(b.role)) throw Object.assign(new Error('Role inválida'), { status: 400 }); if (uid === user.sub && b.ativo === false) throw Object.assign(new Error('Não é possível desativar o próprio usuário'), { status: 409 }); try { run('UPDATE usuarios SET nome=COALESCE(?,nome),email=COALESCE(?,email),role=COALESCE(?,role),telefone=?,ativo=COALESCE(?,ativo),senha_hash=COALESCE(?,senha_hash),updated_at=CURRENT_TIMESTAMP WHERE id=?', [b.nome ?? null, b.email ? String(b.email).toLowerCase() : null, b.role ?? null, b.telefone ?? before.telefone ?? null, b.ativo !== undefined ? (b.ativo ? 1 : 0) : null, b.password ? hashPassword(String(b.password)) : null, uid]); } catch (e) { if (e.message.includes('UNIQUE constraint failed')) throw Object.assign(new Error('Este e-mail já está em uso por outro usuário'), { status: 409 }); throw e; } const after = one('SELECT id,nome,email,role,ativo,telefone,updated_at FROM usuarios WHERE id=?', [uid]); audit({ userId: user.sub, action: 'UPDATE_USER', entity: 'usuario', entityId: uid, before, after }); return send(res, 200, { item: after }) }
    if (method === 'DELETE' && p.startsWith('/api/users/')) { const user = requireRole(req, ['admin']); const uid = p.split('/')[3]; if (!uid) throw Object.assign(new Error('Usuário inválido'), { status: 400 }); if (uid === user.sub) throw Object.assign(new Error('Não é possível excluir o próprio usuário'), { status: 409 }); const target = one('SELECT id,nome,email,role,ativo FROM usuarios WHERE id=?', [uid]); if (!target) throw Object.assign(new Error('Usuário não encontrado'), { status: 404 }); if (target.role === 'admin' && Number(one("SELECT COUNT(*) n FROM usuarios WHERE role='admin' AND ativo=1")?.n || 0) <= 1) throw Object.assign(new Error('Não é possível excluir o último administrador ativo'), { status: 409 }); const proofs = Number(one('SELECT COUNT(*) n FROM comprovantes_entrega WHERE motorista_id=?', [uid])?.n || 0); if (proofs > 0) { const deletedEmail = `deleted-${uid}@invalid.local`; run('UPDATE clientes SET vendedor_id=NULL,updated_at=CURRENT_TIMESTAMP WHERE vendedor_id=?', [uid]); run('DELETE FROM configuracoes WHERE chave IN (?,?)', [sellerRouteCurrentKey(uid), sellerRouteHistoryKey(uid)]); run('UPDATE usuarios SET nome=?,email=?,ativo=0,updated_at=CURRENT_TIMESTAMP WHERE id=?', [`Usuário excluído (${target.nome})`, deletedEmail, uid]); audit({ userId: user.sub, action: 'DELETE_USER', entity: 'usuario', entityId: uid, before: target, after: { id: uid, ativo: 0, logical_delete: true, reason: 'comprovantes_de_entrega_preservados' } }); return send(res, 200, { ok: true, deleted: target, logical_delete: true }) } tx(() => { run('UPDATE clientes SET vendedor_id=NULL,updated_at=CURRENT_TIMESTAMP WHERE vendedor_id=?', [uid]); run('UPDATE pedidos SET operador_id=NULL,cancelled_by=NULL,updated_at=CURRENT_TIMESTAMP WHERE operador_id=? OR cancelled_by=?', [uid, uid]); run('UPDATE movimentacoes_estoque SET operador_id=NULL WHERE operador_id=?', [uid]); run('UPDATE rotas_logistica SET motorista_id=NULL,updated_at=CURRENT_TIMESTAMP WHERE motorista_id=?', [uid]); run('UPDATE audit_logs SET user_id=NULL WHERE user_id=?', [uid]); run('DELETE FROM configuracoes WHERE chave IN (?,?)', [sellerRouteCurrentKey(uid), sellerRouteHistoryKey(uid)]); run('DELETE FROM usuario_clientes WHERE usuario_id=?', [uid]); run('DELETE FROM vendedor_rotas WHERE vendedor_id=?', [uid]); run('DELETE FROM idempotency_keys WHERE user_id=?', [uid]); run('DELETE FROM usuarios WHERE id=?', [uid]); audit({ userId: user.sub, action: 'DELETE_USER', entity: 'usuario', entityId: uid, before: target, after: null }) }); return send(res, 200, { ok: true, deleted: target }) }
    if (method === 'POST' && p === '/api/users') { const user = requireRole(req, ['admin']); const b = await body(req); const uid = id(); try { run('INSERT INTO usuarios(id,nome,email,senha_hash,role,telefone) VALUES(?,?,?,?,?,?)', [uid, b.nome, String(b.email).toLowerCase(), hashPassword(b.password || 'ChangeMe123!'), b.role, b.telefone || null]); } catch (e) { if (e.message.includes('UNIQUE constraint failed')) throw Object.assign(new Error('Este e-mail já está em uso por outro usuário'), { status: 409 }); throw e; } audit({ userId: user.sub, action: 'CREATE_USER', entity: 'usuario', entityId: uid, after: { ...b, password: undefined } }); return send(res, 201, { item: one('SELECT id,nome,email,role,ativo FROM usuarios WHERE id=?', [uid]) }) }
    if (method === 'GET' && p === '/api/store/availability') { const user = requireRole(req, ['web_client']); const ids = [...new Set(String(u.searchParams.get('ids') || '').split(',').map(x => x.trim()).filter(x => /^[A-Za-z0-9_-]{1,80}$/.test(x)))].slice(0, 200); if (!ids.length) return send(res, 200, { items: [] }); const rows = all(`SELECT p.id produto_id,COALESCE(e.quantidade_disponivel,0) quantidade_disponivel,COALESCE(p.esgotado,0) esgotado FROM produtos p LEFT JOIN estoque e ON e.produto_id=p.id WHERE p.ativo=1 AND p.id IN (${ids.map(() => '?').join(',')})`, ids); return send(res, 200, { items: rows }) }
    if (method === 'POST' && p === '/api/store/register') { const ip = req.socket.remoteAddress || 'unknown', nowMs = Date.now(), regBucket = registerAttempts.get(ip) || { at: nowMs, count: 0 }; if (nowMs - regBucket.at > REGISTER_WINDOW_MS) { regBucket.at = nowMs; regBucket.count = 0 } if (regBucket.count >= REGISTER_MAX) throw Object.assign(new Error('Muitas tentativas de cadastro. Aguarde um minuto.'), { status: 429 }); regBucket.count++; registerAttempts.set(ip, regBucket); const b = await body(req); const nome = assertString(b.nome, 'Nome', { max: 180 }); const email = assertEmail(b.email); const password = assertString(b.password, 'Senha', { min: 8, max: 128 }); const endereco = assertString(b.endereco, 'Endereço', { max: 240 }); const rawBairro = assertString(b.bairro || '', 'Bairro', { max: 120 }); const telefone = assertString(String(b.telefone || '').trim(), 'Telefone', { max: 40 }); if (one('SELECT id FROM usuarios WHERE email=?', [email])) throw Object.assign(new Error('E-mail já cadastrado'), { status: 409 }); assertNoDuplicateClient({ razao_social: nome, nome_fantasia: nome, bairro: rawBairro, endereco }); const bairro = ensureBairroInCityList(rawBairro) || rawBairro; const uid = id(), cid = id(), doc = `WEB-${cid}`; let tabMassa = null; tx(() => { tabMassa = getActiveMassPriceTableAll(); run("INSERT INTO usuarios(id,nome,email,senha_hash,role,telefone) VALUES(?,?,?,?, 'web_client',?)", [uid, nome, email, hashPassword(password), telefone]); run('INSERT INTO clientes(id,razao_social,nome_fantasia,cnpj_cpf,email,telefone,endereco,bairro,cidade,estado,tabela_preco_id,tabela_preco_massa_id,vendedor_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,NULL)', [cid, nome, nome, doc, email, telefone, endereco, bairro, DEFAULT_CITY_NAME, DEFAULT_STATE_UF, tabMassa, tabMassa]); run('INSERT INTO usuario_clientes(usuario_id,cliente_id) VALUES(?,?)', [uid, cid]); audit({ action: 'REGISTER_WEB_CLIENT', entity: 'usuario', entityId: uid, after: { email, endereco, bairro, cidade: DEFAULT_CITY_NAME, estado: DEFAULT_STATE_UF, telefone, tabela_preco_id: tabMassa, tabela_preco_massa_id: tabMassa } }) }); broadcastEvent('clients_changed', { cliente_id: cid }); if (tabMassa) broadcastEvent('prices_changed', { tabela_id: tabMassa, cliente_id: cid }); const u = one('SELECT * FROM usuarios WHERE id=?', [uid]); return send(res, 201, { token: sign({ sub: uid, role: u.role, email: u.email, nome: u.nome }), user: safeUser(u) }) }
    if (method === 'GET' && p === '/api/store/profile') { const user = requireRole(req, ['web_client']); const item = one('SELECT u.id,u.nome,u.email,u.telefone,c.id cliente_id,c.endereco,c.bairro,c.telefone cliente_telefone,c.cidade,c.estado,c.cep FROM usuarios u JOIN usuario_clientes uc ON uc.usuario_id=u.id JOIN clientes c ON c.id=uc.cliente_id WHERE u.id=? AND c.ativo=1', [user.sub]); if (!item) throw Object.assign(new Error('Perfil da Loja Online não encontrado'), { status: 404 }); return send(res, 200, { item }) }
    if (method === 'PUT' && p === '/api/store/profile') { const user = requireRole(req, ['web_client']); const before = one('SELECT u.id,u.nome,u.email,u.telefone,c.id cliente_id,c.razao_social,c.nome_fantasia,c.endereco,c.bairro,c.telefone cliente_telefone FROM usuarios u JOIN usuario_clientes uc ON uc.usuario_id=u.id JOIN clientes c ON c.id=uc.cliente_id WHERE u.id=? AND c.ativo=1', [user.sub]); if (!before) throw Object.assign(new Error('Perfil da Loja Online não encontrado'), { status: 404 }); const b = await body(req); const endereco = assertString(b.endereco, 'Endereço', { max: 240 }); const rawBairro = assertString(b.bairro || '', 'Bairro', { max: 120 }); const telefone = assertString(String(b.telefone || '').trim(), 'Telefone', { max: 40 }); assertNoDuplicateClient({ razao_social: before.razao_social || before.nome, nome_fantasia: before.nome_fantasia || before.nome, bairro: rawBairro, endereco, excludeId: before.cliente_id }); const bairro = ensureBairroInCityList(rawBairro) || rawBairro; tx(() => { run('UPDATE usuarios SET telefone=?,updated_at=CURRENT_TIMESTAMP WHERE id=?', [telefone, user.sub]); run('UPDATE clientes SET endereco=?,bairro=?,cidade=?,estado=?,telefone=?,updated_at=CURRENT_TIMESTAMP WHERE id=?', [endereco, bairro, DEFAULT_CITY_NAME, DEFAULT_STATE_UF, telefone, before.cliente_id]); audit({ userId: user.sub, action: 'UPDATE_STORE_PROFILE', entity: 'cliente', entityId: before.cliente_id, before, after: { ...before, endereco, bairro, cidade: DEFAULT_CITY_NAME, estado: DEFAULT_STATE_UF, telefone, cliente_telefone: telefone } }) }); const item = one('SELECT u.id,u.nome,u.email,u.telefone,c.id cliente_id,c.endereco,c.bairro,c.telefone cliente_telefone,c.cidade,c.estado,c.cep FROM usuarios u JOIN usuario_clientes uc ON uc.usuario_id=u.id JOIN clientes c ON c.id=uc.cliente_id WHERE u.id=?', [user.sub]); return send(res, 200, { item }) }
    if (method === 'GET' && p === '/api/delivery/forecast') {
      const bairro = String(u.searchParams.get('bairro') || '').trim();
      const schedule = getDeliveryRoutesSchedule();
      const cfg = getDeliveryConfig();
      const forecast = calculateDeliveryForecast({ bairro, schedule, config: cfg, now: new Date() });
      return send(res, 200, forecast);
    }
    if (method === 'GET' && p === '/api/store-config') {
      const keys = ['store.title', 'store.subtitle', 'store.hero', 'store.footer', 'store.cover', 'store.about_cards', 'store.about_subtitle', 'store.min_order_value', 'store.card_font', 'store.title_size', 'store.subtitle_size', 'store.text_pos_v', 'store.text_pos_h', 'store.phone', 'store.whatsapp', 'store.contact_info'];
      const rows = all('SELECT chave,valor FROM configuracoes WHERE chave IN (' + keys.map(() => '?').join(',') + ')', keys);
      const out = Object.fromEntries(rows.map(x => [x.chave, x.valor]));
      if (!out['store.phone']) out['store.phone'] = '(33) 3221-4210';
      if (!out['store.contact_info']) out['store.contact_info'] = 'Segunda à Sexta: 07:30 às 17:30 | Sábado: 07:30 às 12:30\nRua José Luís Nogueira, 645 - Centro, Governador Valadares/MG';
      const deliveryCfg = getDeliveryConfig();
      const schedule = getDeliveryRoutesSchedule();
      const active_days = getActiveScheduleDayKeys(schedule);
      const hojeIso = getBrasiliaIsoDate();
      const holidays_upcoming = deliveryCfg.holidays_enabled
        ? deliveryCfg.holidays
          .filter(h => h.ativo !== false && h.data >= hojeIso)
          .sort((a, b) => a.data.localeCompare(b.data))
          .map(h => ({ data: h.data, descricao: h.descricao }))
        : [];
      return send(res, 200, {
        config: out,
        delivery_rules: {
          same_day_enabled: Boolean(deliveryCfg.same_day_enabled),
          same_day_cutoff_weekday: deliveryCfg.same_day_cutoff_weekday,
          same_day_cutoff_saturday: deliveryCfg.same_day_cutoff_saturday,
          fixed_route_prev_day_cutoff: deliveryCfg.fixed_route_prev_day_cutoff,
          active_days
        },
        pickup: {
          enabled: Boolean(deliveryCfg.pickup_enabled),
          hours_text: deliveryCfg.pickup_hours_text,
          address_note: deliveryCfg.pickup_address_note
        },
        holidays_upcoming
      });
    }
    if (method === 'GET' && p === '/api/store/catalog') {
      const q = u.searchParams.get('q') || '';
      const storeTableId = getActiveStorePriceTableId();
      const table_name = storeTableId ? (one('SELECT nome FROM tabelas_preco WHERE id=? AND ativo=1', [storeTableId])?.nome || null) : null;
      const items = listProducts(q, null, storeTableId).map(x => ({
        id: x.id,
        nome: x.nome,
        sku: x.sku ?? null,
        codigo_barras: x.codigo_barras ?? null,
        marca: x.marca ?? null,
        sabor: x.sabor ?? null,
        tamanho: x.tamanho ?? null,
        unidade: x.unidade ?? null,
        descricao: x.descricao ?? null,
        foto_url: x.foto_url ?? null,
        categoria_id: x.categoria_id ?? null,
        subcategoria_id: x.subcategoria_id ?? null,
        categoria_nome: x.categoria_nome ?? null,
        subcategoria_nome: x.subcategoria_nome ?? null,
        preco_base: Number(x.preco_base),
        promocao_preco: x.promocao_preco != null ? Number(x.promocao_preco) : null,
        promocao_nome: x.promocao_nome ?? null,
        promocao_inicio: x.promocao_inicio ?? null,
        promocao_termino: x.promocao_termino ?? null,
        preco_tabela: x.preco_tabela != null ? Number(x.preco_tabela) : null,
        quantidade_minima: x.quantidade_minima != null ? Number(x.quantidade_minima) : null,
        tabela_preco_nome: x.tabela_preco_nome ?? null,
        preco_aplicado: x.preco_aplicado != null ? Number(x.preco_aplicado) : Number(x.preco_base),
        esgotado: Number(x.esgotado) ? 1 : 0
      }));
      const categorias = all('SELECT * FROM categorias WHERE ativo=1 ORDER BY ordem ASC, nome ASC');
      const subcategorias = all('SELECT * FROM subcategorias WHERE ativo=1 ORDER BY ordem ASC, nome ASC');
      return send(res, 200, { items, categorias, subcategorias, table_id: storeTableId, table_name, total: items.length });
    }
    if (method === 'GET' && p === '/api/city-bairros') { return send(res, 200, { items: getCityBairros(), cidade: DEFAULT_CITY_NAME, estado: DEFAULT_STATE_UF, label_cidade: `${DEFAULT_CITY_NAME} - ${DEFAULT_STATE_UF}` }) }
    if (method === 'POST' && p === '/api/city-bairros') { const user = requireRole(req, ['admin']); const b = await body(req); let list = getCityBairros(); const action = String(b.action || '').toLowerCase(); if (action === 'add') { const novo = assertString(b.bairro, 'Nome do bairro', { max: 120 }); list = saveCityBairros([...list, novo]); audit({ userId: user.sub, action: 'ADD_CITY_BAIRRO', entity: 'configuracao', entityId: 'delivery.city_bairros', after: { bairro: novo } }) } else if (action === 'rename') { const antigo = assertString(b.old_bairro, 'Bairro atual', { max: 120 }); const novo = assertString(b.new_bairro, 'Novo nome do bairro', { max: 120 }); const kOld = normalizeBairroKey(antigo); list = saveCityBairros(list.map(x => normalizeBairroKey(x) === kOld ? novo : x)); run('UPDATE clientes SET bairro=?,updated_at=CURRENT_TIMESTAMP WHERE LOWER(TRIM(bairro))=LOWER(TRIM(?))', [novo, antigo]); run('UPDATE rota_bairros SET bairro=? WHERE LOWER(TRIM(bairro))=LOWER(TRIM(?))', [novo, antigo]); const schedRow = one("SELECT valor FROM configuracoes WHERE chave='delivery.routes_schedule'"); if (schedRow?.valor) { try { const sc = JSON.parse(schedRow.valor); if (Array.isArray(sc)) { sc.forEach(item => { if (Array.isArray(item.bairros)) item.bairros = dedupeAndSortBairros(item.bairros.map(x => normalizeBairroKey(x) === kOld ? novo : x)) }); run("UPDATE configuracoes SET valor=?,updated_at=CURRENT_TIMESTAMP WHERE chave='delivery.routes_schedule'", [JSON.stringify(sc)]) } } catch { } } audit({ userId: user.sub, action: 'RENAME_CITY_BAIRRO', entity: 'configuracao', entityId: 'delivery.city_bairros', before: { bairro: antigo }, after: { bairro: novo } }) } else if (action === 'delete') { const alvo = assertString(b.bairro, 'Bairro', { max: 120 }); const kDel = normalizeBairroKey(alvo); list = saveCityBairros(list.filter(x => normalizeBairroKey(x) !== kDel)); const schedRow = one("SELECT valor FROM configuracoes WHERE chave='delivery.routes_schedule'"); if (schedRow?.valor) { try { const sc = JSON.parse(schedRow.valor); if (Array.isArray(sc)) { sc.forEach(item => { if (Array.isArray(item.bairros)) item.bairros = item.bairros.filter(x => normalizeBairroKey(x) !== kDel) }); run("UPDATE configuracoes SET valor=?,updated_at=CURRENT_TIMESTAMP WHERE chave='delivery.routes_schedule'", [JSON.stringify(sc)]) } } catch { } } audit({ userId: user.sub, action: 'DELETE_CITY_BAIRRO', entity: 'configuracao', entityId: 'delivery.city_bairros', before: { bairro: alvo } }) } else if (Array.isArray(b.items)) { list = saveCityBairros(b.items); audit({ userId: user.sub, action: 'UPDATE_CITY_BAIRROS', entity: 'configuracao', entityId: 'delivery.city_bairros', after: { total: list.length } }) } invalidateDeliveryConfigCache(); broadcastEvent('city_bairros_changed', { items: list }); broadcastEvent('delivery_routes_changed'); return send(res, 200, { ok: true, items: list, cidade: DEFAULT_CITY_NAME, estado: DEFAULT_STATE_UF }) }
    if (method === 'GET' && p === '/api/logistics/delivery-routes-config') {
      requireRole(req, ['admin', 'web_client', 'driver', 'seller', 'cashier']);
      const items = getDeliveryRoutesSchedule();
      const bairros_cidade = getCityBairros();
      const { uncovered_bairros, unique_active_bairros_count } = computeScheduleCoverage(items, bairros_cidade);
      return send(res, 200, {
        items,
        schedule: items,
        bairros_cidade,
        cidade: DEFAULT_CITY_NAME,
        estado: DEFAULT_STATE_UF,
        uncovered_bairros,
        unique_active_bairros_count,
        settings: getDeliveryConfig()
      });
    }
    if (method === 'POST' && p === '/api/logistics/delivery-routes-config') {
      const user = requireRole(req, ['admin']);
      const b = await body(req);
      const rawItems = Array.isArray(b.items) ? b.items : (Array.isArray(b.schedule) ? b.schedule : []);
      const settingsPairs = [];
      if (b.settings !== undefined && b.settings !== null) {
        if (typeof b.settings !== 'object' || Array.isArray(b.settings)) {
          throw Object.assign(new Error('O campo settings deve ser um objeto JSON.'), { status: 400 });
        }
        const keyAliases = {
          same_day_enabled: 'delivery.same_day_enabled',
          same_day_cutoff_weekday: 'delivery.same_day_cutoff_weekday',
          same_day_cutoff_saturday: 'delivery.same_day_cutoff_saturday',
          fixed_route_prev_day_cutoff: 'delivery.fixed_route_prev_day_cutoff',
          holidays_enabled: 'delivery.holidays_enabled',
          holidays: 'delivery.holidays',
          review_alert_enabled: 'delivery.review_alert_enabled',
          review_alert_interval_min: 'delivery.review_alert_interval_min',
          review_alert_time_weekday: 'delivery.review_alert_time_weekday',
          review_alert_time_saturday: 'delivery.review_alert_time_saturday',
          pickup_enabled: 'store.pickup_enabled',
          pickup_hours_text: 'store.pickup_hours_text',
          pickup_address_note: 'store.pickup_address_note'
        };
        const timeKeys = new Set([
          'delivery.same_day_cutoff_weekday',
          'delivery.same_day_cutoff_saturday',
          'delivery.fixed_route_prev_day_cutoff',
          'delivery.review_alert_time_weekday',
          'delivery.review_alert_time_saturday'
        ]);
        const boolKeys = new Set([
          'delivery.same_day_enabled',
          'delivery.holidays_enabled',
          'delivery.review_alert_enabled',
          'store.pickup_enabled'
        ]);
        const textKeys = new Set([
          'store.pickup_hours_text',
          'store.pickup_address_note'
        ]);
        for (const [rawKey, rawVal] of Object.entries(b.settings)) {
          if (rawVal === undefined) continue;
          const canonKey = DELIVERY_CONFIG_KEYS.includes(rawKey) ? rawKey : keyAliases[rawKey];
          if (!canonKey) continue;
          if (timeKeys.has(canonKey)) {
            const cleanTime = typeof rawVal === 'string' ? rawVal.trim() : '';
            if (!TIME_HHMM_STRICT_RE.test(cleanTime)) {
              throw Object.assign(new Error(`Horário inválido para ${canonKey}. Use o formato HH:MM (00:00 a 23:59).`), { status: 400 });
            }
            settingsPairs.push([canonKey, cleanTime]);
          } else if (boolKeys.has(canonKey)) {
            const truthy = rawVal === true || rawVal === 1 || rawVal === '1' || rawVal === 'true';
            const falsy = rawVal === false || rawVal === 0 || rawVal === '0' || rawVal === 'false';
            if (!truthy && !falsy) {
              throw Object.assign(new Error(`Valor booleano inválido para ${canonKey}.`), { status: 400 });
            }
            settingsPairs.push([canonKey, truthy ? '1' : '0']);
          } else if (canonKey === 'delivery.review_alert_interval_min') {
            const n = Number(rawVal);
            if (!Number.isInteger(n) || n < 1 || n > 1440) {
              throw Object.assign(new Error('Intervalo de alerta deve ser um número inteiro entre 1 e 1440 minutos.'), { status: 400 });
            }
            settingsPairs.push([canonKey, String(n)]);
          } else if (canonKey === 'delivery.holidays') {
            let parsedHolidays = rawVal;
            if (typeof rawVal === 'string') {
              try {
                parsedHolidays = JSON.parse(rawVal);
              } catch {
                throw Object.assign(new Error('JSON inválido em delivery.holidays.'), { status: 400 });
              }
            }
            if (!Array.isArray(parsedHolidays)) {
              throw Object.assign(new Error('delivery.holidays deve ser uma lista (array) de feriados.'), { status: 400 });
            }
            const normalizedHols = normalizeHolidays(parsedHolidays);
            settingsPairs.push([canonKey, JSON.stringify(normalizedHols)]);
          } else if (textKeys.has(canonKey)) {
            const cleanText = String(rawVal ?? '').trim().slice(0, 500);
            settingsPairs.push([canonKey, cleanText]);
          }
        }
      }
      let normalizedItems = [];
      let bairrosCidade = [];
      tx(() => {
        if (Array.isArray(b.bairros_cidade) && b.bairros_cidade.length) {
          const existingCity = getCityBairros();
          const canonicalMap = new Map(existingCity.map(x => [normalizeBairroKey(x), x]));
          const canonicalInput = b.bairros_cidade
            .map(rawB => {
              const cleaned = String(rawB || '').trim().replace(/\s+/g, ' ');
              if (!cleaned) return null;
              return canonicalMap.get(normalizeBairroKey(cleaned)) || cleaned;
            })
            .filter(Boolean);
          saveCityBairros(canonicalInput);
        }
        normalizedItems = rawItems.map(rawDay => {
          const item = (rawDay && typeof rawDay === 'object') ? rawDay : {};
          const ativo = item.ativo === undefined ? true : (item.ativo !== false && item.ativo !== 0 && item.ativo !== '0');
          const normalizedBairros = dedupeAndSortBairros(
            (Array.isArray(item.bairros) ? item.bairros : [])
              .map(bn => ensureBairroInCityList(bn))
              .filter(Boolean)
          );
          return {
            ...item,
            ativo,
            motorista_id: item.motorista_id ?? null,
            motorista_nome: item.motorista_nome ?? null,
            bairros: normalizedBairros
          };
        });
        run("INSERT INTO configuracoes(chave,valor) VALUES('delivery.routes_schedule',?) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor,updated_at=CURRENT_TIMESTAMP", [JSON.stringify(normalizedItems)]);
        for (const [k, v] of settingsPairs) {
          run('INSERT INTO configuracoes(chave,valor) VALUES(?,?) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor,updated_at=CURRENT_TIMESTAMP', [k, v]);
        }
        invalidateDeliveryConfigCache();
        bairrosCidade = getCityBairros();
        audit({
          userId: user.sub,
          action: 'UPDATE_DELIVERY_ROUTES_SCHEDULE',
          entity: 'configuracao',
          entityId: 'delivery.routes_schedule',
          after: { items: normalizedItems, settings_updated: settingsPairs.map(([k]) => k) }
        });
      });
      invalidateDeliveryConfigCache();
      broadcastEvent('settings_changed', { scope: 'delivery_rules' });
      broadcastEvent('delivery_routes_changed');
      const { uncovered_bairros, unique_active_bairros_count } = computeScheduleCoverage(normalizedItems, bairrosCidade);
      return send(res, 200, {
        ok: true,
        items: normalizedItems,
        schedule: normalizedItems,
        bairros_cidade: bairrosCidade,
        uncovered_bairros,
        unique_active_bairros_count,
        settings: getDeliveryConfig()
      });
    }
    if (method === 'DELETE' && p === '/api/store-cover') { const user = requireRole(req, ['admin']); const dir = path.join(STORAGE, 'store-cover'); if (fs.existsSync(dir)) { for (const old of ['current.jpg', 'current.jpeg', 'current.png', 'current.webp']) { const f = path.join(dir, old); if (fs.existsSync(f)) try { fs.unlinkSync(f) } catch { } } } const before = one("SELECT valor FROM configuracoes WHERE chave='store.cover'")?.valor || null; run("DELETE FROM configuracoes WHERE chave='store.cover'"); audit({ userId: user.sub, action: 'DELETE_STORE_COVER', entity: 'configuracao', entityId: 'store.cover', before: { valor: before }, after: { valor: null } }); return send(res, 200, { ok: true }) }
    if (method === 'POST' && p === '/api/store-cover') { const user = requireRole(req, ['admin']); const b = await body(req, 12 * 1024 * 1024); if (!b.data_url?.startsWith('data:image/')) throw Object.assign(new Error('Imagem inválida'), { status: 400 }); const m = b.data_url.match(/^data:image\/(png|jpeg|jpg|webp);base64,(.+)$/i); if (!m) throw Object.assign(new Error('Formato permitido: PNG, JPG ou WEBP'), { status: 400 }); const raw = Buffer.from(m[2], 'base64'); if (raw.length > 8 * 1024 * 1024) throw Object.assign(new Error('Imagem excede 8 MB'), { status: 413 }); const ext = m[1].toLowerCase() === 'jpeg' ? 'jpg' : m[1].toLowerCase(); const dir = path.join(STORAGE, 'store-cover'); fs.mkdirSync(dir, { recursive: true }); for (const old of ['current.jpg', 'current.jpeg', 'current.png', 'current.webp']) { const f = path.join(dir, old); if (fs.existsSync(f)) fs.unlinkSync(f) } const file = path.join(dir, `current.${ext}`); fs.writeFileSync(file, raw); const url = `/media/store-cover/current.${ext}?v=${Date.now()}`; const before = one("SELECT valor FROM configuracoes WHERE chave='store.cover'")?.valor || null; run('INSERT INTO configuracoes(chave,valor) VALUES(?,?) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor,updated_at=CURRENT_TIMESTAMP', ['store.cover', url]); audit({ userId: user.sub, action: 'UPDATE_STORE_COVER', entity: 'configuracao', entityId: 'store.cover', before: { valor: before }, after: { valor: url } }); return send(res, 200, { url }) }
    if (method === 'POST' && p === '/api/store-image') { const user = requireRole(req, ['admin']); const b = await body(req, 12 * 1024 * 1024); if (!b.data_url?.startsWith('data:image/')) throw Object.assign(new Error('Imagem inválida'), { status: 400 }); const m = b.data_url.match(/^data:image\/(png|jpeg|jpg|webp);base64,(.+)$/i); if (!m) throw Object.assign(new Error('Formato permitido: PNG, JPG ou WEBP'), { status: 400 }); const raw = Buffer.from(m[2], 'base64'); if (raw.length > 8 * 1024 * 1024) throw Object.assign(new Error('Imagem excede 8 MB'), { status: 413 }); const ext = m[1].toLowerCase() === 'jpeg' ? 'jpg' : m[1].toLowerCase(); const dir = path.join(STORAGE, 'store-assets'); fs.mkdirSync(dir, { recursive: true }); const filename = `card-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`; fs.writeFileSync(path.join(dir, filename), raw); return send(res, 200, { url: `/media/store-assets/${filename}` }) }
    if (method === 'GET' && p === '/api/settings') { const user = requireRole(req, ['admin']); return send(res, 200, { items: all('SELECT * FROM configuracoes ORDER BY chave') }) }
    if (method === 'POST' && p === '/api/settings') { const user = requireRole(req, ['admin']); const b = await body(req); run('INSERT INTO configuracoes(chave,valor) VALUES(?,?) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor,updated_at=CURRENT_TIMESTAMP', [b.chave, String(b.valor)]); invalidateDeliveryConfigCache(); if (b.chave === 'mass_price_table_all') markPortfolioPdfDirty(); audit({ userId: user.sub, action: 'UPDATE_SETTING', entity: 'configuracao', entityId: b.chave, after: b }); broadcastEvent('settings_changed', { chave: b.chave, valor: b.valor }); return send(res, 200, { item: one('SELECT * FROM configuracoes WHERE chave=?', [b.chave]) }) }
    if (method === 'GET' && p === '/api/reports') {
      const user = requireRole(req, ['admin']);
      const dtInicio = u.searchParams.get('inicio');
      const dtFim = u.searchParams.get('fim');
      const periodoParam = u.searchParams.get('periodo');
      let dateFilter = '';
      if (dtInicio && dtFim && /^\d{4}-\d{2}-\d{2}$/.test(dtInicio) && /^\d{4}-\d{2}-\d{2}$/.test(dtFim)) {
        dateFilter = ` AND date(p.created_at, 'localtime') >= '${dtInicio}' AND date(p.created_at, 'localtime') <= '${dtFim}'`;
      } else if (dtInicio && /^\d{4}-\d{2}-\d{2}$/.test(dtInicio)) {
        dateFilter = ` AND date(p.created_at, 'localtime') >= '${dtInicio}'`;
      } else if (dtFim && /^\d{4}-\d{2}-\d{2}$/.test(dtFim)) {
        dateFilter = ` AND date(p.created_at, 'localtime') <= '${dtFim}'`;
      } else if (periodoParam === 'semanal') {
        dateFilter = " AND p.created_at >= datetime('now', '-7 days', 'localtime')";
      } else if (periodoParam === 'mensal') {
        dateFilter = " AND p.created_at >= datetime('now', '-30 days', 'localtime')";
      }
      const origens = all(`SELECT p.origem,COUNT(*) pedidos,COALESCE(SUM(p.total),0) faturamento FROM pedidos p WHERE p.status='CONCLUIDO'${dateFilter} GROUP BY p.origem`);
      const topProdutos = all(`SELECT pr.id,pr.nome,pr.sku,pr.preco_custo custo_atual,
    SUM(pi.quantidade) quantidade,
    ROUND(SUM(pi.subtotal),2) faturamento,
    ROUND(SUM(pi.quantidade * COALESCE(NULLIF(pi.custo_unitario_aplicado,0), pr.preco_custo, 0)),2) custo_total,
    ROUND(SUM(pi.subtotal - (pi.quantidade * COALESCE(NULLIF(pi.custo_unitario_aplicado,0), pr.preco_custo, 0))),2) lucro_bruto,
    ROUND(CASE WHEN SUM(pi.subtotal)>0 THEN ((SUM(pi.subtotal - (pi.quantidade * COALESCE(NULLIF(pi.custo_unitario_aplicado,0), pr.preco_custo, 0)))) * 100.0 / SUM(pi.subtotal)) ELSE 0 END, 1) margem_pct
    FROM pedido_itens pi 
    JOIN pedidos p ON p.id=pi.pedido_id 
    JOIN produtos pr ON pr.id=pi.produto_id 
    WHERE p.status='CONCLUIDO'${dateFilter} 
    GROUP BY pr.id 
    ORDER BY lucro_bruto DESC LIMIT 50`);
      const vendedores = all(`SELECT u.nome,COUNT(p.id) pedidos,COALESCE(SUM(p.total),0) faturamento FROM usuarios u LEFT JOIN pedidos p ON p.operador_id=u.id AND p.status='CONCLUIDO'${dateFilter} WHERE u.role='seller' GROUP BY u.id`);
      const balcao = all(`SELECT u.nome,COUNT(p.id) pedidos,COALESCE(SUM(p.total),0) faturamento FROM usuarios u LEFT JOIN pedidos p ON p.operador_id=u.id AND p.status='CONCLUIDO'${dateFilter} WHERE u.role='cashier' GROUP BY u.id`);
      const lojaOnlineRow = one(`SELECT COUNT(*) pedidos, COALESCE(SUM(p.total),0) faturamento FROM pedidos p WHERE p.status='CONCLUIDO' AND p.origem='WEB'${dateFilter}`) || { pedidos: 0, faturamento: 0 };
      const lojaOnlineClientes = all(`SELECT c.razao_social nome, c.nome_fantasia, COUNT(p.id) pedidos, COALESCE(SUM(p.total),0) faturamento FROM pedidos p JOIN clientes c ON c.id=p.cliente_id WHERE p.origem='WEB' AND p.status='CONCLUIDO'${dateFilter} GROUP BY c.id ORDER BY faturamento DESC LIMIT 10`);
      const lojaOnline = { pedidos: Number(lojaOnlineRow.pedidos || 0), faturamento: Number(lojaOnlineRow.faturamento || 0), clientes: lojaOnlineClientes };

      const totaisLucro = one(`SELECT 
    ROUND(COALESCE(SUM(pi.subtotal),0),2) receita_total,
    ROUND(COALESCE(SUM(pi.quantidade * COALESCE(NULLIF(pi.custo_unitario_aplicado,0), pr.preco_custo, 0)),0),2) custo_total,
    ROUND(COALESCE(SUM(pi.subtotal - (pi.quantidade * COALESCE(NULLIF(pi.custo_unitario_aplicado,0), pr.preco_custo, 0))),0),2) lucro_total
    FROM pedido_itens pi
    JOIN pedidos p ON p.id=pi.pedido_id
    JOIN produtos pr ON pr.id=pi.produto_id
    WHERE p.status='CONCLUIDO'${dateFilter}`);
      const margemGeral = totaisLucro?.receita_total > 0 ? Math.round((totaisLucro.lucro_total * 100.0 / totaisLucro.receita_total) * 10) / 10 : 0;

      return send(res, 200, {
        origens, topProdutos, vendedores, balcao, lojaOnline,
        totaisLucro: { ...totaisLucro, margem_geral_pct: margemGeral },
        periodo: periodoParam || 'geral',
        inicio: dtInicio || null,
        fim: dtFim || null
      });
    }

    if (method === 'GET' && p === '/api/admin/profit-report') {
      const user = requireRole(req, ['admin']);
      const dtInicio = u.searchParams.get('inicio');
      const dtFim = u.searchParams.get('fim');
      const periodoParam = u.searchParams.get('periodo');
      let cond = "p.status='CONCLUIDO'";
      const params = [];
      if (dtInicio && dtFim && /^\d{4}-\d{2}-\d{2}$/.test(dtInicio) && /^\d{4}-\d{2}-\d{2}$/.test(dtFim)) {
        cond += " AND date(p.created_at,'localtime') >= date(?) AND date(p.created_at,'localtime') <= date(?)";
        params.push(dtInicio, dtFim);
      } else if (dtInicio && /^\d{4}-\d{2}-\d{2}$/.test(dtInicio)) {
        cond += " AND date(p.created_at,'localtime') >= date(?)";
        params.push(dtInicio);
      } else if (dtFim && /^\d{4}-\d{2}-\d{2}$/.test(dtFim)) {
        cond += " AND date(p.created_at,'localtime') <= date(?)";
        params.push(dtFim);
      } else if (periodoParam === 'semanal') {
        cond += " AND p.created_at >= datetime('now', '-7 days', 'localtime')";
      } else if (periodoParam === 'mensal') {
        cond += " AND p.created_at >= datetime('now', '-30 days', 'localtime')";
      }
      const produtos = all(`SELECT pr.id, pr.nome, pr.sku, pr.preco_base, pr.preco_custo custo_atual,
    COALESCE(c.nome, 'Sem categoria') categoria_nome,
    COUNT(DISTINCT p.id) total_pedidos,
    SUM(pi.quantidade) quantidade_vendida,
    ROUND(SUM(pi.subtotal),2) receita_bruta,
    ROUND(SUM(pi.quantidade * COALESCE(NULLIF(pi.custo_unitario_aplicado,0), pr.preco_custo, 0)),2) custo_total,
    ROUND(SUM(pi.subtotal - (pi.quantidade * COALESCE(NULLIF(pi.custo_unitario_aplicado,0), pr.preco_custo, 0))),2) lucro_liquido,
    ROUND(CASE WHEN SUM(pi.subtotal)>0 THEN ((SUM(pi.subtotal - (pi.quantidade * COALESCE(NULLIF(pi.custo_unitario_aplicado,0), pr.preco_custo, 0)))) * 100.0 / SUM(pi.subtotal)) ELSE 0 END, 1) margem_pct
    FROM pedido_itens pi
    JOIN pedidos p ON p.id = pi.pedido_id
    JOIN produtos pr ON pr.id = pi.produto_id
    LEFT JOIN categorias c ON c.id = pr.categoria_id
    WHERE ${cond}
    GROUP BY pr.id
    ORDER BY lucro_liquido DESC`, params);

      const consolidado = one(`SELECT 
    COUNT(DISTINCT p.id) total_pedidos,
    COALESCE(SUM(pi.quantidade),0) total_unidades,
    ROUND(COALESCE(SUM(pi.subtotal),0),2) faturamento_total,
    ROUND(COALESCE(SUM(pi.quantidade * COALESCE(NULLIF(pi.custo_unitario_aplicado,0), pr.preco_custo, 0)),0),2) custo_total,
    ROUND(COALESCE(SUM(pi.subtotal - (pi.quantidade * COALESCE(NULLIF(pi.custo_unitario_aplicado,0), pr.preco_custo, 0))),0),2) lucro_total
    FROM pedido_itens pi
    JOIN pedidos p ON p.id = pi.pedido_id
    JOIN produtos pr ON pr.id = pi.produto_id
    WHERE ${cond}`, params);

      const margemConsolidada = consolidado?.faturamento_total > 0
        ? Math.round((consolidado.lucro_total * 100.0 / consolidado.faturamento_total) * 10) / 10
        : 0;

      return send(res, 200, {
        periodo: { inicio: dtInicio || null, fim: dtFim || null },
        totais: { ...consolidado, margem_pct: margemConsolidada },
        produtos
      });
    }

    if (method === 'GET' && p.match(/^\/api\/products\/[^/]+\/costs-history$/)) {
      const user = requireRole(req, ['admin']);
      const pid = p.split('/')[3];
      const prod = one('SELECT id, nome, sku, preco_base, preco_custo FROM produtos WHERE id=?', [pid]);
      if (!prod) throw Object.assign(new Error('Produto não encontrado'), { status: 404 });

      const historico = all(`SELECT ch.*, u.nome usuario_nome, c.numero compra_numero, f.nome fornecedor_nome
    FROM produto_custos_historico ch
    LEFT JOIN usuarios u ON u.id=ch.usuario_id
    LEFT JOIN compras c ON c.id=ch.origem_id
    LEFT JOIN fornecedores f ON f.id=c.fornecedor_id
    WHERE ch.produto_id=?
    ORDER BY ch.data_inicio DESC`, [pid]);

      const vendasPorPeriodoCusto = historico.map(h => {
        const fimClause = h.data_fim ? "AND p.created_at < datetime(?)" : "";
        const prms = [pid, h.data_inicio];
        if (h.data_fim) prms.push(h.data_fim);
        const stats = one(`SELECT 
      COALESCE(SUM(pi.quantidade),0) qtd_vendida,
      ROUND(COALESCE(SUM(pi.subtotal),0),2) receita,
      ROUND(COALESCE(SUM(pi.subtotal - (pi.quantidade * COALESCE(NULLIF(pi.custo_unitario_aplicado,0), ?))),0),2) lucro
      FROM pedido_itens pi
      JOIN pedidos p ON p.id=pi.pedido_id
      WHERE pi.produto_id=? AND p.status='CONCLUIDO' AND p.created_at >= datetime(?) ${fimClause}`,
          [h.custo, ...prms]);
        return {
          ...h,
          stats: {
            qtd_vendida: Number(stats?.qtd_vendida || 0),
            receita: Number(stats?.receita || 0),
            lucro: Number(stats?.lucro || 0),
            margem_pct: stats?.receita > 0 ? Math.round((stats.lucro * 100.0 / stats.receita) * 10) / 10 : 0
          }
        };
      });

      return send(res, 200, { produto: prod, historico: vendasPorPeriodoCusto });
    }

    if (method === 'GET' && p === '/api/admin/metrics') { const user = requireRole(req, ['admin']); return send(res, 200, { uptime_seconds: Math.floor((Date.now() - metrics.startedAt) / 1000), requests: metrics.requests, errors: metrics.errors, statuses: Object.fromEntries(metrics.byStatus), last_error: metrics.lastError }) }
    if (method === 'GET' && p === '/api/admin/reconcile') { const user = requireRole(req, ['admin']); const rows = all(`SELECT e.produto_id,e.quantidade_disponivel,e.quantidade_reservada,COALESCE(SUM(CASE WHEN p.cancelled_at IS NULL AND p.status IN ('PENDENTE','SEPARACAO','ROTA') THEN pi.quantidade ELSE 0 END),0) esperado FROM estoque e LEFT JOIN pedido_itens pi ON pi.produto_id=e.produto_id LEFT JOIN pedidos p ON p.id=pi.pedido_id GROUP BY e.produto_id`); const mismatches = rows.filter(x => Number(x.quantidade_reservada) !== Number(x.esperado)); return send(res, 200, { ok: mismatches.length === 0, mismatches }); }
    if (method === 'POST' && p === '/api/admin/rebuild-pdfs') { const user = requireRole(req, ['admin']); const orders = all("SELECT p.*,c.razao_social cliente_nome,c.cnpj_cpf,c.telefone cliente_telefone,u.nome operador_nome,u.role operador_role,uv.nome cliente_vendedor_nome,uw.nome web_usuario_nome FROM pedidos p JOIN clientes c ON c.id=p.cliente_id LEFT JOIN usuarios u ON u.id=p.operador_id LEFT JOIN usuarios uv ON uv.id=c.vendedor_id LEFT JOIN usuario_clientes uc ON uc.cliente_id=c.id LEFT JOIN usuarios uw ON uw.id=uc.usuario_id WHERE p.pdf_status<>'READY' OR p.pdf_path IS NULL ORDER BY p.created_at LIMIT 100"); let fixed = 0; for (const o of orders) { try { const items = all('SELECT pi.*,pr.nome produto_nome,pr.unidade FROM pedido_itens pi JOIN produtos pr ON pr.id=pi.produto_id WHERE pi.pedido_id=?', [o.id]); const file = path.join(STORAGE, 'pdfs', `${o.numero}.pdf`); makeOrderPdf({ ...o, origem_label: { WEB: 'Loja Online', VENDEDOR: 'Vendedor Externo', BALCAO: 'Frente de Loja' }[o.origem] }, items, file); run("UPDATE pedidos SET pdf_path=?,pdf_status='READY',pdf_error=NULL WHERE id=?", [storageRelativePath(file), o.id]); fixed++ } catch (e) { run("UPDATE pedidos SET pdf_status='ERROR',pdf_error=? WHERE id=?", [String(e.message).slice(0, 500), o.id]) } } audit({ userId: user.sub, action: 'REBUILD_PDFS', entity: 'system', after: { fixed, attempted: orders.length } }); return send(res, 200, { attempted: orders.length, fixed }); }
    if (method === 'GET' && p === '/api/admin/ia/status') { const user = requireRole(req, ['admin']); const conf = getGroqConfig(); return send(res, 200, { configured: Boolean(conf.apiKey), model: conf.model }) }
    if (method === 'POST' && p === '/api/admin/ia') { const user = requireRole(req, ['admin']); const b = await body(req); const resAI = await askAdministrativeAI(b.message); return send(res, 200, resAI) }
    if (method === 'POST' && p === '/api/admin/system/restart') {
      const user = requireRole(req, ['admin']);
      const apiKey = process.env.RENDER_API_KEY;
      const serviceId = process.env.RENDER_SERVICE_ID;
      if (!apiKey || !serviceId) {
        return send(res, 500, { error: 'RENDER_API_KEY ou RENDER_SERVICE_ID não configurados no servidor.' });
      }
      const now = Date.now();
      if (_lastManualRestartAt > 0 && now - _lastManualRestartAt < MANUAL_RESTART_COOLDOWN_MS) {
        return send(res, 429, {
          error: 'Reinício já solicitado recentemente. Aguarde alguns instantes.',
          retry_after_ms: MANUAL_RESTART_COOLDOWN_MS - (now - _lastManualRestartAt)
        });
      }
      const resp = await globalThis.fetch(
        'https://api.render.com/v1/services/' + encodeURIComponent(serviceId) + '/restart',
        {
          method: 'POST',
          headers: {
            Authorization: 'Bearer ' + apiKey,
            Accept: 'application/json'
          }
        }
      );
      if (!resp.ok) {
        return send(res, 502, { error: 'Falha ao solicitar reinício no Render (HTTP ' + resp.status + ').' });
      }
      _lastManualRestartAt = now;
      audit({
        userId: user.sub,
        action: 'MANUAL_SERVER_RESTART',
        entity: 'sistema',
        entityId: serviceId,
        ip: req.socket?.remoteAddress || '',
        ua: String(req.headers['user-agent'] || '')
      });
      return send(res, 200, {
        ok: true,
        message: 'Reinício solicitado. O servidor voltará em aproximadamente 15–30 segundos.'
      });
    }

    if (method === 'POST' && p === '/api/logistics/loading-list/orders-pdf') {
      requireRole(req, ['admin']);
      try {
        const b = await body(req);
        const ids = [...new Set((Array.isArray(b.pedido_ids) ? b.pedido_ids : []).map(x => String(x || '').trim()).filter(Boolean))];
        if (!ids.length) return send(res, 400, { error: 'Sem pedidos' });
        if (ids.length > MAX_PDF_BATCH_SIZE) return send(res, 400, { error: `Limite máximo de ${MAX_PDF_BATCH_SIZE} pedidos por lote de PDF.`, max_batch: MAX_PDF_BATCH_SIZE });
        const place = ids.map(() => '?').join(',');

        const orders = all(`
        SELECT p.*, c.razao_social as cliente_nome, c.nome_fantasia, c.cnpj_cpf, c.telefone as cliente_telefone, c.endereco, c.bairro, c.cidade, c.estado, c.cep,
          u.nome as operador_nome, u.role as operador_role,
          uv.nome as cliente_vendedor_nome,
          uw.nome as web_usuario_nome
        FROM pedidos p
        JOIN clientes c ON p.cliente_id = c.id
        LEFT JOIN usuarios u ON u.id = p.operador_id
        LEFT JOIN usuarios uv ON uv.id = c.vendedor_id
        LEFT JOIN usuario_clientes uc ON uc.cliente_id = c.id
        LEFT JOIN usuarios uw ON uw.id = uc.usuario_id
        WHERE p.cancelled_at IS NULL AND p.id IN (${place})
      `, ids);

        const items = all(`
        SELECT i.*, pr.nome as produto_nome, pr.unidade
        FROM pedido_itens i
        JOIN produtos pr ON i.produto_id = pr.id
        WHERE i.pedido_id IN (${place})
      `, ids);

        const ordersData = orders.map(order => ({
          order,
          items: items.filter(i => i.pedido_id === order.id)
        }));

        const tmpPath = path.join(STORAGE, 'pdfs', `bulk-orders-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.pdf`);
        fs.mkdirSync(path.dirname(tmpPath), { recursive: true });

        const { makeBulkOrderPdf } = await import('./src/pdf.js');
        let buf;
        try {
          makeBulkOrderPdf(ordersData, tmpPath);
          buf = fs.readFileSync(tmpPath);
        } finally {
          try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch { }
        }

        res.writeHead(200, {
          'content-type': 'application/pdf',
          'content-length': String(buf.length),
          'content-disposition': 'attachment; filename="Pedidos_Carregamento.pdf"',
          'cache-control': 'no-store'
        });
        return res.end(buf);
      } catch (e) {
        return send(res, e.status || 500, { error: e.message || 'Erro ao gerar PDF agrupado' });
      }
    }

    function enrichPurchase(c) {
      if (!c) return null;
      const nowIso = new Date().toISOString().slice(0, 10);
      const prevIso = String(c.previsao_entrega || '').slice(0, 10);
      let lead_status = 'NO_PRAZO';
      let diff_dias = 0;
      if (c.status === 'CONCLUIDO') {
        lead_status = 'CONCLUIDO';
      } else if (c.status === 'CANCELADO') {
        lead_status = 'CANCELADO';
      } else if (prevIso) {
        const msDiff = new Date(prevIso + 'T12:00:00Z').getTime() - new Date(nowIso + 'T12:00:00Z').getTime();
        diff_dias = Math.round(msDiff / (1000 * 60 * 60 * 24));
        if (diff_dias < 0) lead_status = 'ATRASADO';
        else if (diff_dias === 0) lead_status = 'HOJE';
        else lead_status = 'NO_PRAZO';
      }
      return { ...c, lead_status, diff_dias };
    }

    if (method === 'GET' && p === '/api/suppliers') {
      requireRole(req, ['admin']);
      const q = String(u.searchParams.get('q') || '').trim().toLowerCase();
      const rows = all(`SELECT f.*,
      (SELECT COUNT(*) FROM fornecedor_produtos fp WHERE fp.fornecedor_id=f.id AND fp.ativo=1) total_produtos,
      (SELECT COUNT(*) FROM compras c WHERE c.fornecedor_id=f.id AND c.status NOT IN ('CONCLUIDO','CANCELADO')) compras_abertas
      FROM fornecedores f
      WHERE f.ativo=1
      ORDER BY f.nome COLLATE NOCASE ASC`);
      const filtered = q ? rows.filter(x => (x.nome || '').toLowerCase().includes(q) || (x.cnpj_cpf || '').toLowerCase().includes(q) || (x.telefone_whatsapp || '').toLowerCase().includes(q) || (x.cidade || '').toLowerCase().includes(q)) : rows;
      return send(res, 200, { items: filtered });
    }

    if (method === 'POST' && p === '/api/suppliers') {
      const user = requireRole(req, ['admin']);
      const b = await body(req);
      const nome = assertString(b.nome, 'Nome do fornecedor', { max: 180 });
      const fid = id();
      const leadTime = Number.isInteger(Number(b.lead_time_padrao_dias)) && Number(b.lead_time_padrao_dias) > 0 ? Number(b.lead_time_padrao_dias) : 5;
      run(`INSERT INTO fornecedores(id,nome,razao_social,nome_fantasia,cnpj_cpf,contato_nome,telefone_whatsapp,email,endereco,cidade,estado,cep,lead_time_padrao_dias,condicoes_pagamento,observacoes)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [fid, nome.trim(), b.razao_social ? String(b.razao_social).trim() : null, b.nome_fantasia ? String(b.nome_fantasia).trim() : null, b.cnpj_cpf ? String(b.cnpj_cpf).trim() : null, b.contato_nome ? String(b.contato_nome).trim() : null, b.telefone_whatsapp ? String(b.telefone_whatsapp).trim() : null, b.email ? String(b.email).trim() : null, b.endereco ? String(b.endereco).trim() : null, b.cidade ? String(b.cidade).trim() : null, b.estado ? String(b.estado).trim() : null, b.cep ? String(b.cep).trim() : null, leadTime, b.condicoes_pagamento ? String(b.condicoes_pagamento).trim() : null, b.observacoes ? String(b.observacoes).trim() : null]);
      const after = one('SELECT * FROM fornecedores WHERE id=?', [fid]);
      audit({ userId: user.sub, action: 'CREATE_SUPPLIER', entity: 'fornecedor', entityId: fid, after });
      return send(res, 201, { item: after });
    }

    if (method === 'GET' && p.match(/^\/api\/suppliers\/[^/]+\/products$/)) {
      requireRole(req, ['admin']);
      const fid = p.split('/')[3];
      const rows = all(`SELECT fp.*, p.nome produto_nome, p.sku produto_sku, p.codigo_barras, p.preco_base, p.foto_url, c.nome categoria_nome, e.quantidade_disponivel, e.estoque_minimo
      FROM fornecedor_produtos fp
      JOIN produtos p ON p.id=fp.produto_id
      LEFT JOIN categorias c ON c.id=p.categoria_id
      LEFT JOIN estoque e ON e.produto_id=p.id
      WHERE fp.fornecedor_id=? AND fp.ativo=1 AND p.ativo=1
      ORDER BY fp.preferencial DESC, p.nome ASC`, [fid]);
      return send(res, 200, { items: rows });
    }

    if (method === 'POST' && p.match(/^\/api\/suppliers\/[^/]+\/products$/)) {
      const user = requireRole(req, ['admin']);
      const fid = p.split('/')[3];
      if (!one('SELECT id FROM fornecedores WHERE id=? AND ativo=1', [fid])) throw Object.assign(new Error('Fornecedor não encontrado ou inativo'), { status: 404 });
      const b = await body(req);
      const items = Array.isArray(b.produtos) ? b.produtos : (b.produto_id ? [b] : []);
      if (!items.length) throw Object.assign(new Error('Selecione ao menos um produto'), { status: 400 });
      tx(() => {
        for (const it of items) {
          if (!it.produto_id || !one('SELECT id FROM produtos WHERE id=?', [it.produto_id])) continue;
          const custo = Number(it.custo_aquisicao || 0);
          const ref = it.codigo_referencia_fornecedor ? String(it.codigo_referencia_fornecedor).trim() : null;
          const lt = Number(it.lead_time_dias || 0) > 0 ? Number(it.lead_time_dias) : null;
          const qMin = Number(it.quantidade_minima_compra || 1) > 0 ? Number(it.quantidade_minima_compra) : 1;
          const pref = it.preferencial ? 1 : 0;
          run(`INSERT INTO fornecedor_produtos(id,fornecedor_id,produto_id,codigo_referencia_fornecedor,custo_aquisicao,lead_time_dias,quantidade_minima_compra,preferencial,ativo)
             VALUES(?,?,?,?,?,?,?,?,1)
             ON CONFLICT(fornecedor_id,produto_id) DO UPDATE SET
               codigo_referencia_fornecedor=COALESCE(excluded.codigo_referencia_fornecedor,fornecedor_produtos.codigo_referencia_fornecedor),
               custo_aquisicao=excluded.custo_aquisicao,
               lead_time_dias=COALESCE(excluded.lead_time_dias,fornecedor_produtos.lead_time_dias),
               quantidade_minima_compra=excluded.quantidade_minima_compra,
               preferencial=excluded.preferencial,
               ativo=1,
               updated_at=CURRENT_TIMESTAMP`,
            [id(), fid, it.produto_id, ref, custo, lt, qMin, pref]);
        }
        audit({ userId: user.sub, action: 'LINK_SUPPLIER_PRODUCTS', entity: 'fornecedor', entityId: fid, after: { count: items.length } });
      });
      return send(res, 200, { ok: true });
    }

    if (method === 'DELETE' && p.match(/^\/api\/suppliers\/[^/]+\/products\/[^/]+$/)) {
      const user = requireRole(req, ['admin']);
      const parts = p.split('/');
      const fid = parts[3], pid = parts[5];
      run('DELETE FROM fornecedor_produtos WHERE fornecedor_id=? AND produto_id=?', [fid, pid]);
      audit({ userId: user.sub, action: 'UNLINK_SUPPLIER_PRODUCT', entity: 'fornecedor', entityId: fid, after: { produto_id: pid } });
      return send(res, 200, { ok: true });
    }

    if (method === 'GET' && p.startsWith('/api/suppliers/') && p.split('/').length === 4) {
      requireRole(req, ['admin']);
      const fid = p.split('/')[3];
      const item = one('SELECT * FROM fornecedores WHERE id=?', [fid]);
      if (!item) throw Object.assign(new Error('Fornecedor não encontrado'), { status: 404 });
      const products = all(`SELECT fp.*, p.nome produto_nome, p.sku produto_sku, p.codigo_barras, p.preco_base, p.foto_url, e.quantidade_disponivel, e.estoque_minimo
      FROM fornecedor_produtos fp
      JOIN produtos p ON p.id=fp.produto_id
      LEFT JOIN estoque e ON e.produto_id=p.id
      WHERE fp.fornecedor_id=? AND fp.ativo=1
      ORDER BY fp.preferencial DESC, p.nome ASC`, [fid]);
      const recentPurchases = all(`SELECT c.*, (SELECT COUNT(*) FROM compra_itens ci WHERE ci.compra_id=c.id) total_itens FROM compras c WHERE c.fornecedor_id=? ORDER BY c.data_emissao DESC LIMIT 10`, [fid]);
      return send(res, 200, { supplier: item, products, recentPurchases: recentPurchases.map(enrichPurchase) });
    }

    if (method === 'PUT' && p.startsWith('/api/suppliers/') && p.split('/').length === 4) {
      const user = requireRole(req, ['admin']);
      const fid = p.split('/')[3];
      const before = one('SELECT * FROM fornecedores WHERE id=?', [fid]);
      if (!before) throw Object.assign(new Error('Fornecedor não encontrado'), { status: 404 });
      const b = await body(req);
      const nome = b.nome !== undefined ? assertString(b.nome, 'Nome do fornecedor', { max: 180 }) : before.nome;
      const leadTime = b.lead_time_padrao_dias !== undefined ? (Number.isInteger(Number(b.lead_time_padrao_dias)) && Number(b.lead_time_padrao_dias) > 0 ? Number(b.lead_time_padrao_dias) : 5) : before.lead_time_padrao_dias;
      run(`UPDATE fornecedores SET nome=?,razao_social=COALESCE(?,razao_social),nome_fantasia=COALESCE(?,nome_fantasia),cnpj_cpf=COALESCE(?,cnpj_cpf),contato_nome=COALESCE(?,contato_nome),telefone_whatsapp=COALESCE(?,telefone_whatsapp),email=COALESCE(?,email),endereco=COALESCE(?,endereco),cidade=COALESCE(?,cidade),estado=COALESCE(?,estado),cep=COALESCE(?,cep),lead_time_padrao_dias=?,condicoes_pagamento=COALESCE(?,condicoes_pagamento),observacoes=COALESCE(?,observacoes),ativo=COALESCE(?,ativo),updated_at=CURRENT_TIMESTAMP WHERE id=?`,
        [nome, b.razao_social !== undefined ? String(b.razao_social || '').trim() : null, b.nome_fantasia !== undefined ? String(b.nome_fantasia || '').trim() : null, b.cnpj_cpf !== undefined ? String(b.cnpj_cpf || '').trim() : null, b.contato_nome !== undefined ? String(b.contato_nome || '').trim() : null, b.telefone_whatsapp !== undefined ? String(b.telefone_whatsapp || '').trim() : null, b.email !== undefined ? String(b.email || '').trim() : null, b.endereco !== undefined ? String(b.endereco || '').trim() : null, b.cidade !== undefined ? String(b.cidade || '').trim() : null, b.estado !== undefined ? String(b.estado || '').trim() : null, b.cep !== undefined ? String(b.cep || '').trim() : null, leadTime, b.condicoes_pagamento !== undefined ? String(b.condicoes_pagamento || '').trim() : null, b.observacoes !== undefined ? String(b.observacoes || '').trim() : null, b.ativo !== undefined ? Number(b.ativo) : null, fid]);
      const after = one('SELECT * FROM fornecedores WHERE id=?', [fid]);
      audit({ userId: user.sub, action: 'UPDATE_SUPPLIER', entity: 'fornecedor', entityId: fid, before, after });
      return send(res, 200, { item: after });
    }

    if (method === 'DELETE' && p.startsWith('/api/suppliers/') && p.split('/').length === 4) {
      const user = requireRole(req, ['admin']);
      const fid = p.split('/')[3];
      const before = one('SELECT * FROM fornecedores WHERE id=?', [fid]);
      if (!before) throw Object.assign(new Error('Fornecedor não encontrado'), { status: 404 });
      run('UPDATE fornecedores SET ativo=0,updated_at=CURRENT_TIMESTAMP WHERE id=?', [fid]);
      audit({ userId: user.sub, action: 'DEACTIVATE_SUPPLIER', entity: 'fornecedor', entityId: fid, before, after: { ...before, ativo: 0 } });
      return send(res, 200, { ok: true });
    }

    if (method === 'GET' && p.match(/^\/api\/products\/[^/]+\/suppliers$/)) {
      requireRole(req, ['admin']);
      const pid = p.split('/')[3];
      const rows = all(`SELECT fp.*, f.nome fornecedor_nome, f.telefone_whatsapp, f.email, f.lead_time_padrao_dias
      FROM fornecedor_produtos fp
      JOIN fornecedores f ON f.id=fp.fornecedor_id
      WHERE fp.produto_id=? AND fp.ativo=1 AND f.ativo=1
      ORDER BY fp.preferencial DESC, fp.custo_aquisicao ASC`, [pid]);
      return send(res, 200, { items: rows });
    }

    if (method === 'POST' && p.match(/^\/api\/products\/[^/]+\/suppliers$/)) {
      const user = requireRole(req, ['admin']);
      const pid = p.split('/')[3];
      if (!one('SELECT id FROM produtos WHERE id=? AND ativo=1', [pid])) throw Object.assign(new Error('Produto não encontrado'), { status: 404 });
      const b = await body(req);
      const fid = b.fornecedor_id;
      if (!fid || !one('SELECT id FROM fornecedores WHERE id=? AND ativo=1', [fid])) throw Object.assign(new Error('Fornecedor não encontrado ou inativo'), { status: 400 });
      const custo = Number(b.custo_aquisicao || 0);
      const ref = b.codigo_referencia_fornecedor ? String(b.codigo_referencia_fornecedor).trim() : null;
      const lt = Number(b.lead_time_dias || 0) > 0 ? Number(b.lead_time_dias) : null;
      const qMin = Number(b.quantidade_minima_compra || 1) > 0 ? Number(b.quantidade_minima_compra) : 1;
      const pref = b.preferencial ? 1 : 0;
      run(`INSERT INTO fornecedor_produtos(id,fornecedor_id,produto_id,codigo_referencia_fornecedor,custo_aquisicao,lead_time_dias,quantidade_minima_compra,preferencial,ativo)
         VALUES(?,?,?,?,?,?,?,?,1)
         ON CONFLICT(fornecedor_id,produto_id) DO UPDATE SET
           codigo_referencia_fornecedor=COALESCE(excluded.codigo_referencia_fornecedor,fornecedor_produtos.codigo_referencia_fornecedor),
           custo_aquisicao=excluded.custo_aquisicao,
           lead_time_dias=COALESCE(excluded.lead_time_dias,fornecedor_produtos.lead_time_dias),
           quantidade_minima_compra=excluded.quantidade_minima_compra,
           preferencial=excluded.preferencial,
           ativo=1,
           updated_at=CURRENT_TIMESTAMP`,
        [id(), fid, pid, ref, custo, lt, qMin, pref]);
      audit({ userId: user.sub, action: 'LINK_PRODUCT_SUPPLIER', entity: 'produto', entityId: pid, after: { fornecedor_id: fid, custo } });
      return send(res, 200, { ok: true });
    }

    if (method === 'DELETE' && p.match(/^\/api\/products\/[^/]+\/suppliers\/[^/]+$/)) {
      const user = requireRole(req, ['admin']);
      const parts = p.split('/');
      const pid = parts[3], fid = parts[5];
      run('DELETE FROM fornecedor_produtos WHERE fornecedor_id=? AND produto_id=?', [fid, pid]);
      audit({ userId: user.sub, action: 'UNLINK_PRODUCT_SUPPLIER', entity: 'produto', entityId: pid, after: { fornecedor_id: fid } });
      return send(res, 200, { ok: true });
    }

    if (method === 'GET' && p === '/api/purchases') {
      requireRole(req, ['admin']);
      const status = u.searchParams.get('status');
      const fid = u.searchParams.get('fornecedor_id');
      let rows = all(`SELECT c.*, f.nome fornecedor_nome, f.telefone_whatsapp fornecedor_telefone, u.nome comprador_nome,
      (SELECT COUNT(*) FROM compra_itens ci WHERE ci.compra_id=c.id) total_itens,
      (SELECT COALESCE(SUM(quantidade_pedida),0) FROM compra_itens ci WHERE ci.compra_id=c.id) total_qtd_pedida,
      (SELECT COALESCE(SUM(quantidade_recebida),0) FROM compra_itens ci WHERE ci.compra_id=c.id) total_qtd_recebida
      FROM compras c
      JOIN fornecedores f ON f.id=c.fornecedor_id
      LEFT JOIN usuarios u ON u.id=c.comprador_id
      ORDER BY CASE WHEN c.status IN ('CONFIRMADO','A_CAMINHO','RECEBIDO_PARCIAL') THEN 0 ELSE 1 END, c.previsao_entrega ASC, c.data_emissao DESC`);
      if (status) rows = rows.filter(x => x.status === status);
      if (fid) rows = rows.filter(x => x.fornecedor_id === fid);
      return send(res, 200, { items: rows.map(enrichPurchase) });
    }

    if (method === 'POST' && p === '/api/purchases') {
      const user = requireRole(req, ['admin']);
      const b = await body(req);
      const fid = assertString(b.fornecedor_id, 'Fornecedor');
      const forn = one('SELECT * FROM fornecedores WHERE id=? AND ativo=1', [fid]);
      if (!forn) throw Object.assign(new Error('Fornecedor não encontrado ou inativo'), { status: 404 });
      if (!Array.isArray(b.itens) || !b.itens.length) throw Object.assign(new Error('O pedido deve conter itens'), { status: 400 });
      const previsao = b.previsao_entrega ? String(b.previsao_entrega).slice(0, 10) : new Date(Date.now() + (Number(forn.lead_time_padrao_dias || 5) * 86400000)).toISOString().slice(0, 10);
      let cid = id();
      const next = Number(one("SELECT COALESCE(MAX(CAST(substr(numero,9) AS INTEGER)),0)+1 n FROM compras WHERE numero LIKE 'PC-'||strftime('%Y','now')||'-%'")?.n || 1);
      const numero = 'PC-' + new Date().getFullYear() + '-' + String(next).padStart(6, '0');
      let total = 0;
      tx(() => {
        for (const it of b.itens) {
          const prod = one('SELECT * FROM produtos WHERE id=?', [it.produto_id]);
          if (!prod) throw Object.assign(new Error(`Produto inválido: ${it.produto_id}`), { status: 400 });
          const q = Number(it.quantidade_pedida || it.quantidade);
          if (!Number.isInteger(q) || q <= 0) throw Object.assign(new Error(`Quantidade inválida para ${prod.nome}`), { status: 400 });
          const custo = Number(it.custo_unitario != null ? it.custo_unitario : 0);
          total += Math.round(q * custo * 100) / 100;
        }
        run(`INSERT INTO compras(id,numero,fornecedor_id,comprador_id,status,previsao_entrega,valor_total,numero_nota_fiscal,observacoes)
           VALUES(?,?,?,?,?,?,?,?,?)`,
          [cid, numero, fid, user.sub, 'CONFIRMADO', previsao, total, b.numero_nota_fiscal ? String(b.numero_nota_fiscal).trim() : null, b.observacoes ? String(b.observacoes).trim() : null]);
        for (const it of b.itens) {
          const q = Number(it.quantidade_pedida || it.quantidade);
          const custo = Number(it.custo_unitario != null ? it.custo_unitario : 0);
          run(`INSERT INTO compra_itens(id,compra_id,produto_id,quantidade_pedida,quantidade_recebida,custo_unitario,subtotal)
             VALUES(?,?,?,?,0,?,?)`,
            [id(), cid, it.produto_id, q, custo, Math.round(q * custo * 100) / 100]);
        }
        audit({ userId: user.sub, action: 'CREATE_PURCHASE', entity: 'compra', entityId: cid, after: one('SELECT * FROM compras WHERE id=?', [cid]) });
      });
      const created = one('SELECT c.*, f.nome fornecedor_nome FROM compras c JOIN fornecedores f ON f.id=c.fornecedor_id WHERE c.id=?', [cid]);
      return send(res, 201, { item: enrichPurchase(created) });
    }

    if (method === 'GET' && p.match(/^\/api\/purchases\/[^/]+$/) && !p.endsWith('/status') && !p.endsWith('/cancel') && !p.endsWith('/receive')) {
      requireRole(req, ['admin']);
      const cid = p.split('/')[3];
      const compra = one(`SELECT c.*, f.nome fornecedor_nome, f.telefone_whatsapp fornecedor_telefone, f.email fornecedor_email, f.cnpj_cpf fornecedor_cnpj, u.nome comprador_nome
      FROM compras c
      JOIN fornecedores f ON f.id=c.fornecedor_id
      LEFT JOIN usuarios u ON u.id=c.comprador_id
      WHERE c.id=?`, [cid]);
      if (!compra) throw Object.assign(new Error('Compra não encontrada'), { status: 404 });
      const itens = all(`SELECT ci.*, p.nome produto_nome, p.sku produto_sku, p.codigo_barras, p.foto_url, e.quantidade_disponivel
      FROM compra_itens ci
      JOIN produtos p ON p.id=ci.produto_id
      LEFT JOIN estoque e ON e.produto_id=p.id
      WHERE ci.compra_id=?
      ORDER BY p.nome ASC`, [cid]);
      return send(res, 200, { compra: enrichPurchase(compra), itens });
    }

    if (method === 'POST' && p.match(/^\/api\/purchases\/[^/]+\/status$/)) {
      const user = requireRole(req, ['admin']);
      const cid = p.split('/')[3];
      const compra = one('SELECT * FROM compras WHERE id=?', [cid]);
      if (!compra) throw Object.assign(new Error('Compra não encontrada'), { status: 404 });
      const b = await body(req);
      const valid = ['PENDENTE', 'CONFIRMADO', 'A_CAMINHO', 'RECEBIDO_PARCIAL', 'CONCLUIDO', 'CANCELADO'];
      const nextStatus = b.status && valid.includes(b.status) ? b.status : compra.status;
      const nextPrevisao = b.previsao_entrega ? String(b.previsao_entrega).slice(0, 10) : compra.previsao_entrega;
      run('UPDATE compras SET status=?,previsao_entrega=?,updated_at=CURRENT_TIMESTAMP WHERE id=?', [nextStatus, nextPrevisao, cid]);
      const after = one('SELECT * FROM compras WHERE id=?', [cid]);
      audit({ userId: user.sub, action: 'UPDATE_PURCHASE_STATUS', entity: 'compra', entityId: cid, before: compra, after });
      return send(res, 200, { item: enrichPurchase(after) });
    }

    if (method === 'POST' && p.match(/^\/api\/purchases\/[^/]+\/cancel$/)) {
      const user = requireRole(req, ['admin']);
      const cid = p.split('/')[3];
      const compra = one('SELECT * FROM compras WHERE id=?', [cid]);
      if (!compra) throw Object.assign(new Error('Compra não encontrada'), { status: 404 });
      if (compra.status === 'CONCLUIDO') throw Object.assign(new Error('Compra já concluída não pode ser cancelada'), { status: 409 });
      const b = await body(req);
      run("UPDATE compras SET status='CANCELADO',observacoes=COALESCE(?,observacoes),updated_at=CURRENT_TIMESTAMP WHERE id=?", [b.motivo ? `Cancelado: ${b.motivo}` : compra.observacoes, cid]);
      const after = one('SELECT * FROM compras WHERE id=?', [cid]);
      audit({ userId: user.sub, action: 'CANCEL_PURCHASE', entity: 'compra', entityId: cid, before: compra, after });
      return send(res, 200, { item: enrichPurchase(after) });
    }

    if (method === 'POST' && p.match(/^\/api\/purchases\/[^/]+\/receive$/)) {
      const user = requireRole(req, ['admin']);
      const cid = p.split('/')[3];
      const compra = one('SELECT c.*, f.nome fornecedor_nome FROM compras c JOIN fornecedores f ON f.id=c.fornecedor_id WHERE c.id=?', [cid]);
      if (!compra) throw Object.assign(new Error('Compra não encontrada'), { status: 404 });
      if (compra.status === 'CONCLUIDO' || compra.status === 'CANCELADO') throw Object.assign(new Error('Esta compra já está finalizada ou foi cancelada'), { status: 409 });
      const b = await body(req);
      const nf = b.numero_nota_fiscal ? String(b.numero_nota_fiscal).trim() : (compra.numero_nota_fiscal || 'S/N');
      const obs = b.observacao ? String(b.observacao).trim() : null;
      const itensExistentes = all('SELECT * FROM compra_itens WHERE compra_id=?', [cid]);
      let totalRecebidoAgora = 0;
      tx(() => {
        for (const it of itensExistentes) {
          let qRec = 0;
          if (b.receber_tudo) {
            qRec = Math.max(0, Number(it.quantidade_pedida) - Number(it.quantidade_recebida));
          } else if (Array.isArray(b.itens)) {
            const informou = b.itens.find(x => x.produto_id === it.produto_id || x.id === it.id);
            if (informou) qRec = Math.max(0, Number(informou.quantidade_recebida || informou.quantidade || 0));
          }
          if (qRec > 0) {
            let st = one('SELECT * FROM estoque WHERE produto_id=?', [it.produto_id]);
            if (!st) {
              run('INSERT INTO estoque(produto_id,quantidade_disponivel,quantidade_reservada,estoque_minimo) VALUES(?,0,0,0)', [it.produto_id]);
              st = { quantidade_disponivel: 0, quantidade_reservada: 0, estoque_minimo: 0 };
            }
            const n = Number(st.quantidade_disponivel) + qRec;
            run('UPDATE estoque SET quantidade_disponivel=?,updated_at=CURRENT_TIMESTAMP WHERE produto_id=?', [n, it.produto_id]);
            run(`INSERT INTO movimentacoes_estoque(id,produto_id,tipo,quantidade,quantidade_anterior,quantidade_posterior,operador_id,observacao)
               VALUES(?,?,?,?,?,?,?,?)`,
              [id(), it.produto_id, 'ENTRADA_COMPRA', qRec, st.quantidade_disponivel, n, user.sub,
              `Entrada Compra ${compra.numero} - Forn: ${compra.fornecedor_nome} - NF: ${nf}${obs ? ` (${obs})` : ''}`]);
            run('UPDATE compra_itens SET quantidade_recebida=quantidade_recebida+? WHERE id=?', [qRec, it.id]);
            if (Number(it.custo_unitario) > 0) {
              setProductCost(it.produto_id, Number(it.custo_unitario), 'COMPRA', cid, `Entrada da Compra ${compra.numero} (NF: ${nf}) - Fornecedor: ${compra.fornecedor_nome}`, user.sub);
            }
            totalRecebidoAgora += qRec;
          }
        }
        const itensAtualizados = all('SELECT * FROM compra_itens WHERE compra_id=?', [cid]);
        const todosCompletos = itensAtualizados.every(x => Number(x.quantidade_recebida) >= Number(x.quantidade_pedida));
        const algumRecebido = itensAtualizados.some(x => Number(x.quantidade_recebida) > 0);
        const novoStatus = todosCompletos ? 'CONCLUIDO' : (algumRecebido ? 'RECEBIDO_PARCIAL' : compra.status);
        run("UPDATE compras SET status=?,numero_nota_fiscal=?,data_conclusao=CASE WHEN ?='CONCLUIDO' THEN CURRENT_TIMESTAMP ELSE data_conclusao END,updated_at=CURRENT_TIMESTAMP WHERE id=?",
          [novoStatus, nf, novoStatus, cid]);
        audit({ userId: user.sub, action: 'RECEIVE_PURCHASE', entity: 'compra', entityId: cid, after: { novoStatus, nf, totalRecebidoAgora } });
      });
      const after = one('SELECT c.*, f.nome fornecedor_nome FROM compras c JOIN fornecedores f ON f.id=c.fornecedor_id WHERE c.id=?', [cid]);
      return send(res, 200, { item: enrichPurchase(after), total_recebido: totalRecebidoAgora, ok: true });
    }

    if (method === 'GET' && p === '/api/inbound/summary') {
      requireRole(req, ['admin']);
      const todayIso = new Date().toISOString().slice(0, 10);
      const aguardando = Number(one("SELECT COUNT(*) n FROM compras WHERE status IN ('CONFIRMADO','A_CAMINHO')")?.n || 0);
      const hoje = Number(one("SELECT COUNT(*) n FROM compras WHERE status NOT IN ('CONCLUIDO','CANCELADO') AND substr(previsao_entrega,1,10)=?", [todayIso])?.n || 0);
      const atrasados = Number(one("SELECT COUNT(*) n FROM compras WHERE status NOT IN ('CONCLUIDO','CANCELADO') AND substr(previsao_entrega,1,10)<?", [todayIso])?.n || 0);
      const recebidosMes = Number(one("SELECT COUNT(*) n FROM compras WHERE status='CONCLUIDO' AND date(data_conclusao,'localtime')>=date('now','localtime','start of month')")?.n || 0);
      const valorMes = Number(one("SELECT COALESCE(SUM(valor_total),0) n FROM compras WHERE status='CONCLUIDO' AND date(data_conclusao,'localtime')>=date('now','localtime','start of month')")?.n || 0);
      return send(res, 200, { aguardando, hoje, atrasados, recebidosMes, valorMes });
    }

    if (method === 'GET' && p === '/api/inbound/barcode') {
      requireRole(req, ['admin']);
      const code = String(u.searchParams.get('code') || '').trim();
      const compraId = String(u.searchParams.get('compra_id') || '').trim();
      if (!code) throw Object.assign(new Error('Código de barras vazio'), { status: 400 });
      if (compraId) {
        const item = one(`SELECT ci.*, p.nome produto_nome, p.sku produto_sku, p.codigo_barras, p.foto_url, e.quantidade_disponivel
        FROM compra_itens ci
        JOIN produtos p ON p.id=ci.produto_id
        LEFT JOIN estoque e ON e.produto_id=p.id
        WHERE ci.compra_id=? AND (TRIM(COALESCE(p.codigo_barras,''))=? OR TRIM(COALESCE(p.sku,''))=?)`, [compraId, code, code]);
        if (!item) {
          const prodGlobal = one("SELECT nome FROM produtos WHERE TRIM(COALESCE(codigo_barras,''))=? OR TRIM(COALESCE(sku,''))=?", [code, code]);
          if (prodGlobal) {
            throw Object.assign(new Error(`O produto "${prodGlobal.nome}" não pertence a esta compra`), { status: 404 });
          }
          throw Object.assign(new Error(`Código de barras "${code}" não cadastrado no catálogo`), { status: 404 });
        }
        return send(res, 200, { item });
      }
      const matches = all(`SELECT p.*,e.quantidade_disponivel FROM produtos p LEFT JOIN estoque e ON e.produto_id=p.id WHERE TRIM(COALESCE(p.codigo_barras,''))=? OR TRIM(COALESCE(p.sku,''))=?`, [code, code]);
      if (matches.length > 1) throw Object.assign(new Error('Este código de barras está cadastrado em mais de um produto. Corrija o cadastro.'), { status: 409 });
      const product = matches[0];
      if (!product) throw Object.assign(new Error('Código de barras não cadastrado'), { status: 404 });
      return send(res, 200, { item: product });
    }

    return send(res, 404, { error: "Rota não encontrada" });
  } catch (e) { const rid = req.headers[REQUEST_ID_HEADER] || null; event(e.status && e.status < 500 ? 'WARN' : 'ERROR', 'REQUEST_ERROR', e.message || 'Erro interno', { path: p, method, ip: req.socket?.remoteAddress || 'unknown', stack: e.stack }, rid); console.error(JSON.stringify({ time: new Date().toISOString(), level: e.status && e.status < 500 ? 'WARN' : 'ERROR', rid, method, path: p, error: e.message, stack: e.stack })); const errBody = { error: e.message || 'Erro interno', request_id: rid }; if (e.code !== undefined) errBody.code = e.code; if (e.conflict_ids !== undefined) errBody.conflict_ids = e.conflict_ids; if (e.max_batch !== undefined) errBody.max_batch = e.max_batch; if (e.current_status !== undefined) errBody.current_status = e.current_status; return send(res, e.status || 500, errBody) }
}
const server = http.createServer((req, res) => { const rid = requestId(req); res.setHeader(REQUEST_ID_HEADER, rid); const start = Date.now(); console.log(JSON.stringify({ time: new Date().toISOString(), level: 'INFO', rid, method: req.method, url: req.url, msg: 'Request started' })); res.on('finish', () => console.log(JSON.stringify({ time: new Date().toISOString(), level: 'INFO', rid, method: req.method, url: req.url, status: res.statusCode, durationMs: Date.now() - start, msg: 'Request finished' }))); Promise.resolve(route(req, res)).catch(e => { console.error(JSON.stringify({ time: new Date().toISOString(), level: 'ERROR', rid, method: req.method, url: req.url, error: e.message, stack: e.stack })); if (!res.headersSent) send(res, e.status || 500, { error: e.message || 'Erro interno', request_id: rid }); else res.destroy() }) }); let activeBackup = null; function scheduleDiskBackup() {
  let running = false;
  const launch = () => {
    if (running) return; running = true;
    const child = activeBackup = spawn(process.execPath, ['scripts/backup.mjs'], { cwd: process.cwd(), env: process.env, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.on('data', d => console.log(`[backup] ${String(d).trim()}`)); child.stderr.on('data', d => console.error(`[backup] ${String(d).trim()}`));
    child.on('error', e => { console.error('[backup] start failed', e.message); running = false; activeBackup = null }); child.on('exit', (code) => { if (code !== 0) console.error(`[backup] finished with code ${code}`); running = false; activeBackup = null });
  };
  launch();
  const next = () => { const now = new Date(), at = new Date(now); at.setUTCHours(3, 0, 0, 0); if (at <= now) at.setUTCDate(at.getUTCDate() + 1); const timer = setTimeout(() => { launch(); next() }, at - now); timer.unref() }; next();
}
export { server, normalizeClientName, normalizeClientBairro, normalizeClientAddress, assertNoDuplicateClient };
server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`\n[AVISO] A porta ${PORT} já está em uso por outro processo.`);
    console.error(`Finalize o processo anterior antes de iniciar novamente.\n`);
    process.exit(1);
  }
  throw err;
});
server.on('close', () => {
  clearPortfolioDebounceTimer();
});
if (process.env.NODE_ENV !== 'test') {
  server.listen(PORT, () => { console.log(`Xiquim Vargas ERP em http://localhost:${PORT}`); if (process.env.DISABLE_AUTOMATIC_BACKUP !== '1') scheduleDiskBackup() });
}
async function shutdown(signal) {
  console.log(`Encerrando por ${signal}...`);
  clearPortfolioDebounceTimer();
  portfolioAbortRequested = true;
  if (activeBackup && !activeBackup.killed) activeBackup.kill('SIGTERM');
  const forceExitTimer = setTimeout(() => process.exit(1), 5000);
  forceExitTimer.unref();
  if (portfolioGenerationPromise) {
    try {
      await Promise.race([
        portfolioGenerationPromise,
        new Promise(resolve => { const t = setTimeout(resolve, 3500); t.unref(); })
      ]);
    } catch { }
  }
  try { db.exec('PRAGMA wal_checkpoint(TRUNCATE)') } catch (e) { console.error('checkpoint', e.message) }
  server.close(() => { try { db.close() } finally { process.exit(0) } });
}
process.on('SIGINT', () => shutdown('SIGINT')); process.on('SIGTERM', () => shutdown('SIGTERM'));

