const db = require('../db');

const workKey = text => text.trim().toLowerCase().replace(/\s+/g, ' ');
const today = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Minsk' }).format(new Date());

function addMonths(date, count) {
  const d = new Date(date);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + count + 1, 0);
  d.setUTCDate(Math.min(day, d.getUTCDate()));
  return d.toISOString().slice(0, 10);
}

function statusFor(km, days, warnKm, warnDays) {
  if (km < 0 || days < 0) return 'overdue';
  if (km === 0 || days === 0) return 'due';
  if ((km != null && km <= warnKm) || (days != null && days <= warnDays)) return 'soon';
  return 'ok';
}

function assess(item, car, date) {
  const km = item.next_due_odometer == null ? null : item.next_due_odometer - car.odometer;
  const days = item.next_due_date ? (Date.parse(item.next_due_date) - Date.parse(date)) / 86400000 : null;
  let status = statusFor(km, days, item.warn_km ?? 1000, item.warn_days ?? 30);
  if (status === 'ok' && item.every_km && km == null) status = 'incomplete';
  return {...item, km_left:km, days_left:days, status,
    is_due:status === 'due' || status === 'overdue', is_due_soon:status === 'soon'};
}

function maintenance(car, date = today()) {
  const rules = db.prepare('SELECT * FROM service_intervals WHERE car_id = ?').all(car.id);
  const logs = db.prepare(`SELECT id, log_date, odometer, work_description, next_due_date, next_due_odometer
    FROM maintenance_logs WHERE car_id = ? ORDER BY log_date DESC, id DESC`).all(car.id);
  const parts = db.prepare('SELECT part_name, replaced_date, odometer FROM part_replacements WHERE car_id = ?').all(car.id);
  // Match a single line of a multi-work visit, never a partial word.
  const latest = new Map();
  function remember(name, day, km) {
    const key = workKey(name);
    const previous = latest.get(key);
    if (!previous || day > previous.day || (day === previous.day && km > previous.km)) {
      latest.set(key, {day, km});
    }
  }
  for (const log of logs) {
    remember(log.work_description, log.log_date, log.odometer);
    for (const line of log.work_description.split('\n')) remember(line, log.log_date, log.odometer);
  }
  for (const part of parts) {
    if (Number.isFinite(Date.parse(part.replaced_date))) remember(part.part_name, part.replaced_date, part.odometer);
  }
  const items = rules.map(rule => {
    const visit = latest.get(rule.work_key);
    const newer = visit && (visit.day > rule.base_date ||
      (visit.day === rule.base_date && visit.km > rule.base_km));
    const lastDate = newer ? visit.day : rule.base_date;
    const lastKm = newer ? visit.km : rule.base_km;
    return { ...rule, kind:'interval', based_on:rule.title, last_date:lastDate, last_km:lastKm,
      next_due_odometer:rule.every_km && lastKm != null ? lastKm + rule.every_km : null,
      next_due_date:rule.every_months ? addMonths(lastDate, rule.every_months) : null };
  });

  // One-off plans remain in history, but a later visit supersedes the old deadline.
  const seen = new Set(rules.map(rule => rule.work_key));
  for (const log of logs) {
    const key = workKey(log.work_description);
    if (seen.has(key)) continue;
    seen.add(key);
    if (!log.next_due_date && log.next_due_odometer == null) continue;
    if (latest.get(key).day > log.log_date) continue;
    items.push({kind:'once', id:log.id, based_on:log.work_description,
      next_due_odometer:log.next_due_odometer, next_due_date:log.next_due_date});
  }
  return items.map(item => assess(item, car, date));
}

function inspections(car, date = today()) {
  const rows = db.prepare('SELECT id, inspection_type, expiry_date FROM inspections WHERE car_id = ? ORDER BY expiry_date DESC, id DESC').all(car.id);
  const names = {tech_inspection:'Техосмотр', insurance:'Страховка', other:'Другое'};
  const seen = new Set();
  const result = [];
  for (const row of rows) {
    const type = row.inspection_type;
    if (type !== 'other' && seen.has(type)) continue;
    seen.add(type);
    result.push(assess({kind:'document', id:row.id, type, label:names[type], based_on:names[type],
      expiry_date:row.expiry_date, next_due_date:row.expiry_date}, car, date));
  }
  return result.reverse();
}

function overview(car) {
  const date = today();
  const order = ['overdue', 'due', 'soon', 'ok'];
  const reminders = [...maintenance(car, date), ...inspections(car, date)];
  reminders.sort((a,b) => order.indexOf(a.status) - order.indexOf(b.status) ||
    (a.days_left ?? Infinity) - (b.days_left ?? Infinity) || (a.km_left ?? Infinity) - (b.km_left ?? Infinity));
  return {date, current_odometer:car.odometer, reminders};
}

module.exports = {maintenance, inspections, overview, workKey, today, addMonths, statusFor};
