import {useEffect, useRef} from "react";
import ClientWorkspacePortal from "./ClientWorkspacePortal.jsx";
import "../../../styles/mobile-client-profile.css";

const stopEvent = (event) => event.stopPropagation();

/** A journal profile is an overlay, not a navigation to Clients. It does not
 * leave a closing layer behind or let touch gestures reach pull-to-refresh. */
export default function JournalClientProfileSurface({children}) {
  const panelRef = useRef(null);
  useEffect(() => {
    panelRef.current?.focus({preventScroll: true});
  }, []);

  return <ClientWorkspacePortal isMobile>
    <aside
      aria-label="Профиль клиента"
      aria-modal="true"
      className="client-drawer-panel journal-client-profile-screen is-open"
      role="dialog"
      ref={panelRef}
      tabIndex={-1}
      onClick={stopEvent}
      onTouchStart={stopEvent}
      onTouchMove={stopEvent}
      onTouchEnd={stopEvent}
      onTouchCancel={stopEvent}>
      {children}
    </aside>
  </ClientWorkspacePortal>;
}
