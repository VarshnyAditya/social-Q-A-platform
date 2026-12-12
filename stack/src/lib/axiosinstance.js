import axios from "axios";

const SESSION_INVALID_CODES = new Set([
  "ACCOUNT_BANNED",
  "TOKEN_REVOKED",
  "TOKEN_EXPIRED",
  "TOKEN_INVALID",
  "USER_NOT_FOUND",
]);

const axiosInstance = axios.create({
  baseURL: process.env.BACKEND_URL,
  headers: {
    "Content-Type": "application/json",
  },
});
axiosInstance.interceptors.request.use((req) => {
  if (typeof window !== "undefined") {
    const user = localStorage.getItem("user");
    if (user) {
      const token = JSON.parse(user).token;
      if (token) {
        req.headers.Authorization = `Bearer ${token}`;
      }
    }
  }
  return req;
});

// Feeds OfflineOverlay: a request that fails with no `error.response` at
// all never reached the server — that's a real connectivity failure, not
// a normal 4xx/5xx from the API, which should still just reject normally
// and be handled by whatever page made the call.
axiosInstance.interceptors.response.use(
  (response) => {
    if (typeof window !== "undefined") {
      window.dispatchEvent(new Event("app:online"));
    }
    return response;
  },
  (error) => {
    if (typeof window !== "undefined" && !error.response) {
      window.dispatchEvent(new Event("app:offline"));
    }
    // A 401 carrying one of these codes means the session itself is dead
    // (banned, revoked, expired, account deleted). That is different from a
    // 403 "you may not do this", which must NOT log the user out. Clear the
    // stored session and let AuthContext react.
    const code = error.response?.status === 401 ? error.response.data?.code : undefined;
    if (typeof window !== "undefined" && code && SESSION_INVALID_CODES.has(code)) {
      localStorage.removeItem("user");
      window.dispatchEvent(
        new CustomEvent("auth:session-invalid", {
          detail: { code, message: error.response.data?.message },
        })
      );
    }
    return Promise.reject(error);
  }
);

export default axiosInstance;