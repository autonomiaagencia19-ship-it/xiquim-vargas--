# Mapeamento Técnico (Parte 4 de 6) — Frontend Multi-Role, Offline-First & CSS

> **Fontes:** `public/admin.html`, `public/vendedor.html`, `public/pdv.html`, `public/motorista.html`, `public/loja.html`, `public/app.js` (10.242 linhas), `public/role.js` (4.463 linhas), `public/styles.css` (9.080 linhas) e `public/sw.js` (66 linhas).  
> **Escopo:** Inventário integral das 5 interfaces HTML, controle de estado e views da Torre de Controle, fluxos operacionais por role (`seller`, `cashier`, `driver`, `web_client` e Modo Visitante da Vitrine Aberta `v1.8.37`), motor Offline-First (IndexedDB + outbox/queue + Service Worker) e Design System / White Label.

---

## 1. Arquitetura Multi-Role & Páginas HTML

### 1.1 Mapa das 5 Interfaces HTML

Todas as 5 páginas em `public/` seguem o mesmo esqueleto mínimo (`<!doctype html><html lang="pt-BR">`; `admin.html`, `loja.html`, `pdv.html` e `motorista.html` em linha única, e `vendedor.html` reindentado em 25 linhas no commit `v1.8.37`), com `viewport` `width=device-width,initial-scale=1,viewport-fit=cover`, meta tags anti-cache (`Cache-Control: no-cache, no-store, must-revalidate`, `Pragma: no-cache`, `Expires: 0`), importação de 7 famílias do Google Fonts (`Inter`, `Montserrat`, `Oswald`, `Outfit`, `Playfair Display`, `Poppins`, `Roboto`), folha única `/styles.css?v=1.8.36` e renderização 100% Client-Side (CSR) via substituição de `document.body.innerHTML`. *(Nota factual em disco: embora o commit da Vitrine Aberta corresponda à marcação `v1.8.37`, os 5 arquivos HTML e `public/sw.js` em disco mantiveram as strings literais `?v=1.8.36` e `xv-shell-v1-8-36`.)*

| Arquivo HTML | `<title>` | `body[data-role]` | Script Carregado | Função de Entrada | Perfil(is) Autorizado(s) (`isRoleAllowed` / `boot`) |
|---|---|---|---|---|---|
| `public/admin.html` | `Xiquim Vargas — Torre de Controle` | `Torre de Controle` | `/app.js?v=1.8.36` | `boot()` | Exclusivo `admin` |
| `public/vendedor.html` | `Xiquim Vargas — Vendedor` | `Vendedor Externo` | `/role.js?v=1.8.36` | `initRole()` -> `seller()` | `seller`, `vendedor`, `venda`, `comercial`, `extern`, `repres`, ou `admin`/`root`/`gerente` |
| `public/pdv.html` | `Xiquim Vargas — PDV` | `Frente de Loja / PDV` | `/role.js?v=1.8.36` | `initRole()` -> `pdv()` | `cashier`, `caixa`, `pdv`, `balcao`, `balcão`, `operador`, ou `admin`/`root`/`gerente` |
| `public/motorista.html` | `Xiquim Vargas — Motorista` | `Motorista` | `/role.js?v=1.8.36` | `initRole()` -> `driver()` | `driver`, `motorista`, `entrega`, `transporte`, `logist`, ou `admin`/`root`/`gerente` |
| `public/loja.html` | `Xiquim Vargas — Loja Online` | `Loja Online` | `/role.js?v=1.8.36` | `initRole()` -> `loja({ guest: true })` ou `loja()` | Vitrine aberta em Modo Visitante (`!token` ou token não-`web_client`) + `web_client` autenticado (`doLogin` na Loja Online exige `userRole === 'web_client'`) |

### 1.2 Pontos de Entrada, Ponte Android WebView e Autenticação

- **Resolução de Base URL (`API`)**: Tanto `public/app.js` (L122–123) quanto `public/role.js` (L21–22) verificam `window.AndroidApp?.getBaseUrl?.()` (`NATIVE_BASE`). Quando executados em APK/WebView local (`window.location.protocol === 'file:'`, `!window.location.origin` ou `'null'`), usam `API = NATIVE_BASE || 'https://xiquim-vargas-erp.onrender.com'`; em navegador web comum, usam `''` (mesma origem).
- **Troca de Servidor em APK**: Nas telas de login (`roleLoginPage` em `app.js` L6811 e `loginPage` em `role.js` L592), se `window.AndroidApp.openConfig` existir, é exibido o botão `⚙ Trocar Endereço do Servidor`.
- **Bootstrap da Torre (`app.js` `boot()`, L564–596)**:
  1. Lê `token = localStorage.getItem('xv_token')`. Sem token, consulta `GET /api/setup/status` (`cache: 'no-store'`). Se `st.required` for verdadeiro, renderiza `setupPage(st)` (L597, que exige `?setup=<token>` na query string e submete `POST /api/setup/initialize` com header `x-setup-token`); caso contrário, renderiza `roleLoginPage('Administrador Geral')`.
  2. Com token, restaura `xv_user` em `me`, chama `GET /api/me`, valida `me.role === 'admin'` (se diferente, limpa `xv_token` e `xv_user`, alerta e retorna ao login) e chama `render()`.
  3. Em falha de rede (`!navigator.onLine`) ou erro transitório com `me?.role === 'admin'` em cache, entra em `render()` operando com dados salvos. Erros `401`/`Token`/`jwt`/`unauthorized` disparam `logout()`.
- **Bootstrap de Campo & Loja (`role.js` `initRole()`, L809–886)**:
  1. **Ramo específico de `Loja Online` (Vitrine Aberta & Modo Visitante, L811–856):**
     - Sem `token`, abre diretamente `loja({ guest: true })` (vitrine aberta com `GET /api/store/catalog` e `GET /api/store-config`), sem exigir login prévio e sem chamar `Realtime.init`.
     - Com `token`, restaura `xv_user` / `userFromToken(token)` e chama `api('/api/me', { silentAuthError: true })`.
     - **Isolamento de sessão no mesmo navegador (L826–832):** se o token existente pertencer a outro perfil interno (`fetchedRole !== 'web_client'`, como `admin`, `seller`, `cashier` ou `driver`), **preserva** `xv_token` e `xv_user` intactos no `localStorage`, zera apenas `token = null; me = null` em memória e abre `loja({ guest: true })`.
     - **Sessão inválida/expirada (`401`):** limpa `xv_token` e `xv_user` do `localStorage` exclusivamente em erro `401` / `Token` / `jwt` / `Sessão` (L844–850) e abre `loja({ guest: true })`. Em erro transitório de rede com cache `web_client`, entra offline com `renderRole()`; nos demais erros, zera apenas em memória e abre `loja({ guest: true })`.
     - Com `fetchedRole === 'web_client'`, persiste `xv_user`, aciona `ensureStoreRealtimeInit()` (L612–616, que garante inicialização única via `Realtime._roleInitialized`) e chama `renderRole()`.
     - A tela de login/cadastro da Loja Online (`openStoreAuthScreen(defaultMode, intentBannerMsg)` -> `loginPage({ mode, bannerMsg })`, L667–718) exibe o botão `← Voltar para a Loja` (`.store-auth-back-btn` -> `backToStoreFromAuth()`), eventual banner de contexto `.store-auth-intent-banner`, e alterna entre `Fazer Login` (`storeAuthMode('login')`) e `Cadastre-se` (`storeRegister()` -> `POST /api/store/register` com lista de bairros de `/api/city-bairros` ou fallback `DEFAULT_GV_BAIRROS_ROLE`), concluindo ambos os fluxos em `completeStorePostAuth()`.
  2. **Demais interfaces (`Vendedor Externo`, `Frente de Loja / PDV`, `Motorista`, L858–886):**
     - Sem `token`, abre `loginPage()`.
     - Com `token`, restaura `xv_user` ou `userFromToken(token)` (L790), valida `GET /api/me`, registra `Realtime.init((type, payload) => roleRealtimeRefresh(type, payload))` e invoca `renderRole()`.
     - `isRoleAllowed(pageRole, rawRole)` (L791–808) e `renderRole()` bloqueiam acesso cruzado entre interfaces incompatíveis, limpando `xv_token`/`xv_user` e retornando à tela de login se o perfil não corresponder.
- **Registro do Service Worker**: Em `app.js`, ocorre dentro de `render()` (L601); em `role.js`, ocorre imediatamente no topo do script (L25).

### 1.3 Estrutura de Abas e Navegação por Interface

1. **`admin.html` (`app.js` `shell()`, L600)**:
   - Layout `.app` com barra lateral fixa `.sidebar` (264px no desktop) e área principal `.main`.
   - 4 grupos de menu com 15 views roteadas por hash (`location.hash`, `show(view)` L602):
     - **Operação:** `home` (Visão Geral), `orders` (Pedidos), `products` (Catálogo), `store` (Loja Online), `stock` (Estoque Inteligente), `clients` (Clientes & CRM), `logistics` (Logística).
     - **Suprimentos:** `suppliers` (Fornecedores), `inbound` (Compra e Recebimento de Mercadorias).
     - **Gestão:** `sellers` (Vendedores), `users` (Usuários), `prices` (Tabelas de preço), `reports` (Relatórios).
     - **Governança:** `audit` (Auditoria), `ai` (IA Administrativa).
   - Seção **Sessão & Backup**: ações diretas `downloadDatabaseBackup()` e `logout()`.
   - No mobile (`<= 800px`), `.app` oculta `.main` até que `.view-open` seja adicionado ao clicar em um `[data-view]`; o botão `.mobile-back-btn` chama `window.showSidebar()` removendo `.view-open`.
2. **`vendedor.html` (`role.js`)**:
   - Shell `.mobile-shell` com `.mobile-header`, barra horizontal `.mobile-nav` (8 ações: `＋ Adicionar cliente`, `↻ Atualizar`, `🛒 Catálogo`, `⇩ Exportar catálogo (PDF)`, `📦 Estoque`, `▦ Painel do mês`, `▣ Pedidos`, `🚚 Minhas Rotas`), abas CRM/Listagem (`.crm-tab-btn`), barra de rota pessoal (`#sellerRouteControlBar`) e barra fixa inferior `.bottom-nav` (`Início` -> `roleHome()`, `Clientes` -> `seller()`, `Pedidos` -> `sellerOrders()`).
3. **`pdv.html` (`role.js`)**:
   - Shell `.pdv-shell.pdv-white` com cabeçalho `.pdv-top` (logo, título `PDV – Frente de Loja`, relógio, operador, botões `🖨️ Reimprimir` e `⇥ Sair`) e grid 2 colunas `.pdv-layout`: esquerda (`.pdv-left`: busca F2, leitor de código de barras, lista de resultados) e direita (`.pdv-right`: lista do pedido atual `.pdv-order-list`, totalizador, cliente do pedido, modalidade, pagamento, toggle recebido, observações e botão finalizar).
4. **`motorista.html` (`role.js`)**:
   - Shell `.mobile-shell.mobile-dark` com `.mobile-header` e navegação `.mobile-nav.driver-top-nav` em grid 2 colunas (`↻ Atualizar fila`, `✓ Rotas concluídas` e `Sair` ocupando a largura total).
5. **`loja.html` (`role.js`)**:
   - Cabeçalho sticky `.store-header` com 5 botões `.store-nav` (`Catálogo`, `Pedidos`, `Perfil`, `Sobre Nós`, `📞 Fale Conosco`), área `.store-actions` exibindo no Modo Visitante a barra `.store-visitor-auth-bar` (`Visitante`, `Entrar`, `Cadastre-se`) ou no cliente logado o chip `♙ <nome>` + logout `⇥`, além do botão do carrinho (`🛒 <b id="cartCount">`) abrindo `#cartDrawer`; área `<main id="storeMain">` e `<footer class="store-footer">`.

