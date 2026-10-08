/* ---------------------------------------------------------------
   landing/main.js — entry point: every section registers its scene,
   then the engine starts listening to scroll.
   --------------------------------------------------------------- */
import { start } from './engine.js';
import './quickadd.js';
import './list.js';
import './board.js';
import './cal.js';
import './autoblock.js';
import './sync.js';
import './assist.js';
import './undo.js';
import './cta.js';

start();
