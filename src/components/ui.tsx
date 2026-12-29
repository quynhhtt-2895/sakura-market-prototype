"use client";
import { useState, type ReactNode } from "react";
import { act } from "@/lib/client-api";

export function Badge({ children, tone = "gray" }: { children: ReactNode; tone?: "gray" | "green" | "red" | "amber" | "blue" }) {
  return <span className={`badge badge-${tone}`}>{children}</span>;
}

export function Notice({ msg }: { msg: { ok: boolean; text: string } | null }) {
  if (!msg) return null;
  return <div className={`notice ${msg.ok ? "notice-ok" : "notice-err"}`} role="status">{msg.text}</div>;
}

export function PageHead({ title, sub, children }: { title: string; sub?: string; children?: ReactNode }) {
  return (
    <div className="pagehead">
      <div>
        <h1>{title}</h1>
        {sub && <p className="muted">{sub}</p>}
      </div>
      <div className="row">{children}</div>
    </div>
  );
}

export function Loading({ error, loading }: { error: string | null; loading: boolean }) {
  if (error) return <div className="notice notice-err">{error}</div>;
  return loading ? <p className="muted">Đang tải…</p> : null;
}

/** Detail screens keep the last loaded data when a reload fails: say so instead of showing it as current. */
export function StaleNote({ error }: { error: string | null }) {
  return error ? <div className="notice notice-err">Không tải lại được dữ liệu, màn hình có thể chưa cập nhật: {error}</div> : null;
}

/** Runs a business action, shows the DB's own rule message on rejection, then calls onDone. */
export function useAction(onDone?: () => void) {
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (action: string, args: Record<string, unknown>, okText: string) => {
    setBusy(true);
    try {
      await act(action, args);
      setMsg({ ok: true, text: okText });
      onDone?.();
      return true;
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { msg, setMsg, busy, run };
}

export function credTone(status: string | null, reason: string | null): "green" | "red" | "amber" {
  if (reason) return "red";
  return status === "ACTIVE" ? "green" : "amber";
}
