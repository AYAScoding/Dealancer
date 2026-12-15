import { useEffect, useRef, useState } from "react";
import { ChevronRight, Link2, PackageCheck, Plus, Send, X } from "lucide-react";
import { AttachmentPicker, PrivateDownloads } from "./PrivateAttachments";
import api from "../services/api";
import { apiError } from "../services/collections";
import { Alert } from "./ui";

function safeLink(value) {
  try {
    const url = new URL(value);
    return /^https?:\/\//i.test(value) && !url.username && !url.password &&
      !value.includes("\\") && [...value].every(c => c.charCodeAt(0) >= 32);
  } catch { return false; }
}

function DeliveryForm({previous, busy, submit}) {
  const [description, describe] = useState("");
  const [links, setLinks] = useState([""]);
  const [files, setFiles] = useState([]);
  const [error, setError] = useState("");
  function send(event) {
    event.preventDefault();
    const urls = links.map(v=>v.trim()).filter(Boolean);
    if (!description.trim() || urls.length > 10 || urls.some(u=>u.length > 2048 || !safeLink(u))) {
      setError("Enter a description and up to ten HTTP(S) links without embedded credentials."); return;
    }
    const terms = {description:description.trim(),links:urls};
    if (previous) terms.previous_submission_id = previous.id;
    if (!files.length) return submit(terms);
    const form = new FormData();
    form.append("description", terms.description);
    if (previous) form.append("previous_submission_id",previous.id);
    urls.forEach(url=>form.append("links",url));
    files.forEach(file=>form.append("files",file));
    submit(form);
  }
  return <form className="delivery-form" onSubmit={send}><fieldset disabled={busy}>
    <legend><span className="delivery-title"><PackageCheck/> {previous ? "Resubmit your delivery" : "Submit your delivery"}</span></legend>
    <small>{previous ? "Describe how you addressed the revision feedback." : "Share your completed work with the client."}</small>
    <label>Delivery description<textarea required placeholder="Describe what you completed, how to review it and any important delivery notes…" maxLength={10000} value={description} onChange={e=>describe(e.target.value)}/></label>
    <strong className="delivery-links-label">Delivery links <small>(optional)</small></strong>
    {links.map((value,i)=><div className="delivery-url" key={i}><span className="delivery-url-field"><Link2 size={17}/>
      <input type="url" aria-label={"Delivery links "+(i+1)} placeholder="https://…" value={value}
        onChange={e=>setLinks(links.map((v,j)=>j===i?e.target.value:v))}/></span>
      {(links.length>1 || value) && <button type="button" className="icon-button" aria-label={"Remove link "+(i+1)} onClick={()=>setLinks(links.length===1?[""]:links.filter((_,j)=>j!==i))}><X size={16}/></button>}
      {i===links.length-1 && links.length<10 && <button type="button" className="cd-open" onClick={()=>setLinks([...links,""])}><Plus size={15}/> Add link</button>}</div>)}
    <AttachmentPicker files={files} setFiles={setFiles} busy={busy} setError={setError}/>
    {error && <Alert>{error}</Alert>}
    <button className="button button-primary"><Send size={16}/> {previous ? "Resubmit delivery" : "Submit delivery"}</button>
  </fieldset></form>;
}

function Version({submission:s, root, latest}) {
  const status = s.review ? (s.review.decision==="APPROVE"?"Approved":"Revision requested") : "Awaiting review";
  return <details className="delivery-version" open={latest}><summary><ChevronRight size={17}/>
    <strong>Version {s.version}{latest && " · Latest submission"}</strong><time dateTime={s.created_at}>{new Date(s.created_at).toLocaleString()}</time><small>{status}</small></summary>
    <p className="cw-copy">{s.description}</p>
    {s.attachments.length>0 && <section><h4>Attachments ({s.attachments.length})</h4><PrivateDownloads root={root+s.id+"/attachments/"} attachments={s.attachments}/></section>}
    {s.links.length>0 && <section><h4>Delivery links</h4>{s.links.map((u,i)=><div key={i}>{safeLink(u) ? <a href={u} target="_blank" rel="noopener noreferrer">{u}</a> : <span>Unsupported delivery link</span>}</div>)}</section>}
    {s.review && <section className="delivery-feedback"><strong>{s.review.comment ? "Review feedback" : status}</strong><small>{new Date(s.review.created_at).toLocaleString()}</small>{s.review.comment && <p className="cw-copy">{s.review.comment}</p>}</section>}
    </details>;
}

