const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

const tmpDbPath = path.join(os.tmpdir(), `autogo-test-${Date.now()}.db`);
process.env.AUTOGO_DB_PATH = tmpDbPath;
process.env.JWT_SECRET = 'test_secret';

const app = require('../server/index.js');
const db = require('../server/db.js');

let server;
let baseUrl;

test.before(async () => {
  await new Promise((resolve) => {
    server = app.listen(0, () => {
      baseUrl = `http://localhost:${server.address().port}`;
      resolve();
    });
  });
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  db.close();
  fs.rmSync(tmpDbPath, { force: true });
});

function extractCookie(response) {
  const setCookie = response.headers.get('set-cookie');
  return setCookie ? setCookie.split(';')[0] : null;
}

test('GET /api/health возвращает статус ok', async () => {
  const res = await fetch(`${baseUrl}/api/health`);
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.status, 'ok');
  assert.equal(data.db, 'ok');
});

test('регистрация и получение текущего пользователя', async () => {
  const email = `test_${Date.now()}@example.com`;
  const res = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: 'password123', name: 'Тест Тестов' })
  });
  assert.equal(res.status, 201);
  const cookie = extractCookie(res);
  assert.ok(cookie, 'ожидалась cookie сессии после регистрации');

  const meRes = await fetch(`${baseUrl}/api/auth/me`, { headers: { Cookie: cookie } });
  const meData = await meRes.json();
  assert.equal(meData.user.email, email);
});

test('без авторизации гараж недоступен', async () => {
  const res = await fetch(`${baseUrl}/api/garage`);
  assert.equal(res.status, 401);
});

test('полный цикл: авто → заправка → статистика расхода', async () => {
  const email = `garage_${Date.now()}@example.com`;
  const registerRes = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: 'password123', name: 'Гараж Тестов' })
  });
  const cookie = extractCookie(registerRes);
  const authHeaders = { 'Content-Type': 'application/json', Cookie: cookie };

  const carRes = await fetch(`${baseUrl}/api/garage`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({ brand: 'Toyota', model: 'Corolla', year: 2021, odometer: 10000 })
  });
  assert.equal(carRes.status, 201);
  const { car } = await carRes.json();

  await fetch(`${baseUrl}/api/garage/${car.id}/fuel-logs`, {
    method: 'POST', headers: authHeaders,
    body: JSON.stringify({ entry_type: 'fuel', log_date: '2026-01-01', amount: 30, cost: 45, odometer: 10400 })
  });
  await fetch(`${baseUrl}/api/garage/${car.id}/fuel-logs`, {
    method: 'POST', headers: authHeaders,
    body: JSON.stringify({ entry_type: 'fuel', log_date: '2026-01-10', amount: 28, cost: 42, odometer: 10800 })
  });

  const statsRes = await fetch(`${baseUrl}/api/garage/${car.id}/fuel-stats`, { headers: authHeaders });
  const stats = await statsRes.json();
  assert.equal(stats.totalEntries, 2);
  assert.equal(stats.totalDistance, 400);
  assert.equal(stats.avgPer100km, 7);
});

test('запчасти и проверки: добавление и напоминания', async () => {
  const email = `parts_${Date.now()}@example.com`;
  const registerRes = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: 'password123', name: 'Запчасти Тестов' })
  });
  const cookie = extractCookie(registerRes);
  const authHeaders = { 'Content-Type': 'application/json', Cookie: cookie };

  const carRes = await fetch(`${baseUrl}/api/garage`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({ brand: 'Honda', model: 'Civic', year: 2019, odometer: 50000 })
  });
  const { car } = await carRes.json();

  const partRes = await fetch(`${baseUrl}/api/garage/${car.id}/parts`, {
    method: 'POST', headers: authHeaders,
    body: JSON.stringify({ replaced_date: '2026-01-01', odometer: 50100, part_name: 'Тормозные колодки', cost: 80 })
  });
  assert.equal(partRes.status, 201);

  const partsListRes = await fetch(`${baseUrl}/api/garage/${car.id}/parts`, { headers: authHeaders });
  const partsList = await partsListRes.json();
  assert.equal(partsList.parts.length, 1);

  const pastDate = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const inspRes = await fetch(`${baseUrl}/api/garage/${car.id}/inspections`, {
    method: 'POST', headers: authHeaders,
    body: JSON.stringify({ inspection_type: 'insurance', expiry_date: pastDate })
  });
  assert.equal(inspRes.status, 201);

  const remindersRes = await fetch(`${baseUrl}/api/garage/${car.id}/inspection-reminders`, { headers: authHeaders });
  const reminders = await remindersRes.json();
  assert.equal(reminders.reminders.length, 1);
  assert.equal(reminders.reminders[0].is_due, true);
});

