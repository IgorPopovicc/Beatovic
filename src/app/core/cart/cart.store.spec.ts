import { PLATFORM_ID, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { CartStore, cartLineAssignmentId } from './cart.store';

describe('CartStore', () => {
  let store: CartStore;

  const item = (id: string, size: string, qty = 1, maxQty = 10) => ({
    id,
    productId: 'variant-1',
    name: 'Test model',
    sku: 'MODEL-1',
    size,
    unitPrice: { amount: 25, currency: 'BAM' },
    qty,
    maxQty,
  });

  beforeEach(() => {
    window.localStorage.removeItem('beatovic_cart_v1');
    TestBed.configureTestingModule({
      providers: [
        CartStore,
        provideZonelessChangeDetection(),
        { provide: PLATFORM_ID, useValue: 'browser' },
      ],
    });
    store = TestBed.inject(CartStore);
  });

  afterEach(() => {
    window.localStorage.removeItem('beatovic_cart_v1');
  });

  it('merges repeated adds of the same variant and size for quantities 1, 2, and 3', () => {
    store.add(item('size-entry-42::42', '42', 1));
    store.add(item('legacy-line::42', '42', 2));
    store.add(item('size-entry-42::42', '42', 3));

    expect(store.items().length).toBe(1);
    expect(store.items()[0].qty).toBe(6);
    expect(store.itemsCount()).toBe(6);
    expect(store.subtotal().amount).toBe(150);
  });

  it('keeps different sizes as distinct cart lines', () => {
    store.add(item('size-entry-42::42', '42'));
    store.add(item('size-entry-43::43', '43'));

    expect(store.items().map((entry) => entry.size)).toEqual(['42', '43']);
    expect(store.itemsCount()).toBe(2);
  });

  it('keeps different product variants separate even when their size labels match', () => {
    store.add(item('variant-a-size-42::42', '42'));
    store.add({
      ...item('variant-b-size-42::42', '42'),
      productId: 'variant-2',
      sku: 'MODEL-2',
    });

    expect(store.items().length).toBe(2);
    expect(store.items().map((entry) => entry.productId)).toEqual(['variant-1', 'variant-2']);
  });

  it('increments, decrements, and clamps quantity to available stock', () => {
    store.add(item('size-entry-42::42', '42', 2, 3));

    store.inc('size-entry-42::42');
    store.inc('size-entry-42::42');
    expect(store.items()[0].qty).toBe(3);

    store.dec('size-entry-42::42');
    expect(store.items()[0].qty).toBe(2);

    store.setQty('size-entry-42::42', 99);
    expect(store.items()[0].qty).toBe(3);
  });

  it('removes a line without changing the remaining size', () => {
    store.add(item('size-entry-42::42', '42'));
    store.add(item('size-entry-43::43', '43'));

    store.remove('size-entry-42::42');

    expect(store.items().length).toBe(1);
    expect(store.items()[0].size).toBe('43');
  });

  it('persists the normalized cart state in local storage', () => {
    store.add(item('size-entry-42::42', '42', 2));
    TestBed.flushEffects();

    const persisted = JSON.parse(window.localStorage.getItem('beatovic_cart_v1') ?? '[]') as Array<{
      id: string;
      qty: number;
      size: string;
    }>;

    expect(persisted).toEqual([
      jasmine.objectContaining({ id: 'size-entry-42::42', qty: 2, size: '42' }),
    ]);
  });

  it('restores the persisted quantity after a new application session', () => {
    store.add(item('size-entry-42::42', '42', 3));
    TestBed.flushEffects();

    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        CartStore,
        provideZonelessChangeDetection(),
        { provide: PLATFORM_ID, useValue: 'browser' },
      ],
    });
    const restoredStore = TestBed.inject(CartStore);

    expect(restoredStore.items()).toEqual([
      jasmine.objectContaining({ id: 'size-entry-42::42', qty: 3, size: '42' }),
    ]);
    expect(restoredStore.itemsCount()).toBe(3);
    expect(restoredStore.subtotal().amount).toBe(75);
  });
  describe('cartLineAssignmentId', () => {
    it('returns the part before the separator', () => {
      expect(cartLineAssignmentId('abc::43 1/3')).toBe('abc');
    });

    it('returns a plain id as it is', () => {
      expect(cartLineAssignmentId('plain-id')).toBe('plain-id');
    });
  });

  describe('merging by standard size label', () => {
    it('merges an old decimal spelling with the standard label into one line with the incoming id', () => {
      store.add(item('old::43.3333333333333', '43.3333333333333', 2));
      store.add(item('new::43 1/3', '43 1/3', 3));

      expect(store.items().length).toBe(1);
      expect(store.items()[0].id).toBe('new::43 1/3');
      expect(store.items()[0].qty).toBe(5);
    });

    it('clamps the merged quantity to maxQty', () => {
      store.add(item('old::43.3333333333333', '43.3333333333333', 4, 5));
      store.add(item('new::43 1/3', '43 1/3', 4, 5));

      expect(store.items().length).toBe(1);
      expect(store.items()[0].qty).toBe(5);
    });

    it('keeps lines with different size labels separate', () => {
      store.add(item('a::43 1/3', '43 1/3'));
      store.add(item('b::43 2/3', '43 2/3'));

      expect(store.items().length).toBe(2);
    });

    it('keeps lines of different products separate', () => {
      store.add(item('a::43 1/3', '43 1/3'));
      store.add({ ...item('b::43.3333333333333', '43.3333333333333'), productId: 'variant-2', sku: 'MODEL-2' });

      expect(store.items().length).toBe(2);
    });

    it('removes an unavailable mark when the same size is added again', () => {
      store.add(item('a::42', '42'));
      store.syncLines([{ id: 'a::42', unavailable: true }]);
      expect(store.items()[0].unavailable).toBeTrue();

      store.add(item('a::42', '42'));

      expect(store.items().length).toBe(1);
      expect(store.items()[0].unavailable).toBeUndefined();
    });
  });

  describe('syncLines', () => {
    beforeEach(() => {
      store.add(item('a::42', '42', 2, 10));
    });

    it('returns false and keeps the items array when nothing differs', () => {
      const before = store.items();

      const changed = store.syncLines([{ id: 'a::42', size: '42', maxQty: 10, unavailable: false }]);

      expect(changed).toBeFalse();
      expect(store.items()).toBe(before);
    });

    it('returns false for an update that matches no line', () => {
      const before = store.items();

      expect(store.syncLines([{ id: 'zzz', unavailable: true }])).toBeFalse();
      expect(store.items()).toBe(before);
    });

    it('returns true when the size changes', () => {
      expect(store.syncLines([{ id: 'a::42', size: '42.5', maxQty: 10, unavailable: false }])).toBeTrue();
      expect(store.items()[0].size).toBe('42.5');
    });

    it('returns true when maxQty changes', () => {
      expect(store.syncLines([{ id: 'a::42', size: '42', maxQty: 4, unavailable: false }])).toBeTrue();
      expect(store.items()[0].maxQty).toBe(4);
    });

    it('returns true when unavailable changes', () => {
      expect(store.syncLines([{ id: 'a::42', size: '42', maxQty: 10, unavailable: true }])).toBeTrue();
      expect(store.items()[0].unavailable).toBeTrue();
    });

    it('replaces the id with nextId and keeps the quantity', () => {
      expect(store.syncLines([{ id: 'a::42', nextId: 'b::42', size: '42', maxQty: 10, unavailable: false }])).toBeTrue();

      expect(store.items()[0].id).toBe('b::42');
      expect(store.items()[0].qty).toBe(2);
    });

    it('takes size and maxQty from the update', () => {
      store.syncLines([{ id: 'a::42', size: '43 1/3', maxQty: 7, unavailable: false }]);

      expect(store.items()[0].size).toBe('43 1/3');
      expect(store.items()[0].maxQty).toBe(7);
    });

    it('clears the unavailable flag when the update says false', () => {
      store.syncLines([{ id: 'a::42', unavailable: true }]);
      store.syncLines([{ id: 'a::42', unavailable: false }]);

      expect(store.items()[0].unavailable).toBeUndefined();
    });

    it('stores no limit when maxQty is below 1', () => {
      store.syncLines([{ id: 'a::42', maxQty: 0, unavailable: true }]);

      expect(store.items()[0].maxQty).toBeUndefined();
    });

    it('merges two lines that end with the same id and sums their quantities', () => {
      store.add(item('c::43', '43', 3, 10));
      expect(store.items().length).toBe(2);

      const changed = store.syncLines([{ id: 'c::43', nextId: 'a::42', size: '42', unavailable: false }]);

      expect(changed).toBeTrue();
      expect(store.items().length).toBe(1);
      expect(store.items()[0].id).toBe('a::42');
      expect(store.items()[0].qty).toBe(5);
    });
  });
});
