import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Observable, throwError } from 'rxjs';
import { catchError, map } from 'rxjs/operators';

import { runtimeApiUrl } from '../config/runtime-config.service';
import { AuthService } from '../auth/auth.service';
import {
  AssignSizeFilterGroupDTO,
  AttributeDTO,
  AttributeValueDTO,
} from './admin-products.models';

type RawAttributeDTO = Partial<AttributeDTO> & {
  id?: string;
  name?: string | null;
  displayValue?: string | null;
  value?: string | null;
};

type RawAttributeValueDTO = Partial<AttributeValueDTO> & {
  id?: string;
  value?: string | null;
  displayValue?: string | null;
  parent?: { id?: string; value?: string | null; displayValue?: string | null } | null;
};

function normalizeAttribute(raw: RawAttributeDTO): AttributeDTO | null {
  const id = String(raw?.id ?? '').trim();
  if (!id) return null;

  const canonicalName = String(raw?.name ?? raw?.value ?? '').trim();
  const displayValue = String(raw?.displayValue ?? '').trim() || undefined;
  const name = canonicalName || displayValue || '';
  if (!name) return null;

  return { id, name, displayValue };
}

function normalizeAttributeValue(raw: RawAttributeValueDTO): AttributeValueDTO | null {
  const id = String(raw?.id ?? '').trim();
  if (!id) return null;

  const canonicalValue = String(raw?.value ?? '').trim();
  const displayValue = String(raw?.displayValue ?? '').trim() || undefined;
  const value = canonicalValue || displayValue || '';
  if (!value) return null;

  const parent = raw?.parent
    ? {
        id: String(raw.parent.id ?? '').trim() || undefined,
        value: String(raw.parent.value ?? '').trim() || undefined,
        displayValue: String(raw.parent.displayValue ?? '').trim() || undefined,
      }
    : null;

  // Group fields pass through untouched. `value` stays the original record: this normalizer also
  // serves colours and genders, and administrators must see sizes exactly as they are stored.
  const filterGroupId = String(raw?.filterGroupId ?? '').trim() || null;
  const filterGroupLabel = String(raw?.filterGroupLabel ?? '').trim() || null;

  return { id, value, displayValue, parent, filterGroupId, filterGroupLabel };
}

@Injectable({ providedIn: 'root' })
export class AdminAttributesApi {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);

  getAttributes(): Observable<AttributeDTO[]> {
    const token = this.auth.accessToken();
    if (!token) return throwError(() => new Error('Nema tokena. Prijavite se kao admin.'));

    const headers = new HttpHeaders({
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    });

    const url = runtimeApiUrl(`/attributes`);

    return this.http.get<RawAttributeDTO[]>(url, { headers }).pipe(
      map((items) =>
        (items ?? [])
          .map(normalizeAttribute)
          .filter((item): item is AttributeDTO => item !== null),
      ),
      catchError((err) => {
        console.error('[AdminAttributesApi] getAttributes failed:', err);
        return throwError(() => err);
      }),
    );
  }

  getAttributeValues(attributeId: string): Observable<AttributeValueDTO[]> {
    const token = this.auth.accessToken();
    if (!token) return throwError(() => new Error('Nema tokena. Prijavite se kao admin.'));

    const headers = new HttpHeaders({
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    });

    const url = runtimeApiUrl(`/attributes/${encodeURIComponent(attributeId)}/values`);

    return this.http.get<RawAttributeValueDTO[]>(url, { headers }).pipe(
      map((items) =>
        (items ?? [])
          .map(normalizeAttributeValue)
          .filter((item): item is AttributeValueDTO => item !== null),
      ),
      catchError((err) => {
        console.error('[AdminAttributesApi] getAttributeValues failed:', err);
        return throwError(() => err);
      }),
    );
  }

  /**
   * Links a size value to the standardized group of an equivalent value. The backend cannot undo
   * the link, move a value to another group or rename a group afterwards.
   */
  assignSizeFilterGroup(
    valueId: string,
    body: AssignSizeFilterGroupDTO,
  ): Observable<AttributeValueDTO | null> {
    const token = this.auth.accessToken();
    if (!token) return throwError(() => new Error('Nema tokena. Prijavite se kao admin.'));

    const headers = new HttpHeaders({
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    });

    const url = runtimeApiUrl(
      `/attributes/admin/values/${encodeURIComponent(valueId)}/filter-group`,
    );
    const label = String(body.label ?? '').trim();
    const payload: AssignSizeFilterGroupDTO = {
      referenceValueId: body.referenceValueId,
      ...(label ? { label } : {}),
    };

    return this.http.put<RawAttributeValueDTO | null>(url, payload, { headers }).pipe(
      map((item) => (item ? normalizeAttributeValue(item) : null)),
      catchError((err) => {
        console.error('[AdminAttributesApi] assignSizeFilterGroup failed:', err);
        return throwError(() => err);
      }),
    );
  }
}
