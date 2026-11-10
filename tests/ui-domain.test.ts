import test from 'node:test';
import assert from 'node:assert/strict';
import { localDateTimeToISO, localInput, allowedActions, filterVideos } from '../apps/web/src/helpers.ts';
test('scheduling respects the workspace timezone, regardless of the browser timezone', () => {
  assert.equal(localDateTimeToISO('2026-11-10T09:30', 'America/Sao_Paulo'), '2026-11-10T12:30:00.000Z');
  assert.equal(localInput('2026-11-10T12:30:00.000Z', 'America/Sao_Paulo'), '2026-11-10T09:30');
});
test('ambiguous or completed publications do not offer one-click republishing', () => {
  assert.deepEqual(allowedActions('unknown'), ['verify']);
  assert.equal(allowedActions('published').includes('publish'), false);
  assert.equal(allowedActions('review').includes('publish'), true);
});
test('library search includes source, title and description and combines platform filters', () => {
  const list: any[] = [{ title: 'Cidade', author: 'goias', caption: 'Obras', platform: 'instagram', stage: 'review' }, { title: 'Cidade', author: 'outro', caption: 'Natureza', platform: 'youtube', stage: 'published' }];
  assert.equal(filterVideos(list, 'obras', 'review', 'instagram').length, 1);
  assert.equal(filterVideos(list, '', 'all', 'youtube').length, 1);
});
