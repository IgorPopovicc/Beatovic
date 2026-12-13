import { compareSizeLabels, formatSizeLabel } from '../../shared/utils/size-label';
import { Variant } from './catalog.models';

/** One size of a model as the customer can order it. */
export interface ProductSize {
  /** Id of the size assignment. This is what an order line is placed with. */
  id: string;
  /** Standard label shown to the customer. */
  label: string;
  /** Stock the backend reports for this size; for a size group it is already the group's sum. */
  quantity: number;
}

function text(value: unknown): string {
  return String(value ?? '').trim();
}

function isSizeAttribute(name: unknown): boolean {
  return (
    text(name)
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toUpperCase() === 'VELICINA'
  );
}

/**
 * Sizes of a model in display order, one per label.
 *
 * The API sends one entry per size group, with the group's label, its summed stock and the id to
 * order with. A spelling it has not grouped gets the standard label here. Two ungrouped spellings
 * of one size cannot be ordered as a single line, so their stock is not added up: the spelling
 * with more stock stands for the size.
 */
export function buildProductSizes(variant: Variant | null | undefined): ProductSize[] {
  const byLabel = new Map<string, ProductSize>();
  const attributes = Array.isArray(variant?.attributes) ? variant.attributes : [];

  for (const attribute of attributes) {
    if (!isSizeAttribute(attribute?.attributeName)) continue;

    const label = formatSizeLabel(text(attribute?.displayValue) || attribute?.value);
    if (!label) continue;

    const quantity = Number(attribute?.quantity ?? 0);
    const known = byLabel.get(label);
    if (known && quantity <= known.quantity) continue;

    byLabel.set(label, { id: text(attribute?.id), label, quantity });
  }

  return [...byLabel.values()].sort((a, b) => compareSizeLabels(a.label, b.label));
}
