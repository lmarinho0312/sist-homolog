const { getDb } = require('../database/db');
const { getPosicoesMotoboys } = require('../services/traccarService');
const { expirarPedidosPendentesDiasAnteriores, obterLimitesTurnoOperacional } = require('./pedidosController');
const { obterTaxaRepasse, obterNomeBairroCanonica, sincronizarTaxasDb } = require('../utils/rateResolver');
const memoryCache = require('../utils/memoryCache');
const { extrairItensEPagamentoPedido } = require('../utils/orderParser');
const { despacharPedidoPlataformaSeguro } = require('../services/platformDispatchService');

/**
 * Helper compartilhado: lê a lista de motoboys 1 única vez a cada 8s e serve
 * simultaneamente Mapa, Aba Entregadores e KPI de Total de Motoboys.
 */
async function obterMotoboysCached(db) {
  const cached = memoryCache.get('shared_raw_motoboys');
  if (cached) return cached;
  const rows = await db.query(
    `SELECT id, nome, telefone, traccar_device_id, latitude, longitude, velocidade, ultima_atualizacao, criado_em, grupo, status FROM motoboys ORDER BY id ASC`
  );
  memoryCache.set('shared_raw_motoboys', rows || [], 8000);
  return rows || [];
}

/**
 * Helper compartilhado: lê os pedidos em rota 1 única vez a cada 8s e serve
 * simultaneamente Mapa e Aba Entregadores.
 */
async function obterPedidosEmRotaCached(db) {
  const cached = memoryCache.get('shared_raw_pedidos_em_rota');
  if (cached) return cached;
  const { inicioTurnoHoje } = obterLimitesTurnoOperacional();
  const rows = await db.query(
    `SELECT id, numero_pedido, cliente, endereco, bairro, motoboy_id, data_inicio,
            CAST(MAX(0, (julianday(DATETIME('now', '-3 hours')) - julianday(
              CASE WHEN data_inicio IS NOT NULL AND data_inicio <= DATETIME('now', '-3 hours') THEN data_inicio ELSE COALESCE(criado_em, DATETIME('now', '-3 hours')) END
            )) * 1440) AS INTEGER) as minutos_em_rota
     FROM pedidos 
     WHERE status = 'em_rota' 
       AND criado_em >= ?
     ORDER BY data_inicio ASC`,
    [inicioTurnoHoje]
  );
  memoryCache.set('shared_raw_pedidos_em_rota', rows || [], 8000);
  return rows || [];
}

async function getPosicoesMapa(req, res) {
  try {
    const cached = memoryCache.get('admin_posicoes_mapa');
    if (cached) {
      return res.json(200, cached);
    }

    const db = getDb();
    await expirarPedidosPendentesDiasAnteriores(db);

    const [motoboys, pedidosEmRota] = await Promise.all([
      obterMotoboysCached(db),
      obterPedidosEmRotaCached(db)
    ]);

    if (!motoboys || motoboys.length === 0) {
      const respVazia = { success: true, traccar_online: false, motoboys: [] };
      memoryCache.set('admin_posicoes_mapa', respVazia, 8000);
      return res.json(200, respVazia);
    }

    const pedidosPorMotoboy = {};
    pedidosEmRota.forEach(p => {
      if (!pedidosPorMotoboy[p.motoboy_id]) {
        pedidosPorMotoboy[p.motoboy_id] = [];
      }
      pedidosPorMotoboy[p.motoboy_id].push({
        id: p.id,
        numero_pedido: p.numero_pedido,
        cliente: p.cliente || 'Cliente',
        endereco: p.endereco || '',
        bairro: p.bairro || '',
        minutos_em_rota: p.minutos_em_rota || 0,
        data_inicio: p.data_inicio
      });
    });

    // Tentar obter também do servidor Traccar se configurado
    const gpsInfo = await getPosicoesMotoboys(motoboys);

    let temGpsRealEmAlgumMotoboy = false;

    const resultado = motoboys.map((m) => {
      const pedidosDoMotoboy = pedidosPorMotoboy[m.id] || [];

      let lat = null;
      let lng = null;
      let speed = 0;
      let fixTime = null;
      let origemGps = 'sem_gps';
      let segundosAtras = null;
      let online = false;

      // 1. Prioridade MAXIMA: Posição GPS Real enviada pelo Web App do Motoboy ou Webhook Traccar Client
      if (m.latitude !== null && m.latitude !== undefined && m.longitude !== null && m.longitude !== undefined) {
        lat = Number(m.latitude);
        lng = Number(m.longitude);
        speed = Number(m.velocidade || 0);
        fixTime = m.ultima_atualizacao || null;
        origemGps = 'gps_real';
        temGpsRealEmAlgumMotoboy = true;

        if (fixTime) {
          const tFix = new Date(fixTime.includes('T') ? fixTime : fixTime.replace(' ', 'T') + '-03:00').getTime();
          segundosAtras = Math.max(0, Math.round((Date.now() - tFix) / 1000));
          // Considera online se atualizou nos últimos 15 minutos (900s)
          online = segundosAtras <= 900;
        } else {
          online = true;
        }
      }
      // 2. Segunda prioridade: Traccar Server API
      else if (gpsInfo.posicoes[m.id] && gpsInfo.posicoes[m.id].origem_gps === 'traccar_real') {
        const pos = gpsInfo.posicoes[m.id];
        lat = pos.latitude;
        lng = pos.longitude;
        speed = pos.speed;
        fixTime = pos.fixTime;
        origemGps = 'traccar_real';
        temGpsRealEmAlgumMotoboy = true;
        online = true;
      }
      // 3. Sem GPS real
      else {
        lat = null;
        lng = null;
        speed = 0;
        fixTime = null;
        origemGps = 'sem_gps';
        online = false;
      }

      return {
        motoboy_id: m.id,
        nome: m.nome,
        telefone: m.telefone,
        grupo: m.grupo || 'VELOZ',
        traccar_device_id: m.traccar_device_id,
        latitude: lat,
        longitude: lng,
        speed: speed,
        ultima_atualizacao: fixTime,
        segundos_atras: segundosAtras,
        online: online,
        origem_gps: origemGps,
        status_motoboy: pedidosDoMotoboy.length > 0 ? 'em_rota' : 'disponivel',
        qtd_pedidos: pedidosDoMotoboy.length,
        pedidos_numeros: pedidosDoMotoboy.map(p => p.numero_pedido),
        pedidos_detalhes: pedidosDoMotoboy
      };
    });

    const responseData = {
      success: true,
      timestamp: new Date().toISOString(),
      traccar_online: temGpsRealEmAlgumMotoboy || gpsInfo.traccar_online,
      total_motoboys: motoboys.length,
      total_pedidos_em_rota: pedidosEmRota.length,
      data: resultado
    };

    memoryCache.set('admin_posicoes_mapa', responseData, 8000);
    return res.json(200, responseData);
  } catch (error) {
    console.error('❌ Erro ao obter posições para o mapa:', error);
    return res.json(500, { success: false, message: 'Erro interno ao consultar mapa da cozinha.', error: error.message });
  }
}

/**
 * Estatísticas resumidas da operação para os KPIs do Painel da Cozinha
 * GET /api/admin/stats (Resumo das entregas de HOJE)
 */
async function getDashboardStats(req, res) {
  try {
    const cached = memoryCache.get('admin_dashboard_stats');
    if (cached) {
      return res.json(200, cached);
    }

    const db = getDb();
    await expirarPedidosPendentesDiasAnteriores(db);

    const { inicioTurnoHoje } = obterLimitesTurnoOperacional();
    const [statsRes, motoboysCountRes] = await Promise.all([
      db.queryOne(`
        SELECT 
          COUNT(CASE WHEN (status IN ('disponivel', 'aguardando_retirada', 'pronto', 'em_preparo', 'confirmado') OR (status = 'em_entrega' AND motoboy_id IS NULL) OR status IS NULL) 
                          AND (motoboy_id IS NULL OR status = 'aguardando_retirada')
                          AND status NOT IN ('entregue', 'expirado', 'cancelado') THEN 1 END) as aguardando,
          COUNT(CASE WHEN status = 'em_rota' OR (status = 'em_entrega' AND motoboy_id IS NOT NULL) THEN 1 END) as em_rota,
          COUNT(CASE WHEN status = 'entregue' THEN 1 END) as entregues,
          COUNT(CASE WHEN status NOT IN ('expirado', 'cancelado') THEN 1 END) as total,
          COALESCE(SUM(CASE WHEN status = 'entregue' THEN taxa_entrega ELSE 0 END), 0) as total_taxas
        FROM pedidos 
        WHERE criado_em >= ?
      `, [inicioTurnoHoje]),
      obterMotoboysCached(db)
    ]);

    const aguardando = Number(statsRes?.aguardando || 0);
    const emRota = Number(statsRes?.em_rota || 0);
    const entregues = Number(statsRes?.entregues || 0);
    const total = Number(statsRes?.total || 0);
    const faturamentoTaxas = Number(statsRes?.total_taxas || 0);
    const totalMotoboys = Array.isArray(motoboysCountRes) ? motoboysCountRes.length : Number(motoboysCountRes?.count || 0);

    // Estimativa de faturamento operacional do dia (ticket médio + taxas)
    const faturamentoEstimado = entregues > 0 
      ? (entregues * 45.80) + faturamentoTaxas 
      : 0;

    const responseData = {
      success: true,
      timestamp: new Date().toISOString(),
      stats: {
        pedidos_aguardando: aguardando,
        pedidos_em_preparo: aguardando,
        pedidos_em_rota: emRota,
        pedidos_entregues: entregues,
        total_pedidos: total,
        faturamento_hoje: Number(faturamentoEstimado.toFixed(2)),
        total_motoboys: totalMotoboys
      }
    };

    memoryCache.set('admin_dashboard_stats', responseData, 8000);
    return res.json(200, responseData);
  } catch (error) {
    console.error('❌ Erro ao obter estatísticas:', error);
    return res.json(500, { success: false, message: 'Erro ao obter estatísticas do dashboard.', error: error.message });
  }
}

