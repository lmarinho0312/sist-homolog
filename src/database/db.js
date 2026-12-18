const fs = require('fs');
const path = require('path');
const config = require('../config/env');

let dbInstance = null;

/**
 * Retorna a instância do banco de dados.
 * - Em produção (Vercel): usa o Turso (libSQL) via TURSO_URL + TURSO_TOKEN
 * - Em desenvolvimento local: usa node:sqlite nativo
 */
function getDb() {
  if (dbInstance) {
    return dbInstance;
  }

  // MODO PRODUÇÃO: Turso (libSQL compatível com SQLite)
  if (config.TURSO_URL && config.TURSO_TOKEN) {
    const { createClient } = require('@libsql/client');
    const client = createClient({
      url: config.TURSO_URL,
      authToken: config.TURSO_TOKEN
    });

    // Função de resiliência com retry exponencial contra oscilações de rede com o Turso
    async function executeWithRetry(fn, maxRetries = 3, initialDelayMs = 250) {
      let attempt = 0;
      while (true) {
        try {
          return await fn();
        } catch (err) {
          // Erros de constraint (ex: UNIQUE) não são erros de rede e não devem sofrer retry
          if (err && err.message && (err.message.includes('UNIQUE') || err.message.includes('constraint'))) {
            throw err;
          }
          attempt++;
          if (attempt >= maxRetries) {
            console.error(`❌ Falha definitiva na operação com Turso após ${attempt} tentativas:`, err.message);
            throw err;
          }
          const delay = initialDelayMs * Math.pow(2, attempt - 1);
          console.warn(`⚠️ Oscilação na conexão com Turso (tentativa ${attempt}/${maxRetries}): ${err.message}. Retentando em ${delay}ms...`);
          await new Promise(r => setTimeout(r, delay));
        }
      }
    }

    // Wrapper que emula a API síncrona do node:sqlite mas usa o Turso async com retry automático
    dbInstance = {
      _client: client,
      _isTurso: true,
      prepare: (sql) => ({
        get: (...args) => {
          throw new Error('Turso é assíncrono. Use await db.query() diretamente nos controllers.');
        },
        all: (...args) => {
          throw new Error('Turso é assíncrono. Use await db.query() diretamente nos controllers.');
        },
        run: (...args) => {
          throw new Error('Turso é assíncrono. Use await db.execute() diretamente nos controllers.');
        }
      }),
      // API assíncrona real resiliente para uso nos controllers
      query: async (sql, args = []) => {
        return executeWithRetry(async () => {
          const result = await client.execute({ sql, args });
          return result.rows;
        });
      },
      queryOne: async (sql, args = []) => {
        return executeWithRetry(async () => {
          const result = await client.execute({ sql, args });
          return result.rows[0] || null;
        });
      },
      execute: async (sql, args = []) => {
        return executeWithRetry(async () => {
          const result = await client.execute({ sql, args });
          return {
            changes: result.rowsAffected,
            lastInsertRowid: result.lastInsertRowid
          };
        });
      },
      exec: async (sql) => {
        return executeWithRetry(async () => {
          await client.executeMultiple(sql);
        });
      }
    };

    console.log('✅ Banco de dados Turso (nuvem) conectado com resiliência ativa.');
    return dbInstance;
  }

  // MODO LOCAL: node:sqlite nativo do Node.js v22+
  const { DatabaseSync } = require('node:sqlite');
  let dbPath = path.resolve(__dirname, '../../', config.DB_PATH);

  // Na Vercel (serverless) sem Turso, o sistema de arquivos raiz é estritamente Read-Only.
  // Usamos o diretório /tmp onde temos permissão de escrita para o SQLite.
  if (process.env.VERCEL && !config.TURSO_URL) {
    dbPath = path.join('/tmp', 'homologacao.sqlite');
  }

  const dbDir = path.dirname(dbPath);
  if (!fs.existsSync(dbDir)) {
    fs.mkdirSync(dbDir, { recursive: true });
  }

  const localDb = new DatabaseSync(dbPath);
  localDb.exec('PRAGMA foreign_keys = ON;');

  // Garante que todas as tabelas existam automaticamente
  try {
    localDb.exec(`
CREATE TABLE IF NOT EXISTS motoboys (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    nome TEXT NOT NULL,
    telefone TEXT UNIQUE NOT NULL,
    senha TEXT NOT NULL,
    traccar_device_id TEXT UNIQUE NOT NULL,
    grupo TEXT NOT NULL DEFAULT 'VELOZ',
    latitude REAL,
    longitude REAL,
    velocidade REAL DEFAULT 0,
    ultima_atualizacao DATETIME,
    status TEXT NOT NULL DEFAULT 'aprovado',
    chave_pix TEXT,
    criado_em DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS pedidos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    numero_pedido TEXT NOT NULL,
    motoboy_id INTEGER,
    status TEXT NOT NULL DEFAULT 'disponivel',
    grupo TEXT NULL,
    origem TEXT DEFAULT 'MANUAL',
    pedido_id_origem TEXT,
    cliente TEXT,
    endereco TEXT,
    bairro TEXT,
    taxa_entrega REAL DEFAULT 0.0,
    telefone_cliente TEXT,
    localizador TEXT,
    texto_bruto TEXT,
    prestacao_status TEXT DEFAULT 'pendente',
    prestacao_maquininha INTEGER DEFAULT 0,
    prestacao_atualizado_em DATETIME NULL,
    data_inicio DATETIME NULL,
    data_fim DATETIME NULL,
    criado_em DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (motoboy_id) REFERENCES motoboys(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS pedido_rotas (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    pedido_id INTEGER NOT NULL,
    motoboy_id INTEGER NOT NULL,
    latitude REAL NOT NULL,
    longitude REAL NOT NULL,
    velocidade REAL DEFAULT 0,
    criado_em DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (pedido_id) REFERENCES pedidos(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS taxa_bairro (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    bairro TEXT NOT NULL UNIQUE COLLATE NOCASE,
    taxa REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS taxa_bairro_speed (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    bairro TEXT NOT NULL UNIQUE COLLATE NOCASE,
    taxa REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS pagamentos_motoboys (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    motoboy_id INTEGER NOT NULL,
    periodo TEXT NOT NULL,
    data_referencia TEXT NOT NULL,
    valor REAL NOT NULL,
    status TEXT NOT NULL DEFAULT 'confirmado',
    criado_em DATETIME DEFAULT CURRENT_TIMESTAMP,
    confirmado_em DATETIME DEFAULT CURRENT_TIMESTAMP,
    confirmado_por TEXT DEFAULT 'ADMIN',
    FOREIGN KEY (motoboy_id) REFERENCES motoboys(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS ifood_events (
    id TEXT PRIMARY KEY,
    code TEXT NOT NULL,
    order_id TEXT,
    merchant_id TEXT,
    payload TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS insumos_catalogo (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    nome TEXT NOT NULL UNIQUE COLLATE NOCASE,
    categoria TEXT NOT NULL DEFAULT 'Geral',
    unidade_padrao TEXT NOT NULL DEFAULT 'un',
    fornecedor_padrao TEXT DEFAULT '',
    ultimo_preco REAL DEFAULT NULL,
    vezes_comprado INTEGER NOT NULL DEFAULT 0,
    ultima_compra_em DATETIME DEFAULT NULL,
    criado_em DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS compras_lista (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    insumo_id INTEGER NULL,
    nome_insumo TEXT NOT NULL,
    categoria TEXT NOT NULL DEFAULT 'Geral',
    quantidade TEXT NOT NULL DEFAULT '1',
    unidade TEXT NOT NULL DEFAULT 'un',
    prioridade TEXT NOT NULL DEFAULT 'normal',
    status TEXT NOT NULL DEFAULT 'pendente',
    preco_pago REAL DEFAULT NULL,
    observacao TEXT DEFAULT '',
    arquivado INTEGER NOT NULL DEFAULT 0,
    comprado_em DATETIME DEFAULT NULL,
    criado_em DATETIME DEFAULT CURRENT_TIMESTAMP,
    atualizado_em DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (insumo_id) REFERENCES insumos_catalogo(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS contas_pagar (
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
);

CREATE TABLE IF NOT EXISTS boletos_rascunhos (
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
);

CREATE TABLE IF NOT EXISTS fornecedores_favoritos (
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
);

CREATE TABLE IF NOT EXISTS app_bootstrap_flags (
    chave TEXT PRIMARY KEY,
    valor TEXT DEFAULT '',
    criado_em DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS funcionarios (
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
);

CREATE TABLE IF NOT EXISTS funcionarios_escala (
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
);

CREATE TABLE IF NOT EXISTS funcionarios_diarias (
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
);

CREATE TABLE IF NOT EXISTS insights_relatorios (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    periodo TEXT NOT NULL,
    data_inicio TEXT DEFAULT '',
    data_fim TEXT DEFAULT '',
    metricas_json TEXT DEFAULT '{}',
    analise_json TEXT DEFAULT '{}',
    modelo_utilizado TEXT DEFAULT '',
    criado_em DATETIME DEFAULT CURRENT_TIMESTAMP
);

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
);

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
);

CREATE TABLE IF NOT EXISTS insights_conversas (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    especialista TEXT NOT NULL DEFAULT 'geral',
    role TEXT NOT NULL DEFAULT 'user',
    mensagem TEXT NOT NULL DEFAULT '',
    meta_json TEXT DEFAULT '{}',
    criado_em DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS insights_memoria_negocio (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    categoria TEXT NOT NULL DEFAULT 'geral',
    conteudo TEXT NOT NULL,
    criado_em DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS adm_config (
    chave TEXT PRIMARY KEY,
    valor TEXT NOT NULL DEFAULT '',
    atualizado_em DATETIME DEFAULT CURRENT_TIMESTAMP
);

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
);

CREATE INDEX IF NOT EXISTS idx_pedidos_motoboy_status ON pedidos(motoboy_id, status);
CREATE INDEX IF NOT EXISTS idx_pedidos_status ON pedidos(status);
CREATE INDEX IF NOT EXISTS idx_pedidos_criado_em ON pedidos(criado_em);
CREATE INDEX IF NOT EXISTS idx_pedidos_status_criado ON pedidos(status, criado_em);
CREATE INDEX IF NOT EXISTS idx_pedidos_origem_id ON pedidos(origem, pedido_id_origem);
CREATE UNIQUE INDEX IF NOT EXISTS idx_pedidos_ifood_unique_origem ON pedidos(origem, pedido_id_origem) WHERE origem = 'IFOOD' AND pedido_id_origem IS NOT NULL AND pedido_id_origem != '';
CREATE INDEX IF NOT EXISTS idx_ifood_events_order_id ON ifood_events(order_id);
CREATE INDEX IF NOT EXISTS idx_ifood_events_created_at ON ifood_events(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_compras_lista_status_arq ON compras_lista(arquivado, status);
CREATE INDEX IF NOT EXISTS idx_insumos_catalogo_freq ON insumos_catalogo(vezes_comprado DESC, nome ASC);
CREATE INDEX IF NOT EXISTS idx_contas_pagar_status_venc ON contas_pagar(status, data_vencimento);
CREATE INDEX IF NOT EXISTS idx_contas_pagar_barras ON contas_pagar(codigo_barras);
CREATE INDEX IF NOT EXISTS idx_boletos_rascunhos_status ON boletos_rascunhos(status, criado_em DESC);
CREATE INDEX IF NOT EXISTS idx_forn_fav_cnpj ON fornecedores_favoritos(cnpj_normalizado);
CREATE INDEX IF NOT EXISTS idx_forn_fav_nome ON fornecedores_favoritos(nome_normalizado);
CREATE INDEX IF NOT EXISTS idx_funcionarios_ativo ON funcionarios(ativo, nome);
CREATE INDEX IF NOT EXISTS idx_func_escala_data ON funcionarios_escala(data);
CREATE INDEX IF NOT EXISTS idx_func_escala_func_data ON funcionarios_escala(funcionario_id, data);
CREATE INDEX IF NOT EXISTS idx_func_diarias_data ON funcionarios_diarias(data);
CREATE INDEX IF NOT EXISTS idx_func_diarias_func_status ON funcionarios_diarias(funcionario_id, status, data);
CREATE INDEX IF NOT EXISTS idx_insights_rel_criado ON insights_relatorios(criado_em DESC);
CREATE INDEX IF NOT EXISTS idx_campanhas_trafego_status ON campanhas_trafego(status, criado_em DESC);
CREATE INDEX IF NOT EXISTS idx_insights_pesquisas_criado ON insights_pesquisas_mercado(contexto, criado_em DESC);
CREATE INDEX IF NOT EXISTS idx_insights_conv_esp ON insights_conversas(especialista, id DESC);
CREATE INDEX IF NOT EXISTS idx_insights_mem_cat ON insights_memoria_negocio(categoria, id DESC);
CREATE INDEX IF NOT EXISTS idx_cozinha_avisos_status ON cozinha_avisos(status, id DESC);
CREATE INDEX IF NOT EXISTS idx_cozinha_avisos_func ON cozinha_avisos(funcionario_id, id DESC);
    `);
  } catch (err) {
    console.warn('⚠️ Inicialização de schema local:', err.message);
  }

  // Adaptar a API local para ter os mesmos métodos assíncronos
  dbInstance = {
    _isTurso: false,
    prepare: (sql) => localDb.prepare(sql),
    query: async (sql, args = []) => {
      return localDb.prepare(sql).all(...args);
    },
    queryOne: async (sql, args = []) => {
      return localDb.prepare(sql).get(...args) || null;
    },
    execute: async (sql, args = []) => {
      const result = localDb.prepare(sql).run(...args);
      return {
        changes: result.changes,
        lastInsertRowid: result.lastInsertRowid
      };
    },
    exec: async (sql) => {
      localDb.exec(sql);
    }
  };

  console.log('✅ Banco de dados SQLite local conectado.');
  return dbInstance;
}

module.exports = { getDb };
