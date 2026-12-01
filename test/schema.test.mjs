import { readFileSync, readdirSync, existsSync } from "fs";
import { join } from "path";
import { fileURLToPath } from "url";
import Ajv2020 from "ajv/dist/2020.js";

const root = fileURLToPath(new URL("..", import.meta.url));
const schema = JSON.parse(readFileSync(join(root, "schema/assets.schema.json"), "utf-8"));
const validate = new Ajv2020({ allErrors: true, strict: false }).compile(schema);

const manifests = [
  "assets.json",
  ...readdirSync(join(root, "examples"))
    .map((d) => join("examples", d, "assets.json"))
    .filter((p) => existsSync(join(root, p))),
];

describe("assets.json schema", () => {
  test.each(manifests)("%s validates", (rel) => {
    const ok = validate(JSON.parse(readFileSync(join(root, rel), "utf-8")));
    expect(validate.errors ?? []).toEqual([]);
    expect(ok).toBe(true);
  });

  const base = () => ({
    name: "X",
    collections: [{ id: "c", sourceSize: { width: 10, height: 10 }, templates: [{ src: "a.html" }], export: [] }],
  });

  test.each([
    ["zero width size", (m) => m.collections[0].export.push({ name: "s", size: { width: 0, height: 5 } })],
    ["size without name", (m) => m.collections[0].export.push({ size: { width: 5, height: 5 } })],
    ["unknown output type", (m) => m.collections[0].export.push({ type: "andriod", path: "res" })],
    ["xcode without path", (m) => m.collections[0].export.push({ type: "xcode" })],
    ["template that is not html or svg", (m) => (m.collections[0].templates[0].src = "a.png")],
    ["missing name", (m) => delete m.name],
  ])("rejects %s", (_label, mutate) => {
    const m = base();
    expect(validate(m)).toBe(true);
    mutate(m);
    expect(validate(m)).toBe(false);
  });

  test("accepts an android output with every option", () => {
    const m = base();
    m.collections[0].export.push({ type: "android", path: "app/src/main/res", name: "ic_launcher", round: true, playStore: true });
    expect(validate(m)).toBe(true);
  });
});
