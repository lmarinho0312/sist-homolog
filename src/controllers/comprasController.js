const { getDb } = require('../database/db');

let comprasTablesReady = false;
let comprasTablesPromise = null;

async function ensureComprasTables(db) {
  if (comprasTablesReady) return;
  if (comprasTablesPromise) return comprasTablesPromise;

  comprasTablesPromise = (async () => {
    const statements = [
      `CREATE TABLE IF NOT EXISTS insumos_catalogo (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        nome TEXT NOT NULL UNIQUE COLLATE NOCASE,
        categoria TEXT NOT NULL DEFAULT 'Geral',
        unidade_padrao TEXT NOT NULL DEFAULT 'un',
        fornecedor_padrao TEXT DEFAULT '',
        ultimo_preco REAL DEFAULT NULL,
        vezes_comprado INTEGER NOT NULL DEFAULT 0,
        ultima_compra_em DATETIME DEFAULT NULL,
        criado_em DATETIME DEFAULT CURRENT_TIMESTAMP
      )`,
      `CREATE TABLE IF NOT EXISTS compras_lista (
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
      )`,
      `CREATE INDEX IF NOT EXISTS idx_compras_lista_status_arq ON compras_lista(arquivado, status)`,
      `CREATE INDEX IF NOT EXISTS idx_insumos_catalogo_freq ON insumos_catalogo(vezes_comprado DESC, nome ASC)`
    ];

    for (const sql of statements) {
      await db.execute(sql);
    }
    comprasTablesReady = true;
  })().catch((err) => {
    comprasTablesPromise = null;
    throw err;
  });

  return comprasTablesPromise;
}

async function calcularResumoCompras(db) {
  const rows = await db.query(
    `SELECT status, COUNT(*) as total FROM compras_lista WHERE arquivado = 0 GROUP BY status`
  );
  const resumo = { pendente: 0, comprado: 0, em_falta: 0, total_ativos: 0 };
  for (const r of rows || []) {
    const qtd = Number(r.total || 0);
    if (r.status === 'pendente') resumo.pendente = qtd;
    else if (r.status === 'comprado') resumo.comprado = qtd;
    else if (r.status === 'em_falta') resumo.em_falta = qtd;
  }
  resumo.total_ativos = resumo.pendente + resumo.em_falta;
  return resumo;
}

function normalizarNumeroOpcional(val) {
  if (val === null || val === undefined || val === '') return null;
  const num = Number(String(val).replace(',', '.'));
  return Number.isFinite(num) && num >= 0 ? Number(num.toFixed(2)) : null;
}

/**
 * GET /api/admin/compras/resumo
 */
async function obterResumoCompras(req, res) {
  try {
    const db = getDb();
    await ensureComprasTables(db);
    const resumo = await calcularResumoCompras(db);
    return res.json(200, { success: true, resumo });
  } catch (error) {
    console.error('❌ Erro ao obter resumo de compras:', error);
    return res.json(500, { success: false, message: 'Erro ao obter resumo de compras.' });
  }
}

/**
 * GET /api/admin/compras/lista
 */
async function listarCompras(req, res) {
  try {
    const db = getDb();
    await ensureComprasTables(db);

    const [itens, catalogo, resumo] = await Promise.all([
      db.query(
        `SELECT c.*, ic.ultimo_preco as catalogo_ultimo_preco, ic.fornecedor_padrao
         FROM compras_lista c
         LEFT JOIN insumos_catalogo ic ON ic.id = c.insumo_id
         WHERE c.arquivado = 0
         ORDER BY
           CASE c.status WHEN 'pendente' THEN 0 WHEN 'em_falta' THEN 1 ELSE 2 END,
           CASE c.prioridade WHEN 'urgente' THEN 0 ELSE 1 END,
           c.categoria ASC,
           c.id DESC`
      ),
      db.query(
        `SELECT * FROM insumos_catalogo ORDER BY vezes_comprado DESC, nome ASC`
      ),
      calcularResumoCompras(db)
    ]);

    return res.json(200, {
      success: true,
      itens: itens || [],
      catalogo: catalogo || [],
      resumo
    });
  } catch (error) {
    console.error('❌ Erro ao listar compras:', error);
    return res.json(500, { success: false, message: 'Erro ao listar compras.' });
  }
}

/**
 * Registra falta de insumo informada pela cozinha diretamente no catálogo e na lista de compras ativa.
 * Evita duplicar itens já ativos ('pendente' ou 'em_falta') na lista, apenas elevando urgência/observação.
 */
