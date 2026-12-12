import crypto from "node:crypto";

export const OTP_TTL_MS = 10 * 60 * 1000;
export const RESET_TOKEN_TTL_MS = 10 * 60 * 1000;
export const MAX_OTP_ATTEMPTS = 5;

// Cryptographically secure 6-digit code (Math.random is predictable).
export const generateOtp = () => crypto.randomInt(100000, 1000000).toString();

// 256-bit single-use token, given to the client once and never stored.
export const generateResetToken = () => crypto.randomBytes(32).toString("hex");

// Secrets are stored only as a keyed hash (HMAC-SHA256). A bare hash of a
// 6-digit OTP could be brute-forced offline from a database leak; the
// server-side key makes that impossible without also stealing JWT_SECRET.
// `purpose` domain-separates hashes so one kind can never stand in for another.
export const hashSecret = (purpose, value) =>
  crypto.createHmac("sha256", process.env.JWT_SECRET).update(`${purpose}:${value}`).digest("hex");

export const safeEqualHex = (a, b) => {
  const ba = Buffer.from(String(a), "hex");
  const bb = Buffer.from(String(b), "hex");
  return ba.length === bb.length && ba.length > 0 && crypto.timingSafeEqual(ba, bb);
};