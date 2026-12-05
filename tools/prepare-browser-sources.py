#!/usr/bin/env python3
"""Generate browser input files / digests; do not hand-edit the output."""
from pathlib import Path
import hashlib
import json
import re
import sys

kernel, assets = map(Path, sys.argv[1:3])
revision, emulator, config_root = sys.argv[3:]
config_root = Path(config_root)
sys.dont_write_bytecode = True
from browser_profiles import ACTUAL, DEFAULT, MODEL, TIMER_PROFILES, TIMER_SCENARIOS, MEMORY, MEMORY_SCENARIOS, MEMORY_CAPABILITIES, allowed_profiles, config_text
from board_profiles import TOKENS as BOARD_TOKENS, board_profile, verify_rv32_profile
runtime = Path('runtime/rv32')
port = kernel / 'portable/GCC/RISC-V'
browser_port = 'kernel112/portable/GCC/RISC-V'
sources = {}
scenario_modes = {}
scenario_profiles = {}
canonical_modes = {}
canonical_firmware_rows = {}
canonical_board_profiles = {}
allowed_modes = {"freertos-browser", "concept-model"}

def insert_tree(directory, prefix):
    for p in sorted(directory.rglob('*.h')):
        sources['/' + prefix + '/' + p.relative_to(directory).as_posix()] = p.read_text()

insert_tree(kernel/'include', 'kernel112/include')
insert_tree(port,browser_port)
insert_tree(runtime/'headers','headers')
for p in sorted(runtime.glob('*')):
    if p.is_file():
        sources['/'+p.name]=p.read_text()
for p in sorted((runtime/'programs').glob('*.c')):
    sources['/'+p.name]=p.read_text()
    scenario_modes[p.stem] = 'freertos-browser'
    scenario_profiles[p.stem] = TIMER_SCENARIOS.get(p.stem, [DEFAULT])
for p in sorted((runtime/'model').glob('*')):
    if p.is_file():
        sources['/model/'+p.name] = p.read_text(encoding='utf-8')
# A private qualification scenario in the standalone model profile.
sources['/model_probe.c'] = sources['/model/probe.c']
scenario_modes['model_probe'] = 'concept-model'
scenario_profiles['model_probe'] = [MODEL]
# Internal independent memory probe only; not a selectable lesson/playground.
sources['/memory_probe.c'] = Path('tests/runtime-probes/ch15/static-queue.c').read_text(encoding='utf-8')
scenario_modes['memory_probe'] = DEFAULT
scenario_profiles['memory_probe'] = MEMORY_SCENARIOS['memory_probe']
# Include each canonical runnable lesson under its stable workbench
# scenario key. A shared source file can intentionally seed two independent
# lesson drafts; no learner starts from a hidden or separately copied program.
# The course generator validates the wider manifest schema. Enforce the
# subset that affects the executable bundle here too, so bad paths or
# duplicate scenario identities fail the build rather than silently overwrite.
chapters_dir = Path('content/chapters')
for chapter_manifest in sorted(chapters_dir.glob('*/manifest.json')):
    chapter_data = json.loads(chapter_manifest.read_text(encoding='utf-8'))
    chapter_number = chapter_data['chapter']
    if type(chapter_number) is not int or chapter_number < 1:
        raise ValueError(f'Invalid chapter in {chapter_manifest}')
    chapter_dir = chapter_manifest.parent.resolve()
    for lesson in chapter_data['lessons']:
        mode = lesson['mode']
        if mode not in allowed_modes:
            raise ValueError(f'Unsupported browser lesson mode in {chapter_manifest}: {mode}')
        lesson_id = lesson['id']
        scenario = lesson['scenario']
        if (not isinstance(lesson_id, str)
                or not re.fullmatch(r'[a-z0-9]+(?:-[a-z0-9]+)*', lesson_id)
                or scenario != f'ch{chapter_number}-{lesson_id}'):
            raise ValueError(f'Invalid browser scenario in {chapter_manifest}: {scenario}')
        relative_source = Path(lesson['source'])
        if relative_source.is_absolute() or '..' in relative_source.parts or relative_source.suffix != '.c':
            raise ValueError(f'Invalid lesson source path: {relative_source}')
        source = (chapter_dir / relative_source).resolve(strict=True)
        if not source.is_relative_to(chapter_dir) or not source.is_file():
            raise ValueError(f'Lesson source is not a file within {chapter_dir}: {relative_source}')
        program = source.read_text(encoding='utf-8')
        if not program.strip() or len(program.encode('utf-8')) > 65536:
            raise ValueError(f'Empty or oversized browser lesson source: {source}')
        key = f'/{scenario}.c'
        if key in sources:
            raise ValueError(f'Duplicate browser scenario source key: {key}')
        sources[key] = program
        if scenario in scenario_modes:
            raise ValueError(f'Duplicate browser scenario: {scenario}')
        allowed_profile_ids = lesson.get('profiles', [mode])
        if (not isinstance(allowed_profile_ids, list)
                or any(not isinstance(pid, str) for pid in allowed_profile_ids)
                or not allowed_profiles(scenario, mode, allowed_profile_ids)):
            raise ValueError(f'Invalid profile selection in {chapter_manifest}: {scenario}')
        scenario_modes[scenario] = mode
        scenario_profiles[scenario] = allowed_profile_ids
        canonical_modes[scenario] = mode
        token = board_profile(scenario, mode, allowed_profile_ids)
        canonical_board_profiles[scenario] = token
        canonical_firmware_rows[lesson_id] = (source.relative_to(chapters_dir.resolve()).as_posix(), token)