---

## 2. Torre de Controle (`public/app.js`)

### 2.1 Estado Global, Helpers Base e Armazenamento Seguro

- **Variáveis de módulo**: `token`, `me`, `_showSeq`, `_refreshDebounce`, `_toastTimer`, `_netStatusTimer`.
- **Helpers de formatação e busca**:
  - `formatBrasiliaDateTime` / `formatBrasiliaDate` / `formatBrasiliaTime` (L2–19): formatam timestamps para `pt-BR` em `America/Sao_Paulo` (converte `YYYY-MM-DD HH:MM:SS` sem offset para UTC `'...Z'` antes de converter).
  - `normSearch(v)` (L129): normaliza NFD, remove diacríticos (`[\u0300-\u036f]`) e converte para minúsculas.
  - `productSearchHaystack(p)` (L130): concatena `nome`, `descricao`, `categoria_nome`, `subcategoria_nome`, `marca`, `sabor`, `tamanho`, `sku`, `codigo_barras`.
  - `jsonArg(value)` / `parseJsonArg(encoded)` (L126–127): serialização UTF-8 via `TextEncoder`/`TextDecoder` + Base64 para passagem segura em atributos `onclick`.
  - `safeStorageSet(key, value)` (L124): captura `QuotaExceededError`, remove chaves fora de `xv_token`/`xv_user` e tenta regravar; na inicialização (L125) remove caches legados `xv_cache_*`.
- **Estado em `window.*`**:
  - **Dashboard & Filtros de Período:** `window._dashboardData`, `window._currentModalidadePeriodo`, `window._currentTopProdutosPeriodo`, `window._currentTopProdutosQuery`, `window._xvFilters`, `window._homePeriodState`, `window._reportsPeriodState`, `window._profitModalPeriodState`.
  - **Catálogo & Edição:** `window.adminProducts`, `window.adminCategories`, `window.catalogCategories`, `window.catalogSubcategories`, `window.adminPromotions`, `window.adminCurrentCatId`, `window.adminCurrentSubId`, `window._currentEditingProductId`.
  - **Estoque:** `window._stockData`, `window._stockOnlyCritical`.
  - **Clientes & CRM:** `window._clientsData`, `window._crmData`, `window._clientsSellers`, `window.currentClientTab`, `window.currentCrmRfmFilter`, `window._selectedClientSellerFilter`.
  - **Pedidos:** `window._ordersItems`, `window._sellerUsers`, `window._selectedSellerForOrders`, `window._ordersOrigin`, `window.currentOrdersStatus`, `window.orderEditAllProducts`, `window.orderEditCatalog`, `window.orderEditItems`.
  - **Loja Online Config:** `window._adminAboutCards`.
  - **Tabelas de Preço:** `window._pricesClients`, `window.ptdCurrentData`, `window.ptdCurrentTableName`, `window.ptdCurrentTableId`, `window.ptdActiveTab`, `window.ptdActiveGroupKey`, `window._ptdProductFilter`.
  - **Vendedores & Usuários:** `window._currentSellerDashboardId`, `window._currentSellerDashboardNome`, `window._currentSellerDashboardFilter`, `window.accessLinks`, `window._currentUsersSubTab`.
  - **Logística:** `window._logisticsGroups`, `window._logisticsSellers`, `window._returnedOrders`, `window._ordersInRoute`, `window._adminSellerRoutesCache`, `window._deliveryActiveTab`, `window._currentLogisticsGrupoKey`, `window._currentLogisticsSellerFilter`, `window._currentDeliverySchedule`, `window._currentDeliveryDrivers`, `window._deliveryRoutesList`, `window._cityBairrosList`, `window._lastFocusedDayIndex`.
  - **Fornecedores & Doca:** `window._suppliersData`, `window._linkCatalog`, `window._linkSuppliersList`, `window._inboundSummary`, `window._purchasesData`, `window._currentPoSupplierProducts`, `window.inboundBarcodeActive`.

### 2.2 Blindagem contra Concorrência e Refresh Silencioso

1. **Sequenciador `_showSeq` + `Proxy` em `show(view)` (L602)**:
   - Cada chamada a `show(view)` incrementa `const seq = ++_showSeq`, atualiza os botões `[data-view]`, `#title` e `location.hash`, escreve `"Carregando..."` em `#view` (`org`) e cria `v = new Proxy(org, { set(t, p, val) { if (seq !== _showSeq) return true; t[p] = val; return true }, ... })`.
   - Se o usuário trocar de aba enquanto uma view ainda aguarda `await api(...)`, quando a Promise resolver e tentar atribuir `v.innerHTML = ...`, o `Proxy` descarta a escrita silenciosamente, impedindo race conditions visuais. No bloco `catch`, também verifica `if (seq === _showSeq)` antes de exibir erro.
2. **Proteções em `refreshCurrentViewSilently(eventType, payload)` (L233–505)**:
   - **Monitoramento reativo de alertas Web:** em `orders_changed` ou `routes_changed` com `me?.role === 'admin'`, agenda `checkWebDeliveryReviewAlerts({ source: 'sse' })` após `2000ms` (`window._webReviewSseTimer`).
   - **Debounce**: agenda execução após `120ms` (`_refreshDebounce`) capturando `seqAtSchedule = _showSeq` e `currentView = location.hash.slice(1) || 'home'`.
   - **Barreira `isStale()` ampliada (L247–254)** (checada no início e após cada `await`): aborta imediatamente se:
     - `_showSeq !== seqAtSchedule` (usuário mudou de view);
     - `(location.hash.slice(1) || 'home') !== currentView`;
     - `document.querySelector('#modal, #xvPdfModal, #imagePositionerModal, #profitFullscreenDashboard')` existir (qualquer modal ou overlay aberto);
     - `document.activeElement` for `INPUT`, `TEXTAREA` ou `SELECT` (operador está digitando ou selecionando).
   - **Preservação de estado e anti-reset por view**:
     - `home`: atualiza os 11 valores de `.card.kpi .v` e os 4 cards do `.kanban` in-place com pulso visual `.xv-flash-updated` (1.000ms), e só recarrega `renderTopProdutos` se `!window._currentTopProdutosQuery` (não apaga resultados de pesquisa ativa).
     - `orders`: preserva valores de `#ordersSearch`, `#ordersOriginFilter` e `#ordersMainOriginFilter`, reaplicando `filterTowerOrders()` ou `onMainOrdersOriginFilter()`.
     - `products`: preserva `#pq`, `#catFilter` e `#subFilter`, mantém subnível aberto (`adminCurrentSubId` ou `adminCurrentCatId`) e reaplica `catalogFilter()`.
     - `stock`: atualiza apenas `#stockTable tbody` e `.stock-kpis`, preservando `#stockSearch`, `#stockStatusFilter` e reaplicando `stockFilter()`.
     - `logistics`: se `logisticsMain` estiver visível e houver qualquer checkbox `.load-order:checked` marcado, NÃO re-renderiza o grid de pedidos (atualiza somente o badge `returnedOrdersGridBadge`); em `deliveryRoutesDashboard`, `refreshDeliveryRoutesSilently()` (L5509–5523) aborta se houver qualquer modal/overlay aberto, se houver `.routeOrder:checked` na aba `expedicao`, ou se na aba `cronograma` `window._cronogramaDirty === true` ou `#deliveryCronogramaPanel:focus-within` estiver ativo.
     - `store`: verifica `!document.querySelector('#storeConfigForm:focus-within')` antes de recarregar o formulário.

### 2.3 Inventário Completo de Todas as Views / Abas

| View (`#hash`) | Função Principal | Sub-views / Abas Internas | Endpoints Consumidos |
|---|---|---|---|
| `home` | `home(v)` (L939) | Filtro de período `homeMasterPeriod`; 11 KPIs; Kanban 4 colunas (`PENDENTE`, `SEPARACAO`, `ROTA`, `CONCLUIDO`); card atalho Relatórios; `Ranking de Vendas por Modalidade` (`VENDEDOR`, `BALCAO`, `WEB`); `Top 20 Produtos Mais Vendidos` / busca ao vivo | `/api/dashboard`, `/api/dashboard/product-sales` |
| `orders` | `orders(v)` (L2564) | `renderOrdersDashboard` (4 cards de status + filtro global `VENDEDOR`/`BALCAO`/`WEB` exibindo `renderSellersCardsHtml` quando `VENDEDOR`); `renderOrdersList(status)` agrupada por bairro (`.orders-neighborhood-card`) com seleção em lote, pagamento, edição, PDF e cancelamento | `/api/orders`, `/api/users`, `/api/orders/cancelled`, `/api/orders/:id/detail`, `/api/orders/:id/status`, `/api/orders/:id/toggle-payment`, `/api/orders/:id/cancel` |
| `products` | `products(v)` (L1199) | `renderAdminCatalog` (cards de categoria + tabela completa + árvore `.category-tree` editável); `adminSubcategorias(catId)` (cards de subcategoria); `adminProdutosSub(subId, subName, catId)` (com filtro menor/maior preço `#adminSubMin`/`#adminSubMax`) | `/api/products?limit=100000`, `/api/categories`, `/api/promotions`, `/api/products/:id/sold-out`, `/api/products/:id` |
| `store` | `storeSettings(v)` (L2996) | Formulário `#storeConfigForm` (identidade, cover banner, 7 fontes, tamanhos, posicionamento ao vivo `#storeCoverPreview`, pedido mínimo, canais Fale Conosco, rodapé) + Editor de Cards Institucionais `Sobre Nós` (`#adminAboutCardsList`) | `/api/settings`, `/api/store-cover`, `/api/store-image` |
| `stock` | `stock(v)` (L1740) | Tabela independente de estoque com KPIs (`itens`, `críticos`, `reservados`), aviso de filtro crítico (`#stockCriticalNotice`) e ações por item (`Movimentar`, `Histórico`, `📥 Comprar`) | `/api/stock?limit=100000`, `/api/stock/:id`, `/api/stock/:id/movements` |
| `clients` | `clients(v)` (L2290) | 2 abas `.crm-tab-btn`: `📊 Saúde da Carteira (CRM)` (6 KPIs RFM, filtros `ALL`/`EM_RISCO`/`VIP`/`ATIVO`/`INATIVO`/`NOVO`, mix habitual, WhatsApp inteligente, timeline) e `📋 Cadastro & Carteira Geral`; filtro global por carteira de vendedor (`#clientsSellerFilter`, incluindo `__SEM_VENDEDOR__`) | `/api/clients`, `/api/crm/dashboard`, `/api/users`, `/api/clients/:id/interactions`, `/api/clients/:id/profile`, `/api/clients/:id/repeat-last` |
| `logistics` | `logistics(v)` (L4306) | Principal (`logisticsMainWrapper`: 6 cards de entrada + coordenadas OpenStreetMap do depósito + monitoramento inline `Rotas de Vendedor`); Sub-dashboards full-view: `deliveryRoutesDashboard` (4 sub-abas: `expedicao` `1. Criar Rota & Expedição`, `web_expedicao` `Expedição Loja Online` com seleção por dia, conferência de localização `location_complete`/Google Maps, aprovação em lote, reagendamento de previsão e chunking de PDFs > 50, `cronograma` `Cronograma Semanal & Motoristas` com toggles de dia e Sábado inativo por padrão, regras de corte/retirada/alertas, calendário mensal real de feriados e cadastro oficial de bairros de Gov. Valadares, `historico` `Histórico de Rotas`), `logisticsDashboard` (Pedidos em Rota em tempo real), `returnedOrdersDashboard` (Pedidos que Retornaram), `sellerRoutesDashboard`; além do monitor proativo (`startWebDeliveryReviewMonitor` com reforço `11:30` Seg–Sex / `10:30` Sábado) e guarda pré-expedição *fail-open* (`runWithPreExpeditionGuard`, timeout `2500ms`) | `/api/logistics/routes`, `/api/logistics/grouped-orders`, `/api/logistics/returned-orders`, `/api/logistics/delivery-routes-config`, `/api/logistics/web-expedition`, `/api/logistics/web-review-alerts`, `/api/logistics/orders/batch-approve-separation`, `/api/logistics/orders/:id/reschedule-forecast`, `/api/city-bairros`, `/api/admin/seller-routes`, `/api/admin/seller-routes/:id/history`, `/api/logistics/loading-list`, `/api/logistics/loading-list/pdf`, `/api/logistics/loading-list/orders-pdf`, `/api/logistics/orders/complete-direct`, `/api/settings`, `/api/users` |
| `suppliers` | `suppliers(v)` (L6869) | 3 KPIs (`Fornecedores Ativos`, `Produtos Vinculados`, `Compras em Andamento`), busca `#supplierSearch` e tabela de fornecedores com ações `➕ Comprar`, `🔗 Associar`, `Editar`, `🗑` | `/api/suppliers`, `/api/suppliers/:id`, `/api/suppliers/:id/products` |
| `inbound` | `inbound(v)` (L7562) | 5 KPIs (`Aguardando Chegada`, `Chegando Hoje`, `Entregas Atrasadas`, `Recebidos no Mês`, `Reposição no Mês`), busca `#inboundSearch`, filtro de status e tabela de pedidos de compra com badges de SLA (`badge-lead-late`, `badge-lead-today`, `badge-lead-ontime`) | `/api/inbound/summary`, `/api/purchases`, `/api/purchases/:id`, `/api/purchases/:id/receive`, `/api/purchases/:id/status`, `/api/purchases/:id/cancel`, `/api/inbound/barcode` |
| `sellers` | `sellers(v)` (L3988) | Dashboard da equipe (4 KPIs em `.sellers-kpi-grid` + cards `.seller-dashboard-card`) e drill-down `renderSellerDashboard(id, nome, filterYm)` (filtro mês/ano/`Último Mês Ativo`/`TODOS`, 4 KPIs individuais, tabela de pedidos com link GPS Google Maps via `origem_lat`/`origem_lng`, carteira exclusiva com status RFM) | `/api/users`, `/api/clients`, `/api/orders`, `/api/seller/dashboard/monthly`, `/api/crm/dashboard` |
| `users` | `users(v, subTab)` (L4301) | 2 seções (`Usuários Internos` vs `Usuários Web`), cards com links de acesso copiáveis (`copyAccessLink`), criação/edição/exclusão com proteção contra auto-exclusão | `/api/users`, `/api/admin/access-links` |
| `prices` | `prices(v)` (L3392) | Aplicação em massa (`ALL`/`WEB`/`BALCAO`/`VENDEDOR`), aplicação individual com autocomplete (`pricesSearchClient`), tabela de listas com `📊 Detalhes`, `Ver preços` e `Excluir` | `/api/price-tables`, `/api/price-tables/apply`, `/api/price-tables/:id`, `/api/price-tables/:id/details`, `/api/price-tables/:id/items`, `/api/clients`, `/api/users` |
| `reports` | `reports(v, periodParam)` (L6212) | Filtro de período `reportsPeriodWidget`, 4 KPIs financeiros (`Receita Faturada`, `Custo Mercadorias`, `Lucro Real`, `Margem de Lucro`), tabela `Medição de Lucro por Produto` (`#profitReportTable`), 4 cards de canal (`Loja Online`, `Por Modalidade`, `Vendedores Externos`, `Frente de Loja / PDV`). Complementado pelo overlay `openProfitReportModal` (`#profitFullscreenDashboard`) | `/api/reports`, `/api/products/:id/costs-history` |
| `audit` | `auditView(v)` (L6651) | Tabela de log imutável (`Quando`, `Usuário`, `Ação`, `Entidade`, `ID`) e botão `Baixar Banco de Dados` | `/api/audit`, `/api/admin/export/database.db` |
| `ai` | `ai(v)` (L6652) | Painel Groq somente-leitura (`openai/gpt-oss-120b`), status/configuração de `groq.api_key`, sugestões rápidas, prompt `#aimsg`, resposta `#airesp` e `<details>` com queries SQL executadas | `/api/admin/ia/status`, `/api/admin/ia`, `/api/settings` |

