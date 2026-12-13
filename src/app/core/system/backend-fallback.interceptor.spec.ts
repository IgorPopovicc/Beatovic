import { HttpClient, HttpContext, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ProductsApiService } from '../api/products-api.service';
import { BACKGROUND_REQUEST, backendFallbackInterceptor } from './backend-fallback.interceptor';
import { BackendStatusService } from './backend-status.service';

describe('backendFallbackInterceptor', () => {
  const url = '/api/products/variants/x/details';
  let client: HttpClient;
  let http: HttpTestingController;
  let status: BackendStatusService;
  const background = (): HttpContext => new HttpContext().set(BACKGROUND_REQUEST, true);

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        provideHttpClient(withInterceptors([backendFallbackInterceptor])),
        provideHttpClientTesting(),
      ],
    });
    client = TestBed.inject(HttpClient);
    http = TestBed.inject(HttpTestingController);
    status = TestBed.inject(BackendStatusService);
  });
  afterEach(() => http.verify());

  it('marks the backend unavailable after a plain API GET answered 500', () => {
    client.get(url).subscribe({ error: () => undefined });
    http.expectOne(url).flush('boom', { status: 500, statusText: 'Error' });

    expect(status.unavailable()).toBeTrue();
  });

  for (const code of [500, 503]) {
    it(`never marks it unavailable for a background request answered ${code}`, () => {
      let failed = 0;
      client.get(url, { context: background() }).subscribe({ error: (e) => (failed = e.status) });
      http.expectOne(url).flush('boom', { status: code, statusText: 'Error' });

      expect(failed).toBe(code);
      expect(status.unavailable()).toBeFalse();
    });
  }

  it('never marks it unavailable for a background request that fails on the network', () => {
    client.get(url, { context: background() }).subscribe({ error: () => undefined });
    http.expectOne(url).error(new ProgressEvent('error'));

    expect(status.unavailable()).toBeFalse();
  });

  it('does not clear an outage when a background request succeeds', () => {
    status.markUnavailable();
    client.get(url, { context: background() }).subscribe();
    http.expectOne(url).flush({});

    expect(status.unavailable()).toBeTrue();
  });

  it('clears an outage when a monitored request succeeds', () => {
    status.markUnavailable();
    client.get(url).subscribe();
    http.expectOne(url).flush({});

    expect(status.unavailable()).toBeFalse();
  });

  it('never marks it unavailable for a 404', () => {
    client.get(url).subscribe({ error: () => undefined });
    http.expectOne(url).flush('', { status: 404, statusText: 'Not Found' });

    expect(status.unavailable()).toBeFalse();
  });

  it('keeps the backend status untouched when getVariantSizes fails with 500', () => {
    let failed = 0;
    TestBed.inject(ProductsApiService)
      .getVariantSizes('some-id')
      .subscribe({ error: (e) => (failed = e.status) });
    http.expectOne('/api/products/variants/some-id/details')
      .flush('boom', { status: 500, statusText: 'Error' });

    expect(failed).toBe(500);
    expect(status.unavailable()).toBeFalse();
  });
});
