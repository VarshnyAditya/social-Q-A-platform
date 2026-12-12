import { z } from "zod";
import { objectId } from "./common.js";

// Credentials must be plain strings: an object such as {"$ne": null} in an
// email field would otherwise be interpreted by MongoDB as a query operator.

export const signupSchema = z.object({
  name: z.string({ error: "Name is required" }).trim().min(1, "Name is required").max(100, "Name is too long"),
  email: z.string({ error: "Email is required" }).trim().max(254, "Email is too long").email("Invalid email address"),
  // bcrypt only uses the first 72 bytes, so longer input adds cost, not security.
  password: z.string({ error: "Password is required" }).min(1, "Password is required").max(72, "Password is too long"),
  phone: z.string({ error: "Invalid phone number" }).trim().max(20, "Phone number is too long").optional(),
});

// Login deliberately does NOT trim/normalise the email or cap the password at
// 72: both must match exactly what existing accounts were created with.
export const loginSchema = z.object({
  email: z.string({ error: "Email and password are required" }).min(1, "Email and password are required").max(254, "Email is too long"),
  password: z.string({ error: "Email and password are required" }).min(1, "Email and password are required").max(1024, "Password is too long"),
});

export const sendOtpSchema = z.object({
  identifier: z
    .string({ error: "Email or phone number is required" })
    .trim()
    .min(1, "Email or phone number is required")
    .max(254, "Email or phone number is too long"),
});

export const verifyOtpSchema = z.object({
  userId: objectId("User ID and OTP are required"),
  otp: z.string({ error: "User ID and OTP are required" }).trim().regex(/^\d{6}$/, "OTP must be 6 digits"),
});

// Password rules are unchanged from the original reset flow (letters only, at
// least 6 characters); max(72) bounds bcrypt work.
export const resetPasswordSchema = z.object({
  userId: objectId("User ID and new password are required"),
  // Optional at the schema level so a MISSING token is an authorization
  // failure (403) from the service, not a malformed request.
  resetToken: z.string({ error: "Invalid reset token" }).max(256, "Invalid reset token").optional(),
  newPassword: z
    .string({ error: "User ID and new password are required" })
    .regex(/^[a-zA-Z]+$/, "Password must contain only uppercase and lowercase letters.")
    .min(6, "Password must be at least 6 characters.")
    .max(72, "Password is too long."),
});

export const languageOtpSchema = z.object({
  otp: z.string({ error: "OTP is required." }).trim().regex(/^\d{6}$/, "OTP must be 6 digits"),
});