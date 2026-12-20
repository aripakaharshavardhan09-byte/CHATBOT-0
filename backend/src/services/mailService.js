const net = require("net");
const nodemailer = require("nodemailer");
const axios = require("axios");
const { env } = require("../config/env");

let smtpTransporters = [];

function isGmailScriptConfigured() {
  return /^https:\/\/script\.google\.com\/.+/i.test(env.gmailScript.url);
}

function isSmtpCredentialsPresent() {
  return Boolean(env.smtp.host && env.smtp.user && env.smtp.pass);
}

function isSmtpConfigured() {
  return isGmailScriptConfigured() || isSmtpCredentialsPresent();
}

function isEmailOtpActiveOnHost() {
  if (isGmailScriptConfigured() || env.forceEmailOtp) return true;
  if (env.disableEmailOtp || env.isRender) return false;
  return isSmtpCredentialsPresent();
}

function probeTcpPort(host, port, timeoutMs = 2500) {
  return new Promise((resolve) => {
    const start = Date.now();
    const socket = new net.Socket();
    let settled = false;
    const finish = (ok, reason) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve({ host, port, reachable: ok, latencyMs: Date.now() - start, ...(reason ? { reason } : {}) });
    };
    socket.setTimeout(timeoutMs);
    socket.once("connect", () => finish(true));
    socket.once("timeout", () => finish(false, "timeout"));
    socket.once("error", (err) => finish(false, err.code || err.message));
    socket.connect(port, host);
  });
}

async function getEmailDiagnostics(runPortProbe = false) {
  const base = {
    configured: isSmtpConfigured(),
    activeTransport: isGmailScriptConfigured()
      ? "gmail_script_https"
      : isSmtpCredentialsPresent()
      ? "smtp"
      : "none",
    gmailScriptConfigured: isGmailScriptConfigured(),
    gmailScriptUrlSetButInvalid: Boolean(env.gmailScript.url) && !isGmailScriptConfigured(),
    smtpCredentialsConfigured: isSmtpCredentialsPresent(),
    smtpHost: env.smtp.host || null,
    smtpPort: env.smtp.port || 587,
    renderHost: env.isRender,
    otpActive: isEmailOtpActiveOnHost(),
  };

  if (runPortProbe && env.smtp.host) {
    const [port587, port465] = await Promise.all([
      probeTcpPort(env.smtp.host, 587),
      probeTcpPort(env.smtp.host, 465),
    ]);
    base.portProbe = { port587, port465 };
  }

  return base;
}

function getSmtpTransporters() {
  if (!env.smtp.host || !env.smtp.user || !env.smtp.pass) return [];
  if (smtpTransporters.length > 0) return smtpTransporters;

  const primaryPort = env.smtp.port || 587;
  const attempts = [
    { port: primaryPort, secure: primaryPort === 465 },
    primaryPort === 587 ? { port: 465, secure: true } : { port: 587, secure: false },
  ];

  smtpTransporters = attempts.map(({ port, secure }) => ({
    port,
    tx: nodemailer.createTransport({
      host: env.smtp.host,
      port,
      secure,
      auth: {
        user: env.smtp.user,
        pass: env.smtp.pass,
      },
      connectionTimeout: env.isRender ? 4500 : 8000,
      greetingTimeout: env.isRender ? 4500 : 8000,
      socketTimeout: env.isRender ? 6000 : 12000,
    }),
  }));
  return smtpTransporters;
}

const PURPOSE_META = {
  register: {
    subject: "Your CHATBOT + Verification Code",
    heading: "Verify your email address",
    intro:
      "Welcome to CHATBOT +! Enter this 6-digit verification code to complete your account registration.",
    footer:
      "If you did not try to create a CHATBOT + account, you can safely ignore this email.",
  },
  forgot_password: {
    subject: "Your CHATBOT + Password Reset Code",
    heading: "Reset your password",
    intro:
      "We received a request to reset your CHATBOT + password. Use this 6-digit code to verify your identity.",
    footer:
      "If you did not request a password reset, please ignore this email — your password remains unchanged.",
  },
  change_password: {
    subject: "Your CHATBOT + Change Password Code",
    heading: "Confirm password change",
    intro:
      "Use this 6-digit security code to confirm changing your CHATBOT + account password.",
    footer: "If you did not initiate this change, please reset your password immediately.",
  },
};

