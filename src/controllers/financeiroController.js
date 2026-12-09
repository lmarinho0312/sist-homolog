const crypto = require('crypto');
const config = require('../config/env');
const { getDb } = require('../database/db');
const adminController = require('./adminController');
const { comparePassword } = require('../utils/password');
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
      `CREATE INDEX IF NOT EXISTS idx_contas_pagar_barras ON contas_pagar(codigo_barras)`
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
 * Exige senha secundária (mesmo mecanismo da aba Motoboys).
 * IMPORTANTE: responde 403 (nunca 401) quando bloqueado, para não deslogar o Admin no interceptor do front-end.
 */
async function exigirSenhaFinanceiro(req, res) {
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

    const rows = await db.query(
      `SELECT * FROM contas_pagar
       ORDER BY CASE status WHEN 'pendente' THEN 0 ELSE 1 END, data_vencimento ASC, id DESC`
    );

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

      return {
        ...c,
        valor: valorNum,
        valor_nominal: c.valor_nominal !== null && c.valor_nominal !== undefined ? Number(c.valor_nominal) : null,
        desconto: Number(c.desconto || 0),
        juros_multa: Number(c.juros_multa || 0),
        situacao,
        dias_restantes
      };
    });

    for (const k of ['atrasados_valor', 'hoje_valor', 'proximos_valor', 'pendente_total_valor', 'pago_mes_valor']) {
      kpis[k] = Number(kpis[k].toFixed(2));
    }

    return res.json(200, {
      success: true,
      hoje: hojeStr,
      ai_habilitada: Boolean(String(config.GEMINI_API_KEY || '').trim()),
      kpis,
      contas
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

/**
 * POST /api/admin/financeiro/ler-boleto
 */
async function lerBoletoUpload(req, res) {
  try {
    if (!(await exigirSenhaFinanceiro(req, res))) return;

    const db = getDb();
    await ensureFinanceiroTables(db);

    const { arquivo_base64, mime_type, nome_arquivo, auto_salvar } = req.body || {};
    const resultado = await extrairDadosBoleto({ arquivo_base64, mime_type, nome_arquivo });
    if (!resultado.success) {
      const status = resultado.ai_not_configured ? 503 : 400;
      return res.json(status, resultado);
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
            ? `${dados.observacao} [Conferir leitura IA]`
            : '[Conferir leitura IA]';
        }
        const salvo = await inserirContaNoBanco(db, dados);
        if (salvo.ok) {
          return res.json(201, {
            ...resultado,
            auto_salvo: true,
            duplicado: false,
            conta: salvo.conta,
            message: 'Boleto lido e registrado automaticamente!'
          });
        }
      }
    }

    return res.json(200, {
      ...resultado,
      auto_salvo: false,
      duplicado: Boolean(duplicado),
      conta_existente: duplicado || null
    });
  } catch (error) {
    console.error('❌ Erro ao ler boleto por upload:', error);
    return res.json(500, { success: false, message: 'Erro ao processar arquivo do boleto.' });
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

    const salvo = await inserirContaNoBanco(db, req.body || {});
    if (!salvo.ok) {
      return res.json(salvo.status, {
        success: false,
        duplicado: Boolean(salvo.duplicado),
        conta_existente: salvo.conta_existente || null,
        message: salvo.message
      });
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

module.exports = {
  ensureFinanceiroTables,
  obterAlertasFinanceiro,
  verificarSenhaFinanceiro,
  listarContasPagar,
  decodificarCodigoBoleto,
  lerBoletoUpload,
  criarContaPagar,
  atualizarContaPagar,
  alternarPagamentoConta,
  excluirContaPagar
};
