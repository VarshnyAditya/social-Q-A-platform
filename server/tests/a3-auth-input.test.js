// Authentication endpoints must treat credentials as plain strings. Objects such
// as {"$ne": null} / {"$regex": ...} in the body are MongoDB operator injection.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import jwt from "jsonwebtoken";
import { api, connectDb, resetDb, disconnectDb, createUser } from "./helpers.js";
import User from "../models/auth.js";

beforeAll(connectDb);
afterAll(disconnectDb);
beforeEach(resetDb);

describe("login input handling", () => {
  it("rejects an operator object in place of the email (no login as 'first matching user')", async () => {
    await createUser({ password: "victimpass" });
    for (const email of [{ $ne: null }, { $regex: "^user" }, { $gt: "" }, ["a@b.c"], 12345, null]) {
      const res = await api().post("/user/login").send({ email, password: "victimpass" });
      expect(res.status, JSON.stringify(email)).toBe(400);
      expect(res.body.token).toBeUndefined();
    }
  });

  it("rejects non-string passwords without a server error", async () => {
    const { user } = await createUser();
    for (const password of [{ $ne: "" }, ["x"], 123456, null, undefined]) {
      const res = await api().post("/user/login").send({ email: user.email, password });
      expect(res.status, JSON.stringify(password)).toBe(400);
    }
  });

  it("still logs in with plain string credentials and keeps the same response shape", async () => {
    const { user, password } = await createUser();
    const res = await api().post("/user/login").send({ email: user.email, password });
    expect(res.status).toBe(200);
    expect(Object.keys(res.body).sort()).toEqual(["data", "token"]);
  });

  it("keeps the 404 / 400 / 403 outcomes for unknown user, wrong password, banned user", async () => {
    const { user } = await createUser({ password: "rightpass" });
    expect((await api().post("/user/login").send({ email: "nobody@example.com", password: "x" })).status).toBe(404);
    expect((await api().post("/user/login").send({ email: user.email, password: "wrongpass" })).status).toBe(400);
    await User.updateOne({ _id: user._id }, { banned: true });
    expect((await api().post("/user/login").send({ email: user.email, password: "rightpass" })).status).toBe(403);
  });
});

describe("signup input handling", () => {
  const good = { name: "Asha", email: "asha@example.com", password: "abcdef" };

  it("still creates an account and returns { data, token } without the hash", async () => {
    const res = await api().post("/user/signup").send(good);
    expect(res.status).toBe(200);
    expect(res.body.data.password).toBeUndefined();
    expect(jwt.decode(res.body.token).email).toBe("asha@example.com");
  });

  it("keeps 404 for an already-registered email (existing contract)", async () => {
    await api().post("/user/signup").send(good);
    expect((await api().post("/user/signup").send(good)).status).toBe(404);
  });

  it("rejects missing, non-string and operator-object fields (400) and creates nothing", async () => {
    const bad = [
      { ...good, email: { $ne: null } },
      { ...good, name: { $gt: "" } },
      { ...good, password: ["abcdef"] },
      { ...good, phone: { $ne: "" } },
      { email: good.email, password: good.password },
      { name: good.name, password: good.password },
      { name: good.name, email: good.email },
      { ...good, email: "not-an-email" },
      { ...good, name: "   " },
      { ...good, password: "" },
    ];
    for (const body of bad) {
      const res = await api().post("/user/signup").send(body);
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
    expect(await User.countDocuments()).toBe(0);
  });

  it("bounds field lengths (bcrypt only uses the first 72 bytes; huge inputs are a DoS vector)", async () => {
    for (const body of [
      { ...good, password: "a".repeat(73) },
      { ...good, name: "n".repeat(101) },
      { ...good, email: `${"e".repeat(250)}@example.com` },
    ]) {
      expect((await api().post("/user/signup").send(body)).status).toBe(400);
    }
  });

  it("only name/email/password/phone are used; extra fields such as role or banned are ignored", async () => {
    const res = await api().post("/user/signup").send({ ...good, role: "admin", banned: false, tokenVersion: 99, friends: ["x"] });
    expect(res.status).toBe(200);
    const doc = await User.findOne({ email: good.email });
    expect(doc.role).not.toBe("admin");
    expect(doc.tokenVersion ?? 0).toBe(0);
    expect(doc.friends).toHaveLength(0);
  });
});