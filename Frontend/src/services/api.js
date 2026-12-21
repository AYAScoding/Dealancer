import axios from "axios";

const apiBase = import.meta.env.VITE_API_BASE_URL || "http://127.0.0.1:8000/api";
const api = axios.create({
  baseURL: apiBase,
  headers: { "Content-Type": "application/json" },
});
const noRefresh = ["/auth/login/", "/auth/2fa/confirm/", "/auth/token/refresh/", "/auth/logout/"];
let session = 0;
let refreshing;

export function changeApiSession() {
  session += 1;
  refreshing = undefined;
}

api.interceptors.request.use(config => {
  if (config.data instanceof FormData) config.headers.delete("Content-Type");
  if (config.session != null && config.session !== session) throw new axios.CanceledError();
  config.session = session;
  const token = localStorage.getItem("accessToken");
  if (token && !noRefresh.includes(config.url)) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

function refreshAccess() {
  if (refreshing) return refreshing;
  const generation = session;
  const refresh = localStorage.getItem("refreshToken");
  const promise = (async () => {
    try {
      if (!refresh) throw new Error("Session unavailable");
      const { data } = await axios.post(`${apiBase}/auth/token/refresh/`, { refresh }, { timeout: 10000 });
      if (generation !== session || refresh !== localStorage.getItem("refreshToken")) return;
      localStorage.setItem("accessToken", data.access);
      if (data.refresh) localStorage.setItem("refreshToken", data.refresh);
    } catch {
      if (generation !== session || refresh !== localStorage.getItem("refreshToken")) return;
      changeApiSession();
      localStorage.removeItem("accessToken");
      localStorage.removeItem("refreshToken");
      window.dispatchEvent(new Event("auth-expired"));
    }
  })();
  refreshing = promise;
  void promise.finally(() => { if (refreshing === promise) refreshing = undefined; });
  return promise;
}

api.interceptors.response.use(response => response, async error => {
  const request = error.config;
  if (error.response?.status !== 401 || !request || request._retry
      || request.signal?.aborted || request.session !== session || noRefresh.includes(request.url)) {
    throw error;
  }
  request._retry = true;
  const token = localStorage.getItem("accessToken");
  if (!token || request.headers.Authorization === `Bearer ${token}`) await refreshAccess();
  if (request.session !== session || request.signal?.aborted || !localStorage.getItem("accessToken")) throw error;
  return api(request);
});

export default api;
