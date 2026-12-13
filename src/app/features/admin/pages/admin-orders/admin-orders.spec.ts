import { provideRouter } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';

import { AdminAttributesApi } from '../../../../core/admin-api/admin-attributes-api';
import {
  AdminOrder,
  AdminOrderItem,
  OrderStatus,
  isOrderEditable,
} from '../../../../core/admin-api/admin-orders.models';
import { AdminOrdersApi } from '../../../../core/admin-api/admin-prders-api';
import { AttributeValueDTO } from '../../../../core/admin-api/admin-products.models';
import { AdminOrders } from './admin-orders';

function buildOrder(status: OrderStatus = 'EMAIL_VERIFIED'): AdminOrder {
  return {
    orderId: `order-${status}`,
    orderNumber: 'ORD-2026-000123',
    pantheonOrderId: null,
    status,
    totalPrice: 100,
    description: 'Testna narudžba',
    couponCode: 'SAVE10',
    couponValue: 10,
    couponType: 'PERCENTAGE',
    userDetails: {
      fullName: 'Test Kupac',
      email: 'kupac@example.com',
      address: 'Testna 1',
      phoneNumber: '123',
      municipality: 'Banja Luka',
      postalCode: '78000',
    },
    items: [
      {
        sizeAttributeVariantId: 'size-attribute-id',
        sizeVariantAttributeValue: '42',
        productName: 'Testni proizvod',
        productSku: 'SKU-1',
        quantity: 1,
        pricePerUnit: 100,
        totalItemPrice: 100,
      },
    ],
  };
}

function buildItem(
  sizeAttributeVariantId: string,
  sizeVariantAttributeValue: string,
  overrides: Partial<AdminOrderItem> = {},
): AdminOrderItem {
  return {
    sizeAttributeVariantId,
    sizeVariantAttributeValue,
    productName: 'Testni proizvod',
    productSku: 'SKU-1',
    quantity: 1,
    pricePerUnit: 100,
    totalItemPrice: 100,
    ...overrides,
  };
}

function sizeValue(id: string, value: string, filterGroupLabel: string | null): AttributeValueDTO {
  return {
    id,
    value,
    displayValue: value,
    filterGroupId: filterGroupLabel ? 'group-id' : null,
    filterGroupLabel,
  };
}

