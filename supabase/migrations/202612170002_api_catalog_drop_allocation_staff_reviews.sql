-- Bernos Storefront — Migration 0002:
-- 1. Move global catalog (clothes & styled_fits) mutations strictly behind Express Root Admin API
-- 2. Add authoritative server-computed `is_staff` flag + NFKC/zero-width hardening on product_reviews
-- 3. Add strict expiring drop-scoped waitlist allocations on exclusive_waitlist & enforce atomically in checkout/cancel RPCs

-- ---------------------------------------------------------------------------
-- 1. Tighten Global Catalog RLS (Read published or Root Admin; Writes via Express service_role only)
-- ---------------------------------------------------------------------------

drop policy if exists "clothes_public_read_published" on public.clothes;
drop policy if exists "clothes_admin_insert" on public.clothes;
drop policy if exists "clothes_admin_update" on public.clothes;
drop policy if exists "clothes_admin_delete" on public.clothes;

create policy "clothes_public_read_published" on public.clothes
  for select using (status = 'PUBLISHED' or public.is_bernos_root_admin());

drop policy if exists "styled_fits_public_read_published" on public.styled_fits;
drop policy if exists "styled_fits_admin_insert" on public.styled_fits;
drop policy if exists "styled_fits_admin_update" on public.styled_fits;
drop policy if exists "styled_fits_admin_delete" on public.styled_fits;

create policy "styled_fits_public_read_published" on public.styled_fits
  for select using (status = 'PUBLISHED' or public.is_bernos_root_admin());

-- ---------------------------------------------------------------------------
-- 2. Authoritative `is_staff` on product_reviews + Unicode/Lookalike Sanitization
-- ---------------------------------------------------------------------------

alter table public.product_reviews
  add column if not exists is_staff boolean not null default false;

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
-- 3. Drop-Scoped Expiring Allocations on exclusive_waitlist + Atomic RPC Enforcement
-- ---------------------------------------------------------------------------

alter table public.exclusive_waitlist
  add column if not exists drop_id text not null default 'DROP-002',
  add column if not exists invited_at_ms bigint,
  add column if not exists expires_at_ms bigint,
  add column if not exists max_units integer not null default 1,
  add column if not exists units_claimed integer not null default 0;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'exclusive_waitlist_max_units_check'
  ) then
    alter table public.exclusive_waitlist
      add constraint exclusive_waitlist_max_units_check
      check (max_units >= 0 and max_units <= 5);
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'exclusive_waitlist_units_claimed_check'
  ) then
    alter table public.exclusive_waitlist
      add constraint exclusive_waitlist_units_claimed_check
      check (units_claimed >= 0);
  end if;
end $$;

create index if not exists idx_exclusive_waitlist_drop_status
  on public.exclusive_waitlist (drop_id, status);

-- Drop old 7-argument signature before defining the 8-argument allocation-aware RPC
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
  v_claim_uid text;
  v_claim_drop text;
  v_claim_units integer := 0;
  v_next_claimed integer := 0;
  v_waitlist_payload jsonb;
  v_init record;
  v_line record;
  v_stock_row record;
  v_size_map jsonb;
  v_new_size_map jsonb;
  v_cur_qty integer;
  v_next_qty integer;
  v_sum_stock integer;
  v_now_ms bigint := (extract(epoch from clock_timestamp()) * 1000)::bigint;
  v_order_id text := p_order ->> 'id';
  v_size_key text;
  v_size_val text;