### 2.4 Modais Críticos (`modal()` / `closeModal()` e Overlays Dedicados)

A função base `modal(title, body, width='700px')` (L6810) remove qualquer `#modal` anterior e injeta overlay fixo `#modal`; `closeModal()` zera `window.inboundBarcodeActive = false`, `window.ptdCurrentTableId = null` e remove `#modal`.

- **Catálogo & Mídia**:
  - `newProduct()` / `editProduct(x)` (`productFormHtml` L1461): cria/edita produto, filtra subcategorias por categoria (`filterSubOptions`), permite ajuste manual de `preco_custo` com `motivo_custo` e oferece navegação sequencial `◀ Anterior` / `Próximo ▶` (`getProductListForEdit`, L21) respeitando os filtros ativos na tabela.
  - `manageProductImages(x)` (L1560) + `openImagePositionerModal(dataUrl, onSaveCallback, aspectMode)` (`#imagePositionerModal`, L1561): editor visual com pan/arrastar por mouse e touch, zoom `0.5` a `3.0`, botões `Centralizar Foto` e `Ajustar às Bordas`, prévia ao vivo em `<canvas>` e exportação em `800x800` (produto) ou `1280x480` (`cover_banner` da Loja).
  - `managePromotion(x)` (L1566): cria/substitui promoção ou cancela (`cancelProductPromotion`, retornando ao `preco_base`) com atualização otimista da linha `tr[data-product]`.
  - `newCategory` / `editCategory` / `newSubcategory` / `editSubcategory` (L1734–1739).
- **Estoque**:
  - `adjustStock(id)` (L1910) + `updateStockModalUI()` (L1909): suporta `ENTRADA`, `SAIDA`, `AJUSTE` e `INVENTARIO` (`SALDO` físico exato ou delta), exibindo prévia calculada `#stockPreviewBox` antes de enviar `POST /api/stock/:id`.
  - `stockHistory(id)` (L1908): tabela de movimentações (`/api/stock/:id/movements`).
- **Clientes, CRM & Pedidos**:
  - `newClient(defaultSellerId)` / `editClient(x)` / `clientProfile(id)` (KPIs, top produtos, histórico) / `repeatClient(id)` / `crmInteractionsModal(clientId, clientName)` (L1922, 5 tipos: `WHATSAPP`, `LIGACAO`, `VISITA`, `COBRANCA`, `OBSERVACAO`).
  - `orderDetail(id)` (L2376): edição de pedido `PENDENTE` (modalidade, desconto `VALOR`/`PERCENTUAL`, observações, itens atuais, adição de itens com pesquisa `#orderCatalogSearch` e botão rápido `⚡ Mín. X un.` quando há `quantidade_minima` de tabela de preço).
  - `cancelledOrders()` (L2943): histórico de pedidos cancelados com motivo e PDF.
- **Governança de Preços**:
  - `priceTableItems(id, name)` (L3407): edição em massa de preços especiais e `quantidade_minima` com destaque visual em borda azul `#2563eb`.
  - `priceTableDetails(id, name)` (`renderPriceTableDashboard`, L3431–3878): painel com 2 abas (`Clientes & Grupos Vinculados` e `Produtos da Tabela`), pills clicáveis por canal (`web`, `balcao`, `vendedor`, `geral`), remoção individual ou por grupo.
- **Logística, Fornecedores, Compras & Custos**:
  - `openSellerRoutesHistoryModal(preselectedSellerId)` (L5202): timeline de rotas programadas por vendedor.
  - `addDeliveryDayModal()`, `openDayBairrosPickerModal(dayIndex)`, `routeConfigModal(x)`: configuração de dias com toggles de ativo/inativo (Sábado inativo por padrão), regras de corte (`same_day_cutoff_weekday`, `same_day_cutoff_saturday`, `fixed_route_prev_day_cutoff`), retirada na loja (`pickup_enabled`, `pickup_hours_text`, `pickup_address_note`), alertas proativos (`review_alert_enabled`, `review_alert_interval_min`, `review_alert_time_weekday` `11:30`, `review_alert_time_saturday` `10:30`) e calendário mensal real de feriados (`renderHolidayCalendarPanelHtml`, `holidayCalChangeMonth`, `holidayCalGoToday`, `selectHolidayCalendarDate`, `addHolidayToDraft`, `toggleHolidayInDraft`, `removeHolidayFromDraft`).
  - **4ª sub-aba `web_expedicao` (`renderWebExpedicaoTabHtml`, L6707+)**: seleção em lote por dia previsto, conferência de endereço/localização (`renderWebExpLocationBadge`, `renderWebExpMapsButton`), reagendamento de previsão (`POST /api/logistics/orders/:id/reschedule-forecast`), aprovação em lote para separação (`POST /api/logistics/orders/batch-approve-separation`) e download de PDFs em lotes de no máximo 50 pedidos (`webExpDownloadPdfChunked`, `CHUNK_SIZE = 50`).
  - **Monitor proativo & Guarda pré-expedição (`startWebDeliveryReviewMonitor`, `checkWebDeliveryReviewAlerts`, `runWithPreExpeditionGuard`, L7817–8119)**: 4 gatilhos (3s após init, SSE após 2s, polling periódico `interval_min` padrão 15 min, verificador a cada 60s para o horário de reforço `11:30` Seg–Sex / `10:30` Sábado) com supressão automática em feriados; e guarda pré-expedição *fail-open* (`fetchWebReviewAlertsWithTimeout(2500)`) antes de gerar lista, imprimir pedidos em PDF ou criar rota quando há pedidos `WEB` previstos para hoje fora da seleção.
  - `generateLoadingList()` (L6086): consolidação de volumes por produto com botões `Gerar PDF`, `Imprimir Pedidos em PDF`, `Prosseguir com Motorista` e `Concluir Pedidos Sem Motorista`.
  - `makeRouteModal()` (L6165): filtra motoristas ativos que não possuem rota aberta (`status !== 'CONCLUIDA'`) e cria rota via `POST /api/logistics/routes`.
  - `newSupplierModal`, `editSupplierModal`, `supplierProductsModal`, `linkProductsToSupplierModal`, `productSuppliersModal`, `linkSupplierToProductModal` (L7037–7557).
  - `newPurchaseOrderModal` (L7698): cálculo automático de ETA pelo `lead_time_padrao_dias` do fornecedor e adição dinâmica de itens.
  - `receivePurchaseOrderModal(cid)` (L7863): conferência na doca com botão `⚡ Receber Tudo Conforme Pedido` (`executeQuickReceive`), leitor de código de barras contínuo (`toggleInboundBarcode` + `onBarcodeReceiveKey`) e entrada parcial/total.
  - `purchaseDetailModal(cid)` (L8109) e `productCostHistoryModal(pid, pnome)` (L6508): linha do tempo de vigência de custos (`COMPRA`, `AJUSTE_MANUAL`, `INVENTARIO`, `INICIAL`) com receita, lucro e margem por faixa.
  - `openProfitReportModal` (`#profitFullscreenDashboard`, L6344): dashboard de lucratividade em tela cheia.

### 2.5 Sistema Unificado de Filtros de Período e Filtros de Tela

- **Componente Unificado `XV_PERIOD_FILTER` (`renderPeriodFilterComponent`, L606–937)**:
  - Renderiza widget com 5 modos: `dia` (input date + botões `Hoje`/`Ontem`), `semana` (padrão; seletor Ano, Mês e botões `Sem 1` a `Sem 5`), `mes` (seletor Ano + grid dos 12 meses), `personalizado` (`dtInicio` + `dtFim` + botão `Aplicar Período`) e `geral` (todo o histórico).
  - Usado em `home` (`homeMasterPeriod` -> `onHomePeriodChanged`), `reports` (`reportsPeriodWidget` -> `onReportsPeriodChanged`) e `openProfitReportModal` (`profitModalPeriodWidget` -> `onProfitModalPeriodChanged`).
