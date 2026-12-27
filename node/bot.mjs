import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

export const RACE_END = Date.parse('2027-01-02T23:47:00Z');
export const RACE_START = Date.parse('2026-12-26T23:47:00Z');

export function normalizeQuestion(value) {
  return String(value ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
}

function parseList(value) {
  if (Array.isArray(value)) return value;
  if (typeof value === 'string') {
    try { const parsed = JSON.parse(value); return Array.isArray(parsed) ? parsed : []; }
    catch { return []; }
  }
  return [];
}

export function matchMarkets(instruments, markets) {
  const byQuestion = new Map();
  for (const market of markets) {
    const key = normalizeQuestion(market.question);
    if (key && !byQuestion.has(key)) byQuestion.set(key, market);
  }
  const matches = [];
  for (const instrument of instruments) {
    const market = byQuestion.get(normalizeQuestion(instrument.name));
    if (!market || instrument.asset_class && instrument.asset_class !== 'prediction') continue;
    const outcomes = parseList(market.outcomes);
    const prices = parseList(market.outcomePrices);
    const side = String(instrument.outcome_side ?? '').toUpperCase();
    if (!['YES', 'NO'].includes(side)) continue;
    const idx = outcomes.findIndex((outcome) => String(outcome).toLowerCase() === side.toLowerCase());
    if (idx < 0) continue;
    const price = Number(prices[idx]);
    if (!Number.isFinite(price)) continue;
    matches.push({ ...instrument, market, price, side });
  }
  return matches;
}

export function parsePublicSearch(data) {
  const markets = [];
  for (const event of Array.isArray(data?.events) ? data.events : []) {
    for (const market of Array.isArray(event?.markets) ? event.markets : []) {
      markets.push({ ...market, endDate: market.endDate ?? event.endDate, liquidity: market.liquidity ?? event.liquidity });
    }
  }
  return markets;
}

export async function fetchPublicSearchMatches(instruments, { fetchImpl = fetch, delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), pauseMs = 150 } = {}) {
  const unique = new Map();
  for (const instrument of instruments) {
    const q = String(instrument.name ?? '').trim();
    const key = normalizeQuestion(q);
    if (q && key && !unique.has(key)) unique.set(key, q);
  }
  const markets = [];
  let first = true;
  for (const question of unique.values()) {
    if (!first) await delay(pauseMs);
    first = false;
    try {
      const url = new URL('https://gamma-api.polymarket.com/public-search');
      url.searchParams.set('q', question);
      const response = await fetchImpl(url);
      if (!response.ok) continue;
      markets.push(...parsePublicSearch(await response.json()));
    } catch {
      // A failed search for one instrument should not block other questions.
    }
  }
  return matchMarkets(instruments, markets);
}

function inRaceWindow(endDate) {
  const end = Date.parse(endDate);
  return Number.isFinite(end) && end >= RACE_START && end <= RACE_END + 2 * 86400000;
}

export function selectCandidates(matches, { equity, heldSymbols = [], boughtSymbols = [], maxPositions = 12, maxCostFraction = 0.06, targetCostFraction = 0.005 } = {}) {
  const held = new Set(heldSymbols);
  const bought = new Set(boughtSymbols);
  const heldQuestions = new Set();
  const candidates = matches.filter((item) => {
    const symbol = item.symbol;
    const q = normalizeQuestion(item.name);
    if (!symbol || held.has(symbol) || bought.has(symbol) || heldQuestions.has(q)) return false;
    if (!symbol.endsWith('_YES.POLYMARKET') && !symbol.endsWith('_NO.POLYMARKET')) return false;
    if (item.close_only || item.tradable === false || Number(item.liquidity ?? item.market?.liquidity) < 10000) return false;
    if (!inRaceWindow(item.market?.endDate) || item.price < 0.80 || item.price > 0.99) return false;
    const qty = Math.max(5, Math.floor((equity * targetCostFraction) / item.price));
    const increment = item.price_increment ?? '0.001';
    if (qty * roundLimitPrice(item.price, increment) > equity * maxCostFraction) return false;
    heldQuestions.add(q);
    return true;
  }).sort((a, b) => {
    const aEarly = Date.parse(a.market.endDate) <= Date.parse('2027-01-04T23:59:59Z');
    const bEarly = Date.parse(b.market.endDate) <= Date.parse('2027-01-04T23:59:59Z');
    return Number(bEarly) - Number(aEarly) || b.price - a.price || a.symbol.localeCompare(b.symbol);
  });

  const budget = equity * maxCostFraction;
  const result = [];
  let cost = 0;
  const questions = new Set();
  for (const item of candidates) {
    if (result.length + held.size >= maxPositions) break;
    const question = normalizeQuestion(item.name);
    if (questions.has(question)) continue;
    const qty = Math.max(5, Math.floor((equity * targetCostFraction) / item.price));
    const itemCost = qty * roundLimitPrice(item.price, item.price_increment ?? '0.001');
    if (cost + itemCost > budget) continue;
    result.push({ ...item, qty, estimatedCost: itemCost });
    cost += itemCost;
    questions.add(question);
  }
  return result;
}

