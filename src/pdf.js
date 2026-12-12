import fs from 'node:fs';
import { one } from './db.js';
import { formatBrasiliaDateTime } from './timezone.js';
const CP1252 = { '€': '\x80', '‚': '\x82', 'ƒ': '\x83', '„': '\x84', '…': '\x85', '†': '\x86', '‡': '\x87', 'ˆ': '\x88', '‰': '\x89', 'Š': '\x8A', '‹': '\x8B', 'Œ': '\x8C', 'Ž': '\x8E', '‘': '\x91', '’': '\x92', '“': '\x93', '”': '\x94', '•': '\x95', '–': '\x96', '—': '\x97', '˜': '\x98', '™': '\x99', 'š': '\x9A', '›': '\x9B', 'œ': '\x9C', 'ž': '\x9E', 'Ÿ': '\x9F' };
function win1252(s) { return String(s ?? '').normalize('NFC').replace(/[€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ]/g, c => CP1252[c]).replace(/[\u0100-\uFFFF]/g, '?') }
function esc(s) { return win1252(s).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)') }
function wrap(s, n = 116) { const str = String(s ?? ''); if (str.length <= n) return [str]; const words = str.split(/\s+/); const out = []; let line = ''; for (let w of words) { while (w.length > n) { if (line) { out.push(line); line = '' } out.push(w.slice(0, n)); w = w.slice(n) } if ((line ? (line + ' ' + w) : w).length > n) { if (line) out.push(line); line = w } else line = line ? (line + ' ' + w) : w } if (line) out.push(line); return out.length ? out : [''] }
function buildPdf(pages, file, options = {}) {
  const fontSize = options.fontSize || 9.5;
  const lineHeight = options.lineHeight || (fontSize >= 9.5 ? 14 : 11);
  const leftMargin = options.leftMargin || (fontSize >= 9.5 ? 28 : 14);
  const topMargin = options.topMargin || (fontSize >= 9.5 ? 810 : 824);
  const objs = [];
  const add = x => { objs.push(x); return objs.length };
  const font = add('<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>');
  const pageRefs = [], contentRefs = [];
  for (const pg of pages) {
    const content = ['BT', `/F1 ${fontSize} Tf`, `${leftMargin} ${topMargin} Td`];
    pg.forEach((l, i) => {
      if (i) content.push(`0 -${lineHeight} Td`);
      content.push(`(${esc(l)}) Tj`);
    });
    content.push('ET');
    const stream = content.join('\n');
    contentRefs.push(add(`<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`));
    pageRefs.push(add('PLACEHOLDER'));
  }
  const pagesObj = objs.length + 1, catalogObj = pagesObj + 1;
  for (let i = 0; i < pageRefs.length; i++)objs[pageRefs[i] - 1] = `<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 ${font} 0 R >> >> /Contents ${contentRefs[i]} 0 R >>`;
  objs.push(`<< /Type /Pages /Kids [${pageRefs.map(x => x + ' 0 R').join(' ')}] /Count ${pageRefs.length} >>`);
  objs.push(`<< /Type /Catalog /Pages ${pagesObj} 0 R >>`);
  let out = '%PDF-1.4\n', offs = [0];
  for (let i = 0; i < objs.length; i++) {
    offs.push(Buffer.byteLength(out, 'latin1'));
    out += `${i + 1} 0 obj\n${objs[i]}\nendobj\n`;
  }
  const xref = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objs.length; i++)out += String(offs[i]).padStart(10, '0') + ' 00000 n \n';
  out += `trailer\n<< /Size ${objs.length + 1} /Root ${catalogObj} 0 R >>\nstartxref\n${xref}\n%%EOF`;
  fs.writeFileSync(file, Buffer.from(out, 'latin1'));
}
function paginate(lines, maxLines = 54, wrapCols = 94) {
  const pages = [];
  let page = [];
  for (const l of lines.flatMap(x => wrap(x, wrapCols))) {
    if (page.length >= maxLines) {
      pages.push(page);
      page = [];
    }
    page.push(l);
  }
  if (page.length) pages.push(page);
  return pages;
}
function formatUnitTag(u) {
  const s = String(u || '').trim();
  if (!s) return 'UN';
  const up = s.toUpperCase();
  if (up === 'UND' || up === 'UNIDADE' || up === 'UNIDADES') return 'UN';
  if (up === 'PCT' || up === 'PACOTE') return 'PCT';
  if (up === 'CX' || up === 'CAIXA') return 'CX';
  if (up === 'FD' || up === 'FARDO') return 'FD';
  if (up === 'LT' || up === 'LATA') return 'LT';
  if (up === 'POTE') return 'POTE';
  return up;
}
const THERMAL_COLS = 40;
const THERMAL_SEP = '-'.repeat(THERMAL_COLS);
function wrapThermalText(text, maxCols = THERMAL_COLS) {
  const rawLines = String(text ?? '').replace(/\r\n/g, '\n').split('\n');
  const out = [];
  for (const raw of rawLines) {
    const trimmed = raw.trim();
    if (!trimmed) {
      out.push('');
      continue;
    }
    const words = trimmed.split(/\s+/);
    let line = '';
    for (let w of words) {
      while (w.length > maxCols) {
        if (line) {
          out.push(line);
          line = '';
        }
        out.push(w.slice(0, maxCols));
        w = w.slice(maxCols);
      }
      if ((line ? `${line} ${w}` : w).length > maxCols) {
        if (line) out.push(line);
        line = w;
      } else {
        line = line ? `${line} ${w}` : w;
      }
    }
    if (line) out.push(line);
  }
  return out.length ? out : [''];
}
function formatThermalPair(left, right, maxCols = THERMAL_COLS) {
  const l = String(left ?? '').trim();
  const r = String(right ?? '').trim();
  if (!r) return wrapThermalText(l, maxCols);
  if (!l) return wrapThermalText(r, maxCols);
  const gap = maxCols - l.length - r.length;
  if (gap >= 1) return [`${l}${' '.repeat(gap)}${r}`];
  return [...wrapThermalText(l, maxCols), ...wrapThermalText(r.padStart(maxCols), maxCols)];
}
function centerThermalText(text, maxCols = THERMAL_COLS) {
  return wrapThermalText(text, maxCols).map(line => {
    const pad = Math.max(0, Math.floor((maxCols - line.length) / 2));
    return `${' '.repeat(pad)}${line}`;
  });
}
function resolveThermalStoreMeta(order) {
  let cnpj = order?.empresa_cnpj || '';
  let phone = order?.empresa_telefone || '';
  try {
    if (!cnpj) {
      const row = one("SELECT valor FROM configuracoes WHERE chave='store.cnpj'");
      if (row?.valor) cnpj = String(row.valor).trim();
    }
    if (!phone) {
      const row = one("SELECT valor FROM configuracoes WHERE chave='store.phone'");
      if (row?.valor) phone = String(row.valor).trim();
    }
  } catch { }
  return { cnpj: String(cnpj || '').trim(), phone: String(phone || '').trim() };
}
function resolveThermalAddressLine(order) {
  let endereco = order?.endereco;
  let bairro = order?.bairro;
  if (!String(endereco || '').trim() && !String(bairro || '').trim() && order?.cliente_id) {
    try {
      const c = one('SELECT endereco, bairro FROM clientes WHERE id=?', [order.cliente_id]);
      if (c) {
        endereco = c.endereco;
        bairro = c.bairro;
      }
    } catch { }
  }
  const parts = [endereco, bairro].map(v => String(v || '').trim()).filter(Boolean);
  return parts.length ? parts.join(' - ') : '';
}
function buildThermalPdf(lines, file) {
  const objs = [];
  const add = x => { objs.push(x); return objs.length };
  const fontRegular = add('<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>');
  const fontBold = add('<< /Type /Font /Subtype /Type1 /BaseFont /Courier-Bold /Encoding /WinAnsiEncoding >>');
  const fontSize = 8.5;
  const lineHeight = 11.5;
  const leftMargin = 11;
  const topMargin = 14;
  const bottomMargin = 22;
  const pageWidth = 226.77;
  const pageHeight = Number(Math.max(220, topMargin + (lines.length * lineHeight) + bottomMargin).toFixed(2));
  const startY = Number((pageHeight - topMargin - fontSize).toFixed(2));
  const content = ['BT', `${leftMargin} ${startY} Td`];
  let activeFont = '';
  lines.forEach((entry, i) => {
    const rawText = typeof entry === 'string' ? entry : String(entry?.text ?? '');
    const safeText = rawText.length > THERMAL_COLS ? rawText.slice(0, THERMAL_COLS) : rawText;
    const wantFont = (typeof entry === 'object' && entry?.bold) ? '/F2' : '/F1';
    if (i > 0) content.push(`0 -${lineHeight} Td`);
    if (wantFont !== activeFont) {
      content.push(`${wantFont} ${fontSize} Tf`);
      activeFont = wantFont;
    }
    content.push(`(${esc(safeText)}) Tj`);
  });
  content.push('ET');
  const stream = content.join('\n');
  const contentRef = add(`<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`);
  const pageRef = add('PLACEHOLDER');
  const pagesObj = objs.length + 1, catalogObj = pagesObj + 1;
  objs[pageRef - 1] = `<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] /Resources << /Font << /F1 ${fontRegular} 0 R /F2 ${fontBold} 0 R >> >> /Contents ${contentRef} 0 R >>`;
  objs.push(`<< /Type /Pages /Kids [${pageRef} 0 R] /Count 1 >>`);
  objs.push(`<< /Type /Catalog /Pages ${pagesObj} 0 R >>`);
  let out = '%PDF-1.4\n', offs = [0];
  for (let i = 0; i < objs.length; i++) {
    offs.push(Buffer.byteLength(out, 'latin1'));
    out += `${i + 1} 0 obj\n${objs[i]}\nendobj\n`;
  }
  const xref = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objs.length; i++)out += String(offs[i]).padStart(10, '0') + ' 00000 n \n';
  out += `trailer\n<< /Size ${objs.length + 1} /Root ${catalogObj} 0 R >>\nstartxref\n${xref}\n%%EOF`;
  fs.writeFileSync(file, Buffer.from(out, 'latin1'));
}
function formatOrderAddress(order) {
  let endereco = order?.endereco;
  let bairro = order?.bairro;
  let cidade = order?.cidade;
  let estado = order?.estado;
  let cep = order?.cep;
  if (!endereco && order?.cliente_id) {
    try {
      const c = one('SELECT endereco, bairro, cidade, estado, cep FROM clientes WHERE id=?', [order.cliente_id]);
      if (c) {
        endereco = c.endereco;
        bairro = c.bairro;
        cidade = c.cidade;
        estado = c.estado;
        cep = c.cep;
      }
    } catch { }
  }
  const parts = [];
  if (endereco) parts.push(endereco);
  if (bairro) parts.push(`Bairro: ${bairro}`);
  if (cidade) parts.push(`${cidade}${estado ? `/${estado}` : ''}`);
  if (cep) parts.push(`CEP: ${cep}`);
  return parts.length ? parts.join(' - ') : 'Endereço não informado';
}

