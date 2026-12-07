import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {
  BRASILIA_TZ,
  parseUtcSqliteDate,
  formatBrasiliaDateTime,
  formatBrasiliaDate,
  formatBrasiliaTime,
  getBrasiliaNow,
  getBrasiliaParts,
  getBrasiliaIsoDate,
  addDaysIso,
  getWeekdayFromIso,
  formatShortBrDate,
  formatFullBrDate
} from '../src/timezone.js';
import {
  normalizeBairroKey,
  normalizeDayKey,
  normalizeHolidays,
  getPreviousOperationalDay,
  calculateDeliveryForecast,
  upsertForecastInObservacoes,
  parseForecastFromObservacoes,
  preserveForecastOnObsUpdate
} from '../src/delivery-forecast.js';
import { OFFICIAL_CITY_BAIRROS } from '../scripts/apply-bairros-schedule.mjs';

const OFFICIAL_SCHEDULE_SEG_SEX = [
  {
    dia: 'segunda',
    dia_nome: 'Segunda-feira',
    ativo: true,
    bairros: ['Centro', 'São Geraldo', 'Vila Mariana', 'Vila Isa', 'Belvedere', 'Ilha dos Araújos']
  },
  {
    dia: 'terca',
    dia_nome: 'Terça-feira',
    ativo: true,
    bairros: ['Centro', 'São Geraldo', 'Vila Mariana', 'Altinópolis', 'Esplanada', 'Alto Esplanada', 'Esplanadinha']
  },
  {
    dia: 'quarta',
    dia_nome: 'Quarta-feira',
    ativo: true,
    bairros: ['Centro', 'São Geraldo', 'Vila Mariana', 'Jardim do Trevo', 'Santa Paula', 'São Paulo']
  },
  {
    dia: 'quinta',
    dia_nome: 'Quinta-feira',
    ativo: true,
    bairros: ['Centro', 'São Geraldo', 'Vila Mariana', 'Santa Rita', 'Vila Rica', 'Jardim Pérola']
  },
  {
    dia: 'sexta',
    dia_nome: 'Sexta-feira',
    ativo: true,
    bairros: ['Centro', 'São Geraldo', 'Vila Mariana', 'Palmeiras', 'Carapina', 'Grã-Duquesa']
  },
  {
    dia: 'sabado',
    dia_nome: 'Sábado',
    ativo: false,
    bairros: []
  }
];

