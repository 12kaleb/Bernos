import fs from 'node:fs';
import path from 'node:path';
import { after, before, beforeEach, describe, it } from 'node:test';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';

const PROJECT_ID = 'demo-bernos-rules';

let testEnv: RulesTestEnvironment;

function memberKey(email: string): string {
  return email.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '_');
}

function validClothPayload(id: string, createdBy: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    sku: '901',
    name: 'ARCHIVE SHELL JACKET',
    price: '$140',
    specs: '420GSM TECH COTTON / RELAXED',
    image: '/images/opt/signature-hoodie-480w.webp',
    alt: 'Archive shell jacket product view',
    category: 'OUTERWEAR',
    sizes: ['S', 'M', 'L'],
    description: 'Structured heavyweight outer shell tailored for studio drops.',
    fabric: '100% heavy combed technical cotton',
    fit: 'Relaxed cropped cut',
    fitProfile: 'RELAXED',
    modelNote: 'Model wears size L for relaxed studio proportion.',
    craftDetails: ['Double-needle seam finish'],
    colorway: 'CHARCOAL',
    care: 'Cold wash, flat dry',
    silhouette: 'overshirt',
    stock: 20,
    visualTone: { base: '#18181b', shade: '#09090b', accent: '#f4f4f5' },
    status: 'PUBLISHED',
    createdBy,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    ...overrides,
  };
}

function validOrderPayload(
  id: string,
  buyerUid: string,
  verificationCode: string,
  overrides: Record<string, unknown> = {}
) {
  return {
    id,
    orderNumber: 'BRN-849201',
    buyerUid,
    customerName: 'Selam Bekele',
    email: 'selam@bernos.test',
    shippingAddress: 'Bole Road Studio Quarter, Addis Ababa',
    fulfillmentType: 'PICKUP',
    branchId: 'addis-bole',
    branchName: 'ADDIS ABABA · BOLE FLAGSHIP',
    paymentMethod: 'PAYPAL_BRAINTREE',
    paymentStatus: 'PENDING_BRAINTREE',
    braintreeTransactionId: 'bt_tx_001',
    verificationCode,
    itemCount: 1,
    subtotal: 95,
    bundleDiscount: 0,
    shipping: 0,
    total: 95,
    items: [{ productId: 'signature-hoodie', size: 'L', quantity: 1, lineTotal: 95 }],
    status: 'CONFIRMED',
    createdAt: serverTimestamp(),
    ...overrides,
  };
}

