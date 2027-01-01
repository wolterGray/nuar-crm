-- One-time starter records. All copy is editable and deletable through normal CRUD;
-- runtime never regenerates deleted records or overwrites an existing template.
INSERT INTO "MessageTemplate" ("name","channel","language","audience","purpose","body","payload","updatedAt")
SELECT starter.name,'SMS','Польский','Все','general',starter.body,starter.payload,CURRENT_TIMESTAMP
FROM (VALUES
  ('Подтвердить запись','{greeting}
Potwierdzamy rezerwację w {studio_name}: {service_name}, {appointment_date} o {appointment_time}. Do zobaczenia pod adresem {studio_address}.

Z pozdrowieniami, {studio_name} 🖤','{"starterKey": "nuarr-manual-v1-booking", "translations": {"pl": "{greeting}\nPotwierdzamy rezerwację w {studio_name}: {service_name}, {appointment_date} o {appointment_time}. Do zobaczenia pod adresem {studio_address}.\n\nZ pozdrowieniami, {studio_name} 🖤", "ru": "{greeting}\nПодтверждаем вашу запись в {studio_name}: {service_name}, {appointment_date} в {appointment_time}. Ждём вас по адресу {studio_address}.\n\nС уважением, {studio_name} 🖤", "ua": "{greeting}\nПідтверджуємо ваш запис до {studio_name}: {service_name}, {appointment_date} о {appointment_time}. Чекаємо на вас за адресою {studio_address}.\n\nЗ повагою, {studio_name} 🖤", "en": "{greeting}\nWe confirm your booking at {studio_name}: {service_name}, {appointment_date} at {appointment_time}. We look forward to seeing you at {studio_address}.\n\nKind regards, {studio_name} 🖤"}, "pinned": true, "archived": false, "order": 0, "scope": "upcoming", "category": "booking_confirmation"}'::jsonb),
  ('Напомнить о визите','{greeting}
Przypominamy o wizycie na masaż {appointment_day} o {appointment_time}. Czekamy pod adresem {studio_address}.

Z pozdrowieniami, {studio_name} 🖤','{"starterKey": "nuarr-manual-v1-reminder", "translations": {"pl": "{greeting}\nPrzypominamy o wizycie na masaż {appointment_day} o {appointment_time}. Czekamy pod adresem {studio_address}.\n\nZ pozdrowieniami, {studio_name} 🖤", "ru": "{greeting}\nНапоминаем, что ждём вас {appointment_day} в {appointment_time} на массаж по адресу {studio_address}.\n\nС уважением, {studio_name} 🖤", "ua": "{greeting}\nНагадуємо, що чекаємо на вас {appointment_day} о {appointment_time} на масаж за адресою {studio_address}.\n\nЗ повагою, {studio_name} 🖤", "en": "{greeting}\nA friendly reminder that we are expecting you {appointment_day} at {appointment_time} for your massage at {studio_address}.\n\nKind regards, {studio_name} 🖤"}, "pinned": true, "archived": false, "order": 1, "scope": "upcoming", "category": "reminders"}'::jsonb),
  ('Попросить подтверждение','{greeting}
Bardzo prosimy o potwierdzenie wizyty na masaż {appointment_day} o {appointment_time}.

Z pozdrowieniami, {studio_name} 🖤','{"starterKey": "nuarr-manual-v1-request", "translations": {"pl": "{greeting}\nBardzo prosimy o potwierdzenie wizyty na masaż {appointment_day} o {appointment_time}.\n\nZ pozdrowieniami, {studio_name} 🖤", "ru": "{greeting}\nПросим вас подтвердить визит на массаж {appointment_day} в {appointment_time}.\n\nС уважением, {studio_name} 🖤", "ua": "{greeting}\nБудь ласка, підтвердьте ваш візит на масаж {appointment_day} о {appointment_time}.\n\nЗ повагою, {studio_name} 🖤", "en": "{greeting}\nCould you please confirm your massage appointment {appointment_day} at {appointment_time}?\n\nKind regards, {studio_name} 🖤"}, "pinned": true, "archived": false, "order": 2, "scope": "upcoming", "category": "reminders"}'::jsonb),
  ('Напомнить и попросить подтверждение','{greeting}
Przypominamy o wizycie na masaż {appointment_day} o {appointment_time}. Czekamy pod adresem {studio_address}. Bardzo prosimy o potwierdzenie wizyty.

Z pozdrowieniami, {studio_name} 🖤','{"starterKey": "nuarr-manual-v1-reminder-confirm", "translations": {"pl": "{greeting}\nPrzypominamy o wizycie na masaż {appointment_day} o {appointment_time}. Czekamy pod adresem {studio_address}. Bardzo prosimy o potwierdzenie wizyty.\n\nZ pozdrowieniami, {studio_name} 🖤", "ru": "{greeting}\nНапоминаем, что ждём вас {appointment_day} в {appointment_time} на массаж по адресу {studio_address}. Просим вас подтвердить визит.\n\nС уважением, {studio_name} 🖤", "ua": "{greeting}\nНагадуємо, що чекаємо на вас {appointment_day} о {appointment_time} на масаж за адресою {studio_address}. Будь ласка, підтвердьте візит.\n\nЗ повагою, {studio_name} 🖤", "en": "{greeting}\nA friendly reminder that we are expecting you {appointment_day} at {appointment_time} for your massage at {studio_address}. Please confirm your appointment.\n\nKind regards, {studio_name} 🖤"}, "pinned": true, "archived": false, "order": 3, "scope": "upcoming", "category": "reminders"}'::jsonb)
) AS starter(name,body,payload)
WHERE NOT EXISTS (
  SELECT 1 FROM "MessageTemplate" existing
  WHERE existing."payload"->>'starterKey'=starter.payload->>'starterKey'
);
