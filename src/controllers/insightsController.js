const crypto = require('node:crypto');
const config = require('../config/env');
const { getDb } = require('../database/db');
const adminController = require('./adminController');
const { ensureFuncionariosTables } = require('./funcionariosController');
const { comparePassword } = require('../utils/password');
const {
  coletarMetricasNegocio,
  gerarAnaliseEstrategica,
  responderPerguntaEstrategica
} = require('../services/insightsAiService');

let lastDbInstance = null;
let tablesReadyPromise = null;

// Rate limit em memória para rotas administrativas e chamadas de análise
const rateBuckets = new Map();

function getClientIpSafe(req) {
  const fwd = req && req.headers && req.headers['x-forwarded-for'];
  if (fwd) return String(fwd).split(',')[0].trim();
  return (req && req.socket && req.socket.remoteAddress) || 'unknown';
}

function checkBucket(key, maxReqs, windowMs) {
  const now = Date.now();
  const entry = rateBuckets.get(key);
  if (!entry || now > entry.resetAt) {
    rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return { allowed: true };
  }
  entry.count += 1;
  if (entry.count > maxReqs) {
    return { allowed: false, retryAfterSec: Math.ceil((entry.resetAt - now) / 1000) };
  }
  return { allowed: true };
}

async function ensureInsightsTables(db) {
  if (lastDbInstance === db && tablesReadyPromise) {
    return tablesReadyPromise;
  }

  lastDbInstance = db;
  tablesReadyPromise = (async () => {
    await db.execute(`
      CREATE TABLE IF NOT EXISTS insights_relatorios (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        periodo TEXT NOT NULL,
        data_inicio TEXT DEFAULT '',
        data_fim TEXT DEFAULT '',
        metricas_json TEXT DEFAULT '{}',
        analise_json TEXT DEFAULT '{}',
        modelo_utilizado TEXT DEFAULT '',
        criado_em DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);
    await db.execute(`
      CREATE INDEX IF NOT EXISTS idx_insights_rel_criado ON insights_relatorios(criado_em DESC)
    `);
    await ensureFuncionariosTables(db);
  })().catch((err) => {
    tablesReadyPromise = null;
    lastDbInstance = null;
    throw err;
  });

  return tablesReadyPromise;
}

function timingSafeEqualStr(aStr, bStr) {
  const a = Buffer.from(String(aStr || ''), 'utf8');
  const b = Buffer.from(String(bStr || ''), 'utf8');
  return a.length > 0 && a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function validarSenhaInsights(req, senhaInformada) {
  const senhaStr = String(senhaInformada || '').trim();
  if (!senhaStr) return false;

  if (typeof adminController.validarSenhaGestaoMotoboys === 'function') {
    return adminController.validarSenhaGestaoMotoboys(req, senhaStr);
  }

  const envPass = config.ADMIN_MOTOBOYS_PASSWORD ? String(config.ADMIN_MOTOBOYS_PASSWORD).trim() : '';
  if (envPass && timingSafeEqualStr(senhaStr, envPass)) {
    return true;
  }

  const legacyPass = adminController.SENHA_GESTAO_MOTOBOYS ? String(adminController.SENHA_GESTAO_MOTOBOYS).trim() : '';
  if (legacyPass && timingSafeEqualStr(senhaStr, legacyPass)) {
    return true;
  }

  const db = getDb();
  const rows = await db.query('SELECT senha FROM usuarios_admin');
  for (const row of rows || []) {
    if (row && row.senha && comparePassword(senhaStr, row.senha)) {
      return true;
    }
  }
  return false;
}

/**
 * Exige senha administrativa (mesma proteção de /gestao).
 * IMPORTANTE: responde 403 (nunca 401) para não acionar logout global no frontend.
 */
async function exigirSenhaInsights(req, res) {
  if (req.auth && req.auth.role !== 'admin') {
    res.json(403, { success: false, message: 'Acesso restrito aos sócios e administração.' });
    return false;
  }

  const hFin = req.headers && req.headers['x-financeiro-pass'];
  const hIns = req.headers && req.headers['x-insights-pass'];
  const bPass = req.body && req.body.senha_admin;
  const senha = hIns !== undefined ? hIns : (hFin !== undefined ? hFin : bPass);

  if (!(await validarSenhaInsights(req, senha))) {
    res.json(403, {
      success: false,
      locked: true,
      message: 'Acesso bloqueado. Informe a senha administrativa para acessar os Insights.'
    });
    return false;
  }
  return true;
}

function formatarRelatorioRow(row) {
  if (!row) return null;
  let analise = {};
  let metricas = {};
  try { analise = JSON.parse(row.analise_json || '{}'); } catch (_) {}
  try { metricas = JSON.parse(row.metricas_json || '{}'); } catch (_) {}
  return {
    id: Number(row.id),
    periodo: row.periodo,
    data_inicio: row.data_inicio,
    data_fim: row.data_fim,
    analise,
    metricas,
    criado_em: row.criado_em
  };
}

/**
 * POST /api/admin/insights/verificar-senha
 */
async function verificarSenhaInsights(req, res) {
  try {
    const ip = getClientIpSafe(req);
    const rl = checkBucket(`ins_pass_${ip}`, 20, 15 * 60 * 1000);
    if (!rl.allowed) {
      return res.json(429, {
        success: false,
        message: 'Muitas tentativas seguidas. Aguarde alguns minutos.'
      });
    }

    const senha = (req.body && req.body.senha) || (req.headers && (req.headers['x-insights-pass'] || req.headers['x-financeiro-pass']));
    if (!(await validarSenhaInsights(req, senha))) {
      return res.json(403, {
        success: false,
        locked: true,
        message: 'Senha incorreta. Acesso restrito aos sócios.'
      });
    }

    return res.json(200, { success: true, message: 'Portal de Insights desbloqueado.' });
  } catch (error) {
    console.error('❌ Erro ao verificar senha do Insights:', error);
    return res.json(500, { success: false, message: 'Erro ao validar acesso.' });
  }
}

/**
 * GET /api/admin/insights/dashboard?periodo=7d|30d|mes|90d
 */
async function obterDashboardInsights(req, res) {
  try {
    if (!(await exigirSenhaInsights(req, res))) return;
    const db = getDb();
    await ensureInsightsTables(db);

    const periodo = String((req.query && req.query.periodo) || '30d').toLowerCase();

    const [metricas, ultimoPeriodoRow, ultimoGeralRow, histRows] = await Promise.all([
      coletarMetricasNegocio(db, { periodo }),
      db.queryOne(
        `SELECT * FROM insights_relatorios WHERE periodo = ? ORDER BY id DESC LIMIT 1`,
        [periodo]
      ),
      db.queryOne(`SELECT * FROM insights_relatorios ORDER BY id DESC LIMIT 1`),
      db.query(
        `SELECT id, periodo, data_inicio, data_fim, criado_em, analise_json
         FROM insights_relatorios
         ORDER BY id DESC
         LIMIT 6`
      )
    ]);

    const ultimoRelatorio = formatarRelatorioRow(ultimoPeriodoRow || ultimoGeralRow);

    const historico = (histRows || []).map(h => {
      let nota = null;
      let classificacao = '';
      try {
        const parsed = JSON.parse(h.analise_json || '{}');
        nota = parsed?.saude_geral?.nota_0_100 ?? null;
        classificacao = parsed?.saude_geral?.classificacao || '';
      } catch (_) {}
      return {
        id: Number(h.id),
        periodo: h.periodo,
        data_inicio: h.data_inicio,
        data_fim: h.data_fim,
        nota_0_100: nota,
        classificacao,
        criado_em: h.criado_em
      };
    });

    return res.json(200, {
      success: true,
      metricas,
      ultimo_relatorio: ultimoRelatorio,
      historico_relatorios: historico
    });
  } catch (error) {
    console.error('❌ Erro no dashboard de Insights:', error);
    return res.json(500, { success: false, message: 'Erro ao carregar painel de Insights.', error: error.message });
  }
}

/**
 * POST /api/admin/insights/gerar
 */
async function gerarRelatorioInsights(req, res) {
  try {
    if (!(await exigirSenhaInsights(req, res))) return;
    const ip = getClientIpSafe(req);
    const rl = checkBucket(`ins_gen_${ip}`, 15, 10 * 60 * 1000);
    if (!rl.allowed) {
      return res.json(429, {
        success: false,
        message: 'Muitas análises geradas em sequência. Aguarde alguns instantes.'
      });
    }

    const db = getDb();
    await ensureInsightsTables(db);

    const { periodo = '30d' } = req.body || {};
    const metricas = await coletarMetricasNegocio(db, { periodo });
    const { analise, modelo_utilizado } = await gerarAnaliseEstrategica(metricas);

    const ins = await db.execute(
      `INSERT INTO insights_relatorios (periodo, data_inicio, data_fim, metricas_json, analise_json, modelo_utilizado)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        metricas.periodo,
        metricas.data_inicio,
        metricas.data_fim,
        JSON.stringify(metricas),
        JSON.stringify(analise),
        modelo_utilizado || ''
      ]
    );

    const savedRow = await db.queryOne('SELECT * FROM insights_relatorios WHERE id = ?', [Number(ins.lastInsertRowid)]);
    return res.json(200, {
      success: true,
      metricas,
      relatorio: formatarRelatorioRow(savedRow),
      message: 'Análise estratégica gerada com os dados atualizados.'
    });
  } catch (error) {
    console.error('❌ Erro ao gerar relatório de Insights:', error);
    return res.json(500, { success: false, message: 'Erro ao gerar análise estratégica.', error: error.message });
  }
}

