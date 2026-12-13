import { Variant } from './catalog.models';
import { buildProductSizes } from './product-sizes';

type Entry = {
  id?: string;
  attributeName?: string;
  value?: string;
  displayValue?: string | null;
  quantity?: number;
};

// Builds a variant whose attributes are these entries; only the fields the function reads matter.
function variantWith(entries: Entry[]): Variant {
  return {
    id: 'variant-id',
    productName: 'Test proizvod',
    attributes: entries.map((entry) => ({
      attributeId: 'attribute-id',
      attributeName: 'VELICINA',
      attributeValueId: `value-of-${entry.id}`,
      value: '',
      quantity: 0,
      ...entry,
    })),
  } as unknown as Variant;
}

describe('buildProductSizes', () => {
  it('counts only attributes named VELICINA or VELIČINA', () => {
    const sizes = buildProductSizes(
      variantWith([
        { id: 'a', attributeName: 'VELICINA', value: '42', quantity: 1 },
        { id: 'b', attributeName: 'VELIČINA', value: '43', quantity: 1 },
        { id: 'c', attributeName: 'BOJA', value: 'CRNA', quantity: 1 },
        { id: 'd', attributeName: 'POL', value: 'MUŠKI', quantity: 1 },
      ]),
    );

    expect(sizes.map((size) => size.label)).toEqual(['42', '43']);
  });

  it('keeps a size that is out of stock', () => {
    const sizes = buildProductSizes(variantWith([{ id: 'a', value: '42', quantity: 0 }]));

    expect(sizes).toEqual([{ id: 'a', label: '42', quantity: 0 }]);
  });

  it('gives one entry per label and formats the label', () => {
    const sizes = buildProductSizes(
      variantWith([
        { id: 'a', value: '43.3333333333333', displayValue: '43.3333333333333', quantity: 1 },
        { id: 'b', value: '43 1/3', displayValue: '43 1/3', quantity: 2 },
      ]),
    );

    expect(sizes.length).toBe(1);
    expect(sizes[0].label).toBe('43 1/3');
  });

  it('does not add up the stock of two entries with one label', () => {
    const sizes = buildProductSizes(
      variantWith([
        { id: 'a', value: '43 1/3', quantity: 2 },
        { id: 'b', value: '43,1/3', quantity: 3 },
      ]),
    );

    expect(sizes).toEqual([{ id: 'b', label: '43 1/3', quantity: 3 }]);
  });

  it('keeps the entry with more stock together with its own id', () => {
    const sizes = buildProductSizes(
      variantWith([
        { id: 'more', value: '43 1/3', quantity: 5 },
        { id: 'less', value: '43,1/3', quantity: 1 },
      ]),
    );

    expect(sizes).toEqual([{ id: 'more', label: '43 1/3', quantity: 5 }]);
  });

  it('keeps the first entry when the stock is equal', () => {
    const sizes = buildProductSizes(
      variantWith([
        { id: 'first', value: '43 1/3', quantity: 2 },
        { id: 'second', value: '43,1/3', quantity: 2 },
      ]),
    );

    expect(sizes).toEqual([{ id: 'first', label: '43 1/3', quantity: 2 }]);
  });

  it('sorts the result by size value, with letter sizes last', () => {
    const sizes = buildProductSizes(
      variantWith([
        { id: 'a', value: '44', quantity: 1 },
        { id: 'b', value: 'XL', quantity: 1 },
        { id: 'c', value: '43 1/3', quantity: 1 },
        { id: 'd', value: '43', quantity: 1 },
        { id: 'e', value: '42 2/3', quantity: 1 },
      ]),
    );

    expect(sizes.map((size) => size.label)).toEqual(['42 2/3', '43', '43 1/3', '44', 'XL']);
  });

  it('falls back to value when displayValue is empty', () => {
    const sizes = buildProductSizes(
      variantWith([{ id: 'a', value: '42', displayValue: '  ', quantity: 1 }]),
    );

    expect(sizes[0].label).toBe('42');
  });

  it('gives an empty list for empty or missing attributes and variants', () => {
    expect(buildProductSizes(variantWith([]))).toEqual([]);
    expect(buildProductSizes({ id: 'v', productName: 'x' } as Variant)).toEqual([]);
    expect(buildProductSizes(null)).toEqual([]);
    expect(buildProductSizes(undefined)).toEqual([]);
  });
});
