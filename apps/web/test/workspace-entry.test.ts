import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeWorkspacePreference, resolveWorkspaceDestination } from '../src/lib/workspace-entry';

test('normalizes only explicit workspace preferences', () => {
  assert.equal(normalizeWorkspacePreference('mobile'), 'mobile');
  assert.equal(normalizeWorkspacePreference('desktop'), 'desktop');
  assert.equal(normalizeWorkspacePreference('auto'), null);
});

test('never auto-redirects without an explicit saved preference', () => {
  assert.equal(resolveWorkspaceDestination({ preference: null, coarsePointer: true, viewportWidth: 900 }), null);
  assert.equal(resolveWorkspaceDestination({ preference: null, coarsePointer: true, viewportWidth: 1180 }), null);
  assert.equal(resolveWorkspaceDestination({ preference: null, coarsePointer: false, viewportWidth: 390 }), null);
});

test('a saved manual preference routes directly', () => {
  assert.equal(resolveWorkspaceDestination({ preference: 'desktop', coarsePointer: true, viewportWidth: 390 }), '/workspace');
  assert.equal(resolveWorkspaceDestination({ preference: 'mobile', coarsePointer: false, viewportWidth: 1400 }), '/mobwork');
});
