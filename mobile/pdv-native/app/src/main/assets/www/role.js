
window.formatBrasiliaDateTime = function (val, options = {}) {
  if (!val) return '-';
  let s = String(val).trim();
  if (!s) return '-';
  if (/^\d{10,13}$/.test(s)) s = Number(s);
  else if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(\.\d+)?$/.test(s)) s = s.replace(' ', 'T') + 'Z';
  const d = new Date(s);
  if (isNaN(d.getTime())) return String(val);
  return d.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', ...options });
};

window.formatBrasiliaDate = function (val, options = {}) {
  return window.formatBrasiliaDateTime(val, { dateStyle: 'short', ...options });
};

window.formatBrasiliaTime = function (val, options = {}) {
  return window.formatBrasiliaDateTime(val, { timeStyle: 'medium', ...options });
};

const NATIVE_BASE = (typeof window !== 'undefined' && window.AndroidApp && typeof window.AndroidApp.getBaseUrl === 'function') ? window.AndroidApp.getBaseUrl() : '';
const API = (typeof window !== 'undefined' && (window.location.protocol === 'file:' || !window.location.origin || window.location.origin === 'null')) ? (NATIVE_BASE || 'https://xiquim-vargas-erp.onrender.com') : '';
// Polyfill: crypto.randomUUID só existe em contexto seguro (HTTPS/localhost). Em http://192.168.x.x (rede local) ele não existe.
(function () { const c = (typeof window !== 'undefined' && window.crypto) ? window.crypto : (window.crypto = {}); if (typeof c.randomUUID !== 'function') { c.randomUUID = function () { const b = new Uint8Array(16); if (typeof c.getRandomValues === 'function') { c.getRandomValues(b) } else { for (let i = 0; i < 16; i++)b[i] = Math.floor(Math.random() * 256) } b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80; const h = [...b].map(x => x.toString(16).padStart(2, '0')).join(''); return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}` } } })();
if ('serviceWorker' in navigator) { navigator.serviceWorker.register('/sw.js').catch(() => { }) }
let token = localStorage.getItem('xv_token'), me = null;
function safeStorageSet(key, value) { try { localStorage.setItem(key, value); return true } catch (err) { console.warn(`[Storage] Cota excedida ao gravar "${key}". Limpando caches...`, err); try { const toRemove = []; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k !== 'xv_token' && k !== 'xv_user') { toRemove.push(k) } } toRemove.forEach(k => localStorage.removeItem(k)); localStorage.setItem(key, value); return true } catch (err2) { try { const curToken = (key === 'xv_token') ? value : localStorage.getItem('xv_token'); const curUser = (key === 'xv_user') ? value : localStorage.getItem('xv_user'); localStorage.clear(); if (curToken) localStorage.setItem('xv_token', curToken); if (curUser) localStorage.setItem('xv_user', curUser); localStorage.setItem(key, value); return true } catch (err3) { console.error('[Storage] Falha irrecuperavel no localStorage:', err3); return false } } } }
try { const staleCaches = []; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.startsWith('xv_cache_')) staleCaches.push(k) } staleCaches.forEach(k => localStorage.removeItem(k)) } catch (_) { }
function priceForLine(product, quantity = 1) { const minimum = Number(product?.quantidade_minima || 1); if (product?.preco_tabela != null && Number(quantity) >= minimum) return Number(product.preco_tabela); if (product?.promocao_preco != null) return Number(product.promocao_preco); return Number(product?.preco_aplicado ?? product?.preco_base ?? 0) }
function getSellerAvailableStock(p) {
  if (!p || p.quantidade_disponivel === null || p.quantidade_disponivel === undefined || p.quantidade_disponivel === '') return null;
  const n = Number(p.quantidade_disponivel);
  if (!Number.isFinite(n)) return null;
  return Math.max(0, n);
}
function isSellerProductUnavailable(p) {
  if (!p) return true;
  if (Number(p.esgotado) === 1) return true;
  const avail = getSellerAvailableStock(p);
  return avail !== null && avail <= 0;
}
function getSellerUnavailableMessage(p) {
  return Number(p?.esgotado) === 1
    ? 'Produto marcado como esgotado.'
    : 'Produto sem estoque disponível.';
}
window.getSellerAvailableStock = getSellerAvailableStock;
window.isSellerProductUnavailable = isSellerProductUnavailable;
const $ = s => document.querySelector(s); function jsonArg(value) { const bytes = new TextEncoder().encode(JSON.stringify(value)); let binary = ''; for (const byte of bytes) binary += String.fromCharCode(byte); return btoa(binary) }
function parseJsonArg(encoded) { return JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(encoded), c => c.charCodeAt(0)))) }
const esc = s => String(s ?? '').replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
const normSearch = (v) => String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const productSearchHaystack = (p) => normSearch([p?.nome, p?.descricao, p?.categoria_nome, p?.subcategoria_nome, p?.marca, p?.sabor, p?.tamanho, p?.sku, p?.codigo_barras].filter(Boolean).join(' '));
async function api(path, opt = {}) {
  const { offlineMeta, ...fetchOpt } = opt || {};
  const reqId = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  try {
    const r = await fetch(API + path, { ...fetchOpt, headers: { 'x-request-id': reqId, 'content-type': 'application/json', ...(fetchOpt.headers || {}), ...(token ? { authorization: 'Bearer ' + token } : {}) } });
    if (!r.ok) {
      if (r.status === 401 && token && !path.includes('/api/auth/login')) {
        if (opt?.silentAuthError) {
          let e;
          try { e = await r.json(); } catch { }
          const err = new Error(e?.error || `HTTP ${r.status}`);
          err.status = 401;
          throw err;
        }
        localStorage.removeItem('xv_token');
        localStorage.removeItem('xv_user');
        token = null;
        me = null;
        alert('Sua sessão expirou. Faça login novamente.');
        return loginPage();
      }
      let e;
      try { e = await r.json(); } catch { }
      throw new Error(e?.error || `HTTP ${r.status}`);
    }
    return r.headers.get('content-type')?.includes('application/json') ? r.json() : r.blob();
  } catch (e) {
    if (path.startsWith('/api/auth/') || path.startsWith('/api/setup/')) {
      throw new Error('Não foi possível conectar ao servidor ERP. Verifique sua conexão com a internet ou se o endereço do servidor está correto.');
    }
    if ((!navigator.onLine || e instanceof TypeError || e?.name === 'TypeError' || e.message?.includes('fetch') || e.message?.includes('NetworkError') || e.message?.includes('Failed to fetch')) && fetchOpt.method && fetchOpt.method !== 'GET') {
      const q = await queueOffline(path, fetchOpt, offlineMeta);
      return { offline: true, queued_id: q.id };
    }
    throw e;
  }
}
function money(v) { const n = Number(v); return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number.isFinite(n) ? n : 0) }
function offlineDb() { return new Promise((resolve, reject) => { const r = indexedDB.open('xv-offline-v1-' + encodeURIComponent(me?.id || 'anonymous'), 1); r.onupgradeneeded = () => { const d = r.result; if (!d.objectStoreNames.contains('kv')) d.createObjectStore('kv'); if (!d.objectStoreNames.contains('queue')) d.createObjectStore('queue', { keyPath: 'id' }) }; r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error) }) }
async function offlinePut(store, key, value) { const d = await offlineDb(); return new Promise((res, rej) => { const t = d.transaction(store, 'readwrite'); t.objectStore(store).put(value, key); t.oncomplete = res; t.onerror = () => rej(t.error) }) }
async function offlineGet(store, key) { const d = await offlineDb(); return new Promise((res, rej) => { const t = d.transaction(store); const r = t.objectStore(store).get(key); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error) }) }
async function offlineQueueGetAll() { const d = await offlineDb(); return new Promise((res, rej) => { const t = d.transaction('queue'); const r = t.objectStore('queue').getAll(); r.onsuccess = () => res(r.result || []); r.onerror = () => rej(r.error) }) }
async function offlineQueueGet(id) { const d = await offlineDb(); return new Promise((res, rej) => { const t = d.transaction('queue'); const r = t.objectStore('queue').get(id); r.onsuccess = () => res(r.result || null); r.onerror = () => rej(r.error) }) }
async function offlineQueuePut(item) { const d = await offlineDb(); return new Promise((res, rej) => { const t = d.transaction('queue', 'readwrite'); t.objectStore('queue').put(item); t.oncomplete = () => res(item); t.onerror = () => rej(t.error) }) }
async function offlineQueueDelete(id) { const d = await offlineDb(); return new Promise((res, rej) => { const t = d.transaction('queue', 'readwrite'); t.objectStore('queue').delete(id); t.oncomplete = () => res(true); t.onerror = () => rej(t.error) }) }
async function queueOffline(path, fetchOpt = {}, offlineMeta = null) {
  const id = crypto.randomUUID();
  const item = {
    id,
    path,
    method: fetchOpt.method || 'POST',
    body: fetchOpt.body || '{}',
    headers: { ...(fetchOpt.headers || {}) },
    meta: offlineMeta || null,
    sync_status: 'PENDING',
    sync_error: null,
    attempts: 0,
    created_at: new Date().toISOString()
  };
  await offlineQueuePut(item);
  return item;
}
let _isSyncingQueue = false;
let _resyncQueued = false;
window._editingOfflineQueueId = null;
window._syncedOfflineOrderMap = new Map();
async function syncOfflineQueue() {
  if (!navigator.onLine || !token) return;
  if (_isSyncingQueue) {
    _resyncQueued = true;
    return;
  }
  _isSyncingQueue = true;
  let synced = 0;
  let hadError = false;
  let hadClientError = false;
  let aborted = false;
  try {
    let pass = 0;
    do {
      _resyncQueued = false;
      pass++;
      const rows = await offlineQueueGetAll();
      const sorted = (rows || []).slice().sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')));
      for (const rawItem of sorted) {
        if (!navigator.onLine) {
          aborted = true;
          break;
        }
        const item = await offlineQueueGet(rawItem.id);
        if (!item) continue;
        if (item.id === window._editingOfflineQueueId) continue;
        if (item.sync_status === 'ERROR') continue;

        const reqId = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
        const idemKey = item.headers?.['Idempotency-Key'] || item.headers?.['idempotency-key'] || ('OFF-' + item.id);
        const headers = {
          'x-request-id': reqId,
          'content-type': 'application/json',
          ...(item.headers || {}),
          'Idempotency-Key': idemKey,
          ...(token ? { authorization: 'Bearer ' + token } : {})
        };

        let r;
        try {
          r = await fetch(API + item.path, {
            method: item.method || 'POST',
            body: item.body,
            headers
          });
        } catch (netErr) {
          aborted = true;
          break;
        }

        if (!navigator.onLine || r.status >= 500 || r.status === 429) {
          aborted = true;
          break;
        }

        if (r.status === 401 || r.status === 403) {
          aborted = true;
          toastRole('Sessão expirada. Faça login novamente para enviar seus pedidos pendentes.', true);
          break;
        }

        if (!r.ok && r.status >= 400 && r.status < 500) {
          let errJson = null;
          try { errJson = await r.json(); } catch (_) { }
          const msg = errJson?.error || errJson?.message || `HTTP ${r.status}`;
          await offlineQueuePut({
            ...item,
            sync_status: 'ERROR',
            sync_error: msg,
            http_status: r.status,
            attempts: Number(item.attempts || 0) + 1
          });
          hadError = true;
          if (item.path === '/api/clients') hadClientError = true;
          continue;
        }

        if (r.ok) {
          let data = null;
          try {
            if (typeof r.json === 'function') data = await r.json();
          } catch (_) { }
          if ((item.method || 'POST').toUpperCase() === 'POST' && item.path === '/api/orders' && data?.item?.id) {
            window._syncedOfflineOrderMap.set(item.id, data.item.id);
            try {
              const cachedItems = (item.meta?.itens_detalhados || []).map(it => ({
                produto_id: it.produto_id,
                produto_nome: it.produto_nome || '',
                quantidade: Number(it.quantidade || 0),
                preco_unitario_aplicado: Number(it.preco_unitario || 0),
                subtotal: Math.round(Number(it.preco_unitario || 0) * 100) * Number(it.quantidade || 0) / 100
              }));
              await offlinePut('kv', 'sellerOrderDetail_' + data.item.id, {
                order: {
                  ...data.item,
                  cliente_nome: data.item.cliente_nome || item.meta?.cliente_nome || 'Cliente'
                },
                items: cachedItems
              });
            } catch (_) { }
          }
          await offlineQueueDelete(item.id);
          synced++;
        }
      }
      if (aborted) break;
    } while (_resyncQueued && navigator.onLine && pass < 2);
  } finally {
    _isSyncingQueue = false;
    _resyncQueued = false;
  }

  if (synced > 0) {
    toastRole(`✓ ${synced} operação(ões) offline sincronizada(s) com sucesso!`);
    if (typeof roleRealtimeRefresh === 'function') {
      roleRealtimeRefresh('orders_changed');
      roleRealtimeRefresh('stock_changed');
    }
  }
  if (hadError) {
    const hdr = document.querySelector('.mobile-header strong, .mobile-header h1')?.textContent;
    if (hdr === 'Meus pedidos' && !document.querySelector('#sellerOrderEditForm') && typeof sellerOrders === 'function') {
      sellerOrders();
    }
    if (hadClientError && document.querySelector('#sellerClientsContent')) {
      if (typeof loadSellerOfflineClientErrors === 'function') {
        await loadSellerOfflineClientErrors().catch(() => { });
      }
      if (typeof renderSellerClientsUI === 'function') {
        renderSellerClientsUI();
      }
    }
  }
}
function formatSellerOfflineBundleTime(iso) {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    return d.toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' });
  } catch (_) {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }
}
function updateSellerOfflineBadge(bundle) {
  const el = document.getElementById('sellerOfflineStatusBadge');
  if (!el) return;
  if (bundle && bundle.generated_at) {
    const hhmm = formatSellerOfflineBundleTime(bundle.generated_at);
    el.textContent = hhmm ? `📦 Offline pronto · ${hhmm}` : '📦 Offline pronto';
    el.style.display = 'inline-flex';
  } else {
    el.style.display = 'none';
  }
}
let _sellerOfflineBundlePromise = null;
async function refreshSellerOfflineBundle(silent = true) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return null;
  if (!token) return null;
  if (_sellerOfflineBundlePromise) return _sellerOfflineBundlePromise;
  _sellerOfflineBundlePromise = (async () => {
    try {
      const bundle = await api('/api/seller/offline-bundle');
      if (bundle && Array.isArray(bundle.products)) {
        await offlinePut('kv', 'sellerOfflineBundle', bundle);
        window._sellerOfflineBundle = bundle;
        updateSellerOfflineBadge(bundle);
        if (!silent) toastRole('✓ Pacote offline atualizado!');
        return bundle;
      }
      return null;
    } catch (err) {
      if (!silent) toastRole(err?.message || 'Erro ao atualizar pacote offline.', true);
      return null;
    } finally {
      _sellerOfflineBundlePromise = null;
    }
  })();
  return _sellerOfflineBundlePromise;
}
async function getOfflineProductsForClient(clientId) {
  const bundle = await offlineGet('kv', 'sellerOfflineBundle').catch(() => null);
  if (bundle && Array.isArray(bundle.products)) {
    const tableId = (clientId && bundle.client_price_tables && bundle.client_price_tables[clientId])
      || bundle.mass_price_table_id
      || null;
    const priceTable = (tableId && bundle.price_tables && bundle.price_tables[tableId]) ? bundle.price_tables[tableId] : null;
    return bundle.products.map(p => {
      const promo = p.promocao_preco != null ? Number(p.promocao_preco) : null;
      let preco_aplicado = promo ?? Number(p.preco_base);
      const itemEntry = priceTable?.items?.[p.id];
      const out = { ...p, preco_base: Number(p.preco_base), preco_aplicado };
      if (itemEntry) {
        const qMin = Math.max(1, Number(itemEntry.quantidade_minima || 1));
        out.preco_tabela = Number(itemEntry.preco);
        out.quantidade_minima = qMin;
        out.tabela_preco_nome = priceTable.nome;
        out.tabela_nome = priceTable.nome;
        if (qMin <= 1) out.preco_aplicado = Number(itemEntry.preco);
      }
      return out;
    });
  }
  let fallback = null;
  if (clientId) {
    fallback = await offlineGet('kv', 'sellerProducts_' + clientId).catch(() => null);
  }
  if (!fallback) {
    fallback = await offlineGet('kv', 'sellerProducts').catch(() => null);
  }
  if (!fallback) {
    fallback = await offlineGet('kv', 'sellerCatalogProducts').catch(() => null);
  }
  if (!Array.isArray(fallback)) return null;
  const cachedStock = await offlineGet('kv', 'sellerStock').catch(() => null)
    || await offlineGet('kv', 'sellerCatalogStock').catch(() => null)
    || [];
  const sm = new Map((Array.isArray(cachedStock) ? cachedStock : []).map(x => [x.id, x]));
  return fallback.map(x => (x.quantidade_disponivel != null ? x : { ...x, ...(sm.get(x.id) || {}) }));
}
window.refreshSellerOfflineBundle = refreshSellerOfflineBundle;
window.getOfflineProductsForClient = getOfflineProductsForClient;
window.offlineQueueGetAll = offlineQueueGetAll;
window.offlineQueueGet = offlineQueueGet;
window.offlineQueuePut = offlineQueuePut;
window.offlineQueueDelete = offlineQueueDelete;
window.syncOfflineQueue = syncOfflineQueue;
let _roleNetTimer = null;
function handleRoleNetworkChange(isOnline) {
  clearTimeout(_roleNetTimer);
  _roleNetTimer = setTimeout(async () => {
    const reallyOnline = typeof navigator.onLine === 'boolean' ? navigator.onLine : isOnline;
    const el = document.getElementById('offlineIndicator') || document.getElementById('roleOfflineIndicator');
    if (reallyOnline) {
      if (el) el.style.display = 'none';
      toastRole("Conexão restabelecida! Sincronizando...");
      await syncOfflineQueue();
      if (typeof roleRealtimeRefresh === 'function') {
        roleRealtimeRefresh('orders_changed');
        roleRealtimeRefresh('stock_changed');
      }
    } else {
      if (el) el.style.display = 'inline-flex';
      toastRole("Dispositivo em Modo Offline. Operando localmente.", true);
    }
  }, 300);
}
window.addEventListener('online', () => handleRoleNetworkChange(true));
window.addEventListener('offline', () => handleRoleNetworkChange(false));
setTimeout(syncOfflineQueue, 1200);

let _roleToastTimer = null;
function toastRole(m, isError = false) {
  let t = $('#toast') || $('#roleToast') || $('#storeToast');
  if (!t) { t = document.createElement('div'); t.id = 'roleToast'; t.className = 'toast'; document.body.appendChild(t) }
  clearTimeout(_roleToastTimer);
  t.textContent = m;
  t.style.display = 'block';
  t.style.opacity = '1';
  t.style.backgroundColor = isError ? '#991b1b' : 'var(--xv-primary,#0f172a)';
  t.style.color = '#fff';
  _roleToastTimer = setTimeout(() => { t.style.opacity = '0'; setTimeout(() => { t.style.display = 'none' }, 300) }, 2500);
}
window.toastStore = toastRole;
const toast = toastRole;
const brl = money;
function modal(title, body, width = '700px') {
  document.querySelector('#modal')?.remove();
  const x = document.createElement('div');
  x.id = 'modal';
  x.style = 'position:fixed;inset:0;background:rgba(0,0,0,0.7);display:grid;place-items:center;z-index:1000;padding:12px;overflow-y:auto;';
  x.innerHTML = `<div class="panel" style="width:min(${width},96vw);max-height:92vh;overflow-y:auto;background:var(--bg,#fff);box-shadow:0 20px 45px rgba(0,0,0,0.35);border-radius:12px;padding:20px;border:1px solid #dfe5ed;"><div class="top" style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;padding-bottom:10px;border-bottom:1px solid #e2e8f0;"><h2 style="margin:0;font-size:1.25rem;color:var(--xv-brand-navy,#061a4f);">${title}</h2><button class="btn" onclick="closeModal()" style="padding:4px 10px;font-size:16px;">✕</button></div>${body}</div>`;
  document.body.appendChild(x);
}
function closeModal() {
  document.querySelector('#modal')?.remove();
}
window.modal = modal;
window.closeModal = closeModal;

async function openRealtimeStream() { const response = await fetch('/api/events/ticket', { method: 'POST', headers: { authorization: 'Bearer ' + token } }); if (!response.ok) { if (response.status === 401 || response.status === 403) return null; throw new Error('Realtime temporariamente indisponivel') } const { ticket } = await response.json(); return new EventSource('/api/events?ticket=' + encodeURIComponent(ticket)) }
const Realtime = {
  bc: null, es: null, listeners: [], connecting: false, reconnectDelay: 1000,
  openStream: openRealtimeStream,
  connectStream() { if (this.es || this.connecting) return; this.connecting = true; this.openStream().then(stream => { if (!stream) return; this.es = stream; this.reconnectDelay = 1000; stream.onmessage = e => { try { const d = JSON.parse(e.data); this.dispatch(d.type, d.payload, 'sse') } catch (err) { } }; stream.onerror = () => { stream.close(); if (this.es === stream) this.es = null; const delay = this.reconnectDelay; this.reconnectDelay = Math.min(30000, delay * 2); setTimeout(() => this.connectStream(), delay) } }).catch(() => { const delay = this.reconnectDelay; this.reconnectDelay = Math.min(30000, delay * 2); setTimeout(() => this.connectStream(), delay) }).finally(() => { this.connecting = false }) },
  init(onMsg) {
    if (onMsg) this.listeners.push(onMsg);
    if (!this.bc && typeof BroadcastChannel !== 'undefined') {
      try {
        this.bc = new BroadcastChannel('xv_erp_realtime');
        this.bc.onmessage = e => { if (e?.data) this.dispatch(e.data.type, e.data.payload, 'bc') };
      } catch (e) { }
    }
    if (!this.es && typeof EventSource !== 'undefined') {
      try {
        this.connectStream(); window.addEventListener('online', () => this.connectStream());

      } catch (e) { }
    }
    window.addEventListener('visibilitychange', () => { if (!document.hidden) this.dispatch('tab_focused', {}, 'local') });
  },
  emit(type, payload = {}) {
    this.dispatch(type, payload, 'local');
    try { this.bc?.postMessage({ type, payload }) } catch (e) { }
  },
  dispatch(type, payload, source) {
    for (const fn of this.listeners) { try { fn(type, payload, source) } catch (e) { console.error('Realtime err', e) } }
  }
};

let _roleDebounce = null;
async function roleRealtimeRefresh(type, payload) {
  clearTimeout(_roleDebounce);
  _roleDebounce = setTimeout(async () => {
    if (document.querySelector('#modal') || document.querySelector('#storeOrderModal') || document.querySelector('#xvPdfModal') || document.querySelector('#confirmDeliveryForecastModal')) return;
    const role = document.body.dataset.role;
    const isSellerLiveOrderOrEdit = role === 'Vendedor Externo' && Boolean(
      document.getElementById('sellerOrderEditForm') ||
      window.sellerCatalogMode ||
      document.getElementById('sellerCatalogRoot')
    );
    const ae = document.activeElement;
    if (!isSellerLiveOrderOrEdit) {
      if (document.querySelector('#sellerFloatingCartModal')) return;
      if (ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA' || ae.tagName === 'SELECT')) return;
    }
    try {
      if (role === 'Frente de Loja / PDV') {
        if (type === 'clients_changed' || type === 'tab_focused') {
          try {
            const c = await api('/api/clients');
            window.pdvClients = c.items || [];
            await offlinePut('kv', 'pdvClients', window.pdvClients);
          } catch (e) { }
        }
        if (type === 'stock_changed' || type === 'products_changed' || type === 'prices_changed' || type === 'orders_changed' || type === 'tab_focused') {
          const clientId = $('#pdvClient')?.value || 'CLIENTE-BALCAO';
          const [p, s] = await Promise.all([
            api('/api/products' + (clientId ? '?cliente_id=' + encodeURIComponent(clientId) : '')),
            api('/api/stock')
          ]);
          const sm = new Map(s.items.map(x => [x.id, x]));
          window.pdvProducts = p.items.map(x => ({ ...x, ...(sm.get(x.id) || {}) }));
          await offlinePut('kv', 'pdvProducts', p.items);
          await offlinePut('kv', 'pdvStock', s.items);
          const searchInput = $('#pdvSearch');
          if (searchInput && searchInput.value.trim()) {
            pdvFilter(searchInput);
          }
          if (window.pdvCart && Object.keys(window.pdvCart).length > 0) {
            pdvCartRender();
          }
        }
      } else if (role === 'Vendedor Externo') {
        if ((type === 'products_changed' || type === 'prices_changed') && navigator.onLine && typeof refreshSellerOfflineBundle === 'function') {
          refreshSellerOfflineBundle(true).catch(() => { });
        }
        // 1. Prioridade absoluta: se estiver editando pedido, atualiza catálogo/itens ao vivo sem sair da tela
        if (document.getElementById('sellerOrderEditForm')) {
          if (type === 'stock_changed' || type === 'products_changed' || type === 'prices_changed') {
            try {
              const cid = window.sellerOrderEditClientId || window.sellerCurrentClientId || '';
              const cidParam = cid ? '&cliente_id=' + encodeURIComponent(cid) : '';
              const [firstPg, stockRes] = await Promise.all([
                api('/api/products?limit=100&page=1' + cidParam),
                api('/api/seller/stock').catch(() => ({ items: [] }))
              ]);
              const allRaw = [...(firstPg?.items || [])];
              const total = Number(firstPg?.total || allRaw.length);
              for (let page = 2; allRaw.length < total; page++) {
                const pg = await api('/api/products?limit=100&page=' + page + cidParam);
                if (!(pg?.items || []).length) break;
                allRaw.push(...pg.items);
              }
              const sm = new Map((stockRes?.items || []).map(x => [x.id, x]));
              const allProducts = allRaw.map(x => ({ ...x, ...(sm.get(x.id) || {}) }));
              window.sellerOrderAllProducts = allProducts;
              const byId = new Map(allProducts.map(x => [x.id, x]));
              const removedNames = [];
              if (window.sellerOrderItems instanceof Map && window.sellerOrderItems.size > 0) {
                for (const [prodId, cartItem] of window.sellerOrderItems.entries()) {
                  const fresh = byId.get(prodId);
                  if (!fresh) continue;
                  const isOfflineEdit = Boolean(window._editingOfflineQueueId);
                  const isExistingSynced = !isOfflineEdit && Boolean(window.sellerOrderExistingQtyById?.has(prodId));
                  const mustRemove = Number(fresh.esgotado) === 1 || (!isExistingSynced && isSellerProductUnavailable(fresh));
                  if (mustRemove) {
                    window.sellerOrderItems.delete(prodId);
                    removedNames.push(fresh.nome || cartItem.nome || prodId);
                  } else {
                    window.sellerOrderItems.set(prodId, { ...cartItem, ...fresh, produto_id: prodId, quantidade: cartItem.quantidade, nome: fresh.nome || cartItem.nome });
                  }
                }
              }
              window.sellerOrderCatalog = allProducts.filter(p => !(window.sellerOrderItems instanceof Map && window.sellerOrderItems.has(p.id)));
              if (typeof renderSellerOrderItems === 'function') renderSellerOrderItems();
              if (typeof filterSellerOrderCatalog === 'function') filterSellerOrderCatalog($('#sellerOrderSearch') || { value: '' });
              if (removedNames.length) {
                toastRole('Removido do carrinho (marcado como esgotado): ' + removedNames.join(', '), true);
              }
            } catch (e) {
              console.warn('Erro ao atualizar catálogo na edição de pedido do vendedor:', e);
            }
          }
          return;
        }
        if (window.sellerCatalogMode || document.getElementById('sellerCatalogRoot')) {
          if (type === 'stock_changed' || type === 'products_changed' || type === 'prices_changed' || type === 'orders_changed' || type === 'tab_focused') {
            try {
              const [p, s] = await Promise.all([
                api('/api/products' + (window.sellerCurrentClientId ? '?cliente_id=' + encodeURIComponent(window.sellerCurrentClientId) : '')),
                api('/api/seller/stock').catch(() => ({ items: [] }))
              ]);
              const sm = new Map((s?.items || []).map(x => [x.id, x]));
              const items = (p?.items || []).map(x => ({ ...x, ...(sm.get(x.id) || {}) }));
              if (window.sellerCatalogMode === 'DEMO') {
                window.sellerCatalogItems = items;
                const activeEl = document.activeElement;
                const isTyping = activeEl && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA' || activeEl.tagName === 'SELECT');
                if (!isTyping && !document.getElementById('modal') && typeof sellerCatalogRender === 'function') {
                  const subSearchEl = $('#sellerSubSearch') || $('#sellerCatSearchSub');
                  const allSearchEl = $('#sellerCatSearchAll') || document.querySelector('#sellerCatalogRoot input[oninput*="sellerFilterAll"]');
                  const subMinVal = String($('#sellerSubMin')?.value || '').trim();
                  const subMaxVal = String($('#sellerSubMax')?.value || '').trim();
                  if (subSearchEl && (String(subSearchEl.value || '').trim() || subMinVal || subMaxVal) && typeof sellerFilterSub === 'function') {
                    sellerFilterSub({ immediate: true });
                  } else if (allSearchEl && String(allSearchEl.value || '').trim() && typeof sellerFilterAll === 'function') {
                    sellerFilterAll(allSearchEl, { immediate: true });
                  } else {
                    let filtered = items;
                    if (window.sellerCurrentCatId) filtered = filtered.filter(x => x.categoria_id === window.sellerCurrentCatId);
                    if (window.sellerCurrentSubId) filtered = filtered.filter(x => x.subcategoria_id === window.sellerCurrentSubId);
                    sellerCatalogRender(filtered);
                  }
                }
              } else {
                window.sellerProducts = items;
                const removedNames = [];
                if (window.sellerOrderItems instanceof Map && window.sellerOrderItems.size > 0) {
                  const byId = new Map(items.map(x => [x.id, x]));
                  for (const [prodId, cartItem] of window.sellerOrderItems.entries()) {
                    const fresh = byId.get(prodId);
                    if (!fresh) continue;
                    if (isSellerProductUnavailable(fresh)) {
                      window.sellerOrderItems.delete(prodId);
                      removedNames.push(fresh.nome || cartItem.nome || prodId);
                      continue;
                    }
                    const avail = getSellerAvailableStock(fresh);
                    const nextQty = avail !== null ? Math.min(avail, Math.max(1, Number(cartItem.quantidade) || 1)) : Number(cartItem.quantidade || 1);
                    const updatedItem = {
                      ...cartItem,
                      ...fresh,
                      preco_tabela: fresh.preco_tabela ?? null,
                      quantidade_minima: fresh.quantidade_minima ?? 1,
                      tabela_preco_nome: fresh.tabela_preco_nome ?? null,
                      tabela_nome: fresh.tabela_nome ?? null,
                      promocao_preco: fresh.promocao_preco ?? null,
                      promocao_nome: fresh.promocao_nome ?? null,
                      produto_id: prodId,
                      quantidade: nextQty,
                      nome: fresh.nome,
                      estoque: avail === null ? null : avail
                    };
                    updatedItem.preco = priceForLine(updatedItem, updatedItem.quantidade);
                    window.sellerOrderItems.set(prodId, updatedItem);
                  }
                }
                if (removedNames.length) {
                  if (typeof saveSellerDraftCart === 'function') saveSellerDraftCart().catch(() => { });
                  toastRole('Removido do carrinho (marcado como esgotado): ' + removedNames.join(', '), true);
                }
                const prodEl = $('#sellerProducts');
                const activeEl = document.activeElement;
                const activeId = activeEl?.id || '';
                const focusedQtyVal = (activeEl && prodEl && prodEl.contains(activeEl) && activeId.startsWith('seller_qty_')) ? activeEl.value : null;
                if (prodEl && typeof sellerRender === 'function') {
                  const subSearchEl = $('#sellerSubSearch') || $('#sellerCatSearchSub');
                  const allSearchEl = $('#sellerCatSearchAll') || document.querySelector('#sellerCatalogRoot input[oninput*="sellerFilterAll"]');
                  if (subSearchEl && typeof sellerFilterSub === 'function') {
                    sellerFilterSub({ immediate: true });
                  } else if (allSearchEl && allSearchEl.value.trim() && typeof sellerFilterAll === 'function') {
                    sellerFilterAll(allSearchEl, { immediate: true });
                  } else {
                    let filtered = items;
                    if (window.sellerCurrentCatId) filtered = filtered.filter(x => x.categoria_id === window.sellerCurrentCatId);
                    if (window.sellerCurrentSubId) filtered = filtered.filter(x => x.subcategoria_id === window.sellerCurrentSubId);
                    sellerRender(filtered);
                  }
                  if (focusedQtyVal !== null && activeId) {
                    const restoredInput = document.getElementById(activeId);
                    if (restoredInput) {
                      restoredInput.value = focusedQtyVal;
                      try { restoredInput.focus(); } catch (_) { }
                    }
                  }
                }
                if (typeof renderSellerNewOrderCart === 'function') renderSellerNewOrderCart();
                const floatingModal = document.getElementById('sellerFloatingCartModal');
                if (floatingModal && typeof openSellerFloatingCart === 'function') {
                  const modalFocusId = (activeEl && floatingModal.contains(activeEl) && activeEl.id) ? activeEl.id : '';
                  const modalSelStart = typeof activeEl?.selectionStart === 'number' ? activeEl.selectionStart : null;
                  openSellerFloatingCart();
                  if (modalFocusId) {
                    const restoredModalEl = document.getElementById(modalFocusId);
                    if (restoredModalEl) {
                      try {
                        restoredModalEl.focus();
                        if (modalSelStart !== null && typeof restoredModalEl.setSelectionRange === 'function') {
                          restoredModalEl.setSelectionRange(modalSelStart, modalSelStart);
                        }
                      } catch (_) { }
                    }
                  }
                } else if (typeof updateFloatingCartTotals === 'function') {
                  updateFloatingCartTotals();
                }
              }
            } catch (e) {
              console.warn('Erro ao atualizar produtos em segundo plano no pedido do vendedor:', e);
            }
          }
        } else if (document.getElementById('sellerStockList') || (document.querySelector('.mobile-header h1')?.textContent === 'Estoque disponível')) {
          // 2. Apenas atualiza o estoque se a tela de estoque estiver REALMENTE aberta
          if (type === 'stock_changed' || type === 'products_changed' || type === 'orders_changed' || type === 'tab_focused') {
            try {
              const x = await api('/api/seller/stock');
              const listEl = $('#sellerStockList');
              if (listEl) {
                listEl.innerHTML = x.items.map(sellerStockRow).join('');
                const search = $('#sellerStockSearch');
                if (search && search.value.trim()) sellerStockFilter(search);
              }
            } catch (e) { }
          }
        } else if ((document.querySelector('.mobile-header strong, .mobile-header h1')?.textContent) === 'Meus pedidos') {
          if (type === 'orders_changed' || type === 'returns_changed' || type === 'tab_focused') {
            sellerOrders();
          }
        } else if ((document.querySelector('.mobile-header strong, .mobile-header h1')?.textContent) === 'Painel do mês') {
          if (type === 'orders_changed' || type === 'returns_changed' || type === 'tab_focused') {
            sellerDashboard();
          }
        } else if ((document.querySelector('.mobile-header strong, .mobile-header h1')?.textContent) === 'Minhas Rotas') {
          if (type === 'routes_changed' || type === 'seller_routes_changed' || type === 'tab_focused') {
            sellerMyRoutes();
          }
        } else {
          if (type === 'clients_changed' || type === 'orders_changed' || type === 'returns_changed' || type === 'seller_routes_changed' || type === 'tab_focused') {
            if (typeof sellerRefreshCrm === 'function') sellerRefreshCrm();
          }
        }
      } else if (role === 'Loja Online') {
        if (isStoreVisitor()) return;
        if (type === 'orders_changed' || type === 'tab_focused') {
          const navActive = document.querySelector('.store-nav.active');
          const recentlyFetched = Date.now() - (window._lastLojaPedidosFetchAt || 0) < 1500;
          if (navActive && navActive.textContent.toLowerCase().includes('ped') && (type === 'tab_focused' || !recentlyFetched)) {
            lojaPedidos();
          }
        }
        if (type === 'products_changed' || type === 'stock_changed' || type === 'prices_changed' || type === 'tab_focused') {
          const p = await api('/api/products' + (window.lojaClientId ? '?cliente_id=' + encodeURIComponent(window.lojaClientId) : ''));
          window.lojaProducts = p.items;
          if ($('#storeSubSearch')) {
            lojaFilterSub();
          } else if ($('#storeProducts')) {
            lojaFilter();
          }
          if (typeof renderCart === 'function' && $('#cartItems')) {
            renderCart();
          }
        }
        if (type === 'settings_changed') {
          try {
            const sc = await api('/api/store-config');
            storeApplyConfigResponse(sc);
            const navActive = document.querySelector('.store-nav.active');
            if (navActive && navActive.textContent.toLowerCase().includes('cat')) {
              const minBanner = $('.min-order-banner');
              if (minBanner) minBanner.remove();
              const hero = $('.store-cover-hero') || $('.store-hero');
              if (hero) hero.outerHTML = storeHeroHtml();
            }
            if (document.querySelector('#cartDrawer .cart-drawer')) {
              openCart();
            }
          } catch (e) { }
        }
      } else if (role === 'Motorista') {
        if (type === 'routes_changed' || type === 'orders_changed' || type === 'returns_changed' || type === 'tab_focused') {
          const hasModal = !!document.querySelector('#modal');
          if (!hasModal) {
            const host = document.querySelector('.mobile-content');
            if (host) {
              if (host.innerHTML.includes('Fila do dia')) {
                driver();
              } else if (host.innerHTML.includes('Rotas concluídas')) {
                driverCompletedRoutes();
              }
            }
          }
        }
      }
    } catch (err) { console.warn('roleRealtimeRefresh err', err) }
  }, 120);
}
function resolveApiUrl(url) { if (!url) return url; if (/^https?:\/\//i.test(url)) return url; const base = (typeof API === 'string' && API) ? API : ((window.location.origin && window.location.origin !== 'null' && !window.location.origin.startsWith('file:')) ? window.location.origin : 'https://xiquim-vargas-erp.onrender.com'); return base.replace(/\/+$/, '') + (url.startsWith('/') ? url : '/' + url); }
function getAuthPdfUrl(url) { const target = resolveApiUrl(url); try { const full = new URL(target); if (token && !full.searchParams.has('token')) full.searchParams.set('token', token); if (!full.searchParams.has('format')) full.searchParams.set('format', 'pdf'); return full.href } catch (_) { return target + (target.includes('?') ? '&' : '?') + 'token=' + encodeURIComponent(token || '') + '&format=pdf' } }
function closePdfViewerModal() {
  const m = document.getElementById('xvPdfModal');
  if (m) m.remove();
  if (window._xvActivePdfBlobUrl) {
    try { URL.revokeObjectURL(window._xvActivePdfBlobUrl); } catch (_) { }
    window._xvActivePdfBlobUrl = null;
  }
}
function printPdfFrame(frameId) { if (window.AndroidApp?.printWebPage) { try { window.AndroidApp.printWebPage(); return } catch (_) { } } const frame = document.getElementById(frameId); if (frame && frame.contentWindow) { try { frame.contentWindow.focus(); frame.contentWindow.print(); return } catch (_) { } } window.print() }
function openPdfViewerModal(pdfUrl, filename, blob) {
  closePdfViewerModal();
  const blobUrl = blob ? URL.createObjectURL(blob) : pdfUrl;
  window._xvActivePdfBlobUrl = blob ? blobUrl : null;
  const modal = document.createElement('div');
  modal.id = 'xvPdfModal';
  modal.style.cssText = 'position:fixed;inset:0;background:rgba(2,6,23,0.85);z-index:999999;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:12px;backdrop-filter:blur(4px);';
  modal.innerHTML = `<div style="background:#0f172a;border:1px solid #334155;border-radius:12px;width:100%;max-width:900px;height:90vh;display:flex;flex-direction:column;overflow:hidden;box-shadow:0 25px 50px -12px rgba(0,0,0,0.5);"><div style="padding:12px 16px;background:#1e293b;border-bottom:1px solid #334155;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;"><div style="display:flex;align-items:center;gap:8px;color:#fff;font-weight:700;font-size:15px;"><span>📄</span><span style="max-width:280px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${filename || 'Documento PDF'}</span></div><div style="display:flex;gap:8px;align-items:center;"><button type="button" class="btn" style="padding:6px 12px;font-size:13px;background:#fd5e02;color:#fff;border:none;border-radius:6px;cursor:pointer;font-weight:700;" onclick="printPdfFrame('xvPdfFrame')">🖨️ Imprimir</button><a href="${blobUrl}" download="${filename || 'documento.pdf'}" target="_blank" class="btn" style="padding:6px 12px;font-size:13px;background:#3b82f6;color:#fff;border:none;border-radius:6px;text-decoration:none;font-weight:700;display:inline-flex;align-items:center;">⬇ Baixar</a><button type="button" class="btn" style="padding:6px 12px;font-size:13px;background:#475569;color:#fff;border:none;border-radius:6px;cursor:pointer;" onclick="closePdfViewerModal()">✕ Fechar</button></div></div><div style="flex:1;position:relative;background:#f8fafc;width:100%;height:100%;"><iframe id="xvPdfFrame" src="${blobUrl}" style="width:100%;height:100%;border:none;" title="Visualizador de PDF"></iframe></div></div>`;
  document.body.appendChild(modal);
}
async function downloadAuthFile(url, filename) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    const msg = 'Sem conexão com a internet para baixar o PDF.';
    if (typeof toastRole === 'function') toastRole(msg, true);
    else alert(msg);
    return;
  }
  const safeName = filename || 'documento.pdf';
  const targetUrl = resolveApiUrl(url);
  const authedUrl = getAuthPdfUrl(targetUrl);
  if (window.AndroidApp && typeof window.AndroidApp.openPdf === 'function') {
    try {
      if (String(url).includes('category_id=') || String(url).includes('category_ids=')) {
        const reqId = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
        const checkUrl = targetUrl + (targetUrl.includes('?') ? '&' : '?') + 'check=1';
        const rCheck = await fetch(checkUrl, { headers: { 'x-request-id': reqId, ...(token ? { authorization: 'Bearer ' + token } : {}) } });
        if (!rCheck.ok) {
          let errMsg = 'Não foi possível abrir o documento';
          try {
            const errData = await rCheck.json();
            if (errData?.error) errMsg = errData.error;
          } catch (_) { }
          if (typeof toastRole === 'function') toastRole(errMsg, true);
          else alert(errMsg);
          return;
        }
      }
      window.AndroidApp.openPdf(authedUrl, safeName);
    } catch (e) {
      const msg = e?.message || 'Não foi possível abrir o PDF no aplicativo.';
      if (typeof toastRole === 'function') toastRole(msg, true);
      else alert(msg);
    }
    return;
  }
  try {
    const reqId = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
    console.log(`[${reqId}] GET ${targetUrl}`);
    const r = await fetch(targetUrl, { headers: { 'x-request-id': reqId, ...(token ? { authorization: 'Bearer ' + token } : {}) } });
    if (!r.ok) {
      let errMsg = 'Não foi possível abrir o documento';
      try {
        const errData = await r.json();
        if (errData?.error) errMsg = errData.error;
      } catch (_) { }
      throw new Error(errMsg);
    }
    const b = await r.blob();
    openPdfViewerModal(authedUrl, safeName, b);
  } catch (e) {
    if (typeof toastRole === 'function') toastRole(e.message || 'Não foi possível abrir o documento', true);
    else alert(e.message);
  }
}
function exportSellerCatalogPdf() { return downloadAuthFile('/api/catalog/export.pdf', 'xiquim-vargas-catalogo.pdf'); }
window.exportSellerCatalogPdf = exportSellerCatalogPdf;
function slugifySellerPortfolioSegment(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 80);
}
async function openSellerPortfolioCategoryModal(mode) {
  const safeMode = mode === 'noprice' ? 'noprice' : 'client';
  const modeTitle = safeMode === 'noprice' ? 'Portfólio (Sem Preços)' : 'Portfólio (Cliente)';
  let cats = Array.isArray(window.sellerCategories) && window.sellerCategories.length ? window.sellerCategories : null;
  if (!cats) {
    try {
      const res = await api('/api/categories');
      cats = res?.categorias || [];
      window.sellerCategories = cats;
      if (res?.subcategorias) window.sellerSubcategories = res.subcategorias;
      await offlinePut('kv', 'sellerCategories', res).catch(() => { });
    } catch (_) {
      try {
        const cached = await offlineGet('kv', 'sellerCategories');
        cats = cached?.categorias || [];
        if (cats.length) window.sellerCategories = cats;
      } catch (_2) {
        cats = [];
      }
    }
  }
  const sortedCats = (Array.isArray(cats) ? cats : [])
    .filter(c => c && (c.ativo === undefined || Number(c.ativo) === 1))
    .slice()
    .sort((a, b) => (Number(a.ordem ?? 0) - Number(b.ordem ?? 0)) || String(a.nome || '').localeCompare(String(b.nome || ''), 'pt-BR'));

  modal(modeTitle, `
    <div class="form">
      <div class="field" style="grid-column:1/-1">
        <label>Filtrar por categoria</label>
        <select id="sellerPortfolioCatSelect" class="field-input">
          <option value="">Todas as categorias (Catálogo completo)</option>
          ${sortedCats.map(c => `<option value="${esc(c.id)}">${esc(c.nome)}</option>`).join('')}
        </select>
      </div>
      <div class="actions" style="grid-column:1/-1;display:flex;justify-content:flex-end;gap:8px;margin-top:8px">
        <button type="button" class="btn" onclick="closeModal()">Cancelar</button>
        <button type="button" class="btn primary" id="btnConfirmSellerPortfolioCat">Gerar Portfólio</button>
      </div>
    </div>
  `, '460px');

  const btn = document.getElementById('btnConfirmSellerPortfolioCat');
  if (btn) {
    btn.onclick = () => {
      const sel = document.getElementById('sellerPortfolioCatSelect');
      const catId = String(sel?.value || '').trim();
      const chosen = catId ? sortedCats.find(c => String(c.id) === catId) : null;
      const modeSlug = safeMode === 'noprice' ? 'sem-precos' : 'cliente';
      const catSlug = chosen ? (slugifySellerPortfolioSegment(chosen.nome) || 'categoria') : '';
      const filename = catId
        ? `portfolio-xiquim-vargas-${catSlug}-${modeSlug}.pdf`
        : `portfolio-xiquim-vargas-${modeSlug}.pdf`;
      const url = `/api/catalog/portfolio.pdf?mode=${safeMode}` + (catId ? `&category_id=${encodeURIComponent(catId)}` : '');
      closeModal();
      downloadAuthFile(url, filename);
    };
  }
}
function exportSellerPortfolioPdf(mode) {
  return openSellerPortfolioCategoryModal(mode);
}
window.openSellerPortfolioCategoryModal = openSellerPortfolioCategoryModal;
window.exportSellerPortfolioPdf = exportSellerPortfolioPdf;
window._storePendingIntent = window._storePendingIntent || null;
window._storeAuthBannerMsg = window._storeAuthBannerMsg || '';
window._storePostAuthCartNoticeHtml = window._storePostAuthCartNoticeHtml || '';
function isStoreVisitor() {
  return !token || !me || String(me.role || '').toLowerCase().trim() !== 'web_client';
}
window.isStoreVisitor = isStoreVisitor;
function ensureStoreRealtimeInit() {
  if (Realtime._roleInitialized) return;
  Realtime._roleInitialized = true;
  Realtime.init((type, payload) => roleRealtimeRefresh(type, payload));
}
function saveVisitorCartToStorage() {
  if (!isStoreVisitor()) return;
  try {
    sessionStorage.setItem('xv_store_visitor_cart', JSON.stringify(window.lojaCart || {}));
  } catch (_) { }
}
function restoreVisitorCartFromStorage() {
  try {
    const raw = sessionStorage.getItem('xv_store_visitor_cart');
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const clean = {};
    for (const [id, q] of Object.entries(parsed)) {
      const n = Math.floor(Number(q));
      if (id && Number.isFinite(n) && n > 0) clean[id] = Math.min(99999, n);
    }
    return clean;
  } catch (_) {
    return {};
  }
}
function getVisitorSelectedBairro() {
  try {
    return String(sessionStorage.getItem('xv_store_visitor_bairro') || '').trim();
  } catch (_) {
    return '';
  }
}
function setVisitorSelectedBairro(bairro) {
  const clean = String(bairro || '').trim();
  try {
    if (clean) sessionStorage.setItem('xv_store_visitor_bairro', clean);
    else sessionStorage.removeItem('xv_store_visitor_bairro');
  } catch (_) { }
}
function logout() {
  localStorage.removeItem('xv_token');
  localStorage.removeItem('xv_user');
  token = null;
  me = null;
  if (document.body.dataset.role === 'Loja Online') {
    window._storeProfileCache = null;
    window._storeCartForecastState = null;
    window._storePendingIntent = null;
    window._storeAuthBannerMsg = '';
    window._storePostAuthCartNoticeHtml = '';
  }
  loginPage();
}
function openStoreAuthScreen(defaultMode = 'login', intentBannerMsg = '') {
  const mode = defaultMode === 'register' ? 'register' : 'login';
  window._storeAuthBannerMsg = String(intentBannerMsg || '').trim();
  loginPage({ mode, bannerMsg: window._storeAuthBannerMsg });
}
window.openStoreAuthScreen = openStoreAuthScreen;
function backToStoreFromAuth() {
  window._storePendingIntent = null;
  window._storeAuthBannerMsg = '';
  loja({ guest: true });
}
window.backToStoreFromAuth = backToStoreFromAuth;
function loginPage(opts = {}) {
  const isStore = document.body.dataset.role === 'Loja Online';
  const roleName = esc(document.body.dataset.role || 'Operação');
  const srvUrl = (typeof API !== 'undefined' && API) ? API : (window.location.origin || 'https://xiquim-vargas-erp.onrender.com');
  const hasAppConfig = typeof window !== 'undefined' && window.AndroidApp && typeof window.AndroidApp.openConfig === 'function';
  const bannerMsg = isStore ? String((opts && opts.bannerMsg !== undefined ? opts.bannerMsg : window._storeAuthBannerMsg) || '').trim() : '';
  const initialMode = (opts && (opts.mode === 'login' || opts.mode === 'register')) ? opts.mode : '';
  document.body.innerHTML = `<div class="login"><div class="loginbox">
    ${isStore ? `<div style="display:flex;justify-content:flex-start;margin-bottom:12px"><button type="button" class="btn store-auth-back-btn" onclick="backToStoreFromAuth()">← Voltar para a Loja</button></div>` : ''}
    <img class="xv-logo" src="/assets/institucional/01_Logo_Xiquim_Vargas_HD.png" alt="Xiquim Vargas">
    <h1>${roleName}</h1>
    ${isStore ? `${bannerMsg ? `<div class="store-auth-intent-banner" role="status">${esc(bannerMsg)}</div>` : ''}<p style="color:#ffffff">Escolha como deseja acessar a Loja Online.</p><div class="actions store-auth-switch"><button type="button" id="btnStoreAuthLogin" class="btn ${initialMode === 'register' ? '' : 'primary'}" onclick="storeAuthMode('login')">Fazer Login</button><button type="button" id="btnStoreAuthRegister" class="btn ${initialMode === 'register' ? 'primary' : ''}" onclick="storeAuthMode('register')">Cadastre-se</button></div><div id="storeAuthBox"></div>` : `<p style="color:#ffffff">Entre com suas credenciais para acessar sua operação.</p><form id="roleLoginForm"><div class="field"><label style="color:#ffffff">E-mail, Usuário ou Telefone</label><input name="email" type="text" inputmode="email" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false" placeholder="Seu e-mail, usuário ou telefone" required></div><br><div class="field"><label style="color:#ffffff">Senha</label><div style="display:flex;gap:6px"><input name="password" type="password" autocomplete="current-password" autocapitalize="none" autocorrect="off" spellcheck="false" placeholder="Sua senha" required style="flex:1"><button type="button" class="btn" tabindex="-1" style="color:#ffffff;background:#162438;border:1px solid #2e4362" onclick="const x=this.previousElementSibling; x.type=x.type==='password'?'text':'password'">👁</button></div></div><br><button class="btn primary" type="submit" style="width:100%;padding:13px;font-weight:700">Entrar na operação</button></form>`}
    <div style="margin-top:16px;padding-top:14px;border-top:1px solid rgba(255,255,255,0.1);text-align:center;">
      <small style="color:#94a3b8;font-size:12px;display:block">Servidor conectado:</small>
      <code style="color:#38bdf8;font-size:11px;word-break:break-all">${srvUrl}</code>
      ${hasAppConfig ? `<div style="margin-top:8px"><button type="button" class="btn" style="padding:6px 14px;font-size:12px;background:rgba(255,255,255,0.08);color:#e2e8f0;border:1px solid rgba(255,255,255,0.15);" onclick="window.AndroidApp.openConfig()">⚙ Trocar Endereço do Servidor</button></div>` : ''}
    </div>
  </div></div><div id="toastRoleBox" class="toast"></div>`;
  if (!isStore) {
    document.getElementById('roleLoginForm').addEventListener('submit', doLogin);
  } else if (initialMode) {
    storeAuthMode(initialMode);
  }
}
function storeAuthMode(mode) {
  const box = $('#storeAuthBox');
  if (!box) return;
  const btnLogin = $('#btnStoreAuthLogin');
  const btnReg = $('#btnStoreAuthRegister');
  if (btnLogin && btnReg) {
    btnLogin.classList.toggle('primary', mode === 'login');
    btnReg.classList.toggle('primary', mode === 'register');
  }
  if (mode === 'login') {
    box.innerHTML = `<form id="roleLoginForm" class="form" style="margin-top:18px"><div class="field"><label style="color:#ffffff">E-mail, Usuário ou Telefone</label><input name="email" type="text" inputmode="email" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false" placeholder="Ex: seu e-mail" required></div><div class="field"><label style="color:#ffffff">Senha</label><div style="display:flex;gap:6px"><input name="password" type="password" autocomplete="current-password" autocapitalize="none" autocorrect="off" spellcheck="false" required style="flex:1"><button type="button" class="btn" tabindex="-1" style="color:#ffffff;background:#162438;border:1px solid #2e4362" onclick="const x=this.previousElementSibling; x.type=x.type==='password'?'text':'password'">👁</button></div></div><button class="btn primary" type="submit" style="width:100%">Entrar na Loja</button></form>`;
    $('#roleLoginForm').addEventListener('submit', doLogin);
    return;
  }
  storeRegister();
}
const DEFAULT_GV_BAIRROS_ROLE = ['Altinópolis', 'Alto Esplanada', 'Asteca', 'Bela Vista', 'Belvedere', 'Betel', 'Canaã', 'Capim', 'Carapina', 'Caravelas', 'Cardo', 'Castanheira', 'Centro', 'Chácara Braúnas', 'Cidade Jardim', 'Cidade Nova', 'Conquista', 'Distrito Industrial', 'Elvamar', 'Esperança', 'Esplanada', 'Esplanadinha', 'Fazenda Arnô', 'Figueira do Rio Doce', 'Floresta', 'Fraternidade', 'Grã-Duquesa', 'Ilha dos Araújos', 'Jardim Alice', 'Jardim Atalaia', 'Jardim do Trevo', 'Jardim Ipê', 'Jardim Pérola', 'Jardim Primavera', 'JK 1', 'JK 2', 'JK 3', 'Kennedy', 'Lagoa Santa', 'Lourdes', 'Mãe de Deus', 'Maria Eugênia', 'Mirante', 'Monte Carmelo', 'Morada do Acampamento', 'Morada do Vale', 'Morada do Vale II', 'Morada do Vale III', 'Nossa Senhora das Graças', 'Nossa Senhora de Fátima', 'Nova JK', 'Nova Vila Bretas', 'Novo Horizonte', 'Palmeiras', 'Parque das Aroeiras', 'Parque Olímpico', 'Penha', 'Planalto', 'Recanto dos Sonhos', 'Retiro dos Lagos', 'Sagrada Família', 'Santa Efigênia', 'Santa Helena', 'Santa Paula', 'Santa Rita', 'Santa Terezinha', 'Santo Antônio', 'Santos Dumont', 'São Cristóvão', 'São Geraldo', 'São José', 'São Paulo', 'São Pedro', 'São Raimundo', 'São Tarcísio', 'Sertão do Rio Doce', 'SIR', 'Sítio das Flores', 'Tiradentes', 'Turmalina', 'Universitário', 'Vale do Sol', 'Vale Pastoril', 'Vale Verde', 'Vera Cruz', 'Vila Bretas', 'Vila dos Montes', 'Vila Império', 'Vila Isa', 'Vila Mariana', 'Vila Ozanan', 'Vila Parque Ibituruna', 'Vila Rica', 'Vila União', 'Village da Serra', 'Vista Alegre', 'Vitória'];
async function loadCityBairrosForRole() { try { const res = await api('/api/city-bairros'); if (Array.isArray(res?.items) && res.items.length) { window._roleCityBairros = res.items; try { await offlinePut('kv', 'cityBairros', res.items) } catch (_) { } return res.items } } catch (_) { try { const cached = await offlineGet('kv', 'cityBairros'); if (Array.isArray(cached) && cached.length) return cached } catch (__) { } } return window._roleCityBairros || DEFAULT_GV_BAIRROS_ROLE }
async function storeRegister() {
  const box = $('#storeAuthBox') || $('#registerBox');
  if (!box) return;
  const baseBairros = await loadCityBairrosForRole();
  const preselectedBairro = String(window._storePendingIntent?.bairro || getVisitorSelectedBairro() || '').trim();
  const bairros = preselectedBairro && !baseBairros.some(b => String(b).trim().toLowerCase() === preselectedBairro.toLowerCase())
    ? [preselectedBairro, ...baseBairros]
    : baseBairros;
  const hasPreselected = Boolean(preselectedBairro && bairros.some(b => String(b).trim().toLowerCase() === preselectedBairro.toLowerCase()));
  box.innerHTML = `<form id="storeRegisterForm" class="form" style="margin-top:18px"><div class="field"><label style="color:#ffffff">Nome</label><input name="nome" required></div><div class="field"><label style="color:#ffffff">E-mail</label><input name="email" type="email" autocomplete="email" required></div><div class="field"><label style="color:#ffffff">Telefone</label><input name="telefone" type="tel" autocomplete="tel" maxlength="40" required></div><div class="field"><label style="color:#ffffff">Endereço (Rua, número e complemento)</label><input name="endereco" autocomplete="street-address" maxlength="240" placeholder="Rua, número e complemento (ex.: casa A, apto 2)" required></div><div class="field"><label style="color:#ffffff">Bairro (Governador Valadares - MG)</label><select name="bairro" required><option value="" disabled ${!hasPreselected ? 'selected' : ''}>Selecione o seu bairro...</option>${bairros.map(b => `<option value="${esc(b)}" ${preselectedBairro && String(b).trim().toLowerCase() === preselectedBairro.toLowerCase() ? 'selected' : ''}>${esc(b)}</option>`).join('')}</select><div id="storeRegisterBairroPreview" class="store-bairro-preview" hidden></div></div><div class="field"><label style="color:#ffffff">Cidade / UF</label><select name="cidade" required><option value="Governador Valadares" selected>Governador Valadares - MG</option></select><input type="hidden" name="estado" value="MG"></div><div class="field"><label style="color:#ffffff">Criar senha</label><div style="display:flex;gap:6px"><input id="regPassword" name="password" type="password" minlength="8" required style="flex:1"><button type="button" class="btn" style="color:#ffffff;background:#162438;border:1px solid #2e4362" onclick="const x=$('#regPassword');x.type=x.type==='password'?'text':'password'">👁</button></div></div><button class="btn primary" type="submit" style="width:100%">Criar cadastro</button></form>`;
  bindStoreBairroPreview($('#storeRegisterForm select[name="bairro"]'), $('#storeRegisterBairroPreview'), { immediate: hasPreselected });
  $('#storeRegisterForm').onsubmit = async e => {
    e.preventDefault();
    const submitBtn = e.currentTarget.querySelector('button[type="submit"]');
    const origText = submitBtn ? submitBtn.textContent : 'Criar cadastro';
    if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = 'Criando cadastro…'; }
    try {
      const x = await api('/api/store/register', { method: 'POST', body: JSON.stringify(Object.fromEntries(new FormData(e.currentTarget))) });
      if (!x || !x.token) throw new Error(x?.error || 'Não foi possível concluir o cadastro.');
      token = x.token;
      me = x.user;
      window._storeProfileCache = null;
      safeStorageSet('xv_token', token);
      safeStorageSet('xv_user', JSON.stringify(x.user || {}));
      await completeStorePostAuth();
    } catch (err) {
      alert(err.message);
      if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = origText; }
    }
  };
}
async function doLogin(e) {
  e.preventDefault();
  const form = e.currentTarget;
  if (!(form instanceof HTMLFormElement)) return alert('Não foi possível identificar o formulário de login. Atualize a página e tente novamente.');
  const submit = form.querySelector('button[type=submit]');
  const origSubmitText = submit ? submit.textContent : 'Entrar na operação';
  if (submit) { submit.disabled = true; submit.textContent = 'Entrando…' }
  try {
    const rawData = Object.fromEntries(new FormData(form));
    const data = { email: String(rawData.email || '').trim(), password: String(rawData.password || '').trim() };
    if (!data.email) throw new Error('Informe o e-mail ou usuário para entrar.');
    if (!data.password) throw new Error('Informe a senha.');
    const x = await api('/api/auth/login', { method: 'POST', body: JSON.stringify(data) });
    if (!x || !x.token) {
      throw new Error(x?.error || 'Não foi possível validar as credenciais.');
    }
    const pageRole = document.body.dataset.role;
    const userRole = String(x.user?.role || '').toLowerCase().trim();
    if (pageRole === 'Loja Online' && userRole !== 'web_client') {
      throw new Error(`Esta interface (Loja Online) é exclusiva para contas de clientes da loja (${x.user?.role || 'indefinido'}).`);
    }
    if (pageRole && userRole && !isRoleAllowed(pageRole, userRole)) {
      throw new Error(`Esta interface (${pageRole}) não corresponde ao seu perfil de acesso (${x.user?.role || 'indefinido'}). Faça login com o perfil correspondente.`);
    }
    token = x.token;
    me = x.user;
    safeStorageSet('xv_token', token);
    safeStorageSet('xv_user', JSON.stringify(x.user || {}));
    if (pageRole === 'Loja Online') {
      await completeStorePostAuth();
    } else {
      await renderRole();
    }
  } catch (err) {
    alert(err.message);
    if (submit) { submit.disabled = false; submit.textContent = origSubmitText; }
  }
}
function userFromToken(t) { try { const p = String(t || '').split('.')[1]; if (!p) return null; let b64 = p.replace(/-/g, '+').replace(/_/g, '/'); while (b64.length % 4 !== 0) b64 += '='; const jsonStr = decodeURIComponent(atob(b64).split('').map(c => '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2)).join('')); const d = JSON.parse(jsonStr); return d ? { id: d.sub, role: d.role, email: d.email, nome: d.nome } : null } catch { try { let b64 = String(t || '').split('.')[1].replace(/-/g, '+').replace(/_/g, '/'); while (b64.length % 4 !== 0) b64 += '='; const d = JSON.parse(atob(b64)); return d ? { id: d.sub, role: d.role, email: d.email, nome: d.nome } : null } catch { return null } } }
function isRoleAllowed(pageRole, rawRole) {
  const r = String(rawRole || '').toLowerCase().replace(/[-_]/g, ' ').trim();
  if (!r) return false;
  if (r.includes('admin') || r === 'root' || r.includes('gerente')) return true;
  if (pageRole === 'Vendedor Externo') {
    return r.includes('seller') || r.includes('vendedor') || r.includes('venda') || r.includes('comercial') || r.includes('extern') || r.includes('repres');
  }
  if (pageRole === 'Frente de Loja / PDV') {
    return r.includes('cashier') || r.includes('caixa') || r.includes('pdv') || r.includes('balcao') || r.includes('balcão') || r.includes('operador');
  }
  if (pageRole === 'Loja Online') {
    return r.includes('web') || r.includes('client') || r.includes('cliente') || r.includes('consumidor') || r.includes('loja');
  }
  if (pageRole === 'Motorista') {
    return r.includes('driver') || r.includes('motorista') || r.includes('entrega') || r.includes('transporte') || r.includes('logist');
  }
  return true;
}
async function initRole() {
  const pageRole = document.body.dataset.role;
  if (pageRole === 'Loja Online') {
    if (!token) return loja({ guest: true });
    let cachedObj = null;
    const cachedMe = localStorage.getItem('xv_user');
    if (cachedMe) { try { cachedObj = JSON.parse(cachedMe); } catch { } }
    if (cachedObj) me = cachedObj;
    if (!me || !me.role) {
      const tm = userFromToken(token);
      if (tm) me = { ...(me || {}), ...tm };
    }
    try {
      const m = await api('/api/me', { silentAuthError: true });
      if (!m?.user) {
        throw Object.assign(new Error('Sessão inválida'), { status: 401 });
      }
      const fetchedRole = String(m.user.role || '').toLowerCase().trim();
      if (fetchedRole !== 'web_client') {
        // Preserva xv_token e xv_user do perfil interno em outra aba do mesmo navegador
        token = null;
        me = null;
        return loja({ guest: true });
      }
      me = m.user;
      safeStorageSet('xv_user', JSON.stringify(me));
      ensureStoreRealtimeInit();
      await renderRole();
    } catch (err) {
      const roleCached = String(me?.role || '').toLowerCase().trim();
      if ((!navigator.onLine || err.name === 'TypeError' || err.message?.includes('fetch') || err.message?.includes('NetworkError') || err.message?.includes('Failed to fetch')) && me && roleCached === 'web_client') {
        console.warn('Operando offline com sessão em cache');
        await renderRole();
        return;
      }
      if (err.status === 401 || err.message?.includes('401') || err.message?.includes('Token') || err.message?.includes('jwt') || err.message?.includes('Sessão')) {
        localStorage.removeItem('xv_token');
        localStorage.removeItem('xv_user');
        token = null;
        me = null;
        return loja({ guest: true });
      }
      token = null;
      me = null;
      return loja({ guest: true });
    }
    return;
  }

  if (!token) return loginPage();
  const cachedMe = localStorage.getItem('xv_user');
  if (cachedMe) { try { me = JSON.parse(cachedMe) } catch { } }
  if (!me || !me.role) { const tm = userFromToken(token); if (tm) { me = { ...(me || {}), ...tm }; safeStorageSet('xv_user', JSON.stringify(me)) } }
  try {
    const m = await api('/api/me');
    if (!m?.user) {
      throw Object.assign(new Error('Sessão inválida'), { status: 401 });
    }
    me = m.user;
    safeStorageSet('xv_user', JSON.stringify(me));
    Realtime._roleInitialized = true;
    Realtime.init((type, payload) => roleRealtimeRefresh(type, payload));
    await renderRole();
  } catch (err) {
    if ((!navigator.onLine || err.name === 'TypeError' || err.message?.includes('fetch') || err.message?.includes('NetworkError') || err.message?.includes('Failed to fetch')) && me) {
      console.warn('Operando offline com sessão em cache');
      await renderRole();
      return;
    }
    if (err.message?.includes('401') || err.message?.includes('Token') || err.message?.includes('jwt')) {
      localStorage.removeItem('xv_token');
      localStorage.removeItem('xv_user');
      token = null; me = null;
      return loginPage();
    }
    if (me) {
      await renderRole();
    } else {
      loginPage();
    }
  }
}
function mobileHeader(title, subtitle, logo = '/assets/institucional/01_Logo_Xiquim_Vargas_HD.png', dark = false) { const isOff = typeof navigator.onLine === 'boolean' && !navigator.onLine; return `<header class="mobile-header"><div class="mobile-header-row"><img class="xv-logo" src="${logo}" alt="Xiquim Vargas"><div style="margin-left:auto;display:flex;align-items:center;gap:8px"><span id="roleOfflineIndicator" style="display:${isOff ? 'inline-flex' : 'none'};background:#e11d48;color:#fff;font-weight:700;font-size:11px;padding:3px 8px;border-radius:12px">OFFLINE</span><button class="btn" style="background:rgba(255,255,255,.1);border-color:rgba(255,255,255,.25);color:#fff" onclick="logout()">⇥</button></div></div><div style="margin-top:8px"><strong style="font-size:21px">${title}</strong><div class="mobile-user" style="color:#FD5E02!important;font-weight:700">${subtitle}</div></div></header>` }
function bottom(active) { return `<nav class="bottom-nav"><button class="${active === 'home' ? 'active' : ''}" onclick="roleHome()"><span class="ico">⌂</span>Início</button><button class="${active === 'clients' ? 'active' : ''}" onclick="seller()"><span class="ico">♙</span>Clientes</button><button class="${active === 'orders' ? 'active' : ''}" onclick="sellerOrders()"><span class="ico">▣</span>Pedidos</button></nav>` }
async function renderRole() {
  const role = document.body.dataset.role; let userRole = String(me?.role || '').toLowerCase().trim(); if (!userRole && token) { const tm = userFromToken(token); if (tm?.role) { me = { ...(me || {}), ...tm }; userRole = String(tm.role).toLowerCase().trim() } }
  if (role === 'Loja Online') {
    if (!token || !me || userRole !== 'web_client') {
      token = null;
      me = null;
      return loja({ guest: true });
    }
    return loja();
  }
  if (role && userRole && !isRoleAllowed(role, userRole)) { localStorage.removeItem('xv_token'); localStorage.removeItem('xv_user'); token = null; me = null; alert(`Esta interface (${role}) não corresponde ao seu perfil de acesso (${me?.role || 'indefinido'}).\n\nPor favor, faça login com uma conta de perfil compatível ou Administrador.`); return loginPage() }
  if (role === 'Vendedor Externo') return seller(); if (role === 'Frente de Loja / PDV') return pdv(); return driver()
}
window.openCrmWhatsApp = function (phone, clientName, days, topProductsJson) {
  const cleanPhone = String(phone || '').replace(/\D/g, '');
  if (!cleanPhone) return toastRole('Cliente sem telefone cadastrado.', true);
  let topProducts = [];
  try { topProducts = typeof topProductsJson === 'string' ? JSON.parse(topProductsJson) : (topProductsJson || []); } catch (e) { }
  const prodsText = topProducts && topProducts.length ? topProducts.slice(0, 2).join(' e ') : 'seus produtos habituais';
  const daysText = (days !== null && days !== undefined && days !== '') ? `Faz ${days} dias desde o seu último pedido.` : 'Esperamos que esteja tudo bem!';
  const sellerName = me?.nome || 'Vendedor Externo';
  const msg = encodeURIComponent(`Olá ${clientName}! Aqui é ${sellerName} da Distribuidora Xiquim Vargas. ${daysText} Notamos que ${prodsText} podem estar em baixa no seu estoque. Temos pronta entrega com ótimas condições nesta semana. Gostaria que gerássemos o seu pedido de reposição agora?`);
  window.open(`https://wa.me/55${cleanPhone}?text=${msg}`, '_blank');
};

window.crmInteractionsModal = async function (clientId, clientName) {
  try {
    const res = await api('/api/clients/' + clientId + '/interactions');
    const items = res.items || [];
    modal(`Linha do Tempo CRM — ${esc(clientName)}`, `
      <div style="margin-bottom:14px;background:#f8fafc;border:1px solid #dfe5ed;border-radius:10px;padding:14px;">
        <h4 style="margin:0 0 10px;color:var(--xv-brand-navy,#061a4f);">+ Registrar Novo Contato / Ocorrência</h4>
        <form id="crmInteractionForm" class="form">
          <div class="field">
            <label>Tipo de Contato</label>
            <select name="tipo" class="field-input" required>
              <option value="WHATSAPP">📲 WhatsApp</option>
              <option value="LIGACAO">📞 Ligação Telefônica</option>
              <option value="VISITA">🤝 Visita Presencial</option>
              <option value="COBRANCA">💰 Cobrança / Financeiro</option>
              <option value="OBSERVACAO">📝 Observação / Preferência</option>
            </select>
          </div>
          <div class="field" style="grid-column:1/-1;">
            <label>Resumo da conversa / ocorrência</label>
            <textarea name="descricao" rows="2" placeholder="Ex: Dono pediu retorno na sexta-feira após o fechamento do caixa..." required></textarea>
          </div>
          <div class="actions" style="grid-column:1/-1;justify-content:flex-end;">
            <button class="btn primary" type="submit">Salvar Interação</button>
          </div>
        </form>
      </div>
      <h4 style="margin:16px 0 8px;color:var(--xv-brand-navy,#061a4f);">Histórico de Contatos (${items.length})</h4>
      <div id="crmInteractionsList" style="max-height:300px;overflow-y:auto;padding-right:4px;">
        ${items.length ? items.map(it => `
          <div class="crm-timeline-item">
            <div class="crm-timeline-head">
              <span class="badge" style="background:#e2e8f0;color:#1e293b;">${esc(it.tipo)}</span>
              <small class="muted">${formatBrasiliaDateTime(it.created_at)} · por <b>${esc(it.usuario_nome || 'Operador')}</b></small>
            </div>
            <div style="color:#1e293b;font-size:13px;line-height:1.45;">${esc(it.descricao)}</div>
          </div>
        `).join('') : '<div class="empty-state" style="padding:18px;">Nenhuma interação registrada ainda para este cliente.</div>'}
      </div>
    `, '650px');

    $('#crmInteractionForm').onsubmit = async (e) => {
      e.preventDefault();
      const b = Object.fromEntries(new FormData(e.currentTarget));
      try {
        await api('/api/clients/' + clientId + '/interactions', {
          method: 'POST',
          body: JSON.stringify(b)
        });
        toastRole('Interação registrada com sucesso!');
        closeModal();
        if (typeof sellerRefreshCrm === 'function') sellerRefreshCrm();
      } catch (err) {
        toastRole(err.message, true);
      }
    };
  } catch (err) {
    toastRole(err.message, true);
  }
};

window.sellerRepeatClient = async function (clientId) {
  try {
    toastRole('Recuperando último pedido...');
    const x = await api('/api/clients/' + clientId + '/repeat-last', { method: 'POST', body: '{}' });
    const client = (window.sellerClients || []).find(c => c.id === clientId) ||
      (window.sellerCrmData?.items || []).find(c => c.id === clientId) ||
      { id: clientId, razao_social: 'Cliente' };
    await sellerNewOrder(client, { skipDraft: true });
    if (x.itens && x.itens.length) {
      const skippedSoldOut = [];
      let loadedCount = 0;
      for (const item of x.itens) {
        const p = (window.sellerProducts || []).find(prod => prod.id === item.produto_id);
        if (!p || isSellerProductUnavailable(p)) {
          skippedSoldOut.push(p?.nome || item.produto_nome || item.nome || 'Produto');
          continue;
        }
        const avail = getSellerAvailableStock(p);
        const maxStock = avail === null ? 99999 : avail;
        const qty = Math.min(maxStock, Math.max(1, Number(item.quantidade) || 1));
        if (qty <= 0) {
          skippedSoldOut.push(p.nome);
          continue;
        }
        window.sellerOrderItems.set(p.id, {
          ...p,
          produto_id: p.id,
          quantidade: qty,
          nome: p.nome,
          preco: priceForLine(p, qty),
          estoque: avail === null ? null : avail
        });
        loadedCount++;
      }
      renderSellerNewOrderCart();
      updateSellerCartFloating();
      saveSellerDraftCart(client.id).catch(() => { });
      if (skippedSoldOut.length > 0) {
        toastRole('Itens indisponíveis/esgotados não adicionados: ' + skippedSoldOut.join(', '), true);
      } else {
        toastRole(`Último pedido (${loadedCount} itens) carregado no carrinho! Revise as quantidades.`);
      }
    }
  } catch (e) {
    toastRole(e.message, true);
  }
};

const SELLER_ROUTE_DAYS = [
  { value: 1, label: 'Segunda-feira', short: 'Seg' },
  { value: 2, label: 'Terça-feira', short: 'Ter' },
  { value: 3, label: 'Quarta-feira', short: 'Qua' },
  { value: 4, label: 'Quinta-feira', short: 'Qui' },
  { value: 5, label: 'Sexta-feira', short: 'Sex' },
  { value: 6, label: 'Sábado', short: 'Sáb' },
  { value: 0, label: 'Domingo', short: 'Dom' }
];
function getSellerRouteDayInfo(dia) {
  const num = Number(dia) === 7 ? 0 : Number(dia);
  return SELLER_ROUTE_DAYS.find(d => d.value === num) || { value: num, label: 'Dia ' + num, short: 'Dia ' + num };
}
function renderSellerRouteControlBarHtml() {
  const route = window._sellerPersonalRoute;
  const active = Boolean(window._sellerRouteFilterEnabled && route && Array.isArray(route.bairros) && route.bairros.length);
  const dInfo = route ? getSellerRouteDayInfo(route.dia_semana) : null;
  const count = route?.bairros?.length || 0;
  return `
    <div class="seller-route-bar" id="sellerRouteControlBar">
      <button type="button" class="btn" style="font-size:12.5px;padding:7px 12px;font-weight:700" onclick="sellerMyRoutes()">📅 Programar Rota</button>
      ${route && count ? (active
      ? `<button type="button" class="seller-route-toggle-pill active" onclick="toggleSellerRouteMode(false)" title="Clique para desativar e voltar ao modo normal">🗺️ Rota: ${esc(dInfo.short)} (${count} ${count === 1 ? 'bairro' : 'bairros'}) · <u>Desativar</u></button>`
      : `<button type="button" class="seller-route-toggle-pill" onclick="toggleSellerRouteMode(true)" title="Ativar filtro da sua rota programada">🗺️ Usar minha rota: ${esc(dInfo.short)} (${count} ${count === 1 ? 'bairro' : 'bairros'})</button>`
    ) : `<span class="muted" style="font-size:12px">Modo normal ativo (filtro manual por bairro).</span>`}
    </div>
  `;
}
function updateSellerRouteControlBarUI() {
  const bar = document.getElementById('sellerRouteControlBar');
  if (bar) bar.outerHTML = renderSellerRouteControlBarHtml();
}
async function toggleSellerRouteMode(enable, opts = {}) {
  const route = window._sellerPersonalRoute;
  if (enable && (!route || !Array.isArray(route.bairros) || !route.bairros.length)) {
    return sellerMyRoutes();
  }
  window._sellerRouteFilterEnabled = Boolean(enable && route && route.bairros?.length);
  if (window._sellerRouteFilterEnabled) {
    window._sellerSavedBairro = '';
    const bairroEl = document.getElementById('sellerClientBairro');
    if (bairroEl) bairroEl.value = '';
  }
  if (window._sellerPersonalRoute) {
    window._sellerPersonalRoute = { ...window._sellerPersonalRoute, active: window._sellerRouteFilterEnabled };
    try { await offlinePut('kv', 'sellerPersonalRoute', window._sellerPersonalRoute); } catch (_) { }
  }
  updateSellerRouteControlBarUI();
  if (!opts.skipRerender && typeof renderSellerClientsUI === 'function') {
    renderSellerClientsUI();
  }
  try {
    const res = await api('/api/seller/personal-route/toggle', {
      method: 'PATCH',
      body: JSON.stringify({ active: window._sellerRouteFilterEnabled })
    });
    if (res?.current) {
      window._sellerPersonalRoute = res.current;
      window._sellerRouteFilterEnabled = Boolean(res.current.active);
      try { await offlinePut('kv', 'sellerPersonalRoute', res.current); } catch (_) { }
      updateSellerRouteControlBarUI();
    }
  } catch (_) { }
}
function onSellerManualBairroChange(val) {
  window._sellerSavedBairro = val || '';
  if (val && window._sellerRouteFilterEnabled) {
    toggleSellerRouteMode(false, { skipRerender: true });
  }
  renderSellerClientsUI();
}
window.toggleSellerRouteMode = toggleSellerRouteMode;
window.onSellerManualBairroChange = onSellerManualBairroChange;

function captureSellerPortfolioState() {
  if (!document.getElementById('sellerClientsContent')) return;
  window._sellerSavedTab = window.sellerCurrentTab || 'list';
  const bairroEl = document.getElementById('sellerClientBairro');
  if (bairroEl) window._sellerSavedBairro = bairroEl.value || '';
  const periodoEl = document.getElementById('sellerClientPeriodo');
  if (periodoEl) window._sellerSavedPeriodo = periodoEl.value || '';
  const searchEl = document.getElementById('sellerClientSearch');
  if (searchEl) window._sellerSavedSearch = searchEl.value || '';
  window._sellerRouteFilterEnabled = Boolean(window._sellerRouteFilterEnabled);
  window._sellerPortfolioScrollTop = window.scrollY || document.documentElement.scrollTop || document.body.scrollTop || 0;
}

function focusLastOrderedSellerClient(shouldHighlight = true) {
  const lastId = window._sellerLastOrderedClientId;
  if (lastId) {
    const safeId = (typeof CSS !== 'undefined' && typeof CSS.escape === 'function')
      ? CSS.escape(lastId)
      : String(lastId).replace(/"/g, '\\"');
    const el = document.querySelector(`#sellerClientsContent [data-client-id="${safeId}"]`);
    if (el) {
      requestAnimationFrame(() => {
        el.scrollIntoView({ block: 'center', behavior: 'auto' });
        window._sellerPortfolioScrollTop = window.scrollY || document.documentElement.scrollTop || document.body.scrollTop || 0;
        if (shouldHighlight) {
          el.classList.remove('seller-client-highlight');
          void el.offsetWidth;
          el.classList.add('seller-client-highlight');
          clearTimeout(el._sellerHighlightTimer);
          el._sellerHighlightTimer = setTimeout(() => {
            el.classList.remove('seller-client-highlight');
          }, 1600);
        }
      });
      return true;
    }
  }
  if (typeof window._sellerPortfolioScrollTop === 'number' && window._sellerPortfolioScrollTop > 0) {
    const savedTop = window._sellerPortfolioScrollTop;
    requestAnimationFrame(() => window.scrollTo(0, savedTop));
  }
  return false;
}

async function seller(tab = null) {
  window._editingOfflineQueueId = null;
  captureSellerPortfolioState();
  window.sellerCatalogMode = null;
  window.sellerCurrentTab = tab || window._sellerSavedTab || window.sellerCurrentTab || 'list';
  window._sellerSavedTab = window.sellerCurrentTab;
  window.sellerCrmRfmFilter = window.sellerCrmRfmFilter || 'ALL';

  let c, crm, routeRes;
  try {
    [c, crm, routeRes] = await Promise.all([
      api('/api/clients'),
      api('/api/crm/dashboard').catch(() => ({ summary: {}, items: [] })),
      api('/api/seller/personal-route').catch(() => ({ current: null }))
    ]);
    await offlinePut('kv', 'sellerClients', c.items || []);
    await offlinePut('kv', 'sellerCrm', crm);
    if (routeRes && 'current' in routeRes) {
      await offlinePut('kv', 'sellerPersonalRoute', routeRes.current || null);
    }
  } catch (e) {
    const cachedClients = await offlineGet('kv', 'sellerClients');
    const cachedCrm = await offlineGet('kv', 'sellerCrm');
    const cachedRoute = await offlineGet('kv', 'sellerPersonalRoute').catch(() => null);
    if (!cachedClients) throw e;
    c = { items: cachedClients, offline: true };
    crm = cachedCrm || { summary: {}, items: [] };
    routeRes = { current: cachedRoute || null };
  }
  window.sellerClients = (c.items || []).filter(x => x.id !== 'CLIENTE-BALCAO' && (me?.role !== 'seller' || !me?.id || x.vendedor_id === me.id));
  if (crm && Array.isArray(crm.items)) crm.items = crm.items.filter(x => x.id !== 'CLIENTE-BALCAO' && (me?.role !== 'seller' || !me?.id || x.vendedor_id === me.id));
  window.sellerCrmData = crm;
  if (routeRes && routeRes.current) {
    window._sellerPersonalRoute = routeRes.current;
    window._sellerRouteFilterEnabled = Boolean(routeRes.current.active && Array.isArray(routeRes.current.bairros) && routeRes.current.bairros.length);
  } else if (routeRes && 'current' in routeRes) {
    window._sellerPersonalRoute = null;
    window._sellerRouteFilterEnabled = false;
  }

  const bairros = Array.from(new Set(window.sellerClients.map(x => x.bairro).filter(Boolean))).sort();
  const savedBairro = !window._sellerRouteFilterEnabled && window._sellerSavedBairro && bairros.includes(window._sellerSavedBairro) ? window._sellerSavedBairro : '';
  window._sellerSavedBairro = savedBairro;
  const savedPeriodo = window._sellerSavedPeriodo || '';
  const savedSearch = window._sellerSavedSearch || '';

  const body = `
    <div class="mobile-shell">
      <div class="mobile-content">
        ${mobileHeader('Meus Clientes & CRM', `${esc(me.nome)} · Vendedor Externo`)}
        <div class="mobile-nav" style="margin-top:15px">
          <button class="btn primary" onclick="sellerNewClient()">＋ Adicionar cliente</button>
          <button class="btn" style="background:var(--xv-brand-blue,#021d60);color:#fff;border-color:transparent;font-weight:700;" onclick="sellerRefreshHome()">↻ Atualizar</button>
          <button class="btn" onclick="sellerCatalog()">🛒 Catálogo</button>
          <button class="btn" onclick="exportSellerCatalogPdf()">⇩ Exportar catálogo (PDF)</button>
          <button class="btn" onclick="exportSellerPortfolioPdf('client')">Portfólio (Cliente)</button>
          <button class="btn" onclick="exportSellerPortfolioPdf('noprice')">Portfólio (Sem Preços)</button>
          <button class="btn" onclick="sellerStock()">📦 Estoque</button>
          <button class="btn" onclick="sellerDashboard()">▦ Painel do mês</button>
          <button class="btn" onclick="sellerOrders()">▣ Pedidos</button>
          <button class="btn" onclick="sellerMyRoutes()">🚚 Minhas Rotas</button>
        </div>

        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-top:16px;margin-bottom:14px;">
          <div style="display:flex;gap:8px;align-items:center;">
            <button type="button" class="crm-tab-btn ${window.sellerCurrentTab === 'list' ? 'active' : ''}" onclick="window.sellerCurrentTab='list';window._sellerSavedTab='list';document.querySelectorAll('.crm-tab-btn').forEach(b=>b.classList.remove('active'));this.classList.add('active');renderSellerClientsUI()">
              📋 Cadastro & Carteira Geral
            </button>
            <button type="button" class="crm-tab-btn ${window.sellerCurrentTab === 'crm' ? 'active' : ''}" onclick="window.sellerCurrentTab='crm';window._sellerSavedTab='crm';document.querySelectorAll('.crm-tab-btn').forEach(b=>b.classList.remove('active'));this.classList.add('active');renderSellerClientsUI()">
              📊 Saúde da Carteira (CRM)
            </button>
          </div>
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <span id="sellerOfflineStatusBadge" class="seller-offline-bundle-badge" style="display:none"></span>
            <span class="muted" id="sellerClientCount" style="font-weight:750;font-size:13px;">${window.sellerClients.length} clientes na carteira</span>
          </div>
        </div>

        <div class="form" style="display:grid;grid-template-columns:1fr;gap:8px;margin-bottom:10px;">
          <input id="sellerClientSearch" class="search" value="${esc(savedSearch)}" placeholder="Buscar por cliente, endereço, bairro, telefone..." oninput="window._sellerSavedSearch=this.value;renderSellerClientsUI()">
          <div style="display:flex;gap:8px;">
            <select id="sellerClientBairro" class="search" style="flex:1;background:#fff;color:#172033;padding:8px;height:40px;border-radius:8px;border:1px solid #dbe3ec" onchange="onSellerManualBairroChange(this.value)">
              <option value="" ${savedBairro === '' ? 'selected' : ''}>Todos os bairros</option>
              ${bairros.map(b => `<option value="${esc(b)}" ${savedBairro === b ? 'selected' : ''}>${esc(b)}</option>`).join('')}
            </select>
            <select id="sellerClientPeriodo" class="search" style="flex:1;background:#fff;color:#172033;padding:8px;height:40px;border-radius:8px;border:1px solid #dbe3ec;display:${window.sellerCurrentTab === 'list' ? 'block' : 'none'}" onchange="window._sellerSavedPeriodo=this.value;renderSellerClientsUI()">
              <option value="" ${savedPeriodo === '' ? 'selected' : ''}>Qualquer período</option>
              <option value="7" ${savedPeriodo === '7' ? 'selected' : ''}>Últimos 7 dias</option>
              <option value="15" ${savedPeriodo === '15' ? 'selected' : ''}>De 8 a 15 dias</option>
              <option value="30" ${savedPeriodo === '30' ? 'selected' : ''}>De 16 a 30 dias</option>
              <option value="99" ${savedPeriodo === '99' ? 'selected' : ''}>+ 30 dias (ou nunca)</option>
            </select>
          </div>
        </div>
        ${renderSellerRouteControlBarHtml()}

        <div id="sellerClientsContent"></div>
      </div>
      ${bottom('clients')}
    </div>
  `;
  document.body.innerHTML = body;
  await loadSellerOfflineClientErrors().catch(() => []);
  renderSellerClientsUI();
  offlineGet('kv', 'sellerOfflineBundle').then(b => { if (b) updateSellerOfflineBadge(b); }).catch(() => { });
  if (navigator.onLine) {
    refreshSellerOfflineBundle(true).catch(() => { });
  }
  if (window._sellerPendingFocusAfterOrder) {
    window._sellerPendingFocusAfterOrder = false;
    focusLastOrderedSellerClient(true);
  } else if (window._sellerLastOrderedClientId) {
    focusLastOrderedSellerClient(false);
  } else if (typeof window._sellerPortfolioScrollTop === 'number' && window._sellerPortfolioScrollTop > 0) {
    const savedTop = window._sellerPortfolioScrollTop;
    requestAnimationFrame(() => window.scrollTo(0, savedTop));
  }
}

async function loadSellerOfflineClientErrors() {
  try {
    const rows = await offlineQueueGetAll();
    const errs = (rows || []).filter(q => q && q.path === '/api/clients' && q.sync_status === 'ERROR');
    window._sellerOfflineClientErrors = errs;
    return errs;
  } catch (_) {
    window._sellerOfflineClientErrors = [];
    return [];
  }
}

function renderSellerOfflineClientErrorsHtml(errors) {
  const list = Array.isArray(errors) ? errors : [];
  if (!list.length) return '';
  return list.map(item => {
    let payload = {};
    try { payload = JSON.parse(item.body || '{}'); } catch (_) { }
    const nome = payload.nome_fantasia || payload.razao_social || 'Cliente sem nome';
    const localidade = [payload.endereco, payload.bairro].filter(Boolean).join(' · ') || 'Endereço não informado';
    const motivo = item.sync_error || 'Erro ao sincronizar cadastro de cliente.';
    return `
      <div class="mobile-card" data-offline-client-error="${esc(item.id)}" style="border-left:4px solid #dc2626;background:#fef2f2;margin-bottom:12px;">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;flex-wrap:wrap;">
          <div style="flex:1;min-width:220px;">
            <div style="font-weight:800;color:#991b1b;font-size:13px;margin-bottom:4px;">⚠️ Cadastro de cliente rejeitado na sincronização</div>
            <div style="font-size:13px;font-weight:700;color:#1e293b;">${esc(nome)}</div>
            <div style="font-size:12px;color:#475569;margin-top:2px;">${esc(localidade)}</div>
            <div style="font-size:12px;color:#b91c1c;margin-top:6px;"><strong>Motivo:</strong> ${esc(motivo)}</div>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
            <button type="button" class="btn primary" style="font-size:12px;padding:6px 10px;" onclick="fixOfflineClientError('${esc(item.id)}')">✏️ Corrigir dados</button>
            <button type="button" class="btn danger" style="font-size:12px;padding:6px 10px;" onclick="discardOfflineClientError('${esc(item.id)}')">🗑️ Descartar</button>
          </div>
        </div>
      </div>
    `;
  }).join('');
}

async function fixOfflineClientError(queueId) {
  let item = null;
  try { item = await offlineQueueGet(queueId); } catch (_) { }
  if (!item) item = (window._sellerOfflineClientErrors || []).find(x => x.id === queueId) || null;
  let prefill = {};
  if (item?.body) {
    try { prefill = JSON.parse(item.body || '{}'); } catch (_) { }
  }
  return sellerNewClient({ prefill, replaceQueueId: queueId });
}

async function discardOfflineClientError(queueId) {
  try { await offlineQueueDelete(queueId); } catch (_) { }
  window._sellerOfflineClientErrors = (window._sellerOfflineClientErrors || []).filter(x => x.id !== queueId);
  if (typeof renderSellerClientsUI === 'function') renderSellerClientsUI();
  toastRole('Cadastro rejeitado removido da fila offline.');
}

window.loadSellerOfflineClientErrors = loadSellerOfflineClientErrors;
window.fixOfflineClientError = fixOfflineClientError;
window.discardOfflineClientError = discardOfflineClientError;

function renderSellerClientsUI() {
  const tab = window.sellerCurrentTab || 'list';
  const sq = normSearch($('#sellerClientSearch')?.value).trim();
  const bairro = $('#sellerClientBairro')?.value || '';
  const routeModeActive = Boolean(window._sellerRouteFilterEnabled && window._sellerPersonalRoute?.bairros?.length);
  const routeBairroSet = routeModeActive ? new Set(window._sellerPersonalRoute.bairros.map(b => normSearch(b).trim()).filter(Boolean)) : null;
  const periodoSelect = $('#sellerClientPeriodo');
  if (periodoSelect) periodoSelect.style.display = (tab === 'list' ? 'block' : 'none');

  const content = $('#sellerClientsContent');
  if (!content) return;
  const offlineClientErrorsHtml = `<div id="sellerOfflineClientErrors">${renderSellerOfflineClientErrorsHtml(window._sellerOfflineClientErrors || [])}</div>`;
  if (typeof offlineQueueGetAll === 'function' && typeof indexedDB !== 'undefined') {
    offlineQueueGetAll().then(rows => {
      const errs = (rows || []).filter(q => q && q.path === '/api/clients' && q.sync_status === 'ERROR');
      const prevKey = (window._sellerOfflineClientErrors || []).map(x => `${x.id}:${x.sync_error}`).join('|');
      const nextKey = errs.map(x => `${x.id}:${x.sync_error}`).join('|');
      if (prevKey !== nextKey) {
        window._sellerOfflineClientErrors = errs;
        const host = $('#sellerOfflineClientErrors');
        if (host) host.innerHTML = renderSellerOfflineClientErrorsHtml(errs);
      }
    }).catch(() => { });
  }

  if (tab === 'crm') {
    const crm = window.sellerCrmData || { summary: {}, items: [] };
    const rfmFilter = window.sellerCrmRfmFilter || 'ALL';
    let filtered = crm.items || [];

    if (rfmFilter !== 'ALL') {
      if (rfmFilter === 'EM_RISCO') filtered = filtered.filter(x => x.status_rfm === 'EM_RISCO');
      else if (rfmFilter === 'VIP') filtered = filtered.filter(x => x.status_rfm === 'VIP');
      else if (rfmFilter === 'ATIVO') filtered = filtered.filter(x => x.status_rfm === 'ATIVO');
      else if (rfmFilter === 'INATIVO') filtered = filtered.filter(x => x.status_rfm === 'INATIVO');
      else if (rfmFilter === 'NOVO') filtered = filtered.filter(x => x.status_rfm === 'NOVO');
    }

    if (routeBairroSet) {
      filtered = filtered.filter(x => routeBairroSet.has(normSearch(x.bairro).trim()));
    } else if (bairro) {
      filtered = filtered.filter(x => x.bairro === bairro);
    }

    if (sq) {
      filtered = filtered.filter(x =>
        normSearch(x.razao_social).includes(sq) ||
        normSearch(x.nome_fantasia).includes(sq) ||
        normSearch(x.cnpj_cpf).includes(sq) ||
        normSearch(x.telefone).includes(sq) ||
        normSearch(x.endereco).includes(sq) ||
        normSearch(x.bairro).includes(sq) ||
        normSearch(x.cidade).includes(sq)
      );
    }

    const s = crm.summary || {};
    const countEl = $('#sellerClientCount');
    if (countEl) countEl.textContent = `${filtered.length} de ${crm.items?.length || window.sellerClients.length} clientes filtrados`;

    content.innerHTML = offlineClientErrorsHtml + `
      <div class="grid" style="margin-bottom:16px;">
        <div class="mobile-card kpi" style="border-top:4px solid #021D60;">
          <div style="font-size:13px;color:#8193a9;margin-bottom:4px;">👥 Carteira de Clientes</div>
          <div class="v">${s.total_clientes || 0}</div>
          <div style="font-size:11px;color:#64748b;margin-top:4px;">${s.taxa_saude_carteira || 0}% de saúde da base</div>
        </div>
        <div class="mobile-card kpi" style="border-top:4px solid #021D60;">
          <div style="font-size:13px;color:#8193a9;margin-bottom:4px;">🟢 Recorrentes Ativos (≤15d)</div>
          <div class="v" style="color:#10b981;">${s.ativos || 0}</div>
          <div style="font-size:11px;color:#10b981;margin-top:4px;">Comprando no ciclo ideal</div>
        </div>
        <div class="mobile-card kpi" style="border-top:4px solid #021D60;">
          <div style="font-size:13px;color:#8193a9;margin-bottom:4px;">⚠️ Em Risco / Churn (16–45d)</div>
          <div class="v" style="color:#f59e0b;">${s.em_risco || 0}</div>
          <div style="font-size:11px;color:#d97706;margin-top:4px;">Atenção: ciclo de recompra atrasado</div>
        </div>
        <div class="mobile-card kpi" style="border-top:4px solid #021D60;">
          <div style="font-size:13px;color:#8193a9;margin-bottom:4px;">🔴 Inativos / Dormientes (>45d)</div>
          <div class="v" style="color:#ef4444;">${s.inativos || 0}</div>
          <div style="font-size:11px;color:#ef4444;margin-top:4px;">Requerem reativação urgente</div>
        </div>
        <div class="mobile-card kpi" style="border-top:4px solid #021D60;">
          <div style="font-size:13px;color:#8193a9;margin-bottom:4px;">⭐ Clientes VIPs</div>
          <div class="v" style="color:#8b5cf6;">${s.vips || 0}</div>
          <div style="font-size:11px;color:#8b5cf6;margin-top:4px;">Alto faturamento e frequência</div>
        </div>
        <div class="mobile-card kpi" style="border-top:4px solid #021D60;">
          <div style="font-size:13px;color:#8193a9;margin-bottom:4px;">💰 Ticket Médio Geral</div>
          <div class="v" style="font-size:22px;">${money(s.ticket_medio || 0)}</div>
          <div style="font-size:11px;color:#64748b;margin-top:4px;">Média por pedido concluído</div>
        </div>
      </div>

      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:14px;">
        <span style="font-size:12px;color:#64748b;font-weight:800;">Filtro RFM:</span>
        <button type="button" class="crm-filter-pill ${rfmFilter === 'ALL' ? 'active' : ''}" onclick="window.sellerCrmRfmFilter='ALL';renderSellerClientsUI()">Todos (${s.total_clientes || 0})</button>
        <button type="button" class="crm-filter-pill ${rfmFilter === 'EM_RISCO' ? 'active' : ''}" style="border-color:#f59e0b;color:${rfmFilter === 'EM_RISCO' ? '#fff' : '#b45309'}" onclick="window.sellerCrmRfmFilter='EM_RISCO';renderSellerClientsUI()">⚠️ Em Risco (${s.em_risco || 0})</button>
        <button type="button" class="crm-filter-pill ${rfmFilter === 'VIP' ? 'active' : ''}" style="border-color:#8b5cf6;color:${rfmFilter === 'VIP' ? '#fff' : '#6d28d9'}" onclick="window.sellerCrmRfmFilter='VIP';renderSellerClientsUI()">⭐ VIPs (${s.vips || 0})</button>
        <button type="button" class="crm-filter-pill ${rfmFilter === 'ATIVO' ? 'active' : ''}" style="border-color:#10b981;color:${rfmFilter === 'ATIVO' ? '#fff' : '#047857'}" onclick="window.sellerCrmRfmFilter='ATIVO';renderSellerClientsUI()">🟢 Ativos (${s.ativos || 0})</button>
        <button type="button" class="crm-filter-pill ${rfmFilter === 'INATIVO' ? 'active' : ''}" style="border-color:#ef4444;color:${rfmFilter === 'INATIVO' ? '#fff' : '#b91c1c'}" onclick="window.sellerCrmRfmFilter='INATIVO';renderSellerClientsUI()">🔴 Inativos (${s.inativos || 0})</button>
        <button type="button" class="crm-filter-pill ${rfmFilter === 'NOVO' ? 'active' : ''}" onclick="window.sellerCrmRfmFilter='NOVO';renderSellerClientsUI()">Novos (${s.novos || 0})</button>
      </div>

      <div class="tablewrap">
        <table class="table">
          <thead>
            <tr>
              <th>Cliente / Razão Social</th>
              <th>Status RFM</th>
              <th>Recência (Última Compra)</th>
              <th>Pedidos & Faturamento</th>
              <th>Mix Habitual (Top Produtos)</th>
              <th>Último Contato CRM</th>
              <th style="text-align:right;">Ações Rápidas</th>
            </tr>
          </thead>
          <tbody>
            ${filtered.map(x => {
      const days = x.dias_sem_comprar;
      let recBadge = '<span class="badge" style="background:#e2e8f0;color:#64748b;">Nunca comprou</span>';
      if (days !== null && days !== undefined) {
        if (days <= 7) recBadge = `<span class="badge" style="background:rgba(34,197,94,0.15);color:#16a34a;">Há ${days} dia(s)</span>`;
        else if (days <= 15) recBadge = `<span class="badge" style="background:rgba(59,130,246,0.15);color:#2563eb;">Há ${days} dias</span>`;
        else if (days <= 45) recBadge = `<span class="badge" style="background:rgba(245,158,11,0.18);color:#d97706;animation:pulse-lead 2s infinite;">Há ${days} dias</span>`;
        else recBadge = `<span class="badge" style="background:rgba(239,68,68,0.15);color:#dc2626;">Há ${days} dias</span>`;
      }

      let rfmClass = 'crm-badge-ativo';
      let rfmLabel = '🟢 Ativo';
      if (x.status_rfm === 'VIP') { rfmClass = 'crm-badge-vip'; rfmLabel = '⭐ VIP'; }
      else if (x.status_rfm === 'EM_RISCO') { rfmClass = 'crm-badge-risco'; rfmLabel = '⚠️ Em Risco'; }
      else if (x.status_rfm === 'INATIVO') { rfmClass = 'crm-badge-inativo'; rfmLabel = '🔴 Inativo'; }
      else if (x.status_rfm === 'NOVO') { rfmClass = 'crm-badge-novo'; rfmLabel = '🆕 Novo'; }

      const topChips = (x.top_produtos || []).slice(0, 2).map(p => `<span class="crm-product-tag">${esc(p)}</span>`).join('') || '<span class="muted" style="font-size:11px;">Sem mix ainda</span>';
      const lastIntText = x.ultima_interacao ? `<small style="display:block;color:#1e293b;max-width:210px;white-space:normal;line-height:1.3;"><b>${esc(x.ultima_interacao.tipo)}:</b> ${esc(x.ultima_interacao.descricao.slice(0, 45))}${x.ultima_interacao.descricao.length > 45 ? '...' : ''}</small>` : '<small class="muted">Nenhum registro</small>';

      return `
                <tr data-client-id="${esc(x.id)}">
                  <td>
                    <button class="btn" style="text-align:left;padding:4px 8px;font-size:13px;" onclick="sellerClientProfile('${x.id}')">
                      <strong>${esc(x.razao_social || x.nome_fantasia)}</strong>
                    </button>
                    <div style="font-size:11px;color:#64748b;margin-top:3px;">
                      ${esc(x.bairro || x.cidade || 'Sem bairro')}${x.telefone ? ' · ' + esc(x.telefone) : ''}
                    </div>
                    ${x.endereco ? `<div style="font-size:11px;color:#64748b;margin-top:2px;">${esc(x.endereco)}</div>` : ''}
                  </td>
                  <td><span class="crm-badge-rfm ${rfmClass}">${rfmLabel}</span></td>
                  <td>${recBadge}</td>
                  <td>
                    <strong>${money(x.faturamento_total)}</strong>
                    <div style="font-size:11px;color:#64748b;margin-top:2px;">${x.total_pedidos} pedido(s) · Méd: ${money(x.ticket_medio)}</div>
                  </td>
                  <td style="max-width:220px;white-space:normal;">${topChips}</td>
                  <td>${lastIntText}</td>
                  <td style="text-align:right;">
                    <div style="display:inline-flex;gap:5px;align-items:center;flex-wrap:wrap;justify-content:flex-end;">
                      <button class="btn-crm-wpp" title="Conversar no WhatsApp com mensagem inteligente de reposição" onclick="openCrmWhatsApp('${x.telefone || ''}', parseJsonArg('${jsonArg(x.razao_social || x.nome_fantasia)}'), ${days !== null && days !== undefined ? days : 'null'}, parseJsonArg('${jsonArg(JSON.stringify(x.top_produtos || []))}'))">📲 WhatsApp</button>
                      <button class="btn" title="Repetir último pedido" style="padding:6px 9px;font-size:12px;" onclick="sellerRepeatClient('${x.id}')">↻ Repetir</button>
                      <button class="btn" title="Linha do Tempo CRM e Registro de Contatos" style="padding:6px 9px;font-size:12px;" onclick="crmInteractionsModal('${x.id}', parseJsonArg('${jsonArg(x.razao_social || x.nome_fantasia)}'))">📝 CRM</button>
                      <button class="btn" title="Editar dados cadastrais do cliente" style="padding:6px 9px;font-size:12px;background:#e0f2fe;color:#0369a1;border-color:#bae6fd;font-weight:700;" onclick="sellerEditClient('${x.id}')">✏️ Editar</button>
                      <button class="btn primary" title="Novo Pedido" style="padding:6px 10px;font-size:12px;" onclick="sellerNewOrder('${x.id}')">＋ Pedido</button>
                      <button class="btn danger" title="Excluir este cliente da carteira" style="padding:6px 9px;font-size:12px;" onclick="sellerDeleteClient('${x.id}', parseJsonArg('${jsonArg(x.razao_social || x.nome_fantasia)}'))">🗑️</button>
                    </div>
                  </td>
                </tr>
              `;
    }).join('') || '<tr><td colspan="7" class="empty-state">Nenhum cliente encontrado com os filtros selecionados.</td></tr>'}
          </tbody>
        </table>
      </div>
    `;
  } else {
    // Tab Listagem Geral Clássica
    const periodo = $('#sellerClientPeriodo')?.value || '';
    const now = Date.now();
    const msInDay = 86400000;
    const filtered = (window.sellerClients || []).filter(c => {
      if (sq && !normSearch(c.razao_social).includes(sq) && !normSearch(c.nome_fantasia).includes(sq) && !normSearch(c.cnpj_cpf).includes(sq) && !normSearch(c.telefone).includes(sq) && !normSearch(c.endereco).includes(sq) && !normSearch(c.bairro).includes(sq)) return false;
      if (routeBairroSet) {
        if (!routeBairroSet.has(normSearch(c.bairro).trim())) return false;
      } else if (bairro && c.bairro !== bairro) {
        return false;
      }
      if (periodo) {
        if (!c.ultima_compra) {
          if (periodo !== '99') return false;
        } else {
          const t = c.ultima_compra.includes('T') ? c.ultima_compra : (c.ultima_compra.replace(' ', 'T') + 'Z');
          const days = (now - new Date(t).getTime()) / msInDay;
          if (periodo === '7' && days > 7) return false;
          if (periodo === '15' && (days <= 7 || days > 15)) return false;
          if (periodo === '30' && (days <= 15 || days > 30)) return false;
          if (periodo === '99' && days <= 30) return false;
        }
      }
      return true;
    });

    const countEl = $('#sellerClientCount');
    if (countEl) countEl.textContent = `${filtered.length} de ${window.sellerClients.length} clientes na carteira`;

    content.innerHTML = offlineClientErrorsHtml + `
      <div id="sellerClientList">
        ${filtered.map(x => `
          <article class="mobile-card client-card" data-client-id="${esc(x.id)}">
            <div class="client-icon">🛒</div>
            <div>
              <h3>${esc(x.razao_social || x.nome_fantasia)}</h3>
              <div class="muted">${esc(x.bairro || x.cidade || 'Bairro não informado')}</div>
              <div class="muted" style="font-size:11px;">${esc(x.endereco || 'Endereço não informado')}${x.telefone ? ' · Tel: ' + esc(x.telefone) : ''}</div>
              ${x.ultima_compra ? `<div class="muted" style="font-size:11px;margin-top:4px;color:#a26a0c;font-weight:700">Última compra: ${new Date(x.ultima_compra.includes('T') ? x.ultima_compra : (x.ultima_compra.replace(' ', 'T') + 'Z')).toLocaleDateString('pt-BR')}</div>` : `<div class="muted" style="font-size:11px;margin-top:4px;font-weight:700">Nunca comprou</div>`}
            </div>
            <div class="client-actions" style="flex-wrap:wrap;gap:6px;">
              <button class="btn" style="font-size:12px;padding:6px 10px;" onclick="crmInteractionsModal('${x.id}', parseJsonArg('${jsonArg(x.razao_social || x.nome_fantasia)}'))">📝 CRM</button>
              <button class="btn" style="font-size:12px;padding:6px 10px;" onclick="sellerRepeatClient('${x.id}')">↻ Repetir</button>
              <button class="btn" style="font-size:12px;padding:6px 10px;" onclick="sellerClientProfile('${x.id}')">Perfil</button>
              <button class="btn" style="font-size:12px;padding:6px 10px;background:#e0f2fe;color:#0369a1;border-color:#bae6fd;font-weight:700;" onclick="sellerEditClient('${x.id}')">✏️ Editar</button>
              <button class="btn primary" style="font-size:12px;padding:6px 10px;" onclick="sellerNewOrder('${x.id}')">Novo pedido ›</button>
              <button class="btn danger" style="font-size:12px;padding:6px 10px;" onclick="sellerDeleteClient('${x.id}', parseJsonArg('${jsonArg(x.razao_social || x.nome_fantasia)}'))" title="Excluir este cliente da carteira">🗑️ Excluir</button>
            </div>
          </article>
        `).join('') || '<div class="empty-state">Nenhum cliente encontrado.</div>'}
      </div>
    `;
  }
}
window.sellerFilterClients = renderSellerClientsUI;
window.renderSellerClientsUI = renderSellerClientsUI;

async function sellerRefreshCrm() {
  try {
    toastRole('Atualizando CRM da carteira...');
    const [c, crm, routeRes] = await Promise.all([
      api('/api/clients'),
      api('/api/crm/dashboard').catch(() => ({ summary: {}, items: [] })),
      api('/api/seller/personal-route').catch(() => null)
    ]);
    const prevScrollTop = window.scrollY || document.documentElement.scrollTop || document.body.scrollTop || 0;
    window._sellerPortfolioScrollTop = prevScrollTop;
    window.sellerClients = (c.items || []).filter(x => x.id !== 'CLIENTE-BALCAO' && (me?.role !== 'seller' || !me?.id || x.vendedor_id === me.id));
    if (crm && Array.isArray(crm.items)) crm.items = crm.items.filter(x => x.id !== 'CLIENTE-BALCAO' && (me?.role !== 'seller' || !me?.id || x.vendedor_id === me.id));
    window.sellerCrmData = crm;
    if (routeRes && 'current' in routeRes) {
      window._sellerPersonalRoute = routeRes.current || null;
      window._sellerRouteFilterEnabled = Boolean(routeRes.current?.active && routeRes.current?.bairros?.length);
      try { await offlinePut('kv', 'sellerPersonalRoute', routeRes.current || null); } catch (_) { }
      updateSellerRouteControlBarUI();
    }
    await offlinePut('kv', 'sellerClients', window.sellerClients);
    await offlinePut('kv', 'sellerCrm', window.sellerCrmData);
    renderSellerClientsUI();
    if (window._sellerPendingFocusAfterOrder) {
      window._sellerPendingFocusAfterOrder = false;
      focusLastOrderedSellerClient(true);
    } else if (prevScrollTop > 0) {
      requestAnimationFrame(() => window.scrollTo(0, prevScrollTop));
    } else if (window._sellerLastOrderedClientId) {
      focusLastOrderedSellerClient(false);
    }
    toastRole('CRM e carteira atualizados!');
  } catch (err) {
    toastRole(err.message, true);
  }
}
window.sellerRefreshCrm = sellerRefreshCrm;

async function sellerCatalog() { captureSellerPortfolioState(); let p, s, cats; try { [p, s, cats] = await Promise.all([api('/api/products'), api('/api/seller/stock'), api('/api/categories')]); await offlinePut('kv', 'sellerCatalogProducts', p.items); await offlinePut('kv', 'sellerCatalogStock', s.items); await offlinePut('kv', 'sellerCategories', cats) } catch (e) { const cp = await offlineGet('kv', 'sellerCatalogProducts'); const cs = await offlineGet('kv', 'sellerCatalogStock'); const ccats = await offlineGet('kv', 'sellerCategories'); if (!cp || !cs || !ccats) throw e; p = { items: cp }; s = { items: cs }; cats = ccats } const sm = new Map(s.items.map(x => [x.id, x])); const products = p.items.map(x => ({ ...x, ...(sm.get(x.id) || {}) })); window.sellerCatalogItems = products; window.sellerCategories = cats.categorias; window.sellerSubcategories = cats.subcategorias; window.sellerCatalogMode = 'DEMO'; window._sellerBackNavLevel = 'CATEGORIES'; window.sellerCurrentCatId = ''; window.sellerCurrentSubId = ''; document.body.innerHTML = `<div class="mobile-shell"><div class="mobile-content">${mobileHeader('Catálogo', `${esc(me.nome)} · Demonstrativo`)}<div class="mobile-nav" style="margin-top:15px"><button class="btn" onclick="seller()">← Voltar</button><button class="btn primary" onclick="exportSellerCatalogPdf()">⇩ Exportar catálogo completo (PDF)</button><button class="btn" onclick="exportSellerPortfolioPdf('client')">Portfólio (Cliente)</button><button class="btn" onclick="exportSellerPortfolioPdf('noprice')">Portfólio (Sem Preços)</button></div><div id="sellerCatalogRoot"></div></div></div>`; sellerShowCategories(); initSellerScrollFloatingBack() }
function clearSellerSearchDebounce() {
  if (window._sellerSearchDebounceTimer) {
    clearTimeout(window._sellerSearchDebounceTimer);
    window._sellerSearchDebounceTimer = null;
  }
}
function sellerShowCategories() {
  clearSellerSearchDebounce();
  window._sellerBackNavLevel = 'CATEGORIES';
  window.sellerCurrentCatId = '';
  window.sellerCurrentSubId = '';
  const cats = window.sellerCategories || [];
  const html = cats.length ? `<div class="grid" style="margin-top:14px;margin-bottom:24px;">${cats.map(c => `<div class="mobile-card" style="cursor:pointer" onclick="sellerShowSubcategories('${c.id}')"><h3>${esc(c.nome)}</h3><p class="muted">${esc(c.descricao || '')}</p></div>`).join('')}</div>` : '';
  $('#sellerCatalogRoot').innerHTML = `<div class="section-title"><h2>Catálogo por Categoria</h2></div>${html}<div class="section-title"><h2>Todos os Produtos</h2></div><input id="sellerCatSearchAll" class="search" style="margin-bottom:14px;background:#fff;color:#172033;border-color:#dbe3ec" placeholder="Pesquisar produto..." oninput="sellerFilterAll(this)"><div id="sellerProducts" class="product-grid"></div>`;
  const items = window.sellerCatalogMode === 'DEMO' ? window.sellerCatalogItems : window.sellerProducts;
  if (window.sellerCatalogMode === 'DEMO') sellerCatalogRender(items);
  else sellerRender(items);
  updateSellerScrollFloatingBackLabel();
}
function _runSellerFilterAll(input) {
  const q = normSearch(input?.value).trim();
  const items = window.sellerCatalogMode === 'DEMO' ? window.sellerCatalogItems : window.sellerProducts;
  const filtered = !q ? (items || []) : (items || []).filter(p => productSearchHaystack(p).includes(q));
  if (window.sellerCatalogMode === 'DEMO') sellerCatalogRender(filtered);
  else sellerRender(filtered);
}
function sellerFilterAll(input, opts) {
  const q = normSearch(input?.value).trim();
  clearSellerSearchDebounce();
  if (!q || opts?.immediate) {
    _runSellerFilterAll(input);
    return;
  }
  window._sellerSearchDebounceTimer = setTimeout(() => {
    window._sellerSearchDebounceTimer = null;
    _runSellerFilterAll(input);
  }, 140);
}
function sellerShowSubcategories(catId) {
  clearSellerSearchDebounce();
  const cat = window.sellerCategories.find(c => c.id === catId);
  const subs = (window.sellerSubcategories || []).filter(s => s.categoria_id === catId);
  window._sellerBackNavLevel = 'SUBCATEGORIES';
  window.sellerCurrentCatId = catId;
  window.sellerCurrentSubId = '';
  const allItems = window.sellerCatalogMode === 'DEMO' ? window.sellerCatalogItems : window.sellerProducts;
  const catItems = (allItems || []).filter(p => p.categoria_id === catId);
  $('#sellerCatalogRoot').innerHTML = `<div class="mobile-nav" style="margin-bottom:14px"><button class="btn" onclick="sellerShowCategories()">← Voltar às categorias</button></div><div class="section-title"><h2>Subcategorias de ${esc(cat?.nome || '')}</h2><span class="muted">${catItems.length} produtos</span></div><div class="grid" style="margin-top:14px;margin-bottom:20px;"><div class="mobile-card" style="cursor:pointer;border-left:4px solid #f97316" onclick="sellerShowProductsSub('','Todos os Produtos (${catItems.length})','${catId}')"><h3>Todos os Produtos</h3><p class="muted">Ver todos os produtos de ${esc(cat?.nome || '')}</p></div>${subs.length ? subs.map(s => { const cnt = (allItems || []).filter(p => p.subcategoria_id === s.id).length; return `<div class="mobile-card" style="cursor:pointer" onclick="sellerShowProductsSub('${s.id}','${esc(s.nome).replace(/'/g, "\\'").replace(/"/g, "&quot;")}','${catId}')"><h3>${esc(s.nome)}</h3><p class="muted">${cnt} produtos</p></div>` }).join('') : '<p class="muted">Nenhuma subcategoria.</p>'}</div><div class="section-title"><h2>Produtos em ${esc(cat?.nome || '')}</h2></div><div id="sellerProducts" class="product-grid" style="margin-top:14px"></div>`;
  if (window.sellerCatalogMode === 'DEMO') sellerCatalogRender(catItems);
  else sellerRender(catItems);
  window.scrollTo({ top: 0, behavior: 'smooth' });
  updateSellerScrollFloatingBackLabel();
}
function sellerShowProductsSub(subId, subName, catId) {
  clearSellerSearchDebounce();
  window._sellerBackNavLevel = 'PRODUCTS_SUB';
  window.sellerCurrentSubId = subId;
  window.sellerCurrentCatId = catId;
  $('#sellerCatalogRoot').innerHTML = `<div class="mobile-nav" style="margin-bottom:14px;display:flex;gap:8px"><button class="btn" onclick="sellerShowSubcategories('${catId || ''}')">← Subcategorias</button><button class="btn" onclick="sellerShowCategories()">🏠 Categorias</button></div><div class="section-title"><h2>${esc(subName)}</h2></div><div class="form" style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:14px;"><input id="sellerSubSearch" class="search" style="grid-column:1/-1" placeholder="Pesquisar produto..." oninput="sellerFilterSub()"><div class="field"><label>Menor preço (R$)</label><input type="number" step="0.01" min="0" id="sellerSubMin" class="search" placeholder="0,00" oninput="sellerFilterSub()"></div><div class="field"><label>Maior preço (R$)</label><input type="number" step="0.01" min="0" id="sellerSubMax" class="search" placeholder="Sem limite" oninput="sellerFilterSub()"></div><div style="grid-column:1/-1;display:flex;gap:8px;margin-top:4px;"><button type="button" class="btn" onclick="const s=$('#sellerSubSearch');if(s)s.value='';const mn=$('#sellerSubMin');if(mn)mn.value='';const mx=$('#sellerSubMax');if(mx)mx.value='';sellerFilterSub({ immediate: true })">Limpar filtros</button></div></div><div id="sellerProducts" class="product-grid" style="margin-top:14px"></div>`;
  sellerFilterSub({ immediate: true });
  window.scrollTo({ top: 0, behavior: 'smooth' });
  updateSellerScrollFloatingBackLabel();
}
function _runSellerFilterSub() {
  const searchEl = $('#sellerSubSearch') || $('#sellerCatSearchSub');
  const q = normSearch(searchEl?.value).trim();
  const minRaw = $('#sellerSubMin')?.value;
  const maxRaw = $('#sellerSubMax')?.value;
  const min = minRaw !== '' && minRaw != null ? Number(minRaw) : 0;
  const max = maxRaw !== '' && maxRaw != null ? Number(maxRaw) : Infinity;
  const subId = window.sellerCurrentSubId;
  const catId = window.sellerCurrentCatId;
  const items = window.sellerCatalogMode === 'DEMO' ? window.sellerCatalogItems : window.sellerProducts;
  const filtered = (items || []).filter(x => {
    if (catId && x.categoria_id !== catId) return false;
    if (subId && x.subcategoria_id !== subId) return false;
    const price = Number(x.promocao_preco != null ? x.promocao_preco : (x.preco_aplicado ?? x.preco_base));
    if (price < min || price > max) return false;
    if (q && !productSearchHaystack(x).includes(q)) return false;
    return true;
  });
  if (window.sellerCatalogMode === 'DEMO') sellerCatalogRender(filtered);
  else sellerRender(filtered);
}
function sellerFilterSub(opts) {
  const searchEl = $('#sellerSubSearch') || $('#sellerCatSearchSub');
  const q = normSearch(searchEl?.value).trim();
  clearSellerSearchDebounce();
  if (!q || opts?.immediate) {
    _runSellerFilterSub();
    return;
  }
  window._sellerSearchDebounceTimer = setTimeout(() => {
    window._sellerSearchDebounceTimer = null;
    _runSellerFilterSub();
  }, 140);
}
function sellerCatalogRender(items) { const el = $('#sellerProducts') || $('#sellerCatalogList'); if (el) el.innerHTML = items.map(p => { const tName = esc(p.tabela_preco_nome || p.tabela_nome || 'Oferta'); return `<article class="product-card">${productThumbHtml(p, p.marca || 'PRODUTO')}<h4>${esc(p.nome)}</h4><div class="muted">${esc(p.tamanho || p.sabor || p.sku || '')}</div>${p.preco_tabela != null ? `<div class="promo-label">🏷️ ${tName}: ${money(p.preco_tabela)}${Number(p.quantidade_minima) > 1 ? ` a partir de ${p.quantidade_minima} un.` : ''}</div>` : ''}<div class="product-price">${money(p.preco_aplicado ?? p.preco_base)}</div>${Number(p.esgotado) ? '<div class="promo-label" style="background:#b42318">ESGOTADO</div><button class="btn" disabled>Indisponível</button>' : ''}</article>` }).join('') }
async function sellerDashboard(filterYm) { window.sellerCatalogMode = null; captureSellerPortfolioState(); try { const url = '/api/seller/dashboard/monthly' + (filterYm ? '?mes=' + encodeURIComponent(filterYm) : ''); const x = await api(url); const ymParts = (x.ano_mes || new Date().toISOString().slice(0, 7)).split('-').map(Number); const curYear = ymParts[0] || new Date().getFullYear(); const curMonth = ymParts[1] || (new Date().getMonth() + 1); const meses = [{ v: 1, l: '01 - Jan' }, { v: 2, l: '02 - Fev' }, { v: 3, l: '03 - Mar' }, { v: 4, l: '04 - Abr' }, { v: 5, l: '05 - Mai' }, { v: 6, l: '06 - Jun' }, { v: 7, l: '07 - Jul' }, { v: 8, l: '08 - Ago' }, { v: 9, l: '09 - Set' }, { v: 10, l: '10 - Out' }, { v: 11, l: '11 - Nov' }, { v: 12, l: '12 - Dez' }]; const anos = [2024, 2025, 2026, 2027, 2028, 2029, 2030]; document.body.innerHTML = `<div class="mobile-shell"><div class="mobile-content">${mobileHeader('Painel do mês', `${esc(me.nome)} · Vendas do mês`)}<div class="mobile-nav" style="margin-top:15px"><button class="btn" onclick="seller()">← Minha carteira</button><button class="btn" onclick="sellerOrders()">▣ Pedidos</button><button class="btn primary" onclick="sellerDashboard('${filterYm || ''}')">↻ Atualizar</button></div><div class="mobile-card" style="margin-top:12px;display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap"><span style="font-size:13px;font-weight:700">📅 Filtrar Mês/Ano:</span><div style="display:flex;gap:6px"><select id="sellerSelfMonth" class="search" style="padding:6px 10px;font-size:13px;border-radius:8px" onchange="sellerDashboard($('#sellerSelfYear').value+'-'+String(this.value).padStart(2,'0'))">${meses.map(m => `<option value="${m.v}" ${m.v === curMonth ? 'selected' : ''}>${m.l}</option>`).join('')}</select><select id="sellerSelfYear" class="search" style="padding:6px 10px;font-size:13px;border-radius:8px" onchange="sellerDashboard(this.value+'-'+String($('#sellerSelfMonth').value).padStart(2,'0'))">${anos.map(y => `<option value="${y}" ${y === curYear ? 'selected' : ''}>${y}</option>`).join('')}</select></div></div><div class="grid" style="margin-top:12px"><div class="mobile-card"><small class="muted">Pedidos no mês (${esc(x.mes)})</small><h2>${Number(x.pedidos || 0)}</h2></div><div class="mobile-card"><small class="muted">Valor total dos pedidos (${esc(x.mes)})</small><h2 class="orange">${money(x.valor_total)}</h2><p class="muted" style="font-size:16px">Valor dos pedidos emitidos, não apenas pagamentos recebidos.</p></div></div><div class="mobile-card" style="margin-top:12px"><strong>${esc(x.mes || 'Mês atual')}</strong><p class="muted">Considera os pedidos emitidos por você e os pedidos da sua carteira de clientes neste mês.</p></div></div>${bottom('home')}</div>` } catch (e) { alert(e.message) } }
async function sellerMyRoutes() {
  window.sellerCatalogMode = null;
  captureSellerPortfolioState();
  try {
    let routeRes = { current: null }, cityRes = { items: [] };
    try {
      [routeRes, cityRes] = await Promise.all([
        api('/api/seller/personal-route').catch(() => ({ current: window._sellerPersonalRoute || null })),
        api('/api/city-bairros').catch(() => ({ items: [] }))
      ]);
      if (routeRes && 'current' in routeRes) await offlinePut('kv', 'sellerPersonalRoute', routeRes.current || null);
      if (Array.isArray(cityRes?.items) && cityRes.items.length) await offlinePut('kv', 'sellerCityBairros', cityRes.items);
    } catch (_) {
      routeRes = { current: await offlineGet('kv', 'sellerPersonalRoute').catch(() => window._sellerPersonalRoute || null) };
      cityRes = { items: await offlineGet('kv', 'sellerCityBairros').catch(() => []) };
    }
    const current = routeRes?.current || window._sellerPersonalRoute || null;
    if (current) {
      window._sellerPersonalRoute = current;
      window._sellerRouteFilterEnabled = Boolean(current.active && current.bairros?.length);
    }
    const clientBairros = (window.sellerClients || []).map(c => c.bairro).filter(Boolean);
    const currentBairros = Array.isArray(current?.bairros) ? current.bairros : [];
    const bairroMap = new Map();
    [...(cityRes?.items || []), ...clientBairros, ...currentBairros].forEach(b => {
      const val = String(b || '').trim();
      if (!val || val.toLowerCase() === 'sem bairro') return;
      const key = normSearch(val);
      if (!bairroMap.has(key)) bairroMap.set(key, val);
    });
    const allBairros = Array.from(bairroMap.values()).sort((a, b) => a.localeCompare(b, 'pt-BR'));
    const jsDay = new Date().getDay();
    const selectedDia = current && Number.isInteger(Number(current.dia_semana)) ? Number(current.dia_semana) : jsDay;
    const selectedSet = new Set(currentBairros.map(b => normSearch(b)));
    const curDayInfo = current ? getSellerRouteDayInfo(current.dia_semana) : null;

    const summaryHtml = current ? `
      <div class="mobile-card" style="margin-bottom:14px;border-left:4px solid ${current.active ? '#fd5e02' : '#64748b'}">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
          <div>
            <small class="muted">Rota atual salva</small>
            <h3 style="margin:2px 0">${esc(curDayInfo.label)} · ${current.bairros.length} ${current.bairros.length === 1 ? 'bairro' : 'bairros'}</h3>
          </div>
          <span class="badge" style="background:${current.active ? '#fff7ed' : '#f1f5f9'};color:${current.active ? '#c2410c' : '#475569'};border:1px solid ${current.active ? '#fdba74' : '#cbd5e1'}">${current.active ? 'Ativa na carteira' : 'Pausada (modo normal)'}</span>
        </div>
        <div class="muted" style="margin-top:8px;font-size:13px">${current.bairros.map(b => esc(b)).join(' · ')}</div>
      </div>
    ` : '<div class="mobile-card" style="margin-bottom:14px"><span class="muted">Nenhuma rota programada ainda. Selecione um dia e os bairros abaixo se desejar filtrar sua carteira automaticamente, ou mantenha o modo normal.</span></div>';

    document.body.innerHTML = `
      <div class="mobile-shell">
        <div class="mobile-content">
          ${mobileHeader('Minhas Rotas', `${esc(me.nome)} · Minha Programação`)}
          <div class="mobile-nav" style="margin-top:15px">
            <button class="btn" onclick="seller()">← Voltar</button>
            <button class="btn primary" onclick="sellerMyRoutes()">↻ Atualizar</button>
          </div>
          <div class="section-title">
            <h2>Planejamento da semana</h2>
            <span class="muted" id="sellerRouteSelectedCount">${selectedSet.size} selecionado(s)</span>
          </div>
          ${summaryHtml}
          <form id="sellerPersonalRouteForm" class="mobile-card form" style="display:grid;grid-template-columns:1fr;gap:12px">
            <div class="field">
              <label>Dia da Semana</label>
              <select id="sellerRouteDiaSelect" name="dia_semana" required>
                ${SELLER_ROUTE_DAYS.map(d => `<option value="${d.value}" ${d.value === selectedDia ? 'selected' : ''}>${esc(d.label)}</option>`).join('')}
              </select>
            </div>
            <div class="field">
              <label>Bairros desejados</label>
              <input id="sellerRouteBairroSearch" type="text" class="search" placeholder="🔍 Pesquisar bairro (sem precisar acento)..." oninput="filterSellerRouteBairros(this.value)" style="margin-bottom:8px">
              <div id="sellerRouteBairrosGrid" class="seller-route-bairros-grid">
                ${allBairros.length ? allBairros.map(b => {
      const key = normSearch(b);
      const isSel = selectedSet.has(key);
      return `<label class="seller-route-bairro-chip ${isSel ? 'selected' : ''}" data-bsearch="${esc(key)}"><input type="checkbox" class="seller-route-bairro-cb" value="${esc(b)}" ${isSel ? 'checked' : ''} onchange="onSellerRouteBairroCheck(this)"> <span>${esc(b)}</span></label>`;
    }).join('') : '<span class="muted">Nenhum bairro encontrado.</span>'}
              </div>
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap">
              <button type="submit" class="btn primary" style="flex:1;min-width:200px">✓ Salvar e Ativar Rota</button>
              ${current ? `<button type="button" class="btn" style="flex:1;min-width:180px" onclick="deactivateSellerPersonalRoute()">Desativar Modo Rota</button>` : ''}
            </div>
          </form>
        </div>
        ${bottom('clients')}
      </div>
    `;
    const form = document.getElementById('sellerPersonalRouteForm');
    if (form) {
      form.onsubmit = async (e) => {
        e.preventDefault();
        const dia = Number(document.getElementById('sellerRouteDiaSelect')?.value);
        const bairros = [...document.querySelectorAll('.seller-route-bairro-cb:checked')].map(cb => cb.value.trim()).filter(Boolean);
        if (!bairros.length) return toastRole('Selecione pelo menos um bairro para salvar a rota.', true);
        try {
          toastRole('Salvando programação de rota...');
          const res = await api('/api/seller/personal-route', {
            method: 'PUT',
            body: JSON.stringify({ dia_semana: dia, bairros, active: true })
          });
          window._sellerPersonalRoute = res.current;
          window._sellerRouteFilterEnabled = true;
          window._sellerSavedBairro = '';
          try { await offlinePut('kv', 'sellerPersonalRoute', res.current); } catch (_) { }
          toastRole('Rota programada e ativada na carteira!');
          await seller();
        } catch (err) {
          toastRole(err.message, true);
        }
      };
    }
  } catch (e) {
    alert(e.message);
  }
}
function filterSellerRouteBairros(q) {
  const nq = normSearch(q).trim();
  document.querySelectorAll('#sellerRouteBairrosGrid .seller-route-bairro-chip').forEach(el => {
    el.style.display = !nq || (el.dataset.bsearch || '').includes(nq) ? 'inline-flex' : 'none';
  });
}
function onSellerRouteBairroCheck(cb) {
  const chip = cb.closest('.seller-route-bairro-chip');
  if (chip) chip.classList.toggle('selected', cb.checked);
  const cnt = document.querySelectorAll('.seller-route-bairro-cb:checked').length;
  const el = document.getElementById('sellerRouteSelectedCount');
  if (el) el.textContent = `${cnt} selecionado(s)`;
}
async function deactivateSellerPersonalRoute() {
  try {
    toastRole('Desativando modo rota...');
    const res = await api('/api/seller/personal-route/toggle', {
      method: 'PATCH',
      body: JSON.stringify({ active: false })
    });
    if (res?.current) {
      window._sellerPersonalRoute = res.current;
      try { await offlinePut('kv', 'sellerPersonalRoute', res.current); } catch (_) { }
    }
    window._sellerRouteFilterEnabled = false;
    toastRole('Modo rota desativado. Voltando ao modo normal.');
    await seller();
  } catch (err) {
    window._sellerRouteFilterEnabled = false;
    toastRole(err.message, true);
  }
}
window.filterSellerRouteBairros = filterSellerRouteBairros;
window.onSellerRouteBairroCheck = onSellerRouteBairroCheck;
window.deactivateSellerPersonalRoute = deactivateSellerPersonalRoute;
async function sellerEditOrder(id) {
  try {
    const strId = String(id || '');
    if (strId.startsWith('OFF-')) {
      const queueId = strId.slice(4);
      window._editingOfflineQueueId = queueId;
      const mappedId = window._syncedOfflineOrderMap?.get(queueId);
      if (mappedId) {
        window._editingOfflineQueueId = null;
        return sellerEditOrder(mappedId);
      }
      const qItem = await offlineQueueGet(queueId);
      if (!qItem) {
        const mappedAfter = window._syncedOfflineOrderMap?.get(queueId);
        window._editingOfflineQueueId = null;
        if (mappedAfter) return sellerEditOrder(mappedAfter);
        alert('Pedido offline não encontrado (pode já ter sido sincronizado ou excluído).');
        return sellerOrders();
      }
      let bodyObj = {};
      try { bodyObj = JSON.parse(qItem.body || '{}'); } catch (_) { }
      const meta = qItem.meta || {};
      const clienteId = meta.cliente_id || bodyObj.cliente_id || '';
      let allProducts = await getOfflineProductsForClient(clienteId);
      if ((!allProducts || !allProducts.length) && navigator.onLine) {
        try {
          const cidParam = clienteId ? '?cliente_id=' + encodeURIComponent(clienteId) : '';
          const [onlineProds, onlineStock] = await Promise.all([
            api('/api/products' + cidParam),
            api('/api/seller/stock').catch(() => ({ items: [] }))
          ]);
          const sm = new Map((onlineStock?.items || []).map(x => [x.id, x]));
          allProducts = (onlineProds?.items || []).map(x => ({ ...x, ...(sm.get(x.id) || {}) }));
        } catch (_) { }
      }
      allProducts = Array.isArray(allProducts) ? allProducts : [];
      const allById = new Map(allProducts.map(p => [p.id, p]));
      window.sellerOrderEditClientId = clienteId;
      window.sellerOrderExistingQtyById = new Map();
      const rawItems = Array.isArray(meta.itens_detalhados) && meta.itens_detalhados.length
        ? meta.itens_detalhados
        : (Array.isArray(bodyObj.itens) ? bodyObj.itens.map(it => {
          const cp = allById.get(it.produto_id);
          return {
            produto_id: it.produto_id,
            produto_nome: cp?.nome || 'Produto',
            quantidade: Number(it.quantidade),
            preco_unitario: cp ? priceForLine(cp, it.quantidade) : 0
          };
        }) : []);
      const metaById = new Map(rawItems.map(it => [it.produto_id, it]));
      const o = {
        id: strId,
        numero: meta.numero_provisorio || ('OFF-' + queueId.slice(0, 6).toUpperCase()),
        cliente_id: clienteId,
        cliente_nome: meta.cliente_nome || 'Cliente',
        modalidade_entrega: meta.modalidade_entrega || bodyObj.modalidade_entrega || 'ENTREGA',
        desconto_tipo: meta.desconto_tipo || bodyObj.desconto_tipo || 'VALOR',
        desconto_valor: Number(meta.desconto_valor ?? bodyObj.desconto_valor ?? 0),
        observacoes: meta.observacoes ?? bodyObj.observacoes ?? '',
        status: 'PENDENTE'
      };
      const existing = new Set(rawItems.map(i => i.produto_id));
      window.sellerOrderAllProducts = allProducts;
      window.sellerOrderCatalog = allProducts.filter(p => !existing.has(p.id));
      window.sellerOrderItems = new Map(rawItems.map(i => {
        const cp = allById.get(i.produto_id) || {};
        return [i.produto_id, { ...cp, produto_id: i.produto_id, quantidade: Number(i.quantidade), nome: i.produto_nome || cp.nome || 'Produto', preco_unitario: i.preco_unitario }];
      }));
      const errBanner = (qItem.sync_status === 'ERROR' && qItem.sync_error)
        ? `<div class="offline-sync-error-box" style="grid-column:1/-1;margin-top:0">⚠️ Erro no último envio: ${esc(qItem.sync_error)}</div>`
        : '';
      document.body.innerHTML = `<div class="mobile-shell"><div class="mobile-content">${mobileHeader('Editar pedido ' + esc(o.numero), `${esc(me.nome)} · ${esc(o.cliente_nome)} · Offline`)}<form id="sellerOrderEditForm" class="mobile-card form" style="margin-top:15px">${errBanner}<div class="field"><label>Modalidade</label><select name="modalidade_entrega"><option value="ENTREGA" ${o.modalidade_entrega === 'ENTREGA' ? 'selected' : ''}>Entrega</option><option value="RETIRADA" ${o.modalidade_entrega !== 'ENTREGA' ? 'selected' : ''}>Retirada</option></select></div><div class="field"><label>Desconto</label><input name="desconto_valor" type="number" min="0" step="0.01" value="${Number(o.desconto_valor || 0)}"></div><div class="field"><label>Tipo de desconto</label><select name="desconto_tipo"><option value="VALOR" ${o.desconto_tipo !== 'PERCENTUAL' ? 'selected' : ''}>R$ valor</option><option value="PERCENTUAL" ${o.desconto_tipo === 'PERCENTUAL' ? 'selected' : ''}>%</option></select></div><div class="field" style="grid-column:1/-1"><label>Observações</label><textarea name="observacoes" rows="3">${esc(o.observacoes || '')}</textarea></div><div class="field" style="grid-column:1/-1"><label>Itens do pedido</label><div id="sellerOrderItems"></div></div><div class="field" style="grid-column:1/-1"><label>Adicionar item do catálogo</label><input id="sellerOrderSearch" class="search" placeholder="Pesquisar produto..." oninput="filterSellerOrderCatalog(this)"><div id="sellerOrderCatalog" class="order-catalog-picker"></div></div><div class="actions" style="grid-column:1/-1"><button type="button" class="btn" onclick="window._editingOfflineQueueId=null;sellerOrders()">Cancelar</button><button class="btn primary">Salvar alterações</button></div></form></div></div>`;
      renderSellerOrderItems(); filterSellerOrderCatalog($('#sellerOrderSearch'));
      $('#sellerOrderEditForm').onsubmit = async e => {
        e.preventDefault();
        const f = Object.fromEntries(new FormData(e.currentTarget));
        const itens = [...window.sellerOrderItems.values()].filter(i => Number(i.quantidade) > 0).map(i => ({ produto_id: i.produto_id, quantidade: Number(i.quantidade) }));
        if (!itens.length) return alert('O pedido precisa manter pelo menos um item.');
        const currentById = new Map((window.sellerOrderAllProducts || allProducts || []).map(p => [p.id, p]));
        const invalidItems = [...window.sellerOrderItems.values()].filter(i => {
          if (Number(i.quantidade) <= 0) return false;
          const prod = currentById.get(i.produto_id) || i;
          return isSellerProductUnavailable(prod);
        });
        if (invalidItems.length) {
          renderSellerOrderItems();
          toastRole('Remova os produtos esgotados do carrinho antes de finalizar: ' + invalidItems.map(x => x.nome || x.produto_nome || x.produto_id).join(', '), true);
          return;
        }
        try {
          const latestQ = await offlineQueueGet(queueId);
          if (!latestQ) {
            const mappedNow = window._syncedOfflineOrderMap?.get(queueId);
            window._editingOfflineQueueId = null;
            if (mappedNow) {
              toastRole('Este pedido já foi sincronizado. Recarregando...');
              return sellerEditOrder(mappedNow);
            }
            return sellerOrders();
          }
          let latestBody = {};
          try { latestBody = JSON.parse(latestQ.body || '{}'); } catch (_) { }
          const dTipo = f.desconto_tipo || 'VALOR';
          const dVal = Math.max(0, Number(f.desconto_valor || 0));
          const modalidade = f.modalidade_entrega || 'ENTREGA';
          const obs = String(f.observacoes || '').trim();
          const nextBody = {
            ...latestBody,
            cliente_id: clienteId,
            itens,
            modalidade_entrega: modalidade,
            desconto_tipo: dTipo,
            desconto_valor: dVal,
            observacoes: obs
          };
          const itens_detalhados = itens.map(it => {
            const prod = allById.get(it.produto_id) || window.sellerOrderItems.get(it.produto_id);
            const fallbackUnit = Number(metaById.get(it.produto_id)?.preco_unitario || 0);
            const unit = prod && (prod.preco_tabela != null || prod.promocao_preco != null || prod.preco_aplicado != null || prod.preco_base != null)
              ? priceForLine(prod, it.quantidade)
              : fallbackUnit;
            return {
              produto_id: it.produto_id,
              produto_nome: prod?.nome || metaById.get(it.produto_id)?.produto_nome || 'Produto',
              quantidade: Number(it.quantidade),
              preco_unitario: unit
            };
          });
          const subtotalEst = itens_detalhados.reduce((acc, it) => acc + it.quantidade * it.preco_unitario, 0);
          const discAmt = dTipo === 'PERCENTUAL'
            ? Math.min(subtotalEst, Math.round(subtotalEst * Math.min(100, dVal)) / 100)
            : Math.min(subtotalEst, dVal);
          const total_estimado = Math.max(0, Math.round((subtotalEst - discAmt) * 100) / 100);
          const shouldRenewKey = latestQ.sync_status === 'ERROR' || Number(latestQ.attempts || 0) > 0;
          const nextHeaders = { ...(latestQ.headers || {}) };
          if (shouldRenewKey) {
            nextHeaders['Idempotency-Key'] = 'SELLER-' + crypto.randomUUID();
          }
          await offlineQueuePut({
            ...latestQ,
            body: JSON.stringify(nextBody),
            headers: nextHeaders,
            meta: {
              ...(latestQ.meta || {}),
              cliente_id: clienteId,
              cliente_nome: o.cliente_nome,
              numero_provisorio: o.numero,
              itens_detalhados,
              desconto_tipo: dTipo,
              desconto_valor: dVal,
              modalidade_entrega: modalidade,
              observacoes: obs,
              total_estimado
            },
            sync_status: 'PENDING',
            sync_error: null,
            http_status: null
          });
          window._editingOfflineQueueId = null;
          if (navigator.onLine) {
            await syncOfflineQueue();
          } else {
            toastRole('Pedido offline atualizado.');
          }
          await sellerOrders();
        } catch (z) {
          alert(z.message);
        }
      };
      return;
    }

    window._editingOfflineQueueId = null;
    let x = null;
    try {
      x = await api('/api/orders/' + id + '/detail');
      if (x && x.order) {
        await offlinePut('kv', 'sellerOrderDetail_' + id, x).catch(() => { });
      }
    } catch (detailErr) {
      x = await offlineGet('kv', 'sellerOrderDetail_' + id).catch(() => null);
      if (!x) {
        const bundle = await offlineGet('kv', 'sellerOfflineBundle').catch(() => null);
        x = bundle?.pending_order_details?.[id] || null;
      }
      if (!x) throw detailErr;
    }
    const o = x.order;
    if (o.status !== 'PENDENTE') return alert('Somente pedidos pendentes podem ser editados pelo vendedor.');
    const cidParam = o?.cliente_id ? '&cliente_id=' + encodeURIComponent(o.cliente_id) : '';
    let products = { items: [], total: 0 };
    try {
      const [firstPg, stockRes] = await Promise.all([
        api('/api/products?limit=100&page=1' + cidParam),
        api('/api/seller/stock').catch(() => ({ items: [] }))
      ]);
      products.items.push(...(firstPg.items || []));
      products.total = firstPg.total;
      for (let page = 2; products.items.length < products.total; page++) {
        const pg = await api('/api/products?limit=100&page=' + page + cidParam);
        if (!(pg.items || []).length) break;
        products.items.push(...pg.items);
      }
      const sm = new Map((stockRes?.items || []).map(x => [x.id, x]));
      products.items = products.items.map(x => ({ ...x, ...(sm.get(x.id) || {}) }));
    } catch (prodErr) {
      const offlineProds = await getOfflineProductsForClient(o.cliente_id);
      if (!offlineProds) throw prodErr;
      products = { items: offlineProds, total: offlineProds.length };
    }
    const allProducts = products.items || [];
    const allById = new Map(allProducts.map(p => [p.id, p]));
    const existing = new Set((x.items || []).map(i => i.produto_id));
    window.sellerOrderEditClientId = o.cliente_id || '';
    window.sellerOrderExistingQtyById = new Map((x.items || []).map(i => [i.produto_id, Number(i.quantidade || 0)]));
    window.sellerOrderAllProducts = allProducts;
    window.sellerOrderCatalog = allProducts.filter(p => !existing.has(p.id));
    window.sellerOrderItems = new Map((x.items || []).map(i => {
      const cp = allById.get(i.produto_id) || {};
      return [i.produto_id, { ...cp, produto_id: i.produto_id, quantidade: Number(i.quantidade), nome: i.produto_nome || cp.nome || 'Produto', preco_unitario_aplicado: i.preco_unitario_aplicado }];
    }));
    document.body.innerHTML = `<div class="mobile-shell"><div class="mobile-content">${mobileHeader('Editar pedido ' + esc(o.numero), `${esc(me.nome)} · ${esc(o.nome_fantasia || o.cliente_nome)}`)}<form id="sellerOrderEditForm" class="mobile-card form" style="margin-top:15px"><div class="field"><label>Modalidade</label><select name="modalidade_entrega"><option value="ENTREGA" ${o.modalidade_entrega === 'ENTREGA' ? 'selected' : ''}>Entrega</option><option value="RETIRADA" ${o.modalidade_entrega !== 'ENTREGA' ? 'selected' : ''}>Retirada</option></select></div><div class="field"><label>Desconto</label><input name="desconto_valor" type="number" min="0" step="0.01" value="${Number(o.desconto_valor || 0)}"></div><div class="field"><label>Tipo de desconto</label><select name="desconto_tipo"><option value="VALOR" ${o.desconto_tipo !== 'PERCENTUAL' ? 'selected' : ''}>R$ valor</option><option value="PERCENTUAL" ${o.desconto_tipo === 'PERCENTUAL' ? 'selected' : ''}>%</option></select></div><div class="field" style="grid-column:1/-1"><label>Observações</label><textarea name="observacoes" rows="3">${esc(o.observacoes || '')}</textarea></div><div class="field" style="grid-column:1/-1"><label>Itens do pedido</label><div id="sellerOrderItems"></div></div><div class="field" style="grid-column:1/-1"><label>Adicionar item do catálogo</label><input id="sellerOrderSearch" class="search" placeholder="Pesquisar produto..." oninput="filterSellerOrderCatalog(this)"><div id="sellerOrderCatalog" class="order-catalog-picker"></div></div><div class="actions" style="grid-column:1/-1"><button type="button" class="btn" onclick="window._editingOfflineQueueId=null;sellerOrders()">Cancelar</button><button class="btn primary">Salvar alterações</button></div></form></div></div>`;
    renderSellerOrderItems(); filterSellerOrderCatalog($('#sellerOrderSearch'));
    $('#sellerOrderEditForm').onsubmit = async e => {
      e.preventDefault();
      const f = Object.fromEntries(new FormData(e.currentTarget));
      const itens = [...window.sellerOrderItems.values()].filter(i => Number(i.quantidade) > 0).map(i => ({ produto_id: i.produto_id, quantidade: Number(i.quantidade) }));
      if (!itens.length) return alert('O pedido precisa manter pelo menos um item.');
      const currentById = new Map((window.sellerOrderAllProducts || allProducts || []).map(p => [p.id, p]));
      const invalidItems = [...window.sellerOrderItems.values()].filter(i => {
        if (Number(i.quantidade) <= 0) return false;
        const prod = currentById.get(i.produto_id) || i;
        if (Number(prod?.esgotado) === 1) return true;
        const oldQ = window.sellerOrderExistingQtyById?.get(i.produto_id);
        if (oldQ == null) return isSellerProductUnavailable(prod);
        const avail = getSellerAvailableStock(prod);
        return avail !== null && (Number(i.quantidade) - Number(oldQ)) > avail;
      });
      if (invalidItems.length) {
        renderSellerOrderItems();
        toastRole('Remova os produtos esgotados do carrinho antes de finalizar: ' + invalidItems.map(x => x.nome || x.produto_nome || x.produto_id).join(', '), true);
        return;
      }
      const dTipo = f.desconto_tipo || 'VALOR';
      const dVal = Math.max(0, Number(f.desconto_valor || 0));
      const modalidade = f.modalidade_entrega || o.modalidade_entrega || 'ENTREGA';
      const obs = String(f.observacoes || '').trim();
      const payload = { ...f, modalidade_entrega: modalidade, desconto_tipo: dTipo, desconto_valor: dVal, observacoes: obs, itens };
      const itens_detalhados = itens.map(it => {
        const prod = allById.get(it.produto_id) || window.sellerOrderItems.get(it.produto_id);
        const unit = prod && (prod.preco_tabela != null || prod.promocao_preco != null || prod.preco_aplicado != null || prod.preco_base != null)
          ? priceForLine(prod, it.quantidade)
          : Number(prod?.preco_unitario_aplicado || 0);
        return {
          produto_id: it.produto_id,
          produto_nome: prod?.nome || 'Produto',
          quantidade: Number(it.quantidade),
          preco_unitario: unit
        };
      });
      const subtotalEst = itens_detalhados.reduce((acc, it) => acc + it.quantidade * it.preco_unitario, 0);
      const discAmt = dTipo === 'PERCENTUAL'
        ? Math.min(subtotalEst, Math.round(subtotalEst * Math.min(100, dVal)) / 100)
        : Math.min(subtotalEst, dVal);
      const total_estimado = Math.max(0, Math.round((subtotalEst - discAmt) * 100) / 100);
      const editMeta = {
        cliente_id: o.cliente_id,
        cliente_nome: o.nome_fantasia || o.cliente_nome || 'Cliente',
        numero: o.numero,
        itens_detalhados,
        desconto_tipo: dTipo,
        desconto_valor: dVal,
        modalidade_entrega: modalidade,
        observacoes: obs,
        total_estimado
      };
      const putPath = '/api/orders/' + id;
      const updateLocalCaches = async (savedOrderObj = null) => {
        const nextOrder = {
          ...o,
          ...(savedOrderObj || {}),
          modalidade_entrega: modalidade,
          desconto_tipo: dTipo,
          desconto_valor: dVal,
          observacoes: obs,
          total: savedOrderObj?.total != null ? Number(savedOrderObj.total) : total_estimado
        };
        const nextDetailItems = itens_detalhados.map(it => ({
          produto_id: it.produto_id,
          produto_nome: it.produto_nome,
          quantidade: it.quantidade,
          preco_unitario_aplicado: it.preco_unitario,
          subtotal: Math.round(it.preco_unitario * 100) * it.quantidade / 100
        }));
        await offlinePut('kv', 'sellerOrderDetail_' + id, { order: nextOrder, items: nextDetailItems }).catch(() => { });
        const cachedOrders = await offlineGet('kv', 'sellerOrders').catch(() => null);
        if (cachedOrders && Array.isArray(cachedOrders.items)) {
          cachedOrders.items = cachedOrders.items.map(ord => ord.id === id ? { ...ord, total: nextOrder.total, observacoes: obs, desconto_tipo: dTipo, desconto_valor: dVal, modalidade_entrega: modalidade } : ord);
          await offlinePut('kv', 'sellerOrders', cachedOrders).catch(() => { });
        }
      };
      try {
        const existingQueue = await offlineQueueGetAll().catch(() => []);
        const existingPut = existingQueue.find(q => (q.method || '').toUpperCase() === 'PUT' && q.path === putPath);
        if (!navigator.onLine && existingPut) {
          const shouldRenewKey = existingPut.sync_status === 'ERROR' || Number(existingPut.attempts || 0) > 0;
          const nextHeaders = { ...(existingPut.headers || {}) };
          if (shouldRenewKey) nextHeaders['Idempotency-Key'] = 'EDIT-' + crypto.randomUUID();
          await offlineQueuePut({
            ...existingPut,
            body: JSON.stringify(payload),
            headers: nextHeaders,
            meta: editMeta,
            sync_status: 'PENDING',
            sync_error: null,
            http_status: null
          });
          await updateLocalCaches();
          toastRole('Alterações salvas offline.');
          return sellerOrders();
        }
        const res = await api(putPath, {
          method: 'PUT',
          body: JSON.stringify(payload),
          headers: { 'Idempotency-Key': 'EDIT-' + crypto.randomUUID() },
          offlineMeta: editMeta
        });
        if (res?.offline) {
          if (existingPut && existingPut.id !== res.queued_id) {
            const shouldRenewKey = existingPut.sync_status === 'ERROR' || Number(existingPut.attempts || 0) > 0;
            const nextHeaders = { ...(existingPut.headers || {}) };
            if (shouldRenewKey) nextHeaders['Idempotency-Key'] = 'EDIT-' + crypto.randomUUID();
            await offlineQueuePut({
              ...existingPut,
              body: JSON.stringify(payload),
              headers: nextHeaders,
              meta: editMeta,
              sync_status: 'PENDING',
              sync_error: null,
              http_status: null
            });
            await offlineQueueDelete(res.queued_id).catch(() => { });
          }
          await updateLocalCaches();
          toastRole('Alterações salvas offline.');
          return sellerOrders();
        }
        await updateLocalCaches(res?.item || null);
        alert('Pedido atualizado e PDF regenerado.');
        sellerOrders();
      } catch (z) {
        alert(z.message);
      }
    };
  } catch (e) {
    window._editingOfflineQueueId = null;
    alert(e.message);
  }
}
function renderSellerOrderItems() {
  const h = $('#sellerOrderItems');
  if (!h) return;
  h.innerHTML = [...window.sellerOrderItems.values()].map(i => {
    const catProd = (window.sellerOrderAllProducts || window.sellerOrderCatalog || []).find(x => x.id === i.produto_id) || i;
    const hasTier = catProd?.preco_tabela != null && Number(catProd?.quantidade_minima) > 1;
    const tName = esc(catProd?.tabela_preco_nome || catProd?.tabela_nome || 'Oferta');
    const isOfflineEdit = Boolean(window._editingOfflineQueueId);
    const oldQ = window.sellerOrderExistingQtyById?.get(i.produto_id);
    const isUnavailable = Number(catProd?.esgotado) === 1 || ((isOfflineEdit || oldQ == null) && isSellerProductUnavailable(catProd));
    const badgeLabel = Number(catProd?.esgotado) === 1 ? 'ESGOTADO' : 'SEM ESTOQUE';
    return `<div class="seller-edit-item${isUnavailable ? ' is-unavailable' : ''}" style="flex-wrap:wrap;gap:6px${isUnavailable ? ';border-color:#fca5a5;background:#fff5f5' : ''}"><div style="flex:1;min-width:160px"><strong>${esc(i.nome)}${isUnavailable ? ` <span class="badge badge-sold-out" style="background:#fde2e2;color:#b42318;border:1px solid #f5b5b5;font-size:11px;padding:1px 6px">${badgeLabel}</span>` : ''}</strong>${hasTier ? `<small style="display:block;color:var(--xv-orange,#fd5e02);font-weight:750;cursor:pointer" onclick="window.sellerOrderItems.get('${i.produto_id}').quantidade=${Number(catProd.quantidade_minima)};renderSellerOrderItems()">🏷️ ${tName}: ${money(catProd.preco_tabela)} (mín. ${catProd.quantidade_minima} un.) · <u>Usar ${catProd.quantidade_minima} un.</u></small>` : ''}</div><input type="number" min="1" max="100000" value="${Number(i.quantidade)}" oninput="window.sellerOrderItems.get('${i.produto_id}').quantidade=Number(this.value)"><button type="button" class="btn danger" onclick="window.sellerOrderItems.delete('${i.produto_id}');renderSellerOrderItems()">Remover</button></div>`;
  }).join('') || '<span class="muted">Adicione um item.</span>';
}
function filterSellerOrderCatalog(input) {
  const q = normSearch(input?.value).trim();
  const items = (window.sellerOrderCatalog || []).filter(p => !q || productSearchHaystack(p).includes(q));
  $('#sellerOrderCatalog').innerHTML = items.map(p => {
    const tName = esc(p.tabela_preco_nome || p.tabela_nome || 'Oferta');
    const hasMin = p.preco_tabela != null && Number(p.quantidade_minima) > 1;
    const unavailable = isSellerProductUnavailable(p);
    const badgeLabel = Number(p.esgotado) === 1 ? 'ESGOTADO' : 'SEM ESTOQUE';
    return `<div class="order-catalog-item${unavailable ? ' is-unavailable' : ''}" style="flex-wrap:wrap;gap:6px${unavailable ? ';opacity:0.7;background:#fff5f5;border-color:#fecaca' : ''}"><span><strong>${esc(p.nome)}${unavailable ? ` <span class="badge badge-sold-out" style="background:#fde2e2;color:#b42318;border:1px solid #f5b5b5;font-size:11px;padding:1px 6px">${badgeLabel}</span>` : ''}</strong><small>${esc(p.sku || 'Sem SKU')} · ${money(p.preco_aplicado ?? p.preco_base)}${p.quantidade_disponivel != null ? ` · Estoque: ${p.quantidade_disponivel}` : ''}</small>${p.preco_tabela != null ? `<small style="display:block;color:var(--xv-orange,#fd5e02);font-weight:750">🏷️ ${tName}: ${money(p.preco_tabela)}${hasMin ? ` (a partir de ${p.quantidade_minima} un.)` : ''}</small>` : ''}</span><div style="display:flex;gap:6px;flex-wrap:wrap">${unavailable ? '<button type="button" class="btn" disabled style="opacity:0.7;cursor:not-allowed">Indisponível</button>' : `${hasMin ? `<button type="button" class="btn primary" style="padding:5px 10px;font-size:12px" onclick="addSellerOrderItem('${p.id}',${Number(p.quantidade_minima)})">⚡ Mín. ${p.quantidade_minima} un.</button>` : ''}<button type="button" class="btn" onclick="addSellerOrderItem('${p.id}',1)">Adicionar</button>`}</div></div>`;
  }).join('') || '<span class="muted">Nenhum produto encontrado.</span>';
}
function addSellerOrderItem(id, qtyToAdd = 1) {
  const p = (window.sellerOrderCatalog || []).find(x => x.id === id)
    || (window.sellerOrderAllProducts || []).find(x => x.id === id);
  if (!p) return;
  if (isSellerProductUnavailable(p)) {
    toastRole(Number(p?.esgotado) === 1 ? 'Este produto está marcado como esgotado.' : 'Produto sem estoque disponível.', true);
    return;
  }
  const avail = getSellerAvailableStock(p);
  const maxStock = avail === null ? 99999 : avail;
  const q = Math.max(1, Number(qtyToAdd) || 1);
  const existingItem = window.sellerOrderItems.get(id);
  const next = Math.min(maxStock, Number(existingItem?.quantidade || 0) + q);
  if (next <= 0) {
    toastRole('Produto sem estoque disponível.', true);
    return;
  }
  if (existingItem) existingItem.quantidade = next;
  else window.sellerOrderItems.set(id, { ...p, produto_id: id, quantidade: next, nome: p.nome });
  renderSellerOrderItems();
  filterSellerOrderCatalog($('#sellerOrderSearch') || { value: '' });
}
// Miniatura padronizada usada pelo Vendedor Externo e pela Loja Online (object-fit: contain, nunca corta a imagem).
function productThumbHtml(p, label) { return `<div class="product-thumb">${p.foto_url ? `<img src="${esc(p.foto_url)}" alt="${esc(p.nome)}" loading="lazy" decoding="async" onerror="this.onerror=null;this.style.display='none';this.nextElementSibling.style.display='grid'"><span class="product-image-fallback" style="display:none"></span>` : `<span class="product-image-fallback" style="display:grid"></span>`}</div>` }

async function sellerNewClient(opts = {}) {
  const { prefill = null, replaceQueueId = null } = opts || {};
  const baseBairros = await loadCityBairrosForRole();
  const preBairro = String(prefill?.bairro || '').trim();
  const bairros = preBairro && !baseBairros.some(b => String(b).trim().toLowerCase() === preBairro.toLowerCase())
    ? [preBairro, ...baseBairros]
    : baseBairros;
  document.body.innerHTML = `<div class="mobile-shell"><div class="mobile-content">${mobileHeader(replaceQueueId ? 'Corrigir cliente' : 'Adicionar cliente', `${esc(me.nome)} · Vendedor externo`)}<div class="mobile-nav" style="margin-top:15px"><button class="btn" onclick="seller()">← Voltar para clientes</button></div><form id="sellerClientForm" class="mobile-card form" style="margin-top:15px"><div class="field"><label>Nome fantasia</label><input name="nome_fantasia" value="${esc(prefill?.nome_fantasia || '')}" required></div><div class="field"><label>Razão social (opcional)</label><input name="razao_social" value="${esc(prefill?.razao_social || '')}"></div><div class="field"><label>CNPJ/CPF</label><input name="cnpj_cpf" value="${esc(prefill?.cnpj_cpf || '')}"></div><div class="field"><label>Email</label><input name="email" type="email" value="${esc(prefill?.email || '')}"></div><div class="field"><label>Telefone</label><input name="telefone" value="${esc(prefill?.telefone || '')}"></div><div class="field"><label>Endereço (Rua, número e complemento)</label><input name="endereco" placeholder="Rua, número e complemento (ex.: casa A, apto 2)" value="${esc(prefill?.endereco || '')}" required></div><div class="field"><label>Bairro (Governador Valadares - MG)</label><select name="bairro" required><option value="" disabled ${!preBairro ? 'selected' : ''}>Selecione o bairro...</option>${bairros.map(b => `<option value="${esc(b)}" ${preBairro && String(b).trim().toLowerCase() === preBairro.toLowerCase() ? 'selected' : ''}>${esc(b)}</option>`).join('')}</select></div><div class="field"><label>Cidade</label><select name="cidade" required><option value="Governador Valadares" selected>Governador Valadares - MG</option></select></div><div class="field"><label>Estado (UF)</label><select name="estado" required><option value="MG" selected>MG</option></select></div><div class="actions"><button class="btn" type="button" onclick="seller()">Cancelar</button><button class="btn primary">Salvar cliente</button></div></form></div></div>`;
  $('#sellerClientForm').onsubmit = async e => {
    e.preventDefault();
    try {
      const x = await api('/api/clients', {
        method: 'POST',
        headers: { 'Idempotency-Key': 'CLIENT-' + crypto.randomUUID() },
        body: JSON.stringify(Object.fromEntries(new FormData(e.currentTarget)))
      });
      if (replaceQueueId) {
        await offlineQueueDelete(replaceQueueId).catch(() => { });
        window._sellerOfflineClientErrors = (window._sellerOfflineClientErrors || []).filter(item => item.id !== replaceQueueId);
      }
      if (x.offline) {
        alert('Cliente salvo no aparelho e será enviado quando a rede voltar.');
        return seller();
      }
      alert('Cliente cadastrado.');
      seller();
    } catch (err) {
      alert(err.message);
    }
  };
}
window.sellerNewClient = sellerNewClient;
async function sellerDeleteClient(id, nome) {
  if (!id || id === 'CLIENTE-BALCAO') {
    return alert('O cliente balcão padrão não pode ser excluído.');
  }
  const clientName = nome || 'este cliente';
  if (!confirm(`Tem certeza que deseja excluir o cliente "${clientName}" da sua carteira?\n\nEle será removido da sua lista de clientes e do CRM.`)) return;

  try {
    const res = await api('/api/clients/' + encodeURIComponent(id), { method: 'DELETE' });
    if (res?.offline) {
      alert('Exclusão salva no aparelho e será sincronizada quando a conexão for restabelecida.');
    } else {
      toastRole('Cliente excluído com sucesso.');
    }
    if (window.sellerClients) {
      window.sellerClients = window.sellerClients.filter(c => c.id !== id);
      try { await offlinePut('kv', 'sellerClients', window.sellerClients); } catch (_) { }
    }
    if (window.sellerCrmData?.items) {
      window.sellerCrmData.items = window.sellerCrmData.items.filter(c => c.id !== id);
      try { await offlinePut('kv', 'sellerCrm', window.sellerCrmData); } catch (_) { }
    }
    seller();
  } catch (err) {
    alert(err.message || 'Erro ao excluir cliente.');
  }
}
window.sellerDeleteClient = sellerDeleteClient;

async function sellerEditClient(id) {
  try {
    let client = (window.sellerClients || []).find(c => c.id === id);
    if (!client) {
      const res = await api('/api/clients/' + id + '/profile');
      client = res.client;
    }
    if (!client) return alert('Cliente não encontrado.');

    const bairros = await loadCityBairrosForRole();
    const currentBairro = String(client.bairro || '').trim().toLowerCase();
    const cityBairros = client.bairro && !bairros.some(b => b.toLowerCase() === currentBairro)
      ? [String(client.bairro).trim(), ...bairros]
      : bairros;

    const modalBody = `
      <form id="sellerClientEditForm" class="form" style="display:grid;grid-template-columns:1fr;gap:10px;">
        <div class="field">
          <label>Nome fantasia</label>
          <input name="nome_fantasia" value="${esc(client.nome_fantasia || '')}" required maxlength="120" placeholder="Ex: Padaria Central">
        </div>
        <div class="field">
          <label>Razão social (opcional)</label>
          <input name="razao_social" value="${esc(client.razao_social || '')}" maxlength="180" placeholder="Ex: Silva & Santos Panificadora Ltda">
        </div>
        <div class="field">
          <label>CNPJ ou CPF (opcional)</label>
          <input name="cnpj_cpf" value="${esc(client.cnpj_cpf || '')}" placeholder="00.000.000/0001-00">
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
          <div class="field">
            <label>Telefone / WhatsApp</label>
            <input name="telefone" value="${esc(client.telefone || '')}" placeholder="(33) 99999-9999">
          </div>
          <div class="field">
            <label>E-mail</label>
            <input name="email" type="email" value="${esc(client.email || '')}" placeholder="contato@cliente.com">
          </div>
        </div>
        <div class="field">
          <label>Endereço completo (Rua, número e complemento)</label>
          <input name="endereco" value="${esc(client.endereco || '')}" required maxlength="240" placeholder="Rua, número e complemento (ex.: casa A, apto 2)">
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
          <div class="field">
            <label>Bairro (Gov. Valadares)</label>
            <select name="bairro" class="search" style="background:#fff;color:#172033;padding:8px;height:40px;border-radius:8px;border:1px solid #dbe3ec" required>
              <option value="" disabled ${!client.bairro ? 'selected' : ''}>Selecione o bairro...</option>
              ${cityBairros.map(b => `<option value="${esc(b)}" ${String(client.bairro || '').trim().toLowerCase() === b.toLowerCase() ? 'selected' : ''}>${esc(b)}</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <label>CEP</label>
            <input name="cep" value="${esc(client.cep || '')}" placeholder="35000-000">
          </div>
        </div>

        <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:10px 12px;margin-top:6px;">
          <div style="font-size:11px;color:#64748b;text-transform:uppercase;font-weight:700;letter-spacing:0.5px;margin-bottom:4px;">Governança da Torre de Controle</div>
          <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;font-size:12px;">
            <span>🏷️ Tabela de preços: <b>${esc(client.tabela_preco_nome || 'Preço Base Padrão')}</b></span>
            <span>👤 Carteira: <b>${esc(me?.nome || 'Sua Carteira')}</b></span>
          </div>
          <small class="muted" style="display:block;margin-top:4px;font-size:11px;">Tabelas de preços e atribuição de carteiras são gerenciadas exclusivamente pela administração.</small>
        </div>

        <div class="actions" style="display:flex;justify-content:flex-end;gap:8px;margin-top:14px;border-top:1px solid #e2e8f0;padding-top:12px;">
          <button type="button" class="btn" onclick="closeModal()">Cancelar</button>
          <button type="submit" class="btn primary" style="font-weight:750">💾 Salvar Alterações</button>
        </div>
      </form>
    `;

    modal('✏️ Editar Cliente — ' + esc(client.nome_fantasia || client.razao_social), modalBody, '640px');

    $('#sellerClientEditForm').onsubmit = async (e) => {
      e.preventDefault();
      try {
        const raw = Object.fromEntries(new FormData(e.currentTarget));
        const payload = {
          nome_fantasia: String(raw.nome_fantasia || '').trim(),
          razao_social: String(raw.razao_social || '').trim() || String(raw.nome_fantasia || '').trim(),
          cnpj_cpf: String(raw.cnpj_cpf || '').trim() || null,
          telefone: String(raw.telefone || '').trim() || null,
          email: String(raw.email || '').trim() || null,
          endereco: String(raw.endereco || '').trim(),
          bairro: String(raw.bairro || '').trim(),
          cep: String(raw.cep || '').trim() || null
        };

        const res = await api('/api/clients/' + encodeURIComponent(id), {
          method: 'PUT',
          body: JSON.stringify(payload)
        });

        closeModal();
        if (res?.offline) {
          toastRole('Alterações salvas no aparelho e serão sincronizadas quando houver conexão.');
        } else {
          toastRole('✓ Cadastro do cliente atualizado com sucesso!');
        }

        const updated = res?.item || { ...client, ...payload };

        if (window.sellerClients) {
          const idx = window.sellerClients.findIndex(c => c.id === id);
          if (idx !== -1) {
            window.sellerClients[idx] = { ...window.sellerClients[idx], ...updated };
          }
          try { await offlinePut('kv', 'sellerClients', window.sellerClients); } catch (_) { }
        }

        if (window.sellerCrmData?.items) {
          const idxCrm = window.sellerCrmData.items.findIndex(c => c.id === id);
          if (idxCrm !== -1) {
            window.sellerCrmData.items[idxCrm] = {
              ...window.sellerCrmData.items[idxCrm],
              razao_social: updated.razao_social,
              nome_fantasia: updated.nome_fantasia,
              telefone: updated.telefone,
              endereco: updated.endereco ?? window.sellerCrmData.items[idxCrm].endereco,
              bairro: updated.bairro,
              cidade: updated.cidade
            };
          }
          try { await offlinePut('kv', 'sellerCrm', window.sellerCrmData); } catch (_) { }
        }

        if (document.querySelector('.mobile-content h1')?.textContent?.includes('Perfil do cliente') || document.body.innerHTML.includes('Mais comprados')) {
          sellerClientProfile(id);
        } else if (typeof renderSellerClientsUI === 'function') {
          renderSellerClientsUI();
        }
      } catch (err) {
        toastRole(err.message, true);
      }
    };
  } catch (err) {
    alert(err.message);
  }
}
window.sellerEditClient = sellerEditClient;

async function sellerRefreshHome() {
  try {
    toastRole('Atualizando dados...');
    if (navigator.onLine && typeof syncOfflineQueue === 'function') {
      await syncOfflineQueue().catch(() => { });
    }
    await seller(window.sellerCurrentTab || 'list');
    if (navigator.onLine && typeof refreshSellerOfflineBundle === 'function') {
      refreshSellerOfflineBundle(true).catch(() => { });
    }
    toastRole('✓ Dados atualizados com sucesso!');
  } catch (err) {
    toastRole(err.message || 'Erro ao atualizar dados', true);
  }
}
window.sellerRefreshHome = sellerRefreshHome;

async function sellerCancelOrder(id, numero, returnClientId = null) {
  const strId = String(id || '');
  if (strId.startsWith('OFF-')) {
    if (!confirm(`Deseja realmente excluir o pedido offline ${numero || 'selecionado'}?\n\nEle ainda não foi enviado ao servidor e será removido do aparelho.`)) {
      return;
    }
    const queueId = strId.slice(4);
    try {
      await offlineQueueDelete(queueId);
      if (window._editingOfflineQueueId === queueId) {
        window._editingOfflineQueueId = null;
      }
      toastRole(`Pedido offline ${numero || ''} excluído.`);
      if (returnClientId) {
        sellerClientProfile(returnClientId);
      } else {
        await sellerOrders();
      }
    } catch (err) {
      alert(err.message || 'Erro ao excluir pedido offline.');
    }
    return;
  }

  if (!confirm(`Deseja realmente cancelar/excluir o pedido ${numero || 'selecionado'}?\n\n• As reservas dos produtos serão estornadas para o estoque.\n• O pedido será removido da lista ativa.`)) {
    return;
  }
  const motivo = prompt('Motivo do cancelamento/exclusão (opcional):', 'Cancelado pelo vendedor') ?? '';
  try {
    const existingQueue = await offlineQueueGetAll().catch(() => []);
    const pendingPuts = existingQueue.filter(q => (q.method || '').toUpperCase() === 'PUT' && q.path === '/api/orders/' + id);
    if (!navigator.onLine && pendingPuts.length) {
      for (const pq of pendingPuts) {
        await offlineQueueDelete(pq.id).catch(() => { });
      }
    }
    const res = await api('/api/orders/' + encodeURIComponent(id) + '/cancel', {
      method: 'POST',
      body: JSON.stringify({ motivo: motivo || 'Cancelado pelo vendedor' })
    });
    if (res?.offline) {
      for (const pq of pendingPuts) {
        await offlineQueueDelete(pq.id).catch(() => { });
      }
      alert('Cancelamento/exclusão salvo no aparelho e será enviado quando a conexão retornar.');
    } else {
      toastRole(`Pedido ${numero || ''} cancelado e estornado com sucesso.`);
    }
    const cached = await offlineGet('kv', 'sellerOrders');
    if (cached && Array.isArray(cached.items)) {
      cached.items = cached.items.filter(o => o.id !== id);
      await offlinePut('kv', 'sellerOrders', cached);
    }
    if (returnClientId) {
      sellerClientProfile(returnClientId);
    } else {
      await sellerOrders();
    }
  } catch (err) {
    alert(err.message || 'Erro ao cancelar/excluir pedido.');
  }
}
window.sellerCancelOrder = sellerCancelOrder;

async function sellerClientProfile(id) { captureSellerPortfolioState(); try { const x = await api('/api/clients/' + id + '/profile'); document.body.innerHTML = `<div class="mobile-shell"><div class="mobile-content">${mobileHeader('Perfil do cliente', `${esc(me.nome)} · ${esc(x.client.razao_social)}`)}<div class="mobile-nav" style="margin-top:15px"><button class="btn" onclick="seller()">← Carteira</button><button class="btn" style="background:#e0f2fe;color:#0369a1;border-color:#bae6fd;font-weight:700;" onclick="sellerEditClient('${x.client?.id || id}')">✏️ Editar dados</button><button class="btn primary" onclick="sellerNewOrder('${x.client?.id || id}')">＋ Novo pedido</button><button class="btn" onclick="sellerRepeatClient('${id}')">↻ Repetir último pedido</button><button class="btn" onclick="crmInteractionsModal('${id}', parseJsonArg('${jsonArg(x.client.razao_social || x.client.nome_fantasia)}'))">📝 CRM</button>${x.client.telefone ? `<button class="btn-crm-wpp" onclick="openCrmWhatsApp('${x.client.telefone}', parseJsonArg('${jsonArg(x.client.razao_social || x.client.nome_fantasia)}'), null, parseJsonArg('${jsonArg(JSON.stringify((x.topProdutos || []).map(p => p.nome)))}'))">📲 WhatsApp</button>` : ''}<button class="btn danger" onclick="sellerDeleteClient('${x.client?.id || id}', parseJsonArg('${jsonArg(x.client.razao_social || x.client.nome_fantasia)}'))">🗑️ Excluir cliente</button></div><div class="grid"><div class="mobile-card"><small>Pedidos</small><h2>${x.summary?.pedidos || 0}</h2></div><div class="mobile-card"><small>Faturado</small><h2>${money(x.summary?.faturado)}</h2></div><div class="mobile-card"><small>Em aberto</small><h2>${money(x.summary?.em_aberto)}</h2></div></div><div class="mobile-card"><h3>${esc(x.client.razao_social)}</h3><p class="muted">${esc(x.client.endereco || '')} · ${esc(x.client.bairro || '')} · ${esc(x.client.cidade || '')} ${x.client.telefone ? '· Tel: ' + esc(x.client.telefone) : ''}</p></div><div class="mobile-card"><h3>Mais comprados</h3>${x.topProdutos.map(p => `<p><strong>${esc(p.nome)}</strong> — ${p.quantidade} un. (${money(p.faturamento)})</p>`).join('') || '<p class="muted">Sem histórico concluído.</p>'}</div><div class="mobile-card"><h3>Histórico de pedidos</h3>${x.orders.map(o => `<div style="display:flex;justify-content:space-between;align-items:center;padding:6px 0;border-bottom:1px solid #f1f5f9;flex-wrap:wrap;gap:6px;"><div><strong>${esc(o.numero)}</strong> · <span class="badge status-${String(o.status).toLowerCase()}">${esc(o.status)}</span> · <strong>${money(o.total)}</strong></div><div style="display:flex;gap:5px;"><button class="btn" style="padding:4px 8px;font-size:12px;" onclick="downloadAuthFile('/api/orders/${o.id}/pdf','pedido-${o.numero}.pdf')">PDF</button>${['PENDENTE', 'SEPARACAO'].includes(o.status) ? `<button class="btn danger" style="padding:4px 8px;font-size:12px;" onclick="sellerCancelOrder('${o.id}','${esc(o.numero)}','${id}')">🗑️ Excluir</button>` : ''}</div></div>`).join('') || '<p class="muted">Nenhum pedido realizado.</p>'}</div></div>${bottom('clients')}</div>` } catch (e) { alert(e.message) } }

function getSellerDiscountCalculations(subtotal) {
  const type = window._sellerCurrentDiscountType || 'VALOR';
  const val = Math.max(0, Number(window._sellerCurrentDiscountVal || 0));
  let discountAmount = 0;
  if (type === 'PERCENTUAL') {
    discountAmount = Math.min(subtotal, Math.round(subtotal * Math.min(100, val)) / 100);
  } else {
    discountAmount = Math.min(subtotal, val);
  }
  const total = Math.max(0, Math.round((subtotal - discountAmount) * 100) / 100);
  return { type, val, discountAmount, total };
}


function getSellerCartStorageKey(clientId) {
  const sellerId = (typeof me !== 'undefined' && me && me.id) ? me.id : (window.me?.id || 'default');
  return 'xv_seller_cart_' + sellerId + '_' + clientId;
}

async function saveSellerDraftCart(clientId) {
  const targetId = clientId || window.sellerCurrentClientId;
  if (!targetId) return;
  const items = [...(window.sellerOrderItems?.values() || [])]
    .filter(x => Number(x.quantidade) > 0)
    .map(x => ({
      produto_id: x.produto_id,
      quantidade: Number(x.quantidade)
    }));
  const discType = window._sellerCurrentDiscountType || $('#sellerDiscountType')?.value || $('#sellerFloatingDiscountType')?.value || 'VALOR';
  const discVal = Number(window._sellerCurrentDiscountVal !== undefined ? window._sellerCurrentDiscountVal : ($('#sellerDiscount')?.value || $('#sellerFloatingDiscount')?.value || 0));
  const obs = (window._sellerCurrentObs !== undefined ? window._sellerCurrentObs : ($('#sellerObs')?.value || $('#sellerFloatingObs')?.value || '')).trim();

  const key = getSellerCartStorageKey(targetId);
  if (!items.length && !discVal && !obs) {
    try { localStorage.removeItem(key); } catch (_) { }
    try { await offlinePut('kv', key, null); } catch (_) { }
    return;
  }

  const draft = {
    clientId: targetId,
    items,
    discountVal: discVal,
    discountType: discType,
    obs,
    updatedAt: new Date().toISOString()
  };

  try { localStorage.setItem(key, JSON.stringify(draft)); } catch (_) { }
  try { await offlinePut('kv', key, draft); } catch (_) { }
}

async function loadSellerDraftCart(clientId) {
  if (!clientId) return null;
  const key = getSellerCartStorageKey(clientId);
  let draft = null;
  try {
    const raw = localStorage.getItem(key);
    if (raw) draft = JSON.parse(raw);
  } catch (_) { }
  if (!draft) {
    try {
      draft = await offlineGet('kv', key);
    } catch (_) { }
  }
  return draft;
}

async function clearSellerDraftCart(clientId) {
  const targetId = clientId || window.sellerCurrentClientId;
  if (!targetId) return;
  const key = getSellerCartStorageKey(targetId);
  try { localStorage.removeItem(key); } catch (_) { }
  try { await offlinePut('kv', key, null); } catch (_) { }
}

async function sellerClearCartAndDraft() {
  if ((window.sellerOrderItems && window.sellerOrderItems.size > 0) || window._sellerCurrentObs || window._sellerCurrentDiscountVal) {
    if (!confirm('Deseja realmente limpar todos os itens e observações deste carrinho?')) return;
  }
  window.sellerOrderItems = new Map();
  window._sellerCurrentDiscountVal = 0;
  window._sellerCurrentDiscountType = 'VALOR';
  window._sellerCurrentObs = '';
  const d1 = $('#sellerDiscount'); if (d1) d1.value = 0;
  const t1 = $('#sellerDiscountType'); if (t1) t1.value = 'VALOR';
  const o1 = $('#sellerObs'); if (o1) o1.value = '';
  const d2 = $('#sellerFloatingDiscount'); if (d2) d2.value = 0;
  const t2 = $('#sellerFloatingDiscountType'); if (t2) t2.value = 'VALOR';
  const o2 = $('#sellerFloatingObs'); if (o2) o2.value = '';
  await clearSellerDraftCart(window.sellerCurrentClientId);
  renderSellerNewOrderCart();
  updateFloatingCartTotals();
  if ($('#sellerFloatingCartModal')) openSellerFloatingCart();
  toastRole('Carrinho limpo.');
}

async function sellerNewOrder(clientOrId, opts = {}) {
  captureSellerPortfolioState();
  try { window.AndroidApp?.warmUpLocation?.(); } catch (_) { }

  try {
    let client = clientOrId;
    if (!client) return alert('Selecione um cliente na carteira.');
    if (typeof client === 'string') {
      client = (window.sellerClients || []).find(c => c.id === clientOrId) ||
        (window.sellerCrmData?.items || []).find(c => c.id === clientOrId) ||
        { id: clientOrId, razao_social: 'Cliente' };
    }
    if (!client.id) return alert('Cliente não identificado.');
    window.sellerCurrentClientId = client.id;
    window.sellerCurrentClient = client;

    window._sellerCurrentDiscountVal = 0;
    window._sellerCurrentDiscountType = 'VALOR';
    window._sellerCurrentObs = '';

    let p = { items: [] }, s = { items: [] }, cats = { categorias: [], subcategorias: [] };
    try {
      [p, s, cats] = await Promise.all([
        api('/api/products?cliente_id=' + encodeURIComponent(client.id)),
        api('/api/seller/stock').catch(() => ({ items: [] })),
        api('/api/categories').catch(() => ({ categorias: [], subcategorias: [] }))
      ]);
      await offlinePut('kv', 'sellerProducts_' + client.id, p.items || []);
      await offlinePut('kv', 'sellerProducts', p.items || []);
      await offlinePut('kv', 'sellerStock', s.items || []);
      await offlinePut('kv', 'sellerCategories', cats);
    } catch (e) {
      console.warn('sellerNewOrder fallback cache', e);
      const cp = await getOfflineProductsForClient(client.id);
      const cs = await offlineGet('kv', 'sellerStock').catch(() => null);
      let ccats = await offlineGet('kv', 'sellerCategories').catch(() => null);
      if (!ccats) {
        const bundle = await offlineGet('kv', 'sellerOfflineBundle').catch(() => null);
        if (bundle?.categories) ccats = bundle.categories;
      }
      if (cp) p = { items: cp };
      if (cs) s = { items: cs };
      if (ccats) cats = ccats;
      if (!cp || !cp.length) throw e;
    }
    const sm = new Map((s.items || []).map(x => [x.id, x]));
    window.sellerProducts = (p.items || []).map(x => (x.quantidade_disponivel != null && !sm.has(x.id) ? x : { ...x, ...(sm.get(x.id) || {}) }));
    window.sellerCategories = cats.categorias || [];
    window.sellerSubcategories = cats.subcategorias || [];
    window.sellerOrderItems = new Map();
    window.sellerCatalogMode = 'ORDER';

    let removedDraftNames = [];
    if (!opts?.skipDraft) {
      const draft = await loadSellerDraftCart(client.id).catch(() => null);
      if (draft && typeof draft === 'object') {
        if (draft.discountVal !== undefined) window._sellerCurrentDiscountVal = Math.max(0, Number(draft.discountVal) || 0);
        if (draft.discountType === 'PERCENTUAL' || draft.discountType === 'VALOR') window._sellerCurrentDiscountType = draft.discountType;
        if (typeof draft.obs === 'string') window._sellerCurrentObs = draft.obs;
        if (Array.isArray(draft.items) && draft.items.length) {
          const prodById = new Map((window.sellerProducts || []).map(prod => [prod.id, prod]));
          for (const dItem of draft.items) {
            const prodId = dItem?.produto_id;
            if (!prodId) continue;
            const prod = prodById.get(prodId);
            if (!prod || isSellerProductUnavailable(prod)) {
              removedDraftNames.push(prod?.nome || dItem?.nome || prodId);
              continue;
            }
            const avail = getSellerAvailableStock(prod);
            const maxSt = avail === null ? 99999 : avail;
            const qty = Math.min(maxSt, Math.max(1, Number(dItem.quantidade) || 1));
            if (qty <= 0) {
              removedDraftNames.push(prod.nome);
              continue;
            }
            window.sellerOrderItems.set(prodId, {
              ...prod,
              produto_id: prodId,
              quantidade: qty,
              nome: prod.nome,
              preco: priceForLine(prod, qty),
              estoque: avail === null ? null : avail
            });
          }
        }
      }
    }

    document.body.innerHTML = `<div class="mobile-shell seller-order-shell"><div class="mobile-content">${mobileHeader('Novo pedido', `${esc(client.razao_social || client.nome_fantasia || 'Cliente')} · Vendedor externo`)}<div class="mobile-nav" style="margin-top:15px;display:flex;align-items:center;gap:8px;flex-wrap:wrap"><button class="btn" onclick="seller()">← Voltar</button><button class="btn" onclick="sellerOrders()">Pedidos</button><button id="sellerFloatingCart" class="btn seller-floating-cart-btn" type="button" aria-label="Abrir carrinho do pedido" onclick="openSellerFloatingCart()"><span class="seller-cart-icon">🛒</span><span id="sellerFloatingCartLabel">Carrinho</span><b id="sellerFloatingCartCount">0</b></button></div><div id="sellerCatalogRoot" style="margin-top:12px"></div><section class="mobile-card seller-cart-dashboard" style="margin-top:18px"><div class="section-title"><h2>Carrinho do pedido</h2><span id="sellerCartCount" class="badge">0 itens</span></div><div id="sellerCartItems" class="seller-cart-items"><span class="muted">Nenhum produto selecionado.</span></div><div class="form" style="margin-top:14px"><div class="field"><label>Desconto</label><div style="display:flex;gap:6px"><select id="sellerDiscountType" style="width:110px" onchange="syncSellerCartDiscountFromPage()"><option value="VALOR" ${window._sellerCurrentDiscountType !== 'PERCENTUAL' ? 'selected' : ''}>R$ valor</option><option value="PERCENTUAL" ${window._sellerCurrentDiscountType === 'PERCENTUAL' ? 'selected' : ''}>%</option></select><input id="sellerDiscount" type="number" min="0" step="0.01" value="${window._sellerCurrentDiscountVal || 0}" style="flex:1" oninput="syncSellerCartDiscountFromPage()"></div></div><div class="field" style="grid-column:1/-1"><label>Observação</label><textarea id="sellerObs" rows="2" oninput="syncSellerCartObsFromPage()">${esc(window._sellerCurrentObs || '')}</textarea></div></div><div class="seller-cart-summary-box" style="margin-top:14px;padding:12px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;"><div style="display:flex;justify-content:space-between;font-size:14px;margin-bottom:6px"><span>Subtotal dos itens:</span><strong id="sellerCartSubtotal">${money(0)}</strong></div><div id="sellerCartDiscountRow" style="display:none;justify-content:space-between;font-size:14px;color:#16a34a;margin-bottom:6px"><span>Desconto aplicado:</span><strong id="sellerCartDiscountDisplay">-R$ 0,00</strong></div><div class="seller-cart-total" style="display:flex;justify-content:space-between;font-size:17px;font-weight:800;border-top:1px solid #cbd5e1;padding-top:8px;color:var(--xv-brand-navy,#061a4f)"><span>Total a pagar:</span><strong id="sellerCartTotal" class="orange">${money(0)}</strong></div></div><button class="btn primary seller-finalize" style="width:100%;margin-top:14px;padding:12px;font-size:16px;font-weight:750" onclick="submitSellerOrder('${client.id}')">Finalizar pedido e gerar PDF</button></section></div><button id="sellerMinimalCartFab" class="seller-cart-fab" type="button" aria-label="Abrir carrinho do pedido" onclick="openSellerFloatingCart()"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="9" cy="20" r="1.5"/><circle cx="18" cy="20" r="1.5"/><path d="M2.5 3.5h2.5l2.3 11.2a1.5 1.5 0 0 0 1.5 1.2h8.8a1.5 1.5 0 0 0 1.45-1.1L21 7.5H6"/></svg></button></div>`;
    sellerShowCategories();
    renderSellerNewOrderCart();
    initSellerFloatingCart();
    initSellerScrollFloatingBack();
    if (removedDraftNames.length > 0) {
      await saveSellerDraftCart(client.id).catch(() => { });
      toastRole('Itens esgotados/indisponíveis foram removidos do rascunho: ' + removedDraftNames.join(', '), true);
    }
  } catch (err) {
    console.error('Erro em sellerNewOrder:', err);
    alert('Não foi possível iniciar o pedido para este cliente: ' + (err.message || 'Erro de comunicação ou dados'));
  }
}
function sellerRender(items) {
  const el = $('#sellerProducts');
  if (!el) return;
  el.innerHTML = items.map(p => {
    const tName = esc(p.tabela_preco_nome || p.tabela_nome || 'Oferta');
    const hasMin = p.preco_tabela != null && Number(p.quantidade_minima) > 1;
    const avail = getSellerAvailableStock(p);
    const maxSt = avail === null ? 99999 : avail;
    const unavailable = isSellerProductUnavailable(p);
    const badgeLabel = Number(p.esgotado) === 1 ? 'ESGOTADO' : 'SEM ESTOQUE';
    return `<article class="product-card" data-seller-product-id="${esc(p.id)}">${productThumbHtml(p, p.marca || 'PRODUTO')}<h4>${esc(p.nome)}</h4><div class="muted">${esc(p.tamanho || p.sabor || p.sku || '')}</div>${hasMin ? `<div class="promo-label" style="${unavailable ? '' : 'cursor:pointer;'}display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap" ${unavailable ? '' : `onclick="selectSellerMinQty('${p.id}',${Number(p.quantidade_minima)},${maxSt})" title="Clique para selecionar ${p.quantidade_minima} un. com preço ${tName}"`}><span>🏷️ ${tName}: <strong>${money(p.preco_tabela)}</strong> (a partir de ${p.quantidade_minima} un.)</span>${unavailable ? '' : `<span style="background:rgba(255,255,255,0.25);padding:2px 7px;border-radius:6px;font-size:11px;font-weight:800;text-decoration:underline">Selecionar ${p.quantidade_minima} un.</span>`}</div>` : (p.preco_tabela != null ? `<div class="promo-label">🏷️ ${tName}: ${money(p.preco_tabela)}</div>` : '')}<div class="product-price" id="seller_price_${esc(p.id)}">${money(p.preco_aplicado ?? p.preco_base)}</div>${unavailable ? `<div class="promo-label" style="background:#b42318">${badgeLabel}</div><button class="btn" disabled>Indisponível</button>` : `<div class="muted" style="margin-bottom:6px">Estoque disponível: ${p.quantidade_disponivel ?? 'N/A'}</div><div class="seller-card-qty-row"><span class="seller-card-qty-label">Qtd:</span><div class="seller-qty-stepper"><button type="button" aria-label="Diminuir quantidade" onclick="stepSellerCardQty('${p.id}',-1,${maxSt})">−</button><input type="number" id="seller_qty_${esc(p.id)}" value="1" min="1" max="${maxSt}" step="1" inputmode="numeric" onchange="sanitizeSellerCardQty(this,${maxSt},'${p.id}')" oninput="updateSellerCardPriceDisplay('${p.id}')"><button type="button" aria-label="Aumentar quantidade" onclick="stepSellerCardQty('${p.id}',1,${maxSt})">＋</button></div></div><button class="btn primary seller-add-btn" style="width:100%" onclick="addSellerNewOrderItemWithQty('${p.id}')">Adicionar ao carrinho</button>`}</article>`;
  }).join('');
}
function updateSellerCardPriceDisplay(id) { const p = (window.sellerProducts || []).find(x => x.id === id); const el = document.getElementById('seller_qty_' + id); const priceEl = document.getElementById('seller_price_' + id); if (!p || !priceEl) return; const q = Math.max(1, parseInt(el?.value, 10) || 1); priceEl.textContent = money(priceForLine(p, q)) }
function selectSellerMinQty(id, minQty, maxStock) {
  const p = (window.sellerProducts || []).find(x => x.id === id);
  if (p && isSellerProductUnavailable(p)) { toastRole(getSellerUnavailableMessage(p), true); return; }
  const el = document.getElementById('seller_qty_' + id); if (!el) return;
  const avail = p ? getSellerAvailableStock(p) : (maxStock === null || maxStock === undefined ? null : Math.max(0, Number(maxStock) || 0));
  const max = avail === null ? 99999 : avail;
  if (max <= 0) { toastRole(getSellerUnavailableMessage(p), true); return; }
  const target = Math.max(1, Math.min(max, Number(minQty) || 1));
  el.value = target; updateSellerCardPriceDisplay(id);
  const tName = p?.tabela_preco_nome || p?.tabela_nome || 'Oferta';
  if (target < Number(minQty)) { toastRole(`Estoque máximo disponível: ${max} un.`, true) } else { toastRole(`✓ ${target} un. selecionadas — ${tName}: ${money(priceForLine(p, target))}/un`) }
}
function setSellerCartMinQty(id, minQty) {
  const item = window.sellerOrderItems?.get(id); if (!item) return;
  const prod = (window.sellerProducts || []).find(x => x.id === id) || item;
  if (isSellerProductUnavailable(prod)) {
    window.sellerOrderItems.delete(id);
    renderSellerNewOrderCart(); updateFloatingCartTotals(); saveSellerDraftCart();
    if ($('#sellerFloatingCartModal')) openSellerFloatingCart();
    toastRole(getSellerUnavailableMessage(prod), true);
    return;
  }
  const avail = getSellerAvailableStock(prod);
  const max = avail === null ? 99999 : avail;
  if (max <= 0) {
    window.sellerOrderItems.delete(id);
    renderSellerNewOrderCart(); updateFloatingCartTotals(); saveSellerDraftCart();
    if ($('#sellerFloatingCartModal')) openSellerFloatingCart();
    toastRole(getSellerUnavailableMessage(prod), true);
    return;
  }
  const next = Math.max(1, Math.min(max, Number(minQty) || 1));
  item.quantidade = next; item.preco = priceForLine(prod, next); item.estoque = avail === null ? null : avail;
  renderSellerNewOrderCart(); updateFloatingCartTotals(); saveSellerDraftCart();
  if ($('#sellerFloatingCartModal')) openSellerFloatingCart();
  toastRole(`✓ Quantidade ajustada para ${next} un. (${money(item.preco)}/un)`);
}
function stepSellerCardQty(id, delta, maxStock) {
  const p = (window.sellerProducts || []).find(x => x.id === id);
  if (p && isSellerProductUnavailable(p)) { toastRole(getSellerUnavailableMessage(p), true); return; }
  const el = document.getElementById('seller_qty_' + id); if (!el) return;
  const avail = p ? getSellerAvailableStock(p) : (maxStock === null || maxStock === undefined ? null : Math.max(0, Number(maxStock) || 0));
  const max = avail === null ? 99999 : avail;
  if (max <= 0) { el.value = 0; toastRole(getSellerUnavailableMessage(p), true); return; }
  const cur = parseInt(el.value, 10) || 1;
  el.value = Math.max(1, Math.min(max, cur + delta));
  updateSellerCardPriceDisplay(id);
}
function sanitizeSellerCardQty(el, maxStock, id) {
  if (!el) return;
  const p = id ? (window.sellerProducts || []).find(x => x.id === id) : null;
  const avail = p ? getSellerAvailableStock(p) : (maxStock === null || maxStock === undefined ? null : Math.max(0, Number(maxStock) || 0));
  const max = avail === null ? 99999 : avail;
  if (max <= 0 || (p && isSellerProductUnavailable(p))) { el.value = 0; toastRole(getSellerUnavailableMessage(p), true); return; }
  let v = parseInt(el.value, 10);
  if (isNaN(v) || v < 1) v = 1;
  if (v > max) { v = max; toastRole(`Estoque máximo disponível: ${max} un.`, true) }
  el.value = v;
  if (id) updateSellerCardPriceDisplay(id);
}
function addSellerNewOrderItemWithQty(id) {
  const p = (window.sellerProducts || []).find(x => x.id === id);
  if (!p || isSellerProductUnavailable(p)) { toastRole(getSellerUnavailableMessage(p), true); return; }
  const el = document.getElementById('seller_qty_' + id);
  const qty = parseInt(el?.value, 10) || 1;
  addSellerNewOrderItem(id, qty);
  if (el) { el.value = 1; updateSellerCardPriceDisplay(id) }
}
function addSellerNewOrderItem(id, qty = 1) {
  const p = (window.sellerProducts || []).find(x => x.id === id);
  if (!p || isSellerProductUnavailable(p)) {
    toastRole(p ? getSellerUnavailableMessage(p) : 'Produto indisponível.', true);
    return;
  }
  const avail = getSellerAvailableStock(p);
  const maxStock = avail === null ? 99999 : avail;
  if (maxStock <= 0) {
    toastRole(getSellerUnavailableMessage(p), true);
    return;
  }
  if (!window.sellerOrderItems) window.sellerOrderItems = new Map();
  const current = window.sellerOrderItems.get(id);
  const addQty = Math.max(1, Number(qty) || 1);
  const next = Math.min(maxStock, Number(current?.quantidade || 0) + addQty);
  if (next <= 0) {
    window.sellerOrderItems.delete(id);
    renderSellerNewOrderCart(); updateSellerCartFloating(); saveSellerDraftCart();
    toastRole(getSellerUnavailableMessage(p), true);
    return;
  }
  window.sellerOrderItems.set(id, { ...p, produto_id: id, quantidade: next, nome: p.nome, preco: priceForLine(p, next), estoque: avail === null ? null : avail });
  renderSellerNewOrderCart(); updateSellerCartFloating(); flashSellerProductAdded(id); saveSellerDraftCart();
}
function flashSellerProductAdded(id) { const card = document.querySelector(`[data-seller-product-id="${CSS.escape(id)}"]`); if (!card) return; card.classList.remove('seller-product-added'); void card.offsetWidth; card.classList.add('seller-product-added'); const btn = card.querySelector('.seller-add-btn'); if (btn) { const original = btn.textContent; btn.textContent = '✓ Adicionado'; btn.classList.add('seller-add-confirm'); clearTimeout(btn._confirmTimer); btn._confirmTimer = setTimeout(() => { btn.textContent = original; btn.classList.remove('seller-add-confirm') }, 900) } }
function updateSellerCartFloating() { const count = [...(window.sellerOrderItems?.values() || [])].reduce((n, i) => n + i.quantidade, 0); const el = $('#sellerFloatingCartCount'); if (el) el.textContent = count; const label = $('#sellerFloatingCartLabel'); if (label) label.textContent = count ? `${count} ${count === 1 ? 'item' : 'itens'}` : 'Carrinho' }
function openSellerFloatingCart() {
  const items = [...(window.sellerOrderItems?.values() || [])];
  const subtotal = items.reduce((n, i) => n + i.quantidade * i.preco, 0);
  const count = items.reduce((n, i) => n + i.quantidade, 0);
  const calc = getSellerDiscountCalculations(subtotal);
  const existing = $('#sellerFloatingCartModal');
  if (existing) existing.remove();
  document.body.insertAdjacentHTML('beforeend', `<div id="sellerFloatingCartModal" class="seller-cart-overlay seller-cart-fullscreen-overlay"><aside class="seller-floating-cart seller-cart-fullscreen"><div class="panel-title seller-cart-fullscreen-header"><button type="button" class="btn seller-cart-back-btn" onclick="closeSellerFloatingCart()">← Voltar</button><h2>🛒 Carrinho do pedido</h2><div style="display:flex;gap:6px"><button type="button" class="btn" style="padding:4px 8px;font-size:12px;color:#b42318;border-color:#fecdca" onclick="sellerClearCartAndDraft()" title="Limpar carrinho">🗑️ Limpar</button><button type="button" class="btn" aria-label="Fechar carrinho" onclick="closeSellerFloatingCart()">✕</button></div></div><div class="seller-cart-fullscreen-body"><div class="seller-floating-count"><strong>${count} ${count === 1 ? 'item selecionado' : 'itens selecionados'}</strong></div><div class="seller-floating-items">${items.length ? items.map(i => { const tName = esc(i.tabela_preco_nome || i.tabela_nome || 'Oferta'); const hasMin = i.preco_tabela != null && Number(i.quantidade_minima) > 1; const prodRef = (window.sellerProducts || []).find(x => x.id === i.produto_id) || i; const isUnavailable = isSellerProductUnavailable(prodRef); const unavailBadge = Number(prodRef?.esgotado) === 1 ? 'ESGOTADO' : 'SEM ESTOQUE'; return `<div class="seller-floating-line${isUnavailable ? ' seller-cart-line-unavailable' : ''}" ${isUnavailable ? 'style="border:1px solid #fca5a5;background:#fff5f5;border-radius:8px;padding:8px"' : ''}><div><strong>${esc(i.nome)}${isUnavailable ? ` <span class="badge badge-sold-out" style="background:#fde2e2;color:#b42318;border:1px solid #f5b5b5;font-size:11px;padding:1px 6px">${unavailBadge}</span>` : ''}</strong><div class="muted">${money(i.preco)} · estoque ${i.estoque ?? 'N/A'}</div>${hasMin && !isUnavailable && i.quantidade < Number(i.quantidade_minima) ? `<button type="button" class="btn" style="margin-top:4px;padding:2px 8px;font-size:11px;font-weight:750;background:#fff7ed;color:var(--xv-orange,#fd5e02);border:1px solid #fdba74" onclick="setSellerCartMinQty('${i.produto_id}',${Number(i.quantidade_minima)})">🏷️ ${tName}: ${money(i.preco_tabela)} (mín. ${i.quantidade_minima} un.) · Aplicar</button>` : (hasMin && !isUnavailable ? `<small style="color:#16a34a;font-weight:750;display:block">✓ ${tName} aplicado (${money(i.preco_tabela)}/un)</small>` : '')}</div><div class="seller-floating-controls"><button type="button" class="btn" onclick="changeSellerNewOrderQty('${i.produto_id}',-1);openSellerFloatingCart()">−</button><strong>${i.quantidade}</strong><button type="button" class="btn" onclick="changeSellerNewOrderQty('${i.produto_id}',1);openSellerFloatingCart()">+</button><button type="button" class="btn danger" onclick="removeSellerNewOrderItem('${i.produto_id}');openSellerFloatingCart()">Remover</button></div></div>` }).join('') : '<div class="empty-state">Nenhum produto adicionado.</div>'}</div><div class="form seller-floating-form"><div class="field"><label>Desconto</label><div class="seller-discount-row"><span>Tipo</span><select id="sellerFloatingDiscountType" onchange="syncSellerFloatingDiscount()"><option value="VALOR" ${calc.type === 'VALOR' ? 'selected' : ''}>R$ valor</option><option value="PERCENTUAL" ${calc.type === 'PERCENTUAL' ? 'selected' : ''}>%</option></select><input id="sellerFloatingDiscount" type="number" min="0" step="0.01" value="${calc.val || 0}" oninput="syncSellerFloatingDiscount()"></div></div><div class="field"><label>Observação</label><textarea id="sellerFloatingObs" rows="2" oninput="syncSellerFloatingObs()">${esc(window._sellerCurrentObs || $('#sellerObs')?.value || '')}</textarea></div></div></div><div class="seller-cart-fullscreen-footer"><div class="seller-floating-summary-box" style="padding:12px;background:#f8fafc;border-radius:10px;margin-bottom:10px;border:1px solid #dfe5ed"><div style="display:flex;justify-content:space-between;font-size:14px;margin-bottom:4px"><span>Subtotal dos itens:</span><strong id="sellerFloatingSubtotal">${money(subtotal)}</strong></div><div id="sellerFloatingDiscountRow" style="display:${calc.discountAmount > 0 ? 'flex' : 'none'};justify-content:space-between;font-size:14px;color:#16a34a;margin-bottom:4px"><span>Desconto aplicado:</span><strong id="sellerFloatingDiscountDisplay">-${money(calc.discountAmount)}</strong></div><div class="seller-floating-total" style="display:flex;justify-content:space-between;font-size:17px;font-weight:800;border-top:1px solid #cbd5e1;padding-top:6px;color:var(--xv-brand-navy,#061a4f)"><span>Total a pagar:</span><strong id="sellerFloatingTotal" class="orange">${money(calc.total)}</strong></div></div><button class="btn primary seller-finalize" onclick="closeSellerFloatingCart();submitSellerOrder(window.sellerCurrentClientId)" ${items.length ? '' : 'disabled'}>Finalizar pedido e gerar PDF</button></div></aside></div>`);
}
function closeSellerFloatingCart() { document.querySelector('#sellerFloatingCartModal')?.remove() }
function syncSellerFloatingDiscount() {
  const source = $('#sellerFloatingDiscount');
  const type = $('#sellerFloatingDiscountType');
  window._sellerCurrentDiscountVal = Number(source?.value || 0);
  window._sellerCurrentDiscountType = type?.value || 'VALOR';
  const target = $('#sellerDiscount');
  const targetType = $('#sellerDiscountType');
  if (target && source) target.value = source.value;
  if (targetType && type) targetType.value = type.value;
  updateFloatingCartTotals();
  renderSellerNewOrderCart();
}
function syncSellerCartDiscountFromPage() {
  const source = $('#sellerDiscount');
  const type = $('#sellerDiscountType');
  window._sellerCurrentDiscountVal = Number(source?.value || 0);
  window._sellerCurrentDiscountType = type?.value || 'VALOR';
  const target = $('#sellerFloatingDiscount');
  const targetType = $('#sellerFloatingDiscountType');
  if (target && source) target.value = source.value;
  if (targetType && type) targetType.value = type.value;
  updateFloatingCartTotals();
  renderSellerNewOrderCart();
}
function syncSellerFloatingObs() {
  const source = $('#sellerFloatingObs'), target = $('#sellerObs');
  window._sellerCurrentObs = source?.value || '';
  if (source && target) target.value = source.value;
}
function syncSellerCartObsFromPage() {
  const source = $('#sellerObs'), target = $('#sellerFloatingObs');
  window._sellerCurrentObs = source?.value || '';
  if (source && target) target.value = source.value;
}
function updateFloatingCartTotals() {
  const items = [...(window.sellerOrderItems?.values() || [])];
  const subtotal = items.reduce((n, i) => n + i.quantidade * i.preco, 0);
  const calc = getSellerDiscountCalculations(subtotal);
  const sub = $('#sellerFloatingSubtotal');
  const discRow = $('#sellerFloatingDiscountRow');
  const discDisp = $('#sellerFloatingDiscountDisplay');
  const tot = $('#sellerFloatingTotal');
  if (sub) sub.textContent = money(subtotal);
  if (discRow && discDisp) {
    if (calc.discountAmount > 0) {
      discRow.style.display = 'flex';
      discDisp.textContent = `-${money(calc.discountAmount)}`;
    } else {
      discRow.style.display = 'none';
    }
  }
  if (tot) tot.textContent = money(calc.total);
}
function changeSellerNewOrderQty(id, delta) {
  const item = window.sellerOrderItems?.get(id);
  if (!item) return;
  const prod = (window.sellerProducts || []).find(x => x.id === id) || item;
  if (delta > 0 && isSellerProductUnavailable(prod)) {
    window.sellerOrderItems.delete(id);
    renderSellerNewOrderCart(); updateFloatingCartTotals(); saveSellerDraftCart();
    toastRole(getSellerUnavailableMessage(prod), true);
    return;
  }
  const avail = getSellerAvailableStock(prod);
  const max = avail === null ? 99999 : avail;
  if (max <= 0) {
    window.sellerOrderItems.delete(id);
    renderSellerNewOrderCart(); updateFloatingCartTotals(); saveSellerDraftCart();
    toastRole(getSellerUnavailableMessage(prod), true);
    return;
  }
  const next = Math.max(0, Math.min(max, Number(item.quantidade || 0) + Number(delta || 0)));
  if (!next) window.sellerOrderItems.delete(id);
  else {
    item.quantidade = next;
    item.preco = priceForLine(prod, next);
    item.estoque = avail === null ? null : avail;
  }
  renderSellerNewOrderCart(); updateFloatingCartTotals(); saveSellerDraftCart();
}
function removeSellerNewOrderItem(id) { window.sellerOrderItems?.delete(id); renderSellerNewOrderCart(); updateFloatingCartTotals(); saveSellerDraftCart(); }
function renderSellerNewOrderCart() {
  const host = $('#sellerCartItems');
  if (!host) return;
  const items = [...(window.sellerOrderItems?.values() || [])];
  const count = items.reduce((n, i) => n + i.quantidade, 0);
  const subtotal = items.reduce((n, i) => n + i.quantidade * i.preco, 0);
  const calc = getSellerDiscountCalculations(subtotal);
  if ($('#sellerCartCount')) $('#sellerCartCount').textContent = `${count} ${count === 1 ? 'item' : 'itens'}`;
  updateSellerCartFloating();
  if ($('#sellerCartSubtotal')) $('#sellerCartSubtotal').textContent = money(subtotal);
  const discRow = $('#sellerCartDiscountRow');
  const discDisplay = $('#sellerCartDiscountDisplay');
  const totalDisplay = $('#sellerCartTotal');
  if (discRow && discDisplay && totalDisplay) {
    if (calc.discountAmount > 0) {
      discRow.style.display = 'flex';
      discDisplay.textContent = `-${money(calc.discountAmount)}`;
    } else {
      discRow.style.display = 'none';
    }
    totalDisplay.textContent = money(calc.total);
  }
  host.innerHTML = items.length ? items.map(i => { const tName = esc(i.tabela_preco_nome || i.tabela_nome || 'Oferta'); const hasMin = i.preco_tabela != null && Number(i.quantidade_minima) > 1; const prodRef = (window.sellerProducts || []).find(x => x.id === i.produto_id) || i; const isUnavailable = isSellerProductUnavailable(prodRef); const unavailBadge = Number(prodRef?.esgotado) === 1 ? 'ESGOTADO' : 'SEM ESTOQUE'; return `<div class="seller-cart-line${isUnavailable ? ' seller-cart-line-unavailable' : ''}" ${isUnavailable ? 'style="border:1px solid #fca5a5;background:#fff5f5;border-radius:8px;padding:8px"' : ''}><div class="seller-cart-info"><strong>${esc(i.nome)}${isUnavailable ? ` <span class="badge badge-sold-out" style="background:#fde2e2;color:#b42318;border:1px solid #f5b5b5;font-size:11px;padding:1px 6px">${unavailBadge}</span>` : ''}</strong><span class="muted">${money(i.preco)} · estoque ${i.estoque ?? 'N/A'}</span>${hasMin && !isUnavailable && i.quantidade < Number(i.quantidade_minima) ? `<button type="button" class="btn" style="margin-top:4px;padding:2px 8px;font-size:11px;font-weight:750;background:#fff7ed;color:var(--xv-orange,#fd5e02);border:1px solid #fdba74" onclick="setSellerCartMinQty('${i.produto_id}',${Number(i.quantidade_minima)})">🏷️ ${tName}: ${money(i.preco_tabela)} (mín. ${i.quantidade_minima} un.) · Aplicar ${i.quantidade_minima} un.</button>` : (hasMin && !isUnavailable ? `<small style="color:#16a34a;font-weight:750;display:block">✓ ${tName} aplicado (${money(i.preco_tabela)}/un)</small>` : '')}</div><div class="seller-cart-controls"><button type="button" class="btn" onclick="changeSellerNewOrderQty('${i.produto_id}',-1)">−</button><strong>${i.quantidade}</strong><button type="button" class="btn" onclick="changeSellerNewOrderQty('${i.produto_id}',1)">+</button><button type="button" class="btn danger" onclick="removeSellerNewOrderItem('${i.produto_id}')">Remover</button></div></div>` }).join('') : '<span class="muted">Nenhum produto selecionado. Use "Adicionar ao carrinho" no catálogo acima.</span>';
}
function initSellerFloatingCart() { const nav = document.querySelector('.mobile-nav'); if (!document.querySelector('#sellerFloatingCart')) { const btnHtml = `<button id="sellerFloatingCart" class="btn seller-floating-cart-btn" type="button" aria-label="Abrir carrinho do pedido" onclick="openSellerFloatingCart()"><span class="seller-cart-icon">🛒</span><span id="sellerFloatingCartLabel">Carrinho</span><b id="sellerFloatingCartCount">0</b></button>`; if (nav) nav.insertAdjacentHTML('beforeend', btnHtml); else document.body.insertAdjacentHTML('beforeend', btnHtml); } updateSellerCartFloating() }
function handleSellerScrollFloatingBack() {
  const lvl = window._sellerBackNavLevel;
  if (lvl === 'PRODUCTS_SUB') {
    if (window.sellerCurrentCatId) sellerShowSubcategories(window.sellerCurrentCatId);
    else sellerShowCategories();
    return;
  }
  if (lvl === 'SUBCATEGORIES') {
    sellerShowCategories();
    return;
  }
  if (lvl === 'CATEGORIES') {
    if (typeof window.scrollTo === 'function') window.scrollTo({ top: 0, behavior: 'smooth' });
    return;
  }
  seller();
}
function updateSellerScrollFloatingBackLabel() {
  const btn = document.getElementById('sellerScrollBackBtn');
  if (!btn) return;
  const lvl = window._sellerBackNavLevel;
  let text = '← Voltar';
  if (lvl === 'PRODUCTS_SUB') text = '← Voltar às Subcategorias';
  else if (lvl === 'SUBCATEGORIES') text = '← Voltar às Categorias';
  else if (lvl === 'STOCK') text = '← Voltar para Clientes';
  else if (lvl === 'CATEGORIES') text = '↑ Topo';
  const span = btn.querySelector('.seller-scroll-back-label');
  if (span) span.textContent = text;
  if (typeof btn.setAttribute === 'function') {
    btn.setAttribute('aria-label', lvl === 'CATEGORIES' ? 'Voltar ao topo' : 'Voltar');
  }
}
function initSellerScrollFloatingBack() {
  let btn = document.getElementById('sellerScrollBackBtn');
  if (!btn) {
    document.body.insertAdjacentHTML('beforeend', `<button id="sellerScrollBackBtn" type="button" class="seller-scroll-back-btn" aria-label="Voltar" onclick="handleSellerScrollFloatingBack()"><span class="seller-scroll-back-label">← Voltar</span></button>`);
    btn = document.getElementById('sellerScrollBackBtn');
  }
  updateSellerScrollFloatingBackLabel();
  const onScroll = () => {
    const b = document.getElementById('sellerScrollBackBtn');
    if (!b) return;
    const hasCatalogOrStock = Boolean(document.getElementById('sellerCatalogRoot') || document.getElementById('sellerStockList'));
    if (!hasCatalogOrStock) {
      b.classList.remove('visible');
      return;
    }
    const activeEl = document.activeElement;
    const isInputFocused = Boolean(activeEl && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA' || activeEl.tagName === 'SELECT'));
    if (isInputFocused) {
      b.classList.remove('visible');
      return;
    }
    const y = window.scrollY || document.documentElement.scrollTop || document.body.scrollTop || 0;
    if (y > 140) b.classList.add('visible');
    else b.classList.remove('visible');
  };
  if (window._sellerScrollBackHandler && typeof window.removeEventListener === 'function') {
    window.removeEventListener('scroll', window._sellerScrollBackHandler);
  }
  if (window._sellerScrollBackFocusInHandler && typeof document.removeEventListener === 'function') {
    document.removeEventListener('focusin', window._sellerScrollBackFocusInHandler);
  }
  if (window._sellerScrollBackFocusOutHandler && typeof document.removeEventListener === 'function') {
    document.removeEventListener('focusout', window._sellerScrollBackFocusOutHandler);
  }
  window._sellerScrollBackHandler = onScroll;
  window._sellerScrollBackFocusInHandler = onScroll;
  window._sellerScrollBackFocusOutHandler = () => {
    onScroll();
    setTimeout(onScroll, 0);
  };
  if (typeof window.addEventListener === 'function') {
    window.addEventListener('scroll', onScroll, { passive: true });
  }
  if (typeof document.addEventListener === 'function') {
    document.addEventListener('focusin', window._sellerScrollBackFocusInHandler);
    document.addEventListener('focusout', window._sellerScrollBackFocusOutHandler);
  }
  onScroll();
}
window.handleSellerScrollFloatingBack = handleSellerScrollFloatingBack;
window.initSellerScrollFloatingBack = initSellerScrollFloatingBack;
function sellerFilter(i) { const q = normSearch(i.value).trim(); sellerRender(!q ? window.sellerProducts : window.sellerProducts.filter(x => productSearchHaystack(x).includes(q))) }

async function getSellerOrderLocation() {
  try {
    if (window.AndroidApp?.getLastLocation) {
      const raw = window.AndroidApp.getLastLocation();
      if (raw) {
        const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
        if (
          parsed &&
          Number.isFinite(parsed.lat) &&
          Number.isFinite(parsed.lng) &&
          !(parsed.lat === 0 && parsed.lng === 0) &&
          (parsed.ageMs == null || (Number.isFinite(parsed.ageMs) && parsed.ageMs >= 0 && parsed.ageMs <= 45000)) &&
          (parsed.accuracy == null || (Number.isFinite(parsed.accuracy) && parsed.accuracy > 0 && parsed.accuracy <= 150))
        ) {
          return { lat: parsed.lat, lng: parsed.lng };
        }
      }
    }
  } catch (e) {
    console.warn('Native GPS fallback:', e);
  }

  if (typeof navigator !== 'undefined' && navigator.geolocation) {
    try {
      const pos = await new Promise((resolve, reject) => {
        navigator.geolocation.getCurrentPosition(resolve, reject, {
          enableHighAccuracy: true,
          timeout: 8000,
          maximumAge: 0
        });
      });
      if (
        pos &&
        pos.coords &&
        Number.isFinite(pos.coords.latitude) &&
        Number.isFinite(pos.coords.longitude) &&
        !(pos.coords.latitude === 0 && pos.coords.longitude === 0) &&
        (!Number.isFinite(pos.coords.accuracy) || pos.coords.accuracy <= 150)
      ) {
        return { lat: pos.coords.latitude, lng: pos.coords.longitude };
      }
    } catch (err) {
      console.warn('GPS não obtido:', err.message);
    }
  }

  return { lat: null, lng: null };
}
window.getSellerOrderLocation = getSellerOrderLocation;

async function submitSellerOrder(clientId) {
  const items = [...(window.sellerOrderItems?.values() || [])].filter(x => x.quantidade > 0);
  if (!items.length) return toastRole('Adicione pelo menos um produto ao carrinho.', true);
  const targetClientId = clientId || window.sellerCurrentClientId;
  if (!targetClientId) return toastRole('Cliente não selecionado para o pedido.', true);

  let catalogForCheck = Array.isArray(window.sellerProducts) && window.sellerProducts.length ? window.sellerProducts : null;
  if (!catalogForCheck) {
    catalogForCheck = await getOfflineProductsForClient(targetClientId).catch(() => null);
  }
  const catalogById = new Map((catalogForCheck || []).map(p => [p.id, p]));
  const unavailableInCart = items.filter(cartItem => {
    const prod = catalogById.get(cartItem.produto_id) || cartItem;
    return isSellerProductUnavailable(prod);
  });
  if (unavailableInCart.length) {
    if (!window.sellerProducts?.length && catalogForCheck?.length) window.sellerProducts = catalogForCheck;
    renderSellerNewOrderCart();
    if ($('#sellerFloatingCartModal')) openSellerFloatingCart();
    toastRole('Remova os produtos esgotados do carrinho antes de finalizar: ' + unavailableInCart.map(x => x.nome || x.produto_nome || x.produto_id).join(', '), true);
    return;
  }

  // Capture discount and notes before closing modals or resetting DOM
  const discType = window._sellerCurrentDiscountType || $('#sellerDiscountType')?.value || $('#sellerFloatingDiscountType')?.value || 'VALOR';
  const discVal = Number(window._sellerCurrentDiscountVal !== undefined ? window._sellerCurrentDiscountVal : ($('#sellerDiscount')?.value || $('#sellerFloatingDiscount')?.value || 0));
  const obs = (window._sellerCurrentObs !== undefined ? window._sellerCurrentObs : ($('#sellerObs')?.value || $('#sellerFloatingObs')?.value || '')).trim();

  const clientObj = window.sellerCurrentClient?.id === targetClientId
    ? window.sellerCurrentClient
    : ((window.sellerClients || []).find(c => c.id === targetClientId) || (window.sellerCrmData?.items || []).find(c => c.id === targetClientId));
  const cliente_nome = clientObj?.nome_fantasia || clientObj?.razao_social || 'Cliente';
  const numero_provisorio = 'OFF-' + Date.now().toString(36).toUpperCase().slice(-6);
  const itens_detalhados = items.map(x => {
    const quantidade = Number(x.quantidade);
    const preco_unitario = priceForLine(x, quantidade);
    return {
      produto_id: x.produto_id,
      produto_nome: x.nome || x.produto_nome || 'Produto',
      quantidade,
      preco_unitario
    };
  });
  const subtotalEst = itens_detalhados.reduce((acc, it) => acc + it.quantidade * it.preco_unitario, 0);
  const discAmt = discType === 'PERCENTUAL'
    ? Math.min(subtotalEst, Math.round(subtotalEst * Math.min(100, Math.max(0, discVal))) / 100)
    : Math.min(subtotalEst, Math.max(0, discVal));
  const total_estimado = Math.max(0, Math.round((subtotalEst - discAmt) * 100) / 100);
  const offlineMeta = {
    cliente_id: targetClientId,
    cliente_nome,
    numero_provisorio,
    itens_detalhados,
    desconto_tipo: discType,
    desconto_valor: discVal,
    modalidade_entrega: 'ENTREGA',
    observacoes: obs,
    total_estimado
  };

  const itens = items.map(x => ({ produto_id: x.produto_id, quantidade: Number(x.quantidade) }));
  window._sellerLastOrderedClientId = targetClientId;
  window._sellerPendingFocusAfterOrder = true;
  window._sellerSavedSearch = '';
  const searchInput = document.getElementById('sellerClientSearch');
  if (searchInput) searchInput.value = '';
  window.sellerOrderItems = new Map();
  closeSellerFloatingCart();
  clearSellerDraftCart(targetClientId).catch(() => { });
  toastRole('Enviando pedido...');
  sellerOrders();
  Realtime.emit('orders_changed');
  Realtime.emit('stock_changed');
  try {
    let sellerGeo = { lat: null, lng: null };
    try { sellerGeo = await getSellerOrderLocation(); } catch (_) { }
    const x = await api('/api/orders', {
      method: 'POST',
      body: JSON.stringify({
        cliente_id: targetClientId,
        itens,
        origem: 'VENDEDOR',
        modalidade_entrega: 'ENTREGA',
        desconto_tipo: discType,
        desconto_valor: discVal,
        observacoes: obs,
        origem_lat: sellerGeo?.lat ?? null,
        origem_lng: sellerGeo?.lng ?? null
      }),
      headers: { 'Idempotency-Key': 'SELLER-' + crypto.randomUUID() },
      offlineMeta
    });
    if (x?.offline) {
      toastRole('Pedido salvo offline.');
      await sellerOrders();
      return;
    }
    if (x?.item?.id) {
      await offlinePut('kv', 'sellerOrderDetail_' + x.item.id, {
        order: {
          ...x.item,
          cliente_nome: x.item.cliente_nome || cliente_nome
        },
        items: itens_detalhados.map(it => ({
          produto_id: it.produto_id,
          produto_nome: it.produto_nome,
          quantidade: it.quantidade,
          preco_unitario_aplicado: it.preco_unitario,
          subtotal: Math.round(it.preco_unitario * 100) * it.quantidade / 100
        }))
      }).catch(() => { });
    }
    toastRole('✓ Pedido ' + (x?.item?.numero || '') + ' criado e PDF gerado!');
    await sellerOrders();
  } catch (e) { toastRole(e.message, true) }
}
async function sellerStock() { window.sellerCatalogMode = null; captureSellerPortfolioState(); const x = await api('/api/seller/stock'); window._sellerBackNavLevel = 'STOCK'; document.body.innerHTML = `<div class="mobile-shell"><div class="mobile-content">${mobileHeader('Estoque disponível', `${esc(me.nome)} · Somente consulta`)}<div class="mobile-nav" style="margin-top:15px"><button class="btn" onclick="seller()">← Clientes</button><button class="btn" onclick="sellerOrders()">▣ Pedidos</button><button class="btn primary" onclick="sellerStock()">↻ Atualizar</button></div><div class="mobile-card"><input id="sellerStockSearch" class="search" style="background:#fff;color:#172033" placeholder="Pesquisar produto" oninput="sellerStockFilter(this)"></div><div id="sellerStockList">${x.items.map(sellerStockRow).join('')}</div></div></div>`; initSellerScrollFloatingBack() }
function sellerStockRow(x) { const isSoldOut = Number(x.esgotado) === 1; return `<article class="mobile-card seller-stock-row" data-search="${esc(productSearchHaystack(x))}"><div class="route-row">${x.foto_url ? `<img class="catalog-mini-photo" src="${esc(x.foto_url)}" alt="${esc(x.nome)}" onerror="this.style.display='none'">` : `<div class="client-icon">◉</div>`}<div><h3>${esc(x.nome)}${isSoldOut ? ' <span class="badge badge-sold-out" style="background:#fde2e2;color:#b42318;border:1px solid #f5b5b5;font-size:11px;padding:1px 6px">ESGOTADO</span>' : ''}</h3><div class="muted">SKU: ${esc(x.sku)}</div><div class="muted">${esc(x.descricao || 'Sem descrição')}</div></div><strong class="orange">${x.quantidade_disponivel}</strong></div></article>` }
function sellerStockFilter(i) { const q = normSearch(i.value).trim(); document.querySelectorAll('.seller-stock-row').forEach(x => x.style.display = !q || x.dataset.search.includes(q) ? '' : 'none') }
async function retryOfflineOrderSync(queueId) {
  try {
    const item = await offlineQueueGet(queueId);
    if (!item) return sellerOrders();
    await offlineQueuePut({
      ...item,
      sync_status: 'PENDING',
      sync_error: null,
      http_status: null,
      headers: {
        ...(item.headers || {}),
        'Idempotency-Key': 'SELLER-' + crypto.randomUUID()
      }
    });
    await sellerOrders();
    if (navigator.onLine) {
      await syncOfflineQueue();
    } else {
      toastRole('Sem conexão no momento. O pedido será reenviado assim que a rede voltar.', true);
    }
  } catch (e) {
    toastRole(e.message || 'Erro ao tentar reenviar pedido.', true);
  }
}
window.retryOfflineOrderSync = retryOfflineOrderSync;
async function sellerOrders() {
  window.sellerCatalogMode = null;
  window._editingOfflineQueueId = null;
  captureSellerPortfolioState();
  let x;
  try {
    x = await api('/api/orders');
    await offlinePut('kv', 'sellerOrders', x);
  } catch (e) {
    x = await offlineGet('kv', 'sellerOrders') || { items: [] };
  }
  const queueItems = await offlineQueueGetAll().catch(() => []);
  const pendingCancels = new Set();
  const pendingEdits = new Map();
  const offlineCreates = [];
  for (const q of (queueItems || [])) {
    const m = (q.method || 'POST').toUpperCase();
    const cancelMatch = m === 'POST' && String(q.path || '').match(/^\/api\/orders\/([^/]+)\/cancel$/);
    if (cancelMatch) {
      pendingCancels.add(decodeURIComponent(cancelMatch[1]));
      continue;
    }
    const editMatch = m === 'PUT' && String(q.path || '').match(/^\/api\/orders\/([^/]+)$/);
    if (editMatch) {
      const oid = decodeURIComponent(editMatch[1]);
      const prev = pendingEdits.get(oid);
      if (!prev || String(q.created_at || '') >= String(prev.created_at || '')) {
        pendingEdits.set(oid, q);
      }
      continue;
    }
    if (m === 'POST' && q.path === '/api/orders') {
      let bodyObj = {};
      try { bodyObj = JSON.parse(q.body || '{}'); } catch (_) { }
      offlineCreates.push({
        id: 'OFF-' + q.id,
        queue_id: q.id,
        offline_pending: true,
        sync_status: q.sync_status || 'PENDING',
        sync_error: q.sync_error || null,
        http_status: q.http_status || null,
        numero: q.meta?.numero_provisorio || ('OFF-' + String(q.id).slice(0, 6).toUpperCase()),
        cliente_id: q.meta?.cliente_id || bodyObj.cliente_id || '',
        cliente_nome: q.meta?.cliente_nome || 'Cliente',
        created_at: q.created_at,
        origem: 'VENDEDOR',
        status: 'PENDENTE',
        total: Number(q.meta?.total_estimado ?? 0),
        observacoes: q.meta?.observacoes ?? bodyObj.observacoes ?? ''
      });
    }
  }
  offlineCreates.sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
  const syncedItems = (x.items || [])
    .filter(o => !pendingCancels.has(o.id))
    .map(o => {
      const putItem = pendingEdits.get(o.id);
      if (!putItem) return o;
      return {
        ...o,
        total: putItem.meta?.total_estimado != null ? Number(putItem.meta.total_estimado) : o.total,
        observacoes: putItem.meta?.observacoes ?? o.observacoes,
        _hasPendingEdit: true
      };
    });
  const allItems = [...offlineCreates, ...syncedItems];
  document.body.innerHTML = `<div class="mobile-shell"><div class="mobile-content">${mobileHeader('Meus pedidos', `${esc(me.nome)} · Apenas pedidos do vendedor`)}<div class="mobile-nav" style="margin-top:15px;display:flex;gap:6px;flex-wrap:wrap;"><button class="btn" onclick="seller()">♙ Clientes</button><button class="btn primary" onclick="sellerOrders()">↻ Atualizar</button><button class="btn" onclick="sellerDashboard()">▦ Painel do mês</button></div><div class="section-title"><h2>Histórico</h2><span class="muted">${allItems.length} pedidos</span></div>${allItems.map(o => {
    if (o.offline_pending) {
      const isErr = o.sync_status === 'ERROR';
      const badgeHtml = isErr
        ? '<span class="badge" style="background:#fee2e2;color:#b91c1c;border:1px solid #fecaca">⚠️ Erro ao sincronizar</span>'
        : '<span class="badge" style="background:#fef3c7;color:#92400e;border:1px solid #fde68a">⏳ Pendente · Offline (aguardando envio)</span>';
      const errBoxHtml = isErr && o.sync_error
        ? `<div class="offline-sync-error-box">${esc(o.sync_error)}</div>`
        : '';
      const actionsHtml = isErr
        ? `<button class="btn primary" onclick="sellerEditOrder('${esc(o.id)}')">Editar e reenviar</button><button class="btn" onclick="retryOfflineOrderSync('${esc(o.queue_id)}')">Tentar reenviar</button><button class="btn danger" onclick="sellerCancelOrder('${esc(o.id)}','${esc(o.numero)}')">🗑️ Excluir pedido</button>`
        : `<button class="btn primary" onclick="sellerEditOrder('${esc(o.id)}')">Editar pedido</button><button class="btn danger" onclick="sellerCancelOrder('${esc(o.id)}','${esc(o.numero)}')">🗑️ Excluir pedido</button>`;
      return `<article class="mobile-card offline-order-card ${isErr ? 'offline-order-error' : ''}" data-order-id="${esc(o.id)}" style="margin-bottom:10px"><div style="display:flex;justify-content:space-between;gap:10px;align-items:center;flex-wrap:wrap"><strong>${esc(o.numero)}</strong>${badgeHtml}</div><h3 style="margin-top:8px">${esc(o.cliente_nome)}</h3><div class="muted">${formatBrasiliaDateTime(o.created_at)} · ${esc(o.origem)}</div>${errBoxHtml}<div style="display:flex;justify-content:space-between;align-items:center;margin-top:10px;flex-wrap:wrap;gap:8px"><div><strong class="orange" style="font-size:20px">${money(o.total)}</strong> <small class="muted" style="font-size:11px;font-weight:700">(estimado)</small></div><div style="display:flex;gap:6px;flex-wrap:wrap">${actionsHtml}</div></div></article>`;
    }
    return `<article class="mobile-card" data-order-id="${esc(o.id)}" style="margin-bottom:10px"><div style="display:flex;justify-content:space-between;gap:10px;align-items:center;flex-wrap:wrap"><strong>${esc(o.numero)}</strong><span class="badge status-${String(o.status).toLowerCase()}">${esc(({ PENDENTE: 'Pendente', SEPARACAO: 'Em separação', ROTA: 'Em rota', CONCLUIDO: 'Concluído', CANCELADO: 'Cancelado' })[o.status] || o.status)}</span></div><h3 style="margin-top:8px">${esc(o.cliente_nome)}</h3><div class="muted">${formatBrasiliaDateTime(o.created_at)} · ${esc(o.origem)}${o._hasPendingEdit ? ' · ⏳ Edição offline pendente' : ''}</div><div style="display:flex;justify-content:space-between;align-items:center;margin-top:10px;flex-wrap:wrap;gap:8px"><strong class="orange" style="font-size:20px">${money(o.total)}</strong><div style="display:flex;gap:6px;flex-wrap:wrap">${o.status === 'PENDENTE' ? `<button class="btn primary" onclick="sellerEditOrder('${o.id}')">Editar pedido</button>` : ''}<button class="btn" onclick="downloadAuthFile('/api/orders/${o.id}/pdf','pedido-${o.numero}.pdf')">Ver PDF</button>${['PENDENTE', 'SEPARACAO'].includes(o.status) ? `<button class="btn danger" onclick="sellerCancelOrder('${o.id}','${esc(o.numero)}')">🗑️ Excluir pedido</button>` : ''}</div></div></article>`;
  }).join('') || '<div class="empty-state">Nenhum pedido encontrado.</div>'}</div>${bottom('orders')}</div>`;
}
function pdvGetDefaultClient() { return (window.pdvClients || []).find(x => x.id === 'CLIENTE-BALCAO' || x.razao_social === 'Cliente Balcão') || { id: 'CLIENTE-BALCAO', razao_social: 'Cliente Balcão' } }
function pdvResetClient() { const def = pdvGetDefaultClient(); const hidden = $('#pdvClient'), search = $('#pdvClientSearch'), badge = $('#pdvClientBadge'), drop = $('#pdvClientDropdown'); if (hidden) hidden.value = def.id; if (search) { search.value = ''; search.focus() } if (badge) badge.textContent = 'Cliente Balcão (Padrão)'; if (drop) drop.style.display = 'none'; if (search) pdvClientInput(search) }
async function pdvSelectClient(id) { const c = (window.pdvClients || []).find(x => x.id === id); if (!c) return; const hidden = $('#pdvClient'), search = $('#pdvClientSearch'), badge = $('#pdvClientBadge'), drop = $('#pdvClientDropdown'); if (hidden) hidden.value = c.id; const name = c.razao_social || c.nome_fantasia || 'Cliente'; if (search) search.value = name; const isDefault = c.id === 'CLIENTE-BALCAO' || name === 'Cliente Balcão'; if (badge) badge.textContent = isDefault ? 'Cliente Balcão (Padrão)' : name; if (drop) drop.style.display = 'none'; try { const result = await api('/api/products?cliente_id=' + encodeURIComponent(c.id)); const byId = new Map(result.items.map(product => [product.id, product])); window.pdvProducts = window.pdvProducts.map(product => ({ ...(byId.get(product.id) || product), quantidade_disponivel: product.quantidade_disponivel, quantidade_reservada: product.quantidade_reservada, estoque_minimo: product.estoque_minimo })); const curSearch = $('#pdvSearch'); if (curSearch && curSearch.value.trim()) pdvFilter(curSearch); else pdvRender([]); pdvCartRender() } catch (error) { toastRole('Nao foi possivel atualizar os precos deste cliente. O servidor recalculara ao finalizar.', true) } }
function pdvClientFocus() { const search = $('#pdvClientSearch'); if (!search) return; if (search.value === 'Cliente Balcão') search.select(); pdvClientInput(search) }
function pdvClientInput(input) { const q = String(input?.value || '').trim().toLowerCase(); const drop = $('#pdvClientDropdown'); const hidden = $('#pdvClient'); const badge = $('#pdvClientBadge'); if (!drop) return; if (!q) { const def = pdvGetDefaultClient(); if (hidden) hidden.value = def.id; if (badge) badge.textContent = 'Cliente Balcão (Padrão)'; const items = (window.pdvClients || []); if (items.length) { drop.innerHTML = items.slice(0, 15).map(c => `<div class="pdv-client-option" onclick="pdvSelectClient('${c.id}')"><strong>${esc(c.razao_social || c.nome_fantasia)}</strong><small>${esc(c.cnpj_cpf || 'Sem documento')}${c.telefone ? ' · ' + esc(c.telefone) : ''}${c.bairro ? ' · ' + esc(c.bairro) : ''}</small></div>`).join(''); drop.style.display = 'block' } else { drop.style.display = 'none' } return } if (badge && badge.textContent !== 'Buscando cliente...') badge.textContent = 'Buscando...'; const items = (window.pdvClients || []).filter(c => (c.razao_social || '').toLowerCase().includes(q) || (c.nome_fantasia || '').toLowerCase().includes(q) || (c.cnpj_cpf || '').toLowerCase().includes(q) || (c.telefone || '').toLowerCase().includes(q) || (c.bairro || '').toLowerCase().includes(q)); if (!items.length) { drop.innerHTML = '<div style="padding:12px;color:#718198;text-align:center">Nenhum cliente encontrado</div>'; drop.style.display = 'block'; return } drop.innerHTML = items.slice(0, 15).map(c => `<div class="pdv-client-option" onclick="pdvSelectClient('${c.id}')"><strong>${esc(c.razao_social || c.nome_fantasia)}</strong><small>${esc(c.cnpj_cpf || 'Sem documento')}${c.telefone ? ' · ' + esc(c.telefone) : ''}${c.bairro ? ' · ' + esc(c.bairro) : ''}</small></div>`).join(''); drop.style.display = 'block' }
function pdvClientFilter(input) { return pdvClientInput(input) }
function pdvClientKeydown(event) { if (event.key === 'Escape') { const drop = $('#pdvClientDropdown'); if (drop) drop.style.display = 'none' } }
function pdvRemoveItem(id) { delete window.pdvCart[id]; pdvCartRender() }
async function pdvPrintOrder(orderId, orderNum) { try { const pdfUrl = '/api/orders/' + orderId + '/pdf'; const authedUrl = getAuthPdfUrl(pdfUrl); const filename = `cupom-${orderNum || 'pedido'}.pdf`; if (window.AndroidApp?.openPdf) { try { window.AndroidApp.openPdf(authedUrl, filename) } catch (_) { } } const reqId = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10); const r = await fetch(pdfUrl, { headers: { 'x-request-id': reqId, ...(token ? { authorization: 'Bearer ' + token } : {}) } }); if (!r.ok) throw new Error('Não foi possível gerar o cupom para impressão'); const b = await r.blob(); openPdfViewerModal(authedUrl, filename, b) } catch (e) { if (window.AndroidApp?.openPdf) { try { window.AndroidApp.openPdf(getAuthPdfUrl('/api/orders/' + orderId + '/pdf'), `cupom-${orderNum || 'pedido'}.pdf`); return } catch (_) { } } toastRole(e.message, true) } }
function pdvReprintLast() { const last = window.pdvLastOrder || (localStorage.getItem('xv_pdv_last_order') ? JSON.parse(localStorage.getItem('xv_pdv_last_order')) : null); if (!last || !last.id) { toastRole('Nenhum pedido anterior encontrado para reimpressão.'); return } pdvPrintOrder(last.id, last.numero) }
async function pdv() {
  let c, p, s;
  try {
    [c, p, s] = await Promise.all([api('/api/clients'), api('/api/products?cliente_id=CLIENTE-BALCAO'), api('/api/stock')]);
    await offlinePut('kv', 'pdvClients', c.items || []);
    await offlinePut('kv', 'pdvProducts', p.items || []);
    await offlinePut('kv', 'pdvStock', s.items || []);
  } catch (e) {
    const cp = await offlineGet('kv', 'pdvClients');
    const pp = await offlineGet('kv', 'pdvProducts');
    const sp = await offlineGet('kv', 'pdvStock');
    if (!cp || !pp) throw e;
    c = { items: cp, offline: true };
    p = { items: pp, offline: true };
    s = { items: sp || [], offline: true };
  }
  const sm = new Map(s.items.map(x => [x.id, x])); window.pdvClients = c.items; window.pdvProducts = p.items.map(x => ({ ...x, ...(sm.get(x.id) || {}) })); window.pdvCart = {};
  const defaultClient = pdvGetDefaultClient();
  document.body.innerHTML = `<div class="pdv-shell pdv-white"><header class="pdv-top"><div class="pdv-top-brand"><img class="xv-logo" src="/assets/institucional/01_Logo_Xiquim_Vargas_HD.png" alt="Xiquim Vargas Frente de Loja"><div class="pdv-title">PDV – Frente de Loja</div></div><div class="pdv-top-actions"><div class="pdv-top-meta"><span class="pdv-top-clock">◷ ${new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</span><span class="pdv-top-user" title="Operador">${esc(me.nome)}</span></div><div class="pdv-top-buttons"><button type="button" class="btn pdv-top-reprint-btn" title="Reimprimir último cupom emitido" onclick="pdvReprintLast()">🖨️ Reimprimir</button><button type="button" class="btn pdv-top-logout-btn" title="Sair da conta" aria-label="Sair da conta" onclick="logout()">⇥ Sair</button></div></div></header><main class="pdv-layout"><section class="pdv-left"><input id="pdvSearch" class="pdv-search" placeholder="▥ Código de barras ou nome do produto... F2" oninput="pdvFilter(this)"><div class="pdv-barcode-tools"><div class="pdv-barcode-row"><button type="button" id="pdvBarcodeButton" class="btn" onclick="togglePdvBarcode()">▣ Ler código de barras</button><div class="field"><label>Quantidade</label><input id="pdvBarcodeQty" type="number" min="1" max="99999" step="1" value="1" inputmode="numeric"></div></div><div id="pdvBarcodeStatus" class="muted">Leitor opcional. Conecte leitor físico USB/Bluetooth para bipagem contínua.</div><input id="pdvBarcodeInput" class="pdv-barcode-input" type="text" inputmode="numeric" autocomplete="off" spellcheck="false" placeholder="Clique em Ler código de barras para bipagem contínua" onkeydown="pdvBarcodeKeydown(event)"></div><div style="display:flex;justify-content:space-between;margin:14px 0 8px;color:var(--xv-brand-navy,#061a4f);font-size:16px;font-weight:800"><span>PRODUTOS ENCONTRADOS</span><span id="pdvCount">0 resultado(s)</span></div><div id="pdvProducts" class="pdv-results"></div></section><section class="pdv-right"><div class="pdv-order"><div class="pdv-order-header" style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px"><h2 style="margin:0;color:var(--xv-brand-navy,#061a4f)">PEDIDO ATUAL</h2><button class="btn pdv-btn-clear" onclick="pdvClear()">Limpar pedido</button></div><div id="pdvOrderList" class="pdv-order-list"></div><div class="pdv-footer pdv-order-footer"><div class="pdv-total"><div style="display:flex;justify-content:space-between;color:var(--xv-brand-navy,#061a4f);font-weight:800"><span>TOTAL DO PEDIDO</span><span id="pdvUnits">0 (un)</span></div><div class="amount" id="pdvTotal">R$ 0,00</div></div><div class="pdv-client-bar-wrap"><div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px"><label class="pdv-client-label" style="margin:0;font-size:13px;font-weight:800;color:var(--xv-brand-navy,#061a4f)">CLIENTE DO PEDIDO</label><span id="pdvClientBadge" class="pdv-client-badge">Cliente Balcão (Padrão)</span></div><div class="pdv-client-input-group"><input id="pdvClientSearch" class="search pdv-client-search" type="text" autocomplete="off" spellcheck="false" placeholder="Digite o nome, razão social, CPF/CNPJ ou bairro..." value="${esc(defaultClient.razao_social || 'Cliente Balcão')}" oninput="pdvClientInput(this)" onfocus="pdvClientFocus()" onkeydown="pdvClientKeydown(event)"><button type="button" id="pdvClientClearBtn" class="pdv-client-clear-btn" title="Remover cliente e retornar ao Cliente Balcão" onclick="pdvResetClient()">✕</button></div><input type="hidden" id="pdvClient" value="${defaultClient.id}"><div id="pdvClientDropdown" class="pdv-client-dropdown" style="display:none"></div></div><div class="form pdv-checkout-form" style="margin-top:10px"><div class="field"><label>Modalidade do pedido</label><select id="pdvFulfillment"><option value="RETIRADA" selected>Retirada no balcão</option><option value="ENTREGA">Entrega</option></select></div><div class="field"><label>Forma de pagamento</label><select id="pdvPayment" onchange="pdvPaymentUI()"><option value="">Selecionar</option><option value="DINHEIRO">Dinheiro</option><option value="DEBITO">Cartão de débito</option><option value="CREDITO">Cartão de crédito</option><option value="PIX">PIX</option></select></div></div><div id="pdvPaymentCard" class="mobile-card" style="margin-top:8px"></div><button id="pdvReceived" class="btn" style="width:100%;margin-top:8px" onclick="togglePdvReceived()">Pagamento: Não recebido</button><textarea id="pdvObs" class="search" style="margin-top:8px;width:100%" rows="2" placeholder="Observação do pedido"></textarea><button class="pdv-final" style="margin-top:10px" onclick="submitPDV()">▣ Finalizar e Imprimir Cupom</button></div></div></section></main></div>`;
  if (!window._pdvOutsideListener) { window._pdvOutsideListener = true; document.addEventListener('click', e => { const wrap = e.target.closest('.pdv-client-bar-wrap'); const drop = $('#pdvClientDropdown'); if (!wrap && drop) drop.style.display = 'none' }) }
  if (!window._pdvBarcodeGlobalListener) { window._pdvBarcodeGlobalListener = true; window.addEventListener('keydown', e => { if (!window.pdvBarcodeActive) return; const input = $('#pdvBarcodeInput'); if (!input || input.dataset.active !== '1') return; const activeEl = document.activeElement; const tag = activeEl ? activeEl.tagName.toLowerCase() : ''; const id = activeEl ? activeEl.id : ''; if ((tag === 'input' || tag === 'textarea' || tag === 'select') && id !== 'pdvBarcodeInput') return; if (activeEl !== input) input.focus() }) }
  pdvRender([]); pdvPaymentUI();
}
function pdvPaymentUI() { const f = $('#pdvPayment')?.value, c = $('#pdvPaymentCard'); if (!c) return; if (f === 'DINHEIRO') c.innerHTML = '<strong>Dinheiro</strong><div class="field"><label>Valor recebido</label><input id="pdvReceivedValue" type="number" min="0" step="0.01" oninput="pdvChange()"></div><div id="pdvChange" class="product-price">Troco: R$ 0,00</div>'; else if (f === 'DEBITO') c.innerHTML = '<strong>Débito</strong><p class="muted" style="margin:4px 0 0">Cartão de débito</p>'; else if (f === 'CREDITO') c.innerHTML = '<strong>Crédito</strong><div class="field"><label>Modalidade</label><select id="pdvCreditMode" onchange="pdvCreditUI()"><option value="A_VISTA">À vista</option><option value="PARCELADO">Parcelado</option></select></div><div id="pdvParcelas"></div>'; else if (f === 'PIX') c.innerHTML = '<strong>PIX</strong><p class="muted" style="margin:4px 0 0">Chave ou QR Code PIX para recebimento imediato.</p>'; else c.innerHTML = '<span class="muted">Selecione a forma de pagamento.</span>' }
function pdvCreditUI() { const x = $('#pdvParcelas'); if (!x) return; x.innerHTML = $('#pdvCreditMode').value === 'PARCELADO' ? '<div class="field"><label>Parcelas</label><select id="pdvInstallments">' + Array.from({ length: 11 }, (_, i) => `<option value="${i + 2}">${i + 2}x</option>`).join('') + '</select></div>' : '' }
function pdvChange() { const total = Object.entries(window.pdvCart || {}).reduce((s, [id, q]) => { const p = window.pdvProducts.find(x => x.id === id); return s + Number(q) * priceForLine(p, q) }, 0); const rec = Number($('#pdvReceivedValue')?.value || 0); if ($('#pdvChange')) $('#pdvChange').textContent = 'Troco: ' + money(Math.max(0, rec - total)) }
function togglePdvReceived() { const b = $('#pdvReceived'); if (!b) return; const on = b.dataset.received === '1'; b.dataset.received = on ? '0' : '1'; b.textContent = 'Pagamento: ' + (on ? 'Não recebido' : 'Recebido'); b.classList.toggle('good', !on) }
function togglePdvBarcode() { const input = $('#pdvBarcodeInput'), button = $('#pdvBarcodeButton'), status = $('#pdvBarcodeStatus'); if (!input || !button) return; const active = input.dataset.active === '1'; input.dataset.active = active ? '0' : '1'; window.pdvBarcodeActive = !active; button.classList.toggle('good', !active); button.textContent = active ? '▣ Ler código de barras' : '■ Leitor ativo — bipagem contínua'; status.textContent = active ? 'Leitor desativado. Clique para ativar.' : 'Leitor contínuo ATIVO. Pode ler produtos seguidos com o leitor físico sem clicar novamente.'; if (!active) { input.value = ''; input.focus() } }
function pdvBarcodeKeydown(event) { if (event.key !== 'Enter') return; event.preventDefault(); const input = event.currentTarget; if (input.dataset.active !== '1') return; const code = String(input.value || '').trim(); if (!code) return; pdvReadBarcode(code) }
async function pdvReadBarcode(code) { const input = $('#pdvBarcodeInput'), qtyInput = $('#pdvBarcodeQty'); const qty = Math.max(1, Math.min(99999, Number(qtyInput?.value || 1))); if (!Number.isInteger(qty)) { toastRole('Quantidade inválida.', true); qtyInput?.focus(); return } const clienteId = $('#pdvClient')?.value || 'CLIENTE-BALCAO'; try { const x = await api('/api/pdv/barcode?code=' + encodeURIComponent(code) + '&cliente_id=' + encodeURIComponent(clienteId)); const p = x.item; if (Number(p.esgotado)) { toastRole(`Produto esgotado: ${p.nome}`, true); return } const available = Number(p.quantidade_disponivel || 0); if (available < qty) { toastRole(`Estoque insuficiente para ${p.nome}. Disponível: ${available}.`, true); return } const existing = Number(window.pdvCart[p.id] || 0); if (existing + qty > available) { toastRole(`A quantidade de ${p.nome} ultrapassa o estoque disponível.`, true); return } const cached = window.pdvProducts.find(x => x.id === p.id); window.pdvProducts = cached ? window.pdvProducts.map(x => x.id === p.id ? { ...x, ...p } : x) : [...window.pdvProducts, p]; window.pdvCart[p.id] = existing + qty; if (qtyInput) qtyInput.value = '1'; pdvRender([]); pdvCartRender(); toastRole(`✓ ${p.nome} (+${qty})`) } catch (e) { toastRole(e.message === 'Código de barras não cadastrado' ? 'Código não cadastrado' : e.message, true) } finally { if (input && input.dataset.active === '1') { input.value = ''; input.focus() } } }
function updatePdvCardPriceDisplay(id) { const p = window.pdvProducts.find(x => x.id === id); const el = $('#pdvSearchQty_' + id); const priceEl = $('#pdv_price_' + id); if (!p || !priceEl) return; const q = Math.max(1, Number(el?.value || 1)); priceEl.textContent = money(priceForLine(p, q)) }
function pdvSelectMinQty(id, minQty, max) { const el = $('#pdvSearchQty_' + id); if (!el) return; const maxVal = max != null && max > 0 ? Number(max) : 99999; const target = Math.max(1, Math.min(maxVal, Number(minQty) || 1)); el.value = target; updatePdvCardPriceDisplay(id); const p = window.pdvProducts.find(x => x.id === id); const tName = p?.tabela_preco_nome || p?.tabela_nome || 'Oferta'; if (target < Number(minQty)) { toastRole(`Estoque máximo disponível: ${maxVal} un.`, true) } else { toastRole(`✓ ${target} un. selecionadas — ${tName}: ${money(priceForLine(p, target))}/un`) } }
function pdvSetCartQty(id, minQty) { const p = window.pdvProducts.find(x => x.id === id); if (!p) return; const avail = Number(p.quantidade_disponivel || 0); const target = Math.max(1, Math.min(avail, Number(minQty) || 1)); window.pdvCart[id] = target; pdvCartRender(); const tName = p.tabela_preco_nome || p.tabela_nome || 'Oferta'; toastRole(`✓ Quantidade ajustada para ${target} un. (${tName}: ${money(priceForLine(p, target))}/un)`) }
function pdvChangeSearchQty(id, delta, max) { const el = $('#pdvSearchQty_' + id); if (!el) return; const cur = Math.max(1, Number(el.value || 1)); const maxVal = max != null && max > 0 ? Number(max) : 99999; el.value = Math.max(1, Math.min(maxVal, cur + delta)); updatePdvCardPriceDisplay(id) }
function pdvAddWithQty(id, explicitQty) { const p = window.pdvProducts.find(x => x.id === id); if (!p || Number(p.esgotado)) return; let q = explicitQty != null ? Number(explicitQty) : Number($('#pdvSearchQty_' + id)?.value || 1); if (!Number.isInteger(q) || q <= 0) q = 1; const avail = Number(p.quantidade_disponivel || 0); const cur = Number(window.pdvCart[id] || 0); if (avail <= 0) { toastRole(`Produto sem estoque disponível: ${p.nome}`, true); return } if (cur + q > avail) { const diff = Math.max(0, avail - cur); if (diff <= 0) { toastRole(`Limite de estoque atingido para ${p.nome} (${avail} un).`, true); return } toastRole(`Quantidade ajustada para o saldo em estoque (${diff} un).`); q = diff } window.pdvCart[id] = cur + q; const s = $('#pdvSearch'); if (s) { s.value = ''; $('#pdvCount').textContent = '0 resultado(s)' } pdvRender([]); s?.focus(); pdvCartRender(); toastRole(`✓ ${q}x ${p.nome} adicionado(s)`) }
function pdvAdd(id) { pdvAddWithQty(id) }
function pdvFilter(i) { const q = normSearch(i.value).trim(); if (!q) { $('#pdvCount').textContent = '0 resultado(s)'; return pdvRender([]) } const items = window.pdvProducts.filter(x => productSearchHaystack(x).includes(q)); $('#pdvCount').textContent = items.length + ' resultado(s)'; pdvRender(items) }
function pdvRender(items) { const defaultQty = Math.max(1, Number($('#pdvBarcodeQty')?.value || 1)); $('#pdvProducts').innerHTML = items.map(p => { const esgotado = Number(p.esgotado) || Number(p.quantidade_disponivel) <= 0; const maxQty = Number(p.quantidade_disponivel || 0); const initialQty = Math.min(defaultQty, maxQty > 0 ? maxQty : 1); const tName = esc(p.tabela_preco_nome || p.tabela_nome || 'Oferta'); const hasMin = p.preco_tabela != null && Number(p.quantidade_minima) > 1; return `<article class="pdv-product" id="pdv_prod_${p.id}" ${esgotado ? 'style="opacity:.5;cursor:not-allowed" title="Produto esgotado"' : ''}><div class="pdv-thumb" ${!esgotado ? `onclick="pdvAddWithQty('${p.id}')"` : ''} style="${!esgotado ? 'cursor:pointer' : ''}">${p.foto_url ? `<img class="catalog-mini-photo" src="${esc(p.foto_url)}" alt="${esc(p.nome)}" onerror="this.parentElement.innerHTML='${esc(p.marca || '◉')}'">` : esc(p.marca || '◉')}</div><div class="pdv-product-info" ${!esgotado ? `onclick="pdvAddWithQty('${p.id}')"` : ''} style="${!esgotado ? 'cursor:pointer;flex:1' : ''}"><h4 style="margin:0 0 3px">${esc(p.nome)}${esgotado ? ' <span style="color:#ef4444;font-size:11px;font-weight:800;background:#fee2e2;padding:2px 6px;border-radius:4px">ESGOTADO</span>' : ''}</h4><small>${esc(p.tamanho || '')} · Estoque: <strong style="color:var(--xv-brand-navy,#061a4f)">${p.quantidade_disponivel} un</strong></small><br><small>Cód: ${esc(p.codigo_barras || p.sku || '-')}</small>${hasMin ? `<br><button type="button" class="btn" style="margin-top:4px;padding:3px 8px;font-size:11px;font-weight:800;background:#fff7ed;color:var(--xv-orange,#fd5e02);border:1px solid #fdba74;border-radius:6px;cursor:pointer;display:inline-flex;align-items:center;gap:5px;flex-wrap:wrap;text-align:left" onclick="event.stopPropagation();pdvSelectMinQty('${p.id}',${Number(p.quantidade_minima)},${maxQty})" title="Clique para selecionar ${p.quantidade_minima} un. com preço ${tName}"><span>🏷️ ${tName}: <strong>${money(p.preco_tabela)}</strong> a partir de ${p.quantidade_minima} un.</span><u style="margin-left:2px">Selecionar ${p.quantidade_minima} un.</u></button>` : (p.preco_tabela != null ? `<br><small style="color:#16a34a;font-weight:750">🏷️ ${tName}: ${money(p.preco_tabela)}</small>` : '')}</div><div class="pdv-product-right"><div class="price" id="pdv_price_${p.id}">${money(priceForLine(p, initialQty))}</div>${!esgotado ? `<div class="pdv-product-actions" onclick="event.stopPropagation()"><div class="pdv-qty-box"><button type="button" class="pdv-qty-btn" title="Diminuir quantidade" aria-label="Diminuir" onclick="pdvChangeSearchQty('${p.id}',-1,${maxQty})">−</button><input type="number" id="pdvSearchQty_${p.id}" class="pdv-search-qty-input" value="${initialQty}" min="1" max="${maxQty}" step="1" inputmode="numeric" onclick="this.select()" oninput="updatePdvCardPriceDisplay('${p.id}')" onkeydown="if(event.key==='Enter'){event.preventDefault();pdvAddWithQty('${p.id}')}"><button type="button" class="pdv-qty-btn" title="Aumentar quantidade" aria-label="Aumentar" onclick="pdvChangeSearchQty('${p.id}',1,${maxQty})">＋</button></div><button type="button" class="btn primary pdv-btn-add-item" onclick="pdvAddWithQty('${p.id}')">＋ Adicionar</button></div>` : ''}</div></article>` }).join('') }
function pdvClear() { window.pdvCart = {}; pdvCartRender() }
function pdvCartRender() { const rows = Object.entries(window.pdvCart).filter(([, q]) => q > 0).map(([id, q], i) => { const p = window.pdvProducts.find(x => x.id === id), unit = priceForLine(p, q), total = q * unit, tName = esc(p?.tabela_preco_nome || p?.tabela_nome || 'Oferta'), hasMin = p?.preco_tabela != null && Number(p?.quantidade_minima) > 1; return `<div class="pdv-row"><div class="pdv-row-header"><span class="num">${String(i + 1).padStart(2, '0')}</span><div class="pdv-row-title"><strong>${esc(p.nome)}</strong><small style="color:#64748b;display:block">Cód: ${esc(p.codigo_barras || p.sku || '-')}</small>${hasMin && q < Number(p.quantidade_minima) ? `<button type="button" class="btn" style="margin-top:4px;padding:2px 8px;font-size:11px;font-weight:750;background:#fff7ed;color:var(--xv-orange,#fd5e02);border:1px solid #fdba74;border-radius:6px" onclick="pdvSetCartQty('${id}',${Number(p.quantidade_minima)})">🏷️ ${tName}: ${money(p.preco_tabela)} (mín. ${p.quantidade_minima} un.) · Aplicar ${p.quantidade_minima} un.</button>` : (hasMin ? `<small style="color:#16a34a;font-weight:750;display:block">✓ ${tName} aplicado (${money(unit)}/un)</small>` : '')}</div><button type="button" class="pdv-btn-remove" title="Remover item" aria-label="Remover item" onclick="pdvRemoveItem('${id}')">✕</button></div><div class="pdv-row-actions"><div class="qty-control"><button type="button" aria-label="Diminuir quantidade" onclick="pdvQty('${id}',-1)">−</button><span>${q}</span><button type="button" aria-label="Aumentar quantidade" onclick="pdvQty('${id}',1)">＋</button></div><div class="pdv-row-totals"><span class="muted" style="font-size:12px;margin-right:6px">(${money(unit)} un)</span><strong class="pdv-subtotal" style="color:var(--xv-orange);font-size:16px">${money(total)}</strong></div></div></div>` }).join(''); $('#pdvOrderList').innerHTML = rows || '<div style="padding:30px;text-align:center;color:#64748b">Adicione produtos ao pedido usando a lista ao lado.</div>'; const total = Object.entries(window.pdvCart).reduce((s, [id, q]) => { const p = window.pdvProducts.find(x => x.id === id); return s + q * priceForLine(p, q) }, 0); const units = Object.values(window.pdvCart).reduce((s, x) => s + x, 0); $('#pdvTotal').textContent = money(total); $('#pdvUnits').textContent = units + ' (un)' }
function pdvQty(id, delta) { const p = window.pdvProducts.find(x => x.id === id); window.pdvCart[id] = Math.max(0, Math.min(p.quantidade_disponivel, (window.pdvCart[id] || 0) + delta)); pdvCartRender() }
async function submitPDV() {
  const itens = Object.entries(window.pdvCart).filter(([, q]) => q > 0).map(([produto_id, quantidade]) => ({ produto_id, quantidade }));
  if (!itens.length) return toastRole('O pedido está vazio.', true);
  const clientSearch = String($('#pdvClientSearch')?.value || '').trim();
  let clientId = $('#pdvClient')?.value || 'CLIENTE-BALCAO';
  if (!clientSearch) {
    const def = pdvGetDefaultClient();
    clientId = def.id;
  } else if (clientSearch && clientId === 'CLIENTE-BALCAO') {
    const match = (window.pdvClients || []).find(c => (c.razao_social || '').toLowerCase() === clientSearch.toLowerCase() || (c.nome_fantasia || '').toLowerCase() === clientSearch.toLowerCase());
    if (match) clientId = match.id;
  }
  if ($('#pdvFulfillment').value === 'ENTREGA') {
    const client = window.pdvClients.find(x => x.id === clientId);
    if (!String(client?.endereco || '').trim()) return toastRole('Este cliente não possui endereço cadastrado.', true);
  }
  const forma = $('#pdvPayment').value;
  const payload = {
    cliente_id: clientId,
    itens,
    origem: 'BALCAO',
    modalidade_entrega: $('#pdvFulfillment').value,
    forma_pagamento: forma || null,
    pagamento_status: $('#pdvReceived').dataset.received === '1' ? 'RECEBIDO' : 'NAO_RECEBIDO',
    valor_recebido: Number($('#pdvReceivedValue')?.value || 0) || null,
    cartao_modalidade: $('#pdvCreditMode')?.value || null,
    parcelas: $('#pdvCreditMode')?.value === 'PARCELADO' ? Math.max(2, Math.min(12, Number($('#pdvInstallments')?.value || 2))) : 1,
    observacoes: $('#pdvObs')?.value || ''
  };

  const total = Object.entries(window.pdvCart).reduce((s, [id, q]) => {
    const p = window.pdvProducts.find(x => x.id === id);
    return s + q * priceForLine(p, q);
  }, 0);

  itens.forEach(it => {
    const prod = window.pdvProducts.find(p => p.id === it.produto_id);
    if (prod && prod.quantidade_disponivel != null) {
      prod.quantidade_disponivel = Math.max(0, Number(prod.quantidade_disponivel) - Number(it.quantidade));
    }
  });

  window.pdvCart = {};
  pdvResetClient();
  if ($('#pdvSearch')) $('#pdvSearch').value = '';
  if ($('#pdvCount')) $('#pdvCount').textContent = '0 resultado(s)';
  pdvRender([]);
  if ($('#pdvBarcodeQty')) $('#pdvBarcodeQty').value = '1';
  if ($('#pdvPayment')) { $('#pdvPayment').value = ''; pdvPaymentUI() }
  const rcv = $('#pdvReceived');
  if (rcv) { rcv.dataset.received = '0'; rcv.textContent = 'Pagamento: Não recebido'; rcv.classList.remove('good') }
  if ($('#pdvObs')) $('#pdvObs').value = '';
  if ($('#pdvReceivedValue')) $('#pdvReceivedValue').value = '';
  if ($('#pdvChange')) $('#pdvChange').textContent = 'Troco: R$ 0,00';
  if ($('#pdvFulfillment')) $('#pdvFulfillment').value = 'RETIRADA';
  pdvCartRender();

  const bInput = $('#pdvBarcodeInput');
  if (bInput && bInput.dataset.active === '1') { bInput.value = ''; bInput.focus() }

  toastRole('Enviando pedido...');
  Realtime.emit('orders_changed');
  Realtime.emit('stock_changed');

  try {
    const x = await api('/api/orders', { method: 'POST', headers: { 'Idempotency-Key': 'PDV-' + crypto.randomUUID() }, body: JSON.stringify(payload) });
    if (x.offline) {
      toastRole('✓ Pedido gravado offline no PDV! Sincronizará automaticamente com a rede.');
    } else {
      window.pdvLastOrder = x.item;
      try { localStorage.setItem('xv_pdv_last_order', JSON.stringify(x.item)) } catch (_) { }
      toastRole(payload.modalidade_entrega === 'ENTREGA' ? '✓ Pedido ' + x.item.numero + ' enviado direto para Separação (Entrega)!' : '✓ Pedido ' + x.item.numero + ' concluído imediatamente (Retirada)!');
      if (x.item?.id) {
        pdvPrintOrder(x.item.id, x.item.numero);
      }
    }
    const orderList = $('#pdvOrderList');
    if (orderList) {
      const statusBadge = x.offline ? '<b>Salvo Offline</b>' : (payload.modalidade_entrega === 'ENTREGA' ? '<b style="color:#a78bfa">🚚 Em Separação (Entrega)</b>' : '<b style="color:#10b981">✓ Concluído (Retirada)</b>'); orderList.innerHTML = `<div class="pdv-sale-alert xv-flash-updated"><div style="font-size:28px">✓</div><h3 style="color:#10b981;margin:6px 0;font-size:17px">Venda Realizada com Sucesso!</h3><p style="color:#95a4b6;margin:4px 0">${itens.length} produto(s) · <strong style="color:#fff">${money(total)}</strong> · ${x.offline ? 'Status: <b>Salvo Offline</b>' : `Pedido #${esc(x.item?.numero || '')} · ${statusBadge}`}</p><div style="display:flex;gap:8px;justify-content:center;margin-top:12px;flex-wrap:wrap">${x.offline ? '' : '<button class="btn pdv-print-btn" onclick="pdvPrintOrder(\'' + x.item?.id + '\',\'' + esc(x.item?.numero || '') + '\')">🖨️ Imprimir Cupom Térmico</button>'}<button class="btn" onclick="pdvCartRender()">＋ Iniciar Novo Pedido</button></div></div><div style="padding:15px;text-align:center;color:#718198">Caixa pronto para o próximo cliente. Adicione produtos na lista.</div>`;
    }
  } catch (e) { toastRole(e.message, true) }
}

window._storeDeliveryMode = window._storeDeliveryMode || 'ENTREGA';
window.lojaDeliveryMode = window._storeDeliveryMode;
window._storeProfileCache = window._storeProfileCache || null;
window._storeCartForecastState = window._storeCartForecastState || null;
window._storePaymentState = window._storePaymentState || { forma: '', creditMode: 'A_VISTA', installments: '2' };
window._storeCartInlineAlert = '';

function storeApplyConfigResponse(sc) {
  const cfg = sc?.config || {};
  window.storeCfg = cfg;
  const rawPickup = sc?.pickup || {};
  window.storeCfgMeta = {
    delivery_rules: sc?.delivery_rules || {},
    pickup: {
      enabled: Boolean(rawPickup.enabled),
      hours_text: String(rawPickup.hours_text || '').trim() || 'Segunda a Sexta: 07:30 às 17:30 | Sábado: 07:30 às 12:00',
      address_note: String(rawPickup.address_note || '').trim() || 'Retirada no balcão da loja física após confirmação da separação.'
    },
    holidays_upcoming: Array.isArray(sc?.holidays_upcoming) ? sc.holidays_upcoming : []
  };
  if (!window.storeCfgMeta.pickup.enabled || window._storeDeliveryMode !== 'RETIRADA') {
    window._storeDeliveryMode = 'ENTREGA';
  }
  window.lojaDeliveryMode = window._storeDeliveryMode;
  return cfg;
}

function storeGetPickupMeta() {
  const meta = window.storeCfgMeta?.pickup;
  return {
    enabled: Boolean(meta?.enabled),
    hours_text: String(meta?.hours_text || '').trim() || 'Segunda a Sexta: 07:30 às 17:30 | Sábado: 07:30 às 12:00',
    address_note: String(meta?.address_note || '').trim() || 'Retirada no balcão da loja física após confirmação da separação.'
  };
}

function storeGetUpcomingHolidays() {
  return Array.isArray(window.storeCfgMeta?.holidays_upcoming) ? window.storeCfgMeta.holidays_upcoming : [];
}

function storeFormatHolidayDate(isoDate) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(isoDate || '').trim());
  return m ? `${m[3]}/${m[2]}` : String(isoDate || '');
}

function storeBuildHolidayAlertHtml() {
  const holidays = storeGetUpcomingHolidays();
  if (!holidays.length) return '';
  const itemsHtml = holidays.slice(0, 4).map(h => {
    const dt = storeFormatHolidayDate(h.data);
    const desc = String(h.descricao || 'Feriado').trim();
    return `<li>Atenção: Não haverá atendimento para retirada no feriado de <strong>${esc(dt)}</strong> (${esc(desc)}).</li>`;
  }).join('');
  return `<div class="store-holiday-alert" role="alert"><strong>📅 Feriados próximos (loja fechada):</strong><ul>${itemsHtml}</ul></div>`;
}

async function fetchStoreDeliveryForecast(bairro, { signal } = {}) {
  if (signal?.aborted) return null;
  const controller = new AbortController();
  const onExternalAbort = () => controller.abort();
  if (signal) {
    signal.addEventListener('abort', onExternalAbort, { once: true });
  }
  const timer = setTimeout(() => controller.abort(), 4000);
  try {
    const headers = { ...(token ? { authorization: 'Bearer ' + token } : {}) };
    const url = API + '/api/delivery/forecast?bairro=' + encodeURIComponent(String(bairro || '').trim());
    const res = await fetch(url, { method: 'GET', headers, signal: controller.signal });
    if (!res.ok) return null;
    const data = await res.json();
    return (data && typeof data === 'object') ? data : null;
  } catch (_) {
    return null;
  } finally {
    clearTimeout(timer);
    if (signal) {
      signal.removeEventListener('abort', onExternalAbort);
    }
  }
}

async function fetchStoreProfile(forceRefresh = false) {
  if (!forceRefresh && window._storeProfileCache) return window._storeProfileCache;
  try {
    const res = await api('/api/store/profile');
    if (res?.item) {
      window._storeProfileCache = res.item;
      return res.item;
    }
  } catch (_) { }
  return window._storeProfileCache || null;
}

async function storePostOrder(payload, idempotencyKey) {
  const reqId = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  const r = await fetch(API + '/api/orders', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-request-id': reqId,
      'Idempotency-Key': idempotencyKey,
      ...(token ? { authorization: 'Bearer ' + token } : {})
    },
    body: JSON.stringify(payload)
  });
  if (r.status === 401 && token) {
    localStorage.removeItem('xv_token');
    localStorage.removeItem('xv_user');
    token = null;
    me = null;
    alert('Sua sessão expirou. Faça login novamente.');
    loginPage();
    const authErr = new Error('Sessão expirada');
    authErr.status = 401;
    throw authErr;
  }
  let data = null;
  try { data = await r.json(); } catch (_) { }
  if (!r.ok) {
    const err = new Error(data?.error || `HTTP ${r.status}`);
    err.status = r.status;
    err.code = data?.code || null;
    err.data = data;
    throw err;
  }
  return data;
}

function bindStoreBairroPreview(selectEl, previewEl, { immediate = false } = {}) {
  if (!selectEl || !previewEl) return;
  let timer = null;
  let activeCtrl = null;
  const runLookup = async (bairroRaw) => {
    const bairro = String(bairroRaw || '').trim();
    if (activeCtrl) {
      activeCtrl.abort();
      activeCtrl = null;
    }
    if (!bairro) {
      previewEl.hidden = true;
      previewEl.innerHTML = '';
      return;
    }
    const ctrl = new AbortController();
    activeCtrl = ctrl;
    const forecast = await fetchStoreDeliveryForecast(bairro, { signal: ctrl.signal });
    if (activeCtrl === ctrl) activeCtrl = null;
    if (ctrl.signal.aborted || !previewEl.isConnected) return;
    if (!forecast) {
      previewEl.hidden = true;
      previewEl.innerHTML = '';
      return;
    }
    if (forecast.covered === false) {
      previewEl.innerHTML = `📅 <strong>Entrega:</strong> Data de entrega a confirmar com nossa equipe.`;
      previewEl.hidden = false;
      return;
    }
    previewEl.innerHTML = `📅 <strong>Próxima entrega prevista:</strong> ${esc(forecast.label || '')}${forecast.detalhe ? ` <span class="store-bairro-preview-detail">· ${esc(forecast.detalhe)}</span>` : ''}`;
    previewEl.hidden = false;
  };
  selectEl.addEventListener('change', () => {
    clearTimeout(timer);
    const val = selectEl.value;
    timer = setTimeout(() => { runLookup(val); }, 300);
  });
  if (immediate && selectEl.value) {
    runLookup(selectEl.value);
  }
}

async function loja(opts = {}) {
  window._storeProfileCache = null;
  window._storeCartForecastState = null;
  window._storeCartInlineAlert = '';
  const guestMode = Boolean(opts?.guest) || isStoreVisitor();
  let cfg = {};

  if (guestMode) {
    const [catRes, sc] = await Promise.all([api('/api/store/catalog'), api('/api/store-config')]);
    cfg = storeApplyConfigResponse(sc);
    window.lojaProducts = Array.isArray(catRes?.items) ? catRes.items : [];
    window.lojaCategories = Array.isArray(catRes?.categorias) ? catRes.categorias : [];
    window.lojaSubcategories = Array.isArray(catRes?.subcategorias) ? catRes.subcategorias : [];
    window.lojaClientId = '';
    const storedCart = restoreVisitorCartFromStorage();
    const currentCart = (window.lojaCart && typeof window.lojaCart === 'object') ? window.lojaCart : {};
    window.lojaCart = Object.keys(currentCart).length ? { ...currentCart } : storedCart;
    const activeVisitorIds = new Map(window.lojaProducts.map(x => [x.id, x]));
    const removedVisitor = [];
    for (const id of Object.keys(window.lojaCart)) {
      const prod = activeVisitorIds.get(id);
      if (!prod || Number(prod.esgotado) === 1 || Number(window.lojaCart[id]) <= 0) {
        if (Number(window.lojaCart[id]) > 0) removedVisitor.push(id);
        delete window.lojaCart[id];
      }
    }
    saveVisitorCartToStorage();
    if (removedVisitor.length && !opts?.skipRemovedAlert) {
      setTimeout(() => toastStore(`${removedVisitor.length} item(ns) indisponível(is) ou esgotado(s) foi(ram) removido(s) do carrinho.`), 0);
    }
  } else {
    const [c, p, sc, cats] = await Promise.all([api('/api/clients'), api('/api/products'), api('/api/store-config'), api('/api/categories')]);
    cfg = storeApplyConfigResponse(sc);
    window.lojaProducts = p.items;
    window.lojaCategories = cats.categorias;
    window.lojaSubcategories = cats.subcategorias;
    window.lojaCart = window.lojaCart || {};
    if (!opts?.skipRemovedAlert) {
      const activeIds = new Set(window.lojaProducts.map(x => x.id));
      const removed = Object.keys(window.lojaCart).filter(id => !activeIds.has(id));
      for (const id of removed) delete window.lojaCart[id];
      if (removed.length) setTimeout(() => alert(`${removed.length} produto(s) indisponível(is) foram removidos automaticamente do carrinho.`), 0);
    }
    window.lojaClientId = c.items[0]?.id || '';
    if (window.lojaClientId) {
      try {
        const priced = await api('/api/products?cliente_id=' + encodeURIComponent(window.lojaClientId));
        window.lojaProducts = priced.items;
      } catch (error) { console.warn('Falha ao atualizar precos da loja', error); }
    }
  }

  const actionsHtml = guestMode
    ? `<div class="store-actions"><div class="store-visitor-auth-bar"><span class="store-visitor-badge">Visitante</span><button type="button" class="btn store-visitor-login-btn" onclick="openStoreAuthScreen('login')">Entrar</button><button type="button" class="btn primary store-visitor-register-btn" onclick="openStoreAuthScreen('register')">Cadastre-se</button></div><button class="btn cart-button" onclick="openCart()">🛒 <b id="cartCount">0</b></button></div>`
    : `<div class="store-actions"><span>♙ ${esc(me.nome)}</span><button class="btn cart-button" onclick="openCart()">🛒 <b id="cartCount">0</b></button><button class="btn" onclick="logout()">⇥</button></div>`;

  document.body.innerHTML = `<div><header class="store-header"><img class="xv-logo" src="/assets/institucional/01_Logo_Xiquim_Vargas_HD.png" alt="Xiquim Vargas"><nav class="store-links"><button class="store-nav active" onclick="lojaCatalogo()">Catálogo</button><button class="store-nav" onclick="lojaPedidos()">Pedidos</button><button class="store-nav" onclick="lojaPerfil()">Perfil</button><button class="store-nav" onclick="lojaSobreNos()">Sobre Nós</button><button class="store-nav store-nav-contact" onclick="lojaFaleConosco()" title="Fale com nosso atendimento">📞 Fale Conosco</button></nav>${actionsHtml}</header><main id="storeMain"></main><footer class="store-footer"><strong>Xiquim Vargas</strong><div style="margin-top:7px">${esc(cfg['store.footer'] || 'Pedido, catálogo e operação integrados.')}</div></footer><div id="cartDrawer"></div></div>`;
  updateCartCount();
  lojaCatalogo();
}

async function reconcileVisitorCartAfterAuth(preAuthCart = {}, preAuthPriceMap = new Map()) {
  const entries = Object.entries(preAuthCart || {}).filter(([, q]) => Number(q) > 0);
  const clearVisitorStorage = () => {
    try {
      sessionStorage.removeItem('xv_store_visitor_cart');
      sessionStorage.removeItem('xv_store_visitor_bairro');
    } catch (_) { }
  };

  if (!entries.length) {
    clearVisitorStorage();
    return { hasChanges: false, hasRemovals: false, noticeText: '', noticeHtml: '', shortToast: '' };
  }

  const cartIds = entries.map(([id]) => id);
  let availMap = new Map();
  try {
    const availRes = await api('/api/store/availability?ids=' + encodeURIComponent(cartIds.join(',')));
    availMap = new Map((availRes?.items || []).map(x => [x.produto_id, x]));
  } catch (err) {
    console.warn('Falha ao consultar disponibilidade pós-login:', err);
  }

  const prodMap = new Map((window.lojaProducts || []).map(x => [x.id, x]));
  const nextCart = {};
  const removedNotices = [];
  const adjustedNotices = [];
  const priceNotices = [];

  for (const [id, rawQty] of entries) {
    const qty = Math.max(0, Math.floor(Number(rawQty) || 0));
    if (!qty) continue;
    const prod = prodMap.get(id);
    const avail = availMap.get(id);
    const isSoldOut = !prod || Number(prod.esgotado) === 1 || (avail && (Number(avail.esgotado) === 1 || Number(avail.quantidade_disponivel) <= 0));
    if (isSoldOut) {
      removedNotices.push(`${prod?.nome || preAuthPriceMap.get(id)?.nome || 'Produto'}: indisponível/esgotado`);
      continue;
    }
    const maxAvail = avail ? Math.max(0, Number(avail.quantidade_disponivel) || 0) : qty;
    const finalQty = Math.min(qty, maxAvail);
    if (finalQty <= 0) {
      removedNotices.push(`${prod.nome}: indisponível/esgotado`);
      continue;
    }
    nextCart[id] = finalQty;
    if (finalQty < qty) {
      adjustedNotices.push(`${prod.nome}: quantidade ajustada de ${qty} para ${finalQty} (estoque disponível)`);
    }
    const oldInfo = preAuthPriceMap.get(id);
    const newPrice = priceForLine(prod, finalQty);
    if (oldInfo && Math.abs(Number(oldInfo.price) - newPrice) > 0.009) {
      priceNotices.push(`${prod.nome}: ${money(oldInfo.price)} → ${money(newPrice)}/un`);
    }
  }

  window.lojaCart = nextCart;
  updateCartCount();
  clearVisitorStorage();

  const allLines = [];
  if (removedNotices.length) allLines.push(`Removido(s) por indisponibilidade: ${removedNotices.join('; ')}.`);
  if (adjustedNotices.length) allLines.push(`Quantidade(s) ajustada(s): ${adjustedNotices.join('; ')}.`);
  if (priceNotices.length) allLines.push(`Preço atualizado conforme sua tabela comercial: ${priceNotices.join('; ')}.`);

  const hasChanges = allLines.length > 0;
  const hasRemovals = removedNotices.length > 0 || adjustedNotices.length > 0;
  const noticeText = allLines.join(' ');
  const noticeHtml = hasChanges
    ? `<div class="store-holiday-alert" style="margin:10px 0;background:#fff7ed;border-color:#fdba74;border-left-color:#fd5e02;color:#7c2d12" role="status"><strong>ℹ️ Carrinho atualizado após login:</strong><ul style="margin:6px 0 0;padding-left:18px">${allLines.map(l => `<li>${esc(l)}</li>`).join('')}</ul></div>`
    : '';
  const shortToast = hasChanges
    ? (hasRemovals ? 'Alguns itens do carrinho foram atualizados conforme disponibilidade.' : 'Preços do carrinho atualizados conforme sua tabela.')
    : '';

  return { hasChanges, hasRemovals, noticeText, noticeHtml, shortToast };
}

async function completeStorePostAuth() {
  const storedCart = restoreVisitorCartFromStorage();
  const memCart = (window.lojaCart && typeof window.lojaCart === 'object') ? window.lojaCart : {};
  const preAuthCart = Object.keys(memCart).length ? { ...memCart } : storedCart;
  const preAuthPriceMap = new Map((window.lojaProducts || []).map(p => [
    p.id,
    { nome: p.nome, price: priceForLine(p, Number(preAuthCart[p.id] || 1)) }
  ]));

  const intent = window._storePendingIntent || null;
  window._storePendingIntent = null;
  window._storeAuthBannerMsg = '';
  window._storePostAuthCartNoticeHtml = '';

  ensureStoreRealtimeInit();
  await loja({ skipRemovedAlert: true });

  const cartSummary = await reconcileVisitorCartAfterAuth(preAuthCart, preAuthPriceMap);
  if (cartSummary.hasChanges) {
    window._storeCartInlineAlert = cartSummary.noticeText;
    window._storePostAuthCartNoticeHtml = cartSummary.noticeHtml;
    toastRole(cartSummary.shortToast, cartSummary.hasRemovals);
  }

  if (intent?.type === 'view_orders') {
    await lojaPedidos();
    return;
  }
  if (intent?.type === 'view_profile') {
    await lojaPerfil();
    return;
  }
  if (intent?.type === 'checkout') {
    const pickupMeta = storeGetPickupMeta();
    const pickupDisabledNow = intent.deliveryMode === 'RETIRADA' && !pickupMeta.enabled;
    const restoredMode = (intent.deliveryMode === 'RETIRADA' && pickupMeta.enabled) ? 'RETIRADA' : 'ENTREGA';
    window._storeDeliveryMode = restoredMode;
    window.lojaDeliveryMode = restoredMode;

    if (pickupDisabledNow) {
      const msg = 'A retirada na loja física foi desativada no momento. Seu carrinho foi direcionado para Entrega no endereço.';
      window._storeCartInlineAlert = window._storeCartInlineAlert ? `${window._storeCartInlineAlert} ${msg}` : msg;
    }

    window._storePaymentState = {
      forma: intent.paymentMethod || '',
      creditMode: intent.cardModality || 'A_VISTA',
      installments: intent.installments || '2',
      trocoFor: intent.trocoFor || null
    };

    openCart();

    const validItems = Object.entries(window.lojaCart || {}).filter(([, q]) => Number(q) > 0);
    const total = validItems.reduce((s, [id, q]) => {
      const p = (window.lojaProducts || []).find(x => x.id === id);
      return s + (p ? Number(q) * priceForLine(p, q) : 0);
    }, 0);
    const minVal = Number(window.storeCfg?.['store.min_order_value'] || 0);
    const meetsMin = !(minVal > 0 && total < minVal);

    if (validItems.length > 0 && meetsMin && !pickupDisabledNow) {
      await submitLoja();
    }
    return;
  }

  if (cartSummary.hasChanges) {
    const storeMain = $('#storeMain');
    if (storeMain) {
      document.querySelector('#storePostAuthNotice')?.remove();
      const div = document.createElement('div');
      div.id = 'storePostAuthNotice';
      div.style.cssText = 'max-width:960px;margin:12px auto;padding:0 14px;';
      div.innerHTML = cartSummary.noticeHtml;
      storeMain.prepend(div);
    }
  }
}

function lojaNav(active) { document.querySelectorAll('.store-nav').forEach(b => b.classList.toggle('active', b.textContent.toLowerCase().startsWith(active))) }
function lojaDashboard() { return lojaCatalogo() }
function storeHeroHtml() {
  const cfg = window.storeCfg || {};
  const cover = cfg['store.cover'];
  const minVal = Number(cfg['store.min_order_value'] || 0);
  const minNotice = minVal > 0 ? `
    <div class="min-order-banner">
      <div style="display:flex;align-items:center;gap:10px">
        <span style="font-size:24px">🛒</span>
        <div>
          <strong style="color:var(--xv-brand-orange,#f45a08);font-size:15px">Aviso de Pedido Mínimo:</strong>
          <span style="font-size:14px;margin-left:4px">A compra mínima na Loja Online é de <strong>${money(minVal)}</strong>.</span>
        </div>
      </div>
      <span class="badge" style="background:rgba(244,90,8,0.15);color:var(--xv-brand-orange,#f45a08);border:1px solid rgba(244,90,8,0.3);font-weight:700">Mínimo: ${money(minVal)}</span>
    </div>
  `: '';
  return `<section class="store-cover-hero"${cover ? ` style="background-image:url('${esc(cover)}')"` : ''}><div class="store-cover-content"><h1>${esc(cfg['store.title'] || 'Catálogo Xiquim Vargas')}</h1><h2>${esc(cfg['store.subtitle'] || '')}</h2><p>${esc(cfg['store.hero'] || '')}</p></div></section>${minNotice}`;
}

const defaultAboutCards = [
  {
    id: 'horarios',
    badge: 'Atendimento',
    title: 'Horários de Atendimento',
    description: 'Confira nossos horários de funcionamento presencial e entregas: Segunda à Sexta das 07:30 às 17:30 e Sábado das 07:30 às 12:30.',
    image: '/assets/institucional/02_Horarios_de_Atendimento_HD.png',
    link: '',
    link_text: ''
  },
  {
    id: 'localizacao',
    badge: 'Endereço',
    title: 'Nossa Localização',
    description: 'Venha nos visitar! Rua José Luiz Nogueira, 645 - Centro, Governador Valadares/MG (Próximo ao Mercado Municipal).',
    image: '/assets/institucional/03_Nossa_Localizacao_Fachada_HD.png',
    link: 'https://maps.google.com/?q=Rua+Jose+Luiz+Nogueira+645+Centro+Governador+Valadares+MG',
    link_text: '📍 Abrir no Google Maps'
  },
  {
    id: 'rotas',
    badge: 'Logística & Entregas',
    title: 'Rotas de Entrega & Dias da Região',
    description: 'Entregas diárias no centro e cronograma semanal organizado por bairros em toda a região com agilidade e compromisso.',
    image: '/assets/institucional/04_Rotas_de_Entrega_Dias_HD.png',
    link: '',
    link_text: ''
  }
];

const defaultDeliveryRoutesSchedule = [
  { dia: 'segunda', dia_nome: 'Segunda-feira', ativo: true, bairros: ['Centro', 'Vila Isa', 'Vila Mariana', 'São Raimundo', 'Belvedere', 'Asteca', 'Cidade Jardim', 'Conquista', 'Elvamar', 'Ilha dos Araújos', 'Jardim Atalaia', 'Jardim Ipê', 'Jardim Primavera', 'Mirante', 'Parque das Aroeiras', 'Vale do Sol', 'Vera Cruz', 'Vila dos Montes', 'Vila Parque Ibituruna', 'Village da Serra', 'São Geraldo'] },
  { dia: 'terca', dia_nome: 'Terça-feira', ativo: true, bairros: ['Centro', 'Altinópolis', 'Santo Antônio', 'Mãe de Deus', 'São Pedro', 'SIR', 'Floresta', 'Alto Esplanada', 'Capim', 'Cardo', 'Chácara Braúnas', 'Esplanada', 'Esplanadinha', 'Lourdes', 'Recanto dos Sonhos', 'Santos Dumont', 'São Geraldo', 'Sítio das Flores', 'Universitário', 'Vale Pastoril', 'Vila Mariana'] },
  { dia: 'quarta', dia_nome: 'Quarta-feira', ativo: true, bairros: ['Centro', 'Jardim do Trevo', 'Santa Paula', 'São Paulo', 'Santa Terezinha', 'Penha', 'Vitória', 'Novo Horizonte', 'Canaã', 'JK 1', 'JK 2', 'JK 3', 'Jardim Alice', 'Caravelas', 'Distrito Industrial', 'Figueira do Rio Doce', 'Nova JK', 'Retiro dos Lagos', 'São Tarcísio', 'Sertão do Rio Doce', 'Tiradentes', 'Vila União', 'São Geraldo', 'Vila Mariana'] },
  { dia: 'quinta', dia_nome: 'Quinta-feira', ativo: true, bairros: ['Centro', 'Santa Rita', 'Vila Rica', 'Jardim Pérola', 'Fraternidade', 'São Cristóvão', 'Nossa Senhora de Fátima', 'Sagrada Família', 'Parque Olímpico', 'Castanheira', 'Bela Vista', 'Kennedy', 'Nova Vila Bretas', 'Vila Império', 'Betel', 'São José', 'Vila Bretas', 'São Geraldo', 'Vila Mariana'] },
  { dia: 'sexta', dia_nome: 'Sexta-feira', ativo: true, bairros: ['Centro', 'Palmeiras', 'Vila Ozanan', 'Planalto', 'Turmalina', 'Fazenda Arnô', 'Lagoa Santa', 'Vista Alegre', 'Cidade Nova', 'São Geraldo', 'Vila Mariana', 'Carapina', 'Santa Helena', 'Nossa Senhora das Graças', 'Grã-Duquesa', 'Esperança', 'Maria Eugênia', 'Monte Carmelo', 'Morada do Acampamento', 'Morada do Vale', 'Morada do Vale II', 'Morada do Vale III', 'Santa Efigênia', 'Vale Verde'] },
  { dia: 'sabado', dia_nome: 'Sábado', ativo: false, bairros: [] }
];

function normalizeBairroStr(s) {
  return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
}

function getDeliveryForecastForBairro(bairro, scheduleArr) {
  const clean = normalizeBairroStr(bairro);
  if (!clean) return { dia: 'A Combinar', detalhe: 'Entrega padrão em até 1 a 2 dias úteis', isTodos: false };
  const list = (Array.isArray(scheduleArr) && scheduleArr.length) ? scheduleArr : defaultDeliveryRoutesSchedule;
  for (const item of list) {
    const match = (item.bairros || []).some(b => {
      const cb = normalizeBairroStr(b);
      return cb && (cb === clean || clean.includes(cb) || cb.includes(clean));
    });
    if (match) {
      if (item.dia === 'TODOS_OS_DIAS' || (item.dia_nome || '').toLowerCase().includes('todos')) {
        return { dia: 'Todos os Dias', detalhe: 'Entregas diárias (Segunda a Sábado)', isTodos: true, motorista: item.motorista_nome || '' };
      }
      return { dia: item.dia_nome || item.dia, detalhe: `Próxima entrega programada para ${item.dia_nome || item.dia}`, isTodos: false, motorista: item.motorista_nome || '' };
    }
  }
  return { dia: 'A Combinar', detalhe: 'Entrega padrão em até 1 a 2 dias úteis', isTodos: false };
}

function showMinOrderToast(minOrderVal) {
  document.querySelector('#minOrderToastCard')?.remove();
  const c = document.createElement('div');
  c.id = 'minOrderToastCard';
  c.className = 'min-order-card-toast';
  const valFmt = money(minOrderVal);
  c.innerHTML = `
    <div class="icon">⚠️</div>
    <div class="text">
      <strong>Pedido Mínimo Obrigatório</strong><br>
      A compra mínima é de ${valFmt}. Por favor adicione mais itens ao seu carrinho.
    </div>
  `;
  document.body.appendChild(c);
  setTimeout(() => {
    c.style.transition = 'opacity 0.4s ease, transform 0.4s ease';
    c.style.opacity = '0';
    c.style.transform = 'translate(-50%, 20px)';
    setTimeout(() => c.remove(), 420);
  }, 4500);
}

function getStoreAboutCards() {
  const cfg = window.storeCfg || {};
  if (cfg['store.about_cards']) {
    try {
      const parsed = JSON.parse(cfg['store.about_cards']);
      if (Array.isArray(parsed) && parsed.length) return parsed;
    } catch (e) { }
  }
  return defaultAboutCards;
}

window.openLightboxImage = function (src, title) {
  document.querySelector('#lightboxModal')?.remove();
  const d = document.createElement('div');
  d.id = 'lightboxModal';
  d.className = 'lightbox-modal';
  d.onclick = (e) => { if (e.target === d || e.target.classList.contains('lightbox-close')) d.remove(); };
  d.innerHTML = `
    <button class="lightbox-close" title="Fechar">✕</button>
    <img src="${esc(src)}" alt="${esc(title || 'Imagem')}">
  `;
  document.body.appendChild(d);
};

async function lojaSobreNos() {
  lojaNav('sob');
  const cards = getStoreAboutCards();
  $('#storeMain').innerHTML = `
    <div class="about-hero">
      <h1>🏢 Sobre a Distribuidora Xiquim Vargas</h1>
      <p>${esc(window.storeCfg?.['store.about_subtitle'] || 'Tradição, agilidade e compromisso no fornecimento de bebidas, doces e alimentos para o comércio e varejo de Governador Valadares e região.')}</p>
    </div>
    <section class="store-main" style="padding-top:0">
      <div class="about-grid">
        ${cards.map(c => `
          <article class="about-card">
            ${c.image ? `
              <div class="about-card-img-wrap" onclick="openLightboxImage('${esc(c.image)}', '${esc(c.title)}')">
                <img src="${esc(c.image)}" alt="${esc(c.title)}">
              </div>
            ` : ''}
            <div class="about-card-body">
              ${c.badge ? `<span class="about-card-badge">${esc(c.badge)}</span>` : ''}
              <h3 class="about-card-title">${esc(c.title)}</h3>
              <p class="about-card-desc">${esc(c.description || '')}</p>
              <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
                ${c.image ? `<button type="button" class="btn" style="padding:8px 12px;font-size:12px" onclick="openLightboxImage('${esc(c.image)}', '${esc(c.title)}')">🔍 Ampliar foto</button>` : ''}
                ${c.link ? `<a href="${esc(c.link)}" target="_blank" rel="noopener noreferrer" class="about-card-btn">${esc(c.link_text || 'Acessar Link')} ↗</a>` : ''}
              </div>
            </div>
          </article>
        `).join('')}
      </div>
    </section>
  `;
}

function isLojaCellularDevice() {
  const ua = navigator.userAgent || navigator.vendor || window.opera || '';
  const isMobileUA = /Android|webOS|iPhone|iPod|BlackBerry|IEMobile|Opera Mini|Mobile/i.test(ua);
  return isMobileUA && !/iPad|Macintosh/i.test(ua);
}

function copyToClipboard(text, btnEl) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(() => {
      if (btnEl) {
        const orig = btnEl.innerHTML;
        btnEl.innerHTML = '✓ Copiado!';
        btnEl.style.background = '#10b981';
        btnEl.style.color = '#fff';
        setTimeout(() => {
          btnEl.innerHTML = orig;
          btnEl.style.background = '';
          btnEl.style.color = '';
        }, 2200);
      }
      toastRole('✓ Número copiado para a área de transferência!');
    }).catch(() => {
      window.prompt('Copie o número de telefone:', text);
    });
  } else {
    window.prompt('Copie o número de telefone:', text);
  }
}
window.copyToClipboard = copyToClipboard;

function lojaFaleConosco() {
  const cfg = window.storeCfg || {};
  const phone = cfg['store.phone'] || '(33) 3221-4210';
  const cleanDigits = String(phone).replace(/\D/g, '');

  if (isLojaCellularDevice() && cleanDigits) {
    window.location.href = 'tel:' + cleanDigits;
    return;
  }

  openLojaContactModal();
}
window.lojaFaleConosco = lojaFaleConosco;

function openLojaContactModal() {
  const cfg = window.storeCfg || {};
  const phone = cfg['store.phone'] || '(33) 3221-4210';
  const whatsapp = cfg['store.whatsapp'] || phone || '';
  const contactInfo = cfg['store.contact_info'] || 'Segunda à Sexta: 07:30 às 17:30 | Sábado: 07:30 às 12:30\nRua José Luís Nogueira, 645 - Centro, Governador Valadares/MG';
  const cleanPhone = String(phone).replace(/\D/g, '');
  const cleanWpp = String(whatsapp).replace(/\D/g, '');

  modal('📞 Fale Conosco — Canais de Atendimento', `
    <div class="store-contact-modal-body" style="font-family:inherit;color:#1e293b">
      <div style="text-align:center;padding:6px 0 16px;border-bottom:1px solid #e2e8f0">
        <div style="font-size:38px;line-height:1;margin-bottom:6px">📞</div>
        <h3 style="margin:0 0 4px;font-size:20px;font-weight:900;color:var(--xv-brand-navy,#061a4f)">Central de Atendimento ao Cliente</h3>
        <p class="muted" style="margin:0;font-size:13.5px">Distribuidora Xiquim Vargas · Canais Oficiais de Contato</p>
      </div>

      <div style="display:flex;flex-direction:column;gap:14px;margin-top:16px">
        <!-- Telefone Principal / Fixo -->
        <div style="background:#f8fafc;border:1px solid #cbd5e1;border-radius:12px;padding:16px;border-left:5px solid #0284c7">
          <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px">
            <div>
              <span class="badge" style="background:rgba(2,132,199,0.15);color:#0284c7;font-weight:700">Telefone Principal</span>
              <div style="font-size:22px;font-weight:900;color:#0f172a;margin-top:4px;letter-spacing:0.5px">${esc(phone)}</div>
              <div class="muted" style="font-size:12px;margin-top:2px">Televendas, pedidos e suporte comercial</div>
            </div>
            <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
              <button type="button" class="btn" style="font-weight:700;padding:8px 14px" onclick="copyToClipboard('${esc(phone)}', this)">📋 Copiar</button>
              ${cleanPhone ? `<a href="tel:${cleanPhone}" class="btn" style="background:#0284c7;color:#fff;border-color:#0284c7;font-weight:700;padding:8px 14px;text-decoration:none">📞 Ligar</a>` : ''}
            </div>
          </div>
        </div>

        <!-- WhatsApp Comercial -->
        ${cleanWpp ? `
        <div style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:12px;padding:16px;border-left:5px solid #16a34a">
          <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px">
            <div>
              <span class="badge" style="background:rgba(22,163,74,0.15);color:#16a34a;font-weight:700">WhatsApp Comercial</span>
              <div style="font-size:20px;font-weight:800;color:#14532d;margin-top:4px">${esc(whatsapp)}</div>
              <div class="muted" style="font-size:12px;margin-top:2px">Converse diretamente com nossa equipe de vendas</div>
            </div>
            <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
              <button type="button" class="btn" style="font-weight:700;padding:8px 14px" onclick="copyToClipboard('${esc(whatsapp)}', this)">📋 Copiar</button>
              <a href="https://wa.me/55${cleanWpp}?text=${encodeURIComponent('Olá! Gostaria de informações sobre produtos e pedidos na Distribuidora Xiquim Vargas.')}" target="_blank" rel="noopener noreferrer" class="btn" style="background:#16a34a;color:#fff;border-color:#16a34a;font-weight:700;padding:8px 14px;text-decoration:none">💬 Abrir WhatsApp</a>
            </div>
          </div>
        </div>
        ` : ''}

        <!-- Horários & Localização -->
        <div style="background:#fffbeb;border:1px solid #fef3c7;border-radius:12px;padding:16px;border-left:5px solid #f59e0b">
          <span class="badge" style="background:rgba(245,158,11,0.15);color:#b45309;font-weight:700">🕒 Horários de Atendimento &amp; Localização</span>
          <div style="margin-top:8px;color:#78350f;font-size:13.5px;line-height:1.6;white-space:pre-wrap;font-weight:600">${esc(contactInfo)}</div>
          <div style="margin-top:12px">
            <a href="https://maps.google.com/?q=Rua+Jose+Luiz+Nogueira+645+Centro+Governador+Valadares+MG" target="_blank" rel="noopener noreferrer" class="btn" style="background:#fff;border-color:#f59e0b;color:#b45309;font-weight:700;font-size:12.5px;text-decoration:none;display:inline-flex;align-items:center;gap:6px">📍 Abrir no Google Maps ↗</a>
          </div>
        </div>
      </div>

      <div style="margin-top:18px;display:flex;justify-content:flex-end">
        <button type="button" class="btn primary" onclick="closeModal()" style="padding:10px 24px;font-weight:700">Fechar</button>
      </div>
    </div>
  `, '560px');
}
window.openLojaContactModal = openLojaContactModal;
async function lojaCatalogo() { lojaNav('cat'); const cats = window.lojaCategories || []; const catCards = cats.length ? `<div class="grid" style="margin-top:14px;margin-bottom:24px;">${cats.map(c => `<div class="mobile-card" style="cursor:pointer" onclick="lojaSubcategorias('${c.id}')"><h3>${esc(c.nome)}</h3><p class="muted">${esc(c.descricao || '')}</p></div>`).join('')}</div>` : ''; $('#storeMain').innerHTML = `${storeHeroHtml()}<section class="store-main">${catCards}<div class="section-title"><h2>Catálogo de Produtos</h2></div><div class="form" style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:14px;"><input id="storeSearch" class="search" style="grid-column:1/-1" placeholder="Pesquisar produto por nome, marca ou SKU..." oninput="lojaFilter()"><div class="field"><label>Menor preço (R$)</label><input type="number" step="0.01" min="0" id="storeMin" class="search" placeholder="0,00" onkeydown="if(event.key==='Enter')lojaFilter()"></div><div class="field"><label>Maior preço (R$)</label><input type="number" step="0.01" min="0" id="storeMax" class="search" placeholder="Sem limite" onkeydown="if(event.key==='Enter')lojaFilter()"></div><div style="grid-column:1/-1;display:flex;gap:8px;margin-top:4px;"><button type="button" class="btn primary" style="flex:1" onclick="lojaFilter()">🔍 Filtrar por preço</button><button type="button" class="btn" onclick="lojaClearFilters()">Limpar filtros</button></div></div><div id="storeProducts" class="product-grid" style="margin-top:14px"></div></section>`; lojaFilter() }
function lojaClearFilters() { const s = $('#storeSearch'); if (s) s.value = ''; const mn = $('#storeMin'); if (mn) mn.value = ''; const mx = $('#storeMax'); if (mx) mx.value = ''; lojaFilter() }
function lojaSubcategorias(catId) { const cat = window.lojaCategories.find(c => c.id === catId); const subs = (window.lojaSubcategories || []).filter(s => s.categoria_id === catId); window.lojaCurrentCatId = catId; const catItems = (window.lojaProducts || []).filter(p => p.categoria_id === catId); $('#storeMain').innerHTML = `${storeHeroHtml()}<section class="store-main"><div class="mobile-nav" style="margin-bottom:14px"><button class="btn" onclick="lojaCatalogo()">← Todas as Categorias</button></div><div class="section-title"><h2>${esc(cat?.nome || 'Categoria')}</h2><span class="badge">${catItems.length} produtos</span></div><div class="grid" style="margin-top:14px;margin-bottom:20px;"><div class="mobile-card" style="cursor:pointer;border-left:4px solid #f97316" onclick="lojaProdutosSub('','Todos os Produtos (${catItems.length})','${catId}')"><h3>Todos os Produtos</h3><p class="muted">Ver toda a linha de ${esc(cat?.nome || '')}</p></div>${subs.length ? subs.map(s => { const cnt = (window.lojaProducts || []).filter(p => p.subcategoria_id === s.id).length; return `<div class="mobile-card" style="cursor:pointer" onclick="lojaProdutosSub('${s.id}','${esc(s.nome).replace(/'/g, "\\'").replace(/"/g, "&quot;")}','${catId}')"><h3>${esc(s.nome)}</h3><p class="muted">${cnt} produtos</p></div>` }).join('') : '<p class="muted">Nenhuma subcategoria encontrada.</p>'}</div><div class="section-title"><h2>Produtos em ${esc(cat?.nome || '')}</h2></div><div id="storeProducts" class="product-grid" style="margin-top:14px"></div></section>`; lojaRender(catItems) }
function lojaProdutosSub(subId, subName, catId) { window.lojaCurrentSubId = subId; window.lojaCurrentCatId = catId; $('#storeMain').innerHTML = `${storeHeroHtml()}<section class="store-main"><div class="mobile-nav" style="margin-bottom:14px;display:flex;gap:8px"><button class="btn" onclick="lojaSubcategorias('${catId || ''}')">← Subcategorias</button><button class="btn" onclick="lojaCatalogo()">🏠 Categorias</button></div><div class="section-title"><h2>${esc(subName)}</h2></div><div class="form" style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:14px;"><input id="storeSubSearch" class="search" style="grid-column:1/-1" placeholder="Pesquisar produto por nome, marca ou SKU..." oninput="lojaFilterSub()"><div class="field"><label>Menor preço (R$)</label><input type="number" step="0.01" min="0" id="storeSubMin" class="search" placeholder="0,00" oninput="lojaFilterSub()"></div><div class="field"><label>Maior preço (R$)</label><input type="number" step="0.01" min="0" id="storeSubMax" class="search" placeholder="Sem limite" oninput="lojaFilterSub()"></div><div style="grid-column:1/-1;display:flex;gap:8px;margin-top:4px;"><button type="button" class="btn primary" style="flex:1" onclick="lojaFilterSub()">🔍 Filtrar por preço</button><button type="button" class="btn" onclick="lojaClearSubFilters()">Limpar filtros</button></div></div><div id="storeProducts" class="product-grid" style="margin-top:14px"></div></section>`; lojaFilterSub() }
function lojaFilterSub() { const q = normSearch($('#storeSubSearch')?.value).trim(); const minRaw = $('#storeSubMin')?.value; const maxRaw = $('#storeSubMax')?.value; const min = minRaw !== '' && minRaw != null ? Number(minRaw) : 0; const max = maxRaw !== '' && maxRaw != null ? Number(maxRaw) : Infinity; const subId = window.lojaCurrentSubId; const catId = window.lojaCurrentCatId; const filtered = (window.lojaProducts || []).filter(x => { if (catId && x.categoria_id !== catId) return false; if (subId && x.subcategoria_id !== subId) return false; const price = Number(x.promocao_preco != null ? x.promocao_preco : (x.preco_aplicado ?? x.preco_base)); if (price < min || price > max) return false; if (q && !productSearchHaystack(x).includes(q)) return false; return true; }); lojaRender(filtered) }
function lojaClearSubFilters() { const s = $('#storeSubSearch'); if (s) s.value = ''; const mn = $('#storeSubMin'); if (mn) mn.value = ''; const mx = $('#storeSubMax') || $('#storeMax'); if (mx) mx.value = ''; lojaFilterSub() }
function storeExtractLegacyForecast(observacoes) {
  if (typeof observacoes !== 'string' || !observacoes.includes('Previsão de entrega:')) return '';
  const m = observacoes.match(/Previsão de entrega:\s*([^\n\r]+)/i);
  return m ? m[1].trim() : '';
}

async function lojaPedidos() {
  if (isStoreVisitor()) {
    window._storePendingIntent = { type: 'view_orders' };
    return openStoreAuthScreen('login', 'Faça login ou cadastre-se para acessar seus pedidos.');
  }
  lojaNav('ped');
  clearTimeout(_roleDebounce);
  window._lastLojaPedidosFetchAt = Date.now();
  const x = await api('/api/orders');
  window._lastLojaPedidosFetchAt = Date.now();
  const pickupMeta = storeGetPickupMeta();

  $('#storeMain').innerHTML = `<section class="store-main"><div class="section-title"><h2>Pedidos</h2><span class="muted">Histórico da sua conta</span></div>${x.items.map(o => {
    const isPickup = o.modalidade_entrega === 'RETIRADA';
    const previsaoText = !isPickup
      ? (o.previsao_entrega_label || storeExtractLegacyForecast(o.observacoes))
      : '';
    return `<article class="mobile-card" style="margin-bottom:12px;border-left:4px solid var(--xv-brand-orange,#f45a08)">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px">
        <strong>${esc(o.numero)}</strong>
        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
          ${isPickup ? '<span class="store-badge-pickup">🏪 Retirada na Loja</span>' : ''}
          <span class="badge">${esc(o.status)}</span>
        </div>
      </div>
      <p style="margin:6px 0">${formatBrasiliaDateTime(o.created_at)} · <strong>${money(o.total)}</strong></p>
      ${isPickup ? `
        <div class="store-order-pickup-info">
          <strong>🏪 Retirada na Loja Física</strong>
          <div>Horários para retirada: ${esc(pickupMeta.hours_text)}</div>
        </div>
      ` : (previsaoText ? `
        <div class="store-order-forecast-info">
          <span style="font-size:16px">🚚📅</span>
          <div>
            <strong>Previsão de Entrega:</strong>
            <span>${esc(previsaoText)}</span>
          </div>
        </div>
      ` : '')}
      <div class="actions" style="margin-top:10px">
        <button class="btn" onclick="storeViewOrder('${o.id}')">Ver pedido</button>
        <button class="btn" onclick="downloadAuthFile('/api/orders/${o.id}/pdf','pedido-${o.numero}.pdf')">PDF</button>
        <button class="btn primary" onclick="storeRepeatOrder('${o.id}')">↻ Repetir pedido</button>
      </div>
    </article>`;
  }).join('') || '<div class="empty-state">Nenhum pedido.</div>'}</section>`;
}

async function storeViewOrder(id) {
  try {
    const x = await api('/api/orders/' + id + '/detail');
    const o = x.order;
    const pickupMeta = storeGetPickupMeta();
    const isPickup = o.modalidade_entrega === 'RETIRADA';
    const previsaoText = !isPickup
      ? (o.previsao_entrega_label || storeExtractLegacyForecast(o.observacoes))
      : '';
    const prevHtml = isPickup
      ? `<div class="store-order-pickup-info" style="margin-top:10px">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:4px">
            <span class="store-badge-pickup">🏪 Retirada na Loja</span>
          </div>
          <div><strong>Horários para retirada:</strong> ${esc(pickupMeta.hours_text)}</div>
        </div>`
      : (previsaoText
        ? `<div class="store-order-forecast-info" style="margin-top:10px">
            <span style="font-size:16px">🚚📅</span>
            <div><strong>Previsão de Entrega:</strong> <span>${esc(previsaoText)}</span></div>
          </div>`
        : '');
    storeOrderModal('Pedido ' + esc(o.numero), `<div class="panel"><strong>${esc(o.cliente_nome || '')}</strong><p class="muted">${formatBrasiliaDateTime(o.created_at)} · ${esc(isPickup ? 'Retirada na Loja' : 'Entrega')}</p>${prevHtml}</div><div class="tablewrap"><table class="table"><thead><tr><th>Produto</th><th>Quantidade</th><th>Preço</th><th>Total</th></tr></thead><tbody>${x.items.map(i => `<tr><td>${esc(i.produto_nome)}</td><td>${i.quantidade}</td><td>${money(i.preco_unitario_aplicado)}</td><td>${money(i.subtotal)}</td></tr>`).join('')}</tbody></table></div><div class="actions" style="margin-top:12px"><button class="btn" onclick="document.querySelector('#storeOrderModal')?.remove()">Fechar</button><button class="btn primary" onclick="storeRepeatOrder('${id}');document.querySelector('#storeOrderModal')?.remove()">↻ Repetir pedido</button></div>`);
  } catch (e) { toastStore(e.message) }
}

function storeOrderModal(title, body) { const old = $('#storeOrderModal'); old?.remove(); const d = document.createElement('div'); d.id = 'storeOrderModal'; d.className = 'store-order-modal'; d.innerHTML = `<div class="store-order-overlay" onclick="if(event.target===this)document.querySelector('#storeOrderModal')?.remove()"><section class="store-order-dialog"><div class="panel-title"><h2>${title}</h2><button class="btn" onclick="document.querySelector('#storeOrderModal')?.remove()">×</button></div>${body}</section></div>`; document.body.appendChild(d) }
async function lojaPerfil() {
  if (isStoreVisitor()) {
    window._storePendingIntent = { type: 'view_profile' };
    return openStoreAuthScreen('login', 'Faça login ou cadastre-se para acessar seu perfil.');
  }
  lojaNav('per');
  try {
    const [x, baseBairros] = await Promise.all([api('/api/store/profile'), loadCityBairrosForRole()]);
    const p = x.item;
    window._storeProfileCache = p;
    const bairros = p.bairro && !baseBairros.some(b => b.toLowerCase() === String(p.bairro).trim().toLowerCase()) ? [String(p.bairro).trim(), ...baseBairros] : baseBairros;
    $('#storeMain').innerHTML = `<section class="store-main"><div class="mobile-card"><h2>Meu perfil</h2><p class="muted">${esc(p.email)}</p><form id="storeProfileForm" class="form" style="margin-top:14px"><div class="field"><label>Nome</label><input value="${esc(p.nome)}" disabled></div><div class="field"><label>Telefone</label><input name="telefone" type="tel" maxlength="40" value="${esc(p.telefone || p.cliente_telefone || '')}" required></div><div class="field" style="grid-column:1/-1"><label>Endereço (Rua, número e complemento)</label><input name="endereco" autocomplete="street-address" maxlength="240" placeholder="Rua, número e complemento (ex.: casa A, apto 2)" value="${esc(p.endereco || '')}" required></div><div class="field"><label>Bairro (Governador Valadares - MG)</label><select name="bairro" required><option value="" disabled ${!p.bairro ? 'selected' : ''}>Selecione o seu bairro...</option>${bairros.map(b => `<option value="${esc(b)}" ${String(p.bairro || '').trim().toLowerCase() === b.toLowerCase() ? 'selected' : ''}>${esc(b)}</option>`).join('')}</select><div id="storeProfileBairroPreview" class="store-bairro-preview" hidden></div></div><div class="field"><label>Cidade</label><select name="cidade" required><option value="Governador Valadares" selected>Governador Valadares - MG</option></select></div><div class="field"><label>Estado (UF)</label><select name="estado" required><option value="MG" selected>MG</option></select></div><div class="actions" style="grid-column:1/-1"><button class="btn primary">Salvar perfil</button></div></form></div></section>`;
    bindStoreBairroPreview($('#storeProfileForm select[name="bairro"]'), $('#storeProfileBairroPreview'), { immediate: Boolean(p.bairro) });
    $('#storeProfileForm').onsubmit = async e => {
      e.preventDefault();
      const b = Object.fromEntries(new FormData(e.currentTarget));
      try {
        const saved = await api('/api/store/profile', { method: 'PUT', body: JSON.stringify(b) });
        if (saved?.item) {
          window._storeProfileCache = saved.item;
          window._storeCartForecastState = null;
          me.telefone = saved.item.telefone;
        }
        toastStore('Perfil atualizado com sucesso.');
      } catch (err) { alert(err.message); }
    };
  } catch (e) {
    $('#storeMain').innerHTML = `<section class="store-main"><div class="mobile-card"><h2>Meu perfil</h2><p>${esc(e.message)}</p></div></section>`;
  }
}
async function refreshStorePrices(clientId) { try { window.lojaClientId = clientId; const p = await api('/api/products?cliente_id=' + encodeURIComponent(clientId)); window.lojaProducts = p.items; lojaFilter() } catch (e) { alert(e.message) } }
function lojaFilter() { const q = normSearch($('#storeSearch')?.value).trim(); const minRaw = $('#storeMin')?.value; const maxRaw = $('#storeMax')?.value; const min = minRaw !== '' && minRaw != null ? Number(minRaw) : 0; const max = maxRaw !== '' && maxRaw != null ? Number(maxRaw) : Infinity; const filtered = (window.lojaProducts || []).filter(x => { const price = Number(x.promocao_preco != null ? x.promocao_preco : (x.preco_aplicado ?? x.preco_base)); if (price < min || price > max) return false; if (q && !productSearchHaystack(x).includes(q)) return false; return true; }); lojaRender(filtered) }
function updateLojaCardPriceDisplay(id) { const p = (window.lojaProducts || []).find(x => x.id === id); const el = $('#qty-' + id); const priceEl = $('#loja_price_' + id); if (!p || !priceEl) return; const q = Math.max(1, Number(el?.value || 1)); priceEl.textContent = money(priceForLine(p, q)) }
function lojaSelectMinQty(id, minQty) { const el = $('#qty-' + id); if (!el) return; const target = Math.max(1, Number(minQty) || 1); el.value = target; updateLojaCardPriceDisplay(id); const p = (window.lojaProducts || []).find(x => x.id === id); const tName = p?.tabela_preco_nome || p?.tabela_nome || 'Oferta'; toastStore(`✓ ${target} un. selecionadas — ${tName}: ${money(priceForLine(p, target))}/un`) }
function setLojaCartQty(id, minQty) { if (!window.lojaCart) window.lojaCart = {}; window.lojaCart[id] = Math.max(1, Math.min(99999, Number(minQty) || 1)); updateCartCount(); openCart() }
function lojaRender(items) { $('#storeProducts').innerHTML = items.map(p => { const tName = esc(p.tabela_preco_nome || p.tabela_nome || 'Oferta'); const hasMin = p.preco_tabela != null && Number(p.quantidade_minima) > 1; return `<article class="product-card">${productThumbHtml(p, p.marca || 'XV')}<h4>${esc(p.nome)}</h4><div class="muted">${esc(p.descricao || [p.tamanho, p.sabor].filter(Boolean).join(' · ') || p.categoria_nome || 'Produto')}</div>${hasMin ? `<div class="promo-label" style="cursor:pointer;display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap" onclick="lojaSelectMinQty('${p.id}',${Number(p.quantidade_minima)})" title="Clique para selecionar ${p.quantidade_minima} unidades com preço ${tName}"><span>🏷️ ${tName}: <strong>${money(p.preco_tabela)}</strong> a partir de ${p.quantidade_minima} unidades</span><span style="background:rgba(255,255,255,0.25);padding:2px 7px;border-radius:6px;font-size:11px;font-weight:800;text-decoration:underline">Selecionar ${p.quantidade_minima} un.</span></div>` : (p.preco_tabela != null ? `<div class="promo-label">🏷️ ${tName}: ${money(p.preco_tabela)}</div>` : '')}${p.promocao_preco != null && !(p.preco_tabela != null && Number(p.quantidade_minima) <= 1) ? `<div class="promo-label">PROMOÇÃO</div><div><span class="muted strike">R$ ${Number(p.preco_base).toFixed(2)}</span> <span class="product-price" id="loja_price_${esc(p.id)}">R$ ${Number(p.promocao_preco).toFixed(2)}</span></div>` : `<div class="product-price" id="loja_price_${esc(p.id)}">${money(p.preco_aplicado ?? p.preco_base)}</div>`}${Number(p.esgotado) ? '<div class="quantity-line"><button class="btn" disabled style="width:100%;opacity:.7;cursor:not-allowed">Esgotado</button></div>' : `<div class="quantity-line"><input id="qty-${p.id}" type="number" min="1" max="99999" value="1" class="search quantity-input" style="background:#fff;color:#172033" oninput="updateLojaCardPriceDisplay('${p.id}')"><button class="btn primary" onclick="addToCart('${p.id}')">Adicionar</button></div>`}</article>` }).join('') }
function addToCart(id) { const p = window.lojaProducts.find(x => x.id === id); const input = $('#qty-' + id); const raw = Number(input?.value || 1); const q = Number.isFinite(raw) ? Math.max(1, Math.min(99999, Math.floor(raw))) : 1; if (!p || Number(p.esgotado)) return; const current = Number(window.lojaCart[id] || 0); const next = Math.min(99999, current + q); const added = next - current; window.lojaCart[id] = next; updateCartCount(); toastStore(added < q ? 'Limite de 99.999 unidades por produto atingido.' : `${added} unidade(s) adicionada(s) ao carrinho`) }
function updateCartCount() {
  const n = Object.values(window.lojaCart || {}).reduce((a, x) => a + Number(x), 0);
  const el = $('#cartCount');
  if (el) el.textContent = n;
  saveVisitorCartToStorage();
}
function toastStore(m) { let t = $('#storeToast'); if (!t) { t = document.createElement('div'); t.id = 'storeToast'; t.className = 'toast'; document.body.appendChild(t) } t.textContent = m; t.style.display = 'block'; setTimeout(() => t.style.display = 'none', 1800) }
function storeCapturePaymentState() {
  const payEl = $('#lojaPayment');
  if (payEl) {
    window._storePaymentState = {
      forma: payEl.value || '',
      creditMode: $('#lojaCreditMode')?.value || window._storePaymentState?.creditMode || 'A_VISTA',
      installments: $('#lojaInstallments')?.value || window._storePaymentState?.installments || '2'
    };
  }
  return window._storePaymentState || { forma: '', creditMode: 'A_VISTA', installments: '2' };
}

function storeRestorePaymentState() {
  const st = window._storePaymentState || {};
  const payEl = $('#lojaPayment');
  if (payEl && st.forma) {
    payEl.value = st.forma;
    if (typeof window.lojaPaymentUI === 'function') window.lojaPaymentUI();
    const cmEl = $('#lojaCreditMode');
    if (cmEl && st.creditMode) {
      cmEl.value = st.creditMode;
      if (typeof window.lojaCreditUI === 'function') window.lojaCreditUI();
      const instEl = $('#lojaInstallments');
      if (instEl && st.installments) instEl.value = st.installments;
    }
  }
}

function storeOpenProfileFromCart() {
  document.querySelector('#confirmDeliveryForecastModal')?.remove();
  closeCart();
  lojaPerfil();
}

function storeBuildForecastBannerHtml({ forecast = null, loading = false, visitor = false, selectedBairro = '' } = {}) {
  const pickupMeta = storeGetPickupMeta();
  if (visitor && !String(selectedBairro || '').trim()) {
    return `
      <div class="store-forecast-banner store-forecast-banner--failopen">
        <div class="store-forecast-rule">ℹ️ Selecione o seu bairro acima para consultar a previsão real de entrega.</div>
      </div>
    `;
  }
  if (loading) {
    return `<div class="store-forecast-banner store-forecast-banner--loading">⏳ Consultando previsão real de entrega para o seu bairro...</div>`;
  }
  if (forecast && forecast.covered === true) {
    return `
      <div class="store-forecast-banner">
        <div class="store-forecast-date">📅 <strong>Data prevista:</strong> <span>${esc(forecast.label || '')}</span></div>
        ${forecast.detalhe ? `<div class="store-forecast-rule">${esc(forecast.detalhe)}</div>` : ''}
      </div>
    `;
  }
  if (forecast && forecast.covered === false) {
    return `
      <div class="store-forecast-banner store-forecast-banner--muted">
        <div class="store-forecast-date">📅 <strong>Data de entrega a confirmar com nossa equipe</strong></div>
        ${pickupMeta.enabled ? `<div class="store-forecast-rule">Se preferir, você também pode optar por <button type="button" class="store-inline-link-btn" onclick="storeSetDeliveryMode('RETIRADA')">Retirar na loja física</button>.</div>` : ''}
      </div>
    `;
  }
  return `
    <div class="store-forecast-banner store-forecast-banner--failopen">
      <div class="store-forecast-rule">ℹ️ A data exata de entrega será confirmada automaticamente ao finalizar o pedido.</div>
    </div>
  `;
}

function storeBuildCartModeDetailsHtml({ mode, profile = null, forecast = null, loading = false, visitor = false, bairros = null, selectedBairro = '' } = {}) {
  const pickupMeta = storeGetPickupMeta();
  if (mode === 'RETIRADA' && pickupMeta.enabled) {
    return `
      <div class="store-pickup-card">
        <div class="store-pickup-title">🏪 Retirada na Loja Física</div>
        <div class="store-pickup-row">
          <strong>Dias e horários para retirada:</strong>
          <span>${esc(pickupMeta.hours_text)}</span>
        </div>
        <div class="store-pickup-row">
          <strong>Orientação:</strong>
          <span>${esc(pickupMeta.address_note)}</span>
        </div>
        ${storeBuildHolidayAlertHtml()}
      </div>
    `;
  }

  if (visitor) {
    const list = Array.isArray(bairros) && bairros.length ? bairros : (window._roleCityBairros || DEFAULT_GV_BAIRROS_ROLE);
    const cleanBairro = String(selectedBairro || '').trim();
    const optionsList = (cleanBairro && !list.some(b => String(b).trim().toLowerCase() === cleanBairro.toLowerCase()))
      ? [cleanBairro, ...list]
      : list;
    const forecastHtml = storeBuildForecastBannerHtml({ forecast, loading, visitor: true, selectedBairro: cleanBairro });
    return `
      <div class="store-location-box store-visitor-bairro-box">
        <div class="store-location-header">
          <strong>📍 Previsão de Entrega por Bairro</strong>
        </div>
        <div class="field" style="margin-top:8px">
          <label for="visitorCartBairroSelect">Bairro (Governador Valadares - MG)</label>
          <select id="visitorCartBairroSelect" onchange="window.onVisitorCartBairroChange && window.onVisitorCartBairroChange(this.value)">
            <option value="" ${!cleanBairro ? 'selected' : ''}>Selecione o seu bairro...</option>
            ${optionsList.map(b => `<option value="${esc(b)}" ${cleanBairro && String(b).trim().toLowerCase() === cleanBairro.toLowerCase() ? 'selected' : ''}>${esc(b)}</option>`).join('')}
          </select>
        </div>
        <div class="store-location-line muted" style="font-size:13px;margin-top:6px">
          Você informará o endereço completo ao entrar ou cadastrar sua conta.
        </div>
      </div>
      <div id="visitorCartForecastSlot">${forecastHtml}</div>
    `;
  }

  const addrHtml = profile ? `
    <div class="store-location-line"><strong>Endereço:</strong> ${esc(profile.endereco || 'Endereço não cadastrado')}</div>
    <div class="store-location-line"><strong>Bairro:</strong> ${esc(profile.bairro || 'Não informado')} · ${esc(profile.cidade || 'Governador Valadares')} - ${esc(profile.estado || 'MG')}</div>
  ` : `<div class="store-location-line muted">Consultando endereço cadastrado...</div>`;

  const forecastHtml = storeBuildForecastBannerHtml({ forecast, loading, visitor: false });

  return `
    <div class="store-location-box">
      <div class="store-location-header">
        <strong>📍 Conferência de Localização e Endereço</strong>
        <button type="button" class="btn store-change-address-btn" onclick="storeOpenProfileFromCart()">Alterar endereço</button>
      </div>
      ${addrHtml}
    </div>
    ${forecastHtml}
  `;
}

async function onVisitorCartBairroChange(rawBairro) {
  const bairro = String(rawBairro || '').trim();
  setVisitorSelectedBairro(bairro);
  if (window._storeCartForecastAbort) {
    window._storeCartForecastAbort.abort();
    window._storeCartForecastAbort = null;
  }
  const slot = $('#visitorCartForecastSlot');
  if (!bairro) {
    window._storeCartForecastState = null;
    if (slot) slot.innerHTML = storeBuildForecastBannerHtml({ visitor: true, selectedBairro: '' });
    return;
  }
  if (slot) slot.innerHTML = storeBuildForecastBannerHtml({ visitor: true, selectedBairro: bairro, loading: true });
  const ctrl = new AbortController();
  window._storeCartForecastAbort = ctrl;
  const forecast = await fetchStoreDeliveryForecast(bairro, { signal: ctrl.signal });
  if (window._storeCartForecastAbort === ctrl) window._storeCartForecastAbort = null;
  if (ctrl.signal.aborted) return;
  window._storeCartForecastState = { bairro, forecast };
  const liveSlot = $('#visitorCartForecastSlot');
  if (liveSlot && window._storeDeliveryMode === 'ENTREGA') {
    liveSlot.innerHTML = storeBuildForecastBannerHtml({ visitor: true, selectedBairro: bairro, forecast, loading: false });
  }
}
window.onVisitorCartBairroChange = onVisitorCartBairroChange;

async function storeRefreshCartDeliveryInfo() {
  if (window._storeCartForecastAbort) {
    window._storeCartForecastAbort.abort();
    window._storeCartForecastAbort = null;
  }
  const ctrl = new AbortController();
  window._storeCartForecastAbort = ctrl;

  if (isStoreVisitor()) {
    const bairros = await loadCityBairrosForRole();
    if (ctrl.signal.aborted) return;
    const selectedBairro = getVisitorSelectedBairro();
    const selectEl = $('#visitorCartBairroSelect');
    if (selectEl) {
      const optionsList = (selectedBairro && !bairros.some(b => String(b).trim().toLowerCase() === selectedBairro.toLowerCase()))
        ? [selectedBairro, ...bairros]
        : bairros;
      selectEl.innerHTML = `<option value="" ${!selectedBairro ? 'selected' : ''}>Selecione o seu bairro...</option>${optionsList.map(b => `<option value="${esc(b)}" ${selectedBairro && String(b).trim().toLowerCase() === selectedBairro.toLowerCase() ? 'selected' : ''}>${esc(b)}</option>`).join('')}`;
    }
    const slot = $('#visitorCartForecastSlot');
    if (!selectedBairro) {
      if (slot) slot.innerHTML = storeBuildForecastBannerHtml({ visitor: true, selectedBairro: '' });
      return;
    }
    const cachedMatch = window._storeCartForecastState && window._storeCartForecastState.bairro === selectedBairro
      ? window._storeCartForecastState.forecast
      : null;
    if (slot) {
      slot.innerHTML = storeBuildForecastBannerHtml({ visitor: true, selectedBairro, forecast: cachedMatch, loading: !cachedMatch });
    }
    const forecast = await fetchStoreDeliveryForecast(selectedBairro, { signal: ctrl.signal });
    if (window._storeCartForecastAbort === ctrl) window._storeCartForecastAbort = null;
    if (ctrl.signal.aborted) return;
    window._storeCartForecastState = { bairro: selectedBairro, forecast };
    const liveSlot = $('#visitorCartForecastSlot');
    if (liveSlot && window._storeDeliveryMode === 'ENTREGA') {
      liveSlot.innerHTML = storeBuildForecastBannerHtml({ visitor: true, selectedBairro, forecast, loading: false });
    }
    return;
  }

  const profile = await fetchStoreProfile(false);
  if (ctrl.signal.aborted) return;

  const bairro = profile?.bairro || '';
  const detailsBeforeForecast = $('#storeCartModeDetails');
  if (detailsBeforeForecast && window._storeDeliveryMode === 'ENTREGA') {
    const cachedMatch = window._storeCartForecastState && window._storeCartForecastState.bairro === bairro
      ? window._storeCartForecastState.forecast
      : null;
    detailsBeforeForecast.innerHTML = storeBuildCartModeDetailsHtml({
      mode: 'ENTREGA',
      profile,
      forecast: cachedMatch,
      loading: !cachedMatch
    });
  }

  const forecast = await fetchStoreDeliveryForecast(bairro, { signal: ctrl.signal });
  if (window._storeCartForecastAbort === ctrl) window._storeCartForecastAbort = null;
  if (ctrl.signal.aborted) return;

  window._storeCartForecastState = { bairro, forecast };
  const detailsEl = $('#storeCartModeDetails');
  if (detailsEl && window._storeDeliveryMode === 'ENTREGA') {
    detailsEl.innerHTML = storeBuildCartModeDetailsHtml({
      mode: 'ENTREGA',
      profile,
      forecast,
      loading: false
    });
  }
}

function storeSetDeliveryMode(nextMode) {
  const pickupMeta = storeGetPickupMeta();
  const targetMode = (nextMode === 'RETIRADA' && pickupMeta.enabled) ? 'RETIRADA' : 'ENTREGA';
  window._storeDeliveryMode = targetMode;
  window.lojaDeliveryMode = targetMode;
  window._storeCartInlineAlert = '';
  const alertEl = $('#storeCartInlineAlert');
  if (alertEl) alertEl.remove();

  document.querySelectorAll('.store-delivery-mode-card').forEach(el => {
    el.classList.toggle('active', el.dataset.mode === targetMode);
  });

  const detailsEl = $('#storeCartModeDetails');
  if (!detailsEl) return;
  if (targetMode === 'RETIRADA') {
    if (window._storeCartForecastAbort) {
      window._storeCartForecastAbort.abort();
      window._storeCartForecastAbort = null;
    }
    detailsEl.innerHTML = storeBuildCartModeDetailsHtml({ mode: 'RETIRADA' });
  } else if (isStoreVisitor()) {
    const selectedBairro = getVisitorSelectedBairro();
    const cachedForecast = (selectedBairro && window._storeCartForecastState?.bairro === selectedBairro)
      ? window._storeCartForecastState.forecast
      : null;
    detailsEl.innerHTML = storeBuildCartModeDetailsHtml({
      mode: 'ENTREGA',
      visitor: true,
      bairros: window._roleCityBairros || DEFAULT_GV_BAIRROS_ROLE,
      selectedBairro,
      forecast: cachedForecast,
      loading: Boolean(selectedBairro) && !cachedForecast
    });
    storeRefreshCartDeliveryInfo();
  } else {
    const profile = window._storeProfileCache || null;
    const cachedForecast = (profile && window._storeCartForecastState?.bairro === (profile.bairro || ''))
      ? window._storeCartForecastState.forecast
      : null;
    detailsEl.innerHTML = storeBuildCartModeDetailsHtml({
      mode: 'ENTREGA',
      profile,
      forecast: cachedForecast,
      loading: !cachedForecast
    });
    storeRefreshCartDeliveryInfo();
  }
}

function openCart() {
  if (document.querySelector('#cartDrawer .cart-drawer')) {
    storeCapturePaymentState();
  }
  const rows = Object.entries(window.lojaCart || {}).filter(([, q]) => q > 0).map(([id, q]) => { const p = window.lojaProducts.find(x => x.id === id); if (!p) return ''; const price = priceForLine(p, q); const tName = esc(p.tabela_preco_nome || p.tabela_nome || 'Oferta'); const hasMin = p.preco_tabela != null && Number(p.quantidade_minima) > 1; return `<div class="cart-row"><div class="cart-product-info"><strong>${esc(p.nome)}</strong><small>${money(price)} por unidade</small>${hasMin && q < Number(p.quantidade_minima) ? `<button type="button" class="btn" style="margin-top:4px;padding:2px 8px;font-size:11px;font-weight:750;background:#fff7ed;color:var(--xv-orange,#fd5e02);border:1px solid #fdba74" onclick="setLojaCartQty('${id}',${Number(p.quantidade_minima)})">🏷️ ${tName}: ${money(p.preco_tabela)} (mín. ${p.quantidade_minima} un.) · Aplicar ${p.quantidade_minima} un.</button>` : (hasMin ? `<small style="color:#16a34a;font-weight:750;display:block">✓ ${tName} aplicado (${money(price)}/un)</small>` : '')}<div class="cart-qty-controls"><button type="button" aria-label="Diminuir quantidade" onclick="changeCartQty('${id}',-1)">−</button><span>${q}</span><button type="button" aria-label="Aumentar quantidade" onclick="changeCartQty('${id}',1)">＋</button></div></div><div class="cart-line-total"><strong>${money(q * price)}</strong><button class="btn cart-remove" onclick="removeFromCart('${id}')">Remover</button></div></div>` }).join('');
  const total = Object.entries(window.lojaCart || {}).reduce((s, [id, q]) => { const p = window.lojaProducts.find(x => x.id === id); return s + (p ? Number(q) * priceForLine(p, q) : 0) }, 0);
  modalStoreCart(rows, total);
}

function modalStoreCart(rows, total) {
  const d = $('#cartDrawer');
  const minVal = Number(window.storeCfg?.['store.min_order_value'] || 0);
  const isBelowMin = minVal > 0 && total < minVal;
  const minWarnHtml = isBelowMin ? `
    <div style="background:#451a03;border:1px solid #f97316;border-radius:8px;padding:10px 12px;margin-top:10px;font-size:12px;color:#ffedd5;line-height:1.4">
      ⚠️ <strong>A compra mínima é de ${money(minVal)}.</strong><br>Adicione mais <strong>${money(minVal - total)}</strong> para liberar a finalização.
    </div>
  ` : '';

  const pickupMeta = storeGetPickupMeta();
  if (!pickupMeta.enabled || window._storeDeliveryMode !== 'RETIRADA') {
    window._storeDeliveryMode = 'ENTREGA';
  }
  window.lojaDeliveryMode = window._storeDeliveryMode;
  const mode = window._storeDeliveryMode;
  const visitorMode = isStoreVisitor();
  const alertHtml = window._storeCartInlineAlert
    ? `<div id="storeCartInlineAlert" class="store-holiday-alert" role="alert" style="margin-top:10px">${esc(window._storeCartInlineAlert)}</div>`
    : '';

  const modeSelectorHtml = rows ? (pickupMeta.enabled ? `
    <div class="store-delivery-mode-grid" role="radiogroup" aria-label="Modalidade de recebimento">
      <button type="button" class="store-delivery-mode-card ${mode === 'ENTREGA' ? 'active' : ''}" data-mode="ENTREGA" onclick="storeSetDeliveryMode('ENTREGA')">
        <span class="store-mode-icon">🚚</span>
        <span class="store-mode-text">
          <strong>Entrega no meu endereço</strong>
          <small>${visitorMode ? 'Informe seu bairro para ver a previsão' : 'Receba no endereço cadastrado'}</small>
        </span>
      </button>
      <button type="button" class="store-delivery-mode-card ${mode === 'RETIRADA' ? 'active' : ''}" data-mode="RETIRADA" onclick="storeSetDeliveryMode('RETIRADA')">
        <span class="store-mode-icon">🏪</span>
        <span class="store-mode-text">
          <strong>Retirar na loja física</strong>
          <small>Retire no balcão da loja</small>
        </span>
      </button>
    </div>
  ` : '') : '';

  const visitorBairro = visitorMode ? getVisitorSelectedBairro() : '';
  const initialModeDetails = rows ? (visitorMode
    ? storeBuildCartModeDetailsHtml({
      mode,
      visitor: true,
      bairros: window._roleCityBairros || DEFAULT_GV_BAIRROS_ROLE,
      selectedBairro: visitorBairro,
      forecast: (mode === 'ENTREGA' && visitorBairro && window._storeCartForecastState?.bairro === visitorBairro)
        ? window._storeCartForecastState.forecast
        : null,
      loading: mode === 'ENTREGA' && Boolean(visitorBairro) && !(window._storeCartForecastState?.bairro === visitorBairro)
    })
    : storeBuildCartModeDetailsHtml({
      mode,
      profile: window._storeProfileCache || null,
      forecast: (mode === 'ENTREGA' && window._storeProfileCache && window._storeCartForecastState?.bairro === (window._storeProfileCache.bairro || ''))
        ? window._storeCartForecastState.forecast
        : null,
      loading: mode === 'ENTREGA' && !(window._storeProfileCache && window._storeCartForecastState?.bairro === (window._storeProfileCache.bairro || ''))
    })) : '';

  d.innerHTML = `<div class="cart-overlay" onclick="if(event.target===this)closeCart()"><aside class="cart-drawer"><div class="panel-title"><h2>Seu carrinho</h2><button type="button" class="btn" aria-label="Fechar carrinho" onclick="closeCart()">×</button></div>${rows || '<div class="empty-state">Seu carrinho está vazio.</div>'}<div class="cart-total"><span>Total</span><strong>${money(total)}</strong></div>${minWarnHtml}${alertHtml}${modeSelectorHtml}${rows ? `<div id="storeCartModeDetails">${initialModeDetails}</div><div class="field" style="margin-top:12px"><label>Forma de pagamento</label><select id="lojaPayment" onchange="window.lojaPaymentUI&&window.lojaPaymentUI()"><option value="" disabled selected>Selecionar</option><option value="DINHEIRO">Dinheiro</option><option value="DEBITO">Cartão de débito</option><option value="CREDITO">Cartão de crédito</option><option value="PIX">PIX</option></select></div><div id="lojaPaymentCard"></div>` : ''}<button class="btn primary" style="width:100%;margin-top:12px;${isBelowMin ? 'opacity:0.8;background:#ea580c;' : ''}" onclick="submitLoja()" ${rows ? '' : 'disabled'}>Finalizar pedido</button></aside></div>`;

  if (rows) {
    storeRestorePaymentState();
    if (mode === 'ENTREGA') {
      storeRefreshCartDeliveryInfo();
    }
  }
}

function closeCart() {
  if (window._storeCartForecastAbort) {
    window._storeCartForecastAbort.abort();
    window._storeCartForecastAbort = null;
  }
  window._storeCartInlineAlert = '';
  const d = $('#cartDrawer');
  if (d) d.innerHTML = '';
}
function changeCartQty(id, delta) { const current = Number(window.lojaCart?.[id] || 0); if (!current) return; window.lojaCart[id] = Math.max(1, Math.min(99999, current + delta)); updateCartCount(); openCart() }
async function storeRepeatOrder(orderId) { try { const detail = await api('/api/orders/' + orderId + '/detail'); const currentProducts = []; let page = 1, total = Infinity; while (currentProducts.length < total) { const products = await api('/api/products?cliente_id=' + encodeURIComponent(window.lojaClientId) + '&limit=100&page=' + page); currentProducts.push(...(products.items || [])); total = Number(products.total || 0); if (!products.items?.length) break; page++ } const availability = await api('/api/store/availability?ids=' + encodeURIComponent(detail.items.map(i => i.produto_id).join(','))); window.lojaAvailability = new Map((availability.items || []).map(x => [x.produto_id, x])); window.lojaProducts = currentProducts; const active = new Map(currentProducts.map(p => [p.id, p])); const valid = [], missing = []; for (const i of detail.items) { const product = active.get(i.produto_id), a = window.lojaAvailability.get(i.produto_id), available = product && a && !Number(a.esgotado) ? Math.max(0, Number(a.quantidade_disponivel) || 0) : 0; if (!product || available <= 0) { missing.push(`${i.produto_nome}: indisponível/esgotado`); continue } const q = Math.min(Number(i.quantidade), available); valid.push({ ...i, quantidade_repetir: q }); if (q < Number(i.quantidade)) missing.push(`${i.produto_nome}: solicitado ${i.quantidade}, disponível ${q}`) } if (missing.length) { if (!valid.length || !confirm(`Alguns itens não estão disponíveis na quantidade original:\n\n${missing.join('\n')}\n\nDeseja repetir apenas os itens disponíveis, respeitando o estoque atual?`)) return } if (!valid.length) return alert('Nenhum item deste pedido está disponível no momento.'); const merge = Object.values(window.lojaCart || {}).some(q => Number(q) > 0) ? confirm('Deseja mesclar os itens deste pedido com o carrinho atual?\n\nOK = mesclar\nCancelar = substituir o carrinho atual') : false; if (!merge) window.lojaCart = {}; for (const i of valid) { const q = Number(i.quantidade_repetir); if (Number.isInteger(q) && q > 0) window.lojaCart[i.produto_id] = Math.min(99999, Number(window.lojaCart[i.produto_id] || 0) + q) } updateCartCount(); lojaCatalogo(); openCart() } catch (e) { alert(e.message) } }
function removeFromCart(id) { delete window.lojaCart[id]; updateCartCount(); openCart() }
window.lojaPaymentUI = function () { const f = $('#lojaPayment')?.value, c = $('#lojaPaymentCard'); if (!c) return; if (f === 'CREDITO') { c.innerHTML = '<div class="field" style="margin-top:10px"><label>Modalidade Crédito</label><select id="lojaCreditMode" onchange="window.lojaCreditUI&&window.lojaCreditUI()"><option value="A_VISTA">À vista</option><option value="PARCELADO">Parcelado</option></select></div><div id="lojaParcelas"></div>'; } else { c.innerHTML = ''; } storeCapturePaymentState(); };
window.lojaCreditUI = function () { const x = $('#lojaParcelas'); if (!x) return; x.innerHTML = $('#lojaCreditMode').value === 'PARCELADO' ? '<div class="field" style="margin-top:10px"><label>Parcelas</label><select id="lojaInstallments" onchange="storeCapturePaymentState()">' + Array.from({ length: 11 }, (_, i) => `<option value="${i + 2}">${i + 2}x</option>`).join('') + '</select></div>' : ''; storeCapturePaymentState(); };

async function submitLoja() {
  const itens = Object.entries(window.lojaCart || {}).filter(([, q]) => q > 0).map(([produto_id, quantidade]) => ({ produto_id, quantidade }));
  if (!itens.length) return toastRole('Seu carrinho está vazio.', true);

  const total = Object.entries(window.lojaCart || {}).reduce((s, [id, q]) => {
    const p = window.lojaProducts?.find(x => x.id === id);
    return s + (p ? Number(q) * priceForLine(p, q) : 0);
  }, 0);

  const minVal = Number(window.storeCfg?.['store.min_order_value'] || 0);
  if (minVal > 0 && total < minVal) {
    showMinOrderToast(minVal);
    return;
  }

  const payState = storeCapturePaymentState();
  const forma = $('#lojaPayment')?.value || payState.forma;
  if (!forma) return toastRole('Selecione uma forma de pagamento.', true);

  const pickupMeta = storeGetPickupMeta();
  const mode = (window._storeDeliveryMode === 'RETIRADA' && pickupMeta.enabled) ? 'RETIRADA' : 'ENTREGA';
  window._storeDeliveryMode = mode;
  window.lojaDeliveryMode = mode;

  if (isStoreVisitor()) {
    saveVisitorCartToStorage();
    const selectedVisitorBairro = String($('#visitorCartBairroSelect')?.value || getVisitorSelectedBairro() || '').trim();
    if (selectedVisitorBairro) setVisitorSelectedBairro(selectedVisitorBairro);
    const cardModality = $('#lojaCreditMode')?.value || payState.creditMode || 'A_VISTA';
    const installments = $('#lojaInstallments')?.value || payState.installments || '2';
    const trocoFor = $('#lojaTrocoFor')?.value || payState.trocoFor || null;
    window._storePendingIntent = {
      type: 'checkout',
      deliveryMode: mode,
      bairro: selectedVisitorBairro,
      paymentMethod: forma,
      cardModality,
      installments,
      trocoFor
    };
    closeCart();
    return openStoreAuthScreen('register', 'Crie sua conta ou faça login para concluir seu pedido.');
  }

  let perfilCliente = null;
  let forecast = null;

  if (mode === 'ENTREGA') {
    perfilCliente = await fetchStoreProfile(true);
    const bairroCliente = perfilCliente?.bairro || '';
    forecast = await fetchStoreDeliveryForecast(bairroCliente);
    if (forecast) {
      window._storeCartForecastState = { bairro: bairroCliente, forecast };
    }
  }

  const bairroCliente = perfilCliente?.bairro || '';
  const postAuthNoticeHtml = window._storePostAuthCartNoticeHtml || '';

  document.querySelector('#confirmDeliveryForecastModal')?.remove();
  const dlg = document.createElement('div');
  dlg.id = 'confirmDeliveryForecastModal';
  dlg.style = 'position:fixed;inset:0;background:rgba(0,0,0,0.75);display:grid;place-items:center;z-index:10001;padding:14px;';

  if (mode === 'RETIRADA') {
    dlg.innerHTML = `
      <div class="panel" style="max-width:480px;width:100%;border-radius:14px;box-shadow:0 20px 50px rgba(0,0,0,0.18);border:1px solid #e2e8f0;background:#ffffff;color:#0f172a">
        <div style="font-size:36px;margin-bottom:8px;text-align:center">🏪📅</div>
        <h3 style="margin:0 0 8px;font-size:20px;text-align:center;color:#061a4f;font-weight:800">Confirmar Retirada na Loja Física</h3>
        ${postAuthNoticeHtml}
        <div class="store-pickup-card" style="margin:14px 0">
          <div class="store-pickup-title">🏪 Reserva no Balcão da Loja</div>
          <div class="store-pickup-row">
            <strong>Horários para retirada:</strong>
            <span>${esc(pickupMeta.hours_text)}</span>
          </div>
          <div class="store-pickup-row">
            <strong>Orientação:</strong>
            <span>${esc(pickupMeta.address_note)}</span>
          </div>
          ${storeBuildHolidayAlertHtml()}
        </div>
        <p style="font-size:15px;color:#1e293b;line-height:1.45;margin-bottom:16px;text-align:center">
          Seu pedido será reservado para retirada no balcão da loja física dentro dos horários exibidos acima. Deseja confirmar?
        </p>
        <div style="display:flex;gap:10px;justify-content:flex-end">
          <button class="btn" type="button" style="background:#f1f5f9;border:1px solid #cbd5e1;color:#0f172a;font-weight:700" onclick="document.querySelector('#confirmDeliveryForecastModal')?.remove()">Revisar</button>
          <button class="btn primary" type="button" id="btnFinalConfirmOrder" style="background:#f97316;border-color:#f97316;font-weight:700">Confirmar e Finalizar</button>
        </div>
      </div>
    `;
  } else {
    let forecastSectionHtml = '';
    if (forecast && forecast.covered === true) {
      forecastSectionHtml = `
        <div style="font-size:15px;color:#061a4f;font-weight:700">Data Prevista de Entrega:</div>
        <div style="font-size:19px;font-weight:800;color:#047857;margin-top:4px">📅 ${esc(forecast.label || '')}</div>
        ${forecast.detalhe ? `<div style="font-size:15px;color:#1e293b;margin-top:4px;line-height:1.4">${esc(forecast.detalhe)}</div>` : ''}
      `;
    } else if (forecast && forecast.covered === false) {
      forecastSectionHtml = `
        <div style="font-size:15px;color:#061a4f;font-weight:700">Previsão de Entrega:</div>
        <div style="font-size:17px;font-weight:800;color:#b45309;margin-top:4px">📅 Data de entrega a confirmar com nossa equipe</div>
        ${pickupMeta.enabled ? `<div style="font-size:15px;color:#1e293b;margin-top:4px">Se preferir, você pode fechar e escolher <strong>Retirar na loja física</strong> no carrinho.</div>` : ''}
      `;
    } else {
      forecastSectionHtml = `
        <div style="font-size:15px;color:#061a4f;font-weight:700">Previsão de Entrega:</div>
        <div style="font-size:15px;font-weight:600;color:#1e293b;margin-top:4px;line-height:1.4">ℹ️ A data exata de entrega será confirmada automaticamente ao finalizar o pedido.</div>
      `;
    }

    dlg.innerHTML = `
      <div class="panel" style="max-width:480px;width:100%;border-radius:14px;box-shadow:0 20px 50px rgba(0,0,0,0.18);border:1px solid #e2e8f0;background:#ffffff;color:#0f172a">
        <div style="font-size:36px;margin-bottom:8px;text-align:center">🚚📅</div>
        <h3 style="margin:0 0 8px;font-size:20px;text-align:center;color:#061a4f;font-weight:800">Conferência e Previsão de Entrega</h3>
        ${postAuthNoticeHtml}
        <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:14px;margin:14px 0;border-left:4px solid #f97316">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
            <div style="font-size:15px;color:#061a4f;font-weight:700">Endereço de Entrega:</div>
            <button type="button" class="btn store-change-address-btn" onclick="storeOpenProfileFromCart()">Alterar endereço</button>
          </div>
          <div style="font-size:16px;font-weight:700;color:#0f172a;margin-top:4px">${esc(perfilCliente?.endereco || 'Endereço cadastrado')}</div>
          <div style="font-size:15px;color:#c2410c;font-weight:700;margin-top:3px">📍 Bairro: ${esc(bairroCliente || 'Não especificado')}</div>
          <hr style="border:none;border-top:1px solid #e2e8f0;margin:12px 0">
          ${forecastSectionHtml}
        </div>
        <p style="font-size:15px;color:#1e293b;line-height:1.45;margin-bottom:16px;text-align:center">
          Confira seu endereço e a data prevista acima antes de finalizar o pedido. Deseja confirmar?
        </p>
        <div style="display:flex;gap:10px;justify-content:flex-end">
          <button class="btn" type="button" style="background:#f1f5f9;border:1px solid #cbd5e1;color:#0f172a;font-weight:700" onclick="document.querySelector('#confirmDeliveryForecastModal')?.remove()">Revisar</button>
          <button class="btn primary" type="button" id="btnFinalConfirmOrder" style="background:#f97316;border-color:#f97316;font-weight:700">Confirmar e Finalizar</button>
        </div>
      </div>
    `;
  }
  document.body.appendChild(dlg);

  $('#btnFinalConfirmOrder').onclick = async () => {
    const btn = $('#btnFinalConfirmOrder');
    if (!btn || btn.disabled) return;
    const origText = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'Finalizando...';

    try {
      const payload = {
        cliente_id: window.lojaClientId,
        itens,
        origem: 'WEB',
        forma_pagamento: forma,
        modalidade_entrega: mode
      };
      if (mode === 'ENTREGA') {
        payload.expected_previsao_data = forecast?.data_prevista || null;
      }
      if (forma === 'CREDITO') {
        payload.cartao_modalidade = $('#lojaCreditMode')?.value || payState.creditMode || 'A_VISTA';
        if (payload.cartao_modalidade === 'PARCELADO') {
          payload.parcelas = Number($('#lojaInstallments')?.value || payState.installments || 2);
        } else {
          payload.parcelas = 1;
        }
      }

      const idempotencyKey = `WEB-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
      const res = await storePostOrder(payload, idempotencyKey);

      window.lojaCart = {};
      window._storePaymentState = { forma: '', creditMode: 'A_VISTA', installments: '2' };
      window._storePostAuthCartNoticeHtml = '';
      dlg.remove();
      closeCart();
      updateCartCount();
      Realtime.emit('orders_changed');
      Realtime.emit('stock_changed');

      const orderNum = res?.item?.numero || '';
      const forecastChanged = Boolean(res?.forecast_changed || res?.item?.forecast_changed);
      const officialLabel = res?.previsao_entrega_label || res?.item?.previsao_entrega_label || '';

      if (mode === 'RETIRADA') {
        toastRole(`✓ Pedido ${orderNum} reservado para retirada na loja física!`);
      } else if (forecastChanged && officialLabel) {
        toastRole(`✓ Pedido ${orderNum} registrado! Nova data oficial agendada: ${officialLabel}.`);
        const storeMain = $('#storeMain');
        if (storeMain) {
          document.querySelector('#storeOrderConfirmNotice')?.remove();
          const notice = document.createElement('div');
          notice.id = 'storeOrderConfirmNotice';
          notice.className = 'store-forecast-banner';
          notice.style.margin = '12px auto';
          notice.style.maxWidth = '960px';
          notice.innerHTML = `<div style="display:flex;justify-content:space-between;align-items:center;gap:10px"><div><strong>✓ Pedido ${esc(orderNum)} confirmado!</strong> Devido ao horário limite de corte, a nova data oficial de entrega agendada é <strong>${esc(officialLabel)}</strong>.</div><button type="button" class="btn" onclick="this.closest('#storeOrderConfirmNotice')?.remove()">×</button></div>`;
          storeMain.prepend(notice);
        }
      } else if (officialLabel) {
        toastRole(`✓ Pedido ${orderNum} registrado com sucesso! Previsão: ${officialLabel}.`);
      } else {
        toastRole(`✓ Pedido ${orderNum} registrado com sucesso!`);
      }
    } catch (e) {
      if (e?.status === 400 && e?.code === 'PICKUP_DISABLED') {
        dlg.remove();
        try {
          const sc = await api('/api/store-config');
          storeApplyConfigResponse(sc);
        } catch (_) {
          if (window.storeCfgMeta?.pickup) window.storeCfgMeta.pickup.enabled = false;
        }
        window._storeDeliveryMode = 'ENTREGA';
        window._storeCartInlineAlert = 'A retirada na loja física foi desativada no momento. Seu carrinho foi mantido intacto e alternado para Entrega no endereço.';
        openCart();
        toastRole('Retirada na loja indisponível no momento. Conclua via Entrega.', true);
        return;
      }
      toastRole(e?.message || 'Não foi possível finalizar o pedido.', true);
    } finally {
      if (btn && document.body.contains(btn)) {
        btn.disabled = false;
        btn.textContent = origText;
      }
    }
  };
}
async function driver() {
  let r, o;
  try {
    [r, o] = await Promise.all([api('/api/logistics/routes'), api('/api/orders')]);
    await offlinePut('kv', 'driverRoutes', r.items || []);
    await offlinePut('kv', 'driverOrders', o.items || []);
  } catch (e) {
    const cr = await offlineGet('kv', 'driverRoutes');
    const co = await offlineGet('kv', 'driverOrders');
    if (!cr || !co) throw e;
    r = { items: cr, offline: true };
    o = { items: co, offline: true };
  }
  const byId = new Map(o.items.map(x => [x.id, x])); const activeRoutes = r.items.filter(route => route.status !== 'CONCLUIDA'); const stops = activeRoutes.flatMap(route => { let ids = []; try { ids = JSON.parse(route.sequencia_json || '[]') } catch { }; return ids.map((id, i) => ({ id, order: byId.get(id), route, i })) }).filter(x => x.order && x.order.status !== 'CONCLUIDO'); const routeNames = new Map(activeRoutes.map(x => [x.id, x])); document.body.innerHTML = `<div class="mobile-shell mobile-dark"><div class="mobile-content">${mobileHeader('Fila do dia', `${esc(me.nome)} · Logística interna`, '/assets/institucional/01_Logo_Xiquim_Vargas_HD.png', true)}<div class="mobile-nav driver-top-nav" style="margin-top:15px"><button class="btn primary" onclick="driver()">↻ Atualizar fila</button><button class="btn" onclick="driverCompletedRoutes()">✓ Rotas concluídas</button><button class="btn driver-logout-btn" onclick="logout()">Sair</button></div><div class="mobile-card" style="margin-bottom:12px"><div class="route-status">Operação de entrega</div><h2 style="margin:5px 0">${stops.length} parada(s) na fila</h2><div class="muted">A sequência foi definida pela Torre de Controle. Abra o mapa, entregue e conclua.</div></div>${stops.length ? stops.map((s, idx) => { const address = s.order.endereco || s.order.cliente_endereco || 'Endereço não informado'; const route = routeNames.get(s.route.id); const phone = s.order.cliente_telefone || s.order.telefone || ''; const cleanPhone = String(phone).replace(/\D/g, ''); const waUrl = cleanPhone.length >= 10 ? `https://wa.me/55${cleanPhone}?text=${encodeURIComponent('Olá ' + s.order.cliente_nome + ', sou o motorista responsável pela entrega do seu pedido ' + s.order.numero + '.')}` : ''; return `<article class="route-card"><div class="route-row"><div class="route-number">${idx + 1}</div><div style="flex:1"><div class="route-status">${esc(route?.nome || 'Rota')} · Parada ${idx + 1}</div><h3 style="margin:4px 0;color:#14203a">${esc(s.order.cliente_nome)}</h3><div style="color:#000000 !important;font-size:16px;font-weight:700;line-height:1.35;margin:3px 0">${esc(address)}</div><div class="muted" style="margin-top:5px">Pedido ${esc(s.order.numero)} · ${money(s.order.total)}</div></div></div><div class="route-contact">${cleanPhone ? `<a class="btn" style="background:#25D366;color:#fff;border-color:#25D366;text-align:center" target="_blank" href="${waUrl}">💬 WhatsApp</a><a class="btn" style="background:#0284c7;color:#fff;border-color:#0284c7;text-align:center" href="tel:${cleanPhone}">📞 Ligar (${esc(phone)})</a>` : `<span class="badge driver-no-phone-badge">Sem telefone cadastrado</span>`}</div><div class="route-actions"><a class="btn" target="_blank" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}">⌖ Maps</a><label class="btn">📷 Canhoto<input type="file" accept="image/png,image/jpeg" capture="environment" hidden onchange="uploadProof('${s.id}',this)"></label><button class="btn danger" onclick="openFailStopModal('${s.id}','${esc(s.order.numero)}','${esc(s.order.cliente_nome)}')">✕ Não concluída</button><button class="btn good" onclick="completeDriver('${s.id}')">✓ Concluído</button></div></article>` }).join('') : '<div class="mobile-card empty-state">Nenhuma parada pendente. As rotas concluídas ficam disponíveis em <strong>Rotas concluídas</strong>.</div>'}</div></div>`
}
async function driverCompletedRoutes() { try { const x = await api('/api/logistics/completed-routes'); const groups = x.groups || []; document.body.innerHTML = `<div class="mobile-shell mobile-dark"><div class="mobile-content">${mobileHeader('Rotas concluídas', `${esc(me.nome)} · Histórico de entregas`, '/assets/institucional/01_Logo_Xiquim_Vargas_HD.png', true)}<div class="mobile-nav driver-top-nav" style="margin-top:15px"><button class="btn" onclick="driver()">← Fila do dia</button><button class="btn primary" onclick="driverCompletedRoutes()">↻ Atualizar</button><button class="btn driver-logout-btn" onclick="logout()">Sair</button></div>${groups.length ? groups.map(g => `<section class="driver-history-day"><div class="section-title"><h2>${formatDriverDate(g.data)}</h2><span class="badge">${g.rotas.length} ${g.rotas.length === 1 ? 'rota' : 'rotas'}</span></div>${g.rotas.map(route => `<article class="mobile-card completed-route-card"><div style="display:flex;justify-content:space-between;gap:12px;align-items:flex-start"><div><div class="route-status">Rota concluída</div><h3 style="margin:4px 0">${esc(route.nome || 'Rota')}</h3><div class="muted">Realizada em ${formatDriverDateTime(route.concluida_em || route.updated_at)}</div></div><strong>${route.stops.length} ${route.stops.length === 1 ? 'parada' : 'paradas'}</strong></div><div class="completed-stop-list">${route.stops.map(stop => `<div class="completed-stop"><span class="route-number">${stop.ordem}</span><div style="flex:1"><strong>${esc(stop.cliente_nome)}</strong><div class="muted">Pedido ${esc(stop.pedido_numero)} · ${money(stop.total)}</div><div style="color:#000000 !important;font-size:14.5px;font-weight:700;margin-top:2px">${esc(stop.endereco || 'Endereço não informado')}${stop.bairro ? ` · ${esc(stop.bairro)}` : ''}</div></div><span class="badge status-concluido">Concluída</span></div>`).join('')}</div></article>`).join('')}</section>`).join('') : '<div class="mobile-card empty-state">Nenhuma rota concluída registrada.</div>'}</div></div>` } catch (e) { alert(e.message) } }
function formatDriverDate(date) { if (!date) return 'Data não informada'; const d = new Date(String(date).length === 10 ? date + 'T12:00:00' : date); return Number.isNaN(d.getTime()) ? esc(date) : d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' }) }
function formatDriverDateTime(date) { if (!date) return 'Horário não informado'; const d = new Date(date); return Number.isNaN(d.getTime()) ? esc(date) : d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) }
async function uploadProof(id, input) { const file = input.files?.[0]; if (!file) return; if (file.size > 8 * 1024 * 1024) { alert('A foto precisa ter no mximo 8 MB.'); input.value = ''; return } const reader = new FileReader(); reader.onload = async () => { try { await api('/api/logistics/orders/' + id + '/proof', { method: 'POST', body: JSON.stringify({ data_url: reader.result }) }); alert('Comprovante anexado.'); driver() } catch (e) { alert(e.message) } }; reader.readAsDataURL(file) }
async function completeDriver(id) {
  const btn = document.querySelector(`button[onclick*="completeDriver('${id}')"]`);
  const card = btn?.closest('.route-card');
  if (card) {
    card.querySelectorAll('button').forEach(b => b.disabled = true);
    card.style.pointerEvents = 'none';
    card.style.transition = 'all 0.3s ease';
    card.style.opacity = '0';
    card.style.transform = 'scale(0.95)';
    setTimeout(() => {
      card.remove();
      const remaining = document.querySelectorAll('.route-card').length;
      const countHeader = document.querySelector('.mobile-card h2');
      if (countHeader) countHeader.textContent = `${remaining} parada(s) na fila`;
      if (!remaining) {
        const content = document.querySelector('.mobile-content');
        if (content && !content.querySelector('.empty-state')) {
          content.insertAdjacentHTML('beforeend', '<div class="mobile-card empty-state">Nenhuma parada pendente. As rotas concluídas ficam disponíveis em <strong>Rotas concluídas</strong>.</div>');
        }
      }
    }, 280);
  }
  toastRole('✓ Entrega concluída com sucesso!');
  Realtime.emit('orders_changed', { id, status: 'CONCLUIDO' });
  Realtime.emit('routes_changed');
  try {
    await api('/api/logistics/orders/' + id + '/complete', { method: 'POST', body: '{}' });
  } catch (e) { toastRole(e.message, true); roleRealtimeRefresh('routes_changed') }
}
function openFailStopModal(id, numero, clienteNome) {
  modal('✕ Marcar Parada como Não Concluída', `
    <div style="display:flex;flex-direction:column;gap:14px;color:#1e293b">
      <div>
        <strong style="font-size:15px;color:var(--xv-brand-navy,#061a4f)">Pedido ${esc(numero)}</strong>
        <div class="muted" style="font-size:13px;margin-top:2px">${esc(clienteNome)}</div>
      </div>
      <div style="background:#fef2f2;border:1px solid #fecaca;border-radius:8px;padding:10px;font-size:12px;color:#991b1b">
        ⚠️ <strong>Atenção:</strong> Ao marcar esta parada como não concluída, ela será desvinculada da rota atual e o pedido voltará para o status <strong>Em Separação</strong> na Torre de Controle, ficando disponível para novas listas de carregamento e nova rota.
      </div>
      <div>
        <label style="display:block;font-size:13px;font-weight:700;margin-bottom:6px">Selecione o motivo da ocorrência: *</label>
        <select id="failReasonSelect" class="search" style="width:100%;padding:10px;border-radius:8px;border:1px solid #cbd5e1;font-size:14px;background:#fff;color:#0f172a">
          <option value="Cliente não se encontra no local">Cliente não se encontra no local</option>
          <option value="Cliente se recusou a receber o pedido">Cliente se recusou a receber o pedido</option>
          <option value="Pedido incorreto / Divergência de itens">Pedido incorreto / Divergência de itens</option>
          <option value="Problemas mecânicos com o veículo">Problemas mecânicos com o veículo</option>
          <option value="Imprevisto com a equipe de entrega">Imprevisto com a equipe de entrega</option>
          <option value="Outros motivos">Outros motivos</option>
        </select>
      </div>
      <div>
        <label style="display:block;font-size:13px;font-weight:700;margin-bottom:6px">Observações complementares (opcional):</label>
        <textarea id="failReasonDesc" rows="3" placeholder="Detalhes adicionais sobre o imprevisto ocorrido na entrega..." style="width:100%;padding:10px;border-radius:8px;border:1px solid #cbd5e1;font-size:13px;box-sizing:border-box;resize:vertical;font-family:inherit"></textarea>
      </div>
      <div style="display:flex;justify-content:flex-end;gap:10px;margin-top:8px">
        <button class="btn" type="button" onclick="closeModal()">Cancelar</button>
        <button class="btn danger" type="button" id="btnConfirmFailStop" onclick="submitFailStop('${id}')" style="background:#dc2626;color:#fff;border-color:#dc2626;font-weight:700">Confirmar Não Concluído</button>
      </div>
    </div>
  `, '520px');
}
async function submitFailStop(id) {
  const sel = document.getElementById('failReasonSelect');
  const descEl = document.getElementById('failReasonDesc');
  const motivo = sel?.value || 'Outros motivos';
  const descricao = descEl?.value?.trim() || '';
  const btn = document.getElementById('btnConfirmFailStop');
  if (btn) { btn.disabled = true; btn.textContent = 'Registrando...'; }
  try {
    await api('/api/logistics/orders/' + id + '/fail', { method: 'POST', body: JSON.stringify({ motivo, descricao }) });
    closeModal();
    const targetCard = document.querySelector(`button[onclick*="openFailStopModal('${id}'"]`)?.closest('.route-card');
    if (targetCard) {
      targetCard.style.transition = 'all 0.3s ease';
      targetCard.style.opacity = '0';
      targetCard.style.transform = 'scale(0.95)';
      setTimeout(() => {
        targetCard.remove();
        const remaining = document.querySelectorAll('.route-card').length;
        const countHeader = document.querySelector('.mobile-card h2');
        if (countHeader) countHeader.textContent = `${remaining} parada(s) na fila`;
        if (!remaining) {
          const content = document.querySelector('.mobile-content');
          if (content && !content.querySelector('.empty-state')) {
            content.insertAdjacentHTML('beforeend', '<div class="mobile-card empty-state">Nenhuma parada pendente. As rotas concluídas ficam disponíveis em <strong>Rotas concluídas</strong>.</div>');
          }
        }
      }, 280);
    }
    toastRole('✕ Ocorrência registrada! Pedido retornou para a separação.');
    Realtime.emit('orders_changed', { id, status: 'SEPARACAO', action: 'DELIVERY_FAILED' });
    Realtime.emit('routes_changed');
    Realtime.emit('returns_changed');
  } catch (e) {
    if (btn) { btn.disabled = false; btn.textContent = 'Confirmar Não Concluído'; }
    toastRole(e.message, true);
  }
}
window.openFailStopModal = openFailStopModal;
window.submitFailStop = submitFailStop;
async function roleHome() { const r = document.body.dataset.role; if (r === 'Vendedor Externo') return seller(); if (r === 'Frente de Loja / PDV') return pdv(); if (r === 'Loja Online') return loja(); return driver() }
initRole();
