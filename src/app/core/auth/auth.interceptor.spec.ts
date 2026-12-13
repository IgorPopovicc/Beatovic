import { provideZonelessChangeDetection } from '@angular/core';
import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { forkJoin } from 'rxjs';
import { AdminAttributesApi } from '../admin-api/admin-attributes-api';
import { AdminProductsApi } from '../admin-api/admin-products-api';
import { CatalogApiService } from '../api/catalog-api.sevice';
import { ProductsApiService } from '../api/products-api.service';
import { runtimeApiUrl } from '../config/runtime-config.service';
import { AuthService } from './auth.service';
import { authInterceptor } from './auth.interceptor';

describe('auth interceptor refresh flow', () => {
  let auth: AuthService;
  let httpTesting: HttpTestingController;

  beforeEach(() => {
    localStorage.removeItem('ps_access_token');
    localStorage.removeItem('ps_refresh_token');
    TestBed.configureTestingModule({
      providers: [provideZonelessChangeDetection(), 
        provideRouter([]),
        provideHttpClient(withInterceptors([authInterceptor])),
        provideHttpClientTesting(),
      ],
    });
    auth = TestBed.inject(AuthService);
    httpTesting = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpTesting.verify();
    localStorage.removeItem('ps_access_token');
    localStorage.removeItem('ps_refresh_token');
  });

  it('uses one refresh request for simultaneous 401 responses and retries both requests', () => {
    auth.login('admin', 'password').subscribe();
    httpTesting
      .expectOne(runtimeApiUrl('/auth/admin-panel/login'))
      .flush({ accessToken: 'access-one', refreshToken: 'refresh-one' });

    const firstUrl = runtimeApiUrl(`/orders/admin/by-number/ORD-1`);
    const secondUrl = runtimeApiUrl(`/orders/admin/by-number/ORD-2`);
    let completed = false;

    const http = TestBed.inject(HttpClient);
    forkJoin([http.get(firstUrl), http.get(secondUrl)]).subscribe(() => (completed = true));

    const first = httpTesting.expectOne(firstUrl);
    const second = httpTesting.expectOne(secondUrl);
    expect(first.request.headers.get('Authorization')).toBe('Bearer access-one');
    expect(second.request.headers.get('Authorization')).toBe('Bearer access-one');
    first.flush('expired', { status: 401, statusText: 'Unauthorized' });
    second.flush('expired', { status: 401, statusText: 'Unauthorized' });

    const refresh = httpTesting.expectOne(runtimeApiUrl(`/auth/refresh-token`));
    expect(refresh.request.body).toEqual({ refreshToken: 'refresh-one' });
    refresh.flush({ accessToken: 'access-two', refreshToken: 'refresh-two' });

    const retriedFirst = httpTesting.expectOne(firstUrl);
    const retriedSecond = httpTesting.expectOne(secondUrl);
    expect(retriedFirst.request.headers.get('Authorization')).toBe('Bearer access-two');
    expect(retriedSecond.request.headers.get('Authorization')).toBe('Bearer access-two');
    retriedFirst.flush({});
    retriedSecond.flush({});
    expect(completed).toBeTrue();
  });

  it('clears the session when refresh fails without recursively refreshing', () => {
    auth.login('admin', 'password').subscribe();
    httpTesting
      .expectOne(runtimeApiUrl('/auth/admin-panel/login'))
      .flush({ accessToken: 'access-one', refreshToken: 'refresh-one' });
    spyOn(auth, 'logout').and.callThrough();

    const url = runtimeApiUrl(`/orders/admin/by-number/ORD-1`);
    let receivedError = false;
    TestBed.inject(HttpClient)
      .get(url)
      .subscribe({ error: () => (receivedError = true) });

    httpTesting
      .expectOne(url)
      .flush('expired', { status: 401, statusText: 'Unauthorized' });
    httpTesting
      .expectOne(runtimeApiUrl(`/auth/refresh-token`))
      .flush('expired refresh', { status: 401, statusText: 'Unauthorized' });

    expect(receivedError).toBeTrue();
    expect(auth.logout).toHaveBeenCalled();
    expect(auth.accessToken()).toBeNull();
    httpTesting.expectNone(runtimeApiUrl(`/auth/refresh-token`));
  });
});