function formatOrderPhone(order) {
  let telefone = order?.cliente_telefone ?? order?.telefone;
  if (!String(telefone || '').trim() && order?.cliente_id) {
    try {
      const c = one('SELECT telefone FROM clientes WHERE id=?', [order.cliente_id]);
      if (c?.telefone) telefone = c.telefone;
    } catch { }
  }
  const clean = String(telefone || '').trim();
  return clean || 'Não informado';
}

function resolveOrderOriginMeta(order) {
  const origemCode = String(order?.origem || 'BALCAO').trim().toUpperCase();
  const originLabels = {
    VENDEDOR: 'Vendedor Externo',
    BALCAO: 'Frente de Loja / Caixa',
    WEB: 'Loja Online'
  };
  const origemLabel = originLabels[origemCode] || String(order?.origem_label || '').trim() || origemCode || '-';

  let operadorNome = String(order?.operador_nome || '').trim();
  let operadorRole = String(order?.operador_role || '').trim().toLowerCase();
  if ((!operadorNome || !operadorRole) && order?.operador_id) {
    try {
      const op = one('SELECT nome, role FROM usuarios WHERE id=?', [order.operador_id]);
      if (op) {
        if (!operadorNome && op.nome) operadorNome = String(op.nome).trim();
        if (!operadorRole && op.role) operadorRole = String(op.role).trim().toLowerCase();
      }
    } catch { }
  }

  let actorLabel = 'Operador';
  let actorName = '';

  if (origemCode === 'VENDEDOR') {
    actorLabel = 'Vendedor';
    actorName = String(order?.vendedor_nome || '').trim();
    if (!actorName) {
      if (operadorRole === 'seller' && operadorNome) {
        actorName = operadorNome;
      } else {
        let clientSellerName = String(order?.cliente_vendedor_nome || '').trim();
        if (!clientSellerName && order?.cliente_id) {
          try {
            const row = one(
              'SELECT u.nome FROM clientes c LEFT JOIN usuarios u ON u.id=c.vendedor_id WHERE c.id=?',
              [order.cliente_id]
            );
            if (row?.nome) clientSellerName = String(row.nome).trim();
          } catch { }
        }
        actorName = clientSellerName || operadorNome;
      }
    }
  } else if (origemCode === 'WEB') {
    actorLabel = 'Usuário';
    actorName = String(order?.web_usuario_nome || '').trim();
    if (!actorName) {
      if (operadorRole === 'web_client' && operadorNome) {
        actorName = operadorNome;
      } else if (order?.cliente_id) {
        try {
          const row = one(
            'SELECT u.nome FROM usuario_clientes uc JOIN usuarios u ON u.id=uc.usuario_id WHERE uc.cliente_id=?',
            [order.cliente_id]
          );
          if (row?.nome) actorName = String(row.nome).trim();
        } catch { }
      }
      if (!actorName) actorName = operadorNome;
    }
  } else {
    actorLabel = 'Operador';
    actorName = operadorNome;
  }

  return {
    origemCode,
    origemLabel,
    actorLabel,
    actorName: actorName || 'Não informado'
  };
}

