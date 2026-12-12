// S1: password reset must be impossible without completing OTP verification,
// and the verified state must be a single-use, 10-minute, unguessable token.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { api, connectDb, resetDb, disconnectDb, createUser, bearer } from "./helpers.js";
import User from "../models/auth.js";

const sent = [];
vi.mock("../utils/mailer.js", () => ({
  sendEmail: vi.fn(async () => ({})),
  sendOTPEmail: vi.fn(async (to, otp) => {
    sent.push({ to, otp });
  }),
}));

beforeAll(connectDb);
afterAll(disconnectDb);
beforeEach(async () => {
  await resetDb();
  sent.length = 0;
});

const login = (email, password) => api().post("/user/login").send({ email, password });
const reset = (body) => api().post("/user/reset-password-otp").send(body);

// Runs send-otp + verify-otp for a user and returns what the client would hold.
async function verifiedReset(user) {
  const s = await api().post("/user/send-otp").send({ identifier: user.email });
  const { otp } = sent.at(-1);
  const v = await api().post("/user/verify-otp").send({ userId: s.body.userId, otp });
  return { userId: s.body.userId, otp, resetToken: v.body.resetToken, verifyRes: v };
}

describe("S1: reset without OTP (the takeover)", () => {
  it("cannot reset a victim's password using only their public user id", async () => {
    const victim = await createUser({ password: "victimpass" });
    // The id is publicly obtainable from the unauthenticated user directory.
    const dir = await api().get("/user/getalluser");
    const publicId = dir.body.data[0]._id;
    expect(publicId).toBe(String(victim.user._id));

    const res = await reset({ userId: publicId, newPassword: "attackerpass" });
    expect(res.status).toBe(403);
    expect((await login(victim.user.email, "attackerpass")).status).toBe(400);
    expect((await login(victim.user.email, "victimpass")).status).toBe(200);
  });

  it("cannot reset with a guessed / empty / non-string token either", async () => {
    const victim = await createUser({ password: "victimpass" });
    for (const resetToken of ["", "a".repeat(64), { $ne: "" }, 12345]) {
      const res = await reset({ userId: String(victim.user._id), newPassword: "attackerpass", resetToken });
      expect([400, 403]).toContain(res.status);
    }
    expect((await login(victim.user.email, "victimpass")).status).toBe(200);
  });

  it("cannot reset right after another flow cleared the OTP field (no 'otp === null' bypass)", async () => {
    const victim = await createUser({ password: "victimpass" });
    await User.updateOne({ _id: victim.user._id }, { otp: null, otpExpiry: null });
    const res = await reset({ userId: String(victim.user._id), newPassword: "attackerpass" });
    expect(res.status).toBe(403);
  });
});

