import { compareSizeLabels, formatSizeLabel, sizeSortValue } from './size-label';

// The (label, original value) pairs of the backend migration V72__Group_Equivalent_Size_Filters.sql,
// row for row. The backend shows `label` for each `original`. A spelling it has not grouped must
// get the same label here, or one size would stand in the shop under two names.
// prettier-ignore
const V72_SIZE_GROUPS: ReadonlyArray<readonly [label: string, original: string]> = [
  ['1', '1'], ['1', '1.0'],
  ['3', '3'], ['3', '3.0'],
  ['4', '4'], ['4', '4.0'],
  ['6', '6'], ['6', '6.0'],
  ['10', '10'], ['10', '10.0'],
  ['11', '11'], ['11', '11.0'],
  ['12', '12'], ['12', '12.0'],
  ['5', '5'], ['5', '5.0'],
  ['7', '7'], ['7', '7.0'],
  ['8', '8'], ['8', '8.0'],
  ['9', '9'], ['9', '9.0'],
  ['29.5', '29.5'], ['29.5', '29,5'],
  ['31.5', '31.5'], ['31.5', '31,5'],
  ['33.5', '33.5'], ['33.5', '33 1/2'],
  ['35.5', '35.5'], ['35.5', '35,5'], ['35.5', '35 1/2'],
  ['36.5', '36.5'], ['36.5', '36,5'],
  ['37.5', '37.5'], ['37.5', '37,5'], ['37.5', '37 1/2'],
  ['38.5', '38.5'], ['38.5', '38,5'], ['38.5', '38 1/2'],
  ['41.5', '41.5'], ['41.5', '41,5'],
  ['42.5', '42.5'], ['42.5', '42,5'],
  ['44.5', '44.5'], ['44.5', '44,5'],
  ['34 2/3', '34 2/3'], ['34 2/3', '34.2/3'], ['34 2/3', '34,2/3'], ['34 2/3', '342/3'],
  ['35 1/3', '35 1/3'], ['35 1/3', '35.1/3'], ['35 1/3', '35,1/3'], ['35 1/3', '351/3'], ['35 1/3', '35.3333333333333'],
  ['37 1/3', '37 1/3'], ['37 1/3', '37.1/3'], ['37 1/3', '37,1/3'], ['37 1/3', '371/3'], ['37 1/3', '37.3333333333333'], ['37 1/3', '37,3333333333333'],
  ['38 2/3', '38 2/3'], ['38 2/3', '38.2/3'], ['38 2/3', '38,2/3'], ['38 2/3', '382/3'], ['38 2/3', '38.6666666666667'],
  ['39 1/3', '39 1/3'], ['39 1/3', '39.1/3'], ['39 1/3', '39,1/3'], ['39 1/3', '391/3'], ['39 1/3', '39.3333333333333'], ['39 1/3', '39,3333333333333'],
  ['41 1/3', '41 1/3'], ['41 1/3', '41.1/3'], ['41 1/3', '41,1/3'], ['41 1/3', '411/3'], ['41 1/3', '41.333333'], ['41 1/3', '41.3333333333333'], ['41 1/3', '41,3333333333333'],
  ['42 2/3', '42 2/3'], ['42 2/3', '42.2/3'], ['42 2/3', '422/3'],
  ['43 1/3', '43 1/3'], ['43 1/3', '43.1/3'], ['43 1/3', '431/3'], ['43 1/3', '43.3333333333333'],
  ['44 2/3', '44 2/3'], ['44 2/3', '44.2/3'], ['44 2/3', '442/3'],
  ['45 1/3', '45 1/3'], ['45 1/3', '45.1/3'], ['45 1/3', '45,1/3'], ['45 1/3', '451/3'], ['45 1/3', '45.3333333333333'],
  ['46 2/3', '46 2/3'], ['46 2/3', '46.2/3'], ['46 2/3', '46,2/3'], ['46 2/3', '462/3'],
  ['47 1/3', '47 1/3'], ['47 1/3', '47.1/3'], ['47 1/3', '471/3'],
];

