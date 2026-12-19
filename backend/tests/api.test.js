process.env.NODE_ENV = "test";
const path = require("node:path");
const dotenv = require("dotenv");
dotenv.config({ path: path.resolve(__dirname, "../.env") });

const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const crypto = require("node:crypto");
const request = require("supertest");

// Intercept outbound SMTP inside tests so we verify real OTP hashes & flows without spamming Gmail
const capturedOtps = new Map();
const mailService = require("../src/services/mailService");
mailService.sendOtpEmail = async ({ to, otp, purpose }) => {
  capturedOtps.set(`${purpose}:${String(to).toLowerCase()}`, otp);
  return { sent: true, mode: "test_capture" };
};

const { connectDB, disconnectDB, query } = require("../src/config/db");
const { createApp } = require("../src/app");
const { buildMessages, buildCitations } = require("../src/utils/promptBuilder");
const { validateFileMagicBytes } = require("../src/utils/fileValidation");

const runTag = crypto.randomBytes(4).toString("hex");
const emailA = `test-alice-${runTag}@example.com`;
const userA = `alice_${runTag}`;
const emailB = `test-bob-${runTag}@example.com`;
const userB = `bob_${runTag}`;

let app;
let tokenA;
let userIdA;
let tokenB;
let userIdB;
let docIdA;
let convIdA;
let forgotResetToken;

before(async () => {
  await connectDB();
  app = createApp();
});

after(async () => {
  const ids = [userIdA, userIdB].filter(Boolean);
  if (ids.length > 0) {
    await query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [ids]).catch(() => {});
  }
  await query(`DELETE FROM email_otps WHERE LOWER(email) = ANY($1::text[])`, [
    [emailA.toLowerCase(), emailB.toLowerCase()],
  ]).catch(() => {});
  await disconnectDB();
});

