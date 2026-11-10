import test from 'node:test';
import assert from 'node:assert/strict';
import { parseVideoUrl, parseSourceUrl, retryDelay, classifyError, validateCaption, nextVideoStage } from '../packages/core/src/domain.ts';

test('source IDs deduplicate tracking URLs and YouTube URL formats', () => {
  assert.equal(parseVideoUrl('https://www.instagram.com/reel/ABC123/?utm_source=x').externalId, 'ABC123');
  assert.equal(parseVideoUrl('https://youtube.com/shorts/abcdefghijk').externalId, parseVideoUrl('https://youtu.be/abcdefghijk?t=2').externalId);
  assert.equal(parseVideoUrl('https://www.tiktok.com/@canal/video/123456789').platform, 'tiktok');
  assert.throws(() => parseVideoUrl('https://evil.test/reel/abc'));
  assert.throws(() => parseVideoUrl('https://instagram.com/'));
});
test('source URLs reject reel URLs and accept supported public profiles', () => {
  assert.equal(parseSourceUrl('https://instagram.com/canalnoticias/').handle, 'canalnoticias');
  assert.throws(() => parseSourceUrl('https://instagram.com/reel/abc'));
  assert.throws(() => parseSourceUrl('https://youtube.com/watch?v=abc'));
});
test('retries honor Retry-After and exponential delay is bounded', () => {
  assert.ok(retryDelay(2, '120', 0) >= 120_000);
  assert.ok(retryDelay(20, undefined, 0) <= 3_600_000);
  assert.equal(classifyError(401), 'credentials');
  assert.equal(classifyError(429), 'retry');
  assert.equal(classifyError(500), 'retry');
  assert.equal(classifyError(400), 'permanent');
});
test('caption validation removes generic tags and limits output', () => {
  const result = validateCaption({ caption: 'Prefeitura anuncia obra em Goiânia.', hashtags: ['viral', '#Goiânia', 'Goiânia', 'fyp', 'Obras'] });
  assert.equal(result.hashtags.includes('#viral'), false);
  assert.equal(result.hashtags.filter(x => x === '#Goiânia').length, 1);
  assert.ok(result.text.includes('#Obras'));
  assert.throws(() => validateCaption({ caption: 'x'.repeat(2500), hashtags: [] }));
});
test('pipeline never republishes automatically after a published or unknown destination', () => {
  assert.equal(nextVideoStage('uploaded', false), 'review');
  assert.equal(nextVideoStage('uploaded', true), 'ready');
  assert.equal(nextVideoStage('published', true), null);
  assert.equal(nextVideoStage('unknown', true), null);
});
