import type { MetadataRoute } from 'next';
import { SITE } from '@/lib/site';

export const dynamic = 'force-static';

const PAGES = ['', 'datapath', 'memory', 'profile', 'convert', 'learn', 'practice'];
const SLASH = process.env.NEXT_PUBLIC_BASE_PATH ? '/' : ''; // as the links of such a site end

/** The pages for search engines. Examples and challenges are not pages of their own: their links open Code. */
export default function sitemap(): MetadataRoute.Sitemap {
  return PAGES.map((page) => ({ url: page ? `${SITE}/${page}${SLASH}` : `${SITE}/` }));
}
