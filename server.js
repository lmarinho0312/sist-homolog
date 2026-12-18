// Proteção Global 64-bit Integer (19 dígitos da 99Food):
// No runtime @vercel/node, o stream HTTP é lido antes do handler e req.body invoca JSON.parse internamente.
// Interceptamos JSON.parse na inicialização para converter IDs de 15+ dígitos em string antes do parse IEEE-754.
const _nativeJsonParse = JSON.parse;
JSON.parse = function safeJsonParse64Bit(text, reviver) {
  if (typeof text === 'string' && text.length > 15 && text.includes('_id')) {
    const safeText = text.replace(/"(order_id|app_id|shop_id|event_id|app_shop_id)":\s*(\d{15,})/g, '"$1":"$2"');
    return _nativeJsonParse.call(this, safeText, reviver);
  }
  return _nativeJsonParse.call(this, text, reviver);
};

const fs = require('node:fs');
const path = require('node:path');
const config = require('./src/config/env');
const { getDb } = require('./src/database/db');

const authController = require('./src/controllers/authController');
const pedidosController = require('./src/controllers/pedidosController');
const adminController = require('./src/controllers/adminController');
const { sincronizarTaxasDb } = require('./src/utils/rateResolver');

// Sincronizar cache de taxas das tabelas Turso no startup
try {
  sincronizarTaxasDb(getDb()).catch(() => {});
} catch (_) {}

// ── Roteador ──────────────────────────────────────────────────────────────────
const routes = { GET: {}, POST: {}, PUT: {}, DELETE: {}, HEAD: {} };

function registerRoute(method, urlPath, handlerFn) {
  if (!routes[method]) routes[method] = {};
  routes[method][urlPath] = handlerFn;
}

// ── Registro de Rotas ─────────────────────────────────────────────────────────

// Health Check
registerRoute('GET', '/api/health', async (req, res) => {
  try {
    const db = getDb();
    const [motoboysRes, pedidosRes] = await Promise.all([
      db.queryOne('SELECT COUNT(*) as count FROM motoboys'),
      db.queryOne('SELECT COUNT(*) as count FROM pedidos')
    ]);
    return res.json({
      status: 'online',
      timestamp: new Date().toISOString(),
      database: {
        connected: true,
        provider: config.TURSO_URL ? 'turso' : 'sqlite_local',
        motoboys_cadastrados: motoboysRes ? Number(motoboysRes.count) : 0,
        pedidos_cadastrados: pedidosRes ? Number(pedidosRes.count) : 0
      },
      traccar_url: config.TRACCAR_URL
    });
  } catch (error) {
    return res.json(500, { status: 'error', message: error.message });
  }
});

// Autenticação
registerRoute('POST', '/api/auth/login', authController.login);
registerRoute('POST', '/api/auth/register', authController.register);
registerRoute('POST', '/api/auth/admin-login', authController.loginAdmin);
registerRoute('POST', '/api/auth/admin-alterar-senha', authController.alterarSenhaAdmin);

// Pedidos
registerRoute('POST', '/api/pedidos/iniciar', pedidosController.iniciarPedido);
registerRoute('POST', '/api/pedidos/finalizar', pedidosController.finalizarPedido);
registerRoute('POST', '/api/pedidos/abandonar', pedidosController.abandonarPedido);
registerRoute('GET', '/api/pedidos/motoboy', pedidosController.listarPedidosMotoboy);
registerRoute('POST', '/api/pedidos/webhook-spool', pedidosController.webhookSpool);
registerRoute('GET', '/api/pedidos/disponiveis', pedidosController.listarPedidosDisponiveis);
registerRoute('POST', '/api/pedidos/retirar', pedidosController.assumirPedido);
registerRoute('GET', '/api/pedidos/detalhes', pedidosController.obterDetalhesPedido);
registerRoute('POST', '/api/pedidos/editar', pedidosController.editarPedido);
registerRoute('POST', '/api/pedidos/status', pedidosController.atualizarStatusPedido);
registerRoute('POST', '/api/pedidos/definir-grupo', pedidosController.definirGrupoPedido);

const posicaoController = require('./src/controllers/posicaoController');

// Posição GPS em Tempo Real
registerRoute('POST', '/api/motoboy/posicao', posicaoController.atualizarPosicaoMotoboy);
registerRoute('GET', '/api/traccar/location', posicaoController.webhookTraccarClient);
registerRoute('POST', '/api/traccar/location', posicaoController.webhookTraccarClient);

