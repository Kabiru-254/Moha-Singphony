import { bootstrapApplication } from '@angular/platform-browser';
import { appConfig } from './app/app.config';
import { AppComponent } from './app/app.component';

// Remove retired demo bookmarks before starting any live room session.
const launch = new URL(location.href);
if (launch.searchParams.get('backend') === 'emulator') {
  launch.searchParams.delete('backend');
  if (
    !launch.searchParams.has('manage') &&
    !location.pathname.startsWith('/display')
  ) {
    launch.pathname = '/role-selection';
    launch.searchParams.set('switch', '1');
    launch.searchParams.delete('room');
  }
  location.replace(launch.href);
} else {
  // A previous app shell or a dev server may handle old /display/ROOM links.
  const displayRoute = location.pathname.match(
    /^\/display\/([A-Za-z0-9_-]{1,80})\/?$/,
  );
  if (displayRoute) {
    const viewer = new URL('/display.html', location.origin);
    viewer.search = location.search;
    viewer.searchParams.set('room', displayRoute[1]);
    location.replace(viewer.toString());
  } else if (location.pathname === '/display.html') {
    // Never mount the role selector on a projector if the host served index.html.
    document.body.style.background = '#000';
    document.body.textContent = '';
    const note = document.createElement('p');
    note.style.cssText = 'margin:10vh 8vw;color:white;font:20px/1.6 system-ui';
    note.textContent =
      'Musify display file missing. Check that public/display.html was included in the Hosting build.';
    document.body.appendChild(note);
  } else {
    bootstrapApplication(AppComponent, appConfig).catch((err) => {
      console.error(err);
      if (navigator.onLine !== false)
        (window as Window & { musifyBasic?: () => void }).musifyBasic?.();
    });
  }
}
