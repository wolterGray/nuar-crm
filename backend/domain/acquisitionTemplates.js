const VERSION = 4;
const LEGACY_TITLE = '01. привлечение новых клиентов';

const TEMPLATES = [
  {
    aliases: ["Контроль рекламы Meta"],
    key: "acquisition-meta-control",
    title: "Контроль рекламы Meta",
    note: "Проверьте рекламные кампании и сопоставьте обращения с реальными записями.",
    instructions: "Откройте Ads Manager, выберите вчерашний день, проверьте активные кампании и внесите фактические показатели. Сопоставьте обращения с записями в CRM, затем сформулируйте короткий вывод.",
    checklist: ["Проверить активные кампании", "Проверить рекламные расходы", "Посмотреть новые обращения", "Оценить стоимость обращения", "Сопоставить обращения с записями", "Сохранить показатели"],
    resultFields: [
      {id: "statsDate", label: "Дата рекламной статистики", required: true, type: "date"},
      {id: "adSpend", label: "Расходы на рекламу", required: true, type: "number", unit: "zł"},
      {id: "leads", label: "Новые обращения", required: true, type: "number"},
      {id: "bookings", label: "Записи из рекламы", required: true, type: "number"},
    ],
  },
  {
    aliases: ["Контроль каналов привлечения", "Проверка Booksy и Google"],
    key: "acquisition-channel-control",
    title: "Проверка Booksy и Google",
    note: "Проверьте доступность основных каналов записи и свободные окна на три дня вперёд.",
    instructions: "Проверьте, что профили открываются, услуги и цены актуальны, кнопки записи работают, а клиент видит реальные свободные часы. Все обнаруженные проблемы запишите в результат.",
    checklist: ["Проверить Booksy", "Проверить Google Business Profile", "Проверить доступность онлайн-записи", "Проверить свободные окна мастеров на ближайшие три дня", "Зафиксировать обнаруженные проблемы"],
    resultFields: [
      {id: "checkResult", label: "Результат проверки", required: true, type: "textarea"},
      {id: "issues", label: "Обнаруженные проблемы", type: "textarea"},
      {id: "requiredActions", label: "Необходимые действия", type: "textarea"},
    ],
  },
  {
    aliases: ["Поиск новых клиентов и партнёров", "Поиск новых каналов привлечения"],
    key: "acquisition-partners",
    title: "Поиск новых каналов привлечения",
    note: "Системный поиск партнёров, площадок и новых способов привлечения клиентов.",
    instructions: "Пн: изучите предложения конкурентов. Вт: найдите потенциальных партнёров. Ср: отправьте предложения. Чт: изучите новые площадки. Пт: проверьте ответы и назначьте следующие действия.",
    checklist: ["Выполнить действие текущего дня", "Сохранить названия или ссылки", "Зафиксировать отправленные предложения", "Проверить ответы", "Определить следующее действие"],
    resultFields: [
      {id: "contacts", label: "Найдено контактов", type: "number"},
      {id: "offers", label: "Отправлено предложений", type: "number"},
      {id: "replies", label: "Получено ответов", type: "number"},
      {id: "partners", label: "Названия или ссылки на партнёров", required: true, type: "textarea"},
      {id: "nextAction", label: "Следующее действие", type: "text"},
    ],
  },
  {
    aliases: ["Учёт результатов привлечения", "Учет результатов привлечения"],
    key: "acquisition-results-accounting",
    title: "Учёт результатов привлечения",
    note: "Сведите показатели каналов привлечения и зафиксируйте итог дня.",
    instructions: "Соберите фактические обращения и записи из доступных каналов. Не оценивайте приблизительно: если показатель неизвестен, оставьте поле пустым и укажите причину в комментарии.",
    checklist: ["Собрать обращения по каналам", "Сверить обращения с созданными записями", "Проверить источник каждой записи", "Зафиксировать итоговые показатели", "Записать вывод и следующее действие"],
    resultFields: [{id: "summaryNote", label: "Вывод по результатам привлечения", type: "textarea"}],
    resultSource: "acquisitionSummary",
  },
  {
    aliases: ["01. Аналитика и оптимизация таргета Meta"],
    key: "marketing-monday-meta-analytics",
    title: "01. Аналитика и оптимизация таргета Meta",
    note: "Еженедельный контроль рекламного кабинета Ads Manager, отслеживание выгорания креативов и удержание плановой стоимости лида в Варшаве.",
    instructions: "1. Открыть Ads Manager.\n2. Выгрузить метрики за прошлую неделю.\n3. Сравнить цену за лид (CPL) со средним значением.\n4. При росте CPL > 20% отключить неэффективные объявления и подготовить замену.",
    checklist: ["Снять метрики прошлых 7 дней (затраты, количество лидов, цена клика)", "Проверить креативы на выгорание (увеличение стоимости, падение CTR)", "Отключить дорогие объявления, перераспределить бюджет на рабочие связки"],
    resultFields: [
      {id: "weeklySpend", label: "Общие затраты за неделю", type: "number", unit: "PLN"},
      {id: "currentCpl", label: "Текущая стоимость 1 заявки (CPL)", type: "number", unit: "PLN"},
      {id: "targetBookings", label: "Количество новых записей из таргета", type: "number"},
    ],
    dueTime: "09:30",
    estimateMinutes: 45,
    priorityId: "high",
    repeat: {enabled: true, frequency: "weekly", weekdays: [1]},
  },
  {
    aliases: ["02. Работа с микроблогерами Варшавы (Бартер)"],
    key: "marketing-monday-microbloggers",
    title: "02. Работа с микроблогерами Варшавы (Бартер)",
    note: "Поиск локальных лидеров мнений для привлечения русскоязычных экспатов и местных жителей на массаж к Оле.",
    instructions: "1. Зайти в Instagram.\n2. Использовать поиск по тегам #warszawagirl, #polskadziewczyna, #бьютиваршава или геоточкам Wola/Śródmieście.\n3. Отбирать профили от 3k до 15k подписчиков с активными сторис.\n4. Отправить заготовленный скрипт предложения.",
    checklist: ["Найти 5-7 новых потенциальных инфлюенсеров в Варшаве", "Отправить 5 скриптов-предложений на сотрудничество в директ", "Зафиксировать ники и ссылки отправленных контактов в CRM"],
    resultFields: [
      {id: "sentInvites", label: "Количество отправленных инвайтов", type: "number"},
      {id: "acceptedBloggers", label: "Ссылки на согласившихся блогеров", type: "textarea"},
    ],
    dueTime: "10:15",
    estimateMinutes: 75,
    priorityId: "high",
    repeat: {enabled: true, frequency: "weekly", weekdays: [1]},
    metadata: {scripts: {
      ru: "Привет, [Имя]! Очень откликается твой блог. Меня зовут Вова, я основатель студии массажа в Варшаве. Хочу пригласить тебя к нам на массаж по бартеру — отдохнуть и протестировать сервис. С нас — топовый сеанс у главного мастера Оли, с тебя — честный отзыв/отметка в сторис, если понравится. Как тебе идея?",
      pl: "Cześć [Imię]! Twój profil ma super energię. Jestem Vova, założycielem kameralnego studia masażu w Warszawie. Chciałbym zaprosić Cię do nas na darmowy, relaksujący masaż (barter). Chcę, abyś po prostu odpoczęła. Jeśli zabieg Ci się spodoba, będę wdzięczny za szczerą polecajkę w Stories. Daj znać, czy masz ochotę!",
    }},
  },
  {
    aliases: ["03. Монтаж контента без новых съемок (Reels/TikTok)"],
    key: "marketing-monday-content-editing",
    title: "03. Монтаж контента без новых съемок (Reels/TikTok)",
    note: "Сборка еженедельного контента из старых заготовок, архивов студии и отзывов клиентов для поддержания регулярности алгоритмов.",
    instructions: "1. Открыть CapCut / Инструмент монтажа.\n2. Выбрать эстетичный фоновый архивный ролик из студии.\n3. Наложить трендовый звук и текстовый триггер.\n4. Опубликовать или поставить в отложенный постинг.",
    checklist: ["Смонтировать Reels №1: Формат 'Текст на видео' (Атмосфера + Напоминание о записи)", "Смонтировать Reels №2: Формат 'Социальное доказательство' (Скриншот-отзыв из CRM на фоне видео)", "Добавить призыв к действию (CTA) и ссылку на онлайн-запись в описания"],
    resultFields: [{id: "contentLinks", label: "Ссылки на готовые к публикации ролики / Скрины", type: "textarea"}],
    dueTime: "11:30",
    estimateMinutes: 75,
    priorityId: "high",
    repeat: {enabled: true, frequency: "weekly", weekdays: [1]},
  },
  {
    aliases: ["04. Генерация идей и планирование контента"],
    key: "marketing-monday-content-planning",
    title: "04. Генерация идей и планирование контента",
    note: "Поиск трендов у зарубежных и смежных локальных ниш (бьюти/массаж) для формирования съемочного плана на середину недели.",
    instructions: "1. Открыть Reels/TikTok конкурентов по запросам 'massage warszawa' или 'salon urody'.\n2. Найти топ-3 залетающих видео.\n3. Адаптировать смыслы под свою студию.\n4. Прописать 2 сценария для Оли или совместных кадров.",
    checklist: ["Проанализировать топ-публикации 3-х конкурентов", "Прописать и сохранить в CRM Идею №1 (Экспертная/Польза)", "Прописать и сохранить в CRM Идею №2 (Юмор/Жиза для клиентов)"],
    resultFields: [{id: "shootingScripts", label: "Тезисы/Сценарии для съемок в студии", type: "textarea"}],
    dueTime: "12:45",
    estimateMinutes: 45,
    priorityId: "high",
    repeat: {enabled: true, frequency: "weekly", weekdays: [1]},
  },
  {
    aliases: ["05. Фильтрация и анализ спящей базы клиентов"],
    areaId: "retention",
    key: "core-tuesday-dormant-clients",
    title: "05. Фильтрация и анализ спящей базы клиентов",
    note: "Выгрузка списка клиентов, которые были в студии от 3 до 5 недель назад, но не имеют активных записей на будущее.",
    instructions: "1. Зайти в модуль базы клиентов.\n2. Отфильтровать визиты за последние 30 дней.\n3. Исключить тех, у кого есть записи на эту или следующую неделю.\n4. Выписать 10-15 человек на мягкое касание.",
    checklist: ["Отфильтровать клиентов без активных записей за последний месяц", "Сегментировать список по услугам (какой массаж делали ранее)", "Сформировать готовый список для отправки сообщений"],
    resultFields: [{id: "dormantClients", label: "Количество спящих клиентов в списке", type: "number"}],
    dueTime: "09:30",
    estimateMinutes: 60,
    repeat: {enabled: true, frequency: "weekly", weekdays: [2]},
  },
  {
    aliases: ["06. Сервисный сбор отзывов и реактивация"],
    areaId: "retention",
    key: "core-tuesday-reviews-reactivation",
    title: "06. Сервисный сбор отзывов и реактивация",
    note: "Мягкое напоминание о себе спящим клиентам через заботу и сбор обратной связи от вчерашних посетителей.",
    instructions: "1. Написать вчерашним клиентам и спросить о самочувствии.\n2. Написать спящим клиентам по заготовленному шаблону заботы.\n3. Скопировать текстовые отзывы в CRM.",
    checklist: ["Опросить вчерашних клиентов о качестве сервиса и самочувствии", "Отправить 10-15 сервисных сообщений спящим клиентам", "Проверить остатки абонементов и сделать пометки Оле на продление"],
    resultFields: [
      {id: "sentMessages", label: "Количество отправленных сообщений", type: "number"},
      {id: "responsesAndBookings", label: "Количество полученных записей/откликов", type: "number"},
    ],
    dueTime: "10:30",
    estimateMinutes: 90,
    repeat: {enabled: true, frequency: "weekly", weekdays: [2]},
  },
  {
    aliases: ["07. Плановая закупка и контроль расходников студии"],
    areaId: "studio",
    key: "core-wednesday-studio-supplies",
    title: "07. Плановая закупка и контроль расходников студии",
    note: "Полное обеспечение студии необходимыми материалами на неделю вперёд, чтобы Оля не отвлекалась от работы.",
    instructions: "1. Проверить шкафы и полки в студии.\n2. Зафиксировать нехватку.\n3. Оформить заказ на Allegro/Hurtownia или сделать быстрый выезд.",
    checklist: ["Проверить запасы масел (базовые и арома)", "Проверить одноразовые простыни, салфетки и шапочки", "Контроль текстиля: наличие чистых полотенец и халатов", "Бытовой чек: заказать кофе, чай, сахар и воду для клиентов"],
    resultFields: [
      {id: "purchaseCosts", label: "Сумма затрат на закупки", type: "number", unit: "PLN"},
      {id: "nextDeliveryDate", label: "Дата следующей доставки расходников", type: "date"},
    ],
    dueTime: "11:00",
    estimateMinutes: 90,
    repeat: {enabled: true, frequency: "weekly", weekdays: [3]},
  },
  {
    aliases: ["08. Стратегический анализ студии и масштабирование"],
    areaId: "growth",
    key: "core-thursday-studio-strategy",
    title: "08. Стратегический анализ студии и масштабирование",
    note: "Оценка финансовых показателей бизнеса, плотности загрузки мастера и планирование роста прибыли.",
    instructions: "1. Выгрузить отчёт по выручке за прошедшие дни.\n2. Посчитать плотность записи Оли.\n3. Проверить актуальные цены конкурентов в Варшаве.",
    checklist: ["Посчитать процент загрузки Оли (если >80% — нужен второй мастер)", "Выделить топ-3 самых маржинальных услуг месяца", "Разработать или обновить оффер для подарочных сертификатов"],
    resultFields: [
      {id: "studioOccupancy", label: "Процент загрузки студии", type: "number", unit: "%"},
      {id: "nextGrowthPoint", label: "Главная точка роста на следующую неделю", type: "text"},
    ],
    dueTime: "10:00",
    estimateMinutes: 120,
    repeat: {enabled: true, frequency: "weekly", weekdays: [4]},
  },
  {
    aliases: ["09. Финансовый отчет, сверка кассы и Biuro Rachunkowe", "09. Финансовый отчёт, сверка кассы и Biuro Rachunkowe"],
    areaId: "finance",
    key: "core-friday-finance-reconciliation",
    title: "09. Финансовый отчёт, сверка кассы и Biuro Rachunkowe",
    note: "Сведение баланса недели, контроль оплат по картам и наличным и упаковка документов для бухгалтера.",
    instructions: "1. Снять рапорт по терминалу (доходы по картам/Blik).\n2. Пересчитать наличные в кассе.\n3. Собрать входящие фактуры за неделю в рабочую папку.",
    checklist: ["Сверить транзакции терминала с данными в CRM", "Провести инкассацию или сверку наличных в кассе", "Загрузить все входящие фактуры за неделю для бухгалтера", "Высчитать процент и выплату зарплаты Оле за неделю"],
    resultFields: [
      {id: "weeklyRevenue", label: "Общая выручка за неделю", type: "number", unit: "PLN"},
      {id: "weeklyNetProfit", label: "Чистая прибыль за вычетом расходов", type: "number", unit: "PLN"},
    ],
    dueTime: "13:00",
    estimateMinutes: 90,
    repeat: {enabled: true, frequency: "weekly", weekdays: [5]},
  },
];

