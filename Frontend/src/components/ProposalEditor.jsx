import { useId, useState } from "react";
import { CalendarDays, Check, CircleCheck, Coins, Info, Layers, Plus, Send, SquarePen, Trash2 } from "lucide-react";
import { Button } from "./ui";
import { proposalPrice } from "../services/collections";

function cents(value) {
  const match = /^(\d{1,8})(?:\.(\d{1,2}))?$/.exec(String(value));
  return match ? Number(match[1]) * 100 + Number((match[2] || "").padEnd(2, "0")) : null;
}
const trackPrice = value => proposalPrice(value / 100).replace(/\.00$/, "");
function validate(terms, hourly) {
  if (!terms.cover_letter.trim()) return "Enter a cover letter describing the work.";
  if (cents(terms.proposed_amount) === null) return "Enter a nonnegative amount with up to two decimal places.";
  const duration = Number(terms.estimated_days);
  if (!Number.isInteger(duration) || duration < 1 || duration > 2147483647) return "Enter a positive whole number of delivery days.";
  let total = 0, last = 0;
  for (const [index, step] of terms.milestones.entries()) {
    if (!step.scope.trim()) return `Describe milestone ${index + 1}.`;
    const day = Number(step.due_day);
    if (!Number.isInteger(day) || day < 1 || day < last || day > duration)
      return `Milestone ${index + 1} needs a whole due day between ${Math.max(1, last)} and ${duration}.`;
    last = day;
    if (!hourly) {
      const amount = cents(step.amount);
      if (amount === null) return `Enter a valid amount for milestone ${index + 1}.`;
      total += amount;
    }
  }
  if (last !== duration) return `The final milestone must end on day ${duration}.`;
  if (!hourly && total !== cents(terms.proposed_amount)) return "Milestone amounts must add up to the proposed amount.";
  return "";
}

function Track({ title, icon: Icon, start, end, total, steps, values, positions, completed, state, message }) {
  const progress = total > 0 ? Math.min(100, completed / total * 100) : state === "matched" ? 100 : 0;
  const lanes = [];
  const markers = positions.map(position => {
    if (total == null || position == null) return null;
    const percent = total === 0 ? (position === 0 ? 0 : 100) : Math.min(100, position / total * 100);
    let lane = lanes.findIndex(points => points.every(other => Math.abs(other - percent) >= 40));
    if (lane === -1) lane = lanes.length;
    (lanes[lane] ??= []).push(percent);
    return { percent, lane };
  });
  return <section className="planner-track" aria-label={title} data-state={state}>
    <h4><Icon size={17} aria-hidden="true"/> {title}</h4>
    <div className="planner-scale">
      <div className="planner-labels" aria-hidden="true" style={{ "--lanes": Math.max(1, lanes.length) }}>
        {markers.map((marker, index) => marker && <span className="planner-label" key={steps[index].key}
          title={`M${index + 1} · ${values[index]}`}
          style={{ "--position": marker.percent / 100, "--lane": marker.lane }}>M{index + 1} · {values[index]}</span>)}
      </div>
      <div className="planner-rail" role="progressbar" aria-label={`${title} progress`}
        aria-valuenow={Math.round(progress)} aria-valuetext={message}>
        <div className="planner-fill" style={{ width: `${progress}%` }}/>
        {markers.map((marker, index) => marker && <span key={steps[index].key} className="planner-marker"
          style={{ left: `${marker.percent}%`, "--lane": marker.lane }}/>)}
      </div>
      <div className="planner-endpoints"><span>{start}</span><span>{end}</span></div>
    </div>
    <p className="planner-status" role="status">
      {state === "matched" && <Check size={16} aria-hidden="true"/>}{message}
    </p>
    <ol className="sr-only">{steps.map((step, index) => <li key={step.key}>
      Milestone {index + 1}: {values[index]}
    </li>)}</ol>
  </section>;
}