describe("S1: verified reset token", () => {
  it("verify-otp returns a reset token, and reset works with it", async () => {
    const { user } = await createUser({ password: "oldpassword" });
    const { userId, resetToken } = await verifiedReset(user);
    expect(typeof resetToken).toBe("string");
    expect(resetToken.length).toBeGreaterThanOrEqual(32);
    const res = await reset({ userId, resetToken, newPassword: "freshpassword" });
    expect(res.status).toBe(200);
    expect((await login(user.email, "freshpassword")).status).toBe(200);
    expect((await login(user.email, "oldpassword")).status).toBe(400);
  });

  it("verifying the OTP alone does not allow a reset without the token", async () => {
    const { user } = await createUser();
    const { userId } = await verifiedReset(user);
    expect((await reset({ userId, newPassword: "freshpassword" })).status).toBe(403);
  });

  it("the token is single-use", async () => {
    const { user } = await createUser();
    const { userId, resetToken } = await verifiedReset(user);
    expect((await reset({ userId, resetToken, newPassword: "freshpassword" })).status).toBe(200);
    expect((await reset({ userId, resetToken, newPassword: "otherpassword" })).status).toBe(403);
    expect((await login(user.email, "freshpassword")).status).toBe(200);
  });

  it("the token expires after 10 minutes", async () => {
    const { user } = await createUser({ password: "oldpassword" });
    const { userId, resetToken } = await verifiedReset(user);
    await User.updateOne({ _id: user._id }, { resetTokenExpiry: new Date(Date.now() - 1000) });
    expect((await reset({ userId, resetToken, newPassword: "freshpassword" })).status).toBe(403);
    expect((await login(user.email, "oldpassword")).status).toBe(200);
  });

  it("the token lifetime is 10 minutes", async () => {
    const { user } = await createUser();
    await verifiedReset(user);
    const doc = await User.findById(user._id);
    const ms = doc.resetTokenExpiry.getTime() - Date.now();
    expect(ms).toBeGreaterThan(9 * 60 * 1000);
    expect(ms).toBeLessThanOrEqual(10 * 60 * 1000);
  });

  it("a token for user A cannot reset user B", async () => {
    const a = await createUser();
    const b = await createUser({ password: "bobspassword" });
    const { resetToken } = await verifiedReset(a.user);
    const res = await reset({ userId: String(b.user._id), resetToken, newPassword: "attackerpass" });
    expect(res.status).toBe(403);
    expect((await login(b.user.email, "bobspassword")).status).toBe(200);
  });

  it("an invalid new password is rejected without burning the token", async () => {
    const { user } = await createUser();
    const { userId, resetToken } = await verifiedReset(user);
    expect((await reset({ userId, resetToken, newPassword: "abc123" })).status).toBe(400);
    expect((await reset({ userId, resetToken, newPassword: "abcdefgh" })).status).toBe(200);
  });

  it("two simultaneous resets with the same token: exactly one succeeds", async () => {
    const { user } = await createUser();
    const { userId, resetToken } = await verifiedReset(user);
    const results = await Promise.all([
      reset({ userId, resetToken, newPassword: "firstwinner" }),
      reset({ userId, resetToken, newPassword: "secondwinner" }),
      reset({ userId, resetToken, newPassword: "thirdwinner" }),
    ]);
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(results.filter((r) => r.status === 403)).toHaveLength(2);
  });

  it("a successful reset logs out every existing session", async () => {
    const { user, token } = await createUser();
    expect((await api().get("/points/mystats").set(bearer(token))).status).toBe(200);
    const { userId, resetToken } = await verifiedReset(user);
    await reset({ userId, resetToken, newPassword: "freshpassword" });
    const res = await api().get("/points/mystats").set(bearer(token));
    expect(res.status).toBe(401);
    expect(res.body.code).toBe("TOKEN_REVOKED");
  });
});

