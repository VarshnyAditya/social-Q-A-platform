import mongoose from "mongoose";

const userschema = mongoose.Schema({
  name: { type: String, required: true },
  email: { type: String, required: true },
  password: { type: String, required: true },
  phone: { type: String, default: "" },
  about: { type: String },
  tags: { type: [String] },
  joinDate: { type: Date, default: Date.now },
  // Role-based access for moderation — "admin" unlocks the admin panel.
  role: { type: String, enum: ["user", "admin"], default: "user" },
  // Suspended accounts can't log in — set/cleared from the admin panel.
  banned: { type: Boolean, default: false },
  // Embedded in every JWT as `tv`. Incrementing it revokes all previously
  // issued tokens (ban, password reset, "log out everywhere"). Missing on
  // old documents == 0, so existing sessions are unaffected until first bump.
  tokenVersion: { type: Number, default: 0 },
  friends: { type: [String], default: [] },
  friendRequestsSent: { type: [String], default: [] },
  friendRequestsReceived: { type: [String], default: [] },
  // Bumped by a heartbeat ping every ~20s while the app is open in a tab,
  // and on login — "online" is derived by comparing this to now, rather
  // than tracking connections directly (no websockets in this app).
  // IMPORTANT: no `default` here on purpose. If this were defaulted to
  // Date.now, Mongoose fills that default in every time it reads back an
  // existing user document that doesn't have this field stored yet (e.g.
  // every account created before this feature) — making everyone look
  // "just active" even if they've never sent a heartbeat. Leaving it
  // unset means a user with no real activity correctly reads as offline.
  lastActiveAt: { type: Date, default: null },
  lastPasswordReset: { type: Date, default: null },
  // LEGACY plaintext OTP (was shared by the reset and language flows). No
  // longer read or written; kept so old documents load. Run
  // scripts/clearLegacyOtp.js once after deploying to wipe leftovers.
  otp: { type: String, default: null },
  otpExpiry: { type: Date, default: null },
  // Password reset: keyed hash of the emailed OTP + expiry + wrong-guess counter.
  resetOtpHash: { type: String, default: null },
  resetOtpExpiry: { type: Date, default: null },
  resetOtpAttempts: { type: Number, default: 0 },
  // Issued by verify-otp, presented to reset-password-otp. Hashed, single-use, 10 minutes.
  resetTokenHash: { type: String, default: null },
  resetTokenExpiry: { type: Date, default: null },
  // Language change has its own OTP state so the two flows can't be confused.
  langOtpHash: { type: String, default: null },
  langOtpExpiry: { type: Date, default: null },
  langOtpAttempts: { type: Number, default: 0 },
  // NEW: Task 6 — multi-language support
  preferredLanguage: {
    type: String,
    enum: ["en", "es", "hi", "pt", "zh", "fr"],
    default: "en",
  },
  // holds the language a user is mid-way through switching to, until OTP is verified
  pendingLanguage: { type: String, default: null },
  // NEW: Task 5 — login history for transparency/security
  loginHistory: {
    type: [
      {
        browser: String,
        os: String,
        deviceType: String, // "desktop" | "mobile" | "tablet"
        ip: String,
        loginAt: { type: Date, default: Date.now },
      },
    ],
    default: [],
  },
});

export default mongoose.model("user", userschema);