export default function MilestoneDelivery({contract, milestone, user, frozen, final, refresh}) {
  const root = `/contracts/${contract.id}/milestones/${milestone.id}/submissions/`;
  const [history, setHistory] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [validation, setValidation] = useState("");
  const [decision, decide] = useState("");
  const [comment, explain] = useState("");
  useEffect(()=>{
    const controller = new AbortController();
    api.get(root,{signal:controller.signal}).then(({data})=>{
      if (!controller.signal.aborted) setHistory(data);
    }).catch(e=>{if (!controller.signal.aborted) setError(apiError(e));});
    return ()=>controller.abort();
  },[root]);
  async function more() {
    setBusy(true);
    try {
      const {data} = await api.get(history.next);
      setHistory({...data,results:[...history.results,...data.results]});
    } catch(e){setError(apiError(e));}
    finally{setBusy(false);}
  }
  async function mutate(path, body, success) {
    if(lock.current) return;
    lock.current=true; setBusy(true); setValidation("");
    try {await api.post(path,body);}
    catch(e){
      if (!e.response || e.response.status>=500 || e.response.status===409) {
        refresh(e.response?.status===409 ? "This milestone changed. Review the refreshed state before deciding again." :
          "The outcome was uncertain. Check the refreshed history before taking another action.");
      } else if (e.response.status === 400) {
        setValidation(apiError(e, "Check the delivery fields and selected files."));
      } else {setError(apiError(e));}
      return;
    } finally {lock.current=false;setBusy(false);}
    refresh(success);
  }
  if(error) return <Alert>{error} <button onClick={()=>refresh("")}>Reload delivery</button></Alert>;
  if(!history) return <p role="status">Loading delivery history…</p>;
  const latest = history.results[0];
  const active = contract.status==="ACTIVE" && !frozen;
  const assigned = user.id===contract.freelancer_id;
  const client = user.id===contract.client_id;
  const revised = milestone.status==="REVISION_REQUESTED" && latest?.review?.decision==="REQUEST_REVISION";
  const canSubmit = active && assigned && ((milestone.status==="OPEN" && !latest) || revised);
  const canReview = active && client && milestone.status==="SUBMITTED" && latest?.id && latest.review===null;
  return <section className="delivery">
    {revised && <p className="cw-context cw-copy"><strong>Revision requested</strong><br/>{latest.review.comment}</p>}
    {milestone.status==="SUBMITTED" && <p className="cw-context">{client ? "Awaiting your review" : "Awaiting client review"}</p>}
    {latest && <><h3>Submission history</h3>{history.results.map(s=><Version key={s.id} submission={s} root={root} latest={s.id===latest.id}/>)}
      {history.next && <button className="cd-open" disabled={busy} onClick={more}>Older submissions</button>}</>}
    {validation && <Alert>{validation}</Alert>}
    {canSubmit && <DeliveryForm previous={latest} busy={busy} submit={body=>mutate(root,body,"Delivery submitted.")}/>}
    {canReview && <div className="delivery-review">
      {decision ? <form onSubmit={e=>{e.preventDefault(); if(decision==="REQUEST_REVISION" && !comment.trim())return;
        mutate(root+latest.id+"/review/",{version:latest.version,decision,comment:comment.trim()},"Review recorded.");}}>
        {decision==="APPROVE" ? <p>Approve version {latest.version}? {final && "Approving this final milestone completes the contract and job."}</p> :
          <label>Revision feedback<textarea required maxLength={4000} value={comment} onChange={e=>explain(e.target.value)}/></label>}
        <button className="button button-primary" disabled={busy || (decision==="REQUEST_REVISION" && !comment.trim())}>{decision==="APPROVE"?"Confirm approval":"Send revision request"}</button>
        <button type="button" disabled={busy} onClick={()=>{decide("");explain("");}}>Go back</button>
      </form> : <><button className="button button-secondary" disabled={busy} onClick={()=>decide("REQUEST_REVISION")}>Request revision</button>
      <button className="button button-primary" disabled={busy} onClick={()=>decide("APPROVE")}>Approve milestone</button></>}
    </div>}
  </section>;
}
