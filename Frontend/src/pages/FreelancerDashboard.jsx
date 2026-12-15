import { useContext, useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { ArrowUpRight, BriefcaseBusiness, CalendarDays, ChevronRight, Layers, RefreshCw } from "lucide-react";
import { AuthContext } from "../context/AuthContext";
import { Alert, LoadingState, StatusBadge } from "../components/ui";
import api from "../services/api";
import { apiError, getCollection } from "../services/collections";
import { projectDetails } from "../services/contractDetails";
import "./client-dashboard.css";

const home = "/freelancer/dashboard";
const week = 7 * 24 * 60 * 60 * 1000;
const outstanding = new Set(["OPEN", "SUBMITTED", "REVISION_REQUESTED"]);
const proposalUrl = bid => `/proposals/${bid.id}`;
const dateLabel = value => new Date(value).toLocaleString(undefined, {dateStyle:"medium", timeStyle:"short"});

function nextStep(bid, history) {
  if (bid.status === "ACCEPTED") return "View agreed proposal";
  if (bid.status !== "PENDING" || bid.job_status !== "OPEN") return "View proposal history";
  if (history === undefined) return "Open proposal for current decision";
  return ({
    AWAITING_FREELANCER: "Respond to client conditions",
    AWAITING_CLIENT: "Counteroffer awaiting client review",
    AGREED: "Agreed terms · awaiting client hiring",
    DECLINED: "Round declined · review proposal",
  })[history] || "Waiting for client review";
}

async function loadBatch(active, pending, projects, rounds, signal) {
  const remaining = active.filter(c => !projects[c.id]).slice(0, 3);
  const candidates = pending.filter(b => !(b.id in rounds)).slice(0, 4);
  const [plans, histories] = await Promise.all([
    Promise.all(remaining.map(async c => [c.id, await projectDetails(c, signal)])),
    Promise.all(candidates.map(async b => {
      const {data} = await api.get(`/bids/${b.id}/negotiations/`, {signal});
      return [b.id, (data.results ?? data)[0]?.state ?? null];
    })),
  ]);
  return {projects:{...projects,...Object.fromEntries(plans)}, rounds:{...rounds,...Object.fromEntries(histories)}};
}

async function loadDashboard(signal) {
  const [contracts, bids] = await Promise.all(["/contracts/", "/bids/"].map(path => getCollection(path, signal)));
  const active = contracts.filter(c => c.status === "ACTIVE");
  const pending = bids.filter(b => b.status === "PENDING");
  return {contracts, bids, active, pending, ...await loadBatch(active, pending, {}, {}, signal)};
}

function DashboardContent({data, update, user, tab, select}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60000);
    return () => clearInterval(timer);
  }, []);
  const {projects, rounds, active, pending} = data;
  const moreContracts = active.length > Object.keys(projects).length;
  const moreRounds = pending.length > Object.keys(rounds).length;
  const partial = Object.values(projects).some(plan => plan.partial);
  async function more() {
    setBusy(true);
    setError("");
    try {
      if (moreContracts || moreRounds) {
        const batch = await loadBatch(active, pending, projects, rounds);
        update(current => current === data ? {...data, ...batch} : current);
      } else {
        const [id, plan] = Object.entries(projects).find(([,detail]) => detail.next);
        const {data:page} = await api.get(plan.next);
        const detail = {...plan, milestones:[...plan.milestones,...page.results], next:page.next, partial:Boolean(page.next)};
        update(current => current === data ? {...data,projects:{...projects,[id]:detail}} : current);
      }
    } catch (e) { setError(apiError(e)); }
    finally { setBusy(false); }
  }
  const dates = [], attention = [], waiting = [];
  for (const c of active) {
    const plan = projects[c.id];
    if (!plan) continue;
    const notice = (list, label, priority, title=c.job_title, due=Infinity, milestone) =>
      list.push({label, priority, title, due, milestone, contract:c});
    if (plan.dispute) {
      const incoming=plan.dispute.status==="OPEN" && plan.dispute.opened_by_id!==user.id;
      (incoming?attention:waiting).push({label:incoming?"Incoming dispute · evidence optional":"Awaiting moderator decision",title:c.job_title,priority:3,due:Infinity,contract:c,caseId:plan.dispute.id});
    }
    else if (plan.pending) {
      const outgoing=plan.pending.requester_id===user.id;
      (outgoing?waiting:attention).push({label:outgoing?"Awaiting cancellation response":"Respond to cancellation request",title:c.job_title,priority:2,due:Infinity,contract:c,request:plan.pending.id});
    }
    for (const m of plan.milestones) {
      if (!outstanding.has(m.status)) continue;
      const due = m.deadline ? Date.parse(m.deadline) : NaN;
      if (due <= now + week) dates.push({c,m,due,frozen:!!plan.dispute});
      if (plan.dispute) continue;
      if (m.status === "SUBMITTED") notice(waiting,"Awaiting client review",5,m.title,due,m.id);
      else if (due < now) notice(attention,"Overdue delivery",0,m.title,due,m.id);
      else if (m.status === "REVISION_REQUESTED") notice(attention,"Revision requested",1,m.title,due,m.id);
      else if (due <= now + week) notice(attention,"Upcoming delivery",4,m.title,due,m.id);
    }
  }
  for (const bid of pending) {
    if (bid.job_status !== "OPEN") continue;
    const state = rounds[bid.id];
    if (state === "AWAITING_FREELANCER" || state === "AWAITING_CLIENT")
      (state === "AWAITING_CLIENT" ? waiting : attention).push({bid, title:bid.job_title,label:nextStep(bid,state),priority:2,due:Infinity});
  }
  attention.sort((a,b)=>a.priority-b.priority || a.due-b.due);
  dates.sort((a,b)=>a.due-b.due);
  const link = (to,text) => <Link className="cd-link" to={home+"?tab="+to}>{text}<ArrowUpRight size={15}/></Link>;
  const project = c => {
    const plan = projects[c.id];
    const done = plan?.milestones.filter(m=>m.status === "APPROVED").length;
    return <article className="cd-project" key={c.id}><div className="cd-person">
      <span className="cd-avatar">{c.client?.trim().split(/\s+/).slice(0,2).map(w=>w[0]).join("").toUpperCase()}</span>
      <div><h3>{c.job_title}</h3><small>{c.client}</small></div></div>
      {plan && !plan.partial ? <div className="cd-progress"><small>{done} of {plan.total} milestones</small>
        <progress aria-label={c.job_title+" milestone progress"} value={done} max={plan.total || 1}/></div> :
        <small>{plan?.partial ? "Partial milestone plan" : "See contract details"}</small>}
      <div><StatusBadge status={c.status}/>{plan?.dispute && <small>Dispute open</small>}</div>
      <button className="cd-open" onClick={()=>select(c)}>Open contract <ArrowUpRight size={14}/></button></article>;
  };
  const proposalRows = bids => <div className="cd-table fw-proposals"><div className="cd-table-head"><span>Job title</span><span>Status</span><span>Next step</span></div>
    {bids.map(b=><Link key={b.id} to={proposalUrl(b)}><strong>{b.job_title}</strong><StatusBadge status={b.status}/><span>{nextStep(b,rounds[b.id])}</span><ChevronRight size={16}/></Link>)}
    {!bids.length && <p>No proposals yet</p>}</div>;
  const noticeRow = (n,i) => {
    const body = <><span><strong>{n.title}</strong><small>{n.label}{n.milestone && " · "+n.contract.job_title}{n.milestone && Number.isFinite(n.due) && " · "+dateLabel(n.due)}</small></span><ChevronRight size={16}/></>;
    return n.caseId ? <Link key={i} to={"/contracts/"+n.contract.id+"?tab=support&case="+n.caseId}>{body}</Link> : n.bid ? <Link key={i} to={proposalUrl(n.bid)}>{body}</Link> :
      <button key={i} onClick={()=>select(n.contract,n.milestone,n.request)}>{body}</button>;
  };
  return <div className="cd-content">
    {tab === "contracts" ? <section className="cd-panel">{data.contracts.map(project)}{!data.contracts.length && <p>No contracts yet.</p>}</section> :
      tab === "proposals" ? <section className="cd-panel">{proposalRows(data.bids)}</section> :
      tab === "deadlines" ? <section className="cd-panel"><h2>Overdue and next seven days</h2>
        {dates.map(({c,m,due,frozen})=><button className="fw-date" key={c.id + m.id} onClick={()=>select(c,m.id)}>
          <span><strong>{m.title}</strong><small>{c.job_title} · {m.status.toLowerCase().replaceAll("_"," ")}{frozen && " · Dispute open"}</small></span>
          <span>{due < now && "Overdue · "}{dateLabel(due)}</span></button>)}
        {!dates.length && <p>No known deadlines in this period for the milestones checked.</p>}</section> : <>
      <div className="cd-stats">{[[BriefcaseBusiness,"Active contracts",active.length,"contracts"],
        [CalendarDays,"Upcoming deadlines",String(dates.filter(d=>d.due>=now).length)+(partial||moreContracts?"+":""),"deadlines"],
        [Layers,"Pending proposals",pending.length,"proposals"]].map(([Icon,label,count,to])=>
        <Link key={to} className="cd-stat" to={home+"?tab="+to}><span className="cd-icon"><Icon/></span><div>{label}
          {to==="deadlines" && <small>Next 7 days</small>}<strong>{count}</strong></div></Link>)}</div>
      <div className="cd-middle"><section className="cd-panel fw-attention"><h2>Needs your attention</h2>
        {attention.slice(0,4).map(noticeRow)}{!attention.length && <p>No actions due in the records checked.</p>}
        {attention.length>4 && <small>Showing four of {attention.length} items.</small>}
        {waiting.length>0 && <details><summary>{waiting.some(n=>n.caseId)?"Awaiting response":"Awaiting client"} ({waiting.length})</summary>{waiting.map(noticeRow)}</details>}</section>
      <section className="cd-panel"><div className="cd-heading"><h2>Work in progress</h2>{link("contracts","View all contracts")}</div>
        {active.slice(0,3).map(project)}{!active.length && <p>No active contracts yet.</p>}</section></div>
      <section className="cd-panel"><div className="cd-heading"><h2>Recent proposals</h2>{link("proposals","View all proposals")}</div>{proposalRows(data.bids.slice(0,3))}</section>
    </>}
    {(moreRounds || moreContracts || partial) && <div><small>Preview covers {Object.keys(projects).length} of {active.length} active contracts and {Object.keys(rounds).length} of {pending.length} pending proposal histories. {partial && "Some milestone pages remain."}</small><button className="cd-open" disabled={busy} onClick={more}>{busy?"Loading…":error?"Retry loading details":"Load more details"}</button></div>}
    {error && <Alert>{error}</Alert>}
  </div>;
}

