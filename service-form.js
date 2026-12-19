document.body.insertAdjacentHTML('beforeend', `<div class="modal fade" id="maintenanceFormModal" tabindex="-1" aria-labelledby="maintenanceTitle">
    <div class="modal-dialog modal-lg modal-dialog-centered modal-dialog-scrollable">
        <div class="modal-content bg-dark text-white border-secondary">
            <div class="modal-header border-secondary">
                <h5 id="maintenanceTitle" class="modal-title">Новое обслуживание</h5>
                <button type="button" class="btn-close btn-close-white" data-bs-dismiss="modal" aria-label="Закрыть"></button>
            </div>
            <div class="modal-body">
                <form id="maintenanceForm" class="row g-3">
                    <label class="col-sm-4">Дата ТО<input class="form-control" type="date" name="log_date" required></label>
                    <label class="col-sm-4">Пробег, км<input class="form-control" type="number" min="0" name="odometer" required></label>
                    <label class="col-sm-4">СТО<input class="form-control" name="workshop" maxlength="120" placeholder="Название сервиса"></label>
                    <div class="col-12">
                        <label for="workDescription">Какие работы выполнили?</label>
                        <div id="workPresets" class="d-flex flex-wrap gap-2 my-2"></div>
                        <textarea id="workDescription" name="work_description" class="form-control" rows="2" required maxlength="500" placeholder="Выберите работы выше или опишите своими словами"></textarea>
                    </div>
                    <label class="col-6 col-sm-4">Детали, $<input class="form-control" type="number" min="0" step="0.01" name="parts_cost" placeholder="0.00"></label>
                    <label class="col-6 col-sm-4">Работа, $<input class="form-control" type="number" min="0" step="0.01" name="labor_cost" placeholder="0.00"></label>
                    <div class="col-sm-4"><div class="stat-box">Итого <output class="val" id="serviceTotal"></output></div></div>
                    <label class="col-12">Комментарий владельца<textarea class="form-control" rows="2" maxlength="1500" name="note" placeholder="Марка масла, артикул фильтра или рекомендации мастера"></textarea></label>
                    <label class="col-12">Фото чека <small class="text-secondary">JPEG, PNG или WebP до 12 МБ</small>
                        <input class="form-control" type="file" name="photo" accept="image/jpeg,image/png,image/webp">
                    </label>
                    <div class="col-12">
                        <details id="serviceDue">
                            <summary>Запланировать следующее ТО</summary>
                            <div class="row g-2 mt-1">
                                <label class="col-sm-6">При пробеге, км<input class="form-control" type="number" min="1" name="next_due_odometer"></label>
                                <label class="col-sm-6">До даты<input class="form-control" type="date" name="next_due_date"></label>
                            </div>
                        </details>
                    </div>
                </form>
                <div id="maintenanceFormError" class="alert alert-danger mt-3" role="alert" hidden></div>
            </div>
            <div class="modal-footer border-secondary">
                <button type="submit" form="maintenanceForm" class="btn btn-purple w-100">Сохранить в книжке</button>
            </div>
        </div>
    </div>
</div>`);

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

function openServiceForm(car, place = null) {
  serviceForm.reset();
  serviceForm.dataset.carId = car.id;
  serviceForm.dataset.placeId = place?.id || '';
  serviceFields.workshop.readOnly = Boolean(place);
  serviceFields.workshop.value = place?.name || '';
  if (place?.type === 'wash') serviceFields.work_description.value = 'Мойка автомобиля';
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
    if (serviceForm.dataset.placeId) data.place_id = serviceForm.dataset.placeId;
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
  document.dispatchEvent(new Event('service-saved'));
});