/**
 * Listagem completa e flexível de pedidos para o painel da cozinha (Lista e Kanban)
 * GET /api/admin/pedidos?status=...&busca=...&data=hoje
 */
async function listarTodosPedidos(req, res) {
  try {
    const { status: qStatus = 'todos', busca: qBusca = '', data: qData = 'hoje', incluir_expirados: qExp = 'false' } = req.query || {};
    const cacheKey = `admin_pedidos_${qStatus}_${qBusca.trim()}_${qData}_${qExp}`;
    const cached = memoryCache.get(cacheKey);
    if (cached) {
      const deltaSec = Math.max(0, Math.floor((Date.now() - (cached._cachedAtMs || Date.now())) / 1000));
      return res.json(200, {
        success: cached.success,
        total: cached.total,
        server_timestamp: new Date().toISOString(),
        pedidos: (cached.pedidos || []).map(p => {
          const segAtual = Math.max(0, Number(p.tempo_status_segundos || 0) + deltaSec);
          return {
            ...p,
            tempo_status_segundos: segAtual,
            tempo_decorrido_minutos: Math.floor(segAtual / 60)
          };
        })
      });
    }

    const db = getDb();
    await expirarPedidosPendentesDiasAnteriores(db);

    const { status, busca, data = 'hoje', incluir_expirados } = req.query || {};

    const statusDesdeExpr = `
      CASE
        WHEN (p.status = 'em_rota' OR (p.status = 'em_entrega' AND p.motoboy_id IS NOT NULL)) THEN
          CASE WHEN p.data_inicio IS NOT NULL AND p.data_inicio <= DATETIME('now', '-3 hours') THEN p.data_inicio ELSE COALESCE(p.criado_em, DATETIME('now', '-3 hours')) END
        WHEN p.status = 'entregue' THEN
          CASE
            WHEN p.data_fim IS NOT NULL AND p.data_fim <= DATETIME('now', '-3 hours') THEN p.data_fim
            WHEN p.data_inicio IS NOT NULL AND p.data_inicio <= DATETIME('now', '-3 hours') THEN p.data_inicio
            ELSE COALESCE(p.criado_em, DATETIME('now', '-3 hours'))
          END
        ELSE
          COALESCE(p.criado_em, DATETIME('now', '-3 hours'))
      END
    `;

    let query = `
      SELECT p.id, p.numero_pedido, p.status, p.origem, p.grupo, p.pedido_id_origem,
             p.cliente, p.endereco, p.bairro, p.taxa_entrega, p.telefone_cliente,
             p.localizador,
             p.texto_bruto, p.data_inicio, p.data_fim, p.criado_em,
             p.prestacao_status, p.prestacao_maquininha, p.prestacao_atualizado_em,
             m.id as motoboy_id, m.nome as motoboy_nome, m.telefone as motoboy_telefone, m.grupo as motoboy_grupo,
             (${statusDesdeExpr}) as status_desde,
             CAST(MAX(0, ROUND((julianday(DATETIME('now', '-3 hours')) - julianday(${statusDesdeExpr})) * 86400)) AS INTEGER) as tempo_status_segundos,
             CASE
               WHEN p.status = 'entregue' AND p.data_fim IS NOT NULL AND p.data_inicio IS NOT NULL AND p.data_inicio <= p.data_fim THEN
                 CAST(MAX(0, ROUND((julianday(p.data_fim) - julianday(p.data_inicio)) * 1440)) AS INTEGER)
               ELSE NULL
             END as duracao_entrega_minutos,
             0 as total_pontos_gps
      FROM pedidos p
      LEFT JOIN motoboys m ON p.motoboy_id = m.id
    `;

    const conditions = [];
    const params = [];

    const isBuscaAtiva = Boolean(busca && busca.trim() !== '');

    if (isBuscaAtiva) {
      // Quando o operador busca por texto livre (número, cliente, endereço), busca sem restrição estrita de data
      const termo = `%${busca.trim()}%`;
      conditions.push(`(p.numero_pedido LIKE ? OR p.cliente LIKE ? OR p.endereco LIKE ? OR p.bairro LIKE ? OR p.localizador LIKE ? OR p.telefone_cliente LIKE ? OR m.nome LIKE ?)`);
      params.push(termo, termo, termo, termo, termo, termo, termo);
    } else {
      // Regra de virada de data: por padrão no painel ativo da cozinha, apenas pedidos de HOJE são exibidos
      if (data === 'hoje') {
        const { inicioTurnoHoje } = obterLimitesTurnoOperacional();
        conditions.push(`p.criado_em >= ?`);
        params.push(inicioTurnoHoje);
      } else if (data && data !== 'todos' && data !== 'all') {
        conditions.push(`p.criado_em >= ? AND p.criado_em <= ?`);
        params.push(`${data} 00:00:00`, `${data} 23:59:59`);
      }

      // Ignora pedidos cancelados ou expirados na visualização operacional normal
      if (incluir_expirados !== 'true') {
        conditions.push(`p.status NOT IN ('expirado', 'cancelado')`);
      }
    }

    if (status && status !== 'todos' && status !== 'all') {
      if (status === 'aguardando' || status === 'disponivel' || status === 'balcao' || status === 'pronto') {
        conditions.push(`(p.status IN ('disponivel', 'aguardando_retirada', 'pronto', 'em_preparo', 'confirmado') OR (p.status = 'em_entrega' AND p.motoboy_id IS NULL) OR p.status IS NULL) AND (p.motoboy_id IS NULL OR p.status = 'aguardando_retirada') AND (p.status != 'entregue' OR p.status IS NULL)`);
      } else if (status === 'em_rota') {
        conditions.push(`(p.status = 'em_rota' OR (p.status = 'em_entrega' AND p.motoboy_id IS NOT NULL))`);
      } else {
        conditions.push(`p.status = ?`);
        params.push(status);
      }
    }

    if (conditions.length > 0) {
      query += ` WHERE ` + conditions.join(' AND ');
    }

    query += ` ORDER BY p.id DESC`;

    const pedidos = await db.query(query, params);

    const responseData = {
      success: true,
      total: pedidos.length,
      server_timestamp: new Date().toISOString(),
      pedidos: pedidos.map(p => {
        const grupoEfetivo = (p.grupo === 'SPEED' || p.motoboy_grupo === 'SPEED') ? 'SPEED' : (p.grupo === 'VELOZ' || p.motoboy_grupo === 'VELOZ' ? 'VELOZ' : 'VELOZ');
        const repasse = obterTaxaRepasse(p.bairro, p.endereco, p.texto_bruto, grupoEfetivo);
        const bairroFormatado = obterNomeBairroCanonica(p.bairro, p.endereco, p.texto_bruto) || p.bairro;
        const taxaSalva = (p.taxa_entrega !== null && p.taxa_entrega !== undefined && !isNaN(Number(p.taxa_entrega))) ? Number(p.taxa_entrega) : null;
        const repasseFinal = (taxaSalva !== null && taxaSalva > 0) ? taxaSalva : repasse;
        const parsedOrder = extrairItensEPagamentoPedido(p.origem, p.texto_bruto, p.id);
        const valorPedidoReal = parsedOrder.total_pedido_real !== null
          ? parsedOrder.total_pedido_real
          : (parsedOrder.subtotal_real !== null ? parsedOrder.subtotal_real : 0);
        const segStatus = Math.max(0, Math.floor(Number(p.tempo_status_segundos || 0)));
        return {
          id: p.id,
          numero_pedido: p.numero_pedido,
          status: p.status,
          origem: p.origem || 'MANUAL',
          grupo: p.grupo || null,
          cliente: p.cliente || 'Cliente Balcão',
          endereco: p.endereco || 'Retirada no balcão',
          bairro: bairroFormatado,
          taxa_repasse: repasseFinal,
          taxa_entrega: repasseFinal, // Respeita edições manuais ou cálculo do bairro
          telefone_cliente: p.telefone_cliente || '',
          localizador: p.localizador || '',
          texto_bruto: p.texto_bruto || '',
          data_inicio: p.data_inicio,
          data_fim: p.data_fim,
          criado_em: p.criado_em,
          status_desde: p.status_desde || null,
          tempo_status_segundos: segStatus,
          tempo_decorrido_minutos: Math.floor(segStatus / 60),
          duracao_entrega_minutos: (p.duracao_entrega_minutos !== null && p.duracao_entrega_minutos !== undefined)
            ? Math.max(0, Math.round(Number(p.duracao_entrega_minutos)))
            : null,
          motoboy: p.motoboy_id ? {
            id: p.motoboy_id,
            nome: p.motoboy_nome,
            telefone: p.motoboy_telefone,
            grupo: p.motoboy_grupo || 'VELOZ'
          } : null,
          pagamento: parsedOrder.pagamento,
          valor_pedido: Number(Number(valorPedidoReal || 0).toFixed(2)),
          prestacao_status: p.prestacao_status || 'pendente',
          prestacao_maquininha: Number(p.prestacao_maquininha || 0) === 1,
          prestacao_atualizado_em: p.prestacao_atualizado_em || null,
          total_pontos_gps: Number(p.total_pontos_gps || 0)
        };
      })
    };

    memoryCache.set(cacheKey, { ...responseData, _cachedAtMs: Date.now() }, 8000);
    return res.json(200, responseData);
  } catch (error) {
    console.error('❌ Erro ao listar todos os pedidos:', error);
    return res.json(500, { success: false, message: 'Erro ao listar pedidos.', error: error.message });
  }
}

