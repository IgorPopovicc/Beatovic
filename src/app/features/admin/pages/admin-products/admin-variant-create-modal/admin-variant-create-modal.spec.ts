import { provideRouter } from '@angular/router';
import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { of, throwError } from 'rxjs';

import { AdminVariantCreateModal } from './admin-variant-create-modal';
import { AdminProductsApi } from '../../../../../core/admin-api/admin-products-api';
import { AdminAttributesApi } from '../../../../../core/admin-api/admin-attributes-api';
import { AttributeValueDTO, Product, ProductVariant } from '../../../../../core/admin-api/admin-products.models';

describe('AdminVariantCreateModal', () => {
  let component: AdminVariantCreateModal;
  let fixture: ComponentFixture<AdminVariantCreateModal>;
  let productsApi: jasmine.SpyObj<AdminProductsApi>;
  let attributesApi: jasmine.SpyObj<AdminAttributesApi>;

  beforeEach(async () => {
    productsApi = jasmine.createSpyObj<AdminProductsApi>('AdminProductsApi', [
      'searchProduct',
      'getProduct',
      'createVariantMultipart',
    ]);
    productsApi.searchProduct.and.returnValue(of([]));
    productsApi.getProduct.and.returnValue(of({
      id: 'product-id',
      productName: 'Proizvod',
      productDescription: 'Opis',
      productSku: 'PRODUCT-SKU',
      categories: [],
      variants: [],
    }));

    attributesApi = jasmine.createSpyObj<AdminAttributesApi>('AdminAttributesApi', [
      'getAttributes',
      'getAttributeValues',
    ]);
    attributesApi.getAttributes.and.returnValue(of([]));
    attributesApi.getAttributeValues.and.returnValue(of([]));

    await TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideZonelessChangeDetection(),
        { provide: AdminProductsApi, useValue: productsApi },
        { provide: AdminAttributesApi, useValue: attributesApi },
      ],
      imports: [AdminVariantCreateModal],
    }).compileComponents();

    fixture = TestBed.createComponent(AdminVariantCreateModal);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
    expect(component.form.controls.priority.value).toBe('NONE');
  });

  it('loads existing variants from the selected product UUID', () => {
    const product: Product = {
      id: 'product-id',
      productName: 'Colmar model',
      productDescription: 'Opis',
      productSku: 'PRODUCT-SKU',
      categories: [],
      variants: [
        {
          id: 'variant-id',
          sku: 'MODEL-SKU',
          displaySku: 'MODEL SKU',
          colorVariantAttributeValue: 'Crna',
        },
      ],
    };

    const productDetails: Product = {
      ...product,
      variants: [
        {
          id: 'authoritative-variant-id',
          sku: 'PRODUCT-SKU-MODEL-SKU',
          displaySku: 'PRODUCT-SKU-MODEL-SKU',
          colorVariantAttributeValue: 'Crna',
        },
      ],
    };
    productsApi.getProduct.and.returnValue(of(productDetails));

    component.selectProduct(product);

    expect(productsApi.getProduct).toHaveBeenCalledOnceWith('product-id');
    expect(component.variants()).toEqual(productDetails.variants ?? []);
    expect(component.selectedProduct()).toEqual(productDetails);
    expect(component.variantsLoaded()).toBeTrue();
    expect(component.variantsError()).toBeNull();
  });

  describe('size originals', () => {
    const sizeValues: AttributeValueDTO[] = [
      { id: 's-xl', value: 'XL' },
      { id: 's-44-dec', value: '44.6666666666667' },
      { id: 's-41-dot', value: '41.1/3', filterGroupId: 'g41', filterGroupLabel: '41 1/3' },
      { id: 's-44-frac', value: '44 2/3', filterGroupId: 'g44', filterGroupLabel: '44 2/3' },
      { id: 's-41-comma', value: '41,1/3', filterGroupId: 'g41', filterGroupLabel: '41 1/3' },
    ];
    const product: Product = {
      id: 'product-id',
      productName: 'Proizvod',
      productDescription: 'Opis',
      productSku: 'PRODUCT-SKU',
      categories: [],
      variants: [],
    };

    const el = () => fixture.nativeElement as HTMLElement;
    const items = () => Array.from(el().querySelectorAll<HTMLElement>('.sizes-grid .size-item'));
    const itemFor = (original: string) =>
      items().find((i) => i.querySelector('.lbl')?.textContent?.trim() === original)!;

    async function setupSizes(): Promise<void> {
      attributesApi.getAttributes.and.returnValue(
        of([
          { id: 'a-color', name: 'BOJA' },
          { id: 'a-size', name: 'VELICINA' },
          { id: 'a-gender', name: 'POL' },
        ]),
      );
      attributesApi.getAttributeValues.and.callFake((id: string) =>
        of(
          id === 'a-size'
            ? sizeValues
            : id === 'a-color'
              ? [{ id: 'c-1', value: 'Crna' }]
              : [{ id: 'g-1', value: 'Muški' }],
        ),
      );
      fixture = TestBed.createComponent(AdminVariantCreateModal);
      component = fixture.componentInstance;
      fixture.detectChanges();
      component.selectProduct(product);
      component.openCreateForm();
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
    }

    function check(original: string): void {
      const box = itemFor(original).querySelector('input[type="checkbox"]') as HTMLInputElement;
      box.click();
      fixture.detectChanges();
    }

    function typeQty(original: string, qty: number): void {
      const input = itemFor(original).querySelector('input.qty') as HTMLInputElement;
      input.value = String(qty);
      input.dispatchEvent(new Event('input'));
      fixture.detectChanges();
    }

    beforeEach(async () => {
      await setupSizes();
    });

    it('renders every original as its own option with the original text', () => {
      const labels = items().map((i) => i.querySelector('.lbl')!.textContent!.trim());
      expect(labels.length).toBe(5);
      expect([...labels].sort()).toEqual(sizeValues.map((s) => s.value).sort());
    });

    it('shows the group badge on both 41 spellings and nowhere else', () => {
      const badge = (original: string) =>
        itemFor(original).querySelector('.size-group-badge')?.textContent?.trim() ?? null;

      expect(badge('41.1/3')).toBe('kupac vidi: 41 1/3');
      expect(badge('41,1/3')).toBe('kupac vidi: 41 1/3');
      expect(badge('44 2/3')).toBeNull();
      expect(badge('XL')).toBeNull();
      expect(badge('44.6666666666667')).toBeNull();
    });

    it('orders options by size, keeping equivalent spellings together', () => {
      const labels = items().map((i) => i.querySelector('.lbl')!.textContent!.trim());
      expect(new Set(labels.slice(0, 2))).toEqual(new Set(['41.1/3', '41,1/3']));
      expect(labels[labels.length - 1]).toBe('XL');
    });

    it('offers the link action only on the ungrouped value with an equivalent peer', () => {
      const withLink = items()
        .filter((i) => i.querySelector('button.size-link-btn'))
        .map((i) => i.querySelector('.lbl')!.textContent!.trim());

      expect(withLink).toEqual(['44.6666666666667']);
      expect(el().querySelector('app-admin-size-group-link')).toBeNull();
    });

    it('opens the link dialog without toggling the checkbox', () => {
      const btn = itemFor('44.6666666666667').querySelector(
        'button.size-link-btn',
      ) as HTMLButtonElement;
      btn.click();
      fixture.detectChanges();

      expect(component.linkTarget()?.id).toBe('s-44-dec');
      expect(component.isSizeSelected('s-44-dec')).toBeFalse();
      expect(el().querySelector('app-admin-size-group-link')).not.toBeNull();
    });

    it('sends one attributes entry per selected original with its own id and quantity', () => {
      productsApi.createVariantMultipart.and.returnValue(of({} as ProductVariant));
      check('41.1/3');
      check('41,1/3');
      typeQty('41.1/3', 2);
      typeQty('41,1/3', 3);

      component.form.patchValue({ price: 10, colorValueId: 'c-1', genderValueId: 'g-1' });
      component.files.set([{ _id: 'f1', file: new File(['x'], 'a.jpg', { type: 'image/jpeg' }) }]);
      component.submit();

      expect(productsApi.createVariantMultipart).toHaveBeenCalledTimes(1);
      const dto = productsApi.createVariantMultipart.calls.mostRecent().args[0];
      const sizes = dto.attributes.filter((a) => a.attributeId === 'a-size');

      expect(sizes.length).toBe(2);
      expect(sizes.map((a) => [a.attributeValueId, a.value, a.quantity]).sort()).toEqual([
        ['s-41-comma', '41,1/3', 3],
        ['s-41-dot', '41.1/3', 2],
      ]);
      expect(dto.attributes.some((a) => a.attributeValueId === 'g41')).toBeFalse();
      expect(JSON.stringify(dto)).not.toContain('filterGroupId');
    });

    it('shows the equivalent-originals note when both spellings are selected', () => {
      expect(el().querySelector('.size-equivalent-note')).toBeNull();

      check('41.1/3');
      expect(el().querySelector('.size-equivalent-note')).toBeNull();
      check('41,1/3');

      const notes = el().querySelectorAll('.size-equivalent-note');
      expect(notes.length).toBe(1);
      const text = notes[0].textContent!;
      expect(text).toContain('Ista standardna veličina 41 1/3 izabrana je kao');
      expect(text).toContain('41.1/3');
      expect(text).toContain('41,1/3');
      expect(text).toContain('Zalihe se vode odvojeno za svaki zapis, a kupac vidi zbir.');
    });

    it('shows the translated text when the backend rejects a duplicate size', () => {
      productsApi.createVariantMultipart.and.returnValue(
        throwError(
          () =>
            new HttpErrorResponse({
              status: 400,
              error: 'Duplicate size attribute value: 41.1/3',
            }),
        ),
      );
      check('41.1/3');
      component.form.patchValue({ price: 10, colorValueId: 'c-1', genderValueId: 'g-1' });
      component.files.set([{ _id: 'f1', file: new File(['x'], 'a.jpg', { type: 'image/jpeg' }) }]);
      component.submit();
      fixture.detectChanges();

      const alert = el().querySelector('.error[role="alert"]');
      expect(alert?.textContent?.trim()).toBe('Veličina 41.1/3 je već dodijeljena ovom modelu.');
    });

    it('reloads only the size values after the link dialog reports linked', () => {
      check('41.1/3');
      typeQty('41.1/3', 4);
      itemFor('44.6666666666667').querySelector<HTMLButtonElement>('.size-link-btn')!.click();
      fixture.detectChanges();
      attributesApi.getAttributes.calls.reset();
      attributesApi.getAttributeValues.calls.reset();

      component.onSizeLinked();
      fixture.detectChanges();

      expect(component.linkTarget()).toBeNull();
      expect(attributesApi.getAttributeValues).toHaveBeenCalledOnceWith('a-size');
      expect(attributesApi.getAttributes).not.toHaveBeenCalled();
      expect(component.selectedSizes()['s-41-dot']).toEqual({ value: '41.1/3', qty: 4 });
    });
  });
});
