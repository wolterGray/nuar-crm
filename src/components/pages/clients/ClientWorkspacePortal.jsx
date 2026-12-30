import {createPortal} from "react-dom";

/** Mobile profile covers the bottom navigation rather than being trapped
 * inside the scrolling client-list stacking context. Desktop is unchanged. */
export default function ClientWorkspacePortal({isMobile, children}) {
  const root = isMobile && typeof document !== "undefined" ? document.querySelector(".crm-shell") : null;
  return root ? createPortal(children, root) : children;
}
