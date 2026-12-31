import {lazy, Suspense, useCallback, useEffect, useRef, useState} from "react";
import PaymentsPage from "./PaymentsPage.jsx";
import JournalClientProfileSurface from "./clients/JournalClientProfileSurface.jsx";
import IconButton from "../ui/IconButton.jsx";
import {useBreakpoint} from "../../hooks/useBreakpoint.js";

const ClientsPage = lazy(() => import("./ClientsPage.jsx"));

function ProfileLoading({onClose}) {
  return <JournalClientProfileSurface>
    <div className="journal-client-profile-loading">
      <IconButton label="Вернуться к визитам" icon="chevronLeft" variant="ghost" onClick={()=>onClose()}/>
      <p role="status">Загружаем профиль клиента…</p>
    </div>
  </JournalClientProfileSurface>;
}

/** Maintain the mounted journal when opening a profile from a mobile visit.
 * Its local search, filters, pagination, expanded rows and scroll survive. */
export default function PaymentsClientProfileRoute({onOpenClient, profileProps, ...paymentsProps}) {
  const {isMobile} = useBreakpoint();
  const [profileClientId, setProfileClientId] = useState(null);
  const sourceButtonRef = useRef(null);
  const restoreFocusRef = useRef(null);

  const closeProfile = useCallback((restoreFocus = true) => {
    setProfileClientId(null);
    if (restoreFocus && sourceButtonRef.current) {
      const button = sourceButtonRef.current;
      restoreFocusRef.current = window.requestAnimationFrame(() => {
        restoreFocusRef.current = null;
        if (button.isConnected) button.focus({preventScroll: true});
      });
    }
    sourceButtonRef.current = null;
  }, []);

  useEffect(() => () => {
    if (restoreFocusRef.current !== null) window.cancelAnimationFrame(restoreFocusRef.current);
  }, []);

  // If the viewport becomes desktop (rotation or resize), use the existing
  // desktop journal layout instead of retaining a mobile overlay.
  useEffect(() => {
    if (isMobile || profileClientId === null) return undefined;
    const timer = window.setTimeout(()=>closeProfile(false), 0);
    return () => window.clearTimeout(timer);
  }, [isMobile, profileClientId, closeProfile]);

  const openProfile = useCallback((client, sourceButton) => {
    if (!isMobile) {
      onOpenClient?.(client);
      return;
    }
    if (restoreFocusRef.current !== null) {
      window.cancelAnimationFrame(restoreFocusRef.current);
      restoreFocusRef.current = null;
    }
    sourceButtonRef.current = sourceButton;
    setProfileClientId(client.id);
  }, [isMobile, onOpenClient]);

  const profileOpen = isMobile && profileClientId !== null && Boolean(onOpenClient);
  return <>
    <PaymentsPage
      {...paymentsProps}
      profileOpen={profileOpen}
      onOpenClient={onOpenClient ? openProfile : undefined}/>
    {profileOpen && <Suspense fallback={<ProfileLoading onClose={closeProfile}/>}>
      <ClientsPage
        {...profileProps}
        profileOnlyClientId={profileClientId}
        onCloseProfile={closeProfile}/>
    </Suspense>}
  </>;
}
