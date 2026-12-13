// src/app/pages/cart/cart.ts
import { CommonModule } from '@angular/common';
import { Component, HostListener, computed, effect, inject, signal, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { CartStore } from '../../core/cart/cart.store';
import { ConfirmDialog } from '../../shared/ui/confirm-dialog/confirm-dialog';
import { currencyDisplayLabel } from '../../shared/utils/currency';
import { ProductImageComponent } from '../../shared/ui/product-image/product-image';
import { TurnstileWidgetComponent } from '../../shared/ui/turnstile-widget/turnstile-widget';
import { CartQuoteService } from '../../core/cart/cart-quote.service';
import { CartRefreshService } from '../../core/cart/cart-refresh.service';
import { cartItemsLabel } from '../../shared/utils/plural';
import { formatSizeLabel } from '../../shared/utils/size-label';

@Component({
  selector: 'app-cart',
  standalone: true,
  imports: [CommonModule, RouterLink, ConfirmDialog, ProductImageComponent, TurnstileWidgetComponent],
  providers: [CartQuoteService],
  templateUrl: './cart.html',
  styleUrl: './cart.scss',
})
export class CartComponent {
  cart = inject(CartStore);
  readonly quoteService = inject(CartQuoteService);
  private readonly cartRefresh = inject(CartRefreshService);
  private router = inject(Router);

  items = this.cart.items;
  count = this.cart.itemsCount;
  itemsLabel = computed(() => cartItemsLabel(this.count()));

  subtotal = computed(() => ({
    amount: this.quoteService.quote()?.subtotal ?? null,
    currency: this.cart.subtotal().currency,
  }));
  total = computed(() => ({ ...this.subtotal(), amount: this.quoteService.quote()?.totalPrice ?? null }));
  toFree = computed(() => ({
    amount: Math.max(0, this.cart.freeShippingThreshold().amount - (this.total().amount ?? 0)),
    currency: this.subtotal().currency,
  }));
  progress = computed(() => {
    const threshold = this.cart.freeShippingThreshold().amount;
    return threshold > 0 ? Math.min(1, (this.total().amount ?? 0) / threshold) : 0;
  });
  readonly canCheckout = computed(
    () => this.count() > 0 && this.quoteService.matches(this.items()),
  );

  confirmOpen = signal(false);
  private pendingRemoveId = signal<string | null>(null);
  confirmMessage = signal('Želite li ukloniti ovaj proizvod iz korpe?');

  constructor() {
    effect(() => {
      const items = this.items();
      untracked(() => this.quoteService.scheduleValidation(items));
    });
    // The saved cart can be older than the catalogue: a size may be sold under another id now.
    this.cartRefresh.refresh().subscribe();
  }

  currencyLabel(currency: unknown): string {
    return currencyDisplayLabel(currency);
  }

  /** A cart saved before sizes were standardized still holds the old spelling. */
  sizeLabel(size: string | null | undefined): string {
    return formatSizeLabel(size);
  }

  goCheckout() {
    if (!this.canCheckout()) return;
    this.router.navigateByUrl('/checkout');
  }

  decrease(id: string): void {
    this.cart.dec(id);
  }

  increase(id: string): void {
    this.cart.inc(id);
  }

  @HostListener('window:focus')
  refreshAvailability(): void {
    if (this.items().length === 0) return;
    // A changed cart is priced again by the effect above; an unchanged one is asked again here.
    this.cartRefresh.refresh().subscribe((changed) => {
      if (!changed) this.quoteService.scheduleValidation(this.items(), {}, true);
    });
  }

  askRemove(id: string, name?: string) {
    this.pendingRemoveId.set(id);
    this.confirmMessage.set(
      name
        ? `Želite li ukloniti „${name}“ iz korpe?`
        : 'Želite li ukloniti ovaj proizvod iz korpe?',
    );
    this.confirmOpen.set(true);
  }

  closeConfirm() {
    this.confirmOpen.set(false);
    this.pendingRemoveId.set(null);
  }

  confirmRemove() {
    const id = this.pendingRemoveId();
    if (id) this.cart.remove(id);
    this.closeConfirm();
  }
}
