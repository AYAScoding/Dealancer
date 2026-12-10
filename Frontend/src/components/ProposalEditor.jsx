import { useId, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "./ui";
import { proposalPrice } from "../services/collections";

function cents(value) {
  const match = /^(\d{1,8})(?:\.(\d{1,2}))?$/.exec(String(value));
  return match ? Number(match[1]) * 100 + Number((match[2] || "").padEnd(2, "0")) : null;
}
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

export default function ProposalEditor({ initial, hourly, label, busy, onSave, onCancel }) {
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
  function change(index, field, value) {
    setSteps(steps.map((step, i) => i === index ? { ...step, [field]: value } : step));
  }
  return <form className="proposal-editor" aria-describedby={feedbackId} onChange={() => setTouched(true)} onSubmit={event => {
    event.preventDefault();
    setTouched(true);
    if (!error && !busy) onSave(terms);
  }}>
    <fieldset disabled={busy}>
      <label className="field">Cover letter<textarea rows={3} required value={scope} onChange={e => setScope(e.target.value)} /></label>
      <div className="proposal-pair">
        <label className="field">{hourly ? "Hourly rate ($)" : "Proposed amount ($)"}<input type="number" step=".01" min="0" required value={amount} onChange={e => setAmount(e.target.value)} /></label>
        <label className="field">Estimated delivery (days)<input type="number" min="1" required value={days} onChange={e => setDays(e.target.value)} /></label>
      </div>
      <h3>Delivery milestones</h3>
      {!steps ? <div className="proposal-block">
        <p>One delivery covering the full proposal{days ? ` on day ${days}` : ""}.</p>
        <Button variant="secondary" onClick={() => setSteps(single.map(step => ({ ...step, key: crypto.randomUUID() })))}>Customize milestones</Button>
      </div> : steps.map((step, index) => <fieldset className="proposal-block" key={step.key}>
        <legend>Milestone {index + 1}</legend>
        <label className="field">Deliverable<textarea rows={2} required value={step.scope} onChange={e => change(index, "scope", e.target.value)} /></label>
        <div className="proposal-pair">
          <label className="field">Due day<input type="number" min="1" required value={step.due_day} onChange={e => change(index, "due_day", e.target.value)} /></label>
          {!hourly && <label className="field">Milestone amount ($)<input type="number" min="0" step=".01" required value={step.amount ?? ""} onChange={e => change(index, "amount", e.target.value)} /></label>}
        </div>
        {steps.length > 1 && <Button variant="ghost" icon={Trash2} aria-label={`Remove milestone ${index + 1}`} onClick={() => setSteps(steps.filter((_, i) => i !== index))}>Remove</Button>}
      </fieldset>)}
      <Button icon={Plus} variant="secondary" onClick={() => setSteps([
        ...(steps ?? single.map(step => ({ ...step, key: crypto.randomUUID() }))),
        { key: crypto.randomUUID(), scope: "", due_day: days, amount: "" },
      ])}>Add milestone</Button>
      {!hourly && steps && <p className="allocation"><strong>{proposalPrice(allocated / 100)}</strong> allocated of {proposalPrice(amount)}</p>}
      <p id={feedbackId} className={touched && error ? "proposal-feedback invalid" : "muted proposal-feedback"} aria-live="polite">{touched && error ? error : "Due days are counted from the start of the contract."}</p>
      <div className="heading-actions"><Button variant="secondary" onClick={onCancel}>Cancel</Button><Button type="submit" disabled={!!error || busy}>{busy ? "Saving…" : label}</Button></div>
    </fieldset>
  </form>;
}
