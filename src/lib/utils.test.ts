import { test } from "node:test";
import assert from "node:assert/strict";
import { ensureDoctorProfile, toFilterTerm } from "./utils.ts";
import { joinTurns } from "../hooks/useAssemblyAI.ts";

/** Minimal stand-in for the Supabase client: records inserts, returns a canned existing row. */
function fakeSupabase(existing: { id: string } | null, insertError: { message: string } | null = null) {
    const inserted: Record<string, unknown>[] = [];
    const client = {
        from: () => ({
            select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: existing }) }) }),
            insert: async (row: Record<string, unknown>) => {
                inserted.push(row);
                return { error: insertError };
            },
        }),
    };
    return { client: client as never, inserted };
}

const meta = { full_name: "Dr A", registration_number: "KA-1", specialization: "ENT" };
const user = (m: Record<string, unknown> = meta) => ({ id: "u1", email: "a@x.in", user_metadata: m }) as never;

test("ensureDoctorProfile creates the profile from signup metadata, tied to the signed-in user", async () => {
    const { client, inserted } = fakeSupabase(null);
    await ensureDoctorProfile(client, user());
    assert.deepEqual(inserted, [{ user_id: "u1", email: "a@x.in", ...meta }]);
});

test("ensureDoctorProfile does nothing when a profile already exists", async () => {
    const { client, inserted } = fakeSupabase({ id: "d1" });
    await ensureDoctorProfile(client, user());
    assert.equal(inserted.length, 0);
});

test("ensureDoctorProfile skips accounts without signup metadata", async () => {
    const { client, inserted } = fakeSupabase(null);
    await ensureDoctorProfile(client, user({}));
    assert.equal(inserted.length, 0);
});

test("ensureDoctorProfile surfaces insert errors (e.g. duplicate registration number)", async () => {
    const { client } = fakeSupabase(null, { message: "duplicate key" });
    await assert.rejects(ensureDoctorProfile(client, user()), { message: "duplicate key" });
});

test("toFilterTerm strips characters that break PostgREST filters", () => {
    assert.equal(toFilterTerm("Sharma, R (old)"), "Sharma R old");
    assert.equal(toFilterTerm('100% "x"*\\'), "100 x");
    assert.equal(toFilterTerm("  P-0012 "), "P-0012");
});

test("joinTurns keeps turn order and includes the unfinished last line", () => {
    const turns = new Map([[2, "Take paracetamol."], [1, "Fever for 3 days."]]);
    assert.equal(joinTurns(turns), "Fever for 3 days.\n\nTake paracetamol.");
    assert.equal(joinTurns(turns, "for five days"), "Fever for 3 days.\n\nTake paracetamol.\n\nfor five days");
    assert.equal(joinTurns(new Map(), "only partial", "⏳ "), "⏳ only partial");
});
