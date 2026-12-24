"""验证真实 Console 中两档纵栏的内存风险徽章不截断。"""

import asyncio
import json
import mimetypes
import shutil
from pathlib import Path
from urllib.parse import urlsplit

from playwright.async_api import async_playwright, expect

ASSETS = Path(__file__).resolve().parents[1] / 'src/console-assets'
RESPONSES = {
    '/console-api/summary': {'gateway': {'version': '1.5.52'}, 'workspaces': [],
                             'models': {'providers': []}, 'usage': {}, 'diagnostics': [], 'approvals': []},
    '/sessions': {'items': [], 'hasMore': False, 'summary': {'totalCount': 0}},
    '/console-api/server-health': {'status': 'ok', 'cpu': {'usagePercent': 12, 'coreCount': 8},
                                   'memory': {'usedPercent': 95, 'process': {'rssBytes': 512 * 1024**2}},
                                   'disks': [], 'risks': []},
}


async def route_fixture(route):
    url = urlsplit(route.request.url)
    if url.netloc != 'console-rail-health.test':
        return await route.abort()
    if url.path == '/console' or url.path.startswith('/console/'):
        name = 'index.html' if url.path == '/console' else url.path.removeprefix('/console/')
        asset = ASSETS / name
        if not asset.is_file():
            return await route.fulfill(status=404)
        return await route.fulfill(path=asset, content_type=mimetypes.guess_type(asset)[0])
    return await route.fulfill(json=RESPONSES.get(url.path, {}))


async def verify_viewport(browser, width, touch):
    context = await browser.new_context(viewport={'width': width, 'height': 800},
                                        has_touch=touch, reduced_motion='reduce')
    try:
        await context.add_init_script("""
            localStorage.setItem('rcodexConsoleToken:' + location.origin, 'test-only');
            localStorage.setItem('rcodexConsoleLocale:' + location.origin, 'en');
            sessionStorage.setItem('rcodexConsoleView', 'sessions');
        """)
        await context.route('**/*', route_fixture)
        await context.route_web_socket('**/*', lambda socket: socket.on_message(lambda _message: None))
        page = await context.new_page()
        await page.goto('http://console-rail-health.test/console')
        badge = page.locator('#topbarHealthAlerts .topbar-health-item.risk')
        label = badge.locator('.topbar-health-label')
        await expect(label).to_be_visible()
        await expect(badge).to_have_attribute('title', 'Risk · Memory 95% · 512 MB')
        await page.evaluate('document.fonts.ready')
        measurement = await label.evaluate("""label => ({
            railWidth: label.closest('.topbar').getBoundingClientRect().width,
            text: label.textContent,
            scrollWidth: label.scrollWidth,
            clientWidth: label.clientWidth,
        })""")
        await page.locator('#topbarStatusButton').click()
        status_label = page.locator('#topbarHealthStrip .risk .topbar-health-label')
        await expect(status_label).to_be_visible()
        await expect(status_label).to_have_text('Memory')
        await page.locator('#localeToggleButton').click()
        await expect(label).to_have_text('内存')
        return {'viewport': width, **measurement}
    finally:
        await context.close()


async def main():
    async with async_playwright() as playwright:
        browser = await playwright.chromium.launch(executable_path=shutil.which('google-chrome'))
        checks = [await verify_viewport(browser, 1440, False),
                  await verify_viewport(browser, 390, True)]
        await browser.close()
    print(json.dumps(checks, ensure_ascii=False))
    for check, expected_width in zip(checks, (52, 48)):
        assert check['railWidth'] == expected_width, check
        assert 0 < check['clientWidth'] and check['scrollWidth'] <= check['clientWidth'], check
        assert check['text'] == 'RAM', check


if __name__ == '__main__':
    asyncio.run(main())
