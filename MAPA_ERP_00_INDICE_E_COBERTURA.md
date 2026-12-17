# Mapeamento Técnico (Parte 0 / Índice Mestre) — Índice, Cobertura 100% & Auditoria

> **Escopo:** Consolidação executiva, índice navegável integral dos volumes `MAPA_ERP_01` a `MAPA_ERP_05`, matriz de cobertura 100% do repositório (6.522 arquivos ativos em disco fora de `node_modules/`, `.git/`, `.gradle/` e `build/`, incluindo este índice) e auditoria de integridade anti-truncamento verificada em disco.

---

## 1. Resumo Executivo da Arquitetura do ERP Xiquim Vargas

O **Xiquim Vargas ERP** (`xiquim-vargas-erp`, versão `1.8.4` em `package.json`) é um sistema monolítico modular construído sobre **Node.js `>=22.5.0` (ES Modules)** com **zero dependências externas de runtime** (`dependencies` ausente; utiliza exclusivamente módulos nativos `node:http`, `node:crypto`, `node:fs`, `node:path`, `node:child_process`, `node:url` e `node:sqlite`), persistência em **SQLite WAL**, frontend **multi-role Offline-First** servido em `public/` e suíte de **4 aplicativos Android nativos** em Kotlin + `WebView` com empacotamento local dos ativos web.

### Números Reais Auditados (Consolidado dos Volumes 01 a 05)

| Dimensão Arquitetural | Quantidade Auditada | Detalhamento Factual | Volume Fonte |
|---|---:|---|---|
| **Arquivos de Produção (Código, Config & Assets Ativos)** | **186** *(106 únicos)* | **13** arquivos de backend/deploy (`server.js`, 9 módulos em `src/`, `scripts/backup.mjs`, `package.json`, `render.yaml`) + **20** arquivos web em `public/` + **153** arquivos ativos nos 4 projetos Android (8 `.kt`, 4 `AndroidManifest.xml`, 32 recursos em `app/src/main/res/`, 29 arquivos Gradle/wrapper e 80 espelhos em `assets/www/`, sendo `11/20 MATCH` e `9/20 DIFF` após os Blocos 0–6 e `v1.8.37`). | `01`, `04`, `05` |
| **Módulos Backend** | **10** *(+1 job)* | `server.js` (2.310 linhas) + **9** módulos em `src/` (`db.js`, `setup.js`, `auth.js`, `security.js`, `pdf.js`, `routing.js`, `ai.js`, `timezone.js`, `delivery-forecast.js`) + rotina diária de snapshot `scripts/backup.mjs` disparada via `spawn` por `server.js`. | `01`, `02` |
| **Banco de Dados SQLite** | **31 tabelas** | **31** tabelas relacionais, **36** índices explícitos (além de `sqlite_autoindex_*`), **31** entradas documentadas de chaves/grupos em `configuracoes` (incluindo `mass_price_table_web` Zero-DDL da `v1.8.37`), **13** blocos de migração automática no boot e **8** comandos `PRAGMA` no ciclo de vida (`WAL`, `foreign_keys=ON`, `busy_timeout=5000`, `integrity_check`, `wal_checkpoint(TRUNCATE)`). `src/db.js` permaneceu 100% Zero-DDL nos Blocos 0–6 e na `v1.8.37`. | `01`, `02` |
| **Rotas HTTP Mapeadas** | **173 entradas** | **146** rotas `/api/*` distribuídas em 14 domínios funcionais (incluindo `GET /api/store/catalog` pública sanitizada na `v1.8.37`) + **27** rotas públicas, estáticas, mídia (`/media/*`), arquivos protegidos (`/storage/*`), healthchecks (`/health`, `/ready`), `OPTIONS *` e aliases HTML. | `03` |
| **Eventos SSE (Real-Time)** | **16 tipos** | `audit_changed`, `orders_changed` (isolado por `_clientSub` para `web_client`), `dashboard_changed`, `stock_changed`, `products_changed`, `prices_changed`, `clients_changed`, `routes_changed`, `returns_changed`, `seller_routes_changed`, `users_changed`, `settings_changed`, `suppliers_changed`, `purchases_changed`, `city_bairros_changed`, `delivery_routes_changed`. Handshake via ticket descartável (TTL 30s), máximo de 3 streams por usuário e filtragem por role (não iniciado no Modo Visitante anônimo). | `02`, `03`, `04` |
| **Telas / Roles Frontend** | **5 HTMLs / 5 roles (+ Visitante)** | Interfaces `admin.html` (`app.js`, 10.242 linhas, **15** views roteadas por `#hash`), `vendedor.html`, `pdv.html`, `motorista.html` e `loja.html` (`role.js`, 4.463 linhas, com Vitrine Aberta em Modo Visitante na `v1.8.37`), estilizadas por `styles.css` (9.080 linhas) e cacheadas pelo Service Worker `sw.js` (66 linhas; em disco, `sw.js` mantém `CACHE = 'xv-shell-v1-8-36'` e os 5 HTMLs mantêm `?v=1.8.36`). Atendem os 5 perfis RBAC (`admin`, `seller`, `cashier`, `driver`, `web_client`) e o fluxo pré-autenticação de visitante na Loja Online. | `02`, `04` |
| **Bancos Offline (IndexedDB)** | **2 esquemas** | `xv-offline-v1-<userId>` em `role.js` (`kv` com 20 famílias de chaves + `queue` com fila de mutações e `Idempotency-Key`) e `xv-offline-admin-v1` em `app.js` (`kv` + `outbox`), além da persistência em `sessionStorage` para visitante (`xv_store_visitor_cart` e `xv_store_visitor_bairro`). | `04` |
| **Apps Android Nativos** | **4 projetos / 5 APKs** | `mobile/tower-native` (`1.8.5`, `v7`), `mobile/seller-native` (`1.8.6`, `v8`, com GPS `LocationManager` + `warmUpLocation`/`getLastLocation`), `mobile/pdv-native` (`1.8.5`, `v7`), `mobile/driver-native` (`1.8.5`, `v7`). Geram 5 APKs distribuídos (`TorreControle`, `Vendedor`, `PDV`, `Caixa` e `Motorista`). **Estado pós-Blocos 0–6 e `v1.8.37`:** `sync-mobile-assets.ps1` não foi executado (`11/20 MATCH`, `9/20 DIFF` em `assets/www/`) e os 4 APKs não foram recompilados (`2026-12-04` vs `public/` `2026-12-12`). | `05` |
| **Suítes de Teste Automatizadas** | **43 arquivos / 216 casos** | **34** suítes Jest (`tests/*.test.js`: **185** blocos declarados / **197** casos executados incluindo `it.each`, com adição de `tests/store_public_catalog.test.js`), **2** arquivos auxiliares/regressão em `tests/` (`isolated-environment.js`, `native-regression.mjs`) e **7** arquivos E2E Cypress (`cypress/e2e/*.cy.js`: **19** casos `it` em 6 suítes populadas + `web_store_visitor_flow.cy.js` presente com `0` bytes / `0` casos em disco). Total consolidado em disco: **204** blocos declarados / **216** casos executados. | `05` |

