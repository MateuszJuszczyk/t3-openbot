// T3 Code's own build plus an entry that names the borrowed pieces.
import { resolve } from "node:path";
import base from "../vite.config.ts";

export default async (env) => {
  const config = await base(env);
  const { rolldownOptions } = config.build;
  return {
    ...config,
    // The entry is outside src, where tsconfig paths do not reach.
    resolve: { ...config.resolve, alias: { "~": resolve("src") } },
    plugins: [
      {
        name: "refurnish:without-openbot-styles",
        enforce: "pre",
        resolveId: (id) => (id.endsWith("/openbot-embed-host.css") ? "\0no-styles" : null),
        load: (id) => (id === "\0no-styles" ? "" : null),
      },
      ...config.plugins.filter((plugin) => plugin?.name !== "t3code:copy-openbot-vendor"),
    ],
    build: {
      ...config.build,
      outDir: ".refurnish/reference",
      sourcemap: false,
      rolldownOptions: {
        ...rolldownOptions,
        input: [...rolldownOptions.input, ".refurnish/bridge-entry.ts"],
        preserveEntrySignatures: "strict",
      },
    },
  };
};
