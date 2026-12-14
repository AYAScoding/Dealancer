import { useEffect, useRef, useState } from "react";
import { ChevronRight, CloudUpload, Download, File, FileText, Image, Link2, LoaderCircle, PackageCheck, Plus, Send, X } from "lucide-react";
import api from "../services/api";
import { apiError } from "../services/collections";
import { Alert } from "./ui";

function safeLink(value) {
  try {
    const url = new URL(value);
    return /^https?:\/\//i.test(value) && !url.username && !url.password &&
      !value.includes("\\") && [...value].every(c => c.charCodeAt(0) >= 32);
  } catch { return false; }
}

function AttachmentRow({name, size, action, working, remove}) {
  const ext = name.includes(".") ? name.split(".").pop().toLowerCase() : "";
  const picture = ["jpg","jpeg","png"].includes(ext);
  const Icon = picture ? Image : ["pdf","txt"].includes(ext) ? FileText : File;
  const bytes = size >= 1048576 ? (size/1048576).toFixed(1)+" MiB" : size >= 1024 ? (size/1024).toFixed(1)+" KiB" : size+" B";
  return <div className="attachment-row">
    <span className={"file-icon "+(picture?"image":ext==="pdf"?"pdf":ext==="txt"?"txt":"")}><Icon size={20}/></span>
    <div><strong>{name}</strong><small>{ext.toUpperCase() || "File"}{size != null && " · "+bytes}</small></div>
    <button className="icon-button" disabled={working} type="button" aria-label={(remove?"Remove ":working?"Downloading ":"Download ")+name} onClick={action}>
      {remove ? <X size={17}/> : working ? <LoaderCircle size={18}/> : <Download size={18}/>}</button>
  </div>;
}

function DeliveryForm({previous, busy, submit}) {
  const [description, describe] = useState("");
  const [links, setLinks] = useState([""]);
  const picker = useRef(null);
  const [dragging, setDragging] = useState(false);
  const [files, setFiles] = useState([]);
  const [error, setError] = useState("");
  function choose(list) {
    const selected = [...files, ...list];
    if (selected.length > 5 || selected.some(f => !/\.(pdf|txt|png|jpe?g)$/i.test(f.name) || !f.size || f.size > 25*1024*1024)) {
      setError("Choose up to five nonempty PDF, TXT, PNG or JPEG files, up to 25 MB each.");
      return;
    }
    setError(""); setFiles(selected);
  }
  function send(event) {
    event.preventDefault();
    const urls = links.map(v=>v.trim()).filter(Boolean);
    if (!description.trim() || urls.length > 10 || urls.some(u=>u.length > 2048 || !safeLink(u))) {
      setError("Enter a description and up to ten HTTP(S) links without embedded credentials."); return;
    }
    const terms = {description:description.trim(),links:urls};
    if (previous) terms.previous_submission_id = previous.id;
    if (!files.length) return submit(terms);
    const form = new FormData();
    form.append("description", terms.description);
    if (previous) form.append("previous_submission_id",previous.id);
    urls.forEach(url=>form.append("links",url));
    files.forEach(file=>form.append("files",file));
    submit(form);
  }
  return <form className="delivery-form" onSubmit={send}><fieldset disabled={busy}>
    <legend><span className="delivery-title"><PackageCheck/> {previous ? "Resubmit your delivery" : "Submit your delivery"}</span></legend>
    <small>{previous ? "Describe how you addressed the revision feedback." : "Share your completed work with the client."}</small>
    <label>Delivery description<textarea required placeholder="Describe what you completed, how to review it and any important delivery notes…" maxLength={10000} value={description} onChange={e=>describe(e.target.value)}/></label>
    <strong className="delivery-links-label">Delivery links <small>(optional)</small></strong>
    {links.map((value,i)=><div className="delivery-url" key={i}><span className="delivery-url-field"><Link2 size={17}/>
      <input type="url" aria-label={"Delivery links "+(i+1)} placeholder="https://…" value={value}
        onChange={e=>setLinks(links.map((v,j)=>j===i?e.target.value:v))}/></span>
      {(links.length>1 || value) && <button type="button" className="icon-button" aria-label={"Remove link "+(i+1)} onClick={()=>setLinks(links.length===1?[""]:links.filter((_,j)=>j!==i))}><X size={16}/></button>}
      {i===links.length-1 && links.length<10 && <button type="button" className="cd-open" onClick={()=>setLinks([...links,""])}><Plus size={15}/> Add link</button>}</div>)}
    <strong>Private attachments</strong>
    <input hidden ref={picker} aria-label="Private attachments" type="file" multiple accept=".pdf,.txt,.png,.jpg,.jpeg" onChange={e=>{choose(e.target.files);e.target.value="";}}/>
    <div className={"delivery-drop"+(dragging?" over":"")} onDragOver={e=>{e.preventDefault();setDragging(!busy);}} onDragLeave={()=>setDragging(false)}
      onDrop={e=>{e.preventDefault();setDragging(false);if(!busy) choose(e.dataTransfer.files);}}>
      <CloudUpload size={30}/><div><strong>Drag and drop files here</strong><button className="cd-open" type="button" onClick={()=>picker.current.click()}>Browse files</button></div>
      <small>PDF, TXT, PNG or JPEG<br/>Up to 5 files · 25 MiB per file by default</small></div>
    <small aria-live="polite">{files.length} of 5 files selected</small>
    {files.map((f,i)=><AttachmentRow key={i} name={f.name} size={f.size} remove action={()=>setFiles(files.filter((_,j)=>i!==j))}/>)}
    {error && <Alert>{error}</Alert>}
    <button className="button button-primary"><Send size={16}/> {previous ? "Resubmit delivery" : "Submit delivery"}</button>
  </fieldset></form>;
}

