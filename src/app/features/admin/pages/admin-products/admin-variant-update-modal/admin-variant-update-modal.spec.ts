import { provideRouter } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { of, throwError } from 'rxjs';

import { AdminVariantUpdateModal } from './admin-variant-update-modal';
import { AdminProductsApi } from '../../../../../core/admin-api/admin-products-api';
import { AdminAttributesApi } from '../../../../../core/admin-api/admin-attributes-api';
import { AdminDiscountsApi } from '../../../../../core/admin-api/admin-discount-api';
import {
  AttributeValueDTO,
  ProductVariant,
} from '../../../../../core/admin-api/admin-products.models';
import { AdminSizeGroupLink } from '../admin-size-group-link/admin-size-group-link';

describe('AdminVariantUpdateModal', () => {
  let component: AdminVariantUpdateModal;
  let fixture: ComponentFixture<AdminVariantUpdateModal>;
  let productsApi: jasmine.SpyObj<AdminProductsApi>;
  let attributesApi: jasmine.SpyObj<AdminAttributesApi>;
  let discountsApi: jasmine.SpyObj<AdminDiscountsApi>;

  const sizeValues: AttributeValueDTO[] = [
    { id: 's-xl', value: 'XL' },
    { id: 's-41-dot', value: '41.1/3', filterGroupId: 'g41', filterGroupLabel: '41 1/3' },
    { id: 's-41-comma', value: '41,1/3', filterGroupId: 'g41', filterGroupLabel: '41 1/3' },
  ];

  const details = (): ProductVariant => ({
    id: 'variant-1',
    productName: 'Model',
    sku: 'SKU-1',
    originalPrice: 50,
    attributes: [
      {
        id: 'va-color',
        attributeId: 'a-color',
        attributeName: 'BOJA',
        attributeValueId: 'c-1',
        value: 'Crna',
      },
      {
        id: 'va-41-dot',
        attributeId: 'a-size',
        attributeName: 'VELICINA',
        attributeValueId: 's-41-dot',
        value: '41.1/3',
        quantity: 2,
      },
      {
        id: 'va-41-comma',
        attributeId: 'a-size',
        attributeName: 'VELICINA',
        attributeValueId: 's-41-comma',
        value: '41,1/3',
        quantity: 3,
      },
    ],
  });

  const el = () => fixture.nativeElement as HTMLElement;
  const rows = () => Array.from(el().querySelectorAll<HTMLElement>('.sizes-grid .size-item'));
  const rowFor = (original: string) =>
    rows().find((r) => r.querySelector('.lbl strong')?.textContent?.trim() === original)!;

  function typeQty(original: string, qty: number): void {
    const input = rowFor(original).querySelector('input.qty') as HTMLInputElement;
    input.value = String(qty);
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  }

  beforeEach(async () => {
    productsApi = jasmine.createSpyObj<AdminProductsApi>('AdminProductsApi', [
      'getVariantDetails',
      'updateVariantMultipart',
    ]);
    productsApi.getVariantDetails.and.callFake(() => of(details()));
    productsApi.updateVariantMultipart.and.returnValue(of(details()));

    attributesApi = jasmine.createSpyObj<AdminAttributesApi>('AdminAttributesApi', [
      'getAttributes',
      'getAttributeValues',
    ]);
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

    discountsApi = jasmine.createSpyObj<AdminDiscountsApi>('AdminDiscountsApi', [
      'getActiveDiscounts',
    ]);
    discountsApi.getActiveDiscounts.and.returnValue(of([]));

    await TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideZonelessChangeDetection(),
        { provide: AdminProductsApi, useValue: productsApi },
        { provide: AdminAttributesApi, useValue: attributesApi },
        { provide: AdminDiscountsApi, useValue: discountsApi },
      ],
      imports: [AdminVariantUpdateModal],
    }).compileComponents();

    fixture = TestBed.createComponent(AdminVariantUpdateModal);
    component = fixture.componentInstance;
    fixture.componentRef.setInput('variantId', 'variant-1');
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('shows both assignments of one group with their originals', () => {
    const originals = rows().map((r) => r.querySelector('.lbl strong')!.textContent!.trim());
    expect([...originals].sort()).toEqual(['41,1/3', '41.1/3']);
    expect(rowFor('41.1/3').querySelector('.size-group-badge')?.textContent?.trim()).toBe(
      'kupac vidi: 41 1/3',
    );
    expect(el().querySelector('.size-equivalent-note')?.textContent).toContain(
      'Ista standardna veličina 41 1/3 izabrana je kao',
    );
  });

  describe('quantity change of a saved size', () => {
    beforeEach(() => {
      typeQty('41.1/3', 5);
      component.submit();
      fixture.detectChanges();
    });

    it('sends nothing before the confirm is accepted and opens the dialog', () => {
      expect(productsApi.updateVariantMultipart).not.toHaveBeenCalled();
      expect(component.sizeChangeConfirmOpen()).toBeTrue();
      expect(el().querySelector('.cd-title')?.textContent?.trim()).toBe(
        'Izmjena dodjele veličina',
      );
      expect(el().querySelector('.cd-text')?.textContent).toContain('Veličine: 41.1/3.');
      expect(el().querySelector('.cd-confirm')?.textContent?.trim()).toBe('Sačuvaj izmjene');
    });

    it('sends remove plus add for that assignment only after the confirm', () => {
      (el().querySelector('.cd-confirm') as HTMLButtonElement).click();
      fixture.detectChanges();

      expect(productsApi.updateVariantMultipart).toHaveBeenCalledTimes(1);
      const dto = productsApi.updateVariantMultipart.calls.mostRecent().args[0];

      expect(dto.attributeVariantIdsToRemove).toEqual(['va-41-dot']);
      expect(dto.attributesToAdd?.length).toBe(1);
      expect(dto.attributesToAdd![0].attributeValueId).toBe('s-41-dot');
      expect(dto.attributesToAdd![0].quantity).toBe(5);
    });

    it('sends nothing on cancel and keeps the form and the typed quantity', () => {
      (el().querySelector('.cd-btn.ghost') as HTMLButtonElement).click();
      fixture.detectChanges();

      expect(productsApi.updateVariantMultipart).not.toHaveBeenCalled();
      expect(component.sizeChangeConfirmOpen()).toBeFalse();
      expect(rows().length).toBe(2);
      expect((rowFor('41.1/3').querySelector('input.qty') as HTMLInputElement).value).toBe('5');
    });
  });

  it('needs no confirm for a size added in this session', () => {
    component.pickSizeToAdd('s-xl');
    component.confirmAddPickedSize();
    fixture.detectChanges();

    component.submit();

    expect(component.sizeChangeConfirmOpen()).toBeFalse();
    expect(productsApi.updateVariantMultipart).toHaveBeenCalledTimes(1);
    const dto = productsApi.updateVariantMultipart.calls.mostRecent().args[0];
    expect(dto.attributeVariantIdsToRemove).toBeUndefined();
    expect(dto.attributesToAdd?.map((a) => a.attributeValueId)).toEqual(['s-xl']);
  });

  it('keeps the form and shows the backend text in an alert when the save fails', () => {
    productsApi.updateVariantMultipart.and.returnValue(
      throwError(
        () =>
          new HttpErrorResponse({
            status: 400,
            error: 'Duplicate size attribute value: 41.1/3',
          }),
      ),
    );
    component.form.controls.price.setValue(60);
    component.submit();
    fixture.detectChanges();

    const alert = el().querySelector('form .error[role="alert"]');
    expect(alert?.textContent?.trim()).toBe('Veličina 41.1/3 je već dodijeljena ovom modelu.');
    expect(rows().length).toBe(2);
    expect(component.form.controls.price.value).toBe(60);
    expect(component.loadError()).toBeNull();
  });

  it('shows a load error instead of the form when the details cannot be loaded', () => {
    productsApi.getVariantDetails.and.returnValue(
      throwError(() => new HttpErrorResponse({ status: 500 })),
    );
    fixture.componentRef.setInput('variantId', 'variant-2');
    fixture.detectChanges();

    expect(component.loadError()).toBeTruthy();
    expect(el().querySelector('form')).toBeNull();
  });

  it('reloads only the size values after the link dialog emits linked', () => {
    typeQty('41.1/3', 7);
    component.openSizeLink(sizeValues[0]);
    fixture.detectChanges();
    attributesApi.getAttributes.calls.reset();
    attributesApi.getAttributeValues.calls.reset();
    productsApi.getVariantDetails.calls.reset();

    const link = fixture.debugElement.query(By.directive(AdminSizeGroupLink));
    (link.componentInstance as AdminSizeGroupLink).linked.emit(null);
    fixture.detectChanges();

    expect(component.linkTarget()).toBeNull();
    expect(attributesApi.getAttributeValues).toHaveBeenCalledOnceWith('a-size');
    expect(attributesApi.getAttributes).not.toHaveBeenCalled();
    expect(productsApi.getVariantDetails).not.toHaveBeenCalled();
    expect(rows().length).toBe(2);
    expect((rowFor('41.1/3').querySelector('input.qty') as HTMLInputElement).value).toBe('7');
  });
});
