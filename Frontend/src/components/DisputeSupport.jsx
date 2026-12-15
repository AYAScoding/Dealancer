import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ChevronRight, ClipboardList, MessageSquare, Scale, ShieldAlert } from "lucide-react";
import api from "../services/api";
import { apiError } from "../services/collections";
import { Alert, Badge, StatusBadge } from "./ui";
import { AttachmentPicker, PrivateDownloads } from "./PrivateAttachments";

const reasons = {CANCELLATION:"Cancellation disagreement", EXCESSIVE_REVISIONS:"Excessive revisions",
  SCOPE_VIOLATION:"Scope violation", DELIVERY_QUALITY:"Delivery quality", INACTIVITY:"Inactivity", OTHER:"Other"};
const decisions = {RESUME:"Resume work", REQUIRE_REVISION:"Require revision", APPROVE_SUBMISSION:"Approve submission", CANCEL:"Cancel contract"};
const date = value => new Date(value).toLocaleString();
const open = row => ["OPEN","UNDER_REVIEW"].includes(row?.status);

function CaseStatus({record}) {
  return open(record) ? <Badge tone="warning">{record.status==="OPEN" ? "Open" : "Under review"}</Badge> : <StatusBadge status={record.status}/>;
}

function useHistory(first) {
  const [page, setPage] = useState(first);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  async function more() {
    if (loading || !page.next) return;
    setLoading(true); setError("");
    try {
      const {data} = await api.get(page.next);
      if (page.count !== data.count) throw new Error("changed");
      setPage({...data, results:[...page.results, ...data.results]});
    } catch {setError("History could not be loaded. Refresh contract support to check the latest records.");}
    finally {setLoading(false);}
  }
  return {page, more, loading, error};
}

function CaseDetails({id, contract, activeId, participant, refresh, mutate, busy, name}) {
  const [record, setRecord] = useState(null);
  const [error, setError] = useState("");
  useEffect(()=>{
    const controller = new AbortController();
    const signal = controller.signal;
    async function load() {
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) throw new Error("unavailable");
      const root = "/disputes/"+id+"/";
      const {data:detail} = await api.get(root,{signal});
      if (detail.contract !== contract.id || detail.id !== id) throw new Error("unavailable");
      const {data:statements} = await api.get(root+"statements/",{signal});
      if (!Array.isArray(statements.results)) throw new Error("incomplete");
      if (!signal.aborted) setRecord({detail,statements});
    }
    load().catch(()=>{if (!signal.aborted) setError("Case details are unavailable or access was denied.");});
    return ()=>controller.abort();
  },[id,contract.id]);
  if (error) return <Alert>{error} <button onClick={()=>refresh("")}>Retry</button></Alert>;
  if (!record) return <p role="status">Loading case and evidence…</p>;
  const d = record.detail;
  const root = "/disputes/"+d.id+"/";
  return <>
    <section className="cw-panel"><header><ShieldAlert/><div><h2>Dispute details</h2>
      <p>Opened by {name(d.opened_by_id)} · {date(d.created_at)}</p></div><CaseStatus record={d}/></header>
      <h3>{reasons[d.reason]}</h3><p className="cw-copy">{d.description}</p>
      {d.review_started_at && <p>Review started {date(d.review_started_at)}</p>}
      {d.milestone && <p>Linked milestone · <Link to={"/contracts/"+contract.id+"?milestone="+d.milestone.id}>{d.milestone.title}</Link></p>}
      {d.cancellation_request && <details><summary><ChevronRight/>Related cancellation · {d.cancellation_request.status.toLowerCase()}</summary><p>{d.cancellation_request.reason}</p></details>}
      {d.superseded_request_id && <p>The pending cancellation became obsolete when this dispute opened.</p>}
      {d.submission && d.submission.id===d.submission_id && <section className="dispute-pinned"><h3>Pinned submission · Version {d.submission.version}</h3>
        <p>{date(d.submission.created_at)}</p><p className="cw-copy">{d.submission.description}</p>
        {d.submission.review && <p>Recorded review · {d.submission.review.decision==="APPROVE"?"Approved":"Revision requested"} · {d.submission.review.comment}</p>}
        {d.submission.links?.map((link,i)=><p key={i}>{link}</p>)}
        <PrivateDownloads attachments={d.submission.attachments} root={root+"submissions/"+d.submission.id+"/attachments/"}/></section>}
      {d.status==="RESOLVED" && <section className="cw-context"><h3><Scale size={20}/> {decisions[d.resolution]}</h3>
        <strong>Moderator’s explanation</strong><p className="cw-copy">{d.explanation}</p><small>Resolved {date(d.resolved_at)} · Evidence is read-only.</small></section>}
    </section>
    <Statements first={record.statements} root={root} name={name} busy={busy} mutate={mutate}
      eligible={participant && contract.status==="ACTIVE" && contract.job_status==="IN_PROGRESS" && activeId===id && open(d)}/>
  </>;
}

