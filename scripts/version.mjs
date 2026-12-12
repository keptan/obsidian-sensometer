import { readFileSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";

const read = path => JSON.parse(readFileSync(path, "utf8"));
const { version } = read("package.json");
const manifest = read("manifest.json");
const versions = read("versions.json");
assert.match(version, /^\d+\.\d+\.\d+$/, "Use a stable numeric version");
assert.equal(read("package-lock.json").version, version);

if (process.argv[2] === "--check") {
  assert.equal(manifest.version, version, "Manifest and package versions differ");
  assert.equal(versions[version], manifest.minAppVersion, "Check versions.json");
  if (process.argv[3]) assert.equal(process.argv[3], version, "Tag must match manifest version");
} else {
  assert.equal(process.env.npm_lifecycle_event, "version");
  manifest.version = version;
  versions[version] = manifest.minAppVersion;
  for (const [path, data] of Object.entries({ "manifest.json": manifest, "versions.json": versions })) {
    writeFileSync(path, JSON.stringify(data, null, 2) + "\n");
  }
}
