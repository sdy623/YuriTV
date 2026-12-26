"""Build the Win32/x64 bridges with the same ABI headers as the ST-02 driver."""
from functools import lru_cache
import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory

HERE = Path(__file__).resolve().parent
ABI = HERE / 'bon'


def newest(path):
    return max((p for p in path.iterdir() if p.name.replace('.', '').isdecimal()),
               key=lambda p: tuple(map(int, p.name.split('.'))))


@lru_cache
def tools():
    programs = Path(os.environ['ProgramFiles(x86)'])
    vs = subprocess.check_output([programs/'Microsoft Visual Studio/Installer/vswhere.exe',
        '-latest', '-products', '*', '-requires', 'Microsoft.VisualStudio.Component.VC.Tools.x86.x64',
        '-property', 'installationPath', '-utf8'], encoding='utf-8-sig').strip()
    if not vs:
        raise RuntimeError('Install Visual C++ x86/x64 build tools.')
    sdk = programs/'Windows Kits/10'
    return newest(Path(vs)/'VC/Tools/MSVC'), sdk, newest(sdk/'Include').name


def compile_host(target, arch, *, fixture=False, bda_test=False):
    vc, sdk, version = tools()
    compiler = vc/'bin/Hostx64'/arch/'cl.exe'
    include, lib = sdk/'Include'/version, sdk/'Lib'/version
    dest = target/('BonDriver_Test.dll' if fixture else f'BonHost-{arch}.exe')
    src = HERE/'bon'/('Fixture.cpp' if fixture else 'BonHost.cpp')
    target.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=target) as work:
        subprocess.run([compiler, '/nologo', '/std:c++17', '/O2', '/MT', '/EHsc', '/GR',
            '/DUNICODE', '/D_UNICODE', '/utf-8', '/W3', '/guard:cf', '/I'+str(ABI),
            *('/I'+str(p) for p in (vc/'include', include/'ucrt', include/'shared', include/'um', include/'winrt')),
            *(['/LD'] if fixture else []), *(['/DYURI_BDA_TEST'] if bda_test else []),
            src, '/Fe:'+str(dest.resolve()), '/link',
            *(['strmiids.lib','ole32.lib','oleaut32.lib','uuid.lib'] if arch=='x64' and not fixture else []),
            '/DYNAMICBASE', '/NXCOMPAT', '/GUARD:CF', '/IMPLIB:'+str(Path(work).resolve()/'test.lib'),
            *('/LIBPATH:'+str(p) for p in (vc/'lib'/arch, lib/'ucrt'/arch, lib/'um'/arch))],
            cwd=work, check=True)
    return dest


def bridges(runtime):
    for arch in ('x86', 'x64'):
        compile_host(runtime, arch)


if __name__ == '__main__':
    bridges(HERE/'bin/BonDriver')
