// The notice shown over a game when it starts recording. src-tauri/src/notice.rs opens it, sets
// what it says before it loads, and closes it once it's been up for `shownForMs`.

import './notice.css';

type Content = {
  game: string;
  shortcut: string;
  shownForMs: number;
  /** In a bottom corner of the screen. */
  bottom: boolean;
};

declare global {
  interface Window {
    __CLIPPER_NOTICE__?: Content | null;
  }
}

/** How long the fade in and out each take. */
const FADE_MS = 300;

const content = window.__CLIPPER_NOTICE__;
const notice = document.getElementById('notice');
const game = document.getElementById('game');
const shortcut = document.getElementById('shortcut');

if (content && notice && game && shortcut) {
  game.textContent = content.game;
  shortcut.textContent = content.shortcut;
  notice.classList.toggle('bottom', content.bottom);
  notice.hidden = false;
  notice.style.setProperty('--fade', `${FADE_MS}ms`);
  // The next frame, so the fade in runs from the hidden state.
  requestAnimationFrame(() => notice.classList.add('shown'));
  setTimeout(
    () => notice.classList.remove('shown'),
    Math.max(0, content.shownForMs - FADE_MS),
  );
}
