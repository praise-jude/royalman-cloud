// Server-side reads from the customer API (pages rendered on the server, so search engines get the full text).
const API = process.env.PORTAL_API_URL || "http://127.0.0.1:8090";

export async function serverGet<T>(path: string, revalidate = 300): Promise<T | null> {
  try {
    const res = await fetch(`${API}${path}`, { next: { revalidate } });
    return res.ok ? ((await res.json()) as T) : null;
  } catch { return null; }
}

export async function serverText(path: string, revalidate = 300): Promise<string | null> {
  try {
    const res = await fetch(`${API}${path}`, { next: { revalidate } });
    return res.ok ? await res.text() : null;
  } catch { return null; }
}
