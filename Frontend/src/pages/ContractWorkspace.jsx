import { useContext, useEffect, useState } from "react";
import { Link, Navigate, useLocation, useParams, useSearchParams } from "react-router-dom";
import { ArrowLeft, CalendarDays, Coins, Handshake, Shield, ShieldAlert, FileText, History, Layers, MessageCircle } from "lucide-react";
import { AuthContext } from "../context/AuthContext";
import { Alert, LoadingState, StatusBadge } from "../components/ui";
import DisputeSupport from "../components/DisputeSupport";
import CancellationSupport from "../components/CancellationSupport";
import MilestoneDelivery from "../components/MilestoneDelivery";
import api from "../services/api";
import { apiError, getCollection, proposalPrice } from "../services/collections";
import { projectDetails } from "../services/contractDetails";
import "./contract-workspace.css";

const formatDate = value => value ? new Date(value).toLocaleString(undefined, {dateStyle:"medium", timeStyle:"short"}) : "Deadline unknown";
const price = value => value == null ? "Unavailable" : proposalPrice(value);
const words = value => value.toLowerCase().replaceAll("_", " ");
const tabs = [["milestones", Layers], ["agreement", FileText], ["activity", History], ["support", Shield]];

function Activity({contract}) {
  const [url, setUrl] = useState(`/contracts/${contract.id}/activity/`);
  const [page, setPage] = useState(null);
  const [error, setError] = useState("");
  const [attempt, retry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    api.get(url, {signal:controller.signal}).then(({data}) => {
      if (!controller.signal.aborted) setPage(data);
    }).catch(e => { if (!controller.signal.aborted) setError(apiError(e)); });
    return () => controller.abort();
  }, [url, attempt]);
  function move(to) { setPage(null); setUrl(to); }
  return <section className="cw-panel"><h2>Activity</h2>
    {error ? <Alert>{error} <button onClick={()=>{setError(""); retry(attempt+1);}}>Retry</button></Alert> :
      !page ? <LoadingState/> : <>
        {!page.results.length && <p>No activity recorded yet.</p>}
        {page.results.map(event => <article className="cw-event" key={event.id}>
          <strong>{words(event.kind)}</strong><time dateTime={event.created_at}>{formatDate(event.created_at)}</time>
          <small>{event.actor_id === contract.client_id ? contract.client : event.actor_id === contract.freelancer_id ? contract.freelancer : event.actor_id ? "Recorded actor · " + event.actor_id : "Actor unavailable"}</small>
        </article>)}
        <div className="cw-pages">{page.previous && <button onClick={()=>move(page.previous)}>Newer events</button>}
          {page.next && <button onClick={()=>move(page.next)}>Older events</button>}</div>
      </>}
  </section>;
}

function Agreement({contract, plan, fixed}) {
  return <section className="cw-panel cw-agreement"><h2>Agreement</h2>
    <p className="cw-copy">{contract.bid_cover_letter || "Proposal description unavailable."}</p>
    <h3>Original milestone plan</h3>
    {plan.map(m => <article className="cw-event" key={m.id || m.position}><strong>Milestone {m.position}</strong>
      <span>Day {m.due_day}{fixed && " · " + price(m.amount)}</span><p className="cw-copy">{m.scope}</p></article>)}
    {!plan.length && <p>Original milestone plan unavailable.</p>}
    <Link className="cd-open" to={`/jobs/${contract.job}`}>View original job brief</Link>
  </section>;
}

