import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import request from 'supertest';
import { PDFDocument, PDFArray, PDFRawStream } from 'pdf-lib';
import { server } from '../server.js';
import { db, STORAGE } from '../src/db.js';
import { hashPassword } from '../src/auth.js';
import { sortPortfolioItems } from '../src/portfolioPdf.js';

const CP1252_REV = {
  0x80: '€', 0x82: '‚', 0x83: 'ƒ', 0x84: '„', 0x85: '…', 0x86: '†', 0x87: '‡',
  0x88: 'ˆ', 0x89: '‰', 0x8A: 'Š', 0x8B: '‹', 0x8C: 'Œ', 0x8E: 'Ž', 0x91: '‘',
  0x92: '’', 0x93: '“', 0x94: '”', 0x95: '•', 0x96: '–', 0x97: '—', 0x98: '˜',
  0x99: '™', 0x9A: 'š', 0x9B: '›', 0x9C: 'œ', 0x9E: 'ž', 0x9F: 'Ÿ'
};

function decodeWin1252Bytes(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    if (b >= 0x80 && b <= 0x9F && CP1252_REV[b]) {
      out += CP1252_REV[b];
    } else {
      out += String.fromCharCode(b);
    }
  }
  return out;
}

function extractStreamContent(pdfDoc, refOrObj) {
  const obj = pdfDoc.context.lookup(refOrObj);
  if (obj instanceof PDFRawStream) {
    const filter = obj.dict.get(pdfDoc.context.obj('Filter'));
    const raw = obj.contents;
    if (filter && String(filter).includes('FlateDecode')) {
      return zlib.inflateSync(Buffer.from(raw)).toString('latin1');
    }
    return Buffer.from(raw).toString('latin1');
  }
  if (obj instanceof PDFArray) {
    let combined = '';
    for (let i = 0; i < obj.size(); i++) {
      combined += '\n' + extractStreamContent(pdfDoc, obj.get(i));
    }
    return combined;
  }
  return '';
}

function extractPdfLibText(pdfDoc) {
  const chunks = [];
  for (const page of pdfDoc.getPages()) {
    const contents = page.node.Contents();
    if (!contents) continue;
    const body = extractStreamContent(pdfDoc, contents);

    const hexRegex = /<([0-9A-Fa-f]+)>\s*Tj/g;
    let m;
    while ((m = hexRegex.exec(body)) !== null) {
      const hex = m[1];
      const bytes = [];
      for (let i = 0; i < hex.length; i += 2) {
        bytes.push(parseInt(hex.slice(i, i + 2), 16));
      }
      chunks.push(decodeWin1252Bytes(bytes));
    }

    const litRegex = /\(((?:\\.|[^\\)])*)\)\s*Tj/g;
    while ((m = litRegex.exec(body)) !== null) {
      const unescaped = m[1]
        .replace(/\\\(/g, '(')
        .replace(/\\\)/g, ')')
        .replace(/\\\\/g, '\\');
      const bytes = Array.from(unescaped, c => c.charCodeAt(0));
      chunks.push(decodeWin1252Bytes(bytes));
    }
  }
  return chunks.join('\n');
}

function binaryResponseParser(res, callback) {
  const chunks = [];
  res.on('data', chunk => chunks.push(chunk));
  res.on('end', () => callback(null, Buffer.concat(chunks)));
}

// 1x1 valid PNG (68 bytes)
const TINY_PNG_DATA_URL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=';
// Minimal WebP RIFF header (unsupported by pdf-lib, must fall back to placeholder)
const FAKE_WEBP_DATA_URL = 'data:image/webp;base64,' + Buffer.from('RIFF\x1a\x00\x00\x00WEBPVP8 \x0e\x00\x00\x000123456789abcd', 'latin1').toString('base64');