/**
 * Listar motoboys com status detalhado
 * GET /api/admin/motoboys
 */
async function listarMotoboysAdmin(req, res) {
  try {
    const cached = memoryCache.get('admin_motoboys');
    if (cached) {
      return res.json(200, cached);
    }

    const db = getDb();
    const [motoboys, pedidosAtivos] = await Promise.all([
      obterMotoboysCached(db),
      obterPedidosEmRotaCached(db)
    ]);

    const pedidosPorMotoboy = {};
    pedidosAtivos.forEach(p => {
      if (!pedidosPorMotoboy[p.motoboy_id]) pedidosPorMotoboy[p.motoboy_id] = [];
      pedidosPorMotoboy[p.motoboy_id].push(p);
    });

    const resultado = motoboys.map(m => {
      const pedidos = pedidosPorMotoboy[m.id] || [];
      const hasRecentGps = m.ultima_atualizacao && (new Date() - new Date(m.ultima_atualizacao.replace(' ', 'T') + 'Z') < 1000 * 60 * 15);
      
      let statusCalculado = 'disponivel';
      if (pedidos.length > 0) {
        statusCalculado = 'em_rota';
      } else if (!hasRecentGps && m.latitude === null) {
        statusCalculado = 'offline';
      }

      return {
        id: m.id,
        nome: m.nome,
        telefone: m.telefone,
        grupo: m.grupo || 'VELOZ',
        traccar_device_id: m.traccar_device_id,
        latitude: m.latitude,
        longitude: m.longitude,
        velocidade: Number(m.velocidade || 0),
        ultima_atualizacao: m.ultima_atualizacao,
        criado_em: m.criado_em,
        status: statusCalculado,
        status_aprovacao: m.status || 'aprovado',
        qtd_pedidos: pedidos.length,
        pedidos_em_rota: pedidos
      };
    });

    const responseData = {
      success: true,
      total: resultado.length,
      motoboys: resultado
    };

    memoryCache.set('admin_motoboys', responseData, 8000);
    return res.json(200, responseData);
  } catch (error) {
    console.error('❌ Erro ao listar motoboys:', error);
    return res.json(500, { success: false, message: 'Erro ao listar motoboys.', error: error.message });
  }
}

/**
 * Fechamento de Entregas e Taxas a Pagar por Período
 * GET /api/admin/fechamento?periodo=hoje|ontem|semana|mes|todos&motoboy_id=todos|<id>
 */
async function obterFechamentoEntregas(req, res) {
  try {
    const db = getDb();
    await expirarPedidosPendentesDiasAnteriores(db);
    const { periodo = 'hoje', motoboy_id, grupo = 'todos', data_inicio, data_fim } = req.query || {};

    let dataFiltro = '';
    const params = [];

    const { inicioTurnoHoje, inicioTurnoOntem, inicioTurnoSemana, inicioTurnoMes } = obterLimitesTurnoOperacional();
    switch (periodo) {
      case 'hoje':
        dataFiltro = `AND p.criado_em >= ?`;
        params.push(inicioTurnoHoje);
        break;
      case 'ontem':
        dataFiltro = `AND p.criado_em >= ? AND p.criado_em < ?`;
        params.push(inicioTurnoOntem, inicioTurnoHoje);
        break;
      case 'semana':
        dataFiltro = `AND p.criado_em >= ?`;
        params.push(inicioTurnoSemana);
        break;
      case 'mes':
        dataFiltro = `AND p.criado_em >= ?`;
        params.push(inicioTurnoMes);
        break;
      case 'personalizado': {
        let dtIni = String(data_inicio || '').trim();
        let dtFim = String(data_fim || '').trim();
        if (dtIni && dtFim) {
          if (dtIni > dtFim) {
            const temp = dtIni;
            dtIni = dtFim;
            dtFim = temp;
          }
          dataFiltro = `AND DATE(COALESCE(p.data_fim, p.data_inicio, p.criado_em)) BETWEEN ? AND ?`;
          params.push(dtIni, dtFim);
        } else if (dtIni) {
          dataFiltro = `AND DATE(COALESCE(p.data_fim, p.data_inicio, p.criado_em)) >= ?`;
          params.push(dtIni);
        } else if (dtFim) {
          dataFiltro = `AND DATE(COALESCE(p.data_fim, p.data_inicio, p.criado_em)) <= ?`;
          params.push(dtFim);
        }
        break;
      }
      case 'todos':
      default:
        dataFiltro = '';
        break;
    }

    let motoboyFiltro = '';
    if (motoboy_id && motoboy_id !== 'todos' && !isNaN(Number(motoboy_id))) {
      motoboyFiltro = `AND p.motoboy_id = ?`;
      params.push(Number(motoboy_id));
    }

    let grupoFiltro = '';
    const cleanGrupo = String(grupo).toUpperCase();
    if (cleanGrupo === 'VELOZ' || cleanGrupo === 'SPEED') {
      grupoFiltro = `AND (m.grupo = ? OR p.grupo = ?)`;
      params.push(cleanGrupo, cleanGrupo);
    }

    const entregas = await db.query(`
      SELECT 
        p.id,
        p.numero_pedido,
        p.grupo as pedido_grupo,
        p.cliente,
        p.endereco,
        p.bairro,
        p.origem,
        p.data_inicio,
        p.data_fim,
        p.motoboy_id,
        p.taxa_entrega,
        p.texto_bruto,
        m.nome as motoboy_nome,
        m.telefone as motoboy_telefone,
        m.grupo as motoboy_grupo,
        m.chave_pix as motoboy_chave_pix
      FROM pedidos p
      LEFT JOIN motoboys m ON p.motoboy_id = m.id
      WHERE p.status = 'entregue'
        AND p.motoboy_id IS NOT NULL
        ${dataFiltro}
        ${motoboyFiltro}
        ${grupoFiltro}
      ORDER BY p.data_fim DESC
    `, params);

    // Buscar pagamentos já confirmados pela administração sincronizados com o turno operacional (virada às 02:00 AM BRT)
    let pagamentosConfirmados = [];
    const dataTurnoHoje = inicioTurnoHoje.substring(0, 10);
    const dataTurnoOntem = inicioTurnoOntem.substring(0, 10);
    
    let sqlPag = `SELECT motoboy_id, periodo, data_referencia, status, confirmado_em, valor FROM pagamentos_motoboys WHERE status = 'confirmado'`;
    const paramsPag = [];

    if (periodo === 'ontem') {
      // No filtro 'ontem', exibe como pago se foi confirmado para a referência do turno de ontem
      sqlPag += ` AND ((data_referencia = ? AND confirmado_em >= ?) OR (periodo = 'ontem' AND data_referencia = ?))`;
      paramsPag.push(dataTurnoOntem, inicioTurnoOntem, dataTurnoOntem);
    } else {
      // Regra de ouro: o botão de Pago no painel de fechamento reseta rigorosamente junto com o turno (02:00 AM BRT).
      // Pagamentos de turnos anteriores (ex: pagos na sexta-feira) NUNCA travam o botão em um novo turno (ex: quarta-feira).
      sqlPag += ` AND confirmado_em >= ? AND data_referencia = ?`;
      paramsPag.push(inicioTurnoHoje, dataTurnoHoje);
    }

    try {
      pagamentosConfirmados = await db.query(sqlPag, paramsPag);
    } catch (e) {
      console.warn('⚠️ Consulta a pagamentos_motoboys ignorada:', e.message);
    }

    const mapaPagamentos = {};
    for (const pg of pagamentosConfirmados) {
      mapaPagamentos[pg.motoboy_id] = pg;
    }

    const porMotoboy = {};
    let totalGeralEntregas = 0;
    let totalGeralTaxas = 0;

    const entregasDetalhadas = entregas.map(e => {
      totalGeralEntregas++;
      const grupoMotoboy = (e.motoboy_grupo || e.pedido_grupo || 'VELOZ').toUpperCase();
      const taxaSalva = (e.taxa_entrega !== null && e.taxa_entrega !== undefined && !isNaN(Number(e.taxa_entrega))) ? Number(e.taxa_entrega) : null;
      const taxaEfetiva = (taxaSalva !== null && taxaSalva > 0) ? taxaSalva : obterTaxaRepasse(e.bairro, e.endereco, e.texto_bruto, grupoMotoboy);
      const bairroNome = obterNomeBairroCanonica(e.bairro, e.endereco, e.texto_bruto) || e.bairro;
      totalGeralTaxas += taxaEfetiva;

      if (!porMotoboy[e.motoboy_id]) {
        const pag = mapaPagamentos[e.motoboy_id];
        porMotoboy[e.motoboy_id] = {
          motoboy_id: e.motoboy_id,
          nome: e.motoboy_nome,
          telefone: e.motoboy_telefone,
          grupo: e.motoboy_grupo || 'VELOZ',
          chave_pix: e.motoboy_chave_pix || null,
          pagamento_confirmado: !!pag,
          pagamento_confirmado_em: pag ? pag.confirmado_em : null,
          total_entregas: 0,
          total_taxas: 0,
          entregas: []
        };
      }

      porMotoboy[e.motoboy_id].total_entregas++;
      porMotoboy[e.motoboy_id].total_taxas += taxaEfetiva;
      porMotoboy[e.motoboy_id].entregas.push({
        id: e.id,
        numero_pedido: e.numero_pedido,
        grupo: e.pedido_grupo || e.motoboy_grupo || 'VELOZ',
        cliente: e.cliente,
        endereco: e.endereco,
        bairro: bairroNome,
        origem: e.origem,
        data_inicio: e.data_inicio,
        data_fim: e.data_fim,
        taxa_repasse: taxaEfetiva
      });

      return {
        id: e.id,
        numero_pedido: e.numero_pedido,
        grupo: e.pedido_grupo || e.motoboy_grupo || 'VELOZ',
        cliente: e.cliente,
        endereco: e.endereco,
        bairro: bairroNome,
        origem: e.origem,
        data_inicio: e.data_inicio,
        data_fim: e.data_fim,
        motoboy: { id: e.motoboy_id, nome: e.motoboy_nome, telefone: e.motoboy_telefone, grupo: e.motoboy_grupo || 'VELOZ', chave_pix: e.motoboy_chave_pix || null },
        taxa_repasse: taxaEfetiva
      };
    });

    const resumoPorMotoboy = Object.values(porMotoboy).map(m => ({
      ...m,
      total_taxas: Number(m.total_taxas.toFixed(2))
    }));

    return res.json(200, {
      success: true,
      periodo,
      grupo_filtro: cleanGrupo === 'VELOZ' || cleanGrupo === 'SPEED' ? cleanGrupo : 'todos',
      taxa_padrao_sem_bairro: 10.00,
      kpis: {
        total_entregas: totalGeralEntregas,
        total_taxas: Number(totalGeralTaxas.toFixed(2)),
        media_taxa: totalGeralEntregas > 0 ? Number((totalGeralTaxas / totalGeralEntregas).toFixed(2)) : 0,
        entregadores_ativos: resumoPorMotoboy.length
      },
      por_motoboy: resumoPorMotoboy,
      motoboys: resumoPorMotoboy,
      entregas_detalhadas: entregasDetalhadas
    });
  } catch (error) {
    console.error('❌ Erro ao obter fechamento de entregas:', error);
    return res.json(500, { success: false, message: 'Erro ao obter fechamento de entregas.', error: error.message });
  }
}

