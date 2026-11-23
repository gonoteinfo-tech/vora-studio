import type { FastifyBaseLogger } from 'fastify';
import type { Config } from '../../../packages/core/src/config.ts';
import { ProviderError } from '../../../packages/core/src/domain.ts';
import { metaAppSecretProof, metaErrorDetails, type MetaDestinationSecret } from '../../../packages/core/src/meta-security.ts';
import { safeJson } from '../../../packages/core/src/network.ts';

export async function validateMetaDestination(
  {network, remoteId, accessToken}: {network: 'instagram' | 'facebook'; remoteId: string; accessToken: string},
  config: Config,
  log: FastifyBaseLogger,
  http = safeJson,
): Promise<MetaDestinationSecret> {
  const endpoint = `https://graph.facebook.com/${config.META_API_VERSION}/${remoteId}`;
  const query = new URLSearchParams({fields: 'id'});
  const options = {
    allowedHosts: ['graph.facebook.com'],
    headers: {Authorization: `Bearer ${accessToken}`},
    redirects: 0,
    timeoutMs: 15_000,
  };
  let details = metaErrorDetails(undefined);
  async function readAccount() {
    details = metaErrorDetails(undefined);
    const account = await http<{id?: string}>(`${endpoint}?${query}`, options, body => { details = metaErrorDetails(body); });
    if (account?.id !== remoteId) throw new ProviderError('A Meta não confirmou o ID informado.', 400);
  }

  try {
    try {
      await readAccount();
      return {accessToken};
    } catch (error) {
      if (!(error instanceof ProviderError) || error.status !== 400 || !details.proofRequired || !config.META_APP_SECRET) throw error;
    }
    query.set('appsecret_proof', metaAppSecretProof(accessToken, config.META_APP_SECRET));
    await readAccount();
    return {accessToken, requiresAppSecret: true};
  } catch (error) {
    const status = error instanceof ProviderError ? error.status : 503;
    const {code, subcode, proofRequired} = details;
    log.warn({step: 'manual-meta', network, status, metaCode: code, metaSubcode: subcode}, 'Falha ao validar destino da Meta.');
    if (status === 429 || status >= 500) {
      throw new ProviderError('Não foi possível validar o destino na Meta agora. Tente novamente em instantes.', status, error instanceof ProviderError ? error.retryAfter : undefined);
    }
    if (proofRequired && !config.META_APP_SECRET) {
      throw new ProviderError('A Meta exige a assinatura do aplicativo. Configure META_APP_SECRET no servidor com a chave secreta do app que gerou o token.', 400);
    }
    const tokenHelp = 'Use o token de acesso da Página vinculada, gerado no Explorador da Graph API.';
    let message: string;
    if (code === 102 || code === 190 || status === 401) {
      message = `A Meta rejeitou o token de acesso. ${tokenHelp}`;
    } else if (code === 10 || (code !== undefined && code >= 200 && code <= 299) || status === 403) {
      message = 'A Meta negou acesso ao destino. Confira se o aplicativo e o token têm permissão para a Página selecionada.';
    } else {
      const idField = network === 'instagram' ? 'instagram_business_account.id' : 'id da Página';
      message = `A Meta não confirmou o destino. Use o ${idField} retornado pela consulta /me/accounts e o access_token da mesma Página.`;
      if (query.has('appsecret_proof')) message += ' Confira se META_APP_SECRET pertence ao app que gerou esse token.';
    }
    const diagnostic = code === undefined ? `HTTP ${status}` : `Meta ${code}${subcode === undefined ? '' : `/${subcode}`}`;
    throw new ProviderError(`${message} (${diagnostic})`, status);
  }
}
