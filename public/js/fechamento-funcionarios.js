(function () {
  'use strict';

  const DIAS_SEMANA_CHAVES = ['seg', 'ter', 'qua', 'qui', 'sex', 'sab', 'dom'];
  const DIAS_SEMANA_CURTO = {
    seg: 'Seg',
    ter: 'Ter',
    qua: 'Qua',
    qui: 'Qui',
    sex: 'Sex',
    sab: 'Sáb',
    dom: 'Dom'
  };
  const DIAS_SEMANA_SINGLE = {
    seg: 'S',
    ter: 'T',
    qua: 'Q',
    qui: 'Q',
    sex: 'S',
    sab: 'S',
    dom: 'D'
  };
  const TURNOS_LABEL = {
    manha: 'Manhã',
    tarde: 'Tarde',
    noite: 'Noite',
    integral: 'Integral',
    folga: 'Folga'
  };
  const STATUS_ESCALA_LABEL = {
    escalado: 'Escalado',
    confirmado: 'Confirmado',
    falta: 'Falta',
    folga: 'Folga'
  };

  const state = {
    initialized: false,
    context: 'admin',
    modo: 'entregadores', // 'entregadores' | 'funcionarios' | 'escala'
    periodo: 'mes',       // 'hoje' | 'ontem' | 'semana' | 'mes' | 'personalizado' | 'todos'
    dataInicio: '',
    dataFim: '',
    filtroFuncionarioId: 'todos',
    filtroStatus: 'todos',
    fechamentoData: null,
    funcionariosTodos: [],
    escalaSemanaInicio: '',
    escalaData: null,
    escalaDiaMobileAtivo: '',
    editFuncId: null,
    editDiariaId: null,
    escalaModalData: null,
    pgtoAlvo: null
  };

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function moeda(v) {
    return Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  }

  function dataBr(iso) {
    const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return '--/--/----';
    return `${m[3]}/${m[2]}/${m[1]}`;
  }

  function hojeBrt() {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Sao_Paulo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(new Date());
  }

  function somarDiasIso(iso, dias) {
    const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return '';
    const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) + Number(dias) * 86400000);
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
  }

  function inicioSemanaSegunda(iso) {
    const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return iso;
    const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0));
    const dow = d.getUTCDay();
    return somarDiasIso(iso, dow === 0 ? -6 : 1 - dow);
  }

  function toast(msg, type = 'info') {
    if (typeof window.showToast === 'function') {
      try {
        window.showToast(msg, type);
        return;
      } catch (_) {}
    }
    let el = document.getElementById('feqToastFallback');
    if (!el) {
      el = document.createElement('div');
      el.id = 'feqToastFallback';
      el.className = 'feq-toast';
      document.body.appendChild(el);
    }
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

  async function copiarTexto(txt, msgOk) {
    if (!txt) return;
    try {
      await navigator.clipboard.writeText(txt);
      toast(msgOk || 'Copiado!', 'success');
    } catch (_) {
      const ta = document.createElement('textarea');
      ta.value = txt;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      toast(msgOk || 'Copiado!', 'success');
    }
  }

  // ── PORTAL DE MODAIS COMPARTILHADO ─────────────────────────────────────────
  function ensureModalsPortal() {
    if (document.getElementById('feqModalsPortal')) return;
    const div = document.createElement('div');
    div.id = 'feqModalsPortal';
    div.innerHTML = `
      <!-- MODAL 1: GERENCIAR EQUIPE & CADASTRO -->
      <div class="feq-modal-overlay" id="feqModalEquipe" onclick="if(event.target===this) window.FechamentoEquipeModule.fecharModal('feqModalEquipe')">
        <div class="feq-modal-box wide">
          <div class="feq-modal-head">
            <div>
              <div class="feq-modal-title">Equipe & Cadastro de Funcionários</div>
              <div style="font-size:12px; color:#9ca3af;">Configure diária padrão, PIX, disponibilidade semanal e PIN do App do Funcionário.</div>
            </div>
            <button class="feq-btn feq-btn-sm" onclick="window.FechamentoEquipeModule.fecharModal('feqModalEquipe')">Fechar</button>
          </div>

          <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap; margin-bottom:12px;">
            <button class="feq-btn feq-btn-gold" onclick="window.FechamentoEquipeModule.abrirFormFuncionario(null)">
              <i data-lucide="user-plus"></i>
              <span>Novo Funcionário</span>
            </button>
            <button class="feq-btn" onclick="window.FechamentoEquipeModule.copiarLinkApp()">
              <i data-lucide="link"></i>
              <span>Copiar Link App Funcionário (/funcionario)</span>
            </button>
          </div>

          <div id="feqEquipeFormWrap" style="display:none; background:#1c1f27; border:1px solid #303442; border-radius:12px; padding:14px; margin-bottom:14px;">
            <div style="font-size:13px; font-weight:800; color:#fbbf24; margin-bottom:10px;" id="feqFormFuncTitulo">Cadastrar Funcionário</div>
            <div class="feq-form-grid">
              <div class="feq-field">
                <label class="feq-label">Nome *</label>
                <input type="text" class="feq-input" id="feqInpFuncNome" placeholder="Ex: Jamal">
              </div>
              <div class="feq-field">
                <label class="feq-label">Função</label>
                <input type="text" class="feq-input" id="feqInpFuncFuncao" placeholder="Ex: Churrasqueiro, Cozinha, Garçom">
              </div>
              <div class="feq-field">
                <label class="feq-label">Diária Padrão (R$)</label>
                <input type="number" step="0.01" min="0" class="feq-input" id="feqInpFuncDiaria" placeholder="0,00">
              </div>
              <div class="feq-field">
                <label class="feq-label">Telefone / WhatsApp *</label>
                <input type="text" class="feq-input" id="feqInpFuncTel" placeholder="(21) 99999-9999">
              </div>
              <div class="feq-field">
                <label class="feq-label">Senha de Acesso (App)</label>
                <input type="password" class="feq-input" id="feqInpFuncSenha" placeholder="Mín. 4 caracteres (vazio mantém atual)">
              </div>
              <div class="feq-field full">
                <label class="feq-label">Chave PIX</label>
                <input type="text" class="feq-input" id="feqInpFuncPix" placeholder="CPF, telefone ou e-mail">
              </div>
              <div class="feq-field full">
                <label class="feq-label">Dias Disponíveis na Semana</label>
                <div class="feq-day-check-group" id="feqDaysCheckWrap">
                  ${DIAS_SEMANA_CHAVES.map(d => `<button type="button" class="feq-day-check active" data-dia="${d}" onclick="this.classList.toggle('active')">${DIAS_SEMANA_CURTO[d]}</button>`).join('')}
                </div>
              </div>
            </div>
            <div style="display:flex; justify-content:flex-end; gap:8px; margin-top:12px;">
              <button type="button" class="feq-btn" onclick="document.getElementById('feqEquipeFormWrap').style.display='none'">Cancelar</button>
              <button type="button" class="feq-btn feq-btn-gold" onclick="window.FechamentoEquipeModule.salvarFuncionarioForm()">Salvar Cadastro</button>
            </div>
          </div>

          <div class="feq-equipe-list" id="feqEquipeListContainer">
            <div class="feq-empty">Carregando equipe...</div>
          </div>
        </div>
      </div>

      <!-- MODAL 2: LANÇAR / EDITAR DIÁRIA -->
      <div class="feq-modal-overlay" id="feqModalDiaria" onclick="if(event.target===this) window.FechamentoEquipeModule.fecharModal('feqModalDiaria')">
        <div class="feq-modal-box">
          <div class="feq-modal-head">
            <div class="feq-modal-title" id="feqModalDiariaTitulo">Lançar Diária</div>
            <button class="feq-btn feq-btn-sm" onclick="window.FechamentoEquipeModule.fecharModal('feqModalDiaria')">Fechar</button>
          </div>
          <div class="feq-form-grid">
            <div class="feq-field full">
              <label class="feq-label">Funcionário *</label>
              <select class="feq-select" id="feqDiariaFuncId" style="width:100%; padding:9px 10px; font-size:13px;" onchange="window.FechamentoEquipeModule.aoSelecionarFuncModalDiaria()"></select>
            </div>
            <div class="feq-field">
              <label class="feq-label">Data *</label>
              <input type="date" class="feq-input" id="feqDiariaData">
            </div>
            <div class="feq-field">
              <label class="feq-label">Turno</label>
              <select class="feq-select" id="feqDiariaTurno" style="width:100%; padding:9px 10px; font-size:13px;">
                <option value="noite">Noite</option>
                <option value="manha">Manhã</option>
                <option value="tarde">Tarde</option>
                <option value="integral">Integral</option>
              </select>
            </div>
            <div class="feq-field">
              <label class="feq-label">Valor Diária (R$)</label>
              <input type="number" step="0.01" min="0" class="feq-input" id="feqDiariaValor" oninput="window.FechamentoEquipeModule.recalcularTotalDiariaModal()">
            </div>
            <div class="feq-field">
              <label class="feq-label">Adicional / Bônus (R$)</label>
              <input type="number" step="0.01" min="0" class="feq-input" id="feqDiariaBonus" value="0" oninput="window.FechamentoEquipeModule.recalcularTotalDiariaModal()">
            </div>
            <div class="feq-field">
              <label class="feq-label">Desconto / Vale (R$)</label>
              <input type="number" step="0.01" min="0" class="feq-input" id="feqDiariaDesconto" value="0" oninput="window.FechamentoEquipeModule.recalcularTotalDiariaModal()">
            </div>
            <div class="feq-field">
              <label class="feq-label">Total Líquido</label>
              <div id="feqDiariaTotalPreview" style="padding:8px 10px; background:#1c1f27; border:1px solid rgba(245,158,11,0.4); border-radius:8px; font-weight:800; color:#fbbf24; font-size:14px;">R$ 0,00</div>
            </div>
            <div class="feq-field full">
              <label class="feq-label">Observação</label>
              <input type="text" class="feq-input" id="feqDiariaObs" placeholder="Ex: Extra de sexta, cobertura...">
            </div>
          </div>
          <div style="display:flex; justify-content:flex-end; gap:8px; margin-top:16px;">
            <button type="button" class="feq-btn" onclick="window.FechamentoEquipeModule.fecharModal('feqModalDiaria')">Cancelar</button>
            <button type="button" class="feq-btn feq-btn-gold" onclick="window.FechamentoEquipeModule.salvarDiariaModal()">Salvar Diária</button>
          </div>
        </div>
      </div>

      <!-- MODAL 3: EDITAR CÉLULA DA ESCALA -->
      <div class="feq-modal-overlay" id="feqModalEscalaCelula" onclick="if(event.target===this) window.FechamentoEquipeModule.fecharModal('feqModalEscalaCelula')">
        <div class="feq-modal-box">
          <div class="feq-modal-head">
            <div>
              <div class="feq-modal-title" id="feqEscalaCelTitulo">Escalar Funcionário</div>
              <div style="font-size:12px; color:#9ca3af;" id="feqEscalaCelSub"></div>
            </div>
            <button class="feq-btn feq-btn-sm" onclick="window.FechamentoEquipeModule.fecharModal('feqModalEscalaCelula')">Fechar</button>
          </div>
          <div id="feqEscalaAvisoDisp" style="display:none; background:rgba(245,158,11,0.12); border:1px solid rgba(245,158,11,0.4); color:#fbbf24; border-radius:10px; padding:9px 12px; font-size:12px; font-weight:600; margin-bottom:12px;">
            Este dia está fora da disponibilidade semanal cadastrada para este funcionário.
          </div>
          <div class="feq-form-grid">
            <div class="feq-field">
              <label class="feq-label">Turno</label>
              <select class="feq-select" id="feqEscalaCelTurno" style="width:100%; padding:9px 10px;">
                <option value="noite">Noite</option>
                <option value="manha">Manhã</option>
                <option value="tarde">Tarde</option>
                <option value="integral">Integral</option>
                <option value="folga">Folga</option>
              </select>
            </div>
            <div class="feq-field">
              <label class="feq-label">Status</label>
              <select class="feq-select" id="feqEscalaCelStatus" style="width:100%; padding:9px 10px;">
                <option value="escalado">Escalado</option>
                <option value="confirmado">Confirmado (Gera Diária)</option>
                <option value="falta">Falta</option>
                <option value="folga">Folga</option>
              </select>
            </div>
            <div class="feq-field full">
              <label class="feq-label">Observação</label>
              <input type="text" class="feq-input" id="feqEscalaCelObs" placeholder="Horário específico ou observação">
            </div>
          </div>
          <div style="display:flex; justify-content:space-between; gap:8px; flex-wrap:wrap; margin-top:16px;">
            <button type="button" class="feq-btn feq-btn-danger" id="feqBtnRemoverEscalaCel" onclick="window.FechamentoEquipeModule.removerEscalaCelulaModal()">Remover da Escala</button>
            <div style="display:flex; gap:8px; margin-left:auto;">
              <button type="button" class="feq-btn feq-btn-green" onclick="window.FechamentoEquipeModule.confirmarPresencaEscalaModal()">Confirmar Presença</button>
              <button type="button" class="feq-btn feq-btn-gold" onclick="window.FechamentoEquipeModule.salvarEscalaCelulaModal()">Salvar Turno</button>
            </div>
          </div>
        </div>
      </div>

      <!-- MODAL 4: CONFIRMAR PAGAMENTO -->
      <div class="feq-modal-overlay" id="feqModalPagamento" onclick="if(event.target===this) window.FechamentoEquipeModule.fecharModal('feqModalPagamento')">
        <div class="feq-modal-box">
          <div class="feq-modal-head">
            <div class="feq-modal-title">Confirmar Pagamento</div>
            <button class="feq-btn feq-btn-sm" onclick="window.FechamentoEquipeModule.fecharModal('feqModalPagamento')">Fechar</button>
          </div>
          <div style="font-size:13px; color:#d4d4d8; margin-bottom:12px;" id="feqPgtoResumoTxt"></div>
          <div class="feq-field">
            <label class="feq-label">Forma de Pagamento</label>
            <select class="feq-select" id="feqPgtoForma" style="width:100%; padding:10px; font-size:13px;">
              <option value="PIX">PIX</option>
              <option value="Dinheiro">Dinheiro</option>
              <option value="Transferência">Transferência</option>
            </select>
          </div>
          <div style="display:flex; justify-content:flex-end; gap:8px; margin-top:16px;">
            <button type="button" class="feq-btn" onclick="window.FechamentoEquipeModule.fecharModal('feqModalPagamento')">Cancelar</button>
            <button type="button" class="feq-btn feq-btn-green" onclick="window.FechamentoEquipeModule.executarConfirmacaoPagamento()">Confirmar Pagamento</button>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(div);
  }

  function abrirModal(id) {
    ensureModalsPortal();
    const el = document.getElementById(id);
    if (el) el.classList.add('open');
    refreshIcons();
  }

  function fecharModal(id) {
    const el = document.getElementById(id);
    if (el) el.classList.remove('open');
  }

  // ── TROCA DE MODO (ENTREGADORES / FUNCIONÁRIOS / ESCALA) ──────────────────
  function atualizarBotoesModo() {
    document.querySelectorAll('.feq-mode-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.modo === state.modo);
    });
    const wrapMb = document.getElementById('fechamentoMotoboysWrap');
    const hdrControlsMb = document.getElementById('fechamentoMotoboysHeaderControls');
    const rootFunc = document.getElementById('fechamentoFuncionariosRoot');
    const rootEsc = document.getElementById('fechamentoEscalaRoot');

    if (wrapMb) wrapMb.style.display = state.modo === 'entregadores' ? '' : 'none';
    if (hdrControlsMb) hdrControlsMb.style.display = state.modo === 'entregadores' ? 'flex' : 'none';
    if (rootFunc) rootFunc.style.display = state.modo === 'funcionarios' ? 'block' : 'none';
    if (rootEsc) rootEsc.style.display = state.modo === 'escala' ? 'block' : 'none';

    const adminTitleSpan = document.getElementById('fechamentoAdminTitleText');
    const adminSubtitle = document.getElementById('fechamentoAdminSubtitleText');
    if (adminTitleSpan && adminSubtitle) {
      if (state.modo === 'funcionarios') {
        adminTitleSpan.textContent = 'Fechamento de Funcionários';
        adminSubtitle.textContent = 'Controle de diárias, acertos por período e pagamentos da equipe interna.';
      } else if (state.modo === 'escala') {
        adminTitleSpan.textContent = 'Escala Semanal da Equipe';
        adminSubtitle.textContent = 'Organize turnos por disponibilidade e confirme presenças para gerar diárias.';
      } else {
        adminTitleSpan.textContent = 'Fechamento de Taxas & Repasse';
        adminSubtitle.innerHTML = 'Controle de entregas e repasses calculados pela <strong style="color: #34d399;">Tabela Oficial Ao Ponto por Bairro</strong> (58 bairros cadastrados).';
      }
    }

    const mobSubtitle = document.getElementById('headerSubtitle');
    if (mobSubtitle && state.context === 'mobile') {
      if (state.modo === 'funcionarios') mobSubtitle.textContent = 'Diárias e Pagamentos da Equipe';
      else if (state.modo === 'escala') mobSubtitle.textContent = 'Escala Semanal de Funcionários';
    }
  }

  function setModo(novoModo) {
    if (!['entregadores', 'funcionarios', 'escala'].includes(novoModo)) return;
    state.modo = novoModo;
    atualizarBotoesModo();
    if (novoModo === 'funcionarios') {
      carregarFuncionariosFechamento();
    } else if (novoModo === 'escala') {
      carregarEscala();
    } else if (typeof window.carregarFechamento === 'function') {
      window.carregarFechamento(false);
    }
    refreshIcons();
  }

  // ── FECHAMENTO DE FUNCIONÁRIOS ─────────────────────────────────────────────
  function selecionarPeriodo(periodo) {
    state.periodo = periodo;
    if (periodo === 'personalizado') {
      const hj = hojeBrt();
      if (!state.dataInicio) state.dataInicio = `${hj.slice(0, 7)}-01`;
      if (!state.dataFim) state.dataFim = hj;
    }
    carregarFuncionariosFechamento();
  }

  async function carregarFuncionariosFechamento() {
    const root = document.getElementById('fechamentoFuncionariosRoot');
    if (!root) return;

    let extra = '';
    if (state.periodo === 'personalizado') {
      const iniInp = document.getElementById('feqFuncDataIni');
      const fimInp = document.getElementById('feqFuncDataFim');
      if (iniInp) state.dataInicio = iniInp.value;
      if (fimInp) state.dataFim = fimInp.value;
      extra = `&data_inicio=${encodeURIComponent(state.dataInicio)}&data_fim=${encodeURIComponent(state.dataFim)}`;
    }

    try {
      const url = `/api/admin/fechamento/funcionarios?periodo=${encodeURIComponent(state.periodo)}&funcionario_id=${encodeURIComponent(state.filtroFuncionarioId)}&status=${encodeURIComponent(state.filtroStatus)}${extra}&_t=${Date.now()}`;
      const res = await fetch(url, { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok || !data.success) {
        root.innerHTML = `<div class="feq-empty">${esc(data.message || 'Erro ao carregar diárias dos funcionários.')}</div>`;
        return;
      }
      state.fechamentoData = data;
      renderFuncionariosFechamento();
    } catch (_) {
      root.innerHTML = `<div class="feq-empty">Falha de conexão ao carregar fechamento de funcionários.</div>`;
    }
  }

  function renderFuncionariosFechamento() {
    const root = document.getElementById('fechamentoFuncionariosRoot');
    const data = state.fechamentoData;
    if (!root || !data) return;

    const r = data.resumo || {};
    const listaPorFunc = data.por_funcionario || [];
    const diarias = data.diarias || [];
    const todosAtivos = data.funcionarios || [];

    const periodosList = [
      ['hoje', 'Hoje'],
      ['ontem', 'Ontem'],
      ['semana', 'Esta Semana'],
      ['mes', 'Este Mês'],
      ['personalizado', 'Personalizado'],
      ['todos', 'Todos']
    ];

    const customOpen = state.periodo === 'personalizado' ? 'open' : '';

    const cardsHtml = listaPorFunc.length
      ? listaPorFunc.map(f => {
          const isPago = f.pago_completo;
          const pixBadge = f.chave_pix
            ? `<button class="feq-btn feq-btn-sm" onclick="window.FechamentoEquipeModule.copiarPix('${esc(f.chave_pix)}', '${esc(f.nome)}')" title="Copiar chave PIX">
                 <i data-lucide="copy"></i><span>PIX</span>
               </button>`
            : '<span style="font-size:11px; color:#71717a;">Sem PIX cadastrado</span>';

          const btnAcao = f.total_a_pagar > 0
            ? `<button class="feq-btn feq-btn-green feq-btn-sm" onclick="window.FechamentoEquipeModule.abrirConfirmarPagamento({ funcionario_id: ${f.funcionario_id}, nome: '${esc(f.nome)}', valor: ${f.total_a_pagar}, diaria_ids: ${JSON.stringify(f.pendentes_ids)} })">
                 <i data-lucide="check-circle-2"></i><span>Pagar ${esc(moeda(f.total_a_pagar))}</span>
               </button>`
            : `<span class="feq-status-pill feq-st-pago"><span class="feq-dot"></span>Quitado</span>`;

          return `
            <div class="feq-func-card ${isPago ? 'pago' : ''}">
              <div class="feq-func-top">
                <div>
                  <div class="feq-func-name">${esc(f.nome)}</div>
                  <div class="feq-func-role">${esc(f.funcao)} • ${f.total_dias} diária(s)</div>
                </div>
                <div>
                  <div class="feq-func-amount">${esc(moeda(f.total_a_pagar > 0 ? f.total_a_pagar : f.total_geral))}</div>
                  <div style="font-size:11px; color:#9ca3af; text-align:right;">
                    ${f.total_a_pagar > 0 ? 'a pagar' : 'total pago'}
                  </div>
                </div>
              </div>
              <div class="feq-func-meta">
                <span>Pendente: <strong style="color:#fbbf24;">${esc(moeda(f.total_a_pagar))}</strong></span>
                <span>Pago: <strong style="color:#34d399;">${esc(moeda(f.total_pago))}</strong></span>
              </div>
              <div class="feq-func-actions">
                <div style="display:flex; gap:6px; align-items:center;">
                  ${pixBadge}
                  <button class="feq-btn feq-btn-sm" onclick="window.FechamentoEquipeModule.abrirModalDiaria(null, ${f.funcionario_id})">
                    <i data-lucide="plus"></i><span>Diária</span>
                  </button>
                </div>
                ${btnAcao}
              </div>
            </div>
          `;
        }).join('')
      : `<div class="feq-empty" style="grid-column: 1 / -1;">
           Nenhuma diária lançada neste período. Use <strong>Lançar Diária</strong> ou confirme presenças na aba <strong>Escala</strong>.
         </div>`;

    const rowsHtml = diarias.length
      ? diarias.map(d => {
          const isPago = d.status === 'pago';
          const stPill = isPago
            ? `<span class="feq-status-pill feq-st-pago"><span class="feq-dot"></span>Pago${d.forma_pagamento ? ' • ' + esc(d.forma_pagamento) : ''}</span>`
            : `<span class="feq-status-pill feq-st-pendente"><span class="feq-dot"></span>Pendente</span>`;
          const ajustes = [];
          if (d.bonus > 0) ajustes.push(`+${moeda(d.bonus)}`);
          if (d.desconto > 0) ajustes.push(`-${moeda(d.desconto)}`);
          const adjTxt = ajustes.length ? `<div style="font-size:11px; color:#9ca3af;">${esc(ajustes.join(' | '))}</div>` : '';

          const acaoBtn = isPago
            ? `<button class="feq-btn feq-btn-sm" onclick="window.FechamentoEquipeModule.estornarDiaria(${d.id})" title="Reabrir como pendente">Estornar</button>`
            : `<button class="feq-btn feq-btn-green feq-btn-sm" onclick="window.FechamentoEquipeModule.abrirConfirmarPagamento({ funcionario_id: ${d.funcionario_id}, nome: '${esc(d.funcionario_nome)}', valor: ${d.valor_total}, diaria_ids: [${d.id}] })">Pagar</button>`;

          return `
            <tr>
              <td>
                <strong>${esc(dataBr(d.data))}</strong>
                <span style="color:#9ca3af; font-size:11px;"> (${esc(d.dia_semana)})</span>
              </td>
              <td>
                <strong>${esc(d.funcionario_nome)}</strong>
                <div style="font-size:11px; color:#9ca3af;">${esc(d.observacao || d.funcionario_funcao)}</div>
              </td>
              <td>${esc(TURNOS_LABEL[d.turno] || d.turno)}</td>
              <td>
                <strong>${esc(moeda(d.valor_total))}</strong>
                ${adjTxt}
              </td>
              <td>${stPill}</td>
              <td style="text-align:right; white-space:nowrap;">
                <div style="display:inline-flex; gap:6px; align-items:center;">
                  ${acaoBtn}
                  <button class="feq-btn feq-btn-sm" onclick="window.FechamentoEquipeModule.abrirModalDiaria(${d.id})" title="Editar">
                    <i data-lucide="pencil"></i>
                  </button>
                  <button class="feq-btn feq-btn-danger feq-btn-sm" onclick="window.FechamentoEquipeModule.deletarDiaria(${d.id})" title="Excluir">
                    <i data-lucide="trash-2"></i>
                  </button>
                </div>
              </td>
            </tr>
          `;
        }).join('')
      : `<tr><td colspan="6" class="feq-empty">Nenhuma diária registrada neste filtro.</td></tr>`;

    root.innerHTML = `
      <div class="feq-toolbar">
        <div class="feq-pills-scroll">
          ${periodosList.map(([pVal, pLbl]) => `
            <button class="feq-pill ${state.periodo === pVal ? 'active' : ''}" onclick="window.FechamentoEquipeModule.selecionarPeriodo('${pVal}')">
              ${esc(pLbl)}
            </button>
          `).join('')}
        </div>
        <div class="feq-actions-group">
          <select class="feq-select" onchange="window.FechamentoEquipeModule.filtrarFuncionario(this.value)">
            <option value="todos" ${state.filtroFuncionarioId === 'todos' ? 'selected' : ''}>Todos Funcionários</option>
            ${todosAtivos.map(f => `<option value="${f.id}" ${String(state.filtroFuncionarioId) === String(f.id) ? 'selected' : ''}>${esc(f.nome)}</option>`).join('')}
          </select>
          <select class="feq-select" onchange="window.FechamentoEquipeModule.filtrarStatus(this.value)">
            <option value="todos" ${state.filtroStatus === 'todos' ? 'selected' : ''}>Todos Status</option>
            <option value="pendente" ${state.filtroStatus === 'pendente' ? 'selected' : ''}>Pendentes</option>
            <option value="pago" ${state.filtroStatus === 'pago' ? 'selected' : ''}>Pagos</option>
          </select>
          <button class="feq-btn feq-btn-gold" onclick="window.FechamentoEquipeModule.abrirModalDiaria(null)">
            <i data-lucide="plus"></i><span>Lançar Diária</span>
          </button>
          <button class="feq-btn" onclick="window.FechamentoEquipeModule.abrirGerenciarEquipe()">
            <i data-lucide="users"></i><span>Equipe</span>
          </button>
          <button class="feq-btn" onclick="window.FechamentoEquipeModule.carregarFuncionariosFechamento()" title="Atualizar">
            <i data-lucide="refresh-cw"></i>
          </button>
        </div>
      </div>

      <div class="feq-custom-dates ${customOpen}">
        <span style="font-size:12px; font-weight:700; color:#fbbf24;">Período:</span>
        <input type="date" id="feqFuncDataIni" class="feq-input" style="width:140px;" value="${esc(state.dataInicio)}">
        <span style="font-size:12px; color:#9ca3af;">até</span>
        <input type="date" id="feqFuncDataFim" class="feq-input" style="width:140px;" value="${esc(state.dataFim)}">
        <button class="feq-btn feq-btn-gold feq-btn-sm" onclick="window.FechamentoEquipeModule.carregarFuncionariosFechamento()">Consultar</button>
      </div>

      <div class="feq-kpi-grid">
        <div class="feq-kpi-card gold">
          <div class="feq-kpi-label">Total a Pagar (Pendente)</div>
          <div class="feq-kpi-value">${esc(moeda(r.total_a_pagar))}</div>
          <div class="feq-kpi-sub">Saldo em aberto no filtro</div>
        </div>
        <div class="feq-kpi-card green">
          <div class="feq-kpi-label">Já Pago no Período</div>
          <div class="feq-kpi-value">${esc(moeda(r.total_pago))}</div>
          <div class="feq-kpi-sub">Total quitado</div>
        </div>
        <div class="feq-kpi-card">
          <div class="feq-kpi-label">Diárias no Período</div>
          <div class="feq-kpi-value">${Number(r.total_diarias || 0)}</div>
          <div class="feq-kpi-sub">Total bruto: ${esc(moeda(r.total_geral))}</div>
        </div>
        <div class="feq-kpi-card">
          <div class="feq-kpi-label">Equipe Ativa</div>
          <div class="feq-kpi-value">${Number(r.total_equipe_ativa || 0)}</div>
          <div class="feq-kpi-sub">${Number(r.funcionarios_no_periodo || 0)} com diárias no filtro</div>
        </div>
      </div>

      <div class="feq-panel">
        <div class="feq-panel-head">
          <div class="feq-panel-title"><i data-lucide="wallet"></i><span>Resumo por Funcionário</span></div>
          <button class="feq-btn feq-btn-sm" onclick="window.FechamentoEquipeModule.copiarLinkApp()">
            <i data-lucide="smartphone"></i><span>Link App Funcionário</span>
          </button>
        </div>
        <div class="feq-func-grid">${cardsHtml}</div>
      </div>

      <div class="feq-panel">
        <div class="feq-panel-head">
          <div class="feq-panel-title"><i data-lucide="list-checks"></i><span>Detalhamento de Diárias</span></div>
        </div>
        <div class="feq-table-wrap">
          <table class="feq-table">
            <thead>
              <tr>
                <th>Data</th>
                <th>Funcionário</th>
                <th>Turno</th>
                <th>Valor</th>
                <th>Status</th>
                <th style="text-align:right;">Ações</th>
              </tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
          </table>
        </div>
      </div>
    `;
    refreshIcons();
  }

  // ── MODAIS DE DIÁRIA & PAGAMENTO ───────────────────────────────────────────
  async function abrirModalDiaria(diariaId = null, preSelectFuncId = null) {
    ensureModalsPortal();
    state.editDiariaId = diariaId ? Number(diariaId) : null;

    let funcs = (state.fechamentoData && state.fechamentoData.funcionarios) || [];
    if (!funcs.length) {
      const res = await fetch('/api/admin/funcionarios?incluir_inativos=0&_t=' + Date.now()).then(r => r.json()).catch(() => null);
      if (res && res.success) funcs = res.funcionarios || [];
    }
    state.funcionariosTodos = funcs;

    const sel = document.getElementById('feqDiariaFuncId');
    sel.innerHTML = funcs.map(f => `<option value="${f.id}">${esc(f.nome)} (${esc(f.funcao)} — ${esc(moeda(f.valor_diaria))})</option>`).join('');

    const titulo = document.getElementById('feqModalDiariaTitulo');
    if (diariaId && state.fechamentoData && state.fechamentoData.diarias) {
      const d = state.fechamentoData.diarias.find(x => Number(x.id) === Number(diariaId));
      if (d) {
        titulo.textContent = `Editar Diária — ${d.funcionario_nome}`;
        sel.value = String(d.funcionario_id);
        document.getElementById('feqDiariaData').value = d.data;
        document.getElementById('feqDiariaTurno').value = d.turno || 'noite';
        document.getElementById('feqDiariaValor').value = d.valor_diaria;
        document.getElementById('feqDiariaBonus').value = d.bonus || 0;
        document.getElementById('feqDiariaDesconto').value = d.desconto || 0;
        document.getElementById('feqDiariaObs').value = d.observacao || '';
        recalcularTotalDiariaModal();
        abrirModal('feqModalDiaria');
        return;
      }
    }

    titulo.textContent = 'Lançar Nova Diária';
    if (preSelectFuncId) sel.value = String(preSelectFuncId);
    document.getElementById('feqDiariaData').value = hojeBrt();
    document.getElementById('feqDiariaTurno').value = 'noite';
    document.getElementById('feqDiariaBonus').value = '0';
    document.getElementById('feqDiariaDesconto').value = '0';
    document.getElementById('feqDiariaObs').value = '';
    aoSelecionarFuncModalDiaria();
    abrirModal('feqModalDiaria');
  }

  function aoSelecionarFuncModalDiaria() {
    const sel = document.getElementById('feqDiariaFuncId');
    const fid = Number(sel && sel.value);
    const f = state.funcionariosTodos.find(x => Number(x.id) === fid);
    if (f && !state.editDiariaId) {
      document.getElementById('feqDiariaValor').value = Number(f.valor_diaria || 0);
    }
    recalcularTotalDiariaModal();
  }

  function recalcularTotalDiariaModal() {
    const v = Number(document.getElementById('feqDiariaValor').value || 0);
    const b = Number(document.getElementById('feqDiariaBonus').value || 0);
    const d = Number(document.getElementById('feqDiariaDesconto').value || 0);
    const total = Math.max(0, v + b - d);
    const prev = document.getElementById('feqDiariaTotalPreview');
    if (prev) prev.textContent = moeda(total);
  }

  async function salvarDiariaModal() {
    const body = {
      id: state.editDiariaId || undefined,
      funcionario_id: Number(document.getElementById('feqDiariaFuncId').value),
      data: document.getElementById('feqDiariaData').value,
      turno: document.getElementById('feqDiariaTurno').value,
      valor_diaria: Number(document.getElementById('feqDiariaValor').value || 0),
      bonus: Number(document.getElementById('feqDiariaBonus').value || 0),
      desconto: Number(document.getElementById('feqDiariaDesconto').value || 0),
      observacao: document.getElementById('feqDiariaObs').value
    };
    const res = await fetch('/api/admin/fechamento/funcionarios/lancar-diaria', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    const data = await res.json();
    if (res.ok && data.success) {
      toast(data.message || 'Diária salva!', 'success');
      fecharModal('feqModalDiaria');
      if (state.modo === 'escala') carregarEscala();
      else carregarFuncionariosFechamento();
    } else {
      toast(data.message || 'Erro ao salvar diária.', 'error');
    }
  }

  async function deletarDiaria(id) {
    if (!confirm('Remover esta diária lançada?')) return;
    const res = await fetch('/api/admin/fechamento/funcionarios/excluir-diaria', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id })
    });
    const data = await res.json();
    if (res.ok && data.success) {
      toast('Diária removida.', 'success');
      carregarFuncionariosFechamento();
    } else {
      toast(data.message || 'Erro ao excluir.', 'error');
    }
  }

  function abrirConfirmarPagamento(alvo) {
    state.pgtoAlvo = alvo;
    ensureModalsPortal();
    document.getElementById('feqPgtoResumoTxt').innerHTML =
      `Confirmar pagamento de <strong style="color:#34d399;">${esc(moeda(alvo.valor))}</strong> para <strong>${esc(alvo.nome)}</strong>?`;
    abrirModal('feqModalPagamento');
  }

  async function executarConfirmacaoPagamento() {
    if (!state.pgtoAlvo) return;
    const forma = document.getElementById('feqPgtoForma').value || 'PIX';
    const res = await fetch('/api/admin/fechamento/funcionarios/confirmar-pagamento', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        funcionario_id: state.pgtoAlvo.funcionario_id,
        diaria_ids: state.pgtoAlvo.diaria_ids,
        forma_pagamento: forma,
        acao: 'pagar'
      })
    });
    const data = await res.json();
    if (res.ok && data.success) {
      toast(data.message || 'Pagamento confirmado!', 'success');
      fecharModal('feqModalPagamento');
      carregarFuncionariosFechamento();
    } else {
      toast(data.message || 'Erro ao confirmar pagamento.', 'error');
    }
  }

  async function estornarDiaria(id) {
    if (!confirm('Estornar este pagamento para pendente?')) return;
    const res = await fetch('/api/admin/fechamento/funcionarios/confirmar-pagamento', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ diaria_id: id, acao: 'estornar' })
    });
    const data = await res.json();
    if (res.ok && data.success) {
      toast('Pagamento estornado para pendente.', 'info');
      carregarFuncionariosFechamento();
    } else {
      toast(data.message || 'Erro ao estornar.', 'error');
    }
  }

  // ── GERENCIAR EQUIPE (CRUD FUNCIONÁRIOS) ───────────────────────────────────
  async function abrirGerenciarEquipe() {
    ensureModalsPortal();
    document.getElementById('feqEquipeFormWrap').style.display = 'none';
    abrirModal('feqModalEquipe');
    await carregarListaGerenciarEquipe();
  }

  async function carregarListaGerenciarEquipe() {
    const box = document.getElementById('feqEquipeListContainer');
    const res = await fetch('/api/admin/funcionarios?incluir_inativos=1&_t=' + Date.now()).then(r => r.json()).catch(() => null);
    if (!res || !res.success) {
      box.innerHTML = '<div class="feq-empty">Erro ao carregar equipe.</div>';
      return;
    }
    state.funcionariosTodos = res.funcionarios || [];
    if (!state.funcionariosTodos.length) {
      box.innerHTML = '<div class="feq-empty">Nenhum funcionário cadastrado.</div>';
      return;
    }
    const ordenados = [...state.funcionariosTodos].sort((a, b) => {
      const pa = a.status_acesso === 'pendente' ? 0 : 1;
      const pb = b.status_acesso === 'pendente' ? 0 : 1;
      return pa - pb || (b.ativo - a.ativo) || String(a.nome).localeCompare(String(b.nome));
    });
    box.innerHTML = ordenados.map(f => {
      const dispTxt = (f.dias_disponiveis || []).map(d => DIAS_SEMANA_CURTO[d] || d).join(', ') || 'Sem dias';
      const isPend = f.status_acesso === 'pendente';
      const isBloq = f.status_acesso === 'bloqueado';
      const acessoPill = isPend
        ? `<span style="background:rgba(245,158,11,0.18); color:#fbbf24; border:1px solid rgba(245,158,11,0.4); padding:1px 7px; border-radius:999px; font-size:10px; font-weight:800; margin-left:5px;">Pendente Aprovação</span>`
        : (isBloq ? `<span style="background:rgba(239,68,68,0.14); color:#f87171; border:1px solid rgba(239,68,68,0.35); padding:1px 7px; border-radius:999px; font-size:10px; font-weight:800; margin-left:5px;">Bloqueado</span>` : '');
      const approveBtns = isPend
        ? `<button class="feq-btn feq-btn-green feq-btn-sm" onclick="window.FechamentoEquipeModule.aprovarFuncionario(${f.id}, 'aprovar')">Aprovar</button>
           <button class="feq-btn feq-btn-danger feq-btn-sm" onclick="window.FechamentoEquipeModule.aprovarFuncionario(${f.id}, 'rejeitar')">Rejeitar</button>`
        : '';
      const stBtn = f.ativo
        ? `<button class="feq-btn feq-btn-danger feq-btn-sm" onclick="window.FechamentoEquipeModule.alternarAtivoFuncionario(${f.id}, false)">Inativar</button>`
        : `<button class="feq-btn feq-btn-green feq-btn-sm" onclick="window.FechamentoEquipeModule.alternarAtivoFuncionario(${f.id}, true)">Reativar</button>`;
      return `
        <div class="feq-equipe-item" style="${f.ativo ? '' : 'opacity:0.6;'} ${isPend ? 'border-color:rgba(245,158,11,0.5);' : ''}">
          <div>
            <div style="font-size:14px; font-weight:800;">${esc(f.nome)} <span style="font-size:11px; color:#9ca3af; font-weight:600;">(${esc(f.funcao)})</span>${acessoPill}</div>
            <div style="font-size:11.5px; color:#a1a1aa; margin-top:2px;">
              Diária: <strong style="color:#fbbf24;">${esc(moeda(f.valor_diaria))}</strong>
              • Tel: <strong style="color:#f4f4f5;">${esc(f.telefone || 'Não cadastrado')}</strong>
              • Acesso: <span style="color:${f.tem_senha ? '#34d399' : '#f87171'}; font-weight:700;">${f.tem_senha ? 'Senha configurada' : 'Sem senha'}</span>
              ${f.chave_pix ? ' • PIX: ' + esc(f.chave_pix) : ''}
            </div>
            <div style="font-size:11px; color:#71717a; margin-top:2px;">Disponibilidade: ${esc(dispTxt)}</div>
          </div>
          <div style="display:flex; gap:6px; flex-wrap:wrap; justify-content:flex-end;">
            ${approveBtns}
            <button class="feq-btn feq-btn-sm" onclick="window.FechamentoEquipeModule.abrirFormFuncionario(${f.id})">Editar</button>
            ${stBtn}
          </div>
        </div>
      `;
    }).join('');
    refreshIcons();
  }

  function abrirFormFuncionario(funcId = null) {
    const wrap = document.getElementById('feqEquipeFormWrap');
    wrap.style.display = 'block';
    state.editFuncId = funcId ? Number(funcId) : null;
    const f = funcId ? state.funcionariosTodos.find(x => Number(x.id) === Number(funcId)) : null;

    document.getElementById('feqFormFuncTitulo').textContent = f ? `Editar ${f.nome}` : 'Novo Funcionário';
    document.getElementById('feqInpFuncNome').value = f ? f.nome : '';
    document.getElementById('feqInpFuncFuncao').value = f ? f.funcao : 'Equipe';
    document.getElementById('feqInpFuncDiaria').value = f ? f.valor_diaria : '';
    document.getElementById('feqInpFuncSenha').value = '';
    document.getElementById('feqInpFuncSenha').placeholder = f ? 'Deixe vazio para manter a senha atual' : 'Senha inicial (mín. 4 caracteres)';
    document.getElementById('feqInpFuncPix').value = f ? f.chave_pix : '';
    document.getElementById('feqInpFuncTel').value = f ? f.telefone : '';

    const dispSet = new Set(f ? (f.dias_disponiveis || []) : DIAS_SEMANA_CHAVES);
    document.querySelectorAll('#feqDaysCheckWrap .feq-day-check').forEach(btn => {
      btn.classList.toggle('active', dispSet.has(btn.dataset.dia));
    });
  }

  async function salvarFuncionarioForm() {
    const dias = [];
    document.querySelectorAll('#feqDaysCheckWrap .feq-day-check.active').forEach(btn => {
      dias.push(btn.dataset.dia);
    });
    const senhaVal = document.getElementById('feqInpFuncSenha').value;
    const body = {
      id: state.editFuncId || undefined,
      nome: document.getElementById('feqInpFuncNome').value.trim(),
      funcao: document.getElementById('feqInpFuncFuncao').value.trim(),
      valor_diaria: document.getElementById('feqInpFuncDiaria').value,
      chave_pix: document.getElementById('feqInpFuncPix').value.trim(),
      telefone: document.getElementById('feqInpFuncTel').value.trim(),
      dias_disponiveis: dias
    };
    if (senhaVal && senhaVal.trim()) {
      body.senha = senhaVal.trim();
    }
    const res = await fetch('/api/admin/funcionarios/salvar', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    const data = await res.json();
    if (res.ok && data.success) {
      toast(data.message || 'Cadastro salvo!', 'success');
      document.getElementById('feqEquipeFormWrap').style.display = 'none';
      await carregarListaGerenciarEquipe();
      if (state.modo === 'escala') carregarEscala();
      if (state.modo === 'funcionarios') carregarFuncionariosFechamento();
    } else {
      toast(data.message || 'Erro ao salvar.', 'error');
    }
  }

  async function aprovarFuncionario(id, acao) {
    const res = await fetch('/api/admin/funcionarios/aprovar', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, acao })
    });
    const data = await res.json();
    if (res.ok && data.success) {
      toast(data.message || 'Status atualizado!', 'success');
      await carregarListaGerenciarEquipe();
      if (state.modo === 'escala') carregarEscala();
    } else {
      toast(data.message || 'Erro ao atualizar aprovação.', 'error');
    }
  }

  async function alternarAtivoFuncionario(id, reativar) {
    const res = await fetch('/api/admin/funcionarios/excluir', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, reativar })
    });
    const data = await res.json();
    if (res.ok && data.success) {
      toast(data.message, 'info');
      await carregarListaGerenciarEquipe();
      if (state.modo === 'escala') carregarEscala();
      if (state.modo === 'funcionarios') carregarFuncionariosFechamento();
    }
  }

  // ── MÓDULO ESCALA SEMANAL ──────────────────────────────────────────────────
  async function carregarEscala() {
    const root = document.getElementById('fechamentoEscalaRoot');
    if (!root) return;
    if (!state.escalaSemanaInicio) {
      state.escalaSemanaInicio = inicioSemanaSegunda(hojeBrt());
    }
    const dtFim = somarDiasIso(state.escalaSemanaInicio, 6);
    try {
      const res = await fetch(`/api/admin/escala?data_inicio=${state.escalaSemanaInicio}&data_fim=${dtFim}&_t=${Date.now()}`, { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok || !data.success) {
        root.innerHTML = `<div class="feq-empty">${esc(data.message || 'Erro ao carregar escala.')}</div>`;
        return;
      }
      state.escalaData = data;
      state.funcionariosTodos = data.funcionarios || [];
      if (!state.escalaDiaMobileAtivo || state.escalaDiaMobileAtivo < data.data_inicio || state.escalaDiaMobileAtivo > data.data_fim) {
        const hjObj = (data.dias || []).find(d => d.is_hoje);
        state.escalaDiaMobileAtivo = hjObj ? hjObj.data : (data.dias[0]?.data || data.data_inicio);
      }
      renderEscala();
    } catch (_) {
      root.innerHTML = `<div class="feq-empty">Falha de conexão ao carregar escala semanal.</div>`;
    }
  }

  function navegarSemana(deltaDias) {
    if (deltaDias === 0) state.escalaSemanaInicio = inicioSemanaSegunda(hojeBrt());
    else state.escalaSemanaInicio = somarDiasIso(state.escalaSemanaInicio, deltaDias);
    carregarEscala();
  }

  async function copiarSemanaAnterior() {
    if (!confirm('Copiar as alocações da semana anterior para os dias vazios desta semana?')) return;
    const res = await fetch('/api/admin/escala/copiar-semana', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ data_inicio_destino: state.escalaSemanaInicio })
    });
    const data = await res.json();
    if (res.ok && data.success) {
      toast(data.message, 'success');
      carregarEscala();
    } else {
      toast(data.message || 'Erro ao copiar semana.', 'error');
    }
  }

  function renderEscala() {
    const root = document.getElementById('fechamentoEscalaRoot');
    const data = state.escalaData;
    if (!root || !data) return;

    const dias = data.dias || [];
    const funcs = data.funcionarios || [];
    const alocacoes = data.alocacoes || [];
    const resumoDia = data.resumo_por_dia || {};
    const rs = data.resumo_semana || {
      total_alocacoes_ativas: 0,
      total_turnos_pagos: 0,
      total_confirmados: 0,
      total_pendentes_escala: 0,
      media_pessoas_por_turno: 0,
      custo_previsto_semana: 0,
      custo_confirmado_semana: 0
    };

    // Agrupa lista de alocações por (funcionario_id, data) para suportar Manhã + Noite no mesmo dia
    const mapaAlocLista = new Map();
    for (const a of alocacoes) {
      const k = `${a.funcionario_id}:${a.data}`;
      if (!mapaAlocLista.has(k)) mapaAlocLista.set(k, []);
      mapaAlocLista.get(k).push(a);
    }

    const weekLbl = `${dataBr(data.data_inicio).slice(0, 5)} – ${dataBr(data.data_fim).slice(0, 5)}`;

    const thDiasHtml = dias.map(d => {
      const stats = resumoDia[d.data] || { manha_qtd: 0, noite_qtd: 0, escalados: 0, custo_previsto: 0 };
      return `
        <th class="${d.is_hoje ? 'is-hoje' : ''}">
          <div>${esc(d.label_curto)} ${esc(d.label_data)}</div>
          <div style="font-size:10px; color:#9ca3af; font-weight:600; margin-top:2px;">M: ${stats.manha_qtd || 0} • N: ${stats.noite_qtd || 0}</div>
          <div class="feq-day-cost-badge">${esc(moeda(stats.custo_previsto || 0))}</div>
        </th>
      `;
    }).join('');

    const tbodyEscalaHtml = funcs.length
      ? funcs.map(f => {
          const dispSet = new Set(f.dias_disponiveis || []);
          const availPills = DIAS_SEMANA_CHAVES.map(k =>
            `<span class="feq-avail-chip ${dispSet.has(k) ? 'on' : ''}">${DIAS_SEMANA_SINGLE[k]}</span>`
          ).join('');
          const diariaLbl = f.valor_diaria > 0 ? moeda(f.valor_diaria) + '/turno' : 'Sem diária (sócio)';

          const cells = dias.map(d => {
            const lista = mapaAlocLista.get(`${f.id}:${d.data}`) || [];
            const dispOk = dispSet.has(d.dia_semana);

            if (!lista.length) {
              return `
                <td>
                  <div class="feq-escala-cell ${dispOk ? '' : 'unavail'}" onclick="window.FechamentoEquipeModule.abrirModalEscalaCelula(${f.id}, '${d.data}')">
                    <span class="feq-cell-empty-lbl">${dispOk ? '+ Escalar' : 'Indisp.'}</span>
                  </div>
                </td>
              `;
            }

            const badgesHtml = lista.map(al => {
              let cls = '';
              if (al.turno === 'folga' || al.status === 'folga') cls = 'is-folga';
              else if (al.status === 'falta') cls = 'is-falta';
              else if (al.status === 'confirmado') cls = 'is-confirmado';

              let subStatus = STATUS_ESCALA_LABEL[al.status] || al.status;
              if (al.diaria_gerada) subStatus = moeda(al.diaria_gerada.valor_total);
              else if (al.status === 'confirmado' && f.valor_diaria <= 0) subStatus = 'Confirmado';

              const quickConfirm = (al.turno !== 'folga' && al.status !== 'confirmado' && al.status !== 'falta')
                ? `<button class="feq-btn feq-btn-green feq-btn-sm" style="padding:2px 6px; font-size:9.5px; margin-top:2px;" onclick="event.stopPropagation(); window.FechamentoEquipeModule.confirmarPresencaRapida(${f.id}, '${d.data}', '${esc(al.turno)}', ${al.id})" title="Confirmar presença e gerar diária">Confirmar</button>`
                : '';
              const obsHtml = al.observacao
                ? `<span class="feq-shift-obs" title="${esc(al.observacao)}">${esc(al.observacao)}</span>`
                : '';
              let confFuncHtml = '';
              if (al.status === 'escalado' && al.turno !== 'folga') {
                const cf = al.confirmacao_funcionario || 'pendente';
                if (cf === 'confirmado') {
                  confFuncHtml = `<span class="feq-shift-conf is-ok" title="Funcionário confirmou presença neste turno">Aceito</span>`;
                } else if (cf === 'recusado') {
                  const motivo = al.confirmacao_funcionario_obs ? `Motivo: ${al.confirmacao_funcionario_obs}` : 'Funcionário informou indisponibilidade';
                  confFuncHtml = `<span class="feq-shift-conf is-no" title="${esc(motivo)}">Recusou</span>`;
                } else {
                  confFuncHtml = `<span class="feq-shift-conf is-wait" title="Aguardando resposta do funcionário no app">Aguard. func.</span>`;
                }
              }

              return `
                <div class="feq-shift-chip ${cls}" onclick="window.FechamentoEquipeModule.abrirModalEscalaCelula(${f.id}, '${d.data}', ${al.id})">
                  <span class="feq-shift-title">${esc(TURNOS_LABEL[al.turno] || al.turno)}</span>
                  <span class="feq-shift-sub">${esc(subStatus)}</span>
                  ${confFuncHtml}
                  ${obsHtml}
                  ${quickConfirm}
                </div>
              `;
            }).join('');

            const nextTurno = lista.some(x => x.turno === 'manha') ? 'noite' : 'manha';
            const addBtn = lista.length < 2 && !lista.some(x => x.turno === 'folga' || x.turno === 'integral')
              ? `<button type="button" class="feq-add-turno-mini" onclick="window.FechamentoEquipeModule.abrirModalEscalaCelula(${f.id}, '${d.data}', null, '${nextTurno}')">+ ${TURNOS_LABEL[nextTurno]}</button>`
              : '';

            return `
              <td>
                <div class="feq-escala-stack">
                  ${badgesHtml}
                  ${addBtn}
                </div>
              </td>
            `;
          }).join('');

          return `
            <tr>
              <td>
                <div style="font-weight:800; color:#f4f4f5;">${esc(f.nome)}</div>
                <div style="font-size:11px; color:#9ca3af;">${esc(f.funcao)} • ${esc(diariaLbl)}</div>
                <div class="feq-avail-mini">${availPills}</div>
              </td>
              ${cells}
            </tr>
          `;
        }).join('')
      : `<tr><td colspan="${dias.length + 1}" class="feq-empty">Nenhum funcionário ativo.</td></tr>`;

    // Visão Mobile organizada por Turno Manhã e Turno Noite
    const diaMob = dias.find(d => d.data === state.escalaDiaMobileAtivo) || dias[0];
    const mobDayStripHtml = dias.map(d => {
      const stats = resumoDia[d.data] || { escalados: 0, custo_previsto: 0 };
      return `
        <button class="feq-day-pill ${d.data === diaMob.data ? 'active' : ''}" onclick="window.FechamentoEquipeModule.selecionarDiaMobile('${d.data}')">
          <span style="font-size:11px; font-weight:800;">${esc(d.label_curto)}</span>
          <span style="font-size:11px;">${esc(d.label_data)}</span>
          <span style="font-size:10px; opacity:0.85;">${stats.escalados} eq. • ${esc(moeda(stats.custo_previsto || 0))}</span>
        </button>
      `;
    }).join('');

    let mobRosterHtml = '';
    if (diaMob) {
      const alocDia = alocacoes.filter(a => a.data === diaMob.data);
      const renderMobTurnoGroup = (turnoKey, tituloGrupo) => {
        const doTurno = alocDia.filter(a => a.turno === turnoKey);
        const cards = doTurno.length
          ? doTurno.map(al => {
              const cls = al.status === 'confirmado'
                ? 'feq-st-confirmado'
                : (al.status === 'falta' ? 'feq-st-falta' : 'feq-st-escalado');
              const valTxt = al.valor_diaria > 0 ? moeda(al.valor_diaria) : 'Sem diária';
              let mobConfHtml = '';
              if (al.status === 'escalado' && al.turno !== 'folga') {
                const cf = al.confirmacao_funcionario || 'pendente';
                if (cf === 'confirmado') {
                  mobConfHtml = `<div style="margin-top:4px;"><span class="feq-shift-conf is-ok">Aceito pelo funcionário</span></div>`;
                } else if (cf === 'recusado') {
                  const mot = al.confirmacao_funcionario_obs ? ` • ${esc(al.confirmacao_funcionario_obs)}` : '';
                  mobConfHtml = `<div style="margin-top:4px;"><span class="feq-shift-conf is-no">Recusou${mot}</span></div>`;
                } else {
                  mobConfHtml = `<div style="margin-top:4px;"><span class="feq-shift-conf is-wait">Aguardando resposta</span></div>`;
                }
              }
              return `
                <div class="feq-mobile-row">
                  <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:8px;">
                    <div>
                      <div style="font-weight:800; font-size:14px;">${esc(al.funcionario_nome)}</div>
                      <div style="font-size:11.5px; color:#9ca3af;">${esc(valTxt)}${al.observacao ? ' • ' + esc(al.observacao) : ''}</div>
                      ${mobConfHtml}
                    </div>
                    <span class="feq-status-pill ${cls}"><span class="feq-dot"></span>${esc(STATUS_ESCALA_LABEL[al.status] || al.status)}</span>
                  </div>
                  <div style="display:flex; gap:6px; justify-content:flex-end; flex-wrap:wrap;">
                    ${al.status !== 'confirmado' && al.status !== 'falta'
                      ? `<button class="feq-btn feq-btn-green feq-btn-sm" onclick="window.FechamentoEquipeModule.confirmarPresencaRapida(${al.funcionario_id}, '${diaMob.data}', '${esc(al.turno)}', ${al.id})">Confirmar Presença</button>`
                      : ''}
                    <button class="feq-btn feq-btn-sm" onclick="window.FechamentoEquipeModule.abrirModalEscalaCelula(${al.funcionario_id}, '${diaMob.data}', ${al.id})">Editar</button>
                  </div>
                </div>
              `;
            }).join('')
          : `<div style="font-size:12px; color:#71717a; padding:6px 4px;">Ninguém escalado para este turno.</div>`;

        return `
          <div class="feq-mob-group-head">
            <span>${esc(tituloGrupo)} (${doTurno.length})</span>
          </div>
          ${cards}
        `;
      };

      const outros = alocDia.filter(a => a.turno !== 'manha' && a.turno !== 'noite');
      const semTurno = funcs.filter(f => !alocDia.some(a => Number(a.funcionario_id) === Number(f.id)));

      mobRosterHtml = `
        ${renderMobTurnoGroup('manha', 'Turno Manhã')}
        ${renderMobTurnoGroup('noite', 'Turno Noite')}
        ${outros.length ? renderMobTurnoGroup(outros[0].turno, 'Outros Turnos / Folga') : ''}
        ${semTurno.length ? `
          <div class="feq-mob-group-head" style="color:#9ca3af;">
            <span>Disponíveis para Escalar (${semTurno.length})</span>
          </div>
          ${semTurno.map(f => {
            const dispOk = (f.dias_disponiveis || []).includes(diaMob.dia_semana);
            return `
              <div class="feq-mobile-row" style="opacity:0.88;">
                <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
                  <div>
                    <div style="font-weight:700; font-size:13.5px;">${esc(f.nome)}</div>
                    <div style="font-size:11px; color:#9ca3af;">${esc(f.funcao)} • ${dispOk ? 'Disponível' : 'Fora da disponibilidade'}</div>
                  </div>
                  <div style="display:flex; gap:6px;">
                    <button class="feq-btn feq-btn-sm" onclick="window.FechamentoEquipeModule.abrirModalEscalaCelula(${f.id}, '${diaMob.data}', null, 'manha')">+ Manhã</button>
                    <button class="feq-btn feq-btn-sm" onclick="window.FechamentoEquipeModule.abrirModalEscalaCelula(${f.id}, '${diaMob.data}', null, 'noite')">+ Noite</button>
                  </div>
                </div>
              </div>
            `;
          }).join('')}
        ` : ''}
      `;
    }

    root.innerHTML = `
      <div class="feq-toolbar">
        <div class="feq-week-nav">
          <button class="feq-btn feq-btn-sm" onclick="window.FechamentoEquipeModule.navegarSemana(-7)" title="Semana anterior">
            <i data-lucide="chevron-left"></i>
          </button>
          <span class="feq-week-label">${esc(weekLbl)}</span>
          <button class="feq-btn feq-btn-sm" onclick="window.FechamentoEquipeModule.navegarSemana(7)" title="Próxima semana">
            <i data-lucide="chevron-right"></i>
          </button>
          <button class="feq-btn feq-btn-sm" onclick="window.FechamentoEquipeModule.navegarSemana(0)">Hoje</button>
        </div>
        <div class="feq-actions-group">
          <button class="feq-btn" onclick="window.FechamentoEquipeModule.copiarSemanaAnterior()">
            <i data-lucide="copy"></i><span>Copiar Semana Anterior</span>
          </button>
          <button class="feq-btn feq-btn-gold" onclick="window.FechamentoEquipeModule.abrirGerenciarEquipe()">
            <i data-lucide="users"></i><span>Gerenciar Equipe</span>
          </button>
          <button class="feq-btn" onclick="window.FechamentoEquipeModule.carregarEscala()" title="Atualizar">
            <i data-lucide="refresh-cw"></i>
          </button>
        </div>
      </div>

      <div class="feq-kpi-grid">
        <div class="feq-kpi-card gold">
          <div class="feq-kpi-label">Custo Previsto na Semana</div>
          <div class="feq-kpi-value">${esc(moeda(rs.custo_previsto_semana))}</div>
          <div class="feq-kpi-sub">${Number(rs.total_turnos_pagos || 0)} turno(s) remunerado(s)</div>
        </div>
        <div class="feq-kpi-card green">
          <div class="feq-kpi-label">Confirmado no Fechamento</div>
          <div class="feq-kpi-value">${esc(moeda(rs.custo_confirmado_semana))}</div>
          <div class="feq-kpi-sub">${Number(rs.total_confirmados || 0)} presença(s) confirmada(s)</div>
        </div>
        <div class="feq-kpi-card">
          <div class="feq-kpi-label">Média por Turno</div>
          <div class="feq-kpi-value">${Number(rs.media_pessoas_por_turno || 0).toFixed(2).replace('.', ',')}</div>
          <div class="feq-kpi-sub">${Number(rs.total_alocacoes_ativas || 0)} alocação(ões) na semana</div>
        </div>
        <div class="feq-kpi-card">
          <div class="feq-kpi-label">A Confirmar na Escala</div>
          <div class="feq-kpi-value">${Number(rs.total_pendentes_escala || 0)}</div>
          <div class="feq-kpi-sub">Turnos ainda em aberto</div>
        </div>
      </div>

      <div class="feq-panel">
        <div class="feq-panel-head">
          <div class="feq-panel-title"><i data-lucide="calendar-days"></i><span>Escala Semanal (${esc(funcs.length)} ativos)</span></div>
          <div style="font-size:11.5px; color:#9ca3af;">Suporte a Manhã + Noite no mesmo dia. Clique no turno para editar ou confirmar presença.</div>
        </div>

        <div class="feq-escala-desktop">
          <table class="feq-escala-grid">
            <thead>
              <tr>
                <th>Funcionário</th>
                ${thDiasHtml}
              </tr>
            </thead>
            <tbody>${tbodyEscalaHtml}</tbody>
          </table>
        </div>

        <div class="feq-escala-mobile">
          <div class="feq-day-strip">${mobDayStripHtml}</div>
          <div class="feq-mobile-roster">${mobRosterHtml}</div>
        </div>
      </div>
    `;
    refreshIcons();
  }

  function selecionarDiaMobile(dataIso) {
    state.escalaDiaMobileAtivo = dataIso;
    renderEscala();
  }

  function abrirModalEscalaCelula(funcId, dataIso, escalaId = null, prefillTurno = 'noite') {
    ensureModalsPortal();
    const funcs = state.funcionariosTodos || [];
    const f = funcs.find(x => Number(x.id) === Number(funcId));
    const lista = state.escalaData && state.escalaData.alocacoes ? state.escalaData.alocacoes : [];
    const al = escalaId
      ? lista.find(a => Number(a.id) === Number(escalaId))
      : null;
    const diaInfo = (state.escalaData && state.escalaData.dias || []).find(d => d.data === dataIso);

    state.escalaModalData = {
      escala_id: al ? Number(al.id) : null,
      funcionario_id: Number(funcId),
      data: dataIso,
      turno_anterior: al ? al.turno : null,
      existing: al || null
    };
    document.getElementById('feqEscalaCelTitulo').textContent = f ? f.nome : 'Escala';
    const diariaTxt = f && f.valor_diaria > 0 ? moeda(f.valor_diaria) + '/turno' : 'Sem diária (sócio)';
    document.getElementById('feqEscalaCelSub').textContent =
      `${diaInfo ? diaInfo.label_curto + ' • ' : ''}${dataBr(dataIso)} — ${diariaTxt}`;

    const dispOk = f && diaInfo ? (f.dias_disponiveis || []).includes(diaInfo.dia_semana) : true;
    document.getElementById('feqEscalaAvisoDisp').style.display = dispOk ? 'none' : 'block';

    document.getElementById('feqEscalaCelTurno').value = al ? al.turno : (prefillTurno || 'noite');
    document.getElementById('feqEscalaCelStatus').value = al ? al.status : 'escalado';
    document.getElementById('feqEscalaCelObs').value = al ? (al.observacao || '') : '';
    document.getElementById('feqBtnRemoverEscalaCel').style.display = al ? 'inline-flex' : 'none';

    abrirModal('feqModalEscalaCelula');
  }

  async function salvarEscalaCelulaModal() {
    if (!state.escalaModalData) return;
    const { escala_id, funcionario_id, data, turno_anterior } = state.escalaModalData;
    const turno = document.getElementById('feqEscalaCelTurno').value;
    const status = document.getElementById('feqEscalaCelStatus').value;
    const observacao = document.getElementById('feqEscalaCelObs').value.trim();

    if (status === 'confirmado' && turno !== 'folga') {
      await confirmarPresencaEscalaModal();
      return;
    }

    const res = await fetch('/api/admin/escala/salvar', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ escala_id, funcionario_id, data, turno, turno_anterior, status, observacao })
    });
    const out = await res.json();
    if (res.ok && out.success) {
      toast(out.message || 'Escala atualizada!', out.fora_disponibilidade ? 'info' : 'success');
      fecharModal('feqModalEscalaCelula');
      carregarEscala();
    } else {
      toast(out.message || 'Erro ao salvar turno.', 'error');
    }
  }

  async function confirmarPresencaEscalaModal() {
    if (!state.escalaModalData) return;
    const { escala_id, funcionario_id, data } = state.escalaModalData;
    const turno = document.getElementById('feqEscalaCelTurno').value;
    const observacao = document.getElementById('feqEscalaCelObs').value.trim();
    const res = await fetch('/api/admin/escala/confirmar-presenca', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        escala_id,
        funcionario_id,
        data,
        turno: turno === 'folga' ? 'noite' : turno,
        status: 'confirmado',
        observacao
      })
    });
    const out = await res.json();
    if (res.ok && out.success) {
      toast(out.message || 'Presença confirmada!', 'success');
      fecharModal('feqModalEscalaCelula');
      carregarEscala();
    } else {
      toast(out.message || 'Erro ao confirmar presença.', 'error');
    }
  }

  async function confirmarPresencaRapida(funcionario_id, data, turno, escala_id = null) {
    const res = await fetch('/api/admin/escala/confirmar-presenca', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ escala_id, funcionario_id, data, turno, status: 'confirmado' })
    });
    const out = await res.json();
    if (res.ok && out.success) {
      toast(out.message || 'Presença confirmada!', 'success');
      carregarEscala();
    } else {
      toast(out.message || 'Erro ao confirmar presença.', 'error');
    }
  }

  async function removerEscalaCelulaModal() {
    if (!state.escalaModalData) return;
    const { escala_id, funcionario_id, data, turno_anterior } = state.escalaModalData;
    const turno = turno_anterior || document.getElementById('feqEscalaCelTurno').value;
    const res = await fetch('/api/admin/escala/salvar', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ escala_id, funcionario_id, data, turno, remover: true })
    });
    const out = await res.json();
    if (res.ok && out.success) {
      toast('Alocação removida.', 'info');
      fecharModal('feqModalEscalaCelula');
      carregarEscala();
    }
  }

  function init(opts = {}) {
    if (state.initialized) return;
    state.initialized = true;
    state.context = opts.context || (window.location.pathname === '/admin' || window.location.pathname === '/' ? 'admin' : 'mobile');

    const urlParams = new URLSearchParams(window.location.search);
    const paramModo = (urlParams.get('modo') || '').toLowerCase();
    if (window.location.pathname.toLowerCase() === '/escala' || paramModo === 'escala') {
      state.modo = 'escala';
    } else if (paramModo === 'funcionarios') {
      state.modo = 'funcionarios';
    }

    atualizarBotoesModo();
    if (state.modo === 'escala') carregarEscala();
    else if (state.modo === 'funcionarios') carregarFuncionariosFechamento();
    refreshIcons();
  }

  window.FechamentoEquipeModule = {
    init,
    setModo,
    selecionarPeriodo,
    filtrarFuncionario: (val) => { state.filtroFuncionarioId = val || 'todos'; carregarFuncionariosFechamento(); },
    filtrarStatus: (val) => { state.filtroStatus = val || 'todos'; carregarFuncionariosFechamento(); },
    carregarFuncionariosFechamento,
    carregarEscala,
    navegarSemana,
    copiarSemanaAnterior,
    selecionarDiaMobile,
    abrirModalEscalaCelula,
    salvarEscalaCelulaModal,
    confirmarPresencaEscalaModal,
    confirmarPresencaRapida,
    removerEscalaCelulaModal,
    abrirModalDiaria,
    aoSelecionarFuncModalDiaria,
    recalcularTotalDiariaModal,
    salvarDiariaModal,
    deletarDiaria,
    abrirConfirmarPagamento,
    executarConfirmacaoPagamento,
    estornarDiaria,
    abrirGerenciarEquipe,
    abrirFormFuncionario,
    salvarFuncionarioForm,
    aprovarFuncionario,
    alternarAtivoFuncionario,
    fecharModal,
    copiarPix: (pix, nome) => copiarTexto(pix, `PIX de ${nome} copiado!`),
    copiarLinkApp: () => copiarTexto(`${window.location.origin}/funcionario`, 'Link do App do Funcionário (/funcionario) copiado!')
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => init());
  } else {
    init();
  }
})();
