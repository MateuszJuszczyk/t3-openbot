// Lists what the OpenBot frontend borrows from T3 Code, so refurnish's own copies can stand in.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** Bundled with the add-on instead: small, or changed in refurnish. */
const OWN = new Set(["lucide-react", "@t3tools/client-runtime/relative-time"]);
export const FACTORIES = {
  react: "useState",
  "react/jsx-runtime": "jsx",
  "react/compiler-runtime": "c",
  "react-dom": "createPortal",
};
const MARKERS = { ComposerCommandMenu: "data-composer-picker-empty" };
/** Values refurnish no longer has, which its copies ignore. */
export const DUMMIES = new Set(["threadOpens"]);

export function readShared(web, addon) {
  const folder = join(web, "src/openbot");
  const files = readdirSync(folder)
    .filter((file) => /\.tsx?$/.test(file) && !/\.test\.|\.d\.ts$/.test(file))
    .map((file) => join(folder, file));
  files.push(join(web, "src/routes/_chat.openbot.tsx"), addon);

  const modules = {};
  const add = (module, name) => (modules[module] ??= new Set()).add(name);
  for (const file of files) {
    const source = readFileSync(file, "utf8");
    for (const [, clause, from] of source.matchAll(
      /^import\s+(?!type\s)([^;"]*?)\s+from\s+"([^"]+)"/gm,
    )) {
      const module = from.replace(/^\.\.\//, "~/");
      if (OWN.has(module) || /^\.\/|^~\/(openbot|routes)\//.test(module)) continue;
      const namespace = clause.match(/^\* as (\w+)$/)?.[1];
      const named = clause.match(/\{([^}]*)\}/)?.[1] ?? "";
      const names = named
        .split(",")
        .map((name) => name.trim().split(" as ")[0])
        .filter((name) => name && !name.startsWith("type "));
      if (!namespace && !clause.startsWith("{")) add(module, "default");
      for (const name of names) {
        // `Atom` is a namespace: share the functions used from it.
        if (module !== "effect/reactivity") add(module, name);
      }
      const uses = namespace ?? (module === "effect/reactivity" ? names[0] : null);
      if (uses) {
        const code = source.replace(/^import[^;]*;/gm, "");
        for (const [, name] of code.matchAll(new RegExp(`\\b${uses}\\.([a-zA-Z]\\w*)`, "g"))) {
          if (!/^[A-Z]\w*</.test(name)) add(module, uses === namespace ? name : `${uses}.${name}`);
        }
      }
    }
  }
  let index = 0;
  return Object.entries(modules)
    .filter(([module]) => !(module in FACTORIES))
    .flatMap(([module, names]) =>
      [...names].map((name) => ({
        module,
        name,
        id: `shared${index++}_${name.replace(".", "_")}`,
        marker: MARKERS[name],
      })),
    );
}

/** An entry that exports each borrowed name, so the reference build shows its minified code. */
export function referenceEntry(shared) {
  const lines = ["// @ts-nocheck"];
  for (const { module, name, id } of shared) {
    if (name.includes(".")) {
      const [namespace, member] = name.split(".");
      lines.push(`import { ${namespace} as ${id}_ns } from "${module}";`);
      lines.push(`export const ${id} = ${id}_ns.${member};`);
    } else lines.push(`export { ${name} as ${id} } from "${module}";`);
  }
  return `${lines.join("\n")}\n`;
}

const REACT_EXPORTS = [
  ..."Children Component Fragment Suspense cloneElement createContext createElement forwardRef".split(" "),
  ..."isValidElement lazy memo startTransition use useCallback useContext useDeferredValue".split(" "),
  ..."useEffect useEffectEvent useId useImperativeHandle useInsertionEffect useLayoutEffect".split(" "),
  ..."useMemo useReducer useRef useState useSyncExternalStore useTransition".split(" "),
];
const FACTORY_EXPORTS = {
  react: REACT_EXPORTS,
  "react/jsx-runtime": ["Fragment", "jsx", "jsxs"],
  "react/compiler-runtime": ["c"],
  "react-dom": ["createPortal", "flushSync"],
};
const factoryId = (module) => `factory_${module.replace(/\W/g, "_")}`;

/** The add-on's stand-in for a borrowed module. */
export function standIn(module, shared, bridge) {
  if (module in FACTORIES) {
    const id = factoryId(module);
    const names = FACTORY_EXPORTS[module].map((name) => `export const ${name} = ${id}.${name};`);
    return `import { ${id} } from "${bridge}";\nexport default ${id};\n${names.join("\n")}`;
  }
  const entries = shared.filter((entry) => entry.module === module);
  if (module === "@tanstack/react-router") {
    const rest = entries.filter(({ name }) => name !== "createFileRoute");
    return `export { ${rest.map(({ id, name }) => `${id} as ${name}`)} } from "${bridge}";
export const createFileRoute = () => (options) => options;`;
  }
  const namespaces = entries.filter(({ name }) => name.includes("."));
  if (namespaces.length > 0) {
    const namespace = namespaces[0].name.split(".")[0];
    return `import { ${namespaces.map(({ id }) => id)} } from "${bridge}";
export const ${namespace} = { ${namespaces.map(({ id, name }) => `${name.split(".")[1]}: ${id}`)} };`;
  }
  return `export { ${entries.map(({ id, name }) => `${id} as ${name}`)} } from "${bridge}";`;
}

/** The module that hands refurnish's own copies to the add-on. */
export function bridgeSource({ shared, found, factories, exportName }) {
  const imports = {};
  const local = (id) => {
    const [file, name] = id.split(":");
    const alias = `x_${Object.keys(imports).indexOf(file)}_${exportName(name)}`;
    if (imports[file]) {
      imports[file][name] ??= alias;
      return imports[file][name];
    }
    imports[file] = {};
    return local(id);
  };
  const body = [];
  for (const [module, id] of Object.entries(factories)) {
    body.push(`export const ${factoryId(module)} = ${local(id)}();`);
  }
  for (const { id, name } of shared) {
    if (name === "createFileRoute") continue;
    body.push(
      DUMMIES.has(name) ? `export const ${id} = {};` : `export { ${local(found[id])} as ${id} };`,
    );
  }
  const head = Object.entries(imports).map(
    ([file, names]) =>
      `import { ${Object.entries(names).map(([name, alias]) => `${exportName(name)} as ${alias}`)} } from "./${file}";`,
  );
  return `${[...head, ...body].join("\n")}\n`;
}
