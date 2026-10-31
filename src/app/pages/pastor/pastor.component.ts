import { Component } from '@angular/core';
import { MessageType, RecipientRole } from '../../services/message.service';
import {
  TeamConsoleComponent,
  TeamCue,
} from '../../shared/team-console/team-console.component';
@Component({
  selector: 'app-pastor',
  standalone: true,
  imports: [TeamConsoleComponent],
  template: ` <app-team-console
    title="Pastor"
    subtitle="Follow the invitation signal and stay connected with the service team."
    icon="church"
    [role]="role"
    [showServiceContext]="false"
    [copySongLeader]="false"
    [cues]="cues"
  ></app-team-console>`,
})
export class PastorComponent {
  readonly role = RecipientRole.PASTOR;
  readonly cues: TeamCue[] = ['Ready', 'Need a moment', 'Coming'].map(
    (label) => ({
      label,
      group: 'To service team',
      type: MessageType.SERVICE_COORDINATION,
      recipients: [
        RecipientRole.SONG_LEADER,
        RecipientRole.DEACON,
        RecipientRole.SOUND_TEAM,
      ],
    }),
  );
}
