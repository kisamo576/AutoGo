(() => {
  const $ = id => document.getElementById(id);
  const params = new URLSearchParams(location.search);
  const results = $('results');
  const kinds = {
    repair: ['СТО', 'tools'], wash: ['Мойки', 'droplet-fill'],
    tyres: ['Шины', 'disc-fill'], parts: ['Запчасти', 'gear-fill']
  };
  const places = new Map(), ratings = new Map();
  let sites, map, user, car, selected, logs = [], category = 'all', history = false;
  let cars = [], loading = true, garageError = '';

  function warn(message) {
    $('warning').textContent = message;
    $('warning').hidden = false;
  }

  function pin(type) {
    return `<span class="pin ${type}"><i class="bi bi-${kinds[type][1]}"></i></span>`;
  }

  function rating(site) {
    const row = ratings.get(site.id);
    return row ? `<small class="score">★ ${row.score.toFixed(1)} · оценок ${row.votes}</small>` : '';
  }

  function matches(site, kind) {
    if (kind === 'fitting') return site.features.includes('Шиномонтаж');
    return kind === 'all' || site.type === kind;
  }

  function filtered() {
    const query = $('query').value.toLowerCase().trim();
    return sites.filter(s => matches(s, category) &&
      (!$('feature').value || s.features.includes($('feature').value)) &&
      [s.name, s.address, ...s.features].join(' ').toLowerCase().includes(query));
  }

  const visits = site => logs.filter(l => l.place_id === site.id);
  const login = '<button class="btn btn-outline-purple btn-sm" data-bs-toggle="modal" data-bs-target="#loginModal">Войти</button>';
  function access() {
    if (loading) return 'Загрузка гаража…';
    if (!user) return '<p>Войдите для записи обслуживания и отзывов.</p>' + login;
    if (garageError) return esc(garageError);
    if (!car) return '<a href="garage.html">Добавьте машину в гараж</a>';
    return '';
  }

  function historyRows(rows) {
    const total = rows.reduce((sum, l) => sum + Math.round(l.cost * 100), 0);
    return `<div class="summary">Визитов — ${rows.length} · ${serviceMoney(total / 100)}</div>` +
      rows.map(l => {
        const site = places.get(l.place_id);
        const description = `<span>${serviceDate(l.log_date)} · ${serviceMoney(l.cost)}
          <small>${esc(l.work_description)} · ${l.odometer.toLocaleString('ru')} км</small></span>`;
        if (selected) return `<div class="mb-2">${description}</div>`;
        return `<button class="station-row" data-site="${site.id}">${pin(site.type)}
          <span>${esc(site.name)}<small>${esc(site.address)}</small>${description}</span></button>`;
      }).join('');
  }

  function showReviews(host, site, reviews) {
    if (!host.isConnected) return;
    const mine = reviews.find(r => r.mine);
    const average = reviews.length ? reviews.reduce((sum, r) => sum + r.rating, 0) / reviews.length : 0;
    ratings.set(site.id, reviews.length ? {score:average, votes:reviews.length} : null);
    host.innerHTML = `<h3 class="h6">Отзывы · ${reviews.length}</h3>
      ${rating(site)}
      ${user ? `<form id="reviewForm">
        <label class="w-100">Ваша оценка
          <select class="form-select mt-1" name="rating" required>
            <option value="">Выберите оценку</option>
            ${[5,4,3,2,1].map(n => `<option value="${n}">${'★'.repeat(n)} · ${n}</option>`).join('')}
          </select>
        </label>
        <textarea class="form-control" rows="2" name="comment" maxlength="1000" aria-label="Текст отзыва" placeholder="Что понравилось или что стоит улучшить?"></textarea>
        <small>Оценка, текст и ваше имя будут видны всем.</small>
        <div class="d-flex gap-2 mt-2">
          <button type="submit" class="btn btn-sm btn-purple">${mine ? 'Обновить отзыв' : 'Опубликовать'}</button>
          ${mine ? '<button type="button" class="btn btn-sm btn-outline-danger" id="removeReview">Удалить</button>' : ''}
        </div>
        <div role="alert" class="text-danger mt-1"></div>
      </form>` : ''}
      ${reviews.map(r => `<article class="review">
        <strong>${esc(r.name)}</strong> <span class="review-stars">${'★'.repeat(r.rating)}</span>
        <small>${serviceDate(r.updated_at.slice(0,10))}</small>
        <p>${esc(r.comment)}</p>
      </article>`).join('') || '<small>Отзывов пока нет.</small>'}`;
    const form = host.querySelector('form');
    if (!form) return;
    if (mine) {
      form.elements.rating.value = mine.rating;
      form.elements.comment.value = mine.comment;
      $('removeReview').onclick = () => {
        if (confirm('Удалить свой отзыв и оценку?')) save('DELETE');
      };
    }
    form.onsubmit = event => { event.preventDefault(); save('PUT'); };
    async function save(method) {
      const buttons = form.querySelectorAll('button');
      buttons.forEach(b => b.disabled = true);
      try {
        const body = method === 'PUT' ? JSON.stringify({
          rating:Number(form.elements.rating.value), comment:form.elements.comment.value
        }) : undefined;
        const data = await api('/api/service-reviews/' + site.id, {method, body});
        showReviews(host, site, data.reviews);
      } catch (error) {
        form.querySelector('[role=alert]').textContent = error.message;
        buttons.forEach(b => b.disabled = false);
      }
    }
  }

  function detail(site) {
    const list = visits(site);
    results.innerHTML = `<div class="detail">
      <button id="back" class="btn btn-outline-purple btn-sm">← ${history ? 'В историю' : 'К списку'}</button>
      <h2>${pin(site.type)}${esc(site.name)}</h2>
      <p>${esc(site.address)} · <a href="https://www.openstreetmap.org/${site.id}" target="_blank" rel="noopener">На карте ↗</a></p>
      <div class="tags">${[kinds[site.type][0], ...site.features].map(t => `<span>${esc(t)}</span>`).join('')}</div>
      ${access() || `<button class="btn btn-purple w-100" id="record">+ Записать визит</button>
        ${list.length ? historyRows(list) : ''}`}
      <div id="reviews" class="mt-4">Загрузка отзывов…</div>
    </div>`;
    $('back').onclick = () => { selected = null; render(true); };
    if ($('record')) $('record').onclick = () => openServiceForm(car, site);
    const host = $('reviews');
    api('/api/service-reviews/' + site.id)
      .then(data => showReviews(host, site, data.reviews))
      .catch(error => { host.textContent = error.message; });
  }

  function render(fit = false) {
    const list = history ? sites.filter(s => visits(s).length) : filtered();
    $('browse').setAttribute('aria-pressed', !history);
    $('history').setAttribute('aria-pressed', history);
    for (const b of $('filters').children) b.setAttribute('aria-pressed', category === b.dataset.type);
    map.draw(list, fit);
    if (selected) {
      map.focus(selected);
      detail(selected);
    } else if (history) {
      results.innerHTML = `<div class="detail">${access() || (logs.length ? historyRows(logs) :
        'Визитов пока нет. Откройте «Места» и выберите сервис для первой записи.')}<p class="mt-3"><a href="garage.html${car ? '?book=' + car.id : ''}">Вся история в гараже</a></p></div>`;
    } else {
      results.innerHTML = list.map(s => `
        <button class="station-row" data-site="${s.id}">${pin(s.type)}
          <span>${esc(s.name)} ${visits(s).length ? '✓' : ''}<small>${esc(s.address)}</small>${rating(s)}</span>
        </button>`).join('') || '<p class="detail">Нет совпадений. Попробуйте другую услугу или сбросьте фильтры.</p>';
    }
    map.highlight(selected);
    results.scrollTop = 0;
  }

  function choose(site) {
    selected = site;
    map.focus(site);
    map.highlight(site);
    detail(site);
    results.scrollTop = 0;
    if (matchMedia('(max-width:900px)').matches) $('panel').scrollIntoView({block:'nearest'});
  }

  function reset(showHistory = false) {
    selected = null;
    history = showHistory;
    category = 'all';
    $('query').value = $('feature').value = '';
    render(true);
  }

  async function loadCar() {
    const requested = car = cars.find(c => c.id === Number($('car').value));
    loading = true;
    logs = [];
    garageError = '';
    render();
    try {
      const data = await api('/api/garage/' + requested.id + '/maintenance');
      if (car !== requested) return;
      logs = data.logs.filter(l => places.has(l.place_id));
      for (const log of logs) car.odometer = Math.max(car.odometer, log.odometer);
    } catch (error) {
      if (car !== requested) return;
      garageError = error.message;
    }
    loading = false;
    render(!selected);
  }

  async function init() {
    const data = await api('/grodno-services.json');
    sites = data.stations;
    for (const site of sites) places.set(site.id, site);
    $('snapshot').textContent = 'от ' + serviceDate(data.date);
    map = createCityMap({sites, choose, pin, visited:s => visits(s).length, warn});
    const categories = {all:'Все',repair:'СТО',wash:'Мойки',tyres:'Шины',parts:'Запчасти',fitting:'Шиномонтаж'};
    for (const [type, name] of Object.entries(categories)) {
      const button = document.createElement('button');
      button.dataset.type = type;
      button.innerHTML = (kinds[type] ? pin(type) : '') + name + ' ' + sites.filter(s => matches(s,type)).length;
      button.onclick = () => { category = type; history = false; selected = null; render(true); };
      $('filters').append(button);
    }
    for (const name of [...new Set(sites.flatMap(s => s.features))].sort()) $('feature').add(new Option(name,name));
    $('query').oninput = $('feature').onchange = () => { history = false; selected = null; render(true); };
    $('resetMap').onclick = () => reset();
    $('history').onclick = () => reset(true);
    $('browse').onclick = () => { history = false; selected = null; render(true); };
    results.onclick = event => {
      const row = event.target.closest('[data-site]');
      if (row) choose(places.get(row.dataset.site));
    };
    document.addEventListener('service-saved', loadCar);
    render(true);
    const [account, summary] = await Promise.all([AutoGoAuth.ready,
      api('/api/service-reviews').catch(() => ({ratings:[]}))]);
    user = account;
    for (const row of summary.ratings) ratings.set(row.place_id, row);
    selected ||= places.get(params.get('place'));
    if (user) {
      cars = (await api('/api/garage')).cars;
      if (cars.length) {
        const select = $('car');
        for (const c of cars) select.add(new Option([c.brand,c.model,c.plate_number || c.year].filter(Boolean).join(' '),c.id));
        if (cars.some(c => c.id === Number(params.get('car')))) select.value = params.get('car');
        select.hidden = false;
        select.onchange = () => { if (history) selected = null; loadCar(); };
        return loadCar();
      }
    }
    loading = false;
    render();
  }

  init().catch(error => warn('Не удалось загрузить данные. ' + error.message));
})();
