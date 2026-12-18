const crypto = require('node:crypto');
const config = require('../config/env');
const { getDb } = require('../database/db');
const { hojeBrasilia } = require('../utils/boletoParser');
const { hashPassword, comparePassword } = require('../utils/password');
const { ensureComprasTables, registrarFaltaInsumoDaCozinha } = require('./comprasController');
const { verificarTokenAdm, verificarSenhaAdm } = require('../utils/admAuth');

const DIAS_SEMANA_ORDEM = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sab'];
const DIAS_SEMANA_LABELS = {
  dom: 'Dom',
  seg: 'Seg',
  ter: 'Ter',
  qua: 'Qua',
  qui: 'Qui',
  sex: 'Sex',
  sab: 'Sáb'
};

const SEED_FUNCIONARIOS_INICIAIS = [
  'Jamal',
  'Jéssica',
  'Guta',
  'Ga',
  'Miguel',
  'Deivid',
  'Júlia'
];

const TURNOS_VALIDOS = new Set(['manha', 'tarde', 'noite', 'integral', 'folga']);
const TURNOS_DIARIA_VALIDOS = new Set(['manha', 'tarde', 'noite', 'integral']);
const STATUS_ESCALA_VALIDOS = new Set(['escalado', 'confirmado', 'falta', 'folga']);

// Cache leve por instância de DB para evitar DDL repetido e ainda suportar troca de DB em testes
let lastDbInstance = null;
let tablesReadyPromise = null;

// Rate limit em memória para tentativas de PIN no App do Funcionário
const pinLoginAttempts = new Map();
const PIN_RATE_WINDOW_MS = 15 * 60 * 1000;
const PIN_RATE_MAX = 25;

function getClientIpSafe(req) {
  const fwd = req && req.headers && req.headers['x-forwarded-for'];
  if (fwd) return String(fwd).split(',')[0].trim();
  return (req && req.socket && req.socket.remoteAddress) || 'unknown';
}

function checkPinRateLimit(ip) {
  const now = Date.now();
  const entry = pinLoginAttempts.get(ip);
  if (!entry || now > entry.resetAt) {
    pinLoginAttempts.set(ip, { count: 1, resetAt: now + PIN_RATE_WINDOW_MS });
    return { allowed: true };
  }
  entry.count += 1;
  if (entry.count > PIN_RATE_MAX) {
    return { allowed: false, resetMs: entry.resetAt - now };
  }
  return { allowed: true };
}

function somarDiasIso(isoDate, dias) {
  const m = String(isoDate || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return '';
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) + (Number(dias) * 86400000);
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

function obterDiaSemanaChave(isoDate) {
  const m = String(isoDate || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return 'seg';
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0));
  return DIAS_SEMANA_ORDEM[d.getUTCDay()] || 'seg';
}

function obterInicioSemanaSegunda(isoDate) {
  const m = String(isoDate || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return isoDate;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0));
  const dow = d.getUTCDay(); // 0=dom, 1=seg ... 6=sab
  const diffParaSegunda = dow === 0 ? -6 : (1 - dow);
  return somarDiasIso(isoDate, diffParaSegunda);
}

