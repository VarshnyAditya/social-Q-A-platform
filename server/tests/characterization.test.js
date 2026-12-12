// Characterization tests: pin the CURRENT, intended behaviour that Phase 2
// must preserve. Every test here passes on the original code and must keep
// passing after each security fix.
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { api, connectDb, resetDb, disconnectDb, createUser, bearer } from "./helpers.js";
import Points from "../models/points.js";
import Question from "../models/question.js";
import User from "../models/auth.js";

// Capture OTPs from the mailer instead of sending real email.
const sentOtps = [];
vi.mock("../utils/mailer.js", () => ({
  sendEmail: vi.fn(async () => ({})),
  sendOTPEmail: vi.fn(async (to, otp) => {
    sentOtps.push({ to, otp });
  }),
}));

beforeAll(connectDb);
afterAll(disconnectDb);
beforeEach(async () => {
  await resetDb();
  sentOtps.length = 0;
});

const pts = async (id) => (await Points.findOne({ userid: String(id) }))?.totalPoints ?? 0;
const givePoints = (id, n) => Points.create({ userid: String(id), totalPoints: n, transactions: [] });

describe("auth: signup / login", () => {
  it("signup returns { data, token } and never the password hash", async () => {
    const res = await api().post("/user/signup").send({ name: "Asha", email: "asha@example.com", password: "abcdef" });
    expect(res.status).toBe(200);
    expect(res.body.token).toBeTruthy();
    expect(res.body.data.email).toBe("asha@example.com");
    expect(res.body.data.password).toBeUndefined();
    expect(res.body.data.otp).toBeUndefined();
  });

  it("login succeeds with correct credentials", async () => {
    const { user, password } = await createUser();
    const res = await api().post("/user/login").send({ email: user.email, password });
    expect(res.status).toBe(200);
    expect(res.body.token).toBeTruthy();
    expect(res.body.data.password).toBeUndefined();
  });

  it("login rejects wrong password (400) and unknown user (404)", async () => {
    const { user } = await createUser();
    expect((await api().post("/user/login").send({ email: user.email, password: "wrongpw" })).status).toBe(400);
    expect((await api().post("/user/login").send({ email: "nobody@example.com", password: "x" })).status).toBe(404);
  });

  it("a banned user cannot log in (403)", async () => {
    const { user, password } = await createUser({ banned: true });
    const res = await api().post("/user/login").send({ email: user.email, password });
    expect(res.status).toBe(403);
  });

  it("public user list exposes no sensitive fields", async () => {
    await createUser({ phone: "999" });
    const res = await api().get("/user/getalluser");
    expect(res.status).toBe(200);
    const u = res.body.data[0];
    expect(u.password).toBeUndefined();
    expect(u.email).toBeUndefined();
    expect(u.otp).toBeUndefined();
  });

  it("profile edit is owner-only", async () => {
    const a = await createUser();
    const b = await createUser();
    const res = await api().patch(`/user/update/${b.user._id}`).set(bearer(a.token)).send({ editForm: { name: "Hacked", about: "", tags: [] } });
    expect(res.status).toBe(403);
  });
});

describe("password reset flow (send-otp -> verify-otp -> reset)", () => {
  it("works end to end with the real OTP and the new password logs in", async () => {
    const { user } = await createUser();
    const s = await api().post("/user/send-otp").send({ identifier: user.email });
    expect(s.status).toBe(200);
    expect(s.body.maskedEmail).toContain("*");
    const userId = s.body.userId;
    const { otp } = sentOtps.at(-1);

    const v = await api().post("/user/verify-otp").send({ userId, otp });
    expect(v.status).toBe(200);

    const r = await api().post("/user/reset-password-otp").send({ userId, newPassword: "newpassword", ...(v.body.resetToken ? { resetToken: v.body.resetToken } : {}) });
    expect(r.status).toBe(200);

    const login = await api().post("/user/login").send({ email: user.email, password: "newpassword" });
    expect(login.status).toBe(200);
  });

  it("rejects a wrong OTP", async () => {
    const { user } = await createUser();
    const s = await api().post("/user/send-otp").send({ identifier: user.email });
    const v = await api().post("/user/verify-otp").send({ userId: s.body.userId, otp: "000000" });
    expect(v.status).toBe(400);
  });

  it("allows only one reset per day", async () => {
    const { user } = await createUser();
    const s = await api().post("/user/send-otp").send({ identifier: user.email });
    const { otp } = sentOtps.at(-1);
    const v = await api().post("/user/verify-otp").send({ userId: s.body.userId, otp });
    await api().post("/user/reset-password-otp").send({ userId: s.body.userId, newPassword: "newpassword", ...(v.body.resetToken ? { resetToken: v.body.resetToken } : {}) });
    const again = await api().post("/user/send-otp").send({ identifier: user.email });
    expect(again.status).toBe(429);
  });

  it("enforces letters-only passwords of at least 6 characters", async () => {
    const { user } = await createUser();
    const s = await api().post("/user/send-otp").send({ identifier: user.email });
    const { otp } = sentOtps.at(-1);
    const v = await api().post("/user/verify-otp").send({ userId: s.body.userId, otp });
    const extra = v.body.resetToken ? { resetToken: v.body.resetToken } : {};
    expect((await api().post("/user/reset-password-otp").send({ userId: s.body.userId, newPassword: "abc12345", ...extra })).status).toBe(400);
    expect((await api().post("/user/reset-password-otp").send({ userId: s.body.userId, newPassword: "abc", ...extra })).status).toBe(400);
  });
});

