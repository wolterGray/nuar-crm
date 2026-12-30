import {createContext, useContext} from "react";
import {useBreakpoint} from "../hooks/useBreakpoint.js";

const PageNotificationsContext = createContext(() => {});

export function PageNotificationsProvider({children, onSlotChange}) {
  return (
    <PageNotificationsContext.Provider value={onSlotChange}>
      {children}
    </PageNotificationsContext.Provider>
  );
}

export function PageNotificationsSlot({mobileGlobal = false}) {
  const setSlot = useContext(PageNotificationsContext);

  const {isMobile} = useBreakpoint();
  if (isMobile && !mobileGlobal) return null;
  return <div className="page-notifications-slot nuarr-notifications-slot" ref={setSlot} />;
}
