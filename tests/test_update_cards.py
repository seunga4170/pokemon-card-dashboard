import json
import unittest

from update_cards import ROOT, as_card, image_path, read_catalog, validate_index


class CardUpdateTests(unittest.TestCase):
    def test_official_image_url(self):
        self.assertEqual(image_path('/public-assets/home/data/cards.image_www/data/wmimages/S/S6/S6K_074.webp?w=400&v=1798006335'), 'S/S6/S6K_074')
        self.assertEqual(image_path('/public-assets/home/data/cards.image_www/data/wmimages/MEGA/MG/MG_001.jpeg'), 'MEGA/MG/MG_001')
        with self.assertRaises(ValueError):
            image_path('https://example.org/public-assets/home/data/cards.image_www/data/wmimages/S/S6/S6K_074.webp')
        with self.assertRaises(ValueError):
            image_path('/public-assets/home/data/cards.image_www/data/wmimages/S/../S6K_074.webp')

    def test_official_card_metadata(self):
        self.assertEqual(as_card('S/S6/S6K_074', '제라오라 V ', '074/070 SR', ' SR '), {
            'name': '제라오라V', 'rarity': 'SR', 'number': 'S6K 074', 'path': 'S/S6/S6K_074'
        })
        self.assertEqual(as_card('SV/SV8a/SV8a_002_m', '리피아', '002/187', '')['rarity'], '미러')
        self.assertEqual(as_card('MEGA/MG/MG_001', '카드', '001/010', '', 'jpeg')['imageExt'], 'jpeg')
        self.assertEqual(as_card('MEGA/MG/MG_WAT', '기본 물 에너지', '', '', 'jpeg')['number'], 'MG WAT')
        with self.assertRaises(ValueError):
            as_card('MEGA/MG/MG_WAT', '포켓몬', '', '', 'jpeg')
        with self.assertRaises(ValueError):
            as_card('S/S6/S6K_074', '제라오라 V', '075/070', 'SR')

    def test_existing_index(self):
        catalog = read_catalog()
        recognition = ROOT / 'recognition'
        paths = json.loads((recognition / 'paths.json').read_text(encoding='utf-8'))
        validate_index(catalog, paths, (recognition / 'cards.bin').read_bytes(), (recognition / 'mean.bin').read_bytes())
        self.assertGreaterEqual(len(catalog), 5744)
        self.assertGreaterEqual(len(paths), 5743)

    def test_index_rejects_inconsistent_or_duplicate_rows(self):
        rows = [{'path': 'x'}]
        validate_index(rows, ['x'], bytes(576), bytes(1536))
        for catalog, paths, vectors in [(rows, ['x'], b''), (rows, ['y'], bytes(576)), (rows * 2, ['x'], bytes(576)), (rows, ['x', 'x'], bytes(1152))]:
            with self.assertRaises(ValueError):
                validate_index(catalog, paths, vectors, bytes(1536))


if __name__ == '__main__':
    unittest.main()
