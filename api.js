const BASE = import.meta.env.VITE_API_URL || "http://localhost:8000/api";
export const auth = { get token() { return localStorage.getItem("ys_token"); }, set(t) { t ? localStorage.setItem("ys_token", t) : localStorage.removeItem("ys_token"); } };
export async function api(path, { method = "GET", body } = {}) {
  const res = await fetch(BASE + path, { method, headers: { "Content-Type": "application/json", ...(auth.token ? { Authorization: `Bearer ${auth.token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401) auth.set(null);
    const d = data.detail; throw new Error(typeof d === "string" ? d : Array.isArray(d) ? d.map(x => x.msg).join(", ") : "Something went wrong");
  }
  return data;
}
