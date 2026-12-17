# Mapeamento Técnico (Parte 1 de 6) — Banco de Dados, Boot & Schema

> **Escopo factual:** Levantamento integral e sem abreviações baseado nos arquivos `src/db.js`, `src/setup.js`, `render.yaml`, `package.json`, `scripts/backup.mjs`, além dos módulos consumidores diretos de boot e configurações (`server.js`, `src/ai.js`, `src/pdf.js`, `src/routing.js`, `src/auth.js`, `src/timezone.js`, `public/app.js`, `public/role.js`).

---

## 1. Runtime, Boot & Persistência

### 1.1 Versão do Node.js e Tipo de Módulo
- **Versão Node exigida (`package.json` → `engines.node`):** `>=22.5.0` (necessária para suporte ao módulo nativo `node:sqlite` / `DatabaseSync`).
- **Sistema de módulos (`package.json` → `type`):** `"module"` (ES Modules).
- **Nome e versão do pacote (`package.json`):** `"name": "xiquim-vargas-erp"`, `"version": "1.8.4"`, `"private": true`.
- **Nota factual de verificação em disco:** Não existem arquivos `.nvmrc` ou `Dockerfile` na raiz do repositório; a restrição de runtime é declarada exclusivamente em `package.json` (`engines.node`) e `render.yaml` (`runtime: node`).

### 1.2 Dependências de `package.json`
- **`dependencies`:** Ausente em `package.json` (zero dependências externas de runtime; a aplicação utiliza apenas APIs nativas do Node.js: `node:http`, `node:crypto`, `node:fs`, `node:path`, `node:child_process`, `node:url`, `node:sqlite`).
- **`devDependencies`:**
  - `"cypress": "^16.1.1"`
  - `"jest": "^30.5.2"`
  - `"start-server-and-test": "^3.0.13"`
  - `"supertest": "^7.3.1"`

### 1.3 Scripts npm (`package.json` → `scripts`)
| Script | Comando literal |
| :--- | :--- |
| `test:api` | `node --experimental-vm-modules ./node_modules/jest/bin/jest.js --coverage` |
| `test:ui` | `node scripts/seed-for-cypress.mjs && start-server-and-test start http-get://localhost:3000/admin.html "cypress run"` |
| `start` | `node server.js` |
| `dev` | `node --watch server.js` |
| `backup` | `node scripts/backup.mjs` |
| `qa:release` | `powershell -NoProfile -ExecutionPolicy Bypass -File scripts/qa_release.ps1` |
| `stress:5000` | `node scripts/stress_5000.mjs` |

### 1.4 Configuração de `render.yaml`
Serviço único definido em `services[0]`:
- **`type`:** `web`
- **`name`:** `xiquim-vargas-erp`
- **`runtime`:** `node`
- **`plan`:** `starter`
- **`buildCommand`:** `npm ci`
- **`startCommand`:** `npm start`
- **`healthCheckPath`:** `/ready`
- **`envVars`:**
  - `NODE_ENV`: `value: production`
  - `JWT_SECRET`: `generateValue: true`
  - `STORAGE_DIR`: `value: /var/data`
  - `PUBLIC_BASE_URL`: `sync: false`
- **`disk`:**
  - `name`: `erp-data`
  - `mountPath`: `/var/data`
  - `sizeGB`: `10`

### 1.5 `ensureStorage()` (`src/db.js`, linhas 6–43)
- `ROOT`: `path.resolve(process.cwd())`
- `STORAGE`: `path.resolve(process.env.STORAGE_DIR || path.join(ROOT, 'storage'))`
- Execução imediata na carga de `src/db.js`:
  1. Cria recursivamente `STORAGE` (`fs.mkdirSync(STORAGE, { recursive: true })`).
  2. Cria recursivamente `path.join(STORAGE, 'pdfs')`.
  3. Cria recursivamente `path.join(STORAGE, 'proofs')`.
  4. Cria recursivamente `path.join(STORAGE, 'product-images')`.
  5. Quando `process.env.NODE_ENV !== 'test'`:
     - **Cópia inicial do banco:** se `path.resolve(ROOT, 'storage', 'xiquim-vargas.db') !== path.resolve(STORAGE, 'xiquim-vargas.db')`, o arquivo empacotado existir em `ROOT/storage/xiquim-vargas.db` e o arquivo de destino ainda **não** existir em `STORAGE/xiquim-vargas.db`, copia via `fs.copyFileSync(bundledDb, targetDb)`.
     - **Cópia inicial das imagens de produtos:** se `path.resolve(ROOT, 'storage', 'product-images') !== path.resolve(STORAGE, 'product-images')`, a pasta empacotada existir em `ROOT/storage/product-images` e a pasta de destino em `STORAGE/product-images` estiver vazia (`existing.length === 0`), copia recursivamente via `fs.cpSync(bundledImages, targetImages, { recursive: true })`.
- **Nota factual de verificação em disco:** `ensureStorage()` não cria os subdiretórios `backups`, `exports`, `store-cover` nem `store-assets` no boot; eles são criados sob demanda quando acionados (`scripts/backup.mjs` cria `backups`; `server.js` cria `exports`, `store-cover` e `store-assets` nas rotas correspondentes). Na inspeção do diretório local `storage/`, existem apenas `exports/`, `pdfs/`, `product-images/`, `proofs/`, `xiquim-vargas.db`, `xiquim-vargas.db-shm` e `xiquim-vargas.db-wal`; os diretórios `backups/`, `store-cover/` e `store-assets/` não existem atualmente em disco local.

### 1.6 Rotina de Backup (`scripts/backup.mjs`) e Agendamento em `server.js`
Execução via `npm run backup` (`node scripts/backup.mjs`) ou processo filho disparado por `scheduleDiskBackup()` em `server.js`:
1. **Diretórios e variáveis:**
   - `ROOT = path.resolve(process.cwd())`
   - `BACKUPS = path.join(STORAGE, 'backups')`
   - `day = new Date().toISOString().slice(0, 10)` (formato UTC `YYYY-MM-DD`)
   - `target = path.join(BACKUPS, day)`
   - `temp = path.join(BACKUPS, '.tmp-' + day + '-' + crypto.randomUUID())`
2. **Preparação e limpeza de temporários:**
   - Garante `BACKUPS` com `fs.mkdirSync(BACKUPS, { recursive: true })`.
   - Remove qualquer diretório órfão em `BACKUPS` cujo nome comece com `.tmp-` (`fs.rmSync(path.join(BACKUPS, entry.name), { recursive: true, force: true })`).
3. **Idempotência diária:**
   - Verifica flag `const force = process.argv.includes('--force')`.
   - Se `target` já existir e `--force` não tiver sido passado, imprime `{"ok":true,"skipped":true,"backup":"YYYY-MM-DD"}` em stdout e encerra com `process.exit(0)`.
4. **Snapshot consistente do SQLite e verificação de integridade:**
   - Cria diretório `temp`.
   - Executa `db.exec("VACUUM INTO '<temp>/xiquim-vargas.db'")` (escapando aspas simples).
   - Abre o arquivo gerado em uma nova instância `new (db.constructor)(database)` e executa `PRAGMA integrity_check`; exige retorno exatamente igual a `'ok'` (senão lança erro) e fecha a instância no bloco `finally`.
5. **Cópia de ativos em disco:**
   - Para cada diretório em `['product-images', 'store-cover', 'proofs', 'pdfs']`: se existir em `STORAGE`, copia recursivamente para `temp/<nome>` via `fs.cpSync(source, destination, { recursive: true, errorOnExist: true })`.
6. **Manifesto SHA-256:**
   - Percorre recursivamente `temp`, coleta todos os arquivos regulares e ordena os caminhos (`files.sort()`).
   - Calcula o hash `sha256` em streaming para cada arquivo e grava `<temp>/manifest.sha256` (com permissão `0o600`), no formato `<hex>  <caminho/relativo>\n`.
7. **Promoção atômica e política de retenção:**
   - Calcula `bytes` (soma do `statSync(file).size` dos arquivos listados antes do manifesto; `files.length + 1` inclui `manifest.sha256`).
   - Se `target` existir (caso `--force`), remove `target` e renomeia `temp` para `target` (`fs.renameSync(temp, target)`).
   - Lista subdiretórios de `BACKUPS` com padrão `/^\d{4}-\d{2}-\d{2}$/`, ordena em ordem decrescente e remove todos a partir do índice 7 (`snapshots.slice(7)`), mantendo os **7 snapshots diários mais recentes**.
   - Em stdout: `{"ok":true,"backup":day,"files":files.length+1,"bytes":bytes}`.
   - Em erro (`catch`): remove `temp`, registra `{"ok":false,"backup":day,"error":error.message}` em stderr e define `process.exitCode = 1`.
8. **Agendamento automático no boot (`server.js`, linhas 2285–2295 e 2305–2307):**
   - Quando `process.env.NODE_ENV !== 'test'` e após `server.listen(PORT)` iniciar: se `process.env.DISABLE_AUTOMATIC_BACKUP !== '1'`, chama `scheduleDiskBackup()`.
   - `scheduleDiskBackup()` dispara `launch()` imediatamente no startup (executando `node scripts/backup.mjs`) e agenda execuções recorrentes diariamente às `03:00:00.000 UTC` (00:00:00 BRT) com timer `.unref()`.

