(function () {
  'use strict';

  const BANCOS_APP_LINKS = [
    // ── Principais Bancos (separados por finalidade PF / PJ / Segmento) ────────
    { key: 'itau', nome: 'Itaú', subtitulo: 'Conta PF / Varejo', tipo: 'pf', cor: '#ec7000', androidPkg: 'com.itau', iosUrl: 'itau://', webUrl: 'https://www.itau.com.br/' },
    { key: 'itau_empresas', nome: 'Itaú Empresas', subtitulo: 'Conta PJ / Negócios', tipo: 'pj', cor: '#003865', androidPkg: 'com.itau.empresas', iosUrl: 'itauempresas://', webUrl: 'https://www.itau.com.br/empresas/' },
    { key: 'itau_personnalite', nome: 'Itaú Personnalité', subtitulo: 'Alta Renda', tipo: 'pf', cor: '#8b6f47', androidPkg: 'com.itau.personnalite', iosUrl: 'itaupersonnalite://', webUrl: 'https://www.itau.com.br/personnalite/' },
    { key: 'itau_cartoes', nome: 'Itaú Cartões', subtitulo: 'Faturas & Cartões', tipo: 'fintech', cor: '#f97316', androidPkg: 'br.com.itau.cartoes', iosUrl: 'itaucartoes://', webUrl: 'https://www.itau.com.br/cartoes/' },
    { key: 'iti', nome: 'iti Itaú', subtitulo: 'Conta Digital / PIX', tipo: 'fintech', cor: '#ff5277', androidPkg: 'com.itau.iti', iosUrl: 'iti://', webUrl: 'https://iti.itau/' },

    { key: 'bradesco', nome: 'Bradesco', subtitulo: 'Conta PF', tipo: 'pf', cor: '#cc092f', androidPkg: 'com.bradesco', iosUrl: 'bradesco://', webUrl: 'https://banco.bradesco/' },
    { key: 'bradesco_empresas', nome: 'Bradesco Net Empresa', subtitulo: 'Conta PJ / Jurídica', tipo: 'pj', cor: '#990022', androidPkg: 'br.com.bradesco.netempresa', iosUrl: 'bradescoempresa://', webUrl: 'https://www.bradesconetempresa.com.br/' },
    { key: 'bradesco_prime', nome: 'Bradesco Prime', subtitulo: 'Alta Renda', tipo: 'pf', cor: '#881337', androidPkg: 'com.bradesco.prime', iosUrl: 'bradescoprime://', webUrl: 'https://banco.bradesco/prime/' },
    { key: 'next', nome: 'Next (Bradesco)', subtitulo: 'Conta Digital PF', tipo: 'fintech', cor: '#00ff5f', androidPkg: 'br.com.bradesco.next', iosUrl: 'next://', webUrl: 'https://next.me/' },

    { key: 'bb', nome: 'Banco do Brasil', subtitulo: 'Conta PF', tipo: 'pf', cor: '#f8d117', androidPkg: 'br.com.bb.android', iosUrl: 'bb://', webUrl: 'https://www.bb.com.br/' },
    { key: 'bb_empresas', nome: 'BB Empresas', subtitulo: 'Conta PJ / Gerenciador', tipo: 'pj', cor: '#003da5', androidPkg: 'br.com.bb.empresas', iosUrl: 'bbempresas://', webUrl: 'https://www.bb.com.br/pbb/pagina-inicial/empresas/' },

    { key: 'santander', nome: 'Santander', subtitulo: 'Conta PF', tipo: 'pf', cor: '#ec0000', androidPkg: 'com.santander.app', iosUrl: 'santanderbrasil://', webUrl: 'https://www.santander.com.br/' },
    { key: 'santander_empresas', nome: 'Santander Empresas', subtitulo: 'Conta PJ / Negócios', tipo: 'pj', cor: '#b91c1c', androidPkg: 'com.santander.empresas', iosUrl: 'santanderempresas://', webUrl: 'https://www.santander.com.br/empresas/' },
    { key: 'santander_way', nome: 'Santander Way', subtitulo: 'Cartões & Faturas', tipo: 'fintech', cor: '#dc2626', androidPkg: 'br.com.santander.way', iosUrl: 'santanderway://', webUrl: 'https://www.santander.com.br/way/' },

    { key: 'inter', nome: 'Banco Inter', subtitulo: 'Super App PF', tipo: 'pf', cor: '#ff7a00', androidPkg: 'br.com.intermedium', iosUrl: 'https://bancointer.onelink.me/', webUrl: 'https://internetbanking.bancointer.com.br/' },
    { key: 'inter_empresas', nome: 'Inter Empresas', subtitulo: 'Conta Digital PJ / MEI', tipo: 'pj', cor: '#ea580c', androidPkg: 'br.com.intermedium.empresas', iosUrl: 'interempresas://', webUrl: 'https://internetbanking.bancointer.com.br/' },

    { key: 'caixa', nome: 'Caixa Econômica', subtitulo: 'Conta PF / PJ', tipo: 'pf', cor: '#005ca9', androidPkg: 'br.com.gabba.Caixa', iosUrl: 'caixa://', webUrl: 'https://internetbanking.caixa.gov.br/' },
    { key: 'caixa_tem', nome: 'Caixa Tem', subtitulo: 'Conta Digital / PIX', tipo: 'fintech', cor: '#0284c7', androidPkg: 'br.gov.caixa.tem', iosUrl: 'caixatem://', webUrl: 'https://www.caixa.gov.br/caixatem/' },

    { key: 'nubank', nome: 'Nubank', subtitulo: 'Conta PF & PJ', tipo: 'fintech', cor: '#820ad1', androidPkg: 'com.nu.production', iosUrl: 'nubank://', webUrl: 'https://app.nubank.com.br/' },
    { key: 'cora', nome: 'Cora PJ', subtitulo: 'Conta Exclusiva PJ', tipo: 'pj', cor: '#fe3e6d', androidPkg: 'com.cora.app', iosUrl: 'cora://', webUrl: 'https://web.cora.com.br/' },
    { key: 'stone', nome: 'Stone', subtitulo: 'Conta PJ & Maquininha', tipo: 'pj', cor: '#00a868', androidPkg: 'br.com.stone.ton.bank', iosUrl: 'stone://', webUrl: 'https://conta.stone.com.br/' },
    { key: 'ton', nome: 'Ton (Stone)', subtitulo: 'Conta Digital MEI / Autônomo', tipo: 'pj', cor: '#10b981', androidPkg: 'br.com.stone.ton', iosUrl: 'ton://', webUrl: 'https://www.ton.com.br/' },

    { key: 'btg', nome: 'BTG Pactual Banking', subtitulo: 'Conta PF & Investimentos', tipo: 'pf', cor: '#193b68', androidPkg: 'com.btg.pactual.banking', iosUrl: 'btgbanking://', webUrl: 'https://banking.btgpactual.com/' },
    { key: 'btg_empresas', nome: 'BTG Pactual Empresas', subtitulo: 'Conta PJ / Corporativa', tipo: 'pj', cor: '#0f294a', androidPkg: 'com.btg.pactual.empresas', iosUrl: 'btgempresas://', webUrl: 'https://empresas.btgpactual.com/' },

    { key: 'safra', nome: 'Banco Safra', subtitulo: 'Conta PF / Private', tipo: 'pf', cor: '#1e3a5f', androidPkg: 'br.com.safra.banking', iosUrl: 'safra://', webUrl: 'https://www.safra.com.br/' },
    { key: 'safra_empresas', nome: 'Safra Empresas', subtitulo: 'Conta PJ / SafraPay', tipo: 'pj', cor: '#0f2942', androidPkg: 'br.com.safra.empresas', iosUrl: 'safraempresas://', webUrl: 'https://www.safra.com.br/empresas/' },

    // ── Cooperativas de Crédito ────────────────────────────────────────────────
    { key: 'sicoob', nome: 'Sicoob', subtitulo: 'Cooperado PF', tipo: 'coop', cor: '#003641', androidPkg: 'br.com.sicoobnet.mobile', iosUrl: 'sicoob://', webUrl: 'https://www.sicoob.com.br/' },
    { key: 'sicoob_empresas', nome: 'Sicoob Empresarial', subtitulo: 'Cooperativa PJ', tipo: 'coop', cor: '#005966', androidPkg: 'br.com.sicoob.empresarial', iosUrl: 'sicoobempresarial://', webUrl: 'https://www.sicoob.com.br/' },
    { key: 'sicredi', nome: 'Sicredi', subtitulo: 'Associado PF / PJ', tipo: 'coop', cor: '#3fa110', androidPkg: 'br.com.sicredi.app', iosUrl: 'sicredi://', webUrl: 'https://www.sicredi.com.br/' },
    { key: 'sicredi_x', nome: 'Sicredi X', subtitulo: 'Conta Digital / PJ', tipo: 'coop', cor: '#65a30d', androidPkg: 'br.com.sicredix', iosUrl: 'sicredix://', webUrl: 'https://www.sicredi.com.br/' },
    { key: 'ailos', nome: 'Ailos (Viacredi)', subtitulo: 'Cooperativa PF / PJ', tipo: 'coop', cor: '#007a87', androidPkg: 'br.com.ailos.mobile', iosUrl: 'ailos://', webUrl: 'https://www.ailos.coop.br/' },
    { key: 'unicred', nome: 'Unicred Mobile', subtitulo: 'Cooperativa PF / PJ', tipo: 'coop', cor: '#14532d', androidPkg: 'br.com.unicred.mobile', iosUrl: 'unicred://', webUrl: 'https://www.unicred.com.br/' },
    { key: 'cresol', nome: 'Cresol', subtitulo: 'Cooperativa PF / PJ', tipo: 'coop', cor: '#d97706', androidPkg: 'br.com.cresol.app', iosUrl: 'cresol://', webUrl: 'https://cresol.com.br/' },

    // ── Bancos Regionais, Públicos e Médios ────────────────────────────────────
    { key: 'banrisul', nome: 'Banrisul Digital', subtitulo: 'Conta PF / PJ (RS)', tipo: 'pf', cor: '#0066b3', androidPkg: 'br.com.banrisul.mobile', iosUrl: 'banrisul://', webUrl: 'https://www.banrisul.com.br/' },
    { key: 'banestes', nome: 'Banestes', subtitulo: 'Banco do ES PF / PJ', tipo: 'pf', cor: '#1d4ed8', androidPkg: 'br.com.banestes.app', iosUrl: 'banestes://', webUrl: 'https://www.banestes.com.br/' },
    { key: 'brb', nome: 'BRB Mobile', subtitulo: 'Banco de Brasília', tipo: 'pf', cor: '#0369a1', androidPkg: 'br.com.brb.banknet', iosUrl: 'brbmobile://', webUrl: 'https://novo.brb.com.br/' },
    { key: 'bnb', nome: 'Banco do Nordeste', subtitulo: 'BNB Mobile / Agro / PJ', tipo: 'pf', cor: '#be123c', androidPkg: 'br.gov.bnb.mobile', iosUrl: 'bnb://', webUrl: 'https://www.bnb.gov.br/' },
    { key: 'basa', nome: 'Banco da Amazônia', subtitulo: 'BASA Digital PF / PJ', tipo: 'pf', cor: '#15803d', androidPkg: 'br.com.basa.mobile', iosUrl: 'basa://', webUrl: 'https://www.bancoamazonia.com.br/' },
    { key: 'banpara', nome: 'Banpará', subtitulo: 'Banco do Pará', tipo: 'pf', cor: '#0284c7', androidPkg: 'br.com.banpara.app', iosUrl: 'banpara://', webUrl: 'https://www.banpara.b.br/' },
    { key: 'banese', nome: 'Banese', subtitulo: 'Banco de Sergipe', tipo: 'pf', cor: '#16a34a', androidPkg: 'br.com.banese.mobile', iosUrl: 'banese://', webUrl: 'https://www.banese.com.br/' },
    { key: 'mercantil', nome: 'Banco Mercantil', subtitulo: 'Conta PF', tipo: 'pf', cor: '#0f766e', androidPkg: 'br.com.mercantil.app', iosUrl: 'mercantil://', webUrl: 'https://www.bancomercantil.com.br/' },
    { key: 'daycoval', nome: 'Banco Daycoval', subtitulo: 'Conta PF & PJ', tipo: 'pj', cor: '#1e40af', androidPkg: 'br.com.daycoval.app', iosUrl: 'daycoval://', webUrl: 'https://www.daycoval.com.br/' },
    { key: 'sofisa', nome: 'Sofisa Direto', subtitulo: 'Conta & Investimentos', tipo: 'fintech', cor: '#065f46', androidPkg: 'br.com.sofisadireto', iosUrl: 'sofisadireto://', webUrl: 'https://www.sofisadireto.com.br/' },

    // ── Bancos Digitais, Carteiras e Adquirentes ───────────────────────────────
    { key: 'c6', nome: 'C6 Bank', subtitulo: 'Conta PF, MEI & Empresas', tipo: 'fintech', cor: '#242424', androidPkg: 'com.c6bank.app', iosUrl: 'c6bank://', webUrl: 'https://www.c6bank.com.br/' },
    { key: 'neon', nome: 'Neon', subtitulo: 'Conta Digital PF / MEI', tipo: 'fintech', cor: '#00a5f0', androidPkg: 'br.com.neon', iosUrl: 'neon://', webUrl: 'https://neon.com.br/' },
    { key: 'pan', nome: 'Banco Pan', subtitulo: 'Conta Digital & Cartões', tipo: 'fintech', cor: '#0091ff', androidPkg: 'br.com.bancopan.app', iosUrl: 'bancopan://', webUrl: 'https://www.bancopan.com.br/' },
    { key: 'bmg', nome: 'Banco BMG', subtitulo: 'Conta Digital', tipo: 'fintech', cor: '#f97316', androidPkg: 'br.com.bancobmg.bmg', iosUrl: 'bancobmg://', webUrl: 'https://www.bancobmg.com.br/' },
    { key: 'agibank', nome: 'Agibank', subtitulo: 'Conta Digital', tipo: 'fintech', cor: '#2563eb', androidPkg: 'br.com.agibank.mobile', iosUrl: 'agibank://', webUrl: 'https://www.agibank.com.br/' },
    { key: 'xp', nome: 'XP Investimentos', subtitulo: 'Conta Digital & Cartão', tipo: 'fintech', cor: '#eab308', androidPkg: 'br.com.xp.carteira', iosUrl: 'xp://', webUrl: 'https://www.xpi.com.br/' },
    { key: 'will', nome: 'Will Bank', subtitulo: 'Conta Digital & Cartão', tipo: 'fintech', cor: '#facc15', androidPkg: 'br.com.willbank', iosUrl: 'willbank://', webUrl: 'https://www.willbank.com.br/' },
    { key: 'mercadopago', nome: 'Mercado Pago', subtitulo: 'Conta PF & Negócios', tipo: 'fintech', cor: '#009ee3', androidPkg: 'com.mercadopago.wallet', iosUrl: 'mercadopago://', webUrl: 'https://www.mercadopago.com.br/' },
    { key: 'pagbank', nome: 'PagBank (PagSeguro)', subtitulo: 'Conta PF & PJ', tipo: 'fintech', cor: '#1eb980', androidPkg: 'br.com.uol.ps.myaccount', iosUrl: 'pagseguro://', webUrl: 'https://acesso.pagbank.com.br/' },
    { key: 'picpay', nome: 'PicPay', subtitulo: 'Carteira & Conta PF', tipo: 'fintech', cor: '#11c76f', androidPkg: 'com.picpay', iosUrl: 'picpay://', webUrl: 'https://www.picpay.com/' },
    { key: 'picpay_negocios', nome: 'PicPay Negócios', subtitulo: 'Conta PJ / Empresas', tipo: 'pj', cor: '#059669', androidPkg: 'com.picpay.business', iosUrl: 'picpaynegocios://', webUrl: 'https://picpay.com/empresas' },
    { key: 'efi', nome: 'Efí Bank (Gerencianet)', subtitulo: 'Conta PJ & Boletos', tipo: 'pj', cor: '#f37021', androidPkg: 'br.com.gerencianet.app', iosUrl: 'efibank://', webUrl: 'https://sejaefi.com.br/' },
    { key: 'asaas', nome: 'Asaas', subtitulo: 'Conta PJ / Cobranças', tipo: 'pj', cor: '#0030b9', androidPkg: 'com.asaas', iosUrl: 'asaas://', webUrl: 'https://www.asaas.com/' },
    { key: 'infinitepay', nome: 'InfinitePay', subtitulo: 'Conta PJ & PIX', tipo: 'pj', cor: '#10b981', androidPkg: 'io.cloudwalk.infinitepay', iosUrl: 'infinitepay://', webUrl: 'https://app.infinitepay.io/' },
    { key: 'sumup', nome: 'SumUp Bank', subtitulo: 'Conta PJ / Autônomos', tipo: 'pj', cor: '#3b82f6', androidPkg: 'com.sumup.bank', iosUrl: 'sumupbank://', webUrl: 'https://www.sumup.com/pt-br/' },
    { key: '99pay', nome: '99Pay', subtitulo: 'Carteira Digital & Boletos', tipo: 'fintech', cor: '#fbbf24', androidPkg: 'com.taxis99', iosUrl: 'taxis99://', webUrl: 'https://99app.com/99pay/' },
    { key: 'recargapay', nome: 'RecargaPay', subtitulo: 'Pagamentos & Boletos', tipo: 'fintech', cor: '#0ea5e9', androidPkg: 'com.recargapay', iosUrl: 'recargapay://', webUrl: 'https://recargapay.com.br/' },
    { key: 'wise', nome: 'Wise', subtitulo: 'Conta Global / Internacional', tipo: 'fintech', cor: '#9fe870', androidPkg: 'com.transferwise.android', iosUrl: 'wise://', webUrl: 'https://wise.com/' },
    { key: 'nomad', nome: 'Nomad', subtitulo: 'Conta Global / Dólar', tipo: 'fintech', cor: '#facc15', androidPkg: 'com.nomad.app', iosUrl: 'nomad://', webUrl: 'https://www.nomadglobal.com/' }
  ];

  function carregarBancosFavoritos() {
    try {
      const raw = localStorage.getItem('fin_bancos_favoritos');
      const arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr.map(String) : [];
    } catch {
      return [];
    }
  }

  const finState = {
    contas: [],
    rascunhos: [],
    pollTimer: null,
    kpis: {},
    hoje: '',
    aiHabilitada: false,
    autoSalvar: localStorage.getItem('fin_auto_salvar') === 'true',
    bancoPadraoKey: localStorage.getItem('fin_banco_padrao') || '',
    bancosFavoritos: carregarBancosFavoritos(),
    bancoFiltroCategoria: 'todos',
    bancoBuscaTermo: '',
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
        finState.rascunhos = data.rascunhos || [];
        finState.kpis = data.kpis || {};
        finState.hoje = data.hoje || '';
        finState.aiHabilitada = Boolean(data.ai_habilitada);
        atualizarBadgeStatusIA();

        renderizarAlertasVisuais({
          atrasados: finState.kpis.atrasados_qtd || 0,
          vence_hoje: finState.kpis.hoje_qtd || 0,
          proximos_7_dias: finState.kpis.proximos_qtd || 0
        });
        renderizarRascunhos();
        gerenciarPollingRascunhos();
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

  // ── Caixa de Entrada Persistente: Boletos Aguardando Confirmação ────────────
  function renderizarRascunhos() {
    const container = document.getElementById('finRascunhosContainer');
    if (!container) return;

    const lista = finState.rascunhos || [];
    if (!lista.length) {
      container.style.display = 'none';
      container.innerHTML = '';
      return;
    }

    const prontos = lista.filter(r => r.status === 'pronto').length;
    const processando = lista.filter(r => r.status === 'processando').length;

    container.style.display = 'block';
    container.innerHTML = `
      <div class="fin-rascunhos-box">
        <div class="fin-rascunhos-head">
          <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
            <span class="fin-rascunhos-title">📥 Boletos Aguardando Confirmação (${lista.length})</span>
            ${processando > 0 ? `<span class="fin-status-pill pill-proximo">⏳ ${processando} processando...</span>` : ''}
            ${prontos > 0 ? `<span class="fin-status-pill pill-pago">✓ ${prontos} pronto(s)</span>` : ''}
          </div>
          <button type="button" class="btn btn-secondary btn-sm" style="padding: 4px 10px; font-size: 11.5px; height: 30px;" onclick="window.FinanceiroModule.descartarTodosRascunhos()">
            Limpar Fila
          </button>
        </div>
        <div class="fin-rascunhos-list">
          ${lista.map(r => {
            if (r.status === 'processando') {
              return `
                <div class="fin-rascunho-item is-processing">
                  <div class="fin-rascunho-info">
                    <div class="fin-rascunho-name">⏳ ${esc(r.nome_arquivo || 'Documento em leitura...')}</div>
                    <div class="fin-rascunho-sub">Processando documento — você pode sair desta página e voltar para confirmar depois.</div>
                  </div>
                  <div class="fin-rascunho-actions">
                    <button type="button" class="btn btn-secondary btn-sm" onclick="window.FinanceiroModule.descartarRascunho(${r.id})" title="Cancelar/Remover">✕</button>
                  </div>
                </div>
              `;
            }

            if (r.status === 'erro') {
              return `
                <div class="fin-rascunho-item is-error">
                  <div class="fin-rascunho-info">
                    <div class="fin-rascunho-name">⚠️ ${esc(r.nome_arquivo || 'Falha na leitura')}</div>
                    <div class="fin-rascunho-sub" style="color: #fca5a5;">${esc(r.erro_msg || 'Não foi possível extrair os dados do arquivo.')}</div>
                  </div>
                  <div class="fin-rascunho-actions">
                    <button type="button" class="btn btn-secondary btn-sm" onclick="window.FinanceiroModule.descartarRascunho(${r.id})">Descartar</button>
                  </div>
                </div>
              `;
            }

            const d = r.dados || {};
            const fornecedor = d.fornecedor || r.nome_arquivo || 'Beneficiário não identificado';
            const valorTxt = d.valor ? formatarMoeda(d.valor) : 'Valor a conferir';
            const vencTxt = d.data_vencimento ? `Venc. ${formatarDataBr(d.data_vencimento)}` : 'Sem data';
            const bancoTxt = d.banco ? ` • ${d.banco}` : '';

            return `
              <div class="fin-rascunho-item is-ready">
                <div class="fin-rascunho-info">
                  <div style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap;">
                    <span class="fin-rascunho-name">${esc(fornecedor)}</span>
                    ${r.validacao_matematica
                      ? '<span class="fin-status-pill pill-pago">✓ Cód. Validado</span>'
                      : '<span class="fin-status-pill pill-hoje">⚠️ Conferir Dados</span>'}
                    ${r.duplicado
                      ? '<span class="fin-status-pill pill-atrasado">⚠️ Possível Duplicidade</span>'
                      : ''}
                  </div>
                  <div class="fin-rascunho-sub">
                    <strong>${esc(valorTxt)}</strong> • ${esc(vencTxt)}${esc(bancoTxt)}
                    ${r.nome_arquivo ? ` • <em>${esc(r.nome_arquivo)}</em>` : ''}
                  </div>
                </div>
                <div class="fin-rascunho-actions">
                  <button type="button" class="btn btn-gold btn-sm" style="font-weight: 800;" onclick="window.FinanceiroModule.conferirRascunho(${r.id})">
                    <i data-lucide="check-square" style="width: 14px; height: 14px;"></i>
                    <span>Revisar &amp; Salvar</span>
                  </button>
                  <button type="button" class="btn btn-secondary btn-icon btn-sm" onclick="window.FinanceiroModule.descartarRascunho(${r.id})" title="Descartar leitura">
                    <i data-lucide="trash-2"></i>
                  </button>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      </div>
    `;
  }

  function gerenciarPollingRascunhos() {
    const temProcessando = (finState.rascunhos || []).some(r => r.status === 'processando');
    if (temProcessando && !finState.pollTimer) {
      finState.pollTimer = setInterval(async () => {
        if (!isDesbloqueado()) {
          clearInterval(finState.pollTimer);
          finState.pollTimer = null;
          return;
        }
        try {
          const { res, data } = await apiFetchFinanceiro(`/api/admin/financeiro/rascunhos?_t=${Date.now()}`, { cache: 'no-store' });
          if (res.ok && data && data.success) {
            finState.rascunhos = data.rascunhos || [];
            renderizarRascunhos();
            if (window.lucide) window.lucide.createIcons();
            if (!finState.rascunhos.some(r => r.status === 'processando')) {
              clearInterval(finState.pollTimer);
              finState.pollTimer = null;
            }
          }
        } catch (_) {}
      }, 3000);
    } else if (!temProcessando && finState.pollTimer) {
      clearInterval(finState.pollTimer);
      finState.pollTimer = null;
    }
  }

  function conferirRascunho(rascunhoId) {
    const r = (finState.rascunhos || []).find(item => Number(item.id) === Number(rascunhoId));
    if (!r) return;

    const avisos = Array.isArray(r.avisos) ? r.avisos : [];
    let fbHtml = r.validacao_matematica
      ? '✓ <strong>Documento lido e validado pelo código de barras!</strong> Confira abaixo e clique em Salvar.'
      : '⚠️ <strong>Documento importado:</strong> confira o valor e o vencimento antes de salvar.';
    if (r.duplicado && r.conta_existente) {
      fbHtml += `<br>⚠️ <strong>Possível duplicidade:</strong> já cadastrado para "${esc(r.conta_existente.fornecedor)}" (${esc(formatarDataBr(r.conta_existente.data_vencimento))}).`;
    }
    if (avisos.length) {
      fbHtml += `<br><small>${avisos.map(a => esc(a)).join(' ')}</small>`;
    }

    abrirModalCadastro({
      ...(r.dados || {}),
      rascunho_id: r.id,
      _feedbackHtml: fbHtml,
      _feedbackClass: (r.validacao_matematica && !r.duplicado)
        ? 'fin-decode-feedback is-ok'
        : 'fin-decode-feedback is-warn'
    });
  }

  async function descartarRascunho(id) {
    try {
      const { res, data } = await apiFetchFinanceiro('/api/admin/financeiro/rascunhos/descartar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id })
      });
      if (res.ok && data.success) {
        finState.rascunhos = (finState.rascunhos || []).filter(r => Number(r.id) !== Number(id));
        renderizarRascunhos();
        gerenciarPollingRascunhos();
        if (window.lucide) window.lucide.createIcons();
      }
    } catch (_) {}
  }

  async function descartarTodosRascunhos() {
    if (!confirm('Descartar todas as leituras aguardando conferência?')) return;
    try {
      const { res, data } = await apiFetchFinanceiro('/api/admin/financeiro/rascunhos/descartar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ todos: true })
      });
      if (res.ok && data.success) {
        finState.rascunhos = [];
        renderizarRascunhos();
        gerenciarPollingRascunhos();
        if (typeof window.showToast === 'function') window.showToast('Fila de leituras limpa.', 'info');
      }
    } catch (_) {}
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

  const COMPE_TO_BANCO_KEY = {
    '341': { pf: 'itau', pj: 'itau_empresas' },
    '077': { pf: 'inter', pj: 'inter_empresas' },
    '237': { pf: 'bradesco', pj: 'bradesco_empresas' },
    '001': { pf: 'bb', pj: 'bb_empresas' },
    '033': { pf: 'santander', pj: 'santander_empresas' },
    '104': { pf: 'caixa', pj: 'caixa' },
    '260': { pf: 'nubank', pj: 'nubank' },
    '403': { pf: 'cora', pj: 'cora' },
    '197': { pf: 'stone', pj: 'stone' },
    '208': { pf: 'btg', pj: 'btg_empresas' },
    '422': { pf: 'safra', pj: 'safra_empresas' },
    '756': { pf: 'sicoob', pj: 'sicoob_empresas' },
    '748': { pf: 'sicredi', pj: 'sicredi' },
    '085': { pf: 'ailos', pj: 'ailos' },
    '136': { pf: 'unicred', pj: 'unicred' },
    '133': { pf: 'cresol', pj: 'cresol' },
    '336': { pf: 'c6', pj: 'c6' },
    '323': { pf: 'mercadopago', pj: 'mercadopago' },
    '290': { pf: 'pagbank', pj: 'pagbank' },
    '380': { pf: 'picpay', pj: 'picpay_negocios' },
    '364': { pf: 'efi', pj: 'efi' },
    '461': { pf: 'asaas', pj: 'asaas' },
    '655': { pf: 'neon', pj: 'neon' },
    '536': { pf: 'neon', pj: 'neon' },
    '623': { pf: 'pan', pj: 'pan' },
    '318': { pf: 'bmg', pj: 'bmg' },
    '121': { pf: 'agibank', pj: 'agibank' },
    '348': { pf: 'xp', pj: 'xp' },
    '280': { pf: 'will', pj: 'will' },
    '041': { pf: 'banrisul', pj: 'banrisul' },
    '021': { pf: 'banestes', pj: 'banestes' },
    '070': { pf: 'brb', pj: 'brb' },
    '004': { pf: 'bnb', pj: 'bnb' },
    '003': { pf: 'basa', pj: 'basa' },
    '037': { pf: 'banpara', pj: 'banpara' },
    '047': { pf: 'banese', pj: 'banese' },
    '389': { pf: 'mercantil', pj: 'mercantil' },
    '707': { pf: 'daycoval', pj: 'daycoval' },
    '637': { pf: 'sofisa', pj: 'sofisa' }
  };

  function isBoletoPJ(conta) {
    if (!conta) return false;
    const bancoTxt = norm(conta.banco || '');
    if (/(empresas|empresarial|net empresa|negocios|\bpj\b)/.test(bancoTxt)) return true;
    if (/(personnalite|prime|caixa tem|\biti\b|\bnext\b|\bway\b|cartoes)/.test(bancoTxt)) return false;

    const pagadorRaw = String(conta.pagador || '');
    if (/\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}/.test(pagadorRaw)) return true;
    const pagadorNorm = norm(pagadorRaw);
    if (/\b(ltda|s\/a|s\.a|eireli|epp|mei|comercio|restaurante|carnes|alimentos|distribuidora|frigorifico|empresa)\b/.test(pagadorNorm)) {
      return true;
    }
    if (/\d{3}\.?\d{3}\.?\d{3}-?\d{2}/.test(pagadorRaw)) return false;

    const docFornecedor = String(conta.cnpj_fornecedor || '').replace(/\D/g, '');
    if (docFornecedor.length === 14) return true;
    if (docFornecedor.length === 11) return false;

    const fornecedorRaw = String(conta.fornecedor || '');
    if (/^\d{2}[\s.]?\d{3}[\s.]?\d{3}\b/.test(fornecedorRaw)) return true;
    if (/\b(ltda|s\/a|s\.a|eireli|epp|mei)\b/.test(norm(fornecedorRaw))) return true;

    return false;
  }

  function encontrarBancoPorKey(key) {
    return BANCOS_APP_LINKS.find(b => b.key === key) || null;
  }

  function detectarBancoCorrespondente(conta) {
    if (!conta) return null;
    const bancoTxt = norm(conta.banco || '');

    // 1. Sub-apps explícitos mencionados no nome do banco
    const subAppRules = [
      [/personnalite/, 'itau_personnalite'],
      [/itau.*empresas/, 'itau_empresas'],
      [/itau.*cartoes/, 'itau_cartoes'],
      [/\biti\b/, 'iti'],
      [/net empresa|bradesco.*empresas/, 'bradesco_empresas'],
      [/bradesco.*prime/, 'bradesco_prime'],
      [/\bnext\b/, 'next'],
      [/bb.*empresas/, 'bb_empresas'],
      [/santander.*empresas/, 'santander_empresas'],
      [/santander.*way/, 'santander_way'],
      [/inter.*empresas/, 'inter_empresas'],
      [/caixa tem/, 'caixa_tem'],
      [/btg.*empresas/, 'btg_empresas'],
      [/safra.*empresas/, 'safra_empresas'],
      [/sicoob.*empresarial|sicoob.*empresas/, 'sicoob_empresas'],
      [/sicredi x/, 'sicredi_x'],
      [/picpay.*negocios/, 'picpay_negocios'],
      [/infinitepay/, 'infinitepay'],
      [/sumup/, 'sumup'],
      [/99pay/, '99pay'],
      [/recargapay/, 'recargapay'],
      [/\bton\b/, 'ton'],
      [/wise/, 'wise'],
      [/nomad/, 'nomad']
    ];
    for (const [regex, key] of subAppRules) {
      if (regex.test(bancoTxt)) {
        const found = encontrarBancoPorKey(key);
        if (found) return found;
      }
    }

    // 2. Código COMPE de 3 dígitos extraído da linha digitável / código de barras / banco
    const pj = isBoletoPJ(conta);
    const digits = String(conta.codigo_barras || conta.linha_digitavel || '').replace(/\D/g, '');
    let compe = '';
    if (digits.length >= 44 && !digits.startsWith('8')) {
      compe = digits.slice(0, 3);
    } else {
      const m = String(conta.banco || '').trim().match(/^(\d{3})\b/);
      if (m && !m[1].startsWith('8')) compe = m[1];
    }
    if (compe && COMPE_TO_BANCO_KEY[compe]) {
      const pair = COMPE_TO_BANCO_KEY[compe];
      const found = encontrarBancoPorKey(pj ? pair.pj : pair.pf);
      if (found) return found;
    }

    // 3. Correspondência textual pelo nome do banco (respeitando PF vs PJ)
    if (bancoTxt) {
      const textRules = [
        [/itau/, { pf: 'itau', pj: 'itau_empresas' }],
        [/\binter\b/, { pf: 'inter', pj: 'inter_empresas' }],
        [/nubank|nu pagamentos/, { pf: 'nubank', pj: 'nubank' }],
        [/bradesco/, { pf: 'bradesco', pj: 'bradesco_empresas' }],
        [/banco do brasil|\bbb\b/, { pf: 'bb', pj: 'bb_empresas' }],
        [/santander/, { pf: 'santander', pj: 'santander_empresas' }],
        [/\bcaixa\b|cef/, { pf: 'caixa', pj: 'caixa' }],
        [/cora/, { pf: 'cora', pj: 'cora' }],
        [/stone/, { pf: 'stone', pj: 'stone' }],
        [/btg/, { pf: 'btg', pj: 'btg_empresas' }],
        [/safra/, { pf: 'safra', pj: 'safra_empresas' }],
        [/sicoob/, { pf: 'sicoob', pj: 'sicoob_empresas' }],
        [/sicredi/, { pf: 'sicredi', pj: 'sicredi' }],
        [/ailos|viacredi/, { pf: 'ailos', pj: 'ailos' }],
        [/unicred/, { pf: 'unicred', pj: 'unicred' }],
        [/cresol/, { pf: 'cresol', pj: 'cresol' }],
        [/\bc6\b/, { pf: 'c6', pj: 'c6' }],
        [/neon/, { pf: 'neon', pj: 'neon' }],
        [/\bpan\b/, { pf: 'pan', pj: 'pan' }],
        [/\bbmg\b/, { pf: 'bmg', pj: 'bmg' }],
        [/agibank/, { pf: 'agibank', pj: 'agibank' }],
        [/\bxp\b/, { pf: 'xp', pj: 'xp' }],
        [/\bwill\b/, { pf: 'will', pj: 'will' }],
        [/mercado pago|mercadopago/, { pf: 'mercadopago', pj: 'mercadopago' }],
        [/pagbank|pagseguro/, { pf: 'pagbank', pj: 'pagbank' }],
        [/picpay/, { pf: 'picpay', pj: 'picpay_negocios' }],
        [/efi|gerencianet/, { pf: 'efi', pj: 'efi' }],
        [/asaas/, { pf: 'asaas', pj: 'asaas' }],
        [/banrisul/, { pf: 'banrisul', pj: 'banrisul' }],
        [/banestes/, { pf: 'banestes', pj: 'banestes' }],
        [/\bbrb\b/, { pf: 'brb', pj: 'brb' }],
        [/nordeste|\bbnb\b/, { pf: 'bnb', pj: 'bnb' }],
        [/amazonia|\bbasa\b/, { pf: 'basa', pj: 'basa' }],
        [/banpara/, { pf: 'banpara', pj: 'banpara' }],
        [/banese/, { pf: 'banese', pj: 'banese' }],
        [/mercantil/, { pf: 'mercantil', pj: 'mercantil' }],
        [/daycoval/, { pf: 'daycoval', pj: 'daycoval' }],
        [/sofisa/, { pf: 'sofisa', pj: 'sofisa' }]
      ];
      for (const [regex, pair] of textRules) {
        if (regex.test(bancoTxt)) {
          const found = encontrarBancoPorKey(pj ? pair.pj : pair.pf);
          if (found) return found;
        }
      }
    }

    return null;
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

      const bancoAlvo = detectarBancoCorrespondente(c) || bancoFav;
      const labelPagarBtn = bancoAlvo ? `Pagar • ${bancoAlvo.nome}` : 'Pagar';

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
              <button type="button" class="btn btn-gold btn-sm fin-btn-bank" onclick="window.FinanceiroModule.abrirAppBanco(${c.id})" title="Copia o código e abre o app do banco correspondente">
                <i data-lucide="landmark"></i>
                <span>${esc(labelPagarBtn)}</span>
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
              ${c.status === 'pendente' ? `
                <button type="button" class="btn btn-secondary btn-icon btn-sm" onclick="window.FinanceiroModule.abrirModalSeletorBanco(${c.id})" title="Escolher outro app de banco">
                  <i data-lucide="arrow-left-right"></i>
                </button>
              ` : ''}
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

  // ── Lançador Completo para App do Banco / Internet Banking (55+ Bancos & Finalidades) ──
  function alternarFavoritoBanco(bancoKey, event) {
    if (event) event.stopPropagation();
    const set = new Set(finState.bancosFavoritos || []);
    if (set.has(bancoKey)) {
      set.delete(bancoKey);
    } else {
      set.add(bancoKey);
    }
    finState.bancosFavoritos = Array.from(set);
    try { localStorage.setItem('fin_bancos_favoritos', JSON.stringify(finState.bancosFavoritos)); } catch (_) {}
    renderizarGridBancos();
  }

  function filtrarBancosModal(termo) {
    finState.bancoBuscaTermo = termo || '';
    renderizarGridBancos();
  }

  function definirCategoriaBanco(cat) {
    finState.bancoFiltroCategoria = cat || 'todos';
    document.querySelectorAll('[data-bank-cat]').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.bankCat === finState.bancoFiltroCategoria);
    });
    renderizarGridBancos();
  }

  function buildBancoTileHtml(b, padrao, favSet) {
    const isFav = favSet.has(b.key);
    return `
      <div class="fin-bank-tile-wrap ${padrao === b.key ? 'is-selected' : ''}">
        <button type="button" class="fin-bank-tile" onclick="window.FinanceiroModule.selecionarBancoEExecutar('${b.key}')">
          <span class="fin-bank-dot" style="background: ${b.cor};"></span>
          <span class="fin-bank-text">
            <strong>${esc(b.nome)}</strong>
            ${b.subtitulo ? `<small>${esc(b.subtitulo)}</small>` : ''}
          </span>
        </button>
        <button type="button" class="fin-bank-fav-btn ${isFav ? 'is-fav' : ''}" onclick="window.FinanceiroModule.alternarFavoritoBanco('${b.key}', event)" title="${isFav ? 'Remover dos favoritos' : 'Fixar nos meus bancos'}">
          ${isFav ? '★' : '☆'}
        </button>
      </div>
    `;
  }

  function renderizarGridBancos() {
    const favSec = document.getElementById('finFavoritosSection');
    const favGrid = document.getElementById('gridBancosFavoritos');
    const grid = document.getElementById('gridBancosApp');
    const countEl = document.getElementById('finBancosCountLabel');
    if (!grid) return;

    const padrao = finState.bancoPadraoKey;
    const favSet = new Set(finState.bancosFavoritos || []);
    const termo = norm(finState.bancoBuscaTermo);
    const cat = finState.bancoFiltroCategoria || 'todos';

    // Favoritos no topo (só aparecem quando não filtrados fora pela busca)
    const favBancos = BANCOS_APP_LINKS.filter(b => {
      if (!favSet.has(b.key)) return false;
      if (termo && !norm(`${b.nome} ${b.subtitulo}`).includes(termo)) return false;
      return true;
    });
    if (favSec && favGrid) {
      if (favBancos.length > 0) {
        favSec.style.display = 'block';
        favGrid.innerHTML = favBancos.map(b => buildBancoTileHtml(b, padrao, favSet)).join('');
      } else {
        favSec.style.display = 'none';
        favGrid.innerHTML = '';
      }
    }

    const filtrados = BANCOS_APP_LINKS.filter(b => {
      if (cat !== 'todos' && b.tipo !== cat) return false;
      if (termo && !norm(`${b.nome} ${b.subtitulo} ${b.tipo}`).includes(termo)) return false;
      return true;
    });

    if (countEl) {
      countEl.textContent = `${filtrados.length} app(s) disponíveis (toque na ☆ para fixar seus favoritos)`;
    }

    if (!filtrados.length) {
      grid.innerHTML = '<div style="grid-column: 1 / -1; text-align: center; padding: 18px; color: var(--text-muted); font-size: 12.5px;">Nenhum banco encontrado com esse filtro.</div>';
      return;
    }

    grid.innerHTML = filtrados.map(b => buildBancoTileHtml(b, padrao, favSet)).join('');
  }

  function abrirModalSeletorBanco(contaId) {
    finState.bancoModalContaId = contaId;
    finState.bancoBuscaTermo = '';
    finState.bancoFiltroCategoria = 'todos';

    const modal = document.getElementById('modalAbrirBanco');
    const chk = document.getElementById('chkLembrarBancoPadrao');
    const inpBusca = document.getElementById('inpBuscaBancoApp');
    if (!modal) return;

    if (chk) chk.checked = true;
    if (inpBusca) inpBusca.value = '';
    document.querySelectorAll('[data-bank-cat]').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.bankCat === 'todos');
    });

    renderizarGridBancos();
    modal.style.display = 'flex';
    if (window.lucide) window.lucide.createIcons();
    if (inpBusca) setTimeout(() => inpBusca.focus(), 80);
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
    let banco = bancoKey ? encontrarBancoPorKey(bancoKey) : null;

    if (!banco && c) {
      banco = detectarBancoCorrespondente(c);
    }
    if (!banco) {
      banco = obterBancoPadraoObj();
    }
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
      ia_upload: 'Importação PDF / Foto',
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
    const bancoAlvo = detectarBancoCorrespondente(c) || obterBancoPadraoObj();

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
            <span>${bancoAlvo ? `Pagar no ${esc(bancoAlvo.nome)}` : 'Pagar no App do Banco'}</span>
          </button>
          <button type="button" class="btn btn-secondary btn-sm" onclick="window.FinanceiroModule.abrirModalSeletorBanco(${c.id})" title="Escolher outro banco">
            Outro Banco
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
    setVal('inpFinRascunhoId', d.rascunho_id || '');
    const tituloEl = document.getElementById('tituloModalContaPagar');
    if (tituloEl) tituloEl.textContent = d.id ? 'Editar Conta a Pagar' : (d.rascunho_id ? 'Conferir & Salvar Boleto' : 'Registrar Boleto / Conta a Pagar');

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
    const rascunhoId = getVal('inpFinRascunhoId');
    const payload = {
      id: id ? Number(id) : null,
      rascunho_id: rascunhoId ? Number(rascunhoId) : null,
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

  // ── Modo 2: Upload de PDF ou Foto (com compressão client-side) ─────────────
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
    const input = event?.target;
    const files = Array.from(input?.files || []);
    if (!files.length) return;

    const btnUpload = document.getElementById('btnFinUploadBoleto');
    const textoOriginal = btnUpload ? btnUpload.innerHTML : '';
    if (btnUpload) {
      btnUpload.disabled = true;
      btnUpload.innerHTML = `<span>Processando ${files.length > 1 ? `${files.length} arquivos` : 'documento'}...</span>`;
    }

    if (typeof window.showToast === 'function') {
      window.showToast(
        files.length > 1
          ? `Importando ${files.length} boletos... Eles ficarão salvos em "Aguardando Confirmação" mesmo se você sair da página.`
          : 'Lendo documento... Você pode sair da página; o boleto ficará salvo em "Aguardando Confirmação".',
        'info'
      );
    }

    let ultimoSucesso = null;
    let qtdSucesso = 0;

    try {
      for (const file of files) {
        let arquivoObj;
        if (file.type && file.type.startsWith('image/')) {
          arquivoObj = await comprimirImagemParaBase64(file);
        } else {
          if (file.size > 3.8 * 1024 * 1024) {
            if (typeof window.showToast === 'function') {
              window.showToast(`${file.name}: PDF acima de 3,8 MB. Tire uma foto ou envie um PDF menor.`, 'warning');
            }
            continue;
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
            auto_salvar: false
          })
        });

        if (!res.ok || !data.success) {
          if (data && data.ai_not_configured) {
            if (typeof window.showToast === 'function') window.showToast(data.message, 'warning');
            abrirModalCadastro({
              origem_leitura: 'manual',
              _feedbackHtml: `ℹ️ ${esc(data.message)}`,
              _feedbackClass: 'fin-decode-feedback is-warn'
            });
            return;
          }
          if (typeof window.showToast === 'function') {
            window.showToast(`${file.name}: ${data?.message || 'Não foi possível ler o documento.'}`, 'error');
          }
          continue;
        }

        qtdSucesso += 1;
        ultimoSucesso = data;
      }

      await carregarContas(false);

      if (files.length === 1 && qtdSucesso === 1 && ultimoSucesso) {
        const avisos = Array.isArray(ultimoSucesso.avisos) ? ultimoSucesso.avisos : [];
        let fbHtml = ultimoSucesso.validacao_matematica
          ? '✓ <strong>Boleto lido e validado pelo código de barras!</strong> Confira os dados e clique em Salvar.'
          : '⚠️ <strong>Boleto importado:</strong> confira o valor e o vencimento antes de salvar.';
        if (ultimoSucesso.duplicado && ultimoSucesso.conta_existente) {
          fbHtml += `<br>⚠️ <strong>Possível duplicidade:</strong> já cadastrado para "${esc(ultimoSucesso.conta_existente.fornecedor)}" (${esc(formatarDataBr(ultimoSucesso.conta_existente.data_vencimento))}).`;
        }
        if (avisos.length) {
          fbHtml += `<br><small>${avisos.map(a => esc(a)).join(' ')}</small>`;
        }

        abrirModalCadastro({
          ...ultimoSucesso.dados,
          rascunho_id: ultimoSucesso.rascunho_id || null,
          _feedbackHtml: fbHtml,
          _feedbackClass: (ultimoSucesso.validacao_matematica && !ultimoSucesso.duplicado)
            ? 'fin-decode-feedback is-ok'
            : 'fin-decode-feedback is-warn'
        });
      } else if (qtdSucesso > 0 && typeof window.showToast === 'function') {
        window.showToast(`${qtdSucesso} boleto(s) prontos em "Aguardando Confirmação"!`, 'success');
      }
    } catch (err) {
      if (typeof window.showToast === 'function') {
        window.showToast(err?.message || 'Erro ao enviar boleto.', 'error');
      }
      await carregarContas(false);
    } finally {
      if (input) input.value = '';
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
    BANCOS_APP_LINKS,
    autenticar,
    bloquear,
    carregarContas,
    atualizarAlertasSilencioso,
    alternarAutoSalvar,
    conferirRascunho,
    descartarRascunho,
    descartarTodosRascunhos,
    filtrarSituacao,
    buscar,
    copiarTexto,
    copiarCodigo,
    abrirModalSeletorBanco,
    fecharModalSeletorBanco,
    selecionarBancoEExecutar,
    alternarFavoritoBanco,
    filtrarBancosModal,
    definirCategoriaBanco,
    limparBancoPadrao,
    detectarBancoCorrespondente,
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
