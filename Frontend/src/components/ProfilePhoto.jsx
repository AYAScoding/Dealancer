import { useEffect, useRef, useState } from "react";
import { Upload, User } from "lucide-react";
import api from "../services/api";
import { accountError } from "../services/accountErrors";
import { Alert, Button } from "./ui";

export default function ProfilePhoto({ photo, onSaved, disabled = false, onBusyChange }) {
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [broken, setBroken] = useState("");
  const input = useRef(null);
  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview);
    },
    [preview],
  );
  function choose(event) {
    const selected = event.target.files?.[0];
    event.target.value = "";
    if (!selected) return;
    setError("");
    setNotice("");
    setFile(null);
    setPreview("");
    if (
      !/\.(jpe?g|png)$/i.test(selected.name) ||
      (selected.type && !["image/jpeg", "image/png"].includes(selected.type))
    ) {
      setError(
        "Choose a JPG or PNG photo. Other file types are not supported.",
      );
      return;
    }
    if (selected.size > 2 * 1024 * 1024) {
      setError("This photo is too large. Choose a file no larger than 2 MB.");
      return;
    }
    if (!selected.size) {
      setError("This file is empty. Choose another photo.");
      return;
    }
    setFile(selected);
    setPreview(URL.createObjectURL(selected));
    setBroken("");
  }
  async function save() {
    if (busy || disabled || !file) return;
    setBusy(true);
    onBusyChange?.(true);
    setError("");
    setNotice("");
    const data = new FormData();
    data.append("photo", file);
    try {
      const response = await api.patch("/auth/me/profile/", data, {
        headers: { "Content-Type": undefined },
      });
      onSaved(response.data.photo || "");
      setFile(null);
      setPreview("");
      setNotice("Profile photo updated.");
    } catch (err) {
      setError(
        accountError(err, "Your photo could not be saved. Please try again."),
      );
    } finally {
      setBusy(false);
      onBusyChange?.(false);
    }
  }
  const source = preview || photo;
  return (
    <section className="photo-section" aria-labelledby="photo-title">
      <div className="photo-layout">
        <div className="photo-avatar">
          {source && broken !== source ? (
            <img
              src={source}
              alt="Profile photo"
              onError={() => {
                setBroken(source);
                setError(
                  preview
                    ? "This photo cannot be previewed. Choose a different JPG or PNG."
                    : "Your saved photo could not load. Try refreshing or uploading a new photo.",
                );
              }}
            />
          ) : (
            <User size={36} />
          )}
        </div>
        <div className="photo-controls">
          <h3 id="photo-title">Profile photo</h3>
          <p className="muted">JPG or PNG, up to 2 MB.</p>
          <input
            ref={input}
            className="sr-only"
            type="file"
            accept=".jpg,.jpeg,.png,image/jpeg,image/png"
            aria-label="Upload profile photo"
            onChange={choose}
            disabled={busy || disabled}
            tabIndex={-1}
          />
          <div className="heading-actions">
            <Button
              variant="secondary"
              icon={Upload}
              onClick={() => input.current.click()}
              disabled={busy || disabled}
            >
              {source ? "Change photo" : "Choose photo"}
            </Button>
            {file && (
              <>
                <Button onClick={save} disabled={busy || disabled || broken === preview}>
                  {busy ? "Uploading..." : "Save photo"}
                </Button>
                <Button
                  variant="ghost"
                  disabled={busy}
                  onClick={() => {
                    setFile(null);
                    setPreview("");
                    setError("");
                    setNotice("");
                  }}
                >
                  Cancel
                </Button>
              </>
            )}
          </div>
          {file && (
            <p className="photo-filename">{file.name} · Ready to upload</p>
          )}
        </div>
      </div>
      {error && <Alert>{error}</Alert>}
      {notice && <Alert variant="success">{notice}</Alert>}
    </section>
  );
}
