import {
  addDaysIso,
  formatFullBrDate,
  formatShortBrDate,
  getBrasiliaParts,
  getWeekdayFromIso
} from './timezone.js';

const TIME_HHMM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const FORECAST_LINE_RE = /^\s*Previs[aã]o\s+de\s+entrega\s*:\s*(.*)$/i;

const CANONICAL_DAYS = [
  { dia: 'segunda', weekday: 1, dia_nome: 'Segunda-feira' },
  { dia: 'terca', weekday: 2, dia_nome: 'Terça-feira' },
  { dia: 'quarta', weekday: 3, dia_nome: 'Quarta-feira' },
  { dia: 'quinta', weekday: 4, dia_nome: 'Quinta-feira' },
  { dia: 'sexta', weekday: 5, dia_nome: 'Sexta-feira' },
  { dia: 'sabado', weekday: 6, dia_nome: 'Sábado' }
];

const DAY_BY_KEY = new Map(CANONICAL_DAYS.map(d => [d.dia, d]));
const DAY_BY_WEEKDAY = new Map(CANONICAL_DAYS.map(d => [d.weekday, d]));

const DAY_KEY_ALIASES = new Map([
  ['segunda', 'segunda'],
  ['segunda-feira', 'segunda'],
  ['terca', 'terca'],
  ['terca-feira', 'terca'],
  ['quarta', 'quarta'],
  ['quarta-feira', 'quarta'],
  ['quinta', 'quinta'],
  ['quinta-feira', 'quinta'],
  ['sexta', 'sexta'],
  ['sexta-feira', 'sexta'],
  ['sabado', 'sabado']
]);

function normalizeTextKey(str) {
  if (typeof str !== 'string') return '';
  return str
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ');
}

/**
 * Normaliza nome de bairro para comparação estrita sem acentos nem espaços extras.
 */
export function normalizeBairroKey(str) {
  return normalizeTextKey(str);
}

/**
 * Normaliza identificador de dia operacional ('segunda'..'sabado' ou inteiro 1..6).
 */
export function normalizeDayKey(dia) {
  if (typeof dia === 'number') {
    if (!Number.isInteger(dia) || dia < 1 || dia > 6) return null;
    return DAY_BY_WEEKDAY.get(dia)?.dia ?? null;
  }
  if (typeof dia !== 'string') return null;
  const cleaned = normalizeTextKey(dia);
  if (!cleaned) return null;
  if (/^[1-6]$/.test(cleaned)) {
    return DAY_BY_WEEKDAY.get(Number(cleaned))?.dia ?? null;
  }
  return DAY_KEY_ALIASES.get(cleaned) ?? null;
}

function parseBoolFlag(val, defaultVal) {
  if (val === undefined || val === null || val === '') return defaultVal;
  if (typeof val === 'boolean') return val;
  if (val === 1 || val === '1' || val === 'true') return true;
  if (val === 0 || val === '0' || val === 'false') return false;
  return defaultVal;
}

function parseTimeHHMM(val, defaultVal) {
  if (typeof val !== 'string') return defaultVal;
  const trimmed = val.trim();
  return TIME_HHMM_RE.test(trimmed) ? trimmed : defaultVal;
}

function isValidIsoDate(val) {
  if (typeof val !== 'string') return false;
  const trimmed = val.trim();
  if (!ISO_DATE_RE.test(trimmed)) return false;
  return getWeekdayFromIso(trimmed) !== null;
}

/**
 * Normaliza lista de feriados manuais aceitando objetos { data, descricao, ativo } ou strings ISO.
 */
export function normalizeHolidays(rawHolidays) {
  if (!Array.isArray(rawHolidays)) return [];
  const result = [];
  for (const item of rawHolidays) {
    if (typeof item === 'string') {
      const data = item.trim();
      if (!isValidIsoDate(data)) continue;
      result.push({ data, descricao: '', ativo: true });
      continue;
    }
    if (item && typeof item === 'object') {
      const data = typeof item.data === 'string' ? item.data.trim() : '';
      if (!isValidIsoDate(data)) continue;
      const descricao = item.descricao == null ? '' : String(item.descricao).trim();
      const ativo = item.ativo === undefined
        ? true
        : (item.ativo !== false && item.ativo !== 0 && item.ativo !== '0');
      result.push({ data, descricao, ativo });
    }
  }
  return result;
}

/**
 * Recua dia a dia a partir de targetIsoDate até encontrar o último dia operacional ativo fora dos feriados.
 */
