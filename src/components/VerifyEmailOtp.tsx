"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { ensureDoctorProfile } from "@/lib/utils";
import { toast } from "sonner";

const RESEND_COOLDOWN_S = 60;

/**
 * Email confirmation by one-time code. The code goes straight from the browser to
 * Supabase Auth, which stores only its hash and expires it; our server never sees it.
 */
export function VerifyEmailOtp({ email }: { email: string }) {
    const router = useRouter();
    const [code, setCode] = useState("");
    const [verifying, setVerifying] = useState(false);
    const [cooldown, setCooldown] = useState(RESEND_COOLDOWN_S);

    useEffect(() => {
        if (cooldown <= 0) return;
        const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
        return () => clearTimeout(t);
    }, [cooldown]);

    const handleVerify = async (e: React.FormEvent) => {
        e.preventDefault();
        if (code.length < 6) {
            toast.error("Enter the code from your email");
            return;
        }

        setVerifying(true);
        try {
            const supabase = createClient();
            const { data, error } = await supabase.auth.verifyOtp({ email, token: code, type: "email" });
            if (error) throw error;
            if (!data.user) throw new Error("Verification failed");

            await ensureDoctorProfile(supabase, data.user);
            toast.success("Email verified. Welcome to hearMD!");
            router.push("/dashboard");
            router.refresh();
        } catch (error: unknown) {
            setCode("");
            toast.error((error as { message?: string })?.message || "Invalid or expired code");
        } finally {
            setVerifying(false);
        }
    };

    const handleResend = async () => {
        setCooldown(RESEND_COOLDOWN_S);
        const { error } = await createClient().auth.resend({ type: "signup", email });
        if (error) toast.error(error.message);
        else toast.success("A new code is on its way");
    };

    return (
        <form onSubmit={handleVerify} className="space-y-6">
            <div className="p-6 border-2 border-[var(--border)] text-center space-y-2">
                <p className="text-sm font-bold">Verify your email</p>
                <p className="text-sm text-[var(--muted)]">
                    Enter the verification code we sent to <strong>{email}</strong>.
                </p>
            </div>

            <div className="space-y-2">
                <label htmlFor="otp" className="block text-xs font-bold uppercase tracking-wide">
                    Verification Code
                </label>
                <input
                    id="otp"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={10}
                    value={code}
                    onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
                    placeholder="123456"
                    autoFocus
                    className="w-full h-14 px-4 border-2 border-[var(--border)] bg-transparent text-2xl tracking-[0.5em] text-center font-bold focus:outline-none focus:ring-0"
                />
            </div>

            <button
                type="submit"
                disabled={verifying}
                className="w-full h-12 bg-[var(--foreground)] text-[var(--background)] text-sm font-bold uppercase tracking-wide hover:opacity-90 disabled:opacity-50 transition-opacity"
            >
                {verifying ? "Verifying..." : "Verify Email"}
            </button>

            <button
                type="button"
                onClick={handleResend}
                disabled={cooldown > 0}
                className="w-full text-xs font-bold uppercase tracking-wide text-[var(--muted)] hover:text-[var(--foreground)] disabled:opacity-50"
            >
                {cooldown > 0 ? `Resend code in ${cooldown}s` : "Resend code"}
            </button>
        </form>
    );
}
