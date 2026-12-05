const express = require('express');
const crypto = require('crypto');
const path = require('path');
const { Pool } = require('pg');

const { DATABASE_URL, ADMIN_USER, ADMIN_PASSWORD, SESSION_SECRET } = process.env;
const PORT = Number(process.env.PORT) || 3000;
if (!DATABASE_URL || !ADMIN_USER || !ADMIN_PASSWORD || !SESSION_SECRET) {
  console.error('Defina DATABASE_URL, ADMIN_USER, ADMIN_PASSWORD e SESSION_SECRET.');
  process.exit(1);
}

const pool = new Pool({ connectionString: DATABASE_URL });
const SESSION_MS = 30 * 864e5;
const COOKIE = 'gestor_sid';

async function migrate() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS clientes (
      id TEXT PRIMARY KEY,
      data JSONB NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS config (
      key TEXT PRIMARY KEY,
      value JSONB NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    INSERT INTO config (key, value) VALUES ('linhas', '{"total":100,"historico":[]}') ON CONFLICT (key) DO NOTHING;
  `);
}

const sign = v => crypto.createHmac('sha256', SESSION_SECRET).update(v).digest('base64url');
const sameHash = (a, b) => crypto.timingSafeEqual(
  crypto.createHash('sha256').update(String(a)).digest(),
  crypto.createHash('sha256').update(String(b)).digest()
);
function newToken() {
  const exp = String(Date.now() + SESSION_MS);
  return `${exp}.${sign(exp)}`;
}
function validToken(t) {
  if (!t) return false;
  const [exp, sig] = t.split('.');
  if (!exp || !sig || !(Number(exp) > Date.now())) return false;
  return sameHash(sig, sign(exp));
}
function cookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

const str = (v, max) => String(v ?? '').trim().slice(0, max);
function cleanCliente(body, partial) {
  const b = body && typeof body === 'object' ? body : {};
  const out = {};
  const has = k => !partial || Object.prototype.hasOwnProperty.call(b, k);
  if (has('usuario')) out.usuario = str(b.usuario, 100);
  if (has('contato')) out.contato = str(b.contato, 120);
  if (has('whatsapp')) out.whatsapp = String(b.whatsapp ?? '').replace(/\D/g, '').slice(0, 15);
  if (has('vencimento')) out.vencimento = /^\d{4}-\d{2}-\d{2}$/.test(String(b.vencimento ?? '')) ? b.vencimento : '';
  if (has('telas')) out.telas = Math.min(100, Math.max(0, parseInt(b.telas, 10) || 0));
  if (has('apps')) out.apps = (Array.isArray(b.apps) ? b.apps : []).slice(0, 20)
    .map(a => ({ app: str(a && a.app, 80), mac: str(a && a.mac, 80), key: str(a && a.key, 80) }))
    .filter(a => a.app || a.mac || a.key);
  if (has('valor')) {
    const raw = b.valor;
    const v = raw === null || raw === undefined || raw === '' ? NaN : Number(String(raw).replace(',', '.'));
    out.valor = Number.isFinite(v) ? Math.round(Math.min(10000, Math.max(0, v)) * 100) / 100 : null;
  }
  if (has('obs')) out.obs = str(b.obs, 2000);
  if (has('pagos')) out.pagos = [...new Set((Array.isArray(b.pagos) ? b.pagos : [])
    .filter(p => /^\d{4}-\d{2}$/.test(String(p))))].sort().slice(-240);
  return out;
}
function cleanLinhas(v) {
  const total = Math.min(100000, Math.max(1, parseInt(v && v.total, 10) || 100));
  const historico = (Array.isArray(v && v.historico) ? v.historico : []).slice(-50).map(h => ({
    data: /^\d{4}-\d{2}-\d{2}$/.test(String(h && h.data)) ? h.data : '',
    ...(h && Number.isFinite(+h.adicionadas) ? { adicionadas: parseInt(h.adicionadas, 10) } : {}),
    ...(h && Number.isFinite(+h.ajuste) ? { ajuste: parseInt(h.ajuste, 10) } : {}),
    total: parseInt(h && h.total, 10) || 0
  }));
  return { total, historico };
}
const idFrom = name => String(name).replace(/[^A-Za-z0-9_\-.]/g, '').slice(0, 80);
const row = r => ({ id: r.id, ...r.data });

const app = express();
app.set('trust proxy', true);
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
  });
  next();
});
app.use(express.json({ limit: '2mb' }));
app.get('/health', (req, res) => res.send('ok'));
app.use(express.static(path.join(__dirname, 'public'), { index: 'index.html' }));

const attempts = new Map();
app.post('/api/login', (req, res) => {
  const ip = req.ip || 'x';
  const a = attempts.get(ip) || { n: 0, until: 0 };
  if (a.until > Date.now()) return res.status(429).json({ error: 'Muitas tentativas. Aguarde alguns minutos.' });
  const { usuario, senha } = req.body || {};
  const ok = sameHash(usuario || '', ADMIN_USER) & sameHash(senha || '', ADMIN_PASSWORD);
  if (!ok) {
    a.n += 1;
    if (a.n >= 5) { a.until = Date.now() + 10 * 60e3; a.n = 0; }
    attempts.set(ip, a);
    return res.status(401).json({ error: 'Usuário ou senha incorretos.' });
  }
  attempts.delete(ip);
  res.cookie(COOKIE, newToken(), { httpOnly: true, secure: req.secure, sameSite: 'strict', maxAge: SESSION_MS, path: '/' });
  res.json({ ok: true });
});
app.post('/api/logout', (req, res) => {
  res.clearCookie(COOKIE, { path: '/' });
  res.json({ ok: true });
});
app.get('/api/session', (req, res) => res.json({ ok: validToken(cookies(req)[COOKIE]) }));

app.use('/api', (req, res, next) => {
  if (!validToken(cookies(req)[COOKIE])) return res.status(401).json({ error: 'Entre novamente.' });
  next();
});

const wrap = fn => (req, res) => fn(req, res).catch(err => {
  console.error(err);
  res.status(500).json({ error: 'Erro no servidor. Tente de novo.' });
});

app.get('/api/clientes', wrap(async (req, res) => {
  const { rows } = await pool.query('SELECT id, data FROM clientes ORDER BY id');
  res.json(rows.map(row));
}));

app.post('/api/clientes', wrap(async (req, res) => {
  const data = cleanCliente(req.body, false);
  if (!data.usuario) return res.status(400).json({ error: 'Informe o usuário do painel.' });
  let id = idFrom(data.usuario) || crypto.randomUUID();
  const exists = await pool.query('SELECT 1 FROM clientes WHERE id = $1', [id]);
  if (exists.rowCount) id = `${id}-${crypto.randomBytes(3).toString('hex')}`;
  const { rows } = await pool.query('INSERT INTO clientes (id, data) VALUES ($1, $2) RETURNING id, data', [id, data]);
  res.status(201).json(row(rows[0]));
}));

app.patch('/api/clientes/:id', wrap(async (req, res) => {
  const data = cleanCliente(req.body, true);
  if (Object.prototype.hasOwnProperty.call(data, 'usuario') && !data.usuario) return res.status(400).json({ error: 'Informe o usuário do painel.' });
  const { rows } = await pool.query(
    'UPDATE clientes SET data = data || $2::jsonb, updated_at = now() WHERE id = $1 RETURNING id, data',
    [req.params.id, data]
  );
  if (!rows.length) return res.status(404).json({ error: 'Cliente não encontrado.' });
  res.json(row(rows[0]));
}));

app.delete('/api/clientes/:id', wrap(async (req, res) => {
  await pool.query('DELETE FROM clientes WHERE id = $1', [req.params.id]);
  res.json({ ok: true });
}));

app.get('/api/config/linhas', wrap(async (req, res) => {
  const { rows } = await pool.query("SELECT value FROM config WHERE key = 'linhas'");
  res.json(rows[0] ? rows[0].value : { total: 100, historico: [] });
}));

app.put('/api/config/linhas', wrap(async (req, res) => {
  const value = cleanLinhas(req.body);
  await pool.query(
    "INSERT INTO config (key, value) VALUES ('linhas', $1) ON CONFLICT (key) DO UPDATE SET value = $1, updated_at = now()",
    [value]
  );
  res.json(value);
}));

app.post('/api/import', wrap(async (req, res) => {
  const list = Array.isArray(req.body && req.body.clientes) ? req.body.clientes : [];
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (const c of list) {
      const id = idFrom(c.id || c.usuario);
      if (!id) continue;
      await client.query(
        'INSERT INTO clientes (id, data) VALUES ($1, $2) ON CONFLICT (id) DO UPDATE SET data = $2, updated_at = now()',
        [id, cleanCliente(c, false)]
      );
    }
    if (req.body && req.body.linhas) {
      await client.query(
        "INSERT INTO config (key, value) VALUES ('linhas', $1) ON CONFLICT (key) DO UPDATE SET value = $1, updated_at = now()",
        [cleanLinhas(req.body.linhas)]
      );
    }
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
  res.json({ importados: list.length });
}));

migrate()
  .then(() => app.listen(PORT, () => console.log(`Gestor no ar na porta ${PORT}`)))
  .catch(err => { console.error('Falha ao preparar o banco:', err); process.exit(1); });