function timelineProgress(steps, days) {
  const duration = Number(days);
  const total = Number.isInteger(duration) && duration > 0 && duration <= 2147483647 ? duration : null;
  const deadlines = steps.map(step => {
    const day = Number(step.due_day);
    return Number.isInteger(day) && day > 0 && day <= 2147483647 ? day : null;
  });
  let completed = 0;
  let invalid = total == null && String(days).trim() !== "";
  let incomplete = false;
  for (const [index, day] of deadlines.entries()) {
    if (day == null) {
      if (String(steps[index].due_day).trim()) invalid = true;
      else incomplete = true;
    } else if (total != null) {
      if (day < completed || day > total) invalid = true;
      if (day <= total) completed = Math.max(completed, day);
    }
  }
  const matched = total != null && !invalid && !incomplete && deadlines.at(-1) === total;
  const state = invalid ? "invalid" : matched ? "matched" : "incomplete";
  let message = total == null ? "Set a positive whole number of delivery days." : `Final milestone must reach day ${total}.`;
  if (matched) message = "Timeline matched";
  else if (invalid && total != null) message = deadlines.some(day => day > total)
    ? `Deadlines cannot exceed day ${total}.` : "Use positive whole deadlines in order.";
  else if (incomplete && completed === total) message = "Fill in all milestone deadlines.";
  return { total, completed, state, message, positions: deadlines,
    values: deadlines.map(day => day == null ? "Unset" : `${day}d`) };
}

function budgetProgress(steps, amount) {
  const total = cents(amount);
  const allocations = steps.map(step => cents(step.amount));
  const cumulative = [];
  let completed = 0;
  let invalid = total == null && String(amount).trim() !== "";
  let incomplete = false;
  for (const [index, value] of allocations.entries()) {
    if (value == null) {
      if (String(steps[index].amount ?? "").trim()) invalid = true;
      else incomplete = true;
    } else completed += value;
    cumulative.push(value == null ? null : completed);
  }
  let message = "Set a nonnegative amount with up to two decimals.";
  let state = invalid ? "invalid" : "incomplete";
  if (total != null) {
    const remaining = total - completed;
    if (remaining < 0) {
      message = `${trackPrice(-remaining)} over budget.`;
      state = "invalid";
    } else if (invalid) message = "Use nonnegative amounts with up to two decimals.";
    else if (remaining > 0) message = `${trackPrice(remaining)} remaining to allocate.`;
    else if (incomplete) message = "Fill in all milestone allocations.";
    else {
      state = "matched";
      message = "Budget matched";
    }
  }
  return { total, completed, state, message, positions: cumulative,
    values: allocations.map(value => value == null ? "Unset" : trackPrice(value)) };
}

function MilestoneTracks({ steps, days, amount, hourly }) {
  const time = timelineProgress(steps, days);
  const budget = hourly ? null : budgetProgress(steps, amount);
  return <div className="planner-tracks">
    <Track title="Time (days)" icon={CalendarDays} start="Day 0" end={time.total == null ? "—" : `Day ${time.total}`}
      steps={steps} {...time}/>
    {budget && <Track title="Budget" icon={Coins} start="$0" end={budget.total == null ? "—" : trackPrice(budget.total)}
      steps={steps} {...budget}/>}
  </div>;
}