### 1.7 Ordem Exata de Boot (`server.js` + `src/db.js`)
1. `server.js` linha 1: define `process.env.TZ = 'America/Sao_Paulo'`.
2. Avaliação dos imports ES Modules de `server.js` em ordem:
   - Imports nativos (`node:http`, `node:crypto`, `node:fs`, `node:path`, `node:child_process`, `node:url`).
   - `./src/db.js`:
     1. Define `ROOT` e `STORAGE`.
     2. Executa `ensureStorage()` (cria `STORAGE`, `pdfs`, `proofs`, `product-images`; se `NODE_ENV !== 'test'`, copia DB e imagens empacotados caso ausentes no destino).
     3. Abre `export const db = new DatabaseSync(path.join(STORAGE, 'xiquim-vargas.db'))`.
     4. Executa PRAGMAs: `journal_mode=WAL`, `foreign_keys=ON`, `busy_timeout=5000`.
     5. Executa o bloco DDL inicial (`CREATE TABLE IF NOT EXISTS` para as 20 primeiras tabelas + `CREATE INDEX IF NOT EXISTS` para os 17 primeiros índices).
     6. Executa migrações incrementais da camada de endurecimento comercial:
        - `ALTER TABLE clientes ADD COLUMN bairro TEXT` (se ausente).
        - `ALTER TABLE pedidos ADD COLUMN modalidade_entrega TEXT NOT NULL DEFAULT 'RETIRADA' CHECK(modalidade_entrega IN ('ENTREGA','RETIRADA'))` + backfill de `modalidade_entrega` para `'ENTREGA'` quando `origem != 'BALCAO'`.
        - `INSERT OR IGNORE` do cliente fixo `'CLIENTE-BALCAO'` e limpeza de endereço `'Atendimento no balcão'` para `''`.
        - `migrateProdutosSkuNullable()`: se `produtos.sku` tiver `notnull === 1`, recria a tabela via `produtos_new` com `PRAGMA foreign_keys=OFF` / `ON` tornando `sku` anulável e convertendo `''` para `NULL`.
        - `ALTER TABLE` condicionais em `pedidos` (17 colunas), `audit_logs` (`integrity_hash`), `tabela_preco_itens` (`quantidade_minima`), `clientes` (`tabela_preco_individual_id`, `tabela_preco_massa_id`).
        - `DELETE FROM rota_pedidos` para pedidos já cancelados (`cancelled_at IS NOT NULL`).
        - Normalização de caminhos absolutos para relativos a `STORAGE` em `pedidos.pdf_path`, `comprovantes_entrega.arquivo_path` e `produto_imagens.arquivo_path`.
        - `ALTER TABLE` condicionais: `produtos.esgotado`, `produtos.preco_custo`, `pedido_itens.custo_unitario_aplicado`.
     7. Executa segundo bloco DDL (`CREATE TABLE IF NOT EXISTS` para as 11 tabelas adicionais + `CREATE INDEX IF NOT EXISTS` para os 19 índices adicionais) e executa 3 `UPDATE`s em `clientes`:
        - Limpa `vendedor_id` em `'CLIENTE-BALCAO'`.
        - Padroniza `cidade = 'Governador Valadares'` e `estado = 'MG'` em todos os clientes com valor nulo, vazio ou divergente.
        - Backfill de `clientes.vendedor_id` pelo último pedido de `origem = 'VENDEDOR'` para clientes ainda sem vendedor (exceto `'CLIENTE-BALCAO'` e clientes vinculados a `usuario_clientes`).
     8. Executa `migrateBalcaoPendingOrders()` (conclui ou move para separação pedidos `BALCAO` antigos em status `PENDENTE`).
     9. Executa `migrateCleanCatalogFields()` (limpeza única protegida pela chave `migration.clean_catalog_fields_v1` em `configuracoes`).
   - `./src/timezone.js`, `./src/setup.js`, `./src/auth.js` (em `auth.js`, lança erro imediatamente se `NODE_ENV === 'production'` e `JWT_SECRET` for `'dev-xiquim-vargas-change-me'`), `./src/pdf.js`, `./src/security.js`, `./src/ai.js` (conexão read-only é lazy via `getAiReadOnlyDb()`), `./src/routing.js`.
3. Execução do corpo top-level de `server.js`:
   - Validação de `JWT_SECRET` em `NODE_ENV === 'production'`.
   - Registro do callback SSE via `setAuditCallback((action, entity, entityId, after) => { /* broadcastEvent */ })`.
   - `UPDATE pedidos SET pagamento_status='NAO_RECEBIDO' WHERE origem='WEB'` (em `try/catch`).
   - Inicialização dos 2 timers `setInterval` `.unref()` (ping SSE a cada 25s; limpeza de `sseTickets`, `loginAttempts` e `apiBuckets` a cada 120s).
   - Criação do servidor HTTP (`http.createServer`) e registro do handler de erro (`EADDRINUSE` encerra com código 1).
   - Se `NODE_ENV !== 'test'`: `server.listen(PORT)` e chamada de `scheduleDiskBackup()` (exceto se `DISABLE_AUTOMATIC_BACKUP === '1'`).
   - Registro dos handlers `SIGINT` e `SIGTERM` (`shutdown`: encerra backup ativo, executa `PRAGMA wal_checkpoint(TRUNCATE)`, fecha servidor HTTP e executa `db.close()`).

---

## 2. PRAGMAs & Migrações Automáticas

### 2.1 PRAGMAs Executados na Abertura e Ciclo de Vida
| PRAGMA | Local | Momento | Finalidade |
| :--- | :--- | :--- | :--- |
| `PRAGMA journal_mode=WAL;` | `src/db.js:45` | Abertura de `db` no boot | Ativa Write-Ahead Logging para leitura/escrita concorrente. |
| `PRAGMA foreign_keys=ON;` | `src/db.js:45` | Abertura de `db` no boot | Ativa verificação de chaves estrangeiras na conexão principal. |
| `PRAGMA busy_timeout=5000;` | `src/db.js:45` | Abertura de `db` no boot | Aguarda até 5000 ms antes de retornar `SQLITE_BUSY`. |
| `PRAGMA table_info(${table})` | `src/db.js:72` (`hasColumn`) e `src/db.js:82` (`migrateProdutosSkuNullable`) | Migrações incrementais no boot | Inspeciona existência e nulabilidade (`notnull`) de colunas antes de migrar. |
| `PRAGMA foreign_keys=OFF` / `PRAGMA foreign_keys=ON` | `src/db.js:86`, `src/db.js:114` | Dentro de `migrateProdutosSkuNullable()` | Desliga FKs temporariamente durante `DROP TABLE produtos` / `RENAME` e religa no `finally`. |
| `PRAGMA busy_timeout=5000;` | `src/ai.js:17` | Lazy em `getAiReadOnlyDb()` | Define timeout de espera na conexão secundária `{ readOnly: true }` da IA. |
| `PRAGMA integrity_check` | `scripts/backup.mjs:20` | Após `VACUUM INTO` no backup | Valida integridade estrutural do arquivo SQLite copiado. |
| `PRAGMA wal_checkpoint(TRUNCATE)` | `server.js:2308` | Handler `shutdown(signal)` (`SIGINT`/`SIGTERM`) | Consolida e trunca o arquivo `-wal` antes de fechar o banco (`db.close()`). |

### 2.2 Migrações Automáticas e `ALTER TABLE` em `src/db.js`
1. **`clientes.bairro` (`src/db.js:73`):**
   - Condição: `!hasColumn('clientes', 'bairro')`
   - Ação: `ALTER TABLE clientes ADD COLUMN bairro TEXT`
2. **`pedidos.modalidade_entrega` (`src/db.js:74-77`):**
   - Condição: `!hasColumn('pedidos', 'modalidade_entrega')`
   - Ação: `ALTER TABLE pedidos ADD COLUMN modalidade_entrega TEXT NOT NULL DEFAULT 'RETIRADA' CHECK(modalidade_entrega IN ('ENTREGA','RETIRADA'))` seguido de `UPDATE pedidos SET modalidade_entrega=CASE WHEN origem='BALCAO' THEN 'RETIRADA' ELSE 'ENTREGA' END WHERE modalidade_entrega='RETIRADA'`
3. **Cliente padrão de balcão (`src/db.js:78-79`):**
   - `INSERT OR IGNORE INTO clientes(id,razao_social,nome_fantasia,cnpj_cpf,endereco,ativo) VALUES('CLIENTE-BALCAO','Cliente Balcão','Cliente Balcão','TEMP-CLIENTE-BALCAO','Atendimento no balcão',1)`
   - `UPDATE clientes SET endereco='' WHERE id='CLIENTE-BALCAO' AND endereco='Atendimento no balcão'`
4. **`migrateProdutosSkuNullable()` (`src/db.js:81-117`):**
   - Condição: coluna `sku` de `produtos` possui `Number(sku.notnull) === 1`.
   - Ação: desliga `foreign_keys`, cria `produtos_new` (com `sku TEXT UNIQUE` anulável e preservando `esgotado` se já existente), copia registros convertendo `NULLIF(TRIM(sku), '')`, executa `DROP TABLE produtos`, renomeia `produtos_new` para `produtos` e religa `foreign_keys`.
   - **Nota técnica:** quando essa migração ocorre em um banco legado, `DROP TABLE produtos` remove `idx_produtos_nome`, `idx_produtos_barcode` e `idx_produtos_categoria`, que serão recriados na próxima inicialização pelas cláusulas `CREATE INDEX IF NOT EXISTS` da linha 68.
