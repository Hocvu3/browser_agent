// Static server for the fixture sites on two ports (the second one makes the
// iframe cross-origin). `npm run fixtures` → http://localhost:5173
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "sites");
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css" };

export function startFixtures(port = 5173) {
  const handler = (req, res) => {
    const u = new URL(req.url, "http://x");
    const file = path.join(DIR, path.normalize(u.pathname === "/" ? "/index.html" : u.pathname).replace(/^(\.\.[/\\])+/, ""));
    if (!file.startsWith(DIR) || !fs.existsSync(file)) {
      res.writeHead(404).end("not found");
      return;
    }
    res.writeHead(200, { "Content-Type": TYPES[path.extname(file)] || "application/octet-stream" });
    fs.createReadStream(file).pipe(res);
  };
  const a = http.createServer(handler).listen(port);
  const b = http.createServer(handler).listen(port + 1);
  return { close: () => { a.close(); b.close(); } };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  startFixtures();
  console.log("Fixtures on http://localhost:5173 (and :5174 for cross-origin frames)");
}
