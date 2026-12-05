import json,pathlib
base=pathlib.Path('../kernel')
files={str(p.relative_to(base)):p.read_text() for p in (base/'include').glob('*.h')}
for p in ['tasks.c','list.c','queue.c','portable/MemMang/heap_4.c']:
 files[p]=(base/p).read_text()
for p in pathlib.Path('.').glob('*.[ch]'):
 files[str(p)]=p.read_text()
pathlib.Path('files.json').write_text(json.dumps(files))
