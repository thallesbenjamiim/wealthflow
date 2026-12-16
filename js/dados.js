// WealthFlow — Dados do usuário: carga em paralelo, últimos números salvos no aparelho e histórico em memória.
// Script clássico: compartilha o escopo global com os demais arquivos de js/ (carregados em ordem pelo index.html).
//
// Regras deste arquivo:
// - A tela pode mostrar os ÚLTIMOS NÚMEROS salvos no aparelho enquanto os novos chegam (com o aviso
//   "atualizando"), mas nada é gravado a partir deles: registrar, editar, excluir e conferir esperam
//   a carteira do Firebase (carteiraPronta) e gravam em transação.
// - Se o histórico não carregar, as funções daqui dão ERRO em vez de devolver lista vazia: com a
//   lista vazia o app acharia que nada foi aportado e mostraria um lucro falso.

const CARTEIRA_BASE = { ...portfolioData }; // valores iniciais do código, antes de qualquer dado real

// ─────────────────────────────────────────
// HISTÓRICO DE APORTES — uma leitura só, usada por todas as telas
// ─────────────────────────────────────────
let _aportes = null;         // documentos do Firebase (com _id), do mais recente para o mais antigo
let _aportesEm = 0;          // quando foram lidos
let _aportesBusca = null;    // leitura em andamento (quem pedir junto espera a mesma)
let _aportesVersao = 0;      // muda a cada gravação: uma leitura iniciada antes dela é descartada
let _aportesFalhouEm = 0;
const APORTES_VALIDADE = 5 * 60 * 1000;

async function buscarAportes() {
  if (!_aportesBusca) {
    const versao = _aportesVersao;
    const ler = async () => {
      // "FromServer": sem internet, a leitura comum devolveria uma lista VAZIA em vez de dar erro
      const { collection, getDocsFromServer, query, orderBy } = window._dbFns;
      const snap = await getDocsFromServer(query(collection(window._db, 'aportes'), orderBy('timestamp', 'desc')));
      return snap.docs.map(d => ({ ...d.data(), _id: d.id }));
    };
    const pedido = ler().finally(() => { if (_aportesBusca === pedido) _aportesBusca = null; })
      .then(docs => versao === _aportesVersao ? docs : buscarAportes());
    _aportesBusca = pedido;
  }
  return _aportesBusca;
}

function guardarAportes(docs) {
  _aportes = docs;
  if (docs) { _aportesEm = Date.now(); _aportesFalhouEm = 0; }
  else _aportesFalhouEm = Date.now();
}

// Valor da carteira guardado uma vez por dia pelo servidor (api/cron-notify.js): [{ dia, eur }], em ordem.
// O app só lê. Se a leitura falhar, continua com o que já tinha — o gráfico não é essencial.
let _patrimonio = [];
async function buscarPatrimonio() {
  try {
    const { collection, getDocsFromServer } = window._dbFns;
    const snap = await getDocsFromServer(collection(window._db, 'patrimonio'));
    _patrimonio = snap.docs.flatMap(d => Object.entries(d.data().dias || {}))
      .filter(([, v]) => v && v.eur > 0)
      .map(([dia, v]) => ({ dia, eur: v.eur }))
      .sort((a, b) => a.dia < b.dia ? -1 : 1);
  } catch (e) { console.error('patrimônio:', e); }
}

// Chamar depois de qualquer gravação no histórico
function invalidarAportes() {
  _aportesVersao++;
  _aportesBusca = null;
  _aportes = null;
  _aportesFalhouEm = 0;
}

// Modo teste: mistura os aportes de teste e as edições/exclusões simuladas
function comTeste(docs) {
  if (!TEST_MODE) return docs;
  return [...testAportes.filter(d => !d._excluido), ...docs]
    .filter(d => !testOverrides[d._id]?.excluido)
    .map(d => testOverrides[d._id]?.dados ? { ...d, ...testOverrides[d._id].dados } : d)
    .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0)); // mesma ordem do Firebase
}

// Histórico completo, do mais recente para o mais antigo. Dá erro se não carregar.
async function obterHistorico() {
  if (!_aportes) {
    // Logo após uma falha não insiste a cada tela: o botão "Tentar de novo" refaz tudo
    if (Date.now() - _aportesFalhouEm < 30000) throw new Error('Histórico de aportes indisponível');
    try { guardarAportes(await buscarAportes()); }
    catch (e) { _aportesFalhouEm = Date.now(); throw e; }
  }
  return comTeste(_aportes);
}

// Só os aportes de dinheiro (sem os ajustes de conferência, que têm valor 0), do mais antigo
// para o mais recente. Dá erro se não carregar.
async function loadAportesForEvo() {
  return (await obterHistorico()).filter(d => d.tipo !== 'ajuste').reverse();
}

