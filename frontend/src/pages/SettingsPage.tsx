import { useEffect, useState } from "react";
import {
  CheckCircle2,
  Cpu,
  KeyRound,
  Loader2,
  MailCheck,
  Mic,
  Palette,
  Play,
  ShieldCheck,
  User as UserIcon,
  Volume2,
} from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { OtpInput } from "@/components/auth/OtpInput";
import { useAuth } from "@/context/AuthContext";
import { useTheme } from "@/context/ThemeContext";
import { useVoicePreferences } from "@/hooks/useVoicePreferences";
import { getBrowserVoiceInfo, useSpeechQueue } from "@/hooks/useSpeechQueue";
import { fetchVoiceConfig } from "@/services/voiceApi";
import { api } from "@/services/api";
import { extractErrorMessage } from "@/utils/format";
import type { ChatMode, VoiceConfig, VoiceLanguage } from "@/types";

export function SettingsPage() {
  const { user, settings, setUser, refreshSettings } = useAuth();
  const { theme, setTheme } = useTheme();
  const { prefs: voicePrefs, updatePrefs: updateVoicePrefs } = useVoicePreferences();
  const [voiceConfig, setVoiceConfig] = useState<VoiceConfig | null>(null);
  const [browserVoiceStatus, setBrowserVoiceStatus] = useState<{
    hasTelugu: boolean;
    hasEnglish: boolean;
  }>({ hasTelugu: false, hasEnglish: false });
  const previewSpeech = useSpeechQueue({
    azureConfigured: voiceConfig?.tts?.configured === true,
  });

  useEffect(() => {
    fetchVoiceConfig()
      .then((cfg) => setVoiceConfig(cfg))
      .catch(() => {});
    const updateVoices = () => {
      const info = getBrowserVoiceInfo();
      setBrowserVoiceStatus({ hasTelugu: info.hasTelugu, hasEnglish: info.hasEnglish });
    };
    updateVoices();
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.addEventListener?.("voiceschanged", updateVoices);
      return () => {
        window.speechSynthesis.removeEventListener?.("voiceschanged", updateVoices);
      };
    }
  }, []);
  const [defaultMode, setDefaultMode] = useState<ChatMode>(
    user?.preferences?.defaultMode || "normal"
  );
  const [preferredModel, setPreferredModel] = useState(
    user?.preferences?.preferredModel || settings?.defaultModel || "openai/gpt-oss-120b"
  );
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Change Password (with Email OTP when SMTP is available)
  const [otpSent, setOtpSent] = useState(false);
  const [otpRequired, setOtpRequired] = useState(true);
  const [otpCooldown, setOtpCooldown] = useState(0);
  const [sendingOtp, setSendingOtp] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [otpCode, setOtpCode] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [changingPwd, setChangingPwd] = useState(false);
  const [pwdSuccess, setPwdSuccess] = useState<string | null>(null);
  const [pwdError, setPwdError] = useState<string | null>(null);

  useEffect(() => {
    refreshSettings();
  }, [refreshSettings]);

  useEffect(() => {
    if (otpCooldown <= 0) return;
    const t = setTimeout(() => setOtpCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearTimeout(t);
  }, [otpCooldown]);

  const handleSave = async () => {
    setSaving(true);
    setSavedMsg(null);
    setError(null);
    try {
      const res = await api.patch("/settings/preferences", {
        theme,
        defaultMode,
        preferredModel,
      });
      if (res.data?.data?.user) {
        setUser(res.data.data.user);
      }
      setSavedMsg("Preferences saved.");
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const handleSendChangeOtp = async () => {
    if (otpCooldown > 0 || sendingOtp) return;
    setSendingOtp(true);
    setPwdError(null);
    setPwdSuccess(null);
    try {
      const res = await api.post("/auth/change-password/send-otp");
      const reqOtp = res.data?.data?.otpRequired !== false;
      setOtpRequired(reqOtp);
      setOtpSent(true);
      if (reqOtp) {
        setOtpCooldown(res.data?.data?.cooldownSeconds || 60);
      }
      setOtpCode("");
      setPwdSuccess(res.data?.message || `Verification code sent to ${user?.email}.`);
    } catch (err) {
      setPwdError(extractErrorMessage(err, "Failed to send OTP."));
    } finally {
      setSendingOtp(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwdError(null);
    setPwdSuccess(null);
    if (otpRequired && otpCode.length !== 6) {
      setPwdError("Please enter the 6-digit OTP sent to your email.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setPwdError("New passwords do not match.");
      return;
    }
    setChangingPwd(true);
    try {
      const res = await api.post("/auth/change-password", {
        currentPassword,
        ...(otpRequired ? { otp: otpCode } : {}),
        newPassword,
        confirmPassword,
      });
      setPwdSuccess(res.data?.message || "Password changed successfully.");
      setCurrentPassword("");
      setOtpCode("");
      setNewPassword("");
      setConfirmPassword("");
      setOtpSent(false);
    } catch (err) {
      setPwdError(extractErrorMessage(err, "Could not change password."));
    } finally {
      setChangingPwd(false);
    }
  };

  return (
    <div className="flex-1 overflow-y-auto px-4 py-6 sm:px-8">
      <div className="mx-auto max-w-3xl space-y-6 animate-fade-up">
        <div>
          <h1 className="font-display text-2xl font-extrabold tracking-tight text-foreground">
            Settings
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Manage your CHATBOT + workspace preferences, security, and system status.
          </p>
        </div>

        <Card className="glass-card rounded-2xl">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <UserIcon className="h-4 w-4 text-primary" />
              Account Profile
            </CardTitle>
            <CardDescription>Your private multi-user workspace identity.</CardDescription>
          </CardHeader>
          <CardContent className="grid grid-cols-1 gap-4 text-sm sm:grid-cols-3">
            <div>
              <div className="text-xs text-muted-foreground">Full Name</div>
              <div className="mt-0.5 font-medium">{user?.fullName}</div>
            </div>
            <div>
              <div className="text-xs text-muted-foreground">Username</div>
              <div className="mt-0.5 font-mono text-xs">@{user?.username}</div>
            </div>
            <div>
              <div className="text-xs text-muted-foreground">Email</div>
              <div className="mt-0.5 truncate font-medium">{user?.email}</div>
            </div>
          </CardContent>
        </Card>

        <Card className="glass-card rounded-2xl">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Palette className="h-4 w-4 text-primary" />
              Appearance & Defaults
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="flex items-center justify-between gap-4">
              <div>
                <Label className="text-sm font-medium">Dark Mode</Label>
                <p className="text-xs text-muted-foreground">
                  Dark theme is enabled by default.
                </p>
              </div>
              <Switch
                checked={theme === "dark"}
                onCheckedChange={(checked) => setTheme(checked ? "dark" : "light")}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="defaultMode">Default Chat Mode</Label>
              <select
                id="defaultMode"
                value={defaultMode}
                onChange={(e) => setDefaultMode(e.target.value as ChatMode)}
                className="flex h-10 w-full rounded-lg border border-input bg-card px-3 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
              >
                <option value="auto">Auto Multi-RAG (Recommended)</option>
                <option value="normal">General AI Chat (No documents)</option>
                <option value="document">Document RAG (Strict evidence)</option>
                <option value="knowledge">Knowledge Base RAG</option>
                <option value="hybrid">Hybrid RAG (Documents + Knowledge)</option>
                <option value="mixed">Mixed Mode (Evidence + General)</option>
              </select>
            </div>

            <div className="space-y-2">
              <Label htmlFor="modelSelect">Preferred AI Model</Label>
              <select
                id="modelSelect"
                value={preferredModel}
                onChange={(e) => setPreferredModel(e.target.value)}
                className="flex h-10 w-full rounded-lg border border-input bg-card px-3 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
              >
                {(settings?.availableModels || []).map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name} ({m.id})
                  </option>
                ))}
              </select>
            </div>

            {error && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">
                {error}
              </div>
            )}
            {savedMsg && (
              <div className="flex items-center gap-1.5 text-xs font-medium text-emerald-600">
                <CheckCircle2 className="h-4 w-4" />
                {savedMsg}
              </div>
            )}

            <Button onClick={handleSave} disabled={saving}>
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              Save Preferences
            </Button>
          </CardContent>
        </Card>

        {/* Change Password with Email OTP */}
        <Card className="glass-card rounded-2xl">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <KeyRound className="h-4 w-4 text-primary" />
              Change Password
            </CardTitle>
            <CardDescription>
              Update the password for{" "}
              <span className="font-medium text-foreground">{user?.email}</span>.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {pwdError && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">
                {pwdError}
              </div>
            )}
            {pwdSuccess && (
              <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>{pwdSuccess}</span>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-muted/40 px-3.5 py-3">
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <MailCheck className="h-4 w-4 text-primary" />
                <span>
                  {otpSent
                    ? otpRequired
                      ? "Enter the 6-digit code from your email inbox below."
                      : "Enter your current password and new password below."
                    : "Click continue to change your account password."}
                </span>
              </div>
              <Button
                type="button"
                size="sm"
                variant={otpSent ? "outline" : "default"}
                onClick={handleSendChangeOtp}
                disabled={sendingOtp || otpCooldown > 0}
              >
                {sendingOtp && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {otpCooldown > 0
                  ? `Resend in ${otpCooldown}s`
                  : otpSent && otpRequired
                  ? "Resend OTP"
                  : otpSent
                  ? "Reset Form"
                  : "Continue"}
              </Button>
            </div>

            {otpSent && (
              <form onSubmit={handleChangePassword} className="space-y-4 pt-1">
                {otpRequired && (
                  <div className="space-y-2">
                    <Label>6-Digit Verification Code</Label>
                    <OtpInput
                      value={otpCode}
                      onChange={setOtpCode}
                      disabled={changingPwd}
                      className="justify-start"
                    />
                  </div>
                )}

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5 sm:col-span-2">
                    <Label htmlFor="currentPassword">Current Password</Label>
                    <Input
                      id="currentPassword"
                      type="password"
                      value={currentPassword}
                      onChange={(e) => setCurrentPassword(e.target.value)}
                      required
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="newPassword">New Password</Label>
                    <Input
                      id="newPassword"
                      type="password"
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder="Min. 8 chars with letters & numbers"
                      required
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="confirmNewPassword">Confirm New Password</Label>
                    <Input
                      id="confirmNewPassword"
                      type="password"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      required
                    />
                  </div>
                </div>

                <Button
                  type="submit"
                  disabled={changingPwd || (otpRequired && otpCode.length !== 6)}
                >
                  {changingPwd && <Loader2 className="h-4 w-4 animate-spin" />}
                  Update Password
                </Button>
              </form>
            )}
          </CardContent>
        </Card>

        <Card className="glass-card rounded-2xl">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Mic className="h-4 w-4 text-primary" />
              Voice Assistant (English &amp; Telugu)
            </CardTitle>
            <CardDescription>
              Configure speech recognition, neural voice playback, and hands-free Voice Mode.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <Badge variant={voiceConfig?.stt?.configured ? "success" : "warning"}>
                STT: {voiceConfig?.stt?.configured ? "Groq Whisper Ready" : "Not Configured"}
              </Badge>
              <Badge variant={voiceConfig?.tts?.configured ? "success" : "secondary"}>
                TTS:{" "}
                {voiceConfig?.tts?.configured
                  ? `Azure Speech (${voiceConfig.tts.azureRegion})`
                  : "Browser Fallback"}
              </Badge>
              {!voiceConfig?.tts?.configured && (
                <Badge variant={browserVoiceStatus.hasTelugu ? "success" : "warning"}>
                  Telugu Browser Voice: {browserVoiceStatus.hasTelugu ? "Installed" : "Not Found"}
                </Badge>
              )}
            </div>

            {voiceConfig?.tts?.setupMessage && (
              <div className="rounded-lg border border-amber-300/50 bg-amber-50/60 px-3 py-2 text-xs text-amber-900 dark:border-amber-800/60 dark:bg-amber-950/35 dark:text-amber-200">
                {voiceConfig.tts.setupMessage}
              </div>
            )}

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="voiceInputLang">Input Language</Label>
                <select
                  id="voiceInputLang"
                  value={voicePrefs.inputLanguage}
                  onChange={(e) =>
                    updateVoicePrefs({ inputLanguage: e.target.value as VoiceLanguage })
                  }
                  className="flex h-10 w-full rounded-lg border border-input bg-card px-3 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                >
                  <option value="auto">Auto Detect (English + Telugu)</option>
                  <option value="en-IN">English (India)</option>
                  <option value="te-IN">తెలుగు — Telugu (India)</option>
                </select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="voiceOutputLang">Response Language</Label>
                <select
                  id="voiceOutputLang"
                  value={voicePrefs.outputLanguage}
                  onChange={(e) =>
                    updateVoicePrefs({ outputLanguage: e.target.value as VoiceLanguage })
                  }
                  className="flex h-10 w-full rounded-lg border border-input bg-card px-3 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                >
                  <option value="auto">Auto (Match User)</option>
                  <option value="en-IN">English (India)</option>
                  <option value="te-IN">తెలుగు — Telugu (India)</option>
                </select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="voiceEn">English Voice</Label>
                <select
                  id="voiceEn"
                  value={voicePrefs.voiceEn}
                  onChange={(e) => updateVoicePrefs({ voiceEn: e.target.value })}
                  className="flex h-10 w-full rounded-lg border border-input bg-card px-3 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                >
                  {(voiceConfig?.tts?.voices || [])
                    .filter((v) => v.language === "en-IN")
                    .map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.label}
                      </option>
                    ))}
                  {!voiceConfig?.tts?.voices?.length && (
                    <>
                      <option value="en-IN-AashiNeural">Aashi (Female · Indian English)</option>
                      <option value="en-IN-AaravNeural">Aarav (Male · Indian English)</option>
                    </>
                  )}
                </select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="voiceTe">Telugu Voice</Label>
                <select
                  id="voiceTe"
                  value={voicePrefs.voiceTe}
                  onChange={(e) => updateVoicePrefs({ voiceTe: e.target.value })}
                  className="flex h-10 w-full rounded-lg border border-input bg-card px-3 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                >
                  {(voiceConfig?.tts?.voices || [])
                    .filter((v) => v.language === "te-IN")
                    .map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.label}
                      </option>
                    ))}
                  {!voiceConfig?.tts?.voices?.length && (
                    <>
                      <option value="te-IN-ShrutiNeural">Shruti (Female · Telugu)</option>
                      <option value="te-IN-MohanNeural">Mohan (Male · Telugu)</option>
                    </>
                  )}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label className="flex items-center justify-between text-xs">
                  <span>Speaking Speed</span>
                  <span className="font-mono">{voicePrefs.speed.toFixed(2)}x</span>
                </Label>
                <input
                  type="range"
                  min={0.75}
                  max={1.75}
                  step={0.05}
                  value={voicePrefs.speed}
                  onChange={(e) => updateVoicePrefs({ speed: Number(e.target.value) })}
                  className="w-full accent-blue-600"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="flex items-center justify-between text-xs">
                  <span>Audio Volume</span>
                  <span className="font-mono">{Math.round(voicePrefs.volume * 100)}%</span>
                </Label>
                <input
                  type="range"
                  min={0.2}
                  max={1}
                  step={0.05}
                  value={voicePrefs.volume}
                  onChange={(e) => updateVoicePrefs({ volume: Number(e.target.value) })}
                  className="w-full accent-blue-600"
                />
              </div>
              <div className="space-y-1.5 sm:col-span-2">
                <Label className="flex items-center justify-between text-xs">
                  <span>Auto Turn Detection Silence Threshold</span>
                  <span className="font-mono">{(voicePrefs.vadSilenceMs / 1000).toFixed(1)}s</span>
                </Label>
                <input
                  type="range"
                  min={700}
                  max={2800}
                  step={100}
                  value={voicePrefs.vadSilenceMs}
                  onChange={(e) => updateVoicePrefs({ vadSilenceMs: Number(e.target.value) })}
                  className="w-full accent-blue-600"
                />
              </div>
            </div>

            <div className="space-y-3 border-t pt-4">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <Label className="text-sm font-medium">Auto-Speak Replies</Label>
                  <p className="text-xs text-muted-foreground">
                    Automatically read assistant answers aloud in regular chat.
                  </p>
                </div>
                <Switch
                  checked={voicePrefs.autoSpeak}
                  onCheckedChange={(checked) => updateVoicePrefs({ autoSpeak: checked })}
                />
              </div>
              <div className="flex items-center justify-between gap-4">
                <div>
                  <Label className="text-sm font-medium">Hands-Free Voice Mode</Label>
                  <p className="text-xs text-muted-foreground">
                    Automatically resume listening after the assistant finishes speaking.
                  </p>
                </div>
                <Switch
                  checked={voicePrefs.handsFree}
                  onCheckedChange={(checked) => updateVoicePrefs({ handsFree: checked })}
                />
              </div>
              <div className="flex items-center justify-between gap-4">
                <div>
                  <Label className="text-sm font-medium">Confirm Transcript Before Sending</Label>
                  <p className="text-xs text-muted-foreground">
                    Let me review and edit recognized text before asking the AI.
                  </p>
                </div>
                <Switch
                  checked={voicePrefs.confirmTranscript}
                  onCheckedChange={(checked) => updateVoicePrefs({ confirmTranscript: checked })}
                />
              </div>
              <div className="flex items-center justify-between gap-4">
                <div>
                  <Label className="text-sm font-medium">High-Accuracy Whisper v3</Label>
                  <p className="text-xs text-muted-foreground">
                    Always use whisper-large-v3 instead of the faster turbo model.
                  </p>
                </div>
                <Switch
                  checked={voicePrefs.highAccuracyStt}
                  onCheckedChange={(checked) => updateVoicePrefs({ highAccuracyStt: checked })}
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() =>
                  previewSpeech.speakFullMessage(
                    "Hello! I am CHATBOT Plus, your multilingual AI assistant.",
                    {
                      language: "en-IN",
                      voiceEn: voicePrefs.voiceEn,
                      speed: voicePrefs.speed,
                      volume: voicePrefs.volume,
                    }
                  )
                }
              >
                <Play className="h-3.5 w-3.5" />
                Preview English Voice
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() =>
                  previewSpeech.speakFullMessage(
                    "నమస్కారం! నేను CHATBOT Plus, మీ PDF మరియు Knowledge Base సహాయకుడిని.",
                    {
                      language: "te-IN",
                      voiceTe: voicePrefs.voiceTe,
                      speed: voicePrefs.speed,
                      volume: voicePrefs.volume,
                    }
                  )
                }
              >
                <Volume2 className="h-3.5 w-3.5" />
                Preview Telugu Voice
              </Button>
              {previewSpeech.ttsWarning && (
                <p className="w-full text-xs text-amber-600 dark:text-amber-300">
                  {previewSpeech.ttsWarning}
                </p>
              )}
            </div>
          </CardContent>
        </Card>

        <Card className="glass-card rounded-2xl">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Cpu className="h-4 w-4 text-primary" />
              Pipeline Limits & Security
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-muted-foreground">AI API Status</span>
              <Badge variant={settings?.groqConfigured ? "success" : "warning"}>
                {settings?.groqConfigured ? "Configured on Backend" : "Missing GROQ_API_KEY"}
              </Badge>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-muted-foreground">Maximum Document Pages</span>
              <span className="font-mono font-medium">{settings?.limits?.maxPages || 200} pages</span>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-muted-foreground">Maximum Upload Size</span>
              <span className="font-mono font-medium">
                {settings?.limits?.maxUploadSizeMb || 100} MB
              </span>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-muted-foreground">Chunk Size / Overlap</span>
              <span className="font-mono font-medium">
                {settings?.limits?.chunkSizeTokens || 800} /{" "}
                {settings?.limits?.chunkOverlapTokens || 120} tokens
              </span>
            </div>
            <div className="mt-3 flex items-center gap-2 rounded-lg bg-muted/60 p-3 text-xs text-muted-foreground">
              <ShieldCheck className="h-4 w-4 shrink-0 text-primary" />
              API keys and SMTP credentials remain strictly server-side. OTP codes are stored
              SHA-256 hashed with 10-minute expiry and lockout protection.
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
