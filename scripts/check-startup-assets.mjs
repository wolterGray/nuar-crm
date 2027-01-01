import {readFileSync} from "node:fs";
import {gzipSync} from "node:zlib";
import {join} from "node:path";

// Guard against a slow first render caused by unrelated feature bundles.
// Include static dependencies of the entry and the two daily work routes.
const dist=process.argv[2] || "dist";
const manifest=JSON.parse(readFileSync(join(dist,".vite/manifest.json"),"utf8"));
const entry=Object.keys(manifest).find(key=>manifest[key].isEntry && key.endsWith("index.html"));
if(!entry) throw new Error("Missing Vite HTML entry");
function graph(keys) {
  const seen=new Set(), files=new Set();
  function visit(key) {
    if(seen.has(key)) return;
    seen.add(key);
    const node=manifest[key];
    if(!node) throw new Error("Missing manifest node: "+key);
    if(node.file.endsWith(".js")) files.add(node.file);
    for(const css of node.css || []) files.add(css);
    for(const dep of node.imports || []) visit(dep);
  }
  for(const key of keys) visit(key);
  let js=0, css=0;
  for(const file of files) {
    const bytes=gzipSync(readFileSync(join(dist,file))).length;
    if(file.endsWith(".js")) js+=bytes;
    else if(file.endsWith(".css")) css+=bytes;
  }
  return {js,css,files: files.size,seen};
}
for(const [label,keys,limit] of [
  ["entry",[entry],420_000],
  ["calendar",[entry,"src/components/pages/CalendarPage.jsx"],475_000],
  ["today",[entry,"src/components/pages/TodayPage.jsx"],450_000],
]){
  const result=graph(keys);
  console.log(label,JSON.stringify({gzipJS:result.js,gzipCSS:result.css,files:result.files}));
  if(result.js>limit) throw new Error(label+" startup JavaScript exceeds gzip budget");
  if(result.css>190_000) throw new Error(label+" startup CSS exceeds gzip budget");
  if([...result.seen].some(key=>key.includes("NotionNotesWorkspace")||key.includes("StatisticsPage")))
    throw new Error(label+" eagerly depends on an unrelated feature");
}
