// Utilitário central de fuso horário oficial de Brasília (America/Sao_Paulo / UTC-3)
export const BRASILIA_TZ = 'America/Sao_Paulo';

/**
 * Normaliza datas do SQLite ou ISO para objeto Date UTC correto.
 * Strings SQLite sem 'Z' nem offset como 'YYYY-MM-DD HH:MM:SS' foram geradas
 * em UTC pelo CURRENT_TIMESTAMP e devem ter o sufixo 'Z' para interpretação correta.
 */
export function parseUtcSqliteDate(val) {
  if (!val) return null;
  if (val instanceof Date) return isNaN(val.getTime()) ? null : val;
  let s = String(val).trim();
  if (!s) return null;
  if (/^\d{10,13}$/.test(s)) {
    const d = new Date(Number(s));
    return isNaN(d.getTime()) ? null : d;
  }
  if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(\.\d+)?$/.test(s)) {
    s = s.replace(' ', 'T') + 'Z';
  }
  const d = new Date(s);
  return isNaN(d.getTime()) ? null : d;
}

/**
 * Retorna a data e hora formatada em horário oficial de Brasília (pt-BR, America/Sao_Paulo)
 */
export function formatBrasiliaDateTime(val, options = {}) {
  const d = parseUtcSqliteDate(val) || (val instanceof Date ? val : new Date());
  if (isNaN(d.getTime())) return String(val || '-');
  return d.toLocaleString('pt-BR', {
    timeZone: BRASILIA_TZ,
    ...options
  });
}

/**
 * Retorna somente a data formatada em horário oficial de Brasília
 */
export function formatBrasiliaDate(val, options = {}) {
  const d = parseUtcSqliteDate(val) || (val instanceof Date ? val : new Date());
  if (isNaN(d.getTime())) return String(val || '-');
  return d.toLocaleDateString('pt-BR', {
    timeZone: BRASILIA_TZ,
    ...options
  });
}

/**
 * Retorna somente a hora formatada em horário oficial de Brasília
 */
export function formatBrasiliaTime(val, options = {}) {
  const d = parseUtcSqliteDate(val) || (val instanceof Date ? val : new Date());
  if (isNaN(d.getTime())) return String(val || '-');
  return d.toLocaleTimeString('pt-BR', {
    timeZone: BRASILIA_TZ,
    ...options
  });
}

/**
 * Retorna um objeto com informações completas do horário atual de Brasília
 */
export function getBrasiliaNow() {
  const now = new Date();
  return {
    iso: now.toISOString(),
    timezone: BRASILIA_TZ,
    formatted: formatBrasiliaDateTime(now),
    date: formatBrasiliaDate(now),
    time: formatBrasiliaTime(now),
    timestamp: now.getTime()
  };
}

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function parseIsoDateParts(isoDate) {
  if (typeof isoDate !== 'string') return null;
  const m = ISO_DATE_RE.exec(isoDate.trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }
  return { year, month, day };
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

/**
 * Retorna dia da semana ISO (1 = segunda ... 6 = sábado, 7 = domingo) para uma data 'YYYY-MM-DD'.
 */
export function getWeekdayFromIso(isoDate) {
  const parts = parseIsoDateParts(isoDate);
  if (!parts) return null;
  const utcDay = new Date(Date.UTC(parts.year, parts.month - 1, parts.day)).getUTCDay();
  return utcDay === 0 ? 7 : utcDay;
}

/**
 * Soma ou subtrai dias inteiros sobre 'YYYY-MM-DD' usando aritmética UTC pura.
 */
export function addDaysIso(isoDate, days) {
  const parts = parseIsoDateParts(isoDate);
  if (!parts) return null;
  const delta = Number.isFinite(Number(days)) ? Math.trunc(Number(days)) : 0;
  const dt = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + delta));
  const y = String(dt.getUTCFullYear()).padStart(4, '0');
  const m = pad2(dt.getUTCMonth() + 1);
  const d = pad2(dt.getUTCDate());
  return `${y}-${m}-${d}`;
}

/**
 * Formata 'YYYY-MM-DD' como 'DD/MM'.
 */
export function formatShortBrDate(isoDate) {
  const parts = parseIsoDateParts(isoDate);
  if (!parts) return '';
  return `${pad2(parts.day)}/${pad2(parts.month)}`;
}

/**
 * Formata 'YYYY-MM-DD' como 'DD/MM/YYYY'.
 */
export function formatFullBrDate(isoDate) {
  const parts = parseIsoDateParts(isoDate);
  if (!parts) return '';
  return `${pad2(parts.day)}/${pad2(parts.month)}/${String(parts.year).padStart(4, '0')}`;
}

/**
 * Extrai componentes de data e hora no fuso fixo America/Sao_Paulo, independente do fuso do SO.
 */
export function getBrasiliaParts(date = new Date()) {
  let d = date instanceof Date ? date : parseUtcSqliteDate(date);
  if (!d || isNaN(d.getTime())) d = new Date();

  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: BRASILIA_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  });

  const partsMap = {};
  for (const part of formatter.formatToParts(d)) {
    if (part.type !== 'literal') partsMap[part.type] = part.value;
  }

  const year = Number(partsMap.year);
  const month = Number(partsMap.month);
  const day = Number(partsMap.day);
  let hour = Number(partsMap.hour);
  if (hour === 24) hour = 0;
  const minute = Number(partsMap.minute);

  const isoDate = `${String(year).padStart(4, '0')}-${pad2(month)}-${pad2(day)}`;
  const hhmm = `${pad2(hour)}:${pad2(minute)}`;
  const weekday = getWeekdayFromIso(isoDate);

  return {
    year,
    month,
    day,
    weekday,
    hour,
    minute,
    isoDate,
    hhmm
  };
}

/**
 * Retorna a data ISO 'YYYY-MM-DD' no fuso oficial de Brasília.
 */
export function getBrasiliaIsoDate(date = new Date()) {
  return getBrasiliaParts(date).isoDate;
}

