from playwright.sync_api import sync_playwright
import re

with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    page = browser.new_page(locale='en-US', viewport={'width':390,'height':844})
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
    page.goto('http://127.0.0.1:19879/?demo&notour', wait_until='networkidle')
    assert page.locator('html').get_attribute('lang') == 'en'
    assert page.locator('#lang-toggle').count() == 1
    page.locator('.app-version summary').click()
    text = page.locator('body').inner_text()
    assert not re.search(r'[\u3400-\u9fff]', text.replace('中 / EN','')), text
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    page.locator('#help').click()
    tour_text = page.locator('.tour').inner_text()
    assert not re.search(r'[\u3400-\u9fff]', tour_text), tour_text
    for _ in range(10):
        page.locator('.tour-next').click()
        page.wait_for_timeout(500)
        tour_text = page.locator('.tour').inner_text()
        assert not re.search(r'[\u3400-\u9fff]', tour_text), tour_text
    page.locator('.tour-skip').click()
    page.locator('[data-tab=sent]').click()
    labels = page.locator('#panel').inner_text()
    assert '發送' not in labels and '還沒發送' not in labels, labels
    page.locator('[data-open]').first.click()
    detail = ' '.join(page.locator('.fact small').all_inner_texts()) + page.locator('.note').inner_text() + page.locator('#del').inner_text()
    assert not re.search(r'[\u3400-\u9fff]', detail), detail
    page.locator('#edit').click()
    assert 'Edit card' in page.locator('.subbar').inner_text()
    page.locator('[data-k=title]').fill('Unsaved draft')
    page.locator('#lang-toggle').click()
    assert page.locator('[data-k=title]').input_value() == 'Unsaved draft'
    page.locator('#lang-toggle').click()
    assert page.locator('[data-k=title]').input_value() == 'Unsaved draft'
    page.locator('#back').click()
    page.locator('#back').click()
    page.locator('[data-tab=new]').click()
    page.locator('#mydata-link').click()
    page.wait_for_selector('#md-del')
    personal = page.locator('.result-msg').inner_text()
    assert '系統儲存' not in personal, personal
    page.locator('#md-back').click()
    page.goto('http://127.0.0.1:19879/?demo&notour', wait_until='networkidle')
    page.locator('[data-i=place]').fill('Example location')
    preview = page.locator('#pv').inner_text()
    assert '地點' not in preview, preview
    page.locator('#send').click()
    assert not re.search(r'[\u3400-\u9fff]', page.locator('#toast').inner_text()), page.locator('#toast').inner_text()
    page.locator('[data-k=title]').fill('Test event')
    page.locator('[data-style=ticket]').click()
    invite = page.locator('#invite-box').inner_text()
    assert not re.search(r'[\u3400-\u9fff]', invite), invite
    assert page.evaluate("buildFlex({title:'Test', url:'https://example.com', button:'Open website', install:true}).contents.footer.contents.every(x => x.action.label.length <= 20)")
    assert page.evaluate("translateError('圖片太大，請換一張')") == 'The image is too large. Choose another.'
    page.locator('#lang-toggle').click()
    assert page.locator('html').get_attribute('lang') == 'zh-Hant'
    page.locator('#lang-toggle').click()
    switched = page.locator('body').inner_text().replace('中 / EN', '')
    assert not re.search(r'[\u3400-\u9fff]', switched), switched
    page.locator('#lang-toggle').click()
    page.reload(wait_until='networkidle')
    assert page.locator('html').get_attribute('lang') == 'zh-Hant'
    page.goto('http://127.0.0.1:19879/?install=1', wait_until='networkidle')
    page.locator('#lang-toggle').click()
    install_text = page.locator('body').inner_text().replace('中 / EN','')
    assert not re.search(r'[\u3400-\u9fff]', install_text), install_text
    page.goto('http://127.0.0.1:19879/?add=https%3A%2F%2Fexample.com', wait_until='networkidle')
    assert page.locator('#lang-toggle').count() == 1
    add_text = page.locator('body').inner_text().replace('中 / EN','')
    assert not re.search(r'[\u3400-\u9fff]', add_text), add_text
    page.goto('http://127.0.0.1:19879/?demo&share=L1&notour', wait_until='networkidle')
    share = page.locator('.result-msg').inner_text() + page.locator('#go').inner_text()
    assert not re.search(r'[\u3400-\u9fff]', share), share
    assert not errors, errors
    chinese = browser.new_page(locale='zh-TW', viewport={'width':390,'height':844})
    chinese.goto('http://127.0.0.1:19879/?demo&notour', wait_until='networkidle')
    chinese.locator('#lang-toggle').click()
    switched = chinese.locator('body').inner_text().replace('中 / EN', '')
    assert not re.search(r'[\u3400-\u9fff]', switched), switched
    browser.close()
print('i18n browser checks passed')
