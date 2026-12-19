const nodemailer = require("nodemailer");
const { env } = require("../config/env");

let transporter = null;

function isSmtpConfigured() {
  return Boolean(env.smtp.host && env.smtp.user && env.smtp.pass);
}

function getTransporter() {
  if (!isSmtpConfigured()) return null;
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: env.smtp.host,
      port: env.smtp.port,
      secure: env.smtp.port === 465,
      auth: {
        user: env.smtp.user,
        pass: env.smtp.pass,
      },
    });
  }
  return transporter;
}

const PURPOSE_META = {
  register: {
    subject: "Your CHATBOT + Verification Code",
    heading: "Verify your email address",
    intro: "Welcome to CHATBOT +! Enter this 6-digit verification code to complete your account registration.",
    footer: "If you did not try to create a CHATBOT + account, you can safely ignore this email.",
  },
  forgot_password: {
    subject: "Your CHATBOT + Password Reset Code",
    heading: "Reset your password",
    intro: "We received a request to reset your CHATBOT + password. Use this 6-digit code to verify your identity.",
    footer: "If you did not request a password reset, please ignore this email — your password remains unchanged.",
  },
  change_password: {
    subject: "Your CHATBOT + Change Password Code",
    heading: "Confirm password change",
    intro: "Use this 6-digit security code to confirm changing your CHATBOT + account password.",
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
    <body style="margin:0;padding:0;background-color:#f4f7fb;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="padding:32px 16px;">
        <tr>
          <td align="center">
            <table role="presentation" width="100%" style="max-width:480px;background:#ffffff;border:1px solid #e2e8f0;border-radius:16px;overflow:hidden;">
              <tr>
                <td style="background:linear-gradient(135deg,#1e3a8a,#2563eb);padding:24px 28px;color:#ffffff;">
                  <div style="font-size:20px;font-weight:700;letter-spacing:-0.02em;">CHATBOT <span style="color:#93c5fd;">+</span></div>
                  <div style="font-size:12px;opacity:0.88;margin-top:4px;">Your Documents. Your AI. Your Answers.</div>
                </td>
              </tr>
              <tr>
                <td style="padding:28px;">
                  <h1 style="margin:0 0 12px;font-size:20px;color:#0f172a;">${meta.heading}</h1>
                  <p style="margin:0 0 16px;font-size:14px;line-height:1.6;color:#334155;">Hi ${safeName},</p>
                  <p style="margin:0 0 22px;font-size:14px;line-height:1.6;color:#334155;">${meta.intro}</p>
                  <div style="background:#f1f5f9;border:1px dashed #94a3b8;border-radius:12px;padding:18px;text-align:center;margin:0 0 22px;">
                    <div style="font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:0.12em;color:#64748b;margin-bottom:6px;">One-Time Verification Code</div>
                    <div style="font-family:'SF Mono',Menlo,Consolas,monospace;font-size:32px;font-weight:700;letter-spacing:0.28em;color:#1e3a8a;">${otp}</div>
                  </div>
                  <p style="margin:0 0 8px;font-size:13px;color:#475569;">This code expires in <strong>${expiryMinutes} minutes</strong> and can only be used once. Do not share it with anyone.</p>
                  <hr style="border:none;border-top:1px solid #e2e8f0;margin:22px 0 16px;" />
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
  const tx = getTransporter();
  if (!tx) {
    if (!env.isProd && env.nodeEnv !== "test") {
      console.info(`[DEV] SMTP not configured — OTP (${purpose}) for ${to} generated.`);
    }
    return { sent: false, mode: "not_configured" };
  }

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

  const info = await tx.sendMail({
    from: env.smtp.from,
    replyTo: env.smtp.user,
    to,
    subject: meta.subject,
    text,
    html: buildOtpHtml({ fullName, otp, purpose, expiryMinutes }),
  });

  console.info(
    `[SMTP] Sent ${purpose} OTP to ${to} | accepted=${JSON.stringify(info.accepted || [])} | resp=${info.response}`
  );

  return { sent: true, mode: "smtp", messageId: info.messageId };
}

module.exports = { isSmtpConfigured, sendOtpEmail };
