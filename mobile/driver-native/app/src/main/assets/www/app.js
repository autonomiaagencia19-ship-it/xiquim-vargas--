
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

function getProductListForEdit(currentId) {
  const rows = Array.from(document.querySelectorAll('#catalogTable tbody tr'));
  const visibleRows = rows.filter(r => r.style.display !== 'none');
  const targetRows = visibleRows.length ? visibleRows : rows;
  if (targetRows.length) {
    const visibleIds = targetRows.map(r => r.dataset.product).filter(Boolean);
    const map = new Map((window.adminProducts?.items || []).map(p => [p.id, p]));
    const list = visibleIds.map(id => map.get(id)).filter(Boolean);
    if (list.length) return list;
  }
  return window.adminProducts?.items || [];
}

window.navigateToProductEdit = function (targetId) {
  const p = (window.adminProducts?.items || []).find(x => x.id === targetId);
  if (!p) return toast('Produto não encontrado para navegação.', true);
  editProduct(p);
};

function adminOfflineDb() {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open('xv-offline-admin-v1', 1);
    r.onupgradeneeded = () => {
      const d = r.result;
      if (!d.objectStoreNames.contains('kv')) d.createObjectStore('kv');
      if (!d.objectStoreNames.contains('outbox')) d.createObjectStore('outbox', { keyPath: 'id' });
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
async function adminOfflinePut(store, key, value) {
  try {
    const d = await adminOfflineDb();
    return new Promise((res, rej) => {
      const t = d.transaction(store, 'readwrite');
      t.objectStore(store).put(value, key);
      t.oncomplete = res;
      t.onerror = () => rej(t.error);
    });
  } catch (e) { console.warn('adminOfflinePut err', e) }
}
async function adminOfflineGet(store, key) {
  try {
    const d = await adminOfflineDb();
    return new Promise((res, rej) => {
      const t = d.transaction(store);
      const r = t.objectStore(store).get(key);
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  } catch (e) { return null }
}
async function queueAdminOffline(path, opt) {
  const id = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  const item = { id, path, method: opt.method || 'POST', body: opt.body || '{}', headers: opt.headers || {}, created_at: new Date().toISOString() };
  try {
    const d = await adminOfflineDb();
    await new Promise((res, rej) => {
      const t = d.transaction('outbox', 'readwrite');
      t.objectStore('outbox').put(item);
      t.oncomplete = res;
      t.onerror = () => rej(t.error);
    });
  } catch (e) { }
  return item;
}
async function syncAdminOutbox() {
  if (!navigator.onLine) return;
  try {
    const d = await adminOfflineDb();
    const rows = await new Promise((res, rej) => {
      const t = d.transaction('outbox');
      const q = t.objectStore('outbox').getAll();
      q.onsuccess = () => res(q.result);
      q.onerror = () => rej(q.error);
    });
    if (!rows || !rows.length) return;
    let synced = 0;
    for (const item of rows.sort((a, b) => a.created_at.localeCompare(b.created_at))) {
      try {
        await api(item.path, { method: item.method, body: item.body, headers: { ...(item.headers || {}), 'Idempotency-Key': item.headers?.['Idempotency-Key'] || ('OFF-ADMIN-' + item.id) } });
        await new Promise((res, rej) => {
          const t = d.transaction('outbox', 'readwrite');
          t.objectStore('outbox').delete(item.id);
          t.oncomplete = res;
          t.onerror = () => rej(t.error);
        });
        synced++;
      } catch (err) {
        if (!navigator.onLine) break;
      }
    }
    if (synced > 0) {
      toast(`✓ ${synced} operação(ões) offline sincronizada(s) na Torre!`);
      refreshCurrentViewSilently();
    }
  } catch (e) { }
}
window.syncAdminOutbox = syncAdminOutbox;

const NATIVE_BASE = (typeof window !== 'undefined' && window.AndroidApp && typeof window.AndroidApp.getBaseUrl === 'function') ? window.AndroidApp.getBaseUrl() : '';
const API = (typeof window !== 'undefined' && (window.location.protocol === 'file:' || !window.location.origin || window.location.origin === 'null')) ? (NATIVE_BASE || 'https://xiquim-vargas-erp.onrender.com') : ''; let token = localStorage.getItem('xv_token'); let me = null; const $ = s => document.querySelector(s);
function safeStorageSet(key, value) { try { localStorage.setItem(key, value); return true } catch (err) { console.warn(`[Storage] Cota excedida ao gravar "${key}". Limpando caches...`, err); try { const toRemove = []; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k !== 'xv_token' && k !== 'xv_user') { toRemove.push(k) } } toRemove.forEach(k => localStorage.removeItem(k)); localStorage.setItem(key, value); return true } catch (err2) { try { const curToken = (key === 'xv_token') ? value : localStorage.getItem('xv_token'); const curUser = (key === 'xv_user') ? value : localStorage.getItem('xv_user'); localStorage.clear(); if (curToken) localStorage.setItem('xv_token', curToken); if (curUser) localStorage.setItem('xv_user', curUser); localStorage.setItem(key, value); return true } catch (err3) { console.error('[Storage] Falha irrecuperavel no localStorage:', err3); return false } } } }
try { const staleCaches = []; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.startsWith('xv_cache_')) staleCaches.push(k) } staleCaches.forEach(k => localStorage.removeItem(k)) } catch (_) { }
function jsonArg(value) { const bytes = new TextEncoder().encode(JSON.stringify(value)); let binary = ''; for (const byte of bytes) binary += String.fromCharCode(byte); return btoa(binary) }
function parseJsonArg(encoded) { return JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(encoded), c => c.charCodeAt(0)))) }
const esc = s => String(s ?? '').replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
const normSearch = (v) => String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const productSearchHaystack = (p) => normSearch([p?.nome, p?.descricao, p?.categoria_nome, p?.subcategoria_nome, p?.marca, p?.sabor, p?.tamanho, p?.sku, p?.codigo_barras].filter(Boolean).join(' '));
const brl = value => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number.isFinite(Number(value)) ? Number(value) : 0);
const ROLE_LABELS = { admin: 'Administrador', seller: 'Vendedor', cashier: 'Caixa', driver: 'Motorista', web_client: 'Loja Online' };

async function api(path, opt = {}) {
  const method = opt.method || 'GET';
  const reqId = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  try {
    const r = await fetch(API + path, { ...opt, headers: { 'x-request-id': reqId, 'content-type': 'application/json', ...(opt.headers || {}), ...(token ? { authorization: 'Bearer ' + token } : {}) } });
    if (!r.ok) {
      let e; try { e = await r.json() } catch { };
      if (r.status === 401 && token && !path.includes('/api/auth/login')) {
        localStorage.removeItem('xv_token'); localStorage.removeItem('xv_user'); token = null; location.href = '/admin.html';
      }
      throw new Error(e?.error || `HTTP ${r.status}`);
    }
    const data = r.headers.get('content-type')?.includes('application/json') ? await r.json() : await r.blob();
    if (method === 'GET' && typeof data === 'object' && !(data instanceof Blob)) {
      adminOfflinePut('kv', path, data);
      try {
        const str = JSON.stringify(data);
        if (str.length < 20480) {
          localStorage.setItem('xv_cache_' + (me?.id || 'admin') + '_' + path, str);
        }
      } catch { }
    }
    return data;
  } catch (err) {
    if (err.message === 'Failed to fetch' || err.message?.includes('NetworkError') || err.message?.includes('fetch') || !navigator.onLine) {
      if (path.startsWith('/api/auth/') || path.startsWith('/api/setup/')) {
        throw new Error('Não foi possível conectar ao servidor ERP. Verifique sua conexão com a internet ou se o endereço do servidor está correto.');
      }
      if (method === 'GET') {
        const cached = await adminOfflineGet('kv', path);
        if (cached) {
          return cached;
        }
        const fallback = localStorage.getItem('xv_cache_' + (me?.id || 'admin') + '_' + path);
        if (fallback) return JSON.parse(fallback);
        throw new Error('Modo offline: estes dados ainda não foram salvos neste aparelho.');
      } else {
        await queueAdminOffline(path, opt);
        toast("Modo offline: alteração gravada localmente. Será enviada ao reconectar.");
        return { success: true, item: {}, offline: true };
      }
    }
    throw err;
  }
}

let _netStatusTimer = null;
function handleNetworkChange(isOnline) {
  clearTimeout(_netStatusTimer);
  _netStatusTimer = setTimeout(async () => {
    const reallyOnline = typeof navigator.onLine === 'boolean' ? navigator.onLine : isOnline;
    const el = document.getElementById('offlineIndicator');
    if (reallyOnline) {
      if (el) el.style.display = 'none';
      toast("Conexão restabelecida! Atualizando Torre de Controle...");
      await syncAdminOutbox();
      refreshCurrentViewSilently();
    } else {
      if (el) el.style.display = 'flex';
      toast("Torre em Modo Offline. Operando com dados salvos no aparelho.", true);
    }
  }, 300);
}
window.addEventListener('online', () => handleNetworkChange(true));
window.addEventListener('offline', () => handleNetworkChange(false));
let _toastTimer = null;
function toast(m, isError = false) { let t = $('#toast'); if (!t) { t = document.createElement('div'); t.id = 'toast'; t.className = 'toast'; document.body.appendChild(t) } clearTimeout(_toastTimer); t.textContent = m; t.style.display = 'block'; t.style.opacity = '1'; t.style.backgroundColor = isError ? '#991b1b' : 'var(--xv-primary,#0f172a)'; t.style.color = '#fff'; _toastTimer = setTimeout(() => { t.style.opacity = '0'; setTimeout(() => { t.style.display = 'none' }, 300) }, 2500) }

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

let _refreshDebounce = null;
async function refreshCurrentViewSilently(eventType, payload) {
  if ((eventType === 'orders_changed' || eventType === 'routes_changed') && token && me?.role === 'admin') {
    clearTimeout(window._webReviewSseTimer);
    window._webReviewSseTimer = setTimeout(() => {
      if (typeof window.checkWebDeliveryReviewAlerts === 'function') {
        window.checkWebDeliveryReviewAlerts({ source: 'sse' });
      }
    }, 2000);
  }
  clearTimeout(_refreshDebounce);
  const seqAtSchedule = _showSeq;
  _refreshDebounce = setTimeout(async () => {
    if (_showSeq !== seqAtSchedule) return;
    const currentView = location.hash.slice(1) || 'home';
    const isStale = () => {
      if (_showSeq !== seqAtSchedule) return true;
      if ((location.hash.slice(1) || 'home') !== currentView) return true;
      if (document.querySelector('#modal, #xvPdfModal, #imagePositionerModal, #profitFullscreenDashboard')) return true;
      const ae = document.activeElement;
      if (ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA' || ae.tagName === 'SELECT')) return true;
      return false;
    };
    if (isStale()) return;
    const hasOpenModal = false;
    try {
      if (currentView === 'home') {
        const d = await api('/api/dashboard');
        if (isStale()) return;
        window._dashboardData = d;
        if (typeof window.renderModalidadeRanking === 'function') window.renderModalidadeRanking(window._currentModalidadePeriodo || 'geral');
        if (typeof window.renderTopProdutos === 'function' && !window._currentTopProdutosQuery) window.renderTopProdutos(window._currentTopProdutosPeriodo || 'geral', '');
        const kpis = document.querySelectorAll('.card.kpi .v');
        const vals = [d.pedidosHoje, d.pendentes, d.separacao, d.rota, d.concluidos, brl(d.faturamento), brl(d.lucroReal || 0), d.produtos, d.criticos, d.clientes, d.vendedores];
        if (kpis.length === vals.length) {
          kpis.forEach((el, idx) => {
            const nextStr = String(vals[idx]);
            if (el.textContent !== nextStr) {
              el.textContent = nextStr;
              el.classList.add('xv-flash-updated');
              setTimeout(() => el.classList.remove('xv-flash-updated'), 1000);
            }
          });
        } else {
          const v = $('#view');
          if (v && !isStale()) home(v);
        }
        const kanCols = document.querySelectorAll('.panel .kanban .kanban-col');
        const kanVals = [d.pendentes, d.separacao, d.rota, d.concluidos];
        if (kanCols.length >= 4) {
          kanCols.forEach((col, idx) => {
            if (idx < 4) {
              const badge = col.querySelector('.kanban-head .badge');
              const strong = col.querySelector('.kanban-card strong');
              const nextVal = kanVals[idx];
              if (badge && badge.textContent !== String(nextVal)) {
                badge.textContent = String(nextVal);
                badge.classList.add('xv-flash-updated');
                setTimeout(() => badge.classList.remove('xv-flash-updated'), 1000);
              }
              if (strong && !strong.textContent.startsWith(String(nextVal))) {
                strong.textContent = `${nextVal} pedido(s)`;
                strong.classList.add('xv-flash-updated');
                setTimeout(() => strong.classList.remove('xv-flash-updated'), 1000);
              }
            }
          });
        }
      } else if (currentView === 'orders') {
        if (!eventType || eventType === 'orders_changed' || eventType === 'routes_changed' || eventType === 'returns_changed' || eventType === 'tab_focused') {
          const [res, usersRes] = await Promise.all([api('/api/orders'), api('/api/users').catch(() => ({ items: [] }))]);
          if (isStale()) return;
          window._ordersItems = Array.isArray(res.items) ? res.items : [];
          if (usersRes?.items) window._sellerUsers = usersRes.items.filter(u => u.role === 'seller' && u.ativo);
          if (window.currentOrdersStatus !== undefined && window.currentOrdersStatus !== null) {
            const sVal = $('#ordersSearch')?.value;
            const originVal = $('#ordersOriginFilter')?.value;
            renderOrdersList(window.currentOrdersStatus);
            if (sVal && $('#ordersSearch')) { $('#ordersSearch').value = sVal }
            if (originVal && $('#ordersOriginFilter')) { $('#ordersOriginFilter').value = originVal }
            filterTowerOrders();
          } else if (window._ordersOrigin === 'VENDEDOR' && window._selectedSellerForOrders) {
            const sVal = $('#ordersSearch')?.value;
            renderOrdersList(null);
            if (sVal && $('#ordersSearch')) { $('#ordersSearch').value = sVal; }
            filterTowerOrders();
          } else {
            const mainOriginVal = $('#ordersMainOriginFilter')?.value;
            renderOrdersDashboard();
            if (mainOriginVal && $('#ordersMainOriginFilter')) { $('#ordersMainOriginFilter').value = mainOriginVal; onMainOrdersOriginFilter(mainOriginVal) }
          }
        }
      } else if (currentView === 'products') {
        if (!eventType || eventType === 'products_changed' || eventType === 'stock_changed' || eventType === 'prices_changed' || eventType === 'tab_focused') {
          const [p, c, promo] = await Promise.all([api('/api/products?limit=100000'), api('/api/categories'), api('/api/promotions')]);
          window.adminProducts = p; window.adminCategories = c; window.catalogCategories = c.categorias; window.catalogSubcategories = c.subcategorias; window.adminPromotions = promo;
          if (!isStale()) {
            const pqVal = $('#pq')?.value, catVal = $('#catFilter')?.value, subVal = $('#subFilter')?.value;
            const v = $('#view');
            if (v) {
              if (window.adminCurrentSubId) {
                const subObj = c.subcategorias.find(s => s.id === window.adminCurrentSubId);
                adminProdutosSub(window.adminCurrentSubId, subObj?.nome || 'Subcategoria', window.adminCurrentCatId);
              } else if (window.adminCurrentCatId) {
                adminSubcategorias(window.adminCurrentCatId);
              } else {
                renderAdminCatalog(v);
              }
            }
            if (pqVal && $('#pq')) $('#pq').value = pqVal;
            if (catVal && $('#catFilter')) $('#catFilter').value = catVal;
            if (subVal && $('#subFilter')) $('#subFilter').value = subVal;
            if (pqVal || catVal || subVal) catalogFilter();
          }
        }
      } else if (currentView === 'stock') {
        if (!eventType || eventType === 'stock_changed' || eventType === 'products_changed' || eventType === 'orders_changed' || eventType === 'purchases_changed' || eventType === 'returns_changed' || eventType === 'tab_focused') {
          const x = await api('/api/stock?limit=100000');
          if (!isStale()) {
            const searchVal = $('#stockSearch')?.value;
            const statusVal = $('#stockStatusFilter')?.value;
            const tbody = $('#stockTable tbody');
            if (tbody) {
              tbody.innerHTML = (x.items || []).map(stockRow).join('');
              const criticalCount = (x.items || []).filter(i => i.status === 'CRITICO' || i.status === 'SEM_ESTOQUE' || Number(i.quantidade_disponivel) <= Number(i.estoque_minimo)).length;
              const kpis = document.querySelector('.stock-kpis');
              if (kpis) kpis.innerHTML = `<span><b>${x.total}</b> itens</span><span style="cursor:pointer;border-bottom:1px dashed #f87171" onclick="toggleStockCriticalFilter(true)" title="Clique para filtrar apenas itens críticos"><b style="color:${criticalCount > 0 ? '#ef4444' : 'inherit'}">${criticalCount}</b> críticos 🔍</span><span><b>${(x.items || []).reduce((a, i) => a + Number(i.quantidade_reservada || 0), 0)}</b> reservados</span>`;
              if (searchVal && $('#stockSearch')) { $('#stockSearch').value = searchVal }
              if (statusVal && $('#stockStatusFilter')) { $('#stockStatusFilter').value = statusVal }
              stockFilter();
            } else {
              const v = $('#view'); if (v) stock(v);
            }
          }
        }
      } else if (currentView === 'clients') {
        if (!eventType || eventType === 'clients_changed' || eventType === 'orders_changed' || eventType === 'tab_focused') {
          if (typeof window.refreshCrmData === 'function') {
            window.refreshCrmData();
          } else {
            const c = await api('/api/clients');
            if (isStale()) return;
            window._clientsData = c.items || [];
            if (typeof window.renderClientsUI === 'function') window.renderClientsUI();
          }
        }
      } else if (currentView === 'logistics') {
        if (eventType === 'seller_routes_changed') {
          if (!isStale() && typeof window.renderSellerRoutesDashboardContent === 'function' && (document.getElementById('logisticsSellerRoutesInline') || document.getElementById('sellerRoutesDashboard')?.style.display === 'block')) {
            window.renderSellerRoutesDashboardContent();
          }
        } else if (!eventType || eventType === 'routes_changed' || eventType === 'orders_changed' || eventType === 'returns_changed' || eventType === 'delivery_routes_changed' || eventType === 'settings_changed' || eventType === 'city_bairros_changed' || eventType === 'clients_changed' || eventType === 'tab_focused') {
          const v = $('#view');
          if (v && !isStale()) {
            if (document.getElementById('returnedOrdersDashboard')?.style.display === 'block') {
              if (typeof window.refreshReturnedOrders === 'function') window.refreshReturnedOrders();
            } else if (document.getElementById('deliveryRoutesDashboard')?.style.display === 'block') { if (typeof window.refreshDeliveryRoutesSilently === 'function') window.refreshDeliveryRoutesSilently(); } else if (document.getElementById('logisticsModalityDashboard')?.style.display === 'block') {
              if (typeof window.renderModalityDashboard === 'function') {
                const groupsReq = await api('/api/logistics/grouped-orders').catch(() => []);
                if (isStale()) return;
                window._logisticsGroups = groupsReq;
                window.renderModalityDashboard(window._currentLogisticsGrupoKey || 'TODOS', window._currentLogisticsSellerFilter || '');
              }
            } else if (document.getElementById('logisticsDashboard')?.style.display === 'block') {
              if (typeof window.refreshLogisticsInRoute === 'function') window.refreshLogisticsInRoute();
            } else if (document.getElementById('logisticsMain')?.style.display !== 'none') {
              const checkedBoxes = document.querySelectorAll('.load-order:checked');
              if (checkedBoxes.length === 0) {
                logistics(v);
              } else {
                const retData = await api('/api/logistics/returned-orders').catch(() => ({ items: [] }));
                const retBadge = document.getElementById('returnedOrdersGridBadge');
                if (retBadge) {
                  retBadge.textContent = retData.items?.length || 0;
                  retBadge.style.background = retData.items?.length ? '#ef4444' : '#64748b';
                }
              }
            }
          }
        }
      } else if (currentView === 'prices') {
        if (!eventType || eventType === 'prices_changed' || eventType === 'clients_changed' || eventType === 'tab_focused') {
          if (window.ptdCurrentTableId && document.getElementById('ptdBody')) {
            try {
              const updated = await api('/api/price-tables/' + window.ptdCurrentTableId + '/details');
              if (!isStale()) renderPriceTableDashboard(window.ptdCurrentTableId, window.ptdCurrentTableName, updated);
            } catch (e) { }
          } else if (!isStale()) {
            const v = $('#view'); if (v) prices(v);
          }
        }
      } else if (currentView === 'users') {
        if (!eventType || eventType === 'users_changed' || eventType === 'tab_focused') {
          const v = $('#view'); if (v && !isStale()) users(v);
        }
      } else if (currentView === 'suppliers') {
        if (!eventType || eventType === 'suppliers_changed' || eventType === 'tab_focused') {
          const v = $('#view');
          if (v && !isStale()) {
            const sVal = $('#supplierSearch')?.value;
            const s = await api('/api/suppliers');
            if (isStale()) return;
            window._suppliersData = s.items || [];
            const wrap = $('#supplierTableWrap');
            if (wrap) {
              wrap.innerHTML = renderSuppliersTable(window._suppliersData);
              if (sVal && $('#supplierSearch')) { $('#supplierSearch').value = sVal; filterSuppliers(sVal) }
              const kpis = document.querySelectorAll('#view .card.kpi .v');
              if (kpis.length >= 3) {
                kpis[0].textContent = window._suppliersData.length;
                kpis[1].textContent = window._suppliersData.reduce((a, x) => a + Number(x.total_produtos || 0), 0);
                kpis[2].textContent = window._suppliersData.reduce((a, x) => a + Number(x.compras_abertas || 0), 0);
              }
            } else {
              suppliers(v);
            }
          }
        }
      } else if (currentView === 'inbound') {
        if (!eventType || eventType === 'purchases_changed' || eventType === 'stock_changed' || eventType === 'tab_focused') {
          const v = $('#view');
          if (v && !isStale()) {
            const sVal = $('#inboundSearch')?.value;
            const stVal = $('#inboundStatusFilter')?.value;
            const [summary, res] = await Promise.all([
              api('/api/inbound/summary'),
              api('/api/purchases')
            ]);
            if (isStale()) return;
            window._inboundSummary = summary;
            window._purchasesData = res.items || [];
            const wrap = $('#inboundTableWrap');
            if (wrap) {
              wrap.innerHTML = renderInboundTable(window._purchasesData);
              if (sVal && $('#inboundSearch')) $('#inboundSearch').value = sVal;
              if (stVal && $('#inboundStatusFilter')) $('#inboundStatusFilter').value = stVal;
              filterInbound();
              const kpis = document.querySelectorAll('#view .card.kpi .v');
              if (kpis.length >= 5) {
                kpis[0].textContent = summary.aguardando;
                kpis[1].textContent = summary.hoje;
                kpis[2].textContent = summary.atrasados;
                kpis[3].textContent = summary.recebidosMes;
                kpis[4].textContent = brl(summary.valorMes);
              }
            } else {
              inbound(v);
            }
          }
        }
      } else if (currentView === 'sellers') {
        if (!eventType || eventType === 'orders_changed' || eventType === 'users_changed' || eventType === 'clients_changed' || eventType === 'tab_focused') {
          if (!isStale()) {
            if (window._currentSellerDashboardId && window._currentSellerDashboardNome) {
              renderSellerDashboard(window._currentSellerDashboardId, window._currentSellerDashboardNome);
            } else {
              const v = $('#view'); if (v) sellers(v);
            }
          }
        }
      } else if (currentView === 'reports') {
        if (!eventType || eventType === 'orders_changed' || eventType === 'dashboard_changed' || eventType === 'tab_focused') {
          const v = $('#view'); if (v && !isStale()) reports(v, window._currentReportsPeriodo || 'geral');
        }
      } else if (currentView === 'audit') {
        if (!eventType || eventType === 'audit_changed' || eventType === 'tab_focused') {
          const v = $('#view'); if (v && !isStale()) auditView(v);
        }
      } else if (currentView === 'store') {
        if (!eventType || eventType === 'settings_changed' || eventType === 'tab_focused') {
          if (!isStale() && !document.querySelector('#storeConfigForm:focus-within')) {
            const v = $('#view'); if (v) storeSettings(v);
          }
        }
      }
    } catch (err) { console.warn('Silent refresh error:', err) }
  }, 120);
}
async function login(e) {
  e.preventDefault();
  const form = e.currentTarget;
  const btn = form.querySelector('button[type=submit]') || form.querySelector('button');
  if (btn) { btn.disabled = true; btn.textContent = 'Entrando…'; }
  try {
    const rawData = Object.fromEntries(new FormData(form));
    const data = { email: String(rawData.email || '').trim(), password: String(rawData.password || '').trim() };
    if (!data.email) throw new Error('Informe o e-mail ou usuário para entrar.');
    if (!data.password) throw new Error('Informe a senha.');
    const x = await api('/api/auth/login', { method: 'POST', body: JSON.stringify(data) });
    if (!x || !x.token) {
      throw new Error(x?.error || 'Não foi possível validar as credenciais no servidor.');
    }
    token = x.token;
    me = x.user;
    safeStorageSet('xv_token', token);
    safeStorageSet('xv_user', JSON.stringify(x.user || {}));
    if (me?.role !== 'admin') {
      localStorage.removeItem('xv_token');
      localStorage.removeItem('xv_user');
      token = null; me = null;
      throw new Error(`A Torre de Controle é de uso exclusivo para o Administrador Geral. Seu usuário possui o perfil: ${x.user?.role || 'outro'}.`);
    }
    toast('Conectado à Torre de Controle com sucesso!');
    await render();
  } catch (err) {
    toast(err.message, true);
    if (btn) { btn.disabled = false; btn.textContent = 'Entrar'; }
  }
}
function getAuthPdfUrl(url) {
  const base = (typeof API === 'string' && API) ? API : ((window.location.origin && window.location.origin !== 'null' && !window.location.origin.startsWith('file:')) ? window.location.origin : 'https://xiquim-vargas-erp.onrender.com');
  const target = /^https?:\/\//i.test(url) ? url : (base.replace(/\/+$/, '') + (String(url || '').startsWith('/') ? url : '/' + url));
  try {
    const full = new URL(target);
    if (token && !full.searchParams.has('token')) full.searchParams.set('token', token);
    if (!full.searchParams.has('format')) full.searchParams.set('format', 'pdf');
    return full.href;
  } catch (_) {
    return target + (target.includes('?') ? '&' : '?') + 'token=' + encodeURIComponent(token || '') + '&format=pdf';
  }
}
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
    if (typeof toast === 'function') toast(msg, true);
    else alert(msg);
    return;
  }
  const safeName = filename || 'documento.pdf';
  const authedUrl = getAuthPdfUrl(url);
  if (window.AndroidApp && typeof window.AndroidApp.openPdf === 'function') {
    try {
      if (String(url).includes('category_id=') || String(url).includes('category_ids=')) {
        const reqId = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
        const baseCheckUrl = /^https?:\/\//i.test(url) ? url : (API + url);
        const checkUrl = baseCheckUrl + (baseCheckUrl.includes('?') ? '&' : '?') + 'check=1';
        const rCheck = await fetch(checkUrl, { headers: { 'x-request-id': reqId, ...(token ? { authorization: 'Bearer ' + token } : {}) } });
        if (!rCheck.ok) {
          let errMsg = 'Não foi possível abrir o documento';
          try {
            const errData = await rCheck.json();
            if (errData?.error) errMsg = errData.error;
          } catch (_) { }
          if (typeof toast === 'function') toast(errMsg, true);
          else alert(errMsg);
          return;
        }
      }
      window.AndroidApp.openPdf(authedUrl, safeName);
    } catch (e) {
      const msg = e?.message || 'Não foi possível abrir o PDF no aplicativo.';
      if (typeof toast === 'function') toast(msg, true);
      else alert(msg);
    }
    return;
  }
  try {
    const reqId = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
    const fetchUrl = /^https?:\/\//i.test(url) ? url : (API + url);
    console.log(`[${reqId}] GET ${fetchUrl}`);
    const r = await fetch(fetchUrl, { headers: { 'x-request-id': reqId, ...(token ? { authorization: 'Bearer ' + token } : {}) } });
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
    if (typeof toast === 'function') toast(e.message || 'Não foi possível abrir o documento', true);
    else alert(e.message);
  }
}
async function downloadAuthPost(url, body, filename) { try { const reqId = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10); console.log(`[${reqId}] POST ${url}`); const r = await fetch(url, { method: 'POST', headers: { 'x-request-id': reqId, 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: JSON.stringify(body) }); if (!r.ok) throw new Error('Não foi possível gerar o documento'); const b = await r.blob(); openPdfViewerModal(getAuthPdfUrl(url), filename || 'documento.pdf', b) } catch (e) { alert(e.message) } }
async function downloadDatabaseBackup() {
  try {
    toast('Gerando snapshot íntegro do banco de dados...');
    const reqId = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
    const r = await fetch(API + '/api/admin/export/database.db', { headers: { 'x-request-id': reqId, ...(token ? { authorization: 'Bearer ' + token } : {}) } });
    if (!r.ok) {
      let errMsg = 'Não foi possível baixar o backup do banco';
      try { const j = await r.json(); if (j?.error) errMsg = j.error; } catch { }
      throw new Error(errMsg);
    }
    const blob = await r.blob();
    const dateTag = new Date().toISOString().slice(0, 10);
    const filename = `xiquim-vargas-${dateTag}.db`;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 2000);
    toast(`✓ Backup ${filename} baixado com sucesso!`);
  } catch (e) {
    toast(e.message || 'Erro ao baixar banco de dados', true);
  }
}
window.downloadDatabaseBackup = downloadDatabaseBackup;
window._serverRestartInFlight = false;
window.requestServerRestart = async () => {
  if (window._serverRestartInFlight) return;
  if (!navigator.onLine) {
    toast('Sem conexão com a internet. Não é possível reiniciar o servidor offline.', true);
    return;
  }
  modal(
    'Reiniciar Servidor',
    `<div style="display:grid;gap:14px">
      <p style="margin:0;color:#e2e8f0;line-height:1.5">
        Esta ação solicitará o reinício imediato do servidor na Render. Durante o processo, o sistema ficará temporariamente indisponível por aproximadamente <strong>15–30 segundos</strong>.
      </p>
      <div style="display:flex;justify-content:flex-end;gap:10px;flex-wrap:wrap">
        <button type="button" class="btn" onclick="closeModal()">Cancelar</button>
        <button type="button" id="confirmServerRestartBtn" class="btn danger" onclick="window._confirmServerRestart()">Confirmar reinício</button>
      </div>
    </div>`,
    '480px'
  );
};
window._confirmServerRestart = async () => {
  if (window._serverRestartInFlight) return;
  if (!navigator.onLine) {
    toast('Sem conexão com a internet. Não é possível reiniciar o servidor offline.', true);
    return;
  }
  window._serverRestartInFlight = true;
  const topBtn = document.getElementById('btnRestartServer');
  const confirmBtn = document.getElementById('confirmServerRestartBtn');
  if (topBtn) topBtn.disabled = true;
  if (confirmBtn) confirmBtn.disabled = true;
  try {
    const r = await fetch(API + '/api/admin/system/restart', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer ' + token
      },
      body: JSON.stringify({})
    });
    let data = null;
    try { data = await r.json(); } catch { }
    if (r.ok) {
      closeModal();
      toast(data?.message || 'Reinício solicitado. Aguarde alguns segundos.');
    } else {
      toast(data?.error || ('HTTP ' + r.status), true);
    }
  } catch (e) {
    toast(e?.message || 'Erro ao solicitar reinício do servidor.', true);
  } finally {
    window._serverRestartInFlight = false;
    if (topBtn) topBtn.disabled = false;
    if (confirmBtn) confirmBtn.disabled = false;
  }
};
function logout() { if (typeof window.cleanupWebDeliveryReviewMonitor === 'function') window.cleanupWebDeliveryReviewMonitor(); localStorage.removeItem('xv_token'); localStorage.removeItem('xv_user'); token = null; me = null; roleLoginPage('Administrador Geral') }
async function boot() {
  if (!token) { try { const st = await fetch(API + '/api/setup/status', { cache: 'no-store' }).then(r => r.json()); if (st.required) return setupPage(st) } catch { } return roleLoginPage('Administrador Geral') }
  const cachedMe = localStorage.getItem('xv_user');
  if (cachedMe) { try { me = JSON.parse(cachedMe) } catch { } }
  try {
    const m = await api('/api/me');
    if (!m?.user) {
      throw Object.assign(new Error('Sessão inválida'), { status: 401 });
    }
    me = m.user;
    safeStorageSet('xv_user', JSON.stringify(me));
    if (me.role !== 'admin') {
      localStorage.removeItem('xv_token');
      localStorage.removeItem('xv_user');
      token = null; me = null;
      alert(`A Torre de Controle é de uso exclusivo para o Administrador Geral. Seu usuário possui o perfil: ${me?.role || 'outro'}.`);
      return roleLoginPage('Administrador Geral');
    }
    await render();
  } catch (err) {
    if (!navigator.onLine && me?.role === 'admin') {
      console.warn('Operando offline com sessão em cache');
      return render();
    }
    if (err.message?.includes('401') || err.message?.includes('Token') || err.message?.includes('jwt') || err.message?.includes('unauthorized')) {
      return logout();
    }
    if (me?.role === 'admin') {
      return render();
    }
    logout();
  }
}
function setupPage(status) { const q = new URLSearchParams(location.search); const setupToken = q.get('setup') || ''; document.body.innerHTML = `<div class="login"><div class="loginbox"><img class="xv-logo" src="/assets/institucional/01_Logo_Xiquim_Vargas_HD.png" alt="Xiquim Vargas"><h1>Primeiro acesso</h1><p style="color:#ffffff">Este ERP ainda não foi configurado. Crie agora o administrador principal. Não existe uma senha fixa de fábrica.</p>${setupToken ? `<form id="setupForm"><div class="field"><label>Nome do administrador</label><input name="nome" required maxlength="180"></div><br><div class="field"><label>E-mail</label><input name="email" type="email" required autocomplete="email"></div><br><div class="field"><label>Senha</label><div style="display:flex;gap:6px"><input name="password" type="password" minlength="10" required autocomplete="new-password" style="flex:1"><button type="button" class="btn" tabindex="-1" onclick="const x=this.previousElementSibling; x.type=x.type==='password'?'text':'password'">👁</button></div><small style="display:block;margin-top:6px;color:#e2e8f0">Use pelo menos 10 caracteres.</small></div><br><button class="btn primary" style="width:100%">Criar administrador e entrar</button></form>` : `<div class="panel" style="margin-top:18px"><strong>Configuração inicial protegida</strong><p style="color:#ffffff">Abra o link de primeiro acesso exibido nos logs do serviço no Render. Esse link é criado uma única vez e deixa de funcionar depois que o administrador é criado.</p></div>`}<div id="toast" class="toast"></div></div></div>`; if (setupToken) { $('#setupForm').onsubmit = async e => { e.preventDefault(); const b = Object.fromEntries(new FormData(e.currentTarget)); b.setup_token = setupToken; try { const x = await fetch('/api/setup/initialize', { method: 'POST', headers: { 'content-type': 'application/json', 'x-setup-token': setupToken }, body: JSON.stringify(b) }); const out = await x.json(); if (!x.ok) throw new Error(out.error || 'Não foi possível concluir a configuração'); token = out.token; safeStorageSet('xv_token', token); history.replaceState({}, '', '/admin'); location.reload() } catch (err) { toast(err.message) } } } }

const menu = [['Visão Geral', 'home'], ['Catálogo', 'products'], ['Tabelas de preço', 'prices'], ['Estoque Inteligente', 'stock'], ['Clientes & CRM', 'clients'], ['Pedidos', 'orders'], ['Logística', 'logistics'], ['Fornecedores', 'suppliers'], ['Compra e Recebimento de Mercadorias', 'inbound'], ['Vendedores', 'sellers'], ['Relatórios', 'reports'], ['Auditoria', 'audit'], ['Usuários', 'users'], ['IA Administrativa', 'ai']];
function shell() { const dot = '•'; const groups = [['Operação', [[dot, 'Visão Geral', 'home'], [dot, 'Pedidos', 'orders'], [dot, 'Catálogo', 'products'], [dot, 'Loja Online', 'store'], [dot, 'Estoque Inteligente', 'stock'], [dot, 'Clientes & CRM', 'clients'], [dot, 'Logística', 'logistics']]], ['Suprimentos', [[dot, 'Fornecedores', 'suppliers'], [dot, 'Compra e Recebimento de Mercadorias', 'inbound']]], ['Gestão', [[dot, 'Vendedores', 'sellers'], [dot, 'Usuários', 'users'], [dot, 'Tabelas de preço', 'prices'], [dot, 'Relatórios', 'reports']]], ['Governança', [[dot, 'Auditoria', 'audit'], [dot, 'IA Administrativa', 'ai']]]]; return `<div class="app"><aside class="sidebar"><img class="xv-logo" src="/assets/institucional/01_Logo_Xiquim_Vargas_HD.png" alt="Xiquim Vargas ERP"><div class="group">Torre de Controle</div>${groups.map(([title, items]) => `<div class="group">${title}</div><div class="nav">${items.map(([i, l, k]) => `<button data-view="${k}"><span style="width:16px;text-align:center;font-size:16px;line-height:1;display:inline-block">${i}</span>${l}</button>`).join('')}</div>`).join('')}<div class="group">Sessão & Backup</div><div class="nav"><button onclick="downloadDatabaseBackup()"><span style="width:16px;text-align:center;font-size:16px;line-height:1;display:inline-block">•</span>Baixar Banco de Dados</button><button onclick="logout()"><span style="width:16px;text-align:center;font-size:16px;line-height:1;display:inline-block">•</span>Sair</button></div></aside><main class="main"><div class="topbar"><div class="brand-dark"><button class="mobile-back-btn btn" onclick="window.showSidebar()">← Voltar</button><div><h1 id="title">Visão Geral</h1></div></div><div class="topbar-actions"><button type="button" class="btn" style="padding:5px 10px;font-size:12px;margin-right:6px" onclick="downloadDatabaseBackup()" title="Baixar cópia completa do banco de dados SQLite ativo">Baixar Banco de Dados</button>${me?.role === 'admin' ? `<button type="button" id="btnRestartServer" class="btn danger" style="padding:5px 10px;font-size:12px;margin-right:6px" onclick="requestServerRestart()" title="Solicitar reinício do servidor na Render">↻ Reiniciar Servidor</button>` : ''}<span id="offlineIndicator" style="display:${navigator.onLine ? 'none' : 'inline-flex'};background:#e11d48;color:#fff;font-weight:700;font-size:11px;padding:3px 8px;border-radius:12px;margin-right:6px">OFFLINE</span><span class="badge">${esc(ROLE_LABELS[me?.role] || me?.role || 'Administrador')}</span></div></div><div id="view"></div></main></div><div id="toast" class="toast"></div>` }
async function render() { if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => { }); Realtime.init((type, payload) => refreshCurrentViewSilently(type, payload)); document.body.innerHTML = shell(); window.showSidebar = () => document.querySelector('.app').classList.remove('view-open'); document.querySelectorAll('[data-view]').forEach(b => b.onclick = () => { document.querySelector('.app').classList.add('view-open'); show(b.dataset.view) }); const h = location.hash.slice(1); if (h && window.innerWidth <= 800) document.querySelector('.app').classList.add('view-open'); await show(h || 'home'); if (typeof window.startWebDeliveryReviewMonitor === 'function') window.startWebDeliveryReviewMonitor(); }
let _showSeq = 0; async function show(view) { const seq = ++_showSeq; document.querySelectorAll('[data-view]').forEach(b => b.classList.toggle('active', b.dataset.view === view)); $('#title').textContent = ({ home: 'Visão Geral', products: 'Catálogo', stock: 'Estoque Inteligente', clients: 'Clientes & CRM', orders: 'Pedidos', users: 'Usuários', sellers: 'Vendedores', logistics: 'Logística', suppliers: 'Fornecedores', inbound: 'Compra e Recebimento de Mercadorias', reports: 'Relatórios', store: 'Loja Online', audit: 'Auditoria', prices: 'Tabelas de preço', ai: 'IA Administrativa' })[view] || view; location.hash = view; const org = $('#view'); if (!org) return; org.innerHTML = '<div class="panel">Carregando...</div>'; const v = new Proxy(org, { set(t, p, val) { if (seq !== _showSeq) return true; t[p] = val; return true }, get(t, p) { const val = t[p]; return typeof val === 'function' ? val.bind(t) : val } }); try { if (view === 'home') return await home(v); if (view === 'products') return await products(v); if (view === 'prices') return await prices(v); if (view === 'store') return await storeSettings(v); if (view === 'stock') return await stock(v); if (view === 'clients') return await clients(v); if (view === 'orders') return await orders(v); if (view === 'users') return await users(v); if (view === 'sellers') return await sellers(v); if (view === 'logistics') return await logistics(v); if (view === 'suppliers') return await suppliers(v); if (view === 'inbound') return await inbound(v); if (view === 'reports') return await reports(v); if (view === 'audit') return await auditView(v); if (view === 'ai') return await ai(v) } catch (e) { if (seq === _showSeq) org.innerHTML = `<div class="panel">Erro: ${esc(e.message)}</div>` } }
/* ==========================================================================
   SISTEMA UNIFICADO DE FILTROS DE PERÍODO (XV_PERIOD_FILTER)
   ========================================================================== */
window.XV_MONTHS = [
  { val: 1, name: 'Janeiro', abbrev: 'Jan' },
  { val: 2, name: 'Fevereiro', abbrev: 'Fev' },
  { val: 3, name: 'Março', abbrev: 'Mar' },
  { val: 4, name: 'Abril', abbrev: 'Abr' },
  { val: 5, name: 'Maio', abbrev: 'Mai' },
  { val: 6, name: 'Junho', abbrev: 'Jun' },
  { val: 7, name: 'Julho', abbrev: 'Jul' },
  { val: 8, name: 'Agosto', abbrev: 'Ago' },
  { val: 9, name: 'Setembro', abbrev: 'Set' },
  { val: 10, name: 'Outubro', abbrev: 'Out' },
  { val: 11, name: 'Novembro', abbrev: 'Nov' },
  { val: 12, name: 'Dezembro', abbrev: 'Dez' }
];

window.formatDateToBrl = function (isoStr) {
  if (!isoStr || typeof isoStr !== 'string') return '';
  const parts = isoStr.split('-');
  if (parts.length === 3) return `${parts[2]}/${parts[1]}/${parts[0]}`;
  return isoStr;
};

window.calculatePeriodRange = function (st) {
  const now = new Date();
  const curY = now.getFullYear();
  const curM = now.getMonth() + 1;
  const curD = now.getDate();

  const mode = st?.mode || 'semana';
  const year = parseInt(st?.year, 10) || curY;
  const month = parseInt(st?.month, 10) || curM;

  if (mode === 'dia') {
    const todayIso = new Date().toISOString().slice(0, 10);
    const selectedDate = st?.date || (st?.inicio && /^\d{4}-\d{2}-\d{2}$/.test(st.inicio) ? st.inicio : todayIso);
    const label = `Dia ${window.formatDateToBrl(selectedDate)}`;
    return { mode: 'dia', date: selectedDate, inicio: selectedDate, fim: selectedDate, label };
  }

  if (mode === 'geral') {
    return {
      mode: 'geral',
      inicio: '',
      fim: '',
      label: 'Todo o histórico registrado'
    };
  }

  if (mode === 'personalizado') {
    const inicio = st?.inicio || '';
    const fim = st?.fim || '';
    let label = 'Período Personalizado';
    if (inicio && fim) {
      label = `${window.formatDateToBrl(inicio)} até ${window.formatDateToBrl(fim)}`;
    } else if (inicio) {
      label = `A partir de ${window.formatDateToBrl(inicio)}`;
    } else if (fim) {
      label = `Até ${window.formatDateToBrl(fim)}`;
    }
    return { mode: 'personalizado', inicio, fim, label };
  }

  if (mode === 'mes') {
    const mm = String(month).padStart(2, '0');
    const lastDay = new Date(year, month, 0).getDate();
    const inicio = `${year}-${mm}-01`;
    const fim = `${year}-${mm}-${String(lastDay).padStart(2, '0')}`;
    const mObj = window.XV_MONTHS[month - 1] || { name: `Mês ${month}` };
    const label = `${mObj.name} de ${year} (${window.formatDateToBrl(inicio)} a ${window.formatDateToBrl(fim)})`;
    return { mode: 'mes', year, month, inicio, fim, label };
  }

  if (mode === 'semana') {
    const mm = String(month).padStart(2, '0');
    const lastDay = new Date(year, month, 0).getDate();
    let week = parseInt(st?.week, 10);
    if (!week || week < 1 || week > 5) {
      if (year === curY && month === curM) {
        week = Math.min(5, Math.ceil(curD / 7));
      } else {
        week = 1;
      }
    }
    const dStart = (week - 1) * 7 + 1;
    const dEnd = Math.min(lastDay, week * 7);
    const inicio = `${year}-${mm}-${String(dStart).padStart(2, '0')}`;
    const fim = `${year}-${mm}-${String(dEnd).padStart(2, '0')}`;
    const mObj = window.XV_MONTHS[month - 1] || { name: `Mês ${month}` };
    const label = `Semana ${week} de ${mObj.name}/${year} (${window.formatDateToBrl(inicio)} a ${window.formatDateToBrl(fim)})`;
    return { mode: 'semana', year, month, week, inicio, fim, label };
  }

  return { mode: 'geral', inicio: '', fim: '', label: 'Todo o histórico' };
};

window.getDefaultPeriodState = function () {
  const now = new Date();
  const curY = now.getFullYear();
  const curM = now.getMonth() + 1;
  const curD = now.getDate();
  const curWeek = Math.min(5, Math.ceil(curD / 7));
  const st = {
    mode: 'semana',
    year: curY,
    month: curM,
    week: curWeek,
    inicio: '',
    fim: '',
    date: now.toISOString().slice(0, 10)
  };
  const calc = window.calculatePeriodRange(st);
  st.inicio = calc.inicio;
  st.fim = calc.fim;
  st.label = calc.label;
  return st;
};

window._xvFilters = window._xvFilters || {};

window.renderPeriodFilterComponent = function (filterId, state, onApplyCallbackName) {
  window._xvFilters[filterId] = Object.assign({}, window.getDefaultPeriodState(), state || {});
  const cur = window._xvFilters[filterId];
  const calc = window.calculatePeriodRange(cur);
  cur.inicio = calc.inicio;
  cur.fim = calc.fim;
  cur.label = calc.label;

  const nowYear = new Date().getFullYear();
  const years = [nowYear + 1, nowYear, nowYear - 1, nowYear - 2, nowYear - 3];

  let subControlsHtml = '';

  if (cur.mode === 'dia') {
    const todayIso = new Date().toISOString().slice(0, 10);
    const curDate = cur.date || cur.inicio || todayIso;
    subControlsHtml = `
      <div style="display:flex;align-items:center;flex-wrap:wrap;gap:12px">
        <div style="display:flex;align-items:center;gap:8px">
          <label style="font-size:12px;color:#061a4f;font-weight:800">Dia Desejado (ex: 24/10/2026):</label>
          <input type="date" value="${curDate}" class="field-input" style="padding:6px 12px;font-size:13px;font-weight:750;background:#ffffff;color:#061a4f;border:1px solid #cbd5e1;border-radius:7px" onchange="window.onPfcFieldChange('${filterId}','date',this.value,'${onApplyCallbackName}')">
        </div>
        <div class="actions" style="display:inline-flex;gap:6px">
          <button type="button" class="btn" style="font-size:11px;padding:6px 12px;border-radius:6px;background:${curDate === todayIso ? 'var(--xv-orange,#fd5e02)' : '#ffffff'};color:${curDate === todayIso ? '#ffffff' : '#061a4f'};border:1px solid ${curDate === todayIso ? 'var(--xv-orange,#fd5e02)' : '#cbd5e1'};font-weight:800" onclick="window.onPfcFieldChange('${filterId}','date','${todayIso}','${onApplyCallbackName}')">
            Hoje (${window.formatDateToBrl(todayIso)})
          </button>
          ${(() => {
        const yest = new Date();
        yest.setDate(yest.getDate() - 1);
        const yestIso = yest.toISOString().slice(0, 10);
        return `
              <button type="button" class="btn" style="font-size:11px;padding:6px 12px;border-radius:6px;background:${curDate === yestIso ? 'var(--xv-orange,#fd5e02)' : '#ffffff'};color:${curDate === yestIso ? '#ffffff' : '#061a4f'};border:1px solid ${curDate === yestIso ? 'var(--xv-orange,#fd5e02)' : '#cbd5e1'};font-weight:800" onclick="window.onPfcFieldChange('${filterId}','date','${yestIso}','${onApplyCallbackName}')">
                Ontem (${window.formatDateToBrl(yestIso)})
              </button>
            `;
      })()}
        </div>
      </div>
    `;
  } else if (cur.mode === 'semana') {
    const curWeek = parseInt(cur.week, 10) || 1;
    subControlsHtml = `
      <div style="display:flex;align-items:center;flex-wrap:wrap;gap:12px">
        <div style="display:flex;align-items:center;gap:6px">
          <label style="font-size:12px;color:#061a4f;font-weight:800">Ano:</label>
          <select style="background:#ffffff;color:#061a4f;border:1px solid #cbd5e1;border-radius:6px;padding:6px 10px;font-size:12px;font-weight:750" onchange="window.onPfcFieldChange('${filterId}','year',this.value,'${onApplyCallbackName}')">
            ${years.map(y => `<option value="${y}" ${cur.year == y ? 'selected' : ''}>${y}</option>`).join('')}
          </select>
        </div>
        <div style="display:flex;align-items:center;gap:6px">
          <label style="font-size:12px;color:#061a4f;font-weight:800">Mês:</label>
          <select style="background:#ffffff;color:#061a4f;border:1px solid #cbd5e1;border-radius:6px;padding:6px 10px;font-size:12px;font-weight:750" onchange="window.onPfcFieldChange('${filterId}','month',this.value,'${onApplyCallbackName}')">
            ${window.XV_MONTHS.map(m => `<option value="${m.val}" ${cur.month == m.val ? 'selected' : ''}>${String(m.val).padStart(2, '0')} - ${m.name}</option>`).join('')}
          </select>
        </div>
        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
          <label style="font-size:12px;color:#061a4f;font-weight:800">Semana do Mês:</label>
          <div class="actions" style="display:inline-flex;gap:4px">
            ${[1, 2, 3, 4, 5].map(w => {
      const mm = String(cur.month).padStart(2, '0');
      const lastDay = new Date(cur.year, cur.month, 0).getDate();
      const d1 = (w - 1) * 7 + 1;
      const d2 = Math.min(lastDay, w * 7);
      const isAct = curWeek === w;
      return `<button type="button" class="btn ${isAct ? 'primary' : ''}" style="font-size:11px;padding:5px 9px;border-radius:6px;background:${isAct ? 'var(--xv-orange,#fd5e02)' : '#ffffff'};color:${isAct ? '#ffffff' : '#061a4f'};border:1px solid ${isAct ? 'var(--xv-orange,#fd5e02)' : '#cbd5e1'};font-weight:800" title="${String(d1).padStart(2, '0')}/${mm} a ${String(d2).padStart(2, '0')}/${mm}" onclick="window.onPfcFieldChange('${filterId}','week',${w},'${onApplyCallbackName}')">Sem ${w} (${String(d1).padStart(2, '0')}-${String(d2).padStart(2, '0')})</button>`;
    }).join('')}
          </div>
        </div>
      </div>
    `;
  } else if (cur.mode === 'mes') {
    subControlsHtml = `
      <div>
        <div style="display:flex;align-items:center;gap:10px;margin-bottom:8px">
          <label style="font-size:12px;color:#061a4f;font-weight:800">Ano Desejado:</label>
          <select style="background:#ffffff;color:#061a4f;border:1px solid #cbd5e1;border-radius:6px;padding:5px 10px;font-size:12px;font-weight:750" onchange="window.onPfcFieldChange('${filterId}','year',this.value,'${onApplyCallbackName}')">
            ${years.map(y => `<option value="${y}" ${cur.year == y ? 'selected' : ''}>${y}</option>`).join('')}
          </select>
          <small style="color:#64748b;font-size:11px;font-weight:600">Selecione qualquer um dos 12 meses abaixo:</small>
        </div>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(72px,1fr));gap:6px">
          ${window.XV_MONTHS.map(m => {
      const isAct = cur.month == m.val;
      return `
              <button type="button" class="btn ${isAct ? 'primary' : ''}" style="font-size:11px;padding:6px 2px;text-align:center;border-radius:6px;background:${isAct ? 'var(--xv-orange,#fd5e02)' : '#ffffff'};color:${isAct ? '#ffffff' : '#061a4f'};border:1px solid ${isAct ? 'var(--xv-orange,#fd5e02)' : '#cbd5e1'};font-weight:800" onclick="window.onPfcFieldChange('${filterId}','month',${m.val},'${onApplyCallbackName}')">
                ${m.abbrev}
              </button>
            `;
    }).join('')}
        </div>
      </div>
    `;
  } else if (cur.mode === 'personalizado') {
    subControlsHtml = `
      <div style="display:flex;align-items:flex-end;flex-wrap:wrap;gap:12px">
        <div class="field" style="margin:0">
          <label style="font-size:11px;color:#061a4f;font-weight:800">Data de Início (ex: 00/00/0000):</label>
          <input type="date" id="${filterId}_dtInicio" value="${cur.inicio || ''}" class="field-input" style="padding:6px 10px;font-size:12px;font-weight:750;background:#ffffff;color:#061a4f;border:1px solid #cbd5e1;border-radius:6px">
        </div>
        <div class="field" style="margin:0">
          <label style="font-size:11px;color:#061a4f;font-weight:800">Data de Término (ex: 00/00/0000):</label>
          <input type="date" id="${filterId}_dtFim" value="${cur.fim || ''}" class="field-input" style="padding:6px 10px;font-size:12px;font-weight:750;background:#ffffff;color:#061a4f;border:1px solid #cbd5e1;border-radius:6px">
        </div>
        <button type="button" class="btn primary" style="padding:7px 16px;font-size:12px;background:var(--xv-orange,#fd5e02);color:#ffffff;border:1px solid var(--xv-orange,#fd5e02);border-radius:6px;display:flex;align-items:center;gap:6px;font-weight:800" onclick="window.onPfcApplyCustom('${filterId}','${onApplyCallbackName}')">
          <span>🔍</span> Aplicar Período
        </button>
      </div>
    `;
  } else if (cur.mode === 'geral') {
    subControlsHtml = `
      <div style="color:#061a4f;font-size:12px;display:flex;align-items:center;gap:8px;font-weight:600">
        <span style="font-size:16px">🌐</span>
        <span>Exibindo <strong style="color:#061a4f">todo o histórico acumulado</strong> registrado no sistema sem restrição de datas.</span>
      </div>
    `;
  }

  return `
    <div class="panel xv-period-widget" id="${filterId}_box" style="margin-bottom:14px;background:#ffffff;border:1px solid var(--xv-brand-line,#dfe6ef);border-radius:12px;padding:14px 18px;box-shadow:0 4px 16px rgba(6,26,79,0.06)">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:12px">
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
          <span style="font-size:18px">📅</span>
          <strong style="font-size:14px;color:#061a4f;letter-spacing:-0.2px;font-weight:850">Filtro de Período</strong>
          <span class="badge" style="background:rgba(253,94,2,0.12);border:1px solid rgba(253,94,2,0.3);color:var(--xv-orange,#fd5e02);font-weight:800;font-size:12px;padding:4px 10px">
            ${calc.label}
          </span>
        </div>
        <div class="actions" style="display:flex;gap:5px;flex-wrap:wrap">
          <button type="button" class="btn ${cur.mode === 'dia' ? 'primary' : ''}" style="font-size:11px;padding:5px 11px;border-radius:7px;background:${cur.mode === 'dia' ? 'var(--xv-orange,#fd5e02)' : '#ffffff'};color:${cur.mode === 'dia' ? '#ffffff' : '#061a4f'};border:1px solid ${cur.mode === 'dia' ? 'var(--xv-orange,#fd5e02)' : '#cbd5e1'};font-weight:800" onclick="window.onPfcSetMode('${filterId}','dia','${onApplyCallbackName}')">
            🗓️ Dia
          </button>
          <button type="button" class="btn ${cur.mode === 'semana' ? 'primary' : ''}" style="font-size:11px;padding:5px 11px;border-radius:7px;background:${cur.mode === 'semana' ? 'var(--xv-orange,#fd5e02)' : '#ffffff'};color:${cur.mode === 'semana' ? '#ffffff' : '#061a4f'};border:1px solid ${cur.mode === 'semana' ? 'var(--xv-orange,#fd5e02)' : '#cbd5e1'};font-weight:800" onclick="window.onPfcSetMode('${filterId}','semana','${onApplyCallbackName}')">
            📅 Semana
          </button>
          <button type="button" class="btn ${cur.mode === 'mes' ? 'primary' : ''}" style="font-size:11px;padding:5px 11px;border-radius:7px;background:${cur.mode === 'mes' ? 'var(--xv-orange,#fd5e02)' : '#ffffff'};color:${cur.mode === 'mes' ? '#ffffff' : '#061a4f'};border:1px solid ${cur.mode === 'mes' ? 'var(--xv-orange,#fd5e02)' : '#cbd5e1'};font-weight:800" onclick="window.onPfcSetMode('${filterId}','mes','${onApplyCallbackName}')">
            📆 Mês
          </button>
          <button type="button" class="btn ${cur.mode === 'personalizado' ? 'primary' : ''}" style="font-size:11px;padding:5px 11px;border-radius:7px;background:${cur.mode === 'personalizado' ? 'var(--xv-orange,#fd5e02)' : '#ffffff'};color:${cur.mode === 'personalizado' ? '#ffffff' : '#061a4f'};border:1px solid ${cur.mode === 'personalizado' ? 'var(--xv-orange,#fd5e02)' : '#cbd5e1'};font-weight:800" onclick="window.onPfcSetMode('${filterId}','personalizado','${onApplyCallbackName}')">
            ⚙️ Personalizado
          </button>
          <button type="button" class="btn ${cur.mode === 'geral' ? 'primary' : ''}" style="font-size:11px;padding:5px 11px;border-radius:7px;background:${cur.mode === 'geral' ? 'var(--xv-orange,#fd5e02)' : '#ffffff'};color:${cur.mode === 'geral' ? '#ffffff' : '#061a4f'};border:1px solid ${cur.mode === 'geral' ? 'var(--xv-orange,#fd5e02)' : '#cbd5e1'};font-weight:800" onclick="window.onPfcSetMode('${filterId}','geral','${onApplyCallbackName}')">
            🌐 Geral
          </button>
        </div>
      </div>
      <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:12px 14px">
        ${subControlsHtml}
      </div>
    </div>
  `;
};

window.onPfcSetMode = function (filterId, mode, callbackName) {
  const cur = window._xvFilters[filterId] || window.getDefaultPeriodState();
  cur.mode = mode;
  if (mode === 'dia' && !cur.date) {
    cur.date = new Date().toISOString().slice(0, 10);
  }
  const calc = window.calculatePeriodRange(cur);
  cur.inicio = calc.inicio;
  cur.fim = calc.fim;
  cur.label = calc.label;
  if (typeof window[callbackName] === 'function') {
    window[callbackName](cur);
  }
};

window.onPfcFieldChange = function (filterId, field, val, callbackName) {
  const cur = window._xvFilters[filterId] || window.getDefaultPeriodState();
  cur[field] = val;
  if (field === 'date') {
    cur.inicio = val;
    cur.fim = val;
  }
  const calc = window.calculatePeriodRange(cur);
  cur.inicio = calc.inicio;
  cur.fim = calc.fim;
  cur.label = calc.label;
  if (typeof window[callbackName] === 'function') {
    window[callbackName](cur);
  }
};

window.onPfcApplyCustom = function (filterId, callbackName) {
  const cur = window._xvFilters[filterId] || window.getDefaultPeriodState();
  const inp1 = document.getElementById(filterId + '_dtInicio');
  const inp2 = document.getElementById(filterId + '_dtFim');
  cur.inicio = inp1 ? inp1.value : '';
  cur.fim = inp2 ? inp2.value : '';
  cur.mode = 'personalizado';
  const calc = window.calculatePeriodRange(cur);
  cur.label = calc.label;
  if (typeof window[callbackName] === 'function') {
    window[callbackName](cur);
  }
};

window.onHomePeriodChanged = async function (st) {
  window._homePeriodState = st;
  const v = document.getElementById('view');
  if (v) await home(v);
};

window.onReportsPeriodChanged = async function (st) {
  window._reportsPeriodState = st;
  const v = document.getElementById('view');
  if (v) await reports(v, st);
};

window.onProfitModalPeriodChanged = async function (st) {
  window._profitModalPeriodState = st;
  await renderProfitReportModalContent(st);
};

async function home(v) {
  window._homePeriodState = window._homePeriodState || window.getDefaultPeriodState();
  const st = window._homePeriodState;
  const calc = window.calculatePeriodRange(st);
  st.inicio = calc.inicio;
  st.fim = calc.fim;
  st.label = calc.label;

  const qParams = [];
  if (st.inicio) qParams.push('inicio=' + encodeURIComponent(st.inicio));
  if (st.fim) qParams.push('fim=' + encodeURIComponent(st.fim));
  if (st.mode) qParams.push('periodo=' + encodeURIComponent(st.mode));
  const qStr = qParams.length ? '?' + qParams.join('&') : '';

  const d = await api('/api/dashboard' + qStr);
  window._dashboardData = d;

  const cards = [
    ['🛍', 'Pedidos hoje', d.pedidosHoje],
    ['●', 'Pendentes', d.pendentes],
    ['●', 'Separação', d.separacao],
    ['🚚', 'Em rota', d.rota],
    ['✓', 'Concluídos no período', d.concluidos],
    ['R$', 'Faturamento no período', `${brl(d.faturamento)}`],
    ['💰', 'Lucro Real no período', `${brl(d.lucroReal || 0)}`],
    ['▪', 'Produtos', d.produtos],
    ['!', 'Estoque baixo', d.criticos],
    ['♣', 'Clientes', d.clientes],
    ['♣', 'Vendedores', d.vendedores]
  ];
  const kan = [
    ['PENDENTE', d.pendentes, 'status-pendente'],
    ['SEPARACAO', d.separacao, 'status-separacao'],
    ['ROTA', d.rota, 'status-rota'],
    ['CONCLUIDO', d.concluidos, 'status-concluido']
  ];

  window.renderModalidadeRanking = function (periodo = 'geral') {
    window._currentModalidadePeriodo = periodo;
    const db = window._dashboardData || d;
    const rawList = db.vendasPorOrigem || [];
    const originLabels = { VENDEDOR: 'Vendedor Externo', BALCAO: 'Frente de Loja / Caixa', WEB: 'Loja Online' };
    const originsData = rawList.reduce((acc, x) => ({ ...acc, [x.origem]: x }), {});
    const origensList = ['VENDEDOR', 'BALCAO', 'WEB'].map(o => ({
      origem: o,
      label: originLabels[o],
      pedidos: Number(originsData[o]?.pedidos || 0),
      faturamento: Number(originsData[o]?.faturamento || 0)
    })).sort((a, b) => b.faturamento - a.faturamento);
    const el = document.getElementById('modalidadeRankingContainer');
    if (!el) return;
    el.innerHTML = `
      <div class="panel-title" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px">
        <div>
          <h3 style="margin:0">Ranking de Vendas por Modalidade</h3>
          <p class="muted" style="margin:4px 0 0;font-size:12px">Período selecionado: <strong>${st.label}</strong></p>
        </div>
      </div>
      <div class="modalidade-grid">
        ${origensList.map((x, idx) => `
          <div class="modalidade-col">
            <div class="kanban-head">
              <span style="display:inline-flex;align-items:center;gap:8px">
                <span class="dot" style="width:8px;height:8px;border-radius:50%;background:var(--xv-brand-orange,#fd5e02);box-shadow:0 0 0 3px rgba(244,90,8,0.12);flex-shrink:0"></span>
                <span>${x.label}</span>
              </span>
              <span class="badge" style="font-size:11px;padding:3px 8px;font-weight:750">${idx + 1}º Lugar</span>
            </div>
            <div class="kanban-card" style="flex:1;display:flex;flex-direction:column;justify-content:center;align-items:center;text-align:center;padding:22px 16px;margin:0;background:#ffffff;border:1px solid var(--xv-brand-line,#dfe6ef);border-radius:12px;box-shadow:0 4px 12px rgba(6,26,79,0.04);box-sizing:border-box">
              <div class="v" style="font-size:26px;color:var(--xv-brand-navy,#061a4f);font-weight:850;letter-spacing:-0.5px;line-height:1.1;margin:0 0 10px 0">${brl(x.faturamento)}</div>
              <div style="margin-bottom:10px">
                <span class="badge" style="font-size:12px;font-weight:750;padding:4px 12px;background:#ffffff;border:1px solid #d8e2ec;color:#000000">${x.pedidos} pedido(s) concluído(s)</span>
              </div>
              <div style="font-size:13px;font-weight:800;color:#000000;margin:0;line-height:1.3">
                ${x.faturamento > 0 ? `${brl(x.pedidos ? x.faturamento / x.pedidos : 0)} ticket médio` : '<span style="color:#64748b;font-weight:600">Sem vendas no período</span>'}
              </div>
            </div>
          </div>
        `).join('')}
      </div>
    `;
  };

  let _topSearchDebounce = null;
  window.debounceTopProductSearch = function (val) {
    clearTimeout(_topSearchDebounce);
    _topSearchDebounce = setTimeout(() => {
      window.renderTopProdutos(window._currentTopProdutosPeriodo || 'geral', val);
    }, 260);
  };

  window.clearTopProductSearch = function () {
    window._currentTopProdutosQuery = '';
    const inp = document.getElementById('topProductSearchInput');
    if (inp) inp.value = '';
    window.renderTopProdutos(window._currentTopProdutosPeriodo || 'geral', '');
  };

  window.renderTopProdutos = async function (periodo = 'geral', query = '') {
    window._currentTopProdutosPeriodo = periodo;
    window._currentTopProdutosQuery = query;
    const container = document.getElementById('topProdutosSection');
    if (!container) return;
    const trimmedQ = (query || '').trim();
    if (!document.getElementById('topProdutosHeader')) {
      container.innerHTML = `
        <div id="topProdutosHeader" class="panel-title" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px">
          <div>
            <h3 id="topProdutosTitle" style="margin:0;display:flex;align-items:center;gap:8px">
              <span id="topProdutosIcon">🏆</span>
              <span id="topProdutosText">Top 20 Produtos Mais Vendidos</span>
            </h3>
            <p id="topProdutosSubtitle" class="muted" style="margin:4px 0 0;font-size:12px"></p>
          </div>
          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
            <div style="position:relative;display:inline-flex;align-items:center">
              <input id="topProductSearchInput" class="search" style="width:280px;padding:7px 30px 7px 12px;font-size:13px" placeholder="🔍 Consultar qualquer produto por nome ou SKU..." oninput="debounceTopProductSearch(this.value)">
              <button id="topProductClearBtn" type="button" onclick="clearTopProductSearch()" style="position:absolute;right:8px;background:none;border:none;color:#94a3b8;cursor:pointer;font-size:14px;padding:0;line-height:1;display:none" title="Limpar busca">✕</button>
            </div>
          </div>
        </div>
        <div id="topProdutosBody" style="margin-top:14px"></div>
      `;
    }
    const iconEl = document.getElementById('topProdutosIcon');
    const textEl = document.getElementById('topProdutosText');
    const subEl = document.getElementById('topProdutosSubtitle');
    const clearBtn = document.getElementById('topProductClearBtn');
    const inputEl = document.getElementById('topProductSearchInput');
    const bodyEl = document.getElementById('topProdutosBody');
    if (iconEl) iconEl.textContent = trimmedQ ? '📊' : '🏆';
    if (textEl) textEl.textContent = trimmedQ ? 'Consulta de Vendas de Produtos' : 'Top 20 Produtos Mais Vendidos';
    if (subEl) subEl.innerHTML = trimmedQ ? `Buscando por: <strong>"${esc(trimmedQ)}"</strong> · Período: <strong>${st.label}</strong>` : `Período selecionado: <strong>${st.label}</strong>`;
    if (clearBtn) clearBtn.style.display = trimmedQ ? 'inline-block' : 'none';
    if (inputEl && inputEl.value !== query && document.activeElement !== inputEl) inputEl.value = query;

    if (trimmedQ) {
      if (bodyEl) bodyEl.innerHTML = `<div class="panel" style="padding:24px;text-align:center;color:#64748b">Consultando vendas de produtos para "<strong>${esc(trimmedQ)}</strong>" (${st.label})...</div>`;
      try {
        const qp = [`q=${encodeURIComponent(trimmedQ)}`];
        if (st.inicio) qp.push(`inicio=${encodeURIComponent(st.inicio)}`);
        if (st.fim) qp.push(`fim=${encodeURIComponent(st.fim)}`);
        if (st.mode) qp.push(`periodo=${encodeURIComponent(st.mode)}`);
        const res = await api('/api/dashboard/product-sales?' + qp.join('&'));
        if (window._currentTopProdutosQuery !== query || window._currentTopProdutosPeriodo !== periodo) return;
        const items = res.items || [];
        if (!bodyEl) return;
        if (!items.length) {
          bodyEl.innerHTML = `<div style="padding:32px;text-align:center;color:#64748b;background:#f8fafc;border-radius:12px;border:1px dashed #cbd5e1">Nenhum produto cadastrado encontrado com o termo "<strong>${esc(trimmedQ)}</strong>".</div>`;
          return;
        }
        bodyEl.innerHTML = `
          <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:12px">
            ${items.map(p => `
              <div class="card" style="display:flex;gap:12px;align-items:center;padding:14px;background:#ffffff;border:1px solid var(--xv-brand-line,#dfe6ef);border-left:4px solid var(--xv-brand-orange,#fd5e02);border-radius:12px;box-shadow:0 2px 8px rgba(6,26,79,0.04)">
                <div class="catalog-product-cell" style="flex-shrink:0">
                  ${p.foto_url ? `<img class="catalog-mini-photo" src="${esc(p.foto_url)}" alt="">` : '<div class="catalog-mini-photo placeholder">XV</div>'}
                </div>
                <div style="flex:1;min-width:0">
                  <strong style="font-size:14px;display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis" title="${esc(p.nome)}">${esc(p.nome)}</strong>
                  <small class="muted" style="display:block;font-size:11px">${esc(p.sku || 'Sem SKU')} · Preço: ${brl(p.preco_base)}</small>
                  <div style="margin-top:8px;display:flex;justify-content:space-between;align-items:center;border-top:1px solid #f1f5f9;padding-top:6px">
                    <span style="font-size:13px;font-weight:850;color:var(--xv-brand-navy,#061a4f)">${p.total_vendido > 0 ? `${p.total_vendido} un vendida(s)` : '<span style="color:#64748b;font-weight:600">0 un no período</span>'}</span>
                    <span class="orange" style="font-size:13px;font-weight:800">${p.total_receita > 0 ? brl(p.total_receita) : '—'}</span>
                  </div>
                </div>
              </div>
            `).join('')}
          </div>
        `;
      } catch (err) {
        if (bodyEl) bodyEl.innerHTML = `<div style="color:#ef4444;padding:16px">Erro ao consultar produtos: ${esc(err.message)}</div>`;
      }
      return;
    }

    const topList = d.topProdutos || [];
    const chunked = [];
    for (let i = 0; i < topList.length; i += 5) chunked.push(topList.slice(i, i + 5));
    if (bodyEl) {
      bodyEl.innerHTML = chunked.length ? `
        <div class="kanban">
          ${chunked.map((chunk, idx) => `
            <div class="kanban-col">
              <div class="kanban-head">
                <span><span class="dot" style="background:var(--xv-brand-orange,#fd5e02)"></span>Top ${idx * 5 + 1} ao ${idx * 5 + chunk.length}</span>
                <span class="badge">${chunk.length}</span>
              </div>
              ${chunk.map((p, i) => `
                <div class="kanban-card" style="display:flex;gap:12px;align-items:center;padding:12px">
                  <div class="catalog-product-cell" style="flex-shrink:0">
                    ${p.foto_url ? `<img class="catalog-mini-photo" src="${esc(p.foto_url)}" alt="">` : '<div class="catalog-mini-photo placeholder">XV</div>'}
                  </div>
                  <div style="flex:1;min-width:0">
                    <strong style="display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis" title="${esc(p.nome)}">#${idx * 5 + i + 1} - ${esc(p.nome)}</strong>
                    <small class="muted" style="display:block;font-size:11px">${p.total_vendido} un vendidas</small>
                    <small class="orange" style="font-weight:750">${brl(p.total_receita)}</small>
                  </div>
                </div>
              `).join('')}
            </div>
          `).join('')}
        </div>
      ` : `<div style="padding:28px;text-align:center;color:#64748b;background:#f8fafc;border-radius:12px;border:1px dashed #cbd5e1">Nenhum produto vendido no período selecionado (${st.label}). Use o campo de busca acima para consultar qualquer produto cadastrado.</div>`;
    }
  };

  v.innerHTML = `
    ${window.renderPeriodFilterComponent('homeMasterPeriod', st, 'onHomePeriodChanged')}

    <div class="grid">
      ${cards.map(x => `
        <div class="card kpi"${x[1] === 'Lucro Real no período' ? ' style="cursor:pointer" onclick="show(\'reports\')" title="Clique para abrir os Relatórios Gerenciais & Lucratividade Real"' : x[1] === 'Estoque baixo' ? ' style="cursor:pointer" onclick="showCriticalStock()" title="Clique para ver os itens críticos no Estoque Inteligente"' : ''}>
          <div class="kpi-title"><span class="kpi-dot"></span><span>${x[1]}</span></div>
          <div class="v">${x[2]}</div>
        </div>
      `).join('')}
    </div>

    <div class="panel" style="margin-top:16px">
      <div class="panel-title">
        <h3>Fluxo operacional</h3>
        <button class="btn" onclick="show('orders')">Ver pedidos</button>
      </div>
      <div class="kanban kanban-orders">
        ${kan.map(k => `
          <div class="kanban-col">
            <div class="kanban-head">
              <span><span class="dot" style="background:var(--xv-brand-orange,#fd5e02)"></span>${k[0]}</span>
              <span class="badge">${k[1]}</span>
            </div>
            <div class="kanban-card"><strong>${k[1]} pedido(s)</strong></div>
          </div>
        `).join('')}
      </div>
    </div>

    <div class="panel" style="margin-top:16px;border-left:5px solid var(--xv-brand-orange,#fd5e02);cursor:pointer;background:linear-gradient(135deg,rgba(253,94,2,0.06) 0%,rgba(6,26,79,0.04) 100%)" onclick="show('reports')">
      <div class="panel-title" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:gap;gap:12px;margin-bottom:6px">
        <div>
          <h3 style="margin:0;display:flex;align-items:center;gap:8px">
            <span style="font-size:22px">📊</span> Relatórios Gerenciais & Lucratividade Real
          </h3>
          <p class="muted" style="margin:4px 0 0;font-size:13px">Torre de Controle · Acompanhe receita faturada, custo efetivo de mercadorias e margens de lucro por produto.</p>
        </div>
        <div class="actions" style="display:flex;gap:8px">
          <button class="btn primary" style="display:flex;align-items:center;gap:6px" onclick="event.stopPropagation();show('reports')">
            <span>📊</span> Acessar Relatórios Gerenciais
          </button>
        </div>
      </div>
    </div>

    <div class="panel" id="modalidadeRankingContainer" style="margin-top:16px"></div>
    <div class="panel" id="topProdutosSection" style="margin-top:16px"></div>
  `;

  window.renderModalidadeRanking(st.mode || 'geral');
  window.renderTopProdutos(st.mode || 'geral', '');
}
async function products(v) { const [p, c, promo] = await Promise.all([api('/api/products?limit=100000'), api('/api/categories'), api('/api/promotions')]); window.adminProducts = p; window.adminCategories = c; window.catalogCategories = c.categorias; window.catalogSubcategories = c.subcategorias; window.adminPromotions = promo; renderAdminCatalog(v) }
function isCatalogProductRecent(dt, maxDays = 21) {
  if (!dt) return false;
  const d = new Date(String(dt).trim().replace(' ', 'T'));
  if (isNaN(d.getTime())) return false;
  const diffDays = (Date.now() - d.getTime()) / (1000 * 3600 * 24);
  return diffDays >= 0 && diffDays <= maxDays;
}
function renderAdminCatalogToolbar() {
  const cats = window.adminCategories?.categorias || [];
  const subs = window.adminCategories?.subcategorias || [];
  const items = window.adminProducts?.items || [];
  const soldOutCount = items.filter(x => Number(x.esgotado)).length;
  const promoCount = items.filter(x => x.promocao_preco != null).length;
  const recentCount = items.filter(x => isCatalogProductRecent(x.created_at)).length;
  return `<div class="panel catalog-toolbar"><div class="actions"><input id="pq" class="search" placeholder="Pesquisar por nome, SKU ou código de barras" oninput="catalogFilter(this)"><button class="btn primary" onclick="newProduct()">+ Produto</button><button class="btn" onclick="newCategory()">+ Categoria</button><button class="btn" onclick="newSubcategory()">+ Subcategoria</button><button class="btn" onclick="exportCatalogPdf()">⇩ PDF do catálogo</button><button class="btn" onclick="exportPortfolioPdf('client')">Portfólio (Cliente)</button><button class="btn" onclick="exportPortfolioPdf('noprice')">Portfólio (Sem Preços)</button><button class="btn" onclick="exportPortfolioPdf('editable')">Portfólio (Editável)</button></div><div class="catalog-filters" style="display:flex;flex-wrap:wrap;gap:8px;align-items:center"><select id="catFilter" class="field-input" onchange="onAdminCatFilterChange(this.value)"><option value="">Todas as categorias</option>${cats.map(x => `<option value="${x.id}">${esc(x.nome)}</option>`).join('')}</select><select id="subFilter" class="field-input" onchange="catalogFilter()"><option value="">Todas as subcategorias</option>${subs.map(x => `<option data-cat="${x.categoria_id}" value="${x.id}">${esc(x.nome)}</option>`).join('')}</select><select id="promoFilter" class="field-input" onchange="onPromoFilterChange(this.value)" style="min-width:175px"><option value="">Todas as promoções</option><option value="PROMO">🏷 Somente Promoções (${promoCount})</option><option value="SEM_PROMO">Sem promoção (preço regular)</option></select><select id="recentFilter" class="field-input" onchange="onRecentFilterChange(this.value)" style="min-width:170px"><option value="">Todas as datas</option><option value="RECENT">⏱ Somente Recentes (${recentCount})</option><option value="RECENT_30">⏱ Últimos 30 dias</option></select><select id="soldOutFilter" class="field-input" onchange="onSoldOutFilterChange(this.value)" style="min-width:175px"><option value="">Todos os status</option><option value="ESGOTADO">⊘ Somente Esgotados (${soldOutCount})</option><option value="DISPONIVEL">✔ Somente Disponíveis</option></select><div style="display:flex;gap:6px;flex-wrap:wrap"><button type="button" id="btnQuickPromoFilter" class="btn" onclick="toggleQuickPromoFilter()" style="${promoCount > 0 ? 'border-color:#fed7aa;color:#c2410c;background:#fff7ed;' : ''}" title="Filtrar produtos com promoção ativa">🏷 Promoções (<span id="quickPromoCount">${promoCount}</span>)</button><button type="button" id="btnQuickRecentFilter" class="btn" onclick="toggleQuickRecentFilter()" style="${recentCount > 0 ? 'border-color:#bae6fd;color:#0284c7;background:#f0f9ff;' : ''}" title="Filtrar produtos adicionados recentemente">⏱ Recentes (<span id="quickRecentCount">${recentCount}</span>)</button><button type="button" id="btnQuickSoldOutFilter" class="btn" onclick="toggleQuickSoldOutFilter()" style="${soldOutCount > 0 ? 'border-color:#f5b5b5;color:#b42318;background:#fff5f5;' : ''}" title="Filtrar produtos marcados como esgotados">⊘ Esgotados (<span id="quickSoldOutCount">${soldOutCount}</span>)</button><button type="button" class="btn" onclick="clearCatalogFilters()" title="Limpar todos os filtros e buscas" style="font-size:12px;padding:6px 10px">✕ Limpar</button></div></div></div>`;
}
function onPromoFilterChange(val) {
  const btn = $('#btnQuickPromoFilter');
  if (btn) {
    if (val === 'PROMO') {
      btn.style.background = '#ea580c';
      btn.style.color = '#fff';
      btn.style.borderColor = '#ea580c';
    } else {
      const cnt = (window.adminProducts?.items || []).filter(x => x.promocao_preco != null).length;
      btn.style.background = cnt > 0 ? '#fff7ed' : '';
      btn.style.color = cnt > 0 ? '#c2410c' : '';
      btn.style.borderColor = cnt > 0 ? '#fed7aa' : '';
    }
  }
  catalogFilter();
}
function toggleQuickPromoFilter() {
  const sel = $('#promoFilter');
  if (!sel) return;
  sel.value = (sel.value === 'PROMO') ? '' : 'PROMO';
  onPromoFilterChange(sel.value);
  if (sel.value === 'PROMO') {
    const tbl = document.getElementById('catalogTable');
    if (tbl) tbl.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}
function onRecentFilterChange(val) {
  const btn = $('#btnQuickRecentFilter');
  if (btn) {
    if (val === 'RECENT' || val === 'RECENT_30') {
      btn.style.background = '#0284c7';
      btn.style.color = '#fff';
      btn.style.borderColor = '#0284c7';
    } else {
      const cnt = (window.adminProducts?.items || []).filter(x => isCatalogProductRecent(x.created_at)).length;
      btn.style.background = cnt > 0 ? '#f0f9ff' : '';
      btn.style.color = cnt > 0 ? '#0284c7' : '';
      btn.style.borderColor = cnt > 0 ? '#bae6fd' : '';
    }
  }
  catalogFilter();
}
function toggleQuickRecentFilter() {
  const sel = $('#recentFilter');
  if (!sel) return;
  sel.value = (sel.value === 'RECENT') ? '' : 'RECENT';
  onRecentFilterChange(sel.value);
  if (sel.value === 'RECENT') {
    const tbl = document.getElementById('catalogTable');
    if (tbl) tbl.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}
function onSoldOutFilterChange(val) {
  const btn = $('#btnQuickSoldOutFilter');
  if (btn) {
    if (val === 'ESGOTADO') {
      btn.style.background = '#b42318';
      btn.style.color = '#fff';
      btn.style.borderColor = '#b42318';
    } else {
      const cnt = (window.adminProducts?.items || []).filter(x => Number(x.esgotado)).length;
      btn.style.background = cnt > 0 ? '#fff5f5' : '';
      btn.style.color = cnt > 0 ? '#b42318' : '';
      btn.style.borderColor = cnt > 0 ? '#f5b5b5' : '';
    }
  }
  catalogFilter();
}
function toggleQuickSoldOutFilter() {
  const sel = $('#soldOutFilter');
  if (!sel) return;
  sel.value = (sel.value === 'ESGOTADO') ? '' : 'ESGOTADO';
  onSoldOutFilterChange(sel.value);
  if (sel.value === 'ESGOTADO') {
    const tbl = document.getElementById('catalogTable');
    if (tbl) tbl.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}
function clearCatalogFilters() {
  const pq = $('#pq'); if (pq) pq.value = '';
  const catSel = $('#catFilter'); if (catSel) { catSel.value = ''; onAdminCatFilterChange(''); }
  const subSel = $('#subFilter'); if (subSel) subSel.value = '';
  const pSel = $('#promoFilter'); if (pSel) { pSel.value = ''; onPromoFilterChange(''); }
  const rSel = $('#recentFilter'); if (rSel) { rSel.value = ''; onRecentFilterChange(''); }
  const sSel = $('#soldOutFilter'); if (sSel) { sSel.value = ''; onSoldOutFilterChange(''); }
  const minInput = $('#adminSubMin'); if (minInput) minInput.value = '';
  const maxInput = $('#adminSubMax'); if (maxInput) maxInput.value = '';
  catalogFilter();
}
function updateCatalogSpecialCounts() {
  const items = window.adminProducts?.items || [];
  const soldOut = items.filter(x => Number(x.esgotado)).length;
  const promo = items.filter(x => x.promocao_preco != null).length;
  const recent = items.filter(x => isCatalogProductRecent(x.created_at)).length;

  const optSoldOut = document.querySelector('#soldOutFilter option[value="ESGOTADO"]');
  if (optSoldOut) optSoldOut.textContent = `⊘ Somente Esgotados (${soldOut})`;
  const optPromo = document.querySelector('#promoFilter option[value="PROMO"]');
  if (optPromo) optPromo.textContent = `🏷 Somente Promoções (${promo})`;
  const optRecent = document.querySelector('#recentFilter option[value="RECENT"]');
  if (optRecent) optRecent.textContent = `⏱ Somente Recentes (${recent})`;

  const qSoldOut = $('#quickSoldOutCount'); if (qSoldOut) qSoldOut.textContent = soldOut;
  const qPromo = $('#quickPromoCount'); if (qPromo) qPromo.textContent = promo;
  const qRecent = $('#quickRecentCount'); if (qRecent) qRecent.textContent = recent;

  const sSoldOut = $('#catalogSoldOutSummaryCount'); if (sSoldOut) sSoldOut.textContent = soldOut;
  const sPromo = $('#catalogPromoSummaryCount'); if (sPromo) sPromo.textContent = promo;
  const sRecent = $('#catalogRecentSummaryCount'); if (sRecent) sRecent.textContent = recent;

  const btnSoldOut = $('#btnQuickSoldOutFilter');
  if (btnSoldOut && $('#soldOutFilter')?.value !== 'ESGOTADO') {
    btnSoldOut.style.background = soldOut > 0 ? '#fff5f5' : '';
    btnSoldOut.style.color = soldOut > 0 ? '#b42318' : '';
    btnSoldOut.style.borderColor = soldOut > 0 ? '#f5b5b5' : '';
  }
  const btnPromo = $('#btnQuickPromoFilter');
  if (btnPromo && $('#promoFilter')?.value !== 'PROMO') {
    btnPromo.style.background = promo > 0 ? '#fff7ed' : '';
    btnPromo.style.color = promo > 0 ? '#c2410c' : '';
    btnPromo.style.borderColor = promo > 0 ? '#fed7aa' : '';
  }
  const btnRecent = $('#btnQuickRecentFilter');
  if (btnRecent && $('#recentFilter')?.value !== 'RECENT') {
    btnRecent.style.background = recent > 0 ? '#f0f9ff' : '';
    btnRecent.style.color = recent > 0 ? '#0284c7' : '';
    btnRecent.style.borderColor = recent > 0 ? '#bae6fd' : '';
  }
}
function updateCatalogSoldOutCounts() { updateCatalogSpecialCounts(); }
function onAdminCatFilterChange(catId) { const subSel = document.getElementById('subFilter'); if (subSel) { subSel.querySelectorAll('option[data-cat]').forEach(opt => { opt.hidden = !!catId && opt.dataset.cat !== catId }); if (subSel.selectedOptions[0]?.hidden) subSel.value = '' } catalogFilter() }
function renderAdminCatalog(v) {
  window.adminCurrentCatId = ''; window.adminCurrentSubId = '';
  const p = window.adminProducts; const c = window.adminCategories; const promo = window.adminPromotions; const cats = c.categorias;
  const items = p.items || [];
  const promoCount = items.filter(x => x.promocao_preco != null).length;
  const recentCount = items.filter(x => isCatalogProductRecent(x.created_at)).length;
  const soldOutCount = items.filter(x => Number(x.esgotado)).length;
  const catCards = cats.length ? `<div class="grid" style="margin-top:14px;margin-bottom:24px;">${cats.map(cat => { const count = (p.items || []).filter(x => x.categoria_id === cat.id).length; const subCount = c.subcategorias.filter(s => s.categoria_id === cat.id).length; return `<div class="card" style="cursor:pointer;position:relative" onclick="adminSubcategorias('${cat.id}')"><div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px"><h3 style="margin:0">${esc(cat.nome)}</h3><div style="display:flex;gap:4px;flex-shrink:0" onclick="event.stopPropagation()"><button class="btn" style="padding:4px 8px;font-size:12px" title="Editar categoria" onclick="editCategory(parseJsonArg('${jsonArg(cat)}'))">✏</button><button class="btn" style="padding:4px 8px;font-size:12px;color:#b42318" title="Excluir categoria" onclick="deleteCategory('${cat.id}',parseJsonArg('${jsonArg(cat.nome)}'))">🗑</button></div></div><p class="muted" style="margin-top:8px">${count} produtos · ${subCount} subcategorias</p></div>` }).join('')}</div>` : '';
  v.innerHTML = `${renderAdminCatalogToolbar()}<div class="catalog-summary"><span><b>${p.total}</b> produtos ativos</span><span><b>${cats.length}</b> categorias</span><span><b>${c.subcategorias.length}</b> subdivisões</span><span style="cursor:pointer;${promoCount > 0 ? 'border-color:#fed7aa;color:#c2410c;background:#fff7ed;' : ''}" onclick="toggleQuickPromoFilter()" title="Clique para filtrar produtos em promoção"><b id="catalogPromoSummaryCount">${promoCount}</b> em promoção 🏷</span><span style="cursor:pointer;${recentCount > 0 ? 'border-color:#bae6fd;color:#0284c7;background:#f0f9ff;' : ''}" onclick="toggleQuickRecentFilter()" title="Clique para filtrar produtos adicionados recentemente"><b id="catalogRecentSummaryCount">${recentCount}</b> recente(s) ⏱</span><span style="cursor:pointer;${soldOutCount > 0 ? 'border-color:#f5b5b5;color:#b42318;background:#fff5f5;' : ''}" onclick="toggleQuickSoldOutFilter()" title="Clique para filtrar somente produtos esgotados"><b id="catalogSoldOutSummaryCount">${soldOutCount}</b> esgotado(s) ⊘</span></div><div class="panel-title" style="margin-top:16px;"><h2>Categorias do Catálogo</h2></div>${catCards}<div class="panel-title" style="margin-top:24px;"><h2>Todos os Produtos</h2></div><div id="catalogTable" class="tablewrap"><table class="table"><thead><tr><th>Produto</th><th>SKU</th><th>Categoria</th><th>Subcategoria</th><th>Preço</th><th>Promoção</th><th>Ações</th></tr></thead><tbody>${p.items.map(x => catalogRow(x)).join('')}</tbody></table></div><div class="panel category-panel" style="margin-top:24px"><div class="panel-title" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px"><div><h3>Estrutura do catálogo</h3><span class="badge">Editável pela Torre</span></div><div class="actions" style="display:flex;gap:8px"><button class="btn" onclick="newCategory()">+ Categoria</button><button class="btn" onclick="newSubcategory()">+ Subcategoria</button></div></div><div class="category-tree">${cats.map(cat => { const subs = c.subcategorias.filter(s => s.categoria_id === cat.id); return `<div class="category-node" style="display:flex;flex-direction:column;gap:10px;align-items:stretch"><div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap"><div><strong style="font-size:15px">${esc(cat.nome)}</strong><small>${esc(cat.descricao || 'Sem descrição')}</small></div><div class="category-actions" style="display:flex;gap:6px"><button class="btn" style="padding:4px 8px;font-size:12px" onclick="editCategory(parseJsonArg('${jsonArg(cat)}'))">✏ Editar</button><button class="btn" style="padding:4px 8px;font-size:12px;color:#b42318" onclick="deleteCategory('${cat.id}',parseJsonArg('${jsonArg(cat.nome)}'))">🗑 Excluir</button><button class="btn primary" style="padding:4px 8px;font-size:12px" onclick="newSubcategory('${cat.id}')">+ Subcategoria</button></div></div><div style="display:flex;flex-wrap:wrap;gap:8px;padding-top:8px;border-top:1px solid #1e2c40"><span class="muted" style="font-size:11px;align-self:center;text-transform:uppercase;letter-spacing:0.5px">Subcategorias:</span>${subs.length ? subs.map(s => `<span class="badge" style="display:inline-flex;align-items:center;gap:6px;padding:4px 10px;background:#f1f5f9;border:1px solid #cbd5e1;color:#000000;font-size:12px"><span>${esc(s.nome)}</span><button type="button" title="Editar subcategoria" style="background:none;border:none;color:#94a3b8;cursor:pointer;padding:0 2px;font-size:12px" onmouseover="this.style.color='#f97316'" onmouseout="this.style.color='#94a3b8'" onclick="editSubcategory(parseJsonArg('${jsonArg(s)}'))">✏</button><button type="button" title="Excluir subcategoria" style="background:none;border:none;color:#f87171;cursor:pointer;padding:0 2px;font-size:12px" onmouseover="this.style.color='#ef4444'" onmouseout="this.style.color='#f87171'" onclick="deleteSubcategory('${s.id}',parseJsonArg('${jsonArg(s.nome)}'),'${cat.id}')">✕</button></span>`).join('') : '<span class="muted" style="font-size:12px">Sem subdivisões</span>'}</div></div>` }).join('')}</div></div>`;
}
function adminSubcategorias(catId) { const v = $('#view'); window.adminCurrentCatId = catId; window.adminCurrentSubId = ''; const cat = window.adminCategories.categorias.find(c => c.id === catId); const subs = window.adminCategories.subcategorias.filter(s => s.categoria_id === catId); const p = window.adminProducts; const catItems = (p.items || []).filter(x => x.categoria_id === catId); v.innerHTML = `${renderAdminCatalogToolbar()}<div class="mobile-nav" style="margin-bottom:14px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px"><button class="btn" onclick="renderAdminCatalog(document.getElementById('view'))">← Voltar a Todas as Categorias</button><div style="display:flex;gap:6px">${cat ? `<button class="btn" onclick="editCategory(parseJsonArg('${jsonArg(cat)}'))">✏ Editar Categoria</button><button class="btn" style="color:#b42318" onclick="deleteCategory('${cat.id}',parseJsonArg('${jsonArg(cat.nome)}'))">🗑 Excluir Categoria</button>` : ''}<button class="btn primary" onclick="newSubcategory('${catId}')">+ Nova Subcategoria</button></div></div><div class="panel-title"><h2>Categoria: ${esc(cat?.nome || '')}</h2><span class="badge">${catItems.length} produtos cadastrados</span></div><div class="grid" style="margin-top:14px;margin-bottom:24px;"><div class="card" style="cursor:pointer;border-left:4px solid #f97316" onclick="adminProdutosSub('','Todos os Produtos (${catItems.length})','${catId}')"><h3>Todos os Produtos</h3><p class="muted">Exibir todos os ${catItems.length} produtos desta categoria</p></div>${subs.length ? subs.map(s => { const count = (p.items || []).filter(x => x.subcategoria_id === s.id).length; return `<div class="card" style="cursor:pointer;position:relative" onclick="adminProdutosSub('${s.id}','${esc(s.nome).replace(/'/g, "\\'").replace(/"/g, "&quot;")}','${catId}')"><div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px"><h3 style="margin:0">${esc(s.nome)}</h3><div style="display:flex;gap:4px;flex-shrink:0" onclick="event.stopPropagation()"><button class="btn" style="padding:4px 8px;font-size:12px" title="Editar subcategoria" onclick="editSubcategory(parseJsonArg('${jsonArg(s)}'))">✏</button><button class="btn" style="padding:4px 8px;font-size:12px;color:#b42318" title="Excluir subcategoria" onclick="deleteSubcategory('${s.id}',parseJsonArg('${jsonArg(s.nome)}'),'${catId}')">🗑</button></div></div><p class="muted" style="margin-top:8px">${count} produtos</p></div>` }).join('') : '<p class="muted">Nenhuma subcategoria encontrada.</p>'}</div><div class="panel-title" style="margin-top:20px"><h2>Produtos em ${esc(cat?.nome || '')}</h2></div><div id="catalogTable" class="tablewrap"><table class="table"><thead><tr><th>Produto</th><th>SKU</th><th>Categoria</th><th>Subcategoria</th><th>Preço</th><th>Promoção</th><th>Ações</th></tr></thead><tbody>${catItems.map(x => catalogRow(x)).join('')}</tbody></table></div>`; const cf = $('#catFilter'); if (cf) { cf.value = catId; onAdminCatFilterChange(catId) } }
function adminProdutosSub(subId, subName, catId) { const v = $('#view'); window.adminCurrentSubId = subId; window.adminCurrentCatId = catId; const p = window.adminProducts; const sub = subId ? (window.adminCategories?.subcategorias || []).find(s => s.id === subId) : null; const items = (p.items || []).filter(x => { if (catId && x.categoria_id !== catId) return false; if (subId && x.subcategoria_id !== subId) return false; return true }); v.innerHTML = `${renderAdminCatalogToolbar()}<div class="mobile-nav" style="margin-bottom:14px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px"><div style="display:flex;gap:8px"><button class="btn" onclick="adminSubcategorias('${catId || ''}')">← Subcategorias</button><button class="btn" onclick="renderAdminCatalog(document.getElementById('view'))">🏠 Catálogo Geral</button></div>${sub ? `<div style="display:flex;gap:6px"><button class="btn" onclick="editSubcategory(parseJsonArg('${jsonArg(sub)}'))">✏ Editar Subcategoria</button><button class="btn" style="color:#b42318" onclick="deleteSubcategory('${sub.id}',parseJsonArg('${jsonArg(sub.nome)}'),'${catId}')">🗑 Excluir Subcategoria</button></div>` : ''}</div><div class="panel-title"><h2>${esc(subName)}</h2><span class="badge">${items.length} produtos</span></div><div class="form" style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:14px;"><div class="field"><label>Menor preço</label><input type="number" step="0.01" id="adminSubMin" class="search" placeholder="R$ 0,00" oninput="catalogFilter()"></div><div class="field"><label>Maior preço</label><input type="number" step="0.01" id="adminSubMax" class="search" placeholder="Sem limite" oninput="catalogFilter()"></div></div><div id="catalogTable" class="tablewrap"><table class="table"><thead><tr><th>Produto</th><th>SKU</th><th>Categoria</th><th>Subcategoria</th><th>Preço</th><th>Promoção</th><th>Ações</th></tr></thead><tbody>${items.map(x => catalogRow(x)).join('')}</tbody></table></div>`; const cf = $('#catFilter'); if (cf) { cf.value = catId || ''; onAdminCatFilterChange(catId || ''); if (subId && $('#subFilter')) $('#subFilter').value = subId } catalogFilter() }
function catalogRow(x) {
  const isSoldOut = Number(x.esgotado);
  const isPromo = x.promocao_preco != null;
  const isRecent = isCatalogProductRecent(x.created_at);
  return `<tr data-product="${x.id}" data-search="${esc(productSearchHaystack(x))}" data-cat="${x.categoria_id || ''}" data-sub="${x.subcategoria_id || ''}" data-sold-out="${isSoldOut ? '1' : '0'}" data-promo="${isPromo ? '1' : '0'}" data-recent="${isRecent ? '1' : '0'}" data-created="${x.created_at || ''}" data-price="${isPromo ? Number(x.promocao_preco) : Number(x.preco_base)}"><td><div class="catalog-product-cell">${x.foto_url ? `<img class="catalog-mini-photo" src="${esc(x.foto_url)}" alt="" onerror="this.onerror=null;this.replaceWith(Object.assign(document.createElement('div'),{className:'catalog-mini-photo placeholder',textContent:'XV'}))">` : '<div class="catalog-mini-photo placeholder">XV</div>'}<div><strong>${esc(x.nome)}</strong>${isSoldOut ? ' <span class="badge badge-sold-out" style="background:#fde2e2;color:#b42318;border-color:#f5b5b5">ESGOTADO</span>' : ''}${isPromo ? ' <span class="badge badge-promo" style="background:#fff7ed;color:#c2410c;border-color:#fed7aa">PROMOÇÃO</span>' : ''}${isRecent ? ' <span class="badge badge-recent" style="background:#f0f9ff;color:#0284c7;border-color:#bae6fd">NOVO</span>' : ''}<br><small>${esc([x.marca, x.sabor, x.tamanho].filter(Boolean).join(' · '))}</small></div></div></td><td>${esc(x.sku)}</td><td>${esc(x.categoria_nome || '-')}</td><td>${esc(x.subcategoria_nome || '-')}</td><td>${brl(x.preco_base)}</td><td>${x.promocao_preco != null ? `<strong class="orange">${brl(x.promocao_preco)}</strong>` : '—'}</td><td><button class="btn" onclick="editProduct(parseJsonArg('${jsonArg(x)}'))">Editar</button> <button class="btn" onclick="productCostHistoryModal('${x.id}',parseJsonArg('${jsonArg(x.nome)}'))" title="Ver linha do tempo de custos e lucros">💰 Custos & Lucro</button> <button class="btn" onclick="manageProductImages(parseJsonArg('${jsonArg(x)}'))">Fotos</button> <button class="btn" onclick="managePromotion(parseJsonArg('${jsonArg(x)}'))">Promoção</button> <button class="btn" onclick="productSuppliersModal('${x.id}',parseJsonArg('${jsonArg(x.nome)}'))">🏢 Fornecedores</button> <button class="btn" onclick="toggleSoldOut('${x.id}',${Number(x.esgotado) ? 0 : 1})">${Number(x.esgotado) ? '✔ Disponível' : '⊘ Esgotado'}</button> <button class="btn" style="color:#b42318" onclick="deleteProduct('${x.id}',parseJsonArg('${jsonArg(x.nome)}'))">🗑 Excluir</button></td></tr>`;
}
async function toggleSoldOut(id, flag) {
  const row = document.querySelector(`tr[data-product="${id}"]`);
  const btn = row?.querySelector(`button[onclick*="toggleSoldOut('${id}'"]`);
  const nameStrong = row?.querySelector('td:first-child strong');
  if (btn) {
    btn.textContent = flag ? '✔ Disponível' : '⊘ Esgotado';
    btn.setAttribute('onclick', `toggleSoldOut('${id}',${flag ? 0 : 1})`);
  }
  let badge = row?.querySelector('.badge-sold-out') || row?.querySelector('span.badge[style*="fde2e2"]');
  if (flag) {
    if (!badge && nameStrong) {
      nameStrong.insertAdjacentHTML('afterend', ' <span class="badge badge-sold-out" style="background:#fde2e2;color:#b42318;border-color:#f5b5b5">ESGOTADO</span>');
    }
  } else {
    if (badge) badge.remove();
  }
  if (row) {
    row.dataset.soldOut = flag ? '1' : '0';
    row.classList.add('xv-flash-updated');
    setTimeout(() => row.classList.remove('xv-flash-updated'), 900);
  }
  const prod = (window.adminProducts?.items || []).find(p => p.id === id);
  if (prod) prod.esgotado = flag ? 1 : 0;
  updateCatalogSpecialCounts();
  catalogFilter();
  toast(flag ? 'Produto marcado como esgotado' : 'Produto disponível novamente');
  Realtime.emit('products_changed', { id, esgotado: !!flag });
  try { await api('/api/products/' + id + '/sold-out', { method: 'POST', body: JSON.stringify({ esgotado: !!flag }) }) } catch (e) { toast(e.message, true); refreshCurrentViewSilently('products_changed') }
}
async function deleteProduct(id, nome) {
  if (!confirm(`Excluir o produto "${nome}" do catálogo?\n\nEle deixa de aparecer na loja, PDV e vendedor. O histórico de pedidos é preservado.`)) return;
  const row = document.querySelector(`tr[data-product="${id}"]`);
  if (row) {
    row.style.transition = 'all 0.25s ease'; row.style.opacity = '0'; row.style.transform = 'scale(0.95)';
    setTimeout(() => row.remove(), 250);
  }
  if (window.adminProducts?.items) {
    window.adminProducts.items = window.adminProducts.items.filter(p => p.id !== id);
    window.adminProducts.total = Math.max(0, (window.adminProducts.total || 1) - 1);
    const sumEl = document.querySelector('.catalog-summary b'); if (sumEl) sumEl.textContent = window.adminProducts.total;
    updateCatalogSpecialCounts();
    catalogFilter();
  }
  toast(`Produto "${nome}" excluído do catálogo`);
  Realtime.emit('products_changed', { id, deleted: true });
  try { await api('/api/products/' + id, { method: 'DELETE' }) } catch (e) { toast(e.message, true); refreshCurrentViewSilently('products_changed') }
}
function catalogFilter(input) {
  const q = normSearch(input?.value ?? $('#pq')?.value).trim();
  const isSubView = !!document.getElementById('adminSubMin');
  let cat = ''; let sub = ''; let min = 0; let max = Infinity;
  if (isSubView) {
    cat = window.adminCurrentCatId || ''; sub = window.adminCurrentSubId || '';
    min = Number($('#adminSubMin')?.value) || 0;
    const maxRaw = $('#adminSubMax')?.value;
    max = maxRaw ? Number(maxRaw) : Infinity;
  } else {
    cat = $('#catFilter')?.value || ''; sub = $('#subFilter')?.value || '';
  }
  const soldOutVal = $('#soldOutFilter')?.value || '';
  const promoVal = $('#promoFilter')?.value || '';
  const recentVal = $('#recentFilter')?.value || '';
  let visibleCount = 0;
  const rows = document.querySelectorAll('#catalogTable tbody tr[data-product]');
  rows.forEach(r => {
    const okText = !q || (r.dataset.search || normSearch(r.innerText)).includes(q);
    const okCat = !cat || r.dataset.cat === cat;
    const okSub = !sub || r.dataset.sub === sub;
    const price = Number(r.dataset.price || 0);
    const okPrice = (price >= min && price <= max);
    const isSoldOut = r.dataset.soldOut === '1';
    const okSoldOut = !soldOutVal || (soldOutVal === 'ESGOTADO' && isSoldOut) || (soldOutVal === 'DISPONIVEL' && !isSoldOut);
    const isPromo = r.dataset.promo === '1';
    const okPromo = !promoVal || (promoVal === 'PROMO' && isPromo) || (promoVal === 'SEM_PROMO' && !isPromo);
    const isRecent = r.dataset.recent === '1';
    const okRecent = !recentVal || (recentVal === 'RECENT' && isRecent) || (recentVal === 'RECENT_30' && isCatalogProductRecent(r.dataset.created, 30));
    const showRow = okText && okCat && okSub && okPrice && okSoldOut && okPromo && okRecent;
    r.style.display = showRow ? '' : 'none';
    if (showRow) visibleCount++;
  });
  const tbody = document.querySelector('#catalogTable tbody');
  if (tbody) {
    let emptyRow = tbody.querySelector('tr.catalog-empty-filter-row');
    if (visibleCount === 0 && rows.length > 0) {
      if (!emptyRow) {
        emptyRow = document.createElement('tr');
        emptyRow.className = 'catalog-empty-filter-row';
        emptyRow.innerHTML = '<td colspan="7" class="empty-state" style="text-align:center;padding:24px;color:#64748b"><div>Nenhum produto encontrado para os filtros selecionados.</div><button type="button" class="btn" style="margin-top:10px;font-size:12px;padding:5px 12px" onclick="clearCatalogFilters()">✕ Limpar todos os filtros</button></td>';
        tbody.appendChild(emptyRow);
      }
      emptyRow.style.display = '';
    } else if (emptyRow) {
      emptyRow.style.display = 'none';
    }
  }
}
function productFormHtml(x = {}) {
  const cats = window.catalogCategories || [], subs = window.catalogSubcategories || [];
  const isEdit = Boolean(x.id);
  let navHeaderHtml = '';
  let navFooterHtml = '';
  if (isEdit) {
    const editList = getProductListForEdit(x.id);
    const curIdx = editList.findIndex(p => p.id === x.id);
    const prevProd = curIdx > 0 ? editList[curIdx - 1] : null;
    const nextProd = (curIdx >= 0 && curIdx < editList.length - 1) ? editList[curIdx + 1] : null;
    navHeaderHtml = `
      <div class="product-edit-nav" style="display:flex;justify-content:space-between;align-items:center;background:#ffffff;padding:10px 14px;border-radius:10px;margin-bottom:16px;border:1px solid #cbd5e1;box-shadow:0 1px 4px rgba(0,0,0,0.06)">
        <button type="button" class="btn" id="btnPrevProductTop" ${prevProd ? `onclick="navigateToProductEdit('${prevProd.id}')"` : 'disabled style="opacity:0.35;cursor:not-allowed;background:#ffffff;color:#64748b;border:1px solid #e2e8f0"'} style="background:#ffffff;color:#0f172a;border:1px solid #cbd5e1;font-weight:700" title="${prevProd ? `Editar anterior: ${esc(prevProd.nome)}` : 'Início da lista'}">
          ◀ Anterior
        </button>
        <div style="text-align:center;padding:0 8px">
          <small style="display:block;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.5px;color:#64748b">Navegação entre produtos</small>
          <strong style="font-size:14px;font-weight:800;color:#0f172a">${curIdx >= 0 ? `${curIdx + 1} de ${editList.length}` : ''}</strong>
        </div>
        <button type="button" class="btn" id="btnNextProductTop" ${nextProd ? `onclick="navigateToProductEdit('${nextProd.id}')"` : 'disabled style="opacity:0.35;cursor:not-allowed;background:#ffffff;color:#64748b;border:1px solid #e2e8f0"'} style="background:#ffffff;color:#0f172a;border:1px solid #cbd5e1;font-weight:700" title="${nextProd ? `Editar próximo: ${esc(nextProd.nome)}` : 'Fim da lista'}">
          Próximo ▶
        </button>
      </div>
    `;
    navFooterHtml = `
      <div style="display:flex;gap:6px">
        <button type="button" class="btn" ${prevProd ? `onclick="navigateToProductEdit('${prevProd.id}')"` : 'disabled style="opacity:0.35;cursor:not-allowed;background:#ffffff;color:#64748b;border:1px solid #e2e8f0"'} style="background:#ffffff;color:#0f172a;border:1px solid #cbd5e1;font-weight:700" title="${prevProd ? `Editar anterior: ${esc(prevProd.nome)}` : 'Início da lista'}">◀ Anterior</button>
        <button type="button" class="btn" ${nextProd ? `onclick="navigateToProductEdit('${nextProd.id}')"` : 'disabled style="opacity:0.35;cursor:not-allowed;background:#ffffff;color:#64748b;border:1px solid #e2e8f0"'} style="background:#ffffff;color:#0f172a;border:1px solid #cbd5e1;font-weight:700" title="${nextProd ? `Editar próximo: ${esc(nextProd.nome)}` : 'Fim da lista'}">Próximo ▶</button>
      </div>
    `;
  }
  return `${navHeaderHtml}<form id="productForm" class="form"><div class="field"><label>Nome</label><input name="nome" required maxlength="180" value="${esc(x.nome || '')}"></div><div class="field"><label>SKU (opcional)</label><input name="sku" maxlength="80" value="${esc(x.sku || '')}"></div><div class="field"><label>Código de barras</label><input name="codigo_barras" value="${esc(x.codigo_barras || '')}"></div><div class="field"><label>Marca</label><input name="marca" value="${esc(x.marca || '')}"></div><div class="field"><label>Sabor</label><input name="sabor" value="${esc(x.sabor || '')}"></div><div class="field"><label>Tamanho</label><input name="tamanho" value="${esc(x.tamanho || '')}"></div><div class="field"><label>Unidade</label><input name="unidade" value="${esc(x.unidade || 'UN')}"></div><div class="field"><label>Categoria</label><select id="productCat" name="categoria_id"><option value="">Sem categoria</option>${cats.map(c => `<option value="${c.id}" ${c.id === x.categoria_id ? 'selected' : ''}>${esc(c.nome)}</option>`).join('')}</select></div><div class="field"><label>Subcategoria</label><select id="productSub" name="subcategoria_id"><option value="">Sem subcategoria</option>${subs.map(z => `<option data-cat="${z.categoria_id}" value="${z.id}" ${z.id === x.subcategoria_id ? 'selected' : ''}>${esc(z.nome)}</option>`).join('')}</select></div><div class="field"><label>Preço de venda (base)</label><input name="preco_base" type="number" min="0" step="0.01" value="${Number(x.preco_base || 0)}"></div><div class="field"><label>Preço de Custo (R$) <span style="font-size:11px;color:var(--muted)">(visível apenas p/ admin)</span></label><input name="preco_custo" type="number" min="0" step="0.01" placeholder="0.00" value="${Number(x.preco_custo || 0)}"></div>${isEdit ? `<div class="field" style="grid-column:1/-1"><label>Motivo do ajuste manual de custo (opcional)</label><input name="motivo_custo" placeholder="Ex: Negociação especial, correção de frete..."></div>` : ''}<div class="field" style="grid-column:1/-1"><label>Descrição</label><textarea name="descricao" rows="4">${esc(x.descricao || '')}</textarea></div><div class="field" style="grid-column:1/-1"><small class="muted">💡 <strong>Dica de custos:</strong> Se você usa o módulo de Compras, o preço de custo é alimentado e registrado no histórico automaticamente ao dar entrada nas compras na doca.</small></div><div class="actions" style="grid-column:1/-1;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-top:10px">${navFooterHtml || '<div></div>'}<div style="display:flex;gap:8px;flex-wrap:wrap"><button type="button" class="btn" onclick="closeModal()">Cancelar</button><button class="btn primary">Salvar produto</button></div></div></form>`
}
function newProduct() { modal('Novo produto', productFormHtml()); $('#productCat').onchange = () => filterSubOptions($('#productCat').value); filterSubOptions(''); $('#productForm').onsubmit = async e => { e.preventDefault(); try { const x = await api('/api/products', { method: 'POST', body: JSON.stringify(Object.fromEntries(new FormData(e.currentTarget))) }); closeModal(); toast('Produto criado. Estoque inicial permanece zero até lançamento no módulo Estoque.'); show('products') } catch (x) { toast(x.message) } } }
function filterSubOptions(cat) { document.querySelectorAll('#productSub option[data-cat]').forEach(o => o.hidden = !!cat && o.dataset.cat !== cat); if ($('#productSub')?.selectedOptions[0]?.hidden) $('#productSub').value = '' }
function editProduct(x) {
  window._currentEditingProductId = x.id;
  modal('Editar produto — ' + esc(x.nome), productFormHtml(x));
  $('#productCat').onchange = () => filterSubOptions($('#productCat').value);
  filterSubOptions(x.categoria_id || '');
  $('#productForm').onsubmit = async e => {
    e.preventDefault();
    try {
      const b = Object.fromEntries(new FormData(e.currentTarget));
      await api('/api/products/' + x.id, {
        method: 'PUT',
        body: JSON.stringify(b)
      });
      closeModal();
      toast('✓ Produto atualizado com sucesso!');

      // Atualiza os dados locais de window.adminProducts
      if (window.adminProducts?.items) {
        const idx = window.adminProducts.items.findIndex(p => p.id === x.id);
        if (idx !== -1) {
          const old = window.adminProducts.items[idx];
          const cat = (window.catalogCategories || []).find(c => c.id === b.categoria_id);
          const sub = (window.catalogSubcategories || []).find(s => s.id === b.subcategoria_id);
          window.adminProducts.items[idx] = {
            ...old,
            ...b,
            categoria_nome: cat?.nome || old.categoria_nome,
            subcategoria_nome: sub?.nome || old.subcategoria_nome,
            preco_base: Number(b.preco_base || old.preco_base),
            preco_custo: Number(b.preco_custo || old.preco_custo)
          };
        }
      }

      // Se a linha da tabela existe na tela, atualiza mantendo a posição e faz scroll suave
      const existingRow = document.querySelector(`tr[data-product="${x.id}"]`);
      if (existingRow && window.adminProducts?.items) {
        const updated = window.adminProducts.items.find(p => p.id === x.id) || x;
        const temp = document.createElement('tbody');
        temp.innerHTML = catalogRow(updated);
        const newRow = temp.firstElementChild;
        if (newRow) {
          existingRow.replaceWith(newRow);
          // Rola suavemente até o produto e aplica destaque
          newRow.scrollIntoView({ behavior: 'smooth', block: 'center' });
          newRow.classList.add('xv-flash-updated');
          setTimeout(() => newRow.classList.remove('xv-flash-updated'), 2500);
        }
      } else {
        // Se a visualização precisa ser recarregada
        await products(document.getElementById('view'));
        setTimeout(() => {
          const r = document.querySelector(`tr[data-product="${x.id}"]`);
          if (r) {
            r.scrollIntoView({ behavior: 'smooth', block: 'center' });
            r.classList.add('xv-flash-updated');
            setTimeout(() => r.classList.remove('xv-flash-updated'), 2500);
          }
        }, 120);
      }
    } catch (z) {
      toast(z.message, true);
    }
  };
}
function manageProductImages(x) { modal('Fotos do produto — ' + esc(x.nome), `<div class="photo-manager"><div class="photo-upload" style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:16px"><label class="btn primary photo-picker" style="cursor:pointer">+ Adicionar e Enquadrar Foto <input id="productPhotoInput" type="file" accept="image/png,image/jpeg,image/webp" hidden></label><span class="muted" style="font-size:12px">Mecanismo visual para mover, centralizar e ver exatamente a exibição no catálogo e loja.</span></div><div id="productPhotos" class="photo-grid">Carregando…</div></div>`, '780px'); loadProductImages(x.id); $('#productPhotoInput').onchange = e => { const f = e.target.files?.[0]; if (!f) return; if (f.size > 8 * 1024 * 1024) return toast('A imagem excede 8 MB'); const r = new FileReader(); r.onload = () => { openImagePositionerModal(r.result, async (croppedDataUrl) => { try { await api('/api/products/' + x.id + '/images', { method: 'POST', body: JSON.stringify({ data_url: croppedDataUrl, principal: true }) }); toast('Foto salva e definida como Principal!'); loadProductImages(x.id); const [newP] = await Promise.all([api('/api/products?limit=100000')]); window.adminProducts = newP; if (document.getElementById('catalogTable')) catalogFilter() } catch (z) { toast(z.message, true) } }) }; r.readAsDataURL(f) } }
function openImagePositionerModal(dataUrl, onSaveCallback, aspectMode = 'square') { const isCover = aspectMode === 'cover_banner'; const positionerModal = document.createElement('div'); positionerModal.id = 'imagePositionerModal'; positionerModal.style = 'position:fixed;inset:0;background:rgba(0,0,0,0.88);display:grid;place-items:center;z-index:110'; positionerModal.innerHTML = `<div class="panel" style="width:min(840px,96vw);max-height:94vh;overflow-y:auto;background:#0b1422;border:1px solid #23344a;box-shadow:0 24px 60px rgba(0,0,0,0.6)"><div class="top" style="display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid #1e2c3f;padding-bottom:12px;margin-bottom:14px"><div><h2 style="margin:0;font-size:1.3rem;color:#ffffff;font-weight:800">📐 Enquadrar e Centralizar ${isCover ? 'Foto de Capa da Loja' : 'Foto'}</h2><p style="margin:6px 0 0;font-size:13.5px;color:#ffffff !important;font-weight:600;opacity:0.95;line-height:1.4">Arraste a foto com o mouse ou toque para mover. Ajuste o zoom para o tamanho e posição perfeitos.</p></div><button class="btn" id="closePositionerBtn" style="padding:4px 10px;font-size:18px;color:#ffffff">×</button></div><div class="photo-crop-workspace"><div class="photo-cropper-viewport" id="cropperViewport" style="${isCover ? 'max-width:680px;height:240px;aspect-ratio:16/9;' : 'max-width:420px;height:300px;'}"><img id="cropperImage" src="${dataUrl}" alt="Ajuste" style="image-rendering:auto;mix-blend-mode:normal"><div class="photo-cropper-grid-overlay"><div></div><div></div><div></div><div></div><div></div><div></div><div></div><div></div><div></div></div></div><div class="photo-cropper-controls"><label style="color:#ffffff !important;font-size:13px;font-weight:700">🔍 Zoom: <input type="range" id="cropZoom" min="0.5" max="3.0" step="0.05" value="1.0" style="width:140px"><span id="zoomVal" style="color:#fd5e02;font-weight:bold;min-width:35px">100%</span></label><button type="button" class="btn" id="btnCenterCrop" style="font-size:12px;padding:6px 12px">🎯 Centralizar Foto</button><button type="button" class="btn" id="btnFitCrop" style="font-size:12px;padding:6px 12px">⛶ Ajustar às Bordas</button></div><div><strong style="display:block;font-size:13px;color:#ffffff;text-transform:uppercase;letter-spacing:0.5px;margin-bottom:6px;text-align:center">Como ela será exibida nos locais do sistema:</strong><div class="photo-preview-group">${isCover ? `<div class="photo-preview-item" style="width:100%"><div style="width:100%;max-width:540px;height:160px;border-radius:12px;background:#021d60;border:2px solid var(--xv-brand-orange,#fd5e02);overflow:hidden;position:relative;display:flex;align-items:flex-end;box-shadow:0 8px 24px rgba(2,29,96,0.3)"><canvas id="previewCanvasCover" width="540" height="160" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover"></canvas><div style="position:relative;z-index:2;padding:12px;color:#fff;pointer-events:none;background:linear-gradient(90deg,rgba(2,29,96,0.9),rgba(2,29,96,0.3),transparent);width:100%"><strong style="font-size:16px;display:block">Catálogo Xiquim Vargas</strong><span style="font-size:11px;opacity:0.9">Card de Capa da Loja Online</span></div></div><span style="color:#ffffff !important">Card Oficial da Loja Online</span></div>` : `<div class="photo-preview-item"><div class="photo-preview-box-store"><canvas id="previewCanvasStore" width="140" height="140"></canvas></div><span style="color:#ffffff !important">Card da Loja Online & PDV</span></div><div class="photo-preview-item"><div class="photo-preview-box-mini"><canvas id="previewCanvasMini" width="48" height="48"></canvas></div><span style="color:#ffffff !important">Tabelas & Miniaturas</span></div>`}</div></div><div class="actions" style="justify-content:flex-end;margin-top:14px;border-top:1px solid #1e2c3f;padding-top:14px"><button type="button" class="btn" id="cancelPositionerBtn">Cancelar</button><button type="button" class="btn primary" id="confirmPositionerBtn" style="padding:10px 20px;font-weight:800">✓ Confirmar e Usar Esta Posição</button></div></div></div>`; document.body.appendChild(positionerModal); const vp = positionerModal.querySelector('#cropperViewport'); const img = positionerModal.querySelector('#cropperImage'); const zoomInput = positionerModal.querySelector('#cropZoom'); const zoomVal = positionerModal.querySelector('#zoomVal'); const cvsCover = positionerModal.querySelector('#previewCanvasCover'); const cvsStore = positionerModal.querySelector('#previewCanvasStore'); const cvsMini = positionerModal.querySelector('#previewCanvasMini'); let scale = 1.0; let posX = 0; let posY = 0; let isDragging = false; let startX = 0; let startY = 0; let initialImgW = 0; let initialImgH = 0; function updateTransform() { img.style.transform = `translate(${posX}px, ${posY}px) scale(${scale})`; zoomVal.textContent = Math.round(scale * 100) + '%'; renderLivePreviews() } function renderLivePreviews() { if (!initialImgW || !initialImgH) return; const vpRect = vp.getBoundingClientRect(); const vpW = vpRect.width || (isCover ? 680 : 420); const vpH = vpRect.height || (isCover ? 240 : 300); const targets = isCover ? [cvsCover] : [cvsStore, cvsMini]; targets.forEach(cvs => { if (!cvs) return; const ctx = cvs.getContext('2d'); ctx.clearRect(0, 0, cvs.width, cvs.height); ctx.fillStyle = isCover ? '#021d60' : '#ffffff'; ctx.fillRect(0, 0, cvs.width, cvs.height); ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high'; const ratio = cvs.width / vpW; ctx.save(); ctx.translate(cvs.width / 2, cvs.height / 2); ctx.translate(posX * ratio, posY * ratio); ctx.scale(scale * ratio, scale * ratio); ctx.drawImage(img, -initialImgW / 2, -initialImgH / 2, initialImgW, initialImgH); ctx.restore() }) } img.onload = () => { const vpRect = vp.getBoundingClientRect(); const vpW = vpRect.width || (isCover ? 680 : 420); const vpH = vpRect.height || (isCover ? 240 : 300); initialImgW = img.naturalWidth; initialImgH = img.naturalHeight; img.style.width = initialImgW + 'px'; img.style.height = initialImgH + 'px'; scale = isCover ? Math.max(vpW / initialImgW, vpH / initialImgH) : Math.min((vpW * 0.9) / (initialImgW || 1), (vpH * 0.9) / (initialImgH || 1), 1.0); zoomInput.value = scale; posX = 0; posY = 0; updateTransform() }; if (img.complete) img.onload(); vp.addEventListener('mousedown', e => { isDragging = true; startX = e.clientX - posX; startY = e.clientY - posY }); window.addEventListener('mousemove', e => { if (!isDragging) return; posX = e.clientX - startX; posY = e.clientY - startY; updateTransform() }); window.addEventListener('mouseup', () => { isDragging = false }); vp.addEventListener('touchstart', e => { if (e.touches.length === 1) { isDragging = true; startX = e.touches[0].clientX - posX; startY = e.touches[0].clientY - posY } }, { passive: true }); window.addEventListener('touchmove', e => { if (!isDragging || e.touches.length !== 1) return; posX = e.touches[0].clientX - startX; posY = e.touches[0].clientY - startY; updateTransform() }, { passive: true }); window.addEventListener('touchend', () => { isDragging = false }); zoomInput.oninput = () => { scale = parseFloat(zoomInput.value); updateTransform() }; positionerModal.querySelector('#btnCenterCrop').onclick = () => { posX = 0; posY = 0; updateTransform() }; positionerModal.querySelector('#btnFitCrop').onclick = () => { const vpRect = vp.getBoundingClientRect(); const vpW = vpRect.width || (isCover ? 680 : 420); const vpH = vpRect.height || (isCover ? 240 : 300); scale = isCover ? Math.max(vpW / initialImgW, vpH / initialImgH) : Math.min((vpW * 0.9) / (initialImgW || 1), (vpH * 0.9) / (initialImgH || 1), 1.0); zoomInput.value = scale; posX = 0; posY = 0; updateTransform() }; const closeMe = () => positionerModal.remove(); positionerModal.querySelector('#closePositionerBtn').onclick = closeMe; positionerModal.querySelector('#cancelPositionerBtn').onclick = closeMe; positionerModal.querySelector('#confirmPositionerBtn').onclick = () => { const outCanvas = document.createElement('canvas'); const outW = isCover ? 1280 : 800; const outH = isCover ? 480 : 800; outCanvas.width = outW; outCanvas.height = outH; const ctx = outCanvas.getContext('2d'); ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high'; ctx.fillStyle = isCover ? '#021d60' : '#ffffff'; ctx.fillRect(0, 0, outCanvas.width, outCanvas.height); const vpRect = vp.getBoundingClientRect(); const vpW = vpRect.width || (isCover ? 680 : 420); const ratio = outW / vpW; ctx.save(); ctx.translate(outW / 2, outH / 2); ctx.translate(posX * ratio, posY * ratio); ctx.scale(scale * ratio, scale * ratio); ctx.drawImage(img, -initialImgW / 2, -initialImgH / 2, initialImgW, initialImgH); ctx.restore(); const outMime = 'image/jpeg'; const outQuality = 0.85; const resultDataUrl = outCanvas.toDataURL(outMime, outQuality); closeMe(); onSaveCallback(resultDataUrl) } }
async function loadProductImages(id) { try { const x = await api('/api/products/' + id + '/images'); $('#productPhotos').innerHTML = x.items.length ? x.items.map(i => `<div class="photo-item" style="display:flex;justify-content:space-between;align-items:center;background:#0d1624;padding:12px;border:1px solid #203248;border-radius:10px;margin-bottom:8px"><div style="display:flex;align-items:center;gap:12px"><img src="${i.url}" alt="" style="width:58px;height:58px;object-fit:contain;background:#fff;border-radius:8px;border:1px solid #cbd5e1"><div><span class="badge" style="background:${i.principal ? 'rgba(253,94,2,0.18)' : 'rgba(255,255,255,0.08)'};color:${i.principal ? '#fd5e02' : '#cbd5e1'};font-weight:700">${i.principal ? '★ Principal (Loja e Catálogos)' : 'Foto Secundária'}</span></div></div><div class="actions" style="display:flex;gap:6px">${!i.principal ? `<button type="button" class="btn" style="font-size:12px;padding:6px 10px;background:#0284c7;color:#fff;border:none" onclick="setPrimaryProductImage('${i.id}','${id}')">★ Tornar Principal</button>` : ''}<button type="button" class="btn" style="font-size:12px;padding:6px 10px" onclick="repositionProductImage('${i.url}', '${id}', '${i.id}')">📐 Ajustar / Mover</button><button class="btn danger" style="font-size:12px;padding:6px 10px" onclick="deleteProductImage('${i.id}',${id ? `'${id}'` : 'null'})">Excluir</button></div></div>`).join('') : '<div class="empty-state">Nenhuma foto cadastrada.</div>' } catch (e) { $('#productPhotos').textContent = e.message } }
async function setPrimaryProductImage(imageId, productId) { try { await api('/api/product-images/' + imageId + '/set-primary', { method: 'POST' }); toast('Foto definida como Principal da Loja e Catálogo!'); loadProductImages(productId); const [newP] = await Promise.all([api('/api/products?limit=100000')]); window.adminProducts = newP; if (document.getElementById('catalogTable')) catalogFilter() } catch (e) { toast(e.message, true) } }
function repositionProductImage(imageUrl, productId, imageId) { openImagePositionerModal(imageUrl, async (croppedDataUrl) => { try { await api('/api/products/' + productId + '/images', { method: 'POST', body: JSON.stringify({ data_url: croppedDataUrl, principal: true, substituir_imagem_id: imageId || null }) }); toast('Novo enquadramento salvo e definido como Principal!'); loadProductImages(productId); const [newP] = await Promise.all([api('/api/products?limit=100000')]); window.adminProducts = newP; if (document.getElementById('catalogTable')) catalogFilter() } catch (z) { toast(z.message, true) } }) }
async function deleteProductImage(imageId, productId) { if (!confirm('Excluir esta foto?')) return; try { await api('/api/product-images/' + imageId, { method: 'DELETE' }); toast('Foto excluída'); loadProductImages(productId); const [newP] = await Promise.all([api('/api/products?limit=100000')]); window.adminProducts = newP; if (document.getElementById('catalogTable')) catalogFilter() } catch (e) { toast(e.message, true) } }
function managePromotion(x) {
  const isPromo = x.promocao_preco != null;
  const formatDt = dt => {
    if (!dt) return '';
    const s = String(dt).trim().replace(' ', 'T');
    return s.length >= 16 ? s.slice(0, 16) : s;
  };
  const modalHtml = `
    <div style="background:#0d1624;border:1px solid #203248;border-radius:10px;padding:12px 16px;margin-bottom:14px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px">
      <div>
        <span class="muted" style="font-size:11px;text-transform:uppercase;letter-spacing:0.5px;display:block">Preço Base de Tabela</span>
        <strong style="font-size:18px;color:#f8fafc">${brl(x.preco_base)}</strong>
      </div>
      <div>
        ${isPromo ? `
          <span style="font-size:11px;color:#fd5e02;text-transform:uppercase;letter-spacing:0.5px;font-weight:700;display:block">Promoção Atual Vigente</span>
          <strong style="font-size:18px;color:#fd5e02">${brl(x.promocao_preco)}</strong>
        ` : `
          <span class="badge" style="background:rgba(255,255,255,0.06);color:#94a3b8;border:1px solid #334155;font-size:12px">Sem promoção ativa</span>
        `}
      </div>
    </div>

    <form id="promoForm" class="form">
      <div class="field">
        <label>Nome da promoção</label>
        <input name="nome" value="${esc(x.promocao_nome || 'Oferta especial')}" required maxlength="120" placeholder="Ex: Oferta da semana, Queima de estoque">
      </div>
      <div class="field">
        <label>Novo Preço Promocional (R$)</label>
        <input name="preco_promocional" type="number" min="0.01" step="0.01" required value="${x.promocao_preco != null ? Number(x.promocao_preco) : ''}" placeholder="0,00">
      </div>
      <div class="field">
        <label>Data/Hora Início (opcional)</label>
        <input name="inicio" type="datetime-local" value="${formatDt(x.promocao_inicio)}">
      </div>
      <div class="field">
        <label>Data/Hora Término (opcional)</label>
        <input name="termino" type="datetime-local" value="${formatDt(x.promocao_termino)}">
      </div>

      <div class="actions" style="grid-column:1/-1;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-top:14px;border-top:1px solid #1e2c3f;padding-top:14px">
        ${isPromo ? `
          <button type="button" class="btn" style="background:#fee2e2;color:#b42318;border-color:#fca5a5;font-weight:750" onclick="cancelProductPromotion('${x.id}', parseJsonArg('${jsonArg(x.nome)}'))">
            🗑 Cancelar Promoção (Retornar ao Preço Base)
          </button>
        ` : '<div></div>'}
        <div style="display:flex;gap:8px">
          <button type="button" class="btn" onclick="closeModal()">Cancelar</button>
          <button class="btn primary" style="font-weight:750">
            ${isPromo ? '💾 Salvar Alterações da Promoção' : '🏷 Publicar Promoção'}
          </button>
        </div>
      </div>
    </form>
    <div class="panel" style="margin-top:12px;padding:10px 14px;background:rgba(2,132,199,0.06);border:1px dashed #0284c7;border-radius:8px">
      <p class="muted" style="margin:0;font-size:12px;line-height:1.4">
        ℹ️ Ao salvar uma alteração, a promoção anterior é substituída e o novo preço entra em vigor imediatamente em todos os canais (Loja, Catálogo, PDV e Vendedor). Ao cancelar, o produto retorna instantaneamente ao preço base de <b>${brl(x.preco_base)}</b>.
      </p>
    </div>
  `;

  modal('Promoção — ' + esc(x.nome), modalHtml);

  $('#promoForm').onsubmit = async e => {
    e.preventDefault();
    try {
      const raw = Object.fromEntries(new FormData(e.currentTarget));
      const res = await api('/api/products/' + x.id + '/promotions', {
        method: 'POST',
        body: JSON.stringify(raw)
      });
      closeModal();
      const pItem = res.item || {};
      const newPrice = Number(pItem.preco_promocional ?? raw.preco_promocional);
      const newNome = String(pItem.nome ?? raw.nome ?? 'Oferta especial');
      const newInicio = pItem.inicio ?? (raw.inicio || null);
      const newTermino = pItem.termino ?? (raw.termino || null);
      const newId = pItem.id ?? null;

      toast(`✓ Promoção salva! Novo preço: ${brl(newPrice)}`);

      if (window.adminProducts?.items) {
        const idx = window.adminProducts.items.findIndex(p => p.id === x.id);
        if (idx !== -1) {
          window.adminProducts.items[idx] = {
            ...window.adminProducts.items[idx],
            promocao_preco: newPrice,
            promocao_nome: newNome,
            promocao_inicio: newInicio,
            promocao_termino: newTermino,
            promocao_id: newId
          };
        }
      }

      const existingRow = document.querySelector(`tr[data-product="${x.id}"]`);
      if (existingRow && window.adminProducts?.items) {
        const updated = window.adminProducts.items.find(p => p.id === x.id);
        if (updated) {
          const temp = document.createElement('tbody');
          temp.innerHTML = catalogRow(updated);
          const newRow = temp.firstElementChild;
          if (newRow) {
            existingRow.replaceWith(newRow);
            newRow.classList.add('xv-flash-updated');
            setTimeout(() => newRow.classList.remove('xv-flash-updated'), 2500);
          }
        }
      }

      updateCatalogSpecialCounts();
      catalogFilter();
    } catch (z) {
      toast(z.message, true);
    }
  };
}

async function cancelProductPromotion(productId, productName) {
  const prod = (window.adminProducts?.items || []).find(p => p.id === productId);
  const basePriceFormatted = prod?.preco_base != null ? brl(prod.preco_base) : '';
  const confirmMsg = `Deseja realmente cancelar a promoção de "${productName}"?\n\nO produto voltará imediatamente ao seu preço base de tabela (${basePriceFormatted}).`;
  if (!confirm(confirmMsg)) return;

  try {
    await api('/api/products/' + productId + '/promotions', {
      method: 'DELETE'
    });
    closeModal();
    toast(`✓ Promoção cancelada! "${productName}" retornou ao preço base (${basePriceFormatted}).`);

    if (window.adminProducts?.items) {
      const idx = window.adminProducts.items.findIndex(p => p.id === productId);
      if (idx !== -1) {
        window.adminProducts.items[idx] = {
          ...window.adminProducts.items[idx],
          promocao_preco: null,
          promocao_nome: null,
          promocao_inicio: null,
          promocao_termino: null,
          promocao_id: null
        };
      }
    }

    const existingRow = document.querySelector(`tr[data-product="${productId}"]`);
    if (existingRow && window.adminProducts?.items) {
      const updated = window.adminProducts.items.find(p => p.id === productId);
      if (updated) {
        const temp = document.createElement('tbody');
        temp.innerHTML = catalogRow(updated);
        const newRow = temp.firstElementChild;
        if (newRow) {
          existingRow.replaceWith(newRow);
          newRow.classList.add('xv-flash-updated');
          setTimeout(() => newRow.classList.remove('xv-flash-updated'), 2500);
        }
      }
    }

    updateCatalogSpecialCounts();
    catalogFilter();
  } catch (e) {
    toast(e.message, true);
  }
}
function exportCatalogPdf() { downloadAuthFile('/api/admin/export/catalog.pdf', 'xiquim-vargas-catalogo.pdf') }
function slugifyPortfolioSegment(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 80);
}
async function openPortfolioCategoryModal(mode) {
  const safeMode = (mode === 'noprice' || mode === 'editable') ? mode : 'client';
  const modeTitles = {
    client: 'Portfólio (Cliente)',
    noprice: 'Portfólio (Sem Preços)',
    editable: 'Portfólio (Editável)'
  };
  let cats = window.adminCategories?.categorias || window.catalogCategories || null;
  if (!Array.isArray(cats) || cats.length === 0) {
    try {
      const c = await api('/api/categories');
      window.adminCategories = c;
      window.catalogCategories = c?.categorias || [];
      window.catalogSubcategories = c?.subcategorias || [];
      cats = window.catalogCategories;
    } catch (e) {
      cats = [];
    }
  }
  const sortedCats = (Array.isArray(cats) ? cats : [])
    .filter(c => c && (c.ativo === undefined || Number(c.ativo) === 1))
    .slice()
    .sort((a, b) => (Number(a.ordem ?? 0) - Number(b.ordem ?? 0)) || String(a.nome || '').localeCompare(String(b.nome || ''), 'pt-BR'));

  modal(modeTitles[safeMode], `
    <div class="form">
      <div class="field" style="grid-column:1/-1">
        <label>Filtrar por categoria</label>
        <select id="portfolioModalCatSelect" class="field-input">
          <option value="">Todas as categorias (Catálogo completo)</option>
          ${sortedCats.map(c => `<option value="${esc(c.id)}">${esc(c.nome)}</option>`).join('')}
        </select>
      </div>
      <div class="actions" style="grid-column:1/-1;display:flex;justify-content:flex-end;gap:8px;margin-top:8px">
        <button type="button" class="btn" onclick="closeModal()">Cancelar</button>
        <button type="button" class="btn primary" id="btnConfirmPortfolioCat">Gerar Portfólio</button>
      </div>
    </div>
  `, '460px');

  const btn = document.getElementById('btnConfirmPortfolioCat');
  if (btn) {
    btn.onclick = () => {
      const sel = document.getElementById('portfolioModalCatSelect');
      const catId = String(sel?.value || '').trim();
      const chosen = catId ? sortedCats.find(c => String(c.id) === catId) : null;
      const modeSlugs = { client: 'cliente', noprice: 'sem-precos', editable: 'editavel' };
      const catSlug = chosen ? (slugifyPortfolioSegment(chosen.nome) || 'categoria') : '';
      const filename = catId
        ? `portfolio-xiquim-vargas-${catSlug}-${modeSlugs[safeMode]}.pdf`
        : `portfolio-xiquim-vargas-${modeSlugs[safeMode]}.pdf`;
      const url = `/api/catalog/portfolio.pdf?mode=${safeMode}` + (catId ? `&category_id=${encodeURIComponent(catId)}` : '');
      closeModal();
      downloadAuthFile(url, filename);
    };
  }
}
function exportPortfolioPdf(mode) {
  return openPortfolioCategoryModal(mode);
}
window.openPortfolioCategoryModal = openPortfolioCategoryModal;
window.exportPortfolioPdf = exportPortfolioPdf;
function newCategory() { modal('Nova categoria', `<form id="categoryForm" class="form"><div class="field"><label>Nome</label><input name="nome" required maxlength="120"></div><div class="field"><label>Slug (opcional)</label><input name="slug"></div><div class="field" style="grid-column:1/-1"><label>Descrição</label><textarea name="descricao"></textarea></div><div class="actions"><button class="btn primary">Criar categoria</button></div></form>`); $('#categoryForm').onsubmit = async e => { e.preventDefault(); try { await api('/api/categories', { method: 'POST', body: JSON.stringify(Object.fromEntries(new FormData(e.currentTarget))) }); closeModal(); toast('Categoria criada'); show('products') } catch (x) { toast(x.message) } } }
function editCategory(x) { modal('Editar categoria', `<form id="categoryForm" class="form"><div class="field"><label>Nome</label><input name="nome" value="${esc(x.nome)}" required></div><div class="field"><label>Slug</label><input name="slug" value="${esc(x.slug)}"></div><div class="field"><label>Ordem</label><input name="ordem" type="number" value="${x.ordem || 0}"></div><div class="field"><label>Status</label><select name="ativo"><option value="1" ${x.ativo ? 'selected' : ''}>Ativa</option><option value="0" ${!x.ativo ? 'selected' : ''}>Inativa</option></select></div><div class="field" style="grid-column:1/-1"><label>Descrição</label><textarea name="descricao">${esc(x.descricao || '')}</textarea></div><div class="actions" style="grid-column:1/-1;display:flex;justify-content:space-between;align-items:center;margin-top:14px"><button type="button" class="btn" style="color:#b42318;border-color:#f5b5b5" onclick="deleteCategory('${x.id}',parseJsonArg('${jsonArg(x.nome)}'))">🗑 Excluir categoria</button><div style="display:flex;gap:8px"><button type="button" class="btn" onclick="closeModal()">Cancelar</button><button class="btn primary">Salvar categoria</button></div></div></form>`); $('#categoryForm').onsubmit = async e => { e.preventDefault(); try { await api('/api/categories/' + x.id, { method: 'PUT', body: JSON.stringify(Object.fromEntries(new FormData(e.currentTarget))) }); closeModal(); toast('Categoria atualizada'); show('products') } catch (z) { toast(z.message) } } }
async function deleteCategory(id, nome) { const p = window.adminProducts?.items || []; const subs = (window.adminCategories?.subcategorias || []).filter(s => s.categoria_id === id); const prodCount = p.filter(x => x.categoria_id === id).length; let msg = `Excluir a categoria "${nome}"?`; if (prodCount > 0 || subs.length > 0) { msg += `\n\n- ${prodCount} produto(s) vinculado(s) ficarão "Sem categoria".`; if (subs.length > 0) msg += `\n- ${subs.length} subcategoria(s) associada(s) também serão excluídas.` } msg += `\n\nO histórico de pedidos e estoque é preservado. Deseja continuar?`; if (!confirm(msg)) return; try { await api('/api/categories/' + id, { method: 'DELETE' }); closeModal(); toast(`Categoria "${nome}" excluída com sucesso`); show('products') } catch (e) { toast(e.message, true) } }
async function deleteSubcategory(id, nome, catId) { const p = window.adminProducts?.items || []; const prodCount = p.filter(x => x.subcategoria_id === id).length; let msg = `Excluir a subcategoria "${nome}"?`; if (prodCount > 0) { msg += `\n\n- ${prodCount} produto(s) vinculado(s) ficarão sem subcategoria (permanecem na categoria principal).` } msg += `\n\nO histórico de pedidos e estoque é preservado. Deseja continuar?`; if (!confirm(msg)) return; try { await api('/api/subcategories/' + id, { method: 'DELETE' }); closeModal(); toast(`Subcategoria "${nome}" excluída com sucesso`); const cId = catId || window.adminCurrentCatId; if (cId) { const [newP, newC] = await Promise.all([api('/api/products?limit=100000'), api('/api/categories')]); window.adminProducts = newP; window.adminCategories = newC; window.catalogCategories = newC.categorias; window.catalogSubcategories = newC.subcategorias; adminSubcategorias(cId) } else { show('products') } } catch (e) { toast(e.message, true) } }
function newSubcategory(defaultCatId) { const cats = window.catalogCategories || window.adminCategories?.categorias || []; modal('Nova subcategoria', `<form id="subForm" class="form"><div class="field"><label>Categoria vinculada</label><select name="categoria_id" required><option value="">Selecione a categoria...</option>${cats.map(c => `<option value="${c.id}" ${c.id === defaultCatId ? 'selected' : ''}>${esc(c.nome)}</option>`).join('')}</select></div><div class="field"><label>Nome da subcategoria</label><input name="nome" required maxlength="120" placeholder="Ex: Latas, Long Neck, Garrafas..."></div><div class="field"><label>Slug (opcional)</label><input name="slug" placeholder="ex: latas"></div><div class="field"><label>Ordem de exibição</label><input name="ordem" type="number" value="0"></div><div class="actions" style="grid-column:1/-1;display:flex;justify-content:flex-end;gap:8px;margin-top:10px"><button type="button" class="btn" onclick="closeModal()">Cancelar</button><button class="btn primary">Criar subcategoria</button></div></form>`); $('#subForm').onsubmit = async e => { e.preventDefault(); try { const b = Object.fromEntries(new FormData(e.currentTarget)); b.ordem = Number(b.ordem || 0); await api('/api/subcategories', { method: 'POST', body: JSON.stringify(b) }); closeModal(); toast('Subcategoria criada com sucesso'); if (defaultCatId) { const [newP, newC] = await Promise.all([api('/api/products?limit=100000'), api('/api/categories')]); window.adminProducts = newP; window.adminCategories = newC; window.catalogCategories = newC.categorias; window.catalogSubcategories = newC.subcategorias; adminSubcategorias(defaultCatId) } else { show('products') } } catch (x) { toast(x.message, true) } } }
function editSubcategory(s) { const cats = window.catalogCategories || window.adminCategories?.categorias || []; modal('Editar subcategoria', `<form id="editSubForm" class="form"><div class="field"><label>Categoria vinculada</label><select name="categoria_id" required>${cats.map(c => `<option value="${c.id}" ${c.id === s.categoria_id ? 'selected' : ''}>${esc(c.nome)}</option>`).join('')}</select></div><div class="field"><label>Nome da subcategoria</label><input name="nome" value="${esc(s.nome)}" required maxlength="120"></div><div class="field"><label>Slug</label><input name="slug" value="${esc(s.slug || '')}"></div><div class="field"><label>Ordem de exibição</label><input name="ordem" type="number" value="${s.ordem || 0}"></div><div class="field"><label>Status</label><select name="ativo"><option value="1" ${s.ativo ? 'selected' : ''}>Ativa</option><option value="0" ${!s.ativo ? 'selected' : ''}>Inativa</option></select></div><div class="actions" style="grid-column:1/-1;display:flex;justify-content:space-between;align-items:center;margin-top:14px"><button type="button" class="btn" style="color:#b42318;border-color:#f5b5b5" onclick="deleteSubcategory('${s.id}',parseJsonArg('${jsonArg(s.nome)}'),'${s.categoria_id}')">🗑 Excluir subcategoria</button><div style="display:flex;gap:8px"><button type="button" class="btn" onclick="closeModal()">Cancelar</button><button class="btn primary">Salvar subcategoria</button></div></div></form>`); $('#editSubForm').onsubmit = async e => { e.preventDefault(); try { const b = Object.fromEntries(new FormData(e.currentTarget)); b.ordem = Number(b.ordem || 0); b.ativo = Number(b.ativo || 1); await api('/api/subcategories/' + s.id, { method: 'PUT', body: JSON.stringify(b) }); closeModal(); toast('Subcategoria atualizada com sucesso'); if (window.adminCurrentCatId) { const [newP, newC] = await Promise.all([api('/api/products?limit=100000'), api('/api/categories')]); window.adminProducts = newP; window.adminCategories = newC; window.catalogCategories = newC.categorias; window.catalogSubcategories = newC.subcategorias; adminSubcategorias(window.adminCurrentCatId) } else { show('products') } } catch (z) { toast(z.message, true) } } }
async function stock(v) {
  const x = await api('/api/stock?limit=100000');
  window._stockData = x.items || [];
  window._stockOnlyCritical = false;
  const criticalItems = (x.items || []).filter(i => i.status === 'CRITICO' || i.status === 'SEM_ESTOQUE' || Number(i.quantidade_disponivel) <= Number(i.estoque_minimo));
  const criticalCount = criticalItems.length;

  v.innerHTML = `
    <div class="panel">
      <div class="panel-title" style="flex-wrap:wrap;gap:12px">
        <div>
          <h3>Estoque Inteligente</h3>
          <p class="muted">Módulo independente do catálogo. Alterações aqui não alteram nome, preço, categoria ou fotos.</p>
        </div>
        <div class="actions" style="display:flex;flex-wrap:wrap;gap:8px;align-items:center">
          <input id="stockSearch" class="search" style="max-width:240px" placeholder="Pesquisar por nome, SKU..." oninput="stockFilter(this)">
          <select id="stockStatusFilter" class="field-input" style="max-width:200px;padding:9px 12px;font-size:13px;border-radius:8px" onchange="stockFilter()">
            <option value="ALL">Todos os status</option>
            <option value="CRITICAL">⚠️ Itens Críticos (${criticalCount})</option>
            <option value="SEM_ESTOQUE">Sem estoque (0 un)</option>
            <option value="CRITICO">Estoque crítico (≤ mínimo)</option>
            <option value="ATENCAO">Atenção</option>
            <option value="OK">Estoque normal (OK)</option>
          </select>
          <button id="btnStockCritical" class="btn" style="background:#dc2626;border-color:#b91c1c;color:#fff;font-weight:750" onclick="toggleStockCriticalFilter()">
            ⚠️ Mostrar Itens Críticos (${criticalCount})
          </button>
          <button class="btn" style="background:var(--xv-brand-navy,#061a4f);border-color:#021136;color:#fff;font-weight:750" onclick="show('inbound')">
            📥 Compra e Recebimento de Mercadorias
          </button>
          <button class="btn primary" onclick="exportStockPdf()">⇩ PDF do estoque</button>
        </div>
      </div>
      <div class="stock-kpis">
        <span><b>${x.total}</b> itens</span>
        <span style="cursor:pointer;border-bottom:1px dashed #f87171" onclick="toggleStockCriticalFilter(true)" title="Clique para filtrar e exibir apenas itens críticos">
          <b style="color:${criticalCount > 0 ? '#ef4444' : 'inherit'}">${criticalCount}</b> críticos 🔍
        </span>
        <span><b>${(x.items || []).reduce((a, i) => a + Number(i.quantidade_reservada || 0), 0)}</b> reservados</span>
      </div>
      <div id="stockCriticalNotice" style="display:none;background:#fef2f2;border:1px solid #fecaca;color:#991b1b;padding:10px 14px;border-radius:8px;margin-top:12px;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">
        <div style="display:flex;align-items:center;gap:8px">
          <span style="font-size:16px">⚠️</span>
          <span><strong>Filtro de Itens Críticos Ativo:</strong> Exibindo apenas produtos com saldo zero ou abaixo do estoque mínimo (${criticalCount} produtos necessitando reposição).</span>
        </div>
        <div style="display:flex;gap:8px">
          <button class="btn" style="font-size:12px;padding:4px 10px;background:#061a4f;color:#fff;font-weight:700" onclick="show('inbound')">📥 Comprar / Repor na Doca</button>
          <button class="btn" style="font-size:12px;padding:4px 10px;background:#fff;border-color:#fca5a5;color:#991b1b;font-weight:700" onclick="toggleStockCriticalFilter(false)">✕ Exibir Todos</button>
        </div>
      </div>
    </div>
    <div id="stockTable" class="tablewrap">
      <table class="table">
        <thead>
          <tr>
            <th>Produto</th>
            <th>SKU</th>
            <th>Descrição</th>
            <th>Disponível</th>
            <th>Reservado</th>
            <th>Mínimo</th>
            <th>Status</th>
            <th>Ações</th>
          </tr>
        </thead>
        <tbody>${(x.items || []).map(stockRow).join('')}</tbody>
      </table>
    </div>
  `;
}
function stockRow(x) {
  const isCritical = x.status === 'CRITICO' || x.status === 'SEM_ESTOQUE' || Number(x.quantidade_disponivel) <= Number(x.estoque_minimo);
  const isZero = Number(x.quantidade_disponivel) <= 0 || x.status === 'SEM_ESTOQUE';
  let badgeHtml = '';
  if (isZero) {
    badgeHtml = `<span class="badge" style="background:#fee2e2;color:#991b1b;border:1px solid #fca5a5;font-weight:800">⛔ SEM ESTOQUE</span>`;
  } else if (x.status === 'CRITICO' || Number(x.quantidade_disponivel) <= Number(x.estoque_minimo)) {
    badgeHtml = `<span class="badge" style="background:#ffedd5;color:#9a3412;border:1px solid #fdba74;font-weight:800">⚠️ CRÍTICO</span>`;
  } else if (x.status === 'ATENCAO') {
    badgeHtml = `<span class="badge" style="background:#fef9c3;color:#854d0e;border:1px solid #fde047;font-weight:750">⚡ ATENÇÃO</span>`;
  } else {
    badgeHtml = `<span class="badge" style="background:#dcfce7;color:#166534;border:1px solid #86efac;font-weight:750">✓ OK</span>`;
  }

  return `
    <tr data-stock-text="${esc(productSearchHaystack(x))}"
        data-stock-status="${esc(x.status)}"
        data-stock-critical="${isCritical ? '1' : '0'}"
        style="${isZero ? 'background:rgba(239,68,68,0.06);' : (isCritical ? 'background:rgba(249,115,22,0.04);' : '')}">
      <td>
        <div class="catalog-product-cell">
          ${x.foto_url ? `<img class="catalog-mini-photo" src="${esc(x.foto_url)}" alt="" onerror="this.onerror=null;this.replaceWith(Object.assign(document.createElement('div'),{className:'catalog-mini-photo placeholder',textContent:'XV'}))">` : '<div class="catalog-mini-photo placeholder">XV</div>'}
          <div>
            <strong>${esc(x.nome)}</strong><br>
            <small>${esc([x.marca, x.sabor, x.tamanho].filter(Boolean).join(' · '))}</small>
          </div>
        </div>
      </td>
      <td>${esc(x.sku || '-')}</td>
      <td>${esc(x.descricao || '-')}</td>
      <td><strong style="font-size:14px;color:${isZero ? '#dc2626' : (isCritical ? '#ea580c' : 'inherit')}">${x.quantidade_disponivel}</strong></td>
      <td>${x.quantidade_reservada}</td>
      <td>${x.estoque_minimo}</td>
      <td>${badgeHtml}</td>
      <td>
        <div style="display:flex;gap:4px;flex-wrap:wrap;align-items:center">
          <button class="btn" style="padding:6px 10px;font-size:12px" onclick="adjustStock('${x.id}')">Movimentar</button>
          <button class="btn" style="padding:6px 10px;font-size:12px" onclick="stockHistory('${x.id}')">Histórico</button>
          ${isCritical ? `<button class="btn" style="padding:6px 10px;font-size:12px;background:var(--xv-brand-orange,#fd5e02);border-color:#e05302;color:#fff;font-weight:750" onclick="show('inbound')" title="Ir para Compra e Recebimento de Mercadorias para repor este item">📥 Comprar</button>` : ''}
        </div>
      </td>
    </tr>
  `;
}
function stockFilter(elem) {
  const q = normSearch($('#stockSearch')?.value).trim();
  const stFilter = $('#stockStatusFilter')?.value || (window._stockOnlyCritical ? 'CRITICAL' : 'ALL');
  const isCriticalOnly = stFilter === 'CRITICAL' || window._stockOnlyCritical;

  const notice = document.getElementById('stockCriticalNotice');
  if (notice) notice.style.display = isCriticalOnly ? 'flex' : 'none';

  const btnCrit = document.getElementById('btnStockCritical');
  if (btnCrit) {
    if (isCriticalOnly) {
      btnCrit.style.background = '#991b1b';
      btnCrit.innerHTML = '✓ Mostrando Críticos';
    } else {
      btnCrit.style.background = '#dc2626';
      const critRows = document.querySelectorAll('#stockTable tbody tr[data-stock-critical="1"]').length;
      btnCrit.innerHTML = `⚠️ Mostrar Itens Críticos (${critRows})`;
    }
  }

  document.querySelectorAll('#stockTable tbody tr').forEach(r => {
    const textMatch = !q || (r.dataset.stockText || '').includes(q);
    let statusMatch = true;
    if (isCriticalOnly) {
      statusMatch = r.dataset.stockCritical === '1';
    } else if (stFilter === 'SEM_ESTOQUE') {
      statusMatch = r.dataset.stockStatus === 'SEM_ESTOQUE';
    } else if (stFilter === 'CRITICO') {
      statusMatch = r.dataset.stockStatus === 'CRITICO';
    } else if (stFilter === 'ATENCAO') {
      statusMatch = r.dataset.stockStatus === 'ATENCAO';
    } else if (stFilter === 'OK') {
      statusMatch = r.dataset.stockStatus === 'OK';
    }
    r.style.display = (textMatch && statusMatch) ? '' : 'none';
  });
}
window.toggleStockCriticalFilter = function (forceVal) {
  if (typeof forceVal === 'boolean') {
    window._stockOnlyCritical = forceVal;
  } else {
    window._stockOnlyCritical = !window._stockOnlyCritical;
  }
  const sel = document.getElementById('stockStatusFilter');
  if (sel) {
    sel.value = window._stockOnlyCritical ? 'CRITICAL' : 'ALL';
  }
  stockFilter();
};
window.showCriticalStock = async function () {
  await show('stock');
  toggleStockCriticalFilter(true);
};
function exportStockPdf() { downloadAuthFile('/api/admin/export/stock.pdf', 'xiquim-vargas-estoque.pdf') }
async function stockHistory(id) { try { const x = await api('/api/stock/' + id + '/movements'); modal('Histórico de estoque', `<div class="tablewrap"><table class="table"><thead><tr><th>Data</th><th>Tipo</th><th>Delta</th><th>Saldo</th><th>Operador</th><th>Observação</th></tr></thead><tbody>${x.items.map(m => `<tr><td>${new Date(m.created_at).toLocaleString('pt-BR')}</td><td>${esc(m.tipo)}</td><td>${m.quantidade > 0 ? '+' : ''}${m.quantidade}</td><td>${m.quantidade_posterior}</td><td>${esc(m.operador_nome || '-')}</td><td>${esc(m.observacao || '-')}</td></tr>`).join('') || '<tr><td colspan="6">Sem movimentações.</td></tr>'}</tbody></table></div>`) } catch (e) { toast(e.message) } }
function updateStockModalUI() { const tipo = $('#stockTipoSelect')?.value || 'ENTRADA'; const opWrap = $('#stockOpWrap'); const opSelect = $('#stockOpSelect'); const lbl = $('#stockDeltaLabel'); const input = $('#stockDeltaInput'); const preview = $('#stockPreviewBox'); const cur = Number($('#stockForm')?.dataset.currentStock || 0); if (tipo === 'ENTRADA') { if (opWrap) opWrap.style.display = 'none'; if (lbl) lbl.textContent = 'Quantidade de entrada (somar ao estoque)'; if (input) { input.min = '1'; input.placeholder = 'Ex: 10' } } else if (tipo === 'SAIDA') { if (opWrap) opWrap.style.display = 'none'; if (lbl) lbl.textContent = 'Quantidade de saída / baixa (subtrair do estoque)'; if (input) { input.min = '1'; input.placeholder = 'Ex: 5' } } else if (tipo === 'AJUSTE') { if (opWrap) { opWrap.style.display = 'block'; if (opSelect && !['SAIDA', 'ENTRADA'].includes(opSelect.value)) opSelect.innerHTML = '<option value="SAIDA">Subtrair do estoque (-)</option><option value="ENTRADA">Somar ao estoque (+)</option>' } if (lbl) lbl.textContent = 'Quantidade do ajuste'; if (input) { input.removeAttribute('min'); input.placeholder = 'Ex: 5' } } else if (tipo === 'INVENTARIO') { if (opWrap) { opWrap.style.display = 'block'; if (opSelect && !['SALDO', 'SAIDA', 'ENTRADA'].includes(opSelect.value)) opSelect.innerHTML = '<option value="SALDO">Definir novo saldo exato (contagem física)</option><option value="SAIDA">Subtrair diferença (-)</option><option value="ENTRADA">Somar diferença (+)</option>' } const mode = opSelect?.value || 'SALDO'; if (lbl) lbl.textContent = mode === 'SALDO' ? 'Novo saldo físico em estoque (un)' : 'Quantidade a movimentar'; if (input) { input.min = '0'; input.placeholder = mode === 'SALDO' ? String(cur) : 'Ex: 5' } } const raw = Number(input?.value || 0); let next = cur; if (input?.value !== '' && !Number.isNaN(raw)) { if (tipo === 'ENTRADA') next = cur + Math.abs(raw); else if (tipo === 'SAIDA') next = cur - Math.abs(raw); else if (tipo === 'AJUSTE') { const op = opSelect?.value || 'SAIDA'; next = raw < 0 ? cur + raw : (op === 'SAIDA' ? cur - Math.abs(raw) : cur + Math.abs(raw)) } else if (tipo === 'INVENTARIO') { const op = opSelect?.value || 'SALDO'; next = op === 'SALDO' ? Math.max(0, raw) : (op === 'SAIDA' ? cur - Math.abs(raw) : cur + Math.abs(raw)) } } if (preview) { preview.innerHTML = `Saldo atual: <strong>${cur} un</strong> → Novo saldo: <strong style="color:${next < 0 ? '#b42318' : 'var(--xv-brand-navy,#061a4f)'}">${next} un</strong> (${next - cur >= 0 ? '+' + (next - cur) : (next - cur)} un)` } }
function adjustStock(id) { const row = document.querySelector(`button[onclick*="adjustStock('${id}')"]`)?.closest('tr'); const curAvail = Number(row?.querySelector('td:nth-child(4) strong')?.textContent || 0); const curMin = Number(row?.querySelector('td:nth-child(6)')?.textContent || 0); modal('Movimentar estoque', `<form id="stockForm" data-current-stock="${curAvail}"><div class="field"><label>Tipo de movimentação</label><select id="stockTipoSelect" name="tipo" onchange="const op=$('#stockOpSelect');if(op){if(this.value==='AJUSTE')op.innerHTML='<option value=\\'SAIDA\\'>Subtrair do estoque (-)</option><option value=\\'ENTRADA\\'>Somar ao estoque (+)</option>';else if(this.value==='INVENTARIO')op.innerHTML='<option value=\\'SALDO\\'>Definir novo saldo exato (contagem física)</option><option value=\\'SAIDA\\'>Subtrair diferença (-)</option><option value=\\'ENTRADA\\'>Somar diferença (+)</option>';}updateStockModalUI()"><option value="ENTRADA">ENTRADA (+ Somar ao estoque)</option><option value="SAIDA">SAÍDA (- Subtrair do estoque)</option><option value="AJUSTE">AJUSTE (+ / - Correção de saldo)</option><option value="INVENTARIO">INVENTÁRIO (Contagem física)</option></select></div><div class="field" id="stockOpWrap" style="display:none"><label>Operação</label><select id="stockOpSelect" name="operacao" onchange="updateStockModalUI()"><option value="SAIDA">Subtrair do estoque (-)</option><option value="ENTRADA">Somar ao estoque (+)</option></select></div><div class="field"><label id="stockDeltaLabel">Quantidade de entrada (somar ao estoque)</label><input id="stockDeltaInput" name="delta" type="number" required oninput="updateStockModalUI()"></div><div id="stockPreviewBox" style="padding:10px 12px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;font-size:13px;margin:8px 0">Saldo atual: <strong>${curAvail} un</strong></div><div class="field"><label>Estoque mínimo</label><input name="estoque_minimo" type="number" min="0" value="${curMin}"></div><div class="field"><label>Observação</label><input name="observacao" placeholder="Motivo ou referência da movimentação"></div><br><button class="btn primary">Aplicar movimentação</button></form>`); updateStockModalUI(); $('#stockForm').onsubmit = async e => { e.preventDefault(); try { const b = Object.fromEntries(new FormData(e.currentTarget)); const tipo = String(b.tipo || 'ENTRADA').toUpperCase(); const op = String(b.operacao || '').toUpperCase(); const raw = Number(b.delta); if (tipo === 'ENTRADA') { b.delta = Math.abs(raw); b.operacao = 'ENTRADA' } else if (tipo === 'SAIDA') { b.delta = -Math.abs(raw); b.operacao = 'SAIDA' } else if (tipo === 'AJUSTE') { b.delta = raw < 0 ? raw : (op === 'SAIDA' ? -Math.abs(raw) : Math.abs(raw)); b.operacao = b.delta < 0 ? 'SAIDA' : 'ENTRADA' } else if (tipo === 'INVENTARIO') { if (op === 'SALDO' || !op) { b.novo_saldo = Math.max(0, raw); b.delta = b.novo_saldo - curAvail; b.operacao = 'SALDO' } else { b.delta = op === 'SAIDA' ? -Math.abs(raw) : Math.abs(raw) } } if (b.estoque_minimo !== '') b.estoque_minimo = Number(b.estoque_minimo); else delete b.estoque_minimo; const res = await api('/api/stock/' + id, { method: 'POST', body: JSON.stringify(b) }); closeModal(); if (row && res?.item) { const availCell = row.querySelector('td:nth-child(4) strong'); if (availCell) availCell.textContent = res.item.quantidade_disponivel; row.classList.add('xv-flash-updated'); setTimeout(() => row.classList.remove('xv-flash-updated'), 900) } toast('Estoque movimentado com sucesso!'); Realtime.emit('stock_changed', { id, delta: b.delta }); refreshCurrentViewSilently('stock_changed') } catch (x) { toast(x.message, true); refreshCurrentViewSilently('stock_changed') } } }
window.openCrmWhatsApp = function (phone, clientName, days, topProductsJson) {
  const cleanPhone = String(phone || '').replace(/\D/g, '');
  if (!cleanPhone) return toast('Cliente sem telefone cadastrado.');
  let topProducts = [];
  try { topProducts = typeof topProductsJson === 'string' ? JSON.parse(topProductsJson) : (topProductsJson || []); } catch (e) { }
  const prodsText = topProducts && topProducts.length ? topProducts.slice(0, 2).join(' e ') : 'seus produtos habituais';
  const daysText = (days !== null && days !== undefined && days !== '') ? `Faz ${days} dias desde o seu último pedido.` : 'Esperamos que esteja tudo bem!';
  const msg = encodeURIComponent(`Olá ${clientName}! Aqui é da Distribuidora Xiquim Vargas. ${daysText} Notamos que ${prodsText} podem estar em baixa no seu estoque. Temos pronta entrega com ótimas condições nesta semana. Gostaria que gerássemos o seu pedido de reposição agora?`);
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
              <small class="muted">${new Date(it.created_at).toLocaleString('pt-BR')} · por <b>${esc(it.usuario_nome || 'Operador')}</b></small>
            </div>
            <div style="color:#1e293b;font-size:13px;line-height:1.45;">${esc(it.descricao)}</div>
          </div>
        `).join('') : '<div class="empty-state" style="padding:18px;">Nenhuma interação registrada ainda para este cliente.</div>'}
      </div>
    `);

    $('#crmInteractionForm').onsubmit = async (e) => {
      e.preventDefault();
      const b = Object.fromEntries(new FormData(e.currentTarget));
      try {
        await api('/api/clients/' + clientId + '/interactions', {
          method: 'POST',
          body: JSON.stringify(b)
        });
        toast('Interação registrada com sucesso!');
        closeModal();
        if (typeof window.refreshCrmData === 'function') window.refreshCrmData();
      } catch (err) {
        toast(err.message);
      }
    };
  } catch (err) {
    toast(err.message);
  }
};

window.onClientsSellerFilterChange = function (val) {
  window._selectedClientSellerFilter = val !== undefined ? String(val || '') : (document.getElementById('clientsSellerFilter')?.value || '');
  window.currentCrmRfmFilter = 'ALL';
  const sel = document.getElementById('clientsSellerFilter');
  if (sel && sel.value !== window._selectedClientSellerFilter) sel.value = window._selectedClientSellerFilter;
  renderClientsUI();
};

window.renderClientsUI = function () {
  const tab = window.currentClientTab || 'crm';
  const sq = document.getElementById('clientsSearch')?.value.toLowerCase().trim() || '';
  const sellerFilterEl = document.getElementById('clientsSellerFilter');
  const sellerFilter = sellerFilterEl ? sellerFilterEl.value : (window._selectedClientSellerFilter || '');
  window._selectedClientSellerFilter = sellerFilter;

  const sellersList = window._clientsSellers || [];
  const sellerById = new Map(sellersList.map(s => [String(s.id), s.nome]));
  const selectedSellerName = sellerFilter === '__SEM_VENDEDOR__'
    ? 'Sem Vendedor (Web / Direto)'
    : (sellerById.get(String(sellerFilter)) || sellerFilter || '');

  const rawClients = (window._clientsData || []).filter(x => x.id !== 'CLIENTE-BALCAO');
  const clientById = new Map(rawClients.map(c => [String(c.id), c]));

  const matchesSellerFilter = (x) => {
    const vid = String(x.vendedor_id || clientById.get(String(x.id))?.vendedor_id || '');
    const vnome = String(x.vendedor_nome || clientById.get(String(x.id))?.vendedor_nome || sellerById.get(vid) || '');
    if (sellerFilter === '__SEM_VENDEDOR__') return !vid;
    if (!sellerFilter) return true;
    return vid === String(sellerFilter) || (selectedSellerName && vnome.toLowerCase() === selectedSellerName.toLowerCase());
  };

  if (tab === 'crm') {
    const crm = window._crmData || { summary: {}, items: [] };
    const rfmFilter = window.currentCrmRfmFilter || 'ALL';
    const crmMap = new Map();
    for (const item of (crm.items || [])) {
      if (item.id === 'CLIENTE-BALCAO') continue;
      const cRef = clientById.get(String(item.id));
      const vid = item.vendedor_id || cRef?.vendedor_id || null;
      const vnome = item.vendedor_nome || cRef?.vendedor_nome || (vid ? sellerById.get(String(vid)) : null) || null;
      crmMap.set(String(item.id), { ...item, vendedor_id: vid, vendedor_nome: vnome });
    }
    for (const c of rawClients) {
      if (!crmMap.has(String(c.id))) {
        const vid = c.vendedor_id || null;
        const vnome = c.vendedor_nome || (vid ? sellerById.get(String(vid)) : null) || null;
        crmMap.set(String(c.id), {
          ...c,
          vendedor_id: vid,
          vendedor_nome: vnome,
          total_pedidos: 0,
          faturamento_total: 0,
          ticket_medio: 0,
          dias_sem_comprar: null,
          status_rfm: 'NOVO',
          top_produtos: [],
          ultima_interacao: null
        });
      }
    }
    let baseItems = [...crmMap.values()].filter(matchesSellerFilter);

    const totalConcluidos = baseItems.reduce((a, b) => a + Number(b.total_pedidos || 0), 0);
    const totalFaturamento = baseItems.reduce((a, b) => a + Number(b.faturamento_total || 0), 0);
    const ativosCount = baseItems.filter(x => x.status_rfm === 'ATIVO' || x.status_rfm === 'VIP').length;
    const s = sellerFilter ? {
      total_clientes: baseItems.length,
      ativos: ativosCount,
      vips: baseItems.filter(x => x.status_rfm === 'VIP').length,
      em_risco: baseItems.filter(x => x.status_rfm === 'EM_RISCO').length,
      inativos: baseItems.filter(x => x.status_rfm === 'INATIVO').length,
      novos: baseItems.filter(x => x.status_rfm === 'NOVO').length,
      ticket_medio: totalConcluidos > 0 ? (totalFaturamento / totalConcluidos) : 0,
      faturamento_total: totalFaturamento,
      taxa_saude_carteira: baseItems.length > 0 ? Math.round((ativosCount / baseItems.length) * 100) : 0
    } : (crm.summary || {});

    let filtered = baseItems;
    if (rfmFilter !== 'ALL') {
      if (rfmFilter === 'EM_RISCO') filtered = filtered.filter(x => x.status_rfm === 'EM_RISCO');
      else if (rfmFilter === 'VIP') filtered = filtered.filter(x => x.status_rfm === 'VIP');
      else if (rfmFilter === 'ATIVO') filtered = filtered.filter(x => x.status_rfm === 'ATIVO');
      else if (rfmFilter === 'INATIVO') filtered = filtered.filter(x => x.status_rfm === 'INATIVO');
      else if (rfmFilter === 'NOVO') filtered = filtered.filter(x => x.status_rfm === 'NOVO');
    }

    if (sq) {
      filtered = filtered.filter(x =>
        (x.razao_social || '').toLowerCase().includes(sq) ||
        (x.nome_fantasia || '').toLowerCase().includes(sq) ||
        (x.cnpj_cpf || '').toLowerCase().includes(sq) ||
        (x.telefone || '').toLowerCase().includes(sq) ||
        (x.bairro || '').toLowerCase().includes(sq) ||
        (x.cidade || '').toLowerCase().includes(sq) ||
        (x.vendedor_nome || '').toLowerCase().includes(sq)
      );
    }
    const sellerBanner = sellerFilter ? `
      <div style="margin-bottom:14px;padding:12px 16px;background:rgba(2,29,96,0.06);border:1px solid rgba(2,29,96,0.18);border-left:4px solid var(--xv-orange,#fd5e02);border-radius:10px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;">
        <div>
          <strong>👤 Carteira Selecionada: ${esc(selectedSellerName)}</strong>
          <span class="badge" style="margin-left:8px;background:#021d60;color:#fff;">${baseItems.length} cliente(s) na carteira</span>
        </div>
        <div style="display:flex;gap:8px;align-items:center;">
          ${sellerFilter !== '__SEM_VENDEDOR__' ? `<button type="button" class="btn primary" style="padding:6px 12px;font-size:12px;" onclick="newClient('${esc(sellerFilter)}')">+ Novo Cliente nesta Carteira</button>` : ''}
          <button type="button" class="btn" style="padding:6px 12px;font-size:12px;" onclick="onClientsSellerFilterChange('')">✕ Mostrar Todos os Vendedores</button>
        </div>
      </div>
    ` : '';
    const html = `
      ${sellerBanner}
      <div class="grid" style="margin-bottom:16px;">
        <div class="card kpi" style="border-top:4px solid var(--xv-navy);">
          <div style="font-size:13px;color:#8193a9;margin-bottom:4px;">👥 Carteira de Clientes</div>
          <div class="v">${s.total_clientes || 0}</div>
          <div style="font-size:11px;color:#64748b;margin-top:4px;">${s.taxa_saude_carteira || 0}% de saúde da base</div>
        </div>
        <div class="card kpi" style="border-top:4px solid #021D60;">
          <div style="font-size:13px;color:#8193a9;margin-bottom:4px;">🟢 Recorrentes Ativos (≤15d)</div>
          <div class="v" style="color:#10b981;">${s.ativos || 0}</div>
          <div style="font-size:11px;color:#10b981;margin-top:4px;">Comprando no ciclo ideal</div>
        </div>
        <div class="card kpi" style="border-top:4px solid #021D60;">
          <div style="font-size:13px;color:#8193a9;margin-bottom:4px;">⚠️ Em Risco / Churn (16–45d)</div>
          <div class="v" style="color:#f59e0b;">${s.em_risco || 0}</div>
          <div style="font-size:11px;color:#d97706;margin-top:4px;">Atenção: ciclo de recompra atrasado</div>
        </div>
        <div class="card kpi" style="border-top:4px solid #021D60;">
          <div style="font-size:13px;color:#8193a9;margin-bottom:4px;">🔴 Inativos / Dormientes (>45d)</div>
          <div class="v" style="color:#ef4444;">${s.inativos || 0}</div>
          <div style="font-size:11px;color:#ef4444;margin-top:4px;">Requerem reativação urgente</div>
        </div>
        <div class="card kpi" style="border-top:4px solid #021D60;">
          <div style="font-size:13px;color:#8193a9;margin-bottom:4px;">⭐ Clientes VIPs</div>
          <div class="v" style="color:#8b5cf6;">${s.vips || 0}</div>
          <div style="font-size:11px;color:#8b5cf6;margin-top:4px;">Alto faturamento e frequência</div>
        </div>
        <div class="card kpi" style="border-top:4px solid #021D60;">
          <div style="font-size:13px;color:#8193a9;margin-bottom:4px;">💰 Ticket Médio Geral</div>
          <div class="v" style="font-size:22px;">${brl(s.ticket_medio || 0)}</div>
          <div style="font-size:11px;color:#64748b;margin-top:4px;">Média por pedido concluído</div>
        </div>
      </div>

      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:14px;">
        <span style="font-size:12px;color:#64748b;font-weight:800;">Filtro RFM:</span>
        <button type="button" class="crm-filter-pill ${rfmFilter === 'ALL' ? 'active' : ''}" onclick="window.currentCrmRfmFilter='ALL';renderClientsUI()">Todos (${s.total_clientes || 0})</button>
        <button type="button" class="crm-filter-pill ${rfmFilter === 'EM_RISCO' ? 'active' : ''}" style="border-color:#f59e0b;color:${rfmFilter === 'EM_RISCO' ? '#fff' : '#b45309'}" onclick="window.currentCrmRfmFilter='EM_RISCO';renderClientsUI()">⚠️ Em Risco (${s.em_risco || 0})</button>
        <button type="button" class="crm-filter-pill ${rfmFilter === 'VIP' ? 'active' : ''}" style="border-color:#8b5cf6;color:${rfmFilter === 'VIP' ? '#fff' : '#6d28d9'}" onclick="window.currentCrmRfmFilter='VIP';renderClientsUI()">⭐ VIPs (${s.vips || 0})</button>
        <button type="button" class="crm-filter-pill ${rfmFilter === 'ATIVO' ? 'active' : ''}" style="border-color:#10b981;color:${rfmFilter === 'ATIVO' ? '#fff' : '#047857'}" onclick="window.currentCrmRfmFilter='ATIVO';renderClientsUI()">🟢 Ativos (${s.ativos || 0})</button>
        <button type="button" class="crm-filter-pill ${rfmFilter === 'INATIVO' ? 'active' : ''}" style="border-color:#ef4444;color:${rfmFilter === 'INATIVO' ? '#fff' : '#b91c1c'}" onclick="window.currentCrmRfmFilter='INATIVO';renderClientsUI()">🔴 Inativos (${s.inativos || 0})</button>
        <button type="button" class="crm-filter-pill ${rfmFilter === 'NOVO' ? 'active' : ''}" onclick="window.currentCrmRfmFilter='NOVO';renderClientsUI()">Novos (${s.novos || 0})</button>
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
      if (days !== null) {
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
                <tr>
                  <td>
                    <button class="btn" style="text-align:left;padding:4px 8px;font-size:13px;" onclick="clientProfile('${x.id}')">
                      <strong>${esc(x.razao_social || x.nome_fantasia)}</strong>
                    </button>
                    <div style="font-size:11px;color:#64748b;margin-top:3px;">
                      ${esc(x.bairro || x.cidade || 'Sem bairro')} · 👤 ${esc(x.vendedor_nome || 'Sem vendedor')}
                    </div>
                  </td>
                  <td><span class="crm-badge-rfm ${rfmClass}">${rfmLabel}</span></td>
                  <td>${recBadge}</td>
                  <td>
                    <strong>${brl(x.faturamento_total)}</strong>
                    <div style="font-size:11px;color:#64748b;margin-top:2px;">${x.total_pedidos} pedido(s) · Méd: ${brl(x.ticket_medio)}</div>
                  </td>
                  <td style="max-width:220px;white-space:normal;">${topChips}</td>
                  <td>${lastIntText}</td>
                  <td style="text-align:right;">
                    <div style="display:inline-flex;gap:5px;align-items:center;">
                      <button class="btn-crm-wpp" title="Conversar no WhatsApp com mensagem inteligente" onclick="openCrmWhatsApp('${x.telefone || ''}', parseJsonArg('${jsonArg(x.razao_social || x.nome_fantasia)}'), ${days !== null ? days : 'null'}, parseJsonArg('${jsonArg(JSON.stringify(x.top_produtos || []))}'))">📲 WhatsApp</button>
                      <button class="btn" title="Repetir último pedido" style="padding:6px 9px;font-size:12px;" onclick="repeatClient('${x.id}')">↻</button>
                      <button class="btn" title="Linha do Tempo CRM e Registro de Contatos" style="padding:6px 9px;font-size:12px;" onclick="crmInteractionsModal('${x.id}', parseJsonArg('${jsonArg(x.razao_social || x.nome_fantasia)}'))">📝</button>
                      <button class="btn" title="Perfil 360º" style="padding:6px 9px;font-size:12px;" onclick="clientProfile('${x.id}')">👁</button>
                      <button class="btn danger" title="Excluir este cliente" style="padding:6px 9px;font-size:12px;" onclick="deleteClient('${x.id}', parseJsonArg('${jsonArg(x.razao_social || x.nome_fantasia)}'))">🗑️</button>
                    </div>
                  </td>
                </tr>
              `;
    }).join('') || '<tr><td colspan="7" class="empty-state">Nenhum cliente encontrado com os filtros selecionados.</td></tr>'}
          </tbody>
        </table>
      </div>
    `;
    const host = document.getElementById('clientsContent');
    if (host) host.innerHTML = html;
  } else {
    // Tab Listagem Geral Clássica
    let filtered = rawClients.map(x => ({
      ...x,
      vendedor_nome: x.vendedor_nome || (x.vendedor_id ? sellerById.get(String(x.vendedor_id)) : null) || null
    })).filter(matchesSellerFilter);
    const sellerTotalCount = filtered.length;
    if (sq) {
      filtered = filtered.filter(x =>
        (x.razao_social || '').toLowerCase().includes(sq) ||
        (x.nome_fantasia || '').toLowerCase().includes(sq) ||
        (x.cnpj_cpf || '').toLowerCase().includes(sq) ||
        (x.telefone || '').toLowerCase().includes(sq) ||
        (x.bairro || '').toLowerCase().includes(sq) ||
        (x.cidade || '').toLowerCase().includes(sq) ||
        (x.email || '').toLowerCase().includes(sq) ||
        (x.vendedor_nome || '').toLowerCase().includes(sq)
      );
    }
    const sellerBanner = sellerFilter ? `
      <div style="margin-bottom:14px;padding:12px 16px;background:rgba(2,29,96,0.06);border:1px solid rgba(2,29,96,0.18);border-left:4px solid var(--xv-orange,#fd5e02);border-radius:10px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;">
        <div>
          <strong>👤 Carteira Selecionada: ${esc(selectedSellerName)}</strong>
          <span class="badge" style="margin-left:8px;background:#021d60;color:#fff;">${sellerTotalCount} cliente(s) na carteira</span>
        </div>
        <div style="display:flex;gap:8px;align-items:center;">
          ${sellerFilter !== '__SEM_VENDEDOR__' ? `<button type="button" class="btn primary" style="padding:6px 12px;font-size:12px;" onclick="newClient('${esc(sellerFilter)}')">+ Novo Cliente nesta Carteira</button>` : ''}
          <button type="button" class="btn" style="padding:6px 12px;font-size:12px;" onclick="onClientsSellerFilterChange('')">✕ Mostrar Todos os Vendedores</button>
        </div>
      </div>
    ` : '';
    const html = `
      ${sellerBanner}
      <div style="margin-bottom:10px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
        <span class="badge" style="font-size:12px;">👥 ${filtered.length} cliente(s) exibido(s)</span>
      </div>
      <div class="tablewrap">
        <table class="table">
          <thead>
            <tr>
              <th>Cliente / Razão Social</th>
              <th>CNPJ/CPF</th>
              <th>Telefone</th>
              <th>Bairro</th>
              <th>Carteira / Vendedor</th>
              <th style="text-align:right;">Ações</th>
            </tr>
          </thead>
          <tbody>
            ${filtered.map(x => `
              <tr>
                <td><button class="btn" onclick="clientProfile('${x.id}')"><b>${esc(x.razao_social || x.nome_fantasia)}</b></button></td>
                <td>${esc(x.cnpj_cpf || '-')}</td>
                <td>${esc(x.telefone || '-')}</td>
                <td>${esc(x.bairro || '-')}</td>
                <td>${x.vendedor_nome ? `<span class="badge" style="background:rgba(34,197,94,0.12);color:#15803d;border:1px solid rgba(34,197,94,0.3)">👤 ${esc(x.vendedor_nome)}</span>` : '<span class="muted">Sem vendedor</span>'}</td>
                <td style="text-align:right;">
                  <button class="btn" onclick="crmInteractionsModal('${x.id}', parseJsonArg('${jsonArg(x.razao_social || x.nome_fantasia)}'))">📝 CRM</button>
                  <button class="btn" onclick="editClient(parseJsonArg('${jsonArg(x)}'))">Editar</button>
                  <button class="btn danger" style="padding:6px 10px;font-size:12px;" onclick="deleteClient('${x.id}', parseJsonArg('${jsonArg(x.razao_social || x.nome_fantasia)}'))" title="Excluir este cliente">🗑️ Excluir</button>
                </td>
              </tr>
            `).join('') || '<tr><td colspan="6" class="empty-state">Nenhum cliente encontrado.</td></tr>'}
          </tbody>
        </table>
      </div>
    `;
    const host = document.getElementById('clientsContent');
    if (host) host.innerHTML = html;
  }
};

window.refreshCrmData = async function () {
  try {
    const [c, crm] = await Promise.all([api('/api/clients'), api('/api/crm/dashboard')]);
    window._clientsData = (c.items || []).filter(x => x.id !== 'CLIENTE-BALCAO');
    if (crm && Array.isArray(crm.items)) crm.items = crm.items.filter(x => x.id !== 'CLIENTE-BALCAO');
    window._crmData = crm;
    renderClientsUI();
  } catch (e) { }
};

async function clients(v) {
  const [c, crm, usersRes] = await Promise.all([
    api('/api/clients'),
    api('/api/crm/dashboard').catch(() => ({ summary: {}, items: [] })),
    api('/api/users').catch(() => ({ items: [] }))
  ]);
  window._clientsData = (c.items || []).filter(x => x.id !== 'CLIENTE-BALCAO');
  if (crm && Array.isArray(crm.items)) crm.items = crm.items.filter(x => x.id !== 'CLIENTE-BALCAO');
  window._crmData = crm;
  window.currentClientTab = window.currentClientTab || 'crm';
  window.currentCrmRfmFilter = window.currentCrmRfmFilter || 'ALL';
  const sellers = (usersRes.items || []).filter(u => u.role === 'seller' && u.ativo);
  window._clientsSellers = sellers;
  const curSeller = window._selectedClientSellerFilter || '';
  const countBySeller = new Map();
  let noSellerCount = 0;
  for (const cl of window._clientsData) {
    if (cl.vendedor_id) {
      const k = String(cl.vendedor_id);
      countBySeller.set(k, (countBySeller.get(k) || 0) + 1);
    } else {
      noSellerCount++;
    }
  }

  v.innerHTML = `
    <div class="panel">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px;margin-bottom:16px;">
        <div style="display:flex;gap:8px;align-items:center;">
          <button type="button" class="crm-tab-btn ${window.currentClientTab === 'crm' ? 'active' : ''}" onclick="window.currentClientTab='crm';document.querySelectorAll('.crm-tab-btn').forEach(b=>b.classList.remove('active'));this.classList.add('active');renderClientsUI()">
            📊 Saúde da Carteira (CRM)
          </button>
          <button type="button" class="crm-tab-btn ${window.currentClientTab === 'list' ? 'active' : ''}" onclick="window.currentClientTab='list';document.querySelectorAll('.crm-tab-btn').forEach(b=>b.classList.remove('active'));this.classList.add('active');renderClientsUI()">
            📋 Cadastro & Carteira Geral
          </button>
        </div>
        <div class="actions">
          <button class="btn primary" onclick="newClient()">+ Novo Cliente</button>
        </div>
      </div>

      <div class="actions" style="margin-bottom:16px;justify-content:space-between;flex-wrap:wrap;gap:10px;">
        <div style="display:flex;gap:10px;align-items:center;flex:1;max-width:780px;flex-wrap:wrap;">
          <input type="text" id="clientsSearch" class="field-input search" style="flex:1;min-width:220px;" placeholder="Buscar por cliente, documento, telefone, bairro..." oninput="renderClientsUI()">
          <select id="clientsSellerFilter" class="field-input search" style="width:280px;" onchange="onClientsSellerFilterChange(this.value)">
            <option value="" ${!curSeller ? 'selected' : ''}>Todas as carteiras (${window._clientsData.length} clientes)</option>
            ${sellers.map(s => `<option value="${s.id}" ${curSeller === s.id ? 'selected' : ''}>👤 ${esc(s.nome)} (${countBySeller.get(String(s.id)) || 0} clientes)</option>`).join('')}
            <option value="__SEM_VENDEDOR__" ${curSeller === '__SEM_VENDEDOR__' ? 'selected' : ''}>🏢 Sem Vendedor / Web (${noSellerCount} clientes)</option>
          </select>
        </div>
        <div style="display:flex;gap:8px;align-items:center;">
          <button class="btn" onclick="refreshCrmData()">↻ Atualizar</button>
        </div>
      </div>

      <div id="clientsContent"></div>
    </div>
  `;
  renderClientsUI();
}
async function newClient(defaultSellerId) { const [t, uRes, bRes] = await Promise.all([api('/api/price-tables'), api('/api/users').catch(() => ({ items: [] })), api('/api/city-bairros').catch(() => ({ items: [] }))]); const sellers = (uRes.items || []).filter(u => u.role === 'seller' && u.ativo); const cityBairros = bRes.items || window._cityBairrosList || []; const preSel = defaultSellerId || (window._selectedClientSellerFilter && window._selectedClientSellerFilter !== '__SEM_VENDEDOR__' ? window._selectedClientSellerFilter : ''); modal('Novo cliente', `<form id="clientNewForm" class="form"><div class="field"><label>Nome fantasia</label><input name="nome_fantasia"></div><div class="field"><label>Razão social</label><input name="razao_social" required></div><div class="field"><label>CNPJ/CPF</label><input name="cnpj_cpf"></div><div class="field"><label>Email</label><input name="email" type="email"></div><div class="field"><label>Telefone</label><input name="telefone"></div><div class="field"><label>Endereço (Rua, número e complemento)</label><input name="endereco" placeholder="Rua, número e complemento (ex.: casa A, apto 2)" required></div><div class="field"><label>Bairro (Governador Valadares - MG)</label><select name="bairro" class="field-input" required><option value="" disabled selected>Selecione o bairro...</option>${cityBairros.map(b => `<option value="${esc(b)}">${esc(b)}</option>`).join('')}</select></div><div class="field"><label>Cidade</label><select name="cidade" class="field-input" required><option value="Governador Valadares" selected>Governador Valadares - MG</option></select></div><div class="field"><label>Estado (UF)</label><select name="estado" class="field-input" required><option value="MG" selected>MG</option></select></div><div class="field"><label>CEP</label><input name="cep"></div><div class="field"><label>Vendedor Responsável (Carteira)</label><select name="vendedor_id" class="field-input"><option value="">(Sem vendedor atribuído / Geral)</option>${sellers.map(s => `<option value="${s.id}" ${preSel === s.id ? 'selected' : ''}>👤 ${esc(s.nome)}</option>`).join('')}</select></div><div class="field"><label>Tabela de Preços</label><select name="tabela_preco_id" class="field-input"><option value="">(Preço base - Padrão)</option>${t.items.map(p => `<option value="${p.id}">${esc(p.nome)}</option>`).join('')}</select></div><div class="actions" style="grid-column:1/-1"><button type="button" class="btn" onclick="closeModal()">Cancelar</button><button class="btn primary">Criar cliente</button></div></form>`); $('#clientNewForm').onsubmit = async e => { e.preventDefault(); try { await api('/api/clients', { method: 'POST', body: JSON.stringify(Object.fromEntries(new FormData(e.currentTarget))) }); closeModal(); toast('Cliente criado'); if (location.hash === '#sellers' && window._currentSellerDashboardId) { renderSellerDashboard(window._currentSellerDashboardId, window._currentSellerDashboardNome, window._currentSellerDashboardFilter) } else { show('clients') } } catch (z) { toast(z.message) } } }

async function editClient(x) { const [t, uRes, bRes] = await Promise.all([api('/api/price-tables'), api('/api/users').catch(() => ({ items: [] })), api('/api/city-bairros').catch(() => ({ items: [] }))]); const sellers = (uRes.items || []).filter(u => u.role === 'seller' && u.ativo); const baseBairros = bRes.items || window._cityBairrosList || []; const cityBairros = x.bairro && !baseBairros.some(b => b.toLowerCase() === String(x.bairro).trim().toLowerCase()) ? [String(x.bairro).trim(), ...baseBairros] : baseBairros; modal('Editar cliente', `<form id="clientEditForm" class="form"><div class="field"><label>Nome fantasia</label><input name="nome_fantasia" value="${esc(x.nome_fantasia || '')}"></div><div class="field"><label>Razão social</label><input name="razao_social" required value="${esc(x.razao_social || '')}"></div><div class="field"><label>CNPJ/CPF</label><input name="cnpj_cpf" value="${esc(x.cnpj_cpf || '')}"></div><div class="field"><label>Email</label><input name="email" type="email" value="${esc(x.email || '')}"></div><div class="field"><label>Telefone</label><input name="telefone" value="${esc(x.telefone || '')}"></div><div class="field"><label>Endereço (Rua, número e complemento)</label><input name="endereco" placeholder="Rua, número e complemento (ex.: casa A, apto 2)" required value="${esc(x.endereco || '')}"></div><div class="field"><label>Bairro (Governador Valadares - MG)</label><select name="bairro" class="field-input" required><option value="" disabled ${!x.bairro ? 'selected' : ''}>Selecione o bairro...</option>${cityBairros.map(b => `<option value="${esc(b)}" ${String(x.bairro || '').trim().toLowerCase() === b.toLowerCase() ? 'selected' : ''}>${esc(b)}</option>`).join('')}</select></div><div class="field"><label>Cidade</label><select name="cidade" class="field-input" required><option value="Governador Valadares" selected>Governador Valadares - MG</option></select></div><div class="field"><label>Estado (UF)</label><select name="estado" class="field-input" required><option value="MG" selected>MG</option></select></div><div class="field"><label>CEP</label><input name="cep" value="${esc(x.cep || '')}"></div><div class="field"><label>Vendedor Responsável (Carteira)</label><select name="vendedor_id" class="field-input"><option value="">(Sem vendedor atribuído / Geral)</option>${sellers.map(s => `<option value="${s.id}" ${x.vendedor_id === s.id ? 'selected' : ''}>👤 ${esc(s.nome)}</option>`).join('')}</select></div><div class="field"><label>Tabela de Preços</label><select name="tabela_preco_id" class="field-input"><option value="">(Preço base - Padrão)</option>${t.items.map(p => `<option value="${p.id}" ${(x.tabela_preco_individual_id || '') === p.id ? 'selected' : ''}>${esc(p.nome)}</option>`).join('')}</select></div><div class="actions" style="grid-column:1/-1;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;"><button type="button" class="btn danger" onclick="deleteClient('${x.id}', parseJsonArg('${jsonArg(x.razao_social || x.nome_fantasia)}'))">🗑️ Excluir Cliente</button><div style="display:flex;gap:8px;"><button type="button" class="btn" onclick="closeModal()">Cancelar</button><button class="btn primary">Salvar alterações</button></div></div></form>`); $('#clientEditForm').onsubmit = async e => { e.preventDefault(); try { await api('/api/clients/' + x.id, { method: 'PUT', body: JSON.stringify(Object.fromEntries(new FormData(e.currentTarget))) }); closeModal(); toast('Cliente atualizado'); if (location.hash === '#sellers' && window._currentSellerDashboardId) { renderSellerDashboard(window._currentSellerDashboardId, window._currentSellerDashboardNome, window._currentSellerDashboardFilter) } else { show('clients') } } catch (z) { toast(z.message) } } }
async function clientProfile(id) { const x = await api('/api/clients/' + id + '/profile'); modal('Perfil completo do cliente', `<div class="grid"><div class="card"><small>Pedidos</small><h2>${x.summary?.pedidos || 0}</h2></div><div class="card"><small>Faturado</small><h2>${brl(x.summary?.faturado || 0)}</h2></div><div class="card"><small>Em aberto</small><h2>${brl(x.summary?.em_aberto || 0)}</h2></div></div><h3>${esc(x.client.razao_social)}</h3><p>${esc(x.client.endereco)} · ${esc(x.client.cidade || '')} · Carteira: <strong>${esc(x.client.vendedor_nome || 'Sem vendedor atribuído')}</strong> · Tabela: ${esc(x.client.tabela_preco_nome || 'Preço base')}</p><div class="actions"><button class="btn primary" onclick="repeatClient('${id}')">↻ Repetir último pedido</button><button class="btn" onclick="crmInteractionsModal('${id}', parseJsonArg('${jsonArg(x.client.razao_social || x.client.nome_fantasia)}'))">📝 Linha do Tempo CRM</button><button class="btn danger" onclick="deleteClient('${id}', parseJsonArg('${jsonArg(x.client.razao_social || x.client.nome_fantasia)}'))">🗑️ Excluir Cliente</button></div><h4>Produtos mais comprados</h4><div class="tablewrap"><table class="table"><thead><tr><th>Produto</th><th>Qtd.</th><th>Faturamento</th><th>Última compra</th></tr></thead><tbody>${x.topProdutos.map(p => `<tr><td>${esc(p.nome)}</td><td>${p.quantidade}</td><td>${brl(p.faturamento)}</td><td>${p.ultima_compra ? new Date(p.ultima_compra).toLocaleDateString('pt-BR') : '-'}</td></tr>`).join('') || '<tr><td colspan=4>Nenhum histórico concluído.</td></tr>'}</tbody></table></div><h4>Histórico de pedidos</h4><div class="tablewrap"><table class="table"><thead><tr><th>Pedido</th><th>Origem</th><th>Status</th><th>Total</th><th>Documento</th></tr></thead><tbody>${x.orders.map(o => `<tr><td><button class="btn" onclick="orderDetail('${o.id}')">${esc(o.numero)}</button></td><td>${esc(o.origem)}</td><td>${esc(o.status)}</td><td>${brl(o.total)}</td><td><button class="btn" onclick="downloadAuthFile('/api/orders/${o.id}/pdf','pedido-${o.numero}.pdf')">PDF</button></td></tr>`).join('')}</tbody></table></div>`) }
async function repeatClient(id) { try { const x = await api('/api/clients/' + id + '/repeat-last', { method: 'POST', body: '{}' }); modal('Repetir pedido', `<p>O último pedido foi recuperado. Revise as quantidades antes de emitir.</p><div class="tablewrap"><table class="table"><tbody>${x.itens.map(i => `<tr><td>${esc(i.produto_id)}</td><td>${i.quantidade}</td></tr>`).join('')}</tbody></table></div><button class="btn primary" onclick="closeModal();toast('Itens recuperados. Abra o emissor para revisar.')">Continuar</button>`) } catch (e) { toast(e.message) } }
async function deleteClient(id, nome) {
  if (!id || id === 'CLIENTE-BALCAO') {
    return alert('O cliente balcão padrão não pode ser excluído.');
  }
  const clientName = nome || 'este cliente';
  if (!confirm(`Tem certeza que deseja excluir o cliente "${clientName}"?\n\nEle será removido da listagem ativa, do CRM e das carteiras de vendedores.`)) return;

  try {
    await api('/api/clients/' + encodeURIComponent(id), { method: 'DELETE' });
    closeModal();
    toast('Cliente excluído com sucesso.');
    if (location.hash === '#sellers' && window._currentSellerDashboardId) {
      renderSellerDashboard(window._currentSellerDashboardId, window._currentSellerDashboardNome, window._currentSellerDashboardFilter);
    } else {
      show('clients');
    }
  } catch (err) {
    alert(err.message || 'Erro ao excluir cliente.');
  }
}
window.deleteClient = deleteClient;
async function orderDetail(id) {
  const x = await api('/api/orders/' + id + '/detail');
  const o = x.order;
  let products = { items: [], total: 0 }; for (let page = 1, done = false; !done; page++) { const pg = await api('/api/products?limit=100&page=' + page + (o.cliente_id ? '&cliente_id=' + encodeURIComponent(o.cliente_id) : '')); products.items.push(...pg.items); products.total = pg.total; done = products.items.length >= pg.total || !pg.items.length }
  const existing = new Set(x.items.map(i => i.produto_id));
  const catalog = products.items.filter(p => !existing.has(p.id));
  modal('Editar pedido ' + esc(o.numero), `<form id="orderEditForm" class="form">
   <div class="field"><label>Cliente</label><input value="${esc(o.nome_fantasia || o.cliente_nome)}" disabled></div>
   <div class="field"><label>Modalidade</label><select name="modalidade_entrega"><option value="ENTREGA" ${o.modalidade_entrega === 'ENTREGA' ? 'selected' : ''}>Entrega</option><option value="RETIRADA" ${o.modalidade_entrega !== 'ENTREGA' ? 'selected' : ''}>Retirada</option></select></div>
   <div class="field"><label>Desconto</label><input name="desconto_valor" type="number" min="0" step="0.01" value="${Number(o.desconto_valor || 0)}"></div>
   <div class="field"><label>Tipo de desconto</label><select name="desconto_tipo"><option value="VALOR" ${o.desconto_tipo !== 'PERCENTUAL' ? 'selected' : ''}>R$ valor</option><option value="PERCENTUAL" ${o.desconto_tipo === 'PERCENTUAL' ? 'selected' : ''}>%</option></select></div>
   <div class="field" style="grid-column:1/-1"><label>Observação</label><textarea name="observacoes" rows="3">${esc(o.observacoes || '')}</textarea></div>
   <div class="field" style="grid-column:1/-1"><label>Itens atuais</label><div id="orderEditItems">${x.items.map(i => `<div class="actions order-edit-line" style="margin-bottom:6px;border-bottom:1px solid #e5eaf1;padding-bottom:7px"><span style="flex:1">${esc(i.produto_nome)}</span><input class="order-q" data-product="${i.produto_id}" type="number" min="1" max="100000" value="${i.quantidade}" style="width:100px"><button type="button" class="btn danger order-remove" data-product="${i.produto_id}">Remover</button></div>`).join('')}</div></div>
   <div class="field" style="grid-column:1/-1"><label>Adicionar item do catálogo</label><input id="orderCatalogSearch" class="search" placeholder="Pesquisar produto por nome, SKU ou código..." oninput="filterOrderCatalog(this)"><div id="orderCatalog" class="order-catalog-picker">${catalog.slice(0, 30).map(p => `<label class="order-catalog-item"><span><strong>${esc(p.nome)}</strong><small>${esc(p.sku || 'Sem SKU')} · ${brl(p.preco_aplicado ?? p.preco_base)}${p.preco_tabela != null ? ` · <strong style="color:#0f766e">🏷️ ${esc(p.tabela_preco_nome || p.tabela_nome || 'Oferta')}: ${brl(p.preco_tabela)}${Number(p.quantidade_minima) > 1 ? ` (a partir de ${p.quantidade_minima} un.)` : ''}</strong>` : ''}</small></span><span style="display:flex;gap:6px">${p.preco_tabela != null && Number(p.quantidade_minima) > 1 ? `<button type="button" class="btn" style="background:#f0fdf4;color:#0f766e;border-color:#99f6e4;font-weight:700" onclick="addOrderCatalogItem('${p.id}',${Number(p.quantidade_minima)})">⚡ Mín. ${p.quantidade_minima} un.</button>` : ''}<button type="button" class="btn" onclick="addOrderCatalogItem('${p.id}',1)">Adicionar</button></span></label>`).join('') || '<span class="muted">Todos os produtos disponíveis já estão no pedido.</span>'}</div></div>
   <div class="actions"><button type="button" class="btn" onclick="closeModal()">Cancelar</button><button type="button" class="btn" onclick="downloadAuthFile('/api/orders/${id}/pdf','pedido-${o.numero}.pdf')">PDF atual</button><button class="btn primary">Salvar pedido</button></div>
 </form>`);
  window.orderEditAllProducts = products.items; window.orderEditCatalog = catalog;
  window.orderEditItems = new Map(x.items.map(i => [i.produto_id, { produto_id: i.produto_id, quantidade: Number(i.quantidade), nome: i.produto_nome }]));
  $('#orderEditForm').querySelectorAll('.order-remove').forEach(b => b.onclick = () => { window.orderEditItems.delete(b.dataset.product); renderOrderEditItems() });
  $('#orderEditForm').onsubmit = async e => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget));
    const itens = [...window.orderEditItems.values()].filter(i => Number(i.quantidade) > 0).map(i => ({ produto_id: i.produto_id, quantidade: Number(i.quantidade) }));
    if (!itens.length) return toast('O pedido precisa manter pelo menos um item.');
    try { await api('/api/orders/' + id, { method: 'PUT', body: JSON.stringify({ ...f, itens }) }); closeModal(); toast('Pedido atualizado e PDF regenerado'); show('orders') }
    catch (z) { toast(z.message) }
  };
  renderOrderEditItems();
}
function renderOrderEditItems() {
  const host = $('#orderEditItems'); if (!host) return;
  host.innerHTML = [...window.orderEditItems.values()].map(i => { const catProd = (window.orderEditAllProducts || window.orderEditCatalog || []).find(p => p.id === i.produto_id) || {}; const hasMinOffer = catProd.preco_tabela != null && Number(catProd.quantidade_minima) > 1; const tName = esc(catProd.tabela_preco_nome || catProd.tabela_nome || 'Oferta'); return `<div class="actions order-edit-line" style="margin-bottom:6px;border-bottom:1px solid #e5eaf1;padding-bottom:7px"><span style="flex:1">${esc(i.nome)}${hasMinOffer ? `<div style="font-size:11px;color:#0f766e;margin-top:2px">🏷️ ${tName}: ${brl(catProd.preco_tabela)} (mín. ${catProd.quantidade_minima} un.) ${Number(i.quantidade) < Number(catProd.quantidade_minima) ? `· <button type="button" onclick="window.orderEditItems.get('${i.produto_id}').quantidade=${Number(catProd.quantidade_minima)};renderOrderEditItems()" style="background:none;border:none;color:#0f766e;text-decoration:underline;font-weight:700;cursor:pointer;padding:0;font-size:11px">Usar ${catProd.quantidade_minima} un.</button>` : '✓ Aplicado'}</div>` : ''}</span><input class="order-q" data-product="${i.produto_id}" type="number" min="1" max="100000" value="${Number(i.quantidade)}" style="width:100px" oninput="window.orderEditItems.get('${i.produto_id}').quantidade=Number(this.value)"><button type="button" class="btn danger order-remove" data-product="${i.produto_id}" onclick="window.orderEditItems.delete('${i.produto_id}');renderOrderEditItems()">Remover</button></div>` }).join('') || '<span class="muted">Adicione ao menos um item.</span>';
}
function filterOrderCatalog(input) {
  const q = normSearch(input.value).trim();
  const items = (window.orderEditCatalog || []).filter(p => !q || productSearchHaystack(p).includes(q));
  $('#orderCatalog').innerHTML = items.slice(0, 40).map(p => `<label class="order-catalog-item"><span><strong>${esc(p.nome)}</strong><small>${esc(p.sku || 'Sem SKU')} · ${brl(p.preco_aplicado ?? p.preco_base)}${p.preco_tabela != null ? ` · <strong style="color:#0f766e">🏷️ ${esc(p.tabela_preco_nome || p.tabela_nome || 'Oferta')}: ${brl(p.preco_tabela)}${Number(p.quantidade_minima) > 1 ? ` (a partir de ${p.quantidade_minima} un.)` : ''}</strong>` : ''}</small></span><span style="display:flex;gap:6px">${p.preco_tabela != null && Number(p.quantidade_minima) > 1 ? `<button type="button" class="btn" style="background:#f0fdf4;color:#0f766e;border-color:#99f6e4;font-weight:700" onclick="addOrderCatalogItem('${p.id}',${Number(p.quantidade_minima)})">⚡ Mín. ${p.quantidade_minima} un.</button>` : ''}<button type="button" class="btn" onclick="addOrderCatalogItem('${p.id}',1)">Adicionar</button></span></label>`).join('') || '<span class="muted">Nenhum produto encontrado.</span>';
}
function addOrderCatalogItem(id, qtyToAdd = 1) {
  const p = (window.orderEditCatalog || []).find(x => x.id === id); if (!p) return;
  if (window.orderEditItems.has(id)) { window.orderEditItems.get(id).quantidade = Math.max(window.orderEditItems.get(id).quantidade + qtyToAdd, qtyToAdd) } else window.orderEditItems.set(id, { produto_id: id, quantidade: qtyToAdd, nome: p.nome });
  renderOrderEditItems(); filterOrderCatalog($('#orderCatalogSearch'));
}
function getOrderBrasiliaIsoDate(createdAt) {
  if (!createdAt) return '';
  let s = String(createdAt).trim();
  if (!s) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  if (/^\d{10,13}$/.test(s)) s = Number(s);
  else if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(\.\d+)?$/.test(s)) s = s.replace(' ', 'T') + 'Z';
  const d = new Date(s);
  if (isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(d);
}
window.getOrderBrasiliaIsoDate = getOrderBrasiliaIsoDate;

function orderMatchesPeriod(order, state) {
  if (!state || state.mode === 'geral' || (!state.inicio && !state.fim)) return true;
  const d = getOrderBrasiliaIsoDate(order?.created_at);
  if (!d) return false;
  return (!state.inicio || d >= state.inicio) && (!state.fim || d <= state.fim);
}
window.orderMatchesPeriod = orderMatchesPeriod;

function getDefaultOrdersPeriodState() {
  return {
    ...window.getDefaultPeriodState(),
    mode: 'geral',
    inicio: '',
    fim: '',
    label: 'Todo o período'
  };
}
window.getDefaultOrdersPeriodState = getDefaultOrdersPeriodState;

window.onOrdersPeriodChanged = function (state) {
  window._ordersPeriodState = { ...state };
  if (document.querySelector('#ordersTableContainer') || document.querySelector('#ordersSellerDashboardContainer')) {
    const widgetBox = document.getElementById('ordersPeriodWidget_box');
    if (widgetBox) {
      widgetBox.outerHTML = window.renderPeriodFilterComponent('ordersPeriodWidget', window._ordersPeriodState, 'onOrdersPeriodChanged');
    }
    filterTowerOrders();
  } else if (typeof window.renderOrdersDashboard === 'function') {
    const mainOriginVal = $('#ordersMainOriginFilter')?.value || '';
    window._ordersOrigin = mainOriginVal;
    window.renderOrdersDashboard();
    if (mainOriginVal && $('#ordersMainOriginFilter')) {
      $('#ordersMainOriginFilter').value = mainOriginVal;
      onMainOrdersOriginFilter(mainOriginVal);
    }
  }
};

window.getSellersSummaryForOrders = function (ordersList) {
  const sellersMap = new Map();
  for (const u of (window._sellerUsers || [])) {
    sellersMap.set(u.nome, {
      id: u.id,
      nome: u.nome,
      email: u.email || '',
      telefone: u.telefone || '',
      pedidos: [],
      total: 0
    });
  }
  for (const o of ordersList) {
    if (o.origem !== 'VENDEDOR') continue;
    const sName = o.vendedor_nome || o.operador_nome || 'Vendedor Não Identificado';
    if (!sellersMap.has(sName)) {
      sellersMap.set(sName, {
        id: o.operador_id || o.vendedor_id || '',
        nome: sName,
        email: '',
        telefone: '',
        pedidos: [],
        total: 0
      });
    }
    const item = sellersMap.get(sName);
    item.pedidos.push(o);
    item.total += Number(o.total || 0);
  }
  return Array.from(sellersMap.values()).sort((a, b) => b.pedidos.length - a.pedidos.length || a.nome.localeCompare(b.nome));
};

window.renderSellersCardsHtml = function (sellers, contextTitle) {
  if (!sellers.length) {
    return `<div class="empty-state" style="padding:28px;">Nenhum vendedor cadastrado ou com pedidos encontrados.</div>`;
  }
  return `
    <div class="panel" style="margin-top:14px;background:#f8fafc;border:1px solid #dfe6ef;">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;">
        <div>
          <h3 style="margin:0;color:var(--xv-brand-navy,#061a4f);">📊 Vendedores — ${esc(contextTitle || 'Pedidos')}</h3>
          <p class="muted" style="margin:4px 0 0;">Clique em um vendedor abaixo para auditar e gerenciar seus pedidos em detalhes.</p>
        </div>
        <span class="badge" style="background:#fff;font-weight:700;padding:6px 12px;font-size:12px;">${sellers.length} vendedor(es)</span>
      </div>
      <div class="sellers-cards-grid">
        ${sellers.map(s => {
    const initials = s.nome.split(' ').map(w => w[0]).filter(Boolean).slice(0, 2).join('').toUpperCase() || 'VD';
    const count = s.pedidos.length;
    const totalMoney = brl(s.total);
    return `
            <div class="seller-order-card" onclick="selectSellerForOrders('${esc(s.nome).replace(/'/g, "\\'")}')">
              <div class="seller-card-top">
                <div class="seller-card-avatar">${esc(initials)}</div>
                <div class="seller-card-info">
                  <h3 title="${esc(s.nome)}">${esc(s.nome)}</h3>
                  <p>${esc(s.email || s.telefone || 'Vendedor Externo')}</p>
                </div>
              </div>
              <div class="seller-card-metrics">
                <div class="seller-metric-item">
                  <span class="seller-metric-label">Pedidos</span>
                  <span class="seller-metric-val">${count}</span>
                </div>
                <div class="seller-metric-item">
                  <span class="seller-metric-label">Faturamento</span>
                  <span class="seller-metric-val money" style="font-size:14px">${totalMoney}</span>
                </div>
              </div>
              <div class="seller-card-footer">
                <span class="seller-card-badge">${count === 1 ? '1 pedido emitido' : count + ' pedidos emitidos'}</span>
                <span class="seller-card-link">Ver pedidos →</span>
              </div>
            </div>
          `;
  }).join('')}
      </div>
    </div>
  `;
};

window.selectSellerForOrders = function (sellerName) {
  window._selectedSellerForOrders = sellerName;
  window._ordersOrigin = 'VENDEDOR';
  if (window.currentOrdersStatus === null || window.currentOrdersStatus === undefined) {
    renderOrdersList(null);
  } else {
    filterTowerOrders();
  }
};

window.onOrdersOriginFilterChange = function (val) {
  window._ordersOrigin = val;
  window._selectedSellerForOrders = null;
  filterTowerOrders();
};

window.onMainOrdersOriginFilter = function (val) {
  window._ordersOrigin = val;
  window._selectedSellerForOrders = null;
  const content = $('#ordersMainContent');
  if (!content) return;
  const periodOrders = (window._ordersItems || []).filter(o => orderMatchesPeriod(o, window._ordersPeriodState));
  if (val === 'VENDEDOR') {
    const sellers = getSellersSummaryForOrders(periodOrders);
    content.innerHTML = renderSellersCardsHtml(sellers, 'Operação Geral');
  } else if (val === 'BALCAO' || val === 'WEB') {
    const filtered = periodOrders.filter(i => i.origem === val);
    const pCount = filtered.filter(i => i.status === 'PENDENTE').length;
    const sCount = filtered.filter(i => i.status === 'SEPARACAO').length;
    const rCount = filtered.filter(i => i.status === 'ROTA').length;
    const cCount = filtered.filter(i => i.status === 'CONCLUIDO').length;
    if (val === 'BALCAO') {
      content.innerHTML = `
        <div class="grid" style="margin-top:14px">
          <div class="card" style="cursor:pointer;border-top:4px solid #3b82f6" onclick="window._ordersOrigin='BALCAO';renderOrdersList('SEPARACAO')"><h3 style="margin-top:0">Em Separação (Balcão — Entrega)</h3><p class="muted">${sCount} pedido(s) balcão para entrega no estoque</p></div>
          <div class="card" style="cursor:pointer;border-top:4px solid #8b5cf6" onclick="window._ordersOrigin='BALCAO';renderOrdersList('ROTA')"><h3 style="margin-top:0">Em Rota (Balcão — Entrega)</h3><p class="muted">${rCount} pedido(s) balcão em transporte</p></div>
          <div class="card" style="cursor:pointer;border-top:4px solid #10b981" onclick="window._ordersOrigin='BALCAO';renderOrdersList('CONCLUIDO')"><h3 style="margin-top:0">Concluídos (Retirada & Entregues)</h3><p class="muted">${cCount} pedido(s) concluídos</p></div>
        </div>
      `;
    } else {
      content.innerHTML = `
        <div class="grid" style="margin-top:14px">
          <div class="card" style="cursor:pointer;border-top:4px solid #f59e0b" onclick="window._ordersOrigin='${val}';renderOrdersList('PENDENTE')"><h3 style="margin-top:0">Pendentes</h3><p class="muted">${pCount} pedido(s) aguardando</p></div>
          <div class="card" style="cursor:pointer;border-top:4px solid #3b82f6" onclick="window._ordersOrigin='${val}';renderOrdersList('SEPARACAO')"><h3 style="margin-top:0">Em Separação</h3><p class="muted">${sCount} pedido(s) no estoque</p></div>
          <div class="card" style="cursor:pointer;border-top:4px solid #8b5cf6" onclick="window._ordersOrigin='${val}';renderOrdersList('ROTA')"><h3 style="margin-top:0">Em Rota</h3><p class="muted">${rCount} pedido(s) em transporte</p></div>
          <div class="card" style="cursor:pointer;border-top:4px solid #10b981" onclick="window._ordersOrigin='${val}';renderOrdersList('CONCLUIDO')"><h3 style="margin-top:0">Concluídos</h3><p class="muted">${cCount} pedido(s) entregues</p></div>
        </div>
      `;
    }
  } else {
    const pendentes = periodOrders.filter(i => i.status === 'PENDENTE').length;
    const separacao = periodOrders.filter(i => i.status === 'SEPARACAO').length;
    const rota = periodOrders.filter(i => i.status === 'ROTA').length;
    const concluidos = periodOrders.filter(i => i.status === 'CONCLUIDO').length;
    content.innerHTML = `
      <div class="grid" style="margin-top:14px">
        <div class="card" style="cursor:pointer;border-top:4px solid #f59e0b" onclick="renderOrdersList('PENDENTE')"><h3 style="margin-top:0">Pendentes</h3><p class="muted">${pendentes} pedido(s) aguardando</p></div>
        <div class="card" style="cursor:pointer;border-top:4px solid #3b82f6" onclick="renderOrdersList('SEPARACAO')"><h3 style="margin-top:0">Em Separação</h3><p class="muted">${separacao} pedido(s) no estoque</p></div>
        <div class="card" style="cursor:pointer;border-top:4px solid #8b5cf6" onclick="renderOrdersList('ROTA')"><h3 style="margin-top:0">Em Rota</h3><p class="muted">${rota} pedido(s) em transporte</p></div>
        <div class="card" style="cursor:pointer;border-top:4px solid #10b981" onclick="renderOrdersList('CONCLUIDO')"><h3 style="margin-top:0">Concluídos</h3><p class="muted">${concluidos} pedido(s) entregues</p></div>
      </div>
    `;
  }
};

async function orders(v) {
  const [result, usersRes] = await Promise.all([
    api('/api/orders'),
    api('/api/users').catch(() => ({ items: [] }))
  ]);
  window._ordersItems = Array.isArray(result.items) ? result.items : [];
  window._sellerUsers = (usersRes.items || []).filter(u => u.role === 'seller' && u.ativo);
  window._selectedSellerForOrders = null;
  window._ordersOrigin = '';
  window._ordersPeriodState = getDefaultOrdersPeriodState();

  window.renderOrdersDashboard = function () {
    window.currentOrdersStatus = null;
    window._selectedSellerForOrders = null;
    const periodOrders = (window._ordersItems || []).filter(o => orderMatchesPeriod(o, window._ordersPeriodState));
    const pendentes = periodOrders.filter(i => i.status === 'PENDENTE').length;
    const separacao = periodOrders.filter(i => i.status === 'SEPARACAO').length;
    const rota = periodOrders.filter(i => i.status === 'ROTA').length;
    const concluidos = periodOrders.filter(i => i.status === 'CONCLUIDO').length;

    v.innerHTML = `
      ${window.renderPeriodFilterComponent('ordersPeriodWidget', window._ordersPeriodState, 'onOrdersPeriodChanged')}
      <div class="panel orders-toolbar">
        <div class="panel-title">
          <div>
            <h3>Pedidos da operação</h3>
            <p class="muted">Gerenciamento do fluxo operacional</p>
          </div>
          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
            <select id="ordersMainOriginFilter" class="field-input search" style="width:auto" onchange="onMainOrdersOriginFilter(this.value)">
              <option value="">Todas as origens</option>
              <option value="VENDEDOR" ${window._ordersOrigin === 'VENDEDOR' ? 'selected' : ''}>Vendedor</option>
              <option value="BALCAO" ${window._ordersOrigin === 'BALCAO' ? 'selected' : ''}>Balcão/Caixa</option>
              <option value="WEB" ${window._ordersOrigin === 'WEB' ? 'selected' : ''}>Loja Online</option>
            </select>
            <button class="btn" onclick="cancelledOrders()">Histórico de cancelados</button>
            <button class="btn primary" onclick="show('orders')">↻ Atualizar</button>
          </div>
        </div>
      </div>
      <div id="ordersMainContent">
        <div class="grid" style="margin-top:14px">
          <div class="card" style="cursor:pointer;border-top:4px solid #f59e0b" onclick="renderOrdersList('PENDENTE')"><h3 style="margin-top:0">Pendentes</h3><p class="muted">${pendentes} pedido(s) aguardando</p></div>
          <div class="card" style="cursor:pointer;border-top:4px solid #3b82f6" onclick="renderOrdersList('SEPARACAO')"><h3 style="margin-top:0">Em Separação</h3><p class="muted">${separacao} pedido(s) no estoque</p></div>
          <div class="card" style="cursor:pointer;border-top:4px solid #8b5cf6" onclick="renderOrdersList('ROTA')"><h3 style="margin-top:0">Em Rota</h3><p class="muted">${rota} pedido(s) em transporte</p></div>
          <div class="card" style="cursor:pointer;border-top:4px solid #10b981" onclick="renderOrdersList('CONCLUIDO')"><h3 style="margin-top:0">Concluídos</h3><p class="muted">${concluidos} pedido(s) entregues</p></div>
        </div>
      </div>
    `;
    if (window._ordersOrigin) {
      onMainOrdersOriginFilter(window._ordersOrigin);
    }
  };

  window.renderOrdersList = function (status) {
    window.currentOrdersStatus = status;
    const filtered = status ? window._ordersItems.filter(i => i.status === status) : window._ordersItems;
    const titleMap = { 'PENDENTE': 'Pendentes', 'SEPARACAO': 'Em Separação', 'ROTA': 'Em Rota', 'CONCLUIDO': 'Concluídos' };
    const selectedOrigin = window._ordersOrigin || '';
    let filterOriginHtml = `
      <select id="ordersOriginFilter" class="field-input search" style="width:auto;margin-left:8px" onchange="onOrdersOriginFilterChange(this.value)">
        <option value="">Todas as origens</option>
        <option value="VENDEDOR" ${selectedOrigin === 'VENDEDOR' ? 'selected' : ''}>Vendedor</option>
        <option value="BALCAO" ${selectedOrigin === 'BALCAO' ? 'selected' : ''}>Balcão/Caixa</option>
        <option value="WEB" ${selectedOrigin === 'WEB' ? 'selected' : ''}>Loja Online</option>
      </select>
    `;
    let batchBtnHtml = '';
    let selectAllOrdersHtml = '';
    if (status === 'PENDENTE') {
      selectAllOrdersHtml = `
        <label style="cursor:pointer;font-size:13px;display:inline-flex;align-items:center;gap:6px;font-weight:700;color:#061a4f;background:#f8fafc;padding:7px 12px;border:1px solid #cbd5e1;border-radius:6px;margin-left:8px">
          <input type="checkbox" onchange="toggleAllOrders(this.checked)"> Selecionar todos
        </label>
      `;
      batchBtnHtml = `<button id="ordersBatchBtn" class="btn primary" style="margin-left:8px" onclick="advanceSelectedOrders()">Avançar Selecionados</button>`;
    }

    // Agrupamento por bairro para todos os status
    const groupsMap = new Map();
    for (const x of filtered) {
      let b = (x.bairro || '').trim();
      if (!b) {
        if (x.origem === 'BALCAO' && x.modalidade_entrega !== 'ENTREGA') {
          b = 'Balcão / Retirada no Local';
        } else {
          b = 'Sem bairro cadastrado';
        }
      }
      if (!groupsMap.has(b)) groupsMap.set(b, []);
      groupsMap.get(b).push(x);
    }
    const sortedBairros = Array.from(groupsMap.keys()).sort((a, b) => {
      const isSpecA = a.startsWith('Balcão') || a.startsWith('Sem bairro');
      const isSpecB = b.startsWith('Balcão') || b.startsWith('Sem bairro');
      if (isSpecA && !isSpecB) return 1;
      if (!isSpecA && isSpecB) return -1;
      return a.localeCompare(b, 'pt-BR');
    });

    const neighborhoodCardsHtml = sortedBairros.length ? sortedBairros.map(bName => {
      const bOrders = groupsMap.get(bName) || [];
      const bTotal = bOrders.reduce((acc, cur) => acc + Number(cur.total || 0), 0);
      return `
        <div class="card orders-neighborhood-card" data-neighborhood="${esc(bName)}" style="margin-top:16px; margin-bottom:18px; border-radius:12px; border-left:4px solid #10b981; background:#ffffff; box-shadow:0 3px 12px rgba(6,26,79,0.05); padding:16px">
          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-bottom:12px; border-bottom:1px solid #f1f5f9; padding-bottom:10px">
            <div style="display:flex; align-items:center; gap:10px">
              <strong style="color:#059669; font-size:16px">📍 ${esc(bName)}</strong>
              <span class="badge orders-neighborhood-badge" style="background:rgba(16,185,129,0.12); color:#059669; font-weight:750; border:1px solid rgba(16,185,129,0.25)">
                ${bOrders.length} pedido(s) · ${brl(bTotal)}
              </span>
            </div>
            ${status === 'PENDENTE' ? `
              <label style="cursor:pointer; font-size:12px; display:flex; align-items:center; gap:6px; font-weight:600; color:#17233d">
                <input type="checkbox" onchange="toggleNeighborhoodOrders(this)">
                Selecionar todos deste bairro
              </label>
            ` : ''}
          </div>
          <div class="tablewrap" style="overflow-x:auto">
            <table class="table" style="margin:0">
              <thead>
                <tr>
                  ${status === 'PENDENTE' ? '<th style="width:40px">Sel.</th>' : ''}
                  <th>Número</th>
                  <th>Data</th>
                  <th>Cliente</th>
                  <th>Origem / Vendedor</th>
                  <th>Total</th>
                  <th>Desconto</th>
                  <th>Pagamento</th>
                  <th>Status</th>
                  <th>Ações</th>
                </tr>
              </thead>
              <tbody>
                ${bOrders.map(x => {
        let tdCb = '';
        if (status === 'PENDENTE') tdCb = `<td><input type="checkbox" class="order-cb" value="${x.id}"></td>`;
        const sellerName = x.vendedor_nome || x.operador_nome || '';
        return `
                    <tr data-order-search="${esc([x.numero, x.nome_fantasia || x.cliente_nome, x.origem, sellerName, bName].join(' ').toLowerCase())}" data-order-origin="${esc(x.origem || '')}" data-order-seller="${esc(sellerName)}" data-order-date="${getOrderBrasiliaIsoDate(x.created_at)}" data-order-total="${Number(x.total || 0)}">
                      ${tdCb}
                      <td><strong>${esc(x.numero)}</strong></td>
                      <td style="white-space:nowrap;font-size:12px">${x.created_at ? formatBrasiliaDateTime(x.created_at) : '-'}</td>
                      <td>${esc(x.nome_fantasia || x.cliente_nome || 'Cliente não identificado')}</td>
                      <td>${esc(x.origem || '-')}${x.origem === 'VENDEDOR' && sellerName ? `<br><small style="color:var(--xv-brand-orange,#f45a08);font-weight:650">👤 ${esc(sellerName)}</small>` : ''}${x.origem === 'BALCAO' ? `<br><small style="color:${x.modalidade_entrega === 'ENTREGA' ? '#7c3aed' : '#059669'};font-weight:700">${x.modalidade_entrega === 'ENTREGA' ? '🚚 Balcão — Entrega' : '🏪 Retirada no Balcão'}${x.operador_nome ? ' · ' + esc(x.operador_nome) : ''}</small>` : ''}</td>
                      <td>${brl(x.total)}</td>
                      <td>${x.desconto_tipo === 'PERCENTUAL' ? Number(x.desconto_valor || 0) + '%' : brl(x.desconto_valor || 0)}</td>
                      <td>${esc(x.forma_pagamento || '-')} · <button class="btn ${x.pagamento_status === 'RECEBIDO' ? 'good' : 'danger'}" onclick="togglePaymentStatus('${x.id}', '${x.pagamento_status}', '${esc(x.numero)}')">${x.pagamento_status === 'RECEBIDO' ? 'Recebido' : 'Não recebido'}</button></td>
                      <td><span class="badge status-${String(x.status || '').toLowerCase()}">${esc(x.status || '—')}</span></td>
                      <td class="order-actions">
                        ${x.status === 'PENDENTE' ? `<button class="btn" onclick="orderDetail('${x.id}')">Editar</button>` : '<span class="muted">Edição bloqueada</span>'}
                        <button class="btn" onclick="downloadAuthFile('/api/orders/${x.id}/pdf','pedido-${esc(x.numero)}.pdf')">PDF</button>
                        ${x.status === 'PENDENTE' ? `<button class="btn" onclick="advance('${x.id}','${x.status}')">Avançar → separação</button>` : ''}
                        ${['PENDENTE', 'SEPARACAO'].includes(x.status) ? `<button class="btn danger" onclick="cancelOrder('${x.id}','${esc(x.numero)}')">Cancelar pedido</button>` : ''}
                      </td>
                    </tr>
                  `;
      }).join('')}
              </tbody>
            </table>
          </div>
        </div>
      `;
    }).join('') : `<div class="empty-state" style="margin-top:14px">Nenhum pedido encontrado.</div>`;

    v.innerHTML = `
      ${window.renderPeriodFilterComponent('ordersPeriodWidget', window._ordersPeriodState, 'onOrdersPeriodChanged')}
      <div class="panel orders-toolbar">
        <div class="panel-title">
          <div style="display:flex;align-items:center;gap:12px">
            <button class="btn" onclick="renderOrdersDashboard()">← Voltar</button>
            <div>
              <h3 style="margin:0">${titleMap[status] || (window._selectedSellerForOrders ? 'Pedidos do Vendedor' : 'Todos os Pedidos')}</h3>
              <p class="muted" style="margin-top:4px">${filtered.length} pedido(s) listado(s)</p>
            </div>
          </div>
        </div>
        <div class="orders-filters" style="margin-top:14px;display:flex;align-items:center;flex-wrap:wrap;gap:8px">
          <input id="ordersSearch" class="search" style="flex:1;max-width:400px" placeholder="Buscar por número, cliente, bairro, vendedor..." oninput="filterTowerOrders()">
          ${filterOriginHtml}
          ${selectAllOrdersHtml}
          ${batchBtnHtml}
        </div>
      </div>
      <div id="ordersSellerDashboardContainer" style="display:none"></div>
      <div id="ordersActiveSellerBar" style="display:none;margin-top:14px;margin-bottom:14px;align-items:center;gap:12px;background:#fff;padding:12px 18px;border:1px solid var(--xv-brand-line);border-radius:var(--xv-brand-radius);box-shadow:0 3px 12px rgba(6,26,79,0.03);"></div>
      <div id="ordersTableContainer" style="margin-top:14px">
        ${neighborhoodCardsHtml}
      </div>
      <div id="ordersNoMatch" class="empty-state" hidden>Nenhum pedido corresponde aos filtros.</div>
    `;
    filterTowerOrders();
  };

  if (window.currentOrdersStatus !== undefined && window.currentOrdersStatus !== null) {
    renderOrdersList(window.currentOrdersStatus);
  } else if (window._ordersOrigin === 'VENDEDOR' && window._selectedSellerForOrders) {
    renderOrdersList(null);
  } else {
    renderOrdersDashboard();
  }
}

function filterTowerOrders() {
  const q = ($('#ordersSearch')?.value || '').trim().toLocaleLowerCase('pt-BR');
  const oFilter = $('#ordersOriginFilter')?.value || '';
  const dashContainer = $('#ordersSellerDashboardContainer');
  const tableContainer = $('#ordersTableContainer');
  const activeSellerBar = $('#ordersActiveSellerBar');
  const batchBtn = $('#ordersBatchBtn');
  const periodState = window._ordersPeriodState;
  const hasPeriodFilter = Boolean(periodState && periodState.mode !== 'geral' && (periodState.inicio || periodState.fim));

  if (oFilter === 'VENDEDOR') {
    if (!window._selectedSellerForOrders) {
      if (dashContainer) {
        const statusOrders = ((window.currentOrdersStatus !== undefined && window.currentOrdersStatus !== null)
          ? window._ordersItems.filter(i => i.status === window.currentOrdersStatus)
          : window._ordersItems).filter(o => orderMatchesPeriod(o, periodState));
        const sellers = getSellersSummaryForOrders(statusOrders);
        const titleMap = { 'PENDENTE': 'Pendentes', 'SEPARACAO': 'Em Separação', 'ROTA': 'Em Rota', 'CONCLUIDO': 'Concluídos' };
        const ctxTitle = window.currentOrdersStatus ? titleMap[window.currentOrdersStatus] : 'Geral';
        dashContainer.innerHTML = renderSellersCardsHtml(sellers, ctxTitle);
        dashContainer.style.display = 'block';
      }
      if (tableContainer) tableContainer.style.display = 'none';
      if (activeSellerBar) activeSellerBar.style.display = 'none';
      if (batchBtn) batchBtn.style.display = 'none';
      const empty = $('#ordersNoMatch'); if (empty) empty.hidden = true;
      const subTitle = document.querySelector('.orders-toolbar .muted');
      if (subTitle) {
        const sellerOrdersCount = ((window.currentOrdersStatus !== undefined && window.currentOrdersStatus !== null)
          ? window._ordersItems.filter(i => i.status === window.currentOrdersStatus)
          : window._ordersItems).filter(o => o.origem === 'VENDEDOR' && orderMatchesPeriod(o, periodState)).length;
        subTitle.textContent = `${sellerOrdersCount} pedido(s) de vendedores`;
      }
      return;
    } else {
      if (dashContainer) dashContainer.style.display = 'none';
      if (tableContainer) tableContainer.style.display = 'block';
      if (batchBtn) batchBtn.style.display = '';
      if (activeSellerBar) {
        const countOrders = window._ordersItems.filter(o => o.origem === 'VENDEDOR' && (o.vendedor_nome === window._selectedSellerForOrders || o.operador_nome === window._selectedSellerForOrders) && (!window.currentOrdersStatus || o.status === window.currentOrdersStatus) && orderMatchesPeriod(o, periodState)).length;
        activeSellerBar.style.display = 'flex';
        activeSellerBar.innerHTML = `
          <button class="btn" onclick="window._selectedSellerForOrders=null;filterTowerOrders()">← Voltar para todos os vendedores</button>
          <div style="display:flex;align-items:center;gap:8px">
            <h3 style="margin:0;font-size:16px;color:var(--xv-brand-navy,#061a4f);">Pedidos do vendedor: <span style="color:var(--xv-brand-orange,#f45a08)">${esc(window._selectedSellerForOrders)}</span></h3>
            <span class="badge" style="background:#fff;font-weight:700;">${countOrders} pedido(s)</span>
          </div>
        `;
      }
    }
  } else {
    window._selectedSellerForOrders = null;
    if (dashContainer) dashContainer.style.display = 'none';
    if (tableContainer) tableContainer.style.display = 'block';
    if (activeSellerBar) activeSellerBar.style.display = 'none';
    if (batchBtn) batchBtn.style.display = '';
  }

  let visible = 0;
  const allRows = document.querySelectorAll('#ordersTableContainer tr[data-order-search]');
  allRows.forEach(row => {
    const okText = !q || row.dataset.orderSearch.includes(q);
    const rowOrigin = row.dataset.orderOrigin;
    const rowSeller = row.dataset.orderSeller || '';
    const rowDate = row.dataset.orderDate || '';
    let okOrigin = true;
    if (oFilter) okOrigin = (rowOrigin === oFilter);
    let okSeller = true;
    if (oFilter === 'VENDEDOR' && window._selectedSellerForOrders) {
      okSeller = (rowSeller === window._selectedSellerForOrders);
    }
    let okPeriod = true;
    if (hasPeriodFilter) {
      if (!rowDate) {
        okPeriod = false;
      } else {
        if (periodState.inicio && rowDate < periodState.inicio) okPeriod = false;
        if (periodState.fim && rowDate > periodState.fim) okPeriod = false;
      }
    }
    const ok = okText && okOrigin && okSeller && okPeriod;
    row.hidden = !ok;
    if (ok) visible++;
  });

  document.querySelectorAll('#ordersTableContainer .orders-neighborhood-card').forEach(card => {
    const visibleRows = Array.from(card.querySelectorAll('tbody tr[data-order-search]:not([hidden])'));
    const visibleInCard = visibleRows.length;
    card.style.display = (visibleInCard > 0) ? 'block' : 'none';
    const badge = card.querySelector('.orders-neighborhood-badge');
    if (badge) {
      const visibleTotal = visibleRows.reduce((acc, r) => acc + Number(r.dataset.orderTotal || 0), 0);
      badge.textContent = `${visibleInCard} pedido(s) · ${brl(visibleTotal)}`;
    }
  });

  const empty = $('#ordersNoMatch'); if (empty) empty.hidden = (allRows.length === 0 || visible !== 0);

  const subTitle = document.querySelector('.orders-toolbar .muted');
  if (subTitle) {
    if (oFilter === 'VENDEDOR' && window._selectedSellerForOrders) {
      subTitle.textContent = `${visible} pedido(s) de ${window._selectedSellerForOrders}`;
    } else {
      subTitle.textContent = `${visible} pedido(s) listado(s)`;
    }
  }
}
window.toggleNeighborhoodOrders = function (cb) {
  const card = cb.closest('.orders-neighborhood-card');
  if (!card) return;
  card.querySelectorAll('.order-cb').forEach(orderCb => {
    if (!orderCb.closest('tr').hidden) {
      orderCb.checked = cb.checked;
    }
  });
};
window.toggleAllOrders = function (checked) {
  document.querySelectorAll('#ordersTableContainer .order-cb').forEach(cb => {
    if (!cb.closest('tr').hidden) cb.checked = checked;
  });
  document.querySelectorAll('#ordersTableContainer .orders-neighborhood-card input[type="checkbox"]:not(.order-cb)').forEach(cb => {
    cb.checked = checked;
  });
};
window.advanceSelectedOrders = async function () {
  const cbs = document.querySelectorAll('.order-cb:checked');
  if (!cbs.length) return toast('Selecione ao menos um pedido.');
  const ids = Array.from(cbs).map(cb => cb.value);
  if (!confirm(`Avançar ${ids.length} pedido(s) para separação?`)) return;
  cbs.forEach(cb => {
    const row = cb.closest('tr');
    if (row) {
      row.style.transition = 'all 0.25s ease'; row.style.opacity = '0'; row.style.transform = 'translateX(20px)';
      setTimeout(() => {
        const card = row.closest('.orders-neighborhood-card');
        row.remove();
        if (card && card.querySelectorAll('tbody tr[data-order-search]').length === 0) {
          card.remove();
        }
      }, 250);
    }
  });
  for (const id of ids) {
    const order = (window._ordersItems || []).find(o => o.id === id);
    if (order) order.status = 'SEPARACAO';
  }
  setTimeout(() => {
    const remaining = document.querySelectorAll('#ordersTableContainer tr[data-order-search]').length;
    const subTitle = document.querySelector('.orders-toolbar .muted');
    if (subTitle) subTitle.textContent = `${remaining} pedido(s) listado(s)`;
    if (!remaining) {
      const container = $('#ordersTableContainer'); if (container) container.innerHTML = '<div class="empty-state">Nenhum pedido encontrado.</div>';
    }
  }, 260);
  toast(`${ids.length} pedido(s) avançado(s) para separação!`);
  Realtime.emit('orders_changed', { ids, status: 'SEPARACAO' });
  try {
    for (const id of ids) { await api(`/api/orders/${id}/status`, { method: 'POST', body: JSON.stringify({ status: 'SEPARACAO' }) }); }
  } catch (e) { toast(e.message, true); refreshCurrentViewSilently('orders_changed'); }
};
window.togglePaymentStatus = async function (id, currentStatus, numero) {
  if (currentStatus === 'RECEBIDO') { if (!confirm(`O pedido ${numero} já está marcado como Recebido. Deseja mesmo alterar para Não recebido?`)) return; }
  const nextStatus = currentStatus === 'RECEBIDO' ? 'NAO_RECEBIDO' : 'RECEBIDO';
  const btn = document.querySelector(`button[onclick*="togglePaymentStatus('${id}'"]`);
  const row = btn?.closest('tr');
  if (btn) {
    btn.textContent = nextStatus === 'RECEBIDO' ? 'Recebido' : 'Não recebido';
    btn.className = `btn ${nextStatus === 'RECEBIDO' ? 'good' : 'danger'}`;
    btn.setAttribute('onclick', `togglePaymentStatus('${id}', '${nextStatus}', '${esc(numero)}')`);
  }
  if (row) {
    row.classList.add('xv-flash-updated');
    setTimeout(() => row.classList.remove('xv-flash-updated'), 900);
  }
  const order = (window._ordersItems || []).find(o => o.id === id);
  if (order) order.pagamento_status = nextStatus;
  toast(nextStatus === 'RECEBIDO' ? `Pedido ${numero}: Pagamento marcado como RECEBIDO` : `Pedido ${numero}: Pagamento marcado como NÃO RECEBIDO`);
  Realtime.emit('orders_changed', { id, pagamento_status: nextStatus });
  try { await api(`/api/orders/${id}/toggle-payment`, { method: 'POST', body: JSON.stringify({ pagamento_status: nextStatus }) }) } catch (e) {
    toast(e.message, true);
    if (order) order.pagamento_status = currentStatus;
    if (btn) {
      btn.textContent = currentStatus === 'RECEBIDO' ? 'Recebido' : 'Não recebido';
      btn.className = `btn ${currentStatus === 'RECEBIDO' ? 'good' : 'danger'}`;
      btn.setAttribute('onclick', `togglePaymentStatus('${id}', '${currentStatus}', '${esc(numero)}')`);
    }
  }
};
async function cancelOrder(id, numero) {
  if (!confirm(`Deseja mesmo cancelar o pedido ${numero}?\n\nEsta ação devolverá ao estoque as quantidades reservadas e removerá o pedido do fluxo operacional. O histórico será preservado.`)) return;
  const row = document.querySelector(`button[onclick*="cancelOrder('${id}'"]`)?.closest('tr');
  if (row) {
    row.style.transition = 'all 0.25s ease'; row.style.opacity = '0'; row.style.transform = 'scale(0.95)';
    setTimeout(() => {
      row.remove();
      const remaining = document.querySelectorAll('#towerOrdersBody tr[data-order-search]').length;
      const subTitle = document.querySelector('.orders-toolbar .muted');
      if (subTitle) subTitle.textContent = `${remaining} pedido(s) listado(s)`;
    }, 250);
  }
  window._ordersItems = (window._ordersItems || []).filter(o => o.id !== id);
  toast(`Pedido ${numero} cancelado e reservas estornadas.`);
  Realtime.emit('orders_changed', { id, status: 'CANCELADO' });
  Realtime.emit('stock_changed');
  try { await api(`/api/orders/${id}/cancel`, { method: 'POST', body: JSON.stringify({}) }) } catch (e) { toast(e.message, true); refreshCurrentViewSilently('orders_changed') }
}
async function cancelledOrders() { try { const x = await api('/api/orders/cancelled'); const items = x.items || []; modal('Histórico de pedidos cancelados', `<div class="tablewrap"><table class="table"><thead><tr><th>Pedido</th><th>Cliente</th><th>Origem</th><th>Total</th><th>Cancelado em</th><th>Cancelado por</th><th>Motivo</th><th>Ações</th></tr></thead><tbody>${items.map(o => `<tr><td><strong>${esc(o.numero)}</strong></td><td>${esc(o.nome_fantasia || o.cliente_nome || '-')}</td><td>${esc(o.origem || '-')}</td><td>${brl(o.total)}</td><td>${o.cancelled_at ? new Date(o.cancelled_at).toLocaleString('pt-BR') : '-'}</td><td>${esc(o.cancelled_by_nome || '-')}</td><td>${esc(o.cancel_reason || 'Não informado')}</td><td><button class="btn" onclick="downloadAuthFile('/api/orders/${o.id}/pdf','pedido-${esc(o.numero)}.pdf')">PDF</button></td></tr>`).join('') || '<tr><td colspan="8" class="empty-state">Nenhum pedido cancelado.</td></tr>'}</tbody></table></div>`) } catch (e) { toast(e.message) } }
async function advance(id, status) {
  if (status !== 'PENDENTE') return toast('Este pedido já avançou. Separação → rota é controlado pela Logística e rota → concluído pelo Motorista.');
  const next = 'SEPARACAO';
  const row = document.querySelector(`button[onclick*="advance('${id}'"]`)?.closest('tr');
  if (row) {
    row.style.transition = 'all 0.25s ease'; row.style.opacity = '0'; row.style.transform = 'translateX(20px)';
    setTimeout(() => {
      row.remove();
      const remaining = document.querySelectorAll('#towerOrdersBody tr[data-order-search]').length;
      const subTitle = document.querySelector('.orders-toolbar .muted');
      if (subTitle) subTitle.textContent = `${remaining} pedido(s) listado(s)`;
      if (!remaining) {
        const tbody = $('#towerOrdersBody'); if (tbody) tbody.innerHTML = '<tr><td colspan="9" class="empty-state">Nenhum pedido encontrado.</td></tr>';
      }
    }, 250);
  }
  const order = (window._ordersItems || []).find(o => o.id === id);
  if (order) order.status = next;
  toast('Pedido avançado para separação!');
  Realtime.emit('orders_changed', { id, status: next });
  try { await api(`/api/orders/${id}/status`, { method: 'POST', body: JSON.stringify({ status: next }) }) } catch (e) { toast(e.message, true); refreshCurrentViewSilently('orders_changed') }
}
const defaultInstitutionalCards = [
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

async function storeSettings(v) {
  const s = await api('/api/settings');
  const vals = Object.fromEntries(s.items.map(x => [x.chave, x.valor]));
  let aboutCards = defaultInstitutionalCards;
  if (vals['store.about_cards']) {
    try {
      const parsed = JSON.parse(vals['store.about_cards']);
      if (Array.isArray(parsed) && parsed.length) aboutCards = parsed;
    } catch (e) { }
  }
  window._adminAboutCards = JSON.parse(JSON.stringify(aboutCards));

  v.innerHTML = `
    <div class="panel">
      <div class="panel-title">
        <div>
          <h3>Gestão da Loja Online</h3>
          <p class="muted">Controle editorial da vitrine, identidade visual e dashboard institucional "Sobre Nós".</p>
        </div>
        <div class="actions">
          <a class="btn" href="/loja.html" target="_blank">🌐 Visualizar Loja</a>
          <button class="btn" onclick="show('products')">Abrir catálogo</button>
        </div>
      </div>
      <form id="storeConfigForm" class="form">
        <div class="field">
          <label>Título da loja</label>
          <input name="store.title" value="${esc(vals['store.title'] || 'Catálogo Xiquim Vargas')}">
        </div>
        <div class="field">
          <label>Subtítulo</label>
          <input name="store.subtitle" value="${esc(vals['store.subtitle'] || 'Distribuição, reposição e condições comerciais em um só lugar.')}">
        </div>
        <div class="field" style="grid-column:1/-1">
          <label>Texto principal / Hero</label>
          <textarea name="store.hero" rows="3">${esc(vals['store.hero'] || 'Encontre produtos, condições e reposição para o seu negócio.')}</textarea>
        </div>
        <div class="field" style="grid-column:1/-1">
          <label>Subtítulo da página "Sobre Nós"</label>
          <textarea name="store.about_subtitle" rows="2">${esc(vals['store.about_subtitle'] || 'Tradição, agilidade e compromisso no fornecimento de bebidas, doces e alimentos para o comércio e varejo de Governador Valadares e região.')}</textarea>
        </div>
        <div class="field" style="grid-column:1/-1">
          <label style="font-size:15px;font-weight:800;color:#fff;margin-bottom:8px;display:block">Foto de Capa da Loja Online</label>
          <div style="display:flex;align-items:center;gap:10px;margin-bottom:12px;flex-wrap:wrap">
            <label class="btn primary photo-picker" style="cursor:pointer;padding:10px 18px;font-weight:700">
              📷 Escolher e Ajustar Foto de Capa
              <input id="storeCoverInput" type="file" accept="image/png,image/jpeg,image/webp" hidden>
            </label>
            ${vals['store.cover'] ? `
              <button type="button" class="btn" style="padding:10px 16px;font-weight:700" onclick="repositionStoreCover('${esc(vals['store.cover'])}')">📐 Mover e Centralizar Capa Atual</button>
              <button type="button" class="btn danger" style="padding:10px 16px;font-weight:700" onclick="adminRemoveStoreCover()">🗑 Remover Foto de Capa</button>
            `: ''}
          </div>

          <div style="background:#091322;border:1px solid #1f2d40;border-radius:12px;padding:16px;margin-bottom:14px">
            <h4 style="margin:0 0 14px;color:#fff;font-size:14px;display:flex;align-items:center;gap:8px">
              <span>🎨 Personalização Visual da Capa e Textos</span>
              <span class="badge" style="background:rgba(253,94,2,0.18);color:#fd5e02">Ao Vivo</span>
            </h4>
            <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:16px;align-items:start">
              <div class="field" style="margin:0">
                <label style="color:#cbd5e1;font-size:12px;font-weight:700">Fonte dos Textos</label>
                <select name="store.card_font" id="storeCardFont" class="field-input" style="font-weight:700">
                  ${['Inter', 'Montserrat', 'Poppins', 'Roboto', 'Outfit', 'Playfair Display', 'Oswald'].map(f => `<option value="${f}" ${(vals['store.card_font'] || 'Inter') === f ? 'selected' : ''}>${f}</option>`).join('')}
                </select>
              </div>
              <div class="field" style="margin:0">
                <label style="color:#cbd5e1;font-size:12px;font-weight:700;display:flex;justify-content:space-between">
                  <span>Tamanho do Título</span>
                  <b id="titleSizeBadge" style="color:#fd5e02">${vals['store.title_size'] || 38}px</b>
                </label>
                <input type="range" name="store.title_size" id="storeTitleSize" min="24" max="52" step="2" value="${vals['store.title_size'] || 38}" style="accent-color:#fd5e02;cursor:pointer">
              </div>
              <div class="field" style="margin:0">
                <label style="color:#cbd5e1;font-size:12px;font-weight:700;display:flex;justify-content:space-between">
                  <span>Tamanho do Subtítulo / Texto</span>
                  <b id="subSizeBadge" style="color:#fd5e02">${vals['store.subtitle_size'] || 18}px</b>
                </label>
                <input type="range" name="store.subtitle_size" id="storeSubtitleSize" min="14" max="26" step="1" value="${vals['store.subtitle_size'] || 18}" style="accent-color:#fd5e02;cursor:pointer">
              </div>
              <div class="field" style="margin:0">
                <label style="color:#cbd5e1;font-size:12px;font-weight:700">Posição Vertical do Texto</label>
                <select name="store.text_pos_v" id="storeTextPosV" class="field-input" style="font-weight:700">
                  <option value="flex-start" ${(vals['store.text_pos_v']) === 'flex-start' ? 'selected' : ''}>⬆ Topo (Superior)</option>
                  <option value="center" ${(vals['store.text_pos_v']) === 'center' ? 'selected' : ''}>⏺ Centro (Meio)</option>
                  <option value="flex-end" ${(vals['store.text_pos_v'] || 'flex-end') === 'flex-end' ? 'selected' : ''}>⬇ Base (Inferior - Padrão)</option>
                </select>
              </div>
              <div class="field" style="margin:0">
                <label style="color:#cbd5e1;font-size:12px;font-weight:700">Posição Horizontal / Alinhamento</label>
                <select name="store.text_pos_h" id="storeTextPosH" class="field-input" style="font-weight:700">
                  <option value="flex-start" ${(vals['store.text_pos_h'] || 'flex-start') === 'flex-start' ? 'selected' : ''}>⬅ Esquerda (Padrão)</option>
                  <option value="center" ${(vals['store.text_pos_h']) === 'center' ? 'selected' : ''}>⏺ Centro</option>
                  <option value="flex-end" ${(vals['store.text_pos_h']) === 'flex-end' ? 'selected' : ''}>➡ Direita</option>
                </select>
              </div>
            </div>
          </div>

          <label style="display:block;margin-bottom:6px;font-size:13px;font-weight:700;color:#cbd5e1">Prévia em Tempo Real do Card de Exibição:</label>
          <div id="storeCoverPreview" class="store-cover-preview" style="align-items:${vals['store.text_pos_v'] || 'flex-end'};justify-content:${vals['store.text_pos_h'] || 'flex-start'};font-family:'${esc(vals['store.card_font'] || 'Inter')}',sans-serif">
            ${vals['store.cover'] ? `<img id="storeCoverPreviewImg" src="${esc(vals['store.cover'])}" alt="Capa atual">` : ''}
            <div class="store-cover-content" id="storeCoverPreviewContent" style="text-align:${(vals['store.text_pos_h'] === 'center' ? 'center' : (vals['store.text_pos_h'] === 'flex-end' ? 'right' : 'left'))};align-items:${(vals['store.text_pos_h'] === 'center' ? 'center' : (vals['store.text_pos_h'] === 'flex-end' ? 'flex-end' : 'flex-start'))}">
              <h1 id="previewTitle" style="font-size:${vals['store.title_size'] || 38}px;font-family:'${esc(vals['store.card_font'] || 'Inter')}',sans-serif">${esc(vals['store.title'] || 'Catálogo Xiquim Vargas')}</h1>
              <h2 id="previewSubtitle" style="font-size:calc(${(vals['store.subtitle_size'] || 18)}px * 1.3);font-family:'${esc(vals['store.card_font'] || 'Inter')}',sans-serif">${esc(vals['store.subtitle'] || 'Distribuição, reposição e condições comerciais em um só lugar.')}</h2>
              <p id="previewHero" style="font-size:${vals['store.subtitle_size'] || 18}px;font-family:'${esc(vals['store.card_font'] || 'Inter')}',sans-serif">${esc(vals['store.hero'] || 'Encontre produtos, condições e reposição para o seu negócio.')}</p>
            </div>
          </div>
          <span class="muted" style="display:block;margin-top:6px">PNG, JPG ou WEBP · até 8 MB. A capa e os textos configurados aparecem imediatamente abaixo do cabeçalho da Loja Online.</span>
        </div>
        <div class="field" style="grid-column:1/-1">
          <label>💰 Valor Mínimo de Compra na Loja Online (R$)</label>
          <input name="store.min_order_value" type="number" step="0.01" min="0" placeholder="0.00 (deixe 0 ou vazio para sem valor mínimo)" value="${esc(vals['store.min_order_value'] || '')}">
          <span class="muted">Exibido com destaque na página inicial de todos os clientes da loja online e bloqueia finalizações abaixo deste valor.</span>
        </div>
        <div class="field" style="grid-column:1/-1;background:rgba(2,132,199,0.08);border:1px solid rgba(2,132,199,0.25);border-radius:12px;padding:16px;margin:8px 0;">
          <h4 style="margin:0 0 12px;color:#38bdf8;font-size:15px;display:flex;align-items:center;gap:8px">
            <span>📞 Canais de Atendimento &amp; Botão "Fale Conosco"</span>
            <span class="badge" style="background:rgba(2,132,199,0.2);color:#38bdf8">Loja Online</span>
          </h4>
          <p class="muted" style="margin-bottom:14px;font-size:13px">
            Configure os telefones e instruções de contato. No <strong>celular</strong>, o botão <em>"📞 Fale Conosco"</em> abre diretamente o discador do aparelho. Em <strong>computadores / desktops</strong>, abre um card com os números, cópia rápida, WhatsApp e horários de atendimento.
          </p>
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(250px,1fr));gap:14px;margin-bottom:12px">
            <div class="field" style="margin:0">
              <label style="font-weight:700">Telefone Principal (Aciona Discador no Celular)</label>
              <input name="store.phone" value="${esc(vals['store.phone'] || '(33) 3221-4210')}" placeholder="(33) 3221-4210">
              <span class="muted" style="font-size:11.5px">Número principal discado ao tocar no botão em celulares.</span>
            </div>
            <div class="field" style="margin:0">
              <label style="font-weight:700">WhatsApp Comercial (Opcional)</label>
              <input name="store.whatsapp" value="${esc(vals['store.whatsapp'] || '(33) 3221-4210')}" placeholder="(33) 3221-4210 ou celular">
              <span class="muted" style="font-size:11.5px">Exibido no card de atendimento com link direto para conversa.</span>
            </div>
          </div>
          <div class="field" style="margin:0">
            <label style="font-weight:700">Texto Informativo de Atendimento &amp; Endereço (Exibido no Desktop)</label>
            <textarea name="store.contact_info" rows="3" placeholder="Horários de atendimento, endereço e orientações...">${esc(vals['store.contact_info'] || 'Segunda à Sexta: 07:30 às 17:30 | Sábado: 07:30 às 12:30\nRua José Luís Nogueira, 645 - Centro, Governador Valadares/MG')}</textarea>
            <span class="muted" style="font-size:11.5px">Texto informativo exibido para clientes em computadores ou notebooks.</span>
          </div>
        </div>
        <div class="field" style="grid-column:1/-1">
          <label>Rodapé</label>
          <textarea name="store.footer" rows="2">${esc(vals['store.footer'] || 'Pedido, catálogo e operação integrados.')}</textarea>
        </div>
        <div class="actions" style="grid-column:1/-1">
          <button class="btn primary">Salvar identidade da loja</button>
        </div>
      </form>
    </div>

    <div class="panel" style="margin-top:20px">
      <div class="panel-title">
        <div>
          <h3>🏢 Configuração do Painel "Sobre Nós" (Cards Institucionais)</h3>
          <p class="muted">Adicione, edite ou remova cards com fotos, horários de atendimento, localização e rotas de entrega que aparecem no botão "Sobre Nós" da loja online.</p>
        </div>
        <div class="actions">
          <button type="button" class="btn primary" onclick="adminAddAboutCard()">+ Novo Card Institucional</button>
          <button type="button" class="btn" onclick="adminResetAboutCards()">↺ Restaurar Padrão Oficial</button>
        </div>
      </div>
      <div id="adminAboutCardsList" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:16px;margin-top:16px">
      </div>
      <div class="actions" style="margin-top:20px;border-top:1px solid #1f2d40;padding-top:16px;justify-content:flex-end">
        <button type="button" class="btn primary" style="padding:12px 20px;font-size:15px" onclick="adminSaveAboutCards()">💾 Salvar Todos os Cards do Sobre Nós</button>
      </div>
    </div>
  `;

  renderAdminAboutCardsList();

  window.adminRemoveStoreCover = async function () {
    if (!confirm('Deseja realmente remover a foto de capa da loja online e voltar ao fundo institucional padrão?')) return;
    try {
      await api('/api/store-cover', { method: 'DELETE' });
      toast('Foto de capa removida com sucesso!');
      show('store');
    } catch (e) {
      toast(e.message, true);
    }
  };

  function updateLiveCoverPreview() {
    const font = $('#storeCardFont')?.value || 'Inter';
    const titleSize = ($('#storeTitleSize')?.value || 38) + 'px';
    const subSize = ($('#storeSubtitleSize')?.value || 18) + 'px';
    const posV = $('#storeTextPosV')?.value || 'flex-end';
    const posH = $('#storeTextPosH')?.value || 'flex-start';
    const align = posH === 'center' ? 'center' : (posH === 'flex-end' ? 'right' : 'left');

    if ($('#titleSizeBadge')) $('#titleSizeBadge').textContent = ($('#storeTitleSize')?.value || 38) + 'px';
    if ($('#subSizeBadge')) $('#subSizeBadge').textContent = ($('#storeSubtitleSize')?.value || 18) + 'px';

    const pv = $('#storeCoverPreview');
    if (pv) {
      pv.style.alignItems = posV;
      pv.style.justifyContent = posH;
      pv.style.fontFamily = `'${font}', sans-serif`;
    }
    const cnt = $('#storeCoverPreviewContent');
    if (cnt) {
      cnt.style.textAlign = align;
      cnt.style.alignItems = align === 'center' ? 'center' : (align === 'right' ? 'flex-end' : 'flex-start');
    }
    const t = $('#previewTitle');
    if (t) {
      t.textContent = $('input[name="store.title"]')?.value || 'Catálogo Xiquim Vargas';
      t.style.fontSize = titleSize;
      t.style.fontFamily = `'${font}', sans-serif`;
    }
    const s = $('#previewSubtitle');
    if (s) {
      s.textContent = $('input[name="store.subtitle"]')?.value || '';
      s.style.fontSize = `calc(${subSize} * 1.3)`;
      s.style.fontFamily = `'${font}', sans-serif`;
    }
    const h = $('#previewHero');
    if (h) {
      h.textContent = $('textarea[name="store.hero"]')?.value || '';
      h.style.fontSize = subSize;
      h.style.fontFamily = `'${font}', sans-serif`;
    }
  }

  ['input[name="store.title"]', 'input[name="store.subtitle"]', 'textarea[name="store.hero"]', '#storeCardFont', '#storeTitleSize', '#storeSubtitleSize', '#storeTextPosV', '#storeTextPosH'].forEach(sel => {
    const el = document.querySelector(sel);
    if (el) {
      el.addEventListener('input', updateLiveCoverPreview);
      el.addEventListener('change', updateLiveCoverPreview);
    }
  });

  window.repositionStoreCover = function (coverUrl) {
    if (!coverUrl) return;
    openImagePositionerModal(coverUrl, async (croppedDataUrl) => {
      try {
        const out = await api('/api/store-cover', { method: 'POST', body: JSON.stringify({ data_url: croppedDataUrl }) });
        toast('Foto de capa ajustada e salva com sucesso!');
        show('store');
      } catch (z) { toast(z.message, true); }
    }, 'cover_banner');
  };

  $('#storeCoverInput').onchange = e => {
    const f = e.target.files?.[0];
    if (!f) return;
    if (f.size > 8 * 1024 * 1024) return toast('A imagem excede 8 MB');
    const r = new FileReader();
    r.onload = () => {
      openImagePositionerModal(r.result, async (croppedDataUrl) => {
        try {
          const out = await api('/api/store-cover', { method: 'POST', body: JSON.stringify({ data_url: croppedDataUrl }) });
          toast('Foto de capa ajustada e salva com sucesso!');
          show('store');
        } catch (z) { toast(z.message, true); }
      }, 'cover_banner');
    };
    r.readAsDataURL(f);
  };

  $('#storeConfigForm').onsubmit = async e => {
    e.preventDefault();
    for (const [chave, valor] of Object.entries(Object.fromEntries(new FormData(e.currentTarget)))) {
      await api('/api/settings', { method: 'POST', body: JSON.stringify({ chave, valor }) });
    }
    toast('Identidade da Loja Online atualizada com sucesso!');
  };
}

function renderAdminAboutCardsList() {
  const container = document.getElementById('adminAboutCardsList');
  if (!container) return;
  const cards = window._adminAboutCards || [];
  if (!cards.length) {
    container.innerHTML = `<div class="empty-state" style="grid-column:1/-1">Nenhum card cadastrado. Clique em "+ Novo Card Institucional".</div>`;
    return;
  }
  container.innerHTML = cards.map((c, idx) => `
    <div class="card" style="display:flex;flex-direction:column;gap:12px;position:relative;background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;padding:14px">
      <div style="display:flex;justify-content:space-between;align-items:center">
        <span class="badge" style="background:rgba(253,94,2,0.18);color:#fd5e02">Card #${idx + 1}</span>
        <div style="display:flex;gap:6px">
          ${idx > 0 ? `<button type="button" class="btn" style="padding:4px 8px;font-size:12px" title="Subir" onclick="adminMoveAboutCard(${idx}, -1)">▲</button>` : ''}
          ${idx < cards.length - 1 ? `<button type="button" class="btn" style="padding:4px 8px;font-size:12px" title="Descer" onclick="adminMoveAboutCard(${idx}, 1)">▼</button>` : ''}
          <button type="button" class="btn danger" style="padding:4px 8px;font-size:12px" title="Excluir card" onclick="adminDeleteAboutCard(${idx})">🗑</button>
        </div>
      </div>
      <div style="width:100%;height:180px;background:#ffffff;border-radius:8px;overflow:hidden;border:1px solid #e2e8f0;display:flex;align-items:center;justify-content:center;position:relative">
        ${c.image ? `<img src="${esc(c.image)}" alt="" style="width:100%;height:100%;object-fit:contain">` : `<span class="muted" style="font-size:12px">Sem imagem</span>`}
        <label style="position:absolute;bottom:8px;right:8px;background:rgba(0,0,0,0.75);color:#fff;padding:4px 10px;border-radius:6px;font-size:11px;cursor:pointer;border:1px solid rgba(255,255,255,0.25)">
          📷 Trocar Foto
          <input type="file" accept="image/*" style="display:none" onchange="adminUploadCardImage(${idx}, this)">
        </label>
      </div>
      <div class="field">
        <label>Etiqueta / Tag (Ex: Atendimento, Endereço, Logística)</label>
        <input value="${esc(c.badge || '')}" oninput="window._adminAboutCards[${idx}].badge = this.value" placeholder="Tag de identificação">
      </div>
      <div class="field">
        <label>Título do Card</label>
        <input value="${esc(c.title || '')}" oninput="window._adminAboutCards[${idx}].title = this.value" placeholder="Ex: Horários de Atendimento" required>
      </div>
      <div class="field">
        <label>Descrição detalhada</label>
        <textarea rows="3" oninput="window._adminAboutCards[${idx}].description = this.value" placeholder="Texto explicativo do card...">${esc(c.description || '')}</textarea>
      </div>
      <div class="field">
        <label>Link Externo ou Mapa (opcional)</label>
        <input value="${esc(c.link || '')}" oninput="window._adminAboutCards[${idx}].link = this.value" placeholder="https://maps.google.com/...">
      </div>
      <div class="field">
        <label>Texto do Botão do Link</label>
        <input value="${esc(c.link_text || '')}" oninput="window._adminAboutCards[${idx}].link_text = this.value" placeholder="Ex: 📍 Abrir no Google Maps">
      </div>
    </div>
  `).join('');
}

window.adminAddAboutCard = function () {
  window._adminAboutCards = window._adminAboutCards || [];
  window._adminAboutCards.push({
    id: 'card_' + Date.now(),
    badge: 'Institucional',
    title: 'Novo Card Informativo',
    description: 'Insira a descrição detalhada para seus clientes aqui.',
    image: '/assets/institucional/01_Logo_Xiquim_Vargas_HD.png',
    link: '',
    link_text: ''
  });
  renderAdminAboutCardsList();
  toast('Novo card adicionado. Preencha os campos e salve.');
};

window.adminDeleteAboutCard = function (idx) {
  if (!confirm('Deseja realmente remover este card institucional?')) return;
  window._adminAboutCards.splice(idx, 1);
  renderAdminAboutCardsList();
};

window.adminMoveAboutCard = function (idx, dir) {
  const cards = window._adminAboutCards;
  const target = idx + dir;
  if (target < 0 || target >= cards.length) return;
  const temp = cards[idx];
  cards[idx] = cards[target];
  cards[target] = temp;
  renderAdminAboutCardsList();
};

window.adminUploadCardImage = function (idx, input) {
  const file = input.files?.[0];
  if (!file) return;
  if (file.size > 8 * 1024 * 1024) return alert('A imagem excede 8 MB');
  const reader = new FileReader();
  reader.onload = async () => {
    try {
      toast('Fazendo upload da imagem do card...');
      const res = await api('/api/store-image', {
        method: 'POST',
        body: JSON.stringify({ data_url: reader.result })
      });
      window._adminAboutCards[idx].image = res.url;
      renderAdminAboutCardsList();
      toast('✓ Foto do card atualizada!');
    } catch (err) {
      alert(err.message);
    }
  };
  reader.readAsDataURL(file);
};

window.adminResetAboutCards = function () {
  if (!confirm('Restaurar os 3 cards padrão oficiais (Horários, Fachada/Localização e Rotas de Entrega)?')) return;
  window._adminAboutCards = JSON.parse(JSON.stringify(defaultInstitutionalCards));
  renderAdminAboutCardsList();
  toast('Cards restaurados para o padrão.');
};

window.adminSaveAboutCards = async function () {
  try {
    toast('Salvando cards institucionais...');
    const cards = window._adminAboutCards || [];
    await api('/api/settings', {
      method: 'POST',
      body: JSON.stringify({
        chave: 'store.about_cards',
        valor: JSON.stringify(cards)
      })
    });
    toast('✓ Cards do "Sobre Nós" salvos e publicados na Loja Online!');
  } catch (err) {
    toast(err.message, true);
  }
};

async function prices(v) {
  const [x, cl, usrs] = await Promise.all([api('/api/price-tables'), api('/api/clients'), api('/api/users')]);
  window._pricesClients = (cl.items || []).filter(c => c.id !== 'CLIENTE-BALCAO');
  const vendedores = usrs.items.filter(u => u.role === 'seller' && u.ativo);
  v.innerHTML = `<div class="panel"><div class="panel-title"><h3>Governança de preços</h3><button class="btn primary" onclick="newPriceTable()">+ Nova tabela</button></div><p style="color:#91a1b4">Preços por cliente são resolvidos no servidor e aplicados a todos os canais.</p></div>

  <div class="grid"><div class="panel"><h3>Aplicar tabela em massa</h3><form id="applyTableForm" style="display:grid;gap:12px;align-items:end;"><div class="field"><label>Tabela</label><select id="applyTid" class="field-input" required><option value="">Selecione...</option>${x.items.map(t => `<option value="${t.id}">${esc(t.nome)}</option>`).join('')}</select></div><div class="field"><label>Alvo</label><select id="applyTarget" class="field-input" required onchange="$('#applySellerField').style.display=this.value==='VENDEDOR'?'flex':'none';if(this.value!=='VENDEDOR')$('#applySellerId').value=''"><option value="ALL">Todos os clientes</option><option value="WEB">Loja Online (Web)</option><option value="BALCAO">Balcão (Frente de Loja)</option><option value="VENDEDOR">Vendedores</option></select></div><div class="field" id="applySellerField" style="display:none"><label>Vendedor</label><select id="applySellerId" class="field-input"><option value="">Todos os vendedores</option>${vendedores.map(s => `<option value="${s.id}">${esc(s.nome)}</option>`).join('')}</select></div><button class="btn primary" type="submit" style="width:100%">Aplicar em massa</button></form></div>

  <div class="panel"><h3>Aplicar tabela individualmente</h3><form id="applyIndivForm" style="display:grid;gap:12px;align-items:end;"><div class="field" style="position:relative"><label>Buscar Cliente (Nome/CNPJ)</label><input id="applyIndivSearch" class="field-input search" autocomplete="off" required placeholder="Digite o nome ou cnpj..." oninput="pricesSearchClient(this.value)"><input type="hidden" id="applyIndivId" required><div id="applyIndivResults" style="position:absolute;top:100%;left:0;right:0;background:#fff;border:1px solid #ccc;border-radius:4px;max-height:200px;overflow-y:auto;z-index:99;display:none;box-shadow:0 4px 12px rgba(0,0,0,.15)"></div></div><div class="field"><label>Tabela</label><select id="applyIndivTid" class="field-input" required><option value="">Selecione a tabela...</option>${x.items.map(t => `<option value="${t.id}">${esc(t.nome)}</option>`).join('')}</select></div><button class="btn primary" type="submit" style="width:100%">Aplicar ao cliente</button></form></div></div>

  <div class="tablewrap"><table class="table"><thead><tr><th>Nome</th><th>Itens</th><th>Status</th><th>Ações</th></tr></thead><tbody>${x.items.map(t => `<tr><td style="font-weight:bold;font-size:1.15em;color:var(--xv-primary)">${esc(t.nome)}</td><td>${t.itens}</td><td><div style="display:flex;align-items:center;gap:8px"><span class="badge ${t.ativo ? 'ok' : ''}">${t.ativo ? 'Ativa' : 'Inativa'}</span><button class="btn" style="padding:4px 9px;font-size:12px;display:inline-flex;align-items:center;gap:4px" onclick="priceTableDetails('${t.id}','${esc(t.nome)}')">📊 Detalhes</button></div></td><td><button class="btn" onclick="priceTableItems('${t.id}','${esc(t.nome)}')">Ver preços</button> <button class="btn danger" onclick="deletePriceTable('${t.id}','${esc(t.nome)}')">Excluir tabela de preço</button></td></tr>`).join('')}</tbody></table></div>`;
  $('#applyTableForm').onsubmit = async e => { e.preventDefault(); const target = $('#applyTarget').value; const vid = target === 'VENDEDOR' ? $('#applySellerId').value : null; const targetLabel = target === 'VENDEDOR' && vid ? `clientes do vendedor "${$('#applySellerId').options[$('#applySellerId').selectedIndex]?.text}"` : 'clientes escolhidos'; if (!confirm(`Deseja aplicar a tabela selecionada aos ${targetLabel}?\n\nNota: Clientes que possuem tabela aplicada individualmente manterão sua tabela individual.`)) return; toast('Aplicando tabela em massa...'); try { await api('/api/price-tables/apply', { method: 'POST', body: JSON.stringify({ tabela_id: $('#applyTid').value, target, vendedor_id: vid || undefined }) }); toast('Tabela aplicada em massa com sucesso (respeitando tabelas individuais)'); Realtime.emit('prices_changed'); Realtime.emit('products_changed'); refreshCurrentViewSilently('prices_changed') } catch (z) { toast(z.message, true) } }
  $('#applyIndivForm').onsubmit = async e => { e.preventDefault(); if (!$('#applyIndivId').value) return toast('Selecione um cliente na lista'); toast('Aplicando tabela ao cliente...'); try { await api('/api/price-tables/apply', { method: 'POST', body: JSON.stringify({ tabela_id: $('#applyIndivTid').value, target: 'INDIVIDUAL', cliente_id: $('#applyIndivId').value }) }); toast('Tabela aplicada ao cliente com sucesso'); $('#applyIndivId').value = ''; $('#applyIndivSearch').value = ''; Realtime.emit('prices_changed'); Realtime.emit('products_changed'); refreshCurrentViewSilently('prices_changed') } catch (z) { toast(z.message, true) } }
}
window.filterPriceTableModalProducts = function (q) { const sq = normSearch(q).trim(); document.querySelectorAll('#priceItemsForm tbody tr[data-pt-prod]').forEach(tr => { tr.style.display = !sq || tr.dataset.ptProd.includes(sq) ? '' : 'none' }) };
async function priceTableItems(id, name) {
  const x = await api('/api/price-tables/' + id + '/items');
  let page = 1, total = Infinity, items = [];
  while (items.length < total) { const p = await api('/api/products?limit=100&page=' + page); items.push(...p.items); total = p.total; if (!p.items.length) break; page++ }
  modal('Tabela: ' + esc(name), `<form id="priceItemsForm"><div style="position:sticky;top:0;z-index:10;background:#ffffff;padding:8px 0 12px;margin-bottom:12px;border-bottom:2px solid #e2e8f0;display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap"><div style="flex:1;min-width:220px"><input type="text" class="search" placeholder="🔍 Filtrar produto por nome ou SKU..." oninput="filterPriceTableModalProducts(this.value)" style="width:100%;padding:8px 12px"><small class="muted" style="display:block;margin-top:4px">Defina o preço diferenciado e a <strong>Quantidade Mínima</strong> (em unidades) para que o preço da tabela seja aplicado ao pedido. <span style="color:#2563eb;font-weight:700">Linhas com borda azul indicam produtos com preço especial configurado.</span></small></div><div style="display:flex;gap:8px;align-items:center"><button type="button" class="btn" onclick="closeModal()">Cancelar</button><button type="submit" class="btn primary" style="padding:10px 18px;font-weight:800">💾 Salvar tabela</button></div></div><div class="tablewrap" style="max-height:74vh;overflow:auto"><table class="table"><thead><tr><th>Produto</th><th>Preço Base</th><th>Preço na Tabela (R$)</th><th>Qtd. Mínima (un)</th></tr></thead><tbody>${items.map(pr => { const it = x.items.find(i => i.produto_id === pr.id); const hasSpecial = Boolean(it && it.preco); return `<tr data-pt-prod="${esc(productSearchHaystack(pr))}" style="${hasSpecial ? 'box-shadow:inset 4px 0 0 #2563eb;background:#f0f7ff;border-top:2px solid #2563eb;border-bottom:2px solid #2563eb' : ''}"><td><div style="display:flex;align-items:center;gap:8px"><strong>${esc(pr.nome)}</strong>${hasSpecial ? '<span class="badge" style="background:#2563eb;color:#fff;font-weight:800;font-size:10px;padding:2px 6px">★ ESPECIAL</span>' : ''}</div>${pr.sku ? `<small class="muted">SKU: ${esc(pr.sku)}</small>` : ''}</td><td><span class="muted" style="${hasSpecial ? 'text-decoration:line-through' : ''}">${brl(pr.preco_base)}</span></td><td><input class="field-input" data-price-product="${pr.id}" value="${it ? Number(it.preco).toFixed(2) : ''}" placeholder="${Number(pr.preco_base || 0).toFixed(2)}" type="number" step="0.01" min="0" style="width:120px;${hasSpecial ? 'border:2px solid #2563eb;font-weight:800;color:#1d4ed8;background:#ffffff' : ''}" oninput="const tr=this.closest('tr');const val=Number(this.value);if(val>0){tr.style.boxShadow='inset 4px 0 0 #2563eb';tr.style.background='#f0f7ff';tr.style.borderTop='2px solid #2563eb';tr.style.borderBottom='2px solid #2563eb';this.style.border='2px solid #2563eb';this.style.fontWeight='800';this.style.color='#1d4ed8'}else{tr.style.boxShadow='';tr.style.background='';tr.style.borderTop='';tr.style.borderBottom='';this.style.border='';this.style.fontWeight='';this.style.color=''}"></td><td><div style="display:flex;align-items:center;gap:6px"><input class="field-input" data-qty-product="${pr.id}" value="${it ? Math.max(1, Number(it.quantidade_minima || 1)) : 1}" type="number" step="1" min="1" style="width:90px;${hasSpecial ? 'border:2px solid #2563eb;font-weight:700' : ''}"><small class="muted">un.</small></div></td></tr>` }).join('')}</tbody></table></div><div style="display:flex;justify-content:flex-end;gap:8px;margin-top:12px"><button type="button" class="btn" onclick="closeModal()">Cancelar</button><button type="submit" class="btn primary">💾 Salvar tabela</button></div></form>`, '96vw');
  $('#priceItemsForm').onsubmit = async e => { e.preventDefault(); const itens = [...document.querySelectorAll('[data-price-product]')].filter(i => String(i.value).trim() !== '' && Number(i.value) > 0).map(i => { const q = document.querySelector(`[data-qty-product="${i.dataset.priceProduct}"]`); return { produto_id: i.dataset.priceProduct, preco: Number(i.value), quantidade_minima: Math.max(1, parseInt(q?.value, 10) || 1) }; }); try { await api('/api/price-tables/' + id, { method: 'PUT', body: JSON.stringify({ itens, replace_all: true }) }); closeModal(); toast('Tabela de preços salva com sucesso!'); show('prices') } catch (z) { toast(z.message, true) } }
}
async function deletePriceTable(id, nome = 'esta tabela') {
  if (!confirm(`Excluir a tabela de preço "${nome}"?\n\nOs itens e vínculos associados a esta tabela serão removidos e os clientes voltarão ao preço base.`)) return;
  const row = document.querySelector(`button[onclick*="deletePriceTable('${id}'"]`)?.closest('tr') || document.querySelector(`button[onclick*="deactivatePriceTable('${id}'"]`)?.closest('tr');
  if (row) {
    row.style.transition = 'all 0.25s ease'; row.style.opacity = '0'; row.style.transform = 'scale(0.95)';
    setTimeout(() => row.remove(), 250);
  }
  document.querySelectorAll(`#applyTid option[value="${id}"], #applyIndivTid option[value="${id}"]`).forEach(opt => opt.remove());
  toast(`Tabela "${nome}" excluída com sucesso`);
  Realtime.emit('prices_changed', { id, deleted: true });
  Realtime.emit('products_changed');
  Realtime.emit('clients_changed');
  try { await api('/api/price-tables/' + id, { method: 'DELETE' }) } catch (e) { toast(e.message, true); refreshCurrentViewSilently('prices_changed') }
}
const deactivatePriceTable = deletePriceTable;
window.deletePriceTable = deletePriceTable;
window.deactivatePriceTable = deletePriceTable;
async function priceTableDetails(id, name) {
  window.ptdActiveGroupKey = null;
  modal(esc(name), `
    <div id="ptdContainer">
      <div id="ptdLoader" style="padding:40px 20px;text-align:center">
        <div class="muted">Carregando métricas, clientes e grupos vinculados...</div>
      </div>
      <div id="ptdBody" style="display:none"></div>
    </div>
  `, '96vw');
  try {
    const data = await api('/api/price-tables/' + id + '/details');
    renderPriceTableDashboard(id, name, data);
  } catch (e) {
    const l = document.getElementById('ptdLoader');
    if (l) l.innerHTML = `<div class="critical" style="padding:20px;text-align:center">Erro ao carregar dados: ${esc(e.message)}</div>`;
  }
}
function renderPriceTableGroupCard(id, name, data, groupKey) {
  if (!groupKey) return '';
  if (groupKey === 'web') {
    const count = data.groupsSummary?.web || 0;
    return `
      <div class="card" style="background:#eff6ff;border:1px solid #bfdbfe;border-radius:12px;padding:16px;margin-bottom:14px;box-shadow:0 4px 14px rgba(59,130,246,0.08)">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap">
          <div>
            <div style="font-size:16px;font-weight:800;color:#1d4ed8;display:flex;align-items:center;gap:8px">
              <span>🌐</span> Canal Loja Online (Web)
              <span class="badge" style="background:rgba(59,130,246,0.2);color:#93c5fd">${count} vinculado(s)</span>
            </div>
            <p class="muted" style="margin:4px 0 0;font-size:12px">
              Clientes que realizam compras através da Loja Online com as condições desta tabela de preço.
            </p>
          </div>
          <div style="display:flex;align-items:center;gap:8px">
            ${count > 0 ? `
              <button class="btn danger" style="padding:7px 14px;font-size:12px;font-weight:700" onclick="removeGroupFromPriceTable('${id}','web','Loja Online (Web)','${esc(name)}')">
                🗑️ Remover Grupo Web da Tabela
              </button>
            `: ''}
            <button class="btn" style="padding:5px 11px;font-size:12px" onclick="togglePriceTableGroup('${id}','web')" title="Fechar card">✕</button>
          </div>
        </div>
        ${count === 0 ? `
          <div style="padding:14px 0 4px;color:#94a3b8;font-size:12px">
            Nenhum cliente da Loja Online vinculado a esta tabela no momento.
          </div>
        `: `
          <div style="margin-top:10px;padding:10px 14px;background:rgba(59,130,246,0.08);border-radius:8px;font-size:12px;color:#cbd5e1;display:flex;align-items:center;gap:8px">
            <span>ℹ️</span> Ao remover este grupo, todos os clientes Web voltarão a usar os preços base padrão do catálogo.
          </div>
        `}
      </div>
    `;
  }
  if (groupKey === 'balcao') {
    const count = data.groupsSummary?.balcao || 0;
    return `
      <div class="card" style="background:#fff7ed;border:1px solid #fed7aa;border-radius:12px;padding:16px;margin-bottom:14px;box-shadow:0 4px 14px rgba(253,94,2,0.08)">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap">
          <div>
            <div style="font-size:16px;font-weight:800;color:#c2410c;display:flex;align-items:center;gap:8px">
              <span>🏪</span> Canal Balcão (Frente de Loja / PDV)
              <span class="badge" style="background:rgba(253,94,2,0.2);color:#fdba74">${count > 0 ? 'Vinculado' : 'Não vinculado'}</span>
            </div>
            <p class="muted" style="margin:4px 0 0;font-size:12px">
              Vendas emitidas no terminal de caixa / frente de loja utilizando esta tabela de preço.
            </p>
          </div>
          <div style="display:flex;align-items:center;gap:8px">
            ${count > 0 ? `
              <button class="btn danger" style="padding:7px 14px;font-size:12px;font-weight:700" onclick="removeGroupFromPriceTable('${id}','balcao','Balcão (PDV)','${esc(name)}')">
                🗑️ Remover Grupo Balcão da Tabela
              </button>
            `: ''}
            <button class="btn" style="padding:5px 11px;font-size:12px" onclick="togglePriceTableGroup('${id}','balcao')" title="Fechar card">✕</button>
          </div>
        </div>
        ${count === 0 ? `
          <div style="padding:14px 0 4px;color:#94a3b8;font-size:12px">
            O Balcão (PDV) não está vinculado a esta tabela no momento.
          </div>
        `: `
          <div style="margin-top:10px;padding:10px 14px;background:rgba(253,94,2,0.08);border-radius:8px;font-size:12px;color:#cbd5e1;display:flex;align-items:center;gap:8px">
            <span>ℹ️</span> Ao remover este grupo, as vendas de balcão voltarão a aplicar os preços base padrão.
          </div>
        `}
      </div>
    `;
  }
  if (groupKey === 'vendedor') {
    const sellerClients = data.clients.filter(c => c.canal_tipo === 'VENDEDOR');
    return `
      <div class="card" style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:12px;padding:16px;margin-bottom:14px;box-shadow:0 4px 14px rgba(34,197,94,0.08)">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap;margin-bottom:12px">
          <div>
            <div style="font-size:16px;font-weight:800;color:#15803d;display:flex;align-items:center;gap:8px">
              <span>👥</span> Canal Vendedores
              <span class="badge" style="background:rgba(34,197,94,0.2);color:#86efac">${sellerClients.length} cliente(s)</span>
            </div>
            <p class="muted" style="margin:4px 0 0;font-size:12px">
              Clientes atendidos por vendedores externos com esta tabela aplicada. Exclua individualmente na lista abaixo ou remova o grupo completo:
            </p>
          </div>
          <div style="display:flex;align-items:center;gap:8px">
            ${sellerClients.length > 0 ? `
              <button class="btn danger" style="padding:7px 14px;font-size:12px;font-weight:700" onclick="removeGroupFromPriceTable('${id}','vendedor','Vendedores','${esc(name)}')">
                🗑️ Remover Todo o Grupo Vendedor
              </button>
            `: ''}
            <button class="btn" style="padding:5px 11px;font-size:12px" onclick="togglePriceTableGroup('${id}','vendedor')" title="Fechar card">✕</button>
          </div>
        </div>
        ${sellerClients.length === 0 ? `
          <div style="padding:16px;text-align:center;color:#94a3b8;font-size:12px;border:1px dashed rgba(34,197,94,0.3);border-radius:8px">
            Nenhum cliente de vendedor vinculado a esta tabela no momento.
          </div>
        `: `
          <div class="tablewrap" style="max-height:300px;overflow:auto;border:1px solid rgba(34,197,94,0.3)">
            <table class="table" style="font-size:12px">
              <thead>
                <tr>
                  <th>Cliente</th>
                  <th>Vendedor Responsável</th>
                  <th>Documento / Contato</th>
                  <th>Histórico</th>
                  <th style="text-align:right">Ação</th>
                </tr>
              </thead>
              <tbody>
                ${sellerClients.map(c => `
                  <tr data-client-row="${c.id}">
                    <td>
                      <div style="font-weight:700;color:#000000">${esc(c.razao_social)}</div>
                      ${c.nome_fantasia ? `<div class="muted" style="font-size:11px">${esc(c.nome_fantasia)}</div>` : ''}
                    </td>
                    <td>
                      <span class="badge" style="background:rgba(34,197,94,.18);color:#4ade80;border:1px solid rgba(34,197,94,.3)">
                        👤 ${esc(c.vendedor_nome || 'Atribuído')}
                      </span>
                    </td>
                    <td>
                      <div><code>${esc(c.cnpj_cpf || '-')}</code></div>
                      <div class="muted" style="font-size:11px">${esc(c.telefone || c.cidade || '-')}</div>
                    </td>
                    <td>
                      <div>${c.total_pedidos} pedidos</div>
                      <div class="muted" style="font-size:11px">${brl(c.total_faturado)}</div>
                    </td>
                    <td style="text-align:right">
                      <button class="btn danger" style="padding:5px 12px;font-size:12px" title="Excluir este cliente da tabela" onclick="removeClientFromPriceTable('${id}','${c.id}','${esc(c.razao_social)}','${esc(name)}')">
                        Excluir
                      </button>
                    </td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        `}
      </div>
    `;
  }
  if (groupKey === 'geral' || groupKey === 'direto') {
    const directClients = data.clients.filter(c => c.canal_tipo === 'GERAL');
    return `
      <div class="card" style="background:#f8fafc;border:1px solid #cbd5e1;border-radius:12px;padding:16px;margin-bottom:14px;box-shadow:0 4px 14px rgba(148,163,184,0.08)">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap;margin-bottom:12px">
          <div>
            <div style="font-size:16px;font-weight:800;color:#334155;display:flex;align-items:center;gap:8px">
              <span>🏢</span> Canal Clientes Diretos / Gerais
              <span class="badge" style="background:rgba(148,163,184,0.2);color:#cbd5e1">${directClients.length} cliente(s)</span>
            </div>
            <p class="muted" style="margin:4px 0 0;font-size:12px">
              Clientes diretos ou gerais sem vendedor específico atribuído. Exclua individualmente na lista abaixo ou remova o grupo completo:
            </p>
          </div>
          <div style="display:flex;align-items:center;gap:8px">
            ${directClients.length > 0 ? `
              <button class="btn danger" style="padding:7px 14px;font-size:12px;font-weight:700" onclick="removeGroupFromPriceTable('${id}','geral','Clientes Diretos','${esc(name)}')">
                🗑️ Remover Todo o Grupo Direto
              </button>
            `: ''}
            <button class="btn" style="padding:5px 11px;font-size:12px" onclick="togglePriceTableGroup('${id}','geral')" title="Fechar card">✕</button>
          </div>
        </div>
        ${directClients.length === 0 ? `
          <div style="padding:16px;text-align:center;color:#94a3b8;font-size:12px;border:1px dashed rgba(148,163,184,0.3);border-radius:8px">
            Nenhum cliente direto vinculado a esta tabela no momento.
          </div>
        `: `
          <div class="tablewrap" style="max-height:300px;overflow:auto;border:1px solid rgba(148,163,184,0.3)">
            <table class="table" style="font-size:12px">
              <thead>
                <tr>
                  <th>Cliente</th>
                  <th>Documento / Contato</th>
                  <th>Localização</th>
                  <th>Histórico</th>
                  <th style="text-align:right">Ação</th>
                </tr>
              </thead>
              <tbody>
                ${directClients.map(c => `
                  <tr data-client-row="${c.id}">
                    <td>
                      <div style="font-weight:700;color:#000000">${esc(c.razao_social)}</div>
                      ${c.nome_fantasia ? `<div class="muted" style="font-size:11px">${esc(c.nome_fantasia)}</div>` : ''}
                    </td>
                    <td>
                      <div><code>${esc(c.cnpj_cpf || '-')}</code></div>
                      <div class="muted" style="font-size:11px">${esc(c.telefone || c.email || '-')}</div>
                    </td>
                    <td>
                      <div>${esc(c.cidade || '-')}${c.estado ? ` / ${esc(c.estado)}` : ''}</div>
                    </td>
                    <td>
                      <div>${c.total_pedidos} pedidos</div>
                      <div class="muted" style="font-size:11px">${brl(c.total_faturado)}</div>
                    </td>
                    <td style="text-align:right">
                      <button class="btn danger" style="padding:5px 12px;font-size:12px" title="Excluir este cliente da tabela" onclick="removeClientFromPriceTable('${id}','${c.id}','${esc(c.razao_social)}','${esc(name)}')">
                        Excluir
                      </button>
                    </td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        `}
      </div>
    `;
  }
  return '';
}
function renderPriceTableDashboard(id, name, data) {
  window.ptdCurrentData = data;
  window.ptdCurrentTableName = name;
  window.ptdCurrentTableId = id;
  window.ptdActiveTab = window.ptdActiveTab || 'clients';
  const loader = document.getElementById('ptdLoader');
  const body = document.getElementById('ptdBody');
  if (!body) return;
  if (loader) loader.style.display = 'none';
  body.style.display = 'block';

  const allProds = data.allProducts || [];
  const tableItems = data.tableItems || [];
  const specialCount = tableItems.length;
  const uneditedCount = Math.max(0, allProds.length - specialCount);

  let contentHtml = '';
  if (window.ptdActiveTab === 'products') {
    contentHtml = `
      <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;padding:14px 18px;margin-bottom:14px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px">
        <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
          <input type="text" id="ptdProductSearch" class="search" placeholder="🔍 Buscar por nome ou SKU..." style="width:260px;padding:8px 12px;font-size:13px" oninput="filterPriceTableDashboardProducts(this.value)">
          <div style="display:flex;gap:6px">
            <button type="button" class="btn" id="ptdFilterProdAll" style="font-size:12px;padding:6px 12px;font-weight:700" onclick="setPriceTableProductFilter('all')">Todos (${allProds.length})</button>
            <button type="button" class="btn" id="ptdFilterProdSpecial" style="font-size:12px;padding:6px 12px;font-weight:700;border-color:#2563eb;color:#1d4ed8;background:#eff6ff" onclick="setPriceTableProductFilter('special')">★ Preço Especial (${specialCount})</button>
            <button type="button" class="btn" id="ptdFilterProdNormal" style="font-size:12px;padding:6px 12px;font-weight:700" onclick="setPriceTableProductFilter('normal')">Não Editados (${uneditedCount})</button>
          </div>
        </div>
        <button class="btn primary" onclick="priceTableItems('${id}','${esc(name)}')">✏️ Configurar Preços</button>
      </div>

      <div id="ptdProductsGrid" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:12px;max-height:68vh;overflow-y:auto;padding-right:4px">
        ${allProds.map(pr => {
      const specialItem = tableItems.find(ti => ti.produto_id === pr.id);
      const isSpecial = Boolean(specialItem);
      const borderStyle = isSpecial
        ? 'border: 2.5px solid #2563eb; background: #f0f7ff; box-shadow: 0 4px 12px rgba(37, 99, 235, 0.12);'
        : 'border: 1px solid #e2e8f0; background: #ffffff;';
      return `
            <div class="card ptd-product-card" data-special="${isSpecial ? '1' : '0'}" data-search="${esc(productSearchHaystack(pr))}" style="${borderStyle} border-radius:10px; padding:12px; display:flex; flex-direction:column; justify-content:space-between; transition:all 0.15s">
              <div>
                <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:8px; margin-bottom:6px">
                  <strong style="font-size:13px; color:#061a4f; line-height:1.3">${esc(pr.nome)}</strong>
                  ${isSpecial ? `
                    <span class="badge" style="background:#2563eb; color:#ffffff; font-weight:800; font-size:10px; padding:3px 7px; border-radius:4px; flex-shrink:0">★ PREÇO ESPECIAL</span>
                  ` : `
                    <span class="badge" style="background:#f1f5f9; color:#64748b; font-weight:600; font-size:10px; padding:3px 7px; border-radius:4px; flex-shrink:0">Preço Base</span>
                  `}
                </div>
                ${pr.sku ? `<small class="muted" style="display:block; margin-bottom:8px">SKU: ${esc(pr.sku)} · Un: ${esc(pr.unidade || 'UN')}</small>` : ''}
              </div>
              <div style="margin-top:10px; padding-top:8px; border-top:1px dashed ${isSpecial ? '#93c5fd' : '#e2e8f0'}">
                ${isSpecial ? `
                  <div style="display:flex; justify-content:space-between; align-items:flex-end">
                    <div>
                      <small class="muted" style="text-decoration:line-through; font-size:11px">Base: ${brl(pr.preco_base)}</small>
                      <div style="font-size:16px; font-weight:850; color:#1d4ed8">${brl(specialItem.preco)}</div>
                    </div>
                    <div style="text-align:right">
                      <span class="badge" style="background:rgba(37,99,235,0.12); color:#1d4ed8; font-weight:750; border:1px solid rgba(37,99,235,0.25); font-size:11px">
                        Qtd. mín: <strong>${specialItem.quantidade_minima || 1}</strong> un.
                      </span>
                    </div>
                  </div>
                ` : `
                  <div style="display:flex; justify-content:space-between; align-items:center">
                    <div>
                      <small class="muted" style="font-size:11px">Preço base sem alteração</small>
                      <div style="font-size:15px; font-weight:750; color:#1e293b">${brl(pr.preco_base)}</div>
                    </div>
                    <span class="muted" style="font-size:11px">Qtd. mín: 1 un.</span>
                  </div>
                `}
              </div>
            </div>
          `;
    }).join('') || '<div class="empty-state" style="grid-column:1/-1">Nenhum produto cadastrado no sistema.</div>'}
      </div>
    `;
  } else {
    contentHtml = `
      <div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:10px;margin-bottom:14px">
        <div class="card" style="padding:12px 14px">
          <small class="muted" style="font-weight:700;text-transform:uppercase;font-size:10px;letter-spacing:0.5px">Vínculos Ativos</small>
          <h2 style="margin:4px 0 2px;font-size:24px;color:#000">${data.kpis.totalClients}</h2>
          <span class="muted" style="font-size:11px">Clientes cadastrados na tabela</span>
        </div>
        <div class="card" style="padding:12px 14px">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">
            <small class="muted" style="font-weight:700;text-transform:uppercase;font-size:10px;letter-spacing:0.5px">Canais e Grupos Ativos</small>
            <small class="muted" style="font-size:10px">Clique para gerenciar</small>
          </div>
          <div style="display:flex;gap:5px;flex-wrap:wrap">
            <button type="button" class="ptd-group-pill" onclick="togglePriceTableGroup('${id}','web')" title="Clique para gerenciar canal Web" style="cursor:pointer;border-radius:999px;padding:4px 9px;font-size:11px;font-weight:750;background:rgba(59,130,246,0.15);color:#60a5fa;border:1px solid ${window.ptdActiveGroupKey === 'web' ? '#3b82f6' : 'rgba(59,130,246,0.3)'};box-shadow:${window.ptdActiveGroupKey === 'web' ? '0 0 0 2px rgba(59,130,246,0.4)' : ''};transition:all 0.15s">
              🌐 Web: ${data.groupsSummary.web}
            </button>
            <button type="button" class="ptd-group-pill" onclick="togglePriceTableGroup('${id}','balcao')" title="Clique para gerenciar canal Balcão" style="cursor:pointer;border-radius:999px;padding:4px 9px;font-size:11px;font-weight:750;background:rgba(253,94,2,0.15);color:#fb923c;border:1px solid ${window.ptdActiveGroupKey === 'balcao' ? '#fd5e02' : 'rgba(253,94,2,0.3)'};box-shadow:${window.ptdActiveGroupKey === 'balcao' ? '0 0 0 2px rgba(253,94,2,0.4)' : ''};transition:all 0.15s">
              🏪 Balcão: ${data.groupsSummary.balcao}
            </button>
            <button type="button" class="ptd-group-pill" onclick="togglePriceTableGroup('${id}','vendedor')" title="Clique para gerenciar canal Vendedor" style="cursor:pointer;border-radius:999px;padding:4px 9px;font-size:11px;font-weight:750;background:rgba(34,197,94,0.15);color:#4ade80;border:1px solid ${window.ptdActiveGroupKey === 'vendedor' ? '#22c55e' : 'rgba(34,197,94,0.3)'};box-shadow:${window.ptdActiveGroupKey === 'vendedor' ? '0 0 0 2px rgba(34,197,94,0.4)' : ''};transition:all 0.15s">
              👥 Vendedor: ${data.groupsSummary.vendedor}
            </button>
            <button type="button" class="ptd-group-pill" onclick="togglePriceTableGroup('${id}','geral')" title="Clique para gerenciar canal Direto" style="cursor:pointer;border-radius:999px;padding:4px 9px;font-size:11px;font-weight:750;background:rgba(148,163,184,0.15);color:#cbd5e1;border:1px solid ${window.ptdActiveGroupKey === 'geral' ? '#94a3b8' : 'rgba(148,163,184,0.3)'};box-shadow:${window.ptdActiveGroupKey === 'geral' ? '0 0 0 2px rgba(148,163,184,0.4)' : ''};transition:all 0.15s">
              🏢 Direto: ${data.groupsSummary.geral}
            </button>
          </div>
        </div>
        <div class="card" style="padding:12px 14px">
          <small class="muted" style="font-weight:700;text-transform:uppercase;font-size:10px;letter-spacing:0.5px">Pedidos Concluídos</small>
          <h2 style="margin:4px 0 2px;font-size:24px;color:#000">${data.kpis.totalPedidos}</h2>
          <span class="muted" style="font-size:11px">Pedidos emitidos sob a tabela</span>
        </div>
        <div class="card" style="padding:12px 14px">
          <small class="muted" style="font-weight:700;text-transform:uppercase;font-size:10px;letter-spacing:0.5px">Faturamento Acumulado</small>
          <h2 style="margin:4px 0 2px;font-size:24px;color:var(--xv-orange)">${brl(data.kpis.totalFaturado)}</h2>
          <span class="muted" style="font-size:11px">Faturamento de clientes na tabela</span>
        </div>
      </div>
      <div id="ptdGroupCardContainer">
        ${renderPriceTableGroupCard(id, name, data, window.ptdActiveGroupKey)}
      </div>
      <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:10px;flex-wrap:wrap">
        <div>
          <h3 style="margin:0;font-size:16px;color:#000">Lista Geral de Clientes da Tabela (<span id="ptdCount">${data.clients.length}</span>)</h3>
          <p class="muted" style="margin:2px 0 0;font-size:12px">Clique em "Excluir" em qualquer cliente para removê-lo desta tabela.</p>
        </div>
        ${data.clients.length > 0 ? `<div style="min-width:240px"><input type="text" class="search" placeholder="🔍 Filtrar por nome, doc ou canal..." style="padding:8px 12px;font-size:12px" oninput="filterPriceTableClients(this.value)"></div>` : ''}
      </div>
      <div class="tablewrap" style="max-height:68vh;overflow:auto">
        <table class="table" id="ptdTable">
          <thead>
            <tr>
              <th>Cliente / Usuário</th>
              <th>Documento / Contato</th>
              <th>Grupo / Canal</th>
              <th>Histórico</th>
              <th style="text-align:right">Ação</th>
            </tr>
          </thead>
          <tbody>
            ${data.clients.map(c => `
              <tr data-client-row="${c.id}" data-search="${esc((c.razao_social + ' ' + (c.nome_fantasia || '') + ' ' + (c.cnpj_cpf || '') + ' ' + c.grupo_canal + ' ' + (c.web_usuario_nome || '') + ' ' + (c.web_usuario_email || '')).toLowerCase())}">
                <td>
                  <div style="font-weight:700;color:#000000">${esc(c.razao_social)}</div>
                  ${c.nome_fantasia ? `<div class="muted" style="font-size:11px">${esc(c.nome_fantasia)}</div>` : ''}
                  ${c.web_usuario_nome ? `<div style="font-size:11px;color:#60a5fa">👤 Usuário: ${esc(c.web_usuario_nome)} (${esc(c.web_usuario_email || '')})</div>` : ''}
                </td>
                <td>
                  <div><code>${esc(c.cnpj_cpf || '-')}</code></div>
                  <div class="muted" style="font-size:11px">${esc(c.telefone || c.cidade || '-')}</div>
                </td>
                <td>
                  <span class="badge" style="${c.canal_tipo === 'WEB' ? 'background:rgba(59,130,246,.18);color:#60a5fa;border:1px solid rgba(59,130,246,.3)' : c.canal_tipo === 'BALCAO' ? 'background:rgba(253,94,2,.18);color:#fb923c;border:1px solid rgba(253,94,2,.3)' : c.canal_tipo === 'VENDEDOR' ? 'background:rgba(34,197,94,.18);color:#4ade80;border:1px solid rgba(34,197,94,.3)' : 'background:#20304a;color:#cbd5e1'}">
                    ${esc(c.grupo_canal)}
                  </span>
                </td>
                <td>
                  <div>${c.total_pedidos} pedidos</div>
                  <div class="muted" style="font-size:11px">${brl(c.total_faturado)}</div>
                </td>
                <td style="text-align:right">
                  <button class="btn danger" style="padding:5px 12px;font-size:12px" title="Excluir este cliente da tabela" onclick="removeClientFromPriceTable('${id}','${c.id}','${esc(c.razao_social)}','${esc(name)}')">
                    Excluir
                  </button>
                </td>
              </tr>
            `).join('') || `
              <tr>
                <td colspan="5" style="text-align:center;padding:30px;color:#8496ab">
                  <div style="font-size:24px;margin-bottom:8px">👥</div>
                  <div style="font-weight:700;color:#cbd5e1">Nenhum cliente ou grupo vinculado a esta tabela</div>
                  <div style="font-size:12px;margin-top:4px">Você pode vincular clientes individualmente ou em massa na tela de Governança.</div>
                </td>
              </tr>
            `}
          </tbody>
        </table>
      </div>
    `;
  }

  body.innerHTML = `
    <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;padding:14px 18px;margin-bottom:14px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px">
      <div>
        <div style="font-size:18px;font-weight:800;color:#000;display:flex;align-items:center;gap:8px">
          <span>🏷️</span> ${esc(name)}
          <span class="badge ${data.table.ativo ? 'ok' : ''}">${data.table.ativo ? 'Ativa' : 'Inativa'}</span>
        </div>
        <div class="muted" style="font-size:12px;margin-top:4px">
          ${specialCount} produto(s) com preço especial · ${uneditedCount} produto(s) no preço base · Criada em ${new Date(data.table.created_at).toLocaleDateString('pt-BR')}
        </div>
      </div>
      <div class="actions">
        <button class="btn" onclick="priceTableItems('${id}','${esc(name)}')">🏷️ Configurar Preços</button>
        ${data.clients.length > 0 ? `<button class="btn danger" style="font-size:12px;padding:8px 12px" onclick="removeAllClientsFromPriceTable('${id}','${esc(name)}')">Desvincular Todos</button>` : ''}
        <button class="btn danger" style="font-size:12px;padding:8px 12px" onclick="deletePriceTable('${id}','${esc(name)}');closeModal();">🗑️ Excluir Tabela</button>
      </div>
    </div>

    <!-- Navegação de Abas Paralelas no Modal -->
    <div style="display:flex;gap:10px;border-bottom:2px solid #e2e8f0;margin-bottom:16px;padding-bottom:8px">
      <button id="ptdTabClientsBtn" type="button" class="btn" style="font-weight:750;background:${window.ptdActiveTab === 'clients' ? 'var(--xv-brand-navy,#061a4f)' : '#f1f5f9'};color:${window.ptdActiveTab === 'clients' ? '#ffffff' : '#475569'};border-radius:8px;padding:8px 16px" onclick="switchPriceTableDetailsTab('clients')">
        👥 Clientes & Grupos Vinculados (${data.clients.length})
      </button>
      <button id="ptdTabProductsBtn" type="button" class="btn" style="font-weight:750;background:${window.ptdActiveTab === 'products' ? 'var(--xv-brand-navy,#061a4f)' : '#f1f5f9'};color:${window.ptdActiveTab === 'products' ? '#ffffff' : '#475569'};border-radius:8px;padding:8px 16px" onclick="switchPriceTableDetailsTab('products')">
        🏷️ Produtos da Tabela (${allProds.length})
      </button>
    </div>

    ${contentHtml}
  `;
}
window.switchPriceTableDetailsTab = function (tab) {
  window.ptdActiveTab = tab;
  if (window.ptdCurrentData) {
    renderPriceTableDashboard(window.ptdCurrentTableId, window.ptdCurrentTableName, window.ptdCurrentData);
  }
};
window._ptdProductFilter = 'all';
window.setPriceTableProductFilter = function (filter) {
  window._ptdProductFilter = filter;
  ['All', 'Special', 'Normal'].forEach(f => {
    const b = document.getElementById('ptdFilterProd' + f);
    if (b) {
      if (f.toLowerCase() === filter) {
        b.style.background = '#eff6ff'; b.style.color = '#1d4ed8'; b.style.borderColor = '#2563eb';
      } else {
        b.style.background = ''; b.style.color = ''; b.style.borderColor = '';
      }
    }
  });
  window.filterPriceTableDashboardProducts(document.getElementById('ptdProductSearch')?.value || '');
};
window.filterPriceTableDashboardProducts = function (q) {
  const term = normSearch(q).trim();
  const filter = window._ptdProductFilter || 'all';
  const cards = document.querySelectorAll('#ptdProductsGrid .ptd-product-card');
  cards.forEach(card => {
    const isSpecial = card.dataset.special === '1';
    const matchSearch = !term || card.dataset.search.includes(term);
    let matchFilter = true;
    if (filter === 'special') matchFilter = isSpecial;
    if (filter === 'normal') matchFilter = !isSpecial;
    card.style.display = (matchSearch && matchFilter) ? 'flex' : 'none';
  });
};
window.togglePriceTableGroup = function (tableId, groupKey) {
  if (window.ptdActiveGroupKey === groupKey) {
    window.ptdActiveGroupKey = null;
  } else {
    window.ptdActiveGroupKey = groupKey;
  }
  if (window.ptdCurrentData) {
    renderPriceTableDashboard(tableId, window.ptdCurrentTableName, window.ptdCurrentData);
  }
};
window.selectPriceTableGroup = function (tableId, groupKey) {
  window.ptdActiveGroupKey = groupKey;
  if (window.ptdCurrentData) {
    renderPriceTableDashboard(tableId, window.ptdCurrentTableName, window.ptdCurrentData);
  }
};
window.removeGroupFromPriceTable = async function (tableId, groupKey, groupName, tableName) {
  if (!confirm(`Remover todos os vínculos do grupo "${groupName}" desta tabela de preço?\n\nOs clientes deste grupo voltarão ao preço base padrão.`)) return;
  try {
    await api(`/api/price-tables/${tableId}/groups/${groupKey}`, { method: 'DELETE' });
    toast(`Grupo "${groupName}" removido da tabela com sucesso`);
    Realtime.emit('clients_changed');
    Realtime.emit('prices_changed');
    const updated = await api('/api/price-tables/' + tableId + '/details');
    renderPriceTableDashboard(tableId, tableName, updated);
  } catch (err) {
    toast(err.message, true);
  }
};
window.filterPriceTableClients = function (q) {
  const term = (q || '').toLowerCase().trim();
  let visible = 0;
  document.querySelectorAll('#ptdTable tbody tr[data-search]').forEach(r => {
    const match = !term || r.dataset.search.includes(term);
    r.style.display = match ? '' : 'none';
    if (match) visible++;
  });
  const cEl = document.getElementById('ptdCount');
  if (cEl) cEl.textContent = visible;
};
window.removeClientFromPriceTable = async function (tableId, clientId, clientName, tableName) {
  if (!confirm(`Excluir o cliente "${clientName}" desta tabela de preço?\n\nEle deixará de usar esta tabela e voltará ao preço base padrão.`)) return;
  document.querySelectorAll(`tr[data-client-row="${clientId}"]`).forEach(row => {
    row.style.transition = 'all 0.25s ease';
    row.style.opacity = '0';
    row.style.transform = 'scale(0.95)';
    setTimeout(() => row.remove(), 250);
  });
  try {
    await api(`/api/price-tables/${tableId}/clients/${clientId}`, { method: 'DELETE' });
    toast(`Cliente "${clientName}" excluído da tabela com sucesso`);
    Realtime.emit('clients_changed');
    Realtime.emit('prices_changed');
    const updated = await api('/api/price-tables/' + tableId + '/details');
    renderPriceTableDashboard(tableId, tableName, updated);
  } catch (err) {
    toast(err.message, true);
    priceTableDetails(tableId, tableName);
  }
};
window.removeAllClientsFromPriceTable = async function (tableId, tableName) {
  if (!confirm(`Excluir TODOS os clientes e grupos vinculados à tabela "${tableName}"?\n\nTodos voltarão ao preço base padrão.`)) return;
  try {
    await api(`/api/price-tables/${tableId}/clients`, { method: 'DELETE' });
    toast(`Todos os clientes foram excluídos da tabela "${tableName}"`);
    Realtime.emit('clients_changed');
    Realtime.emit('prices_changed');
    const updated = await api('/api/price-tables/' + tableId + '/details');
    renderPriceTableDashboard(tableId, tableName, updated);
  } catch (err) {
    toast(err.message, true);
  }
};
window.priceTableDetails = priceTableDetails;
function newPriceTable() { modal('Nova tabela de preço', `<form id="priceForm"><div class="field"><label>Nome</label><input name="nome" required></div><button class="btn primary">Criar tabela</button></form>`); $('#priceForm').onsubmit = async e => { e.preventDefault(); try { await api('/api/price-tables', { method: 'POST', body: JSON.stringify({ nome: new FormData(e.currentTarget).get('nome'), itens: [] }) }); closeModal(); show('prices') } catch (x) { toast(x.message) } } }
async function sellers(v) {
  const [x, clRes, ordRes] = await Promise.all([
    api('/api/users'),
    api('/api/clients').catch(() => ({ items: [] })),
    api('/api/orders').catch(() => ({ items: [] }))
  ]);
  const vendedores = x.items.filter(u => u.role === 'seller' && u.ativo);
  const allClients = (clRes.items || []).filter(c => c.id !== 'CLIENTE-BALCAO');
  const allOrders = (ordRes.items || []).filter(o => !o.cancelled_at && o.status !== 'CANCELADO' && o.cliente_id !== 'CLIENTE-BALCAO');

  // Calcula resultados de vendas por vendedor (pedidos onde o vendedor é o operador ou dono da carteira do cliente)
  const clientSellerMap = new Map(allClients.map(c => [c.id, c.vendedor_id]));
  const sellerStatsMap = new Map();
  vendedores.forEach(u => {
    sellerStatsMap.set(u.id, { pedidos: 0, valor_total: 0, concluidos: 0, valor_concluido: 0 });
  });
  allOrders.forEach(o => {
    const sid = (sellerStatsMap.has(o.operador_id) ? o.operador_id : null) || clientSellerMap.get(o.cliente_id);
    if (sid && sellerStatsMap.has(sid)) {
      const st = sellerStatsMap.get(sid);
      const val = Number(o.total || 0);
      st.pedidos += 1;
      st.valor_total += val;
      if (o.status === 'CONCLUIDO') {
        st.concluidos += 1;
        st.valor_concluido += val;
      }
    }
  });

  window.renderSellersDashboard = function () {
    window._currentSellerDashboardId = null;
    window._currentSellerDashboardNome = null;
    let teamPedidos = 0, teamValor = 0, teamConcluido = 0;
    sellerStatsMap.forEach(st => {
      teamPedidos += st.pedidos;
      teamValor += st.valor_total;
      teamConcluido += st.valor_concluido;
    });
    v.innerHTML = `
      <div class="panel">
        <div class="panel-title">
          <div>
            <h3>Vendedores · Resultados de Vendas & Carteiras</h3>
            <p class="muted">Acompanhe o resultado das vendas, faturamento e carteira exclusiva de clientes de cada vendedor.</p>
          </div>
          <button class="btn primary" onclick="show('sellers')">↻ Atualizar</button>
        </div>
      </div>
      <div class="sellers-kpi-grid">
        <div class="card" style="border-top:4px solid #061a4f">
          <small class="muted">Vendedores Ativos</small>
          <h2 style="color:#061a4f;margin:8px 0 4px">${vendedores.length}</h2>
          <p class="muted" style="margin:4px 0 0">${allClients.filter(c => c.vendedor_id).length} cliente(s) em carteira</p>
        </div>
        <div class="card" style="border-top:4px solid #061a4f">
          <small class="muted">Total de Pedidos (Equipe)</small>
          <h2 style="color:#061a4f;margin:8px 0 4px">${teamPedidos}</h2>
          <p class="muted" style="margin:4px 0 0">Pedidos ativos emitidos pelos vendedores</p>
        </div>
        <div class="card" style="border-top:4px solid #fd5e02">
          <small class="muted">Resultado Total de Vendas</small>
          <h2 class="orange" style="margin:8px 0 4px">${brl(teamValor)}</h2>
          <p class="muted" style="margin:4px 0 0">Soma de todos os pedidos válidos da equipe</p>
        </div>
        <div class="card" style="border-top:4px solid #061a4f">
          <small class="muted">Faturamento Concluído</small>
          <h2 style="color:#061a4f;margin:8px 0 4px">${brl(teamConcluido)}</h2>
          <p class="muted" style="margin:4px 0 0">Pedidos entregues / concluídos</p>
        </div>
      </div>
      <div class="sellers-section-grid">
        ${vendedores.map(u => {
      const count = allClients.filter(c => c.vendedor_id === u.id).length;
      const st = sellerStatsMap.get(u.id) || { pedidos: 0, valor_total: 0, concluidos: 0, valor_concluido: 0 };
      return `<div class="card seller-dashboard-card" onclick="renderSellerDashboard('${u.id}','${esc(u.nome)}')">
            <div style="display:flex;flex-direction:column;gap:12px;min-width:0">
              <div class="seller-dashboard-card-head">
                <span class="seller-dashboard-avatar">👤</span>
                <div class="seller-dashboard-title-wrap">
                  <h3>${esc(u.nome)}</h3>
                  <p>${esc(u.email)}</p>
                </div>
              </div>
              <span class="seller-portfolio-badge-navy">👥 ${count} cliente(s) na carteira</span>
            </div>
            <div class="seller-metrics-row">
              <div class="seller-metric-box orange-box">
                <small>Total Vendido (${st.pedidos} ped.)</small>
                <strong style="color:#ea580c">${brl(st.valor_total)}</strong>
              </div>
              <div class="seller-metric-box navy-box">
                <small>Concluído (${st.concluidos} ped.)</small>
                <strong style="color:#061a4f">${brl(st.valor_concluido)}</strong>
              </div>
            </div>
            <div class="seller-card-action-link">Ver resultados & carteira →</div>
          </div>`;
    }).join('') || '<div class="empty-state">Nenhum vendedor ativo encontrado.</div>'}
      </div>`;
  };
  window.filterSellerPortfolioTable = function (q) {
    const sq = (q || '').toLowerCase().trim();
    let count = 0;
    document.querySelectorAll('#sellerPortfolioTable tbody tr[data-search]').forEach(tr => {
      const ok = !sq || tr.dataset.search.includes(sq);
      tr.style.display = ok ? '' : 'none';
      if (ok) count++;
    });
    const badge = document.getElementById('sellerPortfolioCountBadge');
    if (badge) badge.textContent = `${count} cliente(s)`;
  };
  window.renderSellerDashboard = async function (id, nome, filterYm) {
    window._currentSellerDashboardId = id;
    window._currentSellerDashboardNome = nome;
    if (filterYm !== undefined) window._currentSellerDashboardFilter = filterYm;
    else if (!window._currentSellerDashboardFilter) window._currentSellerDashboardFilter = '';
    v.innerHTML = '<div class="panel">Carregando painel de vendas e carteira do vendedor...</div>';
    try {
      let url = '/api/seller/dashboard/monthly?vendedor_id=' + encodeURIComponent(id);
      if (window._currentSellerDashboardFilter) {
        url += '&mes=' + encodeURIComponent(window._currentSellerDashboardFilter);
      }
      const [d, crmData, clData] = await Promise.all([
        api(url),
        api('/api/crm/dashboard?vendedor_id=' + encodeURIComponent(id)).catch(() => ({ summary: {}, items: [] })),
        api('/api/clients?vendedor_id=' + encodeURIComponent(id)).catch(() => ({ items: [] }))
      ]);
      const isAllTime = d.ano_mes === 'TODOS' || window._currentSellerDashboardFilter === 'TODOS';
      const ymParts = (!isAllTime && d.ano_mes ? d.ano_mes : new Date().toISOString().slice(0, 7)).split('-').map(Number);
      const curYear = ymParts[0] || new Date().getFullYear();
      const curMonth = ymParts[1] || (new Date().getMonth() + 1);

      const meses = [
        { v: 1, l: '01 - Janeiro' },
        { v: 2, l: '02 - Fevereiro' },
        { v: 3, l: '03 - Março' },
        { v: 4, l: '04 - Abril' },
        { v: 5, l: '05 - Maio' },
        { v: 6, l: '06 - Junho' },
        { v: 7, l: '07 - Julho' },
        { v: 8, l: '08 - Agosto' },
        { v: 9, l: '09 - Setembro' },
        { v: 10, l: '10 - Outubro' },
        { v: 11, l: '11 - Novembro' },
        { v: 12, l: '12 - Dezembro' }
      ];
      const anos = [2024, 2025, 2026, 2027, 2028, 2029, 2030];

      const portfolioClients = (clData.items || []).filter(c => c.id !== 'CLIENTE-BALCAO' && c.vendedor_id === id);
      const crmMap = new Map(((crmData.items || []).filter(c => c.id !== 'CLIENTE-BALCAO' && c.vendedor_id === id)).map(c => [c.id, c]));
      const crmSum = crmData.summary || {};
      const sellerOrders = d.pedidos_lista || [];

      v.innerHTML = `
        <div class="panel">
          <div class="panel-title" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px">
            <div style="display:flex;align-items:center;gap:12px">
              <button class="btn" onclick="renderSellersDashboard()">← Voltar</button>
              <div>
                <h3 style="margin:0">${esc(nome)} · Resultados de Vendas & Carteira</h3>
                <p class="muted" style="margin-top:4px">${esc(d.mes || 'Período selecionado')} · ${portfolioClients.length} cliente(s) vinculado(s) a este vendedor</p>
              </div>
            </div>
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
              <span style="font-size:13px;font-weight:700;color:var(--text)">📅 Período:</span>
              <select id="sellerFilterMonth" class="search" style="padding:7px 10px;font-size:13px;border-radius:8px;background:#fff;color:#000;border:1px solid #cbd5e1" onchange="renderSellerDashboard(window._currentSellerDashboardId, window._currentSellerDashboardNome, $('#sellerFilterYear').value+'-'+String(this.value).padStart(2,'0'))">${meses.map(m => `<option value="${m.v}" ${!isAllTime && m.v === curMonth ? 'selected' : ''}>${m.l}</option>`).join('')}</select>
              <select id="sellerFilterYear" class="search" style="padding:7px 10px;font-size:13px;border-radius:8px;background:#fff;color:#000;border:1px solid #cbd5e1" onchange="renderSellerDashboard(window._currentSellerDashboardId, window._currentSellerDashboardNome, this.value+'-'+String($('#sellerFilterMonth').value).padStart(2,'0'))">${anos.map(y => `<option value="${y}" ${!isAllTime && y === curYear ? 'selected' : ''}>${y}</option>`).join('')}</select>
              <button class="btn ${!isAllTime && !window._currentSellerDashboardFilter ? 'primary' : ''}" style="padding:7px 12px;font-size:13px" onclick="renderSellerDashboard(window._currentSellerDashboardId, window._currentSellerDashboardNome, '')">Último Mês Ativo</button>
              <button class="btn ${isAllTime ? 'primary' : ''}" style="padding:7px 12px;font-size:13px" onclick="renderSellerDashboard(window._currentSellerDashboardId, window._currentSellerDashboardNome, 'TODOS')">📊 Todo o Período</button>
              <button class="btn" onclick="renderSellerDashboard(window._currentSellerDashboardId, window._currentSellerDashboardNome, window._currentSellerDashboardFilter)">↻ Atualizar</button>
            </div>
          </div>
        </div>
        <div class="sellers-kpi-grid">
          <div class="card" style="border-top:4px solid #061a4f">
            <small class="muted">Pedidos no Período (${esc(d.mes)})</small>
            <h2 style="color:#061a4f;margin:8px 0 4px">${Number(d.pedidos || 0)}</h2>
            <p class="muted" style="font-size:13px;margin:4px 0 0">Concluídos no período: <strong>${Number(d.pedidos_concluidos || 0)}</strong></p>
          </div>
          <div class="card" style="border-top:4px solid #fd5e02">
            <small class="muted">Resultado das Vendas (${esc(d.mes)})</small>
            <h2 class="orange" style="margin:8px 0 4px">${brl(d.valor_total || 0)}</h2>
            <p class="muted" style="font-size:13px;margin:4px 0 0">Concluído no período: <strong>${brl(d.valor_concluido || 0)}</strong></p>
          </div>
          <div class="card" style="border-top:4px solid #061a4f">
            <small class="muted">Resultado Acumulado Geral</small>
            <h2 style="color:#061a4f;margin:8px 0 4px">${brl(d.valor_total_geral || 0)}</h2>
            <p class="muted" style="font-size:13px;margin:4px 0 0">${Number(d.pedidos_geral || 0)} pedido(s) no histórico · ${brl(d.valor_concluido_geral || 0)} concluído(s)</p>
          </div>
          <div class="card" style="border-top:4px solid #061a4f">
            <small class="muted">Carteira de Clientes</small>
            <h2 style="color:#061a4f;margin:8px 0 4px">${portfolioClients.length}</h2>
            <p class="muted" style="font-size:13px;margin:4px 0 0">${crmSum.taxa_saude_carteira || 0}% ativos · Ticket médio: ${brl(crmSum.ticket_medio || 0)}</p>
          </div>
        </div>
        <div class="panel" style="margin-top:16px">
          <div class="panel-title" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px;margin-bottom:12px">
            <div>
              <h3 style="margin:0">📦 Resultado de Vendas — Pedidos de ${esc(nome)} (${sellerOrders.length})</h3>
              <p class="muted" style="margin:4px 0 0;font-size:12px">Pedidos emitidos pelo vendedor ou para clientes da sua carteira em ${esc(d.mes)}.</p>
            </div>
          </div>
          <div class="tablewrap">
            <table class="table">
              <thead>
                <tr>
                  <th>Nº Pedido</th>
                  <th>Data</th>
                  <th>Cliente</th>
                  <th>Localização da Venda</th>
                  <th>Pagamento</th>
                  <th>Status</th>
                  <th style="text-align:right">Valor Total</th>
                </tr>
              </thead>
              <tbody>
                ${sellerOrders.map(o => {
        const hasGeo = (o.origem_lat != null && o.origem_lng != null);
        const latNum = Number(o.origem_lat);
        const lngNum = Number(o.origem_lng);
        const mapLink = hasGeo ? `https://www.google.com/maps?q=${latNum},${lngNum}` : '';
        return `
                  <tr>
                    <td><strong>${esc(o.numero)}</strong></td>
                    <td>${o.created_at ? formatBrasiliaDateTime(o.created_at) : '-'}</td>
                    <td><strong>${esc(o.nome_fantasia || o.razao_social || '-')}</strong>${o.bairro ? `<br><small class="muted">${esc(o.bairro)}</small>` : ''}</td>
                    <td>
                      ${hasGeo ? `
                        <a href="${mapLink}" target="_blank" rel="noopener noreferrer" class="btn" style="padding:4px 9px; font-size:11px; font-weight:800; background:#f0fdf4; color:#15803d; border:1px solid #bbf7d0; text-decoration:none; display:inline-flex; align-items:center; gap:5px; border-radius:6px" title="GPS: ${latNum}, ${lngNum}">
                          📍 Ver no Mapa
                        </a>
                        <div style="font-size:10px; color:var(--muted); margin-top:2px;">${latNum.toFixed(4)}, ${lngNum.toFixed(4)}</div>
                      ` : `
                        <span class="muted" style="font-size:11px; font-style:italic">Sem GPS</span>
                      `}
                    </td>
                    <td>${esc(o.forma_pagamento || '-')}</td>
                    <td><span class="badge">${esc(o.status)}</span></td>
                    <td style="text-align:right"><strong>${brl(o.total || 0)}</strong></td>
                  </tr>
                `}).join('') || '<tr><td colspan="7" class="empty-state">Nenhum pedido encontrado neste período para este vendedor.</td></tr>'}
              </tbody>
            </table>
          </div>
        </div>
        <div class="panel" style="margin-top:16px">
          <div class="panel-title" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px;margin-bottom:12px">
            <div>
              <h3 style="margin:0">👥 Carteira Exclusiva de Clientes — ${esc(nome)} (<span id="sellerPortfolioCountBadge">${portfolioClients.length} cliente(s)</span>)</h3>
              <p class="muted" style="margin:4px 0 0;font-size:12px">Apenas clientes vinculados diretamente a este vendedor aparecem em sua carteira.</p>
            </div>
            <div class="actions" style="display:flex;gap:8px;flex-wrap:wrap">
              <input type="text" class="search" style="min-width:240px;padding:7px 12px;font-size:13px" placeholder="🔍 Filtrar cliente na carteira..." oninput="filterSellerPortfolioTable(this.value)">
              <button class="btn" onclick="window._selectedClientSellerFilter='${id}';show('clients')">📊 Ver no CRM Completo</button>
              <button class="btn primary" onclick="newClient('${id}')">+ Novo Cliente na Carteira</button>
            </div>
          </div>
          <div class="tablewrap">
            <table class="table" id="sellerPortfolioTable">
              <thead>
                <tr>
                  <th>Cliente / Razão Social</th>
                  <th>CNPJ/CPF</th>
                  <th>Telefone</th>
                  <th>Bairro / Cidade</th>
                  <th>Status RFM</th>
                  <th>Faturamento & Última Compra</th>
                  <th style="text-align:right">Ações</th>
                </tr>
              </thead>
              <tbody>
                ${portfolioClients.map(c => {
          const crmItem = crmMap.get(c.id) || {};
          const rfm = crmItem.status_rfm || 'NOVO';
          let rfmLabel = '🆕 Novo';
          let rfmClass = 'crm-badge-novo';
          if (rfm === 'VIP') { rfmLabel = '⭐ VIP'; rfmClass = 'crm-badge-vip'; }
          else if (rfm === 'ATIVO') { rfmLabel = '🟢 Ativo'; rfmClass = 'crm-badge-ativo'; }
          else if (rfm === 'EM_RISCO') { rfmLabel = '⚠️ Em Risco'; rfmClass = 'crm-badge-risco'; }
          else if (rfm === 'INATIVO') { rfmLabel = '🔴 Inativo'; rfmClass = 'crm-badge-inativo'; }
          const searchStr = ((c.razao_social || '') + ' ' + (c.nome_fantasia || '') + ' ' + (c.cnpj_cpf || '') + ' ' + (c.telefone || '') + ' ' + (c.bairro || '') + ' ' + (c.cidade || '')).toLowerCase();
          return `
                    <tr data-search="${esc(searchStr)}">
                      <td>
                        <button class="btn" onclick="clientProfile('${c.id}')"><b>${esc(c.razao_social || c.nome_fantasia)}</b></button>
                      </td>
                      <td>${esc(c.cnpj_cpf || '-')}</td>
                      <td>${esc(c.telefone || '-')}</td>
                      <td>${esc([c.bairro, c.cidade].filter(Boolean).join(' · ') || '-')}</td>
                      <td><span class="crm-badge-rfm ${rfmClass}">${rfmLabel}</span></td>
                      <td>
                        <strong>${brl(crmItem.faturamento_total || 0)}</strong>
                        <div class="muted" style="font-size:11px">${c.ultima_compra ? 'Última: ' + new Date(c.ultima_compra).toLocaleDateString('pt-BR') : 'Sem compras'}</div>
                      </td>
                      <td style="text-align:right">
                        <button class="btn" onclick="crmInteractionsModal('${c.id}', parseJsonArg('${jsonArg(c.razao_social || c.nome_fantasia)}'))">📝 CRM</button>
                        <button class="btn" onclick="editClient(parseJsonArg('${jsonArg(c)}'))">Editar</button>
                      </td>
                    </tr>
                  `;
        }).join('') || '<tr><td colspan="7" class="empty-state">Nenhum cliente vinculado à carteira deste vendedor.</td></tr>'}
              </tbody>
            </table>
          </div>
        </div>
      `;
    } catch (e) {
      v.innerHTML = `<div class="panel"><div class="panel-title"><div style="display:flex;align-items:center;gap:12px"><button class="btn" onclick="renderSellersDashboard()">← Voltar</button><div><h3 style="margin:0">Erro</h3></div></div></div><div class="empty-state" style="margin-top:14px">Erro ao carregar dados: ${esc(e.message)}</div></div>`;
    }
  };
  renderSellersDashboard();
}
async function users(v, subTab) { const [x, links] = await Promise.all([api('/api/users'), api('/api/admin/access-links')]); window.accessLinks = links.links; const labels = ROLE_LABELS; window.renderUsersDashboard = function () { window._currentUsersSubTab = null; v.innerHTML = `<div class="panel"><div class="panel-title"><div><h3>Usuários</h3><p class="muted">Gerencie os acessos do ERP e Loja Online.</p></div></div><div class="grid"><div class="card" style="cursor:pointer" onclick="renderUsersList('internos')"><h3>Usuários Internos</h3><p class="muted">Administradores, Vendedores, Caixas e Motoristas</p></div><div class="card" style="cursor:pointer" onclick="renderUsersList('web')"><h3>Usuários Web</h3><p class="muted">Clientes da Loja Online</p></div></div></div>` }; window.renderUsersList = function (tipo) { window._currentUsersSubTab = tipo; const isInternal = tipo === 'internos'; const filtered = x.items.filter(u => isInternal ? u.role !== 'web_client' : u.role === 'web_client'); v.innerHTML = `<div class="panel"><div class="panel-title"><div style="display:flex;align-items:center;gap:12px"><button class="btn" onclick="renderUsersDashboard()">← Voltar</button><div><h3 style="margin:0">${isInternal ? 'Usuários Internos' : 'Usuários Web'}</h3></div></div><button class="btn primary" onclick="newUser()">+ Usuário</button></div></div>${isInternal ? `<div class="panel" style="margin-top:14px"><div class="panel-title"><div><h3>Links de acesso interno</h3><p class="muted">Os links abaixo já apontam para este ERP no endereço atual. Clique para copiar e envie ao usuário.</p></div><span class="badge">${esc(links.base_url)}</span></div><div class="access-links-grid">${Object.entries(links.links).filter(([role]) => role !== 'web_client').map(([role, url]) => `<div class="access-link-card"><strong>${labels[role] || role}</strong><code>${esc(url)}</code><button class="btn" onclick="copyAccessLink('${role}')">⧉ Copiar URL</button></div>`).join('')}</div></div>` : `<div class="panel" style="margin-top:14px"><div class="panel-title"><div><h3>Link da Loja Online</h3><p class="muted">Envie este link para os clientes acessarem a loja e se cadastrarem.</p></div><span class="badge">${esc(links.base_url)}</span></div><div class="access-links-grid">${Object.entries(links.links).filter(([role]) => role === 'web_client').map(([role, url]) => `<div class="access-link-card"><strong>${labels[role] || role}</strong><code>${esc(url)}</code><button class="btn" onclick="copyAccessLink('${role}')">⧉ Copiar URL</button></div>`).join('')}</div></div>`}<div class="tablewrap" style="margin-top:14px"><table class="table"><thead><tr><th>Nome</th><th>Email</th><th>Perfil</th><th>Ativo</th><th>Ações</th></tr></thead><tbody>${filtered.map(u => `<tr><td>${esc(u.nome)}</td><td>${esc(u.email)}</td><td>${esc(labels[u.role] || u.role)}</td><td>${u.ativo ? 'Sim' : 'Não'}</td><td class="actions"><button class="btn" onclick="editUser(parseJsonArg('${jsonArg(u)}'))">Editar</button>${u.id !== me?.id ? `<button class="btn danger" onclick="deleteUser('${u.id}',parseJsonArg('${jsonArg(u.nome)}'))">Excluir</button>` : '<span class="muted">Sessão atual</span>'}</td></tr>`).join('') || '<tr><td colspan="5" class="empty-state">Nenhum usuário encontrado.</td></tr>'}</tbody></table></div>` }; const targetTab = subTab !== undefined ? subTab : window._currentUsersSubTab; if (targetTab) window.renderUsersList(targetTab); else renderUsersDashboard() }
function copyAccessLink(role) { const url = window.accessLinks?.[role]; if (!url) return toast('URL não encontrada'); navigator.clipboard?.writeText(url).then(() => toast('URL copiada')).catch(() => { prompt('Copie esta URL:', url) }) }
function newUser() { modal('Novo usuário', `<form id="userForm" class="form"><div class="field"><label>Nome</label><input name="nome" required></div><div class="field"><label>Email</label><input name="email" required></div><div class="field"><label>Senha</label><input name="password" value="ChangeMe123!" required></div><div class="field"><label>Função / Perfil</label><select name="role" required><option value="seller">Vendedor</option><option value="cashier">Caixa</option><option value="driver">Motorista</option><option value="web_client">Loja Online</option><option value="admin">Administrador</option></select></div><button class="btn primary">Criar usuário</button></form>`); $('#userForm').onsubmit = async e => { e.preventDefault(); try { await api('/api/users', { method: 'POST', body: JSON.stringify(Object.fromEntries(new FormData(e.currentTarget))) }); closeModal(); show('users') } catch (x) { toast(x.message) } } }
function editUser(u) { modal('Editar usuário', `<form id="userEditForm" class="form"><div class="field"><label>Nome</label><input name="nome" required value="${esc(u.nome)}"></div><div class="field"><label>Email</label><input name="email" type="email" required value="${esc(u.email)}"></div><div class="field"><label>Nova senha (opcional)</label><div style="display:flex;gap:6px"><input name="password" type="password" placeholder="Deixe vazio para manter" style="flex:1"><button type="button" class="btn" tabindex="-1" onclick="const x=this.previousElementSibling; x.type=x.type==='password'?'text':'password'">👁</button></div></div><div class="field"><label>Função / Perfil</label><select name="role">${[['seller', 'Vendedor'], ['cashier', 'Caixa'], ['driver', 'Motorista'], ['web_client', 'Loja Online'], ['admin', 'Administrador']].map(([v, l]) => `<option value="${v}" ${u.role === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div><div class="field"><label>Ativo</label><select name="ativo"><option value="1" ${u.ativo ? 'selected' : ''}>Sim</option><option value="0" ${!u.ativo ? 'selected' : ''}>Não</option></select></div><div class="actions"><button type="button" class="btn" onclick="closeModal()">Cancelar</button><button class="btn primary">Salvar</button></div></form>`); $('#userEditForm').onsubmit = async e => { e.preventDefault(); const b = Object.fromEntries(new FormData(e.currentTarget)); b.ativo = b.ativo === '1'; if (!b.password) delete b.password; try { await api('/api/users/' + u.id, { method: 'PUT', body: JSON.stringify(b) }); closeModal(); toast('Usuário atualizado'); show('users') } catch (x) { toast(x.message) } } }
async function deleteUser(id, nome) { if (id === me?.id) return toast('Não é possível excluir o próprio usuário.'); if (!confirm(`Excluir o usuário "${nome}"?\\n\\nO acesso será removido. Histórico operacional será preservado sem o vínculo com este usuário.`)) return; try { await api('/api/users/' + id, { method: 'DELETE' }); toast('Usuário excluído'); show('users') } catch (e) { toast(e.message) } }
async function logistics(v) {
  const [r, o, drivers, sett, ret] = await Promise.all([
    api('/api/logistics/routes'),
    api('/api/logistics/grouped-orders'),
    api('/api/users'),
    api('/api/settings'),
    api('/api/logistics/returned-orders').catch(() => ({ items: [] }))
  ]);
  const sMap = Object.fromEntries((sett.items || []).map(x => [x.chave, x.valor]));
  const depotLat = sMap['deposito_latitude'] || sMap['depot.latitude'] || '';
  const depotLng = sMap['deposito_longitude'] || sMap['depot.longitude'] || '';
  const ds = drivers.items.filter(x => x.role === 'driver'), sellers = drivers.items.filter(x => x.role === 'seller');
  const groups = (o.grupos || []).map(g => ({ ...g, subgrupos: (g.subgrupos || []).map(sg => ({ ...sg, pedidos: (sg.pedidos || []).filter(p => !p.cancelled_at && p.status !== 'CANCELADO') })).filter(sg => sg.pedidos.length > 0) }));
  window._logisticsGroups = groups;
  window._logisticsSellers = sellers;
  const returnedOrders = (ret?.items || []).filter(p => !p.cancelled_at && p.status !== 'CANCELADO' && p.pedido_status !== 'CANCELADO');
  window._returnedOrders = returnedOrders;

  window.renderLogisticsModality = function (grupoKey, vendedorFiltro = '') {
    let g;
    if (grupoKey === 'TODOS') {
      const subgruposMap = new Map();
      for (const grp of window._logisticsGroups) {
        for (const sg of grp.subgrupos) {
          if (!subgruposMap.has(sg.bairro)) subgruposMap.set(sg.bairro, { bairro: sg.bairro, pedidos: [] });
          subgruposMap.get(sg.bairro).pedidos.push(...sg.pedidos);
        }
      }
      g = {
        grupo: 'TODOS',
        titulo: 'Todos os pedidos',
        subgrupos: Array.from(subgruposMap.values()).sort((a, b) => a.bairro.localeCompare(b.bairro))
      };
    } else {
      g = window._logisticsGroups.find(x => x.grupo === grupoKey);
    }
    if (!g) return '<div class="empty-state">Nenhum pedido elegível neste grupo.</div>';
    let html = `<div class="panel-title"><div style="display:flex;align-items:center;gap:12px"><button class="btn" onclick="document.getElementById('logisticsModalityDashboard').style.display='none';const mw=document.getElementById('logisticsMainWrapper');if(mw)mw.style.display='block';if(document.getElementById('logisticsMain'))document.getElementById('logisticsMain').style.display='block';const t=document.getElementById('title');if(t)t.textContent='Logística';window.scrollTo({top:0,behavior:'smooth'})">← Voltar para separação</button><div><h3 style="margin:0">${esc(g.titulo)}</h3><p class="muted" style="margin-top:4px">${g.grupo === 'BALCAO' ? 'Somente pedidos do balcão marcados para entrega.' : 'Pedidos subdivididos por bairro.'}</p></div></div></div>`;

    if (grupoKey === 'VENDEDOR' || grupoKey === 'BALCAO') {
      const ops = new Set();
      for (const sg of g.subgrupos) {
        for (const p of sg.pedidos) if (p.operador_nome) ops.add(p.operador_nome);
      }
      const opsArr = Array.from(ops).sort();
      html += `<div class="orders-filters" style="margin-top:14px;margin-bottom:14px"><select id="logisticsSellerFilter" class="field-input search" style="width:auto" onchange="renderModalityDashboard('${grupoKey}', this.value)"><option value="">Todos os usuários</option>${opsArr.map(nome => `<option value="${esc(nome)}" ${vendedorFiltro === nome ? 'selected' : ''}>${esc(nome)}</option>`).join('')}</select></div>`;
    }

    let hasSubgrupos = false;
    let sgHtml = g.subgrupos.map(sg => {
      let filteredPedidos = sg.pedidos;
      if ((grupoKey === 'VENDEDOR' || grupoKey === 'BALCAO') && vendedorFiltro) {
        filteredPedidos = sg.pedidos.filter(p => p.operador_nome === vendedorFiltro);
      }
      if (!filteredPedidos.length) return '';
      hasSubgrupos = true;
      const totalP = filteredPedidos.length;
      const totalV = filteredPedidos.reduce((acc, p) => acc + Number(p.total || 0), 0);
      return `<div class="card logistics-neighborhood"><div class="panel-title"><strong style="color:#ef4444">${esc(sg.bairro)}</strong><span class="badge" style="margin-right:auto; margin-left:10px">${totalP} pedidos · ${brl(totalV)}</span><label style="cursor:pointer;font-size:12px;display:flex;align-items:center;gap:5px"><input type="checkbox" onchange="const cb=this.closest('.logistics-neighborhood').querySelectorAll('.routeOrder'); cb.forEach(c => c.checked = this.checked)"> Selecionar todos</label></div><div class="actions">${filteredPedidos.map(p => `<label class="card logistics-order"><input type="checkbox" class="load-order routeOrder" value="${p.id}"> <span><strong>${esc(p.numero)}</strong> · ${esc(p.nome_fantasia || p.razao_social)}<br><strong style="color:#ef4444;font-size:12px">📍 ${esc(p.bairro || sg.bairro)}</strong> · <small style="color:#dc2626;font-weight:750">Operador: ${esc(p.operador_nome || 'N/A')}</small>${grupoKey === 'TODOS' ? ` · <small class="muted">Origem: ${esc(p.origem)}</small>` : ''}</span></label>`).join('')}</div></div>`;
    }).join('');

    if (!hasSubgrupos) sgHtml = '<div class="empty-state">Nenhum pedido para este filtro.</div>';
    html += sgHtml;
    return html;
  };

  window.renderModalityDashboard = function (grupoKey = 'TODOS', vendedorFiltro = '') {
    openDeliveryRoutesDashboard('expedicao', grupoKey, vendedorFiltro);
  };

  window.openReturnedOrdersDashboard = function () {
    const mw = document.getElementById('logisticsMainWrapper');
    if (mw) mw.style.display = 'none';
    if (document.getElementById('logisticsMain')) document.getElementById('logisticsMain').style.display = 'none';
    if (document.getElementById('logisticsModalityDashboard')) document.getElementById('logisticsModalityDashboard').style.display = 'none';
    if (document.getElementById('logisticsDashboard')) document.getElementById('logisticsDashboard').style.display = 'none';
    if (document.getElementById('sellerRoutesDashboard')) document.getElementById('sellerRoutesDashboard').style.display = 'none';
    if (document.getElementById('deliveryRoutesDashboard')) document.getElementById('deliveryRoutesDashboard').style.display = 'none';
    const retDb = document.getElementById('returnedOrdersDashboard');
    if (retDb) {
      retDb.style.display = 'block';
      const t = document.getElementById('title');
      if (t) t.textContent = 'Logística · Pedidos Retornados';
      renderReturnedOrdersDashboardContent();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  window.closeReturnedOrdersDashboard = function () {
    const retDb = document.getElementById('returnedOrdersDashboard');
    if (retDb) retDb.style.display = 'none';
    const mw = document.getElementById('logisticsMainWrapper');
    if (mw) mw.style.display = 'block';
    if (document.getElementById('logisticsMain')) document.getElementById('logisticsMain').style.display = 'block';
    const t = document.getElementById('title');
    if (t) t.textContent = 'Logística';
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  window.refreshReturnedOrders = async function () {
    try {
      const data = await api('/api/logistics/returned-orders');
      window._returnedOrders = (data.items || []).filter(p => !p.cancelled_at && p.status !== 'CANCELADO' && p.pedido_status !== 'CANCELADO');
      const badgeCount = document.getElementById('returnedOrdersCountBadge');
      if (badgeCount) {
        badgeCount.textContent = window._returnedOrders.length;
        badgeCount.style.background = window._returnedOrders.length ? '#ef4444' : 'var(--border)';
      }
      const gridBadge = document.getElementById('returnedOrdersGridBadge');
      if (gridBadge) {
        gridBadge.textContent = window._returnedOrders.length;
        gridBadge.style.background = window._returnedOrders.length ? '#ef4444' : '#64748b';
      }
      if (document.getElementById('returnedOrdersDashboard')?.style.display === 'block') {
        renderReturnedOrdersDashboardContent();
      }
    } catch (e) { console.warn('Erro ao atualizar pedidos retornados:', e) }
  };

  window.renderReturnedOrdersDashboardContent = function () {
    const list = window._returnedOrders || [];
    const totalRet = list.length;
    const valTotal = list.reduce((acc, x) => acc + Number(x.total || x.pedido_total || 0), 0);
    const prontosNovaRota = list.filter(x => (x.status || x.pedido_status) === 'SEPARACAO').length;
    const motivoCounts = {};
    list.forEach(x => {
      if (x.motivo) motivoCounts[x.motivo] = (motivoCounts[x.motivo] || 0) + 1;
    });
    let principalMotivo = '-';
    let maxCount = 0;
    for (const [mot, count] of Object.entries(motivoCounts)) {
      if (count > maxCount) {
        maxCount = count;
        principalMotivo = mot;
      }
    }

    const container = document.getElementById('returnedOrdersDashboardContainer');
    if (!container) return;

    container.innerHTML = `
      <div class="panel-title" style="margin-bottom:18px">
        <div style="display:flex;align-items:center;gap:12px">
          <button class="btn" onclick="closeReturnedOrdersDashboard()">← Voltar para separação</button>
          <div>
            <h3 style="margin:0">↩ Painel de Pedidos que Retornaram</h3>
            <p class="muted" style="margin-top:4px">Ocorrências de entregas não concluídas, motivos de retorno e reincorporação automática à fila de separação.</p>
          </div>
        </div>
        <button class="btn primary" onclick="refreshReturnedOrders()">↻ Atualizar</button>
      </div>

      <div class="grid" style="margin-bottom:18px">
        <div class="card kpi" style="border-left:4px solid #ef4444">
          <small class="muted">Total de Retornos</small>
          <h2 style="color:#ef4444;margin:6px 0 0">${totalRet}</h2>
          <small class="muted">${totalRet === 1 ? '1 retorno registrado' : totalRet + ' retornos registrados'}</small>
        </div>
        <div class="card kpi" style="border-left:4px solid #f59e0b">
          <small class="muted">Valor dos Pedidos Retornados</small>
          <h2 class="orange" style="margin:6px 0 0">${brl(valTotal)}</h2>
          <small class="muted">Estoque e produtos preservados</small>
        </div>
        <div class="card kpi" style="border-left:4px solid #10b981">
          <small class="muted">Prontos p/ Nova Rota</small>
          <h2 style="color:#10b981;margin:6px 0 0">${prontosNovaRota}</h2>
          <small class="muted">Em fila de separação p/ novo carregamento</small>
        </div>
        <div class="card kpi" style="border-left:4px solid #6366f1">
          <small class="muted">Principal Motivo</small>
          <h3 style="margin:6px 0 0;font-size:15px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis" title="${esc(principalMotivo)}">${esc(principalMotivo)}</h3>
          <small class="muted">${maxCount > 0 ? `${maxCount} ocorrência(s)` : 'Sem ocorrências'}</small>
        </div>
      </div>

      <div class="panel" style="margin-bottom:14px;padding:14px">
        <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
          <input id="retFilterSearch" class="field-input search" style="flex:1;min-width:240px;margin:0" placeholder="🔍 Buscar por número, cliente, motorista ou motivo..." oninput="renderReturnedOrdersTable()">
          <select id="retFilterReason" class="field-input search" style="width:auto;min-width:220px;margin:0" onchange="renderReturnedOrdersTable()">
            <option value="">Todos os motivos</option>
            <option value="Cliente não se encontra no local">Cliente não se encontra no local</option>
            <option value="Cliente se recusou a receber o pedido">Cliente se recusou a receber o pedido</option>
            <option value="Pedido incorreto / Divergência de itens">Pedido incorreto / Divergência de itens</option>
            <option value="Problemas mecânicos com o veículo">Problemas mecânicos com o veículo</option>
            <option value="Imprevisto com a equipe de entrega">Imprevisto com a equipe de entrega</option>
            <option value="Outros motivos">Outros motivos</option>
          </select>
          <select id="retFilterStatus" class="field-input search" style="width:auto;min-width:180px;margin:0" onchange="renderReturnedOrdersTable()">
            <option value="">Todas as situações</option>
            <option value="SEPARACAO">Liberado p/ Nova Rota</option>
            <option value="ROTA">Em Nova Rota</option>
            <option value="CONCLUIDO">Concluído</option>
          </select>
        </div>
      </div>

      <div class="tablewrap">
        <table class="table">
          <thead>
            <tr>
              <th style="min-width:110px">Pedido</th>
              <th style="min-width:140px">Data / Horário</th>
              <th style="min-width:180px">Cliente</th>
              <th style="min-width:160px">Motorista</th>
              <th style="min-width:180px">Motivo do Retorno</th>
              <th style="min-width:280px">Observação do Motorista</th>
              <th style="min-width:100px">Total</th>
              <th style="min-width:160px">Situação / Destino</th>
            </tr>
          </thead>
          <tbody id="returnedOrdersTableBody"></tbody>
        </table>
      </div>
    `;

    renderReturnedOrdersTable();
  };

  window.renderReturnedOrdersTable = function () {
    const tbody = document.getElementById('returnedOrdersTableBody');
    if (!tbody) return;
    const q = (document.getElementById('retFilterSearch')?.value || '').trim().toLowerCase();
    const reasonFilter = document.getElementById('retFilterReason')?.value || '';
    const statusFilter = document.getElementById('retFilterStatus')?.value || '';

    const list = (window._returnedOrders || []).filter(item => {
      const st = item.status || item.pedido_status || '';
      if (statusFilter && st !== statusFilter) return false;
      if (reasonFilter && item.motivo !== reasonFilter) return false;
      if (q) {
        const text = [
          item.pedido_numero,
          item.nome_fantasia,
          item.razao_social,
          item.cliente_fantasia,
          item.cliente_nome,
          item.motorista_nome,
          item.motivo,
          item.descricao,
          item.bairro,
          item.cliente_bairro
        ].filter(Boolean).join(' ').toLowerCase();
        if (!text.includes(q)) return false;
      }
      return true;
    });

    if (!list.length) {
      tbody.innerHTML = `<tr><td colspan="8" class="empty-state" style="padding:32px;text-align:center"><div style="font-size:32px;margin-bottom:8px">🚚✨</div><strong>Nenhum pedido retornado encontrado</strong><p class="muted" style="margin-top:4px;font-size:13px">Nenhuma ocorrência encontrada para os filtros selecionados.</p></td></tr>`;
      return;
    }

    tbody.innerHTML = list.map(x => {
      const curStatus = x.status || x.pedido_status;
      const clientName = x.nome_fantasia || x.razao_social || x.cliente_fantasia || x.cliente_nome || 'Cliente não identificado';
      const bairro = x.bairro || x.cliente_bairro || '';
      const phone = x.telefone || x.cliente_telefone || '';
      const orderTotal = Number(x.total != null ? x.total : x.pedido_total || 0);
      const isLiberado = curStatus === 'SEPARACAO';
      const dateStr = x.created_at ? formatBrasiliaDateTime(x.created_at) : '-';

      return `<tr>
        <td style="white-space:nowrap">
          <strong>${esc(x.pedido_numero)}</strong>
          <br>
          ${isLiberado
          ? `<span class="badge" style="background:#10b98120;color:#10b981;border:1px solid #10b98150;font-size:10px;padding:2px 5px">✓ Em Separação</span>`
          : `<span class="badge" style="font-size:10px;padding:2px 5px">${esc(curStatus)}</span>`}
        </td>
        <td style="font-size:13px;white-space:nowrap">${dateStr}</td>
        <td style="white-space:normal;min-width:180px;max-width:260px;word-break:break-word">
          <strong>${esc(clientName)}</strong>
          ${bairro ? `<br><strong style="color:#ef4444;font-size:12px">📍 ${esc(bairro)}</strong>` : ''}
          ${phone ? `<br><small class="muted">📞 ${esc(phone)}</small>` : ''}
        </td>
        <td style="white-space:normal;min-width:160px;max-width:220px;word-break:break-word">
          <span>👤 ${esc(x.motorista_nome || 'Não informado')}</span>
          ${x.rota_data ? `<br><small class="muted">Rota: ${esc(x.rota_data)}</small>` : ''}
        </td>
        <td style="white-space:normal;min-width:180px;max-width:240px;word-break:break-word">
          <span style="display:inline-block;padding:3px 8px;border-radius:6px;background:#fef2f2;color:#b91c1c;border:1px solid #fecaca;font-weight:600;font-size:12px;white-space:normal;word-break:break-word">
            ✕ ${esc(x.motivo || 'Motivo não informado')}
          </span>
        </td>
        <td style="white-space:normal;min-width:280px;max-width:380px;word-break:break-word;overflow-wrap:break-word">
          <div style="font-size:12px;color:var(--text);line-height:1.45;white-space:normal;word-break:break-word;overflow-wrap:break-word">
            ${x.descricao ? esc(x.descricao) : '<span class="muted">Sem observação adicional</span>'}
          </div>
        </td>
        <td style="white-space:nowrap"><strong>${brl(orderTotal)}</strong></td>
        <td style="white-space:nowrap">
          ${isLiberado
          ? `<span class="badge" style="background:#10b98120;color:#10b981;border:1px solid #10b98150;font-weight:600;font-size:11px">Liberado p/ Nova Rota</span><br><button class="btn" style="font-size:11px;padding:3px 7px;margin-top:4px" onclick="closeReturnedOrdersDashboard();renderModalityDashboard('TODOS')">Ver na Separação →</button>`
          : `<span class="badge">${esc(curStatus)}</span>`}
        </td>
      </tr>`;
    }).join('');
  };

  window._ordersInRoute = (o.em_rota || []).filter(p => !p.cancelled_at && p.status !== 'CANCELADO');

  window.openLogisticsInRoute = function () {
    const mw = document.getElementById('logisticsMainWrapper');
    if (mw) mw.style.display = 'none';
    if (document.getElementById('logisticsMain')) document.getElementById('logisticsMain').style.display = 'none';
    if (document.getElementById('logisticsModalityDashboard')) document.getElementById('logisticsModalityDashboard').style.display = 'none';
    if (document.getElementById('returnedOrdersDashboard')) document.getElementById('returnedOrdersDashboard').style.display = 'none';
    if (document.getElementById('sellerRoutesDashboard')) document.getElementById('sellerRoutesDashboard').style.display = 'none';
    if (document.getElementById('deliveryRoutesDashboard')) document.getElementById('deliveryRoutesDashboard').style.display = 'none';
    const db = document.getElementById('logisticsDashboard');
    if (db) {
      db.style.display = 'block';
      const t = document.getElementById('title');
      if (t) t.textContent = 'Logística · Pedidos em Rota';
      renderLogisticsInRouteContent();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  window.closeLogisticsInRoute = function () {
    const db = document.getElementById('logisticsDashboard');
    if (db) db.style.display = 'none';
    const mw = document.getElementById('logisticsMainWrapper');
    if (mw) mw.style.display = 'block';
    if (document.getElementById('logisticsMain')) document.getElementById('logisticsMain').style.display = 'block';
    const t = document.getElementById('title');
    if (t) t.textContent = 'Logística';
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  window.refreshLogisticsInRoute = async function () {
    try {
      const data = await api('/api/logistics/grouped-orders');
      window._ordersInRoute = (data.em_rota || []).filter(p => !p.cancelled_at && p.status !== 'CANCELADO');
      const inRouteBadge = document.getElementById('ordersInRouteCountBadge');
      if (inRouteBadge) {
        inRouteBadge.textContent = window._ordersInRoute.length;
        inRouteBadge.style.background = window._ordersInRoute.length ? '#3b82f6' : 'var(--border)';
      }
      const inRouteGridBadge = document.getElementById('ordersInRouteGridBadge');
      if (inRouteGridBadge) {
        inRouteGridBadge.textContent = window._ordersInRoute.length;
        inRouteGridBadge.style.background = window._ordersInRoute.length ? '#3b82f6' : '#64748b';
      }
      if (document.getElementById('logisticsDashboard')?.style.display === 'block') {
        renderLogisticsInRouteContent(true);
      }
    } catch (e) {
      console.warn('Erro ao atualizar pedidos em rota:', e);
    }
  };

  window.renderLogisticsInRouteContent = function (preserveFilters = false) {
    const list = window._ordersInRoute || [];
    const totalOrders = list.length;
    const totalValor = list.reduce((acc, x) => acc + Number(x.total || 0), 0);
    const bairrosList = [...new Set(list.map(x => x.bairro || 'Sem bairro'))].sort((a, b) => a.localeCompare(b));
    const sellersList = [...new Set(list.map(x => x.operador_nome).filter(Boolean))].sort((a, b) => a.localeCompare(b));
    const driversList = [...new Set(list.map(x => x.motorista_nome).filter(Boolean))].sort((a, b) => a.localeCompare(b));

    const prevSearch = preserveFilters ? (document.getElementById('routeFilterSearch')?.value || '') : '';
    const prevBairro = preserveFilters ? (document.getElementById('routeFilterBairro')?.value || '') : '';
    const prevSeller = preserveFilters ? (document.getElementById('routeFilterSeller')?.value || '') : '';
    const prevDriver = preserveFilters ? (document.getElementById('routeFilterDriver')?.value || '') : '';
    const prevOrigin = preserveFilters ? (document.getElementById('routeFilterOrigin')?.value || '') : '';

    const container = document.getElementById('logisticsDashboardContainer');
    if (!container) return;

    container.innerHTML = `
      <div class="panel" style="margin-bottom:18px;border-left:4px solid #3b82f6">
        <div class="panel-title" style="margin-bottom:0;flex-wrap:wrap;gap:14px">
          <div style="display:flex;align-items:center;gap:14px;flex-wrap:wrap">
            <button class="btn" onclick="closeLogisticsInRoute()" style="display:inline-flex;align-items:center;gap:6px">
              ← Voltar para Separação
            </button>
            <div>
              <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
                <h2 style="margin:0;font-size:22px;letter-spacing:-0.5px">🚚 Dashboard: Pedidos em Rota</h2>
                <span class="badge" style="background:rgba(59,130,246,0.18);color:#3b82f6;border:1px solid rgba(59,130,246,0.4);font-size:12px;display:inline-flex;align-items:center;gap:6px">
                  <span style="width:7px;height:7px;border-radius:50%;background:#3b82f6;box-shadow:0 0 8px #3b82f6;display:inline-block"></span>
                  Tempo Real
                </span>
              </div>
              <p class="muted" style="margin-top:4px;font-size:13px">
                Painel de tela cheia para monitoramento de todas as entregas e pedidos atualmente em trânsito com os motoristas.
              </p>
            </div>
          </div>
          <div class="actions">
            <button class="btn primary" onclick="refreshLogisticsInRoute()" style="display:inline-flex;align-items:center;gap:6px">
              ↻ Atualizar Pedidos
            </button>
          </div>
        </div>
      </div>

      <div class="grid" style="margin-bottom:18px">
        <div class="card kpi" style="border-left:4px solid #3b82f6">
          <small class="muted">Pedidos em Rota</small>
          <h2 style="color:#3b82f6;margin:6px 0 0">${totalOrders}</h2>
          <small class="muted">${totalOrders === 1 ? '1 entrega em trânsito' : totalOrders + ' entregas em trânsito'}</small>
        </div>
        <div class="card kpi" style="border-left:4px solid #10b981">
          <small class="muted">Valor em Mercadoria</small>
          <h2 class="orange" style="margin:6px 0 0">${brl(totalValor)}</h2>
          <small class="muted">Carga total em entrega nas ruas</small>
        </div>
        <div class="card kpi" style="border-left:4px solid #ef4444">
          <small class="muted">Bairros Atendidos</small>
          <h2 style="color:#ef4444;margin:6px 0 0">${bairrosList.length}</h2>
          <small class="muted">Destinos e regiões de rota</small>
        </div>
        <div class="card kpi" style="border-left:4px solid #8b5cf6">
          <small class="muted">Motoristas Ativos</small>
          <h2 style="color:#8b5cf6;margin:6px 0 0">${driversList.length}</h2>
          <small class="muted">Entregadores em campo</small>
        </div>
      </div>

      <div class="panel" style="margin-bottom:16px;padding:16px">
        <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
          <input id="routeFilterSearch" class="field-input search" style="flex:2;min-width:240px;margin:0" placeholder="🔍 Buscar por pedido, cliente, endereço, motorista..." oninput="filterLogisticsInRouteTable()" value="${esc(prevSearch)}">
          <select id="routeFilterBairro" class="field-input search" style="flex:1;min-width:180px;margin:0" onchange="filterLogisticsInRouteTable()">
            <option value="">Todos os bairros</option>
            ${bairrosList.map(b => `<option value="${esc(b)}" ${prevBairro === b ? 'selected' : ''}>${esc(b)}</option>`).join('')}
          </select>
          <select id="routeFilterSeller" class="field-input search" style="flex:1;min-width:170px;margin:0" onchange="filterLogisticsInRouteTable()">
            <option value="">Todos os vendedores</option>
            ${sellersList.map(s => `<option value="${esc(s)}" ${prevSeller === s ? 'selected' : ''}>${esc(s)}</option>`).join('')}
          </select>
          <select id="routeFilterDriver" class="field-input search" style="flex:1;min-width:170px;margin:0" onchange="filterLogisticsInRouteTable()">
            <option value="">Todos os motoristas</option>
            ${driversList.map(d => `<option value="${esc(d)}" ${prevDriver === d ? 'selected' : ''}>${esc(d)}</option>`).join('')}
          </select>
          <select id="routeFilterOrigin" class="field-input search" style="flex:1;min-width:150px;margin:0" onchange="filterLogisticsInRouteTable()">
            <option value="">Todas as origens</option>
            <option value="VENDEDOR" ${prevOrigin === 'VENDEDOR' ? 'selected' : ''}>Vendedor Externo</option>
            <option value="BALCAO" ${prevOrigin === 'BALCAO' ? 'selected' : ''}>Balcão (Entrega)</option>
            <option value="WEB" ${prevOrigin === 'WEB' ? 'selected' : ''}>Loja Online</option>
          </select>
          <button class="btn" onclick="clearLogisticsInRouteFilters()">Limpar filtros</button>
        </div>
        <div style="display:flex;justify-content:space-between;align-items:center;margin-top:12px;padding-top:10px;border-top:1px solid #1e2c40">
          <small class="muted" id="routeFilterCountBadge"></small>
          <small class="muted" id="routeFilterTotalValueBadge"></small>
        </div>
      </div>

      <div class="tablewrap">
        <table class="table">
          <thead>
            <tr>
              <th>Pedido</th>
              <th>Cliente</th>
              <th>Endereço de Entrega</th>
              <th>Bairro</th>
              <th>Vendedor / Emissor</th>
              <th>Motorista</th>
              <th>Total</th>
              <th>Status</th>
              <th>Ações</th>
            </tr>
          </thead>
          <tbody id="logisticsInRouteTableBody"></tbody>
        </table>
      </div>
    `;

    filterLogisticsInRouteTable();
  };

  window.clearLogisticsInRouteFilters = function () {
    const s = document.getElementById('routeFilterSearch'); if (s) s.value = '';
    const b = document.getElementById('routeFilterBairro'); if (b) b.value = '';
    const sel = document.getElementById('routeFilterSeller'); if (sel) sel.value = '';
    const d = document.getElementById('routeFilterDriver'); if (d) d.value = '';
    const o = document.getElementById('routeFilterOrigin'); if (o) o.value = '';
    filterLogisticsInRouteTable();
  };

  window.filterLogisticsInRouteTable = function () {
    const tbody = document.getElementById('logisticsInRouteTableBody');
    if (!tbody) return;
    const q = (document.getElementById('routeFilterSearch')?.value || '').trim().toLowerCase();
    const bairroFilter = document.getElementById('routeFilterBairro')?.value || '';
    const sellerFilter = document.getElementById('routeFilterSeller')?.value || '';
    const driverFilter = document.getElementById('routeFilterDriver')?.value || '';
    const originFilter = document.getElementById('routeFilterOrigin')?.value || '';

    const allOrders = window._ordersInRoute || [];
    const filtered = allOrders.filter(x => {
      if (bairroFilter && (x.bairro || 'Sem bairro') !== bairroFilter) return false;
      if (sellerFilter && (x.operador_nome || '') !== sellerFilter) return false;
      if (driverFilter && (x.motorista_nome || '') !== driverFilter) return false;
      if (originFilter && (x.origem || '') !== originFilter) return false;
      if (q) {
        const text = [
          x.numero,
          x.nome_fantasia,
          x.razao_social,
          x.endereco,
          x.bairro,
          x.operador_nome,
          x.motorista_nome,
          x.origem,
          x.telefone
        ].filter(Boolean).join(' ').toLowerCase();
        if (!text.includes(q)) return false;
      }
      return true;
    });

    const badge = document.getElementById('routeFilterCountBadge');
    if (badge) {
      badge.textContent = `Exibindo ${filtered.length} de ${allOrders.length} pedido(s) em rota`;
    }
    const valBadge = document.getElementById('routeFilterTotalValueBadge');
    if (valBadge) {
      const sum = filtered.reduce((acc, x) => acc + Number(x.total || 0), 0);
      valBadge.textContent = `Valor filtrado: ${brl(sum)}`;
    }

    if (!filtered.length) {
      tbody.innerHTML = `<tr><td colspan="9" class="empty-state" style="padding:48px 20px;text-align:center"><div style="font-size:38px;margin-bottom:10px">🚚✨</div><strong style="font-size:16px">${allOrders.length === 0 ? 'Nenhum pedido em rota no momento' : 'Nenhum pedido encontrado para os filtros selecionados'}</strong><p class="muted" style="margin-top:6px;font-size:13px">${allOrders.length === 0 ? 'Todos os pedidos estão em separação ou já foram entregues.' : 'Tente alterar ou limpar os filtros de busca acima.'}</p>${allOrders.length > 0 ? '<button class="btn" style="margin-top:12px" onclick="clearLogisticsInRouteFilters()">Limpar Filtros</button>' : '<button class="btn" style="margin-top:12px" onclick="closeLogisticsInRoute()">Ir para Separação de Pedidos</button>'}</td></tr>`;
      return;
    }

    const originBadges = {
      VENDEDOR: '<span class="badge" style="background:rgba(253,94,2,0.15);color:#fd5e02;font-size:10px">Vendedor</span>',
      BALCAO: '<span class="badge" style="background:rgba(59,130,246,0.15);color:#3b82f6;font-size:10px">Balcão</span>',
      WEB: '<span class="badge" style="background:rgba(34,197,94,0.15);color:#22c55e;font-size:10px">Loja Web</span>'
    };

    tbody.innerHTML = filtered.map(x => `
      <tr>
        <td>
          <strong style="font-size:14px">${esc(x.numero)}</strong>
          <br>${originBadges[x.origem] || `<span class="badge" style="font-size:10px">${esc(x.origem || '-')}</span>`}
        </td>
        <td>
          <strong>${esc(x.nome_fantasia || x.razao_social || 'Cliente')}</strong>
          ${x.telefone ? `<br><small class="muted">📞 ${esc(x.telefone)}</small>` : ''}
        </td>
        <td style="max-width:240px;word-break:break-word">${esc(x.endereco || '-')}</td>
        <td><strong style="color:#ef4444;font-size:13px">📍 ${esc(x.bairro || 'Sem bairro')}</strong></td>
        <td>${esc(x.operador_nome || '-')}</td>
        <td><span style="font-weight:700">👤 ${esc(x.motorista_nome || 'Não atribuído')}</span></td>
        <td><strong class="orange" style="font-size:14px">${brl(x.total)}</strong></td>
        <td><span class="badge" style="background:rgba(59,130,246,0.18);color:#3b82f6;border:1px solid rgba(59,130,246,0.4);font-weight:700">🚚 Em Rota</span></td>
        <td class="actions">
          <button class="btn" style="padding:5px 10px;font-size:12px" onclick="orderDetail('${x.id}')">Detalhes</button>
          <button class="btn" style="padding:5px 10px;font-size:12px" onclick="downloadAuthFile('/api/orders/${x.id}/pdf','pedido-${x.numero}.pdf')">PDF</button>
        </td>
      </tr>
    `).join('');
  };

  v.innerHTML = `
  <div id="logisticsMainWrapper">
    <div class="panel" id="logisticsMain" style="margin-bottom:14px">
      <div class="panel-title" style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px">
        <div>
          <h3 style="margin:0">Separação e Roteirização</h3>
          <p class="muted" style="margin:4px 0 0">Criação de rotas de entrega, expedição e cronograma semanal de motoristas.</p>
        </div>
        <div style="display:flex; gap:8px; flex-wrap:wrap">
          <button class="btn" style="background:linear-gradient(135deg,#021d60,#082b78); border:1px solid #1e3a8a; color:#fff; font-weight:700" onclick="openDeliveryRoutesDashboard('cronograma')">
            📅 Ver / Configurar Cronograma Semanal
          </button>
          <button class="btn" onclick="show('logistics')">↻ Atualizar</button>
        </div>
      </div>
      <div class="grid">
        ${(() => {
      const grupos = o.grupos || [];
      const countGroup = gName => (grupos.find(g => g.grupo === gName)?.subgrupos || []).reduce((acc, sg) => acc + (sg.pedidos?.length || 0), 0);
      const countVendor = countGroup('VENDEDOR');
      const countWeb = countGroup('WEB');
      const countBalcao = countGroup('BALCAO');
      const countTodos = countVendor + countWeb + countBalcao;
      return `
            <div class="card" style="cursor:pointer;border-top:4px solid #1e3a8a" onclick="openDeliveryRoutesDashboard('expedicao', 'TODOS')">
              <div style="display:flex;align-items:center;justify-content:space-between"><h3 style="margin:0">Todos os pedidos</h3><span class="badge" style="background:${countTodos ? '#1e3a8a' : '#64748b'};color:#fff;font-size:12px;padding:3px 8px">${countTodos}</span></div>
              <p class="muted" style="margin-top:6px">Todos os pedidos agrupados por bairro para expedição.</p>
            </div>
            <div class="card" style="cursor:pointer;border-top:4px solid #f59e0b" onclick="openDeliveryRoutesDashboard('expedicao', 'VENDEDOR')">
              <div style="display:flex;align-items:center;justify-content:space-between"><h3 style="margin:0">Pedidos de vendedores</h3><span class="badge" style="background:${countVendor ? '#f59e0b' : '#64748b'};color:#fff;font-size:12px;padding:3px 8px">${countVendor}</span></div>
              <p class="muted" style="margin-top:6px">Pedidos externos subdivididos por bairro.</p>
            </div>
            <div class="card" style="cursor:pointer;border-top:4px solid #3b82f6" onclick="openDeliveryRoutesDashboard('web_expedicao')">
              <div style="display:flex;align-items:center;justify-content:space-between"><h3 style="margin:0">Pedidos web</h3><span class="badge" style="background:${countWeb ? '#3b82f6' : '#64748b'};color:#fff;font-size:12px;padding:3px 8px">${countWeb}</span></div>
              <p class="muted" style="margin-top:6px">Expedição da Loja Online por dia previsto, triagem e retirada.</p>
            </div>
            <div class="card" style="cursor:pointer;border-top:4px solid #8b5cf6" onclick="openDeliveryRoutesDashboard('expedicao', 'BALCAO')">
              <div style="display:flex;align-items:center;justify-content:space-between"><h3 style="margin:0">Pedidos balcão — entrega</h3><span class="badge" style="background:${countBalcao ? '#8b5cf6' : '#64748b'};color:#fff;font-size:12px;padding:3px 8px">${countBalcao}</span></div>
              <p class="muted" style="margin-top:6px">Pedidos locais marcados para entrega (já em separação).</p>
            </div>
          `;
    })()}
        <div class="card" style="cursor:pointer;border-top:4px solid #3b82f6;position:relative" onclick="openLogisticsInRoute()">
          <div style="display:flex;align-items:center;justify-content:space-between">
            <h3 style="margin:0">🚚 Pedidos em rota</h3>
            <span id="ordersInRouteGridBadge" class="badge" style="background:${(o.em_rota || []).length ? '#3b82f6' : '#64748b'};color:#fff;font-size:12px;padding:3px 8px">${(o.em_rota || []).length}</span>
          </div>
          <p class="muted" style="margin-top:6px">Dashboard de monitoramento em tempo real dos pedidos na rua.</p>
        </div>
        <div class="card" style="cursor:pointer;border-top:4px solid #ef4444;position:relative" onclick="openReturnedOrdersDashboard()">
          <div style="display:flex;align-items:center;justify-content:space-between">
            <h3 style="margin:0">↩ Pedidos que retornaram</h3>
            <span id="returnedOrdersGridBadge" class="badge" style="background:${returnedOrders.length ? '#ef4444' : '#64748b'};color:#fff;font-size:12px;padding:3px 8px">${returnedOrders.length}</span>
          </div>
          <p class="muted" style="margin-top:6px">Histórico de paradas não concluídas e motivos de retorno.</p>
        </div>
      </div>
    </div>

    <div class="panel" style="margin-bottom:16px">
     <div class="panel-title">
       <div>
         <h3>📍 Ponto de Partida e Roteirização Inteligente (OpenStreetMap)</h3>
         <p class="muted">A fila de paradas das entregas é calculada automaticamente pela rota mais curta nas ruas reais via <strong>OpenStreetMap</strong>.</p>
       </div>
     </div>
     <div class="form">
       <div class="field">
         <label>Latitude do Depósito</label>
         <input id="depotLatInput" placeholder="Ex: -23.550520" value="${esc(depotLat)}">
       </div>
       <div class="field">
         <label>Longitude do Depósito</label>
         <input id="depotLngInput" placeholder="Ex: -46.633308" value="${esc(depotLng)}">
       </div>
       <div class="actions">
         <button class="btn primary" onclick="saveDepotCoordinates()">Salvar Coordenadas</button>
       </div>
     </div>
    </div>

    <div id="logisticsSellerRoutesInline" style="margin-top:20px"></div>

  </div>

  <div id="logisticsModalityDashboard" class="panel" style="display:none; padding-bottom:80px; position:relative; z-index:40;">
    <div id="logisticsModalityContent"></div>
    <div style="position:fixed; bottom:20px; left:50%; transform:translateX(-50%); background:var(--xv-panel,#101d2e); padding:10px 20px; border-radius:30px; box-shadow:0 10px 25px rgba(0,0,0,0.35); z-index:999; display:flex; flex-wrap:wrap; justify-content:center; gap:10px; width:max-content; max-width:90vw; border:1px solid var(--border)">
     <button class="btn" onclick="generateLoadingList()">📋 Gerar lista</button>
     <button class="btn primary" onclick="makeRouteModal()">🚚 Gerar rota</button>
     <button class="btn good" style="background:#059669; border-color:#059669; font-weight:700" onclick="completeOrdersWithoutDriver()">✓ Concluir sem motorista</button>
    </div>
  </div>

  <div id="sellerRoutesDashboard" style="display:none; width:100%;">
    <div id="sellerRoutesDashboardContainer"></div>
  </div>

  <div id="deliveryRoutesDashboard" style="display:none; width:100%;">
    <div id="deliveryRoutesDashboardContainer"></div>
  </div>

  <div id="logisticsDashboard" style="display:none; width:100%;">
    <div id="logisticsDashboardContainer"></div>
  </div>

  <div id="returnedOrdersDashboard" style="display:none; width:100%;">
    <div id="returnedOrdersDashboardContainer"></div>
  </div>`;
  renderSellerRoutesDashboardContent();
}
function newRouteConfig() { routeConfigModal() }

function editRouteConfig(x) { routeConfigModal(x) }

window.openSellerRoutesDashboard = async function () {
  const mw = document.getElementById('logisticsMainWrapper');
  if (mw) mw.style.display = 'none';
  if (document.getElementById('logisticsMain')) document.getElementById('logisticsMain').style.display = 'none';
  if (document.getElementById('logisticsModalityDashboard')) document.getElementById('logisticsModalityDashboard').style.display = 'none';
  if (document.getElementById('returnedOrdersDashboard')) document.getElementById('returnedOrdersDashboard').style.display = 'none';
  if (document.getElementById('logisticsDashboard')) document.getElementById('logisticsDashboard').style.display = 'none';
  if (document.getElementById('deliveryRoutesDashboard')) document.getElementById('deliveryRoutesDashboard').style.display = 'none';
  const sDb = document.getElementById('sellerRoutesDashboard');
  if (sDb) {
    sDb.style.display = 'block';
    const t = document.getElementById('title');
    if (t) t.textContent = 'Logística · Rotas de Vendedor';
    window.scrollTo({ top: 0, behavior: 'smooth' });
    await renderSellerRoutesDashboardContent();
  }
};

window.closeSellerRoutesDashboard = function () {
  const sDb = document.getElementById('sellerRoutesDashboard');
  if (sDb) sDb.style.display = 'none';
  const mw = document.getElementById('logisticsMainWrapper');
  if (mw) mw.style.display = 'block';
  if (document.getElementById('logisticsMain')) document.getElementById('logisticsMain').style.display = 'block';
  const t = document.getElementById('title');
  if (t) t.textContent = 'Logística';
  window.scrollTo({ top: 0, behavior: 'smooth' });
};

const ADMIN_SELLER_ROUTE_DAYS = {
  0: 'Domingo',
  1: 'Segunda-feira',
  2: 'Terça-feira',
  3: 'Quarta-feira',
  4: 'Quinta-feira',
  5: 'Sexta-feira',
  6: 'Sábado',
  7: 'Domingo'
};
function formatAdminSellerRouteDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return esc(iso);
  return d.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

window.renderSellerRoutesDashboardContent = async function () {
  const fullDb = document.getElementById('sellerRoutesDashboard');
  const isInline = !(fullDb && fullDb.style.display === 'block');
  const container = isInline ? document.getElementById('logisticsSellerRoutesInline') : document.getElementById('sellerRoutesDashboardContainer');
  if (!container) return;
  if (!container.innerHTML || container.innerHTML.includes('Carregando')) {
    container.innerHTML = '<div class="panel">Carregando monitoramento de rotas dos vendedores...</div>';
  }
  try {
    const res = await api('/api/admin/seller-routes');
    const items = res.items || [];
    window._adminSellerRoutesCache = items;
    const comRota = items.filter(s => s.current && Array.isArray(s.current.bairros) && s.current.bairros.length > 0).length;
    const ativas = items.filter(s => s.current && s.current.active && Array.isArray(s.current.bairros) && s.current.bairros.length > 0).length;

    container.innerHTML = `
      <div class="panel" style="margin-bottom:18px;border-left:4px solid #fd5e02">
        <div class="panel-title" style="margin-bottom:0;flex-wrap:wrap;gap:14px">
          <div style="display:flex;align-items:center;gap:14px;flex-wrap:wrap">
            <button class="btn" onclick="closeSellerRoutesDashboard()" style="display:${isInline ? 'none' : 'inline-flex'};align-items:center;gap:6px">
              ← Voltar para Logística
            </button>
            <div>
              <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
                <h2 style="margin:0;font-size:22px;letter-spacing:-0.5px">👔 Rotas de Vendedor</h2>
                <span class="badge" style="background:rgba(253,94,2,0.15);color:#fd5e02;border:1px solid rgba(253,94,2,0.3);font-size:12px;font-weight:700">
                  Monitoramento em Tempo Real
                </span>
              </div>
              <p class="muted" style="margin-top:4px;font-size:13px">
                Acompanhe a rota atual programada opcionalmente por cada vendedor. <span style="color:#fd5e02;font-weight:600">Somente leitura — não altera entregas nem rotas de motoristas.</span>
              </p>
            </div>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
            <button type="button" class="btn primary" style="background:#021d60;border-color:#021d60;font-weight:700" onclick="openSellerRoutesHistoryModal()">📜 Histórico de Rotas por Vendedor</button>
            <button type="button" class="btn" onclick="renderSellerRoutesDashboardContent()">↻ Atualizar</button>
          </div>
        </div>
      </div>

      <div class="grid" style="margin-bottom:18px">
        <div class="card" style="border-top:3px solid #fd5e02">
          <small class="muted">Vendedores Ativos</small>
          <h2 style="color:#fd5e02;margin:4px 0">${items.length}</h2>
          <small class="muted">Equipe externa monitorada</small>
        </div>
        <div class="card" style="border-top:3px solid #3b82f6">
          <small class="muted">Com Rota Programada</small>
          <h2 style="color:#3b82f6;margin:4px 0">${comRota}</h2>
          <small class="muted">Planejamento registrado pelo vendedor</small>
        </div>
        <div class="card" style="border-top:3px solid #10b981">
          <small class="muted">Com Filtro Ativo na Carteira</small>
          <h2 style="color:#10b981;margin:4px 0">${ativas}</h2>
          <small class="muted">Filtrando carteira pela rota agora</small>
        </div>
      </div>

      <div class="panel">
        <div class="panel-title">
          <div>
            <h3>📍 Rota Atual Programada por Vendedor</h3>
            <p class="muted">Atualizada automaticamente via SSE sempre que um vendedor programa ou alterna sua rota.</p>
          </div>
        </div>
        <div class="tablewrap">
          <table class="table" style="width:100%;table-layout:fixed;min-width:860px">
            <colgroup>
              <col style="width:20%">
              <col style="width:14%">
              <col style="width:28%">
              <col style="width:14%">
              <col style="width:13%">
              <col style="width:11%">
            </colgroup>
            <thead>
              <tr>
                <th>Vendedor</th>
                <th>Dia da Semana</th>
                <th>Bairros Programados</th>
                <th>Status na Carteira</th>
                <th>Programada em</th>
                <th style="text-align:right">Histórico</th>
              </tr>
            </thead>
            <tbody>
              ${items.map(s => {
      const cur = s.current;
      const hasRoute = Boolean(cur && Array.isArray(cur.bairros) && cur.bairros.length > 0);
      const dayLabel = hasRoute ? (ADMIN_SELLER_ROUTE_DAYS[Number(cur.dia_semana)] || 'Dia ' + cur.dia_semana) : '';
      const statusBadge = hasRoute
        ? (cur.active
          ? '<span class="badge" style="background:rgba(16,185,129,0.16);color:#047857;font-weight:750">● Ativa na carteira</span>'
          : '<span class="badge" style="background:#f1f5f9;color:#475569;font-weight:700">○ Inativa</span>')
        : '<span class="badge" style="background:#f8fafc;color:#64748b;border:1px solid #e2e8f0">Nenhuma rota programada</span>';
      return `<tr>
                  <td>
                    <strong>👤 ${esc(s.nome)}</strong>
                    ${s.email ? `<div class="muted" style="font-size:11px;margin-top:2px">${esc(s.email)}</div>` : ''}
                  </td>
                  <td>${hasRoute ? `<span class="badge" style="background:rgba(253,94,2,0.15);color:#fd5e02;font-weight:700">📅 ${esc(dayLabel)}</span>` : '<span class="muted">—</span>'}</td>
                  <td style="white-space:normal!important;line-height:1.45">${hasRoute ? `<small style="display:block;word-break:break-word">${cur.bairros.map(b => esc(b)).join(' · ')}</small>` : '<span class="muted">Nenhuma rota programada</span>'}</td>
                  <td>${statusBadge}</td>
                  <td><small class="muted">${hasRoute ? formatAdminSellerRouteDate(cur.started_at) : '—'}</small></td>
                  <td style="text-align:right">
                    <button type="button" class="btn" style="padding:6px 10px;font-size:12px;font-weight:700" onclick="openSellerRoutesHistoryModal('${s.id}')">📜 (${Number(s.history_count || 0)})</button>
                  </td>
                </tr>`;
    }).join('') || '<tr><td colspan="6" class="empty-state">Nenhum vendedor ativo cadastrado.</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>
    `;
  } catch (e) {
    container.innerHTML = `<div class="panel"><p class="muted">Erro ao carregar monitoramento de rotas: ${esc(e.message)}</p></div>`;
  }
};

window.loadSellerRouteHistoryInModal = async function (vid) {
  const host = document.getElementById('sellerHistoryContent');
  if (!host) return;
  if (!vid) {
    host.innerHTML = '<div class="empty-state">Selecione um vendedor acima para visualizar o histórico.</div>';
    return;
  }
  host.innerHTML = '<div class="panel">Carregando histórico de rotas...</div>';
  try {
    const data = await api('/api/admin/seller-routes/' + encodeURIComponent(vid) + '/history');
    const cur = data.current;
    const hist = data.history || [];
    const curHtml = cur && Array.isArray(cur.bairros) && cur.bairros.length ? `
      <div class="panel" style="margin-bottom:14px;border-left:4px solid ${cur.active ? '#10b981' : '#fd5e02'};background:#f8fafc">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">
          <div>
            <small class="muted">ROTA ATUAL PROGRAMADA</small>
            <h3 style="margin:2px 0;color:#061a4f">📅 ${esc(ADMIN_SELLER_ROUTE_DAYS[Number(cur.dia_semana)] || 'Dia ' + cur.dia_semana)}</h3>
          </div>
          <span class="badge" style="background:${cur.active ? 'rgba(16,185,129,0.16)' : '#e2e8f0'};color:${cur.active ? '#047857' : '#475569'};font-weight:750">${cur.active ? 'Ativa na carteira' : 'Inativa'}</span>
        </div>
        <div style="margin-top:8px;font-size:13px"><strong>Bairros:</strong> ${cur.bairros.map(b => esc(b)).join(' · ')}</div>
        <div class="muted" style="margin-top:6px;font-size:12px">Iniciada em: <strong>${formatAdminSellerRouteDate(cur.started_at)}</strong></div>
      </div>
    ` : '<div class="panel" style="margin-bottom:14px"><span class="muted">Este vendedor não possui rota atual programada.</span></div>';

    const histRows = hist.length ? `
      <div class="tablewrap" style="max-height:48vh;overflow:auto">
        <table class="table">
          <thead>
            <tr>
              <th>Dia da Semana</th>
              <th>Bairros</th>
              <th>Início</th>
              <th>Encerramento</th>
            </tr>
          </thead>
          <tbody>
            ${hist.map(h => `
              <tr>
                <td><span class="badge" style="background:rgba(253,94,2,0.12);color:#c2410c;font-weight:700">${esc(ADMIN_SELLER_ROUTE_DAYS[Number(h.dia_semana)] || 'Dia ' + h.dia_semana)}</span></td>
                <td style="white-space:normal!important;line-height:1.4">${(h.bairros || []).map(b => esc(b)).join(' · ') || '—'}</td>
                <td><small>${formatAdminSellerRouteDate(h.started_at)}</small></td>
                <td><small>${formatAdminSellerRouteDate(h.ended_at)}</small></td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    ` : '<div class="empty-state">Nenhuma rota anterior registrada no histórico deste vendedor.</div>';

    host.innerHTML = `${curHtml}<h4 style="margin:0 0 8px">Linha do Tempo de Rotas Anteriores (${hist.length})</h4>${histRows}`;
  } catch (err) {
    host.innerHTML = `<div class="panel"><p class="muted">Erro ao consultar histórico: ${esc(err.message)}</p></div>`;
  }
};

window.openSellerRoutesHistoryModal = async function (preselectedSellerId = '') {
  let sellers = window._adminSellerRoutesCache || [];
  if (!sellers.length) {
    try {
      const r = await api('/api/admin/seller-routes');
      sellers = r.items || [];
      window._adminSellerRoutesCache = sellers;
    } catch (_) { sellers = []; }
  }
  const initialId = preselectedSellerId || sellers[0]?.id || '';
  modal('📜 Histórico de Rotas por Vendedor', `
    <div style="display:flex;flex-direction:column;gap:12px">
      <div class="field">
        <label>Selecione o Vendedor</label>
        <select id="sellerHistorySelect" class="field-input" onchange="loadSellerRouteHistoryInModal(this.value)">
          ${sellers.length ? sellers.map(s => `<option value="${esc(s.id)}" ${s.id === initialId ? 'selected' : ''}>${esc(s.nome)} (${Number(s.history_count || 0)} registro(s))</option>`).join('') : '<option value="">Nenhum vendedor ativo</option>'}
        </select>
      </div>
      <div id="sellerHistoryContent"></div>
    </div>
  `, '880px');
  if (initialId) await window.loadSellerRouteHistoryInModal(initialId);
  else {
    const host = document.getElementById('sellerHistoryContent');
    if (host) host.innerHTML = '<div class="empty-state">Nenhum vendedor ativo encontrado.</div>';
  }
};

window.openDeliveryRoutesDashboard = async function (tab = 'expedicao', grupoKey = 'TODOS', vendedorFiltro = '') {
  window._deliveryActiveTab = tab || 'expedicao';
  if (grupoKey) window._currentLogisticsGrupoKey = grupoKey;
  if (vendedorFiltro !== undefined) window._currentLogisticsSellerFilter = vendedorFiltro;

  const mw = document.getElementById('logisticsMainWrapper');
  if (mw) mw.style.display = 'none';
  if (document.getElementById('logisticsMain')) document.getElementById('logisticsMain').style.display = 'none';
  if (document.getElementById('logisticsModalityDashboard')) document.getElementById('logisticsModalityDashboard').style.display = 'none';
  if (document.getElementById('returnedOrdersDashboard')) document.getElementById('returnedOrdersDashboard').style.display = 'none';
  if (document.getElementById('logisticsDashboard')) document.getElementById('logisticsDashboard').style.display = 'none';
  if (document.getElementById('sellerRoutesDashboard')) document.getElementById('sellerRoutesDashboard').style.display = 'none';
  const dDb = document.getElementById('deliveryRoutesDashboard');
  if (dDb) {
    dDb.style.display = 'block';
    const t = document.getElementById('title');
    if (t) t.textContent = 'Logística · Rotas de Entrega';
    window.scrollTo({ top: 0, behavior: 'smooth' });
    await renderDeliveryRoutesDashboardContent();
  }
};

window.closeDeliveryRoutesDashboard = function () {
  const dDb = document.getElementById('deliveryRoutesDashboard');
  if (dDb) dDb.style.display = 'none';
  const mw = document.getElementById('logisticsMainWrapper');
  if (mw) mw.style.display = 'block';
  if (document.getElementById('logisticsMain')) document.getElementById('logisticsMain').style.display = 'block';
  const t = document.getElementById('title');
  if (t) t.textContent = 'Logística';
  window.scrollTo({ top: 0, behavior: 'smooth' });
};

window.switchDeliveryTab = function (tab) {
  window._deliveryActiveTab = tab;
  renderDeliveryRoutesDashboardContent();
};

window.switchDeliveryGrupo = function (grupoKey, vendedorFiltro = '') {
  window._currentLogisticsGrupoKey = grupoKey;
  window._currentLogisticsSellerFilter = vendedorFiltro;
  renderDeliveryRoutesDashboardContent();
};

window.updateDelivSelectionCounter = function () {
  const checked = [...document.querySelectorAll('.routeOrder:checked')];
  const countSpan = document.getElementById('delivSelectedCount');
  const btnRoute = document.getElementById('btnDelivMakeRoute');
  const btnList = document.getElementById('btnDelivMakeList');
  let sum = 0;
  checked.forEach(cb => {
    sum += Number(cb.getAttribute('data-total') || 0);
  });
  if (countSpan) {
    countSpan.innerHTML = '<strong>' + checked.length + '</strong> pedido(s) selecionado(s) · <span class="orange" style="font-weight:700">' + brl(sum) + '</span>';
  }
  if (btnRoute) btnRoute.disabled = checked.length === 0;
  if (btnList) btnList.disabled = checked.length === 0;
  const btnComplete = document.getElementById('btnDelivCompleteDirect');
  if (btnComplete) btnComplete.disabled = checked.length === 0;

  // Sincronizar o checkbox master da tela
  const masterCb = document.getElementById('delivSelectAllScreen');
  if (masterCb) {
    const visibleOrderCbs = [...document.querySelectorAll('#delivNeighborhoodsList .logistics-neighborhood:not([style*="display: none"]) .logistics-order:not([style*="display: none"]) .routeOrder')];
    const checkedVisible = visibleOrderCbs.filter(cb => cb.checked).length;
    if (visibleOrderCbs.length > 0 && checkedVisible === visibleOrderCbs.length) {
      masterCb.checked = true;
      masterCb.indeterminate = false;
    } else if (checkedVisible > 0) {
      masterCb.checked = false;
      masterCb.indeterminate = true;
    } else {
      masterCb.checked = false;
      masterCb.indeterminate = false;
    }
  }

  // Sincronizar checkboxes de cada bairro
  document.querySelectorAll('#delivNeighborhoodsList .logistics-neighborhood').forEach(card => {
    const bCb = card.querySelector('.panel-title input[type="checkbox"]');
    if (bCb) {
      const bOrders = [...card.querySelectorAll('.logistics-order:not([style*="display: none"]) .routeOrder')];
      const bChecked = bOrders.filter(c => c.checked).length;
      if (bOrders.length > 0 && bChecked === bOrders.length) {
        bCb.checked = true;
        bCb.indeterminate = false;
      } else if (bChecked > 0) {
        bCb.checked = false;
        bCb.indeterminate = true;
      } else {
        bCb.checked = false;
        bCb.indeterminate = false;
      }
    }
  });
};

window.toggleSelectAllScreenDelivOrders = function (checked) {
  const cards = document.querySelectorAll('#delivNeighborhoodsList .logistics-neighborhood');
  cards.forEach(card => {
    if (card.style.display !== 'none') {
      const bCb = card.querySelector('.panel-title input[type="checkbox"]');
      if (bCb) bCb.checked = checked;
      const orders = card.querySelectorAll('.logistics-order');
      orders.forEach(ord => {
        if (ord.style.display !== 'none') {
          const cb = ord.querySelector('.routeOrder');
          if (cb) cb.checked = checked;
        }
      });
    }
  });
  updateDelivSelectionCounter();
};

window.filterDelivOrdersTable = function () {
  const q = (document.getElementById('delivQuickSearch')?.value || '').trim().toLowerCase();
  const neighborhoodCards = document.querySelectorAll('#delivNeighborhoodsList .logistics-neighborhood');
  neighborhoodCards.forEach(card => {
    const orders = card.querySelectorAll('.logistics-order');
    let visibleCount = 0;
    orders.forEach(order => {
      const text = order.textContent.toLowerCase();
      const match = !q || text.includes(q);
      order.style.display = match ? 'flex' : 'none';
      if (match) visibleCount++;
    });
    card.style.display = (visibleCount > 0 || !q) ? 'block' : 'none';
  });
  updateDelivSelectionCounter();
};

window.downloadDeliveryOrdersPdf = function () {
  const ids = [...document.querySelectorAll('.routeOrder:checked')].map(x => x.value);
  if (!ids.length) return toast('Selecione os pedidos para imprimir em PDF.');
  const execute = (finalIds) => downloadAuthPost('/api/logistics/loading-list/orders-pdf', { pedido_ids: finalIds }, 'Pedidos_Carregamento.pdf');
  if (typeof window.hasWebOrderInSelection === 'function' && window.hasWebOrderInSelection(ids) && typeof window.runWithPreExpeditionGuard === 'function') {
    return window.runWithPreExpeditionGuard(ids, execute, { source: 'expedicao', actionLabel: 'Imprimir Pedidos em PDF' });
  }
  return execute(ids);
};

function getLogisticsBrasiliaTodayIso() {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
  } catch (_) {
    return new Date().toISOString().slice(0, 10);
  }
}

function formatIsoDateBR(iso) {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(String(iso))) return null;
  const [y, m, d] = String(iso).split('-');
  return `${d}/${m}/${y}`;
}

function getIsoWeekdayNameBR(iso) {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(String(iso))) return '';
  const [y, m, d] = String(iso).split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  const names = ['Domingo', 'Segunda-feira', 'Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira', 'Sábado'];
  return names[dt.getUTCDay()] || '';
}

function normalizeDeliveryScheduleItem(item, fallbackActive = true) {
  const src = (item && typeof item === 'object') ? item : {};
  let ativo;
  if (src.ativo === undefined || src.ativo === null) {
    ativo = fallbackActive;
  } else {
    ativo = src.ativo !== false && src.ativo !== 0 && src.ativo !== '0' && src.ativo !== 'false';
  }
  return {
    ...src,
    ativo,
    motorista_id: src.motorista_id || null,
    motorista_nome: src.motorista_nome || null,
    bairros: Array.isArray(src.bairros) ? [...src.bairros] : []
  };
}

function buildDefaultDeliverySettings(rawSettings, sMap = {}) {
  const rs = (rawSettings && typeof rawSettings === 'object') ? rawSettings : {};
  const parseBool = (v, def) => {
    if (v === undefined || v === null || v === '') return def;
    if (typeof v === 'boolean') return v;
    const s = String(v).trim().toLowerCase();
    if (s === '1' || s === 'true') return true;
    if (s === '0' || s === 'false') return false;
    return def;
  };
  let holidays = [];
  const rawHol = rs.holidays !== undefined ? rs.holidays : sMap['delivery.holidays'];
  if (Array.isArray(rawHol)) {
    holidays = rawHol;
  } else if (typeof rawHol === 'string' && rawHol.trim()) {
    try { const parsed = JSON.parse(rawHol); if (Array.isArray(parsed)) holidays = parsed; } catch (_) { }
  }
  holidays = holidays
    .filter(h => h && typeof h === 'object' && /^\d{4}-\d{2}-\d{2}$/.test(String(h.data || '').trim()))
    .map(h => ({
      data: String(h.data).trim(),
      descricao: String(h.descricao || 'Feriado').trim().slice(0, 120) || 'Feriado',
      ativo: h.ativo !== false && h.ativo !== 0 && h.ativo !== '0' && h.ativo !== 'false'
    }))
    .sort((a, b) => a.data.localeCompare(b.data));
  const rawInt = Number(rs.review_alert_interval_min ?? sMap['delivery.review_alert_interval_min'] ?? 15);
  return {
    same_day_enabled: parseBool(rs.same_day_enabled ?? sMap['delivery.same_day_enabled'], true),
    same_day_cutoff_weekday: String(rs.same_day_cutoff_weekday || sMap['delivery.same_day_cutoff_weekday'] || '11:00').trim(),
    same_day_cutoff_saturday: String(rs.same_day_cutoff_saturday || sMap['delivery.same_day_cutoff_saturday'] || '10:00').trim(),
    fixed_route_prev_day_cutoff: String(rs.fixed_route_prev_day_cutoff || sMap['delivery.fixed_route_prev_day_cutoff'] || '14:00').trim(),
    holidays_enabled: parseBool(rs.holidays_enabled ?? sMap['delivery.holidays_enabled'], true),
    holidays,
    review_alert_enabled: parseBool(rs.review_alert_enabled ?? sMap['delivery.review_alert_enabled'], true),
    review_alert_interval_min: Number.isInteger(rawInt) && rawInt >= 1 && rawInt <= 1440 ? rawInt : 15,
    review_alert_time_weekday: String(rs.review_alert_time_weekday || sMap['delivery.review_alert_time_weekday'] || '11:30').trim(),
    review_alert_time_saturday: String(rs.review_alert_time_saturday || sMap['delivery.review_alert_time_saturday'] || '10:30').trim(),
    pickup_enabled: parseBool(rs.pickup_enabled ?? sMap['store.pickup_enabled'], true),
    pickup_hours_text: String(rs.pickup_hours_text || sMap['store.pickup_hours_text'] || 'Segunda a Sexta: 07:30 às 17:30 | Sábado: 07:30 às 12:00').trim(),
    pickup_address_note: String(rs.pickup_address_note || sMap['store.pickup_address_note'] || 'Retirada no balcão da loja física após confirmação da separação.').trim()
  };
}

function computeLocalScheduleCoverage(schedule, cityBairros) {
  const activeBairrosSet = new Set();
  (schedule || []).forEach(day => {
    if (day && day.ativo !== false) {
      (day.bairros || []).forEach(b => {
        const clean = String(b || '').trim().toLowerCase();
        if (clean) activeBairrosSet.add(clean);
      });
    }
  });
  const uncovered = (cityBairros || []).filter(b => !activeBairrosSet.has(String(b || '').trim().toLowerCase()));
  return {
    uniqueActiveCount: activeBairrosSet.size,
    uncoveredBairros: uncovered
  };
}

async function logisticsApiJson(path, opt = {}) {
  const reqId = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  const r = await fetch(API + path, {
    ...opt,
    headers: {
      'x-request-id': reqId,
      'content-type': 'application/json',
      ...(opt.headers || {}),
      ...(token ? { authorization: 'Bearer ' + token } : {})
    }
  });
  let data = null;
  try { data = await r.json(); } catch (_) { }
  if (!r.ok) {
    if (r.status === 401 && token && !path.includes('/api/auth/login')) {
      localStorage.removeItem('xv_token');
      localStorage.removeItem('xv_user');
      token = null;
      location.href = '/admin.html';
    }
    const err = new Error(data?.error || `HTTP ${r.status}`);
    err.status = r.status;
    err.data = data;
    throw err;
  }
  return data;
}

window.refreshDeliveryRoutesSilently = async function () {
  if (document.querySelector('#modal, #xvPdfModal, #imagePositionerModal, #profitFullscreenDashboard')) return;
  const activeTab = window._deliveryActiveTab || 'expedicao';
  if (activeTab === 'expedicao') {
    const checked = document.querySelectorAll('.routeOrder:checked');
    if (checked.length > 0) return;
  }
  if (activeTab === 'cronograma') {
    if (window._cronogramaDirty === true) return;
    if (document.querySelector('#deliveryCronogramaPanel:focus-within')) return;
  }
  if (typeof window.renderDeliveryRoutesDashboardContent === 'function') {
    await window.renderDeliveryRoutesDashboardContent({ silent: true });
  }
};

window.renderDeliveryRoutesDashboardContent = async function (opts = {}) {
  const container = document.getElementById('deliveryRoutesDashboardContainer');
  if (!container) return;

  const seqAtStart = _showSeq;
  const silent = Boolean(opts && opts.silent);
  const activeTab = window._deliveryActiveTab || 'expedicao';
  const activeGrupo = window._currentLogisticsGrupoKey || 'TODOS';
  const sellerFilter = window._currentLogisticsSellerFilter || '';

  if (!silent && (!container.innerHTML || container.innerHTML.includes('Carregando'))) {
    container.innerHTML = '<div class="panel">Carregando Central de Rotas de Entrega...</div>';
  }

  try {
    const [delivRes, usersReq, groupedReq, routesReq, sett, webExpRes] = await Promise.all([
      api('/api/logistics/delivery-routes-config').catch(() => ({ schedule: [] })),
      api('/api/users').catch(() => ({ items: [] })),
      api('/api/logistics/grouped-orders').catch(() => ({ grupos: [], em_rota: [] })),
      api('/api/logistics/routes').catch(() => ({ items: [] })),
      api('/api/settings').catch(() => ({ items: [] })),
      api('/api/logistics/web-expedition').catch(() => null)
    ]);

    if (_showSeq !== seqAtStart) return;
    if (silent) {
      if (document.querySelector('#modal, #xvPdfModal, #imagePositionerModal, #profitFullscreenDashboard')) return;
      if ((window._deliveryActiveTab || 'expedicao') === 'cronograma' && (window._cronogramaDirty === true || document.querySelector('#deliveryCronogramaPanel:focus-within'))) return;
    }

    const sMap = Object.fromEntries((sett.items || []).map(x => [x.chave, x.valor]));
    const dbSchedule = (delivRes.items || delivRes.schedule || []).map(d => normalizeDeliveryScheduleItem(d, true));
    if (!window._currentDeliverySchedule || (!window._cronogramaDirty && !opts.keepLocalDraft)) {
      window._currentDeliverySchedule = JSON.parse(JSON.stringify(dbSchedule));
    } else if (!window._currentDeliverySchedule.length && dbSchedule.length && !window._cronogramaDirty) {
      window._currentDeliverySchedule = JSON.parse(JSON.stringify(dbSchedule));
    }
    const schedule = window._currentDeliverySchedule || [];

    if (!window._currentDeliverySettings || (!window._cronogramaDirty && !opts.keepLocalDraft)) {
      window._currentDeliverySettings = buildDefaultDeliverySettings(delivRes.settings, sMap);
    }
    const deliverySettings = window._currentDeliverySettings;

    if (webExpRes) {
      window._webExpData = webExpRes;
      if (!(window._webExpSelectedIds instanceof Set)) {
        window._webExpSelectedIds = new Set();
      }
      const validSepIds = new Set();
      (webExpRes.entrega_por_dia || []).forEach(g => {
        (g.separacao_ids || []).forEach(id => validSepIds.add(String(id)));
      });
      for (const sid of [...window._webExpSelectedIds]) {
        if (!validSepIds.has(String(sid))) {
          window._webExpSelectedIds.delete(sid);
        }
      }
    }

    const allUsers = usersReq.items || [];
    const drivers = allUsers.filter(x => x.role === 'driver' && x.ativo === 1);
    window._currentDeliveryDrivers = drivers;
    const routesList = routesReq.items || [];
    window._deliveryRoutesList = routesList;
    const busyDriverIds = routesList.filter(r => r.status !== 'CONCLUIDA').map(r => r.motorista_id);
    const availableDrivers = drivers.filter(d => !busyDriverIds.includes(d.id));

    const depotLat = sMap['deposito_latitude'] || sMap['depot.latitude'] || '';
    const depotLng = sMap['deposito_longitude'] || sMap['depot.longitude'] || '';

    const groups = groupedReq.grupos || [];
    window._logisticsGroups = groups;

    // Build unified subgroups for TODOS
    const subgruposMap = new Map();
    let totalSeparacao = 0;
    let totalValorSeparacao = 0;
    for (const grp of groups) {
      for (const sg of grp.subgrupos) {
        totalSeparacao += sg.pedidos.length;
        totalValorSeparacao += sg.pedidos.reduce((acc, p) => acc + Number(p.total || 0), 0);
        if (!subgruposMap.has(sg.bairro)) {
          subgruposMap.set(sg.bairro, { bairro: sg.bairro, pedidos: [] });
        }
        subgruposMap.get(sg.bairro).pedidos.push(...sg.pedidos);
      }
    }
    const todosGrupo = {
      grupo: 'TODOS',
      titulo: 'Todos os pedidos',
      subgrupos: Array.from(subgruposMap.values()).sort((a, b) => a.bairro.localeCompare(b.bairro))
    };

    const countByGroup = {
      TODOS: totalSeparacao,
      VENDEDOR: (groups.find(x => x.grupo === 'VENDEDOR')?.subgrupos || []).reduce((acc, s) => acc + s.pedidos.length, 0),
      WEB: (groups.find(x => x.grupo === 'WEB')?.subgrupos || []).reduce((acc, s) => acc + s.pedidos.length, 0),
      BALCAO: (groups.find(x => x.grupo === 'BALCAO')?.subgrupos || []).reduce((acc, s) => acc + s.pedidos.length, 0)
    };

    const cityBairros = Array.isArray(delivRes.bairros_cidade) && delivRes.bairros_cidade.length ? delivRes.bairros_cidade : [...new Set(groups.flatMap(g => (g.subgrupos || []).map(sg => sg.bairro)).filter(Boolean))].sort((a, b) => a.localeCompare(b));
    window._cityBairrosList = cityBairros;
    const allKnownBairros = cityBairros;

    const coverage = computeLocalScheduleCoverage(schedule, cityBairros);
    const totalBairrosCronograma = coverage.uniqueActiveCount;
    const uncoveredBairros = coverage.uncoveredBairros;
    const activeDaysCount = schedule.filter(s => s.ativo !== false).length;

    const webExpSummary = window._webExpData?.summary || {
      pendentes_hoje: 0, pendentes_total: 0,
      separacao_hoje: 0, separacao_proximos: 0,
      em_rota: 0, retirada_pendentes: 0, retirada_separacao: 0
    };
    const webExpBadgeCount = Number(webExpSummary.pendentes_total || 0)
      + Number(webExpSummary.separacao_hoje || 0)
      + Number(webExpSummary.separacao_proximos || 0)
      + Number(webExpSummary.retirada_pendentes || 0)
      + Number(webExpSummary.retirada_separacao || 0);

    // Current displayed group
    let currentGroupObj = activeGrupo === 'TODOS' ? todosGrupo : groups.find(x => x.grupo === activeGrupo);
    if (!currentGroupObj) currentGroupObj = todosGrupo;

    // Operators list for filter dropdown if VENDEDOR or BALCAO
    const operatorsSet = new Set();
    for (const sg of currentGroupObj.subgrupos || []) {
      for (const p of sg.pedidos || []) {
        if (p.operador_nome) operatorsSet.add(p.operador_nome);
      }
    }
    const operatorsArr = Array.from(operatorsSet).sort();

    container.innerHTML = `
      <!-- Top Banner -->
      <div class="panel" style="margin-bottom:18px;border-left:4px solid #1e3a8a">
        <div class="panel-title" style="margin-bottom:0;flex-wrap:wrap;gap:14px">
          <div style="display:flex;align-items:center;gap:14px;flex-wrap:wrap">
            <button class="btn" onclick="closeDeliveryRoutesDashboard()" style="display:inline-flex;align-items:center;gap:6px">
              ← Voltar para Logística
            </button>
            <div>
              <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
                <h2 style="margin:0;font-size:22px;letter-spacing:-0.5px">🚚 Central Única de Rotas de Entrega & Expedição</h2>
                
              </div>
              <p class="muted" style="margin-top:4px;font-size:13px">
                Ambiente exclusivo para criação de viagens de entrega, roteirização automática mais curta (OSRM/Google Maps), lista de carregamento, alocação de motoristas e cronograma semanal.
              </p>
            </div>
          </div>
          <div class="actions" style="display:flex;gap:8px">
            <button class="btn" onclick="window._cronogramaDirty = false; window._currentDeliverySchedule = null; window._currentDeliverySettings = null; renderDeliveryRoutesDashboardContent()">↻ Atualizar Dados</button>
          </div>
        </div>
      </div>

      <!-- Navigation Tabs -->
      <div style="display:flex; gap:10px; margin-bottom:18px; flex-wrap:wrap; border-bottom:1px solid var(--border); padding-bottom:12px">
        <button class="btn ${activeTab === 'expedicao' ? 'primary' : ''}" style="font-size:13px; font-weight:700; ${activeTab === 'expedicao' ? 'background:#082b78;border-color:#1e3a8a;color:#fff' : ''}" onclick="switchDeliveryTab('expedicao')">
          📦 1. Criar Rota & Expedição (${totalSeparacao} pedidos)
        </button>
        <button class="btn ${activeTab === 'cronograma' ? 'primary' : ''}" style="font-size:13px; font-weight:700; ${activeTab === 'cronograma' ? 'background:#082b78;border-color:#1e3a8a;color:#fff' : ''}" onclick="switchDeliveryTab('cronograma')">
          📅 2. Cronograma Semanal & Motoristas (${schedule.length} dias)
        </button>
        <button class="btn ${activeTab === 'historico' ? 'primary' : ''}" style="font-size:13px; font-weight:700; ${activeTab === 'historico' ? 'background:#082b78;border-color:#1e3a8a;color:#fff' : ''}" onclick="switchDeliveryTab('historico')">
          📋 3. Histórico de Rotas (${routesList.length})
        </button>
        <button class="btn ${activeTab === 'web_expedicao' ? 'primary' : ''}" style="font-size:13px; font-weight:700; ${activeTab === 'web_expedicao' ? 'background:#082b78;border-color:#1e3a8a;color:#fff' : ''}" onclick="switchDeliveryTab('web_expedicao')">
          🌐 4. Expedição Loja Online (${webExpBadgeCount})
        </button>
      </div>

      ${activeTab === 'expedicao' ? `
        <!-- KPI Cards -->
        <div class="grid" style="margin-bottom:18px">
          <div class="card" style="border-top:3px solid #1e3a8a">
            <small class="muted">Pedidos em Separação</small>
            <h2 style="color:#60a5fa;margin:4px 0">${totalSeparacao}</h2>
            <small class="muted">${brl(totalValorSeparacao)} prontos para rota</small>
          </div>
          <div class="card" style="border-top:3px solid #3b82f6">
            <small class="muted">Bairros c/ Entregas</small>
            <h2 style="color:#3b82f6;margin:4px 0">${subgruposMap.size}</h2>
            <small class="muted">Regiões com pedidos</small>
          </div>
          <div class="card" style="border-top:3px solid #8b5cf6">
            <small class="muted">Motoristas Disponíveis</small>
            <h2 style="color:#8b5cf6;margin:4px 0">${availableDrivers.length} <span style="font-size:15px;color:var(--muted)">/ ${drivers.length} ativos</span></h2>
            <small class="muted">${busyDriverIds.length} em rota no momento</small>
          </div>
          <div class="card" style="border-top:3px solid #f59e0b">
            <small class="muted">Ponto de Partida</small>
            <h3 style="margin:6px 0;font-size:15px;color:${depotLat && depotLng ? '#10b981' : '#f59e0b'}">
              ${depotLat && depotLng ? '✓ Depósito Mapeado' : '⚠ Sem coordenadas'}
            </h3>
            <small class="muted">${depotLat ? `${Number(depotLat).toFixed(4)}, ${Number(depotLng).toFixed(4)}` : 'Clique abaixo para salvar'}</small>
          </div>
        </div>

        <!-- Channels Selector & Operators Filter -->
        <div class="panel" style="margin-bottom:16px">
          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:12px">
            <div style="display:flex; gap:8px; flex-wrap:wrap">
              <button class="btn ${activeGrupo === 'TODOS' ? 'primary' : ''}" style="font-size:12px" onclick="switchDeliveryGrupo('TODOS')">
                🛒 Todos os Pedidos (${countByGroup.TODOS})
              </button>
              <button class="btn ${activeGrupo === 'VENDEDOR' ? 'primary' : ''}" style="font-size:12px" onclick="switchDeliveryGrupo('VENDEDOR')">
                👔 Vendedores (${countByGroup.VENDEDOR})
              </button>
              <button class="btn ${activeGrupo === 'WEB' ? 'primary' : ''}" style="font-size:12px" onclick="switchDeliveryGrupo('WEB')">
                🌐 Loja Online (${countByGroup.WEB})
              </button>
              <button class="btn ${activeGrupo === 'BALCAO' ? 'primary' : ''}" style="font-size:12px" onclick="switchDeliveryGrupo('BALCAO')">
                🏪 Balcão Entrega (${countByGroup.BALCAO})
              </button>
            </div>
            ${(activeGrupo === 'VENDEDOR' || activeGrupo === 'BALCAO') && operatorsArr.length ? `
              <div style="display:flex; align-items:center; gap:8px">
                <label style="font-size:12px; font-weight:700">Filtrar Usuário:</label>
                <select id="delivSellerFilter" class="field-input" style="width:auto;margin:0;padding:6px 12px;font-size:12px" onchange="switchDeliveryGrupo('${activeGrupo}', this.value)">
                  <option value="">Todos os usuários</option>
                  ${operatorsArr.map(nome => `<option value="${esc(nome)}" ${sellerFilter === nome ? 'selected' : ''}>${esc(nome)}</option>`).join('')}
                </select>
              </div>
            ` : ''}
          </div>
        </div>

        <!-- Sticky Action Toolbar -->
        <div class="panel" style="margin-bottom:16px; position:sticky; top:10px; z-index:30; background:#ffffff; border:1px solid #dce4ef; box-shadow:0 8px 24px rgba(6,26,79,0.08); padding:12px 18px">
          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:12px">
            <div style="display:flex; align-items:center; gap:14px; flex-wrap:wrap">
              <input id="delivQuickSearch" class="field-input search" style="margin:0; width:260px; min-width:200px; padding:7px 12px; font-size:13px; background:#fff; border:1px solid #cbd5e1; color:#061a4f" placeholder="🔍 Filtrar pedido, cliente ou bairro..." oninput="filterDelivOrdersTable()">
              <span id="delivSelectedCount" style="font-size:13px; color:#17233d">
                <strong style="color:#061a4f">0</strong> pedidos selecionados · <strong class="orange" style="color:var(--xv-orange,#fd5e02)">R$ 0,00</strong>
              </span>
            </div>
            <div style="display:flex; gap:10px; flex-wrap:wrap; align-items:center">
              <label style="cursor:pointer;font-size:13px;display:inline-flex;align-items:center;gap:6px;font-weight:700;color:#061a4f;background:#f8fafc;padding:7px 12px;border:1px solid #cbd5e1;border-radius:6px">
                <input type="checkbox" id="delivSelectAllScreen" onchange="toggleSelectAllScreenDelivOrders(this.checked)">
                Selecionar todos da tela
              </label>
              <button id="btnDelivMakeList" class="btn" style="background:#fff; color:#061a4f; border:1px solid #dce4ef" onclick="generateLoadingList()">
                📋 Gerar Lista de Carregamento
              </button>
              <button class="btn" style="background:#fff; color:#061a4f; border:1px solid #dce4ef" onclick="downloadDeliveryOrdersPdf()">
                🖨️ Imprimir Pedidos em PDF
              </button>
              <button id="btnDelivMakeRoute" class="btn" style="background:#ffffff; color:var(--xv-brand-navy,#061a4f); border:1px solid #dce4ef; font-weight:800; font-size:13px" onclick="makeRouteModal()">
                🚚 Gerar Rota & Designar Motorista →
              </button>
              <button id="btnDelivCompleteDirect" class="btn" style="background:#ffffff; color:var(--xv-brand-navy,#061a4f); border:1px solid #dce4ef; font-weight:800; font-size:13px; display:inline-flex; align-items:center; gap:6px" onclick="completeOrdersWithoutDriver()">
                ✓ Concluir Pedidos (Sem Motorista)
              </button>
            </div>
          </div>
        </div>

        <!-- Neighborhoods and Orders List -->
        <div id="delivNeighborhoodsList">
          ${(() => {
          const sgs = currentGroupObj.subgrupos || [];
          let hasAny = false;
          const html = sgs.map(sg => {
            let pList = sg.pedidos || [];
            if ((activeGrupo === 'VENDEDOR' || activeGrupo === 'BALCAO') && sellerFilter) {
              pList = pList.filter(p => p.operador_nome === sellerFilter);
            }
            if (!pList.length) return '';
            hasAny = true;
            const sgTotal = pList.reduce((acc, p) => acc + Number(p.total || 0), 0);
            return `
                <div class="card logistics-neighborhood" style="margin-bottom:16px; border-left:4px solid #10b981; background:#ffffff; border-top:1px solid #dce4ef; border-right:1px solid #dce4ef; border-bottom:1px solid #dce4ef; box-shadow:0 4px 14px rgba(6,26,79,0.05)">
                  <div class="panel-title" style="margin-bottom:10px; flex-wrap:wrap; gap:8px">
                    <div style="display:flex; align-items:center; gap:10px">
                      <strong style="color:#10b981; font-size:15px">📍 ${esc(sg.bairro)}</strong>
                      <span class="badge" style="background:rgba(16,185,129,0.12); color:#059669; font-weight:750; border:1px solid rgba(16,185,129,0.25)">
                        ${pList.length} ${pList.length === 1 ? 'pedido' : 'pedidos'} · ${brl(sgTotal)}
                      </span>
                    </div>
                    <label style="cursor:pointer;font-size:12px;display:flex;align-items:center;gap:6px;font-weight:600;color:#17233d">
                      <input type="checkbox" onchange="const cb=this.closest('.logistics-neighborhood').querySelectorAll('.routeOrder'); cb.forEach(c => c.checked = this.checked); updateDelivSelectionCounter()">
                      Selecionar todos deste bairro
                    </label>
                  </div>
                  <div class="actions" style="display:grid; grid-template-columns:repeat(auto-fill, minmax(280px, 1fr)); gap:10px">
                    ${pList.map(p => `
                      <label class="card logistics-order" style="display:flex; align-items:flex-start; gap:10px; cursor:pointer; padding:12px; background:#ffffff; border:1px solid #e2e8f0; border-radius:10px; box-shadow:0 2px 6px rgba(6,26,79,0.03)">
                        <input type="checkbox" class="load-order routeOrder" value="${p.id}" data-total="${p.total || 0}" onchange="updateDelivSelectionCounter()" style="margin-top:3px">
                        <div style="flex:1; font-size:12px; line-height:1.4">
                          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:2px">
                            <strong style="font-size:13px; color:#061a4f">${esc(p.numero)}</strong>
                            <strong class="orange" style="font-size:12px; color:var(--xv-orange,#fd5e02)">${brl(p.total)}</strong>
                          </div>
                          <div style="font-weight:700; color:#1e293b">${esc(p.nome_fantasia || p.razao_social)}</div>
                          <div class="muted" style="font-size:11px; margin-top:2px; color:#64748b">
                            📍 ${esc(p.endereco || sg.bairro)}
                          </div>
                          <div style="font-size:11px; margin-top:2px; color:#dc2626; font-weight:750">
                            👤 ${esc(p.operador_nome || 'N/A')}${p.origem === 'BALCAO' ? ' · <strong style="color:#7c3aed">🏪 Balcão — Entrega</strong>' : (activeGrupo === 'TODOS' ? ` · <span style="color:#64748b; font-weight:normal">${esc(p.origem)}</span>` : '')}
                          </div>
                        </div>
                      </label>
                    `).join('')}
                  </div>
                </div>
              `;
          }).join('');

          return hasAny ? html : '<div class="empty-state">Nenhum pedido em separação para este filtro ou canal.</div>';
        })()}
        </div>

        <!-- Central Depot Configuration Panel -->
        <div class="panel" style="margin-top:24px">
          <div class="panel-title">
            <div>
              <h3>📍 Ponto de Partida e Roteirização Inteligente (OpenStreetMap)</h3>
              <p class="muted">A rota mais curta pelas ruas reais é calculada automaticamente via <strong>OpenStreetMap</strong>.</p>
            </div>
          </div>
          <div class="form">
            <div class="field">
              <label>Latitude do Depósito</label>
              <input id="depotLatInput" placeholder="Ex: -23.550520" value="${esc(depotLat)}">
            </div>
            <div class="field">
              <label>Longitude do Depósito</label>
              <input id="depotLngInput" placeholder="Ex: -46.633308" value="${esc(depotLng)}">
            </div>
            <div class="actions">
              <button class="btn primary" onclick="saveDepotCoordinates()">Salvar Coordenadas</button>
            </div>
          </div>
        </div>
      ` : ''}

      ${activeTab === 'cronograma' ? `
        <!-- Weekly Delivery Schedule & Rules -->
        <div id="deliveryCronogramaPanel">
          <div class="grid" style="margin-bottom:18px">
            <div class="card" style="border-top:3px solid #1e3a8a">
              <small class="muted">Dias com Rotas Configuradas</small>
              <h2 style="color:#60a5fa;margin:4px 0">${activeDaysCount} <span style="font-size:15px;color:var(--muted)">/ ${schedule.length}</span></h2>
              <small class="muted">Dias ativos na semana</small>
            </div>
            <div class="card" style="border-top:3px solid #3b82f6">
              <small class="muted">Bairros Únicos em Dias Ativos</small>
              <h2 style="color:#3b82f6;margin:4px 0">${totalBairrosCronograma}</h2>
              <small class="muted">de ${cityBairros.length} cadastrados na cidade</small>
            </div>
            <div class="card" style="border-top:3px solid #8b5cf6">
              <small class="muted">Motoristas Ativos no Sistema</small>
              <h2 style="color:#8b5cf6;margin:4px 0">${drivers.length}</h2>
              <small class="muted">Entregadores cadastrados</small>
            </div>
          </div>

          <div class="panel">
            <div class="panel-title" style="margin-bottom:14px; flex-wrap:wrap; gap:12px; align-items:center; justify-content:space-between">
              <div>
                <h3 style="margin:0">📅 Cronograma Semanal de Entregas por Bairros e Motoristas</h3>
                <p class="muted" style="margin-top:4px; max-width:850px">
                  Defina quais bairros são atendidos em cada dia da semana, ative ou pause dias opcionais e selecione o motorista responsável por cada rota. Esta configuração orienta automaticamente a <strong>previsão de entrega na Loja Online</strong>.
                </p>
              </div>
              <div style="display:flex; gap:8px; flex-wrap:wrap">
                <button class="btn" style="background:#ffffff; color:#000000; border:1px solid #dce4ef; font-weight:700" onclick="initDefaultDeliverySchedule()">
                  ⚡ Inicializar Semana Padrão (Seg a Sáb)
                </button>
                <button class="btn" style="background:#ffffff; color:#000000; border:1px solid #dce4ef; font-weight:700" onclick="addDeliveryDayModal()">
                  + Adicionar Dia / Rota
                </button>
                <button class="btn primary cronograma-save-btn" style="background:#082b78; border-color:#1e3a8a; color:#ffffff; font-weight:800" onclick="saveDeliveryRoutesSchedule()">
                  💾 Salvar Cronograma Completo e Regras
                </button>
              </div>
            </div>

            ${schedule.length > 0 && activeDaysCount === 0 ? `
              <div class="cronograma-coverage-alert cronograma-coverage-warn">
                <strong>⚠ Todos os dias da semana estão desativados.</strong>
                <span>Nenhum bairro terá entrega ativa na Loja Online até que ao menos um dia seja ativado.</span>
              </div>
            ` : ''}

            ${uncoveredBairros.length > 0 ? `
              <div class="cronograma-coverage-alert">
                <div>
                  <strong>ℹ ${uncoveredBairros.length} bairro(s) cadastrado(s) sem nenhum dia ativo no cronograma:</strong>
                  <div class="cronograma-uncovered-list">${uncoveredBairros.map(b => `<span class="badge cronograma-uncovered-chip">${esc(b)}</span>`).join('')}</div>
                </div>
              </div>
            ` : ''}

            <div style="margin-bottom:18px; padding:16px; background:#ffffff; border:1px solid #dce4ef; border-left:4px solid #021d60; border-radius:10px; box-shadow:0 2px 8px rgba(6,26,79,0.04)">
              <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-bottom:12px">
                <div>
                  <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap">
                    <strong style="font-size:15px; color:#061a4f">🏙️ Lista Pré-Determinada de Bairros — Governador Valadares - MG</strong>
                    <span class="badge" style="background:#eff6ff; color:#1e3a8a; border:1px solid #bfdbfe; font-weight:800">${cityBairros.length} bairros cadastrados</span>
                  </div>
                  <small class="muted" style="display:block; margin-top:3px; color:#64748b">
                    Crie e edite aqui todos os bairros oficiais da cidade. Esta lista abastece o Cronograma Semanal, o cadastro da Loja Online e todos os cadastros de clientes.
                  </small>
                </div>
                <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center">
                  <input id="newCityBairroInput" class="field-input" style="margin:0; width:230px; padding:7px 12px; font-size:13px; background:#fff; border:1px solid #cbd5e1; color:#061a4f" placeholder="Novo bairro de Gov. Valadares..." onkeydown="if(event.key==='Enter'){event.preventDefault();addCityBairroFromDash()}">
                  <button type="button" class="btn primary" style="padding:7px 14px; font-size:12.5px; font-weight:800" onclick="addCityBairroFromDash()">+ Cadastrar Bairro</button>
                  <input id="filterCityBairrosInput" class="field-input search" style="margin:0; width:190px; padding:7px 12px; font-size:12.5px; background:#f8fafc; border:1px solid #cbd5e1; color:#061a4f" placeholder="🔍 Filtrar bairros..." oninput="filterCityBairrosChips(this.value)">
                </div>
              </div>
              <div id="cityBairrosChipsContainer" style="display:flex; gap:6px; flex-wrap:wrap; max-height:175px; overflow-y:auto; padding:6px 2px">
                ${cityBairros.map(b => `<span class="badge city-bairro-chip" data-bname="${esc(b.toLowerCase())}" style="display:inline-flex; align-items:center; gap:6px; background:#f8fafc; color:#061a4f; border:1px solid #cbd5e1; font-weight:700; font-size:11.5px; padding:4px 9px; border-radius:6px"><span style="cursor:pointer" title="Clique para adicionar ao dia ativo do cronograma" onclick="appendBairroToActiveDay(parseJsonArg('${jsonArg(b)}'))">📍 ${esc(b)}</span><button type="button" title="Editar nome do bairro" onclick="renameCityBairroModal(parseJsonArg('${jsonArg(b)}'))" style="background:none;border:none;cursor:pointer;padding:0 2px;font-size:11px;color:#0284c7">✏️</button><button type="button" title="Remover bairro da lista" onclick="deleteCityBairro(parseJsonArg('${jsonArg(b)}'))" style="background:none;border:none;cursor:pointer;padding:0 2px;font-size:11px;color:#ef4444;font-weight:800">✕</button></span>`).join('')}
              </div>
            </div>

            ${schedule.length === 0 ? `
              <div class="card" style="text-align:center; padding:36px; border:2px dashed var(--border); background:rgba(255,255,255,0.01); border-radius:10px">
                <div style="font-size:42px; margin-bottom:12px">🚚📅</div>
                <h3 style="margin:0 0 6px">Nenhum dia ou cronograma semanal configurado ainda</h3>
                <p class="muted" style="max-width:540px; margin:0 auto 18px; font-size:13px">
                  Crie as rotas de entrega por dia da semana para definir os bairros atendidos e designar os motoristas responsáveis.
                </p>
                <div style="display:flex; justify-content:center; gap:12px; flex-wrap:wrap">
                  <button class="btn primary" style="background:linear-gradient(135deg,#021d60,#082b78); border:1px solid #1e3a8a; color:#fff; font-size:14px; padding:10px 20px; font-weight:700" onclick="initDefaultDeliverySchedule()">
                    ⚡ Criar Cronograma Semanal Padrão (Segunda a Sábado)
                  </button>
                  <button class="btn" style="font-size:14px; padding:10px 20px; font-weight:700" onclick="addDeliveryDayModal()">
                    + Adicionar Dia Personalizado
                  </button>
                </div>
              </div>
            ` : `
              <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(320px, 1fr)); gap:16px;">
                ${schedule.map((item, index) => {
          const isAtivo = item.ativo !== false;
          return `
                    <div class="card ${isAtivo ? '' : 'cronograma-day-inactive'}" style="border-top:4px solid ${isAtivo ? '#1e3a8a' : '#94a3b8'}; background:${isAtivo ? 'rgba(8,43,120,0.06)' : '#f8fafc'}; display:flex; flex-direction:column; justify-content:space-between">
                      <div>
                        <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap; margin-bottom:10px">
                          <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap">
                            <strong style="color:#021D60">📅 ${esc(item.dia_nome || ('Dia ' + item.dia))}</strong>
                            <span class="badge" style="background:#eff6ff; color:#1e3a8a; border:1px solid #bfdbfe">${(item.bairros || []).length} bairros</span>
                            ${!isAtivo ? '<span class="badge cronograma-inactive-badge">Inativo (Opcional)</span>' : ''}
                          </div>
                          <div style="display:flex; align-items:center; gap:8px">
                            <label class="cronograma-day-toggle" title="Ativar ou pausar este dia na previsão da Loja Online">
                              <input type="checkbox" ${isAtivo ? 'checked' : ''} onchange="toggleDeliveryDayActive(${index}, this.checked)">
                              <span>${isAtivo ? 'Ativo' : 'Inativo'}</span>
                            </label>
                            <button class="btn" style="padding:4px 8px; color:#ef4444; border-color:#ef4444" onclick="removeDeliveryDay(${index})">
                              ✕ Remover
                            </button>
                          </div>
                        </div>

                        <div class="field" style="margin-bottom:12px">
                          <label style="font-weight:700">🚚 Motorista Responsável pela Rota</label>
                          <select id="deliv_driver_${index}" class="field-input" style="width:100%" onchange="updateDeliveryDriverInSchedule(${index}, this.value)">
                            <option value="">-- Selecione ou Deixe sem motorista fixo --</option>
                            ${drivers.map(d => `<option value="${d.id}" ${item.motorista_id === d.id ? 'selected' : ''}>👤 ${esc(d.nome)} (${esc(d.email)})</option>`).join('')}
                          </select>
                        </div>

                        <div class="field">
                          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:6px; margin-bottom:4px">
                            <label style="font-weight:700">📍 Bairros Atendidos (Lista Pré-Determinada)</label>
                            <button type="button" class="btn" style="padding:4px 10px; font-weight:800; background:#eff6ff; color:#1e3a8a; border:1px solid #bfdbfe" onclick="openDayBairrosPickerModal(${index})">📋 Marcar / Desmarcar da Lista</button>
                          </div>
                          <select id="deliv_select_bairro_${index}" class="field-input" style="width:100%; margin-bottom:8px" onfocus="window._lastFocusedDayIndex = ${index}" onchange="if(this.value){addBairroToScheduleDay(${index}, this.value);this.value='';}"><option value="">+ Escolher bairro da lista de Governador Valadares - MG...</option>${cityBairros.filter(b => !(item.bairros || []).some(eb => eb.toLowerCase() === b.toLowerCase())).map(b => `<option value="${esc(b)}">${esc(b)}</option>`).join('')}</select><div id="deliv_bairros_chips_${index}" onclick="window._lastFocusedDayIndex = ${index}" style="min-height:74px; padding:8px; background:#ffffff; border:1px solid #cbd5e1; border-radius:8px; display:flex; flex-wrap:wrap; gap:6px; align-content:flex-start">${(item.bairros || []).length ? (item.bairros || []).map(b => `<span class="badge" style="display:inline-flex; align-items:center; gap:5px; background:#eff6ff; color:#1e3a8a; border:1px solid #93c5fd; font-weight:700; padding:4px 8px; border-radius:6px">📍 ${esc(b)} <button type="button" title="Remover bairro deste dia" onclick="event.stopPropagation();removeBairroFromScheduleDay(${index}, parseJsonArg('${jsonArg(b)}'))" style="background:none;border:none;color:#ef4444;font-weight:800;cursor:pointer;padding:0 2px">✕</button></span>`).join('') : '<span class="muted" style="color:#64748b">Nenhum bairro selecionado. Escolha na lista acima ou clique em "Marcar / Desmarcar da Lista".</span>'}</div>
                        </div>
                      </div>

                      <div style="margin-top:10px; color:var(--muted); display:flex; justify-content:space-between; align-items:center">
                        <div>
                          ${item.motorista_nome ? `Motorista atual: <strong>${esc(item.motorista_nome)}</strong>` : 'Nenhum motorista designado no momento'}
                        </div>
                      </div>
                    </div>
                  `;
        }).join('')}
              </div>
            `}

            <!-- Regras de Corte, Retirada e Alertas da Loja Online -->
            <div class="panel cronograma-rules-panel" style="margin-top:20px">
              <div class="panel-title" style="margin-bottom:14px">
                <div>
                  <h3 style="margin:0">⚙️ Regras de Corte, Retirada e Alertas da Loja Online</h3>
                  <p class="muted" style="margin-top:4px">Configure os horários limite de entrega no mesmo dia, rotas fixas, retirada no balcão e revisão proativa.</p>
                </div>
              </div>
              <div class="cronograma-rules-grid">
                <div class="card cronograma-rule-card">
                  <div class="cronograma-rule-head">
                    <strong>⚡ Atendimento Diário (Mesmo Dia)</strong>
                    <label class="cronograma-day-toggle">
                      <input type="checkbox" id="cfg_same_day_enabled" ${deliverySettings.same_day_enabled ? 'checked' : ''} onchange="syncCronogramaSettingsFromDom(true)">
                      <span>${deliverySettings.same_day_enabled ? 'Ativo' : 'Inativo'}</span>
                    </label>
                  </div>
                  <p class="muted" style="margin:6px 0 12px">Aplica-se aos bairros presentes em todos os dias ativos (ex.: Centro, São Geraldo e Vila Mariana).</p>
                  <div class="field" style="margin-bottom:10px">
                    <label for="cfg_same_day_cutoff_weekday">Horário de corte Seg–Sex (HH:MM)</label>
                    <input type="time" id="cfg_same_day_cutoff_weekday" class="field-input" value="${esc(deliverySettings.same_day_cutoff_weekday)}" onchange="syncCronogramaSettingsFromDom(true)" oninput="syncCronogramaSettingsFromDom(true)">
                  </div>
                  <div class="field">
                    <label for="cfg_same_day_cutoff_saturday">Horário de corte Sábado (HH:MM)</label>
                    <input type="time" id="cfg_same_day_cutoff_saturday" class="field-input" value="${esc(deliverySettings.same_day_cutoff_saturday)}" onchange="syncCronogramaSettingsFromDom(true)" oninput="syncCronogramaSettingsFromDom(true)">
                  </div>
                </div>

                <div class="card cronograma-rule-card">
                  <div class="cronograma-rule-head">
                    <strong>🚚 Demais Bairros (Rotas Fixas)</strong>
                  </div>
                  <p class="muted" style="margin:6px 0 12px">Pedidos realizados após este horário no dia operacional anterior passam para o próximo dia da rota do bairro.</p>
                  <div class="field">
                    <label for="cfg_fixed_route_prev_day_cutoff">Horário de corte dia operacional anterior (HH:MM)</label>
                    <input type="time" id="cfg_fixed_route_prev_day_cutoff" class="field-input" value="${esc(deliverySettings.fixed_route_prev_day_cutoff)}" onchange="syncCronogramaSettingsFromDom(true)" oninput="syncCronogramaSettingsFromDom(true)">
                  </div>
                </div>

                <div class="card cronograma-rule-card">
                  <div class="cronograma-rule-head">
                    <strong>🏪 Modalidade Retirada na Loja Online</strong>
                    <label class="cronograma-day-toggle">
                      <input type="checkbox" id="cfg_pickup_enabled" ${deliverySettings.pickup_enabled ? 'checked' : ''} onchange="syncCronogramaSettingsFromDom(true)">
                      <span>Permitir Retirada</span>
                    </label>
                  </div>
                  <div class="field" style="margin:10px 0">
                    <label for="cfg_pickup_hours_text">Dias e Horários de Funcionamento para Retirada</label>
                    <input type="text" id="cfg_pickup_hours_text" class="field-input" maxlength="500" value="${esc(deliverySettings.pickup_hours_text)}" oninput="syncCronogramaSettingsFromDom(true)">
                  </div>
                  <div class="field">
                    <label for="cfg_pickup_address_note">Observação adicional para o cliente</label>
                    <textarea id="cfg_pickup_address_note" class="field-input" rows="2" maxlength="500" oninput="syncCronogramaSettingsFromDom(true)">${esc(deliverySettings.pickup_address_note)}</textarea>
                  </div>
                </div>

                <div class="card cronograma-rule-card">
                  <div class="cronograma-rule-head">
                    <strong>🔔 Alerta Proativo de Revisão</strong>
                    <label class="cronograma-day-toggle">
                      <input type="checkbox" id="cfg_review_alert_enabled" ${deliverySettings.review_alert_enabled ? 'checked' : ''} onchange="syncCronogramaSettingsFromDom(true)">
                      <span>${deliverySettings.review_alert_enabled ? 'Ativo' : 'Inativo'}</span>
                    </label>
                  </div>
                  <div class="field" style="margin:10px 0">
                    <label for="cfg_review_alert_interval_min">Intervalo de verificação (min)</label>
                    <input type="number" id="cfg_review_alert_interval_min" class="field-input" min="1" max="1440" value="${esc(deliverySettings.review_alert_interval_min)}" oninput="syncCronogramaSettingsFromDom(true)">
                  </div>
                  <div style="display:grid; grid-template-columns:1fr 1fr; gap:10px">
                    <div class="field">
                      <label for="cfg_review_alert_time_weekday">Reforço Seg–Sex</label>
                      <input type="time" id="cfg_review_alert_time_weekday" class="field-input" value="${esc(deliverySettings.review_alert_time_weekday)}" onchange="syncCronogramaSettingsFromDom(true)" oninput="syncCronogramaSettingsFromDom(true)">
                    </div>
                    <div class="field">
                      <label for="cfg_review_alert_time_saturday">Reforço Sábado</label>
                      <input type="time" id="cfg_review_alert_time_saturday" class="field-input" value="${esc(deliverySettings.review_alert_time_saturday)}" onchange="syncCronogramaSettingsFromDom(true)" oninput="syncCronogramaSettingsFromDom(true)">
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <!-- Painel de Feriados da Loja Física com Calendário Real Interativo -->
            <div class="panel" style="margin-top:20px">
              <div class="panel-title" style="margin-bottom:14px; flex-wrap:wrap; gap:12px">
                <div>
                  <h3 style="margin:0">🗓️ Feriados da Loja Física (Calendário Interativo)</h3>
                  <p class="muted" style="margin-top:4px">Clique em qualquer dia no calendário ou digite a data manualmente para bloquear entregas em feriados. Você pode pausar um feriado individualmente sem precisar apagá-lo.</p>
                </div>
                <label class="cronograma-day-toggle">
                  <input type="checkbox" id="cfg_holidays_enabled" ${deliverySettings.holidays_enabled ? 'checked' : ''} onchange="syncCronogramaSettingsFromDom(true)">
                  <span>Habilitar bloqueio de feriados</span>
                </label>
              </div>
              <div id="holidayCalendarSectionHost">
                ${renderHolidayCalendarPanelHtml()}
              </div>
            </div>

            <div class="actions" style="margin-top:20px; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:12px">
              <button class="btn" style="background:#ffffff; color:#000000; border:1px solid #dce4ef; font-weight:700" onclick="addDeliveryDayModal()">
                + Adicionar Outro Dia ao Cronograma
              </button>
              <button class="btn primary cronograma-save-btn" style="background:#082b78; border-color:#1e3a8a; color:#ffffff; padding:10px 20px; font-weight:800" onclick="saveDeliveryRoutesSchedule()">
                💾 Salvar Cronograma Completo e Regras
              </button>
            </div>
          </div>
        </div>
      ` : ''}

      ${activeTab === 'historico' ? `
        <!-- Created Routes History Table -->
        <div class="panel">
          <div class="panel-title">
            <div>
              <h3>📋 Histórico de Rotas Criadas</h3>
              <p class="muted">Acompanhe as viagens de entrega geradas, motoristas designados, paradas e status de entrega.</p>
            </div>
            <button class="btn" onclick="renderDeliveryRoutesDashboardContent()">↻ Atualizar</button>
          </div>
          <div class="tablewrap">
            <table class="table">
              <thead>
                <tr>
                  <th>Data</th>
                  <th>Motorista Designado</th>
                  <th>Status</th>
                  <th>Paradas / Pedidos</th>
                  <th>Distância / Tempo</th>
                </tr>
              </thead>
              <tbody>
                ${routesList.map(x => {
          let ids = [];
          try { ids = JSON.parse(x.sequencia_json || '[]'); } catch { }
          const meta = x.distance_km != null ? `${x.distance_km} km ${x.estimated_minutes ? `· ~${x.estimated_minutes} min` : ''}` : '-';
          return `
                    <tr>
                      <td>${esc(x.data)}</td>
                      <td><strong>👤 ${esc(x.motorista_nome || 'Sem motorista')}</strong></td>
                      <td>
                        <span class="badge" style="${x.status === 'CONCLUIDA' ? 'background:rgba(16,185,129,0.15);color:#10b981;border:1px solid rgba(16,185,129,0.3)' : 'background:rgba(59,130,246,0.15);color:#3b82f6;border:1px solid rgba(59,130,246,0.3)'}">
                          ${esc(x.status)}
                        </span>
                      </td>
                      <td>${ids.length} parada(s)</td>
                      <td><small class="muted">${meta}</small></td>
                    </tr>
                  `;
        }).join('') || '<tr><td colspan="5" class="empty-state">Nenhuma rota gerada ainda.</td></tr>'}
              </tbody>
            </table>
          </div>
        </div>
      ` : ''}

      ${activeTab === 'web_expedicao' ? renderWebExpedicaoTabHtml() : ''}
    `;

    updateDelivSelectionCounter();
    if (activeTab === 'web_expedicao') {
      updateWebExpSelectionBar();
    }
  } catch (e) {
    container.innerHTML = '<div class="panel"><p class="muted">Erro ao carregar dados: ' + esc(e.message) + '</p></div>';
  }
};

window.toggleDeliveryDayActive = function (index, checked) {
  if (!window._currentDeliverySchedule || !window._currentDeliverySchedule[index]) return;
  syncCronogramaSettingsFromDom(false);
  window._currentDeliverySchedule[index].ativo = Boolean(checked);
  window._cronogramaDirty = true;
  renderDeliveryRoutesDashboardContent({ keepLocalDraft: true });
};

window.syncCronogramaSettingsFromDom = function (markDirty = true) {
  if (!window._currentDeliverySettings) {
    window._currentDeliverySettings = buildDefaultDeliverySettings({});
  }
  const st = window._currentDeliverySettings;
  const elSameDay = document.getElementById('cfg_same_day_enabled');
  if (elSameDay) {
    st.same_day_enabled = Boolean(elSameDay.checked);
    const lbl = elSameDay.nextElementSibling;
    if (lbl) lbl.textContent = st.same_day_enabled ? 'Ativo' : 'Inativo';
  }
  const elCutWk = document.getElementById('cfg_same_day_cutoff_weekday');
  if (elCutWk && elCutWk.value) st.same_day_cutoff_weekday = elCutWk.value.trim();
  const elCutSat = document.getElementById('cfg_same_day_cutoff_saturday');
  if (elCutSat && elCutSat.value) st.same_day_cutoff_saturday = elCutSat.value.trim();
  const elFixedCut = document.getElementById('cfg_fixed_route_prev_day_cutoff');
  if (elFixedCut && elFixedCut.value) st.fixed_route_prev_day_cutoff = elFixedCut.value.trim();
  const elPickEn = document.getElementById('cfg_pickup_enabled');
  if (elPickEn) st.pickup_enabled = Boolean(elPickEn.checked);
  const elPickHrs = document.getElementById('cfg_pickup_hours_text');
  if (elPickHrs) st.pickup_hours_text = elPickHrs.value;
  const elPickNote = document.getElementById('cfg_pickup_address_note');
  if (elPickNote) st.pickup_address_note = elPickNote.value;
  const elRevEn = document.getElementById('cfg_review_alert_enabled');
  if (elRevEn) {
    st.review_alert_enabled = Boolean(elRevEn.checked);
    const lbl = elRevEn.nextElementSibling;
    if (lbl) lbl.textContent = st.review_alert_enabled ? 'Ativo' : 'Inativo';
  }
  const elRevInt = document.getElementById('cfg_review_alert_interval_min');
  if (elRevInt && elRevInt.value !== '') st.review_alert_interval_min = Number(elRevInt.value);
  const elRevWk = document.getElementById('cfg_review_alert_time_weekday');
  if (elRevWk && elRevWk.value) st.review_alert_time_weekday = elRevWk.value.trim();
  const elRevSat = document.getElementById('cfg_review_alert_time_saturday');
  if (elRevSat && elRevSat.value) st.review_alert_time_saturday = elRevSat.value.trim();
  const elHolEn = document.getElementById('cfg_holidays_enabled');
  if (elHolEn) st.holidays_enabled = Boolean(elHolEn.checked);
  if (markDirty) window._cronogramaDirty = true;
  return st;
};

function renderHolidayCalendarPanelHtml() {
  const todayIso = getLogisticsBrasiliaTodayIso();
  const [ty, tm] = todayIso.split('-').map(Number);
  if (typeof window._holidayCalYear !== 'number' || typeof window._holidayCalMonth !== 'number') {
    window._holidayCalYear = ty;
    window._holidayCalMonth = tm - 1;
  }
  const year = window._holidayCalYear;
  const monthIdx = window._holidayCalMonth;
  const selectedDate = window._holidaySelectedDate || todayIso;

  const monthNames = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
  const monthTitle = `${monthNames[monthIdx] || ''} / ${year}`;
  const firstDow = new Date(year, monthIdx, 1).getDay();
  const daysInMonth = new Date(year, monthIdx + 1, 0).getDate();

  const schedule = window._currentDeliverySchedule || [];
  const activeWeekdays = new Set();
  schedule.forEach(d => {
    if (d && d.ativo !== false) {
      const n = Number(d.dia);
      if (n >= 1 && n <= 6) activeWeekdays.add(n);
      if (n === 7 || n === 0) activeWeekdays.add(0);
    }
  });

  const holidays = Array.isArray(window._currentDeliverySettings?.holidays)
    ? [...window._currentDeliverySettings.holidays].sort((a, b) => a.data.localeCompare(b.data))
    : [];
  const holidayByDate = new Map(holidays.map(h => [h.data, h]));

  const cells = [];
  for (let i = 0; i < firstDow; i++) {
    cells.push('<div class="holiday-day-cell holiday-day-empty" aria-hidden="true"></div>');
  }
  for (let day = 1; day <= daysInMonth; day++) {
    const iso = `${year}-${String(monthIdx + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    const dow = new Date(year, monthIdx, day).getDay();
    const hol = holidayByDate.get(iso);
    const isToday = iso === todayIso;
    const isSelected = iso === selectedDate;
    const isInactiveWeekday = dow === 0 || (schedule.length > 0 && !activeWeekdays.has(dow));
    const cls = ['holiday-day-cell'];
    if (isToday) cls.push('holiday-day-today');
    if (isInactiveWeekday) cls.push('holiday-day-inactive-day');
    if (hol) {
      cls.push(hol.ativo !== false ? 'holiday-day-active' : 'holiday-day-disabled');
    }
    if (isSelected) cls.push('holiday-day-selected');
    const titleParts = [formatIsoDateBR(iso)];
    if (isToday) titleParts.push('Hoje');
    if (hol) titleParts.push(`${hol.descricao} (${hol.ativo !== false ? 'Loja Fechada' : 'Desabilitado'})`);
    else if (isInactiveWeekday) titleParts.push('Dia inativo / Domingo');
    cells.push(`
      <button type="button" class="${cls.join(' ')}" title="${esc(titleParts.join(' · '))}" onclick="selectHolidayCalendarDate('${iso}')">
        <span class="holiday-day-num">${day}</span>
        ${hol ? `<span class="holiday-day-dot" aria-hidden="true"></span>` : ''}
      </button>
    `);
  }

  const selectedHol = holidayByDate.get(selectedDate);

  return `
    <div class="holiday-panel-layout">
      <div class="holiday-calendar-box">
        <div class="holiday-calendar-header">
          <div class="holiday-cal-nav-group">
            <button type="button" class="btn" onclick="holidayCalChangeMonth(-1)">◀ Mês anterior</button>
            <button type="button" class="btn" onclick="holidayCalGoToday()">Hoje</button>
            <button type="button" class="btn" onclick="holidayCalChangeMonth(1)">Próximo mês ▶</button>
          </div>
          <strong class="holiday-cal-title">${esc(monthTitle)}</strong>
        </div>

        <div class="holiday-calendar-wrap">
          <div class="holiday-calendar-grid">
            <div class="holiday-weekday-head">Dom</div>
            <div class="holiday-weekday-head">Seg</div>
            <div class="holiday-weekday-head">Ter</div>
            <div class="holiday-weekday-head">Qua</div>
            <div class="holiday-weekday-head">Qui</div>
            <div class="holiday-weekday-head">Sex</div>
            <div class="holiday-weekday-head">Sáb</div>
            ${cells.join('')}
          </div>
        </div>

        <div class="holiday-legend">
          <span><i class="holiday-legend-swatch swatch-today"></i> Hoje</span>
          <span><i class="holiday-legend-swatch swatch-active"></i> Feriado Ativo (Loja Fechada)</span>
          <span><i class="holiday-legend-swatch swatch-disabled"></i> Feriado Inativo (Desabilitado)</span>
          <span><i class="holiday-legend-swatch swatch-inactive"></i> Domingo / Dia Inativo</span>
        </div>
      </div>

      <div class="holiday-form-box">
        <div class="card" style="margin-bottom:14px">
          <strong style="display:block; margin-bottom:10px; color:#061a4f">➕ Cadastrar Feriado</strong>
          <div class="field" style="margin-bottom:10px">
            <label for="newHolidayDate">Data do feriado</label>
            <input type="date" id="newHolidayDate" class="field-input" value="${esc(selectedDate)}" onchange="window._holidaySelectedDate = this.value">
          </div>
          <div class="field" style="margin-bottom:10px">
            <label for="newHolidayDesc">Descrição do feriado</label>
            <input type="text" id="newHolidayDesc" class="field-input" maxlength="120" value="${esc(selectedHol ? selectedHol.descricao : '')}" placeholder="Ex.: Dia do Trabalho, Aniversário da Cidade..." onkeydown="if(event.key==='Enter'){event.preventDefault();addHolidayToDraft();}">
          </div>
          <button type="button" class="btn primary" style="width:100%; font-weight:800" onclick="addHolidayToDraft()">+ Adicionar Feriado</button>
          ${selectedHol ? `<small class="muted" style="display:block; margin-top:8px">Data selecionada já cadastrada (${selectedHol.ativo !== false ? 'Ativo' : 'Inativo'}). Salvar aqui atualiza a descrição.</small>` : ''}
        </div>

        <div class="card">
          <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; margin-bottom:10px">
            <strong style="color:#061a4f">📋 Feriados Cadastrados (${holidays.length})</strong>
          </div>
          ${holidays.length === 0 ? '<div class="empty-state" style="padding:16px">Nenhum feriado cadastrado ainda.</div>' : `
            <div class="holiday-list">
              ${holidays.map(h => `
                <div class="holiday-list-item ${h.ativo !== false ? '' : 'is-disabled'}">
                  <div class="holiday-list-info">
                    <strong>${esc(formatIsoDateBR(h.data) || h.data)}</strong>
                    <span class="muted">(${esc(getIsoWeekdayNameBR(h.data))})</span>
                    <div>${esc(h.descricao || 'Feriado')}</div>
                  </div>
                  <div class="holiday-list-actions">
                    <label class="cronograma-day-toggle" title="Ativar ou desabilitar este feriado sem apagar">
                      <input type="checkbox" ${h.ativo !== false ? 'checked' : ''} onchange="toggleHolidayInDraft('${esc(h.data)}', this.checked)">
                      <span>${h.ativo !== false ? 'Ativo' : 'Inativo'}</span>
                    </label>
                    <button type="button" class="btn" style="color:#ef4444; border-color:#ef4444; padding:4px 10px" onclick="removeHolidayFromDraft('${esc(h.data)}')">Remover</button>
                  </div>
                </div>
              `).join('')}
            </div>
          `}
        </div>
      </div>
    </div>
  `;
}

window.rerenderHolidayCalendarHost = function () {
  const host = document.getElementById('holidayCalendarSectionHost');
  if (host) host.innerHTML = renderHolidayCalendarPanelHtml();
};

window.holidayCalChangeMonth = function (delta) {
  const todayIso = getLogisticsBrasiliaTodayIso();
  const [ty, tm] = todayIso.split('-').map(Number);
  let y = typeof window._holidayCalYear === 'number' ? window._holidayCalYear : ty;
  let m = typeof window._holidayCalMonth === 'number' ? window._holidayCalMonth : (tm - 1);
  m += Number(delta || 0);
  while (m < 0) { m += 12; y -= 1; }
  while (m > 11) { m -= 12; y += 1; }
  window._holidayCalYear = y;
  window._holidayCalMonth = m;
  rerenderHolidayCalendarHost();
};

window.holidayCalGoToday = function () {
  const todayIso = getLogisticsBrasiliaTodayIso();
  const [ty, tm] = todayIso.split('-').map(Number);
  window._holidayCalYear = ty;
  window._holidayCalMonth = tm - 1;
  window._holidaySelectedDate = todayIso;
  rerenderHolidayCalendarHost();
};

window.selectHolidayCalendarDate = function (isoDate) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(isoDate || ''))) return;
  window._holidaySelectedDate = isoDate;
  rerenderHolidayCalendarHost();
  const descInp = document.getElementById('newHolidayDesc');
  if (descInp) descInp.focus();
};

window.addHolidayToDraft = function () {
  const dateInp = document.getElementById('newHolidayDate');
  const descInp = document.getElementById('newHolidayDesc');
  const iso = String(dateInp?.value || '').trim();
  const desc = String(descInp?.value || '').trim() || 'Feriado';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) {
    return toast('Informe uma data válida no formato AAAA-MM-DD.', true);
  }
  if (!window._currentDeliverySettings) {
    window._currentDeliverySettings = buildDefaultDeliverySettings({});
  }
  const list = Array.isArray(window._currentDeliverySettings.holidays)
    ? [...window._currentDeliverySettings.holidays]
    : [];
  const idx = list.findIndex(h => h.data === iso);
  if (idx >= 0) {
    list[idx] = { data: iso, descricao: desc.slice(0, 120), ativo: true };
  } else {
    list.push({ data: iso, descricao: desc.slice(0, 120), ativo: true });
  }
  list.sort((a, b) => a.data.localeCompare(b.data));
  window._currentDeliverySettings.holidays = list;
  window._holidaySelectedDate = iso;
  window._cronogramaDirty = true;
  rerenderHolidayCalendarHost();
  toast(`Feriado em ${formatIsoDateBR(iso)} adicionado ao rascunho. Clique em Salvar para confirmar.`);
};

window.toggleHolidayInDraft = function (isoDate, checked) {
  if (!window._currentDeliverySettings || !Array.isArray(window._currentDeliverySettings.holidays)) return;
  const item = window._currentDeliverySettings.holidays.find(h => h.data === isoDate);
  if (!item) return;
  item.ativo = Boolean(checked);
  window._cronogramaDirty = true;
  rerenderHolidayCalendarHost();
};

window.removeHolidayFromDraft = function (isoDate) {
  if (!window._currentDeliverySettings || !Array.isArray(window._currentDeliverySettings.holidays)) return;
  window._currentDeliverySettings.holidays = window._currentDeliverySettings.holidays.filter(h => h.data !== isoDate);
  window._cronogramaDirty = true;
  rerenderHolidayCalendarHost();
  toast(`Feriado de ${formatIsoDateBR(isoDate) || isoDate} removido do rascunho.`);
};

window.initDefaultDeliverySchedule = async function () {
  window._currentDeliverySchedule = [
    { dia: 1, dia_nome: 'Segunda-feira', ativo: true, motorista_id: null, motorista_nome: null, bairros: [] },
    { dia: 2, dia_nome: 'Terça-feira', ativo: true, motorista_id: null, motorista_nome: null, bairros: [] },
    { dia: 3, dia_nome: 'Quarta-feira', ativo: true, motorista_id: null, motorista_nome: null, bairros: [] },
    { dia: 4, dia_nome: 'Quinta-feira', ativo: true, motorista_id: null, motorista_nome: null, bairros: [] },
    { dia: 5, dia_nome: 'Sexta-feira', ativo: true, motorista_id: null, motorista_nome: null, bairros: [] },
    { dia: 6, dia_nome: 'Sábado', ativo: false, motorista_id: null, motorista_nome: null, bairros: [] }
  ];
  window._deliveryActiveTab = 'cronograma';
  try {
    await api('/api/logistics/delivery-routes-config', {
      method: 'POST',
      body: JSON.stringify({
        items: window._currentDeliverySchedule,
        schedule: window._currentDeliverySchedule
      })
    });
    window._cronogramaDirty = false;
    Realtime.emit('delivery_routes_changed');
    toast('Semana padrão (Segunda a Sábado — Sábado opcional inativo) criada e salva com sucesso!');
  } catch (e) {
    toast('Semana padrão criada.');
  }
  await renderDeliveryRoutesDashboardContent();
};

window.addDeliveryDayModal = function () {
  const days = [
    { id: 1, nome: 'Segunda-feira' },
    { id: 2, nome: 'Terça-feira' },
    { id: 3, nome: 'Quarta-feira' },
    { id: 4, nome: 'Quinta-feira' },
    { id: 5, nome: 'Sexta-feira' },
    { id: 6, nome: 'Sábado' },
    { id: 7, nome: 'Domingo' }
  ];
  const drivers = window._currentDeliveryDrivers || [];
  modal('Adicionar Dia ao Cronograma de Entregas', `
    <form id="addDeliveryDayForm" class="form">
      <div class="field">
        <label>Dia da Semana</label>
        <select name="dia" required>
          ${days.map(d => `<option value="${d.id}" data-nome="${d.nome}">${d.nome}</option>`).join('')}
        </select>
      </div>
      <div class="field">
        <label>Motorista Responsável (opcional)</label>
        <select name="motorista_id">
          <option value="">-- Sem motorista fixo no momento --</option>
          ${drivers.map(d => `<option value="${d.id}">👤 ${esc(d.nome)} (${esc(d.email)})</option>`).join('')}
        </select>
      </div>
      <div class="field" style="grid-column:1/-1">
        <label>Bairros Atendidos (Lista Pré-Determinada — Governador Valadares - MG)</label>
        <input type="text" class="field-input search" style="margin-bottom:8px;width:100%" placeholder="🔍 Filtrar bairro na lista..." oninput="const q=this.value.toLowerCase().trim();document.querySelectorAll('#addDayBairrosChecklist .add-day-bairro-opt').forEach(el=>{el.style.display=!q||el.dataset.bname.includes(q)?'inline-flex':'none'})"><div id="addDayBairrosChecklist" style="max-height:220px;overflow-y:auto;padding:10px;border:1px solid #cbd5e1;border-radius:8px;background:#f8fafc;display:flex;flex-wrap:wrap;gap:6px">${(window._cityBairrosList || []).map(b => `<label class="add-day-bairro-opt badge" data-bname="${esc(b.toLowerCase())}" style="cursor:pointer;display:inline-flex;align-items:center;gap:5px;padding:5px 10px;background:#ffffff;color:#061a4f;border:1px solid #cbd5e1;border-radius:6px;font-weight:700;font-size:12px"><input type="checkbox" class="add-day-bairro-cb" value="${esc(b)}"> ${esc(b)}</label>`).join('')}</div>
      </div>
      <div class="actions">
        <button type="button" class="btn" onclick="closeModal()">Cancelar</button>
        <button class="btn primary">Adicionar Dia</button>
      </div>
    </form>
  `);
  $('#addDeliveryDayForm').onsubmit = async e => {
    e.preventDefault();
    const selDay = e.currentTarget.querySelector('select[name="dia"]');
    const diaNum = Number(selDay.value);
    const diaNome = selDay.selectedOptions[0]?.getAttribute('data-nome') || 'Dia ' + diaNum;
    const driverId = e.currentTarget.querySelector('select[name="motorista_id"]').value || null;
    const drv = drivers.find(d => d.id === driverId);
    const bairros = [...e.currentTarget.querySelectorAll('.add-day-bairro-cb:checked')].map(cb => cb.value.trim()).filter(Boolean);

    if (!window._currentDeliverySchedule) window._currentDeliverySchedule = [];
    window._currentDeliverySchedule.push({
      dia: diaNum,
      dia_nome: diaNome,
      ativo: diaNum !== 6,
      motorista_id: driverId,
      motorista_nome: drv ? drv.nome : null,
      bairros
    });
    window._deliveryActiveTab = 'cronograma';
    try {
      await api('/api/logistics/delivery-routes-config', {
        method: 'POST',
        body: JSON.stringify({
          items: window._currentDeliverySchedule,
          schedule: window._currentDeliverySchedule
        })
      });
      Realtime.emit('delivery_routes_changed');
    } catch (err) { }
    closeModal();
    toast(`Dia ${diaNome} adicionado ao cronograma!`);
    await renderDeliveryRoutesDashboardContent({ keepLocalDraft: Boolean(window._cronogramaDirty) });
  };
};

window.removeDeliveryDay = async function (index) {
  if (!window._currentDeliverySchedule || !window._currentDeliverySchedule[index]) return;
  const dayName = window._currentDeliverySchedule[index].dia_nome || 'este dia';
  if (!confirm(`Remover ${dayName} do cronograma de entregas?`)) return;
  window._currentDeliverySchedule.splice(index, 1);
  try {
    await api('/api/logistics/delivery-routes-config', {
      method: 'POST',
      body: JSON.stringify({
        items: window._currentDeliverySchedule,
        schedule: window._currentDeliverySchedule
      })
    });
    Realtime.emit('delivery_routes_changed');
  } catch (err) { }
  toast(`${dayName} removido do cronograma.`);
  await renderDeliveryRoutesDashboardContent({ keepLocalDraft: Boolean(window._cronogramaDirty) });
};

window.addCityBairroFromDash = async function () { const inp = document.getElementById('newCityBairroInput'); const val = (inp?.value || '').trim(); if (!val) return toast('Digite o nome do bairro de Governador Valadares - MG para cadastrar.'); try { const res = await api('/api/city-bairros', { method: 'POST', body: JSON.stringify({ action: 'add', bairro: val }) }); window._cityBairrosList = res.items || []; if (inp) inp.value = ''; toast(`Bairro "${val}" adicionado à lista oficial de Governador Valadares - MG!`); await renderDeliveryRoutesDashboardContent({ keepLocalDraft: Boolean(window._cronogramaDirty) }); } catch (e) { toast(e.message, true); } };
window.filterCityBairrosChips = function (q) { const clean = String(q || '').toLowerCase().trim(); document.querySelectorAll('#cityBairrosChipsContainer .city-bairro-chip').forEach(el => { el.style.display = (!clean || (el.dataset.bname || '').includes(clean)) ? 'inline-flex' : 'none'; }); };
window.renameCityBairroModal = function (oldName) { modal('Editar Bairro — Governador Valadares - MG', `<form id="renameCityBairroForm" class="form"><div class="field" style="grid-column:1/-1"><label>Nome atual do bairro</label><input value="${esc(oldName)}" disabled></div><div class="field" style="grid-column:1/-1"><label>Novo nome do bairro</label><input name="new_bairro" value="${esc(oldName)}" required></div><div class="actions" style="grid-column:1/-1"><button type="button" class="btn" onclick="closeModal()">Cancelar</button><button class="btn primary">Salvar Alteração</button></div></form>`); $('#renameCityBairroForm').onsubmit = async e => { e.preventDefault(); const novo = (new FormData(e.currentTarget).get('new_bairro') || '').trim(); if (!novo) return toast('Informe o novo nome.'); try { const res = await api('/api/city-bairros', { method: 'POST', body: JSON.stringify({ action: 'rename', old_bairro: oldName, new_bairro: novo }) }); window._cityBairrosList = res.items || []; if (Array.isArray(window._currentDeliverySchedule)) { window._currentDeliverySchedule.forEach(d => { if (Array.isArray(d.bairros)) d.bairros = d.bairros.map(b => b.toLowerCase() === oldName.toLowerCase() ? novo : b); }); } closeModal(); toast(`Bairro atualizado para "${novo}"!`); await renderDeliveryRoutesDashboardContent({ keepLocalDraft: Boolean(window._cronogramaDirty) }); } catch (err) { toast(err.message, true); } }; };
window.deleteCityBairro = async function (bName) { if (!confirm(`Remover o bairro "${bName}" da lista pré-determinada de Governador Valadares - MG?`)) return; try { const res = await api('/api/city-bairros', { method: 'POST', body: JSON.stringify({ action: 'delete', bairro: bName }) }); window._cityBairrosList = res.items || []; if (Array.isArray(window._currentDeliverySchedule)) { window._currentDeliverySchedule.forEach(d => { if (Array.isArray(d.bairros)) d.bairros = d.bairros.filter(b => b.toLowerCase() !== bName.toLowerCase()); }); } toast(`Bairro "${bName}" removido da lista.`); await renderDeliveryRoutesDashboardContent({ keepLocalDraft: Boolean(window._cronogramaDirty) }); } catch (err) { toast(err.message, true); } };
window.addBairroToScheduleDay = async function (dayIndex, bairroName) { if (!window._currentDeliverySchedule || !window._currentDeliverySchedule[dayIndex]) return; window._lastFocusedDayIndex = dayIndex; const item = window._currentDeliverySchedule[dayIndex]; if (!Array.isArray(item.bairros)) item.bairros = []; if (!item.bairros.some(b => b.toLowerCase() === bairroName.toLowerCase())) { item.bairros.push(bairroName); item.bairros.sort((a, b) => a.localeCompare(b, 'pt-BR')); try { await api('/api/logistics/delivery-routes-config', { method: 'POST', body: JSON.stringify({ items: window._currentDeliverySchedule, schedule: window._currentDeliverySchedule }) }); } catch (_) { } await renderDeliveryRoutesDashboardContent({ keepLocalDraft: Boolean(window._cronogramaDirty) }); toast(`Bairro "${bairroName}" adicionado a ${item.dia_nome || ('Dia ' + item.dia)}!`); } };
window.removeBairroFromScheduleDay = async function (dayIndex, bairroName) { if (!window._currentDeliverySchedule || !window._currentDeliverySchedule[dayIndex]) return; window._lastFocusedDayIndex = dayIndex; const item = window._currentDeliverySchedule[dayIndex]; item.bairros = (item.bairros || []).filter(b => b.toLowerCase() !== String(bairroName).toLowerCase()); try { await api('/api/logistics/delivery-routes-config', { method: 'POST', body: JSON.stringify({ items: window._currentDeliverySchedule, schedule: window._currentDeliverySchedule }) }); } catch (_) { } await renderDeliveryRoutesDashboardContent({ keepLocalDraft: Boolean(window._cronogramaDirty) }); toast(`Bairro "${bairroName}" removido de ${item.dia_nome || ('Dia ' + item.dia)}.`); };
window.openDayBairrosPickerModal = function (dayIndex) { if (!window._currentDeliverySchedule || !window._currentDeliverySchedule[dayIndex]) return; const item = window._currentDeliverySchedule[dayIndex]; const selectedSet = new Set((item.bairros || []).map(b => b.toLowerCase())); const cityBairros = window._cityBairrosList || []; modal(`📍 Selecionar Bairros — ${esc(item.dia_nome || ('Dia ' + item.dia))}`, `<form id="dayBairrosPickerForm" class="form"><div class="field" style="grid-column:1/-1"><div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px"><input type="text" class="field-input search" style="flex:1;min-width:200px;margin:0" placeholder="🔍 Filtrar bairro de Governador Valadares - MG..." oninput="const q=this.value.toLowerCase().trim();document.querySelectorAll('#pickerDayBairrosList .picker-bairro-opt').forEach(el=>{el.style.display=!q||el.dataset.bname.includes(q)?'inline-flex':'none'})"><div style="display:flex;gap:6px"><button type="button" class="btn" style="padding:5px 10px;font-size:12px" onclick="document.querySelectorAll('#pickerDayBairrosList .picker-bairro-opt').forEach(el=>{if(el.style.display!=='none')el.querySelector('input').checked=true})">Marcar visíveis</button><button type="button" class="btn" style="padding:5px 10px;font-size:12px" onclick="document.querySelectorAll('#pickerDayBairrosList .picker-bairro-cb').forEach(cb=>cb.checked=false)">Limpar</button></div></div><div id="pickerDayBairrosList" style="max-height:300px;overflow-y:auto;padding:10px;border:1px solid #cbd5e1;border-radius:8px;background:#f8fafc;display:flex;flex-wrap:wrap;gap:6px">${cityBairros.map(b => `<label class="picker-bairro-opt badge" data-bname="${esc(b.toLowerCase())}" style="cursor:pointer;display:inline-flex;align-items:center;gap:5px;padding:5px 10px;background:#ffffff;color:#061a4f;border:1px solid #cbd5e1;border-radius:6px;font-weight:700;font-size:12px"><input type="checkbox" class="picker-bairro-cb" value="${esc(b)}" ${selectedSet.has(b.toLowerCase()) ? 'checked' : ''}> ${esc(b)}</label>`).join('')}</div></div><div class="actions" style="grid-column:1/-1"><button type="button" class="btn" onclick="closeModal()">Cancelar</button><button class="btn primary">Aplicar Bairros Selecionados</button></div></form>`); $('#dayBairrosPickerForm').onsubmit = async e => { e.preventDefault(); item.bairros = [...e.currentTarget.querySelectorAll('.picker-bairro-cb:checked')].map(cb => cb.value.trim()).filter(Boolean); try { await api('/api/logistics/delivery-routes-config', { method: 'POST', body: JSON.stringify({ items: window._currentDeliverySchedule, schedule: window._currentDeliverySchedule }) }); Realtime.emit('delivery_routes_changed'); } catch (_) { } closeModal(); toast(`Bairros de ${item.dia_nome || ('Dia ' + item.dia)} atualizados!`); await renderDeliveryRoutesDashboardContent({ keepLocalDraft: Boolean(window._cronogramaDirty) }); }; };
window.appendBairroToActiveDay = function (bairroName) { const dayIndex = window._lastFocusedDayIndex != null ? window._lastFocusedDayIndex : 0; if (!window._currentDeliverySchedule || !window._currentDeliverySchedule.length) return toast('Adicione ou inicialize um dia no cronograma primeiro.'); return window.addBairroToScheduleDay(dayIndex, bairroName); };
window._legacyAppendBairroToActiveDay = function (bairroName) {
  if (!window._currentDeliverySchedule || !window._currentDeliverySchedule.length) {
    return toast('Adicione ou inicialize um dia no cronograma primeiro.');
  }
  const dayIndex = window._lastFocusedDayIndex != null ? window._lastFocusedDayIndex : 0;
  const item = window._currentDeliverySchedule[dayIndex];
  if (!item) return;
  const txtArea = document.getElementById('deliv_bairros_' + dayIndex);
  const current = (txtArea?.value || item.bairros?.join(', ') || '').trim();
  const arr = current ? current.split(/\n|,/).map(x => x.trim()).filter(Boolean) : [];
  if (!arr.includes(bairroName)) {
    arr.push(bairroName);
    if (txtArea) txtArea.value = arr.join(', ');
    item.bairros = arr;
    toast(`Bairro "${bairroName}" adicionado à rota de ${item.dia_nome || ('Dia ' + item.dia)}!`);
  } else {
    toast(`Bairro "${bairroName}" já está na rota de ${item.dia_nome || ('Dia ' + item.dia)}.`);
  }
};

window.updateDeliveryDriverInSchedule = function (index, driverId) {
  if (!window._currentDeliverySchedule || !window._currentDeliverySchedule[index]) return;
  const drv = (window._currentDeliveryDrivers || []).find(d => d.id === driverId);
  window._currentDeliverySchedule[index].motorista_id = driverId || null;
  window._currentDeliverySchedule[index].motorista_nome = drv ? drv.nome : null;
  window._cronogramaDirty = true;
};

window.updateDeliveryBairrosInSchedule = function (index, text) {
  if (!window._currentDeliverySchedule || !window._currentDeliverySchedule[index]) return;
  const arr = text.split(/\n|,/).map(x => x.trim()).filter(Boolean);
  window._currentDeliverySchedule[index].bairros = arr;
  window._cronogramaDirty = true;
};

window.saveDeliveryRoutesSchedule = async function () {
  if (window._savingDeliveryConfig) return;
  if (!window._currentDeliverySchedule) return;

  window._currentDeliverySchedule.forEach((item, index) => {
    const drvSelect = document.getElementById('deliv_driver_' + index);
    if (drvSelect) {
      const driverId = drvSelect.value;
      const drv = (window._currentDeliveryDrivers || []).find(d => d.id === driverId);
      item.motorista_id = driverId || null;
      item.motorista_nome = drv ? drv.nome : null;
    }
    const txtArea = document.getElementById('deliv_bairros_' + index);
    if (txtArea) {
      item.bairros = txtArea.value.split(/\n|,/).map(x => x.trim()).filter(Boolean);
    }
    if (item.ativo === undefined || item.ativo === null) {
      item.ativo = true;
    }
  });

  const st = syncCronogramaSettingsFromDom(false);
  const timeRe = /^([01]\d|2[0-3]):[0-5]\d$/;
  const timeFields = [
    ['Horário de corte Seg–Sex', st.same_day_cutoff_weekday],
    ['Horário de corte Sábado', st.same_day_cutoff_saturday],
    ['Horário de corte rotas fixas', st.fixed_route_prev_day_cutoff],
    ['Horário de reforço Seg–Sex', st.review_alert_time_weekday],
    ['Horário de reforço Sábado', st.review_alert_time_saturday]
  ];
  for (const [lbl, val] of timeFields) {
    if (!timeRe.test(String(val || '').trim())) {
      return toast(`${lbl} inválido. Use o formato HH:MM.`, true);
    }
  }
  const intervalNum = Number(st.review_alert_interval_min);
  if (!Number.isInteger(intervalNum) || intervalNum < 1 || intervalNum > 1440) {
    return toast('Intervalo de verificação deve ser um número inteiro entre 1 e 1440 minutos.', true);
  }

  if (window._currentDeliverySchedule.length > 0 && window._currentDeliverySchedule.every(d => d.ativo === false)) {
    const ok = confirm('Atenção: todos os dias da semana estão desativados.\n\nNenhum bairro terá entrega ativa na Loja Online até que ao menos um dia seja reativado.\n\nDeseja salvar mesmo assim?');
    if (!ok) return;
  }

  const btns = [...document.querySelectorAll('.cronograma-save-btn')];
  window._savingDeliveryConfig = true;
  btns.forEach(b => { b.disabled = true; });
  try {
    toast('Salvando cronograma e regras da Loja Online...');
    const res = await logisticsApiJson('/api/logistics/delivery-routes-config', {
      method: 'POST',
      body: JSON.stringify({
        items: window._currentDeliverySchedule,
        schedule: window._currentDeliverySchedule,
        settings: {
          same_day_enabled: Boolean(st.same_day_enabled),
          same_day_cutoff_weekday: st.same_day_cutoff_weekday,
          same_day_cutoff_saturday: st.same_day_cutoff_saturday,
          fixed_route_prev_day_cutoff: st.fixed_route_prev_day_cutoff,
          holidays_enabled: Boolean(st.holidays_enabled),
          holidays: Array.isArray(st.holidays) ? st.holidays : [],
          review_alert_enabled: Boolean(st.review_alert_enabled),
          review_alert_interval_min: intervalNum,
          review_alert_time_weekday: st.review_alert_time_weekday,
          review_alert_time_saturday: st.review_alert_time_saturday,
          pickup_enabled: Boolean(st.pickup_enabled),
          pickup_hours_text: String(st.pickup_hours_text || '').trim(),
          pickup_address_note: String(st.pickup_address_note || '').trim()
        }
      })
    });
    window._currentDeliverySchedule = (res.schedule || res.items || window._currentDeliverySchedule).map(d => normalizeDeliveryScheduleItem(d, true));
    if (res.settings) {
      window._currentDeliverySettings = buildDefaultDeliverySettings(res.settings);
    }
    window._cronogramaDirty = false;
    const uncovCount = Array.isArray(res.uncovered_bairros) ? res.uncovered_bairros.length : 0;
    if (uncovCount > 0) {
      toast(`Cronograma e regras salvos! Aviso: ${uncovCount} bairro(s) sem dia ativo.`);
    } else {
      toast('Cronograma e regras da Loja Online salvos com sucesso!');
    }
    Realtime.emit('delivery_routes_changed');
    Realtime.emit('settings_changed', { scope: 'delivery_rules' });
    await renderDeliveryRoutesDashboardContent();
  } catch (e) {
    toast('Erro ao salvar cronograma: ' + e.message, true);
  } finally {
    window._savingDeliveryConfig = false;
    btns.forEach(b => { b.disabled = false; });
  }
};

// ============================================================================
// 4ª SUB-ABA: EXPEDIÇÃO LOJA ONLINE (web_expedicao)
// ============================================================================

function renderWebExpLocationBadge(p) {
  return p.location_complete
    ? '<span class="badge web-exp-loc-ok">Localização OK</span>'
    : '<span class="badge web-exp-loc-warn">⚠ Conferir endereço</span>';
}

function renderWebExpMapsButton(p) {
  const q = encodeURIComponent(p.maps_query || `${p.endereco || ''} ${p.bairro || ''} Governador Valadares MG`.trim());
  return `<a class="btn" href="https://www.google.com/maps/search/?api=1&query=${q}" target="_blank" rel="noopener">🗺️ Conferir no Mapa</a>`;
}

function renderWebExpedicaoTabHtml() {
  const data = window._webExpData;
  if (!data) {
    return '<div class="panel"><div class="empty-state">Carregando painel de Expedição da Loja Online...</div></div>';
  }
  const hoje = data.hoje_brasilia || getLogisticsBrasiliaTodayIso();
  const hora = data.hora_brasilia || '';
  const summary = data.summary || {};
  const grupos = Array.isArray(data.entrega_por_dia) ? data.entrega_por_dia : [];
  const retirada = data.retirada || { pendentes: [], separacao: [] };
  const selectedSet = window._webExpSelectedIds instanceof Set ? window._webExpSelectedIds : new Set();
  if (!(window._webExpCollapsedDays instanceof Set)) window._webExpCollapsedDays = new Set();

  // Indexar todos os pedidos web para lookup seguro por ID
  const ordersById = {};
  grupos.forEach(g => {
    (g.pedidos || []).forEach(p => { ordersById[p.id] = p; });
  });
  (retirada.pendentes || []).forEach(p => { ordersById[p.id] = p; });
  (retirada.separacao || []).forEach(p => { ordersById[p.id] = p; });
  window._webExpOrdersById = ordersById;

  // Seção 1: PENDENTE (ENTREGA)
  const pendingDeliveries = [];
  grupos.forEach(g => {
    (g.pedidos || []).forEach(p => {
      if (p.status === 'PENDENTE') {
        pendingDeliveries.push({
          ...p,
          _groupIsToday: Boolean(g.is_today),
          _isPriorityToday: Boolean(g.is_today || (p.previsao_entrega_data && p.previsao_entrega_data <= hoje))
        });
      }
    });
  });
  pendingDeliveries.sort((a, b) => {
    const da = a.previsao_entrega_data || '9999-99-99';
    const db = b.previsao_entrega_data || '9999-99-99';
    if (da !== db) return da.localeCompare(db);
    return String(a.created_at || '').localeCompare(String(b.created_at || ''));
  });
  const todayPendingIds = pendingDeliveries.filter(p => p._isPriorityToday).map(p => p.id);

  // Seção 2: SEPARACAO (ENTREGA) agrupados por dia previsto
  const sepGroups = grupos
    .map(g => ({
      ...g,
      dayKey: g.data || '__NO_DATE__',
      sepPedidos: (g.pedidos || []).filter(p => p.status === 'SEPARACAO')
    }))
    .filter(g => g.sepPedidos.length > 0);

  // Seção 4: ROTA (ENTREGA)
  const inRouteOrders = [];
  grupos.forEach(g => {
    (g.pedidos || []).forEach(p => {
      if (p.status === 'ROTA') inRouteOrders.push(p);
    });
  });

  const totalRetirada = (retirada.pendentes || []).length + (retirada.separacao || []).length;

  return `
    <div id="webExpedicaoTabRoot" style="padding-bottom:96px">
      <!-- KPIs -->
      <div class="grid web-exp-kpi-grid" style="margin-bottom:18px">
        <div class="card" style="border-top:3px solid #fd5e02">
          <small class="muted">Triagem Hoje</small>
          <h2 style="color:#fd5e02;margin:4px 0">${Number(summary.pendentes_hoje || 0)}</h2>
          <small class="muted">${Number(summary.pendentes_total || 0)} pendente(s) no total</small>
        </div>
        <div class="card" style="border-top:3px solid #10b981">
          <small class="muted">Separação Hoje</small>
          <h2 style="color:#10b981;margin:4px 0">${Number(summary.separacao_hoje || 0)}</h2>
          <small class="muted">Entrega prevista para hoje</small>
        </div>
        <div class="card" style="border-top:3px solid #3b82f6">
          <small class="muted">Próximos Dias</small>
          <h2 style="color:#3b82f6;margin:4px 0">${Number(summary.separacao_proximos || 0)}</h2>
          <small class="muted">Em separação programada</small>
        </div>
        <div class="card" style="border-top:3px solid #f59e0b">
          <small class="muted">Retirada na Loja</small>
          <h2 style="color:#d97706;margin:4px 0">${totalRetirada}</h2>
          <small class="muted">${Number(summary.retirada_pendentes || 0)} triagem · ${Number(summary.retirada_separacao || 0)} separação</small>
        </div>
        <div class="card" style="border-top:3px solid #1e3a8a">
          <small class="muted">Em Rota</small>
          <h2 style="color:#1e3a8a;margin:4px 0">${Number(summary.em_rota || 0)}</h2>
          <small class="muted">Brasília: ${esc(formatIsoDateBR(hoje) || hoje)}${hora ? ' · ' + esc(hora) : ''}</small>
        </div>
      </div>

      <!-- SEÇÃO 1: AGUARDANDO TRIAGEM (PENDENTE, ENTREGA) -->
      <div class="panel" style="margin-bottom:18px; border-left:4px solid #fd5e02">
        <div class="panel-title" style="flex-wrap:wrap; gap:12px; margin-bottom:14px">
          <div>
            <h3 style="margin:0">📥 1. Aguardando Triagem — Entregas Web (${pendingDeliveries.length})</h3>
            <p class="muted" style="margin-top:4px">Pedidos recém-chegados da Loja Online aguardando aprovação para separação no depósito.</p>
          </div>
          <div style="display:flex; gap:8px; flex-wrap:wrap">
            <button type="button" class="btn primary" ${todayPendingIds.length === 0 ? 'disabled' : ''} onclick="webExpApproveSeparation(parseJsonArg('${jsonArg(todayPendingIds)}'), this)">
              ✓ Aprovar Todos de Hoje (${todayPendingIds.length})
            </button>
          </div>
        </div>
        ${pendingDeliveries.length === 0 ? '<div class="empty-state">Nenhum pedido de entrega aguardando triagem no momento.</div>' : `
          <div class="web-exp-orders-list">
            ${pendingDeliveries.map(p => `
              <div class="card web-exp-order-card ${p._isPriorityToday ? 'web-exp-order-today' : ''}">
                <div class="web-exp-order-main">
                  <div class="web-exp-order-head">
                    <strong>${esc(p.numero)}</strong>
                    <span class="orange" style="font-weight:800">${brl(p.total)}</span>
                    ${p._isPriorityToday ? '<span class="badge web-exp-today-pill">Entrega Hoje — Aprovar Separação</span>' : ''}
                    ${renderWebExpLocationBadge(p)}
                  </div>
                  <div class="web-exp-order-meta">
                    <strong>${esc(p.cliente_nome || 'Cliente')}</strong>
                    ${p.telefone ? ` · <span>📞 ${esc(p.telefone)}</span>` : ''}
                  </div>
                  <div class="web-exp-order-meta">
                    <span>📍 <strong>${esc(p.bairro || 'Sem bairro')}</strong> — ${esc(p.endereco || 'Endereço não informado')}</span>
                  </div>
                  <div class="web-exp-order-meta muted">
                    <span>📅 Previsão: <strong>${esc(p.previsao_entrega_data ? `${formatIsoDateBR(p.previsao_entrega_data)} (${getIsoWeekdayNameBR(p.previsao_entrega_data)})` : 'Sem data definida (Legado)')}</strong></span>
                    ${p.itens_resumo ? ` · <span>📦 ${esc(p.itens_resumo)}</span>` : ''}
                  </div>
                </div>
                <div class="web-exp-order-actions">
                  <button type="button" class="btn primary" onclick="webExpApproveSeparation(['${esc(p.id)}'], this)">✓ Aprovar p/ Separação</button>
                  <button type="button" class="btn" onclick="openWebRescheduleModal('${esc(p.id)}')">📅 Reagendar data</button>
                  ${renderWebExpMapsButton(p)}
                  <button type="button" class="btn" onclick="openWebClientAddressModal('${esc(p.id)}')">✏️ Editar endereço</button>
                </div>
              </div>
            `).join('')}
          </div>
        `}
      </div>

      <!-- SEÇÃO 2: ENTREGAS WEB AGRUPADAS POR DIA PREVISTO (SEPARACAO, ENTREGA) -->
      <div class="panel" style="margin-bottom:18px; border-left:4px solid #082b78">
        <div class="panel-title" style="flex-wrap:wrap; gap:12px; margin-bottom:14px">
          <div>
            <h3 style="margin:0">📦 2. Entregas Web em Separação — Agrupadas por Dia Previsto</h3>
            <p class="muted" style="margin-top:4px">Selecione todos os pedidos de um dia em 1 clique ou ajuste individualmente, confira a localização no mapa e gere listas, PDFs ou rotas para o motorista.</p>
          </div>
        </div>

        ${sepGroups.length === 0 ? '<div class="empty-state">Nenhum pedido web em separação para entrega no momento.</div>' : `
          <div class="web-exp-days-wrap">
            ${sepGroups.map(g => {
    const sepOrders = g.sepPedidos;
    const dayIds = sepOrders.map(p => p.id);
    const dayBairros = [...new Set(sepOrders.map(p => p.bairro).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
    const dayTotal = sepOrders.reduce((acc, p) => acc + Number(p.total || 0), 0);
    const checkedCount = dayIds.filter(id => selectedSet.has(id)).length;
    const allChecked = dayIds.length > 0 && checkedCount === dayIds.length;
    const isCollapsed = window._webExpCollapsedDays.has(g.dayKey);
    const dayTitle = g.data
      ? `${formatIsoDateBR(g.data)} · ${g.dia_nome || getIsoWeekdayNameBR(g.data)}`
      : 'Sem data definida (Legado)';

    return `
                <div class="card web-exp-day-card" data-day-key="${esc(g.dayKey)}">
                  <div class="web-exp-day-header">
                    <div class="web-exp-day-title-row">
                      <button type="button" class="btn web-exp-collapse-btn" onclick="webExpToggleDayCollapse('${esc(g.dayKey)}')" title="Expandir ou recolher dia">
                        ${isCollapsed ? '▶' : '▼'}
                      </button>
                      <div>
                        <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap">
                          <strong style="color:#061a4f">📅 ${esc(dayTitle)}</strong>
                          ${g.is_today ? '<span class="badge web-exp-today-pill">Entrega Hoje</span>' : ''}
                          ${!g.is_today && g.needs_priority_review ? '<span class="badge web-exp-today-pill">Prioridade do Dia</span>' : ''}
                          <span class="badge" style="background:#eff6ff; color:#1e3a8a; border:1px solid #bfdbfe">${sepOrders.length} ${sepOrders.length === 1 ? 'pedido' : 'pedidos'} · ${brl(dayTotal)}</span>
                        </div>
                        <div class="muted" style="margin-top:4px">
                          📍 Bairros: ${dayBairros.length ? esc(dayBairros.join(', ')) : 'Sem bairro informado'}
                        </div>
                      </div>
                    </div>
                    <label class="web-exp-day-select-all">
                      <input type="checkbox" class="web-exp-day-master-cb" data-day-key="${esc(g.dayKey)}" ${allChecked ? 'checked' : ''} onchange="webExpToggleDaySelection('${esc(g.dayKey)}', this.checked)">
                      <span>Selecionar todos do dia (${sepOrders.length} ${sepOrders.length === 1 ? 'pedido' : 'pedidos'} · ${dayBairros.length} ${dayBairros.length === 1 ? 'bairro' : 'bairros'})</span>
                    </label>
                  </div>

                  <div class="web-exp-day-body" style="${isCollapsed ? 'display:none' : ''}">
                    ${sepOrders.map(p => `
                      <div class="web-exp-order-card ${selectedSet.has(p.id) ? 'is-selected' : ''}">
                        <label class="web-exp-order-check-wrap">
                          <input type="checkbox" class="web-exp-order-cb" value="${esc(p.id)}" data-day-key="${esc(g.dayKey)}" data-total="${Number(p.total || 0)}" ${selectedSet.has(p.id) ? 'checked' : ''} onchange="webExpToggleOrderSelection('${esc(p.id)}', this.checked)">
                        </label>
                        <div class="web-exp-order-main">
                          <div class="web-exp-order-head">
                            <strong>${esc(p.numero)}</strong>
                            <span class="orange" style="font-weight:800">${brl(p.total)}</span>
                            ${renderWebExpLocationBadge(p)}
                          </div>
                          <div class="web-exp-order-meta">
                            <strong>${esc(p.cliente_nome || 'Cliente')}</strong>
                            ${p.telefone ? ` · <span>📞 ${esc(p.telefone)}</span>` : ''}
                          </div>
                          <div class="web-exp-order-meta">
                            <span>📍 <strong>${esc(p.bairro || 'Sem bairro')}</strong> — ${esc(p.endereco || 'Endereço não informado')}</span>
                          </div>
                          ${p.itens_resumo ? `<div class="web-exp-order-meta muted">📦 ${esc(p.itens_resumo)}</div>` : ''}
                        </div>
                        <div class="web-exp-order-actions">
                          ${renderWebExpMapsButton(p)}
                          <button type="button" class="btn" onclick="openWebClientAddressModal('${esc(p.id)}')">✏️ Editar endereço</button>
                          <button type="button" class="btn" onclick="openWebRescheduleModal('${esc(p.id)}')">📅 Reagendar data</button>
                          <button type="button" class="btn" onclick="downloadAuthFile('/api/orders/${esc(p.id)}/pdf','pedido-${esc(p.numero)}.pdf')">🖨️ PDF</button>
                        </div>
                      </div>
                    `).join('')}
                  </div>
                </div>
              `;
  }).join('')}
          </div>
        `}
      </div>

      <!-- SEÇÃO 3: RETIRADA NA LOJA FÍSICA (ISOLADA DAS ENTREGAS DE CAMINHÃO) -->
      <div class="panel web-exp-pickup-section" style="margin-bottom:18px">
        <div class="panel-title" style="flex-wrap:wrap; gap:10px; margin-bottom:14px">
          <div>
            <h3 style="margin:0">🏪 3. Retirada na Loja Física (${totalRetirada})</h3>
            <p class="muted" style="margin-top:4px">Fluxo exclusivo de balcão — pedidos de retirada nunca entram em rotas de caminhão.</p>
          </div>
        </div>
        ${totalRetirada === 0 ? '<div class="empty-state">Nenhum pedido web de retirada na loja no momento.</div>' : `
          <div class="web-exp-pickup-grid">
            <div>
              <h4 style="margin:0 0 10px; color:#9a3412">📥 Aguardando Triagem (${(retirada.pendentes || []).length})</h4>
              ${(retirada.pendentes || []).length === 0 ? '<div class="empty-state" style="padding:14px">Nenhum pedido de retirada pendente.</div>' : `
                <div class="web-exp-orders-list">
                  ${(retirada.pendentes || []).map(p => `
                    <div class="card web-exp-order-card">
                      <div class="web-exp-order-main">
                        <div class="web-exp-order-head">
                          <strong>${esc(p.numero)}</strong>
                          <span class="orange" style="font-weight:800">${brl(p.total)}</span>
                          <span class="badge store-badge-pickup">Retirada na Loja</span>
                        </div>
                        <div class="web-exp-order-meta">
                          <strong>${esc(p.cliente_nome || 'Cliente')}</strong>
                          ${p.telefone ? ` · <span>📞 ${esc(p.telefone)}</span>` : ''}
                        </div>
                        ${p.itens_resumo ? `<div class="web-exp-order-meta muted">📦 ${esc(p.itens_resumo)}</div>` : ''}
                      </div>
                      <div class="web-exp-order-actions">
                        <button type="button" class="btn primary" onclick="webExpApproveSeparation(['${esc(p.id)}'], this)">✓ Aprovar p/ Separação</button>
                        <button type="button" class="btn" onclick="downloadAuthFile('/api/orders/${esc(p.id)}/pdf','pedido-${esc(p.numero)}.pdf')">🖨️ PDF</button>
                      </div>
                    </div>
                  `).join('')}
                </div>
              `}
            </div>

            <div>
              <h4 style="margin:0 0 10px; color:#047857">📦 Em Separação / Prontos p/ Retirada (${(retirada.separacao || []).length})</h4>
              ${(retirada.separacao || []).length === 0 ? '<div class="empty-state" style="padding:14px">Nenhum pedido em separação para retirada.</div>' : `
                <div class="web-exp-orders-list">
                  ${(retirada.separacao || []).map(p => `
                    <div class="card web-exp-order-card">
                      <div class="web-exp-order-main">
                        <div class="web-exp-order-head">
                          <strong>${esc(p.numero)}</strong>
                          <span class="orange" style="font-weight:800">${brl(p.total)}</span>
                          <span class="badge web-exp-loc-ok">Pronto p/ Retirada</span>
                        </div>
                        <div class="web-exp-order-meta">
                          <strong>${esc(p.cliente_nome || 'Cliente')}</strong>
                          ${p.telefone ? ` · <span>📞 ${esc(p.telefone)}</span>` : ''}
                        </div>
                        ${p.itens_resumo ? `<div class="web-exp-order-meta muted">📦 ${esc(p.itens_resumo)}</div>` : ''}
                      </div>
                      <div class="web-exp-order-actions">
                        <button type="button" class="btn primary" style="background:#059669; border-color:#059669" onclick="webExpCompletePickup('${esc(p.id)}', '${esc(p.numero)}', this)">✓ Confirmar Retirada Concluída</button>
                        <button type="button" class="btn" onclick="downloadAuthFile('/api/orders/${esc(p.id)}/pdf','pedido-${esc(p.numero)}.pdf')">🖨️ PDF</button>
                      </div>
                    </div>
                  `).join('')}
                </div>
              `}
            </div>
          </div>
        `}
      </div>

      <!-- SEÇÃO 4: PEDIDOS WEB EM ROTA (ROTA, ENTREGA) -->
      <div class="panel" style="margin-bottom:18px; border-left:4px solid #3b82f6">
        <div class="panel-title" style="margin-bottom:12px">
          <div>
            <h3 style="margin:0">🚚 4. Pedidos Web em Rota (${inRouteOrders.length})</h3>
            <p class="muted" style="margin-top:4px">Acompanhamento compacto dos pedidos da Loja Online já despachados ao motorista.</p>
          </div>
        </div>
        ${inRouteOrders.length === 0 ? '<div class="empty-state">Nenhum pedido web em rota no momento.</div>' : `
          <div class="tablewrap">
            <table class="table">
              <thead>
                <tr>
                  <th>Pedido</th>
                  <th>Cliente</th>
                  <th>Bairro</th>
                  <th>Previsão</th>
                  <th>Total</th>
                  <th>Ações</th>
                </tr>
              </thead>
              <tbody>
                ${inRouteOrders.map(p => `
                  <tr>
                    <td><strong>${esc(p.numero)}</strong></td>
                    <td>
                      <strong>${esc(p.cliente_nome || 'Cliente')}</strong>
                      ${p.telefone ? `<div class="muted">📞 ${esc(p.telefone)}</div>` : ''}
                    </td>
                    <td>📍 ${esc(p.bairro || 'Sem bairro')}</td>
                    <td>${esc(p.previsao_entrega_data ? formatIsoDateBR(p.previsao_entrega_data) : 'Legado')}</td>
                    <td><strong class="orange">${brl(p.total)}</strong></td>
                    <td class="actions">
                      <button type="button" class="btn" onclick="downloadAuthFile('/api/orders/${esc(p.id)}/pdf','pedido-${esc(p.numero)}.pdf')">📄 PDF</button>
                      <button type="button" class="btn" onclick="orderDetail('${esc(p.id)}')">Detalhes</button>
                    </td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        `}
      </div>

      <!-- BARRA FIXA / STICKY DE AÇÕES DA SELEÇÃO -->
      <div class="web-exp-action-bar" id="webExpActionBar">
        <div class="web-exp-action-summary" id="webExpSelectedSummary">
          <strong>0</strong> pedido(s) selecionado(s) · <strong class="orange">R$ 0,00</strong>
        </div>
        <div class="web-exp-action-buttons">
          <button type="button" class="btn" id="btnWebExpClearSel" onclick="webExpClearSelection()" disabled>Limpar seleção</button>
          <button type="button" class="btn" id="btnWebExpLoadingPdf" onclick="webExpGenerateLoadingPdf()" disabled>📋 Gerar Lista de Carregamento (PDF)</button>
          <button type="button" class="btn" id="btnWebExpOrdersPdf" onclick="webExpGenerateOrdersPdf()" disabled>🖨️ Imprimir Pedidos Individuais (PDF)</button>
          <button type="button" class="btn" id="btnWebExpMakeRoute" onclick="webExpOpenMakeRouteModal()" disabled>🚚 Criar Rota / Enviar p/ Motorista</button>
          <button type="button" class="btn" id="btnWebExpCompleteDirect" onclick="webExpCompleteDirect()" disabled>✓ Concluir Entrega Direta</button>
        </div>
      </div>
    </div>
  `;
}

window.webExpToggleDayCollapse = function (dayKey) {
  if (!(window._webExpCollapsedDays instanceof Set)) window._webExpCollapsedDays = new Set();
  if (window._webExpCollapsedDays.has(dayKey)) window._webExpCollapsedDays.delete(dayKey);
  else window._webExpCollapsedDays.add(dayKey);
  const card = document.querySelector(`.web-exp-day-card[data-day-key="${CSS.escape(dayKey)}"]`);
  if (card) {
    const body = card.querySelector('.web-exp-day-body');
    const btn = card.querySelector('.web-exp-collapse-btn');
    const collapsed = window._webExpCollapsedDays.has(dayKey);
    if (body) body.style.display = collapsed ? 'none' : '';
    if (btn) btn.textContent = collapsed ? '▶' : '▼';
  }
};

window.webExpToggleOrderSelection = function (orderId, checked) {
  if (!(window._webExpSelectedIds instanceof Set)) window._webExpSelectedIds = new Set();
  if (checked) window._webExpSelectedIds.add(String(orderId));
  else window._webExpSelectedIds.delete(String(orderId));
  const cb = document.querySelector(`.web-exp-order-cb[value="${CSS.escape(String(orderId))}"]`);
  if (cb) {
    const card = cb.closest('.web-exp-order-card');
    if (card) card.classList.toggle('is-selected', Boolean(checked));
  }
  updateWebExpSelectionBar();
};

window.webExpToggleDaySelection = function (dayKey, checked) {
  if (!(window._webExpSelectedIds instanceof Set)) window._webExpSelectedIds = new Set();
  const cbs = [...document.querySelectorAll(`.web-exp-order-cb[data-day-key="${CSS.escape(dayKey)}"]`)];
  cbs.forEach(cb => {
    cb.checked = Boolean(checked);
    if (checked) window._webExpSelectedIds.add(String(cb.value));
    else window._webExpSelectedIds.delete(String(cb.value));
    const card = cb.closest('.web-exp-order-card');
    if (card) card.classList.toggle('is-selected', Boolean(checked));
  });
  updateWebExpSelectionBar();
};

window.webExpClearSelection = function () {
  if (!(window._webExpSelectedIds instanceof Set)) window._webExpSelectedIds = new Set();
  window._webExpSelectedIds.clear();
  document.querySelectorAll('.web-exp-order-cb').forEach(cb => {
    cb.checked = false;
    const card = cb.closest('.web-exp-order-card');
    if (card) card.classList.remove('is-selected');
  });
  updateWebExpSelectionBar();
};

window.updateWebExpSelectionBar = function () {
  const selectedSet = window._webExpSelectedIds instanceof Set ? window._webExpSelectedIds : new Set();
  const ordersById = window._webExpOrdersById || {};
  const ids = [...selectedSet];
  let totalSum = 0;
  ids.forEach(id => {
    totalSum += Number(ordersById[id]?.total || 0);
  });

  const sumEl = document.getElementById('webExpSelectedSummary');
  if (sumEl) {
    sumEl.innerHTML = `<strong>${ids.length}</strong> pedido(s) selecionado(s) · <strong class="orange">${brl(totalSum)}</strong>${ids.length > 50 ? ' <span class="badge" style="background:#fff7ed;color:#c2410c;border:1px solid #fdba74">PDF em lotes de 50</span>' : ''}`;
  }
  const hasSel = ids.length > 0;
  ['btnWebExpClearSel', 'btnWebExpLoadingPdf', 'btnWebExpOrdersPdf', 'btnWebExpMakeRoute', 'btnWebExpCompleteDirect'].forEach(btnId => {
    const b = document.getElementById(btnId);
    if (b) b.disabled = !hasSel;
  });

  document.querySelectorAll('.web-exp-day-master-cb').forEach(masterCb => {
    const dayKey = masterCb.getAttribute('data-day-key');
    const cbs = [...document.querySelectorAll(`.web-exp-order-cb[data-day-key="${CSS.escape(dayKey)}"]`)];
    const checkedN = cbs.filter(c => c.checked).length;
    if (cbs.length > 0 && checkedN === cbs.length) {
      masterCb.checked = true;
      masterCb.indeterminate = false;
    } else if (checkedN > 0) {
      masterCb.checked = false;
      masterCb.indeterminate = true;
    } else {
      masterCb.checked = false;
      masterCb.indeterminate = false;
    }
  });
};

async function webExpDownloadPdfChunked(url, pedidoIds, baseFilename, label) {
  const ids = [...new Set((pedidoIds || []).map(x => String(x || '').trim()).filter(Boolean))];
  if (!ids.length) return toast('Selecione ao menos um pedido para gerar o PDF.');
  const CHUNK_SIZE = 50;
  if (ids.length <= CHUNK_SIZE) {
    await downloadAuthPost(url, { pedido_ids: ids }, `${baseFilename}.pdf`);
    return;
  }
  const chunks = [];
  for (let i = 0; i < ids.length; i += CHUNK_SIZE) {
    chunks.push(ids.slice(i, i + CHUNK_SIZE));
  }
  for (let i = 0; i < chunks.length; i++) {
    toast(`Gerando ${label} — Lote ${i + 1}/${chunks.length} (${chunks[i].length} pedidos)...`);
    const reqId = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
    const r = await fetch(API + url, {
      method: 'POST',
      headers: {
        'x-request-id': reqId,
        'content-type': 'application/json',
        ...(token ? { authorization: 'Bearer ' + token } : {})
      },
      body: JSON.stringify({ pedido_ids: chunks[i] })
    });
    if (!r.ok) {
      let errMsg = `Erro ao gerar ${label} (lote ${i + 1}/${chunks.length}).`;
      try { const j = await r.json(); if (j?.error) errMsg = j.error; } catch { }
      throw new Error(errMsg);
    }
    const b = await r.blob();
    const blobUrl = URL.createObjectURL(b);
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = `${baseFilename}_lote_${i + 1}.pdf`;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { a.remove(); URL.revokeObjectURL(blobUrl); }, 2000);
  }
  toast(`✓ ${chunks.length} lote(s) de ${label} gerados com sucesso!`);
}

window.webExpGenerateLoadingPdf = async function () {
  if (window._webExpActionLock) return;
  const ids = [...(window._webExpSelectedIds || [])];
  if (!ids.length) return toast('Selecione os pedidos para gerar a lista de carregamento.');
  const execute = async (finalIds) => {
    if (window._webExpActionLock) return;
    const btn = document.getElementById('btnWebExpLoadingPdf');
    window._webExpActionLock = true;
    if (btn) btn.disabled = true;
    try {
      await webExpDownloadPdfChunked('/api/logistics/loading-list/pdf', finalIds, 'Lista_Carregamento_Web', 'Lista de Carregamento');
    } catch (e) {
      toast(e.message || 'Erro ao gerar PDF da lista de carregamento.', true);
    } finally {
      window._webExpActionLock = false;
      updateWebExpSelectionBar();
    }
  };
  if (typeof window.runWithPreExpeditionGuard === 'function') {
    return window.runWithPreExpeditionGuard(ids, execute, { source: 'web_expedicao', actionLabel: 'Gerar Lista de Carregamento (PDF)' });
  }
  return execute(ids);
};

window.webExpGenerateOrdersPdf = async function () {
  if (window._webExpActionLock) return;
  const ids = [...(window._webExpSelectedIds || [])];
  if (!ids.length) return toast('Selecione os pedidos para imprimir em PDF.');
  const execute = async (finalIds) => {
    if (window._webExpActionLock) return;
    const btn = document.getElementById('btnWebExpOrdersPdf');
    window._webExpActionLock = true;
    if (btn) btn.disabled = true;
    try {
      await webExpDownloadPdfChunked('/api/logistics/loading-list/orders-pdf', finalIds, 'Pedidos_Loja_Online', 'Pedidos Individuais');
    } catch (e) {
      toast(e.message || 'Erro ao gerar PDF dos pedidos.', true);
    } finally {
      window._webExpActionLock = false;
      updateWebExpSelectionBar();
    }
  };
  if (typeof window.runWithPreExpeditionGuard === 'function') {
    return window.runWithPreExpeditionGuard(ids, execute, { source: 'web_expedicao', actionLabel: 'Imprimir Pedidos Individuais (PDF)' });
  }
  return execute(ids);
};

window.webExpApproveSeparation = async function (pedidoIds, btnEl) {
  if (window._webExpActionLock) return;
  const ids = [...new Set((Array.isArray(pedidoIds) ? pedidoIds : []).map(x => String(x || '').trim()).filter(Boolean))];
  if (!ids.length) return toast('Nenhum pedido elegível para aprovar.');
  window._webExpActionLock = true;
  if (btnEl) btnEl.disabled = true;
  try {
    const res = await logisticsApiJson('/api/logistics/orders/batch-approve-separation', {
      method: 'POST',
      body: JSON.stringify({ pedido_ids: ids })
    });
    const approvedCount = Array.isArray(res.approved_ids) ? res.approved_ids.length : 0;
    const skippedCount = Array.isArray(res.skipped) ? res.skipped.length : 0;
    if (skippedCount > 0 && approvedCount > 0) {
      toast(`✓ ${approvedCount} pedido(s) aprovado(s).${skippedCount} pedido(s) já haviam sido movidos por outro operador.`);
    } else if (skippedCount > 0 && approvedCount === 0) {
      toast(`${skippedCount} pedido(s) já haviam sido movidos por outro operador.`, true);
    } else {
      toast(`✓ ${approvedCount} pedido(s) aprovado(s) para separação!`);
    }
    Realtime.emit('orders_changed', { ids: res.approved_ids || [], status: 'SEPARACAO' });
    await renderDeliveryRoutesDashboardContent();
  } catch (e) {
    toast(e.message || 'Erro ao aprovar pedidos para separação.', true);
    await renderDeliveryRoutesDashboardContent();
  } finally {
    window._webExpActionLock = false;
    if (btnEl) btnEl.disabled = false;
  }
};

window.webExpOpenMakeRouteModal = async function () {
  if (window._webExpActionLock) return;
  const ids = [...(window._webExpSelectedIds || [])];
  if (!ids.length) return toast('Selecione os pedidos em separação para criar a rota.');

  const execute = async (finalIds) => {
    try {
      const [driversReq, routesReq] = await Promise.all([
        api('/api/users'),
        api('/api/logistics/routes')
      ]);
      const allDrivers = (driversReq.items || []).filter(x => x.role === 'driver' && x.ativo === 1);
      const busyDrivers = (routesReq.items || []).filter(r => r.status !== 'CONCLUIDA').map(r => r.motorista_id);
      const availableDrivers = allDrivers.filter(d => !busyDrivers.includes(d.id));

      modal('🚚 Criar Rota & Enviar para Motorista (Loja Online)', `
        <form id="webExpGenerateRouteForm" class="form">
          <div class="field" style="grid-column:1/-1">
            <label>Motorista Responsável (disponível)</label>
            <select name="motorista_id" required>
              ${availableDrivers.length ? availableDrivers.map(d => `<option value="${esc(d.id)}">👤 ${esc(d.nome)} (${esc(d.email)})</option>`).join('') : '<option value="" disabled selected>Nenhum motorista disponível no momento</option>'}
            </select>
          </div>
          <div class="field" style="grid-column:1/-1">
            <p>Você selecionou <strong>${finalIds.length}</strong> pedido(s) da Loja Online para envio ao motorista.</p>
            <p class="muted" style="margin-top:4px">A rota será integrada automaticamente ao painel do motorista (<code>motorista.html</code>) com roteirização OpenStreetMap.</p>
          </div>
          <div class="actions" style="grid-column:1/-1">
            <button type="button" class="btn" onclick="closeModal()">Cancelar</button>
            <button type="submit" class="btn primary" id="btnWebExpConfirmRoute" ${!availableDrivers.length ? 'disabled' : ''}>Confirmar e Iniciar Rota</button>
          </div>
        </form>
      `);

      $('#webExpGenerateRouteForm').onsubmit = async e => {
        e.preventDefault();
        if (window._webExpActionLock) return;
        const submitBtn = document.getElementById('btnWebExpConfirmRoute');
        window._webExpActionLock = true;
        if (submitBtn) submitBtn.disabled = true;
        try {
          const motoristaId = new FormData(e.currentTarget).get('motorista_id');
          toast('Gerando rota logística e calculando itinerário...');
          await logisticsApiJson('/api/logistics/routes', {
            method: 'POST',
            body: JSON.stringify({ motorista_id: motoristaId, pedido_ids: finalIds })
          });
          closeModal();
          finalIds.forEach(id => window._webExpSelectedIds?.delete(id));
          toast('✓ Rota criada e enviada ao motorista com sucesso!');
          Realtime.emit('routes_changed', { ids: finalIds });
          Realtime.emit('orders_changed', { ids: finalIds, status: 'ROTA' });
          await renderDeliveryRoutesDashboardContent();
        } catch (err) {
          if (err.status === 409) {
            const conflictIds = Array.isArray(err.data?.conflict_ids) ? err.data.conflict_ids : [];
            conflictIds.forEach(cid => window._webExpSelectedIds?.delete(String(cid)));
            closeModal();
            const msg = conflictIds.length
              ? `${conflictIds.length} pedido(s) já haviam sido movidos por outro operador ou não puderam entrar em rota. (${err.message})`
              : (err.message || 'Conflito ao criar rota: pedidos alterados por outro operador.');
            toast(msg, true);
            await renderDeliveryRoutesDashboardContent();
          } else {
            toast(err.message || 'Erro ao criar rota.', true);
          }
        } finally {
          window._webExpActionLock = false;
          if (submitBtn) submitBtn.disabled = false;
        }
      };
    } catch (e) {
      toast(e.message || 'Erro ao carregar motoristas disponíveis.', true);
    }
  };

  if (typeof window.runWithPreExpeditionGuard === 'function') {
    return window.runWithPreExpeditionGuard(ids, execute, { source: 'web_expedicao', actionLabel: 'Criar Rota / Enviar p/ Motorista' });
  }
  return execute(ids);
};

window.webExpCompleteDirect = async function () {
  if (window._webExpActionLock) return;
  const ids = [...(window._webExpSelectedIds || [])];
  if (!ids.length) return toast('Selecione os pedidos que deseja concluir diretamente.');
  if (!confirm(`Confirmar conclusão direta de ${ids.length} pedido(s) selecionado(s) ?\n\n• As mercadorias serão baixadas definitivamente do estoque.\n• Os pedidos passarão para CONCLUÍDO sem criar rota de motorista.`)) {
    return;
  }
  const btn = document.getElementById('btnWebExpCompleteDirect');
  window._webExpActionLock = true;
  if (btn) btn.disabled = true;
  try {
    const res = await logisticsApiJson('/api/logistics/orders/complete-direct', {
      method: 'POST',
      body: JSON.stringify({ pedido_ids: ids })
    });
    ids.forEach(id => window._webExpSelectedIds?.delete(id));
    toast(`✓ ${res.concluidos || ids.length} pedido(s) concluído(s) diretamente!`);
    Realtime.emit('orders_changed', { ids, status: 'CONCLUIDO' });
    Realtime.emit('stock_changed');
    Realtime.emit('dashboard_changed');
    await renderDeliveryRoutesDashboardContent();
  } catch (e) {
    toast(e.message || 'Erro ao concluir pedidos.', true);
    await renderDeliveryRoutesDashboardContent();
  } finally {
    window._webExpActionLock = false;
    updateWebExpSelectionBar();
  }
};

window.webExpCompletePickup = async function (pedidoId, numero, btnEl) {
  if (window._webExpActionLock) return;
  if (!confirm(`Confirmar que o cliente retirou o pedido ${numero} na loja física ?\n\n• O estoque reservado será baixado definitivamente.\n• O pedido será marcado como CONCLUÍDO.`)) {
    return;
  }
  window._webExpActionLock = true;
  if (btnEl) btnEl.disabled = true;
  try {
    await logisticsApiJson('/api/logistics/orders/complete-direct', {
      method: 'POST',
      body: JSON.stringify({ pedido_ids: [pedidoId] })
    });
    toast(`✓ Retirada do pedido ${numero} confirmada!`);
    Realtime.emit('orders_changed', { ids: [pedidoId], status: 'CONCLUIDO' });
    Realtime.emit('stock_changed');
    Realtime.emit('dashboard_changed');
    await renderDeliveryRoutesDashboardContent();
  } catch (e) {
    toast(e.message || 'Erro ao confirmar retirada.', true);
    await renderDeliveryRoutesDashboardContent();
  } finally {
    window._webExpActionLock = false;
    if (btnEl) btnEl.disabled = false;
  }
};

window.openWebRescheduleModal = function (pedidoOrId) {
  const pedido = (typeof pedidoOrId === 'string') ? window._webExpOrdersById?.[pedidoOrId] : pedidoOrId;
  if (!pedido) return toast('Pedido não encontrado para reagendamento.', true);
  const hoje = window._webExpData?.hoje_brasilia || getLogisticsBrasiliaTodayIso();
  const defaultDate = (pedido.previsao_entrega_data && pedido.previsao_entrega_data >= hoje) ? pedido.previsao_entrega_data : hoje;
  const currentForecastTxt = pedido.previsao_entrega_data
    ? `${formatIsoDateBR(pedido.previsao_entrega_data)} (${getIsoWeekdayNameBR(pedido.previsao_entrega_data)})`
    : 'Sem data definida (Legado)';

  modal(`📅 Reagendar Data Prevista — ${esc(pedido.numero)}`, `
      <form id="webRescheduleForm" class="form">
      <div class="field" style="grid-column:1/-1">
        <div class="card" style="background:#f8fafc; border:1px solid #dce4ef">
          <div><strong>${esc(pedido.cliente_nome || 'Cliente')}</strong> · 📍 ${esc(pedido.bairro || 'Sem bairro')}</div>
          <div class="muted" style="margin-top:4px">Previsão atual: <strong>${esc(currentForecastTxt)}</strong></div>
        </div>
      </div>
      <div class="field" style="grid-column:1/-1">
        <label for="webRescheduleDate">Nova data prevista</label>
        <input type="date" id="webRescheduleDate" name="nova_data" min="${esc(hoje)}" value="${esc(defaultDate)}" required>
      </div>
      <div class="field" style="grid-column:1/-1">
        <label for="webRescheduleReason">Motivo do reagendamento (obrigatório, mínimo 5 caracteres)</label>
        <textarea id="webRescheduleReason" name="motivo" rows="3" minlength="5" maxlength="500" required placeholder="Ex.: Cliente solicitou entrega para o próximo dia da rota do bairro..."></textarea>
      </div>
      <div class="actions" style="grid-column:1/-1">
        <button type="button" class="btn" onclick="closeModal()">Cancelar</button>
        <button type="submit" class="btn primary" id="btnWebRescheduleSubmit">Salvar Nova Data</button>
      </div>
    </form>
      `);

  $('#webRescheduleForm').onsubmit = async e => {
    e.preventDefault();
    if (window._webExpActionLock) return;
    const fd = new FormData(e.currentTarget);
    const nova_data = String(fd.get('nova_data') || '').trim();
    const motivo = String(fd.get('motivo') || '').trim();
    if (motivo.length < 5) {
      return toast('Informe um motivo com pelo menos 5 caracteres.', true);
    }
    const submitBtn = document.getElementById('btnWebRescheduleSubmit');
    window._webExpActionLock = true;
    if (submitBtn) submitBtn.disabled = true;
    try {
      await logisticsApiJson(`/api/logistics/orders/${encodeURIComponent(pedido.id)}/reschedule-forecast`, {
        method: 'POST',
        body: JSON.stringify({ nova_data, motivo })
      });
      closeModal();
      toast(`✓ Previsão do pedido ${pedido.numero} atualizada para ${formatIsoDateBR(nova_data)}!`);
      Realtime.emit('orders_changed', { ids: [pedido.id], action: 'RESCHEDULE_WEB_FORECAST' });
      await renderDeliveryRoutesDashboardContent();
    } catch (err) {
      if (err.status === 409) {
        closeModal();
        toast(err.message || 'Este pedido já entrou em rota ou teve o status alterado por outro operador.', true);
        await renderDeliveryRoutesDashboardContent();
      } else {
        toast(err.message || 'Erro ao reagendar previsão do pedido.', true);
      }
    } finally {
      window._webExpActionLock = false;
      if (submitBtn) submitBtn.disabled = false;
    }
  };
};

window.openWebClientAddressModal = async function (pedidoOrId) {
  const pedido = (typeof pedidoOrId === 'string') ? window._webExpOrdersById?.[pedidoOrId] : pedidoOrId;
  if (!pedido || !pedido.cliente_id) return toast('Cliente não encontrado para edição.', true);
  const baseBairros = window._cityBairrosList || [];
  const curBairro = String(pedido.bairro || '').trim();
  const cityBairros = (curBairro && !baseBairros.some(b => b.toLowerCase() === curBairro.toLowerCase()))
    ? [curBairro, ...baseBairros]
    : baseBairros;

  modal(`✏️ Editar Endereço — ${esc(pedido.cliente_nome || 'Cliente')}`, `
    <form id="webClientAddressForm" class="form">
      <div class="field" style="grid-column:1/-1">
        <label for="webClientAddrInput">Endereço completo (rua, número, complemento)</label>
        <input type="text" id="webClientAddrInput" name="endereco" required maxlength="240" value="${esc(pedido.endereco || '')}">
      </div>
      <div class="field" style="grid-column:1/-1">
        <label for="webClientBairroSelect">Bairro (Governador Valadares - MG)</label>
        <select id="webClientBairroSelect" name="bairro" class="field-input" required>
          <option value="" disabled ${!curBairro ? 'selected' : ''}>Selecione o bairro...</option>
          ${cityBairros.map(b => `<option value="${esc(b)}" ${curBairro.toLowerCase() === b.toLowerCase() ? 'selected' : ''}>${esc(b)}</option>`).join('')}
        </select>
      </div>
      <div class="field" style="grid-column:1/-1">
        <label for="webClientPhoneInput">Telefone / WhatsApp</label>
        <input type="text" id="webClientPhoneInput" name="telefone" maxlength="40" value="${esc(pedido.telefone || '')}">
      </div>
      <div class="actions" style="grid-column:1/-1">
        <button type="button" class="btn" onclick="closeModal()">Cancelar</button>
        <button type="submit" class="btn primary" id="btnWebClientAddrSave">Salvar Endereço</button>
      </div>
    </form>
  `);

  $('#webClientAddressForm').onsubmit = async e => {
    e.preventDefault();
    if (window._webExpActionLock) return;
    const fd = new FormData(e.currentTarget);
    const endereco = String(fd.get('endereco') || '').trim();
    const bairro = String(fd.get('bairro') || '').trim();
    const telefone = String(fd.get('telefone') || '').trim();
    if (!endereco) return toast('Informe o endereço completo.', true);
    const submitBtn = document.getElementById('btnWebClientAddrSave');
    window._webExpActionLock = true;
    if (submitBtn) submitBtn.disabled = true;
    try {
      await logisticsApiJson(`/api/clients/${encodeURIComponent(pedido.cliente_id)}`, {
        method: 'PUT',
        body: JSON.stringify({ endereco, bairro, telefone })
      });
      closeModal();
      toast('✓ Endereço do cliente atualizado!');
      Realtime.emit('clients_changed', { id: pedido.cliente_id });
      await renderDeliveryRoutesDashboardContent();
    } catch (err) {
      toast(err.message || 'Erro ao atualizar endereço do cliente.', true);
    } finally {
      window._webExpActionLock = false;
      if (submitBtn) submitBtn.disabled = false;
    }
  };
};

// ============================================================================
// MOTOR PROATIVO DE ALERTA EM POP-UP & GUARDA PRÉ-EXPEDIÇÃO (LOJA ONLINE)
// ============================================================================

function getWebReviewBrasiliaClock() {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Sao_Paulo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    }).formatToParts(new Date());
    const map = {};
    parts.forEach(p => { map[p.type] = p.value; });
    const hh = map.hour === '24' ? '00' : String(map.hour || '00').padStart(2, '0');
    const mm = String(map.minute || '00').padStart(2, '0');
    return {
      isoDate: `${map.year}-${map.month}-${map.day}`,
      hhmm: `${hh}:${mm}`,
      weekdayShort: map.weekday || ''
    };
  } catch (_) {
    const now = new Date();
    return {
      isoDate: now.toISOString().slice(0, 10),
      hhmm: now.toTimeString().slice(0, 5),
      weekdayShort: ''
    };
  }
}

function getWebReviewSnooze() {
  try {
    const raw = sessionStorage.getItem('xv_web_review_snooze');
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') return parsed;
    }
  } catch (_) { }
  return window._webReviewSnoozeMem || null;
}

function setWebReviewSnooze(untilMs, fingerprint) {
  const payload = { until: Number(untilMs), fingerprint: String(fingerprint || '') };
  window._webReviewSnoozeMem = payload;
  try {
    sessionStorage.setItem('xv_web_review_snooze', JSON.stringify(payload));
  } catch (_) { }
}

function isTowerOperatorBusyForReviewPopup() {
  if (document.querySelector('#modal, #xvPdfModal, #imagePositionerModal, #profitFullscreenDashboard, #webPreExpeditionGuardModal')) {
    return true;
  }
  const ae = document.activeElement;
  if (ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA' || ae.tagName === 'SELECT')) {
    return true;
  }
  return false;
}

window.removeWebReviewBanner = function () {
  document.querySelectorAll('#webReviewAlertBanner').forEach(el => el.remove());
};

window.closeWebReviewAlertModal = function (opts = {}) {
  document.querySelectorAll('#webReviewAlertModal').forEach(el => el.remove());
  if (opts.keepBanner && window._webReviewLastAlertData && window._webReviewLastAlertData.count > 0 && !window._webReviewLastAlertData.suppressed_by_holiday && window._webReviewLastAlertData.alert_enabled !== false) {
    renderWebReviewBanner(window._webReviewLastAlertData);
  }
};

window.closeWebPreExpeditionGuardModal = function () {
  document.querySelectorAll('#webPreExpeditionGuardModal').forEach(el => el.remove());
};

function renderWebReviewBanner(res) {
  const count = Number(res?.count || 0);
  if (count <= 0) {
    window.removeWebReviewBanner();
    return;
  }
  const mainEl = document.querySelector('main.main');
  const topbarEl = mainEl?.querySelector('.topbar');
  const viewEl = mainEl?.querySelector('#view');
  if (!mainEl || !topbarEl) return;

  const existing = document.querySelectorAll('#webReviewAlertBanner');
  let banner = existing[0] || null;
  for (let i = 1; i < existing.length; i++) existing[i].remove();

  if (!banner) {
    banner = document.createElement('button');
    banner.type = 'button';
    banner.id = 'webReviewAlertBanner';
    banner.className = 'web-review-banner';
    banner.setAttribute('aria-live', 'polite');
    banner.onclick = () => {
      if (window._webReviewLastAlertData) {
        window.openWebReviewAlertModal(window._webReviewLastAlertData);
      } else {
        window.checkWebDeliveryReviewAlerts({ source: 'banner', forceIgnoreSnooze: true, ignoreBusyForRefresh: true });
      }
    };
    if (viewEl && viewEl.parentNode === mainEl) {
      mainEl.insertBefore(banner, viewEl);
    } else {
      topbarEl.insertAdjacentElement('afterend', banner);
    }
  }

  banner.textContent = `⚠ ${count} pedido(s) da Loja Online previsto(s) para hoje aguardam revisão — Clique para revisar`;
}

function buildWebReviewModalInnerHtml(res) {
  const items = Array.isArray(res?.items) ? res.items : [];
  window._webReviewItemsById = new Map(items.map(it => [String(it.id), it]));

  const rowsHtml = items.map(item => {
    const isPending = item.status === 'PENDENTE';
    const stageBadge = isPending
      ? '<span class="badge web-review-status-pill is-pending">Aguardando Triagem</span>'
      : '<span class="badge web-review-status-pill is-separacao">Aguardando Seleção/Expedição</span>';
    const createdTime = item.created_at ? formatBrasiliaTime(item.created_at) : '-';
    return `
      <div class="web-review-modal-item" data-order-id="${esc(item.id)}">
        <div class="web-review-item-info">
          <div class="web-review-item-head">
            <strong class="web-review-item-num">${esc(item.numero)}</strong>
            ${stageBadge}
          </div>
          <div class="web-review-item-meta">
            <strong>${esc(item.cliente_nome || 'Cliente')}</strong> · 📍 ${esc(item.bairro || 'Sem bairro')}
          </div>
          <div class="web-review-item-meta is-muted">
            🕒 Horário do pedido: <strong>${esc(createdTime)}</strong>
          </div>
        </div>
        <div class="web-review-item-actions">
          ${isPending ? `<button type="button" class="btn primary web-review-btn-approve" onclick="webReviewApproveSingle('${esc(item.id)}', this)">✓ Aprovar Triagem</button>` : ''}
          <button type="button" class="btn web-review-btn-reschedule" onclick="webReviewRescheduleSingle('${esc(item.id)}')">📅 Reagendar Previsão</button>
        </div>
      </div>
    `;
  }).join('');

  return `
    <div class="web-review-modal-panel" role="dialog" aria-modal="true" aria-labelledby="webReviewModalTitle">
      <div class="web-review-modal-head">
        <div>
          <h2 id="webReviewModalTitle">Revisão Prioritária — Entregas da Loja Online Previstas para Hoje</h2>
          <p class="web-review-modal-subtitle">Os pedidos abaixo estão com entrega prevista para hoje e ainda não entraram na separação ou expedição.</p>
        </div>
        <button type="button" class="btn web-review-modal-close" aria-label="Fechar" onclick="closeWebReviewAlertModal({ keepBanner: true })">×</button>
      </div>
      <div class="web-review-modal-body">
        ${rowsHtml}
      </div>
      <div class="web-review-modal-footer">
        <button type="button" class="btn web-review-btn-snooze" onclick="webReviewSnooze15Min()">Lembrar em 15 min</button>
        <button type="button" class="btn primary web-review-btn-go" onclick="webReviewGoToExpedition()">Ir para Expedição Loja Online (Revisar Agora)</button>
      </div>
    </div>
  `;
}

window.openWebReviewAlertModal = function (res) {
  const data = res || window._webReviewLastAlertData;
  if (!data || !Array.isArray(data.items) || data.items.length === 0) {
    window.closeWebReviewAlertModal();
    window.removeWebReviewBanner();
    return;
  }

  window._webReviewLastAlertData = data;
  window.removeWebReviewBanner();

  const existing = document.querySelectorAll('#webReviewAlertModal');
  let modalEl = existing[0] || null;
  for (let i = 1; i < existing.length; i++) existing[i].remove();

  if (!modalEl) {
    modalEl = document.createElement('div');
    modalEl.id = 'webReviewAlertModal';
    modalEl.className = 'web-review-modal-backdrop';
    modalEl.onclick = (e) => {
      if (e.target === modalEl) window.closeWebReviewAlertModal({ keepBanner: true });
    };
    document.body.appendChild(modalEl);
  }
  modalEl.innerHTML = buildWebReviewModalInnerHtml(data);
};

window.webReviewApproveSingle = async function (orderId, btnEl) {
  if (window._webReviewModalActionLock) return;
  const oid = String(orderId || '').trim();
  if (!oid) return;
  window._webReviewModalActionLock = true;
  if (btnEl) btnEl.disabled = true;
  try {
    const res = await logisticsApiJson('/api/logistics/orders/batch-approve-separation', {
      method: 'POST',
      body: JSON.stringify({ pedido_ids: [oid] })
    });
    const approvedCount = Array.isArray(res.approved_ids) ? res.approved_ids.length : 0;
    if (approvedCount > 0) {
      toast('✓ Pedido aprovado na triagem e enviado para separação!');
    } else {
      const reason = res.skipped?.[0]?.reason || 'Pedido já atualizado por outro operador.';
      toast(reason);
    }
    Realtime.emit('orders_changed', { ids: res.approved_ids || [oid], status: 'SEPARACAO' });
    if (document.getElementById('deliveryRoutesDashboard')?.style.display === 'block' && typeof window.renderDeliveryRoutesDashboardContent === 'function') {
      await window.renderDeliveryRoutesDashboardContent({ silent: true });
    }
    await window.checkWebDeliveryReviewAlerts({ source: 'modal_revalidate', forceIgnoreSnooze: true, ignoreBusyForRefresh: true });
  } catch (e) {
    toast(e.message || 'Erro ao aprovar triagem do pedido.', true);
  } finally {
    window._webReviewModalActionLock = false;
    if (btnEl) btnEl.disabled = false;
  }
};

window.webReviewRescheduleSingle = function (orderId) {
  const item = window._webReviewItemsById?.get(String(orderId));
  if (!item) return toast('Pedido não encontrado para reagendamento.', true);
  window.closeWebReviewAlertModal({ keepBanner: true });
  if (typeof window.openWebRescheduleModal === 'function') {
    window.openWebRescheduleModal(item);
  }
};

window.webReviewGoToExpedition = async function () {
  window.closeWebReviewAlertModal();
  window.removeWebReviewBanner();
  const appEl = document.querySelector('.app');
  if (appEl) appEl.classList.add('view-open');
  await show('logistics');
  if (typeof window.openDeliveryRoutesDashboard === 'function') {
    await window.openDeliveryRoutesDashboard('web_expedicao');
  }
};

window.webReviewSnooze15Min = function () {
  const fp = window._webReviewLastAlertData?.fingerprint || '';
  setWebReviewSnooze(Date.now() + 15 * 60 * 1000, fp);
  window.closeWebReviewAlertModal({ keepBanner: true });
  toast('Alerta pausado por 15 minutos.');
};

function syncWebReviewIntervalTimer(intervalMinRaw) {
  const safeMin = Math.max(1, Math.min(1440, Number(intervalMinRaw) || 15));
  const nextMs = safeMin * 60 * 1000;
  if (window._webReviewIntervalMs === nextMs && window._webReviewIntervalTimer) return;
  clearInterval(window._webReviewIntervalTimer);
  window._webReviewIntervalMs = nextMs;
  window._webReviewIntervalTimer = setInterval(() => {
    window.checkWebDeliveryReviewAlerts({ source: 'interval' });
  }, nextMs);
}

window.checkWebDeliveryReviewAlerts = async function (opts = {}) {
  if (!token || me?.role !== 'admin') return;
  if (!document.querySelector('main.main')) return;
  if (window._webReviewChecking) return;

  window._webReviewChecking = true;
  try {
    const reqId = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
    const r = await fetch(API + '/api/logistics/web-review-alerts', {
      method: 'GET',
      headers: {
        'x-request-id': reqId,
        'content-type': 'application/json',
        authorization: 'Bearer ' + token
      }
    });
    if (!r.ok) return;
    const res = await r.json().catch(() => null);
    if (!token || me?.role !== 'admin') return;
    if (!res) return;

    window._webReviewLastMeta = {
      hoje_brasilia: res.hoje_brasilia || null,
      alert_time_today: res.alert_time_today || null,
      alert_enabled: res.alert_enabled !== false
    };
    syncWebReviewIntervalTimer(res.interval_min);

    if (res.alert_enabled === false || Number(res.count || 0) === 0 || res.suppressed_by_holiday === true) {
      window._webReviewLastAlertData = null;
      window.removeWebReviewBanner();
      window.closeWebReviewAlertModal();
      return;
    }

    window._webReviewLastAlertData = res;
    const snooze = getWebReviewSnooze();
    const isSnoozed = Boolean(
      !opts.forceIgnoreSnooze
      && snooze
      && Date.now() < Number(snooze.until || 0)
      && String(snooze.fingerprint || '') === String(res.fingerprint || '')
    );

    const modalOpen = Boolean(document.getElementById('webReviewAlertModal'));
    if (modalOpen) {
      window.openWebReviewAlertModal(res);
      return;
    }

    const busy = !opts.ignoreBusyForRefresh && isTowerOperatorBusyForReviewPopup();
    if (isSnoozed || busy) {
      renderWebReviewBanner(res);
      return;
    }

    window.removeWebReviewBanner();
    window.openWebReviewAlertModal(res);
  } catch (_) {
    // Silencioso em polling de fundo para não interromper o operador
  } finally {
    window._webReviewChecking = false;
  }
};

window.cleanupWebDeliveryReviewMonitor = function () {
  clearTimeout(window._webReviewInitTimer);
  window._webReviewInitTimer = null;
  clearTimeout(window._webReviewSseTimer);
  window._webReviewSseTimer = null;
  clearInterval(window._webReviewIntervalTimer);
  window._webReviewIntervalTimer = null;
  window._webReviewIntervalMs = null;
  clearInterval(window._webReviewReinforceTimer);
  window._webReviewReinforceTimer = null;
  window._webReviewChecking = false;
  window._webReviewModalActionLock = false;
  window._webReviewLastAlertData = null;
  window._webReviewLastMeta = null;
  window._webReviewItemsById = null;
  window.removeWebReviewBanner();
  window.closeWebReviewAlertModal();
  window.closeWebPreExpeditionGuardModal();
};

window.startWebDeliveryReviewMonitor = function () {
  window.cleanupWebDeliveryReviewMonitor();
  if (!token || me?.role !== 'admin') return;

  // Gatilho 1: 3 segundos após autenticação/renderização inicial da Torre
  window._webReviewInitTimer = setTimeout(() => {
    window.checkWebDeliveryReviewAlerts({ source: 'init' });
  }, 3000);

  // Gatilho 3: Intervalo periódico (padrão 15 min, ajustado por res.interval_min)
  syncWebReviewIntervalTimer(15);

  // Gatilho 4: Verificador leve a cada 60s para o horário de reforço do dia
  window._webReviewReinforceTimer = setInterval(() => {
    if (!token || me?.role !== 'admin') return;
    const clk = getWebReviewBrasiliaClock();
    const todayIso = window._webReviewLastMeta?.hoje_brasilia || clk.isoDate;
    const targetTime = window._webReviewLastMeta?.alert_time_today || (clk.weekdayShort === 'Sat' ? '10:30' : '11:30');
    if (window._webReviewReinforcedDate === todayIso) return;
    if (clk.hhmm >= targetTime) {
      window._webReviewReinforcedDate = todayIso;
      window.checkWebDeliveryReviewAlerts({ source: 'reinforcement', forceIgnoreSnooze: false });
    }
  }, 60 * 1000);
};

window.hasWebOrderInSelection = function (ids) {
  const idSet = new Set((ids || []).map(x => String(x || '').trim()).filter(Boolean));
  if (!idSet.size) return false;
  const groups = Array.isArray(window._logisticsGroups) ? window._logisticsGroups : [];
  for (const grp of groups) {
    for (const sg of (grp.subgrupos || [])) {
      for (const p of (sg.pedidos || [])) {
        if (idSet.has(String(p.id)) && (grp.grupo === 'WEB' || p.origem === 'WEB')) {
          return true;
        }
      }
    }
  }
  const webOrdersMap = window._webExpOrdersById || {};
  for (const id of idSet) {
    if (webOrdersMap[id]) return true;
  }
  return false;
};

async function fetchWebReviewAlertsWithTimeout(timeoutMs = 2500) {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  const reqId = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  try {
    const r = await fetch(API + '/api/logistics/web-review-alerts', {
      method: 'GET',
      headers: {
        'x-request-id': reqId,
        'content-type': 'application/json',
        ...(token ? { authorization: 'Bearer ' + token } : {})
      },
      ...(controller ? { signal: controller.signal } : {})
    });
    if (!r.ok) {
      throw new Error(`HTTP ${r.status}`);
    }
    return await r.json();
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function syncIncludedSeparacaoOrdersInDom(mergedIds, addedIds) {
  const addSet = new Set((addedIds || []).map(x => String(x)));
  if (window._webExpSelectedIds instanceof Set) {
    addSet.forEach(id => window._webExpSelectedIds.add(id));
  }
  addSet.forEach(id => {
    document.querySelectorAll(`.web-exp-order-cb[value="${CSS.escape(id)}"]`).forEach(cb => {
      cb.checked = true;
      const card = cb.closest('.web-exp-order-card');
      if (card) card.classList.add('is-selected');
    });
    document.querySelectorAll(`.routeOrder[value="${CSS.escape(id)}"], .load-order[value="${CSS.escape(id)}"]`).forEach(cb => {
      cb.checked = true;
    });
  });
  if (typeof window.updateWebExpSelectionBar === 'function' && document.getElementById('webExpActionBar')) {
    window.updateWebExpSelectionBar();
  }
  if (typeof window.updateDelivSelectionCounter === 'function' && document.getElementById('delivSelectedCount')) {
    window.updateDelivSelectionCounter();
  }
}

function openWebPreExpeditionGuardModal({ selectedIds, missedSeparacao, missedPendentes, proceedCallback }) {
  window.closeWebPreExpeditionGuardModal();
  const missedAll = [...missedSeparacao, ...missedPendentes];

  const listHtml = missedAll.map(it => {
    const isPending = it.status === 'PENDENTE';
    const stageBadge = isPending
      ? '<span class="badge web-review-status-pill is-pending">Aguardando Triagem</span>'
      : '<span class="badge web-review-status-pill is-separacao">Aguardando Seleção/Expedição</span>';
    return `
      <div class="web-pre-guard-item">
        <div class="web-review-item-head">
          <strong class="web-review-item-num">${esc(it.numero)}</strong>
          ${stageBadge}
        </div>
        <div class="web-review-item-meta">
          <strong>${esc(it.cliente_nome || 'Cliente')}</strong> · 📍 ${esc(it.bairro || 'Sem bairro')}
        </div>
      </div>
    `;
  }).join('');

  const modalEl = document.createElement('div');
  modalEl.id = 'webPreExpeditionGuardModal';
  modalEl.className = 'web-pre-guard-backdrop';
  modalEl.onclick = (e) => {
    if (e.target === modalEl) window.closeWebPreExpeditionGuardModal();
  };
  modalEl.innerHTML = `
    <div class="web-pre-guard-panel" role="dialog" aria-modal="true" aria-labelledby="webPreGuardTitle">
      <div class="web-pre-guard-head">
        <div>
          <h2 id="webPreGuardTitle">Conferência Pré-Expedição — Pedidos da Loja Online Previstos para Hoje</h2>
          <p class="web-pre-guard-subtitle">Identificamos ${missedAll.length} pedido(s) da Loja Online com entrega prevista para hoje que ficaram fora desta seleção.</p>
        </div>
        <button type="button" class="btn web-review-modal-close" aria-label="Fechar" onclick="closeWebPreExpeditionGuardModal()">×</button>
      </div>
      <div class="web-pre-guard-body">
        ${listHtml}
      </div>
      <div class="web-pre-guard-footer">
        ${missedSeparacao.length > 0 ? `<button type="button" class="btn primary" id="btnWebGuardIncludeSep">Incluir pedidos em separação na lista agora</button>` : ''}
        ${missedPendentes.length > 0 ? `<button type="button" class="btn web-pre-guard-btn-triage" id="btnWebGuardGoTriage">Ir revisar pedidos em triagem</button>` : ''}
        <button type="button" class="btn web-pre-guard-btn-proceed" id="btnWebGuardProceedAnyway">Prosseguir mesmo assim (confirmado)</button>
      </div>
    </div>
  `;
  document.body.appendChild(modalEl);

  const btnInclude = document.getElementById('btnWebGuardIncludeSep');
  if (btnInclude) {
    btnInclude.onclick = async () => {
      const addedIds = missedSeparacao.map(it => String(it.id));
      const mergedIds = [...new Set([...selectedIds, ...addedIds])];
      syncIncludedSeparacaoOrdersInDom(mergedIds, addedIds);
      window.closeWebPreExpeditionGuardModal();
      await proceedCallback(mergedIds);
    };
  }

  const btnTriage = document.getElementById('btnWebGuardGoTriage');
  if (btnTriage) {
    btnTriage.onclick = async () => {
      window.closeWebPreExpeditionGuardModal();
      const appEl = document.querySelector('.app');
      if (appEl) appEl.classList.add('view-open');
      if (document.getElementById('deliveryRoutesDashboard')?.style.display === 'block') {
        await window.openDeliveryRoutesDashboard('web_expedicao');
      } else {
        await show('logistics');
        if (typeof window.openDeliveryRoutesDashboard === 'function') {
          await window.openDeliveryRoutesDashboard('web_expedicao');
        }
      }
      const triagePanel = document.querySelector('#webExpedicaoTabRoot .panel');
      if (triagePanel && typeof triagePanel.scrollIntoView === 'function') {
        triagePanel.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    };
  }

  const btnProceed = document.getElementById('btnWebGuardProceedAnyway');
  if (btnProceed) {
    btnProceed.onclick = async () => {
      window.closeWebPreExpeditionGuardModal();
      await proceedCallback(selectedIds);
    };
  }
}

window.runWithPreExpeditionGuard = async function (selectedIds, proceedCallback, options = {}) {
  const normalizedIds = [...new Set((selectedIds || []).map(x => String(x || '').trim()).filter(Boolean))];
  if (typeof proceedCallback !== 'function') return;
  if (window._webPreGuardChecking) return;

  window._webPreGuardChecking = true;
  let res = null;
  try {
    res = await fetchWebReviewAlertsWithTimeout(2500);
  } catch (_) {
    window._webPreGuardChecking = false;
    toast('Não foi possível verificar pendências da Loja Online; prosseguindo com a expedição.');
    return await proceedCallback(normalizedIds);
  }
  window._webPreGuardChecking = false;

  if (!res || res.suppressed_by_holiday || !Array.isArray(res.items) || res.items.length === 0) {
    return await proceedCallback(normalizedIds);
  }

  const selectedSet = new Set(normalizedIds);
  const missedSeparacao = res.items.filter(it => it.status === 'SEPARACAO' && !selectedSet.has(String(it.id)));
  const missedPendentes = res.items.filter(it => it.status === 'PENDENTE' && !selectedSet.has(String(it.id)));

  if (missedSeparacao.length === 0 && missedPendentes.length === 0) {
    return await proceedCallback(normalizedIds);
  }

  openWebPreExpeditionGuardModal({
    selectedIds: normalizedIds,
    missedSeparacao,
    missedPendentes,
    proceedCallback,
    options
  });
};

window.saveDepotCoordinates = async function () {
  const lat = document.getElementById('depotLatInput')?.value?.trim() || '';
  const lng = document.getElementById('depotLngInput')?.value?.trim() || '';
  try {
    await api('/api/settings', { method: 'POST', body: JSON.stringify({ chave: 'deposito_latitude', valor: lat }) });
    await api('/api/settings', { method: 'POST', body: JSON.stringify({ chave: 'deposito_longitude', valor: lng }) });
    toast('Coordenadas do depósito salvas com sucesso!');
  } catch (e) {
    toast(e.message);
  }
};
async function routeConfigModal(x = null) {
  const bs = (x?.bairros || []).map(b => b.bairro);
  const bRes = await api('/api/city-bairros').catch(() => ({ items: window._cityBairrosList || [] }));
  const cityBairros = bRes.items || window._cityBairrosList || [];
  const selectedSet = new Set(bs.map(b => String(b).toLowerCase()));
  modal(x ? 'Editar rota' : 'Nova rota', `<form id="routeConfigForm" class="form"><div class="field" style="grid-column:1/-1"><label>Nome da rota</label><input name="nome" required value="${esc(x?.nome || '')}"></div><div class="field" style="grid-column:1/-1"><label>Bairros Atendidos (Lista Pré-Determinada — Governador Valadares - MG)</label><input type="text" class="field-input search" style="margin-bottom:8px;width:100%" placeholder="🔍 Filtrar bairro na lista..." oninput="const q=this.value.toLowerCase().trim();document.querySelectorAll('#routeCfgBairrosChecklist .route-cfg-bairro-opt').forEach(el=>{el.style.display=!q||el.dataset.bname.includes(q)?'inline-flex':'none'})"><div id="routeCfgBairrosChecklist" style="max-height:240px;overflow-y:auto;padding:10px;border:1px solid #cbd5e1;border-radius:8px;background:#f8fafc;display:flex;flex-wrap:wrap;gap:6px">${cityBairros.map(b => `<label class="route-cfg-bairro-opt badge" data-bname="${esc(b.toLowerCase())}" style="cursor:pointer;display:inline-flex;align-items:center;gap:5px;padding:5px 10px;background:#ffffff;color:#061a4f;border:1px solid #cbd5e1;border-radius:6px;font-weight:700;font-size:12px"><input type="checkbox" class="route-cfg-bairro-cb" value="${esc(b)}" ${selectedSet.has(b.toLowerCase()) ? 'checked' : ''}> ${esc(b)}</label>`).join('')}</div></div><div class="actions"><button class="btn primary">Salvar rota</button></div></form>`);
  $('#routeConfigForm').onsubmit = async e => { e.preventDefault(); const b = Object.fromEntries(new FormData(e.currentTarget)); b.bairros = [...e.currentTarget.querySelectorAll('.route-cfg-bairro-cb:checked')].map(cb => cb.value.trim()).filter(Boolean); try { await api(x ? '/api/logistics/route-config/' + x.id : '/api/logistics/route-config', { method: x ? 'PUT' : 'POST', body: JSON.stringify(b) }); closeModal(); if (document.getElementById('sellerRoutesDashboard')?.style.display === 'block' && window.renderSellerRoutesDashboardContent) { await window.renderSellerRoutesDashboardContent() } else { show('logistics') } } catch (z) { toast(z.message) } }
}
function _legacyRouteConfigModal(x = null) {
  const bs = (x?.bairros || []).map(b => b.bairro);
  modal(x ? 'Editar rota' : 'Nova rota', `<form id="routeConfigForm" class="form"><div class="field"><label>Nome da rota</label><input name="nome" required value="${esc(x?.nome || '')}"></div><div class="field" style="grid-column:1/-1"><label>Bairros (um por linha)</label><textarea name="bairros" rows="8" placeholder="Centro\nIndustrial\nFuncionários">${esc(bs.join('\n'))}</textarea></div><div class="actions"><button class="btn primary">Salvar rota</button></div></form>`);
  $('#routeConfigForm').onsubmit = async e => { e.preventDefault(); const b = Object.fromEntries(new FormData(e.currentTarget)); b.bairros = b.bairros.split(/\n|,/).map(x => x.trim()).filter(Boolean); try { await api(x ? '/api/logistics/route-config/' + x.id : '/api/logistics/route-config', { method: x ? 'PUT' : 'POST', body: JSON.stringify(b) }); closeModal(); show('logistics') } catch (z) { toast(z.message) } }
}
async function assignSellerRoute() { try { await api('/api/logistics/route-assignments', { method: 'POST', body: JSON.stringify({ vendedor_id: $('#assignSeller').value, dia_semana: Number($('#assignDay').value), rota_config_id: $('#assignRoute').value }) }); toast('Rota designada ao vendedor'); show('logistics') } catch (e) { toast(e.message) } }
async function removeRouteAssignment(vid, dia) { if (!confirm('Remover designação de rota deste vendedor neste dia?')) return; try { await api('/api/logistics/route-assignments/' + vid + '/' + dia, { method: 'DELETE' }); toast('Designação removida'); show('logistics') } catch (e) { toast(e.message) } }
async function generateLoadingList() {
  const ids = [...document.querySelectorAll('.load-order:checked')].map(x => x.value);
  if (!ids.length) return toast('Selecione os pedidos para gerar a lista de carregamento.');
  const execute = async (finalIds) => {
    const seller = window._currentLogisticsSellerFilter || '';
    try {
      const x = await api('/api/logistics/loading-list', { method: 'POST', body: JSON.stringify({ pedido_ids: finalIds, vendedor: seller }) });
      const sellerName = seller || x.vendedor || '';
      modal('Lista de carregamento', `<div class="panel" style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px">
      <div>
        <strong>Produtos para carregamento</strong>
        ${sellerName ? `<div style="font-size:13px; color:var(--xv-primary,#fd5e02); margin-top:2px;">👤 <strong>Vendedor:</strong> ${esc(sellerName)}</div>` : ''}
        <div style="font-size:12px; color:var(--muted); margin-top:2px;">${finalIds.length} pedido(s) selecionado(s) · Total: ${x.total_produtos || 0} volumes</div>
      </div>
      <div style="display:flex; gap:8px; flex-wrap:wrap">
        <button class="btn primary" onclick="downloadAuthPost('/api/logistics/loading-list/pdf',{pedido_ids:parseJsonArg('${jsonArg(finalIds)}'),vendedor:parseJsonArg('${jsonArg(sellerName)}')},'Lista_Carregamento.pdf')">Gerar PDF</button>
        <button class="btn" onclick="downloadAuthPost('/api/logistics/loading-list/orders-pdf',{pedido_ids:parseJsonArg('${jsonArg(finalIds)}')},'Pedidos_Carregamento.pdf')">🖨️ Imprimir Pedidos em PDF</button>
      </div>
    </div>
    <div class="tablewrap"><table class="table"><thead><tr><th style="width:130px">Quantidade</th><th>Descrição do Produto</th></tr></thead><tbody>${x.produtos.map(p => {
        const u = String(p.unidade || 'UN').trim().toUpperCase();
        const unitTag = (u === 'UND' || u === 'UNIDADE' || u === 'UNIDADES') ? 'UN' : (u || 'UN');
        return `<tr><td style="width:130px;font-size:1.15em;white-space:nowrap"><strong style="color:var(--xv-primary,#fd5e02)">${p.quantidade_total}</strong> <span style="font-size:11px;font-weight:800;background:#edf2f8;color:#061a4f;border:1px solid #cbd5e1;padding:2px 6px;border-radius:4px;margin-left:4px;display:inline-block;letter-spacing:0.5px">${esc(unitTag)}</span></td><td style="font-size:1.05em;font-weight:750">${esc(p.produto_nome)}</td></tr>`;
      }).join('')}</tbody></table></div>
    <div class="panel" style="margin-top:16px; margin-bottom:0; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:12px; border-top:1px solid var(--border)">
      <div style="font-size:13px; color:var(--muted)">
        Finalização dos pedidos desta lista:
      </div>
      <div style="display:flex; gap:10px; flex-wrap:wrap">
        <button class="btn primary" style="background:#10b981; border-color:#10b981; font-weight:800; display:inline-flex; align-items:center; gap:6px" onclick="closeModal(); makeRouteModal()">
          🚚 Prosseguir com Motorista →
        </button>
        <button class="btn good" style="background:#059669; border-color:#059669; font-weight:800; display:inline-flex; align-items:center; gap:6px" onclick="completeOrdersWithoutDriver(parseJsonArg('${jsonArg(finalIds)}'))">
          ✓ Concluir Pedidos Sem Motorista
        </button>
      </div>
    </div>`);
    } catch (e) { toast(e.message) }
  };
  if (typeof window.hasWebOrderInSelection === 'function' && window.hasWebOrderInSelection(ids) && typeof window.runWithPreExpeditionGuard === 'function') {
    return window.runWithPreExpeditionGuard(ids, execute, { source: 'expedicao', actionLabel: 'Gerar Lista de Carregamento' });
  }
  return execute(ids);
}

window.completeOrdersWithoutDriver = async function (idsArg) {
  let ids = [];
  if (Array.isArray(idsArg) && idsArg.length) {
    ids = idsArg;
  } else if (typeof idsArg === 'string' && idsArg.trim()) {
    ids = idsArg.split(',').map(s => s.trim()).filter(Boolean);
  } else {
    ids = [...document.querySelectorAll('.routeOrder:checked, .load-order:checked')].map(x => x.value);
    ids = [...new Set(ids)];
  }
  if (!ids.length) return toast('Selecione os pedidos que deseja concluir.');

  if (!confirm(`Deseja realmente CONCLUIR ${ids.length} pedido(s) selecionado(s) sem enviar ao motorista?\n\n• As mercadorias serão baixadas do estoque definitivamente.\n• Os pedidos passarão para o status CONCLUÍDO.\n• Nenhuma rota será criada para motoristas.`)) {
    return;
  }

  try {
    toast(`Concluindo ${ids.length} pedido(s)...`);
    const res = await api('/api/logistics/orders/complete-direct', {
      method: 'POST',
      body: JSON.stringify({ pedido_ids: ids })
    });
    closeModal();
    toast(`✓ ${res.concluidos || ids.length} pedido(s) concluído(s) com sucesso sem envio a motorista!`);

    Realtime.emit('orders_changed', { ids, status: 'CONCLUIDO' });
    Realtime.emit('stock_changed');
    Realtime.emit('dashboard_changed');

    if (document.getElementById('deliveryRoutesDashboard')?.style.display === 'block') {
      await renderDeliveryRoutesDashboardContent();
    } else if (document.getElementById('logisticsModalityDashboard')?.style.display === 'block') {
      window.renderModalityDashboard(window._currentLogisticsGrupoKey || 'TODOS', window._currentLogisticsSellerFilter || '');
    } else {
      show('logistics');
    }
  } catch (e) {
    toast(e.message || 'Erro ao concluir pedidos', true);
  }
};
async function makeRouteModal() {
  const ids = [...document.querySelectorAll('.routeOrder:checked')].map(x => x.value);
  if (!ids.length) return toast('Selecione os pedidos para roteirizar.');

  const execute = async (finalIds) => {
    // Fetch all active drivers
    const driversReq = await api('/api/users');
    const allDrivers = driversReq.items.filter(x => x.role === 'driver' && x.ativo === 1);

    // Fetch active routes to filter out drivers already in a route
    const routesReq = await api('/api/logistics/routes');
    const busyDrivers = routesReq.items.filter(r => r.status !== 'CONCLUIDA').map(r => r.motorista_id);

    const availableDrivers = allDrivers.filter(d => !busyDrivers.includes(d.id));

    modal('🚚 Gerar Rota & Designar Motorista', `<form id="generateRouteForm" class="form">
        <div class="field"><label>Motorista Responsável (disponível)</label>
        <select name="motorista_id" required>
          ${availableDrivers.length ? availableDrivers.map(d => '<option value="' + d.id + '">👤 ' + esc(d.nome) + ' (' + esc(d.email) + ')</option>').join('') : '<option value="" disabled selected>Nenhum motorista disponível no momento</option>'}
        </select></div>
        <div class="field" style="grid-column:1/-1">
          <p>Você selecionou <strong>${finalIds.length}</strong> pedido(s) para esta rota de entrega.</p>
          <p class="muted" style="font-size:12px;margin-top:4px">O itinerário e a sequência de paradas serão calculados automaticamente pela malha viária real (OpenStreetMap OSRM).</p>
        </div>
        <div class="actions"><button class="btn primary" ${!availableDrivers.length ? 'disabled' : ''}>Confirmar e Iniciar Rota</button></div>
      </form>`);

    $('#generateRouteForm').onsubmit = async e => {
      e.preventDefault();
      closeModal();
      toast('Gerando rota logística e calculando itinerário...');
      try {
        await api('/api/logistics/routes', {
          method: 'POST', body: JSON.stringify({
            motorista_id: new FormData(e.currentTarget).get('motorista_id'),
            pedido_ids: finalIds
          })
        });
        toast('Rota gerada com sucesso!');
        Realtime.emit('routes_changed', { ids: finalIds });
        Realtime.emit('orders_changed', { ids: finalIds, status: 'ROTA' });
        if (document.getElementById('deliveryRoutesDashboard')?.style.display === 'block') {
          window._deliveryActiveTab = 'historico';
          await renderDeliveryRoutesDashboardContent();
        } else {
          refreshCurrentViewSilently('routes_changed');
        }
      } catch (ex) { toast(ex.message, true) }
    };
  };

  if (typeof window.hasWebOrderInSelection === 'function' && window.hasWebOrderInSelection(ids) && typeof window.runWithPreExpeditionGuard === 'function') {
    return window.runWithPreExpeditionGuard(ids, execute, { source: 'expedicao', actionLabel: 'Gerar Rota & Designar Motorista' });
  }
  return execute(ids);
}
async function reports(v, periodParam) {
  let st = null;
  if (typeof periodParam === 'object' && periodParam !== null) {
    st = periodParam;
  } else if (typeof periodParam === 'string' && periodParam) {
    st = { mode: periodParam };
    if (periodParam === 'semana' || periodParam === 'mes') {
      st = Object.assign({}, window.getDefaultPeriodState(), { mode: periodParam });
    }
  }
  window._reportsPeriodState = st || window._reportsPeriodState || window.getDefaultPeriodState();
  st = window._reportsPeriodState;
  const calc = window.calculatePeriodRange(st);
  st.inicio = calc.inicio;
  st.fim = calc.fim;
  st.label = calc.label;

  v.innerHTML = '<div class="panel">Carregando relatórios gerenciais e análise de lucros...</div>';
  const qp = [];
  if (st.inicio) qp.push('inicio=' + encodeURIComponent(st.inicio));
  if (st.fim) qp.push('fim=' + encodeURIComponent(st.fim));
  if (st.mode) qp.push('periodo=' + encodeURIComponent(st.mode));
  const qStr = qp.length ? '?' + qp.join('&') : '';

  const r = await api('/api/reports' + qStr);
  const originLabels = { VENDEDOR: 'Vendedor Externo', BALCAO: 'Frente de Loja / PDV', WEB: 'Loja Online (Web)' };
  const tot = r.totaisLucro || { receita_total: 0, custo_total: 0, lucro_total: 0, margem_geral_pct: 0 };

  v.innerHTML = `
    ${window.renderPeriodFilterComponent('reportsPeriodWidget', st, 'onReportsPeriodChanged')}

    <!-- CARDS DE CONSOLIDAÇÃO FINANCEIRA E LUCRO -->
    <div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:14px;margin-bottom:18px">
      <div class="card kpi">
        <div class="kpi-title"><span class="kpi-dot"></span><span>Receita Faturada</span></div>
        <div class="v">${brl(tot.receita_total)}</div>
      </div>
      <div class="card kpi">
        <div class="kpi-title"><span class="kpi-dot"></span><span>Custo Mercadorias</span></div>
        <div class="v">${brl(tot.custo_total)}</div>
      </div>
      <div class="card kpi">
        <div class="kpi-title"><span class="kpi-dot"></span><span>Lucro Real</span></div>
        <div class="v">${brl(tot.lucro_total)}</div>
      </div>
      <div class="card kpi">
        <div class="kpi-title"><span class="kpi-dot"></span><span>Margem de Lucro</span></div>
        <div class="v">${tot.margem_geral_pct}%</div>
      </div>
    </div>

    <!-- TABELA COMPLETA DE LUCRO POR PRODUTO -->
    <div class="panel" style="margin-bottom:18px">
      <div class="panel-title" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px">
        <div>
          <h3 style="margin:0">📊 Medição de Lucro por Produto</h3>
          <p class="muted" style="margin:4px 0 0;font-size:12px">Cálculo de margem baseado no custo de aquisição da compra e histórico de vigência.</p>
        </div>
        <div class="actions">
          <input id="profitProductSearch" class="search" style="max-width:280px" placeholder="Filtrar por produto ou SKU..." oninput="filterProfitTable(this.value)">
        </div>
      </div>
      <div class="tablewrap" style="max-height:450px;overflow-y:auto">
        <table class="table" id="profitReportTable">
          <thead>
            <tr>
              <th>Produto</th>
              <th>SKU</th>
              <th>Qtd Vendida</th>
              <th>Receita Total</th>
              <th>Custo Efetivo</th>
              <th>Lucro Gerado</th>
              <th>Margem (%)</th>
              <th>Ações</th>
            </tr>
          </thead>
          <tbody>
            ${(r.topProdutos || []).map(p => `
              <tr data-ptext="${esc(productSearchHaystack(p))}">
                <td><strong>${esc(p.nome)}</strong></td>
                <td><small class="muted">${esc(p.sku || '-')}</small></td>
                <td><strong>${p.quantidade} un</strong></td>
                <td>${brl(p.faturamento)}</td>
                <td>${brl(p.custo_total)}</td>
                <td><strong style="color:${Number(p.lucro_bruto) >= 0 ? '#10b981' : '#ef4444'}">${brl(p.lucro_bruto)}</strong></td>
                <td>
                  <span class="badge" style="background:${Number(p.margem_pct) >= 30 ? 'rgba(16,185,129,0.15)' : Number(p.margem_pct) > 0 ? 'rgba(245,158,11,0.15)' : 'rgba(239,68,68,0.15)'};color:${Number(p.margem_pct) >= 30 ? '#10b981' : Number(p.margem_pct) > 0 ? '#f59e0b' : '#ef4444'};font-weight:700">
                    ${p.margem_pct}%
                  </span>
                </td>
                <td>
                  <button class="btn" style="padding:4px 8px;font-size:12px" onclick="productCostHistoryModal('${p.id}',parseJsonArg('${jsonArg(p.nome)}'))">📜 Linha do Tempo</button>
                </td>
              </tr>
            `).join('') || '<tr><td colspan="8">Nenhum produto concluído no período selecionado.</td></tr>'}
          </tbody>
        </table>
      </div>
    </div>

    <!-- CARDS EXISTENTES DE CANAIS E OPERAÇÃO -->
    <div class="grid">
      <div class="card">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
          <h3 style="margin:0;display:flex;align-items:center;gap:6px"><span>🛒</span> Vendas da Loja Online</h3>
          <span class="badge">Canal Web</span>
        </div>
        <div style="padding:12px 14px;background:#ffffff;border:1px solid #dfe6ef;border-radius:10px;margin-bottom:12px;box-shadow:0 2px 8px rgba(6,26,79,0.04)">
          <div style="font-size:24px;font-weight:850;color:var(--xv-brand-navy,#061a4f);letter-spacing:-0.5px">${brl(r.lojaOnline?.faturamento || 0)}</div>
          <small style="color:#64748b;font-weight:750;font-size:12px;display:block;margin-top:2px">${r.lojaOnline?.pedidos || 0} pedido(s) concluído(s)</small>
        </div>
        ${(r.lojaOnline?.clientes || []).length ? `
          <small class="muted" style="font-weight:700;display:block;margin-bottom:6px">Clientes da Loja Online:</small>
          ${r.lojaOnline.clientes.map(x => `<p style="margin:4px 0">${esc(x.nome)} — <strong>${x.pedidos} pedidos</strong> — <span class="orange">${brl(x.faturamento)}</span></p>`).join('')}
        `: '<p class="muted">Nenhuma venda concluída na loja online no período.</p>'}
      </div>
      <div class="card">
        <h3>Por Modalidade (Origem)</h3>
        ${(r.origens || []).map(x => `<p><strong>${originLabels[x.origem] || x.origem}:</strong> ${x.pedidos} pedidos — <span class="orange">${brl(x.faturamento)}</span></p>`).join('') || '<p class="muted">Nenhum pedido no período.</p>'}
      </div>
      <div class="card">
        <h3>Vendedores Externos</h3>
        ${r.vendedores.map(x => `<p>${esc(x.nome)} — <strong>${x.pedidos} pedidos</strong> — ${brl(x.faturamento)}</p>`).join('') || '<p class="muted">Sem vendas de vendedores no período.</p>'}
      </div>
      <div class="card">
        <h3>Frente de Loja / PDV</h3>
        ${(r.balcao || []).map(x => `<p>${esc(x.nome)} — <strong>${x.pedidos} pedidos</strong> — ${brl(x.faturamento)}</p>`).join('') || '<p class="muted">Sem vendas no balcão no período.</p>'}
      </div>
    </div>
  `;
}

async function openProfitReportModal(periodo = 'geral') {
  let overlay = document.getElementById('profitFullscreenDashboard');
  if (!overlay) {
    overlay = document.createElement('div');
    overlay.id = 'profitFullscreenDashboard';
    overlay.style = 'position:fixed;inset:0;background:var(--xv-dark,#0a1019);z-index:99999;overflow-y:auto;padding:24px;box-sizing:border-box;display:flex;flex-direction:column;';
    document.body.appendChild(overlay);
  } else {
    overlay.style.display = 'flex';
  }
  document.body.style.overflow = 'hidden';
  await renderProfitReportModalContent(periodo);
}

function closeProfitFullscreenDashboard() {
  const overlay = document.getElementById('profitFullscreenDashboard');
  if (overlay) overlay.style.display = 'none';
  document.body.style.overflow = '';
}

async function renderProfitReportModalContent(periodParam) {
  const container = document.getElementById('profitFullscreenDashboard');
  if (!container) return;

  let st = null;
  if (typeof periodParam === 'object' && periodParam !== null) {
    st = periodParam;
  } else if (typeof periodParam === 'string' && periodParam) {
    st = { mode: periodParam };
    if (periodParam === 'semana' || periodParam === 'mes') {
      st = Object.assign({}, window.getDefaultPeriodState(), { mode: periodParam });
    }
  }
  window._profitModalPeriodState = st || window._profitModalPeriodState || window._reportsPeriodState || window.getDefaultPeriodState();
  st = window._profitModalPeriodState;
  const calc = window.calculatePeriodRange(st);
  st.inicio = calc.inicio;
  st.fim = calc.fim;
  st.label = calc.label;

  container.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;padding:12px 18px;background:#0d1624;border:1px solid #203248;border-radius:12px;margin-bottom:20px;box-shadow:0 6px 20px rgba(0,0,0,0.3)">
      <div style="display:flex;align-items:center;gap:12px">
        <span style="font-size:28px">📊</span>
        <div>
          <h2 style="margin:0;font-size:20px;color:#fff;font-weight:800;letter-spacing:-0.3px">Relatórios Gerenciais & Lucratividade Real</h2>
          <span class="muted" style="font-size:13px">Torre de Controle · Painel em Tela Cheia</span>
        </div>
      </div>
      <div style="display:flex;align-items:center;gap:12px">
        <button class="btn" style="background:#1e293b;border-color:#334155;color:#fff;font-size:14px;padding:8px 16px;display:flex;align-items:center;gap:8px" onclick="closeProfitFullscreenDashboard()">
          <span>✕</span> Fechar Tela Cheia
        </button>
      </div>
    </div>
    <div id="profitFullscreenBody" style="flex:1">
      <div class="panel">Carregando dados consolidados de lucros...</div>
    </div>
  `;

  const bodyEl = document.getElementById('profitFullscreenBody');
  if (!bodyEl) return;

  try {
    const qp = [];
    if (st.inicio) qp.push('inicio=' + encodeURIComponent(st.inicio));
    if (st.fim) qp.push('fim=' + encodeURIComponent(st.fim));
    if (st.mode) qp.push('periodo=' + encodeURIComponent(st.mode));
    const qStr = qp.length ? '?' + qp.join('&') : '';

    const r = await api('/api/reports' + qStr);
    const tot = r.totaisLucro || { receita_total: 0, custo_total: 0, lucro_total: 0, margem_geral_pct: 0 };

    bodyEl.innerHTML = `
      ${window.renderPeriodFilterComponent('profitModalPeriodWidget', st, 'onProfitModalPeriodChanged')}

      <!-- CARDS DE CONSOLIDAÇÃO FINANCEIRA -->
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:14px;margin-bottom:22px">
        <div class="card kpi" style="border-left:4px solid var(--xv-brand-orange,#fd5e02)!important;background:#ffffff!important;padding:16px 18px!important">
          <div class="kpi-title"><span class="kpi-dot"></span><span>Receita Faturada</span></div>
          <div class="v">${brl(tot.receita_total)}</div>
        </div>
        <div class="card kpi" style="border-left:4px solid var(--xv-brand-orange,#fd5e02)!important;background:#ffffff!important;padding:16px 18px!important">
          <div class="kpi-title"><span class="kpi-dot"></span><span>Custo Mercadorias</span></div>
          <div class="v">${brl(tot.custo_total)}</div>
        </div>
        <div class="card kpi" style="border-left:4px solid var(--xv-brand-orange,#fd5e02)!important;background:#ffffff!important;padding:16px 18px!important">
          <div class="kpi-title"><span class="kpi-dot"></span><span>Lucro Real</span></div>
          <div class="v">${brl(tot.lucro_total)}</div>
        </div>
        <div class="card kpi" style="border-left:4px solid var(--xv-brand-orange,#fd5e02)!important;background:#ffffff!important;padding:16px 18px!important">
          <div class="kpi-title"><span class="kpi-dot"></span><span>Margem de Lucro</span></div>
          <div class="v">${tot.margem_geral_pct}%</div>
        </div>
      </div>

      <!-- TABELA DE PRODUTOS -->
      <div class="panel" style="margin-bottom:20px;border-radius:12px;box-shadow:0 8px 24px rgba(0,0,0,0.25)">
        <div class="panel-title" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:14px;padding-bottom:12px">
          <div>
            <h3 style="margin:0;font-size:18px;display:flex;align-items:center;gap:8px"><span>📊</span> Medição de Lucro por Produto</h3>
            <p class="muted" style="margin:4px 0 0;font-size:13px">Detalhamento unitário de faturamento, custo efetivo congelado e margens apuradas.</p>
          </div>
          <div class="actions">
            <input id="profitModalSearch" class="search" style="min-width:320px;padding:10px 14px;font-size:14px" placeholder="Filtrar por produto ou SKU..." oninput="filterProfitModalTable(this.value)">
          </div>
        </div>
        <div class="tablewrap" style="max-height:calc(100vh - 430px);min-height:300px;overflow-y:auto">
          <table class="table" id="profitModalTable" style="width:100%">
            <thead style="position:sticky;top:0;background:#0e1724;z-index:2">
              <tr>
                <th>Produto</th>
                <th>SKU</th>
                <th>Qtd Vendida</th>
                <th>Receita Total</th>
                <th>Custo Efetivo</th>
                <th>Lucro Gerado</th>
                <th>Margem (%)</th>
                <th style="text-align:right">Ações</th>
              </tr>
            </thead>
            <tbody>
              ${(r.topProdutos || []).map(p => `
                <tr data-ptext="${esc(productSearchHaystack(p))}">
                  <td><strong style="font-size:14px;color:#fff">${esc(p.nome)}</strong></td>
                  <td><small class="muted" style="font-size:12px">${esc(p.sku || '-')}</small></td>
                  <td><strong>${p.quantidade} un</strong></td>
                  <td><span style="color:#e2e8f0;font-weight:600">${brl(p.faturamento)}</span></td>
                  <td><span class="muted">${brl(p.custo_total)}</span></td>
                  <td><strong style="color:${Number(p.lucro_bruto) >= 0 ? '#10b981' : '#ef4444'};font-size:14px">${brl(p.lucro_bruto)}</strong></td>
                  <td>
                    <span class="badge" style="background:${Number(p.margem_pct) >= 30 ? 'rgba(16,185,129,0.18)' : Number(p.margem_pct) > 0 ? 'rgba(245,158,11,0.18)' : 'rgba(239,68,68,0.18)'};color:${Number(p.margem_pct) >= 30 ? '#10b981' : Number(p.margem_pct) > 0 ? '#f59e0b' : '#ef4444'};font-weight:800;padding:4px 8px">
                      ${p.margem_pct}%
                    </span>
                  </td>
                  <td style="text-align:right">
                    <button class="btn" style="padding:6px 12px;font-size:12px" onclick="productCostHistoryModal('${p.id}',parseJsonArg('${jsonArg(p.nome)}'))">📜 Linha do Tempo</button>
                  </td>
                </tr>
              `).join('') || '<tr><td colspan="8" style="text-align:center;padding:30px;color:#94a3b8">Nenhum produto concluído no período selecionado.</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>
    `;
  } catch (e) {
    bodyEl.innerHTML = `<div class="panel" style="color:#ef4444">Erro ao carregar relatório: ${esc(e.message)}</div>`;
  }
}

function filterProfitModalTable(q) {
  const sq = normSearch(q).trim();
  document.querySelectorAll('#profitModalTable tbody tr').forEach(r => {
    r.style.display = sq && r.dataset.ptext && !r.dataset.ptext.includes(sq) ? 'none' : '';
  });
}

function filterProfitTable(q) {
  const sq = normSearch(q).trim();
  document.querySelectorAll('#profitReportTable tbody tr').forEach(r => {
    r.style.display = sq && r.dataset.ptext && !r.dataset.ptext.includes(sq) ? 'none' : '';
  });
}

async function productCostHistoryModal(pid, pnome) {
  try {
    modal('Carregando histórico...', '<div class="panel">Consultando linha do tempo de custos...</div>');
    const res = await api('/api/products/' + pid + '/costs-history');
    const p = res.produto;
    const items = res.historico || [];

    const tipoLabels = {
      COMPRA: 'Entrada de Compra (Fornecedor)',
      AJUSTE_MANUAL: 'Ajuste Manual Administrativo',
      INVENTARIO: 'Ajuste de Inventário',
      INICIAL: 'Custo Inicial de Cadastro'
    };
    const tipoBadges = {
      COMPRA: 'background:rgba(59,130,246,0.18);color:#3b82f6',
      AJUSTE_MANUAL: 'background:rgba(249,115,22,0.18);color:#f97316',
      INVENTARIO: 'background:rgba(139,92,246,0.18);color:#8b5cf6',
      INICIAL: 'background:rgba(100,116,139,0.18);color:#64748b'
    };

    // Calcular totais acumulados de vendas e lucro no histórico
    const totalVendido = items.reduce((acc, h) => acc + Number(h.stats?.qtd_vendida || 0), 0);
    const totalLucro = items.reduce((acc, h) => acc + Number(h.stats?.lucro || 0), 0);
    const totalReceita = items.reduce((acc, h) => acc + Number(h.stats?.receita || 0), 0);
    const hasHistory = items.length > 0;
    const hasSales = totalVendido > 0;

    let fallbackBanner = '';
    if (!hasHistory && !Number(p.preco_custo)) {
      fallbackBanner = `
        <div style="background:rgba(239,68,68,0.1);border:1px dashed #ef4444;border-radius:8px;padding:20px;text-align:center;margin:16px 0">
          <div style="font-size:32px;margin-bottom:8px">📦 ✕ 💰</div>
          <strong style="font-size:16px;color:#fca5a5;display:block;margin-bottom:6px">Nenhum Registro de Custo ou Lucro Cadastrado</strong>
          <p class="muted" style="font-size:13px;max-width:540px;margin:0 auto 14px;line-height:1.5">
            Este produto ainda não possui preço de custo definido e nenhuma entrada de compra ou ajuste foi registrada no sistema.
          </p>
          <div style="display:flex;justify-content:center;gap:10px;flex-wrap:wrap">
            <button class="btn btn-primary" onclick="closeModal();show('products');editProduct(parseJsonArg('${jsonArg(p)}'))">
              ✏️ Informar Preço de Custo no Produto
            </button>
            <button class="btn" onclick="closeModal();show('inbound')">
              🏢 Registrar Entrada via Fornecedor
            </button>
          </div>
        </div>
      `;
    } else if (hasHistory && !hasSales) {
      fallbackBanner = `
        <div style="background:rgba(245,158,11,0.08);border:1px dashed #f59e0b;border-radius:8px;padding:16px;margin:12px 0;display:flex;align-items:center;gap:14px">
          <div style="font-size:26px">ℹ️</div>
          <div>
            <strong style="color:#fbbf24;font-size:14px">Sem Movimentação de Vendas no Período</strong>
            <p class="muted" style="margin:4px 0 0;font-size:12px;line-height:1.4">
              O custo está devidamente configurado, porém este produto ainda não possui vendas faturadas/concluídas nos períodos de vigência registrados. O lucro e a margem serão calculados automaticamente assim que houver pedidos concluídos.
            </p>
          </div>
        </div>
      `;
    }

    modal(`Linha do Tempo de Custos & Lucro — ${esc(pnome)}`, `
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px;margin-bottom:14px;background:#0d1624;padding:12px;border:1px solid #203248;border-radius:8px">
        <div>
          <strong style="font-size:15px;color:#fff">${esc(p.nome)}</strong><br>
          <small style="color:#ffffff !important;opacity:1 !important">SKU: ${esc(p.sku || 'Sem SKU')} · Preço de Venda Base: ${brl(p.preco_base)}</small>
        </div>
        <div style="text-align:right">
          <span style="font-size:12px;color:#ffffff !important;display:block">Custo Ativo Atual:</span>
          <strong style="font-size:18px;color:#ffffff !important;display:block">
            ${Number(p.preco_custo) > 0 ? brl(p.preco_custo) : '<span style="color:#ffffff !important;font-size:14px">Não Definido (R$ 0,00)</span>'}
          </strong>
        </div>
      </div>

      ${fallbackBanner}

      <p class="muted" style="font-size:13px;margin-bottom:12px">
        O sistema registra cada alteração com período exato de vigência (data início e término). As vendas realizadas em cada faixa utilizam o custo congelado correspondente.
      </p>

      <div class="tablewrap">
        <table class="table">
          <thead>
            <tr>
              <th>Período de Vigência</th>
              <th>Origem / Tipo</th>
              <th>Custo Unit.</th>
              <th>Detalhes / Fornecedor / Motivo</th>
              <th>Vendas no Período</th>
              <th>Receita</th>
              <th>Lucro Gerado</th>
            </tr>
          </thead>
          <tbody>
            ${items.map(h => {
      const dIni = new Date(h.data_inicio).toLocaleDateString('pt-BR') + ' ' + new Date(h.data_inicio).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
      const dFim = h.data_fim ? (new Date(h.data_fim).toLocaleDateString('pt-BR') + ' ' + new Date(h.data_fim).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })) : '<span class="badge" style="background:#10b981;color:#fff;font-weight:700">VIGENTE ATUAL</span>';
      return `
                <tr>
                  <td>
                    <strong>${dIni}</strong><br>
                    <small class="muted">até ${dFim}</small>
                  </td>
                  <td>
                    <span class="badge" style="${tipoBadges[h.tipo_ajuste] || ''}">
                      ${tipoLabels[h.tipo_ajuste] || h.tipo_ajuste}
                    </span>
                  </td>
                  <td><strong class="orange">${brl(h.custo)}</strong></td>
                  <td>
                    ${esc(h.motivo || '—')}<br>
                    ${h.usuario_nome ? `<small class="muted">Operador: ${esc(h.usuario_nome)}</small>` : ''}
                  </td>
                  <td><strong>${h.stats?.qtd_vendida || 0} un</strong></td>
                  <td>${brl(h.stats?.receita || 0)}</td>
                  <td>
                    <strong style="color:${(h.stats?.lucro || 0) >= 0 ? '#10b981' : '#ef4444'}">${brl(h.stats?.lucro || 0)}</strong>
                    <br><small class="muted">Margem: ${h.stats?.margem_pct || 0}%</small>
                  </td>
                </tr>
              `;
    }).join('') || `
              <tr>
                <td colspan="7" style="text-align:center;padding:24px;color:#94a3b8">
                  <div style="font-size:24px;margin-bottom:6px">🔍</div>
                  <strong>Nenhum histórico de custos registrado para este produto.</strong><br>
                  <span style="font-size:12px">O histórico passa a ser gravado a partir do primeiro custo definido no cadastro ou pela entrada de NFe de fornecedores.</span>
                </td>
              </tr>
            `}
          </tbody>
        </table>
      </div>

      <div class="actions" style="margin-top:16px;justify-content:flex-end">
        <button class="btn" onclick="closeModal()">Fechar</button>
      </div>
    `, '960px');
  } catch (e) {
    toast(e.message, true);
  }
}

async function auditView(v) { const a = await api('/api/audit'); v.innerHTML = `<div class="panel" style="margin-bottom:14px"><div class="panel-title"><div><h3>Auditoria & Backup do Banco de Dados</h3><p class="muted">Registro imutável de ações operacionais e exportação sob demanda do banco SQLite ativo (<code>/var/data/xiquim-vargas.db</code> no Render).</p></div><button type="button" class="btn primary" onclick="downloadDatabaseBackup()">Baixar Banco de Dados</button></div></div><div class="tablewrap"><table class="table"><thead><tr><th>Quando</th><th>Usuário</th><th>Ação</th><th>Entidade</th><th>ID</th></tr></thead><tbody>${a.items.map(x => `<tr><td>${new Date(x.created_at).toLocaleString('pt-BR')}</td><td>${esc(x.user_nome || '-')}</td><td>${esc(x.action)}</td><td>${esc(x.entity)}</td><td>${esc(x.entity_id || '-')}</td></tr>`).join('')}</tbody></table></div>` }
async function ai(v) {
  let status = { configured: false, model: 'openai/gpt-oss-120b' };
  try {
    status = await api('/api/admin/ia/status');
  } catch { }

  v.innerHTML = `
    <div class="panel">
      <div class="panel-title" style="display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:10px">
        <div>
          <h3>Assistente Administrativo</h3>
          
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <span class="badge" style="background:${status.configured ? '#021d60' : '#f59e0b'};color:${status.configured ? '#ffffff' : '#07101a'};font-weight:700">
            ${status.configured ? '✓ Groq Conectado' : '⚠ Chave Groq Pendente'}
          </span>
          <span class="badge" style="background:#0284c7;color:#fff">
            🔒 100% Somente Leitura
          </span>
        </div>
      </div>

      ${!status.configured ? `
        <div style="background:rgba(245,158,11,0.1);border:1px solid rgba(245,158,11,0.3);border-radius:8px;padding:14px;margin-bottom:18px">
          <strong style="color:#fbbf24">Configuração da chave Groq:</strong>
          <p class="muted" style="margin:6px 0 10px;font-size:13px">
            Para ativar as análises inteligentes do modelo <code>${esc(status.model)}</code>, insira sua chave da API do Groq abaixo (ou declare <code>GROQ_API_KEY</code> no arquivo <code>.env</code>):
          </p>
          <div style="display:flex;gap:8px">
            <input id="quickGroqKey" type="password" placeholder="gsk_..." style="flex:1;max-width:400px;background:#ffffff;color:#000000;border:1px solid #cbd5e1;border-radius:6px;padding:8px 12px">
            <button class="btn primary" onclick="saveGroqKey()">Salvar Chave</button>
          </div>
        </div>
      ` : `
        <div style="margin-bottom:14px;display:flex;align-items:center;justify-content:space-between;background:rgba(16,185,129,0.08);border:1px solid rgba(16,185,129,0.2);padding:10px 14px;border-radius:8px">
          <span style="font-size:13px;color:#021d60;font-weight:700">API Groq configurada e pronta para consultas com leitura em todo o banco de dados.</span>
          <button class="btn" style="font-size:12px;padding:4px 10px" onclick="changeGroqKeyModal()">Alterar chave</button>
        </div>
      `}

      <div style="margin-bottom:12px">
        <label style="font-size:12px;color:var(--muted);display:block;margin-bottom:6px">Sugestões rápidas de consulta:</label>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button class="btn" style="font-size:12px;padding:5px 10px" onclick="fillAIQuery('Qual o faturamento geral, total de pedidos e ticket médio?')">Faturamento e pedidos</button>
          <button class="btn" style="font-size:12px;padding:5px 10px" onclick="fillAIQuery('Quais produtos estão com estoque crítico ou zerado?')">Estoque crítico</button>
          <button class="btn" style="font-size:12px;padding:5px 10px" onclick="fillAIQuery('Quais os clientes com maior volume de compras?')">Top clientes</button>
          <button class="btn" style="font-size:12px;padding:5px 10px" onclick="fillAIQuery('Qual a situação das entregas e rotas logísticas hoje?')">Situação logística</button>
        </div>
      </div>

      <textarea id="aimsg" style="width:100%;height:100px;background:#ffffff;color:#000000;border:1px solid #cbd5e1;border-radius:8px;padding:10px;font-family:inherit;font-size:14px" placeholder="Faça uma pergunta sobre qualquer dado do ERP (ex: Quais os produtos mais vendidos da categoria Bebidas?)..."></textarea>
      
      <div style="margin-top:12px;display:flex;align-items:center;gap:12px">
        <button id="aiSubmitBtn" class="btn primary" onclick="askAI()">Consultar IA Administrativa</button>
        <span id="aiLoadingIndicator" style="display:none;color:var(--xv-orange);font-size:13px">⏳ Analisando banco de dados no Groq...</span>
      </div>

      <div id="airespWrap" style="margin-top:20px;display:none">
        <h4 style="margin-bottom:8px">Resposta:</h4>
        <pre id="airesp" style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:16px;white-space:pre-wrap;word-break:break-word;font-size:14px;line-height:1.6;color:#000000"></pre>
        <div id="aiQueriesWrap" style="margin-top:10px"></div>
      </div>
    </div>
  `;
}

window.fillAIQuery = function (text) {
  const el = document.getElementById('aimsg');
  if (el) { el.value = text; el.focus(); }
};

window.saveGroqKey = async function () {
  const val = document.getElementById('quickGroqKey')?.value?.trim();
  if (!val) return toast('Informe a chave Groq.');
  try {
    await api('/api/settings', { method: 'POST', body: JSON.stringify({ chave: 'groq.api_key', valor: val }) });
    toast('Chave Groq configurada com sucesso!');
    show('ai');
  } catch (e) {
    toast(e.message);
  }
};

window.changeGroqKeyModal = function () {
  modal('Alterar Chave Groq API', `
    <form id="groqKeyForm" class="form">
      <div class="field">
        <label>Nova Chave da API (gsk_...)</label>
        <input name="key" type="password" required placeholder="gsk_...">
      </div>
      <div class="actions">
        <button class="btn primary">Salvar Chave</button>
      </div>
    </form>
  `);
  $('#groqKeyForm').onsubmit = async e => {
    e.preventDefault();
    const key = new FormData(e.currentTarget).get('key')?.trim();
    if (!key) return toast('Informe a chave.');
    try {
      await api('/api/settings', { method: 'POST', body: JSON.stringify({ chave: 'groq.api_key', valor: key }) });
      closeModal();
      toast('Chave Groq atualizada com sucesso!');
      show('ai');
    } catch (err) {
      toast(err.message);
    }
  };
};

async function askAI() {
  const msg = $('#aimsg')?.value?.trim();
  if (!msg) return toast('Digite sua pergunta antes de consultar.');

  const btn = document.getElementById('aiSubmitBtn');
  const spinner = document.getElementById('aiLoadingIndicator');
  const respWrap = document.getElementById('airespWrap');
  const respBox = document.getElementById('airesp');
  const queriesWrap = document.getElementById('aiQueriesWrap');

  if (btn) btn.disabled = true;
  if (spinner) spinner.style.display = 'inline';
  if (respWrap) respWrap.style.display = 'none';

  try {
    const x = await api('/api/admin/ia', { method: 'POST', body: JSON.stringify({ message: msg }) });
    if (respBox) respBox.textContent = x.answer;
    if (queriesWrap) {
      if (x.queries && x.queries.length > 0) {
        queriesWrap.innerHTML = `
          <details style="background:rgba(255,255,255,0.03);border:1px solid var(--border);border-radius:6px;padding:10px">
            <summary style="cursor:pointer;color:var(--muted);font-size:12px;font-weight:600">
              🔍 ${x.queries.length} consulta(s) SQL somente-leitura executadas no banco
            </summary>
            <div style="margin-top:8px">
              ${x.queries.map(q => `
                <div style="margin-bottom:6px;font-family:monospace;font-size:12px;background:#f8fafc;padding:6px;border-radius:4px;border:1px solid #e2e8f0">
                  <span style="color:#0369a1;font-weight:600">${esc(q.sql)}</span>
                  <span class="muted" style="margin-left:8px">(${q.count !== undefined ? q.count + ' linha(s)' : esc(q.error || '')})</span>
                </div>
              `).join('')}
            </div>
          </details>
        `;
      } else {
        queriesWrap.innerHTML = '';
      }
    }
    if (respWrap) respWrap.style.display = 'block';
  } catch (e) {
    toast(e.message);
  } finally {
    if (btn) btn.disabled = false;
    if (spinner) spinner.style.display = 'none';
  }
}
function filterTable(input, id) { const q = normSearch(input.value).trim(); document.querySelectorAll(`#${id} tbody tr`).forEach(r => r.style.display = !q || normSearch(r.innerText).includes(q) ? '' : 'none') }
function modal(title, body, width = '700px') { document.querySelectorAll('#modal').forEach(m => m.remove()); const x = document.createElement('div'); x.id = 'modal'; x.style = 'position:fixed;inset:0;background:#000b;display:grid;place-items:center;z-index:100'; x.innerHTML = `<div class="panel" style="width:min(${width},94vw);max-height:90vh;overflow:auto"><div class="top"><h2>${title}</h2><button class="btn" onclick="closeModal()">×</button></div>${body}</div>`; document.body.appendChild(x) } function closeModal() { window.inboundBarcodeActive = false; window.ptdCurrentTableId = null; document.querySelectorAll('#modal').forEach(m => m.remove()) }
function roleLoginPage(role) {
  const srvUrl = (typeof API !== 'undefined' && API) ? API : (window.location.origin || 'https://xiquim-vargas-erp.onrender.com');
  const hasAppConfig = typeof window !== 'undefined' && window.AndroidApp && typeof window.AndroidApp.openConfig === 'function';
  document.body.innerHTML = `<div class="login"><div class="loginbox">
    <img class="xv-logo" src="/assets/institucional/01_Logo_Xiquim_Vargas_HD.png" alt="Xiquim Vargas">
    <h1>${role}</h1>
    <p style="color:#ffffff">Entre com suas credenciais de acesso.</p>
    <form onsubmit="login(event)">
      <div class="field">
        <label>E-mail, Usuário ou Telefone</label>
        <input name="email" type="text" inputmode="email" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false" placeholder="Seu e-mail ou usuário" required>
      </div><br>
      <div class="field">
        <label>Senha</label>
        <div style="display:flex;gap:6px">
          <input name="password" type="password" autocomplete="current-password" autocapitalize="none" autocorrect="off" spellcheck="false" placeholder="Sua senha" required style="flex:1">
          <button type="button" class="btn" tabindex="-1" onclick="const x=this.previousElementSibling; x.type=x.type==='password'?'text':'password'">👁</button>
        </div>
      </div><br>
      <button class="btn primary" type="submit" style="width:100%;padding:13px;font-weight:700">Entrar na Torre</button>
    </form>
    <div style="margin-top:16px;padding-top:14px;border-top:1px solid rgba(255,255,255,0.1);text-align:center;">
      <small style="color:#94a3b8;font-size:12px;display:block">Servidor conectado:</small>
      <code style="color:#38bdf8;font-size:11px;word-break:break-all">${srvUrl}</code>
      ${hasAppConfig ? `<div style="margin-top:8px"><button type="button" class="btn" style="padding:6px 14px;font-size:12px;background:rgba(255,255,255,0.08);color:#e2e8f0;border:1px solid rgba(255,255,255,0.15);" onclick="window.AndroidApp.openConfig()">⚙ Trocar Endereço do Servidor</button></div>` : ''}
    </div>
  </div></div><div id="toast" class="toast"></div>`;
}
boot();


function pricesSearchClient(q) {
  const r = $('#applyIndivResults');
  const sq = q.trim().toLowerCase();
  if (!sq) { r.style.display = 'none'; return }
  const items = (window._pricesClients || []).filter(x =>
    (x.razao_social || '').toLowerCase().includes(sq) ||
    (x.nome_fantasia || '').toLowerCase().includes(sq) ||
    (x.cnpj_cpf || '').toLowerCase().includes(sq) ||
    (x.telefone || '').toLowerCase().includes(sq) ||
    (x.bairro || '').toLowerCase().includes(sq) ||
    (x.cidade || '').toLowerCase().includes(sq) ||
    (x.email || '').toLowerCase().includes(sq)
  );
  if (!items.length) { r.innerHTML = '<div style="padding:10px;color:#888">Nenhum cliente encontrado.</div>'; r.style.display = 'block'; return }
  r.innerHTML = items.slice(0, 50).map(x => `<div style="padding:10px;border-bottom:1px solid #eee;cursor:pointer" onclick="$('#applyIndivSearch').value='${esc(x.razao_social || x.nome_fantasia)}';$('#applyIndivId').value='${x.id}';$('#applyIndivResults').style.display='none'"><strong>${esc(x.razao_social || x.nome_fantasia)}</strong><br><small style="color:#666">${esc(x.cnpj_cpf || 'Sem documento')}${x.telefone ? ' · ' + esc(x.telefone) : ''}${x.bairro ? ' · ' + esc(x.bairro) : ''}${x.vendedor_nome ? ' · 👤 Carteira: ' + esc(x.vendedor_nome) : ''}</small></div>`).join('');
  r.style.display = 'block';
}
document.addEventListener('click', e => {
  const r = document.getElementById('applyIndivResults');
  if (r && r.style.display === 'block' && !e.target.closest('#applyIndivForm')) {
    r.style.display = 'none';
  }
});

/* ================================================================
   MÓDULO: GESTÃO DE FORNECEDORES (SRM) & ASSOCIAÇÃO PRODUTO-FORNECEDOR
   ================================================================ */
async function suppliers(v) {
  const s = await api('/api/suppliers');
  window._suppliersData = s.items || [];
  const totalForn = window._suppliersData.length;
  const totalProd = window._suppliersData.reduce((a, x) => a + Number(x.total_produtos || 0), 0);
  const comprasAbertas = window._suppliersData.reduce((a, x) => a + Number(x.compras_abertas || 0), 0);

  v.innerHTML = `
    <div class="panel">
      <div class="panel-title">
        <div>
          <h3>Gestão e Organização de Fornecedores</h3>
          <p class="muted">Gerencie seus parceiros comerciais, lead times de entrega e catálogo de produtos vinculados.</p>
        </div>
        <div class="actions">
          <button class="btn" onclick="show('inbound')">📥 Compra e Recebimento de Mercadorias</button>
          <button class="btn primary" onclick="newSupplierModal()">+ Novo Fornecedor</button>
        </div>
      </div>
      <div class="grid" style="margin-top:14px;margin-bottom:14px">
        <div class="card kpi">
          <div class="l">🏢 Fornecedores Ativos</div>
          <div class="v">${totalForn}</div>
        </div>
        <div class="card kpi">
          <div class="l">📦 Produtos Vinculados</div>
          <div class="v">${totalProd}</div>
        </div>
        <div class="card kpi">
          <div class="l">🚚 Compras em Andamento</div>
          <div class="v" style="color:var(--xv-orange)">${comprasAbertas}</div>
        </div>
      </div>
      <div class="actions" style="margin-top:16px;margin-bottom:12px">
        <input id="supplierSearch" class="search" style="max-width:400px" placeholder="Buscar por nome, CNPJ, telefone ou cidade..." oninput="filterSuppliers(this.value)">
      </div>
      <div id="supplierTableWrap" class="tablewrap">
        ${renderSuppliersTable(window._suppliersData)}
      </div>
    </div>
  `;
}

function renderSuppliersTable(list) {
  if (!list.length) return `<div class="empty-state">Nenhum fornecedor cadastrado. Clique em "+ Novo Fornecedor" para começar.</div>`;
  return `
    <table class="table">
      <thead>
        <tr>
          <th>Nome do Fornecedor</th>
          <th>Razão Social / Fantasia</th>
          <th>CNPJ/CPF</th>
          <th>Contato / WhatsApp</th>
          <th>Cidade/UF</th>
          <th>Prazo Médio</th>
          <th>Produtos</th>
          <th>Compras Abertas</th>
          <th>Ações</th>
        </tr>
      </thead>
      <tbody>
        ${list.map(f => `
          <tr data-supplier="${f.id}">
            <td><strong style="color:#000000;font-size:14px;font-weight:800">${esc(f.nome)}</strong></td>
            <td>${esc(f.nome_fantasia || f.razao_social || '—')}</td>
            <td>${esc(f.cnpj_cpf || '—')}</td>
            <td>${esc([f.contato_nome, f.telefone_whatsapp].filter(Boolean).join(' · ') || '—')}</td>
            <td>${esc([f.cidade, f.estado].filter(Boolean).join('/') || '—')}</td>
            <td><span class="badge">${f.lead_time_padrao_dias} dias</span></td>
            <td>
              <button class="btn" style="padding:5px 10px;font-size:12px" onclick="supplierProductsModal('${f.id}',parseJsonArg('${jsonArg(f.nome)}'))">
                📦 ${f.total_produtos} vinculados
              </button>
            </td>
            <td>
              <span class="badge ${Number(f.compras_abertas) > 0 ? 'badge-lead-today' : ''}">${f.compras_abertas}</span>
            </td>
            <td>
              <button class="btn primary" style="padding:6px 10px;font-size:12px" onclick="newPurchaseOrderModal('${f.id}')">➕ Comprar</button>
              <button class="btn" style="padding:6px 10px;font-size:12px" onclick="linkProductsToSupplierModal('${f.id}',parseJsonArg('${jsonArg(f.nome)}'))">🔗 Associar</button>
              <button class="btn" style="padding:6px 10px;font-size:12px" onclick="editSupplierModal('${f.id}')">Editar</button>
              <button class="btn danger" style="padding:6px 10px;font-size:12px" onclick="deleteSupplier('${f.id}',parseJsonArg('${jsonArg(f.nome)}'))">🗑</button>
            </td>
          </tr>
        `).join('')}
      </tbody>
    </table>
  `;
}

function filterSuppliers(q) {
  const sq = normSearch(q).trim();
  const filtered = (window._suppliersData || []).filter(f =>
    normSearch(f.nome).includes(sq) ||
    normSearch(f.razao_social).includes(sq) ||
    normSearch(f.nome_fantasia).includes(sq) ||
    normSearch(f.cnpj_cpf).includes(sq) ||
    normSearch(f.telefone_whatsapp).includes(sq) ||
    normSearch(f.cidade).includes(sq)
  );
  const wrap = document.getElementById('supplierTableWrap');
  if (wrap) wrap.innerHTML = renderSuppliersTable(filtered);
}

function supplierFormHtml(x = {}) {
  return `
    <form id="supplierForm" class="form">
      <div class="field" style="grid-column:1/-1">
        <label>Nome do Fornecedor *</label>
        <input name="nome" required maxlength="180" placeholder="Ex: Distribuidora Central de Bebidas" value="${esc(x.nome || '')}">
        <small class="muted">Identificação principal do fornecedor no ERP.</small>
      </div>
      <div class="field">
        <label>Nome Fantasia (opcional)</label>
        <input name="nome_fantasia" value="${esc(x.nome_fantasia || '')}">
      </div>
      <div class="field">
        <label>Razão Social (opcional)</label>
        <input name="razao_social" value="${esc(x.razao_social || '')}">
      </div>
      <div class="field">
        <label>CNPJ / CPF</label>
        <input name="cnpj_cpf" placeholder="00.000.000/0000-00" value="${esc(x.cnpj_cpf || '')}">
      </div>
      <div class="field">
        <label>Contato / Representante</label>
        <input name="contato_nome" placeholder="Ex: Roberto Vendas" value="${esc(x.contato_nome || '')}">
      </div>
      <div class="field">
        <label>Telefone / WhatsApp</label>
        <input name="telefone_whatsapp" placeholder="(00) 00000-0000" value="${esc(x.telefone_whatsapp || '')}">
      </div>
      <div class="field">
        <label>E-mail</label>
        <input name="email" type="email" value="${esc(x.email || '')}">
      </div>
      <div class="field">
        <label>Prazo Médio de Entrega (dias)</label>
        <input name="lead_time_padrao_dias" type="number" min="1" max="365" value="${x.lead_time_padrao_dias || 5}" required>
      </div>
      <div class="field">
        <label>Cidade</label>
        <input name="cidade" value="${esc(x.cidade || '')}">
      </div>
      <div class="field">
        <label>Estado (UF)</label>
        <input name="estado" maxlength="2" placeholder="MG, SP, etc." value="${esc(x.estado || '')}">
      </div>
      <div class="field" style="grid-column:1/-1">
        <label>Endereço Completo</label>
        <input name="endereco" value="${esc(x.endereco || '')}">
      </div>
      <div class="field" style="grid-column:1/-1">
        <label>Condições de Pagamento acordadas</label>
        <input name="condicoes_pagamento" placeholder="Ex: 28 dias boleto, à vista com 5% de desconto" value="${esc(x.condicoes_pagamento || '')}">
      </div>
      <div class="field" style="grid-column:1/-1">
        <label>Observações internas</label>
        <textarea name="observacoes" rows="2">${esc(x.observacoes || '')}</textarea>
      </div>
      <div class="actions" style="grid-column:1/-1;margin-top:10px">
        <button type="button" class="btn" onclick="closeModal()">Cancelar</button>
        <button class="btn primary">Salvar Fornecedor</button>
      </div>
    </form>
  `;
}

function newSupplierModal() {
  modal('Cadastrar Novo Fornecedor', supplierFormHtml());
  $('#supplierForm').onsubmit = async e => {
    e.preventDefault();
    try {
      const b = Object.fromEntries(new FormData(e.currentTarget));
      await api('/api/suppliers', { method: 'POST', body: JSON.stringify(b) });
      closeModal();
      toast('Fornecedor cadastrado com sucesso!');
      show('suppliers');
    } catch (err) {
      toast(err.message, true);
    }
  };
}

async function editSupplierModal(id) {
  try {
    const data = await api('/api/suppliers/' + id);
    modal('Editar Fornecedor — ' + esc(data.supplier.nome), supplierFormHtml(data.supplier));
    $('#supplierForm').onsubmit = async e => {
      e.preventDefault();
      try {
        const b = Object.fromEntries(new FormData(e.currentTarget));
        await api('/api/suppliers/' + id, { method: 'PUT', body: JSON.stringify(b) });
        closeModal();
        toast('Dados do fornecedor atualizados');
        show('suppliers');
      } catch (err) {
        toast(err.message, true);
      }
    };
  } catch (e) {
    toast(e.message, true);
  }
}

async function deleteSupplier(id, nome) {
  if (!confirm(`Desativar o fornecedor "${nome}"?\n\nO histórico de compras e produtos vinculados será preservado.`)) return;
  try {
    await api('/api/suppliers/' + id, { method: 'DELETE' });
    toast(`Fornecedor "${nome}" desativado`);
    show('suppliers');
  } catch (e) {
    toast(e.message, true);
  }
}

/* ================================================================
   ASSOCIAÇÃO PRODUTO <-> FORNECEDOR (N:N)
   ================================================================ */
async function supplierProductsModal(fid, fnome) {
  try {
    const res = await api('/api/suppliers/' + fid + '/products');
    const prods = res.items || [];
    modal(`Catálogo de Produtos — ${esc(fnome)}`, `
      <div class="actions" style="margin-bottom:14px;justify-content:space-between">
        <div>
          <span class="badge" style="font-size:12px">${prods.length} produto(s) associado(s) a este fornecedor</span>
        </div>
        <button class="btn primary" onclick="linkProductsToSupplierModal('${fid}',parseJsonArg('${jsonArg(fnome)}'))">
          + Associar Produtos do Catálogo
        </button>
      </div>
      <div class="tablewrap" style="max-height:460px">
        <table class="table">
          <thead>
            <tr>
              <th>Produto</th>
              <th>Ref. Fornecedor</th>
              <th>Custo de Compra</th>
              <th>Preço de Venda</th>
              <th>Previsão de Entrega</th>
              <th>Mínimo</th>
              <th>Ações</th>
            </tr>
          </thead>
          <tbody>
            ${prods.map(p => `
              <tr>
                <td>
                  <div class="catalog-product-cell">
                    ${p.foto_url ? `<img class="catalog-mini-photo" src="${esc(p.foto_url)}">` : '<div class="catalog-mini-photo placeholder">XV</div>'}
                    <div>
                      <strong>${esc(p.produto_nome)}</strong><br>
                      <small class="muted">SKU: ${esc(p.produto_sku || '-')} · Saldo Disp: ${p.quantidade_disponivel || 0}</small>
                    </div>
                  </div>
                </td>
                <td>${esc(p.codigo_referencia_fornecedor || '—')}</td>
                <td><strong class="orange">${brl(p.custo_aquisicao)}</strong></td>
                <td>${brl(p.produto_preco_base)}</td>
                <td><span class="badge">${p.lead_time_dias ? `${p.lead_time_dias} dias` : 'Padrão'}</span></td>
                <td>${p.quantidade_minima_compra || 1} un</td>
                <td>
                  <button class="btn danger" style="padding:4px 8px;font-size:12px" onclick="unlinkSupplierProduct('${fid}','${p.produto_id}',parseJsonArg('${jsonArg(fnome)}'))">Desvincular</button>
                </td>
              </tr>
            `).join('') || '<tr><td colspan="7">Nenhum produto associado a este fornecedor ainda. Clique no botão acima para associar.</td></tr>'}
          </tbody>
        </table>
      </div>
      <div class="actions" style="margin-top:14px;justify-content:flex-end">
        <button class="btn" onclick="closeModal()">Fechar</button>
      </div>
    `, '900px');
  } catch (e) {
    toast(e.message, true);
  }
}

async function unlinkSupplierProduct(fid, pid, fnome) {
  if (!confirm('Remover o vínculo deste produto com o fornecedor?')) return;
  try {
    await api(`/api/suppliers/${fid}/products/${pid}`, { method: 'DELETE' });
    toast('Produto desvinculado do fornecedor');
    supplierProductsModal(fid, fnome);
  } catch (e) {
    toast(e.message, true);
  }
}

async function linkProductsToSupplierModal(fid, fnome) {
  let catalog = [];
  try {
    if (window.adminProducts && Array.isArray(window.adminProducts.items) && window.adminProducts.items.length > 0) {
      catalog = window.adminProducts.items;
    } else {
      const res = await api('/api/products?limit=100000');
      catalog = res.items || [];
    }
  } catch (e) {
    try {
      const res = await api('/api/products');
      catalog = res.items || [];
    } catch (err) {
      toast('Erro ao carregar catálogo: ' + (err.message || err), true);
      return;
    }
  }

  if (!catalog || !catalog.length) {
    toast('Nenhum produto cadastrado no catálogo para vincular.', true);
    return;
  }

  window._linkCatalog = catalog;

  modal(`Associar Produto ao Fornecedor — ${esc(fnome)}`, `
    <form id="linkProdForm" style="display:flex;flex-direction:column;gap:14px" onsubmit="return false;">
      <div class="card po-card">
        <label>
          1. Buscar e Selecionar o Produto do Catálogo <span class="po-req-star">*</span>
        </label>
        <input id="linkProdSearch" class="po-input" placeholder="🔍 Digite para filtrar por nome, SKU ou código..." oninput="filterCatalogForLink(this.value)" autocomplete="off">
        <select id="linkProdSelect" name="produto_id" size="7" style="margin-top:4px;width:100%;font-size:13.5px;padding:8px;border-radius:9px;border:1.5px solid #cbd5e1;background:#ffffff;color:#17233d;font-weight:600;box-sizing:border-box" onchange="onLinkProductSelectChange(this.value)">
          <option value="" disabled selected>-- Clique em um produto abaixo para selecionar --</option>
          ${catalog.map(p => `<option value="${p.id}" data-text="${esc(productSearchHaystack(p))}">${esc(p.nome)} (${esc(p.sku || 'S/ SKU')}) — Venda: ${brl(p.preco_base)}${p.preco_custo ? ' · Custo base: ' + brl(p.preco_custo) : ''}</option>`).join('')}
        </select>
        <div id="linkProdSelectedBox" style="margin-top:4px;padding:10px 14px;background:#f0fdf4;border:1.5px solid #86efac;border-radius:9px;display:none">
          <div style="font-weight:800;color:#166534;font-size:14px" id="linkProdSelectedTitle"></div>
          <div style="font-size:12.5px;color:#15803d;margin-top:3px;font-weight:600" id="linkProdSelectedDetails"></div>
        </div>
      </div>

      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:14px;align-items:stretch">
        <div class="card po-card">
          <label style="min-height:22px">
            2. Custo de Aquisição (R$) <span class="po-req-star">*</span>
          </label>
          <input id="linkProdCusto" name="custo_aquisicao" type="number" step="0.01" min="0" placeholder="0.00" class="po-input">
          <small class="muted">Preço que este fornecedor cobra pela unidade.</small>
        </div>
        <div class="card po-card">
          <label style="min-height:22px">
            Código / Referência no Fornecedor (opcional)
          </label>
          <input name="codigo_referencia_fornecedor" placeholder="Ex: REF-8812" class="po-input">
          <small class="muted">Código deste item na nota fiscal do fornecedor.</small>
        </div>
        <div class="card po-card">
          <label style="min-height:22px">
            Prazo de Entrega Específico (dias)
          </label>
          <input name="lead_time_dias" type="number" min="1" placeholder="Em branco usa o padrão do fornecedor" class="po-input">
          <small class="muted">Prazo em dias corridos para recebimento.</small>
        </div>
        <div class="card po-card">
          <label style="min-height:22px">
            Lote Mínimo de Compra (unidades)
          </label>
          <input name="quantidade_minima_compra" type="number" min="1" value="1" class="po-input">
          <small class="muted">Quantidade mínima exigida por pedido.</small>
        </div>
      </div>

      <div class="actions" style="margin-top:6px;display:flex;justify-content:space-between;align-items:center">
        <button type="button" class="btn po-btn-cancel" onclick="supplierProductsModal('${fid}',parseJsonArg('${jsonArg(fnome)}'))">← Voltar</button>
        <button id="linkProdSubmitBtn" type="button" class="btn primary" style="font-weight:800;padding:12px 22px;font-size:15px" onclick="submitLinkProductToSupplier('${fid}',parseJsonArg('${jsonArg(fnome)}'))">Confirmar Associação</button>
      </div>
    </form>
  `, '820px');
}

function onLinkProductSelectChange(val) {
  if (!val || !window._linkCatalog) return;
  const prod = window._linkCatalog.find(p => String(p.id) === String(val));
  if (!prod) return;
  const box = document.getElementById('linkProdSelectedBox');
  const title = document.getElementById('linkProdSelectedTitle');
  const details = document.getElementById('linkProdSelectedDetails');
  const custoInput = document.getElementById('linkProdCusto');
  if (box && title && details) {
    box.style.display = 'block';
    title.textContent = '✓ ' + prod.nome;
    details.textContent = `SKU: ${prod.sku || 'S/ SKU'} | Preço de Venda: ${brl(prod.preco_base)}${prod.preco_custo ? ' | Custo Atual Cadastrado: ' + brl(prod.preco_custo) : ''}`;
  }
  if (custoInput && (!custoInput.value || Number(custoInput.value) <= 0)) {
    if (prod.preco_custo && Number(prod.preco_custo) > 0) {
      custoInput.value = Number(prod.preco_custo).toFixed(2);
    } else if (prod.preco_base && Number(prod.preco_base) > 0) {
      custoInput.value = Number(prod.preco_base).toFixed(2);
    }
  }
}

function filterCatalogForLink(q) {
  const sq = normSearch(q).trim();
  const select = document.getElementById('linkProdSelect');
  if (!select) return;
  const opts = select.querySelectorAll('option');
  let firstMatch = null;
  let matchCount = 0;
  opts.forEach(opt => {
    if (!opt.value) return;
    const match = !sq || (opt.dataset.text || '').includes(sq);
    opt.hidden = !match;
    if (match) {
      matchCount++;
      if (!firstMatch) firstMatch = opt;
    }
  });
  if (sq && matchCount === 1 && firstMatch) {
    select.value = firstMatch.value;
    onLinkProductSelectChange(firstMatch.value);
  }
}

async function submitLinkProductToSupplier(fid, fnome) {
  const form = document.getElementById('linkProdForm');
  if (!form) return;
  const b = Object.fromEntries(new FormData(form));
  const select = document.getElementById('linkProdSelect');
  const produtoId = b.produto_id || (select ? select.value : '');

  if (!produtoId) {
    toast('Selecione um produto da lista para vincular ao fornecedor.', true);
    if (select) select.focus();
    return;
  }

  const custo = Number(String(b.custo_aquisicao || '').replace(',', '.'));
  if (isNaN(custo) || custo <= 0) {
    toast('Informe o Custo de Aquisição do produto (deve ser maior que zero).', true);
    const cInput = document.getElementById('linkProdCusto');
    if (cInput) cInput.focus();
    return;
  }

  const btn = document.getElementById('linkProdSubmitBtn');
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Salvando Associação...';
  }

  try {
    await api(`/api/suppliers/${fid}/products`, {
      method: 'POST',
      body: JSON.stringify({
        produto_id: produtoId,
        custo_aquisicao: custo,
        codigo_referencia_fornecedor: b.codigo_referencia_fornecedor ? String(b.codigo_referencia_fornecedor).trim() : null,
        lead_time_dias: b.lead_time_dias ? Number(b.lead_time_dias) : null,
        quantidade_minima_compra: Number(b.quantidade_minima_compra || 1)
      })
    });
    toast('Produto associado com sucesso ao fornecedor!');
    supplierProductsModal(fid, fnome);
  } catch (err) {
    toast('Erro ao associar produto: ' + (err.message || err), true);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = 'Confirmar Associação';
    }
  }
}

async function productSuppliersModal(pid, pnome) {
  try {
    const res = await api('/api/products/' + pid + '/suppliers');
    const items = res.items || [];
    modal(`Fornecedores Homologados — ${esc(pnome)}`, `
      <div class="actions" style="margin-bottom:14px;justify-content:space-between;align-items:center">
        <div>
          <span class="badge" style="font-size:12px">${items.length} fornecedor(es) homologado(s)</span>
        </div>
        <button class="btn primary" onclick="linkSupplierToProductModal('${pid}',parseJsonArg('${jsonArg(pnome)}'))">
          ➕ Associar a um Fornecedor
        </button>
      </div>
      <p class="muted" style="margin-bottom:12px">Compare custos de aquisição e prazos de entrega entre os fornecedores cadastrados para este produto.</p>
      <div class="tablewrap">
        <table class="table">
          <thead>
            <tr>
              <th>Fornecedor</th>
              <th>Custo de Compra</th>
              <th>Previsão de Entrega</th>
              <th>Telefone / Contato</th>
              <th>Ações</th>
            </tr>
          </thead>
          <tbody>
            ${items.map(s => `
              <tr>
                <td><strong>${esc(s.fornecedor_nome)}</strong></td>
                <td><strong class="orange">${brl(s.custo_aquisicao)}</strong></td>
                <td><span class="badge">${s.lead_time_dias || s.lead_time_padrao_dias || 5} dias</span></td>
                <td>${esc(s.telefone_whatsapp || '—')}</td>
                <td>
                  <button class="btn primary" style="padding:4px 8px;font-size:12px" onclick="closeModal();newPurchaseOrderModal('${s.fornecedor_id}')">➕ Comprar deste</button>
                  <button class="btn danger" style="padding:4px 8px;font-size:12px" onclick="unlinkProductSupplier('${pid}','${s.fornecedor_id}',parseJsonArg('${jsonArg(pnome)}'))">Desvincular</button>
                </td>
              </tr>
            `).join('') || '<tr><td colspan="5">Nenhum fornecedor vinculado a este produto ainda. Clique no botão acima para associar.</td></tr>'}
          </tbody>
        </table>
      </div>
      <div class="actions" style="margin-top:14px;justify-content:flex-end">
        <button class="btn" onclick="closeModal()">Fechar</button>
      </div>
    `, '800px');
  } catch (e) {
    toast(e.message, true);
  }
}

async function unlinkProductSupplier(pid, fid, pnome) {
  if (!confirm('Remover o vínculo deste fornecedor com o produto?')) return;
  try {
    await api(`/api/products/${pid}/suppliers/${fid}`, { method: 'DELETE' });
    toast('Vínculo removido com sucesso');
    productSuppliersModal(pid, pnome);
  } catch (e) {
    toast(e.message, true);
  }
}

async function linkSupplierToProductModal(pid, pnome) {
  let suppliers = [];
  try {
    const res = await api('/api/suppliers');
    suppliers = res.items || [];
  } catch (e) {
    toast('Erro ao carregar lista de fornecedores: ' + (e.message || e), true);
    return;
  }

  if (!suppliers.length) {
    toast('Nenhum fornecedor ativo encontrado. Cadastre um fornecedor primeiro no menu "Fornecedores".', true);
    return;
  }

  window._linkSuppliersList = suppliers;

  modal(`Associar Fornecedor ao Produto — ${esc(pnome)}`, `
    <form id="linkSuppForm" style="display:flex;flex-direction:column;gap:14px" onsubmit="return false;">
      <div class="card po-card">
        <label>
          1. Selecione o Fornecedor <span class="po-req-star">*</span>
        </label>
        <input id="linkSuppSearch" class="po-input" placeholder="🔍 Digite o nome, CNPJ ou cidade do fornecedor..." oninput="filterSupplierForLink(this.value)" autocomplete="off">
        <select id="linkSuppSelect" name="fornecedor_id" size="6" style="margin-top:4px;width:100%;font-size:13.5px;padding:8px;border-radius:9px;border:1.5px solid #cbd5e1;background:#ffffff;color:#17233d;font-weight:600;box-sizing:border-box" onchange="onLinkSupplierSelectChange(this.value)">
          <option value="" disabled selected>-- Clique em um fornecedor abaixo para selecionar --</option>
          ${suppliers.map(s => `<option value="${s.id}" data-text="${esc(normSearch((s.nome || '') + ' ' + (s.cnpj_cpf || '') + ' ' + (s.cidade || '')))}">${esc(s.nome)} — Prazo médio: ${s.lead_time_padrao_dias || 5}d ${s.telefone_whatsapp ? ' · ' + esc(s.telefone_whatsapp) : ''}</option>`).join('')}
        </select>
        <div id="linkSuppSelectedBox" style="margin-top:4px;padding:10px 14px;background:#f0fdf4;border:1.5px solid #86efac;border-radius:9px;display:none">
          <div style="font-weight:800;color:#166534;font-size:14px" id="linkSuppSelectedTitle"></div>
          <div style="font-size:12.5px;color:#15803d;margin-top:3px;font-weight:600" id="linkSuppSelectedDetails"></div>
        </div>
      </div>

      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:14px;align-items:stretch">
        <div class="card po-card">
          <label style="min-height:22px">
            2. Custo de Aquisição (R$) <span class="po-req-star">*</span>
          </label>
          <input id="linkSuppCusto" name="custo_aquisicao" type="number" step="0.01" min="0" placeholder="0.00" class="po-input">
          <small class="muted">Preço que o fornecedor cobra por este produto.</small>
        </div>
        <div class="card po-card">
          <label style="min-height:22px">
            Código / Referência no Fornecedor (opcional)
          </label>
          <input name="codigo_referencia_fornecedor" placeholder="Ex: REF-8812" class="po-input">
          <small class="muted">Código deste item na nota fiscal do fornecedor.</small>
        </div>
        <div class="card po-card">
          <label style="min-height:22px">
            Prazo de Entrega Específico (dias)
          </label>
          <input id="linkSuppLeadTime" name="lead_time_dias" type="number" min="1" placeholder="Em branco usa o padrão do fornecedor" class="po-input">
          <small class="muted">Prazo em dias corridos para recebimento.</small>
        </div>
        <div class="card po-card">
          <label style="min-height:22px">
            Lote Mínimo de Compra (unidades)
          </label>
          <input name="quantidade_minima_compra" type="number" min="1" value="1" class="po-input">
          <small class="muted">Quantidade mínima exigida por pedido.</small>
        </div>
      </div>

      <div class="actions" style="margin-top:6px;display:flex;justify-content:space-between;align-items:center">
        <button type="button" class="btn po-btn-cancel" onclick="productSuppliersModal('${pid}',parseJsonArg('${jsonArg(pnome)}'))">← Voltar</button>
        <button id="linkSuppSubmitBtn" type="button" class="btn primary" style="font-weight:800;padding:12px 22px;font-size:15px" onclick="submitLinkSupplierToProduct('${pid}',parseJsonArg('${jsonArg(pnome)}'))">Confirmar Associação</button>
      </div>
    </form>
  `, '820px');
}

function onLinkSupplierSelectChange(val) {
  if (!val || !window._linkSuppliersList) return;
  const supp = window._linkSuppliersList.find(s => String(s.id) === String(val));
  if (!supp) return;
  const box = document.getElementById('linkSuppSelectedBox');
  const title = document.getElementById('linkSuppSelectedTitle');
  const details = document.getElementById('linkSuppSelectedDetails');
  const ltInput = document.getElementById('linkSuppLeadTime');
  if (box && title && details) {
    box.style.display = 'block';
    title.textContent = '✓ ' + supp.nome;
    details.textContent = `Contato: ${supp.contato_nome || supp.telefone_whatsapp || '—'} | Prazo Padrão: ${supp.lead_time_padrao_dias || 5} dias`;
  }
  if (ltInput && !ltInput.value) {
    ltInput.value = supp.lead_time_padrao_dias || 5;
  }
}

function filterSupplierForLink(q) {
  const sq = normSearch(q).trim();
  const select = document.getElementById('linkSuppSelect');
  if (!select) return;
  const opts = select.querySelectorAll('option');
  let firstMatch = null;
  let matchCount = 0;
  opts.forEach(opt => {
    if (!opt.value) return;
    const match = !sq || (opt.dataset.text || '').includes(sq);
    opt.hidden = !match;
    if (match) {
      matchCount++;
      if (!firstMatch) firstMatch = opt;
    }
  });
  if (sq && matchCount === 1 && firstMatch) {
    select.value = firstMatch.value;
    onLinkSupplierSelectChange(firstMatch.value);
  }
}

async function submitLinkSupplierToProduct(pid, pnome) {
  const form = document.getElementById('linkSuppForm');
  if (!form) return;
  const b = Object.fromEntries(new FormData(form));
  const select = document.getElementById('linkSuppSelect');
  const fornecedorId = b.fornecedor_id || (select ? select.value : '');

  if (!fornecedorId) {
    toast('Selecione um fornecedor da lista.', true);
    if (select) select.focus();
    return;
  }

  const custo = Number(String(b.custo_aquisicao || '').replace(',', '.'));
  if (isNaN(custo) || custo <= 0) {
    toast('Informe o Custo de Aquisição do produto (deve ser maior que zero).', true);
    const cInput = document.getElementById('linkSuppCusto');
    if (cInput) cInput.focus();
    return;
  }

  const btn = document.getElementById('linkSuppSubmitBtn');
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Salvando Associação...';
  }

  try {
    await api(`/api/products/${pid}/suppliers`, {
      method: 'POST',
      body: JSON.stringify({
        fornecedor_id: fornecedorId,
        custo_aquisicao: custo,
        codigo_referencia_fornecedor: b.codigo_referencia_fornecedor ? String(b.codigo_referencia_fornecedor).trim() : null,
        lead_time_dias: b.lead_time_dias ? Number(b.lead_time_dias) : null,
        quantidade_minima_compra: Number(b.quantidade_minima_compra || 1)
      })
    });
    toast('Fornecedor associado com sucesso ao produto!');
    productSuppliersModal(pid, pnome);
  } catch (err) {
    toast('Erro ao associar fornecedor: ' + (err.message || err), true);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = 'Confirmar Associação';
    }
  }
}

/* ================================================================
   MÓDULO: GESTÃO DE RECEBIMENTO DE MERCADORIAS (DOCA & INBOUND)
   ================================================================ */
async function inbound(v) {
  const [summary, res] = await Promise.all([
    api('/api/inbound/summary'),
    api('/api/purchases')
  ]);
  window._inboundSummary = summary;
  window._purchasesData = res.items || [];

  v.innerHTML = `
    <div class="panel">
      <div class="panel-title">
        <div>
          <h3>Doca de Compra e Recebimento de Mercadorias</h3>
          <p class="muted">Gestão de compras, prazos de entrega determinados por fornecedor e conferência de entrada.</p>
        </div>
        <div class="actions">
          <button class="btn" onclick="show('suppliers')">🏢 Fornecedores</button>
          <button class="btn primary" onclick="newPurchaseOrderModal()">+ Novo Pedido de Compra</button>
        </div>
      </div>
      <div class="grid" style="margin-top:14px;margin-bottom:14px">
        <div class="card kpi">
          <div class="l">🚚 Aguardando Chegada</div>
          <div class="v">${summary.aguardando}</div>
        </div>
        <div class="card kpi">
          <div class="l">🟡 Chegando Hoje</div>
          <div class="v" style="color:#f59e0b">${summary.hoje}</div>
        </div>
        <div class="card kpi">
          <div class="l">🔴 Entregas Atrasadas</div>
          <div class="v" style="color:#ef4444">${summary.atrasados}</div>
        </div>
        <div class="card kpi">
          <div class="l">�
 Recebidos no Mês</div>
          <div class="v" style="color:#22c55e">${summary.recebidosMes}</div>
        </div>
        <div class="card kpi">
          <div class="l">💰 Reposição no Mês</div>
          <div class="v" style="font-size:20px">${brl(summary.valorMes)}</div>
        </div>
      </div>
      <div class="actions" style="margin-top:16px;margin-bottom:12px;justify-content:space-between">
        <div style="display:flex;gap:10px;align-items:center;flex:1;max-width:600px">
          <input id="inboundSearch" class="search" placeholder="Buscar por pedido PC-..., fornecedor ou NF..." oninput="filterInbound()">
          <select id="inboundStatusFilter" class="field-input" onchange="filterInbound()">
            <option value="ALL">Todos os status</option>
            <option value="PENDENTES">Em Aberto (Aguardando/Em Trânsito)</option>
            <option value="CONFIRMADO">Confirmados</option>
            <option value="A_CAMINHO">A Caminho (Em Trânsito)</option>
            <option value="RECEBIDO_PARCIAL">Recebimento Parcial</option>
            <option value="CONCLUIDO">Concluídos</option>
            <option value="ATRASADOS">Atrasados</option>
          </select>
        </div>
      </div>
      <div id="inboundTableWrap" class="tablewrap">
        ${renderInboundTable(window._purchasesData)}
      </div>
    </div>
  `;
}

function renderInboundTable(list) {
  if (!list.length) return `<div class="empty-state">Nenhum pedido de compra encontrado. Clique em "+ Novo Pedido de Compra".</div>`;
  return `
    <table class="table">
      <thead>
        <tr>
          <th>Pedido Compra</th>
          <th>Fornecedor</th>
          <th>Emissão</th>
          <th>Previsão de Entrega</th>
          <th>Status</th>
          <th>Itens / Qtd</th>
          <th>Valor Total</th>
          <th>NF</th>
          <th>Ações</th>
        </tr>
      </thead>
      <tbody>
        ${list.map(c => {
    let leadBadge = '';
    if (c.lead_status === 'ATRASADO') leadBadge = `<span class="badge badge-lead-late">🔴 Atrasado (${Math.abs(c.diff_dias)}d)</span>`;
    else if (c.lead_status === 'HOJE') leadBadge = `<span class="badge badge-lead-today">🟡 Chega Hoje</span>`;
    else if (c.lead_status === 'NO_PRAZO') leadBadge = `<span class="badge badge-lead-ontime">🟢 Em ${c.diff_dias}d (${new Date(c.previsao_entrega).toLocaleDateString('pt-BR')})</span>`;
    else if (c.lead_status === 'CONCLUIDO') leadBadge = `<span class="badge status-concluido">✓ Entregue</span>`;
    else leadBadge = `<span class="badge">Cancelado</span>`;

    const isOpen = (c.status !== 'CONCLUIDO' && c.status !== 'CANCELADO');

    return `
            <tr>
              <td><strong style="color:var(--xv-orange);cursor:pointer" onclick="purchaseDetailModal('${c.id}')">${esc(c.numero)}</strong></td>
              <td><strong>${esc(c.fornecedor_nome)}</strong></td>
              <td>${new Date(c.data_emissao).toLocaleDateString('pt-BR')}</td>
              <td>${leadBadge}</td>
              <td><span class="badge status-${String(c.status).toLowerCase()}">${esc(c.status)}</span></td>
              <td>${c.total_itens} itens (${c.total_qtd_recebida}/${c.total_qtd_pedida} un)</td>
              <td><strong>${brl(c.valor_total)}</strong></td>
              <td>${esc(c.numero_nota_fiscal || '—')}</td>
              <td>
                ${isOpen ? `<button class="btn btn-quick-receive" style="padding:6px 12px;font-size:12px" onclick="receivePurchaseOrderModal('${c.id}')">📥 Receber</button>` : ''}
                <button class="btn" style="padding:6px 10px;font-size:12px" onclick="purchaseDetailModal('${c.id}')">Detalhes</button>
                ${isOpen && c.status === 'CONFIRMADO' ? `<button class="btn" style="padding:6px 10px;font-size:12px" onclick="advancePurchaseStatus('${c.id}','A_CAMINHO')">🚚 Em Trânsito</button>` : ''}
                ${isOpen ? `<button class="btn danger" style="padding:6px 10px;font-size:12px" onclick="cancelPurchaseOrder('${c.id}','${c.numero}')">Cancelar</button>` : ''}
              </td>
            </tr>
          `;
  }).join('')}
      </tbody>
    </table>
  `;
}

function filterInbound() {
  const q = normSearch($('#inboundSearch')?.value).trim();
  const st = $('#inboundStatusFilter')?.value || 'ALL';
  const filtered = (window._purchasesData || []).filter(c => {
    const matchText = normSearch(c.numero).includes(q) ||
      normSearch(c.fornecedor_nome).includes(q) ||
      normSearch(c.numero_nota_fiscal).includes(q);
    if (!matchText) return false;
    if (st === 'ALL') return true;
    if (st === 'PENDENTES') return (c.status !== 'CONCLUIDO' && c.status !== 'CANCELADO');
    if (st === 'ATRASADOS') return (c.lead_status === 'ATRASADO');
    return (c.status === st);
  });
  const wrap = document.getElementById('inboundTableWrap');
  if (wrap) wrap.innerHTML = renderInboundTable(filtered);
}

/* ================================================================
   EMISSÃO DE PEDIDO DE COMPRA COM PRAZO DETERMINADO
   ================================================================ */
async function newPurchaseOrderModal(preselectedSupplierId = null) {
  const suppliers = (await api('/api/suppliers')).items || [];
  if (!suppliers.length) return alert('Cadastre ao menos um fornecedor antes de emitir um pedido de compra.');

  modal('Novo Pedido de Compra', `
    <form id="purchaseOrderForm" style="display:flex;flex-direction:column;gap:14px">
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:12px;align-items:stretch">
        <div class="card po-card">
          <label>
            Fornecedor <span class="po-req-star">*</span>
          </label>
          <select id="poSupplierSelect" name="fornecedor_id" required class="po-input" onchange="onPoSupplierChange(this.value)">
            <option value="">Selecione o Fornecedor...</option>
            ${suppliers.map(s => `<option value="${s.id}" data-lead="${s.lead_time_padrao_dias}" ${s.id === preselectedSupplierId ? 'selected' : ''}>${esc(s.nome)} (Prazo médio: ${s.lead_time_padrao_dias}d)</option>`).join('')}
          </select>
        </div>
        <div class="card po-card">
          <label>
            Prazo de Entrega (ETA) <span class="po-req-star">*</span>
          </label>
          <input id="poPrevisaoInput" name="previsao_entrega" type="date" required class="po-input">
        </div>
        <div class="card po-card">
          <label>
            Número da Nota Fiscal (opcional)
          </label>
          <input name="numero_nota_fiscal" placeholder="Ex: NF-e 45291" class="po-input">
        </div>
      </div>
      <div class="card po-card">
        <label>
          Observações do Pedido (opcional)
        </label>
        <input name="observacoes" placeholder="Condições de frete, transportadora ou instruções de descarga..." class="po-input">
      </div>

      <div style="margin-top:10px;border-top:1.5px solid #e2e8f0;padding-top:16px">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px">
          <h4 style="margin:0;font-size:15px;color:var(--xv-brand-navy,#061a4f);font-weight:800">📦 Itens do Pedido</h4>
          <button type="button" class="btn po-btn-navy" onclick="addPoItemRow()">➕ Adicionar Item</button>
        </div>
        <div id="poItemsContainer" style="display:grid;gap:10px"></div>
        <div style="display:flex;justify-content:flex-end;align-items:center;margin-top:14px;padding:10px 14px;background:#f8fafc;border:1px solid #dfe6ef;border-radius:9px;font-size:14px">
          <span style="font-weight:750;color:var(--xv-brand-navy,#061a4f)">Total do Pedido:</span>
          <strong id="poTotalDisplay" class="orange" style="color:var(--xv-brand-orange,#fd5e02)!important;font-size:19px!important;font-weight:850!important;margin-left:8px!important">R$ 0,00</strong>
        </div>
      </div>

      <div class="actions" style="margin-top:16px;justify-content:flex-end;gap:10px">
        <button type="button" class="btn po-btn-cancel" onclick="closeModal()">Cancelar</button>
        <button class="btn po-btn-submit">✓ Emitir Pedido de Compra</button>
      </div>
    </form>
  `, '850px');

  window._currentPoSupplierProducts = [];
  if (preselectedSupplierId) {
    onPoSupplierChange(preselectedSupplierId);
  }

  $('#purchaseOrderForm').onsubmit = async e => {
    e.preventDefault();
    const rows = document.querySelectorAll('.po-item-row');
    if (!rows.length) return alert('Adicione ao menos um item ao pedido.');
    const itens = [];
    rows.forEach(r => {
      const pid = r.querySelector('.po-prod-id').value;
      const q = Number(r.querySelector('.po-prod-qtd').value);
      const c = Number(r.querySelector('.po-prod-custo').value);
      if (pid && q > 0) itens.push({ produto_id: pid, quantidade: q, custo_unitario: c });
    });
    if (!itens.length) return alert('Preencha as quantidades dos itens.');

    const b = Object.fromEntries(new FormData(e.currentTarget));
    b.itens = itens;

    try {
      const res = await api('/api/purchases', { method: 'POST', body: JSON.stringify(b) });
      closeModal();
      toast(`Pedido de Compra ${res.item.numero} emitido com sucesso!`);
      show('inbound');
    } catch (err) {
      toast(err.message, true);
    }
  };
}

async function onPoSupplierChange(fid) {
  if (!fid) return;
  const sel = $('#poSupplierSelect');
  const opt = sel.selectedOptions[0];
  const lead = Number(opt?.dataset?.lead || 5);
  const targetDate = new Date(Date.now() + (lead * 86400000)).toISOString().slice(0, 10);
  if ($('#poPrevisaoInput')) $('#poPrevisaoInput').value = targetDate;

  try {
    const res = await api(`/api/suppliers/${fid}/products`);
    window._currentPoSupplierProducts = res.items || [];
    $('#poItemsContainer').innerHTML = '';
    if (window._currentPoSupplierProducts.length) {
      addPoItemRow();
    } else {
      $('#poItemsContainer').innerHTML = `<p class="muted">Este fornecedor ainda não tem produtos vinculados no catálogo. Você pode vincular os produtos no menu "Fornecedores" ou digitar manualmente.</p>`;
    }
  } catch (e) {
    console.error(e);
  }
}

function addPoItemRow() {
  const container = document.getElementById('poItemsContainer');
  if (!container) return;
  const prods = window._currentPoSupplierProducts || [];
  const row = document.createElement('div');
  row.className = 'po-item-row';

  row.innerHTML = `
    <div class="field" style="display:flex;flex-direction:column;gap:6px">
      <label>Produto <span class="po-req-star">*</span></label>
      <select class="po-prod-id po-input" onchange="onPoProdSelect(this)" required>
        <option value="">Selecione o produto...</option>
        ${prods.map(p => `<option value="${p.produto_id}" data-cost="${p.custo_aquisicao}">${esc(p.produto_nome)} (${esc(p.produto_sku || '-')})</option>`).join('')}
      </select>
    </div>
    <div class="field" style="display:flex;flex-direction:column;gap:6px">
      <label>Quantidade <span class="po-req-star">*</span></label>
      <input type="number" min="1" value="10" class="po-prod-qtd po-input" oninput="calcPoTotal()" required>
    </div>
    <div class="field" style="display:flex;flex-direction:column;gap:6px">
      <label>Custo Unit. (R$) <span class="po-req-star">*</span></label>
      <input type="number" step="0.01" min="0" value="0.00" class="po-prod-custo po-input" oninput="calcPoTotal()" required>
    </div>
    <div style="display:flex;align-items:flex-end">
      <button type="button" class="btn po-btn-delete" title="Remover item" onclick="this.closest('.po-item-row').remove();calcPoTotal()">🗑</button>
    </div>
  `;
  container.appendChild(row);
  calcPoTotal();
}

function onPoProdSelect(sel) {
  const row = sel.closest('.po-item-row');
  const opt = sel.selectedOptions[0];
  const cost = Number(opt?.dataset?.cost || 0);
  if (row) {
    const costInput = row.querySelector('.po-prod-custo');
    if (costInput) costInput.value = cost.toFixed(2);
    calcPoTotal();
  }
}

function calcPoTotal() {
  let total = 0;
  document.querySelectorAll('.po-item-row').forEach(r => {
    const q = Number(r.querySelector('.po-prod-qtd')?.value || 0);
    const c = Number(r.querySelector('.po-prod-custo')?.value || 0);
    total += (q * c);
  });
  const el = document.getElementById('poTotalDisplay');
  if (el) el.textContent = brl(total);
}

/* ================================================================
   RECEBIMENTO DE MERCADORIAS (CONFERÊNCIA & ENTRADA NO ESTOQUE)
   ================================================================ */
async function receivePurchaseOrderModal(cid) {
  try {
    const res = await api('/api/purchases/' + cid);
    const c = res.compra;
    const itens = res.itens || [];

    modal(`Recebimento na Doca — ${esc(c.numero)}`, `
      <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:14px;margin-bottom:16px">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px">
          <div>
            <h3 style="margin:0">${esc(c.fornecedor_nome)}</h3>
            <p class="muted" style="margin:4px 0 0">
              Emissão: ${new Date(c.data_emissao).toLocaleDateString('pt-BR')} · 
              Previsão ETA: <strong>${new Date(c.previsao_entrega).toLocaleDateString('pt-BR')}</strong> ·
              Total Previsto: <strong>${brl(c.valor_total)}</strong>
            </p>
          </div>
          <button type="button" class="btn btn-quick-receive" onclick="executeQuickReceive('${cid}')">
            ⚡ Receber Tudo Conforme Pedido
          </button>
        </div>
      </div>

      <form id="receiveForm" class="form">
        <div class="field">
          <label>Número da Nota Fiscal (NF-e)</label>
          <input name="numero_nota_fiscal" class="field-input" placeholder="Ex: 001.284.992" value="${esc(c.numero_nota_fiscal || '')}">
        </div>
        <div class="field">
          <label>Observação da Doca / Lacre / Avarias</label>
          <input name="observacao" class="field-input" placeholder="Ex: Carga descarregada sem avarias">
        </div>

        <div style="grid-column:1/-1;margin-top:10px">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
            <h4 style="margin:0">Conferência Física dos Itens</h4>
            <span class="muted" style="font-size:12px">Conferência com leitor óptico USB ou manual:</span>
          </div>

          <div class="pdv-barcode-tools" style="background:#f8fafc;border:1px solid #e2e8f0;margin-bottom:12px">
            <div class="pdv-barcode-row">
              <button type="button" id="inboundBarcodeButton" class="btn" onclick="toggleInboundBarcode()">▣ Ler código de barras</button>
              <div class="field">
                <label style="color:#000;font-size:12px;font-weight:700">Quantidade por bipe</label>
                <input id="inboundBarcodeQty" class="field-input" type="number" min="1" max="99999" step="1" value="1" inputmode="numeric" style="padding:7px;height:36px;background:#fff;color:#000;border:1px solid #cbd5e1">
              </div>
            </div>
            <div id="inboundBarcodeStatus" class="muted" style="font-size:12px;margin-top:6px;color:#000">Leitor opcional. Conecte leitor físico USB/Bluetooth para bipagem contínua.</div>
            <input id="barcodeReceiveInput" class="pdv-barcode-input" type="text" inputmode="numeric" autocomplete="off" spellcheck="false" placeholder="Clique em Ler código de barras para bipagem contínua" onkeydown="onBarcodeReceiveKey(event, '${cid}')" style="background:#fff;color:#000;border:1px solid #cbd5e1">
          </div>

          <div class="tablewrap" style="max-height:360px">
            <table class="table" id="receiveItemsTable">
              <thead>
                <tr>
                  <th>Produto</th>
                  <th>Cód. Barras</th>
                  <th>Pedido</th>
                  <th>Já Recebido</th>
                  <th>Falta</th>
                  <th style="width:140px">Receber Agora</th>
                </tr>
              </thead>
              <tbody>
                ${itens.map(it => {
      const saldoFalta = Math.max(0, Number(it.quantidade_pedida) - Number(it.quantidade_recebida));
      return `
                    <tr data-product-id="${it.produto_id}" data-barcode="${esc(it.codigo_barras || '')}">
                      <td>
                        <strong>${esc(it.produto_nome)}</strong><br>
                        <small class="muted">SKU: ${esc(it.produto_sku || '-')} · Saldo Atual: ${it.quantidade_disponivel || 0}</small>
                      </td>
                      <td>${esc(it.codigo_barras || '—')}</td>
                      <td>${it.quantidade_pedida} un</td>
                      <td>${it.quantidade_recebida} un</td>
                      <td><span class="badge ${saldoFalta > 0 ? 'badge-lead-today' : ''}">${saldoFalta} un</span></td>
                      <td>
                        <input type="number" min="0" max="${saldoFalta}" value="${saldoFalta}" class="field-input receive-qty-input" data-item-id="${it.id}" data-prod-id="${it.produto_id}" style="width:100px;text-align:center;padding:6px">
                      </td>
                    </tr>
                  `;
    }).join('')}
              </tbody>
            </table>
          </div>
        </div>

        <div class="actions" style="grid-column:1/-1;margin-top:14px;justify-content:flex-end">
          <button type="button" class="btn" onclick="closeModal()">Cancelar</button>
          <button class="btn primary">Confirmar Entrada no Estoque</button>
        </div>
      </form>
    `, '900px');

    $('#receiveForm').onsubmit = async e => {
      e.preventDefault();
      const b = Object.fromEntries(new FormData(e.currentTarget));
      const itensPayload = [];
      document.querySelectorAll('.receive-qty-input').forEach(inp => {
        const q = Number(inp.value || 0);
        if (q > 0) itensPayload.push({ produto_id: inp.dataset.prodId, id: inp.dataset.itemId, quantidade_recebida: q });
      });

      if (!itensPayload.length) return alert('Informe ao menos uma quantidade a receber.');

      try {
        const out = await api(`/api/purchases/${cid}/receive`, {
          method: 'POST',
          body: JSON.stringify({
            numero_nota_fiscal: b.numero_nota_fiscal,
            observacao: b.observacao,
            itens: itensPayload
          })
        });
        closeModal();
        toast(`Recebimento concluído! ${out.total_recebido} unidades deram entrada imediata no estoque.`);
        Realtime.emit('stock_changed');
        Realtime.emit('purchases_changed');
        show('inbound');
      } catch (err) {
        toast(err.message, true);
      }
    };
  } catch (e) {
    toast(e.message, true);
  }
}

async function executeQuickReceive(cid) {
  if (!confirm('Confirmar recebimento de 100% dos itens da compra?\n\nO saldo físico de todos os produtos dará entrada imediata no estoque.')) return;
  try {
    const nf = prompt('Número da Nota Fiscal (opcional):', '') || '';
    const out = await api(`/api/purchases/${cid}/receive`, {
      method: 'POST',
      body: JSON.stringify({
        receber_tudo: true,
        numero_nota_fiscal: nf
      })
    });
    closeModal();
    toast(`Sucesso! Compra finalizada e estoque atualizado com +${out.total_recebido} unidades!`);
    Realtime.emit('stock_changed');
    Realtime.emit('purchases_changed');
    show('inbound');
  } catch (e) {
    toast(e.message, true);
  }
}

window.inboundBarcodeActive = false;

function toggleInboundBarcode() {
  const input = $('#barcodeReceiveInput');
  const button = $('#inboundBarcodeButton');
  const status = $('#inboundBarcodeStatus');
  if (!input || !button) return;
  const active = input.dataset.active === '1';
  input.dataset.active = active ? '0' : '1';
  window.inboundBarcodeActive = !active;
  button.classList.toggle('good', !active);
  button.textContent = active ? '▣ Ler código de barras' : '■ Leitor ativo — bipagem contínua';
  if (status) {
    status.textContent = active
      ? 'Leitor desativado. Clique para ativar.'
      : 'Leitor contínuo ATIVO. Pode conferir produtos seguidos com o leitor físico USB sem clicar novamente.';
  }
  if (!active) {
    input.value = '';
    input.focus();
  }
}

if (!window._inboundBarcodeGlobalListener) {
  window._inboundBarcodeGlobalListener = true;
  window.addEventListener('keydown', e => {
    if (!window.inboundBarcodeActive) return;
    const input = $('#barcodeReceiveInput');
    if (!input || input.dataset.active !== '1') return;
    const activeEl = document.activeElement;
    const tag = activeEl ? activeEl.tagName.toLowerCase() : '';
    const id = activeEl ? activeEl.id : '';
    if ((tag === 'input' || tag === 'textarea' || tag === 'select') && id !== 'barcodeReceiveInput') return;
    if (activeEl !== input) input.focus();
  });
}

async function onBarcodeReceiveKey(e, cid) {
  if (e.key !== 'Enter') return;
  e.preventDefault();
  const input = e.currentTarget || e.target;
  const code = (input?.value || '').trim();
  if (!code) return;

  const qtyInput = $('#inboundBarcodeQty');
  const qty = Math.max(1, Math.min(99999, Number(qtyInput?.value || 1)));
  if (!Number.isInteger(qty)) {
    toast('Quantidade inválida.', true);
    qtyInput?.focus();
    return;
  }

  try {
    const res = await api(`/api/inbound/barcode?code=${encodeURIComponent(code)}${cid ? `&compra_id=${encodeURIComponent(cid)}` : ''}`);
    const item = res.item;

    const row = document.querySelector(`tr[data-product-id="${item.produto_id}"]`) || document.querySelector(`tr[data-barcode="${code}"]`);
    if (row) {
      const inp = row.querySelector('.receive-qty-input');
      if (inp) {
        const max = Number(inp.max || 9999);
        const cur = Number(inp.value || 0);
        if (cur >= max && max > 0) {
          toast(`Quantidade total de "${item.produto_nome}" já conferida (${cur}/${max})!`, true);
        } else {
          const novoValor = Math.min(max, cur + qty);
          inp.value = novoValor;
          row.classList.add('receive-row-highlight');
          setTimeout(() => row.classList.remove('receive-row-highlight'), 1000);
          toast(`✓ +${qty} bipado(s): ${item.produto_nome} (${novoValor}/${max})`);
        }
      }
    } else {
      toast(`Item "${item.produto_nome}" não encontrado na tabela de conferência!`, true);
    }
  } catch (err) {
    toast(err.message, true);
  } finally {
    if (input && (input.dataset.active === '1' || window.inboundBarcodeActive)) {
      input.value = '';
      input.focus();
    } else if (input) {
      input.value = '';
    }
  }
}

function formatPrevisaoEntrega(c) {
  const dataFmt = c.previsao_entrega ? new Date(c.previsao_entrega + (c.previsao_entrega.includes('T') ? '' : 'T12:00:00')).toLocaleDateString('pt-BR') : '';
  if (c.lead_status === 'NO_PRAZO') return `No prazo${dataFmt ? ` (${dataFmt})` : ''}`;
  if (c.lead_status === 'HOJE') return `Hoje${dataFmt ? ` (${dataFmt})` : ''}`;
  if (c.lead_status === 'ATRASADO') return `Atrasado (${Math.abs(c.diff_dias || 0)}d)${dataFmt ? ` (${dataFmt})` : ''}`;
  if (c.lead_status === 'CONCLUIDO') return `Entregue${c.data_conclusao ? ` (${new Date(c.data_conclusao).toLocaleDateString('pt-BR')})` : ''}`;
  if (c.lead_status === 'CANCELADO') return 'Cancelado';
  return dataFmt || c.lead_status || '—';
}

async function purchaseDetailModal(cid) {
  try {
    const res = await api('/api/purchases/' + cid);
    const c = res.compra;
    const itens = res.itens || [];
    modal(`Detalhe da Compra — ${esc(c.numero)}`, `
      <div class="grid" style="margin-bottom:14px">
        <div class="card"><small class="muted">Fornecedor</small><h3>${esc(c.fornecedor_nome)}</h3><small>${esc(c.fornecedor_telefone || '')}</small></div>
        <div class="card"><small class="muted">Status</small><h3>${esc(c.status)}</h3><small>Previsão de entrega: ${formatPrevisaoEntrega(c)}</small></div>
        <div class="card"><small class="muted">Valor Total</small><h3 class="orange">${brl(c.valor_total)}</h3><small>NF: ${esc(c.numero_nota_fiscal || 'S/N')}</small></div>
      </div>
      <div class="tablewrap">
        <table class="table">
          <thead><tr><th>Produto</th><th>Pedida</th><th>Recebida</th><th>Custo Unit.</th><th>Subtotal</th></tr></thead>
          <tbody>
            ${itens.map(it => `
              <tr>
                <td><strong>${esc(it.produto_nome)}</strong></td>
                <td>${it.quantidade_pedida} un</td>
                <td><strong style="color:${it.quantidade_recebida >= it.quantidade_pedida ? '#22c55e' : '#f59e0b'}">${it.quantidade_recebida} un</strong></td>
                <td>${brl(it.custo_unitario)}</td>
                <td>${brl(it.subtotal)}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
      <div class="actions" style="margin-top:14px;justify-content:flex-end">
        <button class="btn" onclick="closeModal()">Fechar</button>
      </div>
    `, '750px');
  } catch (e) {
    toast(e.message, true);
  }
}

async function advancePurchaseStatus(cid, status) {
  try {
    await api(`/api/purchases/${cid}/status`, { method: 'POST', body: JSON.stringify({ status }) });
    toast('Status da compra atualizado');
    show('inbound');
  } catch (e) {
    toast(e.message, true);
  }
}

async function cancelPurchaseOrder(cid, numero) {
  const motivo = prompt(`Confirmar cancelamento da compra ${numero}?\n\nDigite o motivo (opcional):`, '');
  if (motivo === null) return;
  try {
    await api(`/api/purchases/${cid}/cancel`, { method: 'POST', body: JSON.stringify({ motivo }) });
    toast(`Compra ${numero} cancelada`);
    show('inbound');
  } catch (e) {
    toast(e.message, true);
  }
}

