import type {DeepSeekBalanceReading} from './quota.ts';

interface MeterDay {
  cost?: unknown;
  byProviderModel?: Record<string, {cost?: unknown}>;
}

/** The parts of the DSH cost meter ledger this app reads. Everything else is ignored. */
export interface CostMeterLedger {
  config?: {currency?: unknown; exchangeRate?: unknown; fxRates?: Record<string, unknown>};
  balanceRef?: {total?: unknown;currency?: unknown;at?: unknown;date?: unknown;ledgerCost?: unknown};
  days?: Record<string, MeterDay>;
}

const number = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;
const currencyCode = (value: unknown): string | null =>
  typeof value === 'string' && /^[a-z]{3}$/i.test(value) ? value.toUpperCase() : null;

/** A local override supplies a final balance, without a ledger or user-provided labels. */
export function manualDeepSeekBalance(value: unknown): DeepSeekBalanceReading | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const entry = value as Record<string, unknown>;
  const total = number(entry.total ?? entry.balance);
  const currency = currencyCode(entry.currency ?? 'CNY');
  if (total === null || total < 0 || !currency) return null;
  return {total, currency, observedAt: null, spentSince: null};
}

/** Mirrors dsh-cost-meter's officialCostOfDay. Plans and gateways have separate bills. */
function officialCost(day?: MeterDay): number | null {
  const buckets = day?.byProviderModel;
  if (buckets == null) return number(day?.cost);
  if (typeof buckets !== 'object' || Array.isArray(buckets)) return null;
  if (!Object.keys(buckets).length) return number(day?.cost);
  let total = 0;
  for (const [key, bucket] of Object.entries(buckets)) {
    if (!/^(?:llm-)?deepseek(?:-official|-account)?(?::|$)/.test(key)) continue;
    const cost = number(bucket?.cost);
    if (cost === null || cost < 0) return null;
    total += cost;
  }
  return total;
}

const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const count = (n: unknown) => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 && n <= 1e12;
function validDay(key: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return false;
  const date = new Date(key + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().startsWith(key);
}

/** The meter includes same-account external usage in the daily USD baseline.
 * Only prepriced snapshots can be compared locally. Raw records require DSH's
 * model matching, tariffs and price history, so keep the last balance instead. */
function externalCost(snapshot: unknown, day: string, now: number): number | null {
  if (snapshot === undefined) return 0;
  if (!record(snapshot) || typeof snapshot.fetchedAt !== 'string' ||
      !validDay(snapshot.fetchedAt.slice(0, 10)) ||
      !/^.{10}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(snapshot.fetchedAt)) return null;
  const age = now - Date.parse(snapshot.fetchedAt);
  if (!Number.isFinite(age) || age < -300000 || age > 86400000) return null;
  const sources = snapshot.sources === undefined ? [snapshot] : snapshot.sources;
  if (!Array.isArray(sources) || sources.length < 1 || sources.length > 8) return null;
  const seen = new Set<string>();
  const today = localDayKey(now);
  let total = 0;
  for (const source of sources) {
    if (!record(source) || typeof source.source !== 'string' || !source.source ||
        source.source.length > 64 || seen.has(source.source) || !record(source.days) ||
        source.records !== undefined || Object.keys(source.days).length > 3660) return null;
    seen.add(source.source);
    for (const [date, row] of Object.entries(source.days)) {
      if (!validDay(date) || date > today || !record(row) || !count(row.input) || !count(row.output) ||
          !count(row.cached) || !count(row.calls) || (row.cacheWrite !== undefined && !count(row.cacheWrite)) ||
          (row.reasoning !== undefined && !count(row.reasoning))) return null;
      const cost = number(row.costUsd);
      if (cost === null || cost < 0 || cost > 1e9) return null;
      if (date === day) total += cost;
    }
  }
  return total;
}

/** The ledger is always in USD. exchangeRate applies only to the display currency. */
function rateFor(currency: string, config: CostMeterLedger['config']): number | null {
  if (currency === 'USD') return 1;
  const display = currencyCode(config?.currency ?? 'CNY');
  const rate = display === currency ? number(config?.exchangeRate) : null;
  if (rate !== null && rate > 0 && rate < 1e6) return rate;
  const stored = number(config?.fxRates?.[currency]);
  return stored !== null && stored > 0 && stored < 1e6 ? stored : null;
}

/**
 * The meter stores the balance it last read plus the day's spend at that moment,
 * so the live balance is that reading minus what has been spent since.
 * A reading without a comparable cost stays as-is instead of inventing spend.
 */
export function costMeterBalance(ledger: CostMeterLedger | null, external?: unknown,
  now = Date.now()): DeepSeekBalanceReading | null {
  if (!ledger) return null;
  const reference = ledger.balanceRef;
  const total = number(reference?.total);
  const currency = currencyCode(reference?.currency ?? 'CNY');
  if (total === null || !currency) return null;
  const timestamp = number(reference?.at);
  const at = timestamp !== null && timestamp > 0 && Number.isFinite(new Date(timestamp).getTime()) ? timestamp : null;
  const ledgerCost = number(reference?.ledgerCost);
  const rate = rateFor(currency, ledger.config);
  let spentSince: number | null = null;
  if (ledgerCost !== null && ledgerCost >= 0 && rate !== null) {
    const dayKey = typeof reference?.date === 'string' ? reference.date : at === null ? null : localDayKey(at);
    if (dayKey && validDay(dayKey)) {
      const extra = externalCost(external, dayKey, now);
      const day = ledger.days?.[dayKey];
      const local = !day && extra ? 0 : officialCost(day);
      if (extra !== null && local !== null && local >= 0 && local + extra >= ledgerCost)
        spentSince = number((local + extra - ledgerCost) * rate);
    }
  }
  return {total, currency, observedAt: at === null ? null : new Date(at).toISOString(), spentSince};
}

/** The meter keys its days by the local calendar date, like its own reports. */
export function localDayKey(time: number): string {
  const date = new Date(time);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
