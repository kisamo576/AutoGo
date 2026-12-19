document.addEventListener('service-saved', () => {
  loadCars().catch(() => alert('Запись сохранена. Обновите страницу для просмотра.'));
});

function serviceCard(log, carId) {
  const due = [
    log.next_due_date && serviceDate(log.next_due_date),
    log.next_due_odometer && log.next_due_odometer.toLocaleString('ru') + ' км'
  ].filter(Boolean).join(' · ');
  return `<article class="service-entry">
    <div class="d-flex justify-content-between align-items-start flex-wrap gap-2">
      <div class="small text-secondary">
        <i class="bi bi-calendar3"></i> ${serviceDate(log.log_date)} · ${log.odometer.toLocaleString('ru')} км
        ${log.place_id ? ` · <a href="services.html?car=${carId}&place=${encodeURIComponent(log.place_id)}">${esc(log.workshop)}</a>` :
          log.workshop ? ' · ' + esc(log.workshop) : ''}
      </div>
      <strong>${serviceMoney(log.cost)}</strong>
    </div>
    <h6 class="my-2">${esc(log.work_description).replaceAll('\n', '<br>')}</h6>
    ${log.parts_cost != null ? `<div class="small text-secondary">Детали · ${serviceMoney(log.parts_cost)} &nbsp; Работа · ${serviceMoney(log.labor_cost)}</div>` : ''}
    ${log.note ? `<p>${esc(log.note)}</p>` : ''}
    <div class="d-flex flex-wrap gap-2 align-items-center mt-2">
      ${due ? `<span class="autogo-tag">Следующее ТО · ${due}</span>` : ''}
      ${log.has_receipt ? `<a class="btn btn-outline-purple btn-sm" target="_blank" rel="noopener"
        href="/api/garage/${carId}/maintenance/${log.id}/receipt"><i class="bi bi-receipt"></i> Открыть чек</a>` : ''}
      <button class="btn btn-sm btn-outline-danger ms-auto" data-remove="${log.id}" aria-label="Удалить запись от ${serviceDate(log.log_date)}"><i class="bi bi-trash"></i></button>
    </div>
  </article>`;
}

async function renderMaintenanceTab(content, car) {
  content.textContent = 'Загрузка сервисной книжки…';
  try {
    const url = '/api/garage/' + car.id + '/maintenance';
    const [{logs}, {reminders}] = await Promise.all([api(url), api(url + '-reminders')]);
    if (!content.isConnected) return;
    const total = logs.reduce((sum, log) => sum + Math.round(log.cost * 100), 0) / 100;
    const upcoming = reminders.map(r => {
      const [label, tone] = reminderStates[r.status];
      const limits = [
        r.next_due_odometer != null && r.next_due_odometer.toLocaleString('ru') + ' км',
        r.next_due_date && serviceDate(r.next_due_date)
      ].filter(Boolean).join(' · ');
      return `<button class="btn text-start w-100 mb-2 service-deadline" style="background:var(--surface-sunken);color:var(--text)">
        <span class="text-${tone} fw-bold">${label}</span> · ${esc(r.based_on)} · ${limits} →</button>`;
    }).join('');

    content.innerHTML = `
      <div class="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3">
        <div><h5 class="mb-1">История обслуживания</h5>
          <div class="small text-secondary">Записей — ${logs.length} · Всего потрачено ${serviceMoney(total)}</div>
        </div>
        <div class="d-flex flex-wrap gap-2">
          <a class="btn btn-outline-purple" href="services.html?car=${car.id}">Карта автосервисов</a>
          <button class="btn btn-purple" id="addService">+ Добавить запись</button>
        </div>
      </div>
      ${upcoming ? '<h6>Напоминания</h6>' + upcoming : ''}
      ${logs.length ? '<input type="search" class="form-control my-3" aria-label="Поиск по сервисной книжке" placeholder="Найти работу, СТО или комментарий">' : ''}
      <div class="d-grid gap-2" id="serviceList"></div>`;
    content.querySelector('#addService').onclick = () => openServiceForm(car);
    content.querySelectorAll('.service-deadline').forEach(button => {
      button.onclick = () => { activeTab = 'reminders'; renderDetail(); };
    });
    const list = content.querySelector('#serviceList');
    const search = content.querySelector('input');
    function showLogs() {
      const q = search?.value.trim().toLowerCase() || '';
      const filtered = logs.filter(l => [l.work_description, l.workshop, l.note].join(' ').toLowerCase().includes(q));
      list.innerHTML = filtered.map(l => serviceCard(l, car.id)).join('') ||
        `<div class="autogo-empty-state">${q ? 'Совпадений нет' : 'Добавьте первое ТО, чтобы сохранить работы, расходы и чек.'}</div>`;
    }
    if (search) search.oninput = showLogs;
    showLogs();
    list.onclick = async event => {
      const button = event.target.closest('[data-remove]');
      if (!button || !confirm('Удалить запись ТО вместе с прикреплённым чеком?')) return;
      try {
        await api(url + '/' + button.dataset.remove, {method:'DELETE'});
        renderDetail();
      } catch (error) { alert(error.message); }
    };
  } catch (error) {
    content.innerHTML = `<div class="alert alert-danger">${esc(error.message)}</div>`;
  }
}
