import { Routes } from '@angular/router';
import { RoleSelectionComponent } from './pages/role-selection/role-selection.component';

export const routes: Routes = [
  {
    path: 'projection-output',
    loadComponent: () =>
      import('./projection/projection-output.component').then(
        (m) => m.ProjectionOutputComponent,
      ),
  },
  {
    path: 'catalogue',
    loadComponent: () =>
      import('./catalogue/catalogue-page.component').then(
        (m) => m.CataloguePageComponent,
      ),
  },
  {
    path: 'pastor',
    loadComponent: () =>
      import('./pages/pastor/pastor.component').then((m) => m.PastorComponent),
  },
  { path: '', redirectTo: 'role-selection', pathMatch: 'full' },
  { path: 'role-selection', component: RoleSelectionComponent },
  {
    path: 'song-leader',
    data: { preload: true },
    loadComponent: () =>
      import('./pages/songleader/songleader.component').then(
        (m) => m.SongleaderComponent,
      ),
  },
  {
    path: 'song-list-creation',
    data: { preload: true },
    loadComponent: () =>
      import('./pages/songlist-creation/songlist-creation.component').then(
        (m) => m.SonglistCreationComponent,
      ),
  },
  {
    path: 'musician',
    data: { preload: true },
    loadComponent: () =>
      import('./pages/musicians/musicians.component').then(
        (m) => m.MusiciansComponent,
      ),
  },
  {
    path: 'pianist',
    data: { preload: true },
    loadComponent: () =>
      import('./pages/pianist/pianist.component').then(
        (m) => m.PianistComponent,
      ),
  },
  {
    path: 'sound-team',
    data: { preload: true },
    loadComponent: () =>
      import('./pages/sound-team/sound-team.component').then(
        (m) => m.SoundTeamComponent,
      ),
  },
  {
    path: 'deacon',
    data: { preload: true },
    loadComponent: () =>
      import('./pages/deacon-x/deacon-x.component').then(
        (m) => m.DeaconXComponent,
      ),
  },
  {
    path: 'interpreter',
    loadComponent: () =>
      import('./pages/interpreter/interpreter.component').then(
        (m) => m.InterpreterComponent,
      ),
  },
  {
    path: 'projection-team',
    loadComponent: () =>
      import('./pages/projection-team/projection-team.component').then(
        (m) => m.ProjectionTeamComponent,
      ),
  },
];
