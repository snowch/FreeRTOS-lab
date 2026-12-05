#!/usr/bin/env python3
"""Single source for the fixed browser build variants, never learner-edited."""
from pathlib import Path
import hashlib
import re
import sys

DEFAULT = 'freertos-browser'
# Each variant is independently compiled against an exact generated header.
# The model has no kernel configuration or kernel objects.
ACTUAL = {
    DEFAULT: (True, True, 100),
    'freertos-noslice-100hz': (True, False, 100),
    'freertos-cooperative-100hz': (False, False, 100),
    'freertos-preemptive-200hz': (True, True, 200),
    'freertos-timers-daemon-1-100hz': (True, True, 100),
    'freertos-timers-daemon-3-100hz': (True, True, 100),
    'freertos-memory-100hz': (True, True, 100),
}
MODEL = 'concept-model'
TIMER_PROFILES = {
    'freertos-timers-daemon-1-100hz': 1,
    'freertos-timers-daemon-3-100hz': 3,
}
TIMER_SCENARIOS = {
    'timer_probe': list(TIMER_PROFILES),
    'ch13-one-shot-and-periodic-timers': ['freertos-timers-daemon-3-100hz'],
    'ch13-timer-callback-under-load': list(TIMER_PROFILES),
    'ch13-timer-command-queue': ['freertos-timers-daemon-1-100hz'],
}

MEMORY = 'freertos-memory-100hz'
MEMORY_CONFIG_SHA256 = 'eca78d6899040cda44cf1da3658a721a52b53cfdefc2cfd8fca8bb7b66677ef5'
MEMORY_SCENARIOS = {scenario: [MEMORY] for scenario in (
    'memory_probe',
    'ch15-static-or-dynamic-queue',
    'ch15-bounded-heap-allocation-failure',
    'ch15-stack-headroom-and-watermark',
)}
MEMORY_DEFINES = (
    'configSUPPORT_STATIC_ALLOCATION',
    'configKERNEL_PROVIDED_STATIC_MEMORY',
    'configUSE_MALLOC_FAILED_HOOK',
    'INCLUDE_uxTaskGetStackHighWaterMark',
)
MEMORY_CAPABILITIES = {
    'staticAllocation': True,
    'kernelProvidedStaticMemory': True,
    'mallocFailedHook': True,
    'stackWatermark': True,
}


def allowed_profiles(scenario, mode, profiles):
    if not isinstance(profiles, list) or not profiles or len(set(profiles)) != len(profiles):
        return False
    if scenario in TIMER_SCENARIOS or scenario in MEMORY_SCENARIOS:
        return mode == DEFAULT and profiles == (TIMER_SCENARIOS | MEMORY_SCENARIOS)[scenario]
    if mode == MODEL:
        return profiles == [MODEL]
    return mode == DEFAULT and profiles[0] == DEFAULT and all(
        token in ACTUAL and token not in TIMER_PROFILES and token != MEMORY for token in profiles)


def config_text(default_text: str, token: str) -> str:
    preemption, slicing, hz = ACTUAL[token]
    text = default_text
    for name, value in [('configUSE_PREEMPTION', int(preemption)),
                        ('configUSE_TIME_SLICING', int(slicing)),
                        ('configTICK_RATE_HZ', hz)]:
        text, n = re.subn(r'^#define '+name+r' [0-9]+$', f'#define {name} {value}', text, flags=re.M)
        if n != 1:
            raise ValueError(f'Expected one integer definition of {name}; got {n}')
    if token in TIMER_PROFILES:
        text, n = re.subn(r'^#define configUSE_TIMERS 0$', (
            '#define configUSE_TIMERS 1\n'
            f'#define configTIMER_TASK_PRIORITY {TIMER_PROFILES[token]}\n'
            '#define configTIMER_QUEUE_LENGTH 3\n'
            '#define configTIMER_TASK_STACK_DEPTH 256'), text, flags=re.M)
        if n != 1:
            raise ValueError('Default profile must disable timers')
    if token == MEMORY:
        if any(re.search(r'^#define '+name+r'\b', text, flags=re.M) for name in MEMORY_DEFINES):
            raise ValueError('Memory API flags must not change in the default profile')
        text, n = re.subn(r'^#define configSUPPORT_DYNAMIC_ALLOCATION 1$',
            '#define configSUPPORT_DYNAMIC_ALLOCATION 1\n' +
            '\n'.join(f'#define {name} 1' for name in MEMORY_DEFINES), text, flags=re.M)
        if n != 1:
            raise ValueError('Memory profile requires dynamic allocation too')
        if hashlib.sha256(text.encode('utf-8')).hexdigest() != MEMORY_CONFIG_SHA256:
            raise ValueError('Fixed memory configuration changed; requalify before updating its identity')
    if token == DEFAULT and text != default_text:
        raise ValueError('Default profile header must declare the default configuration')
    if len(re.findall(r'^#define configCPU_CLOCK_HZ 1000000$', text, flags=re.M)) != 1:
        raise ValueError('Fixed profile timer domain requires the declared 1MHz modeled clock')
    return text


def generate(default_header: Path, config_root: Path):
    text = default_header.read_text(encoding='utf-8')
    for token in ACTUAL:
        path = config_root/token/'FreeRTOSConfig.h'
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(config_text(text, token), encoding='utf-8')


if __name__ == '__main__':
    if len(sys.argv) != 3:
        raise SystemExit('usage: browser_profiles.py DEFAULT_HEADER CONFIG_ROOT')
    generate(Path(sys.argv[1]), Path(sys.argv[2]))