test('данные гаража сохраняются и видны после повторного запроса', async () => {
  const email = `persist_${Date.now()}@example.com`;
  const registerRes = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: 'password123', name: 'Персист Тестов' })
  });
  const cookie = extractCookie(registerRes);
  const authHeaders = { 'Content-Type': 'application/json', Cookie: cookie };

  const carRes = await fetch(`${baseUrl}/api/garage`, {
    method: 'POST', headers: authHeaders,
    body: JSON.stringify({ brand: 'Mazda', model: '3', year: 2020, odometer: 15000 })
  });
  const { car } = await carRes.json();

  const reloadRes = await fetch(`${baseUrl}/api/garage/${car.id}`, { headers: authHeaders });
  const reload = await reloadRes.json();
  assert.equal(reload.car.brand, 'Mazda');
  assert.equal(reload.car.model, '3');
  assert.equal(reload.car.odometer, 15000);
});

test('форум: создание темы и ответа', async () => {
  const email = `forum_${Date.now()}@example.com`;
  const registerRes = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: 'password123', name: 'Форум Тестов' })
  });
  const cookie = extractCookie(registerRes);
  const authHeaders = { 'Content-Type': 'application/json', Cookie: cookie };

  const { categories } = await (await fetch(`${baseUrl}/api/forum/categories`)).json();
  assert.ok(categories.length > 0);

  const topicRes = await fetch(`${baseUrl}/api/forum/topics`, {
    method: 'POST', headers: authHeaders,
    body: JSON.stringify({ category_id: categories[0].id, title: 'Тестовая тема', content: 'Текст темы' })
  });
  assert.equal(topicRes.status, 201);
  const { topic } = await topicRes.json();

  const postRes = await fetch(`${baseUrl}/api/forum/topics/${topic.id}/posts`, {
    method: 'POST', headers: authHeaders,
    body: JSON.stringify({ content: 'Ответ в теме' })
  });
  assert.equal(postRes.status, 201);

  const detailRes = await fetch(`${baseUrl}/api/forum/topics/${topic.id}`);
  const detail = await detailRes.json();
  assert.equal(detail.posts.length, 2);
});

test('агент поиска возвращает результат из локальной базы знаний без сети', async () => {
  const email = `agent_${Date.now()}@example.com`;
  const registerRes = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: 'password123', name: 'Агент Тестов' })
  });
  const cookie = extractCookie(registerRes);

  const res = await fetch(`${baseUrl}/api/agent/search`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ query: 'стук в подвеске' })
  });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.ok(data.results.length > 0);
  assert.ok(data.suggested_communities.length > 0);
});

test('агент поиска подключает бесплатный Stack Exchange API', async () => {
  const email = `agentse_${Date.now()}@example.com`;
  const registerRes = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: 'password123', name: 'Агент SE Тестов' })
  });
  const cookie = extractCookie(registerRes);

  const res = await fetch(`${baseUrl}/api/agent/search`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ query: 'brake noise' })
  });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.ok(data.results.some(r => r.source === 'mechanics.stackexchange.com'));
});

test('документация: фильтрация по марке', async () => {
  const res = await fetch(`${baseUrl}/api/docs?brand=Toyota`);
  const data = await res.json();
  assert.ok(data.docs.length > 0);
  assert.ok(data.docs.every(d => d.brand === 'Toyota'));
});

test('жалобы требуют входа, а очередь и решения доступны только администратору', async () => {
  const send = body => fetch(`${baseUrl}/api/reports`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  assert.equal((await send({ ad_id: 1, reason: 'spam' })).status, 401);
  assert.equal((await fetch(`${baseUrl}/api/reports`)).status, 401);

  const session = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'user@autogo.local', password: 'user12345' })
  });
  const headers = { 'Content-Type': 'application/json', Cookie: extractCookie(session) };
  assert.equal((await fetch(`${baseUrl}/api/reports`, { headers })).status, 403);
  assert.equal((await fetch(`${baseUrl}/api/reports/1`, {
    method: 'PATCH', headers, body: JSON.stringify({ status: 'resolved' })
  })).status, 403);
});