// Admin / Dashboard, Mapa e Histórico
const historicoController = require('./src/controllers/historicoController');
registerRoute('GET', '/api/admin/stats', adminController.getDashboardStats);
registerRoute('GET', '/api/admin/pedidos', adminController.listarTodosPedidos);
registerRoute('GET', '/api/admin/motoboys', adminController.listarMotoboysAdmin);
registerRoute('GET', '/api/admin/posicoes-mapa', adminController.getPosicoesMapa);
registerRoute('GET', '/api/admin/historico', historicoController.listarHistoricoEntregas);
registerRoute('GET', '/api/admin/historico/rota', historicoController.obterRotaPedido);
registerRoute('GET', '/api/admin/fechamento', adminController.obterFechamentoEntregas);
registerRoute('POST', '/api/admin/pedidos/manual', adminController.criarPedidoManual);
registerRoute('POST', '/api/admin/pedidos/limpar-pendentes-antigos', adminController.limparPedidosPendentesAntigos);
registerRoute('POST', '/api/admin/pedidos/atribuir', adminController.atribuirPedidoMotoboy);
registerRoute('POST', '/api/admin/pedidos/alterar-taxa', adminController.alterarTaxaPedido);
registerRoute('POST', '/api/pedidos/alterar-taxa', adminController.alterarTaxaPedido);
registerRoute('POST', '/api/admin/pedidos/prestacao-contas', adminController.atualizarPrestacaoContasPedido);
registerRoute('POST', '/api/pedidos/prestacao-contas', adminController.atualizarPrestacaoContasPedido);
registerRoute('GET', '/api/admin/cartao-dinheiro', adminController.listarCartaoDinheiro);
registerRoute('POST', '/api/admin/pedidos/descartar', adminController.descartarPedido);
registerRoute('DELETE', '/api/pedidos/descartar', adminController.descartarPedido);

// Gestão de Entregadores & Taxas por Bairro (Protegido por Senha)
registerRoute('POST', '/api/admin/motoboys/verificar-senha', adminController.verificarSenhaMotoboys);
registerRoute('POST', '/api/admin/motoboys/atualizar', adminController.atualizarMotoboy);
registerRoute('POST', '/api/admin/motoboys/cadastrar', adminController.cadastrarMotoboyAdmin);
registerRoute('POST', '/api/admin/motoboys/aprovar', adminController.aprovarMotoboy);
registerRoute('POST', '/api/admin/motoboys/recusar', adminController.recusarMotoboy);
registerRoute('POST', '/api/admin/motoboys/excluir', adminController.excluirMotoboyAdmin);
registerRoute('GET', '/api/admin/taxas', adminController.obterTaxasBairros);
registerRoute('POST', '/api/admin/taxas/atualizar', adminController.atualizarTaxaBairro);
registerRoute('POST', '/api/admin/confirmar-pagamento', adminController.confirmarPagamentoMotoboy);

// Módulo ADM: Compras (Checklist + Catálogo de Insumos)
const comprasController = require('./src/controllers/comprasController');
registerRoute('GET', '/api/admin/compras/resumo', comprasController.obterResumoCompras);
registerRoute('GET', '/api/admin/compras/lista', comprasController.listarCompras);
registerRoute('POST', '/api/admin/compras/adicionar', comprasController.adicionarItemCompra);
registerRoute('POST', '/api/admin/compras/marcar', comprasController.marcarItemCompra);
registerRoute('POST', '/api/admin/compras/editar', comprasController.editarItemCompra);
registerRoute('POST', '/api/admin/compras/excluir', comprasController.excluirItemCompra);
registerRoute('POST', '/api/admin/compras/limpar-comprados', comprasController.limparComprados);
registerRoute('GET', '/api/admin/compras/catalogo', comprasController.listarCatalogoInsumos);
registerRoute('POST', '/api/admin/compras/catalogo/salvar', comprasController.salvarCatalogoInsumo);
registerRoute('POST', '/api/admin/compras/catalogo/excluir', comprasController.excluirCatalogoInsumo);