export default function FreelancerDashboard() {
  const {user} = useContext(AuthContext);
  const [params] = useSearchParams();
  const tab = params.get("tab") === "work" ? "proposals" : params.get("tab");
  const [data,setData] = useState(null), [error,setError] = useState(""), [attempt,retry] = useState(0);
  const navigate = useNavigate();
  const select = (contract, milestone, request) => navigate(`/contracts/${contract.id}` + (request ? "?tab=support&request="+request : milestone ? `?milestone=${milestone}` : ""));
  useEffect(()=>{
    const controller = new AbortController();
    loadDashboard(controller.signal).then(result=>{if (!controller.signal.aborted) setData(result);})
      .catch(e=>{if (!controller.signal.aborted) setError(apiError(e));});
    return ()=>controller.abort();
  },[user.id,attempt]);
  function refresh(){setError("");setData(null);retry(n=>n+1);}
  return <main className="client-overview freelancer-overview"><header className="cd-hero"><div>
    <h1>{{contracts:"Contracts",proposals:"My proposals",deadlines:"Deadlines"}[tab] || "Your workspace."}</h1>
    <p>Track deadlines, respond to clients and keep your work moving.</p>
    <Link className="cd-post" to="/jobs">Explore jobs <ArrowUpRight size={18}/></Link>
  </div></header>
    {data ? <><DashboardContent data={data} update={setData} user={user} tab={tab} select={select}/>
      <button className="cd-refresh fw-refresh" onClick={refresh}><RefreshCw size={14}/>Refresh workspace</button></> :
      error ? <Alert>{error} <button onClick={refresh}>Retry</button></Alert> : <LoadingState cards/>}
  </main>;
}
