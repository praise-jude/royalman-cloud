// Tutorials: the team's step-by-step guides to each service (src/content/tutorials.js), published on the blog under
// "Tutorials". They are kept in the code, so the text is reviewed like code; at start-up each one is written to
// seo_articles (written_by 'team', category 'tutorial'). The SEO engine never rewrites them: an old price is flagged.
import { TUTORIALS } from "../content/tutorials.js";

// changedSlugs (optional array) collects the tutorials that were added or changed, so they can be sent to IndexNow.
export async function syncTutorials(db, list = TUTORIALS, changedSlugs = null) {
  let changed = 0;
  for (const [i, t] of list.entries()) {
    const { rowCount } = await db.query(`
      INSERT INTO seo_articles (slug, keyword, title, description, body, faq, page, status, written_by, category, service, position, note, published_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,'published','team','tutorial',$8,$9,NULL,now())
      ON CONFLICT (slug) DO UPDATE SET keyword = EXCLUDED.keyword, title = EXCLUDED.title, description = EXCLUDED.description, body = EXCLUDED.body,
        faq = EXCLUDED.faq, page = EXCLUDED.page, status = 'published', written_by = 'team', category = 'tutorial', service = EXCLUDED.service,
        position = EXCLUDED.position, note = NULL, updated_at = now()
      WHERE seo_articles.client_id IS NULL AND (seo_articles.body IS DISTINCT FROM EXCLUDED.body OR seo_articles.title IS DISTINCT FROM EXCLUDED.title
        OR seo_articles.description IS DISTINCT FROM EXCLUDED.description OR seo_articles.faq IS DISTINCT FROM EXCLUDED.faq OR seo_articles.category <> 'tutorial'
        OR seo_articles.service IS DISTINCT FROM EXCLUDED.service OR seo_articles.position <> EXCLUDED.position OR seo_articles.page IS DISTINCT FROM EXCLUDED.page)`,
      [t.slug, t.keyword ?? null, t.title, t.description, t.body.trim(), JSON.stringify(t.faq ?? []), t.page ?? null, t.service, i + 1]);
    changed += rowCount;
    if (rowCount) changedSlugs?.push(t.slug);
  }
  return changed;
}
