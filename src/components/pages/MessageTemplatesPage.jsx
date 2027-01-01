import {useState} from "react";
import QuickClientMessage from "../QuickClientMessage.jsx";
import ManualTemplateLibrary from "../ManualTemplateLibrary.jsx";

export default function MessageTemplatesPage(props) {
  const [composer,setComposer]=useState(Boolean(props.preferredClientId));
  const [clientId,setClientId]=useState(props.preferredClientId||"");
  return composer ? <QuickClientMessage clients={props.clients} calendarEntries={props.calendarEntries}
    settings={props.appSettings} services={props.services} preferredClientId={clientId}
    setMessageTemplates={props.setMessageTemplates} onAdvanced={id=>{setClientId(id);setComposer(false);}}/> :
    <ManualTemplateLibrary setMessageTemplates={props.setMessageTemplates} settings={props.appSettings}
      preferredClientId={clientId} onEditAutomation={props.onEdit} onCompose={id=>{setClientId(id||"");setComposer(true);}}/>;
}