describe("questions & subscription limit", () => {
  const ask = (token, title = "How do I X?") =>
    api().post("/question/ask").set(bearer(token)).send({ postquestiondata: { questiontitle: title, questionbody: "body", questiontags: ["js"], userposted: "x" } });

  it("free plan allows 1 question per day, second is 403", async () => {
    const { token } = await createUser();
    expect((await ask(token)).status).toBe(200);
    const second = await ask(token, "Another?");
    expect(second.status).toBe(403);
    expect(second.body.plan).toBe("free");
    expect(second.body.limit).toBe(1);
  });

  it("question owner is taken from the token", async () => {
    const { user, token } = await createUser();
    const res = await ask(token);
    expect(String(res.body.data.userid)).toBe(String(user._id));
  });

  it("only the owner (or an admin) can delete a question", async () => {
    const a = await createUser();
    const b = await createUser();
    const admin = await createUser({ role: "admin" });
    const q = (await ask(a.token)).body.data;
    expect((await api().delete(`/question/delete/${q._id}`).set(bearer(b.token))).status).toBe(403);
    expect((await api().delete(`/question/delete/${q._id}`).set(bearer(admin.token))).status).toBe(200);
  });

  it("question vote toggles up/down for the caller", async () => {
    const asker = await createUser();
    const voter = await createUser();
    const q = (await ask(asker.token)).body.data;
    let r = await api().patch(`/question/vote/${q._id}`).set(bearer(voter.token)).send({ value: "upvote", userid: String(voter.user._id) });
    expect(r.body.data.upvote).toContain(String(voter.user._id));
    r = await api().patch(`/question/vote/${q._id}`).set(bearer(voter.token)).send({ value: "downvote", userid: String(voter.user._id) });
    expect(r.body.data.upvote).not.toContain(String(voter.user._id));
    expect(r.body.data.downvote).toContain(String(voter.user._id));
    r = await api().patch(`/question/vote/${q._id}`).set(bearer(voter.token)).send({ value: "downvote", userid: String(voter.user._id) });
    expect(r.body.data.downvote).not.toContain(String(voter.user._id));
  });
});

describe("answers & reward points", () => {
  async function setup() {
    const asker = await createUser();
    const answerer = await createUser({ name: "Answerer" });
    const q = await Question.create({ questiontitle: "t", questionbody: "b", questiontags: ["js"], userid: String(asker.user._id), userposted: asker.user.name });
    return { asker, answerer, q };
  }
  const postAnswer = (q, who, body = "an answer") =>
    api().post(`/answer/postanswer/${q._id}`).set(bearer(who.token)).send({ answerbody: body, useranswered: who.user.name, userid: String(who.user._id) });

  it("answering someone else's question gives +5 points and bumps the count", async () => {
    const { answerer, q } = await setup();
    const res = await postAnswer(q, answerer);
    expect(res.status).toBe(200);
    expect(res.body.data.noofanswer).toBe(1);
    expect(await pts(answerer.user._id)).toBe(5);
  });

  it("deleting your own answer deducts 5 points", async () => {
    const { answerer, q } = await setup();
    const res = await postAnswer(q, answerer);
    const answerId = res.body.data.answer[0]._id;
    const del = await api().delete(`/answer/delete/${q._id}`).set(bearer(answerer.token)).send({ answerid: answerId });
    expect(del.status).toBe(200);
    expect(await pts(answerer.user._id)).toBe(0);
  });

  it("only the answer owner (or admin) can delete an answer", async () => {
    const { asker, answerer, q } = await setup();
    const res = await postAnswer(q, answerer);
    const answerId = res.body.data.answer[0]._id;
    const del = await api().delete(`/answer/delete/${q._id}`).set(bearer(asker.token)).send({ answerid: answerId });
    expect(del.status).toBe(403);
  });

  it("5 upvotes award a +5 bonus once, and re-toggling never repays it", async () => {
    const { answerer, q } = await setup();
    const res = await postAnswer(q, answerer);
    const answerId = res.body.data.answer[0]._id;
    const voters = [];
    for (let i = 0; i < 5; i++) voters.push(await createUser());
    for (const v of voters) {
      await api().patch(`/answer/vote/${q._id}`).set(bearer(v.token)).send({ answerid: answerId, userid: String(v.user._id), value: "upvote" });
    }
    expect(await pts(answerer.user._id)).toBe(10); // 5 for answering + 5 bonus
    // un-vote and re-vote: must not pay again
    const v0 = voters[0];
    await api().patch(`/answer/vote/${q._id}`).set(bearer(v0.token)).send({ answerid: answerId, userid: String(v0.user._id), value: "upvote" });
    await api().patch(`/answer/vote/${q._id}`).set(bearer(v0.token)).send({ answerid: answerId, userid: String(v0.user._id), value: "upvote" });
    expect(await pts(answerer.user._id)).toBe(10);
  });

  it("a downvote deducts 5 points from the answer author", async () => {
    const { answerer, q } = await setup();
    const res = await postAnswer(q, answerer);
    const answerId = res.body.data.answer[0]._id;
    const voter = await createUser();
    await api().patch(`/answer/vote/${q._id}`).set(bearer(voter.token)).send({ answerid: answerId, userid: String(voter.user._id), value: "downvote" });
    expect(await pts(answerer.user._id)).toBe(0); // 5 earned - 5 deducted
  });
});

