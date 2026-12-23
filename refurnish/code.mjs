// Reads built chunks: which top-level names they declare, import and export.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const MAX_CHUNK = 6e6;
const SKIPPED = new Set(["type", "start", "end", "shorthand", "range"]);

const isObject = (value) => value !== null && typeof value === "object";
const isProperty = (key, parent) => (key === "property" || key === "key") && !parent.computed;

function walk(node, visit, key = "", parent = null) {
  if (Array.isArray(node)) {
    for (const child of node) walk(child, visit, key, parent);
  } else if (isObject(node) && visit(node, key, parent) !== false) {
    for (const child in node) {
      if (!SKIPPED.has(child) && isObject(node[child])) walk(node[child], visit, child, node);
    }
  }
}

export function loadChunks(directory, parseSync) {
  const chunks = {};
  for (const file of readdirSync(directory)) {
    if (!file.endsWith(".js")) continue;
    const source = readFileSync(join(directory, file), "utf8");
    if (source.length > MAX_CHUNK) continue;
    const { program, errors } = parseSync(file, source);
    if (errors?.length) continue;
    const chunk = { source, declarations: {}, exports: {}, imports: {} };
    for (const statement of program.body) {
      if (statement.type === "ImportDeclaration") {
        for (const { local, imported } of statement.specifiers) {
          chunk.imports[local.name] = { file: statement.source.value.slice(2), name: imported?.name };
        }
      } else if (statement.type === "ExportNamedDeclaration") {
        for (const { exported, local } of statement.specifiers) {
          chunk.exports[exported.name ?? exported.value] = local.name;
        }
      } else if (statement.type === "FunctionDeclaration" || statement.type === "ClassDeclaration") {
        chunk.declarations[statement.id.name] = statement;
      } else if (statement.type === "VariableDeclaration") {
        for (const { id, init } of statement.declarations) {
          if (id.type === "Identifier" && init) chunk.declarations[id.name] = init;
        }
      }
    }
    chunks[file] = chunk;
  }
  return chunks;
}

/** Follows imports to the chunk that declares a name. */
export function resolveName(chunks, file, name) {
  for (let depth = 0; depth < 10; depth++) {
    const imported = chunks[file]?.imports[name];
    if (!imported) break;
    name = chunks[imported.file]?.exports[imported.name];
    file = imported.file;
  }
  const node = chunks[file]?.declarations[name];
  return node ? { file, name, node, id: `${file}:${name}` } : null;
}

export const sourceOf = (chunks, { file, node }) => chunks[file].source.slice(node.start, node.end);

/** The code's shape without the names a minifier picks. */
export function shapeOf(root) {
  const shape = [];
  walk(root, (node, key, parent) => {
    if (node.type === "Identifier") shape.push(isProperty(key, parent) ? `.${node.name}` : "_");
    else if (node.type === "TemplateLiteral" && node.expressions.length === 0) {
      shape.push(`"${node.quasis[0].value.cooked}`);
      return false;
    } else if (node.type === "TemplateElement") {
      shape.push(`"${node.value.cooked}`);
      return false;
    } else if (node.type === "Literal") {
      shape.push(`"${node.regex ? node.raw : String(node.value)}`);
      return false;
    } else shape.push(node.type + (node.operator ?? ""));
    return node.type !== "Identifier";
  });
  return shape;
}

export const hashOf = (shape) => createHash("md5").update(shape.join("\u0001")).digest("hex");

/** Every name the code uses, in order, so two copies of the same code can be lined up. */
export function namesIn(root) {
  const names = [];
  walk(root, (node, key, parent) => {
    if (node.type === "Identifier" && !isProperty(key, parent)) names.push(node.name);
  });
  return names;
}

/** Names the code declares itself; they say nothing about the chunk around it. */
export function localNames(root) {
  const names = new Set();
  const add = (pattern) => {
    if (!pattern) return;
    if (pattern.type === "Identifier") names.add(pattern.name);
    else if (pattern.type === "ObjectPattern") {
      for (const property of pattern.properties) add(property.value ?? property.argument);
    } else if (pattern.type === "ArrayPattern") pattern.elements.forEach(add);
    else if (pattern.type === "AssignmentPattern") add(pattern.left);
    else if (pattern.type === "RestElement") add(pattern.argument);
  };
  walk(root, (node) => {
    node.params?.forEach?.(add);
    if (node.type === "VariableDeclarator") add(node.id);
    else if (node.type === "CatchClause") add(node.param);
    else if (/^(Function|Class)/.test(node.type)) add(node.id);
  });
  return names;
}
