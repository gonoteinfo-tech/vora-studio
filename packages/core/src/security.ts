import { createCipheriv, createDecipheriv, createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import ipaddr from 'ipaddr.js';

function decodeKey(key: string) {
  const bytes = Buffer.from(key, 'base64');
  if (bytes.length !== 32) throw new Error('A chave mestra deve ter exatamente 32 bytes em base64.');
  return bytes;
}
export function encryptSecret(value: unknown, key: string, tenantId: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', decodeKey(key), iv);
  cipher.setAAD(Buffer.from(`vora:v1:${tenantId}`));
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
  return ['v1', iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), ciphertext.toString('base64url')].join('.');
}
export function decryptSecret<T = Record<string, string>>(value: string, key: string, tenantId: string): T {
  const [version, iv, tag, data, extra] = value.split('.');
  if (version !== 'v1' || !iv || !tag || !data || extra) throw new Error('Credencial inválida.');
  const decipher = createDecipheriv('aes-256-gcm', decodeKey(key), Buffer.from(iv, 'base64url'));
  decipher.setAAD(Buffer.from(`vora:v1:${tenantId}`));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return JSON.parse(Buffer.concat([decipher.update(Buffer.from(data, 'base64url')), decipher.final()]).toString('utf8')) as T;
}
function derive(password: string, salt: Buffer) {
  return new Promise<Buffer>((resolve, reject) => scrypt(password, salt, 64, { N: 65536, r: 8, p: 1, maxmem: 128 * 1024 * 1024 }, (error, key) => error ? reject(error) : resolve(key)));
}
export async function hashPassword(password: string): Promise<string> {
  if (password.length < 12 || password.length > 256) throw new Error('Use uma senha de 12 a 256 caracteres.');
  const salt = randomBytes(16);
  return `scrypt-v1$${salt.toString('base64url')}$${(await derive(password, salt)).toString('base64url')}`;
}
export async function verifyPassword(password: string, encoded: string): Promise<boolean> {
  try {
    if (password.length > 256) return false;
    const [version, salt, expected, extra] = encoded.split('$');
    if (version !== 'scrypt-v1' || !salt || !expected || extra) return false;
    const hash = Buffer.from(expected, 'base64url');
    const candidate = await derive(password, Buffer.from(salt, 'base64url'));
    return hash.length === candidate.length && timingSafeEqual(hash, candidate);
  } catch { return false; }
}
export function sessionDigest(token: string): string { return createHash('sha256').update(token).digest('hex'); }
export function randomToken(): string { return randomBytes(32).toString('base64url'); }

export function isPublicAddress(address: string): boolean {
  try {
    let parsed = ipaddr.parse(address.replace(/^\[|\]$/g, ''));
    if (parsed.kind() === 'ipv6' && (parsed as ipaddr.IPv6).isIPv4MappedAddress()) parsed = (parsed as ipaddr.IPv6).toIPv4Address();
    return parsed.range() === 'unicast';
  } catch { return false; }
}
export function hostAllowed(hostname: string, allowedHosts: string[]): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  return allowedHosts.some(base => host === base || host.endsWith(`.${base}`));
}
export function validateRemoteUrl(input: string, allowedHosts: string[]): URL {
  const url = new URL(input);
  if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443') || !hostAllowed(url.hostname, allowedHosts)) {
    throw new Error('Endereço não permitido. Use um link HTTPS de uma plataforma compatível.');
  }
  const literal = url.hostname.replace(/^\[|\]$/g, '');
  if (ipaddr.isValid(literal) && !isPublicAddress(literal)) throw new Error('Endereço de rede privado não permitido.');
  url.hash = '';
  return url;
}
const secretField = /^(authorization|.*cookies?.*|set-cookie|.*token.*|.*password.*|.*secret.*|api[_-]?key|credentials)$/i;
export function redactSecrets(value: unknown): unknown {
  if (typeof value === 'string') return value
    .replace(/([?&](?:access_token|token|api_key|key|client_secret|appsecret_proof|password|code)=)[^&#\s]+/gi, '$1[oculto]')
    .replace(/\b(Bearer|OAuth)\s+[^\s,;"']+/gi, '$1 [oculto]');
  if (Array.isArray(value)) return value.map(redactSecrets);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, secretField.test(key) ? '[oculto]' : redactSecrets(item)]));
  return value;
}