test('жалоба сохраняется, фильтруется и может быть рассмотрена только один раз', async () => {
  async function signIn(email, password) {
    const response = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password })
    });
    assert.equal(response.status, 200);
    return { 'Content-Type': 'application/json', Cookie: extractCookie(response) };
  }

  const userHeaders = await signIn('user@autogo.local', 'user12345');
  const adminHeaders = await signIn('admin@autogo.local', 'admin123');
  const send = body => fetch(`${baseUrl}/api/reports`, {
    method: 'POST', headers: userHeaders, body: JSON.stringify(body)
  });
  const list = status => fetch(`${baseUrl}/api/reports?status=${status}`, { headers: adminHeaders });

  assert.equal((await send({ ad_id: 999999, reason: 'spam' })).status, 400);
  assert.equal((await send({ ad_id: 1, reason: 'invalid' })).status, 400);
  assert.equal((await send({ ad_id: 1, reason: 'other', comment: ' ' })).status, 400);
  assert.equal((await send({ ad_id: 1, reason: 'spam', comment: 'а'.repeat(501) })).status, 400);
  assert.equal((await list('invalid')).status, 400);

  const body = { ad_id: 1001, reason: 'wrong_price', comment: '  Цена в описании отличается  ' };
  const attempts = await Promise.all([send(body), send(body)]);
  assert.deepEqual(attempts.map(response => response.status).sort(), [201, 409]);
  const { report } = await attempts.find(response => response.status === 201).json();
  assert.equal(report.status, 'pending');

  const pending = await (await list('pending')).json();
  assert.equal(pending.pending, 1);
  assert.equal(pending.reports[0].id, report.id);
  assert.equal(pending.reports[0].comment, 'Цена в описании отличается');

  const review = status => fetch(`${baseUrl}/api/reports/${report.id}`, {
    method: 'PATCH', headers: adminHeaders, body: JSON.stringify({ status })
  });
  const reviewResponse = await review('resolved');
  assert.equal(reviewResponse.status, 200);
  assert.ok((await reviewResponse.json()).report.reviewed_at);
  assert.equal((await review('dismissed')).status, 409);

  const resolved = await (await list('resolved')).json();
  assert.equal(resolved.reports[0].id, report.id);
  assert.equal(resolved.pending, 0);
  assert.equal((await send(body)).status, 201);
});

test('ответ видит только автор, скрытое объявление можно вернуть в каталог', async () => {
  async function login(email, password) {
    const response = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password })
    });
    assert.equal(response.status, 200);
    return extractCookie(response);
  }

  const userCookie = await login('user@autogo.local', 'user12345');
  const adminCookie = await login('admin@autogo.local', 'admin123');
  const request = (path, cookie, method = 'GET', body) => fetch(baseUrl + path, {
    method,
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const adId = 1002;
  const listing = { ad_id: adId, reason: 'misleading' };
  const created = await request('/api/reports', userCookie, 'POST', listing);
  assert.equal(created.status, 201);
  const { report } = await created.json();
  const reviewPath = '/api/reports/' + report.id;
  const visibilityPath = '/api/reports/listings/' + adId + '/visibility';

  const decision = { status: 'resolved', hide: true, reply: 'Сведения проверены, объявление скрыто.' };
  assert.equal((await request(reviewPath, userCookie, 'PATCH', decision)).status, 403);
  assert.equal((await request(reviewPath, adminCookie, 'PATCH', { ...decision, reply: 'a'.repeat(1001) })).status, 400);
  assert.equal((await request(reviewPath, adminCookie, 'PATCH', { ...decision, status: 'dismissed' })).status, 400);
  assert.equal((await request(reviewPath, adminCookie, 'PATCH', decision)).status, 200);

  const mine = await (await request('/api/reports/mine', userCookie)).json();
  const own = mine.reports.find(item => item.id === report.id);
  assert.equal(own.reply, decision.reply);
  assert.equal(own.listing_hidden, 1);
  const adminMine = await (await request('/api/reports/mine', adminCookie)).json();
  assert.ok(adminMine.reports.every(item => item.id !== report.id));
  assert.equal((await fetch(baseUrl + '/api/reports/mine')).status, 401);

  const hiddenScript = await fetch(baseUrl + '/cars.js');
  assert.equal(hiddenScript.headers.get('cache-control'), 'no-store');
  assert.ok((await hiddenScript.text()).startsWith('globalThis.autoGoHiddenListings = [1002];'));
  assert.equal((await request('/api/reports', userCookie, 'POST', listing)).status, 409);
  assert.equal((await request(visibilityPath, userCookie, 'PUT', { hidden: false })).status, 403);
  assert.equal((await request(visibilityPath, adminCookie, 'PUT', { hidden: false })).status, 200);

  const restoredScript = await fetch(baseUrl + '/cars.js');
  assert.ok((await restoredScript.text()).startsWith('globalThis.autoGoHiddenListings = [];'));
  const afterRestore = await (await request('/api/reports/mine', userCookie)).json();
  const restored = afterRestore.reports.find(item => item.id === report.id);
  assert.equal(restored.listing_hidden, 0);
  assert.equal(restored.reply, decision.reply);
  assert.equal((await request(visibilityPath, adminCookie, 'PUT', { hidden: true })).status, 200);
  assert.equal((await request('/api/reports/listings/3/visibility', adminCookie, 'PUT', { hidden: true })).status, 409);
});

