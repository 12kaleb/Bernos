-- pgTAP Row-Level Security & Database Integrity Test Suite
-- Execute unconditionally via `supabase test db` in CI against local Supabase PostgreSQL.

begin;
create extension if not exists pgtap;

select plan(48);

-- Seed verified buyers, unverified user, confusable-name buyer, and branch admin
do $$
declare
  v_alice uuid := '11111111-1111-1111-1111-111111111111';
  v_bob uuid := '22222222-2222-2222-2222-222222222222';
  v_unverified uuid := '33333333-3333-3333-3333-333333333333';
  v_admin_london uuid := '44444444-4444-4444-4444-444444444444';
  v_vip_expired uuid := '55555555-5555-5555-5555-555555555555';
  v_vip_active uuid := '66666666-6666-6666-6666-666666666666';
  v_now_ms bigint := (extract(epoch from clock_timestamp()) * 1000)::bigint;
begin
  insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data)
  values
    (v_alice, 'alice@bernos.test', now(), '{"provider":"email"}'::jsonb, '{"full_name":"Alice Buyer"}'::jsonb),
    (v_bob, 'bob@bernos.test', now(), '{"provider":"email"}'::jsonb, '{"full_name":"Bob Buyer"}'::jsonb),
    (v_unverified, 'unverified@bernos.test', null, '{"provider":"email"}'::jsonb, '{"email_verified":true,"full_name":"Spoofed Unverified"}'::jsonb),
    (v_admin_london, 'london.admin@bernos.test', now(), '{"provider":"email","role":"ADMIN","branchId":"london-shoreditch"}'::jsonb, '{"full_name":"London Admin"}'::jsonb),
    (v_vip_expired, 'expired.vip@bernos.test', now(), '{"provider":"email"}'::jsonb, '{"full_name":"Expired VIP"}'::jsonb),
    (v_vip_active, 'active.vip@bernos.test', now(), '{"provider":"email"}'::jsonb, '{"full_name":"Active VIP"}'::jsonb)
  on conflict (id) do update
    set email_confirmed_at = excluded.email_confirmed_at,
        raw_app_meta_data = excluded.raw_app_meta_data,
        raw_user_meta_data = excluded.raw_user_meta_data;

  -- Set Bob's profile display name to a zero-width confusable staff impersonation string
  update public.profiles
    set display_name = 'Bernos' || chr(8203) || '-Support'
    where id = v_bob;

  insert into public.orders (
    id, order_number, buyer_uid, email, branch_id, status, payment_method, payment_status,
    total_cents, created_at_ms, updated_at_ms, payload
  ) values (
    'ord-addis-1', 'BRN-100001', v_alice::text, 'alice@bernos.test', 'addis-bole',
    'CONFIRMED', 'PAY_CARRIER_AT_ARRIVAL', 'UNPAID_ON_ARRIVAL', 9500, 1700000000000, 1700000000000,
    '{"id":"ord-addis-1","orderNumber":"BRN-100001","buyerUid":"11111111-1111-1111-1111-111111111111","verificationCode":"BRN-SECRET1"}'::jsonb
  )
  on conflict (id) do nothing;

  insert into public.team_members (
    id, email, name, role, status, branch_id, branch_name, added_by, added_by_email, created_at_ms, updated_at_ms
  ) values
    ('staff_addis_bernos_test', 'staff.addis@bernos.test', 'Addis Staff', 'TEAM', 'ACTIVE', 'addis-bole', 'ADDIS BOLE', 'root', 'root@bernos.test', 1700000000000, 1700000000000),
    ('staff_london_bernos_test', 'staff.london@bernos.test', 'London Staff', 'TEAM', 'ACTIVE', 'london-shoreditch', 'LONDON SHOREDITCH', 'root', 'root@bernos.test', 1700000000000, 1700000000000)
  on conflict (id) do nothing;

  insert into public.product_stats (product_id, likes_count, sales_count, revenue_total, last_order_id)
  values ('signature-hoodie', 7, 12, 1140.00, 'ord-addis-1')
  on conflict (product_id) do update
    set likes_count = 7, sales_count = 12, revenue_total = 1140.00, last_order_id = 'ord-addis-1';

  insert into public.exclusive_waitlist (
    id, user_id, email, status, drop_id, invited_at_ms, expires_at_ms, max_units, units_claimed, created_at_ms, updated_at_ms, payload
  ) values
    (
      'wl_expired', v_vip_expired::text, 'expired.vip@bernos.test', 'INVITED',
      'DROP-002', v_now_ms - 7200000, v_now_ms - 60000, 2, 0,
      v_now_ms - 7200000, v_now_ms - 60000,
      jsonb_build_object('userId', v_vip_expired::text, 'status', 'INVITED', 'dropId', 'DROP-002', 'maxUnits', 2, 'unitsClaimed', 0)
    ),
    (
      'wl_active', v_vip_active::text, 'active.vip@bernos.test', 'INVITED',
      'DROP-002', v_now_ms - 60000, v_now_ms + 86400000, 2, 0,
      v_now_ms - 60000, v_now_ms - 60000,
      jsonb_build_object('userId', v_vip_active::text, 'status', 'INVITED', 'dropId', 'DROP-002', 'maxUnits', 2, 'unitsClaimed', 0)
    )
  on conflict (id) do nothing;