/**
 * Criação manual de pedido diretamente pelo Painel Admin
 * POST /api/admin/pedidos/manual
 */
async function criarPedidoManual(req, res) {
  try {
    const { numero_pedido, origem, grupo, cliente, endereco, bairro, taxa_entrega, telefone_cliente, localizador, itens, observacoes } = req.body || {};

    if (!numero_pedido) {
      return res.json(400, { success: false, message: 'Número do pedido é obrigatório.' });
    }

    const cleanOrigem = (origem || 'MANUAL').trim().toUpperCase();
    const cleanPedidoId = String(numero_pedido).trim();
    const cleanGrupo = grupo ? String(grupo).trim().toUpperCase() : null;
    const cleanCliente = cliente ? String(cliente).trim() : 'Cliente';
    const cleanEndereco = endereco ? String(endereco).trim() : null;
    let cleanBairro = bairro ? String(bairro).trim() : null;
    const cleanTelefone = telefone_cliente ? String(telefone_cliente).trim() : null;
    const cleanLocalizador = localizador ? String(localizador).trim() : null;

    let textoBrutoParts = [];
    if (itens) textoBrutoParts.push(String(itens).trim());
    if (observacoes) textoBrutoParts.push(`Obs: ${String(observacoes).trim()}`);
    const cleanTextoBruto = textoBrutoParts.length > 0 ? textoBrutoParts.join('\n') : null;

    if (cleanBairro) {
      cleanBairro = obterNomeBairroCanonica(cleanBairro, cleanEndereco, cleanTextoBruto) || cleanBairro;
    }
    const taxa = !isNaN(Number(taxa_entrega)) && Number(taxa_entrega) > 0
      ? Number(taxa_entrega)
      : obterTaxaRepasse(cleanBairro, cleanEndereco, cleanTextoBruto, cleanGrupo || 'VELOZ');

    const db = getDb();

    const result = await db.execute(
      `INSERT INTO pedidos 
       (numero_pedido, motoboy_id, status, grupo, origem, pedido_id_origem, cliente, endereco, bairro, taxa_entrega, telefone_cliente, localizador, texto_bruto, data_inicio, data_fim, criado_em)
       VALUES (?, NULL, 'disponivel', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, DATETIME('now', '-3 hours'))`,
      [cleanPedidoId, cleanGrupo, cleanOrigem, cleanPedidoId, cleanCliente, cleanEndereco, cleanBairro, taxa, cleanTelefone, cleanLocalizador, cleanTextoBruto]
    );

    const novoPedidoId = Number(result.lastInsertRowid);
    const novoPedido = await db.queryOne(`SELECT * FROM pedidos WHERE id = ?`, [novoPedidoId]);

    memoryCache.clear();

    return res.json(201, {
      success: true,
      message: `Pedido #${cleanPedidoId} cadastrado com sucesso!`,
      pedido: novoPedido
    });
  } catch (error) {
    console.error('❌ Erro ao criar pedido manual:', error);
    return res.json(500, { success: false, message: 'Erro ao cadastrar pedido manual.', error: error.message });
  }
}

/**
 * Ação Administrativa: Limpeza forçada manual de pedidos pendentes de datas anteriores
 * POST /api/admin/pedidos/limpar-pendentes-antigos
 */
async function limparPedidosPendentesAntigos(req, res) {
  try {
    const db = getDb();
    const count = await expirarPedidosPendentesDiasAnteriores(db, true);
    memoryCache.clear();
    return res.json(200, {
      success: true,
      count,
      message: count > 0 
        ? `${count} entrega(s) pendente(s) de datas anteriores foram ignoradas/expiradas com sucesso!`
        : 'Nenhum pedido pendente de datas anteriores acumulado no momento.'
    });
  } catch (error) {
    console.error('❌ Erro ao limpar pendentes antigos:', error);
    return res.json(500, { success: false, message: 'Erro ao limpar entregas pendentes.', error: error.message });
  }
}

// ── SEGURANÇA & GESTÃO DE MOTOBOYS (PROTEGIDO POR SENHA) ─────────────────────
const SENHA_GESTAO_MOTOBOYS = 'boijoaocarnes01';

/**
 * Validação da senha de acesso à aba de gestão de entregadores
 * POST /api/admin/motoboys/verificar-senha
 */
async function verificarSenhaMotoboys(req, res) {
  try {
    const { senha } = req.body || {};
    if (!senha || String(senha).trim() !== SENHA_GESTAO_MOTOBOYS) {
      return res.json(401, { success: false, message: 'Senha incorreta para gestão de entregadores.' });
    }
    return res.json(200, { success: true, message: 'Acesso autorizado!' });
  } catch (error) {
    return res.json(500, { success: false, message: 'Erro ao validar senha.', error: error.message });
  }
}

/**
 * Atualizar dados cadastrais e grupo do motoboy (VELOZ ou SPEED)
 * POST /api/admin/motoboys/atualizar
 */
async function atualizarMotoboy(req, res) {
  try {
    const { id, nome, telefone, grupo, traccar_device_id, senha, senha_admin } = req.body || {};
    if (!id) {
      return res.json(400, { success: false, message: 'ID do entregador é obrigatório.' });
    }
    if (senha_admin && String(senha_admin).trim() !== SENHA_GESTAO_MOTOBOYS) {
      return res.json(401, { success: false, message: 'Senha de administrador inválida.' });
    }

    const motoboyId = Number(id);
    const db = getDb();
    const motoboyAtual = await db.queryOne('SELECT * FROM motoboys WHERE id = ?', [motoboyId]);
    if (!motoboyAtual) {
      return res.json(404, { success: false, message: 'Entregador não encontrado.' });
    }

    let cleanGrupo = grupo ? String(grupo).trim().toUpperCase() : motoboyAtual.grupo || 'VELOZ';
    if (cleanGrupo !== 'VELOZ' && cleanGrupo !== 'SPEED') {
      cleanGrupo = 'VELOZ';
    }

    const cleanNome = nome ? String(nome).trim() : motoboyAtual.nome;
    const cleanTelefone = telefone ? String(telefone).trim().replace(/\D/g, '') : motoboyAtual.telefone;
    const cleanDeviceId = traccar_device_id ? String(traccar_device_id).trim() : motoboyAtual.traccar_device_id;

    let updateSql = `UPDATE motoboys SET nome = ?, telefone = ?, grupo = ?, traccar_device_id = ?`;
    const params = [cleanNome, cleanTelefone, cleanGrupo, cleanDeviceId];

    if (senha && String(senha).trim().length > 0) {
      const { hashPassword } = require('../utils/password');
      updateSql += `, senha = ?`;
      params.push(hashPassword(String(senha).trim()));
    }

    updateSql += ` WHERE id = ?`;
    params.push(motoboyId);

    await db.execute(updateSql, params);

    const motoboyAtualizado = await db.queryOne(
      'SELECT id, nome, telefone, traccar_device_id, grupo, latitude, longitude, velocidade, ultima_atualizacao FROM motoboys WHERE id = ?',
      [motoboyId]
    );

    memoryCache.clear();

    return res.json(200, {
      success: true,
      message: `Entregador "${cleanNome}" atualizado com sucesso! (Grupo: ${cleanGrupo})`,
      motoboy: motoboyAtualizado
    });
  } catch (error) {
    console.error('❌ Erro ao atualizar motoboy:', error);
    return res.json(500, { success: false, message: 'Erro ao atualizar dados do entregador.', error: error.message });
  }
}

