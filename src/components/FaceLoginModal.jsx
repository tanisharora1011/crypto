import { useState, useRef, useEffect, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { getFaceAvatar, fetchImageAsBlobUrl } from "../api";
import * as faceapi from "face-api.js";
import {
  X,
  Mail,
  Camera,
  Loader2,
  ScanFace,
  CheckCircle2,
  XCircle,
  ArrowRight,
} from "lucide-react";

// The Euclidean distance threshold for matching two face descriptors.
// 0.6 is default but very loose. 0.45 is significantly stricter to prevent false positives.
const MATCH_THRESHOLD = 0.45;

export default function FaceLoginModal({ onClose, initialEmail = "" }) {
  const { login, loading, error, setError } = useAuth();
  const navigate = useNavigate();

  /* ── state ── */
  const [step, setStep] = useState("email"); // email | verifying | camera | matched | failed
  const [email, setEmail] = useState(initialEmail);
  const [avatarUrl, setAvatarUrl] = useState(null);
  const [userPassword, setUserPassword] = useState(null);
  const [modelsLoaded, setModelsLoaded] = useState(false);
  const [cameraReady, setCameraReady] = useState(false);
  const [isVerifying, setIsVerifying] = useState(false);
  const [statusMsg, setStatusMsg] = useState("");

  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const streamRef = useRef(null);
  const avatarImgRef = useRef(null);

  /* ── load face-api models ── */
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        await Promise.all([
          faceapi.nets.tinyFaceDetector.loadFromUri("/models"),
          faceapi.nets.faceLandmark68TinyNet.loadFromUri("/models"),
          faceapi.nets.faceRecognitionNet.loadFromUri("/models"),
        ]);
        if (!cancelled) setModelsLoaded(true);
      } catch (err) {
        console.error("Failed to load face-api models:", err);
        if (!cancelled) setError("Failed to load face recognition models");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  /* ── cleanup camera on unmount ── */
  useEffect(() => {
    return () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
      }
    };
  }, []);

  /* ── step 1: fetch avatar ── */
  const handleFetchAvatar = async () => {
    if (!email.trim()) {
      setError("Please enter your email");
      return;
    }
    setError(null);
    setStep("verifying");
    setStatusMsg("Looking up your profile...");
    try {
      const data = await getFaceAvatar(email.trim());
      console.log("[DEBUG] Backend response for getFaceAvatar:", data);
      
      // Backend returns { avatar_url, password } for face login
      if (!data.password) {
        throw new Error("Backend did not return a password for this user.");
      }
      setUserPassword(data.password);

      // Fetch image explicitly to bypass ngrok browser warning
      const objectUrl = await fetchImageAsBlobUrl(data.avatar_url);
      setAvatarUrl(objectUrl);
      setStep("camera");
      setStatusMsg("");
      
      // Wait a tick for React to render the <video> element before attaching the stream
      setTimeout(() => startCamera(), 50);
    } catch (err) {
      setError(err.message || "Could not find an avatar for this email");
      setStep("email");
    }
  };

  /* ── camera ── */
  const startCamera = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user", width: 480, height: 480 },
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
        setCameraReady(true);
      }
    } catch {
      setError("Camera access denied. Please allow camera permissions.");
      setStep("email");
    }
  };

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraReady(false);
  }, []);

  /* ── step 2: capture & compare ── */
  const handleVerify = async () => {
    if (!modelsLoaded) {
      setError("Models still loading, please wait...");
      return;
    }
    setError(null);
    setIsVerifying(true);
    try {
      setStatusMsg("Analyzing your face...");
      // Detect face in avatar image
      const avatarImg = avatarImgRef.current;
      if (!avatarImg) throw new Error("Avatar image not loaded");
      
      console.log(`[FaceLogin] Analyzing avatar... (natural: ${avatarImg.naturalWidth}x${avatarImg.naturalHeight}, display: ${avatarImg.width}x${avatarImg.height})`);

      // Relax the threshold (default is 0.5) and increase input size for better accuracy
      const detectorOptions = new faceapi.TinyFaceDetectorOptions({ inputSize: 416, scoreThreshold: 0.3 });

      const avatarDetection = await faceapi
        .detectSingleFace(avatarImg, detectorOptions)
        .withFaceLandmarks(true)
        .withFaceDescriptor();

      if (!avatarDetection) {
        console.error("[FaceLogin] Avatar detection failed. No face found in the fetched image.");
        throw new Error("No face detected in your profile photo. Please upload a clearer face photo.");
      }
      
      console.log("[FaceLogin] Avatar face detected successfully!", avatarDetection);

      // Capture frame from video
      const video = videoRef.current;
      const canvas = canvasRef.current;
      if (!video || !canvas) throw new Error("Camera not ready");

      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      const ctx = canvas.getContext("2d");
      ctx.drawImage(video, 0, 0);

      // We keep the step as "camera" so the video element stays mounted.
      // We rely on isVerifying to show progress in the button.

      const cameraDetection = await faceapi
        .detectSingleFace(canvas, detectorOptions)
        .withFaceLandmarks(true)
        .withFaceDescriptor();

      if (!cameraDetection) {
        console.error("[FaceLogin] Camera detection failed. Canvas dimensions:", canvas.width, "x", canvas.height);
        throw new Error("No face detected in the camera. Please look directly at the lens with good lighting.");
      }
      
      console.log("[FaceLogin] Camera face detected successfully!", cameraDetection);

      // Compare descriptors
      const distance = faceapi.euclideanDistance(
        avatarDetection.descriptor,
        cameraDetection.descriptor
      );

      console.log("[FaceLogin] Face distance:", distance);

      if (distance < MATCH_THRESHOLD) {
        setStatusMsg("Face matched! Signing you in...");
        setStep("matched");
        stopCamera();
        // Use the standard login endpoint with the password we got from the backend
        await login(email.trim(), userPassword);
        navigate("/", { replace: true });
      } else {
        throw new Error("Face not recognized. Please try again.");
      }
    } catch (err) {
      console.error("[FaceLogin] Verification error:", err);
      setError(err.message || "Face verification failed");
      setIsVerifying(false);
      setStatusMsg("");
    }
  };

  const handleRetry = () => {
    setError(null);
    setStep("camera");
    setStatusMsg("");
  };

  const handleClose = () => {
    stopCamera();
    setError(null);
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
      <div className="relative w-full max-w-[520px] bg-[#1a1a1d]/95 backdrop-blur-xl border border-white/[0.06] rounded-[2.5rem] p-8 sm:p-10 shadow-2xl shadow-black/80 overflow-hidden animate-in">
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
            <ScanFace size={22} className="text-[#7678ed]" />
          </div>
          <div>
            <h2 className="font-heading font-bold text-[22px] text-white tracking-tight">
              Face Sign In
            </h2>
            <p className="text-white/40 text-[13px] font-medium">
              Verify your identity using your face
            </p>
          </div>
        </div>

        {/* Error Banner */}
        {error && (
          <div className="mb-5 px-4 py-3 rounded-xl bg-red-500/10 border border-red-500/20 text-red-400 text-[13px] font-medium flex items-center gap-3">
            <div className="w-1.5 h-1.5 rounded-full bg-red-500 animate-pulse flex-shrink-0" />
            {error}
          </div>
        )}

        {/* ── STEP: EMAIL ── */}
        {step === "email" && (
          <div className="space-y-5">
            <p className="text-white/50 text-[14px] leading-relaxed">
              Enter the email associated with your account. We'll fetch your
              profile photo and compare it with your camera.
            </p>
            <div className="relative group">
              <div className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none text-white/30 group-focus-within:text-[#7678ed] transition-colors">
                <Mail size={18} />
              </div>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Email address"
                onKeyDown={(e) => e.key === "Enter" && handleFetchAvatar()}
                className="w-full pl-11 pr-4 py-3.5 rounded-xl bg-black/40 border border-white/5 text-[14px] text-white placeholder:text-white/30 outline-none focus:border-[#7678ed]/50 focus:ring-2 focus:ring-[#7678ed]/20 transition-all font-medium"
              />
            </div>
            <button
              onClick={handleFetchAvatar}
              disabled={!email.trim()}
              className="w-full flex items-center justify-center gap-2 py-3.5 rounded-xl bg-[#7678ed] text-white font-bold text-[14px] hover:bg-[#6062df] active:scale-[0.98] transition-all shadow-[0_0_20px_rgba(118,120,237,0.3)] hover:shadow-[0_0_25px_rgba(118,120,237,0.5)] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer group"
            >
              Continue
              <ArrowRight
                size={16}
                strokeWidth={2.5}
                className="group-hover:translate-x-1 transition-transform"
              />
            </button>
            {!modelsLoaded && (
              <p className="flex items-center gap-2 text-white/30 text-[12px] font-medium justify-center">
                <Loader2 size={12} className="animate-spin" />
                Loading face recognition models...
              </p>
            )}
          </div>
        )}

        {/* ── STEP: VERIFYING (loading) ── */}
        {step === "verifying" && (
          <div className="flex flex-col items-center justify-center py-12 gap-4">
            <div className="relative">
              <div className="w-16 h-16 rounded-full border-2 border-[#7678ed]/30 border-t-[#7678ed] animate-spin" />
              <ScanFace
                size={24}
                className="text-[#7678ed] absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2"
              />
            </div>
            <p className="text-white/50 text-[14px] font-medium animate-pulse">
              {statusMsg}
            </p>
          </div>
        )}

        {/* ── STEP: CAMERA ── */}
        {step === "camera" && (
          <div className="space-y-5">
            <div className="grid grid-cols-2 gap-4">
              {/* Avatar */}
              <div className="flex flex-col items-center gap-2">
                <p className="text-white/40 text-[12px] font-semibold uppercase tracking-wider">
                  Your Avatar
                </p>
                <div className="w-full aspect-square rounded-2xl bg-black/40 border border-white/5 overflow-hidden flex items-center justify-center">
                  {avatarUrl && (
                    <img
                      ref={avatarImgRef}
                      src={avatarUrl}
                      alt="Profile avatar"
                      crossOrigin="anonymous"
                      className="w-full h-full object-cover"
                    />
                  )}
                </div>
              </div>

              {/* Camera */}
              <div className="flex flex-col items-center gap-2">
                <p className="text-white/40 text-[12px] font-semibold uppercase tracking-wider">
                  Camera
                </p>
                <div className="w-full aspect-square rounded-2xl bg-black/40 border border-white/5 overflow-hidden relative flex items-center justify-center">
                  <video
                    ref={videoRef}
                    autoPlay
                    playsInline
                    muted
                    className="w-full h-full object-cover mirror"
                    style={{ transform: "scaleX(-1)" }}
                  />
                  {!cameraReady && (
                    <div className="absolute inset-0 flex items-center justify-center">
                      <Loader2
                        size={24}
                        className="text-white/30 animate-spin"
                      />
                    </div>
                  )}
                  {/* Scan overlay */}
                  <div className="absolute inset-4 border-2 border-[#7678ed]/30 rounded-xl pointer-events-none">
                    <div className="absolute top-0 left-0 w-4 h-4 border-t-2 border-l-2 border-[#7678ed] rounded-tl-lg" />
                    <div className="absolute top-0 right-0 w-4 h-4 border-t-2 border-r-2 border-[#7678ed] rounded-tr-lg" />
                    <div className="absolute bottom-0 left-0 w-4 h-4 border-b-2 border-l-2 border-[#7678ed] rounded-bl-lg" />
                    <div className="absolute bottom-0 right-0 w-4 h-4 border-b-2 border-r-2 border-[#7678ed] rounded-br-lg" />
                  </div>
                </div>
              </div>
            </div>

            <canvas ref={canvasRef} className="hidden" />

            <p className="text-white/40 text-[13px] text-center font-medium">
              Position your face in the frame and click verify
            </p>

            <button
              onClick={handleVerify}
              disabled={!cameraReady || !modelsLoaded || loading || isVerifying}
              className="w-full flex items-center justify-center gap-2 py-3.5 rounded-xl bg-[#7678ed] text-white font-bold text-[14px] hover:bg-[#6062df] active:scale-[0.98] transition-all shadow-[0_0_20px_rgba(118,120,237,0.3)] hover:shadow-[0_0_25px_rgba(118,120,237,0.5)] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              {(loading || isVerifying) ? (
                <>
                  <Loader2 size={18} className="animate-spin" />
                  {statusMsg || "Verifying..."}
                </>
              ) : (
                <>
                  <Camera size={18} />
                  Verify Face
                </>
              )}
            </button>
          </div>
        )}

        {/* ── STEP: MATCHED ── */}
        {step === "matched" && (
          <div className="flex flex-col items-center justify-center py-12 gap-4">
            <div className="w-16 h-16 rounded-full bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center">
              <CheckCircle2 size={32} className="text-emerald-400" />
            </div>
            <p className="text-emerald-400 text-[16px] font-bold">
              Face Verified!
            </p>
            <p className="text-white/40 text-[13px] font-medium animate-pulse">
              {statusMsg || "Signing you in..."}
            </p>
          </div>
        )}

        {/* ── STEP: FAILED ── */}
        {step === "failed" && (
          <div className="flex flex-col items-center justify-center py-10 gap-4">
            <div className="w-16 h-16 rounded-full bg-red-500/15 border border-red-500/30 flex items-center justify-center">
              <XCircle size={32} className="text-red-400" />
            </div>
            <p className="text-red-400 text-[16px] font-bold">
              Face Not Recognized
            </p>
            <p className="text-white/40 text-[13px] font-medium text-center max-w-xs">
              The face in the camera doesn't match your profile photo. Make sure
              you have good lighting and are looking directly at the camera.
            </p>
            <button
              onClick={handleRetry}
              className="mt-2 flex items-center gap-2 px-6 py-3 rounded-xl bg-[#7678ed]/15 border border-[#7678ed]/25 text-[#7678ed] font-bold text-[14px] hover:bg-[#7678ed]/25 transition-all cursor-pointer"
            >
              <Camera size={16} />
              Try Again
            </button>
          </div>
        )}
      </div>

      {/* Animate-in keyframes */}
      <style>{`
        .animate-in {
          animation: modalIn 0.3s cubic-bezier(0.16, 1, 0.3, 1);
        }
        @keyframes modalIn {
          from {
            opacity: 0;
            transform: scale(0.95) translateY(10px);
          }
          to {
            opacity: 1;
            transform: scale(1) translateY(0);
          }
        }
      `}</style>
    </div>
  );
}
