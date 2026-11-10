import test from 'node:test';
import assert from 'node:assert/strict';
import { encryptSecret, decryptSecret, hashPassword, verifyPassword, isPublicAddress, validateRemoteUrl, redactSecrets, sessionDigest } from '../packages/core/src/security.ts';

const key = Buffer.alloc(32, 7).toString('base64');
test('encrypted credentials are tenant-bound and authenticated', () => {
  const value = encryptSecret({ token: 'private-token' }, key, 'tenant-a');
  assert.equal(value.includes('private-token'), false);
  assert.deepEqual(decryptSecret(value, key, 'tenant-a'), { token: 'private-token' });
  assert.throws(() => decryptSecret(value, key, 'tenant-b'));
  assert.throws(() => decryptSecret(value.slice(0, -4) + 'aaaa', key, 'tenant-a'));
});
test('password hash uses a salt and verifies without accepting wrong passwords', async () => {
  const a = await hashPassword('a-long-passphrase-123!');
  const b = await hashPassword('a-long-passphrase-123!');
  assert.notEqual(a, b);
  assert.equal(await verifyPassword('a-long-passphrase-123!', a), true);
  assert.equal(await verifyPassword('wrong-passphrase', a), false);
  assert.equal(await verifyPassword('x', 'malformed'), false);
});
test('SSRF: deny local, private, multicast, reserved and mapped IPv6 addresses', () => {
  for (const ip of ['127.0.0.1', '10.0.0.1', '172.16.0.2', '192.168.1.1', '169.254.169.254', '0.0.0.0', '100.64.0.1', '224.0.0.1', '::1', '::', 'fe80::1', 'fc00::1', '::ffff:127.0.0.1', '::ffff:192.168.0.1', '2001:db8::1']) {
    assert.equal(isPublicAddress(ip), false, ip);
  }
  assert.equal(isPublicAddress('8.8.8.8'), true);
  assert.equal(isPublicAddress('2606:4700:4700::1111'), true);
});
test('remote URLs require HTTPS, allowed hosts, no credentials and no custom port', () => {
  assert.equal(validateRemoteUrl('https://www.instagram.com/reel/abc/', ['instagram.com']).hostname, 'www.instagram.com');
  for (const url of ['http://instagram.com/x', 'https://instagram.com.evil.com/x', 'https://evilinstagram.com/x', 'https://user:pass@instagram.com/x', 'https://instagram.com:8443/x', 'file:///etc/passwd', 'https://127.0.0.1/x']) {
    assert.throws(() => validateRemoteUrl(url, ['instagram.com']), url);
  }
});
test('redaction removes structured secrets and token-like query values', () => {
  const redacted = redactSecrets({ access_token: 'abc', nested: { Authorization: 'Bearer xyz', password: 'pw' }, url: 'https://x.test?a=1&access_token=secret&client_secret=more' });
  const rendered = JSON.stringify(redacted);
  assert.equal(rendered.includes('secret'), true); // field names remain useful
  assert.equal(rendered.includes('=secret'), false);
  assert.equal(rendered.includes('Bearer xyz'), false);
  assert.equal(sessionDigest('token').length, 64);
});
