#!/usr/bin/env python3
"""Authoritative build-time mapping of canonical lesson IDs to fixed board profiles."""
from pathlib import Path
import hashlib

ACTUAL = 'actual'
MODEL = 'model'
MEMORY = 'actual-memory'
TOKENS = (ACTUAL, MODEL, MEMORY)
MEMORY_BROWSER = 'freertos-memory-100hz'
MEMORY_SCENARIOS = frozenset((
    'ch15-static-or-dynamic-queue',
    'ch15-bounded-heap-allocation-failure',
    'ch15-stack-headroom-and-watermark',
))
MEMORY_CAPABILITIES = dict(staticAllocation=True, kernelProvidedStaticMemory=True,
                           mallocFailedHook=True, stackWatermark=True)
POLICY = 'wait-for-usb-cdc-dtr'
RV32_CONFIG_SHA = {
    ACTUAL: 'ce3df83281dcd5bfc38e3bc9d615e3b1020740fea413681ffcc79b3c52d9e164',
    MODEL: '99f8b6ea135890fd0bbbd97e472ccbe0bde9d82086c55afc7f9f9b5560b436cc',
    MEMORY: 'e9c3402af2785ed0bea9e8ac1c34bbb07d4f322f45bbc6b88bd2f1e54d4a4089',
}
ARM_COMMON = 'firmware/pico2/FreeRTOSConfig.h'
ARM_CONFIGS = {
    ACTUAL: {
        'firmware/pico2/lesson/FreeRTOSConfig.h': '59c6e8e9055025fd48f336ca4dd01d0ffb31865251a58d7a2fbb0fdb036bfa7b',
        ARM_COMMON: 'ad8fc0c63ae1d9e899e44f8e041795a68d08bf3898984621540d611c87884e40',
    },
    MODEL: {'runtime/rv32/model/lab_model.h': RV32_CONFIG_SHA[MODEL]},
    MEMORY: {
        'firmware/pico2/lesson/memory/FreeRTOSConfig.h': 'b67db8a84a6251b0acf149915df83c9ff645da02531f5dcc5e6be74d28ac86d8',
        ARM_COMMON: 'ad8fc0c63ae1d9e899e44f8e041795a68d08bf3898984621540d611c87884e40',
    },
}
# Independently rebuilt exact #36 fixed board asset baselines. Any
# intentional future change requires an explicit requalification of the
# affected profile, rather than silently changing preceding lessons.
PRIOR_ASSET_SHA = {
    ACTUAL: {
        'headers.json': '171b8da0afc47cf6b13fb50bfe4203c2b8c278c9071a24cdfea75ba0135f9991',
        'profile.json': 'dd098ba21d46df8085332147a0135aaba09689e6fc15b1cfba127a23f206c0e9',
        'runtime.o': '8fb8121bc46b460a1ff25f78cb1423671e26dc4084e0fc34361d213685e40dc9',
        'runtime.ld': 'f3e3438fa4998fce46996b6ce989ffe99a1f39bac2cd8eba68d04dad3d7611b2',
    },
    MODEL: {
        'headers.json': 'cf6c0e77dc54ce56e4b8cf812f172d1677fe2655df2fad81b40990dd16190836',
        'profile.json': '57373465581e47721bd224781a782c75e88029a7a7880840be6306bb57161ef3',
        'runtime.o': 'd27346947df8c08784d2746e2a304b17cbf89b7843a083c2c53554acb5c4a92e',
        'runtime.ld': 'f3e3438fa4998fce46996b6ce989ffe99a1f39bac2cd8eba68d04dad3d7611b2',
    },
}

WRAP_SYMBOLS = ['__ctzdi2', 'malloc', 'calloc', 'realloc', 'free', 'sprintf',
                'snprintf', 'vsnprintf', 'printf', 'vprintf', 'puts', 'putchar', 'getchar']


def board_profile(scenario, mode, profiles):
    """Only canonical named memory lessons can select actual-memory."""
    if scenario in MEMORY_SCENARIOS:
        if mode != 'freertos-browser' or profiles != [MEMORY_BROWSER]:
            raise ValueError('Memory lesson requires the qualified memory browser profile: ' + scenario)
        return MEMORY
    if MEMORY_BROWSER in profiles:
        raise ValueError('Memory configuration cannot attach to a different lesson: ' + scenario)
    if mode == 'freertos-browser':
        return ACTUAL
    if mode == 'concept-model' and profiles == ['concept-model']:
        return MODEL
    raise ValueError('Unsupported board lesson mode/profile: ' + scenario)


def verify_arm_configs(root: Path):
    for configs in ARM_CONFIGS.values():
        for path, expected in configs.items():
            if hashlib.sha256((root / path).read_bytes()).hexdigest() != expected:
                raise ValueError('Fixed Arm project configuration changed; requalify ' + path)
    return ARM_CONFIGS


def verify_rv32_profile(profile, token, header, patched_sha):
    if token not in TOKENS:
        raise ValueError('Unknown fixed board profile')
    kernel = token != MODEL
    prefix = 'pico2-rv32/' + token + '/'
    expected = dict(headers=prefix+'headers.json', runtime=prefix+'runtime.o',
                    script=prefix+'runtime.ld',
                    includePaths=['/headers', '/FreeRTOS/include', '/port', '/'] if kernel else ['/headers', '/model'],
                    wrapSymbols=WRAP_SYMBOLS, configPath='/FreeRTOSConfig.h' if kernel else '/model/lab_model.h',
                    configSha256=RV32_CONFIG_SHA[token], kernelLinked=kernel,
                    portAssemblySha256=patched_sha if kernel else None, consoleStartPolicy=POLICY)
    if token == MEMORY:
        expected.update(MEMORY_CAPABILITIES)
    if (profile != expected or profile.get('kernelLinked') is not kernel
            or (token == MEMORY and any(profile.get(key) is not True for key in MEMORY_CAPABILITIES))
            or hashlib.sha256(header.encode()).hexdigest() != RV32_CONFIG_SHA[token]):
        raise ValueError('Fixed Pico 2 profile/configuration mismatch: ' + token)

def verify_prior_assets(directory: Path, token):
    for name, expected in PRIOR_ASSET_SHA.get(token, {}).items():
        if hashlib.sha256((directory / name).read_bytes()).hexdigest() != expected:
            raise ValueError('Existing fixed board asset changed; requalify ' + token + '/' + name)