const buildAcquisitionTask = (template, startDate) => ({
  completed: false,
  description: template.note,
  dueDate: startDate,
  note: template.note,
  priority: template.priorityId === "high" ? "Высокий" : "Средний",
  status: "active",
  title: template.title,
  type: "task",
  payload: {
    areaId: template.areaId ?? "acquisition",
    checklist: template.checklist.map((text, index) => ({done: false, id: `${template.key}-${index + 1}`, text})),
    dueDate: startDate,
    dueTime: template.dueTime ?? "",
    estimateMinutes: template.estimateMinutes ?? 0,
    priorityId: template.priorityId ?? "medium",
    instructions: template.instructions,
    ...(template.metadata ? {metadata: template.metadata} : {}),
    repeat: {...(template.repeat ?? {enabled: true, frequency: "weekdays", weekdays: [1, 2, 3, 4, 5]}), startDate},
    resultFields: template.resultFields,
    resultSource: template.resultSource ?? "manual",
    taskKind: "daily",
    templateKey: template.key,
    templateVersion: VERSION,
  },
});

const templatesByKey = new Map(TEMPLATES.map((template) => [template.key, template]));
const objectPayload = (value) => value && typeof value === 'object' && !Array.isArray(value) ? value : {};
const normalizeTitle = (value) => String(value ?? '').trim().toLocaleLowerCase('ru');