function makeThermalOrderPdf(order, items, file) {
  const storeMeta = resolveThermalStoreMeta(order);
  const phone = formatOrderPhone(order);
  const endLine = resolveThermalAddressLine(order);
  const originMeta = resolveOrderOriginMeta(order);
  const canal = String(order?.origem || 'BALCAO').toUpperCase();
  const modalidade = String(order?.modalidade_entrega || (canal === 'BALCAO' ? 'RETIRADA' : 'ENTREGA')).toUpperCase();
  const pedidoNum = String(order?.numero || order?.id || '-').trim();
  const lines = [
    ...centerThermalText('XIQUIM VARGAS').map(text => ({ text, bold: true })),
    ...centerThermalText('DISTRIBUIDORA DE BEBIDAS').map(text => ({ text, bold: true })),
    ...(storeMeta.cnpj ? centerThermalText(`CNPJ: ${storeMeta.cnpj}`) : []),
    ...(storeMeta.phone ? centerThermalText(`TEL: ${storeMeta.phone}`) : []),
    THERMAL_SEP,
    ...wrapThermalText(`PEDIDO: #${pedidoNum}`).map(text => ({ text, bold: true })),
    ...wrapThermalText(`DATA: ${formatBrasiliaDateTime(order?.created_at)}`),
    ...wrapThermalText(`CANAL: ${canal} | ${modalidade}`),
    ...wrapThermalText(`ORIGEM: ${originMeta.origemLabel}`),
    ...wrapThermalText(`${originMeta.actorLabel.toUpperCase()}: ${originMeta.actorName}`),
    ...wrapThermalText(`CLIENTE: ${order?.cliente_nome || 'Cliente Balcao'}`),
    ...wrapThermalText(`TELEFONE: ${phone}`),
    ...(endLine ? wrapThermalText(`END: ${endLine}`) : []),
    THERMAL_SEP,
    { text: 'ITENS DO PEDIDO', bold: true }
  ];
  for (const x of (items || [])) {
    const descLines = wrapThermalText(String(x?.produto_nome || 'Item').trim() || 'Item');
    for (const dl of descLines) lines.push(dl);
    const qty = Number(x?.quantidade || 0);
    const unitPrice = Number(x?.preco_unitario_aplicado || 0).toFixed(2);
    const subVal = Number(x?.subtotal || 0).toFixed(2);
    lines.push(...formatThermalPair(`${qty} x R$ ${unitPrice}`, `= R$ ${subVal}`));
  }
  const subtotal = Number(order?.subtotal_bruto ?? order?.total ?? 0);
  const descVal = Number(order?.desconto_tipo === 'PERCENTUAL' ? (subtotal * Number(order?.desconto_valor || 0) / 100) : (order?.desconto_valor || 0));
  const total = Number(order?.total ?? 0);
  lines.push(THERMAL_SEP);
  if (descVal > 0) {
    lines.push(...formatThermalPair('SUBTOTAL:', `R$ ${subtotal.toFixed(2)}`));
    lines.push(...formatThermalPair('DESCONTO:', `- R$ ${descVal.toFixed(2)}`));
  }
  lines.push(...formatThermalPair('TOTAL:', `R$ ${total.toFixed(2)}`).map(text => ({ text, bold: true })));
  lines.push(...formatThermalPair('PAGAMENTO:', String(order?.forma_pagamento || '-')));
  lines.push(...formatThermalPair('STATUS:', order?.pagamento_status === 'RECEBIDO' ? 'RECEBIDO' : 'NAO RECEBIDO'));
  if (order?.forma_pagamento === 'DINHEIRO' && order?.valor_recebido) {
    lines.push(...formatThermalPair('VALOR RECEBIDO:', `R$ ${Number(order.valor_recebido).toFixed(2)}`));
    lines.push(...formatThermalPair('TROCO:', `R$ ${Number(order.troco || 0).toFixed(2)}`));
  } else if (order?.forma_pagamento === 'CREDITO') {
    const credInfo = order.cartao_modalidade === 'PARCELADO' ? `${order.parcelas || 2}x` : 'A VISTA';
    lines.push(...formatThermalPair('MODALIDADE:', credInfo));
  }
  if (order?.observacoes && String(order.observacoes).trim()) {
    lines.push(THERMAL_SEP);
    for (const obsLine of wrapThermalText(`OBS: ${String(order.observacoes).trim()}`)) {
      lines.push(obsLine);
    }
  }
  lines.push(
    THERMAL_SEP,
    ...centerThermalText('Obrigado pela preferencia!'),
    ...centerThermalText('Doc. sem valor fiscal')
  );
  buildThermalPdf(lines, file);
}

