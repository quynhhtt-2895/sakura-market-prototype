"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, type ReactNode } from "react";
import { MeProvider, type Me } from "@/components/me-context";
import { useData } from "@/lib/client-api";
import { ROLE } from "@/lib/labels";

const NAV: { group: string; items: [string, string][] }[] = [
  { group: "Tổng quan", items: [["/", "Dashboard"]] },
  { group: "Người tham gia", items: [["/participants", "Người tham gia & tư cách"]] },
  { group: "Lô hàng", items: [["/lots", "Lô hàng & thẩm định"]] },
  {
    group: "Giao dịch",
    items: [
      ["/trades/new", "Nhập giao dịch 相対"],
      ["/seri", "Ghi kết quả せり"],
      ["/trades", "Danh sách giao dịch"],
      ["/adjustments", "Điều chỉnh & phê duyệt"],
    ],
  },
  { group: "Giao hàng", items: [["/deliveries", "Theo dõi giao hàng"]] },
  {
    group: "Đối soát",
    items: [
      ["/settlement", "Đối soát & khóa ngày"],
      ["/rules", "Biểu phí 奨励金"],
      ["/incentives", "Tính 完納奨励金"],
    ],
  },
  { group: "Quản trị", items: [["/audit", "Nhật ký kiểm toán"], ["/admin/users", "Tài khoản & vai trò"]] },
];

export function AppShell({ children }: { children: ReactNode }) {
  const path = usePathname();
  const { data, error, reload } = useData<Me>(path === "/login" ? null : "/api/me");
  // On narrow screens the menu is collapsed. It is open only for the page it was opened on,
  // so following a link closes it without an effect.
  const [menuPath, setMenuPath] = useState<string | null>(null);
  if (path === "/login") return <>{children}</>;

  const logout = async () => {
    await fetch("/api/auth/logout", { method: "POST" });
    window.location.href = "/login";
  };

  // No profile to show: the account was deactivated (403) or the first request failed.
  if (error && !data) {
    return (
      <div className="login">
        <div className="card">
          <h1>桜水産市場</h1>
          <div className="notice notice-err mt">{error}</div>
          <div className="row">
            <button className="btn" onClick={reload}>Thử lại</button>
            <button className="btn btn-ghost" onClick={logout}>Đăng xuất</button>
          </div>
        </div>
      </div>
    );
  }

  const menuOpen = menuPath === path;
  const active = (href: string) => (href === "/" ? path === "/" : path === href || path.startsWith(href + "/"));

  return (
    <MeProvider value={{ me: data, reload }}>
      <div className={menuOpen ? "shell menu-open" : "shell"}>
        <aside className="sidebar" id="sidenav">
          <div className="brand">
            <strong>桜水産市場</strong>
            <span>Hệ thống vận hành chợ</span>
          </div>
          <nav>
            {NAV.map((g) => (
              <div key={g.group} className="navgroup">
                <div className="navlabel">{g.group}</div>
                {g.items.map(([href, label]) => (
                  <Link key={href} href={href} onClick={() => setMenuPath(null)}
                    className={active(href) && !(href === "/trades" && path === "/trades/new") ? "on" : ""}>
                    {label}
                  </Link>
                ))}
              </div>
            ))}
          </nav>
        </aside>
        <div className="main">
          <header className="topbar">
            <button className="btn btn-ghost menubtn" aria-expanded={menuOpen} aria-controls="sidenav"
              onClick={() => setMenuPath(menuOpen ? null : path)}>
              {menuOpen ? "✕ Đóng menu" : "☰ Menu"}
            </button>
            <strong className="topbrand">桜水産市場</strong>
            <span className="muted">Ngày nghiệp vụ (JST): <b>{data?.today ?? "…"}</b></span>
            <span className="spacer" />
            {data?.profile && (
              <span className="who">
                {data.profile.full_name} · <b>{ROLE[data.profile.role] ?? data.profile.role}</b>
              </span>
            )}
            <button className="btn btn-ghost" onClick={logout}>Đăng xuất</button>
          </header>
          <main className="content">{children}</main>
        </div>
      </div>
    </MeProvider>
  );
}
