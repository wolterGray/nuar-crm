import {useState} from "react";
import {AppIcon, Button, IconButton} from "../ui/index.js";
import {groupDailyTasks} from "../../utils/mobileDailyTasks.js";

function TaskGroup({label, count, children, collapsible = false, alert = false}) {
  const [open, setOpen] = useState(!collapsible);
  return <section className={`nuar-daily-group${alert ? " is-alert" : ""}`}>
    {collapsible ? (
      <Button variant="ghost" className="nuar-daily-group-toggle" aria-expanded={open} onClick={() => setOpen(previous => !previous)}>
        <span className="nuar-daily-group-heading">{label}<small>{count}</small></span>
        <AppIcon name={open ? "chevronUp" : "chevronDown"} size="sm"/>
      </Button>
    ) : <h3 className="nuar-daily-group-heading">{label}<small>{count}</small></h3>}
    {open && <div className="nuar-daily-rows">{children}</div>}
  </section>;
}

export default function MobileDailyPlanner({
  dateTitle, selectedDate, today, selectedDayStats, overdueTasks, selectedTasks,
  filterCount, onChangeDay, onToday, onAddTask, onOpenTemplates, weekControls,
  filterControls, onResetFilters, renderTask, emptyContent,
}) {
  const [showWeek, setShowWeek] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const groups = groupDailyTasks(selectedTasks, overdueTasks, selectedDate, today);
  return <section className="nuar-daily-planner" aria-label="Ежедневник">
    <div className="nuar-daily-date">
      <IconButton className="nuar-daily-icon" icon="chevronLeft" label="Предыдущий день" onClick={() => onChangeDay(-1)}/>
      <Button variant="ghost" className="nuar-daily-date-title" aria-expanded={showWeek} onClick={() => setShowWeek(previous => !previous)}>
        <span><strong>{selectedDate === today ? "Сегодня" : dateTitle}</strong>{selectedDate === today && <small>{dateTitle}</small>}</span>
        <AppIcon name={showWeek ? "chevronUp" : "chevronDown"} size="sm"/>
      </Button>
      <IconButton className="nuar-daily-icon" icon="chevronRight" label="Следующий день" onClick={() => onChangeDay(1)}/>
    </div>
    {selectedDate !== today && <Button variant="link" className="nuar-daily-today" onClick={onToday}>Вернуться к сегодня</Button>}
    {showWeek && <div className="nuar-daily-week">{weekControls}</div>}
    <div className="nuar-daily-summary">
      <div><strong>{selectedDayStats.completed}<span>/{selectedDayStats.planned}</span></strong><small>Выполнено</small></div>
      <div><strong>{selectedDayStats.planned - selectedDayStats.completed}</strong><small>Осталось</small></div>
      <div><strong>{overdueTasks.length}</strong><small>Просрочено</small></div>
    </div>
    <div className="nuar-daily-actions">
      <Button variant="primary" leftIcon="plus" onClick={onAddTask}>Новая задача</Button>
      <IconButton className="nuar-daily-icon" icon="sliders" label="Поиск и фильтры" aria-expanded={showFilters}
        badge={filterCount || undefined} onClick={() => setShowFilters(previous => !previous)}/>
      <IconButton className="nuar-daily-icon" icon="settings" label="Регулярные задачи" onClick={onOpenTemplates}/>
    </div>
    {showFilters && <div className="nuar-daily-filters">{filterControls}</div>}
    {!showFilters && filterCount > 0 && <div className="nuar-daily-filter-info">
      <span>Активные фильтры: {filterCount}</span><Button variant="link" onClick={onResetFilters}>Сбросить</Button>
    </div>}
    <div className="nuar-daily-groups" key={selectedDate}>
      {groups.overdue.length > 0 && <TaskGroup label="Просрочено ранее" count={groups.overdue.length} collapsible alert>
        {groups.overdue.map(renderTask)}
      </TaskGroup>}
      {groups.active.length > 0 ? <TaskGroup label="К выполнению" count={groups.active.length}>
        {groups.active.map(renderTask)}
      </TaskGroup> : !groups.completed.length ? emptyContent : <p className="nuar-daily-clear">{selectedDayStats.completed === selectedDayStats.planned ? "Все задачи на этот день выполнены." : "Нет невыполненных задач по текущим фильтрам."}</p>}
      {groups.completed.length > 0 && <TaskGroup label="Выполненные" count={groups.completed.length} collapsible>
        {groups.completed.map(renderTask)}
      </TaskGroup>}
    </div>
  </section>;
}