function buildA4OrderLines(order, items) {
  const sep = '-'.repeat(94);
  const originMeta = resolveOrderOriginMeta(order);
  const lines = [
    'XIQUIM VARGAS - DISTRIBUIDORA DE BEBIDAS',
    '',
    ...(order?.numero ? [`Pedido: #${order.numero}`] : []),
    `Emissão: ${formatBrasiliaDateTime(order.created_at)}`,
    `Origem: ${originMeta.origemLabel}`,
    `${originMeta.actorLabel}: ${originMeta.actorName}`,
    `Cliente: ${order.cliente_nome}`,
    `Telefone: ${formatOrderPhone(order)}`,
    `Endereço: ${formatOrderAddress(order)}`,
    '',
    'ITENS',
    `QTD/UN  ${'DESCRIÇÃO'.padEnd(55, ' ')}${'UNITÁRIO'.padStart(15, ' ')}${'SUBTOTAL'.padStart(16, ' ')}`,
    sep
  ];
  for (const x of items) {
    let unit = x.unidade;
    if (!unit && x.produto_id) {
      try {
        const prod = one('SELECT unidade FROM produtos WHERE id=?', [x.produto_id]);
        if (prod?.unidade) unit = prod.unidade;
      } catch { }
    }
    const unitTag = formatUnitTag(unit);
    const qStr = (String(x.quantidade).padStart(3) + ' ' + unitTag).padEnd(7, ' ') + ' ';
    const descLines = wrap(String(x.produto_nome || '').trim(), 55);
    const firstDesc = (descLines[0] || '').padEnd(55, ' ');
    lines.push(`${qStr}${firstDesc}${`R$ ${Number(x.preco_unitario_aplicado).toFixed(2)}`.padStart(15)}${`R$ ${Number(x.subtotal).toFixed(2)}`.padStart(16)}`);
    for (let i = 1; i < descLines.length; i++) {
      lines.push(`        ${descLines[i]}`);
    }
  }
  lines.push(
    '',
    sep,
    `SUBTOTAL: R$ ${Number(order.subtotal_bruto ?? order.total).toFixed(2)}`,
    `DESCONTO ${order.desconto_tipo === 'PERCENTUAL' ? `(${Number(order.desconto_valor || 0).toFixed(2)}%)` : '(R$)'}: R$ ${Number(order.desconto_tipo === 'PERCENTUAL' ? (Number(order.subtotal_bruto || 0) * Number(order.desconto_valor || 0) / 100) : (order.desconto_valor || 0)).toFixed(2)}`,
    `TOTAL DO PEDIDO: R$ ${Number(order.total).toFixed(2)}`,
    '',
    ...wrap(`Observações: ${order.observacoes || '-'}`, 94),
    '',
    `Forma de pagamento: ${order.forma_pagamento || '-'}`,
    `Pagamento: ${order.pagamento_status === 'RECEBIDO' ? 'Recebido' : 'Não recebido'}`
  );
  if (order.forma_pagamento === 'DINHEIRO' && order.valor_recebido) {
    lines.push(`Valor recebido: R$ ${Number(order.valor_recebido).toFixed(2)}`);
    lines.push(`Troco: R$ ${Number(order.troco || 0).toFixed(2)}`);
  } else if (order.forma_pagamento === 'CREDITO') {
    lines.push(`Crédito: ${order.cartao_modalidade === 'PARCELADO' ? `${order.parcelas || 1}x` : 'À vista'}`);
  }
  lines.push(
    '',
    'Esse documento não possui valor fiscal'
  );
  return lines.filter(l => l !== null && l !== undefined);
}

