function Metric({label, children, strong = false}) {
  return (
    <div className="min-w-0 flex flex-col gap-0.5 sm:items-end">
      <span className="text-[11px] text-muted-foreground">{label}</span>
      <span className={`tabular-nums text-sm ${strong ? "font-bold text-foreground" : "text-foreground"}`}>{children}</span>
    </div>
  );
}

export default function AcquisitionReport({report, formatIncome, master}) {
  const unknown = report.channels.find((row) => row.label === "Не указано");
  const incomplete = report.channels.reduce((sum, row) => sum + row.missingJournal + row.provisional, 0);
  return (
    <article className="flex flex-col gap-4 p-4 md:p-5 rounded-xl border border-border bg-card">
      <header>
        <h3 className="text-foreground text-sm font-bold">Каналы привлечения и записи</h3>
        <p className="text-xs text-muted-foreground mt-1">Два независимых показателя за выбранный период.</p>
      </header>
      <section className="flex flex-col gap-2">
        <h4 className="text-sm font-semibold">Каналы записи · результат визитов</h4>
        {!report.channels.length ? <p className="text-xs text-muted-foreground">Нет завершённых визитов за период.</p> : report.channels.map((row) => (
          <div className="grid grid-cols-3 sm:grid-cols-[minmax(110px,1.3fr)_repeat(5,minmax(0,1fr))] gap-x-2 gap-y-2 py-2 border-b border-border/50 items-center" key={row.label}>
            <div className="min-w-0">
              <strong className="text-sm break-words">{row.label}</strong>
              {row.provisional || row.missingJournal ? <small className="block text-xs text-muted-foreground">{row.provisional + row.missingJournal} требует сверки</small> : null}
            </div>
            <Metric label="Визиты">{row.visits}</Metric>
            <Metric label="Поступления">{formatIncome(row.received)}</Metric>
            <Metric label="Комиссия">{formatIncome(row.commission)}</Metric>
            <Metric label="Начислено мастерам">{formatIncome(row.payout)}</Metric>
            <Metric label="Остаток студии" strong>{formatIncome(row.remaining)}</Metric>
          </div>
        ))}
        <p className="text-xs text-muted-foreground">
          Остаток = поступления по журналу − комиссия − начисления мастерам. Продажи пакетов и сертификатов, общие расходы и налоги не включены. {master ? "Фильтр по основному мастеру. " : ""}{unknown ? `${unknown.visits} визитов без известного канала. ` : ""}{incomplete ? `${incomplete} визитов требуют сверки начислений или журнала; суммы предварительные.` : ""}
        </p>
      </section>
      <section className="flex flex-col gap-2">
        <h4 className="text-sm font-semibold">Первичный источник · клиенты</h4>
        {!report.sources.length ? <p className="text-xs text-muted-foreground">Нет данных за период.</p> : report.sources.map((row) => (
          <div className="grid grid-cols-3 sm:grid-cols-[minmax(110px,1.3fr)_repeat(4,minmax(0,1fr))] gap-x-2 gap-y-2 py-2 border-b border-border/50 items-center" key={row.label}>
            <div className="col-span-2 sm:col-span-1 min-w-0">
              <strong className="text-sm break-words">{row.label}</strong>
              {row.unidentified ? <small className="block text-xs text-muted-foreground">{row.unidentified} без профиля</small> : null}
            </div>
            <Metric label="Клиенты">{row.clients}</Metric>
            <Metric label="Впервые в периоде">{row.firstSeen}</Metric>
            <Metric label="Вернулись">{row.returning}</Metric>
            <Metric label="Визиты">{row.visits}</Metric>
          </div>
        ))}
        <p className="text-xs text-muted-foreground">Источник из профиля клиента, не канал текущей записи. Исторический источник может требовать уточнения. «Впервые» означает первый завершённый визит в CRM; новый клиент также может вернуться в этом же периоде.</p>
      </section>
    </article>
  );
}
