import { Injectable, inject } from '@angular/core';
import { Observable, forkJoin, of } from 'rxjs';
import { catchError, map } from 'rxjs/operators';

import { ProductSize } from '../api/product-sizes';
import { ProductsApiService } from '../api/products-api.service';
import { formatSizeLabel } from '../../shared/utils/size-label';
import { CartItem, CartLineSync, CartStore, cartLineAssignmentId } from './cart.store';

/** Sizes of a model, `null` when the model is gone, `undefined` when they could not be read. */
type CatalogueSizes = ProductSize[] | null | undefined;

/**
 * Keeps the saved cart in step with the catalogue.
 *
 * A cart line holds the id of a size assignment. The backend picks that id for a size group and
 * may pick another one after an administrator changes the sizes of a model, and a quote names no
 * line when it rejects the cart. So the lines are matched against the sizes the model is sold in
 * now: first by id, then by size label.
 */
@Injectable({ providedIn: 'root' })
export class CartRefreshService {
  private readonly cart = inject(CartStore);
  private readonly products = inject(ProductsApiService);

  /** Emits once: true when a cart line was changed. */
  refresh(): Observable<boolean> {
    const productIds = [
      ...new Set(
        this.cart
          .items()
          .map((item) => String(item.productId ?? '').trim())
          .filter(Boolean),
      ),
    ];
    if (!productIds.length) return of(false);

    return forkJoin(
      productIds.map((productId) =>
        this.products.getVariantSizes(productId).pipe(
          // A failed read says nothing about the model: its lines stay as they are.
          catchError(() => of(undefined)),
          map((sizes) => [productId, sizes] as const),
        ),
      ),
    ).pipe(
      // The cart is read again here: the customer may have edited it while the requests ran.
      map((results) => this.cart.syncLines(this.plan(this.cart.items(), new Map(results)))),
    );
  }

  private plan(items: CartItem[], sizesByProduct: Map<string, CatalogueSizes>): CartLineSync[] {
    const updates: CartLineSync[] = [];

    for (const item of items) {
      const sizes = sizesByProduct.get(String(item.productId ?? '').trim());
      if (sizes === undefined) continue;

      if (sizes === null) {
        updates.push({ id: item.id, unavailable: true });
        continue;
      }

      const assignmentId = cartLineAssignmentId(item.id);
      const label = formatSizeLabel(item.size);
      const size =
        sizes.find((option) => option.id && option.id === assignmentId) ??
        (label ? sizes.find((option) => option.label === label) : undefined);

      if (!size?.id) {
        updates.push({ id: item.id, unavailable: true });
        continue;
      }

      updates.push({
        id: item.id,
        ...(size.id !== assignmentId ? { nextId: `${size.id}::${size.label}` } : {}),
        size: size.label,
        maxQty: size.quantity,
        unavailable: size.quantity < 1,
      });
    }

    return updates;
  }
}
