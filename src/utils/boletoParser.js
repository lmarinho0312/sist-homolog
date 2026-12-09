/**
 * Decodificador determinístico de boletos brasileiros (FEBRABAN).
 * Suporta:
 *  - Linha digitável bancária (47 dígitos)
 *  - Código de barras bancário (44 dígitos, início != 8)
 *  - Linha digitável de arrecadação/concessionárias (48 dígitos, início == 8)
 *  - Código de barras de arrecadação/concessionárias (44 dígitos, início == 8)
 *
 * Contempla a regra FEBRABAN pós-22/02/2025 onde o fator de vencimento reiniciou em 1000.
 */

const BANCOS_BR = {
  '001': 'Banco do Brasil',
  '003': 'Banco da Amazônia',
  '004': 'Banco do Nordeste',
  '021': 'Banestes',
  '033': 'Santander',
  '041': 'Banrisul',
  '070': 'BRB',
  '077': 'Banco Inter',
  '085': 'Ailos / Viacredi',
  '097': 'Credisis',
  '104': 'Caixa Econômica Federal',
  '136': 'Unicred',
  '197': 'Stone Pagamentos',
  '208': 'BTG Pactual',
  '212': 'Banco Original',
  '218': 'Banco BS2',
  '237': 'Bradesco',
  '260': 'Nubank',
  '290': 'PagBank / PagSeguro',
  '318': 'Banco BMG',
  '323': 'Mercado Pago',
  '332': 'Acesso Soluções',
  '336': 'C6 Bank',
  '341': 'Itaú Unibanco',
  '364': 'Efí / Gerencianet',
  '380': 'PicPay',
  '389': 'Banco Mercantil',
  '403': 'Cora',
  '422': 'Banco Safra',
  '461': 'Asaas',
  '623': 'Banco Pan',
  '637': 'Banco Sofisa',
  '655': 'Neon / Votorantim',
  '707': 'Banco Daycoval',
  '745': 'Citibank',
  '748': 'Sicredi',
  '756': 'Sicoob'
};

const SEGMENTOS_ARRECADACAO = {
  '1': 'Prefeituras / IPTU / Taxas',
  '2': 'Saneamento / Água',
  '3': 'Energia Elétrica / Gás',
  '4': 'Telecomunicações',
  '5': 'Órgãos Governamentais',
  '6': 'Carnês e Assemelhados',
  '7': 'Multas de Trânsito',
  '9': 'Uso Exclusivo do Banco'
};

/**
 * Retorna a data atual no fuso horário de Brasília (America/Sao_Paulo) no formato YYYY-MM-DD.
 */
function hojeBrasilia() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(new Date());
}

/**
 * Retorna o nome do banco pelo código de 3 dígitos.
 */
function getBancoNome(codigo) {
  const cod = String(codigo || '').padStart(3, '0');
  return BANCOS_BR[cod] || `Banco ${cod}`;
}

function modulo10(bloco) {
  let soma = 0;
  let peso = 2;
  for (let i = bloco.length - 1; i >= 0; i--) {
    let prod = Number(bloco[i]) * peso;
    if (prod > 9) {
      prod = Math.floor(prod / 10) + (prod % 10);
    }
    soma += prod;
    peso = peso === 2 ? 1 : 2;
  }
  const resto = soma % 10;
  return resto === 0 ? 0 : 10 - resto;
}

function modulo11Bancario(bloco43) {
  let soma = 0;
  let peso = 2;
  for (let i = bloco43.length - 1; i >= 0; i--) {
    soma += Number(bloco43[i]) * peso;
    peso = peso === 9 ? 2 : peso + 1;
  }
  const resto = soma % 11;
  const dv = 11 - resto;
  if (dv === 0 || dv === 10 || dv === 11) {
    return 1;
  }
  return dv;
}

function modulo11Arrecadacao(bloco) {
  let soma = 0;
  let peso = 2;
  for (let i = bloco.length - 1; i >= 0; i--) {
    soma += Number(bloco[i]) * peso;
    peso = peso === 9 ? 2 : peso + 1;
  }
  const resto = soma % 11;
  if (resto === 0 || resto === 1) return 0;
  if (resto === 10) return 1;
  return 11 - resto;
}

/**
 * Converte fator de vencimento FEBRABAN (4 dígitos) para YYYY-MM-DD.
 * A partir de 22/02/2025, o fator foi reiniciado para 1000.
 */