### Síntese das Camadas e Integrações Externas

- **Deploy e Persistência (`render.yaml`):** Serviço único `web` (`xiquim-vargas-erp`) no plano `starter`, healthcheck em `/ready`, disco persistente `erp-data` montado em `/var/data` (`10 GB`), backup automático diário às `03:00 UTC` com `VACUUM INTO`, `PRAGMA integrity_check`, manifesto SHA-256 e retenção de 7 snapshots.
- **Motores Especializados (`src/`):** Autenticação `scrypt` + JWT `HS256` (TTL 30 dias), geração nativa de PDF 1.4 em `WinAnsiEncoding` (A4 94/116 cols, romaneio 72 cols e cupom térmico 80 mm / 40 cols para `BALCAO`), roteirização (`Google Maps Directions` opcional -> `OSRM /trip/v1/driving` -> fallback Euclidiano Nearest Neighbor), IA administrativa Groq (`openai/gpt-oss-120b`) sobre conexão SQLite `readOnly: true` com limite de 3 turnos e `LIMIT 100`, fuso horário fixo em `America/Sao_Paulo` (`src/timezone.js`) e motor determinístico de previsão de entrega e helpers Zero-DDL (`src/delivery-forecast.js`).
- **Achados de Auditoria Documentados:** O Volume 03 registra os achados originais e as mitigações aplicadas no Bloco 0 (`GET /api/price-tables/:id/details` restrito a `admin`, migração de `/api/me`, `/api/products`, `/api/promotions`, `/api/categories` e `/storage/*` para `requireRole`, rate limit em `POST /api/store/register` e isolamento de `orders_changed` por `_clientSub` para `web_client`), mantendo documentados os pontos remanescentes (`GET /api/logistics/returned-orders`, `POST /api/orders/:id/toggle-payment`, visibilidade global de `cashier` e `GET /api/seller/dashboard/monthly` com `auth(req)`).