5. **Colunas adicionadas em `pedidos` (`src/db.js:119-135`):**
   - `subtotal_bruto REAL NOT NULL DEFAULT 0`
   - `desconto_tipo TEXT NOT NULL DEFAULT 'VALOR'`
   - `desconto_valor REAL NOT NULL DEFAULT 0`
   - `forma_pagamento TEXT`
   - `pagamento_status TEXT NOT NULL DEFAULT 'NAO_RECEBIDO'`
   - `valor_recebido REAL`
   - `troco REAL`
   - `cartao_modalidade TEXT`
   - `parcelas INTEGER`
   - `pdf_status TEXT NOT NULL DEFAULT 'PENDING'`
   - `pdf_error TEXT`
   - `cancelled_at TEXT`
   - `cancelled_by TEXT REFERENCES usuarios(id)`
   - `cancel_reason TEXT`
   - `cancelled_snapshot_json TEXT`
   - `origem_lat REAL`
   - `origem_lng REAL`
6. **`audit_logs.integrity_hash` (`src/db.js:136`):**
   - Condição: `!hasColumn('audit_logs', 'integrity_hash')`
   - Ação: `ALTER TABLE audit_logs ADD COLUMN integrity_hash TEXT`
7. **`tabela_preco_itens.quantidade_minima` (`src/db.js:137`):**
   - Condição: `!hasColumn('tabela_preco_itens', 'quantidade_minima')`
   - Ação: `ALTER TABLE tabela_preco_itens ADD COLUMN quantidade_minima INTEGER NOT NULL DEFAULT 1`
8. **`clientes.tabela_preco_individual_id` e `clientes.tabela_preco_massa_id` (`src/db.js:138-139`):**
   - `ALTER TABLE clientes ADD COLUMN tabela_preco_individual_id TEXT REFERENCES tabelas_preco(id)`
   - `ALTER TABLE clientes ADD COLUMN tabela_preco_massa_id TEXT REFERENCES tabelas_preco(id)`
9. **Saneamento de rotas e caminhos relativos (`src/db.js:140-141`):**
   - `DELETE FROM rota_pedidos WHERE pedido_id IN (SELECT id FROM pedidos WHERE cancelled_at IS NOT NULL)`
   - Converte caminhos absolutos dentro de `STORAGE` para caminhos relativos com `/` em `pedidos.pdf_path`, `comprovantes_entrega.arquivo_path` e `produto_imagens.arquivo_path`.
10. **Colunas de esgotamento e custo (`src/db.js:142-144`):**
    - `produtos.esgotado`: `ALTER TABLE produtos ADD COLUMN esgotado INTEGER NOT NULL DEFAULT 0`
    - `produtos.preco_custo`: `ALTER TABLE produtos ADD COLUMN preco_custo REAL NOT NULL DEFAULT 0`
    - `pedido_itens.custo_unitario_aplicado`: `ALTER TABLE pedido_itens ADD COLUMN custo_unitario_aplicado REAL NOT NULL DEFAULT 0`
11. **Saneamento de `clientes` (`src/db.js:268-284`):**
    - `UPDATE clientes SET vendedor_id = NULL WHERE id = 'CLIENTE-BALCAO' AND vendedor_id IS NOT NULL`
    - `UPDATE clientes SET cidade = 'Governador Valadares', estado = 'MG' WHERE cidade IS NULL OR TRIM(cidade) = '' OR cidade != 'Governador Valadares' OR estado IS NULL OR TRIM(estado) = '' OR estado != 'MG'`
    - Backfill de `vendedor_id` para clientes sem vendedor (exceto `CLIENTE-BALCAO` e clientes em `usuario_clientes`) a partir do último pedido de `origem = 'VENDEDOR'` cujo `operador_id` pertença a um usuário com `role = 'seller'`.
12. **`migrateBalcaoPendingOrders()` (`src/db.js:296-319`):**
    - Seleciona pedidos `origem='BALCAO' AND status='PENDENTE' AND cancelled_at IS NULL`.
    - Se `modalidade_entrega === 'ENTREGA'`: atualiza `status='SEPARACAO'`.
    - Caso contrário (`RETIRADA`): atualiza `status='CONCLUIDO'`, reduz `estoque.quantidade_reservada = MAX(0, quantidade_reservada - quantidade)` e insere movimentação `SAIDA_VENDA` (quantidade negativa `-it.quantidade`, mantendo `quantidade_anterior` e `quantidade_posterior` iguais a `st.quantidade_disponivel`).
13. **`migrateCleanCatalogFields()` (`src/db.js:321-348`):**
    - Verifica em `configuracoes` a chave `'migration.clean_catalog_fields_v1'`.
    - Se inexistente, dentro de `tx()`: define `sku = NULL`, `codigo_barras = NULL`, `marca = NULL`, `sabor = NULL`, `tamanho = NULL`, `descricao = NULL` em todos os registros de `produtos` (preservando `preco_base`, `foto_url`, `estoque`) e grava `'migration.clean_catalog_fields_v1' = '1'` em `configuracoes`.

---

## 3. DDL Consolidado (100% das 31 Tabelas)

> As tabelas abaixo refletem o estado final consolidado após a criação inicial e todas as migrações automáticas de `src/db.js`. Na atualização da Vitrine Aberta (`v1.8.37`), `src/db.js` permaneceu **100% Zero-DDL**, sem alterações de schema, colunas ou índices.

### 3.1 `usuarios`
- **Origem:** `src/db.js:48`
- **Uso:** Contas de acesso ao ERP e Loja Online (`admin`, `seller`, `cashier`, `driver`, `web_client`).

| Coluna | Tipo | Constraints |
| :--- | :--- | :--- |
| `id` | `TEXT` | `PRIMARY KEY` |
| `nome` | `TEXT` | `NOT NULL` |
| `email` | `TEXT` | `UNIQUE`, `NOT NULL` |
| `senha_hash` | `TEXT` | `NOT NULL` |
| `role` | `TEXT` | `NOT NULL`, `CHECK(role IN ('admin','seller','cashier','driver','web_client'))` |
| `ativo` | `INTEGER` | `NOT NULL`, `DEFAULT 1` |
| `telefone` | `TEXT` | — |
| `created_at` | `TEXT` | `NOT NULL`, `DEFAULT CURRENT_TIMESTAMP` |
| `updated_at` | `TEXT` | `NOT NULL`, `DEFAULT CURRENT_TIMESTAMP` |

### 3.2 `categorias`
- **Origem:** `src/db.js:49`
- **Uso:** Categorias principais do catálogo de produtos.

| Coluna | Tipo | Constraints |
| :--- | :--- | :--- |
| `id` | `TEXT` | `PRIMARY KEY` |
| `nome` | `TEXT` | `NOT NULL` |
| `slug` | `TEXT` | `UNIQUE`, `NOT NULL` |
| `descricao` | `TEXT` | — |
| `ordem` | `INTEGER` | `DEFAULT 0` |
| `ativo` | `INTEGER` | `NOT NULL`, `DEFAULT 1` |
| `created_at` | `TEXT` | `NOT NULL`, `DEFAULT CURRENT_TIMESTAMP` |

### 3.3 `subcategorias`
- **Origem:** `src/db.js:50`
- **Constraints de tabela:** `UNIQUE(categoria_id, slug)`
- **Uso:** Subdivisões hierárquicas vinculadas a uma categoria pai.

| Coluna | Tipo | Constraints |
| :--- | :--- | :--- |
| `id` | `TEXT` | `PRIMARY KEY` |
| `categoria_id` | `TEXT` | `NOT NULL`, `REFERENCES categorias(id)` |
| `nome` | `TEXT` | `NOT NULL` |
| `slug` | `TEXT` | `NOT NULL` |
| `ordem` | `INTEGER` | `DEFAULT 0` |
| `ativo` | `INTEGER` | `NOT NULL`, `DEFAULT 1` |

### 3.4 `produtos`
- **Origem:** `src/db.js:51` + `migrateProdutosSkuNullable()` (`src/db.js:81-117`) + `ALTER TABLE` (`src/db.js:142-143`)
- **Uso:** Cadastro mestre de produtos do ERP e catálogo web, incluindo preço base, preço de custo atual e flag de esgotado.

| Coluna | Tipo | Constraints |
| :--- | :--- | :--- |
| `id` | `TEXT` | `PRIMARY KEY` |
| `nome` | `TEXT` | `NOT NULL` |
| `sku` | `TEXT` | `UNIQUE` (anulável após `migrateProdutosSkuNullable()`; no DDL original da linha 51 é `UNIQUE NOT NULL`) |
| `codigo_barras` | `TEXT` | `UNIQUE` |
| `marca` | `TEXT` | — |
| `sabor` | `TEXT` | — |
| `tamanho` | `TEXT` | — |
| `unidade` | `TEXT` | — |
| `descricao` | `TEXT` | — |
| `foto_url` | `TEXT` | — |
| `categoria_id` | `TEXT` | `REFERENCES categorias(id)` |
| `subcategoria_id` | `TEXT` | `REFERENCES subcategorias(id)` |
| `preco_base` | `REAL` | `NOT NULL`, `DEFAULT 0` |
| `ativo` | `INTEGER` | `NOT NULL`, `DEFAULT 1` |
| `created_at` | `TEXT` | `NOT NULL`, `DEFAULT CURRENT_TIMESTAMP` |
| `updated_at` | `TEXT` | `NOT NULL`, `DEFAULT CURRENT_TIMESTAMP` |
| `esgotado` | `INTEGER` | `NOT NULL`, `DEFAULT 0` (adicionada via `ALTER TABLE` na linha 142) |
| `preco_custo` | `REAL` | `NOT NULL`, `DEFAULT 0` (adicionada via `ALTER TABLE` na linha 143) |

### 3.5 `estoque`
- **Origem:** `src/db.js:52`
- **Uso:** Saldo atual disponível, reservado (pedidos não concluídos) e estoque mínimo por produto (relação 1:1 com `produtos`).

