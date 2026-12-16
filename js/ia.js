// WealthFlow — Análise da carteira com IA, só quando você pede (botão na Carteira).
// Script clássico: compartilha o escopo global com os demais arquivos de js/ (carregados em ordem pelo index.html).
// A IA nunca escreve por conta própria: fora desta análise e do Assistente, todo texto do app vem dos
// registros. Aqui ela descreve e explica os números, nunca diz o que comprar ou vender.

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