test('демо-премиум требует входа, сохраняется и действует 30 дней', async () => {
  const statusUrl = `${baseUrl}/api/premium/status`;
  const purchaseUrl = `${baseUrl}/api/premium/purchase`;
  assert.equal((await fetch(statusUrl)).status, 401);
  assert.equal((await fetch(purchaseUrl, { method: 'POST' })).status, 401);

  const email = `premium_${Date.now()}@example.com`;
  const registration = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: 'password123', name: 'Тест премиума' })
  });
  assert.equal(registration.status, 201);
  const headers = { Cookie: extractCookie(registration) };
  assert.deepEqual(await (await fetch(statusUrl, { headers })).json(), {
    is_premium: false,
    premium_until: null
  });

  const purchase = () => fetch(purchaseUrl, { method: 'POST', headers });
  const started = Date.now();
  const outcomes = await Promise.all([purchase(), purchase()]);
  assert.deepEqual(outcomes.map(response => response.status).sort(), [200, 201]);
  const [one, two] = await Promise.all(outcomes.map(response => response.json()));
  assert.deepEqual(one, two);
  assert.equal(one.is_premium, true);
  const expected = started + 30 * 24 * 60 * 60 * 1000;
  assert.ok(Math.abs(Date.parse(one.premium_until) - expected) < 5000);

  const me = await (await fetch(`${baseUrl}/api/auth/me`, { headers })).json();
  assert.equal(me.user.is_premium, true);
  assert.equal(me.user.premium_until, one.premium_until);

  db.prepare('UPDATE users SET premium_until = ? WHERE email = ?')
    .run('2020-01-01T00:00:00.000Z', email);
  assert.equal((await (await fetch(statusUrl, { headers })).json()).is_premium, false);
  const reactivated = await purchase();
  assert.equal(reactivated.status, 201);
  assert.equal((await reactivated.json()).is_premium, true);
});

