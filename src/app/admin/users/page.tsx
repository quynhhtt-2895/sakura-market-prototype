"use client";
import { useState } from "react";
import { RoleNote, useCan } from "@/components/me-context";
import { Badge, Loading, Notice, PageHead, useAction } from "@/components/ui";
import { useData } from "@/lib/client-api";
import { ROLE, dt } from "@/lib/labels";

type User = { id: string; email: string; full_name: string; role: string; active: boolean; created_at: string };

// SCR-30: role assignment (FR-AUTH-02). Only ROLE-SYS-ADMIN may change; nobody may change their own role.
export default function UsersPage() {
  const { data, error, loading, reload } = useData<{ rows: User[] }>("/api/users");
  const { msg, busy, run } = useAction(reload);
  const mayEdit = useCan()("set_user_role");
  const [edit, setEdit] = useState<Record<string, { role: string; active: boolean }>>({});

  return (
    <>
      <PageHead title="Tài khoản & vai trò" sub="Tài khoản mới mặc định bị khóa và chỉ có vai trò Giao dịch, cho tới khi quản trị hệ thống kích hoạt." />
      <RoleNote action="set_user_role" what="đổi vai trò và khóa / mở tài khoản" />
      <Notice msg={msg} />
      <Loading error={error} loading={loading && !data} />
      {data && (
        <div className="card tablewrap">
          <table>
            <thead><tr><th>Email</th><th>Họ tên</th><th>Vai trò</th><th>Trạng thái</th><th>Tạo lúc</th><th></th></tr></thead>
            <tbody>
              {data.rows.map((u) => {
                const e = edit[u.id] ?? { role: u.role, active: u.active };
                const dirty = e.role !== u.role || e.active !== u.active;
                return (
                  <tr key={u.id}>
                    <td>{u.email}</td>
                    <td>{u.full_name}</td>
                    <td>
                      {mayEdit ? (
                        <select value={e.role} onChange={(ev) => setEdit({ ...edit, [u.id]: { ...e, role: ev.target.value } })} aria-label={`Vai trò của ${u.email}`}>
                          {Object.entries(ROLE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                        </select>
                      ) : (ROLE[u.role] ?? u.role)}
                    </td>
                    <td>
                      <label className="row">
                        {mayEdit && <input type="checkbox" checked={e.active} aria-label={`${u.email} hoạt động`} onChange={(ev) => setEdit({ ...edit, [u.id]: { ...e, active: ev.target.checked } })} />}
                        <Badge tone={u.active ? "green" : "gray"}>{u.active ? "Hoạt động" : "Đã khóa"}</Badge>
                      </label>
                    </td>
                    <td>{dt(u.created_at)}</td>
                    <td>
                      {mayEdit && (
                        <button className="btn btn-sm" disabled={busy || !dirty} onClick={() => run("set_user_role", { p_user: u.id, p_role: e.role, p_active: e.active }, `Đã cập nhật ${u.email}`)}>Lưu</button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
