const serviceForm = document.getElementById('maintenanceForm');
const serviceModal = document.getElementById('maintenanceFormModal');
const serviceError = document.getElementById('maintenanceFormError');
const serviceSave = serviceModal.querySelector('[type=submit]');
const serviceFields = serviceForm.elements;
const serviceMoney = value => Number(value).toFixed(2) + ' $';
const serviceDate = value => esc(value.split('-').reverse().join('.'));

const servicePresets = [
  'Замена масла', 'Масляный фильтр', 'Воздушный фильтр', 'Салонный фильтр',
  'Свечи зажигания', 'Тормозные колодки', 'Ремень ГРМ'
];

for (const work of servicePresets) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'btn btn-sm btn-outline-purple';
  button.textContent = '+ ' + work;
  button.onclick = () => {
    const field = serviceFields.work_description;
    const items = field.value.split('\n').map(s => s.trim()).filter(Boolean);
    if (!items.includes(work)) items.push(work);
    const description = items.join('\n');
    if (description.length <= field.maxLength) field.value = description;
    field.focus();
  };
  document.getElementById('workPresets').append(button);
}

function showServiceTotal() {
  const cents = ['parts_cost', 'labor_cost'].reduce((sum, key) =>
    sum + Math.round(Number(serviceFields[key].value) * 100), 0);
  document.getElementById('serviceTotal').value = serviceMoney(cents / 100);
}
serviceForm.addEventListener('input', showServiceTotal);

function openServiceForm(car) {
  serviceForm.reset();
  serviceForm.dataset.carId = car.id;
  serviceError.hidden = true;
  document.getElementById('serviceDue').open = false;
  const now = new Date();
  serviceFields.log_date.value = serviceFields.log_date.max =
    new Date(now - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  serviceFields.odometer.value = car.odometer;
  document.getElementById('maintenanceTitle').textContent = 'Обслуживание · ' + car.brand + ' ' + car.model;
  showServiceTotal();
  bootstrap.Modal.getOrCreateInstance(serviceModal).show();
}

async function prepareReceipt(file) {
  if (!file) return null;
  if (!['image/jpeg','image/png','image/webp'].includes(file.type) || file.size > 12 * 1024 * 1024) {
    throw new Error('Выберите фото JPEG, PNG или WebP до 12 МБ.');
  }
  const image = await createImageBitmap(file).catch(() => {
    throw new Error('Не удалось прочитать фото. Попробуйте другое изображение.');
  });
  // Re-encode without camera metadata and limit the stored size.
  const scale = Math.min(1, 2000 / Math.max(image.width, image.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(image.width * scale));
  canvas.height = Math.max(1, Math.round(image.height * scale));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  for (const quality of [0.88, 0.72, 0.55]) {
    const jpeg = canvas.toDataURL('image/jpeg', quality).split(',')[1];
    if (jpeg && jpeg.length * 0.75 <= 2 * 1024 * 1024) return jpeg;
  }
  throw new Error('Фото слишком большое. Обрежьте его до границ чека.');
}

serviceModal.addEventListener('hide.bs.modal', event => {
  if (serviceSave.disabled) event.preventDefault();
});

serviceForm.addEventListener('submit', async event => {
  event.preventDefault();
  if (serviceSave.disabled) return;
  serviceError.hidden = true;
  serviceSave.disabled = true;
  try {
    const data = Object.fromEntries(new FormData(serviceForm));
    delete data.photo;
    for (const key of ['parts_cost','labor_cost','odometer']) data[key] = Number(data[key]);
    data.next_due_date ||= null;
    data.next_due_odometer = data.next_due_odometer ? Number(data.next_due_odometer) : null;
    data.receipt = await prepareReceipt(serviceFields.photo.files[0]);
    await api('/api/garage/' + serviceForm.dataset.carId + '/maintenance', {
      method: 'POST',
      headers: { 'Content-Type': 'application/vnd.autogo.service+json' },
      body: JSON.stringify(data)
    });
  } catch (error) {
    serviceError.textContent = error.message;
    serviceError.hidden = false;
    serviceError.scrollIntoView({block:'nearest'});
    return;
  } finally {
    serviceSave.disabled = false;
  }
  bootstrap.Modal.getInstance(serviceModal).hide();
  serviceForm.reset();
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
        ${log.workshop ? ' · ' + esc(log.workshop) : ''}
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
        <button class="btn btn-purple" id="addService">+ Добавить запись</button>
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
