const { DatabaseSync } = require('node:sqlite');
const path = require('node:path');
const fs = require('node:fs');
const bcrypt = require('bcryptjs');

const DATA_DIR = path.join(__dirname, '..', 'data');
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

const DB_PATH = process.env.AUTOGO_DB_PATH || path.join(DATA_DIR, 'autogo.db');
const db = new DatabaseSync(DB_PATH);

db.exec(`
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    name TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'user',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS garage_cars (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    brand TEXT NOT NULL,
    model TEXT NOT NULL,
    year INTEGER,
    vin TEXT,
    plate_number TEXT,
    fuel_type TEXT NOT NULL DEFAULT 'petrol',
    engine_volume REAL,
    odometer INTEGER NOT NULL DEFAULT 0,
    photo_url TEXT,
    note TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS fuel_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    car_id INTEGER NOT NULL REFERENCES garage_cars(id) ON DELETE CASCADE,
    entry_type TEXT NOT NULL,
    log_date TEXT NOT NULL,
    amount REAL NOT NULL,
    cost REAL NOT NULL,
    odometer INTEGER NOT NULL,
    station TEXT,
    note TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS maintenance_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    car_id INTEGER NOT NULL REFERENCES garage_cars(id) ON DELETE CASCADE,
    log_date TEXT NOT NULL,
    odometer INTEGER NOT NULL,
    work_description TEXT NOT NULL,
    cost REAL NOT NULL DEFAULT 0,
    next_due_odometer INTEGER,
    next_due_date TEXT,
    note TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS part_replacements (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    car_id INTEGER NOT NULL REFERENCES garage_cars(id) ON DELETE CASCADE,
    replaced_date TEXT NOT NULL,
    odometer INTEGER,
    part_name TEXT NOT NULL,
    cost REAL NOT NULL DEFAULT 0,
    note TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS inspections (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    car_id INTEGER NOT NULL REFERENCES garage_cars(id) ON DELETE CASCADE,
    inspection_type TEXT NOT NULL,
    issued_date TEXT,
    expiry_date TEXT NOT NULL,
    cost REAL,
    note TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS forum_categories (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    slug TEXT UNIQUE NOT NULL,
    description TEXT
  );

  CREATE TABLE IF NOT EXISTS forum_topics (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    category_id INTEGER NOT NULL REFERENCES forum_categories(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    is_locked INTEGER NOT NULL DEFAULT 0,
    is_pinned INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS forum_posts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    topic_id INTEGER NOT NULL REFERENCES forum_topics(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    content TEXT NOT NULL,
    is_deleted INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS tech_docs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    brand TEXT NOT NULL,
    model TEXT,
    category TEXT NOT NULL,
    title TEXT NOT NULL,
    content TEXT NOT NULL,
    created_by INTEGER REFERENCES users(id),
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS ad_reports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    ad_id INTEGER NOT NULL,
    reason TEXT NOT NULL,
    comment TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'resolved', 'dismissed')),
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    reviewed_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    reviewed_at TEXT
  );

  CREATE UNIQUE INDEX IF NOT EXISTS ad_reports_pending_user_ad
    ON ad_reports (user_id, ad_id) WHERE status = 'pending';


  CREATE TABLE IF NOT EXISTS listings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    model_id INTEGER NOT NULL,
    year INTEGER NOT NULL,
    price INTEGER NOT NULL,
    mileage INTEGER NOT NULL,
    description TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('published', 'archived')),
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE INDEX IF NOT EXISTS listings_by_owner ON listings (user_id, id);
  CREATE INDEX IF NOT EXISTS listings_by_status ON listings (status, id);

  CREATE TABLE IF NOT EXISTS listing_conversations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    listing_id INTEGER NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
    buyer_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    seller_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    UNIQUE (listing_id, buyer_id),
    CHECK (buyer_id <> seller_id)
  );

  CREATE INDEX IF NOT EXISTS listing_conversations_buyer ON listing_conversations (buyer_id);
  CREATE INDEX IF NOT EXISTS listing_conversations_seller ON listing_conversations (seller_id);

  CREATE TABLE IF NOT EXISTS listing_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    conversation_id INTEGER NOT NULL REFERENCES listing_conversations(id) ON DELETE CASCADE,
    author_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    body TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE INDEX IF NOT EXISTS listing_messages_thread ON listing_messages (conversation_id, id);

  CREATE TABLE IF NOT EXISTS hidden_listings (
    ad_id INTEGER PRIMARY KEY,
    hidden_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    hidden_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS agent_queries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
    query TEXT NOT NULL,
    results_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
`);

