import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeOrderPdf } from '../src/pdf.js';

const CP1252_REV = {
  0x80: '€', 0x82: '‚', 0x83: 'ƒ', 0x84: '„', 0x85: '…', 0x86: '†', 0x87: '‡',
  0x88: 'ˆ', 0x89: '‰', 0x8a: 'Š', 0x8b: '‹', 0x8c: 'Œ', 0x8e: 'Ž', 0x91: '‘',
  0x92: '’', 0x93: '“', 0x94: '”', 0x95: '•', 0x96: '–', 0x97: '—', 0x98: '˜',
  0x99: '™', 0x9a: 'š', 0x9b: '›', 0x9c: 'œ', 0x9e: 'ž', 0x9f: 'Ÿ'
};

function decodeWin1252(raw) {
  let out = '';
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i);
    if (code >= 0x80 && code <= 0x9f && CP1252_REV[code]) {
      out += CP1252_REV[code];
    } else {
      out += raw[i];
    }
  }
  return out;
}

function extractPdfLines(buffer) {
  const text = Buffer.from(buffer).toString('latin1');
  const lines = [];
  const streamRegex = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let streamMatch;
  while ((streamMatch = streamRegex.exec(text)) !== null) {
    const streamBody = streamMatch[1];
    const tjRegex = /\(((?:\\.|[^\\)])*)\)\s*Tj/g;
    let tjMatch;
    while ((tjMatch = tjRegex.exec(streamBody)) !== null) {
      const unescaped = tjMatch[1]
        .replace(/\\\(/g, '(')
        .replace(/\\\)/g, ')')
        .replace(/\\\\/g, '\\');
      lines.push(decodeWin1252(unescaped));
    }
  }
  return lines;
}

function parseMediaBox(rawPdf) {
  const m = rawPdf.match(/\/MediaBox\s*\[\s*0\s+0\s+([0-9.]+)\s+([0-9.]+)\s*\]/);
  return m ? { width: Number(m[1]), height: Number(m[2]) } : null;
}

