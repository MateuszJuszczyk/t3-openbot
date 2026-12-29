import { boot } from "./boot";
import { followTheme } from "./theme";
await Promise.all([boot(), followTheme()]);
await (await import("./app")).show();
