-- Production return/exchange requests table, per-color variant columns on clothes/product_stock,
-- and atomic stock restore/swap RPC locked strictly to service_role.

create table if not exists public.return_requests (
  id text primary key check (char_length(id) between 1 and 128),
  order_number text not null check (char_length(order_number) between 1 and 64),
  branch_id text not null check (char_length(branch_id) between 1 and 128),
  customer_email text not null check (char_length(customer_email) between 3 and 160),
  customer_name text not null check (char_length(customer_name) between 1 and 120),
  kind text not null check (kind in ('RETURN', 'EXCHANGE')),
  product_id text not null check (product_id ~ '^[a-zA-Z0-9_-]{1,128}$'),
  product_name text not null check (char_length(product_name) between 1 and 160),
  size text not null check (char_length(size) between 1 and 12),
  color_variant_id text,
  color_name text,
  requested_size text check (requested_size is null or char_length(requested_size) between 1 and 12),
  reason text not null check (char_length(reason) between 1 and 280),
  status text not null check (status in ('PENDING', 'APPROVED', 'DECLINED', 'COMPLETED')),
  staff_note text check (staff_note is null or char_length(staff_note) <= 240),
  stock_adjusted_at_ms bigint,
  created_at_ms bigint not null,
  updated_at_ms bigint not null
);

create index if not exists idx_return_requests_branch_created
  on public.return_requests (branch_id, created_at_ms desc);

create index if not exists idx_return_requests_order_number
  on public.return_requests (order_number);

create index if not exists idx_return_requests_open_unique
  on public.return_requests (order_number, product_id, upper(size))
  where status in ('PENDING', 'APPROVED');

alter table public.return_requests enable row level security;
revoke all on public.return_requests from public, anon, authenticated;
grant all on public.return_requests to service_role;

drop policy if exists "return_requests_service_role_only" on public.return_requests;
create policy "return_requests_service_role_only"
  on public.return_requests
  for all
  to service_role
  using (true)
  with check (true);

-- Optional per-color variant metadata on catalog clothes & stock rows.
alter table public.clothes
  add column if not exists color_variants jsonb;

do $$
begin
  if not exists (
    select 1
      from pg_constraint
     where conname = 'clothes_color_variants_array_chk'
       and conrelid = 'public.clothes'::regclass
  ) then
    alter table public.clothes
      add constraint clothes_color_variants_array_chk
      check (
        color_variants is null
        or (
          jsonb_typeof(color_variants) = 'array'
          and jsonb_array_length(color_variants) <= 8
        )
      );
  end if;
end
$$;

alter table public.product_stock
  add column if not exists variant_stock jsonb;

