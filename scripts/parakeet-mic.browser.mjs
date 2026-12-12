// mic_test.mjs: open the voice builder in Chrome (fake mic plays a wav), press "Start talking", report what it heard.
const port = process.argv[2] || 9334;
const page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(t => t.type === "page");
const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0; const wait = new Map(); const logs = []; const net = [];
ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id && wait.has(d.id)) { wait.get(d.id)(d); wait.delete(d.id); }
  if (d.method === "Runtime.consoleAPICalled") logs.push(d.params.type + ": " + d.params.args.map(a => a.value ?? a.description).join(" "));
  if (d.method === "Runtime.exceptionThrown") logs.push("EXC " + (d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text));
  if (d.method === "Network.responseReceived" && d.params.response.url.includes("/api/")) net.push(`${d.params.response.status} ${d.params.response.url.replace(/^https?:\/\/[^/]+/, "")}`); };
await new Promise(r => ws.onopen = r);
const send = (method, params = {}) => new Promise(r => { const i = ++id; wait.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async expr => (await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true })).result?.result?.value;
const sleep = ms => new Promise(r => setTimeout(r, ms));
await send("Runtime.enable"); await send("Network.enable");
await send("Page.navigate", { url: "http://127.0.0.1:5180/" });
await sleep(4000);
const micSel = `[aria-pressed]`;
console.log("mic button:", await ev(`(() => { const b = [...document.querySelectorAll("button")].find(b => /talk/i.test(b.textContent)); window._mic = b; return b ? b.textContent.trim() : null; })()`));
await ev(`window._mic.click()`);
await sleep(1500);
// the first press asks the recording question: answer it (any "no"/"don't" button), then the mic starts
console.log("dialog buttons:", await ev(`[...document.querySelectorAll("dialog[open] button, [role=dialog] button")].map(b => b.textContent.trim()).join(" | ")`));
await ev(`(() => { const b = [...document.querySelectorAll("dialog[open] button, [role=dialog] button")].find(b => /no|don.t|not now|without/i.test(b.textContent)); if (b) b.click(); return !!b; })()`);
await sleep(14000);
console.log("mic state:", await ev(`window._mic.textContent.trim()`));
console.log("conversation text:\n" + await ev(`(document.querySelector("main")?.innerText || document.body.innerText).split("\\n").filter(l => /leaderboard|onboarding|duplicate|ingest|review/i.test(l)).slice(0, 8).join("\\n")`));
await ev(`window._mic.click()`);
console.log("api calls:", [...new Set(net)].join(", "));
if (logs.length) console.log("console:\n  " + logs.filter(l => !/^debug/.test(l)).slice(-10).join("\n  "));
ws.close();
