const config = require('../config/env');
const { hojeBrasilia } = require('../utils/boletoParser');
const { extrairItensEPagamentoPedido } = require('../utils/orderParser');

const DIAS_SEMANA_KEYS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sab'];
const DIAS_SEMANA_LABELS = {
  dom: 'Domingo',
  seg: 'Segunda',
  ter: 'Terça',
  qua: 'Quarta',
  qui: 'Quinta',
  sex: 'Sexta',
  sab: 'Sábado'
};

function somarDiasIso(isoDate, dias) {
  const m = String(isoDate || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return '';
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) + (Number(dias) * 86400000);
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

function obterInicioSemanaSegunda(isoDate) {
  const m = String(isoDate || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return isoDate;
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0));
  const dow = dt.getUTCDay();
  return somarDiasIso(isoDate, dow === 0 ? -6 : (1 - dow));
}

function obterIntervaloPeriodo(periodo = '30d') {
  const hoje = hojeBrasilia();
  const clean = String(periodo || '30d').toLowerCase();
  if (clean === '7d') {
    return { periodo: '7d', label: 'Últimos 7 dias', data_inicio: somarDiasIso(hoje, -6), data_fim: hoje };
  }
  if (clean === 'mes') {
    return { periodo: 'mes', label: 'Este Mês', data_inicio: `${hoje.slice(0, 7)}-01`, data_fim: hoje };
  }
  if (clean === '90d') {
    return { periodo: '90d', label: 'Últimos 90 dias', data_inicio: somarDiasIso(hoje, -89), data_fim: hoje };
  }
  return { periodo: '30d', label: 'Últimos 30 dias', data_inicio: somarDiasIso(hoje, -29), data_fim: hoje };
}

function montarListaModelos() {
  const principal = String(config.GEMINI_MODEL || 'gemini-3.8-flash').trim();
  const fallbacks = String(config.GEMINI_FALLBACK_MODELS || 'gemini-3.8-flash,gemini-3.6-flash,gemini-2.5-flash')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);

  const vistos = new Set();
  const lista = [];
  for (const m of [principal, ...fallbacks]) {
    if (m && !vistos.has(m)) {
      vistos.add(m);
      lista.push(m);
    }
  }
  return lista.length ? lista : ['gemini-3.8-flash'];
}

function parseJsonRespostaGemini(text) {
  const cleaned = String(text || '')
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();
  return JSON.parse(cleaned);
}

function round2(n) {
  return Number((Number(n || 0)).toFixed(2));
}