if (!db.prepare('PRAGMA table_info(ad_reports)').all().some(column => column.name === 'reply')) {
  db.exec("ALTER TABLE ad_reports ADD COLUMN reply TEXT NOT NULL DEFAULT ''");
}

const listingColumns = new Set(db.prepare('PRAGMA table_info(listings)').all().map(column => column.name));
if (!listingColumns.has('review_status')) {
  db.exec("ALTER TABLE listings ADD COLUMN review_status TEXT NOT NULL DEFAULT 'approved' CHECK (review_status IN ('pending', 'approved', 'rejected'))");
}
if (!listingColumns.has('review_note')) {
  db.exec("ALTER TABLE listings ADD COLUMN review_note TEXT NOT NULL DEFAULT ''");
}
if (!listingColumns.has('revision')) {
  db.exec('ALTER TABLE listings ADD COLUMN revision INTEGER NOT NULL DEFAULT 1');
}
db.exec('CREATE INDEX IF NOT EXISTS listings_review_queue ON listings (status, review_status, id)');

const userColumns = new Set(db.prepare('PRAGMA table_info(users)').all().map(column => column.name));
if (!userColumns.has('is_premium')) {
  db.exec('ALTER TABLE users ADD COLUMN is_premium INTEGER NOT NULL DEFAULT 0');
}
if (!userColumns.has('premium_until')) {
  db.exec('ALTER TABLE users ADD COLUMN premium_until TEXT');
}

const premiumStatusByUser = db.prepare(`
  SELECT is_premium = 1 AND COALESCE(julianday(premium_until) > julianday('now'), 0) AS active,
         premium_until
  FROM users
  WHERE id = ?
`);

function getPremiumStatus(userId) {
  const row = premiumStatusByUser.get(userId);
  return { is_premium: Boolean(row?.active), premium_until: row?.premium_until ?? null };
}

function isoDaysAgo(days) {
  const d = new Date(Date.now() - days * 86400000);
  return d.toISOString().slice(0, 19).replace('T', ' ');
}