function fatorParaDataVencimento(fatorStr) {
  const fator = parseInt(fatorStr, 10);
  if (!Number.isFinite(fator) || fator <= 0) {
    return null;
  }

  let baseUtcMs;
  let offsetDias;
  if (fator >= 1000) {
    baseUtcMs = Date.UTC(2025, 1, 22); // 22/02/2025
    offsetDias = fator - 1000;
  } else {
    baseUtcMs = Date.UTC(1997, 9, 7); // 07/10/1997 (fallback histórico)
    offsetDias = fator;
  }

  const dt = new Date(baseUtcMs + offsetDias * 86400000);
  const yyyy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function formatarLinhaBancaria(d47) {
  return (
    `${d47.slice(0, 5)}.${d47.slice(5, 10)} ` +
    `${d47.slice(10, 15)}.${d47.slice(15, 21)} ` +
    `${d47.slice(21, 26)}.${d47.slice(26, 32)} ` +
    `${d47.slice(32, 33)} ` +
    `${d47.slice(33, 47)}`
  );
}

function formatarLinhaArrecadacao(d48) {
  return (
    `${d48.slice(0, 11)}-${d48[11]} ` +
    `${d48.slice(12, 23)}-${d48[23]} ` +
    `${d48.slice(24, 35)}-${d48[35]} ` +
    `${d48.slice(36, 47)}-${d48[47]}`
  );
}

function barrasBancarioParaLinha(bar44) {
  const c1 = bar44.slice(0, 4) + bar44.slice(19, 24);
  const dv1 = modulo10(c1);
  const c2 = bar44.slice(24, 34);
  const dv2 = modulo10(c2);
  const c3 = bar44.slice(34, 44);
  const dv3 = modulo10(c3);
  const c4 = bar44[4];
  const c5 = bar44.slice(5, 19);
  return `${c1}${dv1}${c2}${dv2}${c3}${dv3}${c4}${c5}`;
}

function barrasArrecadacaoParaLinha(bar44, usarMod10) {
  const calcDv = usarMod10 ? modulo10 : modulo11Arrecadacao;
  const p1 = bar44.slice(0, 11);
  const p2 = bar44.slice(11, 22);
  const p3 = bar44.slice(22, 33);
  const p4 = bar44.slice(33, 44);
  return `${p1}${calcDv(p1)}${p2}${calcDv(p2)}${p3}${calcDv(p3)}${p4}${calcDv(p4)}`;
}

function resultadoInvalido(erro) {
  return {
    valido: false,
    tipo: 'invalido',
    erro,
    codigo_barras: '',
    linha_digitavel: '',
    linha_digitavel_formatada: '',
    banco_codigo: '',
    banco_nome: '',
    segmento: '',
    valor: null,
    data_vencimento: null
  };
}

/**
 * Decodifica linha digitável (47/48 dígitos) ou código de barras (44 dígitos).
 */
function parseBoletoCode(rawInput) {
  const digits = String(rawInput || '').replace(/\D/g, '');
  if (!digits) {
    return resultadoInvalido('Nenhum número de código de barras ou linha digitável informado.');
  }

  // Caso 1: Linha digitável bancária (47 dígitos)
  if (digits.length === 47 && digits[0] !== '8') {
    const c1 = digits.slice(0, 9);
    const dv1 = Number(digits[9]);
    const c2 = digits.slice(10, 20);
    const dv2 = Number(digits[20]);
    const c3 = digits.slice(21, 31);
    const dv3 = Number(digits[31]);

    if (modulo10(c1) !== dv1 || modulo10(c2) !== dv2 || modulo10(c3) !== dv3) {
      return resultadoInvalido('Dígito verificador da linha digitável bancária inválido.');
    }

    const bar = (
      digits.slice(0, 4) +
      digits.slice(32, 33) +
      digits.slice(33, 47) +
      digits.slice(4, 9) +
      digits.slice(10, 20) +
      digits.slice(21, 31)
    );

    const dvGeralEsperado = modulo11Bancario(bar.slice(0, 4) + bar.slice(5));
    if (Number(bar[4]) !== dvGeralEsperado) {
      return resultadoInvalido('Dígito verificador geral do boleto bancário inválido.');
    }

    const bancoCodigo = bar.slice(0, 3);
    const centavos = parseInt(bar.slice(9, 19), 10);

    return {
      valido: true,
      tipo: 'bancario',
      erro: null,
      codigo_barras: bar,
      linha_digitavel: digits,
      linha_digitavel_formatada: formatarLinhaBancaria(digits),
      banco_codigo: bancoCodigo,
      banco_nome: getBancoNome(bancoCodigo),
      segmento: '',
      valor: centavos > 0 ? Number((centavos / 100).toFixed(2)) : null,
      data_vencimento: fatorParaDataVencimento(bar.slice(5, 9))
    };
  }

  // Caso 2: Código de barras bancário (44 dígitos, início != 8)
  if (digits.length === 44 && digits[0] !== '8') {
    const dvGeralEsperado = modulo11Bancario(digits.slice(0, 4) + digits.slice(5));
    if (Number(digits[4]) !== dvGeralEsperado) {
      return resultadoInvalido('Dígito verificador do código de barras bancário inválido.');
    }

    const linha47 = barrasBancarioParaLinha(digits);
    const bancoCodigo = digits.slice(0, 3);
    const centavos = parseInt(digits.slice(9, 19), 10);

    return {
      valido: true,
      tipo: 'bancario',
      erro: null,
      codigo_barras: digits,
      linha_digitavel: linha47,
      linha_digitavel_formatada: formatarLinhaBancaria(linha47),
      banco_codigo: bancoCodigo,
      banco_nome: getBancoNome(bancoCodigo),
      segmento: '',
      valor: centavos > 0 ? Number((centavos / 100).toFixed(2)) : null,
      data_vencimento: fatorParaDataVencimento(digits.slice(5, 9))
    };
  }

  // Caso 3: Linha digitável de arrecadação / concessionária (48 dígitos, início == 8)
  if (digits.length === 48 && digits[0] === '8') {
    const p1 = digits.slice(0, 11);
    const dv1 = Number(digits[11]);
    const p2 = digits.slice(12, 23);
    const dv2 = Number(digits[23]);
    const p3 = digits.slice(24, 35);
    const dv3 = Number(digits[35]);
    const p4 = digits.slice(36, 47);
    const dv4 = Number(digits[47]);

    const bar = `${p1}${p2}${p3}${p4}`;
    const tipoValor = bar[2];
    if (!['6', '7', '8', '9'].includes(tipoValor)) {
      return resultadoInvalido('Identificador de moeda/valor inválido no código de arrecadação.');
    }

    const usarMod10 = tipoValor === '6' || tipoValor === '7';
    const calcDv = usarMod10 ? modulo10 : modulo11Arrecadacao;

    if (calcDv(p1) !== dv1 || calcDv(p2) !== dv2 || calcDv(p3) !== dv3 || calcDv(p4) !== dv4) {
      return resultadoInvalido('Dígito verificador da linha de arrecadação inválido.');
    }

    const dvGeralEsperado = calcDv(bar.slice(0, 3) + bar.slice(4));
    if (Number(bar[3]) !== dvGeralEsperado) {
      return resultadoInvalido('Dígito verificador geral da guia de arrecadação inválido.');
    }

    const temValorEfetivo = tipoValor === '6' || tipoValor === '8';
    const centavos = temValorEfetivo ? parseInt(bar.slice(4, 15), 10) : 0;
    const segCod = bar[1];
    const segmento = SEGMENTOS_ARRECADACAO[segCod] || 'Concessionária / Guia';

    return {
      valido: true,
      tipo: 'arrecadacao',
      erro: null,
      codigo_barras: bar,
      linha_digitavel: digits,
      linha_digitavel_formatada: formatarLinhaArrecadacao(digits),
      banco_codigo: '',
      banco_nome: segmento,
      segmento,
      valor: temValorEfetivo && centavos > 0 ? Number((centavos / 100).toFixed(2)) : null,
      data_vencimento: null
    };
  }

  // Caso 4: Código de barras de arrecadação / concessionária (44 dígitos, início == 8)
  if (digits.length === 44 && digits[0] === '8') {
    const tipoValor = digits[2];
    if (!['6', '7', '8', '9'].includes(tipoValor)) {
      return resultadoInvalido('Identificador de moeda/valor inválido no código de barras de arrecadação.');
    }

    const usarMod10 = tipoValor === '6' || tipoValor === '7';
    const calcDv = usarMod10 ? modulo10 : modulo11Arrecadacao;
    const dvGeralEsperado = calcDv(digits.slice(0, 3) + digits.slice(4));
    if (Number(digits[3]) !== dvGeralEsperado) {
      return resultadoInvalido('Dígito verificador do código de barras de arrecadação inválido.');
    }

    const linha48 = barrasArrecadacaoParaLinha(digits, usarMod10);
    const temValorEfetivo = tipoValor === '6' || tipoValor === '8';
    const centavos = temValorEfetivo ? parseInt(digits.slice(4, 15), 10) : 0;
    const segCod = digits[1];
    const segmento = SEGMENTOS_ARRECADACAO[segCod] || 'Concessionária / Guia';

    return {
      valido: true,
      tipo: 'arrecadacao',
      erro: null,
      codigo_barras: digits,
      linha_digitavel: linha48,
      linha_digitavel_formatada: formatarLinhaArrecadacao(linha48),
      banco_codigo: '',
      banco_nome: segmento,
      segmento,
      valor: temValorEfetivo && centavos > 0 ? Number((centavos / 100).toFixed(2)) : null,
      data_vencimento: null
    };
  }

  return resultadoInvalido(`Quantidade de dígitos inválida (${digits.length}). Esperado 44, 47 ou 48 dígitos.`);
}

module.exports = {
  parseBoletoCode,
  getBancoNome,
  hojeBrasilia,
  fatorParaDataVencimento
};
