(function () {
  'use strict';

  const BANCOS_APP_LINKS = [
    {
      key: 'inter',
      nome: 'Banco Inter',
      cor: '#ff7a00',
      androidPkg: 'br.com.intermedium',
      iosUrl: 'https://bancointer.onelink.me/',
      webUrl: 'https://internetbanking.bancointer.com.br/'
    },
    {
      key: 'nubank',
      nome: 'Nubank',
      cor: '#820ad1',
      androidPkg: 'com.nu.production',
      iosUrl: 'nubank://',
      webUrl: 'https://app.nubank.com.br/'
    },
    {
      key: 'itau',
      nome: 'Itaú',
      cor: '#ec7000',
      androidPkg: 'com.itau',
      iosUrl: 'itau://',
      webUrl: 'https://www.itau.com.br/'
    },
    {
      key: 'bradesco',
      nome: 'Bradesco',
      cor: '#cc092f',
      androidPkg: 'com.bradesco',
      iosUrl: 'bradesco://',
      webUrl: 'https://banco.bradesco/'
    },
    {
      key: 'bb',
      nome: 'Banco do Brasil',
      cor: '#f8d117',
      androidPkg: 'br.com.bb.android',
      iosUrl: 'bb://',
      webUrl: 'https://www2.bancodobrasil.com.br/'
    },
    {
      key: 'santander',
      nome: 'Santander',
      cor: '#ec0000',
      androidPkg: 'com.santander.app',
      iosUrl: 'santanderbrasil://',
      webUrl: 'https://www.santander.com.br/'
    },
    {
      key: 'caixa',
      nome: 'Caixa',
      cor: '#005ca9',
      androidPkg: 'br.com.gabba.Caixa',
      iosUrl: 'caixa://',
      webUrl: 'https://internetbanking.caixa.gov.br/'
    },
    {
      key: 'c6',
      nome: 'C6 Bank',
      cor: '#242424',
      androidPkg: 'com.c6bank.app',
      iosUrl: 'c6bank://',
      webUrl: 'https://www.c6bank.com.br/'
    },
    {
      key: 'cora',
      nome: 'Cora PJ',
      cor: '#fe3e6d',
      androidPkg: 'com.cora.app',
      iosUrl: 'cora://',
      webUrl: 'https://web.cora.com.br/'
    },
    {
      key: 'sicoob',
      nome: 'Sicoob',
      cor: '#003641',
      androidPkg: 'br.com.sicoobnet.mobile',
      iosUrl: 'sicoob://',
      webUrl: 'https://www.sicoob.com.br/'
    },
    {
      key: 'sicredi',
      nome: 'Sicredi',
      cor: '#3fa110',
      androidPkg: 'br.com.sicredi.app',
      iosUrl: 'sicredi://',
      webUrl: 'https://www.sicredi.com.br/'
    },
    {
      key: 'btg',
      nome: 'BTG Pactual',
      cor: '#193b68',
      androidPkg: 'com.btg.pactual.banking',
      iosUrl: 'btgbanking://',
      webUrl: 'https://banking.btgpactual.com/'
    },
    {
      key: 'mercadopago',
      nome: 'Mercado Pago',
      cor: '#009ee3',
      androidPkg: 'com.mercadopago.wallet',
      iosUrl: 'mercadopago://',
      webUrl: 'https://www.mercadopago.com.br/'
    },
    {
      key: 'pagbank',
      nome: 'PagBank',
      cor: '#1eb980',
      androidPkg: 'br.com.uol.ps.myaccount',
      iosUrl: 'pagseguro://',
      webUrl: 'https://acesso.pagbank.com.br/'
    },
    {
      key: 'picpay',
      nome: 'PicPay',
      cor: '#11c76f',
      androidPkg: 'com.picpay',
      iosUrl: 'picpay://',
      webUrl: 'https://www.picpay.com/'
    }
  ];

  const finState = {
    contas: [],
    kpis: {},
    hoje: '',
    aiHabilitada: false,
    autoSalvar: localStorage.getItem('fin_auto_salvar') === 'true',
    bancoPadraoKey: localStorage.getItem('fin_banco_padrao') || '',
    bancoModalContaId: null,
    alertas: { atrasados: 0, vence_hoje: 0, proximos_7_dias: 0, total_urgentes: 0 },
    filtroSituacao: 'pendentes', // 'pendentes' | 'atrasado' | 'hoje' | 'proximo' | 'pago' | 'todos'
    termoBusca: '',
    scannerInstance: null,
    scannerAtivo: false,
    decodeTimer: null,
    ignorarDuplicadoAtual: false
  };

  function esc(v) {
    return typeof window.escapeHtml === 'function' ? window.escapeHtml(v) : String(v ?? '');
  }

  function norm(v) {
    return typeof window.normalizarTexto === 'function'
      ? window.normalizarTexto(v)
      : String(v || '').toLowerCase().trim();
  }

  function formatarMoeda(val) {
    const n = Number(val || 0);
    return n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  }

  function formatarDataBr(iso) {
    const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return '--/--/----';
    return `${m[3]}/${m[2]}/${m[1]}`;
  }

  function getSenhaFinanceiro() {
    return sessionStorage.getItem('admin_financeiro_pass') || '';
  }

  function isDesbloqueado() {
    return sessionStorage.getItem('financeiro_unlocked') === 'true' && Boolean(getSenhaFinanceiro());
  }

  async function apiFetchFinanceiro(url, options = {}) {
    const headers = new Headers(options.headers || {});
    headers.set('X-Financeiro-Pass', getSenhaFinanceiro());
    const res = await fetch(url, { ...options, headers });
    const data = await res.json().catch(() => ({}));
    if (res.status === 403 && data && data.locked) {
      sessionStorage.removeItem('financeiro_unlocked');
      sessionStorage.removeItem('admin_financeiro_pass');
      verificarAbaDesbloqueada();
    }
    return { res, data };
  }

  function atualizarBadgeStatusIA() {
    const el = document.getElementById('finBadgeStatusIA');
    if (el) {
      if (finState.aiHabilitada) {
        el.className = 'fin-ai-pill is-on';
        el.textContent = '✨ Leitura IA (PDF/Foto): Ativa';
      } else {
        el.className = 'fin-ai-pill is-off';
        el.textContent = '✨ IA PDF/Foto: Aguardando GEMINI_API_KEY';
      }
    }
    const chk = document.getElementById('chkFinAutoSalvar');
    if (chk) chk.checked = Boolean(finState.autoSalvar);
  }

  function alternarAutoSalvar(ativo) {
    finState.autoSalvar = Boolean(ativo);
    try {
      localStorage.setItem('fin_auto_salvar', finState.autoSalvar ? 'true' : 'false');
    } catch (_) {}
    if (typeof window.showToast === 'function') {
      window.showToast(
        finState.autoSalvar
          ? 'Modo automático ligado: boletos válidos serão salvos direto após envio.'
          : 'Modo revisão ligado: você conferirá os dados antes de salvar.',
        'info'
      );
    }
  }

  function verificarAbaDesbloqueada() {
    const unlocked = isDesbloqueado();
    const lockScreen = document.getElementById('financeiroLockScreen');
    const contentScreen = document.getElementById('financeiroContentScreen');
    if (unlocked) {
      if (lockScreen) lockScreen.style.display = 'none';
      if (contentScreen) contentScreen.style.display = 'flex';
      atualizarBadgeStatusIA();
      carregarContas(false);
    } else {
      if (lockScreen) lockScreen.style.display = 'flex';
      if (contentScreen) contentScreen.style.display = 'none';
      const inp = document.getElementById('inpSenhaAbaFinanceiro');
      if (inp) setTimeout(() => inp.focus(), 100);
    }
  }

  async function autenticar(e) {
    if (e) e.preventDefault();
    const inp = document.getElementById('inpSenhaAbaFinanceiro');
    const msgErro = document.getElementById('msgErroSenhaFinanceiro');
    const btn = document.getElementById('btnDesbloquearFinanceiro');
    const senha = (inp ? inp.value : '').trim();
    if (!senha) return;

    btn.disabled = true;
    btn.textContent = 'Verificando...';
    if (msgErro) msgErro.style.display = 'none';

    try {
      const res = await fetch('/api/admin/financeiro/verificar-senha', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ senha })
      });
      const data = await res.json();
      if (res.ok && data.success) {
        sessionStorage.setItem('financeiro_unlocked', 'true');
        sessionStorage.setItem('admin_financeiro_pass', senha);
        if (inp) inp.value = '';
        if (typeof window.showToast === 'function') window.showToast('Módulo Financeiro desbloqueado!', 'success');
        verificarAbaDesbloqueada();
      } else {
        if (msgErro) {
          msgErro.textContent = data.message || 'Senha incorreta.';
          msgErro.style.display = 'block';
        }
      }
    } catch (_) {
      if (msgErro) {
        msgErro.textContent = 'Erro de comunicação com o servidor.';
        msgErro.style.display = 'block';
      }
    } finally {
      btn.disabled = false;
      btn.innerHTML = '<i data-lucide="unlock"></i><span>DESBLOQUEAR FINANCEIRO</span>';
      if (window.lucide) window.lucide.createIcons();
    }
  }

  function bloquear() {
    sessionStorage.removeItem('financeiro_unlocked');
    sessionStorage.removeItem('admin_financeiro_pass');
    verificarAbaDesbloqueada();
    if (typeof window.showToast === 'function') window.showToast('Módulo Financeiro bloqueado.', 'info');
  }

  function renderizarAlertasVisuais(alertas) {
    finState.alertas = alertas || finState.alertas;
    const atrasados = Number(alertas?.atrasados || 0);
    const hoje = Number(alertas?.vence_hoje || 0);
    const prox = Number(alertas?.proximos_7_dias || 0);
    const urgentes = atrasados + hoje;

    const badgeNav = document.getElementById('badgeNavFinanceiro');
    if (badgeNav) {
      if (urgentes > 0) {
        badgeNav.textContent = String(urgentes);
        badgeNav.className = 'fin-nav-badge is-urgent';
        badgeNav.style.display = 'inline-block';
      } else if (prox > 0) {
        badgeNav.textContent = String(prox);
        badgeNav.className = 'fin-nav-badge is-warning';
        badgeNav.style.display = 'inline-block';
      } else {
        badgeNav.style.display = 'none';
      }
    }
  }

  async function atualizarAlertasSilencioso() {
    try {
      const res = await fetch(`/api/admin/financeiro/alertas?_t=${Date.now()}`, { cache: 'no-store' });
      const data = await res.json().catch(() => null);
      if (res.ok && data && data.success) {
        finState.aiHabilitada = Boolean(data.ai_habilitada);
        atualizarBadgeStatusIA();
        renderizarAlertasVisuais(data);
      }
      if (window.state && window.state.visaoAtual === 'financeiro' && isDesbloqueado()) {
        await carregarContas(false);
      }
    } catch (_) {}
  }

  async function carregarContas(showToastMsg = false) {
    if (!isDesbloqueado()) return;
    try {
      const { res, data } = await apiFetchFinanceiro(`/api/admin/financeiro/contas?_t=${Date.now()}`, {
        cache: 'no-store'
      });
      if (res.ok && data && data.success) {
        finState.contas = data.contas || [];
        finState.kpis = data.kpis || {};
        finState.hoje = data.hoje || '';
        finState.aiHabilitada = Boolean(data.ai_habilitada);
        atualizarBadgeStatusIA();

        renderizarAlertasVisuais({
          atrasados: finState.kpis.atrasados_qtd || 0,
          vence_hoje: finState.kpis.hoje_qtd || 0,
          proximos_7_dias: finState.kpis.proximos_qtd || 0
        });
        renderizarKpis();
        renderizarListaContas();
        if (window.lucide) window.lucide.createIcons();
        if (showToastMsg && typeof window.showToast === 'function') {
          window.showToast('Contas a pagar atualizadas!', 'success');
        }
      }
    } catch (err) {
      console.error('Erro ao carregar contas a pagar:', err);
    }
  }

  function renderizarKpis() {
    const k = finState.kpis || {};
    const set = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.textContent = val;
    };
    set('finKpiAtrasadosQtd', String(k.atrasados_qtd || 0));
    set('finKpiAtrasadosVal', formatarMoeda(k.atrasados_valor || 0));
    set('finKpiHojeQtd', String(k.hoje_qtd || 0));
    set('finKpiHojeVal', formatarMoeda(k.hoje_valor || 0));
    set('finKpiProxQtd', String(k.proximos_qtd || 0));
    set('finKpiProxVal', formatarMoeda(k.proximos_valor || 0));
    set('finKpiPagoQtd', String(k.pago_mes_qtd || 0));
    set('finKpiPagoVal', formatarMoeda(k.pago_mes_valor || 0));

    const cardAtraso = document.getElementById('finCardAtrasados');
    const cardHoje = document.getElementById('finCardHoje');
    if (cardAtraso) cardAtraso.classList.toggle('is-alerting', Number(k.atrasados_qtd || 0) > 0);
    if (cardHoje) cardHoje.classList.toggle('is-alerting', Number(k.hoje_qtd || 0) > 0);

    const banner = document.getElementById('finBannerUrgencia');
    if (banner) {
      const urgQtd = Number(k.atrasados_qtd || 0) + Number(k.hoje_qtd || 0);
      const urgVal = Number(k.atrasados_valor || 0) + Number(k.hoje_valor || 0);
      if (urgQtd > 0) {
        banner.innerHTML = `
          <div class="fin-alert-banner is-urgent">
            <div style="display: flex; align-items: center; gap: 10px;">
              <i data-lucide="bell-ring" style="width: 18px; height: 18px; flex-shrink: 0;"></i>
              <span><strong>Atenção Hoje:</strong> ${k.atrasados_qtd || 0} atrasado(s) e ${k.hoje_qtd || 0} vencendo hoje — Total imediato: <strong>${esc(formatarMoeda(urgVal))}</strong></span>
            </div>
          </div>
        `;
        banner.style.display = 'block';
      } else {
        banner.style.display = 'none';
        banner.innerHTML = '';
      }
    }
  }

  function obterBancoPadraoObj() {
    if (!finState.bancoPadraoKey) return null;
    return BANCOS_APP_LINKS.find(b => b.key === finState.bancoPadraoKey) || null;
  }

  function renderizarListaContas() {
    const container = document.getElementById('finListaContasContainer');
    if (!container) return;

    const termo = norm(finState.termoBusca);
    const filtradas = (finState.contas || []).filter(c => {
      if (finState.filtroSituacao === 'pendentes' && c.status !== 'pendente') return false;
      if (finState.filtroSituacao === 'atrasado' && c.situacao !== 'atrasado') return false;
      if (finState.filtroSituacao === 'hoje' && c.situacao !== 'hoje') return false;
      if (finState.filtroSituacao === 'proximo' && c.situacao !== 'proximo') return false;
      if (finState.filtroSituacao === 'pago' && c.status !== 'pago') return false;

      if (termo) {
        const hit = norm(c.fornecedor).includes(termo) ||
          norm(c.cnpj_fornecedor).includes(termo) ||
          norm(c.descricao).includes(termo) ||
          norm(c.numero_documento).includes(termo) ||
          norm(c.categoria).includes(termo) ||
          norm(c.banco).includes(termo);
        if (!hit) return false;
      }
      return true;
    });

    if (!filtradas.length) {
      container.innerHTML = `
        <div class="empty-state" style="padding: 40px 20px; text-align: center;">
          <div class="empty-state-title" style="font-size: 15px; font-weight: 700;">Nenhuma conta encontrada neste filtro</div>
          <p style="font-size: 12.5px; color: var(--text-muted); margin-top: 6px;">
            Use os botões acima para enviar PDF/foto, escanear código de barras ou colar a linha digitável.
          </p>
        </div>
      `;
      return;
    }

    const bancoFav = obterBancoPadraoObj();
    const labelBancoBtn = bancoFav ? `Abrir ${bancoFav.nome}` : 'Pagar no App';

    container.innerHTML = filtradas.map(c => {
      let badgeHtml = '';
      let cardClass = 'fin-conta-card';

      if (c.status === 'pago') {
        badgeHtml = '<span class="fin-status-pill pill-pago">✓ Pago</span>';
        cardClass += ' is-pago';
      } else if (c.situacao === 'atrasado') {
        const dias = Math.abs(Number(c.dias_restantes || 0));
        badgeHtml = `<span class="fin-status-pill pill-atrasado">🔴 Atrasado ${dias}d</span>`;
        cardClass += ' is-atrasado';
      } else if (c.situacao === 'hoje') {
        badgeHtml = '<span class="fin-status-pill pill-hoje">🟠 Vence Hoje!</span>';
        cardClass += ' is-hoje';
      } else if (c.situacao === 'proximo') {
        badgeHtml = `<span class="fin-status-pill pill-proximo">🟡 Em ${c.dias_restantes}d</span>`;
      } else {
        badgeHtml = `<span class="fin-status-pill pill-futuro">Em ${c.dias_restantes ?? '--'}d</span>`;
      }

      const codigoCopiavel = c.linha_digitavel || c.codigo_pix || c.codigo_barras || '';
      const labelCopia = c.linha_digitavel ? 'Copiar' : (c.codigo_pix ? 'Copiar PIX' : 'Copiar');

      const metaChips = [
        c.banco ? `<span class="fin-meta-chip">${esc(c.banco)}</span>` : '',
        c.numero_documento ? `<span class="fin-meta-chip">Doc: ${esc(c.numero_documento)}</span>` : '',
        c.forma_pagamento_sugerida ? `<span class="fin-meta-chip">${esc(c.forma_pagamento_sugerida)}</span>` : ''
      ].filter(Boolean).join('');

      return `
        <div class="${cardClass}">
          <div class="fin-card-head">
            <div class="fin-card-title-col">
              <div class="fin-card-title-row">
                <strong class="fin-card-fornecedor">${esc(c.fornecedor)}</strong>
                ${badgeHtml}
                <span class="fin-cat-tag">${esc(c.categoria)}</span>
              </div>
              ${metaChips ? `<div class="fin-card-meta">${metaChips}</div>` : ''}
              ${c.descricao ? `<div class="fin-card-desc">${esc(c.descricao)}</div>` : ''}
            </div>
            <div class="fin-card-amount-col">
              <div class="fin-conta-valor">${esc(formatarMoeda(c.valor))}</div>
              <div class="fin-conta-venc">Venc. <strong>${esc(formatarDataBr(c.data_vencimento))}</strong></div>
            </div>
          </div>

          ${codigoCopiavel ? `
            <div class="fin-code-bar">
              <span class="fin-code-text" title="${esc(codigoCopiavel)}">${esc(codigoCopiavel)}</span>
              <button type="button" class="fin-code-copy-btn" onclick="window.FinanceiroModule.copiarCodigo(${c.id})">
                <i data-lucide="copy" style="width: 12px; height: 12px;"></i>
                <span>${esc(labelCopia)}</span>
              </button>
            </div>
          ` : ''}

          <div class="fin-card-actions">
            <button type="button" class="btn btn-secondary btn-sm fin-btn-sec" onclick="window.FinanceiroModule.abrirDetalhesPagamento(${c.id})">
              <i data-lucide="file-text"></i>
              <span>Detalhes</span>
            </button>
            ${c.status === 'pendente' ? `
              <button type="button" class="btn btn-secondary btn-sm fin-btn-bank" onclick="window.FinanceiroModule.abrirAppBanco(${c.id})" title="Copia o código e abre o app do seu banco">
                <i data-lucide="landmark"></i>
                <span>${esc(labelBancoBtn)}</span>
              </button>
              <button type="button" class="btn btn-success btn-sm fin-btn-pay" onclick="window.FinanceiroModule.alternarPagamento(${c.id}, 'pago')">
                <i data-lucide="check-circle"></i>
                <span>Marcar Pago</span>
              </button>
            ` : `
              <button type="button" class="btn btn-secondary btn-sm fin-btn-pay" onclick="window.FinanceiroModule.alternarPagamento(${c.id}, 'pendente')">
                <i data-lucide="rotate-ccw"></i>
                <span>Reabrir</span>
              </button>
            `}
            <div class="fin-card-icon-actions">
              <button type="button" class="btn btn-secondary btn-icon btn-sm" onclick="window.FinanceiroModule.abrirModalEditar(${c.id})" title="Editar">
                <i data-lucide="pencil"></i>
              </button>
              <button type="button" class="btn btn-secondary btn-icon btn-sm" onclick="window.FinanceiroModule.excluirConta(${c.id})" title="Excluir">
                <i data-lucide="trash-2"></i>
              </button>
            </div>
          </div>
        </div>
      `;
    }).join('');
  }

  function filtrarSituacao(sit) {
    finState.filtroSituacao = sit;
    document.querySelectorAll('[data-fin-situacao]').forEach(b => {
      b.classList.toggle('active', b.dataset.finSituacao === sit);
    });
    renderizarListaContas();
    if (window.lucide) window.lucide.createIcons();
  }

  function buscar(termo) {
    finState.termoBusca = termo || '';
    renderizarListaContas();
    if (window.lucide) window.lucide.createIcons();
  }

  async function copiarTexto(texto, label = 'Texto') {
    const clean = String(texto || '').trim();
    if (!clean) return false;
    try {
      await navigator.clipboard.writeText(clean);
      if (typeof window.showToast === 'function') window.showToast(`${label} copiado!`, 'success');
      return true;
    } catch (_) {
      if (typeof window.showToast === 'function') window.showToast('Não foi possível copiar automaticamente.', 'warning');
      return false;
    }
  }

  async function copiarCodigo(id) {
    const c = (finState.contas || []).find(item => Number(item.id) === Number(id));
    if (!c) return;
    const texto = c.linha_digitavel || c.codigo_pix || c.codigo_barras || '';
    const label = c.linha_digitavel ? 'Linha digitável' : (c.codigo_pix ? 'PIX' : 'Código');
    await copiarTexto(texto, label);
  }

  // ── Lançador para App do Banco / Internet Banking ───────────────────────────
  function abrirModalSeletorBanco(contaId) {
    finState.bancoModalContaId = contaId;
    const modal = document.getElementById('modalAbrirBanco');
    const grid = document.getElementById('gridBancosApp');
    const chk = document.getElementById('chkLembrarBancoPadrao');
    if (!modal || !grid) return;

    if (chk) chk.checked = true;
    const padrao = finState.bancoPadraoKey;

    grid.innerHTML = BANCOS_APP_LINKS.map(b => `
      <button type="button" class="fin-bank-tile ${padrao === b.key ? 'is-selected' : ''}" onclick="window.FinanceiroModule.selecionarBancoEExecutar('${b.key}')">
        <span class="fin-bank-dot" style="background: ${b.cor};"></span>
        <span>${esc(b.nome)}</span>
      </button>
    `).join('');

    modal.style.display = 'flex';
    if (window.lucide) window.lucide.createIcons();
  }

  function fecharModalSeletorBanco() {
    const modal = document.getElementById('modalAbrirBanco');
    if (modal) modal.style.display = 'none';
  }

  function selecionarBancoEExecutar(bancoKey) {
    const lembrar = document.getElementById('chkLembrarBancoPadrao')?.checked;
    if (lembrar) {
      finState.bancoPadraoKey = bancoKey;
      try { localStorage.setItem('fin_banco_padrao', bancoKey); } catch (_) {}
      renderizarListaContas();
      if (window.lucide) window.lucide.createIcons();
    }
    const contaId = finState.bancoModalContaId;
    fecharModalSeletorBanco();
    abrirAppBanco(contaId, bancoKey);
  }

  function limparBancoPadrao() {
    finState.bancoPadraoKey = '';
    try { localStorage.removeItem('fin_banco_padrao'); } catch (_) {}
    renderizarListaContas();
    if (window.lucide) window.lucide.createIcons();
    if (typeof window.showToast === 'function') window.showToast('Banco padrão limpo. Escolha novamente ao abrir.', 'info');
  }

  async function abrirAppBanco(contaId, bancoKey = null) {
    const c = (finState.contas || []).find(item => Number(item.id) === Number(contaId));
    const chosenKey = bancoKey || finState.bancoPadraoKey;

    if (!chosenKey) {
      abrirModalSeletorBanco(contaId);
      return;
    }

    const banco = BANCOS_APP_LINKS.find(b => b.key === chosenKey);
    if (!banco) {
      abrirModalSeletorBanco(contaId);
      return;
    }

    const codigoCopiavel = c ? (c.linha_digitavel || c.codigo_pix || c.codigo_barras || '') : '';
    if (codigoCopiavel) {
      await copiarTexto(codigoCopiavel, c.linha_digitavel ? 'Linha digitável' : 'Código PIX');
    }

    if (typeof window.showToast === 'function') {
      window.showToast(`Abrindo ${banco.nome}... Cole o código copiado no app para pagar.`, 'success');
    }

    const ua = navigator.userAgent || '';
    const isAndroid = /Android/i.test(ua);
    const isIOS = /iPhone|iPad|iPod/i.test(ua);

    if (isAndroid && banco.androidPkg) {
      const intentUrl = `intent://#Intent;package=${banco.androidPkg};S.browser_fallback_url=${encodeURIComponent(banco.webUrl)};end`;
      window.location.href = intentUrl;
    } else if (isIOS && banco.iosUrl) {
      window.location.href = banco.iosUrl;
      setTimeout(() => {
        if (!document.hidden) window.open(banco.webUrl, '_blank', 'noopener');
      }, 1400);
    } else {
      window.open(banco.webUrl, '_blank', 'noopener');
    }
  }

  async function alternarPagamento(id, status, formaPagamento = '') {
    try {
      const payload = { id, status };
      if (formaPagamento) payload.forma_pagamento = formaPagamento;
      const { res, data } = await apiFetchFinanceiro('/api/admin/financeiro/contas/pagar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      if (res.ok && data.success) {
        if (typeof window.showToast === 'function') window.showToast(data.message, 'success');
        await carregarContas(false);
        return true;
      } else if (typeof window.showToast === 'function') {
        window.showToast(data.message || 'Erro ao atualizar pagamento.', 'error');
      }
    } catch (_) {
      if (typeof window.showToast === 'function') window.showToast('Erro de conexão.', 'error');
    }
    return false;
  }

  async function excluirConta(id) {
    if (!confirm('Deseja excluir permanentemente esta conta a pagar?')) return;
    try {
      const { res, data } = await apiFetchFinanceiro('/api/admin/financeiro/contas/excluir', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id })
      });
      if (res.ok && data.success) {
        fecharDetalhesPagamento();
        if (typeof window.showToast === 'function') window.showToast('Conta excluída.', 'success');
        await carregarContas(false);
      }
    } catch (_) {}
  }

  // ── Modal de Detalhes Completos de Pagamento ────────────────────────────────
  function abrirDetalhesPagamento(id) {
    const c = (finState.contas || []).find(item => Number(item.id) === Number(id));
    const modal = document.getElementById('modalDetalhesPagamento');
    const body = document.getElementById('bodyDetalhesPagamento');
    if (!c || !modal || !body) return;

    const origemLabels = {
      ia_upload: 'Upload PDF / Foto (IA)',
      camera: 'Leitor de Câmera',
      linha: 'Linha Digitável',
      manual: 'Cadastro Manual'
    };

    const sitText = c.status === 'pago'
      ? `✓ Pago${c.forma_pagamento ? ` via ${c.forma_pagamento}` : ''}`
      : (c.situacao === 'atrasado'
        ? `🔴 Atrasado há ${Math.abs(Number(c.dias_restantes || 0))} dia(s)`
        : (c.situacao === 'hoje'
          ? '🟠 Vence hoje!'
          : `Vence em ${c.dias_restantes ?? '--'} dia(s)`));

    const blocoCopia = (titulo, valor, labelCopia) => {
      if (!valor) return '';
      return `
        <div class="fin-detail-copy-box">
          <div style="display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 4px;">
            <span style="font-size: 11px; font-weight: 800; text-transform: uppercase; color: var(--text-muted);">${esc(titulo)}</span>
            <button type="button" class="btn btn-gold btn-sm" style="padding: 4px 10px; font-size: 11px;" onclick="window.FinanceiroModule.copiarTexto(${JSON.stringify(valor)}, ${JSON.stringify(labelCopia)})">
              <i data-lucide="copy" style="width: 12px; height: 12px;"></i>
              <span>Copiar</span>
            </button>
          </div>
          <div class="fin-detail-code">${esc(valor)}</div>
        </div>
      `;
    };

    const linhaCampo = (label, val, copyable = false) => {
      if (!val) return '';
      return `
        <div class="fin-detail-kv">
          <span class="fin-detail-k">${esc(label)}</span>
          <span class="fin-detail-v">
            <span>${esc(val)}</span>
            ${copyable ? `<button type="button" class="fin-inline-copy" onclick="window.FinanceiroModule.copiarTexto(${JSON.stringify(val)}, ${JSON.stringify(label)})" title="Copiar">Copiar</button>` : ''}
          </span>
        </div>
      `;
    };

    const formaDefault = c.forma_pagamento || c.forma_pagamento_sugerida || 'Boleto Bancário';
    const formas = ['PIX', 'Boleto Bancário', 'Guia / Concessionária', 'Transferência / TED', 'Cartão', 'Dinheiro'];
    const bancoFav = obterBancoPadraoObj();

    body.innerHTML = `
      <div class="fin-detail-hero">
        <div>
          <div style="font-size: 12px; color: var(--text-muted);">${esc(c.categoria)} • ${esc(origemLabels[c.origem_leitura] || 'Manual')}</div>
          <div style="font-size: 18px; font-weight: 800; color: var(--text-primary); margin-top: 2px;">${esc(c.fornecedor)}</div>
          <div style="font-size: 12.5px; margin-top: 4px; font-weight: 700; color: ${c.status === 'pago' ? '#6ee7b7' : (c.situacao === 'atrasado' ? '#fca5a5' : '#fde68a')};">${esc(sitText)}</div>
        </div>
        <div style="text-align: right;">
          <div style="font-size: 11px; color: var(--text-muted); text-transform: uppercase;">Valor a Pagar</div>
          <div style="font-size: 24px; font-weight: 900; color: var(--brand-gold-light); font-variant-numeric: tabular-nums;">${esc(formatarMoeda(c.valor))}</div>
        </div>
      </div>

      ${c.status === 'pendente' ? `
        <div style="display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 12px;">
          <button type="button" class="btn btn-gold" style="flex: 1; min-width: 200px; font-weight: 800;" onclick="window.FinanceiroModule.abrirAppBanco(${c.id})">
            <i data-lucide="landmark"></i>
            <span>${bancoFav ? `Copiar &amp; Abrir ${esc(bancoFav.nome)}` : 'Copiar &amp; Abrir App do Banco'}</span>
          </button>
          <button type="button" class="btn btn-secondary btn-sm" onclick="window.FinanceiroModule.abrirModalSeletorBanco(${c.id})" title="Escolher outro banco">
            Trocar Banco
          </button>
        </div>
      ` : ''}

      <div class="fin-detail-money-grid">
        <div class="fin-detail-mini">
          <span>Valor Original</span>
          <strong>${esc(c.valor_nominal !== null ? formatarMoeda(c.valor_nominal) : formatarMoeda(c.valor))}</strong>
        </div>
        <div class="fin-detail-mini">
          <span>Desconto</span>
          <strong style="color: #6ee7b7;">${esc(formatarMoeda(c.desconto || 0))}</strong>
        </div>
        <div class="fin-detail-mini">
          <span>Juros / Multa</span>
          <strong style="color: #fca5a5;">${esc(formatarMoeda(c.juros_multa || 0))}</strong>
        </div>
        <div class="fin-detail-mini">
          <span>Vencimento</span>
          <strong>${esc(formatarDataBr(c.data_vencimento))}</strong>
        </div>
      </div>

      ${blocoCopia('Linha Digitável (Para App do Banco)', c.linha_digitavel, 'Linha digitável')}
      ${blocoCopia('Código PIX Copia-e-Cola / Chave', c.codigo_pix, 'Código PIX')}
      ${blocoCopia('Código de Barras (44 dígitos)', c.codigo_barras, 'Código de barras')}

      <div class="fin-detail-kv-grid">
        ${linhaCampo('CNPJ / CPF Beneficiário', c.cnpj_fornecedor, true)}
        ${linhaCampo('Pagador / Sacado', c.pagador)}
        ${linhaCampo('Banco / Emissor', c.banco)}
        ${linhaCampo('Agência / Cód. Beneficiário', c.agencia_codigo_beneficiario, true)}
        ${linhaCampo('Nº Documento / NF', c.numero_documento, true)}
        ${linhaCampo('Nosso Número', c.nosso_numero, true)}
        ${linhaCampo('Data de Emissão', c.data_emissao ? formatarDataBr(c.data_emissao) : '')}
        ${linhaCampo('Forma Sugerida', c.forma_pagamento_sugerida)}
        ${linhaCampo('Descrição', c.descricao)}
        ${linhaCampo('Observação', c.observacao)}
      </div>

      ${c.instrucoes_pagamento ? `
        <div class="fin-detail-instructions">
          <div style="font-size: 11px; font-weight: 800; text-transform: uppercase; color: #fbbf24; margin-bottom: 4px;">Instruções do Documento</div>
          <div style="font-size: 12.5px; color: var(--text-secondary); line-height: 1.45;">${esc(c.instrucoes_pagamento)}</div>
        </div>
      ` : ''}

      <div class="fin-detail-footer">
        ${c.status === 'pendente' ? `
          <div style="display: flex; flex-wrap: wrap; gap: 8px; align-items: center; width: 100%;">
            <select id="selFinFormaPagamentoDetalhe" class="form-select" style="flex: 1; min-width: 160px;">
              ${formas.map(f => `<option value="${esc(f)}" ${f === formaDefault ? 'selected' : ''}>${esc(f)}</option>`).join('')}
            </select>
            <button type="button" class="btn btn-success" style="flex: 1.3; font-weight: 800;" onclick="window.FinanceiroModule.confirmarPagamentoDetalhado(${c.id})">
              <i data-lucide="check-circle"></i>
              <span>CONFIRMAR PAGAMENTO</span>
            </button>
          </div>
        ` : `
          <button type="button" class="btn btn-secondary" onclick="window.FinanceiroModule.reabrirDetalhado(${c.id})">
            <i data-lucide="rotate-ccw"></i>
            <span>Reabrir como Pendente</span>
          </button>
        `}
        <div style="display: flex; gap: 8px; justify-content: flex-end;">
          <button type="button" class="btn btn-secondary btn-sm" onclick="window.FinanceiroModule.fecharDetalhesPagamento(); window.FinanceiroModule.abrirModalEditar(${c.id});">
            <i data-lucide="pencil"></i>
            <span>Editar</span>
          </button>
          <button type="button" class="btn btn-danger btn-sm" onclick="window.FinanceiroModule.excluirConta(${c.id})">
            <i data-lucide="trash-2"></i>
            <span>Excluir</span>
          </button>
        </div>
      </div>
    `;

    modal.style.display = 'flex';
    if (window.lucide) window.lucide.createIcons();
  }

  function fecharDetalhesPagamento() {
    const modal = document.getElementById('modalDetalhesPagamento');
    if (modal) modal.style.display = 'none';
  }

  async function confirmarPagamentoDetalhado(id) {
    const forma = document.getElementById('selFinFormaPagamentoDetalhe')?.value || 'Boleto Bancário';
    const ok = await alternarPagamento(id, 'pago', forma);
    if (ok) fecharDetalhesPagamento();
  }

  async function reabrirDetalhado(id) {
    const ok = await alternarPagamento(id, 'pendente');
    if (ok) fecharDetalhesPagamento();
  }

  // ── Modal de Cadastro / Edição / Confirmação ────────────────────────────────
  function setVal(id, value) {
    const el = document.getElementById(id);
    if (el) el.value = value !== null && value !== undefined ? String(value) : '';
  }

  function abrirModalCadastro(dadosIniciais = null) {
    const modal = document.getElementById('modalContaPagar');
    if (!modal) return;
    finState.ignorarDuplicadoAtual = false;

    const d = dadosIniciais || {};
    setVal('inpFinContaId', d.id || '');
    const tituloEl = document.getElementById('tituloModalContaPagar');
    if (tituloEl) tituloEl.textContent = d.id ? 'Editar Conta a Pagar' : 'Registrar Boleto / Conta a Pagar';

    setVal('inpFinFornecedor', d.fornecedor || '');
    setVal('inpFinCnpjFornecedor', d.cnpj_fornecedor || '');
    setVal('inpFinPagador', d.pagador || '');
    setVal('inpFinDescricao', d.descricao || '');
    setVal('selFinCategoria', d.categoria || 'Fornecedores / Insumos');
    setVal('inpFinNumeroDocumento', d.numero_documento || '');
    setVal('inpFinNossoNumero', d.nosso_numero || '');
    setVal('inpFinDataEmissao', d.data_emissao || '');
    setVal('inpFinValorNominal', d.valor_nominal !== null && d.valor_nominal !== undefined ? d.valor_nominal : '');
    setVal('inpFinDesconto', d.desconto || 0);
    setVal('inpFinJurosMulta', d.juros_multa || 0);
    setVal('inpFinValor', d.valor !== null && d.valor !== undefined && d.valor !== '' ? d.valor : '');
    setVal('inpFinVencimento', d.data_vencimento || '');
    setVal('inpFinLinhaDigitavel', d.linha_digitavel || '');
    setVal('inpFinCodigoBarras', d.codigo_barras || '');
    setVal('inpFinBanco', d.banco || '');
    setVal('inpFinAgenciaBeneficiario', d.agencia_codigo_beneficiario || '');
    setVal('inpFinPix', d.codigo_pix || '');
    setVal('selFinFormaSugerida', d.forma_pagamento_sugerida || 'Boleto Bancário');
    setVal('inpFinInstrucoes', d.instrucoes_pagamento || '');
    setVal('inpFinObs', d.observacao || '');
    setVal('inpFinOrigemLeitura', d.origem_leitura || 'manual');

    const statusBox = document.getElementById('finDecodeFeedback');
    if (statusBox) {
      if (d._feedbackHtml) {
        statusBox.innerHTML = d._feedbackHtml;
        statusBox.style.display = 'block';
        statusBox.className = d._feedbackClass || 'fin-decode-feedback is-ok';
      } else {
        statusBox.style.display = 'none';
        statusBox.innerHTML = '';
      }
    }

    modal.style.display = 'flex';
    if (window.lucide) window.lucide.createIcons();
  }

  function fecharModalCadastro() {
    const modal = document.getElementById('modalContaPagar');
    if (modal) modal.style.display = 'none';
  }

  function abrirModalEditar(id) {
    const c = (finState.contas || []).find(item => Number(item.id) === Number(id));
    if (!c) return;
    abrirModalCadastro(c);
  }

  function aoDigitarLinhaDigitavel() {
    clearTimeout(finState.decodeTimer);
    const val = (document.getElementById('inpFinLinhaDigitavel')?.value || '').replace(/\D/g, '');
    if (val.length === 44 || val.length === 47 || val.length === 48) {
      finState.decodeTimer = setTimeout(() => decodificarNoFormulario(val), 200);
    }
  }

  async function decodificarNoFormulario(codigoForcado = null) {
    const raw = codigoForcado || document.getElementById('inpFinLinhaDigitavel')?.value || '';
    const digits = String(raw).replace(/\D/g, '');
    const statusBox = document.getElementById('finDecodeFeedback');
    if (!digits) return;

    try {
      const { res, data } = await apiFetchFinanceiro('/api/admin/financeiro/decodificar-codigo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ codigo: digits })
      });

      if (res.ok && data.success && data.parsed) {
        const p = data.parsed;
        setVal('inpFinLinhaDigitavel', p.linha_digitavel_formatada || p.linha_digitavel);
        setVal('inpFinCodigoBarras', p.codigo_barras);
        if (p.banco_nome) setVal('inpFinBanco', p.banco_nome);
        if (p.valor !== null) {
          setVal('inpFinValor', p.valor);
          if (!document.getElementById('inpFinValorNominal')?.value) {
            setVal('inpFinValorNominal', p.valor);
          }
        }
        if (p.data_vencimento) setVal('inpFinVencimento', p.data_vencimento);
        if (p.tipo === 'arrecadacao') setVal('selFinFormaSugerida', 'Guia / Concessionária');
        if (!document.getElementById('inpFinContaId').value && document.getElementById('inpFinOrigemLeitura').value === 'manual') {
          setVal('inpFinOrigemLeitura', 'linha');
        }

        if (statusBox) {
          if (data.duplicado && data.conta_existente) {
            statusBox.className = 'fin-decode-feedback is-warn';
            statusBox.innerHTML = `⚠️ <strong>Boleto possivelmente duplicado:</strong> já existe registro de "${esc(data.conta_existente.fornecedor)}" (Venc. ${esc(formatarDataBr(data.conta_existente.data_vencimento))}).`;
          } else {
            statusBox.className = 'fin-decode-feedback is-ok';
            statusBox.innerHTML = `✓ Código válido (${esc(p.banco_nome || p.tipo)})${p.valor ? ` • ${esc(formatarMoeda(p.valor))}` : ''}${p.data_vencimento ? ` • Venc. ${esc(formatarDataBr(p.data_vencimento))}` : ''}`;
          }
          statusBox.style.display = 'block';
        }
      } else if (statusBox) {
        statusBox.className = 'fin-decode-feedback is-err';
        statusBox.innerHTML = `✕ ${esc(data.message || 'Código inválido.')}`;
        statusBox.style.display = 'block';
      }
    } catch (_) {}
  }

  async function salvarContaModal(e) {
    if (e) e.preventDefault();
    const getVal = (id) => (document.getElementById(id)?.value || '').trim();
    const id = getVal('inpFinContaId');
    const payload = {
      id: id ? Number(id) : null,
      fornecedor: getVal('inpFinFornecedor'),
      cnpj_fornecedor: getVal('inpFinCnpjFornecedor'),
      pagador: getVal('inpFinPagador'),
      descricao: getVal('inpFinDescricao'),
      categoria: getVal('selFinCategoria') || 'Fornecedores / Insumos',
      numero_documento: getVal('inpFinNumeroDocumento'),
      nosso_numero: getVal('inpFinNossoNumero'),
      data_emissao: getVal('inpFinDataEmissao'),
      valor_nominal: getVal('inpFinValorNominal'),
      desconto: getVal('inpFinDesconto'),
      juros_multa: getVal('inpFinJurosMulta'),
      valor: getVal('inpFinValor'),
      data_vencimento: getVal('inpFinVencimento'),
      linha_digitavel: getVal('inpFinLinhaDigitavel'),
      codigo_barras: getVal('inpFinCodigoBarras'),
      banco: getVal('inpFinBanco'),
      agencia_codigo_beneficiario: getVal('inpFinAgenciaBeneficiario'),
      codigo_pix: getVal('inpFinPix'),
      forma_pagamento_sugerida: getVal('selFinFormaSugerida'),
      instrucoes_pagamento: getVal('inpFinInstrucoes'),
      observacao: getVal('inpFinObs'),
      origem_leitura: getVal('inpFinOrigemLeitura') || 'manual',
      ignorar_duplicado: finState.ignorarDuplicadoAtual
    };

    const url = id ? '/api/admin/financeiro/contas/atualizar' : '/api/admin/financeiro/contas/criar';
    const btn = document.getElementById('btnSalvarContaPagar');
    if (btn) btn.disabled = true;

    try {
      const { res, data } = await apiFetchFinanceiro(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      if (res.status === 409 && data && data.duplicado) {
        const prosseguir = confirm(`${data.message}\n\nDeseja cadastrar mesmo assim?`);
        if (prosseguir) {
          finState.ignorarDuplicadoAtual = true;
          if (btn) btn.disabled = false;
          return salvarContaModal();
        }
        return;
      }

      if (res.ok && data.success) {
        fecharModalCadastro();
        if (typeof window.showToast === 'function') window.showToast(data.message, 'success');
        await carregarContas(false);
      } else if (typeof window.showToast === 'function') {
        window.showToast(data.message || 'Erro ao salvar conta.', 'error');
      }
    } catch (_) {
      if (typeof window.showToast === 'function') window.showToast('Erro de conexão ao salvar conta.', 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  // ── Modo 1: Scanner por Câmera (html5-qrcode lazy-loaded) ───────────────────
  function carregarLibScanner() {
    if (window.Html5Qrcode) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://unpkg.com/html5-qrcode@2.3.8/html5-qrcode.min.js';
      s.onload = () => resolve();
      s.onerror = () => reject(new Error('Falha ao carregar biblioteca de câmera.'));
      document.head.appendChild(s);
    });
  }

  async function abrirScannerCamera() {
    const modal = document.getElementById('modalScannerBoleto');
    const msg = document.getElementById('scannerStatusMsg');
    if (!modal) return;
    modal.style.display = 'flex';
    if (msg) msg.textContent = 'Carregando câmera para leitura do código de barras...';

    try {
      await carregarLibScanner();
      const formats = window.Html5QrcodeSupportedFormats
        ? [
            window.Html5QrcodeSupportedFormats.ITF,
            window.Html5QrcodeSupportedFormats.CODE_128,
            window.Html5QrcodeSupportedFormats.QR_CODE
          ]
        : undefined;

      const scanner = new window.Html5Qrcode('readerBoletoContainer', formats ? { formatsToSupport: formats, verbose: false } : false);
      finState.scannerInstance = scanner;
      finState.scannerAtivo = true;

      if (msg) msg.textContent = 'Aponte a câmera na horizontal para o código de barras do boleto (ou QR PIX).';

      await scanner.start(
        { facingMode: 'environment' },
        {
          fps: 12,
          qrbox: (vw, vh) => ({
            width: Math.min(340, Math.floor(vw * 0.88)),
            height: Math.min(140, Math.floor(vh * 0.4))
          })
        },
        async (decodedText) => {
          if (!finState.scannerAtivo) return;
          finState.scannerAtivo = false;
          await fecharScannerCamera();
          await processarResultadoScanner(decodedText);
        },
        () => {}
      );
    } catch (err) {
      if (msg) {
        msg.textContent = `Não foi possível abrir a câmera (${err?.message || 'permissão negada ou dispositivo sem câmera'}). Use Upload PDF/Foto ou Colar Linha Digitável.`;
      }
    }
  }

  async function fecharScannerCamera() {
    finState.scannerAtivo = false;
    const scanner = finState.scannerInstance;
    finState.scannerInstance = null;
    if (scanner) {
      try { await scanner.stop(); } catch (_) {}
      try { scanner.clear(); } catch (_) {}
    }
    const modal = document.getElementById('modalScannerBoleto');
    if (modal) modal.style.display = 'none';
  }

  async function processarResultadoScanner(texto) {
    const clean = String(texto || '').trim();
    const digits = clean.replace(/\D/g, '');

    if (clean.startsWith('000201')) {
      abrirModalCadastro({
        codigo_pix: clean,
        forma_pagamento_sugerida: 'PIX',
        origem_leitura: 'camera',
        _feedbackHtml: '✓ QR Code PIX capturado pela câmera! Preencha o fornecedor, valor e vencimento.',
        _feedbackClass: 'fin-decode-feedback is-ok'
      });
      return;
    }

    if (digits.length === 44 || digits.length === 47 || digits.length === 48) {
      const { res, data } = await apiFetchFinanceiro('/api/admin/financeiro/decodificar-codigo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ codigo: digits })
      });

      if (res.ok && data.success && data.parsed) {
        const p = data.parsed;
        abrirModalCadastro({
          banco: p.banco_nome || '',
          valor: p.valor,
          valor_nominal: p.valor,
          data_vencimento: p.data_vencimento || '',
          codigo_barras: p.codigo_barras,
          linha_digitavel: p.linha_digitavel_formatada || p.linha_digitavel,
          forma_pagamento_sugerida: p.tipo === 'arrecadacao' ? 'Guia / Concessionária' : 'Boleto Bancário',
          origem_leitura: 'camera',
          _feedbackHtml: data.duplicado && data.conta_existente
            ? `⚠️ <strong>Boleto duplicado detectado:</strong> "${esc(data.conta_existente.fornecedor)}" (Venc. ${esc(formatarDataBr(data.conta_existente.data_vencimento))}).`
            : `✓ Código lido pela câmera (${esc(p.banco_nome || p.tipo)}). Informe o fornecedor e confirme.`,
          _feedbackClass: data.duplicado ? 'fin-decode-feedback is-warn' : 'fin-decode-feedback is-ok'
        });
        return;
      }
    }

    abrirModalCadastro({
      linha_digitavel: clean,
      origem_leitura: 'camera',
      _feedbackHtml: '⚠️ Leitura capturada, mas não bateu exatamente com 44/47/48 dígitos FEBRABAN. Confira os dados.',
      _feedbackClass: 'fin-decode-feedback is-warn'
    });
  }

  // ── Modo 2: Upload de PDF ou Foto (com compressão client-side + Gemini) ─────
  function dispararUploadBoleto() {
    const inp = document.getElementById('inpArquivoBoleto');
    if (!inp) return;
    inp.value = '';
    inp.click();
  }

  function comprimirImagemParaBase64(file) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      const objUrl = URL.createObjectURL(file);
      img.onload = () => {
        URL.revokeObjectURL(objUrl);
        const maxSide = 1600;
        let w = img.width;
        let h = img.height;
        if (w > maxSide || h > maxSide) {
          if (w > h) {
            h = Math.round((h * maxSide) / w);
            w = maxSide;
          } else {
            w = Math.round((w * maxSide) / h);
            h = maxSide;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, w, h);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.78);
        resolve({ base64: dataUrl.split(',')[1], mime: 'image/jpeg' });
      };
      img.onerror = () => {
        URL.revokeObjectURL(objUrl);
        reject(new Error('Não foi possível processar a imagem.'));
      };
      img.src = objUrl;
    });
  }

  function lerArquivoComoBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const resStr = String(reader.result || '');
        const idx = resStr.indexOf(',');
        resolve({ base64: idx >= 0 ? resStr.slice(idx + 1) : resStr, mime: file.type || 'application/pdf' });
      };
      reader.onerror = () => reject(new Error('Falha ao ler arquivo.'));
      reader.readAsDataURL(file);
    });
  }

  async function processarArquivoSelecionado(event) {
    const file = event?.target?.files?.[0];
    if (!file) return;

    const btnUpload = document.getElementById('btnFinUploadBoleto');
    const textoOriginal = btnUpload ? btnUpload.innerHTML : '';
    if (btnUpload) {
      btnUpload.disabled = true;
      btnUpload.innerHTML = '<span>Lendo documento...</span>';
    }

    try {
      let arquivoObj;
      if (file.type && file.type.startsWith('image/')) {
        arquivoObj = await comprimirImagemParaBase64(file);
      } else {
        if (file.size > 3.8 * 1024 * 1024) {
          if (typeof window.showToast === 'function') {
            window.showToast('PDF acima de 3,8 MB. Tire uma foto ou envie um PDF menor.', 'warning');
          }
          return;
        }
        arquivoObj = await lerArquivoComoBase64(file);
      }

      const { res, data } = await apiFetchFinanceiro('/api/admin/financeiro/ler-boleto', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          arquivo_base64: arquivoObj.base64,
          mime_type: arquivoObj.mime,
          nome_arquivo: file.name,
          auto_salvar: finState.autoSalvar
        })
      });

      if (!res.ok || !data.success) {
        if (data && data.ai_not_configured) {
          if (typeof window.showToast === 'function') {
            window.showToast(data.message, 'warning');
          }
          abrirModalCadastro({
            origem_leitura: 'manual',
            _feedbackHtml: `ℹ️ ${esc(data.message)}`,
            _feedbackClass: 'fin-decode-feedback is-warn'
          });
        } else if (typeof window.showToast === 'function') {
          window.showToast(data?.message || 'Não foi possível ler o documento.', 'error');
        }
        return;
      }

      if (data.auto_salvo && data.conta) {
        if (typeof window.showToast === 'function') {
          window.showToast('✓ Boleto lido pela IA e salvo automaticamente!', 'success');
        }
        await carregarContas(false);
        return;
      }

      const avisos = Array.isArray(data.avisos) ? data.avisos : [];
      let fbHtml = data.validacao_matematica
        ? '✓ <strong>Extraído pela IA com todos os detalhes e validado matematicamente pelo código de barras!</strong>'
        : '⚠️ <strong>Extraído pela IA:</strong> confira os valores antes de salvar.';
      if (data.duplicado && data.conta_existente) {
        fbHtml += `<br>⚠️ <strong>Possível duplicidade:</strong> já cadastrado para "${esc(data.conta_existente.fornecedor)}" (${esc(formatarDataBr(data.conta_existente.data_vencimento))}).`;
      }
      if (avisos.length) {
        fbHtml += `<br><small>${avisos.map(a => esc(a)).join(' ')}</small>`;
      }

      abrirModalCadastro({
        ...data.dados,
        _feedbackHtml: fbHtml,
        _feedbackClass: (data.validacao_matematica && !data.duplicado)
          ? 'fin-decode-feedback is-ok'
          : 'fin-decode-feedback is-warn'
      });
    } catch (err) {
      if (typeof window.showToast === 'function') {
        window.showToast(err?.message || 'Erro ao enviar boleto.', 'error');
      }
    } finally {
      if (btnUpload) {
        btnUpload.disabled = false;
        btnUpload.innerHTML = textoOriginal;
        if (window.lucide) window.lucide.createIcons();
      }
    }
  }

  function onEnterView() {
    verificarAbaDesbloqueada();
    if (window.lucide) window.lucide.createIcons();
  }

  window.FinanceiroModule = {
    onEnterView,
    autenticar,
    bloquear,
    carregarContas,
    atualizarAlertasSilencioso,
    alternarAutoSalvar,
    filtrarSituacao,
    buscar,
    copiarTexto,
    copiarCodigo,
    abrirModalSeletorBanco,
    fecharModalSeletorBanco,
    selecionarBancoEExecutar,
    limparBancoPadrao,
    abrirAppBanco,
    alternarPagamento,
    excluirConta,
    abrirDetalhesPagamento,
    fecharDetalhesPagamento,
    confirmarPagamentoDetalhado,
    reabrirDetalhado,
    abrirModalCadastro,
    fecharModalCadastro,
    abrirModalEditar,
    aoDigitarLinhaDigitavel,
    decodificarNoFormulario,
    salvarContaModal,
    abrirScannerCamera,
    fecharScannerCamera,
    dispararUploadBoleto,
    processarArquivoSelecionado
  };
})();
