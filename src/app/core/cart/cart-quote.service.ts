import { HttpErrorResponse } from '@angular/common/http';
import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { EMPTY, Observable, Subject, defer, throwError } from 'rxjs';
import { catchError, debounceTime, filter, finalize, switchMap, take, takeUntil, tap } from 'rxjs/operators';

import { OrdersApiService } from '../api/orders-api.service';
import { CreateOrderQuoteDTO, OrderQuoteDTO } from '../api/orders.models';
import { TurnstileTokenService } from '../security/turnstile-token.service';
import { formatSizeLabel } from '../../shared/utils/size-label';
import { CartRefreshService } from './cart-refresh.service';
import { CartItem, cartLineAssignmentId } from './cart.store';

type QuoteOptions = Pick<CreateOrderQuoteDTO, 'couponCode' | 'email'>;

const UNAVAILABLE_LINES = 'Neke stavke više nisu dostupne. Uklonite ih iz korpe da biste nastavili.';
const STOCK_CHANGED = 'Zaliha se promijenila tokom naručivanja. Uredite korpu i ponovite obračun.';
const STOCK_BUSY = 'Zalihe se trenutno ažuriraju. Pokušajte ponovo za nekoliko sekundi.';

/**
 * Text of a backend answer that turns the cart itself down (a size is gone, stock is short), or
 * null for any other failure. The backend sends these as HTTP 400 with a plain sentence, a
 * concurrent stock change as HTTP 409, and stock that is locked by an update as HTTP 503.
 */
export function cartRejectionMessage(error: unknown): string | null {
  const status = Number((error as { status?: unknown } | null)?.status ?? 0);
  if (status === 409) return STOCK_CHANGED;

  const body = (error as { error?: unknown } | null)?.error;
  // The backend answers a locked stock row with a sentence; a gateway that is down answers HTML.
  if (status === 503) {
    return typeof body === 'string' && body.trim() && !body.includes('<') ? STOCK_BUSY : null;
  }
  if (status !== 400 || typeof body !== 'string') return null;

  const text = body.trim();
  if (!text || /kupon|coupon/i.test(text)) return null;

  // The sentence quotes the stored size, which for a size without a group is the raw spelling.
  return text.replace(
    /(veličina:\s*)(.+?)(\.?)$/u,
    (_match, head: string, size: string, stop: string) => `${head}${formatSizeLabel(size)}${stop}`,
  );
}

// Scoped to the cart/checkout component so navigation cancels pending requests.
@Injectable()
export class CartQuoteService {
  private readonly destroyRef = inject(DestroyRef);
  private readonly ordersApi = inject(OrdersApiService);
  private readonly tokens = inject(TurnstileTokenService);
  private readonly cartRefresh = inject(CartRefreshService);
  private readonly token$ = toObservable(computed(() => this.tokens.token('checkout')));
  private readonly scheduled = new Subject<CreateOrderQuoteDTO | null>();
  private readonly cancelled = new Subject<void>();
  private readonly quotedKey = signal<string | null>(null);
  /** Cart the backend turned down last. Asking again for the same cart gives the same answer. */
  private rejectedKey: string | null = null;

  readonly quote = signal<OrderQuoteDTO | null>(null);
  readonly loading = signal(false);
  readonly waitingForVerification = signal(false);
  readonly error = signal<string | null>(null);
  readonly canCheckout = computed(() => this.quote() !== null && !this.loading() && !this.error());

  constructor() {
    this.scheduled.pipe(
      debounceTime(180),
      switchMap((payload) => payload ? this.token$.pipe(
        // Check the current token too: toObservable may still hold the consumed token.
        filter((token) => !!token && token === this.tokens.token('checkout')),
        take(1),
        switchMap(() => this.requestQuote(payload)),
        takeUntil(this.cancelled),
        catchError(() => EMPTY),
      ) : EMPTY),
      takeUntilDestroyed(),
    ).subscribe();
  }

  invalidate(): void {
    this.cancelled.next();
    this.scheduled.next(null);
    this.rejectedKey = null;
    this.quotedKey.set(null);
    this.quote.set(null);
    this.loading.set(false);
    this.waitingForVerification.set(false);
    this.error.set(null);
  }

