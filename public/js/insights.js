(function () {
  'use strict';

  const DESKS = {
    geral: {
      id: 'geral',
      nome: 'Diretoria Integrada',
      curto: 'Diretoria',
      cargo: 'Mesa Executiva Ao Ponto',
      chips: [
        'Qual a decisão número 1 para lucrar mais esta semana?',
        'Faça um resumo direto de como está o restaurante hoje',
        'Onde está vazando dinheiro agora entre apps, contas e escala?'
      ]
    },
    financeiro: {
      id: 'financeiro',
      nome: 'Helena',
      curto: 'Helena • Financeiro',
      cargo: 'Diretora Financeira (CFO)',
      chips: [
        'O que falta lançar no sistema para fechar a margem exata?',
        'Qual o saldo real de boletos e equipe para pagar agora?',
        'Quanto precisamos faturar nesta semana para sobrar caixa?'
      ]
    },
    marketing: {
      id: 'marketing',
      nome: 'Rafael',
      curto: 'Rafael • Tráfego',
      cargo: 'Estrategista de Marketing & Tráfego Pago',
      chips: [
        'Qual campanha de tráfego pago rodar para o dia mais fraco?',
        'Como segmentar Meta Ads nos melhores bairros de Teresópolis?',
        'Quanto investir por dia em anúncios para trazer lucro real?'
      ]
    },
    operacao: {
      id: 'operacao',
      nome: 'Bruno',
      curto: 'Bruno • Operação',
      cargo: 'Chefe de Operação & Escala',
      chips: [
        'Quais funcionários confirmaram ou recusaram a escala?',
        'Tem algum turno com gente sobrando ou faltando nesta semana?',
        'O que precisamos comprar ou repor com urgência no estoque?'
      ]
    }
  };

  const state = {
    periodo: '30d',
    especialista: 'geral',
    metricas: null,
    relatorio: null,
    office: null,
    pensando: false,
    gerando: false,
    campanhasTrafego: [],
    trafegoGerando: false,
    pesquisaMercado: null,
    pesquisaRodando: false,
    memoriaNegocio: [],
    propostaEscalaBruno: null,
    brunoGerando: false,
    brunoPublicando: false,
    bubbles: {},
    chats: {
      geral: [],
      financeiro: [],
      marketing: [],
      operacao: []
    }
  };

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function moeda(val) {
    return Number(val || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  }

  function dataHoraBr(iso) {
    if (!iso) return 'Agora';
    const d = new Date(String(iso).includes('T') ? iso : String(iso).replace(' ', 'T') + '-03:00');
    if (isNaN(d.getTime())) return String(iso);
    return d.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  }

  function toast(msg) {
    const el = document.getElementById('insToast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(el._timer);
    el._timer = setTimeout(() => el.classList.remove('show'), 2600);
  }

  function refreshIcons() {
    if (window.lucide && typeof window.lucide.createIcons === 'function') {
      try { window.lucide.createIcons(); } catch (_) {}
    }
  }

  function getAdmToken() {
    return sessionStorage.getItem('adm_portal_token') || '';
  }

  function isAdmEmbedded() {
    return new URLSearchParams(window.location.search).get('embed') === '1';
  }

  function getSenha() {
    return sessionStorage.getItem('admin_financeiro_pass') || '';
  }

  function isUnlocked() {
    return Boolean(getAdmToken()) || (sessionStorage.getItem('financeiro_unlocked') === 'true' && Boolean(getSenha()));
  }

  async function apiInsights(url, options = {}) {
    const headers = new Headers(options.headers || {});
    headers.set('X-Financeiro-Pass', getSenha());
    headers.set('X-Insights-Pass', getSenha());
    const admTok = getAdmToken();
    if (admTok) headers.set('X-Adm-Token', admTok);
    const res = await fetch(url, { ...options, headers });
    const data = await res.json().catch(() => ({}));
    if (res.status === 403 && data && data.locked) {
      sessionStorage.removeItem('financeiro_unlocked');
      sessionStorage.removeItem('admin_financeiro_pass');
      if (admTok) sessionStorage.removeItem('adm_portal_token');
      verificarDesbloqueio();
    }
    return { res, data };
  }

  function aplicarModoEmbed() {
    if (!isAdmEmbedded()) return;
    const brand = document.querySelector('.ins-header .ins-brand');
    const logoutBtn = document.querySelector('.ins-header button[onclick*="logout"]');
    if (brand) brand.style.display = 'none';
    if (logoutBtn) logoutBtn.style.display = 'none';
  }

  function verificarSessaoAdmin() {
    aplicarModoEmbed();
    const overlay = document.getElementById('insAdminAuthOverlay');
    if (getAdmToken()) {
      if (overlay) overlay.style.display = 'none';
      verificarDesbloqueio();
      return;
    }
    const sessStr = localStorage.getItem('adminSession');
    if (sessStr) {
      try {
        const adm = JSON.parse(sessStr);
        if (adm && (adm.id || adm.usuario)) {
          if (overlay) overlay.style.display = 'none';
          const lbl = document.getElementById('lblInsSub');
          if (lbl) lbl.textContent = `Sala Executiva Virtual • ${adm.nome || adm.usuario}`;
          verificarDesbloqueio();
          return;
        }
      } catch (_) {}
    }
    if (overlay) overlay.style.display = 'flex';
  }

  async function realizarLoginAdmin(e) {
    if (e) e.preventDefault();
    const usuario = document.getElementById('inpInsAdminUser').value.trim();
    const senha = document.getElementById('inpInsAdminPass').value.trim();
    const errEl = document.getElementById('msgInsAdminErr');
    const btn = document.getElementById('btnInsAdminLogin');
    errEl.style.display = 'none';
    btn.disabled = true;
    btn.textContent = 'Entrando...';

    try {
      const res = await fetch('/api/auth/admin-login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ usuario, senha })
      });
      const data = await res.json();
      if (res.ok && data.success && data.admin) {
        localStorage.setItem('adminSession', JSON.stringify(data.admin));
        document.getElementById('insAdminAuthOverlay').style.display = 'none';
        verificarSessaoAdmin();
      } else {
        errEl.textContent = data.message || 'Credenciais inválidas.';
        errEl.style.display = 'block';
      }
    } catch (_) {
      errEl.textContent = 'Erro de conexão.';
      errEl.style.display = 'block';
    } finally {
      btn.disabled = false;
      btn.textContent = 'ENTRAR NO ESCRITÓRIO';
    }
  }

  function verificarDesbloqueio() {
    const lockEl = document.getElementById('insLockScreen');
    const contentEl = document.getElementById('insContentScreen');
    const topBtn = document.getElementById('btnGerarAnaliseTop');
    if (isUnlocked()) {
      lockEl.style.display = 'none';
      contentEl.style.display = 'block';
      topBtn.style.display = 'inline-flex';
      iniciarEscritorioSeNecessario();
      carregarDashboard();
    } else {
      lockEl.style.display = 'block';
      contentEl.style.display = 'none';
      topBtn.style.display = 'none';
    }
    refreshIcons();
  }

  async function autenticarSenha(e) {
    if (e) e.preventDefault();
    const inp = document.getElementById('inpInsPassLock');
    const errEl = document.getElementById('msgInsPassErr');
    const btn = document.getElementById('btnInsUnlock');
    const senha = (inp.value || '').trim();
    if (!senha) return;

    errEl.style.display = 'none';
    btn.disabled = true;
    btn.textContent = 'Entrando...';

    try {
      const res = await fetch('/api/admin/insights/verificar-senha', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ senha })
      });
      const data = await res.json();
      if (res.ok && data.success) {
        sessionStorage.setItem('financeiro_unlocked', 'true');
        sessionStorage.setItem('admin_financeiro_pass', senha);
        inp.value = '';
        verificarDesbloqueio();
      } else {
        errEl.textContent = data.message || 'Senha incorreta.';
        errEl.style.display = 'block';
      }
    } catch (_) {
      errEl.textContent = 'Erro de conexão.';
      errEl.style.display = 'block';
    } finally {
      btn.disabled = false;
      btn.textContent = 'Entrar no Escritório';
    }
  }

  function iniciarEscritorioSeNecessario() {
    if (state.office || !window.InsightsPixelOffice) return;
    const canvas = document.getElementById('insOfficeCanvas');
    state.office = window.InsightsPixelOffice.createOffice(canvas, {
      initialSelected: state.especialista,
      onSelect: (id) => selecionarEspecialista(id)
    });
  }

  function construirSaudacaoInicial(id) {
    const m = state.metricas;
    const analise = (state.relatorio && state.relatorio.analise) || null;
    if (!m) return null;

    const v = m.vendas || {};
    const f = m.financeiro || {};
    const luc = m.lucratividade || {};
    const eq = m.equipe || {};
    const comp = m.compras || {};
    const escSem = eq.escala_semana_atual || {};

    if (id === 'financeiro') {
      const fAi = analise && analise.financeiro;
      return {
        role: 'assistant',
        text: fAi
          ? fAi.diagnostico
          : `Olá, estou acompanhando o financeiro (${m.periodo_label}). Temos ${moeda(v.faturamento_bruto)} em faturamento mapeado contra ${moeda(luc.custo_total_mapeado)} em custos mapeados. Em contas a pagar, há ${f.atrasado_qtd || 0} atrasada(s) (${moeda(f.atrasado_total)}) e ${moeda(f.vencendo_7d_total)} vencendo nos próximos 7 dias, além de ${moeda(eq.a_pagar_geral_equipe)} em diárias pendentes da equipe.`,
        numeros_base: [
          `Resultado est.: ${moeda(luc.resultado_operacional_estimado)}`,
          `Escala esta semana: ${moeda(escSem.custo_previsto_semana || 0)}`
        ],
        proximos_passos: [],
        texto_pronto: ''
      };
    }

    if (id === 'marketing') {
      const mAi = analise && analise.marketing;
      const diasOrd = [...(v.por_dia_semana || [])].sort((a, b) => a.pedidos - b.pedidos);
      const diaFraco = diasOrd[0] || { dia: 'Terça', pedidos: 0 };
      return {
        role: 'assistant',
        text: mAi
          ? mAi.diagnostico
          : `Foco total em Tráfego Pago prático. Nos ${m.periodo_label.toLowerCase()}, tivemos ${v.total_pedidos || 0} pedidos (ticket ${moeda(v.ticket_medio)}) e comissão estimada de ${moeda(v.comissao_marketplaces_estimada)} em marketplaces. Use o Subagente de Tráfego aqui na Pasta da Mesa ao lado para gerar e acompanhar campanhas prontas para rodar no Meta Ads, Google Ads ou iFood Ads em ${diaFraco.dia} e horários estratégicos.`,
        numeros_base: [
          `Ticket médio: ${moeda(v.ticket_medio)}`,
          `Comissão est. apps: ${moeda(v.comissao_marketplaces_estimada)}`
        ],
        proximos_passos: [],
        texto_pronto: ''
      };
    }

    if (id === 'operacao') {
      const oAi = analise && analise.operacao_equipe;
      return {
        role: 'assistant',
        text: oAi
          ? oAi.diagnostico
          : `Estou monitorando escala, confirmações e estoque. Nesta semana (${escSem.data_inicio || ''} a ${escSem.data_fim || ''}), temos ${escSem.total_alocacoes || 0} alocações (média ${escSem.media_por_turno || 0}/turno, previsão ${moeda(escSem.custo_previsto_semana || 0)}). Confirmações no app /funcionario: ${escSem.func_confirmados || 0} confirmados, ${escSem.func_aguardando || 0} aguardando e ${escSem.func_recusados || 0} recusa(s). Ao lado você pode gerar e publicar a escala da próxima semana para todos confirmarem.`,
        numeros_base: [
          `Escala semana: ${escSem.total_alocacoes || 0} turnos (${moeda(escSem.custo_previsto_semana || 0)})`,
          `Confirmações: ${escSem.func_confirmados || 0} ok • ${escSem.func_recusados || 0} recusa(s)`,
          `Insumos em falta: ${comp.itens_em_falta_qtd || 0}`
        ],
        proximos_passos: [],
        texto_pronto: ''
      };
    }

    const saude = analise && analise.saude_geral;
    return {
      role: 'assistant',
      text: saude
        ? `${saude.resumo_executivo} Foco principal: ${saude.alerta_principal}`
        : `Bem-vindo à sala executiva do Ao Ponto. Os números reais de ${m.periodo_label.toLowerCase()} e a escala desta semana já estão na mesa (${moeda(escSem.custo_previsto_semana || 0)} previstos em diárias). Clique em qualquer especialista abaixo ou me pergunte o que deseja decidir agora.`,
      numeros_base: [
        `Faturamento: ${moeda(v.faturamento_bruto)}`,
        `Escala semana: ${moeda(escSem.custo_previsto_semana || 0)}`
      ],
      proximos_passos: [],
      texto_pronto: ''
    };
  }

  function atualizarAlertasEscritorio() {
    if (!state.metricas) return { financeiro: false, marketing: false, operacao: false, geral: false };
    const m = state.metricas;
    const eq = m.equipe || {};
    const esc = eq.escala_semana_atual || {};
    return {
      financeiro: (m.financeiro && (m.financeiro.atrasado_qtd > 0 || m.financeiro.vencendo_7d_qtd > 0)) || false,
      marketing: (m.vendas && m.vendas.comissao_marketplaces_estimada > 0) || false,
      operacao: (m.compras && m.compras.itens_em_falta_qtd > 0) || (esc.pendentes_qtd > 0) || false,
      geral: false
    };
  }

  async function carregarDashboard() {
    const lbl = document.getElementById('lblInsUltimaAtualizacao');
    if (lbl) lbl.textContent = 'Sincronizando dados reais...';

    const { res, data } = await apiInsights(`/api/admin/insights/dashboard?periodo=${encodeURIComponent(state.periodo)}&_t=${Date.now()}`);
    if (!res.ok || !data.success) return;

    state.metricas = data.metricas;
    state.relatorio = data.ultimo_relatorio || null;
    state.memoriaNegocio = Array.isArray(data.memoria_negocio) ? data.memoria_negocio : [];

    await carregarCampanhasTrafego();

    const saude = state.relatorio && state.relatorio.analise && state.relatorio.analise.saude_geral;
    if (state.office) {
      state.office.setMetricas(state.metricas, saude ? saude.nota_0_100 : null);
      state.office.setAlerts(atualizarAlertasEscritorio());
    }

    if (lbl) {
      lbl.textContent = state.relatorio
        ? `Reunião completa salva em ${dataHoraBr(state.relatorio.criado_em)}`
        : 'Números reais atualizados — escolha um especialista para conversar';
    }

    // Hidratar conversas persistidas no banco ou criar saudação inicial quando vazia
    const convBanco = data.conversas || {};
    Object.keys(DESKS).forEach(k => {
      const listaDb = Array.isArray(convBanco[k]) ? convBanco[k] : [];
      if (listaDb.length) {
        state.chats[k] = listaDb;
      } else if (!state.chats[k].length) {
        const g = construirSaudacaoInicial(k);
        if (g) state.chats[k].push(g);
      }
    });

    renderKpis();
    renderDeskSwitcher();
    renderActiveDesk();
  }

  async function gerarAnalise() {
    if (state.gerando) return;
    state.gerando = true;
    if (state.office) state.office.setThinking('all');
    const btn = document.getElementById('btnGerarAnaliseTop');
    const origHtml = btn ? btn.innerHTML : '';
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = '<span>Analisando...</span>';
    }
    atualizarBalao('Diretoria', 'Analisando todos os dados do negócio com os 3 especialistas...');

    try {
      const { res, data } = await apiInsights('/api/admin/insights/gerar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ periodo: state.periodo })
      });
      if (res.ok && data.success && data.gerado_por_ia !== false) {
        state.metricas = data.metricas;
        state.relatorio = data.relatorio;
        // Atualiza a mensagem de abertura de cada especialista com o novo diagnóstico
        Object.keys(DESKS).forEach(k => {
          const g = construirSaudacaoInicial(k);
          if (g) state.chats[k].push(g);
        });
        toast('Reunião concluída e relatórios atualizados!');
        renderKpis();
        renderDeskSwitcher();
        renderActiveDesk();
      } else {
        toast(data.message || 'Serviço de análise temporariamente indisponível. Tente novamente em instantes.');
      }
    } catch (_) {
      toast('Falha de comunicação ao gerar análise.');
    } finally {
      state.gerando = false;
      if (state.office) {
        state.office.setThinking(null);
        const saude = state.relatorio && state.relatorio.analise && state.relatorio.analise.saude_geral;
        state.office.setMetricas(state.metricas, saude ? saude.nota_0_100 : null);
      }
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = origHtml;
      }
      atualizarBalaoParaEspecialistaAtual();
      refreshIcons();
    }
  }

  function atualizarBalao(who, txt) {
    const w = document.getElementById('insSpeechWho');
    const t = document.getElementById('insSpeechTxt');
    if (w) w.textContent = who + ':';
    if (t) t.textContent = txt;
  }

  function atualizarBalaoParaEspecialistaAtual() {
    const desk = DESKS[state.especialista] || DESKS.geral;
    const saved = state.bubbles[desk.id];
    if (saved) {
      atualizarBalao(desk.nome, saved);
      return;
    }
    const msgs = state.chats[desk.id] || [];
    const lastAst = [...msgs].reverse().find(m => m.role === 'assistant');
    if (lastAst) {
      const resumo = String(lastAst.text || '').split('.')[0].trim();
      atualizarBalao(desk.nome, resumo.length > 85 ? resumo.slice(0, 82) + '...' : resumo);
    } else {
      atualizarBalao(desk.nome, 'Clique ou digite abaixo para conversar.');
    }
  }

  function selecionarEspecialista(id) {
    if (!DESKS[id]) return;
    state.especialista = id;
    if (state.office) state.office.setSelected(id);
    if (!state.chats[id].length) {
      const g = construirSaudacaoInicial(id);
      if (g) state.chats[id].push(g);
    }
    renderDeskSwitcher();
    renderActiveDesk();
    atualizarBalaoParaEspecialistaAtual();
  }

  function selecionarPeriodo(p) {
    state.periodo = p;
    document.querySelectorAll('#insPeriodPills .ins-pill').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.periodo === p);
    });
    carregarDashboard();
  }

  function renderKpis() {
    const m = state.metricas;
    const el = document.getElementById('insKpisContainer');
    if (!m || !el) return;

    const v = m.vendas || {};
    const f = m.financeiro || {};
    const luc = m.lucratividade || {};
    const esc = (m.equipe && m.equipe.escala_semana_atual) || {};

    el.innerHTML = `
      <div class="ins-kpi gold">
        <div class="ins-kpi-lbl">Faturamento (${esc(m.periodo_label)})</div>
        <div class="ins-kpi-val">${esc(moeda(v.faturamento_bruto))}</div>
        <div class="ins-kpi-sub">${v.total_pedidos || 0} pedido(s) • Ticket ${esc(moeda(v.ticket_medio))}</div>
      </div>
      <div class="ins-kpi red">
        <div class="ins-kpi-lbl">Custos Mapeados</div>
        <div class="ins-kpi-val">${esc(moeda(luc.custo_total_mapeado))}</div>
        <div class="ins-kpi-sub">Boletos + Motoboys + Diárias</div>
      </div>
      <div class="ins-kpi green">
        <div class="ins-kpi-lbl">Resultado Operacional Est.</div>
        <div class="ins-kpi-val" style="color:${Number(luc.resultado_operacional_estimado || 0) >= 0 ? '#34d399' : '#f87171'};">
          ${esc(moeda(luc.resultado_operacional_estimado))}
        </div>
        <div class="ins-kpi-sub">Atrasados: ${f.atrasado_qtd || 0} • Vence 7d: ${esc(moeda(f.vencendo_7d_total))}</div>
      </div>
      <div class="ins-kpi blue">
        <div class="ins-kpi-lbl">Escala Semana Atual</div>
        <div class="ins-kpi-val">${esc(moeda(esc.custo_previsto_semana || 0))}</div>
        <div class="ins-kpi-sub">${esc.turnos_pagos || 0} turnos pagos • Média ${esc.media_por_turno || 0}/turno</div>
      </div>
    `;
  }

  function renderDeskSwitcher() {
    const wrap = document.getElementById('insDeskSwitcher');
    if (!wrap) return;
    const alertas = atualizarAlertasEscritorio();
    const order = ['financeiro', 'geral', 'marketing', 'operacao'];

    wrap.innerHTML = order.map(id => {
      const d = DESKS[id];
      const active = state.especialista === id ? 'active' : '';
      const dotCls = alertas[id] ? (id === 'financeiro' && state.metricas?.financeiro?.atrasado_qtd > 0 ? 'alert' : 'warn') : '';
      return `
        <button type="button" class="ins-desk-pill ${active}" onclick="window.InsightsModule.selecionarEspecialista('${id}')">
          <canvas class="ins-avatar-px" data-avatar="${id}"></canvas>
          <div style="min-width:0;">
            <div class="ins-desk-name">${esc(d.curto)}</div>
            <div class="ins-desk-role">${esc(d.cargo.split('(')[0].trim())}</div>
          </div>
          <span class="ins-status-dot ${dotCls}" title="${alertas[id] ? 'Há pontos de atenção' : 'Tudo sob controle'}"></span>
        </button>
      `;
    }).join('');

    if (window.InsightsPixelOffice) {
      wrap.querySelectorAll('canvas[data-avatar]').forEach(c => {
        window.InsightsPixelOffice.renderAvatar(c, c.dataset.avatar);
      });
    }
  }

  function renderActiveDesk() {
    const id = state.especialista;
    const desk = DESKS[id] || DESKS.geral;

    document.getElementById('insActiveName').textContent = desk.nome;
    document.getElementById('insActiveRole').textContent = desk.cargo;
    document.getElementById('insActiveStatusTxt').textContent = state.pensando ? 'Analisando...' : 'Na sala';
    const dotEl = document.getElementById('insActiveDot');
    if (dotEl) {
      dotEl.className = 'ins-status-dot ' + (state.pensando ? 'warn' : '');
      dotEl.style.marginLeft = '0';
    }

    const avatarCanvas = document.getElementById('insActiveAvatar');
    if (avatarCanvas && window.InsightsPixelOffice) {
      window.InsightsPixelOffice.renderAvatar(avatarCanvas, id);
    }

    // Quick chips específicos
    const chipsBox = document.getElementById('insQuickChips');
    chipsBox.innerHTML = desk.chips.map((txt, idx) =>
      `<button type="button" class="ins-qa-chip" onclick="window.InsightsModule.enviarChip(${idx})">${esc(txt)}</button>`
    ).join('');

    renderChatLog();
    renderDeskFolder();
    atualizarBalaoParaEspecialistaAtual();
    refreshIcons();
  }

  function renderChatLog() {
    const logEl = document.getElementById('insChatLog');
    if (!logEl) return;
    const msgs = state.chats[state.especialista] || [];

    logEl.innerHTML = msgs.map((m, idx) => {
      if (m.role === 'user') {
        return `<div class="ins-msg user">${esc(m.text)}</div>`;
      }
      const nums = (m.numeros_base && m.numeros_base.length)
        ? `<div class="ins-msg-meta">${m.numeros_base.map(n => `<span class="ins-num-chip">${esc(n)}</span>`).join('')}</div>`
        : '';
      const steps = (m.proximos_passos && m.proximos_passos.length)
        ? `<div style="margin-top:8px; padding-top:8px; border-top:1px solid rgba(255,255,255,0.06);">
             <div style="font-size:11px; font-weight:800; color:#34d399; margin-bottom:4px;">PRÓXIMOS PASSOS:</div>
             <ul class="ins-list-clean">${m.proximos_passos.map(p => `<li>${esc(p)}</li>`).join('')}</ul>
           </div>`
        : '';
      const ready = m.texto_pronto
        ? `<div class="ins-ready-copy">
             <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; margin-bottom:5px;">
               <span style="font-size:11px; font-weight:800; color:#fbbf24;">TEXTO PRONTO PARA ENVIAR</span>
               <button type="button" class="btn btn-secondary btn-sm" style="padding:3px 8px; font-size:11px;" onclick="window.InsightsModule.copiarTextoPronto(${idx})">Copiar</button>
             </div>
             <div id="insReadyTxt_${idx}" style="white-space:pre-line;">${esc(m.texto_pronto)}</div>
           </div>`
        : '';

      return `
        <div class="ins-msg assistant">
          <div style="white-space:pre-line;">${esc(m.text)}</div>
          ${nums}
          ${steps}
          ${ready}
        </div>
      `;
    }).join('');

    if (state.pensando) {
      logEl.innerHTML += `<div class="ins-msg assistant" style="color:#fbbf24;">Consultando os números reais e formulando resposta...</div>`;
    }

    logEl.scrollTop = logEl.scrollHeight;
  }

  function renderMemoriaSection(espContext) {
    const lista = Array.isArray(state.memoriaNegocio) ? state.memoriaNegocio : [];
    const CAT_LBL = { geral: 'Geral', financeiro: 'Financeiro', marketing: 'Marketing', operacao: 'Operação' };
    return `
      <div class="ins-folder-section">
        <div class="ins-folder-title"><i data-lucide="bookmark"></i><span>Fatos &amp; Regras da Operação (${lista.length})</span></div>
        <p style="font-size:11.5px; color:#9ca3af; margin:0 0 8px;">Dados fixos salvos aqui (aluguel, CMV, meta ou regras) ficam gravados para toda a diretoria.</p>
        <form onsubmit="window.InsightsModule.salvarMemoriaUi(event)" style="display:flex; gap:6px; margin-bottom:8px;">
          <input type="hidden" id="insMemCat" value="${esc(espContext || 'geral')}">
          <input type="text" id="insMemInput" class="ins-qa-input" style="flex:1; padding:6px 9px; font-size:12px;" maxlength="360" placeholder="Ex: Aluguel da loja R$ 4.800/mês | CMV carne ~38%">
          <button type="submit" class="btn btn-gold btn-sm" style="padding:6px 10px;">Salvar</button>
        </form>
        ${lista.length ? `
          <div style="display:flex; flex-direction:column; gap:5px; max-height:170px; overflow-y:auto;">
            ${lista.map(it => `
              <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:6px; background:#101218; border:1px solid #262934; border-radius:8px; padding:6px 8px; font-size:11.5px;">
                <div>
                  <span style="font-size:10px; font-weight:800; color:#fbbf24; text-transform:uppercase;">${esc(CAT_LBL[it.categoria] || it.categoria)}</span>
                  <div style="color:#e4e4e7;">${esc(it.conteudo)}</div>
                </div>
                <button type="button" class="btn btn-secondary btn-sm" style="padding:2px 6px; font-size:10.5px; color:#f87171;" onclick="window.InsightsModule.excluirMemoriaUi(${it.id})">Remover</button>
              </div>
            `).join('')}
          </div>
        ` : '<div style="font-size:11.5px; color:#71717a;">Nenhum fato fixo cadastrado ainda.</div>'}
      </div>
    `;
  }

  function renderDeskFolder() {
    const folder = document.getElementById('insDeskFolder');
    const m = state.metricas;
    if (!folder || !m) return;

    const analise = (state.relatorio && state.relatorio.analise) || null;
    const v = m.vendas || {};
    const f = m.financeiro || {};
    const luc = m.lucratividade || {};
    const eq = m.equipe || {};
    const escSem = eq.escala_semana_atual || {};
    const comp = m.compras || {};
    const esp = state.especialista;

    if (esp === 'financeiro') {
      const finAi = analise && analise.financeiro;
      const cats = f.por_categoria || [];
      const maxCat = Math.max(1, ...cats.map(c => c.total));
      folder.innerHTML = `
        <div class="ins-folder-section">
          <div class="ins-folder-title"><i data-lucide="wallet"></i><span>Pasta Financeira</span></div>
          <div class="ins-bar-row"><div class="ins-bar-head"><span>Boletos no período</span><span>${esc(moeda(luc.custo_boletos_fornecedores))}</span></div></div>
          <div class="ins-bar-row"><div class="ins-bar-head"><span>Entregadores (taxas)</span><span>${esc(moeda(luc.custo_entregas_motoboys))}</span></div></div>
          <div class="ins-bar-row"><div class="ins-bar-head"><span>Equipe (diárias lançadas)</span><span>${esc(moeda(luc.custo_equipe_diarias))}</span></div></div>
          <div class="ins-bar-row"><div class="ins-bar-head"><span>A pagar pendente (equipe)</span><span style="color:#fbbf24;">${esc(moeda(eq.a_pagar_geral_equipe))}</span></div></div>
        </div>
        <div class="ins-folder-section">
          <div class="ins-folder-title"><i data-lucide="receipt"></i><span>Contas por Categoria</span></div>
          ${cats.length ? cats.map(c => `
            <div class="ins-bar-row">
              <div class="ins-bar-head"><span>${esc(c.categoria)}</span><span>${esc(moeda(c.total))}</span></div>
              <div class="ins-bar-track"><div class="ins-bar-fill" style="width:${Math.round((c.total / maxCat) * 100)}%;"></div></div>
            </div>
          `).join('') : '<p style="font-size:12px; color:#71717a; margin:0;">Sem boletos registrados no período.</p>'}
        </div>
        ${renderMemoriaSection('financeiro')}
        ${finAi && finAi.acoes_lucratividade && finAi.acoes_lucratividade.length ? `
          <div class="ins-folder-section">
            <div class="ins-folder-title"><i data-lucide="trending-up"></i><span>Ações de Lucro</span></div>
            ${finAi.acoes_lucratividade.map(a => `
              <div class="ins-prio-mini">
                <div style="font-size:12.5px; font-weight:800;">${esc(a.titulo)}</div>
                <div style="font-size:11.5px; color:#34d399; font-weight:700;">${esc(a.economia_ou_ganho)}</div>
                <div style="font-size:12px; color:#d4d4d8;">${esc(a.descricao)}</div>
              </div>
            `).join('')}
          </div>
        ` : ''}
      `;
    } else if (esp === 'marketing') {
      const canais = v.por_canal || [];
      const maxC = Math.max(1, ...canais.map(c => c.pedidos));
      const camps = state.campanhasTrafego || [];
      const pesq = state.pesquisaMercado;
      const TURNO_PT = { dia_fraco: 'Dia Fraco', migracao: 'Migração Apps', ticket_medio: 'Ticket Médio', pico_fds: 'Pico Fim de Semana' };

      const pesquisaHtml = pesq ? `
        <div style="background:#101218; border:1px solid ${pesq.pesquisa_web_ativa ? 'rgba(16,185,129,0.4)' : 'rgba(245,158,11,0.35)'}; border-radius:10px; padding:10px; margin-top:8px;">
          <div style="display:flex; justify-content:space-between; align-items:center; gap:6px; flex-wrap:wrap; margin-bottom:6px;">
            <span style="font-size:10.5px; font-weight:800; padding:2px 8px; border-radius:999px; background:${pesq.pesquisa_web_ativa ? 'rgba(16,185,129,0.16)' : 'rgba(245,158,11,0.14)'}; color:${pesq.pesquisa_web_ativa ? '#34d399' : '#fbbf24'};">
              ${pesq.pesquisa_web_ativa ? 'Pesquisa Web Ativa' : 'Dados Internos'}
            </span>
            <span style="font-size:10.5px; color:#71717a;">${esc(dataHoraBr(pesq.criado_em))}</span>
          </div>
          <p style="font-size:12px; color:#e4e4e7; margin:0 0 6px;">${esc(pesq.resumo)}</p>
          ${Array.isArray(pesq.descobertas) && pesq.descobertas.length ? `
            <ul class="ins-list-clean" style="margin:0 0 6px; padding-left:16px; font-size:11.5px; color:#d4d4d8;">
              ${pesq.descobertas.map(d => `<li>${esc(d)}</li>`).join('')}
            </ul>
          ` : ''}
          ${Array.isArray(pesq.consultas) && pesq.consultas.length ? `
            <div style="font-size:10.5px; color:#9ca3af; margin-bottom:5px;">
              <strong>Buscas:</strong> ${pesq.consultas.map(q => esc(q)).join(' • ')}
            </div>
          ` : ''}
          ${Array.isArray(pesq.fontes) && pesq.fontes.length ? `
            <div style="display:flex; flex-wrap:wrap; gap:5px;">
              ${pesq.fontes.map(f => `<a href="${esc(f.url)}" target="_blank" rel="noopener noreferrer" style="font-size:10.5px; color:#60a5fa; text-decoration:underline; max-width:220px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${esc(f.titulo || f.url)}</a>`).join('')}
            </div>
          ` : ''}
        </div>
      ` : '<p style="font-size:12px; color:#71717a; margin:8px 0 0;">Clique em "Pesquisar Agora" para consultar o cenário atual de Teresópolis e alimentar a criação de campanhas.</p>';

      const campsHtml = camps.length
        ? camps.map(c => {
            const p = c.plano || {};
            const seg = p.segmentacao || {};
            const criativos = Array.isArray(p.criativos) ? p.criativos : [];
            const chk = Array.isArray(c.checklist) ? c.checklist : [];
            const feitos = chk.filter(x => x.concluido).length;
            const basesUsadas = Array.isArray(p.base_dados_usados) ? p.base_dados_usados : [];
            const fontesCamp = Array.isArray(p.fontes_pesquisa) ? p.fontes_pesquisa : [];
            return `
              <div class="ins-prio-mini" style="border-left-color:#f97316; margin-bottom:10px;">
                <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:8px; flex-wrap:wrap;">
                  <div>
                    <div style="font-size:11px; color:#fb923c; font-weight:800;">${esc(c.plataforma)}</div>
                    <div style="font-size:13px; font-weight:800; color:#f4f4f5;">${esc(c.nome_campanha)}</div>
                  </div>
                  <select class="ins-pill" style="padding:4px 8px; font-size:11px;" onchange="window.InsightsModule.mudarStatusCampanhaTrafego(${c.id}, this.value)">
                    <option value="rascunho" ${c.status === 'rascunho' ? 'selected' : ''}>Rascunho</option>
                    <option value="ativa" ${c.status === 'ativa' ? 'selected' : ''}>Ativa</option>
                    <option value="pausada" ${c.status === 'pausada' ? 'selected' : ''}>Pausada</option>
                    <option value="concluida" ${c.status === 'concluida' ? 'selected' : ''}>Concluída</option>
                  </select>
                </div>
                <div style="font-size:11.5px; color:#34d399; font-weight:700; margin-top:4px;">
                  ${esc(moeda(c.orcamento_diario))}/dia × ${c.duracao_dias}d = ${esc(moeda(p.investimento_total || c.orcamento_diario * c.duracao_dias))} • Meta: ${p.meta_retorno_pedidos || '--'} pedidos
                </div>
                <p style="font-size:12px; color:#d4d4d8; margin:6px 0;">${esc(p.resumo_estrategia || c.objetivo)}</p>
                <div style="font-size:11.5px; color:#a1a1aa; margin-bottom:6px;">
                  <div><strong>Local:</strong> ${esc(seg.localizacao || '')}</div>
                  <div><strong>Horário:</strong> ${esc(seg.programacao_horarios || '')}</div>
                </div>
                ${(basesUsadas.length || fontesCamp.length) ? `
                  <div style="background:#0e1218; border:1px solid #232a36; border-radius:8px; padding:7px 8px; margin-bottom:8px;">
                    <div style="font-size:10.5px; font-weight:800; color:#34d399; margin-bottom:3px;">BASE DE DADOS &amp; PESQUISA</div>
                    ${basesUsadas.length ? `<ul class="ins-list-clean" style="margin:0; padding-left:15px; font-size:11px; color:#cbd5e1;">${basesUsadas.map(b => `<li>${esc(b)}</li>`).join('')}</ul>` : ''}
                    ${fontesCamp.length ? `<div style="display:flex; flex-wrap:wrap; gap:5px; margin-top:4px;">${fontesCamp.map(f => `<a href="${esc(f.url)}" target="_blank" rel="noopener noreferrer" style="font-size:10.5px; color:#60a5fa; text-decoration:underline;">${esc(f.titulo || f.url)}</a>`).join('')}</div>` : ''}
                  </div>
                ` : ''}
                ${criativos.length ? `
                  <div style="background:#101218; border:1px solid #272b36; border-radius:8px; padding:8px; margin-bottom:8px;">
                    <div style="font-size:10.5px; font-weight:800; color:#fbbf24; margin-bottom:4px;">CRIATIVO PRINCIPAL (${esc(criativos[0].formato || 'Reels/Story')})</div>
                    <div style="font-size:11.5px; color:#e4e4e7;"><strong>Gravar:</strong> ${esc(criativos[0].o_que_gravar || '')}</div>
                    <div style="font-size:11.5px; color:#fbbf24; margin-top:2px;"><strong>Gancho 3s:</strong> ${esc(criativos[0].gancho_3s || '')}</div>
                    <div style="font-size:11.5px; color:#a1a1aa; margin-top:2px;"><strong>Headline:</strong> ${esc(criativos[0].headline || '')} (${esc(criativos[0].cta_botao || 'Pedir agora')})</div>
                  </div>
                ` : ''}
                ${chk.length ? `
                  <div style="margin-bottom:8px;">
                    <div style="font-size:11px; font-weight:800; color:#9ca3af; margin-bottom:4px;">EXECUÇÃO (${feitos}/${chk.length})</div>
                    ${chk.map((st, sIdx) => `
                      <label style="display:flex; align-items:flex-start; gap:7px; font-size:11.5px; color:${st.concluido ? '#71717a' : '#e4e4e7'}; text-decoration:${st.concluido ? 'line-through' : 'none'}; margin-bottom:4px; cursor:pointer;">
                        <input type="checkbox" ${st.concluido ? 'checked' : ''} onchange="window.InsightsModule.alternarChecklistTrafego(${c.id}, ${sIdx})" style="margin-top:2px;">
                        <span>${esc(st.passo)}</span>
                      </label>
                    `).join('')}
                  </div>
                ` : ''}
                <div style="display:flex; gap:6px; justify-content:flex-end;">
                  <button type="button" class="btn btn-secondary btn-sm" style="padding:4px 9px; font-size:11px;" onclick="window.InsightsModule.copiarBriefingTrafego(${c.id})">Copiar Briefing</button>
                  <button type="button" class="btn btn-secondary btn-sm" style="padding:4px 9px; font-size:11px; color:#f87171;" onclick="window.InsightsModule.excluirCampanhaTrafegoUi(${c.id})">Excluir</button>
                </div>
              </div>
            `;
          }).join('')
        : '<p style="font-size:12px; color:#71717a; margin:0;">Nenhuma campanha gerada ainda. Acione o Subagente acima.</p>';

      folder.innerHTML = `
        <div class="ins-folder-section">
          <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">
            <div class="ins-folder-title" style="margin-bottom:0;"><i data-lucide="globe"></i><span>Pesquisa de Mercado (Tempo Real)</span></div>
            <button type="button" class="btn btn-secondary btn-sm" style="padding:4px 9px; font-size:11px;" ${state.pesquisaRodando ? 'disabled' : ''} onclick="window.InsightsModule.pesquisarMercadoRafaelUi()">
              <i data-lucide="search"></i>
              <span>${state.pesquisaRodando ? 'Pesquisando...' : 'Pesquisar Agora'}</span>
            </button>
          </div>
          ${pesquisaHtml}
        </div>

        <div class="ins-folder-section">
          <div class="ins-folder-title"><i data-lucide="zap"></i><span>Subagente de Tráfego Pago</span></div>
          <div style="display:grid; grid-template-columns:1fr 1fr; gap:7px; margin-bottom:7px;">
            <select id="insTrafFoco" class="ins-qa-input" style="padding:7px 9px; font-size:12px;">
              <option value="dia_fraco">${TURNO_PT.dia_fraco}</option>
              <option value="migracao">${TURNO_PT.migracao}</option>
              <option value="ticket_medio">${TURNO_PT.ticket_medio}</option>
              <option value="pico_fds">${TURNO_PT.pico_fds}</option>
            </select>
            <select id="insTrafPlat" class="ins-qa-input" style="padding:7px 9px; font-size:12px;">
              <option value="Meta Ads (Instagram & Facebook)">Meta Ads (Insta/FB)</option>
              <option value="Google Ads (Pesquisa Local)">Google Ads</option>
              <option value="iFood Ads">iFood Ads</option>
            </select>
          </div>
          <div style="display:grid; grid-template-columns:95px 1fr; gap:7px; margin-bottom:8px;">
            <select id="insTrafOrc" class="ins-qa-input" style="padding:7px 9px; font-size:12px;">
              <option value="25">R$ 25/dia</option>
              <option value="35" selected>R$ 35/dia</option>
              <option value="50">R$ 50/dia</option>
              <option value="80">R$ 80/dia</option>
            </select>
            <input type="text" id="insTrafObs" class="ins-qa-input" style="padding:7px 9px; font-size:12px;" placeholder="Obs. opcional (ex: foco combo picanha)">
          </div>
          <button type="button" class="btn btn-gold btn-sm" style="width:100%; justify-content:center;" ${state.trafegoGerando ? 'disabled' : ''} onclick="window.InsightsModule.gerarCampanhaTrafegoUi()">
            <i data-lucide="sparkles"></i>
            <span>${state.trafegoGerando ? 'Subagente montando campanha...' : 'Acionar Subagente de Tráfego'}</span>
          </button>
        </div>

        <div class="ins-folder-section">
          <div class="ins-folder-title"><i data-lucide="list-checks"></i><span>Campanhas Ativas & Rascunhos (${camps.length})</span></div>
          ${campsHtml}
        </div>

        <div class="ins-folder-section">
          <div class="ins-folder-title"><i data-lucide="megaphone"></i><span>Mix de Canais & Comissão Est.</span></div>
          ${canais.map(c => `
            <div class="ins-bar-row">
              <div class="ins-bar-head"><span>${esc(c.canal)} (${c.pedidos})</span><span>${esc(moeda(c.faturamento))}</span></div>
              <div class="ins-bar-track"><div class="ins-bar-fill" style="width:${Math.round((c.pedidos / maxC) * 100)}%;"></div></div>
            </div>
          `).join('')}
        </div>
      `;
    } else if (esp === 'operacao') {
      const recusas = Array.isArray(escSem.recusas_detalhes) ? escSem.recusas_detalhes : [];
      const prop = state.propostaEscalaBruno;
      const TURNO_LBL = { manha: 'Manhã', noite: 'Noite', tarde: 'Tarde', integral: 'Integral', folga: 'Folga' };

      const propostaHtml = prop ? `
        <div class="ins-prio-mini" style="border-left-color:#3b82f6; margin-top:10px;">
          <div style="display:flex; justify-content:space-between; align-items:center; gap:6px; flex-wrap:wrap; margin-bottom:6px;">
            <span style="font-size:12px; font-weight:800; color:#60a5fa;">PRÉVIA: ${esc(dataBrCurto(prop.data_inicio))} a ${esc(dataBrCurto(prop.data_fim))}</span>
            <span style="font-size:12px; font-weight:800; color:#fbbf24;">${esc(moeda(prop.resumo?.custo_previsto_semana || 0))}</span>
          </div>
          <div style="font-size:11.5px; color:#d4d4d8; margin-bottom:8px;">
            ${esc(prop.resumo_bruno || '')} (${prop.resumo?.total_alocacoes || 0} turnos • Média ${prop.resumo?.media_por_turno || 0}/turno)
          </div>
          <div style="max-height:210px; overflow-y:auto; display:flex; flex-direction:column; gap:5px; margin-bottom:10px;">
            ${(prop.por_dia || []).map(d => `
              <div style="background:#101218; border:1px solid #262934; border-radius:8px; padding:6px 8px; font-size:11px;">
                <div style="display:flex; justify-content:space-between; font-weight:800; color:#f4f4f5; margin-bottom:2px;">
                  <span>${esc(d.label)}</span>
                  <span style="color:#fbbf24;">${esc(moeda(d.custo))}</span>
                </div>
                <div style="color:#a1a1aa;"><strong>M:</strong> ${esc((d.manha || []).join(', ') || '-')}</div>
                <div style="color:#a1a1aa;"><strong>N:</strong> ${esc((d.noite || []).join(', ') || '-')}</div>
              </div>
            `).join('')}
          </div>
          <div style="display:flex; gap:6px;">
            <button type="button" class="btn btn-gold btn-sm" style="flex:1; justify-content:center;" ${state.brunoPublicando ? 'disabled' : ''} onclick="window.InsightsModule.publicarEscalaBrunoUi()">
              <span>${state.brunoPublicando ? 'Publicando...' : 'Publicar para Equipe Confirmar'}</span>
            </button>
            <button type="button" class="btn btn-secondary btn-sm" onclick="window.InsightsModule.descartarPropostaBruno()">Descartar</button>
          </div>
        </div>
      ` : '';

      folder.innerHTML = `
        <div class="ins-folder-section">
          <div class="ins-folder-title"><i data-lucide="calendar-days"></i><span>Confirmações da Semana (${esc(dataBrCurto(escSem.data_inicio))})</span></div>
          <div class="ins-bar-row"><div class="ins-bar-head"><span>Custo previsto / Média</span><span style="color:#fbbf24;">${esc(moeda(escSem.custo_previsto_semana || 0))} • ${escSem.media_por_turno || 0}/turno</span></div></div>
          <div class="ins-bar-row"><div class="ins-bar-head"><span>Confirmados pelo funcionário</span><span style="color:#34d399;">${escSem.func_confirmados || 0}</span></div></div>
          <div class="ins-bar-row"><div class="ins-bar-head"><span>Aguardando confirmação</span><span>${escSem.func_aguardando || 0}</span></div></div>
          <div class="ins-bar-row"><div class="ins-bar-head"><span>Recusas / Imprevistos</span><span style="color:${escSem.func_recusados ? '#f87171' : '#34d399'};">${escSem.func_recusados || 0}</span></div></div>
          ${recusas.length ? `
            <div style="margin-top:8px; display:flex; flex-direction:column; gap:5px;">
              ${recusas.map(r => `
                <div style="background:rgba(239,68,68,0.12); border:1px solid rgba(239,68,68,0.35); border-radius:8px; padding:6px 8px; font-size:11.5px; color:#fecaca;">
                  <strong>${esc(r.funcionario_nome)}</strong> (${esc(dataBrCurto(r.data))} • ${esc(TURNO_LBL[r.turno] || r.turno)}): ${esc(r.motivo)}
                </div>
              `).join('')}
            </div>
          ` : ''}
        </div>

        <div class="ins-folder-section">
          <div class="ins-folder-title"><i data-lucide="cpu"></i><span>Elaborar & Publicar Escala (Bruno)</span></div>
          <div style="display:grid; grid-template-columns:1fr 90px; gap:7px; margin-bottom:7px;">
            <select id="insBrunoSemana" class="ins-qa-input" style="padding:7px 9px; font-size:12px;">
              <option value="proxima">Próxima Semana</option>
              <option value="atual">Semana Atual</option>
            </select>
            <select id="insBrunoMedia" class="ins-qa-input" style="padding:7px 9px; font-size:12px;">
              <option value="3">3,0/turno</option>
              <option value="3.5" selected>3,5/turno</option>
              <option value="4">4,0/turno</option>
            </select>
          </div>
          <input type="text" id="insBrunoObs" class="ins-qa-input" style="width:100%; padding:7px 9px; font-size:12px; margin-bottom:8px;" placeholder="Instrução opcional (ex: reforçar Sexta e Sábado à noite)">
          <button type="button" class="btn btn-gold btn-sm" style="width:100%; justify-content:center;" ${state.brunoGerando ? 'disabled' : ''} onclick="window.InsightsModule.gerarEscalaBrunoUi()">
            <i data-lucide="calendar-plus"></i>
            <span>${state.brunoGerando ? 'Bruno elaborando escala...' : 'Bruno, Elaborar Escala'}</span>
          </button>
          ${propostaHtml}
        </div>

        <div class="ins-folder-section">
          <div class="ins-folder-title"><i data-lucide="shopping-cart"></i><span>Compras & Estoque</span></div>
          <ul class="ins-list-clean">
            <li>Itens pendentes: <strong>${comp.itens_pendentes || 0}</strong> • Em falta: <strong style="color:${comp.itens_em_falta_qtd ? '#f87171' : '#34d399'};">${comp.itens_em_falta_qtd || 0}</strong></li>
            ${comp.itens_em_falta && comp.itens_em_falta.length ? `<li>${esc(comp.itens_em_falta.join(', '))}</li>` : ''}
          </ul>
        </div>
      `;
    } else {
      const saude = analise && analise.saude_geral;
      const prios = (analise && analise.prioridades_semana) || [];
      const dias = v.por_dia_semana || [];
      const maxD = Math.max(1, ...dias.map(d => d.pedidos));
      folder.innerHTML = `
        <div class="ins-folder-section">
          <div class="ins-folder-title"><i data-lucide="layout-dashboard"></i><span>Resumo Executivo</span></div>
          <div class="ins-bar-row"><div class="ins-bar-head"><span>Saúde do Negócio</span><span style="color:#fbbf24;">${saude ? saude.nota_0_100 + '/100' : 'Clique Reunião Completa'}</span></div></div>
          <div class="ins-bar-row"><div class="ins-bar-head"><span>Escala semanal prevista</span><span>${esc(moeda(escSem.custo_previsto_semana || 0))}</span></div></div>
          <div class="ins-bar-row"><div class="ins-bar-head"><span>Atrasados / Vence 7d</span><span>${esc(moeda(f.atrasado_total))} / ${esc(moeda(f.vencendo_7d_total))}</span></div></div>
        </div>
        ${prios.length ? `
          <div class="ins-folder-section">
            <div class="ins-folder-title"><i data-lucide="target"></i><span>Prioridades da Semana</span></div>
            ${prios.map(p => `
              <div class="ins-prio-mini">
                <div style="font-size:12.5px; font-weight:800;">${esc(p.titulo)}</div>
                <div style="font-size:11.5px; color:#34d399; font-weight:700;">${esc(p.impacto_estimado)}</div>
                <div style="font-size:12px; color:#d4d4d8;">${esc(p.como_executar)}</div>
              </div>
            `).join('')}
          </div>
        ` : ''}
        ${renderMemoriaSection('geral')}
        <div class="ins-folder-section">
          <div class="ins-folder-title"><i data-lucide="bar-chart-3"></i><span>Volume por Dia da Semana</span></div>
          ${dias.map(d => `
            <div class="ins-bar-row">
              <div class="ins-bar-head"><span>${esc(d.dia)}</span><span>${d.pedidos} ped. • ${esc(moeda(d.faturamento))}</span></div>
              <div class="ins-bar-track"><div class="ins-bar-fill" style="width:${Math.round((d.pedidos / maxD) * 100)}%;"></div></div>
            </div>
          `).join('')}
        </div>
      `;
    }
    refreshIcons();
  }

  async function enviarChip(idx) {
    const desk = DESKS[state.especialista] || DESKS.geral;
    const texto = desk.chips[idx];
    if (!texto) return;
    document.getElementById('inpInsPergunta').value = texto;
    await enviarPergunta();
  }

  async function enviarPergunta(e) {
    if (e) e.preventDefault();
    if (state.pensando) return;
    const inp = document.getElementById('inpInsPergunta');
    const pergunta = (inp ? inp.value : '').trim();
    if (pergunta.length < 3) return;

    const esp = state.especialista;
    const desk = DESKS[esp] || DESKS.geral;
    const historicoAnterior = state.chats[esp].slice(-6).map(m => ({ role: m.role, text: m.text }));

    state.chats[esp].push({ role: 'user', text: pergunta });
    inp.value = '';
    state.pensando = true;
    if (state.office) state.office.setThinking(esp);
    atualizarBalao(desk.nome, 'Analisando os números reais para te responder...');
    renderActiveDesk();

    const btn = document.getElementById('btnInsPerguntar');
    if (btn) btn.disabled = true;

    try {
      const { res, data } = await apiInsights('/api/admin/insights/perguntar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pergunta,
          periodo: state.periodo,
          especialista: esp,
          historico: historicoAnterior
        })
      });
      if (res.ok && data.success && data.resposta) {
        const r = data.resposta;
        if (data.gerado_por_ia === false) {
          toast('Serviço em tempo real indisponível no momento.');
        }
        if (r.fala_curta_balao) state.bubbles[esp] = r.fala_curta_balao;
        state.chats[esp].push({
          role: 'assistant',
          text: r.resposta_direta || 'Análise concluída.',
          numeros_base: r.numeros_base || [],
          proximos_passos: r.proximos_passos || [],
          texto_pronto: r.texto_pronto || ''
        });
      } else {
        state.chats[esp].push({
          role: 'assistant',
          text: data.message || 'Não consegui consultar agora. Tente novamente.'
        });
      }
    } catch (_) {
      state.chats[esp].push({
        role: 'assistant',
        text: 'Erro de conexão com o escritório.'
      });
    } finally {
      state.pensando = false;
      if (state.office) state.office.setThinking(null);
      if (btn) btn.disabled = false;
      renderActiveDesk();
    }
  }

  async function limparConversaAtualUi() {
    const esp = state.especialista;
    if (!confirm('Limpar o histórico de conversa deste especialista?')) return;
    const { res, data } = await apiInsights('/api/admin/insights/conversas/limpar', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ especialista: esp })
    });
    if (res.ok && data.success) {
      state.chats[esp] = [];
      const g = construirSaudacaoInicial(esp);
      if (g) state.chats[esp].push(g);
      renderActiveDesk();
      toast('Conversa limpa.');
    }
  }

  async function salvarMemoriaUi(e) {
    if (e) e.preventDefault();
    const inp = document.getElementById('insMemInput');
    const cat = document.getElementById('insMemCat')?.value || 'geral';
    const conteudo = (inp ? inp.value : '').trim();
    if (conteudo.length < 4) {
      toast('Escreva um fato ou regra operacional.');
      return;
    }
    const { res, data } = await apiInsights('/api/admin/insights/memoria/salvar', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ categoria: cat, conteudo })
    });
    if (res.ok && data.success) {
      state.memoriaNegocio = data.memoria || [];
      if (inp) inp.value = '';
      renderDeskFolder();
      toast(data.message || 'Fato salvo!');
    } else {
      toast(data.message || 'Erro ao salvar fato.');
    }
  }

  async function excluirMemoriaUi(id) {
    const { res, data } = await apiInsights('/api/admin/insights/memoria/excluir', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id })
    });
    if (res.ok && data.success) {
      state.memoriaNegocio = data.memoria || [];
      renderDeskFolder();
      toast('Fato removido.');
    }
  }

  function dataBrCurto(iso) {
    const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
    return m ? `${m[3]}/${m[2]}` : String(iso || '');
  }

  function somarDiasIsoLocal(iso, dias) {
    const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return '';
    const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) + Number(dias) * 86400000);
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
  }

  async function carregarCampanhasTrafego() {
    const [campRes, pesqRes] = await Promise.all([
      apiInsights(`/api/admin/insights/trafego/campanhas?_t=${Date.now()}`),
      apiInsights(`/api/admin/insights/rafael/pesquisa?_t=${Date.now()}`)
    ]);
    if (campRes.res.ok && campRes.data.success) {
      state.campanhasTrafego = campRes.data.campanhas || [];
    }
    if (pesqRes.res.ok && pesqRes.data.success) {
      state.pesquisaMercado = pesqRes.data.pesquisa || null;
    }
  }

  async function pesquisarMercadoRafaelUi() {
    if (state.pesquisaRodando) return;
    const foco = document.getElementById('insTrafFoco')?.value || 'dia_fraco';
    const observacao = (document.getElementById('insTrafObs')?.value || '').trim();
    state.pesquisaRodando = true;
    if (state.office) state.office.setThinking('marketing');
    atualizarBalao('Rafael', 'Pesquisando mercado de Teresópolis e cruzando com os dados reais...');
    renderDeskFolder();

    try {
      const { res, data } = await apiInsights('/api/admin/insights/rafael/pesquisar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ periodo: state.periodo, foco, observacao })
      });
      if (res.ok && data.success && data.pesquisa) {
        state.pesquisaMercado = data.pesquisa;
        state.bubbles.marketing = data.pesquisa.pesquisa_web_ativa
          ? 'Pesquisa de mercado em tempo real atualizada!'
          : 'Dados internos revisados (busca web indisponível no momento).';
        toast(data.message || 'Pesquisa atualizada!');
      } else {
        toast(data.message || 'Erro ao pesquisar mercado.');
      }
    } catch (_) {
      toast('Falha ao pesquisar mercado.');
    } finally {
      state.pesquisaRodando = false;
      if (state.office) state.office.setThinking(null);
      atualizarBalaoParaEspecialistaAtual();
      renderDeskFolder();
    }
  }

  async function gerarCampanhaTrafegoUi() {
    if (state.trafegoGerando) return;
    const foco = document.getElementById('insTrafFoco')?.value || 'dia_fraco';
    const plataforma = document.getElementById('insTrafPlat')?.value || 'Meta Ads (Instagram & Facebook)';
    const orcamento_diario = Number(document.getElementById('insTrafOrc')?.value || 35);
    const observacao = (document.getElementById('insTrafObs')?.value || '').trim();

    state.trafegoGerando = true;
    if (state.office) state.office.setThinking('marketing');
    atualizarBalao('Rafael', 'Pesquisando mercado e cruzando dados reais para montar a campanha...');
    renderDeskFolder();

    try {
      const { res, data } = await apiInsights('/api/admin/insights/trafego/gerar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ periodo: state.periodo, foco, plataforma, orcamento_diario, duracao_dias: 7, observacao })
      });
      if (res.ok && data.success && data.campanha) {
        if (data.pesquisa_mercado) state.pesquisaMercado = data.pesquisa_mercado;
        state.campanhasTrafego.unshift(data.campanha);
        state.bubbles.marketing = `Campanha pronta com base nos dados reais: ${data.campanha.nome_campanha}`;
        toast('Campanha de tráfego criada e salva!');
      } else {
        toast(data.message || 'Erro ao gerar campanha.');
      }
    } catch (_) {
      toast('Falha de comunicação ao gerar campanha.');
    } finally {
      state.trafegoGerando = false;
      if (state.office) state.office.setThinking(null);
      atualizarBalaoParaEspecialistaAtual();
      renderDeskFolder();
    }
  }

  async function alternarChecklistTrafego(campId, stepIdx) {
    const camp = state.campanhasTrafego.find(c => Number(c.id) === Number(campId));
    if (!camp || !Array.isArray(camp.checklist) || !camp.checklist[stepIdx]) return;
    camp.checklist[stepIdx].concluido = !camp.checklist[stepIdx].concluido;
    const { res, data } = await apiInsights('/api/admin/insights/trafego/atualizar', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: campId, checklist: camp.checklist })
    });
    if (res.ok && data.success) {
      Object.assign(camp, data.campanha);
      renderDeskFolder();
    }
  }

  async function mudarStatusCampanhaTrafego(campId, novoStatus) {
    const { res, data } = await apiInsights('/api/admin/insights/trafego/atualizar', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: campId, status: novoStatus })
    });
    if (res.ok && data.success) {
      const camp = state.campanhasTrafego.find(c => Number(c.id) === Number(campId));
      if (camp) Object.assign(camp, data.campanha);
      toast('Status da campanha atualizado.');
    }
  }

  async function excluirCampanhaTrafegoUi(campId) {
    if (!confirm('Remover esta campanha de tráfego?')) return;
    const { res, data } = await apiInsights('/api/admin/insights/trafego/excluir', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: campId })
    });
    if (res.ok && data.success) {
      state.campanhasTrafego = state.campanhasTrafego.filter(c => Number(c.id) !== Number(campId));
      renderDeskFolder();
      toast('Campanha removida.');
    }
  }

  function copiarBriefingTrafego(campId) {
    const c = state.campanhasTrafego.find(x => Number(x.id) === Number(campId));
    if (!c) return;
    const p = c.plano || {};
    const seg = p.segmentacao || {};
    const cri = (p.criativos && p.criativos[0]) || {};
    const txt = [
      `CAMPANHA: ${c.nome_campanha} (${c.plataforma})`,
      `OBJETIVO: ${c.objetivo}`,
      `ORÇAMENTO: R$ ${c.orcamento_diario}/dia x ${c.duracao_dias} dias | META: ${p.meta_retorno_pedidos || ''} pedidos`,
      `LOCAL: ${seg.localizacao || ''}`,
      `HORÁRIOS: ${seg.programacao_horarios || ''}`,
      `GRAVAR: ${cri.o_que_gravar || ''}`,
      `GANCHO 3s: ${cri.gancho_3s || ''}`,
      `HEADLINE: ${cri.headline || ''}`,
      `COPY: ${cri.texto_principal || ''}`
    ].join('\n');
    navigator.clipboard.writeText(txt).then(() => toast('Briefing de tráfego copiado!')).catch(() => {});
  }

  async function gerarEscalaBrunoUi() {
    if (state.brunoGerando) return;
    const modoSem = document.getElementById('insBrunoSemana')?.value || 'proxima';
    const media_alvo = Number(document.getElementById('insBrunoMedia')?.value || 3.5);
    const instrucoes = (document.getElementById('insBrunoObs')?.value || '').trim();

    const segAtual = state.metricas?.equipe?.escala_semana_atual?.data_inicio || '';
    const data_inicio = (modoSem === 'atual' && segAtual)
      ? segAtual
      : (segAtual ? somarDiasIsoLocal(segAtual, 7) : undefined);

    state.brunoGerando = true;
    if (state.office) state.office.setThinking('operacao');
    atualizarBalao('Bruno', 'Montando a escala de 2 turnos por disponibilidade...');
    renderDeskFolder();

    try {
      const { res, data } = await apiInsights('/api/admin/insights/bruno/gerar-escala', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ data_inicio, media_alvo, instrucoes })
      });
      if (res.ok && data.success && data.proposta) {
        state.propostaEscalaBruno = data.proposta;
        state.bubbles.operacao = `Prévia pronta: ${data.proposta.resumo?.total_alocacoes || 0} turnos (${moeda(data.proposta.resumo?.custo_previsto_semana || 0)})`;
        toast('Prévia da escala gerada pelo Bruno!');
      } else {
        toast(data.message || 'Erro ao elaborar escala.');
      }
    } catch (_) {
      toast('Falha ao elaborar escala.');
    } finally {
      state.brunoGerando = false;
      if (state.office) state.office.setThinking(null);
      atualizarBalaoParaEspecialistaAtual();
      renderDeskFolder();
    }
  }

  async function publicarEscalaBrunoUi() {
    const prop = state.propostaEscalaBruno;
    if (!prop || state.brunoPublicando) return;
    if (!confirm(`Publicar esta escala de ${dataBrCurto(prop.data_inicio)} a ${dataBrCurto(prop.data_fim)} (${moeda(prop.resumo?.custo_previsto_semana || 0)}) para a equipe confirmar no /funcionario?`)) {
      return;
    }

    state.brunoPublicando = true;
    if (state.office) state.office.setThinking('operacao');
    renderDeskFolder();

    try {
      const { res, data } = await apiInsights('/api/admin/insights/bruno/publicar-escala', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          data_inicio: prop.data_inicio,
          alocacoes: prop.alocacoes,
          substituir_semana: true
        })
      });
      if (res.ok && data.success) {
        state.propostaEscalaBruno = null;
        state.bubbles.operacao = 'Escala publicada! Equipe já pode confirmar no app.';
        toast(data.message || 'Escala publicada com sucesso!');
        await carregarDashboard();
      } else {
        toast(data.message || 'Erro ao publicar escala.');
      }
    } catch (_) {
      toast('Erro ao publicar escala.');
    } finally {
      state.brunoPublicando = false;
      if (state.office) state.office.setThinking(null);
      atualizarBalaoParaEspecialistaAtual();
      renderDeskFolder();
    }
  }

  function descartarPropostaBruno() {
    state.propostaEscalaBruno = null;
    renderDeskFolder();
  }

  function copiarTextoPronto(idx) {
    const el = document.getElementById(`insReadyTxt_${idx}`);
    if (!el) return;
    navigator.clipboard.writeText(el.textContent || '').then(() => toast('Texto copiado!')).catch(() => {});
  }

  function logout() {
    localStorage.removeItem('adminSession');
    sessionStorage.removeItem('financeiro_unlocked');
    sessionStorage.removeItem('admin_financeiro_pass');
    verificarSessaoAdmin();
    toast('Sessão encerrada.');
  }

  window.InsightsModule = {
    realizarLoginAdmin,
    autenticarSenha,
    selecionarPeriodo,
    selecionarEspecialista,
    gerarAnalise,
    enviarChip,
    enviarPergunta,
    limparConversaAtualUi,
    salvarMemoriaUi,
    excluirMemoriaUi,
    copiarTextoPronto,
    pesquisarMercadoRafaelUi,
    gerarCampanhaTrafegoUi,
    alternarChecklistTrafego,
    mudarStatusCampanhaTrafego,
    excluirCampanhaTrafegoUi,
    copiarBriefingTrafego,
    gerarEscalaBrunoUi,
    publicarEscalaBrunoUi,
    descartarPropostaBruno,
    logout
  };

  document.addEventListener('DOMContentLoaded', () => {
    refreshIcons();
    verificarSessaoAdmin();
  });
})();
