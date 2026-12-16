// WealthFlow — Insight do dia e análise da carteira com IA; resumo do mês montado pelo app.
// Script clássico: compartilha o escopo global com os demais arquivos de js/ (carregados em ordem pelo index.html).
// O app acompanha a carteira: a IA descreve e explica os números, nunca diz o que comprar ou vender.

// ─────────────────────────────────────────
// FASE 3 — INTELIGÊNCIA EMBUTIDA
// ─────────────────────────────────────────

// 💡 Insight do dia — 1 chamada de IA por dia, refeita quando você registra um aporte; cache no aparelho
const INSIGHT_VERSAO = 3; // mude ao alterar o prompt para invalidar o cache dos aparelhos
async function loadDailyInsight() {
  const card = document.getElementById('insight-card');
  const txt = document.getElementById('insight-text');
  if (!card || !txt) return;
  if (!apiKey && !geminiKey) { card.style.display = 'none'; return; }

  const today = new Date().toISOString().slice(0, 10);
  const KEY = 'wf_daily_insight';
  // O que você registrou de verdade no mês (não o valor do plano) — quando muda, o insight é refeito
  const docs = await loadAportesForEvo().catch(() => null);
  if (!docs) return; // sem o histórico, o insight diria que não houve aporte
  const mes = resumoAportesDoMes(docs, currentMonthKey(), getRate());
  const aportesMes = mes.totalEur > 0
    ? `€${fmtNum(mes.totalEur)} (${mes.brPct}% Brasil / ${mes.intlPct}% Internacional)`
    : 'nenhum ainda';
  try {
    const c = JSON.parse(localStorage.getItem(KEY));
    // O cache vale só para o mesmo dia, a mesma versão do prompt, a mesma Selic e os mesmos aportes
    // do mês — se algo disso mudar (ex.: Selic estimada → real, aporte novo), o insight é refeito
    if (c && c.date === today && c.text && c.v === INSIGHT_VERSAO && c.selic === selicLabel() && c.aportes === aportesMes) { txt.textContent = c.text; card.style.display = 'flex'; return; }
  } catch {}

  try {
    const prompt = `Gere UM insight útil de HOJE para o investidor, com base no perfil e nos indicadores atuais. Máximo 35 palavras, texto corrido, direto, sem saudação e sem repetir números óbvios da carteira. APORTES REGISTRADOS ESTE MÊS: ${aportesMes}; o plano é €${profileData.aporteMensalEur}/mês — se falar do aporte, use o valor REAL registrado, não o do plano. Temas possíveis: o aporte deste mês, dividendo esperado, proximidade do dia de aporte (dia ${profileData.diaAporte}) se ainda não houve aporte no mês, câmbio do dia, divisão 60/40. É uma OBSERVAÇÃO, não uma recomendação: NUNCA diga em qual ativo ou lado (Brasil/Internacional) aportar, nem use "priorize", "compre" ou "invista em". Use exatamente os indicadores do perfil (não invente Selic, câmbio ou IPCA).`;
    const insight = await callAI(getAssistantSystem() + '\n\n' + getProfile(), [{ role: 'user', content: prompt }], 120);
    localStorage.setItem(KEY, JSON.stringify({ date: today, text: insight, v: INSIGHT_VERSAO, selic: selicLabel(), aportes: aportesMes }));
    txt.textContent = insight;
    card.style.display = 'flex';
  } catch (e) { card.style.display = 'none'; }
}