export function getPreviousOperationalDay(targetIsoDate, activeWeekdaysSet, activeHolidaysSet) {
  if (!isValidIsoDate(targetIsoDate)) return null;
  if (!(activeWeekdaysSet instanceof Set) || activeWeekdaysSet.size === 0) return null;
  const holidays = activeHolidaysSet instanceof Set ? activeHolidaysSet : new Set();

  for (let offset = 1; offset <= 60; offset++) {
    const candidate = addDaysIso(targetIsoDate, -offset);
    if (!candidate) return null;
    const wd = getWeekdayFromIso(candidate);
    if (activeWeekdaysSet.has(wd) && !holidays.has(candidate)) {
      return candidate;
    }
  }
  return null;
}

function diffIsoDays(fromIso, toIso) {
  const f = ISO_DATE_RE.exec(fromIso);
  const t = ISO_DATE_RE.exec(toIso);
  if (!f || !t) return null;
  const fromUtc = Date.UTC(Number(f[1]), Number(f[2]) - 1, Number(f[3]));
  const toUtc = Date.UTC(Number(t[1]), Number(t[2]) - 1, Number(t[3]));
  return Math.round((toUtc - fromUtc) / 86400000);
}

function buildUncoveredResult() {
  return {
    covered: false,
    is_daily: false,
    data_prevista: null,
    dia: null,
    dia_nome: null,
    label: 'A combinar com a equipe',
    detalhe: 'Bairro sem dia ativo configurado no cronograma atual.',
    is_today: false,
    after_cutoff: false,
    cutoff_time: null,
    active_days: []
  };
}

function buildActiveScheduleMap(schedule) {
  const byDia = new Map();
  if (!Array.isArray(schedule)) return [];

  for (const item of schedule) {
    if (!item || typeof item !== 'object') continue;
    const diaKey = normalizeDayKey(item.dia);
    if (!diaKey) continue;
    const isActive = item.ativo === undefined
      ? true
      : (item.ativo !== false && item.ativo !== 0 && item.ativo !== '0');
    if (!isActive) continue;

    const dayMeta = DAY_BY_KEY.get(diaKey);
    const bairrosList = Array.isArray(item.bairros) ? item.bairros : [];
    const existing = byDia.get(diaKey);
    if (existing) {
      existing.bairros.push(...bairrosList);
    } else {
      byDia.set(diaKey, {
        dia: dayMeta.dia,
        weekday: dayMeta.weekday,
        dia_nome: dayMeta.dia_nome,
        bairros: [...bairrosList]
      });
    }
  }

  return Array.from(byDia.values()).sort((a, b) => a.weekday - b.weekday);
}

function formatForecastLabel(diffDays, diaNome, dataPrevista) {
  const shortDate = formatShortBrDate(dataPrevista);
  if (diffDays === 0) return `Hoje (${diaNome}, ${shortDate})`;
  if (diffDays === 1) return `Amanhã (${diaNome}, ${shortDate})`;
  return `${diaNome}, ${shortDate}`;
}

/**
 * Calcula a previsão determinística de entrega para um bairro em fuso America/Sao_Paulo.
 */