describe("points transfer", () => {
  const transfer = (from, toId, amount) => api().post("/points/transfer").set(bearer(from.token)).send({ toUserid: String(toId), amount });

  it("needs more than 10 points to transfer", async () => {
    const a = await createUser();
    const b = await createUser();
    await givePoints(a.user._id, 10);
    expect((await transfer(a, b.user._id, 1)).status).toBe(403);
  });

  it("moves points from sender to receiver", async () => {
    const a = await createUser();
    const b = await createUser();
    await givePoints(a.user._id, 30);
    const res = await transfer(a, b.user._id, 12);
    expect(res.status).toBe(200);
    expect(res.body.newBalance).toBe(18);
    expect(await pts(a.user._id)).toBe(18);
    expect(await pts(b.user._id)).toBe(12);
  });

  it("rejects transferring more than the balance, to yourself, or to a missing user", async () => {
    const a = await createUser();
    await givePoints(a.user._id, 20);
    expect((await transfer(a, a.user._id, 5)).status).toBe(400);
    expect((await transfer(a, "64b000000000000000000000", 5)).status).toBe(404);
    const b = await createUser();
    expect((await transfer(a, b.user._id, 500)).status).toBe(403);
  });
});

describe("teams & social posting limits", () => {
  it("team creation requires at least 15 points", async () => {
    const a = await createUser();
    await givePoints(a.user._id, 14);
    expect((await api().post("/team/create").set(bearer(a.token)).send({ name: "T1" })).status).toBe(403);
    await Points.updateOne({ userid: String(a.user._id) }, { totalPoints: 15 });
    expect((await api().post("/team/create").set(bearer(a.token)).send({ name: "T1" })).status).toBe(200);
  });

  it("a user with 0 friends cannot create a post", async () => {
    const a = await createUser();
    const res = await api().post("/social/post").set(bearer(a.token)).field("content", "hello");
    expect(res.status).toBe(403);
  });

  it("1 friend allows 1 post/day", async () => {
    const f = await createUser();
    const a = await createUser({ friends: [String(f.user._id)] });
    const p1 = await api().post("/social/post").set(bearer(a.token)).field("content", "one");
    expect(p1.status).toBe(200);
    const p2 = await api().post("/social/post").set(bearer(a.token)).field("content", "two");
    expect(p2.status).toBe(403);
  });
});

describe("admin & auth middleware", () => {
  it("admin routes require an admin role", async () => {
    const u = await createUser();
    expect((await api().get("/admin/reports").set(bearer(u.token))).status).toBe(403);
    const admin = await createUser({ role: "admin" });
    expect((await api().get("/admin/reports").set(bearer(admin.token))).status).toBe(200);
  });

  it("protected routes reject missing and invalid tokens with 401", async () => {
    expect((await api().get("/points/mystats")).status).toBe(401);
    expect((await api().get("/points/mystats").set(bearer("garbage"))).status).toBe(401);
  });
});

describe("subscription plans", () => {
  it("lists plans publicly and reports a free plan for a new user", async () => {
    const u = await createUser();
    const plans = await api().get("/subscription/plans");
    expect(plans.body.plans.gold.dailyLimit).toBe("Infinity");
    const me = await api().get("/subscription/mystatus").set(bearer(u.token));
    expect(me.body.plan).toBe("free");
  });
});