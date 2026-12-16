import { useRef, useState } from "react";
import { ChevronRight, ClipboardList, Handshake } from "lucide-react";
import { Link } from "react-router-dom";
import { Alert, StatusBadge } from "./ui";
import api from "../services/api";
import { apiError } from "../services/collections";

const date = value => new Date(value).toLocaleString();

export default function CancellationSupport({data,user,target,refresh}) {
  const {contract, pending, dispute} = data;
  const [history,setHistory] = useState(data.cancellations);
  const [creating,setCreating] = useState(false);
  const [confirming,confirm] = useState(false);
  const [reason,setReason] = useState("");
  const [comment,setComment] = useState("");
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const lock=useRef(false);
  const base="/contracts/"+contract.id+"/cancellations/";
  const support="/contracts/"+contract.id+"?tab=support&section=cancellation";
  const name=id=>id===contract.client_id?contract.client:id===contract.freelancer_id?contract.freelancer:"Participant unavailable";
  const relevant=!target || pending?.id===target;
  const participant=[contract.client_id,contract.freelancer_id].includes(user.id);
  const incomplete=!contract.client_id || !contract.freelancer_id || !contract.job_status ||
    (pending && (!pending.id || ![contract.client_id,contract.freelancer_id].includes(pending.requester_id)));
  const active=participant && !incomplete && contract.status==="ACTIVE" && contract.job_status==="IN_PROGRESS" && !dispute && relevant;
  const outgoing=pending?.requester_id===user.id;
  const canRespond=active && pending && !outgoing && [contract.client_id,contract.freelancer_id].includes(pending.requester_id);

  let context = "Either participant can ask to end an active contract by mutual agreement.";
  if (dispute) context = "Cancellation actions are paused during the dispute.";
  if (contract.status==="COMPLETED") context = "This contract is complete. Cancellation history remains available.";
  if (contract.status==="CANCELLED") {
    context = "This contract is cancelled. Its history remains available.";
    if (history.results.some(r=>r.status==="APPROVED")) context = "Both participants agreed to cancel this contract.";
    if (data.disputes.results.some(d=>d.resolution==="CANCEL")) context = "An independent moderator cancelled this contract.";
  }

  async function mutate(action) {
    if(lock.current || !active) return;
    lock.current=true;setBusy(true);setError("");
    try {
      if(action==="create") await api.post(base,{reason:reason.trim()});
      else if(action==="withdraw") await api.post(base+pending.id+"/withdraw/");
      else await api.post(base+pending.id+"/respond/",{decision:action,comment:comment.trim()});
      refresh(({create:"Cancellation requested.",withdraw:"Request withdrawn.",APPROVE:"Cancellation approved.",DECLINE:"Request declined."})[action]);
    } catch(e) {
      if(e.response?.status===400) setError(apiError(e));
      else refresh(e.response?.status===409?"This request changed. Review the refreshed state before deciding again.":
        "The action could not be confirmed. Check the refreshed history before taking another action.");
    } finally {lock.current=false;setBusy(false);}
  }
  async function more() {
    setBusy(true);setError("");
    try {
      const {data:page}=await api.get(history.next);
      if(page.count!==history.count) return refresh("Cancellation history changed. Review the updated requests.");
      setHistory({...page,results:[...history.results,...page.results]});
    } catch(e) {setError(apiError(e));}
    finally {setBusy(false);}
  }
  return <div className="support cancellation-support">
    <section className="cw-panel"><header><Handshake/><div><h2>{pending?"Cancellation request":"Mutual cancellation"}</h2>
      <p>{pending?(outgoing?"Awaiting the other participant’s response. Work and deadlines continue.":"Awaiting your decision"):
        context}</p></div></header>
      {incomplete && <Alert>Cancellation details are incomplete. <button onClick={()=>refresh("")}>Reload workspace</button></Alert>}
      {!relevant && <p>The linked request is no longer pending. <Link to={support}>View current contract support</Link></p>}
      {pending && <><StatusBadge status={pending.status}/><p>Requested by {name(pending.requester_id)} · {date(pending.created_at)}</p>
        <strong>Reason for cancellation</strong><p className="cw-copy">{pending.reason}</p></>}
      {active && !pending && !creating && <button className="button button-secondary" onClick={()=>setCreating(true)}>Request cancellation</button>}
      {active && !pending && creating && <form onSubmit={e=>{e.preventDefault();if(reason.trim())mutate("create");}}>
        <label className="field">Reason for cancellation<textarea required maxLength={5000} value={reason} onChange={e=>setReason(e.target.value)}/></label>
        <small>{reason.length} / 5,000</small><p className="cw-context">The contract remains active until the other participant approves. Deliveries, reviews and deadlines continue.</p>
        <footer><button disabled={busy} type="button" onClick={()=>{setCreating(false);setReason("");setError("");}}>Cancel</button>
        <button className="button button-primary" disabled={busy||!reason.trim()}>Send cancellation request</button></footer></form>}
      {active && pending && outgoing && <button className="button button-secondary" disabled={busy} onClick={()=>mutate("withdraw")}>Withdraw request</button>}
      {canRespond && <><label className="field">Response comment (optional)<textarea maxLength={5000} value={comment} disabled={busy} onChange={e=>setComment(e.target.value)}/></label>
        <p className="cw-context">Approval cancels the contract and job and closes unfinished milestones. Approved work, submissions and reviews stay available. Cancellation has no payment, refund or settlement effect.</p>
        {confirming ? <footer><button disabled={busy} onClick={()=>confirm(false)}>Go back</button><button className="button support-danger" disabled={busy} onClick={()=>mutate("APPROVE")}>Confirm cancellation</button></footer> :
          <footer><button className="button button-secondary" disabled={busy} onClick={()=>mutate("DECLINE")}>Decline request</button><button className="button button-secondary" disabled={busy} onClick={()=>confirm(true)}>Approve cancellation</button></footer>}</>}
    </section>
    {error && <Alert>{error}</Alert>}
    <section className="cw-panel"><header><ClipboardList/><h2>Cancellation history</h2></header>
      {!history.results.length && <p>No cancellation requests yet.</p>}
      {history.results.map(r=><details key={r.id} open={target===r.id || undefined}><summary><ChevronRight/><strong>{name(r.requester_id)}</strong> · {date(r.created_at)} <span className={"cancel-status "+r.status.toLowerCase()}><StatusBadge status={r.status}/></span></summary>
        <p className="cw-copy">{r.reason}</p>{r.resolved_at && <small>{r.status.toLowerCase()} · {date(r.resolved_at)}{r.responder_id && " · "+name(r.responder_id)}</small>}
        {r.response_comment && <p className="cw-copy">{r.response_comment}</p>}</details>)}
      {history.next && <button className="cd-open" disabled={busy} onClick={more}>Load older requests</button>}
    </section>
  </div>;
}
