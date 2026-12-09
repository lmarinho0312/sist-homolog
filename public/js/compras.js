(function () {
  'use strict';

  const CATEGORIAS_COMPRAS = [
    'Açougue / Carnes',
    'Hortifruti',
    'Laticínios / Frios',
    'Mercearia',
    'Bebidas',
    'Embalagens',
    'Limpeza',
    'Geral'
  ];

  const UNIDADES_COMPRAS = ['un', 'kg', 'g', 'L', 'cx', 'pct', 'fardo'];

  const comprasState = {
    itens: [],
    catalogo: [],
    resumo: { pendente: 0, comprado: 0, em_falta: 0, total_ativos: 0 },
    filtroStatus: 'todos',
    filtroCategoria: 'todas',
    termoBusca: '',
    prioridadeNova: 'normal',
    insumoSelecionadoId: null,
    carregando: false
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
    const n = Number(val);
    if (!Number.isFinite(n)) return '';
    return n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  }

  function atualizarBadgesCompras(resumo) {
    const total = Number(resumo?.total_ativos ?? (Number(resumo?.pendente || 0) + Number(resumo?.em_falta || 0)));
    const badge = document.getElementById('badgeNavCompras');
    if (badge) {
      if (total > 0) {
        badge.textContent = String(total);
        badge.style.display = 'inline-block';
      } else {
        badge.style.display = 'none';
      }
    }
  }

  async function carregarLista(showToastMsg = false) {
    if (comprasState.carregando) return;
    comprasState.carregando = true;
    try {
      const res = await fetch(`/api/admin/compras/lista?_t=${Date.now()}`, { cache: 'no-store' });
      const data = await res.json().catch(() => null);
      if (res.ok && data && data.success) {
        comprasState.itens = data.itens || [];
        comprasState.catalogo = data.catalogo || [];
        comprasState.resumo = data.resumo || { pendente: 0, comprado: 0, em_falta: 0, total_ativos: 0 };
        atualizarBadgesCompras(comprasState.resumo);
        renderizarTudo();
        if (showToastMsg && typeof window.showToast === 'function') {
          window.showToast('Lista de compras atualizada!', 'success');
        }
      }
    } catch (err) {
      console.error('Erro ao carregar lista de compras:', err);
    } finally {
      comprasState.carregando = false;
    }
  }

  async function sincronizarEmSegundoPlano() {
    try {
      if (window.state && window.state.visaoAtual === 'compras') {
        await carregarLista(false);
        return;
      }
      const res = await fetch(`/api/admin/compras/resumo?_t=${Date.now()}`, { cache: 'no-store' });
      const data = await res.json().catch(() => null);
      if (res.ok && data && data.success) {
        comprasState.resumo = data.resumo;
        atualizarBadgesCompras(data.resumo);
      }
    } catch (_) {}
  }

  function renderizarTudo() {
    renderizarResumo();
    renderizarChipsRapidos();
    renderizarChecklist();
    if (window.lucide) window.lucide.createIcons();
  }

  function renderizarResumo() {
    const r = comprasState.resumo || {};
    const elPend = document.getElementById('comprasKpiPendentes');
    const elComp = document.getElementById('comprasKpiComprados');
    const elFalta = document.getElementById('comprasKpiFalta');
    const elCat = document.getElementById('comprasKpiCatalogo');

    if (elPend) elPend.textContent = String(r.pendente || 0);
    if (elComp) elComp.textContent = String(r.comprado || 0);
    if (elFalta) elFalta.textContent = String(r.em_falta || 0);
    if (elCat) elCat.textContent = String((comprasState.catalogo || []).length);
  }

  function renderizarChipsRapidos() {
    const container = document.getElementById('comprasChipsRapidos');
    if (!container) return;

    const frequentes = (comprasState.catalogo || []).slice(0, 10);
    if (!frequentes.length) {
      container.innerHTML = '<span style="font-size: 11.5px; color: var(--text-muted);">Os insumos adicionados serão salvos automaticamente aqui para recompra com 1 toque.</span>';
      return;
    }

    container.innerHTML = frequentes.map(item => {
      const precoTag = item.ultimo_preco ? ` · ${formatarMoeda(item.ultimo_preco)}` : '';
      return `
        <button type="button" class="compras-quick-chip" onclick="window.ComprasModule.adicionarDoCatalogo(${item.id})" title="Adicionar ${esc(item.nome)} (${esc(item.unidade_padrao)}) à lista">
          <span>+ ${esc(item.nome)}</span>
          <small>${esc(item.unidade_padrao)}${esc(precoTag)}</small>
        </button>
      `;
    }).join('');
  }

  function renderizarChecklist() {
    const container = document.getElementById('comprasChecklistContainer');
    if (!container) return;

    const termo = norm(comprasState.termoBusca);
    const filtrados = (comprasState.itens || []).filter(item => {
      if (comprasState.filtroStatus !== 'todos' && item.status !== comprasState.filtroStatus) return false;
      if (comprasState.filtroCategoria !== 'todas' && item.categoria !== comprasState.filtroCategoria) return false;
      if (termo) {
        const hit = norm(item.nome_insumo).includes(termo) ||
          norm(item.categoria).includes(termo) ||
          norm(item.observacao).includes(termo);
        if (!hit) return false;
      }
      return true;
    });

    if (!filtrados.length) {
      container.innerHTML = `
        <div class="empty-state" style="padding: 44px 20px; text-align: center;">
          <div class="empty-state-icon"><i data-lucide="shopping-bag" style="width: 22px; height: 22px;"></i></div>
          <div class="empty-state-title" style="font-size: 15.5px; font-weight: 800;">Nenhum item nesta visualização</div>
          <p style="font-size: 12.5px; color: var(--text-muted); margin-top: 6px; max-width: 360px; margin-left: auto; margin-right: auto;">
            Adicione um insumo acima ou ajuste os filtros da lista de compras.
          </p>
        </div>
      `;
      return;
    }

    container.innerHTML = filtrados.map(item => {
      const isComprado = item.status === 'comprado';
      const isFalta = item.status === 'em_falta';
      const isUrgente = item.prioridade === 'urgente' && !isComprado;

      const cardClasses = [
        'compras-item-card',
        isComprado ? 'is-comprado' : '',
        isFalta ? 'is-falta' : '',
        isUrgente ? 'is-urgente' : ''
      ].filter(Boolean).join(' ');

      const precoExibido = item.preco_pago !== null && item.preco_pago !== undefined
        ? formatarMoeda(item.preco_pago)
        : (item.catalogo_ultimo_preco ? `Último: ${formatarMoeda(item.catalogo_ultimo_preco)}` : '');

      const badgeStatus = isComprado
        ? `<span class="compras-status-pill pill-comprado">✓ Comprado</span>`
        : (isFalta
          ? `<span class="compras-status-pill pill-falta">✕ Em falta</span>`
          : (isUrgente
            ? `<span class="compras-status-pill pill-urgente">⚡ Urgente</span>`
            : `<span class="compras-status-pill pill-pendente">Pendente</span>`));

      const botoesAcao = isComprado
        ? `
          <button type="button" class="btn btn-secondary btn-sm" onclick="window.ComprasModule.abrirModalPreco(${item.id})" title="Informar/editar valor pago">
            <i data-lucide="dollar-sign"></i>
            <span>${item.preco_pago ? formatarMoeda(item.preco_pago) : 'Preço'}</span>
          </button>
          <button type="button" class="btn btn-secondary btn-sm" onclick="window.ComprasModule.marcarStatus(${item.id}, 'pendente')" title="Voltar para pendente">
            <i data-lucide="rotate-ccw"></i>
            <span>Desfazer</span>
          </button>
        `
        : `
          <button type="button" class="btn btn-success btn-sm compras-btn-check" onclick="window.ComprasModule.marcarStatus(${item.id}, 'comprado')" title="Confirmar que o item foi comprado">
            <i data-lucide="check"></i>
            <span>Comprado</span>
          </button>
          ${!isFalta ? `
            <button type="button" class="btn btn-danger btn-sm" onclick="window.ComprasModule.marcarStatus(${item.id}, 'em_falta')" title="Marcar como em falta no mercado">
              <i data-lucide="x"></i>
              <span>Em falta</span>
            </button>
          ` : `
            <button type="button" class="btn btn-secondary btn-sm" onclick="window.ComprasModule.marcarStatus(${item.id}, 'pendente')" title="Voltar para pendente">
              <i data-lucide="rotate-ccw"></i>
              <span>Pendente</span>
            </button>
          `}
        `;

      return `
        <div class="${cardClasses}" data-compra-id="${item.id}">
          <div class="compras-item-main">
            <button type="button" class="compras-checkbox-toggle ${isComprado ? 'checked' : ''}" onclick="window.ComprasModule.marcarStatus(${item.id}, '${isComprado ? 'pendente' : 'comprado'}')" aria-label="Alternar comprado">
              ${isComprado ? '<i data-lucide="check"></i>' : ''}
            </button>
            <div class="compras-item-info">
              <div class="compras-item-title-row">
                <span class="compras-item-name">${esc(item.nome_insumo)}</span>
                <span class="compras-qtd-badge">${esc(item.quantidade)} ${esc(item.unidade)}</span>
                ${badgeStatus}
              </div>
              <div class="compras-item-meta">
                <span>${esc(item.categoria || 'Geral')}</span>
                ${precoExibido ? `<span>• <strong>${esc(precoExibido)}</strong></span>` : ''}
                ${item.observacao ? `<span>• ${esc(item.observacao)}</span>` : ''}
              </div>
            </div>
          </div>
          <div class="compras-item-actions">
            ${botoesAcao}
            <button type="button" class="btn btn-secondary btn-icon btn-sm" onclick="window.ComprasModule.abrirModalEditar(${item.id})" title="Editar item">
              <i data-lucide="pencil"></i>
            </button>
            <button type="button" class="btn btn-secondary btn-icon btn-sm" onclick="window.ComprasModule.excluirItem(${item.id})" title="Remover da lista">
              <i data-lucide="trash-2"></i>
            </button>
          </div>
        </div>
      `;
    }).join('');
  }

  function mostrarSugestoes(termoRaw) {
    const box = document.getElementById('comprasSugestoesBox');
    if (!box) return;

    const q = norm(termoRaw);
    if (!q) {
      box.style.display = 'none';
      box.innerHTML = '';
      return;
    }

    const matches = (comprasState.catalogo || [])
      .filter(c => norm(c.nome).includes(q))
      .slice(0, 8);

    if (!matches.length) {
      box.style.display = 'none';
      box.innerHTML = '';
      return;
    }

    box.innerHTML = matches.map(c => `
      <button type="button" class="compras-sugestao-row" onmousedown="event.preventDefault(); window.ComprasModule.selecionarSugestao(${c.id})">
        <div>
          <strong>${esc(c.nome)}</strong>
          <small style="color: var(--text-muted); margin-left: 6px;">${esc(c.categoria)} • ${esc(c.unidade_padrao)}</small>
        </div>
        ${c.ultimo_preco ? `<span style="font-size: 11px; color: var(--brand-gold-light); font-weight: 700;">${esc(formatarMoeda(c.ultimo_preco))}</span>` : ''}
      </button>
    `).join('');
    box.style.display = 'block';
  }

  function selecionarSugestao(insumoId) {
    const item = (comprasState.catalogo || []).find(c => Number(c.id) === Number(insumoId));
    if (!item) return;

    comprasState.insumoSelecionadoId = item.id;
    const inpNome = document.getElementById('inpCompraNome');
    const selCat = document.getElementById('selCompraCategoria');
    const selUn = document.getElementById('selCompraUnidade');
    const box = document.getElementById('comprasSugestoesBox');

    if (inpNome) inpNome.value = item.nome;
    if (selCat && CATEGORIAS_COMPRAS.includes(item.categoria)) selCat.value = item.categoria;
    if (selUn && UNIDADES_COMPRAS.includes(item.unidade_padrao)) selUn.value = item.unidade_padrao;
    if (box) box.style.display = 'none';

    const inpQtd = document.getElementById('inpCompraQtd');
    if (inpQtd) inpQtd.focus();
  }

  function alternarPrioridadeNova() {
    comprasState.prioridadeNova = comprasState.prioridadeNova === 'urgente' ? 'normal' : 'urgente';
    const btn = document.getElementById('btnCompraPrioridade');
    if (btn) {
      const urg = comprasState.prioridadeNova === 'urgente';
      btn.classList.toggle('is-urgente', urg);
      btn.innerHTML = urg ? '⚡ Urgente' : 'Normal';
    }
  }

  async function adicionarForm(e) {
    if (e) e.preventDefault();
    const inpNome = document.getElementById('inpCompraNome');
    const inpQtd = document.getElementById('inpCompraQtd');
    const selUn = document.getElementById('selCompraUnidade');
    const selCat = document.getElementById('selCompraCategoria');
    const inpObs = document.getElementById('inpCompraObs');

    const nome_insumo = (inpNome?.value || '').trim();
    if (!nome_insumo) {
      if (typeof window.showToast === 'function') window.showToast('Digite o nome do insumo.', 'warning');
      inpNome?.focus();
      return;
    }

    const payload = {
      insumo_id: comprasState.insumoSelecionadoId || null,
      nome_insumo,
      quantidade: (inpQtd?.value || '1').trim() || '1',
      unidade: selUn?.value || 'un',
      categoria: selCat?.value || 'Geral',
      prioridade: comprasState.prioridadeNova,
      observacao: (inpObs?.value || '').trim()
    };

    try {
      const res = await fetch('/api/admin/compras/adicionar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (res.ok && data.success) {
        if (inpNome) inpNome.value = '';
        if (inpQtd) inpQtd.value = '1';
        if (inpObs) inpObs.value = '';
        comprasState.insumoSelecionadoId = null;
        if (comprasState.prioridadeNova === 'urgente') alternarPrioridadeNova();
        const box = document.getElementById('comprasSugestoesBox');
        if (box) box.style.display = 'none';
        if (typeof window.showToast === 'function') window.showToast('Insumo adicionado à lista!', 'success');
        await carregarLista(false);
      } else {
        if (typeof window.showToast === 'function') window.showToast(data.message || 'Erro ao adicionar insumo.', 'error');
      }
    } catch (err) {
      if (typeof window.showToast === 'function') window.showToast('Erro de conexão ao adicionar item.', 'error');
    }
  }

  async function adicionarDoCatalogo(insumoId) {
    const item = (comprasState.catalogo || []).find(c => Number(c.id) === Number(insumoId));
    if (!item) return;

    try {
      const res = await fetch('/api/admin/compras/adicionar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          insumo_id: item.id,
          nome_insumo: item.nome,
          quantidade: '1',
          unidade: item.unidade_padrao || 'un',
          categoria: item.categoria || 'Geral',
          prioridade: 'normal'
        })
      });
      const data = await res.json();
      if (res.ok && data.success) {
        if (typeof window.showToast === 'function') window.showToast(`${item.nome} adicionado!`, 'success');
        await carregarLista(false);
      }
    } catch (_) {
      if (typeof window.showToast === 'function') window.showToast('Erro ao adicionar item do catálogo.', 'error');
    }
  }

  async function marcarStatus(id, status, precoPago = undefined) {
    try {
      const body = { id, status };
      if (precoPago !== undefined) body.preco_pago = precoPago;

      const res = await fetch('/api/admin/compras/marcar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      const data = await res.json();
      if (res.ok && data.success) {
        await carregarLista(false);
      } else if (typeof window.showToast === 'function') {
        window.showToast(data.message || 'Não foi possível atualizar o item.', 'error');
      }
    } catch (_) {
      if (typeof window.showToast === 'function') window.showToast('Erro ao atualizar item.', 'error');
    }
  }

  function abrirModalPreco(id) {
    const item = (comprasState.itens || []).find(i => Number(i.id) === Number(id));
    if (!item) return;
    const modal = document.getElementById('modalCompraPreco');
    if (!modal) return;
    document.getElementById('inpCompraPrecoId').value = String(item.id);
    document.getElementById('lblCompraPrecoItem').textContent = `${item.nome_insumo} (${item.quantidade} ${item.unidade})`;
    document.getElementById('inpCompraPrecoValor').value = item.preco_pago !== null && item.preco_pago !== undefined ? String(item.preco_pago) : '';
    modal.style.display = 'flex';
    setTimeout(() => document.getElementById('inpCompraPrecoValor')?.focus(), 80);
  }

  function fecharModalPreco() {
    const modal = document.getElementById('modalCompraPreco');
    if (modal) modal.style.display = 'none';
  }

  async function salvarModalPreco(e) {
    if (e) e.preventDefault();
    const id = Number(document.getElementById('inpCompraPrecoId').value);
    const valRaw = document.getElementById('inpCompraPrecoValor').value;
    const preco = valRaw === '' ? null : Number(String(valRaw).replace(',', '.'));
    await marcarStatus(id, 'comprado', preco);
    fecharModalPreco();
    if (typeof window.showToast === 'function') window.showToast('Valor registrado no catálogo!', 'success');
  }

  function abrirModalEditar(id) {
    const item = (comprasState.itens || []).find(i => Number(i.id) === Number(id));
    if (!item) return;
    const modal = document.getElementById('modalCompraEditar');
    if (!modal) return;
    document.getElementById('inpCompraEditId').value = String(item.id);
    document.getElementById('inpCompraEditNome').value = item.nome_insumo || '';
    document.getElementById('inpCompraEditQtd').value = item.quantidade || '1';
    document.getElementById('selCompraEditUnidade').value = item.unidade || 'un';
    document.getElementById('selCompraEditCategoria').value = item.categoria || 'Geral';
    document.getElementById('selCompraEditPrioridade').value = item.prioridade || 'normal';
    document.getElementById('inpCompraEditObs').value = item.observacao || '';
    modal.style.display = 'flex';
  }

  function fecharModalEditar() {
    const modal = document.getElementById('modalCompraEditar');
    if (modal) modal.style.display = 'none';
  }

  async function salvarModalEditar(e) {
    if (e) e.preventDefault();
    const payload = {
      id: Number(document.getElementById('inpCompraEditId').value),
      nome_insumo: document.getElementById('inpCompraEditNome').value.trim(),
      quantidade: document.getElementById('inpCompraEditQtd').value.trim() || '1',
      unidade: document.getElementById('selCompraEditUnidade').value,
      categoria: document.getElementById('selCompraEditCategoria').value,
      prioridade: document.getElementById('selCompraEditPrioridade').value,
      observacao: document.getElementById('inpCompraEditObs').value.trim()
    };

    try {
      const res = await fetch('/api/admin/compras/editar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (res.ok && data.success) {
        fecharModalEditar();
        if (typeof window.showToast === 'function') window.showToast('Item atualizado!', 'success');
        await carregarLista(false);
      } else if (typeof window.showToast === 'function') {
        window.showToast(data.message || 'Erro ao editar item.', 'error');
      }
    } catch (_) {
      if (typeof window.showToast === 'function') window.showToast('Erro de conexão.', 'error');
    }
  }

  async function excluirItem(id) {
    if (!confirm('Remover este item da lista de compras?')) return;
    try {
      const res = await fetch('/api/admin/compras/excluir', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id })
      });
      if (res.ok) {
        if (typeof window.showToast === 'function') window.showToast('Item removido.', 'success');
        await carregarLista(false);
      }
    } catch (_) {}
  }

  async function limparComprados() {
    const qtd = Number(comprasState.resumo?.comprado || 0);
    if (!qtd) {
      if (typeof window.showToast === 'function') window.showToast('Não há itens marcados como comprados para limpar.', 'info');
      return;
    }
    if (!confirm(`Arquivar os ${qtd} itens já comprados da lista ativa? (Eles continuam salvos no catálogo de insumos.)`)) return;
    try {
      const res = await fetch('/api/admin/compras/limpar-comprados', { method: 'POST' });
      const data = await res.json();
      if (res.ok && data.success) {
        if (typeof window.showToast === 'function') window.showToast(data.message, 'success');
        await carregarLista(false);
      }
    } catch (_) {}
  }

  function filtrarStatus(status) {
    comprasState.filtroStatus = status;
    document.querySelectorAll('[data-compra-status]').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.compraStatus === status);
    });
    renderizarChecklist();
    if (window.lucide) window.lucide.createIcons();
  }

  function filtrarCategoria(cat) {
    comprasState.filtroCategoria = cat || 'todas';
    renderizarChecklist();
    if (window.lucide) window.lucide.createIcons();
  }

  function buscar(termo) {
    comprasState.termoBusca = termo || '';
    renderizarChecklist();
    if (window.lucide) window.lucide.createIcons();
  }

  // ── Catálogo de Insumos ─────────────────────────────────────────────────────
  function abrirModalCatalogo() {
    const modal = document.getElementById('modalCatalogoInsumos');
    if (!modal) return;
    modal.style.display = 'flex';
    limparFormCatalogo();
    renderizarListaCatalogo();
    if (window.lucide) window.lucide.createIcons();
  }

  function fecharModalCatalogo() {
    const modal = document.getElementById('modalCatalogoInsumos');
    if (modal) modal.style.display = 'none';
  }

  function limparFormCatalogo() {
    const idEl = document.getElementById('inpCatalogoId');
    if (idEl) idEl.value = '';
    const nomeEl = document.getElementById('inpCatalogoNome');
    if (nomeEl) nomeEl.value = '';
    const catEl = document.getElementById('selCatalogoCategoria');
    if (catEl) catEl.value = 'Geral';
    const unEl = document.getElementById('selCatalogoUnidade');
    if (unEl) unEl.value = 'un';
    const fornEl = document.getElementById('inpCatalogoFornecedor');
    if (fornEl) fornEl.value = '';
    const precoEl = document.getElementById('inpCatalogoPreco');
    if (precoEl) precoEl.value = '';
  }

  function editarCatalogo(id) {
    const item = (comprasState.catalogo || []).find(c => Number(c.id) === Number(id));
    if (!item) return;
    document.getElementById('inpCatalogoId').value = String(item.id);
    document.getElementById('inpCatalogoNome').value = item.nome || '';
    document.getElementById('selCatalogoCategoria').value = item.categoria || 'Geral';
    document.getElementById('selCatalogoUnidade').value = item.unidade_padrao || 'un';
    document.getElementById('inpCatalogoFornecedor').value = item.fornecedor_padrao || '';
    document.getElementById('inpCatalogoPreco').value = item.ultimo_preco !== null && item.ultimo_preco !== undefined ? String(item.ultimo_preco) : '';
  }

  async function salvarCatalogo(e) {
    if (e) e.preventDefault();
    const idRaw = document.getElementById('inpCatalogoId').value;
    const payload = {
      id: idRaw ? Number(idRaw) : null,
      nome: document.getElementById('inpCatalogoNome').value.trim(),
      categoria: document.getElementById('selCatalogoCategoria').value,
      unidade_padrao: document.getElementById('selCatalogoUnidade').value,
      fornecedor_padrao: document.getElementById('inpCatalogoFornecedor').value.trim(),
      ultimo_preco: document.getElementById('inpCatalogoPreco').value
    };

    try {
      const res = await fetch('/api/admin/compras/catalogo/salvar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (res.ok && data.success) {
        if (typeof window.showToast === 'function') window.showToast(data.message, 'success');
        limparFormCatalogo();
        await carregarLista(false);
        renderizarListaCatalogo();
      } else if (typeof window.showToast === 'function') {
        window.showToast(data.message || 'Erro ao salvar no catálogo.', 'error');
      }
    } catch (_) {
      if (typeof window.showToast === 'function') window.showToast('Erro de conexão.', 'error');
    }
  }

  async function excluirCatalogo(id) {
    if (!confirm('Excluir este insumo do catálogo permanente?')) return;
    try {
      const res = await fetch('/api/admin/compras/catalogo/excluir', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id })
      });
      if (res.ok) {
        if (typeof window.showToast === 'function') window.showToast('Insumo excluído do catálogo.', 'success');
        await carregarLista(false);
        renderizarListaCatalogo();
      }
    } catch (_) {}
  }

  function renderizarListaCatalogo() {
    const container = document.getElementById('catalogoListaContainer');
    if (!container) return;
    const busca = norm(document.getElementById('inpBuscaCatalogo')?.value || '');
    const lista = (comprasState.catalogo || []).filter(c => {
      if (!busca) return true;
      return norm(c.nome).includes(busca) || norm(c.categoria).includes(busca) || norm(c.fornecedor_padrao).includes(busca);
    });

    if (!lista.length) {
      container.innerHTML = '<div style="padding: 20px; text-align: center; color: var(--text-muted); font-size: 13px;">Nenhum insumo cadastrado ainda.</div>';
      return;
    }

    container.innerHTML = lista.map(c => `
      <div class="compras-cat-row">
        <div>
          <div style="font-weight: 700; font-size: 13.5px; color: var(--text-primary);">${esc(c.nome)}</div>
          <div style="font-size: 11.5px; color: var(--text-muted); margin-top: 2px;">
            ${esc(c.categoria)} • Padrão: ${esc(c.unidade_padrao)}
            ${c.fornecedor_padrao ? ` • Forn: ${esc(c.fornecedor_padrao)}` : ''}
            ${c.ultimo_preco ? ` • Último: <strong style="color: var(--brand-gold-light);">${esc(formatarMoeda(c.ultimo_preco))}</strong>` : ''}
            • ${Number(c.vezes_comprado || 0)}x comprado
          </div>
        </div>
        <div style="display: flex; gap: 6px; flex-shrink: 0;">
          <button type="button" class="btn btn-gold btn-sm" onclick="window.ComprasModule.adicionarDoCatalogo(${c.id})" title="Jogar na lista de compras">+ Lista</button>
          <button type="button" class="btn btn-secondary btn-icon btn-sm" onclick="window.ComprasModule.editarCatalogo(${c.id})" title="Editar"><i data-lucide="pencil"></i></button>
          <button type="button" class="btn btn-secondary btn-icon btn-sm" onclick="window.ComprasModule.excluirCatalogo(${c.id})" title="Excluir"><i data-lucide="trash-2"></i></button>
        </div>
      </div>
    `).join('');
    if (window.lucide) window.lucide.createIcons();
  }

  function onEnterView() {
    carregarLista(false);
  }

  window.ComprasModule = {
    onEnterView,
    carregarLista,
    sincronizarEmSegundoPlano,
    mostrarSugestoes,
    selecionarSugestao,
    alternarPrioridadeNova,
    adicionarForm,
    adicionarDoCatalogo,
    marcarStatus,
    abrirModalPreco,
    fecharModalPreco,
    salvarModalPreco,
    abrirModalEditar,
    fecharModalEditar,
    salvarModalEditar,
    excluirItem,
    limparComprados,
    filtrarStatus,
    filtrarCategoria,
    buscar,
    abrirModalCatalogo,
    fecharModalCatalogo,
    limparFormCatalogo,
    editarCatalogo,
    salvarCatalogo,
    excluirCatalogo,
    renderizarListaCatalogo
  };
})();