| Coluna | Tipo | Constraints |
| :--- | :--- | :--- |
| `produto_id` | `TEXT` | `PRIMARY KEY`, `REFERENCES produtos(id)` |
| `quantidade_disponivel` | `INTEGER` | `NOT NULL`, `DEFAULT 0` |
| `quantidade_reservada` | `INTEGER` | `NOT NULL`, `DEFAULT 0` |
| `estoque_minimo` | `INTEGER` | `NOT NULL`, `DEFAULT 0` |
| `updated_at` | `TEXT` | `NOT NULL`, `DEFAULT CURRENT_TIMESTAMP` |

### 3.6 `movimentacoes_estoque`
- **Origem:** `src/db.js:53`
- **Uso:** Razão/histórico imutável de entradas, reservas, saídas de venda e ajustes manuais de estoque.

| Coluna | Tipo | Constraints |
| :--- | :--- | :--- |
| `id` | `TEXT` | `PRIMARY KEY` |
| `produto_id` | `TEXT` | `NOT NULL`, `REFERENCES produtos(id)` |
| `tipo` | `TEXT` | `NOT NULL` |
| `quantidade` | `INTEGER` | `NOT NULL` |
| `quantidade_anterior` | `INTEGER` | `NOT NULL` |
| `quantidade_posterior` | `INTEGER` | `NOT NULL` |
| `operador_id` | `TEXT` | `REFERENCES usuarios(id)` |
| `observacao` | `TEXT` | — |
| `created_at` | `TEXT` | `NOT NULL`, `DEFAULT CURRENT_TIMESTAMP` |

### 3.7 `tabelas_preco`
- **Origem:** `src/db.js:54`
- **Uso:** Cabeçalho das tabelas de preços comerciais diferenciadas (aplicação individual, por canal ou em massa).

| Coluna | Tipo | Constraints |
| :--- | :--- | :--- |
| `id` | `TEXT` | `PRIMARY KEY` |
| `nome` | `TEXT` | `NOT NULL` |
| `ativo` | `INTEGER` | `NOT NULL`, `DEFAULT 1` |
| `created_at` | `TEXT` | `NOT NULL`, `DEFAULT CURRENT_TIMESTAMP` |

### 3.8 `tabela_preco_itens`
- **Origem:** `src/db.js:55` + `ALTER TABLE` (`src/db.js:137`)
- **Constraints de tabela:** `UNIQUE(tabela_id, produto_id)`
- **Uso:** Preço específico e quantidade mínima por produto dentro de cada tabela de preço.

| Coluna | Tipo | Constraints |
| :--- | :--- | :--- |
| `id` | `TEXT` | `PRIMARY KEY` |
| `tabela_id` | `TEXT` | `NOT NULL`, `REFERENCES tabelas_preco(id)` |
| `produto_id` | `TEXT` | `NOT NULL`, `REFERENCES produtos(id)` |
| `preco` | `REAL` | `NOT NULL` |
| `quantidade_minima` | `INTEGER` | `DEFAULT 1` (no `CREATE TABLE` da linha 55; bancos pré-existentes sem a coluna recebem `INTEGER NOT NULL DEFAULT 1` na linha 137) |

### 3.9 `clientes`
- **Origem:** `src/db.js:56` + `ALTER TABLE` (`src/db.js:73`, `src/db.js:138`, `src/db.js:139`)
- **Uso:** Carteira de clientes B2B/B2C, incluindo registro reservado `'CLIENTE-BALCAO'`, coordenadas geográficas, carteira de vendedor e precedência de tabelas de preço (`individual` > `massa` > `tabela_preco_id`).

| Coluna | Tipo | Constraints |
| :--- | :--- | :--- |
| `id` | `TEXT` | `PRIMARY KEY` |
| `razao_social` | `TEXT` | `NOT NULL` |
| `nome_fantasia` | `TEXT` | — |
| `cnpj_cpf` | `TEXT` | `UNIQUE`, `NOT NULL` |
| `email` | `TEXT` | — |
| `telefone` | `TEXT` | — |
| `endereco` | `TEXT` | `NOT NULL` |
| `cidade` | `TEXT` | — |
| `estado` | `TEXT` | — |
| `cep` | `TEXT` | — |
| `latitude` | `REAL` | — |
| `longitude` | `REAL` | — |
| `tabela_preco_id` | `TEXT` | `REFERENCES tabelas_preco(id)` |
| `vendedor_id` | `TEXT` | `REFERENCES usuarios(id)` |
| `ativo` | `INTEGER` | `NOT NULL`, `DEFAULT 1` |
| `created_at` | `TEXT` | `NOT NULL`, `DEFAULT CURRENT_TIMESTAMP` |
| `updated_at` | `TEXT` | `NOT NULL`, `DEFAULT CURRENT_TIMESTAMP` |
| `bairro` | `TEXT` | — (adicionada via `ALTER TABLE` na linha 73) |
| `tabela_preco_individual_id` | `TEXT` | `REFERENCES tabelas_preco(id)` (adicionada via `ALTER TABLE` na linha 138) |
| `tabela_preco_massa_id` | `TEXT` | `REFERENCES tabelas_preco(id)` (adicionada via `ALTER TABLE` na linha 139) |

### 3.10 `pedidos`
- **Origem:** `src/db.js:57` + `ALTER TABLE` (`src/db.js:75`, `src/db.js:119-135`)
- **Uso:** Pedidos de venda dos canais `WEB`, `VENDEDOR` e `BALCAO`, com máquina de estados, pagamento, entrega/retirada, geração de PDF, cancelamento com snapshot e geolocalização de origem.

| Coluna | Tipo | Constraints |
| :--- | :--- | :--- |
| `id` | `TEXT` | `PRIMARY KEY` |
| `numero` | `TEXT` | `UNIQUE`, `NOT NULL` |
| `cliente_id` | `TEXT` | `NOT NULL`, `REFERENCES clientes(id)` |
| `operador_id` | `TEXT` | `REFERENCES usuarios(id)` |
| `origem` | `TEXT` | `NOT NULL`, `CHECK(origem IN ('WEB','VENDEDOR','BALCAO'))` |
| `status` | `TEXT` | `NOT NULL`, `CHECK(status IN ('PENDENTE','SEPARACAO','ROTA','CONCLUIDO'))` |
| `total` | `REAL` | `NOT NULL`, `DEFAULT 0` |
| `pdf_path` | `TEXT` | — |
| `observacoes` | `TEXT` | — |
| `created_at` | `TEXT` | `NOT NULL`, `DEFAULT CURRENT_TIMESTAMP` |
| `updated_at` | `TEXT` | `NOT NULL`, `DEFAULT CURRENT_TIMESTAMP` |
| `modalidade_entrega` | `TEXT` | `NOT NULL`, `DEFAULT 'RETIRADA'`, `CHECK(modalidade_entrega IN ('ENTREGA','RETIRADA'))` (linha 75) |
| `subtotal_bruto` | `REAL` | `NOT NULL`, `DEFAULT 0` (linha 119) |
| `desconto_tipo` | `TEXT` | `NOT NULL`, `DEFAULT 'VALOR'` (linha 120) |
| `desconto_valor` | `REAL` | `NOT NULL`, `DEFAULT 0` (linha 121) |
| `forma_pagamento` | `TEXT` | — (linha 122) |
| `pagamento_status` | `TEXT` | `NOT NULL`, `DEFAULT 'NAO_RECEBIDO'` (linha 123) |
| `valor_recebido` | `REAL` | — (linha 124) |
| `troco` | `REAL` | — (linha 125) |
| `cartao_modalidade` | `TEXT` | — (linha 126) |
| `parcelas` | `INTEGER` | — (linha 127) |
| `pdf_status` | `TEXT` | `NOT NULL`, `DEFAULT 'PENDING'` (linha 128) |
| `pdf_error` | `TEXT` | — (linha 129) |
| `cancelled_at` | `TEXT` | — (linha 130) |
| `cancelled_by` | `TEXT` | `REFERENCES usuarios(id)` (linha 131) |
| `cancel_reason` | `TEXT` | — (linha 132) |
| `cancelled_snapshot_json` | `TEXT` | — (linha 133) |
| `origem_lat` | `REAL` | — (linha 134) |
| `origem_lng` | `REAL` | — (linha 135) |

### 3.11 `pedido_itens`
- **Origem:** `src/db.js:58` + `ALTER TABLE` (`src/db.js:144`)
- **Uso:** Itens de linha de cada pedido com snapshot do preço aplicado, subtotal e custo unitário no momento da venda.

| Coluna | Tipo | Constraints |
| :--- | :--- | :--- |
| `id` | `TEXT` | `PRIMARY KEY` |
| `pedido_id` | `TEXT` | `NOT NULL`, `REFERENCES pedidos(id) ON DELETE CASCADE` |
| `produto_id` | `TEXT` | `NOT NULL`, `REFERENCES produtos(id)` |
| `quantidade` | `INTEGER` | `NOT NULL` |
| `preco_unitario_aplicado` | `REAL` | `NOT NULL` |
| `subtotal` | `REAL` | `NOT NULL` |
| `custo_unitario_aplicado` | `REAL` | `NOT NULL`, `DEFAULT 0` (adicionada via `ALTER TABLE` na linha 144) |

### 3.12 `rotas_logistica`
- **Origem:** `src/db.js:59`
- **Uso:** Viagens/romaneios de entrega atribuídos a motoristas com sequência otimizada, distância total e tempo estimado.