function Version({submission:s, root, latest}) {
  const [error, setError] = useState("");
  const [downloading, setDownloading] = useState({});
  async function download(a) {
    setError(""); setDownloading(current=>({...current,[a.id]:true}));
    try {
      const {data} = await api.get(root+s.id+"/attachments/"+a.id+"/download/",{responseType:"blob"});
      const url = URL.createObjectURL(data);
      try {
        const link = document.createElement("a");
        link.href=url; link.download=a.filename; link.click();
      } finally {setTimeout(()=>URL.revokeObjectURL(url),1000);}
    } catch {setError("Download failed. Please try the attachment again.");}
    finally {setDownloading(current=>({...current,[a.id]:false}));}
  }
  const status = s.review ? (s.review.decision==="APPROVE"?"Approved":"Revision requested") : "Awaiting review";
  return <details className="delivery-version" open={latest}><summary><ChevronRight size={17}/>
    <strong>Version {s.version}{latest && " · Latest submission"}</strong><time dateTime={s.created_at}>{new Date(s.created_at).toLocaleString()}</time><small>{status}</small></summary>
    <p className="cw-copy">{s.description}</p>
    {s.attachments.length>0 && <section><h4>Attachments ({s.attachments.length})</h4>{s.attachments.map(a=><AttachmentRow key={a.id} name={a.filename} size={a.size} working={downloading[a.id]} action={()=>download(a)}/>)}</section>}
    {s.links.length>0 && <section><h4>Delivery links</h4>{s.links.map((u,i)=><div key={i}>{safeLink(u) ? <a href={u} target="_blank" rel="noopener noreferrer">{u}</a> : <span>Unsupported delivery link</span>}</div>)}</section>}
    {s.review && <section className="delivery-feedback"><strong>{s.review.comment ? "Review feedback" : status}</strong><small>{new Date(s.review.created_at).toLocaleString()}</small>{s.review.comment && <p className="cw-copy">{s.review.comment}</p>}</section>}
    {error && <Alert>{error}</Alert>}</details>;
}

