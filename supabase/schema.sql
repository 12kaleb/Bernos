-- Bernos Storefront — Supabase PostgreSQL Schema & Row-Level Security (RLS)
-- Run this SQL once in your Supabase Dashboard -> SQL Editor.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Helper Functions (Server-controlled app_metadata claims only — never user_metadata)
-- ---------------------------------------------------------------------------

create or replace function public.is_bernos_root_admin()
returns boolean
language sql
stable
as $$
  select
    coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') = 'ROOT_ADMIN'
    or coalesce((auth.jwt() -> 'app_metadata' ->> 'rootAdmin')::boolean, false) = true;
$$;

create or replace function public.is_bernos_admin()
returns boolean
language sql
stable
as $$
  select
    public.is_bernos_root_admin()
    or coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') = 'ADMIN';
$$;

create or replace function public.is_bernos_verified_user()
returns boolean
language sql
stable
as $$
  select
    auth.uid() is not null
    and (
      coalesce((auth.jwt() -> 'user_metadata' ->> 'email_verified')::boolean, false) = true
      or coalesce(auth.jwt() ->> 'email', '') <> ''
      or coalesce(auth.jwt() ->> 'phone', '') <> ''
    );
$$;

-- ---------------------------------------------------------------------------
-- Core Storefront Tables
-- ---------------------------------------------------------------------------

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null default '',
  display_name text not null default 'Bernos Member',
  photo_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.clothes (
  id text primary key,
  sku text not null,
  name text not null,
  price text not null,
  specs text not null default '',
  image text not null,
  gallery_images jsonb not null default '[]'::jsonb,
  alt text not null default '',
  category text not null check (category in ('OUTERWEAR', 'TOPS', 'BOTTOMS')),
  sizes jsonb not null default '["S","M","L","XL"]'::jsonb,
  description text not null default '',
  fabric text not null default '',
  fit text not null default '',
  fit_profile text not null default 'BOXY',
  model_note text not null default '',
  craft_details jsonb not null default '[]'::jsonb,
  colorway text not null default '',
  care text not null default '',
  silhouette text not null default 'tee',
  stock integer not null default 0 check (stock >= 0),
  size_stock jsonb,
  is_exclusive boolean not null default false,
  visual_tone jsonb not null default '{"base":"#101010","shade":"#1F1F1F","accent":"#C1FF00"}'::jsonb,
  status text not null default 'PUBLISHED' check (status in ('PUBLISHED', 'DRAFT', 'ARCHIVED')),
  created_by text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.styled_fits (
  id text primary key,
  code text not null,
  name text not null,
  subtitle text not null default '',
  occasion text not null default '',
  stylist_note text not null default '',
  image text,
  slots jsonb not null default '{}'::jsonb,
  recommended_sizes jsonb not null default '{}'::jsonb,
  status text not null default 'PUBLISHED' check (status in ('PUBLISHED', 'DRAFT', 'ARCHIVED')),
  created_by text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.product_stats (
  product_id text primary key,
  likes_count integer not null default 0 check (likes_count >= 0),
  sales_count integer not null default 0 check (sales_count >= 0),
  revenue_total numeric(12, 2) not null default 0,
  stock_override integer check (stock_override >= 0),
  size_stock jsonb,
  last_order_id text,
  updated_at timestamptz not null default now()
);

create table if not exists public.product_likes (
  id text primary key,
  product_id text not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (product_id, user_id)
);

create table if not exists public.product_reviews (
  id text primary key,
  product_id text not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  user_name text not null,
  rating integer not null check (rating between 1 and 5),
  comment text not null check (char_length(comment) between 1 and 1200),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (product_id, user_id)
);

create table if not exists public.saved_fits (
  id text primary key,
  owner_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  gender text not null check (gender in ('MEN', 'WOMEN')),
  signature text not null default '',
  selections jsonb not null default '{}'::jsonb,
  saved_at bigint not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Server-Governed Operational & RBAC Tables (Mutations via Express service_role only)
-- ---------------------------------------------------------------------------

create table if not exists public.team_members (
  id text primary key,
  email text not null unique,
  name text not null default '',
  role text not null check (role in ('ADMIN', 'TEAM')),
  status text not null check (status in ('ACTIVE', 'PAUSED')),
  branch_id text not null default 'addis-bole',
  branch_name text not null default 'ADDIS BOLE',
  added_by text not null default '',
  added_by_email text not null default '',
  created_at_ms bigint not null,
  updated_at_ms bigint not null
);

create table if not exists public.orders (
  id text primary key,
  order_number text not null unique,
  buyer_uid text not null,
  email text not null,
  branch_id text not null default 'addis-bole',
  status text not null,
  payment_method text not null,
  payment_status text not null,
  total_cents integer not null check (total_cents >= 0),
  created_at_ms bigint not null,
  updated_at_ms bigint not null,
  payload jsonb not null
);

create table if not exists public.exclusive_waitlist (
  id text primary key,
  user_id text not null unique,
  email text not null,
  status text not null check (status in ('WAITING', 'INVITED')),
  created_at_ms bigint not null,
  updated_at_ms bigint not null,
  payload jsonb not null
);

create table if not exists public.app_state (
  id text primary key,
  state jsonb not null,
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Atomic Likes Counter Trigger
-- ---------------------------------------------------------------------------

create or replace function public.handle_product_like_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if (tg_op = 'INSERT') then
    insert into public.product_stats (product_id, likes_count, updated_at)
    values (new.product_id, 1, now())
    on conflict (product_id) do update
      set likes_count = public.product_stats.likes_count + 1,
          updated_at = now();
    return new;
  elsif (tg_op = 'DELETE') then
    update public.product_stats
      set likes_count = greatest(0, likes_count - 1),
          updated_at = now()
      where product_id = old.product_id;
    return old;
  end if;
  return null;
end;
$$;

drop trigger if exists trg_product_likes_count on public.product_likes;
create trigger trg_product_likes_count
  after insert or delete on public.product_likes
  for each row execute function public.handle_product_like_change();

-- ---------------------------------------------------------------------------
-- Row-Level Security (Default-Deny on all tables)
-- ---------------------------------------------------------------------------

alter table public.profiles enable row level security;
alter table public.clothes enable row level security;
alter table public.styled_fits enable row level security;
alter table public.product_stats enable row level security;
alter table public.product_likes enable row level security;
alter table public.product_reviews enable row level security;
alter table public.saved_fits enable row level security;
alter table public.team_members enable row level security;
alter table public.orders enable row level security;
alter table public.exclusive_waitlist enable row level security;
alter table public.app_state enable row level security;

-- Profiles: owner only
create policy "profiles_select_own" on public.profiles
  for select using (auth.uid() = id);
create policy "profiles_insert_own" on public.profiles
  for insert with check (auth.uid() = id);
create policy "profiles_update_own" on public.profiles
  for update using (auth.uid() = id) with check (auth.uid() = id);
create policy "profiles_delete_own" on public.profiles
  for delete using (auth.uid() = id);

-- Clothes: public read published, Admin write via server-set app_metadata
create policy "clothes_public_read_published" on public.clothes
  for select using (status = 'PUBLISHED' or public.is_bernos_admin());
create policy "clothes_admin_insert" on public.clothes
  for insert with check (public.is_bernos_admin());
create policy "clothes_admin_update" on public.clothes
  for update using (public.is_bernos_admin()) with check (public.is_bernos_admin());
create policy "clothes_admin_delete" on public.clothes
  for delete using (public.is_bernos_admin());

-- Styled Fits: public read published, Admin write via server-set app_metadata
create policy "styled_fits_public_read_published" on public.styled_fits
  for select using (status = 'PUBLISHED' or public.is_bernos_admin());
create policy "styled_fits_admin_insert" on public.styled_fits
  for insert with check (public.is_bernos_admin());
create policy "styled_fits_admin_update" on public.styled_fits
  for update using (public.is_bernos_admin()) with check (public.is_bernos_admin());
create policy "styled_fits_admin_delete" on public.styled_fits
  for delete using (public.is_bernos_admin());

-- Product Stats: public read; writes restricted to service_role and trigger
create policy "product_stats_public_read" on public.product_stats
  for select using (true);

-- Product Likes: owner only
create policy "product_likes_select_own" on public.product_likes
  for select using (auth.uid() = user_id);
create policy "product_likes_insert_own" on public.product_likes
  for insert with check (auth.uid() = user_id);
create policy "product_likes_delete_own" on public.product_likes
  for delete using (auth.uid() = user_id);

-- Product Reviews: public read; authenticated verified owner write
create policy "product_reviews_public_read" on public.product_reviews
  for select using (true);
create policy "product_reviews_insert_own" on public.product_reviews
  for insert with check (auth.uid() = user_id and public.is_bernos_verified_user());
create policy "product_reviews_update_own" on public.product_reviews
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "product_reviews_delete_own" on public.product_reviews
  for delete using (auth.uid() = user_id);

-- Saved Fits: owner only
create policy "saved_fits_select_own" on public.saved_fits
  for select using (auth.uid() = owner_id);
create policy "saved_fits_insert_own" on public.saved_fits
  for insert with check (auth.uid() = owner_id);
create policy "saved_fits_update_own" on public.saved_fits
  for update using (auth.uid() = owner_id) with check (auth.uid() = owner_id);
create policy "saved_fits_delete_own" on public.saved_fits
  for delete using (auth.uid() = owner_id);

-- Team Members: read own record or admin; all mutations server-only (service_role)
create policy "team_members_select_own_or_admin" on public.team_members
  for select using (
    lower(coalesce(auth.jwt() ->> 'email', '')) = lower(email)
    or public.is_bernos_admin()
  );

-- Orders: owner read or admin read; all mutations server-only (service_role)
create policy "orders_select_own_or_admin" on public.orders
  for select using (
    buyer_uid = auth.uid()::text
    or public.is_bernos_admin()
  );

-- Waitlist: owner read or admin read; all mutations server-only (service_role)
create policy "waitlist_select_own_or_admin" on public.exclusive_waitlist
  for select using (
    user_id = auth.uid()::text
    or public.is_bernos_admin()
  );

-- app_state has RLS enabled with zero client policies (server service_role only).

-- ---------------------------------------------------------------------------
-- Realtime Subscriptions (Storefront Catalog & User Interactions)
-- ---------------------------------------------------------------------------

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.clothes;
    alter publication supabase_realtime add table public.styled_fits;
    alter publication supabase_realtime add table public.product_stats;
    alter publication supabase_realtime add table public.product_likes;
    alter publication supabase_realtime add table public.product_reviews;
    alter publication supabase_realtime add table public.saved_fits;
  end if;
exception when duplicate_object then
  null;
end $$;