// Módulo ADM: Financeiro (Boletos / Contas a Pagar)
const financeiroController = require('./src/controllers/financeiroController');
registerRoute('GET', '/api/admin/financeiro/alertas', financeiroController.obterAlertasFinanceiro);
registerRoute('POST', '/api/admin/financeiro/verificar-senha', financeiroController.verificarSenhaFinanceiro);
registerRoute('GET', '/api/admin/financeiro/contas', financeiroController.listarContasPagar);
registerRoute('POST', '/api/admin/financeiro/decodificar-codigo', financeiroController.decodificarCodigoBoleto);
registerRoute('POST', '/api/admin/financeiro/ler-boleto', financeiroController.lerBoletoUpload);
registerRoute('GET', '/api/admin/financeiro/rascunhos', financeiroController.listarRascunhosBoletos);
registerRoute('POST', '/api/admin/financeiro/rascunhos/descartar', financeiroController.descartarRascunhoBoleto);
registerRoute('POST', '/api/admin/financeiro/contas/criar', financeiroController.criarContaPagar);
registerRoute('POST', '/api/admin/financeiro/contas/atualizar', financeiroController.atualizarContaPagar);
registerRoute('POST', '/api/admin/financeiro/contas/pagar', financeiroController.alternarPagamentoConta);
registerRoute('POST', '/api/admin/financeiro/contas/excluir', financeiroController.excluirContaPagar);
registerRoute('POST', '/api/admin/financeiro/favoritos/alternar', financeiroController.alternarFavoritoFornecedor);

// Equipe: Funcionários, Escala, Fechamento de Diárias & App do Funcionário
const funcionariosController = require('./src/controllers/funcionariosController');
registerRoute('GET', '/api/admin/funcionarios', funcionariosController.listarFuncionarios);
registerRoute('POST', '/api/admin/funcionarios/salvar', funcionariosController.salvarFuncionario);
registerRoute('POST', '/api/admin/funcionarios/aprovar', funcionariosController.aprovarFuncionarioAdmin);
registerRoute('POST', '/api/admin/funcionarios/excluir', funcionariosController.excluirFuncionario);
registerRoute('GET', '/api/admin/escala', funcionariosController.obterEscala);
registerRoute('POST', '/api/admin/escala/salvar', funcionariosController.salvarEscalaItem);
registerRoute('POST', '/api/admin/escala/copiar-semana', funcionariosController.copiarSemanaEscala);
registerRoute('POST', '/api/admin/escala/confirmar-presenca', funcionariosController.confirmarPresencaEscala);
registerRoute('GET', '/api/admin/fechamento/funcionarios', funcionariosController.obterFechamentoFuncionarios);
registerRoute('POST', '/api/admin/fechamento/funcionarios/lancar-diaria', funcionariosController.lancarDiaria);
registerRoute('POST', '/api/admin/fechamento/funcionarios/excluir-diaria', funcionariosController.excluirDiaria);
registerRoute('POST', '/api/admin/fechamento/funcionarios/confirmar-pagamento', funcionariosController.confirmarPagamentoFuncionario);

registerRoute('GET', '/api/funcionario/lista-nomes', (req, res) => res.json(410, { success: false, message: 'Use login por telefone e senha.' }));
registerRoute('POST', '/api/funcionario/registrar', funcionariosController.registrarFuncionarioApp);
registerRoute('POST', '/api/funcionario/login', funcionariosController.loginFuncionarioApp);
registerRoute('GET', '/api/funcionario/resumo', funcionariosController.obterResumoFuncionarioApp);
registerRoute('POST', '/api/funcionario/confirmar-escala', funcionariosController.confirmarEscalaFuncionarioApp);
registerRoute('GET', '/api/funcionario/avisos', funcionariosController.listarMeusAvisosCozinhaApp);
registerRoute('POST', '/api/funcionario/avisos', funcionariosController.criarAvisoCozinhaApp);
registerRoute('GET', '/api/admin/cozinha/avisos', funcionariosController.listarAvisosCozinhaAdmin);
registerRoute('POST', '/api/admin/cozinha/avisos/atualizar', funcionariosController.atualizarAvisoCozinhaAdmin);
registerRoute('POST', '/api/admin/cozinha/avisos/excluir', funcionariosController.excluirAvisoCozinhaAdmin);

