import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { CartRefreshService } from '../../core/cart/cart-refresh.service';
import { CartComponent } from './cart';
import { TurnstileTokenService } from '../../core/security/turnstile-token.service';

// Exercise stored-cart hydration, Angular effects, HTTP validation and rendered controls together.
describe('CartComponent', () => {
  let component: CartComponent;
  let fixture: ComponentFixture<CartComponent>;
  let http: HttpTestingController;
  let tokens: TurnstileTokenService;
  let refresh: jasmine.SpyObj<CartRefreshService>;
  const id = '3f5b3dc6-cd77-4c61-bdb8-6646a5a9e5f8::XL';
  const storedItem = { id, productId: '438c5c58-fe44-4778-804b-d2fb2a79eb4b',
    name: 'ŠORC KAPPA', size: 'XL', qty: 1, unitPrice: { amount: 269, currency: 'BAM' } };
  const quote = { subtotal: 188.3, discountAmount: 0, totalPrice: 188.3 };
  const settle = async (): Promise<void> => {
    TestBed.tick();
    await new Promise<void>((resolve) => setTimeout(resolve, 220));
    TestBed.tick();
    fixture.detectChanges();
  };

  beforeEach(async () => {
    refresh = jasmine.createSpyObj('CartRefreshService', ['refresh']);
    refresh.refresh.and.returnValue(of(false));
    window.localStorage.setItem('beatovic_cart_v1', JSON.stringify([storedItem]));
    await TestBed.configureTestingModule({
      imports: [CartComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideZonelessChangeDetection(), provideRouter([]),
        { provide: CartRefreshService, useValue: refresh }],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
    tokens = TestBed.inject(TurnstileTokenService);
    fixture = TestBed.createComponent(CartComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });
  afterEach(() => {
    fixture.destroy();
    http.verify();
    window.localStorage.removeItem('beatovic_cart_v1');
  });

  it('revalidates a stored cart, renders backend totals and blocks until verification succeeds', async () => {
    expect(component.items()[0].id).toBe(id);
    expect(component.canCheckout()).toBeFalse();
    expect(component.total().amount).toBeNull();
    tokens.setToken('checkout', 'cart-token');
    await settle();
    http.expectOne('/api/orders/quote').flush(quote);
    fixture.detectChanges();
    expect(component.canCheckout()).toBeTrue();
    expect(component.total().amount).toBe(188.3);
    const root: HTMLElement = fixture.nativeElement;
    expect(root.querySelector('.sum-row.big')?.textContent).toContain('188.30');
  });

  it('keeps an unavailable stored item visible and shows the backend error without changing quantity', async () => {
    tokens.setToken('checkout', 'cart-token');
    await settle();
    http.expectOne('/api/orders/quote').flush('Odabrana veličina više nije dostupna.',
      { status: 400, statusText: 'Bad Request' });
    fixture.detectChanges();
    const root: HTMLElement = fixture.nativeElement;
    expect(root.textContent).toContain('Odabrana veličina više nije dostupna.');
    expect(root.querySelector('.table-body .name')?.textContent).toContain('ŠORC KAPPA');
    expect(root.querySelector<HTMLButtonElement>('.actions button.primary')?.disabled).toBeTrue();
    expect(component.items()[0].qty).toBe(1);
  });

  it('preserves decimal unit prices through quantity changes and formats floating-point line totals', async () => {
    for (const [amount, qty, displayed] of [[19.20, 2, '38.40'], [19.99, 3, '59.97'],
      [19.01, 2, '38.02'], [0.07, 3, '0.21']] as const) {
      component.cart.clear();
      component.cart.add({ ...storedItem, qty, unitPrice: { amount, currency: 'BAM' } });
      fixture.detectChanges();
      expect(component.items()[0].unitPrice.amount).toBe(amount);
      expect(fixture.nativeElement.querySelector('.row .total').textContent.trim()).toBe(`${displayed} KM`);
      component.increase(id);
      component.decrease(id);
      expect(component.items()[0].unitPrice.amount).toBe(amount);
      expect(component.items()[0].qty).toBe(qty);
    }

    tokens.setToken('checkout', 'decimal-quote-token');
    await settle();
    http.expectOne('/api/orders/quote').flush({ subtotal: 0.21, discountAmount: 0, totalPrice: 0.21 });
    fixture.detectChanges();
    expect(component.total().amount).toBe(0.21);
    expect(fixture.nativeElement.querySelector('.sum-row.big').textContent).toContain('0.21 KM');
    expect(fixture.nativeElement.querySelector('.free-title strong').textContent).toContain('99.78 KM');
  });

  it('requotes increases and decreases, then cancels validation when the last item is removed', async () => {
    tokens.setToken('checkout', 'initial-token');
    await settle();
    http.expectOne('/api/orders/quote').flush(quote);
    component.increase(id);
    expect(component.canCheckout()).toBeFalse();
    tokens.setToken('checkout', 'increase-token');
    await settle();
    const increase = http.expectOne('/api/orders/quote');
    expect(increase.request.body.orderItems[0].quantity).toBe(2);
    increase.flush('Nedovoljna količina na zalihama za proizvod SKU: 321M7QW-A03, veličina: XL.',
      { status: 400, statusText: 'Bad Request' });
    expect(component.items()[0].qty).toBe(2);
    expect(component.canCheckout()).toBeFalse();
    component.decrease(id);
    tokens.setToken('checkout', 'decrease-token');
    await settle();
    const decrease = http.expectOne('/api/orders/quote');
    expect(decrease.request.body.orderItems[0].quantity).toBe(1);
    decrease.flush(quote);
    expect(component.canCheckout()).toBeTrue();
    component.askRemove(id);
    component.confirmRemove();
    await settle();
    expect(component.count()).toBe(0);
    expect(component.quoteService.quote()).toBeNull();
    http.expectNone('/api/orders/quote');
  });
  describe('catalogue refresh', () => {
    it('refreshes once on creation', () => {
      expect(refresh.refresh).toHaveBeenCalledTimes(1);
    });

    it('asks the catalogue again from the retry button and quotes anew when nothing changed', async () => {
      tokens.setToken('checkout', 'cart-token');
      await settle();
      http.expectOne('/api/orders/quote').flush('x', { status: 500, statusText: 'Error' });
      fixture.detectChanges();
      refresh.refresh.calls.reset();

      const retry = fixture.nativeElement.querySelector('.availability-state.error button') as HTMLButtonElement;
      retry.click();

      expect(refresh.refresh).toHaveBeenCalledTimes(1);
      tokens.setToken('checkout', 'retry-token');
      await settle();
      http.expectOne('/api/orders/quote').flush(quote);
    });

    it('asks the catalogue again on window focus and quotes anew when nothing changed', async () => {
      refresh.refresh.calls.reset();

      window.dispatchEvent(new Event('focus'));

      expect(refresh.refresh).toHaveBeenCalledTimes(1);
      tokens.setToken('checkout', 'focus-token');
      await settle();
      http.expectOne('/api/orders/quote').flush(quote);
    });
  });

  describe('line display', () => {
    it('shows a stored raw decimal size in the standard label', () => {
      component.cart.clear();
      component.cart.add({ ...storedItem, id: 'a::43.3333333333333', size: '43.3333333333333' });
      fixture.detectChanges();

      const text = String(fixture.nativeElement.textContent);
      expect(text).toContain('Veličina 43 1/3');
      expect(text).not.toContain('43.3333');
    });

    it('marks an unavailable line, blocks ordering and sends no quote', async () => {
      component.cart.syncLines([{ id, unavailable: true }]);
      tokens.setToken('checkout', 'cart-token');
      await settle();

      const root: HTMLElement = fixture.nativeElement;
      expect(root.querySelector('.row.unavailable')).not.toBeNull();
      expect(root.textContent).toContain('Ova veličina više nije dostupna. Uklonite stavku iz korpe.');
      expect(root.textContent).toContain('Neke stavke više nisu dostupne. Uklonite ih iz korpe da biste nastavili.');
      expect(root.querySelector<HTMLButtonElement>('.actions button.primary')?.disabled).toBeTrue();
      http.expectNone('/api/orders/quote');
    });

    it('warns when the quantity is above the stock', () => {
      component.cart.clear();
      component.cart.add({ ...storedItem, qty: 3, maxQty: 5 });
      component.cart.syncLines([{ id, maxQty: 2, unavailable: false }]);
      fixture.detectChanges();

      expect(fixture.nativeElement.textContent).toContain('Na stanju: 2. Smanjite količinu.');
    });
  });
});

describe('CartComponent with the real catalogue refresh', () => {
  let fixture: ComponentFixture<CartComponent>;
  let http: HttpTestingController;

  afterEach(() => {
    fixture.destroy();
    http.verify();
    window.localStorage.removeItem('beatovic_cart_v1');
  });

  it('quotes a stale line under the id the catalogue gives its size now', async () => {
    window.localStorage.setItem('beatovic_cart_v1', JSON.stringify([{
      id: 'old-id::43.3333333333333', productId: 'P', name: 'Patike', size: '43.3333333333333',
      qty: 1, unitPrice: { amount: 10, currency: 'BAM' },
    }]));
    await TestBed.configureTestingModule({
      imports: [CartComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideZonelessChangeDetection(), provideRouter([])],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(CartComponent);
    fixture.detectChanges();

    http.expectOne('/api/products/variants/P/details').flush({
      id: 'P', productName: 'Patike',
      attributes: [{ id: 'new-id', attributeId: 'a', attributeName: 'VELIČINA', attributeValueId: 'v',
        value: '43 1/3', displayValue: '43 1/3', quantity: 4 }],
    });
    TestBed.inject(TurnstileTokenService).setToken('checkout', 'cart-token');
    TestBed.tick();
    await new Promise<void>((resolve) => setTimeout(resolve, 220));
    TestBed.tick();

    const request = http.expectOne('/api/orders/quote');
    expect(request.request.body.orderItems[0].sizeVariantAttributeId).toBe('new-id');
    request.flush({ subtotal: 10, discountAmount: 0, totalPrice: 10 });
  });
});
