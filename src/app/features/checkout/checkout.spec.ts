import { registerLocaleData } from '@angular/common';
import localeBs from '@angular/common/locales/bs';
import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { LOCALE_ID, provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { Subject, of, throwError } from 'rxjs';

import { OrdersApiService } from '../../core/api/orders-api.service';
import { CreateUnregisteredOrderDTO, OrderQuoteDTO } from '../../core/api/orders.models';
import { CartRefreshService } from '../../core/cart/cart-refresh.service';
import { CartStore } from '../../core/cart/cart.store';
import { TurnstileTokenService } from '../../core/security/turnstile-token.service';
import { CheckoutComponent } from './checkout';

registerLocaleData(localeBs);

describe('CheckoutComponent', () => {
  let component: CheckoutComponent;
  let fixture: ComponentFixture<CheckoutComponent>;
  let cart: CartStore;
  let turnstile: TurnstileTokenService;
  let ordersApi: jasmine.SpyObj<OrdersApiService>;
  let refresh: jasmine.SpyObj<CartRefreshService>;

  const successfulQuote = (overrides: Partial<OrderQuoteDTO> = {}): OrderQuoteDTO => ({
    subtotal: 120,
    discountAmount: 18,
    totalPrice: 102,
    couponCode: 'SAVE10',
    couponType: 'PERCENTAGE',
    couponValue: 15,
    ...overrides,
  });

  const addCartItem = (
    id = 'size-attribute-a::M',
    qty = 1,
    productId = 'variant-a',
  ): void => {
    cart.add({
      id,
      productId,
      name: 'Test proizvod',
      sku: `SKU-${productId}`,
      displaySku: `DISPLAY-${productId}`,
      size: id.split('::')[1] ?? null,
      unitPrice: { amount: 50, currency: 'BAM' },
      qty,
      maxQty: 10,
    });
    TestBed.flushEffects();
    turnstile.setToken('checkout', 'initial-quote-token');
    component.quoteService.validateNow(cart.items()).subscribe();
    ordersApi.createOrderQuote.calls.reset();
  };

  const prepareQuote = (couponCode = 'SAVE10', email = 'kupac@example.com'): void => {
    component.form.controls.email.setValue(email);
    component.form.controls.couponCode.setValue(couponCode);
    turnstile.setToken('checkout', 'quote-turnstile-token');
  };

  beforeEach(async () => {
    window.localStorage.removeItem('beatovic_cart_v1');
    ordersApi = jasmine.createSpyObj<OrdersApiService>('OrdersApiService', [
      'createOrderQuote',
      'createUnregisteredOrder',
    ]);
    ordersApi.createOrderQuote.and.returnValue(of({ subtotal: 120, discountAmount: 0, totalPrice: 120 }));
    refresh = jasmine.createSpyObj<CartRefreshService>('CartRefreshService', ['refresh']);
    refresh.refresh.and.returnValue(of(false));

    await TestBed.configureTestingModule({
      imports: [CheckoutComponent],
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([]),
        provideHttpClient(),
        { provide: LOCALE_ID, useValue: 'bs' },
        { provide: OrdersApiService, useValue: ordersApi },
        { provide: CartRefreshService, useValue: refresh },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(CheckoutComponent);
    component = fixture.componentInstance;
    cart = TestBed.inject(CartStore);
    turnstile = TestBed.inject(TurnstileTokenService);
    fixture.detectChanges();
    TestBed.flushEffects();
  });

  afterEach(() => window.localStorage.removeItem('beatovic_cart_v1'));

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('renders decimal server totals and fixed coupons using the storefront locale', () => {
    addCartItem();
    prepareQuote();
    ordersApi.createOrderQuote.and.returnValue(of(successfulQuote({
      subtotal: 59.97, discountAmount: 19.20, totalPrice: 40.77,
      couponType: 'FIXED_AMOUNT', couponValue: 19.20,
    })));
    component.applyCoupon();
    fixture.detectChanges();

    expect(component.total().amount).toBe(40.77);
    expect(component.discountLabel()).toBe('19,20 KM');
    const root: HTMLElement = fixture.nativeElement;
    expect(root.querySelector('.totals')?.textContent).toContain('59,97');
    expect(root.querySelector('.discount')?.textContent).toContain('-19,20 KM');
    expect(root.querySelector('.trow.big')?.textContent).toContain('40,77 KM');
  });

  it('sends the current order snapshot and renders backend pricing as authoritative', () => {
    addCartItem('size-attribute-a::M', 2);
    prepareQuote('  Save10  ');
    ordersApi.createOrderQuote.and.returnValue(
      of(successfulQuote({ subtotal: 137, discountAmount: 23, totalPrice: 114 })),
    );

    component.applyCoupon();

    expect(ordersApi.createOrderQuote).toHaveBeenCalledOnceWith({
      email: 'kupac@example.com',
      couponCode: 'Save10',
      orderItems: [{ sizeVariantAttributeId: 'size-attribute-a', quantity: 2 }],
    });
    expect(component.originalTotal().amount).toBe(137);
    expect(component.discountAmount()).toBe(23);
    expect(component.total().amount).toBe(114);
    expect(component.appliedCoupon()?.code).toBe('SAVE10');
    expect(component.form.controls.couponCode.value).toBe('SAVE10');
    expect(turnstile.token('checkout')).toBeNull();

    fixture.detectChanges();
    const renderedText = String(fixture.nativeElement.textContent);
    expect(renderedText).toContain('Redovna cijena');
    expect(renderedText).toContain('Ukupno sa popustom');
  });

  it('shows the exact Serbian text/plain message from an HTTP 400 response', () => {
    addCartItem();
    prepareQuote('NEPOSTOJECI');
    ordersApi.createOrderQuote.and.returnValue(
      throwError(
        () =>
          new HttpErrorResponse({
            status: 400,
            error: 'Kupon ne postoji ili više nije aktivan.',
          }),
      ),
    );

    component.applyCoupon();

    expect(component.couponFeedback()).toEqual({
      kind: 'error',
      text: 'Kupon ne postoji ili više nije aktivan.',
    });
    expect(component.appliedCoupon()).toBeNull();
    expect(component.total().amount).toBeNull();

    fixture.detectChanges();
    expect(String(fixture.nativeElement.textContent)).toContain(
      'Kupon ne postoji ili više nije aktivan.',
    );
  });

  it('does not call the API for an empty coupon', () => {
    addCartItem();
    prepareQuote('   ');

    component.applyCoupon();

    expect(ordersApi.createOrderQuote).not.toHaveBeenCalled();
    expect(component.couponFeedback()?.text).toContain('Unesite kod kupona');
  });

  it('requires the checkout email and Turnstile token before requesting a quote', () => {
    addCartItem();
    component.form.controls.couponCode.setValue('SAVE10');

    component.applyCoupon();
    expect(ordersApi.createOrderQuote).not.toHaveBeenCalled();
    expect(component.couponFeedback()?.text).toContain('email adresu');

    component.form.controls.email.setValue('kupac@example.com');
    component.applyCoupon();
    expect(ordersApi.createOrderQuote).not.toHaveBeenCalled();
    expect(component.couponFeedback()?.text).toContain('sigurnosnu provjeru');
  });

  it('invalidates and requotes the same product with the updated quantity', () => {
    addCartItem('size-attribute-a::M', 1);
    prepareQuote();
    ordersApi.createOrderQuote.and.returnValues(
      of(successfulQuote()),
      of(successfulQuote({ subtotal: 240, discountAmount: 36, totalPrice: 204 })),
    );

    component.applyCoupon();
    cart.setQty('size-attribute-a::M', 2);
    TestBed.flushEffects();

    expect(component.appliedCoupon()).toBeNull();
    expect(component.quoteNeedsReapply()).toBeTrue();
    expect(component.couponFeedback()?.text).toContain('Korpa je izmijenjena');

    turnstile.setToken('checkout', 'new-quote-token');
    component.applyCoupon();

    expect(ordersApi.createOrderQuote.calls.mostRecent().args[0].orderItems).toEqual([
      { sizeVariantAttributeId: 'size-attribute-a', quantity: 2 },
    ]);
    expect(component.total().amount).toBe(204);
  });

  it('invalidates an applied quote when an item is removed', () => {
    addCartItem();
    prepareQuote();
    ordersApi.createOrderQuote.and.returnValue(of(successfulQuote()));
    component.applyCoupon();

    cart.remove('size-attribute-a::M');
    TestBed.flushEffects();

    expect(component.appliedCoupon()).toBeNull();
    expect(component.quoteNeedsReapply()).toBeTrue();
  });

  it('invalidates an applied quote when the coupon or email changes', () => {
    addCartItem();
    prepareQuote();
    ordersApi.createOrderQuote.and.returnValues(of(successfulQuote()), of(successfulQuote()));
    component.applyCoupon();

    component.form.controls.couponCode.setValue('SAVE20');
    expect(component.appliedCoupon()).toBeNull();
    expect(component.quoteNeedsReapply()).toBeTrue();

    turnstile.setToken('checkout', 'second-quote-token');
    component.applyCoupon();
    component.form.controls.email.setValue('drugi@example.com');

    expect(component.appliedCoupon()).toBeNull();
    expect(component.quoteNeedsReapply()).toBeTrue();
    expect(component.couponFeedback()?.text).toContain('Email je izmijenjen');
  });

  it('shows a safe message for network and server errors', () => {
    addCartItem();
    prepareQuote();
    ordersApi.createOrderQuote.and.returnValue(
      throwError(() => new HttpErrorResponse({ status: 503, error: 'internal stack trace' })),
    );

    component.applyCoupon();

    expect(component.couponFeedback()).toEqual({
      kind: 'error',
      text: 'Trenutno nije moguće provjeriti kupon. Pokušajte ponovo.',
    });
  });

  it('prevents duplicate parallel quote requests from rapid clicks', () => {
    const pendingQuote = new Subject<OrderQuoteDTO>();
    addCartItem();
    prepareQuote();
    ordersApi.createOrderQuote.and.returnValue(pendingQuote);

    component.applyCoupon();
    component.applyCoupon();

    expect(component.couponApplying()).toBeTrue();
    expect(ordersApi.createOrderQuote).toHaveBeenCalledTimes(1);

    pendingQuote.next(successfulQuote());
    pendingQuote.complete();
    expect(component.couponApplying()).toBeFalse();
  });

  it('does not apply a stale async response after the cart changes', () => {
    const pendingQuote = new Subject<OrderQuoteDTO>();
    addCartItem();
    prepareQuote();
    ordersApi.createOrderQuote.and.returnValue(pendingQuote);
    component.applyCoupon();

    cart.setQty('size-attribute-a::M', 2);
    TestBed.flushEffects();
    pendingQuote.next(successfulQuote());
    pendingQuote.complete();

    expect(component.appliedCoupon()).toBeNull();
    expect(component.quoteNeedsReapply()).toBeTrue();
  });

  it('keeps different variants as distinct quote items', () => {
    addCartItem('size-attribute-a::M', 1, 'variant-a');
    addCartItem('size-attribute-b::M', 3, 'variant-b');
    prepareQuote();
    ordersApi.createOrderQuote.and.returnValue(of(successfulQuote()));

    component.applyCoupon();

    expect(ordersApi.createOrderQuote.calls.mostRecent().args[0].orderItems).toEqual([
      { sizeVariantAttributeId: 'size-attribute-a', quantity: 1 },
      { sizeVariantAttributeId: 'size-attribute-b', quantity: 3 },
    ]);
  });

  it('sends only the successfully quoted coupon with the final order', () => {
    const pendingOrder = new Subject<never>();
    addCartItem('size-attribute-a::M', 2);
    prepareQuote('typed-code');
    ordersApi.createOrderQuote.and.returnValue(
      of(successfulQuote({ couponCode: 'CONFIRMED-CODE' })),
    );
    ordersApi.createUnregisteredOrder.and.returnValue(pendingOrder);
    component.applyCoupon();

    component.form.patchValue({
      fullName: 'Amar Hadžić',
      email: 'kupac@example.com',
      phoneNumber: '+387 61 123 456',
      address: 'Testna 1',
      municipality: 'Sarajevo',
      postalCode: '71000',
      privacyPolicyAccepted: true,
    });
    turnstile.setToken('checkout', 'order-turnstile-token');

    component.submit();

    const payload = ordersApi.createUnregisteredOrder.calls.mostRecent()
      .args[0] as CreateUnregisteredOrderDTO;
    expect(payload.couponCode).toBe('CONFIRMED-CODE');
    expect(payload.orderItems).toEqual([
      { sizeVariantAttributeId: 'size-attribute-a', quantity: 2 },
    ]);
    expect(ordersApi.createOrderQuote).toHaveBeenCalledTimes(1);
    expect(turnstile.token('checkout')).toBe('order-turnstile-token');
  });

  const fillOrderForm = (): void => {
    component.form.patchValue({
      fullName: 'Amar Hadžić',
      email: 'kupac@example.com',
      phoneNumber: '+387 61 123 456',
      address: 'Testna 1',
      municipality: 'Sarajevo',
      postalCode: '71000',
      privacyPolicyAccepted: true,
    });
    turnstile.setToken('checkout', 'order-turnstile-token');
  };

  const rejectOrder = (status: number, body: unknown): jasmine.Spy => {
    const navigate = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    addCartItem('size-attribute-a::43.3333333333333', 2);
    fillOrderForm();
    refresh.refresh.calls.reset();
    ordersApi.createUnregisteredOrder.and.returnValue(
      throwError(() => new HttpErrorResponse({ status, error: body })),
    );
    component.submit();
    return navigate;
  };

  const requoteAfterRejection = async (): Promise<void> => {
    ordersApi.createOrderQuote.calls.reset();
    turnstile.setToken('checkout', 'fresh-token');
    TestBed.tick();
    await new Promise<void>((resolve) => setTimeout(resolve, 220));
    TestBed.tick();
  };

  const rejections: Array<[string, number, string, string]> = [
    [
      'a stock sentence with a raw decimal size',
      400,
      'Nedovoljna količina na zalihama za proizvod SKU: X, veličina: 43.3333333333333.',
      'Nedovoljna količina na zalihama za proizvod SKU: X, veličina: 43 1/3.',
    ],
    [
      'a size that is no longer available',
      400,
      'Odabrana veličina više nije dostupna.',
      'Odabrana veličina više nije dostupna.',
    ],
    [
      'a stock conflict with the plain text body the backend sends',
      409,
      'Data has been modified by another process. Please refresh and try again.',
      'Zaliha se promijenila tokom naručivanja. Uredite korpu i ponovite obračun.',
    ],
    [
      'a locked stock row answered with the backend sentence',
      503,
      'The product is currently being updated. Please try again in a few seconds.',
      'Zalihe se trenutno ažuriraju. Pokušajte ponovo za nekoliko sekundi.',
    ],
  ];

  for (const [name, status, body, message] of rejections) {
    it(`stays on the page, keeps the cart, refreshes it and prices it again after ${name}`, async () => {
      const navigate = rejectOrder(status, body);

      expect(navigate).not.toHaveBeenCalled();
      expect(cart.itemsCount()).toBe(2);
      expect(component.errorMsg()).toBe(message);
      expect(component.quoteService.canCheckout()).toBeFalse();
      expect(component.quoteService.quote()).toBeNull();
      expect(refresh.refresh).toHaveBeenCalledTimes(1);

      await requoteAfterRejection();

      expect(ordersApi.createOrderQuote).toHaveBeenCalledTimes(1);
    });
  }

  it('still leaves for the error result page after a server error on the final order', () => {
    const navigate = rejectOrder(500, 'boom');

    expect(navigate).toHaveBeenCalledTimes(1);
    expect(navigate.calls.mostRecent().args[1]).toEqual(
      jasmine.objectContaining({ queryParams: { status: 'error' } }),
    );
    expect(refresh.refresh).not.toHaveBeenCalled();
  });

  it('leaves for the error result page after a 503 with an HTML gateway body', () => {
    const navigate = rejectOrder(503, '<html><body>503 Service Temporarily Unavailable</body></html>');

    expect(navigate).toHaveBeenCalledTimes(1);
    expect(navigate.calls.mostRecent().args[1]).toEqual(
      jasmine.objectContaining({ queryParams: { status: 'error' } }),
    );
    expect(refresh.refresh).not.toHaveBeenCalled();
  });

  it('shows the standardized size in the order summary', () => {
    addCartItem('size-attribute-a::43.3333333333333');
    fixture.detectChanges();

    const text = String(fixture.nativeElement.textContent);
    expect(text).toContain('Veličina: 43 1/3');
    expect(text).not.toContain('43.3333');
  });

  it('shows a note for a line that is no longer available', () => {
    addCartItem();
    cart.syncLines([{ id: 'size-attribute-a::M', unavailable: true }]);
    fixture.detectChanges();

    const row = fixture.nativeElement.querySelector('.sum-row.unavailable') as HTMLElement;
    expect(row).not.toBeNull();
    expect(row.textContent).toContain('Ova veličina više nije dostupna.');
  });

  it('refreshes the cart once on creation and again on window focus', () => {
    expect(refresh.refresh).toHaveBeenCalledTimes(1);
    addCartItem();

    window.dispatchEvent(new Event('focus'));

    expect(refresh.refresh).toHaveBeenCalledTimes(2);
  });

  it('quotes a cart without a coupon and allows a valid final order with a fresh token', () => {
    addCartItem();
    component.form.patchValue({
      fullName: 'Amar Hadžić', email: 'kupac@example.com', phoneNumber: '+387 61 123 456',
      address: 'Testna 1', municipality: 'Sarajevo', postalCode: '71000', privacyPolicyAccepted: true,
    });
    expect(component.originalTotal().amount).toBe(120);
    expect(component.total().amount).toBe(120);
    expect(component.canSubmit()).toBeFalse();
    turnstile.setToken('checkout', 'final-order-token');
    expect(component.canSubmit()).toBeTrue();
    ordersApi.createUnregisteredOrder.and.returnValue(new Subject<never>());
    component.submit();
    expect(ordersApi.createOrderQuote).not.toHaveBeenCalled();
    expect(ordersApi.createUnregisteredOrder).toHaveBeenCalledTimes(1);
    expect(ordersApi.createUnregisteredOrder.calls.mostRecent().args[0].couponCode).toBeUndefined();
  });

  it('blocks same-tick submission when quantity no longer matches the quote', () => {
    addCartItem();
    component.form.patchValue({
      fullName: 'Amar Hadžić', email: 'kupac@example.com', phoneNumber: '+387 61 123 456',
      address: 'Testna 1', municipality: 'Sarajevo', postalCode: '71000', privacyPolicyAccepted: true,
    });
    turnstile.setToken('checkout', 'final-order-token');
    cart.inc('size-attribute-a::M');
    component.submit();
    expect(ordersApi.createUnregisteredOrder).not.toHaveBeenCalled();
    expect(component.canSubmit()).toBeFalse();
  });

  it('keeps the coupon code after quantity change and does not request a second plain quote', async () => {
    addCartItem();
    prepareQuote();
    ordersApi.createOrderQuote.and.returnValue(of(successfulQuote()));
    component.applyCoupon();
    cart.inc('size-attribute-a::M');
    TestBed.tick();
    turnstile.setToken('checkout', 'replacement-token');
    TestBed.tick();
    await new Promise<void>((resolve) => setTimeout(resolve, 220));
    expect(component.form.controls.couponCode.value).toBe('SAVE10');
    expect(component.quoteNeedsReapply()).toBeTrue();
    expect(component.total().amount).toBeNull();
    expect(ordersApi.createOrderQuote).toHaveBeenCalledTimes(1);
    component.applyCoupon();
    expect(ordersApi.createOrderQuote.calls.mostRecent().args[0].couponCode).toBe('SAVE10');
    expect(ordersApi.createOrderQuote.calls.mostRecent().args[0].orderItems[0].quantity).toBe(2);
  });

});