function formatBrl(n) {
  return Number(n || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

async function safeQuery(db, sql, args = []) {
  try {
    return (await db.query(sql, args)) || [];
  } catch (_) {
    return [];
  }
}

async function safeQueryOne(db, sql, args = []) {
  try {
    return (await db.queryOne(sql, args)) || null;
  } catch (_) {
    return null;
  }
}

function parseBrtTimestampMs(str) {
  if (!str) return null;
  const s = String(str).trim().replace(' ', 'T');
  const iso = s.length === 19 ? `${s}-03:00` : s;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Coleta métricas reais de Pedidos, Financeiro, Compras e Equipe no período.
 */
async function coletarMetricasNegocio(db, { periodo = '30d' } = {}) {
  const range = obterIntervaloPeriodo(periodo);
  const { data_inicio: dtIni, data_fim: dtFim } = range;
  const dataLimite7d = somarDiasIso(dtFim, 7);
  const dataInicioTs = `${dtIni} 00:00:00`;
  const hojeBrt = hojeBrasilia();
  const inicioSemanaAtual = obterInicioSemanaSegunda(hojeBrt);
  const fimSemanaAtual = somarDiasIso(inicioSemanaAtual, 6);

  const [
    pedidosRows,
    contasPagarRows,
    comprasPendentesRows,
    comprasPeriodoRows,
    insumosTopRows,
    funcionariosRows,
    diariasPeriodoRows,
    diariasPendentesGeral,
    escalaProximaRows,
    escalaSemanaAtualRows
  ] = await Promise.all([
    safeQuery(db, `
      SELECT id, numero_pedido, status, origem, grupo, bairro, taxa_entrega, texto_bruto, data_inicio, data_fim, criado_em
      FROM pedidos
      WHERE criado_em >= ?
      ORDER BY criado_em DESC
      LIMIT 2500
    `, [dataInicioTs]),
    safeQuery(db, `
      SELECT id, fornecedor, categoria, valor, data_vencimento, status, pago_em
      FROM contas_pagar
    `),
    safeQuery(db, `
      SELECT id, nome_insumo, categoria, prioridade, status
      FROM compras_lista
      WHERE arquivado = 0
    `),
    safeQuery(db, `
      SELECT nome_insumo, categoria, preco_pago, status, comprado_em
      FROM compras_lista
      WHERE status = 'comprado' AND preco_pago IS NOT NULL AND substr(COALESCE(comprado_em, criado_em), 1, 10) BETWEEN ? AND ?
    `, [dtIni, dtFim]),
    safeQuery(db, `
      SELECT nome, categoria, ultimo_preco, vezes_comprado, ultima_compra_em
      FROM insumos_catalogo
      ORDER BY vezes_comprado DESC, nome ASC
      LIMIT 10
    `),
    safeQuery(db, `SELECT id, nome, funcao, valor_diaria, ativo FROM funcionarios WHERE ativo = 1`),
    safeQuery(db, `
      SELECT d.funcionario_id, f.nome as funcionario_nome, d.data, d.turno, d.valor_total, d.status
      FROM funcionarios_diarias d
      JOIN funcionarios f ON d.funcionario_id = f.id
      WHERE d.data BETWEEN ? AND ?
    `, [dtIni, dtFim]),
    safeQueryOne(db, `
      SELECT COALESCE(SUM(valor_total), 0) as total, COUNT(*) as qtd
      FROM funcionarios_diarias
      WHERE status = 'pendente'
    `),
    safeQuery(db, `
      SELECT data, status, turno
      FROM funcionarios_escala
      WHERE data BETWEEN ? AND ?
    `, [dtFim, somarDiasIso(dtFim, 6)]),
    safeQuery(db, `
      SELECT e.data, e.turno, e.status, f.nome as funcionario_nome, f.valor_diaria
      FROM funcionarios_escala e
      JOIN funcionarios f ON e.funcionario_id = f.id
      WHERE f.ativo = 1 AND e.data BETWEEN ? AND ?
    `, [inicioSemanaAtual, fimSemanaAtual])
  ]);

  // ── 1. ANÁLISE DE PEDIDOS & VENDAS ──────────────────────────────────────────
  let entregues = 0;
  let emAndamento = 0;
  let cancelados = 0;
  let faturamentoBruto = 0;
  let pedidosComValor = 0;
  let totalTaxasEntrega = 0;
  let somaMinutosEntrega = 0;
  let qtdComTempoEntrega = 0;

  const canais = {
    IFOOD: { pedidos: 0, faturamento: 0, comissao_estimada: 0 },
    '99FOOD': { pedidos: 0, faturamento: 0, comissao_estimada: 0 },
    CARDAPIOWEB: { pedidos: 0, faturamento: 0, comissao_estimada: 0 },
    MANUAL: { pedidos: 0, faturamento: 0, comissao_estimada: 0 }
  };

  const pagamentos = { ONLINE: 0, PIX: 0, CARTAO: 0, DINHEIRO: 0, OUTROS: 0 };
  const diasSemanaMap = new Map(
    DIAS_SEMANA_KEYS.map(k => [k, { chave: k, dia: DIAS_SEMANA_LABELS[k], pedidos: 0, faturamento: 0 }])
  );
  const faixas = {
    almoco_11_15: 0,
    inicio_noite_18_20: 0,
    pico_20_22: 0,
    madruga_22_02: 0,
    outros: 0
  };
  const itensAgg = new Map();
  const bairrosAgg = new Map();

  for (const p of pedidosRows) {
    const st = String(p.status || '').toLowerCase();
    if (st === 'cancelado' || st === 'descartado') {
      cancelados += 1;
      continue;
    }
    if (st === 'entregue') {
      entregues += 1;
    } else {
      emAndamento += 1;
    }

    let parsed = { itens: [], total_pedido_real: null, subtotal_real: null, pagamento: { metodo: 'NAO_INFORMADO' } };
    try {
      parsed = extrairItensEPagamentoPedido(p.origem, p.texto_bruto, p.id) || parsed;
    } catch (_) {}

    const taxa = Number(p.taxa_entrega || 0);
    if (st === 'entregue' && Number.isFinite(taxa) && taxa > 0) {
      totalTaxasEntrega += taxa;
    }

    let valorPedido = Number(parsed.total_pedido_real || 0);
    if ((!Number.isFinite(valorPedido) || valorPedido <= 0) && Number.isFinite(Number(parsed.subtotal_real)) && Number(parsed.subtotal_real) > 0) {
      valorPedido = Number(parsed.subtotal_real) + (taxa > 0 ? taxa : 0);
    }
    if (!Number.isFinite(valorPedido) || valorPedido < 0) valorPedido = 0;

    if (valorPedido > 0) {
      faturamentoBruto += valorPedido;
      pedidosComValor += 1;
    }

    // Tempo de entrega
    if (st === 'entregue' && p.data_inicio && p.data_fim) {
      const iniMs = parseBrtTimestampMs(p.data_inicio);
      const fimMs = parseBrtTimestampMs(p.data_fim);
      if (iniMs && fimMs && fimMs > iniMs) {
        const mins = (fimMs - iniMs) / 60000;
        if (mins >= 2 && mins <= 180) {
          somaMinutosEntrega += mins;
          qtdComTempoEntrega += 1;
        }
      }
    }

    // Canal
    const origRaw = String(p.origem || 'MANUAL').toUpperCase();
    const canalKey = origRaw.includes('IFOOD')
      ? 'IFOOD'
      : (origRaw.includes('99') ? '99FOOD' : (origRaw.includes('CARDAPIO') ? 'CARDAPIOWEB' : 'MANUAL'));
    canais[canalKey].pedidos += 1;
    canais[canalKey].faturamento += valorPedido;
    if (canalKey === 'IFOOD' || canalKey === '99FOOD') {
      // Estimativa conservadora média de comissão + pagamento (~23%) para projeção estratégica
      canais[canalKey].comissao_estimada += valorPedido * 0.23;
    }

    // Pagamento
    const met = String(parsed.pagamento?.metodo || 'NAO_INFORMADO').toUpperCase();
    if (met === 'ONLINE' || met === 'PIX' || met === 'CARTAO' || met === 'DINHEIRO') {
      pagamentos[met] += 1;
    } else {
      pagamentos.OUTROS += 1;
    }

    // Dia da semana e hora
    const criadoStr = String(p.criado_em || '');
    const dataParte = criadoStr.slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(dataParte)) {
      const dt = new Date(`${dataParte}T12:00:00Z`);
      const k = DIAS_SEMANA_KEYS[dt.getUTCDay()];
      const diaEntry = diasSemanaMap.get(k);
      if (diaEntry) {
        diaEntry.pedidos += 1;
        diaEntry.faturamento += valorPedido;
      }
    }
    const horaMatch = criadoStr.match(/\s(\d{2}):/);
    if (horaMatch) {
      const h = Number(horaMatch[1]);
      if (h >= 11 && h < 15) faixas.almoco_11_15 += 1;
      else if (h >= 18 && h < 20) faixas.inicio_noite_18_20 += 1;
      else if (h >= 20 && h < 22) faixas.pico_20_22 += 1;
      else if (h >= 22 || h < 2) faixas.madruga_22_02 += 1;
      else faixas.outros += 1;
    }

    // Top itens
    if (Array.isArray(parsed.itens)) {
      for (const it of parsed.itens) {
        const nomeIt = String(it.nome || '').trim();
        if (!nomeIt || /^Pedido #/i.test(nomeIt)) continue;
        const qtd = Math.max(1, Number(it.qtd || 1));
        const preco = Number(it.preco || 0);
        const curr = itensAgg.get(nomeIt) || { nome: nomeIt, qtd: 0, receita: 0 };
        curr.qtd += qtd;
        curr.receita += preco * qtd;
        itensAgg.set(nomeIt, curr);
      }
    }

    // Top bairros
    const bairroClean = String(p.bairro || '').trim();
    if (bairroClean) {
      const currB = bairrosAgg.get(bairroClean) || { bairro: bairroClean, pedidos: 0, soma_taxa: 0 };
      currB.pedidos += 1;
      currB.soma_taxa += taxa;
      bairrosAgg.set(bairroClean, currB);
    }
  }

  const totalPedidosValidos = entregues + emAndamento;
  const ticketMedio = pedidosComValor > 0 ? round2(faturamentoBruto / pedidosComValor) : 0;
  const tempoMedioEntregaMin = qtdComTempoEntrega > 0 ? Math.round(somaMinutosEntrega / qtdComTempoEntrega) : null;

  const porCanalLista = Object.entries(canais).map(([canal, d]) => ({
    canal,
    pedidos: d.pedidos,
    faturamento: round2(d.faturamento),
    pct_pedidos: totalPedidosValidos > 0 ? round2((d.pedidos / totalPedidosValidos) * 100) : 0,
    comissao_estimada: round2(d.comissao_estimada)
  }));

  const comissaoMarketplacesEstimada = round2(
    canais.IFOOD.comissao_estimada + canais['99FOOD'].comissao_estimada
  );

  const porDiaSemana = ['seg', 'ter', 'qua', 'qui', 'sex', 'sab', 'dom']
    .map(k => {
      const item = diasSemanaMap.get(k);
      return { ...item, faturamento: round2(item.faturamento) };
    });

  const topItens = Array.from(itensAgg.values())
    .sort((a, b) => (b.qtd - a.qtd) || (b.receita - a.receita))
    .slice(0, 8)
    .map(i => ({ nome: i.nome, qtd: i.qtd, receita: round2(i.receita) }));

  const topBairros = Array.from(bairrosAgg.values())
    .sort((a, b) => b.pedidos - a.pedidos)
    .slice(0, 8)
    .map(b => ({ bairro: b.bairro, pedidos: b.pedidos, taxa_media: round2(b.soma_taxa / b.pedidos) }));

  // ── 2. ANÁLISE FINANCEIRA (CONTAS A PAGAR) ──────────────────────────────────
  let finPagoPeriodo = 0;
  let finPendenteTotal = 0;
  let finAtrasadoTotal = 0;
  let finAtrasadoQtd = 0;
  let finProx7dTotal = 0;
  let finProx7dQtd = 0;
  let finBoletosNoPeriodo = 0;
  const categoriasAgg = new Map();
  const fornecedoresAgg = new Map();

  for (const c of contasPagarRows) {
    const val = Number(c.valor || 0);
    const venc = String(c.data_vencimento || '').slice(0, 10);
    const pagoData = String(c.pago_em || c.data_vencimento || '').slice(0, 10);
    const isPago = c.status === 'pago';
    const noPeriodo = isPago
      ? (pagoData >= dtIni && pagoData <= dtFim)
      : (venc >= dtIni && venc <= dtFim);

    if (noPeriodo) {
      finBoletosNoPeriodo += val;
      const cat = c.categoria || 'Outros';
      const currCat = categoriasAgg.get(cat) || { categoria: cat, total: 0, qtd: 0 };
      currCat.total += val;
      currCat.qtd += 1;
      categoriasAgg.set(cat, currCat);

      const forn = c.fornecedor || 'Fornecedor';
      const currForn = fornecedoresAgg.get(forn) || { fornecedor: forn, total: 0, qtd: 0 };
      currForn.total += val;
      currForn.qtd += 1;
      fornecedoresAgg.set(forn, currForn);
    }

    if (isPago) {
      if (pagoData >= dtIni && pagoData <= dtFim) finPagoPeriodo += val;
    } else {
      finPendenteTotal += val;
      if (venc && venc < dtFim) {
        finAtrasadoTotal += val;
        finAtrasadoQtd += 1;
      } else if (venc && venc >= dtFim && venc <= dataLimite7d) {
        finProx7dTotal += val;
        finProx7dQtd += 1;
      }
    }
  }

  const porCategoria = Array.from(categoriasAgg.values())
    .sort((a, b) => b.total - a.total)
    .map(c => ({ categoria: c.categoria, total: round2(c.total), qtd: c.qtd }));

  const topFornecedores = Array.from(fornecedoresAgg.values())
    .sort((a, b) => b.total - a.total)
    .slice(0, 6)
    .map(f => ({ fornecedor: f.fornecedor, total: round2(f.total), qtd: f.qtd }));

  // ── 3. COMPRAS & INSUMOS ────────────────────────────────────────────────────
  const emFaltaNomes = [];
  let pendentesCompra = 0;
  for (const item of comprasPendentesRows) {
    if (item.status === 'em_falta') emFaltaNomes.push(item.nome_insumo);
    else if (item.status === 'pendente') pendentesCompra += 1;
  }
  const totalGastoComprasPeriodo = comprasPeriodoRows.reduce((s, r) => s + Number(r.preco_pago || 0), 0);

  // ── 4. EQUIPE & ESCALA ──────────────────────────────────────────────────────
  let equipeCustoPeriodo = 0;
  let equipePagoPeriodo = 0;
  let equipePendentePeriodo = 0;
  for (const d of diariasPeriodoRows) {
    const val = Number(d.valor_total || 0);
    equipeCustoPeriodo += val;
    if (d.status === 'pago') equipePagoPeriodo += val;
    else equipePendentePeriodo += val;
  }

  let semTotalAloc = 0;
  let semTurnosPagos = 0;
  let semCustoPrevisto = 0;
  let semConfirmados = 0;
  let semPendentes = 0;
  for (const row of escalaSemanaAtualRows) {
    if (row.turno === 'folga' || row.status === 'folga' || row.status === 'falta') continue;
    semTotalAloc += 1;
    const vd = Number(row.valor_diaria || 0);
    if (vd > 0) {
      semTurnosPagos += 1;
      semCustoPrevisto += vd;
    }
    if (row.status === 'confirmado') semConfirmados += 1;
    else semPendentes += 1;
  }

  // ── 5. RESUMO DE LUCRATIVIDADE ESTIMADA ─────────────────────────────────────
  const custoTotalMapeado = finBoletosNoPeriodo + totalTaxasEntrega + equipeCustoPeriodo;
  const resultadoOperacional = faturamentoBruto - custoTotalMapeado;
  const margemEstimadaPct = faturamentoBruto > 0 ? round2((resultadoOperacional / faturamentoBruto) * 100) : null;

  return {
    periodo: range.periodo,
    periodo_label: range.label,
    data_inicio: dtIni,
    data_fim: dtFim,
    vendas: {
      total_pedidos: totalPedidosValidos,
      entregues,
      em_andamento: emAndamento,
      cancelados,
      faturamento_bruto: round2(faturamentoBruto),
      pedidos_com_valor: pedidosComValor,
      ticket_medio: ticketMedio,
      total_taxas_entrega: round2(totalTaxasEntrega),
      tempo_medio_entrega_min: tempoMedioEntregaMin,
      comissao_marketplaces_estimada: comissaoMarketplacesEstimada,
      por_canal: porCanalLista,
      por_dia_semana: porDiaSemana,
      por_faixa_horaria: faixas,
      por_pagamento: pagamentos,
      top_itens: topItens,
      top_bairros: topBairros
    },
    financeiro: {
      pago_periodo: round2(finPagoPeriodo),
      boletos_no_periodo: round2(finBoletosNoPeriodo),
      pendente_total: round2(finPendenteTotal),
      atrasado_total: round2(finAtrasadoTotal),
      atrasado_qtd: finAtrasadoQtd,
      vencendo_7d_total: round2(finProx7dTotal),
      vencendo_7d_qtd: finProx7dQtd,
      por_categoria: porCategoria,
      top_fornecedores: topFornecedores
    },
    compras: {
      itens_pendentes: pendentesCompra,
      itens_em_falta_qtd: emFaltaNomes.length,
      itens_em_falta: emFaltaNomes.slice(0, 12),
      gasto_registrado_periodo: round2(totalGastoComprasPeriodo),
      top_insumos_recorrentes: (insumosTopRows || []).map(i => ({
        nome: i.nome,
        categoria: i.categoria,
        vezes_comprado: Number(i.vezes_comprado || 0),
        ultimo_preco: i.ultimo_preco !== null ? round2(i.ultimo_preco) : null
      }))
    },
    equipe: {
      funcionarios_ativos: (funcionariosRows || []).length,
      equipe_nomes: (funcionariosRows || []).map(f => ({
        nome: f.nome,
        funcao: f.funcao || 'Equipe',
        valor_diaria: round2(f.valor_diaria)
      })),
      diarias_periodo_qtd: (diariasPeriodoRows || []).length,
      custo_diarias_periodo: round2(equipeCustoPeriodo),
      diarias_pagas_periodo: round2(equipePagoPeriodo),
      diarias_pendentes_periodo: round2(equipePendentePeriodo),
      a_pagar_geral_equipe: round2((diariasPendentesGeral && diariasPendentesGeral.total) || 0),
      escala_proximos_7d_alocacoes: (escalaProximaRows || []).filter(e => e.turno !== 'folga' && e.status !== 'falta').length,
      escala_semana_atual: {
        data_inicio: inicioSemanaAtual,
        data_fim: fimSemanaAtual,
        total_alocacoes: semTotalAloc,
        turnos_pagos: semTurnosPagos,
        custo_previsto_semana: round2(semCustoPrevisto),
        confirmados_qtd: semConfirmados,
        pendentes_qtd: semPendentes,
        media_por_turno: round2(semTotalAloc / 14)
      }
    },
    lucratividade: {
      receita_bruta: round2(faturamentoBruto),
      custo_boletos_fornecedores: round2(finBoletosNoPeriodo),
      custo_entregas_motoboys: round2(totalTaxasEntrega),
      custo_equipe_diarias: round2(equipeCustoPeriodo),
      custo_total_mapeado: round2(custoTotalMapeado),
      resultado_operacional_estimado: round2(resultadoOperacional),
      margem_estimada_pct: margemEstimadaPct
    }
  };
}

/**
 * Executa chamada segura ao Gemini REST API usando a cadeia gratuita configurada.
 */
async function chamarGeminiJson({ prompt, temperature = 0.35, timeoutMs = 24000 }) {
  const apiKey = String(config.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    return { success: false, ai_not_configured: true };
  }

  const modelos = montarListaModelos();
  const payload = JSON.stringify({
    contents: [{ role: 'user', parts: [{ text: String(prompt) }] }],
    generationConfig: {
      temperature,
      responseMimeType: 'application/json'
    }
  });

  for (let i = 0; i < modelos.length; i++) {
    const model = modelos[i];
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey
        },
        body: payload,
        signal: controller.signal
      });
      const bodyJson = await res.json().catch(() => ({}));
      clearTimeout(timer);

      if (res.ok) {
        const rawText = bodyJson?.candidates?.[0]?.content?.parts?.[0]?.text || '';
        if (rawText) {
          const parsed = parseJsonRespostaGemini(rawText);
          return { success: true, data: parsed, modelo_utilizado: model };
        }
      }

      if (res.status === 400 || res.status === 401 || res.status === 403) {
        break;
      }
    } catch (_) {
      clearTimeout(timer);
    }
  }

  return { success: false };
}

