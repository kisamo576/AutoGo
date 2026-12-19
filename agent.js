function esc(str) {
  const div = document.createElement('div');
  div.textContent = str == null ? '' : String(str);
  return div.innerHTML;
}

async function api(url, options = {}) {
  const res = await fetch(url, { headers: { 'Content-Type': 'application/json' }, ...options });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { const err = new Error(data.error || `Ошибка запроса (${res.status})`); err.data = data; throw err; }
  return data;
}

function renderCommunities(communities) {
  if (!communities || !communities.length) return '';
  return `
    <div class="autogo-page-card mt-3">
      <h5>Форумы для ручного поиска</h5>
      ${communities.map(c => `<span class="community-chip"><strong>${esc(c.name)}</strong> (${esc(c.domain)}) — <span class="text-secondary">${esc(c.about)}</span></span>`).join('')}
    </div>`;
}

function renderResults(data) {
  const output = document.getElementById('agentOutput');
  const resultsHtml = data.results.length ? data.results.map(r => `
    <div class="result-card">
      <div class="result-source">${esc(r.source)}</div>
      <div class="fw-bold mt-1">${esc(r.title)}</div>
      <p class="mb-1 text-secondary">${esc(r.snippet)}</p>
      ${r.url ? `<a href="${esc(r.url)}" target="_blank" rel="noopener noreferrer">Открыть источник →</a>` : ''}
    </div>
  `).join('') : '<div class="autogo-page-card autogo-empty-state">По этому запросу локальная база знаний ничего конкретного не нашла — попробуйте переформулировать запрос или поищите на форумах ниже.</div>';

  const sources = [];
  if (data.usedStackExchange) sources.push('mechanics.stackexchange.com');
  if (data.usedExternalApi) sources.push('внешний поисковый API');
  if (!sources.length) sources.push('локальная база знаний');

  output.innerHTML = `
    <div class="small text-secondary mb-2">Запрос: «${esc(data.query)}» · источник: ${sources.join(', ')}</div>
    ${resultsHtml}
    ${renderCommunities(data.suggested_communities)}
  `;
}

async function runSearch(query, brand, model) {
  const output = document.getElementById('agentOutput');
  const btn = document.getElementById('searchSubmitBtn');

  if (!window.AutoGoAuth.user) {
    new bootstrap.Modal(document.getElementById('loginModal')).show();
    return;
  }

  btn.disabled = true;
  output.innerHTML = `<div class="text-center py-4"><div class="spinner-border text-purple"></div><p class="mt-2 text-secondary">Агент ищет информацию...</p></div>`;

  try {
    const data = await api('/api/agent/search', {
      method: 'POST',
      body: JSON.stringify({ query, brand, model })
    });
    renderResults(data);
  } catch (err) {
    output.innerHTML = `<div class="alert alert-danger">${esc(err.message)}</div>`;
  } finally {
    btn.disabled = false;
  }
}

document.getElementById('searchForm').addEventListener('submit', (e) => {
  e.preventDefault();
  runSearch(
    document.getElementById('agentQuery').value,
    document.getElementById('agentBrand').value,
    document.getElementById('agentModel').value
  );
});

const POPULAR_TOPICS = [
  'замена и расход моторного масла',
  'стук в подвеске на кочках',
  'кондиционер не холодит',
  'снижение запаса хода электромобиля',
  'рывки при переключении передач',
  'скрип и вибрация при торможении',
  'загорелась лампа check engine',
  'выбор зимней резины'
];

const popularContainer = document.getElementById('popularTopics');
if (popularContainer) {
  popularContainer.innerHTML = POPULAR_TOPICS.map(topic =>
    `<span class="popular-chip" data-query="${esc(topic)}">${esc(topic)}</span>`
  ).join(' ');

  popularContainer.querySelectorAll('[data-query]').forEach(chip => {
    chip.addEventListener('click', () => {
      document.getElementById('agentQuery').value = chip.dataset.query;
      runSearch(chip.dataset.query, document.getElementById('agentBrand').value, document.getElementById('agentModel').value);
    });
  });
}