test('владелец публикует, редактирует и снимает объявление с публикации', async () => {
  async function signIn(email, password) {
    const response = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password })
    });
    assert.equal(response.status, 200);
    return extractCookie(response);
  }
  const owner = await signIn('user@autogo.local', 'user12345');
  const other = await signIn('admin@autogo.local', 'admin123');
  const request = (path, cookie, method = 'GET', body) => fetch(baseUrl + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

  const body = { model_id: 1, year: 2022, price: 25000, mileage: 50000, description: '  Объявление для теста  ' };
  assert.equal((await request('/api/listings', null, 'POST', body)).status, 401);
  assert.equal((await request('/api/listings', owner, 'POST', { ...body, price: 0 })).status, 400);
  const created = await request('/api/listings', owner, 'POST', body);
  assert.equal(created.status, 201);
  const { listing } = await created.json();
  assert.equal(listing.status, 'published');
  assert.equal(listing.review_status, 'pending');
  assert.equal(listing.description, 'Объявление для теста');
  const url = '/api/listings/' + listing.id;
  assert.equal((await request(url, owner)).status, 200);
  assert.equal((await request(url, other)).status, 404);
  assert.equal((await request(url, other, 'PUT', body)).status, 404);
  assert.equal((await request(url + '/status', other, 'PATCH', { status: 'archived' })).status, 404);
  assert.equal((await (await request('/api/listings/mine', other)).json()).listings.length, 0);

  const edited = await request(url, owner, 'PUT', { ...body, price: 23000, description: 'Новая цена <23001>' });
  assert.equal(edited.status, 200);
  const items = (await (await request('/api/listings/mine', owner)).json()).listings;
  assert.equal(items[0].price, 23000);
  assert.equal(items[0].id, listing.id);
  const catalog = () => fetch(baseUrl + '/cars.js').then(response => response.text());
  assert.doesNotMatch(await catalog(), /Новая цена <23001>/);
  const queuePath = '/api/listing-moderation/queue';
  const moderationPath = '/api/listing-moderation/' + listing.id;
  assert.equal((await request(queuePath, null)).status, 401);
  assert.equal((await request(queuePath, owner)).status, 403);
  const queue = (await (await request(queuePath, other)).json()).listings;
  const pending = queue.find(item => item.id === listing.id);
  assert.equal(pending.price, 23000);
  assert.ok(pending.seller_name);
  const approve = { decision: 'approved', revision: pending.revision };
  assert.equal((await request(moderationPath, owner, 'PATCH', approve)).status, 403);
  assert.equal((await request(moderationPath, other, 'PATCH', { ...approve, revision: listing.revision })).status, 409);
  assert.equal((await request(moderationPath, other, 'PATCH', { ...approve, decision: 'rejected' })).status, 400);
  const rejected = await request(moderationPath, other, 'PATCH', {
    ...approve, decision: 'rejected', reason: '  Уточните цену  '
  });
  assert.equal(rejected.status, 200);
  const rejectedListing = (await (await request(url, owner)).json()).listing;
  assert.equal(rejectedListing.review_status, 'rejected');
  assert.equal(rejectedListing.review_note, 'Уточните цену');
  assert.doesNotMatch(await catalog(), /Новая цена <23001>/);

  const retry = await request(url, owner, 'PUT', { ...body, price: 23001, description: 'Новая цена <23001>' });
  assert.equal(retry.status, 200);
  const retryListing = (await retry.json()).listing;
  assert.equal(retryListing.review_status, 'pending');
  assert.equal(retryListing.review_note, '');
  const decision = { decision: 'approved', revision: retryListing.revision };
  assert.equal((await request(moderationPath, other, 'PATCH', decision)).status, 200);
  assert.equal((await request(moderationPath, other, 'PATCH', decision)).status, 409);
  assert.match(await catalog(), /Новая цена <23001>/);
  assert.equal((await request('/api/reports', other, 'POST', { ad_id: listing.id, reason: 'wrong_price' })).status, 201);
  assert.equal((await request(url + '/status', owner, 'PATCH', { status: 'archived' })).status, 200);
  assert.doesNotMatch(await catalog(), /Новая цена <23001>/);
  assert.equal((await request(url, owner)).status, 200);
  assert.equal((await request(url + '/status', owner, 'PATCH', { status: 'published' })).status, 200);
  assert.match(await catalog(), /Новая цена <23001>/);
});

test('переписка доступна только покупателю и владельцу объявления', async () => {
  const signedIn = async (email, password) => {
    const response = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password })
    });
    assert.equal(response.status, 200);
    return extractCookie(response);
  };
  const buyer = await signedIn('user@autogo.local', 'user12345');
  const moderator = await signedIn('admin@autogo.local', 'admin123');
  const registered = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: `seller_${Date.now()}@example.com`, password: 'password123', name: 'Продавец' })
  });
  assert.equal(registered.status, 201);
  const seller = extractCookie(registered);
  const call = (path, cookie, body, method = body ? 'POST' : 'GET') => fetch(baseUrl + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const created = await call('/api/listings', seller, {
    model_id: 1, year: 2022, price: 22000, mileage: 40000, description: 'Проверка переписки'
  });
  assert.equal(created.status, 201);
  const { listing } = await created.json();
  const inbox = '/api/messages/conversations';
  const question = { listing_id: listing.id, body: '  Машина ещё продаётся?  ' };
  assert.equal((await call(inbox, null)).status, 401);
  assert.equal((await call(inbox, buyer, question)).status, 409);
  const approval = await call('/api/listing-moderation/' + listing.id, moderator, {
    decision: 'approved', revision: listing.revision
  }, 'PATCH');
  assert.equal(approval.status, 200);

  assert.equal((await call(inbox, seller, question)).status, 409);
  assert.equal((await call(inbox, buyer, { ...question, body: ' ' })).status, 400);
  const opened = await call(inbox, buyer, question);
  assert.equal(opened.status, 201);
  const first = await opened.json();
  assert.equal(first.message.body, 'Машина ещё продаётся?');
  const repeated = await (await call(inbox, buyer, { ...question, body: 'Когда можно посмотреть?' })).json();
  assert.equal(repeated.conversation_id, first.conversation_id);
  const sellerInbox = (await (await call(inbox, seller)).json()).conversations;
  assert.equal(sellerInbox[0].id, first.conversation_id);
  assert.equal(sellerInbox[0].listing_id, listing.id);
  assert.equal((await (await call(inbox, moderator)).json()).conversations.length, 0);

  const messages = inbox + '/' + first.conversation_id + '/messages';
  assert.equal((await call(messages, moderator)).status, 404);
  assert.equal((await call(messages, moderator, { body: 'Посторонний ответ' })).status, 404);
  assert.equal((await call(messages, seller, { body: 'Да, в субботу.' })).status, 201);
  const buyerHistory = (await (await call(messages, buyer)).json()).messages;
  assert.deepEqual(buyerHistory.map(item => item.body), ['Машина ещё продаётся?', 'Когда можно посмотреть?', 'Да, в субботу.']);
  const earlier = await (await call(messages + '?before=' + buyerHistory[1].id, seller)).json();
  assert.deepEqual(earlier.messages.map(item => item.body), ['Машина ещё продаётся?']);
});

