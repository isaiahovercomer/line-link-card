from pathlib import Path
from playwright.sync_api import sync_playwright

URL = 'http://127.0.0.1:19879/?demo&notour'
shots = Path('/workspace/ui-polish-2026-12/shots/linkcard')
shots.mkdir(parents=True, exist_ok=True)
with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    for locale, expected in [('zh-TW', 'zh-Hant'), ('en-US', 'en'), ('ja-JP', 'en')]:
        page = browser.new_page(locale=locale, viewport={'width': 390, 'height': 844})
        page.goto(URL, wait_until='networkidle')
        assert page.locator('html').get_attribute('lang') == expected, locale
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), locale
        toggle = page.locator('#lang-toggle')
        box = toggle.bounding_box()
        assert box['width'] >= 44 and box['height'] >= 44
        assert page.evaluate('''() => { const b = document.querySelector('#lang-toggle').getBoundingClientRect(); return document.elementFromPoint(b.x+b.width/2,b.y+b.height/2).closest('#lang-toggle') !== null; }''')
        page.screenshot(path=str(shots / f'lang-{locale}.png'), full_page=True)
        toggle.click()
        switched = 'en' if expected == 'zh-Hant' else 'zh-Hant'
        assert page.locator('html').get_attribute('lang') == switched
        page.reload(wait_until='networkidle')
        assert page.locator('html').get_attribute('lang') == switched
        page.close()
    page = browser.new_page(locale='ja-JP')
    page.add_init_script("Object.defineProperty(navigator, 'languages', {get: () => ['ja-JP', 'zh-Hans']})")
    page.goto(URL, wait_until='networkidle')
    assert page.locator('html').get_attribute('lang') == 'zh-Hant'
    browser.close()
print('language detection checks passed')