function normalizarDataIsoEstrita(val) {
  const s = String(val || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const br = s.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (br) return `${br[3]}-${br[2]}-${br[1]}`;
  return '';
}

function normalizarNumeroNaoNegativo(val, fallback = 0) {
  if (val === null || val === undefined || val === '') return fallback;
  const num = Number(String(val).replace(',', '.'));
  if (!Number.isFinite(num) || num < 0) return fallback;
  return Number(num.toFixed(2));
}

function parseDiasDisponiveis(val, fallbackTodos = true) {
  const validSet = new Set(['seg', 'ter', 'qua', 'qui', 'sex', 'sab', 'dom']);
  let arr = null;
  if (Array.isArray(val)) {
    arr = val;
  } else if (typeof val === 'string' && val.trim()) {
    try {
      const parsed = JSON.parse(val);
      if (Array.isArray(parsed)) arr = parsed;
    } catch (_) {
      arr = val.split(',').map(s => s.trim());
    }
  }
  if (!arr) {
    return fallbackTodos ? ['seg', 'ter', 'qua', 'qui', 'sex', 'sab', 'dom'] : [];
  }
  const clean = [];
  const seen = new Set();
  for (const item of arr) {
    const k = String(item || '').trim().toLowerCase().slice(0, 3);
    if (validSet.has(k) && !seen.has(k)) {
      seen.add(k);
      clean.push(k);
    }
  }
  return clean;
}

function gerarCandidatosTelefone(telefoneInput) {
  const trimmedInput = String(telefoneInput || '').trim();
  const digitsOnly = trimmedInput.replace(/\D/g, '');
  const candidates = new Set();
  if (trimmedInput) {
    candidates.add(trimmedInput);
    candidates.add(trimmedInput.toLowerCase());
  }
  if (digitsOnly) {
    candidates.add(digitsOnly);
    const semZero = digitsOnly.replace(/^0+/, '');
    if (semZero) {
      candidates.add(semZero);
      candidates.add('0' + semZero);
      candidates.add('021' + semZero);
      if (semZero.length === 11) candidates.add(semZero.slice(2));
      if (semZero.length === 10) candidates.add(semZero.slice(2));
      if (semZero.length === 9) {
        candidates.add('21' + semZero);
        candidates.add('021' + semZero);
      }
      if (semZero.length === 8) {
        candidates.add('9' + semZero);
        candidates.add('21' + semZero);
        candidates.add('219' + semZero);
        candidates.add('021' + semZero);
        candidates.add('0219' + semZero);
      }
    }
  }
  return { trimmedInput, digitsOnly, candidates: Array.from(candidates) };
}

function formatarFuncionarioRow(row, statsMap = null) {
  const stats = statsMap && statsMap.get(Number(row.id));
  const temSenha = Boolean(row.senha_hash && String(row.senha_hash).includes(':'));
  return {
    id: Number(row.id),
    nome: row.nome,
    funcao: row.funcao || 'Equipe',
    valor_diaria: Number(Number(row.valor_diaria || 0).toFixed(2)),
    telefone: row.telefone || '',
    chave_pix: row.chave_pix || '',
    tem_senha: temSenha,
    status_acesso: String(row.status_acesso || 'aprovado').toLowerCase(),
    dias_disponiveis: parseDiasDisponiveis(row.dias_disponiveis, true),
    ativo: Number(row.ativo) === 1,
    total_a_pagar: stats ? Number(stats.total_a_pagar.toFixed(2)) : 0,
    diarias_pendentes: stats ? stats.diarias_pendentes : 0,
    criado_em: row.criado_em || null,
    atualizado_em: row.atualizado_em || null
  };
}

async function ensureFuncionariosTables(db) {
  if (lastDbInstance === db && tablesReadyPromise) {
    return tablesReadyPromise;
  }

  lastDbInstance = db;
  tablesReadyPromise = (async () => {
    const statements = [
      `CREATE TABLE IF NOT EXISTS app_bootstrap_flags (
        chave TEXT PRIMARY KEY,
        valor TEXT DEFAULT '',
        criado_em DATETIME DEFAULT CURRENT_TIMESTAMP
      )`,
      `CREATE TABLE IF NOT EXISTS funcionarios (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        nome TEXT NOT NULL UNIQUE COLLATE NOCASE,
        funcao TEXT NOT NULL DEFAULT 'Equipe',
        valor_diaria REAL NOT NULL DEFAULT 0,
        telefone TEXT DEFAULT '',
        chave_pix TEXT DEFAULT '',
        pin_acesso TEXT NOT NULL DEFAULT '',
        senha_hash TEXT DEFAULT '',
        status_acesso TEXT NOT NULL DEFAULT 'aprovado',
        dias_disponiveis TEXT NOT NULL DEFAULT '["seg","ter","qua","qui","sex","sab","dom"]',
        ativo INTEGER NOT NULL DEFAULT 1,
        criado_em DATETIME DEFAULT CURRENT_TIMESTAMP,
        atualizado_em DATETIME DEFAULT CURRENT_TIMESTAMP
      )`,
      `CREATE TABLE IF NOT EXISTS funcionarios_escala (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        funcionario_id INTEGER NOT NULL,
        data TEXT NOT NULL,
        turno TEXT NOT NULL DEFAULT 'noite',
        status TEXT NOT NULL DEFAULT 'escalado',
        observacao TEXT DEFAULT '',
        confirmacao_funcionario TEXT NOT NULL DEFAULT 'pendente',
        confirmacao_funcionario_obs TEXT DEFAULT '',
        confirmacao_funcionario_em DATETIME DEFAULT NULL,
        criado_em DATETIME DEFAULT CURRENT_TIMESTAMP,
        atualizado_em DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(funcionario_id, data, turno),
        FOREIGN KEY (funcionario_id) REFERENCES funcionarios(id) ON DELETE CASCADE
      )`,
      `CREATE TABLE IF NOT EXISTS funcionarios_diarias (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        funcionario_id INTEGER NOT NULL,
        escala_id INTEGER NULL,
        data TEXT NOT NULL,
        turno TEXT NOT NULL DEFAULT 'noite',
        valor_diaria REAL NOT NULL DEFAULT 0,
        bonus REAL NOT NULL DEFAULT 0,
        desconto REAL NOT NULL DEFAULT 0,
        valor_total REAL NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'pendente',
        forma_pagamento TEXT DEFAULT '',
        observacao TEXT DEFAULT '',
        pago_em DATETIME DEFAULT NULL,
        criado_em DATETIME DEFAULT CURRENT_TIMESTAMP,
        atualizado_em DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(funcionario_id, data, turno),
        FOREIGN KEY (funcionario_id) REFERENCES funcionarios(id) ON DELETE CASCADE
      )`,
      `CREATE INDEX IF NOT EXISTS idx_funcionarios_ativo ON funcionarios(ativo, nome)`,
      `CREATE INDEX IF NOT EXISTS idx_func_escala_data ON funcionarios_escala(data)`,
      `CREATE INDEX IF NOT EXISTS idx_func_escala_func_data ON funcionarios_escala(funcionario_id, data)`,
      `CREATE INDEX IF NOT EXISTS idx_func_diarias_data ON funcionarios_diarias(data)`,
      `CREATE INDEX IF NOT EXISTS idx_func_diarias_func_status ON funcionarios_diarias(funcionario_id, status, data)`
    ];

    for (const sql of statements) {
      await db.execute(sql);
    }

    // Migração idempotente para permitir 2 turnos no mesmo dia (Manhã + Noite): UNIQUE(funcionario_id, data, turno)
    const escMeta = await db.queryOne(
      `SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'funcionarios_escala'`
    );
    if (
      escMeta &&
      escMeta.sql &&
      /UNIQUE\s*\(\s*funcionario_id\s*,\s*data\s*\)/i.test(escMeta.sql) &&
      !/funcionario_id\s*,\s*data\s*,\s*turno/i.test(escMeta.sql)
    ) {
      await db.execute(`DROP TABLE IF EXISTS funcionarios_escala_v2`);
      await db.execute(`
        CREATE TABLE funcionarios_escala_v2 (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          funcionario_id INTEGER NOT NULL,
          data TEXT NOT NULL,
          turno TEXT NOT NULL DEFAULT 'noite',
          status TEXT NOT NULL DEFAULT 'escalado',
          observacao TEXT DEFAULT '',
          criado_em DATETIME DEFAULT CURRENT_TIMESTAMP,
          atualizado_em DATETIME DEFAULT CURRENT_TIMESTAMP,
          UNIQUE(funcionario_id, data, turno),
          FOREIGN KEY (funcionario_id) REFERENCES funcionarios(id) ON DELETE CASCADE
        )
      `);
      await db.execute(`
        INSERT OR IGNORE INTO funcionarios_escala_v2 (id, funcionario_id, data, turno, status, observacao, criado_em, atualizado_em)
        SELECT id, funcionario_id, data, turno, status, observacao, criado_em, atualizado_em
        FROM funcionarios_escala
      `);
      await db.execute(`DROP TABLE funcionarios_escala`);
      await db.execute(`ALTER TABLE funcionarios_escala_v2 RENAME TO funcionarios_escala`);
      await db.execute(`CREATE INDEX IF NOT EXISTS idx_func_escala_data ON funcionarios_escala(data)`);
      await db.execute(`CREATE INDEX IF NOT EXISTS idx_func_escala_func_data ON funcionarios_escala(funcionario_id, data)`);
    }

    // Migração aditiva segura: garante colunas de confirmação do funcionário sem tocar nas escalas existentes
    const escCols = await db.query('PRAGMA table_info(funcionarios_escala)');
    const escColsSet = new Set((escCols || []).map(r => String(r.name || '').toLowerCase()));
    const extraEscCols = [
      ['confirmacao_funcionario', "TEXT NOT NULL DEFAULT 'pendente'"],
      ['confirmacao_funcionario_obs', "TEXT DEFAULT ''"],
      ['confirmacao_funcionario_em', 'DATETIME DEFAULT NULL']
    ];
    for (const [colName, colDef] of extraEscCols) {
      if (!escColsSet.has(colName)) {
        await db.execute(`ALTER TABLE funcionarios_escala ADD COLUMN ${colName} ${colDef}`);
      }
    }

    // Migração aditiva segura na tabela funcionarios: adiciona senha_hash e status_acesso sem apagar dados
    const funcCols = await db.query('PRAGMA table_info(funcionarios)');
    const funcColsSet = new Set((funcCols || []).map(r => String(r.name || '').toLowerCase()));
    const extraFuncCols = [
      ['senha_hash', "TEXT DEFAULT ''"],
      ['status_acesso', "TEXT NOT NULL DEFAULT 'aprovado'"]
    ];
    for (const [colName, colDef] of extraFuncCols) {
      if (!funcColsSet.has(colName)) {
        await db.execute(`ALTER TABLE funcionarios ADD COLUMN ${colName} ${colDef}`);
      }
    }

    await ensureComprasTables(db);

    await db.execute(`
      CREATE TABLE IF NOT EXISTS cozinha_avisos (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        funcionario_id INTEGER NOT NULL,
        funcionario_nome TEXT NOT NULL,
        tipo TEXT NOT NULL DEFAULT 'falta_insumo',
        item_nome TEXT DEFAULT '',
        quantidade TEXT DEFAULT '1',
        unidade TEXT DEFAULT 'un',
        categoria TEXT DEFAULT 'Geral',
        urgencia TEXT NOT NULL DEFAULT 'normal',
        mensagem TEXT DEFAULT '',
        compra_item_id INTEGER NULL,
        status TEXT NOT NULL DEFAULT 'novo',
        resposta_admin TEXT DEFAULT '',
        criado_em DATETIME DEFAULT CURRENT_TIMESTAMP,
        atualizado_em DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (funcionario_id) REFERENCES funcionarios(id) ON DELETE CASCADE,
        FOREIGN KEY (compra_item_id) REFERENCES compras_lista(id) ON DELETE SET NULL
      )
    `);
    await db.execute(`CREATE INDEX IF NOT EXISTS idx_cozinha_avisos_status ON cozinha_avisos(status, id DESC)`);
    await db.execute(`CREATE INDEX IF NOT EXISTS idx_cozinha_avisos_func ON cozinha_avisos(funcionario_id, id DESC)`);

    // Seed idempotente dos 7 funcionários iniciais apenas no primeiro bootstrap (sem senha padrão no código)
    const seedFlag = await db.queryOne(
      `SELECT valor FROM app_bootstrap_flags WHERE chave = 'seed_funcionarios_v1'`
    );
    if (!seedFlag) {
      for (const nome of SEED_FUNCIONARIOS_INICIAIS) {
        await db.execute(
          `INSERT OR IGNORE INTO funcionarios (nome, funcao, valor_diaria, telefone, chave_pix, pin_acesso, senha_hash, status_acesso, dias_disponiveis, ativo)
           VALUES (?, 'Equipe', 0, '', '', '', '', 'aprovado', '["seg","ter","qua","qui","sex","sab","dom"]', 1)`,
          [nome]
        );
      }
      await db.execute(
        `INSERT OR IGNORE INTO app_bootstrap_flags (chave, valor) VALUES ('seed_funcionarios_v1', 'ok')`
      );
    }
  })().catch((err) => {
    tablesReadyPromise = null;
    lastDbInstance = null;
    throw err;
  });

  return tablesReadyPromise;
}

function exigirAdminSeAplicavel(req, res) {
  if (req.auth && req.auth.role !== 'admin') {
    res.json(403, { success: false, message: 'Acesso restrito à administração.' });
    return false;
  }
  return true;
}

// ── HMAC Auth para o Aplicativo do Funcionário ───────────────────────────────
function getFuncSecret() {
  return String(config.JWT_SECRET || config.BALCAO_API_SECRET || 'aoponto_func_secret_2026') + ':func_app';
}

function timingSafeEqualStr(aStr, bStr) {
  const a = Buffer.from(String(aStr || ''), 'utf8');
  const b = Buffer.from(String(bStr || ''), 'utf8');
  return a.length > 0 && a.length === b.length && crypto.timingSafeEqual(a, b);
}

function gerarTokenFuncionario(func) {
  const now = Date.now();
  const payloadObj = {
    fid: Number(func.id),
    nome: String(func.nome || ''),
    iat: now,
    exp: now + (30 * 24 * 60 * 60 * 1000)
  };
  const payloadB64 = Buffer.from(JSON.stringify(payloadObj), 'utf8').toString('base64url');
  const sigB64 = crypto
    .createHmac('sha256', getFuncSecret())
    .update(payloadB64)
    .digest('base64url');
  return `${payloadB64}.${sigB64}`;
}

function verificarTokenFuncionario(req) {
  let token = '';
  const authHeader = (req && req.headers && (req.headers.authorization || req.headers.Authorization)) || '';
  if (authHeader && /^Bearer\s+/i.test(authHeader)) {
    token = authHeader.replace(/^Bearer\s+/i, '').trim();
  } else if (req && req.query && req.query.token) {
    token = String(req.query.token).trim();
  }
  if (!token || !token.includes('.')) return null;

  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return null;

  const expectedSig = crypto
    .createHmac('sha256', getFuncSecret())
    .update(payloadB64)
    .digest('base64url');

  if (!timingSafeEqualStr(sigB64, expectedSig)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    if (!parsed || !parsed.fid || !parsed.exp || Date.now() > Number(parsed.exp)) {
      return null;
    }
    return { fid: Number(parsed.fid), nome: String(parsed.nome || '') };
  } catch (_) {
    return null;
  }
}

// ── Filtro de Período de Diárias (compatível com Fechamento) ─────────────────
function construirFiltroDataDiarias({ periodo = 'mes', data_inicio, data_fim }, alias = 'd') {
  const hoje = hojeBrasilia();
  const ontem = somarDiasIso(hoje, -1);
  const inicioSemana = obterInicioSemanaSegunda(hoje);
  const fimSemana = somarDiasIso(inicioSemana, 6);
  const inicioMes = `${hoje.slice(0, 7)}-01`;

  switch (String(periodo || 'mes').toLowerCase()) {
    case 'hoje':
      return { sql: `AND ${alias}.data = ?`, params: [hoje], data_inicio: hoje, data_fim: hoje };
    case 'ontem':
      return { sql: `AND ${alias}.data = ?`, params: [ontem], data_inicio: ontem, data_fim: ontem };
    case 'semana':
      return {
        sql: `AND ${alias}.data >= ? AND ${alias}.data <= ?`,
        params: [inicioSemana, fimSemana],
        data_inicio: inicioSemana,
        data_fim: fimSemana
      };
    case 'mes':
      return { sql: `AND ${alias}.data >= ?`, params: [inicioMes], data_inicio: inicioMes, data_fim: hoje };
    case 'personalizado': {
      let dtIni = normalizarDataIsoEstrita(data_inicio);
      let dtFim = normalizarDataIsoEstrita(data_fim);
      if (dtIni && dtFim) {
        if (dtIni > dtFim) {
          const tmp = dtIni;
          dtIni = dtFim;
          dtFim = tmp;
        }
        return { sql: `AND ${alias}.data BETWEEN ? AND ?`, params: [dtIni, dtFim], data_inicio: dtIni, data_fim: dtFim };
      }
      if (dtIni) return { sql: `AND ${alias}.data >= ?`, params: [dtIni], data_inicio: dtIni, data_fim: '' };
      if (dtFim) return { sql: `AND ${alias}.data <= ?`, params: [dtFim], data_inicio: '', data_fim: dtFim };
      return { sql: '', params: [], data_inicio: '', data_fim: '' };
    }
    case 'todos':
    default:
      return { sql: '', params: [], data_inicio: '', data_fim: '' };
  }
}

// ═════════════════════════════════════════════════════════════════════════════
// 1. GESTÃO DE FUNCIONÁRIOS (ADMIN)
// ═════════════════════════════════════════════════════════════════════════════

/**
 * GET /api/admin/funcionarios
 */
async function listarFuncionarios(req, res) {
  try {
    if (!exigirAdminSeAplicavel(req, res)) return;
    const db = getDb();
    await ensureFuncionariosTables(db);

    const incluirInativos = String((req.query && req.query.incluir_inativos) || '1') !== '0';
    const sqlWhere = incluirInativos ? '' : 'WHERE ativo = 1';

    const [rows, pendentesRows] = await Promise.all([
      db.query(`SELECT * FROM funcionarios ${sqlWhere} ORDER BY ativo DESC, nome ASC`),
      db.query(`
        SELECT funcionario_id,
               COUNT(*) as qtd,
               COALESCE(SUM(valor_total), 0) as total
        FROM funcionarios_diarias
        WHERE status = 'pendente'
        GROUP BY funcionario_id
      `)
    ]);

    const statsMap = new Map();
    for (const p of pendentesRows || []) {
      statsMap.set(Number(p.funcionario_id), {
        diarias_pendentes: Number(p.qtd || 0),
        total_a_pagar: Number(p.total || 0)
      });
    }

    const funcionarios = (rows || []).map(r => formatarFuncionarioRow(r, statsMap));
    const ativos = funcionarios.filter(f => f.ativo).length;
    const pendentes = funcionarios.filter(f => f.status_acesso === 'pendente').length;

    return res.json(200, {
      success: true,
      funcionarios,
      resumo: {
        total: funcionarios.length,
        ativos,
        inativos: funcionarios.length - ativos,
        pendentes
      }
    });
  } catch (error) {
    console.error('❌ Erro ao listar funcionários:', error);
    return res.json(500, { success: false, message: 'Erro ao listar funcionários.', error: error.message });
  }
}

/**
 * POST /api/admin/funcionarios/salvar
 */
async function salvarFuncionario(req, res) {
  try {
    if (!exigirAdminSeAplicavel(req, res)) return;
    const db = getDb();
    await ensureFuncionariosTables(db);

    const {
      id,
      nome,
      funcao,
      valor_diaria,
      telefone,
      chave_pix,
      senha,
      status_acesso,
      dias_disponiveis,
      ativo
    } = req.body || {};

    const cleanNome = String(nome || '').trim();
    if (!cleanNome) {
      return res.json(400, { success: false, message: 'Nome do funcionário é obrigatório.' });
    }

    const cleanFuncao = String(funcao || 'Equipe').trim() || 'Equipe';
    const cleanDiaria = normalizarNumeroNaoNegativo(valor_diaria, 0);
    const rawTel = String(telefone || '').trim();
    const digitsTel = rawTel.replace(/\D/g, '');
    const cleanTelefone = digitsTel.length >= 8 ? digitsTel : rawTel;
    const cleanPix = String(chave_pix || '').trim();
    const cleanAtivo = ativo === undefined ? 1 : (ativo ? 1 : 0);

    const cleanSenha = senha !== undefined && senha !== null ? String(senha) : '';
    if (cleanSenha && cleanSenha.length < 4) {
      return res.json(400, { success: false, message: 'A senha de acesso deve ter pelo menos 4 caracteres.' });
    }

    const validStatusAcesso = new Set(['aprovado', 'pendente', 'bloqueado']);

    if (id) {
      const atual = await db.queryOne('SELECT * FROM funcionarios WHERE id = ?', [Number(id)]);
      if (!atual) {
        return res.json(404, { success: false, message: 'Funcionário não encontrado.' });
      }
      const nextSenhaHash = cleanSenha ? hashPassword(cleanSenha) : (atual.senha_hash || '');
      const nextStatusAcesso = (status_acesso && validStatusAcesso.has(String(status_acesso).toLowerCase()))
        ? String(status_acesso).toLowerCase()
        : (atual.status_acesso || 'aprovado');
      const diasArr = dias_disponiveis !== undefined
        ? parseDiasDisponiveis(dias_disponiveis, false)
        : parseDiasDisponiveis(atual.dias_disponiveis, true);

      try {
        await db.execute(
          `UPDATE funcionarios
           SET nome = ?, funcao = ?, valor_diaria = ?, telefone = ?, chave_pix = ?,
               pin_acesso = '', senha_hash = ?, status_acesso = ?, dias_disponiveis = ?, ativo = ?,
               atualizado_em = CURRENT_TIMESTAMP
           WHERE id = ?`,
          [cleanNome, cleanFuncao, cleanDiaria, cleanTelefone, cleanPix, nextSenhaHash, nextStatusAcesso, JSON.stringify(diasArr), cleanAtivo, Number(id)]
        );
      } catch (err) {
        if (err && err.message && err.message.includes('UNIQUE')) {
          return res.json(409, { success: false, message: 'Já existe um funcionário cadastrado com este nome.' });
        }
        throw err;
      }

      const updated = await db.queryOne('SELECT * FROM funcionarios WHERE id = ?', [Number(id)]);
      return res.json(200, {
        success: true,
        message: `Cadastro de ${cleanNome} atualizado.`,
        funcionario: formatarFuncionarioRow(updated)
      });
    }

    if (digitsTel.length < 8) {
      return res.json(400, { success: false, message: 'Informe um número de telefone válido com DDD para acesso no app.' });
    }
    if (!cleanSenha || cleanSenha.length < 4) {
      return res.json(400, { success: false, message: 'Defina uma senha inicial de acesso (mínimo 4 caracteres).' });
    }

    const telDup = await db.queryOne('SELECT id FROM funcionarios WHERE telefone = ? AND telefone != ""', [cleanTelefone]);
    if (telDup) {
      return res.json(409, { success: false, message: 'Já existe um funcionário cadastrado com este telefone.' });
    }

    const nextSenhaHash = hashPassword(cleanSenha);
    const nextStatusAcesso = (status_acesso && validStatusAcesso.has(String(status_acesso).toLowerCase()))
      ? String(status_acesso).toLowerCase()
      : 'aprovado';
    const diasArr = dias_disponiveis !== undefined
      ? parseDiasDisponiveis(dias_disponiveis, false)
      : ['seg', 'ter', 'qua', 'qui', 'sex', 'sab', 'dom'];

    let insertedId;
    try {
      const result = await db.execute(
        `INSERT INTO funcionarios (nome, funcao, valor_diaria, telefone, chave_pix, pin_acesso, senha_hash, status_acesso, dias_disponiveis, ativo)
         VALUES (?, ?, ?, ?, ?, '', ?, ?, ?, ?)`,
        [cleanNome, cleanFuncao, cleanDiaria, cleanTelefone, cleanPix, nextSenhaHash, nextStatusAcesso, JSON.stringify(diasArr), cleanAtivo]
      );
      insertedId = Number(result.lastInsertRowid);
    } catch (err) {
      if (err && err.message && err.message.includes('UNIQUE')) {
        return res.json(409, { success: false, message: 'Já existe um funcionário cadastrado com este nome.' });
      }
      throw err;
    }

    const created = await db.queryOne('SELECT * FROM funcionarios WHERE id = ?', [insertedId]);
    return res.json(200, {
      success: true,
      message: `${cleanNome} cadastrado com sucesso.`,
      funcionario: formatarFuncionarioRow(created)
    });
  } catch (error) {
    console.error('❌ Erro ao salvar funcionário:', error);
    return res.json(500, { success: false, message: 'Erro ao salvar funcionário.', error: error.message });
  }
}

/**
 * POST /api/admin/funcionarios/aprovar
 */
async function aprovarFuncionarioAdmin(req, res) {
  try {
    if (!exigirAdminSeAplicavel(req, res)) return;
    const db = getDb();
    await ensureFuncionariosTables(db);

    const { id, acao = 'aprovar' } = req.body || {};
    if (!id) {
      return res.json(400, { success: false, message: 'ID do funcionário é obrigatório.' });
    }
    const existing = await db.queryOne('SELECT * FROM funcionarios WHERE id = ?', [Number(id)]);
    if (!existing) {
      return res.json(404, { success: false, message: 'Funcionário não encontrado.' });
    }

    const act = String(acao || 'aprovar').toLowerCase();
    if (act === 'rejeitar') {
      await db.execute(
        `UPDATE funcionarios SET status_acesso = 'bloqueado', ativo = 0, atualizado_em = CURRENT_TIMESTAMP WHERE id = ?`,
        [Number(id)]
      );
    } else if (act === 'bloquear') {
      await db.execute(
        `UPDATE funcionarios SET status_acesso = 'bloqueado', atualizado_em = CURRENT_TIMESTAMP WHERE id = ?`,
        [Number(id)]
      );
    } else {
      await db.execute(
        `UPDATE funcionarios SET status_acesso = 'aprovado', ativo = 1, atualizado_em = CURRENT_TIMESTAMP WHERE id = ?`,
        [Number(id)]
      );
    }

    const updated = await db.queryOne('SELECT * FROM funcionarios WHERE id = ?', [Number(id)]);
    return res.json(200, {
      success: true,
      funcionario: formatarFuncionarioRow(updated),
      message: act === 'aprovar' ? `Acesso de ${existing.nome} aprovado!` : `Acesso de ${existing.nome} bloqueado.`
    });
  } catch (error) {
    console.error('❌ Erro ao aprovar/bloquear funcionário:', error);
    return res.json(500, { success: false, message: 'Erro ao atualizar aprovação.', error: error.message });
  }
}

/**
 * POST /api/admin/funcionarios/excluir
 */
async function excluirFuncionario(req, res) {
  try {
    if (!exigirAdminSeAplicavel(req, res)) return;
    const db = getDb();
    await ensureFuncionariosTables(db);

    const { id, permanente = false, reativar = false } = req.body || {};
    if (!id) {
      return res.json(400, { success: false, message: 'ID do funcionário é obrigatório.' });
    }

    const funcId = Number(id);
    const func = await db.queryOne('SELECT * FROM funcionarios WHERE id = ?', [funcId]);
    if (!func) {
      return res.json(404, { success: false, message: 'Funcionário não encontrado.' });
    }

    if (reativar) {
      await db.execute('UPDATE funcionarios SET ativo = 1, atualizado_em = CURRENT_TIMESTAMP WHERE id = ?', [funcId]);
      return res.json(200, { success: true, message: `${func.nome} reativado.` });
    }

    if (permanente) {
      const cnt = await db.queryOne('SELECT COUNT(*) as total FROM funcionarios_diarias WHERE funcionario_id = ?', [funcId]);
      if (cnt && Number(cnt.total) === 0) {
        await db.execute('DELETE FROM funcionarios WHERE id = ?', [funcId]);
        return res.json(200, { success: true, message: `${func.nome} excluído definitivamente.` });
      }
    }

    await db.execute('UPDATE funcionarios SET ativo = 0, atualizado_em = CURRENT_TIMESTAMP WHERE id = ?', [funcId]);
    return res.json(200, {
      success: true,
      message: `${func.nome} marcado como inativo (histórico de diárias preservado).`
    });
  } catch (error) {
    console.error('❌ Erro ao excluir funcionário:', error);
    return res.json(500, { success: false, message: 'Erro ao atualizar funcionário.', error: error.message });
  }
}

// ═════════════════════════════════════════════════════════════════════════════
// 2. MÓDULO ESCALA (SEMANAL & DISPONIBILIDADE)
// ═════════════════════════════════════════════════════════════════════════════

/**
 * GET /api/admin/escala?data_inicio=YYYY-MM-DD&data_fim=YYYY-MM-DD
 */
async function obterEscala(req, res) {
  try {
    if (!exigirAdminSeAplicavel(req, res)) return;
    const db = getDb();
    await ensureFuncionariosTables(db);

    const hoje = hojeBrasilia();
    let dtInicio = normalizarDataIsoEstrita(req.query && req.query.data_inicio) || obterInicioSemanaSegunda(hoje);
    let dtFim = normalizarDataIsoEstrita(req.query && req.query.data_fim) || somarDiasIso(dtInicio, 6);

    if (dtInicio > dtFim) {
      const tmp = dtInicio;
      dtInicio = dtFim;
      dtFim = tmp;
    }

    // Construir lista de dias (limite máximo de 31 dias por segurança)
    const dias = [];
    let cursor = dtInicio;
    for (let i = 0; i < 31 && cursor <= dtFim; i++) {
      const dow = obterDiaSemanaChave(cursor);
      dias.push({
        data: cursor,
        dia_semana: dow,
        label_curto: DIAS_SEMANA_LABELS[dow] || dow,
        label_data: `${cursor.slice(8, 10)}/${cursor.slice(5, 7)}`,
        is_hoje: cursor === hoje
      });
      cursor = somarDiasIso(cursor, 1);
    }

    const [funcsRows, escalaRows, diariasRows] = await Promise.all([
      db.query(`SELECT * FROM funcionarios WHERE ativo = 1 ORDER BY nome ASC`),
      db.query(
        `SELECT e.*,
                f.nome as funcionario_nome,
                f.funcao as funcionario_funcao,
                f.valor_diaria as funcionario_valor_diaria
         FROM funcionarios_escala e
         JOIN funcionarios f ON e.funcionario_id = f.id
         WHERE e.data BETWEEN ? AND ?
         ORDER BY e.data ASC,
                  CASE e.turno WHEN 'manha' THEN 1 WHEN 'tarde' THEN 2 WHEN 'noite' THEN 3 WHEN 'integral' THEN 4 ELSE 5 END ASC,
                  f.nome ASC`,
        [dtInicio, dtFim]
      ),
      db.query(
        `SELECT id, funcionario_id, data, turno, status, valor_total
         FROM funcionarios_diarias
         WHERE data BETWEEN ? AND ?`,
        [dtInicio, dtFim]
      )
    ]);

    const funcionarios = (funcsRows || []).map(r => formatarFuncionarioRow(r));
    const diariasMap = new Map();
    for (const d of diariasRows || []) {
      const key = `${d.funcionario_id}:${d.data}:${d.turno}`;
      diariasMap.set(key, {
        id: Number(d.id),
        turno: d.turno,
        status: d.status,
        valor_total: Number(d.valor_total || 0)
      });
    }

    const alocacoes = (escalaRows || []).map(e => {
      const diariaRef = diariasMap.get(`${e.funcionario_id}:${e.data}:${e.turno}`) || null;
      const valDiaria = Number(Number(e.funcionario_valor_diaria || 0).toFixed(2));
      return {
        id: Number(e.id),
        funcionario_id: Number(e.funcionario_id),
        funcionario_nome: e.funcionario_nome,
        funcionario_funcao: e.funcionario_funcao || 'Equipe',
        valor_diaria: valDiaria,
        data: e.data,
        turno: e.turno,
        status: e.status,
        observacao: e.observacao || '',
        confirmacao_funcionario: e.confirmacao_funcionario || 'pendente',
        confirmacao_funcionario_obs: e.confirmacao_funcionario_obs || '',
        confirmacao_funcionario_em: e.confirmacao_funcionario_em || null,
        diaria_gerada: diariaRef
      };
    });

    const resumoPorDia = {};
    for (const d of dias) {
      resumoPorDia[d.data] = {
        manha_qtd: 0,
        noite_qtd: 0,
        escalados: 0,
        confirmados: 0,
        pagos_qtd: 0,
        folgas: 0,
        faltas: 0,
        custo_previsto: 0,
        custo_confirmado: 0
      };
    }

    const porFuncSemanaMap = new Map();
    for (const f of funcionarios) {
      porFuncSemanaMap.set(f.id, {
        funcionario_id: f.id,
        nome: f.nome,
        funcao: f.funcao,
        valor_diaria: f.valor_diaria,
        turnos_escalados: 0,
        turnos_confirmados: 0,
        custo_previsto: 0,
        custo_confirmado: 0
      });
    }

    let totalAlocacoesAtivas = 0;
    let totalTurnosPagos = 0;
    let totalConfirmados = 0;
    let totalPendentesEscala = 0;
    let funcConfirmados = 0;
    let funcRecusados = 0;
    let funcAguardando = 0;
    let custoPrevistoSemana = 0;
    let custoConfirmadoSemana = 0;
    const paresTurnoAtivos = new Set();

    for (const a of alocacoes) {
      const bucket = resumoPorDia[a.data];
      if (!bucket) continue;

      if (a.turno === 'folga' || a.status === 'folga') {
        bucket.folgas += 1;
        continue;
      }
      if (a.status === 'falta') {
        bucket.faltas += 1;
        continue;
      }

      totalAlocacoesAtivas += 1;
      bucket.escalados += 1;
      paresTurnoAtivos.add(`${a.data}:${a.turno}`);
      if (a.turno === 'manha') bucket.manha_qtd += 1;
      else if (a.turno === 'noite') bucket.noite_qtd += 1;

      if (a.confirmacao_funcionario === 'confirmado') funcConfirmados += 1;
      else if (a.confirmacao_funcionario === 'recusado') funcRecusados += 1;
      else if (a.status === 'escalado') funcAguardando += 1;

      const fAgg = porFuncSemanaMap.get(a.funcionario_id);
      if (fAgg) fAgg.turnos_escalados += 1;

      const valPrev = a.valor_diaria > 0 ? a.valor_diaria : 0;
      if (valPrev > 0) {
        totalTurnosPagos += 1;
        bucket.pagos_qtd += 1;
        bucket.custo_previsto = Number((bucket.custo_previsto + valPrev).toFixed(2));
        custoPrevistoSemana = Number((custoPrevistoSemana + valPrev).toFixed(2));
        if (fAgg) fAgg.custo_previsto = Number((fAgg.custo_previsto + valPrev).toFixed(2));
      }

      if (a.status === 'confirmado') {
        totalConfirmados += 1;
        bucket.confirmados += 1;
        const valConf = a.diaria_gerada ? Number(a.diaria_gerada.valor_total || 0) : 0;
        bucket.custo_confirmado = Number((bucket.custo_confirmado + valConf).toFixed(2));
        custoConfirmadoSemana = Number((custoConfirmadoSemana + valConf).toFixed(2));
        if (fAgg) {
          fAgg.turnos_confirmados += 1;
          fAgg.custo_confirmado = Number((fAgg.custo_confirmado + valConf).toFixed(2));
        }
      } else {
        totalPendentesEscala += 1;
      }
    }

    const mediaPessoasPorTurno = dias.length > 0
      ? Number((totalAlocacoesAtivas / (dias.length * 2)).toFixed(2))
      : 0;

    return res.json(200, {
      success: true,
      hoje,
      data_inicio: dtInicio,
      data_fim: dtFim,
      dias,
      funcionarios,
      alocacoes,
      resumo_por_dia: resumoPorDia,
      resumo_semana: {
        total_alocacoes_ativas: totalAlocacoesAtivas,
        total_turnos_pagos: totalTurnosPagos,
        total_confirmados: totalConfirmados,
        total_pendentes_escala: totalPendentesEscala,
        func_confirmados: funcConfirmados,
        func_recusados: funcRecusados,
        func_aguardando: funcAguardando,
        turnos_com_escala: paresTurnoAtivos.size,
        media_pessoas_por_turno: mediaPessoasPorTurno,
        custo_previsto_semana: custoPrevistoSemana,
        custo_confirmado_semana: custoConfirmadoSemana,
        por_funcionario_semana: Array.from(porFuncSemanaMap.values())
      }
    });
  } catch (error) {
    console.error('❌ Erro ao carregar escala:', error);
    return res.json(500, { success: false, message: 'Erro ao carregar escala.', error: error.message });
  }
}

/**
 * POST /api/admin/escala/salvar
 */
async function salvarEscalaItem(req, res) {
  try {
    if (!exigirAdminSeAplicavel(req, res)) return;
    const db = getDb();
    await ensureFuncionariosTables(db);

    const { escala_id, funcionario_id, data, turno, turno_anterior, status, observacao, remover } = req.body || {};
    const funcId = Number(funcionario_id);
    const dataIso = normalizarDataIsoEstrita(data);

    if (!funcId && !escala_id) {
      return res.json(400, { success: false, message: 'Funcionário e data válida (YYYY-MM-DD) são obrigatórios.' });
    }

    let existingById = null;
    if (escala_id) {
      existingById = await db.queryOne('SELECT * FROM funcionarios_escala WHERE id = ?', [Number(escala_id)]);
    }

    const effFuncId = funcId || (existingById && Number(existingById.funcionario_id));
    const effDataIso = dataIso || (existingById && existingById.data);
    if (!effFuncId || !effDataIso) {
      return res.json(400, { success: false, message: 'Funcionário e data válida (YYYY-MM-DD) são obrigatórios.' });
    }

    const func = await db.queryOne('SELECT * FROM funcionarios WHERE id = ?', [effFuncId]);
    if (!func) {
      return res.json(404, { success: false, message: 'Funcionário não encontrado.' });
    }

    if (remover === true || turno === null || turno === '') {
      if (escala_id) {
        await db.execute('DELETE FROM funcionarios_escala WHERE id = ?', [Number(escala_id)]);
      } else if (turno) {
        await db.execute(
          'DELETE FROM funcionarios_escala WHERE funcionario_id = ? AND data = ? AND turno = ?',
          [effFuncId, effDataIso, String(turno).trim().toLowerCase()]
        );
      } else {
        await db.execute('DELETE FROM funcionarios_escala WHERE funcionario_id = ? AND data = ?', [effFuncId, effDataIso]);
      }
      return res.json(200, {
        success: true,
        removido: true,
        message: 'Alocação removida da escala.'
      });
    }

    const cleanTurno = String(turno || 'noite').trim().toLowerCase();
    if (!TURNOS_VALIDOS.has(cleanTurno)) {
      return res.json(400, { success: false, message: 'Turno inválido.' });
    }

    let cleanStatus = status ? String(status).trim().toLowerCase() : (cleanTurno === 'folga' ? 'folga' : 'escalado');
    if (cleanTurno === 'folga') cleanStatus = 'folga';
    if (!STATUS_ESCALA_VALIDOS.has(cleanStatus)) cleanStatus = 'escalado';

    const cleanObs = String(observacao || '').trim();

    if (existingById && (existingById.turno !== cleanTurno || (turno_anterior && turno_anterior !== cleanTurno))) {
      try {
        await db.execute(
          `UPDATE funcionarios_escala
           SET funcionario_id = ?, data = ?, turno = ?, status = ?, observacao = ?, atualizado_em = CURRENT_TIMESTAMP
           WHERE id = ?`,
          [effFuncId, effDataIso, cleanTurno, cleanStatus, cleanObs, Number(existingById.id)]
        );
      } catch (err) {
        if (err && err.message && err.message.includes('UNIQUE')) {
          return res.json(409, { success: false, message: 'Este funcionário já está escalado neste turno e data.' });
        }
        throw err;
      }
    } else {
      await db.execute(
        `INSERT INTO funcionarios_escala (funcionario_id, data, turno, status, observacao)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(funcionario_id, data, turno) DO UPDATE SET
           status = excluded.status,
           observacao = excluded.observacao,
           atualizado_em = CURRENT_TIMESTAMP`,
        [effFuncId, effDataIso, cleanTurno, cleanStatus, cleanObs]
      );
    }

    const row = await db.queryOne(
      'SELECT * FROM funcionarios_escala WHERE funcionario_id = ? AND data = ? AND turno = ?',
      [effFuncId, effDataIso, cleanTurno]
    );

    const diasDisp = parseDiasDisponiveis(func.dias_disponiveis, true);
    const diaChave = obterDiaSemanaChave(effDataIso);
    const foraDisponibilidade = cleanTurno !== 'folga' && !diasDisp.includes(diaChave);

    return res.json(200, {
      success: true,
      fora_disponibilidade: foraDisponibilidade,
      alocacao: row,
      message: foraDisponibilidade
        ? `${func.nome} escalado (atenção: ${DIAS_SEMANA_LABELS[diaChave]} fora da disponibilidade cadastrada).`
        : 'Escala atualizada.'
    });
  } catch (error) {
    console.error('❌ Erro ao salvar item da escala:', error);
    return res.json(500, { success: false, message: 'Erro ao atualizar escala.', error: error.message });
  }
}

/**
 * POST /api/admin/escala/copiar-semana
 */
async function copiarSemanaEscala(req, res) {
  try {
    if (!exigirAdminSeAplicavel(req, res)) return;
    const db = getDb();
    await ensureFuncionariosTables(db);

    const { data_inicio_destino } = req.body || {};
    const destInicio = normalizarDataIsoEstrita(data_inicio_destino) || obterInicioSemanaSegunda(hojeBrasilia());
    const origInicio = somarDiasIso(destInicio, -7);
    const origFim = somarDiasIso(origInicio, 6);

    const origemRows = await db.query(
      `SELECT e.* FROM funcionarios_escala e
       JOIN funcionarios f ON e.funcionario_id = f.id
       WHERE f.ativo = 1 AND e.data BETWEEN ? AND ?`,
      [origInicio, origFim]
    );

    if (!origemRows || origemRows.length === 0) {
      return res.json(200, {
        success: true,
        copiados: 0,
        message: 'A semana anterior não possui alocações para copiar.'
      });
    }

    let copiados = 0;
    for (const r of origemRows) {
      const novaData = somarDiasIso(r.data, 7);
      const novoStatus = r.turno === 'folga' ? 'folga' : 'escalado';
      const result = await db.execute(
        `INSERT OR IGNORE INTO funcionarios_escala (funcionario_id, data, turno, status, observacao)
         VALUES (?, ?, ?, ?, ?)`,
        [Number(r.funcionario_id), novaData, r.turno, novoStatus, r.observacao || '']
      );
      if (result && Number(result.changes) > 0) copiados += 1;
    }

    return res.json(200, {
      success: true,
      copiados,
      message: copiados > 0
        ? `${copiados} alocação(ões) copiada(s) da semana anterior.`
        : 'Todas as alocações de destino já estavam preenchidas.'
    });
  } catch (error) {
    console.error('❌ Erro ao copiar semana:', error);
    return res.json(500, { success: false, message: 'Erro ao copiar semana anterior.', error: error.message });
  }
}

/**
 * POST /api/admin/escala/confirmar-presenca
 * Marca presença na escala ('confirmado' ou 'falta') e, se confirmado, gera/atualiza a diária em funcionarios_diarias.
 */
async function confirmarPresencaEscala(req, res) {
  try {
    if (!exigirAdminSeAplicavel(req, res)) return;
    const db = getDb();
    await ensureFuncionariosTables(db);

    const {
      escala_id,
      funcionario_id,
      data,
      turno,
      status = 'confirmado',
      valor_diaria,
      bonus = 0,
      desconto = 0,
      observacao
    } = req.body || {};

    let escalaRow = null;
    if (escala_id) {
      escalaRow = await db.queryOne('SELECT * FROM funcionarios_escala WHERE id = ?', [Number(escala_id)]);
    }

    const funcId = Number(funcionario_id || (escalaRow && escalaRow.funcionario_id));
    const dataIso = normalizarDataIsoEstrita(data || (escalaRow && escalaRow.data));
    if (!funcId || !dataIso) {
      return res.json(400, { success: false, message: 'Funcionário e data são obrigatórios.' });
    }

    const func = await db.queryOne('SELECT * FROM funcionarios WHERE id = ?', [funcId]);
    if (!func) {
      return res.json(404, { success: false, message: 'Funcionário não encontrado.' });
    }

    const statusFinal = String(status).trim().toLowerCase() === 'falta' ? 'falta' : 'confirmado';
    let cleanTurno = String(turno || (escalaRow && escalaRow.turno) || 'noite').trim().toLowerCase();
    if (!TURNOS_DIARIA_VALIDOS.has(cleanTurno)) cleanTurno = 'noite';

    const obsFinal = observacao !== undefined ? String(observacao).trim() : ((escalaRow && escalaRow.observacao) || '');

    if (escalaRow && escalaRow.turno === cleanTurno) {
      await db.execute(
        `UPDATE funcionarios_escala
         SET status = ?, observacao = ?, atualizado_em = CURRENT_TIMESTAMP
         WHERE id = ?`,
        [statusFinal, obsFinal, Number(escalaRow.id)]
      );
    } else {
      await db.execute(
        `INSERT INTO funcionarios_escala (funcionario_id, data, turno, status, observacao)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(funcionario_id, data, turno) DO UPDATE SET
           status = excluded.status,
           observacao = excluded.observacao,
           atualizado_em = CURRENT_TIMESTAMP`,
        [funcId, dataIso, cleanTurno, statusFinal, obsFinal]
      );
    }

    escalaRow = await db.queryOne(
      'SELECT * FROM funcionarios_escala WHERE funcionario_id = ? AND data = ? AND turno = ?',
      [funcId, dataIso, cleanTurno]
    );

    if (statusFinal === 'falta') {
      return res.json(200, {
        success: true,
        escala: escalaRow,
        diaria_gerada: null,
        message: `Falta registrada para ${func.nome} em ${dataIso.split('-').reverse().join('/')}.`
      });
    }

    const baseVal = (valor_diaria !== undefined && valor_diaria !== null && valor_diaria !== '')
      ? normalizarNumeroNaoNegativo(valor_diaria, Number(func.valor_diaria || 0))
      : Number(func.valor_diaria || 0);
    const bonusVal = normalizarNumeroNaoNegativo(bonus, 0);
    const descontoVal = normalizarNumeroNaoNegativo(desconto, 0);
    const totalVal = Number(Math.max(0, baseVal + bonusVal - descontoVal).toFixed(2));

    // Sócios ou colaboradores sem valor de diária configurada confirmam presença sem gerar lançamento de R$ 0,00
    if (totalVal <= 0) {
      return res.json(200, {
        success: true,
        escala: escalaRow,
        diaria_gerada: null,
        sem_custo_diaria: true,
        message: `Presença confirmada para ${func.nome} (sem diária remunerada).`
      });
    }

    const existente = await db.queryOne(
      'SELECT * FROM funcionarios_diarias WHERE funcionario_id = ? AND data = ? AND turno = ?',
      [funcId, dataIso, cleanTurno]
    );

    if (existente) {
      await db.execute(
        `UPDATE funcionarios_diarias
         SET escala_id = ?, valor_diaria = ?, bonus = ?, desconto = ?, valor_total = ?,
             observacao = ?, atualizado_em = CURRENT_TIMESTAMP
         WHERE id = ?`,
        [escalaRow ? Number(escalaRow.id) : null, baseVal, bonusVal, descontoVal, totalVal, obsFinal, Number(existente.id)]
      );
    } else {
      await db.execute(
        `INSERT INTO funcionarios_diarias
         (funcionario_id, escala_id, data, turno, valor_diaria, bonus, desconto, valor_total, status, observacao)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pendente', ?)`,
        [funcId, escalaRow ? Number(escalaRow.id) : null, dataIso, cleanTurno, baseVal, bonusVal, descontoVal, totalVal, obsFinal]
      );
    }

    const diariaGerada = await db.queryOne(
      'SELECT * FROM funcionarios_diarias WHERE funcionario_id = ? AND data = ? AND turno = ?',
      [funcId, dataIso, cleanTurno]
    );

    return res.json(200, {
      success: true,
      escala: escalaRow,
      diaria_gerada: diariaGerada,
      message: `Presença confirmada e diária lançada para ${func.nome}.`
    });
  } catch (error) {
    console.error('❌ Erro ao confirmar presença na escala:', error);
    return res.json(500, { success: false, message: 'Erro ao confirmar presença.', error: error.message });
  }
}

// ═════════════════════════════════════════════════════════════════════════════
// 3. FECHAMENTO DE FUNCIONÁRIOS (DIÁRIAS & PAGAMENTOS)
// ═════════════════════════════════════════════════════════════════════════════

/**
 * GET /api/admin/fechamento/funcionarios
 */
async function obterFechamentoFuncionarios(req, res) {
  try {
    if (!exigirAdminSeAplicavel(req, res)) return;
    const db = getDb();
    await ensureFuncionariosTables(db);

    const { periodo = 'mes', data_inicio, data_fim, funcionario_id = 'todos', status = 'todos' } = req.query || {};
    const filtro = construirFiltroDataDiarias({ periodo, data_inicio, data_fim }, 'd');

    const params = [...filtro.params];
    let funcFilterSql = '';
    if (funcionario_id && funcionario_id !== 'todos' && !isNaN(Number(funcionario_id))) {
      funcFilterSql = 'AND d.funcionario_id = ?';
      params.push(Number(funcionario_id));
    }

    let statusFilterSql = '';
    if (status === 'pendente' || status === 'pago') {
      statusFilterSql = 'AND d.status = ?';
      params.push(status);
    }

    const [diariasRows, funcionariosRows] = await Promise.all([
      db.query(`
        SELECT d.*,
               f.nome as funcionario_nome,
               f.funcao as funcionario_funcao,
               f.chave_pix as funcionario_chave_pix,
               f.telefone as funcionario_telefone,
               f.valor_diaria as funcionario_valor_padrao
        FROM funcionarios_diarias d
        JOIN funcionarios f ON d.funcionario_id = f.id
        WHERE 1=1
          ${filtro.sql}
          ${funcFilterSql}
          ${statusFilterSql}
        ORDER BY d.data DESC, d.id DESC
      `, params),
      db.query(`SELECT * FROM funcionarios WHERE ativo = 1 ORDER BY nome ASC`)
    ]);

    let totalAPagar = 0;
    let totalPago = 0;
    const porFuncMap = new Map();

    const diarias = (diariasRows || []).map(r => {
      const total = Number(Number(r.valor_total || 0).toFixed(2));
      if (r.status === 'pago') totalPago += total;
      else totalAPagar += total;

      const fid = Number(r.funcionario_id);
      if (!porFuncMap.has(fid)) {
        porFuncMap.set(fid, {
          funcionario_id: fid,
          nome: r.funcionario_nome,
          funcao: r.funcionario_funcao || 'Equipe',
          valor_diaria_padrao: Number(Number(r.funcionario_valor_padrao || 0).toFixed(2)),
          chave_pix: r.funcionario_chave_pix || '',
          telefone: r.funcionario_telefone || '',
          total_dias: 0,
          qtd_pendentes: 0,
          qtd_pagas: 0,
          total_a_pagar: 0,
          total_pago: 0,
          total_geral: 0,
          pendentes_ids: [],
          pagas_ids: [],
          pago_completo: false
        });
      }

      const agg = porFuncMap.get(fid);
      agg.total_dias += 1;
      agg.total_geral = Number((agg.total_geral + total).toFixed(2));
      if (r.status === 'pago') {
        agg.qtd_pagas += 1;
        agg.total_pago = Number((agg.total_pago + total).toFixed(2));
        agg.pagas_ids.push(Number(r.id));
      } else {
        agg.qtd_pendentes += 1;
        agg.total_a_pagar = Number((agg.total_a_pagar + total).toFixed(2));
        agg.pendentes_ids.push(Number(r.id));
      }

      return {
        id: Number(r.id),
        funcionario_id: fid,
        funcionario_nome: r.funcionario_nome,
        funcionario_funcao: r.funcionario_funcao || 'Equipe',
        escala_id: r.escala_id ? Number(r.escala_id) : null,
        data: r.data,
        dia_semana: DIAS_SEMANA_LABELS[obterDiaSemanaChave(r.data)] || '',
        turno: r.turno,
        valor_diaria: Number(Number(r.valor_diaria || 0).toFixed(2)),
        bonus: Number(Number(r.bonus || 0).toFixed(2)),
        desconto: Number(Number(r.desconto || 0).toFixed(2)),
        valor_total: total,
        status: r.status,
        forma_pagamento: r.forma_pagamento || '',
        observacao: r.observacao || '',
        pago_em: r.pago_em || null
      };
    });

    const porFuncionario = Array.from(porFuncMap.values())
      .map(item => ({
        ...item,
        pago_completo: item.total_dias > 0 && item.qtd_pendentes === 0
      }))
      .sort((a, b) => (b.total_a_pagar - a.total_a_pagar) || a.nome.localeCompare(b.nome, 'pt-BR'));

    const funcionarios = (funcionariosRows || []).map(r => formatarFuncionarioRow(r));

    return res.json(200, {
      success: true,
      periodo,
      data_inicio: filtro.data_inicio,
      data_fim: filtro.data_fim,
      resumo: {
        total_a_pagar: Number(totalAPagar.toFixed(2)),
        total_pago: Number(totalPago.toFixed(2)),
        total_geral: Number((totalAPagar + totalPago).toFixed(2)),
        total_diarias: diarias.length,
        funcionarios_no_periodo: porFuncionario.length,
        total_equipe_ativa: funcionarios.length
      },
      por_funcionario: porFuncionario,
      diarias,
      funcionarios
    });
  } catch (error) {
    console.error('❌ Erro no fechamento de funcionários:', error);
    return res.json(500, { success: false, message: 'Erro ao carregar fechamento de funcionários.', error: error.message });
  }
}

/**
 * POST /api/admin/fechamento/funcionarios/lancar-diaria
 */
async function lancarDiaria(req, res) {
  try {
    if (!exigirAdminSeAplicavel(req, res)) return;
    const db = getDb();
    await ensureFuncionariosTables(db);

    const {
      id,
      funcionario_id,
      data,
      turno = 'noite',
      valor_diaria,
      bonus = 0,
      desconto = 0,
      observacao = '',
      status,
      forma_pagamento = ''
    } = req.body || {};

    const funcId = Number(funcionario_id);
    const dataIso = normalizarDataIsoEstrita(data) || hojeBrasilia();
    if (!funcId || !dataIso) {
      return res.json(400, { success: false, message: 'Funcionário e data válida são obrigatórios.' });
    }

    const func = await db.queryOne('SELECT * FROM funcionarios WHERE id = ?', [funcId]);
    if (!func) {
      return res.json(404, { success: false, message: 'Funcionário não encontrado.' });
    }

    let cleanTurno = String(turno || 'noite').trim().toLowerCase();
    if (!TURNOS_DIARIA_VALIDOS.has(cleanTurno)) cleanTurno = 'noite';

    const baseVal = (valor_diaria !== undefined && valor_diaria !== null && valor_diaria !== '')
      ? normalizarNumeroNaoNegativo(valor_diaria, Number(func.valor_diaria || 0))
      : Number(func.valor_diaria || 0);
    const bonusVal = normalizarNumeroNaoNegativo(bonus, 0);
    const descontoVal = normalizarNumeroNaoNegativo(desconto, 0);
    const totalVal = Number(Math.max(0, baseVal + bonusVal - descontoVal).toFixed(2));
    const cleanObs = String(observacao || '').trim();
    const cleanForma = String(forma_pagamento || '').trim();

    if (id) {
      const atual = await db.queryOne('SELECT * FROM funcionarios_diarias WHERE id = ?', [Number(id)]);
      if (!atual) {
        return res.json(404, { success: false, message: 'Diária não encontrada.' });
      }
      const nextStatus = (status === 'pago' || status === 'pendente') ? status : atual.status;
      const pagoEmSql = nextStatus === 'pago'
        ? (atual.pago_em ? '?' : "DATETIME('now', '-3 hours')")
        : 'NULL';

      const args = [funcId, dataIso, cleanTurno, baseVal, bonusVal, descontoVal, totalVal, nextStatus, cleanForma, cleanObs];
      if (nextStatus === 'pago' && atual.pago_em) args.push(atual.pago_em);
      args.push(Number(id));

      try {
        await db.execute(
          `UPDATE funcionarios_diarias
           SET funcionario_id = ?, data = ?, turno = ?, valor_diaria = ?, bonus = ?, desconto = ?,
               valor_total = ?, status = ?, forma_pagamento = ?, observacao = ?,
               pago_em = ${pagoEmSql}, atualizado_em = CURRENT_TIMESTAMP
           WHERE id = ?`,
          args
        );
      } catch (err) {
        if (err && err.message && err.message.includes('UNIQUE')) {
          return res.json(409, { success: false, message: 'Já existe uma diária lançada para este funcionário nesta data e turno.' });
        }
        throw err;
      }

      const updated = await db.queryOne('SELECT * FROM funcionarios_diarias WHERE id = ?', [Number(id)]);
      return res.json(200, { success: true, diaria: updated, message: 'Diária atualizada com sucesso.' });
    }

    const existing = await db.queryOne(
      'SELECT * FROM funcionarios_diarias WHERE funcionario_id = ? AND data = ? AND turno = ?',
      [funcId, dataIso, cleanTurno]
    );

    if (existing) {
      const nextStatus = (status === 'pago' || status === 'pendente') ? status : existing.status;
      await db.execute(
        `UPDATE funcionarios_diarias
         SET valor_diaria = ?, bonus = ?, desconto = ?, valor_total = ?, status = ?,
             forma_pagamento = ?, observacao = ?, atualizado_em = CURRENT_TIMESTAMP
         WHERE id = ?`,
        [baseVal, bonusVal, descontoVal, totalVal, nextStatus, cleanForma || existing.forma_pagamento || '', cleanObs, Number(existing.id)]
      );
      const updated = await db.queryOne('SELECT * FROM funcionarios_diarias WHERE id = ?', [Number(existing.id)]);
      return res.json(200, { success: true, diaria: updated, message: `Diária de ${func.nome} atualizada.` });
    }

    const initStatus = status === 'pago' ? 'pago' : 'pendente';
    const pagoSql = initStatus === 'pago' ? "DATETIME('now', '-3 hours')" : 'NULL';
    const resIns = await db.execute(
      `INSERT INTO funcionarios_diarias
       (funcionario_id, data, turno, valor_diaria, bonus, desconto, valor_total, status, forma_pagamento, observacao, pago_em)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ${pagoSql})`,
      [funcId, dataIso, cleanTurno, baseVal, bonusVal, descontoVal, totalVal, initStatus, cleanForma, cleanObs]
    );

    const created = await db.queryOne('SELECT * FROM funcionarios_diarias WHERE id = ?', [Number(resIns.lastInsertRowid)]);
    return res.json(200, { success: true, diaria: created, message: `Diária lançada para ${func.nome}.` });
  } catch (error) {
    console.error('❌ Erro ao lançar diária:', error);
    return res.json(500, { success: false, message: 'Erro ao lançar diária.', error: error.message });
  }
}

/**
 * POST /api/admin/fechamento/funcionarios/excluir-diaria
 */
async function excluirDiaria(req, res) {
  try {
    if (!exigirAdminSeAplicavel(req, res)) return;
    const db = getDb();
    await ensureFuncionariosTables(db);

    const { id } = req.body || {};
    if (!id) {
      return res.json(400, { success: false, message: 'ID da diária é obrigatório.' });
    }
    await db.execute('DELETE FROM funcionarios_diarias WHERE id = ?', [Number(id)]);
    return res.json(200, { success: true, message: 'Diária removida com sucesso.' });
  } catch (error) {
    console.error('❌ Erro ao excluir diária:', error);
    return res.json(500, { success: false, message: 'Erro ao remover diária.', error: error.message });
  }
}

/**
 * POST /api/admin/fechamento/funcionarios/confirmar-pagamento
 */
async function confirmarPagamentoFuncionario(req, res) {
  try {
    if (!exigirAdminSeAplicavel(req, res)) return;
    const db = getDb();
    await ensureFuncionariosTables(db);

    const {
      funcionario_id,
      diaria_id,
      diaria_ids,
      periodo = 'mes',
      data_inicio,
      data_fim,
      forma_pagamento = 'PIX',
      acao = 'pagar'
    } = req.body || {};

    const cleanForma = String(forma_pagamento || 'PIX').trim() || 'PIX';
    const isEstorno = acao === 'estornar' || acao === 'reabrir';

    let targetIds = [];
    if (Array.isArray(diaria_ids) && diaria_ids.length > 0) {
      targetIds = diaria_ids.map(Number).filter(n => Number.isFinite(n) && n > 0);
    } else if (diaria_id) {
      targetIds = [Number(diaria_id)].filter(n => Number.isFinite(n) && n > 0);
    }

    if (targetIds.length > 0) {
      const ph = targetIds.map(() => '?').join(', ');
      const rows = await db.query(
        `SELECT id, valor_total, status FROM funcionarios_diarias WHERE id IN (${ph})`,
        targetIds
      );
      if (!rows || rows.length === 0) {
        return res.json(404, { success: false, message: 'Nenhuma diária correspondente encontrada.' });
      }

      if (isEstorno) {
        await db.execute(
          `UPDATE funcionarios_diarias
           SET status = 'pendente', forma_pagamento = '', pago_em = NULL, atualizado_em = CURRENT_TIMESTAMP
           WHERE id IN (${ph})`,
          targetIds
        );
        return res.json(200, {
          success: true,
          atualizadas: rows.length,
          valor_total: Number(rows.reduce((s, r) => s + Number(r.valor_total || 0), 0).toFixed(2)),
          message: 'Pagamento estornado para pendente.'
        });
      }

      await db.execute(
        `UPDATE funcionarios_diarias
         SET status = 'pago', forma_pagamento = ?, pago_em = DATETIME('now', '-3 hours'), atualizado_em = CURRENT_TIMESTAMP
         WHERE id IN (${ph}) AND status = 'pendente'`,
        [cleanForma, ...targetIds]
      );
      const valTotal = rows
        .filter(r => r.status === 'pendente')
        .reduce((s, r) => s + Number(r.valor_total || 0), 0);

      return res.json(200, {
        success: true,
        atualizadas: rows.filter(r => r.status === 'pendente').length,
        valor_total: Number(valTotal.toFixed(2)),
        message: 'Pagamento confirmado com sucesso!'
      });
    }

    if (!funcionario_id) {
      return res.json(400, { success: false, message: 'Informe funcionario_id ou diaria_ids.' });
    }

    const funcId = Number(funcionario_id);
    const filtro = construirFiltroDataDiarias({ periodo, data_inicio, data_fim }, 'funcionarios_diarias');
    const statusTarget = isEstorno ? 'pago' : 'pendente';

    const rows = await db.query(
      `SELECT id, valor_total FROM funcionarios_diarias
       WHERE funcionario_id = ? AND status = ? ${filtro.sql}`,
      [funcId, statusTarget, ...filtro.params]
    );

    if (!rows || rows.length === 0) {
      return res.json(200, {
        success: true,
        atualizadas: 0,
        valor_total: 0,
        message: isEstorno ? 'Nenhum pagamento para estornar neste período.' : 'Não há diárias pendentes neste período.'
      });
    }

    const valTotal = rows.reduce((s, r) => s + Number(r.valor_total || 0), 0);
    if (isEstorno) {
      await db.execute(
        `UPDATE funcionarios_diarias
         SET status = 'pendente', forma_pagamento = '', pago_em = NULL, atualizado_em = CURRENT_TIMESTAMP
         WHERE funcionario_id = ? AND status = 'pago' ${filtro.sql}`,
        [funcId, ...filtro.params]
      );
      return res.json(200, {
        success: true,
        atualizadas: rows.length,
        valor_total: Number(valTotal.toFixed(2)),
        message: 'Pagamentos estornados.'
      });
    }

    await db.execute(
      `UPDATE funcionarios_diarias
       SET status = 'pago', forma_pagamento = ?, pago_em = DATETIME('now', '-3 hours'), atualizado_em = CURRENT_TIMESTAMP
       WHERE funcionario_id = ? AND status = 'pendente' ${filtro.sql}`,
      [cleanForma, funcId, ...filtro.params]
    );

    return res.json(200, {
      success: true,
      atualizadas: rows.length,
      valor_total: Number(valTotal.toFixed(2)),
      message: `${rows.length} diária(s) paga(s) via ${cleanForma}!`
    });
  } catch (error) {
    console.error('❌ Erro ao confirmar pagamento de funcionário:', error);
    return res.json(500, { success: false, message: 'Erro ao confirmar pagamento.', error: error.message });
  }
}

// ═════════════════════════════════════════════════════════════════════════════
// 4. APLICATIVO DO FUNCIONÁRIO (ACOMPANHAMENTO SIMPLES E ISOLADO POR PIN)
// ═════════════════════════════════════════════════════════════════════════════

/**
 * GET /api/funcionario/lista-nomes
 * Retorna apenas { id, nome, funcao } de funcionários ativos (NUNCA expõe PIN ou dados financeiros).
 */
async function listarNomesFuncionariosApp(req, res) {
  try {
    const db = getDb();
    await ensureFuncionariosTables(db);

    const rows = await db.query(
      `SELECT id, nome, funcao FROM funcionarios WHERE ativo = 1 ORDER BY nome ASC`
    );

    return res.json(200, {
      success: true,
      funcionarios: (rows || []).map(r => ({
        id: Number(r.id),
        nome: r.nome,
        funcao: r.funcao || 'Equipe'
      }))
    });
  } catch (error) {
    console.error('❌ Erro ao listar nomes no App Funcionário:', error);
    return res.json(500, { success: false, message: 'Erro ao carregar lista.', error: error.message });
  }
}

/**
 * POST /api/funcionario/registrar
 * Auto-cadastro pelo app (padrão motoboy: telefone + senha, fica pendente de aprovação administrativa).
 */
async function registrarFuncionarioApp(req, res) {
  try {
    const ip = getClientIpSafe(req);
    const rl = checkPinRateLimit(ip);
    if (!rl.allowed) {
      return res.json(429, {
        success: false,
        message: 'Muitas tentativas em sequência. Aguarde alguns minutos e tente novamente.'
      });
    }

    const db = getDb();
    await ensureFuncionariosTables(db);

    const { nome, telefone, senha, funcao = 'Equipe', chave_pix = '' } = req.body || {};
    const cleanNome = String(nome || '').trim();
    const cleanTelefone = String(telefone || '').trim().replace(/\D/g, '');
    const rawSenha = senha !== undefined && senha !== null ? String(senha) : '';

    if (cleanNome.length < 2) {
      return res.json(400, { success: false, message: 'Informe seu nome completo.' });
    }
    if (cleanTelefone.length < 8) {
      return res.json(400, { success: false, message: 'Informe um número de telefone válido com DDD.' });
    }
    if (rawSenha.length < 4) {
      return res.json(400, { success: false, message: 'A senha deve ter pelo menos 4 caracteres.' });
    }

    const sufixo8 = cleanTelefone.slice(-8);
    const existente = await db.queryOne(
      `SELECT id, nome, status_acesso FROM funcionarios
       WHERE (telefone != '' AND (telefone = ? OR telefone LIKE ?))
          OR LOWER(TRIM(nome)) = LOWER(?)
       LIMIT 1`,
      [cleanTelefone, `%${sufixo8}`, cleanNome]
    );
    if (existente) {
      if (String(existente.status_acesso || '').toLowerCase() === 'pendente') {
        return res.json(400, {
          success: false,
          message: 'Você já possui um cadastro pendente de aprovação pela administração. Aguarde a liberação.'
        });
      }
      return res.json(409, {
        success: false,
        message: 'Já existe um funcionário cadastrado com este telefone ou nome.'
      });
    }

    const senhaHash = hashPassword(rawSenha);
    const cleanFuncao = String(funcao || 'Equipe').trim() || 'Equipe';
    const cleanPix = String(chave_pix || '').trim();

    const ins = await db.execute(
      `INSERT INTO funcionarios
       (nome, funcao, valor_diaria, telefone, chave_pix, pin_acesso, senha_hash, status_acesso, dias_disponiveis, ativo)
       VALUES (?, ?, 70, ?, ?, '', ?, 'pendente', '["seg","ter","qua","qui","sex","sab","dom"]', 1)`,
      [cleanNome, cleanFuncao, cleanTelefone, cleanPix, senhaHash]
    );

    return res.json(201, {
      success: true,
      pendente: true,
      message: 'Cadastro realizado com sucesso! Aguarde a aprovação da administração para acessar o sistema.',
      funcionario: {
        id: Number(ins.lastInsertRowid),
        nome: cleanNome,
        telefone: cleanTelefone,
        status_acesso: 'pendente'
      }
    });
  } catch (error) {
    console.error('❌ Erro ao registrar funcionário:', error);
    return res.json(500, { success: false, message: 'Erro ao realizar cadastro.', error: error.message });
  }
}

/**
 * POST /api/funcionario/login
 * Padrão motoboy: telefone (ou nome enquanto telefones estão sendo preenchidos) + senha scrypt.
 */
async function loginFuncionarioApp(req, res) {
  try {
    const ip = getClientIpSafe(req);
    const rl = checkPinRateLimit(ip);
    if (!rl.allowed) {
      return res.json(429, {
        success: false,
        message: 'Muitas tentativas de acesso. Aguarde alguns minutos e tente novamente.'
      });
    }

    const db = getDb();
    await ensureFuncionariosTables(db);

    const { telefone, senha } = req.body || {};
    const senhaStr = senha !== undefined && senha !== null ? String(senha) : '';
    const { trimmedInput, digitsOnly, candidates } = gerarCandidatosTelefone(telefone);

    if (!trimmedInput || !senhaStr) {
      return res.json(400, { success: false, message: 'Informe seu telefone e sua senha de acesso.' });
    }

    let func = null;
    if (candidates.length > 0) {
      const placeholders = candidates.map(() => '?').join(', ');
      func = await db.queryOne(
        `SELECT * FROM funcionarios
         WHERE ativo = 1
           AND ((telefone != '' AND telefone IN (${placeholders})) OR LOWER(TRIM(nome)) = LOWER(?))
         LIMIT 1`,
        [...candidates, trimmedInput]
      );
    }

    if (!func && digitsOnly.length >= 8) {
      const sufixo8 = digitsOnly.slice(-8);
      func = await db.queryOne(
        `SELECT * FROM funcionarios
         WHERE ativo = 1 AND telefone != '' AND telefone LIKE ?
         LIMIT 1`,
        [`%${sufixo8}`]
      );
    }

    if (!func || !func.senha_hash || !comparePassword(senhaStr, func.senha_hash)) {
      return res.json(401, { success: false, message: 'Telefone ou senha incorretos.' });
    }

    const stAcesso = String(func.status_acesso || 'aprovado').toLowerCase();
    if (stAcesso === 'pendente') {
      return res.json(403, {
        success: false,
        pendente: true,
        message: 'Seu cadastro está pendente de aprovação pela administração. Por favor, aguarde a liberação para acessar.'
      });
    }
    if (stAcesso === 'bloqueado' || stAcesso === 'rejeitado' || stAcesso === 'recusado') {
      return res.json(403, {
        success: false,
        message: 'Seu acesso não foi autorizado pela administração. Entre em contato com a gerência.'
      });
    }

    const token = gerarTokenFuncionario(func);
    return res.json(200, {
      success: true,
      token,
      funcionario: {
        id: Number(func.id),
        nome: func.nome,
        telefone: func.telefone || '',
        funcao: func.funcao || 'Equipe',
        valor_diaria: Number(Number(func.valor_diaria || 0).toFixed(2)),
        chave_pix: func.chave_pix || ''
      }
    });
  } catch (error) {
    console.error('❌ Erro no login do funcionário:', error);
    return res.json(500, { success: false, message: 'Erro ao realizar login.', error: error.message });
  }
}

/**
 * GET /api/funcionario/resumo?mes=YYYY-MM
 * Exige token HMAC válido; lê estritamente tokenData.fid.
 */
async function obterResumoFuncionarioApp(req, res) {
  try {
    const tokenData = verificarTokenFuncionario(req);
    if (!tokenData) {
      return res.json(401, {
        success: false,
        auth_required: true,
        message: 'Sessão expirada ou não autenticada. Entre com seu telefone e senha.'
      });
    }

    const db = getDb();
    await ensureFuncionariosTables(db);

    const func = await db.queryOne(
      'SELECT * FROM funcionarios WHERE id = ? AND ativo = 1',
      [tokenData.fid]
    );
    if (!func) {
      return res.json(401, {
        success: false,
        auth_required: true,
        message: 'Cadastro inativo ou removido.'
      });
    }

    const hoje = hojeBrasilia();
    const rawMes = String((req.query && req.query.mes) || '').trim();
    const mes = /^\d{4}-\d{2}$/.test(rawMes) ? rawMes : hoje.slice(0, 7);
    const dataFimEscala = somarDiasIso(hoje, 13);

    const [pendenteGeralRow, diariasMesRows, pendentesOutrosMesesRows, escalaRows] = await Promise.all([
      db.queryOne(
        `SELECT COALESCE(SUM(valor_total), 0) as total, COUNT(*) as qtd
         FROM funcionarios_diarias
         WHERE funcionario_id = ? AND status = 'pendente'`,
        [tokenData.fid]
      ),
      db.query(
        `SELECT * FROM funcionarios_diarias
         WHERE funcionario_id = ? AND substr(data, 1, 7) = ?
         ORDER BY data DESC, id DESC`,
        [tokenData.fid, mes]
      ),
      db.query(
        `SELECT * FROM funcionarios_diarias
         WHERE funcionario_id = ? AND status = 'pendente' AND substr(data, 1, 7) != ?
         ORDER BY data DESC, id DESC`,
        [tokenData.fid, mes]
      ),
      db.query(
        `SELECT * FROM funcionarios_escala
         WHERE funcionario_id = ? AND data BETWEEN ? AND ?
         ORDER BY data ASC,
                  CASE turno WHEN 'manha' THEN 1 WHEN 'tarde' THEN 2 WHEN 'noite' THEN 3 WHEN 'integral' THEN 4 ELSE 5 END ASC`,
        [tokenData.fid, hoje, dataFimEscala]
      )
    ]);

    let pagoMesTotal = 0;
    let totalMes = 0;
    for (const d of diariasMesRows || []) {
      const val = Number(d.valor_total || 0);
      totalMes += val;
      if (d.status === 'pago') pagoMesTotal += val;
    }

    const mapDiaria = (r, mesAnterior = false) => ({
      id: Number(r.id),
      data: r.data,
      dia_semana: DIAS_SEMANA_LABELS[obterDiaSemanaChave(r.data)] || '',
      turno: r.turno,
      valor_diaria: Number(Number(r.valor_diaria || 0).toFixed(2)),
      bonus: Number(Number(r.bonus || 0).toFixed(2)),
      desconto: Number(Number(r.desconto || 0).toFixed(2)),
      valor_total: Number(Number(r.valor_total || 0).toFixed(2)),
      status: r.status,
      forma_pagamento: r.forma_pagamento || '',
      pago_em: r.pago_em || null,
      observacao: r.observacao || '',
      mes_anterior: mesAnterior
    });

    const diariasCombinadas = [
      ...(diariasMesRows || []).map(r => mapDiaria(r, false)),
      ...(pendentesOutrosMesesRows || []).map(r => mapDiaria(r, true))
    ];

    return res.json(200, {
      success: true,
      hoje,
      mes,
      funcionario: {
        id: Number(func.id),
        nome: func.nome,
        funcao: func.funcao || 'Equipe',
        valor_diaria: Number(Number(func.valor_diaria || 0).toFixed(2)),
        chave_pix: func.chave_pix || '',
        dias_disponiveis: parseDiasDisponiveis(func.dias_disponiveis, true)
      },
      resumo: {
        a_receber_total: Number(Number((pendenteGeralRow && pendenteGeralRow.total) || 0).toFixed(2)),
        a_receber_qtd: Number((pendenteGeralRow && pendenteGeralRow.qtd) || 0),
        pago_mes_total: Number(pagoMesTotal.toFixed(2)),
        dias_trabalhados_mes: (diariasMesRows || []).length,
        total_mes: Number(totalMes.toFixed(2))
      },
      diarias: diariasCombinadas,
      proxima_escala: (escalaRows || []).map(e => ({
        id: Number(e.id),
        data: e.data,
        dia_semana: DIAS_SEMANA_LABELS[obterDiaSemanaChave(e.data)] || '',
        is_hoje: e.data === hoje,
        turno: e.turno,
        status: e.status,
        observacao: e.observacao || '',
        confirmacao_funcionario: e.confirmacao_funcionario || 'pendente',
        confirmacao_funcionario_obs: e.confirmacao_funcionario_obs || '',
        confirmacao_funcionario_em: e.confirmacao_funcionario_em || null
      })),
      meus_avisos: (await db.query(
        `SELECT a.*, c.status AS compra_status
         FROM cozinha_avisos a
         LEFT JOIN compras_lista c ON c.id = a.compra_item_id
         WHERE a.funcionario_id = ?
         ORDER BY a.id DESC
         LIMIT 10`,
        [tokenData.fid]
      ) || []).map(formatarAvisoCozinha)
    });
  } catch (error) {
    console.error('❌ Erro ao obter resumo do funcionário:', error);
    return res.json(500, { success: false, message: 'Erro ao carregar seus dados.', error: error.message });
  }
}

/**
 * POST /api/funcionario/confirmar-escala
 * Permite ao funcionário confirmar ou informar imprevisto em um turno da sua própria escala.
 * NÃO gera diárias nem altera status de pagamento (exclusivo da gerência).
 */
async function confirmarEscalaFuncionarioApp(req, res) {
  try {
    const tokenData = verificarTokenFuncionario(req);
    if (!tokenData) {
      return res.json(401, {
        success: false,
        auth_required: true,
        message: 'Sessão expirada ou não autenticada. Entre com seu telefone e senha.'
      });
    }

    const db = getDb();
    await ensureFuncionariosTables(db);

    const { escala_id, decisao, observacao = '' } = req.body || {};
    const escId = Number(escala_id);
    if (!escId) {
      return res.json(400, { success: false, message: 'ID do turno da escala é obrigatório.' });
    }

    const cleanDecisao = String(decisao || '').trim().toLowerCase();
    if (cleanDecisao !== 'confirmado' && cleanDecisao !== 'recusado') {
      return res.json(400, { success: false, message: 'Decisão inválida. Use "confirmado" ou "recusado".' });
    }

    const escala = await db.queryOne(
      'SELECT * FROM funcionarios_escala WHERE id = ? AND funcionario_id = ?',
      [escId, tokenData.fid]
    );
    if (!escala) {
      return res.json(404, { success: false, message: 'Turno da escala não encontrado para o seu usuário.' });
    }

    if (escala.turno === 'folga' || escala.status === 'folga') {
      return res.json(400, { success: false, message: 'Este dia está marcado como folga.' });
    }

    if (escala.status === 'confirmado') {
      return res.json(400, { success: false, message: 'Este turno já foi concluído e confirmado pela gerência.' });
    }

    const cleanObs = String(observacao || '').trim().slice(0, 240);
    await db.execute(
      `UPDATE funcionarios_escala
       SET confirmacao_funcionario = ?,
           confirmacao_funcionario_obs = ?,
           confirmacao_funcionario_em = DATETIME('now', '-3 hours'),
           atualizado_em = CURRENT_TIMESTAMP
       WHERE id = ? AND funcionario_id = ?`,
      [cleanDecisao, cleanObs, escId, tokenData.fid]
    );

    const updated = await db.queryOne(
      'SELECT * FROM funcionarios_escala WHERE id = ? AND funcionario_id = ?',
      [escId, tokenData.fid]
    );

    return res.json(200, {
      success: true,
      escala: updated,
      message: cleanDecisao === 'confirmado'
        ? 'Turno confirmado na sua escala!'
        : 'Aviso de indisponibilidade enviado para a gerência.'
    });
  } catch (error) {
    console.error('❌ Erro ao confirmar escala no App Funcionário:', error);
    return res.json(500, { success: false, message: 'Erro ao registrar confirmação.', error: error.message });
  }
}

// ── Canal Cozinha -> Administração & Compras ─────────────────────────────────

const TIPOS_AVISO_VALIDOS = new Set(['falta_insumo', 'sugestao', 'problema']);
const STATUS_AVISO_VALIDOS = new Set(['novo', 'lido', 'resolvido']);

function formatarAvisoCozinha(row) {
  if (!row) return null;
  return {
    id: Number(row.id),
    funcionario_id: Number(row.funcionario_id),
    funcionario_nome: String(row.funcionario_nome || ''),
    tipo: String(row.tipo || 'falta_insumo'),
    item_nome: String(row.item_nome || ''),
    quantidade: String(row.quantidade || '1'),
    unidade: String(row.unidade || 'un'),
    categoria: String(row.categoria || 'Geral'),
    urgencia: String(row.urgencia || 'normal'),
    mensagem: String(row.mensagem || ''),
    compra_item_id: row.compra_item_id ? Number(row.compra_item_id) : null,
    compra_status: row.compra_status ? String(row.compra_status) : null,
    status: String(row.status || 'novo'),
    resposta_admin: String(row.resposta_admin || ''),
    criado_em: row.criado_em || null,
    atualizado_em: row.atualizado_em || null
  };
}

/**
 * Exige autenticação explícita do Módulo ADM (token HMAC, senha ADM ou JWT admin).
 * Nunca libera acesso anônimo quando req.auth está ausente.
 */
async function exigirAcessoAdmCozinha(req, res, db) {
  if (req && req.auth && req.auth.role === 'admin') {
    return true;
  }
  if (await verificarTokenAdm(req, db)) {
    return true;
  }
  const hdrs = (req && req.headers) || {};
  const senhaHeader = String(
    hdrs['x-adm-pass'] || hdrs['x-insights-pass'] || hdrs['x-financeiro-pass'] || ''
  ).trim();
  if (senhaHeader && (await verificarSenhaAdm(db, senhaHeader))) {
    return true;
  }
  res.json(403, {
    success: false,
    locked: true,
    message: 'Acesso restrito ao Módulo ADM. Desbloqueie com sua senha administrativa.'
  });
  return false;
}

function extrairListaInsumosTexto(rawText) {
  const partes = String(rawText || '')
    .split(/[\n,;]+/)
    .map(s => s.trim().slice(0, 120))
    .filter(Boolean);
  const vistos = new Set();
  const unicos = [];
  for (const nome of partes) {
    const chave = nome.toLowerCase();
    if (!vistos.has(chave)) {
      vistos.add(chave);
      unicos.push(nome);
      if (unicos.length >= 5) break;
    }
  }
  return unicos;
}

/**
 * GET /api/funcionario/avisos
 * Retorna os últimos avisos e solicitações de compra enviados pelo funcionário autenticado.
 */
async function listarMeusAvisosCozinhaApp(req, res) {
  try {
    const tokenData = verificarTokenFuncionario(req);
    if (!tokenData) {
      return res.json(401, {
        success: false,
        auth_required: true,
        message: 'Sessão expirada ou não autenticada. Entre com seu telefone e senha.'
      });
    }

    const db = getDb();
    await ensureFuncionariosTables(db);
    await ensureComprasTables(db);

    const rows = await db.query(
      `SELECT a.*, c.status AS compra_status
       FROM cozinha_avisos a
       LEFT JOIN compras_lista c ON c.id = a.compra_item_id
       WHERE a.funcionario_id = ?
       ORDER BY a.id DESC
       LIMIT 12`,
      [tokenData.fid]
    );

    return res.json(200, {
      success: true,
      avisos: (rows || []).map(formatarAvisoCozinha)
    });
  } catch (error) {
    console.error('Erro ao listar avisos do funcionário:', error);
    return res.json(500, { success: false, message: 'Erro ao carregar envios.', error: error.message });
  }
}

/**
 * POST /api/funcionario/avisos
 * Recebe faltas de insumos (com criação automática na Lista de Compras + Catálogo)
 * ou sugestões/alertas operacionais enviados pela cozinha.
 */
async function criarAvisoCozinhaApp(req, res) {
  try {
    const tokenData = verificarTokenFuncionario(req);
    if (!tokenData) {
      return res.json(401, {
        success: false,
        auth_required: true,
        message: 'Sessão expirada ou não autenticada. Entre com seu telefone e senha.'
      });
    }

    const db = getDb();
    await ensureFuncionariosTables(db);
    await ensureComprasTables(db);

    const func = await db.queryOne(
      'SELECT id, nome, ativo, status_acesso FROM funcionarios WHERE id = ?',
      [tokenData.fid]
    );
    if (!func || Number(func.ativo) === 0 || String(func.status_acesso || 'aprovado') !== 'aprovado') {
      return res.json(401, {
        success: false,
        auth_required: true,
        message: 'Cadastro inativo ou aguardando liberação administrativa.'
      });
    }

    const body = req.body || {};
    const tipoRaw = String(body.tipo || 'falta_insumo').trim().toLowerCase();
    const tipo = TIPOS_AVISO_VALIDOS.has(tipoRaw) ? tipoRaw : '';
    if (!tipo) {
      return res.json(400, { success: false, message: 'Tipo de comunicação inválido.' });
    }

    const urgencia = String(body.urgencia || 'normal').trim().toLowerCase() === 'urgente'
      ? 'urgente'
      : 'normal';
    const quantidade = String(body.quantidade || '1').trim().slice(0, 30) || '1';
    const unidade = String(body.unidade || 'un').trim().slice(0, 20) || 'un';
    const categoria = String(body.categoria || 'Geral').trim().slice(0, 60) || 'Geral';
    const mensagem = String(body.mensagem || '').trim().slice(0, 500);
    const rawItemInput = String(body.item_nome || body.nome_insumo || '').trim();

    if (tipo === 'falta_insumo') {
      const itens = extrairListaInsumosTexto(rawItemInput);
      if (!itens.length) {
        return res.json(400, {
          success: false,
          message: 'Informe o nome do insumo ou ingrediente que está faltando.'
        });
      }

      const criados = [];
      for (const nomeInsumo of itens) {
        const reg = await registrarFaltaInsumoDaCozinha(db, {
          nome_insumo: nomeInsumo,
          quantidade,
          unidade,
          categoria,
          urgencia,
          observacao: mensagem,
          funcionario_nome: func.nome
        });
        const compraItemId = reg && reg.item && reg.item.id ? Number(reg.item.id) : null;
        const inserted = await db.execute(
          `INSERT INTO cozinha_avisos
             (funcionario_id, funcionario_nome, tipo, item_nome, quantidade, unidade, categoria, urgencia, mensagem, compra_item_id, status)
           VALUES (?, ?, 'falta_insumo', ?, ?, ?, ?, ?, ?, ?, 'novo')`,
          [func.id, func.nome, nomeInsumo, quantidade, unidade, categoria, urgencia, mensagem, compraItemId]
        );
        const row = await db.queryOne(
          `SELECT a.*, c.status AS compra_status
           FROM cozinha_avisos a
           LEFT JOIN compras_lista c ON c.id = a.compra_item_id
           WHERE a.id = ?`,
          [inserted.lastInsertRowid]
        );
        if (row) criados.push(formatarAvisoCozinha(row));
      }

      return res.json(201, {
        success: true,
        total_itens: criados.length,
        avisos: criados,
        message: criados.length > 1
          ? `${criados.length} itens enviados para a Lista de Compras e Administração.`
          : 'Falta registrada! Já aparece na Lista de Compras e para a Administração.'
      });
    }

    if (!mensagem && !rawItemInput) {
      return res.json(400, {
        success: false,
        message: 'Escreva sua sugestão ou aviso antes de enviar.'
      });
    }

    const inserted = await db.execute(
      `INSERT INTO cozinha_avisos
         (funcionario_id, funcionario_nome, tipo, item_nome, quantidade, unidade, categoria, urgencia, mensagem, compra_item_id, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 'novo')`,
      [func.id, func.nome, tipo, rawItemInput.slice(0, 120), quantidade, unidade, categoria, urgencia, mensagem || rawItemInput]
    );
    const created = await db.queryOne(
      `SELECT a.*, NULL AS compra_status FROM cozinha_avisos a WHERE a.id = ?`,
      [inserted.lastInsertRowid]
    );

    return res.json(201, {
      success: true,
      total_itens: 1,
      avisos: created ? [formatarAvisoCozinha(created)] : [],
      message: 'Comunicação enviada diretamente para a Administração.'
    });
  } catch (error) {
    console.error('Erro ao registrar aviso da cozinha:', error);
    return res.json(500, { success: false, message: 'Erro ao enviar comunicação.', error: error.message });
  }
}

/**
 * GET /api/admin/cozinha/avisos
 * Lista avisos da cozinha e contadores para o Módulo ADM.
 */
async function listarAvisosCozinhaAdmin(req, res) {
  try {
    const db = getDb();
    await ensureFuncionariosTables(db);
    await ensureComprasTables(db);
    if (!(await exigirAcessoAdmCozinha(req, res, db))) return;

    const rows = await db.query(
      `SELECT a.*, c.status AS compra_status
       FROM cozinha_avisos a
       LEFT JOIN compras_lista c ON c.id = a.compra_item_id
       ORDER BY
         CASE WHEN a.status = 'novo' THEN 0 WHEN a.status = 'lido' THEN 1 ELSE 2 END ASC,
         CASE WHEN a.urgencia = 'urgente' THEN 0 ELSE 1 END ASC,
         a.id DESC
       LIMIT 150`
    );

    const statsRow = await db.queryOne(
      `SELECT
         COALESCE(SUM(CASE WHEN status = 'novo' THEN 1 ELSE 0 END), 0) AS novos,
         COALESCE(SUM(CASE WHEN status != 'resolvido' AND tipo = 'falta_insumo' THEN 1 ELSE 0 END), 0) AS faltas_abertas,
         COALESCE(SUM(CASE WHEN status != 'resolvido' AND tipo != 'falta_insumo' THEN 1 ELSE 0 END), 0) AS sugestoes_abertas,
         COALESCE(SUM(CASE WHEN status = 'resolvido' THEN 1 ELSE 0 END), 0) AS resolvidos
       FROM cozinha_avisos`
    );

    return res.json(200, {
      success: true,
      avisos: (rows || []).map(formatarAvisoCozinha),
      resumo: {
        novos: Number((statsRow && statsRow.novos) || 0),
        faltas_abertas: Number((statsRow && statsRow.faltas_abertas) || 0),
        sugestoes_abertas: Number((statsRow && statsRow.sugestoes_abertas) || 0),
        resolvidos: Number((statsRow && statsRow.resolvidos) || 0)
      }
    });
  } catch (error) {
    console.error('Erro ao listar avisos da cozinha (ADM):', error);
    return res.json(500, { success: false, message: 'Erro ao consultar recados da cozinha.', error: error.message });
  }
}

/**
 * POST /api/admin/cozinha/avisos/atualizar
 * Atualiza status, grava resposta administrativa ou encaminha sugestão para a Lista de Compras.
 */
async function atualizarAvisoCozinhaAdmin(req, res) {
  try {
    const db = getDb();
    await ensureFuncionariosTables(db);
    await ensureComprasTables(db);
    if (!(await exigirAcessoAdmCozinha(req, res, db))) return;

    const body = req.body || {};
    const avisoId = Number(body.id || 0);
    if (!avisoId) {
      return res.json(400, { success: false, message: 'ID do aviso inválido.' });
    }

    const existing = await db.queryOne('SELECT * FROM cozinha_avisos WHERE id = ?', [avisoId]);
    if (!existing) {
      return res.json(404, { success: false, message: 'Aviso não encontrado.' });
    }

    let nextStatus = String(existing.status || 'novo');
    if (body.status !== undefined && body.status !== null && body.status !== '') {
      const candidate = String(body.status).trim().toLowerCase();
      if (!STATUS_AVISO_VALIDOS.has(candidate)) {
        return res.json(400, { success: false, message: 'Status inválido.' });
      }
      nextStatus = candidate;
    }

    const nextResposta = body.resposta_admin !== undefined
      ? String(body.resposta_admin || '').trim().slice(0, 500)
      : String(existing.resposta_admin || '');

    let compraItemId = existing.compra_item_id ? Number(existing.compra_item_id) : null;
    let itemNome = String(existing.item_nome || '');
    let compraAdicionada = false;

    if (body.enviar_para_compras === true && !compraItemId) {
      const nomeParaCompra = String(body.item_nome || itemNome || existing.mensagem || '').trim().slice(0, 120);
      if (!nomeParaCompra) {
        return res.json(400, { success: false, message: 'Informe o nome do produto para incluir em Compras.' });
      }
      const reg = await registrarFaltaInsumoDaCozinha(db, {
        nome_insumo: nomeParaCompra,
        quantidade: body.quantidade || existing.quantidade || '1',
        unidade: body.unidade || existing.unidade || 'un',
        categoria: body.categoria || existing.categoria || 'Geral',
        urgencia: existing.urgencia || 'normal',
        observacao: existing.mensagem || '',
        funcionario_nome: existing.funcionario_nome || 'Cozinha'
      });
      if (reg && reg.item && reg.item.id) {
        compraItemId = Number(reg.item.id);
        compraAdicionada = true;
      }
      if (!itemNome) {
        itemNome = nomeParaCompra;
      }
    }

    await db.execute(
      `UPDATE cozinha_avisos
       SET status = ?, resposta_admin = ?, compra_item_id = ?, item_nome = ?, atualizado_em = CURRENT_TIMESTAMP
       WHERE id = ?`,
      [nextStatus, nextResposta, compraItemId, itemNome, avisoId]
    );

    const updated = await db.queryOne(
      `SELECT a.*, c.status AS compra_status
       FROM cozinha_avisos a
       LEFT JOIN compras_lista c ON c.id = a.compra_item_id
       WHERE a.id = ?`,
      [avisoId]
    );

    return res.json(200, {
      success: true,
      aviso: formatarAvisoCozinha(updated),
      compra_adicionada: compraAdicionada,
      message: compraAdicionada
        ? 'Item adicionado na Lista de Compras e aviso atualizado!'
        : 'Aviso atualizado com sucesso!'
    });
  } catch (error) {
    console.error('Erro ao atualizar aviso da cozinha (ADM):', error);
    return res.json(500, { success: false, message: 'Erro ao atualizar aviso.', error: error.message });
  }
}

/**
 * POST /api/admin/cozinha/avisos/excluir
 * Remove um aviso da caixa da administração.
 */
async function excluirAvisoCozinhaAdmin(req, res) {
  try {
    const db = getDb();
    await ensureFuncionariosTables(db);
    if (!(await exigirAcessoAdmCozinha(req, res, db))) return;

    const avisoId = Number((req.body && req.body.id) || 0);
    if (!avisoId) {
      return res.json(400, { success: false, message: 'ID do aviso inválido.' });
    }

    const existing = await db.queryOne('SELECT id FROM cozinha_avisos WHERE id = ?', [avisoId]);
    if (!existing) {
      return res.json(404, { success: false, message: 'Aviso não encontrado.' });
    }

    await db.execute('DELETE FROM cozinha_avisos WHERE id = ?', [avisoId]);
    return res.json(200, { success: true, message: 'Registro removido com sucesso.' });
  } catch (error) {
    console.error('Erro ao excluir aviso da cozinha (ADM):', error);
    return res.json(500, { success: false, message: 'Erro ao excluir aviso.', error: error.message });
  }
}

module.exports = {
  SEED_FUNCIONARIOS_INICIAIS,
  ensureFuncionariosTables,
  listarFuncionarios,
  salvarFuncionario,
  aprovarFuncionarioAdmin,
  excluirFuncionario,
  obterEscala,
  salvarEscalaItem,
  copiarSemanaEscala,
  confirmarPresencaEscala,
  obterFechamentoFuncionarios,
  lancarDiaria,
  excluirDiaria,
  confirmarPagamentoFuncionario,
  listarNomesFuncionariosApp,
  registrarFuncionarioApp,
  loginFuncionarioApp,
  obterResumoFuncionarioApp,
  confirmarEscalaFuncionarioApp,
  listarMeusAvisosCozinhaApp,
  criarAvisoCozinhaApp,
  listarAvisosCozinhaAdmin,
  atualizarAvisoCozinhaAdmin,
  excluirAvisoCozinhaAdmin
};
