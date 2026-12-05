#!/usr/bin/env python3
"""The mandatory learner narrative must remain self-contained."""
import copy
import importlib.util
import json
from pathlib import Path
import shutil
from tempfile import TemporaryDirectory

root = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location('course_generator', root / 'tools/generate-course.py')
generator = importlib.util.module_from_spec(spec)
spec.loader.exec_module(generator)

with TemporaryDirectory() as temporary:
    generator.ROOT = Path(temporary)
    generator.CONTENT = generator.ROOT / 'content/chapters'
    shutil.copytree(root / 'content/chapters', generator.CONTENT)
    manifest = generator.CONTENT / '01/manifest.json'
    original = json.loads(manifest.read_text(encoding='utf-8'))
    generator.load_chapters()

    # Exercise required prose from the actual manifest loader. Mutations are
    # in a private copy, not in canonical source or any generated artifact.
    paths = [("title",), *((field,) for field in generator.TEXT_FIELDS),
             ("objectives", 0), ("definitions", 0, "term"),
             ("definitions", 0, "meaning"), ("assessment", "prompt"),
             ("assessment", "answer")]
    for path in paths:
        changed = copy.deepcopy(original)
        field = changed['lessons'][0]
        for component in path[:-1]:
            field = field[component]
        for url in ('https://example.invalid/reference', 'www.example.invalid', '//example.invalid/reference'):
            field[path[-1]] = 'Read the required instructions at ' + url
            manifest.write_text(json.dumps(changed), encoding='utf-8')
            try:
                generator.load_chapters()
            except ValueError as error:
                assert 'external references belong only in optional chapter provenance' in str(error), error
            else:
                raise AssertionError(f'Accepted required external reference: {path} {url}')
    # Provenance and source comments are permissible; they are not instructions.
    original['provenance'] += ' Optional upstream reference: https://example.invalid/reference'
    manifest.write_text(json.dumps(original), encoding='utf-8')
    source = manifest.parent / original['lessons'][0]['source']
    with source.open('a', encoding='utf-8') as handle:
        handle.write('\n/* Optional external provenance: https://example.invalid/reference */\n')
    generator.load_chapters()
print('PASS required learner prose rejects web references; optional provenance and C comments accepted')