describe('Bernos Firestore Security Rules (Emulator Dirty Dozen + RBAC Matrix)', () => {
  before(async () => {
    const rules = fs.readFileSync(path.resolve(process.cwd(), 'backend', 'firestore.rules'), 'utf8');
    testEnv = await initializeTestEnvironment({
      projectId: PROJECT_ID,
      firestore: {
        rules,
        host: '127.0.0.1',
        port: 8080,
      },
    });
  });

  after(async () => {
    if (testEnv) {
      await testEnv.cleanup();
    }
  });

  beforeEach(async () => {
    await testEnv.clearFirestore();
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      const now = Timestamp.now();

      // Trusted Root Admin doc (/admins/root-uid)
      await setDoc(doc(db, 'admins', 'root-uid'), {
        uid: 'root-uid',
        email: 'root@bernos.test',
        role: 'ROOT_ADMIN',
      });

      // Verified customer profiles u1 and u2
      await setDoc(doc(db, 'users', 'u1'), {
        uid: 'u1',
        displayName: 'Customer One',
        email: 'u1@bernos.test',
        createdAt: now,
        updatedAt: now,
      });
      await setDoc(doc(db, 'users', 'u2'), {
        uid: 'u2',
        displayName: 'Customer Two',
        email: 'u2@bernos.test',
        createdAt: now,
        updatedAt: now,
      });

      // Branch Admin for London Shoreditch
      const londonAdminEmail = 'london-admin@bernos.test';
      await setDoc(doc(db, 'teamMembers', memberKey(londonAdminEmail)), {
        id: memberKey(londonAdminEmail),
        email: londonAdminEmail,
        name: 'London Lead',
        role: 'ADMIN',
        branchId: 'london-shoreditch',
        branchName: 'LONDON SHOREDITCH STUDIO',
        status: 'ACTIVE',
        addedBy: 'root-uid',
        addedByEmail: 'root@bernos.test',
        createdAt: now,
        updatedAt: now,
      });

      // Active Team member for Addis Bole
      const addisTeamEmail = 'addis-staff+shift@bernos.test';
      await setDoc(doc(db, 'teamMembers', memberKey(addisTeamEmail)), {
        id: memberKey(addisTeamEmail),
        email: addisTeamEmail,
        name: 'Addis Staff',
        role: 'TEAM',
        branchId: 'addis-bole',
        branchName: 'ADDIS ABABA BOLE FLAGSHIP',
        status: 'ACTIVE',
        addedBy: 'root-uid',
        addedByEmail: 'root@bernos.test',
        createdAt: now,
        updatedAt: now,
      });

      // Paused Team member (must be blocked)
      const pausedEmail = 'paused-staff@bernos.test';
      await setDoc(doc(db, 'teamMembers', memberKey(pausedEmail)), {
        id: memberKey(pausedEmail),
        email: pausedEmail,
        name: 'Paused Staff',
        role: 'TEAM',
        branchId: 'addis-bole',
        branchName: 'ADDIS ABABA BOLE FLAGSHIP',
        status: 'PAUSED',
        addedBy: 'root-uid',
        addedByEmail: 'root@bernos.test',
        createdAt: now,
        updatedAt: now,
      });

      // Product + initial productStats
      await setDoc(doc(db, 'clothes', 'signature-hoodie'), {
        id: 'signature-hoodie',
        sku: '001',
        name: 'SIGNATURE HOODIE',
        price: '$95',
        specs: '460GSM FLEECE / BOXY',
        image: '/images/opt/signature-hoodie-480w.webp',
        alt: 'Signature hoodie',
        category: 'OUTERWEAR',
        sizes: ['S', 'M', 'L', 'XL'],
        description: 'Heavyweight studio hoodie crafted in signature fleece.',
        fabric: '100% cotton 460GSM fleece',
        fit: 'Boxy cropped',
        fitProfile: 'BOXY',
        modelNote: 'Model is 182cm wearing L.',
        craftDetails: ['Double lined hood'],
        colorway: 'ONYX',
        care: 'Cold gentle wash',
        silhouette: 'pullover-hoodie',
        stock: 25,
        visualTone: { base: '#111111', shade: '#000000', accent: '#ffffff' },
        status: 'PUBLISHED',
        createdBy: 'root-uid',
        createdAt: now,
        updatedAt: now,
      });

      await setDoc(doc(db, 'productStats', 'signature-hoodie'), {
        productId: 'signature-hoodie',
        likesCount: 2,
        salesCount: 1,
        revenueTotal: 95,
        stockOverride: 25,
        updatedAt: now,
      });

      // Seed orders across branches
      await setDoc(doc(db, 'orders', 'ord-u1-addis'), {
        id: 'ord-u1-addis',
        orderNumber: 'BRN-112233',
        buyerUid: 'u1',
        customerName: 'Customer One',
        email: 'u1@bernos.test',
        shippingAddress: 'Bole Atlas Street 4, Addis',
        fulfillmentType: 'PICKUP',
        branchId: 'addis-bole',
        branchName: 'ADDIS ABABA BOLE',
        paymentMethod: 'PAYPAL_BRAINTREE',
        paymentStatus: 'PAID',
        braintreeTransactionId: 'bt_seed_1',
        verificationCode: 'VRF-884422',
        itemCount: 1,
        subtotal: 95,
        bundleDiscount: 0,
        shipping: 0,
        total: 95,
        items: [{ productId: 'signature-hoodie', size: 'L', quantity: 1, lineTotal: 95 }],
        status: 'CONFIRMED',
        createdAt: now,
      });

      await setDoc(doc(db, 'orders', 'ord-u2-london'), {
        id: 'ord-u2-london',
        orderNumber: 'BRN-445566',
        buyerUid: 'u2',
        customerName: 'Customer Two',
        email: 'u2@bernos.test',
        shippingAddress: '12 Redchurch St, London E2',
        fulfillmentType: 'DELIVERY',
        branchId: 'london-shoreditch',
        branchName: 'LONDON SHOREDITCH',
        paymentMethod: 'PAY_CARRIER_AT_ARRIVAL',
        paymentStatus: 'UNPAID_ON_ARRIVAL',
        verificationCode: 'VRF-991100',
        itemCount: 1,
        subtotal: 95,
        bundleDiscount: 0,
        shipping: 0,
        total: 95,
        items: [{ productId: 'signature-hoodie', size: 'M', quantity: 1, lineTotal: 95 }],
        status: 'CONFIRMED',
        createdAt: now,
      });
    });
  });

  it('Dirty Dozen #1–#4: denies unauthenticated, unverified, cross-user PII reads, and directory enumeration', async () => {
    const anonDb = testEnv.unauthenticatedContext().firestore();
    const unverifiedDb = testEnv
      .authenticatedContext('u1', { email: 'u1@bernos.test', email_verified: false })
      .firestore();
    const u2Db = testEnv
      .authenticatedContext('u2', { email: 'u2@bernos.test', email_verified: true })
      .firestore();

    // #1 Unauthenticated writes
    await assertFails(
      setDoc(doc(anonDb, 'users', 'u1', 'savedFits', 'fit1'), {
        id: 'fit1',
        ownerId: 'u1',
        name: 'Fit',
        gender: 'MEN',
        signature: 'OUTER:hoodie:L',
        selections: { OUTERWEAR: { productId: 'signature-hoodie', size: 'L' } },
        savedAt: 1730000000,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      setDoc(
        doc(anonDb, 'orders', 'ord-anon'),
        validOrderPayload('ord-anon', 'u1', 'VRF-ANON99')
      )
    );
    await assertFails(
      setDoc(doc(anonDb, 'productReviews', 'signature-hoodie__u1'), {
        id: 'signature-hoodie__u1',
        productId: 'signature-hoodie',
        userId: 'u1',
        userName: 'Anon',
        rating: 5,
        comment: 'Great garment.',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );

    // #2 Unverified email writes
    await assertFails(
      setDoc(doc(unverifiedDb, 'users', 'u1'), {
        uid: 'u1',
        displayName: 'Unverified',
        email: 'u1@bernos.test',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      setDoc(
        doc(unverifiedDb, 'clothes', 'hoodie-unverified'),
        validClothPayload('hoodie-unverified', 'u1')
      )
    );
    await assertFails(
      setDoc(doc(unverifiedDb, 'productReviews', 'signature-hoodie__u1'), {
        id: 'signature-hoodie__u1',
        productId: 'signature-hoodie',
        userId: 'u1',
        userName: 'Unverified',
        rating: 5,
        comment: 'Nice fit.',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );

    // #3 Cross-user PII read
    await assertFails(getDoc(doc(u2Db, 'users', 'u1')));
    await assertFails(getDoc(doc(u2Db, 'orders', 'ord-u1-addis')));

    // #4 User & team directory enumeration
    await assertFails(getDocs(collection(u2Db, 'users')));
    await assertFails(getDocs(collection(u2Db, 'teamMembers')));
  });

  it('Dirty Dozen #5–#8: blocks non-team catalog writes, paused staff, staff-to-admin promotion, and admin spoofing', async () => {
    const shopperDb = testEnv
      .authenticatedContext('u1', { email: 'u1@bernos.test', email_verified: true })
      .firestore();
    const pausedDb = testEnv
      .authenticatedContext('paused-uid', { email: 'paused-staff@bernos.test', email_verified: true })
      .firestore();
    const addisStaffDb = testEnv
      .authenticatedContext('addis-uid', { email: 'addis-staff+shift@bernos.test', email_verified: true })
      .firestore();
    const spoofAdminDb = testEnv
      .authenticatedContext('not-root-uid', { email: 'root@bernos.test', email_verified: false })
      .firestore();

    // #5 Non-team catalog / inventory write
    await assertFails(
      setDoc(doc(shopperDb, 'clothes', 'custom-hoodie'), validClothPayload('custom-hoodie', 'u1'))
    );
    await assertFails(
      updateDoc(doc(shopperDb, 'productStats', 'signature-hoodie'), {
        stockOverride: 1,
        updatedAt: serverTimestamp(),
      })
    );

    // #6 Paused team member blocked from clothes & stock writes
    await assertFails(
      updateDoc(doc(pausedDb, 'productStats', 'signature-hoodie'), {
        stockOverride: 12,
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      updateDoc(doc(pausedDb, 'clothes', 'signature-hoodie'), {
        stock: 12,
        updatedAt: serverTimestamp(),
      })
    );

    // #7 Staff-to-Admin privilege escalation blocked
    await assertFails(
      updateDoc(doc(addisStaffDb, 'teamMembers', memberKey('addis-staff+shift@bernos.test')), {
        role: 'ADMIN',
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      setDoc(doc(addisStaffDb, 'teamMembers', 'self_promoted_admin'), {
        id: 'self_promoted_admin',
        email: 'self@bernos.test',
        name: 'Rogue',
        role: 'ADMIN',
        branchId: 'addis-bole',
        branchName: 'ADDIS BOLE',
        status: 'ACTIVE',
        addedBy: 'addis-uid',
        addedByEmail: 'addis-staff+shift@bernos.test',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );

    // #8 Admin email spoofing (unverified or lacking /admins/{uid}) blocked
    await assertFails(
      setDoc(doc(spoofAdminDb, 'clothes', 'spoof-hoodie'), validClothPayload('spoof-hoodie', 'not-root-uid'))
    );
  });

  it('Dirty Dozen #9–#13: blocks ghost fields, decoupled like inflation, forged reviews, immutable field tampering, and spoofed waitlist', async () => {
    const u1Db = testEnv
      .authenticatedContext('u1', { email: 'u1@bernos.test', email_verified: true })
      .firestore();
    const rootDb = testEnv
      .authenticatedContext('root-uid', { email: 'root@bernos.test', email_verified: true })
      .firestore();

    // #9 Ghost field injection
    await assertFails(
      setDoc(
        doc(rootDb, 'clothes', 'ghost-hoodie'),
        validClothPayload('ghost-hoodie', 'root-uid', { isAdmin: true })
      )
    );

    // #10 Decoupled like inflation without productLikes write in same batch
    await assertFails(
      updateDoc(doc(u1Db, 'productStats', 'signature-hoodie'), {
        likesCount: 9999,
        updatedAt: serverTimestamp(),
      })
    );

    // #11 Out-of-bounds / forged review
    await assertFails(
      setDoc(doc(u1Db, 'productReviews', 'signature-hoodie__u1'), {
        id: 'signature-hoodie__u1',
        productId: 'signature-hoodie',
        userId: 'u1',
        userName: 'Customer One',
        rating: 10,
        comment: 'Nice',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      setDoc(doc(u1Db, 'productReviews', 'signature-hoodie__u1'), {
        id: 'signature-hoodie__u1',
        productId: 'signature-hoodie',
        userId: 'u2',
        userName: 'Forged',
        rating: 5,
        comment: 'Great garment.',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );

    // #12 Immutable / server-timestamp tampering
    await assertFails(
      updateDoc(doc(u1Db, 'users', 'u1'), {
        displayName: 'Changed Name',
        createdAt: Timestamp.fromMillis(1000),
        updatedAt: serverTimestamp(),
      })
    );

    // #13 Spoofed customerStats & exclusiveWaitlist without valid order proof
    await assertFails(
      setDoc(doc(u1Db, 'customerStats', 'u1'), {
        userId: 'u1',
        ordersCount: 1,
        totalUnitsBought: 10,
        totalSpent: 9999,
        lastOrderId: 'ord-u1-addis',
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      setDoc(doc(u1Db, 'exclusiveWaitlist', 'u1'), {
        id: 'u1',
        userId: 'u1',
        customerName: 'Customer One',
        email: 'u1@bernos.test',
        preferredCategory: 'OUTERWEAR',
        preferredSize: 'L',
        ordersCount: 2,
        totalSpent: 500,
        totalUnitsBought: 4,
        proofOrderIds: ['ord-u1-addis'],
        status: 'INVITED',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
  });

  it('enforces Root Admin > Branch Admin > Branch Team branch scoping & atomic order creation', async () => {
    const rootDb = testEnv
      .authenticatedContext('root-uid', { email: 'root@bernos.test', email_verified: true })
      .firestore();
    const londonAdminDb = testEnv
      .authenticatedContext('london-admin-uid', {
        email: 'london-admin@bernos.test',
        email_verified: true,
      })
      .firestore();
    const addisTeamDb = testEnv
      .authenticatedContext('addis-uid', {
        email: 'addis-staff+shift@bernos.test',
        email_verified: true,
      })
      .firestore();
    const u1Db = testEnv
      .authenticatedContext('u1', { email: 'u1@bernos.test', email_verified: true })
      .firestore();

    // Verified Firebase custom-claim ROOT_ADMIN (without needing an /admins/{uid} doc) can list admin collections
    const claimRootDb = testEnv
      .authenticatedContext('claim-root-uid', {
        email: 'claim-root@bernos.test',
        email_verified: true,
        role: 'ROOT_ADMIN',
      })
      .firestore();
    await assertSucceeds(getDocs(collection(claimRootDb, 'orders')));
    await assertSucceeds(getDocs(collection(claimRootDb, 'teamMembers')));
    await assertSucceeds(getDocs(collection(claimRootDb, 'exclusiveWaitlist')));

    // Root Admin can read orders from ALL branches & create ADMINs in any branch
    await assertSucceeds(getDoc(doc(rootDb, 'orders', 'ord-u1-addis')));
    await assertSucceeds(getDoc(doc(rootDb, 'orders', 'ord-u2-london')));
    await assertSucceeds(
      setDoc(doc(rootDb, 'teamMembers', memberKey('tokyo-admin@bernos.test')), {
        id: memberKey('tokyo-admin@bernos.test'),
        email: 'tokyo-admin@bernos.test',
        name: 'Tokyo Lead',
        role: 'ADMIN',
        branchId: 'tokyo-shibuya',
        branchName: 'TOKYO SHIBUYA STUDIO',
        status: 'ACTIVE',
        addedBy: 'root-uid',
        addedByEmail: 'root@bernos.test',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );

    // Branch Admin can manage TEAM in own branch (london-shoreditch), CANNOT touch addis-bole or create ADMIN
    await assertSucceeds(
      setDoc(doc(londonAdminDb, 'teamMembers', memberKey('london-staff@bernos.test')), {
        id: memberKey('london-staff@bernos.test'),
        email: 'london-staff@bernos.test',
        name: 'London Staff',
        role: 'TEAM',
        branchId: 'london-shoreditch',
        branchName: 'LONDON SHOREDITCH STUDIO',
        status: 'ACTIVE',
        addedBy: 'london-admin-uid',
        addedByEmail: 'london-admin@bernos.test',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      setDoc(doc(londonAdminDb, 'teamMembers', memberKey('addis-rogue@bernos.test')), {
        id: memberKey('addis-rogue@bernos.test'),
        email: 'addis-rogue@bernos.test',
        name: 'Cross Branch Rogue',
        role: 'TEAM',
        branchId: 'addis-bole',
        branchName: 'ADDIS ABABA BOLE FLAGSHIP',
        status: 'ACTIVE',
        addedBy: 'london-admin-uid',
        addedByEmail: 'london-admin@bernos.test',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      setDoc(doc(londonAdminDb, 'teamMembers', memberKey('london-co-admin@bernos.test')), {
        id: memberKey('london-co-admin@bernos.test'),
        email: 'london-co-admin@bernos.test',
        name: 'Second Admin',
        role: 'ADMIN',
        branchId: 'london-shoreditch',
        branchName: 'LONDON SHOREDITCH STUDIO',
        status: 'ACTIVE',
        addedBy: 'london-admin-uid',
        addedByEmail: 'london-admin@bernos.test',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );

    // Branch Admin can query only their branch orders, not another branch
    await assertSucceeds(
      getDocs(query(collection(londonAdminDb, 'orders'), where('branchId', '==', 'london-shoreditch')))
    );
    await assertFails(getDoc(doc(londonAdminDb, 'orders', 'ord-u1-addis')));

    // Server-authoritative locks: neither Team nor verified buyers can mutate Firestore /orders, /orderCodes, or /productStats.stockOverride from the client
    await assertFails(
      updateDoc(doc(addisTeamDb, 'orders', 'ord-u1-addis'), {
        status: 'PROCESSING',
      })
    );
    await assertFails(
      updateDoc(doc(addisTeamDb, 'orders', 'ord-u2-london'), {
        status: 'PROCESSING',
      })
    );
    await assertFails(
      updateDoc(doc(addisTeamDb, 'productStats', 'signature-hoodie'), {
        stockOverride: 22,
        updatedAt: serverTimestamp(),
      })
    );
    // Branch Admin cannot delete another branch's team member
    await assertFails(deleteDoc(doc(londonAdminDb, 'teamMembers', memberKey('addis-staff+shift@bernos.test'))));

    // Verified buyer CANNOT write /orders or /orderCodes directly from client (Express owns orders & paymentStatus)
    const batch = writeBatch(u1Db);
    batch.set(
      doc(u1Db, 'orders', 'ord-u1-atomic'),
      validOrderPayload('ord-u1-atomic', 'u1', 'VRF-ATOMIC1')
    );
    batch.set(doc(u1Db, 'orderCodes', 'VRF-ATOMIC1'), {
      code: 'VRF-ATOMIC1',
      orderId: 'ord-u1-atomic',
      orderNumber: 'BRN-849201',
      buyerUid: 'u1',
      createdAt: serverTimestamp(),
    });
    await assertFails(batch.commit());

    // Verified buyer CAN atomically like a garment via productLikes + productStats.likesCount
    const likeBatch = writeBatch(u1Db);
    likeBatch.set(doc(u1Db, 'productLikes', 'signature-hoodie__u1'), {
      id: 'signature-hoodie__u1',
      productId: 'signature-hoodie',
      userId: 'u1',
      createdAt: serverTimestamp(),
    });
    likeBatch.update(doc(u1Db, 'productStats', 'signature-hoodie'), {
      likesCount: 3,
      updatedAt: serverTimestamp(),
    });
    await assertSucceeds(likeBatch.commit());

    // Admin catalog rejects plain http:// URLs and accepts https:// URLs
    await assertFails(
      setDoc(
        doc(rootDb, 'clothes', 'insecure-http-hoodie'),
        validClothPayload('insecure-http-hoodie', 'root-uid', {
          image: 'http://cdn.bernos.studio/insecure.jpg',
        })
      )
    );
    await assertSucceeds(
      setDoc(
        doc(rootDb, 'clothes', 'secure-https-hoodie'),
        validClothPayload('secure-https-hoodie', 'root-uid', {
          image: 'https://cdn.bernos.studio/secure.jpg',
          galleryImages: [
            'https://cdn.bernos.studio/angle-1.jpg',
            '/images/product-tee.png',
            'https://cdn.bernos.studio/angle-3.jpg',
          ],
        })
      )
    );

    // Rejects more than 3 extra galleryImages (4 total photos max) and non-https URLs in later slots
    await assertFails(
      setDoc(
        doc(rootDb, 'clothes', 'too-many-photos-hoodie'),
        validClothPayload('too-many-photos-hoodie', 'root-uid', {
          galleryImages: [
            'https://cdn.bernos.studio/1.jpg',
            'https://cdn.bernos.studio/2.jpg',
            'https://cdn.bernos.studio/3.jpg',
            'https://cdn.bernos.studio/4.jpg',
          ],
        })
      )
    );
    await assertFails(
      setDoc(
        doc(rootDb, 'clothes', 'insecure-gallery-slot-hoodie'),
        validClothPayload('insecure-gallery-slot-hoodie', 'root-uid', {
          galleryImages: [
            'https://cdn.bernos.studio/1.jpg',
            'http://cdn.bernos.studio/insecure-slot-2.jpg',
          ],
        })
      )
    );
  });
});