// The backend answers the shared size endpoints by role: original records for an administrator,
// one entry per size group for everyone else. The storefront shows the grouped answer only
// because its requests never carry the administrator's token.
describe('auth interceptor on endpoints shared by the storefront and the admin panel', () => {
  // A well-formed token, as a signed-in administrator has it in storage. AuthService drops a
  // stored token it cannot decode.
  const tokenPayload = { sub: 'admin', realm_access: { roles: ['ADMIN'] } };
  const storedToken = `e30.${btoa(JSON.stringify(tokenPayload))}.signature`;
  const attributeValuesUrl = runtimeApiUrl('/attributes/size-attribute-id/values');
  const variantDetailsUrl = runtimeApiUrl('/products/variants/variant-id/details');
  let httpTesting: HttpTestingController;

  beforeEach(() => {
    localStorage.setItem('ps_access_token', storedToken);
    localStorage.removeItem('ps_refresh_token');
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([]),
        provideHttpClient(withInterceptors([authInterceptor])),
        provideHttpClientTesting(),
      ],
    });
    httpTesting = TestBed.inject(HttpTestingController);
    // Without a live token the anonymous cases below would pass for the wrong reason.
    expect(TestBed.inject(AuthService).accessToken()).toBe(storedToken);
  });

  afterEach(() => {
    httpTesting.verify();
    localStorage.removeItem('ps_access_token');
    localStorage.removeItem('ps_refresh_token');
  });

  it('sends the storefront attribute values request without the stored token', () => {
    TestBed.inject(CatalogApiService).getAttributeValues('size-attribute-id').subscribe();

    const request = httpTesting.expectOne(attributeValuesUrl);
    expect(request.request.method).toBe('GET');
    expect(request.request.headers.has('Authorization')).toBeFalse();
    request.flush([]);
  });

  it('sends the product page variant details request without the stored token', () => {
    TestBed.inject(ProductsApiService).getVariantDetails('variant-id').subscribe();

    const request = httpTesting.expectOne(variantDetailsUrl);
    expect(request.request.method).toBe('GET');
    expect(request.request.headers.has('Authorization')).toBeFalse();
    request.flush({ id: 'variant-id', productName: 'Test proizvod', attributes: [] });
  });

  it('sends the product page size lookup without the stored token', () => {
    TestBed.inject(ProductsApiService).getVariantSizes('variant-id').subscribe();

    const request = httpTesting.expectOne(variantDetailsUrl);
    expect(request.request.method).toBe('GET');
    expect(request.request.headers.has('Authorization')).toBeFalse();
    request.flush({ id: 'variant-id', productName: 'Test proizvod', attributes: [] });
  });

  it('removes an Authorization header that a caller set on the catalogue search', () => {
    const searchUrl = runtimeApiUrl('/products/search');
    TestBed.inject(HttpClient)
      .post(searchUrl, { page: 0 }, { headers: { Authorization: `Bearer ${storedToken}` } })
      .subscribe();
    // The admin priority screen is such a caller: it sets the bearer on this URL itself.
    TestBed.inject(AdminProductsApi)
      .searchVariantsForPriority({ page: 0, pageSize: 10, sortBy: 'PRIORITY', sortOrder: 'DESC' })
      .subscribe();

    const requests = httpTesting.match(searchUrl);
    expect(requests.length).toBe(2);
    for (const request of requests) {
      expect(request.request.method).toBe('POST');
      expect(request.request.headers.has('Authorization')).toBeFalse();
      request.flush({
        variants: [],
        availableCategories: [],
        availableAttributes: [],
        totalResults: 0,
      });
    }
  });

  it('sends the admin attribute values request with the stored token', () => {
    TestBed.inject(AdminAttributesApi).getAttributeValues('size-attribute-id').subscribe();

    const request = httpTesting.expectOne(attributeValuesUrl);
    expect(request.request.method).toBe('GET');
    expect(request.request.headers.get('Authorization')).toBe(`Bearer ${storedToken}`);
    request.flush([]);
  });

  it('sends the admin variant details request with the stored token', () => {
    TestBed.inject(AdminProductsApi).getVariantDetails('variant-id').subscribe();

    const request = httpTesting.expectOne(variantDetailsUrl);
    expect(request.request.method).toBe('GET');
    expect(request.request.headers.get('Authorization')).toBe(`Bearer ${storedToken}`);
    request.flush({ id: 'variant-id' });
  });
});
