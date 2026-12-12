// Password reset in three steps:
//   1. requestReset  -> emails an OTP
//   2. verifyOtp     -> exchanges the OTP for a single-use reset token (10 min)
//   3. resetPassword -> needs that token; changes the password and revokes sessions
import bcrypt from "bcryptjs";
import user from "../models/auth.js";
import { sendOTPEmail } from "../utils/mailer.js";
import { AppError } from "../utils/AppError.js";
import { generateResetToken, hashSecret, RESET_TOKEN_TTL_MS } from "../utils/otp.js";
import { issueOtp, verifyAndConsumeOtp } from "./otpService.js";

const isSameDay = (a, b) =>
  a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

const maskEmail = (email) =>
  email.replace(/(.{1})(.*)(@.*)/, (_, a, b, c) => a + "*".repeat(Math.max(b.length, 3)) + c);

export const requestReset = async (identifier) => {
  const existing = await user.findOne({ $or: [{ email: identifier }, { phone: identifier }] });
  if (!existing) {
    throw new AppError(404, "No account found with this email or phone number");
  }

  // Existing rule: one reset per day.
  if (existing.lastPasswordReset && isSameDay(new Date(existing.lastPasswordReset), new Date())) {
    throw new AppError(429, "You can use this option only one time per day.");
  }

  // A fresh OTP also invalidates any earlier, already-verified reset token.
  const otp = await issueOtp(existing._id, "reset", { resetTokenHash: null, resetTokenExpiry: null });
  await sendOTPEmail(existing.email, otp, existing.name);

  return { maskedEmail: maskEmail(existing.email), userId: existing._id };
};

export const verifyOtp = async (userId, otp) => {
  const resetToken = generateResetToken();
  await verifyAndConsumeOtp(userId, "reset", otp, () => ({
    resetTokenHash: hashSecret("reset-token", resetToken),
    resetTokenExpiry: new Date(Date.now() + RESET_TOKEN_TTL_MS),
  }));
  return { resetToken };
};

export const resetPassword = async ({ userId, resetToken, newPassword }) => {
  if (!resetToken) {
    throw new AppError(403, "OTP not verified. Please verify OTP first.");
  }
  // Password rules were already enforced by the request schema, so an invalid
  // password never reaches here and never burns the token.
  const hashedPassword = await bcrypt.hash(newPassword, 12);

  // Consume the token and change the password in ONE atomic update.
  const updated = await user.findOneAndUpdate(
    { _id: userId, resetTokenHash: hashSecret("reset-token", resetToken), resetTokenExpiry: { $gt: new Date() } },
    {
      $set: {
        password: hashedPassword,
        lastPasswordReset: new Date(),
        resetTokenHash: null,
        resetTokenExpiry: null,
        resetOtpHash: null,
        resetOtpExpiry: null,
        resetOtpAttempts: 0,
      },
      // Revoke every existing session: whoever held the old password or a
      // stolen token is logged out.
      $inc: { tokenVersion: 1 },
    },
    { new: false }
  );
  if (!updated) {
    throw new AppError(403, "Reset link is invalid or has expired. Please verify OTP again.");
  }
  return { name: updated.name };
};