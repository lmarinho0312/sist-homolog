const { getDb } = require('../database/db');
const {
  obterHashSenhaAdm,
  definirHashSenhaAdm,
  verificarSenhaAdm,
  gerarTokenAdm,
  verificarTokenAdm
} = require('../utils/admAuth');

const admRateMap = new Map();
const RATE_WINDOW_MS = 15 * 60 * 1000;
const RATE_MAX_ATTEMPTS = 20;

function getClientIp(req) {
  const fwd = req && req.headers && req.headers['x-forwarded-for'];
  if (fwd) return String(fwd).split(',')[0].trim();
  return (req && req.socket && req.socket.remoteAddress) || 'unknown';
}

function checkAdmRateLimit(ip) {
  const now = Date.now();
  const entry = admRateMap.get(ip);
  if (!entry || now > entry.resetAt) {
    admRateMap.set(ip, { count: 1, resetAt: now + RATE_WINDOW_MS });
    return true;
  }
  entry.count += 1;
  return entry.count <= RATE_MAX_ATTEMPTS;
}

/**
 * POST /api/adm/login
 */
async function loginAdm(req, res) {
  try {
    const ip = getClientIp(req);
    if (!checkAdmRateLimit(ip)) {
      return res.json(429, {
        success: false,
        message: 'Muitas tentativas em sequência. Aguarde alguns minutos e tente novamente.'
      });
    }

    const senha = String((req.body && req.body.senha) || '').trim();
    if (!senha) {
      return res.json(400, { success: false, message: 'Informe a senha de acesso do Módulo ADM.' });
    }

    const db = getDb();
    const storedHash = await obterHashSenhaAdm(db);
    if (!storedHash) {
      return res.json(503, {
        success: false,
        message: 'Senha inicial do Módulo ADM ainda não configurada.'
      });
    }

    const valid = await verificarSenhaAdm(db, senha);
    if (!valid) {
      return res.json(401, {
        success: false,
        message: 'Senha incorreta.'
      });
    }

    const token = gerarTokenAdm(storedHash);
    return res.json(200, {
      success: true,
      token,
      message: 'Módulo ADM desbloqueado.'
    });
  } catch (error) {
    console.error('❌ Erro ao autenticar Módulo ADM:', error);
    return res.json(500, { success: false, message: 'Erro ao validar acesso ADM.', error: error.message });
  }
}

/**
 * GET /api/adm/status
 */
async function statusAdm(req, res) {
  try {
    const db = getDb();
    const authenticated = await verificarTokenAdm(req, db);
    return res.json(200, {
      success: true,
      authenticated: Boolean(authenticated)
    });
  } catch (error) {
    return res.json(500, { success: false, authenticated: false, error: error.message });
  }
}

/**
 * POST /api/adm/alterar-senha
 */
async function alterarSenhaAdm(req, res) {
  try {
    const db = getDb();
    const ok = await verificarTokenAdm(req, db);
    if (!ok) {
      return res.json(401, {
        success: false,
        auth_required: true,
        message: 'Sessão ADM expirada ou não autenticada.'
      });
    }

    const { senha_atual, nova_senha } = req.body || {};
    const atual = String(senha_atual || '').trim();
    const nova = String(nova_senha || '').trim();

    if (!atual || !nova) {
      return res.json(400, { success: false, message: 'Informe a senha atual e a nova senha.' });
    }
    if (nova.length < 4) {
      return res.json(400, { success: false, message: 'A nova senha deve ter pelo menos 4 caracteres.' });
    }

    const confere = await verificarSenhaAdm(db, atual);
    if (!confere) {
      return res.json(403, { success: false, message: 'Senha atual incorreta.' });
    }

    const novoHash = await definirHashSenhaAdm(db, nova);
    const novoToken = gerarTokenAdm(novoHash);

    return res.json(200, {
      success: true,
      token: novoToken,
      message: 'Senha do Módulo ADM alterada com sucesso!'
    });
  } catch (error) {
    console.error('❌ Erro ao alterar senha ADM:', error);
    return res.json(500, { success: false, message: 'Erro ao alterar senha ADM.', error: error.message });
  }
}

module.exports = {
  loginAdm,
  statusAdm,
  alterarSenhaAdm
};
