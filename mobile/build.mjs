// Buduje paczkę aplikacji do mobile/www: kopiuje web/ i dołącza natywne wtyczki (native.js) przez esbuild.
import { build } from "esbuild";
import { cpSync, rmSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const web = join(here, "..", "web");
const out = join(here, "www");

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
for (const f of ["style.css", "manifest.webmanifest", "icons"]) cpSync(join(web, f), join(out, f), { recursive: true });

// jeden plik JS (z wtyczkami); app.js ładuje native.js dynamicznie, więc esbuild dzieli go na osobny fragment
await build({
  entryPoints: [join(web, "js", "app.js")],
  bundle: true, splitting: true, format: "esm", outdir: join(out, "js"),
  nodePaths: [join(here, "node_modules")], target: "chrome110", minify: true, sourcemap: false,
  logLevel: "info",
});

// w aplikacji nie rejestrujemy service workera (pliki są lokalne); reszta index.html bez zmian
let html = readFileSync(join(web, "index.html"), "utf8");
writeFileSync(join(out, "index.html"), html);
console.log("OK: mobile/www gotowe");
