import PageHeader from "../PageHeader.jsx";
import AppIcon from "../ui/AppIcon.jsx";
import {getMoreNavigationItems} from "../../utils/permissions.js";
import {pendingRequestCount} from "../../utils/waitlistLiveSync.js";
import "../MoreNavigation.css";

export default function MorePage({user,waitlistEntries=[],onNavigate}) {
  const items=getMoreNavigationItems(user);
  const pending=pendingRequestCount(waitlistEntries);
  const countForPage=page=>page==="requests"||page==="operations"?pending:0;
  return <section className="nuar-more-page">
    <PageHeader title="Ещё"/>
    <nav className="nuar-more-page-list" aria-label="Все дополнительные разделы">
      {items.map(item=>{
        const count=countForPage(item.page);
        return <button className="nuar-more-page-row" key={item.page} type="button"
          aria-label={count?`${item.label}: ${count}`:item.label}
          onClick={()=>onNavigate(item.page)}>
          <AppIcon name={item.icon} size={20}/><span className="nuar-more-page-label">{item.label}</span>
          {count?<span className="nuar-more-page-badge" aria-hidden="true">{count>99?"99+":count}</span>:null}
        </button>;
      })}
    </nav>
  </section>;
}