export function roundLimitPrice(price, increment) {
  const step = Number(increment);
  if (!(step > 0) || !Number.isFinite(step)) throw new Error('Invalid price increment');
  const target = Math.min(0.99, Number(price) + 0.01);
  const ticks = Math.floor((target + Number.EPSILON) / step);
  const decimals = Math.max(0, (String(increment).split('.')[1] ?? '').length);
  return Math.min(0.99, Number((ticks * step).toFixed(decimals)));
}

export function makeTag(commit8, n) {
  if (!/^[0-9a-f]{8}$/.test(commit8)) throw new Error('RACE_COMMIT8 must be 8 lowercase hex characters');
  if (!Number.isSafeInteger(n) || n < 1) throw new Error('Order counter must be a positive integer');
  return `mf1.${commit8}.${n}`;
}

async function request(base, key, path, options = {}) {
  const response = await fetch(new URL(path, base), {
    ...options,
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...(options.headers ?? {}) },
  });
  if (!response.ok) {
    const error = new Error(`Predicted API ${response.status} for ${path}`);
    error.status = response.status;
    throw error;
  }
  return response.json();
}

function items(response) { return Array.isArray(response) ? response : response?.items ?? []; }

function parseEquity(account) {
  for (const key of ['equity', 'equity_usd', 'cash', 'buying_power']) {
    const value = Number(account?.[key]);
    if (Number.isFinite(value) && value > 0) return value;
  }
  throw new Error('Account response has no usable equity or cash value');
}

async function tick() {
  const apiKey = process.env.CT_API_KEY;
  const commit8 = process.env.RACE_COMMIT8;
  if (!apiKey) throw new Error('CT_API_KEY is required');
  if (!/^[0-9a-f]{8}$/.test(commit8 ?? '')) throw new Error('RACE_COMMIT8 must be 8 lowercase hex characters');
  const base = process.env.PREDICTED_API_URL ?? 'https://predicted.gg';
  const statePath = resolve(process.env.BOT_STATE ?? './bot-state.json');
  let state = { n: 0, peakEquity: 0, boughtSymbols: [] };
  try { state = { ...state, ...JSON.parse(await readFile(statePath, 'utf8')) }; }
  catch (error) { if (error.code !== 'ENOENT') throw new Error(`Cannot read bot state: ${error.message}`); }
  if (!Number.isSafeInteger(state.n) || state.n < 0) throw new Error('Invalid state counter');
  if (!Array.isArray(state.boughtSymbols)) state.boughtSymbols = [];

  try {
    const [account, positionsResponse, instrumentResponse] = await Promise.all([
      request(base, apiKey, '/v1/account'), request(base, apiKey, '/v1/positions'),
      request(base, apiKey, '/v1/instruments?asset_class=prediction&resolution_status=open'),
    ]);
    const equity = parseEquity(account);
    state.peakEquity = Math.max(Number(state.peakEquity) || 0, equity);
    const persistState = () => writeFile(statePath, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
    const positions = items(positionsResponse);
    const heldSymbols = positions.filter((p) => Number(p.qty) > 0).map((p) => p.symbol);
    const prices = await fetchPublicSearchMatches(items(instrumentResponse));
    const bySymbol = new Map(prices.map((x) => [x.symbol, x]));
    const output = [];

    for (const position of positions) {
      const qty = Number(position.qty);
      const match = bySymbol.get(position.symbol);
        if (!(qty > 0) || !match || match.price >= 0.70) continue;
      const n = state.n + 1;
      const order = { client_order_id: makeTag(commit8, n), symbol: position.symbol, asset_class: 'prediction', side: 'sell', type: 'market', qty: String(position.qty), time_in_force: 'gtc' };
      const result = await request(base, apiKey, '/v1/orders', { method: 'POST', body: JSON.stringify(order) });
      state.n = n;
      await persistState();
      output.push({ event: 'close', order: result.order ?? result });
    }

    const drawdown = state.peakEquity > 0 ? (state.peakEquity - equity) / state.peakEquity : 0;
    if (drawdown <= 0.03) {
      const candidates = selectCandidates(prices, { equity, heldSymbols, boughtSymbols: state.boughtSymbols });
      for (const candidate of candidates) {
        const qty = String(candidate.qty);
        const limit = roundLimitPrice(candidate.price, candidate.price_increment);
        if (!(limit > 0 && limit < 1) || candidate.qty * limit > equity * 0.06) continue;
        const n = state.n + 1;
        const order = { client_order_id: makeTag(commit8, n), symbol: candidate.symbol, asset_class: 'prediction', side: 'buy', type: 'limit', qty, limit_price: String(limit), time_in_force: 'gtc' };
        const result = await request(base, apiKey, '/v1/orders', { method: 'POST', body: JSON.stringify(order) });
        state.n = n;
        state.boughtSymbols.push(candidate.symbol);
        await persistState();
        output.push({ event: 'open', order: result.order ?? result });
      }
    }
    await persistState();
    for (const item of output) console.log(JSON.stringify(item));
    if (!output.length) console.log(JSON.stringify({ event: 'tick', equity, drawdown, candidates: 0 }));
  } catch (error) {
    console.log(JSON.stringify({ event: 'transient_error', message: error.message }));
    // API/network errors are transient for the cron runner.
  }
}

if (process.argv[1] && resolve(process.argv[1]) === new URL(import.meta.url).pathname) {
  tick().catch((error) => { console.error(error.message); process.exitCode = 1; });
}