export default function MilestoneDelivery({contract, milestone, user, frozen, final, refresh}) {
  const root = `/contracts/${contract.id}/milestones/${milestone.id}/submissions/`;
  const [history, setHistory] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [validation, setValidation] = useState("");
  const [decision, decide] = useState("");
  const [comment, explain] = useState("");
  useEffect(()=>{
    const controller = new AbortController();
    api.get(root,{signal:controller.signal}).then(({data})=>{
      if (!controller.signal.aborted) setHistory(data);
    }).catch(e=>{if (!controller.signal.aborted) setError(apiError(e));});
    return ()=>controller.abort();
  },[root]);
  async function more() {
    setBusy(true);
    try {
      const {data} = await api.get(history.next);
      setHistory({...data,results:[...history.results,...data.results]});
    } catch(e){setError(apiError(e));}
    finally{setBusy(false);}
  }
  async function mutate(path, body, success) {
    if(lock.current) return;
    lock.current=true; setBusy(true); setValidation("");
    try {await api.post(path,body);}
    catch(e){
      if (!e.response || e.response.status>=500 || e.response.status===409) {
        refresh(e.response?.status===409 ? "This milestone changed. Review the refreshed state before deciding again." :
          "The outcome was uncertain. Check the refreshed history before taking another action.");
      } else if (e.response.status === 400) {
        setValidation(apiError(e, "Check the delivery fields and selected files."));
      } else {setError(apiError(e));}
      return;
    } finally {lock.current=false;setBusy(false);}
    refresh(success);
  }
  if(error) return <Alert>{error} <button onClick={()=>refresh("")}>Reload delivery</button></Alert>;
  if(!history) return <p role="status">Loading delivery history…</p>;
  const latest = history.results[0];
  const active = contract.status==="ACTIVE" && !frozen;
  const assigned = user.id===contract.freelancer_id;
  const client = user.id===contract.client_id;
  const revised = milestone.status==="REVISION_REQUESTED" && latest?.review?.decision==="REQUEST_REVISION";
  const canSubmit = active && assigned && ((milestone.status==="OPEN" && !latest) || revised);
  const canReview = active && client && milestone.status==="SUBMITTED" && latest?.id && latest.review===null;
  return <section className="delivery">
    {revised && <p className="cw-context cw-copy"><strong>Revision requested</strong><br/>{latest.review.comment}</p>}
    {milestone.status==="SUBMITTED" && <p className="cw-context">{client ? "Awaiting your review" : "Awaiting client review"}</p>}
    {latest && <><h3>Submission history</h3>{history.results.map(s=><Version key={s.id} submission={s} root={root} latest={s.id===latest.id}/>)}
      {history.next && <button className="cd-open" disabled={busy} onClick={more}>Older submissions</button>}</>}
    {validation && <Alert>{validation}</Alert>}
    {canSubmit && <DeliveryForm previous={latest} busy={busy} submit={body=>mutate(root,body,"Delivery submitted.")}/>}
    {canReview && <div className="delivery-review">
      {decision ? <form onSubmit={e=>{e.preventDefault(); if(decision==="REQUEST_REVISION" && !comment.trim())return;
        mutate(root+latest.id+"/review/",{version:latest.version,decision,comment:comment.trim()},"Review recorded.");}}>
        {decision==="APPROVE" ? <p>Approve version {latest.version}? {final && "Approving this final milestone completes the contract and job."}</p> :
          <label>Revision feedback<textarea required maxLength={4000} value={comment} onChange={e=>explain(e.target.value)}/></label>}
        <button className="button button-primary" disabled={busy || (decision==="REQUEST_REVISION" && !comment.trim())}>{decision==="APPROVE"?"Confirm approval":"Send revision request"}</button>
        <button type="button" disabled={busy} onClick={()=>{decide("");explain("");}}>Go back</button>
      </form> : <><button className="button button-secondary" disabled={busy} onClick={()=>decide("REQUEST_REVISION")}>Request revision</button>
      <button className="button button-primary" disabled={busy} onClick={()=>decide("APPROVE")}>Approve milestone</button></>}
    </div>}
  </section>;
}
