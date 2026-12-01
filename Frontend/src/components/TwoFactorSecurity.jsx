import { useEffect, useState } from "react";
import { Check, Copy, Shield, ShieldCheck } from "lucide-react";
import api from "../services/api";
import { accountError } from "../services/accountErrors";
import { Alert, Button, Card, LoadingState } from "./ui";
import OtpInput from "./OtpInput";

export default function TwoFactorSecurity() {
  const [state, setState] = useState("loading");
  const [setup, setSetup] = useState(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [copied, setCopied] = useState(false);
  const [serverTime, setServerTime] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    api
      .get("/auth/2fa/status/", { signal: controller.signal })
      .then(({ data }) =>
        setState(data.is_2fa_enabled ? "enabled" : "disabled"),
      )
      .catch((err) => {
        if (!controller.signal.aborted) {
          setError(accountError(err));
          setState("error");
        }
      });
    return () => controller.abort();
  }, []);
  async function retry() {
    setBusy(true);
    setError("");
    try {
      const { data } = await api.get("/auth/2fa/status/");
      setState(data.is_2fa_enabled ? "enabled" : "disabled");
    } catch (err) {
      setError(accountError(err));
    } finally {
      setBusy(false);
    }
  }
  async function start(restart = false) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const { data } = await api.post("/auth/2fa/setup/", { restart });
      setSetup(data);
      setState("scan");
      setCode("");
      setCopied(false);
      setServerTime("");
    } catch (err) {
      setError(accountError(err));
    } finally {
      setBusy(false);
    }
  }
  async function confirm(event) {
    event.preventDefault();
    if (code.length !== 6) return;
    setBusy(true);
    setError("");
    const disabling = state === "disable";
    try {
      await api.post(`/auth/2fa/${disabling ? "disable" : "verify-setup"}/`, {
        otp_code: code,
        ...(!disabling && setup?.setup_id ? { setup_id: setup.setup_id } : {}),
      });
      setState(disabling ? "disabled" : "enabled");
      setSetup(null);
      setCode("");
      setNotice(
        disabling
          ? "Two-factor authentication has been disabled."
          : "Two-factor authentication is now active. Keep access to your authenticator app.",
      );
    } catch (err) {
      setError(accountError(err));
      setServerTime(err.response?.data?.server_time || "");
    } finally {
      setBusy(false);
    }
  }
  async function copySecret() {
    try {
      await navigator.clipboard.writeText(setup.secret);
      setCopied(true);
    } catch {
      setError(
        "Copy is unavailable. Select the setup key and copy it manually.",
      );
    }
  }
  function cancel() {
    setState(state === "disable" ? "enabled" : "disabled");
    setSetup(null);
    setCode("");
    setError("");
  }
  return (
    <Card className="security-card" aria-labelledby="security-title">
      <div className="security-heading">
        {state === "enabled" || state === "disable" ? (
          <ShieldCheck className="security-active" size={25} />
        ) : (
          <Shield size={25} />
        )}
        <div>
          <h2 id="security-title">Security</h2>
          <p className="muted">Two-factor authentication</p>
        </div>
      </div>
      {error && <Alert>{error}</Alert>}
      {notice && <Alert variant="success">{notice}</Alert>}
      <div key={state} className="account-transition">
        {state === "loading" && (
          <LoadingState label="Checking security settings" />
        )}
        {state === "error" && (
          <Button variant="secondary" disabled={busy} onClick={retry}>
            Retry
          </Button>
        )}
        {state === "disabled" && (
          <>
            <p>
              Add a second sign-in step with Google Authenticator or another
              authenticator app.
            </p>
            <Button disabled={busy} onClick={() => start()}>
              {busy ? "Preparing setup..." : "Enable 2FA"}
            </Button>
          </>
        )}
        {state === "scan" && setup && (
          <>
            <p className="eyebrow">Step 1 of 2</p>
            <h3>Connect your authenticator</h3>
            <p>
              Scan this QR code in your authenticator app. Keep the setup key
              private.
            </p>
            {setup.account_name && (
              <p>
                Authenticator entry: <strong>{setup.account_name}</strong>
              </p>
            )}
            <img
              className="totp-qr"
              src={`data:image/png;base64,${setup.qr_code}`}
              alt="Scan to add your Dealancer account to your authenticator"
            />
            <details>
              <summary>Cannot scan? Enter the setup key manually</summary>
              <div className="secret-row">
                <code>{setup.secret}</code>
                <Button
                  variant="ghost"
                  icon={copied ? Check : Copy}
                  aria-label="Copy setup key"
                  title="Copy setup key"
                  onClick={copySecret}
                />
              </div>
              {copied && <p role="status">Setup key copied.</p>}
            </details>
            <div className="heading-actions">
              <Button variant="secondary" onClick={cancel}>
                Cancel setup
              </Button>
              <Button
                onClick={() => {
                  setError("");
                  setState("verify");
                }}
              >
                Continue
              </Button>
            </div>
          </>
        )}
        {state === "enabled" && (
          <>
            <p>
              Your account is protected. A code from your authenticator is
              required when you sign in.
            </p>
            {state === "verify" && setup?.account_name && (
              <p>
                Use the code for <strong>{setup.account_name}</strong>.
              </p>
            )}
            <Button
              variant="secondary"
              onClick={() => {
                setState("disable");
                setNotice("");
                setError("");
              }}
            >
              Disable 2FA
            </Button>
          </>
        )}
        {(state === "verify" || state === "disable") && (
          <form onSubmit={confirm}>
            <p className="eyebrow">
              {state === "verify" ? "Step 2 of 2" : "Confirm your identity"}
            </p>
            <h3>
              {state === "verify"
                ? "Confirm your authenticator"
                : "Disable two-factor authentication?"}
            </h3>
            <p>
              {state === "verify"
                ? "Enter the six-digit code shown in your authenticator app."
                : "Enter a current code. Future sign-ins will only require your password."}
            </p>
            <OtpInput
              value={code}
              onChange={setCode}
              disabled={busy}
              error={Boolean(error)}
            />
            {error && state === "verify" && (
              <div>
                <p className="muted">
                  Use the Dealancer entry from this setup. If you scanned an
                  older QR code, select Back and scan the current one, then use
                  the new entry. Enable automatic date and time on your phone
                  and computer. If the displayed hour is wrong, correct the
                  timezone instead of manually changing the clock, then try a
                  fresh code.
                </p>
                {serverTime && (
                  <p className="muted">
                    Server time at this attempt (UTC):{" "}
                    {new Date(serverTime)
                      .toISOString()
                      .replace("T", " ")
                      .slice(0, 19)}
                    . Compare this with your phone's UTC time.
                  </p>
                )}
                <Button
                  variant="secondary"
                  disabled={busy}
                  onClick={() => start(true)}
                >
                  Start fresh with a new QR code
                </Button>
              </div>
            )}
            <div className="heading-actions">
              <Button
                variant="secondary"
                disabled={busy}
                onClick={
                  state === "verify"
                    ? () => {
                        setState("scan");
                        setCode("");
                        setError("");
                      }
                    : cancel
                }
              >
                {state === "verify" ? "Back" : "Cancel"}
              </Button>
              <Button type="submit" disabled={busy || code.length !== 6}>
                {busy
                  ? "Verifying..."
                  : state === "verify"
                    ? "Activate 2FA"
                    : "Confirm disable"}
              </Button>
            </div>
          </form>
        )}
      </div>
    </Card>
  );
}