const readTask = (task) => {
  const raw = objectPayload(task.payload);
  const nested = objectPayload(raw.payload);
  return {task, raw, nested, payload: {...raw, ...nested}};
};

const isNote = (task) => String(task.type ?? '').trim() === 'note';

const isLegacyDirection = ({task, payload}) =>
  !payload.templateKey && normalizeTitle(task.title) === LEGACY_TITLE;

const hasAcquisitionKey = (payload) => templatesByKey.has(payload?.templateKey);

const findTemplate = (records, template) =>
  records.find(({payload}) => payload.templateKey === template.key) ??
  records.find(({task, payload}) =>
    !payload.templateKey && template.aliases.some((title) => normalizeTitle(title) === normalizeTitle(task.title)));

const findAcquisitionTask = (tasks, key) => {
  const template = templatesByKey.get(key);
  return template ? findTemplate(tasks.filter((task) => !isNote(task)).map(readTask), template)?.task : undefined;
};

const patchPayload = ({raw, nested}, patch) =>
  Object.keys(nested).length ? {...raw, payload: {...nested, ...patch}} : {...raw, ...patch};

const mergeChecklist = (existing, defaults) => {
  const checklist = Array.isArray(existing) ? existing : [];
  const labels = new Set(checklist.map((item) => normalizeTitle(item?.text)));
  const ids = new Set(checklist.map((item) => String(item?.id)));
  return [...checklist, ...defaults.flatMap((item) => {
    const label = normalizeTitle(item.text);
    if (labels.has(label)) return [];
    labels.add(label);
    let id = item.id;
    for (let suffix = 2; ids.has(id); suffix++) id = `${item.id}-${suffix}`;
    ids.add(id);
    return [{...item, id}];
  })];
};