  /**
   * Prices the cart once a verification token is there. `retry` asks again even for a cart the
   * backend has just turned down; without it such a cart keeps its message, because the cart is
   * also re-read from the catalogue after a rejection and that alone must not start a new quote.
   */
  scheduleValidation(items: CartItem[], options: QuoteOptions = {}, retry = false): void {
    const payload = this.payload(items, options);
    if (!retry && this.error() && this.rejectedKey === JSON.stringify(payload)) return;

    this.invalidate();
    if (!items.length) return;
    if (items.some((item) => item.unavailable)) {
      this.error.set(UNAVAILABLE_LINES);
      return;
    }
    this.waitingForVerification.set(true);
    this.scheduled.next(payload);
  }

  validateNow(items: CartItem[], options: QuoteOptions = {}): Observable<OrderQuoteDTO> {
    return defer(() => {
      this.invalidate();
      if (items.some((item) => item.unavailable)) {
        this.error.set(UNAVAILABLE_LINES);
        return throwError(() => new Error('Unavailable cart items'));
      }
      return this.requestQuote(this.payload(items, options));
    });
  }

  matches(items: CartItem[], options: QuoteOptions = {}): boolean {
    return this.canCheckout() && this.quotedKey() === JSON.stringify(this.payload(items, options));
  }

  private payload(items: CartItem[], options: QuoteOptions): CreateOrderQuoteDTO {
    return {
      orderItems: items.map((item) => ({
        sizeVariantAttributeId: cartLineAssignmentId(item.id),
        quantity: item.qty,
      })),
      ...(options.couponCode ? { couponCode: options.couponCode } : {}),
      ...(options.email ? { email: options.email } : {}),
    };
  }

  private requestQuote(payload: CreateOrderQuoteDTO): Observable<OrderQuoteDTO> {
    if (!payload.orderItems.length || payload.orderItems.some((item) =>
      !item.sizeVariantAttributeId || !Number.isInteger(item.quantity) || item.quantity < 1
    )) {
      this.error.set('Stavke u korpi nisu ispravne. Uredite korpu prije naručivanja.');
      this.waitingForVerification.set(false);
      return throwError(() => new Error('Invalid cart items'));
    }
    if (!this.tokens.hasToken('checkout')) {
      this.waitingForVerification.set(true);
      this.error.set('Potvrdite sigurnosnu provjeru za obračun korpe.');
      return throwError(() => new Error('Missing Turnstile token'));
    }

    this.waitingForVerification.set(false);
    this.loading.set(true);
    return this.ordersApi.createOrderQuote(payload).pipe(
      tap((response) => {
        // Swagger has no per-item results. A complete successful quote validates the batch.
        if (!response || ![response.subtotal, response.discountAmount, response.totalPrice]
          .every((value) => typeof value === 'number' && Number.isFinite(value) && value >= 0) ||
          (payload.couponCode && !response.couponCode?.trim())) {
          throw new Error('Incomplete order quote');
        }
        this.quote.set(response);
        this.quotedKey.set(JSON.stringify(payload));
      }),
      catchError((error: unknown) => {
        this.quote.set(null);
        this.quotedKey.set(null);
        const rejection = error instanceof HttpErrorResponse && error.status === 400
          ? cartRejectionMessage(error)
          : null;
        this.error.set(rejection ?? (error instanceof HttpErrorResponse && error.status === 400 &&
          typeof error.error === 'string' && error.error.trim()
          ? error.error.trim()
          : error instanceof HttpErrorResponse && error.status === 403
            ? 'Sigurnosna provjera nije uspjela. Potvrdite je ponovo.'
            : 'Trenutno nije moguće provjeriti dostupnost i obračun korpe. Pokušajte ponovo.'));
        if (rejection) {
          this.rejectedKey = JSON.stringify(payload);
          // The answer names no line. Reading the catalogue again finds the size that moved to
          // another id or sold out; a changed cart is then priced again by the page.
          this.cartRefresh.refresh().pipe(takeUntilDestroyed(this.destroyRef)).subscribe();
        }
        return throwError(() => error);
      }),
      takeUntil(this.cancelled),
      takeUntilDestroyed(this.destroyRef),
      finalize(() => {
        this.loading.set(false);
        // Tokens are single-use, including failures and cancelled HTTP requests.
        this.tokens.reset('checkout');
      }),
    );
  }
}
