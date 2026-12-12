// S4: banned / revoked users must be rejected by the auth middleware, and
// authentication failures (401 + code) must stay distinguishable from
// authorization failures (403).
import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import jwt from "jsonwebtoken";
import { api, connectDb, resetDb, disconnectDb, createUser, bearer, tokenFor } from "./helpers.js";
import User from "../models/auth.js";

beforeAll(connectDb);
afterAll(disconnectDb);
beforeEach(resetDb);

const me = (token) => api().get("/points/mystats").set(bearer(token));

describe("S4: banned and revoked users", () => {
  it("a banned user's still-valid token is rejected with 401 ACCOUNT_BANNED", async () => {
    const { user, token } = await createUser();
    expect((await me(token)).status).toBe(200);
    await User.updateOne({ _id: user._id }, { banned: true });
    const res = await me(token);
    expect(res.status).toBe(401);
    expect(res.body.code).toBe("ACCOUNT_BANNED");
  });

  it("bumping tokenVersion revokes previously issued tokens (401 TOKEN_REVOKED)", async () => {
    const { user, token } = await createUser();
    await User.updateOne({ _id: user._id }, { $inc: { tokenVersion: 1 } });
    const res = await me(token);
    expect(res.status).toBe(401);
    expect(res.body.code).toBe("TOKEN_REVOKED");
  });

  it("legacy tokens without a version claim stay valid for users at version 0", async () => {
    const { user } = await createUser();
    const legacy = jwt.sign({ email: user.email, id: user._id }, process.env.JWT_SECRET, { expiresIn: "7d", algorithm: "HS256" });
    expect((await me(legacy)).status).toBe(200);
  });

  it("a token for a deleted user is rejected (401 USER_NOT_FOUND)", async () => {
    const { user, token } = await createUser();
    await User.deleteOne({ _id: user._id });
    const res = await me(token);
    expect(res.status).toBe(401);
    expect(res.body.code).toBe("USER_NOT_FOUND");
  });

  it("missing / malformed tokens give 401 with distinct codes", async () => {
    const none = await api().get("/points/mystats");
    expect(none.status).toBe(401);
    expect(none.body.code).toBe("TOKEN_MISSING");
    const bad = await me("garbage");
    expect(bad.status).toBe(401);
    expect(bad.body.code).toBe("TOKEN_INVALID");
    const { user } = await createUser();
    const expired = jwt.sign({ id: user._id }, process.env.JWT_SECRET, { expiresIn: -10, algorithm: "HS256" });
    const exp = await me(expired);
    expect(exp.status).toBe(401);
    expect(exp.body.code).toBe("TOKEN_EXPIRED");
  });

  it("authorization failures remain 403 (not 401) for a valid non-admin", async () => {
    const { token } = await createUser();
    const res = await api().get("/admin/reports").set(bearer(token));
    expect(res.status).toBe(403);
    expect(res.body.code).toBeUndefined();
  });

  it("admin ban revokes existing tokens and unbanning does NOT revive them", async () => {
    const admin = await createUser({ role: "admin" });
    const victim = await createUser();
    expect((await me(victim.token)).status).toBe(200);

    expect((await api().patch(`/admin/users/${victim.user._id}/ban`).set(bearer(admin.token))).status).toBe(200);
    expect((await me(victim.token)).status).toBe(401);

    expect((await api().patch(`/admin/users/${victim.user._id}/unban`).set(bearer(admin.token))).status).toBe(200);
    const old = await me(victim.token);
    expect(old.status).toBe(401);
    expect(old.body.code).toBe("TOKEN_REVOKED");

    // a fresh login works and its token is accepted
    const login = await api().post("/user/login").send({ email: victim.user.email, password: victim.password });
    expect(login.status).toBe(200);
    expect((await me(login.body.token)).status).toBe(200);
  });

  it("login and signup tokens carry the current token version", async () => {
    const { user, password } = await createUser();
    await User.updateOne({ _id: user._id }, { tokenVersion: 3 });
    const login = await api().post("/user/login").send({ email: user.email, password });
    expect(jwt.decode(login.body.token).tv).toBe(3);
    const signup = await api().post("/user/signup").send({ name: "New", email: "new@example.com", password: "abcdef" });
    expect(jwt.decode(signup.body.token).tv).toBe(0);
  });

  it("POST /user/logout-all revokes every existing token for the caller", async () => {
    const { token, user, password } = await createUser();
    expect((await api().post("/user/logout-all").set(bearer(token))).status).toBe(200);
    expect((await me(token)).status).toBe(401);
    const login = await api().post("/user/login").send({ email: user.email, password });
    expect((await me(login.body.token)).status).toBe(200);
  });
});