export function makeOrderPdf(order, items, file) {
  if (order.origem === 'BALCAO') return makeThermalOrderPdf(order, items, file);
  buildPdf(paginate(buildA4OrderLines(order, items), 54, 94), file, { fontSize: 9.5, lineHeight: 14, leftMargin: 28, topMargin: 810 });
}

function formatBrlCell(val, width = 11) {
  if (val == null || !Number.isFinite(Number(val))) return '-'.padStart(width);
  return `R$ ${Number(val).toFixed(2).replace('.', ',')}`.padStart(width);
}

function formatMinQtyCell(item, width = 9) {
  if (item?.preco_tabela == null || item?.quantidade_minima == null) return '-'.padStart(width);
  const qty = Math.max(1, Math.trunc(Number(item.quantidade_minima)));
  const unit = formatUnitTag(item.unidade);
  return `${qty} ${unit}`.slice(0, width).padStart(width);
}

function normCatalogText(s) {
  return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().trim();
}

const CATALOG_KEYWORD_GROUPS = [
  { group: 'REFRIGERANTES', rx: /\b(REFRIGERANTES?|REFRI|COCA|GUARANA|FANTA|SPRITE|PEPSI|KUAT|SCHWEPPES|SODA|TONICA)\b/ },
  { group: 'CERVEJAS', rx: /\b(CERVEJAS?|CHOPP|PILSEN|PILSNER|LAGER|IPA|BRAHMA|SKOL|ANTARCTICA|HEINEKEN|BUDWEISER|STELLA|CORONA|SPATEN|BOHEMIA|AMSTEL|ITAIPAVA|PETRA|EISENBAHN)\b/ },
  { group: 'ÁGUAS', rx: /\b(AGUAS?)\b/ },
  { group: 'SUCOS', rx: /\b(SUCOS?|NECTAR|DEL VALLE|TAMPICO|KAPPO)\b/ },
  { group: 'ENERGÉTICOS', rx: /\b(ENERGETICOS?|ENERGY|RED BULL|REDBULL|MONSTER|TNT|FUSION|BALLY)\b/ },
  { group: 'BALAS E CONFEITOS', rx: /\b(BALAS?|CHICLETES?|PIRULITOS?|CONFEITOS?|DROPS|HALLS|MENTOS|TRIDENT|FINI|GOMAS?)\b/ },
  { group: 'DOCES E BISCOITOS', rx: /\b(DOCES?|BISCOITOS?|BOLACHAS?|CHOCOLATES?|BOMBONS?|WAFERS?|PACOCAS?)\b/ },
  { group: 'SALGADINHOS E SNACKS', rx: /\b(SALGADINHOS?|SNACKS?|BATATAS?|CHIPS|DORITOS|CHEETOS|RUFFLES|AMENDOINS?|TORRESMOS?)\b/ },
  { group: 'DESCARTÁVEIS E EMBALAGENS', rx: /\b(DESCARTAVE(L|IS)|EMBALAGENS?|COPOS?|PRATOS?|TALHERES?|GUARDANAPOS?|SACOLAS?|CANUDOS?|MARMITEX)\b/ },
  { group: 'DESTILADOS E VINHOS', rx: /\b(DESTILADOS?|VINHOS?|VODKA|WHISKY|WHISKEY|CACHACA|GIN|RUM|TEQUILA|CATUABA|CAMPARI|CONHAQUE|LICOR|ESPUMANTE)\b/ }
];

