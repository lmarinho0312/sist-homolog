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
        'Qual o saldo real de boletos e equipe para pagar agora?',
        'Onde posso cortar desperdício sem afetar a operação?',
        'Quanto precisamos faturar nesta semana para sobrar caixa?'
      ]
    },
    marketing: {
      id: 'marketing',
      nome: 'Rafael',
      curto: 'Rafael • Marketing',
      cargo: 'Estrategista de Marketing & Vendas',
      chips: [
        'Crie uma promoção pronta para o dia mais fraco da semana',
        'Escreva um texto curto para migrar cliente do iFood para o site',
        'Como subir o ticket médio usando os itens que mais saem?'
      ]
    },
    operacao: {
      id: 'operacao',
      nome: 'Bruno',
      curto: 'Bruno • Operação',
      cargo: 'Chefe de Operação & Escala',
      chips: [
        'Como está o custo e a média da nossa escala nesta semana?',
        'Tem algum turno com gente sobrando ou faltando?',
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

  function getSenha() {
    return sessionStorage.getItem('admin_financeiro_pass') || '';
  }

  function isUnlocked() {
    return sessionStorage.getItem('financeiro_unlocked') === 'true' && Boolean(getSenha());
  }

  async function apiInsights(url, options = {}) {
    const headers = new Headers(options.headers || {});
    headers.set('X-Financeiro-Pass', getSenha());
    headers.set('X-Insights-Pass', getSenha());
    const res = await fetch(url, { ...options, headers });
    const data = await res.json().catch(() => ({}));
    if (res.status === 403 && data && data.locked) {
      sessionStorage.removeItem('financeiro_unlocked');
      sessionStorage.removeItem('admin_financeiro_pass');
      verificarDesbloqueio();
    }
    return { res, data };
  }

  function verificarSessaoAdmin() {
    const overlay = document.getElementById('insAdminAuthOverlay');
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
          : `Pronto para planejar as campanhas. Nos ${m.periodo_label.toLowerCase()}, registramos ${v.total_pedidos || 0} pedidos (ticket médio de ${moeda(v.ticket_medio)}). Estimo ${moeda(v.comissao_marketplaces_estimada)} indo para comissões de apps — nosso maior potencial está em puxar pedidos em ${diaFraco.dia} e converter clientes para o CardápioWeb.`,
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
          : `Estou de olho na escala e nas compras. Nesta semana (${escSem.data_inicio || ''} a ${escSem.data_fim || ''}), temos ${escSem.total_alocacoes || 0} alocações em 2 turnos (média de ${escSem.media_por_turno || 0} pessoas/turno), com previsão de ${moeda(escSem.custo_previsto_semana || 0)} (${escSem.turnos_pagos || 0} turnos remunerados e ${escSem.pendentes_qtd || 0} presenças para confirmar). No estoque, há ${comp.itens_em_falta_qtd || 0} item(ns) marcado(s) em falta.`,
        numeros_base: [
          `Escala semana: ${escSem.total_alocacoes || 0} turnos (${moeda(escSem.custo_previsto_semana || 0)})`,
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

    // Recriar saudação inicial se chat do especialista ainda estiver vazio
    Object.keys(DESKS).forEach(k => {
      if (!state.chats[k].length) {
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
      if (res.ok && data.success) {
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
        toast(data.message || 'Erro ao gerar análise.');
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
      const mAi = analise && analise.marketing;
      const canais = v.por_canal || [];
      const maxC = Math.max(1, ...canais.map(c => c.pedidos));
      const itens = v.top_itens || [];
      folder.innerHTML = `
        <div class="ins-folder-section">
          <div class="ins-folder-title"><i data-lucide="megaphone"></i><span>Canais & Comissões Est.</span></div>
          ${canais.map(c => `
            <div class="ins-bar-row">
              <div class="ins-bar-head"><span>${esc(c.canal)} (${c.pedidos})</span><span>${esc(moeda(c.faturamento))}</span></div>
              <div class="ins-bar-track"><div class="ins-bar-fill" style="width:${Math.round((c.pedidos / maxC) * 100)}%;"></div></div>
            </div>
          `).join('')}
          <div style="font-size:12px; color:#fbbf24; font-weight:700; margin-top:6px;">
            Comissão estimada apps: ${esc(moeda(v.comissao_marketplaces_estimada))}
          </div>
        </div>
        <div class="ins-folder-section">
          <div class="ins-folder-title"><i data-lucide="utensils"></i><span>Top Itens do Cardápio</span></div>
          ${itens.length ? `<ul class="ins-list-clean">${itens.slice(0, 6).map(i => `<li><strong>${esc(i.nome)}</strong> (${i.qtd} un.)</li>`).join('')}</ul>` : '<p style="font-size:12px; color:#71717a; margin:0;">Sem detalhamento no período.</p>'}
        </div>
        ${mAi && mAi.campanhas_prontas && mAi.campanhas_prontas.length ? `
          <div class="ins-folder-section">
            <div class="ins-folder-title"><i data-lucide="sparkles"></i><span>Campanhas Sugeridas</span></div>
            ${mAi.campanhas_prontas.map(c => `
              <div class="ins-prio-mini">
                <div style="font-size:12.5px; font-weight:800;">${esc(c.titulo)}</div>
                <div style="font-size:11.5px; color:#fbbf24;">${esc(c.quando_rodar)}</div>
                <div style="font-size:12px; color:#d4d4d8; margin-top:3px;">${esc(c.oferta)}</div>
              </div>
            `).join('')}
          </div>
        ` : ''}
      `;
    } else if (esp === 'operacao') {
      const equipeNomes = eq.equipe_nomes || [];
      folder.innerHTML = `
        <div class="ins-folder-section">
          <div class="ins-folder-title"><i data-lucide="calendar-days"></i><span>Escala da Semana (${esc(String(escSem.data_inicio || '').slice(5).split('-').reverse().join('/'))})</span></div>
          <div class="ins-bar-row"><div class="ins-bar-head"><span>Custo previsto</span><span style="color:#fbbf24;">${esc(moeda(escSem.custo_previsto_semana || 0))}</span></div></div>
          <div class="ins-bar-row"><div class="ins-bar-head"><span>Alocações / Média</span><span>${escSem.total_alocacoes || 0} turnos (${escSem.media_por_turno || 0}/turno)</span></div></div>
          <div class="ins-bar-row"><div class="ins-bar-head"><span>Confirmados / Pendentes</span><span>${escSem.confirmados_qtd || 0} conf. • ${escSem.pendentes_qtd || 0} pend.</span></div></div>
          <div class="ins-bar-row"><div class="ins-bar-head"><span>Tempo médio de entrega</span><span>${v.tempo_medio_entrega_min !== null ? v.tempo_medio_entrega_min + ' min' : 'N/D'}</span></div></div>
        </div>
        <div class="ins-folder-section">
          <div class="ins-folder-title"><i data-lucide="shopping-cart"></i><span>Compras & Estoque</span></div>
          <ul class="ins-list-clean">
            <li>Itens pendentes na lista: <strong>${comp.itens_pendentes || 0}</strong></li>
            <li>Em falta: <strong style="color:${comp.itens_em_falta_qtd ? '#f87171' : '#34d399'};">${comp.itens_em_falta_qtd || 0}</strong></li>
            ${comp.itens_em_falta && comp.itens_em_falta.length ? `<li>${esc(comp.itens_em_falta.join(', '))}</li>` : ''}
          </ul>
        </div>
        <div class="ins-folder-section">
          <div class="ins-folder-title"><i data-lucide="users"></i><span>Equipe Ativa (${equipeNomes.length})</span></div>
          <ul class="ins-list-clean">
            ${equipeNomes.map(f => `<li><strong>${esc(f.nome)}</strong> — ${f.valor_diaria > 0 ? esc(moeda(f.valor_diaria)) + '/turno' : 'Sócio (R$ 0)'}</li>`).join('')}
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
    copiarTextoPronto,
    logout
  };

  document.addEventListener('DOMContentLoaded', () => {
    refreshIcons();
    verificarSessaoAdmin();
  });
})();