---

## 2. Índice Navegável dos Volumes

### [MAPA_ERP_01_BANCO_E_SCHEMA.md](MAPA_ERP_01_BANCO_E_SCHEMA.md) — Banco de Dados, Boot & Schema
- **1. Runtime, Boot & Persistência**
  - 1.1 Versão do Node.js e Tipo de Módulo
  - 1.2 Dependências de `package.json`
  - 1.3 Scripts npm (`package.json` → `scripts`)
  - 1.4 Configuração de `render.yaml`
  - 1.5 `ensureStorage()` (`src/db.js`, linhas 6–43)
  - 1.6 Rotina de Backup (`scripts/backup.mjs`) e Agendamento em `server.js`
  - 1.7 Ordem Exata de Boot (`server.js` + `src/db.js`)
- **2. PRAGMAs & Migrações Automáticas**
  - 2.1 PRAGMAs Executados na Abertura e Ciclo de Vida
  - 2.2 Migrações Automáticas e `ALTER TABLE` em `src/db.js`
- **3. DDL Consolidado (100% das 31 Tabelas)**
  - 3.1 `usuarios` a 3.31 `cliente_interacoes` (colunas, tipos, chaves estrangeiras, `CHECK`s e `UNIQUE`s)
- **4. Índices & Chaves de `configuracoes`**
  - 4.1 Índices Criados em `src/db.js` (100% dos 36 índices explícitos)
  - 4.2 Chaves Lidas/Gravadas na Tabela `configuracoes`
- **5. Funções & Constantes Exportadas (`src/db.js` e `src/setup.js`)**
  - 5.1 Exportações de `src/db.js` (incluindo funcionamento de `tx()` e `BEGIN IMMEDIATE`)
  - 5.2 Exportações de `src/setup.js`

### [MAPA_ERP_02_BACKEND_E_MOTORES.md](MAPA_ERP_02_BACKEND_E_MOTORES.md) — Backend, Segurança e Motores
- **1. Autenticação, Sessão e RBAC (`src/auth.js` + `server.js`)**
  - 1.1 Segredo JWT e trava de produção
  - 1.2 Algoritmo de hash e verificação de senha (`src/auth.js:5-6`)
  - 1.3 Estrutura do JWT, assinatura e tempo de expiração (`src/auth.js:4, 7-8`)
  - 1.4 Lista completa de roles
  - 1.5 Extração de token, validação de sessão e `requireRole` (`src/auth.js:9-11`, `server.js:5, 86, 238-241`)
  - 1.6 Login, Setup Inicial e Sanitização de Usuário (`server.js:95, 238-241`, `src/setup.js:1-44`)
- **2. Segurança, Sanitização e Rate Limit (`src/security.js` + `server.js`)**
  - 2.1 Funções exportadas de `src/security.js` (`src/security.js:1-7`)
  - 2.2 Funções auxiliares internas de validação e normalização em `server.js`
  - 2.3 Política de CORS e cabeçalhos de segurança (`server.js:85, 93, 173, 198, 412`)
  - 2.4 Proteção contra Path Traversal (`server.js:9-10, 209-236, 363, 366`)
  - 2.5 Limites de payload (`server.js:94, 363, 698, 715, 716`)
  - 2.6 Regras exatas de `rateLimit` (`server.js:15-16, 84, 90, 173-174, 240`)
- **3. Motor de PDF (`src/pdf.js` + `server.js`)**
  - 3.1 Núcleo de codificação, paginação e renderização PDF 1.4 (`src/pdf.js:4-190`)
  - 3.2 Todas as 5 funções exportadas de `src/pdf.js`
  - 3.3 Escrita atômica e gerenciamento de arquivos em `STORAGE/exports/` (`src/pdf.js:41, 189` + `server.js:371-423`)
- **4. Motor de Roteirização (`src/routing.js` + `server.js`)**
  - 4.1 Configuração de provedores (`src/routing.js:3-11`)
  - 4.2 Integração OSRM (`optimizeWithOSRM`, `src/routing.js:47-99`)
  - 4.3 Integração opcional Google Maps (`optimizeWithGoogleMaps`, `src/routing.js:104-187`)
  - 4.4 Fallback Euclidiano vs. Haversine/2-Opt (`optimizeEuclidean`, `src/routing.js:17-40`)
  - 4.5 Tratamento de coordenadas e GPS (`src/routing.js:195-228`, `server.js:120, 691`)