export function calculateDeliveryForecast({ bairro, schedule, config, now } = {}) {
  const targetBairroKey = normalizeBairroKey(bairro);
  if (!targetBairroKey || !Array.isArray(schedule)) {
    return buildUncoveredResult();
  }

  const activeDays = buildActiveScheduleMap(schedule);
  if (activeDays.length === 0) {
    return buildUncoveredResult();
  }

  const matchingDays = activeDays.filter(day =>
    day.bairros.some(b => normalizeBairroKey(b) === targetBairroKey)
  );
  if (matchingDays.length === 0) {
    return buildUncoveredResult();
  }

  const cfg = config && typeof config === 'object' ? config : {};
  const sameDayEnabled = parseBoolFlag(cfg.same_day_enabled, true);
  const sameDayCutoffWeekday = parseTimeHHMM(cfg.same_day_cutoff_weekday, '11:00');
  const sameDayCutoffSaturday = parseTimeHHMM(cfg.same_day_cutoff_saturday, '10:00');
  const fixedRoutePrevDayCutoff = parseTimeHHMM(cfg.fixed_route_prev_day_cutoff, '14:00');
  const holidaysEnabled = parseBoolFlag(cfg.holidays_enabled, true);
  const normalizedHolidays = normalizeHolidays(cfg.holidays);
  const activeHolidaysSet = new Set(
    holidaysEnabled
      ? normalizedHolidays.filter(h => h.ativo !== false).map(h => h.data)
      : []
  );

  const activeWeekdaysSet = new Set(activeDays.map(d => d.weekday));
  const matchingWeekdaysSet = new Set(matchingDays.map(d => d.weekday));
  const matchingDayKeys = matchingDays.map(d => d.dia);

  const isDaily = activeDays.length >= 2 && matchingDays.length === activeDays.length;

  const nowParts = getBrasiliaParts(now === undefined || now === null ? new Date() : now);
  const hojeIso = nowParts.isoDate;
  const currentHhmm = nowParts.hhmm;
  const currentWeekday = nowParts.weekday;

  let dataPrevista = null;
  let isToday = false;
  let afterCutoff = false;
  let cutoffTime = null;

  if (isDaily) {
    const todayCutoff = currentWeekday === 6 ? sameDayCutoffSaturday : sameDayCutoffWeekday;
    const todayIsOperational = matchingWeekdaysSet.has(currentWeekday) && !activeHolidaysSet.has(hojeIso);

    if (todayIsOperational && sameDayEnabled && currentHhmm < todayCutoff) {
      dataPrevista = hojeIso;
      isToday = true;
      afterCutoff = false;
      cutoffTime = todayCutoff;
    } else {
      if (todayIsOperational && (!sameDayEnabled || currentHhmm >= todayCutoff)) {
        afterCutoff = true;
        cutoffTime = todayCutoff;
      }

      for (let offset = 1; offset <= 45; offset++) {
        const candidate = addDaysIso(hojeIso, offset);
        if (!candidate) break;
        const wd = getWeekdayFromIso(candidate);
        if (matchingWeekdaysSet.has(wd) && !activeHolidaysSet.has(candidate)) {
          dataPrevista = candidate;
          if (!cutoffTime) {
            cutoffTime = wd === 6 ? sameDayCutoffSaturday : sameDayCutoffWeekday;
          }
          break;
        }
      }
    }
  } else {
    cutoffTime = fixedRoutePrevDayCutoff;
    for (let offset = 0; offset <= 60; offset++) {
      const candidate = addDaysIso(hojeIso, offset);
      if (!candidate) break;
      const wd = getWeekdayFromIso(candidate);
      if (!matchingWeekdaysSet.has(wd) || activeHolidaysSet.has(candidate)) continue;

      const prevOpDay = getPreviousOperationalDay(candidate, activeWeekdaysSet, activeHolidaysSet);
      if (!prevOpDay) continue;

      const eligible =
        hojeIso < prevOpDay ||
        (hojeIso === prevOpDay && currentHhmm < fixedRoutePrevDayCutoff);

      if (eligible) {
        dataPrevista = candidate;
        break;
      }

      if (hojeIso === prevOpDay && currentHhmm >= fixedRoutePrevDayCutoff) {
        afterCutoff = true;
      }
    }
  }

  if (!dataPrevista) {
    return buildUncoveredResult();
  }

  const targetWd = getWeekdayFromIso(dataPrevista);
  const targetDayMeta = DAY_BY_WEEKDAY.get(targetWd);
  const dia = targetDayMeta?.dia ?? null;
  const diaNome = targetDayMeta?.dia_nome ?? null;
  const diffDays = diffIsoDays(hojeIso, dataPrevista);
  const shortDate = formatShortBrDate(dataPrevista);
  const label = formatForecastLabel(diffDays, diaNome, dataPrevista);

  let detalhe;
  if (isDaily) {
    if (isToday) {
      detalhe = `Atendimento diário — pedidos até ${cutoffTime} seguem na entrega de hoje (${shortDate}).`;
    } else if (afterCutoff) {
      detalhe = `Atendimento diário — após o corte das ${cutoffTime}, próxima saída em ${diaNome} (${shortDate}).`;
    } else {
      detalhe = `Atendimento diário — próxima entrega programada para ${diaNome} (${shortDate}), corte às ${cutoffTime}.`;
    }
  } else if (afterCutoff) {
    detalhe = `Rota fixa (${diaNome}) — após o corte das ${cutoffTime} do dia útil anterior, próxima saída em ${shortDate}.`;
  } else {
    detalhe = `Rota fixa (${diaNome}) — pedidos até ${cutoffTime} do dia útil anterior seguem em ${shortDate}.`;
  }

  return {
    covered: true,
    is_daily: isDaily,
    data_prevista: dataPrevista,
    dia,
    dia_nome: diaNome,
    label,
    is_today: isToday,
    after_cutoff: afterCutoff,
    cutoff_time: cutoffTime,
    detalhe,
    active_days: matchingDayKeys
  };
}

