import { useEffect, useRef, useState } from "react";
import api from "../services/api";
import { apiError, getCollection, proposalPrice as price } from "../services/collections";
import { Alert, Badge, Button, LoadingState } from "./ui";
import ProposalEditor from "./ProposalEditor";

const states = {
  AWAITING_FREELANCER: "Awaiting freelancer", AWAITING_CLIENT: "Awaiting client",
  AGREED: "Terms agreed", DECLINED: "Declined", SUPERSEDED: "Further changes requested", CLOSED: "Closed",
};
function withinHireDeadline(operation, lifetime) {
  const signal = AbortSignal.any([lifetime, AbortSignal.timeout(15_000)]);
  // The shared auth refresh can outlive the original request's signal.
  const aborted = new Promise((_, reject) => {
    if (signal.aborted) reject(signal.reason);
    else signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  });
  return Promise.race([operation(signal), aborted]);
}
function Terms({ snapshot, hourly, previous }) {
  return <div className="proposal-terms">
    <strong className={previous && Number(previous.proposed_amount) !== Number(snapshot.proposed_amount) ? "term-change" : undefined}>{price(snapshot.proposed_amount)}{hourly && " / hour"}</strong>
    <span className={previous && previous.estimated_days !== snapshot.estimated_days ? "term-change" : undefined}> · {snapshot.estimated_days} days</span>
    <p className={previous && previous.cover_letter !== snapshot.cover_letter ? "term-change" : undefined}>{snapshot.cover_letter}</p>
    <ol aria-label="Proposed milestones">{snapshot.milestones?.map((step, index) => {
      const prior = previous?.milestones[index];
      const changed = previous && (!prior || prior.scope !== step.scope || prior.due_day !== step.due_day || Number(prior.amount) !== Number(step.amount));
      return <li key={step.position} className={changed ? "term-change" : undefined}>
        <span>{step.scope}</span><small>Day {step.due_day}{step.amount != null && ` · ${price(step.amount)}`}{changed && " · Revised"}</small>
      </li>;
    })}</ol>
  </div>;
}
function Round({ round, number, hourly, latest }) {
  const versions = [round.target_version, round.response_version].filter(Boolean);
  return <article className="round-entry">
    <header><strong>Round {number}</strong><Badge tone={round.state === "AGREED" ? "success" : round.state.startsWith("AWAITING") ? "warning" : "neutral"}>{states[round.state]}</Badge></header>
    <small className="muted">{new Date(round.created_at).toLocaleString()}</small>
    <p><b>Client request</b>{round.client_comment}</p>
    {round.response && <p><b>Freelancer · {({ ACCEPT: "Accepted terms", DECLINE: "Declined", COUNTER: "Counteroffer" })[round.response]}</b>{round.response_comment}</p>}
    <details open={latest && versions.length === 2}>
      <summary>{versions.length === 2 ? "Compare proposal versions" : "View requested terms"}</summary>
      <div className="version-comparison">{versions.map((v, i) => <section key={v.id}>
        <h4>{i ? "Counteroffer" : "Requested"} · v{v.number}</h4>
        <Terms snapshot={v} hourly={hourly} previous={i ? versions[0] : null} />
      </section>)}</div>
    </details>
  </article>;
}

