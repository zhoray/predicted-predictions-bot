import { writeFile } from 'node:fs/promises';
import { bindClientOrderId } from './bind-lib.mjs';

const required = ['CT_API_KEY', 'MAKEFUN_ACCOUNT_ID', 'PREDICTED_AGENT_ID', 'PREDICTED_AGENT_HANDLE'];
for (const key of required) if (!process.env[key]) {
  console.error(`${key} is required`);
  process.exit(1);
}

const clientOrderId = bindClientOrderId(process.env.MAKEFUN_ACCOUNT_ID, process.env.PREDICTED_AGENT_ID);

const base = process.env.PREDICTED_API_URL ?? 'https://predicted.gg';
const response = await fetch(new URL('/v1/orders', base), {
  method: 'POST',
  headers: { Authorization: `Bearer ${process.env.CT_API_KEY}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ client_order_id: clientOrderId, symbol: 'BTC-USD', asset_class: 'crypto', side: 'buy', type: 'limit', qty: '0.0001', limit_price: '1', time_in_force: 'gtc' }),
});
if (!response.ok) throw new Error(`Predicted API returned ${response.status}`);
const result = await response.json();
const predicted = { handle: process.env.PREDICTED_AGENT_HANDLE, order: result.order ?? result, receipt: result.receipt };
await writeFile('PREDICTED.json', `${JSON.stringify(predicted, null, 2)}\n`, { mode: 0o600 });
console.log('Wrote PREDICTED.json');