test('Карта Гродно сохраняет посещения для владельца машины и проверяет тип станции', async () => {
  const { stations } = await (await fetch(baseUrl + '/grodno-stations.json')).json();
  assert.equal(new Set(stations.map(s => s.id)).size, stations.length);
  async function register(prefix) {
    const res = await fetch(baseUrl + '/api/auth/register', {
      method: 'POST', headers: {'Content-Type':'application/json'},
      body: JSON.stringify({email: prefix + Date.now() + '@example.com', password:'password123', name:'Тест карты'})
    });
    return {Cookie: extractCookie(res), 'Content-Type':'application/json'};
  }
  const headers = await register('driver');
  const carRes = await fetch(baseUrl + '/api/garage', {
    method:'POST', headers, body: JSON.stringify({brand:'Toyota', model:'Prius', fuel_type:'hybrid'})
  });
  const { car } = await carRes.json();
  const url = baseUrl + '/api/garage/' + car.id + '/fuel-logs';
  const save = values => fetch(url, {method:'POST', headers, body:JSON.stringify(values)});
  for (const kind of ['fuel', 'charge']) {
    const s = stations.find(site => site.type === kind);
    const entry = {station_id:s.id, entry_type:kind, log_date:'2026-03-01', amount:20, cost:10, odometer:200};
    assert.equal((await save({...entry, amount:-1})).status, 400);
    assert.equal((await save({...entry, station_id:'unknown'})).status, 400);
    assert.equal((await save({...entry, entry_type:kind === 'fuel' ? 'charge' : 'fuel'})).status, 400);
    const res = await save({...entry, station:'подмена'});
    assert.equal(res.status, 201);
    const {log} = await res.json();
    assert.equal(log.station_id, s.id);
    assert.equal(log.station, s.name + ' · ' + s.address);
  }
  const {logs} = await (await fetch(url, {headers})).json();
  assert.equal(logs.length, 2);
  assert.equal((await fetch(url, {headers:await register('other')})).status, 403);
});

test('сервисная книжка сохраняет старую цену, считает расходы и защищает фото чека', async () => {
  async function login(prefix) {
    const res = await fetch(baseUrl + '/api/auth/register', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Тест ТО', email: prefix + Date.now() + '@example.com', password: 'password123' })
    });
    return { Cookie: extractCookie(res), 'Content-Type': 'application/json' };
  }

  const headers = await login('book');
  async function addCar(model) {
    const res = await fetch(baseUrl + '/api/garage', {
      method: 'POST', headers, body: JSON.stringify({ brand: 'Toyota', model, odometer: 100 })
    });
    return (await res.json()).car.id;
  }
  const carId = await addCar('Corolla');
  const secondId = await addCar('Prius');
  const url = baseUrl + '/api/garage/' + carId + '/maintenance';
  const base = { log_date: '2025-02-01', odometer: 200, work_description: 'Замена масла' };
  const legacy = await fetch(url, { method: 'POST', headers, body: JSON.stringify({...base, cost: 50}) });
  assert.equal(legacy.status, 201);
  const post = data => fetch(url, {
    method: 'POST', headers: {...headers, 'Content-Type':'application/vnd.autogo.service+json'},
    body: JSON.stringify({...base, parts_cost: 20.10, labor_cost: 10.20, ...data})
  });
  for (const data of [{parts_cost:-1}, {labor_cost:0.001}, {receipt:'bad'}, {log_date:'2025-02-30'},
    {next_due_odometer:150}, {next_due_date:'2024-01-01'}, {work_description:' '}]) {
    assert.equal((await post(data)).status, 400);
  }
  // Exercise the binary round trip above the default JSON body limit.
  const bytes = Buffer.concat([Buffer.from('ffd8ff','hex'), Buffer.alloc(110000), Buffer.from('ffd9','hex')]);
  const res = await post({ cost: 99, workshop: 'СТО', note: 'Фильтр', next_due_odometer: 500,
    receipt: bytes.toString('base64') });
  assert.equal(res.status, 201);
  const {log} = await res.json();
  assert.equal(log.cost, 30.30);
  assert.equal(log.has_receipt, 1);
  assert.equal(log.receipt, undefined);
  const {logs} = await (await fetch(url, {headers})).json();
  assert.equal(logs.length, 2);
  assert.equal(logs[0].receipt, undefined);
  assert.equal(logs[0].workshop, 'СТО');
  assert.equal(logs[0].note, 'Фильтр');
  assert.equal(logs[1].parts_cost, null);
  assert.equal(logs[1].cost, 50);
  const due = await (await fetch(url + '-reminders', {headers})).json();
  assert.equal(due.reminders[0].km_left, 300);
  const receipt = url + '/' + log.id + '/receipt';
  const photo = await fetch(receipt, {headers});
  assert.equal(photo.headers.get('content-type'), 'image/jpeg');
  assert.deepEqual(Buffer.from(await photo.arrayBuffer()), bytes);
  assert.equal((await fetch(receipt)).status, 401);
  assert.equal((await fetch(receipt, {headers:await login('outsider')})).status, 403);
  assert.equal((await fetch(baseUrl + '/api/garage/' + secondId + '/maintenance/' + log.id + '/receipt', {headers})).status, 404);
  assert.equal((await fetch(url + '/' + log.id, {method:'DELETE', headers})).status, 200);
  assert.equal((await fetch(receipt, {headers})).status, 404);
});

