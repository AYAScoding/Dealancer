import { useEffect, useRef, useState } from "react";
import { Link, Navigate, useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, ArrowUpRight, CalendarDays, Coins, FileText } from "lucide-react";
import ProposalEditor from "../components/ProposalEditor";
import { Alert, Badge, Button, LoadingState } from "../components/ui";
import api from "../services/api";
import { apiError, proposalPrice } from "../services/collections";
import "./proposal-creation.css";

const publicId = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function ProjectBrief({ job, hourly, jobPath }) {
  const budget = proposalPrice(job.budget_min);
  const range = Number(job.budget_max) > Number(job.budget_min) ? ` – ${proposalPrice(job.budget_max)}` : "";
  return <aside className="creation-card creation-brief" aria-labelledby="project-brief">
    <header><h2 id="project-brief"><FileText aria-hidden="true"/> Project brief</h2></header>
    <h3>{job.title}</h3>
    <div className="chips">{job.categories?.map(category => <Badge key={category.id} tone="success">{category.name}</Badge>)}</div>
    <p>{job.description}</p>
    <dl>
      <div><dt><Coins size={17} aria-hidden="true"/> {hourly ? "Hourly budget" : "Budget"}</dt><dd>{budget}{range}</dd></div>
      <div><dt><CalendarDays size={17} aria-hidden="true"/> Deadline</dt><dd>{job.deadline
        ? new Date(job.deadline + (job.deadline.length === 10 ? "T00:00:00" : "")).toLocaleDateString()
        : "Not specified"}</dd></div>
    </dl>
    <Link className="cd-open" to={jobPath}>View full job details <ArrowUpRight size={16}/></Link>
  </aside>;
}

function CreationWorkspace({ id }) {
  const navigate = useNavigate();
  const [job, setJob] = useState(null);
  const [loadError, setLoadError] = useState("");
  const [attempt, retry] = useState(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [checkRequired, setCheckRequired] = useState(false);
  const request = useRef(null);
  const jobPath = "/jobs/" + id;

  useEffect(() => {
    const controller = new AbortController();
    api.get(jobPath + "/", { signal: controller.signal }).then(({ data }) => {
      if (!controller.signal.aborted) setJob(data);
    }).catch(err => {
      if (!controller.signal.aborted) setLoadError(apiError(err, "Could not load this project."));
    });
    return () => controller.abort();
  }, [jobPath, attempt]);
  useEffect(() => () => request.current?.abort(), []);

  async function checkProject(signal) {
    const { data } = await api.get(jobPath + "/", { signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]) });
    if (!signal.aborted) setJob(data);
  }

  async function save(terms) {
    if (request.current) return;
    const controller = new AbortController();
    const signal = controller.signal;
    request.current = controller;
    setBusy(true);
    setError("");
    try {
      if (!terms) {
        await checkProject(signal);
        setCheckRequired(false);
        return;
      }
      const { data } = await api.post("/bids/", { job: id, ...terms },
        { signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]) });
      if (!publicId.test(data?.id) || data.job !== id) throw new Error("Proposal response could not be verified");
      if (!signal.aborted) navigate("/proposals/" + data.id, { replace: true, state: { submitted: true } });
    } catch (err) {
      if (signal.aborted) return;
      setError(apiError(err, "Your proposal could not be confirmed."));
      if (!terms || ![400, 403, 404].includes(err.response?.status)) {
        setCheckRequired(true);
        if (terms) {
          try {
            await checkProject(signal);
            setCheckRequired(false);
          } catch {
            if (!signal.aborted) setError("Submission could not be confirmed. Check the project before trying again.");
          }
        }
      }
    } finally {
      request.current = null;
      if (!signal.aborted) setBusy(false);
    }
  }
  const existing = job?.bids?.find(bid => publicId.test(bid.id));
  if (existing) return <Navigate replace to={"/proposals/" + existing.id}/>;
  const hourly = job?.budget_type === "HOURLY";
  return <main className="proposal-creation">
    <Link className="cw-back" to={jobPath}><ArrowLeft size={17}/> Back to job details</Link>
    {loadError ? <Alert>{loadError} <Button variant="ghost" onClick={() => { setLoadError(""); retry(n => n + 1); }}>Retry</Button></Alert>
      : !job ? <LoadingState label="Loading project details"/> : <>
        <h1>Submit a proposal</h1>
        <p className="creation-project">{job.title}</p>
        {job.status !== "OPEN" ? <Alert>Applications are closed for this project.</Alert> : <>
          {error && <Alert>{error}</Alert>}
          {checkRequired && <Button variant="secondary" disabled={busy} onClick={() => save()}>Check project status</Button>}
          <div className="creation-layout">
            <ProposalEditor workspace hourly={hourly} label="Send proposal" busy={busy} blocked={checkRequired}
              onSave={save} onCancel={() => navigate(jobPath)}/>
            <ProjectBrief job={job} hourly={hourly} jobPath={jobPath}/>
          </div>
        </>}
      </>}
  </main>;
}

export default function ProposalCreation() {
  const { id } = useParams();
  if (!publicId.test(id)) return <Alert>This project link is invalid.</Alert>;
  return <CreationWorkspace key={id} id={id}/>;
}
