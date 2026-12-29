import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api-handler";
import { ACTIONS } from "@/lib/business-actions";

// Every write in the app. Each action is one Postgres business function that checks the caller's
// role and the business rules (BR-*) atomically. Only the parameters listed in the catalogue pass.
export const POST = withAuth(async ({ supabase }, req, ctx: RouteContext<"/api/actions/[action]">) => {
  const { action } = await ctx.params;
  const allowed = ACTIONS[action]?.params;
  if (!allowed) return NextResponse.json({ error: `Thao tác không hợp lệ: ${action}` }, { status: 404 });

  const raw: unknown = await req.json().catch(() => null);
  const body = (raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
  const args = Object.fromEntries(
    allowed.map((k) => [k, body[k] === "" || body[k] === undefined ? null : body[k]]),
  );
  const { data, error } = await supabase.rpc(action, args);
  if (error) {
    // BR-CLOSE-01 (locked day): the rejecting transaction rolled back, so the attempt is recorded by
    // a second call. The database accepts only this kind of message and files it under the target.
    if (error.message.startsWith("BR-CLOSE-01:")) {
      await supabase.rpc("log_blocked_attempt", {
        p_action: action, p_target: String(args.p_trade ?? args.p_lot ?? ""), p_detail: error.message,
      });
    }
    throw new Error(error.message);
  }
  return { ok: true, result: data };
});