const STOP_WORDS = new Set(['O', 'A', 'OS', 'AS', 'DE', 'DA', 'DO', 'DAS', 'DOS', 'E', 'EM', 'COM', 'SEM', 'PARA', 'POR']);

function extractSignificantPrefix(nome) {
  const rawTokens = String(nome || '').trim().split(/[^A-Za-zÀ-ÖØ-öø-ÿ0-9]+/).filter(Boolean);
  for (const tok of rawTokens) {
    const key = normCatalogText(tok);
    if (key.length >= 2 && !STOP_WORDS.has(key)) {
      return { key, label: tok.toUpperCase() };
    }
  }
  const fallback = rawTokens[0] || '';
  return { key: normCatalogText(fallback), label: fallback.toUpperCase() };
}

function classifyCatalogItemGroup(item, prefixInfoByKey) {
  const explicit = String(item?.categoria_nome || '').trim();
  if (explicit) return explicit.toUpperCase();
  const normName = normCatalogText(item?.nome);
  for (const rule of CATALOG_KEYWORD_GROUPS) {
    if (rule.rx.test(normName)) return rule.group;
  }
  const pref = extractSignificantPrefix(item?.nome);
  if (pref.key && (prefixInfoByKey.get(pref.key)?.count || 0) >= 2) {
    return prefixInfoByKey.get(pref.key).label;
  }
  return 'OUTROS PRODUTOS';
}