export default function ProposalEditor({ initial, hourly, label, busy, onSave, onCancel, workspace = false, blocked = false }) {
  const feedbackId = useId();
  const [scope, setScope] = useState(initial?.cover_letter ?? "");
  const [amount, setAmount] = useState(initial?.proposed_amount ?? "");
  const [days, setDays] = useState(initial?.estimated_days ?? "");
  const [steps, setSteps] = useState(() => initial?.milestones?.map(step => ({ ...step, key: crypto.randomUUID() })) ?? null);
  const [touched, setTouched] = useState(false);
  const single = [{ scope, due_day: days, amount }];
  const plan = steps ?? single;
  const terms = { cover_letter: scope, proposed_amount: String(amount), estimated_days: Number(days),
    milestones: plan.map(step => ({ scope: step.scope, due_day: Number(step.due_day),
      ...(hourly ? {} : { amount: String(step.amount ?? "") }) })) };
  const error = validate(terms, hourly);
  const allocated = plan.reduce((sum, step) => sum + (cents(step.amount) ?? 0), 0);
  const missingScope = steps?.findIndex(step => !step.scope.trim()) ?? -1;
  const coverLetterError = workspace && !scope.trim();
  const coverLetterFeedbackId = coverLetterError ? feedbackId + "-cover-letter" : undefined;
  const plannerNote = !steps ? (coverLetterError ? "" : error) :
    hourly && cents(amount) === null ? "Enter a nonnegative hourly rate with up to two decimal places." :
    missingScope >= 0 ? `Describe milestone ${missingScope + 1}.` : "";
  function change(index, field, value) {
    setSteps(steps.map((step, i) => i === index ? { ...step, [field]: value } : step));
  }
  return <form className="proposal-editor" aria-describedby={feedbackId} onChange={() => setTouched(true)} onSubmit={event => {
    event.preventDefault();
    setTouched(true);
    if (!error && !busy && !blocked) onSave(terms);
  }}>
    <fieldset disabled={busy}>
      <section className={workspace ? "creation-card creation-terms" : "proposal-editor-section"}>
      {workspace && <h2><SquarePen aria-hidden="true"/> Your proposal</h2>}
      <label className="field">Cover letter<textarea rows={3} required value={scope} onChange={e => setScope(e.target.value)}
        aria-invalid={coverLetterError || undefined} aria-describedby={coverLetterFeedbackId}/></label>
      {coverLetterError && <p id={coverLetterFeedbackId} className="proposal-feedback invalid creation-cover-feedback" role="status">
        Enter a cover letter describing the work.
      </p>}
      <div className="proposal-pair">
        <label className="field">{hourly ? "Hourly rate ($)" : "Proposed amount ($)"}<input type="number" step=".01" min="0" required value={amount} onChange={e => setAmount(e.target.value)} /></label>
        <label className="field">Estimated delivery (days)<input type="number" min="1" required value={days} onChange={e => setDays(e.target.value)} /></label>
      </div>
      </section>
      <section className={workspace ? "creation-card creation-planner" : "proposal-editor-section"}>
      {workspace ? <header><h2><Layers aria-hidden="true"/> Delivery milestones</h2>
        <p>Finish within the days shown, counted from the start of the contract.</p></header> : <h3>Delivery milestones</h3>}
      {workspace && steps && <MilestoneTracks steps={steps} days={days} amount={amount} hourly={hourly}/>}
      {workspace && <div id={feedbackId} role="status" className={!error && steps ? "planner-ready" : "planner-note"}>
        {error ? plannerNote : steps && <>
          <strong><CircleCheck size={19} aria-hidden="true"/> Plan ready</strong>{" "}
          <span>{plan.length} {plan.length === 1 ? "milestone" : "milestones"}</span>{" "}
          <span>{Number(days)} {Number(days) === 1 ? "day" : "days"}</span>{" "}
          {!hourly && <span>{trackPrice(cents(amount))} total</span>}
        </>}
      </div>}
      {!steps ? (workspace ? <p className="planner-info">
        <Info size={20} aria-hidden="true"/>
        <span>By default, your proposal includes one delivery. Divide the project into milestones to organize the work, timeline and budget.</span>
      </p> : <div className="proposal-block">
        <p>One delivery covering the full proposal{days ? ` on day ${days}` : ""}.</p>
        <Button variant="secondary" onClick={() => setSteps(single.map(step => ({ ...step, key: crypto.randomUUID() })))}>Customize milestones</Button>
      </div>) : steps.map((step, index) => <fieldset className="proposal-block" key={step.key}>
        <legend>Milestone {index + 1}</legend>
        <label className="field">Deliverable<textarea rows={2} required value={step.scope} onChange={e => change(index, "scope", e.target.value)} /></label>
        <div className="proposal-pair">
          <label className="field">{workspace ? "Finish within" : "Due day"}<input type="number" min="1" required value={step.due_day} onChange={e => change(index, "due_day", e.target.value)} /></label>
          {!hourly && <label className="field">Milestone amount ($)<input type="number" min="0" step=".01" required value={step.amount ?? ""} onChange={e => change(index, "amount", e.target.value)} /></label>}
        </div>
        {steps.length > 1 && <Button variant="ghost" icon={Trash2} aria-label={`Remove milestone ${index + 1}`} onClick={() => setSteps(steps.filter((_, i) => i !== index))}>Remove</Button>}
      </fieldset>)}
      <Button icon={Plus} variant="secondary" onClick={() => setSteps([
        ...(steps ?? single.map(step => ({ ...step, key: crypto.randomUUID() }))),
        { key: crypto.randomUUID(), scope: "", due_day: days, amount: "" },
      ])}>{workspace && !steps ? "Divide project into milestones" : "Add milestone"}</Button>
      {!workspace && !hourly && steps && <p className="allocation"><strong>{proposalPrice(allocated / 100)}</strong> allocated{cents(amount) !== null && <> of {proposalPrice(amount)}</>}</p>}
      {!workspace && <p id={feedbackId} className={error && touched ? "proposal-feedback invalid" : "muted proposal-feedback"} aria-live="polite">
        {error && touched ? error : "Due days are counted from the start of the contract."}
      </p>}
      </section>
      <div className="heading-actions"><Button variant="secondary" onClick={onCancel}>Cancel</Button><Button icon={workspace ? Send : undefined} type="submit" disabled={!!error || busy || blocked}>{busy ? "Saving…" : label}</Button></div>
    </fieldset>
  </form>;
}
