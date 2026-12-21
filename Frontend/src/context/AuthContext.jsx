import { createContext, useState, useEffect } from "react";
import api, { changeApiSession } from "../services/api";
import { accountError } from "../services/accountErrors";

// The context and provider share this module for existing consumers.
// eslint-disable-next-line react-refresh/only-export-components
export const AuthContext = createContext();

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  // Initialize Auth state on mount
  useEffect(() => {
    const initAuth = async () => {
      const token = localStorage.getItem("accessToken");
      if (token) {
        try {
          const res = await api.get("/auth/me/");
          setUser(res.data);
        } catch {
          console.error("Failed to fetch user, token likely expired/invalid.");
          setUser(null);
        }
      }
      setLoading(false);
    };

    initAuth();

    // Listen for custom token expiry event from axios interceptor
    const handleAuthExpired = () => {
      setUser(null);
    };
    window.addEventListener("auth-expired", handleAuthExpired);

    return () => window.removeEventListener("auth-expired", handleAuthExpired);
  }, []);

  const finishLogin = ({ user, tokens }) => {
    if (!user || !tokens?.access || !tokens?.refresh)
      throw new Error("Invalid login response");
    changeApiSession();
    localStorage.setItem("accessToken", tokens.access);
    localStorage.setItem("refreshToken", tokens.refresh);
    setUser(user);
    return { success: true, user };
  };

  const confirmTwoFactor = async (ephemeral_token, otp_code) => {
    try {
      const { data } = await api.post("/auth/2fa/confirm/", {
        ephemeral_token,
        otp_code,
      });
      return finishLogin(data);
    } catch (error) {
      return {
        success: false,
        message: accountError(error),
        expired:
          error.response?.data?.code === "session_expired" ||
          error.response?.data?.detail === "Session expired.",
      };
    }
  };

  const login = async (email, password) => {
    try {
      const res = await api.post("/auth/login/", { email, password });
      if (res.data.requires_2fa)
        return {
          requires_2fa: true,
          ephemeral_token: res.data.ephemeral_token,
        };
      return finishLogin(res.data);
    } catch (error) {
      return {
        success: false,
        message: accountError(error, "Unable to sign in. Please try again."),
      };
    }
  };

  const register = async (userData) => {
    try {
      await api.post("/auth/register/", userData);
      return { success: true };
    } catch (error) {
      // Return custom validation errors mapped from DRF
      let message = "Registration failed.";
      if (error.response?.data) {
        message = Object.values(error.response.data).flat()[0] || message;
      }
      return { success: false, message };
    }
  };

  const logout = async () => {
    const refreshToken = localStorage.getItem("refreshToken");
    const accessToken = localStorage.getItem("accessToken");
    changeApiSession();
    localStorage.removeItem("accessToken");
    localStorage.removeItem("refreshToken");
    setUser(null);
    if (refreshToken && accessToken) {
      try {
        await api.post("/auth/logout/", { refresh: refreshToken }, {
          headers: { Authorization: `Bearer ${accessToken}` },
        });
      } catch {
        console.error("Logout API failed, forcing local logout.");
      }
    }
  };

  const refreshUser = async () => {
    const token = localStorage.getItem("accessToken");
    if (token) {
      try {
        const res = await api.get("/auth/me/");
        setUser(res.data);
        return res.data;
      } catch {
        console.error("Failed to fetch user during refresh.");
      }
    }
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        login,
        confirmTwoFactor,
        register,
        logout,
        refreshUser,
        setUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};