- **5. Motor de IA (`src/ai.js` + `server.js:876-877`)**
  - 5.1 Provedor, modelos e configuração (`src/ai.js:118-128, 195, 201-208`)
  - 5.2 Prompts e Tool Calling (`src/ai.js:151-188`)
  - 5.3 Acesso ao SQLite e travas de segurança (`src/ai.js:12-102`)
  - 5.4 Limites, estatísticas determinísticas e fallbacks (`src/ai.js:107-147, 194, 268-283`)
- **6. Regras de Negócio Críticas (`server.js` + `src/db.js` + `src/timezone.js`)**
  - 6.1 Precedência de tabelas de preço
  - 6.2 Máquina de estados de pedidos
  - 6.3 Baixa/estorno atômico de estoque e `idempotency_keys`
  - 6.4 Cálculo de lucro e custos
  - 6.5 Compras e fornecedores — Inbound (`server.js:917-1292`)
  - 6.6 Fuso horário, Previsão de Entrega e Expedição Web (`server.js`, `src/timezone.js`, `src/delivery-forecast.js`), subseção 6.6.1 (`src/timezone.js`), subseção 6.6.2 (`src/delivery-forecast.js`) e subseção 6.6.3 (defaults de 97 bairros, cache e helpers de expedição em `server.js`)
  - 6.7 Motor de eventos SSE (`server.js:21-137, 476-503` com isolamento `_clientSub`)

### [MAPA_ERP_03_CONTRATOS_API_REST.md](MAPA_ERP_03_CONTRATOS_API_REST.md) — Contratos de API REST & SSE
- **1. Rotas Públicas, Estáticas, Mídia, Storage & Healthcheck** (27 rotas)
- **2. Catálogo Integral de 100% das Rotas `/api/*`** (146 rotas em 14 subseções)
  - 2.1 Auth / Setup (4)
  - 2.2 Produtos / Catálogo / Preços (31)
  - 2.3 Estoque (5)
  - 2.4 Clientes / CRM (10)
  - 2.5 Pedidos / PDV (10)
  - 2.6 Logística / Rotas / Entregas (29)
  - 2.7 Fornecedores / Compras (19)
  - 2.8 Financeiro / Relatórios (7)
  - 2.9 Loja Online (10, incluindo `GET /api/store/catalog`)
  - 2.10 Offline Bundle (1)
  - 2.11 Exportações PDF / DB (8)
  - 2.12 SSE / Eventos (2)
  - 2.13 IA (2)
  - 2.14 Usuários / Configurações (8)
- **3. Auditoria de Segurança de Rotas**
  - 3.1 Rotas `/api/*` e `/storage/*` que NÃO validam `requireRole` (ou são públicas)
  - 3.2 Riscos de IDOR, Vazamento entre Carteiras / Perfis e Escrita Ampla
- **4. Catálogo de Eventos SSE**
  - 4.1 Formato do Wire Protocol e Controle por Role
  - 4.2 Lista Completa de Tipos de Eventos Emitidos (16 tipos)

### [MAPA_ERP_04_FRONTEND_E_OFFLINE.md](MAPA_ERP_04_FRONTEND_E_OFFLINE.md) — Frontend Multi-Role, Offline-First & CSS
- **1. Arquitetura Multi-Role & Páginas HTML**
  - 1.1 Mapa das 5 Interfaces HTML
  - 1.2 Pontos de Entrada, Ponte Android WebView e Autenticação
  - 1.3 Estrutura de Abas e Navegação por Interface
- **2. Torre de Controle (`public/app.js`)**
  - 2.1 Estado Global, Helpers Base e Armazenamento Seguro
  - 2.2 Blindagem contra Concorrência e Refresh Silencioso
  - 2.3 Inventário Completo de Todas as Views / Abas (15 views)
  - 2.4 Modais Críticos (`modal()` / `closeModal()` e Overlays Dedicados)
  - 2.5 Sistema Unificado de Filtros de Período e Filtros de Tela
  - 2.6 Visualizador/Exportações PDF & Backup SQLite
  - 2.7 Listeners SSE & Canal em Tempo Real (`Realtime` L202–230)
- **3. Operação de Campo & Loja (`public/role.js`)**
  - 3.1 Utilitários Compartilhados de Busca e Precificação Dinâmica
  - 3.2 Role `seller` (`Vendedor Externo` + Ponte de Geolocalização do Vendedor no Lado JS)
  - 3.3 Role `cashier` (`Frente de Loja / PDV`)
  - 3.4 Role `driver` (`Motorista`)
  - 3.5 Role `web_client` (`Loja Online` + Modo Visitante `v1.8.37`)
