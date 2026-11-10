import test from 'node:test';
import assert from 'node:assert/strict';
import { nextAutomaticSlot } from '../packages/core/src/scheduling.ts';
import { DEFAULT_SETTINGS } from '../packages/core/src/domain.ts';
test('automatic publishing uses the configured local window including overnight windows',()=>{
 assert.equal(nextAutomaticSlot(new Date('2026-11-10T09:00:00Z'),DEFAULT_SETTINGS).toISOString(),'2026-11-10T11:00:00.000Z');
 assert.equal(nextAutomaticSlot(new Date('2026-11-11T02:00:00Z'),DEFAULT_SETTINGS).toISOString(),'2026-11-11T11:00:00.000Z');
 assert.equal(nextAutomaticSlot(new Date('2026-11-10T15:00:00Z'),DEFAULT_SETTINGS).toISOString(),'2026-11-10T15:00:00.000Z');
 const overnight={...DEFAULT_SETTINGS,scheduleStart:'22:00',scheduleEnd:'06:00'};
 assert.equal(nextAutomaticSlot(new Date('2026-11-10T05:00:00Z'),overnight).toISOString(),'2026-11-10T05:00:00.000Z');
 assert.equal(nextAutomaticSlot(new Date('2026-11-10T15:00:00Z'),overnight).toISOString(),'2026-11-11T01:00:00.000Z');
});
