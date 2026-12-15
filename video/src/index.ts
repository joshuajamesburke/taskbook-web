// The pinned day goes first, before anything reads the date.
import "./clock.js";
import { registerRoot } from "remotion";
import { RemotionRoot } from "./Root";

registerRoot(RemotionRoot);
