import {
  clearFunctionStatusCache,
  withFunctionStatusCache,
} from "./functionStatusCache.js";
import {smsReminders} from "../api/functions.js";

const INACTIVE_FOLLOW_UP_STATUS_CACHE_KEY = "inactive-client-follow-up:status";

const invokeInactiveFollowUp = (body) => smsReminders(body);

export const fetchInactiveFollowUpStatus = () =>
  withFunctionStatusCache(INACTIVE_FOLLOW_UP_STATUS_CACHE_KEY, () => smsReminders({action: "inactive-follow-up-status"}));

export const processInactiveFollowUp = async ({followUps = []} = {}) => {
  clearFunctionStatusCache(INACTIVE_FOLLOW_UP_STATUS_CACHE_KEY);
  return invokeInactiveFollowUp({
    action: "inactive-follow-up",
    reminders: followUps.map((item) => ({
      key: item.key,
      message: item.message,
      phone: item.phone,
    })),
  });
};

export const sendInactiveFollowUpTest = ({message, phone}) =>
  invokeInactiveFollowUp({
    action: "inactive-follow-up-test",
    message,
    phone,
  });
