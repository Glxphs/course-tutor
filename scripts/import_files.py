"""Bulk-import course files into a running Course Tutor (http://127.0.0.1:5178) without the browser.

Usage:
  python scripts/import_files.py --course "COMP2211" FILE [FILE ...] [--kind auto|slides|notes|exercises|paper|scheme]

PDFs are rendered with PyMuPDF (pip install pymupdf) at 150 dpi; .ipynb/.json/.md/.txt become text-only parts.
File types default to auto-detect: the tutor decides what each file is during analysis. Analysis is not started:
open the course in the app and press "I'm done uploading" (or pass --analyze).
"""
import argparse, base64, glob, hashlib, json, os, re, sys, urllib.request

API = os.environ.get('COURSE_TUTOR_URL', 'http://127.0.0.1:5178')


def call(method, path, body=None):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(API + path, data=data, method=method, headers={'Content-Type': 'application/json'} if data else {})
    with urllib.request.urlopen(req, timeout=120) as r:
        t = r.read().decode()
        return json.loads(t) if t else None


def text_parts(name, raw):
    blocks = []
    if name.lower().endswith('.ipynb'):
        nb = json.loads(raw)
        src = lambda x: ''.join(x) if isinstance(x, list) else str(x or '')
        for c in nb.get('cells', []):
            if c.get('cell_type') == 'markdown':
                blocks.append(src(c.get('source')))
            elif c.get('cell_type') == 'code':
                b = '```python\n' + src(c.get('source')) + '\n```'
                outs = []
                for o in c.get('outputs', []):
                    d = o.get('data', {})
                    if 'text' in o: outs.append(src(o['text']))
                    elif 'text/plain' in d and 'image/png' not in d: outs.append(src(d['text/plain']))
                    elif 'image/png' in d: outs.append('[image output]')
                    elif 'ename' in o: outs.append(f"{o['ename']}: {o.get('evalue', '')}")
                out = '\n'.join(outs).strip()
                if out: b += '\nOutput:\n```\n' + (out[:1500] + '\n…' if len(out) > 1500 else out) + '\n```'
                blocks.append(b)
    elif name.lower().endswith('.json'):
        j = json.loads(raw)
        blocks = [json.dumps(x, indent=1, ensure_ascii=False) for x in j] if isinstance(j, list) else [json.dumps(j, indent=1, ensure_ascii=False)]
    else:
        blocks = re.split(r'\n(?=#)|\n\n', raw)
    parts, cur = [], ''
    for b in blocks:
        if cur and len(cur) + len(b) > 7000: parts.append(cur); cur = ''
        if len(b) > 7000:
            parts.extend(b[i:i + 7000] for i in range(0, len(b), 7000)); continue
        cur += ('\n\n' if cur else '') + b
    if cur.strip(): parts.append(cur)
    return parts or ['']


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--course', required=True, help='course name (created if missing)')
    ap.add_argument('--kind', default='auto')
    ap.add_argument('--analyze', action='store_true')
    ap.add_argument('files', nargs='+')
    a = ap.parse_args()

    courses = call('GET', '/api/courses')
    c = next((x for x in courses if x['name'] == a.course), None) or call('POST', '/api/courses', {'name': a.course})
    cid = c['id']
    existing = {d['name'] for d in call('GET', f'/api/courses/{cid}')['course']['docs']}
    print('course', cid)
    files = []
    for f in a.files:  # PowerShell and cmd don't expand wildcards, so do it here
        hits = sorted(glob.glob(f)) if any(ch in f for ch in '*?[') else [f]
        if not hits: print(f'no files match {f}')
        files += hits
    for path in files:
        name = os.path.basename(path)
        stem = re.sub(r'\.[^.]+$', '', name)
        if stem in existing:
            print('skip (already uploaded):', name); continue
        kind = a.kind  # 'auto' (default): the tutor decides during analysis
        year = None
        raw = open(path, 'rb').read()
        h = hashlib.sha256(raw).hexdigest()
        if re.search(r'\.(ipynb|json|md|txt)$', name, re.I):
            parts = text_parts(name, raw.decode('utf-8', 'replace'))
            doc = call('POST', f'/api/courses/{cid}/docs', {'name': stem, 'kind': kind, 'year': year, 'pageCount': len(parts), 'hash': h, 'textOnly': True, 'format': name.rsplit('.', 1)[-1].lower()})
            for i, t in enumerate(parts, 1):
                call('PUT', f"/api/courses/{cid}/docs/{doc['id']}/pages/{i}", {'text': t})
        else:
            import pymupdf
            pdf = pymupdf.open(path)
            doc = call('POST', f'/api/courses/{cid}/docs', {'name': stem, 'kind': kind, 'year': year, 'pageCount': pdf.page_count, 'hash': h})
            for i, page in enumerate(pdf, 1):
                zoom = min(150 / 72, 1700 / page.rect.width)
                pix = page.get_pixmap(matrix=pymupdf.Matrix(zoom, zoom), alpha=False)
                img = 'data:image/png;base64,' + base64.b64encode(pix.tobytes('png')).decode()
                call('PUT', f"/api/courses/{cid}/docs/{doc['id']}/pages/{i}", {'text': page.get_text(), 'image': img})
        call('POST', f"/api/courses/{cid}/docs/{doc['id']}/complete")
        print(f'uploaded {name} as {kind} ({doc["pageCount"]} pages)')
    if a.analyze:
        print('analysis job', call('POST', f'/api/courses/{cid}/analyze')['jobId'])


if __name__ == '__main__':
    main()
