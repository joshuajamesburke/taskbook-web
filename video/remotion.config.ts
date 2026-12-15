/**
 * Note: When using the Node.JS APIs, the config file
 * doesn't apply. Instead, pass options directly to the APIs.
 *
 * All configuration options: https://remotion.dev/docs/config
 */

import { Config } from "@remotion/cli/config";

Config.setRspack(true);
// Flat UI and fine type: PNG frames and a low CRF, so hairlines and small text don't smear.
Config.setVideoImageFormat("png");
Config.setCrf(16);
Config.setOverwriteOutput(true);
Config.setDefaultPremountInSeconds(2);