test('сроки ТО учитывают конец месяца, нулевой остаток и более ранний предел', () => {
  const {addMonths, statusFor} = require('../server/services/reminders');
  assert.equal(addMonths('2024-01-31', 1), '2024-02-29');
  assert.equal(addMonths('2024-02-29', 12), '2025-02-28');
  assert.equal(statusFor(1001, 31, 1000, 30), 'ok');
  assert.equal(statusFor(1000, null, 1000, 30), 'soon');
  assert.equal(statusFor(null, 30, 1000, 30), 'soon');
  assert.equal(statusFor(0, 1, 0, 0), 'due');
  assert.equal(statusFor(2000, -1, 1000, 30), 'overdue');
  assert.equal(statusFor(-1, 0, 1000, 30), 'overdue');
});

test('интервалы привязаны к машине, учитывают заправки, ТО, запчасти и продление страховки', async () => {
  async function account(prefix) {
    const res = await fetch(baseUrl + '/api/auth/register', {
      method:'POST', headers:{'Content-Type':'application/json'},
      body:JSON.stringify({name:'Тест сроков', email:prefix + Date.now() + '@example.com', password:'password123'})
    });
    return {Cookie:extractCookie(res), 'Content-Type':'application/json'};
  }
  const headers = await account('due');
  const other = await account('other');
  const add = async () => (await (await fetch(baseUrl + '/api/garage', {
    method:'POST', headers, body:JSON.stringify({brand:'Audi',model:'A4',odometer:10000})
  })).json()).car.id;
  const url = baseUrl + '/api/garage/' + await add();
  const second = baseUrl + '/api/garage/' + await add();
  const send = (path, data, method='POST') => fetch(url + path, {headers, method, body:JSON.stringify(data)});
  const current = async () => (await (await fetch(url + '/reminders', {headers})).json()).reminders;
  const rule = {title:'Замена масла', base_date:'2023-01-31', base_km:6000, every_km:5000, warn_km:500};
  assert.equal((await send('/intervals', {...rule, every_km:null})).status, 400);
  assert.equal((await send('/intervals', {...rule, every_months:-1})).status, 400);
  assert.equal((await send('/intervals', rule)).status, 201);
  assert.equal((await send('/intervals', {...rule,title:' замена  МАСЛА '})).status, 409);
  const [first] = await current();
  assert.equal(first.status, 'ok');
  const path = '/intervals/' + first.id;
  assert.equal((await fetch(url + path, {headers:other, method:'DELETE'})).status, 403);
  assert.equal((await fetch(second + path, {headers, method:'DELETE'})).status, 404);
  assert.equal((await fetch(url + '/reminders', {headers:other})).status, 403);
  const fuel = {entry_type:'fuel',log_date:'2023-03-01',cost:10,amount:8};
  await send('/fuel-logs', {...fuel,odometer:10500});
  assert.equal((await current())[0].status, 'soon');
  await send('/fuel-logs', {...fuel,odometer:11050});
  assert.equal((await current())[0].status, 'overdue');
  await send('/maintenance', {log_date:'2023-04-01',odometer:11050,work_description:'Замена масла\nФильтр'});
  assert.equal((await current())[0].km_left, 5000);
  await send('/parts', {part_name:'Замена масла', replaced_date:'2023-05-01',odometer:12000});
  assert.equal((await current())[0].next_due_odometer, 17000);
  assert.equal((await send(path, {...rule,every_months:6}, 'PUT')).status, 200);
  assert.equal((await current())[0].next_due_date, '2023-11-01');
  assert.equal((await send(path, undefined, 'DELETE')).status, 200);
  assert.equal((await current()).length, 0);
  await send('/maintenance', {log_date:'2023-06-01',odometer:12000,work_description:'Свечи',next_due_odometer:15000});
  await send('/maintenance', {log_date:'2023-07-01',odometer:15000,work_description:'Свечи'});
  assert.equal((await current()).length, 0);
  await send('/inspections', {inspection_type:'insurance',expiry_date:'2024-01-01'});
  await send('/inspections', {inspection_type:'insurance',expiry_date:'2030-01-01'});
  const docs = await current();
  assert.equal(docs.length, 1);
  assert.equal(docs[0].expiry_date, '2030-01-01');
});

