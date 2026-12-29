"use client";
import { useCallback, useEffect, useState } from "react";

async function parse(res: Response) {
  const body = await res.json().catch(() => ({}));
  if (res.status === 401) window.location.href = "/login";
  if (!res.ok) throw new Error(body.error ?? `Lỗi ${res.status}`);
  return body;
}

export const getJson = (path: string) => fetch(path, { cache: "no-store" }).then(parse);

/** Calls one whitelisted business action (POST /api/actions/:name). */
export const act = (action: string, args: Record<string, unknown>) =>
  fetch(`/api/actions/${action}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(args),
  }).then(parse);

/** Loads a GET endpoint; `reload()` refetches after an action. */
export function useData<T = Record<string, unknown>>(path: string | null) {
  const [tick, setTick] = useState(0);
  // `key` records which request the state answers; loading = the latest request has not answered yet.
  const [state, setState] = useState<{ key: string; data: T | null; error: string | null }>({ key: "", data: null, error: null });
  const key = `${path}#${tick}`;
  useEffect(() => {
    if (!path) return;
    let live = true;
    getJson(path)
      .then((d) => live && setState({ key, data: d, error: null }))
      // Keep what is on screen only when it answers the same address (a failed reload); data of
      // another address (another date, another record) must not stay under the error.
      .catch((e) => live && setState((s) => ({ key, data: s.key.startsWith(`${path}#`) ? s.data : null, error: e.message })));
    return () => { live = false; };
  }, [path, key]);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { data: state.data, error: state.error, loading: path !== null && state.key !== key, reload };
}
