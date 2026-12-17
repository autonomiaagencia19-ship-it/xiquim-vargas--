import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const DEFAULT_TEMPLATE_PATH = path.resolve(__dirname, 'assets', 'portfolio-bg-template.jpg');

export const LAYOUT = {
  page: {
    width: 595,
    height: 842
  },
  grid: {
    cols: 3,
    rows: 3,
    perPage: 9,
    marginX: 28,
    gapX: 16,
    cardW: 169,
    topY: 646,
    bottomY: 40,
    gapY: 12,
    cardH: 194
  },
  title: {
    height: 23,
    gapAfter: 3,
    fontSize: 8.2,
    lineHeight: 10.5,
    maxLines: 2,
    padX: 4
  },
  photo: {
    sizeWithPrice: 130,
    sizeNoPrice: 160,
    padInner: 2
  },
  priceBox: {
    gapAbove: 4,
    height: 34,
    padX: 6,
    fontSize: 8.5,
    row1TopOffset: 12.5,
    row2TopOffset: 26.5,
    fieldHeight: 12,
    fieldGapAfterLabel: 3,
    bgColor: { r: 0xE2 / 255, g: 0xE8 / 255, b: 0xF0 / 255 }
  },
  placeholder: {
    bgColor: { r: 0xF1 / 255, g: 0xF5 / 255, b: 0xF9 / 255 },
    textColor: { r: 0x64 / 255, g: 0x74 / 255, b: 0x8B / 255 },
    fontSize: 18
  },
  footer: {
    x: 28,
    y: 10,
    fontSize: 7.5
  },
  templateFit: 'cover'
};

// CP1252 / WinAnsi codepoints above U+00FF supported by StandardFonts.Helvetica*
const WINANSI_EXTRA_CODEPOINTS = new Set([
  0x20AC, // €
  0x201A, // ‚
  0x0192, // ƒ
  0x201E, // „
  0x2026, // …
  0x2020, // †
  0x2021, // ‡
  0x02C6, // ˆ
  0x2030, // ‰
  0x0160, // Š
  0x2039, // ‹
  0x0152, // Œ
  0x017D, // Ž
  0x2018, // ‘
  0x2019, // ’
  0x201C, // “
  0x201D, // ”
  0x2022, // •
  0x2013, // –
  0x2014, // — (em-dash, WinAnsi 0x97)
  0x02DC, // ˜
  0x2122, // ™
  0x0161, // š
  0x203A, // ›
  0x0153, // œ
  0x017E, // ž
  0x0178  // Ÿ
]);

export function sanitizeWinAnsi(value) {
  const normalized = String(value ?? '')
    .normalize('NFC')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\u00A0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  let out = '';
  for (const ch of normalized) {
    const cp = ch.codePointAt(0);
    if ((cp >= 0x20 && cp <= 0x7E) || (cp >= 0xA0 && cp <= 0xFF) || WINANSI_EXTRA_CODEPOINTS.has(cp)) {
      out += ch;
    }
  }
  return out.replace(/\s+/g, ' ').trim();
}

const BRL_NUMBER_FMT = new Intl.NumberFormat('pt-BR', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2
});

export function formatPortfolioPrice(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '0,00';
  return sanitizeWinAnsi(BRL_NUMBER_FMT.format(n));
}

export function resolveRetailPrice(item) {
  const base = Number(item?.preco_base ?? 0);
  const safeBase = Number.isFinite(base) ? base : 0;
  const rawPromo = item?.promocao_preco;
  if (rawPromo !== null && rawPromo !== undefined && rawPromo !== '') {
    const promo = Number(rawPromo);
    if (Number.isFinite(promo) && promo > 0 && promo < safeBase) {
      return promo;
    }
  }
  return safeBase;
}