/**
 * Cadastrar novo motoboy diretamente pelo Painel Admin
 * POST /api/admin/motoboys/cadastrar
 */
async function cadastrarMotoboyAdmin(req, res) {
  try {
    const { nome, telefone, grupo, traccar_device_id, senha, senha_admin } = req.body || {};
    if (senha_admin && String(senha_admin).trim() !== SENHA_GESTAO_MOTOBOYS) {
      return res.json(401, { success: false, message: 'Senha de administrador inválida.' });
    }
    if (!nome || !telefone || !senha) {
      return res.json(400, { success: false, message: 'Nome, telefone e senha de acesso são obrigatórios.' });
    }

    const cleanTelefone = String(telefone).trim().replace(/\D/g, '');
    let cleanGrupo = grupo ? String(grupo).trim().toUpperCase() : 'VELOZ';
    if (cleanGrupo !== 'VELOZ' && cleanGrupo !== 'SPEED') cleanGrupo = 'VELOZ';
    const cleanDeviceId = traccar_device_id ? String(traccar_device_id).trim() : cleanTelefone;

    const db = getDb();
    const existente = await db.queryOne('SELECT id FROM motoboys WHERE telefone = ? OR traccar_device_id = ?', [cleanTelefone, cleanDeviceId]);
    if (existente) {
      return res.json(400, { success: false, message: 'Já existe um entregador cadastrado com este telefone ou ID.' });
    }

    const { hashPassword } = require('../utils/password');
    const hashedPassword = hashPassword(String(senha).trim());

    const result = await db.execute(
      `INSERT INTO motoboys (nome, telefone, senha, traccar_device_id, grupo, status) VALUES (?, ?, ?, ?, ?, 'aprovado')`,
      [String(nome).trim(), cleanTelefone, hashedPassword, cleanDeviceId, cleanGrupo]
    );

    const novoId = Number(result.lastInsertRowid);
    const novoMotoboy = await db.queryOne(
      'SELECT id, nome, telefone, traccar_device_id, grupo, criado_em, status FROM motoboys WHERE id = ?',
      [novoId]
    );

    memoryCache.clear();

    return res.json(201, {
      success: true,
      message: `Entregador "${novoMotoboy.nome}" cadastrado com sucesso no grupo ${cleanGrupo}!`,
      motoboy: novoMotoboy
    });
  } catch (error) {
    console.error('❌ Erro ao cadastrar motoboy pelo admin:', error);
    return res.json(500, { success: false, message: 'Erro ao cadastrar entregador.', error: error.message });
  }
}

/**
 * Aprovar Cadastro de Motoboy Pendente
 * POST /api/admin/motoboys/aprovar
 * Body: { motoboy_id, grupo }
 */
async function aprovarMotoboy(req, res) {
  try {
    const { motoboy_id, grupo } = req.body || {};
    if (!motoboy_id) {
      return res.json(400, { success: false, message: 'ID do entregador é obrigatório.' });
    }

    let cleanGrupo = grupo ? String(grupo).trim().toUpperCase() : 'VELOZ';
    if (cleanGrupo !== 'VELOZ' && cleanGrupo !== 'SPEED') cleanGrupo = 'VELOZ';

    const db = getDb();
    const result = await db.execute(
      `UPDATE motoboys SET status = 'aprovado', grupo = ? WHERE id = ?`,
      [cleanGrupo, Number(motoboy_id)]
    );

    if (result.changes === 0) {
      return res.json(404, { success: false, message: 'Entregador não encontrado.' });
    }

    const m = await db.queryOne(
      'SELECT id, nome, telefone, grupo, status FROM motoboys WHERE id = ?',
      [Number(motoboy_id)]
    );

    memoryCache.clear();

    return res.json(200, {
      success: true,
      message: `Cadastro de "${m.nome}" APROVADO com sucesso no grupo ${cleanGrupo}!`,
      motoboy: m
    });
  } catch (error) {
    console.error('❌ Erro ao aprovar motoboy:', error);
    return res.json(500, { success: false, message: 'Erro ao aprovar cadastro.', error: error.message });
  }
}

/**
 * Recusar / Excluir Cadastro de Motoboy Pendente
 * POST /api/admin/motoboys/recusar
 * Body: { motoboy_id }
 */
async function recusarMotoboy(req, res) {
  try {
    const { motoboy_id } = req.body || {};
    if (!motoboy_id) {
      return res.json(400, { success: false, message: 'ID do entregador é obrigatório.' });
    }

    const db = getDb();
    const m = await db.queryOne('SELECT id, nome FROM motoboys WHERE id = ?', [Number(motoboy_id)]);
    if (!m) {
      return res.json(404, { success: false, message: 'Entregador não encontrado.' });
    }

    await db.execute('DELETE FROM motoboys WHERE id = ?', [Number(motoboy_id)]);

    memoryCache.clear();

    return res.json(200, {
      success: true,
      message: `Cadastro de "${m.nome}" foi recusado e removido do sistema.`
    });
  } catch (error) {
    console.error('❌ Erro ao recusar motoboy:', error);
    return res.json(500, { success: false, message: 'Erro ao recusar cadastro.', error: error.message });
  }
}

/**
 * Obter tabelas de taxas de ambos os grupos (VELOZ e SPEED)
 * GET /api/admin/taxas
 */
async function obterTaxasBairros(req, res) {
  try {
    const db = getDb();
    const [taxasVeloz, taxasSpeed] = await Promise.all([
      db.query('SELECT id, bairro, taxa FROM taxa_bairro ORDER BY bairro ASC'),
      db.query('SELECT id, bairro, taxa FROM taxa_bairro_speed ORDER BY bairro ASC')
    ]);
    return res.json(200, {
      success: true,
      taxas_veloz: taxasVeloz,
      taxas_speed: taxasSpeed
    });
  } catch (error) {
    console.error('❌ Erro ao listar taxas de bairros:', error);
    return res.json(500, { success: false, message: 'Erro ao consultar taxas.', error: error.message });
  }
}

/**
 * Atualizar taxa de bairro em uma das tabelas (taxa_bairro para VELOZ, taxa_bairro_speed para SPEED)
 * POST /api/admin/taxas/atualizar
 */
async function atualizarTaxaBairro(req, res) {
  try {
    const { grupo, bairro, taxa, senha_admin } = req.body || {};
    if (senha_admin && String(senha_admin).trim() !== SENHA_GESTAO_MOTOBOYS) {
      return res.json(401, { success: false, message: 'Senha de administrador inválida.' });
    }
    if (!bairro || taxa === undefined || isNaN(Number(taxa))) {
      return res.json(400, { success: false, message: 'Bairro e taxa válida são obrigatórios.' });
    }

    const cleanGrupo = (grupo || '').toUpperCase() === 'SPEED' ? 'SPEED' : 'VELOZ';
    const tabela = cleanGrupo === 'SPEED' ? 'taxa_bairro_speed' : 'taxa_bairro';
    const cleanBairro = String(bairro).trim();
    const cleanTaxa = Number(taxa);

    const db = getDb();
    await db.execute(
      `INSERT INTO ${tabela} (bairro, taxa) VALUES (?, ?) 
       ON CONFLICT(bairro) DO UPDATE SET taxa = excluded.taxa`,
      [cleanBairro, cleanTaxa]
    );

    try {
      const { atualizarCacheLocalTaxa, sincronizarTaxasDb } = require('../utils/rateResolver');
      atualizarCacheLocalTaxa(cleanGrupo, cleanBairro, cleanTaxa);
      await sincronizarTaxasDb(db, true);
    } catch (_) {}

    memoryCache.clear();

    return res.json(200, {
      success: true,
      message: `Taxa do bairro "${cleanBairro}" atualizada para R$ ${cleanTaxa.toFixed(2)} na tabela ${cleanGrupo}!`
    });
  } catch (error) {
    console.error('❌ Erro ao atualizar taxa de bairro:', error);
    return res.json(500, { success: false, message: 'Erro ao atualizar taxa.', error: error.message });
  }
}

/**
 * Atribuição Manual de Pedido a um Entregador pela Cozinha / Admin
 * POST /api/admin/pedidos/atribuir
 * Body: { pedido_id, motoboy_id, status }
 */