- **Filtros por Módulo**:
  - **Catálogo (`catalogFilter` L1412):** texto (`#pq`), categoria (`#catFilter`), subcategoria (`#subFilter`), promoção (`#promoFilter`: `PROMO`/`SEM_PROMO`), recentes (`#recentFilter`: `RECENT` 21d / `RECENT_30` 30d), esgotados (`#soldOutFilter`: `ESGOTADO`/`DISPONIVEL`) e faixa de preço na subcategoria (`#adminSubMin`/`#adminSubMax`).
  - **Estoque (`stockFilter` L1854):** texto (`#stockSearch`), status (`#stockStatusFilter`: `ALL`/`CRITICAL`/`SEM_ESTOQUE`/`CRITICO`/`ATENCAO`/`OK`) e toggle `window._stockOnlyCritical`.
  - **Pedidos (`filterTowerOrders` L2763):** texto (`#ordersSearch`), origem (`#ordersOriginFilter`: `VENDEDOR`/`BALCAO`/`WEB`), e seleção de vendedor (`window._selectedSellerForOrders`).
  - **Logística Em Rota (`filterLogisticsInRouteTable` L4787):** 5 filtros simultâneos (`routeFilterSearch`, `routeFilterBairro`, `routeFilterSeller`, `routeFilterDriver`, `routeFilterOrigin`).
  - **Logística Retornados (`renderReturnedOrdersTable` L4524):** busca (`retFilterSearch`), motivo (`retFilterReason`) e situação (`retFilterStatus`).
  - **Doca/Compras (`filterInbound` L7678):** busca (`inboundSearch`) e status (`inboundStatusFilter`: `ALL`/`PENDENTES`/`CONFIRMADO`/`A_CAMINHO`/`RECEBIDO_PARCIAL`/`CONCLUIDO`/`ATRASADOS`).

### 2.6 Visualizador/Exportações PDF & Backup SQLite

- **Visualizador (`openPdfViewerModal` L534)**: cria `#xvPdfModal` (`z-index: 999999`) com iframe `#xvPdfFrame` apontando para `URL.createObjectURL(blob)` (ou URL autenticada), botão `🖨️ Imprimir` (`printPdfFrame`, usando `window.AndroidApp.printWebPage()` quando no APK ou `frame.contentWindow.print()`/`window.print()`), botão `⬇ Baixar` e `✕ Fechar`.
- **Downloads Autenticados (`downloadAuthFile` L535 e `downloadAuthPost` L536)**: injetam `x-request-id` e `Authorization: Bearer <token>`, acionam `window.AndroidApp?.openPdf(authedUrl, filename)` se disponível e exibem o blob no modal.
- **Rotas de PDF utilizadas**:
  - `/api/admin/export/catalog.pdf` (`exportCatalogPdf`, L1733)
  - `/api/admin/export/stock.pdf` (`exportStockPdf`, L1907)
  - `/api/orders/:id/pdf` (detalhe/lista de pedidos, perfil de cliente, cancelados e em rota)
  - `/api/logistics/loading-list/pdf` (POST, lista de carregamento)
  - `/api/logistics/loading-list/orders-pdf` (POST, impressão em lote dos pedidos selecionados)
- **Snapshot do Banco SQLite (`downloadDatabaseBackup` L537)**: `GET /api/admin/export/database.db` gera download direto `xiquim-vargas-YYYY-MM-DD.db`.

### 2.7 Listeners SSE & Canal em Tempo Real (`Realtime` L202–230)

- **Handshake seguro**: `openRealtimeStream()` faz `POST /api/events/ticket` autenticado por Bearer e abre `EventSource('/api/events?ticket=' + encodeURIComponent(ticket))`.
- **Resiliência**: reconexão com backoff exponencial (`reconnectDelay`: `1000ms` dobrando até o teto de `30000ms`), além de reconexão imediata no evento `window.addEventListener('online', ...)`.
- **Multiplexação de fontes**: além de `'sse'`, usa `BroadcastChannel('xv_erp_realtime')` (`'bc'`) para sincronização instantânea entre abas locais e `visibilitychange` emitindo `'tab_focused'` (`'local'`).
- **Eventos consumidos em `refreshCurrentViewSilently`**: `orders_changed`, `routes_changed`, `returns_changed`, `seller_routes_changed`, `products_changed`, `stock_changed`, `prices_changed`, `clients_changed`, `users_changed`, `suppliers_changed`, `purchases_changed`, `dashboard_changed`, `audit_changed`, `settings_changed` e `tab_focused`.

---

## 3. Operação de Campo & Loja (`public/role.js`)

### 3.1 Utilitários Compartilhados de Busca e Precificação Dinâmica

- **Busca sem acento**: `normSearch(v)` (L33) normaliza NFD, remove diacríticos (`[\u0300-\u036f]`) e converte para lowercase. `productSearchHaystack(p)` (L34) indexa 9 campos (`nome`, `descricao`, `categoria_nome`, `subcategoria_nome`, `marca`, `sabor`, `tamanho`, `sku`, `codigo_barras`). Aplicada no catálogo e estoque do vendedor (`sellerFilterAll`, `sellerFilterSub`, `sellerFilter`, `sellerStockFilter`), busca de bairros da rota (`filterSellerRouteBairros`), busca de clientes do vendedor (`renderSellerClientsUI`), PDV (`pdvFilter`) e Loja Online (`lojaFilter`, `lojaFilterSub`).
- **Motor de preço por linha (`priceForLine(product, quantity = 1)` L29)**:
  1. Se `product?.preco_tabela != null && Number(quantity) >= Number(product?.quantidade_minima || 1)` -> retorna `Number(product.preco_tabela)` (preço diferenciado por quantidade mínima).
  2. Senão, se `product?.promocao_preco != null` -> retorna `Number(product.promocao_preco)`.
  3. Senão -> retorna `Number(product?.preco_aplicado ?? product?.preco_base ?? 0)`.

### 3.2 Role `seller` (`Vendedor Externo`)

- **Carteira Exclusiva & CRM (`seller()` L923, `renderSellerClientsUI()` L1039)**:
  - Filtra clientes para `x.vendedor_id === me.id` (excluindo `CLIENTE-BALCAO`).
  - **Aba `list` (`Cadastro & Carteira Geral`)**: cards `.client-card` com busca sem acento (`#sellerClientSearch`), filtro manual por bairro (`#sellerClientBairro`), filtro por recência de compra (`#sellerClientPeriodo`: `7`, `15`, `30`, `99` dias) e ações `📝 CRM`, `↻ Repetir`, `Perfil`, `✏️ Editar`, `Novo pedido ›`, `🗑️ Excluir`.
  - **Aba `crm` (`Saúde da Carteira`)**: 6 KPIs RFM, pílulas de filtro (`ALL`, `EM_RISCO`, `VIP`, `ATIVO`, `INATIVO`, `NOVO`), recência colorida, mix habitual e botão `📲 WhatsApp` (`openCrmWhatsApp`) com mensagem pré-montada citando os 2 principais produtos do cliente.
  - **Preservação de scroll e foco pós-pedido**: `captureSellerPortfolioState()` salva aba, filtros e `scrollY`; `focusLastOrderedSellerClient()` centraliza e aplica animação `.seller-client-highlight` no cliente do último pedido emitido.
- **Rotas Pessoais do Vendedor (`sellerMyRoutes()` L1301, `renderSellerRouteControlBarHtml()` L818)**:
  - Barra rápida na carteira (`#sellerRouteControlBar`) permite abrir o programador (`📅 Programar Rota`) ou ligar/desligar o filtro de rota (`toggleSellerRouteMode()` -> `PATCH /api/seller/personal-route/toggle`).
  - Selecionar um bairro manualmente em `#sellerClientBairro` desativa automaticamente o modo rota (`onSellerManualBairroChange()`).
  - Na tela `Minhas Rotas`, o vendedor escolhe o dia (`SELLER_ROUTE_DAYS` `0..6`) e marca múltiplos bairros (`.seller-route-bairro-chip`) pesquisáveis sem acento (`#sellerRouteBairroSearch`), gravando em `PUT /api/seller/personal-route` (somente filtro de carteira; não interfere nas rotas de entrega dos motoristas).
- **Catálogo Demonstrativo & Estoque (`sellerCatalog()` L1293, `sellerStock()` L2492)**:
  - Navegação hierárquica Categorias -> Subcategorias -> Produtos (com filtro por menor/maior preço), botão flutuante de retorno `initSellerScrollFloatingBack()` (`#sellerScrollBackBtn`, visível após 140px de scroll) e exportação PDF (`exportSellerCatalogPdf()`).
- **Novo Pedido, Carrinho Duplo, Rascunho e Geolocalização (`sellerNewOrder()` L2129, `submitSellerOrder()` L2393)**:
  - Busca `/api/products?cliente_id=...`, `/api/seller/stock` e `/api/categories` (com fallback offline).
  - Cards (`sellerRender` L2190) possuem stepper `- / +` (`stepSellerCardQty`, `sanitizeSellerCardQty`), botão de quantidade mínima promocional (`selectSellerMinQty`) e recálculo instantâneo de preço no card (`updateSellerCardPriceDisplay`).
  - Ao adicionar/alterar itens (`addSellerNewOrderItem`, `changeSellerNewOrderQty`, `removeSellerNewOrderItem`), recalcula `priceForLine(item, next)`, anima `.seller-product-added`, persiste rascunho em `localStorage` e IndexedDB (`saveSellerDraftCart` na chave `xv_seller_cart_<sellerId>_<clientId>`) e sincroniza dois carrinhos: seção na página (`.seller-cart-dashboard`) e modal tela cheia `#sellerFloatingCartModal` (`.seller-cart-fullscreen`) acessível pelo botão no cabeçalho ou FAB `.seller-cart-fab`.
  - Suporta desconto em `VALOR` (R$) ou `PERCENTUAL` (%) via `getSellerDiscountCalculations()`, observações e limpeza confirmada (`sellerClearCartAndDraft()`).
  - No envio (`submitSellerOrder()`): captura GPS via `getSellerOrderLocation()` (L2343 — prioriza `window.AndroidApp.getLastLocation()` validando `ageMs <= 45000`, `accuracy <= 150` e não `(0,0)`, com fallback `navigator.geolocation.getCurrentPosition` timeout 8s), envia `POST /api/orders` com `origem: 'VENDEDOR'`, `modalidade_entrega: 'ENTREGA'`, `origem_lat`/`origem_lng` e `Idempotency-Key: 'SELLER-' + crypto.randomUUID()`.

#### Ponte de Geolocalização do Vendedor no Lado JS (`public/role.js`)

1. **Pré-aquecimento não-bloqueante (`sellerNewOrder()` L2131):**
   - Na abertura da tela de novo pedido, `sellerNewOrder(clientOrId)` executa imediatamente `try { window.AndroidApp?.warmUpLocation?.(); } catch (_) { }`, disparando o aquecimento assíncrono do GPS nativo em paralelo à montagem do carrinho, sem bloquear a UI nem falhar em navegadores comuns sem a bridge Android.