describe('Bematech MP-4200 HS 80mm Continuous Thermal PDF', () => {
  let tmpDir;

  beforeAll(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'xiquim-bematech-'));
  });

  afterAll(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('generates a valid continuous single-page 80mm PDF with dynamic height', () => {
    const smallFile = path.join(tmpDir, 'small.pdf');
    const largeFile = path.join(tmpDir, 'large.pdf');

    const baseOrder = {
      id: 'ord-1',
      numero: 'XV-2026-000123',
      origem: 'BALCAO',
      modalidade_entrega: 'RETIRADA',
      created_at: '2026-12-04T19:00:00Z',
      cliente_nome: 'Supermercado São João Batista Ltda',
      cliente_telefone: '(33) 99988-7766',
      endereco: 'Av. Brasil, 1500',
      bairro: 'Centro',
      subtotal_bruto: 100,
      desconto_tipo: 'VALOR',
      desconto_valor: 10,
      total: 90,
      forma_pagamento: 'DINHEIRO',
      pagamento_status: 'RECEBIDO',
      valor_recebido: 100,
      troco: 10,
      observacoes: 'Entregar na portaria lateral. Contato João (33) 98877-6655. Previsão: amanhã às 09:30.'
    };

    const oneItem = [
      {
        produto_nome: 'Cerveja Pilsen Especial Garrafa 600ml Caixa com 24 Unidades',
        quantidade: 2,
        preco_unitario_aplicado: 50,
        subtotal: 100
      }
    ];

    const manyItems = Array.from({ length: 18 }, (_, i) => ({
      produto_nome: `Bebida Teste Num ${i + 1} Embalagem Especial Promocional 2L`,
      quantidade: i + 1,
      preco_unitario_aplicado: 12.5,
      subtotal: (i + 1) * 12.5
    }));

    makeOrderPdf(baseOrder, oneItem, smallFile);
    makeOrderPdf({ ...baseOrder, numero: 'XV-2026-000124', total: 2137.5, subtotal_bruto: 2137.5, desconto_valor: 0 }, manyItems, largeFile);

    const smallBuf = fs.readFileSync(smallFile);
    const largeBuf = fs.readFileSync(largeFile);
    const smallRaw = smallBuf.toString('latin1');
    const largeRaw = largeBuf.toString('latin1');

    expect(smallRaw.startsWith('%PDF-')).toBe(true);
    expect(smallRaw.trimEnd().endsWith('%%EOF')).toBe(true);
    expect(largeRaw.startsWith('%PDF-')).toBe(true);
    expect(largeRaw.trimEnd().endsWith('%%EOF')).toBe(true);

    expect(smallRaw).toContain('/Count 1');
    expect(largeRaw).toContain('/Count 1');
    expect(smallRaw).toContain('/BaseFont /Courier ');
    expect(smallRaw).toContain('/BaseFont /Courier-Bold ');
    expect(smallRaw).toContain('/F1 8.5 Tf');
    expect(smallRaw).toContain('/F2 8.5 Tf');
    expect(smallRaw).toContain('0 -11.5 Td');

    const smallBox = parseMediaBox(smallRaw);
    const largeBox = parseMediaBox(largeRaw);
    expect(smallBox).not.toBeNull();
    expect(largeBox).not.toBeNull();
    expect(smallBox.width).toBe(226.77);
    expect(largeBox.width).toBe(226.77);
    expect(largeBox.height).toBeGreaterThan(smallBox.height);
  });

  it('wraps customer, phone, items, and long observations within 40 columns without truncation', () => {
    const file = path.join(tmpDir, 'content.pdf');
    const order = {
      id: 'ord-2',
      numero: 'XV-2026-000777',
      origem: 'BALCAO',
      modalidade_entrega: 'ENTREGA',
      created_at: '2026-12-04T19:30:00Z',
      cliente_nome: 'Distribuidora e Mercearia Esperança do Vale Comércio Ltda',
      cliente_telefone: '(33) 99123-4567',
      endereco: 'Rua Vereador José Luís Nogueira, 645',
      bairro: 'Vila Bretas',
      subtotal_bruto: 250,
      desconto_tipo: 'PERCENTUAL',
      desconto_valor: 10,
      total: 225,
      forma_pagamento: 'CREDITO',
      pagamento_status: 'NAO_RECEBIDO',
      cartao_modalidade: 'PARCELADO',
      parcelas: 3,
      observacoes: 'Ligar antes no telefone (33) 99123-4567. Previsão de entrega entre 14h e 16h no depósito dos fundos.'
    };

    const items = [
      {
        produto_nome: 'Refrigerante Guaraná Pet 2 Litros Fardo com 6 Unidades',
        quantidade: 5,
        preco_unitario_aplicado: 50,
        subtotal: 250
      }
    ];

    makeOrderPdf(order, items, file);
    const buf = fs.readFileSync(file);
    const lines = extractPdfLines(buf);

    // Every single line must fit in 40 columns
    for (const line of lines) {
      expect(line.length).toBeLessThanOrEqual(40);
    }

    const joined = lines.join(' ');
    expect(joined).toContain('XIQUIM VARGAS');
    expect(joined).toContain('PEDIDO: #XV-2026-000777');
    expect(joined).toContain('CANAL: BALCAO | ENTREGA');
    expect(joined).toContain('CLIENTE: Distribuidora e Mercearia');
    expect(joined).toContain('Esperança do Vale Comércio Ltda');
    expect(joined).toContain('TELEFONE: (33) 99123-4567');
    expect(joined).toContain('END: Rua Vereador José Luís Nogueira,');
    expect(joined).toContain('Vila Bretas');
    expect(joined).toContain('5 x R$ 50.00');
    expect(joined).toContain('= R$ 250.00');
    expect(joined).toContain('SUBTOTAL:');
    expect(joined).toContain('DESCONTO:');
    expect(joined).toContain('TOTAL:');
    expect(joined).toContain('R$ 225.00');
    expect(joined).toContain('3x');
    expect(joined).toContain('OBS: Ligar antes no telefone (33)');
    expect(joined).toContain('99123-4567. Previsão de entrega entre');
    expect(joined).toContain('14h e 16h no depósito dos fundos.');
    expect(joined).toContain('Obrigado pela preferencia!');
  });
});
