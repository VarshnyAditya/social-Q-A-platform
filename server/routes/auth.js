import express from "express";
import {
  getallusers,
  Login,
  Signup,
  updateprofile,
  forgotPassword,
  sendOTP,
  verifyOTP,
  resetPasswordAfterOTP,
  getLoginHistory,
  heartbeat,
  logoutAll,
} from "../controller/auth.js";
import auth from "../middleware/auth.js";
import {
  loginLimiter,
  otpSendLimiter,
  otpVerifyLimiter,
  resetPasswordLimiter,
} from "../middleware/rateLimit.js";
import { validateBody } from "../validation/validate.js";
import {
  signupSchema,
  loginSchema,
  sendOtpSchema,
  verifyOtpSchema,
  resetPasswordSchema,
} from "../validation/auth.js";

const router = express.Router();

router.post("/signup", validateBody(signupSchema), Signup);
router.post("/login", validateBody(loginSchema), loginLimiter, Login);
// Intentionally public — see the field-projection comment in the controller.
router.get("/getalluser", getallusers);
router.patch("/update/:id", auth, updateprofile);
// Deliberately kept as a route (returning 410, see controller) rather than
// deleted outright, so any old/external caller gets a clear "this is gone"
// instead of a generic 404. See controller/auth.js for why it was removed.
router.post("/forgot-password", loginLimiter, forgotPassword);
router.post("/send-otp", validateBody(sendOtpSchema), otpSendLimiter, sendOTP);
router.post("/verify-otp", validateBody(verifyOtpSchema), otpVerifyLimiter, verifyOTP);
router.post("/reset-password-otp", resetPasswordLimiter, validateBody(resetPasswordSchema), resetPasswordAfterOTP);
router.get("/login-history/:id", auth, getLoginHistory);
router.patch("/heartbeat", auth, heartbeat);
router.post("/logout-all", auth, logoutAll);

export default router;