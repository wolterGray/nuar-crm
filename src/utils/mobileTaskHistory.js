export function groupMobileTaskHistory(entries) {
  const groups = new Map();
  entries.forEach(entry => {
    if (!groups.has(entry.date)) groups.set(entry.date, []);
    groups.get(entry.date).push(entry);
  });
  return [...groups.entries()].sort(([a],[b]) => b.localeCompare(a)).map(([date,records]) => ({date,records}));
}