function seedForumContent() {
  const topicCount = db.prepare('SELECT COUNT(*) AS c FROM forum_topics').get().c;
  if (topicCount > 0) return;

  const categoryIdBySlug = {};
  for (const row of db.prepare('SELECT id, slug FROM forum_categories').all()) {
    categoryIdBySlug[row.slug] = row.id;
  }

  const memberHash = bcrypt.hashSync('user12345', 10);
  const members = [
    ['alexey.sokolov@mail.ru', 'Алексей Соколов'],
    ['dmitry.volkov@mail.ru', 'Дмитрий Волков'],
    ['marina.kuznetsova@mail.ru', 'Марина Кузнецова'],
    ['sergey.litvin@mail.ru', 'Сергей Литвин'],
    ['olga.prohorova@mail.ru', 'Ольга Прохорова'],
    ['viktor.denisenko@mail.ru', 'Виктор Денисенко'],
    ['natalia.gromova@mail.ru', 'Наталья Громова']
  ];
  const insertUser = db.prepare('INSERT INTO users (email, password_hash, name, role) VALUES (?, ?, ?, ?)');
  const demoUserId = db.prepare('SELECT id FROM users WHERE email = ?').get('user@autogo.local').id;
  const pool = [demoUserId];
  for (const [email, name] of members) {
    pool.push(insertUser.run(email, memberHash, name, 'user').lastInsertRowid);
  }

  const insertTopic = db.prepare('INSERT INTO forum_topics (category_id, user_id, title, created_at) VALUES (?, ?, ?, ?)');
  const insertPost = db.prepare('INSERT INTO forum_posts (topic_id, user_id, content, created_at) VALUES (?, ?, ?, ?)');

  const topics = [
    { category: 'general', title: 'Как часто вы моете двигатель?', days: 165, author: 1,
      content: 'Раз в год везу машину на мойку, там предлагают помыть и подкапотку. Стоит ли вообще это делать или можно убить проводку?',
      replies: [
        { days: 164, author: 2, text: 'Делаю раз в сезон, только аккуратно и без фанатизма — заклеиваю генератор и разъёмы пакетом.' },
        { days: 164, author: 3, text: 'Сам ни разу не мыл за 8 лет, просто продуваю пыль компрессором. Жив, здоров.' },
        { days: 163, author: 0, text: 'На мойках часто льют под давлением куда попало, потом неделю лампочки на панели моргают. Лучше своими руками и из бутылки с распылителем.' },
        { days: 162, author: 4, text: 'Плюсую, был случай — после мойки загорелся чек, оказалось вода в разъём ДМРВ попала.' },
        { days: 160, author: 5, text: 'Если машина новая и на гарантии — вообще не советую, могут потом придраться к коррозии и отказать в гарантийном случае.' }
      ]
    },
    { category: 'general', title: 'Поделитесь, сколько тратите на бензин в месяц', days: 140, author: 3,
      content: 'Интересно сравнить. У меня Camry 2.5, город+трасса примерно 50/50, выходит около 180$ в месяц. Это нормально или я что-то упускаю?',
      replies: [
        { days: 139, author: 1, text: 'На похожем авто у меня выходит столько же, плюс-минус. Зависит сильно от стиля езды.' },
        { days: 139, author: 6, text: 'У меня дизель, трачу меньше, но и обслуживание дороже выходит, так на так получается.' },
        { days: 137, author: 2, text: 'Проверь расход по бортовому компьютеру на трассе и отдельно в городе — если в городе сильно больше паспортного, может форсунки грязные.' },
        { days: 135, author: 3, text: 'Спасибо, гляну. В городе правда прилично больше, чем на трассе.' },
        { days: 134, author: 5, text: 'Ещё зимой расход всегда выше процентов на 15-20, это нормально, не переживай.' }
      ]
    },
    { category: 'general', title: 'Мнения по поводу шумоизоляции — стоит ли того?', days: 95, author: 4,
      content: 'Хочу сделать полную шумку, смущает цена. Кто делал — реально стало тише или больше маркетинга?',
      replies: [
        { days: 94, author: 0, text: 'Делал двери и арки — колёсный шум реально стал тише, а вот с мотором особо разницы не почувствовал.' },
        { days: 93, author: 6, text: 'Главное найти нормального мастера, а не гаражного — криво положенный материал быстро отваливается и гремит хуже прежнего.' },
        { days: 92, author: 1, text: 'Я бы делал постепенно: сначала двери, посмотреть на эффект, потом уже остальное.' },
        { days: 90, author: 4, text: 'Понял, спасибо, буду начинать с дверей и арок тогда.' }
      ]
    },
    { category: 'general', title: 'Какой видеорегистратор посоветуете?', days: 20, author: 5,
      content: 'Старый сломался, ищу новый с нормальной ночной съёмкой, бюджет до 100$. Что брать?',
      replies: [
        { days: 20, author: 2, text: 'Смотри на модели с двумя линзами — салон плюс дорога, в такси вообще маст-хэв.' },
        { days: 19, author: 3, text: 'Я взял с GPS-меткой, удобно потом доказывать скорость при разборках по ДТП.' },
        { days: 18, author: 0, text: 'Главное не экономь на карте памяти, берите с пометкой для видеорегистраторов — дешёвые быстро умирают от постоянной перезаписи.' },
        { days: 17, author: 5, text: 'Взял с двумя линзами как посоветовали, норм, пишет чётко даже ночью.' }
      ]
    },
    { category: 'repair', title: 'Стук в передней подвеске на кочках — что это может быть?', days: 150, author: 0,
      content: 'На неровностях появился отчётливый стук спереди справа. Был на СТО, сказали "потом посмотрим", раздражает. Куда копать самому?',
      replies: [
        { days: 149, author: 1, text: 'В 90% случаев на кочках это стойка стабилизатора или её втулки, проверяется на подъёмнике за 5 минут.' },
        { days: 149, author: 4, text: 'Ещё может быть опора амортизатора, особенно если стук именно сверху, а не снизу.' },
        { days: 147, author: 2, text: 'Проверь ещё люфт шаровой — раскачай колесо руками сверху-снизу при вывешенной подвеске.' },
        { days: 145, author: 0, text: 'Заехал к другому мастеру — точно стойка стабилизатора, поменяли вместе со втулками, стук пропал.' },
        { days: 144, author: 5, text: 'Отлично, что нашли! У меня та же история была на прошлой машине.' }
      ]
    },
    { category: 'repair', title: 'Течёт масло из-под клапанной крышки, нормально?', days: 120, author: 6,
      content: 'Заметил маслянистые следы по периметру клапанной крышки, пробег 140 тыс. Это страшно или обычное дело на таком пробеге?',
      replies: [
        { days: 119, author: 3, text: 'Прокладка клапанной крышки — расходник, на таком пробеге вполне ожидаемо задубела и потекла.' },
        { days: 118, author: 1, text: 'Меняется недорого и быстро, тянуть не стоит — может попадать на ремень/ролики и убить их раньше времени.' },
        { days: 116, author: 6, text: 'Поменял прокладку, заодно свечные колодцы почистили, течи больше нет, спасибо за наводку.' }
      ]
    },
    { category: 'repair', title: 'Сколько реально живёт сцепление на МКПП?', days: 88, author: 2,
      content: 'Беру механику впервые, переживаю за сцепление. От чего больше всего зависит ресурс?',
      replies: [
        { days: 87, author: 0, text: 'В основном от манеры езды — если не буксовать на светофорах и не держать ногу на педали, спокойно ходит 150-200 тыс.' },
        { days: 86, author: 5, text: 'В городских пробках с частыми трогательствами сцепление изнашивается быстрее, это объективно.' },
        { days: 85, author: 4, text: 'Плюс качество самого комплекта — оригинал против noname разница в разы.' },
        { days: 83, author: 2, text: 'Понял, буду аккуратнее, спасибо всем за советы!' }
      ]
    },
    { category: 'repair', title: 'ПОМОГИТЕ: загорелся Check Engine на трассе', days: 45, author: 3,
      content: 'Еду по трассе, вдруг загорелся чек, мотор вроде тянет как обычно. Ехать дальше или вызывать эвакуатор?',
      replies: [
        { days: 45, author: 1, text: 'Если нет посторонних звуков, потери мощности и запаха — скорее всего можно ехать аккуратно до ближайшего СТО.' },
        { days: 45, author: 6, text: 'Если лампа не мигает, а просто горит ровно — чаще всего это не критично (датчики, лямбда-зонд и т.п.)' },
        { days: 44, author: 0, text: 'Мигающий чек — это повод остановиться сразу, ровно горящий можно доехать. У тебя как было?' },
        { days: 44, author: 3, text: 'Горел ровно, доехал до СТО, оказалась катушка зажигания на одном цилиндре. Поменяли, всё ок.' },
        { days: 43, author: 2, text: 'Хорошо что обошлось! Держи нас в курсе если что ещё вылезет.' }
      ]
    },
    { category: 'repair', title: 'ТО у дилера или в гараже у знакомого мастера?', days: 12, author: 5,
      content: 'Гарантия закончилась в том году, теперь думаю — ехать к дилеру по привычке или к мастеру, который дешевле в два раза?',
      replies: [
        { days: 12, author: 4, text: 'Если гарантии нет, какой смысл переплачивать дилеру за те же самые работы?' },
        { days: 11, author: 1, text: 'Главное чтобы у мастера было нормальное оборудование и он писал в сервисную книжку/электронный журнал, что менялось и когда.' },
        { days: 10, author: 5, text: 'Логично, буду вести учёт в приложении, кстати тут в разделе "Гараж" удобно для этого.' },
        { days: 9, author: 0, text: 'Да, мы тоже туда всё заносим — удобно смотреть историю одним взглядом.' }
      ]
    },
    { category: 'market', title: 'Покупаю авто с пробегом — на что смотреть при осмотре?', days: 110, author: 4,
      content: 'Первый раз покупаю подержанную машину сам, без знакомого механика. Какой минимальный чек-лист перед покупкой?',
      replies: [
        { days: 109, author: 2, text: 'Сверь VIN на кузове, в документах и под лобовым — несовпадение сразу повод насторожиться.' },
        { days: 109, author: 6, text: 'Осмотри зазоры между кузовными панелями и толщину краски — так проще всего понять, был ли перекрас.' },
        { days: 107, author: 3, text: 'И обязательно съезди на диагностику на нейтральное СТО, не то, которое предложил продавец.' },
        { days: 105, author: 4, text: 'Кстати, на этом же сайте есть готовый чек-лист покупателя, прямо по пунктам — удобно, распечатал и брал с собой на осмотр.' },
        { days: 104, author: 1, text: 'Да, видел его, хорошая штука, ничего не забудешь на нервяке при осмотре.' }
      ]
    },
    { category: 'market', title: 'Обманули на авторынке, делюсь историей', days: 60, author: 1,
      content: 'Купил машину, пробег оказался скручен почти вдвое. Продавец на звонки не отвечает. Делюсь, чтобы другие были внимательнее.',
      replies: [
        { days: 59, author: 0, text: 'Соболезную. А по сервисной истории разве не было видно расхождение?' },
        { days: 59, author: 1, text: 'Сервисной книжки не было вообще, он сказал "возил по знакомым", я по глупости поверил.' },
        { days: 58, author: 5, text: 'Отсутствие сервисной истории — уже красный флаг сам по себе, особенно на машине не из салона.' },
        { days: 56, author: 6, text: 'Можно жалобу подать через раздел "Пожаловаться" на объявление, если продавец ещё размещает тут объявления.' },
        { days: 55, author: 1, text: 'Уже подал жалобу модераторам, посмотрим что ответят.' }
      ]
    },
    { category: 'market', title: 'Торг при покупке — насколько реально сбросить цену?', days: 25, author: 2,
      content: 'Присмотрел авто, цена чуть выше рынка. Какой процент скидки обычно реально выбить торгом?',
      replies: [
        { days: 24, author: 3, text: 'Зависит от того, как долго висит объявление — если месяц без звонков, продавец обычно сговорчивее.' },
        { days: 23, author: 4, text: 'У меня получалось сбить процентов 5-7 стандартно, если указывать конкретные недостатки при осмотре.' },
        { days: 21, author: 2, text: 'Спасибо, буду пробовать с аргументами по состоянию резины и мелких косяков в салоне.' }
      ]
    },
    { category: 'ev', title: 'Год на электромобиле — реальный опыт зимой', days: 130, author: 6,
      content: 'Пересел на электромобиль год назад, первая зима была стрессовой. Делюсь наблюдениями для тех, кто думает о переходе.',
      replies: [
        { days: 129, author: 0, text: 'Расскажи подробнее, насколько реально падает запас хода в морозы?' },
        { days: 128, author: 6, text: 'В -15 и ниже терял процентов 30-35 от заявленного, в основном из-за обогрева салона и батареи.' },
        { days: 127, author: 3, text: 'У меня похожая картина, спасает предварительный прогрев от розетки перед выездом — батарея не тратится на это.' },
        { days: 125, author: 5, text: 'А с зарядкой на морозе проблем не было? Слышал что зимой заряжается медленнее.' },
        { days: 124, author: 6, text: 'Да, заметно медленнее на быстрых зарядках, пока батарея холодная — минут на 10-15 дольше обычного.' }
      ]
    },
    { category: 'ev', title: 'Сколько реально теряет батарея за 3 года?', days: 70, author: 2,
      content: 'Присматриваюсь к электромобилю с пробегом 3 года. Насколько сильно деградирует батарея за это время в среднем?',
      replies: [
        { days: 69, author: 6, text: 'У меня на похожем сроке деградация около 8-10% от исходной ёмкости, при условии что не насиловал быстрыми зарядками постоянно.' },
        { days: 68, author: 1, text: 'Перед покупкой обязательно попроси отчёт о состоянии батареи (SOH) — многие сервисы это сейчас умеют считывать.' },
        { days: 66, author: 2, text: 'Хорошая мысль, буду просить при осмотре, спасибо.' },
        { days: 65, author: 4, text: 'Плюс спроси, часто ли заряжали до 100% — это тоже ускоряет деградацию при постоянном использовании.' }
      ]
    },
    { category: 'ev', title: 'Где лучше заряжаться в городе, если нет своего гаража?', days: 8, author: 5,
      content: 'Живу в квартире без своего паркинга, электромобиль только планирую брать. Как вообще решают вопрос с зарядкой в таком случае?',
      replies: [
        { days: 8, author: 6, text: 'У многих ТЦ и супермаркетов сейчас стоят зарядки, можно совмещать с покупками, пока заряжаешься.' },
        { days: 7, author: 3, text: 'Ещё на работе можно узнать — некоторые офисные парковки ставят зарядные станции для сотрудников.' },
        { days: 6, author: 0, text: 'Я беру абонемент у сети зарядных станций, выходит выгоднее разовых оплат, если заряжаешься часто.' },
        { days: 5, author: 5, text: 'Спасибо, буду изучать, что есть рядом с домом и работой.' }
      ]
    }
  ];

  for (const topic of topics) {
    const categoryId = categoryIdBySlug[topic.category];
    const authorId = pool[topic.author];
    const topicInfo = insertTopic.run(categoryId, authorId, topic.title, isoDaysAgo(topic.days));
    insertPost.run(topicInfo.lastInsertRowid, authorId, topic.content, isoDaysAgo(topic.days));
    for (const reply of topic.replies) {
      insertPost.run(topicInfo.lastInsertRowid, pool[reply.author], reply.text, isoDaysAgo(reply.days));
    }
  }
}

