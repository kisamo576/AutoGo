const intervalForm = document.getElementById('intervalForm');
const intervalModal = document.getElementById('intervalModal');
const reminderStates = {
  overdue: ['Просрочено', 'danger'],
  due: ['Пора', 'danger'],
  soon: ['Скоро', 'warning'],
  ok: ['В норме', 'success'],
  incomplete: ['Уточните пробег', 'warning']
};

function showReminderCount(badge, items) {
  if (!badge?.isConnected) return;
  const count = items.filter(item => item.status !== 'ok').length;
  badge.className = count ? 'badge rounded-pill bg-warning text-dark' : '';
  badge.textContent = count || '';
}

async function updateReminderCount(car) {
  const badge = document.getElementById('dueCount');
  try {
    const {reminders} = await api('/api/garage/' + car.id + '/reminders');
    showReminderCount(badge, reminders);
  } catch {
    badge.textContent = '…';
    badge.title = 'Не удалось проверить сроки';
  }
}

function deadlineLine(limit, left, span, unit) {
  const value = Math.abs(left).toLocaleString('ru') + ' ' + unit;
  const remaining = left < 0 ? 'просрочено на ' + value :
    left === 0 ? (unit === 'км' ? 'пробег достигнут' : 'сегодня') : 'осталось ' + value;
  const percent = span ? Math.max(0, Math.min(100, 100 * (1 - left / span))) : 0;
  return `<div class="mt-2 small">${limit} · ${remaining}
    ${span ? `<div class="progress" aria-hidden="true"><div class="progress-bar" style="width:${percent}%"></div></div>` : ''}
  </div>`;
}

function reminderCard(item, index) {
  const [label, tone] = reminderStates[item.status];
  const recurring = item.kind === 'interval';
  const documentDue = item.kind === 'document';
  const duration = item.every_months ? (Date.parse(item.next_due_date) - Date.parse(item.last_date)) / 86400000 : null;
  const interval = [
    item.every_km && item.every_km.toLocaleString('ru') + ' км',
    item.every_months && item.every_months + ' мес.'
  ].filter(Boolean).join(' или ');
  return `<article class="schedule-item" style="--tone:var(--${tone})">
    <div class="d-flex flex-wrap justify-content-between gap-2">
      <strong>${esc(item.based_on)}</strong><span class="schedule-status">${label}</span>
    </div>
    <div class="text-secondary small mt-1">
      ${recurring ? 'Каждые ' + interval + ' · Последнее ТО ' + serviceDate(item.last_date) +
        (item.last_km != null ? ' при ' + item.last_km.toLocaleString('ru') + ' км' : '') :
        documentDue ? 'Срок действия документа' : 'Разовое ТО из сервисной книжки'}
    </div>
    ${item.every_km && item.last_km == null ? '<div class="text-warning small">В последней замене не указан пробег. Уточните его в настройках напоминания.</div>' : ''}
    ${item.km_left == null ? '' : deadlineLine(item.next_due_odometer.toLocaleString('ru') + ' км', item.km_left, item.every_km, 'км')}
    ${item.days_left == null ? '' : deadlineLine(serviceDate(item.next_due_date), item.days_left, duration, 'дн.')}
    <div class="d-flex flex-wrap gap-2 mt-3">
      <button class="btn btn-sm btn-outline-purple" data-action="record" data-item="${index}">${documentDue ? 'Продлить' : 'Записать ТО'}</button>
      ${recurring ? `<button class="btn btn-sm btn-outline-purple" data-action="edit" data-item="${index}">Изменить</button>
        <button class="btn btn-sm btn-outline-danger ms-auto" data-action="remove" data-item="${index}" aria-label="Удалить напоминание"><i class="bi bi-trash"></i></button>` : ''}
    </div>
  </article>`;
}