export function makeCatalogPdf(items, file, options = {}) {
  const sep = '-'.repeat(94);
  const allItems = Array.isArray(items) ? items : [];
  const tableLabel = options?.tableName ? String(options.tableName).trim() : '';
  const lines = [
    'XIQUIM VARGAS - DISTRIBUIDORA DE BEBIDAS',
    'CATÁLOGO DE PRODUTOS',
    `Gerado em: ${formatBrasiliaDateTime(new Date())}`,
    `Tabela Geral vigente: ${tableLabel || 'Nenhuma ativa'}`,
    ''
  ];

  const promoItems = allItems
    .filter(x => x?.promocao_preco != null && Number(x.promocao_preco) > 0)
    .slice()
    .sort((a, b) => String(a.nome || '').localeCompare(String(b.nome || ''), 'pt-BR'));

  const promoKeys = new Set(promoItems.map(x => x?.id ?? x));
  const regularItems = allItems.filter(x => !promoKeys.has(x?.id ?? x));

  if (promoItems.length > 0) {
    lines.push('PROMOÇÃO');
    lines.push(`${'PRODUTO'.padEnd(43)} ${'UN'.padEnd(4)} ${'PREÇO BASE'.padStart(11)} ${'PROMOÇÃO'.padStart(11)} ${'TAB. GERAL'.padStart(11)} ${'QTD.MÍN'.padStart(9)}`);
    lines.push(sep);
    for (const x of promoItems) {
      const nameLines = wrap(String(x.nome || '').trim(), 43);
      const unitCol = formatUnitTag(x.unidade).slice(0, 4).padEnd(4);
      const baseCol = formatBrlCell(x.preco_base, 11);
      const promoCol = formatBrlCell(x.promocao_preco, 11);
      const tabCol = formatBrlCell(x.preco_tabela, 11);
      const minCol = formatMinQtyCell(x, 9);
      lines.push(`${(nameLines[0] || '').padEnd(43)} ${unitCol} ${baseCol} ${promoCol} ${tabCol} ${minCol}`);
      for (let i = 1; i < nameLines.length; i++) {
        lines.push(nameLines[i]);
      }
    }
    lines.push('');
  }

  if (regularItems.length > 0) {
    const prefixInfoByKey = new Map();
    for (const x of regularItems) {
      if (String(x?.categoria_nome || '').trim()) continue;
      const normName = normCatalogText(x?.nome);
      if (CATALOG_KEYWORD_GROUPS.some(rule => rule.rx.test(normName))) continue;
      const pref = extractSignificantPrefix(x?.nome);
      if (!pref.key) continue;
      const prev = prefixInfoByKey.get(pref.key);
      if (prev) prev.count += 1;
      else prefixInfoByKey.set(pref.key, { count: 1, label: pref.label });
    }

    const groupsMap = new Map();
    for (const x of regularItems) {
      const groupName = classifyCatalogItemGroup(x, prefixInfoByKey);
      if (!groupsMap.has(groupName)) groupsMap.set(groupName, []);
      groupsMap.get(groupName).push(x);
    }

    const sortedGroupNames = Array.from(groupsMap.keys()).sort((a, b) => {
      if (a === 'OUTROS PRODUTOS' && b !== 'OUTROS PRODUTOS') return 1;
      if (b === 'OUTROS PRODUTOS' && a !== 'OUTROS PRODUTOS') return -1;
      return a.localeCompare(b, 'pt-BR');
    });

    lines.push('DEMAIS PRODUTOS');
    lines.push(`${'PRODUTO'.padEnd(55)} ${'UN'.padEnd(4)} ${'PREÇO BASE'.padStart(11)} ${'TAB. GERAL'.padStart(11)} ${'QTD.MÍN'.padStart(9)}`);
    lines.push(sep);

    sortedGroupNames.forEach((groupName, gi) => {
      if (gi > 0) lines.push('');
      lines.push(`[${groupName}]`);
      const groupItems = groupsMap.get(groupName)
        .slice()
        .sort((a, b) => String(a.nome || '').localeCompare(String(b.nome || ''), 'pt-BR'));
      for (const x of groupItems) {
        const nameLines = wrap(String(x.nome || '').trim(), 55);
        const unitCol = formatUnitTag(x.unidade).slice(0, 4).padEnd(4);
        const baseCol = formatBrlCell(x.preco_base, 11);
        const tabCol = formatBrlCell(x.preco_tabela, 11);
        const minCol = formatMinQtyCell(x, 9);
        lines.push(`${(nameLines[0] || '').padEnd(55)} ${unitCol} ${baseCol} ${tabCol} ${minCol}`);
        for (let i = 1; i < nameLines.length; i++) {
          lines.push(nameLines[i]);
        }
      }
    });
  } else if (promoItems.length === 0) {
    lines.push('Nenhum produto ativo encontrado.');
  }

  lines.push(
    sep,
    '',
    'Consulte condições comerciais vigentes no pedido.'
  );
  buildPdf(paginate(lines, 54, 94), file, { fontSize: 9.5, lineHeight: 14, leftMargin: 28, topMargin: 810 });
}
export function makeStockPdf(items, file) { const sep = '-'.repeat(116); const lines = ['XIQUIM VARGAS', 'RELATÓRIO DE ESTOQUE INTELIGENTE', `Gerado em: ${formatBrasiliaDateTime(new Date())}`, `Total de produtos: ${items.length}`, '', 'PRODUTO                                                  | SKU             | DISPONÍVEL | RESERVADO | MÍNIMO | STATUS', sep]; for (const x of items) lines.push(`${String(x.nome || '').slice(0, 56).padEnd(56)} | ${String(x.sku || '').slice(0, 15).padEnd(15)} | ${String(x.quantidade_disponivel).padStart(10)} | ${String(x.quantidade_reservada).padStart(9)} | ${String(x.estoque_minimo).padStart(6)} | ${x.status || '-'}`); buildPdf(paginate(lines, 72, 116), file, { fontSize: 8, lineHeight: 11, leftMargin: 14, topMargin: 824 }) }

