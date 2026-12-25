import { installChromeShim, createLocalStorageArea } from "@openbot-ext/t3-openbot-embed/chrome-shim";
import { readSession, useStorageArea } from "@openbot-ext/extension-storage";
installChromeShim(createLocalStorageArea());
useStorageArea(createLocalStorageArea());
export { readSession };
export { createOpenBotBridge } from "@openbot-ext/t3-openbot-embed/bridge-controller";
export { tryAgainTogether } from "./again";
export { createShare } from "./share";
export { answerBotCall } from "@author/openBotRelay";
