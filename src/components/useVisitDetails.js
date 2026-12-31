import {createContext, useContext} from "react";

export const VisitDetailsContext = createContext(null);
export const useVisitDetails = () => useContext(VisitDetailsContext);
