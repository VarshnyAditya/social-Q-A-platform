// Test-only configuration. Throwaway values, never real credentials.
process.env.NODE_ENV = "test";
process.env.JWT_SECRET = "test-jwt-secret-not-for-production";
process.env.RAZORPAY_KEY_ID = "rzp_test_dummy";
process.env.RAZORPAY_KEY_SECRET = "test-razorpay-secret";
process.env.RAZORPAY_WEBHOOK_SECRET = "test-webhook-secret";
process.env.SMTP2GO_API_KEY = "test";
process.env.SMTP2GO_SENDER_EMAIL = "test@example.com";