import { useState } from "react";
import { Link } from "react-router-dom";
import api from "../services/api";
import { ArrowLeft } from "lucide-react";
import { Alert, Button } from "../components/ui";

export default function ForgotPassword() {
  const [email, setEmail] = useState("");
  const [status, setStatus] = useState("idle"); // idle | loading | success | error
  const [message, setMessage] = useState("");

  const handleSubmit = async (e) => {
    e.preventDefault();
    setStatus("loading");
    setMessage("");

    try {
      const res = await api.post("/auth/password-reset/", { email });
      // Backend always returns 200 (anti-enumeration) — treat any success as sent
      setStatus("success");
      setMessage(res.data.detail || "If this email exists, a reset link has been sent.");
    } catch (err) {
      setStatus("error");
      setMessage(
        err.response?.data?.email?.[0] ||
        err.response?.data?.detail ||
        "Something went wrong. Please try again."
      );
    }
  };

  return (
    <main className="min-h-screen flex flex-col justify-center sm:px-6 lg:px-8">
      <div className="sm:mx-auto sm:w-full sm:max-w-md">
        <Link
          to="/login"
          className="flex items-center justify-center gap-2 text-sm text-slate-500 hover:text-slate-900 mb-6 transition-colors"
        >
          <ArrowLeft className="w-4 h-4" /> Back to Login
        </Link>

        <h1 className="text-center">
          {status === "success" ? "Check your inbox" : "Reset your password"}
        </h1>
        {status !== "success" && (
          <p className="mt-2 text-center text-sm text-slate-600">
            Enter the email address you use for Dealancer.
          </p>
        )}
      </div>

      <div className="mt-8 sm:mx-auto sm:w-full sm:max-w-md">
        <div className="glass py-8 px-4 sm:rounded-2xl sm:px-10">
          {status === "success" ? (
            <div className="flex flex-col items-center text-center space-y-4">
              <Alert variant="success">{message}</Alert>
              <Link
                to="/login"
                className="button button-primary"
              >
                Return to Login
              </Link>
            </div>
          ) : (
            <form className="space-y-5" onSubmit={handleSubmit}>
              {status === "error" && <Alert>{message}</Alert>}

              <div>
                <label htmlFor="reset-email" className="block text-sm font-medium text-slate-700">
                  Email Address
                </label>
                <div className="mt-1">
                  <input
                    id="reset-email"
                    type="email"
                    autoComplete="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="block w-full px-3 py-3 border border-slate-300 rounded-xl shadow-sm placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-primary focus:border-primary sm:text-sm bg-white/50 backdrop-blur-sm"
                  />
                </div>
              </div>

              <Button type="submit" className="w-full" disabled={status === "loading"}>
                {status === "loading" ? "Sending..." : "Send Reset Link"}
              </Button>
            </form>
          )}
        </div>
      </div>
    </main>
  );
}
