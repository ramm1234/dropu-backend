import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import { sendOtpEmail } from "../lib/mailer";

const otpRouter = new Hono();

type OtpEntry = {
  otp: string;
  expiresAt: number;
  /** Previous code, kept briefly so a retried send still accepts the first email. */
  prevOtp?: string;
  prevExpiresAt?: number;
  sentAt?: number;
};

const otpStore = new Map<string, OtpEntry>();

const OTP_TTL_MS = 5 * 60 * 1000; // 5 minutes
const OTP_RESEND_COOLDOWN_MS = 15 * 1000; // avoid duplicate emails on client retries
const OTP_LENGTH = 6;

function generateOtp(): string {
  let code = "";
  for (let i = 0; i < OTP_LENGTH; i++) {
    code += Math.floor(Math.random() * 10);
  }
  return code;
}

otpRouter.get("/diag", (c) => {
  return c.json({
    status: "ok",
    hasBrevo: !!process.env.BREVO_API_KEY,
    brevoPrefix: process.env.BREVO_API_KEY ? process.env.BREVO_API_KEY.trim().slice(0, 10) + "..." : null,
    hasResend: !!process.env.RESEND_API_KEY,
    resendPrefix: process.env.RESEND_API_KEY ? process.env.RESEND_API_KEY.trim().slice(0, 6) + "..." : null,
    hasGmailUser: !!process.env.GMAIL_USER,
    gmailUser: process.env.GMAIL_USER || null,
  });
});

otpRouter.get("/brevo-status", async (c) => {
  const brevoKey = process.env.BREVO_API_KEY?.trim();
  if (!brevoKey) {
    return c.json({ error: "BREVO_API_KEY not configured" }, 400);
  }

  const headers = {
    "api-key": brevoKey,
    "Accept": "application/json",
  };

  try {
    const [accountRes, sendersRes, eventsRes] = await Promise.all([
      fetch("https://api.brevo.com/v3/account", { headers }).then((r) => r.json()).catch((e) => ({ error: e.message })),
      fetch("https://api.brevo.com/v3/senders", { headers }).then((r) => r.json()).catch((e) => ({ error: e.message })),
      fetch("https://api.brevo.com/v3/smtp/statistics/events?limit=15&sort=desc", { headers }).then((r) => r.json()).catch((e) => ({ error: e.message })),
    ]);

    return c.json({
      account: accountRes,
      senders: sendersRes,
      events: eventsRes,
    });
  } catch (err: any) {
    return c.json({ error: err.message }, 500);
  }
});


/**
 * Demo accounts for Google Play review.
 *
 * These addresses never receive an email — the code below is always accepted.
 * A passenger account and a driver account are provided so the reviewer can
 * test both sides of the marketplace (book a ride, then accept it as a driver).
 */
const REVIEWER_OTP = "123456";
const REVIEWER_EMAILS = new Set([
  "google-review@dropu.app",
  "google-review-driver@dropu.app",
]);

/** Returns the normalised email when it is a review account, else null. */
function reviewerEmail(email: string): string | null {
  const normalized = email.trim().toLowerCase();
  return REVIEWER_EMAILS.has(normalized) ? normalized : null;
}

otpRouter.post(
  "/send",
  zValidator("json", z.object({ email: z.string().email() })),
  async (c) => {
    const { email } = c.req.valid("json");

    if (reviewerEmail(email)) {
      otpStore.set(email.trim().toLowerCase(), {
        otp: REVIEWER_OTP,
        expiresAt: Date.now() + 7 * 24 * 60 * 60 * 1000,
      });
      return c.json({ data: { sent: true } });
    }

    const otp = generateOtp();
    const expiresAt = Date.now() + OTP_TTL_MS;
    const previous = otpStore.get(email);

    // The app retries after timeouts (server cold start). If a code was just
    // sent for this address, reuse it instead of emailing a second code.
    const recentlySent =
      previous && previous.sentAt && Date.now() - previous.sentAt < OTP_RESEND_COOLDOWN_MS;

    if (recentlySent) {
      return c.json({ data: { sent: true } });
    }

    try {
      await sendOtpEmail(email, otp);
      otpStore.set(email, {
        otp,
        expiresAt,
        sentAt: Date.now(),
        // Keep the previous code valid too: it may already be in the user's inbox.
        prevOtp: previous && previous.expiresAt > Date.now() ? previous.otp : undefined,
        prevExpiresAt: previous && previous.expiresAt > Date.now() ? previous.expiresAt : undefined,
      });
      return c.json({
        data: {
          sent: true,
        },
      });
    } catch (err: any) {
      console.error("Failed to send OTP email to", email, ":", err);
      const detail = err?.message || String(err);
      return c.json(
        { error: { message: `Failed to send verification email: ${detail}`, code: "EMAIL_FAILED", detail } },
        502
      );
    }

  }
);

otpRouter.post(
  "/verify",
  zValidator("json", z.object({ email: z.string().email(), otp: z.string() })),
  (c) => {
    const { email, otp: rawOtp } = c.req.valid("json");
    const otp = rawOtp.trim();

    if (reviewerEmail(email) && otp === REVIEWER_OTP) {
      return c.json({ data: { verified: true } });
    }

    const entry = otpStore.get(email);
    const now = Date.now();

    const isCurrent = !!entry && entry.otp === otp && now <= entry.expiresAt;
    const isPrevious =
      !!entry &&
      !!entry.prevOtp &&
      entry.prevOtp === otp &&
      !!entry.prevExpiresAt &&
      now <= entry.prevExpiresAt;

    if (!entry || (!isCurrent && !isPrevious)) {
      return c.json(
        { error: { message: "Invalid or expired OTP", code: "INVALID_OTP" } },
        400
      );
    }

    otpStore.delete(email);

    return c.json({ data: { verified: true } });
  }
);

export { otpRouter };
