import type { SupabaseClient, User } from "@supabase/supabase-js";

/**
 * Format a date as a relative string ("Today", "Yesterday", "3 days ago")
 * or fall back to locale date for older dates.
 */
export function formatRelativeDate(date: string): string {
    const d = new Date(date);
    const now = new Date();
    const diffMs = now.getTime() - d.getTime();
    const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));

    if (diffDays === 0) return "Today";
    if (diffDays === 1) return "Yesterday";
    if (diffDays < 7) return `${diffDays} days ago`;
    return d.toLocaleDateString();
}

/**
 * Format a date string as "23 Feb 2026" (short date, no time).
 */
export function formatDate(date: string): string {
    return new Date(date).toLocaleDateString("en-IN", {
        day: "numeric",
        month: "short",
        year: "numeric",
    });
}

/**
 * Format a date string as "23 Feb 2026, 08:30 PM" (date + time).
 */
export function formatDateTime(date: string): string {
    return new Date(date).toLocaleDateString("en-IN", {
        day: "numeric",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
    });
}

/**
 * Create the doctor row from the details saved at signup, if it doesn't exist yet.
 * Signup can't insert it: with email confirmation on there is no session until the link is clicked.
 */
export async function ensureDoctorProfile(supabase: SupabaseClient, user: User): Promise<void> {
    const { data: existing } = await supabase.from("doctors").select("id").eq("user_id", user.id).maybeSingle();
    if (existing) return;

    const meta = user.user_metadata ?? {};
    if (!meta.full_name || !meta.registration_number || !meta.specialization) return; // account made before signup saved these

    const { error } = await supabase.from("doctors").insert({
        user_id: user.id,
        email: user.email,
        full_name: meta.full_name,
        registration_number: meta.registration_number,
        specialization: meta.specialization,
    });
    if (error) throw error;
}

/** Rows per page on list screens (Supabase caps a single request at 1000 rows). */
export const PAGE_SIZE = 50;

/**
 * Make typed search text safe inside a PostgREST or()/ilike filter:
 * , ( ) " split or break the filter and % * \ are wildcards.
 */
export function toFilterTerm(query: string): string {
    return query.replace(/[,()"%*\\]/g, " ").replace(/\s+/g, " ").trim();
}