-- Atomically complete a RETURN (restores 1 unit) or EXCHANGE (restores 1 from_size, deducts 1 requested_size)
-- with row-level locks and idempotency via stock_adjusted_at_ms.
create or replace function public.complete_return_request_with_stock_adjust(
  p_return_id text,
  p_staff_note text default null,
  p_allowed_branch_id text default null,
  p_now_ms bigint default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_now bigint := coalesce(p_now_ms, (extract(epoch from clock_timestamp()) * 1000)::bigint);
  v_req public.return_requests%rowtype;
  v_stock public.product_stock%rowtype;
  v_size_stock jsonb;
  v_variant_stock jsonb;
  v_variant_map jsonb;
  v_from_size text;
  v_to_size text;
  v_cur_from integer;
  v_cur_to integer;
  v_cur_variant_from integer;
  v_cur_variant_to integer;
  v_next_total integer;
  v_prev_snapshot jsonb;
  v_next_snapshot jsonb;
begin
  select *
    into v_req
    from public.return_requests
   where id = p_return_id
     for update;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'NOT_FOUND', 'error', 'Return request not found.');
  end if;

  if p_allowed_branch_id is not null and p_allowed_branch_id <> '' and v_req.branch_id <> p_allowed_branch_id then
    return jsonb_build_object('ok', false, 'code', 'FORBIDDEN_BRANCH', 'error', 'Return request belongs to a different branch.');
  end if;

  if v_req.status = 'COMPLETED' then
    return jsonb_build_object('ok', false, 'code', 'ALREADY_COMPLETED', 'error', 'Return request is already completed.');
  end if;

  if v_req.status <> 'APPROVED' then
    return jsonb_build_object('ok', false, 'code', 'INVALID_TRANSITION', 'error', 'Approve the return request before completing it.');
  end if;

  if v_req.stock_adjusted_at_ms is not null then
    return jsonb_build_object('ok', false, 'code', 'ALREADY_ADJUSTED', 'error', 'Stock was already adjusted for this request.');
  end if;

  v_from_size := upper(trim(v_req.size));
  v_to_size := upper(trim(coalesce(v_req.requested_size, '')));

  select *
    into v_stock
    from public.product_stock
   where product_id = v_req.product_id
     for update;

  if found then
    v_prev_snapshot := jsonb_build_object(
      'productId', v_stock.product_id,
      'stock', v_stock.stock,
      'sizeStock', v_stock.size_stock,
      'variantStock', v_stock.variant_stock
    );
    v_size_stock := v_stock.size_stock;
    v_variant_stock := v_stock.variant_stock;

    if v_req.kind = 'EXCHANGE' then
      if v_to_size = '' or v_to_size = v_from_size then
        return jsonb_build_object('ok', false, 'code', 'INVALID_EXCHANGE_SIZE', 'error', 'Invalid exchange replacement size.');
      end if;

      if v_req.color_variant_id is not null and v_variant_stock is not null and v_variant_stock ? v_req.color_variant_id then
        v_variant_map := v_variant_stock -> v_req.color_variant_id;
        v_cur_variant_to := coalesce((v_variant_map ->> v_to_size)::integer, 0);
        if v_cur_variant_to < 1 then
          return jsonb_build_object('ok', false, 'code', 'INSUFFICIENT_STOCK', 'error', format('Replacement size %s (%s) is out of stock.', v_to_size, coalesce(v_req.color_name, v_req.color_variant_id)));
        end if;
        v_cur_variant_from := coalesce((v_variant_map ->> v_from_size)::integer, 0);
        v_variant_map := jsonb_set(v_variant_map, array[v_from_size], to_jsonb(least(100000, v_cur_variant_from + 1)), true);
        v_variant_map := jsonb_set(v_variant_map, array[v_to_size], to_jsonb(greatest(0, v_cur_variant_to - 1)), true);
        v_variant_stock := jsonb_set(v_variant_stock, array[v_req.color_variant_id], v_variant_map, true);
      end if;

      if v_size_stock is not null and jsonb_typeof(v_size_stock) = 'object' then
        v_cur_to := coalesce((v_size_stock ->> v_to_size)::integer, 0);
        if v_cur_to < 1 then
          return jsonb_build_object('ok', false, 'code', 'INSUFFICIENT_STOCK', 'error', format('Replacement size %s is out of stock.', v_to_size));
        end if;
        v_cur_from := coalesce((v_size_stock ->> v_from_size)::integer, 0);
        v_size_stock := jsonb_set(v_size_stock, array[v_from_size], to_jsonb(least(100000, v_cur_from + 1)), true);
        v_size_stock := jsonb_set(v_size_stock, array[v_to_size], to_jsonb(greatest(0, v_cur_to - 1)), true);
        select coalesce(sum((value)::integer), 0) into v_next_total from jsonb_each_text(v_size_stock);
      else
        if v_stock.stock < 1 then
          return jsonb_build_object('ok', false, 'code', 'INSUFFICIENT_STOCK', 'error', format('Replacement size %s is out of stock.', v_to_size));
        end if;
        v_next_total := v_stock.stock;
      end if;
    else
      -- RETURN: restore +1 unit back into inventory
      if v_req.color_variant_id is not null and v_variant_stock is not null and v_variant_stock ? v_req.color_variant_id then
        v_variant_map := v_variant_stock -> v_req.color_variant_id;
        v_cur_variant_from := coalesce((v_variant_map ->> v_from_size)::integer, 0);
        v_variant_map := jsonb_set(v_variant_map, array[v_from_size], to_jsonb(least(100000, v_cur_variant_from + 1)), true);
        v_variant_stock := jsonb_set(v_variant_stock, array[v_req.color_variant_id], v_variant_map, true);
      end if;

      if v_size_stock is not null and jsonb_typeof(v_size_stock) = 'object' then
        v_cur_from := coalesce((v_size_stock ->> v_from_size)::integer, 0);
        v_size_stock := jsonb_set(v_size_stock, array[v_from_size], to_jsonb(least(100000, v_cur_from + 1)), true);
        select coalesce(sum((value)::integer), 0) into v_next_total from jsonb_each_text(v_size_stock);
      else
        v_next_total := least(100000, v_stock.stock + 1);
      end if;
    end if;

    update public.product_stock
       set stock = v_next_total,
           size_stock = v_size_stock,
           variant_stock = v_variant_stock,
           updated_at_ms = v_now
     where product_id = v_req.product_id;

    v_next_snapshot := jsonb_build_object(
      'productId', v_req.product_id,
      'stock', v_next_total,
      'sizeStock', v_size_stock,
      'variantStock', v_variant_stock
    );
  end if;

  update public.return_requests
     set status = 'COMPLETED',
         staff_note = coalesce(p_staff_note, staff_note),
         stock_adjusted_at_ms = v_now,
         updated_at_ms = v_now
   where id = v_req.id
   returning * into v_req;

  return jsonb_build_object(
    'ok', true,
    'request', to_jsonb(v_req),
    'previousStock', v_prev_snapshot,
    'nextStock', v_next_snapshot
  );
end;
$$;

revoke all on function public.complete_return_request_with_stock_adjust(text, text, text, bigint) from public, anon, authenticated;
grant execute on function public.complete_return_request_with_stock_adjust(text, text, text, bigint) to service_role;
