#!/usr/bin/env python3
"""Single source for the fixed browser build variants, never learner-edited."""
from pathlib import Path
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
}
MODEL = 'concept-model'


def config_text(default_text: str, token: str) -> str:
    preemption, slicing, hz = ACTUAL[token]
    text = default_text
    for name, value in [('configUSE_PREEMPTION', int(preemption)),
                        ('configUSE_TIME_SLICING', int(slicing)),
                        ('configTICK_RATE_HZ', hz)]:
        text, n = re.subn(r'^#define '+name+r' [0-9]+$', f'#define {name} {value}', text, flags=re.M)
        if n != 1:
            raise ValueError(f'Expected one integer definition of {name}; got {n}')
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
