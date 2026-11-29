import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { db, STORAGE } from '../src/db.js';
import {
  OFFICIAL_CITY_BAIRROS,
  OFFICIAL_SCHEDULE_DAYS,
  runBairrosScheduleMigration
} from '../scripts/apply-bairros-schedule.mjs';

describe('scripts/apply-bairros-schedule.mjs', () => {
  const dbPath = path.join(STORAGE, 'xiquim-vargas.db');
  const scriptPath = path.resolve(process.cwd(), 'scripts/apply-bairros-schedule.mjs');

  const sellerId = 'bs-seller-1';
  const driverId = 'bs-driver-1';
  const tableIndivId = 'bs-tab-indiv';
  const tableMassaId = 'bs-tab-massa';

  const seededClients = [
    { id: 'bs-cli-1', razao: 'Cli Centro Espaco', doc: '10000000001', bairro: '  centro  ', tabIndiv: tableIndivId, tabMassa: tableMassaId },
    { id: 'bs-cli-2', razao: 'Cli Vila Montes', doc: '10000000002', bairro: ' vila  dos   montes ', tabIndiv: null, tabMassa: tableMassaId },
    { id: 'bs-cli-3', razao: 'Cli Gra Duquesa', doc: '10000000003', bairro: 'Grã Duquesa', tabIndiv: tableIndivId, tabMassa: null },
    { id: 'bs-cli-4', razao: 'Cli Trevo', doc: '10000000004', bairro: 'Trevo', tabIndiv: null, tabMassa: null },
    { id: 'bs-cli-5', razao: 'Cli Perola', doc: '10000000005', bairro: 'Pérola', tabIndiv: null, tabMassa: tableMassaId },
    { id: 'bs-cli-6', razao: 'Cli Ipe', doc: '10000000006', bairro: 'Ipê', tabIndiv: null, tabMassa: null },
    { id: 'bs-cli-7', razao: 'Cli Atalaia', doc: '10000000007', bairro: 'Atalaia', tabIndiv: null, tabMassa: null },
    { id: 'bs-cli-8', razao: 'Cli Acampamento', doc: '10000000008', bairro: 'Acampamento da Vale', tabIndiv: null, tabMassa: null },
    { id: 'bs-cli-9', razao: 'Cli Industrial', doc: '10000000009', bairro: 'Industrial', tabIndiv: null, tabMassa: null },
    { id: 'bs-cli-10', razao: 'Cli Morro Carapina', doc: '10000000010', bairro: 'Morro do Carapina', tabIndiv: null, tabMassa: null },
    { id: 'bs-cli-11', razao: 'Cli Jardim Vera Cruz', doc: '10000000011', bairro: 'Jardim Vera Cruz', tabIndiv: null, tabMassa: null },
    { id: 'bs-cli-12', razao: 'Cli Res Figueira', doc: '10000000012', bairro: 'Residencial Figueira', tabIndiv: null, tabMassa: null },
    { id: 'bs-cli-13', razao: 'Cli Ja Oficial', doc: '10000000013', bairro: 'Vila Isa', tabIndiv: tableIndivId, tabMassa: tableMassaId }
  ];

  const initialCityBairros = [
    ...OFFICIAL_CITY_BAIRROS,
    'Açucena',
    'Guaçuí',
    'Boa Vista',
    'Residencial Rio Doce',
    'Grã Duquesa',
    'Trevo',
    'Pérola',
    'Atalaia',
    'Ipê',
    'Jardim Vera Cruz',
    'Industrial',
    'Morro do Carapina',
    'Acampamento da Vale',
    'Residencial Figueira',
    'JK'
  ];

  const initialSchedule = [
    { dia: 'segunda', dia_nome: 'Segunda-feira', bairros: ['Vila Isa'], motorista_id: driverId, motorista_nome: 'Motorista Fixo Seg' },
    { dia: 'terca', dia_nome: 'Terça-feira', bairros: ['Altinópolis'], motorista_id: null, motorista_nome: null },
    { dia: 'quarta', dia_nome: 'Quarta-feira', bairros: ['Trevo'], motorista_id: 'drv-quarta', motorista_nome: 'Motorista Quarta' },
    { dia: 'quinta', dia_nome: 'Quinta-feira', bairros: ['Pérola'], motorista_id: null, motorista_nome: null },
    { dia: 'sexta', dia_nome: 'Sexta-feira', bairros: ['Palmeiras'], motorista_id: null, motorista_nome: null },
    { dia: 'sabado', dia_nome: 'Sábado', bairros: ['Grã Duquesa'], motorista_id: 'drv-sab', motorista_nome: 'Motorista Sábado' }
  ];

  beforeAll(() => {
    db.prepare('INSERT INTO usuarios(id, nome, email, senha_hash, role, ativo) VALUES(?,?,?,?,?,1)').run(
      sellerId, 'Vendedor BS', 'bs-seller@local', 'hash', 'seller'
    );
    db.prepare('INSERT INTO usuarios(id, nome, email, senha_hash, role, ativo) VALUES(?,?,?,?,?,1)').run(
      driverId, 'Motorista Fixo Seg', 'bs-driver@local', 'hash', 'driver'
    );
    db.prepare('INSERT INTO tabelas_preco(id, nome, ativo) VALUES(?,?,1)').run(tableIndivId, 'Tabela Indiv BS');
    db.prepare('INSERT INTO tabelas_preco(id, nome, ativo) VALUES(?,?,1)').run(tableMassaId, 'Tabela Massa BS');

    for (const c of seededClients) {
      db.prepare(
        'INSERT INTO clientes(id, razao_social, cnpj_cpf, endereco, bairro, vendedor_id, tabela_preco_id, tabela_preco_individual_id, tabela_preco_massa_id, ativo) VALUES(?,?,?,?,?,?,?,?,?,1)'
      ).run(
        c.id,
        c.razao,
        c.doc,
        'Rua Teste, 10',
        c.bairro,
        sellerId,
        c.tabIndiv || c.tabMassa || null,
        c.tabIndiv,
        c.tabMassa
      );
    }

    db.prepare(
      "INSERT INTO configuracoes(chave, valor) VALUES('delivery.city_bairros', ?) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor"
    ).run(JSON.stringify(initialCityBairros));
    db.prepare(
      "INSERT INTO configuracoes(chave, valor) VALUES('delivery.routes_schedule', ?) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor"
    ).run(JSON.stringify(initialSchedule));
  });

  test('1. --dry-run simula o relatório completo sem alterar nenhuma linha de clientes nem configuracoes', () => {
    const beforeClients = db.prepare('SELECT id, bairro, vendedor_id, tabela_preco_id, tabela_preco_individual_id, tabela_preco_massa_id FROM clientes ORDER BY id').all();
    const beforeCity = db.prepare("SELECT valor FROM configuracoes WHERE chave='delivery.city_bairros'").get().valor;
    const beforeSched = db.prepare("SELECT valor FROM configuracoes WHERE chave='delivery.routes_schedule'").get().valor;

    const stdout = execFileSync(process.execPath, [scriptPath, '--dry-run', '--db', dbPath], {
      encoding: 'utf8'
    });

    expect(stdout).toContain('[DRY_RUN]');
    expect(stdout).toContain('Clientes a padronizar: 12');
    expect(stdout).toContain('-> 97 bairros');
    expect(stdout).toContain('DRY-RUN concluído (nenhuma alteração gravada)');

    const afterClients = db.prepare('SELECT id, bairro, vendedor_id, tabela_preco_id, tabela_preco_individual_id, tabela_preco_massa_id FROM clientes ORDER BY id').all();
    const afterCity = db.prepare("SELECT valor FROM configuracoes WHERE chave='delivery.city_bairros'").get().valor;
    const afterSched = db.prepare("SELECT valor FROM configuracoes WHERE chave='delivery.routes_schedule'").get().valor;

    expect(afterClients).toEqual(beforeClients);
    expect(afterCity).toBe(beforeCity);
    expect(afterSched).toBe(beforeSched);
  });

  test('2. --apply migra bairros preservando vendedor_id e tabela_preco_*_id, atualiza delivery.city_bairros (97) e preserva motorista_id/motorista_nome no cronograma', () => {
    const stdout = execFileSync(process.execPath, [scriptPath, '--apply', '--db', dbPath], {
      encoding: 'utf8'
    });

    expect(stdout).toContain('[APPLY]');
    expect(stdout).toContain('COMMIT realizado com sucesso');

    const expectedBairros = {
      'bs-cli-1': 'Centro',
      'bs-cli-2': 'Vila dos Montes',
      'bs-cli-3': 'Grã-Duquesa',
      'bs-cli-4': 'Jardim do Trevo',
      'bs-cli-5': 'Jardim Pérola',
      'bs-cli-6': 'Jardim Ipê',
      'bs-cli-7': 'Jardim Atalaia',
      'bs-cli-8': 'Morada do Acampamento',
      'bs-cli-9': 'Distrito Industrial',
      'bs-cli-10': 'Carapina',
      'bs-cli-11': 'Vera Cruz',
      'bs-cli-12': 'Figueira do Rio Doce',
      'bs-cli-13': 'Vila Isa'
    };

    for (const orig of seededClients) {
      const row = db.prepare('SELECT * FROM clientes WHERE id=?').get(orig.id);
      expect(row.bairro).toBe(expectedBairros[orig.id]);
      expect(row.vendedor_id).toBe(sellerId);
      expect(row.tabela_preco_id).toBe(orig.tabIndiv || orig.tabMassa || null);
      expect(row.tabela_preco_individual_id).toBe(orig.tabIndiv);
      expect(row.tabela_preco_massa_id).toBe(orig.tabMassa);
    }

    const cityBairros = JSON.parse(
      db.prepare("SELECT valor FROM configuracoes WHERE chave='delivery.city_bairros'").get().valor
    );
    expect(cityBairros).toHaveLength(97);
    expect(cityBairros).toEqual(OFFICIAL_CITY_BAIRROS);
    for (const removed of ['Açucena', 'Guaçuí', 'Boa Vista', 'Residencial Rio Doce', 'Grã Duquesa', 'Trevo', 'Pérola', 'Atalaia', 'Ipê', 'Jardim Vera Cruz', 'Industrial', 'Morro do Carapina', 'Acampamento da Vale', 'Residencial Figueira', 'JK']) {
      expect(cityBairros).not.toContain(removed);
    }

    const schedule = JSON.parse(
      db.prepare("SELECT valor FROM configuracoes WHERE chave='delivery.routes_schedule'").get().valor
    );
    expect(schedule).toHaveLength(6);
    expect(schedule.map(d => d.bairros.length)).toEqual([20, 20, 22, 17, 9, 14]);
    expect(schedule.every(d => d.bairros.includes('Centro'))).toBe(true);

    // Preservação de motorista_id e motorista_nome
    expect(schedule[0]).toMatchObject({ dia: 'segunda', motorista_id: driverId, motorista_nome: 'Motorista Fixo Seg' });
    expect(schedule[2]).toMatchObject({ dia: 'quarta', motorista_id: 'drv-quarta', motorista_nome: 'Motorista Quarta' });
    expect(schedule[5]).toMatchObject({ dia: 'sabado', motorista_id: 'drv-sab', motorista_nome: 'Motorista Sábado' });

    // Conferir pontos específicos do cronograma
    expect(schedule[0].bairros).toEqual(expect.arrayContaining(['Vila Mariana', 'Belvedere']));
    expect(schedule[4].bairros).toEqual(expect.arrayContaining(['Lagoa Santa', 'Vista Alegre', 'Cidade Nova']));
  });

  test('3. Rodar --apply uma segunda vez é 100% idempotente (0 clientes alterados)', () => {
    const secondRun = runBairrosScheduleMigration({ dbPath, apply: true, silent: true });
    expect(secondRun.committed).toBe(true);
    expect(secondRun.clientsToUpdate).toBe(0);
    expect(secondRun.appliedClients).toBe(0);
    expect(secondRun.rotaBairrosToUpdate).toBe(0);
    expect(secondRun.removedCityBairros).toEqual([]);
    expect(secondRun.addedCityBairros).toEqual([]);
    expect(secondRun.validation.ok).toBe(true);
  });

  test('4. Auto-validação faz ROLLBACK se houver divergência entre city_bairros e routes_schedule', () => {
    const beforeCity = db.prepare("SELECT valor FROM configuracoes WHERE chave='delivery.city_bairros'").get().valor;
    expect(() => {
      runBairrosScheduleMigration({
        dbPath,
        apply: true,
        silent: true,
        cityBairrosOverride: [...OFFICIAL_CITY_BAIRROS, 'Bairro Fantasma'],
        scheduleDaysOverride: OFFICIAL_SCHEDULE_DAYS
      });
    }).toThrow(/Auto-validação falhou/);

    const afterCity = db.prepare("SELECT valor FROM configuracoes WHERE chave='delivery.city_bairros'").get().valor;
    expect(afterCity).toBe(beforeCity);
  });
});
