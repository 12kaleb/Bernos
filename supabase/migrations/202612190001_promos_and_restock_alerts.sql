-- Server-authoritative promo codes & back-in-stock restock alert queues.
-- Direct anon/authenticated access is blocked by RLS so promo rules, redemptions,
-- and shopper emails are strictly mediated through the Bernos backend (service_role).

create table if not exists public.promo_codes (
  code text primary key check (code ~ '^[A-Z0-9_-]{3,24}$'),
  label text not null check (char_length(label) between 1 and 80),
  type text not null check (type in ('PERCENT', 'FIXED_CENTS')),
  value integer not null check (
    (type = 'PERCENT' and value between 1 and 90)
    or (type = 'FIXED_CENTS' and value between 100 and 50000)
  ),
  min_subtotal_cents integer not null default 0 check (min_subtotal_cents between 0 and 500000),
  max_uses integer check (max_uses is null or max_uses between 1 and 100000),
  used_count integer not null default 0 check (used_count >= 0),
  expires_at_ms bigint,
  active boolean not null default true,
  created_by text not null default 'system',
  created_at_ms bigint not null,
  updated_at_ms bigint not null
);

create index if not exists promo_codes_active_idx
  on public.promo_codes (active, updated_at_ms desc);

alter table public.promo_codes enable row level security;
revoke all on public.promo_codes from public, anon, authenticated;
grant all on public.promo_codes to service_role;

drop policy if exists "promo_codes_service_role_only" on public.promo_codes;
create policy "promo_codes_service_role_only"
  on public.promo_codes
  for all
  to service_role
  using (true)
  with check (true);

create table if not exists public.restock_alerts (
  id text primary key check (char_length(id) between 1 and 128),
  product_id text not null check (product_id ~ '^[a-zA-Z0-9_-]{1,128}$'),
  product_name text not null check (char_length(product_name) between 1 and 160),
  size text not null check (char_length(size) between 1 and 12),
  email text not null check (char_length(email) between 3 and 160),
  user_id text,
  created_at_ms bigint not null,
  notified_at_ms bigint
);

create unique index if not exists restock_alerts_unique_sub_idx
  on public.restock_alerts (product_id, upper(size), lower(email));

create index if not exists restock_alerts_pending_lookup_idx
  on public.restock_alerts (product_id, upper(size))
  where notified_at_ms is null;

alter table public.restock_alerts enable row level security;
revoke all on public.restock_alerts from public, anon, authenticated;
grant all on public.restock_alerts to service_role;

drop policy if exists "restock_alerts_service_role_only" on public.restock_alerts;
create policy "restock_alerts_service_role_only"
  on public.restock_alerts
  for all
  to service_role
  using (true)
  with check (true);

-- Atomic redemption counter so concurrent checkouts cannot exceed max_uses.
create or replace function public.increment_promo_usage(
  p_code text,
  p_now_ms bigint default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_code text := upper(trim(coalesce(p_code, '')));
  v_now bigint := coalesce(p_now_ms, (extract(epoch from clock_timestamp()) * 1000)::bigint);
  v_row public.promo_codes%rowtype;
begin
  update public.promo_codes
     set used_count = used_count + 1,
         updated_at_ms = v_now
   where code = v_code
     and active = true
     and (expires_at_ms is null or expires_at_ms > v_now)
     and (max_uses is null or used_count < max_uses)
   returning * into v_row;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'PROMO_NOT_INCREMENTED');
  end if;

  return jsonb_build_object(
    'ok', true,
    'code', v_row.code,
    'used_count', v_row.used_count
  );
end;
$$;

revoke all on function public.increment_promo_usage(text, bigint) from public, anon, authenticated;
grant execute on function public.increment_promo_usage(text, bigint) to service_role;

-- Atomically claim un-notified restock alerts for a garment (and optional size list)
-- so concurrent restock actions never send duplicate emails to the same shopper.
create or replace function public.claim_restock_alerts_for_notify(
  p_product_id text,
  p_sizes text[] default null,
  p_now_ms bigint default null
)
returns setof public.restock_alerts
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_now bigint := coalesce(p_now_ms, (extract(epoch from clock_timestamp()) * 1000)::bigint);
  v_norm_sizes text[];
begin
  if p_sizes is not null and array_length(p_sizes, 1) > 0 then
    select array_agg(upper(trim(s)))
      into v_norm_sizes
      from unnest(p_sizes) as s
     where trim(s) <> '';
  end if;

  return query
    update public.restock_alerts
       set notified_at_ms = v_now
     where product_id = p_product_id
       and notified_at_ms is null
       and (
         v_norm_sizes is null
         or array_length(v_norm_sizes, 1) is null
         or upper(size) = any(v_norm_sizes)
       )
     returning *;
end;
$$;

revoke all on function public.claim_restock_alerts_for_notify(text, text[], bigint) from public, anon, authenticated;
grant execute on function public.claim_restock_alerts_for_notify(text, text[], bigint) to service_role;