# For the application only: TinyCC does not support the port's GCC inline
# assembly CSR syntax. Keep the actual upstream headers unchanged in source
# packages and compile the kernel against them unchanged. The application-
# facing replacements call GCC-compiled functions in support.c.
port_header = '/'+browser_port+'/portmacro.h'
s = sources[port_header]
for macro, function in [
    ('portYIELD','lab_port_yield'),
    ('portDISABLE_INTERRUPTS','lab_port_disable_interrupts'),
    ('portENABLE_INTERRUPTS','lab_port_enable_interrupts'),
    ('portNOP','lab_port_nop'),
    ('portMEMORY_BARRIER','lab_port_memory_barrier'),
]:
    s,n = re.subn(r'^#define '+macro+r'\(\).*$',f'extern void {function}(void);\n#define {macro}() {function}()',s,flags=re.M)
    if n!=1:
        raise ValueError(f'Expected exactly one definition of {macro}, got {n}')
sources[port_header]=s
def digest(p: Path) -> str:
    return hashlib.sha256(p.read_bytes()).hexdigest()
base_objects=['start.o','support.o','tasks.o','queue.o','event_groups.o','list.o','heap_4.o','port.o','portASM.o']
objects=[*base_objects,'console.o']
model_objects=['model_start.o','model_support.o','console.o']
profiles={}
for token,(preemption,slicing,hz) in ACTUAL.items():
    default = token == DEFAULT
    prefix = '' if default else f'profiles/{token}/'
    config_path = '/'+prefix+'FreeRTOSConfig.h'
    config = config_root/token/'FreeRTOSConfig.h'
    text = config.read_text(encoding='utf-8')
    if text != config_text(sources['/FreeRTOSConfig.h'], token):
        raise ValueError(f'Generated config mismatch: {token}')
    sources[config_path] = text
    timer = TIMER_PROFILES.get(token)
    selected_objects = base_objects[:5] + ['timers.o'] + base_objects[5:] if timer is not None else base_objects
    profiles[token] = {
        'mode':'FreeRTOS (browser)',
        'modeToken':DEFAULT,
        'timeDomain':'virtual FreeRTOS ticks / emulated steps',
        'configPath':config_path,
        'configSha256':digest(config),
        'objects':[*(prefix+name for name in selected_objects),'console.o'],
        'setupPaths':[config_path,'/start.S','/support.c','/image.ld','/console.c'],
        'preemption':preemption,'timeSlicing':slicing,
        'tickRateHz':hz,'timerIncrementsPerTick':1000000//hz,
        'timersEnabled':timer is not None,'timerDaemonPriority':timer,
        'timerQueueLength':3 if timer is not None else None,
        'timerStackDepthWords':256 if timer is not None else None,
        **(MEMORY_CAPABILITIES if token == MEMORY else {}),
    }
profiles[MODEL] = {
    'mode':'Concept model',
    'modeToken':MODEL,
    'timeDomain':'logical model slots (not emulator steps or kernel ticks)',
    'configPath':'/model/lab_model.h',
    'configSha256':digest(runtime/'model/lab_model.h'),
    'objects':model_objects,
    'setupPaths':['/model/lab_model.h','/model/start.S','/model/support.c','/image.ld','/console.c'],
    'preemption':None,'timeSlicing':None,
    'tickRateHz':None,'timerIncrementsPerTick':None,
    'timersEnabled':None,'timerDaemonPriority':None,'timerQueueLength':None,'timerStackDepthWords':None,
}
(assets/'sources.json').write_text(json.dumps(sources,sort_keys=True,separators=(',',':')))
profile_objects = dict.fromkeys(name for profile in profiles.values() for name in profile['objects'])
names=['tcc-rv32.mjs','tcc-rv32.wasm','ld.mjs','ld-new.wasm','sources.json','pico2-kit.json','emulator.wasm',*profile_objects]
# Every advertised board-target lesson must be present in the reproducible
# firmware build matrix; no qualification-only or playground starter is exposed.
matrix = json.loads(Path('tests/firmware/lesson-matrix.json').read_text())
rows = {row['id']:(row['source'],row['profile']) for row in matrix}
if len(rows) != len(matrix) or rows != canonical_firmware_rows:
    raise ValueError('Pico 2 matrix must cover every canonical lesson exactly once')
