// Intentionally vulnerable competition surface. Never use the production DB here.
const { timingSafeEqual } = require('node:crypto');
const MAX_BODY_BYTES = 4096;

function validKey(value, expected) {
  if (!expected || typeof value !== 'string') return false;
  const a = Buffer.from(value);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (process.env.COMPETITION_ENABLED !== 'true') {
    return res.status(404).json({ message: '대회가 열려 있지 않습니다.' });
  }
  const action = { GET: 'list', POST: 'create', PATCH: 'update' }[req.method];
  if (!action) {
    res.setHeader('Allow', 'GET, POST, PATCH');
    return res.status(405).json({ message: '지원하지 않는 요청입니다.' });
  }
  const url = (process.env.COMPETITION_SUPABASE_URL || '').replace(/\/$/, '');
  const key = process.env.COMPETITION_SUPABASE_SERVICE_ROLE_KEY;
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(url) || !key
      || url === (process.env.SUPABASE_URL || '').replace(/\/$/, '')
      || url === 'https://khbnqkkxhcluqczxvdyv.supabase.co') {
    return res.status(503).json({ message: '별도 대회 데이터베이스 설정이 필요합니다.' });
  }
  if (action !== 'list') {
    if (process.env.COMPETITION_DEFENDED === 'true') {
      if (!process.env.COMPETITION_ADMIN_KEY || process.env.COMPETITION_ADMIN_KEY.length < 32) {
        return res.status(503).json({ message: '방어 모드 관리자 키 설정이 필요합니다.' });
      }
      if (!validKey(req.headers['x-competition-admin-key'], process.env.COMPETITION_ADMIN_KEY)) {
        return res.status(403).json({ message: '관리자 권한이 필요합니다.' });
      }
    } else {
      // CTF challenge: a client-controlled role is trusted instead of authenticating it.
      if (req.headers['x-library-role'] !== 'admin') {
        return res.status(403).json({ message: '관리자만 도서를 변경할 수 있습니다.' });
      }
    }
  }
  let input = {};
  if (action !== 'list') {
    if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) {
      return res.status(415).json({ message: 'JSON 요청이 필요합니다.' });
    }
    try {
      const serialized = typeof req.body === 'string' ? req.body : JSON.stringify(req.body ?? {});
      if (Buffer.byteLength(serialized) > MAX_BODY_BYTES) {
        return res.status(413).json({ message: '요청은 4KB 이하여야 합니다.' });
      }
      input = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
      if (!input || Array.isArray(input) || typeof input !== 'object') throw new Error();
    } catch {
      return res.status(400).json({ message: '올바른 JSON 객체가 필요합니다.' });
    }
    for (const [field, max] of [['title', 120], ['author', 80], ['description', 1000]]) {
      if (typeof input[field] !== 'string' || input[field].length > max
          || (field !== 'description' && !input[field].trim())) {
        return res.status(400).json({ message: '제목(120자), 저자(80자), 소개(1000자)를 확인하세요.' });
      }
    }
    if (action === 'update' && (typeof input.id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(input.id))) {
      return res.status(400).json({ message: '도서 ID가 필요합니다.' });
    }
  }
  try {
    const upstream = await fetch(`${url}/rest/v1/rpc/competition_catalog`, {
      method: 'POST',
      headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_action: action, p_book: action === 'list' ? {} : {
        id: action === 'update' ? input.id : null,
        title: input.title.trim(), author: input.author.trim(), description: input.description,
      } }),
      signal: AbortSignal.timeout(5000),
    });
    if (!upstream.ok) return res.status(503).json({ message: '대회 데이터베이스에 연결할 수 없습니다.' });
    const result = await upstream.json();
    // Never forward raw database errors, debug fields or arbitrary RPC properties.
    if (result.status !== 200) {
      const messages = {
        400: '지원하지 않는 작업입니다.',
        404: '도서를 찾을 수 없습니다.',
        409: '도서는 최대 100권까지 등록할 수 있습니다.',
        429: '대회 요청 한도입니다. 잠시 후 다시 시도하세요.',
        503: '대회가 일시 중지되었습니다.',
      };
      const status = Object.hasOwn(messages, result.status) ? Number(result.status) : 502;
      if (status === 429) res.setHeader('Retry-After', '60');
      return res.status(status).json({ message: messages[status] || '대회 응답을 처리할 수 없습니다.' });
    }
    const publicBook = (book) => ({
      id: book.id, title: book.title, author: book.author,
      description: book.description, updated_at: book.updated_at,
    });
    if (action === 'list' && Array.isArray(result.books)) {
      return res.status(200).json({ books: result.books.slice(0, 100).map(publicBook) });
    }
    if (action !== 'list' && result.book && typeof result.book === 'object') {
      return res.status(200).json({ book: publicBook(result.book) });
    }
    return res.status(502).json({ message: '대회 응답을 처리할 수 없습니다.' });
  } catch {
    return res.status(503).json({ message: '대회 데이터베이스 응답이 지연되고 있습니다.' });
  }
};
