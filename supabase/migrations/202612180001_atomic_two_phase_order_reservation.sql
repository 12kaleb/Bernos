-- ---------------------------------------------------------------------------
-- Bernos Migration 0003: Two-Phase Atomic Order Reservation & Full Rollback
-- Guarantees every product, size, and drop waitlist quota is validated before
-- any stock or allocation deduction occurs, and wraps all mutations in a
-- subtransaction so any validation or insertion failure rolls back cleanly.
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
