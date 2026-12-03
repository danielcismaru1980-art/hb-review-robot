// Robotul de review-uri pentru Concursul ospătarilor – Hanu' Berarilor Casa Soare.
// Rulează la fiecare 15 minute pe GitHub Actions: deschide pagina Google Maps, sortează „Cele mai noi”,
// citește în jos până ajunge la semnul lăsat data trecută și salvează recenziile noi.
import { chromium } from "playwright-core";
import fs from "node:fs";

const CFG = JSON.parse(fs.readFileSync("config.json", "utf8"));
const DATA = "data", REV = `${DATA}/reviews.json`, STATE = `${DATA}/state.json`;
const TZ = "Europe/Bucharest";
const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return d; } };
const reviews = readJson(REV, []);
const state = readJson(STATE, {});
const known = new Set(reviews.map(r => r.id));
// prima rulare completă citește tot de la data de start; după aceea, doar până la semn
const mark = state.backfilled ? (state.mark || null) : null;
const now = new Date();

// data de azi în București
const ymd = d => new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
const today = ymd(now);
const addDays = (s, n) => { const d = new Date(s + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const daysBetween = (a, b) => Math.round((new Date(a + "T12:00:00Z") - new Date(b + "T12:00:00Z")) / 864e5);

// „acum 5 ore”, „acum o zi”, „acum 2 săptămâni”, „5 hours ago” → dată
const norm = s => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
function relToDate(raw) {
  let t = norm(raw).replace(/^(editat[a]?|edited|modificat[a]?)\s+/, "").replace(/\s+/g, " ");
  const N = x => ({ o: 1, un: 1, una: 1, a: 1, an: 1, one: 1 }[x] || +x);
  let m, n, u;
  if ((m = t.match(/acum\s+(\d+|o|un|una)\s+(?:de\s+)?(secunde|secunda|minut|minute|ora|ore|zi|zile|saptamana|saptamani|luna|luni|an|ani)/))) { n = N(m[1]); u = m[2]; }
  else if ((m = t.match(/(\d+|a|an|one)\s+(?:of\s+)?(seconds?|minutes?|hours?|days?|weeks?|months?|years?)\s+ago/))) { n = N(m[1]); u = m[2]; }
  else if (/ieri|yesterday/.test(t)) { n = 1; u = "zi"; }
  else if (/acum cateva|chiar acum|just now|acum un minut|acum o ora|azi|today/.test(t)) { n = 0; u = "ora"; }
  else return null;
  if (/^(sec|minut|ora|ore|hour)/.test(u)) { const d = new Date(now.getTime() - n * (/^(ora|ore|hour)/.test(u) ? 36e5 : /^sec/.test(u) ? 1e3 : 6e4)); return { date: ymd(d), approx: false, age: 0 }; }
  if (/^(zi|zile|day)/.test(u)) return { date: addDays(today, -n), approx: false, age: n };
  if (/^(sapt|week)/.test(u)) return { date: addDays(today, -7 * n), approx: true, age: 7 * n };
  if (/^(lun|month)/.test(u)) return { date: addDays(today, -30 * n), approx: true, age: 30 * n };
  return { date: addDays(today, -365 * n), approx: true, age: 365 * n };
}

// cât de departe în urmă citim: până la semn (cu rezervă) sau, la prima rulare, până la data de start
const stopAge = mark ? Math.max(3, daysBetween(today, mark.date) + 3) : Math.max(3, daysBetween(today, CFG.startDate) + 7);
const maxReviews = CFG.maxPerRun || 1500;

async function shot(page, name) { try { await page.screenshot({ path: `${DATA}/${name}.png` }); } catch {} }

async function run() {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || undefined, args: ["--disable-blink-features=AutomationControlled", "--lang=ro-RO"] });
  const ctx = await browser.newContext({
    locale: "ro-RO", timezoneId: TZ, viewport: { width: 1280, height: 1000 },
    userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  });
  await ctx.addInitScript(() => Object.defineProperty(navigator, "webdriver", { get: () => undefined }));
  const page = await ctx.newPage();
  try {
    const url = CFG.mapsUrl + (CFG.mapsUrl.includes("?") ? "&" : "?") + "hl=ro";
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });
    // pagina de cookie-uri: alegem „Respinge tot”
    if (/consent\./.test(page.url())) {
      const btn = page.getByRole("button", { name: /Respinge tot|Reject all/i }).first();
      await btn.click({ timeout: 15000 });
      await page.waitForURL(/google\.[a-z.]+\/maps/, { timeout: 30000 });
    }
    await page.waitForTimeout(4000);
    const body = norm(await page.locator("body").innerText().catch(() => ""));
    if (/vizualizare limitata|limited view/.test(body)) throw new Error("Google arată „vizualizare limitată” (fără recenzii) pentru robot");

    // tabul Recenzii
    if (!(await page.locator("div[data-review-id]").count())) {
      const tab = page.getByRole("tab", { name: /Recenzii|Reviews/i }).first();
      if (await tab.count()) await tab.click();
      await page.waitForTimeout(3000);
    }
    // sortare: Cele mai noi
    const sortBtn = page.locator('button[aria-haspopup][aria-label*="Cele mai"], button[aria-haspopup][aria-label*="evaluare"], button[aria-haspopup][aria-label*="Most"], button[aria-haspopup][aria-label*="Newest"], button[aria-label*="Sortează"], button[aria-label*="Sort"]').first();
    await sortBtn.click({ timeout: 20000 });
    await page.waitForTimeout(1200);
    await page.getByRole("menuitemradio", { name: /Cele mai recente|Cele mai noi|Newest/i }).first().click({ timeout: 15000 });
    await page.waitForTimeout(3500);
    await page.locator("div[data-review-id]").first().waitFor({ timeout: 30000 });

    const found = new Map();
    let reachedMark = false, idle = 0, lastCount = 0;
    for (let round = 0; round < 400; round++) {
      // deschide textele lungi („Mai mult”)
      await page.evaluate(() => document.querySelectorAll('button[aria-expanded="false"]').forEach(b => { if (/^(vezi )?mai multe?$|^(see )?more$/i.test((b.innerText || b.getAttribute("aria-label") || "").trim())) { if (!b.closest(".CDe7pd")) b.click(); } }));
      const batch = await page.evaluate(() => {
        const out = [];
        const blocks = [...document.querySelectorAll("div[data-review-id]")].filter(el => !el.parentElement.closest("div[data-review-id]"));
        for (const el of blocks) {
          const id = el.getAttribute("data-review-id");
          const author = el.getAttribute("aria-label") || (el.querySelector(".d4r55") || {}).innerText || "";
          let stars = null;
          for (const s of el.querySelectorAll('[role="img"][aria-label]')) { const m = s.getAttribute("aria-label").match(/(\d)[.,]?\d*\s*(din 5\s*)?(stele|stea|star)/i) || s.getAttribute("aria-label").match(/^(\d)\s*\/\s*5/); if (m) { stars = +m[1]; break; } }
          if (stars == null) { const t = (el.querySelector(".fzvQIb") || {}).innerText || ""; const m = t.match(/^(\d)\s*\/\s*5/) || el.innerText.match(/\n(\d)\/5\n/); if (m) stars = +m[1]; }
          const rel = ((el.querySelector(".rsqaWe") || el.querySelector(".xRkPPb")) || {}).innerText || "";
          const textEl = el.querySelector(".MyEned .wiI7pd") || [...el.querySelectorAll(".wiI7pd")].find(w => !w.closest(".CDe7pd"));
          const text = textEl ? textEl.innerText : "";
          out.push({ id, author: author.trim(), stars, rel: rel.trim(), text: (text || "").trim() });
        }
        return out;
      });
      let oldest = 0;
      for (const r of batch) {
        if (!r.id || found.has(r.id)) continue;
        const d = relToDate(r.rel);
        if (mark && r.id === mark.id) reachedMark = true;
        if (d) oldest = Math.max(oldest, d.age);
        found.set(r.id, { ...r, ...(d || { date: today, approx: true }) });
      }
      if (reachedMark || found.size >= maxReviews || oldest > stopAge) break;
      if (found.size === lastCount) { if (++idle >= 10) break; } else idle = 0;
      lastCount = found.size;
      // în „secțiunea limitată” Google pune un buton „Vezi mai multe recenzii”
      const more = page.getByRole("button", { name: /Vezi mai multe recenzii|More reviews/i }).first();
      if (await more.count().catch(() => 0) && await more.isVisible().catch(() => false)) { await more.click().catch(() => {}); await page.waitForTimeout(3000); }
      // derulează lista de recenzii
      await page.evaluate(() => {
        const all = document.querySelectorAll("div[data-review-id]");
        const last = all[all.length - 1];
        if (last) last.scrollIntoView({ block: "end" });
        let p = all[0] && all[0].parentElement;
        while (p && !/(auto|scroll)/.test(getComputedStyle(p).overflowY)) p = p.parentElement;
        (p || document.scrollingElement).scrollBy(0, 4000);
      });
      // și cu rotița mouse-ului peste listă, ca un om
      const box = await page.locator("div[data-review-id]").last().boundingBox().catch(() => null);
      if (box) { await page.mouse.move(box.x + box.width / 2, Math.max(50, Math.min(box.y + 20, 950))); await page.mouse.wheel(0, 3000); }
      await page.waitForTimeout(1800 + Math.random() * 800);
    }

    const all = [...found.values()];
    if (!all.length) throw new Error("nu am găsit nicio recenzie pe pagină");
    if (all.every(r => r.stars == null)) throw new Error("nu pot citi stelele (Google și-a schimbat pagina)");
    const fresh = all.filter(r => !known.has(r.id) && r.date >= CFG.startDate)
      .map(r => ({ id: r.id, author: r.author, stars: r.stars, date: r.date, approx: !!r.approx, rel: r.rel, text: r.text, fetchedAt: now.toISOString() }));
    const keepFrom = addDays(today, -(CFG.keepDays || 120));
    const merged = [...fresh, ...reviews].filter(r => r.date >= keepFrom).sort((a, b) => b.date.localeCompare(a.date));
    // fără recenzii noi și fără eroare anterioară nu scriem nimic (nu încărcăm istoricul la fiecare verificare)
    if (!fresh.length && state.backfilled && !state.error) { console.log(`OK: ${all.length} citite, 0 noi`); return; }
    fs.writeFileSync(REV, JSON.stringify(merged, null, 1));
    const newest = all[0];
    const runs = [{ at: now.toISOString(), new: fresh.length, seen: all.length, reachedMark }, ...(state.runs || [])].slice(0, 40);
    fs.writeFileSync(STATE, JSON.stringify({
      lastRun: now.toISOString(), lastNew: fresh.length, lastSeen: all.length, reachedMark, error: null,
      backfilled: true,
      mark: newest ? { id: newest.id, date: newest.date, author: newest.author } : mark, runs,
    }, null, 1));
    try { fs.unlinkSync(`${DATA}/eroare.png`); } catch {}
    console.log(`OK: ${all.length} citite, ${fresh.length} noi, semn ${reachedMark ? "atins" : "neatins"}`);
  } catch (err) {
    await shot(page, "eroare");
    fs.writeFileSync(STATE, JSON.stringify({ ...state, lastRun: now.toISOString(), lastNew: 0, error: String(err.message || err) }, null, 1));
    console.error("EROARE:", err);
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
}
fs.mkdirSync(DATA, { recursive: true });
await run();
