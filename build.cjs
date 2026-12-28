const fs = require("node:fs");
const manifest = require("./manifest.json");
const pkg = require("./package.json");
const versions = require("./versions.json");
if (manifest.id !== pkg.name || manifest.version !== pkg.version || versions[pkg.version] !== manifest.minAppVersion)
  throw new Error("Version or ID mismatch");
const files = ["settings", "wiki", "removal", "order", "panel", "plugin"];
const code = files.map(name=>fs.readFileSync("src/" + name + ".js","utf8").trimEnd()).join("\n\n");
fs.writeFileSync("main.js", code + "\n");
