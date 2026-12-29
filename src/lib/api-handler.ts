import { NextResponse } from "next/server";
import type { SupabaseClient, User } from "@supabase/supabase-js";
import { createSupabaseServer } from "./supabase-server";

export type ApiContext = { supabase: SupabaseClient; user: User };

/**
 * Wraps a route handler: verifies the session (independently of the proxy) and turns thrown /
 * Supabase errors into `{ error }` JSON. What the signed-in user may read or write is decided by
 * the database (RLS needs an activated profile; every write function checks the role).
 */
export function withAuth<A extends unknown[]>(
  handler: (ctx: ApiContext, req: Request, ...rest: A) => Promise<Response | unknown>,
) {
  return async (req: Request, ...rest: A) => {
    const supabase = await createSupabaseServer();
    const { data } = await supabase.auth.getUser();
    if (!data.user) return NextResponse.json({ error: "Chưa đăng nhập" }, { status: 401 });
    try {
      const out = await handler({ supabase, user: data.user }, req, ...rest);
      return out instanceof Response ? out : NextResponse.json(out ?? { ok: true });
    } catch (e) {
      const message = e instanceof Error ? e.message : String((e as { message?: string })?.message ?? e);
      return NextResponse.json({ error: message }, { status: 400 });
    }
  };
}

/** A list query's data is null only when it errored, which `must` has already thrown. */
type Checked<T> = null extends T ? (Exclude<T, null> extends unknown[] ? Exclude<T, null> : T) : T;

/** Throws the Supabase error so withAuth reports it; returns the data otherwise. */
export function must<T>(res: { data: T; error: { message: string } | null }): Checked<T> {
  if (res.error) throw new Error(res.error.message);
  return res.data as Checked<T>;
}

/** The market's current business date, held in the DB (app_settings), not the server clock. */
export async function bizToday(supabase: SupabaseClient): Promise<string> {
  return String(must(await supabase.rpc("jst_today")));
}
