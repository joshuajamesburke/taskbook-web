import { Composition, Folder } from "remotion";
import "./brand.js";
import { Ad, DURATION, FPS } from "./Ad.jsx";
import { AppStory } from "./AppStory.jsx";
import { TitleCard } from "./TitleCard.jsx";
import { EndCard } from "./EndCard.jsx";
import { Intro } from "./Intro.jsx";
import { Breakdown } from "./Breakdown.jsx";

export const RemotionRoot: React.FC = () => {
  return (
    <>
      <Composition id="TaskbookAd" component={Ad} durationInFrames={DURATION} fps={FPS} width={1920} height={1080} />
      <Folder name="Scenes">
        <Composition id="AppStory" component={AppStory} durationInFrames={20 * FPS} fps={FPS} width={1920} height={1080} defaultProps={{ from: 0 }} />
        <Composition id="TitleCard" component={TitleCard} durationInFrames={60} fps={FPS} width={1920} height={1080}
          defaultProps={{ n: "02", kicker: "Questions", words: "It asks before it guesses.", hl: "asks", look: "ink" }} />
        <Composition id="Intro" component={Intro} durationInFrames={120} fps={FPS} width={1920} height={1080} />
        <Composition id="Breakdown" component={Breakdown} durationInFrames={180} fps={FPS} width={1920} height={1080} />
        <Composition id="EndCard" component={EndCard} durationInFrames={180} fps={FPS} width={1920} height={1080} />
      </Folder>
    </>
  );
};
