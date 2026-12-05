import unittest

from tela_runner import TelaError, expand_refs_selected


class WebReferences(unittest.TestCase):
    def test_full_number_and_selection_order(self):
        for kind, label, token in [('image', '图', 'Picture'),
                                   ('video', '视频', 'Video'),
                                   ('audio', '音频', 'Audio')]:
            assets = [dict(id=str(i), kind=kind, tag=f'@{label}{i}')
                      for i in range(1, 11)]
            self.assertEqual(
                expand_refs_selected(f'@{label}10和@{label}1，再看@{label}10', assets, ['10', '1']),
                f'<{token} 1>和<{token} 2>，再看<{token} 1>')
            self.assertEqual(expand_refs_selected(f'@{label}10', assets, ['10']),
                             f'<{token} 1>')
            for n in (1, 100):
                with self.assertRaises(TelaError):
                    expand_refs_selected(f'@{label}{n}', assets, ['10'])
