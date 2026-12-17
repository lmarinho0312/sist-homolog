const crypto = require('crypto');
const config = require('../config/env');
const { getDb } = require('../database/db');
const adminController = require('./adminController');
const { comparePassword } = require('../utils/password');
const { verificarTokenAdm, verificarSenhaAdm } = require('../utils/admAuth');
const { parseBoletoCode, hojeBrasilia } = require('../utils/boletoParser');
const { extrairDadosBoleto } = require('../services/boletoAiService');

let checkRateLimit, getClientIp;
try {
  ({ checkRateLimit, getClientIp } = require('../utils/rateLimiter'));
} catch (_) {
  checkRateLimit = () => ({ allowed: true, remaining: 999, resetMs: 0 });
  getClientIp = (req) => req?.headers?.['x-forwarded-for']?.split(',')[0]?.trim() || req?.socket?.remoteAddress || 'unknown';
}

let financeiroTablesReady = false;
let financeiroTablesPromise = null;

const CONTAS_PAGAR_EXTRA_COLUMNS = [
  ['cnpj_fornecedor', "TEXT DEFAULT ''"],
  ['pagador', "TEXT DEFAULT ''"],
  ['numero_documento', "TEXT DEFAULT ''"],
  ['nosso_numero', "TEXT DEFAULT ''"],
  ['data_emissao', "TEXT DEFAULT ''"],
  ['valor_nominal', 'REAL DEFAULT NULL'],
  ['desconto', 'REAL DEFAULT 0'],
  ['juros_multa', 'REAL DEFAULT 0'],
  ['agencia_codigo_beneficiario', "TEXT DEFAULT ''"],
  ['instrucoes_pagamento', "TEXT DEFAULT ''"],
  ['forma_pagamento_sugerida', "TEXT DEFAULT ''"]
];

async function ensureFinanceiroTables(db) {
  if (financeiroTablesReady) return;
  if (financeiroTablesPromise) return financeiroTablesPromise;

  financeiroTablesPromise = (async () => {
    const statements = [
      `CREATE TABLE IF NOT EXISTS contas_pagar (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        fornecedor TEXT NOT NULL,
        cnpj_fornecedor TEXT DEFAULT '',
        pagador TEXT DEFAULT '',
        descricao TEXT DEFAULT '',
        categoria TEXT NOT NULL DEFAULT 'Fornecedores / Insumos',
        numero_documento TEXT DEFAULT '',
        nosso_numero TEXT DEFAULT '',
        data_emissao TEXT DEFAULT '',
        valor_nominal REAL DEFAULT NULL,
        desconto REAL DEFAULT 0,
        juros_multa REAL DEFAULT 0,
        valor REAL NOT NULL,
        data_vencimento TEXT NOT NULL,
        codigo_barras TEXT DEFAULT '',
        linha_digitavel TEXT DEFAULT '',
        codigo_pix TEXT DEFAULT '',
        banco TEXT DEFAULT '',
        agencia_codigo_beneficiario TEXT DEFAULT '',
        instrucoes_pagamento TEXT DEFAULT '',
        forma_pagamento_sugerida TEXT DEFAULT '',
        status TEXT NOT NULL DEFAULT 'pendente',
        forma_pagamento TEXT DEFAULT '',
        origem_leitura TEXT NOT NULL DEFAULT 'manual',
        observacao TEXT DEFAULT '',
        pago_em DATETIME DEFAULT NULL,
        criado_em DATETIME DEFAULT CURRENT_TIMESTAMP,
        atualizado_em DATETIME DEFAULT CURRENT_TIMESTAMP
      )`,
      `CREATE INDEX IF NOT EXISTS idx_contas_pagar_status_venc ON contas_pagar(status, data_vencimento)`,
      `CREATE INDEX IF NOT EXISTS idx_contas_pagar_barras ON contas_pagar(codigo_barras)`,
      `CREATE TABLE IF NOT EXISTS boletos_rascunhos (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        nome_arquivo TEXT DEFAULT '',
        mime_type TEXT DEFAULT '',
        status TEXT NOT NULL DEFAULT 'processando',
        dados_json TEXT DEFAULT '{}',
        validacao_matematica INTEGER NOT NULL DEFAULT 0,
        avisos_json TEXT DEFAULT '[]',
        duplicado INTEGER NOT NULL DEFAULT 0,
        conta_existente_json TEXT DEFAULT '',
        modelo_utilizado TEXT DEFAULT '',
        erro_msg TEXT DEFAULT '',
        criado_em DATETIME DEFAULT CURRENT_TIMESTAMP,
        atualizado_em DATETIME DEFAULT CURRENT_TIMESTAMP
      )`,
      `CREATE INDEX IF NOT EXISTS idx_boletos_rascunhos_status ON boletos_rascunhos(status, criado_em DESC)`,
      `CREATE TABLE IF NOT EXISTS fornecedores_favoritos (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        cnpj_normalizado TEXT DEFAULT '',
        nome_normalizado TEXT NOT NULL,
        fornecedor TEXT NOT NULL,
        cnpj_fornecedor TEXT DEFAULT '',
        categoria TEXT NOT NULL DEFAULT 'Fornecedores / Insumos',
        banco TEXT DEFAULT '',
        codigo_pix TEXT DEFAULT '',
        forma_pagamento_sugerida TEXT DEFAULT '',
        criado_em DATETIME DEFAULT CURRENT_TIMESTAMP,
        atualizado_em DATETIME DEFAULT CURRENT_TIMESTAMP
      )`,
      `CREATE INDEX IF NOT EXISTS idx_forn_fav_cnpj ON fornecedores_favoritos(cnpj_normalizado)`,
      `CREATE INDEX IF NOT EXISTS idx_forn_fav_nome ON fornecedores_favoritos(nome_normalizado)`
    ];

    for (const sql of statements) {
      await db.execute(sql);
    }

    // Migração segura para bancos existentes criados antes da inclusão dos detalhes completos
    const colsRows = await db.query('PRAGMA table_info(contas_pagar)');
    const existentes = new Set((colsRows || []).map(r => String(r.name || '').toLowerCase()));
    for (const [colName, colDef] of CONTAS_PAGAR_EXTRA_COLUMNS) {
      if (!existentes.has(colName.toLowerCase())) {
        await db.execute(`ALTER TABLE contas_pagar ADD COLUMN ${colName} ${colDef}`);
      }
    }

    financeiroTablesReady = true;
  })().catch((err) => {
    financeiroTablesPromise = null;
    throw err;
  });

  return financeiroTablesPromise;
}