describe('src/timezone.js — utilitários de fuso horário de Brasília', () => {
  it('preserva todas as 6 exportações legadas funcionais', () => {
    expect(BRASILIA_TZ).toBe('America/Sao_Paulo');
    const parsed = parseUtcSqliteDate('2026-12-09 13:59:00');
    expect(parsed).toBeInstanceOf(Date);
    expect(parsed.toISOString()).toBe('2026-12-09T13:59:00.000Z');
    expect(typeof formatBrasiliaDateTime(parsed)).toBe('string');
    expect(typeof formatBrasiliaDate(parsed)).toBe('string');
    expect(typeof formatBrasiliaTime(parsed)).toBe('string');
    const nowObj = getBrasiliaNow();
    expect(nowObj.timezone).toBe('America/Sao_Paulo');
  });

  it('converte UTC para partes corretas em America/Sao_Paulo e opera datas ISO em UTC puro', () => {
    const parts = getBrasiliaParts(new Date('2026-12-09T13:59:00.000Z'));
    expect(parts).toEqual({
      year: 2026,
      month: 12,
      day: 9,
      weekday: 3,
      hour: 10,
      minute: 59,
      isoDate: '2026-12-09',
      hhmm: '10:59'
    });
    expect(getBrasiliaIsoDate('2026-12-09T02:30:00.000Z')).toBe('2026-12-08');
    expect(addDaysIso('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDaysIso('2024-03-01', -1)).toBe('2024-02-29');
    expect(getWeekdayFromIso('2026-12-07')).toBe(1);
    expect(getWeekdayFromIso('2026-12-12')).toBe(6);
    expect(getWeekdayFromIso('2026-12-13')).toBe(7);
    expect(formatShortBrDate('2026-12-09')).toBe('09/12');
    expect(formatFullBrDate('2026-12-09')).toBe('09/12/2026');
  });
});

describe('src/delivery-forecast.js — motor de previsão de entrega e helpers Zero-DDL', () => {
  describe('Cenário 1: Atendimento diário (Centro, São Geraldo, Vila Mariana) e corte das 11:00', () => {
    it.each(['Centro', 'São Geraldo', 'Vila Mariana'])(
      '%s é classificado como diário e respeita corte estrito às 11:00 na quarta-feira',
      bairro => {
        const beforeCutoff = calculateDeliveryForecast({
          bairro,
          schedule: OFFICIAL_SCHEDULE_SEG_SEX,
          now: '2026-12-09T10:59:00-03:00'
        });
        expect(beforeCutoff.covered).toBe(true);
        expect(beforeCutoff.is_daily).toBe(true);
        expect(beforeCutoff.is_today).toBe(true);
        expect(beforeCutoff.after_cutoff).toBe(false);
        expect(beforeCutoff.cutoff_time).toBe('11:00');
        expect(beforeCutoff.data_prevista).toBe('2026-12-09');
        expect(beforeCutoff.dia).toBe('quarta');
        expect(beforeCutoff.label).toBe('Hoje (Quarta-feira, 09/12)');
        expect(beforeCutoff.active_days).toEqual(['segunda', 'terca', 'quarta', 'quinta', 'sexta']);

        const atCutoff = calculateDeliveryForecast({
          bairro,
          schedule: OFFICIAL_SCHEDULE_SEG_SEX,
          now: '2026-12-09T11:00:00-03:00'
        });
        expect(atCutoff.covered).toBe(true);
        expect(atCutoff.is_daily).toBe(true);
        expect(atCutoff.is_today).toBe(false);
        expect(atCutoff.after_cutoff).toBe(true);
        expect(atCutoff.cutoff_time).toBe('11:00');
        expect(atCutoff.data_prevista).toBe('2026-12-10');
        expect(atCutoff.dia).toBe('quinta');
        expect(atCutoff.label).toBe('Amanhã (Quinta-feira, 10/12)');

        const afterCutoff = calculateDeliveryForecast({
          bairro,
          schedule: OFFICIAL_SCHEDULE_SEG_SEX,
          now: '2026-12-09T11:01:00-03:00'
        });
        expect(afterCutoff.is_today).toBe(false);
        expect(afterCutoff.after_cutoff).toBe(true);
        expect(afterCutoff.data_prevista).toBe('2026-12-10');
        expect(afterCutoff.label).toBe('Amanhã (Quinta-feira, 10/12)');
      }
    );
  });

  describe('Cenário 2: Bairro diário na Sexta às 11:30 com Sábado inativo', () => {
    it('pula o fim de semana e prevê Segunda-feira', () => {
      const res = calculateDeliveryForecast({
        bairro: 'Centro',
        schedule: OFFICIAL_SCHEDULE_SEG_SEX,
        now: '2026-12-11T11:30:00-03:00'
      });
      expect(res.covered).toBe(true);
      expect(res.is_daily).toBe(true);
      expect(res.is_today).toBe(false);
      expect(res.after_cutoff).toBe(true);
      expect(res.data_prevista).toBe('2026-12-14');
      expect(res.dia).toBe('segunda');
      expect(res.dia_nome).toBe('Segunda-feira');
      expect(res.label).toBe('Segunda-feira, 14/12');
    });
  });

  describe('Cenário 3: Bairro diário na Sexta às 11:30 com Sábado ativo', () => {
    it('prevê Sábado (Amanhã) quando Sábado está ativo e contém o bairro', () => {
      const scheduleWithSat = OFFICIAL_SCHEDULE_SEG_SEX.map(d =>
        d.dia === 'sabado'
          ? { ...d, ativo: true, bairros: ['Centro', 'São Geraldo', 'Vila Mariana'] }
          : d
      );
      const res = calculateDeliveryForecast({
        bairro: 'Centro',
        schedule: scheduleWithSat,
        now: '2026-12-11T11:30:00-03:00'
      });
      expect(res.covered).toBe(true);
      expect(res.is_daily).toBe(true);
      expect(res.is_today).toBe(false);
      expect(res.after_cutoff).toBe(true);
      expect(res.data_prevista).toBe('2026-12-12');
      expect(res.dia).toBe('sabado');
      expect(res.label).toBe('Amanhã (Sábado, 12/12)');
    });
  });

  describe('Cenário 4: Bairro diário no Sábado ativo com corte às 10:00', () => {
    const scheduleWithSat = OFFICIAL_SCHEDULE_SEG_SEX.map(d =>
      d.dia === 'sabado'
        ? { ...d, ativo: true, bairros: ['Centro', 'São Geraldo', 'Vila Mariana'] }
        : d
    );

    it('às 09:30 prevê Hoje e às 10:05 avança para Segunda-feira', () => {
      const before = calculateDeliveryForecast({
        bairro: 'São Geraldo',
        schedule: scheduleWithSat,
        now: '2026-12-12T09:30:00-03:00'
      });
      expect(before.is_today).toBe(true);
      expect(before.after_cutoff).toBe(false);
      expect(before.cutoff_time).toBe('10:00');
      expect(before.data_prevista).toBe('2026-12-12');
      expect(before.label).toBe('Hoje (Sábado, 12/12)');

      const after = calculateDeliveryForecast({
        bairro: 'São Geraldo',
        schedule: scheduleWithSat,
        now: '2026-12-12T10:05:00-03:00'
      });
      expect(after.is_today).toBe(false);
      expect(after.after_cutoff).toBe(true);
      expect(after.cutoff_time).toBe('10:00');
      expect(after.data_prevista).toBe('2026-12-14');
      expect(after.dia).toBe('segunda');
      expect(after.label).toBe('Segunda-feira, 14/12');
    });
  });

  describe('Cenário 5: Bairro de rota fixa semanal (corte às 14:00 do dia operacional anterior)', () => {
    it('para rota de Segunda-feira, respeita o corte de Sexta às 14:00 e avança após 14:00 / Sábado / Domingo', () => {
      const fri1359 = calculateDeliveryForecast({
        bairro: 'Vila Isa',
        schedule: OFFICIAL_SCHEDULE_SEG_SEX,
        now: '2026-12-11T13:59:00-03:00'
      });
      expect(fri1359.covered).toBe(true);
      expect(fri1359.is_daily).toBe(false);
      expect(fri1359.after_cutoff).toBe(false);
      expect(fri1359.cutoff_time).toBe('14:00');
      expect(fri1359.data_prevista).toBe('2026-12-14');
      expect(fri1359.dia).toBe('segunda');

      const fri1400 = calculateDeliveryForecast({
        bairro: 'Vila Isa',
        schedule: OFFICIAL_SCHEDULE_SEG_SEX,
        now: '2026-12-11T14:00:00-03:00'
      });
      expect(fri1400.after_cutoff).toBe(true);
      expect(fri1400.data_prevista).toBe('2026-12-21');
      expect(fri1400.label).toBe('Segunda-feira, 21/12');

      const fri1401 = calculateDeliveryForecast({
        bairro: 'Vila Isa',
        schedule: OFFICIAL_SCHEDULE_SEG_SEX,
        now: '2026-12-11T14:01:00-03:00'
      });
      expect(fri1401.after_cutoff).toBe(true);
      expect(fri1401.data_prevista).toBe('2026-12-21');

      const sat = calculateDeliveryForecast({
        bairro: 'Vila Isa',
        schedule: OFFICIAL_SCHEDULE_SEG_SEX,
        now: '2026-12-12T09:00:00-03:00'
      });
      expect(sat.data_prevista).toBe('2026-12-21');

      const sun = calculateDeliveryForecast({
        bairro: 'Vila Isa',
        schedule: OFFICIAL_SCHEDULE_SEG_SEX,
        now: '2026-12-13T18:00:00-03:00'
      });
      expect(sun.data_prevista).toBe('2026-12-21');
    });
  });

  describe('Cenário 6: Match estrito de nomes de bairros (sem falso positivo por substring)', () => {
    it('diferencia Esplanada, Alto Esplanada e Esplanadinha e tolera apenas acentos/espaços', () => {
      const schedule = [
        { dia: 'segunda', ativo: true, bairros: ['Esplanada'] },
        { dia: 'terca', ativo: true, bairros: ['Alto Esplanada'] },
        { dia: 'quarta', ativo: true, bairros: ['Esplanadinha'] },
        { dia: 'quinta', ativo: true, bairros: ['Jardim Pérola'] }
      ];

      const r1 = calculateDeliveryForecast({
        bairro: '  esplanada ',
        schedule,
        now: '2026-12-07T08:00:00-03:00'
      });
      expect(r1.active_days).toEqual(['segunda']);

      const r2 = calculateDeliveryForecast({
        bairro: 'Alto   Esplanada',
        schedule,
        now: '2026-12-07T08:00:00-03:00'
      });
      expect(r2.active_days).toEqual(['terca']);

      const r3 = calculateDeliveryForecast({
        bairro: 'ESPLANADINHA',
        schedule,
        now: '2026-12-07T08:00:00-03:00'
      });
      expect(r3.active_days).toEqual(['quarta']);

      const r4 = calculateDeliveryForecast({
        bairro: 'jardim perola',
        schedule,
        now: '2026-12-07T08:00:00-03:00'
      });
      expect(r4.active_days).toEqual(['quinta']);

      const noSub = calculateDeliveryForecast({
        bairro: 'Pérola',
        schedule,
        now: '2026-12-07T08:00:00-03:00'
      });
      expect(noSub.covered).toBe(false);
    });
  });

  describe('Cenário 7: Feriados manuais (véspera, dia da entrega e feriado inativo)', () => {
    it('recua corte para Segunda 14:00 quando Terça é feriado ativo antes de rota de Quarta', () => {
      const config = {
        holidays_enabled: true,
        holidays: [{ data: '2026-12-08', descricao: 'Feriado Municipal', ativo: true }]
      };

      const prevSet = new Set([1, 2, 3, 4, 5]);
      const holidaySet = new Set(['2026-12-08']);
      expect(getPreviousOperationalDay('2026-12-09', prevSet, holidaySet)).toBe('2026-12-07');

      const mon1359 = calculateDeliveryForecast({
        bairro: 'Santa Paula',
        schedule: OFFICIAL_SCHEDULE_SEG_SEX,
        config,
        now: '2026-12-07T13:59:00-03:00'
      });
      expect(mon1359.data_prevista).toBe('2026-12-09');
      expect(mon1359.after_cutoff).toBe(false);

      const mon1400 = calculateDeliveryForecast({
        bairro: 'Santa Paula',
        schedule: OFFICIAL_SCHEDULE_SEG_SEX,
        config,
        now: '2026-12-07T14:00:00-03:00'
      });
      expect(mon1400.data_prevista).toBe('2026-12-16');
      expect(mon1400.after_cutoff).toBe(true);
    });

    it('pula o próprio dia de entrega quando marcado como feriado ativo', () => {
      const config = {
        holidays_enabled: true,
        holidays: [{ data: '2026-12-09', descricao: 'Feriado na Quarta', ativo: true }]
      };
      const res = calculateDeliveryForecast({
        bairro: 'Santa Paula',
        schedule: OFFICIAL_SCHEDULE_SEG_SEX,
        config,
        now: '2026-12-08T10:00:00-03:00'
      });
      expect(res.data_prevista).toBe('2026-12-16');
      expect(res.dia).toBe('quarta');
    });

    it('ignora feriado com ativo: false', () => {
      const config = {
        holidays_enabled: true,
        holidays: [
          { data: '2026-12-08', descricao: 'Feriado Desativado', ativo: false },
          { data: '2026-12-09', descricao: 'Feriado Desativado 2', ativo: false }
        ]
      };
      const tue1359 = calculateDeliveryForecast({
        bairro: 'Santa Paula',
        schedule: OFFICIAL_SCHEDULE_SEG_SEX,
        config,
        now: '2026-12-08T13:59:00-03:00'
      });
      expect(tue1359.data_prevista).toBe('2026-12-09');
      expect(tue1359.after_cutoff).toBe(false);
    });
  });

  describe('Cenário 8: Normalização defensiva, resiliência, helpers Zero-DDL e defaults 97 bairros', () => {
    it('aceita dia numérico (1..6) com resultado idêntico às chaves string (segunda..sabado)', () => {
      const numericSchedule = [
        { dia: 1, ativo: true, bairros: ['Centro', 'Vila Isa'] },
        { dia: 2, ativo: true, bairros: ['Centro', 'Altinópolis'] },
        { dia: 3, ativo: true, bairros: ['Centro', 'Santa Paula'] },
        { dia: 4, ativo: true, bairros: ['Centro', 'Santa Rita'] },
        { dia: 5, ativo: true, bairros: ['Centro', 'Palmeiras'] },
        { dia: 6, ativo: false, bairros: [] }
      ];

      expect(normalizeDayKey(1)).toBe('segunda');
      expect(normalizeDayKey('Terça')).toBe('terca');
      expect(normalizeDayKey('Sábado')).toBe('sabado');
      expect(normalizeDayKey(7)).toBeNull();
      expect(normalizeBairroKey('  São   Geraldo ')).toBe('sao geraldo');
      expect(normalizeBairroKey(null)).toBe('');

      const fromNum = calculateDeliveryForecast({
        bairro: 'Centro',
        schedule: numericSchedule,
        now: '2026-12-09T10:00:00-03:00'
      });
      const fromStr = calculateDeliveryForecast({
        bairro: 'Centro',
        schedule: OFFICIAL_SCHEDULE_SEG_SEX,
        now: '2026-12-09T10:00:00-03:00'
      });
      expect(fromNum).toEqual(fromStr);
    });

    it('nunca lança exceção nem entra em loop com entradas inválidas ou todos os dias inativos', () => {
      const allInactive = OFFICIAL_SCHEDULE_SEG_SEX.map(d => ({ ...d, ativo: false }));

      for (const input of [
        undefined,
        { bairro: '', schedule: OFFICIAL_SCHEDULE_SEG_SEX },
        { bairro: 'Centro', schedule: null },
        { bairro: 'Centro', schedule: 'invalido' },
        { bairro: 'Centro', schedule: allInactive },
        {
          bairro: 'Centro',
          schedule: OFFICIAL_SCHEDULE_SEG_SEX,
          config: {
            same_day_cutoff_weekday: '99:99',
            same_day_cutoff_saturday: 'abc',
            fixed_route_prev_day_cutoff: '25:00',
            holidays: [null, 123, '2026-02-30', { data: 'invalida' }]
          },
          now: '2026-12-09T10:30:00-03:00'
        }
      ]) {
        const res = calculateDeliveryForecast(input);
        expect(res).toBeDefined();
        if (input?.config) {
          expect(res.covered).toBe(true);
          expect(res.cutoff_time).toBe('11:00');
        } else {
          expect(res.covered).toBe(false);
          expect(res.label).toBe('A combinar com a equipe');
        }
      }

      expect(normalizeHolidays(['2026-12-25', 'data-ruim', { data: '2026-01-01' }])).toEqual([
        { data: '2026-12-25', descricao: '', ativo: true },
        { data: '2026-01-01', descricao: '', ativo: true }
      ]);
    });

    it('upsertForecastInObservacoes, parseForecastFromObservacoes e preserveForecastOnObsUpdate funcionam sem duplicar', () => {
      const obs1 = upsertForecastInObservacoes(
        'Entregar no portão lateral',
        '2026-12-08',
        'Terça-feira, 08/12'
      );
      expect(obs1).toBe(
        'Entregar no portão lateral\nPrevisão de entrega: 08/12/2026 — Terça-feira, 08/12'
      );

      const obsUpdated = upsertForecastInObservacoes(
        obs1,
        '2026-12-09',
        'Hoje (Quarta-feira, 09/12)'
      );
      expect(obsUpdated).toBe(
        'Entregar no portão lateral\nPrevisão de entrega: 09/12/2026 — Hoje (Quarta-feira, 09/12)'
      );
      expect(obsUpdated.match(/Previsão de entrega:/g)).toHaveLength(1);

      expect(parseForecastFromObservacoes(obsUpdated)).toEqual({
        previsao_entrega_data: '2026-12-09',
        previsao_entrega_label: 'Hoje (Quarta-feira, 09/12)'
      });

      expect(
        parseForecastFromObservacoes('Previsão de entrega: 2026-12-10 — Quinta-feira, 10/12')
      ).toEqual({
        previsao_entrega_data: '2026-12-10',
        previsao_entrega_label: 'Quinta-feira, 10/12'
      });

      const obsPickup = upsertForecastInObservacoes('', null, 'Retirada na loja física');
      expect(obsPickup).toBe('Previsão de entrega: Retirada na loja física');
      expect(parseForecastFromObservacoes(obsPickup)).toEqual({
        previsao_entrega_data: null,
        previsao_entrega_label: 'Retirada na loja física'
      });

      const obsCleared = upsertForecastInObservacoes(obsUpdated, null, null);
      expect(obsCleared).toBe('Entregar no portão lateral');

      const preservedAfterEdit = preserveForecastOnObsUpdate(
        obsUpdated,
        'Cliente pediu para ligar antes'
      );
      expect(preservedAfterEdit).toBe(
        'Cliente pediu para ligar antes\nPrevisão de entrega: 09/12/2026 — Hoje (Quarta-feira, 09/12)'
      );

      const preservedWithoutDup = preserveForecastOnObsUpdate(obsUpdated, preservedAfterEdit);
      expect(preservedWithoutDup.match(/Previsão de entrega:/g)).toHaveLength(1);
    });

    it('DEFAULT_GV_BAIRROS (server.js), DEFAULT_GV_BAIRROS_ROLE e defaultDeliveryRoutesSchedule (public/role.js) cobrem exatamente 97 bairros únicos', () => {
      const serverCode = fs.readFileSync(path.resolve(process.cwd(), 'server.js'), 'utf8');
      const roleCode = fs.readFileSync(path.resolve(process.cwd(), 'public/role.js'), 'utf8');

      const serverMatch = /const DEFAULT_GV_BAIRROS\s*=\s*(\[[^\]]+\]);/.exec(serverCode);
      const roleMatch = /const DEFAULT_GV_BAIRROS_ROLE\s*=\s*(\[[^\]]+\]);/.exec(roleCode);
      const schedMatch = /const defaultDeliveryRoutesSchedule\s*=\s*(\[[\s\S]*?\n\]);/.exec(roleCode);

      expect(serverMatch).not.toBeNull();
      expect(roleMatch).not.toBeNull();
      expect(schedMatch).not.toBeNull();

      const serverBairros = vm.runInNewContext(`(${serverMatch[1]})`);
      const roleBairros = vm.runInNewContext(`(${roleMatch[1]})`);
      const fallbackSchedule = vm.runInNewContext(`(${schedMatch[1]})`);

      expect(serverBairros).toHaveLength(97);
      expect(new Set(serverBairros).size).toBe(97);
      expect(roleBairros).toHaveLength(97);
      expect(new Set(roleBairros).size).toBe(97);
      expect(serverBairros).toEqual(OFFICIAL_CITY_BAIRROS);
      expect(roleBairros).toEqual(OFFICIAL_CITY_BAIRROS);

      expect(fallbackSchedule).toHaveLength(6);
      const sat = fallbackSchedule.find(d => d.dia === 'sabado');
      expect(sat).toEqual({ dia: 'sabado', dia_nome: 'Sábado', ativo: false, bairros: [] });

      for (const b of ['Centro', 'São Geraldo', 'Vila Mariana']) {
        const res = calculateDeliveryForecast({
          bairro: b,
          schedule: fallbackSchedule,
          now: '2026-12-09T10:30:00-03:00'
        });
        expect(res.covered).toBe(true);
        expect(res.is_daily).toBe(true);
      }

      const uniqueFallbackBairros = new Set(fallbackSchedule.flatMap(d => d.bairros));
      expect(uniqueFallbackBairros.size).toBe(97);
    });
  });
});