describe('Visual Portfolio PDF Engine (3 Modes)', () => {
  let adminToken;
  let sellerToken;
  let cat1Id;
  let cat2Id;
  let emptyCatId;
  let tableId;
  let promoValidId;
  let promoIgnoredId;
  let soldOutId;
  let noWholesaleId;
  let zeroByteImgProdId;
  let webpImgProdId;
  let scheduledPromoProdId;

  beforeAll(async () => {
    db.prepare('INSERT OR IGNORE INTO usuarios (id, nome, email, senha_hash, role, ativo) VALUES (?, ?, ?, ?, ?, ?)').run(
      'port-admin-1', 'Portfolio Admin', 'portadmin@xiquim.local', hashPassword('TestPass123!'), 'admin', 1
    );
    db.prepare('INSERT OR IGNORE INTO usuarios (id, nome, email, senha_hash, role, ativo) VALUES (?, ?, ?, ?, ?, ?)').run(
      'port-seller-1', 'Portfolio Seller', 'portseller@xiquim.local', hashPassword('TestPass123!'), 'seller', 1
    );

    adminToken = (await request(server)
      .post('/api/auth/login')
      .send({ email: 'portadmin@xiquim.local', password: 'TestPass123!' })).body.token;
    sellerToken = (await request(server)
      .post('/api/auth/login')
      .send({ email: 'portseller@xiquim.local', password: 'TestPass123!' })).body.token;

    const cat1 = (await request(server)
      .post('/api/categories')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ nome: 'Bebidas Geladas', ordem: 1 })).body.item;
    const cat2 = (await request(server)
      .post('/api/categories')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ nome: 'Snacks', ordem: 2 })).body.item;
    const emptyCat = (await request(server)
      .post('/api/categories')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ nome: 'Categoria Vazia Sem Ativos', ordem: 3 })).body.item;
    cat1Id = cat1.id;
    cat2Id = cat2.id;
    emptyCatId = emptyCat.id;

    // 1. Produto com promoção válida (< preco_base) e preço atacado
    promoValidId = (await request(server)
      .post('/api/products')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ nome: 'Refrigerante Cola 2L', preco_base: 22.0, categoria_id: cat1.id })).body.item.id;
    await request(server)
      .post(`/api/products/${promoValidId}/promotions`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ nome: 'Promo Valida', preco_promocional: 15.9 });
    await request(server)
      .post(`/api/products/${promoValidId}/images`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ data_url: TINY_PNG_DATA_URL, principal: true });

    // 2. Produto com promoção >= preco_base (deve ser ignorada -> usar preco_base 20,00)
    promoIgnoredId = (await request(server)
      .post('/api/products')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ nome: 'Suco Integral 1L', preco_base: 20.0, categoria_id: cat1.id })).body.item.id;
    await request(server)
      .post(`/api/products/${promoIgnoredId}/promotions`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ nome: 'Promo Maior', preco_promocional: 25.0 });

    // 3. Produto esgotado = 1 (deve entrar normalmente sem texto "esgotado")
    soldOutId = (await request(server)
      .post('/api/products')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ nome: 'Energetico Turbo 473ml', preco_base: 12.5, categoria_id: cat1.id })).body.item.id;
    await request(server)
      .post(`/api/products/${soldOutId}/sold-out`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ esgotado: 1 });

    // 4. Produto sem preço atacado (deve omitir ATACADO e '—') e sem foto
    noWholesaleId = (await request(server)
      .post('/api/products')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ nome: 'Agua Sem Gas 500ml', preco_base: 4.2, categoria_id: cat1.id })).body.item.id;

    // 5. Produto com imagem de 0 bytes em disco (resiliência)
    zeroByteImgProdId = (await request(server)
      .post('/api/products')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ nome: 'Batata Chips 100g', preco_base: 8.9, categoria_id: cat2.id })).body.item.id;
    const zeroDir = path.join(STORAGE, 'product-images', zeroByteImgProdId);
    fs.mkdirSync(zeroDir, { recursive: true });
    const zeroFile = path.join(zeroDir, 'zero-img.jpg');
    fs.writeFileSync(zeroFile, Buffer.alloc(0));
    db.prepare('INSERT INTO produto_imagens(id,produto_id,arquivo_path,mime_type,tamanho_bytes,principal,ordem) VALUES(?,?,?,?,?,?,?)').run(
      'zero-img', zeroByteImgProdId, `product-images/${zeroByteImgProdId}/zero-img.jpg`, 'image/jpeg', 0, 1, 1
    );

    // 6. Produto com imagem WEBP/inválida (resiliência)
    webpImgProdId = (await request(server)
      .post('/api/products')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ nome: 'Amendoim Salgado 150g', preco_base: 6.5, categoria_id: cat2.id })).body.item.id;
    await request(server)
      .post(`/api/products/${webpImgProdId}/images`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ data_url: FAKE_WEBP_DATA_URL, principal: true });

    // 7. Produto dedicado ao teste de promoção agendada
    scheduledPromoProdId = (await request(server)
      .post('/api/products')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ nome: 'Chocolate Ao Leite 90g', preco_base: 10.0, categoria_id: cat2.id })).body.item.id;

    // 8, 9, 10 -> Total = 10 produtos ativos para validar paginação Math.ceil(10/9) = 2 páginas
    for (let i = 1; i <= 3; i++) {
      await request(server)
        .post('/api/products')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ nome: `Item Extra Sem Categoria ${i} 🎉`, preco_base: 10 + i });
    }

    // Produto inativo (NÃO deve aparecer no portfólio)
    const inactiveId = (await request(server)
      .post('/api/products')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ nome: 'Produto Inativo Oculto', preco_base: 99.0 })).body.item.id;
    await request(server)
      .delete(`/api/products/${inactiveId}`)
      .set('Authorization', `Bearer ${adminToken}`);

    // Criar tabela de preço global (atacado) e aplicar target: 'ALL'
    tableId = (await request(server)
      .post('/api/price-tables')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        nome: 'Atacado Geral',
        itens: [
          { produto_id: promoValidId, preco: 14.5, quantidade_minima: 6 },
          { produto_id: promoIgnoredId, preco: 18.0, quantidade_minima: 1 },
          { produto_id: soldOutId, preco: 11.0, quantidade_minima: 12 }
        ]
      })).body.item.id;

    await request(server)
      .post('/api/price-tables/apply')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ tabela_id: tableId, target: 'ALL' });
  });

  afterAll(() => {
    db.prepare("DELETE FROM configuracoes WHERE chave IN ('mass_price_table_all','portfolio_pdf_dirty','portfolio_pdf_updated_at')").run();
    server.close();
  });

  it('1. Ordena categorias por ordem ASC, nome ASC e produtos por nome ASC (sem categoria no fim)', () => {
    const sorted = sortPortfolioItems([
      { id: 'u2', nome: 'Zebra', categoria_ordem: null, categoria_nome: null },
      { id: 'c2', nome: 'Beta', categoria_ordem: 2, categoria_nome: 'Snacks' },
      { id: 'u1', nome: 'Abacaxi', categoria_ordem: null, categoria_nome: null },
      { id: 'c1', nome: 'Coca', categoria_ordem: 1, categoria_nome: 'Bebidas' }
    ]);
    expect(sorted.map(x => x.id)).toEqual(['c1', 'c2', 'u1', 'u2']);
  });

  it('2. Modo client: paginação exata (10 -> 2 págs), 0 AcroForm, preços Varejo/Atacado (omite ATACADO sem tabela), esgotado sem selo e headers corretos', async () => {
    const res = await request(server)
      .get('/api/catalog/portfolio.pdf?mode=client')
      .set('Authorization', `Bearer ${adminToken}`)
      .buffer(true)
      .parse(binaryResponseParser);

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/application\/pdf/);
    expect(res.headers['access-control-allow-origin']).toBe('*');
    expect(Number(res.headers['content-length'])).toBe(res.body.length);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['x-content-type-options']).toBe('nosniff');

    const pdfDoc = await PDFDocument.load(res.body);
    expect(pdfDoc.getPageCount()).toBe(2); // Math.ceil(10 / 9) === 2
    expect(pdfDoc.getForm().getFields().length).toBe(0);

    const text = extractPdfLibText(pdfDoc);
    // Promoção válida (< preco_base): 15,90 e atacado 14,50
    expect(text).toContain('VAREJO: R$ 15,90');
    expect(text).toContain('ATACADO: R$ 14,50');
    // Promoção ignorada (>= preco_base): usa preco_base 20,00 (NÃO 25,00) e atacado 18,00
    expect(text).toContain('VAREJO: R$ 20,00');
    expect(text).not.toContain('VAREJO: R$ 25,00');
    expect(text).toContain('ATACADO: R$ 18,00');
    // Sem preço atacado -> exibe apenas VAREJO, sem ATACADO e sem '—'
    expect(text).toContain('VAREJO: R$ 4,20');
    expect(text).not.toContain('—');
    const aguaChunk = text.slice(text.indexOf('Agua Sem Gas 500ml'), text.indexOf('Energetico Turbo 473ml'));
    expect(aguaChunk).toContain('VAREJO: R$ 4,20');
    expect(aguaChunk).not.toContain('ATACADO:');
    // Esgotado = 1 listado normalmente, sem texto "esgotado"
    expect(text).toContain('Energetico Turbo 473ml');
    expect(text.toLowerCase()).not.toContain('esgotado');
    // Produto inativo ausente
    expect(text).not.toContain('Produto Inativo Oculto');
    // Paginação no rodapé
    expect(text).toContain('Pág. 1 / 2');
    expect(text).toContain('Pág. 2 / 2');
  });

  it('3. Modo noprice: 2 páginas, 0 campos AcroForm e card limpo (sem rótulos VAREJO/ATACADO)', async () => {
    const res = await request(server)
      .get('/api/catalog/portfolio.pdf?mode=noprice')
      .set('Authorization', `Bearer ${sellerToken}`)
      .buffer(true)
      .parse(binaryResponseParser);

    expect(res.status).toBe(200);
    expect(res.headers['access-control-allow-origin']).toBe('*');

    const pdfDoc = await PDFDocument.load(res.body);
    expect(pdfDoc.getPageCount()).toBe(2);
    expect(pdfDoc.getForm().getFields().length).toBe(0);

    const text = extractPdfLibText(pdfDoc);
    expect(text).toContain('Refrigerante Cola 2L');
    expect(text).not.toContain('VAREJO:');
    expect(text).not.toContain('ATACADO:');
  });

  it('4. Modo editable: campos AcroForm varejo_<id> e atacado_<id> (sem atacado_<id> quando nulo e varejo_<id> colado em VAREJO: R$)', async () => {
    const res = await request(server)
      .get('/api/catalog/portfolio.pdf?mode=editable')
      .set('Authorization', `Bearer ${adminToken}`)
      .buffer(true)
      .parse(binaryResponseParser);

    expect(res.status).toBe(200);
    expect(res.headers['access-control-allow-origin']).toBe('*');

    const pdfDoc = await PDFDocument.load(res.body);
    expect(pdfDoc.getPageCount()).toBe(2);

    const form = pdfDoc.getForm();
    const fields = form.getFields();
    expect(fields.length).toBe(13); // 3 produtos com atacado (6) + 7 sem atacado (7)

    const retailFieldPromo = form.getTextField(`varejo_${promoValidId}`);
    const wholesaleFieldPromo = form.getTextField(`atacado_${promoValidId}`);
    expect(retailFieldPromo.getText()).toBe('15,90');
    expect(wholesaleFieldPromo.getText()).toBe('14,50');
    expect(form.getTextField(`varejo_${promoIgnoredId}`).getText()).toBe('20,00');
    expect(form.getTextField(`atacado_${promoIgnoredId}`).getText()).toBe('18,00');

    const noWholesaleRetailField = form.getTextField(`varejo_${noWholesaleId}`);
    expect(noWholesaleRetailField.getText()).toBe('4,20');
    expect(fields.some(f => f.getName() === `atacado_${noWholesaleId}`)).toBe(false);

    expect(form.getTextField(`varejo_${soldOutId}`).getText()).toBe('12,50');
    expect(form.getTextField(`atacado_${soldOutId}`).getText()).toBe('11,00');

    // Campo varejo_<id> começa à esquerda do campo atacado_<id> (colado em "VAREJO: R$ ")
    const retailRect = retailFieldPromo.acroField.getWidgets()[0].getRectangle();
    const wholesaleRect = wholesaleFieldPromo.acroField.getWidgets()[0].getRectangle();
    expect(retailRect.x).toBeLessThan(wholesaleRect.x);

    // Produto sem atacado na mesma linha 0 fica centralizado verticalmente entre row1 e row2
    const noWholesaleRect = noWholesaleRetailField.acroField.getWidgets()[0].getRectangle();
    expect(noWholesaleRect.y).toBeLessThan(retailRect.y);
    expect(noWholesaleRect.y).toBeGreaterThan(wholesaleRect.y);
  });

  it('5. RBAC e validação de parâmetros: admin (200), seller (200/200/403), modo inválido (400), sem auth (401)', async () => {
    const unauth = await request(server).get('/api/catalog/portfolio.pdf?mode=client');
    expect(unauth.status).toBe(401);

    const sellerClient = await request(server)
      .get('/api/catalog/portfolio.pdf?mode=client')
      .set('Authorization', `Bearer ${sellerToken}`)
      .buffer(true)
      .parse(binaryResponseParser);
    expect(sellerClient.status).toBe(200);

    const sellerEditable = await request(server)
      .get('/api/catalog/portfolio.pdf?mode=editable')
      .set('Authorization', `Bearer ${sellerToken}`);
    expect(sellerEditable.status).toBe(403);

    const invalidMode = await request(server)
      .get('/api/catalog/portfolio.pdf?mode=invalido')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(invalidMode.status).toBe(400);
  });

  it('6. Invalidação por mutação (preço base / tabela atacado) e por promoção agendada cruzando portfolio_pdf_updated_at', async () => {
    // a) Mutação de preço base e preço na tabela
    const updProd = await request(server)
      .put(`/api/products/${noWholesaleId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ preco_base: 5.5 });
    expect(updProd.status).toBe(200);
    expect(db.prepare("SELECT valor FROM configuracoes WHERE chave='portfolio_pdf_dirty'").get()?.valor).toBe('1');

    const updTable = await request(server)
      .put(`/api/price-tables/${tableId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ itens: [{ produto_id: noWholesaleId, preco: 4.9, quantidade_minima: 6 }] });
    expect(updTable.status).toBe(200);

    const resAfterMutation = await request(server)
      .get('/api/catalog/portfolio.pdf?mode=editable')
      .set('Authorization', `Bearer ${adminToken}`)
      .buffer(true)
      .parse(binaryResponseParser);
    expect(resAfterMutation.status).toBe(200);
    const docAfterMutation = await PDFDocument.load(resAfterMutation.body);
    const formAfterMutation = docAfterMutation.getForm();
    expect(formAfterMutation.getTextField(`varejo_${noWholesaleId}`).getText()).toBe('5,50');
    expect(formAfterMutation.getTextField(`atacado_${noWholesaleId}`).getText()).toBe('4,90');
    expect(db.prepare("SELECT valor FROM configuracoes WHERE chave='portfolio_pdf_dirty'").get()?.valor).toBe('0');

    // b) Promoção agendada que entrou em vigência entre portfolio_pdf_updated_at e agora (sem dirty = '1')
    const twoMinAgo = new Date(Date.now() - 120_000).toISOString();
    const oneMinAgo = new Date(Date.now() - 60_000).toISOString();
    db.prepare('INSERT INTO promocoes(id,produto_id,nome,preco_promocional,inicio,termino,ativo) VALUES(?,?,?,?,?,?,1)').run(
      'sched-promo-1', scheduledPromoProdId, 'Oferta Agendada', 7.25, oneMinAgo, null
    );
    db.prepare("INSERT OR REPLACE INTO configuracoes(chave,valor) VALUES('portfolio_pdf_dirty','0')").run();
    db.prepare("INSERT OR REPLACE INTO configuracoes(chave,valor) VALUES('portfolio_pdf_updated_at',?)").run(twoMinAgo);

    const resAfterScheduled = await request(server)
      .get('/api/catalog/portfolio.pdf?mode=editable')
      .set('Authorization', `Bearer ${adminToken}`)
      .buffer(true)
      .parse(binaryResponseParser);
    expect(resAfterScheduled.status).toBe(200);
    const docAfterScheduled = await PDFDocument.load(resAfterScheduled.body);
    expect(docAfterScheduled.getForm().getTextField(`varejo_${scheduledPromoProdId}`).getText()).toBe('7,25');
  });

  it('7. Filtro por category_id único (client/noprice/editable) preserva cache completo e slug seguro', async () => {
    const warmClient = await request(server)
      .get('/api/catalog/portfolio.pdf?mode=client')
      .set('Authorization', `Bearer ${adminToken}`)
      .buffer(true)
      .parse(binaryResponseParser);
    expect(warmClient.status).toBe(200);

    const exportsDir = path.join(STORAGE, 'exports');
    const exportsBefore = fs.readdirSync(exportsDir).sort();
    const clientFile = path.join(exportsDir, 'portfolio-client.pdf');
    const clientStatBefore = fs.statSync(clientFile);
    const clientBytesBefore = fs.readFileSync(clientFile);
    const dirtyBefore = db.prepare("SELECT valor FROM configuracoes WHERE chave='portfolio_pdf_dirty'").get()?.valor;

    const resClient = await request(server)
      .get(`/api/catalog/portfolio.pdf?mode=client&category_id=${cat2Id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .buffer(true)
      .parse(binaryResponseParser);
    expect(resClient.status).toBe(200);
    expect(resClient.headers['content-disposition']).toContain('portfolio-xiquim-vargas-snacks-client.pdf');
    const docClient = await PDFDocument.load(resClient.body);
    expect(docClient.getPageCount()).toBe(1);
    expect(docClient.getForm().getFields().length).toBe(0);
    const txtClient = extractPdfLibText(docClient);
    expect(txtClient).toContain('Batata Chips 100g');
    expect(txtClient).toContain('Amendoim Salgado 150g');
    expect(txtClient).toContain('Chocolate Ao Leite 90g');
    expect(txtClient).not.toContain('Refrigerante Cola 2L');
    expect(txtClient).not.toContain('Item Extra Sem Categoria');

    const resNoPrice = await request(server)
      .get(`/api/catalog/portfolio.pdf?mode=noprice&category_id=${cat2Id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .buffer(true)
      .parse(binaryResponseParser);
    expect(resNoPrice.status).toBe(200);
    expect(resNoPrice.headers['content-disposition']).toContain('portfolio-xiquim-vargas-snacks-noprice.pdf');
    const docNoPrice = await PDFDocument.load(resNoPrice.body);
    expect(docNoPrice.getPageCount()).toBe(1);
    expect(docNoPrice.getForm().getFields().length).toBe(0);
    const txtNoPrice = extractPdfLibText(docNoPrice);
    expect(txtNoPrice).toContain('Batata Chips 100g');
    expect(txtNoPrice).not.toContain('VAREJO:');
    expect(txtNoPrice).not.toContain('ATACADO:');

    const resEditable = await request(server)
      .get(`/api/catalog/portfolio.pdf?mode=editable&category_id=${cat2Id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .buffer(true)
      .parse(binaryResponseParser);
    expect(resEditable.status).toBe(200);
    expect(resEditable.headers['content-disposition']).toContain('portfolio-xiquim-vargas-snacks-editable.pdf');
    const docEditable = await PDFDocument.load(resEditable.body);
    const fieldNames = docEditable.getForm().getFields().map(f => f.getName());
    expect(fieldNames).toContain(`varejo_${zeroByteImgProdId}`);
    expect(fieldNames).not.toContain(`varejo_${promoValidId}`);

    expect(fs.readdirSync(exportsDir).sort()).toEqual(exportsBefore);
    expect(fs.statSync(clientFile).mtimeMs).toBe(clientStatBefore.mtimeMs);
    expect(fs.readFileSync(clientFile).equals(clientBytesBefore)).toBe(true);
    expect(db.prepare("SELECT valor FROM configuracoes WHERE chave='portfolio_pdf_dirty'").get()?.valor).toBe(dirtyBefore);
  });

  it('8. Filtro por category_ids múltiplos combina categorias sem incluir sem-categoria', async () => {
    const res = await request(server)
      .get(`/api/catalog/portfolio.pdf?mode=client&category_ids=${cat1Id},${cat2Id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .buffer(true)
      .parse(binaryResponseParser);
    expect(res.status).toBe(200);
    expect(res.headers['content-disposition']).toContain('portfolio-xiquim-vargas-categorias-client.pdf');
    const doc = await PDFDocument.load(res.body);
    expect(doc.getPageCount()).toBe(1); // 4 (cat1) + 3 (cat2) = 7 itens <= 9
    const text = extractPdfLibText(doc);
    expect(text).toContain('Refrigerante Cola 2L');
    expect(text).toContain('Batata Chips 100g');
    expect(text).not.toContain('Item Extra Sem Categoria');
  });

  it('9. RBAC com filtro ativo: seller recebe 200 em client/noprice e 403 em editable', async () => {
    const sellerClient = await request(server)
      .get(`/api/catalog/portfolio.pdf?mode=client&category_id=${cat1Id}`)
      .set('Authorization', `Bearer ${sellerToken}`)
      .buffer(true)
      .parse(binaryResponseParser);
    expect(sellerClient.status).toBe(200);

    const sellerNoPrice = await request(server)
      .get(`/api/catalog/portfolio.pdf?mode=noprice&category_id=${cat1Id}`)
      .set('Authorization', `Bearer ${sellerToken}`)
      .buffer(true)
      .parse(binaryResponseParser);
    expect(sellerNoPrice.status).toBe(200);

    const sellerEditable = await request(server)
      .get(`/api/catalog/portfolio.pdf?mode=editable&category_id=${cat1Id}`)
      .set('Authorization', `Bearer ${sellerToken}`);
    expect(sellerEditable.status).toBe(403);
  });

  it('10. Categoria ativa sem produtos ativos e categoria inexistente retornam 404 JSON amigável', async () => {
    const emptyRes = await request(server)
      .get(`/api/catalog/portfolio.pdf?mode=client&category_id=${emptyCatId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(emptyRes.status).toBe(404);
    expect(emptyRes.body?.error).toBe('Nenhum produto ativo encontrado nesta categoria.');

    const missingRes = await request(server)
      .get('/api/catalog/portfolio.pdf?mode=client&category_id=cat-inexistente-999')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(missingRes.status).toBe(404);
    expect(missingRes.body?.error).toBe('Categoria não encontrada ou inativa.');
  });
});
