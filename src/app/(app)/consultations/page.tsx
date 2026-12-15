"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { formatDateTime, PAGE_SIZE, toFilterTerm } from "@/lib/utils";
import { PageHeader, EmptyState, SearchBar, StatusBadge, Button, ListSkeleton } from "@/components/ui";
import type { Consultation } from "@/lib/types";

const SELECT = `
    id,
    created_at,
    status,
    diagnosis,
    patient:patients(patient_number, name, age, gender)
`;

export default function ConsultationsPage() {
    const [consultations, setConsultations] = useState<Consultation[]>([]);
    const [total, setTotal] = useState(0);
    const [search, setSearch] = useState("");
    const [loading, setLoading] = useState(true);
    const [loadingMore, setLoadingMore] = useState(false);

    // Search and page in the database: loading everything stops at Supabase's 1000-row cap
    const fetchPage = useCallback(async (offset: number, rawSearch: string) => {
        const supabase = createClient();
        const term = toFilterTerm(rawSearch);
        let query = supabase
            .from("consultations")
            .select(SELECT, { count: "exact" })
            .order("created_at", { ascending: false })
            .range(offset, offset + PAGE_SIZE - 1);

        if (term) {
            // Patient name/ID live on another table: find matching patients first
            const { data: matches } = await supabase
                .from("patients")
                .select("id")
                .or(`name.ilike.%${term}%,patient_number.ilike.%${term}%`)
                .limit(200);
            const ids = (matches || []).map((p) => p.id);
            query = query.or(
                ids.length ? `diagnosis.ilike.%${term}%,patient_id.in.(${ids.join(",")})` : `diagnosis.ilike.%${term}%`
            );
        }

        const { data, error, count } = await query;
        if (error) throw error;
        const rows = (data || []).map((c) => ({
            ...c,
            patient: Array.isArray(c.patient) ? c.patient[0] : c.patient,
        })) as Consultation[];
        return { rows, count: count ?? 0 };
    }, []);

    useEffect(() => {
        let cancelled = false;
        const timer = setTimeout(async () => {
            try {
                const { rows, count } = await fetchPage(0, search);
                if (cancelled) return;
                setConsultations(rows);
                setTotal(count);
            } catch (error) {
                console.error("Error fetching consultations:", error);
            } finally {
                if (!cancelled) setLoading(false);
            }
        }, search ? 300 : 0);
        return () => {
            cancelled = true;
            clearTimeout(timer);
        };
    }, [search, fetchPage]);

    const loadMore = async () => {
        setLoadingMore(true);
        try {
            const { rows } = await fetchPage(consultations.length, search);
            setConsultations((prev) => [...prev, ...rows]);
        } catch (error) {
            console.error("Error fetching consultations:", error);
            toast.error("Failed to load more consultations");
        } finally {
            setLoadingMore(false);
        }
    };

    const deleteConsultation = async (id: string, e: React.MouseEvent) => {
        e.preventDefault();
        e.stopPropagation();

        if (!confirm("Delete this abandoned consultation?")) return;

        try {
            const supabase = createClient();
            const { error } = await supabase
                .from("consultations")
                .delete()
                .eq("id", id);

            if (error) throw error;

            setConsultations((prev) => prev.filter((c) => c.id !== id));
            setTotal((t) => t - 1);
            toast.success("Consultation deleted");
        } catch (err) {
            console.error("Delete error:", err);
            toast.error("Failed to delete consultation");
        }
    };

    if (loading) return <ListSkeleton />;

    return (
        <div className="space-y-8">
            <PageHeader
                title="Consultations"
                subtitle={`${total} consultation${total !== 1 ? "s" : ""}${search ? " found" : " recorded"}`}
                actions={
                    <Link href="/consultations/new">
                        <Button icon={<Plus className="h-4 w-4" />}>
                            New Consultation
                        </Button>
                    </Link>
                }
            />

            <SearchBar
                value={search}
                onChange={setSearch}
                placeholder="Search by patient name, patient ID, or diagnosis..."
            />

            {/* Consultations List */}
            <div className="border-2 border-[var(--border)]">
                {consultations.length === 0 ? (
                    <EmptyState
                        message={search ? "No consultations match your search" : "No consultations yet"}
                    />
                ) : (
                    <div className="divide-y-2 divide-[var(--border)]">
                        {consultations.map((consultation) => (
                            <Link
                                key={consultation.id}
                                href={`/consultations/${consultation.id}`}
                                className="flex items-center justify-between p-4 hover:bg-[var(--foreground)]/5 transition-colors"
                            >
                                <div className="space-y-1">
                                    <p className="font-bold">
                                        {consultation.patient?.name || "Unknown Patient"}
                                    </p>
                                    <p className="text-xs text-[var(--muted)]">
                                        {consultation.patient?.patient_number} • {consultation.patient?.age} years •{" "}
                                        {consultation.patient?.gender}
                                    </p>
                                    {consultation.diagnosis && (
                                        <p className="text-sm">{consultation.diagnosis}</p>
                                    )}
                                </div>
                                <div className="flex items-center gap-4">
                                    <StatusBadge status={consultation.status} />
                                    <div className="text-right">
                                        <p className="text-xs text-[var(--muted)]">
                                            {formatDateTime(consultation.created_at)}
                                        </p>
                                    </div>
                                    {(consultation.status === "recording" || consultation.status === "draft") && (
                                        <button
                                            onClick={(e) => deleteConsultation(consultation.id, e)}
                                            className="p-2 hover:opacity-70 text-[var(--muted)] hover:text-red-500 transition-colors"
                                            title="Delete abandoned consultation"
                                        >
                                            <Trash2 className="h-4 w-4" />
                                        </button>
                                    )}
                                    <span className="text-xs font-bold">→</span>
                                </div>
                            </Link>
                        ))}
                    </div>
                )}
            </div>

            {consultations.length < total && (
                <Button variant="secondary" onClick={loadMore} loading={loadingMore}>
                    Load more ({total - consultations.length} remaining)
                </Button>
            )}
        </div>
    );
}