2. **Leitura e validações da bridge Android (`getSellerOrderLocation()` L2343–2363):**
   - Verifica a existência de `window.AndroidApp?.getLastLocation`, invoca `window.AndroidApp.getLastLocation()` e converte string JSON via `JSON.parse(raw)` quando necessário (capturando erros em `console.warn('Native GPS fallback:', e)` para seguir ao fallback HTML5).
   - Só retorna `{ lat: parsed.lat, lng: parsed.lng }` quando todas as guardas abaixo são atendidas:
     - `parsed` presente, com `Number.isFinite(parsed.lat)` e `Number.isFinite(parsed.lng)`;
     - descarte de coordenada nula `(0, 0)` (`!(parsed.lat === 0 && parsed.lng === 0)`);
     - idade máxima `ageMs`: `parsed.ageMs == null || (Number.isFinite(parsed.ageMs) && parsed.ageMs >= 0 && parsed.ageMs <= 45000)` (limite de 45.000 ms);
     - precisão `accuracy`: `parsed.accuracy == null || (Number.isFinite(parsed.accuracy) && parsed.accuracy > 0 && parsed.accuracy <= 150)` (estritamente positiva e até 150 metros).
3. **Ausência de cache global persistente entre pedidos:**
   - `public/role.js` não declara nem lê variável global de cache de coordenadas (como `_currentSellerGeo`) e não persiste latitude/longitude em `localStorage` ou na store `kv` do IndexedDB entre pedidos. Cada execução de `submitSellerOrder()` inicia `let sellerGeo = { lat: null, lng: null }` localmente (L2450–2451) e chama `getSellerOrderLocation()` novamente (comportamento também verificado por teste estático em `tests/seller_order_geolocation.test.js` L113–120).
4. **Fallback HTML5 (`navigator.geolocation.getCurrentPosition`, L2365–2387):**
   - Acionado quando a bridge nativa não está disponível, retorna payload nulo/rejeitado pelas validações ou lança exceção.
   - Verifica `typeof navigator !== 'undefined' && navigator.geolocation` e envolve `navigator.geolocation.getCurrentPosition(resolve, reject, options)` em `Promise` com todas as opções literais: `enableHighAccuracy: true`, `timeout: 8000` e `maximumAge: 0`.
   - Valida o resultado `pos.coords`: `Number.isFinite(pos.coords.latitude)`, `Number.isFinite(pos.coords.longitude)`, descarte de `(0, 0)` (`!(pos.coords.latitude === 0 && pos.coords.longitude === 0)`) e filtro de precisão `(!Number.isFinite(pos.coords.accuracy) || pos.coords.accuracy <= 150)`.
   - Em falha ou recusa de permissão, registra `console.warn('GPS não obtido:', err.message)`.
5. **Comportamento Fail-Open e congelamento de `origem_lat`/`origem_lng` na fila offline (`role.js` L58–61, L73–88, L1542–1550, L2389, L2450–2467):**
   - **Fail-Open (`{ lat: null, lng: null }`):** se ambas as fontes falharem ou forem descartadas pelos critérios de qualidade, `getSellerOrderLocation()` retorna `{ lat: null, lng: null }` (L2389) e `submitSellerOrder()` envolve a chamada em `try { sellerGeo = await getSellerOrderLocation(); } catch (_) { }` (L2451), garantindo que o envio do pedido nunca seja bloqueado por indisponibilidade de GPS.
   - **Congelamento no payload da fila offline:** `submitSellerOrder()` grava `origem_lat: sellerGeo?.lat ?? null` e `origem_lng: sellerGeo?.lng ?? null` diretamente no objeto serializado por `JSON.stringify` no `body` passado a `api('/api/orders', { method: 'POST', body, headers: { 'Idempotency-Key': 'SELLER-' + crypto.randomUUID() }, offlineMeta })` (L2452–2467). Quando ocorre queda de rede, `api()` chama `queueOffline(path, fetchOpt, offlineMeta)` (L59, L73–88), armazenando `fetchOpt.body` já serializado na store `queue` do IndexedDB (`xv-offline-v1-<userId>`). Na sincronização posterior (`syncOfflineQueue()`), o `body` congelado é enviado intacto sem nova coleta de GPS; inclusive, em edição in-place de pedido `OFF-*` via `sellerEditOrder()` (L1542–1550), `nextBody` copia os campos pré-existentes de `latestBody` (preservando `origem_lat` e `origem_lng` originais).

- **Pedidos, Edição e Cancelamento (`sellerOrders()` L2520, `sellerEditOrder()` L1452, `sellerCancelOrder()` L1966)**:
  - Lista combinada de pedidos do servidor + pendentes/erros da fila offline (`OFF-*`) + edições pendentes; permite editar pedidos `PENDENTE` (online ou offline), visualizar PDF ou cancelar/excluir estornando reservas.

### 3.3 Role `cashier` (`Frente de Loja / PDV`)

- **Carga Inicial (`pdv()` L2612)**: busca `/api/clients`, `/api/products?cliente_id=CLIENTE-BALCAO` e `/api/stock` (com fallback para `kv` `pdvClients`, `pdvProducts`, `pdvStock`).
- **Busca Textual & Leitor Óptico Contínuo**:
  - `#pdvSearch` (`pdvFilter`) filtra produtos sem acento via `productSearchHaystack`.
  - `togglePdvBarcode()` (L2639) ativa modo contínuo no `#pdvBarcodeInput`, auxiliado por listener global `keydown` (`_pdvBarcodeGlobalListener`) que devolve o foco ao campo de bipagem sempre que nenhum outro input estiver focado. `pdvReadBarcode(code)` consulta `GET /api/pdv/barcode?code=...&cliente_id=...`, valida esgotado e estoque disponível, e soma `#pdvBarcodeQty` ao carrinho.
- **Cliente & Recálculo de Preços em Tempo Real**:
  - Autocomplete `#pdvClientSearch` (`pdvClientInput`, `pdvClientFocus`, `pdvResetClient` voltando para `CLIENTE-BALCAO`).
  - `pdvSelectClient(id)` (L2604) consulta `/api/products?cliente_id=...`, mescla os novos preços preservando os saldos de estoque locais e chama `pdvCartRender()`.
  - `updatePdvCardPriceDisplay(id)` e `pdvCartRender()` aplicam `priceForLine(p, q)` a cada mudança de quantidade, exibindo botões de atalho `pdvSelectMinQty` e `pdvSetCartQty` quando há preço de tabela por quantidade mínima.
- **Checkout, Troco e Cupom (`submitPDV()` L2653)**:
  - Valida endereço cadastrado se modalidade for `ENTREGA`.
  - Formas de pagamento (`pdvPaymentUI` L2635): `DINHEIRO` (com cálculo de troco `pdvChange()`), `DEBITO`, `CREDITO` (`A_VISTA` ou `PARCELADO` 2x–12x via `pdvCreditUI`), `PIX`, além do botão `Pagamento: Não recebido/Recebido` (`togglePdvReceived`).
  - Limpa carrinho/formulário otimisticamente, subtrai saldo em memória, emite `orders_changed`/`stock_changed`, envia `POST /api/orders` (`origem: 'BALCAO'`, `Idempotency-Key: 'PDV-' + crypto.randomUUID()`), salva `xv_pdv_last_order` para reimpressão (`pdvReprintLast()`) e abre cupom PDF (`pdvPrintOrder()`).

### 3.4 Role `driver` (`Motorista`)

- **Fila de Entregas (`driver()` L3204)**:
  - Carrega `/api/logistics/routes` e `/api/orders` (com fallback offline `driverRoutes` e `driverOrders`).
  - Filtra rotas não concluídas (`status !== 'CONCLUIDA'`), percorre `sequencia_json` mantendo paradas cujo pedido não esteja `CONCLUIDO`, e renderiza cards `.route-card` numerados na ordem calculada pela Torre.
- **Ações na Parada**:
  - **Contato (`.route-contact`)**: botões `💬 WhatsApp` (com mensagem pré-preenchida com nome e número do pedido) e `📞 Ligar` (se telefone tiver >= 10 dígitos), ou badge `Sem telefone cadastrado`.
  - **Operação 2x2 (`.route-actions`)**:
    1. `⌖ Maps`: abre busca de endereço no Google Maps em nova aba.
    2. `📷 Canhoto`: input file `accept="image/png,image/jpeg" capture="environment"` -> `uploadProof(id, input)` (L3222, limite 8 MB) -> `POST /api/logistics/orders/:id/proof` com `data_url`.
    3. `✕ Não concluída`: `openFailStopModal(id, numero, clienteNome)` (L3252) oferece 6 motivos pré-definidos (`Cliente não se encontra no local`, `Cliente se recusou a receber o pedido`, `Pedido incorreto / Divergência de itens`, `Problemas mecânicos com o veículo`, `Imprevisto com a equipe de entrega`, `Outros motivos`) + observações -> `submitFailStop()` envia `POST /api/logistics/orders/:id/fail`, remove o card com animação e emite `orders_changed`, `routes_changed`, `returns_changed`.
    4. `✓ Concluído`: `completeDriver(id)` (L3223) remove o card otimisticamente, atualiza contador da fila e envia `POST /api/logistics/orders/:id/complete`.
- **Rotas Concluídas (`driverCompletedRoutes()` L3219)**: consulta `/api/logistics/completed-routes`, agrupando entregas finalizadas por data (`.driver-history-day`).

### 3.5 Role `web_client` (`Loja Online` + Modo Visitante `v1.8.37`)

- **Modo Visitante & Vitrine Aberta (`isStoreVisitor()`, `loja()`, L608–677, L3114–3173)**:
  - `isStoreVisitor()` retorna `true` quando `!token || !me || String(me.role || '').toLowerCase().trim() !== 'web_client'`.
  - **Carregamento em Modo Visitante (`loja({ guest: true })`):** busca em paralelo `GET /api/store/catalog` (catálogo público sanitizado com tabela ativa da Loja Online aplicada no servidor) e `GET /api/store-config`, sem iniciar `Realtime.init` (e `roleRealtimeRefresh` retorna imediatamente na L543 quando `isStoreVisitor()`).
  - Restaura o carrinho visitante de `sessionStorage` (`restoreVisitorCartFromStorage()` chave `'xv_store_visitor_cart'`, L623–638), remove itens inativos ou com `esgotado === 1` e regrava `sessionStorage` via `saveVisitorCartToStorage()` (L617–622, acionado também em `updateCartCount()` L3734 e antes do gate em `submitLoja()` L4142).
  - Renderiza no cabeçalho a barra `.store-visitor-auth-bar` com badge `.store-visitor-badge` (`Visitante`), botão `Entrar` (`.store-visitor-login-btn` -> `openStoreAuthScreen('login')`) e botão `Cadastre-se` (`.store-visitor-register-btn` -> `openStoreAuthScreen('register')`).
- **Catálogo, Preços e Filtros (`loja()`, `lojaCatalogo()`)**:
  - Quando autenticado (`web_client`), carrega cliente logado (`/api/clients`), produtos (reprecificados por `/api/products?cliente_id=`), `store-config` (incluindo `delivery_rules`, `pickup` e `holidays_upcoming` via `storeApplyConfigResponse`) e categorias (`/api/categories`), removendo do `window.lojaCart` itens inativos.
  - Exibe banner hero white-label (`storeHeroHtml()`), aviso de pedido mínimo (`.min-order-banner` se `store.min_order_value > 0`), navegação por categorias (`lojaSubcategorias`) e subcategorias (`lojaProdutosSub`), busca sem acento e filtro de preço mínimo/máximo (`lojaFilter`, `lojaFilterSub`).
  - Cards (`lojaRender`) recalculam o preço unitário ao digitar quantidade (`updateLojaCardPriceDisplay`) e oferecem botão de quantidade mínima de tabela (`lojaSelectMinQty`).