function Statements({first, root, name, eligible, busy, mutate}) {
  const history=useHistory(first);
  const [adding,setAdding]=useState(false);
  const [text,setText]=useState("");
  const [files,setFiles]=useState([]);
  const [error,setError]=useState("");
  function submit(e) {
    e.preventDefault();
    if (!eligible || !text.trim()) return;
    const body = new FormData();
    body.append("text",text.trim());
    files.forEach(file=>body.append("files",file));
    mutate(root+"statements/",body,"Evidence statement added.");
  }
  return <section className="cw-panel"><header><MessageSquare/><h2>Statements &amp; evidence</h2></header>
    {!history.page.results.length && <p>No evidence statements yet.</p>}
    {history.page.results.map(s=><article className="cw-event" key={s.id}><div className="statement-byline"><strong>{name(s.author_id)}</strong><time dateTime={s.created_at}>{date(s.created_at)}</time></div>
      <p className="cw-copy">{s.text}</p><PrivateDownloads attachments={s.attachments} root={root+"statements/"+s.id+"/attachments/"}/></article>)}
    {history.page.next && <button className="cd-open" disabled={history.loading} onClick={history.more}>Older statements</button>}
    {history.error && <Alert>{history.error}</Alert>}
    {eligible && !history.error && (adding ? <form onSubmit={submit}><fieldset disabled={busy}><label className="field">Statement<textarea required maxLength={10000} value={text} onChange={e=>setText(e.target.value)}/></label>
      <AttachmentPicker files={files} setFiles={setFiles} setError={setError} busy={busy}/>
      {error && <Alert>{error}</Alert>}<footer><button type="button" onClick={()=>{setAdding(false);setFiles([]);setText("");setError("");}}>Cancel</button>
      <button className="button button-primary" disabled={!text.trim()}>Submit statement</button></footer></fieldset></form>
      : <button className="button button-primary" onClick={()=>setAdding(true)}>Add statement</button>)}
  </section>;
}