board_rv32_pins = json.loads(Path('firmware/pico2/browser-rv32/pins.json').read_text())
pico2_profiles = {}
for token in BOARD_TOKENS:
    base = f'pico2-rv32/{token}/'
    profile = json.loads((assets/base/'profile.json').read_text())
    for field, name in (('headers','headers.json'),('runtime','runtime.o'),('script','runtime.ld')):
        path = base+name
        if profile.get(field) != path or not (assets/path).is_file():
            raise ValueError(f'Invalid Pico 2 {token} {field} asset')
        names.append(path)
    headers = json.loads((assets/profile['headers']).read_text())
    config = headers[profile['configPath']]
    verify_rv32_profile(profile, token, config, board_rv32_pins['portPatch']['patchedSha256'])
    if profile.get('consoleStartPolicy') != 'wait-for-usb-cdc-dtr':
        raise ValueError('Pico 2 console start policy mismatch')
    pico2_profiles[token] = profile
board_pins = json.loads(Path('firmware/pico2/pins.json').read_text())
pico2 = {
    'target':'rp2350-riscv',
    'consoleStartPolicy':'wait-for-usb-cdc-dtr',
    'pins':{
        'sdkRevision':board_pins['sdk']['commit'],
        'tinyusbRevision':board_pins['tinyusb']['commit'],
        'kernelRevision':board_pins['kernel']['commit'],
        'communityPortRevision':board_pins['community']['commit'],
        'port':'GCC/RP2350_RISC-V',
        'portPatch':board_rv32_pins['portPatch'],
        'compiler':board_rv32_pins['compiler'],
    },
    'scenarios':canonical_modes,
    'scenarioProfiles':canonical_board_profiles,
    'profiles':pico2_profiles,
    'workerSha256':digest(Path('site/pico2-worker.js')),
    'builderSha256':digest(Path('site/pico2/build.js')),
    'converterSha256':digest(Path('site/pico2/uf2.js')),
}
# Read the JSON-compatible fixed templates directly from the actual
# invocation code. No separate UI copy of the compiler/linker flags.
def argv_template(path, name, keys):
    text = Path(path).read_text(encoding='utf-8')
    matches = re.findall(r'^const ' + name + r'=Object.freeze\((\{[\s\S]*?\})\);$', text, re.MULTILINE)
    if len(matches) != 1:
        raise ValueError('Missing or duplicate fixed build argument template: ' + name)
    template = json.loads(matches[0])
    if (not isinstance(template, dict) or set(template) != set(keys) or
            any(not isinstance(values, list) or not 1 <= len(values) <= 128 or
                any(not isinstance(value, str) or not re.fullmatch(r'[!-~]{1,240}', value) for value in values)
                for values in template.values())):
        raise ValueError('Invalid fixed build argument template: ' + name)
    return template

guest_argv = argv_template('site/worker.js', 'BROWSER_BUILD_ARGV',
                           ['actualCompile', 'modelCompile', 'linkPrefix', 'linkSuffix'])
board_argv = argv_template('site/pico2/build.js', 'PICO2_BUILD_ARGV',
                           ['compilePrefix', 'compileSuffix', 'linkPrefix', 'linkSuffix'])
build_commands = {
    'browser': {
        id: {'compile': guest_argv['modelCompile' if profile['modeToken'] == MODEL else 'actualCompile'],
             'link': guest_argv['linkPrefix'] + ['/' + name for name in profile['objects']] + guest_argv['linkSuffix']}
        for id, profile in profiles.items()
    },
    'pico2': {
        token: {'compile': board_argv['compilePrefix'] + ['-I' + path for path in profile['includePaths']] + board_argv['compileSuffix'],
                'link': board_argv['linkPrefix'] + ['--wrap=' + name for name in profile['wrapSymbols']] + board_argv['linkSuffix']}
        for token, profile in pico2_profiles.items()
    }
}
manifest = {
    'pico2':pico2,
    'buildCommands':build_commands,
    'version':2,
    'kernelRevision':revision,
    'emulatorRevision':emulator,
    'kernelCompiler':'Debian GCC 14.2.0+19, GNU binutils 2.44-3+7+b1',
    'learnerCompiler':'TinyCC RV32 de6f179e17d804541d6984bb9f3237c7ec9a6b78 + Pico Embedded Lab patch',
    'linker':'GNU binutils 2.46.0.20260210 wasm linker from RISC-V Assembly Lab',
    # Legacy actual-mode aliases for inspecting the manifest; the worker
    # always uses the selected profile rather than these aliases.
    'configSha256': profiles['freertos-browser']['configSha256'],
    'profiles':profiles,
    'scenarios':scenario_modes,
    'scenarioProfiles':scenario_profiles,
    'workerSha256':digest(Path('site/worker.js')),
    'objects':objects,
    'assets':{name:{'sha256':digest(assets/name),'bytes':(assets/name).stat().st_size} for name in names},
}
(assets/'manifest.json').write_text(json.dumps(manifest,sort_keys=True,indent=2)+'\n')
