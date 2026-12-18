-- Bernos Storefront — Hardened PostgreSQL Migration, RLS, Constraints & Atomic RPCs
-- Idempotent migration (safe for fresh databases and upgrades).

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Helper Functions (Server-controlled claims & auth.users checks ONLY)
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

create or replace function public.bernos_caller_branch_id()
returns text
language sql
stable
as $$
  select coalesce(
    nullif(trim(auth.jwt() -> 'app_metadata' ->> 'branchId'), ''),
    'addis-bole'
  );
$$;

-- Verified user gate checks authoritative auth.users confirmation timestamps,
-- never client-editable user_metadata or unverified JWT string fields.
create or replace function public.is_bernos_verified_user()
returns boolean
language sql
stable
security definer
set search_path = public, auth
as $$
  select exists (
    select 1
    from auth.users u
    where u.id = auth.uid()
      and (
        u.email_confirmed_at is not null
        or u.phone_confirmed_at is not null
      )
  );
$$;

revoke all on function public.is_bernos_verified_user() from public;
grant execute on function public.is_bernos_verified_user() to anon, authenticated, service_role;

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

create index if not exists idx_profiles_lower_email
  on public.profiles (lower(email));

-- Backfill existing auth users into profiles cleanly so email lookups never need listUsers()
insert into public.profiles (id, email, display_name)
select
  u.id,
  lower(coalesce(u.email, '')),
  coalesce(
    nullif(btrim(u.raw_user_meta_data ->> 'full_name'), ''),
    nullif(btrim(u.raw_user_meta_data ->> 'name'), ''),
    nullif(split_part(coalesce(u.email, ''), '@', 1), ''),
    'Bernos Member'
  )
from auth.users u
on conflict (id) do update
  set email = case
    when excluded.email <> '' then excluded.email
    else public.profiles.email
  end;

create or replace function public.handle_auth_user_profile_sync()
returns trigger
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_email text;
  v_name text;
begin
  v_email := lower(coalesce(new.email, ''));
  v_name := left(
    coalesce(
      nullif(btrim(new.raw_user_meta_data ->> 'full_name'), ''),
      nullif(btrim(new.raw_user_meta_data ->> 'name'), ''),
      nullif(btrim(new.raw_user_meta_data ->> 'display_name'), ''),
      nullif(split_part(v_email, '@', 1), ''),
      'Bernos Member'
    ),
    80
  );

  insert into public.profiles (id, email, display_name, updated_at)
  values (new.id, v_email, v_name, now())
  on conflict (id) do update
    set email = excluded.email,
        display_name = coalesce(nullif(btrim(public.profiles.display_name), ''), excluded.display_name),
        updated_at = now();
  return new;
end;
$$;

do $$
begin
  drop trigger if exists on_auth_user_profile_sync on auth.users;
  create trigger on_auth_user_profile_sync
    after insert or update of email, raw_user_meta_data on auth.users
    for each row execute function public.handle_auth_user_profile_sync();
exception when insufficient_privilege then
  null;
end $$;