describe("OTP Registration, Login, Forgot & Change Password (NeonDB)", () => {
  it("rejects unauthorized access to protected routes", async () => {
    const res = await request(app).get("/api/auth/me");
    assert.equal(res.status, 401);
  });

  it("step 1: register sends 6-digit OTP and does NOT create account yet", async () => {
    const res = await request(app).post("/api/auth/register").send({
      fullName: "Alice Test",
      username: userA,
      email: emailA,
      password: "Password123",
      confirmPassword: "Password123",
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.data.requiresOtp, true);
    assert.equal(res.body.data.otp, undefined); // Never leak OTP in response
    const otp = capturedOtps.get(`register:${emailA.toLowerCase()}`);
    assert.match(otp, /^\d{6}$/);

    // Account must not exist before OTP verification
    const check = await query(`SELECT id FROM users WHERE LOWER(email) = $1`, [emailA.toLowerCase()]);
    assert.equal(check.rows.length, 0);
  });

  it("rejects wrong OTP code and decrements attempts", async () => {
    const realOtp = capturedOtps.get(`register:${emailA.toLowerCase()}`);
    const wrongOtp = realOtp === "000000" ? "111111" : "000000";
    const res = await request(app).post("/api/auth/register/verify-otp").send({
      email: emailA,
      otp: wrongOtp,
    });
    assert.equal(res.status, 400);
    assert.ok(res.body.error.message.includes("attempt"));
  });

  it("step 2: verifies valid OTP, creates User A, and returns JWT", async () => {
    const realOtp = capturedOtps.get(`register:${emailA.toLowerCase()}`);
    const res = await request(app).post("/api/auth/register/verify-otp").send({
      email: emailA,
      otp: realOtp,
    });
    assert.equal(res.status, 201);
    assert.ok(res.body.data.accessToken);
    assert.equal(res.body.data.user.emailVerified, true);
    tokenA = res.body.data.accessToken;
    userIdA = res.body.data.user.id;
  });

  it("rejects duplicate username registration", async () => {
    const res = await request(app).post("/api/auth/register").send({
      fullName: "Alice Clone",
      username: userA,
      email: `alt-${emailA}`,
      password: "Password123",
      confirmPassword: "Password123",
    });
    assert.equal(res.status, 409);
  });

  it("registers and verifies User B via OTP", async () => {
    const r1 = await request(app).post("/api/auth/register").send({
      fullName: "Bob Test",
      username: userB,
      email: emailB,
      password: "Password456",
      confirmPassword: "Password456",
    });
    assert.equal(r1.status, 200);
    const otpB = capturedOtps.get(`register:${emailB.toLowerCase()}`);
    const r2 = await request(app).post("/api/auth/register/verify-otp").send({
      email: emailB,
      otp: otpB,
    });
    assert.equal(r2.status, 201);
    tokenB = r2.body.data.accessToken;
    userIdB = r2.body.data.user.id;
  });

  it("handles Forgot Password OTP -> Verify -> Reset Password", async () => {
    const s1 = await request(app).post("/api/auth/forgot-password").send({ email: emailA });
    assert.equal(s1.status, 200);
    const otp = capturedOtps.get(`forgot_password:${emailA.toLowerCase()}`);
    assert.match(otp, /^\d{6}$/);

    const s2 = await request(app).post("/api/auth/forgot-password/verify-otp").send({
      email: emailA,
      otp,
    });
    assert.equal(s2.status, 200);
    assert.ok(s2.body.data.resetToken);
    forgotResetToken = s2.body.data.resetToken;

    const s3 = await request(app).post("/api/auth/reset-password").send({
      token: forgotResetToken,
      password: "NewPassword123",
      confirmPassword: "NewPassword123",
    });
    assert.equal(s3.status, 200);

    // Old password must fail, new password must succeed
    const oldLogin = await request(app).post("/api/auth/login").send({
      identifier: emailA,
      password: "Password123",
    });
    assert.equal(oldLogin.status, 401);

    const newLogin = await request(app).post("/api/auth/login").send({
      identifier: emailA,
      password: "NewPassword123",
    });
    assert.equal(newLogin.status, 200);
    tokenA = newLogin.body.data.accessToken;
  });

  it("handles authenticated Change Password with Email OTP", async () => {
    const sendRes = await request(app)
      .post("/api/auth/change-password/send-otp")
      .set("Authorization", `Bearer ${tokenA}`);
    assert.equal(sendRes.status, 200);
    const otp = capturedOtps.get(`change_password:${emailA.toLowerCase()}`);
    assert.match(otp, /^\d{6}$/);

    // Wrong current password must fail without consuming OTP
    const badCurr = await request(app)
      .post("/api/auth/change-password")
      .set("Authorization", `Bearer ${tokenA}`)
      .send({
        currentPassword: "WrongCurrent1",
        otp,
        newPassword: "FinalPassword123",
        confirmPassword: "FinalPassword123",
      });
    assert.equal(badCurr.status, 401);

    // Correct current password + OTP succeeds
    const okRes = await request(app)
      .post("/api/auth/change-password")
      .set("Authorization", `Bearer ${tokenA}`)
      .send({
        currentPassword: "NewPassword123",
        otp,
        newPassword: "FinalPassword123",
        confirmPassword: "FinalPassword123",
      });
    assert.equal(okRes.status, 200);

    const finalLogin = await request(app).post("/api/auth/login").send({
      identifier: emailA,
      password: "FinalPassword123",
    });
    assert.equal(finalLogin.status, 200);
    tokenA = finalLogin.body.data.accessToken;
  });
});

describe("Multi-User Data Isolation & pgvector (NeonDB)", () => {
  it("creates a document, pgvector chunk, and conversation owned by User A", async () => {
    const fakeHash = crypto.createHash("sha256").update(`alice-${runTag}`).digest("hex");
    const docIns = await query(
      `INSERT INTO documents
         (user_id, original_file_name, file_type, file_size, file_hash,
          storage_driver, storage_key, total_pages, extracted_pages,
          processing_status, processing_progress)
       VALUES ($1::uuid, 'alice-secret.pdf', 'pdf', 2048, $2, 'local', $3, 12, 12, 'completed', 100)
       RETURNING id`,
      [userIdA, fakeHash, `${userIdA}/fake.pdf`]
    );
    docIdA = docIns.rows[0].id;

    const vecLiteral = `[${Array(384).fill("0.05").join(",")}]`;
    await query(
      `INSERT INTO document_chunks
         (user_id, document_id, original_file_name, chunk_index, text,
          page_numbers, section_heading, embedding)
       VALUES ($1::uuid, $2::uuid, 'alice-secret.pdf', 0,
               'Confidential Q4 revenue for Alice Corp is $42M.',
               ARRAY[1], 'Executive Summary', $3::vector)`,
      [userIdA, docIdA, vecLiteral]
    );

    const convRes = await request(app)
      .post("/api/chat/conversations")
      .set("Authorization", `Bearer ${tokenA}`)
      .send({
        title: "Alice Private Chat",
        mode: "document",
        selectedDocumentIds: [docIdA],
      });
    assert.equal(convRes.status, 201);
    convIdA = convRes.body.data.conversation.id;
  });

  it("blocks User B from accessing User A's documents or conversations", async () => {
    assert.equal(
      (await request(app).get(`/api/documents/${docIdA}`).set("Authorization", `Bearer ${tokenB}`)).status,
      404
    );
    assert.equal(
      (await request(app).delete(`/api/documents/${docIdA}`).set("Authorization", `Bearer ${tokenB}`)).status,
      404
    );
    assert.equal(
      (await request(app)
        .post("/api/chat/conversations")
        .set("Authorization", `Bearer ${tokenB}`)
        .send({ title: "Hijack", mode: "document", selectedDocumentIds: [docIdA] })).status,
      403
    );
    assert.equal(
      (await request(app).get(`/api/chat/conversations/${convIdA}/messages`).set("Authorization", `Bearer ${tokenB}`)).status,
      404
    );
  });
});

describe("RAG Prompt Builder, File Validation & Secret Hygiene", () => {
  it("builds grounded prompts and citations without leaking secrets", async () => {
    const chunks = [
      {
        documentId: "abc",
        originalFileName: "spec.pdf",
        pageNumbers: [12, 13],
        sectionHeading: "Architecture",
        text: "NeonDB pgvector indexes 384-dim vectors.",
        score: 0.91,
      },
    ];
    const msgs = buildMessages({
      mode: "document",
      historyMessages: [],
      userMessage: "What dimension are the vectors?",
      retrievedChunks: chunks,
    });
    assert.ok(msgs[0].content.includes("I couldn't find sufficient information"));
    assert.ok(msgs[1].content.includes("<document_evidence>"));
    assert.equal(buildCitations(chunks)[0].pageStart, 12);

    const fakePdf = path.join(os.tmpdir(), `fake-${Date.now()}.pdf`);
    await fs.promises.writeFile(fakePdf, "NOT A PDF");
    assert.equal((await validateFileMagicBytes(fakePdf, "pdf")).valid, false);
    await fs.promises.unlink(fakePdf);

    const settingsRes = await request(app).get("/api/settings").set("Authorization", `Bearer ${tokenA}`);
    assert.equal(settingsRes.status, 200);
    const serialized = JSON.stringify(settingsRes.body);
    assert.equal(serialized.includes(process.env.SMTP_PASS), false);
    assert.equal(serialized.includes(process.env.GROQ_API_KEY), false);
    assert.equal(serialized.includes(process.env.JWT_SECRET), false);
  });
});