async function registrarFaltaInsumoDaCozinha(db, {
  nome_insumo,
  quantidade = '1',
  unidade = 'un',
  categoria = 'Geral',
  urgencia = 'normal',
  observacao = '',
  funcionario_nome = 'Cozinha'
}) {
  await ensureComprasTables(db);

  const cleanNome = String(nome_insumo || '').trim().slice(0, 120);
  if (!cleanNome) {
    throw new Error('Nome do insumo é obrigatório.');
  }

  const cleanQtd = String(quantidade || '1').trim().slice(0, 30) || '1';
  const cleanUn = String(unidade || 'un').trim().slice(0, 20) || 'un';
  const cleanCat = String(categoria || 'Geral').trim().slice(0, 50) || 'Geral';
  const isUrgente = String(urgencia || '').toLowerCase() === 'urgente';
  const prioridadeFinal = isUrgente ? 'urgente' : 'normal';
  const statusFinal = isUrgente ? 'em_falta' : 'pendente';
  const cleanObsTxt = String(observacao || '').trim().slice(0, 180);
  const tagOrigem = `[Cozinha • ${String(funcionario_nome || 'Equipe').trim()}]`;
  const obsFinal = cleanObsTxt ? `${tagOrigem} ${cleanObsTxt}` : tagOrigem;

  let insumo = await db.queryOne(
    'SELECT * FROM insumos_catalogo WHERE LOWER(TRIM(nome)) = LOWER(TRIM(?))',
    [cleanNome]
  );

  let insumoId = insumo ? Number(insumo.id) : null;
  if (!insumoId) {
    const insCat = await db.execute(
      `INSERT INTO insumos_catalogo (nome, categoria, unidade_padrao) VALUES (?, ?, ?)`,
      [cleanNome, cleanCat, cleanUn]
    );
    insumoId = Number(insCat.lastInsertRowid);
  } else if (
    (cleanUn !== 'un' && insumo.unidade_padrao === 'un') ||
    (cleanCat !== 'Geral' && insumo.categoria === 'Geral')
  ) {
    await db.execute(
      `UPDATE insumos_catalogo SET categoria = ?, unidade_padrao = ? WHERE id = ?`,
      [cleanCat !== 'Geral' ? cleanCat : insumo.categoria, cleanUn !== 'un' ? cleanUn : insumo.unidade_padrao, insumoId]
    );
  }

  const existenteAtivo = await db.queryOne(
    `SELECT * FROM compras_lista
     WHERE arquivado = 0 AND status IN ('pendente', 'em_falta') AND LOWER(TRIM(nome_insumo)) = LOWER(TRIM(?))
     ORDER BY id DESC LIMIT 1`,
    [insumo ? insumo.nome : cleanNome]
  );

  if (existenteAtivo) {
    const nextPrioridade = isUrgente ? 'urgente' : existenteAtivo.prioridade;
    const nextStatus = isUrgente ? 'em_falta' : existenteAtivo.status;
    let nextObs = String(existenteAtivo.observacao || '').trim();
    if (!nextObs.includes(tagOrigem)) {
      nextObs = nextObs ? `${nextObs} | ${obsFinal}` : obsFinal;
    }
    await db.execute(
      `UPDATE compras_lista
       SET prioridade = ?, status = ?, observacao = ?, atualizado_em = CURRENT_TIMESTAMP
       WHERE id = ?`,
      [nextPrioridade, nextStatus, nextObs.slice(0, 260), Number(existenteAtivo.id)]
    );
    const updated = await db.queryOne('SELECT * FROM compras_lista WHERE id = ?', [Number(existenteAtivo.id)]);
    return { item: updated, duplicado_atualizado: true };
  }

  const insItem = await db.execute(
    `INSERT INTO compras_lista (insumo_id, nome_insumo, categoria, quantidade, unidade, prioridade, status, observacao)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      insumoId,
      insumo ? insumo.nome : cleanNome,
      cleanCat !== 'Geral' ? cleanCat : (insumo ? insumo.categoria : cleanCat),
      cleanQtd,
      cleanUn !== 'un' ? cleanUn : (insumo ? insumo.unidade_padrao : cleanUn),
      prioridadeFinal,
      statusFinal,
      obsFinal.slice(0, 260)
    ]
  );

  const item = await db.queryOne('SELECT * FROM compras_lista WHERE id = ?', [Number(insItem.lastInsertRowid)]);
  return { item, duplicado_atualizado: false };
}

/**
 * POST /api/admin/compras/adicionar
 */
async function adicionarItemCompra(req, res) {
  try {
    const db = getDb();
    await ensureComprasTables(db);

    const body = req.body || {};
    const nome = String(body.nome_insumo || '').trim();
    if (!nome) {
      return res.json(400, { success: false, message: 'Informe o nome do insumo.' });
    }

    const quantidade = String(body.quantidade || '1').trim() || '1';
    const unidadeInformada = String(body.unidade || '').trim();
    const categoriaInformada = String(body.categoria || '').trim();
    const prioridade = body.prioridade === 'urgente' ? 'urgente' : 'normal';
    const observacao = String(body.observacao || '').trim();

    let insumo = null;
    if (body.insumo_id) {
      insumo = await db.queryOne('SELECT * FROM insumos_catalogo WHERE id = ?', [Number(body.insumo_id)]);
    }
    if (!insumo) {
      insumo = await db.queryOne(
        'SELECT * FROM insumos_catalogo WHERE LOWER(TRIM(nome)) = LOWER(TRIM(?))',
        [nome]
      );
    }

    const unidadeFinal = unidadeInformada || (insumo ? insumo.unidade_padrao : 'un') || 'un';
    const categoriaFinal = categoriaInformada || (insumo ? insumo.categoria : 'Geral') || 'Geral';

    let insumoId = insumo ? Number(insumo.id) : null;
    if (!insumoId) {
      const insertCatalogo = await db.execute(
        `INSERT INTO insumos_catalogo (nome, categoria, unidade_padrao) VALUES (?, ?, ?)`,
        [nome, categoriaFinal, unidadeFinal]
      );
      insumoId = Number(insertCatalogo.lastInsertRowid);
    } else if (
      (unidadeInformada && insumo.unidade_padrao === 'un' && unidadeInformada !== 'un') ||
      (categoriaInformada && insumo.categoria === 'Geral' && categoriaInformada !== 'Geral')
    ) {
      await db.execute(
        `UPDATE insumos_catalogo SET categoria = ?, unidade_padrao = ? WHERE id = ?`,
        [categoriaFinal, unidadeFinal, insumoId]
      );
    }

    const insertItem = await db.execute(
      `INSERT INTO compras_lista (insumo_id, nome_insumo, categoria, quantidade, unidade, prioridade, status, observacao)
       VALUES (?, ?, ?, ?, ?, ?, 'pendente', ?)`,
      [insumoId, insumo ? insumo.nome : nome, categoriaFinal, quantidade, unidadeFinal, prioridade, observacao]
    );

    const item = await db.queryOne('SELECT * FROM compras_lista WHERE id = ?', [Number(insertItem.lastInsertRowid)]);
    return res.json(201, {
      success: true,
      message: 'Insumo adicionado à lista de compras.',
      item
    });
  } catch (error) {
    console.error('❌ Erro ao adicionar item de compra:', error);
    return res.json(500, { success: false, message: 'Erro ao adicionar item na lista de compras.' });
  }
}

/**
 * POST /api/admin/compras/marcar
 */
async function marcarItemCompra(req, res) {
  try {
    const db = getDb();
    await ensureComprasTables(db);

    const body = req.body || {};
    const id = Number(body.id);
    const status = String(body.status || '').trim();
    if (!id || !['pendente', 'comprado', 'em_falta'].includes(status)) {
      return res.json(400, { success: false, message: 'ID ou status inválido.' });
    }

    const itemAtual = await db.queryOne('SELECT * FROM compras_lista WHERE id = ?', [id]);
    if (!itemAtual) {
      return res.json(404, { success: false, message: 'Item não encontrado.' });
    }

    const precoPago = body.preco_pago !== undefined ? normalizarNumeroOpcional(body.preco_pago) : itemAtual.preco_pago;
    const quantidade = body.quantidade !== undefined && String(body.quantidade).trim()
      ? String(body.quantidade).trim()
      : itemAtual.quantidade;
    const observacao = body.observacao !== undefined ? String(body.observacao).trim() : itemAtual.observacao;

    if (status === 'comprado') {
      await db.execute(
        `UPDATE compras_lista
         SET status = 'comprado', quantidade = ?, preco_pago = ?, observacao = ?,
             comprado_em = COALESCE(comprado_em, CURRENT_TIMESTAMP), atualizado_em = CURRENT_TIMESTAMP
         WHERE id = ?`,
        [quantidade, precoPago, observacao, id]
      );

      if (itemAtual.insumo_id) {
        const virouCompradoAgora = itemAtual.status !== 'comprado';
        if (virouCompradoAgora) {
          if (precoPago !== null && precoPago > 0) {
            await db.execute(
              `UPDATE insumos_catalogo
               SET vezes_comprado = vezes_comprado + 1, ultima_compra_em = CURRENT_TIMESTAMP, ultimo_preco = ?
               WHERE id = ?`,
              [precoPago, itemAtual.insumo_id]
            );
          } else {
            await db.execute(
              `UPDATE insumos_catalogo
               SET vezes_comprado = vezes_comprado + 1, ultima_compra_em = CURRENT_TIMESTAMP
               WHERE id = ?`,
              [itemAtual.insumo_id]
            );
          }
        } else if (precoPago !== null && precoPago > 0) {
          await db.execute(
            `UPDATE insumos_catalogo SET ultimo_preco = ? WHERE id = ?`,
            [precoPago, itemAtual.insumo_id]
          );
        }
      }

      // Fechar automaticamente avisos da cozinha vinculados a este item de compra
      try {
        await db.execute(
          `UPDATE cozinha_avisos
           SET status = 'resolvido',
               resposta_admin = CASE WHEN TRIM(COALESCE(resposta_admin, '')) = '' THEN 'Insumo comprado pela administração.' ELSE resposta_admin END,
               atualizado_em = CURRENT_TIMESTAMP
           WHERE compra_item_id = ? AND status != 'resolvido'`,
          [id]
        );
      } catch (_) {}
    } else {
      await db.execute(
        `UPDATE compras_lista
         SET status = ?, quantidade = ?, observacao = ?, comprado_em = NULL, atualizado_em = CURRENT_TIMESTAMP
         WHERE id = ?`,
        [status, quantidade, observacao, id]
      );
    }

    const item = await db.queryOne('SELECT * FROM compras_lista WHERE id = ?', [id]);
    return res.json(200, { success: true, item });
  } catch (error) {
    console.error('❌ Erro ao atualizar status do item de compra:', error);
    return res.json(500, { success: false, message: 'Erro ao atualizar item.' });
  }
}

/**
 * POST /api/admin/compras/editar
 */
async function editarItemCompra(req, res) {
  try {
    const db = getDb();
    await ensureComprasTables(db);

    const body = req.body || {};
    const id = Number(body.id);
    const nome = String(body.nome_insumo || '').trim();
    if (!id || !nome) {
      return res.json(400, { success: false, message: 'ID e nome do insumo são obrigatórios.' });
    }

    const existente = await db.queryOne('SELECT * FROM compras_lista WHERE id = ?', [id]);
    if (!existente) {
      return res.json(404, { success: false, message: 'Item não encontrado.' });
    }

    const quantidade = String(body.quantidade || existente.quantidade || '1').trim();
    const unidade = String(body.unidade || existente.unidade || 'un').trim();
    const categoria = String(body.categoria || existente.categoria || 'Geral').trim();
    const prioridade = body.prioridade === 'urgente' ? 'urgente' : 'normal';
    const observacao = body.observacao !== undefined ? String(body.observacao).trim() : existente.observacao;

    await db.execute(
      `UPDATE compras_lista
       SET nome_insumo = ?, quantidade = ?, unidade = ?, categoria = ?, prioridade = ?, observacao = ?, atualizado_em = CURRENT_TIMESTAMP
       WHERE id = ?`,
      [nome, quantidade, unidade, categoria, prioridade, observacao, id]
    );

    const item = await db.queryOne('SELECT * FROM compras_lista WHERE id = ?', [id]);
    return res.json(200, { success: true, message: 'Item atualizado.', item });
  } catch (error) {
    console.error('❌ Erro ao editar item de compra:', error);
    return res.json(500, { success: false, message: 'Erro ao editar item.' });
  }
}

/**
 * POST /api/admin/compras/excluir
 */
async function excluirItemCompra(req, res) {
  try {
    const db = getDb();
    await ensureComprasTables(db);

    const id = Number((req.body && req.body.id) || req.query?.id);
    if (!id) {
      return res.json(400, { success: false, message: 'ID inválido.' });
    }

    await db.execute('DELETE FROM compras_lista WHERE id = ?', [id]);
    return res.json(200, { success: true, message: 'Item removido da lista.' });
  } catch (error) {
    console.error('❌ Erro ao excluir item de compra:', error);
    return res.json(500, { success: false, message: 'Erro ao excluir item.' });
  }
}

/**
 * POST /api/admin/compras/limpar-comprados
 */
async function limparComprados(req, res) {
  try {
    const db = getDb();
    await ensureComprasTables(db);

    const result = await db.execute(
      `UPDATE compras_lista SET arquivado = 1, atualizado_em = CURRENT_TIMESTAMP
       WHERE status = 'comprado' AND arquivado = 0`
    );

    return res.json(200, {
      success: true,
      removidos: Number(result.changes || 0),
      message: 'Itens já comprados arquivados da lista ativa.'
    });
  } catch (error) {
    console.error('❌ Erro ao limpar itens comprados:', error);
    return res.json(500, { success: false, message: 'Erro ao limpar itens comprados.' });
  }
}

/**
 * GET /api/admin/compras/catalogo
 */
async function listarCatalogoInsumos(req, res) {
  try {
    const db = getDb();
    await ensureComprasTables(db);
    const catalogo = await db.query(
      'SELECT * FROM insumos_catalogo ORDER BY vezes_comprado DESC, nome ASC'
    );
    return res.json(200, { success: true, catalogo: catalogo || [] });
  } catch (error) {
    console.error('❌ Erro ao listar catálogo de insumos:', error);
    return res.json(500, { success: false, message: 'Erro ao listar catálogo.' });
  }
}

/**
 * POST /api/admin/compras/catalogo/salvar
 */
async function salvarCatalogoInsumo(req, res) {
  try {
    const db = getDb();
    await ensureComprasTables(db);

    const body = req.body || {};
    const id = body.id ? Number(body.id) : null;
    const nome = String(body.nome || '').trim();
    if (!nome) {
      return res.json(400, { success: false, message: 'Nome do insumo é obrigatório.' });
    }

    const categoria = String(body.categoria || 'Geral').trim() || 'Geral';
    const unidadePadrao = String(body.unidade_padrao || 'un').trim() || 'un';
    const fornecedorPadrao = String(body.fornecedor_padrao || '').trim();
    const ultimoPreco = normalizarNumeroOpcional(body.ultimo_preco);

    if (id) {
      await db.execute(
        `UPDATE insumos_catalogo
         SET nome = ?, categoria = ?, unidade_padrao = ?, fornecedor_padrao = ?, ultimo_preco = ?
         WHERE id = ?`,
        [nome, categoria, unidadePadrao, fornecedorPadrao, ultimoPreco, id]
      );
      const item = await db.queryOne('SELECT * FROM insumos_catalogo WHERE id = ?', [id]);
      return res.json(200, { success: true, message: 'Insumo atualizado no catálogo.', item });
    }

    const existente = await db.queryOne(
      'SELECT * FROM insumos_catalogo WHERE LOWER(TRIM(nome)) = LOWER(TRIM(?))',
      [nome]
    );
    if (existente) {
      return res.json(409, { success: false, message: 'Já existe um insumo com este nome no catálogo.' });
    }

    const resInsert = await db.execute(
      `INSERT INTO insumos_catalogo (nome, categoria, unidade_padrao, fornecedor_padrao, ultimo_preco)
       VALUES (?, ?, ?, ?, ?)`,
      [nome, categoria, unidadePadrao, fornecedorPadrao, ultimoPreco]
    );
    const item = await db.queryOne('SELECT * FROM insumos_catalogo WHERE id = ?', [Number(resInsert.lastInsertRowid)]);
    return res.json(201, { success: true, message: 'Insumo cadastrado no catálogo.', item });
  } catch (error) {
    console.error('❌ Erro ao salvar insumo no catálogo:', error);
    return res.json(500, { success: false, message: 'Erro ao salvar insumo no catálogo.' });
  }
}

/**
 * POST /api/admin/compras/catalogo/excluir
 */
async function excluirCatalogoInsumo(req, res) {
  try {
    const db = getDb();
    await ensureComprasTables(db);
    const id = Number((req.body && req.body.id) || req.query?.id);
    if (!id) {
      return res.json(400, { success: false, message: 'ID inválido.' });
    }
    await db.execute('DELETE FROM insumos_catalogo WHERE id = ?', [id]);
    return res.json(200, { success: true, message: 'Insumo removido do catálogo.' });
  } catch (error) {
    console.error('❌ Erro ao excluir insumo do catálogo:', error);
    return res.json(500, { success: false, message: 'Erro ao excluir insumo.' });
  }
}

module.exports = {
  ensureComprasTables,
  registrarFaltaInsumoDaCozinha,
  obterResumoCompras,
  listarCompras,
  adicionarItemCompra,
  marcarItemCompra,
  editarItemCompra,
  excluirItemCompra,
  limparComprados,
  listarCatalogoInsumos,
  salvarCatalogoInsumo,
  excluirCatalogoInsumo
};
