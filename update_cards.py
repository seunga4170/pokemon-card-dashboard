"""Append new official card records and image-search vectors without changing old ones."""
import argparse
import io
import json
import re
import time
from pathlib import Path
from urllib.parse import urljoin, urlsplit, unquote
from urllib.request import Request, urlopen
from urllib.error import HTTPError
from urllib.robotparser import RobotFileParser

ROOT = Path(__file__).resolve().parent
BASE = 'https://pokemoncard.co.kr'
LIST = BASE + '/cards?search_params=all'
IMAGE_ROOT = '/public-assets/home/data/cards.image_www/data/wmimages/'
AGENT = 'PokemonCardDashboard/1.0'
MAX_PAGES = 40
MIN_SCAN_PAGES = 16
MAX_NEW = 50


def read_catalog(root=ROOT):
    text = (root / 'cards.js').read_text(encoding='utf-8')
    return json.loads(text.split('=', 1)[1].strip().rstrip(';'))


def image_path(url):
    parsed = urlsplit(urljoin(BASE, url))
    if parsed.scheme != 'https' or parsed.hostname not in ('pokemoncard.co.kr', 'www.pokemoncard.co.kr'):
        raise ValueError('Unexpected image host')
    path = unquote(parsed.path)
    if not path.startswith(IMAGE_ROOT):
        raise ValueError('Unexpected image directory')
    match = re.fullmatch(r'([A-Za-z0-9_-]+/[A-Za-z0-9_-]+/[A-Za-z0-9_-]+)\.(?:webp|png|jpeg|jpg)', path[len(IMAGE_ROOT):], re.IGNORECASE)
    if not match:
        raise ValueError(f'Unexpected image path: {path}')
    return match[1]


def as_card(path, title, printed, rarity, extension='webp'):
    stem = path.rsplit('/', 1)[-1]
    match = re.fullmatch(r'([A-Za-z0-9-]+)_(\d+)(.*)', stem)
    energy = re.fullmatch(r'([A-Za-z0-9-]+)_([A-Z]{3,5})(.*)', stem)
    if not title.strip():
        raise ValueError(f'Incomplete card metadata: {path}')
    if match:
        code, number, variant = match.groups()
        # The official number is also independently displayed in the detail view.
        if not re.match(r'^\s*' + re.escape(number) + r'(?=\s|/|$)', printed):
            raise ValueError(f'Card number mismatch: {path} / {printed}')
    elif energy and '에너지' in title:
        # Some basic energy cards have a type code (e.g. WAT), not a printed number.
        # Use the verified official image identifier; never invent a printed number.
        code, number, variant = energy.groups()
    else:
        raise ValueError(f'Incomplete card metadata: {path}')
    name = re.sub(r'\s+(VMAX|VSTAR|V|GX|EX|ex)$', r'\1', title.strip())
    rarity = rarity.strip() or '일반'
    if variant.lower().startswith('_m'):
        rarity = '미러'
    if len(name) > 100 or len(rarity) > 24:
        raise ValueError(f'Unexpected metadata: {path}')
    card = {'name': name, 'rarity': rarity, 'number': f'{code} {number}', 'path': path}
    if extension not in ('webp', 'png', 'jpeg', 'jpg'):
        raise ValueError(f'Unexpected image extension: {extension}')
    if extension != 'webp':
        card['imageExt'] = extension
    return card


def validate_index(catalog, paths, vectors, center):
    known = {card['path'] for card in catalog}
    if len(known) != len(catalog) or len(set(paths)) != len(paths):
        raise ValueError('Duplicate card or recognition path')
    if not set(paths) <= known or len(vectors) != len(paths) * 576 or len(center) != 384 * 4:
        raise ValueError('Existing recognition index is inconsistent')


def fetch(url, max_bytes=5_000_000):
    req = Request(url, headers={'User-Agent': AGENT})
    with urlopen(req, timeout=30) as response:
        if urlsplit(response.url).hostname not in ('pokemoncard.co.kr', 'www.pokemoncard.co.kr'):
            raise ValueError('Unexpected redirect')
        data = response.read(max_bytes + 1)
        if len(data) > max_bytes:
            raise ValueError('Response exceeds size limit')
        return data, response.headers.get_content_type()


def robots_policy():
    parser = RobotFileParser(BASE + '/robots.txt')
    try:
        data, _ = fetch(parser.url, 500_000)
        parser.parse(data.decode('utf-8-sig').splitlines())
    except HTTPError as error:
        if error.code != 404:
            raise
        parser.parse([])
    return parser


def allowed(policy, url):
    if not policy.can_fetch(AGENT, url):
        raise PermissionError(f'robots.txt disallows: {url}')


