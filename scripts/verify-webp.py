import argparse
import hashlib
import json
from pathlib import Path

from PIL import Image

parser = argparse.ArgumentParser()
parser.add_argument('source', type=Path)
parser.add_argument('--scale', type=float, required=True)
parser.add_argument('--kind', required=True)
parser.add_argument('--remove-source', action='store_true')
arguments = parser.parse_args()
source = arguments.source.resolve()
output = source.with_suffix('.webp')
if source == output:
    parser.error('Source must not already be WebP.')
if output.exists() or output.with_suffix('.manifest.json').exists():
    parser.error('Refusing to overwrite existing capture evidence.')
with Image.open(source) as image:
    if image.mode not in ('RGB', 'RGBA') or getattr(image, 'n_frames', 1) != 1:
        raise ValueError('Retain unsupported source without altering bit depth or frames.')
    original = image.convert('RGBA')
    profile = image.info.get('icc_profile', b'')
    original.save(output, 'WEBP', lossless=True, exact=True, icc_profile=profile)
with Image.open(output) as image:
    assert image.size == original.size
    assert image.convert('RGBA').tobytes() == original.tobytes()
    assert image.info.get('icc_profile', b'') == profile
record = {
    'source': str(source), 'output': str(output), 'dimensions': original.size,
    'retinaScale': arguments.scale, 'kind': arguments.kind,
    'colorSpace': 'embedded ICC' if profile else 'sRGB (untagged capture)',
    'iccSHA256': hashlib.sha256(profile).hexdigest(),
    'sourceSHA256': hashlib.sha256(source.read_bytes()).hexdigest(),
    'outputSHA256': hashlib.sha256(output.read_bytes()).hexdigest(),
    'sourceBytes': source.stat().st_size, 'outputBytes': output.stat().st_size,
    'tool': f'Pillow {Image.__version__} WebP lossless=True exact=True',
    'identicalRGBA': True, 'sourceRetained': not arguments.remove_source,
}
output.with_suffix('.manifest.json').write_text(json.dumps(record, ensure_ascii=False, indent=2) + '\n')
if arguments.remove_source:
    source.unlink()
print(json.dumps(record, ensure_ascii=False))
