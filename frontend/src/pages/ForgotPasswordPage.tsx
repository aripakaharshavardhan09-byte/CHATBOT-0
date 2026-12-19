import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { ArrowLeft, CheckCircle2, KeyRound, Loader2, RotateCw, ShieldCheck } from "lucide-react";
import { Logo } from "@/components/brand/Logo";
import { OtpInput } from "@/components/auth/OtpInput";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { api } from "@/services/api";
import { extractErrorMessage } from "@/utils/format";

const emailSchema = z.object({
  email: z.string().trim().email("Enter a valid email address"),
});

const passwordSchema = z
  .object({
    password: z
      .string()
      .min(8, "At least 8 characters")
      .regex(/[A-Za-z]/, "Include at least one letter")
      .regex(/[0-9]/, "Include at least one number"),
    confirmPassword: z.string().min(1, "Confirm your password"),
  })
  .refine((d) => d.password === d.confirmPassword, {
    message: "Passwords do not match",
    path: ["confirmPassword"],
  });

export function ForgotPasswordPage() {
  const [step, setStep] = useState<"email" | "otp" | "password" | "done">("email");
  const [email, setEmail] = useState("");
  const [otp, setOtp] = useState("");
  const [resetToken, setResetToken] = useState("");
  const [cooldown, setCooldown] = useState(0);
  const [busy, setBusy] = useState(false);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const emailForm = useForm<{ email: string }>({ resolver: zodResolver(emailSchema) });
  const pwdForm = useForm<{ password: string; confirmPassword: string }>({
    resolver: zodResolver(passwordSchema),
  });

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  const handleSendOtp = async (data: { email: string }) => {
    setError(null);
    setInfoMsg(null);
    try {
      const res = await api.post("/auth/forgot-password", data);
      setEmail(data.email.toLowerCase());
      setCooldown(res.data?.data?.cooldownSeconds || 60);
      setOtp("");
      setInfoMsg(res.data?.message || "A 6-digit code has been sent if an account exists.");
      setStep("otp");
    } catch (err) {
      setError(extractErrorMessage(err));
    }
  };

  const handleResend = async () => {
    if (cooldown > 0 || busy) return;
    setError(null);
    setBusy(true);
    try {
      const res = await api.post("/auth/forgot-password", { email });
      setCooldown(res.data?.data?.cooldownSeconds || 60);
      setOtp("");
      setInfoMsg(res.data?.message || "A new verification code has been sent.");
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (otp.length !== 6) {
      setError("Please enter the full 6-digit code.");
      return;
    }
    setError(null);
    setBusy(true);
    try {
      const res = await api.post("/auth/forgot-password/verify-otp", { email, otp });
      setResetToken(res.data?.data?.resetToken || "");
      setInfoMsg(res.data?.message || "Code verified. Choose a new password.");
      setStep("password");
    } catch (err) {
      setError(extractErrorMessage(err, "Invalid or expired verification code."));
    } finally {
      setBusy(false);
    }
  };

  const handleResetPassword = async (data: { password: string; confirmPassword: string }) => {
    setError(null);
    try {
      await api.post("/auth/reset-password", { token: resetToken, ...data });
      setStep("done");
    } catch (err) {
      setError(extractErrorMessage(err));
    }
  };

  return (
    <div className="ambient-mesh flex min-h-screen items-center justify-center overflow-hidden p-4">
      <div className="ambient-orb -left-24 -top-24 h-80 w-80 bg-blue-400/25 dark:bg-blue-600/20" />
      <div
        className="ambient-orb -bottom-24 -right-24 h-80 w-80 bg-indigo-400/22 dark:bg-indigo-600/20"
        style={{ animationDelay: "-6s" }}
      />
      <div className="relative z-10 w-full max-w-md space-y-5 animate-fade-up">
        <div className="flex justify-center">
          <Logo size="lg" />
        </div>

        <Card className="glass-card rounded-3xl">
          {step === "email" && (
            <>
              <CardHeader>
                <CardTitle className="text-xl">Reset your password</CardTitle>
                <CardDescription>
                  Enter your email address and we'll send a 6-digit OTP verification code.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <form onSubmit={emailForm.handleSubmit(handleSendOtp)} className="space-y-4">
                  {error && (
                    <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">
                      {error}
                    </div>
                  )}
                  <div className="space-y-1.5">
                    <Label htmlFor="email">Email Address</Label>
                    <Input
                      id="email"
                      type="email"
                      placeholder="you@example.com"
                      {...emailForm.register("email")}
                    />
                    {emailForm.formState.errors.email && (
                      <p className="text-xs text-destructive">
                        {emailForm.formState.errors.email.message}
                      </p>
                    )}
                  </div>
                  <Button type="submit" className="w-full" disabled={emailForm.formState.isSubmitting}>
                    {emailForm.formState.isSubmitting && (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    )}
                    Send Reset Code
                  </Button>
                  <div className="text-center">
                    <Link
                      to="/login"
                      className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
                    >
                      <ArrowLeft className="h-3.5 w-3.5" />
                      Back to sign in
                    </Link>
                  </div>
                </form>
              </CardContent>
            </>
          )}

          {step === "otp" && (
            <>
              <CardHeader className="space-y-2 text-center">
                <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-accent text-primary">
                  <ShieldCheck className="h-6 w-6" />
                </div>
                <CardTitle className="text-xl">Enter verification code</CardTitle>
                <CardDescription>
                  Enter the 6-digit code sent to{" "}
                  <span className="font-semibold text-foreground">{email}</span>
                </CardDescription>
              </CardHeader>
              <CardContent>
                <form onSubmit={handleVerifyOtp} className="space-y-5">
                  {infoMsg && (
                    <div className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300">
                      <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span>{infoMsg}</span>
                    </div>
                  )}
                  {error && (
                    <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">
                      {error}
                    </div>
                  )}

                  <OtpInput value={otp} onChange={setOtp} disabled={busy} />

                  <Button type="submit" className="w-full" disabled={busy || otp.length !== 6}>
                    {busy && <Loader2 className="h-4 w-4 animate-spin" />}
                    Verify Code
                  </Button>

                  <div className="flex items-center justify-between text-xs">
                    <button
                      type="button"
                      onClick={() => {
                        setStep("email");
                        setError(null);
                      }}
                      className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground"
                    >
                      <ArrowLeft className="h-3.5 w-3.5" />
                      Change email
                    </button>
                    <button
                      type="button"
                      onClick={handleResend}
                      disabled={cooldown > 0 || busy}
                      className="inline-flex items-center gap-1 font-medium text-primary hover:underline disabled:opacity-50 disabled:no-underline"
                    >
                      <RotateCw className="h-3.5 w-3.5" />
                      {cooldown > 0 ? `Resend in ${cooldown}s` : "Resend code"}
                    </button>
                  </div>
                </form>
              </CardContent>
            </>
          )}

          {step === "password" && (
            <>
              <CardHeader className="space-y-1">
                <div className="mb-1 flex h-10 w-10 items-center justify-center rounded-lg bg-accent text-primary">
                  <KeyRound className="h-5 w-5" />
                </div>
                <CardTitle className="text-xl">Set a new password</CardTitle>
                <CardDescription>
                  Must be at least 8 characters with letters and numbers.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <form onSubmit={pwdForm.handleSubmit(handleResetPassword)} className="space-y-4">
                  {error && (
                    <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">
                      {error}
                    </div>
                  )}
                  <div className="space-y-1.5">
                    <Label htmlFor="newPassword">New Password</Label>
                    <Input id="newPassword" type="password" {...pwdForm.register("password")} />
                    {pwdForm.formState.errors.password && (
                      <p className="text-xs text-destructive">
                        {pwdForm.formState.errors.password.message}
                      </p>
                    )}
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="confirmNewPassword">Confirm New Password</Label>
                    <Input
                      id="confirmNewPassword"
                      type="password"
                      {...pwdForm.register("confirmPassword")}
                    />
                    {pwdForm.formState.errors.confirmPassword && (
                      <p className="text-xs text-destructive">
                        {pwdForm.formState.errors.confirmPassword.message}
                      </p>
                    )}
                  </div>
                  <Button type="submit" className="w-full" disabled={pwdForm.formState.isSubmitting}>
                    {pwdForm.formState.isSubmitting && (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    )}
                    Reset Password
                  </Button>
                </form>
              </CardContent>
            </>
          )}

          {step === "done" && (
            <CardContent className="space-y-4 py-8 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-emerald-100 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-400">
                <CheckCircle2 className="h-6 w-6" />
              </div>
              <div className="space-y-1">
                <h2 className="text-lg font-semibold">Password updated!</h2>
                <p className="text-xs text-muted-foreground">
                  Your password has been reset securely. You can now sign in.
                </p>
              </div>
              <Link to="/login" className="block">
                <Button className="w-full">Go to Sign In</Button>
              </Link>
            </CardContent>
          )}
        </Card>
      </div>
    </div>
  );
}
