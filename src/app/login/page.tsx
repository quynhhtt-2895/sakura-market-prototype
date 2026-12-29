"use client";
import { useState, type FormEvent } from "react";
import { safeNextPath } from "@/lib/safe-next-path";

export default function LoginPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const res = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    const body = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) return setError(body.error ?? "Đăng nhập thất bại");
    window.location.href = safeNextPath(new URLSearchParams(window.location.search).get("next"));
  };

  return (
    <div className="login">
      <div className="card">
        <h1>桜水産市場</h1>
        <p className="muted">Hệ thống hỗ trợ vận hành chợ bán buôn thủy sản · Prototype LAB-2</p>
        <form className="form mt" onSubmit={submit}>
          <label>
            Email
            <input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />
          </label>
          <label>
            Mật khẩu
            <input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
          </label>
          {error && <div className="notice notice-err">{error}</div>}
          <button className="btn btn-lg" disabled={busy}>{busy ? "Đang đăng nhập…" : "Đăng nhập"}</button>
        </form>
        <p className="muted small mt">Dữ liệu trong hệ thống là dữ liệu giả lập phục vụ đào tạo. Tài khoản demo xem README.</p>
      </div>
    </div>
  );
}