const planAcquisitionSync = (tasks, startDate, now) => {
  const records = tasks.filter((task) => !isNote(task)).map(readTask);
  const related = records.filter((record) => hasAcquisitionKey(record.payload) || isLegacyDirection(record));
  const needsSync = related.some((record) => isLegacyDirection(record)
    ? record.payload.hiddenFromPlan !== true
    : (Number(record.payload.templateVersion) || 0) < VERSION);
  const creates = [];
  const updates = new Map();

  if (needsSync) {
    for (const record of related) {
      if (isLegacyDirection(record) && record.payload.hiddenFromPlan !== true) {
        updates.set(record.task.id, patchPayload(record, {hiddenFromPlan: true, legacyDirectionRecord: true, migratedAt: now}));
      }
    }
    for (const template of TEMPLATES) {
      const existing = findTemplate(records, template);
      const defaults = buildAcquisitionTask(template, startDate);
      if (!existing) {
        creates.push(defaults);
        continue;
      }
      const {payload} = existing;
      if (payload.templateKey === template.key && (Number(payload.templateVersion) || 0) >= VERSION) continue;
      const fields = Array.isArray(payload.resultFields) ? payload.resultFields : [];
      const fieldIds = new Set(fields.map((field) => String(field?.id)));
      updates.set(existing.task.id, patchPayload(existing, {
        areaId: payload.areaId ?? defaults.payload.areaId,
        instructions: payload.instructions ?? defaults.payload.instructions,
        repeat: payload.repeat ?? defaults.payload.repeat,
        resultSource: payload.resultSource ?? defaults.payload.resultSource,
        taskKind: payload.taskKind ?? defaults.payload.taskKind,
        checklist: mergeChecklist(payload.checklist, defaults.payload.checklist),
        resultFields: [...fields, ...defaults.payload.resultFields.filter((field) => !fieldIds.has(field.id))],
        templateKey: template.key,
        templateVersion: VERSION,
      }));
    }
  }

  return {creates, updates, related: related.map(({task}) => task)};
};

module.exports = {findAcquisitionTask, hasAcquisitionKey, planAcquisitionSync};
