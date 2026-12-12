import { useState, useEffect } from "react";
import { createContext } from "react";
import axiosInstance from "./axiosinstance";
import { toast } from "react-toastify";
import { useContext } from "react";
const AuthContext = createContext();

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [loading, setloading] = useState(false);
  const [error, seterror] = useState(null);

  useEffect(() => {
    const stored = localStorage.getItem("user");
    if (stored) setUser(JSON.parse(stored));
  }, []);

  // The axios interceptor fires this when the server says the session is
  // no longer valid (banned / revoked / expired). Drop the in-memory user so
  // the UI falls back to the logged-out state, and tell the person why.
  useEffect(() => {
    const onSessionInvalid = (event) => {
      setUser(null);
      toast.error(event.detail?.message || "Your session has ended. Please log in again.", {
        toastId: "session-invalid",
      });
    };
    window.addEventListener("auth:session-invalid", onSessionInvalid);
    return () => window.removeEventListener("auth:session-invalid", onSessionInvalid);
  }, []);

  // Online/offline: ping the backend every 20s while logged in so other
  // users can see this account as "online" (see server/utils/onlineStatus.js
  // for how the threshold is applied). No websockets — just a heartbeat.
  useEffect(() => {
    if (!user) return;
    const HEARTBEAT_INTERVAL_MS = 20000;
    const ping = () => {
      axiosInstance.patch("/user/heartbeat").catch(() => {
        // silent — a missed heartbeat just means the user briefly shows offline
      });
    };
    ping();
    const interval = setInterval(ping, HEARTBEAT_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [user?._id]);

  const Signup = async ({ name, email, password, phone }) => {
    setloading(true);
    seterror(null);
    try {
      const res = await axiosInstance.post("/user/signup", {
        name,
        email,
        password,
        phone,
      });
      const { data, token } = res.data;
      localStorage.setItem("user", JSON.stringify({...data,token}));
      setUser(data);
      toast.success("Signup Successful");
    } catch (error) {
      const msg = error.response?.data.message || "Signup failed";
      seterror(msg);
      toast.error(msg);
    } finally {
      setloading(false);
    }
  };
  const Login = async ({ email, password }) => {
    setloading(true);
    seterror(null);
    try {
      const res = await axiosInstance.post("/user/login", {
        email,
        password,
      });

      const { data, token } = res.data;
      localStorage.setItem("user", JSON.stringify({...data,token}));
      setUser(data);
      toast.success("Login Successful");
    } catch (error) {
      const msg = error.response?.data?.message || "Login failed";
      seterror(msg);
      toast.error(msg);
      throw error;
    } finally {
      setloading(false);
    }
  };
  const Logout = () => {
    setUser(null);
    localStorage.removeItem("user");
    toast.info("Logged out");
  };

  // Merges partial changes (e.g. from editing a profile) into both the live
  // user object and its localStorage copy, so anything reading useAuth().user
  // — navbar avatar, welcome text, etc — reflects the change immediately
  // instead of only updating after the next login.
  const updateUser = (partialUser) => {
    setUser((prev) => {
      const merged = { ...prev, ...partialUser };
      localStorage.setItem("user", JSON.stringify(merged));
      return merged;
    });
  };

  return (
    <AuthContext.Provider
      value={{ user, Signup, Login, Logout, updateUser, loading, error }}
    >
      {children}
    </AuthContext.Provider>
  );
};
export const useAuth = () => useContext(AuthContext);