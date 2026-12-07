import { useState, useContext } from "react";
import { Link, useNavigate, useLocation } from "react-router-dom";
import { AuthContext } from "../context/AuthContext";
import { Eye, EyeOff } from "lucide-react";
import { Alert, Button } from "../components/ui";
import OtpInput from "../components/OtpInput";

export default function Login() {
  const { login, confirmTwoFactor } = useContext(AuthContext);
  const navigate = useNavigate();
  const location = useLocation();

  // Read the success flag passed from ResetPassword after a successful reset
  const passwordResetSuccess = location.state?.passwordResetSuccess;

  const [formData, setFormData] = useState({ email: "", password: "" });
  const [error, setError] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [ephemeralToken, setEphemeralToken] = useState("");
  const [otp, setOtp] = useState("");

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");
    setIsLoading(true);

    const result = ephemeralToken
      ? await confirmTwoFactor(ephemeralToken, otp)
      : await login(formData.email, formData.password);

    if (result.requires_2fa) {
      setEphemeralToken(result.ephemeral_token);
      setFormData((previous) => ({ ...previous, password: "" }));
      setOtp("");
      setIsLoading(false);
      return;
    }
    if (result.expired) {
      setEphemeralToken("");
      setOtp("");
      setError(
        "Session expired. Sign in again to request a new code verification.",
      );
      setIsLoading(false);
      return;
    }

    if (result.success) {
      // Role-based redirect: CLIENT → client dashboard, FREELANCER → freelancer dashboard
      const role = result.user?.role;
      if (role === "CLIENT") {
        navigate("/client/dashboard");
      } else {
        const next = new URLSearchParams(location.search).get("next");
        navigate(
          next?.startsWith("/jobs") && !next.startsWith("//")
            ? next
            : "/freelancer/dashboard",
        );
      }
    } else {
      setError(result.message);
    }
    setIsLoading(false);
  };

  if (ephemeralToken)
    return (
      <main className="auth-centered">
        <section className="surface auth-panel account-transition">
          <h1>Verify your sign-in</h1>
          <p className="muted">
            Enter the six-digit code from your authenticator app.
          </p>
          {error && <Alert>{error}</Alert>}
          <form onSubmit={handleSubmit}>
            <OtpInput
              value={otp}
              onChange={setOtp}
              disabled={isLoading}
              error={Boolean(error)}
            />
            <Button type="submit" disabled={isLoading || otp.length !== 6}>
              {isLoading ? "Verifying..." : "Verify & sign in"}
            </Button>
            <Button
              variant="ghost"
              disabled={isLoading}
              onClick={() => {
                setEphemeralToken("");
                setOtp("");
                setError("");
              }}
            >
              Back to sign in
            </Button>
          </form>
        </section>
      </main>
    );

  return (
    <main className="min-h-screen flex flex-col justify-center sm:px-6 lg:px-8">
      <div className="sm:mx-auto sm:w-full sm:max-w-md">
        <h1 className="text-center">Sign in to Dealancer</h1>
        <p className="mt-2 text-center text-sm text-slate-600">
          Or{" "}
          <Link
            to="/register"
            className="font-medium text-primary hover:text-primary-dark"
          >
            create a new account
          </Link>
        </p>
      </div>

      <div className="mt-8 sm:mx-auto sm:w-full sm:max-w-md">
        <div className="auth-fields">
          <form className="space-y-5" onSubmit={handleSubmit}>
            {/* Post-reset success banner */}
            {passwordResetSuccess && (
              <Alert variant="success">
                Password reset successfully! Sign in with your new password.
              </Alert>
            )}

            {/* Error banner */}
            {error && <Alert>{error}</Alert>}

            {/* Email */}
            <div>
              <label
                htmlFor="login-email"
                className="block text-sm font-medium text-slate-700"
              >
                Email address
              </label>
              <div className="mt-1">
                <input
                  id="login-email"
                  autoComplete="email"
                  type="email"
                  required
                  value={formData.email}
                  onChange={(e) =>
                    setFormData({ ...formData, email: e.target.value })
                  }
                  className="appearance-none block w-full px-3 py-3 border border-slate-300 rounded-xl shadow-sm placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-primary focus:border-primary sm:text-sm bg-white/50 backdrop-blur-sm"
                />
              </div>
            </div>

            {/* Password with toggle and forgot link */}
            <div>
              <div className="flex items-center justify-between mb-1">
                <label
                  htmlFor="login-password"
                  className="block text-sm font-medium text-slate-700"
                >
                  Password
                </label>
                <Link
                  to="/forgot-password"
                  className="text-xs font-medium text-primary hover:text-primary-dark transition-colors"
                >
                  Forgot password?
                </Link>
              </div>
              <div className="relative mt-1">
                <input
                  id="login-password"
                  autoComplete="current-password"
                  type={showPassword ? "text" : "password"}
                  required
                  value={formData.password}
                  onChange={(e) =>
                    setFormData({ ...formData, password: e.target.value })
                  }
                  className="appearance-none block w-full px-3 py-3 pr-12 border border-slate-300 rounded-xl shadow-sm placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-primary focus:border-primary sm:text-sm bg-white/50 backdrop-blur-sm"
                />
                <button
                  type="button"
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  onClick={() => setShowPassword(!showPassword)}
                  className="registration-password-toggle absolute inset-y-0 right-0 flex items-center text-slate-400"
                >
                  {showPassword ? (
                    <EyeOff className="h-5 w-5" />
                  ) : (
                    <Eye className="h-5 w-5" />
                  )}
                </button>
              </div>
            </div>

            {/* Submit */}
            <div className="pt-1">
              <Button type="submit" className="w-full" disabled={isLoading}>
                {isLoading ? "Signing in..." : "Sign in"}
              </Button>
            </div>
          </form>
        </div>
      </div>
    </main>
  );
}
