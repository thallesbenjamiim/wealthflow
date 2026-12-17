// WealthFlow — "Enviar posições": uma imagem (ou texto) com tudo que há na carteira, para mandar a alguém.
// Script clássico: compartilha o escopo global com os demais arquivos de js/ (carregados em ordem pelo index.html).
// O app só monta e mostra; quem envia é sempre você, pelo compartilhar do aparelho.

let _posicoesArquivo = null, _posicoesTexto = '';

// Junta as posições com as cotações de agora. Se faltar qualquer número, dá erro com o motivo:
// quem recebe decide com base nisto, então não vale mandar valor antigo ou incompleto.
async function reunirPosicoes() {
  if (!await carteiraPronta()) return null; // já avisou o motivo
  await Promise.all([loadMarketData(), atualizarBTC()]);
  const rate = parseFloat(lastMarketData?.eurbrl);
  if (!cotacoesAoVivo || !(rate > 0)) throw new Error('As cotações de agora não carregaram.');
  const p = portfolioData;
  const faltam = ATIVOS.filter(a => p[a.key + '_cotas'] > 0 && !(lastMarketData[a.key]?.price > 0)).map(a => a.id);
  if (p.bitcoin > 0 && !btcAoVivo()) faltam.push('Bitcoin');
  if (faltam.length) throw new Error(`Falta a cotação de ${faltam.join(', ')}.`);
  const docs = await loadAportesForEvo().catch(() => null);
  if (!docs) throw new Error('O histórico de aportes não carregou.');
  const inv = computeInvested(docs, rate);

  const item = (nome, lado, sym, valor, custo, detalhes) => ({
    nome, lado, sym, valor, detalhes: detalhes.filter(Boolean),
    eur: sym === 'R$' ? valor / rate : valor,
    dif: custo > 0 ? valor - custo : null, pct: custo > 0 ? (valor - custo) / custo : null
  });
  const itens = [];
  const deCotas = a => {
    const cotas = p[a.key + '_cotas'] || 0, sym = a.moeda === 'BRL' ? 'R$' : '€';
    if (!(cotas > 0)) return;
    const custo = inv[a.id] || 0;
    itens.push(item(a.id, a.lado, sym, p[a.key], custo, [
      `${fmtNum(cotas, Number.isInteger(cotas) ? 0 : a.decCotas || 4)} ${cotas === 1 ? 'cota' : 'cotas'}`,
      custo > 0 && `médio ${sym}${fmtNum(custo / cotas)}`,
      `atual ${sym}${fmtNum(lastMarketData[a.key].price)}`
    ]));
  };
  ATIVOS_BR.forEach(deCotas);
  if (ipcaValor() > 0) {
    const mercado = p.ipca_mercado != null;
    const data = mercado && p.ipca_mercado_data ? ` em ${new Date(p.ipca_mercado_data).toLocaleDateString('pt-BR')}` : '';
    itens.push(item('Tesouro IPCA+', 'br', 'R$', ipcaValor(), mercado ? p.ipca : 0,
      mercado ? [`aplicado R$${fmtNum(p.ipca)}`, `valor de mercado informado${data}`] : ['valor aplicado, sem o rendimento']));
  }
  if (p.selic > 0) itens.push(item('Tesouro Selic', 'br', 'R$', p.selic, 0, ['valor aplicado, sem o rendimento']));
  ATIVOS_INTL.forEach(deCotas);
  if (p.bitcoin > 0) {
    const custo = inv['Bitcoin'] || 0;
    itens.push(item('Bitcoin', 'btc', '€', p.bitcoin * btcPriceEur, custo, [
      `${fmtNum(p.bitcoin, 8)} BTC`, custo > 0 && `médio €${fmtNum(custo / p.bitcoin, 0)}`, `atual €${fmtNum(btcPriceEur, 0)}`]));
  }

  const total = itens.reduce((s, i) => s + i.eur, 0);
  if (!(total > 0)) throw new Error('Ainda não há posições na carteira.');
  itens.forEach(i => { i.peso = i.eur / total; });
  const bolso = totalInvestedEur(inv, rate), div = divisao6040(rate);
  return { itens, total, bolso, rate, div, plano: planoBrPct(), reserva: p.reserva || 0, quando: new Date() };
}

