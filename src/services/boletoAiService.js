const config = require('../config/env');
const { parseBoletoCode } = require('../utils/boletoParser');

const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'application/pdf'
]);

const MAX_BYTES = 4 * 1024 * 1024; // 4 MB decodificado

const PROMPT_EXTRACAO_BOLETO = `Você é um extrator rigoroso de boletos, guias, faturas PIX e contas a pagar brasileiras para restaurante.
Analise a imagem ou PDF anexo e extraia EXCLUSIVAMENTE os dados visíveis no documento, com máxima precisão para pagamento.
Retorne APENAS um objeto JSON válido com estas chaves:
{
  "fornecedor": "Nome do beneficiário / cedente / empresa emissora (string ou vazio)",
  "cnpj_fornecedor": "CNPJ ou CPF do beneficiário formatado se visível (string ou vazio)",
  "pagador": "Nome do pagador / sacado se visível (string ou vazio)",
  "descricao": "Descrição curta do documento ou referência (ex: NF 1234, Energia Elétrica, Carnes) (string ou vazio)",
  "categoria": "Uma destas exatas: Fornecedores / Insumos, Energia / Água / Gás, Aluguel / Condomínio, Impostos / Taxas, Equipamentos / Manutenção, Outros",
  "numero_documento": "Número do documento / fatura / NF se visível (string ou vazio)",
  "nosso_numero": "Nosso número do boleto se visível (string ou vazio)",
  "data_emissao": "Data de emissão/processamento YYYY-MM-DD ou vazio se não visível",
  "data_vencimento": "Data de vencimento YYYY-MM-DD ou vazio se não visível",
  "valor_nominal": 0.00,
  "desconto": 0.00,
  "juros_multa": 0.00,
  "valor": 0.00,
  "banco": "Nome do banco emissor ou concessionária se visível (string ou vazio)",
  "agencia_codigo_beneficiario": "Agência / Código do beneficiário / dados bancários se visível (string ou vazio)",
  "linha_digitavel": "Apenas dígitos da linha digitável se visível, senão vazio",
  "codigo_barras": "Apenas dígitos do código de barras se visível, senão vazio",
  "codigo_pix": "Chave PIX ou código PIX copia-e-cola (EMV) se visível, senão vazio",
  "forma_pagamento_sugerida": "Uma destas: Boleto Bancário, PIX, Guia / Concessionária, Transferência / TED",
  "instrucoes_pagamento": "Resumo fiel das instruções do caixa / descontos / multa / juros impressos no documento (string ou vazio)"
}
Regras obrigatórias:
- Nunca invente números, CNPJ, códigos ou datas que não estejam claramente legíveis.
- Para valores monetários (valor_nominal, desconto, juros_multa, valor), use número decimal com ponto (ou null para valor/valor_nominal se ilegível, e 0 para desconto/juros_multa se não houver).
- Converta datas DD/MM/AAAA para YYYY-MM-DD.`;

function parseJsonRespostaGemini(text) {
  const cleaned = String(text || '')
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();
  return JSON.parse(cleaned);
}

function normalizarDataIso(val) {
  const s = String(val || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const br = s.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (br) return `${br[3]}-${br[2]}-${br[1]}`;
  return '';
}

function normalizarNumero(val, defaultVal = null) {
  if (val === null || val === undefined || val === '') return defaultVal;
  const num = Number(String(val).replace(',', '.'));
  if (!Number.isFinite(num) || num < 0) return defaultVal;
  return Number(num.toFixed(2));
}

function normalizarFormaSugerida(val, linha, pix) {
  const s = String(val || '').trim();
  const validas = ['Boleto Bancário', 'PIX', 'Guia / Concessionária', 'Transferência / TED'];
  if (validas.includes(s)) return s;
  if (pix && !linha) return 'PIX';
  if (linha && String(linha).startsWith('8')) return 'Guia / Concessionária';
  if (linha) return 'Boleto Bancário';
  return 'Boleto Bancário';
}

function montarListaModelos() {
  const principalRaw = String(config.GEMINI_MODEL || 'gemini-3.5-flash-lite').trim();
  const fallbacksRaw = String(config.GEMINI_FALLBACK_MODELS || 'gemini-3.5-flash-lite,gemini-3.5-flash,gemini-3.6-flash,gemini-3.8-flash')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);

  const isDeprecatedOrLegacyFirst = (m) => /^(gemini-2\.[05]|gemini-3\.[68]-flash)/i.test(String(m || '').trim());
  const basePrioritaria = ['gemini-3.5-flash-lite', 'gemini-3.5-flash'];
  const candidatos = isDeprecatedOrLegacyFirst(principalRaw)
    ? [...basePrioritaria, ...fallbacksRaw, principalRaw, 'gemini-3.6-flash', 'gemini-3.8-flash']
    : [principalRaw, ...basePrioritaria, ...fallbacksRaw, 'gemini-3.6-flash', 'gemini-3.8-flash'];

  const vistos = new Set();
  const lista = [];
  for (const m of candidatos) {
    if (m && !/^gemini-2\.[05]/i.test(m) && !vistos.has(m)) {
      vistos.add(m);
      lista.push(m);
    }
  }
  return lista.length ? lista : ['gemini-3.5-flash-lite', 'gemini-3.5-flash'];
}