| Coluna | Tipo | Constraints |
| :--- | :--- | :--- |
| `id` | `TEXT` | `PRIMARY KEY` |
| `motorista_id` | `TEXT` | `REFERENCES usuarios(id)` |
| `data` | `TEXT` | `NOT NULL` |
| `status` | `TEXT` | `NOT NULL`, `DEFAULT 'PLANEJADA'` |
| `sequencia_json` | `TEXT` | `NOT NULL`, `DEFAULT '[]'` |
| `distance_km` | `REAL` | — |
| `estimated_minutes` | `INTEGER` | — |
| `created_at` | `TEXT` | `NOT NULL`, `DEFAULT CURRENT_TIMESTAMP` |
| `updated_at` | `TEXT` | `NOT NULL`, `DEFAULT CURRENT_TIMESTAMP` |

### 3.13 `rota_pedidos`
- **Origem:** `src/db.js:60`
- **Constraints de tabela:** `PRIMARY KEY(rota_id, pedido_id)`
- **Uso:** Tabela associativa ordenada entre `rotas_logistica` e `pedidos`.

| Coluna | Tipo | Constraints |
| :--- | :--- | :--- |
| `rota_id` | `TEXT` | `NOT NULL`, `REFERENCES rotas_logistica(id) ON DELETE CASCADE`, compõe `PRIMARY KEY(rota_id, pedido_id)` |
| `pedido_id` | `TEXT` | `NOT NULL`, `REFERENCES pedidos(id)`, compõe `PRIMARY KEY(rota_id, pedido_id)` |
| `ordem` | `INTEGER` | `NOT NULL` |

### 3.14 `comprovantes_entrega`
- **Origem:** `src/db.js:61`
- **Uso:** Metadados dos comprovantes fotográficos de entrega enviados pelo motorista (`STORAGE/proofs`).

| Coluna | Tipo | Constraints |
| :--- | :--- | :--- |
| `id` | `TEXT` | `PRIMARY KEY` |
| `pedido_id` | `TEXT` | `NOT NULL`, `REFERENCES pedidos(id)` |
| `motorista_id` | `TEXT` | `NOT NULL`, `REFERENCES usuarios(id)` |
| `arquivo_path` | `TEXT` | `NOT NULL` |
| `created_at` | `TEXT` | `NOT NULL`, `DEFAULT CURRENT_TIMESTAMP` |

### 3.15 `audit_logs`
- **Origem:** `src/db.js:62` + `ALTER TABLE` (`src/db.js:136`)
- **Uso:** Trilha de auditoria encadeada por hash SHA-256 (`integrity_hash` calculado sobre `prev` + payload) de todas as mutações do sistema.

| Coluna | Tipo | Constraints |
| :--- | :--- | :--- |
| `id` | `TEXT` | `PRIMARY KEY` |
| `user_id` | `TEXT` | `REFERENCES usuarios(id)` |
| `action` | `TEXT` | `NOT NULL` |
| `entity` | `TEXT` | `NOT NULL` |
| `entity_id` | `TEXT` | — |
| `before_json` | `TEXT` | — |
| `after_json` | `TEXT` | — |
| `ip` | `TEXT` | — |
| `user_agent` | `TEXT` | — |
| `created_at` | `TEXT` | `NOT NULL`, `DEFAULT CURRENT_TIMESTAMP` |
| `integrity_hash` | `TEXT` | — (adicionada via `ALTER TABLE` na linha 136) |

### 3.16 `configuracoes`
- **Origem:** `src/db.js:63`
- **Uso:** Dicionário chave-valor persistente de parâmetros operacionais, identidade visual da loja, coordenadas do depósito, roteirização, API keys, rotas de vendedores e sentinelas de setup/migração.

| Coluna | Tipo | Constraints |
| :--- | :--- | :--- |
| `chave` | `TEXT` | `PRIMARY KEY` |
| `valor` | `TEXT` | `NOT NULL` |
| `updated_at` | `TEXT` | `NOT NULL`, `DEFAULT CURRENT_TIMESTAMP` |

### 3.17 `produto_imagens`
- **Origem:** `src/db.js:64`
- **Constraints de tabela:** `UNIQUE(produto_id, arquivo_path)`
- **Uso:** Galeria de imagens por produto armazenada em `STORAGE/product-images/<produto_id>/`.

| Coluna | Tipo | Constraints |
| :--- | :--- | :--- |
| `id` | `TEXT` | `PRIMARY KEY` |
| `produto_id` | `TEXT` | `NOT NULL`, `REFERENCES produtos(id) ON DELETE CASCADE` |
| `arquivo_path` | `TEXT` | `NOT NULL` |
| `mime_type` | `TEXT` | `NOT NULL` |
| `tamanho_bytes` | `INTEGER` | `NOT NULL` |
| `principal` | `INTEGER` | `NOT NULL`, `DEFAULT 0` |
| `ordem` | `INTEGER` | `NOT NULL`, `DEFAULT 0` |
| `created_at` | `TEXT` | `NOT NULL`, `DEFAULT CURRENT_TIMESTAMP` |

### 3.18 `promocoes`
- **Origem:** `src/db.js:65`
- **Uso:** Ofertas promocionais temporárias ou contínuas por produto (têm precedência sobre `preco_base`, mas tabelas de preço do cliente têm precedência em `priceFor()`).

| Coluna | Tipo | Constraints |
| :--- | :--- | :--- |
| `id` | `TEXT` | `PRIMARY KEY` |
| `produto_id` | `TEXT` | `NOT NULL`, `REFERENCES produtos(id) ON DELETE CASCADE` |
| `nome` | `TEXT` | `NOT NULL` |
| `preco_promocional` | `REAL` | `NOT NULL` |
| `inicio` | `TEXT` | — |
| `termino` | `TEXT` | — |
| `ativo` | `INTEGER` | `NOT NULL`, `DEFAULT 1` |
| `created_at` | `TEXT` | `NOT NULL`, `DEFAULT CURRENT_TIMESTAMP` |
| `updated_at` | `TEXT` | `NOT NULL`, `DEFAULT CURRENT_TIMESTAMP` |

### 3.19 `usuario_clientes`
- **Origem:** `src/db.js:66`
- **Uso:** Vínculo 1:1 entre usuário da Loja Online (`role = 'web_client'`) e seu registro em `clientes`.

| Coluna | Tipo | Constraints |
| :--- | :--- | :--- |
| `usuario_id` | `TEXT` | `PRIMARY KEY`, `REFERENCES usuarios(id) ON DELETE CASCADE` |
| `cliente_id` | `TEXT` | `UNIQUE`, `NOT NULL`, `REFERENCES clientes(id) ON DELETE CASCADE` |
| `created_at` | `TEXT` | `NOT NULL`, `DEFAULT CURRENT_TIMESTAMP` |

### 3.20 `pedido_retornos`
- **Origem:** `src/db.js:67`
- **Uso:** Registro de ocorrências/devoluções de entrega não concluída em rota, retornando o pedido ao status `SEPARACAO`.

| Coluna | Tipo | Constraints |
| :--- | :--- | :--- |
| `id` | `TEXT` | `PRIMARY KEY` |
| `pedido_id` | `TEXT` | `NOT NULL`, `REFERENCES pedidos(id) ON DELETE CASCADE` |
| `rota_id` | `TEXT` | `REFERENCES rotas_logistica(id) ON DELETE SET NULL` |
| `motorista_id` | `TEXT` | `REFERENCES usuarios(id) ON DELETE SET NULL` |
| `motivo` | `TEXT` | `NOT NULL` |
| `descricao` | `TEXT` | — |
| `created_at` | `TEXT` | `NOT NULL`, `DEFAULT CURRENT_TIMESTAMP` |

### 3.21 `rotas_config`
- **Origem:** `src/db.js:147`
- **Uso:** Cadastro estruturado de rotas comerciais semanais (segunda a sábado, dias `1..6`) para atendimento de vendedores.

| Coluna | Tipo | Constraints |
| :--- | :--- | :--- |
| `id` | `TEXT` | `PRIMARY KEY` |
| `nome` | `TEXT` | `NOT NULL` |
| `dia_semana` | `INTEGER` | `NOT NULL`, `CHECK(dia_semana BETWEEN 1 AND 6)` |
| `ativo` | `INTEGER` | `NOT NULL`, `DEFAULT 1` |
| `created_at` | `TEXT` | `NOT NULL`, `DEFAULT CURRENT_TIMESTAMP` |
| `updated_at` | `TEXT` | `NOT NULL`, `DEFAULT CURRENT_TIMESTAMP` |

### 3.22 `rota_bairros`
- **Origem:** `src/db.js:148`
- **Constraints de tabela:** `UNIQUE(rota_config_id, bairro)`
- **Uso:** Lista ordenada de bairros associados a cada `rotas_config`.

| Coluna | Tipo | Constraints |
| :--- | :--- | :--- |
| `id` | `TEXT` | `PRIMARY KEY` |
| `rota_config_id` | `TEXT` | `NOT NULL`, `REFERENCES rotas_config(id) ON DELETE CASCADE` |
| `bairro` | `TEXT` | `NOT NULL` |
| `ordem` | `INTEGER` | `NOT NULL`, `DEFAULT 1` |

### 3.23 `vendedor_rotas`
- **Origem:** `src/db.js:149`
- **Constraints de tabela:** `PRIMARY KEY(vendedor_id, dia_semana)`
- **Uso:** Atribuição de um vendedor (`usuarios`) a uma `rotas_config` por dia da semana (`1..6`).

