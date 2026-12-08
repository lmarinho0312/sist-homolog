const config = require('../config/env');
const { getDb } = require('../database/db');
const { obterTaxaRepasse, obterNomeBairroCanonica, sincronizarTaxasDb } = require('../utils/rateResolver');
const memoryCache = require('../utils/memoryCache');
const { extrairItensEPagamentoPedido } = require('../utils/orderParser');
const { despacharPedidoPlataformaSeguro } = require('../services/platformDispatchService');

// Início do monitoramento permanente de Cartão e Dinheiro (pendências não zeram na virada do turno)
const PRESTACAO_DATA_INICIO = process.env.PRESTACAO_DATA_INICIO || '2026-11-03 02:00:00';

/**
 * Extrai telefone e código localizador / PIN do texto da comanda
 */
function extrairTelefoneELocalizador(textoBruto) {
  if (!textoBruto) return { telefone: null, localizador: null };
  const texto = String(textoBruto);

  let localizador = null;
  const matchLoc = texto.match(/\b(?:Localizador|ID)\s*[:#\-]?\s*([0-9]{4}\s*[0-9]{4}|[0-9]{6,10})/i);
  if (matchLoc) {
    localizador = matchLoc[1].replace(/\s+/g, '').trim();
  }

  let telefone = null;
  // 1. Telefone 0800 (iFood)
  const match0800 = texto.match(/\b(0800[\s\-]?[0-9]{3}[\s\-]?[0-9]{4})\b/);
  if (match0800) {
    telefone = match0800[1].replace(/\D/g, '');
  }

  // 2. Telefone 99Food: "Telefone      (016)23980123"
  if (!telefone) {
    const matchTel99 = texto.match(/Telefone\s*[:\-]?\s*(\(?[0-9]{2,3}\)?\s*[0-9]{4,5}[-\s]?[0-9]{4})/i);
    if (matchTel99) {
      telefone = matchTel99[1].replace(/\D/g, '');
    }
  }

  // 3. Telefone convencional / WhatsApp / Cardápio Web
  if (!telefone) {
    const matchTelGeral = texto.match(/(?:Tel(?:efone)?|Cel(?:ular)?|WhatsApp|Whats|Contato)\s*[:\-]?\s*(\(?[0-9]{2,3}\)?\s*[0-9]{4,5}[-\s]?[0-9]{4})/i);
    if (matchTelGeral) {
      telefone = matchTelGeral[1].replace(/\D/g, '');
    }
  }

  // 4. Fallback celular com DDD
  if (!telefone) {
    const matchCel = texto.match(/\b(?:\+?55\s*)?\(?([1-9]{2})\)?\s*(9[0-9]{4})[-\s]?([0-9]{4})\b/);
    if (matchCel) {
      telefone = `${matchCel[1]}${matchCel[2]}${matchCel[3]}`;
    }
  }

  return { telefone, localizador };
}

const BAIRROS_OFICIAIS = [
  'Quinta da Barra', 'Granja Florestal', 'Parque do Imbuí', 'Parque do Imbui',
  'Cascata dos Amores', 'C. das Amores', 'Cascata do Imbuí', 'Cascata do Imbui',
  'C. do Imbuí', 'Fazenda Ermitage', 'F. Ermitage', 'Parque São Luiz', 'Parque Sao Luiz',
  'Parque São Luís', 'Parque Sao Luis', 'Granja Guarani', 'Jardim Serrano', 'Vale do Paraíso',
  'Vale do Paraiso', 'Quebra Frascos', 'Quinta Lebrão', 'Quinta Lebrao', 'Santa Cecília',
  'Santa Cecilia', 'Três Córregos', 'Tres Corregos', 'Vargem Grande', 'Barra do Imbuí',
  'Barra do Imbui', 'Jardim Cascata', 'Jardim Meudon', 'Campo Grande', 'Corta Vento',
  'Fonte Santa', 'Possegueiros', 'Passegueiros', 'Pimenteiras', 'Vale Feliz',
  'Beira Linha', 'Bom Retiro', 'Fazendinha', 'Rio Lucas', 'Montanhas', 'Paineiras',
  'Panorama', 'Parque Engá', 'Parque Enga', 'Pinheiros', 'São Pedro', 'Sao Pedro',
  'Vila Muqui', 'Albuquerque', 'Artistas', 'Pimentel', 'Talmaturgo', 'Taumaturgo',
  'Fischer', 'Pedreira', 'Rosário', 'Rosario', 'Soberbo', '40 Casas', 'Quarenta Casas',
  'Agriões', 'Agrioes', 'Araras', 'Caleme', 'Comary', 'Comari', 'Coréia', 'Coreia',
  'Meudon', 'Salaco', 'Tijuca', 'Várzea', 'Varzea', 'Ermitage', 'Prata', 'Posse',
  'Barra', 'Alto', 'Golf', 'Golfe'
];

function extrairBairroDeTexto(texto) {
  if (!texto || typeof texto !== 'string') return null;
  for (const b of BAIRROS_OFICIAIS) {
    const escaped = b.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const rx = new RegExp(`(?:^|[\\s,.-])${escaped}(?=[\\s,.-]|$)`, 'i');
    if (rx.test(texto)) {
      return b;
    }
  }
  return null;
}

/**
 * Extrai a data impressa na comanda (DD/MM/AAAA ou DD de Mês)
 * Retorna no formato YYYY-MM-DD
 */
function extrairDataComanda(textoBruto) {
  if (!textoBruto || typeof textoBruto !== 'string') return null;

  // 1. Data explícita associada a rótulos do pedido (Data, Horário, Aceite, Emissão, Previsão, Pedido em:)
  const regexRotuloData = /(?:Data|Hor[aá]rio|Aceite|Emiss[aã]o|Previs[aã]o|Pedido)\s*(?:do\s*pedido|de\s*aceite)?\s*[:\-]?\s*([0-3]?[0-9])[\/\-](0[1-9]|1[0-2])[\/\-](20[2-9][0-9])/i;
  const matchRotulo = textoBruto.match(regexRotuloData);
  if (matchRotulo) {
    const dia = matchRotulo[1].padStart(2, '0');
    return `${matchRotulo[3]}-${matchRotulo[2]}-${dia}`;
  }

  // 2. DD de Mês (ex: "13 de set", "Horário de aceite do pedido: 13 de set 18:38")
  const meses = {
    'jan': '01', 'fev': '02', 'mar': '03', 'abr': '04', 'mai': '05', 'jun': '06',
    'jul': '07', 'ago': '08', 'set': '09', 'out': '10', 'nov': '11', 'dez': '12'
  };
  const matchMesExtenso = textoBruto.match(/(?:Data|Hor[aá]rio|Aceite|Previs[aã]o|Entrega)?.*?([0-3]?[0-9])\s+de\s+(jan|fev|mar|abr|mai|jun|jul|ago|set|out|nov|dez)\b/i);
  if (matchMesExtenso) {
    const dia = matchMesExtenso[1].padStart(2, '0');
    const mes = meses[matchMesExtenso[2].toLowerCase()];
    const anoAtual = new Date().getFullYear();
    return `${anoAtual}-${mes}-${dia}`;
  }

  // 3. DD/MM/YYYY geral (apenas se for do ano atual em diante, evitando datas antigas de CNPJ/cupom)
  const matchSlash = textoBruto.match(/\b([0-3][0-9])\/(0[1-9]|1[0-2])\/(20[2-9][0-9])\b/);
  if (matchSlash) {
    const anoAtual = new Date().getFullYear();
    const anoEncontrado = Number(matchSlash[3]);
    if (anoEncontrado >= anoAtual) {
      return `${matchSlash[3]}-${matchSlash[2]}-${matchSlash[1]}`;
    }
  }

  return null;
}

/**
 * Detecta se uma comanda é destinada para RETIRADA / CONSUMO NO LOCAL (não deve ir para entrega).
 */
function isComandaRetirada(textoBruto, endereco = '', taxaEntrega = 0) {
  // REGRA DE OURO 1: Se tem taxa de entrega > 0, NUNCA é retirada! É entrega com motoboy!
  const taxaNum = Number(taxaEntrega || 0);
  if (taxaNum > 0) {
    return false;
  }

  const endLimpo = String(endereco || '').trim().toLowerCase();

  // REGRA DE OURO 2: Se o endereço contém rua/av/travessa com número, é entrega!
  const temEnderecoRuaComNumero = /\b(?:rua|r\.|av\.|avenida|travessa|trav\.|alameda|estrada|estr\.|pra[çc]a)\b/i.test(endLimpo) && /\d+/.test(endLimpo);
  if (temEnderecoRuaComNumero && !endLimpo.includes('retirada') && !endLimpo.includes('retirar no local')) {
    return false;
  }

  // REGRA DE OURO 3: Se o texto explicitamente indica entrega pela loja/plataforma
  if (textoBruto && typeof textoBruto === 'string') {
    const textoUpper = textoBruto.toUpperCase();
    if (textoUpper.includes('ENTREGA FEITA PELA LOJA') || 
        textoUpper.includes('PREVISAO DE ENTREGA') ||
        textoUpper.includes('PREVISÃO DE ENTREGA') ||
        textoUpper.includes('PREVISÄO DE ENTREGA') ||
        textoUpper.includes('ENTREGA PARCEIRA') ||
        textoUpper.includes('IFOOD ENTREGA') ||
        textoUpper.includes('99 FOOD DELIVERY') ||
        textoUpper.includes('TAXA DE ENTREGA') ||
        textoUpper.includes('TX ENTREGA') ||
        textoUpper.includes('FRETE:')) {
      return false;
    }
  }

  // Se o endereço explicitamente diz retirada
  if (endLimpo && (endLimpo.includes('retirada') || endLimpo.includes('retirar no local') || endLimpo.includes('buscar no local'))) {
    return true;
  }

  if (!textoBruto || typeof textoBruto !== 'string') return false;
  const textoNorm = String(textoBruto)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();

  // Expressões inequívocas de retirada / consumo no salão
  const padroes = [
    /\bRETIRAR\s+NO\s+LOCAL\b/,
    /\bRETIRADA\s+NO\s+LOCAL\b/,
    /\bRETIRAR\s+NA\s+LOJA\b/,
    /\bRETIRADA\s+NA\s+LOJA\b/,
    /\bRETIRADA\s+NO\s+ESTABELECIMENTO\b/,
    /\bRETIRAR\s+NO\s+ESTABELECIMENTO\b/,
    /\bRETIRADA\s+PELO\s+CLIENTE\b/,
    /\bRETIRAR\s+PELO\s+CLIENTE\b/,
    /\bBUSCAR\s+NO\s+LOCAL\b/,
    /\bBUSCAR\s+NA\s+LOJA\b/,
    /\bIFOOD\s+RETIRADA\b/,
    /\b99\s*(?:FOOD\s*)?RETIRADA\b/,
    /\bCARDAPIO\s*(?:WEB\s*)?RETIRADA\b/,
    /\bCONSUMO\s+NO\s+LOCAL\b/,
    /\bCONSUMO\s+LOCAL\b/,
    /\bMESA\s*:\s*\d+\b/
  ];

  if (padroes.some(rx => rx.test(textoNorm))) {
    return true;
  }

  // Seção/tipo de entrega explícito como "Tipo: Retirada" ou "Forma: Retirar"
  if (/\b(?:TIPO|MODO|FORMA)\s*(?:DE\s+ENTREGA)?\s*:\s*(?:RETIRADA|RETIRAR|BALCAO)\b/.test(textoNorm)) {
    return true;
  }

  // Linhas isoladas contendo APENAS "RETIRADA NO LOCAL" ou "RETIRADA"
  const linhas = textoNorm.split(/[\r\n]+/).map(l => l.trim());
  for (const linha of linhas) {
    if (/^(?:[-*=_#\s]*)(?:RETIRADA\s+NO\s+LOCAL|RETIRAR\s+NO\s+LOCAL|RETIRADA)(?:[-*=_#\s]*)$/.test(linha)) {
      if (!temEnderecoRuaComNumero) {
        return true;
      }
    }
  }

  return false;
}

/**
 * Webhook para recebimento de comandas capturadas pelo Agente Spooler Balcão (Epson TM-T20)
 * POST /api/pedidos/webhook-spool
 * Header: Authorization: Bearer <BALCAO_API_SECRET>
 * Body: { origem, pedidoId, cliente, endereco, bairro, taxaEntrega, telefone, localizador, textoBruto, isRetirada, dataComanda }
 */
async function webhookSpool(req, res) {
  try {
    // 1. Autenticação via Bearer Token
    const authHeader = req.headers['authorization'] || req.headers['Authorization'] || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.substring(7).trim() : '';

    const validTokens = [
      config.BALCAO_API_SECRET,
      'balcao_secret_token_aoponto_2026',
      'balcao_secret_token_homologacao_2026'
    ].filter(Boolean);

    if (!token || !validTokens.includes(token)) {
      return res.json(401, {
        success: false,
        message: 'Unauthorized: Token de autorização do balcão inválido ou ausente.'
      });
    }

    const { origem, pedidoId, cliente, endereco, bairro, taxaEntrega, telefone, localizador, textoBruto, dataComanda: dataInformada, isRetirada: retiradaInformada } = req.body || {};

    if (!origem || !pedidoId) {
      return res.json(400, {
        success: false,
        message: 'Campos "origem" e "pedidoId" são obrigatórios.'
      });
    }

    let cleanOrigem = String(origem).trim().toUpperCase();
    const cleanPedidoId = String(pedidoId).trim();
    let cleanCliente = cliente ? String(cliente).trim() : null;
    let cleanEndereco = endereco ? String(endereco).trim() : null;
    let cleanBairro = bairro ? String(bairro).trim() : null;
    let cleanTelefone = telefone ? String(telefone).trim() : null;
    let cleanLocalizador = localizador ? String(localizador).trim() : null;
    const cleanTextoBruto = textoBruto ? String(textoBruto).trim() : null;
    const taxa = !isNaN(Number(taxaEntrega)) ? Number(taxaEntrega) : 0.0;

    // Corte imediato: 99Food é processado exclusivamente via API/Webhook oficial
    if (cleanOrigem === '99FOOD' || cleanOrigem.includes('99')) {
      console.log(`ℹ️ [SPOOLER DESCARTADO] Pedido 99FOOD #${cleanPedidoId} descartado no webhook do spooler. Motivo: integração via API/Webhook oficial ativa.`);
      return res.json(202, {
        success: false,
        descartado: true,
        motivo: 'origem_oficial_plataforma',
        message: 'Pedidos 99Food são processados exclusivamente via API/Webhook oficial. Descartado da fila do spooler térmico.'
      });
    }

    // Autocorreção e Detecção Robusta de 99Food para todas as 3 lojas (Brasileira, Burgers e Carnes)
    if (cleanTextoBruto) {
      const tbUpper = cleanTextoBruto.toUpperCase();
      const is99Food = 
        /\b99\s*(?:FOOD|ENTREGA|DELIVERY|STORE|APP)\b/i.test(cleanTextoBruto) ||
        tbUpper.includes('ENTREGA FEITA PELA LOJA') ||
        tbUpper.includes('PREVISAO DE ENTREGA') ||
        tbUpper.includes('PREVISÃO DE ENTREGA') ||
        tbUpper.includes('PREVISÄO DE ENTREGA') ||
        tbUpper.includes('CANCELAR APENAS O QUE ESTÁ EM FALTA') ||
        tbUpper.includes('CANCELAR APENAS O QUE ESTA EM FALTA') ||
        tbUpper.includes('O CLIENTE PRECISA DE TALHERES') ||
        tbUpper.includes('PAGAMENTO VIA 99FOOD') ||
        tbUpper.includes('AO PONTO BURGERS') ||
        tbUpper.includes('AO PONTO COMIDAS BRASILEIRAS') ||
        (tbUpper.includes('AO PONTO CARNES') && !tbUpper.includes('IFOOD')) ||
        /\bTELEFONE\s*(?:\(0?16\)|\(16\)|016)\b/i.test(cleanTextoBruto) ||
        /\bLOCALIZADOR\s*:\s*[0-9]{6,10}\b/i.test(cleanTextoBruto);

      if (is99Food && cleanOrigem !== 'IFOOD') {
        cleanOrigem = '99FOOD';
      }

      // Corte 99Food e iFood (APIs oficiais ativas)
      if (cleanOrigem === '99FOOD') {
        console.log(`ℹ️ [webhookSpool] Pedido 99Food #${cleanPedidoId} descartado do puller (integrado via API/Webhook oficial).`);
        return res.json(200, {
          success: true,
          descartado: true,
          motivo: '99food_integrado_via_api',
          message: 'Pedidos 99Food são processados exclusivamente via API/Webhook oficial. Descartado do puller de impressão.'
        });
      }

      if (cleanOrigem === 'IFOOD' || tbUpper.includes('IFOOD') || tbUpper.includes('I FOOD')) {
        console.log(`ℹ️ [webhookSpool] Pedido iFood #${cleanPedidoId} descartado do puller (integrado 100% via API/Webhook oficial).`);
        return res.json(200, {
          success: true,
          descartado: true,
          motivo: 'ifood_integrado_via_api',
          message: 'Pedidos iFood são processados exclusivamente via API/Webhook oficial. Descartado do puller de impressão.'
        });
      }

      // Se cliente não veio, extrai da linha após o número do pedido (#ID)
      if (!cleanCliente || cleanCliente === 'Cliente') {
        const linhas = cleanTextoBruto.split(/[\r\n]+/).map(l => l.trim()).filter(Boolean);
        for (let i = 0; i < linhas.length; i++) {
          if (linhas[i].includes(`#${cleanPedidoId}`) || linhas[i].match(new RegExp(`#\\s*${cleanPedidoId}\\b`))) {
            for (let j = i + 1; j < Math.min(i + 5, linhas.length); j++) {
              const cand = linhas[j].trim();
              if (cand.length >= 2 && !cand.startsWith('-') && !cand.startsWith('=') && !cand.startsWith('#') && !cand.match(/^(?:Entrega|Previs|Telefone|Localizador|Endere|Obs|O cliente|Subtotal|Total)/i)) {
                cleanCliente = cand;
                break;
              }
            }
            break;
          }
        }
      }

      // Se endereço não veio ou veio truncado, extrai bloco multilinha
      if (!cleanEndereco || cleanEndereco.length < 5) {
        const matchBloco = cleanTextoBruto.match(/Endere[çc]o:\s*([\s\S]*?)(?=\n\s*[-=*_]{4,}|\n\s*Observa|\n\s*Telefone|\n\s*O cliente|\n\s*Cancelar|\n\s*ITENS|\n\s*$)/i);
        if (matchBloco) {
          let linhasEnd = matchBloco[1].split(/[\r\n]+/).map(l => l.trim()).filter(Boolean);
          cleanEndereco = linhasEnd.join(' ').replace(/\s+/g, ' ').trim();
        }
      }
    }

    // Se bairro não veio ou precisa ser complementado, busca na lista de bairros oficiais de Teresópolis
    const bCanonico = obterNomeBairroCanonica(cleanBairro, cleanEndereco, cleanTextoBruto);
    if (bCanonico) {
      cleanBairro = bCanonico;
    } else if (!cleanBairro || cleanBairro.length < 2) {
      const bExtraido = extrairBairroDeTexto(cleanEndereco || cleanTextoBruto);
      if (bExtraido) {
        cleanBairro = bExtraido;
      }
    }

    // Se telefone ou localizador não vieram explicitamente no payload, tenta extrair do texto da comanda
    if ((!cleanTelefone || !cleanLocalizador) && cleanTextoBruto) {
      const extraidos = extrairTelefoneELocalizador(cleanTextoBruto);
      if (!cleanTelefone && extraidos.telefone) {
        cleanTelefone = extraidos.telefone;
      }
      if (!cleanLocalizador && extraidos.localizador) {
        cleanLocalizador = extraidos.localizador;
      }
    }

    // 2. Proteção contra pedidos de RETIRADA / BALCÃO (não devem ir para motoboys)
    let ehRetirada = false;
    if (cleanTextoBruto) {
      ehRetirada = isComandaRetirada(cleanTextoBruto, cleanEndereco, taxa);
    } else {
      ehRetirada = Boolean(retiradaInformada);
    }

    // Regra de Ouro Absoluta: 99Food delivery / entrega pela loja NUNCA é retirada
    if (cleanOrigem === '99FOOD' && cleanTextoBruto) {
      const tbUpper = cleanTextoBruto.toUpperCase();
      if (tbUpper.includes('ENTREGA FEITA PELA LOJA') || tbUpper.includes('PREVISAO') || tbUpper.includes('PREVISÃO') || tbUpper.includes('PREVISÄO')) {
        ehRetirada = false;
      }
    }
    if (ehRetirada) {
      console.log(`ℹ️ Pedido ${cleanOrigem} #${cleanPedidoId} identificado como RETIRADA. Descartado da fila de entregas.`);
      return res.json(202, {
        success: false,
        descartado: true,
        motivo: 'retirada_local',
        message: `Pedido ${cleanOrigem} #${cleanPedidoId} é para RETIRADA NO LOCAL. Não adicionado à fila de motoboys.`
      });
    }

    // 3. Proteção contra Comandas Históricas / Spool Antigo de Dias Anteriores
    const hojeStr = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
    const comandaDate = dataInformada || (cleanTextoBruto ? extrairDataComanda(cleanTextoBruto) : null);
    if (comandaDate && comandaDate < hojeStr) {
      console.log(`⏳ Comanda de data anterior descartada: ${cleanOrigem} #${cleanPedidoId} (${comandaDate} anterior a ${hojeStr}).`);
      return res.json(202, {
        success: false,
        descartado: true,
        motivo: 'comanda_data_anterior',
        message: `Comanda de data anterior (${comandaDate}) descartada. Apenas pedidos de hoje (${hojeStr}) são aceitos.`
      });
    }

    const db = getDb();
    await expirarPedidosPendentesDiasAnteriores(db);

    // 4. Regra Estrita: Pedidos iFood são processados ÚNICA E EXCLUSIVAMENTE pela API Oficial do iFood (nunca via Spooler)
    if (cleanOrigem === 'IFOOD' || cleanOrigem.includes('IFOOD')) {
      console.log(`ℹ️ [Spooler Ignorado] Pedido iFood #${cleanPedidoId} ignorado no Spooler (processado exclusivamente via API Oficial iFood).`);
      return res.json(200, {
        success: true,
        ignorado: true,
        motivo: 'ifood_somente_api',
        message: 'Pedidos do iFood são processados única e exclusivamente via API oficial.'
      });
    }

    // 4. Mecanismo Anti-Duplicação Estrito (origem + pedido_id_origem nas últimas 36 horas)
    // Permite que plataformas reutilizem numerações após o ciclo operacional, sem bloquear pedidos do mesmo turno
    const pedidoExistente = await db.queryOne(
      `SELECT id, numero_pedido, status, origem, pedido_id_origem, criado_em 
       FROM pedidos 
       /* anti-duplicacao no turno */
       WHERE origem = ?
         AND (pedido_id_origem = ? OR numero_pedido = ?) AND criado_em >= ?`,
      [cleanOrigem, cleanPedidoId, cleanPedidoId, obterLimitesTurnoOperacional().inicioTurnoHoje]
    );

    if (pedidoExistente) {
      return res.json(200, {
        success: true,
        duplicado: true,
        message: `Pedido ${cleanOrigem} #${cleanPedidoId} já registrado anteriormente.`,
        pedido: pedidoExistente
      });
    }

    // 5. Inserção do pedido com status 'disponivel' (aguardando motoboy retirar)
    let taxaFinal = !isNaN(Number(taxaEntrega)) && Number(taxaEntrega) > 0 ? Number(taxaEntrega) : 0.0;
    if (taxaFinal === 0) {
      taxaFinal = obterTaxaRepasse(cleanBairro, cleanEndereco, cleanTextoBruto, 'VELOZ');
    }

    const result = await db.execute(
      `INSERT INTO pedidos 
       (numero_pedido, motoboy_id, status, origem, pedido_id_origem, cliente, endereco, bairro, taxa_entrega, telefone_cliente, localizador, texto_bruto, data_inicio, data_fim, criado_em)
       VALUES (?, NULL, 'disponivel', ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, DATETIME('now', '-3 hours'))`,
      [cleanPedidoId, cleanOrigem, cleanPedidoId, cleanCliente, cleanEndereco, cleanBairro, taxaFinal, cleanTelefone, cleanLocalizador, cleanTextoBruto]
    );

    const novoPedidoId = Number(result.lastInsertRowid);
    const novoPedido = await db.queryOne(`SELECT * FROM pedidos WHERE id = ?`, [novoPedidoId]);

    memoryCache.clear();

    return res.json(201, {
      success: true,
      duplicado: false,
      message: `Pedido ${cleanOrigem} #${cleanPedidoId} registrado com sucesso! Aguardando retirada.`,
      pedido: novoPedido
    });
  } catch (error) {
    console.error('❌ Erro no webhookSpool:', error);
    return res.json(500, { success: false, message: 'Erro interno ao processar webhook do spooler.', error: error.message });
  }
}

let ultimaDataExpiracao = null;

/**
 * Auto-finaliza como 'entregue' os pedidos em rota que não foram finalizados manualmente
 * pelo motoboy após as 02:00 da manhã correspondente ao turno de cada dia.
 * Nunca finaliza pedidos durante o turno ativo (entre 00:00 e 01:59).
 */
/**
 * Calcula os limites de timestamp do turno operacional atual (corte às 02:00 da manhã no horário de Brasília).
 * Permite consultas SQL 100% indexadas (criado_em >= ?), evitando Full Table Scan e economizando reads no Turso.
 */
function obterLimitesTurnoOperacional() {
  const agoraBrasiliaMs = Date.now() - (3 * 3600000);
  const turnoAtualMs = agoraBrasiliaMs - (2 * 3600000);
  const turnoOntemMs = turnoAtualMs - 86400000;

  const hojeDataStr = new Date(turnoAtualMs).toISOString().slice(0, 10);
  const ontemDataStr = new Date(turnoOntemMs).toISOString().slice(0, 10);

  // Início da semana (domingo às 02:00)
  const dSemana = new Date(turnoAtualMs);
  dSemana.setUTCDate(dSemana.getUTCDate() - dSemana.getUTCDay());
  const semanaDataStr = dSemana.toISOString().slice(0, 10);

  // Início do mês (dia 01 às 02:00)
  const mesDataStr = hojeDataStr.slice(0, 8) + '01';

  return {
    hojeDataStr,
    ontemDataStr,
    inicioTurnoHoje: `${hojeDataStr} 02:00:00`,
    inicioTurnoOntem: `${ontemDataStr} 02:00:00`,
    inicioTurnoSemana: `${semanaDataStr} 02:00:00`,
    inicioTurnoMes: `${mesDataStr} 02:00:00`
  };
}

/**
 * Auto-finaliza como 'entregue' os pedidos em rota que não foram finalizados manualmente
 * pelo motoboy após as 02:00 da manhã correspondente ao turno de cada dia.
 * Usa índice (status, criado_em) para não consumir reads desnecessários no Turso.
 */
async function autoFinalizarPedidosEmRotaFimDoDia(db) {
  try {
    const { inicioTurnoHoje } = obterLimitesTurnoOperacional();
    const result = await db.execute(`
      UPDATE pedidos 
      SET status = 'entregue',
          data_fim = COALESCE(data_fim, DATETIME('now', '-3 hours'))
      WHERE status = 'em_rota'
        AND motoboy_id IS NOT NULL
        AND criado_em < ?
    `, [inicioTurnoHoje]);

    if (result && result.changes > 0) {
      console.log(`✅ [AUTO-FINALIZAR 02:00] ${result.changes} pedido(s) em rota de turnos anteriores finalizados automaticamente como entregues.`);
      memoryCache.clear();
    }
    return result?.changes || 0;
  } catch (err) {
    console.error('⚠️ Erro ao auto-finalizar pedidos de turnos anteriores:', err.message);
    return 0;
  }
}

/**
 * Expira automaticamente pedidos que ficaram pendentes sem retirada de turnos anteriores
 * apenas após a virada do turno às 02:00 da manhã (horário de Brasília).
 * Roda apenas 1 vez por virada de turno para não queimar Row Reads no Turso.
 */
async function expirarPedidosPendentesDiasAnteriores(db, forcar = false) {
  const { hojeDataStr, inicioTurnoHoje } = obterLimitesTurnoOperacional();

  if (!forcar && ultimaDataExpiracao === hojeDataStr) {
    return 0; // Já executou para este turno! Zero leituras/escritas gastas.
  }
  try {
    // 1. Auto-finaliza pedidos em rota não finalizados de turnos anteriores (após as 02:00)
    await autoFinalizarPedidosEmRotaFimDoDia(db);

    // 2. Expirar apenas pedidos que não foram retirados por ninguém de turnos anteriores (usando índice criado_em < ?)
    const resExpirados = await db.execute(`
      UPDATE pedidos 
      SET status = 'expirado',
          data_fim = COALESCE(data_fim, DATETIME('now', '-3 hours'))
      WHERE status IN ('disponivel', 'aguardando_retirada', 'pronto', 'em_preparo', 'confirmado')
        AND motoboy_id IS NULL
        AND criado_em < ?
    `, [inicioTurnoHoje]);

    ultimaDataExpiracao = hojeDataStr;
    const totalAlterados = resExpirados?.changes || 0;
    if (totalAlterados > 0) {
      console.log(`🧹 [VIRADA DE DATA] ${totalAlterados} pedido(s) sem retirada de turnos anteriores expirados.`);
      memoryCache.clear();
    }
    return totalAlterados;
  } catch (err) {
    console.error('⚠️ Erro ao processar virada de data de pedidos:', err.message);
    return 0;
  }
}

/**
 * Define ou altera o grupo de entrega responsável pelo pedido (VELOZ ou SPEED)
 * POST /api/pedidos/definir-grupo
 */
async function definirGrupoPedido(req, res) {
  try {
    const { pedido_id, grupo } = req.body || {};

    if (!pedido_id) {
      return res.json(400, { success: false, message: 'pedido_id é obrigatório.' });
    }

    const cleanGrupo = grupo ? String(grupo).trim().toUpperCase() : null;
    if (cleanGrupo && cleanGrupo !== 'VELOZ' && cleanGrupo !== 'SPEED') {
      return res.json(400, { success: false, message: "Grupo inválido. Use 'VELOZ' ou 'SPEED'." });
    }

    const db = getDb();
    const pedidoIdNum = Number(pedido_id);

    const pedidoAtual = await db.queryOne(`SELECT * FROM pedidos WHERE id = ?`, [pedidoIdNum]);
    if (!pedidoAtual) {
      return res.json(404, { success: false, message: 'Pedido não encontrado.' });
    }

    let novaTaxa = pedidoAtual.taxa_entrega;
    if (cleanGrupo) {
      novaTaxa = obterTaxaRepasse(pedidoAtual.bairro, pedidoAtual.endereco, pedidoAtual.texto_bruto, cleanGrupo);
    }

    await db.execute(
      `UPDATE pedidos SET grupo = ?, taxa_entrega = ? WHERE id = ?`,
      [cleanGrupo, novaTaxa, pedidoIdNum]
    );

    memoryCache.clear();

    const pedidoAtualizado = await db.queryOne(
      `SELECT * FROM pedidos WHERE id = ?`,
      [pedidoIdNum]
    );

    return res.json(200, {
      success: true,
      message: cleanGrupo 
        ? `Pedido #${pedidoAtualizado.numero_pedido} direcionado com sucesso para o grupo ${cleanGrupo}!`
        : `Grupo do pedido #${pedidoAtualizado.numero_pedido} redefinido para pendente.`,
      pedido: pedidoAtualizado
    });
  } catch (error) {
    console.error('❌ Erro ao definir grupo do pedido:', error);
    return res.json(500, { success: false, message: 'Erro ao definir grupo do pedido.', error: error.message });
  }
}

/**
 * Lista todos os pedidos disponíveis no balcão aguardando retirada por um motoboy
 * GET /api/pedidos/disponiveis (Apenas pedidos de HOJE, com cache curto de 3s para economia no Turso)
 */
async function listarPedidosDisponiveis(req, res) {
  try {
    const cacheKey = 'pedidos_disponiveis_global';
    const cached = memoryCache.get(cacheKey);
    if (cached) {
      return res.json(200, cached);
    }

    const db = getDb();
    await expirarPedidosPendentesDiasAnteriores(db);

    // Busca pedidos disponíveis do turno atual (100% indexado por criado_em >= ?)
    const { inicioTurnoHoje } = obterLimitesTurnoOperacional();
    const pedidos = await db.query(`
      SELECT p.id, p.numero_pedido, p.status, p.origem, p.grupo, p.pedido_id_origem, p.cliente, p.endereco, p.bairro, p.taxa_entrega, p.telefone_cliente, p.localizador, p.texto_bruto, p.criado_em,
             ROUND((julianday(DATETIME('now', '-3 hours')) - julianday(COALESCE(p.criado_em, DATETIME('now', '-3 hours')))) * 1440) as minutos_aguardando
      FROM pedidos p
      WHERE p.criado_em >= ?
        AND (p.status IN ('disponivel', 'aguardando_retirada', 'pronto', 'em_preparo', 'confirmado') OR p.status IS NULL)
        AND (p.motoboy_id IS NULL OR p.status != 'em_rota')
        AND p.status NOT IN ('entregue', 'expirado', 'cancelado')
      ORDER BY p.id DESC
    `, [inicioTurnoHoje]);

    const resultado = {
      success: true,
      total: pedidos.length,
      pedidos: pedidos.map(p => {
        const bairroNome = obterNomeBairroCanonica(p.bairro, p.endereco, p.texto_bruto) || p.bairro;
        let telCentral = p.telefone_cliente;
        let locPin = p.localizador;

        if (p.origem === '99FOOD' && p.texto_bruto) {
          try {
            const rawObj = JSON.parse(p.texto_bruto);
            const addr = rawObj.data?.order_info?.receive_address || rawObj.data?.receive_address || {};
            if (addr.virtual_phone_number) telCentral = addr.virtual_phone_number;
            if (addr.locator) locPin = addr.locator;
          } catch (e) {}
        } else if (p.origem === 'IFOOD' && !telCentral) {
          telCentral = '08007053040';
        }

        const { telefone_cliente, ...pBalcao } = p;
        return {
          ...pBalcao,
          bairro: bairroNome,
          grupo: p.grupo || null,
          taxa_repasse: null, // Taxa estritamente oculta no balcão até a retirada pelo motoboy
          taxa_entrega: null,
          telefone_central: telCentral || null,
          localizador: locPin || p.localizador || null,
          minutos_aguardando: Math.max(0, Math.round(Number(p.minutos_aguardando || 0)))
        };
      })
    };

    memoryCache.set(cacheKey, resultado, 8000);
    return res.json(200, resultado);
  } catch (error) {
    console.error('❌ Erro ao listar pedidos disponíveis:', error);
    return res.json(500, { success: false, message: 'Erro interno ao consultar pedidos disponíveis.', error: error.message });
  }
}

/**
 * Ação do Motoboy no Balcão: "Assumir / Retirar Pedido"
 * POST /api/pedidos/retirar
 * Body: { pedido_id, motoboy_id }
 */
async function assumirPedido(req, res) {
  try {
    const { pedido_id, motoboy_id } = req.body || {};

    if (!pedido_id || !motoboy_id) {
      return res.json(400, { success: false, message: 'Campos pedido_id e motoboy_id são obrigatórios.' });
    }

    const pedidoIdNum = Number(pedido_id);
    const motoboyIdNum = Number(motoboy_id);
    if (req.auth && req.auth.role === 'motoboy' && Number(req.auth.id) !== motoboyIdNum) {
      return res.json(403, { success: false, message: 'Acesso negado: você só pode retirar pedidos na sua própria conta.' });
    }
    const db = getDb();

    // 1. Obter motoboy e seu grupo oficial
    const motoboy = await db.queryOne(`SELECT id, nome, telefone, grupo, latitude, longitude, velocidade FROM motoboys WHERE id = ?`, [motoboyIdNum]);
    if (!motoboy) {
      return res.json(404, { success: false, message: 'Motoboy não encontrado ou não cadastrado.' });
    }

    const grupoMotoboy = (motoboy.grupo && String(motoboy.grupo).toUpperCase() === 'VELOZ') ? 'VELOZ' : 'SPEED';

    // 2. Obter pedido atual
    const pedidoAtual = await db.queryOne(`SELECT id, numero_pedido, cliente, endereco, bairro, taxa_entrega, texto_bruto, grupo, status, motoboy_id FROM pedidos WHERE id = ?`, [pedidoIdNum]);

    if (!pedidoAtual) {
      return res.json(404, { success: false, message: 'Pedido não encontrado.' });
    }

    // 3. Sincronizar tabela de taxas e calcular a taxa oficial de repasse com base no grupo do motoboy que assumiu
    await sincronizarTaxasDb(db);
    const bairroCanonica = obterNomeBairroCanonica(pedidoAtual.bairro, pedidoAtual.endereco, pedidoAtual.texto_bruto) || pedidoAtual.bairro;
    const taxaOficialGrupoMotoboy = obterTaxaRepasse(bairroCanonica, pedidoAtual.endereco, pedidoAtual.texto_bruto, grupoMotoboy);
    const taxaOficialVeloz = obterTaxaRepasse(bairroCanonica, pedidoAtual.endereco, pedidoAtual.texto_bruto, 'VELOZ');
    const taxaOficialSpeed = obterTaxaRepasse(bairroCanonica, pedidoAtual.endereco, pedidoAtual.texto_bruto, 'SPEED');
    const taxaSalva = (pedidoAtual.taxa_entrega !== null && pedidoAtual.taxa_entrega !== undefined) ? Number(pedidoAtual.taxa_entrega) : 0;

    // Se a taxa salva era automática padrão (ou menor que R$ 7 vinda de frete promocional), aplica a taxa oficial do grupo do motoboy.
    // Só mantém taxaSalva se a cozinha tiver definido manualmente um valor customizado diferente da tabela.
    const ehTaxaAutomaticaOuInvalida = (taxaSalva < 7)
      || (Math.abs(taxaSalva - taxaOficialVeloz) < 0.01)
      || (Math.abs(taxaSalva - taxaOficialSpeed) < 0.01);

    const taxaRepasseCalculada = ehTaxaAutomaticaOuInvalida ? taxaOficialGrupoMotoboy : taxaSalva;

    // 4. Atualização atômica para colocar em rota sob responsabilidade do motoboy
    const result = await db.execute(
      `UPDATE pedidos 
       SET motoboy_id = ?, 
           status = 'em_rota', 
           grupo = ?, 
           bairro = ?,
           taxa_entrega = ?, 
           data_inicio = DATETIME('now', '-3 hours'),
           data_fim = NULL
       WHERE id = ? AND (status IN ('disponivel', 'aguardando_retirada', 'pronto', 'em_preparo', 'confirmado') OR status IS NULL) AND (motoboy_id IS NULL OR motoboy_id = ?)`,
      [motoboyIdNum, grupoMotoboy, bairroCanonica, taxaRepasseCalculada, pedidoIdNum, motoboyIdNum]
    );

    if (result.changes === 0) {
      // Verificar se já foi retirado por este mesmo motoboy
      const p = await db.queryOne(`SELECT id, motoboy_id, status FROM pedidos WHERE id = ?`, [pedidoIdNum]);
      if (p && Number(p.motoboy_id) === motoboyIdNum && p.status === 'em_rota') {
        return res.json(200, {
          success: true,
          message: 'Você já retirou este pedido anteriormente.',
          pedido: p
        });
      }

      return res.json(409, {
        success: false,
        message: 'Este pedido já foi retirado por outro motoboy ou não está mais disponível no balcão.'
      });
    }

    // Gravar ponto inicial de GPS se o motoboy já tiver localização conhecida
    if (false && motoboy && motoboy.latitude !== null && motoboy.longitude !== null) {
      await db.execute(
        `INSERT INTO pedido_rotas (pedido_id, motoboy_id, latitude, longitude, velocidade, criado_em) 
         VALUES (?, ?, ?, ?, ?, DATETIME('now', '-3 hours'))`,
        [pedidoIdNum, motoboyIdNum, Number(motoboy.latitude), Number(motoboy.longitude), Number(motoboy.velocidade || 0)]
      );
    }

    memoryCache.clear();

    const pedidoAtualizado = await db.queryOne(`SELECT * FROM pedidos WHERE id = ?`, [pedidoIdNum]);

    // 5. Despacho automático via API nas plataformas (APENAS iFood e 99Food; CardápioWeb e Manual são ignorados).
    // Se a cozinha já tiver despachado o pedido antes na plataforma para proteger o ranqueamento,
    // a chamada trata de forma transparente e nunca trava nem bloqueia a retirada pelo entregador.
    const dispatchInfo = await despacharPedidoPlataformaSeguro(pedidoAtualizado, motoboy);

    return res.json(200, {
      success: true,
      message: `Pedido #${pedidoAtualizado.numero_pedido} retirado com sucesso! Boa rota!`,
      pedido: pedidoAtualizado,
      dispatch_plataforma: dispatchInfo
    });
  } catch (error) {
    console.error('❌ Erro ao assumir pedido:', error);
    return res.json(500, { success: false, message: 'Erro interno ao assumir pedido.', error: error.message });
  }
}

/**
 * Método legado de início manual mantido para retrocompatibilidade
 */
async function iniciarPedido(req, res) {
  try {
    const { numero_pedido, motoboy_id } = req.body || {};

    if (!numero_pedido || !motoboy_id) {
      return res.json(400, { success: false, message: 'Número do pedido e ID do motoboy são obrigatórios.' });
    }

    const numPedido = String(numero_pedido).trim();
    const motoboyIdNum = Number(motoboy_id);
    if (req.auth && req.auth.role === 'motoboy' && Number(req.auth.id) !== motoboyIdNum) {
      return res.json(403, { success: false, message: 'Acesso negado: você só pode iniciar pedidos na sua própria conta.' });
    }
    const db = getDb();

    const pedidoExistente = await db.queryOne(
      `SELECT id, motoboy_id, status FROM pedidos WHERE numero_pedido = ? AND status = 'em_rota'`,
      [numPedido]
    );

    if (pedidoExistente) {
      if (Number(pedidoExistente.motoboy_id) === motoboyIdNum) {
        return res.json(200, {
          success: true,
          message: `O pedido #${numPedido} já está em rota sob sua responsabilidade.`,
          pedido: pedidoExistente
        });
      } else {
        return res.json(400, { success: false, message: `O pedido #${numPedido} já está sendo entregue por outro motoboy.` });
      }
    }

    // Inserir pedido com horário de Brasília (UTC-3)
    const result = await db.execute(
      `INSERT INTO pedidos (numero_pedido, motoboy_id, status, origem, pedido_id_origem, data_inicio) 
       VALUES (?, ?, 'em_rota', 'MANUAL', ?, DATETIME('now', '-3 hours'))`,
      [numPedido, motoboyIdNum, numPedido]
    );

    const novoPedidoId = Number(result.lastInsertRowid);
    const novoPedido = await db.queryOne(`SELECT * FROM pedidos WHERE id = ?`, [novoPedidoId]);

    // Gravar o ponto de início da entrega se o motoboy já tiver localização conhecida
    const motoboy = null && await db.queryOne(
      `SELECT latitude, longitude, velocidade FROM motoboys WHERE id = 0 AND id = ?`,
      [motoboyIdNum]
    );

    if (false && motoboy && motoboy.latitude !== null && motoboy.longitude !== null) {
      await db.execute(
        `INSERT INTO pedido_rotas (pedido_id, motoboy_id, latitude, longitude, velocidade, criado_em) 
         VALUES (?, ?, ?, ?, ?, DATETIME('now', '-3 hours'))`,
        [novoPedidoId, motoboyIdNum, Number(motoboy.latitude), Number(motoboy.longitude), Number(motoboy.velocidade || 0)]
      );
    }

    memoryCache.clear();

    return res.json(201, {
      success: true,
      message: `Pedido #${numPedido} iniciado com sucesso!`,
      pedido: novoPedido
    });
  } catch (error) {
    console.error('❌ Erro ao iniciar pedido:', error);
    return res.json(500, { success: false, message: 'Erro interno ao iniciar pedido.', error: error.message });
  }
}

/**
 * Finalizar Entrega do Pedido
 */
async function finalizarPedido(req, res) {
  try {
    const { pedido_id, numero_pedido, motoboy_id } = req.body || {};

    if ((!pedido_id && !numero_pedido) || !motoboy_id) {
      return res.json(400, { success: false, message: 'ID ou número do pedido e ID do motoboy são obrigatórios.' });
    }

    const db = getDb();
    const motoboyIdNum = Number(motoboy_id);
    if (req.auth && req.auth.role === 'motoboy' && Number(req.auth.id) !== motoboyIdNum) {
      return res.json(403, { success: false, message: 'Acesso negado: você só pode operar entregas atribuídas à sua própria conta.' });
    }
    let targetPedidoId = Number(pedido_id);

    if (!targetPedidoId && numero_pedido) {
      const p = await db.queryOne(
        `SELECT id FROM pedidos WHERE numero_pedido = ? AND motoboy_id = ? AND status = 'em_rota'`,
        [String(numero_pedido).trim(), motoboyIdNum]
      );
      if (p) targetPedidoId = p.id;
    }

    if (!targetPedidoId) {
      return res.json(404, { success: false, message: 'Pedido em rota não encontrado para este motoboy.' });
    }

    // Gravar ponto final de entrega se houver localização do motoboy
    const motoboy = null && await db.queryOne(
      `SELECT latitude, longitude, velocidade FROM motoboys WHERE id = 0 AND id = ?`,
      [motoboyIdNum]
    );

    if (false && motoboy && motoboy.latitude !== null && motoboy.longitude !== null) {
      await db.execute(
        `INSERT INTO pedido_rotas (pedido_id, motoboy_id, latitude, longitude, velocidade, criado_em) 
         VALUES (?, ?, ?, ?, ?, DATETIME('now', '-3 hours'))`,
        [targetPedidoId, motoboyIdNum, Number(motoboy.latitude), Number(motoboy.longitude), Number(motoboy.velocidade || 0)]
      );
    }

    // Atualizar status e data_fim (Horário de Brasília) e sanitizar eventual data_inicio legado em UTC
    const result = await db.execute(
      `UPDATE pedidos
       SET status = 'entregue',
           data_inicio = CASE WHEN data_inicio IS NOT NULL AND data_inicio <= DATETIME('now', '-3 hours') THEN data_inicio ELSE COALESCE(criado_em, DATETIME('now', '-3 hours')) END,
           data_fim = DATETIME('now', '-3 hours')
       WHERE id = ? AND motoboy_id = ? AND status = 'em_rota'`,
      [targetPedidoId, motoboyIdNum]
    );

    if (result.changes === 0) {
      return res.json(404, { success: false, message: 'Pedido em rota não encontrado para este motoboy.' });
    }

    memoryCache.clear();

    return res.json(200, { success: true, message: 'Entrega finalizada com sucesso!' });
  } catch (error) {
    console.error('❌ Erro ao finalizar pedido:', error);
    return res.json(500, { success: false, message: 'Erro interno ao finalizar pedido.', error: error.message });
  }
}

/**
 * Abandonar/Devolver Entrega do Pedido ao Balcão
 * POST /api/pedidos/abandonar
 * Body: { pedido_id, numero_pedido, motoboy_id }
 */
async function abandonarPedido(req, res) {
  try {
    const { pedido_id, numero_pedido, motoboy_id } = req.body || {};

    if ((!pedido_id && !numero_pedido) || !motoboy_id) {
      return res.json(400, { success: false, message: 'ID ou número do pedido e ID do motoboy são obrigatórios.' });
    }

    const db = getDb();
    const motoboyIdNum = Number(motoboy_id);
    if (req.auth && req.auth.role === 'motoboy' && Number(req.auth.id) !== motoboyIdNum) {
      return res.json(403, { success: false, message: 'Acesso negado: você só pode operar entregas atribuídas à sua própria conta.' });
    }
    let targetPedidoId = Number(pedido_id);

    if (!targetPedidoId && numero_pedido) {
      const p = await db.queryOne(
        `SELECT id FROM pedidos WHERE numero_pedido = ? AND motoboy_id = ? AND status = 'em_rota'`,
        [String(numero_pedido).trim(), motoboyIdNum]
      );
      if (p) targetPedidoId = p.id;
    }

    if (!targetPedidoId) {
      return res.json(404, { success: false, message: 'Pedido em rota não encontrado para este motoboy.' });
    }

    // Devolver o pedido para o balcão com status 'disponivel', desvinculando o motoboy
    const result = await db.execute(
      `UPDATE pedidos 
       SET status = 'disponivel', 
           motoboy_id = NULL, 
           data_inicio = NULL,
           data_fim = NULL
       WHERE id = ? AND motoboy_id = ? AND status = 'em_rota'`,
      [targetPedidoId, motoboyIdNum]
    );

    if (result.changes === 0) {
      return res.json(404, { success: false, message: 'Pedido não está mais sob sua responsabilidade ou já foi alterado.' });
    }

    memoryCache.clear();

    const pedidoDevolvido = await db.queryOne(`SELECT id, numero_pedido FROM pedidos WHERE id = ?`, [targetPedidoId]);
    console.log(`↩️ [PEDIDO ABANDONADO] Pedido #${pedidoDevolvido?.numero_pedido || targetPedidoId} devolvido ao balcão pelo entregador #${motoboyIdNum}.`);

    return res.json(200, {
      success: true,
      message: `Pedido #${pedidoDevolvido?.numero_pedido || targetPedidoId} devolvido ao balcão com sucesso!`
    });
  } catch (error) {
    console.error('❌ Erro ao devolver/abandonar pedido:', error);
    return res.json(500, { success: false, message: 'Erro interno ao devolver pedido ao balcão.', error: error.message });
  }
}

/**
 * Listar entregas ativas do motoboy logado
 */
async function listarPedidosMotoboy(req, res) {
  try {
    const motoboy_id = req.query.motoboy_id;

    if (!motoboy_id) {
      return res.json(400, { success: false, message: 'ID do motoboy é obrigatório (query param motoboy_id).' });
    }

    if (req.auth && req.auth.role === 'motoboy' && Number(req.auth.id) !== Number(motoboy_id)) {
      return res.json(403, { success: false, message: 'Acesso negado: você só pode consultar os seus próprios pedidos.' });
    }

    const cacheKey = `pedidos_motoboy_${motoboy_id}`;
    const cached = memoryCache.get(cacheKey);
    if (cached) {
      return res.json(200, cached);
    }

    const db = getDb();
    await expirarPedidosPendentesDiasAnteriores(db);
    const { inicioTurnoHoje } = obterLimitesTurnoOperacional();

    const todosDoTurno = await db.query(
      `SELECT p.id, p.numero_pedido, p.status, p.origem, p.grupo, p.cliente, p.endereco, p.bairro, p.taxa_entrega, p.telefone_cliente, p.localizador, p.texto_bruto, p.data_inicio, p.data_fim, p.criado_em,
              p.prestacao_status, p.prestacao_maquininha, p.prestacao_atualizado_em,
              m.grupo as motoboy_grupo,
              ROUND((julianday(DATETIME('now', '-3 hours')) - julianday(p.data_inicio)) * 1440) as minutos_em_rota
       FROM pedidos p 
       LEFT JOIN motoboys m ON p.motoboy_id = m.id
       WHERE p.motoboy_id = ? AND (
         p.status = 'em_rota'
         OR (p.status = 'entregue' AND p.criado_em >= ?)
         OR (p.status = 'entregue' AND p.criado_em >= ? AND COALESCE(p.prestacao_status, 'pendente') IN ('pendente', 'informado_motoboy'))
       )
       ORDER BY p.data_inicio DESC, p.id DESC`,
      [Number(motoboy_id), inicioTurnoHoje, PRESTACAO_DATA_INICIO]
    );
    const grupoMotoboy = (todosDoTurno[0] && todosDoTurno[0].motoboy_grupo) ? String(todosDoTurno[0].motoboy_grupo).toUpperCase() : 'VELOZ';

    const processados = todosDoTurno.map(p => {
      const repassePadrao = obterTaxaRepasse(p.bairro, p.endereco, p.texto_bruto, grupoMotoboy);
      const taxaSalva = (p.taxa_entrega !== null && p.taxa_entrega !== undefined && !isNaN(Number(p.taxa_entrega))) ? Number(p.taxa_entrega) : null;
      const repasse = (taxaSalva !== null && taxaSalva > 0) ? taxaSalva : repassePadrao;
      const bairroNome = obterNomeBairroCanonica(p.bairro, p.endereco, p.texto_bruto) || p.bairro;
      let telCentral = p.telefone_cliente;
      let locPin = p.localizador;

      if (p.origem === '99FOOD' && p.texto_bruto) {
        try {
          const rawObj = JSON.parse(p.texto_bruto);
          const addr = rawObj.data?.order_info?.receive_address || rawObj.data?.receive_address || {};
          if (addr.virtual_phone_number) telCentral = addr.virtual_phone_number;
          if (addr.locator) locPin = addr.locator;
        } catch (e) {}
      } else if (p.origem === 'IFOOD' && !telCentral) {
        telCentral = '08007053040';
      }

      const parsedOrder = extrairItensEPagamentoPedido(p.origem, p.texto_bruto, p.id);
      const valorPedidoReal = parsedOrder.total_pedido_real !== null
        ? parsedOrder.total_pedido_real
        : (parsedOrder.subtotal_real !== null ? parsedOrder.subtotal_real : 0);

      const { telefone_cliente, ...pAtivoSemTel } = p;
      return {
        ...pAtivoSemTel,
        bairro: bairroNome,
        taxa_repasse: repasse,
        taxa_entrega: repasse,
        telefone_central: telCentral || null,
        localizador: locPin || p.localizador || null,
        pagamento: parsedOrder.pagamento,
        valor_pedido: Number(Number(valorPedidoReal || 0).toFixed(2)),
        prestacao_status: p.prestacao_status || 'pendente',
        prestacao_maquininha: Number(p.prestacao_maquininha || 0) === 1,
        prestacao_atualizado_em: p.prestacao_atualizado_em || null,
        entrega_contabilizada: p.status === 'entregue',
        de_turno_anterior: String(p.criado_em || '') < inicioTurnoHoje,
        minutos_em_rota: Math.max(0, Math.round(Number(p.minutos_em_rota || 0)))
      };
    });

    const resultado = {
      success: true,
      pedidos: processados.filter(p => p.status === 'em_rota'),
      acertos_cartao_dinheiro: processados.filter(p =>
        p.pagamento && p.pagamento.is_cartao_ou_dinheiro === true &&
        (p.pagamento.metodo === 'CARTAO' || p.pagamento.metodo === 'DINHEIRO') &&
        p.prestacao_status !== 'nao_aplicavel'
      )
    };

    memoryCache.set(cacheKey, resultado, 8000);
    return res.json(200, resultado);
  } catch (error) {
    console.error('❌ Erro ao listar pedidos do motoboy:', error);
    return res.json(500, { success: false, message: 'Erro interno ao consultar pedidos.', error: error.message });
  }
}

/**
 * Atualizar status de um pedido a partir do painel da cozinha
 * POST /api/pedidos/status
 * Body: { pedido_id, status, motoboy_id }
 */
async function atualizarStatusPedido(req, res) {
  try {
    const { pedido_id, status, motoboy_id } = req.body || {};

    if (!pedido_id || !status) {
      return res.json(400, { success: false, message: 'pedido_id e status são obrigatórios.' });
    }

    const db = getDb();
    const pedidoIdNum = Number(pedido_id);
    const motoboyIdNum = motoboy_id ? Number(motoboy_id) : null;

    let updateSql = `UPDATE pedidos SET status = ?`;
    const params = [status];

    if (status === 'em_rota') {
      updateSql += `, data_inicio = CASE WHEN status = 'em_rota' AND data_inicio IS NOT NULL AND data_inicio <= DATETIME('now', '-3 hours') THEN data_inicio ELSE DATETIME('now', '-3 hours') END, data_fim = NULL`;
      if (motoboyIdNum) {
        updateSql += `, motoboy_id = ?`;
        params.push(motoboyIdNum);
      }
    } else if (status === 'entregue') {
      updateSql += `, data_inicio = CASE WHEN data_inicio IS NOT NULL AND data_inicio <= DATETIME('now', '-3 hours') THEN data_inicio ELSE COALESCE(criado_em, DATETIME('now', '-3 hours')) END, data_fim = CASE WHEN status = 'entregue' AND data_fim IS NOT NULL AND data_fim <= DATETIME('now', '-3 hours') THEN data_fim ELSE DATETIME('now', '-3 hours') END`;
    } else if (['disponivel', 'aguardando_retirada', 'pronto', 'em_preparo', 'confirmado'].includes(status)) {
      updateSql += `, data_inicio = NULL, data_fim = NULL`;
    }

    if (motoboyIdNum && status !== 'em_rota') {
      updateSql += `, motoboy_id = ?`;
      params.push(motoboyIdNum);
    }

    updateSql += ` WHERE id = ?`;
    params.push(pedidoIdNum);

    const result = await db.execute(updateSql, params);

    if (result.changes === 0) {
      return res.json(404, { success: false, message: 'Pedido não encontrado.' });
    }

    const pedidoAtualizado = await db.queryOne(
      `SELECT p.*, m.nome as motoboy_nome, m.telefone as motoboy_telefone 
       FROM pedidos p 
       LEFT JOIN motoboys m ON p.motoboy_id = m.id 
       WHERE p.id = ?`,
      [pedidoIdNum]
    );

    memoryCache.clear();

    let dispatchInfo = null;
    if (status === 'em_rota' && pedidoAtualizado.motoboy_id) {
      dispatchInfo = await despacharPedidoPlataformaSeguro(pedidoAtualizado, {
        id: pedidoAtualizado.motoboy_id,
        nome: pedidoAtualizado.motoboy_nome,
        telefone: pedidoAtualizado.motoboy_telefone
      });
    }

    return res.json(200, {
      success: true,
      message: `Status do pedido #${pedidoAtualizado.numero_pedido} alterado para "${status}".`,
      pedido: pedidoAtualizado,
      dispatch_plataforma: dispatchInfo
    });
  } catch (error) {
    console.error('❌ Erro ao atualizar status do pedido:', error);
    return res.json(500, { success: false, message: 'Erro ao atualizar status.', error: error.message });
  }
}

/**
 * Detalhes completos do pedido para a gaveta / modal do painel da cozinha
 * GET /api/pedidos/detalhes?id=...
 */
async function obterDetalhesPedido(req, res) {
  try {
    const pedidoId = req.query.id || req.query.pedido_id;

    if (!pedidoId) {
      return res.json(400, { success: false, message: 'Parâmetro id é obrigatório.' });
    }

    const db = getDb();
    const p = await db.queryOne(
      `SELECT p.*, m.nome as motoboy_nome, m.telefone as motoboy_telefone, m.latitude as motoboy_lat, m.longitude as motoboy_lng, m.grupo as motoboy_grupo
       FROM pedidos p
       LEFT JOIN motoboys m ON p.motoboy_id = m.id
       WHERE p.id = ? OR p.numero_pedido = ? ORDER BY CASE WHEN p.id = ? THEN 0 ELSE 1 END ASC, p.id DESC LIMIT 1`,
      [Number(pedidoId) || 0, String(pedidoId).trim(), Number(pedidoId) || 0]
    );

    if (!p) {
      return res.json(404, { success: false, message: 'Pedido não encontrado.' });
    }

    // Parse unificado dos itens reais, valores reais e forma de pagamento (99Food, iFood, CardapioWeb e Texto)
    const parsedOrder = extrairItensEPagamentoPedido(p.origem, p.texto_bruto, p.id);
    const itens = parsedOrder.itens.length > 0 ? parsedOrder.itens : [
      { nome: 'Pedido #' + p.numero_pedido + ' (' + (p.origem || 'Balcão') + ')', qtd: 1, preco: 0.0, obs: 'Consulte a comanda original abaixo' }
    ];

    const grupoEfetivo = (p.grupo === 'SPEED' || p.motoboy_grupo === 'SPEED') ? 'SPEED' : 'VELOZ';
    const taxaSalva = (p.taxa_entrega !== null && p.taxa_entrega !== undefined && !isNaN(Number(p.taxa_entrega))) ? Number(p.taxa_entrega) : null;
    const taxaCalculada = obterTaxaRepasse(p.bairro, p.endereco, p.texto_bruto, grupoEfetivo);
    const taxa = (taxaSalva !== null && taxaSalva > 0) ? taxaSalva : taxaCalculada;
    const bairroFormatado = obterNomeBairroCanonica(p.bairro, p.endereco, p.texto_bruto) || p.bairro;
    const subtotalItens = itens.reduce((acc, it) => acc + (Number(it.preco || 0) * Number(it.qtd || 1)), 0);
    const subtotal = parsedOrder.subtotal_real !== null ? parsedOrder.subtotal_real : subtotalItens;
    const total = parsedOrder.total_pedido_real !== null ? parsedOrder.total_pedido_real : (subtotal + taxa);

    // Otimização Turso: não consulta pedido_rotas (evita Full Table Scan em cada clique de detalhes)
    const pontosRota = [];

    let telReal = p.telefone_cliente || null;
    let telVirtual = null;
    let locPin = p.localizador || null;

    if (p.origem === '99FOOD' && p.texto_bruto) {
      try {
        const rawObj = JSON.parse(p.texto_bruto);
        const addr = rawObj.data?.order_info?.receive_address || rawObj.data?.receive_address || {};
        if (addr.phone) telReal = addr.phone;
        if (addr.virtual_phone_number) telVirtual = addr.virtual_phone_number;
        if (addr.locator) locPin = addr.locator;
      } catch (e) {}
    }

    return res.json(200, {
      success: true,
      pedido: {
        id: p.id,
        numero_pedido: p.numero_pedido,
        status: p.status,
        origem: p.origem || 'MANUAL',
        grupo: p.grupo || null,
        localizador: locPin,
        cliente: {
          nome: p.cliente || 'Cliente Balcão',
          telefone: telReal,
          telefone_virtual: telVirtual,
          localizador: locPin,
          endereco: p.endereco || 'Endereço não informado',
          bairro: bairroFormatado || 'Centro'
        },
        motoboy: p.motoboy_id ? {
          id: p.motoboy_id,
          nome: p.motoboy_nome,
          telefone: p.motoboy_telefone,
          latitude: p.motoboy_lat,
          longitude: p.motoboy_lng
        } : null,
        financeiro: {
          subtotal: Number(subtotal.toFixed(2)),
          desconto: Number((parsedOrder.desconto_real || 0).toFixed(2)),
          taxa_entrega: taxa,
          taxa_repasse: taxa,
          total: Number(total.toFixed(2))
        },
        pagamento: parsedOrder.pagamento,
        prestacao_status: p.prestacao_status || 'pendente',
        prestacao_maquininha: Number(p.prestacao_maquininha || 0) === 1,
        prestacao_atualizado_em: p.prestacao_atualizado_em || null,
        itens: itens,
        observacoes: p.texto_bruto || 'Sem observações especiais.',
        data_inicio: p.data_inicio,
        data_fim: p.data_fim,
        criado_em: p.criado_em,
        total_pontos_gps: pontosRota.length,
        pontos_rota: pontosRota
      }
    });
  } catch (error) {
    console.error('❌ Erro ao obter detalhes do pedido:', error);
    return res.json(500, { success: false, message: 'Erro ao consultar detalhes do pedido.', error: error.message });
  }
}

/**
 * Rendimentos do Motoboy — Taxas por Bairro (isolado pelo grupo do motoboy)
 * GET /api/motoboy/rendimentos?motoboy_id=<id>&periodo=hoje|ontem|semana|mes|todos
 */
async function obterRendimentosMotoboy(req, res) {
  try {
    const { motoboy_id, periodo = 'hoje', data_inicio, data_fim } = req.query || {};

    if (!motoboy_id) {
      return res.json(400, { success: false, message: 'motoboy_id é obrigatório.' });
    }

    if (req.auth && req.auth.role === 'motoboy' && Number(req.auth.id) !== Number(motoboy_id)) {
      return res.json(403, { success: false, message: 'Acesso negado: você só pode consultar os seus próprios rendimentos.' });
    }

    const db = getDb();
    const motoboyIdNum = Number(motoboy_id);
    const motoboy = await  db.queryOne('SELECT id, nome, grupo FROM motoboys WHERE id = ?', [motoboyIdNum]);
    const grupoMotoboy = (motoboy && motoboy.grupo) ? String(motoboy.grupo).toUpperCase() : 'VELOZ';

    const params = [motoboyIdNum];

    const { inicioTurnoHoje, inicioTurnoOntem, inicioTurnoSemana, inicioTurnoMes } = obterLimitesTurnoOperacional();
    let dataFiltro = '';
    switch (periodo) {
      case 'hoje':
        dataFiltro = `AND p.criado_em >= ?`;
        params.push(inicioTurnoHoje);
        break;
      case 'ontem':
        dataFiltro = `AND p.criado_em >= ? AND p.criado_em < ?`;
        params.push(inicioTurnoOntem, inicioTurnoHoje);
        break;
      case 'semana':
        dataFiltro = `AND p.criado_em >= ?`;
        params.push(inicioTurnoSemana);
        break;
      case 'mes':
        dataFiltro = `AND p.criado_em >= ?`;
        params.push(inicioTurnoMes);
        break;
      case 'personalizado': {
        let dtIni = String(data_inicio || '').trim();
        let dtFim = String(data_fim || '').trim();
        if (dtIni && dtFim) {
          if (dtIni > dtFim) {
            const temp = dtIni;
            dtIni = dtFim;
            dtFim = temp;
          }
          dataFiltro = `AND DATE(COALESCE(p.data_fim, p.data_inicio, p.criado_em)) BETWEEN ? AND ?`;
          params.push(dtIni, dtFim);
        } else if (dtIni) {
          dataFiltro = `AND DATE(COALESCE(p.data_fim, p.data_inicio, p.criado_em)) >= ?`;
          params.push(dtIni);
        } else if (dtFim) {
          dataFiltro = `AND DATE(COALESCE(p.data_fim, p.data_inicio, p.criado_em)) <= ?`;
          params.push(dtFim);
        }
        break;
      }
      case 'todos':
      default:
        dataFiltro = '';
        break;
    }

    const entregas = await db.query(`
      SELECT
        p.id,
        p.numero_pedido,
        p.grupo,
        p.bairro,
        p.endereco,
        p.cliente,
        p.origem,
        p.data_inicio,
        p.data_fim,
        p.taxa_entrega,
        p.texto_bruto
      FROM pedidos p
      WHERE p.motoboy_id = ?
        AND p.status = 'entregue'
        ${dataFiltro}
      ORDER BY p.data_fim DESC
    `, params);

    let totalTaxas = 0;

    const entregasProcessadas = entregas.map(e => {
      const taxaSalva = (e.taxa_entrega !== null && e.taxa_entrega !== undefined && !isNaN(Number(e.taxa_entrega))) ? Number(e.taxa_entrega) : null;
      const taxaEfetiva = (taxaSalva !== null && taxaSalva > 0) ? taxaSalva : obterTaxaRepasse(e.bairro, e.endereco, e.texto_bruto, grupoMotoboy);
      const bairroNome = obterNomeBairroCanonica(e.bairro, e.endereco, e.texto_bruto) || e.bairro;
      totalTaxas += taxaEfetiva;

      return {
        id: e.id,
        numero_pedido: e.numero_pedido,
        grupo: e.grupo || grupoMotoboy,
        cliente: e.cliente,
        endereco: e.endereco,
        bairro: bairroNome || 'Não informado',
        origem: e.origem,
        data_inicio: e.data_inicio,
        data_fim: e.data_fim,
        taxa_repasse: taxaEfetiva
      };
    });

    const totalEntregas = entregasProcessadas.length;

    // Verificar se a administração já confirmou o pagamento sincronizado com o turno operacional (02:00 AM BRT)
    let statusPagamento = { confirmado: false, status: 'pendente' };
    const dataTurnoHoje = inicioTurnoHoje.substring(0, 10);
    const dataTurnoOntem = inicioTurnoOntem.substring(0, 10);

    let sqlPagMot = `SELECT id, periodo, valor, status, confirmado_em FROM pagamentos_motoboys WHERE motoboy_id = ? AND status = 'confirmado'`;
    const paramsPagMot = [motoboyIdNum];

    if (periodo === 'ontem') {
      sqlPagMot += ` AND ((data_referencia = ? AND confirmado_em >= ?) OR (periodo = 'ontem' AND data_referencia = ?))`;
      paramsPagMot.push(dataTurnoOntem, inicioTurnoOntem, dataTurnoOntem);
    } else {
      sqlPagMot += ` AND confirmado_em >= ? AND data_referencia = ?`;
      paramsPagMot.push(inicioTurnoHoje, dataTurnoHoje);
    }
    sqlPagMot += ` ORDER BY id DESC LIMIT 1`;

    try {
      const pag = await db.queryOne(sqlPagMot, paramsPagMot);

      if (pag) {
        statusPagamento = {
          confirmado: true,
          status: 'confirmado',
          valor: pag.valor,
          confirmado_em: pag.confirmado_em
        };
      }
    } catch (e) {
      console.warn('⚠️ Erro ao consultar pagamento do motoboy:', e.message);
    }

    return res.json(200, {
      success: true,
      motoboy_id: motoboyIdNum,
      motoboy_grupo: grupoMotoboy,
      periodo,
      taxa_padrao_sem_bairro: grupoMotoboy === 'SPEED' ? 11.00 : 10.00,
      pagamento: statusPagamento,
      resumo: {
        total_entregas: totalEntregas,
        total_a_receber: Number(totalTaxas.toFixed(2)),
        media_taxa: totalEntregas > 0 ? Number((totalTaxas / totalEntregas).toFixed(2)) : 0
      },
      entregas: entregasProcessadas
    });
  } catch (error) {
    console.error('❌ Erro ao obter rendimentos do motoboy:', error);
    return res.json(500, { success: false, message: 'Erro ao obter rendimentos.', error: error.message });
  }
}

/**
 * Permite que a Cozinha / Painel Admin edite os dados cadastrais de um pedido
 * (Nome do cliente, Endereço, Bairro, Telefone e Taxa de Entrega)
 * POST /api/pedidos/editar
 */
async function editarPedido(req, res) {
  try {
    const { id, cliente, endereco, bairro, taxa_entrega, telefone_cliente, numero_pedido } = req.body || {};
    if (!id) {
      return res.json(400, { success: false, message: 'ID do pedido é obrigatório.' });
    }

    const db = getDb();
    const pedido = await db.queryOne('SELECT * FROM pedidos WHERE id = ?', [Number(id)]);
    if (!pedido) {
      return res.json(404, { success: false, message: 'Pedido não encontrado.' });
    }

    const updateFields = [];
    const params = [];

    if (numero_pedido !== undefined && String(numero_pedido).trim()) {
      updateFields.push('numero_pedido = ?');
      params.push(String(numero_pedido).trim());
    }
    if (cliente !== undefined) {
      updateFields.push('cliente = ?');
      params.push(String(cliente).trim());
    }
    if (endereco !== undefined) {
      updateFields.push('endereco = ?');
      params.push(String(endereco).trim());
    }
    if (bairro !== undefined) {
      const bCanonico = obterNomeBairroCanonica(bairro, endereco) || bairro;
      updateFields.push('bairro = ?');
      params.push(String(bCanonico).trim());
    }
    if (telefone_cliente !== undefined) {
      updateFields.push('telefone_cliente = ?');
      params.push(telefone_cliente ? String(telefone_cliente).trim() : null);
    }
    if (taxa_entrega !== undefined && !isNaN(Number(taxa_entrega))) {
      updateFields.push('taxa_entrega = ?');
      updateFields.push('taxa_editada_manual = 1');
      params.push(Number(taxa_entrega));
    }

    if (updateFields.length > 0) {
      params.push(Number(id));
      await db.execute(`UPDATE pedidos SET ${updateFields.join(', ')} WHERE id = ?`, params);
    }

    memoryCache.clear();
    const atualizado = await db.queryOne('SELECT * FROM pedidos WHERE id = ?', [Number(id)]);

    return res.json(200, {
      success: true,
      message: 'Dados do pedido atualizados com sucesso!',
      pedido: atualizado
    });
  } catch (error) {
    console.error('❌ Erro ao editar pedido:', error);
    return res.json(500, { success: false, message: 'Erro ao editar dados do pedido.', error: error.message });
  }
}

module.exports = {
  webhookSpool,
  definirGrupoPedido,
  listarPedidosDisponiveis,
  assumirPedido,
  iniciarPedido,
  finalizarPedido,
  abandonarPedido,
  listarPedidosMotoboy,
  atualizarStatusPedido,
  obterDetalhesPedido,
  obterRendimentosMotoboy,
  editarPedido,
  expirarPedidosPendentesDiasAnteriores,
  obterLimitesTurnoOperacional,
  autoFinalizarPedidosEmRotaFimDoDia
};