// Insights Estratégicos & Módulo ADM Unificado (Link Exclusivo dos Sócios)
const admController = require('./src/controllers/admController');
registerRoute('POST', '/api/adm/login', admController.loginAdm);
registerRoute('GET', '/api/adm/status', admController.statusAdm);
registerRoute('POST', '/api/adm/alterar-senha', admController.alterarSenhaAdm);

const insightsController = require('./src/controllers/insightsController');
registerRoute('POST', '/api/admin/insights/verificar-senha', insightsController.verificarSenhaInsights);
registerRoute('GET', '/api/admin/insights/dashboard', insightsController.obterDashboardInsights);
registerRoute('POST', '/api/admin/insights/gerar', insightsController.gerarRelatorioInsights);
registerRoute('POST', '/api/admin/insights/perguntar', insightsController.perguntarInsights);
registerRoute('POST', '/api/admin/insights/conversas/limpar', insightsController.limparConversaInsights);
registerRoute('GET', '/api/admin/insights/memoria', insightsController.listarMemoriaNegocio);
registerRoute('POST', '/api/admin/insights/memoria/salvar', insightsController.salvarMemoriaNegocio);
registerRoute('POST', '/api/admin/insights/memoria/excluir', insightsController.excluirMemoriaNegocio);
registerRoute('GET', '/api/admin/insights/diagnostico-ia', insightsController.obterDiagnosticoIaEndpoint);
registerRoute('GET', '/api/admin/insights/rafael/pesquisa', insightsController.obterPesquisaMercadoRafael);
registerRoute('POST', '/api/admin/insights/rafael/pesquisar', insightsController.executarPesquisaMercadoEndpoint);
registerRoute('GET', '/api/admin/insights/trafego/campanhas', insightsController.listarCampanhasTrafego);
registerRoute('POST', '/api/admin/insights/trafego/gerar', insightsController.gerarCampanhaTrafego);
registerRoute('POST', '/api/admin/insights/trafego/atualizar', insightsController.atualizarCampanhaTrafego);
registerRoute('POST', '/api/admin/insights/trafego/excluir', insightsController.excluirCampanhaTrafego);
registerRoute('POST', '/api/admin/insights/bruno/gerar-escala', insightsController.gerarPropostaEscalaBruno);
registerRoute('POST', '/api/admin/insights/bruno/publicar-escala', insightsController.publicarEscalaBruno);

// Chave Pix e Rendimentos Motoboy
registerRoute('POST', '/api/motoboys/chave-pix', authController.salvarChavePix);
registerRoute('POST', '/api/motoboy/chave-pix', authController.salvarChavePix);
registerRoute('GET', '/api/motoboy/rendimentos', pedidosController.obterRendimentosMotoboy);

// ── Homologação Oficial iFood API ─────────────────────────────────────────────
const ifoodController = require('./src/controllers/ifoodController');
registerRoute('GET', '/api/ifood/status', ifoodController.checkStatus);
registerRoute('GET', '/api/ifood/webhook', (req, res) => res.json(200, {
  status: 'UP',
  app: 'rastv2',
  slug: 'rastv',
  service: 'ifood-merchant-webhook',
  timestamp: new Date().toISOString()
}));
registerRoute('HEAD', '/api/ifood/webhook', (req, res) => res.json(200, {
  status: 'UP',
  app: 'rastv2',
  slug: 'rastv',
  service: 'ifood-merchant-webhook',
  timestamp: new Date().toISOString()
}));
registerRoute('POST', '/api/ifood/webhook', ifoodController.handleWebhook);
registerRoute('GET', '/api/ifood/events', ifoodController.listRecentEvents);
registerRoute('POST', '/api/ifood/orders/confirm', ifoodController.confirmOrderAction);
registerRoute('POST', '/api/ifood/orders/dispatch', ifoodController.dispatchOrderAction);
registerRoute('POST', '/api/ifood/orders/cancel', ifoodController.cancelOrderAction);
registerRoute('GET', '/api/ifood/orders/reasons', ifoodController.getCancellationReasonsAction);
registerRoute('POST', '/api/ifood/simulate', ifoodController.simulateEvent);
registerRoute('GET', '/api/ifood/ping', ifoodController.pingPresenceAction);
registerRoute('POST', '/api/ifood/ping', ifoodController.pingPresenceAction);
registerRoute('GET', '/api/ifood/config', ifoodController.getConfig);
registerRoute('POST', '/api/ifood/config', ifoodController.setConfig);