begin
  if p_idempotency_key is null or p_route is null or v_order_id is null then
    return jsonb_build_object('ok', false, 'code', 'INVALID_ARGUMENT', 'error', 'Missing order or idempotency key.');
  end if;

  -- Lock/check idempotency slot cleanly inside this single transaction
  select key, route, order_id, status
    into v_existing_idemp
    from public.idempotency_keys
    where key = p_idempotency_key and route = p_route
    for update;

  if found and v_existing_idemp.status in ('IN_PROGRESS', 'PENDING_GATEWAY', 'COMPLETED') then
    return jsonb_build_object(
      'ok', false,
      'code', 'DUPLICATE_ORDER_SUBMISSION',
      'orderId', v_existing_idemp.order_id,
      'idempotencyStatus', v_existing_idemp.status
    );
  end if;

  -- Atomically validate & reserve drop-scoped exclusive waitlist allocation when claiming exclusive SKUs
  if p_exclusive_claim is not null then
    v_claim_uid := nullif(btrim(p_exclusive_claim ->> 'userId'), '');
    v_claim_drop := nullif(btrim(p_exclusive_claim ->> 'dropId'), '');
    v_claim_units := coalesce((p_exclusive_claim ->> 'units')::integer, 0);

    if v_claim_uid is null or v_claim_units <= 0 then
      return jsonb_build_object('ok', false, 'code', 'EXCLUSIVE_ACCESS_REQUIRED');
    end if;

    select *
      into v_waitlist_row
      from public.exclusive_waitlist
      where user_id = v_claim_uid
      for update;

    if not found or v_waitlist_row.status <> 'INVITED' then
      return jsonb_build_object('ok', false, 'code', 'EXCLUSIVE_ACCESS_REQUIRED');
    end if;

    if v_claim_drop is not null and v_waitlist_row.drop_id <> v_claim_drop then
      return jsonb_build_object('ok', false, 'code', 'EXCLUSIVE_ACCESS_REQUIRED');
    end if;

    if v_waitlist_row.expires_at_ms is null or v_waitlist_row.expires_at_ms <= v_now_ms then
      return jsonb_build_object(
        'ok', false,
        'code', 'EXCLUSIVE_INVITE_EXPIRED',
        'expiresAtMs', v_waitlist_row.expires_at_ms
      );
    end if;

    if coalesce(v_waitlist_row.units_claimed, 0) + v_claim_units > coalesce(v_waitlist_row.max_units, 0) then
      return jsonb_build_object(
        'ok', false,
        'code', 'EXCLUSIVE_ALLOCATION_EXHAUSTED',
        'maxUnits', coalesce(v_waitlist_row.max_units, 0),
        'unitsClaimed', coalesce(v_waitlist_row.units_claimed, 0),
        'requestedUnits', v_claim_units
      );
    end if;

    v_next_claimed := coalesce(v_waitlist_row.units_claimed, 0) + v_claim_units;
    v_waitlist_payload := coalesce(v_waitlist_row.payload, '{}'::jsonb)
      || jsonb_build_object(
        'unitsClaimed', v_next_claimed,
        'updatedAtMs', v_now_ms
      );

    update public.exclusive_waitlist
      set units_claimed = v_next_claimed,
          updated_at_ms = v_now_ms,
          payload = v_waitlist_payload
      where id = v_waitlist_row.id;
  end if;

  -- Ensure initial stock rows exist for referenced SKUs
  for v_init in
    select *
    from jsonb_to_recordset(coalesce(p_initial_stock, '[]'::jsonb))
      as x(product_id text, stock integer, size_stock jsonb, updated_at_ms bigint)
  loop
    insert into public.product_stock (product_id, stock, size_stock, updated_at_ms)
    values (
      v_init.product_id,
      greatest(0, coalesce(v_init.stock, 0)),
      v_init.size_stock,
      coalesce(v_init.updated_at_ms, 0)
    )
    on conflict (product_id) do nothing;
  end loop;

  -- Aggregate requested lines per product in deterministic order to avoid lock deadlocks
  for v_line in
    select
      x.product_id,
      sum(greatest(1, x.quantity))::integer as total_qty,
      jsonb_object_agg(x.size, x.size_qty) as size_reqs
    from (
      select
        l.product_id,
        l.size,
        sum(greatest(1, l.quantity))::integer as size_qty,
        sum(greatest(1, l.quantity))::integer as quantity
      from jsonb_to_recordset(coalesce(p_lines, '[]'::jsonb))
        as l(product_id text, size text, quantity integer)
      group by l.product_id, l.size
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
    if v_size_map is not null and jsonb_typeof(v_size_map) = 'object' and (select count(*) from jsonb_object_keys(v_size_map)) > 0 then
      v_new_size_map := v_size_map;
      for v_size_key, v_size_val in select * from jsonb_each_text(v_line.size_reqs)
      loop
        v_cur_qty := greatest(0, coalesce((v_new_size_map ->> v_size_key)::integer, 0));
        v_next_qty := v_cur_qty - greatest(1, v_size_val::integer);
        if v_next_qty < 0 then
          return jsonb_build_object(
            'ok', false,
            'code', 'INSUFFICIENT_STOCK',
            'productId', v_line.product_id || ' (' || v_size_key || ')',
            'available', v_cur_qty,
            'requested', v_size_val::integer
          );
        end if;
        v_new_size_map := jsonb_set(v_new_size_map, array[v_size_key], to_jsonb(v_next_qty), true);
      end loop;

      select coalesce(sum(greatest(0, val::integer)), 0)::integer
        into v_sum_stock
        from jsonb_each_text(v_new_size_map) as kv(k, val);

      update public.product_stock
        set size_stock = v_new_size_map,
            stock = v_sum_stock,
            updated_at_ms = v_now_ms
        where product_id = v_line.product_id;
    else
      if v_stock_row.stock < v_line.total_qty then
        return jsonb_build_object(
          'ok', false,
          'code', 'INSUFFICIENT_STOCK',
          'productId', v_line.product_id,
          'available', v_stock_row.stock,
          'requested', v_line.total_qty
        );
      end if;

      update public.product_stock
        set stock = greatest(0, stock - v_line.total_qty),
            updated_at_ms = v_now_ms
        where product_id = v_line.product_id;
    end if;
  end loop;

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
  return jsonb_build_object('ok', false, 'code', 'TX_FAILED', 'error', sqlerrm);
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
