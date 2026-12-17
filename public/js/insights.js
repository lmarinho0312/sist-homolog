(function () {
  'use strict';

  const state = {
    periodo: '30d',
    tab: 'geral',
    metricas: null,
    relatorio: null,
    historico: [],
    gerando: false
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
    el._timer = setTimeout(() => el.classList.remove('show'), 2800);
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
          if (lbl) lbl.textContent = `Portal Executivo Restrito • ${adm.nome || adm.usuario}`;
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
      btn.textContent = 'ENTRAR NO PORTAL';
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
    btn.textContent = 'Verificando...';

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
      btn.textContent = 'Desbloquear Insights';
    }
  }

  async function carregarDashboard() {
    const lbl = document.getElementById('lblInsUltimaAtualizacao');
    if (lbl) lbl.textContent = 'Atualizando métricas reais...';

    const { res, data } = await apiInsights(`/api/admin/insights/dashboard?periodo=${encodeURIComponent(state.periodo)}&_t=${Date.now()}`);
    if (!res.ok || !data.success) return;

    state.metricas = data.metricas;
    state.relatorio = data.ultimo_relatorio || null;
    state.historico = data.historico_relatorios || [];

    if (lbl) {
      lbl.textContent = state.relatorio
        ? `Última análise salva: ${dataHoraBr(state.relatorio.criado_em)}`
        : 'Métricas reais carregadas — clique em Gerar Nova Análise';
    }

    renderKpis();
    renderTabBody();
  }

  async function gerarAnalise() {
    if (state.gerando) return;
    state.gerando = true;
    const btn = document.getElementById('btnGerarAnaliseTop');
    const origHtml = btn ? btn.innerHTML : '';
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = '<span>Analisando dados...</span>';
    }

    try {
      const { res, data } = await apiInsights('/api/admin/insights/gerar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ periodo: state.periodo })
      });
      if (res.ok && data.success) {
        state.metricas = data.metricas;
        state.relatorio = data.relatorio;
        const lbl = document.getElementById('lblInsUltimaAtualizacao');
        if (lbl && state.relatorio) lbl.textContent = `Análise gerada em ${dataHoraBr(state.relatorio.criado_em)}`;
        toast('Análise estratégica atualizada!');
        renderKpis();
        renderTabBody();
      } else {
        toast(data.message || 'Não foi possível gerar análise agora.');
      }
    } catch (_) {
      toast('Falha de comunicação ao gerar análise.');
    } finally {
      state.gerando = false;
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = origHtml;
      }
      refreshIcons();
    }
  }

  function selecionarPeriodo(p) {
    state.periodo = p;
    document.querySelectorAll('#insPeriodPills .ins-pill').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.periodo === p);
    });
    carregarDashboard();
  }

  function selecionarTab(t) {
    state.tab = t;
    document.querySelectorAll('.ins-tab-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.tab === t);
    });
    renderTabBody();
  }

  function renderKpis() {
    const m = state.metricas;
    const el = document.getElementById('insKpisContainer');
    if (!m || !el) return;

    const v = m.vendas || {};
    const f = m.financeiro || {};
    const luc = m.lucratividade || {};
    const saude = state.relatorio && state.relatorio.analise && state.relatorio.analise.saude_geral;

    el.innerHTML = `
      <div class="ins-kpi gold">
        <div class="ins-kpi-lbl">Faturamento Mapeado</div>
        <div class="ins-kpi-val">${esc(moeda(v.faturamento_bruto))}</div>
        <div class="ins-kpi-sub">${v.total_pedidos || 0} pedido(s) • Ticket ${esc(moeda(v.ticket_medio))}</div>
      </div>
      <div class="ins-kpi red">
        <div class="ins-kpi-lbl">Custos Mapeados</div>
        <div class="ins-kpi-val">${esc(moeda(luc.custo_total_mapeado))}</div>
        <div class="ins-kpi-sub">Boletos + Entregas + Equipe</div>
      </div>
      <div class="ins-kpi green">
        <div class="ins-kpi-lbl">Resultado Operacional Est.</div>
        <div class="ins-kpi-val" style="color:${Number(luc.resultado_operacional_estimado || 0) >= 0 ? '#34d399' : '#f87171'};">
          ${esc(moeda(luc.resultado_operacional_estimado))}
        </div>
        <div class="ins-kpi-sub">Margem est.: ${luc.margem_estimada_pct !== null ? luc.margem_estimada_pct + '%' : 'N/D'} • Atrasados: ${f.atrasado_qtd || 0}</div>
      </div>
      <div class="ins-kpi blue">
        <div class="ins-kpi-lbl">Índice de Saúde</div>
        <div class="ins-kpi-val">${saude ? `${saude.nota_0_100}/100` : '--'}</div>
        <div class="ins-kpi-sub">${esc(saude ? saude.classificacao : 'Gere a análise para pontuar')}</div>
      </div>
    `;
  }

  function renderLista(arr, emptyText) {
    if (!Array.isArray(arr) || !arr.length) {
      return `<p style="font-size:12.5px; color:#71717a; margin:0;">${esc(emptyText || 'Sem registros.')}</p>`;
    }
    return `<ul class="ins-list-clean">${arr.map(it => `<li>${esc(it)}</li>`).join('')}</ul>`;
  }

  function renderTabBody() {
    const el = document.getElementById('insTabBody');
    const m = state.metricas;
    if (!el || !m) return;

    const analise = (state.relatorio && state.relatorio.analise) || null;
    const promptCta = !analise
      ? `<div class="ins-banner-alerta">
           <i data-lucide="sparkles" style="width:18px; height:18px; flex-shrink:0;"></i>
           <div>
             <strong>Pronto para diagnóstico inteligente:</strong> Os números reais abaixo já foram coletados. Clique em <strong>Gerar Nova Análise</strong> no topo para produzir planos detalhados para Financeiro, Marketing e Equipe.
           </div>
         </div>`
      : '';

    if (state.tab === 'geral') {
      const saude = analise && analise.saude_geral;
      const prios = (analise && analise.prioridades_semana) || [];
      const canais = (m.vendas && m.vendas.por_canal) || [];
      const maxPedidosCanal = Math.max(1, ...canais.map(c => c.pedidos));
      const diasSem = (m.vendas && m.vendas.por_dia_semana) || [];
      const maxDia = Math.max(1, ...diasSem.map(d => d.pedidos));

      el.innerHTML = `
        ${promptCta}
        ${saude ? `
          <div class="ins-banner-alerta">
            <i data-lucide="alert-circle" style="width:18px; height:18px; flex-shrink:0; color:#f59e0b;"></i>
            <div>
              <div style="font-weight:800; color:#fbbf24; margin-bottom:4px;">${esc(saude.classificacao)} (Nota ${saude.nota_0_100}/100)</div>
              <div style="color:#f4f4f5; margin-bottom:6px;">${esc(saude.resumo_executivo)}</div>
              <div style="font-size:12px; color:#fcd34d;"><strong>Foco imediato:</strong> ${esc(saude.alerta_principal)}</div>
            </div>
          </div>
        ` : ''}

        ${prios.length ? `
          <div class="ins-card" style="margin-bottom:16px;">
            <div class="ins-card-title"><i data-lucide="target"></i><span>Prioridades da Semana para Lucratividade</span></div>
            <div class="ins-grid-3">
              ${prios.map(p => `
                <div class="ins-prio-card">
                  <div style="display:flex; justify-content:space-between; gap:6px; flex-wrap:wrap;">
                    <span class="ins-tag">${esc(p.pilar)}</span>
                    <span class="ins-tag ${String(p.urgencia).toLowerCase() === 'alta' ? 'alta' : ''}">${esc(p.urgencia)}</span>
                  </div>
                  <div style="font-size:14px; font-weight:800; color:#f4f4f5; margin-top:4px;">${esc(p.titulo)}</div>
                  <div style="font-size:12px; color:#34d399; font-weight:700;">Impacto: ${esc(p.impacto_estimado)}</div>
                  <div style="font-size:12.5px; color:#d4d4d8; line-height:1.45;">${esc(p.como_executar)}</div>
                </div>
              `).join('')}
            </div>
          </div>
        ` : ''}

        <div class="ins-grid-2">
          <div class="ins-card">
            <div class="ins-card-title"><i data-lucide="pie-chart"></i><span>Mix de Canais & Comissão Estimada Apps</span></div>
            ${canais.map(c => `
              <div class="ins-bar-row">
                <div class="ins-bar-head">
                  <span>${esc(c.canal)} (${c.pedidos} ped. • ${c.pct_pedidos}%)</span>
                  <span>${esc(moeda(c.faturamento))}</span>
                </div>
                <div class="ins-bar-track"><div class="ins-bar-fill" style="width:${Math.round((c.pedidos / maxPedidosCanal) * 100)}%;"></div></div>
              </div>
            `).join('')}
            <div style="margin-top:12px; font-size:12px; color:#9ca3af;">
              Comissão estimada em marketplaces no período: <strong style="color:#fbbf24;">${esc(moeda(m.vendas.comissao_marketplaces_estimada))}</strong>
            </div>
          </div>

          <div class="ins-card">
            <div class="ins-card-title"><i data-lucide="bar-chart-3"></i><span>Volume de Pedidos por Dia da Semana</span></div>
            ${diasSem.map(d => `
              <div class="ins-bar-row">
                <div class="ins-bar-head">
                  <span>${esc(d.dia)}</span>
                  <span>${d.pedidos} pedido(s) • ${esc(moeda(d.faturamento))}</span>
                </div>
                <div class="ins-bar-track"><div class="ins-bar-fill" style="width:${Math.round((d.pedidos / maxDia) * 100)}%;"></div></div>
              </div>
            `).join('')}
          </div>
        </div>
      `;
    } else if (state.tab === 'financeiro') {
      const finAi = (analise && analise.financeiro) || null;
      const fin = m.financeiro || {};
      const luc = m.lucratividade || {};
      const cats = fin.por_categoria || [];
      const maxCat = Math.max(1, ...cats.map(c => c.total));

      el.innerHTML = `
        ${promptCta}
        ${finAi ? `
          <div class="ins-card" style="margin-bottom:16px;">
            <div class="ins-card-title"><i data-lucide="wallet"></i><span>Diagnóstico Financeiro Executivo</span></div>
            <p style="font-size:13.5px; color:#f4f4f5; line-height:1.5; margin:0 0 12px;">${esc(finAi.diagnostico)}</p>
            <div class="ins-grid-2" style="margin-bottom:0;">
              <div>
                <div style="font-size:12px; font-weight:800; color:#fbbf24; margin-bottom:6px;">INDICADORES-CHAVE</div>
                ${renderLista(finAi.indicadores_chave)}
              </div>
              <div>
                <div style="font-size:12px; font-weight:800; color:#fca5a5; margin-bottom:6px;">ALERTAS DE CAIXA</div>
                ${renderLista(finAi.alertas)}
              </div>
            </div>
          </div>

          <div class="ins-card" style="margin-bottom:16px;">
            <div class="ins-card-title"><i data-lucide="trending-up"></i><span>Plano de Lucratividade & Economia</span></div>
            <div class="ins-grid-2" style="margin-bottom:0;">
              ${(finAi.acoes_lucratividade || []).map(a => `
                <div class="ins-prio-card">
                  <div style="font-size:14px; font-weight:800;">${esc(a.titulo)}</div>
                  <div style="font-size:12px; color:#34d399; font-weight:700;">Ganho est.: ${esc(a.economia_ou_ganho)}</div>
                  <div style="font-size:12.5px; color:#d4d4d8;">${esc(a.descricao)}</div>
                </div>
              `).join('')}
            </div>
          </div>
        ` : ''}

        <div class="ins-grid-2">
          <div class="ins-card">
            <div class="ins-card-title"><i data-lucide="layers"></i><span>Composição de Custos Mapeados</span></div>
            <div class="ins-bar-row">
              <div class="ins-bar-head"><span>Boletos / Fornecedores no período</span><span>${esc(moeda(luc.custo_boletos_fornecedores))}</span></div>
            </div>
            <div class="ins-bar-row">
              <div class="ins-bar-head"><span>Entregadores (taxas repasse)</span><span>${esc(moeda(luc.custo_entregas_motoboys))}</span></div>
            </div>
            <div class="ins-bar-row">
              <div class="ins-bar-head"><span>Equipe (diárias lançadas)</span><span>${esc(moeda(luc.custo_equipe_diarias))}</span></div>
            </div>
            <div style="border-top:1px solid #272a33; margin-top:10px; padding-top:10px; display:flex; justify-content:space-between; font-weight:800; color:#fbbf24;">
              <span>Atrasado: ${esc(moeda(fin.atrasado_total))}</span>
              <span>Vence 7d: ${esc(moeda(fin.vencendo_7d_total))}</span>
            </div>
          </div>

          <div class="ins-card">
            <div class="ins-card-title"><i data-lucide="receipt"></i><span>Contas a Pagar por Categoria</span></div>
            ${cats.length ? cats.map(c => `
              <div class="ins-bar-row">
                <div class="ins-bar-head"><span>${esc(c.categoria)} (${c.qtd})</span><span>${esc(moeda(c.total))}</span></div>
                <div class="ins-bar-track"><div class="ins-bar-fill" style="width:${Math.round((c.total / maxCat) * 100)}%;"></div></div>
              </div>
            `).join('') : '<p style="font-size:12.5px; color:#71717a; margin:0;">Sem contas registradas neste período.</p>'}
          </div>
        </div>
      `;
    } else if (state.tab === 'marketing') {
      const mktAi = (analise && analise.marketing) || null;
      const itens = (m.vendas && m.vendas.top_itens) || [];
      const bairros = (m.vendas && m.vendas.top_bairros) || [];

      el.innerHTML = `
        ${promptCta}
        ${mktAi ? `
          <div class="ins-card" style="margin-bottom:16px;">
            <div class="ins-card-title"><i data-lucide="megaphone"></i><span>Diagnóstico de Marketing & Aquisição</span></div>
            <p style="font-size:13.5px; color:#f4f4f5; line-height:1.5; margin:0 0 12px;">${esc(mktAi.diagnostico)}</p>
            <div class="ins-grid-2" style="margin-bottom:0;">
              <div>
                <div style="font-size:12px; font-weight:800; color:#fbbf24; margin-bottom:6px;">MIGRAÇÃO PARA CANAL PRÓPRIO</div>
                ${renderLista(mktAi.canais_e_migracao)}
              </div>
              <div>
                <div style="font-size:12px; font-weight:800; color:#60a5fa; margin-bottom:6px;">OPORTUNIDADES EM DIAS/HORÁRIOS FRACOS</div>
                ${renderLista(mktAi.horarios_e_dias_fracos)}
              </div>
            </div>
          </div>

          <div class="ins-card" style="margin-bottom:16px;">
            <div class="ins-card-title"><i data-lucide="sparkles"></i><span>Campanhas Prontas para Rodar</span></div>
            <div class="ins-grid-2" style="margin-bottom:0;">
              ${(mktAi.campanhas_prontas || []).map((c, idx) => `
                <div class="ins-prio-card">
                  <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
                    <span class="ins-tag green">${esc(c.quando_rodar)}</span>
                    <button type="button" class="btn btn-secondary btn-sm" onclick="window.InsightsModule.copiarCampanha(${idx})">
                      <i data-lucide="copy"></i><span>Copiar Texto</span>
                    </button>
                  </div>
                  <div style="font-size:14px; font-weight:800; margin-top:4px;">${esc(c.titulo)}</div>
                  <div style="font-size:12px; color:#a1a1aa;"><strong>Oferta:</strong> ${esc(c.oferta)}</div>
                  <div class="ins-campanha-copy" id="insCampanhaTxt_${idx}">${esc(c.texto_pronto_whatsapp_insta)}</div>
                </div>
              `).join('')}
            </div>
          </div>
        ` : ''}

        <div class="ins-grid-2">
          <div class="ins-card">
            <div class="ins-card-title"><i data-lucide="utensils"></i><span>Itens Mais Pedidos no Período</span></div>
            ${itens.length ? `<ul class="ins-list-clean">${itens.map(i => `<li><strong>${esc(i.nome)}</strong> — ${i.qtd} un. (${esc(moeda(i.receita))})</li>`).join('')}</ul>` : '<p style="font-size:12.5px; color:#71717a; margin:0;">Sem detalhamento de itens no período.</p>'}
          </div>
          <div class="ins-card">
            <div class="ins-card-title"><i data-lucide="map-pin"></i><span>Top Bairros por Volume</span></div>
            ${bairros.length ? `<ul class="ins-list-clean">${bairros.map(b => `<li><strong>${esc(b.bairro)}</strong> — ${b.pedidos} entrega(s) • taxa média ${esc(moeda(b.taxa_media))}</li>`).join('')}</ul>` : '<p style="font-size:12.5px; color:#71717a; margin:0;">Sem bairros mapeados no período.</p>'}
          </div>
        </div>
      `;
    } else if (state.tab === 'operacao') {
      const opAi = (analise && analise.operacao_equipe) || null;
      const eq = m.equipe || {};
      const comp = m.compras || {};

      el.innerHTML = `
        ${promptCta}
        ${opAi ? `
          <div class="ins-card" style="margin-bottom:16px;">
            <div class="ins-card-title"><i data-lucide="users"></i><span>Diagnóstico Operacional & Equipe</span></div>
            <p style="font-size:13.5px; color:#f4f4f5; line-height:1.5; margin:0 0 12px;">${esc(opAi.diagnostico)}</p>
            <div class="ins-grid-3" style="margin-bottom:0;">
              <div class="ins-prio-card">
                <div style="font-size:12px; font-weight:800; color:#fbbf24;">ESCALA & EQUIPE</div>
                ${renderLista(opAi.escala_e_produtividade)}
              </div>
              <div class="ins-prio-card">
                <div style="font-size:12px; font-weight:800; color:#60a5fa;">ENTREGAS & LOGÍSTICA</div>
                ${renderLista(opAi.entregas_e_logistica)}
              </div>
              <div class="ins-prio-card">
                <div style="font-size:12px; font-weight:800; color:#34d399;">ESTOQUE & COMPRAS</div>
                ${renderLista(opAi.estoque_e_compras)}
              </div>
            </div>
          </div>
        ` : ''}

        <div class="ins-grid-2">
          <div class="ins-card">
            <div class="ins-card-title"><i data-lucide="calendar-days"></i><span>Resumo de Equipe & Diárias</span></div>
            <ul class="ins-list-clean">
              <li>Colaboradores ativos cadastrados: <strong>${eq.funcionarios_ativos || 0}</strong></li>
              <li>Diárias lançadas no período: <strong>${eq.diarias_periodo_qtd || 0}</strong> (${esc(moeda(eq.custo_diarias_periodo))})</li>
              <li>Saldo total em aberto com equipe: <strong style="color:#fbbf24;">${esc(moeda(eq.a_pagar_geral_equipe))}</strong></li>
              <li>Alocações programadas próximos 7 dias: <strong>${eq.escala_proximos_7d_alocacoes || 0}</strong></li>
            </ul>
          </div>
          <div class="ins-card">
            <div class="ins-card-title"><i data-lucide="shopping-cart"></i><span>Compras & Insumos em Alerta</span></div>
            <ul class="ins-list-clean">
              <li>Itens pendentes na lista de compras: <strong>${comp.itens_pendentes || 0}</strong></li>
              <li>Itens marcados em falta: <strong style="color:${comp.itens_em_falta_qtd ? '#f87171' : '#34d399'};">${comp.itens_em_falta_qtd || 0}</strong></li>
              ${comp.itens_em_falta && comp.itens_em_falta.length ? `<li>Em falta: <strong>${esc(comp.itens_em_falta.join(', '))}</strong></li>` : ''}
            </ul>
          </div>
        </div>
      `;
    }
    refreshIcons();
  }

  function copiarCampanha(idx) {
    const el = document.getElementById(`insCampanhaTxt_${idx}`);
    if (!el) return;
    navigator.clipboard.writeText(el.textContent || '').then(() => toast('Texto copiado!')).catch(() => {});
  }

  function perguntarRapido(texto) {
    const inp = document.getElementById('inpInsPergunta');
    if (inp) inp.value = texto;
    enviarPergunta();
  }

  async function enviarPergunta(e) {
    if (e) e.preventDefault();
    const inp = document.getElementById('inpInsPergunta');
    const box = document.getElementById('insQaRespostaBox');
    const btn = document.getElementById('btnInsPerguntar');
    const pergunta = (inp ? inp.value : '').trim();
    if (!pergunta) return;

    btn.disabled = true;
    box.style.display = 'block';
    box.innerHTML = '<p style="font-size:13px; color:#9ca3af;">Analisando números do negócio...</p>';

    try {
      const { res, data } = await apiInsights('/api/admin/insights/perguntar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pergunta, periodo: state.periodo })
      });
      if (res.ok && data.success && data.resposta) {
        const r = data.resposta;
        box.innerHTML = `
          <div class="ins-prio-card" style="border-left-color:#10b981;">
            <div style="font-size:13.5px; color:#f4f4f5; line-height:1.55; white-space:pre-line;">${esc(r.resposta_direta)}</div>
            ${r.numeros_base && r.numeros_base.length ? `<div style="margin-top:8px;"><strong style="font-size:11.5px; color:#fbbf24;">DADOS-BASE:</strong>${renderLista(r.numeros_base)}</div>` : ''}
            ${r.proximos_passos && r.proximos_passos.length ? `<div style="margin-top:8px;"><strong style="font-size:11.5px; color:#34d399;">PRÓXIMOS PASSOS:</strong>${renderLista(r.proximos_passos)}</div>` : ''}
          </div>
        `;
      } else {
        box.innerHTML = `<p style="font-size:13px; color:#f87171;">${esc(data.message || 'Erro ao consultar.')}</p>`;
      }
    } catch (_) {
      box.innerHTML = '<p style="font-size:13px; color:#f87171;">Erro de conexão ao consultar.</p>';
    } finally {
      btn.disabled = false;
    }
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
    selecionarTab,
    gerarAnalise,
    copiarCampanha,
    perguntarRapido,
    enviarPergunta,
    logout
  };

  document.addEventListener('DOMContentLoaded', () => {
    refreshIcons();
    verificarSessaoAdmin();
  });
})();
