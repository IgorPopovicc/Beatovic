import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { ProductDetails } from './product-details';
import { ProductDetailsResolved, productDetailsResolver } from './product-details.resolver';

describe('Product details direct navigation stock gate', () => {
  beforeEach(() => TestBed.configureTestingModule({ providers: [
    provideZonelessChangeDetection(), provideHttpClient(), provideHttpClientTesting(),
    provideRouter([{ path: 'product/:id', component: ProductDetails,
      resolve: { product: productDetailsResolver } }]),
  ] }));

  for (const quantity of [0, 2]) {
    it(`renders the correct purchase state for stock ${quantity}`, async () => {
      const harness = await RouterTestingHarness.create();
      const navigation = harness.navigateByUrl('/product/variant-id', ProductDetails);
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      const http = TestBed.inject(HttpTestingController);
      http.expectOne('/api/products/variants/variant-id/details').flush({
        id: 'variant-id', productName: 'Test proizvod', finalPrice: 100,
        attributes: [{ id: 'size-id', attributeId: 'size', attributeName: 'VELICINA',
          attributeValueId: 'medium', value: 'M', quantity }],
        relatedProducts: [], images: [],
      });
      const component = await navigation;
      harness.detectChanges();
      expect(component.notFound()).toBe(quantity === 0);
      if (quantity === 0) {
        expect(harness.routeNativeElement?.textContent).toContain('Proizvod nije dostupan');
        expect(component.canAddToCart()).toBeFalse();
      } else {
        component.selectSize('M');
        expect(component.canAddToCart()).toBeTrue();
      }
      http.verify();
    });
  }
});

describe('Product details resolver sizes', () => {
  beforeEach(() => TestBed.configureTestingModule({ providers: [
    provideZonelessChangeDetection(), provideHttpClient(), provideHttpClientTesting(),
    provideRouter([{ path: 'product/:id', component: ProductDetails,
      resolve: { product: productDetailsResolver } }]),
  ] }));

  type SizeEntry = { id: string; value: string; displayValue?: string | null; quantity: number };

  // Opens the product page on a public variant-details response that holds these size entries.
  async function resolveSizes(entries: SizeEntry[]) {
    const harness = await RouterTestingHarness.create();
    const navigation = harness.navigateByUrl('/product/variant-id', ProductDetails);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    const http = TestBed.inject(HttpTestingController);
    http.expectOne('/api/products/variants/variant-id/details').flush({
      id: 'variant-id', productName: 'Test proizvod', finalPrice: 100,
      attributes: entries.map((entry) => ({
        attributeId: 'size', attributeName: 'VELICINA', attributeValueId: `value-of-${entry.id}`,
        ...entry,
      })),
      relatedProducts: [], images: [],
    });
    await navigation;
    harness.detectChanges();
    http.verify();

    const page = harness.routeNativeElement as HTMLElement;
    return {
      resolved: TestBed.inject(Router).routerState.snapshot.root.firstChild?.data[
        'product'
      ] as ProductDetailsResolved,
      shownSizes: Array.from(page.querySelectorAll('.size-value')).map((size) =>
        String(size.textContent).trim(),
      ),
      pageText: String(page.textContent),
    };
  }

  it('takes a grouped size as the API sends it: label, group stock and the id to order with', async () => {
    const { resolved, shownSizes } = await resolveSizes([
      { id: 'rep', value: '41 1/3', displayValue: '41 1/3', quantity: 5 },
    ]);

    expect(resolved.sizes).toEqual(['41 1/3']);
    expect(resolved.sizeQtyMap).toEqual({ '41 1/3': 5 });
    expect(resolved.sizeAttrElementIdMap).toEqual({ '41 1/3': 'rep' });
    expect(shownSizes).toEqual(['41 1/3']);
  });

  it('gives an ungrouped raw decimal the standard label while its id and stock stay its own', async () => {
    const { resolved, shownSizes, pageText } = await resolveSizes([
      {
        id: 'raw-assignment',
        value: '44.6666666666667',
        displayValue: '44.6666666666667',
        quantity: 3,
      },
    ]);

    expect(resolved.sizes).toEqual(['44 2/3']);
    expect(resolved.sizeQtyMap).toEqual({ '44 2/3': 3 });
    expect(resolved.sizeAttrElementIdMap).toEqual({ '44 2/3': 'raw-assignment' });
    expect(shownSizes).toEqual(['44 2/3']);
    expect(pageText).not.toContain('44.6666666666667');
  });

  it('sorts fraction sizes between the whole sizes around them', async () => {
    const { resolved, shownSizes } = await resolveSizes([
      { id: 'd', value: '42', displayValue: '42', quantity: 1 },
      { id: 'c', value: '41 1/3', displayValue: '41 1/3', quantity: 1 },
      { id: 'b', value: '40 2/3', displayValue: '40 2/3', quantity: 1 },
      { id: 'a', value: '40', displayValue: '40', quantity: 1 },
    ]);

    expect(resolved.sizes).toEqual(['40', '40 2/3', '41 1/3', '42']);
    expect(shownSizes).toEqual(['40', '40 2/3', '41 1/3', '42']);
  });

  it('falls back to value when displayValue is empty or missing', async () => {
    const { resolved } = await resolveSizes([
      { id: 'empty', value: '42', displayValue: '', quantity: 1 },
      { id: 'blank', value: '43', displayValue: '   ', quantity: 2 },
      { id: 'null', value: '44', displayValue: null, quantity: 3 },
      { id: 'missing', value: '45', quantity: 4 },
    ]);

    expect(resolved.sizes).toEqual(['42', '43', '44', '45']);
    expect(resolved.sizeQtyMap).toEqual({ '42': 1, '43': 2, '44': 3, '45': 4 });
    expect(resolved.sizeAttrElementIdMap).toEqual({
      '42': 'empty', '43': 'blank', '44': 'null', '45': 'missing',
    });
  });

  // Two spellings the backend has not grouped cannot be ordered as one line, so their stock is
  // never added up. The entry with more stock stands for the size, wherever it is in the response.
  const twoSpellings: SizeEntry[] = [
    { id: 'less-stock', value: '43 1/3', displayValue: '43 1/3', quantity: 2 },
    { id: 'more-stock', value: '43,1/3', displayValue: '43,1/3', quantity: 3 },
  ];
  for (const [order, entries] of [
    ['last', twoSpellings],
    ['first', [...twoSpellings].reverse()],
  ] as const) {
    it(`does not sum two entries with one label and keeps the larger stock with its id (larger ${order})`, async () => {
      const { resolved, shownSizes } = await resolveSizes([...entries]);

      expect(resolved.sizes).toEqual(['43 1/3']);
      expect(resolved.sizeQtyMap).toEqual({ '43 1/3': 3 });
      expect(resolved.sizeAttrElementIdMap).toEqual({ '43 1/3': 'more-stock' });
      expect(shownSizes).toEqual(['43 1/3']);
    });
  }
});