describe('size labels', () => {
  it('writes every spelling of a third as the standard label', () => {
    const oneThird = [
      '43 1/3',
      '43.1/3',
      '43,1/3',
      '431/3',
      '43.3333333333333',
      '43,3333333333333',
      '43.333333',
      '43.33',
      ' 43  1/3 ',
    ];
    for (const raw of oneThird) {
      expect(formatSizeLabel(raw)).withContext(raw).toBe('43 1/3');
    }

    const twoThirds = ['38 2/3', '38.2/3', '38,2/3', '382/3', '38.6666666666667', '38.67', '38.66'];
    for (const raw of twoThirds) {
      expect(formatSizeLabel(raw)).withContext(raw).toBe('38 2/3');
    }
  });

  it('writes halves and whole sizes the way the backend labels them', () => {
    expect(formatSizeLabel('35,5')).toBe('35.5');
    expect(formatSizeLabel('35.5')).toBe('35.5');
    expect(formatSizeLabel('35 1/2')).toBe('35.5');
    expect(formatSizeLabel('351/2')).toBe('35.5');
    expect(formatSizeLabel('35.50')).toBe('35.5');
    expect(formatSizeLabel('10.0')).toBe('10');
    expect(formatSizeLabel('10,0')).toBe('10');
    expect(formatSizeLabel('10')).toBe('10');
    expect(formatSizeLabel('19.5')).toBe('19.5');
  });

  it('leaves values that are not a numeric shoe size as they are', () => {
    const untouched = [
      'XL',
      '2XL',
      'L/S',
      '134-140',
      'UNSIZED',
      '110',
      '152',
      '3/4',
      '1/3',
      '2/3',
      '41.3',
      '41.6',
      '36/37',
      '43 2/2',
    ];
    for (const raw of untouched) {
      expect(formatSizeLabel(raw)).withContext(raw).toBe(raw);
    }
  });

  it('returns an empty label for missing values', () => {
    expect(formatSizeLabel('')).toBe('');
    expect(formatSizeLabel('   ')).toBe('');
    expect(formatSizeLabel(null)).toBe('');
    expect(formatSizeLabel(undefined)).toBe('');
  });

  it('gives fractions their numeric position', () => {
    expect(sizeSortValue('43 1/3')).toBeCloseTo(43.3333, 3);
    expect(sizeSortValue('43.3333333333333')).toBeCloseTo(43.3333, 3);
    expect(sizeSortValue('38 2/3')).toBeCloseTo(38.6667, 3);
    expect(sizeSortValue('35,5')).toBe(35.5);
    expect(sizeSortValue('44')).toBe(44);
    expect(sizeSortValue('XL')).toBeNull();
    expect(sizeSortValue('134-140')).toBeNull();
    expect(sizeSortValue('')).toBeNull();
  });

  it('sorts numeric sizes by value and keeps the other labels after them', () => {
    const sizes = ['44', 'XL', '43 1/3', '43', '42 2/3', '43.5', 'L', '134-140', '9', '10'];
    expect([...sizes].sort(compareSizeLabels)).toEqual([
      '9',
      '10',
      '42 2/3',
      '43',
      '43 1/3',
      '43.5',
      '44',
      '134-140',
      'L',
      'XL',
    ]);
  });

  it('gives every original value of the backend size groups the label of its group', () => {
    // A shorter table would let a spelling slip out of the check unnoticed.
    expect(V72_SIZE_GROUPS.length).toBe(100);

    for (const [label, original] of V72_SIZE_GROUPS) {
      expect(formatSizeLabel(original)).withContext(`${original} -> ${label}`).toBe(label);
    }
  });

  it('leaves every backend group label as it is', () => {
    const labels = new Set(V72_SIZE_GROUPS.map(([label]) => label));
    expect(labels.size).toBe(33);

    for (const label of labels) {
      expect(formatSizeLabel(label)).withContext(label).toBe(label);
    }
  });

  it('reads short and long decimal thirds and drops a zero fraction', () => {
    expect(formatSizeLabel('41.33')).toBe('41 1/3');
    expect(formatSizeLabel('41.333333')).toBe('41 1/3');
    expect(formatSizeLabel('1.0')).toBe('1');
  });

  it('leaves bare fractions, ranges, letter sizes and codes untouched', () => {
    const untouched = [
      '1/3',
      '2/3',
      '134-140',
      '6-7',
      'L/S',
      'XL',
      '10Y',
      'UNSIZED',
      '320-128-176',
    ];
    for (const raw of untouched) {
      expect(formatSizeLabel(raw)).withContext(raw).toBe(raw);
    }
  });

  it('has no numeric position for text that only Number() would read as a number', () => {
    for (const raw of ['1e3', '0x10', 'Infinity']) {
      expect(sizeSortValue(raw)).withContext(raw).toBeNull();
    }
    for (const raw of ['XS', 'S', 'M', 'L', 'XL', '2XL', 'L/S', 'UNSIZED']) {
      expect(sizeSortValue(raw)).withContext(raw).toBeNull();
    }
  });

  it('puts fraction labels between the whole sizes around them, ranges and letters last', () => {
    const sizes = ['44', '134-140', '43 1/3', 'XL', '43', '43.5', '42 2/3'];
    expect([...sizes].sort(compareSizeLabels)).toEqual([
      '42 2/3',
      '43',
      '43 1/3',
      '43.5',
      '44',
      '134-140',
      'XL',
    ]);
  });

  it('reads a double printed in full as a third, with a point or a comma', () => {
    const cases: Array<[string, string]> = [
      ['43.333333333333336', '43 1/3'],
      ['38.666666666666664', '38 2/3'],
      ['43,333333333333336', '43 1/3'],
      ['43.3334', '43 1/3'],
    ];
    for (const [raw, label] of cases) {
      expect(formatSizeLabel(raw)).withContext(raw).toBe(label);
    }
    expect(sizeSortValue('43.333333333333336')).toBeCloseTo(43.3333, 3);
  });

  it('keeps real decimals that only start like a third', () => {
    const cases: Array<[string, string]> = [
      ['42.25', '42.25'],
      ['41.5', '41.5'],
      ['41.3', '41.3'],
      ['41.35', '41.35'],
    ];
    for (const [raw, label] of cases) {
      expect(formatSizeLabel(raw)).withContext(raw).toBe(label);
    }
  });
});