| Coluna | Tipo | Constraints |
| :--- | :--- | :--- |
| `vendedor_id` | `TEXT` | `NOT NULL`, `REFERENCES usuarios(id) ON DELETE CASCADE`, compõe `PRIMARY KEY(vendedor_id, dia_semana)` |
| `rota_config_id` | `TEXT` | `NOT NULL`, `REFERENCES rotas_config(id) ON DELETE CASCADE` |
| `dia_semana` | `INTEGER` | `NOT NULL`, `CHECK(dia_semana BETWEEN 1 AND 6)`, compõe `PRIMARY KEY(vendedor_id, dia_semana)` |

### 3.24 `produto_custos_historico`
- **Origem:** `src/db.js:156-166`
- **Uso:** Série histórica temporal (SCD Tipo 2 via `data_inicio` / `data_fim IS NULL`) das alterações de `preco_custo` de cada produto.

| Coluna | Tipo | Constraints |
| :--- | :--- | :--- |
| `id` | `TEXT` | `PRIMARY KEY` |
| `produto_id` | `TEXT` | `NOT NULL`, `REFERENCES produtos(id) ON DELETE CASCADE` |
| `custo` | `REAL` | `NOT NULL` |
| `tipo_ajuste` | `TEXT` | `NOT NULL`, `CHECK(tipo_ajuste IN ('COMPRA','AJUSTE_MANUAL','INVENTARIO','INICIAL'))` |
| `origem_id` | `TEXT` | — |
| `motivo` | `TEXT` | — |
| `data_inicio` | `TEXT` | `NOT NULL`, `DEFAULT CURRENT_TIMESTAMP` |
| `data_fim` | `TEXT` | — |
| `usuario_id` | `TEXT` | `REFERENCES usuarios(id)` |

### 3.25 `idempotency_keys`
- **Origem:** `src/db.js:171-175`
- **Constraints de tabela:** `UNIQUE(user_id, route, key_value)`
- **Uso:** Armazenamento de respostas idempotentes para requisições com cabeçalho `Idempotency-Key` (ex.: upload de comprovante).

| Coluna | Tipo | Constraints |
| :--- | :--- | :--- |
| `id` | `TEXT` | `PRIMARY KEY` |
| `user_id` | `TEXT` | `NOT NULL`, `REFERENCES usuarios(id)` |
| `route` | `TEXT` | `NOT NULL` |
| `key_value` | `TEXT` | `NOT NULL` |
| `response_status` | `INTEGER` | `NOT NULL` |
| `response_json` | `TEXT` | `NOT NULL` |
| `created_at` | `TEXT` | `NOT NULL`, `DEFAULT CURRENT_TIMESTAMP` |

### 3.26 `system_events`
- **Origem:** `src/db.js:176-179`
- **Uso:** Registro persistente de eventos e erros de requisições HTTP (`event(level, event, message, metadata, requestId)` em `server.js`).

| Coluna | Tipo | Constraints |
| :--- | :--- | :--- |
| `id` | `TEXT` | `PRIMARY KEY` |
| `level` | `TEXT` | `NOT NULL` |
| `event` | `TEXT` | `NOT NULL` |
| `request_id` | `TEXT` | — |
| `message` | `TEXT` | — |
| `metadata_json` | `TEXT` | — |
| `created_at` | `TEXT` | `NOT NULL`, `DEFAULT CURRENT_TIMESTAMP` |

### 3.27 `fornecedores`
- **Origem:** `src/db.js:184-203`
- **Uso:** Cadastro de fornecedores para módulo de compras e reposição de estoque.

| Coluna | Tipo | Constraints |
| :--- | :--- | :--- |
| `id` | `TEXT` | `PRIMARY KEY` |
| `nome` | `TEXT` | `NOT NULL` |
| `razao_social` | `TEXT` | — |
| `nome_fantasia` | `TEXT` | — |
| `cnpj_cpf` | `TEXT` | — |
| `contato_nome` | `TEXT` | — |
| `telefone_whatsapp` | `TEXT` | — |
| `email` | `TEXT` | — |
| `endereco` | `TEXT` | — |
| `cidade` | `TEXT` | — |
| `estado` | `TEXT` | — |
| `cep` | `TEXT` | — |
| `lead_time_padrao_dias` | `INTEGER` | `NOT NULL`, `DEFAULT 5` |
| `condicoes_pagamento` | `TEXT` | — |
| `observacoes` | `TEXT` | — |
| `ativo` | `INTEGER` | `NOT NULL`, `DEFAULT 1` |
| `created_at` | `TEXT` | `NOT NULL`, `DEFAULT CURRENT_TIMESTAMP` |
| `updated_at` | `TEXT` | `NOT NULL`, `DEFAULT CURRENT_TIMESTAMP` |

### 3.28 `fornecedor_produtos`
- **Origem:** `src/db.js:205-218`
- **Constraints de tabela:** `UNIQUE(fornecedor_id, produto_id)`
- **Uso:** Relacionamento N:N entre fornecedores e produtos com custo de aquisição, código do fornecedor, lead time e preferência.

| Coluna | Tipo | Constraints |
| :--- | :--- | :--- |
| `id` | `TEXT` | `PRIMARY KEY` |
| `fornecedor_id` | `TEXT` | `NOT NULL`, `REFERENCES fornecedores(id) ON DELETE CASCADE` |
| `produto_id` | `TEXT` | `NOT NULL`, `REFERENCES produtos(id) ON DELETE CASCADE` |
| `codigo_referencia_fornecedor` | `TEXT` | — |
| `custo_aquisicao` | `REAL` | `NOT NULL`, `DEFAULT 0` |
| `lead_time_dias` | `INTEGER` | — |
| `quantidade_minima_compra` | `INTEGER` | `DEFAULT 1` |
| `preferencial` | `INTEGER` | `NOT NULL`, `DEFAULT 0` |
| `ativo` | `INTEGER` | `NOT NULL`, `DEFAULT 1` |
| `created_at` | `TEXT` | `NOT NULL`, `DEFAULT CURRENT_TIMESTAMP` |
| `updated_at` | `TEXT` | `NOT NULL`, `DEFAULT CURRENT_TIMESTAMP` |

### 3.29 `compras`
- **Origem:** `src/db.js:220-235`
- **Uso:** Pedidos de compra (inbound) junto a fornecedores, com previsão de entrega, NF-e e status de recebimento.

| Coluna | Tipo | Constraints |
| :--- | :--- | :--- |
| `id` | `TEXT` | `PRIMARY KEY` |
| `numero` | `TEXT` | `UNIQUE`, `NOT NULL` |
| `fornecedor_id` | `TEXT` | `NOT NULL`, `REFERENCES fornecedores(id)` |
| `comprador_id` | `TEXT` | `REFERENCES usuarios(id)` |
| `status` | `TEXT` | `NOT NULL`, `DEFAULT 'CONFIRMADO'`, `CHECK(status IN ('PENDENTE','CONFIRMADO','A_CAMINHO','RECEBIDO_PARCIAL','CONCLUIDO','CANCELADO'))` |
| `data_emissao` | `TEXT` | `NOT NULL`, `DEFAULT CURRENT_TIMESTAMP` |
| `previsao_entrega` | `TEXT` | `NOT NULL` |
| `data_conclusao` | `TEXT` | — |
| `valor_total` | `REAL` | `NOT NULL`, `DEFAULT 0` |
| `numero_nota_fiscal` | `TEXT` | — |
| `chave_acesso_nfe` | `TEXT` | — |
| `observacoes` | `TEXT` | — |
| `created_at` | `TEXT` | `NOT NULL`, `DEFAULT CURRENT_TIMESTAMP` |
| `updated_at` | `TEXT` | `NOT NULL`, `DEFAULT CURRENT_TIMESTAMP` |

### 3.30 `compra_itens`
- **Origem:** `src/db.js:237-245`
- **Uso:** Itens pedidos e quantidades recebidas em cada ordem de compra (`compras`).

| Coluna | Tipo | Constraints |
| :--- | :--- | :--- |
| `id` | `TEXT` | `PRIMARY KEY` |
| `compra_id` | `TEXT` | `NOT NULL`, `REFERENCES compras(id) ON DELETE CASCADE` |
| `produto_id` | `TEXT` | `NOT NULL`, `REFERENCES produtos(id)` |
| `quantidade_pedida` | `INTEGER` | `NOT NULL` |
| `quantidade_recebida` | `INTEGER` | `NOT NULL`, `DEFAULT 0` |
| `custo_unitario` | `REAL` | `NOT NULL`, `DEFAULT 0` |
| `subtotal` | `REAL` | `NOT NULL`, `DEFAULT 0` |

### 3.31 `cliente_interacoes`
- **Origem:** `src/db.js:256-263`
- **Uso:** Histórico de contatos comerciais e cobranças registrados por cliente.

| Coluna | Tipo | Constraints |
| :--- | :--- | :--- |
| `id` | `TEXT` | `PRIMARY KEY` |
| `cliente_id` | `TEXT` | `NOT NULL`, `REFERENCES clientes(id) ON DELETE CASCADE` |
| `usuario_id` | `TEXT` | `REFERENCES usuarios(id)` |
| `tipo` | `TEXT` | `NOT NULL`, `CHECK(tipo IN ('WHATSAPP','LIGACAO','VISITA','COBRANCA','OBSERVACAO'))` |
| `descricao` | `TEXT` | `NOT NULL` |
| `created_at` | `TEXT` | `NOT NULL`, `DEFAULT CURRENT_TIMESTAMP` |

---

## 4. Índices & Chaves de `configuracoes`

