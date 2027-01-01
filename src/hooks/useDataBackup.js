import {useCallback} from "react";
import {createBackupSnapshot} from "../utils/backupRestore.js";
import {getTodayInput} from "../utils/dateHelpers.js";

// This is an export of the currently loaded browser collections, not a database dump.
export function useDataBackup({collections, pushNotification}) {
  const exportDataBackup = useCallback(() => {
    const snapshot = createBackupSnapshot(collections);
    const link = document.createElement("a");
    link.href = URL.createObjectURL(
      new Blob([JSON.stringify(snapshot, null, 2)], {type: "application/json"}),
    );
    link.download = `nuarr-crm-data-export-${getTodayInput()}.json`;
    link.click();
    URL.revokeObjectURL(link.href);
    pushNotification({
      title: "Данные экспортированы",
      message: "Текущие загруженные данные сохранены в JSON. Это не резервная копия сервера.",
    });
  }, [collections, pushNotification]);

  return {exportDataBackup};
}
