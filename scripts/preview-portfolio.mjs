import fs from 'node:fs';
import path from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { generatePortfolioPdfFile } from '../src/portfolioPdf.js';

const ROOT = path.resolve(process.cwd());
const STORAGE = path.resolve(process.env.STORAGE_DIR || path.join(ROOT, 'storage'));
const PREVIEW_DIR = path.join(STORAGE, 'exports', 'preview');
const debugBoxes = process.argv.includes('--debug');

function findSampleJpegs(limit = 10) {
  const baseDir = path.join(STORAGE, 'product-images');
  if (!fs.existsSync(baseDir)) return [];
  const found = [];
  const walk = (dir) => {
    if (found.length >= limit) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (found.length >= limit) break;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile() && /\.jpe?g$/i.test(entry.name)) {
        try {
          const st = fs.statSync(full);
          if (st.size > 1024) {
            const rel = path.relative(STORAGE, full).split(path.sep).join('/');
            found.push(rel);
          }
        } catch { }
      }
    }
  };
  walk(baseDir);
  return found;
}

const sampleImgs = findSampleJpegs(12);
const imgAt = (idx) => sampleImgs[idx % sampleImgs.length] || null;

const previewItems = [
  {
    id: 'prev-01',
    nome: 'Coca-Cola 2L',
    ativo: 1,
    esgotado: 0,
    categoria_ordem: 1,
    categoria_nome: 'Refrigerantes',
    preco_base: 10.5,
    promocao_preco: 8.99,
    preco_tabela: 8.5,
    imagem_path: imgAt(0)
  },
  {
    id: 'prev-02',
    nome: 'Cerveja Heineken Long Neck 330ml Caixa Fechada com 24 Unidades Retornavel Premium',
    ativo: 1,
    esgotado: 0,
    categoria_ordem: 1,
    categoria_nome: 'Refrigerantes',
    preco_base: 149.9,
    promocao_preco: 155.0, // promocao >= preco_base -> ignorar e usar preco_base
    preco_tabela: 138.0,
    imagem_path: imgAt(1)
  },
  {
    id: 'prev-03',
    nome: 'Guarana Antarctica Lata 350ml',
    ativo: 1,
    esgotado: 1, // esgotado = 1 entra normalmente sem selo ou texto
    categoria_ordem: 1,
    categoria_nome: 'Refrigerantes',
    preco_base: 4.2,
    promocao_preco: null,
    preco_tabela: null, // sem atacado -> '—'
    imagem_path: imgAt(2)
  },
  {
    id: 'prev-04',
    nome: 'Agua Mineral Sem Gas 500ml Fardo 12un',
    ativo: 1,
    esgotado: 0,
    categoria_ordem: 2,
    categoria_nome: 'Aguas e Sucos',
    preco_base: 18.0,
    promocao_preco: 15.5,
    preco_tabela: 14.9,
    imagem_path: null // foto ausente -> placeholder neutro
  },
  {
    id: 'prev-05',
    nome: 'Energetico Red Bull Traditional 250ml',
    ativo: 1,
    esgotado: 0,
    categoria_ordem: 2,
    categoria_nome: 'Aguas e Sucos',
    preco_base: 9.8,
    promocao_preco: null,
    preco_tabela: 8.9,
    imagem_path: imgAt(3)
  },
  {
    id: 'prev-06',
    nome: 'Suco Del Valle Nectar Uva 1 Litro Embalagem Tetra Pak Familiar',
    ativo: 1,
    esgotado: 0,
    categoria_ordem: 2,
    categoria_nome: 'Aguas e Sucos',
    preco_base: 7.45,
    promocao_preco: null,
    preco_tabela: null,
    imagem_path: imgAt(4)
  },
  {
    id: 'prev-07',
    nome: 'Bala Halls Extra Forte Display 21un',
    ativo: 1,
    esgotado: 0,
    categoria_ordem: 3,
    categoria_nome: 'Doces e Confeitos',
    preco_base: 29.9,
    promocao_preco: 24.9,
    preco_tabela: 23.5,
    imagem_path: imgAt(5)
  },
  {
    id: 'prev-08',
    nome: 'Chocolate Lacta Diamante Negro 90g',
    ativo: 1,
    esgotado: 1,
    categoria_ordem: 3,
    categoria_nome: 'Doces e Confeitos',
    preco_base: 6.99,
    promocao_preco: 6.99, // igual ao preco_base -> usar preco_base
    preco_tabela: 6.1,
    imagem_path: imgAt(6)
  },
  {
    id: 'prev-09',
    nome: 'Batata Palha Extra Fina 300g Pacote Economico',
    ativo: 1,
    esgotado: 0,
    categoria_ordem: 3,
    categoria_nome: 'Doces e Confeitos',
    preco_base: 12.9,
    promocao_preco: null,
    preco_tabela: 11.4,
    imagem_path: imgAt(7)
  },
  {
    id: 'prev-10',
    nome: 'Whisky Importado 12 Anos 1L Caixa Presente Especial',
    ativo: 1,
    esgotado: 0,
    categoria_ordem: 4,
    categoria_nome: 'Destilados',
    preco_base: 1250.0,
    promocao_preco: null,
    preco_tabela: 1180.5,
    imagem_path: imgAt(8)
  },
  {
    id: 'prev-11',
    nome: 'Copo Descartavel 200ml Tira 100un',
    ativo: 1,
    esgotado: 0,
    categoria_ordem: null,
    categoria_nome: null,
    preco_base: 5.75,
    promocao_preco: 4.9,
    preco_tabela: null,
    imagem_path: 'product-images/arquivo-inexistente/nao-existe.jpg' // path inexistente -> placeholder
  },
  {
    id: 'prev-12',
    nome: 'Gelo Cubo Filtrado 5kg',
    ativo: 1,
    esgotado: 0,
    categoria_ordem: null,
    categoria_nome: null,
    preco_base: 11.0,
    promocao_preco: null,
    preco_tabela: 9.5,
    imagem_path: imgAt(9)
  },
  {
    id: 'prev-13',
    nome: 'Salgadinho Torcida Pimenta Mexicana 70g',
    ativo: 1,
    esgotado: 0,
    categoria_ordem: null,
    categoria_nome: null,
    preco_base: 3.5,
    promocao_preco: 2.99,
    preco_tabela: 2.7,
    imagem_path: imgAt(10)
  },
  {
    id: 'prev-14',
    nome: 'Vinho Tinto Suave Bordo 750ml Garrafa Tradicional',
    ativo: 1,
    esgotado: 0,
    categoria_ordem: null,
    categoria_nome: null,
    preco_base: 26.8,
    promocao_preco: null,
    preco_tabela: null,
    imagem_path: imgAt(11)
  }
];

async function main() {
  fs.mkdirSync(PREVIEW_DIR, { recursive: true });
  const modes = ['client', 'noprice', 'editable'];

  console.log(`Gerando prévia do portfólio (${previewItems.length} produtos, debugBoxes=${debugBoxes})...`);
  for (const mode of modes) {
    const outputFile = path.join(PREVIEW_DIR, `preview-${mode}.pdf`);
    const { bytes } = await generatePortfolioPdfFile({
      items: previewItems,
      mode,
      outputFile,
      storageDir: STORAGE,
      debugBoxes
    });
    const loaded = await PDFDocument.load(fs.readFileSync(outputFile));
    const kb = (bytes / 1024).toFixed(1);
    console.log(`- preview-${mode}.pdf: ${kb} KB | ${loaded.getPageCount()} página(s) | ${outputFile}`);
  }
}

main().catch(err => {
  console.error('Erro ao gerar preview do portfólio:', err);
  process.exit(1);
});
