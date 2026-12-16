// WealthFlow — Variação do dia e gráfico do patrimônio (valor de cada dia × dinheiro do bolso).
// Script clássico: compartilha o escopo global com os demais arquivos de js/ (carregados em ordem pelo index.html).

// ─────────────────────────────────────────
// VARIAÇÃO DO DIA
// ─────────────────────────────────────────
// Fração que o ativo variou HOJE (0.004 = +0,4%), ou null se ainda não houve negócio hoje: no fim de
// semana, ou antes de a bolsa abrir, a última variação é de outro dia e não pode aparecer como "hoje".
function variacaoDoDia(key) {
  const q = lastMarketData?.[key];
  const pct = parseFloat(q?.change1d);
  if (!q?.time || !Number.isFinite(pct)) return null;
  return new Date(q.time * 1000).toDateString() === new Date().toDateString() ? pct / 100 : null;
}

// Quanto do valor atual veio dessa variação
const ganhoDoDia = (valor, fracao) => fracao === null ? 0 : valor - valor / (1 + fracao);

// Soma em € da variação de hoje de toda a carteira (câmbio, Tesouro e Reserva ficam fora)
function resumoDoDia(rate, btcValueEur) {
  let ganho = 0, tem = false;
  ATIVOS.forEach(a => {
    const v = variacaoDoDia(a.key), valor = portfolioData[a.key] || 0;
    if (v === null || !valor) return;
    tem = true;
    ganho += ganhoDoDia(valor, v) / (a.moeda === 'BRL' ? rate : 1);
  });
  const btc = btcAoVivo() ? btcVariacao24h : null;
  if (btc !== null && btcValueEur > 0) { tem = true; ganho += ganhoDoDia(btcValueEur, btc); }
  return tem ? ganho : null;
}

const fmtPct = (fracao, casas = 2) => `${fracao >= 0 ? '+' : '−'}${fmtNum(Math.abs(fracao) * 100, casas)}%`;

function mostrarVariacaoDoDia(rate, totalEur, btcValueEur) {
  const el = document.getElementById('hero-dia');
  if (!el) return;
  const g = cotacoesAoVivo ? resumoDoDia(rate, btcValueEur) : null;
  el.hidden = g === null;
  if (g === null) return;
  const v = document.getElementById('hero-dia-valor');
  v.textContent = `${g >= 0 ? '+' : '−'}€${fmtNum(Math.abs(g))} (${fmtPct(g / ((totalEur - g) || 1))})`;
  v.className = 'mval ' + (g >= 0 ? 'pl-pos' : 'pl-neg');
}

// ─────────────────────────────────────────
// GRÁFICO DO PATRIMÔNIO
// ─────────────────────────────────────────
const EVO_PERIODOS = { '1m': 1, '6m': 6, '1a': 12, tudo: null };
let evoPeriodo = localStorage.getItem('wf_evo_periodo') || 'tudo';
if (!(evoPeriodo in EVO_PERIODOS)) evoPeriodo = 'tudo';

function setEvoPeriodo(p) {
  evoPeriodo = p;
  localStorage.setItem('wf_evo_periodo', p);
  renderEvolution(_lastTotalEur);
}

const diaDe = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const tempoDe = dia => dataLocalDe(dia).getTime();

// Dinheiro do bolso acumulado, dia a dia (só os dias em que mudou). Caixinha e Reserva não são
// investimento; dividendo é dinheiro gerado pela carteira e desconta — mesma regra do Início.
function serieDoBolso(docs, rate, hoje) {
  const porDia = {};
  docs.forEach(d => {
    if (d.ativo === 'Caixinha' || d.ativo === 'Reserva') return;
    const data = dataLocalDe(d.data);
    if (isNaN(data)) return;
    const v = (parseFloat(d.valor) || 0) / (d.moeda === 'EUR' ? 1 : rate);
    const dia = diaDe(data);
    porDia[dia] = (porDia[dia] || 0) + (d.ativo === 'Dividendo' ? -v : v);
  });
  let soma = 0;
  const serie = Object.keys(porDia).sort().map(dia => ({ dia, v: soma += porDia[dia] }));
  // Hoje usa exatamente o mesmo "investido do seu bolso" do topo
  const final = totalInvestedEur(computeInvested(docs, rate), rate);
  if (serie.length && serie[serie.length - 1].dia >= hoje) serie[serie.length - 1].v = final;
  else serie.push({ dia: hoje, v: final });
  return serie;
}