function buildOtpHtml({ fullName, otp, purpose, expiryMinutes = 10 }) {
  const meta = PURPOSE_META[purpose] || PURPOSE_META.register;
  const safeName = String(fullName || "there")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");

  return `
  <!doctype html>
  <html>
    <body style="margin:0;padding:0;background-color:#0b1120;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="padding:32px 16px;">
        <tr>
          <td align="center">
            <table role="presentation" width="100%" style="max-width:480px;background:#111a2e;border:1px solid #24324d;border-radius:16px;overflow:hidden;">
              <tr>
                <td style="background:linear-gradient(135deg,#1e3a8a,#2563eb);padding:24px 28px;color:#ffffff;">
                  <div style="font-size:20px;font-weight:700;letter-spacing:-0.02em;">CHATBOT <span style="color:#93c5fd;">+</span></div>
                  <div style="font-size:12px;opacity:0.88;margin-top:4px;">Your Documents. Your AI. Your Answers.</div>
                </td>
              </tr>
              <tr>
                <td style="padding:28px;">
                  <h1 style="margin:0 0 12px;font-size:20px;color:#f1f5f9;">${meta.heading}</h1>
                  <p style="margin:0 0 16px;font-size:14px;line-height:1.6;color:#cbd5e1;">Hi ${safeName},</p>
                  <p style="margin:0 0 22px;font-size:14px;line-height:1.6;color:#cbd5e1;">${meta.intro}</p>
                  <div style="background:#0f172a;border:1px dashed #3b82f6;border-radius:12px;padding:18px;text-align:center;margin:0 0 22px;">
                    <div style="font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:0.12em;color:#94a3b8;margin-bottom:6px;">One-Time Verification Code</div>
                    <div style="font-family:'SF Mono',Menlo,Consolas,monospace;font-size:32px;font-weight:700;letter-spacing:0.28em;color:#60a5fa;">${otp}</div>
                  </div>
                  <p style="margin:0 0 8px;font-size:13px;color:#94a3b8;">This code expires in <strong style="color:#e2e8f0;">${expiryMinutes} minutes</strong> and can only be used once. Do not share it with anyone.</p>
                  <hr style="border:none;border-top:1px solid #24324d;margin:22px 0 16px;" />
                  <p style="margin:0;font-size:12px;line-height:1.5;color:#64748b;">${meta.footer}</p>
                </td>
              </tr>
            </table>
          </td>
        </tr>
      </table>
    </body>
  </html>
  `;
}

async function sendOtpEmail({ to, fullName, otp, purpose, expiryMinutes = 10 }) {
  const meta = PURPOSE_META[purpose] || PURPOSE_META.register;
  const html = buildOtpHtml({ fullName, otp, purpose, expiryMinutes });
  const text = [
    `Hi ${fullName || "there"},`,
    "",
    meta.intro,
    "",
    `Your 6-digit code: ${otp}`,
    "",
    `This code expires in ${expiryMinutes} minutes. Do not share it with anyone.`,
    "",
    meta.footer,
    "",
    "— CHATBOT +",
  ].join("\n");

  // 1. Free Gmail Apps Script HTTPS Relay (port 443 — works on Render Free Tier using your own Gmail!)
  if (isGmailScriptConfigured()) {
    const scriptUrl = env.gmailScript.url;
    const scriptSecret = env.gmailScript.secret;
    const res = await axios.post(
      scriptUrl,
      {
        secret: scriptSecret || undefined,
        to,
        subject: meta.subject,
        text,
        html,
        fromName: "CHATBOT +",
      },
      {
        headers: { "Content-Type": "application/json" },
        timeout: 15000,
        maxRedirects: 5,
      }
    );
    const data = res.data;
    if (typeof data === "object" && data !== null && data.ok === false) {
      throw new Error(data.error || "Gmail Apps Script relay rejected the email request.");
    }
    console.info(`[EMAIL] Sent ${purpose} OTP to ${to} via Gmail Apps Script HTTPS relay.`);
    return { sent: true, mode: "gmail_script" };
  }

  // 2. Direct SMTP with strict timeouts and automatic 587 <-> 465 fallback
  const transports = getSmtpTransporters();
  if (transports.length === 0) {
    if (!env.isProd && env.nodeEnv !== "test") {
      console.info(`[DEV] SMTP not configured — OTP (${purpose}) for ${to} generated.`);
    }
    return { sent: false, mode: "not_configured" };
  }

  let lastErr = null;
  for (const { port, tx } of transports) {
    try {
      const info = await tx.sendMail({
        from: env.smtp.from,
        replyTo: env.smtp.user,
        to,
        subject: meta.subject,
        text,
        html,
      });
      console.info(
        `[SMTP] Sent ${purpose} OTP to ${to} via port ${port} | accepted=${JSON.stringify(info.accepted || [])} | resp=${info.response}`
      );
      return { sent: true, mode: "smtp", port, messageId: info.messageId };
    } catch (err) {
      lastErr = err;
      console.warn(`[SMTP] Port ${port} failed for ${to}: ${err.message}`);
    }
  }

  throw lastErr || new Error("All SMTP delivery attempts failed.");
}

module.exports = {
  isGmailScriptConfigured,
  isSmtpCredentialsPresent,
  isSmtpConfigured,
  isEmailOtpActiveOnHost,
  getEmailDiagnostics,
  sendOtpEmail,
};
