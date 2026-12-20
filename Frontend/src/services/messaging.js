import api from "./api";

export const isUuid = value => /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value ?? "");
export const threadPath = id => `/conversations/${id}/`;
export const bidThreadPath = id => `/bids/${id}/conversation/`;
export const messagePath = id => `${threadPath(id)}messages/`;
export const canPoll = () => !document.hidden && navigator.onLine;

// Reuse pagination parameters with a known local API path, independent of the host in DRF's links.
export const pageParams = link => Object.fromEntries(new URL(link, window.location.origin).searchParams);

export async function loadStartContext(bidId, contractId, user, signal) {
  const { data: bid } = await api.get(`/bids/${bidId}/`, { signal });
  let contract;
  if (bid.status === "ACCEPTED") {
    if (isUuid(contractId)) {
      const { data } = await api.get(`/contracts/${contractId}/`, { signal });
      if (data.accepted_bid === bidId) contract = data;
    } else {
      let params;
      do {
        const { data } = await api.get("/contracts/", { params, signal });
        contract = (data.results ?? data).find(item => item.accepted_bid === bidId);
        params = !contract && data.next ? pageParams(data.next) : null;
      } while (params);
    }
  }
  const client = user.role === "CLIENT";
  const name = client ? bid.freelancer : contract?.client;
  return {
    bid_id: bidId,
    contract_id: contract?.id,
    job_title: bid.job_title,
    counterpart: { display_name: name || "Project participant" },
    can_send: (client && bid.status === "PENDING" && bid.job_status === "OPEN")
      || (bid.status === "ACCEPTED" && contract?.status === "ACTIVE" && contract.job_status === "IN_PROGRESS"),
  };
}
