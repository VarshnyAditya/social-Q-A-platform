import mongoose from "mongoose";
import request from "supertest";
import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";
import app from "../app.js";
import User from "../models/auth.js";

export const api = () => request(app);

export async function connectDb() {
  if (mongoose.connection.readyState === 0) {
    await mongoose.connect(process.env.TEST_MONGO_URI, { dbName: `t_${Date.now()}_${Math.floor(Math.random() * 1e6)}` });
  }
}

export async function resetDb() {
  const collections = await mongoose.connection.db.collections();
  await Promise.all(collections.map((c) => c.deleteMany({})));
}

export async function disconnectDb() {
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
}

let counter = 0;
export async function createUser(overrides = {}) {
  counter += 1;
  const { password: pw, ...rest } = overrides;
  const password = pw || "abcdef";
  const doc = await User.create({
    name: `User${counter}`,
    email: `user${counter}_${Date.now()}@example.com`,
    password: await bcrypt.hash(password, 4),
    ...rest,
  });
  return { user: doc, password, token: tokenFor(doc) };
}

// A token exactly as the ORIGINAL code issued it (no version claim) unless
// extra claims are given.
export function tokenFor(userDoc, extra = {}) {
  return jwt.sign({ email: userDoc.email, id: userDoc._id, ...extra }, process.env.JWT_SECRET, {
    expiresIn: "7d",
    algorithm: "HS256",
  });
}

export const bearer = (token) => ({ Authorization: `Bearer ${token}` });