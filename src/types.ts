export interface Env {
  // Required Secrets (Cloudflare Dashboard -> Settings -> Variables and Secrets)
  SUPABASE_URL: string;
  SUPABASE_SERVICE_ROLE_KEY: string;
  ADMIN_PASSWORD: string;
  SESSION_SECRET: string;

  // Optional Plain-Text Variables (Protected by keep_vars: true on upgrades)
  SITE_NAME?: string;
  SITE_DOMAIN?: string;
  GSC_VERIFICATION_CODE?: string;
  CONTACT_EMAIL?: string;
}

export interface SiteSettings {
  site_name: string;
  site_domain: string;
  gsc_verification_code: string;
  rta_enabled: boolean;
  robots_extra_rules: string;
  contact_email: string;
}

export interface CategoryItem {
  id: string;
  name: string;
  slug: string;
  h1_title: string;
  meta_title: string;
  meta_description: string;
  intro_html: string;
  supporting_text: string;
  primary_keyword: string;
  is_indexable: boolean;
  updated_at: string;
}

export interface TagItem {
  id: string;
  name: string;
  slug: string;
  meta_description: string;
  is_indexable: boolean;
  updated_at: string;
}

export interface PostItem {
  id: string;
  title: string;
  slug: string;
  description: string;
  category_id: string | null;
  category_name?: string;
  category_slug?: string;
  video_url: string;
  thumbnail_url: string;
  thumbnail_alt: string;
  thumbnail_width: number;
  thumbnail_height: number;
  duration_seconds: number;
  primary_keyword: string;
  meta_title: string | null;
  meta_description: string | null;
  status: 'draft' | 'published' | 'removed';
  is_indexable: boolean;
  consent_verified: boolean;
  legal_owner_verified: boolean;
  age_verified_performers: boolean;
  views_count: number;
  published_at: string;
  updated_at: string;
}