create table if not exists public.clothes (
  id text primary key check (char_length(id) between 1 and 128),
  sku text not null check (char_length(sku) between 1 and 16),
  name text not null check (char_length(btrim(name)) between 2 and 80),
  price_cents integer not null check (price_cents > 0 and price_cents <= 9999900),
  specs text not null default '' check (char_length(specs) <= 120),
  image text not null check (char_length(image) between 5 and 500000),
  gallery_images jsonb not null default '[]'::jsonb
    check (jsonb_typeof(gallery_images) = 'array' and jsonb_array_length(gallery_images) <= 3),
  alt text not null default '' check (char_length(alt) <= 200),
  category text not null check (category in ('OUTERWEAR', 'TOPS', 'BOTTOMS')),
  sizes jsonb not null default '["S","M","L","XL"]'::jsonb
    check (jsonb_typeof(sizes) = 'array' and jsonb_array_length(sizes) between 1 and 8),
  description text not null default '' check (char_length(description) <= 500),
  fabric text not null default '' check (char_length(fabric) <= 120),
  fit text not null default '' check (char_length(fit) <= 120),
  fit_profile text not null default 'BOXY',
  model_note text not null default '' check (char_length(model_note) <= 200),
  craft_details jsonb not null default '[]'::jsonb
    check (jsonb_typeof(craft_details) = 'array' and jsonb_array_length(craft_details) <= 6),
  colorway text not null default '' check (char_length(colorway) <= 60),
  care text not null default '' check (char_length(care) <= 120),
  silhouette text not null default 'tee',
  stock integer not null default 0 check (stock >= 0 and stock <= 100000),
  size_stock jsonb,
  is_exclusive boolean not null default false,
  visual_tone jsonb not null default '{"base":"#101010","shade":"#1F1F1F","accent":"#C1FF00"}'::jsonb,
  status text not null default 'PUBLISHED' check (status in ('PUBLISHED', 'DRAFT', 'ARCHIVED')),
  created_by text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Upgrade legacy clothes.price text -> clothes.price_cents integer if migrating an older table
do $$
begin
  if exists (
    select 1
    from information_schema.columns
    where table_schema = 'public' and table_name = 'clothes' and column_name = 'price'
  ) then
    if not exists (
      select 1
      from information_schema.columns
      where table_schema = 'public' and table_name = 'clothes' and column_name = 'price_cents'
    ) then
      alter table public.clothes add column price_cents integer;
      update public.clothes
        set price_cents = greatest(
          100,
          coalesce(nullif(regexp_replace(price, '[^0-9]', '', 'g'), ''), '95')::integer * 100
        )
        where price_cents is null;
      alter table public.clothes alter column price_cents set not null;
    end if;
    alter table public.clothes drop column if exists price;
  end if;
end $$;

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

-- Seed starter catalog SKUs cleanly so FK references on product_likes, product_stats, and product_stock always succeed
insert into public.clothes (
  id, sku, name, price_cents, specs, image, gallery_images, alt, category, sizes,
  description, fabric, fit, fit_profile, model_note, craft_details, colorway, care,
  silhouette, stock, is_exclusive, visual_tone, status, created_by
) values
  (
    'signature-hoodie', '001', 'SIGNATURE HOODIE', 9500, 'Washed black / 480 GSM',
    '/images/product-hoodie.png', '[]'::jsonb,
    'Bernos Signature Hoodie in washed black 480 GSM heavyweight fleece', 'OUTERWEAR',
    '["S","M","L","XL"]'::jsonb,
    'Cut from 480 GSM brushed loopback cotton fleece and enzyme-washed for a lived-in charcoal patina. Finished with a double-layered hood, dropped shoulders, and tonal chest embroidery.',
    '100% Combed Cotton Fleece (480 GSM)', 'Boxy, slightly cropped with dropped shoulders', 'BOXY',
    'Model is 6''1" wearing size L for an effortless boxy drape.',
    '["Double-layered structured hood with zero drawcord clutter","Enzyme garment-washed for faded charcoal seams","High-density 2x2 ribbed cuffs and waist hem"]'::jsonb,
    'Washed Black', 'Machine wash cold inside out, hang dry', 'pullover-hoodie', 24, false,
    '{"base":"#252628","shade":"#17181A","accent":"#3B3D42"}'::jsonb, 'PUBLISHED', 'system-seed'
  ),
  (
    'everyday-tee', '002', 'EVERYDAY TEE', 4500, 'Bone / 260 GSM',
    '/images/product-tee.png', '[]'::jsonb,
    'Bernos Everyday Tee in bone 260 GSM heavyweight cotton with chest emblem', 'TOPS',
    '["S","M","L","XL"]'::jsonb,
    'An everyday uniform anchor built from dry-hand 260 GSM jersey that holds its architectural drape. Detailed with a high-density ribbed collar and screenprinted Bernos chest mark.',
    '100% Heavyweight Dry-Hand Cotton (260 GSM)', 'Relaxed boxy silhouette', 'BOXY',
    'True to size for a relaxed street cut; size down for closer fit.',
    '["1-inch thick mock-ribbed collar resists stretching","Open-end carded yarn for crisp, structured drape","Twin-needle coverstitch hems for daily durability"]'::jsonb,
    'Bone', 'Machine wash cold, do not tumble dry', 'tee', 36, false,
    '{"base":"#ECEAE2","shade":"#D4D0C4","accent":"#101010"}'::jsonb, 'PUBLISHED', 'system-seed'
  ),
  (
    'utility-cargo', '003', 'UTILITY CARGO', 11000, 'Olive / Relaxed fit',
    '/images/product-cargo.png', '[]'::jsonb,
    'Bernos Utility Cargo trousers in olive relaxed fit', 'BOTTOMS',
    '["28","30","32","34"]'::jsonb,
    'Engineered from stone-washed cotton ripstop with articulated knee pleats and gusseted side bellows pockets. Designed to stack cleanly over sneakers with concealed hem drawcords.',
    '100% Cotton Ripstop (310 GSM)', 'Wide, relaxed straight leg', 'RELAXED',
    'Model wears size 32; adjustable interior waist tabs included.',
    '["Tear-resistant crosshatch 310 GSM ripstop weave","Articulated 4-dart knee volume for unrestricted stride","Concealed internal ankle toggles for cinched or wide wear"]'::jsonb,
    'Olive', 'Machine wash cold, low tumble or line dry', 'cargo', 18, false,
    '{"base":"#555E47","shade":"#3F4734","accent":"#6B755A"}'::jsonb, 'PUBLISHED', 'system-seed'
  ),
  (
    'heavyweight-zip-hoodie', '004', 'HEAVYWEIGHT ZIP HOODIE', 10500, 'Charcoal wash / 500 GSM',
    '/src/assets/images/product_zip_hoodie_1795791185661.jpg', '[]'::jsonb,
    'Bernos Heavyweight Zip Hoodie in charcoal wash 500 GSM fleece', 'OUTERWEAR',
    '["S","M","L","XL"]'::jsonb,
    'Constructed in dense 500 GSM French terry with a two-way matte metal zipper and structured hood that holds its shape. Pre-shrunk and garment-dyed for subtle seam highs and lows.',
    '100% Organic French Terry (500 GSM)', 'Oversized, structured rib hem', 'OVERSIZED',
    'Generous chest room for layering over heavyweight tees.',
    '["Custom oxidized two-way YKK Excella metal zipper","Heavy 500 GSM dry-loop interior that breathes year-round","Reinforced kangaroo pocket bar-tacks"]'::jsonb,
    'Charcoal Wash', 'Machine wash cold gentle cycle, flat dry', 'zip-hoodie', 15, false,
    '{"base":"#3A3C40","shade":"#27292C","accent":"#A6ABB4"}'::jsonb, 'PUBLISHED', 'system-seed'
  ),
  (
    'box-fit-longsleeve', '005', 'BOX FIT LONGSLEEVE', 6000, 'Washed slate / 280 GSM',
    '/src/assets/images/product_longsleeve_tee_1795791186037.jpg', '[]'::jsonb,
    'Bernos Box Fit Longsleeve in washed slate 280 GSM heavyweight cotton', 'TOPS',
    '["S","M","L","XL"]'::jsonb,
    'Layering staple cut with a thick mock-ribbed neckline and reinforced cuff ribbing. Pigment-dyed slate cotton gives every piece subtle tonal depth and zero-twist structure.',
    '100% Ring-Spun Jersey (280 GSM)', 'Boxy fit, elongated sleeves', 'BOXY',
    'Take your regular size for slightly dropped shoulders.',
    '["Pigment garment dye creates unique tonal depth per piece","Snug double-knit wrist cuffs stack cleanly","Pre-shrunk cotton with zero side-seam torque"]'::jsonb,
    'Washed Slate', 'Machine wash cold with similar colors', 'longsleeve', 28, false,
    '{"base":"#4C525C","shade":"#383D45","accent":"#6B727E"}'::jsonb, 'PUBLISHED', 'system-seed'
  ),
  (
    'field-overshirt', '006', 'FIELD OVERSHIRT', 12000, 'Matte black / Heavy twill',
    '/src/assets/images/product_field_overshirt_1795791185857.jpg', '[]'::jsonb,
    'Bernos Field Overshirt jacket in matte black heavy cotton twill', 'OUTERWEAR',
    '["S","M","L","XL"]'::jsonb,
    'Built like a lightweight work jacket from brushed bull-twill with twin bellows chest pockets and concealed side welt pockets. Finished with custom matte tonal snap hardware.',
    '100% Brushed Cotton Bull-Twill (390 GSM)', 'Structured boxy overshirt cut', 'BOXY',
    'Designed as an outer shell over tees or light knits.',
    '["390 GSM densely woven bull-twill blocks wind cleanly","Matte-black powder-coated brass snaps","Hidden side-entry hand pockets plus twin chest bellows"]'::jsonb,
    'Matte Black', 'Spot clean or cold wash, hang dry', 'overshirt', 12, false,
    '{"base":"#1B1C1E","shade":"#101011","accent":"#36383D"}'::jsonb, 'PUBLISHED', 'system-seed'
  ),
  (
    'wide-sweatpant', '007', 'WIDE SWEATPANT', 9000, 'Ash heather / 460 GSM',
    '/src/assets/images/product_wide_sweatpant_1795791188588.jpg', '[]'::jsonb,
    'Bernos Wide Sweatpant in ash heather 460 GSM heavyweight fleece', 'BOTTOMS',
    '["S","M","L","XL"]'::jsonb,
    'Full-volume open-hem sweatpants tailored with front pintuck seams for a clean drape. Features a triple-stitched elastic waistband, heavy cotton drawcord, and deep zip pockets.',
    '85% Cotton / 15% Poly Heavy Fleece (460 GSM)', 'Wide straight leg, open hem', 'OVERSIZED',
    'Full straight leg drapes wide over chunky soles.',
    '["Front stitched pintuck creases preserve tailored structure","460 GSM low-pill heather fleece with soft brushed backing","Concealed zip side pockets secure keys and phone"]'::jsonb,
    'Ash Heather', 'Machine wash cold, lay flat to dry', 'sweatpant', 20, false,
    '{"base":"#C7C9CB","shade":"#AAADB0","accent":"#101010"}'::jsonb, 'PUBLISHED', 'system-seed'
  )
on conflict (id) do nothing;

-- Product Stats: strictly engagement/sales metrics; authoritative stock lives in public.product_stock.
create table if not exists public.product_stats (
  product_id text primary key references public.clothes(id) on delete cascade,
  likes_count integer not null default 0 check (likes_count >= 0),
  sales_count integer not null default 0 check (sales_count >= 0),
  revenue_total numeric(12, 2) not null default 0,
  last_order_id text,
  updated_at timestamptz not null default now()
);

-- Drop duplicated stock columns when upgrading from earlier schemas
alter table public.product_stats drop column if exists stock_override;
alter table public.product_stats drop column if exists size_stock;

create or replace view public.product_public_stats
with (security_invoker = false) as
  select product_id, likes_count, updated_at
  from public.product_stats;

revoke all on public.product_public_stats from public;
grant select on public.product_public_stats to anon, authenticated, service_role;

create table if not exists public.product_likes (
  id text primary key,
  product_id text not null references public.clothes(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (product_id, user_id)
);

create index if not exists idx_product_likes_product_id
  on public.product_likes (product_id);

create table if not exists public.product_reviews (
  id text primary key,
  product_id text not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  user_name text not null,
  is_staff boolean not null default false,
  rating integer not null check (rating between 1 and 5),
  comment text not null check (char_length(comment) between 1 and 1200),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (product_id, user_id)
);

alter table public.product_reviews
  add column if not exists is_staff boolean not null default false;

create index if not exists idx_product_reviews_product_id
  on public.product_reviews (product_id);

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

create index if not exists idx_saved_fits_owner_id
  on public.saved_fits (owner_id);

-- ---------------------------------------------------------------------------
-- Server-Governed Operational & RBAC Tables (service_role / Express only)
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

create table if not exists public.team_invites (
  id text primary key,
  token_hash text not null unique,
  email text not null,
  name text not null,
  role text not null check (role in ('ADMIN', 'TEAM')),
  branch_id text not null default 'addis-bole',
  branch_name text not null default 'ADDIS STUDIO',
  created_by_uid text not null,
  created_by_email text not null,
  created_at_ms bigint not null,
  expires_at_ms bigint not null,
  consumed_at_ms bigint,
  consumed_by_uid text,
  revoked_at_ms bigint,
  email_delivery_status text not null default 'LINK_ONLY',
  email_delivery_note text
);

create table if not exists public.product_stock (
  product_id text primary key,
  stock integer not null default 0 check (stock >= 0 and stock <= 100000),
  size_stock jsonb,
  updated_at_ms bigint not null default 0
);

insert into public.product_stock (product_id, stock, size_stock, updated_at_ms)
select c.id, c.stock, c.size_stock, 0
from public.clothes c
on conflict (product_id) do nothing;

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

create index if not exists idx_orders_buyer_uid
  on public.orders (buyer_uid);
create index if not exists idx_orders_branch_id
  on public.orders (branch_id);
create index if not exists idx_orders_created_at_ms
  on public.orders (created_at_ms desc);

create table if not exists public.idempotency_keys (
  key text not null,
  route text not null,
  order_id text not null,
  buyer_uid text not null default '',
  email text not null default '',
  status text not null check (status in ('IN_PROGRESS', 'PENDING_GATEWAY', 'COMPLETED', 'FAILED')),
  error_message text,
  created_at_ms bigint not null,
  updated_at_ms bigint not null,
  primary key (key, route)
);

create index if not exists idx_idempotency_keys_order_id
  on public.idempotency_keys (order_id);

create table if not exists public.audit_logs (
  id text primary key,
  action text not null,
  actor_uid text not null,
  actor_label text not null,
  target_id text not null,
  branch_id text,
  summary text not null,
  created_at_ms bigint not null
);

create index if not exists idx_audit_logs_branch_created
  on public.audit_logs (branch_id, created_at_ms desc);
create index if not exists idx_audit_logs_created_at_ms
  on public.audit_logs (created_at_ms desc);

create table if not exists public.exclusive_waitlist (
  id text primary key,
  user_id text not null unique,
  email text not null,
  status text not null check (status in ('WAITING', 'INVITED')),
  drop_id text not null default 'DROP-002',
  invited_at_ms bigint,
  expires_at_ms bigint,
  max_units integer not null default 1 check (max_units >= 0 and max_units <= 5),
  units_claimed integer not null default 0 check (units_claimed >= 0),
  created_at_ms bigint not null,
  updated_at_ms bigint not null,
  payload jsonb not null
);

alter table public.exclusive_waitlist
  add column if not exists drop_id text not null default 'DROP-002',
  add column if not exists invited_at_ms bigint,
  add column if not exists expires_at_ms bigint,
  add column if not exists max_units integer not null default 1,
  add column if not exists units_claimed integer not null default 0;

create index if not exists idx_exclusive_waitlist_drop_status
  on public.exclusive_waitlist (drop_id, status);

create table if not exists public.lookbook_frames (
  id text primary key,
  number text not null,
  title text not null,
  location text not null,
  image text not null,
  alt text not null default '',
  caption text not null default '',
  featured_product_ids jsonb not null default '[]'::jsonb,
  created_by text not null default '',
  created_at_ms bigint not null,
  updated_at_ms bigint not null
);

create table if not exists public.shop_locations (
  id text primary key,
  payload jsonb not null,
  updated_at_ms bigint not null
);

create table if not exists public.store_settings (
  id text primary key,
  active_shop_id text not null default 'addis-bole',
  deleted_default_shop_ids jsonb not null default '[]'::jsonb,
  deleted_default_lookbook_ids jsonb not null default '[]'::jsonb,
  updated_at_ms bigint not null default 0
);

-- Retire legacy single-document JSON blob table
drop table if exists public.app_state cascade;

-- ---------------------------------------------------------------------------
-- Server-Enforced Triggers (Likes Counter & Review Author/Column Immutability)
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

create or replace function public.enforce_product_review_integrity()
returns trigger
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_author_uid uuid;
  v_profile_name text;
  v_normalized_name text;
  v_is_staff boolean := false;
begin
  if (tg_op = 'INSERT') then
    v_author_uid := coalesce(auth.uid(), new.user_id);

    select
      (
        (u.email_confirmed_at is not null or u.phone_confirmed_at is not null)
        and (
          coalesce(u.raw_app_meta_data ->> 'role', '') in ('ROOT_ADMIN', 'ADMIN', 'TEAM')
          or coalesce((u.raw_app_meta_data ->> 'rootAdmin')::boolean, false) = true
          or exists (
            select 1
            from public.team_members tm
            where lower(tm.email) = lower(coalesce(u.email, ''))
              and tm.status = 'ACTIVE'
          )
        )
      )
      into v_is_staff
      from auth.users u
      where u.id = v_author_uid
      limit 1;

    v_is_staff := coalesce(v_is_staff, false);

    select nullif(btrim(p.display_name), '')
      into v_profile_name
      from public.profiles p
      where p.id = v_author_uid
      limit 1;

    v_normalized_name := nullif(
      btrim(
        regexp_replace(
          normalize(coalesce(v_profile_name, ''), NFKC),
          E'[\\u0001-\\u001F\\u007F\\u200B-\\u200F\\u202A-\\u202E\\u2060-\\u206F\\uFEFF]',
          '',
          'g'
        )
      ),
      ''
    );

    if not v_is_staff and (
      v_normalized_name is null
      or lower(v_normalized_name) ~ 'bernos\s*[-_.]?\s*(team|admin|staff|official|support)'
    ) then
      v_normalized_name := 'Bernos Member';
    end if;

    if v_normalized_name is null then
      v_normalized_name := 'Bernos Member';
    end if;

    new.user_name := left(v_normalized_name, 80);
    new.is_staff := v_is_staff;
    new.created_at := now();
    new.updated_at := now();
    return new;
  elsif (tg_op = 'UPDATE') then
    new.id := old.id;
    new.product_id := old.product_id;
    new.user_id := old.user_id;
    new.user_name := old.user_name;
    new.is_staff := old.is_staff;
    new.created_at := old.created_at;
    new.updated_at := now();
    return new;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_product_reviews_integrity on public.product_reviews;
create trigger trg_product_reviews_integrity
  before insert or update on public.product_reviews
  for each row execute function public.enforce_product_review_integrity();

-- ---------------------------------------------------------------------------
-- Atomic Server RPCs (Stock + Order + Drop Allocation ACID Transaction, Session Revocation)
-- ---------------------------------------------------------------------------

drop function if exists public.reserve_stock_and_insert_order(text, text, text, jsonb, jsonb, jsonb, jsonb);

create or replace function public.reserve_stock_and_insert_order(
  p_idempotency_key text,
  p_route text,
  p_idempotency_status text,
  p_order jsonb,
  p_lines jsonb,
  p_initial_stock jsonb default '[]'::jsonb,
  p_audit jsonb default null,
  p_exclusive_claim jsonb default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_existing_idemp record;
  v_waitlist_row record;
  v_has_exclusive_claim boolean := false;
  v_claim_uid text;
  v_claim_drop text;
  v_claim_units integer := 0;
  v_next_claimed integer := 0;
  v_waitlist_payload jsonb;
  v_init record;
  v_raw_line record;
  v_line_count integer := 0;
  v_line record;
  v_stock_row record;
  v_size_map jsonb;
  v_new_size_map jsonb;
  v_cur_qty integer;
  v_next_qty integer;
  v_sum_stock integer;
  v_planned_updates jsonb := '[]'::jsonb;
  v_plan record;
  v_now_ms bigint := (extract(epoch from clock_timestamp()) * 1000)::bigint;
  v_order_id text := nullif(btrim(p_order ->> 'id'), '');
  v_size_key text;
  v_size_val text;
  v_abort_payload jsonb := null;
begin
  if p_idempotency_key is null
     or btrim(p_idempotency_key) = ''
     or p_route is null
     or btrim(p_route) = ''
     or v_order_id is null then
    return jsonb_build_object(
      'ok', false,
      'code', 'INVALID_ARGUMENT',
      'error', 'Missing order or idempotency key.'
    );
  end if;

  if p_lines is null
     or jsonb_typeof(p_lines) <> 'array'
     or jsonb_array_length(p_lines) = 0 then
    return jsonb_build_object(
      'ok', false,
      'code', 'INVALID_ARGUMENT',
      'error', 'Order must include at least one line item.'
    );
  end if;

  <<atomic_tx>>
  begin
    -- PHASE 1: Lock and validate every precondition, exclusive claim, product, and size
    -- before applying any stock deduction or allocation mutation.

    select key, route, order_id, status
      into v_existing_idemp
      from public.idempotency_keys
      where key = p_idempotency_key and route = p_route
      for update;

    if found and v_existing_idemp.status in ('IN_PROGRESS', 'PENDING_GATEWAY', 'COMPLETED') then
      v_abort_payload := jsonb_build_object(
        'ok', false,
        'code', 'DUPLICATE_ORDER_SUBMISSION',
        'orderId', v_existing_idemp.order_id,
        'idempotencyStatus', v_existing_idemp.status
      );
      raise exception '__bernos_order_abort__';
    end if;

    if p_exclusive_claim is not null then
      v_claim_uid := nullif(btrim(p_exclusive_claim ->> 'userId'), '');
      v_claim_drop := nullif(btrim(p_exclusive_claim ->> 'dropId'), '');
      v_claim_units := coalesce((p_exclusive_claim ->> 'units')::integer, 0);

      if v_claim_uid is null or v_claim_units <= 0 then
        v_abort_payload := jsonb_build_object('ok', false, 'code', 'EXCLUSIVE_ACCESS_REQUIRED');
        raise exception '__bernos_order_abort__';
      end if;

      select *
        into v_waitlist_row
        from public.exclusive_waitlist
        where user_id = v_claim_uid
        for update;

      if not found or v_waitlist_row.status <> 'INVITED' then
        v_abort_payload := jsonb_build_object('ok', false, 'code', 'EXCLUSIVE_ACCESS_REQUIRED');
        raise exception '__bernos_order_abort__';
      end if;

      if v_claim_drop is not null and v_waitlist_row.drop_id <> v_claim_drop then
        v_abort_payload := jsonb_build_object('ok', false, 'code', 'EXCLUSIVE_ACCESS_REQUIRED');
        raise exception '__bernos_order_abort__';
      end if;

      if v_waitlist_row.expires_at_ms is null or v_waitlist_row.expires_at_ms <= v_now_ms then
        v_abort_payload := jsonb_build_object(
          'ok', false,
          'code', 'EXCLUSIVE_INVITE_EXPIRED',
          'expiresAtMs', v_waitlist_row.expires_at_ms
        );
        raise exception '__bernos_order_abort__';
      end if;

      if coalesce(v_waitlist_row.units_claimed, 0) + v_claim_units > coalesce(v_waitlist_row.max_units, 0) then
        v_abort_payload := jsonb_build_object(
          'ok', false,
          'code', 'EXCLUSIVE_ALLOCATION_EXHAUSTED',
          'maxUnits', coalesce(v_waitlist_row.max_units, 0),
          'unitsClaimed', coalesce(v_waitlist_row.units_claimed, 0),
          'requestedUnits', v_claim_units
        );
        raise exception '__bernos_order_abort__';
      end if;

      v_has_exclusive_claim := true;
      v_next_claimed := coalesce(v_waitlist_row.units_claimed, 0) + v_claim_units;
      v_waitlist_payload := coalesce(v_waitlist_row.payload, '{}'::jsonb)
        || jsonb_build_object(
          'unitsClaimed', v_next_claimed,
          'updatedAtMs', v_now_ms
        );
    end if;

    for v_raw_line in
      select l.product_id, l.size, l.quantity
      from jsonb_to_recordset(p_lines)
        as l(product_id text, size text, quantity integer)
    loop
      v_line_count := v_line_count + 1;
      if nullif(btrim(v_raw_line.product_id), '') is null
         or nullif(btrim(v_raw_line.size), '') is null
         or v_raw_line.quantity is null
         or v_raw_line.quantity <= 0 then
        v_abort_payload := jsonb_build_object(
          'ok', false,
          'code', 'INVALID_ARGUMENT',
          'error', 'Invalid order line item product, size, or quantity.'
        );
        raise exception '__bernos_order_abort__';
      end if;
    end loop;

    if v_line_count = 0 then
      v_abort_payload := jsonb_build_object(
        'ok', false,
        'code', 'INVALID_ARGUMENT',
        'error', 'Order must include at least one line item.'
      );
      raise exception '__bernos_order_abort__';
    end if;

    -- Ensure initial stock rows exist for referenced SKUs (rolled back on abort)
    for v_init in
      select *
      from jsonb_to_recordset(coalesce(p_initial_stock, '[]'::jsonb))
        as x(product_id text, stock integer, size_stock jsonb, updated_at_ms bigint)
    loop
      if nullif(btrim(v_init.product_id), '') is not null then
        insert into public.product_stock (product_id, stock, size_stock, updated_at_ms)
        values (
          btrim(v_init.product_id),
          greatest(0, coalesce(v_init.stock, 0)),
          v_init.size_stock,
          coalesce(v_init.updated_at_ms, 0)
        )
        on conflict (product_id) do nothing;
      end if;
    end loop;

    -- Validate all products and requested sizes in deterministic product_id order before deducting
    for v_line in
      select
        x.product_id,
        sum(x.size_qty)::integer as total_qty,
        jsonb_object_agg(x.size, x.size_qty) as size_reqs
      from (
        select
          btrim(l.product_id) as product_id,
          btrim(l.size) as size,
          sum(l.quantity)::integer as size_qty
        from jsonb_to_recordset(p_lines)
          as l(product_id text, size text, quantity integer)
        group by btrim(l.product_id), btrim(l.size)
      ) x
      group by x.product_id
      order by x.product_id
    loop
      select *
        into v_stock_row
        from public.product_stock
        where product_id = v_line.product_id
        for update;

      if not found then
        raise exception 'STOCK_ROW_NOT_FOUND:%', v_line.product_id;
      end if;

      v_size_map := v_stock_row.size_stock;
      if v_size_map is not null
         and jsonb_typeof(v_size_map) = 'object'
         and (select count(*) from jsonb_object_keys(v_size_map)) > 0 then
        v_new_size_map := v_size_map;
        for v_size_key, v_size_val in select * from jsonb_each_text(v_line.size_reqs)
        loop
          v_cur_qty := greatest(0, coalesce((v_new_size_map ->> v_size_key)::integer, 0));
          v_next_qty := v_cur_qty - v_size_val::integer;
          if v_next_qty < 0 then
            v_abort_payload := jsonb_build_object(
              'ok', false,
              'code', 'INSUFFICIENT_STOCK',
              'productId', v_line.product_id || ' (' || v_size_key || ')',
              'available', v_cur_qty,
              'requested', v_size_val::integer
            );
            raise exception '__bernos_order_abort__';
          end if;
          v_new_size_map := jsonb_set(v_new_size_map, array[v_size_key], to_jsonb(v_next_qty), true);
        end loop;

        if v_stock_row.stock < v_line.total_qty then
          v_abort_payload := jsonb_build_object(
            'ok', false,
            'code', 'INSUFFICIENT_STOCK',
            'productId', v_line.product_id,
            'available', v_stock_row.stock,
            'requested', v_line.total_qty
          );
          raise exception '__bernos_order_abort__';
        end if;

        select coalesce(sum(greatest(0, val::integer)), 0)::integer
          into v_sum_stock
          from jsonb_each_text(v_new_size_map) as kv(k, val);

        v_planned_updates := v_planned_updates || jsonb_build_array(
          jsonb_build_object(
            'product_id', v_line.product_id,
            'has_size_stock', true,
            'size_stock', v_new_size_map,
            'next_stock', v_sum_stock
          )
        );
      else
        if v_stock_row.stock < v_line.total_qty then
          v_abort_payload := jsonb_build_object(
            'ok', false,
            'code', 'INSUFFICIENT_STOCK',
            'productId', v_line.product_id,
            'available', v_stock_row.stock,
            'requested', v_line.total_qty
          );
          raise exception '__bernos_order_abort__';
        end if;

        v_planned_updates := v_planned_updates || jsonb_build_array(
          jsonb_build_object(
            'product_id', v_line.product_id,
            'has_size_stock', false,
            'size_stock', null,
            'next_stock', greatest(0, v_stock_row.stock - v_line.total_qty)
          )
        );
      end if;
    end loop;

    -- PHASE 2: All validations succeeded — apply stock deductions, exclusive claim update,
    -- order insert, idempotency upsert, and audit log inside the same atomic subtransaction.

    for v_plan in
      select *
      from jsonb_to_recordset(v_planned_updates)
        as u(product_id text, has_size_stock boolean, size_stock jsonb, next_stock integer)
    loop
      if v_plan.has_size_stock then
        update public.product_stock
          set size_stock = v_plan.size_stock,
              stock = v_plan.next_stock,
              updated_at_ms = v_now_ms
          where product_id = v_plan.product_id;
      else
        update public.product_stock
          set stock = v_plan.next_stock,
              updated_at_ms = v_now_ms
          where product_id = v_plan.product_id;
      end if;
    end loop;

    if v_has_exclusive_claim then
      update public.exclusive_waitlist
        set units_claimed = v_next_claimed,
            updated_at_ms = v_now_ms,
            payload = v_waitlist_payload
        where id = v_waitlist_row.id;
    end if;

    insert into public.orders (
      id, order_number, buyer_uid, email, branch_id, status,
      payment_method, payment_status, total_cents, created_at_ms, updated_at_ms, payload
    ) values (
      v_order_id,
      p_order ->> 'orderNumber',
      coalesce(p_order ->> 'buyerUid', 'guest-web'),
      coalesce(p_order ->> 'email', ''),
      coalesce(p_order ->> 'branchId', 'addis-bole'),
      coalesce(p_order ->> 'status', 'CONFIRMED'),
      coalesce(p_order ->> 'paymentMethod', 'PAY_CARRIER_AT_ARRIVAL'),
      coalesce(p_order ->> 'paymentStatus', 'UNPAID_ON_ARRIVAL'),
      greatest(0, coalesce((p_order ->> 'totalCents')::integer, 0)),
      coalesce((p_order ->> 'createdAtMs')::bigint, v_now_ms),
      coalesce((p_order ->> 'updatedAtMs')::bigint, v_now_ms),
      p_order
    );

    insert into public.idempotency_keys (
      key, route, order_id, buyer_uid, email, status, created_at_ms, updated_at_ms
    ) values (
      p_idempotency_key,
      p_route,
      v_order_id,
      coalesce(p_order ->> 'buyerUid', ''),
      coalesce(p_order ->> 'email', ''),
      p_idempotency_status,
      coalesce((p_order ->> 'createdAtMs')::bigint, v_now_ms),
      coalesce((p_order ->> 'updatedAtMs')::bigint, v_now_ms)
    )
    on conflict (key, route) do update
      set order_id = excluded.order_id,
          buyer_uid = excluded.buyer_uid,
          email = excluded.email,
          status = excluded.status,
          updated_at_ms = excluded.updated_at_ms,
          error_message = null;

    if p_audit is not null then
      insert into public.audit_logs (
        id, action, actor_uid, actor_label, target_id, branch_id, summary, created_at_ms
      ) values (
        p_audit ->> 'id',
        p_audit ->> 'action',
        p_audit ->> 'actorUid',
        p_audit ->> 'actorLabel',
        p_audit ->> 'targetId',
        p_audit ->> 'branchId',
        p_audit ->> 'summary',
        coalesce((p_audit ->> 'createdAtMs')::bigint, v_now_ms)
      )
      on conflict (id) do nothing;
    end if;

    return jsonb_build_object('ok', true, 'orderId', v_order_id);
  exception when others then
    if sqlerrm = '__bernos_order_abort__' and v_abort_payload is not null then
      return v_abort_payload;
    end if;
    return jsonb_build_object('ok', false, 'code', 'TX_FAILED', 'error', sqlerrm);
  end;
end;
$$;

revoke all on function public.reserve_stock_and_insert_order(text, text, text, jsonb, jsonb, jsonb, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.reserve_stock_and_insert_order(text, text, text, jsonb, jsonb, jsonb, jsonb, jsonb) to service_role;

create or replace function public.restore_stock_and_cancel_order(
  p_order_id_or_number text,
  p_next_payment_status text,
  p_cancelled_by text,
  p_cancel_reason text,
  p_refund_reference_id text default null,
  p_refunded_at_ms bigint default null,
  p_now_ms bigint default null,
  p_audit jsonb default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order_row record;
  v_payload jsonb;
  v_line record;
  v_stock_row record;
  v_size_map jsonb;
  v_cur_qty integer;
  v_sum_stock integer;
  v_restored integer := 0;
  v_now bigint := coalesce(p_now_ms, (extract(epoch from clock_timestamp()) * 1000)::bigint);
  v_claim_uid text;
  v_claim_drop text;
  v_restore_claim_units integer := 0;
  v_waitlist_row record;
  v_next_claimed integer := 0;
begin
  select *
    into v_order_row
    from public.orders
    where id = p_order_id_or_number or order_number = p_order_id_or_number
    for update;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'ORDER_NOT_FOUND');
  end if;

  if v_order_row.status = 'CANCELLED' then
    return jsonb_build_object(
      'ok', true,
      'alreadyCancelled', true,
      'restoredUnits', 0,
      'order', v_order_row.payload
    );
  end if;

  for v_line in
    select
      item ->> 'productId' as product_id,
      coalesce(item ->> 'size', 'M') as size,
      greatest(1, coalesce((item ->> 'quantity')::integer, 1)) as quantity
    from jsonb_array_elements(coalesce(v_order_row.payload -> 'items', '[]'::jsonb)) item
    order by item ->> 'productId'
  loop
    select *
      into v_stock_row
      from public.product_stock
      where product_id = v_line.product_id
      for update;

    if found then
      v_size_map := v_stock_row.size_stock;
      if v_size_map is not null and jsonb_typeof(v_size_map) = 'object' and (select count(*) from jsonb_object_keys(v_size_map)) > 0 then
        v_cur_qty := greatest(0, coalesce((v_size_map ->> v_line.size)::integer, 0));
        v_size_map := jsonb_set(v_size_map, array[v_line.size], to_jsonb(v_cur_qty + v_line.quantity), true);
        select coalesce(sum(greatest(0, val::integer)), 0)::integer
          into v_sum_stock
          from jsonb_each_text(v_size_map) as kv(k, val);
        update public.product_stock
          set size_stock = v_size_map,
              stock = v_sum_stock,
              updated_at_ms = v_now
          where product_id = v_line.product_id;
      else
        update public.product_stock
          set stock = least(100000, stock + v_line.quantity),
              updated_at_ms = v_now
          where product_id = v_line.product_id;
      end if;
    end if;
    v_restored := v_restored + v_line.quantity;
  end loop;

  -- Restore claimed drop allocation units if this order consumed an exclusive allocation on the active drop
  v_claim_uid := nullif(btrim(v_order_row.payload -> 'exclusiveClaim' ->> 'userId'), '');
  v_claim_drop := nullif(btrim(v_order_row.payload -> 'exclusiveClaim' ->> 'dropId'), '');
  v_restore_claim_units := greatest(0, coalesce((v_order_row.payload -> 'exclusiveClaim' ->> 'units')::integer, 0));

  if v_claim_uid is not null and v_restore_claim_units > 0 then
    select *
      into v_waitlist_row
      from public.exclusive_waitlist
      where user_id = v_claim_uid
      for update;

    if found and (v_claim_drop is null or v_waitlist_row.drop_id = v_claim_drop) then
      v_next_claimed := greatest(0, coalesce(v_waitlist_row.units_claimed, 0) - v_restore_claim_units);
      update public.exclusive_waitlist
        set units_claimed = v_next_claimed,
            updated_at_ms = v_now,
            payload = coalesce(v_waitlist_row.payload, '{}'::jsonb)
              || jsonb_build_object(
                'unitsClaimed', v_next_claimed,
                'updatedAtMs', v_now
              )
        where id = v_waitlist_row.id;
    end if;
  end if;

  v_payload := v_order_row.payload
    || jsonb_build_object(
      'status', 'CANCELLED',
      'paymentStatus', p_next_payment_status,
      'updatedAtMs', v_now,
      'cancelledAtMs', v_now,
      'cancelledBy', p_cancelled_by,
      'cancelReason', p_cancel_reason
    );

  if p_refund_reference_id is not null then
    v_payload := v_payload || jsonb_build_object('refundReferenceId', p_refund_reference_id);
  end if;
  if p_refunded_at_ms is not null then
    v_payload := v_payload || jsonb_build_object('refundedAtMs', p_refunded_at_ms);
  end if;

  update public.orders
    set status = 'CANCELLED',
        payment_status = p_next_payment_status,
        updated_at_ms = v_now,
        payload = v_payload
    where id = v_order_row.id;

  update public.idempotency_keys
    set status = 'FAILED',
        updated_at_ms = v_now
    where order_id = v_order_row.id
      and status in ('IN_PROGRESS', 'PENDING_GATEWAY');

  if p_audit is not null then
    insert into public.audit_logs (
      id, action, actor_uid, actor_label, target_id, branch_id, summary, created_at_ms
    ) values (
      p_audit ->> 'id',
      p_audit ->> 'action',
      p_audit ->> 'actorUid',
      p_audit ->> 'actorLabel',
      p_audit ->> 'targetId',
      p_audit ->> 'branchId',
      p_audit ->> 'summary',
      coalesce((p_audit ->> 'createdAtMs')::bigint, v_now)
    )
    on conflict (id) do nothing;
  end if;

  return jsonb_build_object(
    'ok', true,
    'alreadyCancelled', false,
    'restoredUnits', v_restored,
    'order', v_payload
  );
end;
$$;

revoke all on function public.restore_stock_and_cancel_order(text, text, text, text, text, bigint, bigint, jsonb) from public, anon, authenticated;
grant execute on function public.restore_stock_and_cancel_order(text, text, text, text, text, bigint, bigint, jsonb) to service_role;

create or replace function public.revoke_user_sessions(target_user_id uuid)
returns integer
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_deleted integer := 0;
begin
  if target_user_id is null then
    return 0;
  end if;

  delete from auth.refresh_tokens
    where user_id = target_user_id::text;

  delete from auth.sessions
    where user_id = target_user_id;
  get diagnostics v_deleted = row_count;

  return v_deleted;
end;
$$;

revoke all on function public.revoke_user_sessions(uuid) from public, anon, authenticated;
grant execute on function public.revoke_user_sessions(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- Row-Level Security (Default-Deny on all tables; idempotent policy drops)
-- ---------------------------------------------------------------------------

alter table public.profiles enable row level security;
alter table public.clothes enable row level security;
alter table public.styled_fits enable row level security;
alter table public.product_stats enable row level security;
alter table public.product_likes enable row level security;
alter table public.product_reviews enable row level security;
alter table public.saved_fits enable row level security;
alter table public.team_members enable row level security;
alter table public.team_invites enable row level security;
alter table public.product_stock enable row level security;
alter table public.orders enable row level security;
alter table public.idempotency_keys enable row level security;
alter table public.audit_logs enable row level security;
alter table public.exclusive_waitlist enable row level security;
alter table public.lookbook_frames enable row level security;
alter table public.shop_locations enable row level security;
alter table public.store_settings enable row level security;

-- Profiles: owner only
drop policy if exists "profiles_select_own" on public.profiles;
create policy "profiles_select_own" on public.profiles
  for select using (auth.uid() = id);
drop policy if exists "profiles_insert_own" on public.profiles;
create policy "profiles_insert_own" on public.profiles
  for insert with check (auth.uid() = id);
drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own" on public.profiles
  for update using (auth.uid() = id) with check (auth.uid() = id);
drop policy if exists "profiles_delete_own" on public.profiles;
create policy "profiles_delete_own" on public.profiles
  for delete using (auth.uid() = id);

-- Clothes: public read published (or Root Admin); all mutations behind Express Root Admin API
drop policy if exists "clothes_public_read_published" on public.clothes;
drop policy if exists "clothes_admin_insert" on public.clothes;
drop policy if exists "clothes_admin_update" on public.clothes;
drop policy if exists "clothes_admin_delete" on public.clothes;
create policy "clothes_public_read_published" on public.clothes
  for select using (status = 'PUBLISHED' or public.is_bernos_root_admin());

-- Styled Fits: public read published (or Root Admin); all mutations behind Express Root Admin API
drop policy if exists "styled_fits_public_read_published" on public.styled_fits;
drop policy if exists "styled_fits_admin_insert" on public.styled_fits;
drop policy if exists "styled_fits_admin_update" on public.styled_fits;
drop policy if exists "styled_fits_admin_delete" on public.styled_fits;
create policy "styled_fits_public_read_published" on public.styled_fits
  for select using (status = 'PUBLISHED' or public.is_bernos_root_admin());

-- Product Stats: admin read ONLY (revenue & sales counts are hidden from public; storefront likes read product_public_stats view)
drop policy if exists "product_stats_public_read" on public.product_stats;
drop policy if exists "product_stats_admin_read" on public.product_stats;
create policy "product_stats_admin_read" on public.product_stats
  for select using (public.is_bernos_admin());

-- Product Likes: owner only
drop policy if exists "product_likes_select_own" on public.product_likes;
create policy "product_likes_select_own" on public.product_likes
  for select using (auth.uid() = user_id);
drop policy if exists "product_likes_insert_own" on public.product_likes;
create policy "product_likes_insert_own" on public.product_likes
  for insert with check (auth.uid() = user_id);
drop policy if exists "product_likes_delete_own" on public.product_likes;
create policy "product_likes_delete_own" on public.product_likes
  for delete using (auth.uid() = user_id);

-- Product Reviews: public read; verified authenticated owner write; trigger enforces author & column immutability
drop policy if exists "product_reviews_public_read" on public.product_reviews;
create policy "product_reviews_public_read" on public.product_reviews
  for select using (true);
drop policy if exists "product_reviews_insert_own" on public.product_reviews;
create policy "product_reviews_insert_own" on public.product_reviews
  for insert with check (auth.uid() = user_id and public.is_bernos_verified_user());
drop policy if exists "product_reviews_update_own" on public.product_reviews;
create policy "product_reviews_update_own" on public.product_reviews
  for update using (auth.uid() = user_id and public.is_bernos_verified_user())
  with check (auth.uid() = user_id and public.is_bernos_verified_user());
drop policy if exists "product_reviews_delete_own" on public.product_reviews;
create policy "product_reviews_delete_own" on public.product_reviews
  for delete using (auth.uid() = user_id);

-- Saved Fits: owner only
drop policy if exists "saved_fits_select_own" on public.saved_fits;
create policy "saved_fits_select_own" on public.saved_fits
  for select using (auth.uid() = owner_id);
drop policy if exists "saved_fits_insert_own" on public.saved_fits;
create policy "saved_fits_insert_own" on public.saved_fits
  for insert with check (auth.uid() = owner_id);
drop policy if exists "saved_fits_update_own" on public.saved_fits;
create policy "saved_fits_update_own" on public.saved_fits
  for update using (auth.uid() = owner_id) with check (auth.uid() = owner_id);
drop policy if exists "saved_fits_delete_own" on public.saved_fits;
create policy "saved_fits_delete_own" on public.saved_fits
  for delete using (auth.uid() = owner_id);

-- Team Members: read own row OR root admin OR same-branch admin; all mutations server-only (service_role)
drop policy if exists "team_members_select_own_or_admin" on public.team_members;
drop policy if exists "team_members_select_scoped" on public.team_members;
create policy "team_members_select_scoped" on public.team_members
  for select using (
    lower(coalesce(auth.jwt() ->> 'email', '')) = lower(email)
    or public.is_bernos_root_admin()
    or (
      public.is_bernos_admin()
      and lower(branch_id) = lower(public.bernos_caller_branch_id())
    )
  );

-- Orders: direct client reads strictly scoped to owning buyer_uid (staff/admins use branch-scoped Express /api/admin/orders)
drop policy if exists "orders_select_own_or_admin" on public.orders;
drop policy if exists "orders_select_own_only" on public.orders;
create policy "orders_select_own_only" on public.orders
  for select using (buyer_uid = auth.uid()::text);

-- Waitlist: direct client reads strictly scoped to owning user_id (admins use Express /api/admin/waitlist)
drop policy if exists "waitlist_select_own_or_admin" on public.exclusive_waitlist;
drop policy if exists "waitlist_select_own_only" on public.exclusive_waitlist;
create policy "waitlist_select_own_only" on public.exclusive_waitlist
  for select using (user_id = auth.uid()::text);

-- product_stock, idempotency_keys, audit_logs, team_invites, lookbook_frames, shop_locations, and store_settings
-- have RLS enabled with zero direct client policies (Express service_role only).

-- ---------------------------------------------------------------------------
-- Realtime Subscriptions (Storefront Catalog & User Interactions only)
-- ---------------------------------------------------------------------------

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin
      alter publication supabase_realtime drop table public.product_stats;
    exception when undefined_object or invalid_parameter_value then
      null;
    end;
    begin
      alter publication supabase_realtime add table public.clothes;
    exception when duplicate_object then null;
    end;
    begin
      alter publication supabase_realtime add table public.styled_fits;
    exception when duplicate_object then null;
    end;
    begin
      alter publication supabase_realtime add table public.product_likes;
    exception when duplicate_object then null;
    end;
    begin
      alter publication supabase_realtime add table public.product_reviews;
    exception when duplicate_object then null;
    end;
    begin
      alter publication supabase_realtime add table public.saved_fits;
    exception when duplicate_object then null;
    end;
  end if;
end $$;