export function makeLoadingListPdf(data, file) {
  const sep = '-'.repeat(72);
  const lines = [
    'XIQUIM VARGAS - DISTRIBUIDORA DE BEBIDAS',
    'LISTA DE CARREGAMENTO LOGÍSTICO',
    ...(data.vendedor ? [`Vendedor: ${data.vendedor}`] : []),
    `Gerado em: ${formatBrasiliaDateTime(new Date())}`,
    `Total de pedidos: ${data.total_pedidos || 0}`,
    `Total de volumes: ${data.total_produtos || 0}`,
    '',
    'QTD/UN   DESCRIÇÃO DO PRODUTO',
    sep
  ];
  for (const p of data.produtos || []) {
    let unit = p.unidade;
    if (!unit && p.produto_id) {
      try {
        const prod = one('SELECT unidade FROM produtos WHERE id=?', [p.produto_id]);
        if (prod?.unidade) unit = prod.unidade;
      } catch { }
    }
    const unitTag = formatUnitTag(unit);
    const qStr = (String(p.quantidade_total).padStart(3) + ' ' + unitTag).padEnd(8, ' ') + ' ';
    const descLines = wrap(String(p.produto_nome || '').trim(), 63);
    lines.push(`${qStr}${descLines[0] || ''}`);
    for (let i = 1; i < descLines.length; i++) {
      lines.push(`         ${descLines[i]}`);
    }
  }
  lines.push(
    sep,
    '',
    `TOTAL GERAL DE VOLUMES: ${data.total_produtos || 0}`,
    `VARIEDADE DE PRODUTOS: ${(data.produtos || []).length}`,
    '',
    'Documento operacional para conferência de carregamento e expedição.'
  );
  buildPdf(paginate(lines, 44, 72), file, { fontSize: 12, lineHeight: 17, leftMargin: 28, topMargin: 805 });
}
export function makeBulkOrderPdf(ordersData, file) {
  const allPages = [];
  for (const { order, items } of ordersData) {
    const pages = paginate(buildA4OrderLines(order, items), 54, 94);
    allPages.push(...pages);
  }
  buildPdf(allPages, file, { fontSize: 9.5, lineHeight: 14, leftMargin: 28, topMargin: 810 });
}
