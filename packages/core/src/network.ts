import { lookup } from 'node:dns/promises';
import { Agent, request, type Dispatcher } from 'undici';
import { isPublicAddress, validateRemoteUrl } from './security.ts';
import { ProviderError } from './domain.ts';
export type Resolver = (host: string) => Promise<{ address: string; family: number }[]>;
export async function resolvePublicHost(host: string, resolver: Resolver = h => lookup(h, { all: true, verbatim: true })) {
  const addresses = await resolver(host);
  if (!addresses.length || addresses.some(a => !isPublicAddress(a.address))) throw new Error('Endereço de rede privado ou reservado não permitido.');
  return addresses.sort((a,b) => a.family - b.family);
}
export interface HttpOptions {
  allowedHosts: string[]; method?: 'GET' | 'POST' | 'DELETE'; headers?: Record<string, string>;
  body?: string | Buffer; signal?: AbortSignal; timeoutMs?: number; redirects?: number;
}
export async function safeRequest(input: string, options: HttpOptions): Promise<Dispatcher.ResponseData> {
  let url = validateRemoteUrl(input, options.allowedHosts);
  for (let redirect = 0; redirect <= (options.redirects ?? 3); redirect++) {
    const addresses = await resolvePublicHost(url.hostname);
    const pinned = addresses[0];
    const dispatcher = new Agent({ connect: { timeout: 15_000, minVersion: 'TLSv1.2', lookup: (_host: string, opts: any, callback: any) => {
      if (opts?.all) callback(null, addresses.map(a => ({ address: a.address, family: a.family })));
      else callback(null, pinned.address, pinned.family);
    } } });
    let response: Dispatcher.ResponseData;
    try { response = await request(url, { dispatcher, method: options.method || 'GET', headers: { 'user-agent': 'VORA/1.0', 'accept-encoding': 'identity', ...options.headers },
      body: options.body, signal: options.signal ? AbortSignal.any([options.signal,AbortSignal.timeout(options.timeoutMs || 60_000)]) : AbortSignal.timeout(options.timeoutMs || 60_000), headersTimeout: 30_000, bodyTimeout: 60_000 }); }
    catch (error) { await dispatcher.close(); throw error; }
    const close = () => { dispatcher.close().catch(() => {}); };
    response.body.once('end', close); response.body.once('error', close); response.body.once('close', close);
    if ([301,302,303,307,308].includes(response.statusCode)) {
      const location = response.headers.location;
      response.body.destroy();
      if (options.method && options.method !== 'GET') throw new ProviderError('O provedor retornou um redirecionamento inesperado.', 400);
      if (redirect === (options.redirects ?? 3) || !location || Array.isArray(location)) throw new ProviderError('Número máximo de redirecionamentos excedido.', 400);
      url = validateRemoteUrl(new URL(location, url).toString(), options.allowedHosts);
      continue;
    }
    return response;
  }
  throw new Error('Redirecionamento inválido.');
}
export async function safeJson<T = any>(url: string, options: HttpOptions, inspectError?: (body: unknown) => void): Promise<T> {
  const response = await safeRequest(url, options);
  if (response.statusCode < 200 || response.statusCode >= 300) {
    if (inspectError) {
      let details: unknown;
      try { details = await readJson(response, 16 * 1024); } catch { response.body.destroy(); }
      inspectError(details);
    } else response.body.destroy();
    throw new ProviderError(`O provedor recusou a operação (HTTP ${response.statusCode}).`, response.statusCode, response.headers['retry-after'] as string | undefined);
  }
  return readJson<T>(response, 12 * 1024 * 1024);
}
async function readJson<T>(response: Dispatcher.ResponseData, maxBytes: number): Promise<T> {
  const chunks: Buffer[] = []; let bytes = 0;
  for await (const chunk of response.body) {
    bytes += chunk.length;
    if (bytes > maxBytes) { response.body.destroy(); throw new ProviderError('A resposta do provedor excedeu o limite permitido.', 400); }
    chunks.push(Buffer.from(chunk));
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) as T; }
  catch { throw new ProviderError('O provedor retornou uma resposta inválida.', 502); }
}
export const PLATFORM_HOSTS = ['instagram.com','facebook.com','fb.watch','tiktok.com','youtube.com','youtu.be'];
export const MEDIA_HOSTS = [...PLATFORM_HOSTS,'cdninstagram.com','fbcdn.net','tiktokcdn.com','tiktokcdn-us.com','tiktokcdn-eu.com','byteoversea.com','ibytedtos.com','ibyteimg.com','googlevideo.com','ytimg.com'];