async function atribuirPedidoMotoboy(req, res) {
  try {
    const { pedido_id, motoboy_id, status } = req.body || {};

    if (!pedido_id || !motoboy_id) {
      return res.json(400, { success: false, message: 'Campos pedido_id e motoboy_id são obrigatórios.' });
    }

    const db = getDb();
    const pedidoIdNum = Number(pedido_id);
    const motoboyIdNum = Number(motoboy_id);
    const novoStatus = (status && typeof status === 'string') ? status : 'em_rota';

    // 1. Obter motoboy selecionado
    const motoboy = await db.queryOne(
      `SELECT id, nome, telefone, grupo, latitude, longitude, velocidade FROM motoboys WHERE id = ?`,
      [motoboyIdNum]
    );

    if (!motoboy) {
      return res.json(404, { success: false, message: 'Entregador não encontrado no sistema.' });
    }

    // 2. Obter pedido
    const pedido = await db.queryOne(
      `SELECT id, numero_pedido, cliente, endereco, bairro, taxa_entrega, texto_bruto, grupo, status, motoboy_id FROM pedidos WHERE id = ?`,
      [pedidoIdNum]
    );

    if (!pedido) {
      return res.json(404, { success: false, message: 'Pedido não encontrado.' });
    }

    const grupoFinal = (motoboy.grupo && String(motoboy.grupo).toUpperCase() === 'SPEED') ? 'SPEED' : 'VELOZ';
    await sincronizarTaxasDb(db);
    const bairroCanonica = obterNomeBairroCanonica(pedido.bairro, pedido.endereco, pedido.texto_bruto) || pedido.bairro;
    const taxaOficialGrupo = obterTaxaRepasse(bairroCanonica, pedido.endereco, pedido.texto_bruto, grupoFinal);
    const taxaOficialVeloz = obterTaxaRepasse(bairroCanonica, pedido.endereco, pedido.texto_bruto, 'VELOZ');
    const taxaOficialSpeed = obterTaxaRepasse(bairroCanonica, pedido.endereco, pedido.texto_bruto, 'SPEED');
    const taxaSalva = (pedido.taxa_entrega !== null && pedido.taxa_entrega !== undefined) ? Number(pedido.taxa_entrega) : 0;
    const ehTaxaAutomaticaOuInvalida = (taxaSalva < 7)
      || (Math.abs(taxaSalva - taxaOficialVeloz) < 0.01)
      || (Math.abs(taxaSalva - taxaOficialSpeed) < 0.01);
    const taxaFinal = ehTaxaAutomaticaOuInvalida ? taxaOficialGrupo : taxaSalva;

    // 3. Atualizar o pedido para o entregador designado
    const statusFinal = (novoStatus && typeof novoStatus === 'string') ? novoStatus : 'em_rota';
    let updateSql = `UPDATE pedidos 
                     SET motoboy_id = ?, 
                         grupo = ?, 
                         bairro = ?,
                         taxa_entrega = ?,
                         status = ?`;
    const params = [motoboyIdNum, grupoFinal, bairroCanonica, taxaFinal, statusFinal];

    if (statusFinal === 'em_rota') {
      updateSql += `, data_inicio = CASE WHEN status = 'em_rota' AND data_inicio IS NOT NULL AND data_inicio <= DATETIME('now', '-3 hours') THEN data_inicio ELSE DATETIME('now', '-3 hours') END, data_fim = NULL`;
    } else if (statusFinal === 'entregue') {
      updateSql += `, data_inicio = CASE WHEN data_inicio IS NOT NULL AND data_inicio <= DATETIME('now', '-3 hours') THEN data_inicio ELSE COALESCE(criado_em, DATETIME('now', '-3 hours')) END, data_fim = CASE WHEN status = 'entregue' AND data_fim IS NOT NULL AND data_fim <= DATETIME('now', '-3 hours') THEN data_fim ELSE DATETIME('now', '-3 hours') END`;
    } else {
      updateSql += `, data_inicio = NULL, data_fim = NULL`;
    }

    updateSql += ` WHERE id = ?`;
    params.push(pedidoIdNum);

    await db.execute(updateSql, params);

    // 4. Se o motoboy tiver GPS conhecido, registrar ponto de início
    if (motoboy.latitude !== null && motoboy.longitude !== null) {
      await db.execute(
        `INSERT INTO pedido_rotas (pedido_id, motoboy_id, latitude, longitude, velocidade, criado_em) 
         VALUES (?, ?, ?, ?, ?, DATETIME('now', '-3 hours'))`,
        [pedidoIdNum, motoboyIdNum, Number(motoboy.latitude), Number(motoboy.longitude), Number(motoboy.velocidade || 0)]
      );
    }

    const pedidoAtualizado = await db.queryOne(
      `SELECT p.*, m.nome as motoboy_nome, m.telefone as motoboy_telefone 
       FROM pedidos p 
       LEFT JOIN motoboys m ON p.motoboy_id = m.id 
       WHERE p.id = ?`,
      [pedidoIdNum]
    );

    memoryCache.clear();

    let dispatchInfo = null;
    if (statusFinal === 'em_rota') {
      dispatchInfo = await despacharPedidoPlataformaSeguro(pedidoAtualizado, motoboy);
    }

    return res.json(200, {
      success: true,
      message: `Pedido #${pedido.numero_pedido} atribuído com sucesso a ${motoboy.nome} (${grupoFinal})!`,
      pedido: pedidoAtualizado,
      dispatch_plataforma: dispatchInfo
    });
  } catch (error) {
    console.error('❌ Erro ao atribuir pedido a entregador:', error);
    return res.json(500, { success: false, message: 'Erro ao atribuir pedido a entregador.', error: error.message });
  }
}

/**
 * Descartar / Excluir Pedido Manualmente do Sistema
 * POST /api/admin/pedidos/descartar
 */
async function descartarPedido(req, res) {
  try {
    const { pedido_id, id } = req.body || req.query || {};
    const pedidoIdNum = Number(pedido_id || id);
    if (!pedidoIdNum || isNaN(pedidoIdNum)) {
      return res.json(400, { success: false, message: 'ID do pedido é obrigatório.' });
    }

    const db = getDb();
    const pedido = await db.queryOne('SELECT id, numero_pedido FROM pedidos WHERE id = ?', [pedidoIdNum]);
    if (!pedido) {
      return res.json(404, { success: false, message: 'Pedido não encontrado.' });
    }

    // Excluir rotas GPS vinculadas caso existam
    await db.execute('DELETE FROM pedido_rotas WHERE pedido_id = ?', [pedidoIdNum]);
    // Excluir o pedido permanentemente do sistema
    await db.execute('DELETE FROM pedidos WHERE id = ?', [pedidoIdNum]);

    memoryCache.clear();

    return res.json(200, {
      success: true,
      message: `Pedido #${pedido.numero_pedido} descartado com sucesso do sistema!`
    });
  } catch (error) {
    console.error('❌ Erro ao descartar pedido:', error);
    return res.json(500, { success: false, message: 'Erro ao descartar pedido.', error: error.message });
  }
}

/**
 * Confirmação de Pagamento de Fechamento do Motoboy
 * POST /api/admin/confirmar-pagamento
 */
async function confirmarPagamentoMotoboy(req, res) {
  try {
    const { motoboy_id, periodo = 'hoje', valor = 0, data_referencia, acao } = req.body || {};
    if (!motoboy_id) {
      return res.json(400, { success: false, message: 'motoboy_id é obrigatório.' });
    }
    const db = getDb();

    // Determina a data de referência exata sincronizada com o turno operacional (virada às 02:00 AM BRT)
    const { inicioTurnoHoje, inicioTurnoOntem } = obterLimitesTurnoOperacional();
    const dataTurnoHoje = inicioTurnoHoje.substring(0, 10);
    const dataTurnoOntem = inicioTurnoOntem.substring(0, 10);

    let dataRef = data_referencia;
    if (periodo === 'ontem' || dataRef === 'ontem') {
      dataRef = dataTurnoOntem;
    } else if (!dataRef || dataRef === 'hoje') {
      dataRef = dataTurnoHoje;
    }

    const motoboyIdNum = Number(motoboy_id);
    const motoboy = await db.queryOne('SELECT id, nome FROM motoboys WHERE id = ?', [motoboyIdNum]);
    if (!motoboy) {
      return res.json(404, { success: false, message: 'Entregador não encontrado ou não cadastrado.' });
    }

    // Suporte a estorno / reversão de pagamento (limpa qualquer confirmação do turno para destravar imediatamente)
    if (acao === 'estornar' || acao === 'remover') {
      if (periodo === 'ontem') {
        await db.execute(`
          DELETE FROM pagamentos_motoboys 
          WHERE motoboy_id = ? AND (data_referencia = ? OR periodo = 'ontem')
        `, [motoboyIdNum, dataTurnoOntem]);
      } else {
        await db.execute(`
          DELETE FROM pagamentos_motoboys 
          WHERE motoboy_id = ? AND (confirmado_em >= ? OR data_referencia = ?)
        `, [motoboyIdNum, inicioTurnoHoje, dataRef]);
      }

      memoryCache.clear();

      return res.json(200, {
        success: true,
        message: 'Confirmação de pagamento desfeita com sucesso.',
        motoboy_id: motoboyIdNum,
        status: 'pendente'
      });
    }

    // Confirmação com limpeza prévia no turno para idempotência absoluta
    if (periodo === 'ontem') {
      await db.execute(`
        DELETE FROM pagamentos_motoboys 
        WHERE motoboy_id = ? AND (data_referencia = ? OR periodo = 'ontem')
      `, [motoboyIdNum, dataTurnoOntem]);
    } else {
      await db.execute(`
        DELETE FROM pagamentos_motoboys 
        WHERE motoboy_id = ? AND (confirmado_em >= ? OR data_referencia = ?)
      `, [motoboyIdNum, inicioTurnoHoje, dataRef]);
    }

    await db.execute(`
      INSERT INTO pagamentos_motoboys (motoboy_id, periodo, data_referencia, valor, status, confirmado_em)
      VALUES (?, ?, ?, ?, 'confirmado', DATETIME('now', '-3 hours'))
    `, [motoboyIdNum, String(periodo), dataRef, Number(valor || 0)]);

    memoryCache.clear();

    return res.json(200, {
      success: true,
      message: 'Pagamento confirmado com sucesso!',
      motoboy_id: motoboyIdNum,
      data_referencia: dataRef,
      valor: Number(valor || 0),
      status: 'confirmado',
      confirmado_em: new Date().toISOString()
    });
  } catch (error) {
    console.error('❌ Erro ao confirmar pagamento:', error);
    return res.json(500, { success: false, message: 'Erro ao confirmar pagamento.', error: error.message });
  }
}

