import {useState} from "react";
import {AppIcon, Input} from "../ui/index.js";
import {filterSettingsGroups} from "../../utils/settingsNavigation.js";

export default function SettingsNavigation({groups, activeTab, onSelect, isMobile, detailsRef, children}) {
  const [query, setQuery] = useState("");
  const active = groups.flatMap(group => group.items).find(item => item.id === activeTab);
  const filtered = filterSettingsGroups(groups, query);
  return (
    <div className={`settings-navigation-layout${active ? " has-detail" : ""}`}>
      <nav className="settings-directory" aria-label="Разделы настроек" hidden={isMobile && Boolean(active)}>
        <div className="settings-directory-search">
          <AppIcon name="search" size="md" aria-hidden="true" />
          <Input aria-label="Найти настройки" type="search" placeholder="Найти настройку" value={query} onChange={event => setQuery(event.target.value)} />
        </div>
        {filtered.map(group => (
          <section className="settings-directory-group" key={group.id} aria-label={group.title}>
            <h2>{group.title}</h2>
            <div className="settings-directory-list">
              {group.items.map(item => (
                <button className="settings-directory-row" type="button" key={item.id} aria-current={activeTab === item.id ? "page" : undefined} onClick={() => onSelect(item.id)}>
                  <AppIcon className="settings-directory-icon" name={item.icon} size="md" aria-hidden="true" />
                  <span className="settings-directory-copy"><strong>{item.label}</strong><small>{item.description}</small></span>
                  <AppIcon className="settings-directory-chevron" name="chevronRight" size="sm" aria-hidden="true" />
                </button>
              ))}
            </div>
          </section>
        ))}
        {filtered.length === 0 && <p className="settings-directory-empty" role="status">Ничего не найдено. Попробуйте другое слово.</p>}
      </nav>
      <div className="settings-detail" hidden={!active} ref={detailsRef}>
        {active && <div className="settings-detail-heading">
          <button type="button" className="settings-back" onClick={() => onSelect("")}>
            <AppIcon name="chevronLeft" size="md" aria-hidden="true" /> Все настройки
          </button>
          <h2 tabIndex={-1}>{active.label}</h2>
        </div>}
        {children}
      </div>
    </div>
  );
}