/**
 * Fallback determinístico caso a chamada externa esteja indisponível no momento.
 */
function gerarAnaliseFallback(metricas) {
  const v = metricas.vendas || {};
  const f = metricas.financeiro || {};
  const eq = metricas.equipe || {};
  const luc = metricas.lucratividade || {};
  const comp = metricas.compras || {};

  const diasOrdenados = [...(v.por_dia_semana || [])].sort((a, b) => a.pedidos - b.pedidos);
  const diaMaisFraco = diasOrdenados[0] || { dia: 'Terça', pedidos: 0 };
  const diaMaisForte = diasOrdenados[diasOrdenados.length - 1] || { dia: 'Sábado', pedidos: 0 };

  const canais = v.por_canal || [];
  const canalAppsPedidos = canais
    .filter(c => c.canal === 'IFOOD' || c.canal === '99FOOD')
    .reduce((s, c) => s + c.pedidos, 0);
  const pctApps = v.total_pedidos > 0 ? Math.round((canalAppsPedidos / v.total_pedidos) * 100) : 0;

  let nota = 72;
  if (f.atrasado_qtd > 0) nota -= Math.min(18, f.atrasado_qtd * 5);
  if (luc.margem_estimada_pct !== null && luc.margem_estimada_pct < 15) nota -= 10;
  if (comp.itens_em_falta_qtd > 0) nota -= 5;
  nota = Math.max(35, Math.min(95, nota));

  const classificacao = nota >= 80 ? 'Operação Saudável' : (nota >= 60 ? 'Atenção Estratégica' : 'Alerta de Caixa');

  return {
    gerado_por_ia: false,
    saude_geral: {
      nota_0_100: nota,
      classificacao,
      resumo_executivo: `Nos ${metricas.periodo_label.toLowerCase()}, foram contabilizados ${v.total_pedidos} pedidos (faturamento mapeado de ${formatBrl(v.faturamento_bruto)}, ticket médio de ${formatBrl(v.ticket_medio)}), com custo total mapeado de ${formatBrl(luc.custo_total_mapeado)} entre contas a pagar, motoboys e equipe.`,
      alerta_principal: f.atrasado_qtd > 0
        ? `Existem ${f.atrasado_qtd} conta(s) em atraso somando ${formatBrl(f.atrasado_total)} e ${formatBrl(f.vencendo_7d_total)} vencendo nos próximos 7 dias.`
        : `${pctApps}% dos pedidos vieram de marketplaces (comissão estimada em ${formatBrl(v.comissao_marketplaces_estimada)} no período).`
    },
    prioridades_semana: [
      {
        titulo: f.atrasado_qtd > 0 ? 'Regularizar boletos vencidos e travar juros' : 'Acelerar migração para canal próprio',
        pilar: f.atrasado_qtd > 0 ? 'Financeiro' : 'Marketing',
        urgencia: 'Alta',
        impacto_estimado: f.atrasado_qtd > 0 ? formatBrl(f.atrasado_total) : `Economia potencial de até ${formatBrl(v.comissao_marketplaces_estimada * 0.25)}`,
        como_executar: f.atrasado_qtd > 0
          ? 'Revisar imediatamente os títulos vencidos no módulo Financeiro e priorizar os fornecedores estratégicos.'
          : 'Incluir cupom impresso na sacola dos pedidos iFood/99 convidando para pedir no CardápioWeb com taxa reduzida ou brinde.'
      },
      {
        titulo: `Ativar promoção de giro em ${diaMaisFraco.dia}`,
        pilar: 'Marketing',
        urgencia: 'Média',
        impacto_estimado: '+15% a +25% em pedidos no dia fraco',
        como_executar: `Usar combo enxuto de alto valor percebido exclusivo para ${diaMaisFraco.dia} para diluir o custo fixo da cozinha e escala.`
      },
      {
        titulo: comp.itens_em_falta_qtd > 0 ? `Repor ${comp.itens_em_falta_qtd} insumo(s) em falta` : 'Alinhar escala aos dias de pico',
        pilar: 'Operação',
        urgencia: comp.itens_em_falta_qtd > 0 ? 'Alta' : 'Média',
        impacto_estimado: 'Evita ruptura de cardápio e hora ociosa',
        como_executar: comp.itens_em_falta_qtd > 0
          ? `Priorizar compra imediata de: ${comp.itens_em_falta.slice(0, 5).join(', ')}.`
          : `Concentrar equipe completa próximo de ${diaMaisForte.dia} e manter time enxuto nos dias de menor fluxo.`
      }
    ],
    financeiro: {
      diagnostico: `Resultado operacional estimado no período: ${formatBrl(luc.resultado_operacional_estimado)} (${luc.margem_estimada_pct !== null ? luc.margem_estimada_pct + '%' : 'N/D'} sobre o faturamento mapeado). Entregadores somaram ${formatBrl(luc.custo_entregas_motoboys)} e equipe ${formatBrl(luc.custo_equipe_diarias)}.`,
      indicadores_chave: [
        `Ticket médio atual: ${formatBrl(v.ticket_medio)}`,
        `Comissão estimada de apps (iFood/99): ${formatBrl(v.comissao_marketplaces_estimada)}`,
        `Contas vencendo nos próximos 7 dias: ${formatBrl(f.vencendo_7d_total)}`
      ],
      alertas: [
        f.atrasado_qtd > 0 ? `${f.atrasado_qtd} boleto(s) vencido(s) (${formatBrl(f.atrasado_total)}).` : 'Nenhum boleto em atraso no momento.',
        `Saldo total pendente com a equipe de funcionários: ${formatBrl(eq.a_pagar_geral_equipe)}.`
      ],
      acoes_lucratividade: [
        {
          titulo: 'Aumentar ticket médio via combos e adicionais',
          descricao: 'Oferecer guarnição extra ou bebida em combos estratégicos eleva a receita por entrega sem aumentar o custo fixo de motoboy.',
          economia_ou_ganho: '+R$ 4,00 a R$ 8,00 por pedido'
        },
        {
          titulo: 'Revisar top fornecedores recorrentes',
          descricao: 'Negociar prazo e bonificação em volume com os fornecedores de maior peso nas contas a pagar.',
          economia_ou_ganho: '3% a 7% de redução no CMV'
        }
      ]
    },
    marketing: {
      diagnostico: `${pctApps}% dos pedidos concentram-se em aplicativos terceiros. O pico atual ocorre em ${diaMaisForte.dia} (${diaMaisForte.pedidos} pedidos) e o menor giro em ${diaMaisFraco.dia} (${diaMaisFraco.pedidos} pedidos).`,
      canais_e_migracao: [
        `Se 25% dos pedidos dos apps migrarem para o CardápioWeb/WhatsApp, a economia estimada passa de ${formatBrl(v.comissao_marketplaces_estimada * 0.25)} no período.`,
        'Inserir QR Code/cupom "Na próxima compra peça direto no nosso site e ganhe entrega grátis ou sobremesa" dentro de toda embalagem.'
      ],
      horarios_e_dias_fracos: [
        `Dia mais fraco para trabalhar campanhas: ${diaMaisFraco.dia} (${diaMaisFraco.pedidos} pedidos).`,
        `Concentrar disparos de lista VIP 45 minutos antes do início da noite (17h45–18h30).`
      ],
      campanhas_prontas: [
        {
          titulo: `Quarta / ${diaMaisFraco.dia} Ao Ponto no Canal Direto`,
          objetivo: `Preencher capacidade ociosa de ${diaMaisFraco.dia} com margem limpa`,
          quando_rodar: `${diaMaisFraco.dia}, disparos às 17h30 no WhatsApp e Stories`,
          oferta: 'Combo Carne + Acompanhamento com condição exclusiva no CardápioWeb',
          texto_pronto_whatsapp_insta: `Hoje é dia de garantir o seu Ao Ponto sem sair de casa. Pedindo direto no nosso cardápio digital você garante condição especial no combo do dia e atendimento prioritário da cozinha. Faça seu pedido agora!`
        },
        {
          titulo: 'Conversão de Cliente iFood/99 para Casa',
          objetivo: 'Reduzir comissão de marketplace',
          quando_rodar: 'Panfleto físico em 100% das sacolas de aplicativos',
          oferta: '10% OFF ou taxa reduzida no 1º pedido direto',
          texto_pronto_whatsapp_insta: `Obrigado por pedir no Ao Ponto! Sabia que no nosso cardápio próprio o preço é melhor e você ainda ganha vantagem no próximo pedido? Escaneie o QR Code e peça direto com a gente.`
        }
      ]
    },
    operacao_equipe: {
      diagnostico: `Equipe ativa com ${eq.funcionarios_ativos} colaborador(es) cadastrados, ${eq.diarias_periodo_qtd} diária(s) registradas no período e tempo médio de rota de ${v.tempo_medio_entrega_min !== null ? v.tempo_medio_entrega_min + ' min' : 'N/D'}.`,
      escala_e_produtividade: [
        `Alinhar a escala de ${diaMaisForte.dia} com reforço no pico (20h–22h) e dimensionar equipe enxuta em ${diaMaisFraco.dia}.`,
        'Confirmar presença diária direto na aba Escala para evitar divergências no fechamento semanal.'
      ],
      entregas_e_logistica: [
        `Custo total com taxas de entrega no período: ${formatBrl(luc.custo_entregas_motoboys)}.`,
        v.tempo_medio_entrega_min !== null
          ? `Tempo médio de rota atual em ${v.tempo_medio_entrega_min} minutos.`
          : 'Acompanhar tempos de saída na fila da cozinha nos horários de pico.'
      ],
      estoque_e_compras: [
        comp.itens_em_falta_qtd > 0
          ? `Atenção imediata aos ${comp.itens_em_falta_qtd} insumo(s) em falta: ${comp.itens_em_falta.slice(0, 5).join(', ')}.`
          : 'Nenhum insumo crítico marcado em falta no momento.',
        'Registrar preço pago ao concluir compras na aba Compras para acompanhar inflação de CMV.'
      ]
    }
  };
}

