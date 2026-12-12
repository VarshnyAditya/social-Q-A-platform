// One-off, safe to re-run: removes leftover plaintext OTPs that the old
// password-reset / language flows stored in `otp` / `otpExpiry`.
// Usage (from server/):  node scripts/clearLegacyOtp.js
import dotenv from "dotenv";
import mongoose from "mongoose";
dotenv.config();

await mongoose.connect(process.env.MONGODB_URL);
const result = await mongoose.connection
  .collection("users")
  .updateMany({ $or: [{ otp: { $ne: null } }, { otpExpiry: { $ne: null } }] }, { $set: { otp: null, otpExpiry: null } });
console.log(`Cleared legacy OTP fields on ${result.modifiedCount} user(s).`);
await mongoose.disconnect();