import { PLATFORM_ID, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { CartStore } from '../../../core/cart/cart.store';
import { CartAddToastComponent } from './cart-add-toast';

describe('CartAddToastComponent', () => {
  beforeEach(() => {
    window.localStorage.removeItem('beatovic_cart_v1');
    TestBed.configureTestingModule({
      imports: [CartAddToastComponent],
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([]),
        { provide: PLATFORM_ID, useValue: 'browser' },
      ],
    });
  });
  afterEach(() => window.localStorage.removeItem('beatovic_cart_v1'));

  it('shows the standardized size in the subtitle', () => {
    const fixture = TestBed.createComponent(CartAddToastComponent);
    TestBed.inject(CartStore).add({
      id: 'a::43.3333333333333',
      productId: 'p',
      name: 'Patike',
      size: '43.3333333333333',
      unitPrice: { amount: 10, currency: 'BAM' },
    });
    TestBed.tick();
    fixture.detectChanges();

    expect(fixture.componentInstance.subtitle()).toBe('Patike, veličina 43 1/3');
    expect(fixture.nativeElement.textContent).not.toContain('43.3333');
    fixture.destroy();
  });
});