/**
 * Gera análise executiva dividida em Visão Geral, Financeiro, Marketing e Operação/Equipe.
 */
async function gerarAnaliseEstrategica(metricas) {
  const prompt = `Você é o Diretor Estratégico e CFO de uma churrascaria/steakhouse com operação forte de delivery ("Ao Ponto Carnes", Teresópolis/RJ).
Analise EXCLUSIVAMENTE os dados reais consolidados abaixo e gere um diagnóstico prático, direto, acionável e focado em LUCRATIVIDADE, MARKETING e GESTÃO EFICIENTE para os sócios.

Regras rigorosas:
1. Nunca invente números que não estejam nos dados. Cite os valores reais em BRL e percentuais quando útil.
2. Linguagem executiva, clara e prática (sem jargões vagos, sem emojis).
3. Separe claramente em: resumo geral, financeiro (margem, custos, caixa, boletos), marketing (canais, dias/horários fracos, migração para canal próprio, campanhas com texto pronto) e operação/equipe (escala, entregas, estoque/compras).
4. Retorne APENAS JSON válido seguindo exatamente esta estrutura:
{
  "saude_geral": {
    "nota_0_100": 78,
    "classificacao": "Ex: Operação Saudável | Atenção Estratégica | Alerta Crítico",
    "resumo_executivo": "Parágrafo objetivo resumindo faturamento, custos e situação geral",
    "alerta_principal": "O ponto mais urgente que merece atenção imediata dos donos"
  },
  "prioridades_semana": [
    {
      "titulo": "Ação prioritária curta",
      "pilar": "Financeiro | Marketing | Operação",
      "urgencia": "Alta | Média",
      "impacto_estimado": "Ex: +R$ 1.200/mês ou Redução de 15% no atraso",
      "como_executar": "Passo a passo prático de como fazer ainda esta semana"
    }
  ],
  "financeiro": {
    "diagnostico": "Análise real de margem, caixa, contas atrasadas/a vencer e peso de entrega/equipe",
    "indicadores_chave": ["bullet 1 com número real", "bullet 2", "bullet 3"],
    "alertas": ["alerta financeiro objetivo"],
    "acoes_lucratividade": [
      {
        "titulo": "Ação prática para aumentar lucro",
        "descricao": "Explicação objetiva",
        "economia_ou_ganho": "Ganho/economia estimada"
      }
    ]
  },
  "marketing": {
    "diagnostico": "Análise do mix de canais (iFood/99 vs CardápioWeb), dias fracos, picos e itens fortes",
    "canais_e_migracao": ["estratégia concreta para reduzir comissão dos apps"],
    "horarios_e_dias_fracos": ["oportunidade nos dias/faixas mais fracas"],
    "campanhas_prontas": [
      {
        "titulo": "Nome da campanha",
        "objetivo": "Meta clara",
        "quando_rodar": "Dia e horário recomendados",
        "oferta": "Mecânica da promoção sem destruir margem",
        "texto_pronto_whatsapp_insta": "Texto pronto em português natural para copiar e postar"
      }
    ]
  },
  "operacao_equipe": {
    "diagnostico": "Visão integrada de escala de funcionários, custo de diárias, tempo de entrega e estoque",
    "escala_e_produtividade": ["recomendação objetiva de escala"],
    "entregas_e_logistica": ["recomendação objetiva de entregas/bairros"],
    "estoque_e_compras": ["recomendação sobre insumos em falta e compras recorrentes"]
  }
}

DADOS REAIS CONSOLIDADOS DO PERÍODO (${metricas.periodo_label}: ${metricas.data_inicio} a ${metricas.data_fim}):
${JSON.stringify(metricas)}`;

  const aiRes = await chamarGeminiJson({ prompt, temperature: 0.35, timeoutMs: 24000 });
  if (aiRes.success && aiRes.data && aiRes.data.saude_geral) {
    return {
      analise: {
        gerado_por_ia: true,
        ...aiRes.data
      },
      modelo_utilizado: aiRes.modelo_utilizado || ''
    };
  }

  return {
    analise: gerarAnaliseFallback(metricas),
    modelo_utilizado: 'analise-local-estruturada'
  };
}

