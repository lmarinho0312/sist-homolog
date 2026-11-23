const { getDb } = require('../database/db');
const { obterTaxaRepasse, obterNomeBairroCanonica } = require('../utils/rateResolver');
const { extrairItensEPagamentoPedido } = require('../utils/orderParser');

/**
 * Extrai metadados detalhados de contato do cliente e do pedido a partir da linha do banco e do texto_bruto
 * no formato estruturado para auditoria/consulta na aba Histórico.
 */
function extrairDetalhesAuditoriaPedido(e) {
  const rawStr = e.texto_bruto ? String(e.texto_bruto).trim() : '';
  let parsedRaw = null;
  let orderInfo99 = null;

  if (rawStr.startsWith('{')) {
    try {
      parsedRaw = JSON.parse(rawStr);
      orderInfo99 = parsedRaw.data?.order_info || parsedRaw.data || null;
    } catch (_) {}
  }

  const addr99 = orderInfo99?.receive_address || null;
  const shop99 = orderInfo99?.shop || null;
  const ifoodCustomer = parsedRaw?.customer || null;
  const ifoodAddr = parsedRaw?.delivery?.deliveryAddress || null;

  // 1. Nome completo do cliente
  const nome99 = addr99?.name || [addr99?.first_name, addr99?.last_name].filter(Boolean).join(' ');
  const nomeIfood = ifoodCustomer?.name;
  const nomeCompleto = String(nome99 || nomeIfood || e.cliente || 'Não informado').trim();

  // 2. Telefone real e código do país
  const telRealRaw = addr99?.phone || ifoodCustomer?.phone?.number || e.telefone_cliente || '';
  const telefoneReal = String(telRealRaw).trim() || 'Não informado';
  const codigoPais = addr99?.calling_code || (telefoneReal !== 'Não informado' && !telefoneReal.startsWith('0800') ? '+55' : '');

  // 3. Telefone virtual e Localizador
  const telVirtualRaw = addr99?.virtual_phone_number
    || (String(e.telefone_cliente || '').startsWith('0800') ? String(e.telefone_cliente).trim() : '')
    || '';
  const localizador = String(
    e.localizador
    || addr99?.locator
    || ifoodCustomer?.phone?.localizer
    || parsedRaw?.delivery?.pickupCode
    || ''
  ).trim() || null;

  // 4. Endereço detalhado
  const bairroCadastro = obterNomeBairroCanonica(e.bairro, e.endereco, e.texto_bruto) || e.bairro || null;
  const bairroOriginal = String(addr99?.district || ifoodAddr?.neighborhood || '').trim() || null;
  const cidade = String(addr99?.city || ifoodAddr?.city || 'Teresópolis').trim();
  const uf = String(addr99?.state || ifoodAddr?.state || 'RJ').trim();
  const cep = String(addr99?.postal_code || ifoodAddr?.postalCode || '').trim() || null;
  const enderecoBase = String(e.endereco || addr99?.poi_address || addr99?.poi_display_name || ifoodAddr?.formattedAddress || 'Não informado').trim();

  // 5. Loja / Origem e Código de Entrega
  const lojaNome = String(
    shop99?.shop_name
    || parsedRaw?.merchant?.name
    || parsedRaw?.nomeLoja
    || ''
  ).trim() || null;

  const handoverCode = String(
    orderInfo99?.handover_code
    || parsedRaw?.delivery?.pickupCode
    || ''
  ).trim() || null;

  // 6. Itens do pedido (com subitens/molhos de forma limpa)
  let itensFormatados = [];
  const items99 = orderInfo99?.order_items || parsedRaw?.order_items || null;
  if (Array.isArray(items99) && items99.length > 0) {
    itensFormatados = items99.map(it => {
      const qtd = Number(it.amount || it.quantity || 1);
      const subList = Array.isArray(it.sub_item_list) ? it.sub_item_list : [];
      const subNomes = subList
        .map(sub => {
          const sQtd = Number(sub.amount || sub.quantity || 1);
          return `${sQtd > 1 ? sQtd + 'x ' : ''}${String(sub.name || '').trim()}`;
        })
        .filter(Boolean);
      const remark = String(it.remark || '').trim();
      if (remark) subNomes.push(remark);
      return {
        qtd,
        nome: String(it.name || 'Item').trim(),
        complementos: subNomes.join(', ') || null
      };
    });
  } else {
    const parsedOrder = extrairItensEPagamentoPedido(e.origem, e.texto_bruto, e.pedido_id);
    if (Array.isArray(parsedOrder.itens) && parsedOrder.itens.length > 0) {
      itensFormatados = parsedOrder.itens.map(it => ({
        qtd: Number(it.qtd || 1),
        nome: String(it.nome || 'Item').trim(),
        complementos: it.obs ? String(it.obs).trim() : null
      }));
    }
  }

  const grupoEfetivo = (e.motoboy_grupo === 'SPEED' || e.pedido_grupo === 'SPEED') ? 'SPEED' : 'VELOZ';
  const taxaEfetiva = (e.taxa_entrega !== null && e.taxa_entrega !== undefined && Number(e.taxa_entrega) > 0)
    ? Number(e.taxa_entrega)
    : obterTaxaRepasse(e.bairro, e.endereco, e.texto_bruto, grupoEfetivo);

  return {
    pedido_id: e.pedido_id,
    numero_pedido: e.numero_pedido,
    status: e.status,
    origem: e.origem || 'MANUAL',
    pedido_id_origem: e.pedido_id_origem || null,
    loja_nome: lojaNome,
    grupo: e.pedido_grupo || e.motoboy_grupo || null,
    cliente: nomeCompleto,
    telefone_cliente: telefoneReal,
    codigo_pais: codigoPais,
    telefone_virtual: telVirtualRaw || null,
    localizador,
    endereco: enderecoBase,
    bairro: bairroCadastro,
    bairro_original: bairroOriginal,
    cidade_uf: `${cidade} - ${uf}`,
    cep,
    itens: itensFormatados,
    handover_code: handoverCode,
    taxa_repasse: taxaEfetiva,
    taxa_entrega: taxaEfetiva,
    criado_em: e.criado_em || null,
    data_inicio: e.data_inicio || null,
    data_fim: e.data_fim || null,
    duracao_minutos: e.duracao_minutos !== null ? Math.max(0, Math.round(e.duracao_minutos)) : 0,
    motoboy: {
      id: e.motoboy_id || null,
      nome: e.motoboy_nome || null,
      telefone: e.motoboy_telefone || null,
      grupo: e.motoboy_grupo || null
    }
  };
}

