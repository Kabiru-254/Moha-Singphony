import { Component, OnInit } from '@angular/core';

import { FormsModule } from '@angular/forms';
import { CatalogueService } from './catalogue.service';
@Component({
  selector: 'app-leader-profile',
  standalone: true,
  imports: [FormsModule],
  template: `<div class="profile">
      <label
        >Who is leading?<select
        [ngModel]="catalogue.selectedLeader()"
        (ngModelChange)="catalogue.chooseLeader($event)"
        [disabled]="!catalogue.ready() || !!catalogue.lockedLeader()"
        >
        <option value="">Select song leader</option>
        @for (person of people(); track person) {
          <option [value]="person.id">
            {{ person.name }}
          </option>
        }
      </select></label
      >
      <details>
        <summary>Add leader</summary>
        <form (ngSubmit)="add()">
          <input
            aria-label="New leader name"
            name="leaderName"
            [(ngModel)]="name"
            maxlength="80"
            placeholder="Leader’s name"
            /><button [disabled]="busy || !name.trim() || !catalogue.ready()">
            Add
          </button>
        </form>
      </details>
      @if (error) {
        <small role="alert">{{ error }}</small
          >
        }@if (catalogue.error()) {
        <small role="alert">{{
          catalogue.error()
        }}</small>
      }
    </div>`,
  styles: [
    `
      :host {
        display: block;
      }
      .profile {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 16px;
        padding: 14px 30px;
        background: #fffefb;
        border-bottom: 1px solid #dce4d6;
        color: #253d33;
        font: inherit;
      }
      label {
        display: flex;
        align-items: center;
        gap: 12px;
        font-size: 13px;
        font-weight: 600;
      }
      select,
      input,
      button {
        min-height: 42px;
        border: 1px solid #ccd8c5;
        border-radius: 6px;
        background: #fffefb;
        color: #253d33;
        padding: 8px 12px;
        font: inherit;
      }
      summary {
        font-size: 13px;
        cursor: pointer;
      }
      form {
        display: flex;
        gap: 8px;
        margin-top: 8px;
      }
      small {
        color: #8b3d30;
      }
      button {
        cursor: pointer;
      }
      select:focus-visible,
      input:focus-visible,
      button:focus-visible {
        outline: 2px solid #769669;
        outline-offset: 2px;
      }
      @media (max-width: 600px) {
        .profile {
          padding: 12px 16px;
        }
        label {
          flex-wrap: wrap;
        }
        form {
          flex-wrap: wrap;
        }
      }
    `,
  ],
})
export class LeaderProfileComponent implements OnInit {
  name = '';
  error = '';
  busy = false;
  constructor(public catalogue: CatalogueService) {}
  ngOnInit(): void {
    this.catalogue.start();
  }
  people() {
    return Object.values(this.catalogue.leaders()).sort((a, b) =>
      a.name.localeCompare(b.name),
    );
  }
  async add() {
    this.busy = true;
    this.error = '';
    try {
      await this.catalogue.createLeader(this.name);
      this.name = '';
    } catch (e) {
      this.error = e instanceof Error ? e.message : 'Could not save leader.';
    } finally {
      this.busy = false;
    }
  }
}
