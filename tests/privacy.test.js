const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const originalEnv = { ...process.env };
const originalFetch = global.fetch;
process.env.SUPABASE_URL = 'https://test-only.supabase.co';
process.env.SUPABASE_PUBLISHABLE_KEY = 'test-public-key';
process.env.GEMINI_API_KEY = 'test-server-secret-do-not-expose';
const metadataHandler = require('../api/generate-book-metadata');
const keepAliveHandler = require('../api/keep-alive');
after(() => { process.env = originalEnv; global.fetch = originalFetch; });
async function invoke(handler, headers = {}, method = 'POST') {
  const result = { headers: {} };
  await handler({ method, headers, body: { title: '도서', author: '작가' } }, {
    setHeader(k, v) { result.headers[k] = v; },
    status(code) { result.code = code; return this; },
    json(body) { result.body = body; return this; },
  });
  return result;
}
function mockProvider(provider) {
  let count = 0;
  global.fetch = async () => {
    count += 1;
    if (count === 1) return { ok: true, json: async () => ({ id: 'test-admin' }) };
    if (count === 2) return { ok: true, json: async () => [{ role: 'admin' }] };
    return provider;
  };
}
test('provider error containing a key never reaches browser', async () => {
  mockProvider({ ok: false, status: 403, json: async () => ({ error: { message: process.env.GEMINI_API_KEY } }) });
  const result = await invoke(metadataHandler, { authorization: 'Bearer test' });
  assert.equal(result.code, 502);
  assert.ok(!JSON.stringify(result).includes(process.env.GEMINI_API_KEY));
});
test('AI output cannot append debug/secret fields to API response', async () => {
  const metadata = { author: '작가', category: 'IT', keywords: ['웹'], description: '소개입니다.', shortDescription: '도서입니다.', debug: process.env.GEMINI_API_KEY, apiKey: process.env.GEMINI_API_KEY };
  mockProvider({ ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(metadata) }] } }] }) });
  const result = await invoke(metadataHandler, { authorization: 'Bearer test' });
  assert.equal(result.code, 200);
  assert.equal(result.body.author, '작가');
  assert.ok(!JSON.stringify(result).includes(process.env.GEMINI_API_KEY));
  assert.equal(result.body.debug, undefined);
  assert.equal(result.body.apiKey, undefined);
});
test('keep-alive fails closed without secret and rejects unauthenticated calls', async () => {
  let calls = 0; global.fetch = async () => { calls++; return { ok: true }; };
  delete process.env.CRON_SECRET;
  assert.equal((await invoke(keepAliveHandler, {}, 'GET')).code, 503);
  process.env.CRON_SECRET = 'test-cron-secret';
  assert.equal((await invoke(keepAliveHandler, {}, 'GET')).code, 401);
  assert.equal(calls, 0);
  assert.equal((await invoke(keepAliveHandler, { authorization: 'Bearer test-cron-secret' }, 'GET')).code, 200);
});
test('public runtime source has no embedded private key or personal contact', () => {
  const root = path.resolve(__dirname, '..');
  const files = fs.readdirSync(root).filter(f => /\.(html|js)$/.test(f));
  for (const file of files) {
    const source = fs.readFileSync(path.join(root, file), 'utf8');
    assert.ok(!/sb_secret_|AIza[0-9A-Za-z_-]{30,}|-----BEGIN .*PRIVATE KEY-----/.test(source), `private key pattern in ${file}`);
    assert.ok(!/PRIMARY_ADMIN_EMAIL|tel:010-/.test(source), `personal contact in ${file}`);
  }
  assert.ok(!Object.hasOwn(JSON.parse(fs.readFileSync(path.join(root, 'vercel.json'), 'utf8')), 'public'));
});
