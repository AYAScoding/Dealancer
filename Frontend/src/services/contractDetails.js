import api from "./api";

const rows = data => Array.isArray(data) ? data : data.results;

export async function projectDetails(contract, signal) {
  const root = `/contracts/${contract.id}/`;
  const [plan, requests, cases] = await Promise.all(["milestones/", "cancellations/", "disputes/"]
    .map(async path => (await api.get(root + path, {signal})).data));
  return { milestones: rows(plan), total: plan.count ?? rows(plan).length, next: plan.next, partial: Boolean(plan.next),
    cancellations: Array.isArray(requests) ? {results:requests,next:null,count:requests.length} : requests,
    disputes: Array.isArray(cases) ? {results:cases,count:cases.length,next:null} : cases,
    pending: rows(requests).find(r => r.status === "PENDING"), dispute: rows(cases).find(d => d.status !== "RESOLVED") };
}
