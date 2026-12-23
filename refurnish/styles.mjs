// Collects the utility classes the OpenBot code uses and refurnish's stylesheets do not have.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const stylesIn = (directory) =>
  readdirSync(directory)
    .filter((file) => file.endsWith(".css"))
    .map((file) => readFileSync(join(directory, file), "utf8"));

function walkRules(postcss, css, visit) {
  postcss.parse(css).walkRules((rule) => {
    const context = [];
    for (let parent = rule.parent; parent.type !== "root"; parent = parent.parent) {
      if (parent.type === "rule") return;
      context.unshift(`@${parent.name} ${parent.params}`);
    }
    visit(rule, context);
  });
}

export function missingStyles({ postcss, reference, refurnish, code }) {
  const known = new Set();
  for (const css of stylesIn(refurnish)) {
    walkRules(postcss, css, (rule) => rule.selectors.forEach((selector) => known.add(selector)));
  }
  const words = new Set(code.split(/[\s"'`{}]+/));
  let missing = "";
  for (const css of stylesIn(reference)) {
    walkRules(postcss, css, (rule, context) => {
      if (!context.some((at) => at.startsWith("@layer utilities"))) return;
      const name = rule.selector.match(/^\.((?:\\.|[\w-])+)/)?.[1].replace(/\\(.)/g, "$1");
      if (!words.has(name) || rule.selectors.every((selector) => known.has(selector))) return;
      const open = context.map((at) => `${at}{`).join("");
      missing += `${open}${rule}${"}".repeat(context.length)}\n`;
    });
  }
  return missing;
}