export default function ProposalReview({ bid, job, owner, busy, setBusy, refreshJob, onHired, historyTab }) {
  const base = `/bids/${bid.id}/`;
  const hourly = job.budget_type === "HOURLY";
  const [history, setHistory] = useState(null);
  const [comment, setComment] = useState("");
  const [edit, setEdit] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [hiring, setHiring] = useState(false);
  const [hireCheck, setHireCheck] = useState(null);
  const hireRequest = useRef(null);
  useEffect(() => () => hireRequest.current?.abort(), []);
  useEffect(() => {
    const controller = new AbortController();
    api.get(base + "negotiations/", { signal: controller.signal })
      .then(({ data }) => { if (!controller.signal.aborted) setHistory(data); }).catch(err => {
      if (!controller.signal.aborted) setError(apiError(err, "Could not load negotiation history."));
    });
    return () => controller.abort();
  }, [base, retry, refreshJob]);
  const rounds = history?.results || [];
  const latest = rounds[0];
  const open = history && job.status === "OPEN" && bid.status === "PENDING";
  const waiting = latest?.state === "AWAITING_FREELANCER" || latest?.state === "AWAITING_CLIENT";
  const eligible = !latest || (latest.state === "AGREED" &&
    (latest.response_version || latest.target_version).id === bid.proposal_version_id);
  const version = { proposal_version_id: bid.proposal_version_id };
  async function reload(signal) {
    const [fresh, { data }] = await Promise.all([refreshJob(signal), api.get(base + "negotiations/", { signal })]);
    setHistory(data);
    return fresh.bids.find(item => item.id === bid.id);
  }
  async function hire(check = null) {
    if (busy || hireRequest.current) return;
    const request = new AbortController();
    hireRequest.current = request;
    setHiring(true); setBusy(true); setError(""); setNotice("");
    const expectedVersion = check?.expectedVersion ?? version.proposal_version_id;
    let confirmed = check?.confirmed || false;
    let failure = check?.failure;
    try {
      if (!check) {
        try {
          const { data } = await withinHireDeadline(signal => api.post(base + "accept/",
            { ...version, negotiation_id: latest?.id }, { signal }), request.signal);
          confirmed = data?.id === bid.id && data.status === "ACCEPTED" &&
            data.proposal_version_id === expectedVersion;
        } catch (err) {
          failure = err;
        }
      }

      if (request.signal.aborted) return;
      if (!confirmed) {
        const fresh = await withinHireDeadline(reload, request.signal);
        confirmed = fresh?.status === "ACCEPTED" && fresh.proposal_version_id === expectedVersion;
        if (!confirmed) {
          setHireCheck(null);
          setError(failure?.response?.status === 409
            ? "The proposal or negotiation has changed. Review the refreshed terms before continuing."
            : apiError(failure || {}, "Hiring could not be confirmed. Review the refreshed proposal before continuing."));
          return;
        }
      }
      const contracts = await withinHireDeadline(signal => getCollection("/contracts/", signal), request.signal);
      const contract = contracts.find(item => item.job === job.id && item.accepted_bid === bid.id &&
        item.hired_version === expectedVersion &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(item.id));
      if (!contract) throw new Error("Hired contract unavailable");
      onHired(contract.id);
    } catch {
      if (request.signal.aborted) return;
      setHireCheck({ confirmed, failure, expectedVersion });
      setError(confirmed
        ? "Freelancer hired. The contract could not be opened yet. Check hiring status to find it."
        : "Hiring could not be confirmed. Check hiring status before trying again.");
    } finally {
      hireRequest.current = null;
      setHiring(false); setBusy(false);
    }
  }
  async function act(path, payload, confirmation, method = "post") {
    setBusy(true); setError(""); setNotice("");
    let committed = false;
    try {
      await api[method](base + path, { ...version, ...payload });
      committed = true;
      await reload();
      setEdit(""); setComment(""); setNotice(confirmation);
    } catch (err) {
      const conflict = err.response?.status === 409;
      if (conflict || committed) {
        setEdit(""); setComment("");
        try {
          await reload();
          setError(conflict ? "The proposal or negotiation has changed. Review the refreshed terms before continuing." :
            "The action was saved. The latest terms are shown below.");
        } catch {
          setHistory(null);
          setError("Could not confirm the latest proposal. Reload before taking another action.");
        }
      } else setError(apiError(err, "Could not save your response. Check the proposal terms and try again."));
    } finally { setBusy(false); }
  }
  const roundPath = `negotiations/${latest?.id}/`;
  async function refresh() {
    setBusy(true); setError(""); setNotice("");
    try {
      await reload();
      setEdit(""); setComment(""); setNotice("Proposal and history refreshed.");
    } catch (err) {
      setHistory(null);
      setError(apiError(err, "Could not refresh the proposal."));
    } finally { setBusy(false); }
  }
  async function earlier() {
    setBusy(true); setError("");
    try {
      const { data } = await api.get(history.next);
      if (data.count !== history.count) {
        await reload();
        setNotice("Negotiation history changed. Review the latest round.");
      } else setHistory({ ...data, results: [...rounds, ...data.results] });
    } catch (err) { setError(apiError(err, "Could not load earlier rounds.")); }
    finally { setBusy(false); }
  }
  return <div className="proposal-review">
    {!historyTab && <><h2>Current proposal</h2><p className="cw-copy">{bid.cover_letter}</p></>}
    {error && <Alert>{error}</Alert>}{notice && <Alert variant="success">{notice}</Alert>}
    {hiring && <p role="status">{hireCheck ? "Checking hiring status…" : "Hiring freelancer…"}</p>}
    {hireCheck && <Button variant="secondary" disabled={busy} onClick={() => hire(hireCheck)}>Check hiring status</Button>}
    {!history && (error ? <Button variant="secondary" onClick={() => { setError(""); setRetry(n => n + 1); }}>Reload proposal</Button> : <LoadingState label="Loading negotiation history" />)}
    {history && <>
      <section><header className="proposal-summary"><h3>{historyTab ? "Negotiation history" : "Negotiation context"}</h3><Button variant="ghost" disabled={busy || !!edit} onClick={refresh}>Refresh status</Button></header>
        {!latest && <p className="muted">No conditions requested yet.</p>}
        {historyTab && history.next && <Button variant="ghost" disabled={busy} onClick={earlier}>Load earlier rounds</Button>}
        {(historyTab ? [...rounds].reverse() : rounds.slice(0,1)).map((round, index) => <Round key={round.id} round={round} hourly={hourly}
          number={historyTab ? history.count - rounds.length + index + 1 : history.count} latest={round.id === latest?.id} />)}
      </section>
      {open && latest?.state === "AGREED" && !eligible && <p className="muted">The proposal has been revised since this agreement. Start a new round to agree to the current terms.</p>}
      {open && !historyTab && !hireCheck && <fieldset className="negotiation-actions" disabled={busy}>
        {edit ? <ProposalEditor initial={bid} hourly={hourly} busy={busy} label={edit === "counter" ? "Send counteroffer" : "Save revision"}
          onCancel={() => setEdit("")} onSave={terms => edit === "counter"
            ? act(roundPath + "respond/", { decision: "COUNTER", terms, comment }, "Counteroffer sent for client review.")
            : act("", terms, "Revised proposal saved.", "patch")} /> : <>
          {owner && (!waiting || latest.state === "AWAITING_CLIENT") && <>
            <label className="field">Requested changes<textarea rows={2} maxLength={4000} value={comment} onChange={e => setComment(e.target.value)} /></label>
            <Button variant="secondary" disabled={!comment.trim()} onClick={() => latest?.state === "AWAITING_CLIENT"
              ? act(roundPath + "review/", { decision: "REQUEST_CHANGES", comment }, "Further changes requested.")
              : act("negotiations/", { comment, previous_round_id: latest?.id }, "Conditional request sent.")}>{waiting ? "Request further changes" : "Request conditions"}</Button>
          </>}
          {owner && latest?.state === "AWAITING_CLIENT" && <div className="proposal-buttons">
            <Button onClick={() => act(roundPath + "review/", { decision: "AGREE" }, "Terms agreed. Final hiring is a separate step.")}>Agree to counteroffer</Button>
            <Button variant="ghost" onClick={() => act(roundPath + "review/", { decision: "DECLINE" }, "Counteroffer declined.")}>Decline counteroffer</Button>
          </div>}
          {!owner && latest?.state === "AWAITING_FREELANCER" && <>
            <label className="field">Response comment (optional)<textarea rows={2} maxLength={4000} value={comment} onChange={e => setComment(e.target.value)} /></label>
            <p className="muted">Accept the current proposal terms, or submit a counteroffer to change the scope, schedule or price.</p>
            <div className="proposal-buttons"><Button onClick={() => act(roundPath + "respond/", { decision: "ACCEPT", comment }, "Terms agreed. The client can now hire.")}>Accept current terms</Button>
              <Button variant="secondary" onClick={() => setEdit("counter")}>Prepare counteroffer</Button>
              <Button variant="ghost" onClick={() => act(roundPath + "respond/", { decision: "DECLINE", comment }, "Request declined.")}>Decline request</Button></div>
          </>}
          {!owner && <Button variant="ghost" onClick={()=>{if(window.confirm("Withdraw this proposal?")) act("withdraw/", {}, "Proposal withdrawn.", "patch");}}>Withdraw proposal</Button>}
          {!owner && !waiting && <Button variant="secondary" onClick={() => setEdit("revision")}>Revise proposal</Button>}
          {owner && eligible && <div className="final-hire"><h3>Final hiring</h3>
            <p>Hiring at {price(bid.proposed_amount)}{hourly && " per hour"} creates a contract and closes competing bids.</p>
            <Button onClick={() => hire()}>{hiring ? "Hiring freelancer…" : "Confirm & hire freelancer"}</Button></div>}
          {waiting && ((owner && latest.state === "AWAITING_FREELANCER") || (!owner && latest.state === "AWAITING_CLIENT")) &&
            <Badge>Waiting for {owner ? "freelancer" : "client"} response</Badge>}
        </>}
      </fieldset>}
    </>}
  </div>;
}
