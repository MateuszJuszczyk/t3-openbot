// Edits refurnish's minified chunks where the bots plug in. Each edit finds its place by the
// surrounding code, not by minified names, and must match exactly once.
const NAME = "([\\w$]+)";
const SLOT = "__openbot";
const SLOT_IMPORT = `import{${SLOT}}from"./openbot-slot.js";`;

export class PatchError extends Error {}

function find(chunks, label, pattern) {
  const regex = new RegExp(pattern.replaceAll("NAME", NAME), "g");
  const hits = Object.keys(chunks).flatMap((file) =>
    [...chunks[file].source.matchAll(regex)].map((match) => ({ file, match })),
  );
  if (hits.length !== 1) {
    throw new PatchError(`${label}: expected one place in refurnish's code, found ${hits.length}`);
  }
  return hits[0];
}

export function patchChunks(chunks) {
  const edits = [];
  const edit = (label, pattern, replace) => {
    const { file, match } = find(chunks, label, pattern);
    edits.push({
      file,
      start: match.index,
      end: match.index + match[0].length,
      text: replace(...match),
    });
  };
  const names = (label, pattern) => find(chunks, label, pattern).match.slice(1);

  edit(
    "app root",
    ",NAME=\\(0,NAME\\.jsx\\)\\(NAME,\\{router:NAME\\}\\),t\\[0\\]=\\4(?=[,;])",
    (_, element, jsx, provider, router) => {
      const app = `(0,${jsx}.jsx)(${provider},{router:${router}})`;
      return `,${element}=${SLOT}.Root?(0,${jsx}.jsx)(${SLOT}.Root,{children:${app}}):${app},t[0]=${router}`;
    },
  );

  const [jsx] = names("sidebar header", "\\(0,NAME\\.jsx\\)\\([\\w$]+,\\{hasProjects:[\\w$]+\\.length>0,projectScope:");
  edit(
    "sidebar",
    "(onClearSearch:[\\w$]+\\}\\)\\]\\}\\),children:)NAME(?=\\}\\))",
    (_, before, threads) =>
      `${before}${SLOT}.Section?[(0,${jsx}.jsx)(${SLOT}.Section,{hidden:!1},"openbot"),(0,${jsx}.jsx)(${jsx}.Fragment,{children:${threads}},"threads")]:${threads}`,
  );

  const [createRoute] = names("route factory", "=NAME\\(`/_chat/workflows`\\)\\(");
  const [parent] = names(
    "parent route",
    "\\.update\\(\\{id:`/workflows`,path:`/workflows`,getParentRoute:\\(\\)=>NAME\\}\\)",
  );
  edit(
    "route list",
    ",NAME=\\{ChatIssuesRoute:",
    (_, list) =>
      `,${SLOT}Route=${createRoute}("/_chat/openbot")({validateSearch:e=>e,component:()=>{let e=${SLOT}Route.useSearch();return ${SLOT}.Page?(0,${jsx}.jsx)(${SLOT}.Page,{search:e}):null}}).update({id:"/openbot",path:"/openbot",getParentRoute:()=>${parent}}),${list}={ChatOpenbotRoute:${SLOT}Route,ChatIssuesRoute:`,
  );

  // The router starts at once, as before; only the first paint waits for the bots.
  const [loaded] = names("router start", "[,; ]NAME=NAME\\.load\\(\\);if\\(");
  const loadedName = loaded.replaceAll("$", "\\$");
  edit(
    "router start",
    `([,; ])(${loadedName}=[\\w$]+\\.load\\(\\);if\\()`,
    (_, before, start) =>
      `${before}${SLOT}Load=import("./openbot-load.js").then(e=>e.load(),e=>console.error("OpenBot failed to load",e)),${start}`,
  );
  edit(
    "first paint",
    `(=Promise\\.all\\(\\[[^\\]]*,${loadedName}\\.then\\([\\w$]+\\))\\]\\)`,
    (_, before) => `${before},${SLOT}Load])`,
  );

  edit(
    "@ list",
    "let NAME=NAME,(NAME=NAME===`path`&&)",
    (_, items, computed, rest) => {
      const { file } = find(chunks, "@ list", "let NAME=NAME,(NAME=NAME===`path`&&)");
      const inputs = chunks[file].source.match(
        /\{composerTrigger:([\w$]+),environmentId:([\w$]+),linkedEnvironments:/,
      );
      if (!inputs) throw new PatchError("@ list: could not find its inputs");
      return `let ${items}=${SLOT}.useItems?${SLOT}.useItems(${computed},${inputs[1]},${inputs[2]}):${computed},${rest}`;
    },
  );
  edit(
    "@ list icon",
    "\\(NAME=NAME\\.item\\.type===`model`\\?\\(0,NAME\\.jsx\\)\\(",
    (match, icon, props, runtime) =>
      match.replace(
        `(${icon}=`,
        () =>
          `(${icon}=${SLOT}.Icon&&${props}.item.type==="model"&&${props}.item.instanceId===${SLOT}.INSTANCE?(0,${runtime}.jsx)(${SLOT}.Icon,{slug:${props}.item.model,size:16}):`,
      ),
  );
  edit(
    "@ list icon cache",
    "[\\w$]+\\[\\d+\\]!==NAME\\.item\\.acpRegistryAgentId\\|\\|",
    (match, props) => `${match}${props}.item.instanceId===${SLOT}.INSTANCE||`,
  );
  edit(
    "mention names",
    "(NAME=new Set\\([\\w$]+\\?\\.providers\\.flatMap\\([\\w$]+=>[\\w$]+\\.models\\.map\\([\\w$]+=>NAME\\([\\w$]+\\.instanceId,[\\w$]+\\.slug\\)\\)\\)\\)),(NAME=[\\w$]+\\(NAME\\.self\\(\\)\\))",
    (_, before, set, key, after, __, get) =>
      `${before};if(${SLOT}.mentionsAtom)for(const{slug:e}of ${get}(${SLOT}.mentionsAtom).bots)${set}.add(${key}(${SLOT}.INSTANCE,e));let ${after}`,
  );
  edit(
    "mention chip",
    "(let NAME=[\\w$]+\\([\\w$]+\\);)(if\\(!\\2\\)return NAME\\.source;)(?=let [\\w$]+;[^;]{0,60}\\.driverKind)",
    (_, before, __, after, props) => {
      const { file, match } = find(
        chunks,
        "mention chip",
        "if\\(!NAME\\)return NAME\\.source;let [\\w$]+;[^;]{0,60}\\.driverKind",
      );
      const runtime = chunks[file].source.slice(match.index).match(/\(0,([\w$]+)\.jsx\)/)[1];
      return `${before}if(${SLOT}.Chip&&${props}.instanceId===${SLOT}.INSTANCE)return(0,${runtime}.jsx)(${SLOT}.Chip,{slug:${props}.model,source:${props}.source});${after}`;
    },
  );

  const patched = {};
  for (const { file, start, end, text } of edits.sort((left, right) => right.start - left.start)) {
    const source = patched[file] ?? chunks[file].source;
    patched[file] = source.slice(0, start) + text + source.slice(end);
  }
  for (const file in patched) patched[file] = SLOT_IMPORT + patched[file];
  return patched;
}

export const SLOT_FILES = {
  "openbot-slot.js": `export const ${SLOT}={};\n`,
  // Styles go after refurnish's own, and a missing file never holds the app back.
  "openbot-load.js": `${SLOT_IMPORT}
const style = (name) => new Promise((done) => {
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = new URL(name, import.meta.url).href;
  link.onload = link.onerror = done;
  setTimeout(done, 3000);
  document.head.append(link);
});
export async function load() {
  try {
    const [addon] = await Promise.all([import("./openbot-addon.js"), style("./openbot-host.css"), style("./openbot-extra.css")]);
    Object.assign(${SLOT}, addon);
  } catch (error) {
    console.error("OpenBot failed to load", error);
  }
}
`,
};

/** Adds exports for the names the bridge needs. */
export function addExports(source, names, exportName) {
  const line = `\nexport{${names.map((name) => `${name} as ${exportName(name)}`)}};\n`;
  const map = source.lastIndexOf("//# sourceMappingURL");
  return map < 0 ? source + line : source.slice(0, map) + line + source.slice(map);
}
