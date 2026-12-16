import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeClientEnv, normalizeClientSupabaseUrl } from '../supabase.ts';

test('normalizeClientSupabaseUrl sanitizes quotes, bare domains, placeholders, and invalid URLs', () => {
  assert.equal(normalizeClientSupabaseUrl('https://demo.supabase.co'), 'https://demo.supabase.co');
  assert.equal(normalizeClientSupabaseUrl('"https://demo.supabase.co"'), 'https://demo.supabase.co');
  assert.equal(normalizeClientSupabaseUrl('demo.supabase.co'), 'https://demo.supabase.co');
  assert.equal(normalizeClientSupabaseUrl('__AISTUDIO_SECRET_abc123__'), '');
  assert.equal(normalizeClientSupabaseUrl('not a url'), '');
  assert.equal(normalizeClientSupabaseUrl('null'), '');
  assert.equal(normalizeClientEnv('  "anon-key-value"  '), 'anon-key-value');
});
