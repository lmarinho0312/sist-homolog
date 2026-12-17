const crypto = require('node:crypto');
const config = require('../config/env');
const { getDb } = require('../database/db');
const adminController = require('./adminController');
const { ensureFuncionariosTables } = require('./funcionariosController');
const { comparePassword } = require('../utils/password');
const { verificarTokenAdm, verificarSenhaAdm } = require('../utils/admAuth');
const {
  obterDiagnosticoIa,
  coletarMetricasNegocio,
  gerarAnaliseEstrategica,
  responderPerguntaEstrategica,
  formatarPesquisaMercadoRow,
  executarPesquisaMercadoRafael,
  gerarCampanhaTrafegoSubagente,
  elaborarEscalaInteligente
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
    await db.execute(`
      CREATE TABLE IF NOT EXISTS campanhas_trafego (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        plataforma TEXT NOT NULL DEFAULT 'Meta Ads (Instagram & Facebook)',
        nome_campanha TEXT NOT NULL,
        objetivo TEXT NOT NULL DEFAULT '',
        orcamento_diario REAL NOT NULL DEFAULT 0,
        duracao_dias INTEGER NOT NULL DEFAULT 7,
        status TEXT NOT NULL DEFAULT 'rascunho',
        plano_json TEXT NOT NULL DEFAULT '{}',
        checklist_json TEXT NOT NULL DEFAULT '[]',
        criado_em DATETIME DEFAULT CURRENT_TIMESTAMP,
        atualizado_em DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);
    await db.execute(`
      CREATE INDEX IF NOT EXISTS idx_campanhas_trafego_status ON campanhas_trafego(status, criado_em DESC)
    `);
    await db.execute(`
      CREATE TABLE IF NOT EXISTS insights_pesquisas_mercado (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        contexto TEXT NOT NULL DEFAULT 'marketing',
        resumo TEXT DEFAULT '',
        descobertas_json TEXT DEFAULT '[]',
        oportunidades_json TEXT DEFAULT '[]',
        fontes_json TEXT DEFAULT '[]',
        consultas_json TEXT DEFAULT '[]',
        pesquisa_web_ativa INTEGER NOT NULL DEFAULT 0,
        modelo_utilizado TEXT DEFAULT '',
        criado_em DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);
    await db.execute(`
      CREATE INDEX IF NOT EXISTS idx_insights_pesquisas_criado ON insights_pesquisas_mercado(contexto, criado_em DESC)
    `);
    await db.execute(`
      CREATE TABLE IF NOT EXISTS insights_conversas (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        especialista TEXT NOT NULL DEFAULT 'geral',
        role TEXT NOT NULL DEFAULT 'user',
        mensagem TEXT NOT NULL DEFAULT '',
        meta_json TEXT DEFAULT '{}',
        criado_em DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);
    await db.execute(`
      CREATE INDEX IF NOT EXISTS idx_insights_conv_esp ON insights_conversas(especialista, id DESC)
    `);
    await db.execute(`
      CREATE TABLE IF NOT EXISTS insights_memoria_negocio (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        categoria TEXT NOT NULL DEFAULT 'geral',
        conteudo TEXT NOT NULL,
        criado_em DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);
    await db.execute(`
      CREATE INDEX IF NOT EXISTS idx_insights_mem_cat ON insights_memoria_negocio(categoria, id DESC)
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

  const db = getDb();
  if (await verificarSenhaAdm(db, senhaStr)) {
    return true;
  }

  if (typeof adminController.validarSenhaGestaoMotoboys === 'function') {
    if (await adminController.validarSenhaGestaoMotoboys(req, senhaStr)) return true;
  }

  const envPass = config.ADMIN_MOTOBOYS_PASSWORD ? String(config.ADMIN_MOTOBOYS_PASSWORD).trim() : '';
  if (envPass && timingSafeEqualStr(senhaStr, envPass)) {
    return true;
  }

  const legacyPass = adminController.SENHA_GESTAO_MOTOBOYS ? String(adminController.SENHA_GESTAO_MOTOBOYS).trim() : '';
  if (legacyPass && timingSafeEqualStr(senhaStr, legacyPass)) {
    return true;
  }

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
  if (await verificarTokenAdm(req, getDb())) {
    return true;
  }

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
    modelo_utilizado: row.modelo_utilizado || '',
    analise,
    metricas,
    criado_em: row.criado_em
  };
}

async function carregarMemoriaNegocio(db) {
  try {
    const rows = await db.query(
      `SELECT id, categoria, conteudo, criado_em FROM insights_memoria_negocio ORDER BY id DESC LIMIT 40`
    );
    return (rows || []).map(r => ({
      id: Number(r.id),
      categoria: r.categoria || 'geral',
      conteudo: r.conteudo || '',
      criado_em: r.criado_em || null
    }));
  } catch (_) {
    return [];
  }
}

async function carregarConversasAgrupadas(db) {
  const agrupado = { geral: [], financeiro: [], marketing: [], operacao: [] };
  const esps = ['geral', 'financeiro', 'marketing', 'operacao'];
  try {
    const lists = await Promise.all(esps.map(esp =>
      db.query(
        `SELECT id, especialista, role, mensagem, meta_json, criado_em
         FROM insights_conversas
         WHERE especialista = ?
         ORDER BY id DESC
         LIMIT 20`,
        [esp]
      )
    ));
    esps.forEach((esp, idx) => {
      const rows = (lists[idx] || []).slice().reverse();
      agrupado[esp] = rows.map(r => {
        let meta = {};
        try { meta = JSON.parse(r.meta_json || '{}'); } catch (_) {}
        return {
          id: Number(r.id),
          role: r.role === 'user' ? 'user' : 'assistant',
          text: r.mensagem || '',
          numeros_base: Array.isArray(meta.numeros_base) ? meta.numeros_base : [],
          proximos_passos: Array.isArray(meta.proximos_passos) ? meta.proximos_passos : [],
          texto_pronto: meta.texto_pronto || '',
          criado_em: r.criado_em || null
        };
      });
    });
  } catch (_) {}
  return agrupado;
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

    const [metricas, ultimoPeriodoIaRow, ultimoGeralIaRow, ultimoFallbackRow, histRows, conversas, memoriaNegocio] = await Promise.all([
      coletarMetricasNegocio(db, { periodo }),
      db.queryOne(
        `SELECT * FROM insights_relatorios WHERE periodo = ? AND modelo_utilizado != 'analise-local-estruturada' ORDER BY id DESC LIMIT 1`,
        [periodo]
      ),
      db.queryOne(`SELECT * FROM insights_relatorios WHERE modelo_utilizado != 'analise-local-estruturada' ORDER BY id DESC LIMIT 1`),
      db.queryOne(`SELECT * FROM insights_relatorios ORDER BY id DESC LIMIT 1`),
      db.query(
        `SELECT id, periodo, data_inicio, data_fim, criado_em, analise_json
         FROM insights_relatorios
         ORDER BY id DESC
         LIMIT 6`
      ),
      carregarConversasAgrupadas(db),
      carregarMemoriaNegocio(db)
    ]);

    const ultimoRelatorio = formatarRelatorioRow(ultimoPeriodoIaRow || ultimoGeralIaRow || ultimoFallbackRow);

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
      historico_relatorios: historico,
      conversas,
      memoria_negocio: memoriaNegocio,
      diagnostico_ia: obterDiagnosticoIa()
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
    const [metricas, memoriaNegocio] = await Promise.all([
      coletarMetricasNegocio(db, { periodo }),
      carregarMemoriaNegocio(db)
    ]);
    const aiResult = await gerarAnaliseEstrategica(metricas, { memoriaNegocio });
    if (!aiResult.success || !aiResult.analise) {
      return res.json(503, {
        success: false,
        gerado_por_ia: false,
        message: 'Não foi possível gerar a análise em tempo real agora. Aguarde alguns instantes e tente novamente.',
        erro_detalhe: aiResult.erro_detalhe || '',
        diagnostico_ia: obterDiagnosticoIa()
      });
    }

    const ins = await db.execute(
      `INSERT INTO insights_relatorios (periodo, data_inicio, data_fim, metricas_json, analise_json, modelo_utilizado)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        metricas.periodo,
        metricas.data_inicio,
        metricas.data_fim,
        JSON.stringify(metricas),
        JSON.stringify(aiResult.analise),
        aiResult.modelo_utilizado || ''
      ]
    );

    const savedRow = await db.queryOne('SELECT * FROM insights_relatorios WHERE id = ?', [Number(ins.lastInsertRowid)]);
    return res.json(200, {
      success: true,
      gerado_por_ia: true,
      modelo_utilizado: aiResult.modelo_utilizado || '',
      metricas,
      relatorio: formatarRelatorioRow(savedRow),
      message: 'Análise estratégica concluída em tempo real com os dados atualizados.'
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

    const [metricas, convDbRows, memoriaNegocio, ultimaPesquisa] = await Promise.all([
      coletarMetricasNegocio(db, { periodo }),
      db.query(
        `SELECT role, mensagem FROM insights_conversas WHERE especialista = ? ORDER BY id DESC LIMIT 10`,
        [cleanEspecialista]
      ),
      carregarMemoriaNegocio(db),
      cleanEspecialista === 'marketing'
        ? db.queryOne(`SELECT * FROM insights_pesquisas_mercado WHERE contexto = 'marketing' ORDER BY id DESC LIMIT 1`)
        : Promise.resolve(null)
    ]);

    const histDb = (convDbRows || []).slice().reverse().map(r => ({ role: r.role, text: r.mensagem }));
    const histCombinado = histDb.length ? histDb : (Array.isArray(historico) ? historico : []);
    const pesquisaMercado = ultimaPesquisa ? formatarPesquisaMercadoRow(ultimaPesquisa, true) : null;

    const resposta = await responderPerguntaEstrategica(metricas, cleanPergunta, {
      especialista: cleanEspecialista,
      historico: histCombinado,
      pesquisaMercado,
      memoriaNegocio
    });

    if (resposta.gerado_por_ia) {
      await db.execute(
        `INSERT INTO insights_conversas (especialista, role, mensagem, meta_json) VALUES (?, 'user', ?, '{}')`,
        [cleanEspecialista, cleanPergunta]
      );
      await db.execute(
        `INSERT INTO insights_conversas (especialista, role, mensagem, meta_json) VALUES (?, 'assistant', ?, ?)`,
        [
          cleanEspecialista,
          resposta.resposta_direta || '',
          JSON.stringify({
            numeros_base: resposta.numeros_base || [],
            proximos_passos: resposta.proximos_passos || [],
            texto_pronto: resposta.texto_pronto || ''
          })
        ]
      );
    }

    return res.json(200, {
      success: true,
      periodo: metricas.periodo,
      especialista: cleanEspecialista,
      gerado_por_ia: Boolean(resposta.gerado_por_ia),
      modelo_utilizado: resposta.modelo_utilizado || '',
      diagnostico_ia: obterDiagnosticoIa(),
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

function formatarCampanhaRow(row) {
  if (!row) return null;
  let plano = {};
  let checklist = [];
  try { plano = JSON.parse(row.plano_json || '{}'); } catch (_) {}
  try { checklist = JSON.parse(row.checklist_json || '[]'); } catch (_) {}
  return {
    id: Number(row.id),
    plataforma: row.plataforma,
    nome_campanha: row.nome_campanha,
    objetivo: row.objetivo || '',
    orcamento_diario: Number(Number(row.orcamento_diario || 0).toFixed(2)),
    duracao_dias: Number(row.duracao_dias || 7),
    status: row.status || 'rascunho',
    plano,
    checklist: Array.isArray(checklist) ? checklist : [],
    criado_em: row.criado_em,
    atualizado_em: row.atualizado_em
  };
}

/**
 * GET /api/admin/insights/trafego/campanhas
 */
async function listarCampanhasTrafego(req, res) {
  try {
    if (!(await exigirSenhaInsights(req, res))) return;
    const db = getDb();
    await ensureInsightsTables(db);
    const rows = await db.query(
      `SELECT * FROM campanhas_trafego ORDER BY id DESC LIMIT 30`
    );
    return res.json(200, {
      success: true,
      campanhas: (rows || []).map(formatarCampanhaRow)
    });
  } catch (error) {
    console.error('❌ Erro ao listar campanhas de tráfego:', error);
    return res.json(500, { success: false, message: 'Erro ao listar campanhas.', error: error.message });
  }
}

/**
 * POST /api/admin/insights/trafego/gerar
 */
async function gerarCampanhaTrafego(req, res) {
  try {
    if (!(await exigirSenhaInsights(req, res))) return;
    const ip = getClientIpSafe(req);
    const rl = checkBucket(`ins_traf_${ip}`, 20, 10 * 60 * 1000);
    if (!rl.allowed) {
      return res.json(429, { success: false, message: 'Muitas campanhas geradas em sequência. Aguarde instantes.' });
    }

    const db = getDb();
    await ensureInsightsTables(db);

    const {
      periodo = '30d',
      foco = 'dia_fraco',
      orcamento_diario = 35,
      plataforma = 'Meta Ads (Instagram & Facebook)',
      duracao_dias = 7,
      observacao = '',
      forcar_pesquisa = false
    } = req.body || {};

    const [metricas, memoriaNegocio] = await Promise.all([
      coletarMetricasNegocio(db, { periodo }),
      carregarMemoriaNegocio(db)
    ]);
    const pesquisaMercado = await executarPesquisaMercadoRafael(db, metricas, {
      foco,
      observacao,
      forcar: Boolean(forcar_pesquisa)
    });
    const { plano } = await gerarCampanhaTrafegoSubagente(metricas, {
      foco,
      orcamento_diario,
      plataforma,
      duracao_dias,
      observacao,
      pesquisaMercado,
      memoriaNegocio
    });

    const checklist = Array.isArray(plano.checklist_execucao) ? plano.checklist_execucao : [];
    const ins = await db.execute(
      `INSERT INTO campanhas_trafego
       (plataforma, nome_campanha, objetivo, orcamento_diario, duracao_dias, status, plano_json, checklist_json)
       VALUES (?, ?, ?, ?, ?, 'rascunho', ?, ?)`,
      [
        String(plano.plataforma || plataforma),
        String(plano.nome_campanha || 'Campanha Ao Ponto'),
        String(plano.objetivo_plataforma || ''),
        Number(plano.orcamento_diario || orcamento_diario || 35),
        Number(plano.duracao_dias || duracao_dias || 7),
        JSON.stringify(plano),
        JSON.stringify(checklist)
      ]
    );

    const saved = await db.queryOne('SELECT * FROM campanhas_trafego WHERE id = ?', [Number(ins.lastInsertRowid)]);
    return res.json(200, {
      success: true,
      campanha: formatarCampanhaRow(saved),
      pesquisa_mercado: pesquisaMercado,
      message: 'Campanha de tráfego elaborada com base nos dados reais e pesquisa de mercado.'
    });
  } catch (error) {
    console.error('❌ Erro ao gerar campanha de tráfego:', error);
    return res.json(500, { success: false, message: 'Erro ao gerar campanha de tráfego.', error: error.message });
  }
}

/**
 * POST /api/admin/insights/trafego/atualizar
 */
async function atualizarCampanhaTrafego(req, res) {
  try {
    if (!(await exigirSenhaInsights(req, res))) return;
    const db = getDb();
    await ensureInsightsTables(db);

    const { id, status, checklist } = req.body || {};
    if (!id) {
      return res.json(400, { success: false, message: 'ID da campanha é obrigatório.' });
    }

    const atual = await db.queryOne('SELECT * FROM campanhas_trafego WHERE id = ?', [Number(id)]);
    if (!atual) {
      return res.json(404, { success: false, message: 'Campanha não encontrada.' });
    }

    const statusValidos = new Set(['rascunho', 'ativa', 'pausada', 'concluida']);
    const nextStatus = (status && statusValidos.has(String(status).toLowerCase()))
      ? String(status).toLowerCase()
      : atual.status;

    const nextChecklist = Array.isArray(checklist)
      ? JSON.stringify(checklist.map(it => ({ passo: String(it.passo || ''), concluido: Boolean(it.concluido) })))
      : atual.checklist_json;

    await db.execute(
      `UPDATE campanhas_trafego
       SET status = ?, checklist_json = ?, atualizado_em = CURRENT_TIMESTAMP
       WHERE id = ?`,
      [nextStatus, nextChecklist, Number(id)]
    );

    const updated = await db.queryOne('SELECT * FROM campanhas_trafego WHERE id = ?', [Number(id)]);
    return res.json(200, {
      success: true,
      campanha: formatarCampanhaRow(updated),
      message: 'Campanha atualizada.'
    });
  } catch (error) {
    console.error('❌ Erro ao atualizar campanha:', error);
    return res.json(500, { success: false, message: 'Erro ao atualizar campanha.', error: error.message });
  }
}

/**
 * POST /api/admin/insights/trafego/excluir
 */
async function excluirCampanhaTrafego(req, res) {
  try {
    if (!(await exigirSenhaInsights(req, res))) return;
    const db = getDb();
    await ensureInsightsTables(db);

    const { id } = req.body || {};
    if (!id) return res.json(400, { success: false, message: 'ID é obrigatório.' });
    await db.execute('DELETE FROM campanhas_trafego WHERE id = ?', [Number(id)]);
    return res.json(200, { success: true, message: 'Campanha removida.' });
  } catch (error) {
    return res.json(500, { success: false, message: 'Erro ao remover campanha.', error: error.message });
  }
}

/**
 * POST /api/admin/insights/bruno/gerar-escala
 */
async function gerarPropostaEscalaBruno(req, res) {
  try {
    if (!(await exigirSenhaInsights(req, res))) return;
    const ip = getClientIpSafe(req);
    const rl = checkBucket(`ins_bruno_${ip}`, 15, 10 * 60 * 1000);
    if (!rl.allowed) {
      return res.json(429, { success: false, message: 'Aguarde instantes antes de gerar outra escala.' });
    }

    const db = getDb();
    await ensureInsightsTables(db);

    const { data_inicio, media_alvo = 3.5, instrucoes = '' } = req.body || {};
    const memoriaNegocio = await carregarMemoriaNegocio(db);
    const proposta = await elaborarEscalaInteligente(db, { data_inicio, media_alvo, instrucoes, memoriaNegocio });

    return res.json(200, {
      success: true,
      proposta
    });
  } catch (error) {
    console.error('❌ Erro ao elaborar escala pelo Bruno:', error);
    return res.json(500, { success: false, message: 'Erro ao elaborar escala.', error: error.message });
  }
}

/**
 * POST /api/admin/insights/bruno/publicar-escala
 */
async function publicarEscalaBruno(req, res) {
  try {
    if (!(await exigirSenhaInsights(req, res))) return;
    const db = getDb();
    await ensureInsightsTables(db);

    const { data_inicio, alocacoes, substituir_semana = true } = req.body || {};
    if (!Array.isArray(alocacoes) || !alocacoes.length) {
      return res.json(400, { success: false, message: 'Nenhuma alocação fornecida para publicar.' });
    }

    const cleanIni = String(data_inicio || '').trim();
    let cleanFim = '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(cleanIni)) {
      const [y, m, d] = cleanIni.split('-').map(Number);
      const dtFim = new Date(Date.UTC(y, m - 1, d) + 6 * 86400000);
      cleanFim = `${dtFim.getUTCFullYear()}-${String(dtFim.getUTCMonth() + 1).padStart(2, '0')}-${String(dtFim.getUTCDate()).padStart(2, '0')}`;
      if (substituir_semana) {
        await db.execute(
          `DELETE FROM funcionarios_escala
           WHERE data BETWEEN ? AND ? AND status != 'confirmado'`,
          [cleanIni, cleanFim]
        );
      }
    }

    const turnosOk = new Set(['manha', 'noite', 'tarde', 'integral', 'folga']);
    let publicados = 0;

    for (const item of alocacoes) {
      const fid = Number(item && item.funcionario_id);
      const dt = String((item && item.data) || '').trim();
      const tr = String((item && item.turno) || 'noite').trim().toLowerCase();
      const obs = String((item && item.observacao) || '').trim().slice(0, 120);
      if (!fid || !/^\d{4}-\d{2}-\d{2}$/.test(dt) || !turnosOk.has(tr)) continue;

      const jaConfirmado = await db.queryOne(
        `SELECT id, status FROM funcionarios_escala WHERE funcionario_id = ? AND data = ? AND turno = ?`,
        [fid, dt, tr]
      );
      if (jaConfirmado && jaConfirmado.status === 'confirmado') {
        continue;
      }

      const stFinal = tr === 'folga' ? 'folga' : 'escalado';
      await db.execute(
        `INSERT INTO funcionarios_escala
         (funcionario_id, data, turno, status, observacao, confirmacao_funcionario, confirmacao_funcionario_obs, confirmacao_funcionario_em)
         VALUES (?, ?, ?, ?, ?, 'pendente', '', NULL)
         ON CONFLICT(funcionario_id, data, turno) DO UPDATE SET
           status = excluded.status,
           observacao = excluded.observacao,
           confirmacao_funcionario = 'pendente',
           confirmacao_funcionario_obs = '',
           confirmacao_funcionario_em = NULL,
           atualizado_em = CURRENT_TIMESTAMP`,
        [fid, dt, tr, stFinal, obs]
      );
      publicados += 1;
    }

    return res.json(200, {
      success: true,
      publicados,
      data_inicio: cleanIni,
      data_fim: cleanFim,
      message: `Escala publicada com ${publicados} turno(s)! Já visível em /escala e para confirmação no /funcionario.`
    });
  } catch (error) {
    console.error('❌ Erro ao publicar escala pelo Bruno:', error);
    return res.json(500, { success: false, message: 'Erro ao publicar escala.', error: error.message });
  }
}

/**
 * GET /api/admin/insights/rafael/pesquisa
 */
async function obterPesquisaMercadoRafael(req, res) {
  try {
    if (!(await exigirSenhaInsights(req, res))) return;
    const db = getDb();
    await ensureInsightsTables(db);
    const rows = await db.query(
      `SELECT * FROM insights_pesquisas_mercado
       WHERE contexto = 'marketing'
       ORDER BY id DESC
       LIMIT 5`
    );
    const historico = (rows || []).map(r => formatarPesquisaMercadoRow(r, true));
    return res.json(200, {
      success: true,
      pesquisa: historico[0] || null,
      historico
    });
  } catch (error) {
    console.error('❌ Erro ao obter pesquisa de mercado do Rafael:', error);
    return res.json(500, { success: false, message: 'Erro ao carregar pesquisas de mercado.', error: error.message });
  }
}

/**
 * POST /api/admin/insights/rafael/pesquisar
 */
async function executarPesquisaMercadoEndpoint(req, res) {
  try {
    if (!(await exigirSenhaInsights(req, res))) return;
    const ip = getClientIpSafe(req);
    const rl = checkBucket(`ins_pesq_${ip}`, 15, 10 * 60 * 1000);
    if (!rl.allowed) {
      return res.json(429, { success: false, message: 'Muitas pesquisas em sequência. Aguarde instantes.' });
    }

    const db = getDb();
    await ensureInsightsTables(db);
    const { periodo = '30d', foco = 'dia_fraco', observacao = '' } = req.body || {};
    const metricas = await coletarMetricasNegocio(db, { periodo });
    const pesquisa = await executarPesquisaMercadoRafael(db, metricas, {
      foco,
      observacao,
      forcar: true
    });

    return res.json(200, {
      success: true,
      pesquisa,
      message: pesquisa.pesquisa_web_ativa
        ? 'Pesquisa de mercado em tempo real concluída com fontes verificadas.'
        : 'Pesquisa gerada com dados operacionais internos (busca web indisponível no momento).'
    });
  } catch (error) {
    console.error('❌ Erro ao executar pesquisa de mercado do Rafael:', error);
    return res.json(500, { success: false, message: 'Erro ao pesquisar mercado.', error: error.message });
  }
}

/**
 * POST /api/admin/insights/conversas/limpar
 */
async function limparConversaInsights(req, res) {
  try {
    if (!(await exigirSenhaInsights(req, res))) return;
    const db = getDb();
    await ensureInsightsTables(db);
    const { especialista } = req.body || {};
    const valid = new Set(['geral', 'financeiro', 'marketing', 'operacao']);
    if (especialista && valid.has(String(especialista).toLowerCase())) {
      await db.execute(`DELETE FROM insights_conversas WHERE especialista = ?`, [String(especialista).toLowerCase()]);
    } else {
      await db.execute(`DELETE FROM insights_conversas`);
    }
    return res.json(200, { success: true, message: 'Histórico de conversa limpo.' });
  } catch (error) {
    return res.json(500, { success: false, message: 'Erro ao limpar conversa.', error: error.message });
  }
}

/**
 * GET /api/admin/insights/memoria
 */
async function listarMemoriaNegocio(req, res) {
  try {
    if (!(await exigirSenhaInsights(req, res))) return;
    const db = getDb();
    await ensureInsightsTables(db);
    const itens = await carregarMemoriaNegocio(db);
    return res.json(200, { success: true, memoria: itens });
  } catch (error) {
    return res.json(500, { success: false, message: 'Erro ao listar fatos operacionais.', error: error.message });
  }
}

/**
 * POST /api/admin/insights/memoria/salvar
 */
async function salvarMemoriaNegocio(req, res) {
  try {
    if (!(await exigirSenhaInsights(req, res))) return;
    const db = getDb();
    await ensureInsightsTables(db);
    const { categoria = 'geral', conteudo } = req.body || {};
    const cleanConteudo = String(conteudo || '').trim().slice(0, 400);
    if (cleanConteudo.length < 4) {
      return res.json(400, { success: false, message: 'Descreva o fato ou regra operacional (mín. 4 caracteres).' });
    }
    const catsOk = new Set(['geral', 'financeiro', 'marketing', 'operacao']);
    const cleanCat = catsOk.has(String(categoria).toLowerCase()) ? String(categoria).toLowerCase() : 'geral';
    await db.execute(
      `INSERT INTO insights_memoria_negocio (categoria, conteudo) VALUES (?, ?)`,
      [cleanCat, cleanConteudo]
    );
    const itens = await carregarMemoriaNegocio(db);
    return res.json(200, { success: true, memoria: itens, message: 'Regra/fato operacional salvo para todos os especialistas.' });
  } catch (error) {
    return res.json(500, { success: false, message: 'Erro ao salvar fato operacional.', error: error.message });
  }
}

/**
 * POST /api/admin/insights/memoria/excluir
 */
async function excluirMemoriaNegocio(req, res) {
  try {
    if (!(await exigirSenhaInsights(req, res))) return;
    const db = getDb();
    await ensureInsightsTables(db);
    const { id } = req.body || {};
    if (!id) return res.json(400, { success: false, message: 'ID é obrigatório.' });
    await db.execute(`DELETE FROM insights_memoria_negocio WHERE id = ?`, [Number(id)]);
    const itens = await carregarMemoriaNegocio(db);
    return res.json(200, { success: true, memoria: itens, message: 'Fato removido.' });
  } catch (error) {
    return res.json(500, { success: false, message: 'Erro ao remover fato.', error: error.message });
  }
}

/**
 * GET /api/admin/insights/diagnostico-ia
 */
async function obterDiagnosticoIaEndpoint(req, res) {
  try {
    if (!(await exigirSenhaInsights(req, res))) return;
    return res.json(200, {
      success: true,
      diagnostico: obterDiagnosticoIa()
    });
  } catch (error) {
    return res.json(500, { success: false, message: 'Erro ao consultar diagnóstico.', error: error.message });
  }
}

module.exports = {
  ensureInsightsTables,
  verificarSenhaInsights,
  obterDashboardInsights,
  gerarRelatorioInsights,
  perguntarInsights,
  limparConversaInsights,
  listarMemoriaNegocio,
  salvarMemoriaNegocio,
  excluirMemoriaNegocio,
  obterDiagnosticoIaEndpoint,
  obterPesquisaMercadoRafael,
  executarPesquisaMercadoEndpoint,
  listarCampanhasTrafego,
  gerarCampanhaTrafego,
  atualizarCampanhaTrafego,
  excluirCampanhaTrafego,
  gerarPropostaEscalaBruno,
  publicarEscalaBruno
};
