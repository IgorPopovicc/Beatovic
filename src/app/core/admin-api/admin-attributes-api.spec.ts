import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { AuthService } from '../auth/auth.service';
import { AdminAttributesApi } from './admin-attributes-api';
import { AttributeValueDTO } from './admin-products.models';

const SIZE_ATTRIBUTE_ID = 'size-attribute-id';
const VALUES_URL = `/api/attributes/${SIZE_ATTRIBUTE_ID}/values`;
const FILTER_GROUP_URL = '/api/attributes/admin/values/value-new/filter-group';

describe('AdminAttributesApi', () => {
  let http: HttpTestingController;
  let auth: jasmine.SpyObj<AuthService>;
  let api: AdminAttributesApi;

  beforeEach(() => {
    auth = jasmine.createSpyObj<AuthService>('AuthService', ['accessToken']);
    auth.accessToken.and.returnValue('test-token');

    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideZonelessChangeDetection(),
        { provide: AuthService, useValue: auth },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    api = TestBed.inject(AdminAttributesApi);
  });

  afterEach(() => http.verify());

  describe('getAttributeValues', () => {
    it('sends the admin token', () => {
      api.getAttributeValues(SIZE_ATTRIBUTE_ID).subscribe();

      const request = http.expectOne(VALUES_URL);
      expect(request.request.method).toBe('GET');
      expect(request.request.headers.get('Authorization')).toBe('Bearer test-token');
      request.flush([]);
    });

    it('keeps every original record with its own value and group fields', () => {
      let values: AttributeValueDTO[] | undefined;
      api.getAttributeValues(SIZE_ATTRIBUTE_ID).subscribe((result) => (values = result));

      http.expectOne(VALUES_URL).flush([
        {
          id: 'value-a',
          value: '41.1/3',
          displayValue: '41.1/3',
          filterGroupId: 'group-id',
          filterGroupLabel: '41 1/3',
        },
        {
          id: 'value-b',
          value: '41,1/3',
          displayValue: '41,1/3',
          filterGroupId: 'group-id',
          filterGroupLabel: '41 1/3',
        },
        {
          id: 'value-c',
          value: '43.3333333333333',
          displayValue: '43.3333333333333',
          filterGroupId: null,
          filterGroupLabel: null,
        },
      ]);

      expect(values?.length).toBe(3);
      expect(values?.[0]).toEqual(
        jasmine.objectContaining({
          id: 'value-a',
          value: '41.1/3',
          displayValue: '41.1/3',
          filterGroupId: 'group-id',
          filterGroupLabel: '41 1/3',
        }),
      );
      expect(values?.[1]).toEqual(
        jasmine.objectContaining({
          id: 'value-b',
          value: '41,1/3',
          displayValue: '41,1/3',
          filterGroupId: 'group-id',
          filterGroupLabel: '41 1/3',
        }),
      );
      // An ungrouped decimal stays a decimal: the admin client never standardizes a size itself.
      expect(values?.[2]).toEqual(
        jasmine.objectContaining({
          id: 'value-c',
          value: '43.3333333333333',
          displayValue: '43.3333333333333',
          filterGroupId: null,
          filterGroupLabel: null,
        }),
      );
    });

    it('fails without a token and sends nothing', () => {
      auth.accessToken.and.returnValue(null);
      let error: unknown;

      api.getAttributeValues(SIZE_ATTRIBUTE_ID).subscribe({ error: (err) => (error = err) });

      expect(error).toEqual(jasmine.any(Error));
      http.expectNone(VALUES_URL);
    });
  });

  describe('assignSizeFilterGroup', () => {
    it('sends only the reference when no label is given', () => {
      api.assignSizeFilterGroup('value-new', { referenceValueId: 'value-a' }).subscribe();

      const request = http.expectOne(FILTER_GROUP_URL);
      expect(request.request.method).toBe('PUT');
      expect(request.request.headers.get('Authorization')).toBe('Bearer test-token');
      expect(request.request.body).toEqual({ referenceValueId: 'value-a' });
      request.flush(null);
    });

    it('leaves a blank label out of the payload', () => {
      api.assignSizeFilterGroup('value-new', { referenceValueId: 'value-a', label: '   ' }).subscribe();

      const request = http.expectOne(FILTER_GROUP_URL);
      expect(request.request.body).toEqual({ referenceValueId: 'value-a' });
      expect('label' in request.request.body).toBeFalse();
      request.flush(null);
    });

    it('sends the trimmed label when one is given', () => {
      api
        .assignSizeFilterGroup('value-new', { referenceValueId: 'value-c', label: '  43 1/3 ' })
        .subscribe();

      const request = http.expectOne(FILTER_GROUP_URL);
      expect(request.request.method).toBe('PUT');
      expect(request.request.body).toEqual({ referenceValueId: 'value-c', label: '43 1/3' });
      request.flush(null);
    });

    it('returns the linked value with the group the backend assigned', () => {
      let linked: AttributeValueDTO | null | undefined;
      api
        .assignSizeFilterGroup('value-new', { referenceValueId: 'value-a' })
        .subscribe((result) => (linked = result));

      http.expectOne(FILTER_GROUP_URL).flush({
        id: 'value-new',
        value: '41 1/3',
        displayValue: '41 1/3',
        filterGroupId: 'group-id',
        filterGroupLabel: '41 1/3',
      });

      expect(linked).toEqual(
        jasmine.objectContaining({
          id: 'value-new',
          value: '41 1/3',
          filterGroupId: 'group-id',
          filterGroupLabel: '41 1/3',
        }),
      );
    });

    it('escapes the value id in the path', () => {
      api.assignSizeFilterGroup('a/b', { referenceValueId: 'value-a' }).subscribe();

      http.expectOne('/api/attributes/admin/values/a%2Fb/filter-group').flush(null);
    });

    it('fails without a token and sends nothing', () => {
      auth.accessToken.and.returnValue(null);
      let error: unknown;

      api
        .assignSizeFilterGroup('value-new', { referenceValueId: 'value-a', label: '41 1/3' })
        .subscribe({ error: (err) => (error = err) });

      expect(error).toEqual(jasmine.any(Error));
      http.expectNone(FILTER_GROUP_URL);
    });
  });
});