/**
 * Altera o valor da taxa de entrega/repasse de um pedido individual (mesmo já em rota ou no balcão)
 * POST /api/admin/pedidos/alterar-taxa
 * Body: { pedido_id, taxa }
 * Restrito ao Painel da Cozinha / Administração
 */
async function alterarTaxaPedido(req, res) {
  try {
    const { pedido_id, id, taxa, taxa_entrega } = req.body || {};
    const targetId = Number(pedido_id || id);
    const taxaInformada = (taxa !== undefined && taxa !== null) ? taxa : taxa_entrega;
    const novaTaxa = Number(taxaInformada);

    if (!targetId) {
      return res.json(400, { success: false, message: 'pedido_id é obrigatório.' });
    }
    if (isNaN(novaTaxa) || novaTaxa < 0) {
      return res.json(400, { success: false, message: 'Valor de taxa inválido.' });
    }

    const db = getDb();
    const pedido = await db.queryOne(
      'SELECT id, numero_pedido, status, grupo, taxa_entrega, cliente, bairro FROM pedidos WHERE id = ?',
      [targetId]
    );

    if (!pedido) {
      return res.json(404, { success: false, message: 'Pedido não encontrado.' });
    }

    await db.execute('UPDATE pedidos SET taxa_entrega = ? WHERE id = ?', [novaTaxa, targetId]);

    try {
      memoryCache.clear();
    } catch (_) {}

    const pedidoAtualizado = await db.queryOne('SELECT * FROM pedidos WHERE id = ?', [targetId]);

    console.log(`💰 [TAXA ALTERADA] Pedido #${pedido.numero_pedido} (ID ${targetId}, status: ${pedido.status}) teve a taxa alterada de R$ ${Number(pedido.taxa_entrega || 0).toFixed(2)} para R$ ${novaTaxa.toFixed(2)}.`);

    return res.json(200, {
      success: true,
      message: `Taxa do pedido #${pedido.numero_pedido} alterada para R$ ${novaTaxa.toFixed(2)} com sucesso!`,
      pedido: pedidoAtualizado
    });
  } catch (error) {
    console.error('❌ Erro ao alterar taxa do pedido:', error);
    return res.json(500, { success: false, message: 'Erro interno ao alterar taxa do pedido.', error: error.message });
  }
}

/**
 * Excluir Cadastro de Motoboy (tanto pendente quanto aprovado) protegido por senha de admin
 * POST /api/admin/motoboys/excluir
 * Body: { motoboy_id, senha_admin }
 */
async function excluirMotoboyAdmin(req, res) {
  try {
    const { motoboy_id, senha_admin } = req.body || {};
    if (senha_admin && String(senha_admin).trim() !== SENHA_GESTAO_MOTOBOYS) {
      return res.json(401, { success: false, message: 'Senha de administrador inválida.' });
    }
    if (!motoboy_id) {
      return res.json(400, { success: false, message: 'ID do entregador é obrigatório.' });
    }

    const db = getDb();
    const m = await db.queryOne('SELECT id, nome FROM motoboys WHERE id = ?', [Number(motoboy_id)]);
    if (!m) {
      return res.json(404, { success: false, message: 'Entregador não encontrado.' });
    }

    await db.execute('DELETE FROM motoboys WHERE id = ?', [Number(motoboy_id)]);
    memoryCache.clear();

    return res.json(200, {
      success: true,
      message: `Cadastro de "${m.nome}" foi excluído com sucesso do sistema.`
    });
  } catch (error) {
    console.error('❌ Erro ao excluir motoboy:', error);
    return res.json(500, { success: false, message: 'Erro ao excluir entregador.', error: error.message });
  }
}

/**
 * Atualização de Prestação de Contas (Cartão e Dinheiro + Maquininha na Cozinha)
 * POST /api/pedidos/prestacao-contas
 * Body: { pedido_id, pedido_ids, motoboy_id, acao: 'informar_motoboy' | 'confirmar_cozinha' | 'confirmar_lote_cozinha' | 'reabrir_cozinha' }
 * Regra: O motoboy pode sinalizar ('informar_motoboy'), mas SOMENTE a cozinha confirma o recebido definitivo ('confirmar_cozinha').
 */
async function atualizarPrestacaoContasPedido(req, res) {
  try {
    const { pedido_id, id, pedido_ids, motoboy_id, acao = 'confirmar_cozinha' } = req.body || {};
    const db = getDb();

    // Confirmação em lote pela cozinha (todos os pedidos pendentes/informados de um entregador)
    if (acao === 'confirmar_lote_cozinha') {
      const idsValidos = Array.isArray(pedido_ids)
        ? pedido_ids.map(n => Number(n)).filter(n => !isNaN(n) && n > 0)
        : [];
      if (idsValidos.length === 0) {
        return res.json(400, { success: false, message: 'Nenhum pedido informado para confirmação em lote.' });
      }
      const placeholders = idsValidos.map(() => '?').join(', ');
      await db.execute(
        `UPDATE pedidos 
         SET prestacao_status = 'confirmado_cozinha', 
             prestacao_maquininha = 1, 
             prestacao_atualizado_em = DATETIME('now', '-3 hours')
         WHERE id IN (${placeholders})`,
        idsValidos
      );
      memoryCache.clear();
      return res.json(200, {
        success: true,
        message: `${idsValidos.length} pedido(s) confirmado(s) como Pago e Maquininha na Cozinha!`,
        prestacao_status: 'confirmado_cozinha',
        prestacao_maquininha: true,
        pedido_ids: idsValidos
      });
    }

    const targetId = Number(pedido_id || id);
    if (!targetId || isNaN(targetId)) {
      return res.json(400, { success: false, message: 'ID do pedido é obrigatório.' });
    }

    const pedido = await db.queryOne(
      'SELECT id, numero_pedido, motoboy_id, status, prestacao_status, prestacao_maquininha FROM pedidos WHERE id = ?',
      [targetId]
    );
    if (!pedido) {
      return res.json(404, { success: false, message: 'Pedido não encontrado.' });
    }

    if (acao === 'informar_motoboy') {
      if (pedido.prestacao_status === 'confirmado_cozinha') {
        return res.json(200, {
          success: true,
          message: 'A cozinha já confirmou o recebimento deste pedido e da maquininha!',
          pedido_id: targetId,
          prestacao_status: 'confirmado_cozinha',
          prestacao_maquininha: true
        });
      }

      await db.execute(
        `UPDATE pedidos 
         SET prestacao_status = 'informado_motoboy', 
             prestacao_maquininha = 1, 
             prestacao_atualizado_em = DATETIME('now', '-3 hours')
         WHERE id = ?`,
        [targetId]
      );
      memoryCache.clear();
      return res.json(200, {
        success: true,
        message: `Pedido #${pedido.numero_pedido}: entrega de pagamento e maquininha informada! Aguarde a confirmação do painel da cozinha.`,
        pedido_id: targetId,
        prestacao_status: 'informado_motoboy',
        prestacao_maquininha: true
      });
    }

    if (acao === 'reabrir_cozinha' || acao === 'estornar') {
      await db.execute(
        `UPDATE pedidos 
         SET prestacao_status = 'pendente', 
             prestacao_maquininha = 0, 
             prestacao_atualizado_em = DATETIME('now', '-3 hours')
         WHERE id = ?`,
        [targetId]
      );
      memoryCache.clear();
      return res.json(200, {
        success: true,
        message: `Conferência do pedido #${pedido.numero_pedido} reaberta como Pendente.`,
        pedido_id: targetId,
        prestacao_status: 'pendente',
        prestacao_maquininha: false
      });
    }

    // Padrão: confirmar_cozinha (palavra final da cozinha)
    await db.execute(
      `UPDATE pedidos 
       SET prestacao_status = 'confirmado_cozinha', 
           prestacao_maquininha = 1, 
           prestacao_atualizado_em = DATETIME('now', '-3 hours')
       WHERE id = ?`,
      [targetId]
    );
    memoryCache.clear();
    return res.json(200, {
      success: true,
      message: `Pedido #${pedido.numero_pedido} confirmado como Pago e Maquininha na Cozinha!`,
      pedido_id: targetId,
      prestacao_status: 'confirmado_cozinha',
      prestacao_maquininha: true
    });
  } catch (error) {
    console.error('❌ Erro ao atualizar prestação de contas do pedido:', error);
    return res.json(500, { success: false, message: 'Erro ao atualizar conferência do pedido.', error: error.message });
  }
}

/**
 * Data de início do monitoramento permanente de Cartão e Dinheiro.
 * Pedidos anteriores a esta data (antes da funcionalidade existir) não entram como pendência.
 */
const PRESTACAO_DATA_INICIO = process.env.PRESTACAO_DATA_INICIO || '2026-11-03 02:00:00';

function pedidoEhCartaoOuDinheiro(pagamento) {
  return Boolean(
    pagamento &&
    pagamento.is_cartao_ou_dinheiro === true &&
    (pagamento.metodo === 'CARTAO' || pagamento.metodo === 'DINHEIRO')
  );
}

