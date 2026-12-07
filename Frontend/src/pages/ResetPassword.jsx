import { useState } from "react";
import { useSearchParams, useNavigate, Link } from "react-router-dom";
import api from "../services/api";
import { Eye, EyeOff } from "lucide-react";
import { Alert, Button } from "../components/ui";

// Reusable password input with toggle — same as in Register.jsx
function PasswordInput({ id, label, value, onChange }) {
  const [show, setShow] = useState(false);
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium text-slate-700">
        {label}
      </label>
      <div className="mt-1 relative">
        <input
          id={id}
          type={show ? "text" : "password"}
          autoComplete="new-password"
          required
          value={value}
          onChange={onChange}
          className="block w-full px-3 py-3 pr-12 border border-slate-300 rounded-xl shadow-sm placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-primary focus:border-primary sm:text-sm bg-white/50 backdrop-blur-sm"
        />
        <button
          type="button"
          aria-label={`${show ? "Hide" : "Show"} ${label.toLowerCase()}`}
          aria-controls={id}
          onClick={() => setShow((s) => !s)}
          className="registration-password-toggle absolute inset-y-0 right-0 flex items-center text-slate-400"
        >
          {show ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
        </button>
      </div>
    </div>
  );
}

export default function ResetPassword() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  // Extract uid and token from query string: /reset-password?uid=xxx&token=yyy
  const uid = searchParams.get("uid");
  const token = searchParams.get("token");

  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [status, setStatus] = useState("idle");
  const [message, setMessage] = useState("");

  const handleSubmit = async (e) => {
    e.preventDefault();

    if (newPassword !== confirmPassword) {
      setStatus("error");
      setMessage("Passwords do not match. Please try again.");
      return;
    }

    setStatus("loading");
    setMessage("");

    try {
      await api.post("/auth/password-reset/confirm/", {
        uid,
        token,
        new_password: newPassword,
        confirm_password: confirmPassword,
      });

      navigate("/login", { state: { passwordResetSuccess: true } });
    } catch (err) {
      setStatus("error");
      const data = err.response?.data;
      // DRF can return errors under different keys
      const errMsg =
        data?.detail ||
        data?.non_field_errors?.[0] ||
        Object.values(data || {}).flat()[0] ||
        "Something went wrong. The link may have expired.";
      setMessage(errMsg);
    }
  };

  // --- Invalid Link State (no uid/token) ---
  if (!uid || !token) {
    return (
      <main className="auth-centered">
        <section className="surface auth-panel">
          <h1>Invalid reset link</h1>
          <Alert>This reset link is missing information. Request a new link to continue.</Alert>
          <Link
            to="/forgot-password"
            className="button button-primary"
          >
            Request a New Link
          </Link>
        </section>
      </main>
    );
  }

  // --- Main Reset Form ---
  return (
    <main className="min-h-screen flex flex-col justify-center sm:px-6 lg:px-8">
      <div className="sm:mx-auto sm:w-full sm:max-w-md">
        <h1 className="text-center">Set a new password</h1>
        <p className="mt-2 text-center text-sm text-slate-600">
          Choose a strong password for your Dealancer account.
        </p>
      </div>

      <div className="mt-8 sm:mx-auto sm:w-full sm:max-w-md">
        <div className="glass py-8 px-4 sm:rounded-2xl sm:px-10">
          <form className="space-y-5" onSubmit={handleSubmit}>
            {/* Error banner */}
            {status === "error" && <Alert>{message}</Alert>}

            <PasswordInput
              id="new-password"
              label="New Password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
            />

            <div>
              <PasswordInput
                id="confirm-new-password"
                label="Confirm New Password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
              />
              {/* Live match indicator */}
              {confirmPassword && newPassword !== confirmPassword && (
                <p className="mt-1 text-xs text-red-500 font-medium">Passwords don't match yet.</p>
              )}
              {confirmPassword && newPassword === confirmPassword && (
                <p className="mt-1 text-xs text-green-600 font-medium">✓ Passwords match!</p>
              )}
            </div>

            <Button type="submit" className="w-full" disabled={status === "loading"}>
              {status === "loading" ? "Resetting..." : "Reset Password"}
            </Button>

            <p className="text-center text-sm text-slate-500">
              Remembered it?{" "}
              <Link to="/login" className="text-primary hover:text-primary-dark font-medium">
                Sign in
              </Link>
            </p>
          </form>
        </div>
      </div>
    </main>
  );
}
