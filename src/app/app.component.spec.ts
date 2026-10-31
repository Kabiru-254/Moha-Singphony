import { RealtimeSyncService } from './services/realtime-sync.service';
import { DisplayAwakeService } from './services/display-awake.service';
import { provideRouter } from '@angular/router';
import { TestBed } from '@angular/core/testing';
import { AppComponent } from './app.component';

describe('AppComponent', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      providers: [provideRouter([])],
      imports: [AppComponent],
    }).compileComponents();
    spyOn(TestBed.inject(RealtimeSyncService), 'initFromConfig').and.resolveTo();
    spyOn(TestBed.inject(DisplayAwakeService), 'enable').and.resolveTo();
  });

  it('should create the app', () => {
    const fixture = TestBed.createComponent(AppComponent);
    const app = fixture.componentInstance;
    expect(app).toBeTruthy();
  });

  it(`should have the 'MOHA-Singphony' title`, () => {
    const fixture = TestBed.createComponent(AppComponent);
    const app = fixture.componentInstance;
    expect(app.title).toEqual('MOHA-Singphony');
  });

  it('should render the connection status and routed content outlet', () => {
    const fixture = TestBed.createComponent(AppComponent);
    fixture.detectChanges();
    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.querySelector('.connection-strip')?.textContent).toContain('Disconnected');
    expect(compiled.querySelector('router-outlet')).not.toBeNull();
  });
});
