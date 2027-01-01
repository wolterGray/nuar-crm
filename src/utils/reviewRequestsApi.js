import {
  clearFunctionStatusCache,
  withFunctionStatusCache,
} from "./functionStatusCache.js";
import {smsReminders} from "../api/functions.js";

const REVIEW_REQUESTS_STATUS_CACHE_KEY = "visit-review-requests:status";

const invokeVisitReviewRequests = (body) => smsReminders(body);

export const fetchReviewRequestStatus = () =>
  withFunctionStatusCache(REVIEW_REQUESTS_STATUS_CACHE_KEY, () => smsReminders({action: "review-requests-status"}));

export const processReviewRequests = async ({requests = []} = {}) => {
  clearFunctionStatusCache(REVIEW_REQUESTS_STATUS_CACHE_KEY);
  return invokeVisitReviewRequests({
    action: "review-requests",
    reminders: requests.map((item) => ({
      key: item.key,
      message: item.message,
      phone: item.phone,
    })),
  });
};

export const sendReviewRequestTest = ({message, phone}) =>
  invokeVisitReviewRequests({
    action: "review-requests-test",
    message,
    phone,
  });
