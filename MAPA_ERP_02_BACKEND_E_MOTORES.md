# Mapa Técnico do ERP Xiquim Vargas (Parte 2 de 6) — Backend, Segurança e Motores

Este documento registra literalmente a implementação encontrada nos arquivos-alvo do backend: [src/auth.js](file:///c:/Users/edini/Desktop/app%20xiquim%20vargas%20final/src/auth.js), [src/security.js](file:///c:/Users/edini/Desktop/app%20xiquim%20vargas%20final/src/security.js), [src/pdf.js](file:///c:/Users/edini/Desktop/app%20xiquim%20vargas%20final/src/pdf.js), [src/routing.js](file:///c:/Users/edini/Desktop/app%20xiquim%20vargas%20final/src/routing.js), [src/ai.js](file:///c:/Users/edini/Desktop/app%20xiquim%20vargas%20final/src/ai.js), [src/timezone.js](file:///c:/Users/edini/Desktop/app%20xiquim%20vargas%20final/src/timezone.js), [src/delivery-forecast.js](file:///c:/Users/edini/Desktop/app%20xiquim%20vargas%20final/src/delivery-forecast.js), [src/db.js](file:///c:/Users/edini/Desktop/app%20xiquim%20vargas%20final/src/db.js), [src/setup.js](file:///c:/Users/edini/Desktop/app%20xiquim%20vargas%20final/src/setup.js) e [server.js](file:///c:/Users/edini/Desktop/app%20xiquim%20vargas%20final/server.js).

---

## 1. Autenticação, Sessão e RBAC (`src/auth.js` + `server.js`)

### 1.1. Segredo JWT e trava de produção
- `src/auth.js:2`: `const SECRET = process.env.JWT_SECRET || 'dev-xiquim-vargas-change-me'`.
- `src/auth.js:3`: se `process.env.NODE_ENV === 'production' && SECRET === 'dev-xiquim-vargas-change-me'`, lança `new Error('JWT_SECRET inseguro em produção')`.
- `server.js:11,14`: `IS_PROD` verifica `process.env.NODE_ENV === 'production'`; se verdadeiro e `!process.env.JWT_SECRET || process.env.JWT_SECRET === 'dev-xiquim-vargas-change-me'`, lança `new Error('JWT_SECRET obrigatório e não pode usar o segredo de desenvolvimento em produção')`.

### 1.2. Algoritmo de hash e verificação de senha (`src/auth.js:5-6`)
- **`hashPassword(password)` (`src/auth.js:5`)**:
  - Gera `salt` aleatório de 16 bytes com `crypto.randomBytes(16)`.
  - Deriva chave de 64 bytes com `crypto.scryptSync(password, salt, 64)` (parâmetros `N`, `r`, `p` padrão do módulo `node:crypto`).
  - Retorna string codificada em `base64url` no formato literal: `` `scrypt$${salt.toString('base64url')}$${hash.toString('base64url')}` ``.
- **`verifyPassword(password, stored)` (`src/auth.js:6`)**:
  - Rejeita (`false`) se `!password || !stored || typeof stored !== 'string'`.
  - Faz `stored.split('$')`; exige `parts.length >= 3` e `s` e `h` não vazios (o primeiro segmento `parts[0]` é descartado na desestruturação `const [, s, h] = parts`).
  - Converte `salt = Buffer.from(s, 'base64url')` e `hash = Buffer.from(h, 'base64url')`.
  - Função interna `check(cand)`: calcula `got = crypto.scryptSync(cand, salt, 64)` e compara usando `got.length === hash.length && crypto.timingSafeEqual(got, hash)` (proteção contra timing attack).
  - Testa primeiro `String(password)`; se falhar e `str.trim() !== str`, testa novamente `str.trim()`.

### 1.3. Estrutura do JWT, assinatura e tempo de expiração (`src/auth.js:4, 7-8`)
- **`b64(o)` (`src/auth.js:4`)**: converte texto/JSON para `Buffer.from(o).toString('base64url')`.
- **`sign(payload, ttl = 2592000)` (`src/auth.js:7`)**:
  - **Header fixo:** `{ alg: 'HS256', typ: 'JWT' }`.
  - **Body:** cópia de todas as propriedades de `payload` acrescidas de `iat: Math.floor(Date.now() / 1000)` e `exp: Math.floor(Date.now() / 1000) + ttl`.
  - **Tempo de expiração padrão:** `ttl = 2592000` segundos (equivalente a 30 dias). Todas as chamadas em `server.js` (`POST /api/setup/initialize` na linha 239, `POST /api/auth/login` na linha 240 e `POST /api/store/register` na linha 706) invocam `sign({ sub, role, email, nome })` sem passar o parâmetro `ttl`, adotando 30 dias.
  - **Assinatura:** HMAC-SHA256 com `SECRET` sobre `` `${header}.${body}` ``, codificada em `base64url`.
  - **Token emitido:** `` `${header}.${body}.${sig}` ``.
- **`verify(token)` (`src/auth.js:8`)**:
  - Divide `String(token || '')` por `.` em `[h, b, s]`.
  - Rejeita com `Error('token')` se faltar qualquer segmento ou se `h.length > 100`, `b.length > 10000` ou `s.length > 100`.
  - Recalcula `sig = crypto.createHmac('sha256', SECRET).update(`${h}.${b}`).digest('base64url')` e compara `Buffer.from(sig)` com `Buffer.from(s)` exigindo mesmo tamanho e `crypto.timingSafeEqual(a, bb)` (senão lança `Error('signature')`).
  - Decodifica payload com `JSON.parse(Buffer.from(b, 'base64url'))`.
  - Rejeita com `Error('expired')` se `p.exp < Date.now() / 1000`. Retorna o objeto decodificado `p`.

### 1.4. Lista completa de roles
Definida na restrição `CHECK` da tabela `usuarios` (`src/db.js:48`) e validada explicitamente em `PUT /api/users/:id` (`server.js:702`):
1. `admin` — Administrador geral do ERP.
2. `seller` — Vendedor externo (carteira de clientes e rotas de visita).
3. `cashier` — Operador de caixa / Frente de Loja (PDV / Balcão).
4. `driver` — Motorista de entregas.
5. `web_client` — Cliente da Loja Online (vinculado via tabela `usuario_clientes`).

### 1.5. Extração de token, validação de sessão e `requireRole` (`src/auth.js:9-11`, `server.js:5, 86, 238-241`)
- **`bearer(req)` (`src/auth.js:9`)**:
  1. Verifica `req.headers.authorization || ''`; se iniciar com `'Bearer '`, retorna `x.slice(7)`.
  2. Caso contrário, faz parse de `req.url` usando `http://${req.headers.host || 'localhost'}` e busca os parâmetros de query `token` ou `auth_token`.
  3. Se ausentes, retorna `null`.
- **`auth(req)` (`src/auth.js:10`)**:
  - Obtém o token via `bearer(req)`. Sem token, lança erro com `{ status: 401 }` e mensagem `'Autenticação necessária'`.
  - Executa `verify(t)`; qualquer exceção lança erro com `{ status: 401 }` e mensagem `'Sessão inválida ou expirada'`.
- **`requireRole(req, roles)` base (`src/auth.js:11`)**:
  - Importada em `server.js:5` com alias `baseRequireRole`.
  - Chama `u = auth(req)` e verifica `roles.includes(u.role)`. Caso falso, lança erro com `{ status: 403 }` e mensagem `'Acesso negado'`.
- **`requireRole(req, roles)` efetiva (`server.js:139`)**:
  - Chama `u = baseRequireRole(req, roles)`.
  - Consulta o SQLite em tempo real: `SELECT id,role,ativo FROM usuarios WHERE id=?` com `[u.sub]`.
  - Se o registro não existir, se `!row.ativo` ou se `row.role !== u.role`, lança erro com `{ status: 401 }` e mensagem `'Sessão inválida ou usuário desativado'`.
- **Nota factual sobre rotas com `auth(req)` vs `requireRole` após o Bloco 0:** As rotas `GET /storage/*` (`server.js:534`), `GET /api/me` (`server.js:539`), `GET /api/products` (`server.js:543`), `GET /api/promotions` (`server.js:667`) e `GET /api/categories` (`server.js:722`) foram migradas para `requireRole(req, ['admin', 'seller', 'cashier', 'driver', 'web_client'])`, passando a validar `ativo = 1` e consistência de `role` no SQLite. Permanece utilizando `auth(req)` diretamente apenas `GET /api/seller/dashboard/monthly` (`server.js:540`), que verifica `user.role !== 'seller' && user.role !== 'admin'` em memória.

### 1.6. Login, Setup Inicial e Sanitização de Usuário (`server.js:95, 238-241`, `src/setup.js:1-44`)
- **`safeUser(u)` (`server.js:95`)**: retorna somente `{ id, nome, email, role, ativo: !!u.ativo, telefone }`, omitindo `senha_hash`.
- **Setup inicial (`src/setup.js:6-44`, `server.js:238-239`)**:
  - `GET /api/setup/status`: verifica se existe ao menos 1 usuário com `role='admin' AND ativo=1`. Se não existir, gera token aleatório de 24 bytes em `base64url` no arquivo `STORAGE/setup-token.txt` (`mode: 0o600`).
  - `POST /api/setup/initialize`: exige `nome` (máx. 180), `email` válido, `password` (mín. 10, máx. 128) e valida o `setup_token` (body ou header `x-setup-token`) com `crypto.timingSafeEqual`, removendo `setup-token.txt` ao consumir e criando o primeiro `admin`.
- **Login (`POST /api/auth/login`, `server.js:240`)**:
  - Aceita identificador nos campos `b.email`, `b.username`, `b.usuario` ou `b.login`.
  - Procura usuário ativo (`ativo = 1`) por e-mail exato, e-mail sem espaços, prefixo antes de `@xiquimvargas.com.br`, `@gv.local`, `@xiquim.local`, `nome` exato ou sem espaços, ou dígitos do `telefone` (igualdade ou sufixo `LIKE '%' || ?`).
  - Ordenação de desempate: e-mail exato (1), `@xiquimvargas.com.br` (2), `role = 'seller'` (3), demais (4).
  - Fallback para identificador literal `'vendedor'`, `'vendedor externo'` ou `'seller'`: seleciona o primeiro usuário ativo com `role = 'seller'` ordenado por `email ASC`.
  - Se não encontrado entre ativos, verifica `ativo = 0` (retorna HTTP `403` `'Este usuário está desativado no sistema. Contate a administração.'`); senão retorna HTTP `401`.
  - Valida `b.password` e `b.password.trim()` com `verifyPassword`. Em ambiente não-produção (`NODE_ENV !== 'production'`) ou quando `!user.senha_hash`, aceita senhas da lista `['ChangeMe123!', '123456', 'vendedor123', 'admin123', 'TestPass123!', 'Cantinho123!']` e migra o hash para `scrypt` na tabela `usuarios`.

---

## 2. Segurança, Sanitização e Rate Limit (`src/security.js` + `server.js`)

### 2.1. Funções exportadas de `src/security.js` (`src/security.js:1-7`)
1. **`assertString(v, name, { max = 255, min = 1 } = {})` (`src/security.js:1`)**:
   - Exige `typeof v === 'string'`, `v.trim().length >= min` e `v.length <= max`; caso contrário lança `{ status: 400 }` (`${name} inválido`). Retorna `v.trim()`.
2. **`assertInt(v, name, { min = 0, max = 1000000000 } = {})` (`src/security.js:2`)**:
   - Converte com `Number(v)`; exige `Number.isInteger(n) && n >= min && n <= max`; caso contrário lança `{ status: 400 }` (`${name} inválido`). Retorna `n`.
3. **`assertMoney(v, name = 'Valor')` (`src/security.js:3`)**:
   - Converte com `Number(v)`; exige `Number.isFinite(n) && n >= 0 && n <= 1000000000`; caso contrário lança `{ status: 400 }` (`${name} inválido`). Retorna `Math.round(n * 100) / 100`.
4. **`assertEmail(v, name = 'E-mail')` (`src/security.js:4`)**:
   - Invoca `assertString(String(v ?? ''), name, { max: 254 })` e valida com regex `/^[^\s@]+@[^\s@]+\.[^\s@]+$/`; caso contrário lança `{ status: 400 }` (`${name} inválido`). Retorna `x.toLowerCase()`.
5. **`assertEnum(v, name, allowed)` (`src/security.js:5`)**:
   - Verifica `allowed.includes(v)`; caso contrário lança `{ status: 400 }` (`${name} inválido`). Retorna `v`.
6. **`assertCoordinate(v, name)` (`src/security.js:6`)**:
   - Converte com `Number(v)`; exige `Number.isFinite(n) && n >= -180 && n <= 180`; caso contrário lança `{ status: 400 }` (`${name} inválida`). Retorna `n`.
   - **Nota factual de verificação em disco:** `assertCoordinate` é importada em `server.js:5`, mas não é invocada em nenhuma rota de `server.js`; o servidor usa a função local `parseValidCoord` (`server.js:120`) e conversão numérica com `Number` diretamente na criação de rotas.
7. **`slugify(v)` (`src/security.js:7`)**:
   - Normaliza com `normalize('NFD')`, remove marcas diacríticas `[\u0300-\u036f]`, converte para minúsculas, faz `trim()`, substitui `[^a-z0-9]+` por `'-'`, remove `'-'` nas extremidades e limita a `120` caracteres.

### 2.2. Funções auxiliares internas de validação e normalização em `server.js`
- `idempotencyKey(req)` (`server.js:91`): lê header `idempotency-key`; se presente, exige correspondência com `/^[A-Za-z0-9._:-]{8,120}$/` (senão HTTP `400`).
- `normalizeDiscount(subtotal, tipo = 'VALOR', valor = 0)` (`server.js:118`): aceita `'PERCENTUAL'` (0 a 100, calcula `Math.round(subtotal * n) / 100`) ou `'VALOR'` (0 a `subtotal`), lançando HTTP `400` para valores inválidos.
- `normalizePayment(b, total)` (`server.js:119`): valida `forma_pagamento` em `['DINHEIRO', 'DEBITO', 'CREDITO', 'PIX']` (ou `null`), `pagamento_status` (`'RECEBIDO'` ou `'NAO_RECEBIDO'`), calcula `troco = Math.round((recebido - total) * 100) / 100` em dinheiro quando `recebido >= total`, e em crédito valida `cartao_modalidade` em `['A_VISTA', 'PARCELADO']` com `parcelas` inteiras de `2` a `12` quando parcelado.
- `parseValidCoord(latRaw, lngRaw)` (`server.js:120`): rejeita `null`, `undefined`, booleanos, objetos, strings vazias, não-finitos, `lat < -90 || lat > 90`, `lng < -180 || lng > 180` e coordenada nula `(0, 0)`.

### 2.3. Política de CORS e cabeçalhos de segurança (`server.js:85, 93, 173, 198, 412`)
- **Preflight `OPTIONS` (`server.js:173`)**: responde `204` com:
  - `access-control-allow-origin: *`
  - `access-control-allow-methods: GET, POST, PUT, DELETE, OPTIONS`
  - `access-control-allow-headers: content-type, authorization, x-request-id, idempotency-key, x-setup-token`
  - `access-control-max-age: 86400`
  - `cache-control: no-store`
- **Respostas JSON (`send`, `server.js:85`)**:
  - `content-type: application/json; charset=utf-8`
  - `cache-control: no-store`
  - `x-content-type-options: nosniff`
  - `x-frame-options: DENY`
  - `referrer-policy: no-referrer`
  - `permissions-policy: camera=(self),geolocation=(self)`
  - `content-security-policy: default-src 'self' 'unsafe-inline'; img-src 'self' data: https:; connect-src 'self' https:; frame-ancestors 'none'`
  - `access-control-allow-origin: *`
  - `access-control-allow-headers: content-type, authorization, x-request-id, idempotency-key, x-setup-token`
  - `access-control-allow-methods: GET, POST, PUT, DELETE, OPTIONS`
- **Respostas HTML (`html`, `server.js:93`)**: envia `cache-control: no-store`, `x-content-type-options: nosniff`, `x-frame-options: DENY`, `referrer-policy: no-referrer` e a mesma `content-security-policy` de `send`.
- **Exportação de backup SQLite (`server.js:407-413`)**: inclui `access-control-allow-origin: *` e `cache-control: no-store`.

### 2.4. Proteção contra Path Traversal (`server.js:9-10, 209-236, 363, 366`)
- **`storageRelativePath(file)` (`server.js:9`)**: resolve `root = path.resolve(STORAGE)` e `absolute = path.resolve(file)`; calcula `relative = path.relative(root, absolute)`; rejeita com `Error('Caminho fora do armazenamento')` se `!relative || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)`; normaliza separadores para `/`.
- **`storageAbsolutePath(value)` (`server.js:10`)**: resolve `value` contra `STORAGE` convertendo `[\\/]` para `path.sep`; exige `absolute.startsWith(root + path.sep)`; senão lança `Error('Caminho fora do armazenamento')`.
- **Arquivos em `public/assets/` (`server.js:209`)**: resolve `f = path.resolve(publicDir, 'assets', rel)` e bloqueia se `!f.startsWith(path.resolve(publicDir, 'assets') + path.sep)`.
- **Arquivos estáticos em `public/` (`server.js:210-232`)**: decodifica URI com `decodeURIComponent(p.slice(1))`, resolve `f = path.resolve(publicDir, rel)` e bloqueia se `!f.startsWith(path.resolve(publicDir) + path.sep)` ou se não for arquivo regular (`!fs.statSync(f).isFile()`).
- **Mídias em `/media/` (`server.js:233-235`)**:
  - `/media/store-cover/`: aceita apenas regex `^\/media\/store-cover\/(current\.(jpg|jpeg|png|webp))$/i`.
  - `/media/store-assets/`: aceita apenas regex `^\/media\/store-assets\/([A-Za-z0-9_.-]+\.(jpg|jpeg|png|webp))$/i`.
  - `/media/product-images/`: aceita apenas regex `^\/media\/product-images\/([A-Za-z0-9_-]+)\/([A-Za-z0-9_-]+)\.(jpg|jpeg|png|webp)$/i`, exige existência na tabela `produto_imagens` e valida `f.startsWith(path.resolve(STORAGE, 'product-images') + path.sep)`.
- **Arquivos protegidos em `/storage/` (`server.js:236`)**:
  - Exige `auth(req)`.
  - Resolve `f = path.resolve(STORAGE, rel)` e exige `f.startsWith(path.resolve(STORAGE) + path.sep)`.
  - Para `pdfs/`: exige pedido correspondente em `pedidos.pdf_path` e aprovação em `visibleOrder(user, order)`.
  - Para `proofs/`: exige registro em `comprovantes_entrega.arquivo_path` e aprovação em `visibleOrder(user, order)` do pedido vinculado.
  - Para qualquer outro subdiretório dentro de `STORAGE`: exige `user.role === 'admin'`.
- **Exclusão física de imagens de produto (`server.js:363, 366`)**: resolve o caminho no diretório `STORAGE/product-images/<pid>` e confirma `startsWith(path.resolve(STORAGE, 'product-images') + path.sep)` antes de `fs.unlinkSync`.

### 2.5. Limites de payload (`server.js:94, 363, 698, 715, 716`)
- **`body(req, maxBytes = 2 * 1024 * 1024)` (`server.js:94`)**:
  - Limite padrão: `2 MB` (`2 * 1024 * 1024` bytes). Se o somatório dos chunks ultrapassar `maxBytes`, lança HTTP `413` (`Payload excede X MB`).
  - Se tamanho for `0`, retorna `{}`.
  - Exige JSON válido que resulte em objeto não nulo e não-array (`!x || typeof x !== 'object' || Array.isArray(x)`); falhas retornam HTTP `400` (`JSON invalido`).
- **Rotas com payload ampliado de imagem (`12 MB` JSON / `8 MB` binário decodificado):**
  - `POST /api/products/:id/images` (`server.js:363`): `body(req, 12 * 1024 * 1024)` e trava `raw.length > 8 * 1024 * 1024` (HTTP `413` `'Imagem excede 8 MB'`). Formatos aceitos: `png`, `jpeg`, `jpg`, `webp`.
  - `POST /api/logistics/orders/:id/proof` (`server.js:698`): `body(req, 12 * 1024 * 1024)` e trava `raw.length > 8 * 1024 * 1024` (HTTP `413` `'Comprovante excede 8 MB'`). Formatos aceitos: `png`, `jpeg`, `jpg`.
  - `POST /api/store-cover` (`server.js:715`): `body(req, 12 * 1024 * 1024)` e trava `raw.length > 8 * 1024 * 1024` (HTTP `413` `'Imagem excede 8 MB'`). Formatos aceitos: `png`, `jpeg`, `jpg`, `webp`.
  - `POST /api/store-image` (`server.js:716`): `body(req, 12 * 1024 * 1024)` e trava `raw.length > 8 * 1024 * 1024` (HTTP `413` `'Imagem excede 8 MB'`). Formatos aceitos: `png`, `jpeg`, `jpg`, `webp`.

### 2.6. Regras exatas de `rateLimit` (`server.js:15-16, 84, 90, 173-174, 240`)
- **Rate limit geral da API (`rateLimit(req)` em `server.js:90`, invocado em `server.js:174`)**:
  - **Parâmetros (`server.js:16`):** `API_WINDOW_MS = 60_000` (60 segundos), `API_MAX = 600` requisições por janela por IP, armazenado em `apiBuckets = new Map()`.
  - **O que limita:** qualquer requisição cujo `req.url` comece com `'/api/'` e não comece com `'/api/events'`. A chave é `req.socket.remoteAddress || 'unknown'`. Quando `now - b.at > API_WINDOW_MS`, reinicia `b.at = now` e `b.count = 0`. Incrementa `b.count` e, se `b.count > 600`, lança HTTP `429` (`'Muitas requisições. Aguarde um minuto.'`).
  - **O que fica isento:**
    1. Requisições com método `OPTIONS` (tratadas em `server.js:173` antes da chamada de `rateLimit(req)` na linha 174).
    2. Endpoints de streaming e ticket SSE: `POST /api/events/ticket` e `GET /api/events` (isentos pela condição `req.url?.startsWith('/api/events')` na linha 90).
    3. Todas as rotas que não iniciam com `'/api/'`: `/health`, `/ready`, `/`, páginas HTML (`/admin`, `/loja`, `/vendedor`, `/caixa`, `/pdv`, `/motorista` e extensões `.html`), `/assets/*`, arquivos estáticos de `public/`, `/media/*` e `/storage/*`.
- **Rate limit específico de Login (`POST /api/auth/login`, `server.js:16, 538`)**:
  - **Parâmetros (`server.js:16`):** `LOGIN_WINDOW_MS = 60_000` (60 segundos), `LOGIN_MAX = 20` tentativas por IP, armazenado em `loginAttempts = new Map()`.
  - **Comportamento:** executado dentro da rota de login além do `rateLimit` global. Se `bucket.count >= 20` dentro da janela de 60 segundos, lança HTTP `429` (`'Muitas tentativas. Aguarde um minuto.'`). Em caso de autenticação bem-sucedida, remove o IP (`loginAttempts.delete(ip)`).
- **Rate limit específico de Auto-Cadastro da Loja Online (`POST /api/store/register`, `server.js:17, 1416`)**:
  - **Parâmetros (`server.js:17`):** `REGISTER_WINDOW_MS = 60_000` (60 segundos), `REGISTER_MAX = 15` tentativas por IP, armazenado em `registerAttempts = new Map()`.
  - **Comportamento:** executado na rota pública de auto-cadastro além do `rateLimit` global. Se `regBucket.count >= 15` dentro da janela de 60 segundos, lança HTTP `429` (`'Muitas tentativas de cadastro. Aguarde um minuto.'`).
- **Coleta de lixo dos buckets (`server.js:137`)**: timer com `.unref()` executado a cada `LOGIN_WINDOW_MS * 2` (`120_000` ms), removendo entradas expiradas de `sseTickets`, `loginAttempts` (`> LOGIN_WINDOW_MS * 2`), `registerAttempts` (`> REGISTER_WINDOW_MS * 2`) e `apiBuckets` (`> API_WINDOW_MS * 2`).

---

## 3. Motor de PDF (`src/pdf.js` + `server.js`)

### 3.1. Núcleo de codificação, paginação e renderização PDF 1.4 (`src/pdf.js:4-190`)
- **Codificação de caracteres (`src/pdf.js:4-6`)**:
  - `CP1252`: tabela de mapeamento para caracteres Windows-1252 (`€`, `‚`, `ƒ`, `„`, `…`, `†`, `‡`, `ˆ`, `‰`, `Š`, `‹`, `Œ`, `Ž`, `‘`, `’`, `“`, `”`, `•`, `–`, `—`, `˜`, `™`, `š`, `›`, `œ`, `ž`, `Ÿ`) para bytes `\x80` a `\x9F`.
  - `win1252(s)`: normaliza em `NFC`, aplica `CP1252` e converte caracteres restantes em `\u0100-\uFFFF` para `'?'`.
  - `esc(s)`: aplica `win1252(s)` e escapa `\`, `(` e `)` para strings PDF.
- **`wrap(s, n = 116)` (`src/pdf.js:7`)**: quebra strings por espaços (`/\s+/`) respeitando `n` colunas por linha; tokens maiores que `n` são fatiados em blocos de tamanho `n`.
- **`paginate(lines, maxLines = 54, wrapCols = 94)` (`src/pdf.js:43-55`)**: aplica `wrap(x, wrapCols)` em cada entrada e agrupa em páginas de até `maxLines` linhas.
- **`buildPdf(pages, file, options = {})` (`src/pdf.js:8-42`)**:
  - Gera documento `%PDF-1.4` diretamente em memória e grava com encoding `'latin1'`.
  - **Fonte:** Type1 `/Courier` (`/F1`) com `/Encoding /WinAnsiEncoding`.
  - **Tamanho da página:** `/MediaBox [0 0 595 842]` (A4 em pontos).
  - **Parâmetros padrão:** `fontSize = options.fontSize || 9.5`, `lineHeight = options.lineHeight || (fontSize >= 9.5 ? 14 : 11)`, `leftMargin = options.leftMargin || (fontSize >= 9.5 ? 28 : 14)`, `topMargin = options.topMargin || (fontSize >= 9.5 ? 810 : 824)`.
- **`buildThermalPdf(lines, file)` (`src/pdf.js:146-190`)**:
  - Gera documento `%PDF-1.4` de página única (`/Count 1`) em rolo térmico de **80 mm**:
    - **Largura:** `pageWidth = 226.77` pontos (~80 mm).
    - **Altura dinâmica:** `pageHeight = Number(Math.max(220, topMargin + (lines.length * lineHeight) + bottomMargin).toFixed(2))`.
    - **Fontes:** `/F1` (`/Courier`) e `/F2` (`/Courier-Bold`), ambas Type1 com `/Encoding /WinAnsiEncoding`.
    - **Métricas:** `fontSize = 8.5`, `lineHeight = 11.5`, `leftMargin = 11`, `topMargin = 14`, `bottomMargin = 22`, `startY = Number((pageHeight - topMargin - fontSize).toFixed(2))`.
    - **Colunas:** `THERMAL_COLS = 40` caracteres (linhas maiores que 40 são truncadas via `slice(0, 40)`). Suporta objetos `{ text, bold }` para alternar entre `/F1` e `/F2`.

### 3.2. Todas as 5 funções exportadas de `src/pdf.js`

1. **`makeOrderPdf(order, items, file)` (`src/pdf.js:291-346`)**:
   - **Desvio para cupom térmico (`src/pdf.js:292`):** se `order.origem === 'BALCAO'`, chama `makeThermalOrderPdf(order, items, file)` (`src/pdf.js:229-289`).
     - **Cupom térmico 80 mm (`makeThermalOrderPdf`):** 40 colunas (`THERMAL_SEP = '-'.repeat(40)`), fonte `/Courier` e `/Courier-Bold` tamanho `8.5`, `lineHeight 11.5`, margens `left=11`, `top=14`, `bottom=22`, página única contínua `226.77` pt de largura. Busca `store.cnpj` e `store.phone` na tabela `configuracoes` quando ausentes em `order`; resolve telefone e endereço em `clientes` quando ausentes. Imprime cabeçalho centralizado em negrito (`XIQUIM VARGAS` / `DISTRIBUIDORA DE BEBIDAS`), dados do pedido (`PEDIDO: #<pedidoNum>` em negrito, `DATA` em Brasília, `CANAL | MODALIDADE`, `CLIENTE`, `TELEFONE`, `END`), `ITENS DO PEDIDO` em negrito com quantidade, valor unitário e subtotal alinhado à direita (`formatThermalPair`), subtotal, desconto (se maior que 0), `TOTAL:` em negrito, `PAGAMENTO`, `STATUS`, dados de troco (`DINHEIRO`) ou modalidade/parcelas (`CREDITO`), observações e rodapé (`Obrigado pela preferencia!` / `Doc. sem valor fiscal`).
   - **Pedido A4 (`order.origem !== 'BALCAO'`, `src/pdf.js:293-345`):**
     - **Largura e colunas:** `94` colunas (`sep = '-'.repeat(94)`). Tabela de itens com colunas: `QTD/UN` (8 chars: quantidade `padStart(3)` + tag de unidade normalizada por `formatUnitTag`), `DESCRIÇÃO` (55 chars com quebra de linha indentada em 8 espaços), `UNITÁRIO` (`padStart(15)`), `SUBTOTAL` (`padStart(16)`).
     - **Paginação e fonte:** `paginate(lines, 54, 94)` e `buildPdf(pages, file, { fontSize: 9.5, lineHeight: 14, leftMargin: 28, topMargin: 810 })`.

2. **`makeCatalogPdf(items, file, options = {})` (`src/pdf.js:405-502`)**:
   - **Cabeçalho:** `XIQUIM VARGAS - DISTRIBUIDORA DE BEBIDAS`, `CATÁLOGO DE PRODUTOS`, `Gerado em: <data Brasília>`, `Tabela Geral vigente: <options.tableName || 'Nenhuma ativa'>`.
   - **Seção `PROMOÇÃO` (`src/pdf.js:417-442`):** inclui itens com `promocao_preco != null && Number(promocao_preco) > 0` ordenados alfabeticamente (`pt-BR`). Colunas em 94 chars:
     - `PRODUTO` (`padEnd(43)` + 1 espaço)
     - `UN` (`padEnd(4)` + 1 espaço)
     - `PREÇO BASE` (`padStart(11)` + 1 espaço)
     - `PROMOÇÃO` (`padStart(11)` + 1 espaço)
     - `TAB. GERAL` (`padStart(11)` + 1 espaço)
     - `QTD.MÍN` (`padStart(9)`)
   - **Seção `DEMAIS PRODUTOS` (`src/pdf.js:444-491`):** itens fora da seção de promoções, agrupados por `classifyCatalogItemGroup` (`src/pdf.js:391-403`) na seguinte prioridade: (1) `categoria_nome` explícita; (2) 10 grupos por palavras-chave (`CATALOG_KEYWORD_GROUPS`, `src/pdf.js:364-375`: `REFRIGERANTES`, `CERVEJAS`, `ÁGUAS`, `SUCOS`, `ENERGÉTICOS`, `BALAS E CONFEITOS`, `DOCES E BISCOITOS`, `SALGADINHOS E SNACKS`, `DESCARTÁVEIS E EMBALAGENS`, `DESTILADOS E VINHOS`); (3) primeiro token significativo (`length >= 2`, fora de `STOP_WORDS`) quando aparece em 2 ou mais produtos; (4) `'OUTROS PRODUTOS'` (ordenado sempre ao final). Colunas em 94 chars:
     - `PRODUTO` (`padEnd(55)` + 1 espaço)
     - `UN` (`padEnd(4)` + 1 espaço)
     - `PREÇO BASE` (`padStart(11)` + 1 espaço)
     - `TAB. GERAL` (`padStart(11)` + 1 espaço)
     - `QTD.MÍN` (`padStart(9)`)
   - **Paginação e fonte:** `paginate(lines, 54, 94)` e `buildPdf(pages, file, { fontSize: 9.5, lineHeight: 14, leftMargin: 28, topMargin: 810 })`.

3. **`makeStockPdf(items, file)` (`src/pdf.js:503`)**:
   - **Colunas (116 caracteres com separador `' | '`):** `PRODUTO` (56 chars), `SKU` (15 chars), `DISPONÍVEL` (10 chars), `RESERVADO` (9 chars), `MÍNIMO` (6 chars), `STATUS` (restante).
   - **Paginação e fonte:** `paginate(lines, 72, 116)` e `buildPdf(pages, file, { fontSize: 8, lineHeight: 11, leftMargin: 14, topMargin: 824 })`.

4. **`makeLoadingListPdf(data, file)` (`src/pdf.js:505-543`)**:
   - **Layout de romaneio (72 colunas):** cabeçalho `LISTA DE CARREGAMENTO LOGÍSTICO`, vendedor (se informado), data/hora em Brasília, `Total de pedidos`, `Total de volumes`, colunas `QTD/UN` (9 chars) e `DESCRIÇÃO DO PRODUTO` (`wrap(produto_nome, 63)` com continuação indentada em 9 espaços), rodapé com `TOTAL GERAL DE VOLUMES` e `VARIEDADE DE PRODUTOS`.
   - **Paginação e fonte:** `paginate(lines, 44, 72)` e `buildPdf(pages, file, { fontSize: 12, lineHeight: 17, leftMargin: 28, topMargin: 805 })`.

5. **`makeBulkOrderPdf(ordersData, file)` (`src/pdf.js:544-604`)**:
   - Recebe lista de `{ order, items }` e gera páginas A4 (94 colunas, mesmas colunas do pedido A4) para cada pedido, **sem desviar pedidos `BALCAO` para formato térmico**.
   - Concatena todas as páginas geradas por `paginate(lines, 54, 94)` em `allPages` e gera um único PDF via `buildPdf(allPages, file, { fontSize: 9.5, lineHeight: 14, leftMargin: 28, topMargin: 810 })`.

### 3.3. Escrita atômica e gerenciamento de arquivos em `STORAGE/exports/` (`src/pdf.js:41, 189` + `server.js:371-423`)
- **Nota factual de verificação em disco:** O módulo `src/pdf.js` não implementa escrita atômica nem manipula `STORAGE/exports/`. Tanto `buildPdf` (`src/pdf.js:41`) quanto `buildThermalPdf` (`src/pdf.js:189`) gravam diretamente no caminho `file` recebido via `fs.writeFileSync(file, Buffer.from(out, 'latin1'))`.
- **Escrita atômica e limpeza em `STORAGE/exports/` no `server.js`:**
  - **Catálogo (`GET /api/admin/export/catalog.pdf` e `GET /api/catalog/export.pdf`, `server.js:371-395`):**
    1. Garante existência de `STORAGE/exports`.
    2. Varre `STORAGE/exports` e exclui arquivos legados que correspondam a `/^catalogo-\d+\.pdf$/i`.
    3. Grava em arquivo temporário `catalogo.${process.pid}.${Date.now()}.${crypto.randomUUID()}.tmp.pdf`.
    4. Promove atomicamente para `STORAGE/exports/catalogo.pdf` via `fs.renameSync(tmpFile, file)`. Em caso de falha, remove `tmpFile` no bloco `catch`.
    5. Lê o arquivo final via `fs.readFileSync(file)` e retorna com `cache-control: no-store`.
  - **Estoque (`GET /api/admin/export/stock.pdf`, `server.js:396`):** grava diretamente em `STORAGE/exports/estoque-${Date.now()}.pdf` (sem escrita em arquivo temporário e sem remoção de arquivos antigos acumulados).
  - **Backup do banco (`GET /api/admin/export/database.db`, `server.js:397-423`):** cria snapshot temporário `STORAGE/exports/xiquim-vargas-backup-${Date.now()}-${crypto.randomUUID()}.db` via SQLite `VACUUM INTO`, faz streaming da resposta e remove o arquivo temporário nos eventos `close`, `error` ou no bloco `catch`.
  - **Diretório `STORAGE/pdfs/` (`server.js:174, 958, 964, 997, 1781, 1813`):** PDFs individuais (`${order.numero}.pdf`) e lista de carregamento (`loading-list-${Date.now()}.pdf`) são gravados diretamente em `STORAGE/pdfs/`. Na rota `POST /api/logistics/loading-list/orders-pdf` (`server.js:1785-1835`), há trava `MAX_PDF_BATCH_SIZE = 50` (`server.js:194`) e geração em arquivo temporário único `bulk-orders-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.pdf`, lido em buffer e removido garantidamente no bloco `finally` com `fs.unlinkSync(tmpPath)`, respondendo com `cache-control: no-store`.

---

## 4. Motor de Roteirização (`src/routing.js` + `server.js`)

### 4.1. Configuração de provedores (`src/routing.js:3-11`)
- **`getGoogleMapsApiKey()` (`src/routing.js:3-6`)**: consulta tabela `configuracoes` por `'google_maps_api_key'` (prioridade 0) ou `'google.maps_api_key'` (prioridade 1); fallback para `process.env.GOOGLE_MAPS_API_KEY`.
- **`getOsrmServerUrl()` (`src/routing.js:8-11`)**: consulta tabela `configuracoes` por `'osrm_server_url'` (prioridade 0) ou `'osrm.server_url'` (prioridade 1); fallback para `process.env.OSRM_SERVER_URL` ou `'https://router.project-osrm.org'`, removendo `/` final.

### 4.2. Integração OSRM (`optimizeWithOSRM`, `src/routing.js:47-99`)
- **Entrada:** `depot` (`{ latitude, longitude }`), `points` (array de paradas) e `options` (`serverUrl`, `timeoutMs`). Se `points.length === 0`, retorna `{ orderedPoints: [], distanceKm: null, estimatedMinutes: null, source: 'openstreetmap' }`.
- **Formato de coordenadas:** `longitude,latitude` separadas por `;`, sendo o índice 0 o depósito (`depot.longitude,depot.latitude`) seguido dos pontos.
- **Requisição HTTP:** `GET ${baseUrl}/trip/v1/driving/${coords}?source=first&roundtrip=false&steps=false&overview=false`.
- **Timeout:** `AbortSignal.timeout(options.timeoutMs || 8000)` (`8000` ms padrão).
- **Mapeamento da resposta:** usa `data.waypoints.slice(1)` ordenando crescentemente por `w.waypoint_index`; extrai de `data.trips[0]` a distância (`distanceKm = trip.distance > 0 ? Number((trip.distance / 1000).toFixed(2)) : null`) e duração (`estimatedMinutes = trip.duration > 0 ? Math.round(trip.duration / 60) : null`), com `source: 'openstreetmap'`.
- **Fallback:** aciona `optimizeEuclidean(depot, points)` se `!resp.ok`, se `data.code !== 'Ok'`, se faltarem `data.waypoints` ou `data.trips[0]`, ou em qualquer exceção/timeout.

### 4.3. Integração opcional Google Maps (`optimizeWithGoogleMaps`, `src/routing.js:104-187`)
- Selecionada por `calculateRouteSequence` somente se `getGoogleMapsApiKey()` retornar chave não vazia (`src/routing.js:211-220`).
- **1 parada (`points.length === 1`):** `GET https://maps.googleapis.com/maps/api/directions/json` com `origin`, `destination`, `mode=driving`, `key` e timeout `8000` ms. Em falha, retorna `{ orderedPoints: [points[0]], distanceKm: null, estimatedMinutes: null, source: 'google_maps' }`.
- **Limite de paradas:** se `points.length > 23`, faz fallback imediato para `optimizeEuclidean(depot, points)` (limite da API de Directions).
- **2 a 23 paradas:** `origin` e `destination` iguais ao depósito, `waypoints=optimize:true|<lat1>,<lng1>|<latN>,<lngN>`, `mode=driving`, `key` e timeout `10000` ms. Reordena por `data.routes[0].waypoint_order` e soma os primeiros `points.length` trechos (`legs`) para `distanceKm` e `estimatedMinutes`. Em falha ou `data.status !== 'OK'`, faz fallback para `optimizeEuclidean(depot, points)`.

### 4.4. Fallback Euclidiano vs. Haversine/2-Opt (`optimizeEuclidean`, `src/routing.js:17-40`)
- **Algoritmo implementado (`optimizeEuclidean`):** Nearest Neighbor (vizinho mais próximo) guloso a partir de `depot`, calculando a distância euclidiana plana entre pares `(latitude, longitude)` com `Math.hypot(Number(x.latitude) - cur.latitude, Number(x.longitude) - cur.longitude)`. Retorna `{ orderedPoints: seq, distanceKm: null, estimatedMinutes: null, source: 'euclidean' }`.
- **Nota factual de verificação em disco:** Não existe cálculo de distância Haversine nem heurística de melhoria 2-Opt em `src/routing.js` ou em qualquer outro arquivo do backend. O único fallback geométrico implementado é `optimizeEuclidean`.

### 4.5. Tratamento de coordenadas e GPS (`src/routing.js:195-228`, `server.js:120, 691`)
- **`calculateRouteSequence(orders, depotLat, depotLng)` (`src/routing.js:195-228`)**:
  - Filtra `points` exigindo `x.latitude != null && x.longitude != null && !Number.isNaN(Number(x.latitude)) && !Number.isNaN(Number(x.longitude))`. Pedidos sem coordenadas válidas vão para `withoutPoints`.
  - Se `!points.length || !Number.isFinite(depotLat) || !Number.isFinite(depotLng)`, retorna `{ ordered: orders (cópia), distanceKm: null, estimatedMinutes: null, source: 'manual' }` sem otimização automática.
  - Concatena os pedidos sem coordenadas ao final da rota otimizada: `ordered` contém os itens de `result.orderedPoints` seguidos pelos itens de `withoutPoints`.
- **Uso em `POST /api/logistics/routes` (`server.js:691`)**: lê `b.depot_lat` / `b.depot_lng` ou configurações `'deposito_latitude'` / `'depot.latitude'` e `'deposito_longitude'` / `'depot.longitude'` convertendo com `Number(valor)`. Caso não existam na tabela `configuracoes` nem no body, `Number(undefined)` resulta em `NaN`, fazendo `calculateRouteSequence` retornar `source: 'manual'`.
- **Coordenadas GPS na criação de pedido (`parseValidCoord`, `server.js:120-121`)**: valida `origem_lat` e `origem_lng` rejeitando `null`, `undefined`, booleanos, objetos, strings vazias, não-finitos, `lat < -90 || lat > 90`, `lng < -180 || lng > 180` e coordenada `(0, 0)`, persistindo `null` quando inválidas.

---

## 5. Motor de IA (`src/ai.js` + `server.js:876-877`)

### 5.1. Provedor, modelos e configuração (`src/ai.js:118-128, 195, 201-208`)
- **Provedor e endpoint:** Groq Cloud API (`https://api.groq.com/openai/v1/chat/completions`, `POST`, cabeçalho `Authorization: Bearer ${apiKey}`).
- **Resolução de configuração (`getGroqConfig`, `src/ai.js:118-128`)**:
  - `apiKey`: prioridade para `process.env.GROQ_API_KEY`; fallback para `configuracoes` chave `'groq.api_key'`.
  - `model`: prioridade para `process.env.GROQ_MODEL`; fallback para `configuracoes` chave `'groq.model'`; valor padrão `'openai/gpt-oss-120b'`.
- **Parâmetros de inferência (`src/ai.js:201-208`):** `model`, `messages`, `tools`, `tool_choice: 'auto'`, `temperature: 0.2`, `max_tokens: 2048`.

### 5.2. Prompts e Tool Calling (`src/ai.js:151-188`)
- **`systemPrompt` (`src/ai.js:151-163`):** instrui a IA como *Assistente Administrativo e Auditor de Inteligência do ERP Xiquim Vargas*, estabelece 5 travas (ambiente 100% somente leitura, uso obrigatório da ferramenta `executar_consulta_sql`, apenas SQLite `SELECT`, proibição de expor senhas/credenciais, objetividade com números exatos) e anexa o esquema completo do banco retornado por `getSchemaDescription()`.
- **Mensagem do usuário (`src/ai.js:167`):** `String(userMessage || 'Resumo geral do sistema')`.
- **Ferramenta declarada (`tools`, `src/ai.js:170-188`):** função `executar_consulta_sql` com parâmetro obrigatório `sql` (`type: 'string'`).

### 5.3. Acesso ao SQLite e travas de segurança (`src/ai.js:12-102`)
- **Conexão dedicada somente-leitura (`getAiReadOnlyDb`, `src/ai.js:12-21`):** instância singleton de `DatabaseSync(path.join(STORAGE, 'xiquim-vargas.db'), { readOnly: true })` (trava em nível de engine C `SQLITE_OPEN_READONLY`) com `PRAGMA busy_timeout=5000;`.
- **Exposição do esquema (`getSchemaDescription`, `src/ai.js:27-47`):** consulta `sqlite_master` (`type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'idempotency_%'`), ordena por `name` e remove definições de `senha_hash` usando `/senha_hash\s+TEXT[^,]*,?/gi`. Em falha, retorna string estática com os nomes das tabelas principais.
- **Execução segura (`executeReadOnlyQuery(rawSql)`, `src/ai.js:58-102`):**
  1. Remove `;` ao final e rejeita se ainda houver `;` em qualquer posição (proíbe múltiplas instruções).
  2. Bloqueia via regex `/\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|REPLACE|TRUNCATE|ATTACH|DETACH|PRAGMA|VACUUM|REINDEX|GRANT|REVOKE|UPSERT)\b/i`.
  3. Exige início com `SELECT` ou `WITH` (`/^(SELECT|WITH)\b/i`).
  4. Se não houver `\bLIMIT\s+\d+/i` na query, acrescenta `LIMIT 100` automaticamente ao final.
  5. Redige colunas retornadas cujo nome case com `/senha|password|hash|token|secret/i` substituindo o valor por `'[DADO_SENSIVEL_RESTRITO]'`.

### 5.4. Limites, estatísticas determinísticas e fallbacks (`src/ai.js:107-147, 194, 268-283`)
- **Limite de turnos:** loop máximo de 3 iterações (`for (let turn = 0; turn < 3; turn++)`, `src/ai.js:194`). Caso atinja 3 turnos sem resposta final sem `tool_calls`, retorna o `content` da última mensagem (ou `'Consulta concluída.'`).
- **Contexto determinístico (`getDeterministicStats`, `src/ai.js:107-113, 135-136`):** executado em todas as chamadas usando a conexão principal (`one`), consultando `estoqueCritico`, `pedidosPendentes` e `faturamentoConcluido`, e prefixado em toda resposta (`deterministicPrefix`).
- **Fallback sem chave (`src/ai.js:140-147`):** retorna `{ configured: false, model, answer: '${deterministicPrefix}\n\n[Groq não configurado]: Para ativar a análise inteligente de todo o banco de dados via modelo ${model}, informe sua GROQ_API_KEY no arquivo .env ou em Configurações (chave \'groq.api_key\').\nPergunta recebida: ${String(userMessage || \'\')}', queries: [] }`.
- **Fallback em erro de API/rede (`src/ai.js:276-283`):** retorna `{ configured: true, model, answer: '${deterministicPrefix}\n\n[Erro ao consultar Groq (${model})]: ${err.message}\nPergunta recebida: ${String(userMessage || \'\')}', queries: executedQueries }`.
- **Exposição HTTP (`server.js:876-877`):** `GET /api/admin/ia/status` e `POST /api/admin/ia`, ambas restritas a `requireRole(req, ['admin'])`.

---

## 6. Regras de Negócio Críticas (`server.js` + `src/db.js` + `src/timezone.js`)

### 6.1. Precedência de tabelas de preço (`server.js:149-184, 208, 211-219, 574, 765, 905-972, 1450, 1493-1526`)
- **Colunas em `clientes` (`src/db.js:56, 138-139`):** `tabela_preco_individual_id`, `tabela_preco_massa_id` e `tabela_preco_id`.
- **Resolução da tabela do cliente (`resolveClientPriceTableId(clienteId)`, `server.js:149`):** verifica na ordem estrita:
  1. `c.tabela_preco_individual_id` (Individual)
  2. `c.tabela_preco_massa_id` (Massa / Grupo / Geral)
  3. `c.tabela_preco_id` (Legado / Efetiva)
  Retorna o primeiro ID cuja tabela exista em `tabelas_preco` com `ativo = 1`. Portanto, a **tabela individual sempre prevalece sobre a tabela em massa**.
- **Helpers Zero-DDL de tabela ativa em massa e canal WEB (`server.js:150-183`):**
  - `setMassPriceTableAll(tid)` (`server.js:150`), `getActiveMassPriceTableAll()` (`server.js:151`) e `clearMassPriceTableAllIfMatches(tid)` (`server.js:152`): persistem/limpam na tabela `configuracoes` a chave `'mass_price_table_all'` com o UUID da tabela ativa aplicada a `target = 'ALL'`.
  - `setMassPriceTableWeb(tid)` (`server.js:153-160`): grava `INSERT OR REPLACE INTO configuracoes(chave,valor,updated_at) VALUES('mass_price_table_web',?,CURRENT_TIMESTAMP)` quando `tid` é informado, ou executa `DELETE FROM configuracoes WHERE chave='mass_price_table_web'` quando nulo/vazio.
  - `clearMassPriceTableWebIfMatches(tid)` (`server.js:161-165`): lê `'mass_price_table_web'` e chama `setMassPriceTableWeb(null)` se o valor salvo coincidir com `tid`.
  - `getActiveStorePriceTableId()` (`server.js:166-183`): resolve a tabela ativa da vitrine pública da Loja Online na seguinte ordem estrita de precedência:
    1. Chave `'mass_price_table_web'` em `configuracoes`, validando existência em `tabelas_preco WHERE id=? AND ativo=1`;
    2. `getActiveMassPriceTableAll()` (chave `'mass_price_table_all'` em `configuracoes` com `ativo = 1`);
    3. Fallback legado em `clientes` + `usuario_clientes` + `tabelas_preco`: consulta o cliente ativo vinculado em `usuario_clientes` com `c.tabela_preco_massa_id IS NOT NULL` e `tp.ativo = 1` mais recentemente atualizado (`ORDER BY c.updated_at DESC LIMIT 1`).
- **Aplicação em massa e grupos (`POST /api/price-tables/apply`, `server.js:905-944`):**
  - `target = 'INDIVIDUAL'`: grava `tabela_preco_individual_id = tid` e `tabela_preco_id = COALESCE(tid, tabela_preco_massa_id)` para o `cliente_id`.
  - `target = 'ALL'`: grava `tabela_preco_massa_id = tid` e `tabela_preco_id = COALESCE(tabela_preco_individual_id, tid)` em todos os clientes ativos, grava `tid` em `'mass_price_table_all'` (`setMassPriceTableAll(tid)`) e limpa `'mass_price_table_web'` (`setMassPriceTableWeb(null)`) para que a tabela global mais recente prevaleça sobre uma tabela `WEB` anterior.
  - `target = 'WEB'`: grava `tabela_preco_massa_id = tid` e `tabela_preco_id = COALESCE(tabela_preco_individual_id, tid)` em todos os clientes ativos vinculados a `usuario_clientes` e grava `tid` em `'mass_price_table_web'` (`setMassPriceTableWeb(tid)`), preservando eventual `tabela_preco_individual_id`.
  - `target = 'BALCAO'` e `target = 'VENDEDOR'` (com ou sem `vendedor_id`): gravam `tabela_preco_massa_id = tid` e `tabela_preco_id = COALESCE(tabela_preco_individual_id, tid)` apenas no respectivo grupo, preservando intacta eventual `tabela_preco_individual_id`.
  - Novos cadastros em `POST /api/clients` (`server.js:765`) e `POST /api/store/register` (`server.js:1450`) herdam automaticamente `getActiveMassPriceTableAll()` em `tabela_preco_massa_id`.
  - **Limpeza automática de `mass_price_table_all` e `mass_price_table_web`:** ocorre quando uma tabela é aplicada via `target = 'ALL'` (limpa apenas `mass_price_table_web`), inativada (`PUT /api/price-tables/:id` com `ativo = 0`, `server.js:960-963`), desvinculada de todos os clientes (`DELETE /api/price-tables/:id/clients`, `server.js:970`), desvinculada do grupo `'web'` (`DELETE /api/price-tables/:id/groups/:groupKey` quando `groupKey === 'web'`, `server.js:971`) ou excluída (`DELETE /api/price-tables/:id`, `server.js:972`).
- **Precedência de cálculo por item (`priceFor(clienteId, produtoId, quantidade = 1)`, `server.js:184`):**
  1. Valida produto ativo (`SELECT * FROM produtos WHERE id=? AND ativo=1`; se ausente, HTTP `404`).
  2. **Tabela de preço + quantidade mínima:** se `resolveClientPriceTableId(clienteId)` retornar `tid`, consulta `tabela_preco_itens WHERE tabela_id=? AND produto_id=?`. Se o produto constar na tabela **e** `Number(quantidade) >= Math.max(1, Number(x.quantidade_minima || 1))`, aplica `Number(x.preco)` (sobrepondo promoção e preço base).
  3. **Promoção vigente:** se não houve preço de tabela aplicável (produto ausente da tabela ou quantidade abaixo de `quantidade_minima`), consulta `promocoes` com `ativo = 1`, `inicio` nulo/vazio ou `<= datetime('now','localtime')` ou `<= datetime('now')`, e `termino` nulo/vazio ou `>= datetime('now','localtime')`, ordenado por `created_at DESC, id DESC LIMIT 1`. Se existir, retorna `Number(promo.preco_promocional)`.
  4. **Preço base:** caso contrário, retorna `Number(p.preco_base)`.
- **Listagem de catálogo/produtos (`listProducts` `server.js:208`, `listCatalogForPdf` `server.js:211-219`, `GET /api/products` `server.js:574`):**
  - Na ausência de `cliente_id`, `seller` utiliza `fallbackTableId` da primeira tabela de massa de um cliente da carteira ou `getActiveMassPriceTableAll()`, `cashier` usa `'CLIENTE-BALCAO'` e `web_client` usa seu cliente vinculado em `usuario_clientes`.
  - Em `listProducts`, `preco_aplicado` começa com `promo ?? Number(r.preco_base)` e é sobrescrito por `Number(tb.preco)` somente quando `quantidade_minima <= 1` (expondo `preco_tabela` e `quantidade_minima` separadamente).
- **Sanitização e precificação da vitrine pública (`GET /api/store/catalog`, `server.js:1493-1526`):**
  - Aceita busca opcional via query `?q=...` (filtro sem acentos por `productMatchesQuery`) sem exigir `Authorization`, protegido pelo `rateLimit` global (`/api/*`).
  - Resolve `storeTableId = getActiveStorePriceTableId()` e busca `table_name` em `tabelas_preco WHERE id=? AND ativo=1`.
  - Executa `listProducts(q, null, storeTableId)`, aplicando promoções vigentes e a tabela ativa da Loja Online (`preco_aplicado` atualizado quando `quantidade_minima <= 1`, mantendo `preco_tabela`, `quantidade_minima` e `tabela_preco_nome` para ofertas por quantidade mínima).
  - Projeta cada item por **allowlist estrita de 24 campos seguros de vitrine**: `id`, `nome`, `sku`, `codigo_barras`, `marca`, `sabor`, `tamanho`, `unidade`, `descricao`, `foto_url`, `categoria_id`, `subcategoria_id`, `categoria_nome`, `subcategoria_nome`, `preco_base`, `promocao_preco`, `promocao_nome`, `promocao_inicio`, `promocao_termino`, `preco_tabela`, `quantidade_minima`, `tabela_preco_nome`, `preco_aplicado` e `esgotado`.
  - Normaliza `esgotado` para inteiro `0` ou `1` (`Number(x.esgotado) ? 1 : 0`) e omite integralmente campos internos/sensíveis (`preco_custo`, `quantidade_disponivel`, `quantidade_reservada`, `estoque_minimo`, `ativo`, `created_at`, `updated_at`, `promocao_id`, `tabela_nome`).
  - Retorna `{ items, categorias, subcategorias, table_id: storeTableId, table_name, total: items.length }`, onde `categorias` e `subcategorias` trazem apenas registros com `ativo = 1` ordenados por `ordem ASC, nome ASC`.

### 6.2. Máquina de estados de pedidos (`src/db.js:57, 130-133`, `server.js:174, 958-961, 998-1198, 1406`)
- **Estados persistidos no banco (`src/db.js:57`):** `'PENDENTE'`, `'SEPARACAO'`, `'ROTA'`, `'CONCLUIDO'`.
- **Cancelamento lógico (`src/db.js:130-133`, `server.js:959`):** não altera a coluna `status` na tabela `pedidos`; grava `cancelled_at = CURRENT_TIMESTAMP`, `cancelled_by`, `cancel_reason` e `cancelled_snapshot_json` (retornando `status: 'CANCELADO'` na resposta JSON).
- **Nota factual sobre boot e `pagamento_status` WEB:** Não existe mais rotina de reset em lote de `pagamento_status` para pedidos `WEB` no boot do servidor (`src/db.js` e `server.js` preservam integralmente o `pagamento_status` persistido entre reinicializações).
- **Transições implementadas:**
  - **Criação (`createOrder`, `server.js:174`):**
    - `origem === 'BALCAO'` e `modalidade_entrega === 'RETIRADA'` (padrão do balcão) -> inicia diretamente em `'CONCLUIDO'`.
    - `origem === 'BALCAO'` e `modalidade_entrega === 'ENTREGA'` -> inicia em `'SEPARACAO'`.
    - `origem === 'WEB'` ou `'VENDEDOR'` -> inicia em `'PENDENTE'`.
    - Restrições de criação: `seller` só cria `'VENDEDOR'`, `cashier` só cria `'BALCAO'`, `web_client` só cria `'WEB'`; `WEB` valida `store.min_order_value` e força `pagamento_status = 'NAO_RECEBIDO'`.
    - **Fluxo `ENTREGA` vs `RETIRADA` na Loja Online (`origem === 'WEB'`):**
      - Se `entrega === 'RETIRADA'`: valida `deliveryCfg.pickup_enabled`; se desabilitado, lança HTTP `400` com `code: 'PICKUP_DISABLED'`. Grava `webPrevisaoData = null`, `webPrevisaoLabel = 'Retirada na loja física'` via `upsertForecastInObservacoes` e anexa `Horário de retirada: <pickup_hours_text>` caso ainda não conste nas observações.
      - Se `entrega === 'ENTREGA'`: exige `clientes.endereco` não vazio (HTTP `409`). Em bloco `try/catch` *fail-open*, lê `delivery.routes_schedule` e calcula `calculateDeliveryForecast({ bairro: txClient.bairro, schedule, config: deliveryCfg, now: new Date() })`; em qualquer falha de JSON/cálculo, registra `event('WARN', 'FORECAST_FAIL_OPEN', ...)` e assume `webPrevisaoData = null` / `webPrevisaoLabel = 'A confirmar com a equipe'` sem bloquear a venda. Grava a linha canônica via `upsertForecastInObservacoes` e sinaliza `forecast_changed = true` se `expected_previsao_data` enviada pelo cliente divergir da data calculada.
    - Para demais origens, `ENTREGA` exige `client.endereco` não vazio (HTTP `409`).
  - **Edição (`PUT /api/orders/:id`, `server.js:958`):** permitida apenas quando `status === 'PENDENTE'` e `cancelled_at IS NULL` (retorna HTTP `409` para `SEPARACAO`, `ROTA` ou `CONCLUIDO`). Preserva a linha canônica de previsão em `pedidos.observacoes` via `preserveForecastOnObsUpdate(order.observacoes, b.observacoes)` caso a edição omita a linha.
  - **`PENDENTE` para `SEPARACAO` (`POST /api/orders/:id/status`, `server.js:961`):** restrito a `['admin', 'cashier']` (sendo `cashier` limitado a pedidos próprios com `origem === 'BALCAO'`). Idempotente se já estiver em `'SEPARACAO'`. Bloqueia se `cancelled_at` preenchido ou se o status atual não for `'PENDENTE'`.
  - **Aprovação em lote para separação (`POST /api/logistics/orders/batch-approve-separation`, `server.js:1099-1145`):** restrito a `['admin']`. Dentro de `tx()`, aprova apenas pedidos em `'PENDENTE'` e `cancelled_at IS NULL` (`UPDATE pedidos SET status='SEPARACAO' ... WHERE id=? AND status='PENDENTE' AND cancelled_at IS NULL`), retornando `{ ok: true, approved_ids, skipped }` (com `current_status` e `reason` para itens ignorados ou alterados concorrentemente) e emitindo `orders_changed` e `dashboard_changed`.
  - **Reprogramação de previsão (`POST /api/logistics/orders/:id/reschedule-forecast`, `server.js:1146-1198`):** restrito a `['admin']`. Exige `nova_data` válida (`YYYY-MM-DD >= hojeIso` em Brasília) e `motivo` (5 a 500 caracteres). Atualiza `pedidos.observacoes` com `upsertForecastInObservacoes` apenas quando `status IN ('PENDENTE', 'SEPARACAO')` e `cancelled_at IS NULL` (HTTP `409` com `code: 'ORDER_STATUS_CONFLICT'` em conflito), gravando `RESCHEDULE_WEB_FORECAST` em `audit_logs`.
  - **`PENDENTE` ou `SEPARACAO` para `ROTA` (`POST /api/logistics/routes`, `server.js:998-1046`):** restrito a `['admin']`. Executa `validateRouteOrders(ids)` antes da roteirização externa e novamente dentro de `tx()`: rejeita pedidos inexistentes (`404`), cancelados (`409`), marcados como `RETIRADA` (`409`, `'Pedidos marcados como retirada não podem entrar em rota de entrega'`), sem endereço (`409`), fora de `['PENDENTE', 'SEPARACAO']` (`409`) ou já vinculados em `rota_pedidos` (`409`), retornando `conflict_ids`. Grava a data da rota usando `getBrasiliaIsoDate()`, insere em `rotas_logistica` (`status = 'PLANEJADA'`) e `rota_pedidos`, e executa `UPDATE pedidos SET status='ROTA' ... WHERE id=? AND status IN ('PENDENTE','SEPARACAO') AND cancelled_at IS NULL` exigindo `upd.changes === 1`.
  - **`ROTA` para `CONCLUIDO` (`POST /api/logistics/orders/:id/complete`, `server.js:1049`):** restrito a `['driver', 'admin']`. Idempotente se já `'CONCLUIDO'`. Exige `status === 'ROTA'`. Atualiza pedido para `'CONCLUIDO'` e atualiza `rotas_logistica.status = 'CONCLUIDA'` quando não restar nenhum pedido com `status <> 'CONCLUIDO'` na rota.
  - **Qualquer status ativo para `CONCLUIDO` (`POST /api/logistics/orders/complete-direct`, `server.js:1050-1098`):** restrito a `['admin']`. Executa dentro de `tx()`, rejeita cancelados (`409`), trata pedidos já `'CONCLUIDO'` de forma idempotente, atualiza atomica e condicionalmente (`WHERE id=? AND status<>'CONCLUIDO' AND cancelled_at IS NULL`), baixa `quantidade_reservada`, registra `movimentacoes_estoque` (`SAIDA_VENDA`), remove de `rota_pedidos`, grava auditoria `DIRECT_DELIVERY_COMPLETE` e emite `orders_changed` (`ids: newlyCompletedIds`), `stock_changed` e `dashboard_changed`.
  - **`ROTA` para `SEPARACAO` via falha/retorno (`POST /api/logistics/orders/:id/fail`, `server.js:1406`):** restrito a `['driver', 'admin']`. Exige `status === 'ROTA'`, retorna o pedido para `'SEPARACAO'`, registra em `pedido_retornos`, remove de `rota_pedidos` e de `rotas_logistica.sequencia_json`, e marca a rota como `'CONCLUIDA'` se não restarem pedidos em `'ROTA'` na mesma rota.
  - **Cancelamento (`POST /api/orders/:id/cancel` e `DELETE /api/orders/:id`, `server.js:959`):** restrito a `['admin', 'seller']`. Idempotente se `cancelled_at` já preenchido. Permitido exclusivamente para status `'PENDENTE'` ou `'SEPARACAO'` (HTTP `409` nos demais). Remove de `rota_pedidos` e de `sequencia_json`.

### 6.3. Baixa/estorno atômico de estoque e `idempotency_keys`
- **Transações atômicas (`src/db.js:294`):** todas as operações de estoque em pedidos e compras executam dentro de `tx(fn)`, que abre `BEGIN IMMEDIATE` (bloqueio de escrita imediato no SQLite WAL), executa `COMMIT` ao final ou `ROLLBACK` em qualquer exceção.
- **Ciclo de reserva, baixa e estorno:**
  - **Criação (`createOrder`, `server.js:121`):**
    - Agrupa quantidades duplicadas do mesmo `produto_id` no pedido.
    - Verifica `!Number(p.esgotado)` e `st.quantidade_disponivel >= q`.
    - Se `initialStatus === 'CONCLUIDO'` (`BALCAO` + `RETIRADA`): executa `UPDATE estoque SET quantidade_disponivel = quantidade_disponivel - ? WHERE produto_id = ? AND quantidade_disponivel >= ?` checando `changes === 1` e registra `movimentacoes_estoque` (`tipo = 'SAIDA_VENDA'`, `quantidade = -q`).
    - Se `initialStatus` for `'PENDENTE'` ou `'SEPARACAO'`: executa `UPDATE estoque SET quantidade_disponivel = quantidade_disponivel - ?, quantidade_reservada = quantidade_reservada + ? WHERE produto_id = ? AND quantidade_disponivel >= ?` checando `changes === 1` e registra `movimentacoes_estoque` (`tipo = 'RESERVA'`, `quantidade = -q`).
  - **Edição de pedido `PENDENTE` (`PUT /api/orders/:id`, `server.js:652`):** calcula `delta = q - oldQ`. Para itens removidos, devolve `quantidade` a `quantidade_disponivel` e subtrai de `quantidade_reservada`. Para itens alterados (`delta !== 0`), ajusta `quantidade_disponivel = quantidade_disponivel - delta` e `quantidade_reservada = quantidade_reservada + delta`. (Nota factual: embora exista um ramo `if (order.status === 'CONCLUIDO')` na função, a própria rota bloqueia edições quando `order.status !== 'PENDENTE'`, e a rota de edição não grava registros em `movimentacoes_estoque`.)
  - **Conclusão de entrega (`complete` linha 694 e `complete-direct` linha 695):** reduz `quantidade_reservada = MAX(0, quantidade_reservada - q)` (sem mexer em `quantidade_disponivel`, já deduzida na reserva) e registra `movimentacoes_estoque` (`tipo = 'SAIDA_VENDA'`, `quantidade = -q`, `quantidade_anterior = st.quantidade_disponivel`, `quantidade_posterior = st.quantidade_disponivel`).
  - **Cancelamento (`server.js:653`):** para cada item, verifica `Number(st.quantidade_reservada) >= Number(it.quantidade)`; se menor, lança HTTP `409` abortando toda a transação. Devolve `quantidade_disponivel = quantidade_disponivel + q`, reduz `quantidade_reservada = MAX(0, quantidade_reservada - q)` e grava `movimentacoes_estoque` (`tipo = 'CANCELAMENTO_PEDIDO'`, `quantidade = +q`).
  - **Reconciliação (`GET /api/admin/reconcile`, `server.js:874`):** compara `estoque.quantidade_reservada` com a soma de `pedido_itens.quantidade` dos pedidos não cancelados em `('PENDENTE', 'SEPARACAO', 'ROTA')` e lista divergências.
- **`idempotency_keys` (`src/db.js:171-175`, `server.js:91, 436, 644-649, 698`):**
  - Tabela com restrição `UNIQUE(user_id, route, key_value)`.
  - Header `idempotency-key` validado por `idempotencyKey(req)` (`/^[A-Za-z0-9._:-]{8,120}$/`).
  - Em replay, retorna `prior.response_status` e `JSON.parse(prior.response_json)` com cabeçalho `'x-idempotent-replay': 'true'`.
  - Rotas protegidas por idempotência:
    1. `POST /api/orders` (`server.js:644-649`): apaga registros com `created_at < datetime('now','-1 day')` antes de consultar/gravar.
    2. `POST /api/clients` (`server.js:436`): consulta e grava resposta `201` (sem expiração automática nessa rota).
    3. `POST /api/logistics/orders/:id/proof` (`server.js:698`): consulta e grava resposta `201` (sem expiração automática nessa rota).

### 6.4. Cálculo de lucro e custos (`src/db.js:143-144, 156-167`, `server.js:103-117, 121, 244, 246, 266-268, 652, 740-763, 795-871, 1238-1240`)
- **Rastreamento histórico de custos (`setProductCost`, `server.js:103-117`):**
  - Mantém histórico temporal na tabela `produto_custos_historico` (`tipo_ajuste` em `'COMPRA'`, `'AJUSTE_MANUAL'`, `'INVENTARIO'`, `'INICIAL'`).
  - Se `oldCost === cost` e já existe linha ativa (`data_fim IS NULL`), não altera o histórico. Caso contrário, encerra o registro vigente (`SET data_fim = nowIso`), insere novo registro com `data_fim = NULL` e atualiza `produtos.preco_custo`.
  - Disparada em: `POST /api/products` (`'INICIAL'`, linha 246), `PUT /api/products/:id` quando `preco_custo` muda (`'AJUSTE_MANUAL'`, linha 267) e `POST /api/purchases/:id/receive` quando `custo_unitario > 0` (`'COMPRA'`, linha 1239).
- **Snapshot de custo no item de pedido (`server.js:121, 652`):**
  - Em `createOrder`, grava `pedido_itens.custo_unitario_aplicado = Number(p.preco_custo || 0)`.
  - Em `PUT /api/orders/:id`, preserva `x.old.custo_unitario_aplicado` quando o item já existia ou usa `Number(x.p.preco_custo || 0)`.
- **Fórmulas em `GET /api/dashboard` (`server.js:244`), `GET /api/reports` (`server.js:737-763`) e `GET /api/admin/profit-report` (`server.js:795-830`):**
  - Filtrados por `status = 'CONCLUIDO'` (em `dashboard`, também `cancelled_at IS NULL`).
  - Custo unitário efetivo: `COALESCE(NULLIF(pi.custo_unitario_aplicado, 0), pr.preco_custo, 0)`.
  - `custo_total` = `ROUND(COALESCE(SUM(pi.quantidade * custo_efetivo), 0), 2)`.
  - `lucro` = `ROUND(COALESCE(SUM(pi.subtotal - (pi.quantidade * custo_efetivo)), 0), 2)`.
  - `margem_pct` = `(lucro * 100.0 / receita)` arredondado a 1 casa decimal (`0` se `receita <= 0`).
- **Histórico por faixa de custo (`GET /api/products/:id/costs-history`, `server.js:833-871`):** agrega vendas concluídas no intervalo `[data_inicio, data_fim)` usando `COALESCE(NULLIF(pi.custo_unitario_aplicado, 0), h.custo)`.

### 6.5. Compras e fornecedores — Inbound (`server.js:917-1292`)
- **Fornecedores e catálogo de aquisição (`server.js:937-1103`):** CRUD completo para `admin` em `/api/suppliers` (exclusão lógica `ativo = 0`) e associação N:N em `fornecedor_produtos` com `custo_aquisicao`, `lead_time_dias`, `quantidade_minima_compra`, `preferencial` e `codigo_referencia_fornecedor` via `ON CONFLICT(fornecedor_id, produto_id) DO UPDATE`.
- **Pedidos de compra (`server.js:1105-1203`):**
  - Numeração sequencial anual `PC-YYYY-NNNNNN` (`POST /api/purchases`, linha 1131-1132).
  - Status permitidos (`src/db.js:225`, `server.js:1183`): `'PENDENTE'`, `'CONFIRMADO'`, `'A_CAMINHO'`, `'RECEBIDO_PARCIAL'`, `'CONCLUIDO'`, `'CANCELADO'`. Criação nasce como `'CONFIRMADO'` com `previsao_entrega` explícita ou calculada por `lead_time_padrao_dias` (padrão 5 dias).
  - `enrichPurchase(c)` (`server.js:917-935`): calcula `diff_dias` entre `previsao_entrega` e a data atual (`nowIso`) e atribui `lead_status`: `'CONCLUIDO'`, `'CANCELADO'`, `'ATRASADO'` (`diff_dias < 0`), `'HOJE'` (`diff_dias === 0`) ou `'NO_PRAZO'` (`diff_dias > 0`).
  - Cancelamento (`POST /api/purchases/:id/cancel`, linha 1192-1203): proibido se `status === 'CONCLUIDO'` (HTTP `409`).
- **Recebimento de mercadorias (`POST /api/purchases/:id/receive`, `server.js:1205-1254`):**
  - Bloqueia compras em `'CONCLUIDO'` ou `'CANCELADO'` (HTTP `409`).
  - Dentro da função `tx(fn)`, aceita `b.receber_tudo` (recebe o saldo restante `quantidade_pedida - quantidade_recebida`) ou `b.itens` para recebimento parcial.
  - Para cada item com `qRec > 0`: cria registro em `estoque` se ausente, incrementa `estoque.quantidade_disponivel`, insere `movimentacoes_estoque` (`tipo = 'ENTRADA_COMPRA'`), incrementa `compra_itens.quantidade_recebida` e atualiza o custo histórico via `setProductCost(it.produto_id, Number(it.custo_unitario), 'COMPRA', cid, motivo, user.sub)` quando `custo_unitario > 0`.
  - Atualiza `compras.status` para `'CONCLUIDO'` (preenchendo `data_conclusao = CURRENT_TIMESTAMP`) se todos os itens atingiram `quantidade_recebida >= quantidade_pedida`, ou `'RECEBIDO_PARCIAL'` se ao menos um item teve entrada.
- **Resumo e bipagem inbound:** `GET /api/inbound/summary` (`server.js:1256-1265`) contabiliza compras aguardando, previstas para hoje, atrasadas e concluídas no mês; `GET /api/inbound/barcode` (`server.js:1267-1292`) localiza item por `codigo_barras` ou `sku` dentro de uma compra específica (`compra_id`) ou no catálogo global.

### 6.6. Fuso horário, Previsão de Entrega e Expedição Web (`server.js:1, 4, 5, 189-441, 473, 475`, `src/timezone.js:1-193`, `src/delivery-forecast.js:1-484`)
- **`server.js:1`:** define `process.env.TZ = 'America/Sao_Paulo'` antes dos imports.

#### 6.6.1. Módulo `src/timezone.js` — Constantes, Funções Exportadas e Importações (`src/timezone.js:1-193`)
- **Constante e funções exportadas (100% das exportações de `src/timezone.js`):**
  - `export const BRASILIA_TZ = 'America/Sao_Paulo'` (`src/timezone.js:2`): identificador IANA do fuso oficial de Brasília (UTC-3).
  - `export function parseUtcSqliteDate(val)` (`src/timezone.js:9-23`): normaliza entradas para objeto `Date` UTC válido (ou retorna `null` quando vazio ou inválido):
    1. Se `!val` -> retorna `null`.
    2. Se `val instanceof Date` -> retorna `val` quando `!isNaN(val.getTime())`, ou `null` caso contrário.
    3. Converte `s = String(val).trim()`; se vazio -> retorna `null`.
    4. Se `s` corresponder a timestamp numérico de 10 a 13 dígitos (`/^\d{10,13}$/`) -> instancia `new Date(Number(s))` e retorna se válido (`!isNaN(d.getTime())`), senão `null`.
    5. Se `s` corresponder a string no formato SQLite sem fuso (`/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(\.\d+)?$/`), gerada em UTC pelo `CURRENT_TIMESTAMP` do SQLite -> substitui o espaço `' '` por `'T'` e anexa `'Z'` (`s = s.replace(' ', 'T') + 'Z'`) para interpretação em UTC.
    6. Instancia `new Date(s)` e retorna `d` se `!isNaN(d.getTime())`, ou `null` caso contrário.
  - `export function formatBrasiliaDateTime(val, options = {})` (`src/timezone.js:28-35`): resolve `const d = parseUtcSqliteDate(val) || (val instanceof Date ? val : new Date())`; se `isNaN(d.getTime())`, retorna `String(val || '-')`; caso contrário retorna `d.toLocaleString('pt-BR', { timeZone: BRASILIA_TZ, ...options })`.
  - `export function formatBrasiliaDate(val, options = {})` (`src/timezone.js:40-47`): utiliza a mesma resolução de `d` e guarda de data inválida (`String(val || '-')`), retornando somente a data formatada via `d.toLocaleDateString('pt-BR', { timeZone: BRASILIA_TZ, ...options })`.
  - `export function formatBrasiliaTime(val, options = {})` (`src/timezone.js:52-59`): utiliza a mesma resolução de `d` e guarda de data inválida (`String(val || '-')`), retornando somente a hora formatada via `d.toLocaleTimeString('pt-BR', { timeZone: BRASILIA_TZ, ...options })`.
  - `export function getBrasiliaNow()` (`src/timezone.js:64-74`): instancia `const now = new Date()` e retorna `{ iso: now.toISOString(), timezone: BRASILIA_TZ, formatted: formatBrasiliaDateTime(now), date: formatBrasiliaDate(now), time: formatBrasiliaTime(now), timestamp: now.getTime() }`.
  - `export function getWeekdayFromIso(isoDate)` (`src/timezone.js:103-108`): função pura que valida `'YYYY-MM-DD'` via `parseIsoDateParts` (validando ano, mês e dia reais em UTC) e retorna o dia da semana ISO (`1` = segunda-feira ... `6` = sábado, `7` = domingo) ou `null`.
  - `export function addDaysIso(isoDate, days)` (`src/timezone.js:113-122`): função pura que soma/subtrai dias inteiros sobre `'YYYY-MM-DD'` usando `Date.UTC` sem efeito de DST/fuso do SO, retornando `'YYYY-MM-DD'` ou `null`.
  - `export function formatShortBrDate(isoDate)` (`src/timezone.js:127-131`): função pura que formata `'YYYY-MM-DD'` como `'DD/MM'` (ou `''` se inválida).
  - `export function formatFullBrDate(isoDate)` (`src/timezone.js:136-140`): função pura que formata `'YYYY-MM-DD'` como `'DD/MM/YYYY'` (ou `''` se inválida).
  - `export function getBrasiliaParts(date = new Date())` (`src/timezone.js:145-185`): usa `Intl.DateTimeFormat('en-CA', { timeZone: BRASILIA_TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })` para extrair `{ year, month, day, weekday, hour, minute, isoDate, hhmm }` no fuso fixo `America/Sao_Paulo`, normalizando `hour === 24` para `0`.
  - `export function getBrasiliaIsoDate(date = new Date())` (`src/timezone.js:190-192`): retorna `getBrasiliaParts(date).isoDate` (`'YYYY-MM-DD'`).
- **Mapeamento integral de arquivos que importam `src/timezone.js`:**
  - `server.js` (`server.js:4`): importa `{ formatBrasiliaDateTime, formatBrasiliaDate, formatBrasiliaTime, getBrasiliaNow, getBrasiliaParts, getBrasiliaIsoDate, getWeekdayFromIso, formatShortBrDate, BRASILIA_TZ }`. Invoca `formatBrasiliaDateTime` em `/health` (`server.js:473`), `getBrasiliaNow` em `/api/system/time` (`server.js:475`), `getBrasiliaIsoDate` em `POST /api/logistics/routes` (`server.js:1032`), `reschedule-forecast` (`server.js:1152`) e `GET /api/store-config` (`server.js:1435`), `getBrasiliaParts` em `web-expedition` (`server.js:1201`) e `web-review-alerts` (`server.js:1342`), `getWeekdayFromIso` em `formatWeekdayNameFromIso` (`server.js:367`) e `reschedule-forecast` (`server.js:1153`), e `formatShortBrDate` em `buildRescheduleLabel` (`server.js:372`).
  - `src/delivery-forecast.js` (`src/delivery-forecast.js:1-7`): importa `{ addDaysIso, formatFullBrDate, formatShortBrDate, getBrasiliaParts, getWeekdayFromIso }`.
  - `src/pdf.js` (`src/pdf.js:3`): importa `{ formatBrasiliaDateTime }` e o invoca nos 6 pontos de emissão de data/hora nos PDFs (`src/pdf.js:243, 297, 412, 503, 511, 551`).

#### 6.6.2. Módulo `src/delivery-forecast.js` — Motor Determinístico de Previsão & Helpers Zero-DDL (`src/delivery-forecast.js:1-484`)
- **Normalizadores e helpers de calendário:**
  - `CANONICAL_DAYS` (`src/delivery-forecast.js:13-20`): mapeia `'segunda'` (`1`) até `'sabado'` (`6`), excluindo domingo (`7`).
  - `normalizeBairroKey(str)` (`src/delivery-forecast.js:52-54`): normaliza string em minúsculas, NFD sem diacríticos e espaços colapsados.
  - `normalizeDayKey(dia)` (`src/delivery-forecast.js:59-71`): aceita inteiro `1..6`, string `'1'..'6'` ou aliases (`'segunda'`, `'segunda-feira'`, `'terca'`, `'terca-feira'`, `'quarta'`, `'quarta-feira'`, `'quinta'`, `'quinta-feira'`, `'sexta'`, `'sexta-feira'`, `'sabado'`).
  - `normalizeHolidays(rawHolidays)` (`src/delivery-forecast.js:97-118`): aceita strings ISO `'YYYY-MM-DD'` ou objetos `{ data, descricao, ativo }`, descartando datas inválidas.
  - `getPreviousOperationalDay(targetIsoDate, activeWeekdaysSet, activeHolidaysSet)` (`src/delivery-forecast.js:123-137`): recua de `offset = 1` até `60` dias a partir de `targetIsoDate` até encontrar o último dia da semana ativo que não conste em `activeHolidaysSet`.
- **Motor `calculateDeliveryForecast({ bairro, schedule, config, now } = {})` (`src/delivery-forecast.js:205-346`):**
  1. Se o bairro for vazio, não houver dias ativos em `schedule` ou o bairro não pertencer a nenhum dia ativo, retorna `buildUncoveredResult()` (`covered: false, label: 'A combinar com a equipe'`).
  2. Resolve configurações com defaults: `same_day_enabled = true`, `same_day_cutoff_weekday = '11:00'`, `same_day_cutoff_saturday = '10:00'`, `fixed_route_prev_day_cutoff = '14:00'`, `holidays_enabled = true`.
  3. Classifica `isDaily = activeDays.length >= 2 && matchingDays.length === activeDays.length` (bairros presentes em todos os dias ativos do cronograma quando há pelo menos 2 dias ativos).
  4. **Regra para bairros de atendimento diário (`isDaily === true`, linhas 252-279):**
     - Corte do dia atual: `sameDayCutoffSaturday` (`'10:00'` padrão) aos sábados (`weekday === 6`) ou `sameDayCutoffWeekday` (`'11:00'` padrão) de segunda a sexta.
     - Se hoje é dia operacional do bairro e não é feriado, `sameDayEnabled === true` e `currentHhmm < todayCutoff`, prevê entrega para **hoje** (`is_today: true`, `after_cutoff: false`).
     - Caso contrário (após o corte ou em dia não operacional/feriado), avança `offset = 1..45` até o próximo dia operacional do bairro fora dos feriados ativos.
  5. **Regra para demais bairros / rota fixa (`isDaily === false`, linhas 280-304):**
     - Avança `offset = 0..60` dias buscando o próximo dia operacional do bairro (`matchingWeekdaysSet.has(wd) && !activeHolidaysSet.has(candidate)`).
     - Calcula `prevOpDay = getPreviousOperationalDay(candidate, activeWeekdaysSet, activeHolidaysSet)` (dia operacional imediatamente anterior à entrega, pulando feriados e dias inativos).
     - Considera o candidato elegível somente se `hojeIso < prevOpDay` ou (`hojeIso === prevOpDay && currentHhmm < fixedRoutePrevDayCutoff`, padrão `'14:00'`). Se `hojeIso === prevOpDay && currentHhmm >= fixedRoutePrevDayCutoff`, marca `after_cutoff = true` e avança para o próximo ciclo.
  6. Retorna `{ covered, is_daily, data_prevista, dia, dia_nome, label, is_today, after_cutoff, cutoff_time, detalhe, active_days }`, com `label` formatado como `'Hoje (Dia, DD/MM)'`, `'Amanhã (Dia, DD/MM)'` ou `'Dia, DD/MM'`.
- **Helpers Zero-DDL em `pedidos.observacoes` (`src/delivery-forecast.js:348-484`):**
  - `upsertForecastInObservacoes(obs, dataIso, label)` (`366-407`): insere, substitui ou remove a linha canônica `Previsão de entrega: DD/MM/YYYY — <label>` (ou `Previsão de entrega: <label>` quando `dataIso` é nulo, caso de `RETIRADA`), sem duplicar linhas correspondentes a `FORECAST_LINE_RE`.
  - `parseForecastFromObservacoes(obs)` (`412-456`): extrai `{ previsao_entrega_data, previsao_entrega_label }` aceitando formato brasileiro `DD/MM/YYYY` ou ISO `YYYY-MM-DD`.
  - `preserveForecastOnObsUpdate(oldObs, newObs)` (`461-484`): preserva automaticamente a linha de previsão existente em `oldObs` quando uma edição comum (`PUT /api/orders/:id`) envia `observacoes` sem ela.

#### 6.6.3. Defaults de Bairros, Cache de Regras e Helpers de Expedição em `server.js` (`server.js:189-441`)
- **Cidade e lista fallback de 97 bairros (`server.js:189-191, 395-441`):** `DEFAULT_CITY_NAME = 'Governador Valadares'`, `DEFAULT_STATE_UF = 'MG'` e `DEFAULT_GV_BAIRROS` contendo **97** bairros pré-definidos. `getCityBairros()` mescla `DEFAULT_GV_BAIRROS`, bairros presentes em `delivery.routes_schedule`, `clientes.bairro` e `rota_bairros` na primeira leitura quando `delivery.city_bairros` ainda não existe em `configuracoes`.
- **Defaults de entrega e retirada (`DELIVERY_CONFIG_DEFAULTS`, `server.js:205-219`):**
  - `delivery.same_day_enabled = '1'`, `delivery.same_day_cutoff_weekday = '11:00'`, `delivery.same_day_cutoff_saturday = '10:00'`, `delivery.fixed_route_prev_day_cutoff = '14:00'`, `delivery.holidays_enabled = '1'`, `delivery.holidays = '[]'`, `delivery.review_alert_enabled = '1'`, `delivery.review_alert_interval_min = '15'`, `delivery.review_alert_time_weekday = '11:30'`, `delivery.review_alert_time_saturday = '10:30'`, `store.pickup_enabled = '1'`, `store.pickup_hours_text = 'Segunda a Sexta: 07:30 às 17:30 | Sábado: 07:30 às 12:00'`, `store.pickup_address_note = 'Retirada no balcão da loja física após confirmação da separação.'`.
- **Cache em memória (`deliveryConfigCache`, `server.js:221-237`):** TTL de `5000` ms em produção/desenvolvimento e `0` ms quando `process.env.NODE_ENV === 'test'`; invalidado por `invalidateDeliveryConfigCache()` em alterações de bairros, rotas de entrega ou configurações.
- **Helpers operacionais:** `isAddressComplete(endereco)` (`server.js:351-357`: exige mínimo 8 caracteres e número ou logradouro + 2 palavras), `buildMapsQuery(...)` (`server.js:358-364`: prioriza coordenadas válidas do pedido, depois do cliente, depois endereço + bairro + cidade/UF) e `enrichOrderForecast(order)` (`server.js:335-350`: retorna `'Retirada na loja física'` para `RETIRADA` ou extrai previsão de `observacoes`).
- **Uso no servidor e SQLite:**
  - `GET /health` (`server.js:473`) e `GET /api/system/time` (`server.js:475`) retornam horário de Brasília.
  - Consultas de relatórios e dashboards em `server.js` (`540-542, 1625-1778, 2176-2185`) usam modificador `'localtime'` do SQLite (`date(created_at, 'localtime')`, `datetime('now', '-7 days', 'localtime')` e `datetime('now', '-30 days', 'localtime')`).
  - **Nota factual sobre uso de UTC em datas ISO:** `createOrder` (`server.js:174`), `POST /api/purchases` (`server.js:2042`), `enrichPurchase` (`server.js:1839`) e `GET /api/inbound/summary` (`server.js:2178`) extraem `YYYY-MM-DD` com `new Date().toISOString().slice(0, 10)` (UTC), enquanto `POST /api/logistics/routes` (`server.js:1032`), `reschedule-forecast` (`server.js:1152`), `web-expedition` (`server.js:1201`), `web-review-alerts` (`server.js:1342`) e `GET /api/store-config` (`server.js:1435`) usam `getBrasiliaIsoDate()` / `getBrasiliaParts()` (`America/Sao_Paulo`).

### 6.7. Motor de eventos SSE (`server.js:21-137, 476-503`)
- **Estruturas em memória (`server.js:21-22`):** `sseClients = new Set()` e `sseTickets = new Map()`.
- **Emissão de ticket descartável (`POST /api/events/ticket`, `server.js:476-481`):**
  - Exige `requireRole(req, ['admin', 'seller', 'cashier', 'driver', 'web_client'])`.
  - Gera token aleatório de 32 bytes em `base64url`, armazena `{ role: user.role, sub: user.sub, expires: Date.now() + 30_000 }` (validade de 30 segundos) e retorna HTTP `201 { ticket }`.
- **Conexão de stream (`GET /api/events`, `server.js:482-503`):**
  - Lê `ticket` da query string e remove imediatamente de `sseTickets` (uso único).
  - Se ausente, inválido ou expirado (`client.expires < Date.now()`), responde `204 {}`.
  - Remove sockets destruídos/encerrados de `sseClients` e impõe limite máximo de **3 streams simultâneos por usuário (`client.sub`)**, encerrando o stream mais antigo (`oldest.end()`) caso `userStreams.length >= 3`.
  - Abre conexão HTTP `200` com `content-type: text/event-stream; charset=utf-8`, `cache-control: no-cache, no-transform`, `connection: keep-alive`, `x-accel-buffering: no`, `referrer-policy: no-referrer`, escreve `: connected\n\n`, registra `_clientRole` e `_clientSub` em `res`, adiciona em `sseClients` e remove no evento `'close'` de `req` e `res`.
- **Heartbeat e limpeza (`server.js:132-137`):**
  - A cada `25000` ms, envia `: ping\n\n` a todos os clientes conectados (removendo os que falharem no `write`).
  - A cada `120000` ms (`LOGIN_WINDOW_MS * 2`), remove tickets vencidos de `sseTickets` e buckets expirados.
- **`broadcastEvent(type, payload = {})` (`server.js:45-85`) — matriz de entrega por role e isolamento por `_clientSub`:**
  - Remove campos internos `_targetWebUserIds` e `_clientSub` antes de serializar `publicPayload` para os clientes.
  - `admin` (ou conexão sem `_clientRole`): recebe todos os eventos emitidos.
  - `driver`: recebe somente `routes_changed`, `orders_changed`, `returns_changed`.
  - `web_client`: recebe somente `products_changed`, `stock_changed`, `orders_changed`, `prices_changed`, `settings_changed`.
    - **Isolamento estrito de `orders_changed` por `_clientSub` (`server.js:71-82`):** para `role === 'web_client'` quando `type === 'orders_changed'`, exige `client._clientSub` válido; se `publicPayload.ids` for um array (ex.: aprovações/conclusões em lote), filtra apenas os `oid` cujo `resolveOrderWebUserIds(oid)` contenha `sub` (não envia se vazio); para evento de pedido único, exige que `sub` conste em `_targetWebUserIds` ou `resolveOrderWebUserIds(publicPayload.id)`.
  - `cashier`: recebe somente `stock_changed`, `products_changed`, `orders_changed`, `prices_changed`, `clients_changed`.
  - `seller`: recebe somente `stock_changed`, `products_changed`, `clients_changed`, `orders_changed`, `prices_changed`, `returns_changed`, `routes_changed`, `seller_routes_changed`.
- **Disparo automático via `setAuditCallback` (`server.js:86-131`, acionado por `audit()` em `src/db.js:357`):**
  - Sempre emite `audit_changed`.
  - Mapeia `action` e `entity` para emissão automática de: `orders_changed` (já enriquecido com `_targetWebUserIds = resolveOrderWebUserIds(entityId, after)`), `dashboard_changed`, `stock_changed`, `products_changed`, `clients_changed`, `routes_changed`, `returns_changed`, `prices_changed`, `users_changed`, `settings_changed`, `suppliers_changed` e `purchases_changed`.
  - Eventos adicionais emitidos diretamente nas rotas: `seller_routes_changed` (`server.js:466, 658`), `city_bairros_changed` (`server.js:1460`), `delivery_routes_changed` (`server.js:1460, 1608`) e `settings_changed` (`server.js:1607, 1624`).