### 4.1 Índices Criados em `src/db.js` (100% dos 36 índices explícitos)
| # | Nome do Índice | Tabela | Colunas | Linha (`src/db.js`) |
| :---: | :--- | :--- | :--- | :---: |
| 1 | `idx_produtos_nome` | `produtos` | `(nome)` | 68 |
| 2 | `idx_produtos_barcode` | `produtos` | `(codigo_barras)` | 68 |
| 3 | `idx_clientes_doc` | `clientes` | `(cnpj_cpf)` | 68 |
| 4 | `idx_pedidos_status` | `pedidos` | `(status)` | 68 |
| 5 | `idx_pedidos_cliente` | `pedidos` | `(cliente_id)` | 68 |
| 6 | `idx_pedidos_operador` | `pedidos` | `(operador_id)` | 68 |
| 7 | `idx_itens_produto` | `pedido_itens` | `(produto_id)` | 68 |
| 8 | `idx_audit_entity` | `audit_logs` | `(entity, entity_id)` | 68 |
| 9 | `idx_pedidos_created` | `pedidos` | `(created_at)` | 68 |
| 10 | `idx_produtos_categoria` | `produtos` | `(categoria_id, subcategoria_id)` | 68 |
| 11 | `idx_produto_imagens_produto` | `produto_imagens` | `(produto_id, principal, ordem)` | 68 |
| 12 | `idx_promocoes_produto` | `promocoes` | `(produto_id, ativo, inicio, termino)` | 68 |
| 13 | `idx_mov_estoque_produto` | `movimentacoes_estoque` | `(produto_id, created_at)` | 68 |
| 14 | `idx_rota_pedido` | `rota_pedidos` | `(pedido_id)` | 68 |
| 15 | `idx_clientes_vendedor` | `clientes` | `(vendedor_id)` | 68 |
| 16 | `idx_pedido_retornos_pedido` | `pedido_retornos` | `(pedido_id)` | 68 |
| 17 | `idx_pedido_retornos_created` | `pedido_retornos` | `(created_at)` | 68 |
| 18 | `idx_rotas_config_dia` | `rotas_config` | `(dia_semana, ativo)` | 150 |
| 19 | `idx_rota_bairros_bairro` | `rota_bairros` | `(bairro)` | 151 |
| 20 | `idx_vendedor_rotas_dia` | `vendedor_rotas` | `(vendedor_id, dia_semana)` | 152 |
| 21 | `idx_clientes_bairro` | `clientes` | `(bairro)` | 153 |
| 22 | `idx_pedidos_pagamento` | `pedidos` | `(pagamento_status, forma_pagamento)` | 154 |
| 23 | `idx_prod_custos_prod` | `produto_custos_historico` | `(produto_id, data_inicio, data_fim)` | 167 |
| 24 | `idx_idempotency_created` | `idempotency_keys` | `(created_at)` | 180 |
| 25 | `idx_system_events_created` | `system_events` | `(created_at)` | 181 |
| 26 | `idx_system_events_level` | `system_events` | `(level, created_at)` | 182 |
| 27 | `idx_fornecedores_nome` | `fornecedores` | `(nome)` | 247 |
| 28 | `idx_fornecedores_cnpj` | `fornecedores` | `(cnpj_cpf)` | 248 |
| 29 | `idx_forn_prod_forn` | `fornecedor_produtos` | `(fornecedor_id)` | 249 |
| 30 | `idx_forn_prod_prod` | `fornecedor_produtos` | `(produto_id)` | 250 |
| 31 | `idx_compras_status` | `compras` | `(status)` | 251 |
| 32 | `idx_compras_fornecedor` | `compras` | `(fornecedor_id)` | 252 |
| 33 | `idx_compras_previsao` | `compras` | `(previsao_entrega)` | 253 |
| 34 | `idx_compra_itens_compra` | `compra_itens` | `(compra_id)` | 254 |
| 35 | `idx_cliente_interacoes_cliente` | `cliente_interacoes` | `(cliente_id, created_at)` | 265 |
| 36 | `idx_cliente_interacoes_tipo` | `cliente_interacoes` | `(tipo)` | 266 |

*(Adicionalmente, restrições `PRIMARY KEY` e `UNIQUE` nas definições das tabelas geram índices automáticos internos do SQLite `sqlite_autoindex_*`.)*

### 4.2 Chaves Lidas/Gravadas na Tabela `configuracoes`
| Chave (`chave`) | Onde é Lida / Gravada | Formato Esperado do Valor (`valor`) |
| :--- | :--- | :--- |
| `delivery.city_bairros` | `server.js` (`getCityBairros`, `saveCityBairros`, `POST /api/city-bairros`, `GET /api/logistics/delivery-routes-config`, `POST /api/logistics/delivery-routes-config`) | JSON array de strings de bairros deduplicados e ordenados (`pt-BR`), ex.: `["Acampamento da Vale","Açucena","Altinópolis"]`. Inicializada automaticamente com `DEFAULT_GV_BAIRROS` + bairros de `delivery.routes_schedule`, `clientes` e `rota_bairros`. |
| `delivery.routes_schedule` | `server.js` (`getCityBairros`, `POST /api/city-bairros`, `GET/POST /api/logistics/delivery-routes-config`), `public/app.js` | JSON array de objetos por dia da semana: `[{"dia":1,"dia_nome":"Segunda-feira","motorista_id":"uuid\|null","motorista_nome":"string\|null","bairros":["Centro"]}]`. |
| `seller.route_current.<vid>` | `server.js` (`sellerRouteCurrentKey`, `getSellerPersonalRoute`, `saveSellerPersonalRoute`, `PATCH /api/seller/personal-route/toggle`, `DELETE /api/users/:id`) | JSON objeto da rota pessoal atual do vendedor `<vid>`: `{"active":true,"dia_semana":1,"bairros":["Centro"],"started_at":"ISO-8601","updated_at":"ISO-8601"}` (`dia_semana` normalizado `0..6`, onde `7` vira `0`). |
| `seller.route_history.<vid>` | `server.js` (`sellerRouteHistoryKey`, `getSellerRouteHistory`, `saveSellerPersonalRoute`, `DELETE /api/users/:id`) | JSON array (truncado a no máximo `500` entradas) de objetos históricos: `[{"id":"uuid","dia_semana":1,"bairros":["Centro"],"started_at":"ISO-8601","ended_at":"ISO-8601"}]`. |
| `mass_price_table_all` | `server.js` (`setMassPriceTableAll`, `getActiveMassPriceTableAll`, `clearMassPriceTableAllIfMatches`) | String contendo o `id` (UUID) da tabela ativa em `tabelas_preco` aplicada em massa a todos os clientes (ou removida com `DELETE` quando desativada/limpa). |
| `mass_price_table_web` | `server.js` (`setMassPriceTableWeb`, `clearMassPriceTableWebIfMatches`, `getActiveStorePriceTableId`, `POST /api/price-tables/apply`, `PUT /api/price-tables/:id`, `DELETE /api/price-tables/:id/clients`, `DELETE /api/price-tables/:id/groups/:groupKey`, `DELETE /api/price-tables/:id`) | String contendo o `id` (UUID) da tabela ativa em `tabelas_preco` aplicada especificamente ao canal `WEB` (Loja Online), ou removida via `DELETE` quando a tabela é inativada (`ativo = 0`), substituída por aplicação `ALL`, desvinculada do grupo `web`/todos os clientes ou excluída. |
| `store.title` | `server.js` (`GET /api/store-config`, `POST /api/settings`), `public/app.js`, `public/role.js` | String de texto puro com o título da vitrine/capa da Loja Online (fallback na UI: `'Catálogo Xiquim Vargas'`). |
| `store.subtitle` | `server.js` (`GET /api/store-config`, `POST /api/settings`), `public/app.js`, `public/role.js` | String de texto puro com o subtítulo da capa da Loja Online. |
| `store.hero` | `server.js` (`GET /api/store-config`, `POST /api/settings`), `public/app.js`, `public/role.js` | String de texto puro com a descrição principal (hero) da capa da Loja Online. |
| `store.footer` | `server.js` (`GET /api/store-config`, `POST /api/settings`), `public/app.js`, `public/role.js` | String de texto puro exibida no rodapé da Loja Online (fallback em `role.js`: `'Pedido, catálogo e operação integrados.'`). |
| `store.cover` | `server.js` (`GET /api/store-config`, `POST /api/store-cover`, `DELETE /api/store-cover`), `public/app.js`, `public/role.js` | String com URL relativa versionada para a capa salva em `STORAGE/store-cover`: `"/media/store-cover/current.<jpg\|png\|webp>?v=<epoch_ms>"`. |
| `store.about_cards` | `server.js` (`GET /api/store-config`, `POST /api/settings`), `public/app.js`, `public/role.js` | JSON array de objetos dos cards institucionais "Sobre Nós": `[{"id":"string","badge":"string","title":"string","description":"string","image":"string","link":"string","link_text":"string"}]`. |
| `store.about_subtitle` | `server.js` (`GET /api/store-config`, `POST /api/settings`), `public/app.js`, `public/role.js` | String de texto puro com o subtítulo da seção "Sobre Nós". |
| `store.min_order_value` | `server.js` (`createOrder`, `GET /api/store-config`, `POST /api/settings`), `public/app.js`, `public/role.js` | String numérica decimal (ex.: `"150.00"` ou `"0"`). Convertida via `Number(...)`; quando `> 0`, bloqueia pedidos `WEB` abaixo do valor. |
| `store.card_font` | `server.js` (`GET /api/store-config`, `POST /api/settings`), `public/app.js` | String com nome da fonte da capa (`'Inter'`, `'Montserrat'`, `'Poppins'`, `'Roboto'`, `'Outfit'`, `'Playfair Display'` ou `'Oswald'`). |
| `store.title_size` | `server.js` (`GET /api/store-config`, `POST /api/settings`), `public/app.js` | String numérica inteira em pixels (range na UI: `24` a `52`, step `2`, padrão `'38'`). |
| `store.subtitle_size` | `server.js` (`GET /api/store-config`, `POST /api/settings`), `public/app.js` | String numérica inteira em pixels (range na UI: `14` a `26`, step `1`, padrão `'18'`). |
| `store.text_pos_v` | `server.js` (`GET /api/store-config`, `POST /api/settings`), `public/app.js` | String de alinhamento CSS flex vertical (`'flex-start'`, `'center'`, `'flex-end'`). |
| `store.text_pos_h` | `server.js` (`GET /api/store-config`, `POST /api/settings`), `public/app.js` | String de alinhamento CSS flex horizontal (`'flex-start'`, `'center'`, `'flex-end'`). |
| `store.phone` | `server.js` (`GET /api/store-config`, `POST /api/settings`), `src/pdf.js` (`resolveThermalStoreMeta`), `public/app.js`, `public/role.js` | String com telefone principal da empresa (fallback em `/api/store-config` e UI: `'(33) 3221-4210'`). |
| `store.whatsapp` | `server.js` (`GET /api/store-config`, `POST /api/settings`), `public/app.js`, `public/role.js` | String com número de WhatsApp comercial. |
| `store.contact_info` | `server.js` (`GET /api/store-config`, `POST /api/settings`), `public/app.js`, `public/role.js` | String multilinhas com horário de atendimento e endereço (fallback em `/api/store-config`: `'Segunda à Sexta: 07:30 às 17:30 \| Sábado: 07:30 às 12:30\nRua José Luís Nogueira, 645 - Centro, Governador Valadares/MG'`). |
| `store.cnpj` | `src/pdf.js` (`resolveThermalStoreMeta`), gravável via `POST /api/settings` | String com o CNPJ exibido no cabeçalho do cupom térmico quando `order.empresa_cnpj` não é informado. |
| `deposito_latitude` e `depot.latitude` | `server.js` (`POST /api/logistics/routes`), `public/app.js` (`saveDepotCoordinates` grava `'deposito_latitude'`) | String numérica de latitude decimal (ex.: `"-18.854200"`). Consulta prioriza `'deposito_latitude'` sobre `'depot.latitude'`. |
| `deposito_longitude` e `depot.longitude` | `server.js` (`POST /api/logistics/routes`), `public/app.js` (`saveDepotCoordinates` grava `'deposito_longitude'`) | String numérica de longitude decimal (ex.: `"-41.951500"`). Consulta prioriza `'deposito_longitude'` sobre `'depot.longitude'`. |
| `google_maps_api_key` e `google.maps_api_key` | `src/routing.js` (`getGoogleMapsApiKey`), gravável via `POST /api/settings` | String com chave da Google Maps API (prioriza `'google_maps_api_key'` sobre `'google.maps_api_key'`, com fallback para `process.env.GOOGLE_MAPS_API_KEY`). |
| `osrm_server_url` e `osrm.server_url` | `src/routing.js` (`getOsrmServerUrl`), gravável via `POST /api/settings` | String com URL base do servidor OSRM sem barra final (prioriza `'osrm_server_url'` sobre `'osrm.server_url'`, com fallback para `process.env.OSRM_SERVER_URL` ou `'https://router.project-osrm.org'`). |
| `groq.api_key` | `src/ai.js` (`getGroqConfig`), `public/app.js` (`saveGroqKey`, `changeGroqKeyModal` via `POST /api/settings`) | String com chave da API Groq (`gsk_...`), usada se `process.env.GROQ_API_KEY` estiver ausente. |
| `groq.model` | `src/ai.js` (`getGroqConfig`), gravável via `POST /api/settings` | String com identificador do modelo Groq (padrão `'openai/gpt-oss-120b'`), usada se `process.env.GROQ_MODEL` estiver ausente. |
| `setup.completed` | `server.js` (`POST /api/setup/initialize`) | String `'1'` gravada ao concluir a criação do primeiro administrador ativo. |
| `migration.clean_catalog_fields_v1` | `src/db.js` (`migrateCleanCatalogFields`) | String `'1'` gravada após executar a limpeza única dos campos textuais secundários de `produtos`. |