// ── Homologação Oficial 99Food / DiDi Open Platform ───────────────────────────
const ninetyNineFoodController = require('./src/controllers/ninetyNineFoodController');
registerRoute('GET', '/api/99food/status', ninetyNineFoodController.checkStatus);
registerRoute('GET', '/api/99food/webhook', ninetyNineFoodController.handleWebhook);
registerRoute('POST', '/api/99food/webhook', ninetyNineFoodController.handleWebhook);
registerRoute('GET', '/api/99food/events', ninetyNineFoodController.listRecentEvents);
registerRoute('POST', '/api/99food/orders/confirm', ninetyNineFoodController.confirmOrderAction);
registerRoute('POST', '/api/99food/orders/ready', ninetyNineFoodController.readyOrderAction);
registerRoute('POST', '/api/99food/orders/dispatch', ninetyNineFoodController.dispatchOrderAction);
registerRoute('POST', '/api/99food/orders/cancel', ninetyNineFoodController.cancelOrderAction);
registerRoute('GET', '/api/99food/orders/details', ninetyNineFoodController.getOrderDetailsAction);
registerRoute('GET', '/api/99food/stores/auth-url', ninetyNineFoodController.getAuthorizationUrlAction);

// ── Integração Oficial CardápioWeb (Partner API v1) ───────────────────────────
const cardapioWebController = require('./src/controllers/cardapioWebController');
registerRoute('GET', '/api/cardapioweb/status', cardapioWebController.checkStatus);
registerRoute('GET', '/api/cardapioweb/webhook', cardapioWebController.handleWebhook);
registerRoute('HEAD', '/api/cardapioweb/webhook', cardapioWebController.handleWebhook);
registerRoute('POST', '/api/cardapioweb/webhook', cardapioWebController.handleWebhook);
registerRoute('GET', '/api/cardapioweb/events', cardapioWebController.listRecentEvents);
registerRoute('GET', '/api/cardapioweb/orders/details', cardapioWebController.getOrderDetailsAction);
registerRoute('POST', '/api/cardapioweb/orders/confirm', cardapioWebController.confirmOrderAction);
registerRoute('POST', '/api/cardapioweb/orders/ready', cardapioWebController.readyOrderAction);
registerRoute('POST', '/api/cardapioweb/orders/finalize', cardapioWebController.finalizeOrderAction);
registerRoute('POST', '/api/cardapioweb/orders/cancel', cardapioWebController.cancelOrderAction);

