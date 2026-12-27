import { createHash } from 'node:crypto';

export function bindClientOrderId(accountId, agentId) {
  const raw = `makefun predicted bind v1\npredicted-predictions-week-01\n${accountId}\n${agentId}`;
  const alphabet = 'abcdefghijklmnopqrstuvwxyz234567';
  const bytes = createHash('sha256').update(raw).digest();
  let bits = 0, value = 0, encoded = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      encoded += alphabet[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits) encoded += alphabet[(value << (5 - bits)) & 31];
  return `mf1:${encoded.slice(0, 40)}`;
}
