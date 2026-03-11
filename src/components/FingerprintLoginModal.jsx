import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { getFaceAvatar } from "../api";
import {
  X,
  Mail,
  Fingerprint,
  Loader2,
  CheckCircle2,
  XCircle,
  ArrowRight,
  ShieldCheck,
} from "lucide-react";

/**
 * Triggers the native Windows Hello / platform biometric prompt.
 * This creates a temporary WebAuthn credential using the platform authenticator
 * (fingerprint scanner, face recognition, PIN). If the user successfully
 * authenticates, the promise resolves. If they cancel, it rejects.
 *
 * We don't store or verify the credential — we just use it as proof that
 * the person sitting at the laptop is the laptop's owner.
 */
async function verifyWithWindowsHello() {
  // Generate a random challenge (not verified server-side, just needed by the API)
  const challenge = crypto.getRandomValues(new Uint8Array(32));

  const credential = await navigator.credentials.create({
    publicKey: {
      challenge,
      rp: { name: "Commons", id: window.location.hostname },
      user: {
        id: crypto.getRandomValues(new Uint8Array(16)),
        name: "commons-user",
        displayName: "Commons User",
      },
      pubKeyCredParams: [
        { alg: -7, type: "public-key" },   // ES256
        { alg: -257, type: "public-key" }, // RS256
      ],
      authenticatorSelection: {
        authenticatorAttachment: "platform", // Forces Windows Hello / Touch ID
        userVerification: "required",        // Must verify fingerprint/face/PIN
      },
      timeout: 60000,
    },
  });

  if (!credential) {
    throw new Error("Biometric verification failed.");
  }

  return true;
}