const GRUPOS_POSICOES = [['br', 'Brasil', '#128A5E'], ['intl', 'Internacional', '#2F6FE0'], ['btc', 'Cripto', '#C24E1E']];
const sinalMoeda = (v, sym) => `${v >= 0 ? '+' : '−'}${sym}${fmtNum(Math.abs(v))}`;
const pesoTxt = x => fmtNum(x * 100, 1) + '%';
const dataPosicoes = d => `${d.toLocaleDateString('pt-BR')} às ${d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`;
const divisaoTxt = d => `Brasil ${d.div.brPct}% · Internacional ${d.div.intlPct}% (plano ${d.plano}/${100 - d.plano}, sem contar Bitcoin)`;

function textoPosicoes(d) {
  const linhas = [`Minha carteira em ${dataPosicoes(d.quando)}`, `Câmbio: €1 = R$${fmtNum(d.rate)}${TEST_MODE ? ' · MODO TESTE' : ''}`, '',
    `Vale hoje: €${fmtNum(d.total)} (R$${fmtNum(d.total * d.rate)})`,
    `Do meu bolso: €${fmtNum(d.bolso)}`,
    ...(d.bolso > 0 ? [`Resultado: ${sinalMoeda(d.total - d.bolso, '€')} (${fmtPct((d.total - d.bolso) / d.bolso, 1)})`] : []),
    divisaoTxt(d)];
  GRUPOS_POSICOES.forEach(([lado, nome]) => {
    const doGrupo = d.itens.filter(i => i.lado === lado);
    if (!doGrupo.length) return;
    linhas.push('', `${nome.toUpperCase()} · ${pesoTxt(doGrupo.reduce((s, i) => s + i.peso, 0))}`);
    doGrupo.forEach(i => linhas.push(`${i.nome}: ${i.sym}${fmtNum(i.valor)} · ${i.detalhes.join(' · ')}${i.pct !== null ? ` · resultado ${fmtPct(i.pct, 1)}` : ''} · ${pesoTxt(i.peso)} da carteira`));
  });
  if (d.reserva > 0) linhas.push('', `Reserva de emergência: €${fmtNum(d.reserva)} (fora da carteira)`);
  return linhas.join('\n');
}

// Imagem em fundo claro, larga o bastante para ler no celular sem dar zoom
async function desenharPosicoes(d) {
  await Promise.all([400, 600, 700].map(p => document.fonts.load(`${p} 30px Inter`))).catch(() => {});
  const W = 1080, M = 56, dir = W - M, LINHA = 118;
  const grupos = GRUPOS_POSICOES.map(([lado, nome, cor]) => ({ nome, cor, itens: d.itens.filter(i => i.lado === lado) })).filter(g => g.itens.length);
  const H = 478 + grupos.reduce((s, g) => s + 84 + g.itens.length * LINHA, 0) + (d.reserva > 0 ? 128 : 0) + 104;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const x = c.getContext('2d');
  const COR = { txt: '#14171D', mut: '#5C6472', pos: '#0B7A48', neg: '#C22F2F', linha: '#E3E6EB' };
  const escrever = (t, px, py, tam, peso, cor, alinha = 'left') => {
    x.font = `${peso} ${tam}px Inter, system-ui, sans-serif`; x.fillStyle = cor; x.textAlign = alinha;
    x.fillText(t, px, py);
    return x.measureText(t).width;
  };
  const traco = py => { x.fillStyle = COR.linha; x.fillRect(M, py, W - 2 * M, 2); };

  x.fillStyle = '#FFFFFF'; x.fillRect(0, 0, W, H);
  escrever('Minha carteira', M, 96, 50, 700, COR.txt);
  escrever(`${dataPosicoes(d.quando)} · €1 = R$${fmtNum(d.rate)}${TEST_MODE ? ' · MODO TESTE' : ''}`, M, 142, 28, 400, COR.mut);

  x.fillStyle = '#F3F5F8'; x.beginPath(); x.rect(M, 180, W - 2 * M, 190); x.fill();
  const dif = d.total - d.bolso, terco = (W - 2 * M) / 3;
  [['Vale hoje', `€${fmtNum(d.total)}`, `R$${fmtNum(d.total * d.rate)}`, COR.txt],
   ['Do meu bolso', `€${fmtNum(d.bolso)}`, `R$${fmtNum(d.bolso * d.rate)}`, COR.txt],
   ['Resultado', sinalMoeda(dif, '€'), d.bolso > 0 ? fmtPct(dif / d.bolso, 1) : '', dif >= 0 ? COR.pos : COR.neg]
  ].forEach(([rot, v, sub, cor], i) => {
    const px = M + 28 + i * terco;
    escrever(rot, px, 228, 26, 400, COR.mut);
    escrever(v, px, 282, 40, 700, cor);
    escrever(sub, px, 328, 27, 400, i === 2 ? cor : COR.mut);
  });
  escrever(divisaoTxt(d), M, 428, 28, 400, COR.txt);

  let y = 478;
  grupos.forEach(g => {
    x.fillStyle = g.cor; x.fillRect(M, y + 18, 18, 18);
    escrever(g.nome, M + 32, y + 38, 30, 600, COR.txt);
    escrever(`€${fmtNum(g.itens.reduce((s, i) => s + i.eur, 0))} · ${pesoTxt(g.itens.reduce((s, i) => s + i.peso, 0))}`, dir, y + 38, 28, 600, COR.mut, 'right');
    traco(y + 60);
    y += 84;
    g.itens.forEach((i, n) => {
      const larg = escrever(i.nome, M, y + 34, 34, 600, COR.txt);
      escrever(`${pesoTxt(i.peso)} da carteira`, M + larg + 18, y + 34, 25, 400, COR.mut);
      escrever(`${i.sym}${fmtNum(i.valor)}`, dir, y + 34, 34, 600, COR.txt, 'right');
      escrever(i.detalhes.join(' · '), M, y + 76, 26, 400, COR.mut);
      if (i.pct !== null) escrever(`${sinalMoeda(i.dif, i.sym)} (${fmtPct(i.pct, 1)})`, dir, y + 76, 26, 600, i.dif >= 0 ? COR.pos : COR.neg, 'right');
      y += LINHA;
      if (n < g.itens.length - 1) traco(y - 18);
    });
  });
  if (d.reserva > 0) {
    traco(y);
    escrever('Reserva de emergência', M, y + 52, 32, 600, COR.txt);
    escrever('Fora da carteira: não entra nos totais', M, y + 92, 26, 400, COR.mut);
    escrever(`€${fmtNum(d.reserva)}`, dir, y + 52, 32, 600, COR.txt, 'right');
    y += 128;
  }
  traco(y);
  escrever('Feito no WealthFlow com meus registros e a última cotação. Não é extrato da corretora.', M, y + 56, 23, 400, COR.mut);
  return new Promise((ok, erro) => c.toBlob(b => b ? ok(b) : erro(new Error('A imagem não pôde ser criada.')), 'image/png'));
}

