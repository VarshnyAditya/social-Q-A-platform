// Express middleware: validate req.body against a Zod schema.
// On success req.body is replaced with the parsed value (unknown keys are
// stripped by z.object), so controllers only ever see fields the schema
// allows. On failure: 400 { message, errors } — `message` is the first issue
// so existing frontend code that shows `response.data.message` keeps working.
export const validateBody = (schema) => (req, res, next) => {
  const result = schema.safeParse(req.body ?? {});
  if (!result.success) {
    const issues = result.error.issues;
    return res.status(400).json({
      message: issues[0]?.message || "Invalid request",
      errors: issues.map((i) => ({ path: i.path.join("."), message: i.message })),
    });
  }
  req.body = result.data;
  next();
};