// Último valor conhecido da série até aquele dia (null antes do primeiro)
function valorAte(serie, dia) {
  let r = null;
  for (const p of serie) { if (p.dia > dia) break; r = p.v; }
  return r;
}

// Marcas "redondas" do eixo (1, 2, 2,5 ou 5 × 10ⁿ)
function marcasDoEixo(min, max) {
  const bruto = (max - min) / 3 || 1, base = Math.pow(10, Math.floor(Math.log10(bruto)));
  const passo = [1, 2, 2.5, 5, 10].map(m => m * base).find(p => p >= bruto);
  const r = [];
  for (let v = Math.ceil(min / passo) * passo; v <= max + passo * 1e-6; v += passo) r.push(v);
  return r;
}

async function renderEvolution(totalEur) {
  _lastTotalEur = totalEur;
  const sel = document.getElementById('evo-select');
  if (sel && sel.value !== 'total') return onEvoChange(); // há um ativo escolhido: redesenha o dele

  const caixa = document.getElementById('evo-total');
  if (!caixa) return;
  document.getElementById('evo-ativo').hidden = true;
  document.querySelectorAll('.evo-per').forEach(b => {
    b.hidden = false;
    b.classList.toggle('active', b.dataset.per === evoPeriodo);
    b.setAttribute('aria-pressed', b.dataset.per === evoPeriodo);
  });
  caixa.hidden = false;
  const nota = document.getElementById('evo-note');

  const docs = await loadAportesForEvo().catch(() => null);
  if (sel && sel.value !== 'total') return; // trocou enquanto esperava
  if (!docs) { caixa.innerHTML = '<div class="empty-state">O histórico de aportes não carregou — o gráfico volta quando a conexão voltar.</div>'; nota.textContent = ''; return; }
  if (!docs.length) { caixa.innerHTML = '<div class="empty-state">O gráfico começa com o seu primeiro aporte.</div>'; nota.textContent = ''; return; }

  const hoje = diaDe(new Date());
  const bolso = serieDoBolso(docs, getRate(), hoje);
  const guardados = _patrimonio.filter(p => p.dia < hoje).map(p => ({ dia: p.dia, v: p.eur }));
  const valor = [...guardados, { dia: hoje, v: totalEur }];

  // Recorte do período
  const meses = EVO_PERIODOS[evoPeriodo];
  let inicio = bolso[0].dia < valor[0].dia ? bolso[0].dia : valor[0].dia;
  if (meses) { const d = new Date(); d.setMonth(d.getMonth() - meses); if (diaDe(d) > inicio) inicio = diaDe(d); }
  if (inicio >= hoje) { const d = new Date(); d.setDate(d.getDate() - 1); inicio = diaDe(d); }
  const vis = valor.filter(p => p.dia >= inicio);
  const antes = valorAte(bolso, inicio);
  const visBolso = [...(antes !== null ? [{ dia: inicio, v: antes }] : []), ...bolso.filter(p => p.dia > inicio)];

  // Geometria: o desenho usa a largura real da tela, para o texto não esticar
  const W = Math.max(280, caixa.clientWidth || 600), H = 190, topo = 10, base = 24, esq = 4, dir = 8;
  const todos = [...vis, ...visBolso].map(p => p.v);
  let min = Math.min(...todos), max = Math.max(...todos);
  const folga = (max - min) * 0.08 || Math.max(1, max * 0.05);
  min = Math.max(0, min - folga); max += folga;
  const t0 = tempoDe(inicio), t1 = tempoDe(hoje);
  const marcas = marcasDoEixo(min, max);
  const rotulo = v => '€' + fmtNum(v, 0);
  const margem = esq + Math.max(...marcas.map(m => rotulo(m).length), 2) * 7 + 6;
  const x = dia => margem + (tempoDe(dia) - t0) / (t1 - t0) * (W - margem - dir);
  const y = v => topo + (max - v) / (max - min) * (H - topo - base);
  const n = v => v.toFixed(1);

  const linha = vis.map((p, i) => `${i ? 'L' : 'M'}${n(x(p.dia))} ${n(y(p.v))}`).join(' ');
  // Em degraus: o dinheiro entra no dia do aporte, não aos poucos
  let degraus = `M${n(x(visBolso[0].dia))} ${n(y(visBolso[0].v))}`;
  visBolso.slice(1).forEach(p => { degraus += ` H${n(x(p.dia))} V${n(y(p.v))}`; });

  const umMes = t1 - t0 < 62 * 864e5;
  const fmtEixo = t => new Date(t).toLocaleDateString('pt-BR', umMes ? { day: '2-digit', month: 'short' } : { month: 'short', year: '2-digit' }).replace(/\./g, '').replace(/ de /g, ' ');
  const ult = vis[vis.length - 1];

  caixa.innerHTML = `
    <div class="evo-legenda">
      <span><i class="evo-traco evo-traco-valor"></i>Vale <strong class="mval">${rotulo(totalEur)}</strong></span>
      <span><i class="evo-traco evo-traco-bolso"></i>Do seu bolso <strong class="mval">${rotulo(bolso[bolso.length - 1].v)}</strong></span>
    </div>
    <div class="evo-plot" id="evo-plot" tabindex="0" role="img" aria-label="Gráfico do valor da carteira e do dinheiro do seu bolso. Use as setas para percorrer os dias; os valores também estão na tabela por mês.">
      <svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" aria-hidden="true">
        ${marcas.map(m => `<line class="evo-grade" x1="${margem}" x2="${W - dir}" y1="${n(y(m))}" y2="${n(y(m))}"/><text class="evo-eixo mval" x="${margem - 8}" y="${n(y(m) + 4)}" text-anchor="end">${rotulo(m)}</text>`).join('')}
        <text class="evo-eixo" x="${margem}" y="${H - 5}">${fmtEixo(t0)}</text>
        <text class="evo-eixo" x="${(margem + W - dir) / 2}" y="${H - 5}" text-anchor="middle">${fmtEixo((t0 + t1) / 2)}</text>
        <text class="evo-eixo" x="${W - dir}" y="${H - 5}" text-anchor="end">hoje</text>
        <path class="evo-linha-bolso" d="${degraus}"/>
        <path class="evo-linha-valor" d="${linha}"/>
        <circle class="evo-ponto" cx="${n(x(ult.dia))}" cy="${n(y(ult.v))}" r="4.5"/>
        <g id="evo-mira" visibility="hidden"><line class="evo-mira" y1="${topo}" y2="${H - base}"/><circle class="evo-ponto" r="4.5"/></g>
      </svg>
      <div class="evo-dica" id="evo-dica" hidden></div>
    </div>`;

  nota.textContent = (guardados.length
    ? `A linha azul usa o valor guardado uma vez por dia desde ${dataLocalDe(guardados[0].dia).toLocaleDateString('pt-BR')}; o último ponto é o valor de agora.`
    : 'O app guarda o valor da carteira uma vez por dia. Ainda não há dias guardados, por isso só aparece o ponto de hoje: a linha azul se forma a partir do primeiro registro.')
    + ' A linha amarela é o dinheiro que saiu do seu bolso, já descontados os dividendos; aportes em reais usam o câmbio de hoje.';
  montarTabelaEvolucao(valor, bolso);
  ligarMira({ dias: [...new Set([...vis, ...visBolso].map(p => p.dia))].sort(), x, y, valor: vis, bolso: visBolso, W });
}

