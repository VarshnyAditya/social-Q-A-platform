// Error carrying an HTTP status (and optional machine-readable code).
// Thrown by services, mapped to a response by controllers via sendAppError().
export class AppError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    if (code) this.code = code;
  }
}

// Returns true (and responds) when `error` is an AppError.
export const sendAppError = (res, error) => {
  if (!(error instanceof AppError)) return false;
  const body = { message: error.message };
  if (error.code) body.code = error.code;
  res.status(error.status).json(body);
  return true;
};