end $$;

-- 1-2: Unverified user spoofing user_metadata.email_verified=true cannot pass is_bernos_verified_user() or insert review
set local role authenticated;
select set_config('request.jwt.claims', json_build_object(
  'sub', '33333333-3333-3333-3333-333333333333',
  'email', 'unverified@bernos.test',
  'user_metadata', json_build_object('email_verified', true)
)::text, true);

select is(public.is_bernos_verified_user(), false, 'Unverified user with spoofed user_metadata.email_verified fails is_bernos_verified_user()');
select throws_ok(
  $$insert into public.product_reviews (id, product_id, user_id, user_name, rating, comment)
    values ('signature-hoodie__unverified', 'signature-hoodie', '33333333-3333-3333-3333-333333333333', 'Spoofed', 5, 'Should fail')$$,
  '42501',
  null,
  'Unverified user cannot insert into product_reviews via RLS'
);

-- 3-5: Verified user Alice review derives user_name + is_staff=false server-side & keeps immutable columns on UPDATE
select set_config('request.jwt.claims', json_build_object(
  'sub', '11111111-1111-1111-1111-111111111111',
  'email', 'alice@bernos.test'
)::text, true);

select is(public.is_bernos_verified_user(), true, 'Confirmed user passes is_bernos_verified_user()');

insert into public.product_reviews (id, product_id, user_id, user_name, is_staff, rating, comment)
values ('signature-hoodie__alice', 'signature-hoodie', '11111111-1111-1111-1111-111111111111', 'Bernos Team Official', true, 5, 'Heavyweight fleece!');

select is(
  (select user_name || '|' || is_staff::text from public.product_reviews where id = 'signature-hoodie__alice'),
  'Alice Buyer|false',
  'Customer review sets user_name from profile and forces is_staff=false regardless of payload'
);

update public.product_reviews
  set user_name = 'Bernos Team Official', is_staff = true, product_id = 'everyday-tee', comment = 'Updated note'
  where id = 'signature-hoodie__alice';

select is(
  (select user_name || '|' || is_staff::text || '|' || product_id || '|' || comment from public.product_reviews where id = 'signature-hoodie__alice'),
  'Alice Buyer|false|signature-hoodie|Updated note',
  'Review UPDATE preserves immutable author, is_staff, and product_id columns'
);

-- 6: Confusable zero-width staff impersonation display_name is stripped/blocked; Bob remains non-staff
select set_config('request.jwt.claims', json_build_object(
  'sub', '22222222-2222-2222-2222-222222222222',
  'email', 'bob@bernos.test'
)::text, true);

insert into public.product_reviews (id, product_id, user_id, user_name, is_staff, rating, comment)
values ('signature-hoodie__bob', 'signature-hoodie', '22222222-2222-2222-2222-222222222222', 'Anything', true, 4, 'Clean stitching.');

select is(
  (select user_name || '|' || is_staff::text from public.product_reviews where id = 'signature-hoodie__bob'),
  'Bernos Member|false',
  'Zero-width & hyphenated Bernos Support profile name is normalized and blocked for non-staff'
);