// Mira: mostra os valores do dia mais próximo do dedo, do mouse ou das setas do teclado
function ligarMira({ dias, x, y, valor, bolso, W }) {
  const plot = document.getElementById('evo-plot'), mira = document.getElementById('evo-mira'), dica = document.getElementById('evo-dica');
  const doValor = Object.fromEntries(valor.map(p => [p.dia, p.v]));
  let atual = dias.length - 1;
  const mostrar = i => {
    atual = i;
    const dia = dias[i], px = x(dia), v = doValor[dia], b = valorAte(bolso, dia);
    const [l, c] = mira.children;
    l.setAttribute('x1', px); l.setAttribute('x2', px);
    c.setAttribute('visibility', v === undefined ? 'hidden' : 'inherit');
    if (v !== undefined) { c.setAttribute('cx', px); c.setAttribute('cy', y(v)); }
    mira.setAttribute('visibility', 'visible');
    const item = (classe, val, nome) => `<div><i class="evo-traco ${classe}"></i><strong class="mval">€${fmtNum(val)}</strong> ${nome}</div>`;
    dica.innerHTML = `<div class="evo-dica-dia">${dataLocalDe(dia).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short', year: 'numeric' })}</div>`
      + (v !== undefined ? item('evo-traco-valor', v, 'valia') : '') + (b !== null ? item('evo-traco-bolso', b, 'do bolso') : '');
    dica.hidden = false;
    // Ao lado da mira, nunca por cima do ponto
    const larg = dica.offsetWidth;
    dica.style.left = Math.max(0, px + 12 + larg <= W ? px + 12 : px - 12 - larg) + 'px';
  };
  const esconder = () => { mira.setAttribute('visibility', 'hidden'); dica.hidden = true; };
  const seguir = e => {
    const px = e.clientX - plot.getBoundingClientRect().left;
    let melhor = 0;
    dias.forEach((d, i) => { if (Math.abs(x(d) - px) < Math.abs(x(dias[melhor]) - px)) melhor = i; });
    mostrar(melhor);
  };
  plot.onpointerdown = plot.onpointermove = seguir;
  plot.onpointerleave = plot.onpointercancel = plot.onblur = esconder;
  plot.onkeydown = e => {
    if (e.key === 'Escape') return esconder();
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    mostrar(dica.hidden ? atual : Math.min(dias.length - 1, Math.max(0, atual + (e.key === 'ArrowLeft' ? -1 : 1))));
  };
}

