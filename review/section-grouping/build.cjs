// Run at repo root with esbuild resolvable (e.g. via NODE_PATH).
const fs=require("node:fs");
const {execFileSync}=require("node:child_process");
const {buildSync}=require("esbuild");
const script=buildSync({entryPoints:["review/section-grouping/preview.tsx"],bundle:true,write:false,minify:true,jsx:"automatic",
  define:{"process.env":JSON.stringify({NODE_ENV:"production"}),"process.browser":"true"}}).outputFiles[0].text;
const css=execFileSync("node_modules/.bin/tailwindcss",["-i","app/globals.css","--minify"],{encoding:"utf8",maxBuffer:5000000});
fs.writeFileSync(process.argv[2],`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:"><title>Section costing preview</title><style>${css}</style><main class="mx-auto max-w-6xl p-8"></main><script>${script.replace(/<\/script/gi,"<\\/script")}</script></html>`);