describe("S1: OTP hardening", () => {
  it("OTP is 6 digits and is not stored in plaintext", async () => {
    const { user } = await createUser();
    await api().post("/user/send-otp").send({ identifier: user.email });
    const { otp } = sent.at(-1);
    expect(otp).toMatch(/^\d{6}$/);
    const raw = JSON.stringify((await User.findById(user._id).lean()));
    expect(raw).not.toContain(`"${otp}"`);
  });

  it("an expired OTP is rejected", async () => {
    const { user } = await createUser();
    const s = await api().post("/user/send-otp").send({ identifier: user.email });
    const { otp } = sent.at(-1);
    await User.updateOne({ _id: user._id }, { resetOtpExpiry: new Date(Date.now() - 1000) });
    const v = await api().post("/user/verify-otp").send({ userId: s.body.userId, otp });
    expect(v.status).toBe(400);
    expect(v.body.resetToken).toBeUndefined();
  });

  it("after 5 wrong guesses the OTP is dead, even if the right one is then supplied", async () => {
    const { user } = await createUser();
    const s = await api().post("/user/send-otp").send({ identifier: user.email });
    const { otp } = sent.at(-1);
    const wrong = otp === "000000" ? "111111" : "000000";
    for (let i = 0; i < 5; i++) {
      expect((await api().post("/user/verify-otp").send({ userId: s.body.userId, otp: wrong })).status).toBe(400);
    }
    const v = await api().post("/user/verify-otp").send({ userId: s.body.userId, otp });
    expect(v.status).toBe(429);
    expect(v.body.resetToken).toBeUndefined();
  });

  it("a used OTP cannot be replayed", async () => {
    const { user } = await createUser();
    const { userId, otp } = await verifiedReset(user);
    const again = await api().post("/user/verify-otp").send({ userId, otp });
    expect(again.status).toBe(400);
    expect(again.body.resetToken).toBeUndefined();
  });

  it("identifier and ids must be plain strings (no operator injection)", async () => {
    await createUser();
    const r = await api().post("/user/send-otp").send({ identifier: { $ne: "" } });
    expect(r.status).toBe(400);
    expect(sent).toHaveLength(0);
    const v = await api().post("/user/verify-otp").send({ userId: { $ne: "" }, otp: "123456" });
    expect(v.status).toBe(400);
  });

  it("no OTP value is written to the server log", async () => {
    const { user } = await createUser();
    const spy = vi.spyOn(console, "log");
    await api().post("/user/send-otp").send({ identifier: user.email });
    const { otp } = sent.at(-1);
    const logged = spy.mock.calls.flat().map(String).join("\n");
    spy.mockRestore();
    expect(logged).not.toContain(otp);
  });
});

describe("S1: password-reset and language-change OTPs are isolated", () => {
  it("language change still works end to end", async () => {
    const { token, user } = await createUser();
    const r = await api().post("/language/request-otp").set(bearer(token)).send({ targetLanguage: "hi" });
    expect(r.status).toBe(200);
    const { otp } = sent.at(-1);
    const v = await api().post("/language/verify-otp").set(bearer(token)).send({ otp });
    expect(v.status).toBe(200);
    expect((await User.findById(user._id)).preferredLanguage).toBe("hi");
  });

  it("a language OTP cannot be used to verify a password reset", async () => {
    const { token, user } = await createUser();
    await api().post("/language/request-otp").set(bearer(token)).send({ targetLanguage: "hi" });
    const { otp } = sent.at(-1);
    const v = await api().post("/user/verify-otp").send({ userId: String(user._id), otp });
    expect(v.status).toBe(400);
    expect(v.body.resetToken).toBeUndefined();
  });

  it("a password-reset OTP cannot confirm a language change", async () => {
    const { token, user } = await createUser();
    await api().post("/language/request-otp").set(bearer(token)).send({ targetLanguage: "hi" });
    await api().post("/user/send-otp").send({ identifier: user.email });
    const resetOtp = sent.at(-1).otp;
    const langOtp = sent.at(-2).otp;
    if (resetOtp !== langOtp) {
      const v = await api().post("/language/verify-otp").set(bearer(token)).send({ otp: resetOtp });
      expect(v.status).toBe(400);
    }
    expect((await User.findById(user._id)).preferredLanguage).toBe("en");
  });

  it("requesting a language OTP does not open a password-reset window", async () => {
    const victim = await createUser({ password: "victimpass" });
    await api().post("/language/request-otp").set(bearer(victim.token)).send({ targetLanguage: "hi" });
    const res = await reset({ userId: String(victim.user._id), newPassword: "attackerpass" });
    expect(res.status).toBe(403);
  });
});

describe("S1: rate limiting on the reset endpoint", () => {
  it("is throttled per client (429 after 10 attempts / 15 min)", async () => {
    process.env.TEST_ENABLE_RATE_LIMIT = "1";
    try {
      const victim = await createUser();
      let last;
      for (let i = 0; i < 11; i++) {
        last = await reset({ userId: String(victim.user._id), newPassword: "attackerpass" });
      }
      expect(last.status).toBe(429);
    } finally {
      delete process.env.TEST_ENABLE_RATE_LIMIT;
    }
  });
});