import { useEffect, useRef, useState } from "react";
import { useParams, Link } from "react-router-dom";
import api from "../services/api";
import { Alert, LoadingState } from "../components/ui";

export default function VerifyEmail() {
  const { uid, token } = useParams();
  const [result, setResult] = useState(null);
  const hasRequested = useRef(false);

  useEffect(() => {
    if (!uid || !token || hasRequested.current) return;
    hasRequested.current = true;
    api.get(`/auth/verify-email/${uid}/${token}/`)
      .then(({ data }) => setResult({
        success: true,
        message: data.message || "Your email has been verified. You can now sign in.",
      }))
      .catch((error) => setResult({
        success: false,
        message: error.response?.data?.error || "This verification link is invalid, expired, or has already been used.",
      }));
  }, [uid, token]);

  const feedback = uid && token
    ? result
    : { success: false, message: "This verification link is missing information." };

  return (
    <main className="auth-centered">
      <section className="surface auth-panel">
        <h1>
          {feedback ? (feedback.success ? "Email verified" : "Email verification failed") : "Verify your email"}
        </h1>
        {feedback ? (
          <div className="account-transition">
            <Alert variant={feedback.success ? "success" : "error"}>{feedback.message}</Alert>
            {!feedback.success && (
              <Link className="button button-secondary" to="/register">Create an account</Link>
            )}
            <Link className="button button-primary" to="/login">
              {feedback.success ? "Sign in" : "Back to sign in"}
            </Link>
          </div>
        ) : (
          <LoadingState label="Verifying your email" />
        )}
        <p className="auth-support">
          <a href="mailto:support@dealancer.com" className="text-primary">Contact support</a>
        </p>
      </section>
    </main>
  );
}
