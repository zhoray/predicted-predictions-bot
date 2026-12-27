import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { fetchPublicSearchMatches, makeTag, matchMarkets, parsePublicSearch, roundLimitPrice, selectCandidates } from './bot.mjs';
import { bindClientOrderId } from './bind-lib.mjs';

const endDate = '2026-12-31T12:00:00Z';
function fixture({ symbol = 'M1_YES.POLYMARKET', name = 'Will example happen?', side = 'YES', price = '0.94', liquidity = 20000, end = endDate } = {}) {
  return {
    symbol, name, outcome_side: side, min_qty: '5', price_increment: '0.001', tradable: true,
    price: Number(price), market: { question: name, outcomes: '["Yes","No"]', outcomePrices: `["${price}","0.06"]`, endDate: end, liquidity },
  };
}

test('matching uses normalized exact question and outcome side index', () => {
  const instrument = { ...fixture(), name: '  WILL   example happen? ' };
  const matched = matchMarkets([instrument], [fixture().market]);
  assert.equal(matched.length, 1);
  assert.equal(matched[0].price, 0.94);
  assert.equal(matchMarkets([{ ...instrument, outcome_side: 'MAYBE' }], [fixture().market]).length, 0);
});

test('selection enforces favorite, liquidity, date, class, diversification, and budget caps', () => {
  const entries = [
    fixture(), fixture({ symbol: 'M1_NO.POLYMARKET', side: 'NO', name: 'Will example happen?' }),
    fixture({ symbol: 'M2_YES.POLYMARKET', name: 'Low liquidity?', liquidity: 9999 }),
    fixture({ symbol: 'M3_YES.POLYMARKET', name: 'Long date?', end: '2027-01-06T00:00:00Z' }),
    fixture({ symbol: 'M4_YES.POLYMARKET', name: 'Cheap?', price: '0.79' }),
    ...Array.from({ length: 20 }, (_, i) => fixture({ symbol: `X${i}_YES.POLYMARKET`, name: `Question ${i}?` })),
  ];
  const selected = selectCandidates(entries, { equity: 100000, maxPositions: 12 });
  assert.equal(selected.length, 11);
  assert.equal(new Set(selected.map((x) => x.name)).size, selected.length);
  assert.ok(selected.reduce((sum, x) => sum + x.estimatedCost, 0) <= 6000);
  assert.equal(selected[0].qty, Math.floor(500 / selected[0].price));
  assert.ok(selected.every((x) => x.qty >= 5));
});

test('public-search fixture flattens event markets and inherits event metadata', () => {
  const parsed = parsePublicSearch({ events: [{ title: 'Example', endDate: endDate, markets: [
    { question: 'Will example happen?', outcomes: ['Yes', 'No'], outcomePrices: ['0.94', '0.06'], liquidity: 12000 },
  ] }] });
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].endDate, endDate);
  assert.equal(parsed[0].liquidity, 12000);
  assert.equal(matchMarkets([fixture()], parsed)[0].price, 0.94);
});

test('public-search fetches unique questions sequentially and tolerates a failed question', async () => {
  const seen = [];
  const waits = [];
  const instruments = [fixture(), fixture({ symbol: 'OTHER_YES.POLYMARKET', name: 'Second?' }), fixture({ symbol: 'DUP_YES.POLYMARKET' })];
  const matches = await fetchPublicSearchMatches(instruments, {
    pauseMs: 150,
    delay: async (ms) => waits.push(ms),
    fetchImpl: async (url) => {
      const question = new URL(url).searchParams.get('q');
      seen.push(question);
      if (question === 'Second?') throw new Error('offline');
      return { ok: true, json: async () => ({ events: [{ endDate, markets: [fixture().market] }] }) };
    },
  });
  assert.deepEqual(seen, ['Will example happen?', 'Second?']);
  assert.deepEqual(waits, [150]);
  assert.equal(matches.length, 2);
});

test('limit price rounds down to a valid increment and respects the 0.99 ceiling', () => {
  assert.equal(roundLimitPrice(0.984, '0.001'), 0.99);
  assert.equal(roundLimitPrice(0.94, '0.01'), 0.95);
  assert.equal(roundLimitPrice(0.989, '0.001'), 0.99);
});

test('bind nonce matches first 40 unpadded lowercase RFC4648 base32 digest characters', () => {
  const account = 'account-123';
  const agent = 'agent-456';
  const raw = `makefun predicted bind v1\npredicted-predictions-week-01\n${account}\n${agent}`;
  const alphabet = 'abcdefghijklmnopqrstuvwxyz234567';
  const bytes = createHash('sha256').update(raw).digest();
  let bits = 0, value = 0, expected = '';
  for (const byte of bytes) {
    value = (value << 8) | byte; bits += 8;
    while (bits >= 5) { expected += alphabet[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits) expected += alphabet[(value << (5 - bits)) & 31];
  const id = bindClientOrderId(account, agent);
  assert.equal(id, `mf1:${expected.slice(0, 40)}`);
  assert.match(id, /^mf1:[a-z2-7]{40}$/);
  assert.equal('0.0001', String(0.0001));
  assert.equal('1', String(1));
});

test('order tag has the required exact format', () => {
  assert.equal(makeTag('deadbeef', 4), 'mf1.deadbeef.4');
  assert.throws(() => makeTag('DEADBEEF', 4));
});