const ESPECIALISTAS_CONFIG = {
  financeiro: {
    id: 'financeiro',
    nome: 'Helena',
    cargo: 'Diretora Financeira (CFO)',
    foco: 'fluxo de caixa, margem real, boletos atrasados ou vencendo em 7 dias, custos de entregadores, folha de diárias da equipe e cortes práticos de desperdício'
  },
  marketing: {
    id: 'marketing',
    nome: 'Rafael',
    cargo: 'Estrategista de Marketing & Vendas (CMO)',
    foco: 'mix de canais (reduzir comissão de iFood/99Food migrando para CardápioWeb), dias e horários fracos, aumento de ticket médio, top itens/bairros e criação de textos prontos para WhatsApp e Instagram'
  },
  operacao: {
    id: 'operacao',
    nome: 'Bruno',
    cargo: 'Chefe de Operação & Escala (COO)',
    foco: 'escala semanal em 2 turnos (Manhã e Noite), média de pessoas por turno, custo previsto de diárias (R$ 70/turno e sócios a R$ 0), tempo médio de entrega e reposição de estoque em falta'
  },
  geral: {
    id: 'geral',
    nome: 'Diretoria Integrada',
    cargo: 'Mesa Executiva Ao Ponto',
    foco: 'visão consolidada de lucro, financeiro, marketing e operação para decidir a melhor jogada prática da semana'
  }
};