/**
 * POST /api/admin/insights/perguntar
 */
async function perguntarInsights(req, res) {
  try {
    if (!(await exigirSenhaInsights(req, res))) return;
    const ip = getClientIpSafe(req);
    const rl = checkBucket(`ins_ask_${ip}`, 45, 10 * 60 * 1000);
    if (!rl.allowed) {
      return res.json(429, {
        success: false,
        message: 'Muitas consultas em sequência. Aguarde alguns instantes.'
      });
    }

    const { pergunta, periodo = '30d', especialista = 'geral', historico = [] } = req.body || {};
    const cleanPergunta = String(pergunta || '').trim();
    if (!cleanPergunta || cleanPergunta.length < 3) {
      return res.json(400, { success: false, message: 'Digite uma pergunta estratégica para análise.' });
    }

    const validEspecialistas = new Set(['geral', 'financeiro', 'marketing', 'operacao']);
    const cleanEspecialista = validEspecialistas.has(String(especialista || '').toLowerCase())
      ? String(especialista).toLowerCase()
      : 'geral';

    const db = getDb();
    await ensureInsightsTables(db);

    const metricas = await coletarMetricasNegocio(db, { periodo });
    const resposta = await responderPerguntaEstrategica(metricas, cleanPergunta, {
      especialista: cleanEspecialista,
      historico
    });

    return res.json(200, {
      success: true,
      periodo: metricas.periodo,
      especialista: cleanEspecialista,
      resposta: {
        fala_curta_balao: resposta.fala_curta_balao || '',
        resposta_direta: resposta.resposta_direta || '',
        numeros_base: Array.isArray(resposta.numeros_base) ? resposta.numeros_base : [],
        proximos_passos: Array.isArray(resposta.proximos_passos) ? resposta.proximos_passos : [],
        texto_pronto: resposta.texto_pronto || ''
      }
    });
  } catch (error) {
    console.error('❌ Erro na consulta estratégica de Insights:', error);
    return res.json(500, { success: false, message: 'Erro ao processar sua consulta.', error: error.message });
  }
}

module.exports = {
  ensureInsightsTables,
  verificarSenhaInsights,
  obterDashboardInsights,
  gerarRelatorioInsights,
  perguntarInsights
};
