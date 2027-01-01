const studio = [
  {id: "interface", label: "Профиль студии", description: "Название, адрес, телефон и владелец", icon: "home", keywords: "контакты адрес шаблоны"},
  {id: "calendar", label: "Календарь", description: "Рабочие часы, сетка и вид расписания", icon: "calendar", keywords: "график время визиты запись часы"},
  {id: "display", label: "Оформление", description: "Цветовая тема и компактный режим", icon: "palette", keywords: "цвет темная светлая интерфейс плотность"},
];
const communications = [
  {id: "notifications", label: "Уведомления в CRM", description: "События, напоминания и тихие часы", icon: "bell", keywords: "колокольчик визиты сертификаты пакеты дни рождения"},
  {id: "push", label: "Push на устройствах", description: "Уведомления на телефоне и компьютере", icon: "smartphone", keywords: "iphone айфон pwa подписка браузер значок"},
  {id: "automation", label: "Автосообщения клиентам", description: "SMS, отзывы и возврат клиентов", icon: "message", keywords: "sms смс сценарии напоминания отзывы follow up"},
];
const system = [
  {id: "access", label: "Доступ и безопасность", description: "Пользователи, роли и активные сессии", icon: "shield", keywords: "права пароль сотрудники аккаунт профиль устройства"},
  {id: "integrations", label: "Интеграции", description: "Telegram, SMSAPI и Gmail / Booksy", icon: "link", keywords: "почта импорт букси телеграм диагностика шлюз"},
  {id: "data", label: "Данные и резервные копии", description: "Серверные копии, целостность и экспорт", icon: "databaseBackup", keywords: "сервер база hetzner backup бэкап импорт json целостность"},
  {id: "audit", label: "Журнал изменений", description: "История операций и ошибки CRM", icon: "history", keywords: "лог аудит история мониторинг"},
];
export function getSettingsGroups({isSalonAdmin, canViewLogs}) {
  if (!isSalonAdmin) return [{id: "personal", title: "Личные настройки", items: [
    {id: "account", label: "Профиль и безопасность", description: "Аккаунт, роль и активные сессии", icon: "user", keywords: "пароль доступ мастер"},
    studio[2],
    communications[1],
  ]}];
  return [
    {id: "studio", title: "Студия", items: studio},
    {id: "communications", title: "Уведомления и связь", items: communications},
    {id: "system", title: "Управление системой", items: system.filter(item => item.id !== "audit" || canViewLogs)},
  ];
}

const normalize = (value) => String(value ?? "").toLocaleLowerCase("ru").replace(/ё/g, "е").trim();
export function filterSettingsGroups(groups, query) {
  const tokens = normalize(query).split(/\s+/).filter(Boolean);
  return groups.map(group => ({
    ...group,
    items: group.items.filter(item => {
      const haystack = normalize([group.title, item.label, item.description, item.keywords].join(" "));
      return tokens.every(token => haystack.includes(token));
    }),
  })).filter(group => group.items.length > 0);
}

export const EDITABLE_SETTINGS_SECTIONS = new Set(["interface", "display", "calendar", "notifications", "automation", "integrations"]);