-- 7: Authoritative team/admin reviewer gets is_staff=true from auth.users metadata / team_members
select set_config('request.jwt.claims', json_build_object(
  'sub', '44444444-4444-4444-4444-444444444444',
  'email', 'london.admin@bernos.test',
  'app_metadata', json_build_object('role', 'ADMIN', 'branchId', 'london-shoreditch')
)::text, true);

insert into public.product_reviews (id, product_id, user_id, user_name, is_staff, rating, comment)
values ('signature-hoodie__london_admin', 'signature-hoodie', '44444444-4444-4444-4444-444444444444', 'Ignored', false, 5, 'Official QC pass.');

select is(
  (select user_name || '|' || is_staff::text from public.product_reviews where id = 'signature-hoodie__london_admin'),
  'London Admin|true',
  'Verified staff member review derives is_staff=true authoritatively on the server'
);

-- 8-12: Cross-user isolation, product_likes FK, & product_stats view protections
select set_config('request.jwt.claims', json_build_object(
  'sub', '22222222-2222-2222-2222-222222222222',
  'email', 'bob@bernos.test'
)::text, true);

select is(
  (select count(*)::integer from public.orders where id = 'ord-addis-1'),
  0,
  'Customer Bob cannot read Alice order'
);

select throws_ok(
  $$insert into public.product_likes (id, product_id, user_id)
    values ('fake-sku__bob', 'fake-nonexistent-sku', '22222222-2222-2222-2222-222222222222')$$,
  '23503',
  null,
  'FK constraint blocks likes on invented product IDs'
);

select is(
  (select count(*)::integer from public.product_stats),
  0,
  'Shopper cannot select revenue/sales directly from product_stats'
);
select is(
  (select likes_count from public.product_public_stats where product_id = 'signature-hoodie'),
  7,
  'Shopper can read likes_count from public product_public_stats view'
);

reset role;
select is(
  (select array_agg(column_name::text order by column_name::text)
   from information_schema.columns
   where table_schema = 'public' and table_name = 'product_public_stats'),
  array['likes_count', 'product_id', 'updated_at'],
  'product_public_stats view exposes strictly product_id, likes_count, updated_at'
);

