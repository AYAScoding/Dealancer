import { useRef, useState } from "react";
import { CloudUpload, Download, File, FileText, Image, LoaderCircle, X } from "lucide-react";
import api from "../services/api";
import { Alert } from "./ui";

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

export function AttachmentPicker({files, setFiles, busy, setError}) {
  const picker = useRef(null);
  const [dragging, setDragging] = useState(false);
  function choose(list) {
    const selected = [...files, ...list];
    if (selected.length > 5 || selected.some(f => !/\.(pdf|txt|png|jpe?g)$/i.test(f.name) || !f.size || f.size > 25*1024*1024)) {
      setError("Choose up to five nonempty PDF, TXT, PNG or JPEG files, up to 25 MB each.");
      return;
    }
    setError(""); setFiles(selected);
  }
  return <>
    <strong>Private attachments</strong>
    <input hidden ref={picker} aria-label="Private attachments" type="file" multiple accept=".pdf,.txt,.png,.jpg,.jpeg" onChange={e=>{choose(e.target.files);e.target.value="";}}/>
    <div className={"delivery-drop"+(dragging?" over":"")} onDragOver={e=>{e.preventDefault();setDragging(!busy);}} onDragLeave={()=>setDragging(false)}
      onDrop={e=>{e.preventDefault();setDragging(false);if(!busy) choose(e.dataTransfer.files);}}>
      <CloudUpload size={30}/><div><strong>Drag and drop files here</strong><button className="cd-open" type="button" onClick={()=>picker.current.click()}>Browse files</button></div>
      <small>PDF, TXT, PNG or JPEG<br/>Up to 5 files · 25 MiB per file by default</small></div>
    <small aria-live="polite">{files.length} of 5 files selected</small>
    {files.map((f,i)=><AttachmentRow key={i} name={f.name} size={f.size} remove action={()=>setFiles(files.filter((_,j)=>i!==j))}/>)}
  </>;
}

export function PrivateDownloads({root, attachments}) {
  const [error, setError] = useState("");
  const [downloading, setDownloading] = useState({});
  async function download(a) {
    setError(""); setDownloading(current=>({...current,[a.id]:true}));
    try {
      const {data} = await api.get(root+a.id+"/download/",{responseType:"blob"});
      const url = URL.createObjectURL(data);
      try {
        const link = document.createElement("a");
        link.href=url; link.download=a.filename; link.click();
      } finally {setTimeout(()=>URL.revokeObjectURL(url),1000);}
    } catch {setError("Download failed. Please try the attachment again.");}
    finally {setDownloading(current=>({...current,[a.id]:false}));}
  }
  return <>{attachments.map(a=><AttachmentRow key={a.id} name={a.filename} size={a.size} working={downloading[a.id]} action={()=>download(a)}/>)}{error && <Alert>{error}</Alert>}</>;
}