- **Demais Seções & SSE (`roleRealtimeRefresh` L542–578)**:
  - `lojaPedidos()` (L3617+) e `lojaPerfil()` (L3693+): no Modo Visitante, registram `window._storePendingIntent` (`{ type: 'view_orders' }` ou `{ type: 'view_profile' }`) e redirecionam para `openStoreAuthScreen('login', ...)` sem disparar chamadas autenticadas. Quando logado, `lojaPedidos()` + `storeViewOrder()` exibem histórico com destaque para `RETIRADA` (`.store-badge-pickup` e `pickupMeta.hours_text`), extração da previsão real e botão `↻ Repetir pedido` (`storeRepeatOrder()` — consulta `/api/store/availability`); `lojaPerfil()` atualiza telefone, endereço e bairro oficial (`PUT /api/store/profile`).
  - `lojaSobreNos()`: cards institucionais (`store.about_cards` ou `defaultAboutCards`) com `openLightboxImage()`.
  - `lojaFaleConosco()`: em celulares (`isLojaCellularDevice()`), aciona `tel:` direto; em desktops, abre `openLojaContactModal()` com cópia rápida de telefone/WhatsApp, link `wa.me` e horários.
  - **Estabilidade SSE (`settings_changed`):** ao receber `settings_changed` (apenas autenticado), recarrega `GET /api/store-config`, aplica novas regras via `storeApplyConfigResponse(sc)`, atualiza o hero/banner na vitrine e re-renderiza `#cartDrawer` se estiver aberto.
- **Carrinho, Seletor de Bairro do Visitante, `ENTREGA` vs `RETIRADA`, Previsão Real & Gate de Autenticação (`openCart()`, `modalStoreCart()`, `submitLoja()`)**:
  - Drawer `.cart-drawer` com controles `+/-`, atalho de quantidade mínima (`setLojaCartQty`), alerta de pedido mínimo abaixo de `store.min_order_value`, seletor `.store-delivery-mode-grid` (`Entrega no meu endereço` vs `Retirar na loja física` quando `pickup.enabled === true`, controlado por `storeSetDeliveryMode`) e seleção de forma de pagamento (`DINHEIRO`, `DEBITO`, `CREDITO` à vista ou 2x–12x, `PIX`).
  - **Bloco de Bairro & Previsão no Modo Visitante (`storeBuildCartModeDetailsHtml` L3825–3850, `onVisitorCartBairroChange` L3871–3896):** no modo `ENTREGA` para visitante, exibe `.store-visitor-bairro-box` com `<select id="visitorCartBairroSelect">` populado por `loadCityBairrosForRole()`, persiste o bairro escolhido em `sessionStorage` (`'xv_store_visitor_bairro'` via `getVisitorSelectedBairro()` / `setVisitorSelectedBairro()`) e consulta `GET /api/delivery/forecast?bairro=...` via `fetchStoreDeliveryForecast()` (com `AbortController`), renderizando a previsão no `#visitorCartForecastSlot`. No cliente autenticado, consulta `fetchStoreProfile()` e o bairro cadastrado. No modo `RETIRADA`, exibe `hours_text`, `address_note` e alertas de feriados futuros (`holidays_upcoming`).
  - **Gate de autenticação e retomada pós-login/cadastro (`submitLoja()` L4117–4160, `reconcileVisitorCartAfterAuth()` L3175–3251, `completeStorePostAuth()` L3253–3331):**
    1. Valida carrinho não vazio e `total >= minVal`; se abaixo, exibe `showMinOrderToast(minVal)` (`.min-order-card-toast`) e bloqueia envio.
    2. Valida forma de pagamento selecionada.
    3. Se `isStoreVisitor()`: salva carrinho/bairro em `sessionStorage`, grava `window._storePendingIntent = { type: 'checkout', deliveryMode: mode, bairro: selectedVisitorBairro, paymentMethod: forma, cardModality, installments, trocoFor }`, fecha o drawer e abre `openStoreAuthScreen('register', 'Crie sua conta ou faça login para concluir seu pedido.')` (com botão `← Voltar para a Loja` que limpa a intenção e retorna a `loja({ guest: true })`). Na aba `Cadastre-se`, `storeRegister()` pré-seleciona o bairro salvo em `window._storePendingIntent?.bairro || getVisitorSelectedBairro()`.
    4. Após login (`doLogin`) ou cadastro (`storeRegister`), `completeStorePostAuth()` ativa `ensureStoreRealtimeInit()`, carrega `await loja({ skipRemovedAlert: true })`, executa `reconcileVisitorCartAfterAuth(preAuthCart, preAuthPriceMap)` consultando `GET /api/store/availability?ids=...` para remover itens esgotados, limitar quantidades ao estoque disponível e sinalizar alterações de preço pela tabela comercial do cliente (gerando `#storePostAuthNotice` / `window._storePostAuthCartNoticeHtml`), remove `xv_store_visitor_cart` e `xv_store_visitor_bairro` do `sessionStorage`, e executa a intenção pendente (`lojaPedidos()`, `lojaPerfil()`, ou restaura modalidade/pagamento, abre o carrinho e aciona `submitLoja()` se o carrinho continuar válido, acima do mínimo e sem desativação de retirada).
    5. Quando autenticado em `submitLoja()`: abre modal `#confirmDeliveryForecastModal` exibindo endereço/bairro e previsão real (para `ENTREGA`) ou horários de balcão e feriados (para `RETIRADA`); ao confirmar, envia `POST /api/orders` (`origem: 'WEB'`, `modalidade_entrega: mode`, `expected_previsao_data`, `Idempotency-Key: WEB-...`), tratando `forecast_changed` e HTTP `400` `code === 'PICKUP_DISABLED'`.

---

## 4. Motor Offline-First & Service Worker (`public/role.js` + `public/app.js` + `public/sw.js`)

### 4.1 Estrutura Completa do IndexedDB

#### A) Banco Principal de Campo & PDV (`public/role.js` L66–72)
- **Nome do banco:** `'xv-offline-v1-' + encodeURIComponent(me?.id || 'anonymous')` (versão `1`) — cada usuário autenticado possui banco isolado.
- **Object Store 1 — `'kv'` (key-value sem `keyPath`)**:

| Chave `kv` | Conteúdo Armazenado | Origem / Uso |
|---|---|---|
| `sellerOfflineBundle` | Pacote consolidado de `/api/seller/offline-bundle` (`products`, `categories`, `price_tables`, `client_price_tables`, `mass_price_table_id`, `pending_order_details`, `generated_at`) | Pré-carga para catálogo, preços por cliente e edição de pendentes offline |
| `sellerClients` | Array de clientes da carteira (`/api/clients`) | Listagem offline da carteira do vendedor |
| `sellerCrm` | Objeto CRM (`{ summary, items }`) de `/api/crm/dashboard` | Aba CRM offline do vendedor |
| `sellerPersonalRoute` | Objeto de rota pessoal ativa/pausada do vendedor | Filtro de rota offline na carteira e tela `Minhas Rotas` |
| `sellerCityBairros` | Lista de bairros do município para `sellerMyRoutes()` | Programação de rota offline do vendedor |
| `cityBairros` | Lista de bairros retornada por `/api/city-bairros` | Formulários de cadastro/perfil (`loadCityBairrosForRole()`) |
| `sellerProducts_<clientId>` | Lista de produtos já precificada para `<clientId>` | Fallback específico de preços por cliente |
| `sellerProducts` | Última lista de produtos carregada pelo vendedor | Fallback genérico de produtos do vendedor |
| `sellerStock` | Saldos de estoque de `/api/seller/stock` | Composição de disponibilidade offline no pedido |
| `sellerCategories` | Objeto `{ categorias, subcategorias }` | Navegação por categorias/subcategorias offline |
| `sellerCatalogProducts` | Produtos do catálogo demonstrativo (`sellerCatalog`) | Exibição offline do catálogo demonstrativo |
| `sellerCatalogStock` | Estoque do catálogo demonstrativo | Fallback de estoque no catálogo demonstrativo |
| `sellerOrders` | Objeto `{ items }` de `/api/orders` | Listagem offline de pedidos sincronizados e atualização local após edição/cancelamento |
| `sellerOrderDetail_<orderId>` | Objeto `{ order, items }` de `/api/orders/:id/detail` ou pré-populado após criação/sync | Abertura e edição offline de pedidos `PENDENTE` |
| `xv_seller_cart_<sellerId>_<clientId>` | Rascunho do carrinho (`clientId`, `items`, `discountVal`, `discountType`, `obs`, `updatedAt`) | Persistência dupla (`localStorage` + `kv`) via `saveSellerDraftCart` |
| `pdvClients` | Array de clientes do PDV | Autocomplete offline de clientes no PDV |
| `pdvProducts` | Array de produtos do PDV | Busca e precificação offline no PDV |
| `pdvStock` | Array de estoque do PDV | Composição de saldo disponível offline no PDV |
| `driverRoutes` | Array de rotas de `/api/logistics/routes` | Fila do dia offline do motorista |
| `driverOrders` | Array de pedidos de `/api/orders` | Detalhes de parada offline do motorista |

- **Object Store 2 — `'queue'` (`{ keyPath: 'id' }`)**:
  - Schema de cada registro enfileirado por `queueOffline(path, fetchOpt, offlineMeta)` (L73–89):
    - `id`: UUID gerado por `crypto.randomUUID()` (com polyfill em L24 para contextos HTTP LAN sem `crypto.randomUUID` nativo).
    - `path`: endpoint relativo (ex.: `/api/orders`, `/api/orders/:id`, `/api/orders/:id/cancel`, `/api/clients`, `/api/seller/personal-route`, `/api/logistics/orders/:id/complete`, etc.).
    - `method`: verbo HTTP (`POST`, `PUT`, `PATCH`, `DELETE`).
    - `body`: string JSON do payload.
    - `headers`: objeto de cabeçalhos (incluindo `Idempotency-Key`).
    - `meta`: metadados visuais (`offlineMeta`: `cliente_id`, `cliente_nome`, `numero_provisorio`, `itens_detalhados`, `desconto_tipo`, `desconto_valor`, `modalidade_entrega`, `observacoes`, `total_estimado`).
    - `sync_status`: `'PENDING'` | `'ERROR'`.
    - `sync_error`: string de erro ou `null`.
    - `http_status`: código HTTP em falhas `4xx` (ou `null`).
    - `attempts`: contador numérico de tentativas com erro.
    - `created_at`: timestamp ISO de criação.

#### B) Banco Auxiliar da Torre de Controle (`public/app.js` L40–120)
- **Nome do banco:** `'xv-offline-admin-v1'` (versão `1`).
- **Object Stores:** `'kv'` (armazena respostas `GET` cacheadas por `path`, com espelho em `localStorage` `xv_cache_<me.id>_<path>` para payloads `< 20.480` caracteres) e `'outbox'` (`{ keyPath: 'id' }`, fila de mutações offline da Torre sincronizada por `syncAdminOutbox()` usando `Idempotency-Key: 'OFF-ADMIN-' + item.id`).

### 4.2 Ciclo de Pré-Carga (`offline-bundle`)

1. **Gatilhos**: `refreshSellerOfflineBundle(silent = true)` (L241–264) é disparado automaticamente em `seller()` (L1026), no botão `↻ Atualizar` (`sellerRefreshHome` L1957) e em segundo plano via SSE ao receber `products_changed` ou `prices_changed` (L431).
2. **Deduplicação**: compartilha `_sellerOfflineBundlePromise` para evitar múltiplas requisições paralelas.
3. **Armazenamento e Feedback**: consome `GET /api/seller/offline-bundle`, grava em `kv['sellerOfflineBundle']` e atualiza o badge `#sellerOfflineStatusBadge` (`📦 Offline pronto · HH:mm` no fuso `America/Sao_Paulo`).
4. **Resolução Offline de Preços (`getOfflineProductsForClient(clientId)` L265–304)**:
   - Consulta `bundle.client_price_tables[clientId] || bundle.mass_price_table_id` para localizar `bundle.price_tables[tableId]`.
   - Para cada produto do bundle, calcula `preco_aplicado = promocao ?? preco_base`; se houver entrada na tabela do cliente, anexa `preco_tabela`, `quantidade_minima`, `tabela_preco_nome`/`tabela_nome` e sobrescreve `preco_aplicado` quando `quantidade_minima <= 1`.
   - Se `sellerOfflineBundle` não existir, utiliza fallback encadeado `sellerProducts_<clientId>` -> `sellerProducts` -> `sellerCatalogProducts` cruzado com `sellerStock`/`sellerCatalogStock`.

