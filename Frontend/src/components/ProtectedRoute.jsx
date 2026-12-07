import { useContext } from "react";
import { Navigate, Outlet, useLocation } from "react-router-dom";
import { AuthContext } from "../context/AuthContext";
import { LoadingState } from "./ui";

const ProtectedRoute = ({ allowedRoles }) => {
  const { user, loading } = useContext(AuthContext);
  const location = useLocation();

  if (loading) {
    return <LoadingState />;
  }

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  // Enforce profile completion before interacting with jobs, bids, or dashboards
  if (!user.is_profile_complete && location.pathname !== "/profile") {
    return <Navigate to="/profile" replace state={{ from: location, mustComplete: true }} />;
  }

  if (allowedRoles && !allowedRoles.includes(user.role)) {
    // If user's role isn't allowed, send them to their respective dashboard
    const redirectPath = user.role === "FREELANCER" ? "/freelancer/dashboard" : "/client/dashboard";
    return <Navigate to={redirectPath} replace />;
  }

  return <Outlet />;
};

export default ProtectedRoute;