- **4. Motor Offline-First & Service Worker (`public/role.js` + `public/app.js` + `public/sw.js`)**
  - 4.1 Estrutura Completa do IndexedDB
  - 4.2 Ciclo de Pré-Carga (`offline-bundle`)
  - 4.3 Criação, Visualização, Edição In-Place e Cancelamento Offline
  - 4.4 Trava Mutex, Tratamento de Erros 4xx/401, `Idempotency-Key` e Gatilhos de Sincronização
  - 4.5 Logout e Isolamento de Cache
  - 4.6 Estratégia de Cache do Service Worker (`public/sw.js`)
- **5. Design System & White Label (`public/styles.css` + Temas)**
  - 5.1 Variáveis CSS (`:root`)
  - 5.2 Presets, Branding e White Label
  - 5.3 Breakpoints Responsivos
  - 5.4 Componentes Críticos

### [MAPA_ERP_05_MOBILE_ANDROID_E_TESTES.md](MAPA_ERP_05_MOBILE_ANDROID_E_TESTES.md) — Apps Android Nativos, Build & Testes
- **1. Os 4 Projetos Android Nativos**
  - 1.1 Tabela Comparativa Completa
  - 1.2 Configurações Comuns nos Manifests, Temas e Segurança de Rede
- **2. WebView, Interceptação de Assets & Bridges (`MainActivity.kt`, `Api.kt` e demais `.kt`)**
  - 2.1 Gerenciamento de URL Base (`Api.kt`)
  - 2.2 Fluxo de Inicialização e Tela de Configuração (`MainActivity.kt`)
  - 2.3 WebView, Interceptação de Assets (`shouldInterceptRequest` / `interceptAsset`) e Fallback Offline
  - 2.4 Pontes `@JavascriptInterface` (`AndroidAppBridge` -> `window.AndroidApp`)
  - 2.5 GPS / Localização (`seller-native` vs. WebView Geolocation)
  - 2.6 Câmera, Upload de Arquivos, Impressão, Downloads e Links Externos
  - 2.7 Detecção de Conectividade (`registerNetworkMonitor` / `checkAndDispatchNetwork`)
- **3. Pipeline de Sincronização, Build & Paridade**
  - 3.1 `scripts/sync-mobile-assets.ps1`
  - 3.2 `scripts/build-all-apks.ps1` e `scripts/update-dist-apks.ps1`
  - 3.3 `.github/workflows/android.yml`
  - 3.4 Verificação Real de Paridade (SHA-256: `public/` vs. `mobile/*/app/src/main/assets/www/` — `11/20 MATCH`, `9/20 DIFF` pós-Blocos 0–6 e `v1.8.37`)
  - 3.5 Auditoria de Timestamps dos `.apk` em Disco vs. `public/` (`DESATUALIZADO` — `2026-12-04` vs. `2026-12-12`)
- **4. Suítes de Testes Automatizados**
  - 4.1 Configuração Global (`package.json`, `jest.config.js`, `cypress.config.js`)
  - 4.2 Inventário Completo de `tests/` (36 arquivos: 34 suítes Jest com 185 blocos / 197 casos executados + 2 arquivos auxiliares)
  - 4.3 Inventário Completo de `cypress/e2e/` (7 arquivos E2E: 6 suítes com 19 casos `it` + `web_store_visitor_flow.cy.js` com 0 bytes / 0 casos em disco)

---

## 3. Matriz de Cobertura 100% do Repositório

Levantamento integral de **100% dos diretórios e arquivos** do workspace (excluindo exclusivamente `node_modules/`, `.git/`, `.gradle/` e `build/`): **6.522 arquivos contabilizados sem lacunas**.

### 3.1 `RUNTIME PRODUÇÃO (Render + Mobile)` — Total: 6.239 arquivos

