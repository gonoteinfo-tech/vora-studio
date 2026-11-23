import { createHmac } from 'node:crypto';

export interface MetaDestinationSecret {
  accessToken?: string;
  requiresAppSecret?: boolean;
}

export function metaAppSecretProof(accessToken: string, appSecret: string) {
  return createHmac('sha256', appSecret).update(accessToken).digest('hex');
}

export function metaErrorDetails(body: unknown) {
  const error = (body as {error?: {code?: unknown; error_subcode?: unknown; message?: unknown}} | null)?.error;
  const code = typeof error?.code === 'number' && Number.isSafeInteger(error.code) ? error.code : undefined;
  const subcode = typeof error?.error_subcode === 'number' && Number.isSafeInteger(error.error_subcode) ? error.error_subcode : undefined;
  const proofRequired = code === 100 && typeof error?.message === 'string' &&
    /\brequires? (?:an? |the )?appsecret_proof (?:argument|parameter)\b/i.test(error.message);
  return { code, subcode, proofRequired };
}
