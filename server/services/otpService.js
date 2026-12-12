// One-time-password challenges, shared by the password-reset and
// language-change flows. Each flow has its OWN set of user fields, so an OTP
// issued for one purpose can never be redeemed for another.
//
// Guarantees (all enforced with single atomic MongoDB updates, so they hold
// under concurrent requests):
//   - the OTP is stored only as a keyed hash, with a 10-minute expiry
//   - at most MAX_OTP_ATTEMPTS wrong guesses are accepted per issued OTP
//   - a correct OTP is consumed atomically: it can be redeemed exactly once
import user from "../models/auth.js";
import { AppError } from "../utils/AppError.js";
import { generateOtp, hashSecret, safeEqualHex, OTP_TTL_MS, MAX_OTP_ATTEMPTS } from "../utils/otp.js";

export const OTP_FLOWS = {
  reset: {
    hash: "resetOtpHash",
    expiry: "resetOtpExpiry",
    attempts: "resetOtpAttempts",
    purpose: "reset-otp",
    requiredFilter: {},
    messages: { none: "No OTP found. Please request a new one." },
  },
  language: {
    hash: "langOtpHash",
    expiry: "langOtpExpiry",
    attempts: "langOtpAttempts",
    purpose: "language-otp",
    requiredFilter: { pendingLanguage: { $ne: null } }, // only valid while a change is pending
    messages: { none: "No pending language change. Please try again." },
  },
};

const clearedFields = (flow) => ({ [flow.hash]: null, [flow.expiry]: null, [flow.attempts]: 0 });

// Generates an OTP, stores its hash, and returns the plaintext (to be emailed).
// `extraSet` lets a flow store related state in the same write.
export const issueOtp = async (userId, flowName, extraSet = {}) => {
  const flow = OTP_FLOWS[flowName];
  const otp = generateOtp();
  await user.findByIdAndUpdate(userId, {
    $set: {
      [flow.hash]: hashSecret(flow.purpose, otp),
      [flow.expiry]: new Date(Date.now() + OTP_TTL_MS),
      [flow.attempts]: 0,
      ...extraSet,
    },
  });
  return otp;
};

// Checks `otp` and, if correct, consumes it in the same atomic step that
// applies `buildUpdate(doc)` (extra fields to $set). Returns the user document
// as it was just before consumption. Throws AppError otherwise.
export const verifyAndConsumeOtp = async (userId, flowName, otp, buildUpdate = () => ({})) => {
  const flow = OTP_FLOWS[flowName];

  // Count this attempt BEFORE comparing so parallel guesses can't each get a
  // free try. No match => no active OTP, or the attempt budget is spent.
  const doc = await user.findOneAndUpdate(
    { _id: userId, [flow.hash]: { $ne: null }, [flow.attempts]: { $lt: MAX_OTP_ATTEMPTS }, ...flow.requiredFilter },
    { $inc: { [flow.attempts]: 1 } },
    { new: true }
  );

  if (!doc) {
    const current = await user.findById(userId).select(`${flow.hash} pendingLanguage`);
    if (!current) throw new AppError(404, "User not found");
    const active = current[flow.hash] && (flowName !== "language" || current.pendingLanguage);
    if (!active) throw new AppError(400, flow.messages.none);
    throw new AppError(429, "Too many incorrect attempts. Please request a new OTP.");
  }

  if (!doc[flow.expiry] || new Date() > doc[flow.expiry]) {
    throw new AppError(400, "OTP has expired. Please request a new one.");
  }
  if (!safeEqualHex(doc[flow.hash], hashSecret(flow.purpose, otp))) {
    throw new AppError(400, "Incorrect OTP. Please try again.");
  }

  // Consume: only succeeds if this exact OTP is still the active one and has
  // not expired, so two simultaneous correct submissions cannot both win.
  const consumed = await user.findOneAndUpdate(
    { _id: userId, [flow.hash]: doc[flow.hash], [flow.expiry]: { $gt: new Date() } },
    { $set: { ...clearedFields(flow), ...buildUpdate(doc) } },
    { new: false }
  );
  if (!consumed) throw new AppError(400, flow.messages.none);
  return consumed;
};