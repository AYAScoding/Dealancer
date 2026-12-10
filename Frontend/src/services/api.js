import axios from "axios";

// Default configuration for the axios instance
const apiBase = import.meta.env.VITE_API_BASE_URL || "http://127.0.0.1:8000/api";
const api = axios.create({
  baseURL: apiBase,
  headers: {
    "Content-Type": "application/json",
  },
});

// Attach the access token to requests
api.interceptors.request.use(
  (config) => {
    if (config.data instanceof FormData) config.headers.delete("Content-Type");
    const token = localStorage.getItem("accessToken");
    if (token && !["/auth/login/", "/auth/2fa/confirm/"].includes(config.url)) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error) => {
    return Promise.reject(error);
  },
);

// Capture 401s, attempt to refresh the token, and replay the request
api.interceptors.response.use(
  (response) => {
    return response;
  },
  async (error) => {
    const originalRequest = error.config;

    // Avoid infinite loops if the refresh point itself fails
    if (
      error.response &&
      error.response.status === 401 &&
      !originalRequest._retry &&
      originalRequest.url !== "/auth/token/refresh/" &&
      !["/auth/login/", "/auth/2fa/confirm/"].includes(originalRequest.url)
    ) {
      originalRequest._retry = true;

      const refreshToken = localStorage.getItem("refreshToken");
      if (refreshToken) {
        try {
          const response = await axios.post(
            `${apiBase}/auth/token/refresh/`,
            {
              refresh: refreshToken,
            },
          );

          // Store the new token
          const newAccessToken = response.data.access;
          localStorage.setItem("accessToken", newAccessToken);
          if (response.data.refresh)
            localStorage.setItem("refreshToken", response.data.refresh);

          // Update the failed request and retry it
          originalRequest.headers.Authorization = `Bearer ${newAccessToken}`;
          return api(originalRequest);
        } catch (refreshError) {
          // Refresh token expired or is invalid
          console.error("Refresh token failed", refreshError);
          localStorage.removeItem("accessToken");
          localStorage.removeItem("refreshToken");
          window.dispatchEvent(new Event("auth-expired")); // Custom event for AuthContext to pick up
        }
      } else {
        // No refresh token found, force clear
        localStorage.removeItem("accessToken");
      }
    }

    return Promise.reject(error);
  },
);

export default api;