/**
 * Monitoramento PERMANENTE de Cartão e Dinheiro (NÃO zera na virada do turno das 02:00).
 * GET /api/admin/cartao-dinheiro?filtro=abertos|hoje|ontem|semana|mes|personalizado|todos&data_inicio=&data_fim=
 * - 'abertos': todas as pendências (dinheiro/maquininha ainda não confirmados pela cozinha), de QUALQUER dia.
 * - demais filtros: histórico do período (pendentes + confirmados).
 * Sempre retorna também a lista de abertos (para o contador da barra lateral), usando uma ÚNICA consulta.
 * Independente da contabilização da entrega: o status de entrega/taxa do motoboy não é alterado aqui.
 */
async function listarCartaoDinheiro(req, res) {
  try {
    const { filtro = 'abertos', data_inicio, data_fim } = req.query || {};
    const filtroNorm = String(filtro || 'abertos').toLowerCase();
    const cacheKey = `cartao_dinheiro_${filtroNorm}_${data_inicio || ''}_${data_fim || ''}`;
    const cached = memoryCache.get(cacheKey);
    if (cached) {
      return res.json(200, cached);
    }

    const db = getDb();
    const { inicioTurnoHoje, inicioTurnoOntem, inicioTurnoSemana, inicioTurnoMes } = obterLimitesTurnoOperacional();

    const condAbertos = `COALESCE(p.prestacao_status, 'pendente') IN ('pendente', 'informado_motoboy')`;
    let condPeriodo = '';
    const paramsPeriodo = [];
    switch (filtroNorm) {
      case 'hoje':
        condPeriodo = `p.criado_em >= ?`;
        paramsPeriodo.push(inicioTurnoHoje);
        break;
      case 'ontem':
        condPeriodo = `(p.criado_em >= ? AND p.criado_em < ?)`;
        paramsPeriodo.push(inicioTurnoOntem, inicioTurnoHoje);
        break;
      case 'semana':
        condPeriodo = `p.criado_em >= ?`;
        paramsPeriodo.push(inicioTurnoSemana);
        break;
      case 'mes':
        condPeriodo = `p.criado_em >= ?`;
        paramsPeriodo.push(inicioTurnoMes);
        break;
      case 'personalizado': {
        let dtIni = String(data_inicio || '').trim();
        let dtFim = String(data_fim || '').trim();
        if (dtIni && dtFim && dtIni > dtFim) { const t = dtIni; dtIni = dtFim; dtFim = t; }
        if (dtIni && dtFim) {
          condPeriodo = `DATE(p.criado_em) BETWEEN ? AND ?`;
          paramsPeriodo.push(dtIni, dtFim);
        } else if (dtIni) {
          condPeriodo = `DATE(p.criado_em) >= ?`;
          paramsPeriodo.push(dtIni);
        } else if (dtFim) {
          condPeriodo = `DATE(p.criado_em) <= ?`;
          paramsPeriodo.push(dtFim);
        } else {
          condPeriodo = '1 = 1';
        }
        break;
      }
      case 'todos':
        condPeriodo = '1 = 1';
        break;
      case 'abertos':
      default:
        condPeriodo = '';
        break;
    }

    const condFinal = condPeriodo ? `(${condAbertos} OR ${condPeriodo})` : condAbertos;
    const rows = await db.query(`
      SELECT p.id, p.numero_pedido, p.status, p.origem, p.grupo, p.cliente, p.endereco, p.bairro,
             p.taxa_entrega, p.texto_bruto, p.data_inicio, p.data_fim, p.criado_em,
             p.prestacao_status, p.prestacao_maquininha, p.prestacao_atualizado_em,
             m.id as motoboy_id, m.nome as motoboy_nome, m.telefone as motoboy_telefone, m.grupo as motoboy_grupo
      FROM pedidos p
      LEFT JOIN motoboys m ON p.motoboy_id = m.id
      WHERE p.motoboy_id IS NOT NULL
        AND p.status IN ('em_rota', 'em_entrega', 'entregue')
        AND p.criado_em >= ?
        AND COALESCE(p.prestacao_status, 'pendente') != 'nao_aplicavel'
        AND ${condFinal}
      ORDER BY p.criado_em DESC, p.id DESC
    `, [PRESTACAO_DATA_INICIO, ...paramsPeriodo]);

    const naoAplicaveis = [];
    const elegiveis = [];
    for (const p of rows) {
      const parsed = extrairItensEPagamentoPedido(p.origem, p.texto_bruto, p.id);
      if (!pedidoEhCartaoOuDinheiro(parsed.pagamento)) {
        // Pagamento online/Pix: marca como não aplicável para nunca mais ser relido (economia de leituras no Turso)
        if (p.status === 'entregue') naoAplicaveis.push(p.id);
        continue;
      }
      const grupoEfetivo = (p.grupo === 'SPEED' || p.motoboy_grupo === 'SPEED') ? 'SPEED' : 'VELOZ';
      const taxaSalva = (p.taxa_entrega !== null && p.taxa_entrega !== undefined && !isNaN(Number(p.taxa_entrega))) ? Number(p.taxa_entrega) : null;
      const repasse = (taxaSalva !== null && taxaSalva > 0) ? taxaSalva : obterTaxaRepasse(p.bairro, p.endereco, p.texto_bruto, grupoEfetivo);
      const valorPedidoReal = parsed.total_pedido_real !== null
        ? parsed.total_pedido_real
        : (parsed.subtotal_real !== null ? parsed.subtotal_real : 0);
      const prestStatus = p.prestacao_status || 'pendente';
      elegiveis.push({
        id: p.id,
        numero_pedido: p.numero_pedido,
        status: p.status,
        origem: p.origem || 'MANUAL',
        grupo: p.grupo || null,
        cliente: p.cliente || 'Cliente',
        endereco: p.endereco || '',
        bairro: obterNomeBairroCanonica(p.bairro, p.endereco, p.texto_bruto) || p.bairro,
        taxa_entrega: repasse,
        data_inicio: p.data_inicio,
        data_fim: p.data_fim,
        criado_em: p.criado_em,
        motoboy: { id: p.motoboy_id, nome: p.motoboy_nome, telefone: p.motoboy_telefone, grupo: p.motoboy_grupo || 'VELOZ' },
        pagamento: parsed.pagamento,
        valor_pedido: Number(Number(valorPedidoReal || 0).toFixed(2)),
        prestacao_status: prestStatus,
        prestacao_maquininha: Number(p.prestacao_maquininha || 0) === 1,
        prestacao_atualizado_em: p.prestacao_atualizado_em || null,
        em_aberto: prestStatus !== 'confirmado_cozinha',
        entrega_contabilizada: p.status === 'entregue',
        de_turno_anterior: String(p.criado_em || '') < inicioTurnoHoje
      });
    }

    if (naoAplicaveis.length > 0) {
      try {
        for (let i = 0; i < naoAplicaveis.length; i += 200) {
          const lote = naoAplicaveis.slice(i, i + 200);
          await db.execute(
            `UPDATE pedidos SET prestacao_status = 'nao_aplicavel'
             WHERE id IN (${lote.map(() => '?').join(', ')})
               AND COALESCE(prestacao_status, 'pendente') = 'pendente'`,
            lote
          );
        }
      } catch (e) {
        console.warn('⚠️ Falha ao marcar pedidos online como não aplicáveis (não crítico):', e.message);
      }
    }

    const abertos = elegiveis.filter(p => p.em_aberto);
    const lista = filtroNorm === 'abertos' || !condPeriodo
      ? abertos
      : elegiveis.filter(p => {
          // Mantém somente os do período (os abertos de fora do período vieram apenas para o contador)
          const c = String(p.criado_em || '');
          switch (filtroNorm) {
            case 'hoje': return c >= inicioTurnoHoje;
            case 'ontem': return c >= inicioTurnoOntem && c < inicioTurnoHoje;
            case 'semana': return c >= inicioTurnoSemana;
            case 'mes': return c >= inicioTurnoMes;
            case 'personalizado': {
              let dtIni = String(data_inicio || '').trim();
              let dtFim = String(data_fim || '').trim();
              if (dtIni && dtFim && dtIni > dtFim) { const t = dtIni; dtIni = dtFim; dtFim = t; }
              const d = c.substring(0, 10);
              if (dtIni && d < dtIni) return false;
              if (dtFim && d > dtFim) return false;
              return true;
            }
            default: return true;
          }
        });

    const responseData = {
      success: true,
      filtro: filtroNorm,
      monitoramento_desde: PRESTACAO_DATA_INICIO,
      total_abertos: abertos.length,
      total_informados_motoboy: abertos.filter(p => p.prestacao_status === 'informado_motoboy').length,
      pedidos: lista
    };

    memoryCache.set(cacheKey, responseData, 8000);
    return res.json(200, responseData);
  } catch (error) {
    console.error('❌ Erro ao listar monitoramento de Cartão e Dinheiro:', error);
    return res.json(500, { success: false, message: 'Erro ao listar Cartão e Dinheiro.', error: error.message });
  }
}

module.exports = {
  listarCartaoDinheiro,
  PRESTACAO_DATA_INICIO,
  getPosicoesMapa,
  getDashboardStats,
  listarTodosPedidos,
  listarMotoboysAdmin,
  obterFechamentoEntregas,
  confirmarPagamentoMotoboy,
  criarPedidoManual,
  limparPedidosPendentesAntigos,
  verificarSenhaMotoboys,
  SENHA_GESTAO_MOTOBOYS,
  atualizarMotoboy,
  cadastrarMotoboyAdmin,
  obterTaxasBairros,
  atualizarTaxaBairro,
  atribuirPedidoMotoboy,
  descartarPedido,
  aprovarMotoboy,
  recusarMotoboy,
  excluirMotoboyAdmin,
  alterarTaxaPedido,
  atualizarPrestacaoContasPedido
};