function openInterval(car, date, item, history, onSaved) {
  const fields = intervalForm.elements;
  const error = document.getElementById('intervalError');
  intervalForm.reset();
  error.hidden = true;
  document.getElementById('intervalHeading').textContent = item ? 'Изменить напоминание' : 'Новое напоминание';
  const names = new Set([...servicePresets, ...history.map(h => h.name)]);
  document.getElementById('serviceNames').replaceChildren(...Array.from(names, name => new Option(name, name)));
  fields.title.oninput = () => {
    if (item) return;
    const visit = history.find(h => h.name.toLowerCase() === fields.title.value.trim().toLowerCase());
    if (visit) {
      fields.base_date.value = visit.day;
      fields.base_km.value = visit.km ?? '';
    }
  };
  fields.base_date.max = date;
  fields.base_date.value = item?.last_date || date;
  fields.base_km.max = car.odometer;
  fields.base_km.value = item ? item.last_km ?? '' : car.odometer;
  if (item) {
    for (const key of ['title','every_km','every_months','warn_days','warn_km']) fields[key].value = item[key] ?? '';
  }
  intervalForm.onsubmit = async event => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(intervalForm));
    for (const key of ['base_km','every_km','every_months','warn_days','warn_km']) {
      data[key] = data[key] === '' ? null : Number(data[key]);
    }
    const save = intervalForm.querySelector('[type=submit]');
    save.disabled = true;
    try {
      const url = '/api/garage/' + car.id + '/intervals' + (item ? '/' + item.id : '');
      await api(url, {method:item ? 'PUT' : 'POST', body:JSON.stringify(data)});
      bootstrap.Modal.getInstance(intervalModal).hide();
      onSaved();
    } catch (err) {
      error.textContent = err.message;
      error.hidden = false;
      error.scrollIntoView({block:'nearest'});
    } finally { save.disabled = false; }
  };
  bootstrap.Modal.getOrCreateInstance(intervalModal).show();
}

async function renderReminders(content, car) {
  content.textContent = 'Проверяем сроки…';
  const url = '/api/garage/' + car.id;
  try {
    const [{reminders, date, current_odometer}, {logs}, {parts}] = await Promise.all([
      api(url + '/reminders'), api(url + '/maintenance'), api(url + '/parts')
    ]);
    if (!content.isConnected) return;
    car.odometer = current_odometer;
    const history = [
      ...logs.flatMap(l => l.work_description.split('\n').map(line =>
        ({name:line.trim(), day:l.log_date, km:l.odometer}))),
      ...parts.map(p => ({name:p.part_name.trim(), day:p.replaced_date, km:p.odometer}))
    ].filter(h => h.name && h.name.length <= 120).sort((a,b) => b.day.localeCompare(a.day) || b.km - a.km);
    showReminderCount(document.getElementById('dueCount'), reminders);
    const refresh = () => renderReminders(content, car);
    content.innerHTML = `
      <div class="d-flex align-items-center justify-content-between flex-wrap gap-2 mb-3">
        <div><h5 class="mb-1">Ближайшие сроки</h5>
          <div class="text-secondary small">${serviceDate(date)} · ${current_odometer.toLocaleString('ru')} км</div>
        </div>
        <button class="btn btn-purple btn-sm" data-action="add">+ Настроить интервал</button>
      </div>
      <div class="d-grid gap-2">
        ${reminders.map(reminderCard).join('') || '<div class="autogo-empty-state">Задайте интервал для масла, фильтров или другой работы. Сроки из книжки и проверок появятся здесь автоматически.</div>'}
      </div>
      <button class="btn btn-sm btn-outline-purple mt-3" data-action="document">+ Техосмотр или страховка</button>`;
    content.onclick = async event => {
      const button = event.target.closest('[data-action]');
      if (!button) return;
      const item = reminders[button.dataset.item];
      const action = button.dataset.action;
      if (action === 'add' || action === 'edit') {
        openInterval(car, date, item, history, refresh);
      } else if (action === 'remove') {
        if (!confirm('Удалить интервал? История обслуживания сохранится.')) return;
        try {
          await api(url + '/intervals/' + item.id, {method:'DELETE'});
          refresh();
        } catch (err) { alert(err.message); }
      } else if (action === 'document' || item.kind === 'document') {
        openInspectionModal(car);
        if (item) document.getElementById('inspectionType').value = item.type;
      } else {
        openServiceForm(car);
        serviceFields.work_description.value = item.based_on;
      }
    };
  } catch (err) {
    content.innerHTML = `<div class="alert alert-danger">${esc(err.message)}</div>`;
  }
}
