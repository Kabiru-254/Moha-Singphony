import { Injectable, Component, inject } from '@angular/core';
import { Dialog, DialogModule, DialogRef, DIALOG_DATA } from '@angular/cdk/dialog';
import { firstValueFrom } from 'rxjs';

interface Confirmation { title: string; message: string; action: string; }

@Component({
  standalone: true,
  imports: [DialogModule],
  template: `
    <section>
      <header><h2 id="confirmation-title">{{ data.title }}</h2>
        <button class="close" type="button" aria-label="Close confirmation" (click)="ref.close(false)">×</button>
      </header>
      <p id="confirmation-message">{{ data.message }}</p>
      <footer>
        <button type="button" (click)="ref.close(false)">Cancel</button>
        <button class="confirm" type="button" (click)="ref.close(true)">{{ data.action }}</button>
      </footer>
    </section>`,
  styles: [`
    :host { display: block; font-family: inherit; color: #253d33; }
    section { padding: 28px; background: #fffefb; border: 1px solid #dce4d6; border-radius: 8px; box-shadow: 0 24px 80px #162b2433; }
    header { display: flex; align-items: start; gap: 20px; justify-content: space-between; }
    h2 { margin: 0; color: #253d33; font-family: inherit; font-size: 21px; font-weight: 600; line-height: 1.4; }
    p { margin: 16px 0 28px; color: #617064; font-size: 15px; line-height: 1.65; overflow-wrap: anywhere; }
    footer { display: flex; justify-content: flex-end; gap: 10px; }
    button { min-height: 44px; padding: 10px 18px; border: 1px solid #d2ddcf; border-radius: 6px; background: #fffefb; color: #253d33; font: inherit; cursor: pointer; }
    button:hover { background: #edf2e9; }
    button:focus-visible { outline: 3px solid #809b6e; outline-offset: 3px; }
    .close { min-width: 44px; padding: 0; margin: -8px -8px 0 0; border: 0; font-size: 25px; }
    .confirm { background: #355d49; border-color: #355d49; color: white; }
    .confirm:hover { background: #294b39; }
  `],
})
export class ConfirmationComponent {
  readonly data = inject<Confirmation>(DIALOG_DATA);
  readonly ref = inject<DialogRef<boolean>>(DialogRef);
}

@Injectable({ providedIn: 'root' })
export class ConfirmationService {
  private readonly dialog = inject(Dialog);
  async ask(data: Confirmation): Promise<boolean> {
    const ref = this.dialog.open<boolean>(ConfirmationComponent, {
      data, width: '460px', maxWidth: 'calc(100vw - 32px)',
      ariaLabelledBy: 'confirmation-title', ariaDescribedBy: 'confirmation-message',
      autoFocus: 'button', restoreFocus: true, closeOnNavigation: true,
    });
    return (await firstValueFrom(ref.closed)) === true;
  }
}
