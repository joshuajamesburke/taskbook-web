/* ---------------------------------------------------------------
   useDom.js — the app's own DOM, driven by Remotion's frame.

   The scenes build their nodes with the landing page's kit (the same
   markup task.js and aipanel.js produce), once, and then set every
   frame from the time alone: draw() must not depend on the frame
   before it, because Remotion renders frames out of order and in
   several tabs at once. The first draw waits for the fonts, since
   the pointer's targets are measured from the laid-out text.
   --------------------------------------------------------------- */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { continueRender, delayRender } from 'remotion';
import { fontsReady } from './brand.js';

export function useDom(build, draw, t) {
  const host = useRef(null);
  const ctx = useRef(null);
  const [handle] = useState(() => delayRender('Loading Taskbook fonts'));
  const [ready, setReady] = useState(false);
  const released = useRef(false);

  useEffect(() => {
    let live = true;
    fontsReady.then(() => live && setReady(true));
    return () => { live = false; };
  }, []);

  useLayoutEffect(() => {
    if (!ready) return;
    if (!ctx.current) {
      ctx.current = build();
      host.current.replaceChildren(ctx.current.root);
    }
    draw(ctx.current, t);
    if (!released.current) {
      released.current = true;
      continueRender(handle);
    }
  }, [ready, t]);

  return host;
}