test('автосервисы Гродно — личные визиты и публичные отзывы с одной оценкой на аккаунт', async () => {
  const {stations} = await (await fetch(baseUrl + '/grodno-services.json')).json();
  assert.equal(new Set(stations.map(s => s.id)).size, stations.length);
  for (const type of ['repair','parts','tyres','wash']) assert.ok(stations.some(s => s.type === type));
  assert.ok(stations.some(s => s.features.includes('Шиномонтаж')));
  const place = stations.find(s => s.type === 'repair');
  const reviews = baseUrl + '/api/service-reviews';
  const url = reviews + '/' + place.id;
  const json = {'Content-Type':'application/json'};
  async function register(name) {
    const res = await fetch(baseUrl + '/api/auth/register', {
      method:'POST', headers:json,
      body:JSON.stringify({name, email:name + Date.now() + '@example.com', password:'password123'})
    });
    return {...json, Cookie:extractCookie(res)};
  }
  const owner = await register('driver');
  const other = await register('reader');
  const rate = (headers, rating, comment = '') => fetch(url, {
    method:'PUT', headers, body:JSON.stringify({rating,comment})
  });
  assert.equal((await rate(json, 4)).status, 401);
  assert.equal((await rate(owner, 6)).status, 400);
  assert.equal((await rate(owner, 4, 'x'.repeat(1001))).status, 400);
  assert.equal((await fetch(reviews + '/node/0')).status, 404);
  assert.equal((await rate(owner, 3)).status, 200);
  assert.equal((await rate(owner, 5, 'Отзыв')).status, 200);
  const ownReviews = (await (await fetch(url, {headers:owner})).json()).reviews;
  assert.equal(ownReviews.length, 1);
  assert.equal(ownReviews[0].mine, 1);
  assert.equal(ownReviews[0].comment, 'Отзыв');
  await rate(other, 4);
  const scores = await (await fetch(reviews)).json();
  assert.deepEqual(scores.ratings.find(r => r.place_id === place.id), {place_id:place.id, votes:2, score:4.5});
  const after = await (await fetch(url, {method:'DELETE', headers:other})).json();
  assert.equal(after.reviews.length, 1);
  assert.equal(after.reviews[0].mine, 0);
  assert.equal(after.reviews[0].name, 'driver');
  const {car} = await (await fetch(baseUrl + '/api/garage', {
    method:'POST', headers:owner, body:JSON.stringify({brand:'Audi',model:'Q5'})
  })).json();
  const book = baseUrl + '/api/garage/' + car.id + '/maintenance';
  const record = place_id => fetch(book, {method:'POST',headers:owner,body:JSON.stringify({
    place_id, log_date:'2026-03-15', odometer:40000, work_description:'Масло',
    workshop:'Подмена', note:'Личный комментарий', parts_cost:35, labor_cost:15
  })});
  assert.equal((await record('node/0')).status, 400);
  const {log} = await (await record(place.id)).json();
  assert.equal(log.workshop, place.name + ' · ' + place.address);
  assert.equal(log.cost, 50);
  assert.equal((await (await fetch(book, {headers:owner})).json()).logs[0].place_id, place.id);
  assert.equal((await fetch(book, {headers:other})).status, 403);
  const visible = await (await fetch(url)).json();
  assert.deepEqual(Object.keys(visible.reviews[0]).sort(), ['comment','mine','name','rating','updated_at']);
  assert.equal(visible.reviews[0].mine, 0);
});
