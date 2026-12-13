import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting, HttpTestingController } from '@angular/common/http/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { AdminCouponsApi } from '../admin-api/admin-coupons-api';
import { AdminProductsApi } from '../admin-api/admin-products-api';
import { AuthService } from '../auth/auth.service';
import { CatalogApiService } from './catalog-api.sevice';
import { OrdersApiService } from './orders-api.service';
import { ProductsApiService } from './products-api.service';
import { CartQuoteService } from '../cart/cart-quote.service';
import { CartItem } from '../cart/cart.store';
import { TurnstileTokenService } from '../security/turnstile-token.service';
import { AdminNewsletterApi } from '../admin-api/admin-newsletter-api';
import { AdminOrdersApi } from '../admin-api/admin-prders-api';
import { AdminOrder } from '../admin-api/admin-orders.models';

function adminOrderResponse(): AdminOrder {
  return {
    orderId: 'order-id',
    orderNumber: 'ORD-2026-000123',
    pantheonOrderId: null,
    status: 'EMAIL_VERIFIED',
    totalPrice: 100,
    description: 'Testna narudžba',
    couponCode: null,
    couponValue: null,
    couponType: null,
    userDetails: null,
    items: [],
  };
}

describe('current OpenAPI contracts', () => {
  let http: HttpTestingController;

  beforeEach(() => {
    const auth = jasmine.createSpyObj<AuthService>('AuthService', ['accessToken']);
    auth.accessToken.and.returnValue('test-token');

    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideZonelessChangeDetection(),
        { provide: AuthService, useValue: auth },
      ],
    });
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('keeps the active-coupon endpoint scoped to the admin client', () => {
    TestBed.inject(AdminCouponsApi).getActiveCoupons().subscribe();
    const adminRequest = http.expectOne('/api/coupons/admin/active');
    expect(adminRequest.request.method).toBe('GET');
    adminRequest.flush([]);
  });

  it('uses the public order quote endpoint with the exact Swagger payload', () => {
    const payload = {
      email: 'kupac@example.com',
      couponCode: 'SAVE10',
      orderItems: [{ sizeVariantAttributeId: 'size-attribute-id', quantity: 2 }],
    };

    TestBed.inject(OrdersApiService).createOrderQuote(payload).subscribe();

    const request = http.expectOne('/api/orders/quote');
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual(payload);
    request.flush({
      subtotal: 100,
      discountAmount: 10,
      totalPrice: 90,
      couponCode: 'SAVE10',
      couponType: 'PERCENTAGE',
      couponValue: 10,
    });
  });

  it('uses the current coupon deactivation endpoint', () => {
    TestBed.inject(AdminCouponsApi).deactivateCoupon('coupon-id').subscribe();

    const request = http.expectOne('/api/coupons/admin/coupon-id');
    expect(request.request.method).toBe('DELETE');
    request.flush('', { status: 204, statusText: 'No Content' });
  });

  it('preserves zero in the exact admin order-items update payload', () => {
    const payload = [{ sizeAttributeVariantId: 'size-attribute-id', quantity: 0 }];
    TestBed.inject(AdminOrdersApi).updateOrderItems('order-id', payload).subscribe();

    const request = http.expectOne('/api/orders/admin/order-id/update-items');
    expect(request.request.method).toBe('PUT');
    expect(request.request.body).toEqual(payload);
    request.flush(adminOrderResponse());
  });

  it('parses coupon removal as the updated order returned by Swagger', () => {
    let response: AdminOrder | undefined;
    TestBed.inject(AdminOrdersApi)
      .removeOrderCoupon('order-id')
      .subscribe((order) => (response = order));

    const request = http.expectOne('/api/orders/admin/order-id/coupon');
    expect(request.request.method).toBe('DELETE');
    expect(request.request.responseType).toBe('json');
    const updatedOrder = adminOrderResponse();
    request.flush(updatedOrder);
    expect(response).toEqual(updatedOrder);
  });

  it('defaults admin product search to a page size of 10', () => {
    TestBed.inject(AdminProductsApi).searchProduct('colmar').subscribe();

    const request = http.expectOne('/api/products/search-product');
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({ searchQuery: 'colmar', page: 0, pageSize: 10 });
    request.flush([]);
  });

  it('loads navigation categories from the supported public root-values endpoint', () => {
    TestBed.inject(CatalogApiService)
      .getCategoryValues('category-id', { onlyRoot: true })
      .subscribe();

    const request = http.expectOne('/api/categories/category-id/values?onlyRoot=true');
    expect(request.request.method).toBe('GET');
    request.flush([]);
  });

  it('uses the exact category-children endpoint and preserves stable API values', () => {
    let firstResponse: unknown;
    let cachedResponse: unknown;
    const service = TestBed.inject(CatalogApiService);
    service.getCategoryChildren('root-id').subscribe((value) => (firstResponse = value));
    service.getCategoryChildren('root-id').subscribe((value) => (cachedResponse = value));

    const request = http.expectOne('/api/categories/values/root-id/children');
    expect(request.request.method).toBe('GET');
    request.flush([
      { id: 'child-id', value: 'OBUCA', displayValue: 'OBUĆA', hasChildren: false },
    ]);

    expect(firstResponse).toEqual([
      { id: 'child-id', value: 'OBUCA', displayValue: 'OBUĆA', parent: null, hasChildren: false },
    ]);
    expect(cachedResponse).toEqual(firstResponse);
  });

  it('passes newsletter admin search through the q query parameter', () => {
    TestBed.inject(AdminNewsletterApi)
      .getActiveSubscriptions({ page: 0, size: 20, sort: 'subscribedAt,desc', q: 'gmail' })
      .subscribe();

    const request = http.expectOne(
      '/api/newsletter/admin/subscriptions?page=0&size=20&q=gmail&sort=subscribedAt,desc',
    );
    expect(request.request.method).toBe('GET');
    request.flush({ content: [], totalElements: 0, totalPages: 0, number: 0, size: 20 });
  });

  it('creates an admin model with the current multipart variant and images fields', () => {
    const image = new File(['image'], 'model.webp', { type: 'image/webp' });
    TestBed.inject(AdminProductsApi)
      .createVariantMultipart(
        {
          productId: 'product-id',
          price: 100,
          attributes: [
            {
              attributeId: 'attribute-id',
              attributeName: 'VELICINA',
              attributeValueId: 'attribute-value-id',
              value: '42',
              quantity: 3,
            },
          ],
        },
        [image],
      )
      .subscribe();

    const request = http.expectOne('/api/products/admin/variants');
    expect(request.request.method).toBe('POST');
    expect(request.request.headers.has('Content-Type')).toBeFalse();
    const body = request.request.body as FormData;
    expect(body.get('variant')).toEqual(jasmine.any(Blob));
    expect(body.getAll('images')).toEqual([image]);
    request.flush({ id: 'variant-id' });
  });

  it('uses the exact admin bulk-priority endpoint and payload', () => {
    const payload = { items: [{ sku: 'MODEL-001', priority: 'HIGH' as const }] };
    TestBed.inject(AdminProductsApi).bulkUpdateVariantPriorities(payload).subscribe();

    const request = http.expectOne('/api/products/admin/variants/priority/bulk');
    expect(request.request.method).toBe('PATCH');
    expect(request.request.body).toEqual(payload);
    request.flush({ updatedCount: 1, notFoundCount: 0, notFoundSkus: [] });
  });

  it('reads a grouped size from the public variant-details response without a token', () => {
    let sizes: unknown;
    TestBed.inject(ProductsApiService)
      .getVariantSizes('variant-id')
      .subscribe((value) => (sizes = value));

    const request = http.expectOne('/api/products/variants/variant-id/details');
    expect(request.request.method).toBe('GET');
    expect(request.request.headers.has('Authorization')).toBeFalse();
    request.flush({
      id: 'variant-id',
      productName: 'Test proizvod',
      attributes: [
        {
          id: 'rep-id',
          attributeId: 'size-attribute-id',
          attributeName: 'VELICINA',
          attributeValueId: 'size-value-id',
          value: '41 1/3',
          displayValue: '41 1/3',
          quantity: 7,
        },
      ],
    });

    expect(sizes).toEqual([{ id: 'rep-id', label: '41 1/3', quantity: 7 }]);
  });

  it('emits null for the size lookup when the variant is gone', () => {
    let sizes: unknown = 'not emitted';
    TestBed.inject(ProductsApiService)
      .getVariantSizes('variant-id')
      .subscribe((value) => (sizes = value));

    http
      .expectOne('/api/products/variants/variant-id/details')
      .flush('missing', { status: 404, statusText: 'Not Found' });

    expect(sizes).toBeNull();
  });

  it('quotes each cart line by the assignment id taken from before the separator', () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideZonelessChangeDetection(),
        CartQuoteService,
      ],
    });
    http = TestBed.inject(HttpTestingController);
    TestBed.inject(TurnstileTokenService).setToken('checkout', 'turnstile-token');
    const line: CartItem = {
      id: 'rep-id::41 1/3',
      name: 'Test proizvod',
      size: '41 1/3',
      unitPrice: { amount: 100, currency: 'BAM' },
      qty: 2,
      unavailable: false,
    };

    TestBed.inject(CartQuoteService).validateNow([line]).subscribe();

    const request = http.expectOne('/api/orders/quote');
    expect(request.request.body.orderItems).toEqual([
      { sizeVariantAttributeId: 'rep-id', quantity: 2 },
    ]);
    request.flush({ subtotal: 200, discountAmount: 0, totalPrice: 200 });
  });

  it('encodes the category id in the category values path', () => {
    TestBed.inject(CatalogApiService).getCategoryValues('a/b').subscribe();

    const request = http.expectOne((req) => req.url.includes('a%2Fb') && req.url.endsWith('/values'));
    expect(request.request.url).not.toContain('a/b');
    request.flush([]);
  });
});
