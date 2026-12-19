import urllib.request,io,tarfile
from pathlib import Path
v=Path(__file__).resolve().parent/'vendor'
v.mkdir(exist_ok=True)
for package,version,files in [
 ('markdown-it','14.3.2',{'dist/markdown-it.min.js':'md.js'}),
 ('katex','0.16.22',{'dist/katex.min.css':'katex.css','dist/katex.min.js':'katex.js'}),
]:
    print(package,flush=True)
    url=f'https://registry.npmjs.org/{package}/-/{package}-{version}.tgz'
    with urllib.request.urlopen(url,timeout=60) as response:
        with tarfile.open(fileobj=io.BytesIO(response.read()),mode='r:gz') as z:
            if package=='katex':
                for n in z.getnames():
                    if n.startswith('package/dist/fonts/') and n.endswith('.woff2'):
                        files[n[8:]]='fonts/'+Path(n).name
            for src,dst in files.items():
                path=v/dst
                path.parent.mkdir(exist_ok=True)
                path.write_bytes(z.extractfile('package/'+src).read())
print('OK')


