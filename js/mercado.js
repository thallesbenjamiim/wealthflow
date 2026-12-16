// WealthFlow — Dados de mercado: câmbio, Selic/IPCA, Bitcoin e cotações ao vivo.
// Script clássico: compartilha o escopo global com os demais arquivos de js/ (carregados em ordem pelo index.html).

// ─────────────────────────────────────────
// MARKET DATA
// ─────────────────────────────────────────
// Valores numéricos dos indicadores — fonte única para os cálculos.
// Os pills mostram texto formatado pt-BR; nunca ler número de volta do textContent.
let marketRates = { eurbrl: null, selic: null, ipca: null, selicEstimada: false, ipcaEstimado: false };
let lastMarketData = null; // última resposta do /market-data — reaplicada quando a carteira é relida do Firebase
function getRate() { return marketRates.eurbrl || 6; }

// Escreve num indicador do topo (se ele existir na tela), com dica opcional ao passar o mouse
function setText(id, txt, title) {
  const e = document.getElementById(id);
  if (!e) return;
  e.textContent = txt;
  if (title) e.title = title;
}

async function fetchCambio() {
  try {
    const r = await fetch('https://economia.awesomeapi.com.br/json/last/EUR-BRL', { signal: AbortSignal.timeout(5000) });
    const d = await r.json();
    const val = parseFloat(d.EURBRL.bid);
    marketRates.eurbrl = val;
    setText('pill-cambio', 'R$' + fmtNum(val));
    return val;
  } catch {
    setText('pill-cambio', '≈R$' + fmtNum(getRate()));
    return getRate();
  }
}

async function fetchSelic() {
  // FALLBACK usado só quando o proxy não traz a Selic (BrasilAPI e BCB fora do ar, ou sem proxy).
  // Valor de referência de out/2026 — o "≈" na tela avisa que é estimativa, não o dado do dia.
  const SELIC_FALLBACK = 13.75;
  marketRates.selic = SELIC_FALLBACK;
  marketRates.selicEstimada = true;
  setText('pill-selic', '≈' + fmtNum(SELIC_FALLBACK) + '%', 'Estimativa — Banco Central indisponível agora');
  return SELIC_FALLBACK;
}

async function fetchIPCA() {
  // FALLBACK usado só quando o proxy não traz o IPCA 12m (ref. out/2026).
  const IPCA_FALLBACK = 4.22;
  marketRates.ipca = IPCA_FALLBACK;
  marketRates.ipcaEstimado = true;
  setText('pill-ipca', '≈' + fmtNum(IPCA_FALLBACK) + '%', 'Estimativa — Banco Central indisponível agora');
  return IPCA_FALLBACK;
}

// Selic formatada para textos: com "≈" quando é a estimativa fixa
function selicLabel() {
  return (marketRates.selicEstimada ? '≈' : '') + fmtNum(marketRates.selic ?? 13.75) + '%';
}

// Última cotação conhecida do Bitcoin. A tela usa a que tiver; a nova é buscada por trás.
let btcPriceEur = null;
let btcVariacao24h = null; // fração (0.01 = +1% em 24h)
let _btcEm = 0, _btcFalhouEm = 0, _btcBusca = null;
const btcAoVivo = () => Date.now() - _btcEm < 10 * 60 * 1000;

// Busca a cotação de agora (null se a API falhar)
function atualizarBTC() {
  if (!_btcBusca) {
    _btcBusca = (async () => {
      try {
        const r = await fetch('https://api.coingecko.com/api/v3/simple/price?ids=bitcoin&vs_currencies=eur&include_24hr_change=true', { signal: AbortSignal.timeout(5000) });
        const btc = r.ok ? (await r.json())?.bitcoin : null;
        const price = btc?.eur;
        if (!(price > 0)) throw new Error('sem dados');
        btcPriceEur = price;
        btcVariacao24h = Number.isFinite(btc.eur_24h_change) ? btc.eur_24h_change / 100 : null;
        _btcEm = Date.now();
        return price;
      } catch {
        _btcFalhouEm = Date.now();
        return null;
      }
    })().finally(() => { _btcBusca = null; });
  }
  return _btcBusca;
}

async function fetchBTCPriceEUR() {
  if (btcPriceEur) return btcPriceEur;
  if (Date.now() - _btcFalhouEm < 30000) return null; // acabou de falhar: não segura a tela de novo
  return atualizarBTC();
}