describe('AdminOrders', () => {
  let component: AdminOrders;
  let fixture: ComponentFixture<AdminOrders>;
  let attributesApi: jasmine.SpyObj<AdminAttributesApi>;

  function createComponent(): void {
    fixture?.destroy();
    fixture = TestBed.createComponent(AdminOrders);
    component = fixture.componentInstance;
    fixture.detectChanges();
  }

  /** Rebuilds the page with the size attribute lookup answering with the given values. */
  function createWithSizeValues(values: AttributeValueDTO[]): void {
    attributesApi.getAttributes.and.returnValue(
      of([
        { id: 'color-attribute-id', name: 'BOJA' },
        { id: 'size-attribute-id', name: 'VELIČINA' },
      ]),
    );
    attributesApi.getAttributeValues.and.returnValue(of(values));
    createComponent();
  }

  function showOrder(order: AdminOrder): HTMLElement {
    component.orders.set([order]);
    component.expandedOrderId.set(order.orderId);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  function itemRows(root: HTMLElement): HTMLElement[] {
    return Array.from(root.querySelectorAll<HTMLElement>('.items .item'));
  }

  function metaText(row: HTMLElement): string {
    return (row.querySelector('.it-meta')?.textContent ?? '').replace(/\s+/g, ' ').trim();
  }

  /** Original size text of a row: the span right after the SKU, before any hint. */
  function rawSize(row: HTMLElement): string {
    return (row.querySelectorAll('.it-meta span')[1]?.textContent ?? '').trim();
  }

  function typeQuantity(row: HTMLElement, value: string): void {
    const input = row.querySelector<HTMLInputElement>('.it-qty input')!;
    input.value = value;
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  }

  function clickSave(root: HTMLElement): void {
    root.querySelector<HTMLButtonElement>('.item-actions .action-btn')!.click();
  }

  beforeEach(async () => {
    // No hints by default: an order line then renders exactly as it did before the lookup existed.
    attributesApi = jasmine.createSpyObj<AdminAttributesApi>('AdminAttributesApi', [
      'getAttributes',
      'getAttributeValues',
    ]);
    attributesApi.getAttributes.and.returnValue(of([]));
    attributesApi.getAttributeValues.and.returnValue(of([]));

    await TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideZonelessChangeDetection(),
        { provide: AdminAttributesApi, useValue: attributesApi },
      ],
      imports: [AdminOrders],
    }).compileComponents();

    createComponent();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('centralizes read-only statuses and keeps only PENDING and EMAIL_VERIFIED editable', () => {
    expect(isOrderEditable('COMPLETED')).toBeFalse();
    expect(isOrderEditable('CANCELED')).toBeFalse();
    expect(isOrderEditable('EXPIRED')).toBeFalse();
    expect(isOrderEditable('PENDING')).toBeTrue();
    expect(isOrderEditable('EMAIL_VERIFIED')).toBeTrue();
    expect(isOrderEditable('WAITING_FOR_CUSTOMER_RECONFIRMATION')).toBeFalse();
    expect(isOrderEditable('CUSTOMER_RECONFIRMED')).toBeFalse();
  });

  it('renders non-editable orders as read-only and keeps coupon information visible', () => {
    const order = buildOrder('COMPLETED');
    component.orders.set([order]);
    component.expandedOrderId.set(order.orderId);
    fixture.detectChanges();

    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('.it-qty input')).toBeNull();
    expect(root.querySelector('.item-actions')).toBeNull();
    expect(root.querySelector('.coupon')?.textContent).toContain('SAVE10');
    expect(root.querySelector('.coupon .action-btn')).toBeNull();
    expect(root.querySelector('.read-only-note')?.textContent).toContain(
      'nije moguće mijenjati',
    );
  });

  it('allows quantity zero, preserves it in the request, and renders the backend response', () => {
    const order = buildOrder();
    const updatedOrder = { ...order, items: [], totalPrice: 0 };
    const api = TestBed.inject(AdminOrdersApi);
    const updateSpy = spyOn(api, 'updateOrderItems').and.returnValue(of(updatedOrder));
    component.orders.set([order]);

    component.onItemQuantityInput(order, 'size-attribute-id', '0');
    expect(component.editedItemQuantity(order.orderId, 'size-attribute-id', 1)).toBe(0);
    component.saveOrderItems(order);

    expect(updateSpy).toHaveBeenCalledOnceWith(order.orderId, [
      { sizeAttributeVariantId: 'size-attribute-id', quantity: 0 },
    ]);
    expect(component.orders()[0].items).toEqual([]);
    expect(component.orders()[0].totalPrice).toBe(0);
  });

  it('rejects negative quantities without sending a mutation request', () => {
    const order = buildOrder();
    const api = TestBed.inject(AdminOrdersApi);
    const updateSpy = spyOn(api, 'updateOrderItems');

    component.onItemQuantityInput(order, 'size-attribute-id', '-1');
    component.saveOrderItems(order);

    expect(updateSpy).not.toHaveBeenCalled();
    expect(component.error()).toBe('Količina mora biti cijeli broj 0 ili veći.');
  });

  it('defensively blocks quantity and coupon actions for every read-only status', () => {
    const api = TestBed.inject(AdminOrdersApi);
    const updateSpy = spyOn(api, 'updateOrderItems');

    for (const status of [
      'COMPLETED',
      'CANCELED',
      'EXPIRED',
      'WAITING_FOR_CUSTOMER_RECONFIRMATION',
      'CUSTOMER_RECONFIRMED',
    ] as const) {
      const order = buildOrder(status);
      component.editedItemQuantities.set({ [`${order.orderId}:size-attribute-id`]: 0 });

      component.saveOrderItems(order);
      component.removeOrderCoupon(order);

      expect(component.confirmOpen()).withContext(status).toBeFalse();
    }

    expect(updateSpy).not.toHaveBeenCalled();
  });

  it('enables the full admin workflow for pending orders', () => {
    const order = { ...buildOrder('PENDING'), itemsChanged: true };
    const api = TestBed.inject(AdminOrdersApi);
    const updatedOrder = {
      ...order,
      items: [{ ...order.items[0], quantity: 2, totalItemPrice: 200 }],
      totalPrice: 200,
    };
    const updateSpy = spyOn(api, 'updateOrderItems').and.returnValue(of(updatedOrder));
    const resendSpy = spyOn(api, 'resendConfirmation').and.returnValue(of(void 0));
    spyOn(api, 'getByDate').and.returnValue(of([updatedOrder]));
    component.orders.set([order]);

    expect(component.canEditOrder(order)).toBeTrue();
    expect(component.hasAction(order, 'approve')).toBeTrue();
    expect(component.hasAction(order, 'cancel')).toBeTrue();

    component.completeOrder(order);
    expect(component.confirmAction()).toBe('complete');
    component.closeConfirm();

    component.cancelOrder(order);
    expect(component.confirmAction()).toBe('cancel');
    component.closeConfirm();

    component.removeOrderCoupon(order);
    expect(component.confirmAction()).toBe('remove-coupon');
    component.closeConfirm();

    component.onItemQuantityInput(order, 'size-attribute-id', '2');
    component.saveOrderItems(order);
    expect(updateSpy).toHaveBeenCalledOnceWith(order.orderId, [
      { sizeAttributeVariantId: 'size-attribute-id', quantity: 2 },
    ]);

    component.resendOrderConfirmation(order);
    expect(resendSpy).toHaveBeenCalledOnceWith(order.orderId);
  });

  it('uses the updated order returned by coupon removal', () => {
    const order = buildOrder();
    const updatedOrder = {
      ...order,
      couponCode: null,
      couponValue: null,
      couponType: null,
      totalPrice: 110,
    };
    const api = TestBed.inject(AdminOrdersApi);
    spyOn(api, 'removeOrderCoupon').and.returnValue(of(updatedOrder));
    component.orders.set([order]);

    component.removeOrderCoupon(order);
    component.confirmMutation();

    expect(component.orders()[0]).toEqual(updatedOrder);
  });

  it('blocks a pending coupon confirmation if the loaded order became read-only', () => {
    const order = buildOrder();
    const api = TestBed.inject(AdminOrdersApi);
    const removeSpy = spyOn(api, 'removeOrderCoupon');
    component.orders.set([order]);
    component.removeOrderCoupon(order);
    component.orders.set([{ ...order, status: 'COMPLETED' }]);

    component.confirmMutation();

    expect(removeSpy).not.toHaveBeenCalled();
    expect(component.confirmOpen()).toBeFalse();
  });

  it('shows Pantheon ID directly after the order number only when present', () => {
    const completed = { ...buildOrder('COMPLETED'), pantheonOrderId: 987654 };
    component.orders.set([completed]);
    fixture.detectChanges();

    let ids = Array.from(
      (fixture.nativeElement as HTMLElement).querySelectorAll('.main .id'),
    ).map((element) => element.textContent?.replace(/\s+/g, ' ').trim());
    expect(ids).toEqual([
      'Broj narudžbe: ORD-2026-000123',
      'Pantheon ID narudžbe: 987654',
    ]);

    component.orders.set([{ ...completed, pantheonOrderId: null }]);
    fixture.detectChanges();
    ids = Array.from(
      (fixture.nativeElement as HTMLElement).querySelectorAll('.main .id'),
    ).map((element) => element.textContent?.replace(/\s+/g, ' ').trim());
    expect(ids).toEqual(['Broj narudžbe: ORD-2026-000123']);
  });

  it('uses zero as the minimum for editable quantity inputs', () => {
    const order = buildOrder();
    component.orders.set([order]);
    component.expandedOrderId.set(order.orderId);
    fixture.detectChanges();

    const input = (fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>(
      '.it-qty input',
    );
    expect(input?.min).toBe('0');
  });

  it('keeps a reconfirmed order read-only while it can still be approved or canceled', () => {
    const order = buildOrder('CUSTOMER_RECONFIRMED');
    const root = showOrder(order);

    expect(root.querySelector('.it-qty input')).toBeNull();
    expect(root.querySelector('.item-actions')).toBeNull();
    expect(root.querySelector('.coupon .action-btn')).toBeNull();
    expect(root.querySelector('.read-only-note')).not.toBeNull();
    expect(component.hasAction(order, 'approve')).toBeTrue();
    expect(component.hasAction(order, 'cancel')).toBeTrue();
  });

  it('explains what a quantity means only where quantities can be edited', () => {
    let root = showOrder(buildOrder('PENDING'));
    expect(root.querySelector('.items-note')?.textContent?.replace(/\s+/g, ' ').trim()).toBe(
      'Količina je nova ukupna količina tog zapisa veličine. Povećanje zavisi samo od zalihe tog zapisa.',
    );

    root = showOrder(buildOrder('COMPLETED'));
    expect(root.querySelector('.items-note')).toBeNull();
  });

  describe('several original records of one standard size', () => {
    function buildSplitOrder(): AdminOrder {
      return {
        ...buildOrder(),
        items: [
          buildItem('assignment-a', '41.1/3', { quantity: 2, totalItemPrice: 200 }),
          buildItem('assignment-b', '41,1/3', { quantity: 3, totalItemPrice: 300 }),
        ],
      };
    }

    function rowWithSize(root: HTMLElement, size: string): HTMLElement {
      return itemRows(root).find((row) => rawSize(row) === size)!;
    }

    it('renders one row per original record with its own text and quantity', () => {
      const root = showOrder(buildSplitOrder());

      const rows = itemRows(root);
      expect(rows.length).toBe(2);
      expect(rows.map(rawSize).sort()).toEqual(['41,1/3', '41.1/3'].sort());
      expect(rowWithSize(root, '41.1/3').querySelector<HTMLInputElement>('input')?.value).toBe('2');
      expect(rowWithSize(root, '41,1/3').querySelector<HTMLInputElement>('input')?.value).toBe('3');
    });

    it('sends every line with its own id and its own total when one line is edited', () => {
      const order = buildSplitOrder();
      const api = TestBed.inject(AdminOrdersApi);
      const updateSpy = spyOn(api, 'updateOrderItems').and.returnValue(of(order));
      const root = showOrder(order);

      typeQuantity(rowWithSize(root, '41.1/3'), '1');
      clickSave(root);

      expect(updateSpy).toHaveBeenCalledOnceWith(order.orderId, [
        { sizeAttributeVariantId: 'assignment-a', quantity: 1 },
        { sizeAttributeVariantId: 'assignment-b', quantity: 3 },
      ]);
    });

    it('removes one record with zero and keeps the other, without summing the group', () => {
      const order = buildSplitOrder();
      const api = TestBed.inject(AdminOrdersApi);
      const updateSpy = spyOn(api, 'updateOrderItems').and.returnValue(of(order));
      const root = showOrder(order);

      typeQuantity(rowWithSize(root, '41,1/3'), '0');
      clickSave(root);

      expect(updateSpy).toHaveBeenCalledOnceWith(order.orderId, [
        { sizeAttributeVariantId: 'assignment-a', quantity: 2 },
        { sizeAttributeVariantId: 'assignment-b', quantity: 0 },
      ]);
      const sent = updateSpy.calls.mostRecent().args[1];
      expect(sent.some((line) => line.quantity === 5)).toBeFalse();
    });
  });

  describe('standard size hint', () => {
    const groupedValues = [
      sizeValue('value-a', '41.1/3', '41 1/3'),
      sizeValue('value-b', '41,1/3', '41 1/3'),
      sizeValue('value-c', '41 1/3', '41 1/3'),
      sizeValue('value-d', '42', null),
    ];

    function buildHintOrder(status: OrderStatus = 'EMAIL_VERIFIED'): AdminOrder {
      return {
        ...buildOrder(status),
        items: [
          buildItem('assignment-a', '41.1/3'),
          buildItem('assignment-b', '41,1/3'),
          buildItem('assignment-c', '41 1/3'),
          buildItem('assignment-d', '42'),
        ],
      };
    }

    function hintsBySize(root: HTMLElement): Record<string, string | null> {
      const hints: Record<string, string | null> = {};
      for (const row of itemRows(root)) {
        hints[rawSize(row)] = row.querySelector('.it-size-hint')?.textContent?.trim() ?? null;
      }
      return hints;
    }

    it('shows the label the customer sees after the unchanged original text', () => {
      createWithSizeValues(groupedValues);
      const root = showOrder(buildHintOrder());

      expect(attributesApi.getAttributeValues).toHaveBeenCalledOnceWith('size-attribute-id');
      expect(hintsBySize(root)).toEqual({
        '41.1/3': '(kupac vidi: 41 1/3)',
        '41,1/3': '(kupac vidi: 41 1/3)',
        // The original already reads like the label.
        '41 1/3': null,
        // No backend group.
        '42': null,
      });
      const grouped = itemRows(root).find((row) => rawSize(row) === '41.1/3')!;
      expect(metaText(grouped)).toBe('SKU: SKU-1 · Veličina: 41.1/3 (kupac vidi: 41 1/3)');
    });

    it('shows the hint on read-only orders as well', () => {
      createWithSizeValues(groupedValues);
      const root = showOrder(buildHintOrder('COMPLETED'));

      expect(hintsBySize(root)['41.1/3']).toBe('(kupac vidi: 41 1/3)');
    });

    it('does not derive a hint from the text when the backend has no group for it', () => {
      createWithSizeValues([sizeValue('value-x', '43.3333333333333', null)]);
      const root = showOrder({ ...buildOrder(), items: [buildItem('a', '43.3333333333333')] });

      expect(rawSize(itemRows(root)[0])).toBe('43.3333333333333');
      expect(root.querySelector('.it-size-hint')).toBeNull();
    });

    it('gives no hint for a text that does not point to exactly one group', () => {
      createWithSizeValues([
        sizeValue('value-1', '41.1/3', '41 1/3'),
        sizeValue('value-2', '41.1/3', '41.5'),
        sizeValue('value-3', '44,2/3', '44 2/3'),
        sizeValue('value-4', '44,2/3', null),
      ]);
      const root = showOrder({
        ...buildOrder(),
        items: [buildItem('a', '41.1/3'), buildItem('b', '44,2/3')],
      });

      expect(itemRows(root).length).toBe(2);
      expect(root.querySelector('.it-size-hint')).toBeNull();
    });

    it('renders the rows without hints and without an error when the attributes fail', () => {
      attributesApi.getAttributes.and.returnValue(throwError(() => new Error('offline')));
      createComponent();
      const root = showOrder(buildHintOrder());

      expect(itemRows(root).map(rawSize).sort()).toEqual(
        ['41 1/3', '41,1/3', '41.1/3', '42'].sort(),
      );
      expect(root.querySelector('.it-size-hint')).toBeNull();
      expect(component.error()).toBeNull();
      expect(component.actionNotice()).toBeNull();
      expect(root.querySelector('.error')).toBeNull();
      expect(attributesApi.getAttributeValues).not.toHaveBeenCalled();
    });

    it('renders the rows without hints and without an error when the size values fail', () => {
      attributesApi.getAttributes.and.returnValue(
        of([{ id: 'size-attribute-id', name: 'VELICINA' }]),
      );
      attributesApi.getAttributeValues.and.returnValue(
        throwError(() => ({ status: 500, error: 'Greška' })),
      );
      createComponent();
      const root = showOrder(buildHintOrder());

      expect(itemRows(root).length).toBe(4);
      expect(root.querySelector('.it-size-hint')).toBeNull();
      expect(component.error()).toBeNull();
      expect(root.querySelector('.error')).toBeNull();
    });

    it('skips the lookup of values when there is no size attribute', () => {
      attributesApi.getAttributes.and.returnValue(of([{ id: 'color-attribute-id', name: 'BOJA' }]));
      createComponent();
      const root = showOrder(buildHintOrder());

      expect(attributesApi.getAttributeValues).not.toHaveBeenCalled();
      expect(root.querySelector('.it-size-hint')).toBeNull();
    });
  });

  describe('display order of items', () => {
    function buildUnorderedOrder(): AdminOrder {
      return {
        ...buildOrder(),
        items: [
          buildItem('line-1', '42'),
          buildItem('line-2', '38', { productSku: 'SKU-2' }),
          buildItem('line-3', '41.1/3'),
          buildItem('line-4', 'XL'),
          buildItem('line-5', '41'),
        ],
      };
    }

    it('keeps rows of one SKU together with sizes ascending and non-numeric sizes last', () => {
      createWithSizeValues([sizeValue('value-a', '41.1/3', '41 1/3')]);
      const root = showOrder(buildUnorderedOrder());

      expect(itemRows(root).map(metaText)).toEqual([
        'SKU: SKU-1 · Veličina: 41',
        'SKU: SKU-1 · Veličina: 41.1/3 (kupac vidi: 41 1/3)',
        'SKU: SKU-1 · Veličina: 42',
        'SKU: SKU-1 · Veličina: XL',
        'SKU: SKU-2 · Veličina: 38',
      ]);
    });

    it('leaves order.items and the update payload in the server order', () => {
      const order = buildUnorderedOrder();
      const serverItems = order.items;
      const api = TestBed.inject(AdminOrdersApi);
      const updateSpy = spyOn(api, 'updateOrderItems').and.returnValue(of(order));
      const root = showOrder(order);

      // First displayed row is size 41, which the server sent last.
      typeQuantity(itemRows(root)[0], '2');
      clickSave(root);

      expect(order.items).toBe(serverItems);
      expect(order.items.map((item) => item.sizeAttributeVariantId)).toEqual([
        'line-1',
        'line-2',
        'line-3',
        'line-4',
        'line-5',
      ]);
      expect(updateSpy).toHaveBeenCalledOnceWith(order.orderId, [
        { sizeAttributeVariantId: 'line-1', quantity: 1 },
        { sizeAttributeVariantId: 'line-2', quantity: 1 },
        { sizeAttributeVariantId: 'line-3', quantity: 1 },
        { sizeAttributeVariantId: 'line-4', quantity: 1 },
        { sizeAttributeVariantId: 'line-5', quantity: 2 },
      ]);
    });
  });
});
