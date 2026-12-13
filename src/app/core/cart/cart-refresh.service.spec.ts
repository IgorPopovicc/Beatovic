import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { PLATFORM_ID, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { CartRefreshService } from './cart-refresh.service';
import { CartItem, CartStore } from './cart.store';

const KEY = 'beatovic_cart_v1';

describe('CartRefreshService', () => {
  let service: CartRefreshService;
  let store: CartStore;
  let http: HttpTestingController;

  const line = (id: string, size: string, over: Partial<CartItem> = {}): Omit<CartItem, 'qty'> & { qty?: number } => ({
    id,
    productId: 'P',
    name: 'Model',
    sku: 'SKU',
    size,
    unitPrice: { amount: 10, currency: 'BAM' },
    qty: 1,
    maxQty: 5,
    ...over,
  });

  const details = (...sizes: Array<{ id: string; value: string; quantity: number }>) => ({
    id: 'P',
    productName: 'Model',
    attributes: sizes.map((size) => ({
      id: size.id,
      attributeId: 'size',
      attributeName: 'VELIČINA',
      attributeValueId: size.id,
      value: size.value,
      displayValue: size.value,
      quantity: size.quantity,
    })),
  });

  const run = (): { result: boolean[] } => {
    const out = { result: [] as boolean[] };
    service.refresh().subscribe((changed) => out.result.push(changed));
    return out;
  };

  beforeEach(() => {
    window.localStorage.removeItem(KEY);
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: PLATFORM_ID, useValue: 'browser' },
      ],
    });
    store = TestBed.inject(CartStore);
    service = TestBed.inject(CartRefreshService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
    window.localStorage.removeItem(KEY);
  });

  it('emits false and makes no request for an empty cart', () => {
    const out = run();
    http.expectNone(() => true);
    expect(out.result).toEqual([false]);
  });

  it('emits false and makes no request for lines without a productId', () => {
    store.add(line('x::42', '42', { productId: undefined }));
    const out = run();
    http.expectNone(() => true);
    expect(out.result).toEqual([false]);
  });

  it('asks once per distinct productId', () => {
    store.add(line('a::42', '42'));
    store.add(line('a2::43', '43'));
    store.add(line('b::42', '42', { productId: 'Q', sku: 'S2' }));
    run();

    http.expectOne('/api/products/variants/P/details').flush(details());
    http.expectOne('/api/products/variants/Q/details').flush(details());
    expect(store.items().length).toBe(3);
  });

  it('keeps the id, sets label and stock, and emits true when something differed', () => {
    store.add(line('a::42', '42.0', { maxQty: 5 }));
    const out = run();
    http.expectOne('/api/products/variants/P/details').flush(details({ id: 'a', value: '42', quantity: 3 }));

    expect(out.result).toEqual([true]);
    expect(store.items()[0].id).toBe('a::42');
    expect(store.items()[0].size).toBe('42');
    expect(store.items()[0].maxQty).toBe(3);
    expect(store.items()[0].unavailable).toBeUndefined();
  });

  it('emits false when every line already matches', () => {
    store.add(line('a::42', '42', { maxQty: 3 }));
    const out = run();
    http.expectOne('/api/products/variants/P/details').flush(details({ id: 'a', value: '42', quantity: 3 }));

    expect(out.result).toEqual([false]);
  });

  it('moves a line with a stale id to the new assignment found by its size label', () => {
    store.add(line('old::43.3333333333333', '43.3333333333333', { qty: 2, maxQty: 9 }));
    const out = run();
    http.expectOne('/api/products/variants/P/details').flush(details({ id: 'new', value: '43 1/3', quantity: 4 }));

    expect(out.result).toEqual([true]);
    expect(store.items().length).toBe(1);
    expect(store.items()[0].id).toBe('new::43 1/3');
    expect(store.items()[0].size).toBe('43 1/3');
    expect(store.items()[0].qty).toBe(2);
    expect(store.items()[0].maxQty).toBe(4);
  });

  it('flags a line whose size is missing from the catalogue', () => {
    store.add(line('a::42', '42'));
    run();
    http.expectOne('/api/products/variants/P/details').flush(details({ id: 'z', value: '45', quantity: 3 }));

    expect(store.items()[0].unavailable).toBeTrue();
  });

  it('flags a line whose size has no stock', () => {
    store.add(line('a::42', '42'));
    run();
    http.expectOne('/api/products/variants/P/details').flush(details({ id: 'a', value: '42', quantity: 0 }));

    expect(store.items()[0].unavailable).toBeTrue();
  });

  it('flags all lines of a model that answers 404', () => {
    store.add(line('a::42', '42'));
    store.add(line('b::43', '43'));
    const out = run();
    http.expectOne('/api/products/variants/P/details').flush('', { status: 404, statusText: 'Not Found' });

    expect(out.result).toEqual([true]);
    expect(store.items().every((entry) => entry.unavailable)).toBeTrue();
  });

  it('leaves lines as they were on a 500 and still processes other models', () => {
    store.add(line('a::42', '42'));
    store.add(line('b::42', '42', { productId: 'Q', sku: 'S2' }));
    const before = store.items()[0];
    const out = run();
    http.expectOne('/api/products/variants/P/details').flush('boom', { status: 500, statusText: 'Error' });
    http.expectOne('/api/products/variants/Q/details').flush('', { status: 404, statusText: 'Not Found' });

    expect(out.result).toEqual([true]);
    expect(store.items()[0]).toEqual(before);
    expect(store.items()[1].unavailable).toBeTrue();
  });

  it('leaves lines as they were on a network error', () => {
    store.add(line('a::42', '42'));
    const before = store.items();
    const out = run();
    http.expectOne('/api/products/variants/P/details').error(new ProgressEvent('error'));

    expect(out.result).toEqual([false]);
    expect(store.items()).toBe(before);
  });

  it('clears the unavailable flag when the size is back in stock', () => {
    store.add(line('a::42', '42', { maxQty: 3 }));
    store.syncLines([{ id: 'a::42', unavailable: true }]);
    expect(store.items()[0].unavailable).toBeTrue();

    const out = run();
    http.expectOne('/api/products/variants/P/details').flush(details({ id: 'a', value: '42', quantity: 3 }));

    expect(out.result).toEqual([true]);
    expect(store.items()[0].unavailable).toBeUndefined();
  });
});
