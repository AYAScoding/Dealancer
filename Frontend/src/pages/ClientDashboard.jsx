import { useContext, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowUpRight, BriefcaseBusiness, ChevronRight, FileText, Handshake, Layers, Package, RefreshCw } from "lucide-react";
import { Alert, Drawer, LoadingState, StatusBadge } from "../components/ui";
import { AuthContext } from "../context/AuthContext";
import api from "../services/api";
import { apiError } from "../services/collections";
import "./client-dashboard.css";

const home = "/client/dashboard";
const rows = data => Array.isArray(data) ? data : data.results;
const initials = name => name?.split(/\s+/).slice(0, 2).map(word => word[0]).join("");
const proposalPath = b => `/jobs/${b.job}?proposal=${b.id}`;

async function get(path, signal) {
  return (await api.get(path, { signal })).data;
}

async function projectDetails(contract, signal) {
  const root = `/contracts/${contract.id}/`;
  const [plan, requests, cases] = await Promise.all(["milestones/", "cancellations/", "disputes/"]
    .map(path => get(root + path, signal)));
  return { milestones: rows(plan), total: plan.count ?? rows(plan).length, partial: Boolean(plan.next),
    pending: rows(requests).find(r => r.status === "PENDING"), dispute: rows(cases).find(d => d.status !== "RESOLVED") };
}

async function checkProposals(candidates, signal) {
  const decisions = await Promise.all(candidates.map(async bid => {
    const history = await get(`/bids/${bid.id}/negotiations/`, signal);
    return { bid, state: rows(history)[0]?.state };
  }));
  return decisions.filter(decision => decision.state !== "AWAITING_FREELANCER");
}

async function overview(signal) {
  const [jobs, bids, contracts] = await Promise.all(["/jobs/my_jobs/", "/bids/", "/contracts/"].map(path => get(path, signal)));
  const candidates = rows(bids).filter(b => b.status === "PENDING" && b.job_status === "OPEN");
  const active = rows(contracts).filter(c => c.status === "ACTIVE");
  const [decisions, projects] = await Promise.all([
    checkProposals(candidates.slice(0, 6), signal),
    Promise.all(active.slice(0, 3).map(async c => [c.id, await projectDetails(c, signal)])),
  ]);
  return { jobs: rows(jobs), bids: rows(bids), contracts: rows(contracts), active, projects: Object.fromEntries(projects),
    decisions, remaining: candidates.slice(6),
    moreBids: Boolean(bids.next), moreJobs: Boolean(jobs.next),
    moreContracts: Boolean(contracts.next) };
}

function ContractSummary({ contract, details, close }) {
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
  return <Drawer open title={contract.job_title} onClose={close}>
    <p>{contract.freelancer}</p><StatusBadge status={contract.status} />
    {error ? <Alert>{error} <button onClick={() => {setError(""); retry(attempt + 1);}}>Retry</button></Alert> :
      !detail ? <LoadingState /> : <>
        {detail.dispute && <p>Dispute {detail.dispute.status.toLowerCase().replaceAll("_", " ")}. Contract actions are frozen. {detail.dispute.description}</p>}
        {detail.pending && <p>Pending cancellation request: {detail.pending.reason}</p>}
        <h3>Milestones</h3>{detail.milestones.map(m => <div className="cd-detail" key={m.id}><strong>{m.title}</strong><StatusBadge status={m.status} /></div>)}
        {detail.partial && <p>Showing the first {detail.milestones.length} milestones.</p>}
        <p className="cd-note">Read-only contract summary. Delivery reviews, cancellation responses and dispute evidence are currently available through the API.</p>
      </>}
    <Link className="button button-secondary" to={`/jobs/${contract.job}`}>View job <ArrowUpRight size={16}/></Link>
  </Drawer>;
}

