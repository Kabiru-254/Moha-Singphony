import { TestBed } from '@angular/core/testing';
import { DialogModule } from '@angular/cdk/dialog';
import { OverlayContainer } from '@angular/cdk/overlay';
import { ConfirmationService } from './confirmation.service';

describe('Custom confirmation', () => {
  beforeEach(() => TestBed.configureTestingModule({ imports: [DialogModule] }));

  it('cancels on backdrop click without accepting the action', async () => {
    const result = TestBed.inject(ConfirmationService).ask({ title: 'Reset?', message: 'Return to waiting.', action: 'Reset' });
    const overlay = TestBed.inject(OverlayContainer).getContainerElement();
    (overlay.querySelector('.cdk-overlay-backdrop') as HTMLElement).click();
    expect(await result).toBeFalse();
  });

  it('accepts only when the explicit action is clicked', async () => {
    const result = TestBed.inject(ConfirmationService).ask({ title: 'Reset?', message: 'Return to waiting.', action: 'Reset' });
    const overlay = TestBed.inject(OverlayContainer).getContainerElement();
    (overlay.querySelector('button.confirm') as HTMLElement).click();
    expect(await result).toBeTrue();
  });
});