function seed() {
  const userCount = db.prepare('SELECT COUNT(*) AS c FROM users').get().c;
  if (userCount === 0) {
    const adminHash = bcrypt.hashSync('admin123', 10);
    const userHash = bcrypt.hashSync('user12345', 10);
    db.prepare('INSERT INTO users (email, password_hash, name, role) VALUES (?, ?, ?, ?)')
      .run('admin@autogo.local', adminHash, 'Администратор', 'admin');
    db.prepare('INSERT INTO users (email, password_hash, name, role) VALUES (?, ?, ?, ?)')
      .run('user@autogo.local', userHash, 'Иван Петров', 'user');
  }

  const categoryCount = db.prepare('SELECT COUNT(*) AS c FROM forum_categories').get().c;
  if (categoryCount === 0) {
    const categories = [
      ['Общие вопросы', 'general', 'Обсуждение всего, что связано с автомобилями'],
      ['Ремонт и обслуживание', 'repair', 'Вопросы по ремонту, диагностике, ТО'],
      ['Покупка и продажа', 'market', 'Советы по сделкам, оценке авто, документам'],
      ['Электромобили', 'ev', 'Зарядка, пробег на электричестве, опыт эксплуатации EV']
    ];
    const insert = db.prepare('INSERT INTO forum_categories (name, slug, description) VALUES (?, ?, ?)');
    for (const c of categories) insert.run(...c);
  }

  seedForumContent();

  const docsCount = db.prepare('SELECT COUNT(*) AS c FROM tech_docs').get().c;
  if (docsCount === 0) {
    const docs = [
      ['BMW', 'X5', 'regulation', 'Регламент ТО BMW X5 (G05)',
        '# Регламент технического обслуживания BMW X5\n\n' +
        '- Замена моторного масла и фильтра: каждые 10 000–15 000 км или 1 раз в год\n' +
        '- Замена воздушного фильтра двигателя: каждые 30 000 км\n' +
        '- Замена салонного фильтра: каждые 15 000 км\n' +
        '- Замена тормозной жидкости: каждые 2 года\n' +
        '- Проверка тормозных колодок: каждые 20 000 км\n' +
        '- Замена свечей зажигания: каждые 60 000 км'],
      ['Toyota', 'Camry', 'regulation', 'Регламент ТО Toyota Camry',
        '# Регламент технического обслуживания Toyota Camry\n\n' +
        '- Замена масла: каждые 10 000 км\n' +
        '- Замена фильтра салона: каждые 15 000 км\n' +
        '- Замена ремня/цепи ГРМ: по регламенту завода (см. VIN-паспорт)\n' +
        '- Проверка уровня охлаждающей жидкости: при каждом ТО'],
      ['Volkswagen', 'Golf', 'manual', 'Общие рекомендации по эксплуатации VW Golf',
        '# Эксплуатация Volkswagen Golf\n\n' +
        'Рекомендуемое топливо: АИ-95. Интервал замены масла — согласно Long Life режиму или ' +
        'каждые 15 000 км в обычном режиме. Для роботизированной коробки DSG рекомендована ' +
        'замена масла в коробке каждые 60 000 км.'],
      ['Общее', null, 'diagram', 'Как читать VIN-номер автомобиля',
        '# Структура VIN-номера\n\n' +
        'VIN состоит из 17 символов:\n' +
        '1–3: World Manufacturer Identifier (производитель)\n' +
        '4–9: Vehicle Descriptor Section (характеристики модели)\n' +
        '10: год выпуска\n' +
        '11: завод-изготовитель\n' +
        '12–17: серийный номер автомобиля']
    ];
    const insert = db.prepare('INSERT INTO tech_docs (brand, model, category, title, content) VALUES (?, ?, ?, ?, ?)');
    for (const d of docs) insert.run(...d);
  }
}

seed();

module.exports = db;
module.exports.getPremiumStatus = getPremiumStatus;
