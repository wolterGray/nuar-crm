import {useBreakpoint} from "../hooks/useBreakpoint.js";
import {MobileAppHeader} from "./MobileAppHeader.jsx";

export function MobileLayout({children, page}) {
  const {isMobile} = useBreakpoint();
  const useHeader = isMobile && page !== "default";
  return (
    <div className={`mobile-layout${useHeader ? " has-mobile-app-header" : ""}`} data-mobile-page={page}>
      <MobileAppHeader enabled={useHeader} page={page}>{children}</MobileAppHeader>
    </div>
  );
}

export function MobilePageContainer({children, page}) {
  return (
    <div className="mobile-page-container" data-mobile-page={page}>
      {children}
    </div>
  );
}