export default function DisputeSupport({data,user,target,refresh}) {
  const {contract,dispute,milestones}=data;
  const history=useHistory(data.disputes);
  const requests=useHistory(data.cancellations);
  const [creating,create]=useState(false);
  const [confirming,confirm]=useState(false);
  const [reason,setReason]=useState("");
  const [description,describe]=useState("");
  const [milestone,setMilestone]=useState("");
  const [request,setRequest]=useState("");
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const lock=useRef(false);
  const base="/contracts/"+contract.id;
  const selected=target || dispute?.id;
  const participant=Boolean(user.id && contract.client_id && contract.freelancer_id && [contract.client_id,contract.freelancer_id].includes(user.id));
  const eligible=participant && contract.status==="ACTIVE" && contract.job_status==="IN_PROGRESS" && !dispute && !target &&
    milestones.length===data.total && !history.error && !requests.error;
  const name=id=>id===contract.client_id?contract.client:id===contract.freelancer_id?contract.freelancer:"Participant unavailable";
  async function mutate(path,body,message) {
    if (lock.current) return;
    lock.current=true; setBusy(true);setError("");
    try {await api.post(path,body);refresh(message);}
    catch(e) {
      if(e.response?.status===400) setError(apiError(e));
      else refresh(e.response?.status===409?"The case changed. Review the refreshed workspace before deciding again.":"The action could not be confirmed. Check the refreshed case and evidence before trying again.");
    } finally {lock.current=false;setBusy(false);}
  }
  function submit(e) {
    e.preventDefault();
    if (!eligible || !reason || !description.trim()) return;
    if (!confirming) return confirm(true);
    const body={reason,description:description.trim()};
    if(milestone) body.milestone_id=milestone;
    if(request) body.cancellation_request_id=request;
    mutate(base+"/disputes/",body,"Dispute opened.");
  }
  return <div className="support dispute-support">
    {selected && <CaseDetails key={selected} id={selected} contract={contract} participant={participant} activeId={dispute?.id} name={name} refresh={refresh} mutate={mutate} busy={busy}/>}
    {target && <Link to={base+"?tab=support&section=disputes"}>Return to current contract support</Link>}
    {eligible && <section className="cw-panel"><header><ShieldAlert/><div><h2>{creating?"Open a dispute":"Dispute resolution"}</h2><p>An independent moderator can review a contractual issue.</p></div></header>
      {creating ? <form className="dispute-opening" onSubmit={submit}><fieldset disabled={busy || confirming}>
        <label className="field">Dispute reason<select required value={reason} onChange={e=>setReason(e.target.value)}><option value="">Select a reason</option>{Object.entries(reasons).map(([v,label])=><option key={v} value={v}>{label}</option>)}</select></label>
        <label className="field">Description<textarea required maxLength={10000} value={description} onChange={e=>describe(e.target.value)}/></label>
        <small className="dispute-count">{description.length} / 10,000 characters</small>
        <label className="field">Related milestone (optional)<select value={milestone} onChange={e=>setMilestone(e.target.value)}><option value="">None</option>{milestones.map(m=><option key={m.id} value={m.id}>{m.title}</option>)}</select></label>
        <label className="field">Related cancellation request (optional)<select value={request} onChange={e=>setRequest(e.target.value)}><option value="">None</option>{requests.page.results.map(r=><option key={r.id} value={r.id}>{r.status} · {date(r.created_at)} · {r.reason.slice(0,80)}</option>)}</select></label>
        {requests.page.next && <button type="button" disabled={requests.loading} onClick={requests.more}>Load earlier cancellations</button>}</fieldset>
        <p className="cw-context">Opening a dispute freezes deliveries, reviews and cancellation actions across this contract. A pending cancellation becomes obsolete. Existing deadlines still apply.</p>
        <footer><button disabled={busy} type="button" onClick={()=>{create(false);confirm(false);}}>Cancel</button>
        <button className="button button-primary" disabled={busy || !description.trim() || !reason}>{confirming?"Confirm opening dispute":"Review dispute"}</button></footer></form> :
        <button className="button button-secondary" onClick={()=>create(true)}>Open a dispute</button>}</section>}
    {error && <Alert>{error}</Alert>}
    <section className="cw-panel"><header><ClipboardList/><h2>Dispute history</h2></header>
      {!history.page.results.length && <p>No disputes recorded.</p>}
      {history.page.results.map(d=><details key={d.id}><summary><ChevronRight/>{reasons[d.reason]} · {date(d.created_at)} <CaseStatus record={d}/></summary>
        <p>{d.description}</p>{d.resolution && <p>{decisions[d.resolution]} · {d.explanation}</p>}
        <Link to={base+"?tab=support&case="+d.id}>View case and evidence</Link></details>)}
      {history.page.next && <button disabled={history.loading} onClick={history.more}>Older disputes</button>}
      {(requests.error || history.error) && <Alert>{requests.error || history.error}</Alert>}
      <button className="cd-open" disabled={busy} onClick={()=>refresh("")}>Refresh contract support</button>
    </section>
  </div>;
}
