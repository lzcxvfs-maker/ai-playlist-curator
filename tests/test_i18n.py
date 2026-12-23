"""Run with python -m unittest discover -s tests."""
from types import SimpleNamespace
import unittest

from backend import agent_en, i18n


class LocaleTest(unittest.TestCase):
    def test_explicit_events_language_overrides_browser_header(self):
        request = SimpleNamespace(url=SimpleNamespace(path='/api/events'),
                                  headers={'accept-language': 'zh-CN,en;q=0.8'},
                                  query_params={'lang': 'en'})
        self.assertTrue(i18n.prefers_english(request))
        request.query_params.clear()
        self.assertFalse(i18n.prefers_english(request))
        request.headers['accept-language'] = 'en-US,zh;q=0.8'
        self.assertTrue(i18n.prefers_english(request))
        request.headers.clear()
        self.assertFalse(i18n.prefers_english(request))

    def test_localize_ui_but_keep_data_and_action_arguments(self):
        original = {
            'message': '全曲逐段分析中：正在聆听 晚风',
            'title': '暂无版权或已下架', 'name': '原声',
            'payload': {'messages': [{'content': '原声'}]},
            'actions': [{'arguments': {'name': '原声'}}],
            'error': '暂无版权或已下架',
        }
        display = i18n.display_data(original)
        self.assertEqual(display['message'], 'Analyzing “晚风”')
        self.assertEqual(display['error'], 'Unavailable due to copyright or removal')
        self.assertEqual(original['error'], '暂无版权或已下架')
        for field in ('name', 'title', 'payload', 'actions'):
            self.assertEqual(display[field], original[field])

    def test_navigation_and_help_do_not_write_to_cloud(self):
        self.assertEqual(agent_en.shortcut('Open Filters', {}),
                         {'type': 'navigate', 'arguments': {'page': 'taste'}})
        for text in ['How do I export a playlist?', 'Show my NetEase playlists']:
            actions, reply = agent_en.local_plan(text, {'netease_connected': False})
            self.assertFalse(actions)
            self.assertTrue(reply)