/**
 * Pesquisa sob demanda no banco de dados para a aba Histórico do painel da cozinha.
 * IMPORTANTE: Nunca faz leitura completa da tabela. Só consulta o banco quando há filtro de busca (q e/ou data)
 * e limita estritamente os resultados (LIMIT 25).
 * GET /api/admin/historico?q=...&data=YYYY-MM-DD&status=todos|entregue|cancelado
 */
async function listarHistoricoEntregas(req, res) {
  try {
    const queryParams = req.query || {};
    const rawQ = String(queryParams.q || '').trim();
    const rawData = String(queryParams.data || '').trim();
    const rawStatus = String(queryParams.status || 'todos').trim().toLowerCase();

    // Proteção contra leitura integral do banco: exige ao menos um termo de pesquisa ou data
    if (!rawQ && !rawData) {
      return res.json(200, {
        success: true,
        total: 0,
        entregas: [],
        requires_filter: true,
        message: 'Informe o número do pedido, nome do cliente, telefone, localizador ou data para pesquisar no banco de dados.'
      });
    }

    const db = getDb();
    const conditions = [];
    const params = [];

    // Filtro por tokens do termo de busca (permite buscar "#662001", "emanuela l.", "Paulo S #506006", telefone ou localizador)
    if (rawQ) {
      const tokens = rawQ
        .replace(/#/g, ' ')
        .split(/\s+/)
        .map(t => t.replace(/^[#.,;:-]+|[#.,;:-]+$/g, '').trim())
        .filter(Boolean)
        .slice(0, 5);

      if (tokens.length === 0) {
        return res.json(200, {
          success: true,
          total: 0,
          entregas: [],
          message: 'Termo de busca inválido.'
        });
      }

      tokens.forEach(token => {
        // Se for uma inicial de 1 letra (ex: "emanuela l." ou "Paulo S"), filtra especificamente como inicial de sobrenome no nome do cliente
        if (token.length === 1 && /^[a-zA-ZÀ-ÿ]$/.test(token)) {
          conditions.push(`(p.cliente LIKE ? OR p.cliente LIKE ?)`);
          params.push(`% ${token}%`, `${token}%`);
          return;
        }
        const likeVal = `%${token}%`;
        conditions.push(`(
          p.numero_pedido LIKE ?
          OR p.cliente LIKE ?
          OR p.telefone_cliente LIKE ?
          OR p.localizador LIKE ?
          OR p.endereco LIKE ?
          OR p.bairro LIKE ?
          OR p.pedido_id_origem = ?
        )`);
        params.push(likeVal, likeVal, likeVal, likeVal, likeVal, likeVal, token);
      });
    }

    // Filtro opcional por data (YYYY-MM-DD)
    if (rawData && /^\d{4}-\d{2}-\d{2}$/.test(rawData)) {
      conditions.push(`p.criado_em >= ? AND p.criado_em <= ?`);
      params.push(`${rawData} 00:00:00`, `${rawData} 23:59:59`);
    }

    // Filtro opcional por status (por padrão busca TODOS, incluindo 'cancelado' e 'entregue')
    if (rawStatus && rawStatus !== 'todos') {
      if (rawStatus === 'cancelado') {
        conditions.push(`p.status IN ('cancelado', 'cancelamento_solicitado')`);
      } else {
        conditions.push(`p.status = ?`);
        params.push(rawStatus);
      }
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const entregas = await db.query(`
      SELECT p.id as pedido_id,
             p.numero_pedido,
             p.status,
             p.origem,
             p.pedido_id_origem,
             p.grupo as pedido_grupo,
             p.cliente,
             p.telefone_cliente,
             p.localizador,
             p.endereco,
             p.bairro,
             p.taxa_entrega,
             p.texto_bruto,
             p.criado_em,
             p.data_inicio,
             p.data_fim,
             m.id as motoboy_id,
             m.nome as motoboy_nome,
             m.telefone as motoboy_telefone,
             m.grupo as motoboy_grupo,
             CASE 
               WHEN p.data_fim IS NOT NULL AND p.data_inicio IS NOT NULL THEN ROUND((julianday(p.data_fim) - julianday(p.data_inicio)) * 1440)
               WHEN p.data_inicio IS NOT NULL THEN ROUND((julianday(DATETIME('now', '-3 hours')) - julianday(p.data_inicio)) * 1440)
               ELSE 0
             END as duracao_minutos
      FROM pedidos p
      LEFT JOIN motoboys m ON p.motoboy_id = m.id
      ${whereClause}
      ORDER BY p.id DESC
      LIMIT 25
    `, params);

    return res.json(200, {
      success: true,
      total: entregas.length,
      entregas: entregas.map(extrairDetalhesAuditoriaPedido)
    });
  } catch (error) {
    console.error('❌ Erro ao pesquisar histórico de entregas:', error);
    return res.json(500, { success: false, message: 'Erro interno ao pesquisar no histórico.', error: error.message });
  }
}

/**
 * Consulta a rota GPS percorrida de um pedido específico
 * GET /api/admin/historico/rota?pedido_id=X
 */
async function obterRotaPedido(req, res) {
  try {
    const pedido_id = req.query.pedido_id;

    if (!pedido_id) {
      return res.json(400, { success: false, message: 'ID do pedido é obrigatório (query param pedido_id).' });
    }

    const db = getDb();
    const pedidoIdNum = Number(pedido_id);

    const pedido = await db.queryOne(`
      SELECT p.id, p.numero_pedido, p.status, p.data_inicio, p.data_fim,
             m.nome as motoboy_nome, m.telefone as motoboy_telefone,
             CASE 
               WHEN p.data_fim IS NOT NULL THEN ROUND((julianday(p.data_fim) - julianday(p.data_inicio)) * 1440)
               ELSE ROUND((julianday(DATETIME('now', '-3 hours')) - julianday(p.data_inicio)) * 1440)
             END as duracao_minutos
      FROM pedidos p
      LEFT JOIN motoboys m ON p.motoboy_id = m.id
      WHERE p.id = ?
    `, [pedidoIdNum]);

    if (!pedido) {
      return res.json(404, { success: false, message: 'Pedido não encontrado.' });
    }

    const pontos = await db.query(`
      SELECT id, latitude, longitude, velocidade, criado_em
      FROM pedido_rotas
      WHERE pedido_id = ?
      ORDER BY id ASC
    `, [pedidoIdNum]);

    return res.json(200, {
      success: true,
      pedido: {
        id: pedido.id,
        numero_pedido: pedido.numero_pedido,
        status: pedido.status,
        data_inicio: pedido.data_inicio,
        data_fim: pedido.data_fim,
        duracao_minutos: pedido.duracao_minutos !== null ? Math.max(0, Math.round(pedido.duracao_minutos)) : 0,
        motoboy: {
          nome: pedido.motoboy_nome || 'Desconhecido',
          telefone: pedido.motoboy_telefone || '-'
        }
      },
      total_pontos: pontos.length,
      pontos: pontos.map(p => ({
        id: p.id,
        latitude: Number(p.latitude),
        longitude: Number(p.longitude),
        velocidade: Number(p.velocidade || 0),
        criado_em: p.criado_em
      }))
    });
  } catch (error) {
    console.error('❌ Erro ao obter rota do pedido:', error);
    return res.json(500, { success: false, message: 'Erro interno ao obter rota.', error: error.message });
  }
}

module.exports = {
  listarHistoricoEntregas,
  obterRotaPedido
};