function buildCanonicalForecastLine(dataIso, label) {
  if (isValidIsoDate(dataIso)) {
    const cleanIso = dataIso.trim();
    const brDate = formatFullBrDate(cleanIso);
    const cleanLabel = label != null ? String(label).trim() : '';
    return cleanLabel
      ? `Previsão de entrega: ${brDate} — ${cleanLabel}`
      : `Previsão de entrega: ${brDate}`;
  }
  if (label === null || label === undefined) return null;
  const cleanLabel = String(label).trim();
  if (!cleanLabel) return null;
  return `Previsão de entrega: ${cleanLabel}`;
}

/**
 * Insere, substitui ou remove a linha canônica de previsão em pedidos.observacoes sem duplicar.
 */
export function upsertForecastInObservacoes(obs, dataIso, label) {
  const newLine = buildCanonicalForecastLine(dataIso, label);
  const rawLines = obs == null ? [] : String(obs).split(/\r?\n/);

  const keptLines = [];
  let replaced = false;

  for (const line of rawLines) {
    if (FORECAST_LINE_RE.test(line)) {
      if (newLine && !replaced) {
        keptLines.push(newLine);
        replaced = true;
      }
      continue;
    }
    keptLines.push(line);
  }

  if (newLine && !replaced) {
    while (keptLines.length && !keptLines[keptLines.length - 1].trim()) {
      keptLines.pop();
    }
    keptLines.push(newLine);
  }

  while (keptLines.length && !keptLines[0].trim()) {
    keptLines.shift();
  }
  while (keptLines.length && !keptLines[keptLines.length - 1].trim()) {
    keptLines.pop();
  }

  const collapsed = [];
  for (const line of keptLines) {
    if (!line.trim() && collapsed.length && !collapsed[collapsed.length - 1].trim()) {
      continue;
    }
    collapsed.push(line);
  }

  return collapsed.join('\n');
}

/**
 * Extrai data ISO e rótulo da linha de previsão presente em pedidos.observacoes.
 */
export function parseForecastFromObservacoes(obs) {
  if (typeof obs !== 'string' || !obs.trim()) {
    return { previsao_entrega_data: null, previsao_entrega_label: null };
  }

  const lines = obs.split(/\r?\n/);
  let matchedRaw = null;
  for (const line of lines) {
    const m = FORECAST_LINE_RE.exec(line);
    if (m) {
      matchedRaw = m[1].trim();
      break;
    }
  }

  if (!matchedRaw) {
    return { previsao_entrega_data: null, previsao_entrega_label: null };
  }

  const brMatch = /^(\d{2})\/(\d{2})\/(\d{4})(?:\s*[—–-]\s*(.+))?$/.exec(matchedRaw);
  if (brMatch) {
    const candidateIso = `${brMatch[3]}-${brMatch[2]}-${brMatch[1]}`;
    if (isValidIsoDate(candidateIso)) {
      const lbl = brMatch[4] ? brMatch[4].trim() : null;
      return {
        previsao_entrega_data: candidateIso,
        previsao_entrega_label: lbl || null
      };
    }
  }

  const isoMatch = /^(\d{4}-\d{2}-\d{2})(?:\s*[—–-]\s*(.+))?$/.exec(matchedRaw);
  if (isoMatch && isValidIsoDate(isoMatch[1])) {
    const lbl = isoMatch[2] ? isoMatch[2].trim() : null;
    return {
      previsao_entrega_data: isoMatch[1],
      previsao_entrega_label: lbl || null
    };
  }

  return {
    previsao_entrega_data: null,
    previsao_entrega_label: matchedRaw
  };
}

/**
 * Preserva a linha canônica de previsão de oldObs caso newObs a tenha omitido em edição comum.
 */
export function preserveForecastOnObsUpdate(oldObs, newObs) {
  const nextText = newObs == null ? '' : String(newObs);
  const oldLines = oldObs == null ? [] : String(oldObs).split(/\r?\n/);
  let oldForecastLine = null;
  for (const line of oldLines) {
    if (FORECAST_LINE_RE.test(line)) {
      oldForecastLine = line.trim();
      break;
    }
  }

  if (!oldForecastLine) {
    return nextText;
  }

  const nextLines = nextText.split(/\r?\n/);
  const hasForecastInNew = nextLines.some(line => FORECAST_LINE_RE.test(line));
  if (hasForecastInNew) {
    return nextText;
  }

  const trimmedNew = nextText.trim();
  return trimmedNew ? `${trimmedNew}\n${oldForecastLine}` : oldForecastLine;
}
