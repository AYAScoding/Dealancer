import {
  BrowserRouter as Router,
  Routes,
  Route,
  Navigate,
} from "react-router-dom";
import { AuthProvider } from "./context/AuthContext";
import ProtectedRoute from "./components/ProtectedRoute";
import AppShell from "./components/AppShell";
import Brand from "./components/Brand";
import AuthContent from "./components/AuthContent";
import ThemeSelector from "./components/ThemeSelector";

// Page Imports
import LandingPage from "./pages/LandingPage";
import Login from "./pages/Login";
import Register from "./pages/Register";
import VerifyEmail from "./pages/VerifyEmail";
import ForgotPassword from "./pages/ForgotPassword";
import ResetPassword from "./pages/ResetPassword";
import ProposalWorkspace from "./pages/ProposalWorkspace";
import ProposalCreation from "./pages/ProposalCreation";
import ContractWorkspace from "./pages/ContractWorkspace";
import ClientDashboard from "./pages/ClientDashboard";
import FreelancerDashboard from "./pages/FreelancerDashboard";
import JobMarketplace from "./pages/JobMarketplace";
import JobDetail from "./pages/JobDetail";
import JobForm from "./pages/JobForm";
import TwoFactorSecurity from "./components/TwoFactorSecurity";
import Profile from "./pages/Profile";
import WorkspaceSection from "./pages/WorkspaceSection";
import Messages from "./pages/Messages";
import NotificationHistory from "./pages/NotificationHistory";

function App() {
  return (
    <Router>
      <AuthProvider>
        <Routes>
          {/* Public Routes */}
          <Route path="/" element={<LandingPage />} />
          <Route
            element={
              <div className="auth-layout">
                <header className="auth-header">
                  <Brand />
                  <ThemeSelector />
                </header>
                <div className="auth-frame">
                  <AuthContent />
                </div>
              </div>
            }
          >
            <Route path="/login" element={<Login />} />
            <Route path="/register" element={<Register />} />
            <Route path="/verify-email/:uid/:token" element={<VerifyEmail />} />
            <Route path="/forgot-password" element={<ForgotPassword />} />
            <Route path="/reset-password" element={<ResetPassword />} />
          </Route>

          {/* Client Only Routes */}
          <Route element={<AppShell />}>
            <Route element={<ProtectedRoute allowedRoles={["CLIENT"]} />}>
              <Route path="/client/settings" element={<><h1>Account settings</h1><TwoFactorSecurity /></>} />
              <Route path="/client/dashboard" element={<ClientDashboard />} />
              <Route
                path="/client/jobs/new"
                element={
                  <div className="legacy-page">
                    <JobForm />
                  </div>
                }
              />
            </Route>

            {/* Freelancer Only Routes */}
            <Route element={<ProtectedRoute allowedRoles={["FREELANCER"]} />}>
              <Route path="/freelancer/settings" element={<><h1>Account settings</h1><TwoFactorSecurity /></>} />
              <Route
                path="/freelancer/dashboard"
                element={<FreelancerDashboard />}
              />
              <Route path="/jobs" element={<JobMarketplace />} />
              <Route path="/jobs/:id/proposal/new" element={<ProposalCreation />} />
            </Route>

            {/* Shared Protected Routes */}
            <Route element={<ProtectedRoute />}>
              <Route path="/messages/:id?" element={<Messages />} />
              <Route path="/notifications" element={<NotificationHistory />} />
              {["search", "finances"].map(
                (section) => (
                  <Route
                    key={section}
                    path={`/${section}`}
                    element={<WorkspaceSection section={section} />}
                  />
                ),
              )}
              <Route
                path="/profile"
                element={
                  <div className="legacy-page">
                    <Profile />
                  </div>
                }
              />
              <Route path="/proposals/:id" element={<ProposalWorkspace/>}/>
              <Route path="/contracts/:id" element={<ContractWorkspace />} />
              <Route path="/jobs/:id" element={<JobDetail />} />
            </Route>
          </Route>

          {/* Fallback */}
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </AuthProvider>
    </Router>
  );
}

export default App;
