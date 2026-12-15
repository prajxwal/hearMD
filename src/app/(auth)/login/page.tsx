"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { toast } from "sonner";
import { ensureDoctorProfile } from "@/lib/utils";
import { VerifyEmailOtp } from "@/components/VerifyEmailOtp";

export default function LoginPage() {
    const router = useRouter();
    const supabase = createClient();

    const [email, setEmail] = useState("");
    const [password, setPassword] = useState("");
    const [showPassword, setShowPassword] = useState(false);
    const [loading, setLoading] = useState(false);
    const [verifyEmail, setVerifyEmail] = useState<string | null>(null);

    // Set by /callback when a confirmation link can't be used
    useEffect(() => {
        if (new URLSearchParams(window.location.search).get("error")) {
            toast.error("That link is invalid or expired. Please sign in.");
        }
    }, []);

    const handleLogin = async (e: React.FormEvent) => {
        e.preventDefault();

        if (!email || !password) {
            toast.error("Please fill in all fields");
            return;
        }

        setLoading(true);

        try {
            const { data, error } = await supabase.auth.signInWithPassword({
                email,
                password,
            });

            if (error?.code === "email_not_confirmed") {
                // Account never confirmed: send a fresh code and verify here
                const { error: resendError } = await supabase.auth.resend({ type: "signup", email });
                if (resendError) throw resendError;
                setVerifyEmail(email);
                return;
            }
            if (error) throw error;
            await ensureDoctorProfile(supabase, data.user);

            router.push("/dashboard");
            router.refresh();
        } catch (error: unknown) {
            const message = (error as { message?: string })?.message || "Login failed";
            toast.error(message);
        } finally {
            setLoading(false);
        }
    };

    return (
        <div className="min-h-screen flex items-center justify-center p-8">
            <div className="w-full max-w-md space-y-8">
                {/* Header */}
                <div className="text-center space-y-2">
                    <h1 className="text-3xl font-bold tracking-tight">hearMD</h1>
                    <p className="text-sm text-[var(--muted)]">AI OPD Assistant</p>
                </div>

                {verifyEmail ? (
                    <VerifyEmailOtp email={verifyEmail} />
                ) : (
                <form onSubmit={handleLogin} className="space-y-6">
                    <div className="space-y-4">
                        {/* Email */}
                        <div className="space-y-2">
                            <label htmlFor="email" className="block text-xs font-bold uppercase tracking-wide">
                                Email
                            </label>
                            <input
                                id="email"
                                type="email"
                                value={email}
                                onChange={(e) => setEmail(e.target.value)}
                                placeholder="doctor@clinic.com"
                                className="w-full h-12 px-4 border-2 border-[var(--border)] bg-transparent text-sm focus:outline-none focus:ring-0"
                                autoComplete="email"
                            />
                        </div>

                        {/* Password */}
                        <div className="space-y-2">
                            <label htmlFor="password" className="block text-xs font-bold uppercase tracking-wide">
                                Password
                            </label>
                            <div className="relative">
                                <input
                                    id="password"
                                    type={showPassword ? "text" : "password"}
                                    value={password}
                                    onChange={(e) => setPassword(e.target.value)}
                                    placeholder="••••••••"
                                    className="w-full h-12 px-4 pr-12 border-2 border-[var(--border)] bg-transparent text-sm focus:outline-none focus:ring-0"
                                    autoComplete="current-password"
                                />
                                <button
                                    type="button"
                                    onClick={() => setShowPassword(!showPassword)}
                                    className="absolute right-4 top-1/2 -translate-y-1/2 text-xs font-bold uppercase text-[var(--muted)] hover:text-[var(--foreground)]"
                                >
                                    {showPassword ? "Hide" : "Show"}
                                </button>
                            </div>
                        </div>
                    </div>

                    {/* Forgot Password */}
                    <div className="text-right">
                        <Link href="/forgot-password" className="text-xs font-bold text-[var(--muted)] hover:text-[var(--foreground)] hover:underline">
                            Forgot Password?
                        </Link>
                    </div>

                    {/* Submit Button */}
                    <button
                        type="submit"
                        disabled={loading}
                        className="w-full h-12 bg-[var(--foreground)] text-[var(--background)] text-sm font-bold uppercase tracking-wide hover:opacity-90 disabled:opacity-50 transition-opacity"
                    >
                        {loading ? "Signing in..." : "Sign In"}
                    </button>
                </form>
                )}

                {/* Sign Up Link */}
                <p className="text-center text-sm text-[var(--muted)]">
                    Don&apos;t have an account?{" "}
                    <Link href="/signup" className="text-[var(--foreground)] font-bold hover:underline">
                        Sign Up
                    </Link>
                </p>
            </div>
        </div>
    );
}
