import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

export function normalizeBairroKey(value) {
  return String(value ?? '')
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

export const BAIRRO_ALIAS_MAP = new Map([
  ['centro', 'Centro'],
  ['vila dos montes', 'Vila dos Montes'],
  ['gra duquesa', 'Grã-Duquesa'],
  ['trevo', 'Jardim do Trevo'],
  ['perola', 'Jardim Pérola'],
  ['ipe', 'Jardim Ipê'],
  ['atalaia', 'Jardim Atalaia'],
  ['acampamento da vale', 'Morada do Acampamento'],
  ['industrial', 'Distrito Industrial'],
  ['morro do carapina', 'Carapina'],
  ['jardim vera cruz', 'Vera Cruz'],
  ['residencial figueira', 'Figueira do Rio Doce']
]);

export const OFFICIAL_SCHEDULE_DAYS = [
  {
    dia: 'segunda',
    dia_num: 1,
    dia_nome: 'Segunda-feira',
    bairros: [
      'Centro',
      'Vila Isa',
      'Vila Mariana',
      'São Raimundo',
      'Belvedere',
      'Asteca',
      'Cidade Jardim',
      'Conquista',
      'Elvamar',
      'Ilha dos Araújos',
      'Jardim Atalaia',
      'Jardim Ipê',
      'Jardim Primavera',
      'Mirante',
      'Parque das Aroeiras',
      'Vale do Sol',
      'Vera Cruz',
      'Vila dos Montes',
      'Vila Parque Ibituruna',
      'Village da Serra'
    ]
  },
  {
    dia: 'terca',
    dia_num: 2,
    dia_nome: 'Terça-feira',
    bairros: [
      'Centro',
      'Altinópolis',
      'Santo Antônio',
      'Mãe de Deus',
      'São Pedro',
      'SIR',
      'Floresta',
      'Alto Esplanada',
      'Capim',
      'Cardo',
      'Chácara Braúnas',
      'Esplanada',
      'Esplanadinha',
      'Lourdes',
      'Recanto dos Sonhos',
      'Santos Dumont',
      'São Geraldo',
      'Sítio das Flores',
      'Universitário',
      'Vale Pastoril'
    ]
  },
  {
    dia: 'quarta',
    dia_num: 3,
    dia_nome: 'Quarta-feira',
    bairros: [
      'Centro',
      'Jardim do Trevo',
      'Santa Paula',
      'São Paulo',
      'Santa Terezinha',
      'Penha',
      'Vitória',
      'Novo Horizonte',
      'Canaã',
      'JK 1',
      'JK 2',
      'JK 3',
      'Jardim Alice',
      'Caravelas',
      'Distrito Industrial',
      'Figueira do Rio Doce',
      'Nova JK',
      'Retiro dos Lagos',
      'São Tarcísio',
      'Sertão do Rio Doce',
      'Tiradentes',
      'Vila União'
    ]
  },
  {
    dia: 'quinta',
    dia_num: 4,
    dia_nome: 'Quinta-feira',
    bairros: [
      'Centro',
      'Santa Rita',
      'Vila Rica',
      'Jardim Pérola',
      'Fraternidade',
      'São Cristóvão',
      'Nossa Senhora de Fátima',
      'Sagrada Família',
      'Parque Olímpico',
      'Castanheira',
      'Bela Vista',
      'Kennedy',
      'Nova Vila Bretas',
      'Vila Império',
      'Betel',
      'São José',
      'Vila Bretas'
    ]
  },
  {
    dia: 'sexta',
    dia_num: 5,
    dia_nome: 'Sexta-feira',
    bairros: [
      'Centro',
      'Palmeiras',
      'Vila Ozanan',
      'Planalto',
      'Turmalina',
      'Fazenda Arnô',
      'Lagoa Santa',
      'Vista Alegre',
      'Cidade Nova'
    ]
  },
  {
    dia: 'sabado',
    dia_num: 6,
    dia_nome: 'Sábado',
    bairros: [
      'Centro',
      'Carapina',
      'Santa Helena',
      'Nossa Senhora das Graças',
      'Grã-Duquesa',
      'Esperança',
      'Maria Eugênia',
      'Monte Carmelo',
      'Morada do Acampamento',
      'Morada do Vale',
      'Morada do Vale II',
      'Morada do Vale III',
      'Santa Efigênia',
      'Vale Verde'
    ]
  }
];

export const OFFICIAL_CITY_BAIRROS = Array.from(
  new Set(OFFICIAL_SCHEDULE_DAYS.flatMap(d => d.bairros))
).sort((a, b) => a.localeCompare(b, 'pt-BR'));

function findExistingDayEntry(existingSchedule, dayDef) {
  if (!Array.isArray(existingSchedule)) return null;
  const targetDiaKey = normalizeBairroKey(dayDef.dia);
  const targetNomeKey = normalizeBairroKey(dayDef.dia_nome);
  return existingSchedule.find(item => {
    if (!item || typeof item !== 'object') return false;
    const itemDia = normalizeBairroKey(item.dia);
    const itemNome = normalizeBairroKey(item.dia_nome);
    return (
      itemDia === targetDiaKey ||
      Number(item.dia) === dayDef.dia_num ||
      itemNome === targetNomeKey
    );
  }) || null;
}

export function validateScheduleVsCityBairros(cityBairros, schedule) {
  const citySet = new Set(cityBairros);
  const schedSet = new Set(schedule.flatMap(d => d.bairros || []));
  const onlyInCity = [...citySet].filter(b => !schedSet.has(b));
  const onlyInSchedule = [...schedSet].filter(b => !citySet.has(b));
  const ok =
    cityBairros.length === 97 &&
    citySet.size === 97 &&
    schedSet.size === 97 &&
    onlyInCity.length === 0 &&
    onlyInSchedule.length === 0;
  return {
    ok,
    cityCount: citySet.size,
    scheduleUniqueCount: schedSet.size,
    onlyInCity,
    onlyInSchedule
  };
}

export function resolveDbPath(explicitPath = null) {
  if (explicitPath) return path.resolve(explicitPath);
  const storageDir = path.resolve(process.env.STORAGE_DIR || path.join(process.cwd(), 'storage'));
  return path.join(storageDir, 'xiquim-vargas.db');
}

export function runBairrosScheduleMigration({
  dbPath = resolveDbPath(),
  apply = false,
  silent = false,
  cityBairrosOverride = null,
  scheduleDaysOverride = null
} = {}) {
  const targetCityBairros = cityBairrosOverride || OFFICIAL_CITY_BAIRROS;
  const targetScheduleDays = scheduleDaysOverride || OFFICIAL_SCHEDULE_DAYS;

  const db = new DatabaseSync(dbPath);
  try {
    db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');

    // Ler clientes atuais
    const clientes = db.prepare('SELECT id, bairro FROM clientes').all();
    const clientUpdates = [];
    const clientCountsByMapping = {};
    for (const c of clientes) {
      if (c.bairro == null) continue;
      const key = normalizeBairroKey(c.bairro);
      const target = BAIRRO_ALIAS_MAP.get(key);
      if (target && c.bairro !== target) {
        clientUpdates.push({ id: c.id, from: c.bairro, to: target });
        const label = `${c.bairro} -> ${target}`;
        clientCountsByMapping[label] = (clientCountsByMapping[label] || 0) + 1;
      }
    }

    // Ler rota_bairros atuais (se tabela existir)
    const hasRotaBairros = Boolean(
      db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='rota_bairros'").get()
    );
    const rotaBairrosUpdates = [];
    if (hasRotaBairros) {
      const rbRows = db.prepare('SELECT id, rota_config_id, bairro FROM rota_bairros').all();
      for (const rb of rbRows) {
        if (rb.bairro == null) continue;
        const key = normalizeBairroKey(rb.bairro);
        const target = BAIRRO_ALIAS_MAP.get(key);
        if (target && rb.bairro !== target) {
          rotaBairrosUpdates.push({ id: rb.id, rota_config_id: rb.rota_config_id, from: rb.bairro, to: target });
        }
      }
    }

    // Ler delivery.city_bairros atual
    const cityRow = db.prepare("SELECT valor FROM configuracoes WHERE chave='delivery.city_bairros'").get();
    let currentCityBairros = [];
    if (cityRow?.valor) {
      try {
        const parsed = JSON.parse(cityRow.valor);
        if (Array.isArray(parsed)) currentCityBairros = parsed;
      } catch { }
    }
    const targetCitySet = new Set(targetCityBairros);
    const currentCitySet = new Set(currentCityBairros);
    const removedCityBairros = currentCityBairros.filter(b => !targetCitySet.has(b));
    const addedCityBairros = targetCityBairros.filter(b => !currentCitySet.has(b));

    // Ler delivery.routes_schedule atual e preservar motorista_id / motorista_nome
    const schedRow = db.prepare("SELECT valor FROM configuracoes WHERE chave='delivery.routes_schedule'").get();
    let currentSchedule = [];
    if (schedRow?.valor) {
      try {
        const parsed = JSON.parse(schedRow.valor);
        if (Array.isArray(parsed)) currentSchedule = parsed;
      } catch { }
    }

    const nextSchedule = targetScheduleDays.map(dayDef => {
      const existing = findExistingDayEntry(currentSchedule, dayDef);
      return {
        dia: dayDef.dia,
        dia_nome: dayDef.dia_nome,
        bairros: [...dayDef.bairros],
        motorista_id: existing?.motorista_id ?? null,
        motorista_nome: existing?.motorista_nome ?? null
      };
    });

    const validation = validateScheduleVsCityBairros(targetCityBairros, nextSchedule);

    const report = {
      mode: apply ? 'APPLY' : 'DRY_RUN',
      dbPath,
      clientsToUpdate: clientUpdates.length,
      clientCountsByMapping,
      rotaBairrosToUpdate: rotaBairrosUpdates.length,
      cityBairrosBeforeCount: currentCityBairros.length,
      cityBairrosAfterCount: targetCityBairros.length,
      removedCityBairros,
      addedCityBairros,
      scheduleSummary: nextSchedule.map(d => ({
        dia: d.dia,
        dia_nome: d.dia_nome,
        total_bairros: d.bairros.length,
        motorista_id: d.motorista_id,
        motorista_nome: d.motorista_nome
      })),
      validation,
      committed: false
    };

    if (apply) {
      db.exec('BEGIN IMMEDIATE');
      try {
        // Etapa A1: Atualizar exclusivamente bairro e updated_at em clientes
        const updateClientStmt = db.prepare(
          'UPDATE clientes SET bairro = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND bairro != ?'
        );
        let appliedClients = 0;
        for (const u of clientUpdates) {
          const res = updateClientStmt.run(u.to, u.id, u.to);
          appliedClients += Number(res.changes || 0);
        }

        // Etapa A2: Atualizar rota_bairros (evitando colisão de UNIQUE(rota_config_id, bairro))
        let appliedRotaBairros = 0;
        if (hasRotaBairros && rotaBairrosUpdates.length) {
          const existsTargetStmt = db.prepare(
            'SELECT id FROM rota_bairros WHERE rota_config_id = ? AND bairro = ?'
          );
          const deleteDupStmt = db.prepare('DELETE FROM rota_bairros WHERE id = ?');
          const updateRbStmt = db.prepare('UPDATE rota_bairros SET bairro = ? WHERE id = ? AND bairro != ?');
          for (const rb of rotaBairrosUpdates) {
            const dup = existsTargetStmt.get(rb.rota_config_id, rb.to);
            if (dup && dup.id !== rb.id) {
              const res = deleteDupStmt.run(rb.id);
              appliedRotaBairros += Number(res.changes || 0);
            } else {
              const res = updateRbStmt.run(rb.to, rb.id, rb.to);
              appliedRotaBairros += Number(res.changes || 0);
            }
          }
        }

        // Etapa B: Atualizar delivery.city_bairros
        const upsertConfigStmt = db.prepare(
          'INSERT INTO configuracoes(chave, valor, updated_at) VALUES(?, ?, CURRENT_TIMESTAMP) ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor, updated_at = CURRENT_TIMESTAMP'
        );
        upsertConfigStmt.run('delivery.city_bairros', JSON.stringify(targetCityBairros));

        // Etapa C: Atualizar delivery.routes_schedule
        upsertConfigStmt.run('delivery.routes_schedule', JSON.stringify(nextSchedule));

        // Auto-validação interna antes do COMMIT (re-lendo os valores gravados na transação)
        const writtenCity = JSON.parse(
          db.prepare("SELECT valor FROM configuracoes WHERE chave='delivery.city_bairros'").get().valor
        );
        const writtenSched = JSON.parse(
          db.prepare("SELECT valor FROM configuracoes WHERE chave='delivery.routes_schedule'").get().valor
        );
        const postValidation = validateScheduleVsCityBairros(writtenCity, writtenSched);
        report.validation = postValidation;

        if (!postValidation.ok) {
          throw new Error(
            `Auto-validação falhou antes do COMMIT: city=${postValidation.cityCount}, scheduleUnique=${postValidation.scheduleUniqueCount}, onlyInCity=${JSON.stringify(postValidation.onlyInCity)}, onlyInSchedule=${JSON.stringify(postValidation.onlyInSchedule)}`
          );
        }

        db.exec('COMMIT');
        report.committed = true;
        report.appliedClients = appliedClients;
        report.appliedRotaBairros = appliedRotaBairros;
      } catch (err) {
        try { db.exec('ROLLBACK'); } catch { }
        throw err;
      }
    } else if (!validation.ok) {
      throw new Error(
        `Auto-validação falhou em DRY_RUN: city=${validation.cityCount}, scheduleUnique=${validation.scheduleUniqueCount}, onlyInCity=${JSON.stringify(validation.onlyInCity)}, onlyInSchedule=${JSON.stringify(validation.onlyInSchedule)}`
      );
    }

    if (!silent) {
      console.log(`=== Higienização de Bairros e Cronograma Semanal [${report.mode}] ===`);
      console.log(`Banco: ${report.dbPath}`);
      console.log(`Clientes a padronizar: ${report.clientsToUpdate}`);
      if (Object.keys(report.clientCountsByMapping).length) {
        for (const [mapping, count] of Object.entries(report.clientCountsByMapping)) {
          console.log(`  - ${mapping}: ${count}`);
        }
      }
      console.log(`rota_bairros a padronizar: ${report.rotaBairrosToUpdate}`);
      console.log(`delivery.city_bairros: ${report.cityBairrosBeforeCount} -> ${report.cityBairrosAfterCount} bairros`);
      console.log(`  Removidos (${report.removedCityBairros.length}): ${report.removedCityBairros.join(', ') || '(nenhum)'}`);
      console.log(`  Adicionados (${report.addedCityBairros.length}): ${report.addedCityBairros.join(', ') || '(nenhum)'}`);
      console.log('Cronograma semanal (6 dias):');
      for (const d of report.scheduleSummary) {
        console.log(`  - ${d.dia} (${d.dia_nome}): ${d.total_bairros} bairros | motorista: ${d.motorista_nome || d.motorista_id || '(nenhum)'}`);
      }
      console.log(`Auto-validação: OK (97 bairros únicos idênticos em city_bairros e routes_schedule)`);
      console.log(apply ? 'Status: COMMIT realizado com sucesso.' : 'Status: DRY-RUN concluído (nenhuma alteração gravada).');
    }

    return report;
  } finally {
    db.close();
  }
}

const isMain = process.argv[1] && path.resolve(fileURLToPath(import.meta.url)) === path.resolve(process.argv[1]);
if (isMain) {
  const args = process.argv.slice(2);
  const apply = args.includes('--apply') && !args.includes('--dry-run');
  const dbFlagIdx = args.indexOf('--db');
  const dbPath = dbFlagIdx !== -1 && args[dbFlagIdx + 1] ? args[dbFlagIdx + 1] : resolveDbPath();
  try {
    runBairrosScheduleMigration({ dbPath, apply, silent: false });
  } catch (err) {
    console.error('[ERRO]', err.message);
    process.exit(1);
  }
}