def discover(page, known, delay=2):
    """Inspect latest pages only; do not mistake an obsolete result list for current data."""
    page.goto(LIST, wait_until='domcontentloaded', timeout=60_000)
    page.locator('#search_text_submit').click(timeout=20_000)
    rows = page.locator('#card_wrap .card a')
    rows.first.wait_for(timeout=30_000)
    seen, fresh, overlap, anchor, full_known = {}, {}, 0, False, 0
    for page_number in range(1, MAX_PAGES + 1):
        entries = rows.evaluate_all("""nodes => nodes.map(a => ({url:a.href, image:a.querySelector('img')?.src}))""")
        batch = []
        for entry in entries:
            if not entry['image']:
                raise ValueError('List card lacks image')
            path = image_path(entry['image'])
            detail = urlsplit(entry['url'])
            if detail.hostname not in ('pokemoncard.co.kr', 'www.pokemoncard.co.kr') or not re.fullmatch(r'/cards/detail/[A-Za-z0-9_-]+', detail.path):
                raise ValueError('Unexpected card detail link')
            if path in seen:
                continue
            seen[path] = entry['url']
            batch.append(path)
            if path in known:
                overlap += 1
                # The existing catalog includes MEGA-era releases; a stale S-era
                # source alone cannot prove that there are no new cards.
                anchor |= path.startswith('MEGA/')
            else:
                fresh[path] = entry['url']
        if not batch:
            raise ValueError('Pagination did not advance')
        full_known = full_known + 1 if all(p in known for p in batch) else 0
        print(f'Page {page_number}: {len(seen)} listed, {overlap} known, {len(fresh)} unknown, recent overlap={anchor}', flush=True)
        if anchor and overlap >= 20 and full_known >= 2 and page_number >= MIN_SCAN_PAGES:
            break
        more = page.locator('#load_more_search_text')
        if not more.is_visible():
            break
        previous = len(entries)
        page.wait_for_timeout(delay * 1000)
        more.click(timeout=15_000)
        page.wait_for_function("n => document.querySelectorAll('#card_wrap .card a').length > n", arg=previous, timeout=30_000)
    if not anchor or overlap < 20:
        raise ValueError('Latest catalog overlap not verified')
    print(f'{len(fresh)} unknown in inspected listing; processing at most {MAX_NEW}', flush=True)
    return dict(list(fresh.items())[:MAX_NEW])


def collect(known, policy):
    from playwright.sync_api import sync_playwright
    allowed(policy, LIST)
    delay = max(2, policy.crawl_delay(AGENT) or 0)
    with sync_playwright() as browser_tools:
        browser = browser_tools.chromium.launch()
        context = browser.new_context(user_agent=AGENT)
        # The list and detail pages only need text and image URLs, not image files.
        def route_request(route):
            request = route.request
            official = urlsplit(request.url).hostname in ('pokemoncard.co.kr', 'www.pokemoncard.co.kr')
            if request.resource_type in ('image', 'media', 'font') or (official and not policy.can_fetch(AGENT, request.url)):
                route.abort()
            else:
                route.continue_()

        context.route('**/*', route_request)
        page = context.new_page()
        candidates = discover(page, known, delay)
        result = []
        for path, url in candidates.items():
            allowed(policy, url)
            page.wait_for_timeout(delay * 1000)
            response = page.goto(url, wait_until='domcontentloaded', timeout=45_000)
            if response is None or not response.ok:
                raise ValueError(f'Card detail unavailable: {url}')
            image = page.locator('img.feature_image').get_attribute('src', timeout=15_000)
            if image_path(image) != path:
                raise ValueError(f'Detail image mismatch: {path}')
            title = page.locator('.card-hp.title').inner_text(timeout=15_000)
            number_field = page.locator('.p_num')
            printed = number_field.inner_text(timeout=15_000) if number_field.count() else ''
            rarity_field = page.locator('.p_num #no_wrap_by_admin')
            rarity = rarity_field.inner_text() if rarity_field.count() else ''
            extension = urlsplit(image).path.rsplit('.', 1)[-1].lower()
            result.append(as_card(path, title, printed, rarity, extension))
        browser.close()
        return result


def encode_new(cards, center, policy):
    import numpy as np
    from PIL import Image
    from build_index import encode
    mean = np.frombuffer(center, dtype='<f4')
    output = bytearray()
    delay = max(2, policy.crawl_delay(AGENT) or 0)
    for card in cards:
        url = BASE + IMAGE_ROOT + card['path'] + '.' + card.get('imageExt', 'webp') + '?w=400'
        allowed(policy, url)
        time.sleep(delay)
        data, mime = fetch(url)
        if not mime.startswith('image/'):
            raise ValueError(f'Image missing: {card["path"]}')
        with Image.open(io.BytesIO(data)) as image:
            rgb = np.array(image.convert('RGB').resize((128, 128), Image.Resampling.BILINEAR), dtype=np.float32) / 127.5 - 1
        visual = encode(rgb) - mean
        colors = rgb.reshape(8, 16, 8, 16, 3).mean(axis=(1, 3)).flatten()
        colors -= colors.mean()
        for vector in (visual, colors):
            vector /= max(1e-6, np.linalg.norm(vector))
            output.extend(np.clip(np.round(vector * 480), -127, 127).astype('int8').tobytes())
    return bytes(output)


def main():
    cli = argparse.ArgumentParser()
    cli.add_argument('--check-only', action='store_true', help='Inspect metadata, do not write or encode')
    args = cli.parse_args()
    catalog = read_catalog()
    recognition = ROOT / 'recognition'
    paths = json.loads((recognition / 'paths.json').read_text(encoding='utf-8'))
    vectors = (recognition / 'cards.bin').read_bytes()
    center = (recognition / 'mean.bin').read_bytes()
    validate_index(catalog, paths, vectors, center)
    policy = robots_policy()
    new = collect({card['path'] for card in catalog}, policy)
    print(f'New cards: {len(new)}', flush=True)
    if not new or args.check_only:
        return
    additions = encode_new(new, center, policy)
    new_paths = paths + [card['path'] for card in new]
    new_vectors = vectors + additions
    new_catalog = catalog + new
    validate_index(new_catalog, new_paths, new_vectors, center)
    # All network/encoding checks have succeeded before touching published files.
    (ROOT / 'cards.js').write_text('window.cardsData = [\n' + ',\n'.join(json.dumps(c, ensure_ascii=False, separators=(',', ':')) for c in new_catalog) + '\n];\n', encoding='utf-8')
    (recognition / 'paths.json').write_text(json.dumps(new_paths, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    (recognition / 'cards.bin').write_bytes(new_vectors)
    print(f'Catalog: {len(new_catalog)}, image index: {len(new_paths)}', flush=True)


if __name__ == '__main__':
    main()
