import { Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { SongBrowserComponent } from './song-browser.component';
@Component({
  standalone: true,
  imports: [RouterLink, SongBrowserComponent],
  template: `<nav>
      <a routerLink="/song-leader" queryParamsHandling="preserve"
        >← Live controls</a
      ><a routerLink="/song-list-creation" queryParamsHandling="preserve"
        >Setlists →</a
      >
    </nav>
    <app-song-browser mode="manage"></app-song-browser>`,
  styles: [
    `
      nav {
        display: flex;
        justify-content: space-between;
        padding: 18px 24px;
        background: #f8f9f5;
      }
      a {
        font-family: inherit;
        font-size: 14px;
        font-weight: 600;
        color: #355d49;
        text-decoration: none;
      }
    `,
  ],
})
export class CataloguePageComponent {}
