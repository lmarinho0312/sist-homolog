(function () {
  'use strict';

  const W = 320;
  const H = 176;

  const STATIONS = [
    {
      id: 'financeiro',
      nome: 'Helena',
      titulo: 'Financeiro',
      color: '#10b981',
      cx: 44,
      cy: 116,
      bubbleX: 15,
      bubbleY: 42,
      hit: { x: 8, y: 66, w: 74, h: 98 }
    },
    {
      id: 'geral',
      nome: 'Diretoria',
      titulo: 'Reunião Geral',
      color: '#f59e0b',
      cx: 128,
      cy: 90,
      bubbleX: 40,
      bubbleY: 26,
      hit: { x: 88, y: 54, w: 78, h: 94 }
    },
    {
      id: 'marketing',
      nome: 'Rafael',
      titulo: 'Marketing',
      color: '#f97316',
      cx: 204,
      cy: 118,
      bubbleX: 64,
      bubbleY: 42,
      hit: { x: 168, y: 66, w: 72, h: 98 }
    },
    {
      id: 'operacao',
      nome: 'Bruno',
      titulo: 'Operação & Escala',
      color: '#3b82f6',
      cx: 278,
      cy: 116,
      bubbleX: 84,
      bubbleY: 42,
      hit: { x: 242, y: 66, w: 72, h: 98 }
    }
  ];

  function px(ctx, x, y, w, h, color) {
    ctx.fillStyle = color;
    ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
  }

  function drawFlame(ctx, x, y, tick) {
    const flicker = (Math.floor(tick / 4) % 2) === 0;
    px(ctx, x + 1, y + 4, 4, 3, '#ea580c');
    px(ctx, x, y + 3, 6, 3, '#f97316');
    px(ctx, x + 2, y + (flicker ? 0 : 1), 2, 4, '#fbbf24');
    px(ctx, x + 2, y + 4, 2, 2, '#fef08a');
  }

  function drawChairBack(ctx, x, y) {
    px(ctx, x - 7, y - 6, 14, 10, '#272b36');
    px(ctx, x - 6, y - 5, 12, 8, '#353a48');
  }

  function drawDesk(ctx, x, y, accentColor, tick, isSelected, hasAlert, screenType) {
    // Sombra e tapete de destaque quando selecionado
    if (isSelected) {
      px(ctx, x - 30, y + 6, 60, 26, 'rgba(245, 158, 11, 0.14)');
      ctx.strokeStyle = '#fbbf24';
      ctx.lineWidth = 1;
      ctx.strokeRect(Math.round(x - 30) + 0.5, Math.round(y + 6) + 0.5, 59, 25);
    } else {
      px(ctx, x - 26, y + 22, 52, 5, 'rgba(0,0,0,0.45)');
    }

    // Corpo da mesa (madeira escura steakhouse)
    px(ctx, x - 26, y + 4, 52, 18, '#3a271c');
    px(ctx, x - 27, y + 2, 54, 4, '#543828'); // tampo superior
    px(ctx, x - 27, y + 2, 54, 1, '#6b4733');
    px(ctx, x - 24, y + 8, 14, 12, '#2b1d15'); // gaveteiro esquerdo
    px(ctx, x - 19, y + 11, 4, 1, '#9ca3af');
    px(ctx, x - 19, y + 16, 4, 1, '#9ca3af');

    // Luminária lateral com brilho colorido
    px(ctx, x - 23, y - 6, 2, 8, '#52525b');
    px(ctx, x - 25, y - 8, 6, 3, accentColor);
    if ((Math.floor(tick / 6) % 2) === 0 || isSelected) {
      px(ctx, x - 25, y - 5, 6, 2, 'rgba(255, 255, 255, 0.2)');
    }

    // Monitor no centro da mesa
    px(ctx, x - 1, y + 0, 4, 3, '#3f3f46');
    px(ctx, x - 9, y - 12, 20, 12, '#1f2937');
    px(ctx, x - 8, y - 11, 18, 10, '#0b111c');

    // Conteúdo pixelado do monitor
    const pulse = Math.floor(tick / 5) % 3;
    if (screenType === 'financeiro') {
      px(ctx, x - 6, y - 6, 3, 4, '#10b981');
      px(ctx, x - 2, y - 8, 3, 6, '#34d399');
      px(ctx, x + 2, y - 5 - pulse, 3, 3 + pulse, '#fbbf24');
      px(ctx, x + 6, y - 9, 3, 7, '#10b981');
      // Calculadora / moedas na direita da mesa
      px(ctx, x + 13, y - 1, 7, 4, '#374151');
      px(ctx, x + 21, y + 0, 3, 2, '#fbbf24');
    } else if (screenType === 'marketing') {
      px(ctx, x - 6, y - 9, 8, 3, '#f97316');
      px(ctx, x - 6, y - 4, 14, 2, '#fbbf24');
      px(ctx, x + 3, y - 9, 5, 3, pulse === 1 ? '#ec4899' : '#38bdf8');
      // Megafone / caderno de campanha na mesa
      px(ctx, x + 14, y - 1, 8, 4, '#f59e0b');
      px(ctx, x + 15, y + 0, 5, 1, '#0f0f0f');
    } else {
      // Operação & Escala: grade de turnos na tela
      px(ctx, x - 6, y - 9, 4, 2, '#60a5fa');
      px(ctx, x - 1, y - 9, 4, 2, '#34d399');
      px(ctx, x + 4, y - 9, 4, 2, '#fbbf24');
      px(ctx, x - 6, y - 5, 4, 2, '#34d399');
      px(ctx, x - 1, y - 5, 4, 2, pulse === 0 ? '#fbbf24' : '#60a5fa');
      px(ctx, x + 4, y - 5, 4, 2, '#34d399');
      // Prancheta / caixa na mesa
      px(ctx, x + 14, y - 2, 8, 5, '#64748b');
      px(ctx, x + 16, y - 3, 4, 1, '#fbbf24');
    }

    if (hasAlert && (Math.floor(tick / 5) % 2 === 0)) {
      px(ctx, x + 14, y - 42, 9, 10, '#ef4444');
      px(ctx, x + 18, y - 40, 2, 4, '#ffffff');
      px(ctx, x + 18, y - 34, 2, 1, '#ffffff');
    }
  }

  function drawPerson(ctx, x, y, opts, tick, stateFlags) {
    const bob = stateFlags.thinking
      ? ((tick % 4) < 2 ? -1 : 0)
      : (stateFlags.selected ? ((Math.floor(tick / 6) % 2) === 0 ? -1 : 0) : ((Math.floor(tick / 14) % 2) === 0 ? 0 : 1));
    const blink = (tick % 36) === 0;
    const baseY = y + bob;

    drawChairBack(ctx, x, y - 2);

    // Tronco / roupa
    px(ctx, x - 6, baseY - 12, 12, 10, opts.shirt);
    px(ctx, x - 4, baseY - 12, 8, 10, opts.shirtLight);
    if (opts.tie) px(ctx, x - 1, baseY - 11, 2, 6, opts.tie);

    // Braços digitando
    const armOffset = stateFlags.thinking ? (tick % 2) : 0;
    px(ctx, x - 7, baseY - 7 + armOffset, 3, 4, opts.skin);
    px(ctx, x + 4, baseY - 7 + (1 - armOffset), 3, 4, opts.skin);

    // Cabeça e cabelo
    px(ctx, x - 5, baseY - 22, 10, 10, opts.skin);
    px(ctx, x - 6, baseY - 24, 12, 4, opts.hair);
    if (opts.hairBun) px(ctx, x - 3, baseY - 27, 6, 3, opts.hair);
    if (opts.beard) px(ctx, x - 4, baseY - 15, 8, 3, opts.hair);
    if (opts.headset) {
      px(ctx, x - 7, baseY - 21, 2, 5, '#60a5fa');
      px(ctx, x + 5, baseY - 21, 2, 5, '#60a5fa');
      px(ctx, x - 5, baseY - 25, 10, 1, '#93c5fd');
    }

    // Olhos / Óculos
    if (!blink) {
      px(ctx, x - 3, baseY - 18, 2, 2, '#111827');
      px(ctx, x + 1, baseY - 18, 2, 2, '#111827');
    } else {
      px(ctx, x - 3, baseY - 17, 2, 1, '#111827');
      px(ctx, x + 1, baseY - 17, 2, 1, '#111827');
    }
    if (opts.glasses) {
      px(ctx, x - 4, baseY - 19, 3, 3, 'rgba(147, 197, 253, 0.35)');
      px(ctx, x + 1, baseY - 19, 3, 3, 'rgba(147, 197, 253, 0.35)');
      px(ctx, x - 1, baseY - 18, 2, 1, '#9ca3af');
    }

    // Indicador flutuante de pensando (...) ou selecionado (seta dourada)
    if (stateFlags.thinking) {
      px(ctx, x - 10, baseY - 37, 20, 9, '#f4f4f5');
      px(ctx, x - 2, baseY - 28, 3, 2, '#f4f4f5');
      const dotPhase = Math.floor(tick / 3) % 3;
      px(ctx, x - 6, baseY - 33, 2, 2, dotPhase === 0 ? '#f59e0b' : '#52525b');
      px(ctx, x - 1, baseY - 33, 2, 2, dotPhase === 1 ? '#f59e0b' : '#52525b');
      px(ctx, x + 4, baseY - 33, 2, 2, dotPhase === 2 ? '#f59e0b' : '#52525b');
    } else if (stateFlags.selected) {
      const arrowY = baseY - 34 + ((Math.floor(tick / 5) % 2) === 0 ? 0 : 2);
      px(ctx, x - 3, arrowY, 6, 2, '#fbbf24');
      px(ctx, x - 2, arrowY + 2, 4, 2, '#fbbf24');
      px(ctx, x - 1, arrowY + 4, 2, 1, '#f59e0b');
    }
  }

  function drawConferenceTable(ctx, x, y, tick, isSelected, isThinking, healthScore) {
    if (isSelected) {
      px(ctx, x - 34, y - 16, 68, 42, 'rgba(245, 158, 11, 0.14)');
      ctx.strokeStyle = '#fbbf24';
      ctx.lineWidth = 1;
      ctx.strokeRect(Math.round(x - 34) + 0.5, Math.round(y - 16) + 0.5, 67, 41);
    }

    // Cadeiras executivas ao redor
    px(ctx, x - 30, y - 2, 7, 9, '#2b303d');
    px(ctx, x + 23, y - 2, 7, 9, '#2b303d');
    px(ctx, x - 5, y - 14, 10, 7, '#2b303d');

    // Mesa oval/redonda de reunião
    px(ctx, x - 22, y + 6, 44, 10, '#2a1c14');
    px(ctx, x - 24, y - 4, 48, 14, '#4d3324');
    px(ctx, x - 20, y - 6, 40, 14, '#61412f');

    // Centro de comando holográfico / painel da diretoria
    const glow = (Math.floor(tick / 5) % 2) === 0;
    px(ctx, x - 9, y - 2, 18, 6, '#1f2937');
    px(ctx, x - 7, y - 1, 14, 4, glow ? 'rgba(245, 158, 11, 0.35)' : 'rgba(251, 191, 36, 0.2)');
    // Mini gráfico projetado
    const hColor = (healthScore !== null && healthScore < 60) ? '#ef4444' : '#34d399';
    px(ctx, x - 6, y - 9, 3, 7, hColor);
    px(ctx, x - 1, y - 12, 3, 10, '#fbbf24');
    px(ctx, x + 4, y - 7, 3, 5, '#60a5fa');

    if (isThinking) {
      px(ctx, x - 10, y - 26, 20, 9, '#f4f4f5');
      const dp = Math.floor(tick / 3) % 3;
      px(ctx, x - 6, y - 22, 2, 2, dp === 0 ? '#f59e0b' : '#52525b');
      px(ctx, x - 1, y - 22, 2, 2, dp === 1 ? '#f59e0b' : '#52525b');
      px(ctx, x + 4, y - 22, 2, 2, dp === 2 ? '#f59e0b' : '#52525b');
    } else if (isSelected) {
      const ay = y - 24 + ((Math.floor(tick / 5) % 2) === 0 ? 0 : 2);
      px(ctx, x - 3, ay, 6, 2, '#fbbf24');
      px(ctx, x - 2, ay + 2, 4, 2, '#fbbf24');
      px(ctx, x - 1, ay + 4, 2, 1, '#f59e0b');
    }
  }

  function drawOfficeBackground(ctx, tick, metricas) {
    // Parede superior
    px(ctx, 0, 0, W, 62, '#181a23');
    px(ctx, 0, 0, W, 4, '#242736');
    for (let sx = 0; sx < W; sx += 16) {
      px(ctx, sx, 4, 1, 52, '#13151d');
    }
    px(ctx, 0, 56, W, 6, '#2b2019'); // rodapé de madeira
    px(ctx, 0, 56, W, 1, '#4d372a');

    // Piso quadriculado sutil (madeira escura)
    px(ctx, 0, 62, W, H - 62, '#101218');
    for (let fy = 62; fy < H; fy += 14) {
      for (let fx = 0; fx < W; fx += 16) {
        if (((Math.floor(fx / 16) + Math.floor((fy - 62) / 14)) % 2) === 0) {
          px(ctx, fx, fy, 16, 14, '#13161e');
        }
      }
    }

    // 1. Estante de livros e arquivo contábil (esquerda, atrás da Helena)
    px(ctx, 14, 12, 46, 44, '#2c1e16');
    px(ctx, 16, 14, 42, 40, '#1d140f');
    px(ctx, 16, 26, 42, 2, '#3d2a1f');
    px(ctx, 16, 39, 42, 2, '#3d2a1f');
    const coresLivros = ['#10b981', '#fbbf24', '#ef4444', '#3b82f6', '#f97316', '#34d399'];
    for (let i = 0; i < 6; i++) {
      px(ctx, 18 + i * 6, 16, 4, 10, coresLivros[i % coresLivros.length]);
      px(ctx, 20 + i * 6, 29, 4, 10, coresLivros[(i + 2) % coresLivros.length]);
      px(ctx, 19 + i * 6, 42, 5, 11, coresLivros[(i + 4) % coresLivros.length]);
    }

    // 2. TV / Monitor de Painel AO VIVO (centro)
    px(ctx, 94, 8, 72, 40, '#090b10');
    px(ctx, 95, 9, 70, 38, '#0f172a');
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 1;
    ctx.strokeRect(94.5, 8.5, 71, 39);
    drawFlame(ctx, 101, 13, tick);
    px(ctx, 111, 14, 34, 3, '#fbbf24');
    px(ctx, 111, 19, 22, 2, '#94a3b8');

    // Gráfico de barras ao vivo na TV da parede
    const resEst = metricas && metricas.lucratividade ? Number(metricas.lucratividade.resultado_operacional_estimado || 0) : 0;
    const barCol = resEst >= 0 ? '#10b981' : '#ef4444';
    const bars = [8, 12, 10, 15, 13, 18, 16];
    for (let b = 0; b < bars.length; b++) {
      const anim = ((Math.floor(tick / 6) + b) % 4 === 0) ? 1 : 0;
      const bh = bars[b] + anim;
      px(ctx, 102 + b * 8, 43 - bh, 5, bh, b === bars.length - 1 ? '#fbbf24' : barCol);
    }

    // 3. Quadro de Escala & Metas (direita, atrás do Bruno)
    px(ctx, 238, 10, 62, 36, '#1e293b');
    ctx.strokeStyle = '#475569';
    ctx.strokeRect(238.5, 10.5, 61, 35);
    px(ctx, 243, 14, 24, 2, '#fbbf24');
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 7; c++) {
        const cor = (r + c) % 3 === 0 ? '#34d399' : ((r + c) % 2 === 0 ? '#60a5fa' : '#f59e0b');
        px(ctx, 243 + c * 7, 20 + r * 7, 5, 4, cor);
      }
    }

    // 4. Vaso de planta à esquerda + Cafeteira à direita com vapor animado
    px(ctx, 4, 52, 8, 10, '#9a3412');
    px(ctx, 2, 43, 12, 9, '#15803d');
    px(ctx, 5, 39, 6, 5, '#22c55e');

    px(ctx, 304, 48, 12, 14, '#374151');
    px(ctx, 306, 53, 8, 5, '#111827');
    px(ctx, 308, 55, 4, 3, '#78350f');
    const steamTick = Math.floor(tick / 4) % 4;
    px(ctx, 309, 44 - steamTick, 2, 2, 'rgba(229, 231, 235, 0.5)');
    px(ctx, 311, 41 - ((steamTick + 2) % 4), 1, 2, 'rgba(229, 231, 235, 0.35)');
  }

  function renderOfficeFrame(ctx, state) {
    ctx.clearRect(0, 0, W, H);
    ctx.imageSmoothingEnabled = false;

    drawOfficeBackground(ctx, state.tick, state.metricas);

    // 1. Mesa de Reunião Central (Diretoria)
    const stGeral = STATIONS.find(s => s.id === 'geral');
    drawConferenceTable(
      ctx,
      stGeral.cx,
      stGeral.cy,
      state.tick,
      state.selectedId === 'geral' || state.hoverId === 'geral',
      state.thinkingId === 'geral' || state.thinkingId === 'all',
      state.healthScore
    );

    // 2. Helena — Financeiro
    const stFin = STATIONS.find(s => s.id === 'financeiro');
    drawPerson(ctx, stFin.cx, stFin.cy - 4, {
      skin: '#f1c27d',
      hair: '#451a03',
      hairBun: true,
      shirt: '#065f46',
      shirtLight: '#10b981',
      glasses: true
    }, state.tick, {
      selected: state.selectedId === 'financeiro' || state.hoverId === 'financeiro',
      thinking: state.thinkingId === 'financeiro' || state.thinkingId === 'all'
    });
    drawDesk(
      ctx,
      stFin.cx,
      stFin.cy,
      '#10b981',
      state.tick,
      state.selectedId === 'financeiro' || state.hoverId === 'financeiro',
      Boolean(state.alerts.financeiro),
      'financeiro'
    );

    // 3. Rafael — Marketing
    const stMkt = STATIONS.find(s => s.id === 'marketing');
    drawPerson(ctx, stMkt.cx, stMkt.cy - 4, {
      skin: '#e0ac69',
      hair: '#1f2937',
      shirt: '#9a3412',
      shirtLight: '#f97316'
    }, state.tick + 5, {
      selected: state.selectedId === 'marketing' || state.hoverId === 'marketing',
      thinking: state.thinkingId === 'marketing' || state.thinkingId === 'all'
    });
    drawDesk(
      ctx,
      stMkt.cx,
      stMkt.cy,
      '#f97316',
      state.tick,
      state.selectedId === 'marketing' || state.hoverId === 'marketing',
      Boolean(state.alerts.marketing),
      'marketing'
    );

    // 4. Bruno — Operação & Escala
    const stOp = STATIONS.find(s => s.id === 'operacao');
    drawPerson(ctx, stOp.cx, stOp.cy - 4, {
      skin: '#d99b66',
      hair: '#0f172a',
      beard: true,
      headset: true,
      shirt: '#1e3a8a',
      shirtLight: '#3b82f6'
    }, state.tick + 11, {
      selected: state.selectedId === 'operacao' || state.hoverId === 'operacao',
      thinking: state.thinkingId === 'operacao' || state.thinkingId === 'all'
    });
    drawDesk(
      ctx,
      stOp.cx,
      stOp.cy,
      '#3b82f6',
      state.tick,
      state.selectedId === 'operacao' || state.hoverId === 'operacao',
      Boolean(state.alerts.operacao),
      'operacao'
    );
  }

  function hitTestStation(canvas, clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const x = ((clientX - rect.left) / rect.width) * W;
    const y = ((clientY - rect.top) / rect.height) * H;
    for (const s of STATIONS) {
      if (x >= s.hit.x && x <= s.hit.x + s.hit.w && y >= s.hit.y && y <= s.hit.y + s.hit.h) {
        return s.id;
      }
    }
    return null;
  }

  function renderAvatar(canvas, id) {
    if (!canvas || !canvas.getContext) return;
    canvas.width = 24;
    canvas.height = 24;
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, 24, 24);

    if (id === 'geral') {
      px(ctx, 2, 2, 20, 20, '#1e1b14');
      drawFlame(ctx, 9, 4, 0);
      px(ctx, 5, 14, 4, 6, '#10b981');
      px(ctx, 10, 12, 4, 8, '#fbbf24');
      px(ctx, 15, 15, 4, 5, '#3b82f6');
      return;
    }

    const cfgMap = {
      financeiro: { bg: '#064e3b', skin: '#f1c27d', hair: '#451a03', shirt: '#10b981', glasses: true, bun: true },
      marketing: { bg: '#431407', skin: '#e0ac69', hair: '#1f2937', shirt: '#f97316' },
      operacao: { bg: '#172554', skin: '#d99b66', hair: '#0f172a', shirt: '#3b82f6', beard: true, headset: true }
    };
    const cfg = cfgMap[id] || cfgMap.financeiro;
    px(ctx, 0, 0, 24, 24, cfg.bg);
    px(ctx, 5, 17, 14, 7, cfg.shirt);
    px(ctx, 7, 7, 10, 10, cfg.skin);
    px(ctx, 6, 4, 12, 4, cfg.hair);
    if (cfg.bun) px(ctx, 9, 2, 6, 2, cfg.hair);
    if (cfg.beard) px(ctx, 8, 14, 8, 3, cfg.hair);
    if (cfg.headset) {
      px(ctx, 5, 8, 2, 5, '#93c5fd');
      px(ctx, 17, 8, 2, 5, '#93c5fd');
    }
    px(ctx, 9, 10, 2, 2, '#111827');
    px(ctx, 13, 10, 2, 2, '#111827');
    if (cfg.glasses) {
      px(ctx, 8, 9, 3, 3, 'rgba(147,197,253,0.45)');
      px(ctx, 13, 9, 3, 3, 'rgba(147,197,253,0.45)');
    }
  }

  function createOffice(canvas, opts = {}) {
    if (!canvas) return null;
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');

    const officeState = {
      selectedId: opts.initialSelected || 'geral',
      hoverId: null,
      thinkingId: null,
      alerts: {},
      metricas: null,
      healthScore: null,
      tick: 0,
      rafId: null,
      lastFrameMs: 0
    };

    const redraw = () => renderOfficeFrame(ctx, officeState);

    function loop(now) {
      if (!document.hidden && (now - officeState.lastFrameMs) >= 85) {
        officeState.lastFrameMs = now;
        officeState.tick += 1;
        redraw();
      }
      officeState.rafId = requestAnimationFrame(loop);
    }

    canvas.addEventListener('mousemove', (e) => {
      const hit = hitTestStation(canvas, e.clientX, e.clientY);
      canvas.style.cursor = hit ? 'pointer' : 'default';
      if (hit !== officeState.hoverId) {
        officeState.hoverId = hit;
        redraw();
      }
    });

    canvas.addEventListener('mouseleave', () => {
      if (officeState.hoverId) {
        officeState.hoverId = null;
        canvas.style.cursor = 'default';
        redraw();
      }
    });

    canvas.addEventListener('click', (e) => {
      const hit = hitTestStation(canvas, e.clientX, e.clientY);
      if (hit) {
        officeState.selectedId = hit;
        redraw();
        if (typeof opts.onSelect === 'function') {
          opts.onSelect(hit);
        }
      }
    });

    redraw();
    officeState.rafId = requestAnimationFrame(loop);

    return {
      setSelected(id) {
        officeState.selectedId = id;
        redraw();
      },
      setThinking(idOrNull) {
        officeState.thinkingId = idOrNull;
        redraw();
      },
      setAlerts(alertsObj) {
        officeState.alerts = alertsObj || {};
        redraw();
      },
      setMetricas(metricas, healthScore) {
        officeState.metricas = metricas;
        officeState.healthScore = healthScore;
        redraw();
      },
      getStationMeta(id) {
        return STATIONS.find(s => s.id === id) || STATIONS[1];
      },
      destroy() {
        if (officeState.rafId) cancelAnimationFrame(officeState.rafId);
      }
    };
  }

  window.InsightsPixelOffice = {
    STATIONS,
    createOffice,
    renderAvatar
  };
})();