| Diretório / Arquivo | Qtd. Arquivos | Conteúdo Coberto | Volume(s) `MAPA_ERP_0X` |
|---|---:|---|---|
| `server.js` | 1 | Servidor HTTP nativo (`node:http`), roteamento REST/SSE, regras de negócio, `rateLimit`, CORS/CSP e scheduler de backup. | `MAPA_ERP_01`, `MAPA_ERP_02`, `MAPA_ERP_03` |
| `src/` (`ai.js`, `auth.js`, `db.js`, `delivery-forecast.js`, `pdf.js`, `routing.js`, `security.js`, `setup.js`, `timezone.js`) | 9 | Persistência SQLite, migrações, setup seguro, autenticação/JWT, validação, motor PDF 1.4, roteirização, IA Groq somente leitura, fuso de Brasília e motor de previsão de entrega. | `MAPA_ERP_01`, `MAPA_ERP_02`, `MAPA_ERP_03` |
| `scripts/backup.mjs` | 1 | Rotina de snapshot diário (`VACUUM INTO`, `PRAGMA integrity_check`, manifesto SHA-256, retenção 7 dias) executada por `server.js` e `npm run backup`. | `MAPA_ERP_01` |
| `package.json`, `package-lock.json`, `render.yaml` | 3 | Manifesto ESM (`engines.node >=22.5.0`), lockfile para `npm ci` e especificação de deploy/disco persistente `/var/data` no Render. | `MAPA_ERP_01` |
| `public/` (`admin.html`, `vendedor.html`, `pdv.html`, `motorista.html`, `loja.html`, `app.js`, `role.js`, `styles.css`, `sw.js`) | 9 | Camada frontend web multi-role, motor Offline-First (IndexedDB + outbox/queue), Service Worker e Design System. | `MAPA_ERP_04` *(e paridade em `05`)* |
| `public/assets/brand/` e `public/assets/institucional/` | 11 | 7 arquivos de logotipo de marca + 4 imagens institucionais HD servidos em `/assets/*`. | `MAPA_ERP_04` *(e paridade em `05`)* |
| `mobile/tower-native/` (fontes, manifests, Gradle e `assets/www`) | 38 | `build.gradle`, `app/build.gradle`, `settings.gradle`, `gradlew`, `gradlew.bat`, `gradle/wrapper/*` (2), `AndroidManifest.xml`, `Api.kt`, `MainActivity.kt`, `app/src/main/res/*` (8) e `app/src/main/assets/www/*` (20). | `MAPA_ERP_05` |
| `mobile/seller-native/` (fontes, manifests, Gradle e `assets/www`) | 38 | Mesma estrutura base + `LocationManager` / GPS em primeiro plano em `MainActivity.kt` e `app/src/main/assets/www/*` (20). | `MAPA_ERP_05` |
| `mobile/pdv-native/` (fontes, manifests, Gradle e `assets/www`) | 39 | Mesma estrutura base + `gradle.properties` + `Cupom_Fiscal_Xiquim_Vargas` e `app/src/main/assets/www/*` (20). | `MAPA_ERP_05` |
| `mobile/driver-native/` (fontes, manifests, Gradle e `assets/www`) | 38 | Mesma estrutura base + `app/src/main/assets/www/*` (20). | `MAPA_ERP_05` |
| `storage/` (`xiquim-vargas.db`, `.db-shm`, `.db-wal`, `backups/`, `product-images/`, `pdfs/`, `proofs/`, `exports/`) | 6.052 | Banco SQLite principal (3), snapshots em `backups/` (4.493), 1.397 imagens do catálogo, 136 PDFs, 14 comprovantes fotográficos e 9 exportações em disco. | `MAPA_ERP_01`, `MAPA_ERP_02`, `MAPA_ERP_03` |

### 3.2 `TESTES, CI/CD & OPERAÇÃO` — Total: 115 arquivos