---

## 5. Funções & Constantes Exportadas (`src/db.js` e `src/setup.js`)

### 5.1 Exportações de `src/db.js`
| Símbolo / Assinatura | Tipo | Comportamento |
| :--- | :--- | :--- |
| `ROOT` | `const string` | `path.resolve(process.cwd())`. |
| `STORAGE` | `const string` | `path.resolve(process.env.STORAGE_DIR \|\| path.join(ROOT, 'storage'))`. |
| `db` | `const DatabaseSync` | Instância única de `node:sqlite` aberta em `path.join(STORAGE, 'xiquim-vargas.db')` com WAL, FKs ativas e `busy_timeout=5000`. |
| `id()` | `() => string` | Retorna `crypto.randomUUID()`. |
| `now()` | `() => string` | Retorna `new Date().toISOString()`. |
| `one(sql, params = [])` | `(sql: string, params?: any \| any[]) => object \| null` | Normaliza parâmetros via `cleanParams` (converte `undefined` para `null`, aceita escalar ou array), prepara e executa `.get(...cleanParams(params))`, retornando `null` quando `undefined`. |
| `all(sql, params = [])` | `(sql: string, params?: any \| any[]) => object[]` | Normaliza parâmetros via `cleanParams`, prepara e executa `.all(...cleanParams(params))`. |
| `run(sql, params = [])` | `(sql: string, params?: any \| any[]) => { changes: number \| bigint, lastInsertRowid: number \| bigint }` | Normaliza parâmetros via `cleanParams`, prepara e executa `.run(...cleanParams(params))`. |
| `tx(fn)` | `<T>(fn: () => T) => T` | Executa bloco transacional síncrono com `BEGIN IMMEDIATE`, `COMMIT` e `ROLLBACK` em erro. |
| `setAuditCallback(fn)` | `(fn: ((action, entity, entityId, after) => void) \| null) => void` | Registra callback invocado após cada inserção em `audit_logs` (usado por `server.js` para emitir eventos SSE). |
| `audit({ userId, action, entity, entityId, before = null, after = null, ip = '', ua = '' })` | `(opts: object) => void` | Lê o `integrity_hash` mais recente (`ORDER BY created_at DESC, rowid DESC LIMIT 1`), calcula SHA-256 encadeado com `prev`, grava registro em `audit_logs` e dispara `onAuditCallback` (em `try/catch`). |

#### Como operam `tx()` e `BEGIN IMMEDIATE` (`src/db.js:290-294`)
```js
export function tx(fn){
  db.exec('BEGIN IMMEDIATE');
  try {
    const v = fn();
    db.exec('COMMIT');
    return v;
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch {}
    throw e;
  }
}
```
- **Lock imediato de escrita:** `BEGIN IMMEDIATE` adquire o lock `RESERVED` no SQLite logo no início da transação (não posterga para o primeiro `INSERT/UPDATE/DELETE` como `BEGIN DEFERRED`), impedindo deadlocks de promoção de leitura para escrita e serializando transações concorrentes de escrita junto ao `PRAGMA busy_timeout=5000`.
- **Sincronicidade obrigatória:** `fn()` deve ser síncrona (compatível com as chamadas síncronas de `node:sqlite`), retornando `v` após `db.exec('COMMIT')`.
- **Rollback garantido e rethrow:** Qualquer exceção lançada dentro de `fn()` executa `ROLLBACK` (protegido contra falha secundária por `try/catch`) e relança o erro `e` ao chamador.
- **Limitação factual:** `tx()` não usa `SAVEPOINT`; chamadas aninhadas de `tx()` dentro de outra `tx()` ativa disparariam erro de transação já iniciada no SQLite.

### 5.2 Exportações de `src/setup.js`
| Símbolo / Assinatura | Comportamento |
| :--- | :--- |
| `getSetupStatus(req)` | Verifica `adminExists()` (`SELECT COUNT(*) n FROM usuarios WHERE role='admin' AND ativo=1`). Se `0`, define `required = true`, chama `ensureToken()` (que gera `crypto.randomBytes(24).toString('base64url')` e grava `STORAGE/setup-token.txt` com modo `0o600` se ausente), loga `FIRST ACCESS URL: ${setupUrl(req)}` e retorna `{ required, token }`. Se já existe admin ativo, retorna `{ required: false, token: null }`. |
| `httpBaseUrl(req)` | Resolve URL base sem barra final: usa `process.env.PUBLIC_BASE_URL` se casa com `/^([a-z][a-z0-9+.-]*):\/\/(.+)$/i`; senão usa `req?.headers?.host \|\| 'localhost'` e protocolo `'https'` quando `NODE_ENV === 'production'` ou `x-forwarded-proto` inicia com `'https'`, senão `'http'`. |
| `setupUrl(req)` | Obtém o token via `ensureToken()` e retorna `${httpBaseUrl(req)}/admin?setup=${encodeURIComponent(token \|\| '')}`. |
| `consumeSetupToken(candidate)` | Lê o token esperado via `ensureToken()`. Compara `Buffer.from(expected)` com `Buffer.from(String(candidate))` em tempo constante (`crypto.timingSafeEqual`) após checar igualdade de comprimento. Se válido, remove `STORAGE/setup-token.txt` (`fs.unlinkSync`) e retorna `true`; caso contrário retorna `false`. |
