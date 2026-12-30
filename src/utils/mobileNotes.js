export function groupMobileNotes(notes) {
  const timestamp = (note) => {
    const value = Date.parse(note.updatedAt || note.createdAt || "");
    return Number.isFinite(value) ? value : 0;
  };
  const sorted = [...notes].sort((a, b) => timestamp(b) - timestamp(a));
  return {
    pinned: sorted.filter((note) => Boolean(note.payload?.isPinned)),
    recent: sorted.filter((note) => !note.payload?.isPinned),
  };
}

export function noteCountLabel(count) {
  const form = new Intl.PluralRules("ru").select(count);
  const noun = form === "one" ? "заметка" : form === "few" ? "заметки" : "заметок";
  return `${count} ${noun}`;
}
