"""Produce a clean per-user Setup and portable ZIP from the public source tree."""
from pathlib import Path
from tempfile import TemporaryDirectory
import argparse
import json
import os
import shutil
import subprocess as sp
import zipfile
import xml.etree.ElementTree as ET

from build_bon import bridges
from pack_runtime import runtime_files

HERE = Path(__file__).resolve().parent
SRC = HERE.parent
PROJECT = HERE / 'Studio.csproj'
APP = 'Yuri TV'
VERSION = ET.parse(PROJECT).findtext('.//Version')


def copy(src, dest):
    if src.is_symlink() or not src.is_file():
        raise ValueError(src)
    dest.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(src, dest)


def prepare(root, offline):
    dll = 'microsoft.web.webview2'
    version = ET.parse(PROJECT).find(".//PackageReference[@Include='Microsoft.Web.WebView2']").get('Version')
    nuget = Path(os.environ.get('NUGET_PACKAGES', Path.home()/'.nuget/packages'))
    dotnet = Path(shutil.which('dotnet')).resolve(strict=True)
    out = root.parent/'publish'
    sp.run([dotnet, 'publish', PROJECT, '-c', 'Release', '-o', out, '--nologo',
            *(['--source',nuget] if offline else [])], check=True)
    copy(out/(APP+'.exe'), root/(APP+'.exe'))
    notice = root/'Notices'
    for folder, prefix, names in [
        (dotnet.parent,'dotnet',['LICENSE.txt','ThirdPartyNotices.txt']),
        (nuget/dll/version,'WebView2',['LICENSE.txt','NOTICE.txt']),
    ]:
        for name in names:
            copy(folder/name, notice/(prefix+'-'+name))
    for src in (SRC/'licenses').iterdir():
        copy(src,notice/src.name)
    for name in ('LICENSE','THIRD_PARTY.md'):
        copy(SRC/name,root/name)
    for name in ('index.html','TUNERS.md','HELP.md'):
        copy(SRC/'docs'/name,root/'Help'/name)
    for name in ('icon.png','01-setup.png','home-bs.png'):
        copy(SRC/'docs/images'/name,root/'Help/images'/name)
    # No recursively discovered user or build files. The application data directory
    # is outside this list. A file added to app/ must be reviewed and listed.
    resources = (HERE/'resources.txt').read_text(encoding='utf8').splitlines()
    for name in resources:
        path = SRC/'app'/name
        if (not path.resolve().is_relative_to(SRC/'app') or
                path.relative_to(SRC/'app').as_posix()!=name):
            raise ValueError(name)
        copy(path, root/'Studio'/name)
    if json.loads((root/'Studio/launcher.json').read_bytes()) != {'installed':1}:
        raise ValueError('Non-public installation profile')
    if json.loads((root/'Studio/_receiver/regional.json').read_bytes()) != []:
        raise ValueError('Local frequency preset in package')
    refs = json.loads((root/'Studio/receiver-reference.json').read_bytes())
    if set(refs) != {'areas', 'logos'} or refs['areas'] or any(
            not sid.isdecimal() or len(info) != 3 for sid, info in refs['logos'].items()):
        raise ValueError('Unexpected station metadata or broadcast area list')
    for name, data in runtime_files():
        dest = root/name
        if isinstance(data, bytes):
            dest.write_bytes(data)
        else:
            copy(data, dest)
    bridges(root/'Runtime')
    # A locally synthesized, silent four-second test. No FFmpeg binary is shipped.
    sp.run(['ffmpeg.exe','-nostdin','-loglevel','error',
            '-f','lavfi','-i','testsrc2=size=720x480:rate=30',
            '-f','lavfi','-i','anullsrc=r=48000:cl=stereo','-t','4',
            '-c:v','mpeg2video','-g','15','-b:v','3M','-c:a','aac',
            '-mpegts_service_id','1','-f','mpegts',root/'Runtime/check.ts'], check=True)


def build(output, offline):
    output.mkdir(parents=True, exist_ok=True)
    name = f'Yuri-TV-{VERSION}-win-x64'
    archive = output/(name+'-portable.zip')
    setup = output/(name+'-setup.exe')
    if any(p.exists() for p in (setup,archive)):
        raise FileExistsError('Use an empty output directory.')
    iscc = shutil.which('ISCC.exe') or Path.home()/'AppData/Local/Programs/Inno Setup 6/ISCC.exe'
    with TemporaryDirectory(dir=output) as temp:
        work = Path(temp)
        root = work/APP
        prepare(root,offline)
        sp.run([iscc,'/Qp','/O'+temp,'/DStage='+str(root),HERE/'Studio.iss'], check=True)
        with zipfile.ZipFile(work/archive.name,'x',zipfile.ZIP_DEFLATED,compresslevel=6) as z:
            for f in sorted(root.rglob('*')):
                if f.is_file():
                    z.write(f,f.relative_to(work).as_posix())
        (work/setup.name).rename(setup)
        (work/archive.name).rename(archive)
    print(setup,archive,sep='\n')


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--out',type=Path,default=SRC/'dist')
    parser.add_argument('--offline',action='store_true',help='Use an already populated NuGet cache')
    args=parser.parse_args()
    build(args.out.resolve(),args.offline)
