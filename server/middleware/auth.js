import jwt from "jsonwebtoken";
import user from "../models/auth.js";

// Authentication failures are always 401 with a machine-readable `code`, so
// the frontend can tell "your session is no longer valid" (log the user out)
// apart from ordinary 403 authorization errors ("you may not do this").
const reject = (res, code, message) => res.status(401).json({ code, message });

const auth = async (req, res, next) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return reject(res, "TOKEN_MISSING", "No token provided");
  }
  const token = authHeader.split(" ")[1];

  let decoded;
  try {
    // Pin the algorithm explicitly — without this, jwt.verify will accept
    // whatever algorithm the token's own header claims (e.g. "none", or an
    // asymmetric alg where a public key could be smuggled in as the HMAC
    // secret).
    decoded = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ["HS256"] });
  } catch (error) {
    if (error?.name === "TokenExpiredError") {
      return reject(res, "TOKEN_EXPIRED", "Session expired. Please log in again.");
    }
    return reject(res, "TOKEN_INVALID", "Invalid token");
  }

  try {
    // A valid signature is not enough: the account may have been banned,
    // deleted, or had its sessions revoked since the token was issued.
    const account = await user.findById(decoded?.id).select("banned tokenVersion");
    if (!account) {
      return reject(res, "USER_NOT_FOUND", "Account no longer exists");
    }
    if (account.banned) {
      return reject(res, "ACCOUNT_BANNED", "Your account has been suspended.");
    }
    // Tokens issued before this feature have no `tv` claim; treat as 0 so
    // existing sessions keep working until the version is first bumped.
    if ((decoded.tv ?? 0) !== (account.tokenVersion ?? 0)) {
      return reject(res, "TOKEN_REVOKED", "Session is no longer valid. Please log in again.");
    }
    req.userid = decoded.id;
    next();
  } catch (error) {
    console.error("AUTH MIDDLEWARE ERROR:", error.message);
    return res.status(500).json({ message: "Something went wrong" });
  }
};
export default auth;