| Diretório / Arquivo | Qtd. Arquivos | Papel e Cobertura |
|---|---:|---|
| `tests/` (`*.test.js` [34], `isolated-environment.js`, `native-regression.mjs`) | 36 | Suítes automatizadas Jest (incluindo `tests/store_public_catalog.test.js`, API, PDF, estoque, logística, CRM, roteirização, offline engine, geolocalização, hardening Bloco 0, previsão de entrega e expedição web), ambiente isolado e regressão nativa (`MAPA_ERP_05`, Seção 4.2). |
| `cypress/` (`cypress/e2e/*.cy.js`) | 7 | 7 arquivos E2E cobrindo login, usuários, tabelas de preço, cronograma de entregas, auditoria funcional dos 5 roles, Loja Online / Expedição Web e o placeholder `web_store_visitor_flow.cy.js` (`0` bytes / `0` casos em disco) (`MAPA_ERP_05`, Seção 4.3). |
| `jest.config.js`, `cypress.config.js` | 2 | Arquivos de configuração dos runners Jest e Cypress (`MAPA_ERP_05`, Seção 4.1). |
| `coverage/` (`clover.xml`, `coverage-final.json`, `lcov.info`, `lcov-report/*`) | 25 | Relatórios HTML/LCOV/Clover gerados por `npm run test:api` (`jest --coverage`). |
| `.github/workflows/android.yml` | 1 | Pipeline GitHub Actions de build debug dos 4 APKs (`MAPA_ERP_05`, Seção 3.3). |
| `ops/backup/Download-RenderBackup.ps1` | 1 | Automação operacional via SSH/SCP para baixar e validar manifesto SHA-256 dos snapshots em `/var/data/backups` no Render. |
| `mobile/apks/` + `XiquimVargas-*.apk` na raiz (`Caixa`, `Motorista`, `PDV`, `TorreControle`, `Vendedor`) | 10 | Binários APK gerados pelos scripts de build e distribuídos em `mobile/apks/` (5) e espelhados na raiz (5) (`MAPA_ERP_05`, Seção 3.2). |
| `.env`, `.env.example`, `.gitignore` | 3 | Configuração de variáveis locais, template de ambiente de produção e regras de versionamento Git (`MAPA_ERP_01`, `MAPA_ERP_02`). |
| `scripts/` (Scripts operacionais, QA, seed de testes, build e manutenção) | 30 | `apply-bairros-schedule.mjs`, `apply-bulk-catalog-reset.mjs`, `backup-desktop.ps1`, `build-all-apks.ps1`, `check-counts.mjs`, `check-mismatch.mjs`, `clean-db-inauguracao.mjs`, `clean-db-keep-catalog.mjs`, `clear-all-users.mjs`, `create-backup-inauguracao-banco-limpo.ps1`, `create-complete-root-backup.ps1`, `create-dedup-backup.ps1`, `create-inauguracao-backup.ps1`, `get-admin.mjs`, `import-all-xiquim-images.mjs`, `make-backup-otimizado.ps1`, `qa_release.mjs`, `qa_release.ps1`, `rebuild-all-pdfs.mjs`, `recompile-seller-and-tower.ps1`, `recompile-tower.ps1`, `reconcile_db.mjs`, `seed-for-cypress.mjs`, `stress_5000.mjs`, `sync-mobile-assets.ps1`, `sync_seller_passwords.mjs`, `test_all_system_flows.mjs`, `update-dist-apks.ps1`, `verify-catalog.mjs`, `verify-profit-data.mjs`. |
| `MAPA_ERP_00_INDICE_E_COBERTURA.md` .. `MAPA_ERP_05_MOBILE_ANDROID_E_TESTES.md` *(subconjunto técnico)* | *(listado em 3.3)* | Os 6 volumes de documentação técnica do repositório são contabilizados na seção 3.3 abaixo para evitar dupla contagem. |

*(Nota de soma da Seção 3.2: 36 + 7 + 2 + 25 + 1 + 1 + 10 + 3 + 30 = **115** arquivos, somando-se aos **6.239** de produção e aos **168** da seção 3.3 abaixo para fechar exatamente **6.522**.)*

### 3.3 `LEGADO / AUXILIARES / NÃO UTILIZADOS NO RUNTIME` — Total: 168 arquivos