### 4.3 Criação, Visualização, Edição In-Place e Cancelamento Offline

- **Interceptação em `api(path, opt)` (`role.js` L35–64)**:
  - Bloqueia offline explícito para `/api/auth/` e `/api/setup/`.
  - Para qualquer método `!== 'GET'` que falhe por `!navigator.onLine`, `TypeError` ou erro de rede (`Failed to fetch` / `NetworkError` / `fetch`), chama `queueOffline(path, fetchOpt, offlineMeta)` e retorna `{ offline: true, queued_id: q.id }`.
- **Criação Offline**:
  - Vendedor (`submitSellerOrder`) e PDV (`submitPDV`) enviam `POST /api/orders` com `Idempotency-Key` único (`SELLER-<uuid>` / `PDV-<uuid>`). No vendedor, `offlineMeta` guarda o resumo completo do pedido e o número provisório `OFF-XXXXXX`.
- **Visualização Unificada (`sellerOrders()` L2520–2601)**:
  - Lê `kv['sellerOrders']` + `offlineQueueGetAll()` e aplica 3 projeções locais antes de renderizar:
    1. `POST /api/orders` na fila -> exibido no topo como card `.offline-order-card` com status `⏳ Pendente · Offline (aguardando envio)` ou `⚠️ Erro ao sincronizar` + `.offline-sync-error-box` e total marcado como `(estimado)`.
    2. `PUT /api/orders/:id` na fila -> sobrescreve `total`, `observacoes` e marca `_hasPendingEdit: true` (`⏳ Edição offline pendente`).
    3. `POST /api/orders/:id/cancel` na fila -> oculta o pedido da listagem imediatamente (`pendingCancels`).
- **Edição In-Place Offline (`sellerEditOrder()` L1452–1770)**:
  - **Pedido ainda na fila (`id` começa com `'OFF-'`)**:
    - Define `window._editingOfflineQueueId = queueId` para impedir que `syncOfflineQueue()` envie o item durante a edição.
    - Verifica `window._syncedOfflineOrderMap.get(queueId)` caso o item tenha terminado de sincronizar antes da abertura; se sim, redireciona para edição do ID real.
    - Ao submeter `#sellerOrderEditForm`, lê novamente `offlineQueueGet(queueId)`, recalcula `itens_detalhados` e `total_estimado` com `priceForLine`, renova `Idempotency-Key` se `sync_status === 'ERROR'` ou `attempts > 0`, reseta `sync_status: 'PENDING'` / `sync_error: null` / `http_status: null` e grava in-place com `offlineQueuePut`.
  - **Pedido já sincronizado (`PENDENTE` no servidor)**:
    - Busca detalhe em `/api/orders/:id/detail` (atualizando `kv['sellerOrderDetail_' + id]`); offline, lê de `kv['sellerOrderDetail_' + id]` ou `bundle.pending_order_details[id]`.
    - Se já existir um `PUT /api/orders/:id` na fila (`existingPut`), atualiza esse registro in-place em vez de empilhar múltiplos `PUT`s, além de atualizar os caches locais `sellerOrderDetail_<id>` e `sellerOrders`.
- **Cancelamento / Exclusão Offline (`sellerCancelOrder()` L1966–2028)**:
  - Para `OFF-*`: exclui diretamente via `offlineQueueDelete(queueId)`.
  - Para pedido sincronizado: remove eventuais `PUT` pendentes na fila para o mesmo pedido, envia/enfileira `POST /api/orders/:id/cancel` e remove o pedido do cache `kv['sellerOrders']`.

### 4.4 Trava Mutex, Tratamento de Erros 4xx/401, `Idempotency-Key` e Gatilhos de Sincronização

- **Trava Mutex (`syncOfflineQueue()` L94–216)**:
  - Controlada pelas flags `_isSyncingQueue` e `_resyncQueued`. Se chamada enquanto uma sincronização já está em andamento, define `_resyncQueued = true` e retorna imediatamente. Ao finalizar a passada, se `_resyncQueued && navigator.onLine && pass < 2`, executa uma nova passada antes de liberar `_isSyncingQueue = false`.
- **Ordenação, Lock de Edição e `Idempotency-Key`**:
  - Ordena os itens por `created_at` ascendente; ignora item se `item.id === window._editingOfflineQueueId` ou `item.sync_status === 'ERROR'`.
  - Envia header `Idempotency-Key`: `item.headers?.['Idempotency-Key'] || item.headers?.['idempotency-key'] || ('OFF-' + item.id)`.
- **Política de Respostas HTTP**:
  - **Rede caída / `>= 500` / `429` (rate limit)**: define `aborted = true` e interrompe a fila preservando os itens pendentes.
  - **`401` / `403`**: define `aborted = true`, interrompe a fila e exibe `Sessão expirada. Faça login novamente para enviar seus pedidos pendentes.`.
  - **`400..499` (demais 4xx)**: extrai mensagem de erro do JSON, atualiza o item na store `queue` com `sync_status: 'ERROR'`, `sync_error`, `http_status` e `attempts + 1`, marca `hadError = true` e **continua** sincronizando os demais itens da fila. Na UI (`sellerOrders`), o vendedor pode corrigir via `Editar e reenviar` ou acionar `retryOfflineOrderSync(queueId)` (L2495), que gera novo `Idempotency-Key` (`SELLER-<uuid>`) e volta `sync_status` para `'PENDING'`.
  - **`2xx` (`r.ok`)**: para `POST /api/orders`, registra `window._syncedOfflineOrderMap.set(item.id, data.item.id)` e pré-popula `kv['sellerOrderDetail_' + data.item.id]`; em seguida deleta o item com `offlineQueueDelete(item.id)`.
- **Gatilhos de Sincronização (`role.js`)**:
  1. `setTimeout(syncOfflineQueue, 1200)` no boot do script (L334).
  2. Listener `window.addEventListener('online', () => handleRoleNetworkChange(true))` com debounce de `300ms` (L313–333), ocultando `#offlineIndicator`/`#roleOfflineIndicator`, rodando `syncOfflineQueue()` e disparando `roleRealtimeRefresh`.
  3. Botão manual `↻ Atualizar` no vendedor (`sellerRefreshHome()` L1952).
  4. Imediatamente após salvar edição de pedido `OFF-*` (L1596) ou clicar em `Tentar reenviar` (`retryOfflineOrderSync` L2511) quando `navigator.onLine` for verdadeiro.

### 4.5 Logout e Isolamento de Cache

- `logout()` (`app.js` L563, `role.js` L591) remove `xv_token` e `xv_user` do `localStorage`, zera `token = null; me = null` e retorna à tela de login.
- O isolamento multi-usuário no mesmo dispositivo é garantido pelo particionamento do banco IndexedDB pelo ID do usuário (`'xv-offline-v1-' + encodeURIComponent(me?.id || 'anonymous')`) e dos rascunhos de carrinho por vendedor+cliente (`'xv_seller_cart_' + sellerId + '_' + clientId`), preservando filas pendentes de um operador caso outro faça login no mesmo aparelho.

### 4.6 Estratégia de Cache do Service Worker (`public/sw.js`)

- **Identificador de Cache em Disco:** `const CACHE = 'xv-shell-v1-8-36'` *(referência não incrementada para `v1-8-37` em `public/sw.js` no estado atual em disco)*.
- **Arquivos em Precache (`SHELL`, L2–19 — 16 URLs):** `/`, `/admin.html`, `/vendedor.html`, `/pdv.html`, `/loja.html`, `/motorista.html`, `/styles.css`, `/styles.css?v=1.8.36`, `/app.js`, `/app.js?v=1.8.36`, `/role.js`, `/role.js?v=1.8.36`, `/assets/institucional/01_Logo_Xiquim_Vargas_HD.png`, `/assets/brand/logo-online.jpg`, `/assets/brand/logo-pdv.jpg`, `/assets/brand/logo-admin.jpg`.
- **Ciclo `install` (L21–28)**: abre `CACHE`, executa `cache.addAll(SHELL.map(url => new Request(url, { cache: 'reload' })))` (forçando revalidação na rede durante a instalação) e chama `self.skipWaiting()`.
- **Ciclo `activate` (L30–36)**: remove todos os caches antigos cujo nome comece com `'xv-shell-'` e seja `!== CACHE`, e assume controle imediato das abas via `self.clients.claim()`.
- **Estratégia `fetch` (L38–65)**:
  - Ignora métodos diferentes de `GET`.
  - **Bypass total**: requisições na mesma origem para `/api/*` e `/media/*` retornam sem interceptação (cache de dados e mídia é gerido pela aplicação/IndexedDB).
  - **Network-First com Cache Fallback**: tenta `fetch(event.request)`; se `response.ok` na mesma origem, grava uma cópia em `CACHE`. Se a rede falhar, busca `caches.match(event.request)`; para navegações (`event.request.mode === 'navigate'`) sem correspondência exata, recorre a `caches.match(url.pathname) || caches.match('/admin.html')`, ou retorna `Response.error()`.

---

## 5. Design System & White Label (`public/styles.css` + Temas)

### 5.1 Variáveis CSS (`:root`)

`public/styles.css` possui 4 blocos `:root` em cascata que evoluem do tema escuro inicial para o tema institucional claro/contrastado da marca:

1. **Tokens Base (L3–26)**:
   - Cores da marca e superfícies: `--xv-orange: #FD5E02`, `--xv-orange-2: #ff7a1a`, `--xv-navy: #021D60`, `--xv-navy-2: #082b78`, `--xv-ink: #07111f`, `--xv-dark: #0a1019`, `--xv-panel: #0e1724`, `--xv-panel-2: #121e2e`, `--xv-white: #fff`, `--xv-off: #f7f9fc`, `--xv-line: #dfe5ed`, `--xv-line-dark: #233145`, `--xv-text: #172033`, `--xv-muted: #64748b`, `--xv-muted-dark: #9aa8bb`.
   - Semânticas e geometria: `--green: #22c55e`, `--amber: #f59e0b`, `--red: #ef4444`, `--blue: #3b82f6`, `--purple: #8b5cf6`, `--radius: 14px`, `--shadow: 0 8px 30px rgba(2, 29, 96, .08)`.
2. **Tokens de Foco e Borda (L1560–1566)**:
   - `--xv-orange: #fd5e02`, `--xv-navy: #021d60`, `--focus: rgba(253, 94, 2, .28)`, `--muted: #91a1b4`, `--border: #24344b`.
3. **XQV Brand System (L1815–1830)**:
   - `--xv-brand-navy: #061a4f`, `--xv-brand-blue: #092f7d`, `--xv-brand-blue-2: #0b3d91`, `--xv-brand-orange: #f45a08`, `--xv-brand-orange-2: #ff7414`, `--xv-brand-cyan: #27a8df`, `--xv-brand-cream: #f7f9fc`, `--xv-brand-surface: #ffffff`, `--xv-brand-ink: #14244a`, `--xv-brand-muted: #66738a`, `--xv-brand-line: #dfe6ef`, `--xv-brand-shadow: 0 12px 32px rgba(6, 26, 79, .10)`, `--xv-brand-shadow-lg: 0 20px 50px rgba(6, 26, 79, .15)`, `--xv-brand-radius: 16px`.
4. **Override Global de Contraste Preto (L6083–6091)**:
   - Sobrescreve com `!important` todas as variáveis de texto e texto secundário para `#000000`: `--xv-muted`, `--xv-muted-dark`, `--xv-brand-muted`, `--muted`, `--text-muted`, `--xv-brand-ink`, `--xv-text`.

### 5.2 Presets, Branding e White Label

