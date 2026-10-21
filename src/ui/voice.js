/* ---------------------------------------------------------------
   voice.js — speech to text, with the browser's own recognition.

   Chrome, Edge and Safari turn speech into text for free (the Web
   Speech API); Firefox can't, so callers hide the mic there. Taskbook
   only ever sees the text: the audio goes to the browser's speech
   service (Google, Microsoft or Apple), which the privacy page says.

   Browsers end a session on their own after a pause or a minute, so a
   session that ends while the user is still talking is quietly started
   again, and the pieces are joined into one transcript. Long silence
   ends it for good, as stopping would.
   --------------------------------------------------------------- */
const Recognition = typeof window !== 'undefined' && (window.SpeechRecognition || window.webkitSpeechRecognition);

export const voiceSupported = () => !!Recognition;

const SAID = {
  'not-allowed': 'Microphone access is blocked. Allow it from the icon in the address bar, then try again.',
  'service-not-allowed': 'This browser won’t let pages use speech recognition. Try Chrome, Edge or Safari.',
  'audio-capture': 'No microphone was found.',
  network: 'Speech recognition needs an internet connection.',
  'language-not-supported': 'Speech recognition doesn’t support this language here.',
};

/**
 * Start listening. `onText(finalText, interimText)` fires as words arrive; `onEnd(text, error)` once, when it
 * stops, with everything heard and, if it failed, a sentence saying why. Returns `{ stop, cancel }`: stop keeps
 * what was heard, cancel throws it away (onEnd gets an empty text).
 */
export function listen({ onText, onEnd, lang = navigator.language || 'en-US' } = {}) {
  let heard = '', finished = false, wanted = true, quiet = 0;
  let rec = null;

  const finish = (error = null) => {
    if (finished) return;
    finished = true; wanted = false;
    try { rec?.abort(); } catch { /* already stopped */ }
    onEnd?.(heard.trim(), error);
  };

  const begin = () => {
    rec = new Recognition();
    rec.lang = lang;
    rec.continuous = true;
    rec.interimResults = true;
    let session = '';
    rec.onresult = (e) => {
      quiet = 0;
      let interim = '';
      session = '';
      for (let i = 0; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) session += r[0].transcript;
        else interim += r[0].transcript;
      }
      onText?.(join(heard, session), interim.trim());
    };
    rec.onerror = (e) => {
      if (e.error === 'no-speech') { quiet++; return; }      // a pause; onend decides whether to carry on
      if (e.error === 'aborted') return;
      finish(SAID[e.error] || `Speech recognition stopped (${e.error}).`);
    };
    rec.onend = () => {
      heard = join(heard, session);
      // three silent sessions in a row is someone who has finished, not paused
      if (wanted && !finished && quiet < 3) {
        try { begin(); } catch { finish(); }
      } else finish();
    };
    rec.start();
  };

  try { begin(); } catch (e) { setTimeout(() => finish(SAID['service-not-allowed']), 0); }
  return {
    stop() { wanted = false; try { rec?.stop(); } catch { finish(); } },   // onend delivers what was heard
    cancel() { heard = ''; finish(); },
  };
}

const join = (a, b) => [a.trim(), b.trim()].filter(Boolean).join(' ');