// Os mesmos números em tabela: o fim de cada um dos últimos 12 meses
function montarTabelaEvolucao(valor, bolso) {
  const el = document.getElementById('evo-tabela');
  if (!el) return;
  const linhas = [];
  for (let i = 0; i < 12; i++) {
    const mes = currentMonthKey(-i), fim = mes + '-31';
    const b = valorAte(bolso, fim);
    if (b === null) break;
    const doMes = valor.filter(p => p.dia.slice(0, 7) === mes).pop();
    const [a, m] = mes.split('-').map(Number);
    linhas.push(`<tr><td>${new Date(a, m - 1, 1).toLocaleDateString('pt-BR', { month: 'short', year: 'numeric' }).replace(/\./g, '').replace(/ de /g, ' ')}</td><td class="mval">€${fmtNum(b)}</td><td class="mval">${doMes ? '€' + fmtNum(doMes.v) : '—'}</td></tr>`);
  }
  el.innerHTML = `<table class="tax-table"><thead><tr><th>Fim do mês</th><th>Do seu bolso</th><th>Valia</th></tr></thead><tbody>${linhas.join('')}</tbody></table>`;
}

// Girar o celular ou redimensionar a janela: redesenha na largura nova
let _evoResize = null;
window.addEventListener('resize', () => {
  clearTimeout(_evoResize);
  _evoResize = setTimeout(() => {
    if (portfolioLoaded && cotacoesProntas && document.getElementById('page-dashboard').classList.contains('active')) renderEvolution(_lastTotalEur);
  }, 200);
});
