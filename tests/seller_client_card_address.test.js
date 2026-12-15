import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

function createFakeElement(tag = 'div', id = '') {
  return {
    tagName: tag.toUpperCase(),
    id,
    innerHTML: '',
    textContent: '',
    value: '',
    style: {},
    dataset: {},
    classList: { add: () => {}, remove: () => {}, toggle: () => {} },
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener: () => {}
  };
}

function loadRoleSandbox() {
  const elements = new Map([
    ['sellerClientsContent', createFakeElement('div', 'sellerClientsContent')],
    ['sellerClientCount', createFakeElement('span', 'sellerClientCount')],
    ['sellerClientSearch', createFakeElement('input', 'sellerClientSearch')],
    ['sellerClientBairro', createFakeElement('select', 'sellerClientBairro')],
    ['sellerClientPeriodo', createFakeElement('select', 'sellerClientPeriodo')],
    ['roleLoginForm', createFakeElement('form', 'roleLoginForm')]
  ]);

  const document = {
    body: createFakeElement('body'),
    documentElement: { scrollTop: 0 },
    getElementById: (id) => elements.get(id) || null,
    querySelector: (sel) => (sel.startsWith('#') ? elements.get(sel.slice(1)) || null : null),
    querySelectorAll: () => [],
    addEventListener: () => {}
  };

  const sandbox = {
    window: null,
    document,
    navigator: { onLine: true },
    location: { origin: 'http://localhost:3000', search: '', pathname: '/role.html' },
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    indexedDB: { open: () => ({}) },
    fetch: async () => ({ ok: true, json: async () => ({}) }),
    EventSource: function () {},
    setTimeout,
    clearTimeout,
    requestAnimationFrame: (fn) => fn(),
    console,
    Date,
    Math,
    JSON,
    URLSearchParams,
    TextEncoder,
    TextDecoder,
    btoa: (str) => Buffer.from(str, 'binary').toString('base64'),
    atob: (b64) => Buffer.from(b64, 'base64').toString('binary'),
    addEventListener: () => {},
    removeEventListener: () => {},
    alert: () => {},
    confirm: () => true,
    me: { id: 'vend-1', nome: 'Vendedor Teste', role: 'seller' }
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;

  const roleCode = fs.readFileSync(path.resolve(process.cwd(), 'public/role.js'), 'utf8');
  vm.runInNewContext(roleCode, sandbox, { filename: 'public/role.js' });

  return { sandbox, elements };
}

describe('Carteira de Clientes do Vendedor - Exibicao e Busca por Endereco', () => {
  test('aba list exibe endereco logo abaixo do bairro, preserva telefone e nao exibe Doc:', () => {
    const { sandbox, elements } = loadRoleSandbox();
    sandbox.sellerCurrentTab = 'list';
    sandbox.sellerClients = [
      {
        id: 'cli-1',
        razao_social: 'Mercado Centro Ltda',
        cnpj_cpf: '12345678000199',
        bairro: 'Centro',
        cidade: 'Governador Valadares',
        endereco: 'Av. Brasil, 1500',
        telefone: '33999990000',
        ultima_compra: null
      },
      {
        id: 'cli-2',
        razao_social: 'Padaria Sem Bairro',
        cnpj_cpf: '99887766000111',
        bairro: '',
        cidade: '',
        endereco: '',
        telefone: '',
        ultima_compra: null
      }
    ];

    sandbox.renderSellerClientsUI();

    const html = elements.get('sellerClientsContent').innerHTML;
    expect(html).toContain('<div class="muted">Centro</div>');
    expect(html).toContain('<div class="muted" style="font-size:11px;">Av. Brasil, 1500 · Tel: 33999990000</div>');
    expect(html).not.toContain('Doc:');
    expect(html).not.toContain('12345678000199');
    expect(html).toContain('<div class="muted">Bairro não informado</div>');
    expect(html).toContain('<div class="muted" style="font-size:11px;">Endereço não informado</div>');
  });

  test('aba crm exibe endereco abaixo do bairro quando preenchido', () => {
    const { sandbox, elements } = loadRoleSandbox();
    sandbox.sellerCurrentTab = 'crm';
    sandbox.sellerCrmRfmFilter = 'ALL';
    sandbox.sellerClients = [{ id: 'cli-1' }];
    sandbox.sellerCrmData = {
      summary: { total_clientes: 1, ativos: 1 },
      items: [
        {
          id: 'cli-1',
          razao_social: 'Mercado Centro Ltda',
          bairro: 'Centro',
          cidade: 'Governador Valadares',
          endereco: 'Rua Minas Gerais, 420',
          telefone: '33988887777',
          status_rfm: 'ATIVO',
          faturamento_total: 1200,
          total_pedidos: 2,
          ticket_medio: 600,
          dias_sem_comprar: 5,
          top_produtos: []
        }
      ]
    };

    sandbox.renderSellerClientsUI();

    const html = elements.get('sellerClientsContent').innerHTML;
    expect(html).toContain('Centro · 33988887777');
    expect(html).toContain('<div style="font-size:11px;color:#64748b;margin-top:2px;">Rua Minas Gerais, 420</div>');
  });

  test('busca textual (#sellerClientSearch) filtra por endereco nas abas list e crm', () => {
    const { sandbox, elements } = loadRoleSandbox();
    const items = [
      {
        id: 'cli-a',
        razao_social: 'Cliente Alfa',
        bairro: 'Centro',
        endereco: 'Rua das Flores, 100',
        status_rfm: 'ATIVO',
        faturamento_total: 100,
        total_pedidos: 1,
        ticket_medio: 100,
        top_produtos: []
      },
      {
        id: 'cli-b',
        razao_social: 'Cliente Beta',
        bairro: 'Vila Isa',
        endereco: 'Av. Tancredo Neves, 999',
        status_rfm: 'ATIVO',
        faturamento_total: 200,
        total_pedidos: 1,
        ticket_medio: 200,
        top_produtos: []
      }
    ];
    sandbox.sellerClients = items;
    sandbox.sellerCrmData = { summary: { total_clientes: 2 }, items };
    elements.get('sellerClientSearch').value = 'tancredo';

    sandbox.sellerCurrentTab = 'list';
    sandbox.renderSellerClientsUI();
    let html = elements.get('sellerClientsContent').innerHTML;
    expect(html).toContain('Cliente Beta');
    expect(html).not.toContain('Cliente Alfa');

    sandbox.sellerCurrentTab = 'crm';
    sandbox.renderSellerClientsUI();
    html = elements.get('sellerClientsContent').innerHTML;
    expect(html).toContain('Cliente Beta');
    expect(html).not.toContain('Cliente Alfa');
  });
});
