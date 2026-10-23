import importlib.util
import contextlib
import hashlib
import io
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from PIL import Image

spec = importlib.util.spec_from_file_location('promo_renderer', Path(__file__).with_name('render-promo-video.py'))
renderer = importlib.util.module_from_spec(spec)
spec.loader.exec_module(renderer)


class PromoVideoTests(unittest.TestCase):
    def test_opaque_and_transparent_webp_preserve_exact_rgba(self):
        with tempfile.TemporaryDirectory() as directory:
            for alpha in [0, 128, 255]:
                original = Image.new('RGBA', (8, 8), (21, 52, 73, alpha))
                output = Path(directory) / f'image-{alpha}.webp'
                renderer.save_webp(original, output, None)
                with Image.open(output) as restored:
                    self.assertEqual(original.tobytes(), restored.convert('RGBA').tobytes())

    def test_timeline_rejects_overlaps_and_invalid_duration(self):
        with tempfile.TemporaryDirectory() as directory:
            timeline = Path(directory) / 'timeline.json'
            valid = {'crop': [0, 0, 100, 200], 'clips': [{'start': 0, 'duration': 3}, {'start': 8.5, 'duration': 9}]}
            timeline.write_text(json.dumps(valid))
            self.assertEqual(renderer.load_timeline(timeline, 100, 200, 30)[1], valid['clips'])
            for clips in [[{'start': 0, 'duration': 3}], [{'start': 0, 'duration': 6}, {'start': 5, 'duration': 6}], [{'start': 29, 'duration': 12}]]:
                timeline.write_text(json.dumps({**valid, 'clips': clips}))
                with self.assertRaises(renderer.RenderError):
                    renderer.load_timeline(timeline, 100, 200, 30)

    def test_composite_uses_explicit_rgb_and_rec709_conversion(self):
        assets = {name: (Path(f'{name}.webp'), 0, 0) for name in ['caption0', 'caption1', 'caption2', 'footer', 'endcard']}
        command = renderer.build_command('raw.mov', 'output.mp4', [0, 0, 100, 200], [{'start': 0, 'duration': 12}], assets)
        json.dumps(command)
        graph = command[command.index('-filter_complex') + 1]
        self.assertIn('[0:v]fps=30:round=near,split=', graph)
        self.assertIn('format=rgb:eof_action', graph)
        self.assertIn('primaries=bt709:trc=iec61966-2-1', graph)
        self.assertIn('colorspace=all=bt709:ispace=bt709', graph)
        self.assertEqual(command[command.index('-frames:v') + 1], '450')

    def test_full_iphone_layout_preserves_the_complete_native_frame(self):
        layout = renderer.LAYOUTS['iphone-full']
        assets = {name: (Path(f'{name}.webp'), 0, 0) for name in ['caption0', 'caption1', 'caption2', 'footer', 'endcard']}
        command = renderer.build_command('raw.mov', 'output.mp4', [0, 0, 1206, 2622], [{'start': 0, 'duration': 12}], assets, layout)
        graph = command[command.index('-filter_complex') + 1]
        self.assertEqual(layout['size'], (1206, 2622))
        self.assertIn('crop=1206:2622:0:0', graph)
        self.assertIn('scale=1206:2222:force_original_aspect_ratio=decrease', graph)
        self.assertIn('pad=1206:2222:(ow-iw)/2:(oh-ih)/2', graph)
        self.assertIn('s=1206x2622', graph)
        self.assertIn('overlay=0:300', graph)

    def test_default_layout_keeps_the_previous_video_command(self):
        assets = {name: (Path(f'{name}.webp'), 0, 1800 if name == 'footer' else 0) for name in ['caption0', 'caption1', 'caption2', 'footer', 'endcard']}
        command = renderer.build_command('raw.mov', 'output.mp4', [0, 650, 1206, 1920], [{'start': 0, 'duration': 3}, {'start': 8.5, 'duration': 9}], assets)
        graph = command[command.index('-filter_complex') + 1]
        self.assertEqual(hashlib.sha256(graph.encode()).hexdigest(), '2d2f2c5ca79f601e022f7f93f8ecc032cc38d46e36e9c70fb18198dbe2f24dda')

    def test_full_iphone_cli_rejects_partial_crop_before_rendering(self):
        with tempfile.TemporaryDirectory() as directory:
            folder = Path(directory)
            raw, icon, timeline, output = (folder / name for name in ['raw.mov', 'icon.png', 'timeline.json', 'output.mp4'])
            raw.touch()
            icon.touch()
            timeline.write_text(json.dumps({'crop': [0, 650, 1206, 1920], 'clips': [{'start': 0, 'duration': 12}]}))
            errors = io.StringIO()
            with patch.object(renderer, 'find_font', return_value='font'), patch.object(renderer, 'tool_version', return_value='test'), patch.object(renderer, 'probe_raw', return_value=(1206, 2622, 30)), contextlib.redirect_stderr(errors):
                status = renderer.main(['--raw', str(raw), '--icon', str(icon), '--timeline', str(timeline), '--output', str(output), '--layout', 'iphone-full'])
            self.assertEqual(status, 1)
            self.assertIn('complete 1206x2622', errors.getvalue())
            self.assertFalse(output.exists())
            self.assertFalse(output.with_suffix('.assets').exists())


if __name__ == '__main__':
    unittest.main()
