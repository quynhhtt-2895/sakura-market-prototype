// Where to go after signing in. `next` comes from the URL, so anyone can craft it: only a path on
// this site is accepted. "//host", "/\host" and control characters all make a browser leave the site.
const SITE = "http://site.invalid";

export function safeNextPath(next: string | null | undefined): string {
  if (!next || !next.startsWith("/") || next.startsWith("//")) return "/";
  if (next.includes("\\") || /[\u0000-\u001f\u007f]/.test(next)) return "/";
  let url: URL;
  try {
    url = new URL(next, SITE);
  } catch {
    return "/";
  }
  // "/.//host" and "/x/..//host" pass the checks above and only become "//host" once normalised.
  if (url.origin !== SITE || url.pathname.startsWith("//")) return "/";
  // The API answers with JSON or a download, and /login would only bounce back.
  if (url.pathname === "/login" || url.pathname.startsWith("/api/")) return "/";
  return url.pathname + url.search + url.hash;
}
