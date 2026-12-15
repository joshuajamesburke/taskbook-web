import { Composition, Folder } from "remotion";
import "./brand.js";
import { Ad, DURATION, FPS } from "./Ad.jsx";
import { AppStory } from "./AppStory.jsx";
import { TitleCard } from "./TitleCard.jsx";
import { EndCard } from "./EndCard.jsx";

export const RemotionRoot: React.FC = () => {
  return (
    <>
      <Composition id="TaskbookAd" component={Ad} durationInFrames={DURATION} fps={FPS} width={1920} height={1080} />
      <Folder name="Scenes">
        <Composition id="AppStory" component={AppStory} durationInFrames={Math.round(22.3 * FPS)} fps={FPS} width={1920} height={1080} defaultProps={{ from: 0 }} />
        <Composition id="TitleCard" component={TitleCard} durationInFrames={54} fps={FPS} width={1920} height={1080}
          defaultProps={{ n: "02", kicker: "Questions", words: "It asks before it guesses.", hl: "asks" }} />
        <Composition id="EndCard" component={EndCard} durationInFrames={135} fps={FPS} width={1920} height={1080} />
      </Folder>
    </>
  );
};
