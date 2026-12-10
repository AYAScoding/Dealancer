import { useCallback, useContext, useEffect, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { ArrowLeft, ArrowUpRight, Send } from "lucide-react";
import ProposalEditor from "../components/ProposalEditor";
import ProposalReview from "../components/ProposalReview";
import { AuthContext } from "../context/AuthContext";
import api from "../services/api";
import { apiError, money, proposalPrice } from "../services/collections";
import {
  Alert,
  Badge,
  Button,
  Card,
  Drawer,
  EmptyState,
  LoadingState,
  PageHeader,
  StatusBadge,
} from "../components/ui";

const publicId = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export default function JobDetail() {
  const { id } = useParams();
  const { user } = useContext(AuthContext);
  const [job, setJob] = useState(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [search] = useSearchParams();
  const [panel, setPanel] = useState(() => publicId.test(search.get("proposal")) ? search.get("proposal") : null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  const client = user?.role === "CLIENT";
  const owner = client && String(job?.client_id) === String(user?.id);
  useEffect(() => {
    setJob(null);
    setError("");
    if (!publicId.test(id)) {
      setError("This project link is invalid.");
      return;
    }
    const controller = new AbortController();
    api
      .get(`/jobs/${id}/`, { signal: controller.signal })
      .then((response) => setJob(response.data))
      .catch((err) => {
        if (!controller.signal.aborted)
          setError(apiError(err, "This project could not be loaded."));
      });
    return () => controller.abort();
  }, [id]);
  function openPanel(value) {
    setActionError("");
    setMessage("");
    setPanel(value);
  }
  async function submit(terms) {
    setBusy(true);
    setActionError("");
    try {
      const { data } = await api.post("/bids/", {
        job: job.id,
        ...terms,
      });
      setJob((previous) => ({
        ...previous,
        bids: [...(previous.bids || []), data],
      }));
      setMessage("Your proposal was submitted successfully.");
      setPanel(null);
    } catch (err) {
      if (err.response?.status === 409) {
        try {
          await refreshJob();
          setPanel(null);
          setError("");
          setMessage("The proposal or project has changed. Review the refreshed project.");
        } catch { setActionError("Could not refresh the project. Reload before trying again."); }
      } else setActionError(apiError(err, "Your proposal could not be submitted."));
    } finally {
      setBusy(false);
    }
  }
  const refreshJob = useCallback(async (signal) => {
    const { data } = await api.get(`/jobs/${id}/`, { signal });
    if (!signal?.aborted) setJob(data);
    return data;
  }, [id]);
  const selected = job?.bids?.find(item => String(item.id) === String(panel));
  if (error) return <Alert>{error}</Alert>;
  if (!job) return <LoadingState label="Loading project details" />;
  const ownBid = !client ? job.bids?.[0] : null;
  return (
    <>
      <Link
        className="button button-ghost project-back"
        to={client ? "/client/dashboard" : "/jobs"}
      >
        <ArrowLeft size={16} />
        {client ? "Back to workspace" : "Back to opportunities"}
      </Link>
      <PageHeader
        eyebrow="Project brief"
        title={job.title}
        description={`Posted by ${job.client} on ${new Date(job.created_at).toLocaleDateString()}`}
      >
        <StatusBadge status={job.status} />
      </PageHeader>
      {message && <Alert variant="success">{message}</Alert>}
      <div className="detail-layout">
        <div>
          <Card className="detail-copy">
            <h2>About the project</h2>
            <p>{job.description}</p>
            <div className="chips">
              {job.categories?.map((item) => (
                <Badge key={item.id}>{item.name}</Badge>
              ))}
            </div>
            {job.skills_required?.length > 0 && (
              <>
                <h2 style={{ marginTop: 30 }}>Skills & expertise</h2>
                <div className="chips">
                  {job.skills_required.map((skill) => (
                    <Badge tone="success" key={skill.id}>
                      {skill.name}
                    </Badge>
                  ))}
                </div>
              </>
            )}
          </Card>
          {owner && (
            <section className="project-proposals">
              <h2 className="section-heading">
                Proposals <span className="muted">{job.bids?.length || 0}</span>
              </h2>
              {job.bids?.length ? (
                job.bids.map((bid) => (
                  <Card className="work-row" key={bid.id}>
                    <div>
                      <h3>{bid.freelancer}</h3>
                      <div className="row-meta">
                        <span>{proposalPrice(bid.proposed_amount)}</span>
                        <span>{bid.estimated_days} days</span>
                        <StatusBadge status={bid.status} />
                      </div>
                    </div>
                    <Button variant="secondary" onClick={() => openPanel(bid.id)}>
                      Review
                      <ArrowUpRight size={15} />
                    </Button>
                  </Card>
                ))
              ) : (
                <EmptyState
                  title="Your next collaborator is on the way"
                  description="Proposals will appear here as freelancers apply."
                />
              )}
            </section>
          )}
          {ownBid && (
            <Card className="detail-copy" style={{ marginTop: 20 }}>
              <div className="section-heading">
                <h2>Your proposal</h2>
                <StatusBadge status={ownBid.status} />
              </div>
              <p>{ownBid.cover_letter}</p>
              <div className="row-meta" style={{ marginTop: 20 }}>
                <strong>{proposalPrice(ownBid.proposed_amount)}</strong>
                <span>{ownBid.estimated_days} days</span>
                <Button variant="secondary" onClick={() => openPanel(ownBid.id)}>Manage proposal</Button>
              </div>
            </Card>
          )}
        </div>
        <Card className="project-facts">
          <div className="budget">
            {money(job.budget_min)}
            {Number(job.budget_max) > Number(job.budget_min) &&
              ` - ${money(job.budget_max)}`}
            <small>
              {job.budget_type === "HOURLY"
                ? "Hourly rate"
                : "Fixed project budget"}
            </small>
          </div>
          <dl>
            <dt>Posted</dt>
            <dd>{new Date(job.created_at).toLocaleDateString()}</dd>
            <dt>Deadline</dt>
            <dd>
              {job.deadline
                ? new Date(job.deadline).toLocaleDateString()
                : "Not specified"}
            </dd>
            <dt>Project status</dt>
            <dd>
              <StatusBadge status={job.status} />
            </dd>
          </dl>
          {!client && !ownBid && (
            <Button
              icon={Send}
              disabled={job.status !== "OPEN"}
              onClick={() => openPanel("proposal")}
            >
              {job.status === "OPEN"
                ? "Submit a proposal"
                : "Applications closed"}
            </Button>
          )}
          {owner && job.status === "IN_PROGRESS" && (
            <Link className="button button-primary" to="/client/dashboard?tab=contracts">
              Go to contracts
              <ArrowUpRight size={16} />
            </Link>
          )}
        </Card>
      </div>
      <Drawer
        open={panel === "proposal" || Boolean(selected)}
        title={panel === "proposal" ? "Your proposal" : "Review proposal"}
        onClose={() => {
          if (!busy) setPanel(null);
        }}
      >
        {panel === "proposal" ? (
          <>
            {actionError && <Alert>{actionError}</Alert>}
            <ProposalEditor hourly={job.budget_type === "HOURLY"} label="Send proposal" busy={busy}
              onSave={submit} onCancel={() => setPanel(null)} />
          </>
        ) : selected && <ProposalReview key={selected.id} bid={selected} job={job} owner={owner}
          busy={busy} setBusy={setBusy} refreshJob={refreshJob} onHired={() => {
            setMessage("Freelancer hired. Your contract is ready in your workspace.");
            setPanel(null);
          }} />}
      </Drawer>
    </>
  );
}
