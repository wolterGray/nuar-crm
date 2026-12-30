import {memo, useCallback, useEffect, useMemo, useRef, useState} from "react";
import {DndContext, PointerSensor, useDraggable, useDroppable, useSensor, useSensors} from "@dnd-kit/core";
import {CSS} from "@dnd-kit/utilities";
import "./NotionNotesWorkspace.css";
import {useBreakpoint} from "../hooks/useBreakpoint.js";
import {AppIcon, Badge, Button, IconButton, Input, Select} from "./ui/index.js";
import NoteAttachments from "./NoteAttachments.jsx";
import MarkdownNoteEditor from "./MarkdownNoteEditor.jsx";
import {groupMobileNotes, noteCountLabel} from "../utils/mobileNotes.js";
import {stripMarkdownForSnippet} from "../utils/noteMarkdown.js";
import {
  deleteNotePermanently,
  fetchNoteAttachmentBlob,
  fetchNoteAttachments,
  fetchNoteRevisions,
  fetchNotesTrash,
  restoreDeletedNote,
} from "../api/notes.js";
import {
  NOTION_NOTE_CATEGORIES,
  NOTION_NOTE_TEMPLATES,
  POPULAR_EMOJIS,
} from "../constants/notionNotes.js";

const getNoteIcon = (note) => {
  const payloadIcon = note?.payload?.icon;
  if (payloadIcon) return payloadIcon;
  const category = note?.priority;
  const catObj = NOTION_NOTE_CATEGORIES.find((c) => c.id === category);
  return catObj?.emoji || "📄";
};

const formatNoteDate = (isoString) => {
  if (!isoString) return "";
  try {
    const d = new Date(isoString);
    if (Number.isNaN(d.getTime())) return "";
    const now = new Date();
    const isToday = d.toDateString() === now.toDateString();
    if (isToday) {
      return `Сегодня, ${d.toLocaleTimeString("ru-RU", {hour: "2-digit", minute: "2-digit"})}`;
    }
    const yesterday = new Date(now);
    yesterday.setDate(now.getDate() - 1);
    if (d.toDateString() === yesterday.toDateString()) {
      return `Вчера, ${d.toLocaleTimeString("ru-RU", {hour: "2-digit", minute: "2-digit"})}`;
    }
    return d.toLocaleDateString("ru-RU", {day: "numeric", month: "short"});
  } catch {
    return "";
  }
};

const NOTE_VIEW_STORAGE_KEY = "nuar-crm-notes-view-v1";
const NOTE_BOARD_COLUMNS = [
  {id: "inbox", label: "Входящие"},
  {id: "idea", label: "Идеи"},
  {id: "planned", label: "Запланировано"},
  {id: "active", label: "В работе"},
  {id: "done", label: "Готово"},
];