function limparHistoricoChat(historico) {
  if (!Array.isArray(historico)) return [];
  return historico
    .slice(-6)
    .map(m => ({
      role: m && m.role === 'user' ? 'Sócio' : 'Especialista',
      text: String((m && m.text) || '').trim().slice(0, 600)
    }))
    .filter(m => m.text.length > 0);
}

/**
 * Responde pergunta livre ou conversa em múltiplos turnos com o especialista do Escritório Virtual.
 */
async function responderPerguntaEstrategica(metricas, pergunta, { especialista = 'geral', historico = [] } = {}) {
  const cleanPergunta = String(pergunta || '').trim();
  const cleanEsp = ESPECIALISTAS_CONFIG[especialista] ? especialista : 'geral';
  const persona = ESPECIALISTAS_CONFIG[cleanEsp];
  const hist = limparHistoricoChat(historico);

  const histBloco = hist.length
    ? `\nHISTÓRICO RECENTE DA CONVERSA NO ESCRITÓRIO:\n${hist.map(h => `- ${h.role}: ${h.text}`).join('\n')}\n`
    : '';

  const prompt = `Você é ${persona.nome}, ${persona.cargo} da churrascaria e steakhouse Ao Ponto Carnes (Teresópolis/RJ).
Estamos em uma reunião prática no escritório com os donos. Responda diretamente como ${persona.nome}, focando especialmente em: ${persona.foco}.
Baseie-se EXCLUSIVAMENTE nos dados reais fornecidos abaixo. Seja direto, prático, humano, natural, focado em resultado e NÃO use emojis.

Retorne APENAS JSON válido neste formato exato:
{
  "fala_curta_balao": "Frase bem curta (máx 75 caracteres) resumindo sua conclusão para aparecer no balão do personagem.",
  "resposta_direta": "Resposta clara, direta e conversacional como um especialista na frente do sócio, citando valores reais em R$ e % (1 a 3 parágrafos curtos).",
  "numeros_base": ["dado real 1 citado", "dado real 2 citado"],
  "proximos_passos": ["ação prática 1", "ação prática 2"],
  "texto_pronto": "Opcional: mensagem pronta para o dono copiar e enviar no WhatsApp/Instagram ou aviso de equipe se fizer sentido para a pergunta, senão string vazia"
}
${histBloco}
PERGUNTA ATUAL DO SÓCIO:
"${cleanPergunta}"

DADOS REAIS DO NEGÓCIO (${metricas.periodo_label}):
${JSON.stringify(metricas)}`;

  const aiRes = await chamarGeminiJson({ prompt, temperature: 0.35, timeoutMs: 22000 });
  if (aiRes.success && aiRes.data && aiRes.data.resposta_direta) {
    return {
      fala_curta_balao: String(aiRes.data.fala_curta_balao || '').trim().slice(0, 90),
      resposta_direta: String(aiRes.data.resposta_direta || '').trim(),
      numeros_base: Array.isArray(aiRes.data.numeros_base) ? aiRes.data.numeros_base : [],
      proximos_passos: Array.isArray(aiRes.data.proximos_passos) ? aiRes.data.proximos_passos : [],
      texto_pronto: String(aiRes.data.texto_pronto || '').trim(),
      modelo_utilizado: aiRes.modelo_utilizado || ''
    };
  }

  // Fallback estruturado por especialista com dados reais
  const v = metricas.vendas || {};
  const f = metricas.financeiro || {};
  const luc = metricas.lucratividade || {};
  const eq = metricas.equipe || {};
  const comp = metricas.compras || {};
  const escSem = eq.escala_semana_atual || {};

  if (cleanEsp === 'financeiro') {
    return {
      fala_curta_balao: f.atrasado_qtd > 0
        ? `${f.atrasado_qtd} conta(s) atrasada(s): ${formatBrl(f.atrasado_total)}`
        : `Resultado est.: ${formatBrl(luc.resultado_operacional_estimado)}`,
      resposta_direta: `Olhando o caixa de ${metricas.periodo_label}: o faturamento mapeado está em ${formatBrl(v.faturamento_bruto)} contra ${formatBrl(luc.custo_total_mapeado)} em custos mapeados (boletos ${formatBrl(luc.custo_boletos_fornecedores)}, motoboys ${formatBrl(luc.custo_entregas_motoboys)} e diárias ${formatBrl(luc.custo_equipe_diarias)}). Temos ${formatBrl(f.atrasado_total)} em contas vencidas e ${formatBrl(f.vencendo_7d_total)} vencendo nos próximos 7 dias.`,
      numeros_base: [
        `Resultado operacional est.: ${formatBrl(luc.resultado_operacional_estimado)}`,
        `Boletos em atraso: ${formatBrl(f.atrasado_total)} (${f.atrasado_qtd || 0})`,
        `Vencendo em 7 dias: ${formatBrl(f.vencendo_7d_total)}`,
        `A pagar à equipe (diárias pendentes): ${formatBrl(eq.a_pagar_geral_equipe)}`
      ],
      proximos_passos: [
        'Quitar ou renegociar títulos vencidos primeiro para estancar multa e juros.',
        'Garantir reserva de caixa para a folha da semana atual (' + formatBrl(escSem.custo_previsto_semana || 0) + ').'
      ],
      texto_pronto: ''
    };
  }

  if (cleanEsp === 'marketing') {
    const diasOrd = [...(v.por_dia_semana || [])].sort((a, b) => a.pedidos - b.pedidos);
    const diaFraco = diasOrd[0] || { dia: 'Terça', pedidos: 0 };
    return {
      fala_curta_balao: `Comissão apps: ${formatBrl(v.comissao_marketplaces_estimada)}. Foco: ${diaFraco.dia}!`,
      resposta_direta: `Em ${metricas.periodo_label}, registramos ${v.total_pedidos} pedidos com ticket médio de ${formatBrl(v.ticket_medio)}. A comissão estimada para iFood/99Food soma cerca de ${formatBrl(v.comissao_marketplaces_estimada)}. Nosso melhor caminho de lucro rápido agora é puxar giro em ${diaFraco.dia} (${diaFraco.pedidos} pedidos) e converter quem compra nos apps para o canal próprio.`,
      numeros_base: [
        `Ticket médio: ${formatBrl(v.ticket_medio)}`,
        `Comissão estimada iFood/99: ${formatBrl(v.comissao_marketplaces_estimada)}`,
        `Dia com menor movimento: ${diaFraco.dia} (${diaFraco.pedidos} pedidos)`
      ],
      proximos_passos: [
        `Disparar campanha de giro para ${diaFraco.dia} às 17h45 na lista VIP.`,
        'Enviar cupom/QR Code na sacola incentivando o próximo pedido direto no CardápioWeb.'
      ],
      texto_pronto: `Hoje tem Ao Ponto quentinho na sua mesa! Pedindo direto pelo nosso cardápio digital você tem condição especial nos combos de hoje e atendimento prioritário da cozinha. Peça agora e aproveite!`
    };
  }

  if (cleanEsp === 'operacao') {
    return {
      fala_curta_balao: `Semana: ${escSem.total_alocacoes || 0} turnos | Média ${escSem.media_por_turno || 0}/turno`,
      resposta_direta: `Na escala desta semana (${escSem.data_inicio || ''} a ${escSem.data_fim || ''}), temos ${escSem.total_alocacoes || 0} alocações distribuídas nos turnos Manhã e Noite (média de ${escSem.media_por_turno || 0} pessoas/turno), com custo semanal previsto de ${formatBrl(escSem.custo_previsto_semana || 0)} entre os ${escSem.turnos_pagos || 0} turnos remunerados e ${escSem.pendentes_qtd || 0} presenças ainda aguardando confirmação. Nas compras, há ${comp.itens_em_falta_qtd || 0} item(ns) marcado(s) em falta.`,
      numeros_base: [
        `Escala semana atual: ${formatBrl(escSem.custo_previsto_semana || 0)} (${escSem.turnos_pagos || 0} turnos pagos)`,
        `Média na semana: ${escSem.media_por_turno || 0} pessoas/turno`,
        `Insumos em falta: ${comp.itens_em_falta_qtd || 0}`,
        `Tempo médio de entrega: ${v.tempo_medio_entrega_min !== null ? v.tempo_medio_entrega_min + ' min' : 'N/D'}`
      ],
      proximos_passos: [
        'Confirmar as presenças na aba Escala ao final de cada turno para manter o /funcionario atualizado.',
        comp.itens_em_falta_qtd > 0 ? `Priorizar reposição de: ${comp.itens_em_falta.slice(0, 4).join(', ')}.` : 'Manter conferência diária da lista de compras antes da abertura.'
      ],
      texto_pronto: ''
    };
  }

  return {
    fala_curta_balao: `Faturamento ${formatBrl(v.faturamento_bruto)} | Escala sem.: ${formatBrl(escSem.custo_previsto_semana || 0)}`,
    resposta_direta: `Consolidando ${metricas.periodo_label}: faturamento mapeado de ${formatBrl(v.faturamento_bruto)} (${v.total_pedidos} pedidos, ticket médio ${formatBrl(v.ticket_medio)}), resultado operacional estimado em ${formatBrl(luc.resultado_operacional_estimado)}, boletos em atraso em ${formatBrl(f.atrasado_total)} e escala semanal prevista em ${formatBrl(escSem.custo_previsto_semana || 0)}. A prioridade número um é proteger margem migrando pedidos para o canal próprio e manter presenças e compras sempre em dia.`,
    numeros_base: [
      `Faturamento mapeado: ${formatBrl(v.faturamento_bruto)} (${v.total_pedidos} pedidos)`,
      `Resultado operacional est.: ${formatBrl(luc.resultado_operacional_estimado)}`,
      `Comissão estimada iFood/99: ${formatBrl(v.comissao_marketplaces_estimada)}`,
      `Escala semana atual: ${formatBrl(escSem.custo_previsto_semana || 0)}`
    ],
    proximos_passos: [
      'Direcionar clientes recorrentes de aplicativos para o CardápioWeb com incentivo em sacola.',
      'Conferir semanalmente o custo de diárias na Escala vs faturamento por dia da semana.',
      'Revisar boletos próximos do vencimento no módulo Financeiro.'
    ],
    texto_pronto: ''
  };
}

module.exports = {
  coletarMetricasNegocio,
  gerarAnaliseEstrategica,
  responderPerguntaEstrategica
};
