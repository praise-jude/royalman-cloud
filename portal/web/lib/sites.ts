"use client";
// Site Builder helpers shared by the public page, the site list and the editor.
export type Service = { name: string; price: string; description: string; image?: string | null; soldOut?: boolean };
export type Page = { title: string; body: string; image: string | null };
export type Content = {
  name: string; tagline: string; about: string; color?: string; logo: string | null; hero: string | null; gallery: string[];
  services: Service[]; hours: string; address: string; phone: string; whatsapp: string; email: string;
  instagram: string; facebook: string; tiktok: string; contactForm: boolean; pages: Page[]; googleVerification?: string;
};
export type Site = { id: string; slug: string; url: string; template: string; content: Content; status: "draft" | "published" | "suspended"; plan: "free" | "pro"; proUntil: string | null; pageSlugs: string[];
  domain: { host: string; status: "pending" | "active" | "failed"; error: string | null; checkedAt: string | null; target: string } | null; domainsAvailable: boolean; suspendedReason: string | null; publishedAt: string | null; updatedAt: string; unpublishedChanges: boolean; unread: number };
export type Template = { id: string; name: string; for: string; color: string; listTitle: string };

export const imgUrl = (id: string) => `/api/public/site-images/${id}`;
export const slugify = (s: string) => s.toLowerCase().replace(/['’`]/g, "").normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").replace(/-{2,}/g, "-").slice(0, 30).replace(/-+$/, "");

// Photos are shrunk in the browser before upload: big phone photos (5–10 MB) become ~200–400 KB.
export async function shrinkImage(file: File, maxSide: number, keepPng = false): Promise<string> {
  if (!/^image\/(jpeg|png|webp|heic|heif)$/i.test(file.type) && !/\.(jpe?g|png|webp)$/i.test(file.name)) throw new Error("please choose a photo (JPG, PNG or WebP)");
  // Read as a data: URL (the site's security policy allows data: images but not blob: ones).
  const url = await new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = () => rej(new Error("this photo couldn't be read")); r.readAsDataURL(file); });
  const img = await new Promise<HTMLImageElement>((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error("this photo couldn't be opened — try a JPG")); i.src = url; });
  const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
  const g = canvas.getContext("2d")!;
  const png = keepPng && file.type === "image/png";
  if (!png) { g.fillStyle = "#fff"; g.fillRect(0, 0, canvas.width, canvas.height); }
  g.drawImage(img, 0, 0, canvas.width, canvas.height);
  if (png) { const d = canvas.toDataURL("image/png"); if (d.length < 900_000) return d; }
  for (const q of [0.84, 0.74, 0.62, 0.5]) { const d = canvas.toDataURL("image/jpeg", q); if (d.length < 900_000) return d; }
  throw new Error("this photo is too large");
}
