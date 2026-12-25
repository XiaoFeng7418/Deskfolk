import test from 'node:test';
import assert from 'node:assert/strict';
import {costMeterBalance, localDayKey, manualDeepSeekBalance} from './deepseek-balance.ts';

const day = '2026-10-29';
const reading = {total: 29.2993781, currency: 'CNY', at: 1761744000000, date: day, ledgerCost: 0.2};

test('a meter reading carries the balance and the spend recorded after it', () => {
  const balance = costMeterBalance({balanceRef: reading, config: {exchangeRate: 6.67}, days: {[day]: {cost: 0.5}}})!;
  assert.equal(balance.total, 29.2993781);
  assert.equal(balance.currency, 'CNY');
  assert.equal(balance.observedAt, new Date(1761744000000).toISOString());
  assert.ok(Math.abs(balance.spentSince! - (0.5 - 0.2) * 6.67) < 1e-9);
});

test('missing or already-newer spend stays null instead of inventing a cost', () => {
  assert.equal(costMeterBalance({balanceRef: reading, config: {exchangeRate: 6.67}, days: {}})!.spentSince, null);
  assert.equal(costMeterBalance({balanceRef: reading, config: {exchangeRate: 6.67},
    days: {[day]: {cost: 0.1}}})!.spentSince, null, 'a smaller day cost belongs to a newer reading');
  assert.equal(costMeterBalance({balanceRef: reading, days: {[day]: {cost: 0.5}}})!.spentSince, null,
    'without an exchange rate the ledger cost cannot become CNY');
  assert.equal(costMeterBalance({balanceRef: {...reading, ledgerCost: undefined},
    config: {exchangeRate: 6.67}, days: {[day]: {cost: 0.5}}})!.spentSince, null);
});

test('unreadable meters report nothing rather than a zero balance', () => {
  assert.equal(costMeterBalance({}), null);
  assert.equal(costMeterBalance({balanceRef: {}}), null);
  assert.equal(costMeterBalance({balanceRef: {...reading, total: Number.NaN}}), null);
  assert.equal(costMeterBalance({balanceRef: {...reading, total: '29' as unknown as number}}), null);
  const noRef = costMeterBalance({balanceRef: {...reading, at: undefined, date: undefined,
    ledgerCost: undefined}, config: {exchangeRate: 6.67}, days: {[day]: {cost: 0.5}}})!;
  assert.equal(noRef.observedAt, null);
  assert.equal(noRef.currency, 'CNY');
});

test('a missing date falls back to the meter day the reading happened on', () => {
  const at = new Date(2026, 9, 29, 9, 30).getTime();
  assert.equal(localDayKey(at), day);
  const balance = costMeterBalance({balanceRef: {...reading, date: undefined, at},
    config: {exchangeRate: 6.67}, days: {[day]: {cost: 0.5}}})!;
  assert.ok(Math.abs(balance.spentSince! - 0.3 * 6.67) < 1e-9);
});

test('only official DeepSeek provider costs affect the prepaid account', () => {
  const balance = costMeterBalance({balanceRef: reading, config: {exchangeRate: 7}, days: {
    [day]: {cost: 22.5, byProviderModel: {
      'deepseek:chat': {cost: 0.1}, 'deepseek-official:chat': {cost: 0.2},
      'llm-deepseek-account:chat': {cost: 0.2}, 'deepseek-plan:chat': {cost: 12},
      'other:deepseek': {cost: 10},
    }},
    '2026-10-30': {cost: 5},
  }})!;
  assert.ok(Math.abs(balance.spentSince! - 2.1) < 1e-9);
  const planOnly = {cost: 30, byProviderModel: {'other:model': {cost: 30}}};
  assert.equal(costMeterBalance({balanceRef: {...reading, ledgerCost: 0}, config: {exchangeRate: 7},
    days: {[day]: planOnly}})?.spentSince, 0);
});

