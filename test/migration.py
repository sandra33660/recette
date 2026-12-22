"""Same browser/origin/path, actual legacy -> v2 -> recovery -> v2; synthetic data only."""
import argparse
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import struct
import threading
import zlib
from playwright.sync_api import sync_playwright, expect

PREFIX = "/recette/"
UNRELATED_CACHE = "autre-application-release-fixture"
TITLE = "Migration — recette locale personnalisée"
V2_CACHE = "mes-recettes-static-v5"
RECOVERY_CACHE = "mes-recettes-static-recovery-v1"


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        server = args[2]
        super().__init__(*args, directory=str(server.root), **kwargs)

    def do_GET(self):
        if not self.path.startswith(PREFIX):
            self.send_error(404)
            return
        self.path = self.path[len(PREFIX) - 1:]
        super().do_GET()

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, *_):
        pass


def png_fixture():
    def chunk(name, body):
        return struct.pack(">I", len(body)) + name + body + struct.pack(">I", zlib.crc32(name + body))
    ihdr = struct.pack(">IIBBBBB", 2, 2, 8, 2, 0, 0, 0)
    pixels = b"\x00\xff\x00\x00\x00\xff\x00" * 2
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(pixels)) + chunk(b"IEND", b"")


def snapshot(page):
    return page.evaluate("""() => new Promise((resolve, reject) => {
        const req = indexedDB.open("mes-recettes");
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const db = req.result;
          const stores = [...db.objectStoreNames], tx = db.transaction(stores, "readonly");
          const values = {};
          stores.forEach(name => {
            const get = tx.objectStore(name).getAll();
            get.onsuccess = () => values[name] = get.result;
          });
          tx.oncomplete = () => { const result = { version: db.version, ...values }; db.close(); resolve(result); };
          tx.onerror = () => { db.close(); reject(tx.error); };
        };
      })""")


def recipe_and_checked(s):
    recipe = next(x for x in s["recipes"] if x["title"] == TITLE)
    item = next(x for x in s["shopping"] if x["recipeId"] == recipe["id"] and x["done"])
    assert recipe["photo"].startswith("data:image/jpeg;base64,")
    return recipe, item


def check_persistence(page, original_recipe, original_item, expected_version):
    state = snapshot(page)
    recipe, item = recipe_and_checked(state)
    assert state["version"] == expected_version, state["version"]
    assert recipe == original_recipe, f"Custom recipe changed unexpectedly: {recipe['id']}"
    assert item == original_item, f"Checked shopping item changed unexpectedly: {item['id']}"
    assert page.evaluate("(name) => caches.has(name)", UNRELATED_CACHE)
    return state


def switch_release(context, page, server, target, base, expected_cache, selector, old_cache=None):
    """Normal worker update and closure/reopen; no skipWaiting/clear/storage reset."""
    server.root = target
    page.evaluate("async () => { const r = await navigator.serviceWorker.ready; await r.update(); }")
    page.wait_for_function("""async () => {
        const r = await navigator.serviceWorker.getRegistration();
        return r && r.waiting && r.waiting.state === 'installed';
      }""", timeout=25000)
    assert page.evaluate("(name) => caches.has(name)", expected_cache)
    page.close()
    page = context.new_page()
    page.goto(base, wait_until="domcontentloaded")
    page.wait_for_function("""async () => {
      const r = await navigator.serviceWorker.getRegistration();
      return r && r.active && r.active.state === 'activated' && !r.waiting;
    }""", timeout=25000)
    if old_cache:
        page.wait_for_function("(name) => caches.has(name).then(x => !x)", arg=old_cache, timeout=25000)
    # A navigation racing worker activation can still show the old cache shell once.
    if not page.locator(selector).count():
        page.reload(wait_until="domcontentloaded")
    page.locator(selector).wait_for(timeout=25000)
    page.locator(".card").first.wait_for(timeout=25000)
    assert page.url.startswith(base)
    assert page.evaluate("(name) => caches.has(name)", expected_cache)
    assert page.evaluate("(name) => caches.has(name)", UNRELATED_CACHE)
    return page


def assert_offline(context, page, selector):
    context.set_offline(True)
    try:
        page.reload(wait_until="domcontentloaded")
        page.locator(selector).wait_for(timeout=20000)
        page.locator(".card").first.wait_for(timeout=20000)
        page.get_by_text(TITLE, exact=True).first.wait_for(timeout=20000)
    finally:
        context.set_offline(False)


