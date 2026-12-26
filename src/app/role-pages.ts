import { Injectable } from '@angular/core';
import { PreloadingStrategy, Route } from '@angular/router';
import { catchError, EMPTY, Observable } from 'rxjs';

/**
 * Fetch the role pages in the background once Musify has opened. Moving
 * between roles then stays instant, and works if the connection drops.
 */
@Injectable({ providedIn: 'root' })
export class RolePages implements PreloadingStrategy {
  preload(route: Route, load: () => Observable<unknown>): Observable<unknown> {
    // A failed fetch is tried again when someone opens the page.
    return route.data?.['preload'] ? load().pipe(catchError(() => EMPTY)) : EMPTY;
  }
}
