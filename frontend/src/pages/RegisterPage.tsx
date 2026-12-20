import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { ArrowLeft, CheckCircle2, Eye, EyeOff, Loader2, MailCheck, RotateCw } from "lucide-react";
import { BrandCredit, Logo } from "@/components/brand/Logo";
import { OtpInput } from "@/components/auth/OtpInput";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useAuth } from "@/context/AuthContext";
import { extractErrorMessage } from "@/utils/format";

const registerSchema = z
  .object({
    fullName: z.string().trim().min(2, "Full name must be at least 2 characters").max(100),
    username: z
      .string()
      .trim()
      .min(3, "Username must be at least 3 characters")
      .max(32)
      .regex(/^[a-zA-Z0-9_.-]+$/, "Letters, numbers, underscores, dots, and hyphens only"),
    email: z.string().trim().email("Enter a valid email address"),
    password: z
      .string()
      .min(8, "At least 8 characters")
      .regex(/[A-Za-z]/, "Include at least one letter")
      .regex(/[0-9]/, "Include at least one number"),
    confirmPassword: z.string().min(1, "Confirm your password"),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: "Passwords do not match",
    path: ["confirmPassword"],
  });

type RegisterForm = z.infer<typeof registerSchema>;

export function RegisterPage() {
  const { register: registerUser, verifyRegisterOtp, resendRegisterOtp } = useAuth();
  const navigate = useNavigate();

  const [step, setStep] = useState<"form" | "otp">("form");
  const [pendingEmail, setPendingEmail] = useState("");
  const [otp, setOtp] = useState("");
  const [cooldown, setCooldown] = useState(0);
  const [verifying, setVerifying] = useState(false);
  const [resending, setResending] = useState(false);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<RegisterForm>({
    resolver: zodResolver(registerSchema),
  });

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  const onSubmitForm = async (data: RegisterForm) => {
    setServerError(null);
    setInfoMsg(null);
    try {
      const resp = await registerUser(data);
      if (!resp.requiresOtp) {
        navigate("/", { replace: true });
        return;
      }
      setPendingEmail(resp.email);
      setCooldown(resp.cooldownSeconds || 60);
      setOtp("");
      setInfoMsg(resp.message);
      setStep("otp");
    } catch (err) {
      setServerError(extractErrorMessage(err, "Registration failed. Please try again."));
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (otp.length !== 6) {
      setServerError("Please enter the full 6-digit verification code.");
      return;
    }
    setServerError(null);
    setVerifying(true);
    try {
      await verifyRegisterOtp({ email: pendingEmail, otp });
      navigate("/", { replace: true });
    } catch (err) {
      setServerError(extractErrorMessage(err, "Invalid or expired verification code."));
    } finally {
      setVerifying(false);
    }
  };

  const handleResend = async () => {
    if (cooldown > 0 || resending) return;
    setServerError(null);
    setResending(true);
    try {
      const resp = await resendRegisterOtp(pendingEmail);
      setCooldown(resp.cooldownSeconds || 60);
      setInfoMsg(resp.message);
      setOtp("");
    } catch (err) {
      setServerError(extractErrorMessage(err, "Could not resend code."));
    } finally {
      setResending(false);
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
        <div className="flex flex-col items-center text-center">
          <Logo size="lg" showTagline />
        </div>

        <Card className="glass-card rounded-3xl">
          {step === "form" ? (
            <>
              <CardHeader className="space-y-1">
                <CardTitle className="text-xl">Create your CHATBOT + account</CardTitle>
                <CardDescription>
                  Create your private workspace for documents and AI chat.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <form onSubmit={handleSubmit(onSubmitForm)} className="space-y-3.5">
                  {serverError && (
                    <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">
                      {serverError}
                    </div>
                  )}

                  <div className="space-y-1">
                    <Label htmlFor="fullName">Full Name</Label>
                    <Input id="fullName" placeholder="Jane Doe" {...register("fullName")} />
                    {errors.fullName && (
                      <p className="text-xs text-destructive">{errors.fullName.message}</p>
                    )}
                  </div>

                  <div className="space-y-1">
                    <Label htmlFor="username">Username</Label>
                    <Input
                      id="username"
                      autoComplete="username"
                      placeholder="janedoe"
                      {...register("username")}
                    />
                    {errors.username && (
                      <p className="text-xs text-destructive">{errors.username.message}</p>
                    )}
                  </div>

                  <div className="space-y-1">
                    <Label htmlFor="email">Email</Label>
                    <Input
                      id="email"
                      type="email"
                      autoComplete="email"
                      placeholder="jane@example.com"
                      {...register("email")}
                    />
                    {errors.email && (
                      <p className="text-xs text-destructive">{errors.email.message}</p>
                    )}
                  </div>

                  <div className="space-y-1">
                    <Label htmlFor="password">Password</Label>
                    <div className="relative">
                      <Input
                        id="password"
                        type={showPassword ? "text" : "password"}
                        autoComplete="new-password"
                        placeholder="Min. 8 chars with letters & numbers"
                        className="pr-10"
                        {...register("password")}
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((s) => !s)}
                        className="absolute right-3 top-2.5 text-muted-foreground hover:text-foreground"
                      >
                        {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    </div>
                    {errors.password && (
                      <p className="text-xs text-destructive">{errors.password.message}</p>
                    )}
                  </div>

                  <div className="space-y-1">
                    <Label htmlFor="confirmPassword">Confirm Password</Label>
                    <Input
                      id="confirmPassword"
                      type={showPassword ? "text" : "password"}
                      autoComplete="new-password"
                      placeholder="Repeat your password"
                      {...register("confirmPassword")}
                    />
                    {errors.confirmPassword && (
                      <p className="text-xs text-destructive">{errors.confirmPassword.message}</p>
                    )}
                  </div>

                  <Button type="submit" className="w-full" disabled={isSubmitting}>
                    {isSubmitting && <Loader2 className="h-4 w-4 animate-spin" />}
                    Create Account
                  </Button>
                </form>

                <div className="mt-5 text-center text-xs text-muted-foreground">
                  Already have an account?{" "}
                  <Link to="/login" className="font-semibold text-primary hover:underline">
                    Sign in
                  </Link>
                </div>
              </CardContent>
            </>
          ) : (
            <>
              <CardHeader className="space-y-2 text-center">
                <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-accent text-primary">
                  <MailCheck className="h-6 w-6" />
                </div>
                <CardTitle className="text-xl">Verify your email</CardTitle>
                <CardDescription>
                  Enter the 6-digit code sent to{" "}
                  <span className="font-semibold text-foreground">{pendingEmail}</span>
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
                  {serverError && (
                    <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">
                      {serverError}
                    </div>
                  )}

                  <OtpInput value={otp} onChange={setOtp} disabled={verifying} />

                  <Button type="submit" className="w-full" disabled={verifying || otp.length !== 6}>
                    {verifying && <Loader2 className="h-4 w-4 animate-spin" />}
                    Verify & Create Account
                  </Button>

                  <div className="flex items-center justify-between text-xs">
                    <button
                      type="button"
                      onClick={() => {
                        setStep("form");
                        setServerError(null);
                      }}
                      className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground"
                    >
                      <ArrowLeft className="h-3.5 w-3.5" />
                      Edit details
                    </button>

                    <button
                      type="button"
                      onClick={handleResend}
                      disabled={cooldown > 0 || resending}
                      className="inline-flex items-center gap-1 font-medium text-primary hover:underline disabled:opacity-50 disabled:no-underline"
                    >
                      <RotateCw className={`h-3.5 w-3.5 ${resending ? "animate-spin" : ""}`} />
                      {cooldown > 0 ? `Resend in ${cooldown}s` : "Resend code"}
                    </button>
                  </div>
                </form>
              </CardContent>
            </>
          )}
        </Card>
        <BrandCredit className="pt-1" />
      </div>
    </div>
  );
}