def main(args):
    with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
        server.root = args.legacy_dir.resolve()
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        base = f"http://127.0.0.1:{server.server_port}{PREFIX}"
        try:
            with sync_playwright() as pw:
                browser = pw.chromium.launch()
                context = browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
                page = context.new_page()
                page.goto(base)
                page.locator(".card").first.wait_for()
                page.wait_for_function("Boolean(navigator.serviceWorker.controller)")
                page.locator(".card").first.wait_for()
                page.get_by_role("link", name="Nouvelle recette").click()
                page.locator("[name=title]").fill(TITLE)
                page.locator("[name=servings]").fill("2")
                page.locator("[name=ingredients]").fill("103 g carottes\n2 œufs")
                page.locator("[name=steps]").fill("Cuire 20 min.")
                page.locator("#photo").set_input_files({"name": "fixture.png", "mimeType": "image/png", "buffer": png_fixture()})
                page.locator("#photo-prev img").wait_for()
                page.get_by_role("button", name="Enregistrer", exact=True).click()
                page.locator("#to-cart").click()
                page.locator("a[data-tab=courses]").click()
                checked = page.locator(".shopping li").filter(has_text="carottes").first
                checked.click()
                expect(checked).to_have_class("done")
                page.locator("a[data-tab=recettes]").click()
                page.get_by_text(TITLE, exact=True).first.wait_for()
                # V1 historically cleared all cache names at activation. Only AFTER v1
                # is active, create a cache belonging to a different application.
                page.evaluate("""async name => {
                  const c = await caches.open(name);
                  await c.put(new URL("other-fixture", location.origin + "/"), new Response("untouched"));
                }""", UNRELATED_CACHE)
                before = snapshot(page)
                assert before["version"] == 1
                original_recipe, original_item = recipe_and_checked(before)
                assert original_recipe["ingredients"][0]["qty"] == 103
                print("V1: custom recipe/photo and checked item committed (IndexedDB v1)", flush=True)

                page = switch_release(context, page, server, args.current_dir.resolve(), base, V2_CACHE, 'a[data-tab=menu]')
                migrated = check_persistence(page, original_recipe, original_item, 2)
                assert "meta" in migrated
                assert_offline(context, page, 'a[data-tab=menu]')
                check_persistence(page, original_recipe, original_item, 2)
                print("V2: same-origin migration preserved v1 records, independent cache and offline shell", flush=True)

                page.locator("a[data-tab=menu]").click()
                row = page.locator(".meal-row").first
                row.locator(".meal-recipe").select_option(label=TITLE)
                expect(row.locator(".meal-servings")).to_have_value("2")
                page.locator("a[data-tab=frigo]").click()
                page.locator("#pantry").fill("carotte\nœufs")
                page.locator("#save-pantry").click()
                page.get_by_text("Frigo enregistré.", exact=True).wait_for()
                page.locator("a[data-tab=recettes]").click()
                page.get_by_text(TITLE, exact=True).first.click()
                page.locator("#cook").click()
                page.get_by_role("button", name="Suivant").click()
                page.locator("#timer").click()
                page.get_by_role("button", name="Mettre en pause").click()
                page.locator("a[data-tab=recettes]").click()
                v2 = check_persistence(page, original_recipe, original_item, 2)
                meta = {r["id"]: r["value"] for r in v2["meta"]}
                assert len(meta["plan"]) >= 1 and meta["pantry"] and meta["cooking"]["timers"]
                print("V2: added real planner, pantry and cooking metadata", flush=True)

                page = switch_release(context, page, server, args.recovery_dir.resolve(), base, RECOVERY_CACHE,
                                      "#recovery-notice", old_cache=V2_CACHE)
                assert page.locator("a[data-tab=menu]").count() == 0
                recovered = check_persistence(page, original_recipe, original_item, 2)
                assert {r["id"]: r["value"] for r in recovered["meta"]} == meta
                assert_offline(context, page, "#recovery-notice")
                page.get_by_text(TITLE, exact=True).first.click()
                expect(page.locator(".hero img")).to_have_attribute("src", original_recipe["photo"])
                page.locator("a[data-tab=courses]").click()
                expect(page.locator(".shopping li").filter(has_text="carottes").first).to_have_class("done")
                page.locator("a[data-tab=reglages]").click()
                with page.expect_download() as downloaded:
                    page.locator("#export").click()
                with open(downloaded.value.path(), encoding="utf-8") as file:
                    exported = json.load(file)
                assert exported["version"] == 2
                assert exported["plan"] == meta["plan"] and exported["pantry"] == meta["pantry"] and exported["cooking"] == meta["cooking"]
                assert any(x == original_recipe for x in exported["recipes"])
                assert any(x == original_item for x in exported["shopping"])
                page.locator("a[data-tab=recettes]").click()
                print("Recovery: v1 UI on database v2, data/meta preserved, exports full backup, works offline", flush=True)

                page = switch_release(context, page, server, args.current_dir.resolve(), base,
                                      V2_CACHE, 'a[data-tab=menu]', old_cache=RECOVERY_CACHE)
                returned = check_persistence(page, original_recipe, original_item, 2)
                assert {r["id"]: r["value"] for r in returned["meta"]} == meta
                assert_offline(context, page, 'a[data-tab=menu]')
                assert page.evaluate("""async name => (await (await caches.open(name)).match(new URL("other-fixture", location.origin + "/"))).text()""", UNRELATED_CACHE) == "untouched"
                print("Back to V2: original and new data intact, recovery cache removed, other application cache untouched", flush=True)
                browser.close()
        finally:
            server.shutdown()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--legacy-dir", type=Path, required=True)
    parser.add_argument("--current-dir", type=Path, required=True)
    parser.add_argument("--recovery-dir", type=Path, required=True)
    main(parser.parse_args())