// Aplica cotações ao vivo aos ativos com cotas registradas.
// Se o valor guardado for bem maior que cotas × preço, existe aporte antigo registrado
// sem quantidade de cotas — avisa em vez de "sumir" com o dinheiro silenciosamente.
function applyLivePrices(md) {
  // Último dividendo por cota realmente pago (ativos da lista única que distribuem — os FIIs)
  ATIVOS_DIVIDENDOS.forEach(a => {
    const div = md[a.key + 'Dividend'];
    if (div?.amount) { divPerShare[a.key] = div.amount; divPerShare[a.key + 'Date'] = div.date; }
  });
  if (!portfolioLoaded) return; // sem a carteira real ainda não há o que atualizar (loadPortfolio reaplica)

  const desatualizados = [];
  ATIVOS.map(a => [a.key, a.id]).forEach(([k, name]) => {
    const q = md[k];
    const cotas = portfolioData[k + '_cotas'];
    if (!q?.price || !cotas) return;
    const novo = cotas * q.price;
    if (portfolioData[k] > novo * 1.15) desatualizados.push(name);
    portfolioData[k + '_preco'] = q.price;
    portfolioData[k] = novo;
  });
  if (desatualizados.length && !window._cotasWarned) {
    window._cotasWarned = true;
    showToast('⚠️ ' + desatualizados.join(' e ') + ' com aportes sem quantidade de cotas — registre as cotas que aparecem na corretora para o valor ao vivo ficar completo.');
  }
}

let cotacoesProntas = false;  // já há cotações (novas ou as últimas salvas) para montar a tela
let cotacoesAoVivo = false;   // a última busca deu certo
let cotacoesFalharam = false; // a última busca falhou
let cotacoesIniciais = null;  // primeira busca, iniciada em startApp antes mesmo do PIN
let _cotacoesEm = 0;

// Ordem de busca: /api na mesma origem (Vercel), depois o server.js local. null se nada responder.
async function buscarCotacoes() {
  const bases = location.protocol.startsWith('http') ? [location.origin + '/api'] : [];
  bases.push('http://localhost:3001');
  for (const base of bases) {
    try {
      const r = await fetch(base + '/market-data', { signal: AbortSignal.timeout(9000) });
      if (r.ok) return await r.json();
    } catch {}
  }
  return null;
}

// Câmbio, Selic e IPCA de uma resposta do /market-data
function mostrarIndicadores(md) {
  if (md.eurbrl) {
    marketRates.eurbrl = parseFloat(md.eurbrl);
    setText('pill-cambio', 'R$' + fmtNum(marketRates.eurbrl));
  }
  if (md.selic) {
    marketRates.selic = parseFloat(md.selic);
    marketRates.selicEstimada = false;
    setText('pill-selic', fmtNum(marketRates.selic) + '%', 'Última taxa informada (BrasilAPI/Banco Central)');
  }
  if (md.ipca12m) {
    marketRates.ipca = parseFloat(md.ipca12m);
    marketRates.ipcaEstimado = false;
    setText('pill-ipca', fmtNum(marketRates.ipca) + '%', 'Última taxa informada (BrasilAPI/Banco Central)');
  }
  document.getElementById('topbarRight')?.classList.remove('pills-loading');
}

async function loadMarketData() {
  // Bitcoin em paralelo: se já há uma cotação na tela, redesenha quando a nova chegar
  atualizarBTC().then(p => { if (p) updateDashboard(getRate()); });

  const md = await buscarCotacoes();
  cotacoesAoVivo = !!md;
  cotacoesFalharam = !md;
  _cotacoesEm = Date.now();
  if (md) {
    lastMarketData = md;
    mostrarIndicadores(md);
    applyLivePrices(md);
    // O que o servidor não trouxe: câmbio direto da fonte; Selic e IPCA pela estimativa fixa
    if (!md.selic) await fetchSelic();
    if (!md.ipca12m) await fetchIPCA();
    if (!md.eurbrl) await fetchCambio();
  } else if (!lastMarketData) {
    await Promise.all([fetchCambio(), fetchSelic(), fetchIPCA()]);
  } // senão, continuam valendo as últimas cotações conhecidas
  cotacoesProntas = true;

  document.getElementById('topbarRight')?.classList.remove('pills-loading');

  const rate = getRate();

  const w0c = document.getElementById('w0-cambio');
  const w0s = document.getElementById('w0-selic');
  const w0b = document.getElementById('w0-brl');
  if (w0c) w0c.textContent = 'R$' + fmtNum(rate);
  if (w0s) w0s.textContent = selicLabel();
  if (w0b) w0b.textContent = 'R$' + fmtNum(profileData.aporteBrEur * rate, 0);

  if (carteiraFresca) mostrarEstadoDados();
  updateDashboard(rate);
}