export function resolveWholesalePrice(item) {
  const raw = item?.preco_tabela;
  if (raw === null || raw === undefined || raw === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

export function sortPortfolioItems(items) {
  const list = Array.isArray(items) ? items.slice() : [];
  return list.sort((a, b) => {
    const ordA = (a?.categoria_ordem !== null && a?.categoria_ordem !== undefined && a?.categoria_ordem !== '' && Number.isFinite(Number(a.categoria_ordem)))
      ? Number(a.categoria_ordem)
      : 999999;
    const ordB = (b?.categoria_ordem !== null && b?.categoria_ordem !== undefined && b?.categoria_ordem !== '' && Number.isFinite(Number(b.categoria_ordem)))
      ? Number(b.categoria_ordem)
      : 999999;
    if (ordA !== ordB) return ordA - ordB;

    const catA = String(a?.categoria_nome ?? '').trim();
    const catB = String(b?.categoria_nome ?? '').trim();
    const catCmp = catA.localeCompare(catB, 'pt-BR', { sensitivity: 'base' });
    if (catCmp !== 0) return catCmp;

    const nameA = String(a?.nome ?? '').trim();
    const nameB = String(b?.nome ?? '').trim();
    const nameCmp = nameA.localeCompare(nameB, 'pt-BR', { sensitivity: 'base' });
    if (nameCmp !== 0) return nameCmp;

    return String(a?.id ?? '').localeCompare(String(b?.id ?? ''));
  });
}

function isJpegBuffer(buf) {
  return Boolean(buf && buf.length >= 3 && buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF);
}

function isPngBuffer(buf) {
  return Boolean(
    buf &&
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4E &&
    buf[3] === 0x47 &&
    buf[4] === 0x0D &&
    buf[5] === 0x0A &&
    buf[6] === 0x1A &&
    buf[7] === 0x0A
  );
}

function resolveSafeImagePath(item, storageDir) {
  const raw = item?.imagem_path ?? item?.arquivo_path ?? null;
  if (!raw || typeof raw !== 'string' || !raw.trim()) return null;

  const root = path.resolve(storageDir || process.env.STORAGE_DIR || path.join(process.cwd(), 'storage'));
  const normalizedRaw = raw.trim().replace(/[\\/]/g, path.sep);
  const candidate = path.isAbsolute(normalizedRaw)
    ? path.resolve(normalizedRaw)
    : path.resolve(root, normalizedRaw);

  const rootPrefix = root.endsWith(path.sep) ? root : root + path.sep;
  if (!candidate.startsWith(rootPrefix)) {
    return null;
  }
  return candidate;
}

function toExactUint8Array(buf) {
  if (!buf || !buf.length) return new Uint8Array(0);
  // pdf-lib JpegEmbedder does `new DataView(imageData.buffer)` without byteOffset;
  // copying into an exact-sized Uint8Array guarantees byteOffset === 0 for Node pooled Buffers.
  return Uint8Array.from(buf);
}

async function tryEmbedProductImage(pdfDoc, item, storageDir) {
  try {
    const fp = resolveSafeImagePath(item, storageDir);
    if (!fp || !fs.existsSync(fp)) return null;
    const stat = fs.statSync(fp);
    if (!stat.isFile() || stat.size <= 0) return null;

    const buf = fs.readFileSync(fp);
    if (!buf || buf.length === 0) return null;

    if (isJpegBuffer(buf)) {
      return await pdfDoc.embedJpg(toExactUint8Array(buf));
    }
    if (isPngBuffer(buf)) {
      return await pdfDoc.embedPng(toExactUint8Array(buf));
    }
    return null;
  } catch {
    return null;
  }
}

function wrapTitleLines(text, font, fontSize, maxWidth, maxLines = 2) {
  const clean = sanitizeWinAnsi(text);
  if (!clean) return [''];

  const ellipsis = '...';
  const fitWithEllipsis = (str) => {
    if (font.widthOfTextAtSize(str, fontSize) <= maxWidth) return str;
    let s = str;
    while (s.length > 0 && font.widthOfTextAtSize(s + ellipsis, fontSize) > maxWidth) {
      s = s.slice(0, -1).trimEnd();
    }
    return s ? s + ellipsis : ellipsis;
  };

  const words = clean.split(' ').filter(Boolean);
  const lines = [];
  let current = '';

  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    const candidate = current ? `${current} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, fontSize) <= maxWidth) {
      current = candidate;
      continue;
    }

    if (!current) {
      // Single word wider than maxWidth
      if (lines.length === maxLines - 1) {
        lines.push(fitWithEllipsis(word));
        return lines;
      }
      let chunk = word;
      while (chunk.length > 1 && font.widthOfTextAtSize(chunk, fontSize) > maxWidth) {
        chunk = chunk.slice(0, -1);
      }
      lines.push(chunk);
      const rest = word.slice(chunk.length);
      if (rest) {
        words.splice(i + 1, 0, rest);
      }
      current = '';
      continue;
    }

    if (lines.length === maxLines - 1) {
      const remaining = `${current} ${words.slice(i).join(' ')}`;
      lines.push(fitWithEllipsis(remaining));
      return lines;
    }

    lines.push(current);
    current = word;
    if (font.widthOfTextAtSize(current, fontSize) > maxWidth && lines.length === maxLines - 1) {
      const remaining = words.slice(i).join(' ');
      lines.push(fitWithEllipsis(remaining));
      return lines;
    }
  }

  if (current) {
    lines.push(fitWithEllipsis(current));
  }
  return lines.slice(0, maxLines);
}

function drawTemplateBackground(page, templateImage) {
  if (!templateImage) return;
  const pageW = LAYOUT.page.width;
  const pageH = LAYOUT.page.height;
  const imgW = templateImage.width;
  const imgH = templateImage.height;
  if (!imgW || !imgH) return;

  const scale = LAYOUT.templateFit === 'contain'
    ? Math.min(pageW / imgW, pageH / imgH)
    : Math.max(pageW / imgW, pageH / imgH);

  const drawW = imgW * scale;
  const drawH = imgH * scale;
  const drawX = (pageW - drawW) / 2;
  const drawY = (pageH - drawH) / 2;

  page.drawImage(templateImage, {
    x: drawX,
    y: drawY,
    width: drawW,
    height: drawH
  });
}

function drawPlaceholderBox(page, fontBold, boxX, boxY, boxSize) {
  const { bgColor, textColor, fontSize } = LAYOUT.placeholder;
  page.drawRectangle({
    x: boxX,
    y: boxY,
    width: boxSize,
    height: boxSize,
    color: rgb(bgColor.r, bgColor.g, bgColor.b)
  });

  const label = 'XV';
  const textW = fontBold.widthOfTextAtSize(label, fontSize);
  const textH = fontBold.heightAtSize(fontSize);
  page.drawText(label, {
    x: boxX + (boxSize - textW) / 2,
    y: boxY + (boxSize - textH) / 2 + 2,
    size: fontSize,
    font: fontBold,
    color: rgb(textColor.r, textColor.g, textColor.b)
  });
}

function drawDebugRect(page, x, y, width, height, color) {
  page.drawRectangle({
    x,
    y,
    width,
    height,
    borderColor: color,
    borderWidth: 0.6
  });
}

function sanitizeFieldSuffix(rawId, fallbackIndex) {
  const cleaned = String(rawId ?? fallbackIndex)
    .replace(/\./g, '_')
    .replace(/[^A-Za-z0-9_-]/g, '_');
  return cleaned || String(fallbackIndex);
}

export async function buildPortfolioPdfBuffer(items, options = {}) {
  const mode = String(options.mode || 'client').toLowerCase();
  if (!['client', 'noprice', 'editable'].includes(mode)) {
    throw new Error(`Modo de portfólio inválido: ${mode}`);
  }

  const debugBoxes = Boolean(options.debugBoxes);
  const storageDir = options.storageDir || process.env.STORAGE_DIR || path.join(process.cwd(), 'storage');

  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(`Portfólio de Produtos - Xiquim Vargas (${mode})`);
  pdfDoc.setCreator('Xiquim Vargas ERP');
  pdfDoc.setProducer('pdf-lib');

  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  // Embed template background ONCE outside page loop
  let templateBytes = options.templateBytes || null;
  if (!templateBytes) {
    const tplPath = options.templatePath || DEFAULT_TEMPLATE_PATH;
    if (!fs.existsSync(tplPath)) {
      throw new Error(`Template do papel timbrado não encontrado: ${tplPath}`);
    }
    templateBytes = fs.readFileSync(tplPath);
  }

  let templateImage = null;
  if (templateBytes && templateBytes.length > 0) {
    const buf = Buffer.isBuffer(templateBytes) ? templateBytes : Buffer.from(templateBytes);
    if (isJpegBuffer(buf)) {
      templateImage = await pdfDoc.embedJpg(toExactUint8Array(buf));
    } else if (isPngBuffer(buf)) {
      templateImage = await pdfDoc.embedPng(toExactUint8Array(buf));
    } else {
      throw new Error('Formato inválido para o template do papel timbrado (esperado JPEG ou PNG).');
    }
  }

  const activeItems = (Array.isArray(items) ? items : []).filter(
    item => item && (item.ativo === undefined || item.ativo === null || Number(item.ativo) === 1)
  );
  const sortedItems = sortPortfolioItems(activeItems);

  const perPage = LAYOUT.grid.perPage;
  const totalPages = Math.max(1, Math.ceil(sortedItems.length / perPage));
  const form = mode === 'editable' ? pdfDoc.getForm() : null;
  const usedFieldNames = new Set();

  const priceFontSize = LAYOUT.priceBox.fontSize;
  const retailLabel = 'VAREJO: R$';
  const wholesaleLabel = 'ATACADO: R$';
  const retailFieldXOffset = fontBold.widthOfTextAtSize(`${retailLabel} `, priceFontSize);
  const wholesaleFieldXOffset = fontBold.widthOfTextAtSize(`${wholesaleLabel} `, priceFontSize);

  for (let pageIdx = 0; pageIdx < totalPages; pageIdx++) {
    const page = pdfDoc.addPage([LAYOUT.page.width, LAYOUT.page.height]);
    drawTemplateBackground(page, templateImage);

    const start = pageIdx * perPage;
    const pageItems = sortedItems.slice(start, start + perPage);

    for (let slot = 0; slot < pageItems.length; slot++) {
      const item = pageItems[slot];
      const col = slot % LAYOUT.grid.cols;
      const row = Math.floor(slot / LAYOUT.grid.cols);

      const cardX = LAYOUT.grid.marginX + col * (LAYOUT.grid.cardW + LAYOUT.grid.gapX);
      const cardTopY = LAYOUT.grid.topY - row * (LAYOUT.grid.cardH + LAYOUT.grid.gapY);
      const cardBottomY = cardTopY - LAYOUT.grid.cardH;

      if (debugBoxes) {
        drawDebugRect(page, cardX, cardBottomY, LAYOUT.grid.cardW, LAYOUT.grid.cardH, rgb(0.9, 0.1, 0.1));
      }

      // 1. Product Title (top of card, centered, max 2 lines)
      const titleBoxBottomY = cardTopY - LAYOUT.title.height;
      const titleMaxW = LAYOUT.grid.cardW - LAYOUT.title.padX * 2;
      const titleLines = wrapTitleLines(item.nome, fontBold, LAYOUT.title.fontSize, titleMaxW, LAYOUT.title.maxLines);

      if (debugBoxes) {
        drawDebugRect(page, cardX, titleBoxBottomY, LAYOUT.grid.cardW, LAYOUT.title.height, rgb(0.1, 0.35, 0.9));
      }

      const totalTextH = titleLines.length * LAYOUT.title.lineHeight;
      const firstBaselineY = titleLines.length === 1
        ? titleBoxBottomY + (LAYOUT.title.height - LAYOUT.title.fontSize) / 2 + 1
        : cardTopY - ((LAYOUT.title.height - totalTextH) / 2) - LAYOUT.title.fontSize + 1;

      for (let li = 0; li < titleLines.length; li++) {
        const lineText = titleLines[li];
        const lineW = fontBold.widthOfTextAtSize(lineText, LAYOUT.title.fontSize);
        const lineX = cardX + (LAYOUT.grid.cardW - lineW) / 2;
        const lineY = firstBaselineY - li * LAYOUT.title.lineHeight;
        page.drawText(lineText, {
          x: lineX,
          y: lineY,
          size: LAYOUT.title.fontSize,
          font: fontBold,
          color: rgb(0, 0, 0)
        });
      }

      // 2. Product Photo (1:1 contain, one image read at a time)
      const isNoPrice = mode === 'noprice';
      const photoSize = isNoPrice ? LAYOUT.photo.sizeNoPrice : LAYOUT.photo.sizeWithPrice;
      const photoBoxX = cardX + (LAYOUT.grid.cardW - photoSize) / 2;
      const photoAreaTopY = titleBoxBottomY - LAYOUT.title.gapAfter;
      const photoBoxY = isNoPrice
        ? cardBottomY + ((photoAreaTopY - cardBottomY) - photoSize) / 2
        : photoAreaTopY - photoSize;

      if (debugBoxes) {
        drawDebugRect(page, photoBoxX, photoBoxY, photoSize, photoSize, rgb(0.05, 0.65, 0.25));
      }

      const embeddedImg = await tryEmbedProductImage(pdfDoc, item, storageDir);
      if (embeddedImg && embeddedImg.width > 0 && embeddedImg.height > 0) {
        const innerSize = photoSize - LAYOUT.photo.padInner * 2;
        const imgScale = Math.min(innerSize / embeddedImg.width, innerSize / embeddedImg.height);
        const drawW = embeddedImg.width * imgScale;
        const drawH = embeddedImg.height * imgScale;
        const drawX = photoBoxX + (photoSize - drawW) / 2;
        const drawY = photoBoxY + (photoSize - drawH) / 2;
        page.drawImage(embeddedImg, {
          x: drawX,
          y: drawY,
          width: drawW,
          height: drawH
        });
      } else {
        drawPlaceholderBox(page, fontBold, photoBoxX, photoBoxY, photoSize);
      }

      // 3. Price Block (only client & editable)
      if (!isNoPrice) {
        const priceBoxTopY = photoBoxY - LAYOUT.priceBox.gapAbove;
        const priceBoxY = priceBoxTopY - LAYOUT.priceBox.height;
        const { bgColor, padX, row1TopOffset, row2TopOffset, fieldHeight, fieldGapAfterLabel } = LAYOUT.priceBox;

        page.drawRectangle({
          x: cardX,
          y: priceBoxY,
          width: LAYOUT.grid.cardW,
          height: LAYOUT.priceBox.height,
          color: rgb(bgColor.r, bgColor.g, bgColor.b)
        });

        if (debugBoxes) {
          drawDebugRect(page, cardX, priceBoxY, LAYOUT.grid.cardW, LAYOUT.priceBox.height, rgb(0.95, 0.45, 0.05));
        }

        const retailVal = resolveRetailPrice(item);
        const retailStr = formatPortfolioPrice(retailVal);
        const wholesaleVal = resolveWholesalePrice(item);
        const hasWholesale = wholesaleVal !== null;
        const wholesaleStr = hasWholesale ? formatPortfolioPrice(wholesaleVal) : '';

        const row1BaselineY = hasWholesale
          ? priceBoxTopY - row1TopOffset
          : priceBoxY + (LAYOUT.priceBox.height - priceFontSize) / 2 + 1;
        const row2BaselineY = priceBoxTopY - row2TopOffset;
        const labelX = cardX + padX;
        const boxRightInnerX = cardX + LAYOUT.grid.cardW - padX;

        if (mode === 'client') {
          page.drawText(sanitizeWinAnsi(`${retailLabel} ${retailStr}`), {
            x: labelX,
            y: row1BaselineY,
            size: priceFontSize,
            font: fontBold,
            color: rgb(0, 0, 0)
          });
          if (hasWholesale) {
            page.drawText(sanitizeWinAnsi(`${wholesaleLabel} ${wholesaleStr}`), {
              x: labelX,
              y: row2BaselineY,
              size: priceFontSize,
              font: fontBold,
              color: rgb(0, 0, 0)
            });
          }
        } else if (mode === 'editable' && form) {
          page.drawText(retailLabel, {
            x: labelX,
            y: row1BaselineY,
            size: priceFontSize,
            font: fontBold,
            color: rgb(0, 0, 0)
          });
          if (hasWholesale) {
            page.drawText(wholesaleLabel, {
              x: labelX,
              y: row2BaselineY,
              size: priceFontSize,
              font: fontBold,
              color: rgb(0, 0, 0)
            });
          }

          const varejoFieldX = labelX + retailFieldXOffset;
          const varejoFieldW = Math.max(24, boxRightInnerX - varejoFieldX);
          const atacadoFieldX = labelX + wholesaleFieldXOffset;
          const atacadoFieldW = Math.max(24, boxRightInnerX - atacadoFieldX);

          const baseSuffix = sanitizeFieldSuffix(item.id, start + slot);
          let varejoName = `varejo_${baseSuffix}`;
          let atacadoName = `atacado_${baseSuffix}`;
          let dupCounter = 1;
          while (
            usedFieldNames.has(varejoName) ||
            (hasWholesale && usedFieldNames.has(atacadoName))
          ) {
            varejoName = `varejo_${baseSuffix}_${dupCounter}`;
            atacadoName = `atacado_${baseSuffix}_${dupCounter}`;
            dupCounter++;
          }
          usedFieldNames.add(varejoName);
          if (hasWholesale) {
            usedFieldNames.add(atacadoName);
          }

          const retailField = form.createTextField(varejoName);
          retailField.addToPage(page, {
            x: varejoFieldX,
            y: row1BaselineY - 2.5,
            width: varejoFieldW,
            height: fieldHeight,
            textColor: rgb(0, 0, 0),
            backgroundColor: undefined,
            borderColor: undefined,
            borderWidth: 0,
            font: fontBold
          });
          retailField.setFontSize(priceFontSize);
          retailField.setText(sanitizeWinAnsi(retailStr));

          if (hasWholesale) {
            const wholesaleField = form.createTextField(atacadoName);
            wholesaleField.addToPage(page, {
              x: atacadoFieldX,
              y: row2BaselineY - 2.5,
              width: atacadoFieldW,
              height: fieldHeight,
              textColor: rgb(0, 0, 0),
              backgroundColor: undefined,
              borderColor: undefined,
              borderWidth: 0,
              font: fontBold
            });
            wholesaleField.setFontSize(priceFontSize);
            wholesaleField.setText(sanitizeWinAnsi(wholesaleStr));
          }
        }
      }
    }

    // 4. Footer page numbering on left half of bottom blue bar
    const footerText = sanitizeWinAnsi(`Pág. ${pageIdx + 1} / ${totalPages}`);
    page.drawText(footerText, {
      x: LAYOUT.footer.x,
      y: LAYOUT.footer.y,
      size: LAYOUT.footer.fontSize,
      font: fontRegular,
      color: rgb(1, 1, 1)
    });
  }

  if (form) {
    form.updateFieldAppearances(fontBold);
  }

  const pdfBytes = await pdfDoc.save();
  return Buffer.from(pdfBytes);
}

export async function generatePortfolioPdfFile({
  items,
  mode = 'client',
  outputFile,
  templatePath,
  templateBytes,
  storageDir,
  debugBoxes = false
}) {
  if (!outputFile) {
    throw new Error('outputFile é obrigatório em generatePortfolioPdfFile');
  }
  const outDir = path.dirname(outputFile);
  fs.mkdirSync(outDir, { recursive: true });

  const buf = await buildPortfolioPdfBuffer(items, {
    mode,
    templatePath,
    templateBytes,
    storageDir,
    debugBoxes
  });

  const baseName = path.basename(outputFile, '.pdf');
  const tmpFile = path.join(
    outDir,
    `${baseName}.${process.pid}.${Date.now()}.${crypto.randomUUID()}.tmp.pdf`
  );

  try {
    fs.writeFileSync(tmpFile, buf);
    fs.renameSync(tmpFile, outputFile);
  } catch (err) {
    try {
      if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
    } catch { }
    throw err;
  }

  return {
    outputFile,
    bytes: buf.length
  };
}
