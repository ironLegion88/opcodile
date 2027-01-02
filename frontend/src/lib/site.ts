/** Where the site is in public. SITE_URL is for a copy of it somewhere else; without that, a copy names this one as the original. */
export const SITE = (process.env.SITE_URL ?? 'https://opcodile.ironlegion88.workers.dev').replace(/\/$/, '');