// ─────────────────────────────────────────
// ÚLTIMOS NÚMEROS — cópia local para a tela abrir na hora
// ─────────────────────────────────────────
const ULTIMOS_KEY = TEST_MODE ? 'wf_ultimos_numeros_teste' : 'wf_ultimos_numeros';
const ULTIMOS_VERSAO = 1; // mude se o formato mudar: a cópia antiga é ignorada
let ultimosNumerosEm = 0; // data da cópia que está na tela (0 = nenhuma)

function restaurarUltimosNumeros() {
  if (portfolioLoaded) return;
  try {
    const u = JSON.parse(localStorage.getItem(ULTIMOS_KEY));
    if (!u || u.v !== ULTIMOS_VERSAO || !u.carteira || !Array.isArray(u.aportes) || !u.cotacoes) return;
    profileData = { ...profileData, ...u.perfil };
    refreshDerivedFromProfile();
    portfolioData = { ...CARTEIRA_BASE, ...u.carteira };
    _aportes = u.aportes;
    if (Array.isArray(u.patrimonio)) _patrimonio = u.patrimonio;
    if (!btcPriceEur && u.btc) btcPriceEur = u.btc;
    portfolioLoaded = true;
    ultimosNumerosEm = u.em;
    if (!lastMarketData) {
      lastMarketData = u.cotacoes;
      mostrarIndicadores(u.cotacoes);
      cotacoesProntas = true;
    }
    applyLivePrices(lastMarketData);
    updateDashboard(getRate());
    renderAlertas();
  } catch (e) { console.error('últimos números:', e); }
}

// Só guarda um conjunto completo e atual — nunca uma mistura de dado novo com antigo
function salvarUltimosNumeros() {
  if (!carteiraFresca || !perfilFresco || !cotacoesAoVivo || !_aportes) return;
  if (TEST_MODE && (testAportes.length || Object.keys(testOverrides).length)) return;
  try {
    localStorage.setItem(ULTIMOS_KEY, JSON.stringify({
      v: ULTIMOS_VERSAO, em: Date.now(), perfil: profileData, carteira: portfolioData,
      aportes: _aportes, patrimonio: _patrimonio, cotacoes: lastMarketData, btc: btcPriceEur
    }));
  } catch {}
}

// ─────────────────────────────────────────
// CARGA — perfil, carteira e histórico ao mesmo tempo
// ─────────────────────────────────────────
let carteiraFresca = false; // a carteira em memória veio do Firebase nesta sessão
let perfilFresco = TEST_MODE;
let _carga = null;

function carregarDados() {
  if (!_carga) {
    _carga = (async () => {
      const perfilEraVelho = !perfilFresco;
      mostrarEstadoDados(true);
      await loadPortfolio(loadProfile().then(refreshDerivedFromProfile));
      const ativa = id => document.getElementById('page-' + id)?.classList.contains('active');
      if (ativa('aportar')) {
        renderAporteGuide();
        if (!document.querySelector('.history-item.editing')) loadHistorico();
      }
      if (ativa('perfil') && perfilEraVelho) preencherPerfil();
    })().finally(() => { _carga = null; mostrarEstadoDados(); });
  }
  return _carga;
}

// Botão "Tentar de novo" do Início
async function tentarDeNovo() {
  _aportesFalhouEm = 0;
  await Promise.allSettled([loadMarketData(), carregarDados()]);
  renderAlertas();
}

// Antes de gravar qualquer coisa: espera a carteira do Firebase e o câmbio do dia
async function carteiraPronta() {
  await cotacoesIniciais;
  if (_carga) await _carga;
  if (TEST_MODE) return true;
  if (!carteiraFresca) await carregarDados();
  if (!carteiraFresca) showToast('❌ Sua carteira ainda não carregou — verifique a conexão. Nada foi salvo.');
  return carteiraFresca;
}

// Aviso discreto no Início: de quando são os números quando eles não são os de agora
function mostrarEstadoDados(carregando = !!_carga) {
  const el = document.getElementById('hero-atualizacao');
  if (!el) return;
  const quando = ultimosNumerosEm
    ? new Date(ultimosNumerosEm).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';
  let txt = '', erro = true;
  if (carregando) { erro = false; if (!carteiraFresca && quando) txt = `Atualizando… números de ${quando}`; }
  else if (!carteiraFresca) txt = quando ? `Sem conexão com seus dados — números de ${quando}.` : 'Não foi possível carregar sua carteira.';
  else if (!_aportes && _aportesFalhouEm) txt = 'O histórico de aportes não carregou — resultado indisponível.';
  else if (cotacoesFalharam) txt = 'Cotações de agora indisponíveis — usando as últimas conhecidas.';
  else if (!cotacoesAoVivo && quando) { erro = false; txt = 'Atualizando cotações…'; }
  el.hidden = !txt;
  el.classList.toggle('erro', erro);
  el.innerHTML = txt ? `<span>${txt}</span>${erro ? '<button type="button" onclick="tentarDeNovo()">Tentar de novo</button>' : ''}` : '';
}
