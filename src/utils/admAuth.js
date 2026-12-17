const crypto = require('node:crypto');
const config = require('../config/env');
const { hashPassword, comparePassword } = require('./password');

const ADM_HASH_KEY = 'adm_senha_hash';
const TOKEN_TTL_MS = 24 * 60 * 60 * 1000;

let lastDbRef = null;
let admTablePromise = null;

async function ensureAdmConfigTable(db) {
  if (!db) return;
  if (lastDbRef === db && admTablePromise) {
    return admTablePromise;
  }
  lastDbRef = db;
  admTablePromise = db.execute(`
    CREATE TABLE IF NOT EXISTS adm_config (
      chave TEXT PRIMARY KEY,
      valor TEXT NOT NULL DEFAULT '',
      atualizado_em DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `).catch((err) => {
    lastDbRef = null;
    admTablePromise = null;
    throw err;
  });
  return admTablePromise;
}

function getAdmSigningSecret() {
  return `${config.JWT_SECRET || 'aoponto_default'}|adm_portal_v1`;
}

async function obterHashSenhaAdm(db) {
  if (!db) return '';
  await ensureAdmConfigTable(db);
  const row = await db.queryOne(
    `SELECT valor FROM adm_config WHERE chave = ?`,
    [ADM_HASH_KEY]
  );
  return row && row.valor ? String(row.valor) : '';
}

async function definirHashSenhaAdm(db, novaSenha) {
  const clean = String(novaSenha || '').trim();
  if (clean.length < 4) {
    throw new Error('A nova senha deve ter pelo menos 4 caracteres.');
  }
  await ensureAdmConfigTable(db);
  const hash = hashPassword(clean);
  await db.execute(
    `INSERT INTO adm_config (chave, valor, atualizado_em)
     VALUES (?, ?, CURRENT_TIMESTAMP)
     ON CONFLICT(chave) DO UPDATE SET
       valor = excluded.valor,
       atualizado_em = CURRENT_TIMESTAMP`,
    [ADM_HASH_KEY, hash]
  );
  return hash;
}

async function verificarSenhaAdm(db, senhaInformada) {
  const senha = String(senhaInformada || '').trim();
  if (!senha || !db) return false;
  const storedHash = await obterHashSenhaAdm(db);
  if (!storedHash) return false;
  return comparePassword(senha, storedHash);
}

function gerarTokenAdm(senhaHash) {
  const payload = {
    role: 'adm',
    ver: String(senhaHash || '').slice(0, 12),
    exp: Date.now() + TOKEN_TTL_MS
  };
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', getAdmSigningSecret()).update(body).digest('base64url');
  return `${body}.${sig}`;
}

function extrairTokenAdm(req) {
  if (!req || !req.headers) return '';
  const hdrToken = req.headers['x-adm-token'];
  if (hdrToken) return String(hdrToken).trim();
  const authHdr = String(req.headers.authorization || '').trim();
  if (/^Bearer\s+/i.test(authHdr)) {
    return authHdr.replace(/^Bearer\s+/i, '').trim();
  }
  return '';
}

async function verificarTokenAdm(req, db) {
  try {
    const token = extrairTokenAdm(req);
    if (!token || !token.includes('.') || !db) return false;
    const [body, sig] = token.split('.');
    if (!body || !sig) return false;

    const expected = crypto.createHmac('sha256', getAdmSigningSecret()).update(body).digest('base64url');
    const sigBuf = Buffer.from(sig, 'utf8');
    const expBuf = Buffer.from(expected, 'utf8');
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return false;
    }

    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (!payload || payload.role !== 'adm' || !payload.exp || Date.now() > Number(payload.exp)) {
      return false;
    }

    const currentHash = await obterHashSenhaAdm(db);
    if (!currentHash) return false;
    const verToken = Buffer.from(String(payload.ver || ''), 'utf8');
    const verAtual = Buffer.from(String(currentHash).slice(0, 12), 'utf8');
    return verToken.length > 0 && verToken.length === verAtual.length && crypto.timingSafeEqual(verToken, verAtual);
  } catch (_) {
    return false;
  }
}

module.exports = {
  ensureAdmConfigTable,
  obterHashSenhaAdm,
  definirHashSenhaAdm,
  verificarSenhaAdm,
  gerarTokenAdm,
  extrairTokenAdm,
  verificarTokenAdm
};
