import json, subprocess, time, urllib.request
from playwright.sync_api import sync_playwright, expect
from pathlib import Path
ROOT=str(Path(__file__).resolve().parents[1])
server=subprocess.Popen(['python3','-m','http.server','18675','--bind','127.0.0.1'],cwd=ROOT,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
try:
    base='http://127.0.0.1:18675/'
    for _ in range(50):
        try: urllib.request.urlopen(base,timeout=.1); break
        except Exception: time.sleep(.1)
    with sync_playwright() as p:
        browser=p.chromium.launch()
        context=browser.new_context(viewport={'width':390,'height':844},is_mobile=True,has_touch=True)
        page=context.new_page()
        errors=[]
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.on("console", lambda m: print("console:",m.text) if m.type=="error" else None)
        page.goto(base)
        page.locator('.card').first.wait_for()
        assert page.locator('.card').count() >= 44
        print("Initial recipes", page.locator('.card').count(), flush=True)
        # New recipe and exact quantities.
        page.get_by_role('link', name='Nouvelle recette').click()
        page.locator('[name=title]').fill('Test soupe locale')
        page.locator('[name=servings]').fill('2')
        page.locator('[name=ingredients]').fill('103 g carottes\n1/3 c. à soupe sel')
        page.locator('[name=steps]').fill('Cuire 1h50.')
        page.get_by_role('button',name='Enregistrer',exact=True).click()
        page.get_by_text('103 g carottes',exact=True).wait_for()
        url=page.url
        page.get_by_role('link',name='Modifier').click()
        expect(page.locator('[name=ingredients]')).to_have_value('103 g carottes\n0,3333333333333333 c. à soupe sel')
        page.get_by_role('button',name='Enregistrer',exact=True).click()
        page.get_by_role('button',name='Mode cuisine').click()
        page.get_by_role('button',name='Suivant').click()
        page.get_by_role('button',name='Lancer un minuteur de 1 h 50').click()
        page.get_by_role('button',name='Mettre en pause').click()
        page.reload(); page.get_by_text('Test soupe locale',exact=True).first.wait_for()
        page.get_by_role('button',name='Mode cuisine').click()
        page.get_by_role('button',name='Retirer minuteur').wait_for()
        page.get_by_role('button',name='Mettre en pause').click()
        print('Cooking and timer persisted across reload',flush=True)
        # Settings session key only. Dummy value never sent.
        page.get_by_role('link',name='Réglages').click()
        page.locator('#provider').select_option('openai')
        page.locator('#key').fill('dummy-local-test-no-real-key')
        page.locator('#key').blur()
        assert 'dummy-local-test-no-real-key' not in page.evaluate("localStorage.getItem('mes-recettes-reglages')")
        page.reload(); page.locator('#key').wait_for()
        expect(page.locator('#key')).to_have_value('')
        page.locator('#provider').select_option('manual')
        print('No API key persisted',flush=True)
        # malicious photo import
        malformed={'title':'Malicious fixture','ingredients':['1 pomme'],'steps':['Test'], 'photo':'" onerror="window.__injected=true'}
        page.locator('#import').set_input_files({'name':'test.json','mimeType':'application/json','buffer':json.dumps(malformed).encode()})
        page.get_by_text('Import impossible',exact=False).wait_for()
        assert not page.evaluate('Boolean(window.__injected)')
        page.get_by_role('button',name='OK',exact=True).click()
        print('Malicious input rejected',flush=True)
        # Plan and generated shopping
        page.locator('a[data-tab=menu]').click()
        row=page.locator('.meal-row').first
        date=row.get_attribute('data-date')
        rid=row.locator('.meal-recipe').select_option(label='Test soupe locale')[0]
        row=page.locator('.meal-row').first
        expect(row.locator('.meal-servings')).to_have_value('2')
        row.locator('.meal-servings').fill('4')
        row.locator('.meal-servings').blur()
        page.get_by_role('button',name='Courses de la semaine').click()
        page.get_by_text('206 g carottes',exact=False).wait_for()
        print('Plan generates scaled shopping',flush=True)
        page.locator('a[data-tab=menu]').click()
        page.get_by_role('button',name='Courses de la semaine').click()
        page.get_by_role('button',name='Confirmer').click()
        page.get_by_text('206 g carottes',exact=False).wait_for()
        assert page.get_by_text('206 g carottes',exact=False).count()==1
        # pantry
        page.locator('a[data-tab=frigo]').click()
        page.locator('#pantry').fill('carotte')
        page.get_by_role('button',name='Enregistrer et trouver des recettes').click()
        page.get_by_role('link',name='Test soupe locale').wait_for()
        print('Frigo yields recipe',flush=True)
        # Manual-mode AI: preview, then cancel, then accept; no external API.
        page.get_by_role('link',name="Créer avec l'IA").click()
        page.locator('#idea').fill('Soupe test IA')
        page.get_by_role('button',name='Inventer la recette').click()
        response=json.dumps({'title':'Test IA locale','ingredients':[{'qty':1,'name':'carotte'}],'steps':['Cuire.']})
        page.locator('#answer').fill(response)
        page.get_by_role('button',name='Valider',exact=True).click()
        page.get_by_text('Vérifier la recette').wait_for()
        page.get_by_role('button',name='Annuler',exact=True).click()
        page.get_by_role('button',name='Inventer la recette').click()
        page.locator('#answer').fill(response)
        page.get_by_role('button',name='Valider',exact=True).click()
        page.get_by_role('button',name='Enregistrer',exact=True).click()
        page.get_by_text('Test IA locale',exact=True).first.wait_for()
        print('IA preview and approval',flush=True)
        page.locator('a[data-tab=ia]').click()
        page.locator('#plan-save-ai').click()
        page.locator('#answer').fill(json.dumps({'plan':[{'date':date,'meal':'soir','recipeId':rid,'servings':3}]}))
        page.get_by_role('button',name='Valider',exact=True).click()
        page.get_by_text('Vérifier le menu proposé').wait_for()
        page.get_by_role('button',name='Enregistrer le menu').click()
        ai_slot=page.locator('.meal-row[data-date="'+date+'"][data-meal="soir"]')
        expect(ai_slot.locator('.meal-recipe')).to_have_value(rid)
        expect(ai_slot.locator('.meal-servings')).to_have_value('3')
        print('IA menu validated and saved',flush=True)
        # Complete backup from UI.
        page.get_by_role('link',name='Réglages').click()
        with page.expect_download() as dl_info:
            page.locator('#export').click()
        dl=dl_info.value
        with open(dl.path()) as f: backup=json.load(f)
        assert backup['version']==2 and backup['shopping'] and backup['plan'] and backup['pantry'] and backup['cooking']
        assert 'dummy-local-test' not in json.dumps(backup)
        page.locator('#import').set_input_files({'name':'test-backup.json','mimeType':'application/json','buffer':json.dumps(backup).encode()})
        page.get_by_role('button',name='Valider l’import').click()
        page.locator('.card').first.wait_for()
        expect(page.locator('.card')).to_have_count(len(backup['recipes']))
        print('Full backup reimport idempotent',flush=True)
        # SW cache offline and Android-style share POST; use actual page form.
        page.evaluate("navigator.serviceWorker.ready")
        page.wait_for_function("Boolean(navigator.serviceWorker.controller)")
        page.evaluate("window.__otherCache = caches.open('other-app-test')")
        page.evaluate("(() => {const f=document.createElement('form'); f.method='POST'; f.action='./share'; f.enctype='multipart/form-data'; const input=document.createElement('input'); input.name='text'; input.value='Recette partagée depuis Android'; f.append(input); document.body.append(f); f.submit();})()")
        page.locator('#txt').wait_for()
        expect(page.locator('#txt')).to_have_value('Recette partagée depuis Android')
        assert 'share=' not in page.url
        print('Share target local POST received',flush=True)
        context.set_offline(True)
        page.reload(); page.locator('#txt').wait_for()
        page.locator('a[data-tab=recettes]').click(); page.locator('.card').first.wait_for()
        expect(page.locator('.card')).to_have_count(len(backup['recipes']))
        assert 'other-app-test' in page.evaluate("caches.keys()")
        print('Offline navigation works; external cache still present',flush=True)
        assert not errors, errors
        browser.close()
finally:
    server.terminate()
