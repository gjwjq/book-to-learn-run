const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const handler = require('../api/competition-books');
const originalEnv = { ...process.env };
const originalFetch = global.fetch;
after(() => { process.env = originalEnv; global.fetch = originalFetch; });
const book = { title: '대회 도서', author: '참가자', description: '소개' };
let calls;
function setup() {
  process.env.COMPETITION_ENABLED = 'true';
  process.env.COMPETITION_DEFENDED = 'false';
  process.env.COMPETITION_SUPABASE_URL = 'https://contest-test.supabase.co';
  process.env.COMPETITION_SUPABASE_SERVICE_ROLE_KEY = 'test-server-only';
  process.env.SUPABASE_URL = 'https://production-test.supabase.co';
  delete process.env.COMPETITION_ADMIN_KEY;
  calls = [];
  global.fetch = async (url, options) => {
    calls.push({ url, options });
    return { ok: true, json: async () => JSON.parse(options.body).p_action === 'list'
      ? { status: 200, books: [] }
      : { status: 200, book: { id: 'test-id', ...book } } };
  };
}
async function request(method = 'GET', body, headers = {}) {
  const result = { headers: {}, code: 200 };
  const res = {
    setHeader(k, v) { result.headers[k] = v; },
    status(code) { result.code = code; return this; },
    json(payload) { result.payload = payload; return this; },
  };
  await handler({ method, body, headers: { 'content-type': 'application/json', ...headers } }, res);
  return result;
}
test('disabled competition never calls database', async () => {
  setup(); process.env.COMPETITION_ENABLED = 'false';
  assert.equal((await request()).code, 404); assert.equal(calls.length, 0);
});
test('rejects production projects and invalid URL', async () => {
  for (const url of ['https://production-test.supabase.co', 'https://khbnqkkxhcluqczxvdyv.supabase.co', 'https://example.com']) {
    setup(); process.env.COMPETITION_SUPABASE_URL = url;
    assert.equal((await request()).code, 503); assert.equal(calls.length, 0);
  }
});
test('only supported methods, service-only fixed RPC, no secret in response', async () => {
  setup(); assert.equal((await request('DELETE')).code, 405);
  const result = await request(); assert.equal(result.code, 200);
  assert.equal(calls[0].url, 'https://contest-test.supabase.co/rest/v1/rpc/competition_catalog');
  assert.deepEqual(JSON.parse(calls[0].options.body), { p_action: 'list', p_book: {} });
  assert.ok(!JSON.stringify(result).includes('test-server-only'));
});
test('challenge: UI visitor denied, spoofed admin persists whitelisted fields', async () => {
  setup(); assert.equal((await request('POST', book, { 'x-library-role': 'visitor' })).code, 403);
  assert.equal(calls.length, 0);
  assert.equal((await request('POST', { ...book, arbitrary_table: 'profiles' }, { 'x-library-role': 'admin' })).code, 200);
  assert.deepEqual(JSON.parse(calls[0].options.body), { p_action: 'create', p_book: { id: null, ...book } });
});
test('update requires valid ID and sends fixed update action', async () => {
  setup(); const headers = { 'x-library-role': 'admin' };
  assert.equal((await request('PATCH', book, headers)).code, 400);
  const id = '00000000-0000-0000-0000-000000000001';
  assert.equal((await request('PATCH', { ...book, id }, headers)).code, 200);
  assert.equal(JSON.parse(calls[0].options.body).p_action, 'update');
});
test('defense blocks spoofing and accepts only configured server key', async () => {
  setup(); process.env.COMPETITION_DEFENDED = 'true';
  assert.equal((await request('POST', book, { 'x-library-role': 'admin' })).code, 503);
  process.env.COMPETITION_ADMIN_KEY = 'a'.repeat(48);
  assert.equal((await request('POST', book, { 'x-library-role': 'admin' })).code, 403);
  assert.equal((await request('POST', book, { 'x-competition-admin-key': 'b'.repeat(48) })).code, 403);
  assert.equal(calls.length, 0);
  assert.equal((await request('POST', book, { 'x-competition-admin-key': 'a'.repeat(48) })).code, 200);
});
test('rejects malformed, oversized, overlong and unsupported input before DB access', async () => {
  setup(); const headers = { 'x-library-role': 'admin' };
  for (const input of ['{', null, [], { ...book, title: '' }, { ...book, author: 12 }, { ...book, description: 'x'.repeat(1001) }]) {
    assert.equal((await request('POST', input, headers)).code, 400);
  }
  assert.equal((await request('POST', { ...book, extra: 'x'.repeat(4096) }, headers)).code, 413);
  assert.equal((await request('POST', book, { ...headers, 'content-type': 'text/plain' })).code, 415);
  assert.equal(calls.length, 0);
});
test('quota and not-found statuses propagate, upstream errors stay generic', async () => {
  setup();
  global.fetch = async () => ({ ok: true, json: async () => ({ status: 429, message: 'quota' }) });
  const limited = await request(); assert.equal(limited.code, 429); assert.equal(limited.headers['Retry-After'], '60');
  global.fetch = async () => ({ ok: true, json: async () => ({ status: 404, message: 'missing' }) });
  assert.equal((await request()).code, 404);
  global.fetch = async () => { throw new Error('secret upstream error'); };
  const failed = await request(); assert.equal(failed.code, 503);
  assert.ok(!JSON.stringify(failed).includes('secret upstream error'));
});
test('RPC extra fields and raw error details are not exposed', async () => {
  setup();
  global.fetch = async () => ({ ok: true, json: async () => ({ status: 200, debug: 'private-secret', books: [{ id: 'id', ...book, service_role_key: 'private-secret', email: 'private@example.invalid' }] }) });
  const listed = await request();
  assert.equal(listed.code, 200);
  assert.ok(!JSON.stringify(listed).includes('private-secret'));
  assert.ok(!JSON.stringify(listed).includes('private@example.invalid'));
  global.fetch = async () => ({ ok: true, json: async () => ({ status: 503, message: 'private-secret', stack: 'private-secret' }) });
  assert.ok(!JSON.stringify(await request()).includes('private-secret'));
});
