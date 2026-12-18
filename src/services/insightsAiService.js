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

const ultimoDiagnosticoIa = {
  ultimo_sucesso_em: null,
  ultimo_modelo_ok: '',
  ultimo_erro: '',
  modelos_descobertos: [],
  descoberta_em: 0
};

function montarListaModelos() {
  const principalRaw = String(config.GEMINI_MODEL || 'gemini-3.5-flash-lite').trim();
  const fallbacksRaw = String(config.GEMINI_FALLBACK_MODELS || 'gemini-3.5-flash-lite,gemini-3.5-flash,gemini-3.6-flash,gemini-3.8-flash')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);

  const isDeprecatedOrLegacyFirst = (m) => /^(gemini-2\.[05]|gemini-3\.[68]-flash)/i.test(String(m || '').trim());
  const basePrioritaria = ['gemini-3.5-flash-lite', 'gemini-3.5-flash'];
  const candidatos = isDeprecatedOrLegacyFirst(principalRaw)
    ? [...basePrioritaria, ...fallbacksRaw, principalRaw, 'gemini-3.6-flash', 'gemini-3.8-flash']
    : [principalRaw, ...basePrioritaria, ...fallbacksRaw, 'gemini-3.6-flash', 'gemini-3.8-flash'];

  const vistos = new Set();
  const lista = [];
  for (const m of candidatos) {
    if (m && !/^gemini-2\.[05]/i.test(m) && !vistos.has(m)) {
      vistos.add(m);
      lista.push(m);
    }
  }
  return lista.length ? lista : ['gemini-3.5-flash-lite', 'gemini-3.5-flash'];
}

