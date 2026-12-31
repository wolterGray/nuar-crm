import {useCallback, useEffect, useState} from "react";
import {getScheduleStartupKey, getScheduleStartupStatus, updateScheduleStartup} from "../utils/scheduleStartup.js";

/** Only initial authoritative loads gate the schedule; later background refreshes
 * keep the already rendered schedule visible. The key isolates account/role changes. */
export function useScheduleStartup(user, activePage) {
  const key = getScheduleStartupKey(user);
  const [state, setState] = useState({key: null, resources: {}, timedOut: false});

  if (state.key !== key) {
    setState({key, resources: {}, timedOut: false});
  }

  useEffect(() => {
    if (!key) return undefined;
    const timeout = window.setTimeout(() => {
      setState(current => current.key === key ? {...current, timedOut: true} : current);
    }, 25000);
    return () => window.clearTimeout(timeout);
  }, [key]);

  const reportScheduleResource = useCallback((resource, ok) => {
    if (key) setState(current => updateScheduleStartup(current, key, resource, ok));
  }, [key]);

  return {
    scheduleStartupStatus: getScheduleStartupStatus(state, user, activePage),
    reportScheduleResource,
  };
}
