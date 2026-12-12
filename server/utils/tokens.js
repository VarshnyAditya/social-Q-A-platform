import jwt from "jsonwebtoken";

// The only place session JWTs are issued, so every token carries the user's
// current `tv` (token version). Bumping user.tokenVersion invalidates every
// token issued before the bump (see middleware/auth.js).
export const signAuthToken = (userDoc) =>
  jwt.sign(
    { email: userDoc.email, id: userDoc._id, tv: userDoc.tokenVersion || 0 },
    process.env.JWT_SECRET,
    { expiresIn: "7d", algorithm: "HS256" }
  );