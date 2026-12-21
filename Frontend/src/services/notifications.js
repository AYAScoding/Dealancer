import { isUuid } from "./messaging";

export const notificationPath = "/notifications/";

export function notificationDestination(target) {
  if (!target) return null;
  if (isUuid(target.contract_id)) {
    const contract = `/contracts/${target.contract_id}`;
    if (isUuid(target.dispute_id)) return `${contract}?tab=support&section=disputes&case=${target.dispute_id}`;
    if (isUuid(target.cancellation_request_id)) {
      return `${contract}?tab=support&section=cancellation&request=${target.cancellation_request_id}`;
    }
    if (isUuid(target.milestone_id)) return `${contract}?milestone=${target.milestone_id}`;
    return contract;
  }
  if (isUuid(target.bid_id)) {
    const proposal = `/proposals/${target.bid_id}`;
    return isUuid(target.negotiation_id) ? `${proposal}?tab=history` : proposal;
  }
  return null;
}
