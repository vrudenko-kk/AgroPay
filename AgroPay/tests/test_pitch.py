"""Exercise generated files only. Never invoke the release runner from discovery."""

import json
import tempfile
import unittest
from contextlib import redirect_stdout
from io import StringIO
from pathlib import Path
from unittest.mock import patch

from agropay import defense
from agropay.verify import verify
from scripts.check_release import check_exports


class Pitch(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name)
        with redirect_stdout(StringIO()):
            self.assertEqual(verify("demo_data.csv", self.folder), 0)
        self.path = self.folder / "defense.html"
        self.html = self.path.read_text(encoding="utf-8")

    def test_self_contained_and_server_policy(self):
        check_exports(self.folder)
        data = json.loads(self.html.partition('id="data">')[2].partition("</script>")[0])
        self.assertNotIn("/static/", self.html)
        data["speech"][0] = "</script><p>test</p>"
        page = defense.render(data, standalone=False)
        self.assertNotIn("</script><p>", page)
        self.assertNotIn('id="presentation"', page)
        self.assertNotIn("data:font/", page)
        self.assertIn('src="/static/defense.js"', page)
        self.assertIn("url(/static/cyrillic.woff2)", page)

    def test_no_script_is_not_a_release(self):
        self.path.write_text(self.html.partition('<script id="presentation">')[0], encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "сценария"):
            check_exports(self.folder)

    def test_no_empty_section(self):
        with patch.object(Path, "read_text", return_value="\n\n".join(["текст"] * 8 + [" ", "ещё"])):
            with self.assertRaisesRegex(ValueError, "девять"):
                defense.speech()