-- 13-17: Branch admin scoping & API-only catalog write lock (#2, #5)
set local role authenticated;
select set_config('request.jwt.claims', json_build_object(
  'sub', '44444444-4444-4444-4444-444444444444',
  'email', 'london.admin@bernos.test',
  'app_metadata', json_build_object('role', 'ADMIN', 'branchId', 'london-shoreditch')
)::text, true);

select is(
  (select count(*)::integer from public.orders where id = 'ord-addis-1'),
  0,
  'Branch Admin cannot read Addis orders directly through Supabase SDK'
);
select is(
  (select count(*)::integer from public.team_members where email = 'staff.addis@bernos.test'),
  0,
  'London Branch Admin cannot read Addis staff rows'
);
select is(
  (select count(*)::integer from public.team_members where email = 'staff.london@bernos.test'),
  1,
  'London Branch Admin can read London staff rows'
);
select throws_ok(
  $$insert into public.clothes (
      id, sku, name, price_cents, specs, image, gallery_images, category, sizes, status
    ) values (
      'direct-client-cloth', '998', 'DIRECT CLIENT CLOTH', 5000, 'Specs', '/images/product-tee.png',
      '[]'::jsonb, 'TOPS', '["M"]'::jsonb, 'PUBLISHED'
    )$$,
  '42501',
  null,
  'Authenticated Branch Admin cannot write directly to public.clothes (must go through Express API)'
);
select throws_ok(
  $$insert into public.styled_fits (
      id, code, name, status
    ) values (
      'direct-client-fit', 'FIT-99', 'DIRECT CLIENT FIT', 'PUBLISHED'
    )$$,
  '42501',
  null,
  'Authenticated Branch Admin cannot write directly to public.styled_fits (must go through Express API)'
);

-- 18-26: Catalog CHECK constraint, atomic stock RPC, and strict drop allocation lifecycle
reset role;
select throws_ok(
  $$insert into public.clothes (
      id, sku, name, price_cents, specs, image, gallery_images, category, sizes, status
    ) values (
      'bad-gallery', '999', 'BAD GALLERY', 5000, 'Specs', '/images/product-tee.png',
      '["a","b","c","d"]'::jsonb, 'TOPS', '["M"]'::jsonb, 'PUBLISHED'
    )$$,
  '23514',
  null,
  'CHECK constraint enforces max 3 extra gallery images on public.clothes'
);

select is(
  (select (public.reserve_stock_and_insert_order(
    'pgtap-idem-1',
    'cod',
    'COMPLETED',
    '{"id":"ord-pgtap-1","orderNumber":"BRN-PGTAP1","buyerUid":"11111111-1111-1111-1111-111111111111","email":"alice@bernos.test","branchId":"addis-bole","status":"CONFIRMED","paymentMethod":"PAY_CARRIER_AT_ARRIVAL","paymentStatus":"UNPAID_ON_ARRIVAL","totalCents":9500,"createdAtMs":1700000000000,"updatedAtMs":1700000000000}'::jsonb,
    '[{"product_id":"signature-hoodie","size":"L","quantity":2}]'::jsonb
  ) ->> 'ok')::boolean),
  true,
  'Atomic RPC reserve_stock_and_insert_order reserves stock and inserts order in one transaction'
);

select is(
  (select stock from public.product_stock where product_id = 'signature-hoodie'),
  22,
  'Atomic RPC decremented product_stock accurately'
);

-- 21: Uninvited user exclusive claim fails atomically
select is(
  (select public.reserve_stock_and_insert_order(
    'pgtap-idem-uninvited',
    'cod',
    'COMPLETED',
    '{"id":"ord-pgtap-uninvited","orderNumber":"BRN-PGTAP2","buyerUid":"22222222-2222-2222-2222-222222222222","email":"bob@bernos.test","branchId":"addis-bole","status":"CONFIRMED","paymentMethod":"PAY_CARRIER_AT_ARRIVAL","paymentStatus":"UNPAID_ON_ARRIVAL","totalCents":9500}'::jsonb,
    '[{"product_id":"signature-hoodie","size":"L","quantity":1}]'::jsonb,
    '[]'::jsonb,
    null,
    '{"userId":"22222222-2222-2222-2222-222222222222","dropId":"DROP-002","units":1}'::jsonb
  ) ->> 'code'),
  'EXCLUSIVE_ACCESS_REQUIRED',
  'Exclusive claim fails closed when user lacks INVITED allocation'
);

-- 22: Expired invite fails atomically
select is(
  (select public.reserve_stock_and_insert_order(
    'pgtap-idem-expired',
    'cod',
    'COMPLETED',
    '{"id":"ord-pgtap-expired","orderNumber":"BRN-PGTAP3","buyerUid":"55555555-5555-5555-5555-555555555555","email":"expired.vip@bernos.test","branchId":"addis-bole","status":"CONFIRMED","paymentMethod":"PAY_CARRIER_AT_ARRIVAL","paymentStatus":"UNPAID_ON_ARRIVAL","totalCents":9500}'::jsonb,
    '[{"product_id":"signature-hoodie","size":"L","quantity":1}]'::jsonb,
    '[]'::jsonb,
    null,
    '{"userId":"55555555-5555-5555-5555-555555555555","dropId":"DROP-002","units":1}'::jsonb
  ) ->> 'code'),
  'EXCLUSIVE_INVITE_EXPIRED',
  'Expired exclusive waitlist allocation cannot check out'
);

-- 23-24: Active invite reserves 1 of 2 allocation units & increments units_claimed
select is(
  (select (public.reserve_stock_and_insert_order(
    'pgtap-idem-active-1',
    'cod',
    'COMPLETED',
    '{"id":"ord-pgtap-active-1","orderNumber":"BRN-PGTAP4","buyerUid":"66666666-6666-6666-6666-666666666666","email":"active.vip@bernos.test","branchId":"addis-bole","status":"CONFIRMED","paymentMethod":"PAY_CARRIER_AT_ARRIVAL","paymentStatus":"UNPAID_ON_ARRIVAL","totalCents":9500,"items":[{"productId":"signature-hoodie","size":"L","quantity":1}],"exclusiveClaim":{"userId":"66666666-6666-6666-6666-666666666666","dropId":"DROP-002","units":1}}'::jsonb,
    '[{"product_id":"signature-hoodie","size":"L","quantity":1}]'::jsonb,
    '[]'::jsonb,
    null,
    '{"userId":"66666666-6666-6666-6666-666666666666","dropId":"DROP-002","units":1}'::jsonb
  ) ->> 'ok')::boolean),
  true,
  'Active drop invite checks out within remaining unit allocation'
);

select is(
  (select units_claimed from public.exclusive_waitlist where user_id = '66666666-6666-6666-6666-666666666666'),
  1,
  'Atomic RPC increments exclusive_waitlist.units_claimed accurately'
);

-- 25: Over-quota request fails atomically
select is(
  (select public.reserve_stock_and_insert_order(
    'pgtap-idem-active-over',
    'cod',
    'COMPLETED',
    '{"id":"ord-pgtap-active-over","orderNumber":"BRN-PGTAP5","buyerUid":"66666666-6666-6666-6666-666666666666","email":"active.vip@bernos.test","branchId":"addis-bole","status":"CONFIRMED","paymentMethod":"PAY_CARRIER_AT_ARRIVAL","paymentStatus":"UNPAID_ON_ARRIVAL","totalCents":19000}'::jsonb,
    '[{"product_id":"signature-hoodie","size":"L","quantity":2}]'::jsonb,
    '[]'::jsonb,
    null,
    '{"userId":"66666666-6666-6666-6666-666666666666","dropId":"DROP-002","units":2}'::jsonb
  ) ->> 'code'),
  'EXCLUSIVE_ALLOCATION_EXHAUSTED',
  'Request exceeding remaining max_units allocation is rejected atomically'
);

-- 26-27: Cancelling claimed order restores both stock and units_claimed (verified in subsequent statement snapshot)
select is(
  (select (public.restore_stock_and_cancel_order(
    'ord-pgtap-active-1',
    'UNPAID_ON_ARRIVAL',
    'root@bernos.test',
    'pgTAP cancel restore test'
  ) ->> 'ok')::boolean),
  true,
  'restore_stock_and_cancel_order cancels claimed order cleanly'
);

select is(
  (select
    (select units_claimed from public.exclusive_waitlist where user_id = '66666666-6666-6666-6666-666666666666') = 0
    and (select stock from public.product_stock where product_id = 'signature-hoodie') = 22
  ),
  true,
  'restore_stock_and_cancel_order restores both product_stock and exclusive_waitlist.units_claimed cleanly'
);

-- 28-34: Multi-product, size-level, exclusive claim, and insertion-failure rollback guarantees
do $$
begin
  insert into public.product_stock (product_id, stock, size_stock, updated_at_ms)
  values
    ('everyday-tee', 2, null, 0),
    ('utility-cargo', 5, '{"28": 4, "30": 1}'::jsonb, 0)
  on conflict (product_id) do update
    set stock = excluded.stock,
        size_stock = excluded.size_stock,
        updated_at_ms = excluded.updated_at_ms;
end $$;

-- 28-29: First product (signature-hoodie, 22 avail) + second product valid size ("28") & insufficient size ("30")
select is(
  (select public.reserve_stock_and_insert_order(
    'pgtap-idem-multi-size-fail',
    'cod',
    'COMPLETED',
    '{"id":"ord-pgtap-multi-size-fail","orderNumber":"BRN-PGTAP-MS1","buyerUid":"66666666-6666-6666-6666-666666666666","email":"active.vip@bernos.test","branchId":"addis-bole","status":"CONFIRMED","paymentMethod":"PAY_CARRIER_AT_ARRIVAL","paymentStatus":"UNPAID_ON_ARRIVAL","totalCents":41000}'::jsonb,
    '[{"product_id":"signature-hoodie","size":"L","quantity":2},{"product_id":"utility-cargo","size":"28","quantity":2},{"product_id":"utility-cargo","size":"30","quantity":2}]'::jsonb,
    '[]'::jsonb,
    null,
    '{"userId":"66666666-6666-6666-6666-666666666666","dropId":"DROP-002","units":2}'::jsonb
  ) ->> 'code'),
  'INSUFFICIENT_STOCK',
  'Two-product order with sufficient first SKU and insufficient second SKU size rejects with INSUFFICIENT_STOCK'
);

select is(
  (select
    (select stock from public.product_stock where product_id = 'signature-hoodie') = 22
    and (select stock from public.product_stock where product_id = 'utility-cargo') = 5
    and (select (size_stock ->> '28')::integer from public.product_stock where product_id = 'utility-cargo') = 4
    and (select (size_stock ->> '30')::integer from public.product_stock where product_id = 'utility-cargo') = 1
    and (select units_claimed from public.exclusive_waitlist where user_id = '66666666-6666-6666-6666-666666666666') = 0
    and not exists (select 1 from public.orders where id = 'ord-pgtap-multi-size-fail')
  ),
  true,
  'Multi-product size failure leaves first product, second product sizes, exclusive claim, and orders unchanged'
);

-- 30-31: Two-product scalar stock failure: first product (everyday-tee, 2 avail) sufficient, second (signature-hoodie, 22 avail) insufficient
select is(
  (select public.reserve_stock_and_insert_order(
    'pgtap-idem-multi-scalar-fail',
    'cod',
    'COMPLETED',
    '{"id":"ord-pgtap-multi-scalar-fail","orderNumber":"BRN-PGTAP-MS2","buyerUid":"11111111-1111-1111-1111-111111111111","email":"alice@bernos.test","branchId":"addis-bole","status":"CONFIRMED","paymentMethod":"PAY_CARRIER_AT_ARRIVAL","paymentStatus":"UNPAID_ON_ARRIVAL","totalCents":289500}'::jsonb,
    '[{"product_id":"everyday-tee","size":"M","quantity":1},{"product_id":"signature-hoodie","size":"L","quantity":30}]'::jsonb
  ) ->> 'code'),
  'INSUFFICIENT_STOCK',
  'Two-product order where first SKU has sufficient stock and second SKU lacks stock returns INSUFFICIENT_STOCK'
);

select is(
  (select
    (select stock from public.product_stock where product_id = 'everyday-tee') = 2
    and (select stock from public.product_stock where product_id = 'signature-hoodie') = 22
    and not exists (select 1 from public.orders where id = 'ord-pgtap-multi-scalar-fail')
  ),
  true,
  'Neither product stock changes when the second product fails availability validation'
);

-- 32-33: DB insertion failure (duplicate order_number unique constraint) rolls back all stock and waitlist deductions
select is(
  (select public.reserve_stock_and_insert_order(
    'pgtap-idem-tx-rollback',
    'cod',
    'COMPLETED',
    '{"id":"ord-pgtap-tx-rollback","orderNumber":"BRN-PGTAP1","buyerUid":"66666666-6666-6666-6666-666666666666","email":"active.vip@bernos.test","branchId":"addis-bole","status":"CONFIRMED","paymentMethod":"PAY_CARRIER_AT_ARRIVAL","paymentStatus":"UNPAID_ON_ARRIVAL","totalCents":23500}'::jsonb,
    '[{"product_id":"signature-hoodie","size":"L","quantity":2},{"product_id":"everyday-tee","size":"M","quantity":1}]'::jsonb,
    '[]'::jsonb,
    null,
    '{"userId":"66666666-6666-6666-6666-666666666666","dropId":"DROP-002","units":2}'::jsonb
  ) ->> 'code'),
  'TX_FAILED',
  'Order insertion constraint failure returns TX_FAILED'
);

select is(
  (select
    (select stock from public.product_stock where product_id = 'signature-hoodie') = 22
    and (select stock from public.product_stock where product_id = 'everyday-tee') = 2
    and (select units_claimed from public.exclusive_waitlist where user_id = '66666666-6666-6666-6666-666666666666') = 0
    and not exists (select 1 from public.orders where id = 'ord-pgtap-tx-rollback')
    and not exists (select 1 from public.idempotency_keys where key = 'pgtap-idem-tx-rollback')
  ),
  true,
  'Failed order insertion rolls back both product stock rows, exclusive claim, and idempotency key'
);

-- 34-35: Valid two-product order with exclusive claim commits all stock and allocation updates together (verified in subsequent statement snapshot)
select is(
  (select (public.reserve_stock_and_insert_order(
    'pgtap-idem-multi-ok',
    'cod',
    'COMPLETED',
    '{"id":"ord-pgtap-multi-ok","orderNumber":"BRN-PGTAP-OK1","buyerUid":"66666666-6666-6666-6666-666666666666","email":"active.vip@bernos.test","branchId":"addis-bole","status":"CONFIRMED","paymentMethod":"PAY_CARRIER_AT_ARRIVAL","paymentStatus":"UNPAID_ON_ARRIVAL","totalCents":23500}'::jsonb,
    '[{"product_id":"signature-hoodie","size":"L","quantity":2},{"product_id":"everyday-tee","size":"M","quantity":1}]'::jsonb,
    '[]'::jsonb,
    null,
    '{"userId":"66666666-6666-6666-6666-666666666666","dropId":"DROP-002","units":2}'::jsonb
  ) ->> 'ok')::boolean),
  true,
  'Valid multi-product order with exclusive claim succeeds'
);

select is(
  (select
    (select stock from public.product_stock where product_id = 'signature-hoodie') = 20
    and (select stock from public.product_stock where product_id = 'everyday-tee') = 1
    and (select units_claimed from public.exclusive_waitlist where user_id = '66666666-6666-6666-6666-666666666666') = 2
    and exists (select 1 from public.orders where id = 'ord-pgtap-multi-ok')
  ),
  true,
  'Valid multi-product order with exclusive claim decrements all SKUs and updates units_claimed atomically'
);

-- 36-41: promo_codes and restock_alerts RLS isolation + atomic RPCs
reset role;
insert into public.promo_codes (
  code, label, type, value, min_subtotal_cents, max_uses, used_count, active, created_by, created_at_ms, updated_at_ms
) values (
  'PGTAP10', 'pgTAP Promo', 'PERCENT', 10, 0, 1, 0, true, 'root@bernos.test', 1700000000000, 1700000000000
) on conflict (code) do nothing;

insert into public.restock_alerts (
  id, product_id, product_name, size, email, created_at_ms
) values (
  'rst-pgtap-1', 'signature-hoodie', 'SIGNATURE HOODIE', 'L', 'notify@bernos.test', 1700000000000
) on conflict (id) do nothing;

set local role authenticated;
select set_config('request.jwt.claims', json_build_object(
  'sub', '11111111-1111-1111-1111-111111111111',
  'email', 'alice@bernos.test'
)::text, true);

select throws_ok(
  $$select * from public.promo_codes$$,
  '42501',
  null,
  'Authenticated shoppers cannot directly read promo_codes table'
);

select throws_ok(
  $$select * from public.restock_alerts$$,
  '42501',
  null,
  'Authenticated shoppers cannot directly read restock_alerts table (protects shopper emails)'
);

select throws_ok(
  $$select public.increment_promo_usage('PGTAP10', 1700000000001)$$,
  '42501',
  null,
  'Authenticated shoppers cannot invoke increment_promo_usage RPC'
);

reset role;
select is(
  (select (public.increment_promo_usage('PGTAP10', 1700000000001) ->> 'ok')::boolean),
  true,
  'increment_promo_usage atomically increments an active promo within max_uses'
);

select is(
  (select (public.increment_promo_usage('PGTAP10', 1700000000002) ->> 'ok')::boolean),
  false,
  'increment_promo_usage refuses to exceed max_uses'
);

select is(
  (select
    (select count(*) from public.claim_restock_alerts_for_notify('signature-hoodie', array['L'], 1700000000003)) = 1
    and (select count(*) from public.claim_restock_alerts_for_notify('signature-hoodie', array['L'], 1700000000004)) = 0
  ),
  true,
  'claim_restock_alerts_for_notify claims matching alerts exactly once'
);

-- 42-48: return_requests RLS isolation, atomic stock restore/swap RPC, and color_variants constraint
reset role;
insert into public.product_stock (product_id, stock, size_stock, updated_at_ms)
values ('box-fit-longsleeve', 4, '{"S": 1, "M": 3, "L": 0}'::jsonb, 1700000000000)
on conflict (product_id) do update
  set stock = 4, size_stock = '{"S": 1, "M": 3, "L": 0}'::jsonb;

insert into public.return_requests (
  id, order_number, branch_id, customer_email, customer_name, kind,
  product_id, product_name, size, reason, status, created_at_ms, updated_at_ms
) values
  ('ret-pgtap-1', 'BRN-PGTAP1', 'addis-bole', 'alice@bernos.test', 'Alice', 'RETURN',
   'box-fit-longsleeve', 'BOX FIT LONGSLEEVE', 'S', 'Too boxy', 'APPROVED', 1700000000000, 1700000000000),
  ('ret-pgtap-2', 'BRN-PGTAP2', 'addis-bole', 'alice@bernos.test', 'Alice', 'EXCHANGE',
   'box-fit-longsleeve', 'BOX FIT LONGSLEEVE', 'S', 'Need medium', 'APPROVED', 1700000000001, 1700000000001),
  ('ret-pgtap-3', 'BRN-PGTAP3', 'addis-bole', 'alice@bernos.test', 'Alice', 'EXCHANGE',
   'box-fit-longsleeve', 'BOX FIT LONGSLEEVE', 'S', 'Need large', 'APPROVED', 1700000000002, 1700000000002)
on conflict (id) do nothing;

update public.return_requests set requested_size = 'M' where id = 'ret-pgtap-2';
update public.return_requests set requested_size = 'L' where id = 'ret-pgtap-3';

set local role authenticated;
select set_config('request.jwt.claims', json_build_object(
  'sub', '11111111-1111-1111-1111-111111111111',
  'email', 'alice@bernos.test'
)::text, true);

select throws_ok(
  $$select * from public.return_requests$$,
  '42501',
  null,
  'Authenticated shoppers cannot directly read return_requests table'
);

select throws_ok(
  $$select public.complete_return_request_with_stock_adjust('ret-pgtap-1')$$,
  '42501',
  null,
  'Authenticated shoppers cannot invoke complete_return_request_with_stock_adjust RPC'
);

reset role;
-- RPC return payload is asserted in the calling statement; persisted product_stock rows are verified in subsequent statement snapshots.
select is(
  (with r as materialized (
     select public.complete_return_request_with_stock_adjust('ret-pgtap-1', 'Received at counter', null, 1700000001000) as res
   )
   select
     (res ->> 'ok')::boolean
     and (res #>> '{nextStock,sizeStock,S}')::integer = 2
     and (res #>> '{nextStock,stock}')::integer = 5
   from r),
  true,
  'Completing an APPROVED return restores 1 unit to size_stock and total stock'
);

select is(
  (select
    (public.complete_return_request_with_stock_adjust('ret-pgtap-1', 'Retry', null, 1700000001001) ->> 'code') = 'ALREADY_COMPLETED'
    and (select (size_stock ->> 'S')::integer from public.product_stock where product_id = 'box-fit-longsleeve') = 2
    and (select stock from public.product_stock where product_id = 'box-fit-longsleeve') = 5
  ),
  true,
  'Completing the same return request twice refuses double-restock'
);

select is(
  (with r as materialized (
     select public.complete_return_request_with_stock_adjust('ret-pgtap-2', 'Swapped', null, 1700000001002) as res
   )
   select
     (res ->> 'ok')::boolean
     and (res #>> '{nextStock,sizeStock,S}')::integer = 3
     and (res #>> '{nextStock,sizeStock,M}')::integer = 2
     and (res #>> '{nextStock,stock}')::integer = 5
   from r),
  true,
  'Completing an APPROVED exchange atomically restores from_size and deducts requested_size'
);

select is(
  (select
    (public.complete_return_request_with_stock_adjust('ret-pgtap-3', 'No L left', null, 1700000001003) ->> 'code') = 'INSUFFICIENT_STOCK'
    and (select status from public.return_requests where id = 'ret-pgtap-3') = 'APPROVED'
    and (select (size_stock ->> 'S')::integer from public.product_stock where product_id = 'box-fit-longsleeve') = 3
    and (select (size_stock ->> 'M')::integer from public.product_stock where product_id = 'box-fit-longsleeve') = 2
    and (select stock from public.product_stock where product_id = 'box-fit-longsleeve') = 5
  ),
  true,
  'Exchange into out-of-stock size fails with INSUFFICIENT_STOCK and leaves request APPROVED and stock untouched'
);

select throws_ok(
  $$update public.clothes set color_variants = '{"bad":true}'::jsonb where id = 'signature-hoodie'$$,
  '23514',
  null,
  'clothes.color_variants check constraint rejects non-array payloads'
);

select * from finish();
rollback;

