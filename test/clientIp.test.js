// Rate limits use the visitor's real address. Behind Cloudflare every request comes from the same internal address.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clientIp, rateLimitKey } from '../server/lib/clientIp.js';

const req = (ip, headers = {}) => ({ ip, get: (h) => headers[h.toLowerCase()] });

test('without CLIENT_IP_HEADER the header is ignored (a visitor cannot choose their own address)', () => {
  assert.equal(clientIp(req('10.0.0.1', { 'cf-connecting-ip': '1.2.3.4' }), { clientIpHeader: '' }), '10.0.0.1');
});
test('with CLIENT_IP_HEADER the header gives the address; two visitors get two keys', () => {
  const cfg = { clientIpHeader: 'cf-connecting-ip' };
  assert.equal(clientIp(req('10.0.0.1', { 'cf-connecting-ip': '1.2.3.4' }), cfg), '1.2.3.4');
  assert.notEqual(rateLimitKey(cfg)(req('10.0.0.1', { 'cf-connecting-ip': '1.2.3.4' })), rateLimitKey(cfg)(req('10.0.0.1', { 'cf-connecting-ip': '5.6.7.8' })));
});
test('a missing header falls back to req.ip; IPv6 addresses in one /56 share a key', () => {
  const cfg = { clientIpHeader: 'cf-connecting-ip' };
  assert.equal(clientIp(req('10.0.0.9'), cfg), '10.0.0.9');
  const k = rateLimitKey(cfg);
  assert.equal(k(req('x', { 'cf-connecting-ip': '2001:db8:0:1::1' })), k(req('x', { 'cf-connecting-ip': '2001:db8:0:2::2' })));
});
