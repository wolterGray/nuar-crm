import {beforeEach, expect, it, vi} from "vitest";
const {request} = vi.hoisted(() => ({request: vi.fn(async () => ({success:true}))}));
vi.mock("../api/functions.js", () => ({smsReminders:request}));
import {processSmsReminders} from "./smsRemindersApi.js";
import {fetchReviewRequestStatus,processReviewRequests} from "./reviewRequestsApi.js";
import {fetchInactiveFollowUpStatus,processInactiveFollowUp} from "./inactiveFollowUpApi.js";
import {clearFunctionStatusCache} from "./functionStatusCache.js";
beforeEach(() => { request.mockClear(); clearFunctionStatusCache(); });
it("preserves stable business keys for all three scenarios", async () => {
  const reminder={key:"1:24h:2027-01-02:13:00",phone:"000000000",message:"synthetic"};
  await processSmsReminders({reminders:[reminder]});
  expect(request).toHaveBeenLastCalledWith({action:"process",reminders:[reminder]});
  await processReviewRequests({requests:[reminder]});
  expect(request).toHaveBeenLastCalledWith({action:"review-requests",reminders:[reminder]});
  await processInactiveFollowUp({followUps:[reminder]});
  expect(request).toHaveBeenLastCalledWith({action:"inactive-follow-up",reminders:[reminder]});
});
it("status calls query the scenario-specific server queue, not bulk SMS", async () => {
  await fetchReviewRequestStatus();
  expect(request).toHaveBeenLastCalledWith({action:"review-requests-status"});
  await fetchInactiveFollowUpStatus();
  expect(request).toHaveBeenLastCalledWith({action:"inactive-follow-up-status"});
});
