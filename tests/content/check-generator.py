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
    chapters = generator.load_chapters()
    walkthroughs = generator.load_kernel_walkthroughs(chapters)
    assert {'nested-calls-and-context', 'kernel-list-selection'} <= set(walkthroughs)
    if any(chapter['chapter'] == 12 for chapter in chapters):
        assert 'tick-isr-wake-task' in walkthroughs

    # New and historical walkthroughs are local required lesson inputs;
    # neither an escaping source path nor a missing required file/notice
    # may silently produce a page missing its instructional excerpt.
    def rejects(reason, action):
        try:
            action()
        except ValueError as error:
            assert reason in str(error), error
        else:
            raise AssertionError(f'Accepted malformed local walkthrough: {reason}')
    for path in generator.CONTENT.glob('*/kernel-walkthrough.json'):
        stored = path.read_text(encoding='utf-8')
        data = json.loads(stored)
        first = next(iter(data['lessons']))
        mutated = copy.deepcopy(data)
        mutated['lessons'][first][0]['path'] = '../tasks.c'
        path.write_text(json.dumps(mutated), encoding='utf-8')
        rejects('unexpected source file', lambda: generator.load_kernel_walkthrough(path))
        mutated = copy.deepcopy(data)
        mutated['lessons'][first][0]['notice'] = 'not the upstream notice'
        path.write_text(json.dumps(mutated), encoding='utf-8')
        rejects('incomplete MIT copyright and licence notice', lambda: generator.load_kernel_walkthrough(path))
        path.unlink()
        rejects('required local walkthrough missing', lambda: generator.load_kernel_walkthroughs(chapters))
        path.write_text(stored, encoding='utf-8')
    generator.load_kernel_walkthroughs(chapters)
print('PASS required learner prose rejects web references; optional provenance and C comments accepted')
print('PASS required local kernel walkthroughs reject escaping paths, incomplete notices and missing files')