// ── Handler principal (usado pela Vercel e pelo servidor local) ────────────────
async function requestHandler(req, res) {
  // CORS
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-API-KEY, X-Webhook-Token, X-Financeiro-Pass, X-Insights-Pass, X-Adm-Token');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    return res.end();
  }

  // Helper res.json (compatível com Node http nativo e Vercel Serverless)
  res.json = (statusCodeOrData, data) => {
    let status = 200;
    let payload = statusCodeOrData;
    if (typeof statusCodeOrData === 'number') {
      status = statusCodeOrData;
      payload = data;
    }
    if (!res.headersSent) {
      res.statusCode = status;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      // Anti-cache total para garantir que requisições automáticas do front-end sempre tragam dados frescos
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
      res.setHeader('Surrogate-Control', 'no-store');
    }
    res.end(JSON.stringify(payload));
  };

  const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = parsedUrl.pathname.length > 1 ? parsedUrl.pathname.replace(/\/+$/, '') : parsedUrl.pathname;
  req.query = Object.fromEntries(parsedUrl.searchParams);

  // Parsear body preservando inteiros de 64 bits (19 dígitos da 99Food) ANTES do getter req.body da Vercel
  const bodyDesc = Object.getOwnPropertyDescriptor(req, 'body');
  const hasPreParsedPlainBody = bodyDesc && Object.prototype.hasOwnProperty.call(bodyDesc, 'value') && bodyDesc.value && typeof bodyDesc.value === 'object' && Object.keys(bodyDesc.value).length > 0;

  if (!hasPreParsedPlainBody && (req.method === 'POST' || req.method === 'PUT' || req.method === 'DELETE')) {
    await new Promise((resolve) => {
      let bodyData = '';
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        if (bodyData) {
          req.rawBody = bodyData;
          try {
            const safeData = (bodyData.length > 15 && bodyData.includes('_id'))
              ? bodyData.replace(/"(order_id|app_id|shop_id|event_id)":\s*(\d{15,})/g, '"$1":"$2"')
              : bodyData;
            Object.defineProperty(req, 'body', { value: JSON.parse(safeData), writable: true, configurable: true, enumerable: true });
          } catch (e) {
            try {
              Object.defineProperty(req, 'body', { value: JSON.parse(bodyData), writable: true, configurable: true, enumerable: true });
            } catch (err) {}
          }
        }
        resolve();
      };

      if (req.readableEnded || req.complete) {
        return finish();
      }

      const contentLength = Number(req.headers['content-length'] || 0);
      const bodyTimeoutMs = (pathname === '/api/admin/financeiro/ler-boleto' || contentLength > 50000) ? 15000 : 2000;
      const safetyTimer = setTimeout(finish, bodyTimeoutMs);
      req.on('data', chunk => { bodyData += chunk; });
      req.on('end', () => { clearTimeout(safetyTimer); finish(); });
      req.on('error', () => { clearTimeout(safetyTimer); finish(); });
    });
  }

  // Roteamento
  const routeHandler = routes[req.method] && routes[req.method][pathname];
  if (routeHandler) {
    try {
      return await routeHandler(req, res);
    } catch (err) {
      console.error('❌ Erro no handler:', err);
      return res.json(500, { error: 'Erro interno', message: err.message });
    }
  }

  // Redireciona /financeiro para o portal unificado /gestao (evita páginas duplicadas)
  if (pathname === '/financeiro') {
    res.writeHead(302, { Location: '/gestao' });
    return res.end();
  }

  // Arquivos estáticos e Rotas Amigáveis de Web App
  const publicDir = path.join(__dirname, 'public');

  const friendlyRoutes = {
    '/': 'admin.html',
    '/admin': 'admin.html',
    '/motoboy': 'motoboy.html',
    '/fechamento': 'fechamento.html',
    '/escala': 'fechamento.html',
    '/funcionario': 'funcionario.html',
    '/insights': 'insights.html',
    '/gestao': 'gestao.html',
    '/compras': 'gestao.html',
    '/adm': 'adm.html',
    // '/financeiro' redireciona acima para /gestao
    '/motoboy-teste': 'motoboy-teste.html'
  };

  let targetFile = friendlyRoutes[pathname] || pathname;
  let filePath = path.join(publicDir, targetFile);

  // Se não tiver extensão e existir arquivo .html correspondente
  if (!path.extname(filePath) && fs.existsSync(filePath + '.html')) {
    filePath += '.html';
  }

  if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
    const ext = path.extname(filePath).toLowerCase();
    const mimeTypes = {
      '.html': 'text/html; charset=utf-8',
      '.js': 'text/javascript; charset=utf-8',
      '.css': 'text/css; charset=utf-8',
      '.json': 'application/json; charset=utf-8',
      '.webmanifest': 'application/manifest+json; charset=utf-8',
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.svg': 'image/svg+xml'
    };
    const contentType = mimeTypes[ext] || 'application/octet-stream';

    if (!res.headersSent) {
      const headers = { 'Content-Type': contentType };
      if (targetFile === 'sw.js') {
        headers['Service-Worker-Allowed'] = '/';
        headers['Cache-Control'] = 'no-cache';
      }
      res.writeHead(200, headers);
    }
    return fs.createReadStream(filePath).pipe(res);
  }

  return res.json(404, { error: 'Rota não encontrada', path: pathname });
}

// ── Servidor HTTP local ───────────────────────────────────────────────────────
if (require.main === module) {
  const http = require('node:http');
  const server = http.createServer(requestHandler);
  server.listen(config.PORT, () => {
    console.log(`==================================================`);
    console.log(`🚀 Servidor do Sistema de Rastreamento Iniciado!`);
    console.log(`📍 Painel Cozinha: http://localhost:${config.PORT}/admin.html`);
    console.log(`📱 App Motoboy:    http://localhost:${config.PORT}/motoboy.html`);
    console.log(`🗺️  API Mapa:       http://localhost:${config.PORT}/api/admin/posicoes-mapa`);
    console.log(`🔍 Health Check:   http://localhost:${config.PORT}/api/health`);
    console.log(`==================================================`);
  });
}

// ── Export para Vercel (serverless) ──────────────────────────────────────────
module.exports = requestHandler;
