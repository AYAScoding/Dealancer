import { useState, useEffect } from "react";
import { Link } from "react-router-dom";
import { ArrowUpRight } from "lucide-react";
import { Alert, Drawer, LoadingState, StatusBadge } from "./ui";
import api from "../services/api";
import { apiError, money } from "../services/collections";
import { projectDetails } from "../services/contractDetails";

export default function ContractSummary({ contract, details, close, participant = contract.freelancer }) {
  const [detail, setDetail] = useState(details);
  const [error, setError] = useState("");
  const [attempt, retry] = useState(0);
  useEffect(() => {
    // Recheck execution state when opening a previously previewed project.
    const controller = new AbortController();
    projectDetails(contract, controller.signal).then(result => { if (!controller.signal.aborted) setDetail(result); })
      .catch(e => { if (!controller.signal.aborted) setError(apiError(e)); });
    return () => controller.abort();
  }, [contract, details, attempt]);
  const [paging, setPaging] = useState(false);
  async function moreMilestones() {
    setPaging(true);
    try {
      const {data} = await api.get(detail.next);
      setDetail({...detail, milestones: [...detail.milestones, ...data.results], next: data.next, partial: Boolean(data.next)});
    } catch (e) { setError(apiError(e)); }
    finally { setPaging(false); }
  }
  return <Drawer open title={contract.job_title} onClose={close}>
    <p>{participant}</p><StatusBadge status={contract.status} />
    {error ? <Alert>{error} <button onClick={() => {setError(""); retry(attempt + 1);}}>Retry</button></Alert> :
      !detail ? <LoadingState /> : <>
        {detail.dispute && <p>Dispute {detail.dispute.status.toLowerCase().replaceAll("_", " ")}. Contract actions are frozen. {detail.dispute.description}</p>}
        {detail.pending && <p>Pending cancellation request: {detail.pending.reason}</p>}
        <h3>Agreed terms</h3><p>{contract.bid_cover_letter}</p>
        <p>Proposal amount: {money(contract.amount)} · Estimated duration: {contract.estimated_days} days</p>
        <h3>Milestones</h3>{detail.milestones.map(m => <div className="cd-detail" key={m.id}><div><strong>{m.title}</strong><small>{m.deadline ? new Date(m.deadline).toLocaleString() : "Deadline unknown"}</small></div><StatusBadge status={m.status} /></div>)}
        {detail.partial && <p>Showing {detail.milestones.length} of {detail.total}. <button disabled={paging} onClick={moreMilestones}>Load more milestones</button></p>}
        <p className="cd-note">Read-only contract summary. Delivery reviews, cancellation responses and dispute evidence are currently available through the API.</p>
      </>}
    <Link className="button button-secondary" to={`/jobs/${contract.job}`}>View job <ArrowUpRight size={16}/></Link>
  </Drawer>;
}