function Workspace({id, user}) {
  const {state} = useLocation();
  const hired = state?.hired && <Alert variant="success">Freelancer hired. Your contract is ready in your workspace.</Alert>;
  const [params] = useSearchParams();
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [attempt, retry] = useState(0);
  const [notice, setNotice] = useState("");
  function reconcile(message) {
    setNotice(message); setError(""); setData(null); retry(current=>current+1);
  }
  const root = `/contracts/${id}`;
  useEffect(() => {
    const controller = new AbortController();
    const {signal} = controller;
    async function load() {
      const {data:contract} = await api.get(root + "/", {signal});
      const detail = await projectDetails(contract, signal);
      const rest = detail.next ? await getCollection(detail.next, signal) : [];
      const milestones = [...detail.milestones, ...rest].sort((a,b)=>a.position-b.position);
      if (!signal.aborted) setData({contract, ...detail, milestones});
    }
    load().catch(e => {
      if (!signal.aborted) setError([403,404].includes(e.response?.status) ? "This contract is unavailable or you do not have access." : apiError(e));
    });
    return () => controller.abort();
  }, [root, attempt]);
  const client = user.role === "CLIENT";
  const back = <Link className="cw-back" to={`/${client ? "client" : "freelancer"}/dashboard?tab=contracts`}><ArrowLeft size={17}/> Back to contracts</Link>;
  if (!data) return <main className="cw client-overview">{back}{hired}{error ? <Alert>{error} <button onClick={()=>{setError("");retry(attempt+1);}}>Retry</button></Alert> : <LoadingState/>}</main>;
  const {contract, milestones, total, dispute, pending} = data;
  const plan = [...(contract.milestones || [])].sort((a,b)=>a.position-b.position);
  // Fixed allocations are mandatory (including zero). Hourly allocations are null.
  const fixed = plan.length > 0 && plan.every(m=>m.amount != null);
  const hourly = plan.length > 0 && plan.every(m=>m.amount === null);
  const approved = milestones.filter(m=>m.status === "APPROVED").length;
  const selected = params.get("milestone");
  const current = selected ? milestones.find(m=>m.id===selected) : milestones[0];
  const tab = tabs.some(([name])=>name===params.get("tab")) ? params.get("tab") : "milestones";
  const section = params.has("case") ? "disputes" : params.has("request") ? "cancellation" :
    ["disputes","cancellation"].includes(params.get("section")) ? params.get("section") : dispute ? "disputes" : "cancellation";
  if (tab==="support" && params.get("section")!==section) {
    const canonical = new URLSearchParams(params);
    canonical.set("section",section);
    return <Navigate replace to={root+"?"+canonical}/>;
  }
  return <main className="cw client-overview">{back}
    {hired}
    <header className="cw-heading"><div><h1>{contract.job_title}</h1>
      <p>{client ? "Freelancer: " + contract.freelancer : "Client: " + contract.client} · {fixed ? "Fixed-price contract" : hourly ? "Hourly contract" : "Pricing model unavailable"} · {price(contract.amount)}{fixed ? " total" : hourly ? " per hour" : ""} · {contract.estimated_days != null ? contract.estimated_days + (Number(contract.estimated_days) === 1 ? " day" : " days") : "Duration unavailable"}</p></div>
      <div className="messaging-workspace-actions"><StatusBadge status={contract.status}/>{contract.accepted_bid && <Link className="button button-secondary" to={`/messages?proposal=${contract.accepted_bid}&contract=${contract.id}`}><MessageCircle size={17} aria-hidden="true"/> Messages</Link>}</div></header>
    {notice && <p role="status">{notice} {contract.status==="COMPLETED" && "The contract and job are complete."}</p>}
    <div className="cw-progress"><strong>Contract progress</strong>{milestones.length===total && total>0 ? <>
      <progress aria-label="Approved execution milestones" max={total} value={approved}/><span>{approved} of {total} milestones approved</span></> : <span>{total ? "Milestone count incomplete" : "No execution milestones"}</span>}</div>
    {dispute && <p className="cw-context cw-freeze"><ShieldAlert size={18} aria-hidden="true"/><span>Dispute {words(dispute.status)}. Work is frozen. Deliveries, reviews and cancellation actions are paused. Agreed deadlines still apply. {dispute.id && <Link to={root+"?tab=support&case="+dispute.id}>View active dispute</Link>}</span></p>}
    {pending && tab!=="support" && <p className="cw-context">Cancellation requested. { !dispute && "Work may continue while the request is pending."} <Link to={root+"?tab=support&request="+pending.id}>View request</Link></p>}
    <nav className="cw-tabs" aria-label="Contract sections">{tabs.map(([name,Icon])=><Link aria-current={tab===name?"page":undefined} key={name} to={name==="milestones"?root:root+"?tab="+name}><Icon size={20}/>{name==="support"?"Contract support":name[0].toUpperCase()+name.slice(1)}</Link>)}</nav>
    {tab==="support" ? <div className="support-sections">
      <nav className="support-nav" aria-label="Contract support sections">
        <Link aria-current={section==="cancellation"?"page":undefined} to={root+"?tab=support&section=cancellation"}><Handshake size={18}/> Cancellation</Link>
        <Link aria-current={section==="disputes"?"page":undefined} to={root+"?tab=support&section=disputes"}><ShieldAlert size={18}/> Disputes</Link>
      </nav>
      {section==="disputes" ? <DisputeSupport data={data} user={user} target={params.get("case")} refresh={reconcile}/> :
        <CancellationSupport data={data} user={user} target={params.get("request")} refresh={reconcile}/>}
    </div> : tab==="activity" ? <Activity contract={contract}/> : tab==="agreement" ? <Agreement contract={contract} plan={plan} fixed={fixed}/> :
      <div className={"cw-split "+(selected?"cw-selected":"")}><section className="cw-panel cw-list"><div className="cw-heading"><h2>Milestones</h2><small>{total} total</small></div>
        {milestones.map(m=><Link className="cw-row" key={m.id} aria-current={current?.id===m.id?"true":undefined} to={root+"?milestone="+m.id}>
          <span><strong>{m.title}</strong><small>{formatDate(m.deadline)}{fixed && " · "+price(m.amount)}</small></span><StatusBadge status={m.status}/></Link>)}
        {!milestones.length && <p>No execution milestones recorded.</p>}</section>
        <section className="cw-panel cw-detail"><Link className="cw-to-list" to={root}>← All milestones</Link>
          {current ? <><small className="cw-eyebrow">Milestone {current.position}</small><div className="cw-heading"><h2>{current.title}</h2><StatusBadge status={current.status}/></div>
            <dl className="cw-facts"><div><CalendarDays/><dt>Deadline</dt><dd>{formatDate(current.deadline)}{current.deadline_state==="OVERDUE" && " · Overdue"}</dd></div>
              {Boolean(fixed) && <div><Coins/><dt>Agreed amount</dt><dd>{price(current.amount)}</dd></div>}
              </dl>
            <h3>Agreed scope</h3><p className="cw-copy">{current.scope || "Scope unavailable."}</p>
            <MilestoneDelivery key={current.id} user={user} contract={contract} milestone={current}
              frozen={Boolean(dispute) || milestones.length!==total} final={approved+1===total} refresh={reconcile}/></> :
            <p>{selected ? "This milestone is unavailable in this contract." : "No milestone selected."}</p>}</section></div>}
  </main>;
}

export default function ContractWorkspace() {
  const {id} = useParams();
  const {user} = useContext(AuthContext);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
    return <main className="cw"><Alert>This contract link is invalid.</Alert>
      <Link to={`/${user.role === "CLIENT" ? "client" : "freelancer"}/dashboard?tab=contracts`}>Back to contracts</Link></main>;
  }
  return <Workspace key={user.id+id} id={id} user={user}/>;
}
