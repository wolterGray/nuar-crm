import {createClient, fetchClients} from "../../api/clients.js";
import {createCalendarEntry, fetchVisitState, updateCalendarEntry} from "../../api/visits.js";
import {applyBooksySyncDecision,hasAppliedBooksyMessage} from "./applyDecision.js";

const readSnapshot = async () => {
  const [roster,schedule] = await Promise.all([fetchClients(),fetchVisitState()]);
  if (!Array.isArray(roster?.data) || !Array.isArray(schedule?.data?.calendarEntries)) {
    throw new Error("Сервер не вернул полный список клиентов и записей.");
  }
  return {clientProfiles:roster.data,calendarEntries:schedule.data.calendarEntries};
};

const assertSaved = (response,label) => {
  if (!response?.success || !response.data?.id) throw new Error(label);
  return response.data;
};

// IDs are tied to the Gmail message, not a random client-side click.
// The existing server mutation receipts make retries on the owner's other
// device safe too; all calendar writes still use ordinary conflict/payroll guards.
export async function persistBooksyDecision(event, options, dependencies = {
  readSnapshot, createClient, createCalendarEntry, updateCalendarEntry,
}) {
  const assertCurrent = () => {if (options.isCurrent && !options.isCurrent()) throw new Error("Сеанс изменился. Обновите импорт.");};
  assertCurrent();
  if (options.action === "ignore") return {status:"ignored"};
  const snapshot = await dependencies.readSnapshot();
  assertCurrent();
  const decision = applyBooksySyncDecision(event,{...options,...snapshot});
  if (!decision.applied) throw new Error(decision.log.details?.message ?? "Решение не применено.");
  if (decision.operation === "link" || decision.operation === "replay") {
    return {status:decision.operation,entry:decision.entry};
  }
  let entry = decision.entry;
  if (decision.clientDraft) {
    assertCurrent();
    const savedClient = assertSaved(await dependencies.createClient(decision.clientDraft,{
      idempotencyKey:`booksy-client:${event.gmail_message_id}`,
    }),"Сервер не подтвердил создание клиента.");
    assertCurrent();
    entry = {...entry,clientId:savedClient.id,client:savedClient.name};
    options.onClientSaved?.(savedClient);
  }
  assertCurrent();
  const idempotencyKey = `booksy-calendar:${event.gmail_message_id}`;
  if (decision.operation==="create") {
    assertSaved(await dependencies.createCalendarEntry(entry,{idempotencyKey}),"Сервер не подтвердил запись.");
  } else {
    assertSaved(await dependencies.updateCalendarEntry(entry.id,entry,{idempotencyKey}),"Сервер не подтвердил изменение.");
  }
  // Response to an idempotent retry may be historical. Read the actual
  // calendar again instead of overwriting newer edits in the browser.
  assertCurrent();
  const actual = await dependencies.readSnapshot();
  assertCurrent();
  const saved = actual.calendarEntries.find(item=>hasAppliedBooksyMessage(item,event.gmail_message_id));
  if (!saved) throw new Error("Сервер принял запрос, но запись больше не найдена. Проверьте её перед повтором.");
  return {status:"saved",entry:saved};
}
