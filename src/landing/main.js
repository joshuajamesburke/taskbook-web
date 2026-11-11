/* ---------------------------------------------------------------
   landing/main.js — entry point: every section registers its scene,
   then the engine starts listening to scroll.
   --------------------------------------------------------------- */
import { start } from './engine.js';
import './hero.js';
import './assist.js';
import './undo.js';
import './quickadd.js';
import './list.js';
import './board.js';
import './cal.js';
import './sync.js';
import './cta.js';
import './track.js';

start();