// A imagem fica pronta ANTES do toque em "Enviar": o iPhone só abre o compartilhar direto de um toque
async function abrirPosicoes() {
  const btn = document.getElementById('posBtn');
  if (btn.disabled) return;
  const original = btn.innerHTML;
  btn.disabled = true; btn.textContent = 'Buscando as cotações de agora…';
  try {
    const d = await reunirPosicoes();
    if (!d) return;
    const blob = await desenharPosicoes(d);
    _posicoesTexto = textoPosicoes(d);
    _posicoesArquivo = new File([blob], `minha-carteira-${diaDe(d.quando)}.png`, { type: 'image/png' });
    const img = document.getElementById('pos-img');
    if (img.src) URL.revokeObjectURL(img.src);
    img.src = URL.createObjectURL(blob);
    img.alt = _posicoesTexto;
    const podeEnviar = !!navigator.canShare?.({ files: [_posicoesArquivo] });
    document.getElementById('pos-enviar').textContent = podeEnviar ? 'Enviar imagem' : 'Baixar imagem';
    document.getElementById('pos-modal').hidden = false;
    document.addEventListener('keydown', teclaPosicoes);
    document.getElementById('pos-enviar').focus();
  } catch (e) {
    console.error(e);
    showToast(`⚠️ ${e.message} A imagem não foi gerada — tente de novo daqui a pouco.`);
  } finally {
    btn.disabled = false; btn.innerHTML = original;
  }
}

const teclaPosicoes = e => { if (e.key === 'Escape') fecharPosicoes(); };
function fecharPosicoes() {
  document.getElementById('pos-modal').hidden = true;
  document.removeEventListener('keydown', teclaPosicoes);
  document.getElementById('posBtn').focus();
}

async function enviarPosicoes() {
  if (!navigator.canShare?.({ files: [_posicoesArquivo] })) {
    baixarArquivo(_posicoesArquivo.name, _posicoesArquivo, 'image/png');
    showToast('✓ Imagem baixada');
    return;
  }
  try { await navigator.share({ files: [_posicoesArquivo] }); }
  catch (e) { if (e.name !== 'AbortError') { console.error(e); showToast('❌ O compartilhar não abriu. Segure o dedo na imagem para salvar.'); } }
}

async function copiarPosicoes() {
  try { await navigator.clipboard.writeText(_posicoesTexto); showToast('✓ Texto copiado — é só colar na conversa'); }
  catch (e) { console.error(e); showToast('❌ Não foi possível copiar'); }
}
