"use client";
import { createContext, useContext, type ReactNode } from "react";
import { ACTIONS, can } from "@/lib/business-actions";
import { ROLE } from "@/lib/labels";

export type Me = { user: { id: string; email: string }; profile: { role: string; full_name: string } | null; today: string };

// `me` is null until /api/me has answered; `reload` refetches it (the business date can change).
const MeContext = createContext<{ me: Me | null; reload: () => void }>({ me: null, reload: () => {} });
export const MeProvider = MeContext.Provider;
export const useMe = () => useContext(MeContext);

/** `allowed(action)`: may the signed-in role run it? False while the profile is still loading. */
export function useCan() {
  const role = useMe().me?.profile?.role;
  return (action: string) => can(role, action);
}

const rolesOf = (action: string) => (ACTIONS[action]?.roles ?? []).map((r) => ROLE[r] ?? r).join(" / ");

/**
 * One line telling a role without the right why the controls are missing. Nothing for allowed roles.
 * `what` names the operation ("khóa / mở khóa ngày"); the default is "thao tác này".
 */
export function RoleNote({ action, what = "thao tác này" }: { action: string; what?: string }) {
  const { me } = useMe();
  if (!me || can(me.profile?.role, action)) return null;
  return <div className="hint rolenote">Chỉ xem – {what} dành cho vai trò: {rolesOf(action)}.</div>;
}

/** Shows its children only to roles allowed to run `action`; other roles get the note (unless quiet). */
export function RoleGate({ action, what, children, quiet = false }: { action: string; what?: string; children: ReactNode; quiet?: boolean }) {
  const { me } = useMe();
  if (!me) return null;
  if (can(me.profile?.role, action)) return <>{children}</>;
  return quiet ? null : <RoleNote action={action} what={what} />;
}
