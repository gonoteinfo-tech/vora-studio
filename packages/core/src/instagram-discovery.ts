import {createHmac} from 'node:crypto';
import {parseVideoUrl, ProviderError} from './domain.ts';
import {MEDIA_HOSTS, safeJson, type HttpOptions} from './network.ts';
import {validateRemoteUrl} from './security.ts';

export interface InstagramDiscoveryConnection {
  accessToken: string;
  accounts: {id: string; username: string}[];
}

interface Reel {
  url: string;
  video_url: string;
  caption: string;
  username: string;
  timestamp?: string;
}

interface MediaPage {
  data?: {media_type?: string; media_product_type?: string; permalink?: string; media_url?: string; caption?: string; timestamp?: string}[];
  paging?: {next?: string; cursors?: {after?: string}};
}

export type InstagramGraphClient = <T>(url: string, options: HttpOptions) => Promise<T>;
const mediaFields = 'media_type,media_product_type,permalink,media_url,caption,timestamp';

export async function collectInstagramReels({connection, version, appSecret, handle, count, externalId, signal, http = safeJson}: {
  connection: InstagramDiscoveryConnection;
  version: string;
  appSecret?: string;
  handle: string;
  count: number;
  externalId?: string;
  signal?: AbortSignal;
  http?: InstagramGraphClient;
}): Promise<Reel[]> {
  const username = handle.toLowerCase();
  if (!/^[a-z0-9_.]{1,30}$/.test(username)) throw new ProviderError('O perfil do Instagram é inválido.', 400);
  const ownAccount = connection.accounts.find(account => account.username.toLowerCase() === username);
  const account = ownAccount || connection.accounts[0];
  if (!account || !/^\d{5,30}$/.test(account.id) || !connection.accessToken) {
    throw new ProviderError('Autorize uma conta profissional em Configurações → Conexões → Coleta gratuita.', 401);
  }
  const limit = Math.min(50, Math.max(1, count));
  const endpoint = `https://graph.facebook.com/${version}/${account.id}${ownAccount ? '/media' : ''}`;
  const options: HttpOptions = {allowedHosts: ['graph.facebook.com'], headers: {Authorization: `Bearer ${connection.accessToken}`}, signal, redirects: 0, timeoutMs: 20000};
  const proof = appSecret ? createHmac('sha256', appSecret).update(connection.accessToken).digest('hex') : undefined;
  const reels = new Map<string, Reel>();
  let cursor: string | undefined;
  let withheld = false;

  for (let page = 0; page < 3; page++) {
    const query = new URLSearchParams();
    if (proof) query.set('appsecret_proof', proof);
    if (ownAccount) {
      query.set('fields', mediaFields);
      query.set('limit', '50');
      if (cursor) query.set('after', cursor);
    } else {
      const after = cursor ? `.after(${cursor})` : '';
      query.set('fields', `business_discovery.username(${username}){media.limit(50)${after}{${mediaFields}}}`);
    }

    let response: MediaPage & {business_discovery?: {media?: MediaPage}};
    try {
      response = await http(`${endpoint}?${query}`, options);
    } catch (error) {
      if (error instanceof ProviderError && [400, 401, 403, 404].includes(error.status)) {
        throw new ProviderError('A Meta não liberou a leitura deste perfil. Confira se ele é profissional e reautorize a coleta se a conexão tiver expirado.', error.status);
      }
      throw error;
    }
    const media = ownAccount ? response : response?.business_discovery?.media;
    if (!Array.isArray(media?.data)) throw new ProviderError('A Meta não retornou a lista de mídias do perfil. Confira as permissões da conexão.', 403);
    for (const item of media.data) {
      if (item?.media_type !== 'VIDEO' || typeof item.permalink !== 'string') continue;
      if (item.media_product_type !== 'REELS' && !(item.media_product_type == null && /\/reels?\//.test(item.permalink))) continue;
      let parsed;
      try { parsed = parseVideoUrl(item.permalink); } catch { continue; }
      if (parsed.platform !== 'instagram' || (externalId && parsed.externalId !== externalId)) continue;
      if (!item.media_url) { withheld = true; continue; }
      try { validateRemoteUrl(item.media_url, MEDIA_HOSTS); } catch { continue; }
      reels.set(parsed.externalId, {url: parsed.canonicalUrl, video_url: item.media_url, caption: item.caption || '', username, timestamp: item.timestamp});
      if (reels.size >= limit) return [...reels.values()];
    }
    const nextCursor = media.paging?.cursors?.after;
    if ((ownAccount && !media.paging?.next) || !nextCursor || nextCursor === cursor || !/^[A-Za-z0-9_+=\/-]{1,2048}$/.test(nextCursor)) break;
    cursor = nextCursor;
  }

  if (!reels.size && withheld) throw new ProviderError('A Meta retornou Reels deste perfil sem arquivo disponível para download.', 400);
  return [...reels.values()];
}