function NoteCover({noteId}) {
  const [coverUrl, setCoverUrl] = useState("");

  useEffect(() => {
    let objectUrl = "";
    let cancelled = false;
    fetchNoteAttachments(noteId)
      .then((items) => items.find((item) => String(item.mime_type).startsWith("image/")))
      .then((cover) => (cover ? fetchNoteAttachmentBlob(cover.id) : null))
      .then((blob) => {
        if (!blob || cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        setCoverUrl(objectUrl);
      })
      .catch(() => setCoverUrl(""));
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [noteId]);

  return coverUrl ? <img alt="" className="notion-visual-card-cover" loading="lazy" src={coverUrl} /> : null;
}

function NoteVisualCard({draggable = true, note, onOpen, showCover = false}) {
  const {attributes, listeners, setNodeRef, transform, isDragging} = useDraggable({
    id: `note:${note.id}`,
    disabled: !draggable,
  });
  return (
    <article
      className={`notion-visual-card ${isDragging ? "is-dragging" : ""}`}
      ref={setNodeRef}
      style={{transform: CSS.Translate.toString(transform)}}
      {...attributes}
    >
      <button className="notion-visual-card-main" type="button" onClick={() => onOpen(note.id)}>
        {showCover ? <NoteCover noteId={note.id} /> : null}
        <span className="notion-visual-card-icon">{getNoteIcon(note)}</span>
        <strong>{note.title || "Без названия"}</strong>
        <p>{stripMarkdownForSnippet(note.note || note.description) || "Пустая заметка"}</p>
        <small>{note.priority || "Без категории"} · {formatNoteDate(note.updatedAt || note.createdAt)}</small>
      </button>
      {draggable ? (
        <IconButton
          aria-label="Переместить карточку"
          className="notion-card-drag"
          icon="grip"
          size="sm"
          variant="ghost"
          {...listeners}
        />
      ) : null}
    </article>
  );
}

function NoteBoardColumn({column, notes, onOpen}) {
  const {isOver, setNodeRef} = useDroppable({id: `note-status:${column.id}`});
  return (
    <section className={`notion-board-column ${isOver ? "is-over" : ""}`} ref={setNodeRef}>
      <header>
        <strong>{column.label}</strong>
        <Badge size="sm" variant="neutral">{notes.length}</Badge>
      </header>
      <div className="notion-board-column-list">
        {notes.map((note) => (
          <NoteVisualCard key={note.id} note={note} onOpen={onOpen} />
        ))}
      </div>
    </section>
  );
}

function NotesViewSwitch({onSelectView, viewMode}) {
  const views = [
    {id: "list", icon: "list", label: "Список"},
    {id: "board", icon: "columns", label: "Доска"},
    {id: "gallery", icon: "layoutGrid", label: "Галерея"},
    {id: "trash", icon: "trash", label: "Корзина"},
  ];

  return (
    <div className="notion-view-switch" role="tablist" aria-label="Представление заметок">
      {views.map((view) => (
        <IconButton
          aria-label={view.label}
          aria-selected={viewMode === view.id}
          className={viewMode === view.id ? "is-active" : ""}
          icon={view.icon}
          key={view.id}
          role="tab"
          size="sm"
          title={view.label}
          variant="ghost"
          onClick={() => onSelectView(view.id)}
        />
      ))}
    </div>
  );
}

function MobileNotesList({notes, total, activeCategory, onCategory, searchQuery, onSearch, onOpen, onCreate, onSelectView}) {
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [viewsOpen, setViewsOpen] = useState(false);
  const groups = groupMobileNotes(notes);
  const filtered = activeCategory !== "all" || Boolean(searchQuery.trim());
  return <section className="nuar-mobile-notes" aria-label="Заметки">
    <div className="nuar-notes-actions">
      <Button variant="primary" leftIcon="plus" onClick={() => onCreate({title: "Новая заметка"})}>Новая заметка</Button>
      <IconButton icon="sparkles" label="Шаблоны заметок" aria-expanded={templatesOpen}
        onClick={() => {setTemplatesOpen((previous) => !previous); setViewsOpen(false);}}/>
      <IconButton icon="more" label="Виды и корзина" aria-expanded={viewsOpen}
        onClick={() => {setViewsOpen((previous) => !previous); setTemplatesOpen(false);}}/>
    </div>
    {viewsOpen && <div className="nuar-notes-views">
      {[["board", "columns", "Доска"], ["gallery", "layoutGrid", "Галерея"], ["trash", "trash", "Корзина"]].map(([id, icon, label]) =>
        <Button key={id} variant="ghost" leftIcon={icon} onClick={() => onSelectView(id)}>{label}</Button>)}
    </div>}
    {templatesOpen && <section className="nuar-notes-templates">
      <h3>Шаблоны процессов</h3>
      {NOTION_NOTE_TEMPLATES.map((template) => <Button key={template.id} variant="ghost" onClick={() => onCreate(template)}>
        <span aria-hidden="true">{template.icon}</span><span>{template.title}</span><AppIcon name="chevronRight" size="sm"/>
      </Button>)}
    </section>}
    <div className="nuar-notes-search">
      <AppIcon name="search" size="md"/>
      <Input type="search" aria-label="Поиск по заметкам" placeholder="Поиск по заметкам" value={searchQuery} onChange={(e) => onSearch(e.target.value)}/>
      {searchQuery && <IconButton icon="close" label="Очистить поиск" onClick={() => onSearch("")}/>}
    </div>
    <div className="nuar-notes-filter">
      <Select aria-label="Категория заметок" value={activeCategory} onChange={(e) => onCategory(e.target.value)}>
        {NOTION_NOTE_CATEGORIES.map((category) => <option key={category.id} value={category.id}>{category.id === "all" ? "Все категории" : category.label}</option>)}
      </Select>
      <AppIcon name="chevronDown" size="sm"/>
      <small>{filtered ? notes.length + " из " + total : noteCountLabel(total)}</small>
    </div>
    {notes.length === 0 && <div className="nuar-notes-empty">
      <AppIcon name="fileText" size="lg"/>
      <strong>{filtered ? "Ничего не найдено" : "Пока нет заметок"}</strong>
      {filtered ? <Button variant="link" onClick={() => {onSearch(""); onCategory("all");}}>Сбросить фильтры</Button> :
        <span>Запишите идею, план или рабочий процесс.</span>}
    </div>}
    {[["Закреплённые", groups.pinned], ["Недавние", groups.recent]].map(([label, items]) => items.length > 0 &&
      <section className="nuar-notes-group" key={label}>
        <h3>{label}<small>{items.length}</small></h3>
        {items.map((note) => <button key={note.id} type="button" className="nuar-note-row" onClick={() => onOpen(note.id)}>
          <span className="nuar-note-icon" aria-hidden="true">{getNoteIcon(note)}</span>
          <span className="nuar-note-copy">
            <strong>{note.title || "Без названия"}</strong>
            <span className="nuar-note-snippet">{stripMarkdownForSnippet(note.note || note.description) || "Пустая заметка"}</span>
            <small>{note.priority || "Процессы"}</small>
          </span>
          <span className="nuar-note-trailing"><small>{formatNoteDate(note.updatedAt || note.createdAt)}</small><AppIcon name="chevronRight" size="sm"/></span>
        </button>)}
      </section>)}
  </section>;
}

// Inner Editor component keyed by note.id so states initialize cleanly without effects
function NotionDocEditor({
  isFocusMode,
  isMobile,
  note,
  onBackToList,
  onDeleteNote,
  onDuplicateNote,
  onToggleFocusMode,
  onUpdateNote,
}) {
  const [draftTitle, setDraftTitle] = useState(() => note.title || "");
  const [draftSubtitle, setDraftSubtitle] = useState(() => note.payload?.subtitle || "");
  const [draftContent, setDraftContent] = useState(() => note.note || note.description || "");
  const [draftCategory, setDraftCategory] = useState(() => note.priority || "Процессы");
  const [draftIcon, setDraftIcon] = useState(() => getNoteIcon(note));
  const [draftPinned, setDraftPinned] = useState(() => Boolean(note.payload?.isPinned));
  const [rawMarkdownMode, setRawMarkdownMode] = useState(false);
  const [emojiPickerOpen, setEmojiPickerOpen] = useState(false);
  const [categoryPickerOpen, setCategoryPickerOpen] = useState(false);
  const [actionsMenuOpen, setActionsMenuOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [revisions, setRevisions] = useState([]);
  const [saveStatus, setSaveStatus] = useState("saved");
  const [lastSavedAt, setLastSavedAt] = useState(() => note.updatedAt || note.createdAt || new Date().toISOString());

  const titleRef = useRef(null);
  useEffect(() => {
    if (!isMobile || !titleRef.current) return;
    const field = titleRef.current;
    field.style.height = "auto";
    field.style.height = `${field.scrollHeight}px`;
  }, [draftTitle, isMobile]);

  const saveTimeoutRef = useRef(null);
  const pendingUpdatesRef = useRef({});
  const savingRef = useRef(false);
  const mountedRef = useRef(true);
  const versionRef = useRef(Number(note.payload?.noteVersion) || 0);

  const mergePendingUpdates = useCallback((updates) => {
    const current = pendingUpdatesRef.current;
    pendingUpdatesRef.current = {
      ...current,
      ...updates,
      payload: updates.payload
        ? {...(current.payload || {}), ...updates.payload}
        : current.payload,
    };
  }, []);

  const flushSave = useCallback(async () => {
    if (savingRef.current || !Object.keys(pendingUpdatesRef.current).length) return;
    const updates = pendingUpdatesRef.current;
    pendingUpdatesRef.current = {};
    savingRef.current = true;
    if (mountedRef.current) setSaveStatus("saving");
    try {
      const saved = await onUpdateNote?.(note.id, {...updates, expectedVersion: versionRef.current});
      versionRef.current = Number(saved?.payload?.noteVersion) || versionRef.current + 1;
      if (mountedRef.current) {
        setSaveStatus(Object.keys(pendingUpdatesRef.current).length ? "saving" : "saved");
        setLastSavedAt(new Date().toISOString());
      }
    } catch {
      mergePendingUpdates(updates);
      if (mountedRef.current) setSaveStatus("error");
    } finally {
      savingRef.current = false;
      if (Object.keys(pendingUpdatesRef.current).length && mountedRef.current) {
        saveTimeoutRef.current = window.setTimeout(flushSave, 900);
      }
    }
  }, [mergePendingUpdates, note.id, onUpdateNote]);

  const triggerAutoSave = useCallback(
    (updates) => {
      mergePendingUpdates(updates);
      setSaveStatus("saving");
      if (saveTimeoutRef.current) {
        clearTimeout(saveTimeoutRef.current);
      }
      saveTimeoutRef.current = window.setTimeout(flushSave, 700);
    },
    [flushSave, mergePendingUpdates],
  );

  const triggerImmediateSave = useCallback(
    (updates) => {
      mergePendingUpdates(updates);
      if (saveTimeoutRef.current) {
        clearTimeout(saveTimeoutRef.current);
      }
      void flushSave();
    },
    [flushSave, mergePendingUpdates],
  );

  useEffect(() => () => {
    mountedRef.current = false;
    if (saveTimeoutRef.current) window.clearTimeout(saveTimeoutRef.current);
    if (Object.keys(pendingUpdatesRef.current).length) {
      void onUpdateNote?.(note.id, {...pendingUpdatesRef.current, expectedVersion: versionRef.current})?.catch(() => {});
    }
  }, [note.id, onUpdateNote]);

  useEffect(() => {
    if (!historyOpen) return;
    fetchNoteRevisions(note.id).then(setRevisions).catch(() => setRevisions([]));
  }, [historyOpen, note.id]);

  const restoreRevision = useCallback((revision) => {
    const nextTitle = revision.title || "Без названия";
    const nextContent = revision.content || "";
    setDraftTitle(nextTitle);
    setDraftContent(nextContent);
    setDraftCategory(revision.priority || "Процессы");
    setHistoryOpen(false);
    triggerImmediateSave({
      title: nextTitle,
      note: nextContent,
      description: nextContent,
      priority: revision.priority || "Процессы",
    });
  }, [triggerImmediateSave]);

  const handleTitleChange = useCallback(
    (event) => {
      const nextTitle = event.target.value;
      setDraftTitle(nextTitle);
      triggerAutoSave({title: nextTitle});
    },
    [triggerAutoSave],
  );

  const handleSubtitleChange = useCallback(
    (event) => {
      const nextSubtitle = event.target.value;
      setDraftSubtitle(nextSubtitle);
      triggerAutoSave({
        payload: {
          ...(note.payload || {}),
          subtitle: nextSubtitle,
        },
      });
    },
    [note.payload, triggerAutoSave],
  );

  const handleCategorySelect = useCallback(
    (category) => {
      setDraftCategory(category);
      setCategoryPickerOpen(false);
      triggerImmediateSave({priority: category});
    },
    [triggerImmediateSave],
  );

  const handleEmojiSelect = useCallback(
    (emoji) => {
      setDraftIcon(emoji);
      setEmojiPickerOpen(false);
      triggerImmediateSave({
        payload: {...(note.payload || {}), icon: emoji},
      });
    },
    [note.payload, triggerImmediateSave],
  );

  const insertRawSnippet = useCallback(
    (snippet) => {
      setDraftContent((prev) => {
        const next = prev ? `${prev}\n${snippet}` : snippet;
        triggerAutoSave({note: next, description: next});
        return next;
      });
    },
    [triggerAutoSave],
  );

  const handleTogglePin = useCallback(() => {
    const nextPinned = !draftPinned;
    setDraftPinned(nextPinned);
    triggerImmediateSave({
      payload: {...(note.payload || {}), isPinned: nextPinned},
    });
  }, [draftPinned, note.payload, triggerImmediateSave]);

  const handleExportMarkdown = useCallback(() => {
    const headerTitle = draftTitle || "Заметка";
    const headerSubtitle = draftSubtitle ? `> ${draftSubtitle}\n\n` : "";
    const fullMarkdown = `# ${headerTitle}\n\n${headerSubtitle}${draftContent || ""}`;
    const blob = new Blob([fullMarkdown], {type: "text/markdown;charset=utf-8"});
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${headerTitle.replace(/[^\wа-яёА-ЯЁ0-9 -]/gi, "_")}.md`;
    a.click();
    URL.revokeObjectURL(url);
    setActionsMenuOpen(false);
  }, [draftContent, draftSubtitle, draftTitle]);

  const activeCategoryObj = useMemo(
    () => NOTION_NOTE_CATEGORIES.find((c) => c.id === draftCategory) || {emoji: "⚙️", label: draftCategory},
    [draftCategory],
  );

  return (
    <div className={`notion-doc-container ${isMobile ? "nuar-mobile-note-editor" : ""} ${isFocusMode ? "is-focus-mode" : ""}`}>
      {/* Top Header */}
      <header className={`notion-doc-header ${isMobile ? "is-mobile-header" : ""}`}>
        {isMobile ? (
          /* Mobile 2-Row Header */
          <>
            <div className="notion-doc-header-nav">
              <div className="notion-doc-header-nav-left">
                <button className="notion-back-btn" type="button" onClick={onBackToList}>
                  <AppIcon name="chevronLeft" size="sm" />
                  <span>Заметки</span>
                </button>

                {/* Category Selector Dropdown */}
                <div className="notion-category-picker-wrap">
                  <button
                    className="notion-doc-category-btn"
                    type="button"
                    aria-label="Категория заметки"
                    aria-expanded={categoryPickerOpen}
                    onClick={() => {
                      setActionsMenuOpen(false);
                      setCategoryPickerOpen((prev) => !prev);
                    }}
                  >
                    <span>{activeCategoryObj.emoji}</span>
                    <span className="notion-doc-category-label">{activeCategoryObj.label}</span>
                    <AppIcon name="chevronDown" size="xs" />
                  </button>

                  {categoryPickerOpen ? (
                    <>
                      <div className="notion-picker-backdrop" onClick={() => setCategoryPickerOpen(false)} />
                      <div className="notion-category-dropdown">
                        {NOTION_NOTE_CATEGORIES.filter((c) => c.id !== "all").map((cat) => (
                          <button
                            className={`notion-dropdown-item ${draftCategory === cat.id ? "is-active" : ""}`}
                            key={cat.id}
                            type="button"
                            onClick={() => handleCategorySelect(cat.id)}
                          >
                            <span>{cat.emoji}</span>
                            <span>{cat.label}</span>
                          </button>
                        ))}
                      </div>
                    </>
                  ) : null}
                </div>
              </div>

              <div className="notion-doc-header-nav-right">
                {/* More Actions Dropdown (...) */}
                <div className="notion-actions-dropdown-wrap">
                  <IconButton
                    aria-label="Действия с заметкой"
                    aria-expanded={actionsMenuOpen}
                    icon="more"
                    size="sm"
                    title="Действия"
                    variant="ghost"
                    onClick={() => {
                      setCategoryPickerOpen(false);
                      setActionsMenuOpen((prev) => !prev);
                    }}
                  />

                  {actionsMenuOpen ? (
                    <>
                      <div className="notion-picker-backdrop" onClick={() => setActionsMenuOpen(false)} />
                      <div className="notion-doc-actions-menu">
                        <button className="notion-dropdown-item" type="button" onClick={() => {handleTogglePin(); setActionsMenuOpen(false);}}>
                          <span aria-hidden="true">📌</span>
                          <span>{draftPinned ? "Открепить заметку" : "Закрепить заметку"}</span>
                        </button>
                        <button
                          className="notion-dropdown-item"
                          type="button"
                          onClick={() => {
                            setHistoryOpen(true);
                            setActionsMenuOpen(false);
                          }}
                        >
                          <AppIcon name="history" size="xs" />
                          <span>История версий</span>
                        </button>
                        <button
                          className="notion-dropdown-item"
                          type="button"
                          onClick={() => {
                            onDuplicateNote?.(note);
                            setActionsMenuOpen(false);
                          }}
                        >
                          <AppIcon name="copy" size="xs" />
                          <span>Дублировать заметку</span>
                        </button>
                        <button className="notion-dropdown-item" type="button" onClick={handleExportMarkdown}>
                          <AppIcon name="download" size="xs" />
                          <span>Скачать Markdown (.md)</span>
                        </button>
                        <div className="notion-dropdown-separator" />
                        <button
                          className="notion-dropdown-item is-danger"
                          type="button"
                          onClick={() => {
                            setActionsMenuOpen(false);
                            onDeleteNote?.(note);
                          }}
                        >
                          <AppIcon name="trash" size="xs" />
                          <span>Удалить заметку</span>
                        </button>
                      </div>
                    </>
                  ) : null}
                </div>
              </div>
            </div>

            <div className="notion-doc-header-meta">
              {/* Save Status Indicator */}
              <button
                className={`notion-save-status is-${saveStatus}`}
                disabled={saveStatus !== "error"}
                type="button"
                onClick={() => void flushSave()}
              >
                {saveStatus === "saving" ? (
                  <>
                    <span className="notion-save-dot" />
                    <span>Сохранение...</span>
                  </>
                ) : saveStatus === "error" ? (
                  "Не сохранено · повторить"
                ) : (
                  "✓ Сохранено"
                )}
              </button>

              <div className="notion-doc-header-meta-right">
                {/* Mobile Mode Switch: Visual / Raw Markdown */}
                <div className="notion-mobile-mode-segmented" role="tablist" aria-label="Режим отображения">
                  <button
                    className={`notion-mobile-mode-seg ${!rawMarkdownMode ? "is-active" : ""}`}
                    type="button"
                    role="tab"
                    aria-selected={!rawMarkdownMode}
                    title="Визуальный интерактивный вид"
                    onClick={() => setRawMarkdownMode(false)}
                  >
                    <AppIcon name="eye" size="xs" />
                    <span>Вид</span>
                  </button>
                  <button
                    className={`notion-mobile-mode-seg ${rawMarkdownMode ? "is-active is-code-active" : ""}`}
                    type="button"
                    role="tab"
                    aria-selected={rawMarkdownMode}
                    title="Исходная разметка Markdown"
                    onClick={() => setRawMarkdownMode(true)}
                  >
                    <AppIcon name="fileText" size="xs" />
                    <span>Текст</span>
                  </button>
                </div>

              </div>
            </div>
          </>
        ) : (
          /* Desktop Single-Row Header */
          <>
            <div className="notion-doc-header-left">
              {/* Category Selector Dropdown */}
              <div className="notion-category-picker-wrap">
                <button
                  className="notion-doc-category-btn"
                  type="button"
                  aria-label="Категория заметки"
                  onClick={() => {
                    setActionsMenuOpen(false);
                    setCategoryPickerOpen((prev) => !prev);
                  }}
                >
                  <span>{activeCategoryObj.emoji}</span>
                  <span className="notion-doc-category-label">{activeCategoryObj.label}</span>
                  <AppIcon name="chevronDown" size="xs" />
                </button>

                {categoryPickerOpen ? (
                  <>
                    <div className="notion-picker-backdrop" onClick={() => setCategoryPickerOpen(false)} />
                    <div className="notion-category-dropdown">
                      {NOTION_NOTE_CATEGORIES.filter((c) => c.id !== "all").map((cat) => (
                        <button
                          className={`notion-dropdown-item ${draftCategory === cat.id ? "is-active" : ""}`}
                          key={cat.id}
                          type="button"
                          onClick={() => handleCategorySelect(cat.id)}
                        >
                          <span>{cat.emoji}</span>
                          <span>{cat.label}</span>
                        </button>
                      ))}
                    </div>
                  </>
                ) : null}
              </div>

              {/* Mode Switch: Visual / Raw Markdown */}
              <div className="notion-doc-mode-tabs" role="tablist" aria-label="Режим отображения">
                <button
                  className={`notion-doc-mode-tab ${!rawMarkdownMode ? "is-active" : ""}`}
                  type="button"
                  role="tab"
                  aria-selected={!rawMarkdownMode}
                  title="Интерактивный вид с таблицами и чекбоксами"
                  onClick={() => setRawMarkdownMode(false)}
                >
                  <AppIcon name="eye" size="xs" />
                  <span>Вид</span>
                </button>
                <button
                  className={`notion-doc-mode-tab ${rawMarkdownMode ? "is-active" : ""}`}
                  type="button"
                  role="tab"
                  aria-selected={rawMarkdownMode}
                  title="Исходная разметка Markdown для вставки текста и таблиц"
                  onClick={() => setRawMarkdownMode(true)}
                >
                  <AppIcon name="code" size="xs" />
                  <span>Разметка (MD)</span>
                </button>
              </div>

              {/* Save Status Indicator */}
              <button
                className={`notion-save-status is-${saveStatus}`}
                disabled={saveStatus !== "error"}
                type="button"
                onClick={() => void flushSave()}
              >
                {saveStatus === "saving" ? (
                  <>
                    <span className="notion-save-dot" />
                    <span>Сохранение...</span>
                  </>
                ) : saveStatus === "error" ? (
                  "Не сохранено · повторить"
                ) : (
                  `✓ Сохранено ${formatNoteDate(lastSavedAt)}`
                )}
              </button>
            </div>

            <div className="notion-doc-header-right">
              {/* History */}
              <IconButton
                aria-label="История версий"
                icon="history"
                size="sm"
                title="История изменений и версий"
                variant="ghost"
                onClick={() => setHistoryOpen((current) => !current)}
              />

              {/* Pin toggle */}
              <button
                className={`notion-doc-pin-btn ${draftPinned ? "is-pinned" : ""}`}
                title={draftPinned ? "Открепить страницу" : "Закрепить страницу"}
                type="button"
                onClick={handleTogglePin}
              >
                <span>📌</span>
              </button>

              {/* More Actions Dropdown (...) */}
              <div className="notion-actions-dropdown-wrap">
                <IconButton
                  aria-label="Действия с заметкой"
                  icon="more"
                  size="sm"
                  title="Действия"
                  variant="ghost"
                  onClick={() => {
                    setCategoryPickerOpen(false);
                    setActionsMenuOpen((prev) => !prev);
                  }}
                />

                {actionsMenuOpen ? (
                  <>
                    <div className="notion-picker-backdrop" onClick={() => setActionsMenuOpen(false)} />
                    <div className="notion-doc-actions-menu">
                      <button
                        className="notion-dropdown-item"
                        type="button"
                        onClick={() => {
                          onDuplicateNote?.(note);
                          setActionsMenuOpen(false);
                        }}
                      >
                        <AppIcon name="copy" size="xs" />
                        <span>Дублировать заметку</span>
                      </button>
                      <button className="notion-dropdown-item" type="button" onClick={handleExportMarkdown}>
                        <AppIcon name="download" size="xs" />
                        <span>Скачать Markdown (.md)</span>
                      </button>
                      <button
                        className="notion-dropdown-item"
                        type="button"
                        onClick={() => {
                          setRawMarkdownMode((prev) => !prev);
                          setActionsMenuOpen(false);
                        }}
                      >
                        <AppIcon name="code" size="xs" />
                        <span>{rawMarkdownMode ? "Вернуться в визуальный вид" : "Исходный Markdown"}</span>
                      </button>
                      <div className="notion-dropdown-separator" />
                      <button
                        className="notion-dropdown-item is-danger"
                        type="button"
                        onClick={() => {
                          setActionsMenuOpen(false);
                          onDeleteNote?.(note);
                        }}
                      >
                        <AppIcon name="trash" size="xs" />
                        <span>Удалить заметку</span>
                      </button>
                    </div>
                  </>
                ) : null}
              </div>

              {/* Focus Mode ("Развернуть" / "Свернуть") button */}
              <Button
                className="notion-focus-mode-btn"
                leftIcon={isFocusMode ? "minimize" : "maximize"}
                size="sm"
                variant="secondary"
                onClick={onToggleFocusMode}
              >
                {isFocusMode ? "Свернуть" : "Развернуть"}
              </Button>
            </div>
          </>
        )}
      </header>

      {/* Page Content Canvas */}
      <div className="notion-doc-scrollable">
        {historyOpen ? (
          <section className="notion-history-panel">
            <header>
              <strong>История версий</strong>
              <IconButton aria-label="Закрыть историю" icon="close" size="sm" variant="ghost" onClick={() => setHistoryOpen(false)} />
            </header>
            {revisions.length ? (
              revisions.map((revision) => (
                <button key={String(revision.id)} type="button" onClick={() => restoreRevision(revision)}>
                  <span>{new Date(revision.created_at).toLocaleString("ru-RU")}</span>
                  <strong>{revision.title}</strong>
                  <small>Версия {revision.version}</small>
                </button>
              ))
            ) : (
              <p>Предыдущих версий пока нет</p>
            )}
          </section>
        ) : null}

        {/* Subtitle / Studio Rule Input */}
        <div className="notion-subtitle-wrap">
          <input
            className="notion-subtitle-input"
            aria-label="Краткое описание заметки"
            placeholder="Правило студии или краткое описание процесса…"
            type="text"
            value={draftSubtitle}
            onBlur={() =>
              triggerImmediateSave({
                payload: {
                  ...(note.payload || {}),
                  subtitle: draftSubtitle,
                },
              })
            }
            onChange={handleSubtitleChange}
          />
        </div>

        {/* Title & Emoji Row */}
        <div className="notion-title-row">
          <div className="notion-icon-row">
            <button
              className="notion-emoji-btn"
              title="Сменить иконку"
              type="button"
              onClick={() => setEmojiPickerOpen((prev) => !prev)}
            >
              {draftIcon}
            </button>

            {emojiPickerOpen ? (
              <>
                <div className="notion-picker-backdrop" onClick={() => setEmojiPickerOpen(false)} />
                <div className="notion-emoji-palette">
                  {POPULAR_EMOJIS.map((emoji) => (
                    <button
                      className="notion-emoji-choice"
                      key={emoji}
                      type="button"
                      onClick={() => handleEmojiSelect(emoji)}
                    >
                      {emoji}
                    </button>
                  ))}
                </div>
              </>
            ) : null}
          </div>

          <textarea
            className="notion-title-input"
            aria-label="Название заметки"
            ref={titleRef}
            placeholder="Без названия"
            rows={1}
            value={draftTitle}
            onBlur={() => triggerImmediateSave({title: draftTitle})}
            onChange={handleTitleChange}
            onInput={(e) => {
              e.target.style.height = "auto";
              e.target.style.height = `${e.target.scrollHeight}px`;
            }}
          />
        </div>

        {/* Document Body */}
        {rawMarkdownMode ? (
          <div className="notion-editor-area">
            <div className="notion-raw-toolbar">
              <span className="notion-raw-toolbar-label">Вставить разметку:</span>
              <button
                type="button"
                className="notion-raw-btn"
                title="Добавить пункт чек-листа"
                onClick={() => insertRawSnippet("- [ ] ")}
              >
                <AppIcon name="checkSquare" size="xs" />
                <span>Чекбокс</span>
              </button>
              <button
                type="button"
                className="notion-raw-btn"
                title="Вставить шаблон таблицы"
                onClick={() =>
                  insertRawSnippet(
                    "\n| День | Формат | Доля стратегии | Время (CET) | Цель алгоритма | Статус |\n| :--- | :--- | :--- | :--- | :--- | :--- |\n| Понедельник | Stories | Вовлечение | 10:30 | Охваты | [ ] В плане |\n| Вторник | Stories | Бэкстейдж | 11:00 | Удержание | [ ] В плане |\n",
                  )
                }
              >
                <AppIcon name="table" size="xs" />
                <span>Таблица</span>
              </button>
              <button
                type="button"
                className="notion-raw-btn"
                title="Заголовок H2"
                onClick={() => insertRawSnippet("## Новый заголовок\n")}
              >
                <span>H2</span>
              </button>
              <button
                type="button"
                className="notion-raw-btn"
                title="Маркированный список"
                onClick={() => insertRawSnippet("- Пункт списка\n")}
              >
                <AppIcon name="list" size="xs" />
                <span>Список</span>
              </button>
              <button
                type="button"
                className="notion-raw-btn"
                title="Цитата / Выделение"
                onClick={() => insertRawSnippet("> Правило студии или цитата\n")}
              >
                <AppIcon name="quote" size="xs" />
                <span>Цитата</span>
              </button>
              <button
                type="button"
                className="notion-raw-btn"
                title="Разделительная линия"
                onClick={() => insertRawSnippet("\n---\n")}
              >
                <AppIcon name="minus" size="xs" />
                <span>Линия</span>
              </button>
            </div>
            <textarea
              className="notion-textarea"
              placeholder="Вставьте сюда готовую разметку Markdown из ChatGPT или пишите вручную:&#10;&#10;# Заголовок&#10;| День | Формат | Статус |&#10;| :--- | :--- | :--- |&#10;| Понедельник | Reels | [ ] Снять |&#10;&#10;Переключитесь на вкладку «Вид», чтобы увидеть интерактивный документ!"
              rows={22}
              value={draftContent}
              onBlur={() => triggerImmediateSave({note: draftContent, description: draftContent})}
              onChange={(e) => {
                const next = e.target.value;
                setDraftContent(next);
                triggerAutoSave({note: next, description: next});
              }}
            />
            <div className="notion-raw-hint">
              <AppIcon name="info" size="xs" />
              <span>
                Здесь можно вставить или редактировать исходный текст Markdown (таблицы, заголовки, чекбоксы). Переключитесь на вкладку <strong>«Вид»</strong> вверху, чтобы работать с интерактивной таблицей, цветными бейджами и чекбоксами.
              </span>
            </div>
          </div>
        ) : (
          <div className="notion-live-area">
            <MarkdownNoteEditor
              value={draftContent}
              onBlur={(latestContent) => triggerImmediateSave({note: latestContent, description: latestContent})}
              onChange={(nextContent) => {
                setDraftContent(nextContent);
                triggerAutoSave({note: nextContent, description: nextContent});
              }}
            />
          </div>
        )}

        <NoteAttachments noteId={note.id} />
      </div>
    </div>
  );
}

function NotionNotesWorkspace({
  notes = [],
  onAddNote,
  onDeleteNote,
  onUpdateNote,
}) {
  const {isMobile} = useBreakpoint();
  const [selectedNoteId, setSelectedNoteId] = useState(null);
  const [activeCategory, setActiveCategory] = useState("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [isFocusMode, setIsFocusMode] = useState(false);
  const [viewMode, setViewMode] = useState(() => window.localStorage.getItem(NOTE_VIEW_STORAGE_KEY) || "list");
  const [trashNotes, setTrashNotes] = useState([]);
  const [restoredNotes, setRestoredNotes] = useState([]);
  const [trashStatus, setTrashStatus] = useState("");
  const boardSensors = useSensors(useSensor(PointerSensor, {activationConstraint: {distance: 6}}));

  const visibleNotes = useMemo(() => {
    const existingIds = new Set(notes.map((note) => String(note.id)));
    return [...notes, ...restoredNotes.filter((note) => !existingIds.has(String(note.id)))];
  }, [notes, restoredNotes]);

  useEffect(() => window.localStorage.setItem(NOTE_VIEW_STORAGE_KEY, viewMode), [viewMode]);
  useEffect(() => {
    if (viewMode !== "trash") return;
    fetchNotesTrash()
      .then((items) => {
        setTrashNotes(Array.isArray(items) ? items : []);
        setTrashStatus("");
      })
      .catch(() => setTrashStatus("error"));
  }, [viewMode]);

  // Derive resolved note ID (first note if desktop and none explicitly chosen)
  const resolvedActiveNoteId = useMemo(() => {
    if (selectedNoteId) return selectedNoteId;
    if (!isMobile && visibleNotes.length > 0) return visibleNotes[0].id;
    return null;
  }, [selectedNoteId, isMobile, visibleNotes]);

  const activeNote = useMemo(
    () => visibleNotes.find((n) => String(n.id) === String(resolvedActiveNoteId)) || null,
    [visibleNotes, resolvedActiveNoteId],
  );

  // Create Note
  const handleCreateNote = useCallback(
    async (preset = {}) => {
      setTemplatesOpen(false);
      const newTitle = preset.title || "Новый рабочий процесс";
      const newCategory = preset.category || (activeCategory !== "all" ? activeCategory : "Процессы");
      const newContent = preset.content || "";
      const newIcon = preset.icon || "⚙️";

      const created = await onAddNote?.({
        title: newTitle,
        category: newCategory,
        note: newContent,
        payload: {
          icon: newIcon,
          isPinned: false,
          subtitle: preset.subtitle || "",
        },
      });

      if (created?.id) {
        setSelectedNoteId(created.id);
      }
    },
    [activeCategory, onAddNote],
  );

  // Duplicate Note
  const handleDuplicateNote = useCallback(
    async (sourceNote) => {
      if (!sourceNote) return;
      const created = await onAddNote?.({
        title: `${sourceNote.title || "Заметка"} (копия)`,
        category: sourceNote.priority || "Процессы",
        note: sourceNote.note || sourceNote.description || "",
        payload: {
          ...(sourceNote.payload || {}),
          isPinned: false,
        },
      });
      if (created?.id) {
        setSelectedNoteId(created.id);
      }
    },
    [onAddNote],
  );

  // Filtered Notes
  const filteredNotes = useMemo(() => {
    return visibleNotes.filter((item) => {
      const matchCat = activeCategory === "all" || item.priority === activeCategory;
      const q = searchQuery.trim().toLowerCase();
      if (!q) return matchCat;
      const matchSearch =
        (item.title || "").toLowerCase().includes(q) ||
        (item.note || item.description || "").toLowerCase().includes(q);
      return matchCat && matchSearch;
    });
  }, [visibleNotes, activeCategory, searchQuery]);

  const pinnedNotes = useMemo(
    () => filteredNotes.filter((n) => Boolean(n.payload?.isPinned)),
    [filteredNotes],
  );
  const unpinnedNotes = useMemo(
    () => filteredNotes.filter((n) => !n.payload?.isPinned),
    [filteredNotes],
  );

  const showMobileDoc = isMobile && Boolean(selectedNoteId && activeNote);

  const handleBoardDragEnd = useCallback(
    async ({active, over}) => {
      if (!over || !String(over.id).startsWith("note-status:")) return;
      const noteId = String(active.id).replace("note:", "");
      const status = String(over.id).replace("note-status:", "");
      const note = visibleNotes.find((item) => String(item.id) === noteId);
      if (!note || (note.payload?.noteStatus || "inbox") === status) return;
      try {
        const saved = await onUpdateNote?.(note.id, {
          payload: {...(note.payload || {}), noteStatus: status},
        });
        if (saved) {
          setRestoredNotes((current) =>
            current.map((item) => (String(item.id) === String(saved.id) ? saved : item)),
          );
        }
      } catch {
        // The shared notification layer reports the save failure.
      }
    },
    [visibleNotes, onUpdateNote],
  );

  const handleUpdateNote = useCallback(
    async (id, updates) => {
      const saved = await onUpdateNote?.(id, updates);
      if (saved) {
        setRestoredNotes((current) =>
          current.map((item) => (String(item.id) === String(saved.id) ? saved : item)),
        );
      }
      return saved;
    },
    [onUpdateNote],
  );

  const handleRestoreNote = useCallback(async (note) => {
    try {
      const restored = await restoreDeletedNote(note.id, note.updatedAt);
      setTrashNotes((current) => current.filter((item) => String(item.id) !== String(note.id)));
      setRestoredNotes((current) => [
        restored,
        ...current.filter((item) => String(item.id) !== String(restored.id)),
      ]);
    } catch {
      setTrashStatus("error");
    }
  }, []);

  const handlePermanentDelete = useCallback(async (note) => {
    if (!window.confirm(`Удалить «${note.title || "Без названия"}» без возможности восстановления?`)) return;
    try {
      await deleteNotePermanently(note.id, note.updatedAt);
      setTrashNotes((current) => current.filter((item) => String(item.id) !== String(note.id)));
    } catch {
      setTrashStatus("error");
    }
  }, []);

  const selectView = useCallback((nextView) => {
    setSelectedNoteId(null);
    if (nextView === "trash") setTrashStatus("loading");
    setViewMode(nextView);
  }, []);

  return (
    <div className="notion-workspace-shell">
      {isMobile && viewMode === "list" && !showMobileDoc ? (
        <MobileNotesList notes={filteredNotes} total={visibleNotes.length} activeCategory={activeCategory}
          onCategory={setActiveCategory} searchQuery={searchQuery} onSearch={setSearchQuery}
          onOpen={setSelectedNoteId} onCreate={handleCreateNote} onSelectView={selectView}/>
      ) : viewMode === "list" ? (
        <div
          className={`notion-workspace ${isMobile ? "is-mobile" : "is-desktop"} ${
            isFocusMode ? "is-focus-mode" : ""
          }`}
        >
          {/* SIDEBAR (Panel 2) */}
          {(!isMobile || !showMobileDoc) && !isFocusMode && (
            <aside className="notion-sidebar">
              {/* Header */}
              <div className="notion-sidebar-header">
                <div className="notion-sidebar-header-main">
                  <div className="notion-sidebar-title-group">
                    <h2 className="notion-sidebar-title">Заметки</h2>
                    <Badge size="sm" variant="neutral">
                      {visibleNotes.length}
                    </Badge>
                  </div>
                  <div className="notion-sidebar-actions">
                    <IconButton
                      aria-label="Шаблоны процессов"
                      className="notion-template-trigger"
                      icon="sparkles"
                      size="sm"
                      title="Готовые шаблоны процессов"
                      variant="ghost"
                      onClick={() => setTemplatesOpen((prev) => !prev)}
                    />
                    <Button
                      className="notion-new-note-btn"
                      leftIcon="plus"
                      size="sm"
                      variant="primary"
                      onClick={() => handleCreateNote()}
                    >
                      Новая
                    </Button>
                  </div>
                </div>
                <div className="notion-sidebar-views-row">
                  <NotesViewSwitch onSelectView={selectView} viewMode={viewMode} />
                </div>
              </div>

              {/* Templates Popover */}
              {templatesOpen ? (
                <div className="notion-templates-dropdown">
                  <div className="notion-templates-head">
                    <span>⚡ Шаблоны процессов</span>
                    <button
                      className="notion-templates-close"
                      type="button"
                      onClick={() => setTemplatesOpen(false)}
                    >
                      ✕
                    </button>
                  </div>
                  <div className="notion-templates-list">
                    {NOTION_NOTE_TEMPLATES.map((tmpl) => (
                      <button
                        className="notion-template-item"
                        key={tmpl.id}
                        type="button"
                        onClick={() => handleCreateNote(tmpl)}
                      >
                        <span className="notion-template-icon">{tmpl.icon}</span>
                        <div className="notion-template-text">
                          <strong>{tmpl.title}</strong>
                          <small>{tmpl.category}</small>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}

              {/* Search & Filter Bar */}
              <div className="notion-search-row">
                <div className="notion-search-wrap">
                  <AppIcon className="notion-search-icon" name="search" size="xs" />
                  <input
                    className="notion-search-input"
                    placeholder="Поиск по заметкам..."
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                  />
                  {searchQuery ? (
                    <button
                      className="notion-search-clear"
                      type="button"
                      onClick={() => setSearchQuery("")}
                    >
                      ✕
                    </button>
                  ) : null}
                </div>
              </div>

              {/* Horizontal Category Chips Bar */}
              <div className="notion-category-bar" role="tablist">
                {NOTION_NOTE_CATEGORIES.map((cat) => {
                  const count =
                    cat.id === "all"
                      ? visibleNotes.length
                      : visibleNotes.filter((n) => n.priority === cat.id).length;
                  return (
                    <button
                      className={`notion-cat-chip ${activeCategory === cat.id ? "is-active" : ""}`}
                      key={cat.id}
                      type="button"
                      onClick={() => setActiveCategory(cat.id)}
                    >
                      <span>{cat.emoji ? `${cat.emoji} ` : ""}{cat.label}</span>
                      <span className="notion-cat-count">[{count}]</span>
                    </button>
                  );
                })}
              </div>

              {/* Notes Cards List */}
              <div className="notion-notes-list">
                {filteredNotes.length === 0 ? (
                  <div className="notion-sidebar-empty">
                    <AppIcon name="fileText" size="lg" />
                    <p>Заметок не найдено</p>
                    <Button size="sm" variant="secondary" onClick={() => handleCreateNote()}>
                      Создать первую
                    </Button>
                  </div>
                ) : (
                  <>
                    {pinnedNotes.length > 0 ? (
                      <div className="notion-list-section">
                        <span className="notion-section-label">📌 Закреплённые</span>
                        {pinnedNotes.map((note) => (
                          <article
                            className={`notion-item-card ${
                              resolvedActiveNoteId === note.id ? "is-active" : ""
                            }`}
                            key={note.id}
                            onClick={() => setSelectedNoteId(note.id)}
                          >
                            <div className="notion-item-top">
                              <span className="notion-item-emoji">{getNoteIcon(note)}</span>
                              <h4 className="notion-item-title">{note.title || "Без названия"}</h4>
                            </div>
                            <p className="notion-item-snippet">
                              {stripMarkdownForSnippet(note.note || note.description) || "Пустая страница..."}
                            </p>
                            <div className="notion-item-footer">
                              <span className="notion-item-tag">{note.priority || "Процессы"}</span>
                              <span className="notion-item-date">
                                {formatNoteDate(note.updatedAt || note.createdAt)}
                              </span>
                            </div>
                          </article>
                        ))}
                      </div>
                    ) : null}

                    <div className="notion-list-section">
                      {pinnedNotes.length > 0 ? (
                        <span className="notion-section-label">📄 Все заметки</span>
                      ) : null}
                      {unpinnedNotes.map((note) => (
                        <article
                          className={`notion-item-card ${
                            resolvedActiveNoteId === note.id ? "is-active" : ""
                          }`}
                          key={note.id}
                          onClick={() => setSelectedNoteId(note.id)}
                        >
                          <div className="notion-item-top">
                            <span className="notion-item-emoji">{getNoteIcon(note)}</span>
                            <h4 className="notion-item-title">{note.title || "Без названия"}</h4>
                          </div>
                          <p className="notion-item-snippet">
                            {stripMarkdownForSnippet(note.note || note.description) || "Пустая страница..."}
                          </p>
                          <div className="notion-item-footer">
                            <span className="notion-item-tag">{note.priority || "Процессы"}</span>
                            <span className="notion-item-date">
                              {formatNoteDate(note.updatedAt || note.createdAt)}
                            </span>
                          </div>
                        </article>
                      ))}
                    </div>
                  </>
                )}
              </div>
            </aside>
          )}

          {/* CANVAS (Panel 3) */}
          {(!isMobile || showMobileDoc) && (
            <main className="notion-canvas">
              {activeNote ? (
                <NotionDocEditor
                  isFocusMode={isFocusMode}
                  isMobile={isMobile}
                  key={activeNote.id}
                  note={activeNote}
                  onBackToList={() => setSelectedNoteId(null)}
                  onDeleteNote={onDeleteNote}
                  onDuplicateNote={handleDuplicateNote}
                  onToggleFocusMode={() => setIsFocusMode((prev) => !prev)}
                  onUpdateNote={handleUpdateNote}
                />
              ) : (
                <div className="notion-no-doc-selected">
                  <span className="notion-empty-icon">📝</span>
                  <h3>Выберите заметку или создайте новую</h3>
                  <p>
                    Записывайте контент-планы, рабочие процессы студии, регламенты и идеи в удобном стиле Notion.
                  </p>
                  <Button leftIcon="plus" variant="primary" onClick={() => handleCreateNote()}>
                    Создать заметку
                  </Button>
                </div>
              )}
            </main>
          )}
        </div>
      ) : selectedNoteId && activeNote ? (
        <div className="notion-visual-editor">
          <NotionDocEditor
            isFocusMode={false}
            isMobile
            key={activeNote.id}
            note={activeNote}
            onBackToList={() => setSelectedNoteId(null)}
            onDeleteNote={onDeleteNote}
            onDuplicateNote={handleDuplicateNote}
            onToggleFocusMode={() => {}}
            onUpdateNote={handleUpdateNote}
          />
        </div>
      ) : (
        <div className="notion-visual-workspace">
          <header className="notion-visual-header">
            <div className="notion-sidebar-title-group">
              <h2 className="notion-sidebar-title">Заметки</h2>
              <Badge size="sm" variant="neutral">
                {viewMode === "trash" ? trashNotes.length : visibleNotes.length}
              </Badge>
            </div>
            <NotesViewSwitch onSelectView={selectView} viewMode={viewMode} />
            {viewMode !== "trash" ? (
              <Button
                leftIcon="plus"
                size="sm"
                variant="primary"
                onClick={() => handleCreateNote()}
              >
                Новая
              </Button>
            ) : null}
          </header>

          {viewMode !== "trash" ? (
            <div className="notion-visual-filters">
              <div className="notion-search-wrap">
                <AppIcon className="notion-search-icon" name="search" size="xs" />
                <input
                  className="notion-search-input"
                  placeholder="Поиск заметок"
                  type="search"
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                />
              </div>
              <div className="notion-category-bar">
                {NOTION_NOTE_CATEGORIES.map((cat) => (
                  <button
                    className={`notion-cat-chip ${activeCategory === cat.id ? "is-active" : ""}`}
                    key={cat.id}
                    type="button"
                    onClick={() => setActiveCategory(cat.id)}
                  >
                    <span>{cat.emoji || ""} {cat.label}</span>
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          {viewMode === "trash" ? (
            <div className="notion-trash-list">
              {trashStatus === "loading" ? <p>Загрузка корзины…</p> : null}
              {trashStatus === "error" ? <p className="notion-trash-error">Не удалось загрузить корзину</p> : null}
              {!trashStatus && !trashNotes.length ? (
                <div className="notion-trash-empty">
                  <AppIcon name="trash" size="lg" />
                  <strong>Корзина пуста</strong>
                  <span>Удалённые заметки можно восстановить отсюда</span>
                </div>
              ) : null}
              {trashNotes.map((note) => (
                <article className="notion-trash-card" key={note.id}>
                  <div>
                    <span>{getNoteIcon(note)}</span>
                    <div>
                      <strong>{note.title || "Без названия"}</strong>
                      <small>Удалено {formatNoteDate(note.payload?.deletedAt)}</small>
                    </div>
                  </div>
                  <div>
                    <Button leftIcon="rotateCcw" size="sm" variant="secondary" onClick={() => handleRestoreNote(note)}>
                      Восстановить
                    </Button>
                    <IconButton
                      aria-label="Удалить навсегда"
                      icon="trash"
                      size="sm"
                      title="Удалить навсегда"
                      variant="ghost"
                      onClick={() => handlePermanentDelete(note)}
                    />
                  </div>
                </article>
              ))}
            </div>
          ) : viewMode === "board" ? (
            <DndContext sensors={boardSensors} onDragEnd={handleBoardDragEnd}>
              <div className="notion-board">
                {NOTE_BOARD_COLUMNS.map((column) => (
                  <NoteBoardColumn
                    column={column}
                    key={column.id}
                    notes={filteredNotes.filter(
                      (note) => (note.payload?.noteStatus || "inbox") === column.id,
                    )}
                    onOpen={setSelectedNoteId}
                  />
                ))}
              </div>
            </DndContext>
          ) : (
            <div className="notion-gallery">
              {filteredNotes.map((note) => (
                <NoteVisualCard
                  draggable={false}
                  key={note.id}
                  note={note}
                  onOpen={setSelectedNoteId}
                  showCover
                />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default memo(NotionNotesWorkspace);