export default function ClientDashboard() {
  const { user } = useContext(AuthContext);
  const [params] = useSearchParams();
  const tab = params.get("tab");
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [attempt, retry] = useState(0);
  const [selected, select] = useState(null);
  useEffect(() => {
    const controller = new AbortController();
    overview(controller.signal).then(result => { if (!controller.signal.aborted) setData(result); })
      .catch(e => { if (!controller.signal.aborted) setError(apiError(e)); });
    return () => controller.abort();
  }, [user.id, attempt]);
  const [checking, setChecking] = useState(false);
  const [checkError, setCheckError] = useState("");
  async function checkMore() {
    setChecking(true);
    setCheckError("");
    try {
      const decisions = await checkProposals(data.remaining.slice(0, 6));
      setData(current => current === data ? { ...data, decisions: [...data.decisions, ...decisions],
        remaining: data.remaining.slice(6) } : current);
    } catch (e) {
      setCheckError(apiError(e));
    } finally {
      setChecking(false);
    }
  }
  function refresh() { setCheckError(""); select(null); setError(""); setData(null); retry(attempt + 1); }
  const link = (tab, text) => <Link className="cd-link" to={home + "?tab=" + tab}>{text} <ArrowUpRight size={15}/></Link>;
  const jobRows = jobs => <div className="cd-table"><div className="cd-table-head"><span>Job title</span><span>Status</span><span>Proposals</span></div>
    {jobs.map(j => <Link key={j.id} to={`/jobs/${j.id}`}><strong>{j.title}</strong><StatusBadge status={j.status}/><span>{j.bid_count} {j.bid_count === 1 ? "proposal" : "proposals"}</span><ChevronRight size={17}/></Link>)}
    {!jobs.length && <p>No jobs posted yet.</p>}</div>;
  const project = c => {
    const detail = data.projects[c.id];
    const done = detail?.milestones.filter(m => m.status === "APPROVED").length;
    return <article className="cd-project" key={c.id}><div className="cd-person"><span className="cd-avatar">{initials(c.freelancer)}</span>
      <div><h3>{c.job_title}</h3><small>{c.freelancer}</small></div></div>
      {detail && !detail.partial && <div className="cd-progress"><small>{done} of {detail.total} milestones</small><progress value={done} max={detail.total || 1}/></div>}
      <StatusBadge status={c.status}/><button className="cd-open" onClick={() => select(c)}>Open contract <ArrowUpRight size={14}/></button></article>;
  };
  const notices = [];
  if (data) {
    for (const c of data.active.slice(0, 3)) {
      const d = data.projects[c.id];
      if (d.dispute) notices.push({label:"Review dispute case", text:c.job_title, icon:FileText, contract:c});
      else {
        for (const m of d.milestones.filter(m => m.status === "SUBMITTED"))
          notices.push({label:"Delivery awaiting review", text:m.title, icon:Package, contract:c});
        if (d.pending && d.pending.requester_id !== user.id)
          notices.push({label:"Cancellation response needed", text:c.job_title, icon:RefreshCw, contract:c});
      }
    }
    for (const {bid, state} of data.decisions) notices.push({label:state === "AWAITING_CLIENT" ? "Review counteroffer" :
      state === "AGREED" ? "Agreed proposal ready to hire" : "Review proposal", text:bid.job_title, icon:Handshake, bid});
  }
  const title = {work:"My jobs", proposals:"Proposals", contracts:"Contracts"}[tab];
  return <main className="client-overview"><header className="cd-hero"><div><h1>{title || "Your projects."}</h1>
    <p>Post new work, review proposals and keep your contracts on track.</p>
    <Link className="cd-post" to="/client/jobs/new">Post a job <ArrowUpRight size={19}/></Link></div></header>
    {!data ? error ? <Alert>{error} <button onClick={refresh}>Retry</button></Alert> : <LoadingState cards/> :
    <div className="cd-content">{title ? <section className="cd-panel">
      {tab === "work" ? jobRows(data.jobs) : tab === "contracts" ? data.contracts.length ? data.contracts.map(project) : <p>No contracts yet.</p> :
      data.bids.length ? data.bids.map(b => <Link className="cd-proposal" key={b.id} to={proposalPath(b)}><strong>{b.job_title}</strong>{b.freelancer}<StatusBadge status={b.status}/><ChevronRight size={17}/></Link>) : <p>No incoming proposals yet.</p>}
      </section> : <>
      <div className="cd-stats">{[[BriefcaseBusiness,"Open jobs",data.jobs.filter(j=>j.status==="OPEN").length,data.moreJobs,"work"],
        [FileText,"Active contracts",data.active.length,data.moreContracts,"contracts"],[Layers,"Proposals to review",data.decisions.length,data.moreBids || data.remaining.length > 0,"proposals"]]
        .map(([Icon,label,count,partial,dest])=><Link className="cd-stat" key={label} to={home+"?tab="+dest}><span className="cd-icon"><Icon/></span><div>{label}<strong>{count}{partial ? "+" : ""}</strong></div></Link>)}</div>
      <div className="cd-middle"><section className="cd-attention"><h2>Needs your attention</h2>{notices.slice(0,4).map(({label,text,icon:Icon,contract,bid},i)=>{
        const body=<><span className="cd-icon"><Icon size={22}/></span><span><strong>{label}</strong><small>{text}</small></span><ChevronRight size={16}/></>;
        return bid ? <Link key={i} to={proposalPath(bid)}>{body}</Link> : <button key={i} onClick={()=>select(contract)}>{body}</button>;
      })}{!notices.length && <p>No decisions pending in the projects shown.</p>}</section>
      <section className="cd-panel"><div className="cd-heading"><h2>Active projects</h2>{link("contracts","View all contracts")}</div>
      {data.active.slice(0,3).map(project)}{!data.active.length && <p>Your active contracts will appear here after hiring.</p>}</section></div>
      <section className="cd-panel"><div className="cd-heading"><h2>Recent jobs</h2>{link("work","View all jobs")}</div>{jobRows(data.jobs.slice().sort((a,b)=>Date.parse(b.created_at)-Date.parse(a.created_at)).slice(0,3))}</section>
    </>}<button className="cd-refresh" onClick={refresh}><RefreshCw size={14}/> Refresh workspace</button>
    {data.remaining.length > 0 && <div><small>{data.remaining.length} incoming proposals still need a decision-state check.</small>
      <button className="cd-link" disabled={checking} onClick={checkMore}>{checking ? "Checking..." : "Check more proposals"}</button></div>}
    {checkError && <Alert>{checkError}</Alert>}</div>}
    {selected && <ContractSummary contract={selected} details={data.projects[selected.id]} close={()=>select(null)}/>}
  </main>;
}
