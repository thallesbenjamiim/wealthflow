// WealthFlow — Evolução dos dividendos: quanto entrou em cada mês e o que mudou de um mês para o outro.
// Script clássico: compartilha o escopo global com os demais arquivos de js/ (carregados em ordem pelo index.html).
// Só usa os registros "Dividendo recebido" do histórico; cada um conta no mês em que foi registrado.

let divMesEscolhido = null; // mês tocado no gráfico (null = o último mês completo)
let _divDocs = null;         // histórico usado no último desenho, para redesenhar ao tocar

const mesVizinho = (mes, n) => {
  const [a, m] = mes.split('-').map(Number), d = new Date(a, m - 1 + n, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};
const nomeMes = (mes, opcoes) => {
  const [a, m] = mes.split('-').map(Number);
  return new Date(a, m - 1, 1).toLocaleDateString('pt-BR', opcoes).replace('.', '');
};

// [{ mes, valor, estado }] do primeiro registro até hoje, sem pular meses. Estado do mês atual:
// 'aguardando' (nada registrado) ou 'parcial' (falta parte do estimado), para não parecer uma queda.
function dividendosPorMes(docs, rate) {
  const soma = {};
  (docs || []).forEach(d => {
    const mes = d.ativo === 'Dividendo' ? monthKeyOf(d.data) : '';
    if (mes) soma[mes] = (soma[mes] || 0) + (parseFloat(d.valor) || 0) * (d.moeda === 'EUR' ? rate : 1);
  });
  const primeiro = Object.keys(soma).sort()[0], atual = currentMonthKey();
  if (!primeiro) return [];
  const meses = [];
  for (let mes = primeiro; mes <= atual; mes = mesVizinho(mes, 1)) meses.push({ mes, valor: soma[mes] || 0, estado: 'completo' });
  const ult = meses[meses.length - 1];
  if (ult?.mes === atual) {
    let dispensado = null;
    try { dispensado = localStorage.getItem('wf_div_ok'); } catch {}
    ult.estimado = ATIVOS_DIVIDENDOS.reduce((s, a) => s + cotasComDireito(a, docs, atual).cotas * (divPerShare[a.key] || 0), 0);
    if (!ult.valor) ult.estado = 'aguardando';
    // Os FIIs pagam dia 14–15: do dia 20 em diante o que está registrado é o mês inteiro
    else if (dispensado !== atual && new Date().getDate() < 20 && ult.estimado - ult.valor > ult.estimado * 0.05) ult.estado = 'parcial';
  }
  return meses;
}

// Diferença para o mês anterior; null quando não há com o que comparar
function variacaoDividendo(meses, i) {
  const m = meses[i], ant = meses[i - 1];
  if (!m || m.estado !== 'completo' || !m.valor || !ant?.valor) return null;
  return { dif: m.valor - ant.valor, pct: (m.valor - ant.valor) / ant.valor, ant };
}

// Por que mudou: quanto veio de ter mais cotas e quanto do valor pago por cota. O app não guarda o
// dividendo antigo de cada FII, então pesa as cotas pelo último valor pago — por isso "cerca de".
function motivoDaVariacao(docs, m, v) {
  const cotas = mes => ATIVOS_DIVIDENDOS.map(a => cotasComDireito(a, docs, mes).cotas);
  const antes = cotas(v.ant.mes), agora = cotas(m.mes);
  if (Math.abs(v.dif) < 0.005) return 'Mesmo valor do mês anterior.';
  if (antes.every((c, i) => Math.abs(c - agora[i]) < 1e-6)) return `Você tinha as mesmas cotas: os FIIs pagaram ${v.dif > 0 ? 'mais' : 'menos'} por cota.`;
  const peso = lista => lista.reduce((s, c, i) => s + c * (divPerShare[ATIVOS_DIVIDENDOS[i].key] || 0), 0);
  if (!(peso(antes) > 0)) return '';
  const porCotas = v.ant.valor * (peso(agora) / peso(antes) - 1), porPagamento = v.dif - porCotas;
  // Sobra grande demais para ser só variação de dividendo: a estimativa não serve (registro fora do mês, por exemplo)
  if (Math.abs(porPagamento) > (v.ant.valor + porCotas) * 0.3) return porCotas ? `Você também tinha ${porCotas > 0 ? 'mais' : 'menos'} cotas do que no mês anterior.` : '';
  const sinal = x => `${x >= 0 ? '+' : '−'}R$${fmtNum(Math.abs(x))}`;
  return `Por ter ${porCotas >= 0 ? 'mais' : 'menos'} cotas: cerca de ${sinal(porCotas)}. Pelo valor pago por cota: cerca de ${sinal(porPagamento)}.`;
}

const seloVariacao = v => `<span class="${v.dif >= 0 ? 'pl-pos' : 'pl-neg'}">${v.dif >= 0 ? '+' : '−'}<span class="mval">R$${fmtNum(Math.abs(v.dif))}</span> (${fmtPct(v.pct, 0)})</span>`;

function escolherMesDividendo(mes) {
  divMesEscolhido = mes;
  renderDividendos(_divDocs, getRate());
  document.querySelector(`#div-evolucao .div-barra[data-mes="${mes}"]`)?.focus({ preventScroll: true });
}

// Bloco da Carteira
function renderDividendos(docs, rate) {
  const el = document.getElementById('div-evolucao'), tabela = document.getElementById('div-tabela');
  if (!el) return;
  _divDocs = docs;
  tabela.innerHTML = '';
  if (!docs) { el.innerHTML = '<div class="empty-state">O histórico não carregou — o gráfico volta quando a conexão voltar.</div>'; return; }
  const meses = dividendosPorMes(docs, rate);
  if (!meses.length) { el.innerHTML = '<div class="empty-state">O gráfico começa com o primeiro dividendo registrado.</div>'; return; }

  const vis = meses.slice(-12);
  const ultimoCompleto = [...vis].reverse().find(m => m.estado === 'completo' && m.valor) || vis[vis.length - 1];
  const sel = vis.find(m => m.mes === divMesEscolhido) || ultimoCompleto;
  const v = variacaoDividendo(meses, meses.indexOf(sel));

  let linha, motivo = '';
  if (sel.estado === 'aguardando') linha = `Aguardando o registro${sel.estimado ? ` · estimado <span class="mval">R$${fmtNum(sel.estimado)}</span>` : ''}`;
  else if (sel.estado === 'parcial') linha = `Registrado até agora · estimado <span class="mval">R$${fmtNum(sel.estimado)}</span>`;
  else if (v) { linha = `${seloVariacao(v)} em relação a ${nomeMes(v.ant.mes, { month: 'long' })}`; motivo = motivoDaVariacao(docs, sel, v); }
  else if (!sel.valor) linha = 'Nenhum dividendo registrado neste mês';
  else linha = meses.indexOf(sel) === 0 ? 'Primeiro mês com dividendo registrado' : 'Sem registro no mês anterior para comparar';

  const max = Math.max(...vis.map(m => Math.max(m.valor, m.estado === 'completo' ? 0 : m.estimado || 0)), 0.01);
  const rotulos = vis.length <= 6;
  el.innerHTML = `
    <div class="div-destaque" aria-live="polite">
      <div class="mc-label">${nomeMes(sel.mes, { month: 'long', year: 'numeric' })}</div>
      <div class="div-valor mval">${sel.estado === 'aguardando' ? '—' : 'R$' + fmtNum(sel.valor)}</div>
      <div class="div-linha">${linha}</div>
      ${motivo ? `<div class="div-motivo mval">${motivo}</div>` : ''}
    </div>
    <div class="div-barras" role="group" aria-label="Dividendos por mês. Escolha um mês para ver os detalhes.">
      ${vis.map(m => {
        const alt = x => Math.max(x > 0 ? 2 : 0, x / max * 100).toFixed(1);
        const falta = m.estado !== 'completo' && m.estimado > m.valor;
        const texto = m.estado === 'aguardando' ? 'aguardando' : 'R$' + fmtNum(m.valor);
        return `<button type="button" class="div-barra" data-mes="${m.mes}" aria-pressed="${m === sel}" aria-label="${nomeMes(m.mes, { month: 'long', year: 'numeric' })}: ${texto}" onclick="escolherMesDividendo('${m.mes}')">
          <span class="div-area">${falta ? `<span class="div-previsto" style="height:${alt(m.estimado)}%"></span>` : ''}<span class="div-cheia" style="height:${alt(m.valor)}%">${rotulos && m.valor ? `<span class="div-rotulo mval">${fmtNum(m.valor)}</span>` : ''}</span></span>
          <span class="div-mes">${nomeMes(m.mes, { month: 'short' })}</span>
        </button>`;
      }).join('')}
    </div>
    ${vis.some(m => m.estado !== 'completo') ? '<div class="div-legenda"><span class="div-chave"></span>Tracejado: estimado, ainda não registrado</div>' : ''}`;

  let acumulado = 0;
  const linhas = meses.map(m => `<tr><td>${nomeMes(m.mes, { month: 'short', year: 'numeric' }).replace(/ de /g, ' ')}</td><td class="mval">${m.estado === 'aguardando' ? 'aguardando' : 'R$' + fmtNum(m.valor)}</td><td class="mval">R$${fmtNum(acumulado += m.valor)}</td></tr>`);
  tabela.innerHTML = `<table class="tax-table"><thead><tr><th>Mês</th><th>Recebido</th><th>Acumulado</th></tr></thead><tbody>${linhas.reverse().join('')}</tbody></table>`;
}

// Média dos meses completos, contando os que ficaram sem registro
function mediaDividendos(docs, rate) {
  const completos = dividendosPorMes(docs, rate).filter(m => m.estado === 'completo');
  return completos.length ? completos.reduce((s, m) => s + m.valor, 0) / completos.length : null;
}

// Linha do Início: o último mês completo e se subiu ou caiu
function mostrarDividendosNoInicio(docs, rate) {
  const el = document.getElementById('hero-div');
  if (!el) return;
  const meses = dividendosPorMes(docs, rate);
  const i = meses.map(m => m.estado === 'completo' && m.valor > 0).lastIndexOf(true);
  el.hidden = i < 0;
  if (i < 0) return;
  const v = variacaoDividendo(meses, i);
  document.getElementById('hero-div-rotulo').textContent = 'Dividendos de ' + nomeMes(meses[i].mes, { month: 'long' });
  document.getElementById('hero-div-valor').innerHTML = `<span class="mval">R$${fmtNum(meses[i].valor)}</span>${v ? ` <span class="${v.dif >= 0 ? 'pl-pos' : 'pl-neg'}">${fmtPct(v.pct, 0)}</span>` : ''}`;
}

function abrirDividendos() {
  divMesEscolhido = null;
  showPage('carteira');
  if (_divDocs) renderDividendos(_divDocs, getRate());
  document.getElementById('div-card').scrollIntoView({ block: 'start' });
}
