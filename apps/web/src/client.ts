import type { Studio } from './seed.ts';
export const DEMO = import.meta.env?.VITE_DEMO_MODE === 'true';
let csrf = '';
export class ApiError extends Error { constructor(message: string, public status: number) { super(message); } }
export async function api<T = any>(url: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  if (options.body && !(options.body instanceof FormData)) headers.set('Content-Type', 'application/json');
  if (options.method && !['GET','HEAD'].includes(options.method)) headers.set('X-CSRF-Token', csrf);
  const response = await fetch(`/api${url}`, { ...options, headers, credentials: 'same-origin' });
  const data = await response.json().catch(() => ({ error: 'O servidor retornou uma resposta inesperada.' }));
  if (!response.ok) throw new ApiError(data.error || 'Não foi possível concluir a operação.', response.status);
  if (data.csrfToken) csrf = data.csrfToken;
  return data as T;
}
export async function loadStudio(): Promise<Studio> {
  const [videos,sources,settings,overview,events,jobs] = await Promise.all([api('/videos'),api('/sources'),api('/settings'),api('/overview'),api('/events'),api('/jobs')]);
  return { videos: videos.videos, sources: sources.sources, settings: settings.settings, accounts: settings.accounts, integrations: settings.integrations, ...overview, events: events.events, jobs: jobs.jobs };
}