- **Tipografia Global & Exceção de Impressão**:
  - Família principal `'Inter'` com `font-feature-settings: "cv02", "cv03", "cv04", "cv11", "calt"` (L7034).
  - Regra global de negrito destacado (L1858–1937): elementos textuais em `700`, títulos/botões/valores em `850` e totais `.amount`/`.pdv-final` em `900`.
  - Regra global de legibilidade mínima (L4328–4338): `body, body * { font-size: max(16px, 1em) !important }` e `16px` nos controles de formulário.
  - `@media print` (L5797–5838): isenta documentos e impressões do negrito global (`font-weight: normal !important`, preservando `bold` apenas em headings, `th`, `strong`, `b`, `.amount`, `.price`, `.num`).
- **Temas por Interface**:
  - **Torre de Controle**: `.sidebar` em gradiente navy (`#061a4f` -> `#071f5d` -> `#06163f`) com `.main` em fundo claro `#f2f5f9` e cards `.kpi` com borda esquerda laranja de 4px.
  - **Login**: `.login` com gradiente radial laranja/ciano sobre navy escuro + `.loginbox` translúcido (`backdrop-filter: blur(12px)`).
  - **PDV**: `.pdv-top` em gradiente navy `#061a4f`/`#071f5d` contrastado com área de venda branca (`#ffffff`/`#f8fafc`, override em L2861–3322).
  - **Motorista & Vendedor**: cabeçalho `.mobile-header` em gradiente navy arredondado (`border-radius: 0 0 24px 24px`), subtítulo `.mobile-user` em `#FD5E02`, fundo `#f4f6fb`/`#f7f9fc`.
- **White Label Configurável da Loja Online (`storeSettings` + `store-config`)**:
  - **Tipografia dinâmica da capa**: 7 presets pré-carregados (`Inter`, `Montserrat`, `Poppins`, `Roboto`, `Outfit`, `Playfair Display`, `Oswald`) via `store.card_font`.
  - **Escala e Alinhamento**: sliders `store.title_size` (`24px–52px`, padrão `38px`) e `store.subtitle_size` (`14px–26px`, padrão `18px`), e alinhamento flexbox `store.text_pos_v` (`flex-start`, `center`, `flex-end`) e `store.text_pos_h` (`flex-start`, `center`, `flex-end`), com prévia ao vivo em `.store-cover-preview`.
  - **Identidade & Conteúdo**: `store.cover` (banner `1280x480` via `/api/store-cover`), `store.title`, `store.subtitle`, `store.hero`, `store.about_subtitle`, `store.footer`, `store.min_order_value`, `store.phone`, `store.whatsapp`, `store.contact_info` e array JSON `store.about_cards` (com fallback `defaultInstitutionalCards`/`defaultAboutCards` apontando para os ativos de `public/assets/institucional/`).
  - **Ativos de Marca**: `public/assets/brand/` (`logo-admin.jpg`, `logo-online.jpg`, `logo-pdv.jpg`, `logo-xiquim-vargas.png`, `logo-xiquim-vargas-dark.png`, `logo-xiquim-vargas-transparent.png`, `logo-xiquim-vargas-original.jpg`) e `public/assets/institucional/` (`01_Logo_Xiquim_Vargas_HD.png`, `02_Horarios_de_Atendimento_HD.png`, `03_Nossa_Localizacao_Fachada_HD.png`, `04_Rotas_de_Entrega_Dias_HD.png`).

### 5.3 Breakpoints Responsivos

| Media Query | Linhas | Adaptações Principais |
|---|---|---|
| `@media (max-width: 1000px)` | L1266 | `.pdv-layout` passa para 1 coluna; `.kanban` e `.category-strip` passam para 2 colunas. |
| `@media (max-width: 900px)` | L6173, L6240, L6598 | `.kanban-orders` 2 colunas; `.modalidade-grid` 1 coluna; **PDV Mobile & Tablet Engine** (`.pdv-top` flex-wrap com `env(safe-area-inset-top)`, `.pdv-layout` empilhado, `.pdv-order-list` max-height 280px, `.pdv-row` em card vertical, `.pdv-final` com margem inferior `env(safe-area-inset-bottom)`). |
| `@media (max-width: 800px)` | L1285, L1536, L1759, L2733, L3802, L5234, L9058 | `.sidebar` torna-se estática; alternância master-detail no mobile (`.app:not(.view-open) .main { display: none }`, `.app.view-open .sidebar { display: none }`, exibe `.mobile-back-btn`); `.topbar` sticky; `.nav` e `.product-grid` em 2 colunas; `.kanban` e `.form` em 1 coluna; `.store-header` reduz logo para 64px e compacta `.store-visitor-auth-bar`. |
| `@media (max-width: 768px)` | L5098, L5285 | `.pdv-row` com botões de quantidade de 44px para toque; `.product-thumb` reduz altura de `240px` para `210px`. |
| `@media (max-width: 700px)` | L4202, L4317, L4562, L4778 | `.orders-filters` e `.seller-cart-line` empilhados; `.store-cover-hero` reduz `min-height` de `260px` para `190px` (e `padding` para `22px 20px`); `.seller-discount-row` vira 2 colunas. |
| `@media (max-width: 600px)` | L6179 | `.kanban-orders` em 1 coluna. |
| `@media (max-width: 520px)` | L1392, L3370, L3835, L4066, L5168, L7280, L9075 | `.product-grid` e `.sellers-section-grid` em 1 coluna; `.pdv-product` empilhado; `#modal > .panel` e `.store-order-dialog` em `95vw`; `.actions .btn` em `min-width: 100%`; `.cart-drawer` padding `16px`; `.store-visitor-auth-bar` ocupa `width: 100%`. |
| `@media (max-width: 480px)` | L6891 | PDV ultra-compacto: oculta `.pdv-top-clock`, reduz logo para `30px` e título para `14px`. |
| `@media (max-height: 650px)` | L6942 | Modo paisagem no PDV: `.pdv-top` `50px`, `.pdv-left`/`.pdv-right` com scroll independente `max-height: calc(100vh - 50px)`, `.pdv-order-list` `150px`. |
| `@media (prefers-reduced-motion: reduce)` | L1799 | Desabilita `scroll-behavior`, `animation` e `transition`. |
| `@media print` | L5797 | Isola documentos impressos das regras de negrito global. |

### 5.4 Componentes Críticos

- **Modais e Overlays**:
  - `#modal` (`z-index: 100` na Torre; `z-index: 1000` em `role.js`) e `#modal > .panel` (fundo branco `#ffffff`, borda `#d9e2ee`, `backdrop-filter: blur(4px)`).
  - `#xvPdfModal` (`z-index: 999999`, viewer PDF com iframe `#xvPdfFrame`).
  - `#imagePositionerModal` (`z-index: 110`, com `.photo-cropper-viewport`, `.photo-cropper-grid-overlay` 3x3, `.photo-cropper-controls` e `.photo-preview-group`).
  - `.store-order-modal` / `.store-order-overlay` / `.store-order-dialog` (`z-index: 100`, largura `min(760px, 94vw)`).
  - `.lightbox-modal` (`z-index: 99999`, `backdrop-filter: blur(6px)`).
  - `#confirmDeliveryForecastModal` (`z-index: 10001`).
  - `#profitFullscreenDashboard` (`z-index: 99999`, painel gerencial de lucros em tela cheia).
  - `.cart-overlay` / `.cart-drawer` (`z-index: 100`, drawer lateral da Loja `min(480px, 100vw)`), `.store-delivery-mode-grid` / `.store-delivery-mode-card` (seletor Entrega vs Retirada), `.store-holiday-alert` e `.store-badge-pickup`.
  - **Modo Visitante & Gate da Loja Online (`public/styles.css` L8942–9080 e `.store-cover-hero` L4393–4407):** `.store-cover-hero` (`min-height: 260px`, `padding: 28px 36px`), `.store-visitor-auth-bar` (com `.store-visitor-badge`, `.store-visitor-login-btn` e `.store-visitor-register-btn`), `.store-auth-back-btn` (botão `← Voltar para a Loja` dentro de `.loginbox`), `.store-auth-intent-banner` (banner de contexto do checkout/pedidos/perfil com borda esquerda `--xv-brand-orange`), `.store-visitor-bairro-box` (bloco com borda esquerda laranja envolvendo `#visitorCartBairroSelect` no carrinho visitante) e `#storePostAuthNotice` (aviso pós-login de conciliação do carrinho).
  - `.holiday-cal-*` (calendário mensal real de feriados no cronograma logístico), `.web-exp-*` (cards por dia, badges de localização `.web-exp-loc-ok`/`.web-exp-loc-warn` e barra de seleção da 4ª sub-aba `web_expedicao`), `.web-review-*` (modal e banner do monitor proativo de revisão Web) e `.web-pre-guard-*` (modal de guarda pré-expedição *fail-open*).
  - `.seller-cart-overlay.seller-cart-fullscreen-overlay` / `.seller-cart-fullscreen` (`z-index: 2500`, `height: 100dvh`, com `.seller-cart-fullscreen-header`, `.seller-cart-fullscreen-body` rolável e `.seller-cart-fullscreen-footer` fixo com `env(safe-area-inset-bottom)`).
- **Badges Offline & Indicadores Operacionais**:
  - `#offlineIndicator` (`app.js`) e `#roleOfflineIndicator` (`role.js`): badge pill vermelho (`#e11d48`, texto branco `OFFLINE`) no topo quando `!navigator.onLine`.
  - `.seller-offline-bundle-badge` (`#sellerOfflineStatusBadge`): pill verde (`#ecfdf5`, texto `#047857`, borda `#a7f3d0`) exibindo `📦 Offline pronto · HH:mm`.
  - `.offline-order-card` / `.offline-order-card.offline-order-error`: cards de pedido com borda esquerda âmbar (`#f59e0b`) ou vermelha (`#dc2626`).
  - `.offline-sync-error-box`: caixa de erro de sincronização (`#fef2f2`, texto `#991b1b`).
  - `.offline-badge`: classe utilitária tipográfica para marcação offline.
  - Badges de fluxo, estoque e CRM: `.status-pendente`, `.status-separacao`, `.status-rota`, `.status-concluido`, `.badge-sold-out`, `.badge-lead-ontime`, `.badge-lead-today` (animação `pulse-lead`), `.badge-lead-late`, `.crm-badge-rfm` (`.crm-badge-vip`, `.crm-badge-ativo`, `.crm-badge-risco`, `.crm-badge-inativo`, `.crm-badge-novo`) e `.xv-flash-updated` (pulso laranja `xvFlash`).
- **Barras Flutuantes & Notificações**:
  - `.bottom-nav`: barra fixa inferior do Vendedor (`height: 70px`, `z-index: 30`, `backdrop-filter: blur(12px)`).
  - `.seller-cart-fab`: botão circular flutuante laranja (`52x52px`, `right: 16px`, `bottom: max(72px, calc(env(safe-area-inset-bottom, 16px) + 56px))`, `z-index: 90`).
  - `.seller-scroll-back-btn`: pill flutuante navy com borda laranja (`left: 16px`, `bottom: max(22px, env(safe-area-inset-bottom, 20px))`, `z-index: 1800`), ativada via `.visible` após scroll `> 140px`.
  - Barra flutuante de expedição logística (`#logisticsModalityDashboard` pill inferior `position:fixed; bottom:20px; left:50%; z-index:999`) e barra sticky da Central Única (`position:sticky; top:10px; z-index:30`).
  - `.toast` (`#toast` / `#roleToast` / `#storeToast`): toast fixo no canto inferior direito (`z-index: 99999`, animação `xvToastIn`, borda esquerda laranja `--xv-orange`).
  - `.min-order-card-toast`: banner flutuante vermelho centralizado (`z-index: 100000`, `width: 480px`) para bloqueio de pedido abaixo do valor mínimo na Loja Online.