/**
 * Extrai dados completos de boleto/conta (PDF ou imagem) usando Gemini REST API
 * com cadeia de fallback gratuita (Free Tier) e validação matemática FEBRABAN.
 */
async function extrairDadosBoleto({ arquivo_base64, mime_type, nome_arquivo }) {
  const apiKey = String(config.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    return {
      success: false,
      ai_not_configured: true,
      message: 'Leitura automática de PDF/foto indisponível no momento. Use a câmera ou cole a linha digitável.'
    };
  }

  let base64Limpo = String(arquivo_base64 || '').trim();
  let mimeFinal = String(mime_type || '').toLowerCase().trim();

  const dataUriMatch = base64Limpo.match(/^data:([^;]+);base64,(.+)$/i);
  if (dataUriMatch) {
    if (!mimeFinal) mimeFinal = dataUriMatch[1].toLowerCase().trim();
    base64Limpo = dataUriMatch[2].trim();
  }

  if (mimeFinal === 'image/jpg') mimeFinal = 'image/jpeg';

  if (!ALLOWED_MIME_TYPES.has(mimeFinal)) {
    return {
      success: false,
      message: `Formato de arquivo não suportado (${mimeFinal || 'desconhecido'}). Envie PDF, JPG, PNG ou WEBP.`
    };
  }

  if (!base64Limpo) {
    return {
      success: false,
      message: 'Arquivo vazio ou inválido.'
    };
  }

  const buffer = Buffer.from(base64Limpo, 'base64');
  if (!buffer.length || buffer.length > MAX_BYTES) {
    return {
      success: false,
      message: 'Arquivo excede o limite de 4 MB. Comprima ou tire uma foto mais leve.'
    };
  }

  const modelos = montarListaModelos();
  const payloadGemini = JSON.stringify({
    contents: [
      {
        role: 'user',
        parts: [
          { text: PROMPT_EXTRACAO_BOLETO },
          {
            inlineData: {
              mimeType: mimeFinal,
              data: base64Limpo
            }
          }
        ]
      }
    ],
    generationConfig: {
      temperature: 0,
      responseMimeType: 'application/json'
    }
  });

  let apiJson = null;
  let modeloUtilizado = '';
  let ultimoErro = 'Não foi possível ler este documento. Tente uma foto mais nítida, use a câmera ou cole a linha digitável.';

  for (let i = 0; i < modelos.length; i++) {
    const model = modelos[i];
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 22000);

    let apiRes;
    let bodyJson;
    try {
      apiRes = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey
        },
        body: payloadGemini,
        signal: controller.signal
      });
      bodyJson = await apiRes.json().catch(() => ({}));
    } catch (err) {
      clearTimeout(timeout);
      console.warn(`⚠️ Erro de rede/timeout no extrator (${model}):`, err && err.message);
      ultimoErro = err && err.name === 'AbortError'
        ? 'Tempo limite excedido ao ler o documento. Tente novamente ou cole a linha digitável.'
        : 'Falha temporária ao ler o documento. Tente novamente ou cole a linha digitável.';
      if (i < modelos.length - 1) {
        console.warn(`⚠️ Falha de rede no modelo ${model}, tentando fallback...`);
        continue;
      }
      return { success: false, message: ultimoErro };
    } finally {
      clearTimeout(timeout);
    }

    if (apiRes.ok) {
      apiJson = bodyJson;
      modeloUtilizado = model;
      break;
    }

    const errMsg = bodyJson?.error?.message || `Erro HTTP ${apiRes.status}`;
    console.warn(`⚠️ Extrator (${model}) retornou HTTP ${apiRes.status}: ${errMsg}`);
    ultimoErro = 'Não foi possível ler este documento no momento. Tente novamente ou cole a linha digitável.';

    // Erros 400/401/403 indicam chave inválida ou requisição inválida — interrompe imediatamente
    if (apiRes.status === 400 || apiRes.status === 401 || apiRes.status === 403) {
      return { success: false, message: ultimoErro };
    }

    // 404 (modelo indisponível), 429 (cota gratuita/RPM) ou 503 (sobrecarga) -> tenta próximo fallback
    if ((apiRes.status === 404 || apiRes.status === 429 || apiRes.status === 503 || apiRes.status >= 500) && i < modelos.length - 1) {
      console.warn(`⚠️ Modelo ${model} retornou HTTP ${apiRes.status}, alternando para próximo fallback gratuito...`);
      continue;
    }

    return { success: false, message: ultimoErro };
  }

  if (!apiJson) {
    return { success: false, message: ultimoErro };
  }

  const partsOut = apiJson?.candidates?.[0]?.content?.parts || [];
  const rawText = partsOut.filter(p => p && !p.thought && typeof p.text === 'string').map(p => p.text).join('\n').trim();
  if (!rawText) {
    return { success: false, message: 'Não foi possível extrair texto legível deste documento. Tente uma imagem mais nítida.' };
  }

  let extraido;
  try {
    extraido = parseJsonRespostaGemini(rawText);
  } catch (err) {
    return { success: false, message: 'Não foi possível interpretar o retorno estruturado do documento.' };
  }

  const avisos = [];
  let valorFinal = normalizarNumero(extraido.valor, null);
  let valorNominalFinal = normalizarNumero(extraido.valor_nominal, null);
  const descontoFinal = normalizarNumero(extraido.desconto, 0) || 0;
  const jurosMultaFinal = normalizarNumero(extraido.juros_multa, 0) || 0;
  let vencimentoFinal = normalizarDataIso(extraido.data_vencimento);
  const emissaoFinal = normalizarDataIso(extraido.data_emissao);
  let linhaDigitavelFinal = String(extraido.linha_digitavel || '').replace(/\D/g, '');
  let codigoBarrasFinal = String(extraido.codigo_barras || '').replace(/\D/g, '');
  let bancoFinal = String(extraido.banco || '').trim();
  const codigoPixFinal = String(extraido.codigo_pix || '').trim();
  let validacaoMatematica = false;

  // Dupla checagem matemática FEBRABAN (anti-alucinação)
  const codigoCandidato = linhaDigitavelFinal || codigoBarrasFinal;
  if (codigoCandidato) {
    const parsed = parseBoletoCode(codigoCandidato);
    if (parsed.valido) {
      validacaoMatematica = true;
      codigoBarrasFinal = parsed.codigo_barras;
      linhaDigitavelFinal = parsed.linha_digitavel_formatada || parsed.linha_digitavel;
      if (!bancoFinal && parsed.banco_nome) {
        bancoFinal = parsed.banco_nome;
      }

      if (parsed.valor !== null) {
        if (valorFinal !== null && Math.abs(valorFinal - parsed.valor) > 0.01) {
          avisos.push(`Valor ajustado pelo código de barras (${valorFinal.toFixed(2)} → ${parsed.valor.toFixed(2)}).`);
        }
        valorFinal = parsed.valor;
      }

      if (parsed.data_vencimento) {
        if (vencimentoFinal && vencimentoFinal !== parsed.data_vencimento) {
          avisos.push(`Vencimento ajustado pelo código de barras (${vencimentoFinal} → ${parsed.data_vencimento}).`);
        }
        vencimentoFinal = parsed.data_vencimento;
      }
    } else {
      avisos.push('Atenção: o código de barras lido no documento não passou na validação matemática — confira valor e vencimento antes de confirmar.');
    }
  } else {
    avisos.push('Documento sem linha digitável reconhecida — confira os campos extraídos antes de salvar.');
  }

  if (valorNominalFinal === null && valorFinal !== null && descontoFinal === 0 && jurosMultaFinal === 0) {
    valorNominalFinal = valorFinal;
  }

  const formaSugerida = normalizarFormaSugerida(
    extraido.forma_pagamento_sugerida,
    linhaDigitavelFinal || codigoBarrasFinal,
    codigoPixFinal
  );

  return {
    success: true,
    modelo_utilizado: modeloUtilizado,
    validacao_matematica: validacaoMatematica,
    avisos,
    dados: {
      fornecedor: String(extraido.fornecedor || '').trim(),
      cnpj_fornecedor: String(extraido.cnpj_fornecedor || '').trim(),
      pagador: String(extraido.pagador || '').trim(),
      descricao: String(extraido.descricao || nome_arquivo || '').trim(),
      categoria: String(extraido.categoria || 'Fornecedores / Insumos').trim() || 'Fornecedores / Insumos',
      numero_documento: String(extraido.numero_documento || '').trim(),
      nosso_numero: String(extraido.nosso_numero || '').trim(),
      data_emissao: emissaoFinal,
      data_vencimento: vencimentoFinal,
      valor_nominal: valorNominalFinal,
      desconto: descontoFinal,
      juros_multa: jurosMultaFinal,
      valor: valorFinal,
      codigo_barras: codigoBarrasFinal,
      linha_digitavel: linhaDigitavelFinal,
      codigo_pix: codigoPixFinal,
      banco: bancoFinal,
      agencia_codigo_beneficiario: String(extraido.agencia_codigo_beneficiario || '').trim(),
      instrucoes_pagamento: String(extraido.instrucoes_pagamento || '').trim(),
      forma_pagamento_sugerida: formaSugerida,
      origem_leitura: 'ia_upload'
    }
  };
}

module.exports = {
  extrairDadosBoleto
};
