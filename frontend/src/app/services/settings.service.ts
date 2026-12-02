import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, of, Subject, throwError, TimeoutError } from 'rxjs';
import { catchError, map, tap, timeout } from 'rxjs/operators';
import { environment } from '../../environments/environment';

/** Grades configured under Academic Settings → Grades (settings.classLevels). */
export function normalizeSchoolGrades(raw: unknown): string[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  return Array.from(
    new Set(
      raw
        .map((g) => (typeof g === 'string' ? g.trim() : String(g ?? '').trim()))
        .filter((g) => g.length > 0)
    )
  ).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true }));
}

@Injectable({
  providedIn: 'root'
})
export class SettingsService {
  private apiUrl = environment.apiUrl;
  private readonly brandingRefresh$ = new Subject<void>();

  /** Emits when school branding (name, logo, website, Facebook) should reload. */
  readonly brandingRefreshRequested$ = this.brandingRefresh$.asObservable();

  constructor(private http: HttpClient) { }

  requestBrandingRefresh(): void {
    this.brandingRefresh$.next();
  }

  private handleError<T>(operation: string, fallback: T) {
    return (error: any): Observable<T> => {
      const status = error?.status;
      const msg = error?.error?.message || error?.message || error?.statusText || 'Unknown error';
      if (status === 0 || error?.message?.includes('Connection refused')) {
        console.warn(
          `[SettingsService] ${operation} failed: backend not reachable (status 0). ` +
          'Ensure the backend is running (e.g. npm run dev in the backend folder) and listening on port 3001.'
        );
        return of(fallback);
      }
      if (status === 401) {
        console.warn(`[SettingsService] ${operation} failed: 401 Unauthorized. Please log in.`);
      } else if (status === 504) {
        console.warn(
          `[SettingsService] ${operation} failed: 504 Gateway Timeout. ` +
          'The backend took too long to respond. Ensure the backend is running (npm start in backend folder), ' +
          'the database is up, and restart the Angular dev server (ng serve) so the proxy uses a longer timeout.'
        );
      } else {
        console.error(`[SettingsService] ${operation} failed: status ${status} - ${msg}`, error);
      }
      return of(fallback);
    };
  }

  /** School name and logo for login and other pages before sign-in. */
  getPublicBranding(): Observable<{ schoolName: string; schoolLogo: string | null }> {
    return this.http
      .get<{ schoolName: string; schoolLogo: string | null }>(`${this.apiUrl}/settings/public/branding`)
      .pipe(
        timeout(15000),
        catchError(this.handleError('getPublicBranding', { schoolName: '', schoolLogo: null }))
      );
  }

  getSettings(): Observable<any> {
    return this.http.get(`${this.apiUrl}/settings`).pipe(
      timeout(60000),
      catchError((error) => {
        if (error instanceof TimeoutError || error?.name === 'TimeoutError') {
          return throwError(() => error);
        }
        return this.handleError('getSettings', {})(error);
      })
    );
  }

  /** School grades from Academic Settings → Grades tab (persisted as classLevels). */
  getSchoolGrades(): Observable<string[]> {
    return this.getSettings().pipe(
      map((settings) => normalizeSchoolGrades(settings?.classLevels)),
      tap((grades) => {
        try {
          localStorage.setItem('settings_classLevels', JSON.stringify(grades));
        } catch {
          /* ignore quota errors */
        }
      })
    );
  }

  /** Sends a test email using the given (possibly unsaved) email settings; blank password = saved one. */
  sendTestEmail(payload: { to?: string; emailSettings?: any }): Observable<{ ok: boolean; message: string }> {
    return this.http.post<{ ok: boolean; message: string }>(`${this.apiUrl}/settings/test-email`, payload);
  }

  updateSettings(settings: any): Observable<any> {
    console.log('[SettingsService] Updating settings, API URL:', `${this.apiUrl}/settings`);
    return this.http.put(`${this.apiUrl}/settings`, settings).pipe(
      tap({
        next: (response) => {
          console.log('[SettingsService] ✅ Settings update response received:', response);
        },
        error: (error) => {
          console.error('[SettingsService] ❌ Error in updateSettings:', error);
        },
        complete: () => {
          console.log('[SettingsService] Settings update observable completed');
        }
      }),
      catchError((error) => {
        console.error('[SettingsService] Error caught in catchError:', error);
        throw error; // Re-throw to let component handle it
      })
    );
  }

  getActiveTerm(): Observable<any> {
    return this.http.get(`${this.apiUrl}/settings/active-term`).pipe(
      catchError(this.handleError('getActiveTerm', { activeTerm: null }))
    );
  }

  getYearEndReminders(): Observable<any> {
    return this.http.get(`${this.apiUrl}/settings/reminders`).pipe(
      catchError(this.handleError('getYearEndReminders', []))
    );
  }

  processOpeningDay(): Observable<any> {
    return this.http.post(`${this.apiUrl}/settings/opening-day`, {});
  }

  processClosingDay(): Observable<any> {
    return this.http.post(`${this.apiUrl}/settings/closing-day`, {});
  }

  getUniformItems(): Observable<any> {
    return this.http.get(`${this.apiUrl}/settings/uniform-items`).pipe(
      catchError(this.handleError('getUniformItems', []))
    );
  }

  createUniformItem(data: any): Observable<any> {
    return this.http.post(`${this.apiUrl}/settings/uniform-items`, data);
  }

  updateUniformItem(id: string, data: any): Observable<any> {
    return this.http.put(`${this.apiUrl}/settings/uniform-items/${id}`, data);
  }

  deleteUniformItem(id: string): Observable<any> {
    return this.http.delete(`${this.apiUrl}/settings/uniform-items/${id}`);
  }

  resetSystemData(payload: { confirm: boolean }): Observable<any> {
    return this.http.post(`${this.apiUrl}/settings/reset-system`, payload);
  }
}