test('the meter tracks spend in USD even when the selected display currency differs', () => {
  const days = {[day]: {cost: 0.7, byProviderModel: {}}};
  const usd = {...reading, currency: 'usd'};
  const cnyDisplay = {currency: 'CNY', exchangeRate: 7, fxRates: {CNY: 6.5}};
  const eurDisplay = {...cnyDisplay, currency: 'EUR', exchangeRate: 0.8};
  const spent = (currency: string, config?: typeof eurDisplay) =>
    costMeterBalance({balanceRef: {...reading, currency}, days, config})?.spentSince;
  assert.equal(costMeterBalance({balanceRef: usd, days})?.currency, 'USD');
  assert.ok(Math.abs(spent('USD')! - 0.5) < 1e-9);
  assert.ok(Math.abs(spent('USD', cnyDisplay)! - 0.5) < 1e-9);
  assert.ok(Math.abs(spent('CNY', cnyDisplay)! - 3.5) < 1e-9);
  assert.ok(Math.abs(spent('CNY', eurDisplay)! - 3.25) < 1e-9);
  assert.equal(costMeterBalance({balanceRef: reading, days,
    config: {currency: 'EUR', exchangeRate: 0.8}})?.spentSince, null);
});

test('bad timestamps, prices or provider buckets never invent a delta or crash the board', () => {
  const days = {[day]: {cost: 0.7}};
  const config = {exchangeRate: 7};
  assert.equal(costMeterBalance(null), null);
  assert.equal(costMeterBalance({balanceRef: {...reading, at: 1e100}})?.observedAt, null);
  assert.equal(costMeterBalance({balanceRef: {...reading, ledgerCost: -1}, config, days})?.spentSince, null);
  assert.equal(costMeterBalance({balanceRef: reading, config: {exchangeRate: -2}, days})?.spentSince, null);
  assert.equal(costMeterBalance({balanceRef: reading, config, days: {
    [day]: {cost: 2, byProviderModel: {'deepseek:chat': {cost: 'broken'}}},
  }})?.spentSince, null);
});

test('a manual reading only accepts a nonnegative number and a short currency code', () => {
  assert.deepEqual(manualDeepSeekBalance({total: 0}),
    {total: 0, currency: 'CNY', spentSince: null, observedAt: null});
  assert.deepEqual(manualDeepSeekBalance({balance: 12.5, currency: 'usd', label: 'ignore me'}),
    {total: 12.5, currency: 'USD', spentSince: null, observedAt: null});
  for (const value of [null, '12', {total: -1}, {balance: '12'}, {currency: 'constructor', total: 10}]) {
    assert.equal(manualDeepSeekBalance(value), null);
  }
});

test('fresh daily external costs are included once alongside the meter’s own official costs', () => {
  const now = new Date(2026, 9, 29, 13).getTime();
  const ref = {...reading, at: now - 60000, ledgerCost: 1.2};
  const ledger = {balanceRef: ref, config: {exchangeRate: 7}, days: {[day]: {cost: 0.5}}};
  const fetchedAt = new Date(now).toISOString();
  const row = {input: 1, output: 1, cached: 0, calls: 1, costUsd: 1.2};
  const source = {source: 'desktop', days: {[day]: row, '2026-10-28': {...row, costUsd: 900}}};
  const external = {fetchedAt, ...source};
  assert.ok(Math.abs(costMeterBalance(ledger, external, now)!.spentSince! - 3.5) < 1e-9);
  const sources = [source, {source: 'cli', days: {[day]: {...row, costUsd: 0.5}}}];
  assert.ok(Math.abs(costMeterBalance(ledger, {fetchedAt, sources}, now)!.spentSince! - 7) < 1e-9);
  assert.ok(Math.abs(costMeterBalance({...ledger, days: {}}, {fetchedAt, sources}, now)!.spentSince! - 3.5) < 1e-9);
});

test('invalid, stale or unpriced external snapshots do not produce a partial balance estimate', () => {
  const now = new Date(2026, 9, 29, 13).getTime();
  const ledger = {balanceRef: {...reading, at: now - 60000}, config: {exchangeRate: 7}, days: {[day]: {cost: 1}}};
  const fetchedAt = new Date(now).toISOString();
  const source = {source: 'cli', days: {[day]: {input: 3, output: 2, calls: 1, cached: 0, costUsd: 1}}};
  for (const snapshot of [null, {}, {fetchedAt, sources: [source, source]}, {fetchedAt, source: 'cli', records: []},
    {...source, fetchedAt: new Date(now - 86400001).toISOString()},
    {...source, fetchedAt: new Date(now + 300001).toISOString()},
    {...source, fetchedAt, days: {[day]: {...source.days[day], costUsd: -1}}},
    {...source, fetchedAt, days: {[day]: {costUsd: 99}}},
  ]) {
    const result = costMeterBalance(ledger, snapshot, now)!;
    assert.equal(result.total, reading.total);
    assert.equal(result.spentSince, null);
  }
});
