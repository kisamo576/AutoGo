(() => {
  const $ = id => document.getElementById(id);
  const params = new URLSearchParams(location.search);
  const results = $('results');
  let sites = [], cars = [], logs = [], car, user, selected, map, layer;
  let type = 'all', historyMode = false, loading = false, logError = '';
  const markers = new Map();

  function escape(value) {
    const node = document.createElement('span');
    node.textContent = value;
    return node.innerHTML;
  }

  async function api(url, options) {
    const response = await fetch(url, options);
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Ошибка загрузки');
    return data;
  }

  function warn(message) {
    $('warning').hidden = false;
    $('warning').textContent = message;
  }

  const unit = kind => kind === 'fuel' ? 'л' : 'кВт·ч';
  const position = s => [s.lat, s.lon];
  const label = s => s.name + ' · ' + s.address;
  const pin = kind => `<span class="pin ${kind}"><i class="bi bi-${kind === 'fuel' ? 'fuel-pump' : 'lightning-charge'}-fill"></i></span>`;
  const visits = s => logs.filter(l => l.station_id === s.id);
  const total = list => list.reduce((sum, l) => sum + l.cost, 0).toFixed(2);
  const when = l => l.log_date.split('-').reverse().join('.');
  const details = l => `${escape(when(l))} · ${l.amount} ${unit(l.entry_type)} · ${l.cost.toFixed(2)} $`;

  function initMap() {
    if (!window.L) {
      warn('Карта не загрузилась. Список станций и записи доступны ниже.');
      $('map').hidden = true;
      $('panel').style.gridArea = '1 / 1 / -1 / -1';
      return;
    }
    map = L.map('map', { minZoom: 10, maxZoom: 19 }).setView([53.67,23.83],12);
    layer = (L.markerClusterGroup ? L.markerClusterGroup({
      maxClusterRadius: 42, showCoverageOnHover: false, animate: false,
      iconCreateFunction(group) {
        const children = group.getAllChildMarkers();
        const fuels = children.filter(m => m.options.kind === 'fuel').length;
        const color = !fuels ? 'charge' : fuels === children.length ? 'fuel' : 'mixed';
        const visited = children.some(m => m.options.icon.options.className === 'visited');
        return L.divIcon({
          className: visited ? 'visited' : 'group',
          html: `<span class="pin cluster ${color}">${children.length}</span>`,
          iconSize: [36,36]
        });
      }
    }) : L.layerGroup()).addTo(map);
    let loaded = false;
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
    }).on('tileload', () => { loaded = true; })
      .on('load', () => { if (!loaded) warn('Не удалось загрузить улицы карты. Выберите станцию из списка.'); })
      .addTo(map);
    new ResizeObserver(() => map.invalidateSize()).observe($('map'));
  }

  function visibleSites() {
    const q = $('query').value.toLowerCase().trim();
    return sites.filter(s => (type === 'all' || type === s.type) &&
      [label(s), ...s.features].join(' ').toLowerCase().includes(q));
  }

  function draw(fit = false) {
    if (!map) return;
    layer.clearLayers();
    markers.clear();
    const filtered = visibleSites();
    for (const s of filtered) {
      const icon = L.divIcon({
        className: visits(s).length ? 'visited' : 'station',
        html: pin(s.type), iconSize: [32, 32]
      });
      const marker = L.marker(position(s), {icon, kind:s.type, title: label(s)})
        .on('click', () => choose(s));
      markers.set(s.id, marker);
    }
    if (layer.addLayers) layer.addLayers([...markers.values()]);
    else markers.forEach(marker => marker.addTo(layer));
    if (fit) map.fitBounds((filtered.length ? filtered : sites).map(position), {padding:[25,25], maxZoom:16, animate:false});
  }

  function access() {
    if (loading) return 'Загрузка гаража…';
    if (logError) return escape(logError);
    if (!user) return '<p>Войдите, чтобы вести историю по каждой машине.</p><button class="btn btn-purple" data-bs-toggle="modal" data-bs-target="#loginModal">Войти</button>';
    if (!car) return '<a href="garage.html">Добавьте автомобиль в гараж</a>';
    return '';
  }

  function render() {
    $('browse').setAttribute('aria-pressed', !historyMode);
    $('history').setAttribute('aria-pressed', historyMode);
    for (const [id, marker] of markers) {
      marker.getElement()?.classList.toggle('chosen', selected?.id === id);
      marker.setZIndexOffset(selected?.id === id ? 1000 : 0);
    }
    if (selected) {
      const s = selected, list = visits(s);
      results.innerHTML = `<div class="detail">
        <button id="back" class="btn btn-sm btn-outline-purple">← ${historyMode ? 'В историю' : 'К списку'}</button>
        <h2>${pin(s.type)} ${escape(s.name)}</h2>
        <p>${escape(s.address)}</p>
        <p>${[s.type === 'fuel' ? 'АЗС' : 'Зарядная станция', ...s.features, s.always && '24/7', s.customers && 'Только для клиентов'].filter(Boolean).join(' · ')}</p>
        <p><a target="_blank" rel="noopener" href="https://www.openstreetmap.org/${s.id}">Открыть в OpenStreetMap ↗</a></p>
        ${access() || `<button id="record" class="btn btn-purple w-100">+ Записать ${s.type === 'fuel' ? 'заправку' : 'зарядку'}</button>
        <div class="summary">Визитов здесь — ${list.length} · ${total(list)} $</div>
        ${list.map(l => `<small>${details(l)} · ${l.odometer} км</small>`).join('')}`}
      </div>`;
      $('back').onclick = () => { selected = null; render(); draw(true); };
      if ($('record')) $('record').onclick = openForm;
    } else if (historyMode) {
      results.innerHTML = access() || (logs.length ? `
        <div class="summary">Записей — ${logs.length} · ${total(logs)} $<small class="d-block">✓ На карте отмечены посещённые места</small></div>
        ${logs.map(l => {
          const s = sites.find(site => site.id === l.station_id);
          return `<button class="station-row" ${s ? 'data-site="' + s.id + '"' : 'disabled'}>
            ${pin(l.entry_type)}<span>${escape(l.station || 'Без станции')}<small>${details(l)} · ${l.odometer} км</small>
            ${s ? '' : '<small>Без привязки к карте</small>'}</span></button>`;
        }).join('')}` : '<p class="detail">Записей пока нет. Выберите станцию на карте, чтобы добавить первую.</p>');
    } else {
      results.innerHTML = visibleSites().map(s => `
        <button class="station-row" data-site="${s.id}">${pin(s.type)}
          <span>${escape(s.name)} ${visits(s).length ? '✓' : ''}<small>${escape(s.address)}</small></span>
        </button>`).join('') || '<p class="detail">Ничего не найдено. Измените запрос или тип станции.</p>';
    }
    results.scrollTop = 0;
  }

  function choose(s) {
    selected = s;
    map?.setView(position(s), Math.max(map.getZoom(), 17), {animate:false});
    render();
    if (matchMedia('(max-width:900px)').matches) $('panel').scrollIntoView({block:'nearest'});
  }

  function filter(kind, history = false) {
    type = kind;
    historyMode = history;
    selected = null;
    for (const b of $('filters').children) b.setAttribute('aria-pressed', b.dataset.type === type);
    draw(true);
    render();
  }

  async function loadCar() {
    car = cars.find(c => c.id === Number($('car').value));
    const requested = car;
    logs = [];
    loading = true;
    logError = '';
    render();
    try {
      const data = await api(`/api/garage/${car.id}/fuel-logs`);
      if (car !== requested) return;
      logs = data.logs;
    } catch (error) {
      if (car !== requested) return;
      logError = error.message;
    }
    loading = false;
    draw();
    render();
  }

  function openForm() {
    const form = $('visit');
    form.reset();
    $('entryTitle').textContent = selected.type === 'fuel' ? 'Новая заправка' : 'Новая зарядка';
    $('subtitle').textContent = car.brand + ' ' + car.model + ' · ' + label(selected);
    $('amountLabel').textContent = 'Количество, ' + unit(selected.type);
    const now = new Date();
    form.elements.log_date.value = form.elements.log_date.max = new Date(now - now.getTimezoneOffset()*60000).toISOString().slice(0,10);
    form.elements.odometer.value = car.odometer;
    $('formError').textContent = '';
    $('entry').showModal();
  }

  $('closeEntry').onclick = () => $('entry').close();
  $('visit').onsubmit = async event => {
    event.preventDefault();
    const form = event.target;
    const values = Object.fromEntries(new FormData(form));
    for (const key of ['amount','cost','odometer']) values[key] = Number(values[key]);
    const button = form.querySelector('[type=submit]');
    button.disabled = true;
    try {
      const {log} = await api(`/api/garage/${car.id}/fuel-logs`, {
        method:'POST', headers:{'Content-Type':'application/json'},
        body: JSON.stringify({...values, station_id:selected.id, entry_type:selected.type})
      });
      car.odometer = Math.max(car.odometer, log.odometer);
      logs.push(log);
      logs.sort((a,b) => b.log_date.localeCompare(a.log_date) || b.id-a.id);
      $('entry').close();
      draw();
      render();
    } catch (error) {
      $('formError').textContent = error.message;
    } finally { button.disabled = false; }
  };

  async function init() {
    const data = await api('/grodno-stations.json');
    sites = data.stations;
    $('snapshot').textContent = 'от ' + data.date.split('-').reverse().join('.');
    initMap();
    for (const b of $('filters').children) {
      const kind = b.dataset.type;
      b.append(' ' + sites.filter(s => kind === 'all' || s.type === kind).length);
      b.onclick = () => filter(kind);
    }
    $('resetMap').onclick = () => { $('query').value = ''; filter('all'); };
    $('browse').onclick = () => filter(type);
    $('history').onclick = () => { $('query').value = ''; filter('all',true); };
    $('query').oninput = () => filter(type);
    results.onclick = event => {
      const row = event.target.closest('[data-site]');
      if (row) choose(sites.find(s => s.id === row.dataset.site));
    };
    loading = true;
    filter('all');
    const initial = sites.find(s => s.id === params.get('station'));
    if (initial) choose(initial);
    user = await AutoGoAuth.ready;
    if (user) {
      cars = (await api('/api/garage')).cars;
      if (cars.length) {
        const select = $('car');
        for (const c of cars) select.add(new Option([c.brand,c.model,c.plate_number || c.year].filter(Boolean).join(' '),c.id));
        if (cars.some(c => c.id === Number(params.get('car')))) select.value = params.get('car');
        select.hidden = false;
        select.onchange = loadCar;
        return loadCar();
      }
    }
    loading = false;
    render();
  }
  init().catch(error => {
    loading = false;
    logError = error.message;
    warn('Не удалось загрузить данные. ' + logError);
    if (sites.length) render();
    else results.textContent = 'Обновите страницу, чтобы повторить попытку.';
  });
})();