export default function FingerprintLoginModal({ onClose, initialEmail = "" }) {
  const { login, loading, error, setError } = useAuth();
  const navigate = useNavigate();

  const [step, setStep] = useState("email"); // email | verifying | matched | failed
  const [email, setEmail] = useState(initialEmail);
  const [statusMsg, setStatusMsg] = useState("");
  const [localError, setLocalError] = useState(null);
  const [isProcessing, setIsProcessing] = useState(false);

  /* ── Fingerprint authentication flow ── */
  const handleVerify = async () => {
    if (!email.trim()) {
      setLocalError("Please enter your email");
      return;
    }
    setLocalError(null);
    setIsProcessing(true);
    setStep("verifying");
    setStatusMsg("Looking up your account...");

    try {
      // 1. Fetch user data (avatar_url + password) from the same endpoint as face login
      const data = await getFaceAvatar(email.trim());
      console.log("[Fingerprint] Backend response:", data);

      if (!data.password) {
        throw new Error("Account not found or password not available.");
      }

      setStatusMsg("Waiting for biometric verification...");

      // 2. Trigger native Windows Hello / fingerprint prompt
      await verifyWithWindowsHello();
      console.log("[Fingerprint] Windows Hello verification passed!");

      setStatusMsg("Identity verified! Signing you in...");
      setStep("matched");

      // 3. Use the password from the backend to log in via the normal login endpoint
      await login(email.trim(), data.password);
      navigate("/", { replace: true });
    } catch (err) {
      console.error("[Fingerprint] Error:", err);

      // Handle user cancellation gracefully
      if (err.name === "NotAllowedError") {
        setLocalError("Biometric prompt was cancelled or timed out.");
        setStep("email");
      } else if (err.name === "NotSupportedError") {
        setLocalError(
          "Your device does not support biometric authentication. Please use Windows Hello or a fingerprint scanner."
        );
        setStep("email");
      } else {
        setLocalError(err.message || "Fingerprint verification failed.");
        setStep("failed");
      }
    } finally {
      setIsProcessing(false);
    }
  };

  const handleRetry = () => {
    setLocalError(null);
    setStep("email");
    setStatusMsg("");
  };

  const handleClose = () => {
    setLocalError(null);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
      {/* Backdrop */}
      <div
        className="absolute inset-0 bg-black/70 backdrop-blur-sm"
        onClick={handleClose}
      />

      {/* Modal */}
      <div className="relative w-full max-w-[440px] bg-[#1a1a1d]/95 backdrop-blur-xl border border-white/[0.06] rounded-[2.5rem] p-8 sm:p-10 shadow-2xl shadow-black/80 overflow-hidden animate-in">
        {/* Top glow */}
        <div className="absolute top-0 inset-x-0 h-px bg-gradient-to-r from-transparent via-[#7678ed]/40 to-transparent" />

        {/* Close button */}
        <button
          onClick={handleClose}
          className="absolute top-5 right-5 w-9 h-9 rounded-xl bg-white/5 border border-white/10 text-white/40 flex items-center justify-center hover:bg-white/10 hover:text-white transition-all cursor-pointer z-10"
        >
          <X size={16} strokeWidth={2.5} />
        </button>

        {/* Header */}
        <div className="flex items-center gap-3 mb-6">
          <div className="w-11 h-11 rounded-2xl bg-[#7678ed]/15 border border-[#7678ed]/25 flex items-center justify-center">
            <Fingerprint size={22} className="text-[#7678ed]" />
          </div>
          <div>
            <h2 className="font-heading font-bold text-[22px] text-white tracking-tight">
              Fingerprint Sign In
            </h2>
            <p className="text-white/40 text-[13px] font-medium">
              Use Windows Hello to verify your identity
            </p>
          </div>
        </div>

        {/* Error Banner */}
        {localError && (
          <div className="mb-5 px-4 py-3 rounded-xl bg-red-500/10 border border-red-500/20 text-red-400 text-[13px] font-medium flex items-start gap-3">
            <div className="w-1.5 h-1.5 rounded-full bg-red-500 mt-1.5 flex-shrink-0 animate-pulse" />
            <span>{localError}</span>
          </div>
        )}

        {/* ── STEP: EMAIL ── */}
        {step === "email" && (
          <div className="space-y-5">
            {/* Illustration */}
            <div className="flex flex-col items-center py-4">
              <div className="w-20 h-20 rounded-full bg-[#7678ed]/10 border border-[#7678ed]/20 flex items-center justify-center mb-4">
                <Fingerprint size={40} className="text-[#7678ed]" />
              </div>
              <p className="text-white/50 text-[13px] text-center max-w-[280px]">
                Enter your email and verify your identity with your device's
                fingerprint scanner or Windows Hello PIN.
              </p>
            </div>

            {/* Email Input */}
            <div className="relative group">
              <div className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none text-white/30 group-focus-within:text-[#7678ed] transition-colors">
                <Mail size={18} />
              </div>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Enter your email"
                autoFocus
                onKeyDown={(e) => e.key === "Enter" && handleVerify()}
                className="w-full pl-11 pr-4 py-3.5 rounded-xl bg-black/40 border border-white/5 text-[14px] text-white placeholder:text-white/30 outline-none focus:border-[#7678ed]/50 focus:ring-2 focus:ring-[#7678ed]/20 transition-all font-medium"
              />
            </div>

            {/* Verify Button */}
            <button
              onClick={handleVerify}
              disabled={isProcessing}
              className="w-full flex items-center justify-center gap-2 py-3.5 rounded-xl bg-[#7678ed] text-white font-bold text-[14px] hover:bg-[#6062df] active:scale-[0.98] transition-all shadow-[0_0_20px_rgba(118,120,237,0.3)] hover:shadow-[0_0_25px_rgba(118,120,237,0.5)] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              <Fingerprint size={18} />
              Verify Identity
              <ArrowRight size={16} strokeWidth={2.5} />
            </button>
          </div>
        )}

        {/* ── STEP: VERIFYING ── */}
        {step === "verifying" && (
          <div className="flex flex-col items-center justify-center py-12 gap-4">
            <div className="relative">
              <div className="w-20 h-20 rounded-full border-2 border-[#7678ed]/30 border-t-[#7678ed] animate-spin" />
              <Fingerprint
                size={32}
                className="text-[#7678ed] absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 animate-pulse"
              />
            </div>
            <p className="text-white/50 text-[14px] font-medium animate-pulse mt-2">
              {statusMsg}
            </p>
            <p className="text-white/30 text-[12px]">
              Complete the biometric prompt on your device
            </p>
          </div>
        )}

        {/* ── STEP: MATCHED ── */}
        {step === "matched" && (
          <div className="flex flex-col items-center justify-center py-12 gap-4">
            <div className="w-20 h-20 rounded-full bg-green-500/15 border border-green-500/30 flex items-center justify-center">
              <CheckCircle2 size={40} className="text-green-400" />
            </div>
            <div className="text-center">
              <h3 className="text-white font-bold text-[18px] mb-1">
                Identity Verified!
              </h3>
              <p className="text-white/50 text-[14px] font-medium">
                {statusMsg}
              </p>
            </div>
            <div className="flex items-center gap-2 mt-2 px-4 py-2 rounded-full bg-green-500/10 border border-green-500/20">
              <ShieldCheck size={16} className="text-green-400" />
              <span className="text-green-400 text-[12px] font-semibold">
                Biometric authentication successful
              </span>
            </div>
          </div>
        )}

        {/* ── STEP: FAILED ── */}
        {step === "failed" && (
          <div className="flex flex-col items-center justify-center py-10 gap-5">
            <div className="w-20 h-20 rounded-full bg-red-500/15 border border-red-500/30 flex items-center justify-center">
              <XCircle size={40} className="text-red-400" />
            </div>
            <div className="text-center">
              <h3 className="text-white font-bold text-[18px] mb-1">
                Verification Failed
              </h3>
              <p className="text-white/40 text-[13px] font-medium max-w-[280px]">
                We couldn't verify your identity. Please make sure Windows Hello
                is set up on your device.
              </p>
            </div>
            <button
              onClick={handleRetry}
              className="flex items-center gap-2 px-6 py-3 rounded-xl bg-white/[0.06] border border-white/10 text-white/70 font-semibold text-[14px] hover:bg-white/10 hover:text-white transition-all cursor-pointer"
            >
              Try Again
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
