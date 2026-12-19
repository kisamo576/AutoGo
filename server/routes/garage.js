const express = require('express');
const db = require('../db');
const { requireAuth } = require('../middleware/auth');
const { stations } = require('../../grodno-stations.json');
const { stations: places } = require('../../grodno-services.json');

const reminderService = require('../services/reminders');
const router = express.Router();
router.use(requireAuth);

function loadOwnCar(req, res, next) {
  const car = db.prepare('SELECT * FROM garage_cars WHERE id = ?').get(req.params.carId);
  if (!car) return res.status(404).json({ error: 'Автомобиль не найден' });
  if (car.user_id !== req.user.id) return res.status(403).json({ error: 'Это не ваш автомобиль' });
  req.car = car;
  next();
}

router.get('/', (req, res) => {
  const cars = db.prepare('SELECT * FROM garage_cars WHERE user_id = ? ORDER BY created_at DESC').all(req.user.id);
  res.json({ cars });
});

router.post('/', (req, res) => {
  const { brand, model, year, vin, plate_number, fuel_type, engine_volume, odometer, photo_url, note } = req.body || {};
  if (!brand || !model) return res.status(400).json({ error: 'Укажите марку и модель' });
  const validFuelTypes = ['petrol', 'diesel', 'electric', 'hybrid'];
  const ft = validFuelTypes.includes(fuel_type) ? fuel_type : 'petrol';

  const info = db.prepare(`INSERT INTO garage_cars
    (user_id, brand, model, year, vin, plate_number, fuel_type, engine_volume, odometer, photo_url, note)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    req.user.id, brand, model, year || null, vin || null, plate_number || null,
    ft, engine_volume || null, odometer || 0, photo_url || null, note || null
  );
  const car = db.prepare('SELECT * FROM garage_cars WHERE id = ?').get(info.lastInsertRowid);
  res.status(201).json({ car });
});

router.get('/:carId', loadOwnCar, (req, res) => {
  res.json({ car: req.car });
});

router.put('/:carId', loadOwnCar, (req, res) => {
  const { brand, model, year, vin, plate_number, fuel_type, engine_volume, odometer, photo_url, note } = req.body || {};
  const c = req.car;
  db.prepare(`UPDATE garage_cars SET brand=?, model=?, year=?, vin=?, plate_number=?, fuel_type=?,
    engine_volume=?, odometer=?, photo_url=?, note=? WHERE id=?`).run(
    brand ?? c.brand, model ?? c.model, year ?? c.year, vin ?? c.vin, plate_number ?? c.plate_number,
    fuel_type ?? c.fuel_type, engine_volume ?? c.engine_volume, odometer ?? c.odometer,
    photo_url ?? c.photo_url, note ?? c.note, c.id
  );
  const updated = db.prepare('SELECT * FROM garage_cars WHERE id = ?').get(c.id);
  res.json({ car: updated });
});

router.delete('/:carId', loadOwnCar, (req, res) => {
  db.prepare('DELETE FROM garage_cars WHERE id = ?').run(req.car.id);
  res.json({ ok: true });
});

router.get('/:carId/fuel-logs', loadOwnCar, (req, res) => {
  const logs = db.prepare('SELECT * FROM fuel_logs WHERE car_id = ? ORDER BY log_date DESC, id DESC').all(req.car.id);
  res.json({ logs });
});

router.post('/:carId/fuel-logs', loadOwnCar, (req, res) => {
  const { entry_type, log_date, amount, cost, odometer, station, note } = req.body || {};
  if (!['fuel', 'charge'].includes(entry_type)) return res.status(400).json({ error: 'entry_type должен быть fuel или charge' });
  if (!log_date || amount == null || cost == null || odometer == null) {
    return res.status(400).json({ error: 'Укажите дату, объём/количество, стоимость и пробег' });
  }
  const { station_id = null } = req.body;
  const site = stations.find(s => s.id === station_id);
  if (station_id !== null) {
    if (!site || site.type !== entry_type) {
      return res.status(400).json({ error: 'Станция не найдена или не подходит для этой записи' });
    }
    if (!Number.isFinite(amount) || amount <= 0 || !Number.isFinite(cost) || cost < 0 ||
        !Number.isSafeInteger(odometer) || odometer < 0 || !/^\d{4}-\d{2}-\d{2}$/.test(log_date) ||
        !Number.isFinite(Date.parse(log_date)) || new Date(log_date).toISOString().slice(0, 10) !== log_date) {
      return res.status(400).json({ error: 'Проверьте дату, количество, стоимость и пробег' });
    }
  }
  const label = site ? `${site.name} · ${site.address}` : station;
  const info = db.prepare(`INSERT INTO fuel_logs (car_id, entry_type, log_date, amount, cost, odometer, station, note, station_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(req.car.id, entry_type, log_date, amount, cost, odometer, label || null, note || null, station_id);

  if (odometer > req.car.odometer) {
    db.prepare('UPDATE garage_cars SET odometer = ? WHERE id = ?').run(odometer, req.car.id);
  }

  const log = db.prepare('SELECT * FROM fuel_logs WHERE id = ?').get(info.lastInsertRowid);
  res.status(201).json({ log });
});

router.delete('/:carId/fuel-logs/:logId', loadOwnCar, (req, res) => {
  const log = db.prepare('SELECT * FROM fuel_logs WHERE id = ? AND car_id = ?').get(req.params.logId, req.car.id);
  if (!log) return res.status(404).json({ error: 'Запись не найдена' });
  db.prepare('DELETE FROM fuel_logs WHERE id = ?').run(log.id);
  res.json({ ok: true });
});

router.get('/:carId/fuel-stats', loadOwnCar, (req, res) => {
  const logs = db.prepare('SELECT * FROM fuel_logs WHERE car_id = ? ORDER BY odometer ASC, log_date ASC').all(req.car.id);

  let totalCost = 0;
  let totalAmount = 0;
  let totalFuelDistance = 0;
  const consumptionSegments = [];

  for (let i = 0; i < logs.length; i++) {
    totalCost += logs[i].cost;
    totalAmount += logs[i].amount;
    if (i > 0) {
      const distance = logs[i].odometer - logs[i - 1].odometer;
      if (distance > 0) {
        totalFuelDistance += distance;
        consumptionSegments.push({
          from_odometer: logs[i - 1].odometer,
          to_odometer: logs[i].odometer,
          distance,
          amount: logs[i].amount,
          per_100km: Math.round((logs[i].amount / distance) * 100 * 100) / 100,
          entry_type: logs[i].entry_type
        });
      }
    }
  }

  const avgPer100km = consumptionSegments.length
    ? Math.round((consumptionSegments.reduce((s, x) => s + x.amount, 0) / totalFuelDistance) * 100 * 100) / 100
    : null;

  res.json({
    totalEntries: logs.length,
    totalCost: Math.round(totalCost * 100) / 100,
    totalAmount: Math.round(totalAmount * 100) / 100,
    totalDistance: totalFuelDistance,
    avgCostPerKm: totalFuelDistance ? Math.round((totalCost / totalFuelDistance) * 100) / 100 : null,
    avgPer100km,
    segments: consumptionSegments
  });
});

const fields = `id, car_id, log_date, odometer, work_description, cost, next_due_odometer,
  next_due_date, note, created_at, workshop, place_id, parts_cost, labor_cost, receipt IS NOT NULL AS has_receipt`;

router.get('/:carId/maintenance', loadOwnCar, (req, res) => {
  const logs = db.prepare(`SELECT ${fields} FROM maintenance_logs
    WHERE car_id = ? ORDER BY log_date DESC, id DESC`).all(req.car.id);
  res.json({ logs });
});

router.get('/:carId/maintenance/:logId/receipt', loadOwnCar, (req, res) => {
  const row = db.prepare('SELECT receipt FROM maintenance_logs WHERE id = ? AND car_id = ?')
    .get(req.params.logId, req.car.id);
  res.set('Cache-Control', 'private, no-store');
  if (!row?.receipt) return res.status(404).json({ error: 'Чек не найден' });
  res.set('X-Content-Type-Options', 'nosniff').type('image/jpeg').send(Buffer.from(row.receipt));
});

function validDate(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
}

function validMoney(value) {
  return Number.isFinite(value) && value >= 0 && value <= 100000000 &&
    Math.abs(value * 100 - Math.round(value * 100)) < 0.00001;
}

// Only this authenticated route needs a larger body for a compressed JPEG.
const parseVisit = express.json({ type: 'application/vnd.autogo.service+json', limit: '3mb' });
router.post('/:carId/maintenance', loadOwnCar, (req, res, next) => {
  parseVisit(req, res, err => {
    if (!err) return next();
    res.status(err.status === 413 ? 413 : 400).json({ error: 'Проверьте размер фото и формат записи' });
  });
}, (req, res) => {
  const { log_date, odometer, work_description, workshop = '', note = '', place_id = null,
    parts_cost, labor_cost, cost = 0, next_due_date = null, next_due_odometer = null, receipt } = req.body || {};
  const place = places.find(p => p.id === place_id);
  if (place_id !== null && !place) return res.status(400).json({error:'Место не найдено на карте'});
  if (!validDate(log_date) || !Number.isSafeInteger(odometer) || odometer < 0 ||
      typeof work_description !== 'string' || !work_description.trim() || work_description.length > 500 ||
      typeof workshop !== 'string' || workshop.length > 120 || typeof note !== 'string' || note.length > 1500) {
    return res.status(400).json({ error: 'Проверьте дату, пробег, работы и комментарий' });
  }
  if ((next_due_date != null && (!validDate(next_due_date) || next_due_date <= log_date)) ||
      (next_due_odometer != null && (!Number.isSafeInteger(next_due_odometer) || next_due_odometer <= odometer))) {
    return res.status(400).json({ error: 'Следующее ТО должно быть позже текущего по дате и пробегу' });
  }
  const split = parts_cost !== undefined || labor_cost !== undefined;
  if (split ? !validMoney(parts_cost) || !validMoney(labor_cost) : !validMoney(cost)) {
    return res.status(400).json({ error: 'Введите неотрицательную стоимость с точностью до цента' });
  }
  const total = split ? (Math.round(parts_cost * 100) + Math.round(labor_cost * 100)) / 100 : cost;
  let photo = null;
  if (receipt != null) {
    if (typeof receipt === 'string') photo = Buffer.from(receipt, 'base64');
    if (!photo || photo.length < 20 || photo.length > 2 * 1024 * 1024 ||
        photo.toString('base64') !== receipt || photo.readUIntBE(0, 3) !== 0xffd8ff ||
        photo.readUInt16BE(photo.length - 2) !== 0xffd9) {
      return res.status(400).json({ error: 'Нужен чек в формате JPEG до 2 МБ после сжатия' });
    }
  }
  const info = db.prepare(`INSERT INTO maintenance_logs
    (car_id, log_date, odometer, work_description, cost, next_due_odometer, next_due_date,
      note, workshop, parts_cost, labor_cost, receipt, place_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    req.car.id, log_date, odometer, work_description.trim(), total, next_due_odometer, next_due_date,
    note.trim() || null, place ? place.name + ' · ' + place.address : workshop.trim() || null,
    parts_cost ?? null, labor_cost ?? null, photo, place_id
  );
  if (odometer > req.car.odometer) {
    db.prepare('UPDATE garage_cars SET odometer = ? WHERE id = ?').run(odometer, req.car.id);
  }
  const log = db.prepare(`SELECT ${fields} FROM maintenance_logs WHERE id = ?`).get(info.lastInsertRowid);
  res.status(201).json({ log });
});

router.delete('/:carId/maintenance/:logId', loadOwnCar, (req, res) => {
  const log = db.prepare('SELECT id FROM maintenance_logs WHERE id = ? AND car_id = ?').get(req.params.logId, req.car.id);
  if (!log) return res.status(404).json({ error: 'Запись не найдена' });
  db.prepare('DELETE FROM maintenance_logs WHERE id = ?').run(log.id);
  res.json({ ok: true });
});

router.get('/:carId/maintenance-reminders', loadOwnCar, (req, res) => {
  res.json({current_odometer:req.car.odometer, reminders:reminderService.maintenance(req.car)});
});

router.get('/:carId/reminders', loadOwnCar, (req, res) => {
  res.json(reminderService.overview(req.car));
});

function saveInterval(req, res) {
  const {title, base_date, base_km, every_km = null, every_months = null,
    warn_km = 1000, warn_days = 30} = req.body || {};
  const between = (n, min, max) => Number.isInteger(n) && n >= min && n <= max;
  if (typeof title !== 'string' || !title.trim() || title.length > 120 || /[\r\n]/.test(title) ||
      !validDate(base_date) || base_date > reminderService.today() || !between(base_km, 0, req.car.odometer)) {
    return res.status(400).json({error:'Проверьте название, дату и пробег последнего ТО. Пробег не должен превышать текущий.'});
  }
  if ((every_km == null && every_months == null) ||
      (every_km != null && !between(every_km, 1, 1000000)) ||
      (every_months != null && !between(every_months, 1, 600)) ||
      !between(warn_km, 0, 1000000) || !between(warn_days, 0, 3650)) {
    return res.status(400).json({error:'Задайте интервал в километрах или месяцах и проверьте пороги предупреждения.'});
  }
  const key = reminderService.workKey(title);
  const id = req.params.ruleId;
  const duplicate = db.prepare('SELECT id FROM service_intervals WHERE car_id = ? AND work_key = ?').get(req.car.id, key);
  if (duplicate && duplicate.id !== Number(id)) {
    return res.status(409).json({error:'Для этой работы уже есть напоминание. Измените его в списке.'});
  }
  const values = [title.trim(), key, base_date, base_km, every_km, every_months, warn_km, warn_days, req.car.id];
  if (id) {
    const change = db.prepare(`UPDATE service_intervals SET title=?, work_key=?, base_date=?, base_km=?,
      every_km=?, every_months=?, warn_km=?, warn_days=? WHERE car_id=? AND id=?`).run(...values, id);
    if (!change.changes) return res.status(404).json({error:'Напоминание не найдено'});
  } else {
    db.prepare(`INSERT INTO service_intervals
      (title, work_key, base_date, base_km, every_km, every_months, warn_km, warn_days, car_id)
      VALUES (?,?,?,?,?,?,?,?,?)`).run(...values);
  }
  res.status(id ? 200 : 201).json(reminderService.overview(req.car));
}

router.post('/:carId/intervals', loadOwnCar, saveInterval);
router.put('/:carId/intervals/:ruleId', loadOwnCar, saveInterval);
router.delete('/:carId/intervals/:ruleId', loadOwnCar, (req, res) => {
  const result = db.prepare('DELETE FROM service_intervals WHERE id=? AND car_id=?').run(req.params.ruleId, req.car.id);
  if (!result.changes) return res.status(404).json({error:'Напоминание не найдено'});
  res.json({ok:true});
});

router.get('/:carId/parts', loadOwnCar, (req, res) => {
  const parts = db.prepare('SELECT * FROM part_replacements WHERE car_id = ? ORDER BY replaced_date DESC, id DESC').all(req.car.id);
  res.json({ parts });
});

router.post('/:carId/parts', loadOwnCar, (req, res) => {
  const { replaced_date, odometer, part_name, cost, note } = req.body || {};
  if (!replaced_date || !part_name) {
    return res.status(400).json({ error: 'Укажите дату и название детали' });
  }
  const info = db.prepare(`INSERT INTO part_replacements (car_id, replaced_date, odometer, part_name, cost, note)
    VALUES (?, ?, ?, ?, ?, ?)`).run(
    req.car.id, replaced_date, odometer ?? null, part_name, cost || 0, note || null
  );
  if (odometer && odometer > req.car.odometer) {
    db.prepare('UPDATE garage_cars SET odometer = ? WHERE id = ?').run(odometer, req.car.id);
  }
  const part = db.prepare('SELECT * FROM part_replacements WHERE id = ?').get(info.lastInsertRowid);
  res.status(201).json({ part });
});

router.delete('/:carId/parts/:partId', loadOwnCar, (req, res) => {
  const part = db.prepare('SELECT * FROM part_replacements WHERE id = ? AND car_id = ?').get(req.params.partId, req.car.id);
  if (!part) return res.status(404).json({ error: 'Запись не найдена' });
  db.prepare('DELETE FROM part_replacements WHERE id = ?').run(part.id);
  res.json({ ok: true });
});

router.get('/:carId/inspections', loadOwnCar, (req, res) => {
  const inspections = db.prepare('SELECT * FROM inspections WHERE car_id = ? ORDER BY expiry_date ASC, id DESC').all(req.car.id);
  res.json({ inspections });
});

router.post('/:carId/inspections', loadOwnCar, (req, res) => {
  const { inspection_type, issued_date, expiry_date, cost, note } = req.body || {};
  const validTypes = ['tech_inspection', 'insurance', 'other'];
  if (!validTypes.includes(inspection_type)) {
    return res.status(400).json({ error: 'inspection_type должен быть tech_inspection, insurance или other' });
  }
  if (!validDate(expiry_date)) return res.status(400).json({ error: 'Укажите дату, до которой действует проверка' });

  const info = db.prepare(`INSERT INTO inspections (car_id, inspection_type, issued_date, expiry_date, cost, note)
    VALUES (?, ?, ?, ?, ?, ?)`).run(
    req.car.id, inspection_type, issued_date || null, expiry_date, cost ?? null, note || null
  );
  const inspection = db.prepare('SELECT * FROM inspections WHERE id = ?').get(info.lastInsertRowid);
  res.status(201).json({ inspection });
});

router.delete('/:carId/inspections/:inspectionId', loadOwnCar, (req, res) => {
  const inspection = db.prepare('SELECT * FROM inspections WHERE id = ? AND car_id = ?').get(req.params.inspectionId, req.car.id);
  if (!inspection) return res.status(404).json({ error: 'Запись не найдена' });
  db.prepare('DELETE FROM inspections WHERE id = ?').run(inspection.id);
  res.json({ ok: true });
});

router.get('/:carId/inspection-reminders', loadOwnCar, (req, res) => {
  res.json({reminders:reminderService.inspections(req.car)});
});

module.exports = router;
