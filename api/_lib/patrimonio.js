// Guarda o valor da carteira uma vez por dia (chamado por api/cron-notify.js, só em produção).
// Um documento por ano em patrimonio/<ano>, com { dias: { 'AAAA-MM-DD': { eur, bolso, cambio } } }:
// o app lê anos inteiros com uma única leitura.
const { ATIVOS, valorDaCarteiraEur, investidoPorAtivo, totalDoBolsoEur } = require('../../js/ativos.js');
const { yahooQuote } = require('../market-data');

async function precoBitcoinEur() {
  const q = await yahooQuote('BTC-EUR').catch(() => null);
  if (q?.price > 0) return q.price;
  try {
    const r = await fetch('https://api.coingecko.com/api/v3/simple/price?ids=bitcoin&vs_currencies=eur', { signal: AbortSignal.timeout(5000) });
    return r.ok ? (await r.json())?.bitcoin?.eur || null : null;
  } catch { return null; }
}

// Valor do dia com as cotações recebidas. Dá erro se faltar qualquer cotação: é melhor um dia
// sem registro (o gráfico liga os pontos vizinhos) do que um valor errado guardado para sempre.
function calcularDia(carteira, aportes, md, btcEur) {
  const cambio = parseFloat(md.eurbrl);
  if (!(cambio > 0)) throw new Error('sem câmbio');
  const p = { ...carteira };
  ATIVOS.forEach(a => {
    const cotas = p[a.key + '_cotas'] || 0;
    if (!cotas) return;
    const preco = md[a.key]?.price;
    if (!(preco > 0)) throw new Error('sem cotação de ' + a.id);
    p[a.key] = cotas * preco;
  });
  if ((p.bitcoin || 0) > 0 && !(btcEur > 0)) throw new Error('sem cotação do Bitcoin');
  const arred = v => Math.round(v * 100) / 100;
  return {
    eur: arred(valorDaCarteiraEur(p, cambio, btcEur)),
    bolso: arred(totalDoBolsoEur(investidoPorAtivo(aportes, p, cambio), p, cambio)),
    cambio
  };
}

async function guardarPatrimonio(db, dia, carteira, md) {
  const snap = await db.collection('aportes').get();
  const aportes = snap.docs.map(d => d.data()).filter(d => d.tipo !== 'ajuste');
  const btc = (carteira.bitcoin || 0) > 0 ? await precoBitcoinEur() : null;
  const valor = calcularDia(carteira, aportes, md, btc);
  await db.collection('patrimonio').doc(dia.slice(0, 4)).set({ dias: { [dia]: valor } }, { merge: true });
  return valor;
}

module.exports = { guardarPatrimonio, calcularDia };