function timingSafeEqualStr(aStr, bStr) {
  const a = Buffer.from(String(aStr || ''), 'utf8');
  const b = Buffer.from(String(bStr || ''), 'utf8');
  return a.length > 0 && a.length === b.length && crypto.timingSafeEqual(a, b);
}

/**
 * Valida a senha do módulo Financeiro de forma compatível com ambas as arquiteturas:
 * - se adminController.validarSenhaGestaoMotoboys existir, delega a ela;
 * - caso contrário (homolog/main), valida contra ADMIN_MOTOBOYS_PASSWORD, SENHA_GESTAO_MOTOBOYS ou usuarios_admin.
 */
async function validarSenhaFinanceiro(req, senhaInformada) {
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
 * Exige senha secundária (mesmo mecanismo da aba Motoboys).
 * IMPORTANTE: responde 403 (nunca 401) quando bloqueado, para não deslogar o Admin no interceptor do front-end.
 */
async function exigirSenhaFinanceiro(req, res) {
  if (await verificarTokenAdm(req, getDb())) {
    return true;
  }

  if (req.auth && req.auth.role !== 'admin') {
    res.json(403, { success: false, message: 'Acesso restrito à administração.' });
    return false;
  }

  const headerPass = req.headers['x-financeiro-pass'];
  const bodyPass = req.body && req.body.senha_admin;
  const senha = headerPass !== undefined ? headerPass : bodyPass;

  if (!(await validarSenhaFinanceiro(req, senha))) {
    res.json(403, {
      success: false,
      locked: true,
      message: 'Acesso bloqueado. Informe a senha do módulo Financeiro.'
    });
    return false;
  }

  return true;
}

function parseIsoDateUtcMs(isoStr) {
  const m = String(isoStr || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

function calcularSituacaoConta(conta, hojeStr) {
  if (conta.status === 'pago') {
    return { situacao: 'pago', dias_restantes: null };
  }
  const vencMs = parseIsoDateUtcMs(conta.data_vencimento);
  const hojeMs = parseIsoDateUtcMs(hojeStr);
  if (vencMs === null || hojeMs === null) {
    return { situacao: 'futuro', dias_restantes: null };
  }

  const diffDays = Math.round((vencMs - hojeMs) / 86400000);
  if (diffDays < 0) return { situacao: 'atrasado', dias_restantes: diffDays };
  if (diffDays === 0) return { situacao: 'hoje', dias_restantes: 0 };
  if (diffDays <= 7) return { situacao: 'proximo', dias_restantes: diffDays };
  return { situacao: 'futuro', dias_restantes: diffDays };
}

function normalizarNumeroOpcional(val, fallback = null) {
  if (val === null || val === undefined || val === '') return fallback;
  const num = Number(String(val).replace(',', '.'));
  if (!Number.isFinite(num) || num < 0) return fallback;
  return Number(num.toFixed(2));
}

async function buscarBoletoDuplicado(db, codigoBarras, linhaDigitavel, excluirId = null) {
  const barLimpo = String(codigoBarras || '').replace(/\D/g, '');
  const linhaLimpa = String(linhaDigitavel || '').replace(/\D/g, '');
  if (!barLimpo && !linhaLimpa) return null;

  const params = [];
  const conds = [];
  if (barLimpo) {
    conds.push(`codigo_barras = ?`);
    params.push(barLimpo);
  }
  if (linhaLimpa) {
    conds.push(`REPLACE(REPLACE(REPLACE(linha_digitavel, '.', ''), ' ', ''), '-', '') = ?`);
    params.push(linhaLimpa);
  }

  let sql = `SELECT id, fornecedor, valor, data_vencimento, status FROM contas_pagar WHERE (${conds.join(' OR ')})`;
  if (excluirId) {
    sql += ` AND id != ?`;
    params.push(Number(excluirId));
  }
  sql += ` LIMIT 1`;

  return db.queryOne(sql, params);
}

/**
 * GET /api/admin/financeiro/alertas
 * Retorna apenas contagens não-sensíveis para badge visual.
 */
async function obterAlertasFinanceiro(req, res) {
  try {
    const db = getDb();
    await ensureFinanceiroTables(db);

    const hojeStr = hojeBrasilia();
    const pendentes = await db.query(
      `SELECT data_vencimento FROM contas_pagar WHERE status = 'pendente'`
    );

    let atrasados = 0;
    let vence_hoje = 0;
    let proximos_7_dias = 0;

    for (const row of pendentes || []) {
      const { situacao } = calcularSituacaoConta({ status: 'pendente', data_vencimento: row.data_vencimento }, hojeStr);
      if (situacao === 'atrasado') atrasados++;
      else if (situacao === 'hoje') vence_hoje++;
      else if (situacao === 'proximo') proximos_7_dias++;
    }

    return res.json(200, {
      success: true,
      hoje: hojeStr,
      atrasados,
      vence_hoje,
      proximos_7_dias,
      total_urgentes: atrasados + vence_hoje,
      total_pendentes: (pendentes || []).length,
      ai_habilitada: Boolean(String(config.GEMINI_API_KEY || '').trim())
    });
  } catch (error) {
    console.error('❌ Erro ao obter alertas financeiros:', error);
    return res.json(500, { success: false, message: 'Erro ao obter alertas financeiros.' });
  }
}

/**
 * POST /api/admin/financeiro/verificar-senha
 */
async function verificarSenhaFinanceiro(req, res) {
  try {
    const rl = checkRateLimit(`admin:verify-financeiro:${getClientIp(req)}`, 10, 5 * 60 * 1000);
    if (!rl.allowed) {
      return res.json(429, { success: false, message: 'Muitas tentativas. Aguarde alguns minutos e tente novamente.' });
    }
    if (req.auth && req.auth.role !== 'admin') {
      return res.json(403, { success: false, message: 'Acesso restrito à administração.' });
    }
    const { senha } = req.body || {};
    if (!(await validarSenhaFinanceiro(req, senha))) {
      return res.json(401, { success: false, message: 'Senha incorreta para o módulo Financeiro.' });
    }
    return res.json(200, { success: true, message: 'Acesso financeiro liberado!' });
  } catch (error) {
    return res.json(500, { success: false, message: 'Erro ao validar senha.', error: error.message });
  }
}

function normalizarCnpjDigits(v) {
  const digits = String(v || '').replace(/\D/g, '');
  return (digits.length === 11 || digits.length === 14) ? digits : '';
}

function normalizarNomeFornecedor(v) {
  return String(v || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

async function buscarFornecedorFavorito(db, cnpj, fornecedor) {
  const cnpjNorm = normalizarCnpjDigits(cnpj);
  if (cnpjNorm) {
    const byCnpj = await db.queryOne(
      'SELECT * FROM fornecedores_favoritos WHERE cnpj_normalizado = ? LIMIT 1',
      [cnpjNorm]
    );
    if (byCnpj) return byCnpj;
  }
  const nomeNorm = normalizarNomeFornecedor(fornecedor);
  if (nomeNorm) {
    const byNome = await db.queryOne(
      'SELECT * FROM fornecedores_favoritos WHERE nome_normalizado = ? LIMIT 1',
      [nomeNorm]
    );
    if (byNome) return byNome;
  }
  return null;
}

async function upsertFornecedorFavorito(db, dados) {
  const fornecedor = String(dados?.fornecedor || '').trim();
  if (!fornecedor) return null;

  const cnpjFornecedor = String(dados?.cnpj_fornecedor || '').trim();
  const cnpjNorm = normalizarCnpjDigits(cnpjFornecedor);
  const nomeNorm = normalizarNomeFornecedor(fornecedor);
  const categoria = String(dados?.categoria || 'Fornecedores / Insumos').trim() || 'Fornecedores / Insumos';
  const banco = String(dados?.banco || '').trim();
  const codigoPix = String(dados?.codigo_pix || '').trim();
  const formaSugerida = String(dados?.forma_pagamento_sugerida || '').trim();

  const existente = await buscarFornecedorFavorito(db, cnpjFornecedor, fornecedor);
  if (existente) {
    await db.execute(
      `UPDATE fornecedores_favoritos
       SET cnpj_normalizado = CASE WHEN ? != '' THEN ? ELSE cnpj_normalizado END,
           nome_normalizado = ?,
           fornecedor = ?,
           cnpj_fornecedor = CASE WHEN ? != '' THEN ? ELSE cnpj_fornecedor END,
           categoria = ?,
           banco = CASE WHEN ? != '' THEN ? ELSE banco END,
           codigo_pix = CASE WHEN ? != '' THEN ? ELSE codigo_pix END,
           forma_pagamento_sugerida = CASE WHEN ? != '' THEN ? ELSE forma_pagamento_sugerida END,
           atualizado_em = CURRENT_TIMESTAMP
       WHERE id = ?`,
      [
        cnpjNorm, cnpjNorm,
        nomeNorm,
        fornecedor,
        cnpjFornecedor, cnpjFornecedor,
        categoria,
        banco, banco,
        codigoPix, codigoPix,
        formaSugerida, formaSugerida,
        Number(existente.id)
      ]
    );
    return db.queryOne('SELECT * FROM fornecedores_favoritos WHERE id = ?', [Number(existente.id)]);
  }

  const resInsert = await db.execute(
    `INSERT INTO fornecedores_favoritos
     (cnpj_normalizado, nome_normalizado, fornecedor, cnpj_fornecedor, categoria, banco, codigo_pix, forma_pagamento_sugerida)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [cnpjNorm, nomeNorm, fornecedor, cnpjFornecedor, categoria, banco, codigoPix, formaSugerida]
  );
  return db.queryOne('SELECT * FROM fornecedores_favoritos WHERE id = ?', [Number(resInsert.lastInsertRowid)]);
}

/**
 * GET /api/admin/financeiro/contas
 */
async function listarContasPagar(req, res) {
  try {
    if (!(await exigirSenhaFinanceiro(req, res))) return;

    const db = getDb();
    await ensureFinanceiroTables(db);

    const hojeStr = hojeBrasilia();
    const mesAtualPrefix = hojeStr.slice(0, 7);

    const [rows, favoritos] = await Promise.all([
      db.query(
        `SELECT * FROM contas_pagar
         ORDER BY CASE status WHEN 'pendente' THEN 0 ELSE 1 END, data_vencimento ASC, id DESC`
      ),
      db.query('SELECT * FROM fornecedores_favoritos ORDER BY fornecedor ASC')
    ]);

    const favByCnpj = new Map();
    const favByNome = new Map();
    for (const f of favoritos || []) {
      if (f.cnpj_normalizado) favByCnpj.set(String(f.cnpj_normalizado), f);
      if (f.nome_normalizado) favByNome.set(String(f.nome_normalizado), f);
    }

    const kpis = {
      atrasados_qtd: 0,
      atrasados_valor: 0,
      hoje_qtd: 0,
      hoje_valor: 0,
      proximos_qtd: 0,
      proximos_valor: 0,
      pendente_total_qtd: 0,
      pendente_total_valor: 0,
      pago_mes_qtd: 0,
      pago_mes_valor: 0
    };

    const contas = (rows || []).map((c) => {
      const { situacao, dias_restantes } = calcularSituacaoConta(c, hojeStr);
      const valorNum = Number(c.valor || 0);

      if (c.status === 'pendente') {
        kpis.pendente_total_qtd++;
        kpis.pendente_total_valor += valorNum;
        if (situacao === 'atrasado') {
          kpis.atrasados_qtd++;
          kpis.atrasados_valor += valorNum;
        } else if (situacao === 'hoje') {
          kpis.hoje_qtd++;
          kpis.hoje_valor += valorNum;
        } else if (situacao === 'proximo') {
          kpis.proximos_qtd++;
          kpis.proximos_valor += valorNum;
        }
      } else if (c.status === 'pago') {
        const refPago = String(c.pago_em || c.data_vencimento || '');
        if (refPago.startsWith(mesAtualPrefix) || String(c.data_vencimento || '').startsWith(mesAtualPrefix)) {
          kpis.pago_mes_qtd++;
          kpis.pago_mes_valor += valorNum;
        }
      }

      const cnpjDigits = normalizarCnpjDigits(c.cnpj_fornecedor);
      const nomeNorm = normalizarNomeFornecedor(c.fornecedor);
      const favMatch = (cnpjDigits && favByCnpj.get(cnpjDigits)) || favByNome.get(nomeNorm) || null;

      return {
        ...c,
        valor: valorNum,
        valor_nominal: c.valor_nominal !== null && c.valor_nominal !== undefined ? Number(c.valor_nominal) : null,
        desconto: Number(c.desconto || 0),
        juros_multa: Number(c.juros_multa || 0),
        situacao,
        dias_restantes,
        is_favorito: Boolean(favMatch),
        favorito_id: favMatch ? Number(favMatch.id) : null
      };
    });

    for (const k of ['atrasados_valor', 'hoje_valor', 'proximos_valor', 'pendente_total_valor', 'pago_mes_valor']) {
      kpis[k] = Number(kpis[k].toFixed(2));
    }

    const rascunhos = await listarRascunhosPendentesDb(db);

    return res.json(200, {
      success: true,
      hoje: hojeStr,
      ai_habilitada: Boolean(String(config.GEMINI_API_KEY || '').trim()),
      kpis,
      contas,
      rascunhos,
      fornecedores_favoritos: favoritos || []
    });
  } catch (error) {
    console.error('❌ Erro ao listar contas a pagar:', error);
    return res.json(500, { success: false, message: 'Erro ao listar contas a pagar.' });
  }
}

/**
 * POST /api/admin/financeiro/decodificar-codigo
 */
async function decodificarCodigoBoleto(req, res) {
  try {
    if (!(await exigirSenhaFinanceiro(req, res))) return;

    const db = getDb();
    await ensureFinanceiroTables(db);

    const { codigo } = req.body || {};
    const parsed = parseBoletoCode(codigo);
    if (!parsed.valido) {
      return res.json(400, { success: false, message: parsed.erro || 'Código de boleto inválido.', parsed });
    }

    const duplicado = await buscarBoletoDuplicado(db, parsed.codigo_barras, parsed.linha_digitavel);
    return res.json(200, {
      success: true,
      parsed,
      duplicado: Boolean(duplicado),
      conta_existente: duplicado || null
    });
  } catch (error) {
    console.error('❌ Erro ao decodificar código de boleto:', error);
    return res.json(500, { success: false, message: 'Erro ao decodificar código do boleto.' });
  }
}

/**
 * Helper compartilhado de validação e inserção em contas_pagar.
 */
async function inserirContaNoBanco(db, body = {}) {
  const fornecedor = String(body.fornecedor || '').trim();
  const valor = Number(String(body.valor ?? '').replace(',', '.'));
  const dataVencimento = String(body.data_vencimento || '').trim();

  if (!fornecedor) {
    return { ok: false, status: 400, message: 'Informe o fornecedor / beneficiário.' };
  }
  if (!Number.isFinite(valor) || valor <= 0) {
    return { ok: false, status: 400, message: 'Informe um valor válido maior que zero.' };
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dataVencimento)) {
    return { ok: false, status: 400, message: 'Informe uma data de vencimento válida (AAAA-MM-DD).' };
  }

  let codigoBarras = String(body.codigo_barras || '').replace(/\D/g, '');
  let linhaDigitavel = String(body.linha_digitavel || '').trim();
  let banco = String(body.banco || '').trim();

  const candidato = codigoBarras || linhaDigitavel;
  if (candidato) {
    const parsed = parseBoletoCode(candidato);
    if (parsed.valido) {
      codigoBarras = parsed.codigo_barras;
      linhaDigitavel = parsed.linha_digitavel_formatada || parsed.linha_digitavel;
      if (!banco && parsed.banco_nome) banco = parsed.banco_nome;
    }
  }

  if (!body.ignorar_duplicado) {
    const duplicado = await buscarBoletoDuplicado(db, codigoBarras, linhaDigitavel);
    if (duplicado) {
      return {
        ok: false,
        status: 409,
        duplicado: true,
        conta_existente: duplicado,
        message: `Já existe um boleto cadastrado para este código (${duplicado.fornecedor} - Venc. ${duplicado.data_vencimento}).`
      };
    }
  }

  const cnpjFornecedor = String(body.cnpj_fornecedor || '').trim();
  const pagador = String(body.pagador || '').trim();
  const descricao = String(body.descricao || '').trim();
  const categoria = String(body.categoria || 'Fornecedores / Insumos').trim() || 'Fornecedores / Insumos';
  const numeroDocumento = String(body.numero_documento || '').trim();
  const nossoNumero = String(body.nosso_numero || '').trim();
  const dataEmissao = String(body.data_emissao || '').trim();
  const desconto = normalizarNumeroOpcional(body.desconto, 0) || 0;
  const jurosMulta = normalizarNumeroOpcional(body.juros_multa, 0) || 0;
  const valorFinal = Number(valor.toFixed(2));
  const valorNominal = normalizarNumeroOpcional(
    body.valor_nominal,
    desconto === 0 && jurosMulta === 0 ? valorFinal : null
  );
  const codigoPix = String(body.codigo_pix || '').trim();
  const agenciaBeneficiario = String(body.agencia_codigo_beneficiario || '').trim();
  const instrucoesPagamento = String(body.instrucoes_pagamento || '').trim();
  const formaPagamentoSugerida = String(body.forma_pagamento_sugerida || '').trim();
  const origemLeitura = ['camera', 'linha', 'ia_upload', 'manual'].includes(body.origem_leitura)
    ? body.origem_leitura
    : 'manual';
  const observacao = String(body.observacao || '').trim();

  const result = await db.execute(
    `INSERT INTO contas_pagar
     (fornecedor, cnpj_fornecedor, pagador, descricao, categoria,
      numero_documento, nosso_numero, data_emissao, valor_nominal, desconto, juros_multa,
      valor, data_vencimento, codigo_barras, linha_digitavel, codigo_pix, banco,
      agencia_codigo_beneficiario, instrucoes_pagamento, forma_pagamento_sugerida,
      status, origem_leitura, observacao)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pendente', ?, ?)`,
    [
      fornecedor, cnpjFornecedor, pagador, descricao, categoria,
      numeroDocumento, nossoNumero, dataEmissao, valorNominal, desconto, jurosMulta,
      valorFinal, dataVencimento, codigoBarras, linhaDigitavel, codigoPix, banco,
      agenciaBeneficiario, instrucoesPagamento, formaPagamentoSugerida,
      origemLeitura, observacao
    ]
  );

  const conta = await db.queryOne('SELECT * FROM contas_pagar WHERE id = ?', [Number(result.lastInsertRowid)]);
  return { ok: true, conta };
}

function safeJsonParse(raw, fallback) {
  try {
    if (!raw) return fallback;
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function mapearRascunhoRow(r) {
  return {
    id: Number(r.id),
    nome_arquivo: r.nome_arquivo || '',
    mime_type: r.mime_type || '',
    status: r.status || 'processando',
    dados: safeJsonParse(r.dados_json, {}),
    validacao_matematica: Boolean(Number(r.validacao_matematica)),
    avisos: safeJsonParse(r.avisos_json, []),
    duplicado: Boolean(Number(r.duplicado)),
    conta_existente: safeJsonParse(r.conta_existente_json, null),
    modelo_utilizado: r.modelo_utilizado || '',
    erro_msg: r.erro_msg || '',
    criado_em: r.criado_em || null,
    atualizado_em: r.atualizado_em || null
  };
}

async function listarRascunhosPendentesDb(db) {
  // Se uma leitura ficou presa em 'processando' por mais de 3 min (ex: timeout de função), expira com erro claro
  await db.execute(
    `UPDATE boletos_rascunhos
     SET status = 'erro',
         erro_msg = 'Tempo limite excedido ao processar leitura (tente reenviar o arquivo).',
         atualizado_em = CURRENT_TIMESTAMP
     WHERE status = 'processando'
       AND DATETIME(criado_em) <= DATETIME('now', '-3 minutes')`
  );

  const rows = await db.query(
    `SELECT * FROM boletos_rascunhos
     WHERE status IN ('processando', 'pronto', 'erro')
     ORDER BY id DESC`
  );
  return (rows || []).map(mapearRascunhoRow);
}

/**
 * POST /api/admin/financeiro/ler-boleto
 * Persiste um rascunho na tabela boletos_rascunhos antes mesmo da chamada à IA,
 * garantindo que o resultado fique salvo para conferência mesmo se o usuário sair da página.
 */
async function lerBoletoUpload(req, res) {
  let db = null;
  let rascunhoId = null;

  try {
    if (!(await exigirSenhaFinanceiro(req, res))) return;

    db = getDb();
    await ensureFinanceiroTables(db);

    const { arquivo_base64, mime_type, nome_arquivo, auto_salvar } = req.body || {};

    const insertDraft = await db.execute(
      `INSERT INTO boletos_rascunhos (nome_arquivo, mime_type, status)
       VALUES (?, ?, 'processando')`,
      [String(nome_arquivo || '').slice(0, 180), String(mime_type || '').slice(0, 80)]
    );
    rascunhoId = Number(insertDraft.lastInsertRowid) || null;

    const resultado = await extrairDadosBoleto({ arquivo_base64, mime_type, nome_arquivo });
    if (!resultado.success) {
      if (rascunhoId) {
        if (resultado.ai_not_configured) {
          await db.execute('DELETE FROM boletos_rascunhos WHERE id = ?', [rascunhoId]);
        } else {
          await db.execute(
            `UPDATE boletos_rascunhos
             SET status = 'erro', erro_msg = ?, atualizado_em = CURRENT_TIMESTAMP
             WHERE id = ?`,
            [String(resultado.message || 'Falha ao ler arquivo do boleto.'), rascunhoId]
          );
        }
      }
      const status = resultado.ai_not_configured ? 503 : 400;
      return res.json(status, { ...resultado, rascunho_id: rascunhoId });
    }

    const favReconhecidoRow = await buscarFornecedorFavorito(
      db,
      resultado.dados.cnpj_fornecedor,
      resultado.dados.fornecedor
    );
    let fornecedorReconhecido = null;
    if (favReconhecidoRow) {
      resultado.dados.fornecedor = favReconhecidoRow.fornecedor;
      if (favReconhecidoRow.categoria) resultado.dados.categoria = favReconhecidoRow.categoria;
      if (!resultado.dados.cnpj_fornecedor && favReconhecidoRow.cnpj_fornecedor) {
        resultado.dados.cnpj_fornecedor = favReconhecidoRow.cnpj_fornecedor;
      }
      if (!resultado.dados.codigo_pix && favReconhecidoRow.codigo_pix) {
        resultado.dados.codigo_pix = favReconhecidoRow.codigo_pix;
      }
      resultado.dados.is_favorito = true;
      fornecedorReconhecido = {
        id: Number(favReconhecidoRow.id),
        fornecedor: favReconhecidoRow.fornecedor,
        cnpj_fornecedor: favReconhecidoRow.cnpj_fornecedor,
        categoria: favReconhecidoRow.categoria
      };
    }

    const duplicado = await buscarBoletoDuplicado(
      db,
      resultado.dados.codigo_barras,
      resultado.dados.linha_digitavel
    );

    if (auto_salvar === true && !duplicado) {
      const dados = { ...resultado.dados };
      const temCamposMinimos = Boolean(
        String(dados.fornecedor || '').trim() &&
        Number(dados.valor) > 0 &&
        /^\d{4}-\d{2}-\d{2}$/.test(String(dados.data_vencimento || '').trim())
      );

      if (temCamposMinimos) {
        if (!resultado.validacao_matematica) {
          dados.observacao = dados.observacao
            ? `${dados.observacao} [Conferir dados importados]`
            : '[Conferir dados importados]';
        }
        const salvo = await inserirContaNoBanco(db, dados);
        if (salvo.ok) {
          if (rascunhoId) {
            await db.execute(
              `UPDATE boletos_rascunhos
               SET status = 'confirmado',
                   dados_json = ?,
                   validacao_matematica = ?,
                   avisos_json = ?,
                   modelo_utilizado = ?,
                   atualizado_em = CURRENT_TIMESTAMP
               WHERE id = ?`,
              [
                JSON.stringify(resultado.dados || {}),
                resultado.validacao_matematica ? 1 : 0,
                JSON.stringify(resultado.avisos || []),
                String(resultado.modelo_utilizado || ''),
                rascunhoId
              ]
            );
          }
          return res.json(201, {
            ...resultado,
            rascunho_id: rascunhoId,
            auto_salvo: true,
            duplicado: false,
            conta: salvo.conta,
            message: 'Boleto lido e registrado automaticamente!'
          });
        }
      }
    }

    if (rascunhoId) {
      await db.execute(
        `UPDATE boletos_rascunhos
         SET status = 'pronto',
             dados_json = ?,
             validacao_matematica = ?,
             avisos_json = ?,
             duplicado = ?,
             conta_existente_json = ?,
             modelo_utilizado = ?,
             erro_msg = '',
             atualizado_em = CURRENT_TIMESTAMP
         WHERE id = ?`,
        [
          JSON.stringify(resultado.dados || {}),
          resultado.validacao_matematica ? 1 : 0,
          JSON.stringify(resultado.avisos || []),
          duplicado ? 1 : 0,
          duplicado ? JSON.stringify(duplicado) : '',
          String(resultado.modelo_utilizado || ''),
          rascunhoId
        ]
      );
    }

    return res.json(200, {
      ...resultado,
      rascunho_id: rascunhoId,
      auto_salvo: false,
      duplicado: Boolean(duplicado),
      conta_existente: duplicado || null,
      fornecedor_reconhecido: fornecedorReconhecido
    });
  } catch (error) {
    console.error('❌ Erro ao ler boleto por upload:', error);
    if (db && rascunhoId) {
      try {
        await db.execute(
          `UPDATE boletos_rascunhos
           SET status = 'erro', erro_msg = ?, atualizado_em = CURRENT_TIMESTAMP
           WHERE id = ?`,
          [String(error.message || 'Erro ao processar arquivo do boleto.'), rascunhoId]
        );
      } catch {}
    }
    return res.json(500, { success: false, rascunho_id: rascunhoId, message: 'Erro ao processar arquivo do boleto.' });
  }
}

/**
 * POST /api/admin/financeiro/contas/criar
 */
async function criarContaPagar(req, res) {
  try {
    if (!(await exigirSenhaFinanceiro(req, res))) return;

    const db = getDb();
    await ensureFinanceiroTables(db);

    const body = req.body || {};
    if (!String(body.categoria || '').trim()) {
      const fav = await buscarFornecedorFavorito(db, body.cnpj_fornecedor, body.fornecedor);
      if (fav && fav.categoria) body.categoria = fav.categoria;
    }

    const salvo = await inserirContaNoBanco(db, body);
    if (!salvo.ok) {
      return res.json(salvo.status, {
        success: false,
        duplicado: Boolean(salvo.duplicado),
        conta_existente: salvo.conta_existente || null,
        message: salvo.message
      });
    }

    if (body.favoritar_fornecedor === true) {
      await upsertFornecedorFavorito(db, salvo.conta);
    }

    const rascunhoId = Number(body.rascunho_id);
    if (rascunhoId > 0) {
      await db.execute(
        `UPDATE boletos_rascunhos
         SET status = 'confirmado', atualizado_em = CURRENT_TIMESTAMP
         WHERE id = ?`,
        [rascunhoId]
      );
    }

    return res.json(201, {
      success: true,
      message: 'Conta a pagar registrada com sucesso!',
      conta: salvo.conta
    });
  } catch (error) {
    console.error('❌ Erro ao criar conta a pagar:', error);
    return res.json(500, { success: false, message: 'Erro ao salvar conta a pagar.' });
  }
}

/**
 * GET /api/admin/financeiro/rascunhos
 */
async function listarRascunhosBoletos(req, res) {
  try {
    if (!(await exigirSenhaFinanceiro(req, res))) return;
    const db = getDb();
    await ensureFinanceiroTables(db);
    const rascunhos = await listarRascunhosPendentesDb(db);
    return res.json(200, { success: true, rascunhos });
  } catch (error) {
    console.error('❌ Erro ao listar rascunhos de boletos:', error);
    return res.json(500, { success: false, message: 'Erro ao listar leituras pendentes.' });
  }
}

/**
 * POST /api/admin/financeiro/rascunhos/descartar
 */
async function descartarRascunhoBoleto(req, res) {
  try {
    if (!(await exigirSenhaFinanceiro(req, res))) return;
    const db = getDb();
    await ensureFinanceiroTables(db);

    const body = req.body || {};
    if (body.todos === true) {
      await db.execute(
        `UPDATE boletos_rascunhos
         SET status = 'descartado', atualizado_em = CURRENT_TIMESTAMP
         WHERE status IN ('processando', 'pronto', 'erro')`
      );
      return res.json(200, { success: true, message: 'Leituras pendentes descartadas.' });
    }

    const id = Number(body.id || req.query?.id);
    if (!id) {
      return res.json(400, { success: false, message: 'ID da leitura é obrigatório.' });
    }

    await db.execute(
      `UPDATE boletos_rascunhos
       SET status = 'descartado', atualizado_em = CURRENT_TIMESTAMP
       WHERE id = ?`,
      [id]
    );
    return res.json(200, { success: true, message: 'Leitura descartada.' });
  } catch (error) {
    console.error('❌ Erro ao descartar leitura:', error);
    return res.json(500, { success: false, message: 'Erro ao descartar leitura.' });
  }
}

/**
 * POST /api/admin/financeiro/contas/atualizar
 */
async function atualizarContaPagar(req, res) {
  try {
    if (!(await exigirSenhaFinanceiro(req, res))) return;

    const db = getDb();
    await ensureFinanceiroTables(db);

    const body = req.body || {};
    const id = Number(body.id);
    if (!id) {
      return res.json(400, { success: false, message: 'ID da conta é obrigatório.' });
    }

    const atual = await db.queryOne('SELECT * FROM contas_pagar WHERE id = ?', [id]);
    if (!atual) {
      return res.json(404, { success: false, message: 'Conta não encontrada.' });
    }

    const fornecedor = String(body.fornecedor || atual.fornecedor).trim();
    const valor = body.valor !== undefined ? Number(String(body.valor).replace(',', '.')) : Number(atual.valor);
    const dataVencimento = String(body.data_vencimento || atual.data_vencimento).trim();

    if (!fornecedor || !Number.isFinite(valor) || valor <= 0 || !/^\d{4}-\d{2}-\d{2}$/.test(dataVencimento)) {
      return res.json(400, { success: false, message: 'Fornecedor, valor (> 0) e data de vencimento válidos são obrigatórios.' });
    }

    const cnpjFornecedor = body.cnpj_fornecedor !== undefined ? String(body.cnpj_fornecedor).trim() : (atual.cnpj_fornecedor || '');
    const pagador = body.pagador !== undefined ? String(body.pagador).trim() : (atual.pagador || '');
    const descricao = body.descricao !== undefined ? String(body.descricao).trim() : atual.descricao;
    const categoria = body.categoria !== undefined ? String(body.categoria).trim() : atual.categoria;
    const numeroDocumento = body.numero_documento !== undefined ? String(body.numero_documento).trim() : (atual.numero_documento || '');
    const nossoNumero = body.nosso_numero !== undefined ? String(body.nosso_numero).trim() : (atual.nosso_numero || '');
    const dataEmissao = body.data_emissao !== undefined ? String(body.data_emissao).trim() : (atual.data_emissao || '');
    const valorNominal = body.valor_nominal !== undefined ? normalizarNumeroOpcional(body.valor_nominal, null) : atual.valor_nominal;
    const desconto = body.desconto !== undefined ? (normalizarNumeroOpcional(body.desconto, 0) || 0) : Number(atual.desconto || 0);
    const jurosMulta = body.juros_multa !== undefined ? (normalizarNumeroOpcional(body.juros_multa, 0) || 0) : Number(atual.juros_multa || 0);
    const linhaDigitavel = body.linha_digitavel !== undefined ? String(body.linha_digitavel).trim() : atual.linha_digitavel;
    const codigoBarras = body.codigo_barras !== undefined ? String(body.codigo_barras).replace(/\D/g, '') : atual.codigo_barras;
    const codigoPix = body.codigo_pix !== undefined ? String(body.codigo_pix).trim() : atual.codigo_pix;
    const banco = body.banco !== undefined ? String(body.banco).trim() : atual.banco;
    const agenciaBeneficiario = body.agencia_codigo_beneficiario !== undefined ? String(body.agencia_codigo_beneficiario).trim() : (atual.agencia_codigo_beneficiario || '');
    const instrucoesPagamento = body.instrucoes_pagamento !== undefined ? String(body.instrucoes_pagamento).trim() : (atual.instrucoes_pagamento || '');
    const formaPagamentoSugerida = body.forma_pagamento_sugerida !== undefined ? String(body.forma_pagamento_sugerida).trim() : (atual.forma_pagamento_sugerida || '');
    const observacao = body.observacao !== undefined ? String(body.observacao).trim() : atual.observacao;

    await db.execute(
      `UPDATE contas_pagar
       SET fornecedor = ?, cnpj_fornecedor = ?, pagador = ?, descricao = ?, categoria = ?,
           numero_documento = ?, nosso_numero = ?, data_emissao = ?, valor_nominal = ?, desconto = ?, juros_multa = ?,
           valor = ?, data_vencimento = ?, codigo_barras = ?, linha_digitavel = ?, codigo_pix = ?, banco = ?,
           agencia_codigo_beneficiario = ?, instrucoes_pagamento = ?, forma_pagamento_sugerida = ?, observacao = ?,
           atualizado_em = CURRENT_TIMESTAMP
       WHERE id = ?`,
      [
        fornecedor, cnpjFornecedor, pagador, descricao, categoria,
        numeroDocumento, nossoNumero, dataEmissao, valorNominal, desconto, jurosMulta,
        Number(valor.toFixed(2)), dataVencimento, codigoBarras, linhaDigitavel, codigoPix, banco,
        agenciaBeneficiario, instrucoesPagamento, formaPagamentoSugerida, observacao,
        id
      ]
    );

    const conta = await db.queryOne('SELECT * FROM contas_pagar WHERE id = ?', [id]);
    if (body.favoritar_fornecedor === true) {
      await upsertFornecedorFavorito(db, conta);
    } else if (body.favoritar_fornecedor === false) {
      const favExistente = await buscarFornecedorFavorito(db, conta.cnpj_fornecedor, conta.fornecedor);
      if (favExistente) {
        await db.execute('DELETE FROM fornecedores_favoritos WHERE id = ?', [Number(favExistente.id)]);
      }
    }
    return res.json(200, { success: true, message: 'Conta atualizada com sucesso!', conta });
  } catch (error) {
    console.error('❌ Erro ao atualizar conta a pagar:', error);
    return res.json(500, { success: false, message: 'Erro ao atualizar conta a pagar.' });
  }
}

/**
 * POST /api/admin/financeiro/contas/pagar
 */
async function alternarPagamentoConta(req, res) {
  try {
    if (!(await exigirSenhaFinanceiro(req, res))) return;

    const db = getDb();
    await ensureFinanceiroTables(db);

    const body = req.body || {};
    const id = Number(body.id);
    const status = body.status === 'pendente' ? 'pendente' : 'pago';
    const formaPagamento = String(body.forma_pagamento || '').trim();

    if (!id) {
      return res.json(400, { success: false, message: 'ID inválido.' });
    }

    const atual = await db.queryOne('SELECT * FROM contas_pagar WHERE id = ?', [id]);
    if (!atual) {
      return res.json(404, { success: false, message: 'Conta não encontrada.' });
    }

    if (status === 'pago') {
      await db.execute(
        `UPDATE contas_pagar
         SET status = 'pago', forma_pagamento = ?, pago_em = CURRENT_TIMESTAMP, atualizado_em = CURRENT_TIMESTAMP
         WHERE id = ?`,
        [formaPagamento || atual.forma_pagamento || atual.forma_pagamento_sugerida || 'Boleto / PIX', id]
      );
    } else {
      await db.execute(
        `UPDATE contas_pagar
         SET status = 'pendente', pago_em = NULL, atualizado_em = CURRENT_TIMESTAMP
         WHERE id = ?`,
        [id]
      );
    }

    const conta = await db.queryOne('SELECT * FROM contas_pagar WHERE id = ?', [id]);
    return res.json(200, {
      success: true,
      message: status === 'pago' ? 'Pagamento confirmado!' : 'Conta reaberta como pendente.',
      conta
    });
  } catch (error) {
    console.error('❌ Erro ao alterar pagamento da conta:', error);
    return res.json(500, { success: false, message: 'Erro ao alterar status da conta.' });
  }
}

/**
 * POST /api/admin/financeiro/contas/excluir
 */
async function excluirContaPagar(req, res) {
  try {
    if (!(await exigirSenhaFinanceiro(req, res))) return;

    const db = getDb();
    await ensureFinanceiroTables(db);

    const id = Number((req.body && req.body.id) || req.query?.id);
    if (!id) {
      return res.json(400, { success: false, message: 'ID inválido.' });
    }

    await db.execute('DELETE FROM contas_pagar WHERE id = ?', [id]);
    return res.json(200, { success: true, message: 'Conta excluída.' });
  } catch (error) {
    console.error('❌ Erro ao excluir conta a pagar:', error);
    return res.json(500, { success: false, message: 'Erro ao excluir conta.' });
  }
}

/**
 * POST /api/admin/financeiro/favoritos/alternar
 */
async function alternarFavoritoFornecedor(req, res) {
  try {
    if (!(await exigirSenhaFinanceiro(req, res))) return;

    const db = getDb();
    await ensureFinanceiroTables(db);

    const body = req.body || {};
    let dados = body;

    if (body.conta_id) {
      const conta = await db.queryOne('SELECT * FROM contas_pagar WHERE id = ?', [Number(body.conta_id)]);
      if (!conta) {
        return res.json(404, { success: false, message: 'Conta não encontrada.' });
      }
      dados = conta;
    }

    const fornecedor = String(dados.fornecedor || '').trim();
    const cnpjFornecedor = String(dados.cnpj_fornecedor || '').trim();
    if (!fornecedor && !normalizarCnpjDigits(cnpjFornecedor)) {
      return res.json(400, { success: false, message: 'Fornecedor ou CNPJ é obrigatório.' });
    }

    const existente = await buscarFornecedorFavorito(db, cnpjFornecedor, fornecedor);
    if (existente) {
      await db.execute('DELETE FROM fornecedores_favoritos WHERE id = ?', [Number(existente.id)]);
      return res.json(200, {
        success: true,
        favorito: false,
        message: 'Fornecedor removido dos favoritos.'
      });
    }

    const saved = await upsertFornecedorFavorito(db, dados);
    return res.json(200, {
      success: true,
      favorito: true,
      fornecedor_favorito: saved,
      message: 'Fornecedor salvo nos favoritos.'
    });
  } catch (error) {
    console.error('❌ Erro ao alternar fornecedor favorito:', error);
    return res.json(500, { success: false, message: 'Erro ao atualizar favorito.' });
  }
}

module.exports = {
  ensureFinanceiroTables,
  obterAlertasFinanceiro,
  verificarSenhaFinanceiro,
  listarContasPagar,
  decodificarCodigoBoleto,
  lerBoletoUpload,
  listarRascunhosBoletos,
  descartarRascunhoBoleto,
  criarContaPagar,
  atualizarContaPagar,
  alternarPagamentoConta,
  excluirContaPagar,
  alternarFavoritoFornecedor
};