| Diretório / Arquivo | Qtd. Arquivos | Classificação / Motivo |
|---|---:|---|
| `mobile/*-native/.idea/` e `mobile/*-native/local.properties` | 51 | Arquivos de IDE (Android Studio) e caminho local de SDK (`tower-native`: 13, `seller-native`: 12, `pdv-native`: 14, `driver-native`: 12). Não integram o runtime nem os builds em CI. |
| `mobile/*-native/res/` (`drawable/logo_xiquim_vargas_dark.png`, `values/colors.xml`, `values/themes.xml`) | 12 | Diretório `res/` herdado na raiz de cada subprojeto Android (3 por app), fora do sourceSet ativo `app/src/main/res/`. |
| `scripts/` — Patches pontuais já aplicados | 15 | `add-bulk-pdf.mjs`, `add-drivers.mjs`, `add-js.mjs`, `add-pass-eyes.mjs`, `fix-app.js`, `fix-bulk-pdf.mjs`, `fix-dangling.mjs`, `fix-db-args.mjs`, `fix-mobile-css.mjs`, `fix-parsebody.mjs`, `fix-servefile.mjs`, `fix-sql-column.mjs`, `group-canonical.mjs`, `replace-text.mjs`, `update-logistics.mjs`. |
| `scripts/` — Geradores de documentos/manuais DOCX | 12 | `build_proposal_docx.mjs`, `catalog-generator-helpers.mjs`, `docx_xml_helper.mjs`, `generate_doc01.mjs`, `generate_doc02_04.mjs`, `generate_doc05.mjs`, `generate_doc06_08.mjs`, `generate_doc09_10.mjs`, `generate-proposal-docx.ps1`, `rebuild_all_docx.mjs`, `update_manuals_part1.mjs`, `update-xiquim-manuais.mjs`. |
| `scripts/` — Seeds de demonstração e testes manuais ad-hoc | 10 | `massive-seed.mjs`, `massive-seed-v2.mjs`, `seed-demonstracao.mjs`, `seed-enterprise-volume.mjs`, `seed-profit-operations.mjs`, `test-pdf.js`, `test-pdf.mjs`, `test-pdf2.mjs`, `test-req.cjs`, `test-timeline.mjs`. |
| `scripts/` — Utilitários de processamento gráfico | 3 | `enhance_images.ps1`, `generate-app-icons.ps1`, `recenter_core.ps1`. |
| `match_products.cjs` | 1 | Script legado CommonJS na raiz (`better-sqlite3` sobre `xiquim.db`). |
| `catalog/catalog-manifest.csv` | 1 | Manifesto CSV (1.167 linhas) de referência histórica da importação de catálogo e imagens. |
| `docs/` (inclui `docs/auditoria/` e `docs/qa/`) | 19 | Documentação histórica v1.8.1, dossiês comerciais, relatórios de QA/auditoria anteriores e gerador `docs/generate_docs.mjs`. |
| `documentos_recentes/` | 4 | Cópias documentais (`QA_REPORT.md`, `RAIO_X_ENGENHARIA_AUTONOMIA_ERP_2.2.1.md`, `RAIO-X-COMERCIAL-VERDADE-DO-PRODUTO.md`, `README.md`). |
| `xiquimvargasmanuais/` | 21 | Suíte de manuais `.md` e `.docx` (`00_LEIA-ME.txt` + documentos `01` a `10`). |
| `scratch/` | 11 | Arquivos intermediários XML (`.body.xml`) e script `rebuild_all_docx.ps1` usados para montagem dos `.docx`. |
| `README.md`, `QA_REPORT.md` | 2 | Documentos informativos na raiz do repositório. |
| `MAPA_ERP_00` a `MAPA_ERP_05` (`MAPA_ERP_*.md`) | 6 | Documentação técnica consolidada por este mapeamento (volumes `00` a `05`). |

*(Totalização geral auditada: `6.239` + `115` + `168` = **6.522** arquivos, cobrindo 100% dos arquivos existentes fora de `node_modules/`, `.git/`, `.gradle/` e `build/`.)*

---

## 4. Auditoria de Integridade Anti-Truncamento

Verificação automatizada via terminal (PowerShell) sobre os 6 arquivos `MAPA_ERP_*.md` em disco, validando contagem exata de linhas, tamanho em KB e ausência de marcadores de corte/omissão ou seções inacabadas.

| Arquivo | Linhas | Tamanho (KB) | Integridade Anti-Truncamento (Verificado em Disco) |
|---|---:|---:|---|
| `MAPA_ERP_00_INDICE_E_COBERTURA.md` | 247 | 26.78 | Confirmado em disco: 0 ocorrências de marcadores de corte/omissão, 0 tabelas truncadas e todas as 4 seções finalizadas. |
| `MAPA_ERP_01_BANCO_E_SCHEMA.md` | 835 | 56.49 | Confirmado em disco: 0 ocorrências de truncamento em prosa, 0 tabelas truncadas e todas as 5 seções finalizadas (5 ocorrências literais de spread/parâmetro em assinaturas JS). |
| `MAPA_ERP_02_BACKEND_E_MOTORES.md` | 518 | 75.73 | Confirmado em disco: 0 ocorrências de truncamento em prosa, 0 tabelas truncadas e todas as 6 seções finalizadas (9 ocorrências literais de spread/regex/parâmetros em assinaturas JS). |
| `MAPA_ERP_03_CONTRATOS_API_REST.md` | 355 | 82.80 | Confirmado em disco: 0 seções inacabadas e 0 tabelas truncadas (48 ocorrências literais em exemplos de JSON/rotas/logs no documento). |
| `MAPA_ERP_04_FRONTEND_E_OFFLINE.md` | 504 | 77.11 | Confirmado em disco: 0 seções inacabadas e 0 tabelas truncadas (14 ocorrências literais em snippets/rotas JS e 1 abreviatura pré-existente na lista exemplificativa da L343). |
| `MAPA_ERP_05_MOBILE_ANDROID_E_TESTES.md` | 311 | 53.83 | Confirmado em disco: 0 seções inacabadas e 0 tabelas truncadas (21 ocorrências literais em snippets de código Kotlin/JSON/testes e caminhos). |