// 📄 Resumo do mês anterior — montado pelo app com os registros, sem IA: a IA chegou a descrever o
// plano como se fosse um aporte feito. Refeito a cada atualização do Início, nunca guardado.
function mostrarResumoDoMes(docs, rate) {
  const card = document.getElementById('month-summary-card');
  if (!card) return;
  const mes = currentMonthKey(-1);
  // Antes do primeiro registro não há mês para resumir (e sem o histórico não dá para afirmar nada)
  if (!(docs || []).some(d => monthKeyOf(d.data) && monthKeyOf(d.data) <= mes)) { card.style.display = 'none'; return; }

  const doMes = docs.filter(d => monthKeyOf(d.data) === mes);
  const m = resumoAportesDoMes(docs, mes, rate);
  const nome = nomeMes(mes, { month: 'long' });
  const plano = profileData.aporteMensalEur || 0;
  const eur = v => `<span class="mval">€${fmtNum(v)}</span>`;
  const linhas = [];

  if (m.totalEur > 0) {
    const dif = m.totalEur - plano;
    const comparacao = !plano ? '' : Math.abs(dif) < plano * 0.02 ? `, dentro do plano de ${eur(plano)}` : `, ${eur(Math.abs(dif))} ${dif > 0 ? 'acima' : 'abaixo'} do plano de ${eur(plano)}`;
    linhas.push(`<strong>Você aportou ${eur(m.totalEur)} em ${nome}</strong>${comparacao}.`);
    linhas.push(`Brasil ${m.brPct}% (${eur(m.brEur)}) · Internacional ${m.intlPct}% (${eur(m.intlEur)}).`);
  } else {
    linhas.push(`<strong>Nenhum aporte registrado em ${nome}.</strong>${plano ? ` O plano era ${eur(plano)}.` : ''}`);
  }

  // Só o que teve registro no mês
  const emEur = d => (parseFloat(d.valor) || 0) / (d.moeda === 'EUR' ? 1 : d.cambio || rate);
  const soma = (lista, f) => lista.reduce((s, d) => s + f(d), 0);
  const dividendos = soma(doMes.filter(d => d.ativo === 'Dividendo'), d => (parseFloat(d.valor) || 0) * (d.moeda === 'EUR' ? d.cambio || rate : 1));
  const reserva = doMes.filter(d => d.ativo === 'Reserva');
  const depositos = soma(reserva.filter(d => d.tipo !== 'retirada'), emEur), retiradas = soma(reserva.filter(d => d.tipo === 'retirada'), emEur);
  const outros = [
    dividendos > 0 && `dividendos <span class="mval">R$${fmtNum(dividendos)}</span>`,
    m.bitcoinEur > 0 && `Bitcoin ${eur(m.bitcoinEur)} (fora do plano)`,
    depositos > 0 && `${eur(depositos)} guardados na Reserva`,
    retiradas > 0 && `${eur(retiradas)} retirados da Reserva`
  ].filter(Boolean);
  if (outros.length) linhas.push(`Também em ${nome}: ${outros.join(' · ')}.`);

  document.getElementById('ms-tag').textContent = nomeMes(mes, { month: 'long', year: 'numeric' });
  document.getElementById('ms-text').innerHTML = linhas.map(l => `<div>${l}</div>`).join('');
  card.style.display = '';
}

// 🔍 Análise da carteira — sob demanda e descritiva: mostra o que os números dizem, sem recomendar
const ANALISE_VERSAO = 2; // análises salvas antes desta versão (que sugeriam aporte) não são reexibidas
async function analyzePortfolio() {
  if (!apiKey && !geminiKey) {
    showPage('config');
    showToast('⚠️ Configure sua chave API primeiro!');
    return;
  }
  const btn = document.getElementById('analyzeBtn');
  const card = document.getElementById('analysis-card');
  const txtEl = document.getElementById('analysis-text');
  btn.disabled = true;
  btn.innerHTML = icon('search') + ' Analisando sua carteira…';
  try {
    const prompt = 'Faça uma ANÁLISE DESCRITIVA da carteira: a divisão Brasil/Internacional comparada ao 60/40 do plano, o peso de cada ativo, quanto cada um rendeu em relação ao que foi aportado (use os números de RESULTADO do perfil) e os dividendos. Descreva o que os números mostram; NÃO sugira compra, venda nem onde aportar. Até ~250 palavras, em parágrafos curtos, sem títulos e sem listas com asteriscos.';
    const text = await callAI(getAssistantSystem() + '\n\n' + getProfile(), [{ role: 'user', content: prompt }], 900);
    txtEl.innerHTML = mdLite(text);
    document.getElementById('analysis-date').textContent = new Date().toLocaleDateString('pt-BR') + ' ' + new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    card.style.display = '';
    localStorage.setItem('wf_last_analysis', JSON.stringify({ ts: Date.now(), text, v: ANALISE_VERSAO }));
    card.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  } catch (e) {
    showToast('❌ ' + e.message);
  } finally {
    btn.disabled = false;
    btn.innerHTML = icon('search') + ' Analisar carteira com IA';
  }
}

// Restaura a última análise salva ao abrir a Carteira
function restoreLastAnalysis() {
  try {
    const c = JSON.parse(localStorage.getItem('wf_last_analysis'));
    if (!c || !c.text || c.v !== ANALISE_VERSAO) return;
    document.getElementById('analysis-text').innerHTML = mdLite(c.text);
    document.getElementById('analysis-date').textContent = new Date(c.ts).toLocaleDateString('pt-BR');
    document.getElementById('analysis-card').style.display = '';
  } catch {}
}
