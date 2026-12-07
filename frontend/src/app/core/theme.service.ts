import { Injectable, signal } from '@angular/core';

const THEME_STORAGE_KEY = 'shiftwise.theme';

function readSavedDark(): boolean {
  try {
    return localStorage.getItem(THEME_STORAGE_KEY) === 'dark';
  } catch {
    return false;
  }
}

@Injectable({ providedIn: 'root' })
export class ThemeService {
  readonly isDark = signal<boolean>(readSavedDark());

  constructor() {
    this.apply(this.isDark());
  }

  toggle(): void {
    const next = !this.isDark();
    this.isDark.set(next);
    this.apply(next);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, next ? 'dark' : 'light');
    } catch {
      /* ignore storage errors */
    }
  }

  private apply(dark: boolean): void {
    if (typeof document === 'undefined') { return; }
    document.documentElement.classList.toggle('dark', dark);
    document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
  }
}
