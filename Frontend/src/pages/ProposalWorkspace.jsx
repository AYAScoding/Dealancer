import { useCallback, useContext, useEffect, useState } from "react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { ArrowLeft, CalendarDays, Coins, Layers, History, FileText, MessageCircle, Pencil } from "lucide-react";
import { AuthContext } from "../context/AuthContext";
import ProposalReview from "../components/ProposalReview";
import { Alert, LoadingState, StatusBadge } from "../components/ui";
import api from "../services/api";
import { proposalPrice } from "../services/collections";
import "./contract-workspace.css";

async function loadJob(id,signal) {
    const {data:identity}=await api.get("/bids/"+id+"/",{signal});
    const {data}=await api.get("/jobs/"+identity.job+"/",{signal});
    if(!data.bids?.some(b=>b.id===id)) throw new Error("Proposal unavailable");
  return data;
}

function Workspace({id,user}) {
  const [job,setJob] = useState(null);
  const [error,setError] = useState("");
  const [attempt,retry] = useState(0);
  const [busy,setBusy] = useState(false);
  const navigate = useNavigate();
  const {state} = useLocation();
  const [params] = useSearchParams();
  const tab=params.get("tab");
  const owner=user.role==="CLIENT";
  const root="/proposals/"+id;
  const refreshJob=useCallback(async signal=>{
    const data=await loadJob(id,signal);
    if(!signal?.aborted) setJob(data);
    return data;
  },[id]);
  useEffect(()=>{
    const controller=new AbortController();
    loadJob(id,controller.signal).then(result=>{
      if(!controller.signal.aborted) setJob(result);
    }).catch(e=>{
      if(!controller.signal.aborted) setError([403,404].includes(e.response?.status)?"This proposal is unavailable.":"Could not load this proposal.");
    });
    return ()=>controller.abort();
  },[id,attempt]);
  const bid=job?.bids.find(b=>b.id===id);
  const plan=bid?.milestones || [];
  const hourly=job?.budget_type==="HOURLY";
  return <main className="cw client-overview proposal-workspace">
    <Link className="cw-back" to={`/${owner?"client":"freelancer"}/dashboard?tab=proposals`}><ArrowLeft size={17}/> Back to proposals</Link>
    {state?.submitted && <Alert variant="success">Your proposal was submitted successfully.</Alert>}
    {error ? <Alert>{error} <button onClick={()=>{setError("");retry(n=>n+1);}}>Retry</button></Alert> : !bid ? <LoadingState/> : <>
    <header className="cw-heading"><div><h1>{job.title}</h1><p>{owner?"Proposal from "+bid.freelancer:"Client: "+job.client}</p></div><div className="messaging-workspace-actions"><StatusBadge status={bid.status}/><Link className="button button-secondary" to={`/messages?proposal=${bid.id}`}><MessageCircle size={17} aria-hidden="true"/> Messages</Link></div></header>
    <dl className="cw-facts"><div><Coins/><dt>{hourly?"Hourly rate":"Proposed amount"}</dt><dd>{proposalPrice(bid.proposed_amount)}{hourly && " / hour"}</dd></div><div><CalendarDays/><dt>Estimated duration</dt><dd>{bid.estimated_days} days</dd></div><div><Layers/><dt>Milestones</dt><dd>{plan.length}</dd></div></dl>
    <nav className="cw-tabs" aria-label="Proposal sections">{[["Proposal",null,Pencil],["Negotiation history","history",History],["Job brief","brief",FileText]].map(([label,key,Icon])=><Link key={label} aria-current={(tab===key || (!key && !["brief","history"].includes(tab)))?"page":undefined} to={key?root+"?tab="+key:root}><Icon size={18}/>{label}</Link>)}</nav>
    {tab==="brief" ? <section className="cw-panel"><h2>Job brief</h2><p className="cw-copy">{job.description}</p><Link className="cd-open" to={"/jobs/"+job.id}>View project</Link></section> :
    <div className={tab==="history"?"":"cw-split"}>{tab!=="history" && <section className="cw-panel"><h2>Milestone plan</h2><ol className="pw-plan" aria-label="Proposed milestones">{plan.map(m=><li key={m.position}><strong>{m.scope}</strong><small>Day {m.due_day}{m.amount!=null && " · "+proposalPrice(m.amount)}</small></li>)}</ol></section>}
    <section className="cw-panel"><ProposalReview bid={bid} job={job} owner={owner} historyTab={tab==="history"} busy={busy} setBusy={setBusy} refreshJob={refreshJob}
      onHired={contractId=>navigate("/contracts/"+contractId,{replace:true,state:{hired:true}})}/></section></div>}
    </>}
  </main>;
}

export default function ProposalWorkspace(){
  const {id}=useParams();
  const {user}=useContext(AuthContext);
  if(!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) return <Alert>Invalid proposal link.</Alert>;
  return <Workspace key={user.id+id} id={id} user={user}/>;
}