async function descobrirModelosDisponiveis(apiKey) {
  const now = Date.now();
  if (ultimoDiagnosticoIa.modelos_descobertos.length > 0 && (now - ultimoDiagnosticoIa.descoberta_em) < 6 * 60 * 60 * 1000) {
    return ultimoDiagnosticoIa.modelos_descobertos;
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 6000);
  try {
    const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models', {
      headers: { 'x-goog-api-key': apiKey },
      signal: ctrl.signal
    });
    const j = await res.json().catch(() => ({}));
    clearTimeout(timer);
    if (res.ok && Array.isArray(j.models)) {
      const flash = j.models
        .filter(m => Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent'))
        .map(m => String(m.name || '').replace(/^models\//, '').trim())
        .filter(n => /^gemini-.*flash/i.test(n) && !/image|tts|audio|live|thinking/i.test(n))
        .sort((a, b) => {
          const score = (x) => (/lite/i.test(x) ? 2 : 1) + (x.includes('3.') ? 10 : 0);
          return score(b) - score(a);
        });
      ultimoDiagnosticoIa.modelos_descobertos = flash.slice(0, 10);
      ultimoDiagnosticoIa.descoberta_em = now;
      return ultimoDiagnosticoIa.modelos_descobertos;
    }
  } catch (_) {
    clearTimeout(timer);
  }
  return [];
}

function obterDiagnosticoIa() {
  return {
    chave_configurada: Boolean(String(config.GEMINI_API_KEY || '').trim()),
    modelos_ativos: montarListaModelos(),
    modelos_descobertos: ultimoDiagnosticoIa.modelos_descobertos || [],
    ultimo_modelo_ok: ultimoDiagnosticoIa.ultimo_modelo_ok || '',
    ultimo_sucesso_em: ultimoDiagnosticoIa.ultimo_sucesso_em || null,
    ultimo_erro: ultimoDiagnosticoIa.ultimo_erro || ''
  };
}

function extrairTextoRespostaGemini(bodyJson) {
  const parts = bodyJson?.candidates?.[0]?.content?.parts || [];
  return parts
    .filter(p => p && !p.thought && typeof p.text === 'string')
    .map(p => p.text)
    .join('\n')
    .trim();
}

function parseJsonRespostaGemini(text) {
  const cleaned = String(text || '')
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();
  try {
    return JSON.parse(cleaned);
  } catch (err) {
    const firstBrace = cleaned.indexOf('{');
    const lastBrace = cleaned.lastIndexOf('}');
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      return JSON.parse(cleaned.slice(firstBrace, lastBrace + 1));
    }
    throw err;
  }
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
    escalaSemanaAtualRows,
    avisosCozinhaRows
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
    safeQuery(db, `SELECT id, nome, funcao, valor_diaria, dias_disponiveis, ativo FROM funcionarios WHERE ativo = 1`),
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
      SELECT e.data, e.turno, e.status, e.observacao,
             e.confirmacao_funcionario, e.confirmacao_funcionario_obs,
             f.nome as funcionario_nome, f.valor_diaria
      FROM funcionarios_escala e
      JOIN funcionarios f ON e.funcionario_id = f.id
      WHERE f.ativo = 1 AND e.data BETWEEN ? AND ?
    `, [inicioSemanaAtual, fimSemanaAtual]),
    safeQuery(db, `
      SELECT id, funcionario_nome, tipo, item_nome, urgencia, mensagem, status, criado_em
      FROM cozinha_avisos
      WHERE status != 'resolvido'
      ORDER BY id DESC
      LIMIT 10
    `)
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
  let semFuncConfirmados = 0;
  let semFuncRecusados = 0;
  let semFuncAguardando = 0;
  const recusasDetalhes = [];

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

    const confFunc = row.confirmacao_funcionario || 'pendente';
    if (confFunc === 'confirmado') {
      semFuncConfirmados += 1;
    } else if (confFunc === 'recusado') {
      semFuncRecusados += 1;
      if (recusasDetalhes.length < 10) {
        recusasDetalhes.push({
          funcionario_nome: row.funcionario_nome,
          data: row.data,
          turno: row.turno,
          motivo: row.confirmacao_funcionario_obs || 'Sem motivo informado'
        });
      }
    } else if (row.status === 'escalado') {
      semFuncAguardando += 1;
    }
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
      avisos_cozinha_abertos: {
        total: (avisosCozinhaRows || []).length,
        itens: (avisosCozinhaRows || []).map(a => ({
          id: Number(a.id),
          funcionario_nome: a.funcionario_nome || '',
          tipo: a.tipo || 'falta_insumo',
          item_nome: a.item_nome || '',
          urgencia: a.urgencia || 'normal',
          mensagem: a.mensagem || '',
          criado_em: a.criado_em || null
        }))
      },
      top_insumos_recorrentes: (insumosTopRows || []).map(i => ({
        nome: i.nome,
        categoria: i.categoria,
        vezes_comprado: Number(i.vezes_comprado || 0),
        ultimo_preco: i.ultimo_preco !== null ? round2(i.ultimo_preco) : null
      }))
    },
    equipe: {
      funcionarios_ativos: (funcionariosRows || []).length,
      equipe_nomes: (funcionariosRows || []).map(f => {
        let disp = ['seg', 'ter', 'qua', 'qui', 'sex', 'sab', 'dom'];
        try {
          const parsed = JSON.parse(f.dias_disponiveis || '[]');
          if (Array.isArray(parsed) && parsed.length) disp = parsed;
        } catch (_) {}
        return {
          id: Number(f.id),
          nome: f.nome,
          funcao: f.funcao || 'Equipe',
          valor_diaria: round2(f.valor_diaria),
          dias_disponiveis: disp
        };
      }),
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
        func_confirmados: semFuncConfirmados,
        func_recusados: semFuncRecusados,
        func_aguardando: semFuncAguardando,
        recusas_detalhes: recusasDetalhes,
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
async function chamarGeminiJson({ prompt, temperature = 0.35, timeoutMs = 16000, thinkingBudget = 0 }) {
  const apiKey = String(config.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    ultimoDiagnosticoIa.ultimo_erro = 'Chave GEMINI_API_KEY ausente no ambiente';
    return { success: false, ai_not_configured: true, erro_detalhe: 'GEMINI_API_KEY não configurada no servidor', tentativas: [] };
  }

  const modelos = [...montarListaModelos()];
  const tentados = new Set();
  const tentativas = [];
  let authBlocked = false;
  let descobriu = false;

  for (let i = 0; i < modelos.length; i++) {
    const model = modelos[i];
    if (!model || tentados.has(model)) continue;
    tentados.add(model);

    const generationConfig = {
      temperature,
      responseMimeType: 'application/json'
    };
    if (/^gemini-2\.5-/i.test(model) && thinkingBudget !== null && thinkingBudget !== undefined) {
      generationConfig.thinkingConfig = { thinkingBudget: Number(thinkingBudget) };
    }

    const payload = JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: String(prompt) }] }],
      generationConfig
    });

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
        const rawText = extrairTextoRespostaGemini(bodyJson);
        if (rawText) {
          try {
            const parsed = parseJsonRespostaGemini(rawText);
            ultimoDiagnosticoIa.ultimo_sucesso_em = new Date().toISOString();
            ultimoDiagnosticoIa.ultimo_modelo_ok = model;
            ultimoDiagnosticoIa.ultimo_erro = '';
            return { success: true, data: parsed, modelo_utilizado: model, tentativas };
          } catch (parseErr) {
            const msgParse = `JSON inválido (${parseErr.message})`;
            tentativas.push({ model, status: res.status, erro: msgParse });
            console.warn(`[InsightsAI] ${model} retornou JSON inválido:`, msgParse);
          }
        } else {
          tentativas.push({ model, status: res.status, erro: 'Resposta vazia' });
          console.warn(`[InsightsAI] ${model} retornou resposta vazia`);
        }
      } else {
        const apiMsg = String(bodyJson?.error?.message || `HTTP ${res.status}`).slice(0, 180);
        tentativas.push({ model, status: res.status, erro: apiMsg });
        console.warn(`[InsightsAI] ${model} falhou (HTTP ${res.status}): ${apiMsg}`);
        if (res.status === 401 || res.status === 403) {
          authBlocked = true;
          break;
        }
      }
    } catch (err) {
      clearTimeout(timer);
      const errTxt = err && err.name === 'AbortError' ? `Timeout (${timeoutMs}ms)` : String((err && err.message) || 'Erro de rede').slice(0, 150);
      tentativas.push({ model, status: 0, erro: errTxt });
      console.warn(`[InsightsAI] ${model} exceção:`, errTxt);
    }

    if (i === modelos.length - 1 && !authBlocked && !descobriu) {
      descobriu = true;
      const novos = await descobrirModelosDisponiveis(apiKey);
      let extrasAdded = 0;
      for (const nm of novos) {
        if (!tentados.has(nm) && !modelos.includes(nm) && extrasAdded < 3) {
          modelos.push(nm);
          extrasAdded += 1;
        }
      }
    }
  }

  const erroResumo = tentativas.map(t => `${t.model}: ${t.erro}`).join(' | ') || 'Falha desconhecida ao consultar modelo';
  ultimoDiagnosticoIa.ultimo_erro = erroResumo.slice(0, 320);
  return { success: false, erro_detalhe: erroResumo, tentativas };
}

/**
 * Executa chamada ao Gemini REST API com Google Search Grounding em tempo real.
 * Nota: a API v1beta rejeita responseMimeType='application/json' junto com tools=[{ google_search: {} }].
 */
async function chamarGeminiPesquisaWeb({ prompt, temperature = 0.25, timeoutMs = 20000 }) {
  const apiKey = String(config.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    return { success: false, ai_not_configured: true, fontes: [], consultas: [], pesquisa_web_ativa: false, tentativas: [] };
  }

  const modelos = [...montarListaModelos()];
  const tentados = new Set();
  const tentativas = [];
  let authBlocked = false;
  let descobriu = false;

  for (let i = 0; i < modelos.length; i++) {
    const model = modelos[i];
    if (!model || tentados.has(model)) continue;
    tentados.add(model);

    const generationConfig = { temperature };
    if (/^gemini-2\.5-/i.test(model)) {
      generationConfig.thinkingConfig = { thinkingBudget: 0 };
    }

    const payload = JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: String(prompt) }] }],
      tools: [{ google_search: {} }],
      generationConfig
    });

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
        const candidate = bodyJson?.candidates?.[0] || {};
        const rawText = extrairTextoRespostaGemini(bodyJson);
        const gm = candidate?.groundingMetadata || {};
        const consultas = Array.isArray(gm.webSearchQueries)
          ? gm.webSearchQueries.map(q => String(q || '').trim()).filter(Boolean).slice(0, 8)
          : [];
        const chunks = Array.isArray(gm.groundingChunks) ? gm.groundingChunks : [];
        const fontesMap = new Map();
        for (const ch of chunks) {
          const url = String(ch?.web?.uri || '').trim();
          const titulo = String(ch?.web?.title || '').trim();
          if (/^https?:\/\//i.test(url) && !fontesMap.has(url)) {
            fontesMap.set(url, { titulo: titulo || url, url });
          }
        }
        const fontes = Array.from(fontesMap.values()).slice(0, 10);
        if (rawText) {
          let parsed = null;
          try {
            parsed = parseJsonRespostaGemini(rawText);
          } catch (_) {
            parsed = null;
          }
          if (parsed && typeof parsed === 'object') {
            ultimoDiagnosticoIa.ultimo_sucesso_em = new Date().toISOString();
            ultimoDiagnosticoIa.ultimo_modelo_ok = model;
            return {
              success: true,
              data: parsed,
              fontes,
              consultas,
              pesquisa_web_ativa: fontes.length > 0 || consultas.length > 0,
              modelo_utilizado: model,
              tentativas
            };
          }
        }
        tentativas.push({ model, status: res.status, erro: 'JSON ausente/inválido na pesquisa' });
      } else {
        const apiMsg = String(bodyJson?.error?.message || `HTTP ${res.status}`).slice(0, 160);
        tentativas.push({ model, status: res.status, erro: apiMsg });
        console.warn(`[InsightsSearch] ${model} falhou (HTTP ${res.status}): ${apiMsg}`);

        if (res.status === 401 || res.status === 403) {
          authBlocked = true;
          break;
        }
      }
    } catch (err) {
      clearTimeout(timer);
      const errTxt = err && err.name === 'AbortError' ? `Timeout (${timeoutMs}ms)` : String((err && err.message) || 'Erro de rede').slice(0, 140);
      tentativas.push({ model, status: 0, erro: errTxt });
      console.warn(`[InsightsSearch] ${model} exceção:`, errTxt);
    }

    if (i === modelos.length - 1 && !authBlocked && !descobriu) {
      descobriu = true;
      const novos = await descobrirModelosDisponiveis(apiKey);
      let extrasAdded = 0;
      for (const nm of novos) {
        if (!tentados.has(nm) && !modelos.includes(nm) && extrasAdded < 3) {
          modelos.push(nm);
          extrasAdded += 1;
        }
      }
    }
  }

  return { success: false, fontes: [], consultas: [], pesquisa_web_ativa: false, tentativas };
}

function formatarPesquisaMercadoRow(row, reaproveitada = false) {
  if (!row) return null;
  let descobertas = [];
  let oportunidades = [];
  let fontes = [];
  let consultas = [];
  try { descobertas = JSON.parse(row.descobertas_json || '[]'); } catch (_) {}
  try { oportunidades = JSON.parse(row.oportunidades_json || '[]'); } catch (_) {}
  try { fontes = JSON.parse(row.fontes_json || '[]'); } catch (_) {}
  try { consultas = JSON.parse(row.consultas_json || '[]'); } catch (_) {}
  return {
    id: Number(row.id),
    contexto: row.contexto || 'marketing',
    resumo: row.resumo || '',
    descobertas: Array.isArray(descobertas) ? descobertas : [],
    oportunidades_campanha: Array.isArray(oportunidades) ? oportunidades : [],
    fontes: Array.isArray(fontes) ? fontes : [],
    consultas: Array.isArray(consultas) ? consultas : [],
    pesquisa_web_ativa: Boolean(Number(row.pesquisa_web_ativa || 0)),
    modelo_utilizado: row.modelo_utilizado || '',
    reaproveitada: Boolean(reaproveitada),
    criado_em: row.criado_em || null
  };
}

/**
 * Executa (ou reaproveita nas últimas 12h) pesquisa de mercado em tempo real para o Rafael.
 */
async function executarPesquisaMercadoRafael(db, metricas, { foco = 'dia_fraco', observacao = '', forcar = false } = {}) {
  if (!forcar && db) {
    const ultima = await safeQueryOne(
      db,
      `SELECT * FROM insights_pesquisas_mercado
       WHERE contexto = 'marketing'
       ORDER BY id DESC
       LIMIT 1`
    );
    if (ultima && Number(ultima.pesquisa_web_ativa || 0) === 1 && ultima.criado_em) {
      const tsStr = String(ultima.criado_em).trim().replace(' ', 'T');
      const createdMs = Date.parse(/Z|[+-]\d{2}:\d{2}$/.test(tsStr) ? tsStr : `${tsStr}Z`);
      if (Number.isFinite(createdMs) && (Date.now() - createdMs) < 12 * 60 * 60 * 1000) {
        return formatarPesquisaMercadoRow(ultima, true);
      }
    }
  }

  const hoje = hojeBrasilia();
  const v = (metricas && metricas.vendas) || {};
  const diasOrdenados = [...(v.por_dia_semana || [])].filter(d => Number(d.pedidos || 0) > 0).sort((a, b) => a.pedidos - b.pedidos);
  const diaFraco = diasOrdenados[0] ? `${diasOrdenados[0].dia} (${diasOrdenados[0].pedidos} pedidos)` : 'sem histórico suficiente';

  const resumoInterno = {
    total_pedidos: v.total_pedidos || 0,
    ticket_medio: v.ticket_medio || 0,
    comissao_marketplaces_estimada: v.comissao_marketplaces_estimada || 0,
    por_canal: v.por_canal || [],
    por_dia_semana: v.por_dia_semana || [],
    faixas_horarias: v.faixas_horarias || {},
    top_itens: (v.top_itens || []).slice(0, 6),
    top_bairros: (v.top_bairros || []).slice(0, 6)
  };

  const prompt = `Você é o Núcleo de Inteligência de Mercado & Tráfego Pago da churrascaria e delivery "Ao Ponto Carnes" (Teresópolis/RJ), hoje é ${hoje}.
Use o Google Search para pesquisar em tempo real os 3 pontos abaixo antes de responder, cruzando com os DADOS INTERNOS REAIS da operação:

1. Sazonalidade desta semana em Teresópolis/RJ (clima atual, eventos/feriados na Região Serrana e momento do mês como pagamento/quinzena).
2. Panorama atual de concorrência local de churrascarias, carnes assadas e delivery de comida em Teresópolis/RJ (faixas de preço, formatos de combo e promoções praticadas).
3. Táticas e referências recentes de Tráfego Pago (Meta Ads, Google Ads e iFood Ads) com melhor conversão para delivery local no RJ.

REGRAS ESTRITAS:
- NUNCA invente URLs, preços de concorrentes ou estatísticas que não tenham aparecido na busca ou nos DADOS INTERNOS abaixo.
- Se não encontrar um preço exato ou dado específico na busca, diga claramente o que não foi confirmado na pesquisa web em vez de chutar.
- Não use emojis.
- Retorne APENAS JSON válido no formato abaixo (sem texto antes ou depois):
{
  "resumo": "Síntese prática em 2 a 3 frases ligando o cenário externo de Teresópolis ao momento real do Ao Ponto.",
  "descobertas": [
    "Descoberta factual 1 (sazonalidade/clima/calendário Teresópolis ou comportamento de compra)",
    "Descoberta factual 2 (concorrência/mercado local de churrasco e delivery)",
    "Descoberta factual 3 (tática/benchmark de mídia paga aplicável)"
  ],
  "oportunidades_campanha": [
    "Oportunidade prática 1 para campanha (${foco}) levando direto aos dados reais",
    "Oportunidade prática 2"
  ]
}

OBSERVAÇÃO DO SÓCIO: "${String(observacao || 'Nenhuma')}"
DADOS INTERNOS REAIS DO AO PONTO (${metricas?.periodo_label || '30 dias'}):
${JSON.stringify(resumoInterno)}`;

  const webRes = await chamarGeminiPesquisaWeb({ prompt, temperature: 0.25, timeoutMs: 28000 });

  let resumo = '';
  let descobertas = [];
  let oportunidades = [];
  let fontes = [];
  let consultas = [];
  let pesquisaWebAtiva = 0;
  let modeloUtilizado = 'dados-internos-locais';

  if (webRes.success && webRes.data && webRes.data.resumo) {
    resumo = String(webRes.data.resumo || '').trim();
    descobertas = Array.isArray(webRes.data.descobertas)
      ? webRes.data.descobertas.map(x => String(x || '').trim()).filter(Boolean).slice(0, 6)
      : [];
    oportunidades = Array.isArray(webRes.data.oportunidades_campanha)
      ? webRes.data.oportunidades_campanha.map(x => String(x || '').trim()).filter(Boolean).slice(0, 5)
      : [];
    fontes = Array.isArray(webRes.fontes) ? webRes.fontes : [];
    consultas = Array.isArray(webRes.consultas) ? webRes.consultas : [];
    pesquisaWebAtiva = webRes.pesquisa_web_ativa ? 1 : 0;
    modeloUtilizado = webRes.modelo_utilizado || 'gemini-search';
  } else {
    // Fallback transparente: pesquisa web indisponível no momento — usa somente fatos internos reais
    resumo = `Pesquisa web ao vivo indisponível no momento; leitura baseada estritamente nos dados operacionais reais registrados no sistema (${v.total_pedidos || 0} pedidos mapeados, dia mais fraco: ${diaFraco}, ticket médio: ${Number(v.ticket_medio || 0) > 0 ? formatBrl(v.ticket_medio) : 'sem volume suficiente'}).`;
    descobertas = [
      `Volume mapeado no período: ${v.total_pedidos || 0} pedido(s), comissão estimada de marketplaces em ${formatBrl(v.comissao_marketplaces_estimada || 0)}.`,
      v.top_bairros && v.top_bairros.length
        ? `Bairros com maior giro real nos pedidos: ${v.top_bairros.slice(0, 4).map(b => `${b.bairro} (${b.pedidos})`).join(', ')}.`
        : 'Ainda sem bairros suficientes registrados nos pedidos para ranqueamento geográfico.',
      `Dia mais fraco identificado no histórico: ${diaFraco}.`
    ];
    oportunidades = [
      'Priorizar tráfego pago direto para o CardápioWeb nos horários e dias reais de menor movimento.',
      'Garantir que o cardápio digital e os registros de bairros/itens dos pedidos estejam completos para calibrar as próximas campanhas.'
    ];
  }

  let savedRow = null;
  if (db) {
    try {
      const ins = await db.execute(
        `INSERT INTO insights_pesquisas_mercado
         (contexto, resumo, descobertas_json, oportunidades_json, fontes_json, consultas_json, pesquisa_web_ativa, modelo_utilizado)
         VALUES ('marketing', ?, ?, ?, ?, ?, ?, ?)`,
        [
          resumo,
          JSON.stringify(descobertas),
          JSON.stringify(oportunidades),
          JSON.stringify(fontes),
          JSON.stringify(consultas),
          pesquisaWebAtiva,
          modeloUtilizado
        ]
      );
      savedRow = await safeQueryOne(db, `SELECT * FROM insights_pesquisas_mercado WHERE id = ?`, [Number(ins.lastInsertRowid)]);
    } catch (_) {}
  }

  if (savedRow) return formatarPesquisaMercadoRow(savedRow, false);
  return {
    id: null,
    contexto: 'marketing',
    resumo,
    descobertas,
    oportunidades_campanha: oportunidades,
    fontes,
    consultas,
    pesquisa_web_ativa: Boolean(pesquisaWebAtiva),
    modelo_utilizado: modeloUtilizado,
    reaproveitada: false,
    criado_em: new Date().toISOString()
  };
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
function formatarMemoriaBloco(memoriaNegocio) {
  if (!Array.isArray(memoriaNegocio) || !memoriaNegocio.length) return '';
  const itens = memoriaNegocio
    .slice(0, 30)
    .map(m => `- [${String(m.categoria || 'geral').toUpperCase()}] ${String(m.conteudo || '').trim()}`)
    .filter(s => s.length > 8);
  return itens.length
    ? `\n\nMEMÓRIA OPERACIONAL E REGRAS FIXAS INFORMADAS PELOS SÓCIOS:\n${itens.join('\n')}`
    : '';
}

async function gerarAnaliseEstrategica(metricas, { memoriaNegocio = [] } = {}) {
  const memBloco = formatarMemoriaBloco(memoriaNegocio);
  const prompt = `Você é o Diretor Estratégico e CFO de uma churrascaria/steakhouse com operação forte de delivery ("Ao Ponto Carnes", Teresópolis/RJ).
Analise EXCLUSIVAMENTE os dados reais consolidados abaixo e gere um diagnóstico prático, direto, acionável e focado em LUCRATIVIDADE, MARKETING e GESTÃO EFICIENTE para os sócios.

Regras rigorosas:
1. Nunca invente, estime ou suponha números, custos, pratos, bairros ou tendências que não estejam no JSON abaixo. Se um dado estiver zerado ou ausente (ex.: CMV unitário, aluguel, despesas fora de boletos ou período sem pedidos), informe explicitamente o que está faltando no sistema para completar a conta.
2. Linguagem executiva, clara e prática (sem jargões vagos, sem emojis).
3. Separe claramente em: resumo geral, financeiro (margem, custos, caixa, boletos), marketing (canais pagos vs próprios, tráfego pago, dias/horários fracos reais e ticket médio — sem depender de disparo manual de WhatsApp) e operação/equipe (escala, entregas, estoque/compras).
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
        "texto_pronto_whatsapp_insta": "Resumo objetivo do anúncio ou recomendação tática"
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
${JSON.stringify(metricas)}${memBloco}`;

  const aiRes = await chamarGeminiJson({ prompt, temperature: 0.35, timeoutMs: 22000, thinkingBudget: 512 });
  if (aiRes.success && aiRes.data && aiRes.data.saude_geral) {
    return {
      success: true,
      gerado_por_ia: true,
      analise: {
        gerado_por_ia: true,
        ...aiRes.data
      },
      modelo_utilizado: aiRes.modelo_utilizado || ''
    };
  }

  return {
    success: false,
    gerado_por_ia: false,
    erro_detalhe: aiRes.erro_detalhe || 'Modelo em tempo real indisponível no momento.',
    tentativas: aiRes.tentativas || []
  };
}

const ESPECIALISTAS_CONFIG = {
  financeiro: {
    id: 'financeiro',
    nome: 'Helena',
    cargo: 'Diretora Financeira (CFO)',
    foco: 'fluxo de caixa, margem real, boletos atrasados ou vencendo em 7 dias, custos de entregadores e folha de diárias. Se faltar algum custo externo fora dos boletos (como CMV unitário de carnes, aluguel ou despesas em dinheiro), diga objetivamente o que está faltando e peça esse número ao sócio para refinar a conta, sem inventar valores'
  },
  marketing: {
    id: 'marketing',
    nome: 'Rafael',
    cargo: 'Estrategista de Marketing & Tráfego Pago (CMO)',
    foco: 'campanhas práticas de Tráfego Pago (Meta Ads, Google Ads, iFood Ads) para gerar pedidos com lucro, segmentação em Teresópolis, programação por dia/horário fraco, redução de comissão de apps migrando para CardápioWeb e aumento de ticket médio (não fique sugerindo textinho solto de WhatsApp; entregue plano de anúncio e tráfego pago)'
  },
  operacao: {
    id: 'operacao',
    nome: 'Bruno',
    cargo: 'Chefe de Operação & Escala (COO)',
    foco: 'organizar e elaborar a escala semanal em 2 turnos (Manhã e Noite) respeitando disponibilidade dos funcionários e diárias (R$ 70/turno e sócios R$ 0), acompanhar quem já confirmou ou recusou turno no App /funcionario (recusas_detalhes) e alertar reposição de compras em falta'
  },
  geral: {
    id: 'geral',
    nome: 'Diretoria Integrada',
    cargo: 'Mesa Executiva Ao Ponto',
    foco: 'visão consolidada de lucro, financeiro, tráfego/vendas e operação para decidir a melhor jogada prática do ponto A ao ponto B'
  }
};

function limparHistoricoChat(historico) {
  if (!Array.isArray(historico)) return [];
  return historico
    .slice(-10)
    .map(m => ({
      role: m && m.role === 'user' ? 'Sócio' : 'Especialista',
      text: String((m && (m.text || m.mensagem)) || '').trim().slice(0, 700)
    }))
    .filter(m => m.text.length > 0);
}

/**
 * Responde pergunta livre ou conversa em múltiplos turnos com o especialista do Escritório Virtual.
 */
async function responderPerguntaEstrategica(metricas, pergunta, { especialista = 'geral', historico = [], pesquisaMercado = null, memoriaNegocio = [] } = {}) {
  const cleanPergunta = String(pergunta || '').trim();
  const cleanEsp = ESPECIALISTAS_CONFIG[especialista] ? especialista : 'geral';
  const persona = ESPECIALISTAS_CONFIG[cleanEsp];
  const hist = limparHistoricoChat(historico);
  const memBloco = formatarMemoriaBloco(memoriaNegocio);

  const histBloco = hist.length
    ? `\nHISTÓRICO CONTÍNUO DA CONVERSA NO ESCRITÓRIO (mantenha consistência com o que já foi tratado):\n${hist.map(h => `- ${h.role}: ${h.text}`).join('\n')}\n`
    : '';

  const prompt = `Você é ${persona.nome}, ${persona.cargo} da churrascaria e steakhouse Ao Ponto Carnes (Teresópolis/RJ).
Estamos em uma reunião prática no escritório com os donos. Responda diretamente e de forma específica à PERGUNTA ATUAL DO SÓCIO como ${persona.nome}, focando especialmente em: ${persona.foco}.
Baseie-se EXCLUSIVAMENTE nos dados reais, na memória fixa e no histórico abaixo. NÃO dê respostas genéricas repetitivas — vá direto ao ponto da pergunta atual. Não use emojis.
NUNCA invente números, custos, pratos, bairros ou estatísticas fora do JSON abaixo. Se um dado estiver zerado ou não existir no sistema, diga claramente ao sócio o que falta registrar ou informar.

Retorne APENAS JSON válido neste formato exato:
{
  "fala_curta_balao": "Frase bem curta (máx 75 caracteres) resumindo sua conclusão para aparecer no balão do personagem.",
  "resposta_direta": "Resposta clara, direta, consciente do histórico e específica para a pergunta do sócio, citando valores reais em R$ e % (1 a 3 parágrafos curtos).",
  "numeros_base": ["dado real 1 citado", "dado real 2 citado"],
  "proximos_passos": ["ação prática 1", "ação prática 2"],
  "texto_pronto": "Opcional: somente se o sócio pedir um aviso/briefing pronto (ex: comunicado interno de escala ou resumo de campanha); para Rafael, NÃO entregue textinho solto de WhatsApp — priorize estrutura de tráfego pago; caso contrário, retorne string vazia"
}
${histBloco}${memBloco}
PERGUNTA ATUAL DO SÓCIO:
"${cleanPergunta}"

DADOS REAIS DO NEGÓCIO (${metricas.periodo_label}):
${JSON.stringify(metricas)}${cleanEsp === 'marketing' && pesquisaMercado ? `\n\nPESQUISA DE MERCADO RECENTE (MODO WEB: ${pesquisaMercado.pesquisa_web_ativa ? 'ATIVA' : 'DADOS INTERNOS'}):\n${JSON.stringify({ resumo: pesquisaMercado.resumo, descobertas: pesquisaMercado.descobertas, oportunidades_campanha: pesquisaMercado.oportunidades_campanha, consultas: pesquisaMercado.consultas })}` : ''}`;

  const aiRes = await chamarGeminiJson({ prompt, temperature: 0.35, timeoutMs: 16000, thinkingBudget: 0 });
  if (aiRes.success && aiRes.data && aiRes.data.resposta_direta) {
    return {
      gerado_por_ia: true,
      fala_curta_balao: String(aiRes.data.fala_curta_balao || '').trim().slice(0, 90),
      resposta_direta: String(aiRes.data.resposta_direta || '').trim(),
      numeros_base: Array.isArray(aiRes.data.numeros_base) ? aiRes.data.numeros_base : [],
      proximos_passos: Array.isArray(aiRes.data.proximos_passos) ? aiRes.data.proximos_passos : [],
      texto_pronto: String(aiRes.data.texto_pronto || '').trim(),
      modelo_utilizado: aiRes.modelo_utilizado || ''
    };
  }

  // Transparência honesta: nunca simular resposta genérica como se fosse raciocínio ao vivo
  const v = metricas.vendas || {};
  const f = metricas.financeiro || {};
  const luc = metricas.lucratividade || {};
  const eq = metricas.equipe || {};
  const escSem = eq.escala_semana_atual || {};
  const motivoCurto = aiRes.ai_not_configured
    ? 'chave da API não configurada no servidor'
    : 'serviço de raciocínio temporariamente ocupado ou fora do ar';

  return {
    gerado_por_ia: false,
    erro_ia: aiRes.erro_detalhe || motivoCurto,
    fala_curta_balao: 'Conexão em tempo real indisponível agora',
    resposta_direta: `Não foi possível concluir o raciocínio em tempo real com ${persona.nome} agora (${motivoCurto}). Tente enviar novamente em alguns segundos.`,
    numeros_base: [
      `Faturamento (${metricas.periodo_label}): ${formatBrl(v.faturamento_bruto)} (${v.total_pedidos || 0} pedidos)`,
      `Resultado est.: ${formatBrl(luc.resultado_operacional_estimado)} • Boletos atrasados: ${formatBrl(f.atrasado_total)}`,
      `Escala semana atual: ${formatBrl(escSem.custo_previsto_semana || 0)}`
    ],
    proximos_passos: [],
    texto_pronto: '',
    modelo_utilizado: ''
  };
}

// ═════════════════════════════════════════════════════════════════════════════
// SUBAGENTE DE TRÁFEGO PAGO (DELEGADO PELO RAFAEL)
// ═════════════════════════════════════════════════════════════════════════════

function gerarCampanhaTrafegoFallback(metricas, { foco, orcamento_diario, plataforma, duracao_dias, observacao, pesquisaMercado = null }) {
  const v = metricas.vendas || {};
  const orcDia = Math.max(15, Number(orcamento_diario || 35));
  const dias = Math.max(3, Math.min(30, Number(duracao_dias || 7)));
  const invTotal = round2(orcDia * dias);
  const temTicketReal = Number(v.ticket_medio || 0) > 10;
  const ticket = temTicketReal ? Number(v.ticket_medio) : 0;
  const metaPedidos = temTicketReal ? Math.max(3, Math.ceil((invTotal * 3) / ticket)) : 0;

  const diasComDados = (v.por_dia_semana || []).filter(d => Number(d.pedidos || 0) > 0);
  const diasOrd = [...(diasComDados.length ? diasComDados : (v.por_dia_semana || []))].sort((a, b) => a.pedidos - b.pedidos);
  const diaFraco = diasComDados.length && diasOrd[0] ? diasOrd[0].dia : 'dias úteis (sem histórico suficiente)';
  const topBairros = (v.top_bairros || []).slice(0, 4).map(b => b.bairro).filter(Boolean);
  const temBairrosReais = topBairros.length > 0;
  const bairrosTxt = temBairrosReais
    ? topBairros.join(', ')
    : 'raio 5 km da loja em Teresópolis (ainda sem volume suficiente de bairros nos pedidos)';
  const topItemReal = (v.top_itens && v.top_itens[0] && v.top_itens[0].nome) ? String(v.top_itens[0].nome).trim() : '';
  const topItem = topItemReal || 'prato carro-chefe da casa (registrar mais itens nos pedidos para personalização automática)';

  const notaDadosAusentes = [];
  if (!temTicketReal) notaDadosAusentes.push('Ticket médio real ainda sem volume suficiente no período');
  if (!temBairrosReais) notaDadosAusentes.push('Bairros ainda sem volume suficiente nos pedidos');
  const avisoDados = notaDadosAusentes.length ? ` Observação de dados: ${notaDadosAusentes.join('; ')}.` : '';

  const focoMap = {
    dia_fraco: {
      nome: `AOPONTO | ${(diasComDados.length && diasOrd[0] ? diasOrd[0].dia : 'GIRO').toUpperCase()} GIRO | CANAL DIRETO`,
      obj: 'Vendas / Conversão para preencher dias fracos reais',
      resumo: `Campanha calibrada para acelerar pedidos em ${diaFraco} usando segmentação em ${bairrosTxt} e oferta no CardápioWeb.${avisoDados}`
    },
    migracao: {
      nome: 'AOPONTO | CANAL PROPRIO | ZERO COMISSAO APP',
      obj: 'Conversão Direta no CardápioWeb',
      resumo: `Reduz a dependência de iFood/99Food (comissão atual mapeada em ${formatBrl(v.comissao_marketplaces_estimada || 0)}) captando o cliente recorrente direto no cardápio digital.${avisoDados}`
    },
    ticket_medio: {
      nome: 'AOPONTO | COMBOS BRASA | TICKET MEDIO',
      obj: 'Vendas de Combos / Adicionais',
      resumo: (temTicketReal
        ? `Eleva o ticket médio real atual (${formatBrl(ticket)}) promovendo combos completos com bebida e acompanhamento para diluir custo fixo de entrega.`
        : 'Estrutura campanha de combos completos com bebida e acompanhamento para elevar o valor por pedido (ticket médio real ainda sem volume suficiente no período).') + avisoDados
    },
    pico_fds: {
      nome: 'AOPONTO | HORARIOS DE PICO | TERESOPOLIS',
      obj: 'Alcance + Conversão de Pico',
      resumo: `Garante preferência de pedido nos horários de pico mapeados destacando agilidade na entrega e qualidade na brasa em ${bairrosTxt}.${avisoDados}`
    }
  };
  const cfg = focoMap[foco] || focoMap.dia_fraco;

  const baseDadosUsados = [
    `Pedidos no período: ${v.total_pedidos || 0}`,
    temTicketReal ? `Ticket médio real: ${formatBrl(ticket)}` : 'Ticket médio real ainda sem volume suficiente',
    temBairrosReais ? `Bairros reais: ${bairrosTxt}` : 'Raio local 5 km (sem volume suficiente de bairros)',
    `Dia mais fraco real: ${diaFraco}`,
    pesquisaMercado && pesquisaMercado.pesquisa_web_ativa
      ? `Pesquisa web em tempo real ativa (${(pesquisaMercado.fontes || []).length} fonte(s) verificada(s))`
      : 'Pesquisa baseada nos dados operacionais internos (busca web indisponível nesta execução)'
  ];

  return {
    plataforma: plataforma || 'Meta Ads (Instagram & Facebook)',
    nome_campanha: cfg.nome,
    objetivo_plataforma: cfg.obj,
    resumo_estrategia: cfg.resumo + (observacao ? ` Observação aplicada: ${observacao}.` : ''),
    orcamento_diario: orcDia,
    duracao_dias: dias,
    investimento_total: invTotal,
    meta_retorno_pedidos: metaPedidos,
    pesquisa_mercado_id: pesquisaMercado && pesquisaMercado.id ? Number(pesquisaMercado.id) : null,
    pesquisa_web_ativa: Boolean(pesquisaMercado && pesquisaMercado.pesquisa_web_ativa),
    fontes_pesquisa: (pesquisaMercado && Array.isArray(pesquisaMercado.fontes)) ? pesquisaMercado.fontes : [],
    base_dados_usados: baseDadosUsados,
    segmentacao: {
      localizacao: temBairrosReais
        ? `Teresópolis/RJ — pino na loja (raio 5 km) priorizando bairros reais com pedidos: ${bairrosTxt}`
        : 'Teresópolis/RJ — pino na loja (raio 5 km; ainda sem bairros suficientes registrados nos pedidos)',
      publico_alvo: 'Pessoas 22–55 anos moradoras na área de entrega com interesse em churrasco, carnes e delivery',
      programacao_horarios: foco === 'pico_fds'
        ? 'Dias de maior movimento conforme histórico real das 17h30 às 22h15'
        : `${diasComDados.length && diasOrd[0] ? diasOrd[0].dia : 'Seg'} a Qui das 16h30 às 21h45`
    },
    criativos: [
      {
        formato: 'Reels / Story 9:16 (10 a 15s)',
        o_que_gravar: `Chapa/churrasqueira em operação real com ${topItem} sendo fatiado e embalado para saída.`,
        gancho_3s: 'Bateu fome de carne na brasa hoje em Teresópolis?',
        headline: 'Ao Ponto Direto da Brasa na Sua Casa',
        texto_principal: 'Corte assado na hora e entrega rápida direto pelo nosso CardápioWeb.',
        cta_botao: 'Pedir agora',
        destino_link: 'Link direto do CardápioWeb (Ao Ponto)'
      },
      {
        formato: 'Imagem Única / Carrossel 4:5 (Feed)',
        o_que_gravar: 'Foto real e bem iluminada do combo principal montado mostrando porção, farofa e guarnição.',
        gancho_3s: 'Combo completo direto no nosso cardápio digital',
        headline: 'Peça Direto no CardápioWeb Ao Ponto',
        texto_principal: temBairrosReais
          ? `Entrega na região de ${bairrosTxt}. Clique e monte seu pedido em menos de 1 minuto.`
          : 'Entrega local na sua região de Teresópolis. Clique e monte seu pedido direto no cardápio digital.',
        cta_botao: 'Ver Cardápio',
        destino_link: 'Link direto do CardápioWeb (Ao Ponto)'
      }
    ],
    checklist_execucao: [
      { passo: `Criar campanha na plataforma (${plataforma || 'Meta Ads'}) com objetivo de Vendas/Tráfego para o link do CardápioWeb`, concluido: false },
      { passo: `Configurar orçamento de ${formatBrl(orcDia)}/dia por ${dias} dias e segmentação em ${bairrosTxt}`, concluido: false },
      { passo: 'Ativar programação de anúncios alinhada às faixas horárias de maior demanda mapeadas nos pedidos', concluido: false },
      { passo: 'Gravar o vídeo curto real da cozinha/brasa (10–15s) e subir os 2 criativos configurados', concluido: false },
      { passo: 'Revisar após 48h o custo real por pedido no painel comparado ao retorno observado no sistema', concluido: false }
    ]
  };
}

async function gerarCampanhaTrafegoSubagente(metricas, { foco = 'dia_fraco', orcamento_diario = 35, plataforma = 'Meta Ads (Instagram & Facebook)', duracao_dias = 7, observacao = '', pesquisaMercado = null, memoriaNegocio = [] } = {}) {
  const orcDia = Math.max(10, Number(orcamento_diario || 35));
  const dias = Math.max(1, Math.min(30, Number(duracao_dias || 7)));
  const memBloco = formatarMemoriaBloco(memoriaNegocio);

  const prompt = `Você é um Subagente Especialista em Tráfego Pago Local para Restaurantes e Steakhouses (delegado por Rafael, CMO do Ao Ponto Carnes em Teresópolis/RJ).
Seu objetivo é entregar uma campanha PRONTA PARA EXECUTAR DO PONTO A AO PONTO B na plataforma escolhida, usando EXCLUSIVAMENTE os dados reais internos e a PESQUISA DE MERCADO EM TEMPO REAL abaixo. Não use emojis.

REGRAS DE VERDADE OPERACIONAL:
- Use EXCLUSIVAMENTE os bairros, dias da semana, faixas horárias, itens mais vendidos, ticket médio, canais presentes no JSON abaixo e as descobertas reais da pesquisa de mercado.
- Se 'top_bairros', 'top_itens' ou 'ticket_medio' estiverem vazios/zerados, NÃO invente números, pratos ou bairros — use raio local genérico da loja e sinalize no 'resumo_estrategia' qual dado operacional ainda precisa ser alimentado no sistema.
- Liste explicitamente em 'base_dados_usados' cada fato real (interno ou da pesquisa) usado para calibrar a campanha.
- Evite destacar produtos cujos insumos apareçam em 'compras_pendentes_urgentes'.

PARÂMETROS SOLICITADOS:
- Plataforma: ${plataforma}
- Foco estratégico: ${foco}
- Orçamento diário: R$ ${orcDia}
- Duração: ${dias} dias
- Observação do sócio: "${String(observacao || 'Nenhuma')}"

Retorne APENAS JSON válido neste formato exato:
{
  "plataforma": "${plataforma}",
  "nome_campanha": "Nome técnico curto para organizar no gerenciador",
  "objetivo_plataforma": "Objetivo exato dentro da plataforma (ex: Vendas / Conversão / Pesquisa Local)",
  "resumo_estrategia": "Explicação prática em 2 frases focada em ROI e pedidos baseada nos dados reais e na pesquisa",
  "base_dados_usados": ["dado real 1 usado (ex: Ticket médio R$ X / Descoberta de mercado)", "dado real 2 usado"],
  "orcamento_diario": ${orcDia},
  "duracao_dias": ${dias},
  "investimento_total": ${round2(orcDia * dias)},
  "meta_retorno_pedidos": 0,
  "segmentacao": {
    "localizacao": "Raio da loja e bairros reais presentes em top_bairros (se vazio, indicar raio 5 km da loja sem inventar bairros)",
    "publico_alvo": "Idade, interesses e comportamento local",
    "programacao_horarios": "Dias e horários exatos baseados em por_dia_semana e faixas_horarias reais"
  },
  "criativos": [
    {
      "formato": "Ex: Reels / Story 9:16 (10 a 15s)",
      "o_que_gravar": "Cena prática real da cozinha/brasa destacando item real de top_itens (ou corte principal se vazio)",
      "gancho_3s": "Frase na tela ou falada nos 3 primeiros segundos",
      "headline": "Título curto do anúncio",
      "texto_principal": "Texto curto e direto de anúncio",
      "cta_botao": "Pedir agora",
      "destino_link": "CardápioWeb"
    }
  ],
  "checklist_execucao": [
    { "passo": "Passo 1 objetivo", "concluido": false },
    { "passo": "Passo 2 objetivo", "concluido": false },
    { "passo": "Passo 3 objetivo", "concluido": false },
    { "passo": "Passo 4 objetivo", "concluido": false },
    { "passo": "Passo 5 de conferência após 48h", "concluido": false }
  ]
}

PESQUISA DE MERCADO EM TEMPO REAL:
${JSON.stringify(pesquisaMercado ? {
  pesquisa_web_ativa: Boolean(pesquisaMercado.pesquisa_web_ativa),
  resumo: pesquisaMercado.resumo || '',
  descobertas: pesquisaMercado.descobertas || [],
  oportunidades_campanha: pesquisaMercado.oportunidades_campanha || [],
  consultas: pesquisaMercado.consultas || []
} : { pesquisa_web_ativa: false, resumo: 'Nenhuma pesquisa anexada.' })}${memBloco}

DADOS REAIS DO NEGÓCIO:
${JSON.stringify({
  vendas: {
    total_pedidos: metricas.vendas?.total_pedidos,
    ticket_medio: metricas.vendas?.ticket_medio,
    comissao_marketplaces_estimada: metricas.vendas?.comissao_marketplaces_estimada,
    por_canal: metricas.vendas?.por_canal,
    por_dia_semana: metricas.vendas?.por_dia_semana,
    faixas_horarias: metricas.vendas?.faixas_horarias,
    top_itens: metricas.vendas?.top_itens,
    top_bairros: metricas.vendas?.top_bairros
  },
  compras_pendentes_urgentes: metricas.compras?.itens_urgentes || []
})}`;

  const aiRes = await chamarGeminiJson({ prompt, temperature: 0.35, timeoutMs: 18000, thinkingBudget: 0 });
  if (aiRes.success && aiRes.data && aiRes.data.nome_campanha && Array.isArray(aiRes.data.criativos)) {
    const plan = aiRes.data;
    if (!Array.isArray(plan.checklist_execucao) || !plan.checklist_execucao.length) {
      plan.checklist_execucao = gerarCampanhaTrafegoFallback(metricas, { foco, orcamento_diario: orcDia, plataforma, duracao_dias: dias, observacao, pesquisaMercado }).checklist_execucao;
    }
    plan.checklist_execucao = plan.checklist_execucao.map(item => ({
      passo: String(item.passo || item || ''),
      concluido: false
    }));
    plan.base_dados_usados = Array.isArray(plan.base_dados_usados)
      ? plan.base_dados_usados.map(x => String(x || '').trim()).filter(Boolean).slice(0, 8)
      : [];
    plan.orcamento_diario = round2(plan.orcamento_diario || orcDia);
    plan.duracao_dias = Math.max(1, Number(plan.duracao_dias || dias));
    plan.investimento_total = round2(plan.orcamento_diario * plan.duracao_dias);
    plan.pesquisa_mercado_id = pesquisaMercado && pesquisaMercado.id ? Number(pesquisaMercado.id) : null;
    plan.pesquisa_web_ativa = Boolean(pesquisaMercado && pesquisaMercado.pesquisa_web_ativa);
    plan.fontes_pesquisa = (pesquisaMercado && Array.isArray(pesquisaMercado.fontes)) ? pesquisaMercado.fontes : [];
    return { plano: plan, modelo_utilizado: aiRes.modelo_utilizado || '' };
  }

  return {
    plano: gerarCampanhaTrafegoFallback(metricas, { foco, orcamento_diario: orcDia, plataforma, duracao_dias: dias, observacao, pesquisaMercado }),
    modelo_utilizado: 'subagente-trafego-estruturado'
  };
}

// ═════════════════════════════════════════════════════════════════════════════
// ELABORADOR DE ESCALA DO BRUNO (2 TURNOS + DISPONIBILIDADE + CUSTO)
// ═════════════════════════════════════════════════════════════════════════════

const CHAVE_DIA_UTC = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sab'];
const LABEL_DIA_CURTO = { dom: 'Dom', seg: 'Seg', ter: 'Ter', qua: 'Qua', qui: 'Qui', sex: 'Sex', sab: 'Sáb' };

function gerarEscalaDeterministica(diasSemana, funcs, prevTendencyMap, mediaAlvo = 3.5, demandaPorDia = null) {
  const alocacoes = [];
  const usedKey = new Set();
  const contagemPessoa = new Map(funcs.map(f => [Number(f.id), 0]));

  const valsDemanda = demandaPorDia ? Object.values(demandaPorDia).map(n => Number(n || 0)) : [];
  const totalDemanda = valsDemanda.reduce((s, n) => s + n, 0);
  const medianaDemanda = totalDemanda > 0
    ? [...valsDemanda].sort((a, b) => a - b)[Math.floor(valsDemanda.length / 2)]
    : 0;

  for (const dia of diasSemana) {
    const isPicoReal = totalDemanda > 0
      ? Number((demandaPorDia && demandaPorDia[dia.dia_semana]) || 0) >= medianaDemanda && Number((demandaPorDia && demandaPorDia[dia.dia_semana]) || 0) > 0
      : (dia.dia_semana === 'sex' || dia.dia_semana === 'sab' || dia.dia_semana === 'dom');
    const targetDay = isPicoReal ? Math.ceil(mediaAlvo) : Math.floor(mediaAlvo);

    for (const turno of ['manha', 'noite']) {
      // Ordenar candidatos elegíveis pela disponibilidade do dia, preferência de turno da semana anterior e menor carga acumulada
      const elegiveis = funcs
        .filter(f => f.dias_disponiveis.includes(dia.dia_semana))
        .sort((a, b) => {
          const prefA = (prevTendencyMap.get(`${a.id}:${turno}`) || 0) * -2 + (contagemPessoa.get(a.id) || 0);
          const prefB = (prevTendencyMap.get(`${b.id}:${turno}`) || 0) * -2 + (contagemPessoa.get(b.id) || 0);
          // Priorizar quem tem função sócio/chapa apenas se não estourar carga, ou balancear equipe paga
          return (prefA - prefB) || (a.id - b.id);
        });

      // Evitar colocar mesma pessoa 2x no mesmo dia quando houver outros disponíveis
      const semDobraHoje = elegiveis.filter(f => !usedKey.has(`${f.id}:${dia.data}:manha`) && !usedKey.has(`${f.id}:${dia.data}:noite`));
      const pool = semDobraHoje.length >= targetDay ? semDobraHoje : elegiveis;

      let count = 0;
      for (const f of pool) {
        if (count >= targetDay) break;
        const k = `${f.id}:${dia.data}:${turno}`;
        if (usedKey.has(k)) continue;
        usedKey.add(k);
        alocacoes.push({
          funcionario_id: Number(f.id),
          data: dia.data,
          turno,
          observacao: ''
        });
        contagemPessoa.set(f.id, (contagemPessoa.get(f.id) || 0) + 1);
        count += 1;
      }
    }
  }
  return alocacoes;
}

async function elaborarEscalaInteligente(db, { data_inicio, media_alvo = 3.5, instrucoes = '', memoriaNegocio = [] } = {}) {
  const hoje = hojeBrasilia();
  const segAtual = obterInicioSemanaSegunda(hoje);
  const segDestino = /^\d{4}-\d{2}-\d{2}$/.test(String(data_inicio || '').trim())
    ? obterInicioSemanaSegunda(String(data_inicio).trim())
    : somarDiasIso(segAtual, 7);
  const domDestino = somarDiasIso(segDestino, 6);

  const diasSemana = [];
  for (let i = 0; i < 7; i++) {
    const dt = somarDiasIso(segDestino, i);
    const utc = new Date(`${dt}T12:00:00Z`);
    const chave = CHAVE_DIA_UTC[utc.getUTCDay()];
    diasSemana.push({ data: dt, dia_semana: chave, label: `${LABEL_DIA_CURTO[chave]} ${dt.slice(8, 10)}/${dt.slice(5, 7)}` });
  }

  const origIni = somarDiasIso(segDestino, -7);
  const origFim = somarDiasIso(segDestino, -1);
  const pedidosIni = somarDiasIso(hoje, -30);
  const recusasIni = somarDiasIso(hoje, -14);

  const [funcRows, prevRows, pedidosDemandaRows, recusasRows] = await Promise.all([
    safeQuery(db, `SELECT id, nome, funcao, valor_diaria, dias_disponiveis FROM funcionarios WHERE ativo = 1 ORDER BY nome ASC`),
    safeQuery(db, `SELECT funcionario_id, data, turno, observacao FROM funcionarios_escala WHERE data BETWEEN ? AND ?`, [origIni, origFim]),
    safeQuery(db, `SELECT criado_em FROM pedidos WHERE status NOT IN ('cancelado', 'descartado') AND criado_em >= ?`, [pedidosIni]),
    safeQuery(
      db,
      `SELECT funcionario_id, data, turno, confirmacao_funcionario_obs
       FROM funcionarios_escala
       WHERE confirmacao_funcionario = 'recusado' AND data >= ?
       ORDER BY data DESC`,
      [recusasIni]
    )
  ]);

  const demandaPorDia = { seg: 0, ter: 0, qua: 0, qui: 0, sex: 0, sab: 0, dom: 0 };
  for (const p of pedidosDemandaRows || []) {
    const dt = String(p.criado_em || '').slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(dt)) {
      const utc = new Date(`${dt}T12:00:00Z`);
      const ch = CHAVE_DIA_UTC[utc.getUTCDay()];
      if (ch && ch in demandaPorDia) demandaPorDia[ch] += 1;
    }
  }
  const totalPedidosDemanda = Object.values(demandaPorDia).reduce((s, n) => s + n, 0);

  const funcs = (funcRows || []).map(f => {
    let disp = ['seg', 'ter', 'qua', 'qui', 'sex', 'sab', 'dom'];
    try {
      const p = JSON.parse(f.dias_disponiveis || '[]');
      if (Array.isArray(p) && p.length) disp = p;
    } catch (_) {}
    return {
      id: Number(f.id),
      nome: f.nome,
      funcao: f.funcao || 'Equipe',
      valor_diaria: Number(f.valor_diaria || 0),
      dias_disponiveis: disp
    };
  });

  const funcMap = new Map(funcs.map(f => [f.id, f]));
  const prevTendencyMap = new Map();
  for (const r of prevRows || []) {
    const k = `${r.funcionario_id}:${r.turno}`;
    prevTendencyMap.set(k, (prevTendencyMap.get(k) || 0) + 1);
  }

  const mediaNum = Math.max(1, Math.min(8, Number(media_alvo || 3.5)));
  let alocacoesFinal = [];
  let resumoBruno = '';
  let alertasBruno = [];
  let geradoPorIa = false;

  if (funcs.length > 0) {
    const datasValidasSet = new Set(diasSemana.map(d => d.data));
    const turnosOk = new Set(['manha', 'noite', 'tarde', 'integral', 'folga']);

    const prompt = `Você é Bruno, Chefe de Operação & Escala (COO) do restaurante Ao Ponto Carnes.
Elabore uma proposta completa e prática de ESCALA SEMANAL (${segDestino} a ${domDestino}) em 2 turnos por dia ('manha' e 'noite').

REGRAS OBRIGATÓRIAS:
1. Use EXCLUSIVAMENTE os 'id' de funcionários listados abaixo e as datas exatas de ${segDestino} a ${domDestino}.
2. Respeite o campo dias_disponiveis de cada funcionário (seg, ter, qua, qui, sex, sab, dom) e considere recusas recentes abaixo.
3. Baseie o reforço de equipe nos dados reais de demanda em DEMANDA REAL DE PEDIDOS (${totalPedidosDemanda} pedidos mapeados nos últimos 30 dias), mantendo a média aproximada de ${mediaNum} pessoas por turno (reforçar dias com maior demanda real e enxugar dias com menor giro).
4. Sócios com valor_diaria = 0 ajudam sem custo extra de diária; equipe paga recebe R$ valor_diaria por turno (dobrar Manhã+Noite custa o dobro). Evite dobras desnecessárias, usando preferências da semana anterior.
5. Nunca invente funcionários, dias ou demandas não presentes nos dados abaixo.
6. Instruções específicas do dono: "${String(instrucoes || 'Equilibrar equipe entre manhã e noite com boa cobertura nos dias de maior movimento real')}".

Retorne APENAS JSON válido neste formato:
{
  "resumo_bruno": "Resumo curto explicando o critério real usado na escala",
  "alertas": ["observação operacional 1", "observação 2"],
  "alocacoes": [
    { "funcionario_id": 7, "data": "${segDestino}", "turno": "manha", "observacao": "" }
  ]
}

FUNCIONÁRIOS ATIVOS:
${JSON.stringify(funcs)}

HISTÓRICO DA SEMANA ANTERIOR (${origIni} a ${origFim}):
${JSON.stringify(prevRows || [])}

DEMANDA REAL DE PEDIDOS POR DIA DA SEMANA (ÚLTIMOS 30 DIAS):
${JSON.stringify(demandaPorDia)}

RECUSAS RECENTES DE FUNCIONÁRIOS (ÚLTIMOS 14 DIAS):
${JSON.stringify(recusasRows || [])}${formatarMemoriaBloco(memoriaNegocio)}`;

    const aiRes = await chamarGeminiJson({ prompt, temperature: 0.25, timeoutMs: 18000, thinkingBudget: 0 });
    if (aiRes.success && aiRes.data && Array.isArray(aiRes.data.alocacoes)) {
      const vistos = new Set();
      for (const a of aiRes.data.alocacoes) {
        const fid = Number(a.funcionario_id);
        const dt = String(a.data || '').trim();
        const tr = String(a.turno || 'noite').trim().toLowerCase();
        if (!funcMap.has(fid) || !datasValidasSet.has(dt) || !turnosOk.has(tr)) continue;
        const k = `${fid}:${dt}:${tr}`;
        if (vistos.has(k)) continue;
        vistos.add(k);
        alocacoesFinal.push({
          funcionario_id: fid,
          data: dt,
          turno: tr,
          observacao: String(a.observacao || '').trim().slice(0, 120)
        });
      }
      if (alocacoesFinal.length >= 10) {
        geradoPorIa = true;
        resumoBruno = String(aiRes.data.resumo_bruno || '').trim();
        alertasBruno = Array.isArray(aiRes.data.alertas) ? aiRes.data.alertas : [];
      } else {
        alocacoesFinal = [];
      }
    }

    if (!alocacoesFinal.length) {
      alocacoesFinal = gerarEscalaDeterministica(diasSemana, funcs, prevTendencyMap, mediaNum, demandaPorDia);
      resumoBruno = totalPedidosDemanda > 0
        ? `Escala semanal montada com base na disponibilidade real, histórico anterior da equipe e demanda observada de ${totalPedidosDemanda} pedidos nos últimos 30 dias (média alvo ${mediaNum} por turno).`
        : `Escala semanal montada respeitando disponibilidade e histórico recente da equipe (ainda sem volume suficiente de pedidos no período para ponderar demanda por dia; média alvo ${mediaNum} por turno).`;
      alertasBruno = ['Revise e clique em Publicar para que cada colaborador confirme seu turno no app /funcionario.'];
    }
  }

  // Enriquecer e calcular custos exatos da proposta
  let turnosPagos = 0;
  let custoPrevisto = 0;
  const porDiaMap = new Map(diasSemana.map(d => [d.data, {
    data: d.data,
    label: d.label,
    manha: [],
    noite: [],
    custo: 0
  }]));
  const porFuncMap = new Map();

  const alocacoesEnriquecidas = alocacoesFinal.map(a => {
    const f = funcMap.get(a.funcionario_id);
    const val = f && a.turno !== 'folga' ? Number(f.valor_diaria || 0) : 0;
    if (a.turno !== 'folga' && val > 0) {
      turnosPagos += 1;
      custoPrevisto = round2(custoPrevisto + val);
    }
    const dayBucket = porDiaMap.get(a.data);
    if (dayBucket && f) {
      if (a.turno === 'manha') dayBucket.manha.push(f.nome);
      else if (a.turno === 'noite') dayBucket.noite.push(f.nome);
      dayBucket.custo = round2(dayBucket.custo + val);
    }
    if (f) {
      const currF = porFuncMap.get(f.id) || { funcionario_id: f.id, nome: f.nome, turnos: 0, custo: 0 };
      if (a.turno !== 'folga') {
        currF.turnos += 1;
        currF.custo = round2(currF.custo + val);
      }
      porFuncMap.set(f.id, currF);
    }
    return {
      funcionario_id: a.funcionario_id,
      nome: f ? f.nome : '',
      valor_diaria: f ? f.valor_diaria : 0,
      data: a.data,
      turno: a.turno,
      observacao: a.observacao || ''
    };
  });

  const totalAtivos = alocacoesEnriquecidas.filter(a => a.turno !== 'folga').length;

  return {
    data_inicio: segDestino,
    data_fim: domDestino,
    gerado_por_ia: geradoPorIa,
    resumo_bruno: resumoBruno,
    alertas: alertasBruno,
    resumo: {
      total_alocacoes: totalAtivos,
      turnos_pagos: turnosPagos,
      custo_previsto_semana: custoPrevisto,
      media_por_turno: round2(totalAtivos / 14)
    },
    por_dia: Array.from(porDiaMap.values()),
    por_funcionario: Array.from(porFuncMap.values()).sort((a, b) => b.custo - a.custo),
    alocacoes: alocacoesEnriquecidas
  };
}

module.exports = {
  montarListaModelos,
  obterDiagnosticoIa,
  parseJsonRespostaGemini,
  coletarMetricasNegocio,
  gerarAnaliseEstrategica,
  responderPerguntaEstrategica,
  formatarPesquisaMercadoRow,
  executarPesquisaMercadoRafael,
  gerarCampanhaTrafegoSubagente,
  elaborarEscalaInteligente
};
